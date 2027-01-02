export const DEFAULT_HIGHLIGHT_COLOR = "#FEF08A";

export interface HighlightSpan {
  from: number;
  to: number;
  openEnd: number;
  closeStart: number;
  color: string;
}

export const HIGHLIGHT_PRESETS = [
  { id: "yellow", color: "#FEF08A" },
  { id: "green", color: "#BBF7D0" },
  { id: "blue", color: "#BAE6FD" },
  { id: "pink", color: "#FBCFE8" },
  { id: "orange", color: "#FED7AA" },
  { id: "purple", color: "#DDD6FE" },
] as const;

const HEX_COLOR_RE = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const MARK_TAG_RE = /<mark(?:\s+style=(["'])(?:[^"']*?;)?\s*background(?:-color)?\s*:\s*([^;"']+)[^"']*\1)?\s*>([\s\S]*?)<\/mark>/gi;
const EQ_HIGHLIGHT_RE = /(?<![=\\])==(?=\S)([^=\n]*?\S|\S)==(?!=)/g;
const PROTECTED_SPAN_RE = /(`+[^`]*?`+|\$\$[^$\n]*?\$\$|\$(?!\s)(?:\\.|[^$\n\\])+?(?<!\s)\$)/g;

export function normalizeHighlightHex(raw?: string | null): string {
  const value = (raw || "").trim();
  const hex = HEX_COLOR_RE.exec(value);
  if (hex) {
    const body = hex[1];
    const full = body.length === 3 ? body.split("").map((ch) => ch + ch).join("") : body;
    return `#${full.toUpperCase()}`;
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i.exec(value);
  if (rgb) {
    const toHex = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0");
    return `#${toHex(rgb[1])}${toHex(rgb[2])}${toHex(rgb[3])}`.toUpperCase();
  }
  return DEFAULT_HIGHLIGHT_COLOR;
}

/**
 * Find highlight / color-mask spans (`==text==` or `<mark style="background-color:#HEX">text</mark>`)
 * inside a single line while skipping inline code and math spans.
 */
export function findHighlightSpans(lineText: string, lineFrom = 0): HighlightSpan[] {
  if (!lineText.includes("==") && !lineText.toLowerCase().includes("<mark")) return [];

  const protectedRanges: Array<[number, number]> = [];
  PROTECTED_SPAN_RE.lastIndex = 0;
  let pm: RegExpExecArray | null;
  while ((pm = PROTECTED_SPAN_RE.exec(lineText)) !== null) {
    protectedRanges.push([pm.index, pm.index + pm[0].length]);
  }
  const inProtected = (start: number, end: number) =>
    protectedRanges.some(([ps, pe]) => start < pe && end > ps);

  const spans: HighlightSpan[] = [];

  if (lineText.toLowerCase().includes("<mark")) {
    MARK_TAG_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = MARK_TAG_RE.exec(lineText)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (inProtected(start, end)) continue;
      const inner = m[3];
      const openLen = m[0].indexOf(">") + 1;
      const closeLen = "</mark>".length;
      if (!inner || openLen <= 0) continue;
      spans.push({
        from: lineFrom + start,
        to: lineFrom + end,
        openEnd: lineFrom + start + openLen,
        closeStart: lineFrom + end - closeLen,
        color: normalizeHighlightHex(m[2]),
      });
    }
  }

  if (lineText.includes("==")) {
    EQ_HIGHLIGHT_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = EQ_HIGHLIGHT_RE.exec(lineText)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (inProtected(start, end)) continue;
      if (spans.some((s) => lineFrom + start < s.to && lineFrom + end > s.from)) continue;
      spans.push({
        from: lineFrom + start,
        to: lineFrom + end,
        openEnd: lineFrom + start + 2,
        closeStart: lineFrom + end - 2,
        color: DEFAULT_HIGHLIGHT_COLOR,
      });
    }
  }

  return spans.sort((a, b) => a.from - b.from);
}

export function computeClearHighlightChanges(
  doc: {
    lines: number;
    line(n: number): { number: number; from: number; text: string };
    lineAt(pos: number): { number: number };
    sliceString(from: number, to: number): string;
  },
  selFrom: number,
  selTo: number,
): Array<{ from: number; to: number; insert: string }> {
  const startLine = doc.lineAt(selFrom).number;
  const endLine = doc.lineAt(selTo).number;
  const empty = selFrom === selTo;
  const changes: Array<{ from: number; to: number; insert: string }> = [];

  for (let ln = startLine; ln <= endLine; ln++) {
    const line = doc.line(ln);
    if (!line.text.includes("==") && !line.text.toLowerCase().includes("<mark")) continue;
    for (const s of findHighlightSpans(line.text, line.from)) {
      const hit = empty
        ? selFrom >= s.from && selFrom <= s.to
        : s.to > selFrom && s.from < selTo;
      if (!hit) continue;

      const openTag = doc.sliceString(s.from, s.openEnd);
      const closeTag = doc.sliceString(s.closeStart, s.to);

      if (empty || (selFrom <= s.openEnd && selTo >= s.closeStart)) {
        if (s.from < s.openEnd) changes.push({ from: s.from, to: s.openEnd, insert: "" });
        if (s.closeStart < s.to) changes.push({ from: s.closeStart, to: s.to, insert: "" });
        continue;
      }

      if (selFrom > s.openEnd && selTo < s.closeStart) {
        changes.push({ from: selFrom, to: selFrom, insert: closeTag });
        changes.push({ from: selTo, to: selTo, insert: openTag });
        continue;
      }

      if (selFrom <= s.openEnd && selTo < s.closeStart) {
        changes.push({ from: s.from, to: s.openEnd, insert: "" });
        changes.push({ from: selTo, to: selTo, insert: openTag });
        continue;
      }

      if (selFrom > s.openEnd && selTo >= s.closeStart) {
        changes.push({ from: selFrom, to: selFrom, insert: closeTag });
        changes.push({ from: s.closeStart, to: s.to, insert: "" });
      }
    }
  }

  return changes;
}

export function adaptHighlightForDarkPaper(hex: string): string {
  const norm = normalizeHighlightHex(hex);
  const r = parseInt(norm.slice(1, 3), 16);
  const g = parseInt(norm.slice(3, 5), 16);
  const b = parseInt(norm.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, 0.34)`;
}
