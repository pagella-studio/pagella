import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  Check, ChevronDown, ChevronRight, ExternalLink, FilePlus, FileText, FileType, FileUp, Folder,
  FolderOpen, FolderPlus, Pencil, Puzzle, RefreshCw, Search, Trash2, X,
} from "lucide-react";
import { useWorkspaceDocuments } from "../../documents/workspaceDocuments";
import { useWorkspaceFiles } from "../../documents/workspaceFiles";
import { formatBackendError, useI18n } from "../../i18n";
import type { WorkspaceNode } from "../../types";
import { activeWorkspace, folderKey, workspaceName } from "../../utils/workspaceSelection";
import type { RailContentContext } from "../pluginManager";

type InlineEditState =
  | { kind: "new_file"; parentDir: string; value: string }
  | { kind: "new_dir"; parentDir: string; value: string }
  | { kind: "rename"; targetPath: string; value: string };

interface ContextMenuState {
  x: number;
  y: number;
  node: WorkspaceNode;
  isRoot: boolean;
}

function filterTree(node: WorkspaceNode, q: string): WorkspaceNode | null {
  if (!q) return node;
  const selfMatch = node.name.toLowerCase().includes(q);
  if (!node.is_dir) {
    return selfMatch ? node : null;
  }
  const matchedChildren = node.children
    .map((ch) => filterTree(ch, q))
    .filter((ch): ch is WorkspaceNode => ch !== null);
  if (matchedChildren.length > 0 || selfMatch) {
    return { ...node, children: matchedChildren };
  }
  return null;
}

export function WorkspaceExplorer({ drawerOpen, openDrawer, getRailBounds, notify }: RailContentContext & {
  notify: (message: string) => void;
}) {
  const { t } = useI18n();
  const { active, tabs } = useWorkspaceDocuments();
  const {
    trees: workspaceTrees, selection: workspaceSelection, loading: loadingWorkspaces,
    menuItems: fileTreeMenuItems, openWorkspace: onOpenWorkspaceFolder, selectWorkspace: onSelectWorkspace,
    addFolder: onAddWorkspaceFolder, removeFolder: onRemoveWorkspaceFolder, refresh: onRefreshWorkspaces,
    pickFiles: onPickSingleFile, openFile: onOpenFile, createFile: onCreateFileInDir, createFolder: onCreateDirInDir,
    renamePath: onRenamePath, deletePath: onDeletePath, revealPath: onRevealInExplorer,
  } = useWorkspaceFiles();
  const activeFileKey = active?.path ? folderKey(active.path) : "";
  const dirtyFilePaths = useMemo(
    () => new Set(tabs.filter((tab) => tab.dirty && tab.path).map((tab) => folderKey(tab.path))),
    [tabs],
  );

  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterQuery, setFilterQuery] = useState("");
  const [inlineEdit, setInlineEdit] = useState<InlineEditState | null>(null);
  const [inlineError, setInlineError] = useState("");
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [pendingDelete, setPendingDelete] = useState<WorkspaceNode | null>(null);
  const inlineInputRef = useRef<HTMLInputElement>(null);
  const committingInlineEdit = useRef(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherUp, setSwitcherUp] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);
  const switcherButtonRef = useRef<HTMLButtonElement>(null);
  const currentWorkspace = activeWorkspace(workspaceSelection);
  const primaryFolder = currentWorkspace?.folders[0];

  useEffect(() => {
    if (!switcherOpen) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !switcherRef.current?.contains(event.target)) {
        setSwitcherOpen(false);
      }
    };
    window.addEventListener("pointerdown", closeOnOutside);
    return () => window.removeEventListener("pointerdown", closeOnOutside);
  }, [switcherOpen]);

  useEffect(() => {
    setFilterOpen(false);
    setFilterQuery("");
    setInlineEdit(null);
    setInlineError("");
    setCtxMenu(null);
    setPendingDelete(null);
  }, [workspaceSelection.activeId]);

  // Auto-expand newly added workspace roots
  useEffect(() => {
    setExpandedDirs((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const root of workspaceTrees) {
        const key = folderKey(root.path);
        if (next[key] === undefined) {
          next[key] = true;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [workspaceTrees]);

  // Focus inline input when opened
  const inlineKind = inlineEdit?.kind;
  const inlinePath = inlineEdit && ("targetPath" in inlineEdit ? inlineEdit.targetPath : inlineEdit.parentDir);
  useLayoutEffect(() => {
    const input = inlineInputRef.current;
    if (!input || !inlineKind) return;
    input.focus();
    if (inlineKind === "rename") {
      const dotIdx = input.value.lastIndexOf(".");
      input.setSelectionRange(0, dotIdx > 0 ? dotIdx : input.value.length);
    } else {
      input.select();
    }
  }, [inlineKind, inlinePath]);

  // Close context menu on outside click or Escape
  useEffect(() => {
    if (!ctxMenu) return;
    const onDown = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCtxMenu(null);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [ctxMenu]);

  const toggleDir = (dirPath: string) => {
    const key = folderKey(dirPath);
    setExpandedDirs((prev) => ({ ...prev, [key]: !(prev[key] ?? false) }));
  };

  const startCreateInDir = (kind: "new_file" | "new_dir", parentDir: string) => {
    setExpandedDirs((prev) => ({ ...prev, [folderKey(parentDir)]: true }));
    setInlineError("");
    setInlineEdit({ kind, parentDir, value: kind === "new_file" ? t("explorer.defaultNewFile") : t("explorer.defaultNewFolder") });
  };

  const startRename = (node: WorkspaceNode) => {
    setInlineError("");
    setInlineEdit({ kind: "rename", targetPath: node.path, value: node.name });
  };

  const commitInlineEdit = async () => {
    if (!inlineEdit || committingInlineEdit.current) return;
    const val = inlineEdit.value.trim();
    if (!val) {
      setInlineEdit(null);
      setInlineError("");
      return;
    }
    committingInlineEdit.current = true;
    try {
      if (inlineEdit.kind === "new_file") {
        await onCreateFileInDir(inlineEdit.parentDir, val);
      } else if (inlineEdit.kind === "new_dir") {
        await onCreateDirInDir(inlineEdit.parentDir, val);
      } else {
        const newPath = await onRenamePath(inlineEdit.targetPath, val);
        const previousKey = folderKey(inlineEdit.targetPath);
        const newKey = folderKey(newPath);
        setExpandedDirs((current) => Object.fromEntries(Object.entries(current).map(([key, expanded]) => [
          key === previousKey || key.startsWith(`${previousKey}/`)
            ? newKey + key.slice(previousKey.length)
            : key,
          expanded,
        ])));
      }
      setInlineEdit((current) => current === inlineEdit ? null : current);
      setInlineError("");
    } catch (error) {
      setInlineError(formatBackendError(error));
    } finally {
      committingInlineEdit.current = false;
    }
  };

  function dismissInlineEdit() {
    if (committingInlineEdit.current) return;
    setInlineEdit(null);
    setInlineError("");
  }

  function handleInlineKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) void commitInlineEdit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      dismissInlineEdit();
    }
  }

  const trimmedFilter = filterQuery.trim().toLowerCase();
  const visibleTrees = useMemo(() => {
    if (!trimmedFilter) return workspaceTrees;
    return workspaceTrees
      .map((root) => filterTree(root, trimmedFilter))
      .filter((r): r is WorkspaceNode => r !== null);
  }, [workspaceTrees, trimmedFilter]);

  const renderInlineCreator = (parentDir: string, depth: number) => {
    if (
      !inlineEdit ||
      (inlineEdit.kind !== "new_file" && inlineEdit.kind !== "new_dir") ||
      folderKey(inlineEdit.parentDir) !== folderKey(parentDir)
    ) {
      return null;
    }
    return (
      <div
        style={{ paddingLeft: `${8 + depth * 12}px` }}
        className="pr-1.5 py-0.5 flex items-center gap-1"
      >
        {inlineEdit.kind === "new_dir" ? (
          <Folder className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
        ) : (
          <FileText className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
        )}
        <input
          ref={inlineInputRef}
          value={inlineEdit.value}
          onChange={(e) => setInlineEdit({ ...inlineEdit, value: e.target.value })}
          onKeyDown={handleInlineKeyDown}
          onBlur={dismissInlineEdit}
          className="flex-1 min-w-0 h-6 px-1.5 rounded text-[12px] bg-white dark:bg-[#222224] border border-zinc-400 dark:border-[#52545a] text-zinc-900 dark:text-[#f9fafb] focus:outline-none"
        />
      </div>
    );
  };

  const renderTreeNode = (node: WorkspaceNode, depth: number, isRoot: boolean) => {
    const key = folderKey(node.path);
    const isExpanded = trimmedFilter ? true : Boolean(expandedDirs[key]);
    const isRenaming =
      inlineEdit?.kind === "rename" && folderKey(inlineEdit.targetPath) === key;
    const isActiveFile =
      !node.is_dir && activeFileKey === key;
    const isDirty = !node.is_dir && dirtyFilePaths.has(key);

    if (node.is_dir) {
      return (
        <div key={node.path}>
          <div
            onClick={() => !isRenaming && toggleDir(node.path)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setCtxMenu({ x: e.clientX, y: e.clientY, node, isRoot });
            }}
            style={{ paddingLeft: `${isRoot ? 4 : 6 + depth * 12}px` }}
            title={node.path}
            className={`group flex items-center justify-between gap-1 pr-1 py-1 rounded-md cursor-pointer transition-colors ${
              isRoot
                ? "text-zinc-800 dark:text-[#f9fafb] font-medium hover:bg-zinc-200/55 dark:hover:bg-[#262628]"
                : "text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/50 dark:hover:bg-[#262628] hover:text-zinc-900 dark:hover:text-[#f9fafb]"
            }`}
          >
            <div className="flex items-center gap-1 min-w-0 flex-1">
              <ChevronRight
                className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isExpanded ? "rotate-90" : "rotate-0"
                }`}
              />
              {isExpanded ? (
                <FolderOpen className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
              )}
              {isRenaming ? (
                <input
                  ref={inlineInputRef}
                  value={inlineEdit.value}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setInlineEdit({ ...inlineEdit, value: e.target.value })}
                  onKeyDown={handleInlineKeyDown}
                  onBlur={dismissInlineEdit}
                  className="flex-1 min-w-0 h-5.5 px-1 rounded text-[12px] bg-white dark:bg-[#222224] border border-zinc-400 dark:border-[#52545a] text-zinc-900 dark:text-[#f9fafb] focus:outline-none"
                />
              ) : (
                <span className="text-[12px] truncate">{node.name}</span>
              )}
            </div>

            {!isRenaming && (
              <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  title={t("explorer.newFile")}
                  onClick={(e) => {
                    e.stopPropagation();
                    startCreateInDir("new_file", node.path);
                  }}
                  className="p-0.5 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-[#f9fafb] hover:bg-zinc-200/70 dark:hover:bg-[#353638] cursor-pointer"
                >
                  <FilePlus className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title={t("explorer.newFolder")}
                  onClick={(e) => {
                    e.stopPropagation();
                    startCreateInDir("new_dir", node.path);
                  }}
                  className="p-0.5 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-[#f9fafb] hover:bg-zinc-200/70 dark:hover:bg-[#353638] cursor-pointer"
                >
                  <FolderPlus className="w-3 h-3" />
                </button>
                {isRoot && (
                  <button
                    type="button"
                    title={t("explorer.remove")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveWorkspaceFolder(node.path);
                    }}
                    className="p-0.5 rounded text-zinc-400 hover:text-rose-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-700/70 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}
          </div>

          <AnimatePresence initial={false}>
            {isExpanded && (
              <motion.div
                key="children"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={
                  trimmedFilter
                    ? { duration: 0 }
                    : { duration: 0.2, ease: [0.22, 1, 0.36, 1] }
                }
                style={{ overflow: "hidden" }}
                data-workspace-folder-children={key}
              >
                {renderInlineCreator(node.path, depth + 1)}
                {node.children.map((ch) => renderTreeNode(ch, depth + 1, false))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      );
    }

    const FileIcon = node.ext?.toLowerCase() === "pdf" ? FileType : FileText;
    return (
      <div
        key={node.path}
        onClick={() => !isRenaming && onOpenFile(node.path)}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setCtxMenu({ x: e.clientX, y: e.clientY, node, isRoot: false });
        }}
        style={{ paddingLeft: `${10 + depth * 12}px` }}
        title={node.path}
        className={`group flex items-center justify-between gap-1.5 pr-1.5 py-1 rounded-md cursor-pointer transition-colors ${
          isActiveFile
            ? "bg-white dark:bg-[#2d2d2e] text-zinc-900 dark:text-[#f9fafb] shadow-2xs"
            : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/50 dark:hover:bg-[#262628] hover:text-zinc-900 dark:hover:text-[#f9fafb]"
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <FileIcon
            className={`w-3.5 h-3.5 shrink-0 ${
              isActiveFile
                ? "text-zinc-900 dark:text-[#f9fafb]"
                : "text-zinc-400 dark:text-zinc-500"
            }`}
          />
          {isRenaming ? (
            <input
              ref={inlineInputRef}
              value={inlineEdit.value}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setInlineEdit({ ...inlineEdit, value: e.target.value })}
              onKeyDown={handleInlineKeyDown}
              onBlur={dismissInlineEdit}
              className="flex-1 min-w-0 h-5.5 px-1 rounded text-[12px] bg-white dark:bg-[#222224] border border-zinc-400 dark:border-[#52545a] text-zinc-900 dark:text-[#f9fafb] focus:outline-none"
            />
          ) : (
            <span className="text-[12px] truncate">{node.name}</span>
          )}
        </div>
        {isDirty && !isRenaming && (
          <span title={t("explorer.unsaved")} className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
        )}
      </div>
    );
  };

  return (
    <>
      <div className="flex flex-col shrink-0 px-2.5 pb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <div
            ref={switcherRef}
            className="relative flex-1 min-w-0 z-20"
            onKeyDown={(event) => {
              if (event.key === "Escape" && switcherOpen) {
                event.stopPropagation();
                setSwitcherOpen(false);
                switcherButtonRef.current?.focus();
              }
            }}
          >
            <button
              ref={switcherButtonRef}
              type="button"
              title={primaryFolder || t("explorer.switchWorkspace")}
              aria-label={primaryFolder ? t("explorer.switchWorkspaceAria", { name: workspaceName(primaryFolder) }) : t("explorer.switchWorkspace")}
              aria-expanded={drawerOpen && switcherOpen}
              aria-controls="workspace-switcher"
              onClick={() => {
                if (!drawerOpen) openDrawer();
                const anchor = switcherButtonRef.current?.getBoundingClientRect();
                const rail = getRailBounds();
                if (anchor && rail) {
                  setSwitcherUp(rail.bottom - anchor.bottom < 284 && anchor.top - rail.top > rail.bottom - anchor.bottom);
                }
                setSwitcherOpen((open) => !drawerOpen || !open);
              }}
              className="h-8 w-full min-w-0 rounded-md flex items-center gap-1.5 px-2 border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-200/40 dark:bg-white/[0.04] text-zinc-800 dark:text-zinc-100 hover:bg-zinc-200/75 dark:hover:bg-white/[0.08] cursor-pointer transition-colors overflow-hidden"
            >
              <FolderOpen className="w-3.5 h-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" />
              {drawerOpen && (
                <>
                  <span className="flex-1 min-w-0 text-left text-[12px] font-medium truncate">
                    {primaryFolder ? workspaceName(primaryFolder) : t("explorer.switchWorkspace")}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" />
                </>
              )}
            </button>
            <AnimatePresence initial={false}>
              {drawerOpen && switcherOpen && (
                <motion.div
                  id="workspace-switcher"
                  key="workspace-switcher-menu"
                  initial={{ opacity: 0, y: switcherUp ? 4 : -4, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: switcherUp ? 4 : -4, scale: 0.98 }}
                  transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                  className={`absolute left-0 w-full rounded-lg bg-white dark:bg-[#252527] border border-zinc-300 dark:border-[#43454a] text-zinc-800 dark:text-zinc-100 shadow-xl p-1 text-[12px] ${switcherUp ? "bottom-full mb-1 origin-bottom" : "top-full mt-1 origin-top"}`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSwitcherOpen(false);
                      switcherButtonRef.current?.focus();
                      void onOpenWorkspaceFolder();
                    }}
                    className="w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-[#353638] cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                    {t("explorer.openFolderAsWorkspaceEllipsis")}
                  </button>
                  {workspaceSelection.profiles.length > 0 && (
                    <div className="border-t border-zinc-200 dark:border-[#3a3a3d] mt-1 pt-1 max-h-60 overflow-y-auto">
                      {workspaceSelection.profiles.map((profile) => (
                        <button
                          key={profile.id}
                          type="button"
                          title={profile.folders.join("\n")}
                          aria-current={profile.id === workspaceSelection.activeId ? "true" : undefined}
                          onClick={() => {
                            setSwitcherOpen(false);
                            switcherButtonRef.current?.focus();
                            onSelectWorkspace(profile.id);
                          }}
                          className="w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-[#353638] cursor-pointer"
                        >
                          <span className="w-3.5 shrink-0">
                            {profile.id === workspaceSelection.activeId && <Check className="w-3.5 h-3.5" />}
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{workspaceName(profile.folders[0])}</span>
                            <span className="block truncate text-[10px] text-zinc-500 dark:text-zinc-400" dir="rtl">
                              {profile.folders[0]}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          {drawerOpen && (
            <button
              type="button"
              title={t("explorer.addFolder")}
              aria-label={t("explorer.addFolderAria")}
              onClick={onAddWorkspaceFolder}
              className="h-8 w-8 shrink-0 rounded-md flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-white/[0.08] cursor-pointer transition-colors"
            >
              <FolderPlus className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
      {/* Middle Expandable Multi-Root Workspace Explorer */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {drawerOpen && (
          <div className="flex-1 min-h-0 flex flex-col border-t border-zinc-200/70 dark:border-[#2c2c2e] pt-2">
            <div className="px-3 pb-1.5 flex items-center justify-between gap-1 shrink-0">
              <span className="text-[11px] font-medium text-zinc-500/85 dark:text-zinc-400/85 truncate">
                {t("explorer.workspace")}
              </span>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  title={t("explorer.openFile")}
                  onClick={onPickSingleFile}
                  className="w-5.5 h-5.5 rounded flex items-center justify-center text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                >
                  <FileUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title={t("explorer.filter")}
                  onClick={() => {
                    setFilterOpen((v) => !v);
                    if (filterOpen) setFilterQuery("");
                  }}
                  className={`w-5.5 h-5.5 rounded flex items-center justify-center cursor-pointer ${
                    filterOpen || filterQuery
                      ? "bg-zinc-200 dark:bg-[#2d2d2e] text-zinc-900 dark:text-[#f9fafb]"
                      : "text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-[#262628] hover:text-zinc-700 dark:hover:text-zinc-200"
                  }`}
                >
                  <Search className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title={t("explorer.refresh")}
                  onClick={onRefreshWorkspaces}
                  className="w-5.5 h-5.5 rounded flex items-center justify-center text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingWorkspaces ? "animate-spin" : ""}`} />
                </button>
              </div>
            </div>

            <AnimatePresence initial={false}>
              {filterOpen && (
                <motion.div
                  key="workspace-filter-bar"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden shrink-0"
                >
                  <div className="px-1.5 pb-1.5">
                    <div className="flex items-center gap-1 px-2 h-7 rounded-md border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224]">
                      <Search className="w-3 h-3 text-zinc-400 shrink-0" />
                      <input
                        value={filterQuery}
                        onChange={(e) => setFilterQuery(e.target.value)}
                        placeholder={t("explorer.filterPlaceholder")}
                        autoFocus
                        className="flex-1 min-w-0 bg-transparent text-[11.5px] text-zinc-800 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none"
                      />
                      {filterQuery && (
                        <button
                          type="button"
                          onClick={() => setFilterQuery("")}
                          className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {inlineError && (
              <div className="mx-1.5 mb-1.5 px-2 py-1 rounded text-[11px] bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                {inlineError}
              </div>
            )}

            <div className="flex-1 overflow-y-auto px-1 space-y-1">
              {workspaceTrees.length === 0 ? (
                <div className="px-1.5 py-4 flex flex-col items-center gap-2 text-center">
                  {loadingWorkspaces || primaryFolder ? (
                    <span className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
                      {loadingWorkspaces ? t("explorer.loadingWorkspace") : t("explorer.unreadableWorkspace")}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={onOpenWorkspaceFolder}
                      className="w-full py-2.5 px-2 rounded-lg border border-dashed border-zinc-300 dark:border-[#3a3b3f] text-[11.5px] text-zinc-500 dark:text-zinc-400 hover:border-zinc-500 hover:text-zinc-900 dark:hover:border-[#52545a] dark:hover:text-[#f9fafb] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      <span>{t("explorer.openFolderAsWorkspace")}</span>
                    </button>
                  )}
                </div>
              ) : visibleTrees.length === 0 ? (
                <div className="px-2 py-4 text-[11.5px] text-zinc-400 dark:text-zinc-500">
                  {t("explorer.noMatchingFiles")}
                </div>
              ) : (
                visibleTrees.map((root) => renderTreeNode(root, 0, true))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Context Menu (portaled to document.body to escape aside layout containment & overflow clipping) */}
      {createPortal(
        <AnimatePresence>
          {ctxMenu && (
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: -4 }}
              transition={{ duration: 0.11, ease: [0.22, 1, 0.36, 1] }}
              onMouseDown={(e) => e.stopPropagation()}
              style={{
                left: `${Math.min(ctxMenu.x, window.innerWidth - 190)}px`,
                top: `${Math.min(ctxMenu.y, window.innerHeight - 240)}px`,
              }}
              className="fixed z-[9995] min-w-[188px] py-1 rounded-lg border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#1b1b1c] shadow-xl text-[12px] text-zinc-700 dark:text-zinc-200"
            >
          {ctxMenu.node.is_dir ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const target = ctxMenu.node.path;
                  setCtxMenu(null);
                  startCreateInDir("new_file", target);
                }}
                className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <FilePlus className="w-3.5 h-3.5 text-zinc-400" />
                <span>{t("explorer.newMarkdownFile")}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = ctxMenu.node.path;
                  setCtxMenu(null);
                  startCreateInDir("new_dir", target);
                }}
                className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5 text-zinc-400" />
                <span>{t("explorer.newFolder")}</span>
              </button>
              {!ctxMenu.isRoot && (
                <button
                  type="button"
                  onClick={() => {
                    const n = ctxMenu.node;
                    setCtxMenu(null);
                    startRename(n);
                  }}
                  className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5 text-zinc-400" />
                  <span>{t("explorer.rename")}</span>
                </button>
              )}
              <div className="my-1 h-px bg-zinc-200/80 dark:bg-zinc-800" />
              <button
                type="button"
                onClick={() => {
                  const target = ctxMenu.node.path;
                  setCtxMenu(null);
                  onRevealInExplorer(target);
                }}
                className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                <span>{t("explorer.revealInExplorer")}</span>
              </button>
              {ctxMenu.isRoot ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setCtxMenu(null);
                      onRefreshWorkspaces();
                    }}
                    className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-zinc-400" />
                    <span>{t("explorer.refresh")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = ctxMenu.node.path;
                      setCtxMenu(null);
                      onRemoveWorkspaceFolder(target);
                    }}
                    className="w-full px-3 py-1.5 flex items-center gap-2 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{t("explorer.removeFromWorkspace")}</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const n = ctxMenu.node;
                    setCtxMenu(null);
                    setPendingDelete(n);
                  }}
                  className="w-full px-3 py-1.5 flex items-center gap-2 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t("explorer.delete")}</span>
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  const target = ctxMenu.node.path;
                  setCtxMenu(null);
                  onOpenFile(target);
                }}
                className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-zinc-400" />
                <span>{t("explorer.open")}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const n = ctxMenu.node;
                  setCtxMenu(null);
                  startRename(n);
                }}
                className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-zinc-400" />
                <span>{t("explorer.rename")}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = ctxMenu.node.path;
                  setCtxMenu(null);
                  onRevealInExplorer(target);
                }}
                className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                <span>{t("explorer.revealInExplorer")}</span>
              </button>
              <div className="my-1 h-px bg-zinc-200/80 dark:bg-zinc-800" />
              <button
                type="button"
                onClick={() => {
                  const n = ctxMenu.node;
                  setCtxMenu(null);
                  setPendingDelete(n);
                }}
                className="w-full px-3 py-1.5 flex items-center gap-2 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t("explorer.delete")}</span>
              </button>
            </>
          )}
          {fileTreeMenuItems.length > 0 && (
            <>
              <div className="my-1 h-px bg-zinc-200/80 dark:bg-zinc-800" />
              {fileTreeMenuItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    const node = ctxMenu.node;
                    const isRoot = ctxMenu.isRoot;
                    setCtxMenu(null);
                    item.onClick({
                      path: node.path,
                      name: node.name,
                      isDir: node.is_dir,
                      isRoot,
                    });
                  }}
                  className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Puzzle className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </>
          )}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Delete Confirmation Modal */}
      {createPortal(
        <AnimatePresence>
          {pendingDelete && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.13 }}
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setPendingDelete(null);
              }}
              className="fixed inset-0 z-[9998] bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.97, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: 4 }}
                transition={{ duration: 0.13, ease: [0.22, 1, 0.36, 1] }}
                className="w-full max-w-[360px] rounded-lg border border-zinc-200 dark:border-[#2c2c2e] bg-white dark:bg-[#1b1b1c] shadow-2xl overflow-hidden"
              >
                <div className="px-5 pt-4 pb-3.5 space-y-1.5">
                  <h3 className="text-[13.5px] font-semibold text-zinc-900 dark:text-[#f9fafb]">
                    {pendingDelete.is_dir ? t("explorer.deleteFolderTitle") : t("explorer.deleteFileTitle")}
                  </h3>
                  <p className="text-[12px] leading-relaxed text-zinc-500 dark:text-zinc-400 break-all">
                    {t("explorer.deleteConfirm", { name: pendingDelete.name })}
                  </p>
                </div>
                <div className="px-4 py-2.5 border-t border-zinc-200/80 dark:border-[#2c2c2e] bg-zinc-50/70 dark:bg-[#18181a] flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingDelete(null)}
                    className="h-7.5 px-3 rounded-md border border-zinc-200 dark:border-[#353638] text-[12px] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-[#2d2d2e] cursor-pointer transition-colors"
                  >
                    {t("common.cancel")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = pendingDelete.path;
                      setPendingDelete(null);
                      void onDeletePath(target).catch((error) => notify(t("explorer.cannotDelete", { error: formatBackendError(error) })));
                    }}
                    className="h-7.5 px-3 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[12px] font-medium cursor-pointer transition-colors"
                  >
                    {t("explorer.delete")}
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  );
}
