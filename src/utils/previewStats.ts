import type { PreviewContentStats, PreviewRenderStats } from "../types";

export interface ContentStatBlock {
  kind: string;
  text?: string;
  items?: string[];
  headers?: string[];
  rows?: string[][];
  expr?: string;
  caption?: string;
  alt?: string;
  images?: Array<{ caption?: string; alt?: string }>;
  total?: {text: string};
}

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/g;
const LATIN_WORD_RE =
  /[A-Za-z0-9\u00c0-\u024f]+(?:['’-][A-Za-z0-9\u00c0-\u024f]+)*(?:\.\d+)*/g;
// Mirrors WordLivePreview's inline tokenizer: code spans win over math tokens,
// and a double-dollar token inside a paragraph is rendered literally, not as math.
const INLINE_MATH_TOKEN_RE =
  /\$\$[\s\S]+?\$\$|\$(?!\s)(?:\\.|[^$\n\\])+?(?<!\s)\$/g;

const INLINE_CODE_RE = /(`+)([^`]+?)\1/g;
const PANDOC_ATTR_RE = /\{(?:[#.][^\s}]+|[A-Za-z][\w-]*=[^}\s]+)(?:\s+(?:[#.][^\s}]+|[A-Za-z][\w-]*=[^}\s]+))*\}/g;

/**
 * Count visible prose using the common Word convention for mixed CJK/Latin text:
 * each CJK character is one count, and each Latin/number token is one count.
 * Markdown delimiters, link/image URLs, Pandoc attributes, footnote markers,
 * HTML tags, bare URLs, and inline LaTeX formulas are ignored.
 */
export function countInlineWords(text: string): number {
  if (!text) return 0;
  let visible = text
    .replace(/!\[\[[^\]]*\]\]/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)(?:\{[^}]*\})?/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/\[\^[^\]]+\]/g, " ")
    .replace(/<((?:https?|mailto|ftp):[^>]+)>/gi, " ")
    .replace(/\bhttps?:\/\/[^\s<>()]+/gi, " ")
    .replace(/<\/?[A-Za-z][^>]*>/g, " ")
    .replace(INLINE_CODE_RE, " $2 ")
    .replace(INLINE_MATH_TOKEN_RE, (match) => (match.startsWith("$$") ? " " : " "))
    .replace(PANDOC_ATTR_RE, " ")
    .replace(/[*~]/g, "")
    .replace(/\\([\\`*{}[\]()#+\-.!_>])/g, "$1")
    .replace(/&(?:nbsp|amp|lt|gt|quot|#\d+|#x[\da-f]+);/gi, " ");
  const cjkCount = visible.match(CJK_CHAR_RE)?.length ?? 0;
  visible = visible.replace(CJK_CHAR_RE, " ");
  const latinCount = visible.match(LATIN_WORD_RE)?.length ?? 0;
  return cjkCount + latinCount;
}

/** Count inline math spans visible in a prose block (code spans and literal $$ tokens excluded). */
export function countInlineFormulas(text: string): number {
  if (!text) return 0;
  const visible = text.replace(/`[^`]+`/g, " ");
  let count = 0;
  for (const match of visible.matchAll(INLINE_MATH_TOKEN_RE)) {
    if (!match[0].startsWith("$$")) count += 1;
  }
  return count;
}

/** Count from the preview parser's source blocks so split pages never double-count. */
export function countPreviewBlocks(blocks: ContentStatBlock[]): Omit<PreviewRenderStats, "pages"> {
  let words = 0;
  let images = 0;
  let tables = 0;
  let formulas = 0;

  for (const block of blocks) {
    switch (block.kind) {
      case "image":
        images += 1;
        if (block.caption) words += countInlineWords(block.caption);
        break;
      case "figure_group":
        images += block.images?.length ?? 0;
        words += countInlineWords(block.total?.text || "");
        for (const image of block.images || []) {
          if (image && typeof image === "object" && image.caption) {
            words += countInlineWords(image.caption);
          }
        }
        break;
      case "table":
        tables += 1;
        words += countInlineWords((block.headers || []).join(" "));
        for (const row of block.rows || []) {
          words += countInlineWords(row.join(" "));
        }
        break;
      case "ul":
      case "ol":
        for (const item of block.items || []) {
          words += countInlineWords(item);
        }
        break;
      case "math_block":
        if ((block.expr || "").trim()) formulas += 1;
        break;
      case "heading":
      case "table_caption":
      case "p":
      case "quote":
        words += countInlineWords(block.text || "");
        break;
      default:
        break;
    }
  }

  return { words, images, tables, formulas };
}

const EMPTY_STATS: PreviewContentStats = Object.freeze({
  pages: 0,
  words: 0,
  images: 0,
  tables: 0,
  formulas: 0,
  hasDocument: false,
});

let currentPreviewStats: PreviewContentStats = EMPTY_STATS;
const previewStatsListeners = new Set<(stats: PreviewContentStats) => void>();

export function publishPreviewStats(next: PreviewContentStats): void {
  const prev = currentPreviewStats;
  if (
    prev.pages === next.pages &&
    prev.words === next.words &&
    prev.images === next.images &&
    prev.tables === next.tables &&
    prev.formulas === next.formulas &&
    prev.hasDocument === next.hasDocument
  ) {
    return;
  }
  currentPreviewStats = { ...next };
  for (const listener of Array.from(previewStatsListeners)) {
    try {
      listener(currentPreviewStats);
    } catch (err) {
      console.error("[Preview Stats] listener error:", err);
    }
  }
}

export function getPreviewStats(): PreviewContentStats {
  return currentPreviewStats;
}

export function subscribePreviewStats(
  listener: (stats: PreviewContentStats) => void
): () => void {
  previewStatsListeners.add(listener);
  return () => {
    previewStatsListeners.delete(listener);
  };
}
