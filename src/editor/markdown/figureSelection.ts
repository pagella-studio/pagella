import { StateEffect, StateField } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { parseStandaloneImageLine } from "../../utils/figureLayout";

export interface SelectedFigureState {
  lineNumber: number;
  lineFrom: number;
}

export const selectFigureEffect = StateEffect.define<number | null>();

export const selectedFigureField = StateField.define<SelectedFigureState | null>({
  create: () => null,
  update(value, tr) {
    let next = value;
    if (next && tr.docChanged) {
      const mappedPos = Math.min(tr.state.doc.length, Math.max(0, tr.changes.mapPos(next.lineFrom, 1)));
      const line = tr.state.doc.lineAt(mappedPos);
      if (parseStandaloneImageLine(line.text)) {
        next = { lineNumber: line.number, lineFrom: line.from };
      } else {
        next = null;
      }
    }
    for (const effect of tr.effects) {
      if (effect.is(selectFigureEffect)) {
        const lineNo = effect.value;
        if (lineNo !== null && lineNo >= 1 && lineNo <= tr.state.doc.lines) {
          const line = tr.state.doc.line(lineNo);
          next = parseStandaloneImageLine(line.text)
            ? { lineNumber: line.number, lineFrom: line.from }
            : null;
        } else {
          next = null;
        }
      }
    }
    return next;
  },
});

export function getSelectedFigureLine(view: EditorView): number | null {
  return view.state.field(selectedFigureField, false)?.lineNumber ?? null;
}
