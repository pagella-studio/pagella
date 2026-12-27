use super::{plugin_storage::replace, should_skip_workspace_dir};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::ErrorKind,
    path::{Component, Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Manager};

static RESTORE: Mutex<()> = Mutex::new(());

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    files: HashMap<String, String>,
    skipped_count: usize,
}

fn link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    meta.is_symlink()
}

fn markdown(p: &Path) -> bool {
    let name = p.file_name().unwrap_or_default().to_string_lossy();
    !name.starts_with('.')
        && !name.starts_with("~$")
        && matches!(
            p.extension()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase()
                .as_str(),
            "md" | "markdown"
        )
}

fn scan(root: &Path) -> Result<Snapshot, String> {
    if !root.is_absolute() || !root.is_dir() {
        return Err("文稿目录不可用".into());
    }
    let mut result = Snapshot::default();
    let mut total = 0;
    let mut pending = vec![(root.to_path_buf(), 0)];
    while let Some((dir, depth)) = pending.pop() {
        for entry in fs::read_dir(dir).map_err(|e| format!("无法完整读取工作区：{e}"))? {
            let p = entry.map_err(|e| e.to_string())?.path();
            let meta = fs::symlink_metadata(&p).map_err(|e| e.to_string())?;
            if link(&meta) {
                continue;
            }
            if meta.is_dir() {
                if should_skip_workspace_dir(&p.file_name().unwrap_or_default().to_string_lossy()) {
                    continue;
                }
                if depth >= 16 {
                    result.skipped_count += 1;
                } else {
                    pending.push((p, depth + 1));
                }
            } else if meta.is_file() && markdown(&p) {
                if result.files.len() >= 600 || meta.len() > 6_000_000 {
                    result.skipped_count += 1;
                    continue;
                }
                let Ok(text) = fs::read_to_string(&p) else {
                    result.skipped_count += 1;
                    continue;
                };
                let count = text.encode_utf16().count();
                if count > 1_500_000 || total + count > 8_000_000 {
                    result.skipped_count += 1;
                    continue;
                }
                total += count;
                result
                    .files
                    .insert(p.to_str().ok_or("存在无法识别的路径")?.to_owned(), text);
            }
        }
    }
    Ok(result)
}

#[tauri::command]
pub(crate) async fn plugin_markdown_snapshot(root: String) -> Result<Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || scan(Path::new(&root)))
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Serialize, Deserialize, Debug)]
pub(crate) struct Change {
    path: PathBuf,
    before: Option<String>,
    after: Option<String>,
}

fn verify(root: &Path, c: &Change) -> Result<(), String> {
    let p = &c.path;
    if !root.is_absolute() || !root.is_dir() || !markdown(p) || c.before == c.after {
        return Err("无效的恢复请求".into());
    }
    let rel = p.strip_prefix(root).map_err(|_| "禁止恢复工作区外的文稿")?;
    let mut current = root.to_path_buf();
    for part in rel.components() {
        let Component::Normal(name) = part else {
            return Err("文稿路径无效".into());
        };
        let s = name.to_string_lossy();
        if s.contains(':') || s.ends_with([' ', '.']) || should_skip_workspace_dir(&s) {
            return Err("不支持此文稿路径".into());
        }
        current.push(name);
        match fs::symlink_metadata(&current) {
            Ok(meta) if link(&meta) => return Err("禁止通过链接恢复文件".into()),
            Ok(meta) if current == *p && !meta.is_file() => return Err("目标不是普通文件".into()),
            Ok(_) => (),
            Err(e) if e.kind() == ErrorKind::NotFound && current == *p => (),
            Err(e) => return Err(format!("恢复路径不可用：{e}")),
        }
    }
    let actual = match fs::read_to_string(p) {
        Ok(s) => Some(s),
        Err(e) if e.kind() == ErrorKind::NotFound => None,
        Err(e) => return Err(e.to_string()),
    };
    if actual != c.after {
        return Err(format!("文件已被其他操作修改：{}", p.display()));
    }
    Ok(())
}

fn apply(p: &Path, value: &Option<String>) -> Result<(), String> {
    match value {
        Some(text) => replace(p, text.as_bytes()),
        None => fs::remove_file(p).map_err(|e| e.to_string()),
    }
}

fn restore(
    root: &Path,
    changes: &[Change],
    backup: &Path,
    write: impl Fn(&Path, &Option<String>) -> Result<(), String>,
) -> Result<String, String> {
    let _lock = RESTORE.lock().map_err(|_| "恢复锁异常")?;
    if changes.is_empty() {
        return Err("没有可恢复的文件".into());
    }
    let mut seen = HashSet::new();
    for c in changes {
        if !seen.insert(c.path.to_string_lossy().replace('\\', "/").to_lowercase()) {
            return Err("存在重复的文稿路径".into());
        }
        verify(root, c)?;
    }
    fs::create_dir_all(backup).map_err(|e| e.to_string())?;
    let id = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let journal = backup.join(format!("restore-{id}.json"));
    replace(
        &journal,
        &serde_json::to_vec(changes).map_err(|e| e.to_string())?,
    )?;
    for (i, c) in changes.iter().enumerate() {
        if let Err(error) = verify(root, c).and_then(|_| write(&c.path, &c.before)) {
            let mut failed = false;
            for done in changes[..i].iter().rev() {
                let inverse = Change {
                    path: done.path.clone(),
                    before: done.after.clone(),
                    after: done.before.clone(),
                };
                if verify(root, &inverse)
                    .and_then(|_| apply(&done.path, &done.after))
                    .is_err()
                {
                    failed = true
                }
            }
            return Err(format!(
                "{}。{}。恢复备份：{}",
                error,
                if failed {
                    "部分回滚失败，请检查备份"
                } else {
                    "此前操作已回滚"
                },
                journal.display()
            ));
        }
    }
    Ok(journal.to_string_lossy().into_owned())
}

#[tauri::command]
pub(crate) fn plugin_restore_markdown(
    app: AppHandle,
    root: String,
    changes: Vec<Change>,
) -> Result<String, String> {
    let backup = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("restore-backups");
    restore(Path::new(&root), &changes, &backup, apply)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn change(root: &Path, name: &str, old: Option<&str>, new: Option<&str>) -> Change {
        let path = root.join(name);
        if let Some(value) = new {
            fs::write(&path, value).unwrap()
        }
        Change {
            path,
            before: old.map(str::to_owned),
            after: new.map(str::to_owned),
        }
    }

    #[test]
    fn scoped_restore_and_recovery_copy() {
        let dir = tempdir().unwrap();
        let root = dir.path();
        let edits = [
            change(root, "甲.md", Some("原文\r\n"), Some("新版")),
            change(root, "created.md", None, Some("本轮")),
            change(root, "gone.markdown", Some("已删"), None),
        ];
        let journal = restore(root, &edits, &root.join("journal"), apply).unwrap();
        let saved: Vec<Change> = serde_json::from_slice(&fs::read(journal).unwrap()).unwrap();
        assert_eq!(saved[1].after.as_deref(), Some("本轮"));
        assert_eq!(fs::read_to_string(&edits[0].path).unwrap(), "原文\r\n");
        assert!(!edits[1].path.exists());
        assert_eq!(fs::read_to_string(&edits[2].path).unwrap(), "已删");
    }

    #[test]
    fn rejects_foreign_hidden_non_markdown_and_stale_targets() {
        let a = tempdir().unwrap();
        let b = tempdir().unwrap();
        let outside = change(b.path(), "other.md", None, Some("其他"));
        assert!(verify(a.path(), &outside).is_err());
        for n in [".hidden.md", "document.docx"] {
            let c = change(a.path(), n, None, Some("keep"));
            assert!(verify(a.path(), &c).is_err());
        }
        let c = change(a.path(), "keep.md", None, Some("original"));
        fs::write(&c.path, "manual").unwrap();
        assert!(restore(a.path(), &[c], &a.path().join("journal"), apply).is_err());
        assert_eq!(
            fs::read_to_string(a.path().join("keep.md")).unwrap(),
            "manual"
        );
    }

    #[test]
    fn second_failure_reverses_prior_writes_and_deletions() {
        let dir = tempdir().unwrap();
        let root = dir.path();
        let edits = [
            change(root, "a.md", Some("old"), Some("updated")),
            change(root, "b.md", None, Some("new")),
            change(root, "c.md", Some("old"), None),
        ];
        let result = restore(root, &edits, &root.join("journal"), |p, v| {
            if p.ends_with("c.md") {
                return Err("simulated".into());
            }
            apply(p, v)
        });
        assert!(result.unwrap_err().contains("simulated"));
        assert_eq!(fs::read_to_string(&edits[0].path).unwrap(), "updated");
        assert_eq!(fs::read_to_string(&edits[1].path).unwrap(), "new");
        assert!(!edits[2].path.exists());
    }

    #[test]
    fn incomplete_snapshot_is_detected() {
        let dir = tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("ignore.txt"), "test").unwrap();
        fs::write(root.join("ignored.md"), [255]).unwrap();
        fs::write(root.join("too-big.md"), "a".repeat(1_500_001)).unwrap();
        assert_eq!(scan(root).unwrap().skipped_count, 2);
        for i in 0..601 {
            fs::write(root.join(format!("{i}.md")), "x").unwrap();
        }
        let snapshot = scan(root).unwrap();
        assert_eq!(snapshot.files.len(), 600);
        assert_eq!(snapshot.skipped_count, 3);
    }
}
