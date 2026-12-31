import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { MarkdownComment } from "../../utils/markdownComments";

export const EMPTY_MARKDOWN_COMMENT = "<!--  -->";
export const COMMENT_FOCUS_EVENT = "pagella-comment-focus";

/**
 * Insert an empty comment at the end of the main selection without replacing
 * the selected text, place the editor caret after it, and request the comment
 * card (in live mode) to take input focus.
 */
export function insertMarkdownComment(view: EditorView): number | null {
  if (view.state.readOnly) return null;
  const at = view.state.selection.main.to;
  view.dispatch({
    changes: { from: at, to: at, insert: EMPTY_MARKDOWN_COMMENT },
    selection: { anchor: at + EMPTY_MARKDOWN_COMMENT.length },
    userEvent: "input",
    scrollIntoView: true,
  });
  view.focus();
  view.dom.dispatchEvent(new CustomEvent(COMMENT_FOCUS_EVENT, { detail: { from: at } }));
  return at;
}

/** Keep comment text from closing or corrupting its HTML comment wrapper. */
export function sanitizeCommentContent(content: string): string {
  return content.replace(/--(!?)>/g, "-- $1>");
}

export function commentContentChange(comment: MarkdownComment, content: string): { from: number; to: number; insert: string } {
  return {
    from: comment.contentFrom,
    to: comment.contentTo,
    insert: " " + sanitizeCommentContent(content) + " ",
  };
}

/**
 * Delete a standalone comment's whole line(s), using CodeMirror's line model
 * so LF/CRLF document representations and document edges are handled without
 * leaving an empty line behind. Inline comments delete only their own range.
 */
export function commentDeletionRange(doc: Text, comment: MarkdownComment): { from: number; to: number } {
  if (!comment.standalone) return { from: comment.from, to: comment.to };
  const first = doc.line(Math.min(Math.max(comment.lineFrom, 1), doc.lines));
  const last = doc.line(Math.min(Math.max(comment.lineTo, first.number), doc.lines));
  if (last.number < doc.lines) {
    const next = doc.line(last.number + 1);
    return { from: first.from, to: next.from };
  }
  if (first.number > 1) {
    const previous = doc.line(first.number - 1);
    return { from: previous.to, to: last.to };
  }
  return { from: first.from, to: last.to };
}

function isCurrentComment(view: EditorView, comment: MarkdownComment): boolean {
  const doc = view.state.doc;
  if (
    comment.from < 0 ||
    comment.to > doc.length ||
    comment.contentFrom !== comment.from + 4 ||
    comment.contentTo !== comment.to - 3 ||
    comment.from >= comment.to - 3
  ) {
    return false;
  }
  if (
    doc.sliceString(comment.from, comment.contentFrom) !== "<!--" ||
    doc.sliceString(comment.contentTo, comment.to) !== "-->"
  ) {
    return false;
  }
  return doc.lineAt(comment.from).number === comment.lineFrom &&
    doc.lineAt(comment.to - 1).number === comment.lineTo;
}

/** Write trimmed-normalized comment text back through a CodeMirror transaction. */
export function updateMarkdownComment(view: EditorView, comment: MarkdownComment, content: string): boolean {
  if (view.state.readOnly || !isCurrentComment(view, comment)) return false;
  const change = commentContentChange(comment, content);
  if (view.state.doc.sliceString(change.from, change.to) === change.insert) return true;
  view.dispatch({ changes: change, userEvent: "input" });
  return true;
}

/** Delete the whole comment; standalone comments remove their line and line break. */
export function deleteMarkdownComment(view: EditorView, comment: MarkdownComment): boolean {
  if (view.state.readOnly || !isCurrentComment(view, comment)) return false;
  view.dispatch({ changes: commentDeletionRange(view.state.doc, comment), userEvent: "delete" });
  return true;
}
