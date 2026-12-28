export type LocaleMode = "system" | "zh-CN" | "en";
export type ResolvedLocale = "zh-CN" | "en";

export function normalizeLocaleMode(value: unknown): LocaleMode {
  if (value === "zh-CN" || value === "en" || value === "system") return value;
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if (lower === "system" || lower === "auto") return "system";
    if (lower.startsWith("zh")) return "zh-CN";
    if (lower.startsWith("en")) return "en";
  }
  return "system";
}

export function detectSystemLocale(
  languages?: readonly string[] | null,
  language?: string | null,
): ResolvedLocale {
  const candidates: string[] = [];
  if (languages && languages.length > 0) {
    for (const item of languages) {
      if (typeof item === "string" && item.trim()) candidates.push(item.trim());
    }
  }
  if (typeof language === "string" && language.trim()) {
    candidates.push(language.trim());
  }
  if (candidates.length === 0 && typeof navigator !== "undefined") {
    if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
      candidates.push(...navigator.languages);
    }
    if (navigator.language) candidates.push(navigator.language);
  }
  for (const tag of candidates) {
    const lower = tag.toLowerCase();
    if (lower.startsWith("zh")) return "zh-CN";
    if (lower.startsWith("en")) return "en";
  }
  return "en";
}

export function resolveLocale(
  mode: LocaleMode,
  languages?: readonly string[] | null,
  language?: string | null,
): ResolvedLocale {
  if (mode === "zh-CN" || mode === "en") return mode;
  return detectSystemLocale(languages, language);
}

export function formatMessage(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
    const value = params[key];
    return value === undefined ? match : String(value);
  });
}
