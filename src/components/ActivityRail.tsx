import React, { useEffect, useRef, useState } from "react";
import {
  Files,
  GitBranch,
  Monitor,
  Moon,
  Puzzle,
  Settings,
  Sun,
} from "lucide-react";
import type {
  EngineHealth,
  NavTab,
  PluginSidebarTab,
  ThemeMode,
} from "../types";
import type { CoreRailContent } from "../plugins/pluginManager";
import { PluginDomHost } from "./PluginDomHost";
import { CanvasFrameIcon, ColumbiaTabIcon } from "./WorkspaceDock";
import { useI18n } from "../i18n";

interface ActivityRailProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  pluginTabs?: PluginSidebarTab[];
  railWorkspaceTabs?: Array<{ id: string; label: string; icon?: string }>;
  onOpenWorkspaceTab?: (tabId: string) => void;
  onOpenSettingsPage?: (pageId: string) => void;
  railContents: CoreRailContent[];
  theme: ThemeMode;
  onThemeChange: (t: ThemeMode) => void;
  health: EngineHealth | null;
  drawerOpen: boolean;
  sidebarWidth: number;
  onSetDrawerOpen: (open: boolean) => void;
  onChangeSidebarWidth: (widthPx: number) => void;
}

type RailViewKey = "workspace" | `plugin:${string}`;

const ACTIVITY_BAR_WIDTH = 48;
const DEFAULT_SIDEBAR_WIDTH = 240;
const MIN_SIDEBAR_WIDTH = 176;
const MAX_SIDEBAR_WIDTH = 380;
const COLLAPSE_THRESHOLD = 72;
const EXPAND_THRESHOLD = 136;

const activityButtonClass = (active: boolean) =>
  `group relative flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-500 dark:focus-visible:ring-zinc-400 ${
    active
      ? "text-zinc-950 dark:text-[#f4f4f5]"
      : "text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-[#8b8b8f] dark:hover:bg-white/[0.06] dark:hover:text-[#f4f4f5]"
  }`;

const ActiveIndicator = () => (
  <span
    aria-hidden="true"
    className="absolute bottom-2 left-0 top-2 w-[2px] rounded-r-full bg-zinc-900 dark:bg-[#e4e4e7]"
  />
);

const clampSidebarWidth = (width: number) =>
  Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, width));

/** Width shown while dragging: real width inside the valid range, damped pull at the edges. */
function displayPaneWidth(collapsed: boolean, rawWidth: number): number {
  if (collapsed) return Math.round(Math.min(14, Math.max(0, rawWidth) * 0.14));
  if (rawWidth < MIN_SIDEBAR_WIDTH) {
    return Math.round(MIN_SIDEBAR_WIDTH - (MIN_SIDEBAR_WIDTH - rawWidth) * 0.28);
  }
  return Math.min(MAX_SIDEBAR_WIDTH, rawWidth);
}

/**
 * VS Code-style left navigation: a fixed-width activity bar with icon-only
 * entries and an adjacent sidebar. Clicking a view icon opens it to the right;
 * clicking the open icon again collapses the sidebar. The sidebar keeps its
 * own saved width and can be resized from its right edge with snap-back.
 */
export const ActivityRail: React.FC<ActivityRailProps> = ({
  activeTab,
  onSelectTab,
  pluginTabs = [],
  railWorkspaceTabs = [],
  onOpenWorkspaceTab,
  onOpenSettingsPage,
  railContents,
  theme,
  onThemeChange,
  health,
  drawerOpen,
  sidebarWidth,
  onSetDrawerOpen,
  onChangeSidebarWidth,
}) => {
  const { t } = useI18n();
  const shellRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const [openView, setOpenView] = useState<RailViewKey>("workspace");
  const [mountedViews, setMountedViews] = useState<Set<RailViewKey>>(
    () => new Set(drawerOpen ? ["workspace"] : []),
  );
  const [draggingWidth, setDraggingWidth] = useState(false);
  const [snapping, setSnapping] = useState(false);
  const [tensionActive, setTensionActive] = useState(false);
  const snapTimerRef = useRef<number | null>(null);
  const dragVisualWidthRef = useRef(0);
  const dragRef = useRef<{
    startX: number;
    startW: number;
    latestRawW: number;
    isCollapsed: boolean;
    rafId: number | null;
  } | null>(null);

  const clampedWidth = clampSidebarWidth(
    sidebarWidth || DEFAULT_SIDEBAR_WIDTH,
  );

  useEffect(() => {
    if (openView === "workspace") return;
    if (!pluginTabs.some((pt) => `plugin:${pt.id}` === openView)) {
      setOpenView("workspace");
    }
  }, [openView, pluginTabs]);

  useEffect(() => {
    if (!drawerOpen) return;
    setMountedViews((prev) =>
      prev.has(openView) ? prev : new Set(prev).add(openView),
    );
  }, [drawerOpen, openView]);

  useEffect(
    () => () => {
      if (snapTimerRef.current !== null) window.clearTimeout(snapTimerRef.current);
      if (dragRef.current?.rafId != null) cancelAnimationFrame(dragRef.current.rafId);
    },
    [],
  );

  const triggerSmoothSnap = () => {
    setSnapping(true);
    if (snapTimerRef.current !== null) window.clearTimeout(snapTimerRef.current);
    snapTimerRef.current = window.setTimeout(() => {
      setSnapping(false);
      snapTimerRef.current = null;
    }, 200);
  };

  const ensureViewMounted = (view: RailViewKey) => {
    setMountedViews((prev) => (prev.has(view) ? prev : new Set(prev).add(view)));
  };

  const openWorkspaceView = () => {
    ensureViewMounted("workspace");
    setOpenView("workspace");
    onSetDrawerOpen(true);
  };

  const handleWorkspaceClick = () => {
    if (activeTab !== "workspace") {
      onSelectTab("workspace");
      openWorkspaceView();
      return;
    }
    if (drawerOpen && openView === "workspace") {
      onSetDrawerOpen(false);
      return;
    }
    openWorkspaceView();
  };

  const handlePluginClick = (tabKey: RailViewKey) => {
    if (activeTab !== "workspace") {
      onSelectTab("workspace");
      ensureViewMounted(tabKey);
      setOpenView(tabKey);
      onSetDrawerOpen(true);
      return;
    }
    if (drawerOpen && openView === tabKey) {
      onSetDrawerOpen(false);
      return;
    }
    ensureViewMounted(tabKey);
    setOpenView(tabKey);
    onSetDrawerOpen(true);
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeTab === "settings" || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startW = drawerOpen ? clampedWidth : 0;
    dragVisualWidthRef.current = startW;
    setDraggingWidth(true);
    setSnapping(false);
    setTensionActive(false);
    dragRef.current = {
      startX: e.clientX,
      startW,
      latestRawW: startW,
      isCollapsed: !drawerOpen,
      rafId: null,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const rawW = Math.round(d.startW + (e.clientX - d.startX));
    if (rawW === d.latestRawW) return;
    d.latestRawW = rawW;

    let nextCollapsed = d.isCollapsed;
    if (!d.isCollapsed && rawW < COLLAPSE_THRESHOLD) {
      nextCollapsed = true;
    } else if (d.isCollapsed && rawW > EXPAND_THRESHOLD) {
      nextCollapsed = false;
    }

    if (nextCollapsed !== d.isCollapsed) {
      d.isCollapsed = nextCollapsed;
      // Commit the visual width before notifying the parent so the re-render
      // keeps the pointer-tracked width instead of jumping to the saved width.
      const immediateW = displayPaneWidth(nextCollapsed, rawW);
      dragVisualWidthRef.current = immediateW;
      if (shellRef.current) {
        shellRef.current.style.width = `${ACTIVITY_BAR_WIDTH + immediateW}px`;
      }
      if (asideRef.current) asideRef.current.style.width = `${immediateW}px`;
      triggerSmoothSnap();
      setTensionActive(false);
      onSetDrawerOpen(!nextCollapsed);
    }

    if (d.rafId === null) {
      d.rafId = requestAnimationFrame(() => {
        const cur = dragRef.current;
        if (!cur) return;
        cur.rafId = null;
        const paneW = displayPaneWidth(cur.isCollapsed, cur.latestRawW);
        dragVisualWidthRef.current = paneW;
        if (shellRef.current) {
          shellRef.current.style.width = `${ACTIVITY_BAR_WIDTH + paneW}px`;
        }
        if (asideRef.current) asideRef.current.style.width = `${paneW}px`;
        const tension = cur.isCollapsed
          ? cur.latestRawW > 20
          : cur.latestRawW < MIN_SIDEBAR_WIDTH || cur.latestRawW > MAX_SIDEBAR_WIDTH;
        setTensionActive(tension);
      });
    }
  };

  const finishResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    if (d.rafId !== null) cancelAnimationFrame(d.rafId);
    const finalCollapsed = d.isCollapsed;
    const finalExpandedW = clampSidebarWidth(d.latestRawW);
    const finalPaneW = finalCollapsed ? 0 : finalExpandedW;
    const wasInResistanceZone = finalCollapsed
      ? d.latestRawW !== 0
      : d.latestRawW < MIN_SIDEBAR_WIDTH || d.latestRawW > MAX_SIDEBAR_WIDTH;
    dragRef.current = null;
    dragVisualWidthRef.current = finalPaneW;
    setDraggingWidth(false);
    setTensionActive(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (shellRef.current) {
      shellRef.current.style.width = `${ACTIVITY_BAR_WIDTH + finalPaneW}px`;
    }
    if (asideRef.current) {
      asideRef.current.style.width = `${finalCollapsed ? clampedWidth : finalExpandedW}px`;
    }
    if (wasInResistanceZone) triggerSmoothSnap();
    if (finalCollapsed) {
      onSetDrawerOpen(false);
    } else {
      onSetDrawerOpen(true);
      onChangeSidebarWidth(finalExpandedW);
    }
  };

  const handleResizeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    if (e.key === "ArrowLeft") {
      if (!drawerOpen) return;
      const next = clampedWidth - 16;
      if (next < COLLAPSE_THRESHOLD) {
        triggerSmoothSnap();
        onSetDrawerOpen(false);
      } else {
        triggerSmoothSnap();
        onChangeSidebarWidth(clampSidebarWidth(next));
      }
      return;
    }
    triggerSmoothSnap();
    if (!drawerOpen) {
      ensureViewMounted(openView);
      onSetDrawerOpen(true);
      return;
    }
    onChangeSidebarWidth(clampSidebarWidth(clampedWidth + 16));
  };

  const envReady = Boolean(health?.ok && health?.pandoc_path);
  const ThemeIcon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;
  const themeLabel = theme === "light" ? t("rail.theme.light") : theme === "dark" ? t("rail.theme.dark") : t("rail.theme.system");

  const cycleTheme = () => {
    const order: ThemeMode[] = ["system", "light", "dark"];
    const next = order[(order.indexOf(theme) + 1) % order.length];
    onThemeChange(next);
  };

  const statusDotClass =
    health === null
      ? "animate-pulse bg-amber-400"
      : envReady
        ? "bg-emerald-500"
        : "bg-rose-500";

  const statusTooltip =
    health === null
      ? t("rail.env.checking")
      : envReady
        ? t("rail.env.ready", { pandoc: health.pandoc_version, python: health.python_version })
        : t("rail.env.needsCheck");

  const paneSuppressed = activeTab === "settings";
  const workspaceOpen = !paneSuppressed && drawerOpen && openView === "workspace";
  const activePluginTab =
    openView === "workspace"
      ? null
      : pluginTabs.find((pt) => `plugin:${pt.id}` === openView) ?? null;
  const activeViewLabel = activePluginTab?.label ?? t("rail.explorer");

  const renderedPaneWidth = paneSuppressed
    ? 0
    : draggingWidth
      ? dragVisualWidthRef.current
      : clampedWidth;
  const renderedShellWidth = ACTIVITY_BAR_WIDTH + (paneSuppressed
    ? 0
    : draggingWidth
      ? dragVisualWidthRef.current
      : drawerOpen ? clampedWidth : 0);
  const useSmoothTransition = !draggingWidth || snapping;

  const workspaceViewVisible = !paneSuppressed && drawerOpen && openView === "workspace";

  return (
    <div
      data-activity-shell
      data-sidebar-open={drawerOpen ? "true" : "false"}
      className="relative h-full shrink-0 select-none"
    >
      <div
        ref={shellRef}
        style={{
          width: `${renderedShellWidth}px`,
          contain: "layout style",
          transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
        }}
        className={`flex h-full overflow-hidden ${
          useSmoothTransition ? "transition-[width] duration-200" : ""
        }`}
      >
        <nav
          data-activity-rail="true"
          aria-label={t("rail.nav")}
          className="flex h-full w-12 shrink-0 flex-col items-center justify-between border-r border-zinc-200/90 bg-[#f3f3f4] dark:border-[#29292c] dark:bg-[#18181a]"
        >
          <div className="flex flex-col items-center pt-1">
            <button
              type="button"
              data-activity-id="workspace"
              title={t("rail.workspace")}
              aria-label={t("rail.workspace")}
              aria-expanded={workspaceOpen}
              aria-controls="activity-sidebar"
              onClick={handleWorkspaceClick}
              className={activityButtonClass(workspaceOpen)}
            >
              {workspaceOpen && <ActiveIndicator />}
              <Files aria-hidden="true" className="h-[21px] w-[21px]" strokeWidth={1.7} />
            </button>

            {pluginTabs.map((pt) => {
              const tabKey: RailViewKey = `plugin:${pt.id}`;
              const selected = !paneSuppressed && drawerOpen && openView === tabKey;
              const Icon = pt.icon === "git-branch" ? GitBranch : Puzzle;
              return (
                <button
                  key={pt.id}
                  type="button"
                  data-activity-id={tabKey}
                  title={pt.label}
                  aria-label={pt.label}
                  aria-expanded={selected}
                  aria-controls="activity-sidebar"
                  onClick={() => handlePluginClick(tabKey)}
                  className={activityButtonClass(selected)}
                >
                  {selected && <ActiveIndicator />}
                  <Icon aria-hidden="true" className="h-[21px] w-[21px]" strokeWidth={1.7} />
                </button>
              );
            })}

            {railWorkspaceTabs.map((wt) => {
              const isColumbia = wt.icon === "columbia" || wt.id === "columbia:assistant";
              const isCanvas = wt.icon === "shapes" || wt.icon === "layout-dashboard" || wt.id === "canvas:clipboard";
              return (
                <button
                  key={wt.id}
                  type="button"
                  data-activity-id={`workspace-tab:${wt.id}`}
                  title={wt.label}
                  aria-label={wt.label}
                  onClick={() => onOpenWorkspaceTab?.(wt.id)}
                  className={activityButtonClass(false)}
                >
                  {isColumbia ? (
                    <ColumbiaTabIcon className="h-[21px] w-[21px] rounded-[5px]" />
                  ) : isCanvas ? (
                    <CanvasFrameIcon className="h-[21px] w-[21px]" />
                  ) : (
                    <Puzzle aria-hidden="true" className="h-[21px] w-[21px]" strokeWidth={1.7} />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col items-center pb-1">
            {onOpenSettingsPage && (
              <button
                type="button"
                data-activity-id="plugins-settings"
                title={t("rail.plugins")}
                aria-label={t("rail.plugins")}
                onClick={() => onOpenSettingsPage("plugins")}
                className={activityButtonClass(false)}
              >
                <Puzzle aria-hidden="true" className="h-[21px] w-[21px]" strokeWidth={1.7} />
              </button>
            )}

            <button
              type="button"
              data-activity-id="theme"
              title={t("rail.theme.tooltip", { theme: themeLabel })}
              aria-label={t("rail.theme.aria", { theme: themeLabel })}
              onClick={cycleTheme}
              className={activityButtonClass(false)}
            >
              <ThemeIcon aria-hidden="true" className="h-[21px] w-[21px]" strokeWidth={1.7} />
            </button>

            <button
              type="button"
              data-activity-id="settings"
              title={envReady ? t("rail.settings") : t("rail.settings.tooltipWithStatus", { status: statusTooltip })}
              aria-label={t("rail.settings.aria")}
              aria-current={activeTab === "settings" ? "page" : undefined}
              onClick={() => onSelectTab("settings")}
              className={activityButtonClass(activeTab === "settings")}
            >
              {activeTab === "settings" && <ActiveIndicator />}
              <span className="relative flex h-6 w-6 items-center justify-center">
                <Settings aria-hidden="true" className="h-[21px] w-[21px]" strokeWidth={1.7} />
                <span
                  aria-hidden="true"
                  className={`absolute -bottom-0.5 -right-1 h-2 w-2 rounded-full ring-2 ring-[#f3f3f4] dark:ring-[#18181a] ${statusDotClass}`}
                />
              </span>
            </button>
          </div>
        </nav>

        <div className="h-full min-w-0 flex-1 overflow-hidden">
          <aside
            id="activity-sidebar"
            ref={asideRef}
            style={{ width: `${renderedPaneWidth}px` }}
            aria-label={t("rail.sidebar.aria", { label: activeViewLabel })}
            aria-hidden={paneSuppressed || !drawerOpen}
            inert={paneSuppressed || !drawerOpen}
            className={`${paneSuppressed ? "hidden" : "flex"} h-full flex-col border-r border-zinc-200/90 bg-[#f8f8f9] dark:border-[#2c2c2e] dark:bg-[#1e1e20]`}
          >
            <header className="flex h-10 shrink-0 items-center px-3.5">
              <span
                title={activeViewLabel}
                className="truncate text-[12.5px] font-medium text-zinc-700 dark:text-zinc-200"
              >
                {activeViewLabel}
              </span>
            </header>

            <div className="relative min-h-0 flex-1">
              {mountedViews.has("workspace") && (
                <section
                  data-rail-view="workspace"
                  aria-label={t("rail.explorerContent")}
                  className={`absolute inset-0 min-h-0 flex-col ${
                    workspaceViewVisible ? "flex" : "hidden"
                  }`}
                >
                  {railContents.length > 0 ? (
                    railContents.map(({ id, render }) => (
                      <div key={id} className="flex min-h-0 flex-1 flex-col">
                        {render({
                          drawerOpen: true,
                          openDrawer: openWorkspaceView,
                          getRailBounds: () => asideRef.current?.getBoundingClientRect(),
                        })}
                      </div>
                    ))
                  ) : (
                    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                      <Files aria-hidden="true" className="h-5 w-5 text-zinc-400 dark:text-zinc-500" />
                      <span className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
                        {t("rail.noSidebar")}
                      </span>
                    </div>
                  )}
                </section>
              )}

              {pluginTabs.map((pt) => {
                const tabKey: RailViewKey = `plugin:${pt.id}`;
                if (!mountedViews.has(tabKey)) return null;
                const visible = !paneSuppressed && drawerOpen && openView === tabKey;
                return (
                  <section
                    key={pt.id}
                    data-rail-view={tabKey}
                    aria-label={t("rail.pluginContent", { label: pt.label })}
                    className={`absolute inset-0 min-h-0 flex-col ${
                      visible ? "flex" : "hidden"
                    }`}
                  >
                    <div className="min-h-0 flex-1 overflow-y-auto">
                      <PluginDomHost render={pt.render} className="h-full w-full" />
                    </div>
                  </section>
                );
              })}
            </div>
          </aside>
        </div>
      </div>

      {/* Right-edge width handle: hidden when settings suppresses the drawer. */}
      {!paneSuppressed && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("rail.resizeSidebar")}
          aria-valuemin={0}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          aria-valuenow={drawerOpen ? clampedWidth : 0}
          aria-valuetext={drawerOpen ? t("rail.sidebarPixels", { px: clampedWidth }) : t("rail.sidebarCollapsed")}
          tabIndex={0}
          title={t("common.resizeWidth")}
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={finishResize}
          onPointerCancel={finishResize}
          onLostPointerCapture={finishResize}
          onKeyDown={handleResizeKeyDown}
          onDoubleClick={() => {
            ensureViewMounted(openView);
            onSetDrawerOpen(true);
            onChangeSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
          }}
          className={`group absolute bottom-0 right-[-5px] top-0 z-30 w-[11px] cursor-col-resize touch-none bg-transparent outline-none before:content-[''] before:pointer-events-none before:absolute before:inset-y-0 before:left-1/2 before:-translate-x-1/2 before:w-[2px] before:transition-all before:duration-200 before:ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:before:w-[2px] focus-visible:before:bg-zinc-500/70 ${
            tensionActive
              ? "before:bg-zinc-500 dark:before:bg-zinc-300/80 before:opacity-100"
              : "before:bg-zinc-400/70 dark:before:bg-zinc-400/50 before:opacity-0 hover:before:opacity-100 active:before:opacity-100"
          }`}
        />
      )}
    </div>
  );
};
