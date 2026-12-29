import { useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useI18n } from "../i18n";

type PaperTheme = "light" | "dark";

export function usePaperTheme(isDarkUi: boolean) {
  const uiTheme: PaperTheme = isDarkUi ? "dark" : "light";
  const [choice, setChoice] = useState({ uiTheme, theme: uiTheme });
  const followsNewUiTheme = choice.uiTheme !== uiTheme;
  // Reset a manual paper choice before committing a change in interface brightness.
  if (followsNewUiTheme) setChoice({ uiTheme, theme: uiTheme });
  const theme = followsNewUiTheme ? uiTheme : choice.theme;
  const setTheme = (next: PaperTheme) => setChoice({ uiTheme, theme: next });
  return [theme, setTheme] as const;
}

export function PaperThemeSwitch({ theme, onChange }: {
  theme: PaperTheme;
  onChange: (theme: PaperTheme) => void;
}) {
  const { t } = useI18n();
  return (
    <div role="group" aria-label={t("paperTheme.group")}
      className="inline-flex rounded-(--pagella-radius-sm) border border-(--border-subtle) p-0.5 bg-(--surface-2)">
      {(["light", "dark"] as const).map(value => {
        const label = value === "light" ? t("paperTheme.light") : t("paperTheme.dark");
        const Icon = value === "light" ? Sun : Moon;
        return (
          <button key={value} type="button" aria-label={label} title={label}
            aria-pressed={theme === value} onClick={() => onChange(value)}
            className={`pagella-toolbar-button min-w-6 w-7 h-5.5 rounded-(--pagella-radius-sm) flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--pagella-accent) ${
              theme === value
                ? "bg-(--pagella-accent-fill) text-(--pagella-accent) shadow-2xs"
                : "text-(--text-secondary) hover:text-(--text-primary)"
            }`}>
            <Icon aria-hidden="true" className="w-3.5 h-3.5" />
          </button>
        );
      })}
    </div>
  );
}
