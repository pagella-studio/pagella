import { Compartment, EditorState, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { t } from "../../i18n";

export interface EditorReviewRequest {
  docId?: string;
  from: number;
  to: number;
  expectedText: string;
  proposed: string;
  label?: string;
  /** Pre-rendered, trusted diff markup supplied by the requesting plugin. */
  diffHtml?: string;
  onDecision?: (accepted: boolean) => void;
}

export interface EditorReviewResult {
  started: boolean;
  reason?: string;
}

interface ActiveEditorReview extends EditorReviewRequest {
  lineFrom: number;
  lineTo: number;
  restoreEditor: () => StateEffect<unknown>;
}

const reviewEffect = StateEffect.define<ActiveEditorReview | null>();
const reviewCompartments = new WeakMap<EditorView, { compartment: Compartment; normal: Extension }>();

export function registerEditorReviewCompartment(view: EditorView, compartment: Compartment, normal: Extension): void {
  reviewCompartments.set(view, { compartment, normal });
}

// A view-mode change must not unlock a pending review or restore stale table widgets.
export function editorTableModeEffect(view: EditorView, normal: Extension): StateEffect<unknown> | null {
  const config = reviewCompartments.get(view);
  if (!config || config.normal === normal) return null;
  config.normal = normal;
  return view.state.field(reviewField).review ? null : config.compartment.reconfigure(normal);
}

export function setEditorTableMode(view: EditorView, normal: Extension): void {
  const effect = editorTableModeEffect(view, normal);
  if (effect) view.dispatch({ effects: effect });
}

export function unregisterEditorReviewCompartment(view: EditorView): void {
  reviewCompartments.delete(view);
}

function buildReviewDecoration(state: EditorState, review: ActiveEditorReview): DecorationSet {
  const widget = new ReviewWidget(review);
  if (review.lineFrom === review.lineTo) {
    return Decoration.set([
      Decoration.widget({ widget, block: true, side: 1 }).range(review.lineFrom),
    ]);
  }
  return Decoration.set([
    Decoration.replace({ widget, block: true }).range(review.lineFrom, review.lineTo),
  ]);
}

const reviewField = StateField.define<{ review: ActiveEditorReview | null; deco: DecorationSet }>({
  create: () => ({ review: null, deco: Decoration.none }),
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(reviewEffect)) continue;
      const review = effect.value;
      return {
        review,
        deco: review ? buildReviewDecoration(transaction.state, review) : Decoration.none,
      };
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.deco),
});

const cancelOnDocumentChange = EditorState.transactionExtender.of((transaction) => {
  if (!transaction.docChanged || transaction.effects.some((effect) => effect.is(reviewEffect))) return null;
  const review = transaction.startState.field(reviewField).review;
  return review ? { effects: [reviewEffect.of(null), review.restoreEditor()] } : null;
});

class ReviewWidget extends WidgetType {
  constructor(readonly review: ActiveEditorReview) {
    super();
  }

  eq(other: ReviewWidget): boolean {
    return other.review === this.review;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-columbia-review";
    wrap.dataset.editorReview = "active";

    const bar = document.createElement("div");
    bar.className = "cm-columbia-review-bar";
    const title = document.createElement("div");
    title.className = "cm-columbia-review-title";
    const dot = document.createElement("span");
    dot.className = "cm-columbia-review-dot";
    const label = document.createElement("span");
    label.textContent = this.review.label || t("editor.review.defaultLabel");
    title.append(dot, label);

    const actions = document.createElement("div");
    actions.className = "cm-columbia-review-actions";
    const rejectButton = document.createElement("button");
    rejectButton.type = "button";
    rejectButton.className = "cm-columbia-review-btn reject";
    rejectButton.dataset.reviewAction = "reject";
    rejectButton.textContent = t("editor.review.reject");
    const acceptButton = document.createElement("button");
    acceptButton.type = "button";
    acceptButton.className = "cm-columbia-review-btn accept";
    acceptButton.dataset.reviewAction = "accept";
    acceptButton.textContent = t("editor.review.accept");
    actions.append(rejectButton, acceptButton);
    bar.append(title, actions);

    const diff = document.createElement("div");
    diff.className = "cm-columbia-review-diff";
    diff.innerHTML = this.review.diffHtml || "";
    wrap.append(bar, diff);

    const keepEditorSelection = (event: MouseEvent) => event.preventDefault();
    rejectButton.addEventListener("mousedown", keepEditorSelection);
    acceptButton.addEventListener("mousedown", keepEditorSelection);
    rejectButton.addEventListener("click", () => finishEditorReview(view, false));
    acceptButton.addEventListener("click", () => finishEditorReview(view, true));
    return wrap;
  }
}

export function openEditorReview(view: EditorView, request: EditorReviewRequest): EditorReviewResult {
  const config = reviewCompartments.get(view);
  if (!config) return { started: false, reason: t("editor.review.notReady") };
  if (view.state.field(reviewField, false)?.review) finishEditorReview(view, false);
  const doc = view.state.doc;
  const { from, to, expectedText, proposed } = request;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > doc.length) {
    return { started: false, reason: t("editor.review.invalidRange") };
  }
  if (doc.sliceString(from, to) !== expectedText) {
    return { started: false, reason: t("editor.review.textChanged") };
  }
  if (!proposed.trim()) return { started: false, reason: t("editor.review.noChanges") };
  const lineFrom = doc.lineAt(from).from;
  const endProbe = to > from ? to - 1 : to;
  const lineTo = doc.lineAt(endProbe).to;
  const review: ActiveEditorReview = {
    ...request, lineFrom, lineTo, restoreEditor: () => config.compartment.reconfigure(config.normal),
  };
  view.dispatch({
    selection: { anchor: review.lineFrom },
    effects: [
      reviewEffect.of(review),
      // The table widget and the review both replace source ranges.
      config.compartment.reconfigure(EditorView.editable.of(false)),
    ],
  });
  view.dom.ownerDocument.defaultView?.requestAnimationFrame(() => {
    const widget = view.dom.querySelector<HTMLElement>(".cm-columbia-review");
    widget?.scrollIntoView({ block: "center", behavior: "smooth" });
  });
  return { started: true };
}

function finishEditorReview(view: EditorView, accepted: boolean): void {
  const current = view.state.field(reviewField, false);
  const review = current?.review;
  if (!review) return;
  const effects = [reviewEffect.of(null), review.restoreEditor()];
  let applied = accepted;
  if (accepted) {
    if (view.state.doc.sliceString(review.from, review.to) !== review.expectedText) {
      applied = false;
      view.dispatch({ effects });
    } else {
      const insert = view.state.toText(review.proposed);
      view.dispatch({
        changes: { from: review.from, to: review.to, insert },
        selection: { anchor: review.from + insert.length },
        userEvent: "input",
        effects: reviewEffect.of(null),
      });
      // Mount tables after the edit so their input formatter cannot rewrite the accepted diff.
      view.dispatch({ effects: review.restoreEditor() });
      view.focus();
    }
  } else {
    view.dispatch({
      effects,
      selection: { anchor: review.from, head: review.to },
    });
    view.focus();
  }
  review.onDecision?.(applied);
}

export function cancelEditorReview(view: EditorView): void {
  if (view.state.field(reviewField, false)?.review) finishEditorReview(view, false);
}

export const editorReviewExtension = [reviewField, cancelOnDocumentChange];
