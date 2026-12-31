import type { PluginReferenceSyntax } from "../../plugins/pluginManager";

export function citationLabel(key: string) {
  const number = /[0-9]+$/.exec(key);
  return number ? "[" + number[0] + "]" : null;
}

// Replace only the marker, keeping the original Markdown body editable.
export function bibliographyEntry(line: string, syntax?: PluginReferenceSyntax | null) {
  if (/^(?: {4}|\t)/.test(line)) return null;
  const entry = syntax?.bibliographyDefinition?.(line);
  const fallback = entry ? null : /^ {0,3}\[\^([0-9]+)\]\\?:[ \t]*(\S.*)$/.exec(line);
  const number = entry?.number ?? fallback?.[1];
  const content = entry?.content ?? fallback?.[2].trimEnd();
  if (!number || !content) return null;
  const start = line.search(/\S/);
  const contentStart = line.lastIndexOf(content);
  if (contentStart <= start) return null;
  return { start, contentStart, content, label: "[" + number + "]" };
}
