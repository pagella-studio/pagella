import React from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Download, Loader2, Minus, Search, Square, X } from "lucide-react";
import appIconUrl from "../assets/app-icon.svg";
import { useI18n } from "../i18n";

interface TitleBarProps {
  activeFileName?: string;
  onQuickOpen?: () => void;
  onExportWord?: () => Promise<void>;
  exportDisabled?: boolean;
  exporting?: boolean;
}

export const TitleBar: React.FC<TitleBarProps> = ({ activeFileName, onQuickOpen, onExportWord, exportDisabled, exporting }) => {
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
      className="pagella-titlebar shrink-0 flex items-center justify-between px-4 gap-3 select-none"
    >
      {/* Left Brand */}
      <div data-tauri-drag-region className="flex items-center gap-2">
        <img
          src={appIconUrl}
          alt="Pagella"
          draggable={false}
          className="w-6 h-6 object-contain shrink-0 pointer-events-none invert dark:invert-0"
        />
        <span
          data-tauri-drag-region
          className="text-sm font-semibold tracking-tight text-(--text-primary)"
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
          className="pagella-quick-open min-w-0 flex items-center gap-2 px-3 cursor-pointer truncate"
        >
          <Search aria-hidden="true" className="size-4 shrink-0" />
          <span className="truncate">{activeFileName || t("editor.quickOpen.cmdLabel")}</span>
        </button>
      ) : (
        <div data-tauri-drag-region className="min-w-0 text-xs text-(--text-secondary) truncate">{activeFileName || ""}</div>
      )}

      {/* Right Window Controls */}
      <div className="flex shrink-0 items-center gap-1">
        {onExportWord && (
          <button
            type="button"
            aria-label={t("mord.toolbar.exportWord")}
            title={t("mord.toolbar.exportWord")}
            disabled={exportDisabled}
            onClick={() => { void onExportWord(); }}
            className="pagella-primary flex items-center gap-1.5 px-3 h-8 text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default mr-2"
          >
            {exporting ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Download aria-hidden="true" className="size-4" />}
            <span className="hidden sm:inline">{t("mord.toolbar.exportWord")}</span>
          </button>
        )}
        <button
          onClick={handleMinimize}
          aria-label={t("titleBar.minimize")}
          className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-[#2d2d2e] hover:text-zinc-900 dark:hover:text-[#f9fafb] transition-colors cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={handleMaximize}
          aria-label={t("titleBar.maximize")}
          className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-[#2d2d2e] hover:text-zinc-900 dark:hover:text-[#f9fafb] transition-colors cursor-pointer"
        >
          <Square className="w-3 h-3" />
        </button>
        <button
          onClick={handleClose}
          aria-label={t("titleBar.close")}
          className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:bg-rose-500 hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
};
