import React, { useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowUpCircle, ChevronRight, ExternalLink, FolderOpen, Monitor, Moon, Settings, Sun } from "lucide-react";
import { version as appVersion } from "../../package.json";
import { useI18n } from "../i18n";
import type { EditorTab, EngineHealth, PluginPreviewToolbarItem, PluginStatusBarItem, ThemeMode, WorkspaceNode } from "../types";
import { PluginDomHost } from "./PluginDomHost";
import { CanvasFrameIcon, ColumbiaTabIcon } from "./WorkspaceDock";

interface StatusBarProps {
  health: EngineHealth | null;
  pluginItems: PluginStatusBarItem[];
  previewToolbarItems?: PluginPreviewToolbarItem[];
  statusWorkspaceTabs?: Array<{ id: string; label: string; icon?: string }>;
  onOpenWorkspaceTab?: (tabId: string) => void;
  activeDoc?: EditorTab | null;
  wordOutputPath?: string;
  workspaceTrees?: WorkspaceNode[];
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  hasUpdate?: boolean;
  updateVersion?: string;
  onOpenUpdates?: () => void;
  settingsActive?: boolean;
  onPreloadSettings?: () => void;
  onOpenSettings: () => void;
}

function getStatusPathParts(tab: EditorTab, roots: WorkspaceNode[]) {
  const path = tab.path.replaceAll("\\", "/");
  const root = roots
    .map(({ path }) => path.replaceAll("\\", "/").replace(/\/+$/, ""))
    .filter((root) => path.toLowerCase().startsWith(root.toLowerCase() + "/"))
    .sort((a, b) => b.length - a.length)[0];
  const parts = (root ? path.slice(root.lastIndexOf("/") + 1) : path).split("/").filter(Boolean);
  return parts.length > 5 ? ["…", ...parts.slice(-5)] : parts;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  health,
  pluginItems,
  previewToolbarItems = [],
  statusWorkspaceTabs = [],
  onOpenWorkspaceTab,
  activeDoc,
  wordOutputPath,
  workspaceTrees = [],
  theme,
  onThemeChange,
  hasUpdate = false,
  updateVersion,
  onOpenUpdates,
  settingsActive,
  onPreloadSettings,
  onOpenSettings,
}) => {
  const { t } = useI18n();
  const cycleTheme = () => {
    const next: ThemeMode = theme === "system" ? "light" : theme === "light" ? "dark" : "system";
    onThemeChange(next);
  };
  const ThemeIcon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;
  const themeLabel = theme === "light" ? t("rail.theme.light") : theme === "dark" ? t("rail.theme.dark") : t("rail.theme.system");
  const envReady = Boolean(health?.ok && health?.pandoc_path);
  const envTooltip =
    health === null
      ? t("rail.env.checking")
      : envReady
        ? t("rail.env.ready", {
            pandoc: health.pandoc_version,
            python: health.python_version,
          })
        : t("rail.env.needsCheck");

  const pathParts = useMemo(
    () => (activeDoc && !activeDoc.isVirtual && activeDoc.path ? getStatusPathParts(activeDoc, workspaceTrees) : []),
    [activeDoc, workspaceTrees],
  );

  const leftItems = pluginItems.filter((item) => item.align !== "right");
  const rightItems = pluginItems.filter((item) => item.align === "right");
  const exported = wordOutputPath ? t("mord.toolbar.exportedTo", { path: wordOutputPath }) : "";

  return (
    <footer className="pagella-statusbar shrink-0 h-8 px-4 pt-0.5 pb-1.5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 text-[11.5px] select-none">
      <div className="flex items-center gap-3 min-w-0 h-full justify-self-start">
        {wordOutputPath ? (
          <div className="flex min-w-0 items-center gap-1 text-(--text-secondary)">
            <span role="status" title={exported} className="truncate">{exported}</span>
            {[false, true].map(revealInFolder => (
              <button type="button" key={String(revealInFolder)}
                className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded hover:bg-(--pagella-accent-fill) hover:text-(--text-primary)"
                title={t(revealInFolder ? "mord.toolbar.locateFile" : "mord.toolbar.openFile")}
                aria-label={t(revealInFolder ? "mord.toolbar.revealOutputAria" : "mord.toolbar.openOutputAria")}
                onClick={() => void invoke("open_path_in_system", { path: wordOutputPath, revealInFolder }).catch(console.error)}>
                {revealInFolder ? <FolderOpen size={13} /> : <ExternalLink size={13} />}
              </button>
            ))}
          </div>
        ) : activeDoc && (
          <div
            aria-label={t("editor.filePathAria")}
            title={activeDoc.isVirtual ? undefined : activeDoc.path || activeDoc.name}
            className="flex min-w-0 items-center gap-0.5 text-(--text-secondary)"
          >
            {activeDoc.isVirtual ? (
              <span className="truncate">{t("editor.unsavedOnDisk")}</span>
            ) : (
              <ol className="flex min-w-0 items-center gap-0.5 overflow-hidden">
                {pathParts.map((part, index) => (
                  <li key={index} className="flex min-w-0 items-center gap-0.5">
                    {index > 0 && <ChevronRight aria-hidden="true" className="size-3 shrink-0 opacity-60" />}
                    <span
                      className={`truncate ${index === pathParts.length - 1 ? "text-(--text-primary)" : ""}`}
                      aria-current={index === pathParts.length - 1 ? "page" : undefined}
                    >
                      {part}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}

        {leftItems.map((item) => (
          <button
            key={item.id}
            type="button"
            title={item.title}
            onClick={item.onClick}
            className={
              item.onClick
                ? "inline-flex items-center hover:text-(--text-primary) transition-colors cursor-pointer truncate"
                : "inline-flex items-center cursor-default truncate"
            }
          >
            {item.text}
          </button>
        ))}
      </div>

      <div className="pagella-statusbar-stats flex items-center justify-center gap-2 min-w-0 h-full justify-self-center">
        {activeDoc && previewToolbarItems.map((item) => (
          <PluginDomHost key={item.id} render={item.render} className="min-w-0 max-w-full flex items-center" />
        ))}
      </div>

      <div className="flex items-center gap-3 shrink-0 h-full justify-self-end">
        {rightItems.map((item) => (
          <button
            key={item.id}
            type="button"
            title={item.title}
            onClick={item.onClick}
            className={
              item.onClick
                ? "inline-flex items-center hover:text-(--text-primary) transition-colors cursor-pointer"
                : "inline-flex items-center cursor-default"
            }
          >
            {item.text}
          </button>
        ))}

        {hasUpdate && onOpenUpdates && (
          <button
            type="button"
            data-statusbar-update
            onClick={onOpenUpdates}
            title={
              updateVersion
                ? `${t("settings.updateAvailable")} (v${updateVersion})`
                : t("settings.updateAvailable")
            }
            aria-label={t("settings.updateAvailable")}
            className="inline-flex items-center gap-1 h-5.5 px-2 rounded-(--pagella-radius-sm) border border-(--border-subtle) bg-(--pagella-accent-fill) text-(--pagella-accent) hover:brightness-105 text-[11px] font-medium transition-colors cursor-pointer shrink-0 tabular-nums"
          >
            <ArrowUpCircle aria-hidden="true" className="w-3 h-3 shrink-0" />
            <span>{updateVersion ? `v${updateVersion}` : t("settings.updateAvailable")}</span>
          </button>
        )}

        <span className="inline-flex items-center text-(--text-muted) tabular-nums">v{appVersion}</span>

        {statusWorkspaceTabs.map((wt) => {
          const isColumbia = wt.icon === "columbia" || wt.id === "columbia:assistant";
          const isCanvas = wt.icon === "shapes" || wt.icon === "layout-dashboard" || wt.id === "canvas:clipboard";
          return (
            <button
              key={wt.id}
              type="button"
              data-statusbar-tab={wt.id}
              title={wt.label}
              aria-label={wt.label}
              onClick={() => onOpenWorkspaceTab?.(wt.id)}
              className="w-6 h-6 rounded-(--pagella-radius-sm) inline-flex items-center justify-center text-(--text-muted) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) transition-colors cursor-pointer"
            >
              {isColumbia ? (
                <ColumbiaTabIcon className="w-3.5 h-3.5" />
              ) : isCanvas ? (
                <CanvasFrameIcon className="w-3.5 h-3.5" />
              ) : null}
            </button>
          );
        })}

        <button
          type="button"
          onClick={cycleTheme}
          title={t("rail.theme.tooltip", { theme: themeLabel })}
          aria-label={t("rail.theme.aria", { theme: themeLabel })}
          className="w-6 h-6 rounded-(--pagella-radius-sm) inline-flex items-center justify-center text-(--text-muted) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) transition-colors cursor-pointer"
        >
          <ThemeIcon aria-hidden="true" className="w-3.5 h-3.5" strokeWidth={1.7} />
        </button>

        <button
          type="button"
          onPointerEnter={onPreloadSettings}
          onFocus={onPreloadSettings}
          onClick={onOpenSettings}
          title={envReady ? t("rail.settings") : t("rail.settings.tooltipWithStatus", { status: envTooltip })}
          aria-label={t("rail.settings.aria")}
          aria-current={settingsActive ? "page" : undefined}
          className={`w-6 h-6 rounded-(--pagella-radius-sm) inline-flex items-center justify-center transition-colors cursor-pointer ${
            settingsActive
              ? "bg-(--pagella-accent-fill) text-(--text-primary)"
              : "text-(--text-muted) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary)"
          }`}
        >
          <Settings aria-hidden="true" className="w-3.5 h-3.5" strokeWidth={1.7} />
        </button>
      </div>
    </footer>
  );
};
