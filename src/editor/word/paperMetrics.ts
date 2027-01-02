import type { Text } from "@codemirror/state";
import { stripHtmlCommentsPreserveLayout } from "../../utils/markdownComments.ts";
import { stripHeadingNumberPrefix } from "./headingLabel.ts";
import type { MdToWordRules } from "../../types";

// Word rounds section dimensions to twips, and font sizes to half points.
// Use the same scale for text, margins, paper and physical image dimensions.
export const pxPerPoint = 1.25;
export const points = (pt: number) => pt * pxPerPoint;
export const fontPixels = (pt: number) => points(Math.round(pt * 2) / 2);
const cm = (value: number) => points(Math.round(value * 1440 / 2.54) / 20);

// Word's "multiple" spacing scales the font's single-line box. Calibrated
// against text exported with the built-in SimSun / Times New Roman preset.
export const wordLine = (multiple: number) => 1.29 * Math.round(multiple * 240) / 240;
export const latinLine = (multiple: number) => 1.15 * Math.round(multiple * 240) / 240;
export function proseMetrics(text: string) {
  // A line with CJK glyphs takes the taller of the two font boxes in Word.
  // Limit extra marks to paragraphs containing real Latin words.
  if (!/[A-Za-z]{2,}/.test(text)) return null;
  const runs = [...text.matchAll(/[\u2e80-\u9fff\uf900-\ufaff\uff01-\uff60]+/gu)];
  return runs.map(match => ({ from: match.index, to: match.index + match[0].length }));
}
export const textHeight = (pt: number, multiple: number) => fontPixels(pt) * wordLine(multiple);

export interface LineReadableDoc {
  readonly lines: number;
  line(n: number): { readonly text: string };
}

export function lastNonBlankLineNumber(doc: LineReadableDoc): number {
  for (let n = doc.lines; n >= 1; n--) {
    if (doc.line(n).text.trim() !== "") return n;
  }
  return 0;
}

/**
 * Whether a blank line should inherit `pg-hard-break` (no first-line indent)
 * so the caret sits at the same column before and after the user starts typing.
 * Matches Pandoc's `+hard_line_breaks` export: a single newline after a plain
 * paragraph line is a continuation line, whereas a blank line starts a new paragraph.
 */
export function isBlankContinuationLine(
  doc: LineReadableDoc,
  lineNumber: number,
  isPlain: (text: string) => boolean,
): boolean {
  if (lineNumber <= 1 || lineNumber > doc.lines) return false;
  if (doc.line(lineNumber).text.trim() !== "") return false;
  return isPlain(doc.line(lineNumber - 1).text);
}

/**
 * Only the first blank line between two non-blank lines acts as a collapsed
 * Markdown paragraph separator. Consecutive extra blank lines (2nd+) and
 * trailing blank lines at EOF keep normal body line height so Enter works
 * naturally like Word.
 */
export function isParagraphSeparatorBlankLine(
  doc: LineReadableDoc,
  lineNumber: number,
  lastNonBlank = lastNonBlankLineNumber(doc),
): boolean {
  if (lineNumber <= 1 || lineNumber >= lastNonBlank) return false;
  if (doc.line(lineNumber).text.trim() !== "") return false;
  return doc.line(lineNumber - 1).text.trim() !== "";
}

/**
 * Keep paragraph separators collapsed around the caret so Word-style `Enter`
 * (which inserts `\n\n` to start a new paragraph with first-line indent) drops
 * visually by a single line without expanding surrounding blank separators.
 */
export function shouldCollapseSeparatorBlankLine(
  doc: LineReadableDoc,
  lineNumber: number,
  lastNonBlank: number,
  activeEmptyLine: number | null,
): boolean {
  if (isParagraphSeparatorBlankLine(doc, lineNumber, lastNonBlank)) return true;
  if (lineNumber <= 1 || lineNumber > doc.lines) return false;
  if (doc.line(lineNumber).text.trim() !== "") return false;
  // First blank line after the last non-blank line acts as the paragraph
  // separator whenever another line follows it (`A\n\n`, `A\n\n\n`).
  if (
    lastNonBlank >= 1 &&
    lineNumber === lastNonBlank + 1 &&
    lineNumber < doc.lines &&
    activeEmptyLine !== lineNumber
  ) {
    return true;
  }
  if (activeEmptyLine !== null) {
    // `A\n|\n\nB` (caret on blank line above existing separator)
    if (
      lineNumber === activeEmptyLine + 1 &&
      lineNumber < lastNonBlank &&
      ((lineNumber > 2 && doc.line(lineNumber - 2).text.trim() !== "") ||
        doc.line(lineNumber + 1).text.trim() !== "")
    ) {
      return true;
    }
    // `A\n\n|` (caret on brand-new paragraph line immediately after `\n\n`)
    if (
      lineNumber === activeEmptyLine - 1 &&
      doc.line(lineNumber - 1).text.trim() !== ""
    ) {
      return true;
    }
  }
  return false;
}

export function paperMetrics(page: MdToWordRules["page"]) {
  const dimsCm =
    page.size === "Letter"
      ? [21.59, 27.94]
      : page.size === "B5"
      ? [17.6, 25.0]
      : [21.0, 29.7];
  const rawW = page.orientation === "landscape" ? Math.max(...dimsCm) : Math.min(...dimsCm);
  const rawH = page.orientation === "landscape" ? Math.min(...dimsCm) : Math.max(...dimsCm);

  const pageWidthPx = cm(rawW);
  const pageHeightPx = cm(rawH);
  const padTop = Math.max(0, cm(page.margin_top_cm));
  const padBottom = Math.max(0, cm(page.margin_bottom_cm));
  const padLeft = Math.max(0, cm(page.margin_left_cm));
  const padRight = Math.max(0, cm(page.margin_right_cm));
  return { pageWidthPx, pageHeightPx, padTop, padBottom, padLeft, padRight };
}

export function resolveSpacingPx(pt: number | undefined, unit: "pt" | "lines" | undefined,
  lines: number | undefined, size: number) {
  return unit === "pt"
    ? points(Math.max(0, Math.round((pt ?? 0) * 20) / 20))
    : fontPixels(size) * 0.65 * Math.max(0, Math.round((lines ?? 0) * 100) / 100);
}

export function imageWidth(spec: string, zoom: number, textWidth?: number) {
  const parts = /^(\d+(?:\.\d+)?)(%|px|pt|cm|in)$/.exec(spec);
  if (!parts) return "";
  // Pandoc resolves a percentage against the full text area before Word
  // constrains each subfigure to the inside of its table cell.
  if (parts[2] === "%") return textWidth === undefined ? spec : textWidth * Number(parts[1]) / 100 + "px";
  const units = { px: 0.75, cm: 72 / 2.54, in: 72, pt: 1 };
  return points(Number(parts[1]) * units[parts[2] as keyof typeof units]) * zoom + "px";
}

/**
 * CSS form of the image width used by the live editor. Sizes are authored at
 * 100% and multiplied by `--pg-zoom` in the browser, so zooming never needs to
 * recreate or re-measure the figure widget.
 */
export function imageWidthCss(spec: string, textWidth?: number) {
  const parts = /^(\d+(?:\.\d+)?)(%|px|pt|cm|in)$/.exec(spec);
  if (!parts) return "";
  if (parts[2] === "%") {
    if (textWidth === undefined) return spec;
    return `calc(${textWidth * Number(parts[1]) / 100}px * var(--pg-zoom, 1))`;
  }
  const units = { px: 0.75, cm: 72 / 2.54, in: 72, pt: 1 };
  return `calc(${points(Number(parts[1]) * units[parts[2] as keyof typeof units])}px * var(--pg-zoom, 1))`;
}

// Keep source positions in CodeMirror coordinates, including for CRLF files.
const metadataEnd = new WeakMap<Text, number>();
export function frontmatterLines(doc: Text) {
  if (doc.line(1).text !== "---") return 0;
  const cached = metadataEnd.get(doc);
  if (cached !== undefined) return cached;
  let end = 0;
  for (let i = 3; i <= doc.lines; i++) {
    if (doc.line(i).text === "---") { end = i; break; }
  }
  metadataEnd.set(doc, end);
  return end;
}

// Mirror the common scalar fields used by the Word header and footer.
// Full YAML parsing (including lists and block scalars) belongs to the exporter.
export function paperFields(doc: Text) {
  const meta: Record<string, string> = {};
  const end = frontmatterLines(doc);
  for (let i = 2; i < end; i++) {
    const match = /^(title|author|date):\s*(?:"([^"]*)"|'([^']*)'|([^#]*?))(?:\s+#.*)?\s*$/.exec(doc.line(i).text);
    if (match) meta[match[1]] = (match[2] ?? match[3] ?? match[4]).trim();
  }
  if (!meta.title) {
    const body = stripHtmlCommentsPreserveLayout(doc.sliceString(end ? doc.line(end).to : 0));
    const heading = /^#[ \t]+(.+)$/m.exec(body);
    const title = heading && stripHeadingNumberPrefix(heading[1]);
    if (title && title !== "标题1" && title !== "标题2") meta.title = title;
  }
  return meta;
}

export function substituteFields(text: string, name: string, meta: Record<string, string>) {
  const fields: Record<string, string> = {
    title: meta.title || name, filename: name, author: meta.author || "",
    date: meta.date || new Date().toLocaleDateString("sv-SE"),
  };
  return text.replace(/\{(title|filename|author|date)\}/g, (_, key) => fields[key]).trim();
}

export function displayEquation(expr: string) {
  const tag = /\\tag\*?\{([^{}]+)\}/g;
  const number = tag.exec(expr)?.[1].trim().replace(/^[（(]+|[）)]+$/g, "").trim() ?? "";
  return { number, body: expr.replace(tag, "").replace(/\\label\{[^{}]+\}/g, "").trim() };
}

// Match the Word exporter's right-hand number column (in twips). Keep
// symmetric gutters for short centered equations and reclaim the left one
// before reducing a wide matrix or fraction to the nearest half point.
export function fitEquation(width: number, natural: number, tag: string, centered: boolean,
  bodyPt: number, mathPt: number, zoom: number) {
  const right = tag ? Math.min(width / 3, points(Math.floor((tag.length + 2) * bodyPt * 11 + 120) / 20) * zoom) : 0;
  const left = centered && natural * 1.04 <= width - 2 * right ? right : 0;
  const available = Math.max(1, width - left - right);
  const size = natural > available ? Math.max(1, Math.floor(mathPt * available / natural * 2) / 2) : mathPt;
  return { left, right, size: fontPixels(size) * zoom };
}
