const SHOW_DELAY = 360;
const WARM_DELAY = 60;
const WARM_WINDOW = 400;
const VIEWPORT_PAD = 8;
const OFFSET = 8;

function asDomNode(value: unknown): Node | null {
  if (!value || typeof value !== "object") return null;
  const node = value as Node;
  return typeof node.nodeType === "number" ? node : null;
}

export function resolveTooltipElement(start: EventTarget | null): HTMLElement | null {
  const node = asDomNode(start);
  if (!node) return null;
  if (node.nodeType === 1) return node as HTMLElement;
  const parent = node.parentElement;
  return parent && parent.nodeType === 1 ? parent : null;
}

function findTooltipTarget(start: EventTarget | null, doc: Document): HTMLElement | null {
  let node: HTMLElement | null = resolveTooltipElement(start);
  while (node && node !== doc.body && node !== doc.documentElement) {
    if (node.dataset.mdTooltipIgnore !== undefined) return null;
    const text = node.getAttribute("title") ?? node.dataset.mdTooltip;
    if (text && text.trim()) return node;
    node = node.parentElement;
  }
  return null;
}

export function installTooltips(doc: Document = document): () => void {
  const win = doc?.defaultView;
  if (!doc || !win) return () => {};

  const el = doc.createElement("div");
  el.className = "md-tooltip";
  el.setAttribute("role", "tooltip");
  el.dataset.mdTooltipIgnore = "true";
  doc.body.appendChild(el);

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
    let node: HTMLElement | null = resolveTooltipElement(start);
    while (node && node !== doc.body && node !== doc.documentElement) {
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
      win.clearTimeout(showTimer);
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
    const vw = win.innerWidth;
    const vh = win.innerHeight;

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
    const target = findTooltipTarget(event.target, doc);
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
      showTimer = win.setTimeout(() => {
        showTimer = null;
        if (currentTarget === target) show(target);
      }, WARM_DELAY);
    } else {
      showTimer = win.setTimeout(() => {
        showTimer = null;
        if (currentTarget === target) show(target);
      }, SHOW_DELAY);
    }
  };

  const onPointerOut = (event: PointerEvent) => {
    if (!currentTarget) return;
    const related = asDomNode(event.relatedTarget);
    if (related) {
      try {
        if (currentTarget.contains(related)) return;
      } catch {}
    }
    hide();
  };

  const onDismiss = () => hide();

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") hide();
  };

  doc.addEventListener("pointerover", onPointerOver, true);
  doc.addEventListener("pointerout", onPointerOut, true);
  doc.addEventListener("pointerdown", onDismiss, true);
  doc.addEventListener("scroll", onDismiss, true);
  doc.addEventListener("keydown", onKeyDown, true);
  win.addEventListener("blur", onDismiss);
  win.addEventListener("resize", onDismiss);
  doc.documentElement.addEventListener("pointerleave", onDismiss);

  return () => {
    hide();
    doc.removeEventListener("pointerover", onPointerOver, true);
    doc.removeEventListener("pointerout", onPointerOut, true);
    doc.removeEventListener("pointerdown", onDismiss, true);
    doc.removeEventListener("scroll", onDismiss, true);
    doc.removeEventListener("keydown", onKeyDown, true);
    win.removeEventListener("blur", onDismiss);
    win.removeEventListener("resize", onDismiss);
    doc.documentElement.removeEventListener("pointerleave", onDismiss);
    el.remove();
  };
}
