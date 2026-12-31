import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

export interface JumpHit {
  from: number;
  to: number;
  title?: string;
  subtitle?: string;
}

export interface ReferenceJumpHandler {
  findAt: (view: EditorView, pos: number) => JumpHit | null;
  jumpAt: (view: EditorView, pos: number, clientX: number, clientY: number) => boolean;
}

export const setReferenceJumpHandler = StateEffect.define<ReferenceJumpHandler | undefined>();
export const flashJumpLine = StateEffect.define<number | null>();
const setHoverRange = StateEffect.define<JumpHit | null>();

const jumpHandlerField = StateField.define<ReferenceJumpHandler | undefined>({
  create: () => undefined,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setReferenceJumpHandler)) value = effect.value;
    }
    return value;
  },
});

const hoverLinkDecoration = Decoration.mark({ class: "cm-ctrl-hover-link" });
const flashLineDecoration = Decoration.line({ class: "cm-jump-flash" });

const flashLineField = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    if (tr.docChanged) value = null;
    for (const effect of tr.effects) {
      if (effect.is(flashJumpLine)) value = effect.value;
    }
    return value;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (lineNo): DecorationSet => {
      if (!lineNo || lineNo < 1) return Decoration.none;
      // Line position lookup happens in compute; handled via Decoration.none when unavailable.
      return Decoration.none;
    }),
});

const flashLineDecorations = EditorView.decorations.compute([flashLineField], (state) => {
  const lineNo = state.field(flashLineField);
  if (!lineNo || lineNo < 1 || lineNo > state.doc.lines) return Decoration.none;
  return Decoration.set([flashLineDecoration.range(state.doc.line(lineNo).from)]);
});

const hoverRangeField = StateField.define<JumpHit | null>({
  create: () => null,
  update(value, tr) {
    if (tr.docChanged) value = null;
    for (const effect of tr.effects) {
      if (effect.is(setHoverRange)) value = effect.value;
    }
    return value;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (hit): DecorationSet =>
      hit && hit.to > hit.from
        ? Decoration.set([hoverLinkDecoration.range(hit.from, hit.to)])
        : Decoration.none
    ),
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

function findRefWidget(view: EditorView, from: number): HTMLElement | null {
  return view.contentDOM.querySelector<HTMLElement>(`.pg-ref-widget[data-ref-from="${from}"]`);
}

function isPointInsideRange(
  view: EditorView,
  from: number,
  to: number,
  clientX: number,
  clientY: number,
  pad = 4
): boolean {
  if (to <= from) return false;
  const widget = findRefWidget(view, from);
  if (widget) {
    return isPointInsideRect(widget.getBoundingClientRect(), clientX, clientY, pad);
  }
  try {
    const start = view.domAtPos(from);
    const end = view.domAtPos(to);
    const range = view.dom.ownerDocument.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    const rects = range.getClientRects();
    if (!rects.length) return true;
    for (let i = 0; i < rects.length; i++) {
      if (isPointInsideRect(rects[i], clientX, clientY, pad)) return true;
    }
    return false;
  } catch {
    return true;
  }
}

const jumpInteractionPlugin = ViewPlugin.fromClass(
  class {
    private readonly view: EditorView;
    private readonly tooltip: HTMLDivElement;
    private lastClientX = 0;
    private lastClientY = 0;
    private pointerInside = false;
    private modifierHeld = false;
    private flashTimer: number | null = null;
    private tooltipTimer: number | null = null;
    private pendingTooltipKey = "";
    private hoveredWidget: HTMLElement | null = null;

    constructor(view: EditorView) {
      this.view = view;
      const doc = view.dom.ownerDocument;
      this.tooltip = doc.createElement("div");
      this.tooltip.className = "cm-ctrl-hover-tooltip";
      doc.body.appendChild(this.tooltip);
      const dom = view.contentDOM;
      const win = doc.defaultView ?? window;
      dom.addEventListener("mousemove", this.onMouseMove);
      dom.addEventListener("mouseleave", this.onMouseLeave);
      dom.addEventListener("mousedown", this.onMouseDown, true);
      win.addEventListener("keydown", this.onKeyChange, true);
      win.addEventListener("keyup", this.onKeyChange, true);
      win.addEventListener("blur", this.clearHover);
    }

    update(_update: ViewUpdate) {
      // Decorations are driven by state effects.
    }

    destroy() {
      if (this.flashTimer !== null) window.clearTimeout(this.flashTimer);
      if (this.tooltipTimer !== null) window.clearTimeout(this.tooltipTimer);
      this.hoveredWidget?.classList.remove("cm-ctrl-hover-link");
      this.hoveredWidget = null;
      this.tooltip.remove();
      const dom = this.view.contentDOM;
      const win = dom.ownerDocument.defaultView ?? window;
      dom.removeEventListener("mousemove", this.onMouseMove);
      dom.removeEventListener("mouseleave", this.onMouseLeave);
      dom.removeEventListener("mousedown", this.onMouseDown, true);
      win.removeEventListener("keydown", this.onKeyChange, true);
      win.removeEventListener("keyup", this.onKeyChange, true);
      win.removeEventListener("blur", this.clearHover);
    }

    private readonly showTooltip = (hit: JumpHit) => {
      if (!hit.title) {
        this.tooltip.classList.remove("is-visible");
        return;
      }
      const win = this.view.dom.ownerDocument.defaultView ?? window;
      this.tooltip.replaceChildren();
      const titleEl = this.tooltip.ownerDocument.createElement("div");
      titleEl.className = "cm-ctrl-hover-tooltip-title";
      titleEl.textContent = hit.title;
      this.tooltip.appendChild(titleEl);
      if (hit.subtitle) {
        const subEl = this.tooltip.ownerDocument.createElement("div");
        subEl.className = "cm-ctrl-hover-tooltip-sub";
        subEl.textContent = hit.subtitle;
        this.tooltip.appendChild(subEl);
      }
      const tipRect = this.tooltip.getBoundingClientRect();
      const left = Math.max(8, Math.min(this.lastClientX + 12, win.innerWidth - tipRect.width - 8));
      const top = this.lastClientY < tipRect.height + 16
        ? this.lastClientY + 18
        : this.lastClientY - tipRect.height - 10;
      this.tooltip.style.left = `${Math.round(left)}px`;
      this.tooltip.style.top = `${Math.round(Math.max(8, top))}px`;
      this.tooltip.classList.add("is-visible");
    };

    private readonly hideTooltip = () => {
      if (this.tooltipTimer !== null) {
        window.clearTimeout(this.tooltipTimer);
        this.tooltipTimer = null;
      }
      this.pendingTooltipKey = "";
      this.tooltip.classList.remove("is-visible");
    };

    private readonly setHover = (hit: JumpHit | null, showUnderline: boolean) => {
      const prev = this.view.state.field(hoverRangeField, false);
      const nextDecoration = showUnderline ? hit : null;
      const nextWidget = nextDecoration ? findRefWidget(this.view, nextDecoration.from) : null;
      if (this.hoveredWidget !== nextWidget) {
        this.hoveredWidget?.classList.remove("cm-ctrl-hover-link");
        this.hoveredWidget = nextWidget;
        this.hoveredWidget?.classList.add("cm-ctrl-hover-link");
      }
      if (prev?.from !== nextDecoration?.from || prev?.to !== nextDecoration?.to) {
        this.view.contentDOM.style.cursor = nextDecoration ? "pointer" : "";
        this.view.dispatch({ effects: setHoverRange.of(nextDecoration) });
      }
      if (!hit || !hit.title) {
        this.hideTooltip();
        return;
      }
      if (showUnderline) {
        if (this.tooltipTimer !== null) {
          window.clearTimeout(this.tooltipTimer);
          this.tooltipTimer = null;
        }
        this.pendingTooltipKey = `${hit.from}:${hit.to}`;
        this.showTooltip(hit);
        return;
      }
      const key = `${hit.from}:${hit.to}`;
      if (this.pendingTooltipKey === key) return;
      this.hideTooltip();
      this.pendingTooltipKey = key;
      const win = this.view.dom.ownerDocument.defaultView ?? window;
      this.tooltipTimer = win.setTimeout(() => {
        this.tooltipTimer = null;
        if (this.pointerInside && this.pendingTooltipKey === key) {
          this.showTooltip(hit);
        }
      }, 280);
    };

    private hoverRaf: number | null = null;
    private lastHoverPos: number | null = null;

    private readonly clearHover = () => {
      this.modifierHeld = false;
      this.lastHoverPos = null;
      if (this.hoverRaf !== null) {
        window.cancelAnimationFrame(this.hoverRaf);
        this.hoverRaf = null;
      }
      this.setHover(null, false);
    };

    private readonly refreshHover = (_force = false) => {
      if (!this.pointerInside) {
        this.lastHoverPos = null;
        this.setHover(null, false);
        return;
      }
      const handler = this.view.state.field(jumpHandlerField, false);
      if (!handler) {
        this.setHover(null, false);
        return;
      }
      const pos = this.view.posAtCoords({ x: this.lastClientX, y: this.lastClientY });
      if (pos === null) {
        this.lastHoverPos = null;
        this.setHover(null, false);
        return;
      }
      this.lastHoverPos = pos;
      const hit = handler.findAt(this.view, pos);
      const exactHit =
        hit && isPointInsideRange(this.view, hit.from, hit.to, this.lastClientX, this.lastClientY)
          ? hit
          : null;
      this.setHover(exactHit, this.modifierHeld);
    };

    private readonly onMouseMove = (event: MouseEvent) => {
      this.pointerInside = true;
      this.lastClientX = event.clientX;
      this.lastClientY = event.clientY;
      this.modifierHeld = event.ctrlKey || event.metaKey;
      if (this.hoverRaf !== null) return;
      const win = this.view.dom.ownerDocument.defaultView ?? window;
      this.hoverRaf = win.requestAnimationFrame(() => {
        this.hoverRaf = null;
        this.refreshHover();
      });
    };

    private readonly onMouseLeave = () => {
      this.pointerInside = false;
      this.lastHoverPos = null;
      if (this.hoverRaf !== null) {
        const win = this.view.dom.ownerDocument.defaultView ?? window;
        win.cancelAnimationFrame(this.hoverRaf);
        this.hoverRaf = null;
      }
      this.setHover(null, false);
    };

    private readonly onKeyChange = (event: KeyboardEvent) => {
      const isModifierKey =
        event.key === "Control" ||
        event.key === "Meta" ||
        event.code === "ControlLeft" ||
        event.code === "ControlRight" ||
        event.code === "MetaLeft" ||
        event.code === "MetaRight";
      const nextHeld = event.type === "keydown"
        ? (event.ctrlKey || event.metaKey || isModifierKey)
        : (event.ctrlKey || event.metaKey);
      if (!isModifierKey && nextHeld === this.modifierHeld) return;
      this.modifierHeld = nextHeld;
      this.refreshHover(true);
    };

    private readonly onMouseDown = (event: MouseEvent) => {
      if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return;
      const handler = this.view.state.field(jumpHandlerField, false);
      if (!handler) return;
      const pos = this.view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (pos === null) return;
      const hit = handler.findAt(this.view, pos);
      if (!hit || !isPointInsideRange(this.view, hit.from, hit.to, event.clientX, event.clientY)) return;
      if (handler.jumpAt(this.view, pos, event.clientX, event.clientY)) {
        event.preventDefault();
        event.stopPropagation();
        this.setHover(null, false);
      }
    };
  },
);

export function triggerJumpFlash(view: EditorView, lineNumber: number) {
  view.dispatch({ effects: flashJumpLine.of(lineNumber) });
  const win = view.dom.ownerDocument.defaultView ?? window;
  win.setTimeout(() => {
    if (view.state.field(flashLineField, false) === lineNumber) {
      view.dispatch({ effects: flashJumpLine.of(null) });
    }
  }, 950);
}

export const editorReferenceJump = [jumpHandlerField, hoverRangeField, flashLineField, flashLineDecorations, jumpInteractionPlugin];
