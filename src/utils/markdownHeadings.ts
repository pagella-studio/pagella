import { stripHtmlCommentsPreserveLayout } from "./markdownComments";

export interface MarkdownHeading {
  id: string;
  level: number;
  text: string;
  lineNumber: number;
}

export function extractMarkdownHeadings(rawMd: string): MarkdownHeading[] {
  if (!rawMd) return [];
  rawMd = stripHtmlCommentsPreserveLayout(rawMd);
  const lines = rawMd.split(/\r?\n/);
  const result: MarkdownHeading[] = [];
  let i = 0;

  if (lines[0]?.trim() === "---") {
    let fmEnd = -1;
    for (let j = 1; j < lines.length; j++) {
      if (lines[j].trim() === "---") {
        fmEnd = j;
        break;
      }
    }
    if (fmEnd > 0) i = fmEnd + 1;
  }

  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trimStart();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (
        marker[0] === fenceChar &&
        marker.length >= fenceLen &&
        trimmed.slice(marker.length).trim() === ""
      ) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;

    const m = raw.match(/^\s{0,3}(#{1,6})[ \t]+(.+?)\s*#*\s*$/);
    if (m) {
      const level = m[1].length;
      const cleaned = m[2]
        .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/(\*\*|__|\*|_)(.*?)\1/g, "$2")
        .replace(/~~(.*?)~~/g, "$1")
        .replace(/<[^>]+>/g, "")
        .trim();
      if (cleaned) {
        result.push({
          id: `mpe-h-${result.length}`,
          level,
          text: cleaned,
          lineNumber: i + 1,
        });
      }
    }
  }
  return result;
}

export function getCurrentHeading(headings: readonly MarkdownHeading[], sourceLine: number | null) {
  if (sourceLine === null) return undefined;
  let current: MarkdownHeading | undefined;
  for (const heading of headings) {
    if (heading.lineNumber > sourceLine + 1) break;
    current = heading;
  }
  return current;
}
