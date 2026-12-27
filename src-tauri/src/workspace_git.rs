use serde::{Deserialize, Serialize};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::{Output, Stdio};
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;

#[derive(Deserialize)]
pub struct Request {
    #[serde(flatten)]
    action: GitRequest,
    revision: Option<String>,
}

mod remote;

static WRITER: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Deserialize)]
#[serde(tag = "operation", rename_all = "camelCase")]
pub enum GitRequest {
    Status,
    Init,
    Stage {
        path: String,
    },
    Unstage {
        path: String,
    },
    StageAll,
    UnstageAll,
    Commit {
        message: String,
    },
    AddRemote {
        name: String,
        url: String,
    },
    Fetch {
        remote: String,
    },
    RemoteInfo {
        remote: String,
    },
    SetUpstream {
        remote: String,
        target: String,
        token: String,
    },
    Pull {
        remote: String,
        target: String,
        token: String,
        merge: bool,
    },
    Push {
        remote: String,
        target: String,
        token: String,
    },
    Publish {
        remote: String,
        target: String,
        token: String,
    },
    Sync {
        remote: String,
        target: String,
        token: String,
    },
    Diff {
        path: String,
        staged: bool,
    },
    History,
    Graph,
    Show {
        hash: String,
    },
    Resolve {
        path: String,
    },
    SwitchBranch {
        branch: String,
    },
    CreateBranch {
        branch: String,
    },
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum GitResponse {
    Status(GitStatus),
    Remote(remote::Info),
    Text(String),
    Done,
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum GitStatus {
    NotRepository {
        parent: Option<String>,
    },
    Repository {
        branch: Option<String>,
        has_commits: bool,
        revision: String,
        merging: bool,
        upstream: Option<String>,
        upstream_remote: Option<String>,
        upstream_branch: Option<String>,
        ahead: usize,
        behind: usize,
        branches: Vec<String>,
        remotes: Vec<String>,
        changes: Vec<GitChange>,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChange {
    path: String,
    original_path: Option<String>,
    index: char,
    worktree: char,
    untracked: bool,
    conflicted: bool,
}

#[derive(Default)]
struct Status {
    revision: String,
    merging: bool,
    upstream: Option<String>,
    ahead: usize,
    behind: usize,
    branch: Option<String>,
    has_commits: bool,
    changes: Vec<GitChange>,
}

// Keep draining both pipes after reaching the preview limit so Git can exit normally.
async fn collect_pipe(mut pipe: impl AsyncRead + Unpin, limit: usize) -> std::io::Result<Vec<u8>> {
    let mut kept = Vec::new();
    let mut buffer = vec![0; 16384];
    loop {
        let count = pipe.read(&mut buffer).await?;
        if count == 0 {
            return Ok(kept);
        }
        kept.extend_from_slice(&buffer[..count.min(limit.saturating_sub(kept.len()))]);
    }
}

async fn git_output(folder: &Path, args: &[&str]) -> Result<Output, String> {
    let mut command = Command::new("git");
    command
        .current_dir(folder)
        .args([
            "--no-pager",
            "--literal-pathspecs",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.quotepath=false",
            "-c",
            "color.ui=false",
        ])
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .env("LC_ALL", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_INDEX_FILE")
        .env_remove("GIT_COMMON_DIR");
    super::apply_no_window(&mut command);
    let mut child = command.spawn().map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            "找不到 Git。请安装 Git 并确认 git 命令已加入 PATH，然后重启应用。".to_string()
        } else {
            format!("无法运行 Git：{error}")
        }
    })?;
    let preview = matches!(args.first(), Some(&"diff" | &"log" | &"show"));
    let limit = if preview { 200_000 } else { 32 * 1024 * 1024 };
    let stdout = child.stdout.take().ok_or("Git 输出不可用")?;
    let stderr = child.stderr.take().ok_or("Git 错误输出不可用")?;
    let wait = async {
        tokio::try_join!(
            child.wait(),
            collect_pipe(stdout, limit + 1),
            collect_pipe(stderr, 32_768)
        )
    };
    let query = preview
        || matches!(
            args,
            ["status" | "rev-parse" | "for-each-ref", ..] | ["remote"]
        );
    let result = if matches!(args.first(), Some(&"fetch" | &"push")) {
        tokio::time::timeout(std::time::Duration::from_secs(180), wait)
            .await
            .map_err(|_| "远程操作超时，请重新抓取并核对远程状态后再试")?
    } else if query {
        tokio::time::timeout(std::time::Duration::from_secs(60), wait)
            .await
            .map_err(|_| "Git 查询超时，请检查磁盘或仓库后刷新")?
    } else {
        wait.await
    };
    let (status, stdout, stderr) = result.map_err(|e| e.to_string())?;
    if !preview && stdout.len() > limit {
        return Err("Git 输出过大，已停止操作，请缩小仓库范围或检查忽略规则".into());
    }
    Ok(Output {
        status,
        stdout,
        stderr,
    })
}

fn git_error(output: &Output) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr);
    if stderr.trim().is_empty() {
        let message = String::from_utf8_lossy(&output.stdout);
        if message.trim().is_empty() {
            format!("Git 操作失败（{}）", output.status)
        } else {
            message.chars().take(2000).collect()
        }
    } else {
        stderr.trim().to_string()
    }
}

async fn run_git(folder: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let output = git_output(folder, args).await?;
    if !output.status.success() {
        return Err(git_error(&output));
    }
    Ok(output.stdout)
}

async fn repository_root(folder: &Path) -> Result<Option<PathBuf>, String> {
    let output = git_output(folder, &["rev-parse", "--show-toplevel"]).await?;
    if output.status.success() {
        let stdout = String::from_utf8(output.stdout).map_err(|_| "无法读取 Git 仓库路径")?;
        return Ok(Some(PathBuf::from(stdout.trim_end_matches(['\r', '\n']))));
    }
    let error = git_error(&output);
    if error.contains("not a git repository") {
        return Ok(None);
    }
    Err(error)
}

fn parse_status(stdout: Vec<u8>) -> Result<Status, String> {
    let text = String::from_utf8(stdout).map_err(|_| "Git 状态中存在无法读取的文件名")?;
    let mut hash = DefaultHasher::new();
    text.hash(&mut hash);
    let mut status = Status {
        revision: format!("{:016x}", hash.finish()),
        ..Status::default()
    };
    let mut records = text.split_terminator('\0');
    while let Some(record) = records.next() {
        if let Some(oid) = record.strip_prefix("# branch.oid ") {
            status.has_commits = oid != "(initial)";
        } else if let Some(head) = record.strip_prefix("# branch.head ") {
            status.branch = (head != "(detached)").then(|| head.to_string());
        } else if let Some(upstream) = record.strip_prefix("# branch.upstream ") {
            status.upstream = Some(upstream.to_owned());
        } else if let Some(counts) = record.strip_prefix("# branch.ab +") {
            if let Some((ahead, behind)) = counts.split_once(" -") {
                status.ahead = ahead.parse().unwrap_or_default();
                status.behind = behind.parse().unwrap_or_default();
            }
        } else if let Some(path) = record.strip_prefix("? ") {
            status.changes.push(GitChange {
                path: path.to_string(),
                original_path: None,
                index: '.',
                worktree: '?',
                untracked: true,
                conflicted: false,
            });
        } else if let Some(fields) = match record.as_bytes().first() {
            Some(b'1') => Some(9),
            Some(b'2') => Some(10),
            Some(b'u') => Some(11),
            _ => None,
        } {
            let parts: Vec<_> = record.splitn(fields, ' ').collect();
            if parts.len() != fields || parts[1].len() != 2 || parts[fields - 1].is_empty() {
                return Err("无法解析 Git 文件状态".into());
            }
            let original_path = if fields == 10 {
                Some(
                    records
                        .next()
                        .ok_or("无法读取 Git 重命名的原路径")?
                        .to_string(),
                )
            } else {
                None
            };
            status.changes.push(GitChange {
                path: parts[fields - 1].to_string(),
                original_path,
                index: parts[1].as_bytes()[0] as char,
                worktree: parts[1].as_bytes()[1] as char,
                untracked: false,
                conflicted: fields == 11,
            });
        }
    }
    Ok(status)
}

async fn read_status(folder: &Path) -> Result<Status, String> {
    let query = run_git(
        folder,
        &[
            "status",
            "--porcelain=v2",
            "-z",
            "--branch",
            "--untracked-files=all",
        ],
    );
    let (stdout, merge) = tokio::try_join!(
        query,
        git_output(folder, &["rev-parse", "--verify", "--quiet", "MERGE_HEAD"])
    )?;
    let mut status = parse_status(stdout)?;
    if merge.status.success() {
        status.merging = true;
        status
            .revision
            .push_str(String::from_utf8_lossy(&merge.stdout).trim());
    }
    Ok(status)
}

fn change_paths(change: &GitChange, include_original: bool) -> Vec<&str> {
    let mut paths = vec![change.path.as_str()];
    if include_original {
        if let Some(original) = change.original_path.as_deref() {
            paths.push(original);
        }
    }
    paths
}

fn display_output(bytes: &[u8]) -> GitResponse {
    const MAX_BYTES: usize = 200_000;
    let mut text = String::from_utf8_lossy(bytes).into_owned();
    if text.len() > MAX_BYTES {
        let end = (0..=MAX_BYTES)
            .rev()
            .find(|&index| text.is_char_boundary(index))
            .unwrap_or(0);
        text.truncate(end);
        text.push_str("\n… 输出过长，已省略后续内容。");
    }
    GitResponse::Text(text)
}

#[tauri::command]
pub async fn workspace_git(folder: String, request: Request) -> Result<GitResponse, String> {
    let Request {
        action: request,
        revision,
    } = request;
    let read_only = matches!(
        request,
        GitRequest::Status
            | GitRequest::Diff { .. }
            | GitRequest::RemoteInfo { .. }
            | GitRequest::Graph
            | GitRequest::Show { .. }
            | GitRequest::History
    );
    let _guard = if read_only {
        None
    } else {
        Some(
            WRITER
                .try_lock()
                .map_err(|_| "另一项 Git 操作正在执行，请稍后重试")?,
        )
    };
    let folder = Path::new(&folder);
    if !folder.is_absolute() || !folder.is_dir() {
        return Err("工作区目录不可用".into());
    }
    let root = repository_root(folder).await?;
    let same_root = match &root {
        Some(root) => {
            let canonical_root = root.canonicalize().map_err(|error| error.to_string())?;
            let canonical_folder = folder.canonicalize().map_err(|error| error.to_string())?;
            #[cfg(windows)]
            let matches = canonical_root.to_string_lossy().to_lowercase()
                == canonical_folder.to_string_lossy().to_lowercase();
            #[cfg(not(windows))]
            let matches = canonical_root == canonical_folder;
            matches
        }
        None => false,
    };

    if !same_root {
        let parent = root
            .as_ref()
            .map(|path| super::strip_win_verbatim_prefix(path));
        return match request {
            GitRequest::Status => Ok(GitResponse::Status(GitStatus::NotRepository { parent })),
            GitRequest::Init if root.is_none() => {
                run_git(folder, &["init"]).await?;
                Ok(GitResponse::Done)
            }
            _ => Err("请选择 Git 仓库的根目录".into()),
        };
    }

    if matches!(
        request,
        GitRequest::Pull { .. }
            | GitRequest::Push { .. }
            | GitRequest::Sync { .. }
            | GitRequest::Publish { .. }
            | GitRequest::SetUpstream { .. }
    ) && revision.is_none()
    {
        return Err("请刷新仓库状态后重试".into());
    }
    let checked = if !read_only
        || matches!(
            request,
            GitRequest::Diff { .. } | GitRequest::RemoteInfo { .. }
        ) {
        let current = read_status(folder).await?;
        if revision
            .as_ref()
            .is_some_and(|value| value != &current.revision)
        {
            return Err("分支、暂存区或改动列表已变化，请核对最新状态后重试".into());
        }
        if current.changes.iter().any(|item| item.conflicted)
            && matches!(
                request,
                GitRequest::StageAll
                    | GitRequest::UnstageAll
                    | GitRequest::Commit { .. }
                    | GitRequest::SwitchBranch { .. }
                    | GitRequest::CreateBranch { .. }
            )
        {
            return Err("请先逐个检查并解决合并冲突".into());
        }
        Some(current)
    } else {
        None
    };

    match request {
        GitRequest::Status => {
            let branches = run_git(
                folder,
                &["for-each-ref", "--format=%(refname:strip=2)", "refs/heads/"],
            );
            let (status, branches, remotes) =
                tokio::try_join!(read_status(folder), branches, run_git(folder, &["remote"]))?;
            let (upstream_remote, upstream_branch) = remote::tracking(folder, &status).await?;
            Ok(GitResponse::Status(GitStatus::Repository {
                upstream_remote,
                upstream_branch,
                revision: status.revision,
                merging: status.merging,
                upstream: status.upstream,
                ahead: status.ahead,
                behind: status.behind,
                branch: status.branch,
                has_commits: status.has_commits,
                branches: String::from_utf8_lossy(&branches)
                    .lines()
                    .map(str::to_owned)
                    .collect(),
                remotes: String::from_utf8_lossy(&remotes)
                    .lines()
                    .map(str::to_owned)
                    .collect(),
                changes: status.changes,
            }))
        }
        GitRequest::SetUpstream { .. }
        | GitRequest::Fetch { .. }
        | GitRequest::RemoteInfo { .. }
        | GitRequest::Pull { .. }
        | GitRequest::Push { .. }
        | GitRequest::Publish { .. }
        | GitRequest::Sync { .. } => {
            remote::execute(folder, checked.as_ref().ok_or("请先刷新仓库")?, request).await
        }
        GitRequest::Stage { ref path }
        | GitRequest::Resolve { ref path }
        | GitRequest::Unstage { ref path }
        | GitRequest::Diff { ref path, .. } => {
            let staged = matches!(
                request,
                GitRequest::Unstage { .. } | GitRequest::Diff { staged: true, .. }
            );
            let change = checked
                .as_ref()
                .ok_or("未读取 Git 状态")?
                .changes
                .iter()
                .find(|change| {
                    if &change.path != path {
                        return false;
                    }
                    if change.conflicted {
                        return matches!(
                            request,
                            GitRequest::Resolve { .. } | GitRequest::Diff { staged: false, .. }
                        );
                    }
                    if matches!(request, GitRequest::Resolve { .. }) {
                        return false;
                    }
                    if staged {
                        change.index != '.'
                    } else {
                        change.worktree != '.'
                    }
                })
                .ok_or("该文件的 Git 状态已更新，请刷新后重试")?;
            match request {
                GitRequest::Stage { .. } | GitRequest::Resolve { .. } => {
                    if change.conflicted {
                        let check = git_output(folder, &["diff", "--check", "--", path]).await?;
                        if !check.status.success()
                            && (check.status.code() != Some(2)
                                || check.stdout.len() > 200_000
                                || String::from_utf8_lossy(&check.stdout)
                                    .contains("leftover conflict marker"))
                        {
                            return Err(format!(
                                "请检查文件中的冲突标记或空白错误：{}",
                                git_error(&check)
                            ));
                        }
                    }
                    let mut args = vec!["add", "--"];
                    args.extend(change_paths(change, change.worktree == 'R'));
                    run_git(folder, &args).await?;
                    Ok(GitResponse::Done)
                }
                GitRequest::Unstage { .. } => {
                    let mut args = vec!["reset", "-q", "--"];
                    args.extend(change_paths(change, change.index == 'R'));
                    run_git(folder, &args).await?;
                    Ok(GitResponse::Done)
                }
                GitRequest::Diff { staged, .. } => {
                    let mut args = vec!["diff", "--no-ext-diff", "--no-textconv", "--no-color"];
                    if change.untracked && !staged {
                        args.extend(["--no-index", "--", "/dev/null", change.path.as_str()]);
                        let output = git_output(folder, &args).await?;
                        if output.status.success() || output.status.code() == Some(1) {
                            return Ok(display_output(&output.stdout));
                        }
                        return Err(git_error(&output));
                    }
                    if staged {
                        args.push("--cached");
                    }
                    args.push("--");
                    args.extend(change_paths(
                        change,
                        if staged {
                            change.index == 'R'
                        } else {
                            change.worktree == 'R'
                        },
                    ));
                    Ok(display_output(&run_git(folder, &args).await?))
                }
                _ => unreachable!(),
            }
        }
        GitRequest::StageAll => {
            run_git(folder, &["add", "--all", "--", "."]).await?;
            Ok(GitResponse::Done)
        }
        GitRequest::UnstageAll => {
            run_git(folder, &["reset", "-q", "--", "."]).await?;
            Ok(GitResponse::Done)
        }
        GitRequest::Commit { message } => {
            if !checked
                .as_ref()
                .is_some_and(|s| s.merging || s.changes.iter().any(|item| item.index != '.'))
            {
                return Err("请先暂存要提交的改动".into());
            }
            let message = message.trim();
            if message.is_empty() {
                return Err("请输入提交说明".into());
            }
            run_git(folder, &["commit", "-m", message]).await?;
            Ok(GitResponse::Done)
        }
        GitRequest::AddRemote { name, url } => {
            let name = name.trim();
            let url = url.trim();
            if name.is_empty() || url.is_empty() {
                return Err("请输入远程仓库名称和地址".into());
            }
            run_git(folder, &["remote", "add", "--", name, url]).await?;
            Ok(GitResponse::Done)
        }
        GitRequest::Graph => {
            let output = run_git(
                folder,
                &[
                    "log",
                    "--graph",
                    "--no-color",
                    "--decorate=short",
                    "--max-count=100",
                    "--format=%x1f%h%x1f%as%x1f%an%x1f%D%x1f%s",
                    "HEAD",
                    "--branches",
                    "--remotes",
                    "--",
                ],
            )
            .await?;
            Ok(display_output(&output))
        }
        GitRequest::Show { hash } => {
            if !(4..=64).contains(&hash.len()) || !hash.bytes().all(|c| c.is_ascii_hexdigit()) {
                return Err("提交编号无效".into());
            }
            let object = format!("{hash}^{{commit}}");
            let bytes = run_git(
                folder,
                &[
                    "show",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-color",
                    "--format=fuller",
                    "--stat",
                    "--patch",
                    &object,
                    "--",
                ],
            )
            .await?;
            Ok(display_output(&bytes))
        }
        GitRequest::History => {
            let output = run_git(
                folder,
                &["log", "-n", "30", "--format=%h  %as  %s", "HEAD", "--"],
            )
            .await?;
            Ok(display_output(&output))
        }
        GitRequest::SwitchBranch { ref branch } | GitRequest::CreateBranch { ref branch } => {
            run_git(
                folder,
                &["check-ref-format", &format!("refs/heads/{branch}")],
            )
            .await?;
            if branch.starts_with('-') {
                return Err("分支名不能以连字符开头".into());
            }
            if matches!(request, GitRequest::CreateBranch { .. }) {
                run_git(folder, &["switch", "-c", branch]).await?;
            } else {
                run_git(folder, &["switch", "--no-guess", "--", branch]).await?;
            }
            Ok(GitResponse::Done)
        }
        GitRequest::Init => Err("该目录已是 Git 仓库".into()),
    }
}

#[cfg(test)]
mod tests;
