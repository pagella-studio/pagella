import { useCallback, useSyncExternalStore } from "react";
import {
  formatMessage,
  normalizeLocaleMode,
  resolveLocale,
  type LocaleMode,
  type ResolvedLocale,
} from "./core.ts";
import { zhCN, type MessageCatalog, type MessageKey } from "./locales/zh-CN/index.ts";
import { en } from "./locales/en/index.ts";
import { translateBackendMessage } from "./backendErrors.ts";

export {
  detectSystemLocale,
  formatMessage,
  normalizeLocaleMode,
  resolveLocale,
  type LocaleMode,
  type ResolvedLocale,
} from "./core.ts";
export type { MessageCatalog, MessageKey } from "./locales/zh-CN/index.ts";

export const MESSAGES: Record<ResolvedLocale, MessageCatalog> = {
  "zh-CN": zhCN,
  en,
};

let currentLocaleMode: LocaleMode = "system";
let currentResolvedLocale: ResolvedLocale = resolveLocale("system");
const listeners = new Set<() => void>();

function applyDocumentLang(locale: ResolvedLocale) {
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = locale;
  }
}

applyDocumentLang(currentResolvedLocale);

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

export function getLocaleMode(): LocaleMode {
  return currentLocaleMode;
}

export function getLocale(): ResolvedLocale {
  return currentResolvedLocale;
}

export function setLocaleMode(mode: LocaleMode): ResolvedLocale {
  const normalized = normalizeLocaleMode(mode);
  const nextResolved = resolveLocale(normalized);
  const changed = normalized !== currentLocaleMode || nextResolved !== currentResolvedLocale;
  currentLocaleMode = normalized;
  currentResolvedLocale = nextResolved;
  applyDocumentLang(nextResolved);
  if (changed) notifyListeners();
  return nextResolved;
}

export function syncSystemLocale(): ResolvedLocale {
  const nextResolved = resolveLocale(currentLocaleMode);
  if (nextResolved !== currentResolvedLocale) {
    currentResolvedLocale = nextResolved;
    applyDocumentLang(nextResolved);
    notifyListeners();
  }
  return currentResolvedLocale;
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLocale(): ResolvedLocale {
  return useSyncExternalStore(subscribeLocale, getLocale, getLocale);
}

export function useLocaleMode(): LocaleMode {
  return useSyncExternalStore(subscribeLocale, getLocaleMode, getLocaleMode);
}

export function tFor(
  locale: ResolvedLocale,
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  const catalog = MESSAGES[locale] ?? zhCN;
  const template = catalog[key] ?? zhCN[key] ?? key;
  return formatMessage(template, params);
}

export function t(
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  return tFor(currentResolvedLocale, key, params);
}

export function localize<T>(zh: T, enValue: T, locale: ResolvedLocale = currentResolvedLocale): T {
  return locale === "en" ? enValue : zh;
}

export function useI18n() {
  const locale = useLocale();
  const localeMode = useLocaleMode();
  const translate = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => tFor(locale, key, params),
    [locale],
  );
  return {
    locale,
    localeMode,
    t: translate,
    isEn: locale === "en",
    isZh: locale === "zh-CN",
  };
}

export { translateBackendMessage } from "./backendErrors.ts";

export function formatBackendError(raw: unknown, locale: ResolvedLocale = currentResolvedLocale): string {
  return translateBackendMessage(raw, locale);
}

export function defineLocalizedGetter<T extends object, K extends keyof T>(
  target: T,
  key: K,
  getter: () => T[K],
): T {
  Object.defineProperty(target, key, {
    enumerable: true,
    configurable: true,
    get: getter,
  });
  return target;
}
