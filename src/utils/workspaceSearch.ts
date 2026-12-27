import type { WorkspaceNode } from "../types";

export interface WorkspaceFileRef {
  path: string;
  name: string;
  rootName: string;
  relativeDir: string;
}

export interface WorkspaceSearchResult {
  id: string;
  path: string;
  fileName: string;
  relativeDir: string;
  lineNumber: number;
  column: number;
  from: number;
  to: number;
  query: string;
  caseSensitive: boolean;
  preview: string;
  ranges: Array<[number, number]>;
}

export interface WorkspaceSearchDoc {
  file: WorkspaceFileRef;
  content: string;
}

function collectFiles(
  nodes: WorkspaceNode[],
  rootName: string,
  relativeDir: string,
  output: WorkspaceFileRef[]
) {
  for (const node of nodes) {
    if (node.is_dir) {
      collectFiles(
        node.children || [],
        rootName,
        relativeDir ? `${relativeDir}/${node.name}` : node.name,
        output
      );
    } else if (/\.(?:md|markdown)$/i.test(node.name || node.path)) {
      output.push({
        path: node.path,
        name: node.name,
        rootName,
        relativeDir: relativeDir ? `${rootName}/${relativeDir}` : rootName,
      });
    }
  }
}

/** Flatten the workspace trees into Markdown files with a compact location label. */
export function collectWorkspaceMarkdownFiles(trees: WorkspaceNode[]): WorkspaceFileRef[] {
  const files: WorkspaceFileRef[] = [];
  for (const root of trees) {
    collectFiles(root.children || [], root.name, "", files);
  }
  return files;
}

function buildPreview(
  lineText: string,
  matches: Array<[number, number]>,
  maxLength = 120
): { preview: string; ranges: Array<[number, number]> } {
  const content = lineText.trim();
  if (!content) return { preview: "", ranges: [] };
  const leading = lineText.length - lineText.trimStart().length;
  const relative = matches
    .map(([from, to]) => [Math.max(0, from - leading), Math.max(0, to - leading)] as [number, number])
    .filter(([from]) => from < content.length);
  if (content.length <= maxLength) {
    return { preview: content, ranges: relative };
  }
  const first = relative[0]?.[0] ?? 0;
  let start = Math.max(0, first - 28);
  let end = Math.min(content.length, start + maxLength);
  if (end === content.length) start = Math.max(0, end - maxLength);
  let preview = content.slice(start, end);
  let shift = 0;
  if (start > 0) {
    preview = `…${preview}`;
    shift = 1;
  }
  const ranges: Array<[number, number]> = [];
  for (const [from, to] of relative) {
    if (to <= start || from >= end) continue;
    ranges.push([
      Math.max(0, from - start) + shift,
      Math.min(end, to) - start + shift,
    ]);
  }
  if (end < content.length) preview = `${preview}…`;
  return { preview, ranges };
}

/**
 * Literal, case-aware workspace search. One result is emitted per matching
 * line, with every hit on that line highlighted in the preview snippet.
 */
export function searchWorkspaceDocuments(
  docs: WorkspaceSearchDoc[],
  query: string,
  caseSensitive: boolean,
  limit = 200
): { results: WorkspaceSearchResult[]; truncated: boolean } {
  if (!query) return { results: [], truncated: false };
  const pattern = new RegExp(
    query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    caseSensitive ? "g" : "gi"
  );
  const results: WorkspaceSearchResult[] = [];

  for (const doc of docs) {
    const content = doc.content || "";
    let lineStart = 0;
    let lineNumber = 1;
    while (lineStart <= content.length) {
      const newline = content.indexOf("\n", lineStart);
      const rawEnd = newline === -1 ? content.length : newline;
      const lineEnd =
        rawEnd > lineStart && content.charCodeAt(rawEnd - 1) === 13 ? rawEnd - 1 : rawEnd;
      const lineText = content.slice(lineStart, lineEnd);
      pattern.lastIndex = 0;
      const matches: Array<[number, number]> = [];
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(lineText)) !== null) {
        matches.push([match.index, match.index + match[0].length]);
        if (match[0].length === 0) pattern.lastIndex++;
      }
      if (matches.length > 0) {
        const snippet = buildPreview(lineText, matches);
        const [firstFrom, firstTo] = matches[0];
        results.push({
          id: `${doc.file.path}:${lineNumber}`,
          path: doc.file.path,
          fileName: doc.file.name,
          relativeDir: doc.file.relativeDir,
          lineNumber,
          column: firstFrom,
          from: lineStart + firstFrom,
          to: lineStart + firstTo,
          query,
          caseSensitive,
          preview: snippet.preview,
          ranges: snippet.ranges,
        });
        if (results.length >= limit) return { results, truncated: true };
      }
      if (newline === -1) break;
      lineStart = newline + 1;
      lineNumber++;
    }
  }
  return { results, truncated: false };
}
