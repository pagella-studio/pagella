use super::{
    apply_no_window, find_bundled_python, find_system_python, locate_dev_project_root,
    plugin_storage_file, NEXT_PLUGIN_PROCESS_ID,
};
use crate::plugin_updater::{
    apply_download_mirror, sha256_hex, validate_plugin_id, validate_relative_path,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{ipc::Channel, AppHandle};
use tokio::process::Command;

const DEFAULT_MAX_BUNDLE_BYTES: u64 = 128 * 1024 * 1024;
const HARD_MAX_BUNDLE_BYTES: u64 = 512 * 1024 * 1024;
const ASSETS_STATE_FILE: &str = "assets-state.json";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PluginAssetBundleSpec {
    pub id: String,
    pub label: String,
    pub url: String,
    pub sha256: String,
    pub target_subdir: String,
    #[serde(default)]
    pub max_bytes: Option<u64>,
    #[serde(default)]
    pub expected_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PluginAssetProgress {
    pub stage: String,
    pub bundle_id: String,
    pub bundle_label: String,
    pub bundle_index: usize,
    pub bundle_total: usize,
    pub message: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct InstalledBundleRecord {
    sha256: String,
    subdir: String,
    size_bytes: u64,
    installed_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct AssetsStateFile {
    bundles: HashMap<String, InstalledBundleRecord>,
}

fn resolve_host_python_path() -> Result<PathBuf, String> {
    if let Some(bundled) = find_bundled_python() {
        return Ok(bundled);
    }
    if let Some(dev_root) = locate_dev_project_root() {
        #[cfg(target_os = "windows")]
        let venv_py = dev_root.join(".venv").join("Scripts").join("python.exe");
        #[cfg(not(target_os = "windows"))]
        let venv_py = dev_root.join(".venv").join("bin").join("python");
        if venv_py.is_file() {
            return Ok(venv_py);
        }
    }
    if let Some(sys_py) = find_system_python() {
        return Ok(sys_py);
    }
    Err("未找到可用的 Python 运行时".to_string())
}

fn plugin_data_root(app: &AppHandle, plugin_id: &str) -> Result<PathBuf, String> {
    let valid = validate_plugin_id(plugin_id)?;
    let storage = plugin_storage_file(app, &valid)?;
    let dir = storage
        .parent()
        .ok_or_else(|| "无法定位插件数据目录".to_string())?
        .to_path_buf();
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建插件数据目录：{e}"))?;
    Ok(dir)
}

fn read_assets_state(root: &Path) -> AssetsStateFile {
    let path = root.join(ASSETS_STATE_FILE);
    fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<AssetsStateFile>(&bytes).ok())
        .unwrap_or_default()
}

fn write_assets_state(root: &Path, state: &AssetsStateFile) -> Result<(), String> {
    let path = root.join(ASSETS_STATE_FILE);
    let bytes = serde_json::to_vec_pretty(state).map_err(|e| e.to_string())?;
    crate::plugin_storage::replace(&path, &bytes)
}

fn dir_size_bytes(path: &Path) -> u64 {
    if !path.exists() {
        return 0;
    }
    let mut total = 0u64;
    for entry in walkdir::WalkDir::new(path).into_iter().flatten() {
        if entry.file_type().is_file() {
            if let Ok(meta) = entry.metadata() {
                total = total.saturating_add(meta.len());
            }
        }
    }
    total
}

fn validate_bundle_id(id: &str) -> Result<String, String> {
    let trimmed = id.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
    {
        return Err(format!("资源包标识无效：{id}"));
    }
    Ok(trimmed.to_string())
}

fn validate_sha256(hash: &str) -> Result<String, String> {
    let lower = hash.trim().to_ascii_lowercase();
    if lower.len() != 64 || !lower.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("资源包 SHA256 格式无效".to_string());
    }
    Ok(lower)
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

async fn download_bundle_with_progress(
    url: &str,
    dest: &Path,
    mirror_prefix: Option<&str>,
    expected_bytes: u64,
    max_bytes: u64,
    progress_ctx: (&Channel<PluginAssetProgress>, &str, &str, usize, usize),
) -> Result<u64, String> {
    let safe_url = apply_download_mirror(url, mirror_prefix)?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建下载临时目录：{e}"))?;
    }
    let _ = fs::remove_file(dest);

    let (channel, bundle_id, bundle_label, bundle_index, bundle_total) = progress_ctx;
    let dest_poll = dest.to_path_buf();
    let max_attempts: usize = 5;
    let mut last_err = String::new();

    for attempt in 1..=max_attempts {
        let resume = attempt > 1 && fs::metadata(dest).map(|m| m.len() > 0).unwrap_or(false);
        let mut cmd = Command::new("curl");
        apply_no_window(&mut cmd);
        cmd.args([
            "--silent",
            "--show-error",
            "--fail",
            "--location",
            "--http1.1",
            "--ssl-no-revoke",
            "--max-redirs",
            "8",
            "--connect-timeout",
            "20",
            "--max-time",
            "900",
            "--speed-limit",
            "1024",
            "--speed-time",
            "30",
            "--proto",
            "=https",
        ]);
        if resume {
            cmd.args(["-C", "-"]);
        }
        cmd.arg("--output")
            .arg(dest)
            .args(["--", &safe_url])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::piped());

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("无法启动下载进程（curl）：{e}"))?;

        let mut last_sent = fs::metadata(&dest_poll).map(|m| m.len()).unwrap_or(0);
        let mut attempt_ok = false;

        loop {
            match child.try_wait() {
                Ok(Some(status)) => {
                    if status.success() {
                        attempt_ok = true;
                    } else {
                        let mut err_buf = String::new();
                        if let Some(mut stderr) = child.stderr.take() {
                            use tokio::io::AsyncReadExt;
                            let _ = stderr.read_to_string(&mut err_buf).await;
                        }
                        let detail = err_buf.trim().to_string();
                        if detail.contains("404") || detail.contains("401") || detail.contains("403") {
                            let _ = fs::remove_file(dest);
                            return Err(format!("下载 {bundle_label} 失败：{detail}"));
                        }
                        last_err = if detail.is_empty() {
                            format!("下载 {bundle_label} 失败（退出码 {:?}）", status.code())
                        } else {
                            format!("下载 {bundle_label} 失败：{detail}")
                        };
                    }
                    break;
                }
                Ok(None) => {
                    if let Ok(meta) = fs::metadata(&dest_poll) {
                        let bytes = meta.len();
                        if bytes > max_bytes {
                            let _ = child.kill().await;
                            let _ = fs::remove_file(dest);
                            return Err(format!("资源包 {bundle_label} 超出允许大小上限"));
                        }
                        if bytes != last_sent {
                            last_sent = bytes;
                            let pct = if expected_bytes > 0 {
                                Some(((bytes.min(expected_bytes) * 100) / expected_bytes) as u8)
                            } else {
                                None
                            };
                            let _ = channel.send(PluginAssetProgress {
                                stage: "downloading".to_string(),
                                bundle_id: bundle_id.to_string(),
                                bundle_label: bundle_label.to_string(),
                                bundle_index,
                                bundle_total,
                                message: if attempt > 1 {
                                    format!("正在续传 {bundle_label}（第 {attempt} 次）…")
                                } else {
                                    format!("正在下载 {bundle_label}…")
                                },
                                downloaded_bytes: bytes,
                                total_bytes: expected_bytes,
                                percent: pct,
                            });
                        }
                    }
                    tokio::time::sleep(Duration::from_millis(250)).await;
                }
                Err(e) => {
                    let _ = child.kill().await;
                    last_err = format!("下载进程异常：{e}");
                    break;
                }
            }
        }

        if attempt_ok {
            break;
        }
        if attempt == max_attempts {
            let _ = fs::remove_file(dest);
            return Err(last_err);
        }
        // If server rejected range resume (curl 33), clear partial file before next retry.
        if last_err.contains("curl: (33)") {
            let _ = fs::remove_file(dest);
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }

    let size = fs::metadata(dest)
        .map_err(|e| format!("无法读取已下载文件：{e}"))?
        .len();
    if size == 0 {
        let _ = fs::remove_file(dest);
        return Err(format!("资源包 {bundle_label} 下载为空"));
    }
    if size > max_bytes {
        let _ = fs::remove_file(dest);
        return Err(format!("资源包 {bundle_label} 超出允许大小上限"));
    }
    Ok(size)
}

async fn extract_zip_safe(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let py = resolve_host_python_path()?;
    let script = r#"
import os, sys, zipfile
zip_path, dest_dir = sys.argv[1], os.path.realpath(sys.argv[2])
os.makedirs(dest_dir, exist_ok=True)
with zipfile.ZipFile(zip_path, 'r') as zf:
    for info in zf.infolist():
        name = info.filename.replace('\\', '/')
        if not name or name.startswith('/') or '..' in name.split('/'):
            raise ValueError(f'unsafe zip entry: {info.filename}')
        target = os.path.realpath(os.path.join(dest_dir, name))
        if target != dest_dir and not target.startswith(dest_dir + os.sep):
            raise ValueError(f'zip slip detected: {info.filename}')
    zf.extractall(dest_dir)
"#;
    let mut cmd = Command::new(&py);
    apply_no_window(&mut cmd);
    cmd.arg("-B")
        .arg("-c")
        .arg(script)
        .arg(zip_path)
        .arg(dest_dir);
    let output = cmd
        .output()
        .await
        .map_err(|e| format!("无法调用解压程序：{e}"))?;
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "解压资源包失败".to_string()
        } else {
            format!("解压资源包失败：{err}")
        });
    }
    Ok(())
}

fn swap_directory_atomic(staging: &Path, target: &Path) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建目标父目录：{e}"))?;
    }
    let backup = target.with_file_name(format!(
        ".{}.old.{}",
        target.file_name().unwrap_or_default().to_string_lossy(),
        NEXT_PLUGIN_PROCESS_ID.fetch_add(1, Ordering::Relaxed)
    ));
    let had_target = target.exists();
    if had_target {
        fs::rename(target, &backup).map_err(|e| format!("无法切换旧目录：{e}"))?;
    }
    match fs::rename(staging, target) {
        Ok(()) => {
            if had_target {
                let _ = fs::remove_dir_all(&backup);
            }
            Ok(())
        }
        Err(e) => {
            if had_target {
                let _ = fs::rename(&backup, target);
            }
            Err(format!("无法写入目标目录：{e}"))
        }
    }
}

#[tauri::command]
pub(crate) fn plugin_resolve_host_python() -> Result<String, String> {
    Ok(resolve_host_python_path()?.to_string_lossy().to_string())
}

#[tauri::command]
pub(crate) fn plugin_get_data_dir(app: AppHandle, plugin_id: String) -> Result<String, String> {
    Ok(plugin_data_root(&app, &plugin_id)?
        .to_string_lossy()
        .to_string())
}

#[tauri::command]
pub(crate) fn plugin_get_asset_state(app: AppHandle, plugin_id: String) -> Result<Value, String> {
    let root = plugin_data_root(&app, &plugin_id)?;
    let state = read_assets_state(&root);
    let mut verified: HashMap<String, Value> = HashMap::new();
    let mut total_bytes = 0u64;
    for (id, rec) in &state.bundles {
        if let Ok(rel) = validate_relative_path(&rec.subdir) {
            let dir = root.join(rel);
            let exists = dir.is_dir();
            if exists {
                total_bytes = total_bytes.saturating_add(rec.size_bytes);
            }
            verified.insert(
                id.clone(),
                json!({
                    "sha256": rec.sha256,
                    "subdir": rec.subdir,
                    "sizeBytes": rec.size_bytes,
                    "installedAt": rec.installed_at,
                    "exists": exists,
                }),
            );
        }
    }
    Ok(json!({
        "dataDir": root.to_string_lossy().to_string(),
        "bundles": verified,
        "totalBytes": total_bytes,
    }))
}

#[tauri::command]
pub(crate) async fn plugin_install_asset_bundles(
    app: AppHandle,
    plugin_id: String,
    bundles: Vec<PluginAssetBundleSpec>,
    mirror_prefix: Option<String>,
    on_progress: Channel<PluginAssetProgress>,
) -> Result<Value, String> {
    if bundles.is_empty() || bundles.len() > 16 {
        return Err("资源包清单为空或数量超出上限".to_string());
    }
    let root = plugin_data_root(&app, &plugin_id)?;
    let mut state = read_assets_state(&root);
    let tmp_root = root.join(".downloads");
    fs::create_dir_all(&tmp_root).map_err(|e| format!("无法创建下载目录：{e}"))?;

    let total = bundles.len();
    let mut installed_count = 0usize;
    let mut skipped_count = 0usize;

    for (idx, spec) in bundles.iter().enumerate() {
        let bundle_id = validate_bundle_id(&spec.id)?;
        let expected_sha = validate_sha256(&spec.sha256)?;
        let rel_subdir = validate_relative_path(&spec.target_subdir)?;
        let target_dir = root.join(&rel_subdir);
        let max_bytes = spec
            .max_bytes
            .unwrap_or(DEFAULT_MAX_BUNDLE_BYTES)
            .min(HARD_MAX_BUNDLE_BYTES);
        let expected_bytes = spec.expected_bytes.unwrap_or(0);

        if let Some(existing) = state.bundles.get(&bundle_id) {
            if existing.sha256 == expected_sha && target_dir.is_dir() {
                skipped_count += 1;
                let _ = on_progress.send(PluginAssetProgress {
                    stage: "skipped".to_string(),
                    bundle_id: bundle_id.clone(),
                    bundle_label: spec.label.clone(),
                    bundle_index: idx + 1,
                    bundle_total: total,
                    message: format!("{} 已是最新，跳过下载", spec.label),
                    downloaded_bytes: existing.size_bytes,
                    total_bytes: existing.size_bytes,
                    percent: Some(100),
                });
                continue;
            }
        }

        let seq = NEXT_PLUGIN_PROCESS_ID.fetch_add(1, Ordering::Relaxed);
        let zip_file = tmp_root.join(format!("{bundle_id}.{seq}.zip"));
        let staging_dir = tmp_root.join(format!("{bundle_id}.{seq}.extract"));

        let _ = on_progress.send(PluginAssetProgress {
            stage: "downloading".to_string(),
            bundle_id: bundle_id.clone(),
            bundle_label: spec.label.clone(),
            bundle_index: idx + 1,
            bundle_total: total,
            message: format!("正在下载 {}…", spec.label),
            downloaded_bytes: 0,
            total_bytes: expected_bytes,
            percent: Some(0),
        });

        let downloaded_size = download_bundle_with_progress(
            &spec.url,
            &zip_file,
            mirror_prefix.as_deref(),
            expected_bytes,
            max_bytes,
            (&on_progress, &bundle_id, &spec.label, idx + 1, total),
        )
        .await?;

        let _ = on_progress.send(PluginAssetProgress {
            stage: "verifying".to_string(),
            bundle_id: bundle_id.clone(),
            bundle_label: spec.label.clone(),
            bundle_index: idx + 1,
            bundle_total: total,
            message: format!("正在校验 {} 完整性…", spec.label),
            downloaded_bytes: downloaded_size,
            total_bytes: downloaded_size,
            percent: Some(100),
        });

        let zip_clone = zip_file.clone();
        let actual_sha = tokio::task::spawn_blocking(move || -> Result<String, String> {
            let bytes = fs::read(&zip_clone).map_err(|e| format!("读取下载包失败：{e}"))?;
            Ok(sha256_hex(&bytes))
        })
        .await
        .map_err(|e| format!("校验任务异常：{e}"))??;

        if actual_sha != expected_sha {
            let _ = fs::remove_file(&zip_file);
            return Err(format!(
                "{} 完整性校验失败（SHA256 不匹配）",
                spec.label
            ));
        }

        let _ = on_progress.send(PluginAssetProgress {
            stage: "extracting".to_string(),
            bundle_id: bundle_id.clone(),
            bundle_label: spec.label.clone(),
            bundle_index: idx + 1,
            bundle_total: total,
            message: format!("正在解压 {}…", spec.label),
            downloaded_bytes: downloaded_size,
            total_bytes: downloaded_size,
            percent: Some(100),
        });

        let extract_res = extract_zip_safe(&zip_file, &staging_dir).await;
        let _ = fs::remove_file(&zip_file);
        if let Err(err) = extract_res {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(err);
        }

        if let Err(err) = swap_directory_atomic(&staging_dir, &target_dir) {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(err);
        }

        let unpacked_size = dir_size_bytes(&target_dir);
        state.bundles.insert(
            bundle_id.clone(),
            InstalledBundleRecord {
                sha256: expected_sha,
                subdir: spec.target_subdir.clone(),
                size_bytes: unpacked_size,
                installed_at: now_unix_secs(),
            },
        );
        write_assets_state(&root, &state)?;
        installed_count += 1;
    }

    let _ = fs::remove_dir_all(&tmp_root);
    let _ = on_progress.send(PluginAssetProgress {
        stage: "done".to_string(),
        bundle_id: String::new(),
        bundle_label: String::new(),
        bundle_index: total,
        bundle_total: total,
        message: "依赖安装完成".to_string(),
        downloaded_bytes: 0,
        total_bytes: 0,
        percent: Some(100),
    });

    Ok(json!({
        "dataDir": root.to_string_lossy().to_string(),
        "installed": installed_count,
        "skipped": skipped_count,
    }))
}

#[tauri::command]
pub(crate) fn plugin_remove_asset_bundles(
    app: AppHandle,
    plugin_id: String,
    subdirs: Vec<String>,
) -> Result<Value, String> {
    let root = plugin_data_root(&app, &plugin_id)?;
    let mut removed = 0usize;
    for sub in &subdirs {
        let rel = validate_relative_path(sub)?;
        let dir = root.join(rel);
        if dir.exists() {
            fs::remove_dir_all(&dir).map_err(|e| format!("无法清理目录 {sub}：{e}"))?;
            removed += 1;
        }
    }
    let tmp = root.join(".downloads");
    if tmp.exists() {
        let _ = fs::remove_dir_all(&tmp);
    }
    let state_path = root.join(ASSETS_STATE_FILE);
    if state_path.exists() {
        let _ = fs::remove_file(&state_path);
    }
    Ok(json!({ "removed": removed }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn validates_bundle_id_and_sha256() {
        assert!(validate_bundle_id("runtime-win64").is_ok());
        assert!(validate_bundle_id("model_v1.0").is_ok());
        assert!(validate_bundle_id("../bad").is_err());
        assert!(validate_bundle_id("").is_err());
        assert!(validate_sha256("a".repeat(64).as_str()).is_ok());
        assert!(validate_sha256("xyz").is_err());
    }

    #[test]
    fn swaps_and_persists_assets_state() {
        let dir = tempdir().unwrap();
        let root = dir.path();
        let staging = root.join("staging");
        let target = root.join("runtime");
        fs::create_dir_all(&staging).unwrap();
        fs::write(staging.join("ok.txt"), b"v1").unwrap();
        swap_directory_atomic(&staging, &target).unwrap();
        assert_eq!(fs::read(target.join("ok.txt")).unwrap(), b"v1");

        let staging2 = root.join("staging2");
        fs::create_dir_all(&staging2).unwrap();
        fs::write(staging2.join("ok.txt"), b"v2").unwrap();
        swap_directory_atomic(&staging2, &target).unwrap();
        assert_eq!(fs::read(target.join("ok.txt")).unwrap(), b"v2");

        let mut state = AssetsStateFile::default();
        state.bundles.insert(
            "runtime".into(),
            InstalledBundleRecord {
                sha256: "a".repeat(64),
                subdir: "runtime".into(),
                size_bytes: 2,
                installed_at: 123,
            },
        );
        write_assets_state(root, &state).unwrap();
        let loaded = read_assets_state(root);
        assert_eq!(loaded.bundles["runtime"].subdir, "runtime");
    }
}
