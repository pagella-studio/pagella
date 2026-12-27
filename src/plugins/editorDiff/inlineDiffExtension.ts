import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import type { InlineColumbiaDiffBlock } from "../../utils/markdownDiff";

interface InlineDiffState {
  decorations: DecorationSet;
  locked: boolean;
}

const setInlineDiffEffect = StateEffect.define<DecorationSet | null>();

class InlineDiffWidget extends WidgetType {
  constructor(readonly html: string) {
    super();
  }

  eq(other: InlineDiffWidget): boolean {
    return other.html === this.html;
  }

  toDOM(): HTMLElement {
    const host = document.createElement("div");
    host.className = "cm-columbia-inline-diff-host";
    host.innerHTML = this.html;
    return host;
  }
}

const inlineDiffField = StateField.define<InlineDiffState>({
  create: () => ({ decorations: Decoration.none, locked: false }),
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(setInlineDiffEffect)) continue;
      return effect.value
        ? { decorations: effect.value, locked: true }
        : { decorations: Decoration.none, locked: false };
    }
    if (transaction.docChanged) {
      return { decorations: Decoration.none, locked: false };
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

export const inlineDiffExtension = [
  inlineDiffField,
  EditorView.editable.compute([inlineDiffField], (state) => !state.field(inlineDiffField).locked),
];

function buildDecorations(view: EditorView, blocks: InlineColumbiaDiffBlock[]): DecorationSet {
  const doc = view.state.doc;
  const ranges = blocks.map((block) => {
    const widget = new InlineDiffWidget(block.html);
    if (block.kind === "replace" && block.startLine != null && block.endLine != null) {
      const startLine = Math.min(doc.lines, Math.max(1, block.startLine));
      const endLine = Math.min(doc.lines, Math.max(startLine, block.endLine));
      return Decoration.replace({ widget, block: true }).range(doc.line(startLine).from, doc.line(endLine).to);
    }
    if (block.kind === "before-line" && block.line != null) {
      const line = doc.line(Math.min(doc.lines, Math.max(1, block.line)));
      return Decoration.widget({ widget, block: true, side: -1 }).range(line.from);
    }
    return Decoration.widget({ widget, block: true, side: 1 }).range(doc.length);
  });
  return Decoration.set(ranges, true);
}

export function applyInlineDiff(view: EditorView, blocks: InlineColumbiaDiffBlock[]): void {
  if (!blocks.length) return;
  view.dispatch({ effects: setInlineDiffEffect.of(buildDecorations(view, blocks)) });
}

export function clearInlineDiff(view: EditorView): void {
  if (!view.state.field(inlineDiffField, false)?.locked) return;
  view.dispatch({ effects: setInlineDiffEffect.of(null) });
}
