import { useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useI18n } from "../i18n";

const clampPct = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function workspaceSeparatorClass(sideBySide: boolean) {
  return `relative z-10 shrink-0 touch-none bg-(--surface-2) transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-(--pagella-accent-fill) active:bg-(--pagella-accent-fill) before:content-[''] before:pointer-events-none before:absolute before:bg-(--surface-2) before:opacity-0 before:transition-opacity before:duration-200 before:ease-[cubic-bezier(0.22,1,0.36,1)] hover:before:opacity-100 active:before:opacity-100 after:content-[''] after:absolute after:z-20 ${
    sideBySide
      ? "w-px cursor-col-resize before:inset-y-0 before:-left-px before:-right-px after:inset-y-0 after:-left-[5px] after:-right-[5px] after:cursor-col-resize"
      : "h-px cursor-row-resize before:inset-x-0 before:-top-px before:-bottom-px after:inset-x-0 after:-top-[5px] after:-bottom-[5px] after:cursor-row-resize"
  }`;
}

export function WorkspaceSplit({ first, second, third, sideBySide = false, panelDivider = false }: {
  first: ReactNode;
  second?: ReactNode;
  third?: ReactNode;
  sideBySide?: boolean;
  panelDivider?: boolean;
}) {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const minPct = sideBySide ? 15 : 20;
  const [size, setSize] = useState(50);
  const [draggingDivider, setDraggingDivider] = useState(false);
  const [threeSizes, setThreeSizes] = useState<[number, number, number]>([100 / 3, 100 / 3, 100 / 3]);
  const hasSecond = Boolean(second);
  const hasThird = Boolean(second && third);

  const resizeTwo = (value: number) => setSize(clampPct(value, minPct, 100 - minPct));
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
    setDraggingDivider(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerEnd = () => {
    setDraggingDivider(false);
  };

  const getPointerPct = (event: React.PointerEvent<HTMLDivElement>) => {
    const handle = event.currentTarget;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || !handle.hasPointerCapture(event.pointerId)) return null;
    const length = sideBySide ? rect.width : rect.height;
    const position = sideBySide ? event.clientX - rect.left : event.clientY - rect.top;
    return length ? (position / length) * 100 : null;
  };

  const splitEase = [0.22, 1, 0.36, 1] as const;

  const renderSeparator = (
    key: string,
    ariaLabel: string,
    valueNow: number,
    min: number,
    max: number,
    onPct: (pct: number) => void,
    onStep: (delta: number) => void,
    animated = false,
  ) => (
    <motion.div
      key={key}
      role="separator"
      aria-label={ariaLabel}
      aria-orientation={sideBySide ? "vertical" : "horizontal"}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(valueNow)}
      tabIndex={0}
      initial={animated ? { opacity: 0 } : false}
      animate={animated ? { opacity: 1 } : undefined}
      exit={animated ? { opacity: 0, pointerEvents: "none" } : undefined}
      transition={animated ? { duration: 0.18, ease: splitEase } : undefined}
      className={panelDivider && sideBySide
        ? "pagella-panel-divider relative z-10 shrink-0 cursor-col-resize touch-none focus-visible:outline-none"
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

  return (
    <div ref={containerRef} className={`flex flex-1 min-h-0 min-w-0 ${sideBySide ? "flex-row" : "flex-col"}`}>
      <div
        className="flex min-h-0 min-w-0 flex-col"
        style={{ flex: hasThird ? `0 0 ${threeSizes[0]}%` : 1 }}
      >
        {first}
      </div>
      <AnimatePresence initial={false}>
        {hasSecond && !hasThird && renderSeparator(
          "split-two-sep",
          sideBySide ? t("split.resizeLeftRight") : t("split.resizeTopBottom"),
          size,
          minPct,
          100 - minPct,
          resizeTwo,
          (delta) => resizeTwo(size + delta),
          true,
        )}
        {hasSecond && !hasThird && (
          <motion.div
            key="split-two-second"
            initial={{ flexBasis: "0%", opacity: 0 }}
            animate={{ flexBasis: `${100 - size}%`, opacity: 1 }}
            exit={{ flexBasis: "0%", opacity: 0, pointerEvents: "none" }}
            transition={draggingDivider ? { duration: 0 } : { duration: 0.24, ease: splitEase }}
            style={{ flexGrow: 0, flexShrink: 0 }}
            className="flex min-h-0 min-w-0 flex-col overflow-hidden"
          >
            {second}
          </motion.div>
        )}
      </AnimatePresence>
      {hasThird && <>
        {renderSeparator(
          "split-three-sep-1",
          sideBySide ? t("split.resizeLeftMiddle") : t("split.resizeTopMiddle"),
          threeSizes[0],
          minPct,
          threeSizes[0] + threeSizes[1] - minPct,
          (pct) => resizeDivider(0, pct),
          (delta) => nudgeDivider(0, delta),
        )}
        <div className="flex min-h-0 min-w-0 flex-col" style={{ flex: `0 0 ${threeSizes[1]}%` }}>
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
        <div className="flex flex-1 min-h-0 min-w-0 flex-col">{third}</div>
      </>}
    </div>
  );
}
