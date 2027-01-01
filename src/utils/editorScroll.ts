import { EditorView } from "@codemirror/view";

const lineNavigation = new WeakMap<EditorView, {
  cancel: () => void;
  scrolling: boolean;
  doc: EditorView["state"]["doc"];
  position: number;
  margin: number;
}>();
export const EDITOR_SCROLL_SETTLED = "pagella-editor-scroll-settled";

export function isEditorScrollingToLine(view: EditorView): boolean {
  return lineNavigation.get(view)?.scrolling === true;
}

export function cancelEditorSmoothScroll(view: EditorView): void {
  lineNavigation.get(view)?.cancel();
}

export function editorLineLanding(view: EditorView) {
  const navigation = lineNavigation.get(view);
  if (navigation && !navigation.scrolling && view.state.doc === navigation.doc) {
    return EditorView.scrollIntoView(navigation.position, { y: "start", yMargin: navigation.margin });
  }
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
 * Animate to a source line with native scrolling. Place the destination caret
 * after the scroll, when CodeMirror has mounted its viewport.
 */
export function smoothScrollEditorToLine(view: EditorView, lineNumber: number, yMargin = 24): number {
  const doc = view.state.doc;
  const line = doc.line(Math.max(1, Math.min(doc.lines, lineNumber)));
  cancelEditorSmoothScroll(view);

  const scroller = view.scrollDOM;
  const owner = scroller.ownerDocument;
  const win = owner.defaultView;
  const targetTop = computeEditorLineScrollTop(view, line.from, yMargin);
  const arrive = () => {
    // Typewriter caret centering ignores programmatic navigation.
    view.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin }),
      userEvent: "select.navigation",
    });
    view.focus();
  };
  if (!win || win.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      owner.documentElement.dataset.motion === "off" ||
      Math.abs(scroller.scrollTop - targetTop) < 1) {
    arrive();
    return line.number;
  }

  let frame = 0;
  let timeout = 0;
  let origin = scroller.scrollTop;
  const cleanup = () => {
    win.cancelAnimationFrame(frame);
    win.clearTimeout(timeout);
    view.dom.removeAttribute("data-pg-outline-scrolling");
    scroller.removeEventListener("scrollend", onScrollEnd);
    scroller.removeEventListener("wheel", cancel, true);
    owner.removeEventListener("pointerdown", cancel, true);
    owner.removeEventListener("touchstart", cancel, true);
    owner.removeEventListener("keydown", cancel, true);
    lineNavigation.delete(view);
    if (navigation.scrolling) {
      view.requestMeasure();
      view.dom.dispatchEvent(new Event(EDITOR_SCROLL_SETTLED));
    }
  };
  const cancel = () => {
    cleanup();
    if (navigation.scrolling) scroller.scrollTo({ top: scroller.scrollTop, behavior: "instant" });
  };
  const finish = () => {
    win.clearTimeout(timeout);
    view.dom.removeAttribute("data-pg-outline-scrolling");
    scroller.removeEventListener("scrollend", onScrollEnd);
    if (!scroller.isConnected || view.state.doc !== doc || !view.dom.offsetWidth) return cleanup();
    navigation.scrolling = false;
    arrive();
    // Keep the destination through the page measurements queued on arrival.
    view.dom.dispatchEvent(new Event(EDITOR_SCROLL_SETTLED));
    timeout = win.setTimeout(cleanup, 300);
  };
  const onScrollEnd = () => {
    if (Math.abs(scroller.scrollTop - origin) >= 1) finish();
  };
  const start = () => {
    if (!scroller.isConnected || view.state.doc !== doc) return cleanup();
    origin = scroller.scrollTop;
    const destination = computeEditorLineScrollTop(view, line.from, yMargin);
    if (Math.abs(origin - destination) < 1) return finish();
    // A warmed viewport can scroll without rebuilding its height map on
    // each frame. Leave measurement enabled if the path can expose new DOM.
    const documentTop = origin + (view.documentTop - scroller.getBoundingClientRect().top) / view.scaleY;
    const mountedTop = documentTop + view.lineBlockAt(view.viewport.from).top / view.scaleY;
    const mountedBottom = documentTop + view.lineBlockAt(view.viewport.to).bottom / view.scaleY;
    if ((view.viewport.from === 0 || mountedTop <= Math.min(origin, destination)) &&
        (view.viewport.to === doc.length || mountedBottom >= Math.max(origin, destination) + scroller.clientHeight)) {
      view.dom.setAttribute("data-pg-outline-scrolling", "");
    }
    scroller.addEventListener("scrollend", onScrollEnd);
    scroller.scrollTo({ top: destination, behavior: "smooth" });
    // A viewport or size change can interrupt native scrolling.
    timeout = win.setTimeout(finish, 650);
  };

  const navigation = { cancel, scrolling: true, doc, position: line.from, margin: yMargin };
  lineNavigation.set(view, navigation);
  scroller.addEventListener("wheel", cancel, { passive: true, capture: true });
  owner.addEventListener("pointerdown", cancel, true);
  owner.addEventListener("touchstart", cancel, { passive: true, capture: true });
  owner.addEventListener("keydown", cancel, true);

  // Limit distant jumps to the destination's neighboring viewport.
  const distance = targetTop - scroller.scrollTop;
  const maxTravel = scroller.clientHeight * 0.75;
  if (maxTravel > 0 && Math.abs(distance) > maxTravel) {
    scroller.scrollTop = Math.round(targetTop - Math.sign(distance) * maxTravel);
    view.requestMeasure();
    frame = win.requestAnimationFrame(() => {
      frame = win.requestAnimationFrame(start);
    });
  } else {
    start();
  }
  return line.number;
}
