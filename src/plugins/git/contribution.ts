import { formatBackendError, subscribeLocale, t, type MessageKey } from "../../i18n";
import type { CorePluginApi } from "../pluginManager";
import type { GitRequest, GitResponse } from "../gitTypes";
import "./git.css";

type GitStatus = Extract<GitResponse, { kind: "notRepository" } | { kind: "repository" }>;
type GitRepoStatus = Extract<GitResponse, { kind: "repository" }>;
type GitChange = GitRepoStatus["changes"][number];
type GitRemoteInfo = Extract<GitResponse, { kind: "remote" }>;

export const GIT_PLUGIN_ID = "core.git";

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(
  label: string,
  run: ((event: MouseEvent) => void) | null,
  { disabled = false, title = label, className = "" } = {}
): HTMLButtonElement {
  const node = element("button", `mdt-git-button ${className}`, label);
  node.type = "button";
  node.disabled = disabled;
  node.title = title;
  if (title !== label) node.setAttribute("aria-label", title);
  if (run) node.addEventListener("click", run);
  return node;
}

function filename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) || path;
}

function pathKey(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function errorText(error: unknown): string {
  return formatBackendError(error);
}

const STATUS_LABEL_KEYS: Record<string, MessageKey> = {
  A: "git.status.A",
  D: "git.status.D",
  M: "git.status.M",
  R: "git.status.R",
  C: "git.status.C",
  T: "git.status.T",
  U: "git.status.U",
  "?": "git.status.untracked",
};

function getStatusLabel(code: string): string {
  const key = STATUS_LABEL_KEYS[code];
  return key ? t(key) : code;
}

const REMOTE_OP_LABEL_KEYS: Record<string, MessageKey> = {
  fetch: "git.op.fetch",
  pull: "git.op.pull",
  push: "git.op.push",
  sync: "git.op.sync",
  publish: "git.op.publish",
  setUpstream: "git.op.setUpstream",
};

function getRemoteOpLabel(op: string): string {
  const key = REMOTE_OP_LABEL_KEYS[op];
  return key ? t(key) : t("git.op.generic");
}

function renderDiff(host: HTMLElement, text: string, path: string): void {
  const location = element("p", "mdt-git-location", path);
  const diff = element("pre", "mdt-git-diff");
  const code = element("code");
  let inHunk = false;
  const lines = formatBackendError(text || "").replace(/\n$/, "").split("\n");
  for (const line of lines) {
    if (line.startsWith("diff --git ")) inHunk = false;
    if (!inHunk && /^(index |--- |\+\+\+ )/.test(line)) continue;
    let kind = "meta";
    if (line.startsWith("@@")) {
      inHunk = true;
      kind = "hunk";
    } else if (inHunk) {
      kind = line.startsWith("+") ? "add" : line.startsWith("-") ? "delete" : "context";
    }
    code.append(element("span", `mdt-git-line mdt-git-line-${kind}`, line || " "));
  }
  diff.append(code);
  host.replaceChildren(location, text ? diff : element("p", "mdt-git-note", t("git.noDiff")));
}

function graphLanes(lanes: string, previous?: string, next?: string): HTMLSpanElement {
  const paths = element("span", "mdt-git-graph-paths");
  paths.setAttribute("aria-hidden", "true");
  if (/[^ *|/\\]/.test(lanes)) {
    paths.textContent = lanes;
    return paths;
  }
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", String(Math.max(14, lanes.length * 7)));
  svg.setAttribute("height", "24");
  const lines: string[] = [];
  for (let i = 0; i < lanes.length; i++) {
    const x = i * 7 + 7;
    switch (lanes[i]) {
      case "|": lines.push("M" + x + " 0v24"); break;
      case "/": lines.push("M" + (x + 7) + " 0l-14 24"); break;
      case "\\": lines.push("M" + (x - 7) + " 0l14 24"); break;
      case "*": {
        if (previous && (/[|*]/.test(previous[i] ?? "") || previous[i - 1] === "\\" || previous[i + 1] === "/")) {
          lines.push("M" + x + " 0v12");
        }
        if (next && (/[|*]/.test(next[i] ?? "") || next[i - 1] === "/" || next[i + 1] === "\\")) {
          lines.push("M" + x + " 12v12");
        }
        const dot = document.createElementNS(svg.namespaceURI, "circle");
        dot.setAttribute("cx", String(x));
        dot.setAttribute("cy", "12");
        dot.setAttribute("r", "3.5");
        dot.setAttribute("fill", "currentColor");
        svg.append(dot);
        break;
      }
    }
  }
  const edge = document.createElementNS(svg.namespaceURI, "path");
  edge.setAttribute("d", lines.join(" "));
  edge.setAttribute("stroke", "currentColor");
  edge.setAttribute("stroke-width", "1.5");
  svg.prepend(edge);
  paths.append(svg);
  return paths;
}

function renderGraph(host: HTMLElement, text: string, openCommit: (hash: string) => void): void {
  const list = element("div", "mdt-git-graph-list");
  const rows = text.trimEnd().split("\n").map((line) => line.split("\x1f"));
  for (const [index, fields] of rows.entries()) {
    const [lanes, hash, date, author, refs, ...subject] = fields;
    const row = hash
      ? button("", () => openCommit(hash), { className: "mdt-git-graph-row", title: t("git.viewCommit", { hash }) })
      : element("div", "mdt-git-graph-row");
    const paths = graphLanes(lanes, rows[index - 1]?.[0], rows[index + 1]?.[0]);
    row.append(paths);
    if (hash) {
      const message = subject.join("\x1f");
      const label = element("span", "mdt-git-graph-subject", message);
      label.title = [message, hash, date, author, refs].filter(Boolean).join("\n");
      row.title = label.title;
      row.setAttribute("aria-label", t("git.viewCommit", { hash: label.title }));
      row.append(label);
      if (refs) {
        const badge = element("span", "mdt-git-graph-ref", refs);
        badge.title = refs;
        row.append(badge);
      }
    } else if (lanes.startsWith("…")) {
      paths.removeAttribute("aria-hidden");
    }
    list.append(row);
  }
  host.replaceChildren(list);
}

interface ActivePanelControls {
  refresh: (repaint?: boolean) => Promise<void>;
  scheduleRefresh: () => void;
  operationFinished: (target: string) => void;
}

type RemoteOp = "fetch" | "pull" | "push" | "sync" | "publish" | "setUpstream";

export function activateGit(api: CorePluginApi): void {
  let changesShare = 55;
  const commitDrafts = new Map<string, string>();
  const pending = new Map<string, string>();
  const errors = new Map<string, string>();
  let selectedFolder = "";
  let lastStatus: { folder: string; value: GitStatus } | undefined;
  let activePanel: ActivePanelControls | undefined;

  api.on("workspace:change", () => { void activePanel?.refresh(); });
  api.on("workspace:refresh", () => activePanel?.scheduleRefresh());
  api.on("doc:save", () => activePanel?.scheduleRefresh());

  api.registerSidebarTab({
    id: "source-control",
    label: "Git",
    placement: "rail",
    icon: "git-branch",
    render(container) {
      const panel = element("div", "mdt-git-panel");
      container.append(panel);
      let folder = "";
      let status: GitStatus | null = null;
      let loadError = "";
      let graphText = "";
      let graphError = "";
      let readGeneration = 0;
      let timer: number | undefined;
      let disposed = false;
      const foldedGroups = new Set<string>();
      const limits = new Map<string, number>();
      let checking = false;
      let refreshQueued = false;
      let forceRepaint = false;
      let previousScroll = 0;

      function scheduleRefresh() {
        if (disposed) return;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => { void refresh(); }, 180);
      }

      async function refresh(repaint = false) {
        if (disposed) return;
        forceRepaint ||= repaint;
        if (checking && selectedFolder === folder && api.workspace.getFolders().includes(folder)) {
          refreshQueued = true;
          return;
        }
        checking = true;
        const force = forceRepaint;
        forceRepaint = false;
        const generation = ++readGeneration;
        try {
          await readPanel(force, generation);
        } finally {
          if (generation === readGeneration) {
            checking = false;
            if (refreshQueued) {
              refreshQueued = false;
              void refresh();
            }
          }
        }
      }

      async function readPanel(repaint: boolean, generation: number) {
        const folders = api.workspace.getFolders();
        const target = folders.includes(selectedFolder) ? selectedFolder : folders[0] || "";
        const firstRender = !panel.hasChildNodes();
        const folderChanged = target !== folder;
        if (folderChanged) {
          folder = target;
          limits.clear();
          previousScroll = 0;
          foldedGroups.clear();
          status = lastStatus?.folder === target ? lastStatus.value : null;
          loadError = "";
          graphText = "";
          graphError = "";
        }
        if (firstRender || folderChanged) paint();
        selectedFolder = target;
        if (!target || pending.has(target)) return;
        let next: GitStatus | null = null;
        let error = "";
        try {
          next = (await api.git.run(target, { operation: "status" })) as GitStatus;
        } catch (reason) {
          error = errorText(reason);
        }
        if (disposed || generation !== readGeneration || pending.has(target)) return;
        if (next) lastStatus = { folder: target, value: next };
        if (!panel.hasChildNodes() || repaint || error !== loadError || JSON.stringify(next) !== JSON.stringify(status)) {
          status = next;
          loadError = error;
          paint();
        }
        if (next?.kind === "repository" && next.hasCommits) {
          let text = "";
          let failure = "";
          try {
            text = (await api.git.run(target, { operation: "graph" })) as string;
          } catch (reason) {
            failure = errorText(reason);
          }
          if (disposed || generation !== readGeneration || pending.has(target)) return;
          if (text !== graphText || failure !== graphError) {
            graphText = text;
            graphError = failure;
            updateGraph(panel.querySelector<HTMLElement>(".mdt-git-graph-content"));
          }
        } else {
          graphText = "";
          graphError = "";
        }
      }

      async function mutate(
        request: GitRequest,
        after?: (target: string) => void | Promise<void>,
        onError?: (message: string) => void
      ) {
        const target = folder;
        if (disposed || !target || pending.has(target)) return;
        if (request.operation === "stageAll" || request.operation === "stage" || request.operation === "resolve") {
          const prefix = pathKey(target) + "/";
          const reqPath = "path" in request ? request.path : undefined;
          const dirty = api.workspace.getOpenTabs().some((tab) =>
            tab.path && !tab.isVirtual && (tab.dirty || tab.loading) &&
            (reqPath ? pathKey(tab.path) === prefix + pathKey(reqPath) : pathKey(tab.path).startsWith(prefix)));
          if (dirty) {
            api.notify(t("git.saveBeforeStage"));
            return;
          }
        }
        pending.set(target, request.operation);
        errors.delete(target);
        paint();
        try {
          const currentRevision = status?.kind === "repository" ? status.revision : undefined;
          const payload = { revision: currentRevision, ...request } as GitRequest;
          const result = await api.git.run(target, payload);
          if (REMOTE_OP_LABEL_KEYS[request.operation] && typeof result === "string") api.notify(formatBackendError(result));
          if (lastStatus?.folder === target) lastStatus = undefined;
          if (request.operation === "commit") api.notify(t("git.committed"));
          try {
            await after?.(target);
          } catch (reason) {
            api.notify(t("git.refreshFailedAfterOp", { error: errorText(reason) }));
          }
        } catch (error) {
          const message = errorText(error);
          if (onError) onError(message);
          else errors.set(target, message);
        } finally {
          if (request.operation === "pull" || request.operation === "sync") {
            try { await api.git.refreshWorkspace(); }
            catch (error) { api.notify(t("git.refreshFailed", { error: errorText(error) })); }
          }
          pending.delete(target);
          activePanel?.operationFinished(target);
        }
      }

      function showOutput(
        title: string,
        request: GitRequest,
        renderOutput: (host: HTMLElement, text: string) => void,
        width?: "wide"
      ) {
        const target = folder;
        api.ui.openModal({
          title,
          width,
          render(host) {
            host.replaceChildren(element("p", "mdt-git-note", t("git.loading")));
            let closed = false;
            api.git.run(target, request).then(
              (text) => { if (!closed) renderOutput(host, String(text ?? "")); },
              (error) => {
                if (!closed) host.replaceChildren(element("p", "mdt-git-error", errorText(error)));
              }
            );
            return () => { closed = true; };
          },
        });
      }

      function canChangeBranch(action = t("git.actionSwitchBranch")): boolean {
        const prefix = `${pathKey(folder)}/`;
        const hasUnsaved = api.workspace.getOpenTabs().some(
          (tab) => (tab.dirty || tab.loading) && !tab.isVirtual && tab.path && pathKey(tab.path).startsWith(prefix)
        );
        if (hasUnsaved) {
          api.notify(t("git.saveBeforeBranch", { action }));
        }
        return !hasUnsaved;
      }

      function createBranch() {
        const source = folder;
        api.ui.openModal({
          title: t("git.newBranchTitle"),
          render(host, close) {
            const form = element("form", "mdt-git-branch-form");
            const input = element("input", "mdt-git-field");
            input.placeholder = t("git.branchNamePlaceholder");
            input.setAttribute("aria-label", t("git.branchNamePlaceholder"));
            input.required = true;
            const submit = button(t("git.createAndSwitch"), null, { className: "mdt-git-primary" });
            submit.type = "submit";
            form.append(input, submit);
            form.addEventListener("submit", (event) => {
              event.preventDefault();
              const branch = input.value.trim();
              if (!branch || disposed || folder !== source || !canChangeBranch()) return;
              close();
              void mutate({ operation: "createBranch", branch }, () => api.git.refreshWorkspace());
            });
            host.append(form);
            input.focus();
          },
        });
      }

      function fileGroup(
        title: string,
        changes: GitChange[],
        staged: boolean,
        busy: boolean,
        conflicts = false
      ): HTMLElement {
        const repoStatus = status?.kind === "repository" ? status : null;
        const key = conflicts ? "conflicts" : staged ? "staged" : "unstaged";
        const group = element("section", "mdt-git-group");
        const head = element("div", "mdt-git-group-header");
        const files = element("ul", "mdt-git-files");
        files.id = "mdt-git-" + key;
        files.hidden = foldedGroups.has(key);
        const disclosure = button("", () => {
          files.hidden = !files.hidden;
          if (files.hidden) foldedGroups.add(key);
          else foldedGroups.delete(key);
          disclosure.setAttribute("aria-expanded", String(!files.hidden));
        }, { title, className: "mdt-git-group-toggle" });
        disclosure.setAttribute("aria-label", t("git.groupAria", { title, count: changes.length }));
        disclosure.setAttribute("aria-controls", files.id);
        disclosure.setAttribute("aria-expanded", String(!files.hidden));
        disclosure.append(
          element("span", "mdt-git-chevron"),
          element("span", "", title),
          element("span", "mdt-git-count", String(changes.length))
        );
        const action = conflicts ? t("git.actionResolveStage") : staged ? t("git.actionUnstage") : t("git.actionStage");
        const symbol = conflicts ? "✓" : staged ? "−" : "+";
        const limit = limits.get(key) || 250;
        const all = button(symbol, async () => {
          if (changes.length > limit) {
            const operation = staged ? t("git.actionUnstage") : t("git.actionStage");
            if (!window.confirm(t("git.confirmBulkStage", { limit, action: operation, total: changes.length }))) return;
          }
          if (head.isConnected) void mutate({ operation: staged ? "unstageAll" : "stageAll" });
        }, {
          disabled: busy || Boolean(repoStatus?.changes.some((change) => change.conflicted)),
          title: staged ? t("git.unstageAll") : t("git.stageAll"),
          className: "mdt-git-icon mdt-git-stage-icon",
        });
        all.dataset.focus = `all:${staged}`;
        head.append(disclosure);
        if (!conflicts) head.append(all);
        group.append(head, files);
        const names = new Map<string, number>();
        for (const { path } of changes) {
          const name = filename(path);
          names.set(name, (names.get(name) || 0) + 1);
        }
        for (const change of changes.slice(0, limit)) {
          const row = element("li", "mdt-git-file");
          const code = change.conflicted ? "U" : staged ? change.index : change.worktree;
          const badge = element("span", "mdt-git-code", code);
          badge.dataset.status = code;
          badge.title = getStatusLabel(code);
          badge.setAttribute("aria-hidden", "true");
          const path = change.originalPath ? `${change.originalPath} → ${change.path}` : change.path;
          const displayName = filename(change.path);
          const name = button("", () => showOutput(
            staged ? t("git.stagedDiff", { name: displayName }) : t("git.worktreeDiff", { name: displayName }),
            { operation: "diff", path: change.path, staged, revision: repoStatus?.revision },
            (host, text) => renderDiff(host, text, path),
            "wide"
          ), {
            disabled: busy,
            title: t("git.viewDiff", { path }),
            className: "mdt-git-filename",
          });
          name.setAttribute("aria-label", t("git.viewDiffAria", { path, status: badge.title }));
          if ((names.get(displayName) ?? 0) > 1) name.dataset.duplicate = "true";
          const filePath = element("span", "mdt-git-path");
          filePath.append(element("span", "mdt-git-basename", displayName));
          const separator = change.path.lastIndexOf("/");
          if (separator > 0) {
            filePath.append(element("span", "mdt-git-directory", change.path.slice(0, separator)));
          }
          name.append(filePath, badge);
          const toggle = button(
            symbol,
            async () => {
              const source = folder;
              if (conflicts && !window.confirm(t("git.confirmResolve", { path }))) return;
              if (source !== folder || !row.isConnected) return;
              await mutate({ operation: conflicts ? "resolve" : staged ? "unstage" : "stage", path: change.path });
            },
            { disabled: busy, title: `${action} · ${change.path}`, className: "mdt-git-icon mdt-git-stage-icon" }
          );
          toggle.dataset.focus = `stage:${staged}:${change.path}`;
          row.append(name, toggle);
          files.append(row);
        }
        if (limit < changes.length) {
          const more = button(t("git.showMore", { count: Math.min(250, changes.length - limit) }), () => {
            limits.set(key, limit + 250);
            paint();
            const listBtns = panel.querySelectorAll<HTMLElement>("#" + files.id + " .mdt-git-filename");
            listBtns[limit]?.focus({ preventScroll: true });
          }, { className: "mdt-git-load-more" });
          const item = element("li");
          item.append(more);
          files.append(item);
        }
        return group;
      }

      function repositoryPicker(folders: string[]): HTMLElement {
        const picker = element("div", "mdt-git-select mdt-git-root");
        const roots = element("button", "mdt-git-select-trigger");
        roots.type = "button";
        roots.setAttribute("aria-label", t("git.repoDirAria"));
        roots.setAttribute("aria-haspopup", "listbox");
        const value = element("span", "mdt-git-select-value", filename(folder));
        roots.append(value);
        roots.title = folder;
        roots.addEventListener("click", () => {
          api.ui.openSelectMenu({
            anchor: roots,
            options: folders.map((path) => ({ value: path, label: filename(path), hint: path })),
            value: folder,
            ariaLabel: t("git.repoDirAria"),
            align: "start",
            prefer: "down",
            onSelect: (next) => {
              selectedFolder = next;
              value.textContent = filename(next);
              roots.title = next;
              void refresh();
            },
          });
        });
        picker.append(roots, element("span", "mdt-git-chevron"));
        return picker;
      }

      function branchPicker(busy: boolean): HTMLElement {
        const repoStatus = status?.kind === "repository" ? status : null;
        const picker = element("div", "mdt-git-select mdt-git-branch");
        const branches = element("button", "mdt-git-select-trigger");
        branches.type = "button";
        branches.setAttribute("aria-label", t("git.branchAria"));
        branches.setAttribute("aria-haspopup", "listbox");
        const branchOptions = new Set([repoStatus?.branch || "", ...(repoStatus?.branches || [])]);
        const current = repoStatus?.branch || "";
        const value = element("span", "mdt-git-select-value", current || t("git.detachedHead"));
        branches.append(value);
        branches.title = repoStatus?.branch || t("git.detachedHead");
        branches.disabled = busy || branchOptions.size <= 1;
        const source = folder;
        branches.addEventListener("click", () => {
          if (branches.disabled) return;
          api.ui.openSelectMenu({
            anchor: branches,
            options: [...branchOptions].map((name) => ({ value: name, label: name || t("git.detachedHead"), disabled: !name })),
            value: current,
            ariaLabel: t("git.branchAria"),
            align: "start",
            prefer: "down",
            onSelect: (branch) => {
              if (!branch || source !== folder || !branches.isConnected || !canChangeBranch()) return;
              void mutate({ operation: "switchBranch", branch }, () => api.git.refreshWorkspace());
            },
          });
        });
        picker.append(branches);
        if (branchOptions.size > 1) picker.append(element("span", "mdt-git-chevron"));
        return picker;
      }

      function addRemote() {
        const source = folder;
        const hasOrigin = status?.kind === "repository" && status.remotes?.includes("origin");
        api.ui.openModal({
          title: t("git.addRemoteTitle"),
          render(host, close) {
            const form = element("form", "mdt-git-remote-form");
            const nameLabel = element("label", "", t("git.remoteName"));
            const name = element("input", "mdt-git-field");
            name.value = hasOrigin ? "" : "origin";
            name.placeholder = hasOrigin ? t("git.remoteNamePlaceholder") : "origin";
            name.required = true;
            nameLabel.append(name);
            const urlLabel = element("label", "", t("git.remoteUrl"));
            const url = element("input", "mdt-git-field");
            url.placeholder = t("git.remoteUrlPlaceholder");
            url.required = true;
            url.spellcheck = false;
            urlLabel.append(url);
            const error = element("p", "mdt-git-error");
            error.setAttribute("role", "alert");
            error.hidden = true;
            const submit = button(t("git.add"), null, { className: "mdt-git-primary" });
            submit.type = "submit";
            let closed = false;
            form.addEventListener("submit", async (event) => {
              event.preventDefault();
              if (disposed || folder !== source || pending.has(source)) {
                error.textContent = t("git.repoUnavailable");
                error.hidden = false;
                return;
              }
              name.disabled = url.disabled = submit.disabled = true;
              error.hidden = true;
              await mutate({ operation: "addRemote", name: name.value, url: url.value }, () => {
                if (!closed) close();
                api.notify(t("git.remoteAdded"));
              }, (message) => {
                if (closed) return;
                error.textContent = message;
                error.hidden = false;
              });
              if (!closed) name.disabled = url.disabled = submit.disabled = false;
            });
            form.append(nameLabel, urlLabel, error, submit);
            host.replaceChildren(form);
            (hasOrigin ? name : url).focus();
            return () => { closed = true; };
          },
        });
      }

      function remoteAction(operation: RemoteOp, merge = false) {
        if (status?.kind !== "repository") return;
        const source = folder;
        const snapshot = status;
        const label = merge ? t("git.pullAndMerge") : getRemoteOpLabel(operation);
        const fetchOnly = operation === "fetch";
        const pulls = operation === "pull" || operation === "sync";
        const sends = operation === "push" || operation === "publish" || operation === "sync";
        const linking = operation === "setUpstream";
        let target = (operation === "publish" ? snapshot.branch : snapshot.upstreamBranch) || "";
        const choose = fetchOnly || linking || operation === "publish";
        const options = choose ? snapshot.remotes : (snapshot.upstreamRemote ? [snapshot.upstreamRemote] : []);
        let remote = (snapshot.upstreamRemote && options.includes(snapshot.upstreamRemote))
          ? snapshot.upstreamRemote
          : options.includes("origin")
            ? "origin"
            : (options[0] || "");
        if (pulls && !canChangeBranch(label)) return;
        if (fetchOnly && options.length === 1) {
          void mutate({ operation, remote });
          return;
        }
        api.ui.openModal({
          title: label,
          render(host, close) {
            let closed = false;
            let sequence = 0;
            let token = "";
            const form = element("form", "mdt-git-remote-form");
            const description = element("div", "mdt-git-plan");
            const details = element("div", "mdt-git-plan-details");
            const actions = element("div", "mdt-git-plan-actions");
            const cancel = button(t("common.cancel"), close);
            const submit = button(label, null, { className: "mdt-git-primary" });
            submit.type = "submit";
            actions.append(cancel, submit);
            if (options.length > 1) {
              const picker = button(remote + " ▾", () => api.ui.openSelectMenu({
                anchor: picker,
                options: options.map((value) => ({ value, label: value })),
                value: remote,
                ariaLabel: t("git.selectRemote"),
                align: "start",
                prefer: "down",
                onSelect(value) {
                  if (closed || !options.includes(value)) return;
                  remote = value;
                  picker.textContent = remote + " ▾";
                  void preview();
                },
              }), { title: t("git.selectRemote"), className: "mdt-git-field" });
              form.append(picker);
            }
            const notes: Record<RemoteOp, string> = {
              fetch: t("git.note.fetch"),
              setUpstream: t("git.note.setUpstream"),
              publish: t("git.note.publish"),
              push: t("git.note.push"),
              sync: t("git.note.sync"),
              pull: merge ? t("git.note.pullMerge") : t("git.note.pullFf"),
            };
            form.append(description, details, element("p", "mdt-git-note", notes[operation]), actions);
            host.replaceChildren(form);
            async function preview() {
              const id = ++sequence;
              token = "";
              submit.disabled = true;
              const upstream = remote + "/" + target;
              const arrow = operation === "pull" ? " ← " : operation === "sync" ? " ⇄ " : " → ";
              description.textContent = linking
                ? t("git.trackingDesc", { branch: snapshot.branch || "", remote })
                : fetchOnly
                  ? remote
                  : (snapshot.branch || "") + arrow + upstream;
              details.textContent = t("git.checkingRemote");
              try {
                const info = (await api.git.run(source, {
                  operation: "remoteInfo",
                  remote,
                  revision: snapshot.revision,
                })) as GitRemoteInfo;
                if (closed || sequence !== id) return;
                details.replaceChildren();
                if (linking) {
                  const names = info.branches;
                  if (!names.length) {
                    details.textContent = t("git.noRemoteBranches");
                    return;
                  }
                  target = (snapshot.branch && names.includes(snapshot.branch)) ? snapshot.branch : names[0];
                  const chooseBranch = button(target + " ▾", () => api.ui.openSelectMenu({
                    anchor: chooseBranch,
                    value: target,
                    ariaLabel: t("git.selectUpstreamBranch"),
                    options: names.map((value) => ({ value, label: value })),
                    align: "start",
                    prefer: "down",
                    onSelect(value) {
                      if (closed || id !== sequence || !names.includes(value)) return;
                      target = value;
                      chooseBranch.textContent = value + " ▾";
                    },
                  }), { title: t("git.selectUpstreamBranch"), className: "mdt-git-field" });
                  details.append(chooseBranch);
                }
                if (pulls || fetchOnly || linking) details.append(element("div", "", t("git.fetchUrl", { url: info.fetchUrl })));
                if (sends) {
                  details.append(element("div", "", t("git.pushUrl", { url: info.pushUrl })));
                  if (info.commits) {
                    details.append(element("strong", "", operation === "publish" ? t("git.publishCommitsPreview") : t("git.pendingPushCommits")));
                    details.append(element("pre", "mdt-git-plan-commits", info.commits));
                  }
                }
                token = info.token;
                submit.disabled = false;
              } catch (error) {
                if (!closed && sequence === id) details.replaceChildren(element("p", "mdt-git-error", errorText(error)));
              }
            }
            form.addEventListener("keydown", (event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                close();
              }
            });
            cancel.focus();
            form.addEventListener("submit", (event) => {
              event.preventDefault();
              if (closed || !token || submit.disabled) return;
              const latestRev = status?.kind === "repository" ? status.revision : undefined;
              if (disposed || source !== folder || snapshot.revision !== latestRev || pending.has(source)) {
                close();
                api.notify(t("git.repoStateChanged"));
                return;
              }
              if (pulls && !canChangeBranch(label)) return;
              submit.disabled = true;
              close();
              if (fetchOnly) {
                void mutate({ operation: "fetch", remote });
              } else if (operation === "pull") {
                void mutate({ operation: "pull", remote, target, token, merge });
              } else if (operation === "push") {
                void mutate({ operation: "push", remote, target, token });
              } else if (operation === "sync") {
                void mutate({ operation: "sync", remote, target, token });
              } else if (operation === "publish") {
                void mutate({ operation: "publish", remote, target, token });
              } else {
                void mutate({ operation: "setUpstream", remote, target, token });
              }
            });
            void preview();
            return () => { closed = true; };
          },
        });
      }

      function actionsPopover(busy: boolean): [HTMLButtonElement, HTMLDivElement] {
        const actionMenu = element("div", "mdt-git-menu");
        actionMenu.popover = "auto";
        actionMenu.id = "mdt-git-menu";
        const trigger = button("⋯", () => {
          const anchor = trigger.getBoundingClientRect();
          requestAnimationFrame(() => {
            if (!actionMenu.matches(":popover-open")) return;
            const width = actionMenu.offsetWidth;
            const height = actionMenu.offsetHeight;
            const top = anchor.bottom + height + 8 <= window.innerHeight ? anchor.bottom + 3 : anchor.top - height - 3;
            actionMenu.style.top = Math.max(8, top) + "px";
            actionMenu.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, anchor.right - width)) + "px";
          });
        }, { title: t("git.more"), disabled: busy, className: "mdt-git-icon mdt-git-more" });
        trigger.setAttribute("popovertarget", actionMenu.id);
        trigger.dataset.focus = "menu";
        const add = (label: string, action: () => void, disabled = false) => {
          actionMenu.append(button(label, () => {
            actionMenu.hidePopover();
            trigger.focus();
            action();
          }, { disabled }));
        };
        add(t("git.refreshStatus"), () => {
          errors.delete(folder);
          void refresh(true);
        });
        if (status?.kind === "repository") {
          if (status.remotes?.length) {
            add(t("git.op.fetch"), () => remoteAction("fetch"));
            const enabled = Boolean(status.branch && status.hasCommits && !status.merging);
            if (status.upstreamRemote && status.remotes.includes(status.upstreamRemote)) {
              add(t("git.menuPull"), () => remoteAction("pull"), !enabled);
              add(t("git.menuPullMerge"), () => remoteAction("pull", true), !enabled);
              add(t("git.menuPush"), () => remoteAction("push"), !enabled);
              add(t("git.menuSync"), () => remoteAction("sync"), !enabled);
            } else {
              add(t("git.menuPublish"), () => remoteAction("publish"), !enabled || Boolean(status.upstream));
            }
            add(t("git.menuSetUpstream"), () => remoteAction("setUpstream"), !enabled);
          }
          add(t("git.menuAddRemote"), addRemote);
          add(t("git.menuCreateBranch"), createBranch, !status.hasCommits);
        }
        return [trigger, actionMenu];
      }

      function composer(canCommit: boolean, busy: boolean): HTMLFormElement {
        const form = element("form", "mdt-git-commit");
        const message = element("textarea", "mdt-git-field");
        message.placeholder = t("git.commitPlaceholder");
        message.setAttribute("aria-label", t("git.commitPlaceholder"));
        message.dataset.focus = "message";
        message.rows = 1;
        message.value = commitDrafts.get(folder) || "";
        message.readOnly = busy;
        const disabled = !canCommit || busy;
        const submit = button(t("git.commitBtn"), null, {
          disabled: disabled || !message.value.trim(), className: "mdt-git-primary",
        });
        submit.type = "submit";
        submit.title = canCommit ? t("git.commitShortcut") : t("git.stageToCommit");
        message.addEventListener("input", () => {
          commitDrafts.set(folder, message.value);
          submit.disabled = disabled || !message.value.trim();
        });
        message.addEventListener("keydown", (event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            if (!submit.disabled) form.requestSubmit();
          }
        });
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const value = message.value.trim();
          if (disabled || !value) return;
          const hasBranch = status?.kind === "repository" && Boolean(status.branch);
          if (!hasBranch && !window.confirm(t("git.confirmDetachedCommit"))) return;
          if (!form.isConnected || message.value.trim() !== value) return;
          void mutate({ operation: "commit", message: value }, (target) => { commitDrafts.delete(target); });
        });
        form.append(message, submit);
        return form;
      }

      function updateGraph(host: HTMLElement | null) {
        if (!host) return;
        const scroll = host.scrollTop;
        const hasCommits = status?.kind === "repository" && status.hasCommits;
        if (graphError) host.replaceChildren(element("p", "mdt-git-error", graphError));
        else if (hasCommits && graphText) {
          renderGraph(host, graphText, (hash) => showOutput(
            t("git.commitDetailTitle", { hash }), { operation: "show", hash },
            (body, text) => renderDiff(body, text, hash), "wide"
          ));
        } else {
          host.replaceChildren(element("p", "mdt-git-note", hasCommits ? t("git.loadingGraph") : t("git.noCommits")));
        }
        host.scrollTop = scroll;
      }

      function splitChangesAndGraph(content: HTMLElement) {
        const split = element("div", "mdt-git-split");
        const changes = element("section", "mdt-git-changes");
        const heading = element("h3", "mdt-git-section-title", t("git.sectionChanges"));
        changes.setAttribute("aria-label", t("git.sectionChanges"));
        changes.append(heading, content);
        const graph = element("section", "mdt-git-graph");
        graph.setAttribute("aria-label", t("git.sectionGraph"));
        const graphContent = element("div", "mdt-git-graph-content");
        graph.append(element("h3", "mdt-git-section-title", t("git.sectionGraph")), graphContent);
        updateGraph(graphContent);
        const handle = element("div", "mdt-git-split-handle");
        handle.tabIndex = 0;
        handle.dataset.focus = "split";
        handle.setAttribute("role", "separator");
        handle.setAttribute("aria-label", t("git.resizeSplitAria"));
        handle.setAttribute("aria-orientation", "horizontal");
        handle.setAttribute("aria-valuemin", "20");
        handle.setAttribute("aria-valuemax", "80");
        function setShare(percent: number) {
          changesShare = Math.round(Math.max(20, Math.min(80, percent)));
          split.style.setProperty("--mdt-git-changes-share", changesShare + "%");
          handle.setAttribute("aria-valuenow", String(changesShare));
        }
        setShare(changesShare);
        handle.addEventListener("pointerdown", (event) => {
          if (event.button !== 0) return;
          handle.focus();
          handle.setPointerCapture(event.pointerId);
          event.preventDefault();
        });
        handle.addEventListener("pointermove", (event) => {
          if (!handle.hasPointerCapture(event.pointerId)) return;
          const rect = split.getBoundingClientRect();
          if (rect.height) setShare((event.clientY - rect.top) / rect.height * 100);
        });
        handle.addEventListener("keydown", (event) => {
          const values: Record<string, number> = { ArrowUp: changesShare - 5, ArrowDown: changesShare + 5, Home: 20, End: 80 };
          if (!Object.prototype.hasOwnProperty.call(values, event.key)) return;
          event.preventDefault();
          setShare(values[event.key]);
        });
        split.append(changes, handle, graph);
        panel.append(split);
      }

      function paint() {
        const focused = panel.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
        const focusKey = focused?.dataset.focus;
        const cursor: [number, number] | null = focused instanceof HTMLTextAreaElement
          ? [focused.selectionStart, focused.selectionEnd]
          : null;
        const oldList = panel.querySelector<HTMLElement>(".mdt-git-content");
        if (oldList && oldList.dataset.folder === folder && oldList.getAttribute("aria-busy") !== "true") {
          previousScroll = oldList.scrollTop;
        }
        const graphScroll = oldList?.dataset.folder === folder
          ? (panel.querySelector<HTMLElement>(".mdt-git-graph-content")?.scrollTop || 0)
          : 0;
        const folders = api.workspace.getFolders();
        const busy = pending.has(folder);
        panel.replaceChildren();
        if (!folder) {
          panel.append(element("p", "mdt-git-note", t("git.openWorkspaceFirst")));
          return;
        }

        const toolbar = element("div", "mdt-git-toolbar");
        if (folders.length > 1) toolbar.append(repositoryPicker(folders));
        if (status?.kind === "repository") toolbar.append(branchPicker(busy));
        else if (folders.length === 1) {
          const label = status?.kind === "notRepository" && !status.parent
            ? t("git.noRepoShort")
            : filename(folder);
          toolbar.append(element("span", "mdt-git-root-name", label));
        }
        if (status?.kind === "repository" && status.remotes?.length && status.branch && status.hasCommits && !status.merging) {
          const tracked = Boolean(status.upstreamRemote && status.remotes.includes(status.upstreamRemote));
          const operation: RemoteOp = tracked ? "sync" : "publish";
          const label = tracked ? "↻ ↑" + status.ahead + " ↓" + status.behind : t("git.op.publish");
          const title = tracked
            ? t("git.syncTooltip", { upstream: status.upstream || "", ahead: status.ahead, behind: status.behind })
            : status.upstream ? t("git.checkUpstreamConfig") : t("git.publishTooltip");
          toolbar.append(button(label, () => remoteAction(operation), {
            title, disabled: busy || (!tracked && Boolean(status.upstream)), className: "mdt-git-tracking",
          }));
        }
        if (status?.kind === "repository" && !status.remotes?.length) {
          const remote = button(t("git.addRemoteShort"), addRemote, {
            title: t("git.addRemoteTitle"), disabled: busy, className: "mdt-git-add-remote",
          });
          remote.dataset.focus = "add-remote";
          toolbar.append(remote);
        }
        toolbar.append(...actionsPopover(busy));
        panel.append(toolbar);

        const content = element("div", "mdt-git-content");
        if (status?.kind === "repository") {
          splitChangesAndGraph(content);
          const graphEl = panel.querySelector<HTMLElement>(".mdt-git-graph-content");
          if (graphEl) graphEl.scrollTop = graphScroll;
        } else panel.append(content);
        content.dataset.folder = folder;
        content.setAttribute("aria-busy", String(busy));
        if (busy) {
          const opName = getRemoteOpLabel(pending.get(folder) || "");
          const progress = element("span", "mdt-git-progress", t("git.inProgress", { op: opName }));
          progress.setAttribute("role", "status");
          content.append(progress);
        }
        const errorMessage = errors.get(folder) || loadError;
        if (errorMessage) {
          const error = element("p", "mdt-git-error", errorMessage);
          error.setAttribute("role", "alert");
          content.append(error);
        }
        if (!status && !busy && !errorMessage) content.append(element("p", "mdt-git-note", t("git.readingRepo")));
        if (status?.kind === "notRepository") {
          if (status.parent) {
            content.append(
              element("p", "mdt-git-note", t("git.openRepoRoot")),
              element("p", "mdt-git-location", status.parent)
            );
          } else {
            const empty = element("div", "mdt-git-empty");
            if (folders.length > 1) empty.append(element("p", "mdt-git-note", t("git.noRepoInDir")));
            empty.append(button(t("git.initRepo"), () => { void mutate({ operation: "init" }); }, {
              title: t("git.initRepoTitle"), disabled: busy, className: "mdt-git-primary",
            }));
            content.append(empty);
          }
        } else if (status?.kind === "repository") {
          const staged = status.changes.filter((change) => !change.conflicted && change.index !== ".");
          const unstaged = status.changes.filter((change) => !change.conflicted && change.worktree !== ".");
          const conflicted = status.changes.some((change) => change.conflicted);
          if (conflicted) {
            content.append(element("p", "mdt-git-note", t("git.resolveConflictsHint")));
            content.append(fileGroup(t("git.groupConflicts"), status.changes.filter((change) => change.conflicted), false, busy, true));
          }
          if (staged.length) content.append(fileGroup(t("git.groupStaged"), staged, true, busy));
          if (unstaged.length) content.append(fileGroup(t("git.groupUnstaged"), unstaged, false, busy));
          if (!status.changes.length && !status.merging) content.append(element("p", "mdt-git-note", t("git.noChanges")));
          if (status.merging && !conflicted) content.append(element("p", "mdt-git-note", t("git.conflictsResolvedHint")));
          if (status.merging || status.changes.length || commitDrafts.get(folder)) {
            content.before(composer((status.merging || staged.length > 0) && !conflicted, busy));
          }
        }
        content.scrollTop = errorMessage || busy ? 0 : previousScroll;
        if (focusKey) {
          const control = Array.from(panel.querySelectorAll<HTMLElement>("[data-focus]"))
            .find((node) => node.dataset.focus === focusKey);
          control?.focus({ preventScroll: true });
          if (cursor && control instanceof HTMLTextAreaElement) control.setSelectionRange(...cursor);
        }
      }

      const controls: ActivePanelControls = {
        refresh,
        scheduleRefresh,
        operationFinished(target: string) {
          if (target !== folder) return;
          void refresh(true);
        },
      };
      activePanel = controls;
      const unsubscribeLocale = subscribeLocale(() => {
        if (!disposed && panel.isConnected) paint();
      });
      const observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) scheduleRefresh();
      });
      observer.observe(panel);
      window.addEventListener("focus", scheduleRefresh);
      void refresh();
      return () => {
        disposed = true;
        unsubscribeLocale();
        observer.disconnect();
        window.clearTimeout(timer);
        if (activePanel === controls) activePanel = undefined;
        window.removeEventListener("focus", scheduleRefresh);
      };
    },
  });
}
