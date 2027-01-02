const IGNORE_SELECTOR = ".no-scrollbar, .word-preview-controls, [data-workspace-context-menu]";
const HIDDEN_ANCESTOR_SELECTOR = ".dock-host-inactive, [data-workspace-covered=\"true\"], [data-pg-zooming]";
const MIN_THUMB_SIZE = 28;
const SCROLL_HIDE_DELAY = 800;
const LEAVE_HIDE_DELAY = 160;
const TRACK_PADDING = 2;

function isHiddenByAncestor(el: HTMLElement, win: Window): boolean {
  if (el.closest(HIDDEN_ANCESTOR_SELECTOR)) return true;
  return win.getComputedStyle(el).visibility === "hidden";
}

function isScrollableY(el: HTMLElement, win: Window): boolean {
  if (el.matches(IGNORE_SELECTOR) || isHiddenByAncestor(el, win)) return false;
  if (el.scrollHeight <= el.clientHeight + 1) return false;
  const style = win.getComputedStyle(el);
  return style.overflowY === "auto" || style.overflowY === "scroll" || style.overflowY === "overlay";
}

function isScrollableX(el: HTMLElement, win: Window): boolean {
  if (el.matches(IGNORE_SELECTOR) || isHiddenByAncestor(el, win)) return false;
  if (el.scrollWidth <= el.clientWidth + 1) return false;
  const style = win.getComputedStyle(el);
  return style.overflowX === "auto" || style.overflowX === "scroll" || style.overflowX === "overlay";
}

function findScrollContainer(start: EventTarget | null, doc: Document, win: Window): HTMLElement | null {
  let node: HTMLElement | null =
    start instanceof HTMLElement
      ? start
      : start instanceof Node
        ? start.parentElement
        : null;
  while (node && node !== doc.documentElement && node !== doc.body) {
    if (node.dataset.mdOsbOverlay || node.matches(HIDDEN_ANCESTOR_SELECTOR)) return null;
    if (!node.matches(IGNORE_SELECTOR) && (isScrollableY(node, win) || isScrollableX(node, win))) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

export function installOverlayScrollbars(doc: Document = document): () => void {
  const win = doc?.defaultView;
  if (!doc || !win) return () => {};

  const layer = doc.createElement("div");
  layer.className = "md-osb-layer";
  layer.dataset.mdOsbOverlay = "true";

  const vTrack = doc.createElement("div");
  vTrack.className = "md-osb-track md-osb-track-v";
  vTrack.dataset.mdOsbOverlay = "true";
  const vThumb = doc.createElement("div");
  vThumb.className = "md-osb-thumb md-osb-thumb-v";
  vTrack.appendChild(vThumb);

  const hTrack = doc.createElement("div");
  hTrack.className = "md-osb-track md-osb-track-h";
  hTrack.dataset.mdOsbOverlay = "true";
  const hThumb = doc.createElement("div");
  hThumb.className = "md-osb-thumb md-osb-thumb-h";
  hTrack.appendChild(hThumb);

  layer.append(vTrack, hTrack);
  doc.body.appendChild(layer);

  let activeTarget: HTMLElement | null = null;
  let visible = false;
  let hoveringTrack = false;
  let hideTimer: number | null = null;
  let rafId: number | null = null;
  let moveRafId: number | null = null;
  let pendingPointer: { x: number; y: number } | null = null;
  let dragState: {
    axis: "y" | "x";
    target: HTMLElement;
    startPos: number;
    startScroll: number;
    maxScroll: number;
    maxThumbOffset: number;
    pointerId: number;
  } | null = null;

  const clearHideTimer = () => {
    if (hideTimer !== null) {
      win.clearTimeout(hideTimer);
      hideTimer = null;
    }
  };

  const setVisible = (next: boolean, immediate = false) => {
    if (!next) {
      hoveringTrack = false;
      if (immediate) {
        vTrack.style.transition = "none";
        hTrack.style.transition = "none";
      }
      vTrack.classList.remove("is-visible");
      hTrack.classList.remove("is-visible");
      if (immediate) {
        // Flush the non-transitioned opacity reset so Chromium/WebView2 drops
        // the old fixed-position layer immediately during rapid pane toggles.
        void vTrack.offsetWidth;
        vTrack.style.removeProperty("transition");
        hTrack.style.removeProperty("transition");
      }
    }
    if (visible === next) return;
    visible = next;
  };

  const scheduleHide = (delay: number) => {
    clearHideTimer();
    if (dragState || hoveringTrack) return;
    hideTimer = win.setTimeout(() => {
      hideTimer = null;
      if (!dragState && !hoveringTrack) setVisible(false);
    }, delay);
  };

  const syncGeometry = () => {
    if (
      !activeTarget ||
      !activeTarget.isConnected ||
      isHiddenByAncestor(activeTarget, win)
    ) {
      setVisible(false, true);
      activeTarget = null;
      resizeObserver?.disconnect();
      return;
    }
    const rawRect = activeTarget.getBoundingClientRect();
    const clipHost = activeTarget.closest<HTMLElement>("[data-editor-section], [data-workspace-group]");
    const clipRect = clipHost?.getBoundingClientRect();
    const left = clipRect ? Math.max(rawRect.left, clipRect.left) : rawRect.left;
    const right = clipRect ? Math.min(rawRect.right, clipRect.right) : rawRect.right;
    const top = clipRect ? Math.max(rawRect.top, clipRect.top) : rawRect.top;
    const bottom = clipRect ? Math.min(rawRect.bottom, clipRect.bottom) : rawRect.bottom;
    const rect = { left, right, top, bottom, width: right - left, height: bottom - top };
    if (rect.width <= 0 || rect.height <= 0) {
      setVisible(false, true);
      return;
    }

    const canY = isScrollableY(activeTarget, win);
    const canX = isScrollableX(activeTarget, win);

    if (canY) {
      const trackHeight = Math.max(0, rect.height - TRACK_PADDING * 2 - (canX ? 10 : 0));
      const ratio = activeTarget.clientHeight / activeTarget.scrollHeight;
      const thumbHeight = Math.max(MIN_THUMB_SIZE, Math.min(trackHeight, Math.round(trackHeight * ratio)));
      const maxScroll = Math.max(1, activeTarget.scrollHeight - activeTarget.clientHeight);
      const maxOffset = Math.max(0, trackHeight - thumbHeight);
      const offset = (activeTarget.scrollTop / maxScroll) * maxOffset;

      vTrack.style.top = `${Math.round(rect.top + TRACK_PADDING)}px`;
      vTrack.style.left = `${Math.round(rect.right - 12)}px`;
      vTrack.style.height = `${Math.round(trackHeight)}px`;
      vThumb.style.height = `${thumbHeight}px`;
      vThumb.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0)`;
      if (visible) vTrack.classList.add("is-visible");
    } else {
      vTrack.classList.remove("is-visible");
    }

    if (canX) {
      const trackWidth = Math.max(0, rect.width - TRACK_PADDING * 2 - (canY ? 10 : 0));
      const ratio = activeTarget.clientWidth / activeTarget.scrollWidth;
      const thumbWidth = Math.max(MIN_THUMB_SIZE, Math.min(trackWidth, Math.round(trackWidth * ratio)));
      const maxScroll = Math.max(1, activeTarget.scrollWidth - activeTarget.clientWidth);
      const maxOffset = Math.max(0, trackWidth - thumbWidth);
      const offset = (activeTarget.scrollLeft / maxScroll) * maxOffset;

      hTrack.style.left = `${Math.round(rect.left + TRACK_PADDING)}px`;
      hTrack.style.top = `${Math.round(rect.bottom - 12)}px`;
      hTrack.style.width = `${Math.round(trackWidth)}px`;
      hThumb.style.width = `${thumbWidth}px`;
      hThumb.style.transform = `translate3d(${offset.toFixed(1)}px, 0, 0)`;
      if (visible) hTrack.classList.add("is-visible");
    } else {
      hTrack.classList.remove("is-visible");
    }

    if (!canY && !canX) setVisible(false);
  };

  const requestSync = () => {
    if (rafId !== null) return;
    rafId = win.requestAnimationFrame(() => {
      rafId = null;
      syncGeometry();
    });
  };

  const resizeObserver = typeof ResizeObserver !== "undefined"
    ? new ResizeObserver(() => {
      if (visible && activeTarget) requestSync();
    })
    : null;

  const activateTarget = (target: HTMLElement) => {
    clearHideTimer();
    if (activeTarget !== target) {
      resizeObserver?.disconnect();
      activeTarget = target;
      resizeObserver?.observe(target);
      const group = target.closest<HTMLElement>("[data-workspace-group]");
      if (group && group !== target) resizeObserver?.observe(group);
    }
    visible = true;
    syncGeometry();
  };

  const isPointInVisibleTrack = (track: HTMLElement, x: number, y: number) => {
    if (!track.classList.contains("is-visible")) return false;
    const rect = track.getBoundingClientRect();
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  };

  const onPointerMove = (event: PointerEvent) => {
    if (dragState) {
      const delta = (dragState.axis === "y" ? event.clientY : event.clientX) - dragState.startPos;
      if (dragState.maxThumbOffset > 0) {
        const nextScroll = dragState.startScroll + (delta / dragState.maxThumbOffset) * dragState.maxScroll;
        if (dragState.axis === "y") dragState.target.scrollTop = nextScroll;
        else dragState.target.scrollLeft = nextScroll;
      }
      requestSync();
      return;
    }
    pendingPointer = { x: event.clientX, y: event.clientY };
    if (moveRafId !== null) return;
    moveRafId = win.requestAnimationFrame(() => {
      moveRafId = null;
      const point = pendingPointer;
      if (!point || dragState) return;
      if (hoveringTrack) {
        if (
          isPointInVisibleTrack(vTrack, point.x, point.y) ||
          isPointInVisibleTrack(hTrack, point.x, point.y)
        ) {
          return;
        }
        hoveringTrack = false;
      }
      const hit = doc.elementFromPoint(point.x, point.y);
      if (hit instanceof HTMLElement && hit.dataset.mdOsbOverlay) return;
      const container = findScrollContainer(hit, doc, win);
      if (container) {
        activateTarget(container);
      } else {
        scheduleHide(LEAVE_HIDE_DELAY);
      }
    });
  };

  const onScroll = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.matches(IGNORE_SELECTOR)) return;
    if (isHiddenByAncestor(target, win)) return;
    if (!isScrollableY(target, win) && !isScrollableX(target, win)) return;
    activateTarget(target);
    scheduleHide(SCROLL_HIDE_DELAY);
  };

  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey && visible && !dragState) {
      setVisible(false, true);
    }
  };

  const onZoomSettled = () => {
    if (activeTarget && activeTarget.isConnected && !activeTarget.closest(".dock-host-inactive")) {
      requestSync();
    }
  };

  const onDockReparent = () => {
    clearHideTimer();
    if (rafId !== null) {
      win.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (activeTarget && (!activeTarget.isConnected || isHiddenByAncestor(activeTarget, win))) {
      activeTarget = null;
      resizeObserver?.disconnect();
    }
    if (!dragState) setVisible(false, true);
  };

  const onDocumentLeave = () => {
    if (!dragState && !hoveringTrack) scheduleHide(LEAVE_HIDE_DELAY);
  };

  const onTrackEnter = () => {
    hoveringTrack = true;
    clearHideTimer();
  };

  const onTrackLeave = () => {
    hoveringTrack = false;
    if (!dragState) scheduleHide(LEAVE_HIDE_DELAY);
  };

  const onThumbPointerDown = (axis: "y" | "x", track: HTMLElement, thumb: HTMLElement) => (event: PointerEvent) => {
    if (event.button !== 0 || !activeTarget) return;
    event.preventDefault();
    event.stopPropagation();

    const target = activeTarget;
    const trackRect = track.getBoundingClientRect();
    const thumbRect = thumb.getBoundingClientRect();
    const maxScroll = axis === "y"
      ? target.scrollHeight - target.clientHeight
      : target.scrollWidth - target.clientWidth;
    const maxThumbOffset = axis === "y"
      ? trackRect.height - thumbRect.height
      : trackRect.width - thumbRect.width;

    // Click on track outside thumb jumps directly to that position.
    if (event.target === track && maxThumbOffset > 0) {
      const clickPos = axis === "y"
        ? event.clientY - trackRect.top - thumbRect.height / 2
        : event.clientX - trackRect.left - thumbRect.width / 2;
      const ratio = Math.max(0, Math.min(1, clickPos / maxThumbOffset));
      if (axis === "y") target.scrollTop = ratio * maxScroll;
      else target.scrollLeft = ratio * maxScroll;
      syncGeometry();
    }

    dragState = {
      axis,
      target,
      startPos: axis === "y" ? event.clientY : event.clientX,
      startScroll: axis === "y" ? target.scrollTop : target.scrollLeft,
      maxScroll: Math.max(1, maxScroll),
      maxThumbOffset,
      pointerId: event.pointerId,
    };
    track.classList.add("is-dragging");
    doc.body.style.userSelect = "none";
    win.addEventListener("pointerup", onPointerUp, true);
    win.addEventListener("pointercancel", onPointerUp, true);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    dragState = null;
    vTrack.classList.remove("is-dragging");
    hTrack.classList.remove("is-dragging");
    doc.body.style.userSelect = "";
    win.removeEventListener("pointerup", onPointerUp, true);
    win.removeEventListener("pointercancel", onPointerUp, true);
    if (!hoveringTrack) scheduleHide(SCROLL_HIDE_DELAY);
  };

  const onResize = () => {
    if (visible && activeTarget) requestSync();
  };

  const onTransitionEnd = (event: TransitionEvent) => {
    if (visible && activeTarget && (event.propertyName === "width" || event.propertyName === "flex-grow" || event.propertyName === "transform")) {
      requestSync();
    }
  };

  const onVDown = onThumbPointerDown("y", vTrack, vThumb);
  const onHDown = onThumbPointerDown("x", hTrack, hThumb);

  win.addEventListener("pointermove", onPointerMove, { passive: true });
  win.addEventListener("wheel", onWheel, { passive: true, capture: true });
  win.addEventListener("scroll", onScroll, true);
  win.addEventListener("resize", onResize);
  win.addEventListener("transitionend", onTransitionEnd, true);
  doc.addEventListener("md-dock-reparent", onDockReparent, true);
  doc.addEventListener("pagella-zoom-settled", onZoomSettled, true);
  doc.documentElement.addEventListener("pointerleave", onDocumentLeave);
  vTrack.addEventListener("pointerenter", onTrackEnter);
  vTrack.addEventListener("pointerleave", onTrackLeave);
  vTrack.addEventListener("pointerdown", onVDown);
  hTrack.addEventListener("pointerenter", onTrackEnter);
  hTrack.addEventListener("pointerleave", onTrackLeave);
  hTrack.addEventListener("pointerdown", onHDown);

  return () => {
    clearHideTimer();
    resizeObserver?.disconnect();
    if (rafId !== null) win.cancelAnimationFrame(rafId);
    if (moveRafId !== null) win.cancelAnimationFrame(moveRafId);
    win.removeEventListener("pointermove", onPointerMove);
    win.removeEventListener("wheel", onWheel, true);
    win.removeEventListener("scroll", onScroll, true);
    win.removeEventListener("resize", onResize);
    win.removeEventListener("transitionend", onTransitionEnd, true);
    doc.removeEventListener("md-dock-reparent", onDockReparent, true);
    doc.removeEventListener("pagella-zoom-settled", onZoomSettled, true);
    win.removeEventListener("pointerup", onPointerUp, true);
    win.removeEventListener("pointercancel", onPointerUp, true);
    doc.documentElement.removeEventListener("pointerleave", onDocumentLeave);
    vTrack.removeEventListener("pointerenter", onTrackEnter);
    vTrack.removeEventListener("pointerleave", onTrackLeave);
    vTrack.removeEventListener("pointerdown", onVDown);
    hTrack.removeEventListener("pointerenter", onTrackEnter);
    hTrack.removeEventListener("pointerleave", onTrackLeave);
    hTrack.removeEventListener("pointerdown", onHDown);
    doc.body.style.userSelect = "";
    layer.remove();
  };
}
