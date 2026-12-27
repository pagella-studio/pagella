use super::*;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    kind: &'static str,
    fetch_url: String,
    push_url: String,
    token: String,
    commits: String,
    branches: Vec<String>,
}

async fn text(folder: &Path, args: &[&str]) -> Result<String, String> {
    String::from_utf8(run_git(folder, args).await?)
        .map(|s| s.trim_end().to_owned())
        .map_err(|_| "无法读取 Git 远程配置".into())
}

pub(super) async fn tracking(
    folder: &Path,
    status: &Status,
) -> Result<(Option<String>, Option<String>), String> {
    let Some(branch) = &status.branch else {
        return Ok((None, None));
    };
    if !status.has_commits {
        return Ok((None, None));
    }
    let reference = format!("refs/heads/{branch}");
    let value = text(
        folder,
        &[
            "for-each-ref",
            "--format=%(upstream:remotename)%09%(upstream:remoteref)",
            &reference,
        ],
    )
    .await?;
    Ok(match value.split_once('\t') {
        Some((remote, name))
            if remote != "." && !remote.is_empty() && name.starts_with("refs/heads/") =>
        {
            (
                Some(remote.to_owned()),
                Some(name["refs/heads/".len()..].to_owned()),
            )
        }
        _ => (None, None),
    })
}

async fn remote_branches(folder: &Path, remote: &str) -> Result<Vec<String>, String> {
    let prefix = format!("refs/remotes/{remote}/");
    let refs = text(
        folder,
        &["for-each-ref", "--format=%(refname)%09%(symref)", &prefix],
    )
    .await?;
    Ok(refs
        .lines()
        .filter(|line| !line.trim_end().contains('\t'))
        .filter_map(|line| line.trim_end().strip_prefix(&prefix).map(str::to_owned))
        .collect())
}

fn display_url(url: &str) -> String {
    let base = url.split(['?', '#']).next().unwrap_or_default();
    if let Some((scheme, rest)) = base.split_once("://") {
        let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
        let host = authority.rsplit('@').next().unwrap_or_default();
        format!("{scheme}://{host}/{path}")
    } else {
        base.rsplit('@').next().unwrap_or_default().to_owned()
    }
}

async fn info(folder: &Path, status: &Status, remote: &str, preview: bool) -> Result<Info, String> {
    let get_fetch = ["remote", "get-url", "--all", "--", remote];
    let get_push = ["remote", "get-url", "--push", "--all", "--", remote];
    let (fetch, push) = tokio::try_join!(text(folder, &get_fetch), text(folder, &get_push))?;
    if [&fetch, &push]
        .iter()
        .any(|v| v.is_empty() || v.contains(['\r', '\n']))
    {
        return Err("该远程配置了多个地址，请在 Git 中确认目标后操作".into());
    }
    let mut hash = DefaultHasher::new();
    (remote, &fetch, &push).hash(&mut hash);
    let mut commits = String::new();
    if preview && status.has_commits {
        let mut args = vec!["log", "-10", "--no-color", "--format=%h  %s", "HEAD"];
        if status.upstream.is_some() && status.ahead + status.behind > 0 {
            args.push("^@{upstream}");
        } else if status.upstream.is_some() {
            // A missing upstream ref and an up-to-date one both report zero.
            args.push("--not");
            args.push("--remotes");
        }
        commits = text(folder, &args).await?;
    }
    let branches = if preview {
        remote_branches(folder, remote).await?
    } else {
        Vec::new()
    };
    Ok(Info {
        branches,
        kind: "remote",
        fetch_url: display_url(&fetch),
        push_url: display_url(&push),
        token: format!("{:016x}", hash.finish()),
        commits,
    })
}

// The transport can echo credentials embedded in a URL. Return a classified
// diagnostic instead of forwarding its raw output to the renderer.
async fn transport(folder: &Path, args: &[&str]) -> Result<(), String> {
    let result = git_output(folder, args).await?;
    if result.status.success() {
        return Ok(());
    }
    let error = String::from_utf8_lossy(&result.stderr).to_lowercase();
    let message = if error.contains("non-fast-forward") || error.contains("fetch first") {
        "远程已有新提交，推送被拒绝。请抓取并拉取后重试"
    } else if error.contains("couldn't find remote ref") {
        "远程分支不存在，请检查分支名或发布当前分支"
    } else if error.contains("authentication")
        || error.contains("permission denied")
        || error.contains("terminal prompts disabled")
        || error.contains("403")
    {
        "远程认证失败，请检查 Git 凭据管理器、SSH 密钥和仓库权限"
    } else if error.contains("rejected") || error.contains("protected branch") {
        "远程拒绝推送，请检查分支保护规则、推送权限或服务端钩子"
    } else if error.contains("host key verification") {
        "SSH 主机验证失败，请在终端核实服务器指纹"
    } else {
        "无法完成远程操作，请检查仓库地址、网络、权限及本地 Git 配置"
    };
    Err(message.into())
}

fn can_update(status: &Status) -> Result<(), String> {
    if status.merging || status.changes.iter().any(|c| c.conflicted) {
        return Err("请先解决冲突并完成合并".into());
    }
    if status.changes.iter().any(|c| !c.untracked) {
        return Err("请先提交或暂存到储藏区（stash）再拉取，避免混入本地修改".into());
    }
    Ok(())
}

async fn pull(
    folder: &Path,
    status: &Status,
    remote: &str,
    destination: &str,
    merge: bool,
    head: &str,
) -> Result<bool, String> {
    can_update(status)?;
    transport(
        folder,
        &[
            "fetch",
            "--no-recurse-submodules",
            "--no-tags",
            "--no-prune",
            "--",
            remote,
            destination,
        ],
    )
    .await?;
    let tip = text(folder, &["rev-parse", "--verify", "FETCH_HEAD^{commit}"]).await?;
    let upstream = text(folder, &["rev-parse", "--verify", "@{upstream}^{commit}"]).await?;
    if tip != upstream {
        return Err("抓取结果与当前跟踪分支不符，请核对上游设置".into());
    }
    let current = read_status(folder).await?;
    can_update(&current)?;
    if current.branch != status.branch || text(folder, &["rev-parse", "HEAD"]).await? != head {
        return Err("抓取期间当前分支或提交已变化，请刷新后重试".into());
    }
    if git_output(folder, &["merge-base", "--is-ancestor", &tip, head])
        .await?
        .status
        .success()
    {
        return Ok(false);
    }
    let fast = git_output(folder, &["merge-base", "--is-ancestor", head, &tip])
        .await?
        .status
        .success();
    if !fast && !merge {
        return Err(
            "分支已分叉，已停止更新。请使用「拉取并合并」检查合并结果，或在终端变基".into(),
        );
    }
    let mode = if fast { "--ff-only" } else { "--no-ff" };
    let result = git_output(
        folder,
        &[
            "merge",
            mode,
            "--no-edit",
            "--no-commit",
            "--no-autostash",
            "--no-overwrite-ignore",
            &tip,
        ],
    )
    .await?;
    if !result.status.success() {
        if read_status(folder)
            .await?
            .changes
            .iter()
            .any(|item| item.conflicted)
        {
            return Err("合并产生冲突，请在「合并冲突」中逐个解决，提交后再推送".into());
        }
        return Err("无法合并，请检查同名未跟踪文件、历史关系及当前 Git 操作状态".into());
    }
    Ok(true)
}

pub(super) async fn execute(
    folder: &Path,
    status: &Status,
    request: GitRequest,
) -> Result<GitResponse, String> {
    let remote = match &request {
        GitRequest::SetUpstream { remote, .. }
        | GitRequest::Fetch { remote }
        | GitRequest::RemoteInfo { remote }
        | GitRequest::Push { remote, .. }
        | GitRequest::Publish { remote, .. }
        | GitRequest::Pull { remote, .. }
        | GitRequest::Sync { remote, .. } => remote.as_str(),
        _ => unreachable!(),
    };
    if remote.is_empty()
        || remote.starts_with('-')
        || !text(folder, &["remote"])
            .await?
            .lines()
            .any(|name| name == remote)
    {
        return Err("远程仓库已变化，请刷新后重新选择".into());
    }
    if matches!(request, GitRequest::Fetch { .. }) {
        transport(
            folder,
            &[
                "fetch",
                "--no-recurse-submodules",
                "--no-prune",
                "--",
                remote,
            ],
        )
        .await?;
        return Ok(GitResponse::Text(format!("已抓取 {remote}")));
    }
    let details = info(
        folder,
        status,
        remote,
        matches!(request, GitRequest::RemoteInfo { .. }),
    )
    .await?;
    let (target, token) = match &request {
        GitRequest::RemoteInfo { .. } => return Ok(GitResponse::Remote(details)),
        GitRequest::SetUpstream { target, token, .. }
        | GitRequest::Push { target, token, .. }
        | GitRequest::Publish { target, token, .. }
        | GitRequest::Pull { target, token, .. }
        | GitRequest::Sync { target, token, .. } => (target, token),
        _ => unreachable!(),
    };
    if &details.token != token {
        return Err("远程地址已更改，请重新确认目标".into());
    }
    let branch = status
        .branch
        .as_deref()
        .filter(|_| status.has_commits)
        .ok_or("请切换到已有提交的本地分支")?;
    if status.merging || status.changes.iter().any(|c| c.conflicted) {
        return Err("请先完成当前合并并解决冲突".into());
    }
    if matches!(request, GitRequest::SetUpstream { .. }) {
        if !remote_branches(folder, remote).await?.contains(target) {
            return Err("找不到该远程分支，请先抓取".into());
        }
        let arg = format!("--set-upstream-to=refs/remotes/{remote}/{target}");
        run_git(folder, &["branch", &arg, "--", branch]).await?;
        return Ok(GitResponse::Text(format!(
            "{branch} 已跟踪 {remote}/{target}"
        )));
    }
    let publish = matches!(request, GitRequest::Publish { .. });
    if publish {
        if target != branch || status.upstream.is_some() {
            return Err("发布要求本地分支尚未配置上游且同名".into());
        }
    } else if tracking(folder, status).await? != (Some(remote.to_owned()), Some(target.clone())) {
        return Err("上游配置已变化，请刷新后重试".into());
    }
    let destination = format!("refs/heads/{target}");
    let head = text(folder, &["rev-parse", "--verify", "HEAD"]).await?;
    let sync = matches!(request, GitRequest::Sync { .. });
    let pull_only = matches!(request, GitRequest::Pull { .. });
    if !pull_only {
        let mirror = git_output(
            folder,
            &[
                "config",
                "--bool",
                "--get",
                &format!("remote.{remote}.mirror"),
            ],
        )
        .await?;
        if mirror.status.code() != Some(1)
            && (!mirror.status.success() || mirror.stdout != b"false\n")
        {
            return Err("镜像仓库可能推送全部引用，已停止操作".into());
        }
    }
    if sync || pull_only {
        let merge = matches!(request, GitRequest::Pull { merge: true, .. });
        let changed = pull(folder, status, remote, &destination, merge, &head).await?;
        if pull_only || changed {
            let message = if !changed {
                "当前分支已是最新"
            } else if read_status(folder).await?.merging {
                "已合并，请核对暂存改动并提交"
            } else if sync {
                "同步完成，已快进到远程版本"
            } else {
                "拉取完成，已快进"
            };
            return Ok(GitResponse::Text(message.into()));
        }
        if info(folder, status, remote, false).await?.token != *token
            || read_status(folder).await?.branch != status.branch
        {
            return Err("拉取后远程配置或分支发生变化，已取消推送".into());
        }
    }
    if text(folder, &["rev-parse", "HEAD"]).await? != head {
        return Err("当前提交已变化，请重新确认推送内容".into());
    }
    let source = if publish {
        format!("refs/heads/{branch}")
    } else {
        head
    };
    let spec = format!("{source}:{destination}");
    let mut args = vec!["push", "--no-follow-tags", "--recurse-submodules=no"];
    if publish {
        args.push("--set-upstream")
    }
    args.extend(["--", remote, &spec]);
    transport(folder, &args).await.map_err(|message| {
        if sync {
            format!("拉取已完成，推送失败。{message}")
        } else {
            message
        }
    })?;
    let verb = if publish {
        "已发布并跟踪"
    } else if sync {
        "已同步到"
    } else {
        "已推送到"
    };
    Ok(GitResponse::Text(format!("{verb} {remote}/{target}")))
}
