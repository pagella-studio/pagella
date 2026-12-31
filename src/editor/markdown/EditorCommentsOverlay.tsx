import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { EditorView } from "@codemirror/view";
import { MessageSquare, Trash2 } from "lucide-react";
import { useI18n } from "../../i18n";
import { isLayoutComment, parseHtmlComments, type MarkdownComment } from "../../utils/markdownComments";
import { COMMENT_FOCUS_EVENT, deleteMarkdownComment, sanitizeCommentContent, updateMarkdownComment } from "./commentEditing";
import { layoutCommentCards, type CommentAnchorPosition, type CommentCardLayout } from "./commentLayout";
import { PAPER_CHANGE_EVENT } from "./liveEditing";

const WHEEL_BURST_FRAMES = 24;
const EDGE_MARGIN = 8;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

interface ActiveState {
  anchor: number | null;
  cardHover: number | null;
  cardFocus: number | null;
  drag: number | null;
}

function sameComments(a: readonly MarkdownComment[], b: readonly MarkdownComment[]): boolean {
  return a.length === b.length && a.every((comment, index) => {
    const other = b[index];
    return comment.from === other.from && comment.to === other.to &&
      comment.contentFrom === other.contentFrom && comment.contentTo === other.contentTo &&
      comment.content === other.content && comment.lineFrom === other.lineFrom &&
      comment.lineTo === other.lineTo && comment.standalone === other.standalone;
  });
}

function sameLayout(a: readonly CommentCardLayout[], b: readonly CommentCardLayout[]): boolean {
  return a.length === b.length && a.every((card, index) => {
    const other = b[index];
    return card.from === other.from && card.kind === other.kind && card.side === other.side && card.left === other.left &&
      card.top === other.top && card.width === other.width && card.height === other.height &&
      card.anchorY === other.anchorY && card.barX === other.barX && card.barBottom === other.barBottom &&
      card.elbowY === other.elbowY && card.iconLeft === other.iconLeft &&
      card.iconTop === other.iconTop && card.iconSize === other.iconSize;
  });
}

function CommentCard({ comment, viewRef, style, active, offset, onHoverChange, onFocusChange, onDragChange, onOffsetChange, registerRef }: {
  comment: MarkdownComment;
  viewRef: RefObject<EditorView | null>;
  style: CSSProperties;
  active: boolean;
  offset: { dx: number; dy: number } | undefined;
  onHoverChange: (hover: boolean) => void;
  onFocusChange: (focused: boolean) => void;
  onDragChange: (from: number, dragging: boolean) => void;
  onOffsetChange: (from: number, dx: number, dy: number) => void;
  registerRef: (from: number, element: HTMLElement | null) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(comment.content);
  const [dragging, setDragging] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const focusedRef = useRef(false);
  const lastSentRef = useRef<string | null>(null);
  const lastSizedRef = useRef<{ draft: string; width: number } | null>(null);
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startDx: number;
    startDy: number;
    captureTarget: HTMLElement;
    previousUserSelect: string;
  } | null>(null);

  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    const width = element.clientWidth;
    const lastSized = lastSizedRef.current;
    if (lastSized?.draft === draft && lastSized.width === width) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
    lastSizedRef.current = { draft, width };
  });

  useEffect(() => {
    if (!focusedRef.current) {
      lastSentRef.current = comment.content;
      setDraft(comment.content);
    }
  }, [comment.content]);

  useEffect(() => () => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    drag.captureTarget.ownerDocument.body.style.userSelect = drag.previousUserSelect;
    onDragChange(comment.from, false);
  }, [comment.from, onDragChange]);

  const setCardRef = useCallback((element: HTMLElement | null) => {
    registerRef(comment.from, element);
  }, [registerRef, comment.from]);

  const changeDraft = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const next = event.target.value;
    setDraft(next);
    const view = viewRef.current;
    if (!view) return;
    if (updateMarkdownComment(view, comment, next)) {
      lastSentRef.current = next;
      return;
    }
    // Fast input can outrun the animation-frame reparse. Re-locate the same
    // comment only when the document holds the content this card last wrote.
    const sent = lastSentRef.current;
    if (sent === null) return;
    const fresh = parseHtmlComments(view.state.doc.toString())
      .find(item => item.from === comment.from && !isLayoutComment(item));
    if (fresh && fresh.content === sanitizeCommentContent(sent).trim() &&
      updateMarkdownComment(view, fresh, next)) {
      lastSentRef.current = next;
    }
  };

  const beginDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !event.isPrimary || dragRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    const captureTarget = event.currentTarget;
    try { captureTarget.setPointerCapture(event.pointerId); } catch { /* capture is best-effort */ }
    const current = offsetRef.current ?? { dx: 0, dy: 0 };
    const ownerBody = captureTarget.ownerDocument.body;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startDx: current.dx,
      startDy: current.dy,
      captureTarget,
      previousUserSelect: ownerBody.style.userSelect,
    };
    ownerBody.style.userSelect = "none";
    setDragging(true);
    onDragChange(comment.from, true);
  };

  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    onOffsetChange(
      comment.from,
      drag.startDx + event.clientX - drag.startX,
      drag.startDy + event.clientY - drag.startY,
    );
  };

  const endDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    if (drag.captureTarget.hasPointerCapture?.(event.pointerId)) {
      try { drag.captureTarget.releasePointerCapture(event.pointerId); } catch { /* already released */ }
    }
    drag.captureTarget.ownerDocument.body.style.userSelect = drag.previousUserSelect;
    setDragging(false);
    onDragChange(comment.from, false);
  };

  const onCardPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    const target = event.target as Element | null;
    if (target?.closest?.("textarea, button, input, a, [role='button']")) return;
    beginDrag(event);
  };

  return (
    <aside
      ref={setCardRef}
      data-comment-card={comment.from}
      aria-label={t("editor.comment.region")}
      style={{ ...style, zIndex: dragging ? 2 : undefined }}
      className={`pointer-events-auto absolute flex flex-col rounded-(--pagella-radius-md) border bg-(--surface-0) px-2.5 py-2 shadow-(--pagella-panel-shadow) transition-colors focus-within:border-(--pagella-accent) ${
        active ? "border-(--pagella-accent)" : "border-(--border-subtle)"
      } ${dragging ? "cursor-grabbing select-none" : "cursor-grab"}`}
      onPointerEnter={() => onHoverChange(true)}
      onPointerLeave={() => onHoverChange(false)}
      onPointerDown={onCardPointerDown}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onFocusCapture={() => onFocusChange(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onFocusChange(false);
      }}
    >
      <textarea
        ref={textareaRef}
        rows={1}
        value={draft}
        aria-label={t("editor.comment.content")}
        placeholder={t("editor.comment.placeholder")}
        style={{ maxHeight: "min(38vh, 320px)" }}
        className="w-full cursor-text resize-none overflow-y-auto border-0 bg-transparent p-0 pr-5 text-[12.5px] leading-[1.6] text-(--text-primary) outline-none placeholder:text-(--text-muted)"
        onChange={changeDraft}
        onFocus={() => { focusedRef.current = true; }}
        onBlur={() => { focusedRef.current = false; }}
      />
      <button
        type="button"
        aria-label={t("editor.comment.delete")}
        title={t("editor.comment.delete")}
        className="absolute right-1.5 top-1.5 inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-(--pagella-radius-sm) text-(--text-muted) transition-colors hover:bg-(--pagella-danger-fill) hover:text-(--pagella-danger) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent)"
        onClick={() => {
          const view = viewRef.current;
          if (view) deleteMarkdownComment(view, comment);
        }}
      >
        <Trash2 size={13} aria-hidden="true" />
      </button>
    </aside>
  );
}

export function EditorCommentsOverlay() {
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [comments, setComments] = useState<MarkdownComment[]>([]);
  const [layout, setLayout] = useState<CommentCardLayout[]>([]);
  const [offsets, setOffsets] = useState<Record<number, { dx: number; dy: number }>>({});
  const [hostBox, setHostBox] = useState({ width: 0, height: 0 });
  const [active, setActive] = useState<ActiveState>({ anchor: null, cardHover: null, cardFocus: null, drag: null });
  const commentsRef = useRef<MarkdownComment[]>([]);
  const layoutRef = useRef<CommentCardLayout[]>([]);
  const hostBoxRef = useRef({ width: 0, height: 0 });
  const hostBoxStateRef = useRef({ width: 0, height: 0 });
  const cardRefs = useRef(new Map<number, HTMLElement>());
  const activeFrom = active.drag ?? active.cardHover ?? active.anchor ?? active.cardFocus;
  const activeFromRef = useRef<number | null>(activeFrom);
  activeFromRef.current = activeFrom;
  const requestMeasureRef = useRef<(frames: number) => void>(() => {});
  const pendingFocusRef = useRef<number | null>(null);

  const registerCard = useCallback((from: number, element: HTMLElement | null) => {
    if (element) cardRefs.current.set(from, element);
    else cardRefs.current.delete(from);
  }, []);

  const updateOffset = useCallback((from: number, dx: number, dy: number) => {
    const card = layoutRef.current.find(item => item.from === from);
    if (!card) return;
    const host = hostBoxRef.current;
    const maxLeft = Math.max(EDGE_MARGIN, host.width - card.width - EDGE_MARGIN);
    const maxTop = Math.max(EDGE_MARGIN, host.height - card.height - EDGE_MARGIN);
    const nextDx = clamp(dx, EDGE_MARGIN - card.left, maxLeft - card.left);
    const nextDy = clamp(dy, EDGE_MARGIN - card.top, maxTop - card.top);
    setOffsets(previous => {
      const current = previous[from];
      if (current && Math.abs(current.dx - nextDx) < 0.01 && Math.abs(current.dy - nextDy) < 0.01) return previous;
      return { ...previous, [from]: { dx: nextDx, dy: nextDy } };
    });
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const viewWindow = host.ownerDocument.defaultView;
    if (!viewWindow) return;
    const win: Window = viewWindow;
    const wheelHost = host.parentElement ?? host;
    let rafId: number | null = null;
    let dirtyFrames = 0;
    let stopped = false;
    let retryTimer: number | null = null;
    let lastDoc: EditorView["state"]["doc"] | null = null;
    let boundView: EditorView | null = null;
    let heights = new Map<number, number>();

    const applyActive = () => {
      if (!boundView) return;
      const activeNow = activeFromRef.current;
      for (const element of boundView.dom.querySelectorAll<HTMLElement>(".pg-comment-mark[data-comment-from]")) {
        if (activeNow !== null && element.getAttribute("data-comment-from") === String(activeNow)) {
          if (element.getAttribute("data-comment-active") !== "true") {
            element.setAttribute("data-comment-active", "true");
          }
        } else if (element.hasAttribute("data-comment-active")) {
          element.removeAttribute("data-comment-active");
        }
      }
    };
    const onPointerOver = (event: PointerEvent) => {
      const target = event.target as Element | null;
      const mark = target?.closest?.<HTMLElement>(".pg-comment-mark[data-comment-from]");
      if (!mark || !boundView?.dom.contains(mark)) return;
      const from = Number(mark.getAttribute("data-comment-from"));
      if (!Number.isFinite(from)) return;
      setActive(previous => previous.anchor === from ? previous : { ...previous, anchor: from });
    };
    const onPointerOut = (event: PointerEvent) => {
      const target = event.target as Element | null;
      const mark = target?.closest?.<HTMLElement>(".pg-comment-mark[data-comment-from]");
      if (!mark || !boundView?.dom.contains(mark)) return;
      const related = event.relatedTarget as Node | null;
      if (related && mark.contains(related)) return;
      setActive(previous => previous.anchor === null ? previous : { ...previous, anchor: null });
    };
    const onCommentFocusRequest = (event: Event) => {
      const detail = (event as CustomEvent<{ from?: number }>).detail;
      if (typeof detail?.from === "number" && Number.isFinite(detail.from)) {
        pendingFocusRef.current = detail.from;
      }
    };
    function onChange() { schedule(2); }
    function onScroll() { schedule(2); }
    function onWheel() { schedule(WHEEL_BURST_FRAMES); }
    function onResize() { schedule(2); }

    function unbind() {
      if (!boundView) return;
      boundView.dom.removeEventListener(PAPER_CHANGE_EVENT, onChange);
      boundView.scrollDOM.removeEventListener("scroll", onScroll);
      boundView.dom.removeEventListener("pointerover", onPointerOver);
      boundView.dom.removeEventListener("pointerout", onPointerOut);
      boundView.dom.removeEventListener(COMMENT_FOCUS_EVENT, onCommentFocusRequest);
      for (const element of boundView.dom.querySelectorAll<HTMLElement>(".pg-comment-mark[data-comment-active]")) {
        element.removeAttribute("data-comment-active");
      }
      boundView = null;
      viewRef.current = null;
    }

    function schedule(frames: number) {
      if (stopped) return;
      dirtyFrames = Math.max(dirtyFrames, frames);
      if (rafId === null) rafId = win.requestAnimationFrame(runTick);
    }
    requestMeasureRef.current = schedule;

    function scheduleRetry() {
      if (stopped || retryTimer !== null) return;
      retryTimer = win.setTimeout(() => {
        retryTimer = null;
        if (stopped) return;
        if (bindView()) schedule(2);
        else scheduleRetry();
      }, 250);
    }

    function findView(): EditorView | null {
      const root = hostRef.current?.parentElement?.querySelector<HTMLElement>(".cm-editor.pg-live") ?? null;
      return root ? EditorView.findFromDOM(root) : null;
    }

    function bindView(): boolean {
      const view = findView();
      if (!view) return false;
      if (retryTimer !== null) {
        win.clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (boundView !== view) {
        unbind();
        boundView = view;
        viewRef.current = view;
        view.dom.addEventListener(PAPER_CHANGE_EVENT, onChange);
        view.scrollDOM.addEventListener("scroll", onScroll, { passive: true });
        view.dom.addEventListener("pointerover", onPointerOver);
        view.dom.addEventListener("pointerout", onPointerOut);
        view.dom.addEventListener(COMMENT_FOCUS_EVENT, onCommentFocusRequest);
      }
      return true;
    }

    function clearMissing() {
      viewRef.current = null;
      unbind();
      lastDoc = null;
      heights = new Map();
      if (commentsRef.current.length) {
        commentsRef.current = [];
        setComments([]);
      }
      if (layoutRef.current.length) {
        layoutRef.current = [];
        setLayout([]);
      }
      setActive(previous => previous.anchor === null && previous.cardHover === null &&
        previous.cardFocus === null && previous.drag === null
        ? previous
        : { anchor: null, cardHover: null, cardFocus: null, drag: null });
      scheduleRetry();
    }

    function measure(): boolean {
      const hostElement = hostRef.current;
      if (!hostElement) return false;
      if (!bindView()) {
        clearMissing();
        return false;
      }
      const view = boundView!;
      let changed = false;
      if (view.state.doc !== lastDoc) {
        lastDoc = view.state.doc;
        const next = parseHtmlComments(view.state.doc.toString()).filter(comment => !isLayoutComment(comment));
        if (!sameComments(commentsRef.current, next)) {
          commentsRef.current = next;
          setComments(next);
          changed = true;
          const live = new Set(next.map(comment => comment.from));
          for (const from of [...heights.keys()]) {
            if (!live.has(from)) heights.delete(from);
          }
          setOffsets(previous => {
            const keys = Object.keys(previous);
            if (keys.every(key => live.has(Number(key)))) return previous;
            const pruned: Record<number, { dx: number; dy: number }> = {};
            for (const key of keys) {
              const numeric = Number(key);
              if (live.has(numeric)) pruned[numeric] = previous[numeric];
            }
            return pruned;
          });
        }
      }

      const current = commentsRef.current;
      if (!current.length) {
        if (layoutRef.current.length) {
          layoutRef.current = [];
          setLayout([]);
          changed = true;
        }
        applyActive();
        return changed;
      }

      const hostRect = hostElement.getBoundingClientRect();
      if (!hostRect.width || !hostRect.height) return changed;
      const nextBox = { width: hostRect.width, height: hostRect.height };
      hostBoxRef.current = nextBox;
      if (hostBoxStateRef.current.width !== nextBox.width || hostBoxStateRef.current.height !== nextBox.height) {
        hostBoxStateRef.current = nextBox;
        setHostBox(nextBox);
      }
      const root = view.dom;
      const paper = root.querySelector<HTMLElement>(".cm-content");
      const paperRect = paper?.getBoundingClientRect();
      const paperLeft = (paperRect?.left ?? hostRect.left) - hostRect.left;
      const paperRight = (paperRect?.right ?? hostRect.right) - hostRect.left;
      const paperScale = paper && paperRect && paper.offsetWidth > 0 ? paperRect.width / paper.offsetWidth : 1;
      const paddingRight = paper ? parseFloat(win.getComputedStyle(paper).paddingRight) || 0 : 0;
      const textRight = paperRight - paddingRight * paperScale;
      const paddingLeft = paper ? parseFloat(win.getComputedStyle(paper).paddingLeft) || 0 : 0;
      const textLeft = paperLeft + paddingLeft * paperScale;
      const anchors: CommentAnchorPosition[] = [];

      for (const element of root.querySelectorAll<HTMLElement>(".pg-comment-mark[data-comment-from]")) {
        const from = Number(element.getAttribute("data-comment-from"));
        if (!Number.isFinite(from)) continue;
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        if (rect.bottom <= hostRect.top || rect.top >= hostRect.bottom ||
          rect.right <= hostRect.left || rect.left >= hostRect.right) continue;
        anchors.push({
          from,
          kind: "inline",
          x: rect.left + rect.width / 2 - hostRect.left,
          top: rect.top - hostRect.top,
          bottom: rect.bottom - hostRect.top,
        });
      }
      for (const element of root.querySelectorAll<HTMLElement>(".pg-comment-gap[data-comment-gap]")) {
        const from = Number(element.getAttribute("data-comment-gap"));
        if (!Number.isFinite(from)) continue;
        const rect = element.getBoundingClientRect();
        const y = rect.top + rect.height / 2 - hostRect.top;
        if (y < -4 || y > hostRect.height + 4) continue;
        anchors.push({ from, kind: "gap", x: textRight, top: y, bottom: y });
      }

      for (const comment of current) {
        const card = cardRefs.current.get(comment.from);
        if (!card?.isConnected) continue;
        const height = card.offsetHeight;
        if (height > 0) heights.set(comment.from, height);
      }
      const nextLayout = layoutCommentCards(anchors, heights, {
        hostWidth: hostRect.width,
        hostHeight: hostRect.height,
        paperLeft,
        paperRight,
        textLeft,
        textRight,
      });
      if (!sameLayout(layoutRef.current, nextLayout)) {
        layoutRef.current = nextLayout;
        setLayout(nextLayout);
        changed = true;
      }
      applyActive();
      return changed;
    }

    function runTick() {
      rafId = null;
      if (stopped) return;
      const changed = measure();
      if (!boundView) {
        dirtyFrames = 0;
        return;
      }
      if (changed) dirtyFrames = Math.max(dirtyFrames, 2);
      if (dirtyFrames > 0) dirtyFrames--;
      if (dirtyFrames > 0) rafId = win.requestAnimationFrame(runTick);
    }

    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onResize);
    resizeObserver?.observe(host);
    wheelHost.addEventListener("wheel", onWheel, { capture: true, passive: true });
    if (bindView()) schedule(2);
    else scheduleRetry();

    return () => {
      stopped = true;
      requestMeasureRef.current = () => {};
      if (rafId !== null) {
        win.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (retryTimer !== null) {
        win.clearTimeout(retryTimer);
        retryTimer = null;
      }
      resizeObserver?.disconnect();
      wheelHost.removeEventListener("wheel", onWheel, true);
      unbind();
    };
  }, []);

  // A document edit can re-key comment cards after the last scheduled frame
  // has already run. Re-arm measurement once React has committed the new
  // cards so their measured heights replace the initial estimate.
  useEffect(() => {
    requestMeasureRef.current(2);
  }, [comments, layout]);

  useEffect(() => {
    const from = pendingFocusRef.current;
    if (from === null) return;
    const textarea = cardRefs.current.get(from)?.querySelector<HTMLTextAreaElement>("textarea");
    if (!textarea) return;
    pendingFocusRef.current = null;
    textarea.focus({ preventScroll: true });
    try {
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    } catch {
      // Selection range is unavailable for some input types; focus still holds.
    }
  }, [comments, layout]);

  useEffect(() => {
    const root = hostRef.current?.parentElement?.querySelector<HTMLElement>(".cm-editor.pg-live");
    if (!root) return;
    for (const element of root.querySelectorAll<HTMLElement>(".pg-comment-mark[data-comment-from]")) {
      const from = Number(element.getAttribute("data-comment-from"));
      if (activeFrom !== null && from === activeFrom) {
        if (element.getAttribute("data-comment-active") !== "true") {
          element.setAttribute("data-comment-active", "true");
        }
      } else if (element.hasAttribute("data-comment-active")) {
        element.removeAttribute("data-comment-active");
      }
    }
  }, [activeFrom, comments, layout]);

  useEffect(() => {
    const liveCards = new Set(layout.map(card => card.from));
    setActive(previous => {
      const next: ActiveState = {
        anchor: previous.anchor !== null && liveCards.has(previous.anchor) ? previous.anchor : null,
        cardHover: previous.cardHover !== null && liveCards.has(previous.cardHover) ? previous.cardHover : null,
        cardFocus: previous.cardFocus !== null && liveCards.has(previous.cardFocus) ? previous.cardFocus : null,
        drag: previous.drag !== null && liveCards.has(previous.drag) ? previous.drag : null,
      };
      return next.anchor === previous.anchor && next.cardHover === previous.cardHover &&
        next.cardFocus === previous.cardFocus && next.drag === previous.drag ? previous : next;
    });
  }, [layout]);

  const setCardHover = useCallback((from: number, hover: boolean) => {
    setActive(previous => {
      if (hover) return previous.cardHover === from ? previous : { ...previous, cardHover: from };
      return previous.cardHover === from ? { ...previous, cardHover: null } : previous;
    });
  }, []);
  const setCardFocus = useCallback((from: number, focused: boolean) => {
    setActive(previous => {
      if (focused) return previous.cardFocus === from ? previous : { ...previous, cardFocus: from };
      return previous.cardFocus === from ? { ...previous, cardFocus: null } : previous;
    });
  }, []);
  const setCardDrag = useCallback((from: number, dragging: boolean) => {
    setActive(previous => {
      if (dragging) return previous.drag === from ? previous : { ...previous, drag: from };
      return previous.drag === from ? { ...previous, drag: null } : previous;
    });
  }, []);

  const commentByFrom = new Map(comments.map(comment => [comment.from, comment]));
  const positionedLayout = layout.map(card => {
    const offset = offsets[card.from];
    if (!offset) return card;
    const maxLeft = Math.max(EDGE_MARGIN, hostBox.width - card.width - EDGE_MARGIN);
    const maxTop = Math.max(EDGE_MARGIN, hostBox.height - card.height - EDGE_MARGIN);
    return {
      ...card,
      left: clamp(card.left + offset.dx, EDGE_MARGIN, maxLeft),
      top: clamp(card.top + offset.dy, EDGE_MARGIN, maxTop),
    };
  });

  return (
    <div ref={hostRef} className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
        {positionedLayout.map(card => {
          if (!commentByFrom.has(card.from)) return null;
          const activeCard = activeFrom === card.from;
          const stroke = activeCard ? "var(--pagella-accent)" : "color-mix(in srgb, var(--text-muted) 55%, var(--border-subtle))";
          const strokeWidth = activeCard ? 1.6 : 1.25;
          const dir = card.side === "right" ? 1 : -1;
          const endX = card.side === "right" ? card.left : card.left + card.width;
          const endY = card.top + Math.min(24, card.height / 2);
          const startX = card.side === "right" ? card.iconLeft + card.iconSize : card.iconLeft;
          const leadEndX = card.side === "right" ? card.iconLeft : card.iconLeft + card.iconSize;
          const bend = Math.max(18, Math.abs(endX - startX) * 0.45);
          if (card.kind === "inline") {
            return (
              <g key={card.from}>
                <path
                  d={`M ${card.barX} ${card.barBottom} L ${card.barX} ${card.elbowY} L ${leadEndX} ${card.elbowY}`}
                  fill="none" stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"
                />
                <path
                  d={`M ${startX} ${card.elbowY} C ${startX + dir * bend} ${card.elbowY}, ${endX - dir * bend} ${endY}, ${endX} ${endY}`}
                  fill="none" stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round"
                />
              </g>
            );
          }
          const curveStart = startX + dir * 8;
          const gapBend = Math.max(18, Math.abs(endX - curveStart) * 0.45);
          return (
            <path
              key={card.from}
              d={`M ${startX} ${card.elbowY} L ${curveStart} ${card.elbowY} C ${curveStart + dir * gapBend} ${card.elbowY}, ${endX - dir * gapBend} ${endY}, ${endX} ${endY}`}
              fill="none" stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"
            />
          );
        })}
      </svg>
      {positionedLayout.map(card => {
        const comment = commentByFrom.get(card.from);
        if (!comment) return null;
        const activeCard = activeFrom === comment.from;
        return (
          <Fragment key={comment.from}>
            <span
              data-comment-icon={comment.from}
              aria-hidden="true"
              className={`pointer-events-none absolute inline-flex items-center justify-center rounded-(--pagella-radius-sm) transition-colors ${
                activeCard ? "text-(--pagella-accent)" : "text-(--text-secondary)"
              }`}
              style={{ left: card.iconLeft, top: card.iconTop, width: card.iconSize, height: card.iconSize }}
            >
              <MessageSquare size={12} aria-hidden="true" />
            </span>
            <CommentCard
              comment={comment}
              viewRef={viewRef}
              style={{ left: card.left, top: card.top, width: card.width }}
              active={activeCard}
              offset={offsets[comment.from]}
              onHoverChange={hover => setCardHover(comment.from, hover)}
              onFocusChange={focused => setCardFocus(comment.from, focused)}
              onDragChange={setCardDrag}
              onOffsetChange={updateOffset}
              registerRef={registerCard}
            />
          </Fragment>
        );
      })}
    </div>
  );
}
