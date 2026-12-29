import React from "react";
import { version as appVersion } from "../../package.json";
import { useI18n } from "../i18n";
import type { EngineHealth, PluginStatusBarItem } from "../types";

interface StatusBarProps {
  health: EngineHealth | null;
  pluginItems: PluginStatusBarItem[];
  onOpenEnvStatus: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  health,
  pluginItems,
  onOpenEnvStatus,
}) => {
  const { t } = useI18n();
  const envReady = Boolean(health?.ok && health?.pandoc_path);
  const dotClass =
    health === null
      ? "animate-pulse bg-(--pagella-warn)"
      : envReady
        ? "bg-(--text-muted)"
        : "bg-(--pagella-danger)";
  const envLabel =
    health === null
      ? t("rail.env.checking")
      : envReady
        ? t("settings.envHealthy")
        : t("settings.envMissing");
  const envTooltip =
    health === null
      ? t("rail.env.checking")
      : envReady
        ? t("rail.env.ready", {
            pandoc: health.pandoc_version,
            python: health.python_version,
          })
        : t("rail.env.needsCheck");

  const leftItems = pluginItems.filter((item) => item.align !== "right");
  const rightItems = pluginItems.filter((item) => item.align === "right");

  return (
    <footer className="pagella-statusbar shrink-0 h-6 px-4 flex items-center justify-between gap-3 text-[11px] leading-none select-none">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenEnvStatus}
          title={envTooltip}
          className="inline-flex items-center gap-1.5 hover:text-(--text-primary) transition-colors cursor-pointer shrink-0"
        >
          <span
            aria-hidden="true"
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`}
          />
          <span className="truncate text-(--text-muted)">{envLabel}</span>
        </button>

        {leftItems.map((item) => (
          <button
            key={item.id}
            type="button"
            title={item.title}
            onClick={item.onClick}
            className={
              item.onClick
                ? "hover:text-(--text-primary) transition-colors cursor-pointer truncate"
                : "cursor-default truncate"
            }
          >
            {item.text}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-3 shrink-0">
        {rightItems.map((item) => (
          <button
            key={item.id}
            type="button"
            title={item.title}
            onClick={item.onClick}
            className={
              item.onClick
                ? "hover:text-(--text-primary) transition-colors cursor-pointer"
                : "cursor-default"
            }
          >
            {item.text}
          </button>
        ))}

        <span className="text-(--text-muted) tabular-nums">v{appVersion}</span>
      </div>
    </footer>
  );
};
