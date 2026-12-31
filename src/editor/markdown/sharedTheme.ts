import { EditorView } from "@codemirror/view";

// Each call to EditorView.theme allocates a new scope and stylesheet. Share
// identical generated CSS across documents without sharing editor state.
const themes = new Map<string, ReturnType<typeof EditorView.theme>>();

export function sharedTheme(spec: Parameters<typeof EditorView.theme>[0]) {
  const key = JSON.stringify(spec);
  const existing = themes.get(key);
  if (existing) return existing;
  const theme = EditorView.theme(spec);
  if (themes.size >= 8) themes.delete(themes.keys().next().value!);
  themes.set(key, theme);
  return theme;
}
