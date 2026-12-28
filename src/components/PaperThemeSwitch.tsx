import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useI18n } from "../i18n";

type PaperTheme = "light" | "dark";

export function usePaperTheme(isDarkUi: boolean) {
  const [theme, setTheme] = useState<PaperTheme>(isDarkUi ? "dark" : "light");
  useEffect(() => {
    setTheme(isDarkUi ? "dark" : "light");
  }, [isDarkUi]);
  return [theme, setTheme] as const;
}

export function PaperThemeSwitch({ theme, onChange }: {
  theme: PaperTheme;
  onChange: (theme: PaperTheme) => void;
}) {
  const { t } = useI18n();
  return (
    <div role="group" aria-label={t("paperTheme.group")}
      className="inline-flex rounded-md border border-zinc-200 dark:border-zinc-700 p-0.5 bg-zinc-100 dark:bg-zinc-900">
      {(["light", "dark"] as const).map(value => {
        const label = value === "light" ? t("paperTheme.light") : t("paperTheme.dark");
        const Icon = value === "light" ? Sun : Moon;
        return (
          <button key={value} type="button" aria-label={label} title={label}
            aria-pressed={theme === value} onClick={() => onChange(value)}
            className={`pagella-toolbar-button min-w-6 w-7 h-5.5 rounded flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 ${
              theme === value
                ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-2xs"
                : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
            }`}>
            <Icon aria-hidden="true" className="w-3.5 h-3.5" />
          </button>
        );
      })}
    </div>
  );
}
