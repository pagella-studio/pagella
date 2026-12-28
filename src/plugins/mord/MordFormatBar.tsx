import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronUp, Pin } from "lucide-react";
import { RibbonLayoutContext } from "../../components/RibbonControls";
import { useI18n, type MessageKey } from "../../i18n";
import type { MdToWordRules, RibbonTabContext } from "../../types";
import { BodyRibbon } from "./ribbons/BodyRibbon";
import { CaptionRibbon, type CaptionKind } from "./ribbons/CaptionRibbon";
import { HeadingRibbon } from "./ribbons/HeadingRibbon";
import { ImageRibbon } from "./ribbons/ImageRibbon";
import { MathRibbon } from "./ribbons/MathRibbon";
import { PageRibbon } from "./ribbons/PageRibbon";
import { TableRibbon } from "./ribbons/TableRibbon";

const RIBBON_IDLE_COLLAPSE_MS = 5000;
const FALLBACK_FONTS = [
  "微软雅黑",
  "宋体",
  "黑体",
  "仿宋",
  "楷体",
  "Calibri",
  "Times New Roman",
  "Segoe UI",
  "Consolas",
  "Cascadia Code",
];

type MordFormatTabId = "body" | "heading" | "table" | "image" | "caption" | "math" | "page";

const MORD_FORMAT_TABS: Array<{ id: MordFormatTabId; labelKey: MessageKey }> = [
  { id: "body", labelKey: "mord.format.tab.body" },
  { id: "heading", labelKey: "mord.format.tab.heading" },
  { id: "table", labelKey: "mord.format.tab.table" },
  { id: "image", labelKey: "mord.format.tab.image" },
  { id: "caption", labelKey: "mord.format.tab.caption" },
  { id: "math", labelKey: "mord.format.tab.math" },
  { id: "page", labelKey: "mord.format.tab.page" },
];

const hasNativeFocusGroup = () =>
  typeof HTMLElement !== "undefined" && "focusGroup" in HTMLElement.prototype;

function useScrollEdgeFades(ref: React.RefObject<HTMLElement | null>, deps: unknown[]) {
  useEffect(() => {
    const el = ref.current;
    if (!el || (typeof CSS !== "undefined" && CSS.supports("animation-timeline", "scroll()"))) return;
    const owner = el.ownerDocument;
    const start = owner.createElement("span");
    const end = owner.createElement("span");
    for (const sentinel of [start, end]) {
      sentinel.setAttribute("aria-hidden", "true");
      sentinel.style.cssText = "flex:0 0 1px;min-inline-size:1px;min-block-size:1px;pointer-events:none;";
    }
    el.prepend(start);
    el.append(end);
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          el.classList.toggle(
            entry.target === start ? "more-start" : "more-end",
            !entry.isIntersecting
          );
        }
      },
      { root: el, threshold: 0 }
    );
    observer.observe(start);
    observer.observe(end);
    return () => {
      observer.disconnect();
      start.remove();
      end.remove();
      el.classList.remove("more-start", "more-end");
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

interface MordFormatBarProps {
  panelId: string;
  open: boolean;
  locked: boolean;
  onRequestClose: () => void;
  onLockedChange: (locked: boolean) => void;
  activeMdPreset: MdToWordRules;
  availableFonts: string[];
  availableMathFonts: string[];
  groupWidths: Record<string, number>;
  onUpdateMdPreset: (updated: MdToWordRules) => void;
  onResizeRibbonGroup: (key: string, widthPx: number | undefined) => void;
}

export const MordFormatBar: React.FC<MordFormatBarProps> = ({
  panelId,
  open,
  locked,
  onRequestClose,
  onLockedChange,
  activeMdPreset,
  availableFonts,
  availableMathFonts,
  groupWidths,
  onUpdateMdPreset,
  onResizeRibbonGroup,
}) => {
  const { t } = useI18n();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const anchorName = `--mord-tab-${uid}`;
  const [activeTabId, setActiveTabId] = useState<MordFormatTabId>("body");
  const [selectedHeadingLevel, setSelectedHeadingLevel] = useState(1);
  const [selectedCaptionKind, setSelectedCaptionKind] = useState<CaptionKind>("figure");
  const idleTimerRef = useRef<number | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const tablistRef = useRef<HTMLDivElement>(null);
  const pointerInsideRef = useRef(false);

  const expanded = open || locked;
  const fonts = availableFonts.length > 0 ? availableFonts : FALLBACK_FONTS;

  useScrollEdgeFades(tablistRef, [expanded]);

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const resetIdleTimer = useCallback(() => {
    clearIdleTimer();
    if (locked || !expanded) return;
    idleTimerRef.current = window.setTimeout(() => {
      idleTimerRef.current = null;
      const bar = barRef.current;
      const ownerDoc = bar?.ownerDocument;
      if (
        pointerInsideRef.current ||
        (bar && ownerDoc && bar.contains(ownerDoc.activeElement)) ||
        ownerDoc?.querySelector(".app-select-menu")
      ) {
        resetIdleTimer();
        return;
      }
      onRequestClose();
    }, RIBBON_IDLE_COLLAPSE_MS);
  }, [clearIdleTimer, expanded, locked, onRequestClose]);

  useEffect(() => {
    resetIdleTimer();
    return clearIdleTimer;
  }, [clearIdleTimer, resetIdleTimer]);

  useEffect(() => {
    if (!expanded) return;
    const list = tablistRef.current;
    const activeBtn = list?.querySelector<HTMLElement>(`[data-mord-tab="${activeTabId}"]`);
    activeBtn?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
  }, [activeTabId, expanded]);

  const handleHorizontalWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    if (event.deltaY === 0 || el.scrollWidth <= el.clientWidth + 1) return;
    el.scrollLeft += event.deltaY;
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (hasNativeFocusGroup()) return;
    const currentIdx = MORD_FORMAT_TABS.findIndex((t) => t.id === activeTabId);
    if (currentIdx < 0) return;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    let nextIdx = -1;
    switch (event.key) {
      case "ArrowRight":
        nextIdx = (currentIdx + (rtl ? -1 : 1) + MORD_FORMAT_TABS.length) % MORD_FORMAT_TABS.length;
        break;
      case "ArrowLeft":
        nextIdx = (currentIdx + (rtl ? 1 : -1) + MORD_FORMAT_TABS.length) % MORD_FORMAT_TABS.length;
        break;
      case "Home":
        nextIdx = 0;
        break;
      case "End":
        nextIdx = MORD_FORMAT_TABS.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const nextTab = MORD_FORMAT_TABS[nextIdx];
    setActiveTabId(nextTab.id);
    const btn = event.currentTarget.querySelector<HTMLButtonElement>(`[data-mord-tab="${nextTab.id}"]`);
    btn?.focus();
    resetIdleTimer();
  };

  const context: RibbonTabContext = useMemo(
    () => ({
      activeMdPreset,
      fonts,
      availableMathFonts,
      groupWidths,
      onUpdateMdPreset,
      resizeGroupWidth: onResizeRibbonGroup,
    }),
    [activeMdPreset, availableMathFonts, fonts, groupWidths, onResizeRibbonGroup, onUpdateMdPreset]
  );

  const ribbonLayout = useMemo(() => ({ mode: "wrapped" as const }), []);
  const activeTabDomId = `mord-tab-${uid}-${activeTabId}`;

  return (
    <div
      id={panelId}
      ref={barRef}
      inert={!expanded}
      data-expanded={expanded ? "true" : "false"}
      style={{ contain: "layout style" }}
      onPointerEnter={() => {
        pointerInsideRef.current = true;
        clearIdleTimer();
      }}
      onPointerLeave={() => {
        pointerInsideRef.current = false;
        resetIdleTimer();
      }}
      onPointerMove={resetIdleTimer}
      onPointerDown={resetIdleTimer}
      onWheel={resetIdleTimer}
      onKeyDown={resetIdleTimer}
      onFocus={resetIdleTimer}
      className="mord-format-drawer shrink-0 w-full bg-[#fafafa] dark:bg-[#18181a] select-none"
    >
      <div className="mord-format-drawer-inner min-h-0 overflow-hidden">
        {/* Compact Formatting Tabs Header */}
        <div className="h-8 px-2 flex items-center justify-between gap-2 border-b border-zinc-200/70 dark:border-[#2c2c2e] bg-white/95 dark:bg-[#1b1b1c]">
          <div
            ref={tablistRef}
            role="tablist"
            aria-label={t("mord.format.tablistAria")}
            onWheel={handleHorizontalWheel}
            onKeyDown={handleTabKeyDown}
            {...({ focusgroup: "tablist nomemory" } as Record<string, string>)}
            className="mord-format-tablist mord-scroll-fade relative flex flex-1 min-w-0 h-full items-center gap-0.5 overflow-x-auto no-scrollbar"
          >
            <span
              aria-hidden="true"
              className="mord-format-tab-indicator"
              style={{ positionAnchor: anchorName } as React.CSSProperties}
            />
            {MORD_FORMAT_TABS.map((tab) => {
              const active = activeTabId === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`mord-tab-${uid}-${tab.id}`}
                  data-mord-tab={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  style={active ? ({ anchorName } as React.CSSProperties) : undefined}
                  {...(active ? ({ focusgroupstart: "" } as Record<string, string>) : {})}
                  onClick={() => {
                    setActiveTabId(tab.id);
                    resetIdleTimer();
                  }}
                  onFocus={() => {
                    if (activeTabId !== tab.id) setActiveTabId(tab.id);
                  }}
                  className="mord-format-tab relative shrink-0 h-full px-2.5 text-[12px] font-medium whitespace-nowrap cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-400/70 dark:focus-visible:ring-zinc-500"
                >
                  {t(tab.labelKey)}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              aria-label={t("mord.format.lockAria")}
              aria-pressed={locked}
              title={locked ? t("mord.format.unlock") : t("mord.format.lock")}
              onClick={() => onLockedChange(!locked)}
              className={`min-w-6 min-h-6 w-6.5 h-6.5 rounded-md flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 ${
                locked
                  ? "bg-zinc-200 text-zinc-900 dark:bg-zinc-700 dark:text-zinc-100"
                  : "text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
              }`}
            >
              <Pin aria-hidden="true" className={`w-3.5 h-3.5 ${locked ? "fill-current" : "rotate-45"}`} />
            </button>
            <button
              type="button"
              aria-label={t("mord.format.collapseAria")}
              title={locked ? t("mord.format.locked") : t("mord.format.collapse")}
              aria-disabled={locked}
              onClick={() => {
                if (!locked) onRequestClose();
              }}
              className={`min-w-6 min-h-6 w-6.5 h-6.5 rounded-md flex items-center justify-center text-zinc-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 ${
                locked
                  ? "opacity-40 cursor-default"
                  : "hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
              }`}
            >
              <ChevronUp aria-hidden="true" className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Auto-Wrapping Ribbon Body (zero horizontal scrollbar) */}
        <div
          role="tabpanel"
          aria-labelledby={activeTabDomId}
          className="w-full border-b border-zinc-200/80 dark:border-[#2c2c2e] bg-[#fafafa] dark:bg-[#18181a]"
        >
          <div className="w-full flex flex-wrap items-stretch gap-1.5 p-1.5">
            <RibbonLayoutContext.Provider value={ribbonLayout}>
              {activeTabId === "body" && <BodyRibbon {...context} />}
              {activeTabId === "heading" && (
                <HeadingRibbon
                  {...context}
                  selectedLevel={selectedHeadingLevel}
                  onSelectLevel={setSelectedHeadingLevel}
                />
              )}
              {activeTabId === "table" && <TableRibbon {...context} />}
              {activeTabId === "image" && <ImageRibbon {...context} />}
              {activeTabId === "caption" && (
                <CaptionRibbon
                  {...context}
                  selectedKind={selectedCaptionKind}
                  onSelectKind={setSelectedCaptionKind}
                />
              )}
              {activeTabId === "math" && <MathRibbon {...context} />}
              {activeTabId === "page" && <PageRibbon {...context} />}
            </RibbonLayoutContext.Provider>
          </div>
        </div>
      </div>
    </div>
  );
};
