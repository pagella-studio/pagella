use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{ChildStdin, Command};
use tokio::sync::Mutex as AsyncMutex;
use walkdir::WalkDir;

mod workspace_git;
mod plugin_storage;
mod plugin_assets;
mod agent_catalog;
mod markdown_checkpoint;
mod plugin_updater;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

static NEXT_PLUGIN_PROCESS_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Default)]
struct PluginProcessState {
    processes: Arc<AsyncMutex<HashMap<String, PluginProcessEntry>>>,
}

struct PluginProcessEntry {
    pid: Option<u32>,
    stdin: Option<Arc<AsyncMutex<ChildStdin>>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PluginProcessSpawnRequest {
    #[allow(dead_code)]
    plugin_id: String,
    file: String,
    #[serde(default)]
    args: Vec<String>,
    cwd: Option<String>,
    env: Option<HashMap<String, String>>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum PluginProcessEvent {
    Stdout { line: String },
    Stderr { line: String },
    Exit { code: Option<i32> },
    Error { message: String },
}

fn build_plugin_process_command(file: &str, args: &[String]) -> Result<Command, String> {
    #[cfg(target_os = "windows")]
    {
        let lower = file.to_ascii_lowercase();
        if lower.ends_with(".cmd") || lower.ends_with(".bat") {
            let quote = |value: &str| format!("\"{}\"", value.replace('"', "\"\""));
            let mut line = quote(file);
            for arg in args {
                line.push(' ');
                line.push_str(&quote(arg));
            }
            let mut command = Command::new("cmd.exe");
            command.arg("/D").arg("/S").arg("/C");
            use std::os::windows::process::CommandExt;
            command.as_std_mut().raw_arg(format!("\"{line}\""));
            return Ok(command);
        }
    }
    let mut command = Command::new(file);
    command.args(args);
    Ok(command)
}

async fn kill_plugin_process_tree(pid: u32) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let status = tokio::task::spawn_blocking(move || {
        use std::os::windows::process::CommandExt;
        let mut command = std::process::Command::new("taskkill");
        command
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
    })
    .await
    .map_err(|error| error.to_string())?;
    #[cfg(not(target_os = "windows"))]
    let status = tokio::process::Command::new("kill")
        .args(["-TERM", &pid.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .await;

    let status = status.map_err(|error| format!("无法终止子进程：{error}"))?;
    if !status.success() {
        return Err(format!("终止子进程失败：{status}"));
    }
    Ok(())
}

#[tauri::command]
async fn plugin_process_spawn(
    state: tauri::State<'_, PluginProcessState>,
    request: PluginProcessSpawnRequest,
    on_event: tauri::ipc::Channel<PluginProcessEvent>,
) -> Result<String, String> {
    let file = request.file.trim();
    if file.is_empty() {
        return Err("可执行文件路径不能为空".into());
    }
    let mut command = build_plugin_process_command(file, &request.args)?;
    apply_no_window(&mut command);
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(cwd) = request.cwd.as_deref().map(str::trim).filter(|value| !value.is_empty()) {
        if !Path::new(cwd).is_dir() {
            return Err(format!("工作目录不存在：{cwd}"));
        }
        command.current_dir(cwd);
    }
    if let Some(env) = request.env {
        for (key, value) in env {
            if key.is_empty() || key.contains('\0') || value.contains('\0') {
                continue;
            }
            command.env(key, value);
        }
    }
    let mut child = command
        .spawn()
        .map_err(|error| format!("无法启动 {}：{error}", file))?;
    let stdin = child.stdin.take().map(|pipe| Arc::new(AsyncMutex::new(pipe)));
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let pid = child.id();
    let process_id = format!(
        "plugin-{}-{}",
        std::process::id(),
        NEXT_PLUGIN_PROCESS_ID.fetch_add(1, Ordering::Relaxed)
    );
    state.processes.lock().await.insert(
        process_id.clone(),
        PluginProcessEntry { pid, stdin },
    );

    let mut readers = Vec::new();
    if let Some(stdout) = stdout {
        let channel = on_event.clone();
        readers.push(tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            loop {
                match lines.next_line().await {
                    Ok(Some(line)) => {
                        if channel.send(PluginProcessEvent::Stdout { line }).is_err() {
                            break;
                        }
                    }
                    Ok(None) => break,
                    Err(error) => {
                        let _ = channel.send(PluginProcessEvent::Error {
                            message: format!("读取子进程 stdout 失败：{error}"),
                        });
                        break;
                    }
                }
            }
        }));
    }
    if let Some(stderr) = stderr {
        let channel = on_event.clone();
        readers.push(tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            loop {
                match lines.next_line().await {
                    Ok(Some(line)) => {
                        if channel.send(PluginProcessEvent::Stderr { line }).is_err() {
                            break;
                        }
                    }
                    Ok(None) => break,
                    Err(error) => {
                        let _ = channel.send(PluginProcessEvent::Error {
                            message: format!("读取子进程 stderr 失败：{error}"),
                        });
                        break;
                    }
                }
            }
        }));
    }
    let process_id_for_wait = process_id.clone();
    let processes = state.processes.clone();
    tauri::async_runtime::spawn(async move {
        let code = match child.wait().await {
            Ok(status) => status.code(),
            Err(_) => None,
        };
        processes.lock().await.remove(&process_id_for_wait);
        // Drain the final JSON line before notifying JS that the process ended.
        for reader in readers { let _ = reader.await; }
        let _ = on_event.send(PluginProcessEvent::Exit { code });
    });
    Ok(process_id)
}

#[tauri::command]
async fn plugin_process_write(
    state: tauri::State<'_, PluginProcessState>,
    process_id: String,
    data: String,
) -> Result<(), String> {
    // Never hold the registry mutex while a CLI is applying backpressure.
    let pipe = state.processes.lock().await.get(&process_id)
        .and_then(|entry| entry.stdin.clone())
        .ok_or_else(|| "子进程 stdin 不可用".to_string())?;
    let mut stdin = pipe.lock().await;
    stdin
        .write_all(data.as_bytes())
        .await
        .map_err(|error| format!("写入子进程失败：{error}"))?;
    stdin
        .flush()
        .await
        .map_err(|error| format!("刷新子进程 stdin 失败：{error}"))?;
    Ok(())
}

#[tauri::command]
async fn plugin_process_kill(
    state: tauri::State<'_, PluginProcessState>,
    process_id: String,
) -> Result<(), String> {
    let pid = {
        let mut processes = state.processes.lock().await;
        processes.get_mut(&process_id).and_then(|entry| {
            entry.stdin.take();
            entry.pid
        })
    };
    if let Some(pid) = pid {
        if let Err(error) = kill_plugin_process_tree(pid).await {
            if state.processes.lock().await.contains_key(&process_id) {
                return Err(error);
            }
        }
    }
    Ok(())
}

#[tauri::command]
async fn plugin_process_close_stdin(
    state: tauri::State<'_, PluginProcessState>,
    process_id: String,
) -> Result<(), String> {
    let mut processes = state.processes.lock().await;
    let entry = processes
        .get_mut(&process_id)
        .ok_or_else(|| "子进程不存在或已结束".to_string())?;
    entry.stdin.take();
    Ok(())
}

fn expand_plugin_candidate(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '%' {
            if let Some(rel) = chars[i + 1..].iter().position(|&c| c == '%') {
                let end = i + 1 + rel;
                let name: String = chars[i + 1..end].iter().collect();
                if let Ok(value) = std::env::var(&name) {
                    out.push_str(&value);
                    i = end + 1;
                    continue;
                }
            }
        }
        if chars[i] == '$' {
            if i + 1 < chars.len() && chars[i + 1] == '{' {
                if let Some(rel) = chars[i + 2..].iter().position(|&c| c == '}') {
                    let end = i + 2 + rel;
                    let name: String = chars[i + 2..end].iter().collect();
                    if let Ok(value) = std::env::var(&name) {
                        out.push_str(&value);
                        i = end + 1;
                        continue;
                    }
                }
            } else {
                let mut end = i + 1;
                while end < chars.len() && (chars[end].is_ascii_alphanumeric() || chars[end] == '_') {
                    end += 1;
                }
                if end > i + 1 {
                    let name: String = chars[i + 1..end].iter().collect();
                    if let Ok(value) = std::env::var(&name) {
                        out.push_str(&value);
                        i = end;
                        continue;
                    }
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn plugin_executable_in_dir(dir: &std::path::Path, name: &str) -> Option<std::path::PathBuf> {
    if name.is_empty() {
        return None;
    }
    let direct = dir.join(name);
    if direct.is_file() {
        return Some(direct);
    }
    #[cfg(windows)]
    {
        if std::path::Path::new(name).extension().is_none() {
            let pathext = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".to_string());
            for ext in pathext.split(';').filter(|value| !value.trim().is_empty()) {
                let candidate = dir.join(format!("{}{}", name, ext.trim().to_ascii_lowercase()));
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

fn normalize_plugin_executable_path(path: &std::path::Path) -> String {
    let resolved = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let text = resolved.to_string_lossy().to_string();
    #[cfg(windows)]
    if let Some(stripped) = text.strip_prefix(r"\\?\") {
        return stripped.to_string();
    }
    text
}

#[cfg(windows)]
fn codex_desktop_executable(bin: &Path) -> Option<PathBuf> {
    let direct = bin.join("codex.exe");
    if direct.is_file() {
        return Some(direct);
    }
    std::fs::read_dir(bin)
        .ok()?
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| {
            let executable = entry.path().join("codex.exe");
            let metadata = executable.metadata().ok()?;
            metadata.is_file().then(|| (metadata.modified().ok(), executable))
        })
        .max()
        .map(|(_, executable)| executable)
}

/// Resolve an executable from candidate names/paths using PATH, PATHEXT and
/// `%VAR%` / `$VAR` expansion. GUI apps often lack the shell PATH of version
/// managers, so plugins can pass their own candidates and fall back to a
/// manually configured absolute path.
#[tauri::command]
fn plugin_resolve_executable(candidates: Vec<String>) -> Option<String> {
    let path_dirs: Vec<std::path::PathBuf> = std::env::var_os("PATH")
        .map(|value| std::env::split_paths(&value).collect())
        .unwrap_or_default();
    #[cfg(windows)]
    let find_dsh = candidates.iter().any(|c| c.trim().eq_ignore_ascii_case("dsh"));
    for raw in candidates.iter().take(64) {
        let expanded = expand_plugin_candidate(raw.trim());
        if expanded.is_empty() || expanded.contains('%') && raw.contains('%') && expanded == raw.trim() {
            continue;
        }
        let candidate = std::path::PathBuf::from(&expanded);
        let has_separator = expanded.contains('/') || expanded.contains('\\');
        if has_separator || candidate.is_absolute() {
            let parent = candidate.parent().unwrap_or_else(|| std::path::Path::new("."));
            let name = candidate.file_name().and_then(|value| value.to_str()).unwrap_or("");
            if let Some(found) = plugin_executable_in_dir(parent, name) {
                return Some(normalize_plugin_executable_path(&found));
            }
            continue;
        }
        for dir in &path_dirs {
            if let Some(found) = plugin_executable_in_dir(dir, &expanded) {
                return Some(normalize_plugin_executable_path(&found));
            }
        }
        #[cfg(windows)]
        if let Ok(cwd) = std::env::current_dir() {
            if let Some(found) = plugin_executable_in_dir(&cwd, &expanded) {
                return Some(normalize_plugin_executable_path(&found));
            }
        }
    }
    #[cfg(windows)]
    if candidates.iter().any(|c| c.trim().eq_ignore_ascii_case("codex")) {
        if let Some(found) = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .and_then(|path| codex_desktop_executable(&path.join("OpenAI/Codex/bin")))
        {
            return Some(normalize_plugin_executable_path(&found));
        }
    }
    #[cfg(windows)]
    if find_dsh {
        return agent_catalog::registered_dsh().map(|p| normalize_plugin_executable_path(&p));
    }
    None
}

fn plugin_storage_part(value: &str) -> String {
    value
        .chars()
        .map(|ch| if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.') { ch } else { '_' })
        .collect()
}

fn plugin_storage_file(app: &AppHandle, plugin_id: &str) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法定位应用数据目录：{error}"))?
        .join("plugin-data")
        .join(plugin_storage_part(plugin_id));
    std::fs::create_dir_all(&dir).map_err(|error| format!("无法创建插件数据目录：{error}"))?;
    Ok(dir.join("storage.json"))
}

fn apply_no_window(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

const EMBEDDED_ENGINE_FILES: &[(&str, &str)] = &[
    ("cli.py", include_str!("../../engine/cli.py")),
    ("docx_builder.py", include_str!("../../engine/docx_builder.py")),
    ("md_preprocess.py", include_str!("../../engine/md_preprocess.py")),
    ("plugin_hooks.py", include_str!("../../engine/plugin_hooks.py")),
    ("requirements.txt", include_str!("../../engine/requirements.txt")),
    ("recognition.py", include_str!("../../engine/recognition.py")),
    ("recognition.json", include_str!("../../engine/recognition.json")),
    ("rules.py", include_str!("../../engine/rules.py")),
    ("default_preset.json", include_str!("../../engine/default_preset.json")),
];

/// Locate bundled runtime directory inside an installed Tauri app (e.g. `<install_dir>/resources/runtime`).
fn locate_bundled_runtime_dir() -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            for rel in ["resources/runtime", "runtime"] {
                let cand = exe_dir.join(rel);
                if cand.is_dir()
                    && (cand.join("python").join("python.exe").exists()
                        || cand.join("pandoc").join("pandoc.exe").exists())
                {
                    return Some(cand);
                }
            }
        }
    }
    None
}

/// Locate external dev repo root containing both `engine/cli.py` and `package.json`.
fn locate_dev_project_root() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        let mut cur = exe.parent().map(|p| p.to_path_buf());
        for _ in 0..5 {
            if let Some(dir) = cur {
                candidates.push(dir.clone());
                cur = dir.parent().map(|p| p.to_path_buf());
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.clone());
        if let Some(p) = cwd.parent() {
            candidates.push(p.to_path_buf());
        }
    }
    for c in candidates {
        if c.join("engine").join("cli.py").exists() && c.join("package.json").exists() {
            return Some(c);
        }
    }
    None
}

/// Locate external repo/portable directory containing `engine/cli.py` if present.
fn locate_external_project_root() -> Option<PathBuf> {
    if let Some(dev) = locate_dev_project_root() {
        return Some(dev);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            if exe_dir.join("engine").join("cli.py").exists() {
                return Some(exe_dir.to_path_buf());
            }
        }
    }
    None
}

fn find_bundled_pandoc() -> Option<PathBuf> {
    if let Some(rt) = locate_bundled_runtime_dir() {
        let p = rt.join("pandoc").join("pandoc.exe");
        if p.exists() {
            return Some(p);
        }
    }
    None
}

fn find_bundled_python() -> Option<PathBuf> {
    if let Some(rt) = locate_bundled_runtime_dir() {
        let p = rt.join("python").join("python.exe");
        if p.exists() {
            return Some(p);
        }
    }
    None
}

/// Materialize embedded `engine/` scripts into `%LOCALAPPDATA%/Pagella/runtime` when running standalone/installed.
fn ensure_standalone_engine_root() -> Result<PathBuf, String> {
    let base = dirs::data_local_dir()
        .or_else(dirs::config_dir)
        .unwrap_or_else(std::env::temp_dir)
        .join("Pagella")
        .join("runtime");
    let engine_dir = base.join("engine");
    std::fs::create_dir_all(&engine_dir)
        .map_err(|e| format!("无法创建内置运行目录 ({}): {}", engine_dir.display(), e))?;

    for (name, content) in EMBEDDED_ENGINE_FILES {
        let target = engine_dir.join(name);
        let needs_write = match std::fs::read_to_string(&target) {
            Ok(existing) => existing != *content,
            Err(_) => true,
        };
        if needs_write {
            std::fs::write(&target, content)
                .map_err(|e| format!("无法释放内置脚本 {}: {}", name, e))?;
        }
    }
    Ok(base)
}

fn locate_engine_root() -> Result<PathBuf, String> {
    if let Some(ext) = locate_external_project_root() {
        return Ok(ext);
    }
    ensure_standalone_engine_root()
}

fn find_system_python() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let py_base = PathBuf::from(&local).join("Programs").join("Python");
            if let Ok(entries) = std::fs::read_dir(&py_base) {
                let mut dirs_list: Vec<PathBuf> = entries.filter_map(|e| e.ok().map(|x| x.path())).collect();
                dirs_list.sort();
                dirs_list.reverse();
                for d in dirs_list {
                    let cand = d.join("python.exe");
                    if cand.exists() {
                        return Some(cand);
                    }
                }
            }
        }
        for base in ["C:\\Program Files", "C:\\"] {
            if let Ok(entries) = std::fs::read_dir(base) {
                let mut dirs_list: Vec<PathBuf> = entries
                    .filter_map(|e| e.ok().map(|x| x.path()))
                    .filter(|p| {
                        p.file_name()
                            .and_then(|n| n.to_str())
                            .map(|n| n.starts_with("Python3"))
                            .unwrap_or(false)
                    })
                    .collect();
                dirs_list.sort();
                dirs_list.reverse();
                for d in dirs_list {
                    let cand = d.join("python.exe");
                    if cand.exists() {
                        return Some(cand);
                    }
                }
            }
        }
    }
    if let Ok(path_env) = std::env::var("PATH") {
        let exe_name = if cfg!(target_os = "windows") { "python.exe" } else { "python3" };
        for dir in std::env::split_paths(&path_env) {
            let cand = dir.join(exe_name);
            if cand.exists() {
                // Skip Windows Store alias stub (0-byte/reparse in WindowsApps) if real Python exists elsewhere
                let s = cand.to_string_lossy();
                if s.contains("WindowsApps") {
                    continue;
                }
                return Some(cand);
            }
        }
    }
    None
}

fn resolve_python_and_cli(custom_python: &str) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let root = locate_engine_root()?;
    let cli_path = root.join("engine").join("cli.py");

    if !custom_python.trim().is_empty() {
        let p = PathBuf::from(custom_python.trim());
        if p.exists() {
            return Ok((p, cli_path, root));
        }
    }

    if let Some(bundled_py) = find_bundled_python() {
        return Ok((bundled_py, cli_path, root));
    }

    let venv_win = root.join(".venv").join("Scripts").join("python.exe");
    if venv_win.exists() {
        return Ok((venv_win, cli_path, root));
    }

    let venv_unix = root.join(".venv").join("bin").join("python");
    if venv_unix.exists() {
        return Ok((venv_unix, cli_path, root));
    }

    if let Some(sys_py) = find_system_python() {
        return Ok((sys_py, cli_path, root));
    }

    Ok((PathBuf::from("python"), cli_path, root))
}

fn apply_bundled_env(cmd: &mut Command) {
    if let Some(pandoc) = find_bundled_pandoc() {
        cmd.env("PAGELLA_BUNDLED_PANDOC", pandoc);
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ScannedFile {
    pub path: String,
    pub name: String,
    pub stem: String,
    pub ext: String,
    pub size_bytes: u64,
    pub base_dir: String,
    pub rel_dir: String,
    pub direction: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct MergeInputItem {
    pub path: String,
    pub override_markdown: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub heading_level: Option<u8>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ConvertRequest {
    pub job_id: String,
    pub direction: String,
    pub input_path: String,
    pub output_path: String,
    pub rules: Value,
    pub python_path: Option<String>,
    pub pandoc_path: Option<String>,
    pub override_markdown: Option<String>,
    pub enabled_plugins: Option<Vec<Value>>,
    pub workspace_folders: Option<Vec<String>>,
    pub svg_png_map: Option<std::collections::HashMap<String, String>>,
    pub merge_inputs: Option<Vec<MergeInputItem>>,
    pub page_break_between_files: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProgressEvent {
    pub job_id: String,
    pub percent: u32,
    pub message: String,
}

#[tauri::command]
async fn check_engine_health(
    python_path: Option<String>,
    pandoc_path: Option<String>,
) -> Result<Value, String> {
    let (py_bin, cli_path, root) = resolve_python_and_cli(python_path.as_deref().unwrap_or(""))?;
    let payload = json!({
        "action": "health",
        "pandoc_path": pandoc_path.unwrap_or_default(),
    });

    let mut cmd = Command::new(&py_bin);
    cmd.arg("-B").arg(&cli_path)
        .current_dir(&root)
        .env("PYTHONIOENCODING", "utf-8")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_bundled_env(&mut cmd);
    apply_no_window(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动 Python 转换后端 ({}): {}", py_bin.display(), e))?;

    if let Some(mut stdin) = child.stdin.take() {
        let bytes = serde_json::to_vec(&payload).map_err(|e| e.to_string())?;
        stdin.write_all(&bytes).await.map_err(|e| e.to_string())?;
        let _ = stdin.shutdown().await;
    }

    let output = child.wait_with_output().await.map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);

    for line in stdout.lines().rev() {
        if let Ok(v) = serde_json::from_str::<Value>(line) {
            if v.get("type").and_then(|t| t.as_str()) == Some("result") {
                let mut data = v.get("data").cloned().unwrap_or(json!({}));
                if let Some(obj) = data.as_object_mut() {
                    obj.insert("project_root".into(), json!(root.to_string_lossy()));
                }
                return Ok(data);
            }
            if v.get("type").and_then(|t| t.as_str()) == Some("error") {
                return Err(v
                    .get("message")
                    .and_then(|m| m.as_str())
                    .unwrap_or("环境检测出错")
                    .to_string());
            }
        }
    }

    Err(format!("后端进程无有效输出: {}", stderr.trim()))
}

#[tauri::command]
async fn install_missing_packages(python_path: Option<String>) -> Result<String, String> {
    let root = locate_engine_root()?;
    let req_path = root.join("engine").join("requirements.txt");
    if !req_path.exists() {
        return Err("未找到 engine/requirements.txt".to_string());
    }

    let venv_python = if cfg!(target_os = "windows") {
        root.join(".venv").join("Scripts").join("python.exe")
    } else {
        root.join(".venv").join("bin").join("python")
    };

    // Auto-create isolated .venv if missing when running standalone
    if !venv_python.exists() {
        let base_py = if let Some(cp) = python_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let p = PathBuf::from(cp);
            if p.exists() { p } else { find_system_python().unwrap_or_else(|| PathBuf::from("python")) }
        } else {
            find_system_python().unwrap_or_else(|| PathBuf::from("python"))
        };

        let mut venv_cmd = Command::new(&base_py);
        venv_cmd
            .args(["-m", "venv"])
            .arg(root.join(".venv"))
            .current_dir(&root)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        apply_no_window(&mut venv_cmd);

        let venv_out = venv_cmd.output().await.map_err(|e| {
            format!(
                "未能检测到可用的 Python 3 环境（请先安装 Python 3.10+ 或在「程序路径」中指定 python.exe）：{}",
                e
            )
        })?;
        if !venv_out.status.success() {
            return Err(format!(
                "创建 Python 隔离环境 (.venv) 失败: {}",
                String::from_utf8_lossy(&venv_out.stderr).trim()
            ));
        }
    }

    let mut cmd = Command::new(&venv_python);
    cmd.args(["-m", "pip", "install", "-r"])
        .arg(&req_path)
        .arg("--prefer-binary")
        .current_dir(&root)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_no_window(&mut cmd);

    let output = cmd.output().await.map_err(|e| e.to_string())?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).to_string())
    }
}

fn direction_for_ext(ext: &str) -> Option<&'static str> {
    match ext {
        "md" | "markdown" => Some("md_to_docx"),
        _ => None,
    }
}

#[tauri::command]
fn scan_paths(paths: Vec<String>) -> Result<Vec<ScannedFile>, String> {
    let mut results: Vec<ScannedFile> = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for raw in paths {
        let p = PathBuf::from(&raw);
        if !p.exists() {
            continue;
        }
        if p.is_file() {
            if let Some(sf) = build_scanned_file(&p, p.parent().unwrap_or(Path::new(""))) {
                if seen.insert(sf.path.clone()) {
                    results.push(sf);
                }
            }
        } else if p.is_dir() {
            for entry in WalkDir::new(&p)
                .follow_links(false)
                .into_iter()
                .filter_map(|e| e.ok())
            {
                let ep = entry.path();
                if ep.is_file() {
                    // Skip hidden/temp/venv directories
                    let path_str = ep.to_string_lossy();
                    if path_str.contains("\\.venv\\")
                        || path_str.contains("\\node_modules\\")
                        || path_str.contains("\\.git\\")
                    {
                        continue;
                    }
                    if let Some(name) = ep.file_name().and_then(|n| n.to_str()) {
                        if name.starts_with("~$") {
                            continue;
                        }
                    }
                    if let Some(sf) = build_scanned_file(ep, &p) {
                        if seen.insert(sf.path.clone()) {
                            results.push(sf);
                        }
                    }
                }
            }
        }
    }

    Ok(results)
}

fn build_scanned_file(path: &Path, base_dir: &Path) -> Option<ScannedFile> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())?;
    let direction = direction_for_ext(&ext)?;
    let name = path.file_name()?.to_string_lossy().to_string();
    let stem = path.file_stem()?.to_string_lossy().to_string();
    let size_bytes = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let rel_dir = path
        .parent()
        .and_then(|par| par.strip_prefix(base_dir).ok())
        .map(|r| r.to_string_lossy().to_string())
        .unwrap_or_default();

    Some(ScannedFile {
        path: path.to_string_lossy().to_string(),
        name,
        stem,
        ext,
        size_bytes,
        base_dir: base_dir.to_string_lossy().to_string(),
        rel_dir,
        direction: direction.to_string(),
    })
}

#[tauri::command]
async fn run_conversion(app: AppHandle, request: ConvertRequest) -> Result<Value, String> {
    let (py_bin, cli_path, root) =
        resolve_python_and_cli(request.python_path.as_deref().unwrap_or(""))?;

    let payload = json!({
        "action": "convert",
        "direction": request.direction,
        "input_path": request.input_path,
        "output_path": request.output_path,
        "rules": request.rules,
        "pandoc_path": request.pandoc_path.unwrap_or_default(),
        "override_markdown": request.override_markdown,
        "enabled_plugins": request.enabled_plugins.unwrap_or_default(),
        "workspace_folders": request.workspace_folders.unwrap_or_default(),
        "svg_png_map": request.svg_png_map.unwrap_or_default(),
        "merge_inputs": request.merge_inputs,
        "page_break_between_files": request.page_break_between_files.unwrap_or(true),
    });

    let mut cmd = Command::new(&py_bin);
    cmd.arg("-B").arg(&cli_path)
        .current_dir(&root)
        .env("PYTHONIOENCODING", "utf-8")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_bundled_env(&mut cmd);
    apply_no_window(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动转换后端: {}", e))?;

    if let Some(mut stdin) = child.stdin.take() {
        let bytes = serde_json::to_vec(&payload).map_err(|e| e.to_string())?;
        stdin.write_all(&bytes).await.map_err(|e| e.to_string())?;
        let _ = stdin.shutdown().await;
    }

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法读取转换进程输出".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "无法读取转换进程错误流".to_string())?;

    let stderr_task = tokio::spawn(async move {
        let mut reader = BufReader::new(stderr);
        let mut buf = String::new();
        let _ = tokio::io::AsyncReadExt::read_to_string(&mut reader, &mut buf).await;
        buf
    });

    let mut reader = BufReader::new(stdout).lines();
    let mut final_result: Option<Value> = None;
    let mut error_msg: Option<String> = None;

    while let Ok(Some(line)) = reader.next_line().await {
        if let Ok(v) = serde_json::from_str::<Value>(&line) {
            match v.get("type").and_then(|t| t.as_str()) {
                Some("progress") => {
                    let pct = v.get("percent").and_then(|p| p.as_u64()).unwrap_or(0) as u32;
                    let msg = v
                        .get("message")
                        .and_then(|m| m.as_str())
                        .unwrap_or("")
                        .to_string();
                    let _ = app.emit(
                        "conversion-progress",
                        ProgressEvent {
                            job_id: request.job_id.clone(),
                            percent: pct,
                            message: msg,
                        },
                    );
                }
                Some("result") => {
                    final_result = v.get("data").cloned();
                }
                Some("error") => {
                    error_msg = Some(
                        v.get("message")
                            .and_then(|m| m.as_str())
                            .unwrap_or("转换失败")
                            .to_string(),
                    );
                }
                _ => {}
            }
        }
    }

    let status = child.wait().await.map_err(|e| e.to_string())?;
    let stderr_str = stderr_task.await.unwrap_or_default();

    if let Some(err) = error_msg {
        return Err(err);
    }
    if !status.success() {
        return Err(format!("转换后端异常退出: {}", stderr_str.trim()));
    }

    final_result.ok_or_else(|| format!("转换未返回结果: {}", stderr_str.trim()))
}

async fn run_file_io<T: Send + 'static>(
    operation: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(operation)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn read_pdf_file(path: String) -> Result<tauri::ipc::Response, String> {
    let path = PathBuf::from(path);
    if !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("pdf")) {
        return Err("仅支持 PDF 文件".into());
    }
    run_file_io(move || {
        std::fs::read(path)
            .map(tauri::ipc::Response::new)
            .map_err(|e| format!("读取 PDF 失败: {e}"))
    })
    .await
}

#[tauri::command]
async fn read_text_file(path: String) -> Result<String, String> {
    run_file_io(move || {
        std::fs::read_to_string(&path).map_err(|e| format!("读取文件失败: {}", e))
    })
    .await
}

#[tauri::command]
async fn write_text_file(path: String, content: String) -> Result<(), String> {
    run_file_io(move || {
        if let Some(parent) = Path::new(&path).parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        std::fs::write(&path, content).map_err(|e| format!("写入文件失败: {}", e))
    })
    .await
}

#[tauri::command]
fn open_path_in_system(path: String, reveal_in_folder: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        if reveal_in_folder {
            std::process::Command::new("explorer.exe")
                .arg(format!("/select,{}", path))
                .spawn()
                .map_err(|e| e.to_string())?;
        } else {
            if path.starts_with("https://") || path.starts_with("http://") {
                tauri_plugin_opener::open_url(&path, None::<&str>).map_err(|e| e.to_string())?;
            } else {
                tauri_plugin_opener::open_path(&path, None::<&str>).map_err(|e| e.to_string())?;
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (path, reveal_in_folder);
    }
    Ok(())
}

fn state_file_path() -> PathBuf {
    if let Some(root) = locate_dev_project_root() {
        let data_dir = root.join("data");
        if std::fs::create_dir_all(&data_dir).is_ok() {
            return data_dir.join("app_state.json");
        }
    }
    let fallback = dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Pagella");
    let _ = std::fs::create_dir_all(&fallback);
    fallback.join("app_state.json")
}

#[tauri::command]
async fn load_app_state() -> Result<Option<String>, String> {
    run_file_io(move || {
        match std::fs::read_to_string(state_file_path()) {
            Ok(content) => Ok(Some(content)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    })
    .await
}

#[tauri::command]
async fn save_app_state(state_json: String) -> Result<(), String> {
    run_file_io(move || {
        write_app_state(&state_file_path(), &state_json).map_err(|error| error.to_string())
    })
    .await
}

fn write_app_state(path: &Path, state_json: &str) -> std::io::Result<()> {
    use std::io::Write;

    let directory = path.parent().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "Missing app state directory")
    })?;
    let mut file = tempfile::NamedTempFile::new_in(directory)?;
    file.write_all(state_json.as_bytes())?;
    file.persist(path).map_err(|error| error.error)?;
    Ok(())
}

fn plugins_root_dir() -> Result<PathBuf, String> {
    // 1. Dev repository plugins/ directory
    if let Some(dev_root) = locate_dev_project_root() {
        let dir = dev_root.join("plugins");
        if std::fs::create_dir_all(&dir).is_ok() {
            return Ok(dir);
        }
    }
    // 2. User writable plugins directory (%APPDATA%/Pagella/plugins)
    plugin_updater::user_plugins_dir()
}

fn parse_plugin_version(version: &str) -> Vec<u64> {
    version
        .trim()
        .trim_start_matches(['v', 'V'])
        .split(|c: char| !c.is_ascii_digit())
        .filter(|s| !s.is_empty())
        .filter_map(|s| s.parse::<u64>().ok())
        .collect()
}

fn compare_plugin_versions(a: &str, b: &str) -> std::cmp::Ordering {
    let pa = parse_plugin_version(a);
    let pb = parse_plugin_version(b);
    let len = pa.len().max(pb.len());
    for i in 0..len {
        let va = pa.get(i).copied().unwrap_or(0);
        let vb = pb.get(i).copied().unwrap_or(0);
        match va.cmp(&vb) {
            std::cmp::Ordering::Equal => continue,
            other => return other,
        }
    }
    std::cmp::Ordering::Equal
}

fn read_plugin_manifest_version(dir: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(dir.join("manifest.json")).ok()?;
    let val: Value = serde_json::from_str(&raw).ok()?;
    val.get("version")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

fn should_prefer_user_plugin(bundled_dir: &Path, user_dir: &Path) -> bool {
    let Some(user_ver) = read_plugin_manifest_version(user_dir) else {
        return false;
    };
    let Some(bundled_ver) = read_plugin_manifest_version(bundled_dir) else {
        return true;
    };
    compare_plugin_versions(&user_ver, &bundled_ver) == std::cmp::Ordering::Greater
}

#[tauri::command]
fn list_plugins() -> Result<Vec<Value>, String> {
    let root = plugins_root_dir()?;
    let mut dirs_by_name: std::collections::BTreeMap<String, PathBuf> =
        std::collections::BTreeMap::new();
    let collect_from = |base: &Path, map: &mut std::collections::BTreeMap<String, PathBuf>| {
        if let Ok(read_dir) = std::fs::read_dir(base) {
            for entry in read_dir.flatten() {
                let p = entry.path();
                if !p.is_dir() {
                    continue;
                }
                if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                    if !name.starts_with('.') && !name.starts_with('_') {
                        map.insert(name.to_string(), p);
                    }
                }
            }
        }
    };
    collect_from(&root, &mut dirs_by_name);
    // In installed builds, user-installed plugins in %APPDATA%/Pagella/plugins
    // overlay any bundled plugins when the user copy has a strictly higher version.
    if locate_dev_project_root().is_none() {
        if let Ok(user_root) = plugin_updater::user_plugins_dir() {
            if user_root != root {
                if let Ok(read_dir) = std::fs::read_dir(&user_root) {
                    for entry in read_dir.flatten() {
                        let p = entry.path();
                        if !p.is_dir() {
                            continue;
                        }
                        let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
                            continue;
                        };
                        if name.starts_with('.') || name.starts_with('_') {
                            continue;
                        }
                        match dirs_by_name.get(name) {
                            None => {
                                dirs_by_name.insert(name.to_string(), p);
                            }
                            Some(bundled_dir) if should_prefer_user_plugin(bundled_dir, &p) => {
                                dirs_by_name.insert(name.to_string(), p);
                            }
                            Some(_) => {}
                        }
                    }
                }
            }
        }
    }
    let entries: Vec<PathBuf> = dirs_by_name.into_values().collect();

    let mut plugins: Vec<Value> = Vec::new();
    for dir in entries {
        let folder_name = match dir.file_name().and_then(|n| n.to_str()) {
            Some(s) if !s.starts_with('.') && !s.starts_with('_') => s.to_string(),
            _ => continue,
        };
        let manifest_path = dir.join("manifest.json");
        if !manifest_path.exists() {
            continue;
        }
        let manifest_raw = match std::fs::read_to_string(&manifest_path) {
            Ok(s) => s,
            Err(e) => {
                plugins.push(json!({
                    "id": folder_name,
                    "dir": dir.to_string_lossy(),
                    "manifest": { "id": folder_name, "name": folder_name, "version": "0.0.0" },
                    "mainCode": null,
                    "styleCss": null,
                    "hasPythonHook": false,
                    "pythonHookPath": null,
                    "loadError": format!("读取 manifest.json 失败: {}", e),
                }));
                continue;
            }
        };
        let manifest: Value = match serde_json::from_str(&manifest_raw) {
            Ok(v) => v,
            Err(e) => {
                plugins.push(json!({
                    "id": folder_name,
                    "dir": dir.to_string_lossy(),
                    "manifest": { "id": folder_name, "name": folder_name, "version": "0.0.0" },
                    "mainCode": null,
                    "styleCss": null,
                    "hasPythonHook": false,
                    "pythonHookPath": null,
                    "loadError": format!("manifest.json 格式错误: {}", e),
                }));
                continue;
            }
        };

        let id = manifest
            .get("id")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&folder_name)
            .to_string();

        let main_rel = manifest.get("main").and_then(|v| v.as_str()).unwrap_or("main.js");
        let style_rel = manifest.get("style").and_then(|v| v.as_str()).unwrap_or("styles.css");
        let py_rel = manifest.get("python").and_then(|v| v.as_str()).unwrap_or("hook.py");

        let main_path = dir.join(main_rel);
        let style_path = dir.join(style_rel);
        let py_path = dir.join(py_rel);

        let main_code = if !main_rel.is_empty() && main_path.is_file() {
            std::fs::read_to_string(&main_path).ok()
        } else {
            None
        };
        let style_css = if !style_rel.is_empty() && style_path.is_file() {
            std::fs::read_to_string(&style_path).ok()
        } else {
            None
        };
        let has_py = !py_rel.is_empty() && py_path.is_file();

        plugins.push(json!({
            "id": id,
            "dir": dir.to_string_lossy(),
            "manifest": manifest,
            "mainCode": main_code,
            "styleCss": style_css,
            "hasPythonHook": has_py,
            "pythonHookPath": if has_py { Some(py_path.to_string_lossy().to_string()) } else { None },
            "loadError": null,
        }));
    }

    Ok(plugins)
}

#[tauri::command]
fn open_plugins_dir() -> Result<String, String> {
    let dir = plugins_root_dir()?;
    let path_str = dir.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(&path_str)
            .spawn()
            .map_err(|e| format!("无法打开插件目录: {}", e))?;
    }
    Ok(path_str)
}

#[tauri::command]
fn create_plugin_scaffold(plugin_id: String, name: String) -> Result<String, String> {
    let clean_id: String = plugin_id
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let clean_id = clean_id.trim_matches('-').to_string();
    if clean_id.is_empty() {
        return Err("插件 ID 不能为空，请使用英文字母、数字或连字符".to_string());
    }
    let display_name = if name.trim().is_empty() {
        clean_id.clone()
    } else {
        name.trim().to_string()
    };

    let root = plugins_root_dir()?;
    let target = root.join(&clean_id);
    if target.exists() {
        return Err(format!("插件目录已存在: {}", clean_id));
    }
    std::fs::create_dir_all(&target).map_err(|e| format!("创建插件目录失败: {}", e))?;

    let manifest = json!({
        "id": clean_id,
        "name": display_name,
        "version": "1.0.0",
        "author": "Custom",
        "description": "自定义扩展插件（支持前端按钮、侧边栏页面、CSS 与 Python 转换钩子）",
        "main": "main.js",
        "style": "styles.css",
        "python": "hook.py",
        "settingsSchema": [
            {
                "key": "bannerText",
                "label": "自定义提示文案",
                "type": "text",
                "default": "插件已执行"
            },
            {
                "key": "appendNoteOnExport",
                "label": "导出 Word 时在末尾附加备注",
                "type": "boolean",
                "default": false
            }
        ]
    });
    std::fs::write(
        target.join("manifest.json"),
        serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;

    let main_js = format!(
        r##"// {name} 前端入口脚本
// 可用接口参见项目根目录 PLUGIN_DEV.md
exports.activate = function (api) {{
  api.registerRibbonButton({{
    id: "{id}-action",
    label: "{name}",
    title: "点击执行插件示例操作",
    onClick: () => {{
      const cfg = api.getSettings();
      const md = api.getMarkdown();
      const lines = md ? md.split(/\r?\n/).length : 0;
      api.notify(`${{cfg.bannerText || "插件已执行"}}（当前共 ${{lines}} 行）`);
    }},
  }});

  api.registerSidebarTab({{
    id: "{id}-panel",
    label: "{name}",
    render: (container) => {{
      container.innerHTML = `
        <div style="padding:24px;max-width:680px;margin:0 auto;">
          <h2 style="font-size:18px;font-weight:600;margin-bottom:8px;">{name}</h2>
          <p style="font-size:13px;opacity:0.75;margin-bottom:16px;">
            这是一个自定义插件页面，可直接编辑 plugins/{id}/main.js 扩展任意交互界面。
          </p>
          <button id="plugin-demo-btn" style="padding:6px 14px;border-radius:8px;border:1px solid var(--border-subtle);cursor:pointer;">
            读取当前文档字数
          </button>
          <div id="plugin-demo-out" style="margin-top:12px;font-size:13px;font-family:monospace;"></div>
        </div>
      `;
      const btn = container.querySelector("#plugin-demo-btn");
      const out = container.querySelector("#plugin-demo-out");
      if (btn && out) {{
        btn.addEventListener("click", () => {{
          const doc = api.getActiveDoc();
          const md = api.getMarkdown();
          out.textContent = doc
            ? `文件：${{doc.name}} | 字符数：${{md.length}}`
            : "当前未打开文件";
        }});
      }}
    }},
  }});
}};
"##,
        id = clean_id,
        name = display_name
    );
    std::fs::write(target.join("main.js"), main_js).map_err(|e| e.to_string())?;

    let styles_css = format!(
        "/* {name} 自定义样式：启用插件后自动注入，禁用后自动移除 */\n",
        name = display_name
    );
    std::fs::write(target.join("styles.css"), styles_css).map_err(|e| e.to_string())?;

    let hook_py = r#"# Python 转换钩子示例（按需实现任意函数即可）
# 可用钩子：
#   before_md_preprocess(markdown: str, rules: dict, ctx: dict) -> str
#   after_md_preprocess(markdown: str, rules: dict, ctx: dict) -> str
#   after_docx_build(doc, rules: dict, ctx: dict) -> None
#   after_to_md(markdown: str, rules: dict, ctx: dict) -> str


def after_docx_build(doc, rules, ctx):
    settings = ctx.get("plugin_settings") or {}
    if settings.get("appendNoteOnExport"):
        note = settings.get("bannerText") or "由自定义插件生成"
        doc.add_paragraph(note)
"#;
    std::fs::write(target.join("hook.py"), hook_py).map_err(|e| e.to_string())?;

    Ok(target.to_string_lossy().to_string())
}

#[derive(Debug, Serialize, Deserialize)]
pub struct WorkspaceNode {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub ext: Option<String>,
    pub children: Vec<WorkspaceNode>,
}

fn should_skip_workspace_dir(name: &str) -> bool {
    name.starts_with('.')
        || matches!(
            name.to_lowercase().as_str(),
            "node_modules" | ".venv" | "venv" | "target" | "__pycache__" | "$recycle.bin" | "system volume information"
        )
}

fn build_workspace_tree_rec(
    dir: &Path,
    depth: usize,
    viewer_extensions: &[String],
) -> Vec<WorkspaceNode> {
    if depth > 16 {
        return Vec::new();
    }
    let Ok(read_dir) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut dirs_vec: Vec<WorkspaceNode> = Vec::new();
    let mut files_vec: Vec<WorkspaceNode> = Vec::new();

    for entry in read_dir.filter_map(|e| e.ok()) {
        let ep = entry.path();
        let Some(name) = ep.file_name().and_then(|n| n.to_str()).map(|s| s.to_string()) else {
            continue;
        };
        if ep.is_dir() {
            if should_skip_workspace_dir(&name) {
                continue;
            }
            let children = build_workspace_tree_rec(&ep, depth + 1, viewer_extensions);
            dirs_vec.push(WorkspaceNode {
                path: ep.to_string_lossy().to_string(),
                name,
                is_dir: true,
                ext: None,
                children,
            });
        } else if ep.is_file() {
            if name.starts_with("~$") || name.starts_with('.') {
                continue;
            }
            let ext = ep
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_lowercase());
            if matches!(ext.as_deref(), Some("md" | "markdown" | "pdf"))
                || ext.as_ref().is_some_and(|e| viewer_extensions.contains(e))
            {
                files_vec.push(WorkspaceNode {
                    path: ep.to_string_lossy().to_string(),
                    name,
                    is_dir: false,
                    ext,
                    children: Vec::new(),
                });
            }
        }
    }

    dirs_vec.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    files_vec.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    dirs_vec.extend(files_vec);
    dirs_vec
}

fn validate_single_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("名称不能为空".to_string());
    }
    if trimmed == "." || trimmed == ".." {
        return Err("名称不合法".to_string());
    }
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains(':') || trimmed.contains('*')
        || trimmed.contains('?') || trimmed.contains('"') || trimmed.contains('<') || trimmed.contains('>')
        || trimmed.contains('|')
    {
        return Err("名称不能包含路径分隔符或特殊字符".to_string());
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
async fn list_workspace_tree(
    root_path: String,
    viewer_extensions: Option<Vec<String>>,
) -> Result<WorkspaceNode, String> {
    run_file_io(move || {
        let p = PathBuf::from(&root_path);
        if !p.exists() || !p.is_dir() {
            return Err(format!("目录不存在或无法访问: {}", root_path));
        }
        let name = p
            .file_name()
            .and_then(|n| n.to_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| root_path.clone());
        let children = build_workspace_tree_rec(&p, 0, viewer_extensions.as_deref().unwrap_or_default());
        Ok(WorkspaceNode {
            path: p.to_string_lossy().to_string(),
            name,
            is_dir: true,
            ext: None,
            children,
        })
    })
    .await
}

#[tauri::command]
fn is_directory(path: String) -> bool {
    Path::new(&path).is_dir()
}

#[tauri::command]
fn create_workspace_file(dir_path: String, file_name: String) -> Result<String, String> {
    let mut clean = validate_single_name(&file_name)?;
    if !clean.to_lowercase().ends_with(".md") && !clean.to_lowercase().ends_with(".markdown") {
        clean.push_str(".md");
    }
    let target = PathBuf::from(&dir_path).join(&clean);
    if target.exists() {
        return Err(format!("文件已存在: {}", clean));
    }
    let stem = target
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("未命名");
    let initial = format!("# {}\n\n", stem);
    std::fs::write(&target, initial).map_err(|e| format!("创建文件失败: {}", e))?;
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
fn create_workspace_dir(parent_path: String, dir_name: String) -> Result<String, String> {
    let clean = validate_single_name(&dir_name)?;
    let target = PathBuf::from(&parent_path).join(&clean);
    if target.exists() {
        return Err(format!("文件夹已存在: {}", clean));
    }
    std::fs::create_dir_all(&target).map_err(|e| format!("创建文件夹失败: {}", e))?;
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
fn rename_workspace_path(old_path: String, new_name: String) -> Result<String, String> {
    let old_p = PathBuf::from(&old_path);
    if !old_p.exists() {
        return Err("原路径不存在".to_string());
    }
    let clean = validate_single_name(&new_name)?;
    let parent = old_p
        .parent()
        .ok_or_else(|| "无法确定父目录".to_string())?;
    let new_p = parent.join(&clean);
    if new_p.exists() && old_p.to_string_lossy().to_lowercase() != new_p.to_string_lossy().to_lowercase() {
        return Err(format!("目标名称已存在: {}", clean));
    }
    std::fs::rename(&old_p, &new_p).map_err(|e| format!("重命名失败: {}", e))?;
    Ok(new_p.to_string_lossy().to_string())
}

#[tauri::command]
fn delete_workspace_path(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Ok(());
    }
    if p.parent().is_none() {
        return Err("不允许删除根目录".to_string());
    }
    if p.is_dir() {
        std::fs::remove_dir_all(&p).map_err(|e| format!("删除文件夹失败: {}", e))?;
    } else {
        std::fs::remove_file(&p).map_err(|e| format!("删除文件失败: {}", e))?;
    }
    Ok(())
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(n & 63) as usize] as char } else { '=' });
    }
    out
}

const IMAGE_EXTS: &[&str] = &[
    "svg", "png", "jpg", "jpeg", "webp", "bmp", "gif", "avif", "tif", "tiff",
];

fn mime_for_image_ext(ext: &str) -> &'static str {
    match ext.to_lowercase().as_str() {
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "tif" | "tiff" => "image/tiff",
        _ => "application/octet-stream",
    }
}

fn try_candidate_image(cand: &Path) -> Option<PathBuf> {
    if cand.is_file() {
        return std::fs::canonicalize(cand).ok().or_else(|| Some(cand.to_path_buf()));
    }
    if cand.extension().is_none() {
        for ext in IMAGE_EXTS {
            let with_ext = cand.with_extension(ext);
            if with_ext.is_file() {
                return std::fs::canonicalize(&with_ext).ok().or(Some(with_ext));
            }
        }
    }
    None
}

fn strip_win_verbatim_prefix(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    if let Some(rest) = s.strip_prefix("\\\\?\\") {
        rest.to_string()
    } else {
        s
    }
}

fn percent_decode_utf8(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let h1 = (bytes[i + 1] as char).to_digit(16);
            let h2 = (bytes[i + 2] as char).to_digit(16);
            if let (Some(a), Some(b)) = (h1, h2) {
                out.push(((a << 4) | b) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| input.to_string())
}

fn norm_path_key_rust(p: &Path) -> String {
    let s = strip_win_verbatim_prefix(p).replace('\\', "/");
    s.to_lowercase()
}

fn is_within_dir_rust(child: &Path, parent: &Path) -> bool {
    let c = std::fs::canonicalize(child).unwrap_or_else(|_| child.to_path_buf());
    let p = std::fs::canonicalize(parent).unwrap_or_else(|_| parent.to_path_buf());
    c.starts_with(&p)
}

fn ordered_image_search_roots(
    doc_dir: Option<&PathBuf>,
    workspace_folders: &[String],
) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    let mut seen = std::collections::HashSet::<String>::new();

    let mut add_root = |p: &Path| {
        if !p.is_dir() {
            return;
        }
        let canon = std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
        let key = norm_path_key_rust(&canon);
        if seen.insert(key) {
            roots.push(canon);
        }
    };

    let ws_paths: Vec<PathBuf> = workspace_folders
        .iter()
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .collect();

    if let Some(ddir) = doc_dir {
        add_root(ddir);
        if let Some(parent) = ddir.parent() {
            let parent_ok = ws_paths.is_empty()
                || ws_paths.iter().any(|wp| is_within_dir_rust(parent, wp));
            if parent_ok {
                add_root(parent);
            }
        }
    }

    for wp in &ws_paths {
        add_root(wp);
    }

    roots
}

fn extract_clean_path_segments_rust(raw_path: &str) -> Vec<String> {
    raw_path
        .replace('\\', "/")
        .split('/')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "." && *s != "..")
        .map(|s| s.to_lowercase())
        .collect()
}

fn score_image_candidate(
    root_rank: usize,
    cand_path: &Path,
    hint_segs: &[String],
    match_ext_priority: bool,
) -> (isize, usize, usize, String) {
    let norm_key = norm_path_key_rust(cand_path);
    let norm_segs: Vec<&str> = norm_key.split('/').collect();
    let mut matched_parent_segs: isize = 0;
    if hint_segs.len() > 1 && norm_segs.len() > 1 {
        let hint_parents = &hint_segs[..hint_segs.len() - 1];
        let cand_parents = &norm_segs[..norm_segs.len() - 1];
        for (hp, cp) in hint_parents.iter().rev().zip(cand_parents.iter().rev()) {
            if hp.as_str() == *cp {
                matched_parent_segs += 1;
            } else {
                break;
            }
        }
    }
    let ext_pri = if match_ext_priority {
        let ext_low = cand_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_lowercase())
            .unwrap_or_default();
        IMAGE_EXTS
            .iter()
            .position(|e| *e == ext_low.as_str())
            .unwrap_or(99)
    } else {
        0
    };
    (-matched_parent_segs, root_rank, ext_pri, norm_key)
}

#[tauri::command]
async fn resolve_workspace_image(
    raw_path: String,
    doc_path: Option<String>,
    workspace_folders: Vec<String>,
) -> Result<Option<String>, String> {
    run_file_io(move || resolve_workspace_image_path(raw_path, doc_path, workspace_folders)).await
}

fn resolve_workspace_image_path(
    raw_path: String,
    doc_path: Option<String>,
    workspace_folders: Vec<String>,
) -> Result<Option<String>, String> {
    let trimmed = raw_path
        .trim()
        .trim_matches('"')
        .trim_matches('\'')
        .trim_start_matches('<')
        .trim_end_matches('>');
    let cleaned = percent_decode_utf8(trimmed);
    if cleaned.is_empty()
        || cleaned.starts_with("http://")
        || cleaned.starts_with("https://")
        || cleaned.starts_with("data:")
    {
        return Ok(None);
    }

    let raw_p = PathBuf::from(&cleaned);
    // 1. Direct absolute path
    if raw_p.is_absolute() {
        if let Some(found) = try_candidate_image(&raw_p) {
            return Ok(Some(strip_win_verbatim_prefix(&found)));
        }
    }

    // 2. Direct relative path against nearest-first roots (doc_dir -> chapter parent -> workspace roots)
    let doc_dir = doc_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .and_then(|s| Path::new(s).parent().map(|p| p.to_path_buf()));
    let search_roots = ordered_image_search_roots(doc_dir.as_ref(), &workspace_folders);

    for base in &search_roots {
        if let Some(found) = try_candidate_image(&base.join(&raw_p)) {
            return Ok(Some(strip_win_verbatim_prefix(&found)));
        }
    }

    // 3. Recursive filename / stem fallback search with trailing subpath & nearest-root ranking
    let wanted_name = raw_p
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();
    let wanted_stem = raw_p
        .file_stem()
        .and_then(|n| n.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();
    let wanted_has_ext = raw_p.extension().is_some();

    if wanted_name.is_empty() {
        return Ok(None);
    }

    let hint_segs = extract_clean_path_segments_rust(&cleaned);
    let mut exact_candidates: Vec<(usize, PathBuf)> = Vec::new();
    let mut stem_candidates: Vec<(usize, PathBuf)> = Vec::new();
    let mut seen_files = std::collections::HashSet::<String>::new();

    for (rank, sroot) in search_roots.iter().enumerate() {
        for entry in WalkDir::new(sroot)
            .max_depth(8)
            .follow_links(false)
            .sort_by_file_name()
            .into_iter()
            .filter_entry(|e| {
                if e.depth() == 0 {
                    return true;
                }
                if e.file_type().is_dir() {
                    let n = e.file_name().to_string_lossy();
                    return !should_skip_workspace_dir(&n);
                }
                true
            })
            .filter_map(|e| e.ok())
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let ep = entry.path();
            let ext_low = ep
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_lowercase())
                .unwrap_or_default();
            if !IMAGE_EXTS.contains(&ext_low.as_str()) {
                continue;
            }
            let fname_low = ep
                .file_name()
                .and_then(|n| n.to_str())
                .map(|s| s.to_lowercase())
                .unwrap_or_default();
            let exact_match = fname_low == wanted_name;
            let stem_match = !exact_match && !wanted_has_ext && {
                let fstem_low = ep
                    .file_stem()
                    .and_then(|n| n.to_str())
                    .map(|s| s.to_lowercase())
                    .unwrap_or_default();
                fstem_low == wanted_stem
            };
            if !exact_match && !stem_match {
                continue;
            }
            let canon = std::fs::canonicalize(ep).unwrap_or_else(|_| ep.to_path_buf());
            let fkey = norm_path_key_rust(&canon);
            if !seen_files.insert(fkey) {
                continue;
            }
            if exact_match {
                exact_candidates.push((rank, canon));
            } else {
                stem_candidates.push((rank, canon));
            }
        }
    }

    if let Some((_, best)) = exact_candidates
        .into_iter()
        .min_by_key(|(rank, p)| score_image_candidate(*rank, p, &hint_segs, false))
    {
        return Ok(Some(strip_win_verbatim_prefix(&best)));
    }
    if let Some((_, best)) = stem_candidates
        .into_iter()
        .min_by_key(|(rank, p)| score_image_candidate(*rank, p, &hint_segs, true))
    {
        return Ok(Some(strip_win_verbatim_prefix(&best)));
    }

    Ok(None)
}

#[tauri::command]
async fn read_image_file(path: String) -> Result<tauri::ipc::Response, String> {
    run_file_io(move || read_image_bytes(Path::new(&path)).map(tauri::ipc::Response::new)).await
}

fn read_image_bytes(path: &Path) -> Result<Vec<u8>, String> {
    if !path.is_file() {
        return Err(format!("图片不存在: {}", path.display()));
    }
    std::fs::read(path).map_err(|error| format!("读取图片失败: {error}"))
}

#[tauri::command]
async fn read_image_data_url(path: String) -> Result<String, String> {
    run_file_io(move || {
        let p = Path::new(&path);
        let bytes = read_image_bytes(p)?;
        let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
        let mime = mime_for_image_ext(ext);
        Ok(format!("data:{};base64,{}", mime, encode_base64(&bytes)))
    })
    .await
}

#[tauri::command]
async fn image_file_fingerprint(path: String) -> Result<Option<String>, String> {
    run_file_io(move || {
        let p = Path::new(&path);
        let metadata = match std::fs::metadata(p) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(format!("读取图片状态失败: {error}")),
        };
        if !metadata.is_file() {
            return Ok(None);
        }
        let modified = metadata
            .modified()
            .ok()
            .and_then(|value| value.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| format!("{}.{:09}", duration.as_secs(), duration.subsec_nanos()))
            .unwrap_or_default();
        Ok(Some(format!("{modified}:{}", metadata.len())))
    })
    .await
}

fn is_windows_reserved_stem(stem: &str) -> bool {
    matches!(
        stem.to_ascii_uppercase().as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

fn sanitize_figure_file_stem(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len());
    let mut prev_space = false;
    for ch in raw.chars() {
        let forbidden = matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
            || (ch as u32) < 0x20;
        if forbidden || ch.is_whitespace() {
            if !prev_space {
                cleaned.push(' ');
                prev_space = true;
            }
        } else {
            cleaned.push(ch);
            prev_space = false;
        }
    }
    let trimmed = cleaned.trim().trim_matches('.').trim();
    let mut stem: String = trimmed.chars().take(120).collect();
    stem = stem.trim().trim_end_matches('.').trim().to_string();
    if stem.is_empty() {
        return "figure".to_string();
    }
    if is_windows_reserved_stem(&stem) {
        stem.push('_');
    }
    stem
}

fn sanitize_figure_extension(raw_ext: &str) -> String {
    let cleaned: String = raw_ext
        .trim()
        .trim_start_matches('.')
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .take(12)
        .collect();
    if cleaned.is_empty() {
        "png".to_string()
    } else {
        cleaned
    }
}

fn format_figure_file_name(stem: &str, ext: &str, suffix: Option<usize>) -> String {
    match (ext.is_empty(), suffix) {
        (true, None) => stem.to_string(),
        (true, Some(n)) => format!("{stem}-{n}"),
        (false, None) => format!("{stem}.{ext}"),
        (false, Some(n)) => format!("{stem}-{n}.{ext}"),
    }
}

fn canonical_display_path(path: &Path) -> String {
    let canon = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    strip_win_verbatim_prefix(&canon)
}

fn save_figure_image_sync(target_dir: &Path, file_name: &str, bytes: &[u8]) -> Result<String, String> {
    use std::io::Write;

    if target_dir.as_os_str().is_empty() {
        return Err("目标图片目录不能为空".to_string());
    }
    if bytes.is_empty() {
        return Err("图片数据为空".to_string());
    }
    std::fs::create_dir_all(target_dir)
        .map_err(|error| format!("创建图片目录失败: {error}"))?;

    let trimmed_name = file_name.trim();
    let (raw_stem, raw_ext) = match trimmed_name.rfind('.') {
        Some(dot) if dot > 0 && dot + 1 < trimmed_name.len() => {
            (&trimmed_name[..dot], &trimmed_name[dot + 1..])
        }
        _ => (trimmed_name, ""),
    };
    let stem = sanitize_figure_file_stem(raw_stem);
    let ext = sanitize_figure_extension(raw_ext);

    let mut attempt: usize = 0;
    loop {
        let candidate_name =
            format_figure_file_name(&stem, &ext, if attempt == 0 { None } else { Some(attempt) });
        let dest = target_dir.join(&candidate_name);
        if dest.exists() {
            attempt += 1;
            if attempt > 10_000 {
                return Err("无法生成唯一图片文件名".to_string());
            }
            continue;
        }
        let mut temp = tempfile::NamedTempFile::new_in(target_dir)
            .map_err(|error| format!("创建临时图片文件失败: {error}"))?;
        temp.write_all(bytes)
            .map_err(|error| format!("写入图片数据失败: {error}"))?;
        match temp.persist_noclobber(&dest) {
            Ok(_) => return Ok(canonical_display_path(&dest)),
            Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
                attempt += 1;
                if attempt > 10_000 {
                    return Err("无法生成唯一图片文件名".to_string());
                }
                continue;
            }
            Err(error) => return Err(format!("保存图片文件失败: {}", error.error)),
        }
    }
}

fn rename_figure_image_sync(old_path: &Path, new_stem: &str) -> Result<String, String> {
    if !old_path.is_file() {
        return Err(format!("源图片不存在: {}", old_path.display()));
    }
    let parent = old_path
        .parent()
        .ok_or_else(|| "无法解析源图片所在目录".to_string())?;
    let old_file_name = old_path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "源图片文件名无效".to_string())?;
    let ext = old_path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let clean_stem = sanitize_figure_file_stem(new_stem);

    let mut attempt: usize = 0;
    loop {
        let candidate_name = format_figure_file_name(
            &clean_stem,
            ext,
            if attempt == 0 { None } else { Some(attempt) },
        );
        if candidate_name == old_file_name {
            return Ok(canonical_display_path(old_path));
        }
        let target_path = parent.join(&candidate_name);
        if candidate_name.to_lowercase() == old_file_name.to_lowercase() {
            // Two-step rename for case-only changes on case-insensitive filesystems (Windows/macOS).
            let pid = std::process::id();
            let mut nonce: usize = 0;
            let temp_path = loop {
                let candidate = parent.join(format!(".pagella-rename-{pid}-{nonce}.tmp"));
                if !candidate.exists() {
                    break candidate;
                }
                nonce += 1;
            };
            std::fs::rename(old_path, &temp_path)
                .map_err(|error| format!("重命名图片临时步骤失败: {error}"))?;
            if let Err(error) = std::fs::rename(&temp_path, &target_path) {
                let _ = std::fs::rename(&temp_path, old_path);
                return Err(format!("重命名图片失败: {error}"));
            }
            return Ok(canonical_display_path(&target_path));
        }
        if target_path.exists() {
            attempt += 1;
            if attempt > 10_000 {
                return Err("无法生成唯一的重命名目标".to_string());
            }
            continue;
        }
        std::fs::rename(old_path, &target_path)
            .map_err(|error| format!("重命名图片失败: {error}"))?;
        return Ok(canonical_display_path(&target_path));
    }
}

#[tauri::command]
async fn save_figure_image(
    target_dir: String,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    run_file_io(move || save_figure_image_sync(Path::new(&target_dir), &file_name, &bytes)).await
}

#[tauri::command]
async fn rename_figure_image(old_path: String, new_stem: String) -> Result<String, String> {
    run_file_io(move || rename_figure_image_sync(Path::new(&old_path), &new_stem)).await
}

fn copy_figure_image_sync(
    source_path: &Path,
    target_dir: &Path,
    file_name: &str,
) -> Result<String, String> {
    if !source_path.is_file() {
        return Err(format!("源图片不存在: {}", source_path.display()));
    }
    let bytes = std::fs::read(source_path)
        .map_err(|error| format!("读取源图片失败: {error}"))?;
    save_figure_image_sync(target_dir, file_name, &bytes)
}

fn save_figure_image_to_path_sync(dest_path: &Path, bytes: &[u8]) -> Result<String, String> {
    use std::io::Write;

    if dest_path.as_os_str().is_empty() {
        return Err("目标图片路径不能为空".to_string());
    }
    if bytes.is_empty() {
        return Err("图片数据为空".to_string());
    }
    let parent = dest_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "无法解析目标图片目录".to_string())?;
    std::fs::create_dir_all(parent)
        .map_err(|error| format!("创建图片目录失败: {error}"))?;
    let mut temp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("创建临时图片文件失败: {error}"))?;
    temp.write_all(bytes)
        .map_err(|error| format!("写入图片数据失败: {error}"))?;
    temp.persist(dest_path)
        .map_err(|error| format!("保存图片文件失败: {}", error.error))?;
    Ok(canonical_display_path(dest_path))
}

fn copy_figure_image_to_path_sync(source_path: &Path, dest_path: &Path) -> Result<String, String> {
    if !source_path.is_file() {
        return Err(format!("源图片不存在: {}", source_path.display()));
    }
    if let (Ok(src_c), Ok(dst_c)) = (std::fs::canonicalize(source_path), std::fs::canonicalize(dest_path)) {
        if src_c == dst_c {
            return Ok(strip_win_verbatim_prefix(&dst_c));
        }
    }
    let bytes = std::fs::read(source_path)
        .map_err(|error| format!("读取源图片失败: {error}"))?;
    save_figure_image_to_path_sync(dest_path, &bytes)
}

fn move_figure_image_sync(old_path: &Path, dest_path: &Path) -> Result<String, String> {
    if !old_path.is_file() {
        return Err(format!("源图片不存在: {}", old_path.display()));
    }
    if dest_path.as_os_str().is_empty() {
        return Err("目标图片路径不能为空".to_string());
    }
    let parent = dest_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "无法解析目标图片目录".to_string())?;
    std::fs::create_dir_all(parent)
        .map_err(|error| format!("创建目标图片目录失败: {error}"))?;

    let old_display = canonical_display_path(old_path);
    let dest_candidate = parent.join(
        dest_path
            .file_name()
            .ok_or_else(|| "目标图片文件名无效".to_string())?,
    );
    let dest_display = strip_win_verbatim_prefix(&dest_candidate);
    if old_display == dest_display {
        return Ok(old_display);
    }
    if old_display.to_lowercase() == dest_display.to_lowercase() {
        let pid = std::process::id();
        let mut nonce: usize = 0;
        let temp_path = loop {
            let candidate = parent.join(format!(".pagella-move-{pid}-{nonce}.tmp"));
            if !candidate.exists() {
                break candidate;
            }
            nonce += 1;
        };
        std::fs::rename(old_path, &temp_path)
            .map_err(|error| format!("移动图片临时步骤失败: {error}"))?;
        if let Err(error) = std::fs::rename(&temp_path, dest_path) {
            let _ = std::fs::rename(&temp_path, old_path);
            return Err(format!("移动图片失败: {error}"));
        }
        return Ok(canonical_display_path(dest_path));
    }

    match std::fs::rename(old_path, dest_path) {
        Ok(()) => Ok(canonical_display_path(dest_path)),
        Err(_) => {
            // Cross-device or overwrite fallback: atomic write to destination, then remove source.
            let saved = copy_figure_image_to_path_sync(old_path, dest_path)?;
            if let Err(error) = std::fs::remove_file(old_path) {
                return Err(format!("已复制到目标路径但移除旧文件失败: {error}"));
            }
            Ok(saved)
        }
    }
}

#[tauri::command]
async fn save_figure_image_to_path(dest_path: String, bytes: Vec<u8>) -> Result<String, String> {
    run_file_io(move || save_figure_image_to_path_sync(Path::new(&dest_path), &bytes)).await
}

#[tauri::command]
async fn copy_figure_image_to_path(source_path: String, dest_path: String) -> Result<String, String> {
    run_file_io(move || copy_figure_image_to_path_sync(Path::new(&source_path), Path::new(&dest_path))).await
}

#[tauri::command]
async fn move_figure_image(old_path: String, dest_path: String) -> Result<String, String> {
    run_file_io(move || move_figure_image_sync(Path::new(&old_path), Path::new(&dest_path))).await
}

#[tauri::command]
async fn copy_figure_image(
    source_path: String,
    target_dir: String,
    file_name: String,
) -> Result<String, String> {
    run_file_io(move || copy_figure_image_sync(Path::new(&source_path), Path::new(&target_dir), &file_name)).await
}

#[cfg(target_os = "windows")]
fn read_clipboard_image_paths_sync() -> Vec<String> {
    use windows_sys::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, OpenClipboard};
    use windows_sys::Win32::UI::Shell::{DragQueryFileW, HDROP};

    const CF_HDROP: u32 = 15;
    let mut paths = Vec::new();
    unsafe {
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return paths;
        }
        let handle = GetClipboardData(CF_HDROP);
        if !handle.is_null() {
            let hdrop = handle as HDROP;
            let count = DragQueryFileW(hdrop, 0xFFFF_FFFF, std::ptr::null_mut(), 0);
            for i in 0..count {
                let len = DragQueryFileW(hdrop, i, std::ptr::null_mut(), 0);
                if len == 0 {
                    continue;
                }
                let mut buf = vec![0u16; (len + 1) as usize];
                let copied = DragQueryFileW(hdrop, i, buf.as_mut_ptr(), len + 1);
                if copied > 0 {
                    let s = String::from_utf16_lossy(&buf[..copied as usize]);
                    let p = Path::new(&s);
                    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
                    if p.is_file()
                        && matches!(
                            ext.as_str(),
                            "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "svg" | "avif" | "tif" | "tiff"
                        )
                    {
                        paths.push(s);
                    }
                }
            }
        }
        let _ = CloseClipboard();
    }
    paths
}

#[cfg(not(target_os = "windows"))]
fn read_clipboard_image_paths_sync() -> Vec<String> {
    Vec::new()
}

#[tauri::command]
async fn read_clipboard_image_paths() -> Result<Vec<String>, String> {
    Ok(read_clipboard_image_paths_sync())
}

fn is_workspace_popup(label: &str) -> bool {
    label
        .strip_prefix("main-created-")
        .is_some_and(|suffix| !suffix.is_empty() && suffix.bytes().all(|byte| byte.is_ascii_digit()))
}

#[tauri::command]
fn close_workspace_popup(window: tauri::WebviewWindow, label: String) -> Result<(), String> {
    if window.label() != "main" || !is_workspace_popup(&label) {
        return Err("无效的工作区窗口".into());
    }
    if let Some(popup) = window.app_handle().get_webview_window(&label) {
        popup.destroy().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn focus_workspace_popup(window: tauri::WebviewWindow, label: String) -> Result<(), String> {
    if window.label() != "main" || !is_workspace_popup(&label) {
        return Err("无效的工作区窗口".into());
    }
    let popup = window
        .app_handle()
        .get_webview_window(&label)
        .ok_or("找不到工作区窗口")?;
    let _ = popup.unminimize();
    let _ = popup.show();
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = popup.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            BringWindowToTop, SetForegroundWindow, ShowWindow, SW_RESTORE,
        };
        unsafe {
            if popup.is_minimized().unwrap_or(false) {
                ShowWindow(hwnd.0, SW_RESTORE);
            }
            BringWindowToTop(hwnd.0);
            SetForegroundWindow(hwnd.0);
        }
    }
    popup.set_focus().map_err(|error| error.to_string())
}

fn parse_hex_colorref(value: &str) -> Option<u32> {
    let hex = value.trim().strip_prefix('#')?;
    let (r, g, b) = match hex.len() {
        3 => {
            let mut chars = hex.chars();
            let expand = |c: char| u8::from_str_radix(&format!("{c}{c}"), 16).ok();
            (expand(chars.next()?)?, expand(chars.next()?)?, expand(chars.next()?)?)
        }
        6 => (
            u8::from_str_radix(&hex[0..2], 16).ok()?,
            u8::from_str_radix(&hex[2..4], 16).ok()?,
            u8::from_str_radix(&hex[4..6], 16).ok()?,
        ),
        _ => return None,
    };
    Some((u32::from(b) << 16) | (u32::from(g) << 8) | u32::from(r))
}

#[cfg(target_os = "windows")]
fn apply_windows_titlebar_colors(
    popup: &tauri::WebviewWindow,
    caption_color: Option<&str>,
    text_color: Option<&str>,
) {
    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: *mut std::ffi::c_void,
            dw_attribute: u32,
            pv_attribute: *const std::ffi::c_void,
            cb_attribute: u32,
        ) -> i32;
    }

    const DWMWA_CAPTION_COLOR: u32 = 35;
    const DWMWA_TEXT_COLOR: u32 = 36;

    let Ok(hwnd) = popup.hwnd() else {
        return;
    };
    if let Some(color) = caption_color.and_then(parse_hex_colorref) {
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd.0,
                DWMWA_CAPTION_COLOR,
                (&color as *const u32).cast(),
                std::mem::size_of::<u32>() as u32,
            );
        }
    }
    if let Some(color) = text_color.and_then(parse_hex_colorref) {
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd.0,
                DWMWA_TEXT_COLOR,
                (&color as *const u32).cast(),
                std::mem::size_of::<u32>() as u32,
            );
        }
    }
}

#[tauri::command]
fn control_workspace_popup(
    window: tauri::WebviewWindow,
    label: String,
    action: String,
) -> Result<(), String> {
    if window.label() != "main" || !is_workspace_popup(&label) {
        return Err("无效的工作区窗口".into());
    }
    let popup = window
        .app_handle()
        .get_webview_window(&label)
        .ok_or("找不到工作区窗口")?;
    match action.as_str() {
        "frameless" => popup.set_decorations(false),
        "minimize" => popup.minimize(),
        "toggle_maximize" => {
            if popup.is_maximized().unwrap_or(false) {
                popup.unmaximize()
            } else {
                popup.maximize()
            }
        }
        "close" => popup.destroy(),
        "start_dragging" => popup.start_dragging(),
        _ => return Err("不支持的窗口操作".into()),
    }
    .map_err(|error| error.to_string())
}

#[tauri::command]
fn set_workspace_popup_theme(
    window: tauri::WebviewWindow,
    label: String,
    dark: bool,
    caption_color: Option<String>,
    text_color: Option<String>,
) -> Result<(), String> {
    if window.label() != "main" || !is_workspace_popup(&label) {
        return Err("无效的工作区窗口".into());
    }
    let popup = window
        .app_handle()
        .get_webview_window(&label)
        .ok_or("找不到工作区窗口")?;
    let theme = if dark {
        tauri::Theme::Dark
    } else {
        tauri::Theme::Light
    };
    popup
        .set_theme(Some(theme))
        .map_err(|error| error.to_string())?;
    #[cfg(target_os = "windows")]
    apply_windows_titlebar_colors(&popup, caption_color.as_deref(), text_color.as_deref());
    let _ = (&caption_color, &text_color);
    Ok(())
}

#[tauri::command]
fn workspace_dock_cursor_target(
    window: tauri::WebviewWindow,
    labels: Vec<String>,
) -> Result<Option<(String, [f64; 2])>, String> {
    if window.label() != "main" {
        return Err("无效的工作区窗口".into());
    }
    let cursor = window.cursor_position().map_err(|error| error.to_string())?;
    #[cfg(target_os = "windows")]
    let hovered = unsafe {
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetAncestor, WindowFromPoint, GA_ROOT};
        GetAncestor(
            WindowFromPoint(POINT { x: cursor.x as i32, y: cursor.y as i32 }),
            GA_ROOT,
        )
    };
    for label in labels {
        if label != "main" && !is_workspace_popup(&label) {
            continue;
        }
        let Some(target) = window.app_handle().get_webview_window(&label) else {
            continue;
        };
        #[cfg(target_os = "windows")]
        if !target.hwnd().is_ok_and(|hwnd| hwnd.0 == hovered) {
            continue;
        }
        let (Ok(origin), Ok(size), Ok(scale)) =
            (target.inner_position(), target.inner_size(), target.scale_factor())
        else {
            continue;
        };
        let x = cursor.x - f64::from(origin.x);
        let y = cursor.y - f64::from(origin.y);
        if x >= 0.0 && y >= 0.0 && x < f64::from(size.width) && y < f64::from(size.height) {
            return Ok(Some((label, [x / scale, y / scale])));
        }
    }
    Ok(None)
}

#[cfg(target_os = "windows")]
#[derive(Default)]
struct WorkspacePopupDrags(std::sync::Mutex<std::collections::HashSet<String>>);

#[cfg(target_os = "windows")]
fn track_workspace_popup_drag(app: &AppHandle, label: &str, from_title_bar: bool) {
    use std::time::{Duration, Instant};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON};

    let button = unsafe {
        if GetSystemMetrics(SM_SWAPBUTTON) == 0 {
            VK_LBUTTON
        } else {
            VK_RBUTTON
        }
    };
    let pressed = move || unsafe { GetAsyncKeyState(i32::from(button)) < 0 };
    if !pressed() {
        return;
    }
    let Some(main) = app.get_webview_window("main") else {
        return;
    };
    let state = app.state::<WorkspacePopupDrags>();
    if !state
        .0
        .lock()
        .expect("workspace drag state")
        .insert(label.to_owned())
    {
        return;
    }
    let app = app.clone();
    let label = label.to_owned();
    std::thread::spawn(move || {
        let start = main.cursor_position().ok();
        let mut previous = None;
        let started_at = Instant::now();
        loop {
            let cancelled = started_at.elapsed() > Duration::from_secs(120)
                || app.get_webview_window(&label).is_none();
            let finished = cancelled || !pressed();
            let cursor = main.cursor_position().ok();
            let moved = cursor.zip(start).is_some_and(|(point, origin)| {
                (point.x - origin.x).hypot(point.y - origin.y) >= 5.0
            });
            if finished || cursor != previous {
                let point = cursor
                    .zip(main.inner_position().ok())
                    .zip(main.scale_factor().ok())
                    .filter(|_| moved || from_title_bar)
                    .filter(|_| !cancelled)
                    .map(|((cursor, origin), scale)| {
                        [
                            (cursor.x - f64::from(origin.x)) / scale,
                            (cursor.y - f64::from(origin.y)) / scale,
                        ]
                    });
                let _ = app.emit_to(
                    "main",
                    "workspace-popup-drag",
                    json!({ "label": label, "point": point, "finished": finished, "fromTitleBar": from_title_bar }),
                );
                previous = cursor;
            }
            if finished {
                break;
            }
            std::thread::sleep(Duration::from_millis(16));
        }
        app.state::<WorkspacePopupDrags>()
            .0
            .lock()
            .expect("workspace drag state")
            .remove(&label);
    });
}

#[tauri::command]
fn start_workspace_popup_drag(window: tauri::WebviewWindow, label: String) -> Result<bool, String> {
    if window.label() != "main" || !is_workspace_popup(&label) {
        return Err("无效的工作区窗口".into());
    }
    #[cfg(target_os = "windows")]
    if window.app_handle().get_webview_window(&label).is_some() {
        track_workspace_popup_drag(window.app_handle(), &label, false);
        return Ok(true);
    }
    Ok(false)
}

#[cfg(target_os = "windows")]
fn is_current_process_elevated() -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Security::{
        GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    unsafe {
        let mut token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return false;
        }
        let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
        let mut ret_len = 0u32;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            (&mut elevation as *mut TOKEN_ELEVATION).cast(),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut ret_len,
        );
        CloseHandle(token);
        ok != 0 && elevation.TokenIsElevated != 0
    }
}

#[cfg(not(target_os = "windows"))]
fn is_current_process_elevated() -> bool {
    false
}

/// Isolate WebView2 user-data directories when running a dev build or an
/// elevated process on Windows. Sharing a single WebView2 user-data folder
/// between processes at different integrity levels (e.g. an elevated installed
/// Pagella and a standard-user `pnpm dev:app` instance) breaks UIPI keyboard
/// and IME routing even when pointer focus still updates the caret.
fn webview_data_directory_for(
    base: &Path,
    is_dev: bool,
    is_elevated: bool,
) -> Option<PathBuf> {
    match (is_dev, is_elevated) {
        (false, false) => None,
        (true, false) => Some(base.join("dev")),
        (false, true) => Some(base.join("elevated")),
        (true, true) => Some(base.join("dev-elevated")),
    }
}

#[cfg(target_os = "windows")]
fn resolve_webview_data_directory(identifier: &str) -> Option<PathBuf> {
    if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_some_and(|v| !v.is_empty()) {
        return None;
    }
    let base = dirs::data_local_dir()?.join(identifier);
    webview_data_directory_for(&base, cfg!(debug_assertions), is_current_process_elevated())
}

#[cfg(not(target_os = "windows"))]
fn resolve_webview_data_directory(_identifier: &str) -> Option<PathBuf> {
    None
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    plugin_updater::cleanup_update_leftovers();
    let builder = tauri::Builder::default().manage(PluginProcessState::default());
    #[cfg(target_os = "windows")]
    let builder = builder.manage(WorkspacePopupDrags::default());
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let main_config = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")
                .cloned()
                .ok_or("missing main window config")?;
            let app_handle = app.handle().clone();
            let webview_data_dir = resolve_webview_data_directory(&app.config().identifier);
            let popup_data_dir = webview_data_dir.clone();
            let mut main_builder =
                tauri::WebviewWindowBuilder::from_config(app.handle(), &main_config)?;
            if let Some(dir) = webview_data_dir {
                main_builder = main_builder.data_directory(dir);
            }
            main_builder
                .on_new_window(move |url, features| {
                    if url.as_str() != "about:blank" {
                        return tauri::webview::NewWindowResponse::Deny;
                    }
                    let mut index = 0usize;
                    let label = loop {
                        let candidate = format!("main-created-{index}");
                        index += 1;
                        if app_handle.get_webview_window(&candidate).is_none() {
                            break candidate;
                        }
                    };
                    let mut builder = tauri::WebviewWindowBuilder::new(
                        &app_handle,
                        label,
                        tauri::WebviewUrl::External(url.clone()),
                    )
                    .window_features(features)
                    .decorations(false)
                    .shadow(true)
                    .resizable(true)
                    .on_navigation(|nav_url| nav_url.as_str() == "about:blank")
                    .on_document_title_changed(|window, title| {
                        let _ = window.set_title(&title);
                    })
                    .title("Pagella");
                    if let Some(dir) = popup_data_dir.clone() {
                        builder = builder.data_directory(dir);
                    }
                    match builder.build() {
                        Ok(window) => tauri::webview::NewWindowResponse::Create { window },
                        Err(err) => {
                            eprintln!("failed to create detached workspace window: {err}");
                            tauri::webview::NewWindowResponse::Deny
                        }
                    }
                })
                .build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(target_os = "windows")]
            if matches!(event, tauri::WindowEvent::Moved(_)) && is_workspace_popup(window.label()) {
                track_workspace_popup_drag(window.app_handle(), window.label(), true);
            }
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                for (label, popup) in window.app_handle().webview_windows() {
                    if is_workspace_popup(&label) {
                        let _ = popup.destroy();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            check_engine_health,
            install_missing_packages,
            scan_paths,
            run_conversion,
            read_pdf_file,
            read_text_file,
            write_text_file,
            open_path_in_system,
            load_app_state,
            save_app_state,
            close_workspace_popup,
            focus_workspace_popup,
            control_workspace_popup,
            set_workspace_popup_theme,
            workspace_dock_cursor_target,
            start_workspace_popup_drag,
            list_plugins,
            open_plugins_dir,
            create_plugin_scaffold,
            list_workspace_tree,
            workspace_git::workspace_git,
            is_directory,
            create_workspace_file,
            create_workspace_dir,
            rename_workspace_path,
            delete_workspace_path,
  resolve_workspace_image,
            read_image_file,
            read_image_data_url,
  image_file_fingerprint,
            save_figure_image,
            save_figure_image_to_path,
            rename_figure_image,
            copy_figure_image,
            copy_figure_image_to_path,
            move_figure_image,
            read_clipboard_image_paths,
            plugin_process_spawn,
            plugin_process_write,
  plugin_process_kill,
  plugin_process_close_stdin,
            plugin_resolve_executable,
            agent_catalog::plugin_agent_catalog,
            markdown_checkpoint::plugin_markdown_snapshot,
            markdown_checkpoint::plugin_restore_markdown,
            plugin_storage::plugin_storage_get,
            plugin_storage::plugin_storage_set,
            plugin_storage::plugin_storage_delete,
            plugin_storage::plugin_storage_list,
            plugin_assets::plugin_resolve_host_python,
            plugin_assets::plugin_get_data_dir,
            plugin_assets::plugin_get_asset_state,
            plugin_assets::plugin_install_asset_bundles,
            plugin_assets::plugin_remove_asset_bundles,
            plugin_updater::fetch_app_update_manifest,
            plugin_updater::get_local_runtime_version,
            plugin_updater::fetch_plugin_release_manifest,
            plugin_updater::install_remote_plugin,
            plugin_updater::uninstall_external_plugin,
            plugin_updater::download_and_install_app_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Pagella");
}

#[cfg(test)]
#[tokio::test]
async fn workspace_tree_includes_markdown_pdf_and_registered_viewers() {
    let dir = tempfile::tempdir().unwrap();
    let nested = dir.path().join("nested");
    std::fs::create_dir(&nested).unwrap();
    for name in ["a.md", "b.MARKDOWN", "c.PDF", "d.demo", "e.txt"] {
        std::fs::write(nested.join(name), b"").unwrap();
    }
    let names = |extensions| {
        let path = dir.path().to_string_lossy().into_owned();
        async move {
            let tree = list_workspace_tree(path, extensions).await.unwrap();
            tree.children[0]
                .children
                .iter()
                .map(|file| file.name.clone())
                .collect::<Vec<_>>()
        }
    };
    assert_eq!(names(None).await, ["a.md", "b.MARKDOWN", "c.PDF"]);
    assert_eq!(names(Some(vec!["pdf".into()])).await, ["a.md", "b.MARKDOWN", "c.PDF"]);
    assert_eq!(names(Some(vec!["demo".into()])).await, ["a.md", "b.MARKDOWN", "c.PDF", "d.demo"]);
}

#[cfg(test)]
#[tokio::test]
async fn image_file_response_preserves_raw_bytes_and_legacy_data_url() {
    use tauri::ipc::{InvokeResponseBody, IpcResponse};

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.png");
    let bytes = [0, 127, 128, 255];
    std::fs::write(&path, bytes).unwrap();
    let path = path.to_string_lossy().into_owned();

    let response = read_image_file(path.clone()).await.unwrap().body().unwrap();
    assert!(matches!(response, InvokeResponseBody::Raw(data) if data == bytes));
    assert_eq!(read_image_data_url(path).await.unwrap(), "data:image/png;base64,AH+A/w==");
}

#[cfg(test)]
#[test]
fn app_state_write_replaces_previous_contents() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app_state.json");

    write_app_state(&path, r#"{"older":true}"#).unwrap();
    write_app_state(&path, "{}").unwrap();

    assert_eq!(std::fs::read_to_string(path).unwrap(), "{}");
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[cfg(test)]
mod plugin_resolution_tests {
    use super::*;

    #[test]
    fn compare_plugin_versions_orders_semver_numerically() {
        assert_eq!(compare_plugin_versions("0.10.0", "0.2.0"), std::cmp::Ordering::Greater);
        assert_eq!(compare_plugin_versions("v1.2.3", "1.2.3"), std::cmp::Ordering::Equal);
        assert_eq!(compare_plugin_versions("1.2", "1.2.0"), std::cmp::Ordering::Equal);
        assert_eq!(compare_plugin_versions("0.1.9", "0.2.0"), std::cmp::Ordering::Less);
    }

    #[test]
    fn parse_hex_colorref_uses_windows_bgr_order() {
        assert_eq!(parse_hex_colorref("#1B1814"), Some(0x0014_181B));
        assert_eq!(parse_hex_colorref("#faf6ec"), Some(0x00EC_F6FA));
        assert_eq!(parse_hex_colorref("#abc"), Some(0x00CC_BBAA));
        assert_eq!(parse_hex_colorref("1B1814"), None);
        assert_eq!(parse_hex_colorref("#12345"), None);
        assert_eq!(parse_hex_colorref("#zzzzzz"), None);
    }

    #[test]
    fn webview_data_directory_isolates_dev_and_elevated_sessions() {
        let base = Path::new("app.pagella.desktop");
        assert_eq!(webview_data_directory_for(base, false, false), None);
        assert_eq!(
            webview_data_directory_for(base, true, false),
            Some(base.join("dev"))
        );
        assert_eq!(
            webview_data_directory_for(base, false, true),
            Some(base.join("elevated"))
        );
        assert_eq!(
            webview_data_directory_for(base, true, true),
            Some(base.join("dev-elevated"))
        );
    }

    #[test]
    fn should_prefer_user_plugin_requires_strictly_higher_version() {
        let dir = tempfile::tempdir().unwrap();
        let bundled = dir.path().join("bundled");
        let user = dir.path().join("user");
        std::fs::create_dir_all(&bundled).unwrap();
        std::fs::create_dir_all(&user).unwrap();

        std::fs::write(bundled.join("manifest.json"), r#"{"version":"0.2.0"}"#).unwrap();
        std::fs::write(user.join("manifest.json"), r#"{"version":"0.2.0"}"#).unwrap();
        assert!(!should_prefer_user_plugin(&bundled, &user));

        std::fs::write(user.join("manifest.json"), r#"{"version":"0.1.0"}"#).unwrap();
        assert!(!should_prefer_user_plugin(&bundled, &user));

        std::fs::write(user.join("manifest.json"), r#"{"version":"0.2.1"}"#).unwrap();
        assert!(should_prefer_user_plugin(&bundled, &user));
    }

    #[test]
    fn save_figure_image_creates_dirs_preserves_format_and_deduplicates() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("nested").join("figures");

        let saved1 = save_figure_image_sync(&target, "图 1-1: 系统/架构*.webp", b"RIFFWEBP").unwrap();
        let p1 = PathBuf::from(&saved1);
        assert!(p1.is_file());
        assert_eq!(p1.file_name().unwrap().to_string_lossy(), "图 1-1 系统 架构.webp");
        assert_eq!(std::fs::read(&p1).unwrap(), b"RIFFWEBP");

        let saved2 = save_figure_image_sync(&target, "图 1-1: 系统/架构*.webp", b"RIFFWEBP2").unwrap();
        let p2 = PathBuf::from(&saved2);
        assert_eq!(p2.file_name().unwrap().to_string_lossy(), "图 1-1 系统 架构-1.webp");
        assert_eq!(std::fs::read(&p2).unwrap(), b"RIFFWEBP2");

        let saved3 = save_figure_image_sync(&target, "图 1-1: 系统/架构*.webp", b"RIFFWEBP3").unwrap();
        let p3 = PathBuf::from(&saved3);
        assert_eq!(p3.file_name().unwrap().to_string_lossy(), "图 1-1 系统 架构-2.webp");
    }

    #[test]
    fn rename_figure_image_is_idempotent_handles_case_only_and_collisions() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("figures");
        let saved = save_figure_image_sync(&target, "Alpha.svg", b"<svg/>").unwrap();

        // Idempotent when target name matches current file name
        let same = rename_figure_image_sync(Path::new(&saved), "Alpha").unwrap();
        assert_eq!(PathBuf::from(&same).file_name().unwrap().to_string_lossy(), "Alpha.svg");

        // Case-only rename on Windows/macOS via two-step temp file
        let lower = rename_figure_image_sync(Path::new(&same), "alpha").unwrap();
        let actual_names: Vec<String> = std::fs::read_dir(&target)
            .unwrap()
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(actual_names, vec!["alpha.svg".to_string()]);
        assert_eq!(PathBuf::from(&lower).file_name().unwrap().to_string_lossy(), "alpha.svg");

        // Collision avoidance in same directory
        let other = save_figure_image_sync(&target, "beta.svg", b"<svg id='2'/>").unwrap();
        let collided = rename_figure_image_sync(Path::new(&other), "alpha").unwrap();
        assert_eq!(PathBuf::from(&collided).file_name().unwrap().to_string_lossy(), "alpha-1.svg");
        assert!(Path::new(&lower).is_file());
        assert!(Path::new(&collided).is_file());

        // Missing source fails cleanly
        assert!(rename_figure_image_sync(&target.join("missing.png"), "new").is_err());
    }

    #[test]
    fn save_to_path_and_move_figure_image_preserve_bytes_and_relocate() {
        let dir = tempfile::tempdir().unwrap();
        let src_dir = dir.path().join("Chapter_01").join("Figures");
        let dst_dir = dir.path().join("Chapter_02").join("Figures");
        let saved = save_figure_image_to_path_sync(&src_dir.join("示例.webp"), b"WEBP-DATA").unwrap();
        assert!(Path::new(&saved).is_file());
        assert_eq!(std::fs::read(&saved).unwrap(), b"WEBP-DATA");

        let moved = move_figure_image_sync(Path::new(&saved), &dst_dir.join("新名称.webp")).unwrap();
        assert!(!Path::new(&saved).exists());
        assert!(Path::new(&moved).is_file());
        assert_eq!(std::fs::read(&moved).unwrap(), b"WEBP-DATA");

        // Idempotent move to same path
        let same = move_figure_image_sync(Path::new(&moved), Path::new(&moved)).unwrap();
        assert_eq!(same, moved);
    }
}
