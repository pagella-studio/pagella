import type { SearchQuery } from "@codemirror/search";
import { StateEffect, type Range } from "@codemirror/state";
import { Decoration, ViewPlugin, type EditorView, type ViewUpdate } from "@codemirror/view";

export const setFindHighlightQuery = StateEffect.define<SearchQuery | null>();

const matchMark = Decoration.mark({ class: "cm-searchMatch" });
const activeMark = Decoration.mark({ class: "cm-searchMatch cm-searchMatch-selected" });

// CodeMirror's built-in marks are shown only while its own panel is open.
export const findHighlights = ViewPlugin.fromClass(class {
  query: SearchQuery | null = null;
  decorations = Decoration.none;

  update(update: ViewUpdate) {
    let queryChanged = false;
    for (const transaction of update.transactions) {
      for (const effect of transaction.effects) {
        if (!effect.is(setFindHighlightQuery)) continue;
        this.query = effect.value;
        queryChanged = true;
      }
    }
    if (queryChanged || update.docChanged || update.selectionSet || update.viewportChanged) {
      this.decorations = this.highlight(update.view);
    }
  }

  highlight(view: EditorView) {
    if (!this.query?.valid) return Decoration.none;
    const matches: Range<Decoration>[] = [];
    const selection = view.state.selection.main;
    for (const { from, to } of view.visibleRanges) {
      const cursor = this.query.getCursor(view.state, from, to);
      for (let next = cursor.next(); !next.done; next = cursor.next()) {
        const match = next.value;
        const mark = selection.from === match.from && selection.to === match.to ? activeMark : matchMark;
        matches.push(mark.range(match.from, match.to));
      }
    }
    return Decoration.set(matches);
  }
}, { decorations: (plugin) => plugin.decorations });
