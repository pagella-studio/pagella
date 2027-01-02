import { StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { subscribeLocale, t } from "../../i18n";
import type { GrammarDiagnostic } from "./grammarAnalyzer";

export const setGrammarDiagnostics = StateEffect.define<readonly GrammarDiagnostic[]>();

export const grammarDiagnosticsField = StateField.define<readonly GrammarDiagnostic[]>({
  create: () => [],
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setGrammarDiagnostics)) {
        return effect.value;
      }
    }
    if (!tr.docChanged || value.length === 0) return value;
    const mapped: GrammarDiagnostic[] = [];
    for (const item of value) {
      const from = tr.changes.mapPos(item.from, 1);
      const to = tr.changes.mapPos(item.to, -1);
      if (to <= from) continue;
      const safeFrom = Math.max(0, Math.min(tr.state.doc.length, from));
      const safeTo = Math.max(safeFrom, Math.min(tr.state.doc.length, to));
      mapped.push({
        ...item,
        from: safeFrom,
        to: safeTo,
        line: tr.state.doc.lineAt(safeFrom).number,
      });
    }
    return mapped;
  },
});

const grammarLineDecoration = Decoration.line({ class: "cm-grammar-error-line" });

const grammarDecorations = EditorView.decorations.compute([grammarDiagnosticsField], (state): DecorationSet => {
  const diagnostics = state.field(grammarDiagnosticsField);
  if (diagnostics.length === 0) return Decoration.none;

  const ranges: Range<Decoration>[] = [];
  const markedLines = new Set<number>();
  const docLen = state.doc.length;

  for (const diag of diagnostics) {
    const safeFrom = Math.max(0, Math.min(docLen, diag.from));
    const safeTo = Math.max(safeFrom, Math.min(docLen, diag.to));
    const lineObj = state.doc.lineAt(safeFrom);

    if (!markedLines.has(lineObj.number)) {
      markedLines.add(lineObj.number);
      ranges.push(grammarLineDecoration.range(lineObj.from));
    }

    if (safeTo > safeFrom) {
      const markEnd = Math.min(safeTo, lineObj.to);
      if (markEnd > safeFrom) {
        ranges.push(
          Decoration.mark({
            class: "cm-grammar-error",
            attributes: {
              "data-grammar-category": diag.category,
              "data-grammar-code": diag.code,
            },
          }).range(safeFrom, markEnd),
        );
      }
    }
  }

  return Decoration.set(ranges, true);
});

function isPointInsideRect(rect: DOMRect, clientX: number, clientY: number, pad = 4): boolean {
  if (rect.width === 0 && rect.height === 0) return false;
  return (
    clientX >= rect.left - pad &&
    clientX <= rect.right + pad &&
    clientY >= rect.top - pad &&
    clientY <= rect.bottom + pad
  );
}

function isPointInsideRange(
  view: EditorView,
  from: number,
  to: number,
  clientX: number,
  clientY: number,
  pad = 4,
): boolean {
  if (to <= from) return false;
  try {
    const start = view.domAtPos(from);
    const end = view.domAtPos(to);
    const range = view.dom.ownerDocument.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    const rects = range.getClientRects();
    if (!rects.length) {
      const bounding = range.getBoundingClientRect();
      return isPointInsideRect(bounding, clientX, clientY, pad);
    }
    for (let i = 0; i < rects.length; i++) {
      if (isPointInsideRect(rects[i], clientX, clientY, pad)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

const LIVE_WIDGET_SELECTOR = ".pg-figure, .pg-figure-group, .pg-equation, .pg-ref-widget, .tbl-table-widget";

function findDiagnosticsAtPointer(
  view: EditorView,
  clientX: number,
  clientY: number,
  target: EventTarget | null,
): GrammarDiagnostic[] {
  const diagnostics = view.state.field(grammarDiagnosticsField, false);
  if (!diagnostics || diagnostics.length === 0) return [];

  const targetEl = target instanceof Element ? target : null;
  const pos = view.posAtCoords({ x: clientX, y: clientY });
  const hits: GrammarDiagnostic[] = [];
  const seen = new Set<string>();

  const add = (diag: GrammarDiagnostic) => {
    if (!seen.has(diag.id)) {
      seen.add(diag.id);
      hits.push(diag);
    }
  };

  if (pos !== null) {
    for (const diag of diagnostics) {
      if (pos >= diag.from && pos <= diag.to) {
        if (
          targetEl?.closest(".cm-grammar-error") ||
          isPointInsideRange(view, diag.from, diag.to, clientX, clientY)
        ) {
          add(diag);
        }
      }
    }
  }

  // Fallback for replaced Live Preview widgets (images, formulas, references, tables)
  if (hits.length === 0 && targetEl) {
    const widget = targetEl.closest<HTMLElement>(LIVE_WIDGET_SELECTOR);
    if (widget && view.contentDOM.contains(widget)) {
      try {
        const widgetPos = view.posAtDOM(widget, 0);
        const line = view.state.doc.lineAt(widgetPos);
        for (const diag of diagnostics) {
          if (diag.line === line.number || (diag.from <= line.to && diag.to >= line.from)) {
            add(diag);
          }
        }
      } catch {
        // Widget may have been detached mid-hover.
      }
    }
  }

  // Fallback when hovering directly over a marked `.cm-grammar-error` span
  if (hits.length === 0 && targetEl) {
    const mark = targetEl.closest<HTMLElement>(".cm-grammar-error");
    if (mark && view.contentDOM.contains(mark)) {
      try {
        const markPos = view.posAtDOM(mark, 0);
        for (const diag of diagnostics) {
          if (markPos >= diag.from && markPos <= diag.to) {
            add(diag);
          }
        }
      } catch {
        // Ignore detached mark element.
      }
    }
  }

  return hits;
}

const grammarHoverPlugin = ViewPlugin.fromClass(
  class {
    private readonly view: EditorView;
    private readonly tooltip: HTMLDivElement;
    private readonly unsubscribeLocale: () => void;
    private lastClientX = 0;
    private lastClientY = 0;
    private lastTarget: EventTarget | null = null;
    private pointerInside = false;
    private hoverRaf: number | null = null;
    private showTimer: number | null = null;
    private activeKey = "";
    private activeHits: GrammarDiagnostic[] = [];

    constructor(view: EditorView) {
      this.view = view;
      const doc = view.dom.ownerDocument;
      this.tooltip = doc.createElement("div");
      this.tooltip.className = "cm-grammar-tooltip";
      this.tooltip.setAttribute("role", "tooltip");
      doc.body.appendChild(this.tooltip);

      const dom = view.contentDOM;
      const win = doc.defaultView ?? window;
      dom.addEventListener("mousemove", this.onMouseMove);
      dom.addEventListener("mouseleave", this.onMouseLeave);
      view.scrollDOM.addEventListener("scroll", this.hideTooltip, { passive: true });
      win.addEventListener("blur", this.hideTooltip);
      this.unsubscribeLocale = subscribeLocale(() => {
        if (this.activeHits.length > 0 && this.tooltip.classList.contains("is-visible")) {
          this.renderTooltip(this.activeHits);
        }
      });
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.startState.field(grammarDiagnosticsField, false) !==
          update.state.field(grammarDiagnosticsField, false)
      ) {
        if (this.pointerInside) {
          this.scheduleCheck();
        } else {
          this.hideTooltip();
        }
      }
    }

    destroy() {
      const win = this.view.dom.ownerDocument.defaultView ?? window;
      if (this.hoverRaf !== null) win.cancelAnimationFrame(this.hoverRaf);
      if (this.showTimer !== null) win.clearTimeout(this.showTimer);
      this.unsubscribeLocale();
      this.tooltip.remove();
      this.view.contentDOM.removeEventListener("mousemove", this.onMouseMove);
      this.view.contentDOM.removeEventListener("mouseleave", this.onMouseLeave);
      this.view.scrollDOM.removeEventListener("scroll", this.hideTooltip);
      win.removeEventListener("blur", this.hideTooltip);
    }

    private readonly renderTooltip = (hits: GrammarDiagnostic[]) => {
      const doc = this.tooltip.ownerDocument;
      const win = doc.defaultView ?? window;
      this.tooltip.replaceChildren();

      for (const diag of hits) {
        const row = doc.createElement("div");
        row.className = "cm-grammar-tooltip-item";

        const badge = doc.createElement("span");
        badge.className = "cm-grammar-tooltip-badge";
        badge.dataset.category = diag.category;
        badge.textContent =
          diag.category === "forbidden" ? t("grammar.badgeForbidden") : t("grammar.badgeSyntax");

        const msg = doc.createElement("span");
        msg.className = "cm-grammar-tooltip-message";
        msg.textContent = diag.message;

        row.append(badge, msg);
        this.tooltip.appendChild(row);
      }

      // Measure and position without clipping
      this.tooltip.style.left = "0px";
      this.tooltip.style.top = "0px";
      const rect = this.tooltip.getBoundingClientRect();
      const left = Math.max(8, Math.min(this.lastClientX + 10, win.innerWidth - rect.width - 8));
      const top =
        this.lastClientY < rect.height + 18
          ? Math.min(win.innerHeight - rect.height - 8, this.lastClientY + 18)
          : this.lastClientY - rect.height - 10;

      this.tooltip.style.left = `${Math.round(left)}px`;
      this.tooltip.style.top = `${Math.round(Math.max(8, top))}px`;
      this.tooltip.classList.add("is-visible");
    };

    private readonly hideTooltip = () => {
      const win = this.view.dom.ownerDocument.defaultView ?? window;
      if (this.showTimer !== null) {
        win.clearTimeout(this.showTimer);
        this.showTimer = null;
      }
      this.activeKey = "";
      this.activeHits = [];
      this.tooltip.classList.remove("is-visible");
    };

    private readonly evaluateHover = () => {
      if (!this.pointerInside) {
        this.hideTooltip();
        return;
      }
      const hits = findDiagnosticsAtPointer(
        this.view,
        this.lastClientX,
        this.lastClientY,
        this.lastTarget,
      );
      if (hits.length === 0) {
        this.hideTooltip();
        return;
      }

      const key = hits.map((h) => `${h.id}:${h.message}`).join("|");
      this.activeHits = hits;
      if (key === this.activeKey && this.tooltip.classList.contains("is-visible")) {
        this.renderTooltip(hits);
        return;
      }
      this.activeKey = key;
      const win = this.view.dom.ownerDocument.defaultView ?? window;
      if (this.showTimer !== null) {
        win.clearTimeout(this.showTimer);
        this.showTimer = null;
      }
      this.showTimer = win.setTimeout(() => {
        this.showTimer = null;
        if (this.pointerInside && this.activeKey === key) {
          this.renderTooltip(this.activeHits);
        }
      }, 70);
    };

    private readonly scheduleCheck = () => {
      if (this.hoverRaf !== null) return;
      const win = this.view.dom.ownerDocument.defaultView ?? window;
      this.hoverRaf = win.requestAnimationFrame(() => {
        this.hoverRaf = null;
        this.evaluateHover();
      });
    };

    private readonly onMouseMove = (event: MouseEvent) => {
      this.pointerInside = true;
      this.lastClientX = event.clientX;
      this.lastClientY = event.clientY;
      this.lastTarget = event.target;
      this.scheduleCheck();
    };

    private readonly onMouseLeave = () => {
      this.pointerInside = false;
      this.lastTarget = null;
      const win = this.view.dom.ownerDocument.defaultView ?? window;
      if (this.hoverRaf !== null) {
        win.cancelAnimationFrame(this.hoverRaf);
        this.hoverRaf = null;
      }
      this.hideTooltip();
    };
  },
);

export const editorGrammarExtension = [
  grammarDiagnosticsField,
  grammarDecorations,
  grammarHoverPlugin,
];
