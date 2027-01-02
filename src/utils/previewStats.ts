import { t } from "../i18n/index.ts";
import type {
  ContentStatItem,
  PreviewContentStats,
  PreviewRenderStats,
  PreviewStatItems,
} from "../types";

export interface ContentStatBlock {
  kind: string;
  text?: string;
  items?: string[];
  headers?: string[];
  rows?: string[][];
  expr?: string;
  caption?: string;
  alt?: string;
  rawPath?: string;
  lineStart?: number;
  lineEnd?: number;
  headerLine?: number;
  images?: Array<{
    caption?: string;
    alt?: string;
    rawPath?: string;
    lineStart?: number;
    lineEnd?: number;
  }>;
  total?: { text: string; line?: number };
}

export interface CollectPreviewStatsOptions {
  pages?: number;
  pageItems?: ContentStatItem[];
  errorItems?: ContentStatItem[];
  hasDocument?: boolean;
}

export type PreviewStatsPublishInput = Omit<PreviewContentStats, "errors" | "items"> & {
  errors?: number;
  items?: Partial<PreviewStatItems>;
};

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/g;
const LATIN_WORD_RE =
  /[A-Za-z0-9\u00c0-\u024f]+(?:['’-][A-Za-z0-9\u00c0-\u024f]+)*(?:\.\d+)*/g;
// Code spans win over math tokens,
// and a double-dollar token inside a paragraph is rendered literally, not as math.
const INLINE_MATH_TOKEN_RE =
  /\$\$[\s\S]+?\$\$|\$(?!\s)(?:\\.|[^$\n\\])+?(?<!\s)\$/g;

const INLINE_CODE_RE = /(`+)([^`]+?)\1/g;
const PANDOC_ATTR_RE =
  /\{(?:[#.][^\s}]+|[A-Za-z][\w-]*=[^}\s]+)(?:\s+(?:[#.][^\s}]+|[A-Za-z][\w-]*=[^}\s]+))*\}/g;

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

function toOneBasedLine(lineIndex: number | undefined): number {
  if (typeof lineIndex !== "number" || !Number.isFinite(lineIndex)) return 1;
  return Math.max(1, Math.floor(lineIndex) + 1);
}

function compactFormulaPreview(expr: string): { tag: string; body: string } {
  const tagMatch = expr.match(/\\tag\*?\{([^{}]+)\}/);
  const tag = tagMatch?.[1].trim().replace(/^[（(]+|[）)]+$/g, "").trim() ?? "";
  const body = expr
    .replace(/\\tag\*?\{[^{}]+\}/g, "")
    .replace(/\\label\{[^{}]+\}/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return { tag, body: body.length > 64 ? `${body.slice(0, 63)}…` : body };
}

/** Collect counts and navigable item metadata from document blocks. */
export function collectPreviewStats(
  blocks: ContentStatBlock[],
  options: CollectPreviewStatsOptions = {},
): PreviewContentStats {
  let words = 0;
  let images = 0;
  let tables = 0;
  let formulas = 0;

  const imageItems: ContentStatItem[] = [];
  const tableItems: ContentStatItem[] = [];
  const formulaItems: ContentStatItem[] = [];
  let pendingTableCaption: { text: string; line: number } | null = null;

  for (const block of blocks) {
    switch (block.kind) {
      case "table_caption": {
        const captionText = (block.text || "").trim();
        words += countInlineWords(captionText);
        pendingTableCaption = captionText
          ? { text: captionText, line: toOneBasedLine(block.lineStart) }
          : null;
        break;
      }
      case "image": {
        pendingTableCaption = null;
        images += 1;
        if (block.caption) words += countInlineWords(block.caption);
        const line = toOneBasedLine(block.lineStart);
        const caption = (block.caption || "").trim();
        const alt = (block.alt || "").trim();
        const rawPath = (block.rawPath || "").trim();
        const label = caption || alt || rawPath || t("stats.untitledImage");
        const detail =
          caption && rawPath && rawPath !== caption
            ? rawPath
            : !caption && alt && rawPath && rawPath !== alt
              ? rawPath
              : undefined;
        imageItems.push({
          id: `image:${imageItems.length}:${line}`,
          label,
          ...(detail ? { detail } : {}),
          line,
        });
        break;
      }
      case "figure_group": {
        pendingTableCaption = null;
        const totalText = (block.total?.text || "").trim();
        words += countInlineWords(totalText);
        for (const image of block.images || []) {
          if (!image || typeof image !== "object") continue;
          images += 1;
          if (image.caption) words += countInlineWords(image.caption);
          const line = toOneBasedLine(image.lineStart ?? block.lineStart);
          const caption = (image.caption || "").trim();
          const alt = (image.alt || "").trim();
          const rawPath = (image.rawPath || "").trim();
          const label = caption || alt || totalText || rawPath || t("stats.untitledImage");
          const detail =
            totalText && label !== totalText
              ? totalText
              : rawPath && rawPath !== label
                ? rawPath
                : undefined;
          imageItems.push({
            id: `image:${imageItems.length}:${line}`,
            label,
            ...(detail ? { detail } : {}),
            line,
          });
        }
        break;
      }
      case "table": {
        tables += 1;
        words += countInlineWords((block.headers || []).join(" "));
        for (const row of block.rows || []) {
          words += countInlineWords(row.join(" "));
        }
        const tableLine = toOneBasedLine(block.headerLine ?? block.lineStart);
        const headerSummary = (block.headers || [])
          .map((h) => h.trim())
          .filter(Boolean)
          .slice(0, 4)
          .join(" / ");
        const label =
          pendingTableCaption?.text ||
          headerSummary ||
          `${t("stats.untitledTable")} ${tables}`;
        const detail =
          pendingTableCaption?.text && headerSummary ? headerSummary : undefined;
        tableItems.push({
          id: `table:${tableItems.length}:${tableLine}`,
          label,
          ...(detail ? { detail } : {}),
          line: tableLine,
        });
        pendingTableCaption = null;
        break;
      }
      case "ul":
      case "ol": {
        pendingTableCaption = null;
        for (const item of block.items || []) {
          words += countInlineWords(item);
        }
        break;
      }
      case "math_block": {
        pendingTableCaption = null;
        const expr = (block.expr || "").trim();
        if (expr) {
          formulas += 1;
          const line = toOneBasedLine(block.lineStart);
          const { tag, body } = compactFormulaPreview(expr);
          const label = tag
            ? `(${tag})`
            : body || `${t("stats.untitledFormula")} ${formulas}`;
          const detail = tag && body ? body : undefined;
          formulaItems.push({
            id: `formula:${formulaItems.length}:${line}`,
            label,
            ...(detail ? { detail } : {}),
            line,
          });
        }
        break;
      }
      case "heading":
      case "p":
      case "quote": {
        pendingTableCaption = null;
        words += countInlineWords(block.text || "");
        break;
      }
      default: {
        pendingTableCaption = null;
        break;
      }
    }
  }

  const pageItems: ContentStatItem[] = options.pageItems
    ? [...options.pageItems]
    : options.pages && options.pages > 0
      ? [
          {
            id: "page:1",
            label: t("stats.pageItem", { page: 1 }),
            line: 1,
            from: 0,
          },
        ]
      : [];
  const pages =
    typeof options.pages === "number"
      ? Math.max(0, Math.round(options.pages))
      : pageItems.length;
  const errorItems = options.errorItems ? [...options.errorItems] : [];

  return {
    pages,
    words,
    images,
    tables,
    formulas,
    errors: errorItems.length,
    hasDocument: options.hasDocument ?? true,
    items: {
      pages: pageItems,
      images: imageItems,
      tables: tableItems,
      formulas: formulaItems,
      errors: errorItems,
    },
  };
}

/** Count from the document's source blocks so split pages never double-count. */
export function countPreviewBlocks(
  blocks: ContentStatBlock[],
): Omit<PreviewRenderStats, "pages" | "errors"> {
  const collected = collectPreviewStats(blocks);
  return {
    words: collected.words,
    images: collected.images,
    tables: collected.tables,
    formulas: collected.formulas,
  };
}

function emptyStatItems(): PreviewStatItems {
  return {
    pages: [],
    images: [],
    tables: [],
    formulas: [],
    errors: [],
  };
}

const EMPTY_STATS: PreviewContentStats = Object.freeze({
  pages: 0,
  words: 0,
  images: 0,
  tables: 0,
  formulas: 0,
  errors: 0,
  hasDocument: false,
  items: Object.freeze(emptyStatItems()),
});

let currentPreviewStats: PreviewContentStats = EMPTY_STATS;
const previewStatsListeners = new Set<(stats: PreviewContentStats) => void>();

function itemArraysEqual(
  a: readonly ContentStatItem[],
  b: readonly ContentStatItem[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id ||
      x.label !== y.label ||
      x.detail !== y.detail ||
      x.line !== y.line ||
      x.from !== y.from ||
      x.to !== y.to ||
      x.kind !== y.kind
    ) {
      return false;
    }
  }
  return true;
}

function statsEqual(a: PreviewContentStats, b: PreviewContentStats): boolean {
  return (
    a.pages === b.pages &&
    a.words === b.words &&
    a.images === b.images &&
    a.tables === b.tables &&
    a.formulas === b.formulas &&
    a.errors === b.errors &&
    a.hasDocument === b.hasDocument &&
    itemArraysEqual(a.items.pages, b.items.pages) &&
    itemArraysEqual(a.items.images, b.items.images) &&
    itemArraysEqual(a.items.tables, b.items.tables) &&
    itemArraysEqual(a.items.formulas, b.items.formulas) &&
    itemArraysEqual(a.items.errors, b.items.errors)
  );
}

function notifyListeners(): void {
  for (const listener of Array.from(previewStatsListeners)) {
    try {
      listener(currentPreviewStats);
    } catch (err) {
      console.error("[Preview Stats] listener error:", err);
    }
  }
}

export function publishPreviewStats(next: PreviewStatsPublishInput): void {
  let resolved: PreviewContentStats;
  if (!next.hasDocument) {
    resolved = EMPTY_STATS;
  } else {
    const prevItems = currentPreviewStats.items;
    const errorItems =
      next.items && "errors" in next.items && Array.isArray(next.items.errors)
        ? [...next.items.errors]
        : [...prevItems.errors];
    const errors =
      typeof next.errors === "number"
        ? Math.max(0, Math.round(next.errors))
        : errorItems.length;
    resolved = {
      pages: next.pages,
      words: next.words,
      images: next.images,
      tables: next.tables,
      formulas: next.formulas,
      errors,
      hasDocument: true,
      items: {
        pages: next.items?.pages ? [...next.items.pages] : [],
        images: next.items?.images ? [...next.items.images] : [],
        tables: next.items?.tables ? [...next.items.tables] : [],
        formulas: next.items?.formulas ? [...next.items.formulas] : [],
        errors: errorItems,
      },
    };
  }

  if (statsEqual(currentPreviewStats, resolved)) {
    return;
  }
  currentPreviewStats = resolved;
  notifyListeners();
}

export function updatePreviewErrorStats(errorItems: readonly ContentStatItem[]): void {
  const nextErrors = [...errorItems];
  if (
    currentPreviewStats.errors === nextErrors.length &&
    itemArraysEqual(currentPreviewStats.items.errors, nextErrors)
  ) {
    return;
  }
  currentPreviewStats = {
    ...currentPreviewStats,
    errors: nextErrors.length,
    items: {
      ...currentPreviewStats.items,
      errors: nextErrors,
    },
  };
  notifyListeners();
}

export function getPreviewStats(): PreviewContentStats {
  return currentPreviewStats;
}

export function subscribePreviewStats(
  listener: (stats: PreviewContentStats) => void,
): () => void {
  previewStatsListeners.add(listener);
  return () => {
    previewStatsListeners.delete(listener);
  };
}
