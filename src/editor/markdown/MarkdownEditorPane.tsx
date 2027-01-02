import { Fragment, startTransition, useDeferredValue, useId, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { redo, undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Bold, Captions, ChevronDown, FileText, Heading, Heading1, Heading2, Heading3, Heading4, Highlighter, Image, Italic, ListOrdered, Maximize2, Pilcrow, Pin, Radical, Sigma, SquareSigma, Subtitles, Table, Table2, TableProperties, ImagePlus, Check, CodeXml, Download, FileUp, Loader2, Redo2, Rows2, Save, Type, Undo2 } from "lucide-react";
import { createPortal } from "react-dom";
import { AnimatePresence } from "motion/react";
import { useWorkspaceDocuments } from "../../documents/workspaceDocuments";
import type { EditorTab } from "../../types";
import { extractMarkdownHeadings, getCurrentHeading } from "../../utils/markdownHeadings";
import type { EditorSection, WorkspaceTabContext, WorkspaceTabViews } from "../../plugins/workspaceTabs";
import { buildMarkdownExtensions, markdownContextMenu } from "./editorBindings";
import { MIN_EDITOR_FONT_SIZE, createEditorFontSizeStore, useEditorFontSizeSnapshot, useEditorFontSizeStore, type EditorFontSizeStore } from "./editorFontSize";
import { MarkdownDocumentEditor } from "./MarkdownDocumentEditor";
import { WorkspaceSplit } from "../../components/WorkspaceSplit";
import { useI18n } from "../../i18n";
import { usePreviewServices } from "../../plugins/previewContext";
import { MORD_FORMAT_TABS, MordFormatBar, type MordFormatTabId } from "../word/MordFormatBar";
import { useAutoHideBar } from "../../utils/useAutoHideBar";
import { paperMetrics } from "../word/paperMetrics";
import { documentBlocks } from "../word/documentBlocks";
import { collectPreviewStats, publishPreviewStats } from "../../utils/previewStats";
import { getEditorPageStarts } from "./pageLayout";
import { FIGURE_PICK_EVENT, figureLineFromTarget, liveEditing, sourcePaperTheme } from "./liveEditing";
import { createFigurePasteExtension } from "./figurePaste";
import { createFigureCaptionRenameExtension } from "./figureRename";
import { bindLocalImageToLine, buildFigureContextMenu } from "./figureContextMenu";
import { selectFigureEffect } from "./figureSelection";
import { EditorCommentsOverlay } from "./EditorCommentsOverlay";
import { EDITOR_COMMAND_NAMESPACE } from "./markdownEditorCommands";
import { applyEditorZoom, finishEditorZoom, bindWheelZoom } from "./editorZoom";
import { DEFAULT_HIGHLIGHT_COLOR, HIGHLIGHT_PRESETS } from "../../utils/markdownHighlight";
import { ORDERED_LIST_STYLES, normalizeOrderedListStyle, type OrderedListStyle } from "../../utils/orderedList";
import { applyTextHighlight, setBodyParagraph, toggleOrderedList } from "../../plugins/shortcuts";

const paragraphCommands = [
  ["heading-1", Heading1], ["heading-2", Heading2], ["heading-3", Heading3], ["heading-4", Heading4],
  ["bold", Bold],
  ["italic", Italic],
] as const;

const insertCommands = [
  ["table", Table2],
  ["image", ImagePlus],
  ["inline-math", Sigma],
  ["block-math", SquareSigma],
  ["figure-caption", Subtitles],
  ["table-caption", TableProperties],
] as const;

const formatTabIcons: Record<MordFormatTabId, typeof Type> = {
  body: Type,
  heading: Heading,
  table: Table,
  image: Image,
  caption: Captions,
  math: Radical,
  page: FileText,
};

function HighlightToolButton({
  editorViewRef,
  ownerDocument,
  toolClass,
}: {
  editorViewRef: React.MutableRefObject<EditorView | null>;
  ownerDocument: Document;
  toolClass: string;
}) {
  const { t } = useI18n();
  const [activeColor, setActiveColor] = useState<string>(DEFAULT_HIGHLIGHT_COLOR);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: globalThis.MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    ownerDocument.addEventListener("mousedown", onDown);
    ownerDocument.addEventListener("keydown", onKey);
    return () => {
      ownerDocument.removeEventListener("mousedown", onDown);
      ownerDocument.removeEventListener("keydown", onKey);
    };
  }, [open, ownerDocument]);

  const toggleMenu = () => {
    if (!open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const win = ownerDocument.defaultView ?? window;
      setPos({
        top: rect.bottom + 6,
        left: Math.max(8, Math.min(rect.left, win.innerWidth - 204)),
      });
    }
    setOpen((v) => !v);
  };

  const apply = (color: string | null) => {
    const view = editorViewRef.current;
    if (view?.state.facet(EditorView.editable)) {
      applyTextHighlight(view, color);
    }
    if (color) setActiveColor(color);
    setOpen(false);
  };

  return (
    <div ref={triggerRef} className="inline-flex items-center">
      <button
        type="button"
        className={`${toolClass} relative pr-0.5 rounded-r-none`}
        aria-label={t("editor.cmd.highlight")}
        title={t("editor.cmd.highlight")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => apply(activeColor)}
      >
        <Highlighter size={14} aria-hidden="true" />
        <span
          aria-hidden="true"
          className="absolute bottom-1 left-1.5 right-1 h-[2px] rounded-full"
          style={{ backgroundColor: activeColor }}
        />
      </button>
      <button
        type="button"
        className="pagella-toolbar-button inline-flex items-center justify-center h-6.5 w-3.5 rounded-l-none rounded-r-(--pagella-radius-sm) text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) cursor-pointer"
        aria-label={t("editor.cmd.highlight")}
        aria-expanded={open}
        aria-haspopup="menu"
        title={t("editor.cmd.highlight")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggleMenu}
      >
        <ChevronDown size={10} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ top: pos.top, left: pos.left }}
            className="fixed z-[9999] w-[210px] rounded-(--pagella-radius-md) border border-(--border-subtle) bg-(--surface-0) shadow-xl p-2 space-y-2 select-none"
          >
            <div className="grid grid-cols-7 gap-1">
              <button
                type="button"
                role="menuitem"
                title={t("editor.cmd.highlightClear")}
                aria-label={t("editor.cmd.highlightClear")}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => apply(null)}
                style={{
                  background: "repeating-conic-gradient(#cbd5e1 0% 25%, #ffffff 0% 50%) 50% / 8px 8px",
                }}
                className="relative w-6 h-6 rounded-(--pagella-radius-sm) border border-(--border-subtle) cursor-pointer overflow-hidden transition-transform hover:scale-105"
              >
                <span className="absolute inset-0 bg-[linear-gradient(to_top_right,transparent_calc(50%-0.8px),#ef4444_50%,transparent_calc(50%+0.8px))]" />
              </button>
              {HIGHLIGHT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  role="menuitem"
                  title={preset.color}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => apply(preset.color)}
                  style={{ backgroundColor: preset.color }}
                  className={`w-6 h-6 rounded-(--pagella-radius-sm) border cursor-pointer transition-transform hover:scale-105 ${
                    activeColor.toUpperCase() === preset.color.toUpperCase()
                      ? "border-(--pagella-accent) ring-1 ring-(--pagella-accent)"
                      : "border-(--border-subtle)"
                  }`}
                />
              ))}
            </div>
            <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-(--border-subtle)">
              <label className="flex items-center gap-1.5 text-[11px] text-(--text-secondary) cursor-pointer">
                <input
                  type="color"
                  value={activeColor}
                  onChange={(e) => {
                    const next = e.target.value.toUpperCase();
                    setActiveColor(next);
                  }}
                  onBlur={() => apply(activeColor)}
                  className="w-5 h-5 p-0 border-0 rounded cursor-pointer bg-transparent"
                />
                <span className="font-mono text-[10.5px]">{activeColor}</span>
              </label>
            </div>
          </div>,
          ownerDocument.body,
        )}
    </div>
  );
}

function OrderedListToolButton({
  editorViewRef,
  ownerDocument,
  toolClass,
  currentStyle,
  onSelectStyle,
}: {
  editorViewRef: React.MutableRefObject<EditorView | null>;
  ownerDocument: Document;
  toolClass: string;
  currentStyle: OrderedListStyle;
  onSelectStyle: (style: OrderedListStyle) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: globalThis.MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    ownerDocument.addEventListener("mousedown", onDown);
    ownerDocument.addEventListener("keydown", onKey);
    return () => {
      ownerDocument.removeEventListener("mousedown", onDown);
      ownerDocument.removeEventListener("keydown", onKey);
    };
  }, [open, ownerDocument]);

  const toggleMenu = () => {
    if (!open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const win = ownerDocument.defaultView ?? window;
      setPos({
        top: rect.bottom + 6,
        left: Math.max(8, Math.min(rect.left, win.innerWidth - 156)),
      });
    }
    setOpen((v) => !v);
  };

  return (
    <div ref={triggerRef} className="inline-flex items-center">
      <button
        type="button"
        className={`${toolClass} pr-0.5 rounded-r-none`}
        aria-label={t("editor.cmd.orderedList")}
        title={t("editor.cmd.orderedList")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          const view = editorViewRef.current;
          if (view?.state.facet(EditorView.editable)) toggleOrderedList(view);
        }}
      >
        <ListOrdered size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="pagella-toolbar-button inline-flex items-center justify-center h-6.5 w-3.5 rounded-l-none rounded-r-(--pagella-radius-sm) text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) cursor-pointer"
        aria-label={t("editor.cmd.orderedListStyle")}
        aria-expanded={open}
        aria-haspopup="menu"
        title={t("editor.cmd.orderedListStyle")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggleMenu}
      >
        <ChevronDown size={10} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ top: pos.top, left: pos.left }}
            className="fixed z-[9999] w-[148px] rounded-(--pagella-radius-md) border border-(--border-subtle) bg-(--surface-0) shadow-xl p-1.5 grid grid-cols-3 gap-1 select-none"
          >
            {ORDERED_LIST_STYLES.map((item) => {
              const active = currentStyle === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onSelectStyle(item.value);
                    setOpen(false);
                    const view = editorViewRef.current;
                    if (view?.state.facet(EditorView.editable)) {
                      const line = view.state.doc.lineAt(view.state.selection.main.head);
                      if (!/^\s*\d+[.)]\s+/.test(line.text)) toggleOrderedList(view);
                    }
                  }}
                  className={`h-8 rounded-(--pagella-radius-sm) border text-[12px] font-medium flex items-center justify-center cursor-pointer transition-colors ${
                    active
                      ? "border-(--pagella-accent) bg-(--pagella-accent-fill) text-(--pagella-accent)"
                      : "border-(--border-subtle) bg-(--surface-0) text-(--text-primary) hover:bg-(--pagella-accent-fill)"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>,
          ownerDocument.body,
        )}
    </div>
  );
}

function EditorZoomControls({ store, fit, windowFit, configured, split, onToggleSplit }: {
  store: EditorFontSizeStore;
  fit: number;
  windowFit: number;
  configured: number;
  split: boolean;
  onToggleSplit: () => void;
}) {
  const { t } = useI18n();
  const size = useEditorFontSizeSnapshot(store);
  const zoom = fit * size / configured;
  const fitWindow = () => {
    const targetSize = fit > 0 ? configured * (windowFit / fit) : configured;
    store.set(targetSize);
  };
  const isFitWindow = Math.abs(zoom - windowFit) < 0.02;
  return (
    <div className="pagella-tool-group-row text-[11px]">
      <button
        type="button"
        onClick={() => store.adjust(-1)}
        title={t("mord.ctx.zoomOut")}
        className="pagella-toolbar-button px-1.5 h-6.5 rounded-(--pagella-radius-sm) text-(--text-secondary) hover:bg-(--pagella-accent-fill) font-semibold cursor-pointer"
      >
        A-
      </button>
      <button
        type="button"
        onClick={store.reset}
        title={t("editor.resetFont", { size: configured })}
        className="pagella-toolbar-button px-1 h-6.5 rounded-(--pagella-radius-sm) font-mono text-[11px] tabular-nums text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) w-11 text-center cursor-pointer"
      >
        {Math.round(100 * zoom) + "%"}
      </button>
      <button
        type="button"
        onClick={() => store.adjust(1)}
        title={t("mord.ctx.zoomIn")}
        className="pagella-toolbar-button px-1.5 h-6.5 rounded-(--pagella-radius-sm) text-(--text-secondary) hover:bg-(--pagella-accent-fill) font-semibold cursor-pointer"
      >
        A+
      </button>
      <button
        type="button"
        onClick={fitWindow}
        aria-pressed={isFitWindow}
        title={t("editor.fitPage")}
        className={`pagella-toolbar-button w-6.5 h-6.5 rounded-(--pagella-radius-sm) flex items-center justify-center cursor-pointer transition-colors ${
          isFitWindow
            ? "bg-(--pagella-accent-fill) text-(--pagella-accent)"
            : "text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary)"
        }`}
      >
        <Maximize2 className="w-3 h-3" />
      </button>
      <button
        type="button"
        data-editor-split-toggle
        title={t(split ? "editor.closeSplit" : "editor.openSplit")}
        aria-label={t("editor.openSplit")}
        aria-pressed={split}
        onClick={onToggleSplit}
        className="pagella-toolbar-button w-7 h-6.5 rounded-(--pagella-radius-sm) flex items-center justify-center cursor-pointer transition-colors text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent)"
      >
        <Rows2 aria-hidden="true" className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

export function MarkdownEditorPane({ context, views }: {
  context: WorkspaceTabContext;
  views: WorkspaceTabViews;
}) {
  const { t } = useI18n();
  const { document: activeDoc, ownerDocument: documentRoot } = context;
  const { editor, editorViewRef, activeSourceLine, navigateToEditorLine } = views;
  const { settings, panels, tools } = editor;
  const { open, save } = useWorkspaceDocuments();
  const surface = activeDoc ? editor.surface(activeDoc, documentRoot) : undefined;
  const focused = surface?.active === true;
  const sourceDirty = activeDoc?.dirty ?? false;
  const loadingSource = Boolean(activeDoc?.loading);
  const hasSplit = surface?.split === true;
  const [splitMounted, setSplitMounted] = useState(hasSplit);
  useLayoutEffect(() => {
    if (hasSplit) setSplitMounted(true);
  }, [hasSplit]);
  const panelContext = surface?.panelContext;
  const { configured: configuredEditorDefault, store: topFontSizeStore } =
    useEditorFontSizeStore(editorViewRef, settings.defaultEditorFontSize);
  const bottomFontSizeStore = useMemo(
    () => createEditorFontSizeStore(configuredEditorDefault),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [configuredEditorDefault],
  );
  const prevHasSplitRef = useRef(false);
  useLayoutEffect(() => {
    if (hasSplit && !prevHasSplitRef.current) {
      // Match the unsplit pane's current zoom when opening a split view.
      bottomFontSizeStore.set(topFontSizeStore.getSnapshot());
    }
    prevHasSplitRef.current = hasSplit;
  }, [hasSplit, topFontSizeStore, bottomFontSizeStore]);
  const activeSection: EditorSection = hasSplit && surface?.section === "bottom" ? "bottom" : "top";
  const editorFontSizeStore = activeSection === "bottom" ? bottomFontSizeStore : topFontSizeStore;
  const { rules, isDarkUi, workspaceFolders, notify, exporters, referenceProvider, hooks, runWordExport, actions,
    conversion, ribbonLocked, onRibbonLockedChange, availableFonts, availableMathFonts,
    ribbonGroupWidths, onUpdateRules, onResizeRibbonGroup } = usePreviewServices();
  const paper = isDarkUi ? "dark" : "light";
  const [source, setSource] = useState(false);
  // Give the actual contenteditable keyboard focus, not just the active
  // workspace tab. Opening a new draft leaves the "+" button focused.
  useEffect(() => {
    if (!focused || !activeDoc || loadingSource || !context.visible) return;
    const view = editorViewRef.current;
    if (!view || view.hasFocus || !view.state.facet(EditorView.editable)) return;
    const doc = view.dom.ownerDocument;
    const active = doc.activeElement;
    if (active !== doc.body && !active?.closest("[data-new-markdown], .workspace-tab, [data-source-toggle]")) return;
    view.focus();
  }, [activeDoc?.id, loadingSource, focused, context.visible, editorViewRef, source]);
  const [formatOpen, setFormatOpen] = useState(false);
  const [activeFormatTab, setActiveFormatTab] = useState<MordFormatTabId>("body");
  const formatId = useId();
  const formatExpanded = formatOpen || ribbonLocked;
  const toolbarAutoHide = useAutoHideBar(formatExpanded);
  const paperHost = useRef<HTMLDivElement>(null);
  const pageWidth = paperMetrics(rules.page).pageWidthPx;
  const [fit, setFit] = useState(1);
  const [windowFit, setWindowFit] = useState(1);
  const effectiveRules = useMemo(
    () => ({ ...rules, recognition: settings.recognition }),
    [rules, settings.recognition],
  );
  const figureActionOptions = useMemo(() => ({
    docPath: activeDoc?.path ?? "",
    workspaceFolders,
    recognition: settings.recognition,
    notify,
  }), [activeDoc?.path, workspaceFolders, settings.recognition, notify]);

  const figureExtensions = useMemo(() => [
    createFigurePasteExtension(figureActionOptions),
    createFigureCaptionRenameExtension(figureActionOptions),
  ], [figureActionOptions]);

  const baseExtensions = useMemo(
    () => [...buildMarkdownExtensions(editor.commands, editor.extensions), ...figureExtensions],
    [editor.commands, editor.extensions, figureExtensions],
  );
  const sourceExtensions = useMemo(() => [
    ...baseExtensions,
    sourcePaperTheme(
      effectiveRules,
      paper === "dark",
      settings.highlightPreviewActiveLine !== false,
      settings.showLineNumbers !== false,
    ),
  ], [baseExtensions, effectiveRules, paper, settings.highlightPreviewActiveLine, settings.showLineNumbers]);
  const liveExtensions = useMemo(() => [
    ...baseExtensions,
    liveEditing(effectiveRules, paper === "dark",
      activeDoc?.path ?? "", workspaceFolders, activeDoc?.stem ?? "", referenceProvider),
  ], [baseExtensions, effectiveRules, paper, activeDoc?.path, workspaceFolders, activeDoc?.stem, referenceProvider]);
  const cmPluginExtensions = source ? sourceExtensions : liveExtensions;
  const fitRef = useRef(1);
  // Keep the host fixed and magnify a paper laid out in logical coordinates.
  // Wheel events are already combined into one update per animation frame.
  useLayoutEffect(() => {
    const host = paperHost.current;
    if (!host) return;
    const fitAt = (width: number) => Math.min(1, Math.max(0.5, (width - 48) / pageWidth));
    const windowFitAt = (width: number) => Math.min(3, Math.max(0.5, (width - 48) / pageWidth));
    let currentFit = host.clientWidth ? fitAt(host.clientWidth) : 1;
    let currentWindowFit = host.clientWidth ? windowFitAt(host.clientWidth) : 1;
    fitRef.current = currentFit;
    let publishTimer: ReturnType<typeof setTimeout> | undefined;
    const applyForSection = (section: EditorSection, store: EditorFontSizeStore, transient = store.isWheelGesture()) => {
      if (host.closest(".dock-host-inactive")) return;
      const zoom = currentFit * store.getSnapshot() / configuredEditorDefault;
      const minZoom = (transient ? Math.min(currentFit, gestureFit) : currentFit) * MIN_EDITOR_FONT_SIZE / configuredEditorDefault;
      for (const root of host.querySelectorAll<HTMLElement>(`[data-editor-section="${section}"] .cm-editor:is(.pg-live,.pg-source)`)) {
        const view = EditorView.findFromDOM(root);
        if (view) applyEditorZoom(view, zoom, transient, minZoom);
      }
    };
    const applyAll = (transient?: boolean) => {
      applyForSection("top", topFontSizeStore, transient ?? topFontSizeStore.isWheelGesture());
      applyForSection("bottom", bottomFontSizeStore, transient ?? bottomFontSizeStore.isWheelGesture());
    };
    let gestureFit = currentFit;
    applyAll(false);
    setFit(currentFit);
    setWindowFit(currentWindowFit);
    // ResizeObserver runs during the rail animation. Keep intermediate sizes
    // local to the paper and publish just the final percentage to React.
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (!width) return;
      const next = fitAt(width);
      const nextWindowFit = windowFitAt(width);
      if (next === currentFit && nextWindowFit === currentWindowFit) return;
      currentFit = next;
      currentWindowFit = nextWindowFit;
      fitRef.current = next;
      gestureFit = 0.5;
      applyAll(true);
      clearTimeout(publishTimer);
      publishTimer = setTimeout(() => {
        gestureFit = currentFit;
        setFit(currentFit);
        setWindowFit(currentWindowFit);
      }, 120);
    });
    observer.observe(host);
    const finish = () => {
      for (const root of host?.querySelectorAll<HTMLElement>(".cm-editor[data-pg-zooming]") ?? []) {
        const view = EditorView.findFromDOM(root);
        if (view) finishEditorZoom(view);
      }
    };
    const endOnScroll = (event: WheelEvent) => { if (!event.ctrlKey) finish(); };
    const endOnKey = (event: KeyboardEvent) => { if (event.key !== "Control") finish(); };
    host?.addEventListener("pointerdown", finish, true);
    host?.addEventListener("wheel", endOnScroll, { capture: true, passive: true });
    host?.addEventListener("keydown", endOnKey, true);
    const dock = host.closest("[data-dock-host]");
    const resume = () => applyAll(false);
    dock?.addEventListener("md-dock-reparent", resume);
    const unsubTop = topFontSizeStore.subscribe(() => applyForSection("top", topFontSizeStore));
    const unsubBottom = bottomFontSizeStore.subscribe(() => applyForSection("bottom", bottomFontSizeStore));
    return () => {
      observer.disconnect();
      clearTimeout(publishTimer);
      unsubTop();
      unsubBottom();
      dock?.removeEventListener("md-dock-reparent", resume);
      host?.removeEventListener("pointerdown", finish, true);
      host?.removeEventListener("wheel", endOnScroll, true);
      host?.removeEventListener("keydown", endOnKey, true);
      finish();
    };
  }, [topFontSizeStore, bottomFontSizeStore, pageWidth, configuredEditorDefault, source, activeDoc?.id, loadingSource]);

  // Apply zoom only to the newly mounted bottom pane when opening a split,
  // avoiding ResizeObserver/listener teardown on the existing top pane.
  useLayoutEffect(() => {
    if (!splitMounted) return;
    const host = paperHost.current;
    if (!host || host.closest(".dock-host-inactive")) return;
    const currentFit = fitRef.current;
    const zoom = currentFit * bottomFontSizeStore.getSnapshot() / configuredEditorDefault;
    const minZoom = currentFit * MIN_EDITOR_FONT_SIZE / configuredEditorDefault;
    for (const root of host.querySelectorAll<HTMLElement>('[data-editor-section="bottom"] .cm-editor:is(.pg-live,.pg-source)')) {
      const view = EditorView.findFromDOM(root);
      if (view) applyEditorZoom(view, zoom, false, minZoom);
    }
  }, [splitMounted, bottomFontSizeStore, configuredEditorDefault]);
  const deferredHeadingContent = useDeferredValue(activeDoc?.content ?? "");
  const headings = useMemo(
    () => extractMarkdownHeadings(deferredHeadingContent),
    [deferredHeadingContent],
  );
  const currentHeading = focused ? getCurrentHeading(headings, activeSourceLine) : undefined;
  const viewportRef = useRef<HTMLDivElement>(null);
  // Cache only the parsed stats for this revision. Re-activating an unchanged
  // document should not run the full Markdown block parser again.
  const counts = useMemo<{ value?: ReturnType<typeof collectPreviewStats> }>(() => ({}),
    [activeDoc?.id, deferredHeadingContent, hooks, effectiveRules, referenceProvider]);
  const lastPagesRef = useRef(0);
  useEffect(() => {
    lastPagesRef.current = 0;
  }, [activeDoc?.id]);
  useEffect(() => {
    const pane = viewportRef.current;
    if (!focused || !pane) return;
    let stats = counts.value;
    const publish = () => {
      if (!stats) return;
      const view = editorViewRef.current;
      const domPages = Number(view?.dom.dataset.pages ?? 0);
      if (domPages > 0) lastPagesRef.current = domPages;
      const pages = domPages > 0 ? domPages : lastPagesRef.current;
      const pageItems = view ? getEditorPageStarts(view) : [];
      const fallbackPageItems =
        pageItems.length > 0
          ? pageItems
          : pages > 0
            ? [{ id: "page:1", label: t("stats.pageItem", { page: 1 }), line: 1, from: 0 }]
            : [];
      publishPreviewStats({
        pages,
        words: stats.words,
        images: stats.images,
        tables: stats.tables,
        formulas: stats.formulas,
        hasDocument: !!activeDoc,
        items: {
          pages: fallbackPageItems,
          images: stats.items.images,
          tables: stats.items.tables,
          formulas: stats.items.formulas,
        },
      });
    };
    if (stats) publish();
    const timer = stats ? undefined : setTimeout(() => {
      let markdown = deferredHeadingContent;
      for (const hook of hooks) {
        if (hook.transformMarkdown) markdown = hook.transformMarkdown(markdown);
      }
      counts.value = stats = collectPreviewStats(
        documentBlocks(markdown, effectiveRules, referenceProvider),
      );
      publish();
    }, 120);
    pane.addEventListener("pagella-pages", publish);
    return () => {
      clearTimeout(timer);
      pane.removeEventListener("pagella-pages", publish);
    };
  }, [focused, counts, surface?.section, editorViewRef, activeDoc?.id, deferredHeadingContent, hooks, effectiveRules, referenceProvider, t]);

  const [savedNotice, setSavedNotice] = useState(0);
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
  const showsSavedNotice = !sourceDirty && savedNotice > 0;
  const toolClass = "pagella-toolbar-button inline-flex items-center justify-center gap-1 h-6.5 min-w-7 px-1.5 rounded-(--pagella-radius-sm) text-[12px] text-(--text-secondary) cursor-pointer disabled:opacity-40";
  const { isConverting, convertStatus, convertError, convertProgress } = conversion;

  useEffect(() => {
    if (!savedNotice) return;
    const timer = setTimeout(() => setSavedNotice(0), 1600);
    return () => clearTimeout(timer);
  }, [savedNotice]);

  useEffect(() => {
    const host = paperHost.current;
    if (!host || !focused) return;
    const topEl = host.querySelector<HTMLElement>('[data-editor-section="top"]');
    const bottomEl = host.querySelector<HTMLElement>('[data-editor-section="bottom"]');
    const cleanups: Array<() => void> = [];
    if (topEl) cleanups.push(bindWheelZoom(topEl, topFontSizeStore.adjustWheel));
    if (bottomEl) cleanups.push(bindWheelZoom(bottomEl, bottomFontSizeStore.adjustWheel));
    return () => cleanups.forEach((cleanup) => cleanup());
  }, [topFontSizeStore, bottomFontSizeStore, focused, splitMounted, activeDoc?.id, loadingSource]);

  async function handlePickFile() {
    const picked = await openDialog({
      multiple: false,
      title: t("editor.openMdDialogTitle"),
      filters: [{ name: t("editor.openMdFilter"), extensions: ["md", "markdown"] }],
    });
    if (picked && !Array.isArray(picked)) await open(picked);
  }

  function handleSourceSaved() {
    setSavedNotice((current) => current + 1);
  }

  async function handleSaveSource(tab: EditorTab) {
    if (await save(tab.id)) handleSourceSaved();
  }

  function handleUndo() {
    const view = editorViewRef.current;
    if (!view) return;
    undo(view);
    view.focus();
  }

  function handleRedo() {
    const view = editorViewRef.current;
    if (!view) return;
    redo(view);
    view.focus();
  }

  function activate() {
    if (!focused) surface?.activate();
  }

  useEffect(() => {
    const host = paperHost.current;
    if (!host) return;
    const onFigurePick = (event: Event) => {
      const detail = (event as CustomEvent<{ lineNumber?: number }>).detail;
      const lineNumber = detail?.lineNumber;
      if (!lineNumber) return;
      const editorEl = (event.target as Element | null)?.closest?.<HTMLElement>(".cm-editor");
      const view = (editorEl ? EditorView.findFromDOM(editorEl) : null) ?? editorViewRef.current;
      if (!view) return;
      void bindLocalImageToLine(view, lineNumber, figureActionOptions);
    };
    host.addEventListener(FIGURE_PICK_EVENT, onFigurePick);
    return () => host.removeEventListener(FIGURE_PICK_EVENT, onFigurePick);
  }, [editorViewRef, figureActionOptions]);

  function openEditorContextMenu(event: MouseEvent<HTMLDivElement>) {
    if (!activeDoc) return;
    const target = (event.target as HTMLElement).closest?.<HTMLElement>(".cm-editor");
    const clickedEditor = target ? EditorView.findFromDOM(target) : null;
    const view = clickedEditor ?? (focused ? editorViewRef.current : null);
    if (!view) return;
    const figureLine = !source ? figureLineFromTarget(event.target) : null;
    if (figureLine !== null) {
      view.dispatch({ effects: selectFigureEffect.of(figureLine) });
      views.openContextMenu(event, buildFigureContextMenu(view, figureLine, figureActionOptions));
      return;
    }
    views.openContextMenu(
      event,
      markdownContextMenu(view, activeDoc, editor.commands, editor.menuItems, {
        orderedListStyle: normalizeOrderedListStyle(rules.list?.ordered_style),
        onSelectOrderedListStyle: (style) =>
          onUpdateRules({
            ...rules,
            list: { ...rules.list, ordered_style: style },
          }),
      }),
    );
  }

  function renderEditorView(section: EditorSection) {
    if (!activeDoc || !surface) return null;
    const current = focused && section === surface.section;
    const activateView = () => surface.activate(section);
    return (
      <div
        role={hasSplit ? "group" : undefined}
        data-editor-section={section}
        aria-label={hasSplit ? (section === "bottom" ? t("editor.splitBottomAria") : t("editor.splitTopAria")) : undefined}
        className="relative flex flex-1 min-h-0 min-w-0"
        onFocusCapture={activateView}
        onPointerDownCapture={activateView}
        onWheelCapture={current ? undefined : activateView}
      >
        <MarkdownDocumentEditor
          tab={activeDoc}
          onSaved={handleSourceSaved}
          editorViewRef={current ? editorViewRef : undefined}
          onEditorViewChange={focused ? surface.viewChanged[section] : undefined}
          documentRoot={documentRoot}
          extraExtensions={cmPluginExtensions}
          fontSize={configuredEditorDefault}
          sourceMode={source}
          showLineNumbers={false}
          centerCaretOnInput={settings.centerCaretOnInput !== false}
          caretAnchorPercent={settings.caretAnchorPercent}
          onCursorLineChange={current ? editor.reportSourceLine : undefined}
          onHistoryChange={current ? setHistoryState : undefined}
          completionSources={editor.completionSources}
          docPath={activeDoc.path}
        />
        {!source && <EditorCommentsOverlay />}
      </div>
    );
  }

  return (
    <div className="relative flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden" onPointerDownCapture={activate} onFocusCapture={activate}>
      <div
        className={`pagella-autohide-chrome${ribbonLocked ? " is-pinned" : ""}${toolbarAutoHide.visible ? " is-visible" : ""}`}
        {...toolbarAutoHide.handlers}
      >
        <div className="pagella-autohide-hotspot" aria-hidden="true" />
        <div className="pagella-autohide-bar">
      <div className="pagella-editor-toolbar shrink-0 min-h-[48px] py-1 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 overflow-hidden">
        <div className="flex items-center gap-2 shrink-0 justify-self-start">
          {activeDoc && (
            <button className={toolClass + " shrink-0"} type="button" data-source-toggle
              aria-pressed={source} title={t(source ? "editor.liveMode" : "editor.sourceMode")}
              aria-label={t(source ? "editor.liveMode" : "editor.sourceMode")}
              onMouseDown={event => event.preventDefault()} onClick={() => startTransition(() => setSource(value => !value))}>
              <CodeXml size={15} aria-hidden="true" />
            </button>
          )}
          {panelContext && panels.length > 0 && (
            <div className="flex items-center gap-1 shrink-0">
              {panels.map((panel) => (
                <Fragment key={panel.id}>{panel.renderToggle(panelContext)}</Fragment>
              ))}
            </div>
          )}

          {activeDoc && currentHeading && (
            <button
              type="button"
              title={currentHeading.text}
              onClick={() => navigateToEditorLine(currentHeading.lineNumber)}
              className="pagella-current-heading pagella-toolbar-button flex min-w-0 max-w-[140px] items-center gap-0.5 rounded-(--pagella-radius-sm) px-1.5 h-6 text-[11.5px] text-(--text-secondary) cursor-pointer hover:bg-(--pagella-accent-fill) hover:text-(--text-primary)"
            >
              <span className="truncate">{currentHeading.text}</span>
            </button>
          )}
        </div>

        {activeDoc && surface && focused ? (
          <div
            onWheel={(event) => {
              if (event.deltaY && !event.ctrlKey) {
                event.currentTarget.scrollLeft += event.deltaY;
              }
            }}
            className="pagella-editor-actions mord-scroll-fade flex items-center gap-2 min-w-0 w-full overflow-x-auto no-scrollbar"
          >
            {/* 1. History */}
            <div className="pagella-tool-group pagella-history-controls">
              <div className="pagella-tool-group-row">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!historyState.canUndo}
                  title={t("editor.undoShortcut")}
                  aria-label={t("editor.undoShortcut")}
                  className="pagella-toolbar-button w-6.5 h-6.5 rounded-(--pagella-radius-sm) text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) disabled:opacity-30 flex items-center justify-center cursor-pointer disabled:cursor-default"
                >
                  <Undo2 aria-hidden="true" className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={!historyState.canRedo}
                  title={t("editor.redoShortcut")}
                  aria-label={t("editor.redoShortcut")}
                  className="pagella-toolbar-button w-6.5 h-6.5 rounded-(--pagella-radius-sm) text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) disabled:opacity-30 flex items-center justify-center cursor-pointer disabled:cursor-default"
                >
                  <Redo2 aria-hidden="true" className="w-3.5 h-3.5" />
                </button>
              </div>
              <span className="pagella-tool-group-label">{t("editor.ribbon.history")}</span>
            </div>

            {/* 2. Paragraph & inline styles */}
            <div className="pagella-tool-group pagella-format-controls">
              <div className="pagella-tool-group-row">
                <button
                  type="button"
                  className={toolClass}
                  aria-label={t("editor.cmd.body")}
                  title={t("editor.cmd.body")}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    const view = editorViewRef.current;
                    if (view?.state.facet(EditorView.editable)) setBodyParagraph(view);
                  }}
                >
                  <Pilcrow size={14} aria-hidden="true" />
                </button>
                {paragraphCommands.map(([id, Icon]) => {
                  const command = editor.commands.find(item => item.id === EDITOR_COMMAND_NAMESPACE + ":" + id);
                  if (!command) return null;
                  return (
                    <button key={id} type="button" className={toolClass} aria-label={command.label}
                      title={[command.label, command.shortcut].filter(Boolean).join(" · ")}
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => {
                        const view = editorViewRef.current;
                        if (view?.state.facet(EditorView.editable)) command.run(view);
                      }}>
                      <Icon size={14} aria-hidden="true" />
                    </button>
                  );
                })}
                <HighlightToolButton
                  editorViewRef={editorViewRef}
                  ownerDocument={documentRoot ?? document}
                  toolClass={toolClass}
                />
                <OrderedListToolButton
                  editorViewRef={editorViewRef}
                  ownerDocument={documentRoot ?? document}
                  toolClass={toolClass}
                  currentStyle={normalizeOrderedListStyle(rules.list?.ordered_style)}
                  onSelectStyle={(style) =>
                    onUpdateRules({
                      ...rules,
                      list: { ...rules.list, ordered_style: style },
                    })
                  }
                />
              </div>
              <span className="pagella-tool-group-label">{t("editor.ribbon.style")}</span>
            </div>

            {/* 3. Insert content & captions */}
            <div className="pagella-tool-group pagella-format-controls">
              <div className="pagella-tool-group-row">
                {insertCommands.map(([id, Icon]) => {
                  const command = editor.commands.find(item => item.id === EDITOR_COMMAND_NAMESPACE + ":" + id);
                  if (!command) return null;
                  return (
                    <button key={id} type="button" className={toolClass} aria-label={command.label}
                      title={[command.label, command.shortcut].filter(Boolean).join(" · ")}
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => {
                        const view = editorViewRef.current;
                        if (view?.state.facet(EditorView.editable)) command.run(view);
                      }}>
                      <Icon size={14} aria-hidden="true" />
                    </button>
                  );
                })}
                {tools.filter((tool) => tool.placement === "insert").map((tool) => (
                  <Fragment key={tool.id}>{tool.renderButton(surface.toolContext(tool))}</Fragment>
                ))}
              </div>
              <span className="pagella-tool-group-label">{t("editor.ribbon.insert")}</span>
            </div>

            {/* 4. Formatting rules (expand panel below toolbar) */}
            <div className="pagella-tool-group">
              <div className="pagella-tool-group-row">
                {MORD_FORMAT_TABS.map((tab) => {
                  const Icon = formatTabIcons[tab.id];
                  const isActive = formatExpanded && activeFormatTab === tab.id;
                  const label = t(tab.labelKey);
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      data-format-tab={tab.id}
                      aria-controls={formatId}
                      aria-expanded={isActive}
                      aria-pressed={isActive}
                      title={label}
                      aria-label={label}
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => {
                        if (formatExpanded && activeFormatTab === tab.id) {
                          if (ribbonLocked) onRibbonLockedChange(false);
                          setFormatOpen(false);
                        } else {
                          setActiveFormatTab(tab.id);
                          setFormatOpen(true);
                        }
                      }}
                      className={`pagella-toolbar-button inline-flex items-center justify-center h-6.5 w-7 rounded-(--pagella-radius-sm) cursor-pointer ${
                        isActive
                          ? "bg-(--pagella-accent-fill) text-(--pagella-accent)"
                          : "text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary)"
                      }`}
                    >
                      <Icon size={14} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
              <span className="pagella-tool-group-label">{t("editor.ribbon.format")}</span>
            </div>

            {/* 5. Zoom & split view */}
            <div className="pagella-tool-group pagella-zoom-controls">
              <EditorZoomControls
                store={editorFontSizeStore}
                fit={fit}
                windowFit={windowFit}
                configured={configuredEditorDefault}
                split={surface.split}
                onToggleSplit={surface.toggleSplit}
              />
              <span className="pagella-tool-group-label">{t("editor.ribbon.view")}</span>
            </div>

            {/* 6. Editor tools & save */}
            <div className="pagella-tool-group">
              <div className="pagella-tool-group-row">
                {tools.filter((tool) => tool.placement !== "insert").map((tool) => (
                  <Fragment key={tool.id}>{tool.renderButton(surface.toolContext(tool))}</Fragment>
                ))}
                <button
                  onClick={() => void handleSaveSource(activeDoc)}
                  disabled={!sourceDirty && !activeDoc.isVirtual}
                  title={showsSavedNotice ? t("editor.saved") : t("editor.saveShortcut")}
                  className="pagella-toolbar-button w-7 h-6.5 rounded-(--pagella-radius-sm) text-(--text-primary) hover:bg-(--pagella-accent-fill) disabled:opacity-40 flex items-center justify-center cursor-pointer"
                >
                  {showsSavedNotice ? (
                    <Check className="w-3.5 h-3.5 text-(--pagella-ok)" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
              <span className="pagella-tool-group-label">{t("editor.ribbon.document")}</span>
            </div>

            {/* 7. Export */}
            <div className="pagella-tool-group pagella-tool-group-end">
              <div className="pagella-tool-group-row">
                {actions.map(({ id, label, title, Icon, run }) => (
                  <button type="button" className={toolClass} key={id} title={title} aria-label={label}
                    disabled={isConverting} onClick={run}>
                    {Icon ? <Icon className="w-4 h-4" /> : label}
                  </button>
                ))}
                {exporters.map(exp => (
                  <button key={exp.id} type="button" className={toolClass} disabled={isConverting || loadingSource}
                    title={t("mord.toolbar.exportExt", { ext: exp.extension })}
                    onClick={() => void exp.run({ markdown: activeDoc.content, docPath: activeDoc.path, docName: activeDoc.name, rules })}>
                    {exp.label}
                  </button>
                ))}
                <button type="button" aria-label={t("mord.toolbar.exportWord")} data-word-export className="pagella-primary h-6.5 min-w-7 px-1.5 inline-flex items-center justify-center gap-1 text-[11px] cursor-pointer disabled:opacity-40"
                  title={isConverting ? `${t("mord.toolbar.exportWord")} (${convertProgress}%)` : t("mord.toolbar.exportWord")} disabled={isConverting || loadingSource} onClick={() => void runWordExport()}>
                  {isConverting ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
                  {isConverting && <span className="tabular-nums">{convertProgress}%</span>}
                </button>
              </div>
              <span className="pagella-tool-group-label">{t("editor.ribbon.export")}</span>
            </div>
          </div>
        ) : <div aria-hidden="true" />}
        <div className="flex items-center justify-end gap-1 shrink-0 justify-self-end">
          {focused && activeDoc && (
            <button
              type="button"
              aria-label={t("mord.format.lockAria")}
              aria-pressed={ribbonLocked}
              title={ribbonLocked ? t("mord.format.unlock") : t("mord.format.lock")}
              onMouseDown={event => event.preventDefault()}
              onClick={() => onRibbonLockedChange(!ribbonLocked)}
              className={`pagella-toolbar-button w-6.5 h-6.5 rounded-(--pagella-radius-sm) flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent) ${
                ribbonLocked
                  ? "bg-(--pagella-accent-fill) text-(--pagella-accent)"
                  : "text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary)"
              }`}
            >
              <Pin aria-hidden="true" className={`w-3.5 h-3.5 ${ribbonLocked ? "fill-current" : "rotate-45"}`} />
            </button>
          )}
        </div>
      </div>
      {focused && activeDoc && (
        <MordFormatBar panelId={formatId} open={formatOpen} locked={ribbonLocked}
          activeTabId={activeFormatTab} onActiveTabChange={setActiveFormatTab} hideTabBar hideLockButton
          onRequestClose={() => setFormatOpen(false)}
          onLockedChange={(locked) => { onRibbonLockedChange(locked); setFormatOpen(true); }}
          activeMdPreset={rules} availableFonts={availableFonts} availableMathFonts={availableMathFonts}
          groupWidths={ribbonGroupWidths} onUpdateMdPreset={onUpdateRules} onResizeRibbonGroup={onResizeRibbonGroup} />
      )}
        </div>
      </div>
      {focused && !isConverting && convertStatus === "error" && (
        <div role="status" className="flex items-center px-3 py-1 text-[12px] text-(--text-secondary)">
          <span className="truncate">{t("mord.toolbar.exportFailed", { error: convertError })}</span>
        </div>
      )}

      <div
        ref={viewportRef}
        onContextMenu={openEditorContextMenu}
        className="flex-1 min-h-0 overflow-hidden flex flex-col"
      >
        {!activeDoc ? (
          <div className="flex-1 flex items-center justify-center p-8">
            <button
              type="button"
              onClick={() => void handlePickFile()}
              title={t("editor.openDocument")}
              aria-label={t("editor.openOrDropMd")}
              className="w-full max-w-sm h-52 rounded-(--pagella-radius-lg) border border-dashed border-(--border-subtle) bg-(--surface-1) hover:border-(--border-subtle) hover:bg-(--pagella-accent-fill) flex items-center justify-center transition-all cursor-pointer group"
            >
              <div className="w-14 h-14 rounded-(--pagella-radius-lg) bg-(--surface-0) border border-(--border-subtle) group-hover:border-(--border-subtle) flex items-center justify-center shadow-xs transition-colors">
                <FileUp className="w-6 h-6 text-(--text-primary)" />
              </div>
            </button>
          </div>
        ) : loadingSource ? (
          <div className="flex-1 flex items-center justify-center text-(--text-secondary) gap-2 text-[12.5px]">
            <Loader2 className="w-4 h-4 animate-spin" />
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {panelContext && panels.map((panel) => (
              <Fragment key={panel.id}>{panel.renderPanel(panelContext)}</Fragment>
            ))}
            <div ref={paperHost} className="relative flex-1 min-w-0 h-full overflow-hidden flex flex-col [contain:layout_style]">
              <WorkspaceSplit
                first={renderEditorView("top")}
                second={splitMounted ? renderEditorView("bottom") : null}
                secondOpen={hasSplit}
                onSecondClosed={() => setSplitMounted(false)}
                onCloseSecond={() => {
                  setSplitMounted(false);
                  if (surface?.split) surface.toggleSplit();
                }}
              />
              <AnimatePresence>
                {surface && focused && tools.map((tool) => (tool.keepMounted || tool.id === surface.openToolId) && (
                  <Fragment key={tool.id}>{tool.renderOverlay(surface.toolContext(tool))}</Fragment>
                ))}
              </AnimatePresence>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
