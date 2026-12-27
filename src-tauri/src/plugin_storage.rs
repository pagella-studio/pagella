use super::plugin_storage_file;
use serde_json::Value;
use std::{
    collections::HashMap,
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::AppHandle;

type Store = HashMap<String, Value>;
static LOCK: Mutex<()> = Mutex::new(());
const PREFIX: &str = "checkpoint:v2:";
const QUOTA: u64 = 256 * 1024 * 1024;

fn read(path: &Path) -> Result<Store, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| {
            format!(
                "插件存储损坏，已停止写入。请检查 {} 及 .bak 备份：{e}",
                path.display()
            )
        }),
        Err(e)
            if e.kind() == ErrorKind::NotFound
                && !path
                    .with_extension("json.bak")
                    .try_exists()
                    .map_err(|e| e.to_string())?
                && !path
                    .with_extension("json.tmp")
                    .try_exists()
                    .map_err(|e| e.to_string())? =>
        {
            Ok(Store::new())
        }
        Err(e) => Err(format!("无法读取插件存储 {}：{e}", path.display())),
    }
}

// The temporary file must be on the same volume. Never unlink the destination first.
pub(super) fn replace(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_file_name(format!(
        ".{}.{}.{}.tmp",
        path.file_name().unwrap_or_default().to_string_lossy(),
        std::process::id(),
        super::NEXT_PLUGIN_PROCESS_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    ));
    let mut out = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .map_err(|e| e.to_string())?;
    let result = out.write_all(bytes).and_then(|_| out.sync_all());
    drop(out);
    let result = result.and_then(|_| fs::rename(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result.map_err(|e| format!("写入 {} 失败：{e}", path.display()))
}

fn shard(dir: &Path, key: &str) -> Result<Option<PathBuf>, String> {
    let Some(id) = key.strip_prefix(PREFIX) else {
        return Ok(None);
    };
    if id.len() > 180
        || id.split(':').count() != 2
        || !id.split(':').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        })
    {
        return Err("检查点标识无效".into());
    }
    Ok(Some(
        dir.join("checkpoints")
            .join(format!("{}.json", id.replace(':', "."))),
    ))
}

fn shards(dir: &Path) -> Result<Vec<(String, u64)>, String> {
    let root = dir.join("checkpoints");
    if !root.try_exists().map_err(|e| e.to_string())? {
        return Ok(vec![]);
    }
    let mut entries = vec![];
    for entry in fs::read_dir(root).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("json") {
            continue;
        }
        let id = path
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .replace('.', ":");
        entries.push((
            format!("{PREFIX}{id}"),
            entry.metadata().map_err(|e| e.to_string())?.len(),
        ));
    }
    Ok(entries)
}

fn update(path: &Path, key: String, value: Option<Value>) -> Result<(), String> {
    if key.trim().is_empty() {
        return Err("存储键不能为空".into());
    }
    let dir = path.parent().ok_or("无插件存储目录")?;
    if let Some(file) = shard(dir, &key)? {
        if let Some(v) = value {
            let data = serde_json::to_vec(&v).map_err(|e| e.to_string())?;
            let used: u64 = shards(dir)?
                .iter()
                .filter(|(k, _)| k != &key)
                .map(|(_, n)| n)
                .sum();
            if used + data.len() as u64 > QUOTA {
                return Err("检查点已达 256 MiB 上限，请清理不再需要的会话".into());
            }
            fs::create_dir_all(dir.join("checkpoints")).map_err(|e| e.to_string())?;
            return replace(&file, &data);
        }
        return match fs::remove_file(file) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.to_string()),
        };
    }
    let mut data = read(path)?;
    if let Some(v) = value {
        data.insert(key, v);
    } else if data.remove(&key).is_none() {
        return Ok(());
    }
    if path.try_exists().map_err(|e| e.to_string())? {
        let original = fs::read(path).map_err(|e| e.to_string())?;
        replace(&path.with_extension("json.bak"), &original)?;
        // V1 snapshots never contain an attributable post-image. Archive once, off the hot path.
        if dir.file_name().is_some_and(|n| n == "columbia")
            && data.keys().any(|k| k.starts_with("checkpoint:"))
        {
            let archive = dir.join("storage.legacy.json");
            if !archive.try_exists().map_err(|e| e.to_string())? {
                replace(&archive, &original)?;
                data.retain(|k, _| !k.starts_with("checkpoint:"));
            }
        }
    }
    replace(path, &serde_json::to_vec(&data).map_err(|e| e.to_string())?)
}

#[tauri::command]
pub(crate) fn plugin_storage_get(
    app: AppHandle,
    plugin_id: String,
    key: String,
) -> Result<Option<Value>, String> {
    let _lock = LOCK.lock().map_err(|_| "插件存储锁异常")?;
    let path = plugin_storage_file(&app, &plugin_id)?;
    if let Some(file) = shard(path.parent().unwrap(), &key)? {
        if !file.try_exists().map_err(|e| e.to_string())? {
            return Ok(None);
        }
        return serde_json::from_slice(&fs::read(file).map_err(|e| e.to_string())?)
            .map(Some)
            .map_err(|e| e.to_string());
    }
    Ok(read(&path)?.remove(&key))
}

#[tauri::command]
pub(crate) fn plugin_storage_set(
    app: AppHandle,
    plugin_id: String,
    key: String,
    value: Value,
) -> Result<(), String> {
    let _lock = LOCK.lock().map_err(|_| "插件存储锁异常")?;
    update(&plugin_storage_file(&app, &plugin_id)?, key, Some(value))
}
#[tauri::command]
pub(crate) fn plugin_storage_delete(
    app: AppHandle,
    plugin_id: String,
    key: String,
) -> Result<(), String> {
    let _lock = LOCK.lock().map_err(|_| "插件存储锁异常")?;
    update(&plugin_storage_file(&app, &plugin_id)?, key, None)
}
#[tauri::command]
pub(crate) fn plugin_storage_list(
    app: AppHandle,
    plugin_id: String,
) -> Result<Vec<String>, String> {
    let _lock = LOCK.lock().map_err(|_| "插件存储锁异常")?;
    let path = plugin_storage_file(&app, &plugin_id)?;
    let mut keys: Vec<String> = read(&path)?.into_keys().collect();
    keys.extend(shards(path.parent().unwrap())?.into_iter().map(|(k, _)| k));
    keys.sort();
    Ok(keys)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;
    #[test]
    fn corrupt_or_missing_main_is_never_treated_as_empty() {
        let dir = tempdir().unwrap();
        let p = dir.path().join("storage.json");
        fs::write(&p, b"{bad").unwrap();
        assert!(update(&p, "sessions".into(), Some(json!([]))).is_err());
        assert_eq!(fs::read(&p).unwrap(), b"{bad");
        fs::rename(&p, p.with_extension("json.bak")).unwrap();
        assert!(read(&p).is_err());
    }
    #[test]
    fn legacy_archive_backup_and_shard_lifecycle() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("columbia");
        fs::create_dir(&root).unwrap();
        let p = root.join("storage.json");
        let original = br#"{"checkpoint:s:m":42,"sessions":[1]}"#;
        fs::write(&p, original).unwrap();
        update(&p, "settings".into(), Some(json!({}))).unwrap();
        assert_eq!(
            fs::read(root.join("storage.legacy.json")).unwrap(),
            original
        );
        assert_eq!(fs::read(root.join("storage.json.bak")).unwrap(), original);
        assert_eq!(read(&p).unwrap()["sessions"], json!([1]));
        assert!(!read(&p).unwrap().contains_key("checkpoint:s:m"));
        let k = "checkpoint:v2:session-123:msg-1";
        update(&p, k.into(), Some(json!({"changes":[1]}))).unwrap();
        assert_eq!(shards(&root).unwrap()[0].0, k);
        assert!(!read(&p).unwrap().contains_key(k));
        update(&p, k.into(), None).unwrap();
        assert!(shards(&root).unwrap().is_empty());
        assert!(shard(&root, "checkpoint:v2:../../other:x").is_err());
    }
}
