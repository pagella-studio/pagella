import { Fragment, useDeferredValue, useId, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { redo, undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Bold, Heading1, Heading2, Sigma, Table2, ImagePlus, Check, CodeXml, ExternalLink, FolderOpen, Download, SlidersHorizontal, FileUp, Loader2, Redo2, RotateCcw, Rows2, Save, Undo2 } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useWorkspaceDocuments } from "../../documents/workspaceDocuments";
import type { EditorTab } from "../../types";
import { extractMarkdownHeadings, getCurrentHeading } from "../../utils/markdownHeadings";
import type { EditorSection, WorkspaceTabContext, WorkspaceTabViews } from "../../plugins/workspaceTabs";
import { buildMarkdownExtensions, markdownContextMenu } from "./editorBindings";
import { useEditorFontSize } from "./editorFontSize";
import { MarkdownDocumentEditor } from "./MarkdownDocumentEditor";
import { WorkspaceSplit } from "../../components/WorkspaceSplit";
import { useI18n } from "../../i18n";
import { usePreviewServices } from "../../plugins/previewContext";
import { MordFormatBar } from "../word/MordFormatBar";
import { PaperThemeSwitch, usePaperTheme } from "../../components/PaperThemeSwitch";
import { PluginDomHost } from "../../components/PluginDomHost";
import { paperMetrics } from "../word/paperMetrics";
import { documentBlocks } from "../word/documentBlocks";
import { countPreviewBlocks, publishPreviewStats } from "../../utils/previewStats";
import { liveEditing } from "./liveEditing";
import { EDITOR_COMMAND_NAMESPACE } from "./markdownEditorCommands";

const formattingCommands = [
  ["heading-1", Heading1], ["heading-2", Heading2], ["bold", Bold],
  ["table", Table2], ["image", ImagePlus], ["inline-math", Sigma],
] as const;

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
  const panelContext = surface?.panelContext;
  const {
    configured: configuredEditorDefault, size: editorFontSize,
    adjust: adjustEditorFontSize, reset: resetEditorFontSize,
  } = useEditorFontSize(editorViewRef, settings.defaultEditorFontSize);
  const { rules, isDarkUi, workspaceFolders, toolbarItems, exporters, referenceProvider, hooks, runWordExport, actions,
    conversion, ribbonLocked, onRibbonLockedChange, availableFonts, availableMathFonts,
    ribbonGroupWidths, onUpdateRules, onResizeRibbonGroup } = usePreviewServices();
  const [paper, setPaper] = usePaperTheme(isDarkUi);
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
  const formatId = useId();
  const formatExpanded = formatOpen || ribbonLocked;
  const paperHost = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState(Infinity);
  useEffect(() => {
    const host = paperHost.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setAvailableWidth(entry.contentRect.width);
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [activeDoc?.id, loadingSource]);
  const fit = Math.min(1, Math.max(0.5, (availableWidth - 48) / paperMetrics(rules.page).pageWidthPx));
  const zoom = fit * editorFontSize / configuredEditorDefault;
  const cmPluginExtensions = useMemo(() => {
    const extensions = [...buildMarkdownExtensions(editor.commands, editor.extensions)];
    if (!source) extensions.push(liveEditing({ ...rules, recognition: settings.recognition }, paper === "dark", zoom,
      activeDoc?.path ?? "", workspaceFolders, activeDoc?.stem ?? "", settings.highlightPreviewActiveLine !== false, referenceProvider));
    return extensions;
  }, [editor.commands, editor.extensions, source, rules, paper, settings.highlightPreviewActiveLine, activeDoc?.stem, zoom,
    settings.recognition, referenceProvider, activeDoc?.path, workspaceFolders]);
  const deferredHeadingContent = useDeferredValue(activeDoc?.content ?? "");
  const headings = useMemo(
    () => focused ? extractMarkdownHeadings(deferredHeadingContent) : [],
    [deferredHeadingContent, focused],
  );
  const currentHeading = getCurrentHeading(headings, activeSourceLine);
  const viewportRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pane = viewportRef.current;
    if (!focused || !pane) return;
    let stats: ReturnType<typeof countPreviewBlocks> | undefined;
    const publish = () => {
      if (!stats) return;
      const pages = Number(editorViewRef.current?.dom.dataset.pages ?? 0);
      publishPreviewStats({ ...stats, pages, hasDocument: !!activeDoc });
    };
    const timer = setTimeout(() => {
      let markdown = deferredHeadingContent;
      for (const hook of hooks) {
        if (hook.transformMarkdown) markdown = hook.transformMarkdown(markdown);
      }
      stats = countPreviewBlocks(documentBlocks(markdown, { ...rules, recognition: settings.recognition }, referenceProvider));
      publish();
    }, 120);
    pane.addEventListener("pagella-pages", publish);
    return () => {
      clearTimeout(timer);
      pane.removeEventListener("pagella-pages", publish);
    };
  }, [focused, surface?.section, editorViewRef, activeDoc?.id, deferredHeadingContent, hooks, rules, referenceProvider, settings.recognition, source]);

  const [savedNotice, setSavedNotice] = useState(0);
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
  const showsSavedNotice = !sourceDirty && savedNotice > 0;
  const toolClass = "pagella-toolbar-button inline-flex items-center justify-center gap-1 h-6.5 min-w-7 px-1.5 rounded-(--pagella-radius-sm) text-[12px] text-(--text-secondary) cursor-pointer disabled:opacity-40";
  const { isConverting, convertStatus, convertError, lastOutputPath, convertProgress } = conversion;

  useEffect(() => {
    if (!savedNotice) return;
    const timer = setTimeout(() => setSavedNotice(0), 1600);
    return () => clearTimeout(timer);
  }, [savedNotice]);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element || !focused) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      adjustEditorFontSize(event.deltaY < 0 ? 1 : -1);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [adjustEditorFontSize, focused]);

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

  function openEditorContextMenu(event: MouseEvent<HTMLDivElement>) {
    if (!activeDoc) return;
    const target = (event.target as HTMLElement).closest?.<HTMLElement>(".cm-editor");
    const clickedEditor = target ? EditorView.findFromDOM(target) : null;
    const view = clickedEditor ?? (focused ? editorViewRef.current : null);
    if (!view) return;
    views.openContextMenu(event, markdownContextMenu(view, activeDoc, editor.commands, editor.menuItems));
  }

  function renderEditorView(section: EditorSection) {
    if (!activeDoc || !surface) return null;
    const current = focused && section === surface.section;
    const activateView = () => surface.activate(section);
    return (
      <div
        role={hasSplit ? "group" : undefined}
        aria-label={hasSplit ? (section === "bottom" ? t("editor.splitBottomAria") : t("editor.splitTopAria")) : undefined}
        className="flex flex-1 min-h-0 min-w-0"
        onFocusCapture={activateView}
        onPointerDownCapture={activateView}
        onWheelCapture={activateView}
      >
        <MarkdownDocumentEditor
          tab={activeDoc}
          onSaved={handleSourceSaved}
          editorViewRef={current ? editorViewRef : undefined}
          onEditorViewChange={focused ? surface.viewChanged[section] : undefined}
          documentRoot={documentRoot}
          extraExtensions={cmPluginExtensions}
          fontSize={editorFontSize}
          sourceMode={source}
          showLineNumbers={source && settings.showLineNumbers !== false}
          centerCaretOnInput={settings.centerCaretOnInput !== false}
          caretAnchorPercent={settings.caretAnchorPercent}
          onCursorLineChange={current ? editor.reportSourceLine : undefined}
          onHistoryChange={current ? setHistoryState : undefined}
          completionSources={editor.completionSources}
          docPath={activeDoc.path}
        />
      </div>
    );
  }

  return (
    <div className="relative flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden" onPointerDownCapture={activate} onFocusCapture={activate}>
      <div className="pagella-editor-toolbar shrink-0 h-9 flex items-center justify-between gap-2 overflow-hidden">
        <div className="flex items-center gap-2 flex-1 min-w-[66px]">
          {activeDoc && (
            <button className={toolClass + " shrink-0"} type="button" data-source-toggle
              aria-pressed={source} title={t(source ? "editor.liveMode" : "editor.sourceMode")}
              aria-label={t(source ? "editor.liveMode" : "editor.sourceMode")}
              onMouseDown={event => event.preventDefault()} onClick={() => setSource(value => !value)}>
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
              className="pagella-current-heading pagella-toolbar-button flex min-w-0 items-center gap-0.5 rounded-(--pagella-radius-sm) px-1.5 h-6 text-[11.5px] text-(--text-secondary) cursor-pointer hover:bg-(--pagella-accent-fill) hover:text-(--text-primary)"
            >
              <span className="truncate">{currentHeading.text}</span>
            </button>
          )}
        </div>

        {activeDoc && surface && focused && (
          <div className="pagella-editor-actions mord-scroll-fade flex items-center gap-1.5 min-w-0 max-w-full overflow-x-auto no-scrollbar">
            <div className="pagella-tool-group pagella-history-controls inline-flex items-center p-0.5 text-[11px]">
              <button
                type="button"
                onClick={handleUndo}
                disabled={!historyState.canUndo}
                title={t("editor.undoShortcut")}
                aria-label={t("editor.undoShortcut")}
                className="pagella-toolbar-button w-5.5 h-5.5 rounded-(--pagella-radius-sm) text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) disabled:opacity-30 flex items-center justify-center cursor-pointer disabled:cursor-default"
              >
                <Undo2 aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={!historyState.canRedo}
                title={t("editor.redoShortcut")}
                aria-label={t("editor.redoShortcut")}
                className="pagella-toolbar-button w-5.5 h-5.5 rounded-(--pagella-radius-sm) text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) disabled:opacity-30 flex items-center justify-center cursor-pointer disabled:cursor-default"
              >
                <Redo2 aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="pagella-tool-group pagella-format-controls inline-flex items-center p-0.5">
              {formattingCommands.map(([id, Icon]) => {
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
                    <Icon size={15} aria-hidden="true" />
                  </button>
                );
              })}
            </div>

            <div className="pagella-tool-group pagella-zoom-controls inline-flex items-center p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => adjustEditorFontSize(-1)}
                title={t(source ? "editor.decreaseFont" : "mord.ctx.zoomOut")}
                className="pagella-toolbar-button px-1.5 h-5.5 rounded-(--pagella-radius-sm) text-(--text-secondary) hover:bg-(--pagella-accent-fill) font-semibold cursor-pointer"
              >
                A-
              </button>
              <button
                type="button"
                onClick={resetEditorFontSize}
                title={source ? t("editor.resetFont", { size: configuredEditorDefault }) : t("editor.fitPage")}
                className="pagella-toolbar-button px-1 h-5.5 rounded-(--pagella-radius-sm) font-mono text-[11px] text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) min-w-[26px] text-center cursor-pointer"
              >
                {source ? editorFontSize : Math.round(100 * zoom) + "%"}
              </button>
              <button
                type="button"
                onClick={() => adjustEditorFontSize(1)}
                title={t(source ? "editor.increaseFont" : "mord.ctx.zoomIn")}
                className="pagella-toolbar-button px-1.5 h-5.5 rounded-(--pagella-radius-sm) text-(--text-secondary) hover:bg-(--pagella-accent-fill) font-semibold cursor-pointer"
              >
                A+
              </button>
              <button
                type="button"
                onClick={resetEditorFontSize}
                disabled={editorFontSize === configuredEditorDefault}
                title={source ? t("editor.resetFont", { size: configuredEditorDefault }) : t("editor.fitPage")}
                className="pagella-toolbar-button w-5.5 h-5.5 rounded-(--pagella-radius-sm) text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) disabled:opacity-30 flex items-center justify-center cursor-pointer disabled:cursor-default"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            </div>

            {tools.map((tool) => (
              <Fragment key={tool.id}>{tool.renderButton(surface.toolContext(tool))}</Fragment>
            ))}

            <button
              type="button"
              data-editor-split-toggle
              title={surface.split ? t("editor.closeSplit") : t("editor.openSplit")}
              aria-label={t("editor.openSplit")}
              aria-pressed={surface.split}
              onClick={surface.toggleSplit}
              className="pagella-toolbar-button w-7 h-6.5 rounded-(--pagella-radius-sm) flex items-center justify-center cursor-pointer transition-colors text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent)"
            >
              <Rows2 aria-hidden="true" className="w-3.5 h-3.5" />
            </button>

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
            <button type="button" className={toolClass} aria-controls={formatId} aria-expanded={formatExpanded}
              title={t("mord.toolbar.format")} aria-label={t("mord.toolbar.format")} data-format-toggle
              onClick={() => {
                if (ribbonLocked) onRibbonLockedChange(false);
                setFormatOpen(!formatExpanded);
              }}>
              <SlidersHorizontal size={14} aria-hidden="true" />
              <span>{t("mord.toolbar.format")}</span>
            </button>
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
            <button type="button" aria-label={t("mord.toolbar.exportWord")} data-word-export className="pagella-primary h-6.5 px-2 inline-flex items-center gap-1 text-[12px] cursor-pointer disabled:opacity-40"
              title={t("mord.toolbar.exportWord")} disabled={isConverting || loadingSource} onClick={() => void runWordExport()}>
              <Download size={14} aria-hidden="true" />
              <span>{isConverting ? convertProgress + "%" : t("mord.toolbar.exportWord")}</span>
            </button>
          </div>
        )}
      </div>
      {focused && activeDoc && (
        <MordFormatBar panelId={formatId} open={formatOpen} locked={ribbonLocked}
          onRequestClose={() => setFormatOpen(false)}
          onLockedChange={(locked) => { onRibbonLockedChange(locked); setFormatOpen(true); }}
          activeMdPreset={rules} availableFonts={availableFonts} availableMathFonts={availableMathFonts}
          groupWidths={ribbonGroupWidths} onUpdateMdPreset={onUpdateRules} onResizeRibbonGroup={onResizeRibbonGroup} />
      )}
      {focused && !isConverting && convertStatus !== "idle" && (
        <div role="status" className="flex items-center px-3 py-1 text-[12px] text-(--text-secondary)">
          <span className="truncate">{convertStatus === "error" ? t("mord.toolbar.exportFailed", { error: convertError }) :
            t("mord.toolbar.exportedTo", { path: lastOutputPath })}</span>
          {convertStatus === "done" && lastOutputPath && [false, true].map(revealInFolder => (
            <button type="button" key={String(revealInFolder)} className={toolClass}
              title={t(revealInFolder ? "mord.toolbar.locateFile" : "mord.toolbar.openFile")}
              aria-label={t(revealInFolder ? "mord.toolbar.revealOutputAria" : "mord.toolbar.openOutputAria")}
              onClick={() => void invoke("open_path_in_system", { path: lastOutputPath, revealInFolder }).catch(console.error)}>
              {revealInFolder ? <FolderOpen size={14} /> : <ExternalLink size={14} />}
            </button>
          ))}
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
            <div ref={paperHost} className="relative flex-1 min-w-0 h-full overflow-hidden flex flex-col">
              <WorkspaceSplit first={renderEditorView("top")} second={hasSplit && renderEditorView("bottom")} />
              <AnimatePresence>
                {surface && focused && tools.map((tool) => (tool.keepMounted || tool.id === surface.openToolId) && (
                  <Fragment key={tool.id}>{tool.renderOverlay(surface.toolContext(tool))}</Fragment>
                ))}
              </AnimatePresence>
            </div>
          </div>
        )}
      </div>
      {focused && activeDoc && !source && (
        <div className="shrink-0 flex items-center justify-between px-2 gap-2 py-1 border-t border-(--border-subtle)">
          <div className="pagella-preview-stats min-w-0 flex items-center gap-2 overflow-x-auto no-scrollbar">
            {toolbarItems.map(item => (
              <PluginDomHost key={item.id} render={item.render} className="min-w-0 max-w-full flex" />
            ))}
          </div>
          <PaperThemeSwitch theme={paper} onChange={setPaper} />
        </div>
      )}
    </div>
  );
}
