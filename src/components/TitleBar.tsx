import React from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, X } from "lucide-react";
import appIconUrl from "../assets/app-icon.svg";
import { useI18n } from "../i18n";

interface TitleBarProps {
  activeFileName?: string;
}

export const TitleBar: React.FC<TitleBarProps> = ({ activeFileName }) => {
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
      className="h-9 shrink-0 flex items-center justify-between px-3 border-b border-zinc-200/80 dark:border-[#2c2c2e] bg-[#f6f6f7] dark:bg-[#1b1b1c] select-none"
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
          className="text-[12px] font-semibold tracking-tight text-zinc-800 dark:text-zinc-200"
        >
          Pagella
        </span>
      </div>

      {/* Center Active Document Indicator */}
      <div
        data-tauri-drag-region
        className="text-[11.5px] text-zinc-500 dark:text-zinc-400 truncate max-w-[45%]"
      >
        {activeFileName || ""}
      </div>

      {/* Right Window Controls */}
      <div className="flex items-center gap-0.5">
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
