import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Pin, ChevronDown, ChevronUp } from "lucide-react";
import type { MdToWordRules, PluginRibbonTab } from "../types";
import { PluginDomHost } from "./PluginDomHost";
import { useI18n } from "../i18n";

const RIBBON_IDLE_COLLAPSE_MS = 5000;

interface RuleRibbonProps {
  activeMdPreset: MdToWordRules;
  availableFonts: string[];
  availableMathFonts: string[];
  onUpdateMdPreset: (updated: MdToWordRules) => void;
  groupWidths: Record<string, number>;
  locked: boolean;
  onLockedChange: (locked: boolean) => void;
  onResizeGroupWidth: (key: string, widthPx: number | undefined) => void;
  pluginRibbonTabs?: PluginRibbonTab[];
}

export const RuleRibbon: React.FC<RuleRibbonProps> = React.memo(
  ({
    activeMdPreset,
    availableFonts,
    availableMathFonts,
    onUpdateMdPreset,
    groupWidths,
    locked,
    onLockedChange,
    onResizeGroupWidth,
    pluginRibbonTabs = [],
  }) => {
    const { t } = useI18n();
    const tabs = useMemo(() => {
      const order = (tab: PluginRibbonTab) => ("renderView" in tab ? tab.order ?? 100 : 100);
      return [...pluginRibbonTabs].sort((a, b) => order(a) - order(b));
    }, [pluginRibbonTabs]);
    const [selectedTabId, setSelectedTabId] = useState<string | null>(null);
    const activeTab = tabs.find(({ id }) => id === selectedTabId) ?? tabs[0];
    const [autoCollapsed, setAutoCollapsed] = useState(true);
    const collapsed = !activeTab || (!locked && autoCollapsed);
    const panelId = React.useId();
    const idleTimerRef = useRef<number | null>(null);
    const [tabDir, setTabDir] = useState<number>(1);
    const resizeGroupWidth = onResizeGroupWidth;

    const resetIdleTimer = useCallback(() => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      if (locked || collapsed) return;
      idleTimerRef.current = window.setTimeout(() => {
        idleTimerRef.current = null;
        setAutoCollapsed(true);
      }, RIBBON_IDLE_COLLAPSE_MS);
    }, [locked, collapsed]);

    useEffect(() => {
      resetIdleTimer();
      return () => {
        if (idleTimerRef.current !== null) {
          window.clearTimeout(idleTimerRef.current);
          idleTimerRef.current = null;
        }
      };
    }, [resetIdleTimer]);

    const fonts =
      availableFonts.length > 0
        ? availableFonts
        : [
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

    useEffect(() => {
      if (selectedTabId !== null && activeTab?.id !== selectedTabId) {
        setSelectedTabId(activeTab?.id ?? null);
      }
    }, [activeTab?.id, selectedTabId]);

    const handleSelectRibbonTab = (nextId: string) => {
      if (activeTab?.id === nextId && !collapsed) {
        resetIdleTimer();
        return;
      }
      const oldIdx = tabs.findIndex((t) => t.id === activeTab?.id);
      const newIdx = tabs.findIndex((t) => t.id === nextId);
      setTabDir(newIdx >= oldIdx ? 1 : -1);
      setSelectedTabId(nextId);
      setAutoCollapsed(false);
    };

    return (
      <div
        className="shrink-0 border-b border-zinc-200/90 dark:border-[#2c2c2e] bg-[#fafafa] dark:bg-[#18181a] select-none"
        onPointerMove={resetIdleTimer}
        onPointerDown={resetIdleTimer}
        onWheel={resetIdleTimer}
        onKeyDown={resetIdleTimer}
        onFocus={resetIdleTimer}
      >
        <div className="h-9 px-3 flex items-center justify-between gap-3 border-b border-zinc-200/70 dark:border-[#2c2c2e] bg-white/95 dark:bg-[#1b1b1c]">
          <div className="flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar">
            {tabs.map((t) => {
              const active = !collapsed && activeTab?.id === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleSelectRibbonTab(t.id)}
                  className={`relative px-3 h-9 text-[12.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? "text-zinc-950 dark:text-[#f9fafb]"
                      : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-[#f9fafb]"
                  }`}
                >
                  <span>{t.label}</span>
                  {active && (
                    <motion.span
                      layoutId="ribbon-active-indicator"
                      transition={{ type: "spring", stiffness: 520, damping: 36 }}
                      className="absolute bottom-0 left-1.5 right-1.5 h-[2px] rounded-full bg-zinc-900 dark:bg-[#f9fafb]"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              aria-label={collapsed ? t("ribbon.expandToolbar") : t("ribbon.collapseToolbar")}
              aria-expanded={!collapsed}
              aria-controls={panelId}
              title={locked ? t("ribbon.locked") : collapsed ? t("ribbon.expand") : t("ribbon.collapse")}
              disabled={locked || !activeTab}
              onClick={() => setAutoCollapsed((value) => !value)}
              className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-500 enabled:hover:bg-zinc-200/70 dark:enabled:hover:bg-zinc-800 enabled:cursor-pointer disabled:opacity-40"
            >
              {collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
            </button>
            <button
              type="button"
              aria-label={t("ribbon.lockToolbar")}
              aria-pressed={locked}
              title={locked ? t("ribbon.unlock") : t("ribbon.lock")}
              onClick={() => {
                setAutoCollapsed(false);
                onLockedChange(!locked);
              }}
              className={`w-7 h-7 rounded-md flex items-center justify-center cursor-pointer ${
                locked
                  ? "bg-zinc-200 text-zinc-900 dark:bg-zinc-700 dark:text-zinc-100"
                  : "text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
              }`}
            >
              <Pin className={`w-4 h-4 ${locked ? "fill-current" : "rotate-45"}`} />
            </button>
          </div>
        </div>

        <div
          id={panelId}
          inert={collapsed}
          style={{ contain: "layout style" }}
          className={`w-full overflow-hidden transition-[height,opacity] duration-200 ease-out ${
            collapsed ? "h-0 opacity-0 pointer-events-none" : "h-[86px] opacity-100"
          }`}
        >
          <AnimatePresence mode="wait" initial={false}>
            {activeTab && (
              <motion.div
                key={activeTab.id}
                initial={{ opacity: 0, x: tabDir * 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: tabDir * -8 }}
                transition={{ duration: 0.13, ease: [0.22, 1, 0.36, 1] }}
                className="h-[86px] w-full flex items-stretch overflow-hidden bg-[#fafafa] dark:bg-[#18181a] px-1"
              >
                {"renderView" in activeTab ? (
                  activeTab.renderView({ activeMdPreset, fonts, availableMathFonts, groupWidths, onUpdateMdPreset, resizeGroupWidth })
                ) : (
                  <PluginDomHost
                    render={activeTab.render}
                    className="flex-1 h-full flex items-center px-2 overflow-x-auto"
                  />
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    );
  }
);
