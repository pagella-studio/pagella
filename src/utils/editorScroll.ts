import type { EditorView } from "@codemirror/view";

const activeScrollCancels = new WeakMap<EditorView, () => void>();

export function cancelEditorSmoothScroll(view: EditorView): void {
  activeScrollCancels.get(view)?.();
}

/**
 * Compute the logical `scrollDOM.scrollTop` needed to position `pos` at
 * `yMargin` logical pixels below the top of the editor viewport, accounting
 * for CSS transform scaling (`view.scaleY`) and scroller/content padding.
 */
export function computeEditorLineScrollTop(
  view: Pick<EditorView, "scrollDOM" | "lineBlockAt" | "documentTop" | "scaleY">,
  pos: number,
  yMargin = 24
): number {
  const scroller = view.scrollDOM;
  const block = view.lineBlockAt(pos);
  const scaleY = view.scaleY > 0 && Number.isFinite(view.scaleY) ? view.scaleY : 1;
  const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const scrollerRect =
    typeof scroller.getBoundingClientRect === "function"
      ? scroller.getBoundingClientRect()
      : null;
  const rawTop =
    scrollerRect &&
    scrollerRect.height > 0 &&
    typeof view.documentTop === "number" &&
    Number.isFinite(view.documentTop)
      ? scroller.scrollTop + (view.documentTop + block.top - scrollerRect.top) / scaleY - yMargin
      : block.top / scaleY - yMargin;
  return Math.max(0, Math.min(maxScroll, Math.round(rawTop)));
}

/**
 * Move the editor caret to a source line and animate the editor scroller to it.
 * Uses a cancelable rAF animation with live target recalculation so scaled
 * paper coordinates, CodeMirror layout measurements, and rapid outline clicks
 * never abort or drift off target.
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

  cancelEditorSmoothScroll(view);

  // Mark as programmatic navigation so typewriter caret centering does not
  // override the destination; focus() uses preventScroll internally.
  view.dispatch({
    selection: { anchor: line.from },
    userEvent: "select.navigation",
  });
  view.focus();

  const scroller = view.scrollDOM;
  const targetTop = computeEditorLineScrollTop(view, line.from, yMargin);
  const reduceMotion =
    typeof window !== "undefined" &&
    (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
      document.documentElement?.dataset?.motion === "off");

  if (
    reduceMotion ||
    typeof requestAnimationFrame !== "function" ||
    Math.abs(scroller.scrollTop - targetTop) < 1
  ) {
    scroller.scrollTop = targetTop;
    return ln;
  }

  const startTop = scroller.scrollTop;
  const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
  const initialDistance = Math.abs(targetTop - startTop);
  const duration = Math.min(320, Math.max(140, Math.sqrt(initialDistance) * 9));
  let rafId = 0;

  const stop = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    scroller.removeEventListener?.("wheel", stop, true);
    scroller.removeEventListener?.("pointerdown", stop, true);
    scroller.removeEventListener?.("touchstart", stop, true);
    view.dom?.removeEventListener?.("keydown", stop, true);
    if (activeScrollCancels.get(view) === stop) {
      activeScrollCancels.delete(view);
    }
  };

  activeScrollCancels.set(view, stop);
  scroller.addEventListener?.("wheel", stop, { passive: true, capture: true });
  scroller.addEventListener?.("pointerdown", stop, true);
  scroller.addEventListener?.("touchstart", stop, { passive: true, capture: true });
  view.dom?.addEventListener?.("keydown", stop, true);

  const step = (now: number) => {
    rafId = 0;
    if (scroller.isConnected === false) {
      stop();
      return;
    }
    const progress = Math.min(1, Math.max(0, (now - startedAt) / duration));
    const eased = 1 - Math.pow(1 - progress, 3);
    const liveTarget = computeEditorLineScrollTop(view, line.from, yMargin);
    scroller.scrollTop = Math.round(startTop + (liveTarget - startTop) * eased);
    if (progress < 1) {
      rafId = requestAnimationFrame(step);
    } else {
      scroller.scrollTop = liveTarget;
      stop();
    }
  };

  rafId = requestAnimationFrame(step);
  return ln;
}
