import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  defaultDropAnimationSideEffects,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type DropAnimation,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Folder,
  FolderOpen,
  GripVertical,
  Heading,
  Layers,
  Loader2,
  Minus,
  Plus,
  Search,
  X,
} from "lucide-react";
import { SelectMenu } from "../../components/SelectMenu";
import { useI18n } from "../../i18n";
import type { EditorTab, MergeExportItem, MergeExportOptions, WorkspaceNode } from "../../types";
import { folderKey } from "../../utils/workspaceSelection";

interface MergeExportModalProps {
  open: boolean;
  workspaceTrees: WorkspaceNode[];
  tabs: EditorTab[];
  activeDocPath?: string;
  isConverting: boolean;
  onClose: () => void;
  onConfirmMerge: (opts: MergeExportOptions) => Promise<boolean>;
}

function collectLeafPaths(node: WorkspaceNode, out: string[]) {
  if (!node.is_dir) {
    out.push(node.path);
    return;
  }
  for (const ch of node.children) {
    collectLeafPaths(ch, out);
  }
}

function filterTreeByQuery(node: WorkspaceNode, q: string): WorkspaceNode | null {
  if (!q) return node;
  if (!node.is_dir) {
    return node.name.toLowerCase().includes(q) || node.path.toLowerCase().includes(q)
      ? node
      : null;
  }
  const filteredChildren = node.children
    .map((ch) => filterTreeByQuery(ch, q))
    .filter((ch): ch is WorkspaceNode => ch !== null);
  if (filteredChildren.length === 0) return null;
  return { ...node, children: filteredChildren };
}

const DROP_ANIMATION: DropAnimation = {
  duration: 180,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
  sideEffects: defaultDropAnimationSideEffects({
    styles: {
      active: {
        opacity: "0.3",
      },
    },
  }),
};

interface SortableMergeCardProps {
  item: MergeExportItem;
  index: number;
  total: number;
  label: string;
  autoFocusTitle: boolean;
  onMove: (idx: number, delta: number) => void;
  onRemove: (id: string) => void;
  onInsertChapter: (beforeId: string) => void;
  onUpdateChapter: (
    id: string,
    patch: { title?: string; level?: number }
  ) => void;
}

const SortableMergeCard = React.memo<SortableMergeCardProps>(
  ({
    item,
    index,
    total,
    label,
    autoFocusTitle,
    onMove,
    onRemove,
    onInsertChapter,
    onUpdateChapter,
  }) => {
    const { t } = useI18n();
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
      id: item.id,
      transition: {
        duration: 180,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      },
    });
    const titleInputRef = useRef<HTMLInputElement>(null);
    const isChapter = item.kind === "chapter";

    useEffect(() => {
      if (!isChapter || !autoFocusTitle) return;
      const input = titleInputRef.current;
      if (!input) return;
      input.focus();
      input.select();
    }, [isChapter, autoFocusTitle]);

    const style: React.CSSProperties = {
      transform: CSS.Translate.toString(transform),
      transition,
      willChange: "transform",
    };

    return (
      <div
        ref={setNodeRef}
        style={style}
        {...attributes}
        {...listeners}
        data-merge-card-kind={item.kind}
        data-merge-card-id={item.id}
        className={`group relative h-8 px-2 rounded-(--pagella-radius-sm) border flex items-center justify-between gap-1.5 touch-none ${
          isDragging
            ? "border-dashed border-(--border-subtle) bg-(--surface-2) opacity-35"
            : isChapter
            ? "border-dashed border-(--border-subtle) bg-(--surface-2) hover:border-(--border-subtle) cursor-grab transition-colors"
            : "border-(--border-subtle) bg-(--surface-0) hover:border-(--border-subtle) cursor-grab transition-colors"
        }`}
      >
        {isChapter ? (
          <>
            <div className="flex items-center gap-1 min-w-0 flex-1">
              <GripVertical className="w-3 h-3 text-(--text-secondary) shrink-0" />
              <span className="text-[11px] font-mono text-(--text-secondary) w-4 shrink-0 text-right">
                {index + 1}
              </span>
              <Heading className="w-3.5 h-3.5 text-(--text-secondary) shrink-0" />
              <div
                className="shrink-0 self-center"
                onPointerDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
              >
                <SelectMenu
                  value={String(item.level)}
                  options={[1, 2, 3, 4, 5, 6].map((level) => ({ value: String(level), label: `H${level}` }))}
                  onChange={(next) => onUpdateChapter(item.id, { level: Number(next) })}
                  title={t("mord.merge.outlineLevel")}
                  ariaLabel={t("mord.merge.outlineLevel")}
                  className="app-select-compact h-5.5 min-w-[42px] rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) px-1.5 font-mono text-[10px] leading-none text-(--text-secondary) hover:border-(--border-subtle) focus-visible:border-(--pagella-accent) focus-visible:ring-2 focus-visible:ring-(--pagella-accent) focus:outline-none"
                />
              </div>
              <input
                ref={titleInputRef}
                value={item.title}
                maxLength={120}
                aria-label={t("mord.merge.chapterTitleAria")}
                title={t("mord.merge.editTitle")}
                onChange={(e) => onUpdateChapter(item.id, { title: e.target.value })}
                onBlur={() => {
                  if (!item.title.trim()) onUpdateChapter(item.id, { title: t("mord.merge.defaultChapter") });
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                className="flex-1 min-w-0 w-full h-5.5 px-1.5 rounded-(--pagella-radius-sm) border border-transparent hover:border-(--border-subtle) bg-transparent focus:bg-(--surface-0) focus:border-(--pagella-accent) text-[12px] font-medium text-(--text-primary) focus:outline-none"
              />
            </div>
            <div
              className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                title={t("mord.merge.moveUp")}
                disabled={index === 0}
                onClick={() => onMove(index, -1)}
                className="w-5.5 h-5.5 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) disabled:opacity-25 cursor-pointer"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                title={t("mord.merge.moveDown")}
                disabled={index === total - 1}
                onClick={() => onMove(index, 1)}
                className="w-5.5 h-5.5 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) disabled:opacity-25 cursor-pointer"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
              <button
                type="button"
                title={t("mord.merge.remove")}
                onClick={() => onRemove(item.id)}
                className="w-5.5 h-5.5 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-rose-500 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-1.5 min-w-0">
              <GripVertical className="w-3 h-3 text-(--text-secondary) shrink-0" />
              <span className="text-[11px] font-mono text-(--text-secondary) w-4 shrink-0 text-right">
                {index + 1}
              </span>
              <span title={item.path} className="text-[12px] text-(--text-primary) truncate">
                {label}
              </span>
            </div>
            <div
              className="flex items-center gap-0.5 shrink-0"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                title={t("mord.merge.insertChapterAbove")}
                onClick={(e) => {
                  e.stopPropagation();
                  onInsertChapter(item.id);
                }}
                className="h-5.5 px-1.5 rounded-(--pagella-radius-sm) border border-dashed border-(--border-subtle) text-[10.5px] text-(--text-secondary) hover:text-(--text-primary) hover:border-(--border-subtle) hover:bg-(--pagella-accent-fill) inline-flex items-center gap-0.5 cursor-pointer shrink-0 transition-colors"
              >
                <Plus className="w-2.5 h-2.5" />
                <span>{t("mord.merge.insertChapter")}</span>
              </button>
              <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                <button
                  type="button"
                  title={t("mord.merge.moveUp")}
                  disabled={index === 0}
                  onClick={() => onMove(index, -1)}
                  className="w-5.5 h-5.5 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) disabled:opacity-25 cursor-pointer"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title={t("mord.merge.moveDown")}
                  disabled={index === total - 1}
                  onClick={() => onMove(index, 1)}
                  className="w-5.5 h-5.5 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) disabled:opacity-25 cursor-pointer"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title={t("mord.merge.remove")}
                  onClick={() => onRemove(item.id)}
                  className="w-5.5 h-5.5 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-rose-500 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    );
  }
);

export const MergeExportModal: React.FC<MergeExportModalProps> = ({
  open,
  workspaceTrees,
  tabs,
  activeDocPath,
  isConverting,
  onClose,
  onConfirmMerge,
}) => {
  const { t, locale } = useI18n();
  const { combinedTrees, allFilePaths, nameByPath } = useMemo(() => {
    const paths: string[] = [];
    const seen = new Set<string>();
    const names = new Map<string, string>();
    const collect = (node: WorkspaceNode) => {
      if (!node.is_dir) {
        const key = folderKey(node.path);
        if (!seen.has(key)) {
          seen.add(key);
          paths.push(node.path);
          names.set(key, node.name);
        }
        return;
      }
      for (const ch of node.children) collect(ch);
    };
    for (const root of workspaceTrees) collect(root);

    const extraTabs: WorkspaceNode[] = [];
    for (const t of tabs) {
      if (t.path && !t.isVirtual && !seen.has(folderKey(t.path))) {
        const key = folderKey(t.path);
        seen.add(key);
        paths.push(t.path);
        names.set(key, t.name);
        extraTabs.push({
          path: t.path,
          name: t.name,
          is_dir: false,
          ext: t.ext,
          children: [],
        });
      }
    }

    const trees = [...workspaceTrees];
    if (extraTabs.length > 0) {
      trees.push({
        path: "__opened_tabs__",
        name: t("mord.merge.openedDocs"),
        is_dir: true,
        children: extraTabs,
      });
    }
    return { combinedTrees: trees, allFilePaths: paths, nameByPath: names };
  }, [workspaceTrees, tabs, locale, t]);

  const [exportItems, setExportItems] = useState<MergeExportItem[]>([]);
  const [pendingFocusChapterId, setPendingFocusChapterId] = useState<string | null>(null);
  const chapterSeqRef = useRef(1);
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [pageBreakBetweenFiles, setPageBreakBetweenFiles] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const busy = submitting || isConverting;
  const initialized = useRef(false);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [leftPanePct, setLeftPanePct] = useState(52);
  const splitBodyRef = React.useRef<HTMLDivElement | null>(null);
  const leftPaneRef = React.useRef<HTMLDivElement | null>(null);

  const handleSplitterPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget;
    const pointerId = e.pointerId;
    const container = splitBodyRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    let latestPct = leftPanePct;
    let rafId: number | null = null;
    try {
      target.setPointerCapture(pointerId);
    } catch {}

    const onMove = (ev: PointerEvent) => {
      const pct = Math.min(74, Math.max(28, ((ev.clientX - rect.left) / rect.width) * 100));
      latestPct = Math.round(pct * 10) / 10;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (leftPaneRef.current) {
          leftPaneRef.current.style.width = `${latestPct}%`;
        }
      });
    };

    const onUp = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      try {
        if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
      } catch {}
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setLeftPanePct(latestPct);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }, [leftPanePct]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  useEffect(() => {
    if (!open) {
      initialized.current = false;
      setActiveDragId(null);
      return;
    }
    if (initialized.current) return;
    initialized.current = true;
    setSearchQuery("");
    chapterSeqRef.current = 1;
    setPendingFocusChapterId(null);
    const initialPaths =
      allFilePaths.length > 0 ? allFilePaths : activeDocPath ? [activeDocPath] : [];
    setExportItems(
      initialPaths.map((path) => ({
        id: `file:${folderKey(path)}`,
        kind: "file" as const,
        path,
      }))
    );
  }, [open, allFilePaths, activeDocPath]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  const selectedPaths = useMemo(
    () =>
      exportItems
        .filter((item): item is Extract<MergeExportItem, { kind: "file" }> => item.kind === "file")
        .map((item) => item.path),
    [exportItems]
  );
  const chapterCount = useMemo(
    () => exportItems.filter((item) => item.kind === "chapter").length,
    [exportItems]
  );
  const selectedSet = useMemo(
    () =>
      new Set(
        exportItems
          .filter((item): item is Extract<MergeExportItem, { kind: "file" }> => item.kind === "file")
          .map((item) => folderKey(item.path))
      ),
    [exportItems]
  );

  const filteredTrees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return combinedTrees;
    return combinedTrees
      .map((root) => filterTreeByQuery(root, q))
      .filter((r): r is WorkspaceNode => r !== null);
  }, [combinedTrees, searchQuery]);

  const togglePath = useCallback((path: string) => {
    const id = `file:${folderKey(path)}`;
    setExportItems((prev) =>
      prev.some((item) => item.id === id)
        ? prev.filter((item) => item.id !== id)
        : [...prev, { id, kind: "file" as const, path }]
    );
  }, []);

  const toggleDirNode = useCallback(
    (dirNode: WorkspaceNode) => {
      const leaves: string[] = [];
      collectLeafPaths(dirNode, leaves);
      if (leaves.length === 0) return;
      const allChecked = leaves.every((p) => selectedSet.has(folderKey(p)));
      setExportItems((prev) => {
        if (allChecked) {
          const drop = new Set(leaves.map((p) => folderKey(p)));
          return prev.filter(
            (item) => item.kind === "chapter" || !drop.has(folderKey(item.path))
          );
        }
        const existing = new Set(
          prev
            .filter((item) => item.kind === "file")
            .map((item) => `file:${folderKey(item.path)}`)
        );
        const additions = leaves
          .filter((p) => !existing.has(`file:${folderKey(p)}`))
          .map((path) => ({
            id: `file:${folderKey(path)}`,
            kind: "file" as const,
            path,
          }));
        return additions.length > 0 ? [...prev, ...additions] : prev;
      });
    },
    [selectedSet]
  );

  const selectAllPaths = useCallback(() => {
    setExportItems((prev) => {
      const existing = new Set(
        prev
          .filter((item) => item.kind === "file")
          .map((item) => `file:${folderKey(item.path)}`)
      );
      const additions = allFilePaths
        .filter((p) => !existing.has(`file:${folderKey(p)}`))
        .map((path) => ({
          id: `file:${folderKey(path)}`,
          kind: "file" as const,
          path,
        }));
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
  }, [allFilePaths]);

  const clearAllFiles = useCallback(() => {
    setExportItems((prev) => prev.filter((item) => item.kind !== "file"));
  }, []);

  const moveItem = useCallback((idx: number, delta: number) => {
    setExportItems((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      return arrayMove(prev, idx, target);
    });
  }, []);

  const removeItem = useCallback((id: string) => {
    setExportItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const insertChapterBefore = useCallback((beforeId: string) => {
    const id = `chapter:${chapterSeqRef.current++}`;
    setExportItems((prev) => {
      const idx = prev.findIndex((item) => item.id === beforeId);
      if (idx < 0) return prev;
      const next = [...prev];
      next.splice(idx, 0, { id, kind: "chapter", title: t("mord.merge.defaultChapter"), level: 1 });
      return next;
    });
    setPendingFocusChapterId(id);
  }, [t]);

  const updateChapter = useCallback(
    (id: string, patch: { title?: string; level?: number }) => {
      setExportItems((prev) =>
        prev.map((item) => {
          if (item.id !== id || item.kind !== "chapter") return item;
          return {
            ...item,
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.level !== undefined
              ? { level: Math.min(6, Math.max(1, Math.round(patch.level))) }
              : {}),
          };
        })
      );
    },
    []
  );

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragId(String(event.active.id));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      setExportItems((prev) => {
        const oldIdx = prev.findIndex((item) => item.id === String(active.id));
        const newIdx = prev.findIndex((item) => item.id === String(over.id));
        if (oldIdx < 0 || newIdx < 0) return prev;
        return arrayMove(prev, oldIdx, newIdx);
      });
    }
    setActiveDragId(null);
  };

  const handleDragCancel = () => {
    setActiveDragId(null);
  };

  const activeDragItem = activeDragId
    ? exportItems.find((item) => item.id === activeDragId) || null
    : null;
  const activeDragIndex = activeDragItem
    ? exportItems.findIndex((item) => item.id === activeDragItem.id)
    : -1;
  const activeDragLabel = activeDragItem
    ? activeDragItem.kind === "chapter"
      ? activeDragItem.title.trim() || t("mord.merge.defaultChapter")
      : nameByPath.get(folderKey(activeDragItem.path)) ||
        activeDragItem.path.split(/[\\/]/).pop() ||
        activeDragItem.path
    : "";

  const renderTreeNode = (node: WorkspaceNode, depth: number): React.ReactNode => {
    if (node.is_dir) {
      const leaves: string[] = [];
      collectLeafPaths(node, leaves);
      if (leaves.length === 0) return null;
      const checkedCount = leaves.filter((p) => selectedSet.has(folderKey(p))).length;
      const allChecked = checkedCount === leaves.length;
      const someChecked = checkedCount > 0 && !allChecked;
      const isCollapsed = !searchQuery.trim() && Boolean(collapsedDirs[node.path]);

      return (
        <div key={node.path}>
          <div
            style={{ paddingLeft: `${depth * 14 + 6}px` }}
            className="h-7.5 pr-2 rounded-(--pagella-radius-sm) flex items-center gap-1.5 hover:bg-(--pagella-accent-fill) transition-colors"
          >
            <button
              type="button"
              onClick={() =>
                setCollapsedDirs((prev) => ({ ...prev, [node.path]: !prev[node.path] }))
              }
              className="w-4 h-4 flex items-center justify-center text-(--text-secondary) hover:text-(--text-primary) cursor-pointer shrink-0"
            >
              {isCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => toggleDirNode(node)}
              className={`w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                allChecked || someChecked
                  ? "bg-(--pagella-primary) border-(--pagella-accent) text-(--pagella-on-primary)"
                  : "border-(--border-subtle) bg-transparent"
              }`}
            >
              {allChecked ? (
                <Check className="w-2.5 h-2.5 stroke-[2.5]" />
              ) : someChecked ? (
                <Minus className="w-2.5 h-2.5 stroke-[2.5]" />
              ) : null}
            </button>
            <button
              type="button"
              onClick={() =>
                setCollapsedDirs((prev) => ({ ...prev, [node.path]: !prev[node.path] }))
              }
              className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
            >
              {isCollapsed ? (
                <Folder className="w-3.5 h-3.5 text-(--text-secondary) shrink-0" />
              ) : (
                <FolderOpen className="w-3.5 h-3.5 text-(--text-secondary) shrink-0" />
              )}
              <span className="text-[12px] font-medium text-(--text-primary) truncate">
                {node.name}
              </span>
              <span className="text-[10.5px] font-mono text-(--text-secondary) ml-auto shrink-0">
                {checkedCount}/{leaves.length}
              </span>
            </button>
          </div>
          {!isCollapsed && (
            <div className="space-y-(--pagella-list-gap) not-empty:pt-(--pagella-list-gap)">
              {node.children.map((ch) => renderTreeNode(ch, depth + 1))}
            </div>
          )}
        </div>
      );
    }

    const checked = selectedSet.has(folderKey(node.path));
    return (
      <button
        key={node.path}
        type="button"
        title={node.path}
        onClick={() => togglePath(node.path)}
        style={{ paddingLeft: `${depth * 14 + 24}px` }}
        className={`w-full h-7.5 pr-2 rounded-(--pagella-radius-sm) flex items-center gap-2 text-left transition-colors cursor-pointer ${
          checked
            ? "text-(--text-primary) hover:bg-(--pagella-accent-fill)"
            : "text-(--text-secondary) hover:bg-(--pagella-accent-fill)"
        }`}
      >
        <span
          className={`w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center shrink-0 transition-colors ${
            checked
              ? "bg-(--pagella-primary) border-(--pagella-accent) text-(--pagella-on-primary)"
              : "border-(--border-subtle) bg-transparent"
          }`}
        >
          {checked && <Check className="w-2.5 h-2.5 stroke-[2.5]" />}
        </span>
        <FileText className="w-3.5 h-3.5 text-(--text-secondary) shrink-0" />
        <span className="text-[12px] truncate">{node.name}</span>
      </button>
    );
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.13 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busy) onClose();
          }}
          className="fixed inset-0 z-[9995] bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={t("mord.contrib.mergeExport")}
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 4 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className="w-[90vw] max-w-[960px] h-[78vh] min-h-[540px] max-h-[820px] rounded-(--pagella-radius-lg) border border-(--border-subtle) bg-(--surface-0) shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="h-11 px-4 border-b border-(--border-subtle) flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Layers className="w-4 h-4 text-(--text-secondary) shrink-0" />
                <h2 className="text-[13.5px] font-semibold text-(--text-primary) truncate">
                  {t("mord.contrib.mergeExport")}
                </h2>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="w-6.5 h-6.5 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Resizable Two-pane body: Left collapsible tree picker | Draggable Splitter | Right compact drag-sortable list */}
            <div
              ref={splitBodyRef}
              className="flex-1 min-h-0 flex overflow-hidden relative"
            >
              {/* Left: Search + Collapsible Directory Tree */}
              <div
                ref={leftPaneRef}
                style={{ width: `${leftPanePct}%` }}
                className="shrink-0 flex flex-col min-w-0 min-h-0 bg-(--surface-1)"
              >
                <div className="h-9 px-3 border-b border-(--border-subtle) flex items-center gap-2 shrink-0">
                  <Search className="w-3.5 h-3.5 text-(--text-secondary) shrink-0" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t("mord.merge.filterPlaceholder")}
                    className="flex-1 min-w-0 bg-transparent text-[12px] text-(--text-primary) placeholder:text-(--text-secondary) focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="text-(--text-secondary) hover:text-(--text-primary) cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  <div className="flex items-center gap-1.5 text-[11px] shrink-0 pl-1 border-l border-(--border-subtle)">
                    <button
                      type="button"
                      onClick={selectAllPaths}
                      className="text-(--text-secondary) hover:text-(--text-primary) cursor-pointer"
                    >
                      {t("mord.merge.selectAll")}
                    </button>
                    <button
                      type="button"
                      onClick={clearAllFiles}
                      className="text-(--text-secondary) hover:text-(--text-primary) cursor-pointer"
                    >
                      {t("mord.merge.clear")}
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-2 space-y-0.5 select-none">
                  {filteredTrees.length === 0 ? (
                    <div className="px-3 py-10 text-center text-[12px] text-(--text-secondary)">
                      {allFilePaths.length === 0
                        ? t("mord.merge.emptyWorkspace")
                        : t("mord.merge.noMatch")}
                    </div>
                  ) : (
                    filteredTrees.map((root) => renderTreeNode(root, 0))
                  )}
                </div>
              </div>

              {/* Draggable Middle Splitter */}
              <div
                onPointerDown={handleSplitterPointerDown}
                title={t("mord.merge.resizeWidth")}
                className="group relative z-10 w-px shrink-0 cursor-col-resize select-none bg-(--surface-2) transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-(--pagella-accent-fill) active:bg-(--pagella-accent-fill) before:content-[''] before:pointer-events-none before:absolute before:inset-y-0 before:-left-px before:-right-px before:bg-(--surface-2) before:opacity-0 before:transition-opacity before:duration-200 before:ease-[cubic-bezier(0.22,1,0.36,1)] hover:before:opacity-100 active:before:opacity-100 after:content-[''] after:absolute after:inset-y-0 after:-left-[5px] after:-right-[5px] after:z-20 after:cursor-col-resize"
              />

              {/* Right: Compact Sortable Queue */}
              <div className="flex-1 min-w-0 flex flex-col min-h-0 bg-(--surface-0)">
                <div className="h-9 px-3 border-b border-(--border-subtle) flex items-center justify-between shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[11.5px] font-medium text-(--text-secondary)">
                      {t("mord.merge.exportOrder")}
                      <span className="ml-1.5 font-mono text-(--text-secondary)">
                        {exportItems.length}
                      </span>
                    </span>
                    {chapterCount > 0 && (
                      <span className="text-[10.5px] text-(--text-secondary) whitespace-nowrap">
                        {t("mord.merge.chapterCount", { count: chapterCount })}
                      </span>
                    )}
                  </div>
                  {exportItems.length > 1 && (
                    <span className="text-[10.5px] text-(--text-secondary)">{t("mord.merge.dragToReorder")}</span>
                  )}
                </div>
                <div className="flex-1 overflow-y-auto p-2 select-none">
                  {exportItems.length === 0 ? (
                    <div className="px-3 py-10 text-center text-[12px] text-(--text-secondary)">
                      {t("mord.merge.emptyQueueHint")}
                    </div>
                  ) : (
                    <>
                      <DndContext
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        modifiers={[restrictToVerticalAxis]}
                        onDragStart={handleDragStart}
                        onDragEnd={handleDragEnd}
                        onDragCancel={handleDragCancel}
                      >
                        <SortableContext
                          items={exportItems.map((item) => item.id)}
                          strategy={verticalListSortingStrategy}
                        >
                          <div className="space-y-1">
                            {exportItems.map((item, idx) => {
                              const label =
                                item.kind === "chapter"
                                  ? item.title.trim() || t("mord.merge.defaultChapter")
                                  : nameByPath.get(folderKey(item.path)) ||
                                    item.path.split(/[\\/]/).pop() ||
                                    item.path;
                              return (
                                <SortableMergeCard
                                  key={item.id}
                                  item={item}
                                  index={idx}
                                  total={exportItems.length}
                                  label={label}
                                  autoFocusTitle={item.id === pendingFocusChapterId}
                                  onMove={moveItem}
                                  onRemove={removeItem}
                                  onInsertChapter={insertChapterBefore}
                                  onUpdateChapter={updateChapter}
                                />
                              );
                            })}
                          </div>
                        </SortableContext>

                        {createPortal(
                          <DragOverlay
                            dropAnimation={DROP_ANIMATION}
                            modifiers={[restrictToVerticalAxis]}
                            zIndex={10000}
                          >
                            {activeDragItem ? (
                              <div
                                className={`h-8 px-2 rounded-(--pagella-radius-sm) border shadow-lg flex items-center gap-1.5 cursor-grabbing select-none ${
                                  activeDragItem.kind === "chapter"
                                    ? "border-dashed border-(--border-subtle) bg-(--surface-2)"
                                    : "border-(--border-subtle) bg-(--surface-0)"
                                }`}
                              >
                                <GripVertical className="w-3 h-3 text-(--text-secondary) shrink-0" />
                                <span className="text-[11px] font-mono text-(--text-secondary) w-4 shrink-0 text-right">
                                  {activeDragIndex >= 0 ? activeDragIndex + 1 : ""}
                                </span>
                                {activeDragItem.kind === "chapter" && (
                                  <>
                                    <Heading className="w-3.5 h-3.5 text-(--text-secondary) shrink-0" />
                                    <span className="text-[10px] font-mono text-(--text-secondary) shrink-0">
                                      H{activeDragItem.level}
                                    </span>
                                  </>
                                )}
                                <span className="text-[12px] font-medium text-(--text-primary) truncate">
                                  {activeDragLabel}
                                </span>
                              </div>
                            ) : null}
                          </DragOverlay>,
                          document.body
                        )}
                      </DndContext>
                      {selectedPaths.length === 0 && (
                        <div className="px-2 pt-2 text-[11px] text-(--text-secondary)">
                          {t("mord.merge.needOneFile")}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Monochrome Footer */}
            <div className="px-4 py-2.5 border-t border-(--border-subtle) bg-(--surface-1) flex items-center justify-between gap-4 flex-wrap shrink-0">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  role="switch"
                  aria-checked={pageBreakBetweenFiles}
                  onClick={() => setPageBreakBetweenFiles((v) => !v)}
                  className="inline-flex items-center gap-2 text-[12px] text-(--text-secondary) hover:text-(--text-primary) cursor-pointer select-none transition-colors"
                >
                  <span
                    className="pagella-switch-track relative w-7.5 h-4 rounded-full transition-colors shrink-0"
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-3 h-3 rounded-full transition-transform ${
                        pageBreakBetweenFiles
                          ? "translate-x-3.5"
                          : "translate-x-0"
                      }`}
                    />
                  </span>
                  <span>{t("mord.merge.pageBreakBetweenFiles")}</span>
                </button>


              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={onClose}
                  className="h-7.5 px-3 rounded-(--pagella-radius-sm) border border-(--border-subtle) text-[12px] text-(--text-secondary) hover:bg-(--pagella-accent-fill) cursor-pointer transition-colors"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  disabled={busy || selectedPaths.length === 0}
                  onClick={async () => {
                    setSubmitting(true);
                    try {
                      const proceeded = await onConfirmMerge({
                        items: exportItems,
                        pageBreakBetweenFiles,
                      });
                      if (proceeded) onClose();
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className="h-7.5 px-3.5 rounded-(--pagella-radius-sm) pagella-primary disabled:opacity-35 text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  {busy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{t("mord.toolbar.exportWord")}</span>
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
