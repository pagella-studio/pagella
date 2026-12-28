export function isTextInputHistoryShortcut(event: KeyboardEvent): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return false;
  const key = event.key.toLowerCase();
  if (key !== "z" && key !== "y") return false;
  const target = event.composedPath()[0] as HTMLElement | undefined;
  return Boolean(target?.isContentEditable || target?.closest?.("input, textarea"));
}
