import { completionStatus } from "@codemirror/autocomplete";
import { Prec, StateEffect, StateField, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { editorDocumentPath } from "../../documents/editorDocumentPath";
import type { Recognition } from "../../utils/recognition";
import { computeWritingSuggestion, type WritingSuggestion } from "./suggestionEngine";

const dismissSuggestion = StateEffect.define<void>();
const refreshSuggestion = StateEffect.define<WritingSuggestion | null>();

const TYPING_SUGGESTION_DEBOUNCE_MS = 70;

class GhostTextWidget extends WidgetType {
  constructor(private readonly text: string) {
    super();
  }

  eq(other: GhostTextWidget): boolean {
    return this.text === other.text;
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement("span");
    wrap.className = "cm-ghost-suggestion";
    wrap.setAttribute("aria-hidden", "true");
    wrap.textContent = this.text;

    const hint = document.createElement("span");
    hint.className = "cm-ghost-tab-hint";
    hint.textContent = "Tab";
    wrap.appendChild(hint);
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export function createWritingSuggestionsExtension(getRecognition: () => Recognition | undefined) {
  const suggestionField = StateField.define<WritingSuggestion | null>({
    create: () => null,
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(dismissSuggestion)) return null;
        if (effect.is(refreshSuggestion)) return effect.value;
      }
      if (tr.docChanged) {
        // Clear stale ghost text immediately; the ViewPlugin recomputes shortly
        // after typing pauses so rapid keystrokes never run full-document target scans.
        return null;
      }
      if (tr.selection) {
        const pos = tr.state.selection.main.head;
        const docPath = tr.state.facet(editorDocumentPath) || "";
        return computeWritingSuggestion(tr.state, pos, getRecognition(), docPath);
      }
      return value;
    },
    provide: (field) =>
      EditorView.decorations.from(field, (suggestion): DecorationSet => {
        if (!suggestion || !suggestion.text) return Decoration.none;
        return Decoration.set([
          Decoration.widget({
            widget: new GhostTextWidget(suggestion.text),
            side: 1,
          }).range(suggestion.from),
        ]);
      }),
  });

  const acceptSuggestion = (view: EditorView): boolean => {
    // Let autocomplete popup keep priority on Tab when open.
    if (completionStatus(view.state) !== null) return false;
    const suggestion = view.state.field(suggestionField, false);
    if (!suggestion || !suggestion.text) return false;
    view.dispatch({
      changes: { from: suggestion.from, to: suggestion.to, insert: suggestion.text },
      selection: { anchor: suggestion.from + suggestion.text.length },
      effects: dismissSuggestion.of(undefined),
      userEvent: "input.complete",
    });
    return true;
  };

  const clearSuggestion = (view: EditorView): boolean => {
    if (completionStatus(view.state) !== null) return false;
    const suggestion = view.state.field(suggestionField, false);
    if (!suggestion) return false;
    view.dispatch({ effects: dismissSuggestion.of(undefined) });
    return true;
  };

  const suggestionKeymap = Prec.high(
    keymap.of([
      { key: "Tab", run: acceptSuggestion },
      { key: "Escape", run: clearSuggestion },
    ]),
  );

  // Also recompute when the editor gains focus.
  const focusListener = EditorView.domEventHandlers({
    focus(_event, view) {
      const state: EditorState = view.state;
      const pos = state.selection.main.head;
      const docPath = state.facet(editorDocumentPath) || "";
      const next = computeWritingSuggestion(state, pos, getRecognition(), docPath);
      if (next) view.dispatch({ effects: refreshSuggestion.of(next) });
      return false;
    },
    blur(_event, view) {
      if (view.state.field(suggestionField, false)) {
        view.dispatch({ effects: dismissSuggestion.of(undefined) });
      }
      return false;
    },
  });

  const debouncedSuggestionPlugin = ViewPlugin.fromClass(
    class {
      private timer: number | null = null;
      private timerWin: Window | null = null;

      update(update: ViewUpdate) {
        if (update.docChanged) {
          this.cancel();
          const view = update.view;
          if (!view.hasFocus) return;
          const win = view.dom.ownerDocument.defaultView ?? window;
          this.timerWin = win;
          this.timer = win.setTimeout(() => {
            this.timer = null;
            this.timerWin = null;
            if (!view.hasFocus) return;
            const state = view.state;
            const pos = state.selection.main.head;
            const docPath = state.facet(editorDocumentPath) || "";
            const next = computeWritingSuggestion(state, pos, getRecognition(), docPath);
            const cur = state.field(suggestionField, false);
            if (
              cur?.from === next?.from &&
              cur?.to === next?.to &&
              cur?.text === next?.text
            ) {
              return;
            }
            view.dispatch({ effects: refreshSuggestion.of(next) });
          }, TYPING_SUGGESTION_DEBOUNCE_MS);
        } else if (update.selectionSet) {
          this.cancel();
        }
      }

      destroy() {
        this.cancel();
      }

      private cancel() {
        if (this.timer !== null) {
          (this.timerWin ?? window).clearTimeout(this.timer);
          this.timer = null;
          this.timerWin = null;
        }
      }
    },
  );

  return [suggestionField, debouncedSuggestionPlugin, suggestionKeymap, focusListener];
}
