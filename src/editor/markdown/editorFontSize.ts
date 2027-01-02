import { useEffect, useMemo, useSyncExternalStore } from "react";

const DEFAULT_FONT_SIZE = 14;
export const MIN_EDITOR_FONT_SIZE = 11;
export const MAX_EDITOR_ZOOM_SIZE = 42;
const clampFontSize = (size: number) => Math.max(MIN_EDITOR_FONT_SIZE, Math.min(24, size));
const clampZoomSize = (size: number) => Math.max(MIN_EDITOR_FONT_SIZE, Math.min(MAX_EDITOR_ZOOM_SIZE, size));

export function createEditorFontSizeStore(initial: number) {
  let configured = initial;
  let size = initial;
  let wheelGesture = false;
  const listeners = new Set<() => void>();

  function set(next: number) {
    if (size === next) return;
    size = next;
    for (const listener of listeners) listener();
  }

  return {
    getSnapshot: () => size,
    isWheelGesture: () => wheelGesture,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    configure(next: number) {
      if (next === configured) return;
      configured = next;
      set(next);
    },
    set(next: number) { set(clampZoomSize(Math.round(next * 1000) / 1000)); },
    adjust(delta: number) { set(clampZoomSize(Math.round((size + delta) * 1000) / 1000)); },
    adjustWheel(delta: number) {
      wheelGesture = true;
      try { set(clampZoomSize(Math.round((size + delta) * 1000) / 1000)); }
      finally { wheelGesture = false; }
    },
    reset() { set(configured); },
  };
}

// Docked and detached views share the same transient zoom without changing the saved default.
const fontSizes = new WeakMap<object, ReturnType<typeof createEditorFontSizeStore>>();

export type EditorFontSizeStore = ReturnType<typeof createEditorFontSizeStore>;

/**
 * Non-reactive access to the shared zoom store. The editor pane uses this so a
 * wheel zoom only updates the paper's CSS scale instead of re-rendering the
 * whole toolbar and editor subtree on every notch.
 */
export function useEditorFontSizeStore(workspace: object, defaultSize?: number) {
  const configured = clampFontSize(Math.round(defaultSize ?? DEFAULT_FONT_SIZE));
  const store = useMemo(() => {
    const existing = fontSizes.get(workspace);
    if (existing) return existing;
    const next = createEditorFontSizeStore(configured);
    fontSizes.set(workspace, next);
    return next;
  }, [configured, workspace]);
  useEffect(() => store.configure(configured), [configured, store]);
  return { configured, store };
}

export function useEditorFontSizeSnapshot(store: EditorFontSizeStore) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

export function useEditorFontSize(workspace: object, defaultSize?: number) {
  const { configured, store } = useEditorFontSizeStore(workspace, defaultSize);
  const size = useEditorFontSizeSnapshot(store);
  return { configured, size, adjust: store.adjust, reset: store.reset };
}
