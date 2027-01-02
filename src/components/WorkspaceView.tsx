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
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext, horizontalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS as DndCSS } from "@dnd-kit/utilities";
import {
  FileText,
  FileUp,
  Plus,
  Puzzle,
  X,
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
import { isTextInputHistoryShortcut } from "../utils/textInputShortcuts";
import { createShortcutSequenceHandler } from "../plugins/shortcutSequences";
import { finishEditorZoom } from "../editor/markdown/editorZoom";
import { smoothScrollEditorToLine } from "../utils/editorScroll";
import { folderKey } from "../utils/workspaceSelection";
import { EMPTY_DOCK_GROUP, moveDockTab, reconcileDockGroups, resizeDockPair, type DockGroup, type SavedDockGroup } from "../utils/workspaceDockLayout";
import { useWorkspaceDocuments } from "../documents/workspaceDocuments";
import { PluginDomHost } from "./PluginDomHost";
import { closeWorkspaceWindow, detachedGroupHost, DetachedWorkspaceWindow, DockedWorkspaceContent, focusWorkspaceWindow, openWorkspaceWindow, withoutGroupTab, WORKSPACE_DOCK_SIDES, WorkspaceDockStrip, workspaceWindowLabel, type DetachedTabDrag, type DetachedWorkspaceGroups, type WorkspaceDockSide } from "./WorkspaceDock";
import type { EditorPanelContribution, WorkspaceMenuItem, EditorSection, EditorToolContext, EditorToolContribution, EditorToolRequest, WorkspaceEditorSurface, WorkspaceTabContribution, WorkspaceTabViews } from "../plugins/workspaceTabs";
import { useI18n } from "../i18n";
import { RuleRibbon } from "./RuleRibbon";

interface WorkspaceViewProps {
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  legacyPanelCount: WorkspacePaneCount;
  legacyPaneWidths: number[];
  savedDockLayout?: SavedDockGroup[];
  onChangeDockLayout: (layout: SavedDockGroup[]) => void;
  previewPanelId: string;
  focusWorkspaceTab?: { id?: string; filePath?: string; side?: "other"; toggle?: boolean; nonce: number } | null;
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
  colorScheme: import("../types").ColorSchemeId;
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
  side: string;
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
      className={`workspace-tab group relative flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-t-[10px] border border-transparent ${onClose ? "pl-3 pr-1.5" : "px-3"} min-w-[92px] max-w-[190px] cursor-pointer touch-none transition-colors duration-150 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--pagella-accent) ${
        isDragging
          ? "workspace-tab-active text-(--text-primary) opacity-90 shadow-lg"
          : selected
          ? "workspace-tab-active text-(--text-primary)"
          : "text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary)"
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
          className="w-4.5 h-4.5 rounded-full flex items-center justify-center shrink-0 text-(--text-secondary) transition-all hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) cursor-pointer"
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
  side: string;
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
      className={`workspace-tab group relative flex h-9 items-center gap-1.5 rounded-t-[10px] border border-transparent pl-2.5 pr-1.5 max-w-[200px] min-w-[92px] shrink-0 cursor-pointer touch-none transition-colors duration-150 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--pagella-accent) ${
        isDragging
          ? "workspace-tab-active text-(--text-primary) opacity-90 shadow-lg"
          : isActive
          ? "workspace-tab-active text-(--text-primary)"
          : "text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary)"
      }`}
    >
      <FileText
        className={`w-3.5 h-3.5 shrink-0 ${
          isActive ? "text-(--text-primary)" : "text-(--text-secondary)"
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
        className="w-4.5 h-4.5 rounded-full flex items-center justify-center shrink-0 text-(--text-secondary) transition-colors hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) cursor-pointer"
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

type DockDropTarget = { kind: "tab"; before?: string } & (
  { side: string; windowId?: undefined } | { side: WorkspaceDockSide; windowId: string }
);
type PaneDropTarget = { kind: "pane" } & (
  { side: string; windowId?: undefined } | { side: WorkspaceDockSide; windowId: string }
);
type SplitRightDropTarget = { kind: "split-right" } & (
  { side: string; windowId?: undefined } | { side?: undefined; windowId: string }
);
type WorkspaceDropTarget = DockDropTarget | PaneDropTarget | SplitRightDropTarget;
type DropPreview = (PaneDropTarget | SplitRightDropTarget) & { key: string };
type DetachedWindows = Record<string, DetachedWorkspaceGroups>;

function WorkspaceDropIndicator({ containerRef, target }: {
  containerRef: React.RefObject<HTMLDivElement | null>;
  target: { side: string; kind: DropPreview["kind"] } | null;
}) {
  const indicatorRef = useRef<HTMLDivElement>(null);
  const side = target?.side;
  const kind = target?.kind;
  useLayoutEffect(() => {
    const indicator = indicatorRef.current;
    const container = containerRef.current;
    if (!indicator || !container) return;
    const pane = side && container.querySelector(`[data-dock-content="${CSS.escape(side)}"]`);
    if (!pane || !kind) {
      delete indicator.dataset.dropPreview;
      return;
    }
    if (!indicator.dataset.dropPreview) {
      indicator.toggleAttribute("data-moving", Number(getComputedStyle(indicator).opacity) > 0);
    }
    const position = () => {
      const viewport = container.getBoundingClientRect();
      const bounds = pane.getBoundingClientRect();
      const width = kind === "split-right" ? bounds.width / 2 : bounds.width;
      const x = bounds.right - viewport.left - width;
      indicator.style.transform = `translate(${x}px, ${bounds.top - viewport.top}px)`;
      indicator.style.width = `${width}px`;
      indicator.style.height = `${bounds.height}px`;
    };
    position();
    indicator.dataset.dropPreview = kind;
    const observer = new ResizeObserver(position);
    observer.observe(pane);
    observer.observe(container);
    container.addEventListener("scroll", position, { passive: true });
    return () => {
      observer.disconnect();
      container.removeEventListener("scroll", position);
      indicator.setAttribute("data-moving", "");
    };
  }, [containerRef, kind, side]);

  return <div ref={indicatorRef} aria-hidden="true" className="workspace-drop-preview" />;
}

const MIN_GROUP_WIDTH = 120;

function updateHosts(hosts: Record<string, HTMLDivElement>, id: string, node: HTMLDivElement | null) {
  if (node) return hosts[id] === node ? hosts : { ...hosts, [id]: node };
  if (!hosts[id]) return hosts;
  const next = { ...hosts };
  delete next[id];
  return next;
}

function WorkspaceGroupHost({ id, panelId, onMount, children }: {
  id: string;
  panelId: string;
  onMount: (id: string, node: HTMLDivElement | null) => void;
  children?: React.ReactNode;
}) {
  const setHost = useCallback((node: HTMLDivElement | null) => onMount(id, node), [id, onMount]);
  return (
    <div id={panelId} ref={setHost} className="relative flex flex-1 flex-col min-h-0 overflow-hidden">
      {children}
    </div>
  );
}

function persistentDockKey(item: WorkspaceTabItem): string | undefined {
  if (item.editor) return item.editor.path ? `document:${folderKey(item.editor.path)}` : undefined;
  return item.contribution.scope === "singleton" ? item.key : undefined;
}

function restoreDockGroups(
  items: WorkspaceTabItem[],
  saved: SavedDockGroup[] | undefined,
  legacyCount: WorkspacePaneCount,
  legacyWidths: number[],
): DockGroup[] {
  if (saved) {
    const keys = new Map(items.map((item) => [persistentDockKey(item), item.key]));
    return saved.map((group, index) => ({
      id: `group-${index}`,
      weight: group.weight,
      tabs: group.tabs.flatMap((tab) => keys.get(tab) ?? []),
      active: group.active ? keys.get(group.active) : undefined,
    }));
  }
  const sides = legacyCount === 3 ? ["left", "middle", "right"] : legacyCount === 2 ? ["left", "right"] : ["left"];
  return sides.map((side, index) => ({
    id: side,
    weight: Number.isFinite(legacyWidths[index]) && legacyWidths[index] > 0 ? legacyWidths[index] : 48,
    tabs: items.filter(({ contribution }) => {
      if (legacyCount === 1) return true;
      const preferred = contribution.defaultSide;
      return (legacyCount === 2 && preferred === "middle" ? "right" : preferred) === side;
    }).map(({ key }) => key),
  }));
}

function getDetachedTabLocation(windows: DetachedWindows, key: string) {
  for (const [windowId, workspace] of Object.entries(windows)) {
    for (const side of WORKSPACE_DOCK_SIDES) {
      if (workspace[side]?.tabs.includes(key)) return { windowId, side };
    }
  }
  return undefined;
}

const editorDockKey = (tab: EditorTab) => `editor:${tab.dockId ?? tab.id}`;
const previewDockKey = (id: string) => `preview:${id}`;

export const WorkspaceView: React.FC<WorkspaceViewProps> = React.memo(({
  viewMode,
  onChangeViewMode,
  legacyPanelCount,
  legacyPaneWidths,
  savedDockLayout,
  onChangeDockLayout,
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
  colorScheme,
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
  const dockId = useId();
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const [dockGroups, setDockGroups] = useState<DockGroup[] | null>(null);
  const [focusedGroup, setFocusedGroup] = useState(EMPTY_DOCK_GROUP.id);
  const handledFocusNonceRef = useRef(0);
  const [detachedWindows, setDetachedWindows] = useState<DetachedWindows>({});
  const detachedWindowsRef = useRef(detachedWindows);
  const [dockHosts, setDockHosts] = useState<Record<string, HTMLDivElement>>({});
  const [inactiveDockHost, setInactiveDockHost] = useState<HTMLDivElement | null>(null);
  const [detachedHosts, setDetachedHosts] = useState<Record<string, HTMLDivElement>>({});
  const mountedDockItems = useRef(new Set<string>());
  const viewerKeys = useRef(new Set<string>());
  useEffect(() => {
    const current = new Set(previewTabs.filter(tab => tab.scope === "file").map(tab => previewDockKey(tab.id)));
    const removed = new Set([...viewerKeys.current].filter(key => !current.has(key)));
    viewerKeys.current = current;
    if (!removed.size) return;
    for (const key of removed) mountedDockItems.current.delete(key);
  }, [previewTabs]);
  const stopTrackingDockPointer = useRef<(() => void) | null>(null);
  const mountDockHost = useCallback((key: string, node: HTMLDivElement | null) => {
    setDockHosts((prev) => updateHosts(prev, key, node));
  }, []);
  const mountDetachedHost = useCallback((key: string, node: HTMLDivElement | null) => {
    setDetachedHosts((prev) => updateHosts(prev, key, node));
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
  const attachedItems = useMemo(() => allDockItems.filter(({ key }) => !detachedTabs.has(key)), [allDockItems, detachedTabs]);
  const groups = useMemo(() => reconcileDockGroups(
    dockGroups ?? restoreDockGroups(attachedItems, savedDockLayout, legacyPanelCount, legacyPaneWidths),
    attachedItems.map(({ key }) => key),
    focusedGroup,
  ), [dockGroups, attachedItems, focusedGroup, legacyPanelCount, legacyPaneWidths, savedDockLayout]);
  const focusedSide = groups.some(({ id }) => id === focusedGroup) ? focusedGroup : groups[0].id;
  const groupTabs = useMemo(() => Object.fromEntries(groups.map(({ id, tabs }) =>
    [id, tabs.flatMap((key) => itemByKey.get(key) ?? [])],
  )), [groups, itemByKey]);
  const activeBySide: Record<string, WorkspaceTabItem | undefined> = Object.fromEntries(groups.map((group) => {
    const items = groupTabs[group.id];
    const active = items.find(({ key }) => key === group.active)
      ?? items.find(({ editor }) => editor?.id === activeTabId)
      ?? items.find(({ editor }) => editor)
      ?? (groups.length > 1 || activeDoc ? items.find(({ preview }) => preview === previewPanelId) ?? items[0] : undefined);
    return [group.id, active];
  }));
  const activeKeys = groups.map(({ id }) => activeBySide[id]?.key).join("|");
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const focusedSideRef = useRef(focusedSide);
  focusedSideRef.current = focusedSide;

  useLayoutEffect(() => {
    if ((dockGroups || attachedItems.length) && groups !== dockGroups) setDockGroups(groups);
  }, [attachedItems.length, dockGroups, groups]);

  const groupGeometry = JSON.stringify(groups.map(({ id, weight }) => [id, weight]));
  const prevGroupIdsRef = useRef<string[]>([]);
  const prevGroupRectsRef = useRef<Map<string, { left: number; width: number }>>(new Map());
  const animatingGroupsRef = useRef(false);

  const captureGroupRects = useCallback(() => {
    const container = splitContainerRef.current;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    const rects = new Map<string, { left: number; width: number }>();
    for (const pane of container.querySelectorAll<HTMLElement>("[data-workspace-group]")) {
      const id = pane.dataset.workspaceGroup;
      if (!id) continue;
      const rect = pane.getBoundingClientRect();
      rects.set(id, { left: rect.left - containerRect.left, width: rect.width });
    }
    prevGroupRectsRef.current = rects;
  }, []);

  useEffect(() => {
    const container = splitContainerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => {
      if (!draggingDividerRef.current && !animatingGroupsRef.current) {
        captureGroupRects();
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [captureGroupRects]);

  useLayoutEffect(() => {
    const container = splitContainerRef.current;
    if (!container) return;
    const panes = [...container.querySelectorAll<HTMLElement>("[data-workspace-group]")];
    const containerRect = container.getBoundingClientRect();
    const nextIds = panes.map(pane => pane.dataset.workspaceGroup!);
    const prevIds = prevGroupIdsRef.current;
    const prevRects = prevGroupRectsRef.current;
    const nextRects = new Map<string, { left: number; width: number }>();
    for (const pane of panes) {
      const id = pane.dataset.workspaceGroup;
      if (!id) continue;
      const rect = pane.getBoundingClientRect();
      nextRects.set(id, { left: rect.left - containerRect.left, width: rect.width });
    }

    const removedGroup = prevIds.some((id) => !nextIds.includes(id));
    const addedGroup = prevIds.length > 0 && nextIds.some((id) => !prevIds.includes(id));
    const reduceMotion =
      typeof window !== "undefined" &&
      (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
        document.documentElement.dataset.motion === "off");

    prevGroupIdsRef.current = nextIds;

    if (
      (removedGroup || addedGroup) &&
      !reduceMotion &&
      !draggingDividerRef.current &&
      prevRects.size > 0 &&
      panes.length > 0
    ) {
      const animations: Animation[] = [];
      for (let i = 0; i < panes.length; i++) {
        const pane = panes[i];
        const id = pane.dataset.workspaceGroup;
        const prev = id ? prevRects.get(id) : undefined;
        const next = id ? nextRects.get(id) : undefined;
        if (!next) continue;
        if (!prev) {
          // Newly docked split group: unfold smoothly out of its adjacent seam
          // using GPU-composited properties only (zero layout reflow).
          const fromLeft = i > 0;
          pane.getAnimations().forEach((anim) => anim.cancel());
          const anim = pane.animate(
            [
              {
                opacity: 0.45,
                transform: `translate3d(${fromLeft ? -16 : 16}px, 0, 0)`,
                clipPath: fromLeft
                  ? `inset(0px ${next.width}px 0px 0px)`
                  : `inset(0px 0px 0px ${next.width}px)`,
              },
              {
                opacity: 1,
                transform: "translate3d(0, 0, 0)",
                clipPath: "inset(0px 0px 0px 0px)",
              },
            ],
            {
              duration: 240,
              easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            },
          );
          animations.push(anim);
          continue;
        }
        if (!removedGroup) continue;
        const pL = prev.left;
        const pR = prev.left + prev.width;
        const nL = next.left;
        const nR = next.left + next.width;
        if (Math.abs(pL - nL) < 1 && Math.abs(pR - nR) < 1) continue;
        const tx0 = pL < nL ? pL - nL : pR > nR ? pR - nR : 0;
        const clipLeft0 = Math.max(0, pL - (nL + tx0));
        const clipRight0 = Math.max(0, nR + tx0 - pR);
        pane.getAnimations().forEach((anim) => anim.cancel());
        // Animate only GPU-composited properties (transform + clip-path) so heavy
        // panes like Mord never trigger per-frame layout reflow or ResizeObserver storms.
        const anim = pane.animate(
          [
            {
              transform: Math.abs(tx0) >= 1 ? `translate3d(${tx0}px, 0, 0)` : "translate3d(0, 0, 0)",
              clipPath: `inset(0px ${clipRight0}px 0px ${clipLeft0}px)`,
            },
            {
              transform: "translate3d(0, 0, 0)",
              clipPath: "inset(0px 0px 0px 0px)",
            },
          ],
          {
            duration: 240,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          },
        );
        animations.push(anim);
      }

      if (animations.length > 0) {
        animatingGroupsRef.current = true;
        prevGroupRectsRef.current = nextRects;
        void Promise.allSettled(animations.map((anim) => anim.finished)).then(() => {
          animatingGroupsRef.current = false;
          captureGroupRects();
        });
        return;
      }
    }

    prevGroupRectsRef.current = nextRects;
  }, [groupGeometry, captureGroupRects]);

  useEffect(() => {
    if (!dockGroups) return;
    const keys = new Map(attachedItems.map((item) => [item.key, persistentDockKey(item)]));
    const next = groups.flatMap((group) => {
      const tabs = group.tabs.flatMap((key) => keys.get(key) ?? []);
      return tabs.length ? [{ tabs, active: group.active ? keys.get(group.active) : undefined, weight: group.weight }] : [];
    });
    if (JSON.stringify(next) !== JSON.stringify(savedDockLayout)) onChangeDockLayout(next);
  }, [attachedItems, dockGroups, groups, onChangeDockLayout, savedDockLayout]);

  function setGroupActive(id: string, key: string) {
    setDockGroups((current) => {
      const layout = current ?? groupsRef.current;
      const group = layout.find((entry) => entry.id === id);
      if (!group || group.active === key || !group.tabs.includes(key)) return current;
      return layout.map((entry) => entry === group ? { ...entry, active: key } : entry);
    });
  }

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
  const activeEditorSide = groups.find(({ tabs: keys }) => keys.some((key) => itemByKey.get(key)?.editor?.id === activeTabId))?.id;
  const activeEditorItem = tabs.find((tab) => tab.id === activeTabId);
  const activeEditorDockKey = activeEditorItem ? editorDockKey(activeEditorItem) : undefined;
  const lastEditorDock = useRef("");
  useLayoutEffect(() => {
    const location = `${activeEditorSide ?? "window"}:${activeEditorDockKey ?? ""}`;
    if (lastEditorDock.current === location) return;
    lastEditorDock.current = location;
    if (activeEditorSide && activeEditorDockKey) {
      setGroupActive(activeEditorSide, activeEditorDockKey);
      if (focusWorkspaceTab?.side !== "other" || focusWorkspaceTab.nonce === handledFocusNonceRef.current) {
        setFocusedGroup(activeEditorSide);
      }
    }
  }, [activeEditorSide, activeEditorDockKey, focusWorkspaceTab]);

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
  const reportTopEditorView = useCallback((view: EditorView | null) => {
    React.startTransition(() => setTopEditorView(view));
  }, []);
  const reportBottomEditorView = useCallback((view: EditorView | null) => {
    React.startTransition(() => setBottomEditorView(view));
  }, []);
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
  const reportSourceLine = useCallback((line: number) => {
    React.startTransition(() => setActiveSourceLine(line));
  }, []);
  const tabSensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    })
  );

  function selectDockItem(item: WorkspaceTabItem, side: string) {
    setFocusedGroup(side);
    setGroupActive(side, item.key);
    activateDockItem(item);
  }

  function activateDockItem(item: WorkspaceTabItem) {
    if (item.editor) {
      if (item.editor.id !== activeTabId) onSelectEditorTab(item.editor.id);
    } else if (item.contribution.scope === "singleton" && item.preview !== previewPanelId) {
      onChangePreviewPanel(item.preview);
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
      : groupsRef.current.find(({ tabs }) => tabs.includes(key))?.id ?? focusedSideRef.current;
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
    if (source?.windowId !== windowId) focusWorkspaceWindow(destination);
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
      : groupsRef.current.find(({ tabs }) => tabs.includes(key))?.id
        ?? workspace.origins[key] ?? focusedSideRef.current;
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
    if (source?.windowId !== windowId) focusWorkspaceWindow(workspace);
  }

  function dockTab(key: string, side: string, targetKey?: string) {
    const item = itemByKey.get(key);
    const layout = groupsRef.current;
    const destination = layout.find(({ id }) => id === side);
    if (!item || !destination) return;
    if (key === targetKey) {
      selectDockItem(item, side);
      return;
    }
    const previous = destination.tabs.flatMap((id) => {
      const entry = itemByKey.get(id);
      return entry && Boolean(entry.editor) === Boolean(item.editor) ? [entry] : [];
    });
    const previousIndex = previous.findIndex((entry) => entry.key === key);
    const next = moveDockTab(layout, key, side, { before: targetKey });
    setDockGroups(next);
    if (previousIndex >= 0) {
      const nextGroup = next.find(({ id }) => id === side);
      const visible = new Set(previous.map((entry) => entry.key));
      const reordered = nextGroup?.tabs.filter((id) => visible.has(id)) ?? [];
      const nextIndex = reordered.indexOf(key);
      if (previousIndex !== nextIndex && nextIndex >= 0) {
        const sortTarget = previous[nextIndex];
        if (item.editor && sortTarget?.editor) {
          onReorderEditorTabs(item.editor.id, sortTarget.editor.id);
        } else if (item.contribution.scope === "singleton") {
          const panels = reordered.flatMap((id) => {
            const tab = itemByKey.get(id)?.contribution;
            return tab?.scope === "singleton" ? [tab.id] : [];
          });
          const remaining = previewTabs.filter((tab) => tab.scope === "singleton" && !panels.includes(tab.id));
          onReorderPreviewPanels([...panels, ...remaining.map(({ id }) => id)]);
        }
      }
    }
    returnToMain(key);
    selectDockItem(item, side);
  }

  function returnToMain(key: string) {
    const source = getDetachedTabLocation(detachedWindowsRef.current, key);
    if (!source) return;
    const next = { ...detachedWindowsRef.current };
    removeDetachedTab(next, source.windowId, key);
    commitDetachedWindows(next);
  }

  function splitMainRight(key: string, side: string) {
    const item = itemByKey.get(key);
    if (!item) return;
    const layout = groupsRef.current;
    const newId = crypto.randomUUID();
    const next = moveDockTab(layout, key, side, { newId });
    if (next === layout) return;
    setDockGroups(next);
    returnToMain(key);
    setFocusedGroup(newId);
    activateDockItem(item);
  }

  function openBeside(key: string) {
    const layout = groupsRef.current;
    const index = layout.findIndex(({ id }) => id === focusedSideRef.current);
    const target = layout[index + 1] ?? layout[index - 1];
    if (target) dockTab(key, target.id);
    else splitMainRight(key, focusedSideRef.current);
  }

  function detachTab(key: string, screenX: number, screenY: number) {
    const item = itemByKey.get(key);
    if (!item || getDetachedTabLocation(detachedWindowsRef.current, key)) return;
    const side = groupsRef.current.find(({ tabs }) => tabs.includes(key))?.id ?? focusedSideRef.current;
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
    focusWorkspaceWindow(detached);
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
    const container = splitContainerRef.current;
    const bounds = container?.getBoundingClientRect();
    if (!container || !bounds || x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
    for (const { id } of groupsRef.current) {
      const strip = container.querySelector<HTMLElement>(`[data-workspace-dock="${id}"]`);
      const rect = strip?.getBoundingClientRect();
      if (!strip || !rect || x < rect.left || x > rect.right || y < rect.top - (returning ? 8 : 0) || y > rect.bottom) continue;
      const area = strip.querySelector("[data-dock-tab-area]")?.getBoundingClientRect();
      const before = [...strip.querySelectorAll<HTMLElement>("[data-main-dock-tab]")].find((tab) => {
        const tabRect = tab.getBoundingClientRect();
        return area && tabRect.right > area.left && tabRect.left < area.right && x < tabRect.left + tabRect.width / 2;
      });
      return { kind: "tab", side: id, before: before?.dataset.mainDockTab };
    }
    for (const { id } of groupsRef.current) {
      const rect = container.querySelector(`[data-dock-content="${id}"]`)?.getBoundingClientRect();
      if (!rect || x < rect.left || x > rect.right + 1 || y < rect.top || y > rect.bottom) continue;
      const edgeWidth = Math.min(96, rect.width * 0.3);
      return x >= rect.right - edgeWidth ? { kind: "split-right", side: id } : { kind: "pane", side: id };
    }
    return null;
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
    if (next?.kind === "pane" || (next?.kind === "split-right" && !next.windowId)) {
      const source = getDetachedTabLocation(detachedWindowsRef.current, key);
      const group = groupsRef.current.find(({ id }) => id === next?.side);
      const ownPane = !source && group?.tabs.includes(key);
      if ((next.kind === "pane" && (next.windowId
        ? source?.windowId === next.windowId && source.side === next.side
        : ownPane)) || (next.kind === "split-right" && ownPane && group?.tabs.length === 1)) next = null;
    }
    updateExternalTarget(key, next?.kind === "tab" ? next : null);
    setDropPreview((current) => {
      if (!next || next.kind === "tab") return current?.key === key ? null : current;
      if (current?.key === key && current.kind === next.kind &&
          current.side === next.side && current.windowId === next.windowId) return current;
      return { ...next, key };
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
      if (groupsRef.current.find(({ id }) => id === target.side)?.tabs.includes(key)) {
        const item = itemByKey.get(key);
        if (item) selectDockItem(item, target.side);
      } else {
        dockTab(key, target.side);
      }
      return;
    }
    if (target.windowId) splitDetachedRight(key, target.windowId);
    else if (target.side) splitMainRight(key, target.side);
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
        const tabs = [...workspace.left.tabs, ...(workspace.middle?.tabs ?? []), ...(workspace.right?.tabs ?? [])];
        setDockGroups((current) => tabs.reduce((layout, key) => {
          if (!itemByKey.has(key)) return layout;
          const origin = workspace.origins[key];
          const target = layout.find((group) => group.id === origin) ?? layout.find((group) => group.id === focusedSideRef.current) ?? layout[0];
          return moveDockTab(layout, key, target.id);
        }, current ?? groupsRef.current));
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

  const mainActiveHosts = new Map(groups.flatMap(({ id }) => {
    const key = activeBySide[id]?.key;
    return key ? [[key, id] as const] : [];
  }));
  // Keep Markdown hosts in their own group across ordinary tab switches.
  // Other views and detached windows keep the shared parking destination.
  const editorHosts = new Map(groups.flatMap(group =>
    group.tabs.map(key => [key, dockHosts[group.id]] as const)));
  function getDockTarget(key: string) {
    const groupId = mainActiveHosts.get(key);
    if (groupId) return dockHosts[groupId];
    const host = detachedActiveHosts.get(key);
    return host ? detachedHosts[host] : null;
  }

  const navigateToEditorLine = useCallback((lineNumber: number) => {
    const view = editorViewRef.current;
    if (!view) return;
    finishEditorZoom(view);
    setActiveSourceLine(smoothScrollEditorToLine(view, lineNumber) - 1);
  }, [editorViewRef]);

  const [tabCtxMenu, setTabCtxMenu] = useState<{ x: number; y: number; tab: EditorTab } | null>(null);
  const [editorCtxMenu, setEditorCtxMenu] = useState<{
    x: number; y: number; ownerDocument: Document; items: WorkspaceMenuItem[];
  } | null>(null);
  const [openSubmenuId, setOpenSubmenuId] = useState<string | null>(null);
  const submenuCloseTimerRef = useRef<number | null>(null);
  const clearSubmenuCloseTimer = useCallback(() => {
    if (submenuCloseTimerRef.current !== null) {
      window.clearTimeout(submenuCloseTimerRef.current);
      submenuCloseTimerRef.current = null;
    }
  }, []);
  const openSubmenu = useCallback((id: string) => {
    clearSubmenuCloseTimer();
    setOpenSubmenuId(id);
  }, [clearSubmenuCloseTimer]);
  const scheduleCloseSubmenu = useCallback(() => {
    clearSubmenuCloseTimer();
    submenuCloseTimerRef.current = window.setTimeout(() => {
      submenuCloseTimerRef.current = null;
      setOpenSubmenuId(null);
    }, 220);
  }, [clearSubmenuCloseTimer]);
  useEffect(() => {
    if (!editorCtxMenu) {
      clearSubmenuCloseTimer();
      setOpenSubmenuId(null);
    }
  }, [editorCtxMenu, clearSubmenuCloseTimer]);
  useEffect(() => () => clearSubmenuCloseTimer(), [clearSubmenuCloseTimer]);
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
  const [tabScrollState, setTabScrollState] = useState<Record<string, { left: boolean; right: boolean }>>({});

  const updateTabScrollState = useCallback(() => {
    const strips = splitContainerRef.current?.querySelectorAll<HTMLElement>("[data-workspace-dock]");
    if (!strips) return;
    const next: Record<string, { left: boolean; right: boolean }> = Object.fromEntries([...strips].map((strip) => {
      const el = strip.querySelector<HTMLElement>('[role="tablist"]');
      return [strip.dataset.workspaceDock!, {
        left: Boolean(el && el.scrollLeft > 2),
        right: Boolean(el && el.scrollLeft + el.clientWidth < el.scrollWidth - 2),
      }];
    }));
    setTabScrollState((previous) => {
      const unchanged = Object.keys(previous).length === strips.length &&
        Object.entries(next).every(([key, value]) => previous[key]?.left === value.left && previous[key]?.right === value.right);
      return unchanged ? previous : next;
    });
  }, []);

  const groupIds = groups.map(({ id }) => id).join("|");
  useEffect(() => {
    const lists = splitContainerRef.current?.querySelectorAll('[data-workspace-dock] [role="tablist"]');
    const observer = new ResizeObserver(updateTabScrollState);
    lists?.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [groupIds, updateTabScrollState]);

  useEffect(() => {
    const strips = splitContainerRef.current?.querySelectorAll<HTMLElement>("[data-workspace-dock]");
    for (const strip of strips ?? []) {
      const active = strip.querySelector<HTMLElement>('[data-main-dock-tab][aria-selected="true"]');
      const list = strip.querySelector<HTMLElement>('[role="tablist"]');
      if (!active || !list) continue;
      const tab = active.getBoundingClientRect();
      const viewport = list.getBoundingClientRect();
      const delta = tab.left < viewport.left ? tab.left - viewport.left : Math.max(0, tab.right - viewport.right);
      if (delta) list.scrollBy({ left: delta, behavior: "smooth" });
    }
    updateTabScrollState();
  }, [activeKeys, groupIds, previewTabs.length, tabs.length, updateTabScrollState]);

  function scrollTabBarBy(side: string, deltaX: number) {
    splitContainerRef.current?.querySelector<HTMLElement>(`[data-workspace-dock="${side}"] [role="tablist"]`)
      ?.scrollBy({ left: deltaX, behavior: "smooth" });
  }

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

  const draggingDividerRef = useRef(false);
  const cancelResizeRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelResizeRef.current?.(), []);

  useEffect(() => {
    const cleanups = Object.values(detachedWindows).map(({ window: owner }) => {
      const sequences = createShortcutSequenceHandler(() => pluginEditorCommands, (command) => command.run());
      function onKeyDown(event: KeyboardEvent) {
        if (event.defaultPrevented || event.isComposing) return;
        if (isTextInputHistoryShortcut(event)) {
          sequences.cancel();
          return;
        }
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

  function measureGroups() {
    return [...(splitContainerRef.current?.querySelectorAll<HTMLElement>("[data-workspace-group]") ?? [])];
  }

  function storeGroupWidths(ids: string[], widths: number[]) {
    const weights = new Map(ids.map((id, index) => [id, widths[index]]));
    setDockGroups((current) => (current ?? groupsRef.current).map((group) => {
      const weight = weights.get(group.id);
      return weight && weight !== group.weight ? { ...group, weight } : group;
    }));
  }

  function resizeDivider(event: React.PointerEvent<HTMLDivElement>, index: number) {
    if (event.button !== 0) return;
    event.preventDefault();
    cancelResizeRef.current?.();
    const divider = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const panes = measureGroups();
    if (!panes[index + 1]) return;
    const ids = panes.map((pane) => pane.dataset.workspaceGroup!);
    const widths = panes.map((pane) => pane.getBoundingClientRect().width);
    const startWeights = panes.map((pane) => pane.style.flexGrow);
    const minimum = Math.min(MIN_GROUP_WIDTH, (widths[index] + widths[index + 1]) / 2);
    let frame: number | null = null;
    let position = startX;
    let next = widths;
    draggingDividerRef.current = true;
    divider.setPointerCapture(pointerId);
    const applyPosition = () => {
      frame = null;
      next = resizeDockPair(widths, index, position - startX, minimum);
      panes.forEach((pane, i) => { pane.style.flexGrow = String(next[i]); });
    };
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      position = pointer.clientX;
      frame ??= requestAnimationFrame(applyPosition);
    };
    const stop = (commit: boolean) => {
      if (frame !== null) cancelAnimationFrame(frame);
      divider.removeEventListener("pointermove", move);
      divider.removeEventListener("pointerup", finish);
      divider.removeEventListener("pointercancel", finish);
      divider.removeEventListener("lostpointercapture", finish);
      if (divider.hasPointerCapture(pointerId)) divider.releasePointerCapture(pointerId);
      draggingDividerRef.current = false;
      cancelResizeRef.current = null;
      if (commit && position !== startX) {
        applyPosition();
        storeGroupWidths(ids, next);
      } else {
        panes.forEach((pane, i) => { pane.style.flexGrow = startWeights[i]; });
      }
    };
    const finish = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      const commit = pointer.type === "pointerup";
      if (commit) position = pointer.clientX;
      stop(commit);
    };
    divider.addEventListener("pointermove", move);
    divider.addEventListener("pointerup", finish);
    divider.addEventListener("pointercancel", finish);
    divider.addEventListener("lostpointercapture", finish);
    cancelResizeRef.current = () => stop(false);
  }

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
        if (viewMode === "stacked") React.startTransition(() => onChangeViewMode("editor"));
        return;
      }
      if (!focused) onSelectEditorTab(documentTab.id);
      setSplitEditorKey(key);
      setBottomEditorKey(null);
      if (viewMode !== "stacked") React.startTransition(() => onChangeViewMode("stacked"));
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
      viewChanged: { top: reportTopEditorView, bottom: reportBottomEditorView },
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

  function renderDockStrip(side: string, groupIndex: number) {
    const items = groupTabs[side];
    const active = activeBySide[side];
    const scroll = tabScrollState[side] ?? { left: false, right: false };
    const sideLabel = groups.length === 1 ? t("dock.editorTabs") : t("dock.group.number", { number: groupIndex + 1 });
    const isRightmostSide = groupIndex === groups.length - 1;
    return (
      <WorkspaceDockStrip
        side={side}
        externalTarget={externalTarget?.kind === "tab" && externalTarget.side === side && !externalTarget.windowId}
        tabs={<div
          role="tablist"
          aria-label={sideLabel}
          onScroll={updateTabScrollState}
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
          className="flex-1 flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0 h-full px-2.5"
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
              className="w-6.5 h-6.5 rounded-full flex items-center justify-center text-(--text-secondary) hover:text-(--text-primary) hover:bg-(--pagella-accent-fill) disabled:opacity-25 disabled:cursor-default cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title={t("dock.scrollRight")}
              disabled={!scroll.right}
              onClick={() => scrollTabBarBy(side, 180)}
              className="w-6.5 h-6.5 rounded-full flex items-center justify-center text-(--text-secondary) hover:text-(--text-primary) hover:bg-(--pagella-accent-fill) disabled:opacity-25 disabled:cursor-default cursor-pointer transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <button data-new-markdown
          type="button"
          title={t("dock.newDoc")}
          aria-label={t("dock.newMarkdownDoc")}
          onClick={() => {
            setFocusedGroup(side);
            onCreateNewTab();
          }}
          className="w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-(--text-secondary) hover:text-(--text-primary) hover:bg-(--pagella-accent-fill) cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent)"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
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
                    className="h-6.5 px-2 rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) text-[11.5px] font-medium text-(--text-primary) hover:bg-(--pagella-accent-fill) inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Puzzle aria-hidden="true" className="w-3 h-3 text-(--text-secondary) shrink-0" />
                    <span className="max-w-[96px] truncate">{btn.label}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </WorkspaceDockStrip>
    );
  }

  function closeOnDemandTab(previewId: string) {
    setOpenedOnDemandIds((prev) => {
      if (!prev.has(previewId)) return prev;
      const next = new Set(prev);
      next.delete(previewId);
      return next;
    });
  }

  useEffect(() => {
    if (!focusWorkspaceTab || focusWorkspaceTab.nonce === handledFocusNonceRef.current) return;
    if (focusWorkspaceTab.filePath) {
      const targetNorm = focusWorkspaceTab.filePath.replace(/\\/g, "/").toLowerCase();
      const matched = allDockItems.find((entry) => entry.editor?.path && entry.editor.path.replace(/\\/g, "/").toLowerCase() === targetNorm);
      if (!matched) return;
      handledFocusNonceRef.current = focusWorkspaceTab.nonce;
      if (focusWorkspaceTab.side === "other") openBeside(matched.key);
      else {
        const side = groupsRef.current.find(({ tabs }) => tabs.includes(matched.key))?.id;
        if (side) selectDockItem(matched, side);
        else {
          const location = getDetachedTabLocation(detachedWindowsRef.current, matched.key);
          if (location) {
            focusWorkspaceWindow(detachedWindowsRef.current[location.windowId]);
            selectDetachedItem(location.windowId, location.side, matched.key);
          }
        }
      }
      return;
    }
    if (!focusWorkspaceTab.id) return;
    const rawId = focusWorkspaceTab.id.replace(/^preview:/, "");
    const onDemand = pluginWorkspaceTabs.find((tab) => tab.id === rawId && tab.openOnDemand);
    const wantsRightSplit = focusWorkspaceTab.side === "other" || onDemand?.defaultSide === "right";
    if (onDemand && !openedOnDemandIds.has(onDemand.id)) {
      const key = previewDockKey(onDemand.id);
      const targetSide = focusedSideRef.current;
      handledFocusNonceRef.current = focusWorkspaceTab.nonce;
      setOpenedOnDemandIds((prev) => new Set([...prev, onDemand.id]));
      if (wantsRightSplit) {
        const layout = groupsRef.current;
        if (layout.length > 1) {
          const rightGroup = layout[layout.length - 1];
          setDockGroups((current) => moveDockTab(current ?? groupsRef.current, key, rightGroup.id));
          setFocusedGroup(rightGroup.id);
        } else {
          const baseGroupId = layout[0]?.id ?? targetSide;
          const newId = crypto.randomUUID();
          setDockGroups((current) => moveDockTab(current ?? groupsRef.current, key, baseGroupId, { newId }));
          setFocusedGroup(newId);
        }
      } else {
        setDockGroups((current) => moveDockTab(current ?? groupsRef.current, key, targetSide));
        setFocusedGroup(targetSide);
      }
      onChangePreviewPanel(onDemand.id);
      return;
    }
    const item = itemByKey.get(focusWorkspaceTab.id) ?? itemByKey.get(`preview:${focusWorkspaceTab.id}`);
    if (!item) return;
    handledFocusNonceRef.current = focusWorkspaceTab.nonce;
    const side = groupsRef.current.find(({ tabs }) => tabs.includes(item.key))?.id;
    if (side) {
      if (focusWorkspaceTab.toggle && onDemand && activeBySide[side]?.key === item.key) {
        closeOnDemandTab(onDemand.id);
        return;
      }
      // If a right-side plugin tab is already in a right-hand group, focus it in place
      // rather than bouncing it back into the left editor group.
      const layout = groupsRef.current;
      const sideIndex = layout.findIndex(({ id }) => id === side);
      if (focusWorkspaceTab.side === "other" && sideIndex === 0) {
        if (layout.length > 1) {
          dockTab(item.key, layout[layout.length - 1].id);
        } else if (layout[0].tabs.length > 1) {
          splitMainRight(item.key, layout[0].id);
        } else {
          selectDockItem(item, side);
        }
        return;
      }
      selectDockItem(item, side);
      return;
    }
    const detached = getDetachedTabLocation(detachedWindowsRef.current, item.key);
    if (detached) {
      if (focusWorkspaceTab.toggle && onDemand) {
        closeOnDemandTab(onDemand.id);
        return;
      }
      const workspace = detachedWindowsRef.current[detached.windowId];
      focusWorkspaceWindow(workspace);
      selectDetachedItem(detached.windowId, detached.side, item.key);
      return;
    }
    if (focusWorkspaceTab.side === "other") {
      openBeside(item.key);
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
      reportSourceLine,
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
        <div className="absolute inset-3 z-50 rounded-(--pagella-radius-lg) border-2 border-dashed border-(--drag-highlight) bg-(--surface-0)/95 flex items-center justify-center pointer-events-none">
          <div className="w-14 h-14 rounded-(--pagella-radius-lg) pagella-primary flex items-center justify-center shadow-lg">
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

      {/* Editor groups share one horizontal workspace. */}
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
      <div className="relative flex-1 min-h-0 min-w-0 overflow-hidden">
      <div ref={splitContainerRef} className="pagella-workspace-panels absolute inset-0 flex overflow-x-auto overflow-y-hidden">
        <div
          ref={setInactiveDockHost}
          aria-hidden="true"
          data-dock-inactive-parking
          className="dock-inactive-parking"
        />
        {groups.map((group, index) => {
          const active = activeBySide[group.id];
          return (
            <React.Fragment key={group.id}>
              <div
                data-workspace-group={group.id}
                style={{ flexGrow: groups.length === 1 ? 1 : group.weight, flexBasis: 0, minWidth: MIN_GROUP_WIDTH, contain: "layout style" }}
                className="pagella-workspace-panel relative flex flex-col min-h-0 h-full overflow-hidden"
                onPointerDownCapture={() => setFocusedGroup(group.id)}
                onFocusCapture={() => setFocusedGroup(group.id)}
              >
                {renderDockStrip(group.id, index)}
                <div data-dock-content={group.id} className="relative flex flex-1 flex-col min-h-0 overflow-hidden">
                  <WorkspaceGroupHost id={group.id} panelId={`${dockId}-${group.id}`} onMount={mountDockHost}>
                    {!active && groups.length === 1 && documentContribution?.renderView({ detached: false, visible: true }, workspaceTabViews)}
                  </WorkspaceGroupHost>
                </div>
              </div>
              {index < groups.length - 1 && (
                <div
                  role="separator"
                  aria-label={t("dock.resizeGroups", { left: index + 1, right: index + 2 })}
                  aria-orientation="vertical"
                  aria-valuenow={Math.round(100 * group.weight / (group.weight + groups[index + 1].weight))}
                  tabIndex={0}
                  onPointerDown={(event) => resizeDivider(event, index)}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                    event.preventDefault();
                    const panes = measureGroups();
                    const widths = panes.map((pane) => pane.getBoundingClientRect().width);
                    storeGroupWidths(panes.map((pane) => pane.dataset.workspaceGroup!), resizeDockPair(
                      widths, index, event.key === "ArrowRight" ? 24 : -24, MIN_GROUP_WIDTH,
                    ));
                  }}
                  title={t("common.resizeWidth")}
                  className="pagella-panel-divider relative z-10 shrink-0 cursor-col-resize touch-none focus-visible:outline-none"
                />
              )}
            </React.Fragment>
          );
        })}
      </div>
      <WorkspaceDropIndicator
        containerRef={splitContainerRef}
        target={dropPreview?.windowId === undefined ? dropPreview : null}
      />
      </div>

      <DragOverlay dropAnimation={null}>
        {draggedTab && (
          <div className="px-3 py-1.5 text-xs rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) text-(--text-primary) shadow-lg cursor-grabbing">
            {itemByKey.get(draggedTab)?.label}
          </div>
        )}
      </DragOverlay>
      </DndContext>

      {dockNotice && (
        <div role="status" className="absolute right-3 bottom-8 z-20 flex items-center gap-3 px-3 py-2 text-xs rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) shadow-lg">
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
            themeMode={settings.theme}
            colorScheme={colorScheme}
            detached={detached}
            items={detachedItems}
            drop={externalTarget?.kind === "tab" && externalTarget.windowId === id ? externalTarget : undefined}
            preview={dropPreview?.windowId === id
              ? dropPreview.kind === "split-right"
                ? { kind: "split-right" }
                : { kind: "pane", side: dropPreview.side }
              : null}
            dragging={draggedDetachedTab ?? undefined}
            onMount={mountDetachedHost}
            onSelect={(side, key) => selectDetachedItem(id, side, key)}
            onAdd={(side, key) => moveToDetachedGroup(key, id, side)}
            onReturn={(key) => {
              const origin = detached.origins[key];
              dockTab(key, groupsRef.current.some(({ id }) => id === origin) ? origin : focusedSideRef.current);
            }}
            onDrag={(...args) => handleWindowDockDrag(id, ...args)}
          />
        );
      })}
      {allDockItems.map((item) => {
        const target = getDockTarget(item.key);
        if (target) mountedDockItems.current.add(item.key);
        if (!item.contribution.mountImmediately && !mountedDockItems.current.has(item.key)) return null;
        return (
          <DockedWorkspaceContent key={item.key} target={target} inactiveTarget={
            item.contribution.id === "editor" ? editorHosts.get(item.key) ?? inactiveDockHost : inactiveDockHost
          }>
            {item.contribution.renderView({
              document: item.editor,
              ownerDocument: target?.ownerDocument,
              detached: detachedTabs.has(item.key),
              visible: Boolean(target),
            }, workspaceTabViews)}
          </DockedWorkspaceContent>
        );
      })}

      {/* Context menu shared by workspace tab views. */}
      {createPortal(
        <AnimatePresence>
          {editorCtxMenu && editorCtxMenu.items.length > 0 && (
            <motion.div
              ref={editorCtxMenuRef}
              data-workspace-context-menu
              initial={{ opacity: 0, scale: 0.96, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: -4 }}
              transition={{ duration: 0.11, ease: [0.22, 1, 0.36, 1] }}
              onMouseDown={(e) => {e.preventDefault(); e.stopPropagation();}}
              style={{
                left: `${editorCtxMenuPos?.left ?? Math.max(8, Math.min(editorCtxMenu.x, (editorCtxMenu.ownerDocument.defaultView ?? window).innerWidth - 220))}px`,
                top: `${editorCtxMenuPos?.top ?? Math.max(8, Math.min(editorCtxMenu.y, (editorCtxMenu.ownerDocument.defaultView ?? window).innerHeight - 400))}px`,
              }}
              className="fixed z-[9995] min-w-[200px] space-y-(--pagella-list-gap) p-1 [&>button]:rounded-(--pagella-radius-sm) rounded-(--pagella-radius-md) border border-(--border-subtle) bg-(--surface-0) shadow-xl text-[12px] text-(--text-primary)"
            >
              {editorCtxMenu.items.map((item) => item.children?.length ? (
                <div
                  key={item.id}
                  className="relative"
                  onMouseEnter={() => openSubmenu(item.id)}
                  onMouseLeave={scheduleCloseSubmenu}
                >
                  <button
                    type="button"
                    disabled={item.disabled}
                    aria-haspopup="menu"
                    aria-expanded={openSubmenuId === item.id}
                    onFocus={() => openSubmenu(item.id)}
                    style={{ opacity: item.disabled ? .45 : 1 }}
                    className={`w-full px-3 py-1.5 text-left rounded-(--pagella-radius-sm) flex items-center justify-between gap-4 cursor-pointer ${
                      openSubmenuId === item.id ? "bg-(--pagella-accent-fill)" : "hover:bg-(--pagella-accent-fill)"
                    }`}
                  >
                    <span className="truncate">{item.label}</span>
                    <ChevronRight aria-hidden="true" className="w-3.5 h-3.5 text-(--text-secondary) shrink-0" />
                  </button>
                  {openSubmenuId === item.id && (
                    <div
                      className="absolute left-full top-0 -mt-2 pl-1.5 pt-1 pb-1 z-[9996]"
                      onMouseEnter={() => openSubmenu(item.id)}
                      onMouseLeave={scheduleCloseSubmenu}
                    >
                      {item.children.every((child) => Boolean(child.swatch)) ? (
                        <div
                          role="menu"
                          className="flex items-center gap-1.5 p-2 rounded-(--pagella-radius-md) border border-(--border-subtle) bg-(--surface-0) shadow-xl"
                        >
                          {item.children.map((child) => {
                            const isTransparent = child.swatch === "transparent";
                            return (
                              <button
                                key={child.id}
                                type="button"
                                role="menuitem"
                                disabled={child.disabled}
                                title={child.label}
                                aria-label={child.label}
                                onClick={async () => {
                                  setEditorCtxMenu(null);
                                  try { await child.onClick?.(); }
                                  catch (error) { window.alert(t("dock.actionFailed", { error: String(error) })); }
                                }}
                                style={
                                  isTransparent
                                    ? { background: "repeating-conic-gradient(#cbd5e1 0% 25%, #ffffff 0% 50%) 50% / 8px 8px" }
                                    : { backgroundColor: child.swatch }
                                }
                                className="relative w-6 h-6 shrink-0 rounded-(--pagella-radius-sm) border border-(--border-subtle) cursor-pointer overflow-hidden transition-transform hover:scale-105 hover:border-(--pagella-accent) disabled:opacity-45"
                              >
                                {isTransparent && (
                                  <span className="absolute inset-0 bg-[linear-gradient(to_top_right,transparent_calc(50%-0.8px),#ef4444_50%,transparent_calc(50%+0.8px))]" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                      <div
                        role="menu"
                        className="min-w-[210px] space-y-(--pagella-list-gap) p-1 rounded-(--pagella-radius-md) border border-(--border-subtle) bg-(--surface-0) shadow-xl text-[12px] text-(--text-primary)"
                      >
                        {item.children.map((child) => (
                          <button
                            key={child.id}
                            type="button"
                            role="menuitem"
                            disabled={child.disabled}
                            style={{ opacity: child.disabled ? .45 : 1 }}
                            onClick={async () => {
                              setEditorCtxMenu(null);
                              try { await child.onClick?.(); }
                              catch (error) { window.alert(t("dock.actionFailed", { error: String(error) })); }
                            }}
                            className="w-full px-3 py-1.5 text-left rounded-(--pagella-radius-sm) hover:bg-(--pagella-accent-fill) flex items-center justify-between gap-4 cursor-pointer"
                          >
                            <span className="truncate">{child.label}</span>
                            {child.shortcut && (
                              <span className="text-[10.5px] font-mono text-(--text-secondary) shrink-0">
                                {child.shortcut}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <button
                  key={item.id}
                  type="button"
                  disabled={item.disabled}
                  style={{opacity: item.disabled ? .45 : 1}}
                  onClick={async () => {
                    setEditorCtxMenu(null);
                    try { await item.onClick?.(); }
                    catch (error) { window.alert(t("dock.actionFailed", { error: String(error) })); }
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-(--pagella-accent-fill) flex items-center justify-between gap-4 cursor-pointer"
                >
                  <span className="truncate">{item.label}</span>
                  {item.shortcut && (
                    <span className="text-[10.5px] font-mono text-(--text-secondary) shrink-0">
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
              className="fixed z-[9995] min-w-[164px] space-y-(--pagella-list-gap) p-1 [&>button]:rounded-(--pagella-radius-sm) rounded-(--pagella-radius-md) border border-(--border-subtle) bg-(--surface-0) shadow-xl text-[12px] text-(--text-primary)"
            >
              <button
                type="button"
                onClick={() => {
                  const id = tabCtxMenu.tab.id;
                  setTabCtxMenu(null);
                  onCloseEditorTab(id);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-(--pagella-accent-fill) cursor-pointer"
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
                className="w-full px-3 py-1.5 text-left hover:bg-(--pagella-accent-fill) cursor-pointer"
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
                className="w-full px-3 py-1.5 text-left hover:bg-(--pagella-accent-fill) cursor-pointer"
              >
                {t("dock.ctx.closeRight")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTabCtxMenu(null);
                  onCloseAllTabs();
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-(--pagella-accent-fill) cursor-pointer"
              >
                {t("dock.ctx.closeAll")}
              </button>
              {tabCtxMenu.tab.path && !tabCtxMenu.tab.isVirtual && (
                <>
                  <div className="my-1 h-px bg-(--surface-2)" />
                  <button
                    type="button"
                    onClick={() => {
                      const p = tabCtxMenu.tab.path;
                      setTabCtxMenu(null);
                      handleOpenSystem(p, true);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-(--pagella-accent-fill) cursor-pointer"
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
