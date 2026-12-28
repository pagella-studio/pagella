import { openSearchPanel, search, searchKeymap, searchPanelOpen, SearchQuery } from "@codemirror/search";
import { EditorView, keymap } from "@codemirror/view";
import { AnimatePresence } from "motion/react";
import { Search } from "lucide-react";
import { useWorkspaceDocuments } from "../../documents/workspaceDocuments";
import { t, useI18n } from "../../i18n";
import type { WorkspaceSearchResult } from "../../utils/workspaceSearch";
import type { CorePluginApi } from "../pluginManager";
import type { EditorToolContext } from "../workspaceTabs";
import { EditorSearchBar } from "./EditorSearchBar";
import { findHighlights } from "./searchHighlights";

export const EDITOR_SEARCH_PLUGIN_ID = "core.editor-search";
const FIND_TOOL_ID = "find";

function locateMatch(view: EditorView, result: WorkspaceSearchResult) {
  const line = view.state.doc.line(Math.min(result.lineNumber, view.state.doc.lines));
  const anchor = line.from + Math.min(result.column, line.length);
  const query = new SearchQuery({
    search: result.query,
    caseSensitive: result.caseSensitive,
    literal: true,
  });
  let previous: { from: number; to: number } | undefined;
  const cursor = query.getCursor(view.state);
  for (let next = cursor.next(); !next.done; next = cursor.next()) {
    const match = next.value;
    if (match.from >= anchor) return { anchor: match.from, head: match.to };
    previous = match;
  }
  return previous ? { anchor: previous.from, head: previous.to } : { anchor };
}

function SearchButton({ expanded, toggle, shortcut }: EditorToolContext) {
  const { t: tr } = useI18n();
  const label = expanded ? tr("editor.search.close") : tr("editor.search.open");
  const hint = expanded ? "Esc" : shortcut;
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      aria-expanded={expanded}
      aria-controls={expanded ? "editor-search-panel" : undefined}
      title={hint ? `${label} (${hint})` : label}
      className={`w-7 h-6.5 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
        expanded
          ? "border-zinc-400 dark:border-[#52545a] bg-zinc-200/80 dark:bg-[#2d2d2e] text-zinc-900 dark:text-[#f9fafb]"
          : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
      }`}
    >
      <Search className="w-3.5 h-3.5" />
    </button>
  );
}

function SearchOverlay({ context, readFile }: {
  context: EditorToolContext;
  readFile: (path: string) => Promise<string>;
}) {
  const { tabs } = useWorkspaceDocuments();
  return (
    <AnimatePresence>
      {context.expanded && (
        <EditorSearchBar
          key="editor-search-bar"
          viewRef={context.viewRef}
          viewKey={context.viewKey}
          ownerDocument={context.ownerDocument}
          shortcut={context.shortcut}
          sourceMarkdown={context.document.content}
          tabs={tabs}
          workspaceTrees={context.workspaceTrees}
          readFile={readFile}
          onOpenWorkspaceResult={(result) => context.openLocation(result.path, (view) => locateMatch(view, result))}
          onClose={context.close}
        />
      )}
    </AnimatePresence>
  );
}

export function activateEditorSearch(api: CorePluginApi) {
  api.registerEditorTool({
    id: FIND_TOOL_ID,
    keepMounted: true,
    renderButton: (context) => <SearchButton {...context} />,
    renderOverlay: (context) => <SearchOverlay context={context} readFile={api.workspace.readFile} />,
  });
  api.registerEditorExtension([
    search({ top: true }),
    findHighlights,
    keymap.of(searchKeymap
      .filter(({ key }) => key === "F3" || key === "Mod-g" || key === "Escape")
      .map(({ run, shift, ...binding }) => ({
        ...binding,
        preventDefault: false,
        run: (view) => searchPanelOpen(view.state) && Boolean(run?.(view)),
        shift: shift && ((view) => searchPanelOpen(view.state) && shift(view)),
      }))),
  ]);
  api.registerCommand({
    id: FIND_TOOL_ID,
    get label() { return t("editor.search.open"); },
    get category() { return t("editor.category"); },
    shortcut: "Ctrl+F",
    run: () => api.requestEditorTool(FIND_TOOL_ID),
  });
  api.registerCommand({
    id: "replace",
    get label() { return t("editor.search.replaceCmd"); },
    get category() { return t("editor.category"); },
    shortcut: "Ctrl+H",
    run: (view = api.editor.getView() ?? undefined) => {
      if (!view) return;
      openSearchPanel(view);
      api.requestEditorTool(FIND_TOOL_ID, false);
    },
  });
}
