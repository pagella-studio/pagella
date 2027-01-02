import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
export { flashJumpLine, triggerJumpFlash } from "../../editor/markdown/jumpHighlight";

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

function findCaptionWidget(target: EventTarget | null): { el: HTMLElement; lineNumber: number } | null {
  const node = target instanceof Element ? target : null;
  if (!node || node.closest(".pg-caption-edit")) return null;
  const inner = node.closest<HTMLElement>(".pg-figure-caption-inner");
  if (!inner) return null;
  const caption = inner.closest<HTMLElement>(".pg-figure-caption-text[data-caption-line], .pg-group-title[data-caption-line]");
  if (!caption) return null;
  const lineNumber = Number(caption.dataset.captionLine);
  return Number.isInteger(lineNumber) && lineNumber >= 1 ? { el: inner, lineNumber } : null;
}

function resolveJumpTarget(
  view: EditorView,
  handler: ReferenceJumpHandler,
  target: EventTarget | null,
  clientX: number,
  clientY: number,
): { pos: number; hit: JumpHit; widgetEl: HTMLElement | null } | null {
  const node = target instanceof Element ? target : null;
  const caption = findCaptionWidget(target);
  if (caption && caption.lineNumber <= view.state.doc.lines) {
    const line = view.state.doc.line(caption.lineNumber);
    const leading = line.text.length - line.text.trimStart().length;
    const pos = line.from + leading;
    const hit = handler.findAt(view, pos);
    if (hit && isPointInsideRect(caption.el.getBoundingClientRect(), clientX, clientY)) {
      return { pos, hit, widgetEl: caption.el };
    }
    return null;
  }
  // Hovering the image frame or blank margin beside caption text should not trigger a jump.
  if (node?.closest(".pg-figure-frame, .pg-figure-caption-text, .pg-group-title")) return null;
  const pos = view.posAtCoords({ x: clientX, y: clientY });
  if (pos === null) return null;
  const hit = handler.findAt(view, pos);
  if (!hit || !isPointInsideRange(view, hit.from, hit.to, clientX, clientY)) return null;
  return { pos, hit, widgetEl: findRefWidget(view, hit.from) };
}

const jumpInteractionPlugin = ViewPlugin.fromClass(
  class {
    private readonly view: EditorView;
    private readonly tooltip: HTMLDivElement;
    private lastClientX = 0;
    private lastClientY = 0;
    private lastTarget: EventTarget | null = null;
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

    private readonly setHover = (hit: JumpHit | null, showUnderline: boolean, widgetOverride?: HTMLElement | null) => {
      const prev = this.view.state.field(hoverRangeField, false);
      const nextDecoration = showUnderline ? hit : null;
      const nextWidget = showUnderline
        ? (widgetOverride !== undefined ? widgetOverride : (nextDecoration ? findRefWidget(this.view, nextDecoration.from) : null))
        : null;
      if (this.hoveredWidget !== nextWidget) {
        this.hoveredWidget?.classList.remove("cm-ctrl-hover-link");
        this.hoveredWidget = nextWidget;
        this.hoveredWidget?.classList.add("cm-ctrl-hover-link");
      }
      const nextRange = nextDecoration && !widgetOverride ? nextDecoration : null;
      if (prev?.from !== nextRange?.from || prev?.to !== nextRange?.to) {
        this.view.contentDOM.style.cursor = nextDecoration ? "pointer" : "";
        this.view.dispatch({ effects: setHoverRange.of(nextRange) });
      } else {
        this.view.contentDOM.style.cursor = nextDecoration ? "pointer" : "";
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
      const resolved = resolveJumpTarget(this.view, handler, this.lastTarget, this.lastClientX, this.lastClientY);
      if (!resolved) {
        this.lastHoverPos = null;
        this.setHover(null, false);
        return;
      }
      this.lastHoverPos = resolved.pos;
      this.setHover(resolved.hit, this.modifierHeld, resolved.widgetEl);
    };

    private readonly onMouseMove = (event: MouseEvent) => {
      this.pointerInside = true;
      this.lastClientX = event.clientX;
      this.lastClientY = event.clientY;
      this.lastTarget = event.target;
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
      this.lastTarget = null;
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
      const resolved = resolveJumpTarget(this.view, handler, event.target, event.clientX, event.clientY);
      if (!resolved) return;
      if (handler.jumpAt(this.view, resolved.pos, event.clientX, event.clientY)) {
        event.preventDefault();
        event.stopPropagation();
        this.setHover(null, false);
      }
    };
  },
);

export const editorReferenceJump = [jumpHandlerField, hoverRangeField, jumpInteractionPlugin];
