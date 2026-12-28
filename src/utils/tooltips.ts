const SHOW_DELAY = 360;
const WARM_DELAY = 60;
const WARM_WINDOW = 400;
const VIEWPORT_PAD = 8;
const OFFSET = 8;

function findTooltipTarget(start: EventTarget | null): HTMLElement | null {
  let node: HTMLElement | null =
    start instanceof HTMLElement
      ? start
      : start instanceof Node
        ? start.parentElement
        : null;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node.dataset.mdTooltipIgnore !== undefined) return null;
    const text = node.getAttribute("title") ?? node.dataset.mdTooltip;
    if (text && text.trim()) return node;
    node = node.parentElement;
  }
  return null;
}

export function installTooltips(): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") return () => {};

  const el = document.createElement("div");
  el.className = "md-tooltip";
  el.setAttribute("role", "tooltip");
  el.dataset.mdTooltipIgnore = "true";
  document.body.appendChild(el);

  let currentTarget: HTMLElement | null = null;
  let suppressedAncestors: HTMLElement[] = [];
  let visible = false;
  let lastHiddenAt = 0;
  let showTimer: number | null = null;

  const restoreAllNativeTitles = () => {
    for (const node of suppressedAncestors) {
      if (node.dataset.mdTooltip !== undefined && !node.hasAttribute("title")) {
        node.setAttribute("title", node.dataset.mdTooltip);
      }
      delete node.dataset.mdTooltip;
    }
    suppressedAncestors = [];
  };

  const suppressAncestorTitles = (start: EventTarget | null) => {
    let node: HTMLElement | null =
      start instanceof HTMLElement
        ? start
        : start instanceof Node
          ? start.parentElement
          : null;
    while (node && node !== document.body && node !== document.documentElement) {
      const title = node.getAttribute("title");
      if (title !== null) {
        node.dataset.mdTooltip = title;
        node.removeAttribute("title");
        suppressedAncestors.push(node);
      }
      node = node.parentElement;
    }
  };

  const clearShowTimer = () => {
    if (showTimer !== null) {
      window.clearTimeout(showTimer);
      showTimer = null;
    }
  };

  const hide = () => {
    clearShowTimer();
    if (visible) {
      visible = false;
      lastHiddenAt = performance.now();
      el.classList.remove("is-visible");
    }
    restoreAllNativeTitles();
    currentTarget = null;
  };

  const positionFor = (target: HTMLElement) => {
    const rect = target.getBoundingClientRect();
    const tipRect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Elements inside the left activity rail pop cleanly to the right.
    const inLeftRail = Boolean(target.closest('[data-activity-rail="true"]'));
    let left: number;
    let top: number;

    if (inLeftRail) {
      left = rect.right + OFFSET;
      top = rect.top + (rect.height - tipRect.height) / 2;
      if (left + tipRect.width > vw - VIEWPORT_PAD) {
        left = rect.left - tipRect.width - OFFSET;
      }
    } else {
      left = rect.left + (rect.width - tipRect.width) / 2;
      const prefersBelow = rect.top < tipRect.height + OFFSET + VIEWPORT_PAD;
      top = prefersBelow ? rect.bottom + OFFSET : rect.top - tipRect.height - OFFSET;
      if (top + tipRect.height > vh - VIEWPORT_PAD) {
        top = rect.top - tipRect.height - OFFSET;
      }
    }

    left = Math.max(VIEWPORT_PAD, Math.min(left, vw - tipRect.width - VIEWPORT_PAD));
    top = Math.max(VIEWPORT_PAD, Math.min(top, vh - tipRect.height - VIEWPORT_PAD));

    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  };

  const show = (target: HTMLElement) => {
    if (!target.isConnected) {
      hide();
      return;
    }
    const text = (target.dataset.mdTooltip ?? target.getAttribute("title") ?? "").trim();
    if (!text) {
      hide();
      return;
    }
    el.textContent = text;
    // Measure cleanly before flipping to visible.
    el.style.left = "0px";
    el.style.top = "0px";
    positionFor(target);
    visible = true;
    el.classList.add("is-visible");
  };

  const onPointerOver = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    const target = findTooltipTarget(event.target);
    if (!target) {
      hide();
      return;
    }
    if (target === currentTarget) return;

    restoreAllNativeTitles();
    currentTarget = target;
    suppressAncestorTitles(event.target);
    clearShowTimer();

    const isWarm = visible || performance.now() - lastHiddenAt < WARM_WINDOW;
    if (isWarm) {
      showTimer = window.setTimeout(() => {
        showTimer = null;
        if (currentTarget === target) show(target);
      }, WARM_DELAY);
    } else {
      showTimer = window.setTimeout(() => {
        showTimer = null;
        if (currentTarget === target) show(target);
      }, SHOW_DELAY);
    }
  };

  const onPointerOut = (event: PointerEvent) => {
    if (!currentTarget) return;
    const related = event.relatedTarget;
    if (related instanceof Node && currentTarget.contains(related)) return;
    hide();
  };

  const onDismiss = () => hide();

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") hide();
  };

  document.addEventListener("pointerover", onPointerOver, true);
  document.addEventListener("pointerout", onPointerOut, true);
  document.addEventListener("pointerdown", onDismiss, true);
  document.addEventListener("scroll", onDismiss, true);
  document.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("blur", onDismiss);
  window.addEventListener("resize", onDismiss);
  document.documentElement.addEventListener("pointerleave", onDismiss);

  return () => {
    hide();
    document.removeEventListener("pointerover", onPointerOver, true);
    document.removeEventListener("pointerout", onPointerOut, true);
    document.removeEventListener("pointerdown", onDismiss, true);
    document.removeEventListener("scroll", onDismiss, true);
    document.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("blur", onDismiss);
    window.removeEventListener("resize", onDismiss);
    document.documentElement.removeEventListener("pointerleave", onDismiss);
    el.remove();
  };
}
