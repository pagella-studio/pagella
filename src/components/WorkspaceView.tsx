import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AnimatePresence, motion } from "motion/react";
import { EditorView } from "@codemirror/view";
import type { CompletionSource } from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext, horizontalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS as DndCSS } from "@dnd-kit/utilities";
import {
  FileUp,
  Columns2,
  Columns3,
  Plus,
  Puzzle,
  Square,
  X,
  FileText,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import type {
  AppSettings,
  EditorTab,
  MdToWordRules,
  PluginContextMenuItem,
  PluginEditorCommand,
  PluginRibbonButton,
  PluginRibbonTab,
  PluginStatusBarItem,
  ViewMode,
  WorkspaceNode,
  WorkspacePaneCount,
} from "../types";
import { commandShortcuts, findSingleShortcutCommand, isBrowserReloadShortcut } from "../plugins/shortcuts";
import { createShortcutSequenceHandler } from "../plugins/shortcutSequences";
import { smoothScrollEditorToLine } from "../utils/editorScroll";
import { useWorkspaceDocuments } from "../documents/workspaceDocuments";
import { PluginDomHost } from "./PluginDomHost";
import { closeWorkspaceWindow, detachedGroupHost, DetachedWorkspaceWindow, DockedWorkspaceContent, openWorkspaceWindow, withoutGroupTab, WORKSPACE_DOCK_SIDES, WorkspaceDockStrip, workspaceWindowLabel, type DetachedTabDrag, type DetachedWorkspaceGroups, type WorkspaceDockSide } from "./WorkspaceDock";
import type { EditorPanelContribution, WorkspaceMenuItem, EditorSection, EditorToolContext, EditorToolContribution, EditorToolRequest, WorkspaceEditorSurface, WorkspaceTabContribution, WorkspaceTabViews } from "../plugins/workspaceTabs";
import { useI18n } from "../i18n";
import { RuleRibbon } from "./RuleRibbon";

interface WorkspaceViewProps {
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  panelCount: WorkspacePaneCount;
  onChangePanelCount: (count: WorkspacePaneCount) => void;
  paneWidths: number[];
  onChangePaneWidths: (widths: number[]) => void;
  previewPanelId: string;
  focusWorkspaceTab?: { id?: string; filePath?: string; side?: "other"; nonce: number } | null;
  previewPanelOrder: string[];
  onChangePreviewPanel: (id: string) => void;
  onReorderPreviewPanels: (ids: string[]) => void;
  onSelectEditorTab: (tabId: string) => void;
  onCloseEditorTab: (tabId: string) => void;
  onCloseOtherTabs: (tabId: string) => void;
  onCloseRightTabs: (tabId: string) => void;
  onCloseAllTabs: () => void;
  onCreateNewTab: () => void;
  onReorderEditorTabs: (fromId: string, toId: string) => void;
  editorPanelWidth: number;
  onResizeEditorPanel: (widthPx: number) => void;
  isDragging: boolean;
  activeMdPreset: MdToWordRules;
  availableFonts: string[];
  availableMathFonts: string[];
  settings: AppSettings;
  isDarkUi: boolean;
  onUpdateMdPreset: (updated: MdToWordRules) => void;
  workspaceTrees: WorkspaceNode[];
  ribbonGroupWidths: Record<string, number>;
  ribbonLocked: boolean;
  onRibbonLockedChange: (locked: boolean) => void;
  onResizeRibbonGroup: (key: string, widthPx: number | undefined) => void;
  sourceJump?: {line:number} | null;
  editorViewRef: React.MutableRefObject<EditorView | null>;
  enabledCoreIds?: Set<string>;
  pluginRibbonTabs?: PluginRibbonTab[];
  pluginButtons?: PluginRibbonButton[];
  pluginEditorCommands?: PluginEditorCommand[];
  pluginEditorMenuItems?: PluginContextMenuItem[];
  pluginStatusBarItems?: PluginStatusBarItem[];
  pluginWorkspaceTabs: WorkspaceTabContribution[];
  workspaceActive: boolean;
  pluginEditorPanels: EditorPanelContribution[];
  pluginEditorTools: EditorToolContribution[];
  editorToolRequest?: EditorToolRequest;
  pluginEditorExtensions?: Extension[];
  pluginEditorCompletionSources: CompletionSource[];
}

function SortablePreviewTab({ id, label, domId, panelId, selected, side, onSelect, onClose, onDetach, onTrackPointer }: {
  id: string;
  label: string;
  domId: string;
  panelId: string;
  selected: boolean;
  side: WorkspaceDockSide;
  onSelect: (id: string) => void;
  onClose?: () => void;
  onDetach: (event: React.MouseEvent) => void;
  onTrackPointer: (event: React.PointerEvent) => void;
}) {
  const { t } = useI18n();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, data: { side } });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: isDragging ? undefined : DndCSS.Translate.toString(transform),
        transition,
        zIndex: isDragging ? 20 : undefined,
      }}
      {...attributes}
      {...listeners}
      id={domId}
      role="tab"
      aria-selected={selected}
      data-main-dock-tab={id}
      aria-controls={panelId}
      tabIndex={selected ? 0 : -1}
      title={label}
      onClick={() => onSelect(id)}
      onDoubleClick={onDetach}
      onPointerDownCapture={(event) => {
        if (!(event.target instanceof Element && event.target.closest("[data-tab-close]"))) {
          onTrackPointer(event);
        }
      }}
      onAuxClick={(event) => {
        if (onClose && event.button === 1) {
          event.preventDefault();
          onClose();
        }
      }}
      className={`workspace-tab group relative flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-t-[10px] border border-transparent ${onClose ? "pl-3 pr-1.5" : "px-3"} min-w-[92px] max-w-[190px] cursor-pointer touch-none transition-colors duration-150 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-400/70 dark:focus-visible:ring-zinc-500 ${
        isDragging
          ? "workspace-tab-active text-zinc-900 opacity-90 shadow-lg dark:text-zinc-100"
          : selected
          ? "workspace-tab-active text-zinc-900 dark:text-zinc-100"
          : "text-zinc-500 hover:bg-zinc-200/55 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-[#242427] dark:hover:text-zinc-200"
      }`}
    >
      <span className="truncate text-[12px]">{label}</span>
      {onClose && (
        <button
          type="button"
          data-tab-close
          tabIndex={-1}
          title={t("common.close")}
          aria-label={`${t("common.close")} ${label}`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onClose();
          }}
          className="w-4.5 h-4.5 rounded-full flex items-center justify-center shrink-0 text-zinc-400 transition-all hover:bg-zinc-200/80 dark:hover:bg-zinc-700/80 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
        >
          <X className={`w-3 h-3 transition-opacity ${selected ? "opacity-60 group-hover:opacity-100" : "opacity-0 group-hover:opacity-100"}`} />
        </button>
      )}
    </div>
  );
}

interface SortableEditorTabProps {
  tab: EditorTab;
  dockKey: string;
  side: WorkspaceDockSide;
  isActive: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onContextMenu: (e: React.MouseEvent, tab: EditorTab) => void;
  onDetach: (event: React.MouseEvent) => void;
  onTrackPointer: (event: React.PointerEvent) => void;
}

const SortableEditorTab: React.FC<SortableEditorTabProps> = ({
  tab,
  dockKey,
  side,
  isActive,
  onSelect,
  onClose,
  onContextMenu,
  onDetach,
  onTrackPointer,
}) => {
  const { t } = useI18n();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: dockKey,
    data: { side },
  });

  const style: React.CSSProperties = {
    transform: isDragging ? undefined : DndCSS.Translate.toString(transform),
    transition,
    willChange: isDragging ? "transform" : undefined,
    zIndex: isDragging ? 20 : undefined,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      role="tab"
      aria-selected={isActive}
      tabIndex={isActive ? 0 : -1}
      data-tab-id={tab.id}
      data-main-dock-tab={dockKey}
      onClick={() => onSelect(tab.id)}
      onDoubleClick={onDetach}
      onPointerDownCapture={(event) => {
        if (!(event.target instanceof Element && event.target.closest("button"))) onTrackPointer(event);
      }}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          onClose(tab.id);
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(e, tab);
      }}
      title={tab.path || tab.name}
      className={`workspace-tab group relative flex h-9 items-center gap-1.5 rounded-t-[10px] border border-transparent pl-2.5 pr-1.5 max-w-[200px] min-w-[92px] shrink-0 cursor-pointer touch-none transition-colors duration-150 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-400/70 dark:focus-visible:ring-zinc-500 ${
        isDragging
          ? "workspace-tab-active text-zinc-900 opacity-90 shadow-lg dark:text-zinc-100"
          : isActive
          ? "workspace-tab-active text-zinc-900 dark:text-zinc-100"
          : "text-zinc-500 hover:bg-zinc-200/55 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-[#242427] dark:hover:text-zinc-200"
      }`}
    >
      <FileText
        className={`w-3.5 h-3.5 shrink-0 ${
          isActive ? "text-zinc-700 dark:text-zinc-200" : "text-zinc-400 dark:text-zinc-500"
        }`}
      />
      <span className="text-[12px] truncate flex-1">{tab.name}</span>
      <button
        type="button"
        title={isActive ? t("dock.closeActiveTab") : t("common.close")}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onClose(tab.id);
        }}
        className="w-4.5 h-4.5 rounded-full flex items-center justify-center shrink-0 text-zinc-400 transition-colors hover:bg-zinc-200/80 dark:hover:bg-zinc-700/80 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
      >
        {tab.dirty ? (
          <>
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 group-hover:hidden" />
            <X className="w-3 h-3 hidden group-hover:block" />
          </>
        ) : (
          <X className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
        )}
      </button>
    </div>
  );
};

type WorkspaceTabItem = { contribution: WorkspaceTabContribution } & (
  | { key: string; label: string; editor: EditorTab; preview?: never }
  | { key: string; label: string; preview: string; editor?: never }
);

type DockDropTarget = { kind: "tab"; side: WorkspaceDockSide; windowId?: string; before?: string };
type SplitRightDropTarget = { kind: "split-right"; windowId?: string };
type PaneDropTarget = { kind: "pane"; side: WorkspaceDockSide; windowId?: string };
type WorkspaceDropTarget = DockDropTarget | SplitRightDropTarget | PaneDropTarget;
type DropPreview =
  | { key: string; windowId?: string; kind: "split-right" }
  | { key: string; windowId?: string; kind: "pane"; side: WorkspaceDockSide };
type DetachedWindows = Record<string, DetachedWorkspaceGroups>;

const MIN_PANE_PCT = 15;
const DEFAULT_TWO_PANE_WIDTHS: [number, number] = [48, 52];
const DEFAULT_THREE_PANE_WIDTHS: [number, number, number] = [100 / 3, 100 / 3, 100 / 3];

function clampPaneWidth(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function normalizeTwoWidths(widths: number[]): [number, number] {
  const first = Number.isFinite(widths[0]) ? widths[0] : DEFAULT_TWO_PANE_WIDTHS[0];
  const clamped = clampPaneWidth(first, MIN_PANE_PCT, 100 - MIN_PANE_PCT);
  return [clamped, 100 - clamped];
}

function normalizeThreeWidths(widths: number[]): [number, number, number] {
  const a = Number.isFinite(widths[0]) && widths[0] > 0 ? widths[0] : DEFAULT_THREE_PANE_WIDTHS[0];
  const b = Number.isFinite(widths[1]) && widths[1] > 0 ? widths[1] : DEFAULT_THREE_PANE_WIDTHS[1];
  const c = Number.isFinite(widths[2]) && widths[2] > 0 ? widths[2] : DEFAULT_THREE_PANE_WIDTHS[2];
  const sum = a + b + c;
  if (!sum) return [...DEFAULT_THREE_PANE_WIDTHS];
  let w0 = Math.max(MIN_PANE_PCT, (a / sum) * 100);
  let w1 = Math.max(MIN_PANE_PCT, (b / sum) * 100);
  let w2 = Math.max(MIN_PANE_PCT, (c / sum) * 100);
  const total = w0 + w1 + w2;
  w0 = (w0 / total) * 100;
  w1 = (w1 / total) * 100;
  w2 = 100 - w0 - w1;
  return [w0, w1, w2];
}

function getActiveSides(count: WorkspacePaneCount): readonly WorkspaceDockSide[] {
  return count === 3 ? ["left", "middle", "right"] : count === 2 ? ["left", "right"] : ["left"];
}

function sameDockOrder(
  a: Record<WorkspaceDockSide, string[]>,
  b: Record<WorkspaceDockSide, string[]>,
) {
  return WORKSPACE_DOCK_SIDES.every((side) =>
    a[side].length === b[side].length && a[side].every((key, index) => key === b[side][index]),
  );
}

function getDetachedTabLocation(windows: DetachedWindows, key: string) {
  for (const [windowId, workspace] of Object.entries(windows)) {
    for (const side of WORKSPACE_DOCK_SIDES) {
      if (workspace[side]?.tabs.includes(key)) return { windowId, side };
    }
  }
  return undefined;
}

function resolveSideForCount(side: WorkspaceDockSide, count: WorkspacePaneCount): WorkspaceDockSide {
  if (count === 1) return "left";
  if (count === 2 && side === "middle") return "right";
  return side;
}

const editorDockKey = (tab: EditorTab) => `editor:${tab.dockId ?? tab.id}`;
const previewDockKey = (id: string) => `preview:${id}`;

export const WorkspaceView: React.FC<WorkspaceViewProps> = React.memo(({
  viewMode,
  onChangeViewMode,
  panelCount,
  onChangePanelCount,
  paneWidths,
  onChangePaneWidths,
  previewPanelId,
  focusWorkspaceTab,
  previewPanelOrder,
  onChangePreviewPanel,
  onReorderPreviewPanels,
  onSelectEditorTab,
  onCloseEditorTab,
  onCloseOtherTabs,
  onCloseRightTabs,
  onCloseAllTabs,
  onCreateNewTab,
  onReorderEditorTabs,
  editorPanelWidth,
  onResizeEditorPanel,
  isDragging,
  activeMdPreset,
  availableFonts,
  availableMathFonts,
  settings,
  isDarkUi,
  onUpdateMdPreset,
  workspaceTrees,
  ribbonGroupWidths,
  ribbonLocked,
  onRibbonLockedChange,
  onResizeRibbonGroup,
  sourceJump,
  editorViewRef,
  pluginRibbonTabs = [],
  pluginButtons = [],
  pluginEditorCommands = [],
  pluginEditorMenuItems = [],
  pluginStatusBarItems = [],
  pluginWorkspaceTabs,
  workspaceActive,
  pluginEditorPanels,
  pluginEditorTools,
  editorToolRequest,
  pluginEditorExtensions = [],
  pluginEditorCompletionSources,
}) => {
  const { t, locale } = useI18n();
  const { tabs, active: activeDoc, open: onOpenFilePath } = useWorkspaceDocuments();
  const activeTabId = activeDoc?.id || "";
  const sourceMarkdown = activeDoc?.content ?? "";
  const loadingSource = Boolean(activeDoc?.loading);
  const documentContribution = pluginWorkspaceTabs.find((tab) => tab.scope === "document");
  const [openedOnDemandIds, setOpenedOnDemandIds] = useState<Set<string>>(() => new Set());
  const previewTabs = useMemo(() => {
    const available = pluginWorkspaceTabs.filter(
      (tab) => tab.scope === "file" || (tab.scope === "singleton" && (!tab.openOnDemand || openedOnDemandIds.has(tab.id))),
    );
    const pending = new Map(available.map((tab) => [tab.id, tab]));
    const ordered = [];
    for (const id of previewPanelOrder) {
      const tab = pending.get(id);
      if (!tab) continue;
      ordered.push(tab);
      pending.delete(id);
    }
    return [...ordered, ...pending.values()];
  }, [openedOnDemandIds, pluginWorkspaceTabs, previewPanelOrder]);
  const panelSplit = panelCount >= 2;
  const isThreePane = panelCount === 3;
  const activeSides = getActiveSides(panelCount);
  const dockId = useId();
  const [dockOrder, setDockOrder] = useState<Record<WorkspaceDockSide, string[]>>({ left: [], middle: [], right: [] });
  const [dockSelection, setDockSelection] = useState<Partial<Record<WorkspaceDockSide, string>>>({});
  const [focusedSide, setFocusedSide] = useState<WorkspaceDockSide>("left");
  const [detachedWindows, setDetachedWindows] = useState<DetachedWindows>({});
  const detachedWindowsRef = useRef(detachedWindows);
  const [leftDockHost, setLeftDockHost] = useState<HTMLDivElement | null>(null);
  const [middleDockHost, setMiddleDockHost] = useState<HTMLDivElement | null>(null);
  const [rightDockHost, setRightDockHost] = useState<HTMLDivElement | null>(null);
  const [inactiveDockHost, setInactiveDockHost] = useState<HTMLDivElement | null>(null);
  const [detachedHosts, setDetachedHosts] = useState<Record<string, HTMLDivElement>>({});
  const layoutInitializedRef = useRef(false);
  const mountedDockItems = useRef(new Set<string>());
  const viewerKeys = useRef(new Set<string>());
  useEffect(() => {
    const current = new Set(previewTabs.filter(tab => tab.scope === "file").map(tab => previewDockKey(tab.id)));
    const removed = new Set([...viewerKeys.current].filter(key => !current.has(key)));
    viewerKeys.current = current;
    if (!removed.size) return;
    for (const key of removed) mountedDockItems.current.delete(key);
    setDockOrder(prev => ({
      left: prev.left.filter(key => !removed.has(key)),
      middle: prev.middle.filter(key => !removed.has(key)),
      right: prev.right.filter(key => !removed.has(key)),
    }));
  }, [previewTabs]);
  const stopTrackingDockPointer = useRef<(() => void) | null>(null);
  const mountDetachedHost = useCallback((key: string, node: HTMLDivElement | null) => {
    setDetachedHosts((prev) => {
      if (node) return prev[key] === node ? prev : { ...prev, [key]: node };
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);
  const [externalTarget, setExternalTarget] = useState<(DockDropTarget & { key: string }) | null>(null);
  const [dropPreview, setDropPreview] = useState<DropPreview | null>(null);
  const [draggedTab, setDraggedTab] = useState<string | null>(null);
  const [draggedDetachedTab, setDraggedDetachedTab] = useState<string | null>(null);
  const [dockNotice, setDockNotice] = useState("");
  const allDockItems = useMemo<WorkspaceTabItem[]>(() => [
    ...(documentContribution ? tabs.map((editor) => ({
      key: editorDockKey(editor), label: editor.name, editor, contribution: documentContribution,
    })) : []),
    ...previewTabs.map((tab) => ({ key: previewDockKey(tab.id), label: tab.label, preview: tab.id, contribution: tab })),
  ], [tabs, previewTabs, documentContribution, locale]);
  const itemByKey = useMemo(() => new Map(allDockItems.map((item) => [item.key, item])), [allDockItems]);
  const detachedItems = useMemo(() => new Map(allDockItems.map((item) => [item.key, {
    key: item.key, label: item.label, kind: item.contribution.icon, dirty: item.editor?.dirty,
  }])), [allDockItems]);
  const detachedTabs = useMemo(() => new Set(Object.values(detachedWindows).flatMap(({ left, middle, right }) =>
    [...left.tabs, ...(middle?.tabs ?? []), ...(right?.tabs ?? [])],
  )), [detachedWindows]);
  const detachedActiveHosts = useMemo(() => {
    const hosts = new Map<string, string>();
    for (const [id, workspace] of Object.entries(detachedWindows)) {
      for (const side of WORKSPACE_DOCK_SIDES) {
        const group = workspace[side];
        if (!group) continue;
        const active = group.active && itemByKey.has(group.active) ? group.active : group.tabs.find((key) => itemByKey.has(key));
        if (active) hosts.set(active, detachedGroupHost(id, side));
      }
    }
    return hosts;
  }, [detachedWindows, itemByKey]);
  const dockedItems = useMemo(() => {
    const lists: Record<WorkspaceDockSide, WorkspaceTabItem[]> = { left: [], middle: [], right: [] };
    const placed = new Set<string>();
    for (const side of WORKSPACE_DOCK_SIDES) {
      const targetSide = resolveSideForCount(side, panelCount);
      for (const key of dockOrder[side]) {
        const item = itemByKey.get(key);
        if (!item || placed.has(key)) continue;
        lists[targetSide].push(item);
        placed.add(key);
      }
    }
    for (const item of allDockItems) {
      if (placed.has(item.key)) continue;
      const rawSide: WorkspaceDockSide = !panelSplit
        ? "left"
        : layoutInitializedRef.current
          ? item.contribution.scope === "singleton" ? item.contribution.defaultSide : focusedSide
          : item.contribution.defaultSide;
      const side = resolveSideForCount(rawSide, panelCount);
      lists[side].push(item);
      placed.add(item.key);
    }
    return lists;
  }, [allDockItems, dockOrder, focusedSide, itemByKey, panelCount, panelSplit]);
  const availableDocks = useMemo(() => ({
    left: dockedItems.left.filter(({ key }) => !detachedTabs.has(key)),
    middle: dockedItems.middle.filter(({ key }) => !detachedTabs.has(key)),
    right: dockedItems.right.filter(({ key }) => !detachedTabs.has(key)),
  }), [dockedItems, detachedTabs]);
  const leftSelected = availableDocks.left.find((item) => item.key === dockSelection.left)
    ?? availableDocks.left.find((item) => item.editor?.id === activeTabId);
  const leftActive = leftSelected ?? (
    !dockSelection.left && !activeDoc && availableDocks.middle.length === 0 && availableDocks.right.length === 0
      ? undefined
      : availableDocks.left.find((item) => item.editor) ?? availableDocks.left[0]
  );
  const middleActive = availableDocks.middle.find((item) => item.key === dockSelection.middle)
    ?? availableDocks.middle[0];
  const rightActive = availableDocks.right.find((item) => item.key === dockSelection.right)
    ?? availableDocks.right.find((item) => item.preview === previewPanelId)
    ?? availableDocks.right[0];
  const activeBySide: Record<WorkspaceDockSide, WorkspaceTabItem | undefined> = {
    left: leftActive,
    middle: middleActive,
    right: rightActive,
  };
  const closeFocusedTab = activeBySide[focusedSide]?.contribution.onClose;
  useEffect(() => {
    if (!workspaceActive || !closeFocusedTab) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.shiftKey || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key !== "w" && key !== "s") return;
      // Avoid closing or saving the Markdown document behind a read-only tab.
      event.preventDefault();
      if (key === "w") closeFocusedTab();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [closeFocusedTab, workspaceActive]);
  const activeEditorSide = WORKSPACE_DOCK_SIDES.find((side) =>
    availableDocks[side].some((item) => item.editor?.id === activeTabId),
  );
  const activeEditorItem = tabs.find((tab) => tab.id === activeTabId);
  const activeEditorDockKey = activeEditorItem ? editorDockKey(activeEditorItem) : undefined;
  const lastEditorDock = useRef("");
  useLayoutEffect(() => {
    const location = `${activeEditorSide ?? "window"}:${activeEditorDockKey ?? ""}`;
    if (lastEditorDock.current === location) return;
    lastEditorDock.current = location;
    if (activeEditorSide && activeEditorDockKey) {
      setDockSelection((prev) => prev[activeEditorSide] === activeEditorDockKey
        ? prev : { ...prev, [activeEditorSide]: activeEditorDockKey });
      setFocusedSide(activeEditorSide);
    }
  }, [activeEditorSide, activeEditorDockKey]);

  // Materialize initial placement once, then assign new tabs to the focused
  // group (single-pane mode always keeps them in the primary group).
  useLayoutEffect(() => {
    if (!layoutInitializedRef.current) {
      if (!allDockItems.length) return;
      layoutInitializedRef.current = true;
      const nextOrder: Record<WorkspaceDockSide, string[]> = {
        left: dockedItems.left.map((item) => item.key),
        middle: isThreePane ? dockedItems.middle.map((item) => item.key) : [],
        right: panelSplit ? dockedItems.right.map((item) => item.key) : [],
      };
      setDockOrder((prev) => sameDockOrder(prev, nextOrder) ? prev : nextOrder);
      if (!panelSplit) setFocusedSide("left");
      return;
    }
    const placed = new Set([...dockOrder.left, ...dockOrder.middle, ...dockOrder.right]);
    const missing = allDockItems.filter((item) => !placed.has(item.key));
    if (!missing.length) return;
    setDockOrder((prev) => {
      const next: Record<WorkspaceDockSide, string[]> = {
        left: [...prev.left],
        middle: [...prev.middle],
        right: [...prev.right],
      };
      const nextPlaced = new Set([...next.left, ...next.middle, ...next.right]);
      let changed = false;
      for (const item of missing) {
        if (nextPlaced.has(item.key)) continue;
        // Plugin/preview tabs register asynchronously after the editor shell has
        // initialized. Their first placement follows their declared default side;
        // only new document tabs join the currently focused group.
        const rawSide: WorkspaceDockSide = !panelSplit
          ? "left"
          : item.contribution.scope === "singleton" ? item.contribution.defaultSide : focusedSide;
        const targetSide = resolveSideForCount(rawSide, panelCount);
        next[targetSide].push(item.key);
        nextPlaced.add(item.key);
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [allDockItems, dockedItems, dockOrder, focusedSide, isThreePane, panelCount, panelSplit]);
  const [splitEditorKey, setSplitEditorKey] = useState<string | null | undefined>(undefined);
  const [bottomEditorKey, setBottomEditorKey] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (splitEditorKey === undefined && viewMode === "stacked" && activeEditorDockKey) {
      setSplitEditorKey(activeEditorDockKey);
    }
  }, [viewMode, splitEditorKey, activeEditorDockKey]);
  const editorSplitActive = Boolean(activeEditorSide && activeEditorDockKey && splitEditorKey === activeEditorDockKey);
  const [openEditorTool, setOpenEditorTool] = useState<{ id: string; tabId: string; variant?: string } | null>(null);
  const openEditorToolId = openEditorTool?.tabId === activeTabId ? openEditorTool.id : undefined;
  const [topEditorView, setTopEditorView] = useState<EditorView | null>(null);
  const [bottomEditorView, setBottomEditorView] = useState<EditorView | null>(null);
  const attachedEditorView = editorSplitActive && bottomEditorKey === activeEditorDockKey
    ? bottomEditorView : topEditorView;
  const editorViews = useMemo(
    () => [topEditorView, bottomEditorView].filter((view): view is EditorView => view !== null),
    [topEditorView, bottomEditorView],
  );
  const [pendingLocation, setPendingLocation] = useState<{
    path: string;
    toolId: string;
    opening: boolean;
    locate: Parameters<EditorToolContext["openLocation"]>[1];
  } | null>(null);
  const handledEditorToolRequest = useRef<EditorToolRequest | undefined>(undefined);
  useLayoutEffect(() => {
    setOpenEditorTool((current) => current?.tabId === activeTabId ? current : null);
  }, [activeTabId]);
  useLayoutEffect(() => {
    if (!editorToolRequest || handledEditorToolRequest.current === editorToolRequest) return;
    handledEditorToolRequest.current = editorToolRequest;
    const { id, open, variant } = editorToolRequest;
    if (!pluginEditorTools.some((tool) => tool.id === id)) return;
    if (open && activeTabId) {
      setOpenEditorTool({ id, tabId: activeTabId, variant });
      setPendingLocation(null);
    } else if (!open) {
      setOpenEditorTool((current) => current?.id === id ? null : current);
    }
  }, [activeTabId, editorToolRequest, pluginEditorTools]);
  useLayoutEffect(() => {
    if (openEditorToolId && !pluginEditorTools.some(({ id }) => id === openEditorToolId)) {
      setOpenEditorTool(null);
    }
  }, [openEditorToolId, pluginEditorTools]);

  // The destination editor can mount later than the command that opens it.
  useEffect(() => {
    if (!pendingLocation) return;
    if (!pluginEditorTools.some(({ id }) => id === pendingLocation.toolId)) {
      setPendingLocation(null);
      return;
    }
    const pathKey = (path: string) => path.replaceAll("\\", "/").toLowerCase();
    if (!activeDoc || pathKey(activeDoc.path) !== pathKey(pendingLocation.path)) {
      if (!pendingLocation.opening) setPendingLocation(null);
      return;
    }
    if (loadingSource) return;
    const view = attachedEditorView;
    if (!view || view !== editorViewRef.current ||
        view.state.doc.toString() !== sourceMarkdown.replace(/\r\n?/g, "\n")) return;

    setPendingLocation(null);
    const selection = pendingLocation.locate(view);
    view.dispatch({
      selection,
      effects: EditorView.scrollIntoView(selection.anchor, { y: "center" }),
      userEvent: "select",
    });
    view.focus();
  }, [activeDoc, attachedEditorView, editorViewRef, loadingSource, pendingLocation, pluginEditorTools, sourceMarkdown]);

  useEffect(() => {
    if (!sourceJump) return;
    const id = requestAnimationFrame(() => {
      if (editorViewRef.current) smoothScrollEditorToLine(editorViewRef.current,sourceJump.line);
    });
    return () => cancelAnimationFrame(id);
  }, [sourceJump,editorViewRef]);
  const [activeSourceLine, setActiveSourceLine] = useState<number | null>(null);
  const tabSensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    })
  );

  function selectDockItem(item: WorkspaceTabItem, side: WorkspaceDockSide) {
    setFocusedSide(side);
    setDockSelection((prev) => prev[side] === item.key ? prev : { ...prev, [side]: item.key });
    activateDockItem(item);
  }

  function activateDockItem(item: WorkspaceTabItem) {
    if (item.editor) {
      if (item.editor.id !== activeTabId) onSelectEditorTab(item.editor.id);
    } else if (item.contribution.scope === "singleton" && item.preview !== previewPanelId) {
      onChangePreviewPanel(item.preview);
    }
  }

  const twoPaneWidths = useMemo(() => normalizeTwoWidths(paneWidths), [paneWidths]);
  const threePaneWidths = useMemo(() => normalizeThreeWidths(paneWidths), [paneWidths]);

  function openPanelSplit() {
    const order: Record<WorkspaceDockSide, string[]> = {
      left: dockedItems.left.map((item) => item.key),
      middle: [],
      right: dockedItems.right.map((item) => item.key),
    };
    let nextFocus = focusedSide;
    if (!order.right.length) {
      // Opening the split from a single group should stay useful: move an
      // active preview (or the designated companion preview) to the new group.
      const previewCandidate = (leftActive && !leftActive.editor ? leftActive : undefined)
        ?? availableDocks.left.find((item) => item.preview && item.contribution.showBesideEditorOnSplit)
        ?? availableDocks.left.find((item) => item.preview);
      if (previewCandidate) {
        order.left = order.left.filter((key) => key !== previewCandidate.key);
        order.right = [previewCandidate.key];
        const leftEditor = availableDocks.left.find((item) => item.editor && item.key !== previewCandidate.key);
        setDockSelection((prev) => {
          const next = { ...prev, right: previewCandidate.key };
          if (!leftEditor) delete next.left;
          else if (!prev.left || prev.left === previewCandidate.key || !order.left.includes(prev.left)) {
            next.left = leftEditor.key;
          }
          return next;
        });
        nextFocus = leftEditor ? "left" : "right";
      } else {
        setDockSelection((prev) => {
          const next = { ...prev };
          delete next.right;
          return next;
        });
        if (!availableDocks.left.length) nextFocus = "right";
      }
    }
    setDockOrder(order);
    setFocusedSide(resolveSideForCount(nextFocus, 2));
    onChangePaneWidths([...DEFAULT_TWO_PANE_WIDTHS]);
    onChangePanelCount(2);
  }

  function openThirdPane() {
    const leftKeys = dockedItems.left.map((item) => item.key);
    const oldRightKeys = dockedItems.right.map((item) => item.key);
    // Prefer moving an extra inactive preview/plugin panel to the 3rd pane.
    const inactivePreviewInRight = availableDocks.right.find(
      (item) => item.preview && item.key !== rightActive?.key,
    );
    const inactivePreviewInLeft = availableDocks.left.find(
      (item) => item.preview && item.key !== leftActive?.key,
    );
    const anyPreviewInLeft = availableDocks.left.find((item) => item.preview && availableDocks.left.length > 1);
    const candidate = inactivePreviewInRight ?? inactivePreviewInLeft ?? anyPreviewInLeft;

    const order: Record<WorkspaceDockSide, string[]> = {
      left: [...leftKeys],
      middle: [...oldRightKeys],
      right: [],
    };
    if (candidate) {
      order.left = order.left.filter((key) => key !== candidate.key);
      order.middle = order.middle.filter((key) => key !== candidate.key);
      order.right = [candidate.key];
      setDockSelection((prev) => ({
        ...prev,
        middle: order.middle.includes(prev.right ?? "") ? prev.right : order.middle[0],
        right: candidate.key,
      }));
    } else {
      setDockSelection((prev) => {
        const next = { ...prev, middle: prev.right };
        delete next.right;
        return next;
      });
    }
    setDockOrder(order);
    setFocusedSide(candidate ? "right" : focusedSide === "right" ? "middle" : "left");
    onChangePaneWidths([...DEFAULT_THREE_PANE_WIDTHS]);
    onChangePanelCount(3);
  }

  function closePanelSplit() {
    const merged: string[] = [];
    for (const side of WORKSPACE_DOCK_SIDES) {
      for (const item of dockedItems[side]) {
        if (!merged.includes(item.key)) merged.push(item.key);
      }
    }
    const activeCandidate = activeBySide[focusedSide]?.key;
    const fallbackKey = activeCandidate && merged.includes(activeCandidate)
      ? activeCandidate
      : (leftActive?.key ?? middleActive?.key ?? rightActive?.key);
    setDockOrder({ left: merged, middle: [], right: [] });
    if (fallbackKey) {
      setDockSelection((prev) => ({ ...prev, left: fallbackKey }));
    }
    setFocusedSide("left");
    onChangePanelCount(1);
  }

  function cyclePanelSplit() {
    if (panelCount === 1) openPanelSplit();
    else if (panelCount === 2) openThirdPane();
    else closePanelSplit();
  }

  function collapseEmptyPane(emptySide: WorkspaceDockSide) {
    if (panelCount === 3) {
      const nextOrder: Record<WorkspaceDockSide, string[]> = {
        left: [...dockedItems.left.map((item) => item.key)],
        middle: [],
        right: [],
      };
      const nextSelection: Partial<Record<WorkspaceDockSide, string>> = {};
      if (emptySide === "right") {
        // left stays, middle shifts into right
        nextOrder.right = dockedItems.middle.map((item) => item.key);
        nextSelection.left = dockSelection.left;
        nextSelection.right = dockSelection.middle;
      } else if (emptySide === "middle") {
        // left stays, right stays
        nextOrder.right = dockedItems.right.map((item) => item.key);
        nextSelection.left = dockSelection.left;
        nextSelection.right = dockSelection.right;
      } else {
        // left is empty: middle shifts into left, right stays
        nextOrder.left = dockedItems.middle.map((item) => item.key);
        nextOrder.right = dockedItems.right.map((item) => item.key);
        nextSelection.left = dockSelection.middle;
        nextSelection.right = dockSelection.right;
      }
      setDockOrder(nextOrder);
      setDockSelection(nextSelection);
      setFocusedSide((prev) => resolveSideForCount(prev === emptySide ? "left" : prev, 2));
      onChangePaneWidths([...DEFAULT_TWO_PANE_WIDTHS]);
      onChangePanelCount(2);
      return;
    }
    if (panelCount === 2) {
      closePanelSplit();
    }
  }

  function commitDetachedWindows(next: DetachedWindows) {
    detachedWindowsRef.current = next;
    setDetachedWindows(next);
  }

  function removeDetachedTab(windows: DetachedWindows, windowId: string, key: string, keepWindow = false) {
    const workspace = windows[windowId];
    const left = withoutGroupTab(workspace.left, key);
    const middle = workspace.middle ? withoutGroupTab(workspace.middle, key) : null;
    const right = workspace.right ? withoutGroupTab(workspace.right, key) : null;
    const origins = { ...workspace.origins };
    delete origins[key];

    const hasAny = left.tabs.length > 0 || Boolean(middle?.tabs.length) || Boolean(right?.tabs.length);
    if (!keepWindow && !hasAny) {
      delete windows[windowId];
      window.setTimeout(() => closeWorkspaceWindow(workspace), 0);
      return;
    }

    let nextLeft = left;
    let nextMiddle = middle;
    let nextRight = right;
    let nextFocus = workspace.focusedSide;

    if (!keepWindow) {
      // Auto-collapse empty panes and shift remaining groups left.
      if (nextMiddle && nextRight) {
        if (!nextRight.tabs.length) {
          nextRight = nextMiddle;
          nextMiddle = null;
          if (nextFocus === "right" || nextFocus === "middle") nextFocus = "right";
        } else if (!nextMiddle.tabs.length) {
          nextMiddle = null;
          if (nextFocus === "middle") nextFocus = "left";
        } else if (!nextLeft.tabs.length) {
          nextLeft = nextMiddle;
          nextMiddle = null;
          if (nextFocus === "middle") nextFocus = "left";
        }
      } else if (nextRight) {
        if (!nextRight.tabs.length) {
          nextRight = null;
          nextFocus = "left";
        } else if (!nextLeft.tabs.length) {
          nextLeft = nextRight;
          nextRight = null;
          nextFocus = "left";
        }
      }
    }

    windows[windowId] = {
      ...workspace,
      left: nextLeft,
      middle: nextMiddle,
      right: nextRight,
      origins,
      focusedSide: nextFocus,
    };
  }

  function selectDetachedItem(windowId: string, side: WorkspaceDockSide, key: string) {
    const current = detachedWindowsRef.current;
    const workspace = current[windowId];
    const group = workspace?.[side];
    const item = itemByKey.get(key);
    if (!group?.tabs.includes(key) || !item) return;
    if (group.active !== key || workspace.focusedSide !== side) {
      commitDetachedWindows({ ...current, [windowId]: { ...workspace, focusedSide: side, [side]: { ...group, active: key } } });
    }
    activateDockItem(item);
  }

  function toggleDetachedSplit(windowId: string) {
    const current = detachedWindowsRef.current;
    const workspace = current[windowId];
    if (!workspace) return;
    const { left, middle, right, focusedSide } = workspace;
    if (!right) {
      // 1 -> 2 panes
      commitDetachedWindows({ ...current, [windowId]: { ...workspace, middle: null, right: { tabs: [] } } });
      return;
    }
    if (!middle) {
      // 2 -> 3 panes: shift old right into middle, leave right empty (or move extra tab if any)
      const extraRight = right.tabs.find((k) => k !== right.active);
      const extraLeft = left.tabs.find((k) => k !== left.active);
      const candidate = extraRight ?? extraLeft;
      if (candidate) {
        const nextLeft = withoutGroupTab(left, candidate);
        const nextMiddle = withoutGroupTab(right, candidate);
        commitDetachedWindows({
          ...current,
          [windowId]: {
            ...workspace,
            left: nextLeft,
            middle: nextMiddle,
            right: { tabs: [candidate], active: candidate },
            focusedSide: "right",
          },
        });
      } else {
        commitDetachedWindows({
          ...current,
          [windowId]: { ...workspace, middle: right, right: { tabs: [] }, focusedSide: "left" },
        });
      }
      return;
    }
    // 3 -> 1 pane
    const merged = {
      tabs: [...left.tabs, ...middle.tabs, ...right.tabs],
      active: workspace[focusedSide]?.active ?? left.active ?? middle.active ?? right.active,
    };
    commitDetachedWindows({ ...current, [windowId]: { ...workspace, left: merged, middle: null, right: null, focusedSide: "left" } });
  }

  function moveToDetachedGroup(key: string, windowId: string, side: WorkspaceDockSide, before?: string) {
    const current = detachedWindowsRef.current;
    const destination = current[windowId];
    const item = itemByKey.get(key);
    if (!destination?.[side] || destination.window.closed || !item) return;
    const source = getDetachedTabLocation(current, key);
    if (before === key && source?.windowId === windowId && source.side === side) {
      selectDetachedItem(windowId, side, key);
      return;
    }
    const origin = source ? current[source.windowId].origins[key]
      : WORKSPACE_DOCK_SIDES.find((s) => dockedItems[s].some((entry) => entry.key === key)) ?? "left";
    const next = { ...current };
    if (source) removeDetachedTab(next, source.windowId, key, source.windowId === windowId);
    const updated = next[windowId];
    const targetGroup = updated[side];
    if (!targetGroup) return;
    const tabs = [...targetGroup.tabs];
    const index = before ? tabs.indexOf(before) : -1;
    tabs.splice(index < 0 ? tabs.length : index, 0, key);
    next[windowId] = { ...updated, [side]: { tabs, active: key }, focusedSide: side, origins: { ...updated.origins, [key]: origin } };
    commitDetachedWindows(next);
    activateDockItem(item);
    if (source?.windowId !== windowId) destination.window.focus();
  }

  function splitDetachedRight(key: string, windowId: string) {
    const current = detachedWindowsRef.current;
    const workspace = current[windowId];
    const item = itemByKey.get(key);
    if (!workspace || workspace.window.closed || !item) return;
    if (workspace.middle && workspace.right) {
      moveToDetachedGroup(key, windowId, "right");
      return;
    }
    const source = getDetachedTabLocation(current, key);
    const origin = source ? current[source.windowId].origins[key]
      : WORKSPACE_DOCK_SIDES.find((s) => dockedItems[s].some((entry) => entry.key === key))
        ?? workspace.origins[key] ?? "left";
    const next = { ...current };
    if (source) removeDetachedTab(next, source.windowId, key, source.windowId === windowId);
    const updated = next[windowId];
    if (!updated) return;
    if (!updated.right) {
      // 1 -> 2 panes
      next[windowId] = {
        ...updated,
        middle: null,
        right: { tabs: [key], active: key },
        focusedSide: "right",
        origins: { ...updated.origins, [key]: origin },
      };
    } else {
      // 2 -> 3 panes: shift old right into middle
      next[windowId] = {
        ...updated,
        middle: updated.right,
        right: { tabs: [key], active: key },
        focusedSide: "right",
        origins: { ...updated.origins, [key]: origin },
      };
    }
    commitDetachedWindows(next);
    activateDockItem(item);
    if (source?.windowId !== windowId) workspace.window.focus();
  }

  function dockTab(key: string, side: WorkspaceDockSide, targetKey?: string) {
    const item = itemByKey.get(key);
    if (!item) return;
    if (key === targetKey) {
      selectDockItem(item, side);
      return;
    }
    const sameKind = (entry: WorkspaceTabItem) => Boolean(entry.editor) === Boolean(item.editor);
    const previous = availableDocks[side].filter(sameKind);
    const previousIndex = previous.findIndex((entry) => entry.key === key);
    const order: Record<WorkspaceDockSide, string[]> = {
      left: dockedItems.left.map((entry) => entry.key).filter((id) => id !== key),
      middle: dockedItems.middle.map((entry) => entry.key).filter((id) => id !== key),
      right: dockedItems.right.map((entry) => entry.key).filter((id) => id !== key),
    };
    const targetIndex = targetKey ? order[side].indexOf(targetKey) : -1;
    order[side].splice(targetIndex < 0 ? order[side].length : targetIndex, 0, key);
    setDockOrder(order);
    if (previousIndex >= 0) {
      const visible = new Set(previous.map((entry) => entry.key));
      const reordered = order[side].filter((entry) => visible.has(entry));
      const nextIndex = reordered.indexOf(key);
      if (previousIndex !== nextIndex) {
        const sortTarget = previous[nextIndex];
        if (item.editor && sortTarget?.editor) {
          onReorderEditorTabs(item.editor.id, sortTarget.editor.id);
        } else if (item.contribution.scope === "singleton") {
          const panels = reordered.flatMap(id => {
            const tab = itemByKey.get(id)?.contribution;
            return tab?.scope === "singleton" ? [tab.id] : [];
          });
          const remaining = previewTabs.filter(tab => tab.scope === "singleton" && !panels.includes(tab.id));
          onReorderPreviewPanels([...panels, ...remaining.map(tab => tab.id)]);
        }
      }
    }
    const source = getDetachedTabLocation(detachedWindowsRef.current, key);
    if (source) {
      const next = { ...detachedWindowsRef.current };
      removeDetachedTab(next, source.windowId, key);
      commitDetachedWindows(next);
    }
    if (side === "middle" && panelCount < 3) {
      onChangePaneWidths([...DEFAULT_THREE_PANE_WIDTHS]);
      onChangePanelCount(3);
    } else if (side === "right" && panelCount < 2) {
      onChangePaneWidths([...DEFAULT_TWO_PANE_WIDTHS]);
      onChangePanelCount(2);
    }
    selectDockItem(item, side);
  }

  function splitMainRight(key: string) {
    const item = itemByKey.get(key);
    if (!item) return;
    if (panelCount === 1) {
      dockTab(key, "right");
      return;
    }
    if (panelCount === 2) {
      // Shift current right tabs into middle, move dragged tab into right.
      const order: Record<WorkspaceDockSide, string[]> = {
        left: dockedItems.left.map((entry) => entry.key).filter((id) => id !== key),
        middle: dockedItems.right.map((entry) => entry.key).filter((id) => id !== key),
        right: [key],
      };
      const source = getDetachedTabLocation(detachedWindowsRef.current, key);
      if (source) {
        const next = { ...detachedWindowsRef.current };
        removeDetachedTab(next, source.windowId, key);
        commitDetachedWindows(next);
      }
      setDockOrder(order);
      setDockSelection((prev) => ({
        ...prev,
        middle: order.middle.includes(prev.right ?? "") ? prev.right : order.middle[0],
        right: key,
      }));
      onChangePaneWidths([...DEFAULT_THREE_PANE_WIDTHS]);
      onChangePanelCount(3);
      selectDockItem(item, "right");
      return;
    }
    dockTab(key, "right");
  }

  function detachTab(key: string, screenX: number, screenY: number) {
    const item = itemByKey.get(key);
    if (!item || getDetachedTabLocation(detachedWindowsRef.current, key)) return;
    const side = WORKSPACE_DOCK_SIDES.find((s) => availableDocks[s].some((entry) => entry.key === key)) ?? "left";
    const detached = openWorkspaceWindow(item.label, screenX, screenY);
    if (!detached) {
      setDockNotice(t("dock.detachFailed"));
      return;
    }
    setDockNotice("");
    commitDetachedWindows({
      ...detachedWindowsRef.current,
      [crypto.randomUUID()]: { ...detached, left: { tabs: [key], active: key }, middle: null, right: null, focusedSide: "left", origins: { [key]: side } },
    });
    activateDockItem(item);
    detached.window.focus();
  }

  function getDockSideAt(x: number, y: number, returning = false): WorkspaceDockSide | null {
    for (const side of activeSides) {
      const strip = splitContainerRef.current?.querySelector(`[data-workspace-dock="${side}"]`);
      const rect = strip?.querySelector("[data-dock-tab-area]")?.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right &&
        y >= rect.top - (returning ? 16 : 0) && y <= rect.bottom + (returning ? 48 : 0)) {
        return side;
      }
    }
    return null;
  }

  function getPaneContentSideAt(x: number, y: number): WorkspaceDockSide | null {
    for (const side of activeSides) {
      const content = splitContainerRef.current?.querySelector(`[data-dock-content="${side}"]`);
      const rect = content?.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0 &&
        x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        return side;
      }
    }
    return null;
  }

  function getDetachedDropAt(windowId: string, x: number, y: number): WorkspaceDropTarget | null {
    const workspace = detachedWindowsRef.current[windowId];
    if (!workspace || workspace.window.closed) return null;
    const doc = workspace.root.ownerDocument;
    const hit = doc.elementFromPoint(x, y);
    const group = hit?.closest<HTMLElement>("[data-detached-group]");
    const side = group?.dataset.detachedGroup as WorkspaceDockSide | undefined;
    const strip = hit?.closest('[role="tablist"]');
    if (strip && group && side) {
      const before = [...strip.querySelectorAll<HTMLElement>("[data-detached-tab]")].find((tab) => {
        const bounds = tab.getBoundingClientRect();
        return x < bounds.left + bounds.width / 2;
      });
      return { kind: "tab", windowId, side, before: before ? before.dataset.detachedTab : undefined };
    }
    const rootRect = workspace.root.getBoundingClientRect();
    const detachedCount = workspace.middle && workspace.right ? 3 : workspace.right ? 2 : 1;
    for (const paneSide of WORKSPACE_DOCK_SIDES) {
      if (!workspace[paneSide]) continue;
      const content = doc.querySelector(`[data-detached-content="${paneSide}"]`);
      const rect = content?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0 ||
          x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
      if (detachedCount === 1 && x >= rootRect.left + rootRect.width / 2) {
        return { kind: "split-right", windowId };
      }
      if (detachedCount === 2 && paneSide === "right" && x >= rect.left + rect.width * 0.7) {
        return { kind: "split-right", windowId };
      }
      return { kind: "pane", windowId, side: paneSide };
    }
    if (group && side) return { kind: "tab", windowId, side };
    return null;
  }

  function getMainDropAt(x: number, y: number, returning = false): WorkspaceDropTarget | null {
    const side = getDockSideAt(x, y, returning);
    if (side) {
      const strip = splitContainerRef.current?.querySelector(`[data-workspace-dock="${side}"]`);
      const before = strip && [...strip.querySelectorAll<HTMLElement>("[data-main-dock-tab]")].find((tab) => {
        const bounds = tab.getBoundingClientRect();
        return x < bounds.left + bounds.width / 2;
      });
      return { kind: "tab", side, before: before ? before.dataset.mainDockTab : undefined };
    }
    const container = splitContainerRef.current;
    const rootRect = container?.getBoundingClientRect();
    if (!rootRect || x < rootRect.left || x > rootRect.right || y < rootRect.top || y > rootRect.bottom) {
      return null;
    }
    const paneSide = getPaneContentSideAt(x, y);
    if (!paneSide) return null;
    // 1-pane: right half creates 2nd pane.
    if (panelCount === 1 && x >= rootRect.left + rootRect.width / 2) {
      return { kind: "split-right" };
    }
    // 2-pane: right 30% of the rightmost pane creates 3rd pane.
    if (panelCount === 2 && paneSide === "right") {
      const rightRect = splitContainerRef.current?.querySelector(`[data-dock-content="right"]`)?.getBoundingClientRect();
      if (rightRect && x >= rightRect.left + rightRect.width * 0.7) {
        return { kind: "split-right" };
      }
    }
    return { kind: "pane", side: paneSide };
  }

  function getBrowserDropAt(owner: Window, x: number, y: number, screenX: number, screenY: number) {
    const local = x >= 0 && y >= 0 && x < owner.innerWidth && y < owner.innerHeight;
    if (local) {
      if (owner === window) return getMainDropAt(x, y);
      const windowId = Object.keys(detachedWindowsRef.current).find((id) => detachedWindowsRef.current[id].window === owner);
      return windowId ? getDetachedDropAt(windowId, x, y) : null;
    }
    for (const [id, workspace] of Object.entries(detachedWindowsRef.current).reverse()) {
      const popup = workspace.window;
      if (popup === owner || popup.closed) continue;
      const frame = Math.max(0, (popup.outerWidth - popup.innerWidth) / 2);
      const target = getDetachedDropAt(id, screenX - popup.screenX - frame,
        screenY - popup.screenY - Math.max(0, popup.outerHeight - popup.innerHeight - frame));
      if (target) return target;
    }
    return owner === window ? null : getMainDropAt(screenX - window.screenX, screenY - window.screenY, true);
  }

  async function resolveDropAt(fallback: WorkspaceDropTarget | null, returning: boolean): Promise<WorkspaceDropTarget | null> {
    const popups = new Map(Object.entries(detachedWindowsRef.current).flatMap(([id, workspace]) => {
      if (workspace.window.closed) return [];
      const label = workspaceWindowLabel(workspace.window);
      return label ? [[label, id] as const] : [];
    }));
    if (!popups.size) return fallback;
    try {
      const hit = await invoke<[string, [number, number]] | null>("workspace_dock_cursor_target", {
        labels: ["main", ...popups.keys()],
      });
      if (!hit) return null;
      const [label, point] = hit;
      if (label === "main") return getMainDropAt(...point, returning);
      const id = popups.get(label);
      return id ? getDetachedDropAt(id, ...point) : null;
    } catch {
      return fallback;
    }
  }

  function updateExternalTarget(key: string, drop: DockDropTarget | null) {
    setExternalTarget((current) => {
      if (!drop) return current?.key === key ? null : current;
      if (current?.key === key && current.side === drop.side && current.windowId === drop.windowId && current.before === drop.before) return current;
      return { ...drop, key };
    });
  }

  function updateDropFeedback(key: string, drop: WorkspaceDropTarget | null) {
    let next = drop;
    if (next?.kind === "pane") {
      const sourceMainSide = WORKSPACE_DOCK_SIDES.find((s) => dockedItems[s].some((item) => item.key === key)) ?? null;
      const sourceDetached = getDetachedTabLocation(detachedWindowsRef.current, key);
      const sameGroup = next.windowId
        ? sourceDetached?.windowId === next.windowId && sourceDetached.side === next.side
        : !sourceDetached && sourceMainSide === next.side;
      if (sameGroup) next = null;
    }
    updateExternalTarget(key, next?.kind === "tab" ? next : null);
    setDropPreview((current) => {
      if (!next || next.kind === "tab") return current?.key === key ? null : current;
      if (next.kind === "split-right") {
        if (current?.key === key && current.kind === "split-right" && current.windowId === next.windowId) return current;
        return next.windowId
          ? { key, windowId: next.windowId, kind: "split-right" }
          : { key, kind: "split-right" };
      }
      if (current?.key === key && current.kind === "pane" &&
          current.side === next.side && current.windowId === next.windowId) return current;
      return next.windowId
        ? { key, windowId: next.windowId, kind: "pane", side: next.side }
        : { key, kind: "pane", side: next.side };
    });
  }

  function applyDockDrop(key: string, target: WorkspaceDropTarget) {
    if (target.kind === "tab") {
      if (target.windowId) moveToDetachedGroup(key, target.windowId, target.side, target.before);
      else dockTab(key, target.side, target.before);
      return;
    }
    if (target.kind === "pane") {
      if (target.windowId) {
        const location = getDetachedTabLocation(detachedWindowsRef.current, key);
        if (location?.windowId === target.windowId && location.side === target.side) {
          selectDetachedItem(target.windowId, target.side, key);
          return;
        }
        const destination = detachedWindowsRef.current[target.windowId];
        if (!destination || destination.window.closed || !destination[target.side]) return;
        moveToDetachedGroup(key, target.windowId, target.side);
        return;
      }
      const sourceMainSide = WORKSPACE_DOCK_SIDES.find((s) => dockedItems[s].some((item) => item.key === key)) ?? null;
      const sourceDetached = getDetachedTabLocation(detachedWindowsRef.current, key);
      if (!sourceDetached && sourceMainSide === target.side) {
        setFocusedSide(target.side);
        return;
      }
      dockTab(key, target.side);
      return;
    }
    if (target.windowId) {
      splitDetachedRight(key, target.windowId);
      return;
    }
    splitMainRight(key);
  }

  function trackDockPointer(event: React.PointerEvent, key: string) {
    if (event.button !== 0 || !event.isPrimary) return;
    stopTrackingDockPointer.current?.();
    const { clientX, clientY, pointerId } = event;
    const element = event.currentTarget;
    const owner = element.ownerDocument;
    element.setPointerCapture(pointerId);
    function stop() {
      owner.removeEventListener("pointermove", move, true);
      owner.removeEventListener("pointerup", finish, true);
      owner.removeEventListener("pointercancel", finish, true);
      stopTrackingDockPointer.current = null;
    }
    function move(pointer: PointerEvent) {
      if (pointer.pointerId !== pointerId || Math.hypot(pointer.clientX - clientX, pointer.clientY - clientY) < 5) return;
      const drop = getBrowserDropAt(window, pointer.clientX, pointer.clientY, pointer.screenX, pointer.screenY);
      updateDropFeedback(key, drop);
    }
    function finish(pointer: PointerEvent) {
      if (pointer.pointerId !== pointerId) return;
      stop();
      updateDropFeedback(key, null);
      if (pointer.type !== "pointerup" || Math.hypot(pointer.clientX - clientX, pointer.clientY - clientY) < 5) return;
      const fallback = getBrowserDropAt(window, pointer.clientX, pointer.clientY, pointer.screenX, pointer.screenY);
      const outsideMainWindow = pointer.clientX < 0 || pointer.clientY < 0
        || pointer.clientX >= window.innerWidth || pointer.clientY >= window.innerHeight;
      const hasOpenPopups = Object.values(detachedWindowsRef.current).some(
        (workspace) => !workspace.window.closed && Boolean(workspaceWindowLabel(workspace.window)),
      );
      const commitDrop = (target: WorkspaceDropTarget | null) => {
        if (getDetachedTabLocation(detachedWindowsRef.current, key)) return;
        if (target) applyDockDrop(key, target);
        else if (outsideMainWindow) detachTab(key, pointer.screenX, pointer.screenY);
      };
      if (!hasOpenPopups) {
        commitDrop(fallback);
      } else {
        void resolveDropAt(fallback, false).then(commitDrop);
      }
    }
    stopTrackingDockPointer.current = stop;
    owner.addEventListener("pointermove", move, true);
    owner.addEventListener("pointerup", finish, true);
    owner.addEventListener("pointercancel", finish, true);
  }

  const popupTabDrag = useRef<{ windowId: string; key: string } | null>(null);

  function finishPopupTabDrag(windowId: string, key: string, fallback: WorkspaceDropTarget | null) {
    const drag = popupTabDrag.current;
    if (drag?.windowId !== windowId || drag.key !== key) return;
    popupTabDrag.current = null;
    setDraggedDetachedTab(null);
    updateDropFeedback(key, null);
    const fallbackWindowId = fallback?.windowId;
    void (fallbackWindowId === windowId ? Promise.resolve(fallback) : resolveDropAt(fallback, true)).then((target) => {
      if (!target || getDetachedTabLocation(detachedWindowsRef.current, key)?.windowId !== windowId) return;
      applyDockDrop(key, target);
      if (!(target.kind === "tab" && target.windowId)) window.focus();
    });
  }

  function handleWindowDockDrag(windowId: string, ...[key, event, phase]: Parameters<DetachedTabDrag>) {
    const popup = detachedWindowsRef.current[windowId]?.window;
    if (!popup) return;
    if (phase === "start") {
      popupTabDrag.current = { windowId, key };
      const label = workspaceWindowLabel(popup);
      if (label) void invoke("start_workspace_popup_drag", { label }).catch(() => {});
      return;
    }
    if (phase === "cancel") {
      popupTabDrag.current = null;
      setDraggedDetachedTab(null);
      updateDropFeedback(key, null);
      return;
    }
    const target = getBrowserDropAt(popup, event.clientX, event.clientY, event.screenX, event.screenY);
    if (phase === "move") {
      setDraggedDetachedTab(key);
      updateDropFeedback(key, target);
    } else {
      finishPopupTabDrag(windowId, key, target);
    }
  }

  type PopupDrag = { label: string; point: [number, number] | null; finished: boolean; fromTitleBar: boolean };
  const handleNativePopupDrag = useRef<(payload: PopupDrag) => void>(() => {});
  handleNativePopupDrag.current = ({ label, point, finished, fromTitleBar }) => {
    const entry = Object.entries(detachedWindowsRef.current).find(([, workspace]) => workspaceWindowLabel(workspace.window) === label);
    if (!entry) return;
    const [windowId, workspace] = entry;
    const drag = popupTabDrag.current;
    const target = point ? getMainDropAt(...point, true) : null;
    if (drag?.windowId === windowId && !fromTitleBar) {
      if (finished && point) finishPopupTabDrag(windowId, drag.key, target);
      return;
    }
    if (!fromTitleBar) return;
    const tabs = [...workspace.left.tabs, ...(workspace.middle?.tabs ?? []), ...(workspace.right?.tabs ?? [])];
    if (tabs.length !== 1) return;
    const [key] = tabs;
    updateDropFeedback(key, finished ? null : target);
    if (finished && target) {
      void resolveDropAt(target, true).then((hit) => {
        if (!hit || (hit.kind === "tab" && hit.windowId) || getDetachedTabLocation(detachedWindowsRef.current, key)?.windowId !== windowId) return;
        applyDockDrop(key, hit);
        window.focus();
      });
    }
  };
  useEffect(() => {
    if (!("__TAURI_EVENT_PLUGIN_INTERNALS__" in window)) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<PopupDrag>("workspace-popup-drag", ({ payload }) => {
      if (!disposed) handleNativePopupDrag.current(payload);
    }).then((cleanup) => {
      if (disposed) cleanup();
      else unlisten = cleanup;
    }).catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const checkDetachedWindows = useRef(() => {});
  checkDetachedWindows.current = () => {
    const current = detachedWindowsRef.current;
    const next = { ...current };
    let changed = false;
    for (const [id, workspace] of Object.entries(current)) {
      if (workspace.window.closed) {
        delete next[id];
        setDropPreview((current) => current?.windowId === id ? null : current);
        if (popupTabDrag.current?.windowId === id) {
          updateDropFeedback(popupTabDrag.current.key, null);
          popupTabDrag.current = null;
          setDraggedDetachedTab(null);
        }
        changed = true;
        continue;
      }
      for (const key of [...workspace.left.tabs, ...(workspace.middle?.tabs ?? []), ...(workspace.right?.tabs ?? [])]) {
        if (itemByKey.has(key)) continue;
        removeDetachedTab(next, id, key);
        updateDropFeedback(key, null);
        changed = true;
      }
    }
    if (changed) commitDetachedWindows(next);
  };
  const hasDetachedWindows = Object.keys(detachedWindows).length > 0;
  useEffect(() => {
    if (!hasDetachedWindows) return;
    const timer = window.setInterval(() => checkDetachedWindows.current(), 250);
    return () => window.clearInterval(timer);
  }, [hasDetachedWindows]);

  useEffect(() => {
    const closeChildren = () => {
      stopTrackingDockPointer.current?.();
      Object.values(detachedWindowsRef.current).forEach(closeWorkspaceWindow);
    };
    window.addEventListener("pagehide", closeChildren);
    return () => {
      window.removeEventListener("pagehide", closeChildren);
      closeChildren();
    };
  }, []);

  function getDockTarget(key: string) {
    if (leftActive?.key === key) return leftDockHost;
    if (isThreePane && middleActive?.key === key) return middleDockHost;
    if (panelSplit && rightActive?.key === key) return rightDockHost;
    const host = detachedActiveHosts.get(key);
    return host ? detachedHosts[host] : null;
  }

  const navigateToEditorLine = useCallback((lineNumber: number) => {
    const view = editorViewRef.current;
    if (view) setActiveSourceLine(smoothScrollEditorToLine(view, lineNumber) - 1);
  }, [editorViewRef]);

  const [tabCtxMenu, setTabCtxMenu] = useState<{ x: number; y: number; tab: EditorTab } | null>(null);
  const [editorCtxMenu, setEditorCtxMenu] = useState<{
    x: number; y: number; ownerDocument: Document; items: WorkspaceMenuItem[];
  } | null>(null);
  const editorCtxMenuRef = useRef<HTMLDivElement | null>(null);
  const [editorCtxMenuPos, setEditorCtxMenuPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!editorCtxMenu) {
      setEditorCtxMenuPos(null);
      return;
    }
    const win = editorCtxMenu.ownerDocument.defaultView ?? window;
    const el = editorCtxMenuRef.current;
    const menuW = el?.offsetWidth ?? 220;
    const menuH = el?.offsetHeight ?? Math.min(editorCtxMenu.items.length * 30 + 12, win.innerHeight - 16);
    const pad = 8;
    const left = Math.max(pad, Math.min(editorCtxMenu.x, win.innerWidth - menuW - pad));
    let top = editorCtxMenu.y;
    if (top + menuH > win.innerHeight - pad) {
      top = editorCtxMenu.y - menuH;
    }
    top = Math.max(pad, Math.min(top, win.innerHeight - menuH - pad));
    setEditorCtxMenuPos({ left, top });
  }, [editorCtxMenu]);
  const tabBarRefs = useRef<Record<WorkspaceDockSide, HTMLDivElement | null>>({ left: null, middle: null, right: null });
  const setLeftTabBarRef = useCallback((node: HTMLDivElement | null) => { tabBarRefs.current.left = node; }, []);
  const setMiddleTabBarRef = useCallback((node: HTMLDivElement | null) => { tabBarRefs.current.middle = node; }, []);
  const setRightTabBarRef = useCallback((node: HTMLDivElement | null) => { tabBarRefs.current.right = node; }, []);
  const [tabScrollState, setTabScrollState] = useState<Record<WorkspaceDockSide, { left: boolean; right: boolean }>>({
    left: { left: false, right: false },
    middle: { left: false, right: false },
    right: { left: false, right: false },
  });

  const updateTabScrollState = useCallback((onlySide?: WorkspaceDockSide) => {
    setTabScrollState((prev) => {
      let changed = false;
      const next = { ...prev };
      const sides: readonly WorkspaceDockSide[] = onlySide ? [onlySide] : WORKSPACE_DOCK_SIDES;
      for (const side of sides) {
        const el = tabBarRefs.current[side];
        const left = Boolean(el && el.scrollLeft > 2);
        const right = Boolean(el && el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
        if (prev[side].left !== left || prev[side].right !== right) {
          next[side] = { left, right };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  useEffect(() => {
    const ro = new ResizeObserver(() => updateTabScrollState());
    for (const side of WORKSPACE_DOCK_SIDES) {
      const el = tabBarRefs.current[side];
      if (el) ro.observe(el);
    }
    updateTabScrollState();
    return () => ro.disconnect();
  }, [panelCount, previewTabs.length, tabs.length, updateTabScrollState]);

  useEffect(() => {
    for (const side of WORKSPACE_DOCK_SIDES) {
      const el = tabBarRefs.current[side];
      const active = activeBySide[side];
      if (!el || !active) continue;
      const activeNode = el.querySelector<HTMLElement>(`[data-main-dock-tab="${CSS.escape(active.key)}"]`);
      activeNode?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    }
    const timer = window.setTimeout(() => updateTabScrollState(), 180);
    return () => window.clearTimeout(timer);
  }, [leftActive?.key, middleActive?.key, panelCount, previewTabs.length, rightActive?.key, tabs.length, updateTabScrollState]);

  const scrollTabBarBy = (side: WorkspaceDockSide, deltaX: number) => {
    const el = tabBarRefs.current[side];
    if (!el) return;
    el.scrollBy({ left: deltaX, behavior: "smooth" });
  };

  useEffect(() => {
    if (!tabCtxMenu && !editorCtxMenu) return;
    const onDown = () => {
      setTabCtxMenu(null);
      setEditorCtxMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setTabCtxMenu(null);
        setEditorCtxMenu(null);
      }
    };
    const owners = new Set([window, editorCtxMenu?.ownerDocument.defaultView ?? window]);
    for (const owner of owners) {
      owner.addEventListener("mousedown", onDown);
      owner.addEventListener("keydown", onKey);
    }
    return () => {
      for (const owner of owners) {
        owner.removeEventListener("mousedown", onDown);
        owner.removeEventListener("keydown", onKey);
      }
    };
  }, [tabCtxMenu, editorCtxMenu]);

  const splitContainerRef = useRef<HTMLDivElement>(null);
  const leftPaneRef = useRef<HTMLDivElement>(null);
  const middlePaneRef = useRef<HTMLDivElement>(null);
  const dragShieldRef = useRef<HTMLDivElement>(null);
  const draggingDividerRef = useRef(false);
  const activeDividerIndexRef = useRef<0 | 1 | null>(null);
  const panelCountRef = useRef<WorkspacePaneCount>(panelCount);
  panelCountRef.current = panelCount;
  const twoPaneWidthsRef = useRef<[number, number]>(twoPaneWidths);
  twoPaneWidthsRef.current = twoPaneWidths;
  const threePaneWidthsRef = useRef<[number, number, number]>(threePaneWidths);
  threePaneWidthsRef.current = threePaneWidths;
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const cleanups = Object.values(detachedWindows).map(({ window: owner }) => {
      const sequences = createShortcutSequenceHandler(() => pluginEditorCommands, (command) => command.run());
      function onKeyDown(event: KeyboardEvent) {
        if (event.defaultPrevented || event.isComposing) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest("[data-shortcut-recorder]")) return;
        if (!target?.closest(".cm-editor")) {
          if (sequences.handle(event)) {
            event.preventDefault();
            return;
          }
          const command = findSingleShortcutCommand(pluginEditorCommands, event);
          if (command) {
            event.preventDefault();
            command.run();
            return;
          }
        }
        if (isBrowserReloadShortcut(event)) event.preventDefault();
      }
      owner.addEventListener("keydown", onKeyDown);
      owner.addEventListener("blur", sequences.cancel);
      owner.addEventListener("pointerdown", sequences.cancel, true);
      return () => {
        owner.removeEventListener("keydown", onKeyDown);
        owner.removeEventListener("blur", sequences.cancel);
        owner.removeEventListener("pointerdown", sequences.cancel, true);
        sequences.cancel();
      };
    });
    return () => cleanups.forEach((cleanup) => cleanup());
  }, [detachedWindows, pluginEditorCommands]);

  // Update the divider without rendering the editor on every drag frame.
  useEffect(() => {
    let position = 0;
    const applyPosition = () => {
      if (!splitContainerRef.current || !leftPaneRef.current) return;
      const rect = splitContainerRef.current.getBoundingClientRect();
      if (!rect.width) return;
      const pct = ((position - rect.left) / rect.width) * 100;
      if (panelCountRef.current === 3) {
        const prev = threePaneWidthsRef.current;
        if (activeDividerIndexRef.current === 0) {
          const pairSum = prev[0] + prev[1];
          const w0 = clampPaneWidth(pct, MIN_PANE_PCT, pairSum - MIN_PANE_PCT);
          const w1 = pairSum - w0;
          threePaneWidthsRef.current = [w0, w1, prev[2]];
          leftPaneRef.current.style.width = `${w0}%`;
          if (middlePaneRef.current) middlePaneRef.current.style.width = `${w1}%`;
        } else if (activeDividerIndexRef.current === 1) {
          const w1 = clampPaneWidth(pct - prev[0], MIN_PANE_PCT, 100 - prev[0] - MIN_PANE_PCT);
          const w2 = 100 - prev[0] - w1;
          threePaneWidthsRef.current = [prev[0], w1, w2];
          if (middlePaneRef.current) middlePaneRef.current.style.width = `${w1}%`;
        }
      } else {
        const w0 = clampPaneWidth(pct, MIN_PANE_PCT, 100 - MIN_PANE_PCT);
        twoPaneWidthsRef.current = [w0, 100 - w0];
        leftPaneRef.current.style.width = `${w0}%`;
      }
    };
    const onMove = (e: MouseEvent) => {
      if (!draggingDividerRef.current) return;
      position = e.clientX;
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        applyPosition();
      });
    };
    const stopDrag = () => {
      draggingDividerRef.current = false;
      activeDividerIndexRef.current = null;
      if (dragShieldRef.current) dragShieldRef.current.style.display = "none";
      leftPaneRef.current?.style.removeProperty("transition-property");
      middlePaneRef.current?.style.removeProperty("transition-property");
    };
    const onUp = () => {
      if (!draggingDividerRef.current) return;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
        applyPosition();
      }
      stopDrag();
      if (panelCountRef.current === 3) {
        onChangePaneWidths([...threePaneWidthsRef.current]);
      } else {
        onChangePaneWidths([...twoPaneWidthsRef.current]);
      }
    };
    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (draggingDividerRef.current) stopDrag();
    };
  }, [onChangePaneWidths]);

  const handleOpenSystem = async (path: string, reveal: boolean) => {
    try {
      await invoke("open_path_in_system", { path, revealInFolder: reveal });
    } catch {}
  };

  function getEditorSurface(documentTab: EditorTab, documentRoot?: Document): WorkspaceEditorSurface {
    const key = editorDockKey(documentTab);
    const focused = documentTab.id === activeTabId;
    const hasSplit = !detachedTabs.has(key) && splitEditorKey === key;
    const bottomActive = hasSplit && bottomEditorKey === key;
    const activate = (section?: EditorSection) => {
      if (!focused) onSelectEditorTab(documentTab.id);
      if (section) setBottomEditorKey(section === "bottom" && hasSplit ? key : null);
    };
    const toggleSplitForTab = () => {
      if (detachedTabs.has(key)) return;
      if (splitEditorKey === key) {
        setSplitEditorKey(null);
        setBottomEditorKey(null);
        if (viewMode === "stacked") onChangeViewMode("editor");
        return;
      }
      if (!focused) onSelectEditorTab(documentTab.id);
      setSplitEditorKey(key);
      setBottomEditorKey(null);
      if (viewMode !== "stacked") onChangeViewMode("stacked");
    };

    const getToolContext = (tool: EditorToolContribution): EditorToolContext => {
      const expanded = focused && openEditorToolId === tool.id;
      return {
        document: documentTab,
        viewRef: editorViewRef,
        viewKey: bottomActive ? "bottom" : "top",
        editorViews,
        ownerDocument: documentRoot ?? document,
        workspaceTrees,
        settings,
        shortcut: pluginEditorCommands.find(({ id }) => id === tool.id)?.shortcut,
        shortcutsFor: (commandId) => {
          const command = pluginEditorCommands.find(({ id }) => id === commandId);
          return command ? commandShortcuts(command) : [];
        },
        variant: expanded ? openEditorTool?.variant : undefined,
        setVariant: (variant) => setOpenEditorTool((current) =>
          current?.id === tool.id && current.tabId === documentTab.id ? { ...current, variant } : current),
        expanded,
        toggle: () => {
          if (expanded) {
            setOpenEditorTool(null);
            editorViewRef.current?.focus();
          } else {
            activate();
            setPendingLocation(null);
            setOpenEditorTool({ id: tool.id, tabId: documentTab.id });
          }
        },
        close: () => setOpenEditorTool((current) =>
          current?.id === tool.id && current.tabId === documentTab.id ? null : current),
        openLocation: (path, locate) => {
          const location = { path, toolId: tool.id, locate, opening: true };
          setOpenEditorTool(null);
          setPendingLocation(location);
          void onOpenFilePath(path).then(
            () => setPendingLocation((pending) => pending === location ? { ...location, opening: false } : pending),
            () => setPendingLocation((pending) => pending === location ? null : pending),
          );
        },
      };
    };
    return {
      active: focused,
      split: hasSplit,
      toggleSplit: toggleSplitForTab,
      section: bottomActive ? "bottom" : "top",
      activate,
      viewChanged: { top: setTopEditorView, bottom: setBottomEditorView },
      panelContext: {
        document: documentTab,
        active: focused,
        activeSourceLine: focused ? activeSourceLine : null,
        width: editorPanelWidth,
        onResize: onResizeEditorPanel,
        onNavigate: (line) => { if (focused) navigateToEditorLine(line); },
      },
      toolContext: getToolContext,
      openToolId: openEditorToolId,
    };
  }

  function renderDockStrip(side: WorkspaceDockSide) {
    const items = availableDocks[side];
    const active = activeBySide[side];
    const scroll = tabScrollState[side];
    const sideLabel = side === "left" ? t("dock.group.left") : side === "middle" ? t("dock.group.middle") : t("dock.group.right");
    const splitToggleTitle = panelCount === 3 ? t("dock.split.merge") : panelCount === 2 ? t("dock.split.three") : t("dock.split.two");
    const SplitToggleIcon = panelCount === 3 ? Square : panelCount === 2 ? Columns3 : Columns2;
    const isRightmostSide = (!panelSplit && side === "left") || (panelSplit && side === "right");
    return (
      <WorkspaceDockStrip
        side={side}
        externalTarget={externalTarget?.kind === "tab" && externalTarget.side === side && !externalTarget.windowId && detachedTabs.has(externalTarget.key)}
        tabs={<div
          ref={side === "left" ? setLeftTabBarRef : side === "middle" ? setMiddleTabBarRef : setRightTabBarRef}
          role="tablist"
          aria-label={panelSplit ? sideLabel : t("dock.editorTabs")}
          onScroll={() => updateTabScrollState(side)}
          onWheel={(event) => {
            if (event.deltaY) event.currentTarget.scrollLeft += event.deltaY;
          }}
          onKeyDown={(event) => {
            if (!active || !items.length) return;
            const index = items.indexOf(active);
            let next: number;
            switch (event.key) {
              case "ArrowLeft": next = (index + items.length - 1) % items.length; break;
              case "ArrowRight": next = (index + 1) % items.length; break;
              case "Home": next = 0; break;
              case "End": next = items.length - 1; break;
              default: return;
            }
            event.preventDefault();
            selectDockItem(items[next], side);
            event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
          }}
          className="flex-1 flex items-end gap-1 overflow-x-auto no-scrollbar min-w-0 h-full px-2.5"
        >
          <SortableContext items={items.map((item) => item.key)} strategy={horizontalListSortingStrategy}>
            {items.map((item, index) => item.editor ? (
              <SortableEditorTab
                key={item.key}
                dockKey={item.key}
                side={side}
                tab={item.editor}
                isActive={active?.key === item.key}
                onSelect={() => selectDockItem(item, side)}
                onClose={onCloseEditorTab}
                onContextMenu={(event, tab) => setTabCtxMenu({ x: event.clientX, y: event.clientY, tab })}
                onDetach={(event) => detachTab(item.key, event.screenX, event.screenY)}
                onTrackPointer={(event) => trackDockPointer(event, item.key)}
              />
            ) : (
              <SortablePreviewTab
                key={item.key}
                id={item.key}
                side={side}
                label={item.label}
                domId={`${dockId}-${side}-tab-${index}`}
                panelId={`${dockId}-${side}`}
                selected={active?.key === item.key}
                onSelect={() => selectDockItem(item, side)}
                onClose={item.contribution.onClose ?? (item.contribution.openOnDemand ? () => closeOnDemandTab(item.preview) : undefined)}
                onDetach={(event) => detachTab(item.key, event.screenX, event.screenY)}
                onTrackPointer={(event) => trackDockPointer(event, item.key)}
              />
            ))}
          </SortableContext>
        </div>}
      >
        {(scroll.left || scroll.right) && (
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              title={t("dock.scrollLeft")}
              disabled={!scroll.left}
              onClick={() => scrollTabBarBy(side, -180)}
              className="w-6.5 h-6.5 rounded-full flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-800/70 disabled:opacity-25 disabled:cursor-default cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title={t("dock.scrollRight")}
              disabled={!scroll.right}
              onClick={() => scrollTabBarBy(side, 180)}
              className="w-6.5 h-6.5 rounded-full flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-800/70 disabled:opacity-25 disabled:cursor-default cursor-pointer transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <button
          type="button"
          title={t("dock.newDoc")}
          aria-label={t("dock.newMarkdownDoc")}
          onClick={() => {
            setFocusedSide(side);
            onCreateNewTab();
          }}
          className="w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-[#2a2a2d] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 dark:focus-visible:ring-zinc-500"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        {panelSplit && items.length === 0 && (
          <button
            type="button"
            title={t("dock.closeSplit")}
            aria-label={t("dock.closeEmptySplit")}
            onClick={() => collapseEmptyPane(side)}
            className="w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-zinc-400 dark:text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-[#2a2a2d] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 dark:focus-visible:ring-zinc-500"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
        {isRightmostSide && (
          <>
            {pluginButtons.length > 0 && (
              <div className="flex items-center gap-1 shrink-0">
                {pluginButtons.map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    title={btn.title || btn.label}
                    onClick={btn.onClick}
                    className="h-6.5 px-2 rounded-md border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] text-[11.5px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#2d2d2e] inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Puzzle aria-hidden="true" className="w-3 h-3 text-zinc-500 dark:text-zinc-400 shrink-0" />
                    <span className="max-w-[96px] truncate">{btn.label}</span>
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              data-panel-split-toggle
              title={splitToggleTitle}
              aria-label={splitToggleTitle}
              aria-pressed={panelSplit}
              onClick={cyclePanelSplit}
              className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 dark:focus-visible:ring-zinc-500 ${
                panelSplit
                  ? "bg-zinc-200/80 text-zinc-900 dark:bg-[#2d2d2e] dark:text-zinc-100"
                  : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-[#2a2a2d]"
              }`}
            >
              <SplitToggleIcon aria-hidden="true" className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </WorkspaceDockStrip>
    );
  }

  // Keep empty panes intact so user-arranged 2/3-column layouts never collapse unexpectedly.
  // Users can populate empty panes via drag/drop, New Document, or close them explicitly.
  function renderEmptyPaneWatermark(side: WorkspaceDockSide) {
    const icon = side === "left"
      ? <FileText className="w-5 h-5" />
      : isThreePane
        ? <Columns3 className="w-5 h-5" />
        : <Columns2 className="w-5 h-5" />;
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-zinc-400 dark:text-zinc-500 select-none">
        {icon}
        <span className="text-xs">{t("dock.emptyPane.hint")}</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setFocusedSide(side);
              onCreateNewTab();
            }}
            className="h-7 px-3 rounded-md border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] text-[12px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#2d2d2e] transition-colors cursor-pointer"
          >
            {t("dock.newDoc")}
          </button>
          {panelSplit && (
            <button
              type="button"
              onClick={() => collapseEmptyPane(side)}
              className="h-7 px-3 rounded-md border border-transparent text-[12px] text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-[#2a2a2d] transition-colors cursor-pointer"
            >
              {t("dock.closeThisPane")}
            </button>
          )}
        </div>
      </div>
    );
  }

  function closeOnDemandTab(previewId: string) {
    const key = previewDockKey(previewId);
    setOpenedOnDemandIds((prev) => {
      if (!prev.has(previewId)) return prev;
      const next = new Set(prev);
      next.delete(previewId);
      return next;
    });
    setDockOrder((prev) => ({
      left: prev.left.filter((id) => id !== key),
      middle: prev.middle.filter((id) => id !== key),
      right: prev.right.filter((id) => id !== key),
    }));
  }

  const handledFocusNonceRef = useRef(0);
  useEffect(() => {
    if (!focusWorkspaceTab || focusWorkspaceTab.nonce === handledFocusNonceRef.current) return;
    if (focusWorkspaceTab.filePath) {
      const targetNorm = focusWorkspaceTab.filePath.replace(/\\/g, "/").toLowerCase();
      const matched = allDockItems.find((entry) => entry.editor?.path && entry.editor.path.replace(/\\/g, "/").toLowerCase() === targetNorm);
      if (!matched) return;
      handledFocusNonceRef.current = focusWorkspaceTab.nonce;
      if (focusWorkspaceTab.side === "other") {
        const targetSide: WorkspaceDockSide = focusedSide === "left" ? "right" : "left";
        if (panelCount < 2) onChangePanelCount(2);
        dockTab(matched.key, targetSide);
        return;
      }
      const side = WORKSPACE_DOCK_SIDES.find((s) => dockedItems[s].some((entry) => entry.key === matched.key)) ?? focusedSide;
      selectDockItem(matched, side);
      return;
    }
    if (!focusWorkspaceTab.id) return;
    handledFocusNonceRef.current = focusWorkspaceTab.nonce;
    const rawId = focusWorkspaceTab.id.replace(/^preview:/, "");
    const onDemand = pluginWorkspaceTabs.find((tab) => tab.id === rawId && tab.openOnDemand);
    if (onDemand && !openedOnDemandIds.has(onDemand.id)) {
      const key = previewDockKey(onDemand.id);
      const targetSide = resolveSideForCount(focusedSide, panelCount);
      setOpenedOnDemandIds((prev) => {
        const next = new Set(prev);
        next.add(onDemand.id);
        return next;
      });
      setDockOrder((prev) => ({
        ...prev,
        [targetSide]: prev[targetSide].includes(key) ? prev[targetSide] : [...prev[targetSide], key],
      }));
      setDockSelection((prev) => ({ ...prev, [targetSide]: key }));
      setFocusedSide(targetSide);
      onChangePreviewPanel(onDemand.id);
      return;
    }
    const item = itemByKey.get(focusWorkspaceTab.id) ?? itemByKey.get(`preview:${focusWorkspaceTab.id}`);
    if (!item) return;
    if (focusWorkspaceTab.side === "other") {
      const targetSide: WorkspaceDockSide = focusedSide === "left" ? "right" : "left";
      if (panelCount < 2) onChangePanelCount(2);
      dockTab(item.key, targetSide);
      return;
    }
    const side = WORKSPACE_DOCK_SIDES.find((s) => dockedItems[s].some((entry) => entry.key === item.key)) ?? null;
    if (side) {
      if (side === "middle" && panelCount < 3) onChangePanelCount(3);
      else if (side === "right" && panelCount < 2) onChangePanelCount(2);
      selectDockItem(item, side);
      return;
    }
    const detached = getDetachedTabLocation(detachedWindowsRef.current, item.key);
    if (detached) {
      const workspace = detachedWindowsRef.current[detached.windowId];
      workspace.window.focus();
      selectDetachedItem(detached.windowId, detached.side, item.key);
    }
  }, [focusWorkspaceTab?.nonce, allDockItems]);

  const workspaceTabViews: WorkspaceTabViews = {
    editor: {
      settings,
      workspaceTrees,
      commands: pluginEditorCommands,
      menuItems: pluginEditorMenuItems,
      extensions: pluginEditorExtensions,
      completionSources: pluginEditorCompletionSources,
      panels: pluginEditorPanels,
      tools: pluginEditorTools,
      surface: getEditorSurface,
      reportSourceLine: setActiveSourceLine,
    },
    activeEditor: attachedEditorView,
    editorViewRef,
    activeSourceLine,
    navigateToEditorLine,
    isResizing: draggingDividerRef,
    openContextMenu: (event, items) => {
      event.preventDefault();
      setTabCtxMenu(null);
      setEditorCtxMenu({
        x: event.clientX, y: event.clientY, ownerDocument: event.currentTarget.ownerDocument, items,
      });
    },
    dom: (render) => <PluginDomHost render={render} className="flex-1 min-h-0 overflow-hidden" />,
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden relative">
      {/* Native Drag Drop Overlay */}
      {isDragging && (
        <div className="absolute inset-3 z-50 rounded-2xl border-2 border-dashed border-(--drag-highlight) bg-white/85 dark:bg-[#151517]/90 backdrop-blur-xs flex items-center justify-center pointer-events-none">
          <div className="w-14 h-14 rounded-2xl bg-zinc-900 dark:bg-[#f9fafb] text-white dark:text-[#151517] flex items-center justify-center shadow-lg">
            <FileUp className="w-7 h-7" />
          </div>
        </div>
      )}

      {/* External Plugin Ribbon Toolbar (only rendered when external plugins contribute ribbon tabs) */}
      {pluginRibbonTabs.length > 0 && (
        <RuleRibbon
          activeMdPreset={activeMdPreset}
          availableFonts={availableFonts}
          availableMathFonts={availableMathFonts}
          onUpdateMdPreset={onUpdateMdPreset}
          groupWidths={ribbonGroupWidths}
          locked={ribbonLocked}
          onLockedChange={onRibbonLockedChange}
          onResizeGroupWidth={onResizeRibbonGroup}
          pluginRibbonTabs={pluginRibbonTabs}
        />
      )}

      {/* Resizable editor and secondary pane */}
      <DndContext
        sensors={tabSensors}
        collisionDetection={pointerWithin}
        onDragStart={({ active }) => setDraggedTab(String(active.id))}
        onDragCancel={() => {
          stopTrackingDockPointer.current?.();
          if (draggedTab) updateDropFeedback(draggedTab, null);
          setDraggedTab(null);
        }}
        onDragEnd={() => setDraggedTab(null)}
      >
      <div ref={splitContainerRef} className="flex-1 flex min-h-0 overflow-hidden relative">
        <div
          ref={setInactiveDockHost}
          aria-hidden="true"
          data-dock-inactive-parking
          className="dock-inactive-parking"
        />
        <div
          ref={dragShieldRef}
          style={{ display: "none" }}
          className="absolute inset-0 z-30 cursor-col-resize"
        />

        {/* PRIMARY EDITOR GROUP: one unified tab strip for documents and tools */}
        <div
          ref={leftPaneRef}
          style={{
            width: isThreePane
              ? `${threePaneWidths[0]}%`
              : panelSplit
                ? `${twoPaneWidths[0]}%`
                : "100%",
            contain: "layout style",
          }}
          className="flex flex-col min-w-0 min-h-0 h-full overflow-hidden bg-white dark:bg-[#151517] shrink-0 motion-safe:transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
          onPointerDownCapture={() => setFocusedSide("left")}
          onFocusCapture={() => setFocusedSide("left")}
        >
          {renderDockStrip("left")}
          <div data-dock-content="left" className="relative flex flex-1 flex-col min-h-0 overflow-hidden">
            <div id={`${dockId}-left`} ref={setLeftDockHost} className="flex flex-1 flex-col min-h-0 overflow-hidden">
              {!leftActive && availableDocks.middle.length === 0 && availableDocks.right.length === 0
                && documentContribution?.renderView({ detached: false, visible: true }, workspaceTabViews)}
            </div>
            {!leftActive && (availableDocks.middle.length > 0 || availableDocks.right.length > 0) && (
              renderEmptyPaneWatermark("left")
            )}
          </div>
        </div>

        {/* FIRST DRAGGABLE DIVIDER (between left and middle/right) */}
        {panelSplit && (
          <div
            role="separator"
            aria-label={isThreePane ? t("dock.resizeLeftMiddle") : t("dock.resizeLeftRight")}
            aria-orientation="vertical"
            aria-valuemin={MIN_PANE_PCT}
            aria-valuemax={isThreePane ? Math.round(threePaneWidths[0] + threePaneWidths[1] - MIN_PANE_PCT) : 100 - MIN_PANE_PCT}
            aria-valuenow={Math.round(isThreePane ? threePaneWidths[0] : twoPaneWidths[0])}
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
              e.preventDefault();
              const delta = e.key === "ArrowRight" ? 4 : -4;
              if (isThreePane) {
                const pairSum = threePaneWidths[0] + threePaneWidths[1];
                const w0 = clampPaneWidth(threePaneWidths[0] + delta, MIN_PANE_PCT, pairSum - MIN_PANE_PCT);
                onChangePaneWidths([w0, pairSum - w0, threePaneWidths[2]]);
              } else {
                const w0 = clampPaneWidth(twoPaneWidths[0] + delta, MIN_PANE_PCT, 100 - MIN_PANE_PCT);
                onChangePaneWidths([w0, 100 - w0]);
              }
            }}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              activeDividerIndexRef.current = 0;
              draggingDividerRef.current = true;
              if (dragShieldRef.current) dragShieldRef.current.style.display = "block";
              if (leftPaneRef.current) leftPaneRef.current.style.transitionProperty = "none";
              if (middlePaneRef.current) middlePaneRef.current.style.transitionProperty = "none";
            }}
            title={t("common.resizeWidth")}
            className="group relative z-10 w-px shrink-0 cursor-col-resize bg-zinc-200/80 dark:bg-[#2a2a2d] transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-zinc-400/90 dark:hover:bg-zinc-500 active:bg-zinc-600 dark:active:bg-zinc-300 before:content-[''] before:pointer-events-none before:absolute before:inset-y-0 before:-left-px before:-right-px before:bg-zinc-400/50 dark:before:bg-zinc-400/35 before:opacity-0 before:transition-opacity before:duration-200 before:ease-[cubic-bezier(0.22,1,0.36,1)] hover:before:opacity-100 active:before:opacity-100 after:content-[''] after:absolute after:inset-y-0 after:-left-[5px] after:-right-[5px] after:z-20 after:cursor-col-resize focus-visible:outline-none focus-visible:bg-zinc-500 dark:focus-visible:bg-zinc-400"
          />
        )}

        {/* MIDDLE PANE (only in 3-pane mode) */}
        {isThreePane && (
          <div
            ref={middlePaneRef}
            data-workspace-group="middle"
            style={{ width: `${threePaneWidths[1]}%`, contain: "layout style" }}
            className="relative flex flex-col min-w-0 min-h-0 h-full overflow-hidden bg-[#f5f5f7] dark:bg-[#151517] shrink-0 motion-safe:transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            onPointerDownCapture={() => setFocusedSide("middle")}
            onFocusCapture={() => setFocusedSide("middle")}
          >
            {renderDockStrip("middle")}
            <div data-dock-content="middle" className="relative flex flex-1 flex-col min-h-0 overflow-hidden">
              <div id={`${dockId}-middle`} ref={setMiddleDockHost} className="flex flex-1 flex-col min-h-0 overflow-hidden" />
              {!availableDocks.middle.length && renderEmptyPaneWatermark("middle")}
            </div>
          </div>
        )}

        {/* SECOND DRAGGABLE DIVIDER (between middle and right in 3-pane mode) */}
        {isThreePane && (
          <div
            role="separator"
            aria-label={t("dock.resizeMiddleRight")}
            aria-orientation="vertical"
            aria-valuemin={Math.round(threePaneWidths[0] + MIN_PANE_PCT)}
            aria-valuemax={100 - MIN_PANE_PCT}
            aria-valuenow={Math.round(threePaneWidths[0] + threePaneWidths[1])}
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
              e.preventDefault();
              const delta = e.key === "ArrowRight" ? 4 : -4;
              const w1 = clampPaneWidth(threePaneWidths[1] + delta, MIN_PANE_PCT, 100 - threePaneWidths[0] - MIN_PANE_PCT);
              onChangePaneWidths([threePaneWidths[0], w1, 100 - threePaneWidths[0] - w1]);
            }}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              activeDividerIndexRef.current = 1;
              draggingDividerRef.current = true;
              if (dragShieldRef.current) dragShieldRef.current.style.display = "block";
              if (leftPaneRef.current) leftPaneRef.current.style.transitionProperty = "none";
              if (middlePaneRef.current) middlePaneRef.current.style.transitionProperty = "none";
            }}
            title={t("common.resizeWidth")}
            className="group relative z-10 w-px shrink-0 cursor-col-resize bg-zinc-200/80 dark:bg-[#2a2a2d] transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-zinc-400/90 dark:hover:bg-zinc-500 active:bg-zinc-600 dark:active:bg-zinc-300 before:content-[''] before:pointer-events-none before:absolute before:inset-y-0 before:-left-px before:-right-px before:bg-zinc-400/50 dark:before:bg-zinc-400/35 before:opacity-0 before:transition-opacity before:duration-200 before:ease-[cubic-bezier(0.22,1,0.36,1)] hover:before:opacity-100 active:before:opacity-100 after:content-[''] after:absolute after:inset-y-0 after:-left-[5px] after:-right-[5px] after:z-20 after:cursor-col-resize focus-visible:outline-none focus-visible:bg-zinc-500 dark:focus-visible:bg-zinc-400"
          />
        )}

        {panelSplit && (
          <div
            data-workspace-group="right"
            className="relative flex flex-1 flex-col min-w-0 min-h-0 h-full overflow-hidden bg-[#f0f0f2] dark:bg-[#151517]"
            onPointerDownCapture={() => setFocusedSide("right")}
            onFocusCapture={() => setFocusedSide("right")}
          >
            {renderDockStrip("right")}
            <div data-dock-content="right" className="relative flex flex-1 flex-col min-h-0 overflow-hidden">
              <div id={`${dockId}-right`} ref={setRightDockHost} className="flex flex-1 flex-col min-h-0 overflow-hidden" />
              {!availableDocks.right.length && renderEmptyPaneWatermark("right")}
            </div>
          </div>
        )}

        {dropPreview && (
          <div
            aria-hidden="true"
            data-drop-preview={dropPreview.kind}
            style={dropPreview.kind === "split-right"
              ? panelCount === 2
                ? { left: "66.666%", right: 0 }
                : { left: "50%", right: 0 }
              : isThreePane
                ? dropPreview.side === "left"
                  ? { left: 0, width: `${threePaneWidths[0]}%` }
                  : dropPreview.side === "middle"
                    ? { left: `${threePaneWidths[0]}%`, width: `${threePaneWidths[1]}%` }
                    : { left: `${threePaneWidths[0] + threePaneWidths[1]}%`, right: 0 }
                : dropPreview.side === "left"
                  ? { left: 0, width: panelSplit ? `${twoPaneWidths[0]}%` : "50%" }
                  : { left: panelSplit ? `${twoPaneWidths[0]}%` : "50%", right: 0 }}
            className="pointer-events-none absolute bottom-0 top-10 z-20 p-1.5"
          >
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-md border-2 border-zinc-400/80 bg-zinc-400/25 text-zinc-700 dark:border-zinc-300/70 dark:bg-zinc-300/20 dark:text-zinc-100">
              {dropPreview.kind === "split-right" ? (
                panelCount === 2 ? <Columns3 className="w-5 h-5 opacity-80" /> : <Columns2 className="w-5 h-5 opacity-80" />
              ) : (
                <FileText className="w-5 h-5 opacity-80" />
              )}
              <span className="rounded-md bg-white/90 px-2.5 py-1 text-xs font-medium text-zinc-800 shadow-sm dark:bg-[#2a2a2d] dark:text-zinc-100">
                {dropPreview.kind === "split-right"
                  ? panelCount === 2 ? t("dock.drop.splitThird") : t("dock.drop.splitRight")
                  : dropPreview.side === "left"
                    ? t("dock.drop.moveLeft")
                    : dropPreview.side === "middle"
                      ? t("dock.drop.moveMiddle")
                      : t("dock.drop.moveRight")}
              </span>
            </div>
          </div>
        )}
      </div>

      <DragOverlay dropAnimation={null}>
        {draggedTab && (
          <div className="px-3 py-1.5 text-xs rounded-md border border-zinc-300 dark:border-[#43454a] bg-white dark:bg-[#222224] text-zinc-900 dark:text-zinc-100 shadow-lg cursor-grabbing">
            {itemByKey.get(draggedTab)?.label}
          </div>
        )}
      </DragOverlay>
      </DndContext>

      {dockNotice && (
        <div role="status" className="absolute right-3 bottom-8 z-20 flex items-center gap-3 px-3 py-2 text-xs rounded-md border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] shadow-lg">
          {dockNotice}
          <button type="button" onClick={() => setDockNotice("")} aria-label={t("dock.closeNotice")} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {Object.entries(detachedWindows).map(([id, detached]) => {
        if (detached.window.closed) return null;
        const group = detached[detached.focusedSide];
        const active = group?.active ?? detached.left.active ?? detached.right?.active;
        return (
          <DetachedWorkspaceWindow
            key={id}
            id={id}
            label={(active && itemByKey.get(active)?.label) || t("dock.workspaceTitle")}
            dark={isDarkUi}
            detached={detached}
            items={detachedItems}
            drop={externalTarget?.kind === "tab" && externalTarget.windowId === id ? externalTarget : undefined}
            preview={dropPreview?.windowId === id
              ? dropPreview.kind === "split-right"
                ? { kind: "split-right" }
                : { kind: "pane", side: dropPreview.side }
              : null}
            dragging={draggedDetachedTab ?? undefined}
            onSplit={() => toggleDetachedSplit(id)}
            onMount={mountDetachedHost}
            onSelect={(side, key) => selectDetachedItem(id, side, key)}
            onAdd={(side, key) => moveToDetachedGroup(key, id, side)}
            onReturn={(key) => dockTab(key, panelSplit ? (detached.origins[key] ?? "left") : "left")}
            onDrag={(...args) => handleWindowDockDrag(id, ...args)}
          />
        );
      })}
      {allDockItems.map((item) => {
        const target = getDockTarget(item.key);
        if (target) mountedDockItems.current.add(item.key);
        if (!item.contribution.mountImmediately && !mountedDockItems.current.has(item.key)) return null;
        return (
          <DockedWorkspaceContent key={item.key} target={target} inactiveTarget={inactiveDockHost}>
            {item.contribution.renderView({
              document: item.editor,
              ownerDocument: target?.ownerDocument,
              detached: detachedTabs.has(item.key),
              visible: Boolean(target),
            }, workspaceTabViews)}
          </DockedWorkspaceContent>
        );
      })}

      {/* Plugin Status Bar Strip (only rendered when plugins contribute status bar items) */}
      {pluginStatusBarItems.length > 0 && (
        <div className="shrink-0 h-6.5 px-3 border-t border-zinc-200/80 dark:border-[#2c2c2e] bg-[#f6f6f7] dark:bg-[#1b1b1c] flex items-center justify-between gap-3 text-[11px] text-zinc-500 dark:text-zinc-400 select-none">
          <div className="flex items-center gap-2 min-w-0">
            {pluginStatusBarItems
              .filter((i) => i.align !== "right")
              .map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.title}
                  onClick={item.onClick}
                  className={
                    item.onClick
                      ? "hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer truncate"
                      : "cursor-default truncate"
                  }
                >
                  {item.text}
                </button>
              ))}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {pluginStatusBarItems
              .filter((i) => i.align === "right")
              .map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.title}
                  onClick={item.onClick}
                  className={
                    item.onClick
                      ? "hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                      : "cursor-default"
                  }
                >
                  {item.text}
                </button>
              ))}
          </div>
        </div>
      )}

      {/* Context menu shared by workspace tab views. */}
      {createPortal(
        <AnimatePresence>
          {editorCtxMenu && editorCtxMenu.items.length > 0 && (
            <motion.div
              ref={editorCtxMenuRef}
              initial={{ opacity: 0, scale: 0.96, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: -4 }}
              transition={{ duration: 0.11, ease: [0.22, 1, 0.36, 1] }}
              onMouseDown={(e) => {e.preventDefault(); e.stopPropagation();}}
              style={{
                maxHeight: "calc(100vh - 16px)", overflowY: "auto",
                left: `${editorCtxMenuPos?.left ?? Math.max(8, Math.min(editorCtxMenu.x, (editorCtxMenu.ownerDocument.defaultView ?? window).innerWidth - 220))}px`,
                top: `${editorCtxMenuPos?.top ?? Math.max(8, Math.min(editorCtxMenu.y, (editorCtxMenu.ownerDocument.defaultView ?? window).innerHeight - 400))}px`,
              }}
              className="fixed z-[9995] min-w-[200px] py-1 rounded-lg border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#1b1b1c] shadow-xl text-[12px] text-zinc-700 dark:text-zinc-200"
            >
              {editorCtxMenu.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={item.disabled}
                  style={{opacity: item.disabled ? .45 : 1}}
                  onClick={async () => {
                    setEditorCtxMenu(null);
                    try { await item.onClick(); }
                    catch (error) { window.alert(t("dock.actionFailed", { error: String(error) })); }
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-between gap-4 cursor-pointer"
                >
                  <span className="truncate">{item.label}</span>
                  {item.shortcut && (
                    <span className="text-[10.5px] font-mono text-zinc-400 dark:text-zinc-500 shrink-0">
                      {item.shortcut}
                    </span>
                  )}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>,
        editorCtxMenu?.ownerDocument.body ?? document.body
      )}

      {/* Tab Context Menu (portaled to document.body) */}
      {createPortal(
        <AnimatePresence>
          {tabCtxMenu && (
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: -4 }}
              transition={{ duration: 0.11, ease: [0.22, 1, 0.36, 1] }}
              onMouseDown={(e) => e.stopPropagation()}
              style={{
                left: `${Math.min(tabCtxMenu.x, window.innerWidth - 180)}px`,
                top: `${Math.min(tabCtxMenu.y, window.innerHeight - 170)}px`,
              }}
              className="fixed z-[9995] min-w-[164px] py-1 rounded-lg border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#1b1b1c] shadow-xl text-[12px] text-zinc-700 dark:text-zinc-200"
            >
              <button
                type="button"
                onClick={() => {
                  const id = tabCtxMenu.tab.id;
                  setTabCtxMenu(null);
                  onCloseEditorTab(id);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                {t("dock.ctx.close")}
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = tabCtxMenu.tab.id;
                  setTabCtxMenu(null);
                  onCloseOtherTabs(id);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                {t("dock.ctx.closeOthers")}
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = tabCtxMenu.tab.id;
                  setTabCtxMenu(null);
                  onCloseRightTabs(id);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                {t("dock.ctx.closeRight")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTabCtxMenu(null);
                  onCloseAllTabs();
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                {t("dock.ctx.closeAll")}
              </button>
              {tabCtxMenu.tab.path && !tabCtxMenu.tab.isVirtual && (
                <>
                  <div className="my-1 h-px bg-zinc-200/80 dark:bg-zinc-800" />
                  <button
                    type="button"
                    onClick={() => {
                      const p = tabCtxMenu.tab.path;
                      setTabCtxMenu(null);
                      handleOpenSystem(p, true);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    {t("common.revealInExplorer")}
                  </button>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
});
