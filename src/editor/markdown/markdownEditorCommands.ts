import type { CompletionSource } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { editorDocumentPath } from "../../documents/editorDocumentPath";
import { getLocale, t, type MessageKey } from "../../i18n";
import { getMathCompletions, isPositionInMath } from "../../utils/mathCompletions";
import type { CorePluginApi, PluginHostBridge } from "../../plugins/pluginManager";
import {
  insertCaption,
  insertImage,
  insertMarkdownTable,
  toggleBlockMath,
  toggleHeadingLevel,
  toggleInlineWrap,
} from "../../plugins/shortcuts";
import { insertMarkdownComment } from "./commentEditing";

export const EDITOR_COMMAND_NAMESPACE = "core.markdown-editor";
export const HEADING_LEVELS = [1, 2, 3, 4] as const;
const HEADING_KEYS: readonly MessageKey[] = [
  "editor.cmd.heading1",
  "editor.cmd.heading2",
  "editor.cmd.heading3",
  "editor.cmd.heading4",
];

export const LEGACY_EDITOR_COMMAND_IDS = new Map<string, string>([
  ["core.md-shortcuts:bold", `${EDITOR_COMMAND_NAMESPACE}:bold`],
  ["core.text-format:bold", `${EDITOR_COMMAND_NAMESPACE}:bold`],
  ["core.md-shortcuts:comment", `${EDITOR_COMMAND_NAMESPACE}:comment`],
  ["core.text-format:comment", `${EDITOR_COMMAND_NAMESPACE}:comment`],
  ...HEADING_LEVELS.flatMap((level): [string, string][] => {
    const target = `${EDITOR_COMMAND_NAMESPACE}:heading-${level}`;
    return [
      [`core.outline:heading-${level}`, target],
      [`core.md-shortcuts:heading-${level}`, target],
      [`core.ribbon-heading:heading-${level}`, target],
    ];
  }),
  ["core.md-shortcuts:table", `${EDITOR_COMMAND_NAMESPACE}:table`],
  ["core.ribbon-table:table", `${EDITOR_COMMAND_NAMESPACE}:table`],
  ["core.ribbon-table:figure-caption", `${EDITOR_COMMAND_NAMESPACE}:figure-caption`],
  ["core.ribbon-table:table-caption", `${EDITOR_COMMAND_NAMESPACE}:table-caption`],
  ["core.md-shortcuts:image", `${EDITOR_COMMAND_NAMESPACE}:image`],
  ["core.ribbon-image:image", `${EDITOR_COMMAND_NAMESPACE}:image`],
  ["core.md-shortcuts:inline-math", `${EDITOR_COMMAND_NAMESPACE}:inline-math`],
  ["core.ribbon-math:inline-math", `${EDITOR_COMMAND_NAMESPACE}:inline-math`],
  ["core.md-shortcuts:block-math", `${EDITOR_COMMAND_NAMESPACE}:block-math`],
  ["core.ribbon-math:block-math", `${EDITOR_COMMAND_NAMESPACE}:block-math`],
  ["core.md-shortcuts:cross-ref", "core.cross-reference:insert"],
]);

export const completeMath: CompletionSource = (context) => {
  const typed = context.matchBefore(/\\[A-Za-z]*$/);
  if (!typed && !context.explicit) return null;
  if (!isPositionInMath(context.state, context.pos)) return null;
  return {
    from: typed ? typed.from : context.pos,
    options: getMathCompletions(getLocale()),
    validFor: /^\\[A-Za-z]*$/,
  };
};

type EditorCommands = Pick<PluginHostBridge, "getEditorView" | "getActiveDoc">
  & Pick<CorePluginApi, "registerCommand" | "getRecognition">;

export function registerMarkdownEditorCommands(api: EditorCommands) {
  const register = (
    id: string,
    labelKey: MessageKey,
    shortcut: string,
    run: (view: EditorView) => void,
    showInEditorMenu = false
  ) => {
    api.registerCommand({
      id,
      get label() { return t(labelKey); },
      get category() { return t("editor.category"); },
      shortcut,
      showInEditorMenu,
      run: (origin) => {
        const view = origin ?? api.getEditorView();
        if (view) run(view);
      },
    });
  };

  register("bold", "editor.cmd.bold", "Ctrl+B", (view) => toggleInlineWrap(view, "**", "**"), true);
  register("italic", "editor.cmd.italic", "Ctrl+I", (view) => toggleInlineWrap(view, "*", "*"), true);
  register("comment", "editor.cmd.comment", "Ctrl+/", (view) => { insertMarkdownComment(view); }, true);

  for (const level of HEADING_LEVELS) {
    register(`heading-${level}`, HEADING_KEYS[level - 1], `Ctrl+${level}`, (view) =>
      toggleHeadingLevel(view, level)
    );
  }

  const caption = (kind: "figure" | "table") => (view: EditorView) =>
    insertCaption(
      view,
      kind,
      api.getRecognition(),
      view.state.facet(editorDocumentPath) ?? api.getActiveDoc()?.path ?? ""
    );

  let lastInlineInsert: {
    view: EditorView;
    innerFrom: number;
    innerTo: number;
    docLength: number;
    at: number;
  } | null = null;

  const runInlineMath = (view: EditorView) => {
    const beforeLen = view.state.doc.length;
    const sel = view.state.selection.main;
    const selected = view.state.doc.sliceString(sel.from, sel.to);
    toggleInlineWrap(view, "$", "$");
    const afterLen = view.state.doc.length;
    if (afterLen === beforeLen + 2) {
      lastInlineInsert = {
        view,
        innerFrom: sel.from + 1,
        innerTo: sel.from + 1 + selected.length,
        docLength: afterLen,
        at: performance.now(),
      };
    } else {
      lastInlineInsert = null;
    }
  };

  const runBlockMath = (view: EditorView) => {
    const last = lastInlineInsert;
    lastInlineInsert = null;
    if (
      last &&
      last.view === view &&
      performance.now() - last.at <= 450 &&
      view.state.doc.length === last.docLength &&
      last.innerFrom >= 1 &&
      last.innerTo + 1 <= view.state.doc.length &&
      view.state.doc.sliceString(last.innerFrom - 1, last.innerFrom) === "$" &&
      view.state.doc.sliceString(last.innerTo, last.innerTo + 1) === "$"
    ) {
      const wrapFrom = last.innerFrom - 1;
      const wrapTo = last.innerTo + 1;
      const body = view.state.doc.sliceString(last.innerFrom, last.innerTo).trim();
      const line = view.state.doc.lineAt(wrapFrom);
      const endLine = view.state.doc.lineAt(wrapTo);
      const needLeadNl = wrapFrom > line.from ? "\n" : "";
      const needTrailNl = wrapTo < endLine.to ? "\n" : "";
      const insert = `${needLeadNl}$$\n${body}\n$$${needTrailNl}`;
      const bodyStart = wrapFrom + needLeadNl.length + 3;
      view.dispatch({
        changes: { from: wrapFrom, to: wrapTo, insert },
        selection: body ? { anchor: bodyStart, head: bodyStart + body.length } : { anchor: bodyStart },
        userEvent: "input",
      });
      view.focus();
      return;
    }
    toggleBlockMath(view);
  };

  register("table", "editor.cmd.table", "Ctrl+T", insertMarkdownTable, true);
  register("figure-caption", "editor.cmd.figureCaption", "Ctrl+Alt+F", caption("figure"), true);
  register("table-caption", "editor.cmd.tableCaption", "Ctrl+Shift+T", caption("table"), true);
  register("image", "editor.cmd.image", "Ctrl+Shift+I", insertImage);
  register("inline-math", "editor.cmd.inlineMath", "Ctrl+M", runInlineMath, true);
  register("block-math", "editor.cmd.blockMath", "Ctrl+M Ctrl+M", runBlockMath, true);
}
