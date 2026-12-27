import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { FileText, Search, X } from "lucide-react";
import type { EditorTab, WorkspaceNode } from "../../types";
import { documentPathKey, useWorkspaceDocuments } from "../../documents/workspaceDocuments";
import type { CorePluginApi, CorePluginDialogProps } from "../pluginManager";

export const QUICK_OPEN_PLUGIN_ID = "core.quick-open";
export const QUICK_OPEN_COMMAND_ID = `${QUICK_OPEN_PLUGIN_ID}:open`;

interface QuickOpenItem {
  path: string;
  name: string;
  relPath: string;
  rootName: string;
  isOpen: boolean;
  dirty?: boolean;
}

function collectFiles(
  node: WorkspaceNode,
  rootName: string,
  rootPath: string,
  out: QuickOpenItem[],
  openMap: Map<string, EditorTab>,
  seen: Set<string>,
) {
  if (!node.is_dir) {
    const key = documentPathKey(node.path);
    if (seen.has(key)) return;
    seen.add(key);
    const openTab = openMap.get(key);
    let rel = node.path;
    if (node.path.toLowerCase().startsWith(rootPath.toLowerCase())) {
      rel = node.path.slice(rootPath.length).replace(/^[\\/]+/, "");
    }
    out.push({
      path: node.path,
      name: node.name,
      relPath: rel || node.name,
      rootName,
      isOpen: Boolean(openTab),
      dirty: openTab?.dirty,
    });
    return;
  }
  for (const ch of node.children) {
    collectFiles(ch, rootName, rootPath, out, openMap, seen);
  }
}

function QuickOpenModal({
  open,
  workspaceTrees,
  onClose,
}: CorePluginDialogProps) {
  const { tabs, open: openDocument } = useWorkspaceDocuments();
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const selectedResultRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIdx(0);
      const frame = requestAnimationFrame(() => inputRef.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
  }, [open]);

  const allItems = useMemo(() => {
    const openMap = new Map<string, EditorTab>();
    for (const t of tabs) {
      if (t.path) openMap.set(documentPathKey(t.path), t);
    }
    const items: QuickOpenItem[] = [];
    const seen = new Set<string>();
    for (const root of workspaceTrees) {
      collectFiles(root, root.name, root.path, items, openMap, seen);
    }
    // Include standalone open tabs outside workspace folders
    for (const t of tabs) {
      if (t.path && !seen.has(documentPathKey(t.path))) {
        seen.add(documentPathKey(t.path));
        items.unshift({
          path: t.path,
          name: t.name,
          relPath: t.path,
          rootName: "已打开",
          isOpen: true,
          dirty: t.dirty,
        });
      }
    }
    return items;
  }, [workspaceTrees, tabs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Show open tabs first, then workspace files
      return [...allItems].sort((a, b) => Number(b.isOpen) - Number(a.isOpen)).slice(0, 60);
    }
    const terms = q.split(/\s+/).filter(Boolean);
    return allItems
      .filter((it) => {
        const hay = `${it.name} ${it.relPath} ${it.rootName}`.toLowerCase();
        return terms.every((tm) => hay.includes(tm));
      })
      .sort((a, b) => {
        const aName = a.name.toLowerCase().includes(q) ? 1 : 0;
        const bName = b.name.toLowerCase().includes(q) ? 1 : 0;
        if (aName !== bName) return bName - aName;
        return Number(b.isOpen) - Number(a.isOpen);
      })
      .slice(0, 60);
  }, [allItems, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  const activeIndex = Math.min(selectedIdx, Math.max(0, filtered.length - 1));
  useEffect(() => {
    if (open && document.activeElement === inputRef.current) {
      selectedResultRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [open, activeIndex]);

  const selectFile = (path: string) => {
    onClose();
    void openDocument(path);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIdx(Math.min(Math.max(0, filtered.length - 1), activeIndex + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIdx(Math.max(0, activeIndex - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = filtered[activeIndex];
      if (target) selectFile(target.path);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-[9990] bg-black/35 backdrop-blur-[1px] flex items-start justify-center pt-[12vh] px-4"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="快速跳转"
            initial={{ opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -6 }}
            transition={{ duration: 0.13, ease: [0.22, 1, 0.36, 1] }}
            onKeyDown={handleKeyDown}
            className="w-full max-w-lg rounded-xl border border-zinc-200 dark:border-[#2c2c2e] bg-white dark:bg-[#1b1b1c] shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="flex items-center gap-2 px-3.5 h-11 border-b border-zinc-200/80 dark:border-[#2c2c2e]">
              <Search className="w-4 h-4 text-zinc-400 shrink-0" />
              <input
                ref={inputRef}
                aria-label="搜索 Markdown 文件"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="输入文件名快速跳转..."
                className="flex-1 bg-transparent text-[13px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setQuery("")}
                  className="p-0.5 rounded text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <kbd className="text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400">
                ESC
              </kbd>
            </div>

            <div className="max-h-[340px] overflow-y-auto scroll-py-1.5 py-1.5">
              {filtered.length === 0 ? (
                <div className="px-4 py-8 text-center text-[12.5px] text-zinc-400 dark:text-zinc-500">
                  {allItems.length === 0 ? "当前工作区暂无 Markdown 文件" : "无匹配文件"}
                </div>
              ) : (
                filtered.map((item, idx) => {
                  const selected = idx === activeIndex;
                  return (
                    <button
                      key={item.path}
                      ref={selected ? selectedResultRef : undefined}
                      type="button"
                      aria-current={selected ? "true" : undefined}
                      onMouseEnter={() => setSelectedIdx(idx)}
                      onClick={() => selectFile(item.path)}
                      className={`w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                        selected
                          ? "bg-zinc-100 dark:bg-[#2d2d2e] text-zinc-900 dark:text-[#f9fafb]"
                          : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100/60 dark:hover:bg-[#262628]"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText
                          className={`w-3.5 h-3.5 shrink-0 ${
                            selected ? "text-zinc-800 dark:text-zinc-200" : "text-zinc-400"
                          }`}
                        />
                        <span className="text-[12.5px] font-medium truncate">{item.name}</span>
                        {item.dirty && (
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                        )}
                        {item.isOpen && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-zinc-200/70 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 shrink-0">
                            已打开
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-zinc-400 dark:text-zinc-500 truncate max-w-[200px]">
                        {item.rootName}/{item.relPath}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function activateQuickOpen(api: CorePluginApi) {
  api.registerDialog({
    id: "files",
    render: (props) => <QuickOpenModal {...props} />,
  });
  api.registerCommand({
    id: "open",
    label: "工作区快速跳转",
    category: "工作区",
    shortcut: "Ctrl+P",
    run: () => api.toggleDialog("files"),
  });
}
