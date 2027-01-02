import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { smoothScrollEditorToLine } from "../../utils/editorScroll";

export interface JumpFlashTarget {
  line: number;
  from?: number;
  to?: number;
}

export const flashJumpLine = StateEffect.define<JumpFlashTarget | null>();

const flashLineDecoration = Decoration.line({ class: "cm-jump-flash" });
const flashRangeDecoration = Decoration.mark({ class: "cm-jump-flash-range" });

const flashLineField = StateField.define<JumpFlashTarget | null>({
  create: () => null,
  update(value, tr) {
    if (tr.docChanged) value = null;
    for (const effect of tr.effects) {
      if (effect.is(flashJumpLine)) value = effect.value;
    }
    return value;
  },
});

const flashLineDecorations = EditorView.decorations.compute([flashLineField], (state): DecorationSet => {
  const target = state.field(flashLineField);
  if (!target || target.line < 1 || target.line > state.doc.lines) return Decoration.none;
  const line = state.doc.line(target.line);
  const ranges = [flashLineDecoration.range(line.from)];
  if (
    typeof target.from === "number" &&
    typeof target.to === "number" &&
    target.to > target.from &&
    target.from >= 0 &&
    target.to <= state.doc.length
  ) {
    ranges.push(flashRangeDecoration.range(target.from, target.to));
  }
  return Decoration.set(ranges, true);
});

const flashTimers = new WeakMap<EditorView, number>();

export function triggerJumpFlash(
  view: EditorView,
  lineNumber: number,
  range?: { from: number; to: number },
) {
  const target: JumpFlashTarget = range && range.to > range.from
    ? { line: lineNumber, from: range.from, to: range.to }
    : { line: lineNumber };
  const prevTimer = flashTimers.get(view);
  const win = view.dom.ownerDocument.defaultView ?? window;
  if (prevTimer !== undefined) win.clearTimeout(prevTimer);
  view.dispatch({ effects: flashJumpLine.of(target) });
  const timer = win.setTimeout(() => {
    flashTimers.delete(view);
    const current = view.state.field(flashLineField, false);
    if (current && current.line === target.line && current.from === target.from && current.to === target.to) {
      view.dispatch({ effects: flashJumpLine.of(null) });
    }
  }, 1150);
  flashTimers.set(view, timer);
}

export function jumpToEditorTarget(
  view: EditorView,
  target: { line: number; from?: number; to?: number },
) {
  const clampedLine = Math.max(1, Math.min(view.state.doc.lines, Math.round(target.line)));
  const line = view.state.doc.line(clampedLine);
  const hasRange =
    typeof target.from === "number" &&
    typeof target.to === "number" &&
    target.to > target.from &&
    target.from >= 0 &&
    target.to <= view.state.doc.length;
  const anchor = hasRange ? target.from! : line.from;
  view.dispatch({
    selection: { anchor },
    userEvent: "select.pointer",
  });
  smoothScrollEditorToLine(view, clampedLine, 48);
  triggerJumpFlash(view, clampedLine, hasRange ? { from: target.from!, to: target.to! } : undefined);
  view.focus();
}

export const jumpHighlightExtension = [flashLineField, flashLineDecorations];
