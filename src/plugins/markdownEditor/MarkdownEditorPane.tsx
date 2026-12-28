import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { redo, undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Check, ChevronRight, FileUp, Loader2, Redo2, RotateCcw, Rows2, Save, Undo2 } from "lucide-react";
import { useWorkspaceDocuments } from "../../documents/workspaceDocuments";
import type { EditorTab, WorkspaceNode } from "../../types";
import { extractMarkdownHeadings, getCurrentHeading } from "../../utils/markdownHeadings";
import type { EditorSection, WorkspaceTabContext, WorkspaceTabViews } from "../workspaceTabs";
import { buildMarkdownExtensions, markdownContextMenu } from "./editorBindings";
import { useEditorFontSize } from "./editorFontSize";
import { MarkdownDocumentEditor } from "./MarkdownDocumentEditor";
import { WorkspaceSplit } from "../../components/WorkspaceSplit";
import { useI18n } from "../../i18n";

function getEditorPathParts(tab: EditorTab, roots: WorkspaceNode[]) {
  const path = tab.path.replaceAll("\\", "/");
  const root = roots
    .map(({ path }) => path.replaceAll("\\", "/").replace(/\/+$/, ""))
    .filter((root) => path.toLowerCase().startsWith(root.toLowerCase() + "/"))
    .sort((a, b) => b.length - a.length)[0];
  const parts = (root ? path.slice(root.lastIndexOf("/") + 1) : path).split("/").filter(Boolean);
  return parts.length > 4 ? ["…", ...parts.slice(-4)] : parts;
}

export function MarkdownEditorPane({ context, views }: {
  context: WorkspaceTabContext;
  views: WorkspaceTabViews;
}) {
  const { t } = useI18n();
  const { document: activeDoc, ownerDocument: documentRoot, detached } = context;
  const { editor, editorViewRef, activeSourceLine, navigateToEditorLine } = views;
  const { settings, workspaceTrees, panels, tools } = editor;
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
  const cmPluginExtensions = useMemo(() => buildMarkdownExtensions(editor.commands, editor.extensions), [editor.commands, editor.extensions]);
  const pathParts = activeDoc && detached && !activeDoc.isVirtual ? getEditorPathParts(activeDoc, workspaceTrees) : [];
  const deferredHeadingContent = useDeferredValue(activeDoc?.content ?? "");
  const headings = useMemo(
    () => focused && detached ? extractMarkdownHeadings(deferredHeadingContent) : [],
    [deferredHeadingContent, detached, focused],
  );
  const currentHeading = getCurrentHeading(headings, activeSourceLine);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [savedNotice, setSavedNotice] = useState(0);
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
  const showsSavedNotice = !sourceDirty && savedNotice > 0;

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
          showLineNumbers={settings.showLineNumbers !== false}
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
    <div className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden" onPointerDownCapture={activate} onFocusCapture={activate}>
      <div className="pagella-editor-toolbar shrink-0 h-9 px-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {panelContext && panels.map((panel) => (
            <Fragment key={panel.id}>{panel.renderToggle(panelContext)}</Fragment>
          ))}

          {activeDoc && detached && (
            <div aria-label={t("editor.filePathAria")} className="flex min-w-0 items-center gap-1 text-[11.5px] text-zinc-600 dark:text-zinc-400">
              {activeDoc.isVirtual ? (
                <span className="truncate text-zinc-500 dark:text-zinc-400">{t("editor.unsavedOnDisk")}</span>
              ) : (
                <ol title={activeDoc.path} className="flex min-w-0 items-center gap-0.5 overflow-hidden">
                  {pathParts.map((part, index) => (
                    <li key={index} className="flex min-w-0 items-center gap-0.5">
                      {index > 0 && <ChevronRight aria-hidden="true" className="size-3 shrink-0 text-zinc-400 dark:text-zinc-500" />}
                      <span className="truncate" aria-current={index === pathParts.length - 1 ? "page" : undefined}>{part}</span>
                    </li>
                  ))}
                </ol>
              )}
              {currentHeading && (
                <button
                  type="button"
                  title={currentHeading.text}
                  onClick={() => navigateToEditorLine(currentHeading.lineNumber)}
                  className="pagella-toolbar-button flex min-w-0 items-center gap-0.5 rounded pr-1 cursor-pointer hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
                >
                  <ChevronRight aria-hidden="true" className="size-3 shrink-0 text-zinc-400 dark:text-zinc-500" />
                  <span className="truncate">{currentHeading.text}</span>
                </button>
              )}
            </div>
          )}
          {activeDoc && !detached && (
            <span
              title={activeDoc.path || activeDoc.name}
              className="text-[11.5px] text-zinc-400 dark:text-zinc-500 truncate"
            >
              {activeDoc.isVirtual ? t("editor.unsavedOnDisk") : activeDoc.path}
            </span>
          )}
        </div>

        {activeDoc && surface && focused && (
          <div className="flex items-center gap-1.5 shrink-0">
            <div
              className="pagella-tool-group inline-flex items-center p-0.5 text-[11px]"
            >
              <button
                type="button"
                onClick={handleUndo}
                disabled={!historyState.canUndo}
                title={t("editor.undoShortcut")}
                aria-label={t("editor.undoShortcut")}
                className="pagella-toolbar-button w-5.5 h-5.5 rounded text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-800 dark:hover:text-zinc-200 disabled:opacity-30 flex items-center justify-center cursor-pointer disabled:cursor-default"
              >
                <Undo2 aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={!historyState.canRedo}
                title={t("editor.redoShortcut")}
                aria-label={t("editor.redoShortcut")}
                className="pagella-toolbar-button w-5.5 h-5.5 rounded text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-800 dark:hover:text-zinc-200 disabled:opacity-30 flex items-center justify-center cursor-pointer disabled:cursor-default"
              >
                <Redo2 aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
            </div>

            <div
              className="pagella-tool-group inline-flex items-center p-0.5 text-[11px]"
            >
              <button
                type="button"
                onClick={() => adjustEditorFontSize(-1)}
                title={t("editor.decreaseFont")}
                className="pagella-toolbar-button px-1.5 h-5.5 rounded text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 font-semibold cursor-pointer"
              >
                A-
              </button>
              <button
                type="button"
                onClick={resetEditorFontSize}
                title={t("editor.resetFont", { size: configuredEditorDefault })}
                className="pagella-toolbar-button px-1 h-5.5 rounded font-mono text-[11px] text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-800 dark:hover:text-zinc-200 min-w-[26px] text-center cursor-pointer"
              >
                {editorFontSize}
              </button>
              <button
                type="button"
                onClick={() => adjustEditorFontSize(1)}
                title={t("editor.increaseFont")}
                className="pagella-toolbar-button px-1.5 h-5.5 rounded text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 font-semibold cursor-pointer"
              >
                A+
              </button>
              <button
                type="button"
                onClick={resetEditorFontSize}
                disabled={editorFontSize === configuredEditorDefault}
                title={t("editor.resetFont", { size: configuredEditorDefault })}
                className="pagella-toolbar-button w-5.5 h-5.5 rounded text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-800 dark:hover:text-zinc-200 disabled:opacity-30 flex items-center justify-center cursor-pointer disabled:cursor-default"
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
              className={`pagella-toolbar-button w-7 h-6.5 rounded-md border flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 ${
                surface.split
                  ? "border-zinc-400 dark:border-[#52545a] bg-zinc-200/80 dark:bg-[#2d2d2e] text-zinc-900 dark:text-[#f9fafb]"
                  : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              }`}
            >
              <Rows2 aria-hidden="true" className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => void handleSaveSource(activeDoc)}
              disabled={!sourceDirty && !activeDoc.isVirtual}
              title={showsSavedNotice ? t("editor.saved") : t("editor.saveShortcut")}
              className="pagella-toolbar-button w-7 h-6.5 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 flex items-center justify-center cursor-pointer"
            >
              {showsSavedNotice ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        )}
      </div>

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
              className="w-full max-w-sm h-52 rounded-2xl border border-dashed border-zinc-300 dark:border-[#353638] bg-zinc-50/60 dark:bg-[#1b1b1c]/60 hover:border-zinc-500 dark:hover:border-[#52545a] hover:bg-zinc-100/70 dark:hover:bg-[#222224] flex items-center justify-center transition-all cursor-pointer group"
            >
              <div className="w-14 h-14 rounded-2xl bg-white dark:bg-[#2c2c2e] border border-zinc-200 dark:border-[#3a3b3f] group-hover:border-zinc-400 dark:group-hover:border-[#52545a] flex items-center justify-center shadow-xs transition-colors">
                <FileUp className="w-6 h-6 text-zinc-700 dark:text-[#f9fafb]" />
              </div>
            </button>
          </div>
        ) : loadingSource ? (
          <div className="flex-1 flex items-center justify-center text-zinc-400 gap-2 text-[12.5px]">
            <Loader2 className="w-4 h-4 animate-spin" />
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {panelContext && panels.map((panel) => (
              <Fragment key={panel.id}>{panel.renderPanel(panelContext)}</Fragment>
            ))}
            <div className="relative flex-1 min-w-0 h-full overflow-hidden flex flex-col">
              <WorkspaceSplit first={renderEditorView("top")} second={hasSplit && renderEditorView("bottom")} />
              {surface && focused && tools.map((tool) => (tool.keepMounted || tool.id === surface.openToolId) && (
                <Fragment key={tool.id}>{tool.renderOverlay(surface.toolContext(tool))}</Fragment>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
