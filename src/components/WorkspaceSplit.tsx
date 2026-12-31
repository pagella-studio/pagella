import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../i18n";

const clampPct = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

type SplitPhase = "closed" | "preparing" | "sliding" | "open" | "closing-prepare" | "closing";

function prefersReducedMotion(node: HTMLElement | null): boolean {
  const doc = node?.ownerDocument ?? document;
  const win = doc.defaultView ?? window;
  return doc.documentElement.dataset.motion === "off" ||
    Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

export function workspaceSeparatorClass(sideBySide: boolean) {
  return `relative z-10 shrink-0 touch-none bg-(--surface-2) transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-(--pagella-accent-fill) active:bg-(--pagella-accent-fill) before:content-[''] before:pointer-events-none before:absolute before:bg-(--surface-2) before:opacity-0 before:transition-opacity before:duration-200 before:ease-[cubic-bezier(0.22,1,0.36,1)] hover:before:opacity-100 active:before:opacity-100 after:content-[''] after:absolute after:z-20 ${
    sideBySide
      ? "w-px cursor-col-resize before:inset-y-0 before:-left-px before:-right-px after:inset-y-0 after:-left-[5px] after:-right-[5px] after:cursor-col-resize"
      : "h-px cursor-row-resize before:inset-x-0 before:-top-px before:-bottom-px after:inset-x-0 after:-top-[5px] after:-bottom-[5px] after:cursor-row-resize"
  }`;
}

export function WorkspaceSplit({ first, second, third, sideBySide = false, panelDivider = false, secondOpen, onSecondClosed, onCloseSecond }: {
  first: ReactNode;
  second?: ReactNode;
  third?: ReactNode;
  sideBySide?: boolean;
  panelDivider?: boolean;
  secondOpen?: boolean;
  onSecondClosed?: () => void;
  onCloseSecond?: () => void;
}) {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const firstPaneRef = useRef<HTMLDivElement>(null);
  const secondPaneRef = useRef<HTMLDivElement>(null);
  const sashRef = useRef<HTMLDivElement>(null);
  const dragRectRef = useRef<DOMRect | null>(null);
  const compositorDragRef = useRef<{ startSize: number; firstExpanded: boolean; secondExpanded: boolean } | null>(null);
  const snapCloseRef = useRef(false);
  const dragSizeRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const dragRestoreRef = useRef<(() => void) | null>(null);
  const onSecondClosedRef = useRef(onSecondClosed);
  onSecondClosedRef.current = onSecondClosed;
  const minPct = sideBySide ? 15 : 20;
  // Require dragging all the way to the top or bottom edge before closing.
  const closeEdgeThresholdPct = 2;
  const [size, setSize] = useState(50);
  const [threeSizes, setThreeSizes] = useState<[number, number, number]>([100 / 3, 100 / 3, 100 / 3]);
  const hasSecond = Boolean(second);
  const hasThird = Boolean(second && third);
  const isOpen = hasSecond && !hasThird && (secondOpen ?? true);

  // Two-pane open/close uses a compositor-only slide (VS Code / FLIP pattern):
  // keep `first` at 100% and slide `second` at its exact target size so neither
  // pane reflows during the transition.
  const [splitPhase, setSplitPhase] = useState<SplitPhase>(() => (isOpen ? "open" : "closed"));

  useLayoutEffect(() => {
    if (!hasSecond || hasThird) {
      setSplitPhase("closed");
      return;
    }
    if (isOpen) {
      setSplitPhase((prev) => {
        if (prev === "open" || prev === "sliding") return prev;
        if (prefersReducedMotion(containerRef.current)) return "open";
        if (prev === "closing" || prev === "closing-prepare") return "sliding";
        return "preparing";
      });
    } else {
      if (prefersReducedMotion(containerRef.current)) {
        setSplitPhase("closed");
        onSecondClosedRef.current?.();
        return;
      }
      setSplitPhase((prev) => {
        if (prev === "closed" || prev === "closing" || prev === "closing-prepare") return prev;
        return prev === "sliding" ? "closing" : "closing-prepare";
      });
    }
  }, [hasSecond, hasThird, isOpen]);

  useEffect(() => {
    if (splitPhase === "preparing") {
      const raf = requestAnimationFrame(() => {
        // Flush the off-screen start transform once, then launch the GPU slide.
        void secondPaneRef.current?.offsetHeight;
        setSplitPhase("sliding");
      });
      return () => cancelAnimationFrame(raf);
    }
    if (splitPhase === "sliding") {
      const timer = window.setTimeout(() => setSplitPhase("open"), 280);
      return () => window.clearTimeout(timer);
    }
    if (splitPhase === "closing-prepare") {
      const raf = requestAnimationFrame(() => {
        void secondPaneRef.current?.offsetHeight;
        setSplitPhase("closing");
      });
      return () => cancelAnimationFrame(raf);
    }
    if (splitPhase === "closing") {
      const timer = window.setTimeout(() => {
        setSplitPhase("closed");
        onSecondClosedRef.current?.();
      }, 240);
      return () => window.clearTimeout(timer);
    }
  }, [splitPhase]);

  useEffect(() => () => {
    if (dragRafRef.current !== null) cancelAnimationFrame(dragRafRef.current);
    dragRestoreRef.current?.();
  }, []);

  const applyTwoDom = (pct: number) => {
    const firstPane = firstPaneRef.current;
    const secondPane = secondPaneRef.current;
    const sash = sashRef.current;
    const drag = compositorDragRef.current;
    if (drag && !sideBySide && dragRectRef.current) {
      // Expand only the pane actually being revealed, at most once per direction,
      // keeping pointerdown at ~0ms and every pointermove frame GPU-only.
      if (pct > drag.startSize && !drag.firstExpanded && firstPane) {
        drag.firstExpanded = true;
        firstPane.style.height = "100%";
      } else if (pct < drag.startSize && !drag.secondExpanded && secondPane) {
        drag.secondExpanded = true;
        secondPane.style.height = "100%";
      }
      const yPx = (pct / 100) * dragRectRef.current.height;
      const transform = `translate3d(0, ${yPx}px, 0)`;
      if (secondPane) secondPane.style.transform = transform;
      if (sash) sash.style.transform = transform;
      return;
    }
    if (sideBySide) {
      if (firstPane) firstPane.style.width = `${pct}%`;
      if (secondPane) secondPane.style.left = `${pct}%`;
      if (sash) sash.style.left = `${pct}%`;
    } else {
      if (firstPane) firstPane.style.height = `${pct}%`;
      if (secondPane) secondPane.style.top = `${pct}%`;
      if (sash) sash.style.top = `${pct}%`;
    }
  };

  const resizeTwo = (value: number, interactive = false) => {
    const canClose = Boolean(onCloseSecond && !hasThird);
    const clamped = canClose ? clampPct(value, 0, 100) : clampPct(value, minPct, 100 - minPct);
    snapCloseRef.current = canClose && (clamped <= closeEdgeThresholdPct || clamped >= 100 - closeEdgeThresholdPct);
    if (interactive && secondPaneRef.current) {
      dragSizeRef.current = clamped;
      if (dragRafRef.current === null) {
        dragRafRef.current = requestAnimationFrame(() => {
          dragRafRef.current = null;
          if (dragSizeRef.current !== null) applyTwoDom(dragSizeRef.current);
        });
      }
      return;
    }
    setSize(clamped);
  };

  const resizeDivider = (index: 0 | 1, positionPct: number) => {
    setThreeSizes((prev) => {
      if (index === 0) {
        const pairSum = prev[0] + prev[1];
        const next0 = clampPct(positionPct, minPct, pairSum - minPct);
        return [next0, pairSum - next0, prev[2]];
      }
      const next1 = clampPct(positionPct - prev[0], minPct, 100 - prev[0] - minPct);
      return [prev[0], next1, 100 - prev[0] - next1];
    });
  };

  const nudgeDivider = (index: 0 | 1, delta: number) => {
    setThreeSizes((prev) => {
      const target = index === 0 ? prev[0] + delta : prev[0] + prev[1] + delta;
      if (index === 0) {
        const pairSum = prev[0] + prev[1];
        const next0 = clampPct(target, minPct, pairSum - minPct);
        return [next0, pairSum - next0, prev[2]];
      }
      const next1 = clampPct(target - prev[0], minPct, 100 - prev[0] - minPct);
      return [prev[0], next1, 100 - prev[0] - next1];
    });
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    // Cache container geometry once at drag start so pointermove never
    // interleaves layout reads with style writes (zero layout thrashing).
    // Never mutate document.body.style (userSelect/cursor are inherited and
    // force a full-document StyleRecalc); pointer capture + preventDefault
    // already preserve cursor and suppress text selection.
    const rect = containerRef.current?.getBoundingClientRect() ?? null;
    dragRectRef.current = rect;

    if (!sideBySide && hasSecond && !hasThird && rect && firstPaneRef.current && secondPaneRef.current && sashRef.current) {
      const startPx = (size / 100) * rect.height;
      const transform = `translate3d(0, ${startPx}px, 0)`;
      compositorDragRef.current = { startSize: size, firstExpanded: false, secondExpanded: false };
      secondPaneRef.current.style.top = "0";
      secondPaneRef.current.style.bottom = "";
      secondPaneRef.current.style.height = `${100 - size}%`;
      secondPaneRef.current.style.zIndex = "15";
      secondPaneRef.current.style.background = "var(--surface-0)";
      secondPaneRef.current.style.transform = transform;
      sashRef.current.style.top = "0";
      sashRef.current.style.transform = transform;
    }

    dragRestoreRef.current = () => {
      if (compositorDragRef.current) {
        compositorDragRef.current = null;
        if (secondPaneRef.current) {
          secondPaneRef.current.style.transform = "";
          secondPaneRef.current.style.height = "";
          secondPaneRef.current.style.bottom = "0";
          secondPaneRef.current.style.zIndex = "10";
          secondPaneRef.current.style.background = "";
        }
        if (sashRef.current) {
          sashRef.current.style.transform = "";
        }
      }
      dragRestoreRef.current = null;
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerEnd = () => {
    if (dragRafRef.current !== null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    dragRectRef.current = null;
    dragRestoreRef.current?.();
    const dragged = dragSizeRef.current;
    dragSizeRef.current = null;
    const shouldClose = snapCloseRef.current;
    snapCloseRef.current = false;
    if (shouldClose && onCloseSecond && hasSecond && !hasThird) {
      setSize(50);
      onCloseSecond();
    } else if (hasSecond && !hasThird) {
      const next = clampPct(dragged ?? size, minPct, 100 - minPct);
      applyTwoDom(next);
      setSize(next);
    }
  };

  const getPointerPct = (event: React.PointerEvent<HTMLDivElement>) => {
    const handle = event.currentTarget;
    const rect = dragRectRef.current ?? containerRef.current?.getBoundingClientRect();
    if (!rect || !handle.hasPointerCapture(event.pointerId)) return null;
    const length = sideBySide ? rect.width : rect.height;
    const position = sideBySide ? event.clientX - rect.left : event.clientY - rect.top;
    return length ? (position / length) * 100 : null;
  };

  const renderSeparator = (
    key: string,
    ariaLabel: string,
    valueNow: number,
    min: number,
    max: number,
    onPct: (pct: number) => void,
    onStep: (delta: number) => void,
    absoluteStyle?: React.CSSProperties,
    ref?: React.RefObject<HTMLDivElement | null>,
  ) => (
    <div
      key={key}
      ref={ref}
      role="separator"
      aria-label={ariaLabel}
      aria-orientation={sideBySide ? "vertical" : "horizontal"}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(valueNow)}
      tabIndex={0}
      style={absoluteStyle}
      className={panelDivider && sideBySide
        ? `pagella-panel-divider ${absoluteStyle ? "" : "relative z-10"} shrink-0 cursor-col-resize touch-none focus-visible:outline-none`
        : workspaceSeparatorClass(sideBySide)}
      onPointerDown={handlePointerDown}
      onPointerMove={(event) => {
        const pct = getPointerPct(event);
        if (pct !== null) onPct(pct);
      }}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={handlePointerEnd}
      onKeyDown={(event) => {
        const previous = sideBySide ? "ArrowLeft" : "ArrowUp";
        const next = sideBySide ? "ArrowRight" : "ArrowDown";
        if (event.key !== previous && event.key !== next) return;
        event.preventDefault();
        onStep(event.key === previous ? -4 : 4);
      }}
    />
  );

  if (hasThird) {
    return (
      <div ref={containerRef} className={`flex flex-1 min-h-0 min-w-0 ${sideBySide ? "flex-row" : "flex-col"}`}>
        <div className="flex min-h-0 min-w-0 flex-col [contain:layout_style]" style={{ flex: `0 0 ${threeSizes[0]}%` }}>
          {first}
        </div>
        {renderSeparator(
          "split-three-sep-1",
          sideBySide ? t("split.resizeLeftMiddle") : t("split.resizeTopMiddle"),
          threeSizes[0],
          minPct,
          threeSizes[0] + threeSizes[1] - minPct,
          (pct) => resizeDivider(0, pct),
          (delta) => nudgeDivider(0, delta),
        )}
        <div className="flex min-h-0 min-w-0 flex-col [contain:layout_style]" style={{ flex: `0 0 ${threeSizes[1]}%` }}>
          {second}
        </div>
        {renderSeparator(
          "split-three-sep-2",
          sideBySide ? t("split.resizeMiddleRight") : t("split.resizeMiddleBottom"),
          threeSizes[0] + threeSizes[1],
          threeSizes[0] + minPct,
          100 - minPct,
          (pct) => resizeDivider(1, pct),
          (delta) => nudgeDivider(1, delta),
        )}
        <div className="flex flex-1 min-h-0 min-w-0 flex-col [contain:layout_style]">{third}</div>
      </div>
    );
  }

  const isOverlaySlide = hasSecond && (
    splitPhase === "preparing" ||
    splitPhase === "sliding" ||
    splitPhase === "closing-prepare" ||
    splitPhase === "closing"
  );
  const isSettledSplit = hasSecond && splitPhase === "open";
  const offscreenTransform = sideBySide ? "translate3d(100%, 0, 0)" : "translate3d(0, 100%, 0)";

  const firstStyle: React.CSSProperties = isSettledSplit
    ? (sideBySide
        ? { position: "absolute", top: 0, bottom: 0, left: 0, width: `${size}%` }
        : { position: "absolute", top: 0, left: 0, right: 0, height: `${size}%` })
    : { position: "absolute", inset: 0 };

  const secondStyle: React.CSSProperties = isOverlaySlide
    ? {
        position: "absolute",
        ...(sideBySide
          ? { top: 0, bottom: 0, right: 0, width: `${100 - size}%` }
          : { left: 0, right: 0, bottom: 0, height: `${100 - size}%` }),
        zIndex: 15,
        background: "var(--surface-0)",
        boxShadow: sideBySide
          ? "-6px 0 20px rgba(0, 0, 0, 0.14)"
          : "0 -6px 20px rgba(0, 0, 0, 0.14)",
        transform: splitPhase === "preparing" || splitPhase === "closing"
          ? offscreenTransform
          : "translate3d(0, 0, 0)",
        transition: splitPhase === "sliding"
          ? "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)"
          : splitPhase === "closing"
            ? "transform 190ms cubic-bezier(0.4, 0, 1, 1)"
            : "none",
        pointerEvents: splitPhase === "closing" || splitPhase === "closing-prepare" ? "none" : undefined,
        willChange: "transform",
      }
    : (sideBySide
        ? { position: "absolute", top: 0, bottom: 0, left: `${size}%`, right: 0, zIndex: 10 }
        : { position: "absolute", top: `${size}%`, bottom: 0, left: 0, right: 0, zIndex: 10 });

  const sashStyle: React.CSSProperties = sideBySide
    ? { position: "absolute", zIndex: 20, top: 0, bottom: 0, left: `${size}%` }
    : { position: "absolute", zIndex: 20, left: 0, right: 0, top: `${size}%` };

  return (
    <div ref={containerRef} className="relative flex-1 min-h-0 min-w-0 overflow-hidden">
      <div
        ref={firstPaneRef}
        className="flex min-h-0 min-w-0 flex-col overflow-hidden [contain:layout_style]"
        style={firstStyle}
      >
        {first}
      </div>
      {isSettledSplit && renderSeparator(
        "split-two-sep",
        sideBySide ? t("split.resizeLeftRight") : t("split.resizeTopBottom"),
        size,
        minPct,
        100 - minPct,
        (pct) => resizeTwo(pct, true),
        (delta) => resizeTwo(size + delta, false),
        sashStyle,
        sashRef,
      )}
      {hasSecond && (
        <div
          ref={secondPaneRef}
          className={`flex min-h-0 min-w-0 flex-col overflow-hidden [contain:layout_style]${
            isOverlaySlide
              ? (sideBySide ? " border-l border-(--surface-2)" : " border-t border-(--surface-2)")
              : ""
          }`}
          style={secondStyle}
          onTransitionEnd={(event) => {
            if (event.target !== secondPaneRef.current || event.propertyName !== "transform") return;
            if (splitPhase === "sliding") {
              setSplitPhase("open");
            } else if (splitPhase === "closing") {
              setSplitPhase("closed");
              onSecondClosedRef.current?.();
            }
          }}
        >
          {second}
        </div>
      )}
    </div>
  );
}
