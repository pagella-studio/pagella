import { startTransition, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Link2,
  Loader2,
  Maximize2,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { PluginDomHost } from "../../components/PluginDomHost";
import { useWorkspaceDocuments } from "../../documents/workspaceDocuments";
import { useI18n } from "../../i18n";
import { useAutoHideBar } from "../../utils/useAutoHideBar";
import type { PluginEditorSnapshot, PreviewRenderStats } from "../../types";
import { publishPreviewStats } from "../../utils/previewStats";
import { PaperThemeSwitch, usePaperTheme } from "../../components/PaperThemeSwitch";
import { usePreviewServices } from "../previewContext";
import { findSingleShortcutCommand } from "../shortcuts";
import type { WorkspaceTabContext, WorkspaceTabViews } from "../workspaceTabs";
import { MordFormatBar } from "./MordFormatBar";
import { capturePreviewZoomAnchor, restorePreviewZoomAnchor, type PreviewZoomAnchor } from "./previewZoomAnchor";
import { useWordPreviewSync } from "./useWordPreviewSync";
import { WordLivePreview } from "./WordLivePreview";
import { mapWordPreviewSelection } from "./wordPreviewSelection";

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.0;
const clampZoom = (value: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
const clampFitZoom = (value: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 10000) / 10000));

interface MordPaneProps {
  context: WorkspaceTabContext;
  views: WorkspaceTabViews;
  onRunConvert: () => Promise<void>;
}

export function MordPane({ context, views, onRunConvert }: MordPaneProps) {
  const { t } = useI18n();
  const { active: activeDoc } = useWorkspaceDocuments();
  const {
    isDarkUi,
    settings,
    rules: activeMdPreset,
    availableFonts,
    availableMathFonts,
    onUpdateRules,
    ribbonGroupWidths,
    ribbonLocked,
    onRibbonLockedChange,
    onResizeRibbonGroup,
    workspaceFolders,
    conversion,
    referenceProvider: pluginReferenceProvider,
    hooks: pluginPreviewHooks,
    toolbarItems: pluginPreviewToolbarItems,
    actions: pluginPreviewActions,
    exporters: pluginExporters,
  } = usePreviewServices();
  const {
    isConverting,
    convertMessage,
    convertProgress,
    convertStatus,
    convertError,
    lastOutputPath,
    lastDurationMs,
  } = conversion;
  const { recognition } = settings;
  const multiPagePreview = settings.multiPagePreview !== false;
  const highlightPreviewActiveLine = settings.highlightPreviewActiveLine !== false;
  const showWordPanel = context.visible;
  const { activeEditor, activeSourceLine, editorViewRef, navigateToEditorLine, openContextMenu } = views;
  const formatPanelId = `mord-format-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [formatBarOpen, setFormatBarOpen] = useState(false);
  const formatExpanded = formatBarOpen || ribbonLocked;
  const [syncScroll, setSyncScroll] = useState(true);
  const [autoFitZoom, setAutoFitZoom] = useState(true);
  const [zoom, setZoom] = useState(0.9);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const liveZoomRef = useRef(zoom);
  const pendingSettledScrollTopRef = useRef<number | null>(null);
  const zoomLabelRef = useRef<HTMLButtonElement>(null);
  const zoomRequest = useRef<{ value: number; anchor: PreviewZoomAnchor | null }>({ value: zoom, anchor: null });
  const [rightViewportWidth, setRightViewportWidth] = useState(800);
  const {
    rightScrollRef,
    handleRightPaneScroll,
    handlePreviewSelectionSync,
    invalidatePreviewScrollCache: onLayoutChange,
    scrollPreviewForZoom,
  } = useWordPreviewSync({
    activeEditor,
    editorViewRef,
    syncScroll,
    wordPanelVisible: showWordPanel,
    activeSourceLine,
    documentId: activeDoc?.id ?? "",
  });
  const previewRules = useMemo(
    () => ({ ...activeMdPreset, recognition, multiPagePreview }),
    [activeMdPreset, recognition, multiPagePreview]
  );
  const toolbarAutoHide = useAutoHideBar(formatExpanded);

  // Roving tabindex fallback for role="toolbar" when native focusgroup is unsupported.
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar || !showWordPanel) return;
    if (typeof HTMLElement !== "undefined" && "focusGroup" in HTMLElement.prototype) return;
    const getItems = () =>
      Array.from(bar.querySelectorAll<HTMLButtonElement>("button:not([disabled])")).filter(
        (el) => el.offsetParent !== null
      );
    const syncInitial = () => {
      const items = getItems();
      if (!items.length) return;
      const hasZero = items.some((b) => b.tabIndex === 0);
      items.forEach((b, i) => {
        if (!hasZero) b.tabIndex = i === 0 ? 0 : -1;
        else if (b.tabIndex !== 0) b.tabIndex = -1;
      });
    };
    syncInitial();
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLButtonElement | null;
      const items = getItems();
      if (!target || !items.includes(target)) return;
      items.forEach((b) => {
        b.tabIndex = b === target ? 0 : -1;
      });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const items = getItems();
      const idx = items.indexOf(bar.ownerDocument.activeElement as HTMLButtonElement);
      if (idx < 0 || !items.length) return;
      const rtl = getComputedStyle(bar).direction === "rtl";
      let next = -1;
      switch (event.key) {
        case "ArrowRight":
          next = (idx + (rtl ? -1 : 1) + items.length) % items.length;
          break;
        case "ArrowLeft":
          next = (idx + (rtl ? 1 : -1) + items.length) % items.length;
          break;
        case "Home":
          next = 0;
          break;
        case "End":
          next = items.length - 1;
          break;
        default:
          return;
      }
      event.preventDefault();
      items[next]?.focus();
    };
    bar.addEventListener("focusin", onFocusIn);
    bar.addEventListener("keydown", onKeyDown);
    return () => {
      bar.removeEventListener("focusin", onFocusIn);
      bar.removeEventListener("keydown", onKeyDown);
    };
  }, [showWordPanel, pluginPreviewToolbarItems.length, pluginPreviewActions.length, pluginExporters.length, convertStatus, isConverting]);

  const computeFitZoom = useCallback(
    (containerWidth: number) => {
      const { size, orientation } = activeMdPreset.page;
      const [width, height] = size === "Letter" ? [21.59, 27.94] : size === "B5" ? [17.6, 25.0] : [21.0, 29.7];
      const paperWidth = Math.round((orientation === "landscape" ? height : width) * 34.3);
      return clampFitZoom(Math.max(240, containerWidth - 48) / paperWidth);
    },
    [activeMdPreset.page]
  );

  const clearLiveZoomTransform = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    node.style.overflowX = "";
    const stage = node.querySelector<HTMLElement>("[data-word-zoom-stage]");
    if (stage) {
      stage.style.width = "";
      stage.style.minWidth = "";
      stage.style.overflow = "";
    }
    const layer = node.querySelector<HTMLElement>("[data-word-zoom-layer]");
    if (layer) {
      layer.style.transform = "";
      layer.style.willChange = "";
    }
  }, []);

  const changeZoom = useCallback(
    (value: number, focus?: { x: number; y: number }) => {
      const node = rightScrollRef.current;
      liveZoomRef.current = value;
      pendingSettledScrollTopRef.current = null;
      clearLiveZoomTransform(node);
      if (value === zoomRequest.current.value && value === zoomRef.current) return;
      zoomRequest.current = { value, anchor: node ? capturePreviewZoomAnchor(node, focus) : null };
      setZoom(value);
    },
    [clearLiveZoomTransform, rightScrollRef]
  );

  useLayoutEffect(() => {
    const node = rightScrollRef.current;
    liveZoomRef.current = zoom;
    clearLiveZoomTransform(node);
    if (zoomLabelRef.current) {
      zoomLabelRef.current.textContent = `${Math.round(zoom * 100)}%`;
    }
    if (pendingSettledScrollTopRef.current !== null && node) {
      const targetTop = pendingSettledScrollTopRef.current;
      pendingSettledScrollTopRef.current = null;
      scrollPreviewForZoom(() => {
        node.scrollTop = targetTop;
      });
      zoomRequest.current.anchor = null;
      return;
    }
    const { value, anchor } = zoomRequest.current;
    if (value !== zoom || !anchor || !node) return;
    zoomRequest.current.anchor = null;
    scrollPreviewForZoom(() => restorePreviewZoomAnchor(node, anchor));
  }, [clearLiveZoomTransform, rightScrollRef, scrollPreviewForZoom, zoom]);

  function handleFitWidth(focus?: { x: number; y: number }) {
    setAutoFitZoom(true);
    const node = rightScrollRef.current;
    changeZoom(node ? computeFitZoom(node.clientWidth) : 1, focus);
  }

  const zoomBy = useCallback(
    (step: number, focus?: { x: number; y: number }) => {
      setAutoFitZoom(false);
      changeZoom(step === 0 ? 1 : clampZoom(liveZoomRef.current + step), focus);
    },
    [changeZoom]
  );

  useEffect(() => {
    const node = rightScrollRef.current;
    const owner = node?.ownerDocument.defaultView;
    if (!node || !owner || !showWordPanel) return;
    let settleTimer: number | undefined;
    let lastObservedWidth = 0;
    let liveSession: {
      baseZoom: number;
      startScrollTop: number;
      startClientHeight: number;
      stage: HTMLElement | null;
      layer: HTMLElement | null;
    } | null = null;

    const commitSettledResize = () => {
      const width = node.clientWidth;
      const session = liveSession;
      liveSession = null;
      if (width < 120) {
        clearLiveZoomTransform(node);
        return;
      }
      setRightViewportWidth((previous) => (Math.abs(previous - width) >= 6 ? width : previous));
      if (autoFitZoom) {
        const settledZoom = computeFitZoom(width);
        liveZoomRef.current = settledZoom;
        if (Math.abs(settledZoom - zoomRef.current) > 0.0005) {
          if (session && session.baseZoom > 0 && session.startScrollTop > 1) {
            const topPad = 32;
            const ratio = settledZoom / session.baseZoom;
            const localY = session.startScrollTop + session.startClientHeight * 0.35 - topPad;
            pendingSettledScrollTopRef.current = Math.max(
              0,
              Math.round(localY * ratio + topPad - session.startClientHeight * 0.35)
            );
          } else {
            pendingSettledScrollTopRef.current = null;
          }
          zoomRequest.current = { value: settledZoom, anchor: null };
          setZoom(settledZoom);
        } else {
          pendingSettledScrollTopRef.current = null;
          clearLiveZoomTransform(node);
          if (zoomLabelRef.current) {
            zoomLabelRef.current.textContent = `${Math.round(settledZoom * 100)}%`;
          }
        }
      } else {
        clearLiveZoomTransform(node);
      }
    };

    // Scale the entire preview grid as a single GPU-composited layer during
    // sidebar/pane transitions (zero inherited CSS var recalc, zero page layout
    // reflow, zero KaTeX re-rasterization), then commit crisp vector zoom once
    // resizing settles.
    const handleResize = () => {
      const width = node.clientWidth;
      if (width < 120 || width === lastObservedWidth) return;
      lastObservedWidth = width;

      if (autoFitZoom) {
        const nextZoom = computeFitZoom(width);
        if (!liveSession) {
          const stage = node.querySelector<HTMLElement>("[data-word-zoom-stage]");
          const layer = node.querySelector<HTMLElement>("[data-word-zoom-layer]");
          liveSession = {
            baseZoom: zoomRef.current,
            startScrollTop: node.scrollTop,
            startClientHeight: node.clientHeight,
            stage,
            layer,
          };
          node.style.overflowX = "hidden";
          if (stage) {
            stage.style.width = "100%";
            stage.style.minWidth = "0";
            stage.style.overflow = "hidden";
          }
          if (layer) {
            layer.style.willChange = "transform";
          }
        }
        const { baseZoom, startScrollTop, startClientHeight, layer } = liveSession;
        if (layer && baseZoom > 0 && Math.abs(nextZoom - liveZoomRef.current) > 0.0005) {
          liveZoomRef.current = nextZoom;
          const ratio = nextZoom / baseZoom;
          let dy = 0;
          if (startScrollTop > 1) {
            const topPad = 32;
            const localY = startScrollTop + startClientHeight * 0.35 - topPad;
            const targetScroll = Math.max(0, localY * ratio + topPad - startClientHeight * 0.35);
            dy = startScrollTop - targetScroll;
          }
          layer.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0) scale(${ratio.toFixed(5)})`;
          if (zoomLabelRef.current) {
            zoomLabelRef.current.textContent = `${Math.round(nextZoom * 100)}%`;
          }
        }
      }

      if (settleTimer !== undefined) owner.clearTimeout(settleTimer);
      settleTimer = owner.setTimeout(() => {
        settleTimer = undefined;
        commitSettledResize();
      }, 90);
    };

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.deltaY === 0) return;
      event.preventDefault();
      zoomBy(event.deltaY < 0 ? 0.1 : -0.1, { x: event.clientX, y: event.clientY });
    };

    // Initial measurement on mount / showWordPanel toggle / page size change
    const initialWidth = node.clientWidth;
    if (initialWidth >= 120) {
      lastObservedWidth = initialWidth;
      commitSettledResize();
    }
    const observer = new ResizeObserver(handleResize);
    observer.observe(node);
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      node.removeEventListener("wheel", onWheel);
      if (settleTimer !== undefined) owner.clearTimeout(settleTimer);
      clearLiveZoomTransform(node);
    };
  }, [autoFitZoom, clearLiveZoomTransform, computeFitZoom, context.ownerDocument, rightScrollRef, showWordPanel, zoomBy]);

  function getPreviewContextSnapshot(
    root: HTMLElement,
    selection: Selection | null,
    target?: Element | null
  ): PluginEditorSnapshot | null {
    if (!showWordPanel || !previewDocument || previewDocument.id !== activeDoc?.id) return null;
    const markdown = previewDocument.content.replace(/\r\n?/g, "\n");
    if (!markdown.trim() && (!previewDocument.path || previewDocument.isVirtual)) return null;
    const lines = markdown.split("\n");
    const lineCount = Math.max(1, lines.length);
    const clampLine = (line: number) => Math.max(1, Math.min(lineCount, Math.round(line)));
    const lineStartOffset = (line1: number) => {
      let offset = 0;
      for (let i = 0; i < line1 - 1 && i < lines.length; i++) offset += lines[i].length + 1;
      return offset;
    };

    if (selection?.rangeCount && !selection.isCollapsed) {
      const range = selection.getRangeAt(0);
      if (root.contains(range.commonAncestorContainer)) {
        const text = selection.toString();
        if (text.trim()) {
          const mapped = mapWordPreviewSelection(root, range, markdown);
          if (mapped) {
            return {
              docId: previewDocument.id,
              path: previewDocument.path,
              name: previewDocument.name,
              markdown,
              selection: { ...mapped, text },
              cursorLine: clampLine(markdown.slice(0, mapped.from).split("\n").length),
              dirty: Boolean(previewDocument.dirty),
              isVirtual: Boolean(previewDocument.isVirtual),
            };
          }
        }
      }
    }

    let cursorLine: number | null = null;
    const block = target?.closest<HTMLElement>("[data-line], [data-line-start]");
    const blockLineRaw = block && root.contains(block)
      ? (block.dataset.line ?? block.dataset.lineStart)
      : undefined;
    if (blockLineRaw !== undefined) {
      const parsed = Number(blockLineRaw);
      if (Number.isFinite(parsed)) cursorLine = clampLine(parsed + 1);
    }
    if (cursorLine === null && selection?.rangeCount) {
      const range = selection.getRangeAt(0);
      if (root.contains(range.startContainer)) {
        const mapped = mapWordPreviewSelection(root, range, markdown);
        if (mapped) cursorLine = clampLine(markdown.slice(0, mapped.from).split("\n").length);
      }
    }
    if (cursorLine === null && previewLine !== null && Number.isFinite(previewLine)) {
      cursorLine = clampLine(previewLine + 1);
    }
    if (cursorLine === null && editorViewRef.current) {
      const pos = editorViewRef.current.state.selection.main.head;
      cursorLine = clampLine(editorViewRef.current.state.doc.lineAt(pos).number);
    }
    const resolvedLine = cursorLine ?? 1;
    const from = lineStartOffset(resolvedLine);
    return {
      docId: previewDocument.id,
      path: previewDocument.path,
      name: previewDocument.name,
      markdown,
      selection: { from, to: from, text: "" },
      cursorLine: resolvedLine,
      dirty: Boolean(previewDocument.dirty),
      isVirtual: Boolean(previewDocument.isVirtual),
    };
  }

  function onPreviewKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    const command = findSingleShortcutCommand(views.editor.commands, event.nativeEvent);
    if (!command?.runOnPreviewSelection) return;
    const root = event.currentTarget;
    const snapshot = getPreviewContextSnapshot(root, root.ownerDocument.getSelection());
    if (!snapshot) return;
    event.preventDefault();
    event.stopPropagation();
    command.runOnPreviewSelection(snapshot);
  }

  function onContextMenu(event: MouseEvent<HTMLDivElement>) {
    const focus = { x: event.clientX, y: event.clientY };
    const target = event.target as Element;
    const block = target.closest<HTMLElement>("[data-line], [data-line-start]");
    const line = block?.dataset.line ?? block?.dataset.lineStart;
    const ownerDocument = event.currentTarget.ownerDocument;
    const selection = ownerDocument.getSelection();
    const text = selection && event.currentTarget.contains(selection.anchorNode) ? selection.toString() : "";
    const snapshot = getPreviewContextSnapshot(event.currentTarget, selection, target);
    openContextMenu(event, [
      {
        id: "copy",
        label: t("mord.ctx.copySelected"),
        shortcut: "Ctrl+C",
        disabled: !text,
        onClick: () => ownerDocument.defaultView?.navigator.clipboard.writeText(text),
      },
      ...(snapshot ? views.editor.commands.flatMap(({ id, label, shortcut, runOnPreviewSelection }) =>
        runOnPreviewSelection ? [{ id, label, shortcut, onClick: () => runOnPreviewSelection(snapshot) }] : []
      ) : []),
      {
        id: "source",
        label: t("mord.ctx.goToSource"),
        disabled: !activeDoc || line == null,
        onClick: () => {
          if (line != null) navigateToEditorLine(Number(line) + 1);
        },
      },
      { id: "zoom-in", label: t("mord.ctx.zoomIn"), disabled: zoom >= MAX_ZOOM, onClick: () => zoomBy(0.1, focus) },
      { id: "zoom-out", label: t("mord.ctx.zoomOut"), disabled: zoom <= MIN_ZOOM, onClick: () => zoomBy(-0.1, focus) },
      { id: "zoom-reset", label: t("mord.ctx.zoomReset"), onClick: () => zoomBy(0, focus) },
      { id: "fit-width", label: t("mord.ctx.fitWidth"), onClick: () => handleFitWidth(focus) },
    ]);
  }

  function handleOpenSystem(path: string, revealInFolder: boolean) {
    void invoke("open_path_in_system", { path, revealInFolder }).catch(() => {});
  }

  // Freeze previewDocument while hidden so typing doesn't re-render offscreen
  // Word pages, yet keep the last rendered document and layout cache intact so
  // dragging/revealing mord avoids re-parsing and re-paginating from scratch.
  const [previewDocument, setPreviewDocument] = useState(() => (showWordPanel ? activeDoc : null));
  const hasSamePreviewContent =
    activeDoc === previewDocument ||
    Boolean(
      activeDoc &&
        previewDocument &&
        activeDoc.id === previewDocument.id &&
        activeDoc.content === previewDocument.content &&
        activeDoc.path === previewDocument.path
    );
  useEffect(() => {
    if (!showWordPanel || activeDoc === previewDocument) return;
    if (activeDoc?.id !== previewDocument?.id || hasSamePreviewContent) {
      startTransition(() => setPreviewDocument(activeDoc));
      return;
    }
    const contentLen = activeDoc?.content.length ?? 0;
    const delayMs = contentLen > 15000 ? 450 : contentLen > 5000 ? 300 : 180;
    const timer = window.setTimeout(() => {
      startTransition(() => setPreviewDocument(activeDoc));
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [activeDoc, previewDocument, showWordPanel, hasSamePreviewContent]);
  const previewMarkdown = previewDocument?.content ?? "";
  const lastPreviewLine = useRef<{ documentId: string; line: number | null } | null>(null);
  const hasCurrentPreview = hasSamePreviewContent;
  useLayoutEffect(() => {
    if (activeDoc && hasCurrentPreview) {
      lastPreviewLine.current = { documentId: activeDoc.id, line: activeSourceLine };
    }
  }, [activeDoc, activeSourceLine, hasCurrentPreview]);
  const previewLine = hasCurrentPreview
    ? activeSourceLine
    : lastPreviewLine.current?.documentId === activeDoc?.id
      ? lastPreviewLine.current?.line ?? null
      : null;
  const [wordPaperTheme, setWordPaperTheme] = usePaperTheme(isDarkUi);

  const hasDocument = Boolean(previewDocument);
  const publishDocumentStats = useCallback(
    (stats: PreviewRenderStats) => {
      if (!showWordPanel) return;
      onLayoutChange();
      publishPreviewStats({
        ...stats,
        hasDocument,
      });
    },
    [hasDocument, onLayoutChange, showWordPanel]
  );

  const previewSourceMarkdown = useMemo(() => {
    let md = previewMarkdown;
    for (const hook of pluginPreviewHooks) {
      if (hook.transformMarkdown) {
        md = hook.transformMarkdown(md);
      }
    }
    if (pluginReferenceProvider) {
      const syntax = pluginReferenceProvider.createSyntax(recognition, md);
      let fence = "";
      md = md
        .split(/\r?\n/)
        .map((line) => {
          const trimmed = line.trimStart();
          const marker = trimmed.match(/^(`{3,}|~{3,})/)?.[1] || "";
          if (fence) {
            if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
              fence = "";
            }
            return line;
          }
          if (marker) {
            fence = marker;
            return line;
          }
          return syntax.normalize(line);
        })
        .join("\n");
    }
    return md;
  }, [previewMarkdown, pluginPreviewHooks, pluginReferenceProvider, recognition]);

  useEffect(() => {
    onLayoutChange();
  }, [previewSourceMarkdown, activeDoc?.id, zoom, previewRules, rightViewportWidth, onLayoutChange]);

  const statusAnnouncement =
    !isConverting && convertStatus === "done" && lastOutputPath
      ? t("mord.toolbar.exportedTo", { path: lastOutputPath })
      : !isConverting && convertStatus === "error" && convertError
        ? t("mord.toolbar.exportFailed", { error: convertError })
        : "";

  return (
    <div className="mord-pane word-preview-pane pagella-preview relative flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
      <div
        className={`pagella-autohide-chrome${toolbarAutoHide.visible ? " is-visible" : ""}`}
        {...toolbarAutoHide.handlers}
      >
        <div className="pagella-autohide-hotspot" aria-hidden="true" />
        <div className="pagella-autohide-bar">
          <div
            ref={toolbarRef}
            role="toolbar"
            aria-label={t("mord.toolbar.aria")}
            {...({ focusgroup: "toolbar wrap" } as Record<string, string>)}
            className="pagella-preview-toolbar shrink-0"
          >
        <div className="word-preview-controls flex min-w-0 items-center gap-2 overflow-x-auto no-scrollbar">
          <div role="group" aria-label={t("mord.toolbar.previewControlsAria")} className="flex items-center gap-1.5 shrink-0">
            <PaperThemeSwitch theme={wordPaperTheme} onChange={setWordPaperTheme} />

            <button
              type="button"
              aria-label={t("mord.toolbar.syncScroll")}
              aria-pressed={syncScroll}
              title={syncScroll ? t("mord.toolbar.syncScrollOn") : t("mord.toolbar.syncScrollOff")}
              onClick={() => setSyncScroll((v) => !v)}
              className={`pagella-toolbar-button min-w-6 min-h-6 w-7 h-6.5 rounded-(--pagella-radius-sm) border flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent) ${
                syncScroll
                  ? "border-(--border-subtle) bg-(--surface-2) text-(--text-primary)"
                  : "border-(--border-subtle) bg-(--surface-0) text-(--text-secondary) hover:text-(--text-primary)"
              }`}
            >
              <Link2 aria-hidden="true" className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              data-mord-format-toggle
              aria-label={t("mord.toolbar.format")}
              aria-expanded={formatExpanded}
              aria-controls={formatPanelId}
              title={
                ribbonLocked
                  ? t("mord.toolbar.formatLocked")
                  : formatExpanded
                    ? t("mord.toolbar.formatCollapse")
                    : t("mord.toolbar.formatExpand")
              }
              onClick={() => {
                if (ribbonLocked) {
                  onRibbonLockedChange(false);
                  setFormatBarOpen(false);
                } else {
                  setFormatBarOpen((v) => !v);
                }
              }}
              className={`pagella-toolbar-button min-w-6 min-h-6 w-7 h-6.5 rounded-(--pagella-radius-sm) border flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent) ${
                formatExpanded
                  ? "border-(--border-subtle) bg-(--surface-2) text-(--text-primary)"
                  : "border-(--border-subtle) bg-(--surface-0) text-(--text-primary) hover:bg-(--pagella-accent-fill)"
              }`}
            >
              <SlidersHorizontal aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            </button>
          </div>

          <span role="separator" aria-orientation="vertical" className="h-4 w-px border-l border-(--border-subtle) shrink-0" />

          {/* Plugin preview-toolbar slot (between preview controls and export actions) */}
          <div className="word-preview-toolbar-slot flex-1 min-w-0 flex items-center gap-1.5 overflow-hidden">
            {pluginPreviewToolbarItems.filter((item) => item.pluginId !== "core.content-stats").map((item) => (
              <PluginDomHost
                key={item.id}
                render={item.render}
                className="shrink-0 min-w-0 max-w-full"
              />
            ))}
          </div>

          <div role="group" aria-label={t("mord.toolbar.zoomExportAria")} className="flex items-center gap-1.5 shrink-0">
            {isConverting && (
              <div className="flex items-center gap-1 text-[11.5px] text-(--text-primary)">
                <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin" />
                <span className="max-w-[110px] truncate hidden lg:inline">{convertMessage}</span>
                <span className="font-mono">{convertProgress}%</span>
              </div>
            )}

            {!isConverting && convertStatus === "done" && lastOutputPath && (
              <div className="flex items-center gap-1">
                <span
                  title={t("mord.toolbar.exportedTitle", { path: lastOutputPath, sec: (lastDurationMs / 1000).toFixed(2) })}
                  className="inline-flex items-center gap-1 text-[11px] text-(--pagella-ok)"
                >
                  <CheckCircle2 aria-hidden="true" className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline font-mono">{(lastDurationMs / 1000).toFixed(1)}s</span>
                </span>
                <button
                  type="button"
                  aria-label={t("mord.toolbar.openOutputAria")}
                  onClick={() => handleOpenSystem(lastOutputPath, false)}
                  title={t("mord.toolbar.openFile")}
                  className="pagella-toolbar-button min-w-6 min-h-6 w-6.5 h-6.5 rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) text-(--text-secondary) hover:bg-(--pagella-accent-fill) flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent)"
                >
                  <ExternalLink aria-hidden="true" className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={t("mord.toolbar.revealOutputAria")}
                  onClick={() => handleOpenSystem(lastOutputPath, true)}
                  title={t("mord.toolbar.locateFile")}
                  className="pagella-toolbar-button min-w-6 min-h-6 w-6.5 h-6.5 rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--surface-0) text-(--text-secondary) hover:text-(--text-primary) flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent)"
                >
                  <FolderOpen aria-hidden="true" className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {!isConverting && convertStatus === "error" && (
              <span
                title={convertError}
                className="inline-flex items-center gap-1 text-[11px] text-rose-600 dark:text-rose-400 max-w-[140px] truncate"
              >
                <AlertCircle aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{convertError}</span>
              </span>
            )}

            {pluginExporters.map((exp) => {
              const disabled = isConverting || !activeDoc;
              return (
                <button
                  key={exp.id}
                  type="button"
                  aria-disabled={disabled}
                  title={t("mord.toolbar.exportExt", { ext: exp.extension })}
                  onClick={() => {
                    if (disabled || !activeDoc) return;
                    void exp.run({
                      markdown: activeDoc.content,
                      docPath: activeDoc.path,
                      docName: activeDoc.name,
                      rules: activeMdPreset,
                    });
                  }}
                  className={`min-h-6 h-6.5 px-2 rounded-(--pagella-radius-sm) text-[12px] font-medium border border-(--border-subtle) bg-(--surface-2) text-(--text-primary) hover:bg-(--pagella-accent-fill) inline-flex items-center gap-1 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent) ${
                    disabled ? "opacity-40 cursor-default" : ""
                  }`}
                >
                  <Download aria-hidden="true" className="w-3 h-3" />
                  <span>{exp.label}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="pagella-preview-metrics min-w-0 flex items-center gap-2">
          <div className="pagella-preview-stats min-w-0 flex items-center">
            {pluginPreviewToolbarItems.filter((item) => item.pluginId === "core.content-stats").map((item) => (
              <PluginDomHost key={item.id} render={item.render} className="min-w-0 max-w-full flex" />
            ))}
          </div>
          <div
            role="group"
            aria-label={t("mord.toolbar.pageZoomAria")}
            className="pagella-zoom-control inline-flex shrink-0 items-center h-6.5 px-0.5 text-[11px]"
          >
            <button
              type="button"
              aria-label={t("mord.ctx.zoomOut")}
              aria-disabled={zoom <= MIN_ZOOM}
              onClick={() => {
                if (zoom > MIN_ZOOM) zoomBy(-0.1);
              }}
              title={t("mord.ctx.zoomOut")}
              className={`pagella-toolbar-button pagella-zoom-icon w-6 h-5.5 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent) ${
                zoom <= MIN_ZOOM ? "opacity-35 cursor-default" : ""
              }`}
            >
              <ZoomOut aria-hidden="true" className="w-3 h-3" />
            </button>
            <button
              ref={zoomLabelRef}
              type="button"
              aria-label={t("mord.toolbar.zoomCurrentAria", { pct: Math.round(zoom * 100) })}
              onClick={() => zoomBy(0)}
              title={t("mord.toolbar.zoomResetShort")}
              className="pagella-toolbar-button pagella-zoom-value px-1.5 h-5.5 rounded-(--pagella-radius-sm) font-mono font-medium text-(--text-primary) hover:bg-(--pagella-accent-fill) cursor-pointer min-w-[42px] text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent)"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              aria-label={t("mord.ctx.zoomIn")}
              aria-disabled={zoom >= MAX_ZOOM}
              onClick={() => {
                if (zoom < MAX_ZOOM) zoomBy(0.1);
              }}
              title={t("mord.ctx.zoomIn")}
              className={`pagella-toolbar-button pagella-zoom-icon w-6 h-5.5 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent) ${
                zoom >= MAX_ZOOM ? "opacity-35 cursor-default" : ""
              }`}
            >
              <ZoomIn aria-hidden="true" className="w-3 h-3" />
            </button>
            <div className="pagella-zoom-divider w-px h-3.5 bg-(--surface-2) mx-0.5" />
            <button
              type="button"
              aria-label={t("mord.toolbar.autoFitWidth")}
              aria-pressed={autoFitZoom}
              onClick={() => handleFitWidth()}
              title={autoFitZoom ? t("mord.toolbar.autoFitOn") : t("mord.ctx.fitWidth")}
              className={`pagella-toolbar-button pagella-zoom-icon w-6 h-5.5 rounded-(--pagella-radius-sm) flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent) ${
                autoFitZoom
                  ? "bg-(--surface-2) text-(--text-primary)"
                  : "text-(--text-secondary) hover:text-(--text-primary) hover:bg-(--pagella-accent-fill)"
              }`}
            >
              <Maximize2 aria-hidden="true" className="w-3 h-3" />
            </button>
          </div>
        </div>
        <div role="group" aria-label={t("mord.contrib.exportCategory")} className="word-preview-export-actions flex shrink-0 items-center gap-1.5">
          {pluginPreviewActions.map(({ id, label, title, Icon, run }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                if (!isConverting) run();
              }}
              aria-disabled={isConverting}
              title={title}
              aria-label={label}
              className={`word-preview-secondary-export min-h-6 h-6.5 ${Icon ? "w-7" : "px-2"} text-[12px] font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer aria-disabled:opacity-40 aria-disabled:cursor-default`}
            >
              {Icon ? <Icon aria-hidden="true" className="w-3.5 h-3.5 shrink-0" /> : <span>{label}</span>}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              if (!isConverting && activeDoc) void onRunConvert();
            }}
            aria-disabled={isConverting || !activeDoc}
            title={t("mord.toolbar.exportWord")}
            aria-label={t("mord.toolbar.exportWord")}
            className="pagella-primary min-h-6 w-7 h-6.5 text-[12px] font-semibold inline-flex items-center justify-center cursor-pointer aria-disabled:opacity-40 aria-disabled:cursor-default"
          >
            {isConverting ? (
              <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download aria-hidden="true" className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      <p role="status" className="sr-only">
        {statusAnnouncement}
      </p>

      {showWordPanel && (
        <MordFormatBar
          panelId={formatPanelId}
          open={formatBarOpen}
          locked={ribbonLocked}
          onRequestClose={() => setFormatBarOpen(false)}
          onLockedChange={(nextLocked) => {
            onRibbonLockedChange(nextLocked);
            setFormatBarOpen(true);
          }}
          activeMdPreset={activeMdPreset}
          availableFonts={availableFonts}
          availableMathFonts={availableMathFonts}
          groupWidths={ribbonGroupWidths}
          onUpdateMdPreset={onUpdateRules}
          onResizeRibbonGroup={onResizeRibbonGroup}
        />
      )}
        </div>
      </div>

      <div
        ref={rightScrollRef}
        tabIndex={0}
        onKeyDown={onPreviewKeyDown}
        onContextMenu={onContextMenu}
        onScroll={handleRightPaneScroll}
        onMouseUp={(e) => {
          if (e.button === 0) e.currentTarget.ownerDocument.defaultView?.setTimeout(handlePreviewSelectionSync, 0);
        }}
        onDoubleClick={(e) => e.currentTarget.ownerDocument.defaultView?.setTimeout(handlePreviewSelectionSync, 0)}
        className="flex-1 min-h-0 overflow-auto [overflow-anchor:none] px-5 pt-2 pb-5"
      >
        <ErrorBoundary fallbackTitle={t("mord.preview.errorBoundary")}>
          <WordLivePreview
            key={previewDocument?.id}
            rules={previewRules}
            sourceMarkdown={previewDocument ? previewSourceMarkdown : undefined}
            docPath={previewDocument?.path || ""}
            workspaceFolders={workspaceFolders}
            visible={showWordPanel}
            ownerDocument={context.ownerDocument}
            fileName={previewDocument?.stem || t("mord.preview.sampleFileName")}
            referenceProvider={pluginReferenceProvider}
            zoom={zoom}
            paperTheme={wordPaperTheme}
            viewportWidth={rightViewportWidth}
            activeSourceLine={activeDoc && hasCurrentPreview && highlightPreviewActiveLine ? previewLine : null}
            onStatsChange={publishDocumentStats}
          />
        </ErrorBoundary>
      </div>
    </div>
  );
}
