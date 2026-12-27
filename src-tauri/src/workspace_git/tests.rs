use super::*;
use serde_json::{json, Value};
use std::fs;

struct Repo(tempfile::TempDir);

impl Repo {
    async fn new() -> Self {
        let repo = Self(tempfile::tempdir().unwrap());
        assert_eq!(
            repo.ok(json!({"operation":"status"})).await["kind"],
            "notRepository"
        );
        repo.ok(json!({"operation":"init"})).await;
        repo.git(&["symbolic-ref", "HEAD", "refs/heads/main"]).await;
        for (key, value) in [
            ("user.name", "QA"),
            ("user.email", "qa@example.invalid"),
            ("commit.gpgsign", "false"),
            ("core.autocrlf", "false"),
            ("core.hooksPath", "disabled-hooks"),
        ] {
            repo.git(&["config", "--local", key, value]).await;
        }
        repo
    }

    fn write(&self, path: &str, content: &str) {
        fs::write(self.0.path().join(path), content).unwrap();
    }

    async fn git(&self, args: &[&str]) -> String {
        String::from_utf8(run_git(self.0.path(), args).await.unwrap()).unwrap()
    }

    async fn request(&self, request: Value) -> Result<Value, String> {
        let action = serde_json::from_value(request).unwrap();
        let result = workspace_git(self.0.path().display().to_string(), action).await?;
        Ok(serde_json::to_value(result).unwrap())
    }

    async fn ok(&self, request: Value) -> Value {
        self.request(request).await.unwrap()
    }

    async fn status(&self) -> Value {
        self.ok(json!({"operation":"status"})).await
    }

    async fn commit(&self, message: &str) {
        self.ok(json!({"operation":"stageAll"})).await;
        self.ok(json!({"operation":"commit","message":message}))
            .await;
    }
}

// Run real repository scenarios serially, just like the desktop writer.
#[tokio::test]
async fn repository_workflows() {
    staging_and_rename().await;
    branches_and_conflicts().await;
    linked_worktree_and_remotes().await;
    failed_writes_and_binary_files().await;
    remote_workflows().await;
}

async fn staging_and_rename() {
    let r = Repo::new().await;
    let name = "-[章节] 1.md";
    r.write(name, "first\n");
    r.write("other.md", "other\n");
    assert!(r
        .ok(json!({"operation":"diff","path":name,"staged":false}))
        .await
        .as_str()
        .unwrap()
        .contains("+first"));
    r.ok(json!({"operation":"stage","path":name})).await;
    r.ok(json!({"operation":"unstage","path":name})).await;
    assert!(r.git(&["ls-files"]).await.is_empty());
    r.ok(json!({"operation":"stageAll"})).await;
    r.ok(json!({"operation":"unstageAll"})).await;
    assert!(r.git(&["ls-files"]).await.is_empty());
    r.commit("初始").await;
    r.write(name, "staged\n");
    r.ok(json!({"operation":"stage","path":name})).await;
    r.write(name, "later\n");
    for (staged, expected) in [(true, "+staged"), (false, "+later")] {
        let diff = r
            .ok(json!({"operation":"diff","path":name,"staged":staged}))
            .await;
        assert!(diff.as_str().unwrap().contains(expected));
    }
    let old = r.status().await;
    r.git(&["add", "--", name]).await;
    assert!(r
        .request(json!({"operation":"commit","message":"wrong","revision":old["revision"]}))
        .await
        .is_err());
    r.ok(json!({"operation":"commit","message":"latest"})).await;
    assert!(r
        .request(json!({"operation":"commit","message":"empty"}))
        .await
        .is_err());
    r.git(&["mv", "--", name, "new.md"]).await;
    assert_eq!(r.status().await["changes"][0]["originalPath"], name);
    r.ok(json!({"operation":"unstage","path":"new.md"})).await;
    assert!(r.git(&["diff", "--cached", "--name-only"]).await.is_empty());
    r.git(&["rm", "--cached", "--", "other.md"]).await;
    assert!(r
        .ok(json!({"operation":"diff","path":"other.md","staged":false}))
        .await
        .as_str()
        .unwrap()
        .contains("+other"));
    r.write("large.md", &"中文字\n".repeat(50000));
    assert!(r
        .ok(json!({"operation":"diff","path":"large.md","staged":false}))
        .await
        .as_str()
        .unwrap()
        .ends_with("已省略后续内容。"));
}

async fn branches_and_conflicts() {
    let r = Repo::new().await;
    r.write("a.md", "base\n");
    r.commit("base").await;
    r.ok(json!({"operation":"createBranch","branch":"feature"}))
        .await;
    r.write("a.md", "feature\n");
    r.commit("feature").await;
    r.ok(json!({"operation":"switchBranch","branch":"main"}))
        .await;
    r.write("a.md", "main\n");
    r.commit("main").await;
    assert!(!git_output(r.0.path(), &["merge", "feature"])
        .await
        .unwrap()
        .status
        .success());
    assert_eq!(r.status().await["changes"][0]["conflicted"], true);
    for action in ["stageAll", "unstageAll", "commit", "stage", "resolve"] {
        assert!(
            r.request(json!({"operation":action,"path":"a.md","message":"bad"}))
                .await
                .is_err(),
            "{action}"
        );
    }
    assert!(!r.git(&["ls-files", "-u"]).await.is_empty());
    assert_eq!(r.status().await["merging"], true);
    // Resolving with the current branch's contents leaves no staged diff.
    r.write("a.md", "main\n");
    r.ok(json!({"operation":"resolve","path":"a.md"})).await;
    assert_eq!(r.status().await["changes"], json!([]));
    r.ok(json!({"operation":"commit","message":"merge"})).await;
    let hash = r.git(&["rev-parse", "--short", "HEAD"]).await;
    assert!(r
        .ok(json!({"operation":"graph"}))
        .await
        .as_str()
        .unwrap()
        .contains("feature"));
    assert!(r
        .ok(json!({"operation":"show","hash":hash.trim()}))
        .await
        .as_str()
        .unwrap()
        .contains("merge"));
    assert!(r
        .ok(json!({"operation":"history"}))
        .await
        .as_str()
        .unwrap()
        .contains("base"));
    r.git(&["switch", "--detach"]).await;
    assert!(r.status().await["branch"].is_null());
}

async fn linked_worktree_and_remotes() {
    let r = Repo::new().await;
    r.write("a.md", "test");
    r.commit("base").await;
    r.ok(json!({"operation":"addRemote","name":"origin","url":"../local.git"}))
        .await;
    assert!(r
        .request(json!({"operation":"addRemote","name":"origin","url":"other"}))
        .await
        .is_err());
    assert_eq!(r.status().await["remotes"], json!(["origin"]));
    r.git(&["update-ref", "refs/remotes/origin/main", "HEAD"])
        .await;
    r.git(&["branch", "--set-upstream-to=origin/main", "main"])
        .await;
    r.write("a.md", "later");
    r.commit("ahead").await;
    assert_eq!(r.status().await["ahead"], 1);
    let linked = r.0.path().join("linked");
    r.git(&["worktree", "add", "-b", "linked", linked.to_str().unwrap()])
        .await;
    let status = workspace_git(
        linked.display().to_string(),
        serde_json::from_value(json!({"operation":"status"})).unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(serde_json::to_value(status).unwrap()["branch"], "linked");
    let nested = r.0.path().join("child");
    fs::create_dir(&nested).unwrap();
    assert!(workspace_git(
        nested.display().to_string(),
        serde_json::from_value(json!({"operation":"stageAll"})).unwrap()
    )
    .await
    .is_err());
}

async fn failed_writes_and_binary_files() {
    let r = Repo::new().await;
    r.write(".gitignore", "*.tmp\n");
    r.write("private.tmp", "excluded");
    r.write("doc.md", "base\n");
    r.commit("base").await;
    assert!(!r.git(&["ls-files"]).await.contains("private.tmp"));
    r.git(&["branch", "original"]).await;
    r.write("doc.md", "second\n");
    r.commit("second").await;
    r.write("doc.md", "uncommitted\n");
    assert!(r
        .request(json!({"operation":"switchBranch","branch":"original"}))
        .await
        .is_err());
    assert_eq!(
        fs::read_to_string(r.0.path().join("doc.md")).unwrap(),
        "uncommitted\n"
    );
    assert_eq!(r.status().await["branch"], "main");
    let lock = r.0.path().join(".git/index.lock");
    fs::write(&lock, b"other process").unwrap();
    let failure = r
        .request(json!({"operation":"stage","path":"doc.md"}))
        .await
        .unwrap_err();
    assert!(failure.contains("index.lock"), "{failure}");
    assert_eq!(fs::read(&lock).unwrap(), b"other process");
    fs::remove_file(lock).unwrap();
    assert!(r.git(&["diff", "--cached", "--name-only"]).await.is_empty());
    fs::write(r.0.path().join("binary.bin"), [0, 1, 2, 0, 3]).unwrap();
    let diff = r
        .ok(json!({"operation":"diff","path":"binary.bin","staged":false}))
        .await;
    assert!(diff.as_str().unwrap().contains("Binary files"));
    let old = r.status().await;
    r.write("late.md", "late arrival");
    assert!(r
        .request(json!({"operation":"stageAll","revision":old["revision"]}))
        .await
        .is_err());
    assert!(r.git(&["diff", "--cached", "--name-only"]).await.is_empty());
    let _writer = WRITER.lock().await;
    assert!(r
        .request(json!({"operation":"stageAll"}))
        .await
        .unwrap_err()
        .contains("正在执行"));
    assert_eq!(r.status().await["changes"].as_array().unwrap().len(), 3);
}

impl Repo {
    async fn plan(&self, action: &str) -> Value {
        let s = self.status().await;
        let info = self
            .ok(json!({"operation":"remoteInfo","remote":"origin","revision":s["revision"]}))
            .await;
        json!({"operation":action,"revision":s["revision"],"remote":"origin","target":"main","token":info["token"],"merge":false})
    }
    async fn transfer(&self, action: &str) -> Value {
        self.ok(self.plan(action).await).await
    }
}

async fn remote_workflows() {
    let bare = tempfile::tempdir().unwrap();
    let url = bare.path().to_str().unwrap();
    let a = Repo::new().await;
    let b = Repo::new().await;
    a.git(&["init", "--bare", "-b", "main", url]).await;
    for repo in [&a, &b] {
        repo.ok(json!({"operation":"addRemote","name":"origin","url":url}))
            .await;
    }
    a.write("doc.md", "first\n");
    a.commit("first").await;
    a.transfer("publish").await;
    assert_eq!(a.status().await["upstream"], "origin/main");
    b.ok(json!({"operation":"fetch","remote":"origin"})).await;
    b.git(&["switch", "-c", "writing", "--no-track", "origin/main"])
        .await;
    b.transfer("setUpstream").await;
    assert_eq!(b.status().await["upstreamBranch"], "main");
    b.write("doc.md", "second\n");
    b.commit("second").await;
    b.transfer("push").await;
    a.ok(json!({"operation":"fetch","remote":"origin"})).await;
    assert_eq!(a.status().await["behind"], 1);
    assert_eq!(
        fs::read_to_string(a.0.path().join("doc.md")).unwrap(),
        "first\n"
    );
    a.write("doc.md", "dirty\n");
    assert!(a.request(a.plan("pull").await).await.is_err());
    assert_eq!(
        fs::read_to_string(a.0.path().join("doc.md")).unwrap(),
        "dirty\n"
    );
    a.write("doc.md", "first\n");
    a.transfer("pull").await;
    assert_eq!(
        fs::read_to_string(a.0.path().join("doc.md")).unwrap(),
        "second\n"
    );
    a.write("third.md", "third\n");
    a.commit("third").await;
    a.transfer("sync").await;
    b.transfer("sync").await;
    assert_eq!(
        a.git(&["rev-parse", "HEAD"]).await,
        b.git(&["rev-parse", "HEAD"]).await
    );
    a.write("doc.md", "local\n");
    a.commit("local").await;
    b.write("doc.md", "other\n");
    b.commit("other").await;
    b.transfer("push").await;
    assert!(a
        .request(a.plan("push").await)
        .await
        .unwrap_err()
        .contains("拒绝"));
    let head = a.git(&["rev-parse", "HEAD"]).await;
    assert!(a
        .request(a.plan("sync").await)
        .await
        .unwrap_err()
        .contains("分叉"));
    assert_eq!(a.git(&["rev-parse", "HEAD"]).await, head);
    let mut merge = a.plan("pull").await;
    merge["merge"] = json!(true);
    assert!(a.request(merge).await.unwrap_err().contains("冲突"));
    assert_eq!(a.status().await["merging"], true);
    assert!(a.request(a.plan("push").await).await.is_err());
    a.write("doc.md", "resolved\n");
    a.ok(json!({"operation":"resolve","path":"doc.md"})).await;
    a.ok(json!({"operation":"commit","message":"merge"})).await;
    a.transfer("push").await;
    b.transfer("pull").await;
    assert_eq!(
        fs::read_to_string(b.0.path().join("doc.md")).unwrap(),
        "resolved\n"
    );
    // A clean divergence still needs an explicit merge and a reviewed commit.
    a.write("local-only.md", "a\n");
    a.commit("local only").await;
    b.write("peer-only.md", "b\n");
    b.commit("peer only").await;
    b.transfer("push").await;
    let mut merge = a.plan("pull").await;
    merge["merge"] = json!(true);
    a.ok(merge).await;
    assert_eq!(a.status().await["merging"], true);
    assert_eq!(
        a.git(&["log", "-1", "--format=%s"]).await.trim(),
        "local only"
    );
    a.ok(json!({"operation":"commit","message":"reviewed merge"}))
        .await;
    a.transfer("sync").await;
    b.transfer("pull").await;
    assert_eq!(
        b.git(&["log", "-1", "--format=%s"]).await.trim(),
        "reviewed merge"
    );

    // The pre-receive hook rejects the push after a successful fetch.
    let hooks = bare.path().join("hooks");
    fs::create_dir_all(&hooks).unwrap();
    let hook = hooks.join("pre-receive");
    fs::write(&hook, "#!/bin/sh\necho QA-denied >&2\nexit 1\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    }
    a.git(&[
        "--git-dir",
        url,
        "config",
        "core.hooksPath",
        hooks.to_str().unwrap(),
    ])
    .await;
    a.write("new.md", "not accepted\n");
    a.commit("pending push").await;
    let failure = a.request(a.plan("sync").await).await.unwrap_err();
    assert!(failure.contains("拉取已完成，推送失败"), "{failure}");
    assert_eq!(a.status().await["ahead"], 1);
    assert_eq!(
        a.git(&["--git-dir", url, "log", "-1", "--format=%s"])
            .await
            .trim(),
        "reviewed merge"
    );
    assert_eq!(
        a.git(&["log", "-1", "--format=%s"]).await.trim(),
        "pending push"
    );
    fs::remove_file(hook).unwrap();
    a.transfer("push").await;
    let mut wrong = a.plan("push").await;
    wrong["target"] = json!("wrong");
    assert!(a.request(wrong).await.is_err());
    a.git(&["config", "remote.origin.mirror", "true"]).await;
    assert!(a
        .request(a.plan("push").await)
        .await
        .unwrap_err()
        .contains("镜像"));
    a.git(&["config", "--unset", "remote.origin.mirror"]).await;
    let stale = a.plan("sync").await;
    a.write("extra.md", "another\n");
    assert!(a.request(stale).await.unwrap_err().contains("变化"));
    let outdated = a.plan("push").await;
    a.git(&["remote", "set-url", "origin", "../missing-qa-remote.git"])
        .await;
    assert!(a.request(outdated).await.unwrap_err().contains("地址"));
    assert!(a
        .request(json!({"operation":"fetch","remote":"origin"}))
        .await
        .is_err());
    assert!(a
        .request(json!({"operation":"fetch","remote":"--all"}))
        .await
        .is_err());
    a.git(&[
        "remote",
        "set-url",
        "origin",
        "https://user:secret@example.invalid/a.git?access=secret",
    ])
    .await;
    let info = a
        .ok(json!({"operation":"remoteInfo","remote":"origin"}))
        .await;
    assert!(!info.to_string().contains("secret"));
}
