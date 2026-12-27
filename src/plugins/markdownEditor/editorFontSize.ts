import { useEffect, useMemo, useSyncExternalStore } from "react";

const DEFAULT_FONT_SIZE = 14;
const clampFontSize = (size: number) => Math.max(11, Math.min(24, size));

function createFontSizeStore(initial: number) {
  let configured = initial;
  let size = initial;
  const listeners = new Set<() => void>();

  function set(next: number) {
    if (size === next) return;
    size = next;
    for (const listener of listeners) listener();
  }

  return {
    getSnapshot: () => size,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    configure(next: number) {
      if (next === configured) return;
      configured = next;
      set(next);
    },
    adjust(delta: number) { set(clampFontSize(size + delta)); },
    reset() { set(configured); },
  };
}

// Docked and detached views share the same transient zoom without changing the saved default.
const fontSizes = new WeakMap<object, ReturnType<typeof createFontSizeStore>>();

export function useEditorFontSize(workspace: object, defaultSize?: number) {
  const configured = clampFontSize(Math.round(defaultSize ?? DEFAULT_FONT_SIZE));
  const store = useMemo(() => {
    const existing = fontSizes.get(workspace);
    if (existing) return existing;
    const next = createFontSizeStore(configured);
    fontSizes.set(workspace, next);
    return next;
  }, [configured, workspace]);
  useEffect(() => store.configure(configured), [configured, store]);
  const size = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return { configured, size, adjust: store.adjust, reset: store.reset };
}
