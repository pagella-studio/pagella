import type { EditorView } from "@codemirror/view";

// A page is laid out at 100% once. Only its visual coordinate system changes.
// The editor is sized inversely so its transformed viewport still occupies
// exactly the same physical rectangle as its stationary host.
export function paperViewportGeometry(zoom: number) {
  const extent = 100 / zoom + "%";
  return { width: extent, height: extent, transform: `scale(${zoom})` };
}

const displayScales = new WeakMap<EditorView, number>();
export function displayZoom(view: EditorView): number {
  return displayScales.get(view) ?? (Number(view.dom.style.getPropertyValue("--pg-display-zoom")) || 1);
}

export function logicalRect(view: EditorView, rect: DOMRect | DOMRectReadOnly) {
  const scale = displayZoom(view);
  return { top: rect.top / scale, bottom: rect.bottom / scale,
    left: rect.left / scale, right: rect.right / scale,
    width: rect.width / scale, height: rect.height / scale };
}

type ZoomGesture = { lastFrame: number; timer: ReturnType<typeof setTimeout>; scrollTop: number; scrollLeft: number };
const zoomGestures = new WeakMap<EditorView, ZoomGesture>();

function setIdleGeometry(view: EditorView, zoom: number): void {
  const style = view.dom.style;
  const geometry = paperViewportGeometry(zoom);
  style.removeProperty("--pg-zoom");
  style.setProperty("--pg-display-zoom", String(zoom));
  style.width = geometry.width;
  style.height = geometry.height;
  style.transform = geometry.transform;
  style.transformOrigin = "top left";
  style.position = "absolute";
  style.top = "0";
  style.left = "0";
}

/** Finalize the visual gesture before a normal scroll, edit, or hit test. */
export function finishEditorZoom(view: EditorView): void {
  const gesture = zoomGestures.get(view);
  if (!gesture) return;
  clearTimeout(gesture.timer);
  zoomGestures.delete(view);
  view.dom.style.removeProperty("will-change");
  setIdleGeometry(view, displayZoom(view));
  // The oversized temporary viewport can clamp the scroll offsets near an edge.
  // Restore the logical anchor once the accurate viewport is back.
  if (view.scrollDOM.scrollTop !== gesture.scrollTop) view.scrollDOM.scrollTop = gesture.scrollTop;
  if (view.scrollDOM.scrollLeft !== gesture.scrollLeft) view.scrollDOM.scrollLeft = gesture.scrollLeft;
  view.dom.removeAttribute("data-pg-zooming");
  view.requestMeasure();
  view.dom.dispatchEvent(new CustomEvent("pagella-zoom-settled"));
}

export function applyEditorZoom(view: EditorView, zoom: number, transient = false, minimumZoom = zoom): void {
  if (!Number.isFinite(zoom) || zoom <= 0) return;
  if (!transient) finishEditorZoom(view);
  const previous = displayScales.get(view) ?? 1;
  if (displayScales.get(view) === zoom) return;
  displayScales.set(view, zoom);
  const style = view.dom.style;
  if (transient) {
    const gesture = zoomGestures.get(view);
    if (gesture) clearTimeout(gesture.timer);
    const scrollTop = gesture?.scrollTop ?? view.scrollDOM.scrollTop;
    const scrollLeft = gesture?.scrollLeft ?? view.scrollDOM.scrollLeft;
    if (!gesture) {
      // Size the temporary viewport for the smallest possible zoom once.
      // The stationary host clips overflow; subsequent frames need only a
      // compositor transform, not a layout or inherited CSS variable change.
      const extent = 100 / Math.min(zoom, minimumZoom) + "%";
      view.dom.setAttribute("data-pg-zooming", "");
      style.width = extent;
      style.height = extent;
      style.position = "absolute";
      style.top = "0";
      style.left = "50%";
      style.transformOrigin = "top center";
    }
    // Keep fine steps paintable. Promote bursts only, then release the
    // composited surface at rest so text can rasterize at its final size.
    const now = performance.now();
    if (Math.abs(previous - zoom) >= 0.08 || (gesture && now - gesture.lastFrame < 12)) {
      style.willChange = "transform";
    }
    style.transform = `translateX(-50%) scale(${zoom})`;
    zoomGestures.set(view, { lastFrame: now, timer: setTimeout(() => finishEditorZoom(view), 120), scrollTop, scrollLeft });
  } else {
    setIdleGeometry(view, zoom);
    view.requestMeasure();
  }
}
// Wheel modes are pixel, line, and page respectively. Preserve small
// touchpad deltas and bound pathological single events.
export function wheelZoomDelta(deltaY: number, mode: number, viewportHeight: number): number {
  const pixels = deltaY * (mode === 1 ? 16 : mode === 2 ? viewportHeight : 1);
  return Number.isFinite(pixels) ? Math.max(-2, Math.min(2, -pixels / 160)) : 0;
}

export function bindWheelZoom(element: HTMLElement, adjustEditorFontSize: (step: number) => void) {
  let rafId = 0;
  let pendingDelta = 0;
  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    // Keep fractional trackpad deltas and coalesce wheel notches, rather
    // than turning every tiny event into a full font-size jump.
    pendingDelta += wheelZoomDelta(event.deltaY, event.deltaMode, event.deltaMode === 2 ? element.clientHeight : 0);
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      const step = pendingDelta;
      pendingDelta = 0;
      if (step !== 0) adjustEditorFontSize(step);
    });
  };
  element.addEventListener("wheel", onWheel, { passive: false });
  return () => {
    element.removeEventListener("wheel", onWheel);
    if (rafId) cancelAnimationFrame(rafId);
  };
}
