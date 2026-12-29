import React from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Search, Square, X } from "lucide-react";
import appIconUrl from "../assets/app-icon.svg";
import { useI18n } from "../i18n";

interface TitleBarProps {
  activeFileName?: string;
  onQuickOpen?: () => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({ activeFileName, onQuickOpen }) => {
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
      </div>

      {/* Use the registered quick-open command; it respects plugin enablement. */}
      {onQuickOpen ? (
        <button
          type="button"
          onClick={onQuickOpen}
          aria-label={t("editor.quickOpen.cmdLabel")}
          title={t("editor.quickOpen.cmdLabel")}
          className="pagella-quick-open min-w-0 flex items-center justify-between gap-2 px-2.5 cursor-pointer"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <Search aria-hidden="true" className="size-3.5 shrink-0 opacity-75" />
            <span className="truncate">{activeFileName || t("editor.quickOpen.cmdLabel")}</span>
          </span>
          <kbd className="pagella-kbd hidden sm:inline-flex shrink-0">Ctrl P</kbd>
        </button>
      ) : (
        <div data-tauri-drag-region className="min-w-0 text-xs text-(--text-secondary) truncate">{activeFileName || ""}</div>
      )}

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
