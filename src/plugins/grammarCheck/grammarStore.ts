import {
  DEFAULT_GRAMMAR_SETTINGS,
  normalizeGrammarSettings,
  type GrammarDiagnostic,
  type GrammarSettings,
} from "./grammarAnalyzer.ts";

let currentSettings: GrammarSettings = {
  ...DEFAULT_GRAMMAR_SETTINGS,
  forbiddenWords: [...DEFAULT_GRAMMAR_SETTINGS.forbiddenWords],
};

const settingsListeners = new Set<(settings: GrammarSettings) => void>();
const diagnosticsByDoc = new Map<string, GrammarDiagnostic[]>();
const diagnosticsListeners = new Set<() => void>();
let activeDocKey: string | null = null;

function normalizeDocKey(docPath: string): string {
  return docPath.replaceAll("\\", "/").toLowerCase();
}

function settingsEqual(a: GrammarSettings, b: GrammarSettings): boolean {
  if (
    a.enableSyntaxCheck !== b.enableSyntaxCheck ||
    a.enableForbiddenWords !== b.enableForbiddenWords ||
    a.forbiddenWords.length !== b.forbiddenWords.length
  ) {
    return false;
  }
  for (let i = 0; i < a.forbiddenWords.length; i++) {
    if (a.forbiddenWords[i] !== b.forbiddenWords[i]) return false;
  }
  return true;
}

function diagnosticsEqual(
  a: readonly GrammarDiagnostic[] | undefined,
  b: readonly GrammarDiagnostic[],
): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id ||
      x.category !== y.category ||
      x.code !== y.code ||
      x.message !== y.message ||
      x.line !== y.line ||
      x.from !== y.from ||
      x.to !== y.to ||
      x.raw !== y.raw
    ) {
      return false;
    }
  }
  return true;
}

function emitDiagnostics(): void {
  for (const listener of Array.from(diagnosticsListeners)) {
    try {
      listener();
    } catch (err) {
      console.error("[Grammar Store] diagnostic listener error:", err);
    }
  }
}

export function getGrammarSettings(): GrammarSettings {
  return currentSettings;
}

export function setGrammarSettings(
  next: GrammarSettings | Partial<GrammarSettings>,
): GrammarSettings {
  const normalized = normalizeGrammarSettings({
    ...currentSettings,
    ...next,
  });
  if (settingsEqual(currentSettings, normalized)) {
    return currentSettings;
  }
  currentSettings = normalized;
  for (const listener of Array.from(settingsListeners)) {
    try {
      listener(currentSettings);
    } catch (err) {
      console.error("[Grammar Store] settings listener error:", err);
    }
  }
  return currentSettings;
}

export function subscribeGrammarSettings(
  listener: (settings: GrammarSettings) => void,
): () => void {
  settingsListeners.add(listener);
  return () => {
    settingsListeners.delete(listener);
  };
}

export function getDocumentDiagnostics(docPath: string): GrammarDiagnostic[] {
  if (!docPath) return [];
  return diagnosticsByDoc.get(normalizeDocKey(docPath)) ?? [];
}

export function getActiveDiagnostics(): GrammarDiagnostic[] {
  if (!activeDocKey) return [];
  return diagnosticsByDoc.get(activeDocKey) ?? [];
}

export function publishDocumentDiagnostics(
  docPath: string,
  diagnostics: readonly GrammarDiagnostic[],
): void {
  const key = normalizeDocKey(docPath);
  const prev = diagnosticsByDoc.get(key);
  const sameDoc = activeDocKey === key;
  if (sameDoc && diagnosticsEqual(prev, diagnostics)) return;
  activeDocKey = key;
  diagnosticsByDoc.set(key, [...diagnostics]);
  emitDiagnostics();
}

export function clearGrammarDiagnostics(docPath?: string): void {
  if (typeof docPath === "string") {
    const key = normalizeDocKey(docPath);
    const existed = diagnosticsByDoc.delete(key);
    const wasActive = activeDocKey === key;
    if (wasActive) activeDocKey = null;
    if (existed || wasActive) emitDiagnostics();
    return;
  }
  if (diagnosticsByDoc.size === 0 && activeDocKey === null) return;
  diagnosticsByDoc.clear();
  activeDocKey = null;
  emitDiagnostics();
}

export function subscribeGrammarDiagnostics(listener: () => void): () => void {
  diagnosticsListeners.add(listener);
  return () => {
    diagnosticsListeners.delete(listener);
  };
}
