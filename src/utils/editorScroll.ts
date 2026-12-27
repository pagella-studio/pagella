import type { EditorView } from "@codemirror/view";

/**
 * Move the editor caret to a source line and animate the editor scroller to it.
 * CodeMirror's built-in scrollIntoView effect jumps immediately, so outline
 * navigation scrolls the native scroller explicitly instead.
 */
export function smoothScrollEditorToLine(
  view: EditorView,
  lineNumber: number,
  yMargin = 24
): number {
  const doc = view.state.doc;
  if (doc.lines <= 0) return 1;
  const ln = Math.max(1, Math.min(doc.lines, lineNumber));
  const line = doc.line(ln);

  // Selection changes without a CodeMirror scrollIntoView effect; focus() uses
  // focusPreventScroll internally, so the animation below stays in control.
  view.dispatch({ selection: { anchor: line.from } });
  view.focus();

  const scroller = view.scrollDOM;
  const block = view.lineBlockAt(line.from);
  const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const targetTop = Math.max(0, Math.min(maxScroll, Math.round(block.top - yMargin)));
  const reduceMotion =
    typeof window !== "undefined" &&
    (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
      document.documentElement.dataset.motion === "off");

  if (reduceMotion || Math.abs(scroller.scrollTop - targetTop) < 1) {
    scroller.scrollTop = targetTop;
  } else {
    scroller.scrollTo({ top: targetTop, behavior: "smooth" });
  }
  return ln;
}
