import type { ColorSchemeId, ThemeMode } from "../types";

export const DEFAULT_THEME_MODE: ThemeMode = "system";
export const DEFAULT_COLOR_SCHEME: ColorSchemeId = "neutral";
export const THEME_STORAGE_KEY = "pagella.appearance";

export interface ColorSchemeMeta {
  id: ColorSchemeId;
  labelKey:
    | "settings.appearance.schemeNeutralTitle"
    | "settings.appearance.schemeSageTitle"
    | "settings.appearance.schemeFolioTitle"
    | "settings.appearance.schemeIndigoTitle";
  /** Preview swatch hex values used in Appearance settings cards. */
  swatches: {
    light: {
      canvas: string;
      surface: string;
      panel: string;
      accent: string;
      primary: string;
    };
    dark: {
      canvas: string;
      surface: string;
      panel: string;
      accent: string;
      primary: string;
    };
  };
}

export const COLOR_SCHEMES: readonly ColorSchemeMeta[] = [
  {
    id: "neutral",
    labelKey: "settings.appearance.schemeNeutralTitle",
    swatches: {
      light: {
        canvas: "#f4f4f5",
        surface: "#ffffff",
        panel: "#f4f4f5",
        accent: "#18181b",
        primary: "#18181b",
      },
      dark: {
        canvas: "#141416",
        surface: "#19191b",
        panel: "#141416",
        accent: "#e4e4e7",
        primary: "#d4d4d8",
      },
    },
  },
  {
    id: "sage",
    labelKey: "settings.appearance.schemeSageTitle",
    swatches: {
      light: {
        canvas: "#e5eee3",
        surface: "#f5faf4",
        panel: "#e5eee3",
        accent: "#496b57",
        primary: "#263d32",
      },
      dark: {
        canvas: "#171b18",
        surface: "#202320",
        panel: "#171b18",
        accent: "#a9c6ae",
        primary: "#d8e7d7",
      },
    },
  },
  {
    id: "folio",
    labelKey: "settings.appearance.schemeFolioTitle",
    swatches: {
      light: {
        canvas: "#E9E2D5",
        surface: "#FAF6EC",
        panel: "#E9E2D5",
        accent: "#79562F",
        primary: "#493725",
      },
      dark: {
        canvas: "#1B1814",
        surface: "#252119",
        panel: "#1B1814",
        accent: "#D5B88A",
        primary: "#DCC7A1",
      },
    },
  },
  {
    id: "indigo",
    labelKey: "settings.appearance.schemeIndigoTitle",
    swatches: {
      light: {
        canvas: "#E1E8EB",
        surface: "#F5F8F9",
        panel: "#E1E8EB",
        accent: "#42647B",
        primary: "#30465B",
      },
      dark: {
        canvas: "#171E26",
        surface: "#222B35",
        panel: "#171E26",
        accent: "#ABC4D6",
        primary: "#C2D6E1",
      },
    },
  },
];

export const COLOR_SCHEME_IDS: readonly ColorSchemeId[] = COLOR_SCHEMES.map((s) => s.id);

export function normalizeThemeMode(value: unknown): ThemeMode {
  return value === "light" || value === "dark" || value === "system"
    ? value
    : DEFAULT_THEME_MODE;
}

export function normalizeColorScheme(value: unknown): ColorSchemeId {
  return value === "neutral" || value === "sage" || value === "folio" || value === "indigo"
    ? value
    : DEFAULT_COLOR_SCHEME;
}

export function resolveDarkMode(mode: ThemeMode, prefersDark: boolean): boolean {
  return mode === "dark" || (mode === "system" && prefersDark);
}

export interface ResolvedThemeState {
  /** Legacy alias for `mode`, preserved for existing plugin listeners. */
  theme: ThemeMode;
  mode: ThemeMode;
  colorScheme: ColorSchemeId;
  dark: boolean;
}

export function readCurrentThemeState(): ResolvedThemeState {
  const root = document.documentElement;
  const modeAttr = root.dataset.themeMode;
  const mode = normalizeThemeMode(modeAttr);
  const colorScheme = normalizeColorScheme(root.dataset.colorScheme);
  const dark = root.classList.contains("dark");
  return { theme: mode, mode, colorScheme, dark };
}

export function getThemeToken(name: string): string {
  if (typeof window === "undefined" || typeof name !== "string") return "";
  const trimmed = name.trim();
  if (!trimmed) return "";
  const prop = trimmed.startsWith("--") ? trimmed : `--${trimmed}`;
  return window.getComputedStyle(document.documentElement).getPropertyValue(prop).trim();
}

export function readThemeMirror(): { theme: ThemeMode; colorScheme: ColorSchemeId } | null {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { theme?: unknown; colorScheme?: unknown } | null;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      theme: normalizeThemeMode(parsed.theme),
      colorScheme: normalizeColorScheme(parsed.colorScheme),
    };
  } catch {
    return null;
  }
}

export function applyThemeToDocument(
  doc: Document,
  mode: ThemeMode,
  colorScheme: ColorSchemeId,
  dark: boolean
): void {
  const root = doc.documentElement;
  const changed =
    root.dataset.themeReady === "true" &&
    (root.classList.contains("dark") !== dark ||
      root.dataset.colorScheme !== colorScheme ||
      root.dataset.themeMode !== mode);
  if (changed) {
    root.dataset.themeSwitching = "true";
  }
  root.classList.toggle("dark", dark);
  root.dataset.colorScheme = colorScheme;
  root.dataset.themeMode = mode;
  root.style.colorScheme = dark ? "dark" : "light";
  root.dataset.themeReady = "true";
  if (changed) {
    // Force a style flush so all elements snap to the new theme tokens together
    // without mismatched mid-transition card/input/button colors.
    void root.offsetHeight;
    const win = doc.defaultView;
    if (win) {
      win.requestAnimationFrame(() => {
        win.requestAnimationFrame(() => {
          delete root.dataset.themeSwitching;
        });
      });
    } else {
      delete root.dataset.themeSwitching;
    }
  }
}

export function persistThemeMirror(
  mode: ThemeMode,
  colorScheme: ColorSchemeId,
  dark: boolean
): void {
  try {
    window.localStorage.setItem(
      THEME_STORAGE_KEY,
      JSON.stringify({ theme: mode, colorScheme, dark })
    );
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}
