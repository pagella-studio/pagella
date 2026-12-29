use super::{
    apply_no_window, find_bundled_python, find_system_python, locate_dev_project_root,
    NEXT_PLUGIN_PROCESS_ID,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::Ordering;
use tauri::{ipc::Channel, AppHandle};
use tokio::process::Command;

const MAX_MANIFEST_BYTES: usize = 2 * 1024 * 1024;
const MAX_PLUGIN_ARCHIVE_BYTES: usize = 64 * 1024 * 1024;
const MAX_INSTALLER_BYTES: u64 = 512 * 1024 * 1024;
const MIN_INSTALLER_BYTES: u64 = 512 * 1024;
const MAX_APP_PATCH_BYTES: u64 = 128 * 1024 * 1024;
const MIN_APP_PATCH_BYTES: u64 = 100 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AppUpdateProgress {
    pub stage: &'static str,
    pub message: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: Option<u8>,
}

pub(crate) fn user_plugins_dir() -> Result<PathBuf, String> {
    let dir = dirs::config_dir()
        .ok_or_else(|| "无法定位用户配置目录".to_string())?
        .join("Pagella")
        .join("plugins");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建用户插件目录：{e}"))?;
    Ok(dir)
}

fn writable_plugin_target_root() -> Result<PathBuf, String> {
    if let Some(dev_root) = locate_dev_project_root() {
        let dir = dev_root.join("plugins");
        if fs::create_dir_all(&dir).is_ok() {
            return Ok(dir);
        }
    }
    user_plugins_dir()
}

pub(crate) fn validate_https_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Err("下载地址必须使用 https:// 协议".to_string());
    }
    if trimmed.len() > 2048 || trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("下载地址包含无效字符".to_string());
    }
    Ok(trimmed.to_string())
}

pub(crate) fn validate_plugin_id(id: &str) -> Result<String, String> {
    let trimmed = id.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(format!("插件标识无效：{id}"));
    }
    Ok(trimmed.to_string())
}

pub(crate) fn validate_relative_path(rel: &str) -> Result<PathBuf, String> {
    let normalized = rel.trim().replace('\\', "/");
    if normalized.is_empty() || normalized.starts_with('/') || normalized.contains(':') {
        return Err(format!("非法文件路径：{rel}"));
    }
    let path = PathBuf::from(&normalized);
    for comp in path.components() {
        match comp {
            Component::Normal(_) => {}
            _ => return Err(format!("文件路径不允许跨目录：{rel}")),
        }
    }
    Ok(path)
}

fn is_github_host(url: &str) -> bool {
    url.starts_with("https://github.com/")
        || url.starts_with("https://raw.githubusercontent.com/")
        || url.starts_with("https://objects.githubusercontent.com/")
}

pub(crate) fn apply_download_mirror(url: &str, mirror_prefix: Option<&str>) -> Result<String, String> {
    let safe_url = validate_https_url(url)?;
    let Some(raw_prefix) = mirror_prefix.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(safe_url);
    };
    if !is_github_host(&safe_url) {
        return Ok(safe_url);
    }
    let safe_prefix = validate_https_url(raw_prefix)?;
    let normalized = safe_prefix.trim_end_matches('/');
    Ok(format!("{normalized}/{safe_url}"))
}

fn parse_github_repo_slug(input: &str) -> Option<(String, String)> {
    let trimmed = input.trim().trim_end_matches('/');
    let rest = if let Some(r) = trimmed.strip_prefix("https://github.com/") {
        r
    } else if !trimmed.contains("://") {
        trimmed
    } else {
        return None;
    };
    let parts: Vec<&str> = rest.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() != 2 {
        return None;
    }
    let owner = parts[0];
    let repo = parts[1].trim_end_matches(".git");
    let valid_part = |s: &str| {
        !s.is_empty()
            && s.len() <= 100
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    };
    if valid_part(owner) && valid_part(repo) {
        Some((owner.to_string(), repo.to_string()))
    } else {
        None
    }
}

pub(crate) fn resolve_github_release_asset_url(
    source: &str,
    default_asset_name: &str,
) -> Result<String, String> {
    let trimmed = source.trim();
    if let Some((owner, repo)) = parse_github_repo_slug(trimmed) {
        return Ok(format!(
            "https://github.com/{owner}/{repo}/releases/latest/download/{default_asset_name}"
        ));
    }
    validate_https_url(trimmed)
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

async fn fetch_https_bytes(
    url: &str,
    mirror_prefix: Option<&str>,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    let effective_url = apply_download_mirror(url, mirror_prefix)?;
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
        "12",
        "--max-time",
        "60",
        "--proto",
        "=https",
        "-H",
        "User-Agent: Pagella-Updater/1.0",
        "--",
        &effective_url,
    ]);
    let output = cmd
        .output()
        .await
        .map_err(|e| format!("无法执行网络请求（curl）：{e}"))?;
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if err.is_empty() {
            format!("远端下载失败（状态码 {:?}）", output.status.code())
        } else {
            format!("远端下载失败：{err}")
        });
    }
    if output.stdout.len() > max_bytes {
        return Err(format!("远端文件超出大小限制（{} 字节）", output.stdout.len()));
    }
    Ok(output.stdout)
}

// Pure-Rust FIPS-180-4 SHA-256 (avoids adding external crypto crates).
pub(crate) fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in padded.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut hex = String::with_capacity(64);
    for word in h {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{word:08x}");
    }
    hex
}

fn remove_dir_safe(path: &Path) {
    if path.exists() {
        let _ = fs::remove_dir_all(path);
    }
}

async fn extract_plugin_zip_safe(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let py = resolve_host_python_path()?;
    let script = r#"
import os, sys, zipfile
zip_path, dest_dir = sys.argv[1], os.path.realpath(sys.argv[2])
os.makedirs(dest_dir, exist_ok=True)
with zipfile.ZipFile(zip_path, 'r') as zf:
    entries = zf.infolist()
    if len(entries) > 256:
        raise ValueError('plugin archive contains too many entries')
    for info in entries:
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
            "解压插件包失败".to_string()
        } else {
            format!("解压插件包失败：{err}")
        });
    }
    Ok(())
}

fn locate_extracted_plugin_root(extract_dir: &Path) -> Result<PathBuf, String> {
    if extract_dir.join("manifest.json").is_file() {
        return Ok(extract_dir.to_path_buf());
    }
    let mut subdirs: Vec<PathBuf> = Vec::new();
    for entry in fs::read_dir(extract_dir).map_err(|e| format!("读取解压目录失败：{e}"))? {
        let entry = entry.map_err(|e| format!("读取解压项失败：{e}"))?;
        let p = entry.path();
        if p.is_dir() {
            subdirs.push(p);
        }
    }
    if subdirs.len() == 1 && subdirs[0].join("manifest.json").is_file() {
        return Ok(subdirs.remove(0));
    }
    Err("插件压缩包中缺少 manifest.json".to_string())
}

#[tauri::command]
pub(crate) async fn fetch_app_update_manifest(
    repo: String,
    mirror_prefix: Option<String>,
) -> Result<Value, String> {
    let url = resolve_github_release_asset_url(&repo, "update.json")?;
    let bytes = fetch_https_bytes(&url, mirror_prefix.as_deref(), MAX_MANIFEST_BYTES).await?;
    let parsed: Value = serde_json::from_slice(&bytes)
        .map_err(|e| format!("主程序更新清单 JSON 解析失败：{e}"))?;
    if !parsed.is_object() {
        return Err("主程序更新清单格式无效：根节点必须是对象".to_string());
    }
    Ok(parsed)
}

#[tauri::command]
pub(crate) async fn fetch_plugin_release_manifest(
    source: String,
    mirror_prefix: Option<String>,
) -> Result<Value, String> {
    let url = resolve_github_release_asset_url(&source, "plugin-manifest.json")?;
    let bytes = fetch_https_bytes(&url, mirror_prefix.as_deref(), MAX_MANIFEST_BYTES).await?;
    let parsed: Value = serde_json::from_slice(&bytes)
        .map_err(|e| format!("插件更新清单 JSON 解析失败：{e}"))?;
    if !parsed.is_object() {
        return Err("插件更新清单格式无效：根节点必须是对象".to_string());
    }
    let id = parsed
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "插件更新清单缺少 id 字段".to_string())?;
    let _ = validate_plugin_id(id)?;
    let pkg = parsed
        .get("package")
        .and_then(|v| v.as_object())
        .ok_or_else(|| "插件更新清单缺少 package 信息".to_string())?;
    let pkg_url = pkg
        .get("url")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "插件更新清单缺少 package.url".to_string())?;
    let _ = validate_https_url(pkg_url)?;
    let pkg_sha = pkg
        .get("sha256")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if pkg_sha.len() != 64 || !pkg_sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("插件更新清单缺少有效的 package.sha256".to_string());
    }
    Ok(parsed)
}

#[tauri::command]
pub(crate) async fn install_remote_plugin(
    plugin_id: String,
    package_url: String,
    expected_sha256: String,
    mirror_prefix: Option<String>,
) -> Result<Value, String> {
    let safe_id = validate_plugin_id(&plugin_id)?;
    let expected = expected_sha256.trim().to_ascii_lowercase();
    if expected.len() != 64 || !expected.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("插件压缩包缺少有效的 SHA256 校验值".to_string());
    }

    let bytes = fetch_https_bytes(
        &package_url,
        mirror_prefix.as_deref(),
        MAX_PLUGIN_ARCHIVE_BYTES,
    )
    .await?;
    let actual = sha256_hex(&bytes);
    if actual != expected {
        return Err("插件压缩包完整性校验失败（SHA256 不匹配）".to_string());
    }

    let root = writable_plugin_target_root()?;
    let target_dir = root.join(&safe_id);
    let nonce = NEXT_PLUGIN_PROCESS_ID.fetch_add(1, Ordering::Relaxed);
    let work_dir = root.join(format!(".{safe_id}.install.{nonce}"));
    let zip_path = work_dir.join("plugin.zip");
    let extract_dir = work_dir.join("extract");
    let backup_dir = root.join(format!(".{safe_id}.backup.{nonce}"));

    remove_dir_safe(&work_dir);
    fs::create_dir_all(&extract_dir).map_err(|e| format!("创建临时目录失败：{e}"))?;
    if let Err(e) = fs::write(&zip_path, &bytes) {
        remove_dir_safe(&work_dir);
        return Err(format!("写入临时插件包失败：{e}"));
    }

    if let Err(e) = extract_plugin_zip_safe(&zip_path, &extract_dir).await {
        remove_dir_safe(&work_dir);
        return Err(e);
    }
    let _ = fs::remove_file(&zip_path);

    let extracted_root = match locate_extracted_plugin_root(&extract_dir) {
        Ok(p) => p,
        Err(e) => {
            remove_dir_safe(&work_dir);
            return Err(e);
        }
    };

    // Confirm manifest.json is valid JSON and its id (if present) matches safe_id.
    let manifest_raw = fs::read_to_string(extracted_root.join("manifest.json"))
        .map_err(|e| format!("读取插件 manifest.json 失败：{e}"))?;
    let manifest_val: Value = serde_json::from_str(&manifest_raw)
        .map_err(|e| format!("插件 manifest.json 解析失败：{e}"))?;
    if let Some(mid) = manifest_val.get("id").and_then(|v| v.as_str()) {
        if mid.trim() != safe_id {
            remove_dir_safe(&work_dir);
            return Err(format!("插件包内 manifest.id（{mid}）与目标插件（{safe_id}）不一致"));
        }
    }

    let had_existing = target_dir.exists();
    if had_existing {
        remove_dir_safe(&backup_dir);
        if let Err(e) = fs::rename(&target_dir, &backup_dir) {
            remove_dir_safe(&work_dir);
            return Err(format!("备份旧版插件失败：{e}"));
        }
    }

    if let Err(e) = fs::rename(&extracted_root, &target_dir) {
        remove_dir_safe(&work_dir);
        if had_existing {
            let _ = fs::rename(&backup_dir, &target_dir);
        }
        return Err(format!("替换插件目录失败：{e}"));
    }

    remove_dir_safe(&work_dir);
    if had_existing {
        remove_dir_safe(&backup_dir);
    }

    Ok(json!({
        "id": safe_id,
        "dir": target_dir.to_string_lossy(),
        "version": manifest_val.get("version").and_then(|v| v.as_str()).unwrap_or("1.0.0"),
    }))
}

#[tauri::command]
pub(crate) fn uninstall_external_plugin(plugin_id: String) -> Result<Value, String> {
    let safe_id = validate_plugin_id(&plugin_id)?;
    let mut removed = false;
    let target_root = writable_plugin_target_root()?;
    let target_dir = target_root.join(&safe_id);
    if target_dir.exists() {
        fs::remove_dir_all(&target_dir).map_err(|e| format!("无法删除插件目录：{e}"))?;
        removed = true;
    }
    if let Ok(user_root) = user_plugins_dir() {
        if user_root != target_root {
            let user_dir = user_root.join(&safe_id);
            if user_dir.exists() {
                fs::remove_dir_all(&user_dir).map_err(|e| format!("无法删除用户插件目录：{e}"))?;
                removed = true;
            }
        }
    }
    Ok(json!({ "id": safe_id, "removed": removed }))
}

async fn fetch_content_length(url: &str) -> u64 {
    let mut cmd = Command::new("curl");
    apply_no_window(&mut cmd);
    cmd.args([
        "--silent",
        "--head",
        "--location",
        "--http1.1",
        "--ssl-no-revoke",
        "--max-redirs",
        "8",
        "--connect-timeout",
        "8",
        "--max-time",
        "12",
        "--proto",
        "=https",
        "--",
        url,
    ]);
    let Ok(output) = cmd.output().await else {
        return 0;
    };
    let text = String::from_utf8_lossy(&output.stdout);
    let mut latest = 0u64;
    for line in text.lines() {
        let lower = line.to_ascii_lowercase();
        if let Some(rest) = lower.strip_prefix("content-length:") {
            if let Ok(val) = rest.trim().parse::<u64>() {
                if val > 0 {
                    latest = val;
                }
            }
        }
    }
    latest
}

fn parse_runtime_version(raw: &str) -> Vec<u64> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    if trimmed.is_empty() {
        return vec![1];
    }
    let parts: Vec<u64> = trimmed
        .split('.')
        .map(|s| s.trim().parse::<u64>().unwrap_or(0))
        .collect();
    if parts.is_empty() {
        vec![1]
    } else {
        parts
    }
}

pub(crate) fn compare_runtime_versions(local: &str, required: &str) -> std::cmp::Ordering {
    let a = parse_runtime_version(local);
    let b = parse_runtime_version(required);
    let len = a.len().max(b.len());
    for i in 0..len {
        let av = *a.get(i).unwrap_or(&0);
        let bv = *b.get(i).unwrap_or(&0);
        match av.cmp(&bv) {
            std::cmp::Ordering::Equal => continue,
            other => return other,
        }
    }
    std::cmp::Ordering::Equal
}

pub(crate) fn read_local_runtime_version() -> String {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for rel in ["resources/runtime/.runtime-version", "runtime/.runtime-version"] {
                let marker = dir.join(rel);
                if let Ok(text) = fs::read_to_string(&marker) {
                    let v = text.trim();
                    if !v.is_empty() {
                        return v.to_string();
                    }
                }
            }
        }
    }
    "1".to_string()
}

#[tauri::command]
pub(crate) fn get_local_runtime_version() -> String {
    read_local_runtime_version()
}

pub(crate) fn cleanup_update_leftovers() {
    if let Ok(exe) = std::env::current_exe() {
        let bak = exe.with_extension("exe.bak");
        if bak.exists() {
            let _ = fs::remove_file(&bak);
        }
    }
    let update_dir = std::env::temp_dir().join("Pagella-updates");
    if let Ok(entries) = fs::read_dir(&update_dir) {
        let now = std::time::SystemTime::now();
        for entry in entries.flatten() {
            let p = entry.path();
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if !name.starts_with("update_") || !name.ends_with(".ps1") {
                continue;
            }
            let stale = fs::metadata(&p)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| now.duration_since(t).ok())
                .map(|d| d.as_secs() > 3600)
                .unwrap_or(false);
            if stale {
                let _ = fs::remove_file(&p);
            }
        }
    }
}

fn verify_sha256_file(path: &Path, expected_sha256: Option<&str>, label: &str) -> Result<(), String> {
    let Some(expected) = expected_sha256.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(());
    };
    let expected_lower = expected.to_ascii_lowercase();
    if expected_lower.len() != 64 || !expected_lower.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(format!("{label} SHA256 校验值格式无效"));
    }
    let bytes = fs::read(path).map_err(|e| format!("读取{label}以校验完整性失败：{e}"))?;
    let actual = sha256_hex(&bytes);
    if actual != expected_lower {
        return Err(format!("{label}完整性校验失败（SHA256 不匹配）"));
    }
    Ok(())
}

fn validate_pe_binary(path: &Path, label: &str) -> Result<u64, String> {
    let meta = fs::metadata(path).map_err(|e| format!("无法读取{label}文件：{e}"))?;
    let size = meta.len();
    if size < MIN_INSTALLER_BYTES {
        return Err(format!("下载的{label}不完整或无效"));
    }
    if size > MAX_INSTALLER_BYTES {
        return Err(format!("下载的{label}超过大小限制"));
    }
    let mut head = [0u8; 2];
    use std::io::Read;
    let mut file = fs::File::open(path).map_err(|e| format!("无法校验{label}：{e}"))?;
    file.read_exact(&mut head)
        .map_err(|e| format!("无法读取{label}文件头：{e}"))?;
    if head != *b"MZ" {
        return Err(format!("下载的内容不是有效的 Windows 可执行文件（MZ 头不匹配）"));
    }
    Ok(size)
}

fn validate_downloaded_installer(path: &Path, expected_sha256: Option<&str>) -> Result<u64, String> {
    let size = validate_pe_binary(path, "安装包")?;
    verify_sha256_file(path, expected_sha256, "安装包")?;
    Ok(size)
}

fn validate_downloaded_app_patch(path: &Path, expected_sha256: Option<&str>) -> Result<u64, String> {
    let meta = fs::metadata(path).map_err(|e| format!("无法读取更新包文件：{e}"))?;
    let size = meta.len();
    if size < MIN_APP_PATCH_BYTES {
        return Err("下载的更新包不完整或无效".to_string());
    }
    if size > MAX_APP_PATCH_BYTES {
        return Err("下载的更新包超过大小限制".to_string());
    }
    let mut head = [0u8; 4];
    use std::io::Read;
    let mut file = fs::File::open(path).map_err(|e| format!("无法校验更新包：{e}"))?;
    file.read_exact(&mut head)
        .map_err(|e| format!("无法读取更新包文件头：{e}"))?;
    if head != [b'P', b'K', 0x03, 0x04] {
        return Err("下载的内容不是有效的 zip 更新包".to_string());
    }
    verify_sha256_file(path, expected_sha256, "更新包")?;
    Ok(size)
}

#[cfg(target_os = "windows")]
fn ps_single_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

#[cfg(target_os = "windows")]
fn check_dir_writable(dir: &Path) -> bool {
    let probe = dir.join(format!(
        ".pagella_write_probe_{}_{}",
        std::process::id(),
        NEXT_PLUGIN_PROCESS_ID.fetch_add(1, Ordering::Relaxed)
    ));
    match fs::write(&probe, b"ok") {
        Ok(()) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

#[cfg(target_os = "windows")]
fn build_replace_exe_script(old_pid: u32, new_exe: &Path, target_exe: &Path, stage_dir: &Path) -> String {
    let new_q = ps_single_quote(&new_exe.to_string_lossy());
    let target_q = ps_single_quote(&target_exe.to_string_lossy());
    let bak_q = ps_single_quote(&target_exe.with_extension("exe.bak").to_string_lossy());
    let stage_q = ps_single_quote(&stage_dir.to_string_lossy());
    format!(
        concat!(
            "$ErrorActionPreference = 'Stop'\r\n",
            "$oldPid = {old_pid}\r\n",
            "$newExe = {new_q}\r\n",
            "$targetExe = {target_q}\r\n",
            "$bakExe = {bak_q}\r\n",
            "$stageDir = {stage_q}\r\n",
            "for ($i = 0; $i -lt 120; $i++) {{\r\n",
            "  if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {{ break }}\r\n",
            "  Start-Sleep -Milliseconds 250\r\n",
            "}}\r\n",
            "if (Test-Path -LiteralPath $bakExe) {{ Remove-Item -Force -LiteralPath $bakExe -ErrorAction SilentlyContinue }}\r\n",
            "$moved = $false\r\n",
            "$lastErr = ''\r\n",
            "for ($i = 0; $i -lt 20; $i++) {{\r\n",
            "  try {{\r\n",
            "    Move-Item -Force -LiteralPath $targetExe -Destination $bakExe\r\n",
            "    $moved = $true\r\n",
            "    break\r\n",
            "  }} catch {{\r\n",
            "    $lastErr = $_.Exception.Message\r\n",
            "    Start-Sleep -Milliseconds 250\r\n",
            "  }}\r\n",
            "}}\r\n",
            "if (-not $moved) {{ throw \"Unable to replace Pagella executable: $lastErr\" }}\r\n",
            "try {{\r\n",
            "  Copy-Item -Force -LiteralPath $newExe -Destination $targetExe\r\n",
            "}} catch {{\r\n",
            "  Move-Item -Force -LiteralPath $bakExe -Destination $targetExe -ErrorAction SilentlyContinue\r\n",
            "  throw\r\n",
            "}}\r\n",
            "Start-Process -FilePath $targetExe\r\n",
            "Remove-Item -Recurse -Force -LiteralPath $stageDir -ErrorAction SilentlyContinue\r\n",
            "Remove-Item -Force -LiteralPath $PSCommandPath -ErrorAction SilentlyContinue\r\n"
        ),
        old_pid = old_pid,
        new_q = new_q,
        target_q = target_q,
        bak_q = bak_q,
        stage_q = stage_q,
    )
}

#[cfg(target_os = "windows")]
fn build_silent_nsis_script(old_pid: u32, setup_exe: &Path, target_exe: &Path) -> String {
    let setup_q = ps_single_quote(&setup_exe.to_string_lossy());
    let target_q = ps_single_quote(&target_exe.to_string_lossy());
    format!(
        concat!(
            "$ErrorActionPreference = 'Stop'\r\n",
            "$oldPid = {old_pid}\r\n",
            "$setupExe = {setup_q}\r\n",
            "$targetExe = {target_q}\r\n",
            "for ($i = 0; $i -lt 120; $i++) {{\r\n",
            "  if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {{ break }}\r\n",
            "  Start-Sleep -Milliseconds 250\r\n",
            "}}\r\n",
            "$proc = Start-Process -FilePath $setupExe -ArgumentList '/S' -Wait -PassThru\r\n",
            "if ($proc.ExitCode -eq 0 -and (Test-Path -LiteralPath $targetExe)) {{\r\n",
            "  Start-Process -FilePath $targetExe\r\n",
            "}}\r\n",
            "Remove-Item -Force -LiteralPath $PSCommandPath -ErrorAction SilentlyContinue\r\n"
        ),
        old_pid = old_pid,
        setup_q = setup_q,
        target_q = target_q,
    )
}

#[cfg(target_os = "windows")]
fn build_elevated_updater_command(script_path: &Path) -> String {
    // PowerShell `-File` uses Windows argv parsing (double quotes, not single quotes).
    // Build the double-quoted `-File` argument using `[char]34` so the outer
    // `-Command` string contains no literal double quotes.
    let path_q = ps_single_quote(&script_path.to_string_lossy());
    format!(
        "$ErrorActionPreference = 'Stop'; $q = [char]34; $p = {path_q}; Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ' + $q + $p + $q)"
    )
}

#[cfg(target_os = "windows")]
fn write_powershell_script(script_path: &Path, script: &str) -> Result<(), String> {
    // Prefix UTF-8 BOM so Windows PowerShell 5.1 reads non-ASCII paths reliably.
    let mut bytes = Vec::with_capacity(script.len() + 3);
    bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    bytes.extend_from_slice(script.as_bytes());
    fs::write(script_path, bytes).map_err(|e| format!("写入更新脚本失败：{e}"))
}

#[cfg(target_os = "windows")]
fn launch_updater_script(script_path: &Path, needs_elevation: bool) -> Result<(), String> {
    if needs_elevation {
        let cmd_str = build_elevated_updater_command(script_path);
        let mut launcher = std::process::Command::new("powershell.exe");
        apply_no_window_std(&mut launcher);
        launcher.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &cmd_str]);
        let status = launcher
            .status()
            .map_err(|e| format!("请求管理员权限更新失败：{e}"))?;
        if !status.success() {
            return Err("已取消管理员授权，未执行更新".to_string());
        }
        return Ok(());
    }
    let mut launcher = std::process::Command::new("powershell.exe");
    apply_no_window_std(&mut launcher);
    launcher.args([
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-WindowStyle",
        "Hidden",
        "-File",
        &script_path.to_string_lossy(),
    ]);
    launcher
        .spawn()
        .map_err(|e| format!("启动更新辅助进程失败：{e}"))?;
    Ok(())
}

#[cfg(target_os = "windows")]
fn apply_no_window_std(cmd: &mut std::process::Command) {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(super::CREATE_NO_WINDOW);
}

async fn download_file_with_progress(
    effective_url: &str,
    partial_path: &Path,
    label: &str,
    on_progress: &Channel<AppUpdateProgress>,
) -> Result<u64, String> {
    let total_bytes = fetch_content_length(effective_url).await;
    let _ = on_progress.send(AppUpdateProgress {
        stage: "downloading",
        message: format!("正在下载{label}…"),
        downloaded_bytes: 0,
        total_bytes,
        percent: if total_bytes > 0 { Some(0) } else { None },
    });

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
        "15",
        "--max-time",
        "600",
        "--proto",
        "=https",
        "-o",
        &partial_path.to_string_lossy(),
        "--",
        effective_url,
    ]);

    let mut child = cmd
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("无法启动下载进程（curl）：{e}"))?;

    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                let downloaded = fs::metadata(partial_path).map(|m| m.len()).unwrap_or(0);
                let percent = if total_bytes > 0 {
                    Some(((downloaded.saturating_mul(100)) / total_bytes).min(99) as u8)
                } else {
                    None
                };
                let _ = on_progress.send(AppUpdateProgress {
                    stage: "downloading",
                    message: format!("正在下载{label}…"),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    percent,
                });
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            }
            Err(e) => {
                let _ = fs::remove_file(partial_path);
                return Err(format!("下载过程异常：{e}"));
            }
        }
    };

    if !status.success() {
        let mut stderr_buf = Vec::new();
        if let Some(mut stderr) = child.stderr.take() {
            use tokio::io::AsyncReadExt;
            let _ = stderr.read_to_end(&mut stderr_buf).await;
        }
        let _ = fs::remove_file(partial_path);
        let err = String::from_utf8_lossy(&stderr_buf).trim().to_string();
        return Err(if err.is_empty() {
            format!("{label}下载失败（状态码 {:?}）", status.code())
        } else {
            format!("{label}下载失败：{err}")
        });
    }
    Ok(total_bytes)
}

#[tauri::command]
pub(crate) async fn download_and_install_app_update(
    app: AppHandle,
    version: String,
    download_url: String,
    expected_sha256: Option<String>,
    mirror_prefix: Option<String>,
    app_patch_url: Option<String>,
    app_patch_sha256: Option<String>,
    min_runtime_version: Option<String>,
    on_progress: Channel<AppUpdateProgress>,
) -> Result<(), String> {
    let safe_ver = version.trim().trim_start_matches('v').to_string();
    if safe_ver.is_empty()
        || safe_ver.len() > 48
        || !safe_ver
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-' || b == b'_')
    {
        return Err(format!("无效的版本号：{version}"));
    }

    let local_rt = read_local_runtime_version();
    let patch_url_opt = app_patch_url.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let use_app_patch = patch_url_opt.is_some()
        && compare_runtime_versions(&local_rt, min_runtime_version.as_deref().unwrap_or("1"))
            != std::cmp::Ordering::Less;

    let update_dir = std::env::temp_dir().join("Pagella-updates");
    fs::create_dir_all(&update_dir).map_err(|e| format!("创建临时更新目录失败：{e}"))?;

    #[cfg(target_os = "windows")]
    {
        let current_exe =
            std::env::current_exe().map_err(|e| format!("无法定位当前程序路径：{e}"))?;
        let exe_dir = current_exe
            .parent()
            .ok_or_else(|| "无法定位当前程序目录".to_string())?;
        let needs_elevation = !check_dir_writable(exe_dir);

        if use_app_patch {
            let effective_url = apply_download_mirror(patch_url_opt.unwrap(), mirror_prefix.as_deref())?;
            let _ = on_progress.send(AppUpdateProgress {
                stage: "resolving",
                message: format!("正在获取 v{safe_ver} 增量更新包…"),
                downloaded_bytes: 0,
                total_bytes: 0,
                percent: None,
            });
            let zip_name = format!("Pagella_{safe_ver}_win64-app.zip");
            let zip_path = update_dir.join(&zip_name);
            let partial_path = update_dir.join(format!("{zip_name}.part"));
            let _ = fs::remove_file(&partial_path);

            let total_bytes =
                download_file_with_progress(&effective_url, &partial_path, "增量更新包", &on_progress)
                    .await?;

            let _ = on_progress.send(AppUpdateProgress {
                stage: "verifying",
                message: "正在校验并解压更新包…".to_string(),
                downloaded_bytes: total_bytes,
                total_bytes,
                percent: Some(99),
            });

            let partial_clone = partial_path.clone();
            let expected_clone = app_patch_sha256.clone();
            let final_size = tokio::task::spawn_blocking(move || {
                validate_downloaded_app_patch(&partial_clone, expected_clone.as_deref())
            })
            .await
            .map_err(|e| format!("校验任务异常：{e}"))??;

            let _ = fs::remove_file(&zip_path);
            fs::rename(&partial_path, &zip_path).map_err(|e| format!("保存更新包失败：{e}"))?;

            let stage_dir = update_dir.join(format!("stage_{safe_ver}"));
            let _ = fs::remove_dir_all(&stage_dir);
            fs::create_dir_all(&stage_dir).map_err(|e| format!("创建解压目录失败：{e}"))?;
            extract_plugin_zip_safe(&zip_path, &stage_dir).await?;
            let _ = fs::remove_file(&zip_path);

            let staged_exe = stage_dir.join("pagella.exe");
            let staged_clone = staged_exe.clone();
            tokio::task::spawn_blocking(move || validate_pe_binary(&staged_clone, "主程序"))
                .await
                .map_err(|e| format!("校验主程序异常：{e}"))??;

            let script_path = update_dir.join(format!("update_apply_{safe_ver}.ps1"));
            let script =
                build_replace_exe_script(std::process::id(), &staged_exe, &current_exe, &stage_dir);
            write_powershell_script(&script_path, &script)?;

            let _ = on_progress.send(AppUpdateProgress {
                stage: "launching",
                message: if needs_elevation {
                    "正在请求授权并重启完成更新…".to_string()
                } else {
                    "下载完成，正在重启完成更新…".to_string()
                },
                downloaded_bytes: final_size,
                total_bytes: final_size,
                percent: Some(100),
            });

            launch_updater_script(&script_path, needs_elevation)?;
        } else {
            let effective_url = apply_download_mirror(&download_url, mirror_prefix.as_deref())?;
            let _ = on_progress.send(AppUpdateProgress {
                stage: "resolving",
                message: format!("正在获取 v{safe_ver} 安装包信息…"),
                downloaded_bytes: 0,
                total_bytes: 0,
                percent: None,
            });
            let final_name = format!("Pagella_{safe_ver}_x64-setup.exe");
            let target_path = update_dir.join(&final_name);
            let partial_path = update_dir.join(format!("{final_name}.part"));
            let _ = fs::remove_file(&partial_path);

            let total_bytes =
                download_file_with_progress(&effective_url, &partial_path, "安装包", &on_progress)
                    .await?;

            let _ = on_progress.send(AppUpdateProgress {
                stage: "verifying",
                message: "正在校验安装包完整性…".to_string(),
                downloaded_bytes: total_bytes,
                total_bytes,
                percent: Some(99),
            });

            let partial_clone = partial_path.clone();
            let expected_clone = expected_sha256.clone();
            let final_size = tokio::task::spawn_blocking(move || {
                validate_downloaded_installer(&partial_clone, expected_clone.as_deref())
            })
            .await
            .map_err(|e| format!("校验任务异常：{e}"))??;

            let _ = fs::remove_file(&target_path);
            fs::rename(&partial_path, &target_path).map_err(|e| format!("保存安装包失败：{e}"))?;

            let script_path = update_dir.join(format!("update_nsis_{safe_ver}.ps1"));
            let script = build_silent_nsis_script(std::process::id(), &target_path, &current_exe);
            write_powershell_script(&script_path, &script)?;

            let _ = on_progress.send(AppUpdateProgress {
                stage: "launching",
                message: "下载完成，正在静默更新并重启…".to_string(),
                downloaded_bytes: final_size,
                total_bytes: final_size,
                percent: Some(100),
            });

            launch_updater_script(&script_path, needs_elevation)?;
        }

        let app_handle = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(350)).await;
            app_handle.exit(0);
        });
        return Ok(());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, download_url, expected_sha256, mirror_prefix, on_progress, use_app_patch, update_dir);
        Err("当前平台暂不支持自动更新".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_github_release_urls() {
        assert_eq!(
            resolve_github_release_asset_url("pagella-studio/pagella", "update.json").unwrap(),
            "https://github.com/pagella-studio/pagella/releases/latest/download/update.json"
        );
        assert_eq!(
            resolve_github_release_asset_url(
                "https://github.com/pagella-studio/canvas/",
                "plugin-manifest.json"
            )
            .unwrap(),
            "https://github.com/pagella-studio/canvas/releases/latest/download/plugin-manifest.json"
        );
        assert_eq!(
            resolve_github_release_asset_url(
                "https://example.com/custom/plugin-manifest.json",
                "plugin-manifest.json"
            )
            .unwrap(),
            "https://example.com/custom/plugin-manifest.json"
        );
    }

    #[test]
    fn applies_download_mirror_only_to_github_urls() {
        let gh = "https://github.com/pagella-studio/pagella/releases/latest/download/update.json";
        assert_eq!(
            apply_download_mirror(gh, Some("https://mirror.example.com/")).unwrap(),
            "https://mirror.example.com/https://github.com/pagella-studio/pagella/releases/latest/download/update.json"
        );
        assert_eq!(apply_download_mirror(gh, Some("")).unwrap(), gh);
        let non_gh = "https://example.org/file.zip";
        assert_eq!(
            apply_download_mirror(non_gh, Some("https://mirror.example.com")).unwrap(),
            non_gh
        );
    }

    #[test]
    fn computes_known_sha256() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn compares_runtime_versions() {
        use std::cmp::Ordering;
        assert_eq!(compare_runtime_versions("1", "1"), Ordering::Equal);
        assert_eq!(compare_runtime_versions("2", "1"), Ordering::Greater);
        assert_eq!(compare_runtime_versions("1", "2"), Ordering::Less);
        assert_eq!(compare_runtime_versions("1.2", "1.10"), Ordering::Less);
        assert_eq!(compare_runtime_versions("1.0", "1"), Ordering::Equal);
        assert_eq!(compare_runtime_versions("", "1"), Ordering::Equal);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn builds_safe_replace_script_with_rollback() {
        let script = build_replace_exe_script(
            1234,
            Path::new("C:\\Temp\\it's\\pagella.exe"),
            Path::new("C:\\Program Files\\Pagella\\pagella.exe"),
            Path::new("C:\\Temp\\stage"),
        );
        assert!(script.contains("$oldPid = 1234"));
        assert!(script.contains("'C:\\Temp\\it''s\\pagella.exe'"));
        assert!(script.contains("exe.bak"));
        assert!(script.contains("catch {"));
        assert!(script.contains("Start-Process -FilePath $targetExe"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn builds_elevated_updater_command_without_single_quoted_file_arg() {
        let cmd = build_elevated_updater_command(Path::new(
            "C:\\Users\\it's me\\AppData\\Local\\Temp\\Pagella-updates\\update_apply_1.3.1.ps1",
        ));
        assert!(cmd.contains("$ErrorActionPreference = 'Stop'"));
        assert!(cmd.contains("$q = [char]34"));
        assert!(cmd.contains("$p = 'C:\\Users\\it''s me\\AppData\\Local\\Temp\\Pagella-updates\\update_apply_1.3.1.ps1'"));
        assert!(cmd.contains("'-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ' + $q + $p + $q"));
        assert!(!cmd.contains('"'));
    }

    #[test]
    fn builds_valid_pe_and_zip_checks() {
        let dir = tempfile::tempdir().unwrap();
        let bad = dir.path().join("bad.bin");
        fs::write(&bad, vec![0u8; MIN_INSTALLER_BYTES as usize]).unwrap();
        assert!(validate_pe_binary(&bad, "测试").is_err());

        let mut pe = vec![0u8; MIN_INSTALLER_BYTES as usize];
        pe[0] = b'M';
        pe[1] = b'Z';
        let good = dir.path().join("good.exe");
        fs::write(&good, &pe).unwrap();
        assert_eq!(validate_pe_binary(&good, "测试").unwrap(), pe.len() as u64);

        let mut zip = vec![0u8; MIN_APP_PATCH_BYTES as usize];
        zip[..4].copy_from_slice(&[b'P', b'K', 0x03, 0x04]);
        let good_zip = dir.path().join("patch.zip");
        fs::write(&good_zip, &zip).unwrap();
        let hash = sha256_hex(&zip);
        assert_eq!(
            validate_downloaded_app_patch(&good_zip, Some(&hash)).unwrap(),
            zip.len() as u64
        );
        assert!(validate_downloaded_app_patch(&good_zip, Some(&"0".repeat(64))).is_err());
    }
}
