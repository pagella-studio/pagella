import React, { createContext, useContext, useRef } from "react";
import type { SpacingUnit } from "../types";
import { NumberStepper } from "./NumberStepper";
import { useI18n } from "../i18n";

export const RibbonLayoutContext = createContext<{ mode: "ribbon" | "wrapped" }>({
  mode: "ribbon",
});

/**
 * Ribbon group supporting two layouts:
 * - `"ribbon"` (legacy full-width external plugin bar): fixed 86px height with
 *   resizable vertical dividers.
 * - `"wrapped"` (mord embedded formatting panel): crisp hairline-bordered
 *   compact group that wraps cleanly across rows with zero horizontal scrollbar
 *   and zero dangling vertical dividers.
 */
export const RibbonGroup: React.FC<{
  groupKey: string;
  label: string;
  minWidth: number;
  maxWidth?: number;
  grow?: boolean;
  customWidth?: number;
  onResizeWidth: (key: string, widthPx: number | undefined) => void;
  children: React.ReactNode;
}> = ({
  groupKey,
  label,
  minWidth,
  maxWidth,
  grow = false,
  customWidth,
  onResizeWidth,
  children,
}) => {
  const { mode } = useContext(RibbonLayoutContext);
  const { t } = useI18n();
  const dragRef = useRef<{
    startX: number;
    startW: number;
    minW: number;
    maxW: number;
    latestW: number;
    rafId: number | null;
  } | null>(null);
  const groupElRef = useRef<HTMLDivElement>(null);

  const handleWrappedPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const el = groupElRef.current;
    if (!el) return;
    const parent = el.parentElement;
    const curW = Math.round(el.getBoundingClientRect().width || customWidth || minWidth);
    const minW = Math.min(minWidth, 120);
    const maxW = parent ? Math.max(minW, Math.floor(parent.clientWidth - 12)) : 960;
    el.style.flexBasis = `${curW}px`;
    el.style.flexGrow = "0";
    el.style.maxWidth = "100%";
    dragRef.current = {
      startX: e.clientX,
      startW: curW,
      minW,
      maxW,
      latestW: curW,
      rafId: null,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleWrappedPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const el = groupElRef.current;
    if (!d || !el) return;
    const next = Math.max(d.minW, Math.min(d.maxW, Math.round(d.startW + (e.clientX - d.startX))));
    if (next === d.latestW) return;
    d.latestW = next;
    if (d.rafId === null) {
      d.rafId = requestAnimationFrame(() => {
        if (dragRef.current && groupElRef.current) {
          groupElRef.current.style.flexBasis = `${dragRef.current.latestW}px`;
          dragRef.current.rafId = null;
        }
      });
    }
  };

  const finishWrappedDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    if (d.rafId !== null) {
      cancelAnimationFrame(d.rafId);
    }
    const finalW = d.latestW;
    dragRef.current = null;
    if (groupElRef.current) {
      groupElRef.current.style.flexBasis = `${finalW}px`;
      groupElRef.current.style.flexGrow = "0";
      groupElRef.current.style.maxWidth = "100%";
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    onResizeWidth(groupKey, finalW);
  };

  if (mode === "wrapped") {
    const hasCustom = typeof customWidth === "number" && Number.isFinite(customWidth);
    const wrappedBasis = hasCustom ? Math.max(Math.min(minWidth, 120), Math.round(customWidth)) : minWidth;
    return (
      <div
        ref={groupElRef}
        role="group"
        aria-label={label}
        style={{
          flexBasis: `${wrappedBasis}px`,
          flexGrow: hasCustom ? 0 : grow ? 1 : 0,
          flexShrink: 1,
          minWidth: `${Math.min(minWidth, 120)}px`,
          maxWidth: hasCustom ? "100%" : maxWidth ? `${maxWidth}px` : "100%",
        }}
        className="mord-ribbon-group relative flex flex-col justify-between gap-1 rounded-lg border border-zinc-200/80 dark:border-[#2c2c2e] bg-white/70 dark:bg-[#1f1f22]/75 px-2.5 py-1.5 min-h-[70px] overflow-hidden"
      >
        <div className="min-h-[44px] w-full min-w-0 flex items-center gap-1.5">{children}</div>
        <div className="h-[12px] leading-[12px] text-[10.5px] text-center text-zinc-400 dark:text-zinc-500 select-none truncate">
          {label}
        </div>
        <div
          title={t("common.resizeWidth")}
          aria-hidden="true"
          onPointerDown={handleWrappedPointerDown}
          onPointerMove={handleWrappedPointerMove}
          onPointerUp={finishWrappedDrag}
          onPointerCancel={finishWrappedDrag}
          onDoubleClick={() => onResizeWidth(groupKey, undefined)}
          className="absolute top-1.5 bottom-1.5 right-0 w-2 flex items-center justify-end pr-[1px] cursor-col-resize group touch-none"
        >
          <span className="w-[2px] h-6 rounded-full bg-transparent group-hover:bg-zinc-400/75 dark:group-hover:bg-[#52545a] group-active:bg-zinc-600 dark:group-active:bg-zinc-300 transition-colors" />
        </div>
      </div>
    );
  }

  const targetBasis = customWidth ? Math.max(minWidth, customWidth) : minWidth;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const el = groupElRef.current;
    if (!el) return;
    const parent = el.parentElement;
    const curW = Math.round(el.getBoundingClientRect().width || targetBasis);
    const minW = Math.min(minWidth, curW);
    let maxW = 720;
    if (parent) {
      const parentW = parent.clientWidth - 8;
      const otherCount = Math.max(0, parent.children.length - 1);
      maxW = Math.max(curW, Math.min(720, Math.floor(parentW - otherCount * 82)));
    }
    el.style.flexBasis = `${curW}px`;
    el.style.flexShrink = "0";
    dragRef.current = {
      startX: e.clientX,
      startW: curW,
      minW,
      maxW,
      latestW: curW,
      rafId: null,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const el = groupElRef.current;
    if (!d || !el) return;
    const next = Math.max(d.minW, Math.min(d.maxW, Math.round(d.startW + (e.clientX - d.startX))));
    if (next === d.latestW) return;
    d.latestW = next;
    if (d.rafId === null) {
      d.rafId = requestAnimationFrame(() => {
        if (dragRef.current && groupElRef.current) {
          groupElRef.current.style.flexBasis = `${dragRef.current.latestW}px`;
          dragRef.current.rafId = null;
        }
      });
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    if (d.rafId !== null) {
      cancelAnimationFrame(d.rafId);
    }
    const finalW = d.latestW;
    dragRef.current = null;
    if (groupElRef.current) {
      groupElRef.current.style.flexShrink = "1";
      groupElRef.current.style.flexBasis = `${finalW}px`;
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    onResizeWidth(groupKey, finalW);
  };

  return (
    <div
      ref={groupElRef}
      style={{
        flexBasis: `${targetBasis}px`,
        flexGrow: 0,
        flexShrink: 1,
        minWidth: 0,
      }}
      className="relative h-full flex flex-col justify-between pl-2.5 pr-3 py-2 overflow-hidden"
    >
      <div className="h-[52px] w-full min-w-0 flex items-center gap-1.5">{children}</div>
      <div className="h-[14px] leading-[14px] text-[11px] text-center text-zinc-400 dark:text-zinc-500 select-none truncate">
        {label}
      </div>

      <div
        title={t("common.resizeWidth")}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onDoubleClick={() => onResizeWidth(groupKey, undefined)}
        className="absolute top-2 bottom-2 right-0 w-2.5 flex justify-end pr-[1px] cursor-col-resize group touch-none"
      >
        <span className="w-[1.5px] h-full rounded-full bg-zinc-300 dark:bg-[#353638] group-hover:w-[2.5px] group-hover:bg-zinc-500 dark:group-hover:bg-[#63666c] transition-colors" />
      </div>
    </div>
  );
};

export const SpacingField: React.FC<{
  label: string;
  ptValue: number;
  unit?: SpacingUnit;
  linesValue?: number;
  maxPt?: number;
  ptStep?: number;
  fixedWidthClass?: string;
  onChangePt: (pt: number) => void;
  onChangeLines: (lines: number) => void;
  onChangeUnit: (unit: SpacingUnit) => void;
}> = ({
  label,
  ptValue,
  unit = "lines",
  linesValue = 0.5,
  maxPt = 48,
  ptStep = 1,
  fixedWidthClass,
  onChangePt,
  onChangeLines,
  onChangeUnit,
}) => {
  const { t } = useI18n();
  const isLines = unit === "lines";
  return (
    <div className={`flex ${fixedWidthClass || "flex-1 min-w-[68px]"} flex-col gap-1`}>
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] leading-none text-zinc-400 truncate">{label}</span>
        <button
          type="button"
          onClick={() => onChangeUnit(isLines ? "pt" : "lines")}
          title={isLines ? t("ribbon.spacing.switchToPt") : t("ribbon.spacing.switchToLines")}
          className={`px-1 py-[1px] rounded text-[9.5px] leading-none border cursor-pointer transition-colors shrink-0 ${
            isLines
              ? "border-zinc-400 dark:border-zinc-500 bg-zinc-200/80 dark:bg-zinc-700/80 text-zinc-800 dark:text-zinc-100"
              : "border-zinc-200 dark:border-zinc-700 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
          }`}
        >
          {isLines ? t("ribbon.spacing.lines") : t("ribbon.spacing.fixed")}
        </button>
      </div>
      <NumberStepper
        value={isLines ? linesValue : ptValue}
        min={0}
        max={isLines ? 6 : maxPt}
        step={isLines ? 0.5 : ptStep}
        widthClass="w-full"
        onChange={(v) => (isLines ? onChangeLines(v) : onChangePt(v))}
      />
    </div>
  );
};

export const MiniToggle: React.FC<{
  label: string;
  active: boolean;
  onClick: () => void;
  title?: string;
  stretch?: boolean;
}> = ({ label, active, onClick, title, stretch = false }) => (
  <button
    type="button"
    aria-pressed={active}
    title={title}
    onClick={onClick}
    className={`h-8 px-2.5 rounded-md text-[12.5px] font-medium border transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 ${
      stretch ? "flex-1 min-w-0 truncate" : "shrink-0"
    } ${
      active
        ? "border-zinc-900 dark:border-[#f9fafb] bg-zinc-900 dark:bg-[#f9fafb] text-white dark:text-[#151517]"
        : "border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-[#2d2d2e]"
    }`}
  >
    {label}
  </button>
);
