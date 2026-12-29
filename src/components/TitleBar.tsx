import React from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, PanelLeft, Square, X } from "lucide-react";
import appIconUrl from "../assets/app-icon.svg";
import { useI18n } from "../i18n";

interface TitleBarProps {
  activeFileName?: string;
  onQuickOpen?: () => void;
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  activeFileName,
  onQuickOpen,
  sidebarOpen,
  onToggleSidebar,
}) => {
  const { t } = useI18n();
  const handleMinimize = async () => {
    try {
      await getCurrentWindow().minimize();
    } catch {}
  };

  const handleMaximize = async () => {
    try {
      await getCurrentWindow().toggleMaximize();
    } catch {}
  };

  const handleClose = async () => {
    try {
      await getCurrentWindow().close();
    } catch {}
  };

  return (
    <header
      data-tauri-drag-region
      className="pagella-titlebar shrink-0 flex items-center justify-between px-3.5 gap-3 select-none"
    >
      {/* Left Brand */}
      <div data-tauri-drag-region className="flex items-center gap-2">
        <img
          src={appIconUrl}
          alt="Pagella"
          draggable={false}
          className="w-5 h-5 object-contain shrink-0 pointer-events-none invert dark:invert-0"
        />
        <span
          data-tauri-drag-region
          className="text-[13px] font-semibold tracking-tight text-(--text-primary)"
        >
          Pagella
        </span>
        {onToggleSidebar && (
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label={t("rail.workspace")}
            aria-expanded={Boolean(sidebarOpen)}
            title={t("rail.workspace")}
            className={`ml-1 w-6.5 h-6.5 rounded-(--pagella-radius-sm) flex items-center justify-center transition-colors cursor-pointer ${
              sidebarOpen
                ? "bg-(--pagella-accent-fill) text-(--text-primary)"
                : "text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary)"
            }`}
          >
            <PanelLeft aria-hidden="true" className="w-4 h-4" strokeWidth={1.7} />
          </button>
        )}
      </div>

      {/* Spacer keeps window controls right-aligned while preserving drag region */}
      <div data-tauri-drag-region className="flex-1 min-w-0 h-full" />

      {/* Right Window Controls */}
      <div className="flex shrink-0 items-center gap-1">
        <button
          onClick={handleMinimize}
          aria-label={t("titleBar.minimize")}
          className="w-7 h-7 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) transition-colors cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={handleMaximize}
          aria-label={t("titleBar.maximize")}
          className="w-7 h-7 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-(--pagella-accent-fill) hover:text-(--text-primary) transition-colors cursor-pointer"
        >
          <Square className="w-3 h-3" />
        </button>
        <button
          onClick={handleClose}
          aria-label={t("titleBar.close")}
          className="w-7 h-7 rounded-(--pagella-radius-sm) flex items-center justify-center text-(--text-secondary) hover:bg-rose-500 hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
};
