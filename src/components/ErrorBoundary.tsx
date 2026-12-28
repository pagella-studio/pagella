import React from "react";
import { t } from "../i18n";

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode; fallbackTitle?: string },
  State
> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || t("errorBoundary.defaultMessage") };
  }

  componentDidCatch(error: Error) {
    console.error("UI ErrorBoundary caught:", error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-zinc-500 dark:text-zinc-400">
          <p className="text-[13px] font-medium text-zinc-700 dark:text-zinc-200">
            {this.props.fallbackTitle || t("errorBoundary.defaultTitle")}
          </p>
          <p className="text-[11.5px] mt-1 font-mono opacity-80 max-w-md break-all">
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: "" })}
            className="mt-3 px-3 py-1.5 rounded-md bg-zinc-900 dark:bg-[#f9fafb] text-white dark:text-[#151517] hover:bg-zinc-800 dark:hover:bg-white text-[12px] font-medium cursor-pointer"
          >
            {t("errorBoundary.recover")}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
