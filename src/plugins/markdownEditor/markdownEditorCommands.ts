import type { CompletionSource } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { editorDocumentPath } from "../../documents/editorDocumentPath";
import { MATH_COMPLETIONS, isPositionInMath } from "../../utils/mathCompletions";
import type { CorePluginApi } from "../pluginManager";
import {
  insertCaption,
  insertImage,
  insertMarkdownTable,
  toggleBlockMath,
  toggleHeadingLevel,
  toggleHtmlComment,
  toggleInlineWrap,
} from "../shortcuts";

export const MARKDOWN_EDITOR_PLUGIN_ID = "core.markdown-editor";
export const HEADING_LEVELS = [1, 2, 3, 4] as const;
const HEADING_LABELS = ["一", "二", "三", "四"];

export const LEGACY_EDITOR_COMMAND_IDS = new Map<string, string>([
  ["core.md-shortcuts:bold", `${MARKDOWN_EDITOR_PLUGIN_ID}:bold`],
  ["core.text-format:bold", `${MARKDOWN_EDITOR_PLUGIN_ID}:bold`],
  ["core.md-shortcuts:comment", `${MARKDOWN_EDITOR_PLUGIN_ID}:comment`],
  ["core.text-format:comment", `${MARKDOWN_EDITOR_PLUGIN_ID}:comment`],
  ...HEADING_LEVELS.flatMap((level): [string, string][] => {
    const target = `${MARKDOWN_EDITOR_PLUGIN_ID}:heading-${level}`;
    return [
      [`core.outline:heading-${level}`, target],
      [`core.md-shortcuts:heading-${level}`, target],
      [`core.ribbon-heading:heading-${level}`, target],
    ];
  }),
  ["core.md-shortcuts:table", `${MARKDOWN_EDITOR_PLUGIN_ID}:table`],
  ["core.ribbon-table:table", `${MARKDOWN_EDITOR_PLUGIN_ID}:table`],
  ["core.ribbon-table:figure-caption", `${MARKDOWN_EDITOR_PLUGIN_ID}:figure-caption`],
  ["core.ribbon-table:table-caption", `${MARKDOWN_EDITOR_PLUGIN_ID}:table-caption`],
  ["core.md-shortcuts:image", `${MARKDOWN_EDITOR_PLUGIN_ID}:image`],
  ["core.ribbon-image:image", `${MARKDOWN_EDITOR_PLUGIN_ID}:image`],
  ["core.md-shortcuts:inline-math", `${MARKDOWN_EDITOR_PLUGIN_ID}:inline-math`],
  ["core.ribbon-math:inline-math", `${MARKDOWN_EDITOR_PLUGIN_ID}:inline-math`],
  ["core.md-shortcuts:block-math", `${MARKDOWN_EDITOR_PLUGIN_ID}:block-math`],
  ["core.ribbon-math:block-math", `${MARKDOWN_EDITOR_PLUGIN_ID}:block-math`],
  ["core.md-shortcuts:cross-ref", "core.cross-reference:insert"],
]);

const completeMath: CompletionSource = (context) => {
  if (!isPositionInMath(context.state, context.pos)) return null;
  const typed = context.matchBefore(/\\[A-Za-z]*$/);
  if (!typed && !context.explicit) return null;
  return {
    from: typed ? typed.from : context.pos,
    options: MATH_COMPLETIONS,
    validFor: /^\\[A-Za-z]*$/,
  };
};

export function registerMarkdownEditorCommands(api: CorePluginApi) {
  api.registerEditorCompletionSource(completeMath);

  const register = (
    id: string,
    label: string,
    shortcut: string,
    run: (view: EditorView) => void,
    showInEditorMenu = false
  ) => {
    api.registerCommand({
      id,
      label,
      category: "Markdown 编辑",
      shortcut,
      showInEditorMenu,
      run: (origin) => {
        const view = origin ?? api.editor.getView();
        if (view) run(view);
      },
    });
  };

  register("bold", "加粗", "Ctrl+B", (view) => toggleInlineWrap(view, "**", "**"), true);
  register("comment", "快捷注释", "Ctrl+/", (view) => toggleHtmlComment(view), true);

  for (const level of HEADING_LEVELS) {
    register(`heading-${level}`, `${HEADING_LABELS[level - 1]}级标题`, `Ctrl+${level}`, (view) =>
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

  register("table", "插入表格", "Ctrl+T", insertMarkdownTable, true);
  register("figure-caption", "插入图注", "Ctrl+Alt+F", caption("figure"), true);
  register("table-caption", "插入表注", "Ctrl+Shift+T", caption("table"), true);
  register("image", "插入图片", "Ctrl+Shift+I", insertImage);
  register("inline-math", "行内公式", "Ctrl+M", runInlineMath, true);
  register("block-math", "单行公式", "Ctrl+M Ctrl+M", runBlockMath, true);
}
