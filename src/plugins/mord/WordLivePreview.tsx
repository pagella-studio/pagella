import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import katex from "katex";
import type { MdToWordRules, PreviewRenderStats } from "../../types";
import { t, useI18n } from "../../i18n";
import { isTransparentColor } from "../../components/RgbColorPicker";
import { extractImageRefsFromMarkdown, resolveAndLoadImage, standaloneMarkdownImage, type ResolvedImageAsset } from "../../utils/workspaceImages";
import { stripHtmlCommentsPreserveLayout } from "../../utils/markdownComments";
import { countPreviewBlocks } from "../../utils/previewStats";
import type { PluginReferenceSyntax, ReferenceProvider } from "../pluginManager";

interface WordLivePreviewProps {
  rules: MdToWordRules;
  sourceMarkdown?: string;
  docPath?: string;
  workspaceFolders?: string[];
  visible?: boolean;
  ownerDocument?: Document;
  fileName?: string;
  referenceProvider?: ReferenceProvider | null;
  zoom?: number;
  paperTheme?: "light" | "dark";
  paperBgColor?: string;
  viewportWidth?: number;
  activeSourceLine?: number | null;
  onStatsChange?: (stats: PreviewRenderStats) => void;
}

const HIGHLIGHT_GUTTER_X = 10;
const IMAGE_REFRESH_MS = 2000;
const MEASUREMENT_BATCH_SIZE = 96;
const PAGE_RENDER_BATCH_SIZE = 24;
const PAGINATION_FRAME_BUDGET_MS = 8;

type PreviewImage = { kind: "image"; rawPath: string; alt: string; mdWidthSpec?: string; caption?: string; lineStart: number; lineEnd: number };

type PreviewBlock =
  | { kind: "heading"; level: number; text: string; numPrefix: string; pageBreakBefore: boolean; lineStart: number; lineEnd: number }
  | { kind: "table_caption"; text: string; lineStart: number; lineEnd: number }
  | PreviewImage
  | { kind: "figure_group"; images: PreviewImage[]; columns: number; total?: {text: string; line: number}; continued?: boolean; lineStart: number; lineEnd: number }
  | { kind: "p"; text: string; continued?: boolean; splitNext?: boolean; lineStart: number; lineEnd: number }
  | { kind: "ul"; items: string[]; itemLines: number[]; lineStart: number; lineEnd: number }
  | { kind: "ol"; items: string[]; itemLines: number[]; startIndex?: number; lineStart: number; lineEnd: number }
  | { kind: "quote"; text: string; lineStart: number; lineEnd: number }
  | { kind: "math_block"; expr: string; lineStart: number; lineEnd: number }
  | {
      kind: "table";
      headers: string[];
      rows: string[][];
      headerLine: number;
      rowLines: number[];
      colWidths?: number[];
      continued?: boolean;
      hasMore?: boolean;
      lineStart: number;
      lineEnd: number;
    }
  | { kind: "hr"; lineStart: number; lineEnd: number };

const katexHtmlCache = new Map<string, string>();
function renderKatexCached(expr: string, displayMode: boolean): string {
  const key = `${displayMode ? "D" : "I"}:${expr}`;
  const hit = katexHtmlCache.get(key);
  if (hit !== undefined) return hit;
  let rendered = "";
  try {
    rendered = katex.renderToString(expr, {
      displayMode,
      output: "html",
      throwOnError: false,
      strict: false,
    });
  } catch {
    rendered = expr.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  if (katexHtmlCache.size > 2000) {
    const firstKey = katexHtmlCache.keys().next().value;
    if (firstKey !== undefined) katexHtmlCache.delete(firstKey);
  }
  katexHtmlCache.set(key, rendered);
  return rendered;
}

const HEADING_NUM_PREFIX_RE = /^(?:\d+(?:\.\d+)+\.?|\d+[.、])[\s、]*/;
/** Compute balanced percentage widths summing to 100% so wide tables never clip off the right margin. */
function computeTableColWidths(headers: string[], rows: string[][]): number[] {
  const colCount = Math.max(
    headers.length,
    rows.reduce((m, r) => Math.max(m, r.length), 0)
  );
  if (colCount <= 0) return [];
  const weights: number[] = [];
  for (let c = 0; c < colCount; c++) {
    const hLen = (headers[c] || "").trim().length;
    let maxBodyLen = 0;
    for (let r = 0; r < Math.min(rows.length, 12); r++) {
      maxBodyLen = Math.max(maxBodyLen, (rows[r]?.[c] || "").trim().length);
    }
    const rep = Math.max(hLen, maxBodyLen);
    weights.push(Math.max(4, Math.min(26, rep || 4)));
  }
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  return weights.map((w) => Math.round((w / sum) * 1000) / 10);
}

function stripHeadingNumberPrefix(title: string): string {
  const cleaned = title.trim().replace(HEADING_NUM_PREFIX_RE, "").trim();
  return cleaned || title.trim();
}

/**
 * Compute character offsets where a paragraph can safely split across pages
 * without breaking ASCII words or inline Markdown spans (`code`, [link](url)).
 */
function findSafeSplitPoints(text: string): number[] {
  const blocked = new Uint8Array(text.length + 1);
  const spanRegexes = [
    /`[^`]+`/g,
    /\[[^\]]+\]\([^)]+\)/g,
    /\$(?!\s)[^$\n]+?(?<!\s)\$/g,
  ];
  for (const rx of spanRegexes) {
    let m: RegExpExecArray | null;
    while ((m = rx.exec(text)) !== null) {
      for (let k = m.index + 1; k < m.index + m[0].length; k++) {
        blocked[k] = 1;
      }
    }
  }

  const pts: number[] = [];
  const isWordChar = (ch: string) => /[A-Za-z0-9_.\-\\]/.test(ch);
  for (let i = 1; i < text.length; i++) {
    if (blocked[i]) continue;
    const prev = text[i - 1];
    const cur = text[i];
    const previousCodeUnit = text.charCodeAt(i - 1);
    const currentCodeUnit = text.charCodeAt(i);
    if (previousCodeUnit >= 0xd800 && previousCodeUnit <= 0xdbff &&
        currentCodeUnit >= 0xdc00 && currentCodeUnit <= 0xdfff) continue;
    if (isWordChar(prev) && isWordChar(cur)) continue;
    pts.push(i);
  }
  return pts;
}

const SAMPLE_PREVIEW_MD = `# 排版示例

中西文排版示例 · Typography

## 表格与引用

| 样式 | 示例 |
| --- | --- |
| 正文 | 宋体 / Times New Roman |
| 表格 | 三线表 |
| 公式 | 行内与单行 |

> 这是引用块的排版示例。

\`\`\`python
def transform(src: Path, rules: Rules) -> Path:
    return compile_document(src, rules)
\`\`\`
`;

const SAMPLE_PREVIEW_MD_EN = `# Layout sample

Typography sample for body text.

## Tables and quotes

| Style | Sample |
| --- | --- |
| Body | Serif text |
| Table | Three-line table |
| Math | Inline and display |

> This is a blockquote sample.

\`\`\`python
def transform(src: Path, rules: Rules) -> Path:
    return compile_document(src, rules)
\`\`\`
`;

const NO_REFERENCE_SYNTAX: PluginReferenceSyntax = {
  caption: () => null,
  normalize: (text) => text,
};

function parseMarkdownForPreview(
  md: string,
  rules: MdToWordRules,
  referenceProvider?: ReferenceProvider | null
): PreviewBlock[] {
  const fmMatch = md.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  const fmOffset = fmMatch ? fmMatch[0].split(/\r?\n/).length - 1 : 0;
  const bodyWithoutComments = stripHtmlCommentsPreserveLayout(
    fmMatch ? md.slice(fmMatch[0].length) : md
  );
  const syntax =
    referenceProvider?.createSyntax(rules.recognition, bodyWithoutComments) ||
    NO_REFERENCE_SYNTAX;
  // Code blocks are intentionally unsupported. Remove fence marker lines
  // without changing line numbers, then parse any inner text as normal prose.
  const stripped = bodyWithoutComments.replace(/^[ \t]{0,3}(?:`{3,}|~{3,})[^\r\n]*$/gm, "");
  const lines = stripped.split(/\r?\n/);
  const blocks: PreviewBlock[] = [];

  const counters = [0, 0, 0, 0, 0, 0];
  let i = 0;

  function previewImage(match: RegExpMatchArray, index: number, caption?: string): PreviewImage {
    const line = fmOffset + index;
    const width = match[3]?.match(/width\s*=\s*([^\s,}]+)/i)?.[1].replace(/^["']|["']$/g, "");
    return {
      kind: "image", rawPath: match[2].trim().replace(/^<|>$/g, ""),
      alt: match[1].trim(), mdWidthSpec: width, caption, lineStart: line, lineEnd: line,
    };
  }

  while (i < lines.length) {
    const raw = lines[i];
    const s = raw.trim();

    if (!s) {
      i++;
      continue;
    }

    const caption = syntax.caption(raw);
    if (caption?.kind === "表") {
      blocks.push({ kind: "table_caption", text: caption.text,
        lineStart: fmOffset + i, lineEnd: fmOffset + i });
      i++;
      continue;
    }

    if ((rules.math?.block_enabled ?? true) && s.startsWith("$$")) {
      const startLine = fmOffset + i;
      if (s.length > 4 && s.endsWith("$$")) {
        const expr = s.slice(2, -2).trim();
        blocks.push({ kind: "math_block", expr, lineStart: startLine, lineEnd: startLine });
        i++;
        continue;
      }
      const buf: string[] = [];
      const firstRest = s.slice(2).trim();
      if (firstRest) buf.push(firstRest);
      i++;
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (cur.endsWith("$$")) {
          const tail = cur.slice(0, -2).trim();
          if (tail) buf.push(tail);
          break;
        }
        buf.push(lines[i]);
        i++;
      }
      const endLine = fmOffset + Math.min(i, lines.length - 1);
      i++;
      blocks.push({ kind: "math_block", expr: buf.join("\n").trim(), lineStart: startLine, lineEnd: endLine });
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(s)) {
      const ln = fmOffset + i;
      blocks.push({ kind: "hr", lineStart: ln, lineEnd: ln });
      i++;
      continue;
    }

    // Standalone image line: ![alt](path){width=30%} or Obsidian ![[file.png|50%]]
    const mdImgMatch = s.match(standaloneMarkdownImage);
    const obsImgMatch = !mdImgMatch ? s.match(/^!\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]$/) : null;
    if (mdImgMatch) {
      const group = caption?.groupNumber ? syntax.figureGroup?.(lines, i) : null;
      if (group) {
        const images = group.panels.map(index => {
          const panelCaption = syntax.caption(lines[index]);
          const panelText = panelCaption?.panel
            ? `${panelCaption.panel} ${panelCaption.title}`.trim()
            : panelCaption?.text;
          return previewImage(standaloneMarkdownImage.exec(lines[index].trim())!, index, panelText);
        });
        if (rules.image?.show_caption ?? true) {
          const endLine = fmOffset + group.end;
          blocks.push({
            kind: "figure_group", images, columns: 2,
            total: {text: group.text, line: endLine}, lineStart: fmOffset + i, lineEnd: endLine,
          });
        } else {
          blocks.push(...images);
        }
        i = group.end + 1;
      } else {
        const imgCaptionText = caption?.panel
          ? `${caption.panel} ${caption.title}`.trim()
          : caption?.text;
        blocks.push(previewImage(mdImgMatch, i, imgCaptionText));
        i++;
      }
      continue;
    }
    if (obsImgMatch) {
      const option = (obsImgMatch[2] || "").trim();
      const width = /^\d+(?:\.\d+)?%$/.test(option) ? option : /^\d+$/.test(option) ? `${option}px` : undefined;
      const line = fmOffset + i;
      blocks.push({kind: "image", rawPath: obsImgMatch[1].trim(), alt: "", mdWidthSpec: width, lineStart: line, lineEnd: line});
      i++;
      continue;
    }

    const hm = s.match(/^(#{1,6})\s+(.+)$/);
    if (hm) {
      const ln = fmOffset + i;
      const lvl = Math.min(6, Math.max(1, hm[1].length));
      const hc = rules.headings.find((h) => h.level === lvl) || rules.headings[rules.headings.length - 1];
      const rawTitleNoBold = hm[2]
        .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "$1")
        .replace(/(?<!\w)__(?=\S)(.+?)(?<=\S)__(?!\w)/g, "$1")
        .trim();
      let numPrefix = "";
      if (rules.heading_auto_number) {
        const expMatch = rawTitleNoBold.match(/^(\d+(?:\.\d+){1,5})(?=[\s、．.]|$)/);
        if (expMatch) {
          const segs = expMatch[1].split(".").map((n) => Math.max(1, parseInt(n, 10) || 1));
          for (let k = 0; k < Math.min(lvl, segs.length); k++) {
            counters[k] = segs[k];
          }
          for (let k = segs.length; k < lvl; k++) {
            counters[k] = Math.max(1, counters[k] + (k === lvl - 1 ? 1 : 0));
          }
          for (let j = lvl; j < 6; j++) counters[j] = 0;
        } else {
          for (let k = 0; k < lvl - 1; k++) {
            if (counters[k] <= 0) counters[k] = 1;
          }
          counters[lvl - 1] += 1;
          for (let j = lvl; j < 6; j++) counters[j] = 0;
        }
        numPrefix = counters.slice(0, lvl).join(".") + " ";
      }
      const cleanTitle = rules.heading_auto_number
        ? stripHeadingNumberPrefix(rawTitleNoBold)
        : rawTitleNoBold;
      blocks.push({
        kind: "heading",
        level: lvl,
        text: cleanTitle,
        numPrefix,
        pageBreakBefore: Boolean(hc?.page_break_before),
        lineStart: ln,
        lineEnd: ln,
      });
      i++;
      continue;
    }

    if (
      s.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1].trim())
    ) {
      const splitRow = (row: string) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => syntax.normalize(c.trim()));
      const startLine = fmOffset + i;
      const headerLine = startLine;
      const headers = splitRow(raw);
      i += 2;
      const rows: string[][] = [];
      const rowLines: number[] = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
        rows.push(splitRow(lines[i]));
        rowLines.push(fmOffset + i);
        i++;
      }
      const endLine = rowLines.length > 0 ? rowLines[rowLines.length - 1] : startLine + 1;
      blocks.push({
        kind: "table",
        headers,
        rows,
        headerLine,
        rowLines,
        colWidths: computeTableColWidths(headers, rows),
        lineStart: startLine,
        lineEnd: endLine,
      });
      continue;
    }

    if (s.startsWith(">")) {
      const startLine = fmOffset + i;
      const qbuf: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qbuf.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      const endLine = fmOffset + i - 1;
      blocks.push({ kind: "quote", text: syntax.normalize(qbuf.join(" ")), lineStart: startLine, lineEnd: endLine });
      continue;
    }

    if (/^[-*+]\s+/.test(s)) {
      const startLine = fmOffset + i;
      const items: string[] = [];
      const itemLines: number[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
        itemLines.push(fmOffset + i);
        i++;
      }
      blocks.push({ kind: "ul", items: items.map(syntax.normalize), itemLines, lineStart: startLine, lineEnd: fmOffset + i - 1 });
      continue;
    }

    if (/^\d+[.)]\s+/.test(s)) {
      const startLine = fmOffset + i;
      const items: string[] = [];
      const itemLines: number[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ""));
        itemLines.push(fmOffset + i);
        i++;
      }
      blocks.push({ kind: "ol", items: items.map(syntax.normalize), itemLines, lineStart: startLine, lineEnd: fmOffset + i - 1 });
      continue;
    }

    const bibDef =
      syntax.bibliographyDefinition?.(raw) ||
      (!/^(?: {4}|\t)/.test(raw)
        ? (() => {
            const m = s.match(/^\[\^([0-9]+)\]:[ \t]*(.+)$/);
            return m && m[2].trim() ? { number: m[1], content: m[2].trim() } : null;
          })()
        : null);
    if (bibDef) {
      blocks.push({
        kind: "p",
        text: `[${bibDef.number}] ${bibDef.content}`,
        lineStart: fmOffset + i,
        lineEnd: fmOffset + i,
      });
      i++;
      continue;
    }

    const startLine = fmOffset + i;
    const pbuf: string[] = [s];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== "" && !syntax.caption(lines[i]) &&
      !syntax.bibliographyDefinition?.(lines[i]) &&
      !/^ {0,3}\[\^[0-9]+\]:[ \t]*/.test(lines[i]) &&
      !/^(#{1,6}\s|```|~~~|>|[-*+]\s|\d+[.)]\s|---|\*\*\*|!\[)/.test(lines[i].trim()) &&
      !(lines[i].includes("|") && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1].trim()))
    ) {
      pbuf.push(lines[i].trim());
      i++;
    }
    const endLine = fmOffset + i - 1;
    const joined = pbuf.join(" ");
    blocks.push({ kind: "p", text: syntax.normalize(joined), lineStart: startLine, lineEnd: endLine });
  }

  return blocks;
}

interface InlineMathRenderOpts {
  inlineEnabled: boolean;
  font: string;
}

const inlineHtmlCache = new Map<string, string>();
const MAX_INLINE_HTML_CACHE = 4000;

/**
 * Render inline Markdown for Word preview:
 * - Converts inline $...$ via KaTeX when rules.math.inline_enabled is active (inheriting exact surrounding font size & color)
 * - Keep Markdown emphasis distinct from semantic references
 * - Preserves inline code, emphasis, and links
 */
function renderInlineHtml(
  text: string,
  monoStack: string,
  mathOpts?: InlineMathRenderOpts,
  preserveCaptionSpace = false,
  strictTableCell = false
): string {
  const cacheKey = `${monoStack}\0${mathOpts?.inlineEnabled ? 1 : 0}\0${preserveCaptionSpace ? 1 : 0}\0${strictTableCell ? 1 : 0}\0${text}`;
  const cached = inlineHtmlCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const escAttr = (s: string) => esc(s).replace(/"/g, "&quot;");

  const cleanTableCellSpacesStrict = (s: string) => {
    const parts = s.split(/(\[[^\]]+\]\([^)]+\))/g);
    for (let pi = 0; pi < parts.length; pi += 2) {
      const seg = parts[pi];
      if (!seg) continue;
      parts[pi] = seg.replace(/[ \t\u00a0]+/g, (match, offset: number, full: string) => {
        const left = full.slice(0, offset).replace(/\u0000[Bb]$/g, "");
        const right = full.slice(offset + match.length).replace(/^\u0000[Bb]/g, "");
        if (!left || !right) return "";
        if (/(?:[A-Za-z]|[A-Za-z][.,;:])$/.test(left) && /^[A-Za-z]/.test(right)) {
          return " ";
        }
        return "";
      });
    }
    return parts.join("");
  };

  const cleanCjkSpaces = (s: string) => {
    if (strictTableCell) {
      return cleanTableCellSpacesStrict(s);
    }
    if (preserveCaptionSpace) {
      const m = s.match(/^(表|图|Table|Figure|Fig\.?)\s*(\d+(?:[-—–.]\d+)*)(\s+\([a-z]\))?([\s:：、.]+.*)?$/i);
      if (m) {
        const lbl = m[1];
        const isZh = lbl === "表" || lbl === "图";
        const num = m[2];
        const panel = m[3] || "";
        const rawTail = (m[4] || "").trim();
        let cleanTail = rawTail;
        for (let k = 0; k < 2; k++) {
          cleanTail = cleanTail
            .replace(/([\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef])[ \t]+([\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef])/g, "$1$2")
            .replace(/([\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef])[ \t]+([A-Za-z0-9(\[{<])/g, "$1$2")
            .replace(/([A-Za-z0-9)\]}>%°℃])[ \t]+([\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef])/g, "$1$2");
        }
        const sep = cleanTail && !/^[:：、.]/.test(cleanTail) ? " " : "";
        return `${lbl}${isZh ? "" : " "}${num}${panel}${sep}${cleanTail}`;
      }
    }
    let out = s;
    for (let k = 0; k < 2; k++) {
      out = out
        .replace(/([\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef])[ \t]+([\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef])/g, "$1$2")
        .replace(/([\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef])[ \t]+([A-Za-z0-9(\[{<])/g, "$1$2")
        .replace(/([A-Za-z0-9)\]}>%°℃])[ \t]+([\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef])/g, "$1$2");
    }
    return out;
  };

  // Stash code and math before matching emphasis that can wrap either.
  const stashTokens: string[] = [];
  const stashed = text.replace(
    /(`[^`]+`|\$\$[\s\S]+?\$\$|\$(?!\s)(?:\\.|[^$\n\\])+?(?<!\s)\$)/g,
    (m) => {
      const idx = stashTokens.length;
      stashTokens.push(m);
      return `\u0000TOK${idx}\u0000`;
    }
  );
  const wrapBold = (content: string) => preserveCaptionSpace ? content : `\u0000B${content}\u0000b`;
  const formatted = stashed
    .replace(/(?<![\\*])\*\*\*(?=\S)(.+?)(?<=\S)(?<!\\)\*\*\*(?!\*)/g, (_, content) => wrapBold(`*${content}*`))
    .replace(/(?<![\\*])\*\*(?=\S)(.+?)(?<=\S)(?<!\\)\*\*(?!\*)/g, (_, content) => wrapBold(content))
    .replace(/(?<![\\A-Za-z0-9_])__(?=\S)(.+?)(?<=\S)(?<!\\)__(?![A-Za-z0-9_])/g, (_, content) => wrapBold(content));
  const restored = formatted.replace(/\u0000TOK(\d+)\u0000/g, (_, idx) => stashTokens[Number(idx)] || "");

  const parts = restored.split(/(`[^`]+`|\$\$[\s\S]+?\$\$|\$(?!\s)(?:\\.|[^$\n\\])+?(?<!\s)\$)/g);
  // Strip spaces bordering inline math (all neighbors in strictTableCell, CJK neighbors in prose)
  for (let i = 1; i < parts.length; i += 2) {
    const p = parts[i];
    if (strictTableCell) {
      if (i - 1 >= 0) parts[i - 1] = parts[i - 1].replace(/[ \t\u00a0]+$/, "");
      if (i + 1 < parts.length) parts[i + 1] = parts[i + 1].replace(/^[ \t\u00a0]+/, "");
    } else if (p.startsWith("$") && !p.startsWith("$$")) {
      if (i - 1 >= 0 && /[\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef][ \t]+$/.test(parts[i - 1])) {
        parts[i - 1] = parts[i - 1].replace(/[ \t]+$/, "");
      }
      if (i + 1 < parts.length && /^[ \t]+[\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef]/.test(parts[i + 1])) {
        parts[i + 1] = parts[i + 1].replace(/^[ \t]+/, "");
      }
    }
  }
  const result = parts
    .map((part, idx) => {
      if (idx % 2 === 1) {
        if (part.startsWith("`") && part.endsWith("`")) {
          return `<code data-preview-source="${escAttr(part)}" style="font-family:${monoStack};background:#F1F5F9;padding:1px 4px;border-radius:3px;font-size:0.88em">${esc(
            part.slice(1, -1)
          )}</code>`;
        }
        const isBlock = part.startsWith("$$") && part.endsWith("$$");
        if (!isBlock && mathOpts?.inlineEnabled) {
          const expr = part.slice(1, -1).trim();
          const html = renderKatexCached(expr, false);
          return `<span class="word-inline-math" data-preview-source="${escAttr(part)}" style="color:inherit;font-size:1em">${html}</span>`;
        }
        return esc(part);
      }
      let out = esc(part);
      out = out.replace(/\*(?=\S)([^*]+?)(?<=\S)\*/g, "<em>$1</em>");
      out = cleanCjkSpaces(out.replace(/(\d+(?:\.\d+)+) 节/g,"$1\u0000SECSPACE\u0000节"))
        .replaceAll("\u0000SECSPACE\u0000"," ");
      out = out.replace(
        /\[\^([0-9]+)\]/g,
        '<sup class="word-bib-ref" data-preview-source="[^$1]" style="font-size:0.75em;line-height:0;vertical-align:super">[$1]</sup>'
      );
      out = out.replace(
        /\[([^\]]+)\]\(([^)]+)\)/g,
        '<span style="color:#18181b;text-decoration:underline">$1</span>'
      );
      return out;
    })
    .join("")
    .replaceAll("\u0000B", "<strong>")
    .replaceAll("\u0000b", "</strong>");

  if (inlineHtmlCache.size >= MAX_INLINE_HTML_CACHE) {
    const oldest = inlineHtmlCache.keys().next().value;
    if (oldest !== undefined) inlineHtmlCache.delete(oldest);
  }
  inlineHtmlCache.set(cacheKey, result);
  return result;
}

function isDarkHexColor(hex: string): boolean {
  const clean = (hex || "").trim().replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  if (full.length !== 6) return false;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.48;
}

/** Determine whether a hex color is dark so dark paper mode can adapt text legibility cleanly. */
function adaptColorForPaper(hex: string, darkPaper: boolean, fallbackLight = "#E4E4E7"): string {
  if (isTransparentColor(hex)) return "transparent";
  if (!darkPaper) return hex;
  const clean = (hex || "").replace("#", "");
  if (clean.length !== 6) return fallbackLight;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (lum < 0.48) return fallbackLight;
  return hex;
}

/** Word-style subtle L-shaped margin crop marks at all 4 content box corners */
const CropMarks: React.FC<{
  top: number;
  bottom: number;
  left: number;
  right: number;
  darkPaper?: boolean;
}> = ({ top, bottom, left, right, darkPaper = false }) => {
  const sz = 14;
  const color = darkPaper ? "#3a3b3f" : "#d4d4d8";
  return (
    <div className="pointer-events-none select-none">
      {/* Top-Left */}
      <div
        style={{
          position: "absolute",
          top: `${top - sz}px`,
          left: `${left - sz}px`,
          width: `${sz}px`,
          height: `${sz}px`,
          borderRight: `1px solid ${color}`,
          borderBottom: `1px solid ${color}`,
        }}
      />
      {/* Top-Right */}
      <div
        style={{
          position: "absolute",
          top: `${top - sz}px`,
          right: `${right - sz}px`,
          width: `${sz}px`,
          height: `${sz}px`,
          borderLeft: `1px solid ${color}`,
          borderBottom: `1px solid ${color}`,
        }}
      />
      {/* Bottom-Left */}
      <div
        style={{
          position: "absolute",
          bottom: `${bottom - sz}px`,
          left: `${left - sz}px`,
          width: `${sz}px`,
          height: `${sz}px`,
          borderRight: `1px solid ${color}`,
          borderTop: `1px solid ${color}`,
        }}
      />
      {/* Bottom-Right */}
      <div
        style={{
          position: "absolute",
          bottom: `${bottom - sz}px`,
          right: `${right - sz}px`,
          width: `${sz}px`,
          height: `${sz}px`,
          borderLeft: `1px solid ${color}`,
          borderTop: `1px solid ${color}`,
        }}
      />
    </div>
  );
};

function renderSingleBlock(
  blk: PreviewBlock | undefined,
  key: number,
  rules: MdToWordRules,
  darkPaper = false,
  activeSourceLine: number | null = null,
  isVisibleSheet = false,
  resolvedImages: Record<string, string> = {},
  onImageLoaded?: () => void,
  previousBlock?: PreviewBlock,
  figureColumns = 0
): React.ReactNode {
  if (!blk) return null;
  const lineAttrs = isVisibleSheet
    ? { "data-line-start": blk.lineStart, "data-line-end": blk.lineEnd }
    : {};
  const { fonts, body, headings, table, table_caption, figure_caption, image, blockquote } = rules;
  const monoStack = `"${fonts.mono_font}", Consolas, monospace`;
  const ptToPx = (pt: number) => `${(pt * 1.25).toFixed(1)}px`;
  const indentStyle =
    body.first_line_indent_chars > 0 && body.align !== "center" && body.align !== "right"
      ? `${body.first_line_indent_chars}em`
      : "0";
  const tableFontStack = `"${table.en_font || fonts.en_font}", "${table.cn_font || fonts.cn_font}", "Microsoft YaHei", sans-serif`;
  const tableFollowsCaption =
    blk.kind === "table" &&
    !blk.continued &&
    previousBlock?.kind === "table_caption";

  const isBlockActive =
    activeSourceLine !== null &&
    activeSourceLine >= blk.lineStart &&
    activeSourceLine <= blk.lineEnd;
  // Paper can use a different light/dark mode from the application.
  const activeTone = `color-mix(in srgb, var(--pagella-accent) 55%, ${darkPaper ? "#fff" : "#000"})`;
  const activeBg = `color-mix(in srgb, ${activeTone} 9%, transparent)`;
  const activeBorder = `color-mix(in srgb, ${activeTone} 24%, transparent)`;
  const activeFrameShadow = `inset 0 0 0 1px ${activeBorder}`;
  const highlightStyle: React.CSSProperties = isBlockActive
    ? {
        backgroundColor: activeBg,
        boxShadow: activeFrameShadow,
        // Widen the filled highlight horizontally without changing the text
        // column width; the page body reserves a transparent gutter for it.
        paddingLeft: "8px",
        paddingRight: "8px",
        marginLeft: "-8px",
        marginRight: "-8px",
        borderRadius: "6px",
      }
    : {};

  const bodyTextColor = adaptColorForPaper(body.color, darkPaper, "#E4E4E7");
  const mathCfg = {
    inline_enabled: true,
    block_enabled: true,
    font: "Cambria Math",
    block_follow_body_size: true,
    block_size_pt: body.font_size_pt,
    block_align: "center" as const,
    ...(rules.math || {}),
  };
  const inlineMathOpts: InlineMathRenderOpts = {
    inlineEnabled: mathCfg.inline_enabled,
    font: mathCfg.font,
  };

  const tblBorderCol = isTransparentColor(table.border_color)
    ? "transparent"
    : darkPaper
    ? "#3f4452"
    : table.border_color;
  const tblHeaderBg = isTransparentColor(table.header_bg)
    ? "transparent"
    : darkPaper
    ? "#232630"
    : table.header_bg;
  const tblHeaderTxt = adaptColorForPaper(table.header_text, darkPaper, "#F4F4F5");
  const tblStripeBg = isTransparentColor(table.stripe_bg)
    ? "transparent"
    : darkPaper
    ? "#1e2028"
    : table.stripe_bg;
  const threeLineRule = darkPaper ? "#a1a1aa" : "#111827";
  const threeLineSubRule = darkPaper ? "#52525b" : "#374151";

  const tableBorderStyle =
    table.style === "grid"
      ? { border: `1px solid ${tblBorderCol}` }
      : { borderTop: `2px solid ${threeLineRule}`, borderBottom: `2px solid ${threeLineRule}` };

  const resolveSpacingPx = (
    ptVal: number | undefined,
    unit: "pt" | "lines" | undefined,
    linesVal: number | undefined,
    refFontPt: number,
    refLineHeight: number
  ) => {
    if (unit !== "pt") {
      return Math.max(
        0,
        Math.round((linesVal ?? 0) * refFontPt * Math.max(1.2, refLineHeight) * 10) / 10
      );
    }
    return Math.max(0, ptVal ?? 0);
  };

  const CAPTION_LINE_HEIGHT = 1.35;
  const resolveCaptionSpacingCss = (
    ptVal: number | undefined,
    unit: "pt" | "lines" | undefined,
    linesVal: number | undefined,
    fontSizePt: number
  ) => {
    if (unit !== "pt") {
      const px = Math.max(0, linesVal ?? 0) * fontSizePt * 1.25 * CAPTION_LINE_HEIGHT;
      return `${Math.round(px * 100) / 100}px`;
    }
    return ptToPx(Math.max(0, ptVal ?? 0));
  };

  if (blk.kind === "heading") {
    const hc = headings.find((h) => h.level === blk.level) || headings[headings.length - 1];
    const hFontStack =
      hc.cn_font || hc.en_font
        ? `"${hc.en_font || fonts.en_font}", "${hc.cn_font || fonts.cn_font}", "Microsoft YaHei", sans-serif`
        : undefined;
    const hBefore = resolveSpacingPx(
      hc.space_before_pt,
      hc.space_before_unit,
      hc.space_before_lines,
      hc.size_pt,
      1.35
    );
    const hAfter = resolveSpacingPx(
      hc.space_after_pt,
      hc.space_after_unit,
      hc.space_after_lines,
      hc.size_pt,
      1.35
    );
    return (
      <div
        key={key}
        {...lineAttrs}
        style={{
          fontFamily: hFontStack,
          fontSize: ptToPx(hc.size_pt),
          color: adaptColorForPaper(hc.color, darkPaper, "#F4F4F5"),
          fontWeight: hc.bold ? 700 : 400,
          textAlign: hc.align || "left",
          marginTop: `${hBefore}px`,
          marginBottom: `${hAfter}px`,
          lineHeight: 1.35,
          ...highlightStyle,
        }}
        dangerouslySetInnerHTML={{
          __html: `${blk.numPrefix}${renderInlineHtml(blk.text, monoStack, inlineMathOpts)}`,
        }}
      />
    );
  }

  if (blk.kind === "table_caption") {
    const cap = table_caption || {
      cn_font: fonts.cn_font,
      en_font: fonts.en_font,
      font_size_pt: 10.5,
      color: "#000000",
      align: "center" as const,
      space_before_pt: 6,
      space_before_unit: "lines" as const,
      space_before_lines: 0.5,
      space_after_pt: 4,
      space_after_unit: "lines" as const,
      space_after_lines: 0.5,
    };
    const capFontStack = `"${cap.en_font || fonts.en_font}", "${cap.cn_font || fonts.cn_font}", "Microsoft YaHei", sans-serif`;
    return (
      <div
        key={key}
        {...lineAttrs}
        style={{
          fontFamily: capFontStack,
          fontSize: ptToPx(cap.font_size_pt),
          color: adaptColorForPaper(cap.color, darkPaper, "#F4F4F5"),
          fontWeight: 400,
          textAlign: cap.align || "center",
          // Caption spacing uses padding so it is always additive with surrounding
          // paragraph/table margins and can never be collapsed away by the browser.
          paddingTop: resolveCaptionSpacingCss(
            cap.space_before_pt,
            cap.space_before_unit,
            cap.space_before_lines,
            cap.font_size_pt
          ),
          paddingBottom: resolveCaptionSpacingCss(
            cap.space_after_pt,
            cap.space_after_unit,
            cap.space_after_lines,
            cap.font_size_pt
          ),
          marginTop: 0,
          marginBottom: 0,
          lineHeight: CAPTION_LINE_HEIGHT,
          textIndent: "0",
          ...highlightStyle,
        }}
        dangerouslySetInnerHTML={{
          __html: renderInlineHtml(blk.text, monoStack, inlineMathOpts, true),
        }}
      />
    );
  }

  const figureCaptionStyle = (center = false): React.CSSProperties => {
    const cap = figure_caption;
    const size = cap?.font_size_pt ?? 10.5;
    return {
      width: "100%",
      fontFamily: `"${cap?.en_font || fonts.en_font}", "${cap?.cn_font || fonts.cn_font}", "Microsoft YaHei", sans-serif`,
      fontSize: ptToPx(size),
      color: adaptColorForPaper(cap?.color || "#000000", darkPaper, "#F4F4F5"),
      textAlign: center ? "center" : cap?.align || "center",
      paddingTop: resolveCaptionSpacingCss(cap?.space_before_pt ?? 4, cap?.space_before_unit ?? "lines", cap?.space_before_lines ?? 0.5, size),
      paddingBottom: resolveCaptionSpacingCss(cap?.space_after_pt ?? 8, cap?.space_after_unit ?? "lines", cap?.space_after_lines ?? 0.5, size),
      lineHeight: CAPTION_LINE_HEIGHT,
    };
  };

  if (blk.kind === "figure_group") {
    const groups = Math.ceil(blk.images.length / blk.columns);
    const captionStyle = figureCaptionStyle(true);
    const cellStyle: React.CSSProperties = { border: "none", paddingInline: "4px", verticalAlign: "bottom" };
    return (
      <table
        {...lineAttrs}
        data-figure-group=""
        key={key}
        style={{ width: "100%", tableLayout: "fixed", border: "none", borderCollapse: "collapse", marginTop: blk.continued ? 0 : "6px" }}
      >
        <colgroup>{Array.from({ length: blk.columns }, (_, index) => <col key={index} />)}</colgroup>
        {Array.from({ length: groups }, (_, rowIndex) => {
          const start = rowIndex * blk.columns;
          const panels = blk.images.slice(start, start + blk.columns);
          const span = panels.length === 1 ? blk.columns : undefined;
          const panelStyle = span ? { width: "calc(50% - 4px)", marginInline: "auto" } : undefined;
          const total = rowIndex === groups - 1 ? blk.total : undefined;
          return (
            <tbody key={rowIndex}>
              <tr>
                {panels.map((panel, column) =>
                  <td key={column} colSpan={span} style={cellStyle}>
                    <div style={panelStyle}>
                      {renderSingleBlock(panel, column, rules, darkPaper, activeSourceLine, isVisibleSheet, resolvedImages, onImageLoaded, undefined, blk.columns)}
                    </div>
                  </td>
                )}
              </tr>
              <tr>
                {panels.map((panel, column) =>
                  <td key={column} colSpan={span} style={{ ...captionStyle, ...cellStyle, width: "auto", verticalAlign: "top" }}
                    data-line-start={isVisibleSheet ? panel.lineStart : undefined}
                    data-line-end={isVisibleSheet ? panel.lineEnd : undefined}>
                    <div style={panelStyle} dangerouslySetInnerHTML={{ __html: renderInlineHtml(panel.caption || panel.alt, monoStack, inlineMathOpts, true) }} />
                  </td>
                )}
              </tr>
              {total && <tr>
                <td colSpan={blk.columns} style={{ ...captionStyle, border: "none" }}
                  data-figure-group-title=""
                  data-line-start={isVisibleSheet ? total.line : undefined}
                  data-line-end={isVisibleSheet ? total.line : undefined}
                  dangerouslySetInnerHTML={{ __html: renderInlineHtml(total.text, monoStack, inlineMathOpts, true) }} />
              </tr>}
            </tbody>
          );
        })}
      </table>
    );
  }

  if (blk.kind === "image") {
    const imgCfg = {
      max_width_pct: image?.max_width_pct ?? 85,
      respect_md_width: image?.respect_md_width ?? true,
      align: image?.align ?? ("center" as const),
      space_before_pt: image?.space_before_pt ?? 6,
      space_before_unit: image?.space_before_unit ?? "lines",
      space_before_lines: image?.space_before_lines ?? 0.5,
      space_after_pt: image?.space_after_pt ?? 4,
      space_after_unit: image?.space_after_unit ?? "lines",
      space_after_lines: image?.space_after_lines ?? 0.5,
      border_enabled: image?.border_enabled ?? false,
      border_color: image?.border_color ?? "#CBD5E1",
      show_caption: image?.show_caption ?? true,
    };
    const srcUrl =
      /^https?:\/\//i.test(blk.rawPath) || blk.rawPath.startsWith("data:")
        ? blk.rawPath
        : resolvedImages[blk.rawPath] || "";

    const justify =
      !figureColumns && imgCfg.align === "left" ? "flex-start" : !figureColumns && imgCfg.align === "right" ? "flex-end" : "center";
    const maxPct = Math.max(10, Math.min(100, imgCfg.max_width_pct));
    let widthCss = `${maxPct}%`;
    if (imgCfg.respect_md_width !== false && blk.mdWidthSpec) {
      if (blk.mdWidthSpec.endsWith("%")) {
        const parsed = parseFloat(blk.mdWidthSpec);
        if (!Number.isNaN(parsed) && parsed > 0) {
          widthCss = `${Math.min(maxPct, parsed)}%`;
        }
      } else {
        widthCss = blk.mdWidthSpec;
      }
    }
    const maxWidth = `${Math.min(100, maxPct * (figureColumns || 1))}%`;
    if (figureColumns && widthCss.endsWith("%")) {
      widthCss = `${Math.min(100, parseFloat(widthCss) * figureColumns)}%`;
    }
    const borderCss =
      imgCfg.border_enabled && !isTransparentColor(imgCfg.border_color || "")
        ? `1px solid ${darkPaper ? "#475569" : imgCfg.border_color || "#CBD5E1"}`
        : "none";
    const imageCaption = blk.caption || blk.alt;
    const showAltCaption = Boolean(imgCfg.show_caption && imageCaption && !figureColumns);

    return (
      <figure
        key={key}
        {...lineAttrs}
        style={{
          marginTop: figureColumns ? 0 : `${resolveSpacingPx(
            imgCfg.space_before_pt,
            imgCfg.space_before_unit,
            imgCfg.space_before_lines,
            body.font_size_pt,
            body.line_spacing
          )}px`,
          marginBottom: figureColumns ? 0 : `${resolveSpacingPx(
            imgCfg.space_after_pt,
            imgCfg.space_after_unit,
            imgCfg.space_after_lines,
            body.font_size_pt,
            body.line_spacing
          )}px`,
          marginLeft: 0,
          marginRight: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: justify,
          ...(!figureColumns ? highlightStyle : {}),
        }}
      >
        {srcUrl ? (
          <img
            src={srcUrl}
            alt={blk.alt || blk.rawPath}
            onLoad={onImageLoaded}
            style={{
              width: widthCss,
              maxWidth,
              height: "auto",
              border: borderCss,
              borderRadius: imgCfg.border_enabled ? "2px" : 0,
              backgroundColor:
                blk.rawPath.toLowerCase().endsWith(".svg") && darkPaper ? "#FFFFFF" : "transparent",
              padding: blk.rawPath.toLowerCase().endsWith(".svg") && darkPaper ? "4px" : 0,
            }}
          />
        ) : (
          <div
            style={{
              width: widthCss,
              maxWidth,
              minHeight: "54px",
              border: `1px dashed ${darkPaper ? "#3f4452" : "#cbd5e1"}`,
              borderRadius: "6px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "10px 14px",
              fontSize: "11.5px",
              color: darkPaper ? "#9ca3af" : "#64748b",
              textAlign: "center",
            }}
          >
            {t("mord.preview.missingImage", { path: blk.rawPath })}
          </div>
        )}
        {showAltCaption && (
          <figcaption
            style={figureCaptionStyle()}
            dangerouslySetInnerHTML={{ __html: renderInlineHtml(imageCaption, monoStack, inlineMathOpts, true) }}
          />
        )}
      </figure>
    );
  }

  if (blk.kind === "math_block") {
    const tagMatch = blk.expr.match(/\\tag\*?\{([^{}]+)\}/);
    const rawTag = tagMatch ? tagMatch[1].trim().replace(/^[(\uff08]+|[)\uff09]+$/g, "").trim() : "";
    const cleanExpr = blk.expr
      .replace(/\\tag\*?\{[^{}]+\}/g, "")
      .replace(/\\label\{[^{}]+\}/g, "")
      .trim();
    const rendered = renderKatexCached(cleanExpr, true);
    const blockPt = mathCfg.block_follow_body_size ? body.font_size_pt : mathCfg.block_size_pt;
    const alignVal = mathCfg.block_align || "center";
    if (rawTag) {
      return (
        <div
          key={key}
          {...lineAttrs}
          className="word-block-math my-3 w-full"
          style={{
            display: "grid",
            gridTemplateColumns: alignVal === "center" ? "11% 78% 11%" : "86% 14%",
            alignItems: "center",
            fontSize: ptToPx(blockPt),
            color: bodyTextColor,
            ...highlightStyle,
          }}
        >
          {alignVal === "center" && <div />}
          <div
            className="overflow-x-auto"
            style={{ textAlign: alignVal }}
            dangerouslySetInnerHTML={{ __html: rendered }}
          />
          <div
            style={{
              textAlign: "right",
              fontSize: ptToPx(body.font_size_pt),
              whiteSpace: "nowrap",
            }}
          >
            ({rawTag})
          </div>
        </div>
      );
    }
    return (
      <div
        key={key}
        {...lineAttrs}
        className="word-block-math my-3 overflow-x-auto"
        style={{
          textAlign: alignVal,
          fontSize: ptToPx(blockPt),
          color: bodyTextColor,
          ...highlightStyle,
        }}
        dangerouslySetInnerHTML={{ __html: rendered }}
      />
    );
  }

  if (blk.kind === "table") {
    const cellAlign = table.align || "center";
    const colWidths = blk.colWidths || computeTableColWidths(blk.headers, blk.rows);
    const columnCount = Math.max(colWidths.length, blk.headers.length, 1);
    const headerRowActive =
      activeSourceLine !== null &&
      (activeSourceLine === blk.headerLine || activeSourceLine === blk.headerLine + 1);
    const activeCellFrame = (isActive: boolean, columnIndex: number): string | undefined => {
      if (!isActive) return undefined;
      const shadows = [
        `inset 0 1px 0 ${activeBorder}`,
        `inset 0 -1px 0 ${activeBorder}`,
      ];
      if (columnIndex === 0) shadows.push(`inset 1px 0 0 ${activeBorder}`);
      if (columnIndex === columnCount - 1) shadows.push(`inset -1px 0 0 ${activeBorder}`);
      return shadows.join(", ");
    };
    const compactCellPad = colWidths.length >= 5 ? "px-1.5 py-1.5" : "px-2.5 py-1.5";
    const compactHeadPad = colWidths.length >= 5 ? "px-1.5 py-2" : "px-2.5 py-2";
    return (
      <table
        key={key}
        {...lineAttrs}
        className="w-full table-fixed border-collapse"
        style={{
          // A table caption already owns the gap to its table. Keeping a generic
          // table top margin here would hide caption “段后” changes below ~11 pt.
          marginTop: blk.continued ? 0 : tableFollowsCaption ? 0 : 14,
          marginBottom: blk.hasMore ? 0 : 14,
          ...tableBorderStyle,
          tableLayout: "fixed",
          width: "100%",
          fontFamily: tableFontStack,
          fontSize: ptToPx(table.font_size_pt),
          color: bodyTextColor,
        }}
      >
        {colWidths.length > 0 && (
          <colgroup>
            {colWidths.map((pct, ci) => (
              <col key={ci} style={{ width: `${pct}%` }} />
            ))}
          </colgroup>
        )}
        <thead>
          <tr
            style={{
              backgroundColor:
                headerRowActive ? activeBg : tblHeaderBg,
              color: tblHeaderTxt,
              borderBottom:
                table.style === "grid"
                  ? `1px solid ${tblBorderCol}`
                  : `1.2px solid ${threeLineSubRule}`,
            }}
          >
            {blk.headers.map((h, hi) => (
              <th
                key={hi}
                className={`${compactHeadPad} font-normal align-middle`}
                style={{
                  textAlign: cellAlign,
                  overflowWrap: "anywhere",
                  wordBreak: "break-word",
                  borderRight: table.style === "grid" ? `1px solid ${tblBorderCol}` : "none",
                  boxShadow: activeCellFrame(headerRowActive, hi),
                }}
                dangerouslySetInnerHTML={{
                  __html: renderInlineHtml(h, monoStack, inlineMathOpts, false, true),
                }}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {blk.rows.map((row, ri) => {
            const isRowActive = activeSourceLine !== null && activeSourceLine === blk.rowLines[ri];
            return (
            <tr
              key={ri}
              {...(isVisibleSheet ? { "data-line": blk.rowLines[ri] } : {})}
              style={{
                backgroundColor: isRowActive ? activeBg : "transparent",
                borderBottom:
                  table.style === "grid" ? `1px solid ${tblBorderCol}` : "none",
              }}
            >
              {row.map((cell, ci) => (
                <td
                  key={ci}
                  className={`${compactCellPad} align-middle`}
                  style={{
                    textAlign: cellAlign,
                    overflowWrap: "anywhere",
                    wordBreak: "break-word",
                    borderRight: table.style === "grid" ? `1px solid ${tblBorderCol}` : "none",
                    boxShadow: activeCellFrame(isRowActive, ci),
                  }}
                  dangerouslySetInnerHTML={{
                    __html: renderInlineHtml(cell, monoStack, inlineMathOpts, false, true),
                  }}
                />
              ))}
            </tr>
            );
          })}
        </tbody>
      </table>
    );
  }

  if (blk.kind === "quote") {
    return (
      <div
        key={key}
        {...lineAttrs}
        className="my-3 px-3.5 py-2"
        style={{
          borderLeft: isTransparentColor(blockquote.border_color)
            ? "none"
            : `3px solid ${blockquote.border_color}`,
          backgroundColor: isTransparentColor(blockquote.bg)
            ? "transparent"
            : darkPaper
            ? "#222224"
            : blockquote.bg,
          color: adaptColorForPaper(blockquote.text_color, darkPaper, "#CBD5E1"),
          fontStyle: blockquote.italic ? "italic" : "normal",
          fontSize: ptToPx(body.font_size_pt),
          lineHeight: body.line_spacing,
          ...highlightStyle,
        }}
        dangerouslySetInnerHTML={{
          __html: renderInlineHtml(blk.text, monoStack, inlineMathOpts),
        }}
      />
    );
  }

  if (blk.kind === "ul" || blk.kind === "ol") {
    const ListTag = blk.kind;
    return (
      <ListTag
        key={key}
        {...lineAttrs}
        start={blk.kind === "ol" ? blk.startIndex || 1 : undefined}
        className={`my-2 pl-6 space-y-1 ${blk.kind === "ul" ? "list-disc" : "list-decimal"}`}
        style={{
          fontSize: ptToPx(body.font_size_pt),
          color: bodyTextColor,
          lineHeight: body.line_spacing,
        }}
      >
        {blk.items.map((it, ii) => {
          const isItemActive = activeSourceLine !== null && activeSourceLine === blk.itemLines[ii];
          return (
            <li
              key={ii}
              {...(isVisibleSheet ? { "data-line": blk.itemLines[ii] } : {})}
              style={
                isItemActive
                  ? {
                      backgroundColor: activeBg,
                      boxShadow: activeFrameShadow,
                      borderRadius: "4px",
                    }
                  : undefined
              }
              dangerouslySetInnerHTML={{
                __html: renderInlineHtml(it, monoStack, inlineMathOpts),
              }}
            />
          );
        })}
      </ListTag>
    );
  }

  if (blk.kind === "hr") {
    return <hr key={key} {...lineAttrs} className={`my-4 ${darkPaper ? "border-zinc-700" : "border-zinc-200"}`} />;
  }

  return (
    <p
      key={key}
      {...lineAttrs}
      style={{
        fontSize: ptToPx(body.font_size_pt),
        color: bodyTextColor,
        lineHeight: body.line_spacing,
        marginTop: `${resolveSpacingPx(
          body.space_before_pt,
          body.space_before_unit,
          body.space_before_lines,
          body.font_size_pt,
          body.line_spacing
        )}px`,
        marginBottom: blk.splitNext
          ? "0px"
          : `${resolveSpacingPx(
              body.space_after_pt,
              body.space_after_unit,
              body.space_after_lines,
              body.font_size_pt,
              body.line_spacing
            )}px`,
        textIndent: blk.continued ? "0" : indentStyle,
        textAlign: body.align,
        textAlignLast: blk.splitNext && body.align === "justify" ? "justify" : undefined,
        ...highlightStyle,
      }}
      dangerouslySetInnerHTML={{
        __html: renderInlineHtml(blk.text, monoStack, inlineMathOpts),
      }}
    />
  );
}

interface PreviewPage {
  blocks: PreviewBlock[];
  scrollable: boolean;
}

interface CachedBlockMetrics {
  mt: number;
  mb: number;
  h: number;
  tableHeaderHeight?: number;
  tableRowHeights?: number[];
  figureSectionHeights?: number[];
  listItemHeights?: number[];
}

/**
 * Deterministic content-based key for caching a block's unzoomed measured height.
 * Deliberately excludes `lineStart`/`lineEnd` so inserting or deleting lines above
 * does not invalidate cached heights of unchanged blocks below.
 */
function getBlockMeasureKey(
  blk: PreviewBlock,
  resolvedImages: Record<string, string>,
  prevIsTableCaption: boolean
): string {
  switch (blk.kind) {
    case "p":
      return `p|${blk.text}`;
    case "heading":
      return `h|${blk.level}|${blk.numPrefix}|${blk.text}`;
    case "table_caption":
      return `tc|${blk.text}`;
    case "math_block":
      return `m|${blk.expr}`;
    case "quote":
      return `q|${blk.text}`;
    case "hr":
      return "hr";
    case "ul":
      return `ul|${blk.items.join("\u0001")}`;
    case "ol":
      return `ol|${blk.startIndex || 1}|${blk.items.join("\u0001")}`;
    case "table":
      return `tbl|${prevIsTableCaption ? 1 : 0}|${blk.continued ? 1 : 0}|${blk.colWidths?.join(",") || ""}|${blk.headers.join("\u0001")}\u0002${blk.rows.map((r) => r.join("\u0001")).join("\u0003")}`;
    case "image":
      return `img|${blk.rawPath}|${resolvedImages[blk.rawPath] || ""}|${blk.mdWidthSpec || ""}|${blk.alt}|${blk.caption || ""}`;
    case "figure_group":
      return `fg|${blk.columns}|${blk.total?.text || ""}|${blk.images.map((im) => `${im.rawPath}=${resolvedImages[im.rawPath] || ""}:${im.mdWidthSpec || ""}:${im.caption || ""}`).join("\u0001")}`;
  }
}

function getPageBlockRenderSig(
  blk: PreviewBlock,
  resolvedImages: Record<string, string>,
  prevIsTableCaption: boolean
): string {
  const base = getBlockMeasureKey(blk, resolvedImages, prevIsTableCaption);
  const cont = "continued" in blk && blk.continued ? 1 : 0;
  const split = blk.kind === "p" && blk.splitNext ? 1 : 0;
  const more = blk.kind === "table" && blk.hasMore ? 1 : 0;
  const extraLines =
    blk.kind === "table"
      ? `|${blk.headerLine}:${blk.rowLines.join(",")}`
      : blk.kind === "ul" || blk.kind === "ol"
      ? `|${blk.itemLines.join(",")}`
      : blk.kind === "figure_group"
      ? `|${blk.total?.line ?? ""}:${blk.images.map((im) => `${im.lineStart}-${im.lineEnd}`).join(",")}`
      : "";
  return `${blk.lineStart}:${blk.lineEnd}:${cont}:${split}:${more}|${base}${extraLines}`;
}

function reuseUnchangedPages(
  prevPages: PreviewPage[],
  nextPages: PreviewPage[],
  resolvedImages: Record<string, string>
): PreviewPage[] {
  let anyChanged = prevPages.length !== nextPages.length;
  const merged = nextPages.map((nextPage, pIdx) => {
    const prevPage = prevPages[pIdx];
    if (!prevPage || prevPage.scrollable !== nextPage.scrollable ||
        prevPage.blocks.length !== nextPage.blocks.length) {
      anyChanged = true;
      return nextPage;
    }
    for (let i = 0; i < nextPage.blocks.length; i++) {
      const prevSig = getPageBlockRenderSig(
        prevPage.blocks[i],
        resolvedImages,
        i > 0 && prevPage.blocks[i - 1]?.kind === "table_caption"
      );
      const nextSig = getPageBlockRenderSig(
        nextPage.blocks[i],
        resolvedImages,
        i > 0 && nextPage.blocks[i - 1]?.kind === "table_caption"
      );
      if (prevSig !== nextSig) {
        anyChanged = true;
        return nextPage;
      }
    }
    return prevPage;
  });
  return anyChanged ? merged : prevPages;
}

interface WordPageBodyProps {
  pageBlocks: PreviewBlock[];
  scrollable: boolean;
  rules: MdToWordRules;
  darkPaper: boolean;
  pageActiveSourceLine: number | null;
  resolvedImages: Record<string, string>;
  onImageLoaded: () => void;
  padTop: number;
  padLeft: number;
  contentWidthPx: number;
  contentMaxHeightPx: number;
}

/**
 * Memoized page body content decoupled from `zoom` so committing a final zoom
 * value after live resize (or manual zoom) never re-renders any page blocks.
 */
const WordPageBody = React.memo<WordPageBodyProps>(({
  pageBlocks,
  scrollable,
  rules,
  darkPaper,
  pageActiveSourceLine,
  resolvedImages,
  onImageLoaded,
  padTop,
  padLeft,
  contentWidthPx,
  contentMaxHeightPx,
}) => (
  <div
    data-word-page-body="true"
    tabIndex={scrollable ? 0 : undefined}
    style={{
      position: "absolute",
      top: `${padTop}px`,
      left: `${padLeft - HIGHLIGHT_GUTTER_X}px`,
      width: `${contentWidthPx + HIGHLIGHT_GUTTER_X * 2}px`,
      height: `${contentMaxHeightPx}px`,
      padding: `0 ${HIGHLIGHT_GUTTER_X}px`,
      boxSizing: "border-box",
    }}
    className={scrollable ? "overflow-x-hidden overflow-y-auto flow-root" : "overflow-hidden flow-root"}
  >
    {pageBlocks.map((blk, blkIdx) =>
      renderSingleBlock(
        blk,
        blkIdx,
        rules,
        darkPaper,
        pageActiveSourceLine,
        true,
        resolvedImages,
        onImageLoaded,
        blkIdx > 0 ? pageBlocks[blkIdx - 1] : undefined
      )
    )}
  </div>
));

interface WordPageSheetProps {
  bodyScrollable: boolean;
  pIdx: number;
  pageNum: number;
  pageBlocks: PreviewBlock[];
  pageLineStart: number;
  pageLineEnd: number;
  pageActiveSourceLine: number | null;
  rules: MdToWordRules;
  darkPaper: boolean;
  hasCustomPaperBg: boolean;
  paperBgColor: string;
  resolvedImages: Record<string, string>;
  onImageLoaded: () => void;
  pageWidthPx: number;
  pageHeightPx: number;
  padTop: number;
  padBottom: number;
  padLeft: number;
  padRight: number;
  contentWidthPx: number;
  contentMaxHeightPx: number;
  headerResolved: string;
  headerAlignClass: string;
  pageNumAlignClass: string;
  pageNumText: string;
  zoom: number;
  scaledPageW: number;
  scaledPageH: number;
  pageShadow: string;
}

/**
 * Memoized single Word page sheet. Only the page(s) whose line range contains
 * `activeSourceLine` receive a non-null `pageActiveSourceLine`, so moving the
 * cursor across lines never re-renders unaffected pages.
 */
const WordPageSheet = React.memo<WordPageSheetProps>(({
  bodyScrollable,
  pIdx,
  pageNum,
  pageBlocks,
  pageLineStart,
  pageLineEnd,
  pageActiveSourceLine,
  rules,
  darkPaper,
  hasCustomPaperBg,
  paperBgColor,
  resolvedImages,
  onImageLoaded,
  pageWidthPx,
  pageHeightPx,
  padTop,
  padBottom,
  padLeft,
  padRight,
  contentWidthPx,
  contentMaxHeightPx,
  headerResolved,
  headerAlignClass,
  pageNumAlignClass,
  pageNumText,
  zoom,
  scaledPageW,
  scaledPageH,
  pageShadow,
}) => {
  const { header_footer } = rules;
  const hideFirstHF = header_footer.different_first_page && pageNum === 1;

  return (
    <div
      data-page-idx={pIdx}
      data-page-line-start={pageLineStart}
      data-page-line-end={pageLineEnd}
      style={{
        width: `${scaledPageW}px`,
        height: `${scaledPageH}px`,
        flex: "none",
        contentVisibility: "auto",
        containIntrinsicSize: `${scaledPageW}px ${scaledPageH}px`,
        boxShadow: pageShadow,
      }}
    >
      <div
        data-word-page-sheet="true"
        style={{
          width: `${pageWidthPx}px`,
          height: `${pageHeightPx}px`,
          backgroundColor: hasCustomPaperBg ? paperBgColor.trim() : undefined,
          transform: `scale(${zoom})`,
          transformOrigin: "top left",
          contain: "layout style paint",
        }}
        className={`relative overflow-hidden ring-1 ${
          darkPaper
            ? "bg-(--pagella-paper-dark) text-zinc-100 ring-(--pagella-paper-ring-dark)"
            : "bg-(--pagella-paper-light) text-zinc-900 ring-(--pagella-paper-ring-light)"
        }`}
      >
        {/* Subtle Word Corner Margin Crop Marks */}
        <CropMarks top={padTop} bottom={padBottom} left={padLeft} right={padRight} darkPaper={darkPaper} />

        {/* Header inside top margin area */}
        {!hideFirstHF && header_footer.show_header && headerResolved && (
          <div
            style={{
              position: "absolute",
              top: `${Math.max(12, padTop - 28)}px`,
              left: `${padLeft}px`,
              width: `${contentWidthPx}px`,
            }}
            className={`${headerAlignClass} text-[11px] pb-1 border-b truncate ${
              darkPaper
                ? "text-zinc-500 border-zinc-700/70"
                : "text-zinc-400 border-zinc-200"
            }`}
          >
            {headerResolved}
          </div>
        )}

        {/* Main Page Body Content Box — exact pixel-identical width & height as measureRef */}
        <WordPageBody
          pageBlocks={pageBlocks}
          scrollable={bodyScrollable}
          rules={rules}
          darkPaper={darkPaper}
          pageActiveSourceLine={pageActiveSourceLine}
          resolvedImages={resolvedImages}
          onImageLoaded={onImageLoaded}
          padTop={padTop}
          padLeft={padLeft}
          contentWidthPx={contentWidthPx}
          contentMaxHeightPx={contentMaxHeightPx}
        />

        {/* Footer & Sequential Page Number inside bottom margin area */}
        {!hideFirstHF && (header_footer.show_footer || header_footer.show_page_number) && (
          <div
            style={{
              position: "absolute",
              bottom: `${Math.max(10, Math.round(padBottom * 0.36))}px`,
              left: `${padLeft}px`,
              right: `${padRight}px`,
            }}
            className={`${pageNumAlignClass} text-[11.5px] font-medium select-none ${
              darkPaper ? "text-zinc-400" : "text-zinc-500"
            }`}
          >
            {header_footer.show_footer && header_footer.footer_text && (
              <span className="mr-3">{header_footer.footer_text}</span>
            )}
            {header_footer.show_page_number && (
              <span>{pageNumText}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

/**
 * Memoized paginated document sheets:
 * - Measures unzoomed CSS layout heights (`offsetHeight` + exact collapsed vertical margins)
 *   outside the CSS-zoomed wrapper so zoom level never distorts page breaks.
 * - Caches measured block heights and paragraph-split prefix heights per layout environment
 *   so typing in a long document only measures edited blocks instead of re-measuring every page.
 * - Splits long paragraphs across pages at safe word/CJK boundaries just like Microsoft Word,
 *   eliminating large trailing blank gaps at the bottom of pages.
 */
const PaginatedWordSheets = React.memo<{
  rules: MdToWordRules;
  sourceMarkdown?: string;
  docPath?: string;
  workspaceFolders?: string[];
  visible: boolean;
  ownerDocument: Document;
  fileName: string;
  referenceProvider?: ReferenceProvider | null;
  paperTheme: "light" | "dark";
  paperBgColor: string;
  viewportWidth: number;
  zoom: number;
  activeSourceLine: number | null;
  onStatsChange?: (stats: PreviewRenderStats) => void;
}>(({ rules, sourceMarkdown, docPath = "", workspaceFolders = [], visible, ownerDocument, fileName, referenceProvider, paperTheme, paperBgColor, viewportWidth, zoom, activeSourceLine, onStatsChange }) => {
  const { t: tr, locale } = useI18n();
  const hasCustomPaperBg = Boolean(paperBgColor && paperBgColor.trim() && !isTransparentColor(paperBgColor));
  const darkPaper = hasCustomPaperBg ? isDarkHexColor(paperBgColor) : paperTheme === "dark";
  const { page, fonts, body, header_footer } = rules;
  const fontStack = `"${fonts.en_font}", "${fonts.cn_font}", "Microsoft YaHei", sans-serif`;
  const monoStack = `"${fonts.mono_font}", Consolas, monospace`;

  // Exact paper dimensions in px (34.3 px/cm => A4 21.0x29.7cm = 720x1018px)
  const cmToPx = 34.3;
  const dimsCm =
    page.size === "Letter"
      ? [21.59, 27.94]
      : page.size === "B5"
      ? [17.6, 25.0]
      : [21.0, 29.7];
  const rawW = page.orientation === "landscape" ? Math.max(...dimsCm) : Math.min(...dimsCm);
  const rawH = page.orientation === "landscape" ? Math.min(...dimsCm) : Math.max(...dimsCm);

  const pageWidthPx = Math.round(rawW * cmToPx);
  const pageHeightPx = Math.round(rawH * cmToPx);
  const padTop = Math.max(28, Math.round(page.margin_top_cm * cmToPx));
  const padBottom = Math.max(28, Math.round(page.margin_bottom_cm * cmToPx));
  const padLeft = Math.max(28, Math.round(page.margin_left_cm * cmToPx));
  const padRight = Math.max(28, Math.round(page.margin_right_cm * cmToPx));
  const contentWidthPx = Math.max(220, pageWidthPx - padLeft - padRight);
  const contentMaxHeightPx = Math.max(240, pageHeightPx - padTop - padBottom);

  const effectiveMd = sourceMarkdown && sourceMarkdown.trim()
    ? sourceMarkdown
    : (locale === "en" ? SAMPLE_PREVIEW_MD_EN : SAMPLE_PREVIEW_MD);
  const blocks = useMemo(() => {
    const parsed = parseMarkdownForPreview(effectiveMd, rules, referenceProvider);
    const section = fileName.match(/^(\d+\.\d+)[_ -]+(.+)$/);
    if (sourceMarkdown && rules.heading_auto_number && section &&
        !parsed.some(b=>b.kind==="heading" && b.level===2)) {
      parsed.unshift({kind:"heading",level:2,text:section[2],numPrefix:section[1]+" ",
        lineStart:0,lineEnd:0,pageBreakBefore:false});
    }
    return parsed;
  }, [effectiveMd, rules, fileName, sourceMarkdown, referenceProvider]);

  const [resolvedImageBlobs, setResolvedImageBlobs] = useState<Record<string, Blob>>({});
  const [resolvedImages, setResolvedImages] = useState<Record<string, string>>({});
  const previewImageUrls = useRef(new Map<Blob, string>());
  const [imgLoadTick, setImgLoadTick] = useState(0);
  const imgRefsKey = useMemo(() => extractImageRefsFromMarkdown(effectiveMd).join("\n"), [effectiveMd]);

  useEffect(() => {
    if (!visible) return;
    const refs = imgRefsKey ? imgRefsKey.split("\n") : [];
    if (refs.length === 0) {
      setResolvedImageBlobs((previous) => Object.keys(previous).length ? {} : previous);
      return;
    }

    const loadedAssets = new Map<string, ResolvedImageAsset>();
    let cancelled = false;
    let checking = false;
    let timer: number | undefined;
    const refresh = async () => {
      window.clearTimeout(timer);
      if (checking || ownerDocument.hidden) return;
      checking = true;
      const loaded: Record<string, Blob> = {};
      for (const raw of refs) {
        const asset = await resolveAndLoadImage(raw, docPath, workspaceFolders, {
          retryMissing: true,
          previousAsset: loadedAssets.get(raw),
        });
        if (cancelled) return;
        if (asset) {
          loadedAssets.set(raw, asset);
          loaded[raw] = asset.blob;
        } else {
          loadedAssets.delete(raw);
        }
      }
      setResolvedImageBlobs((previous) => {
        const keys = Object.keys(loaded);
        return keys.length === Object.keys(previous).length && keys.every((key) => previous[key] === loaded[key])
          ? previous
          : loaded;
      });
      checking = false;
      if (!ownerDocument.hidden) timer = window.setTimeout(refresh, IMAGE_REFRESH_MS);
    };
    const onVisibilityChange = () => { void refresh(); };
    ownerDocument.addEventListener("visibilitychange", onVisibilityChange);
    void refresh();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ownerDocument.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [imgRefsKey, docPath, workspaceFolders, visible, ownerDocument]);

  useLayoutEffect(() => {
    const urls = previewImageUrls.current;
    const nextUrls = new Map<Blob, string>();
    const images: Record<string, string> = {};
    for (const [reference, blob] of Object.entries(resolvedImageBlobs)) {
      const url = nextUrls.get(blob) ?? urls.get(blob) ?? URL.createObjectURL(blob);
      nextUrls.set(blob, url);
      images[reference] = url;
    }
    for (const [blob, url] of urls) {
      if (!nextUrls.has(blob)) URL.revokeObjectURL(url);
    }
    previewImageUrls.current = nextUrls;
    setResolvedImages(images);
  }, [resolvedImageBlobs]);

  useLayoutEffect(() => () => {
    for (const url of previewImageUrls.current.values()) URL.revokeObjectURL(url);
    previewImageUrls.current.clear();
  }, []);

  const handleImageLoaded = useCallback(() => {
    setImgLoadTick((t) => t + 1);
  }, []);

  const measureRef = useRef<HTMLDivElement>(null);
  const scratchPRef = useRef<HTMLParagraphElement>(null);
  const [pages, setPages] = useState<PreviewPage[]>([{ blocks: [], scrollable: false }]);
  const [renderedLimit, setRenderedLimit] = useState(PAGE_RENDER_BATCH_SIZE);
  const [measurementProgress, setMeasurementProgress] = useState({ signature: -1, offset: 0 });
  const measuredBlocksRef = useRef<{
    signature: number;
    metrics: Map<string, { value: CachedBlockMetrics; cacheable: boolean }>;
  }>({ signature: -1, metrics: new Map() });
  const [layoutError, setLayoutError] = useState<{ signature: number; error: unknown }>();
  const layoutEnvVersionRef = useRef(0);
  const layoutEnvVersion = useMemo(() => {
    layoutEnvVersionRef.current += 1;
    return layoutEnvVersionRef.current;
  }, [
    imgLoadTick,
    contentWidthPx,
    contentMaxHeightPx,
    rules,
    body.font_size_pt,
    body.line_spacing,
    body.first_line_indent_chars,
    body.align,
    monoStack,
    fontStack,
  ]);
  const metricsCacheRef = useRef<{
    envVersion: number;
    blocks: Map<string, CachedBlockMetrics>;
    paraSplits: Map<string, number>;
  }>({
    envVersion: -1,
    blocks: new Map(),
    paraSplits: new Map(),
  });
  const blockKeys = useMemo(
    () =>
      blocks.map((blk, i) =>
        getBlockMeasureKey(blk, resolvedImages, i > 0 && blocks[i - 1]?.kind === "table_caption")
      ),
    [blocks, resolvedImages]
  );
  const measureSigRef = useRef(0);
  const measureSig = useMemo(() => {
    measureSigRef.current += 1;
    return measureSigRef.current;
  }, [blocks, blockKeys, layoutEnvVersion]);
  const [measuredSig, setMeasuredSig] = useState(-1);
  const showMeasure = measuredSig !== measureSig;

  // Determine which blocks actually need offscreen DOM measurement in this pass.
  // When only text changed (layoutEnvVersion unchanged), unchanged blocks hit cache.
  const unmeasuredIndices = useMemo(() => {
    if (!showMeasure) return [] as number[];
    const cache = metricsCacheRef.current;
    const validBlocks = cache.envVersion === layoutEnvVersion ? cache.blocks : null;
    const missing: number[] = [];
    const queuedKeys = new Set<string>();
    for (let i = 0; i < blocks.length; i++) {
      const k = blockKeys[i];
      if (validBlocks?.has(k) || queuedKeys.has(k)) continue;
      queuedKeys.add(k);
      missing.push(i);
    }
    return missing;
  }, [showMeasure, blocks, blockKeys, layoutEnvVersion]);

  const measurementOffset = measurementProgress.signature === measureSig ? measurementProgress.offset : 0;
  const measurementBatch = useMemo(
    () => unmeasuredIndices.slice(measurementOffset, measurementOffset + MEASUREMENT_BATCH_SIZE),
    [unmeasuredIndices, measurementOffset],
  );

  // Bound offscreen DOM work per frame while retaining measured heights across batches.
  useLayoutEffect(() => {
    if (!visible || !showMeasure) return;
    const frameWindow = ownerDocument.defaultView ?? window;

    let cache = metricsCacheRef.current;
    if (cache.envVersion !== layoutEnvVersion) {
      cache = {
        envVersion: layoutEnvVersion,
        blocks: new Map(),
        paraSplits: new Map(),
      };
      metricsCacheRef.current = cache;
    }

    const container = measureRef.current;
    const scratchP = scratchPRef.current;
    if (!container || !scratchP) return;
    if (measuredBlocksRef.current.signature !== measureSig) {
      measuredBlocksRef.current = { signature: measureSig, metrics: new Map() };
    }
    const measuredThisPass = measuredBlocksRef.current.metrics;
    const bodyFontPx = body.font_size_pt * 1.25;
    const lineHeightPx = Math.max(14, bodyFontPx * body.line_spacing);
    const indentCss =
      body.first_line_indent_chars > 0 && body.align !== "center" && body.align !== "right"
        ? `${body.first_line_indent_chars}em`
        : "0";
    // Reserve 16px bottom cushion so descenders/subscripts never clip at any CSS zoom percentage
    const safeMaxHeightPx = Math.max(200, contentMaxHeightPx - 16);

    // Harvest metrics for newly-mounted uncached blocks
    if (measurementBatch.length > 0) {
      const children = Array.from(container.children) as HTMLElement[];
      for (let k = 0; k < measurementBatch.length; k++) {
        const idx = measurementBatch[k];
        const child = children[k];
        const blk = blocks[idx];
        const blkKey = blockKeys[idx];
        if (!blk || !child) continue;

        const style = frameWindow.getComputedStyle(child);
        const mt = parseFloat(style.marginTop) || 0;
        const mb = parseFloat(style.marginBottom) || 0;
        const h = child.getBoundingClientRect().height;
        const metrics: CachedBlockMetrics = { mt, mb, h };

        if (blk.kind === "table" && child instanceof HTMLTableElement) {
          metrics.tableHeaderHeight = child.tHead?.getBoundingClientRect().height || 0;
          const bodyRowNodes = Array.from(child.tBodies[0]?.rows || []);
          metrics.tableRowHeights = bodyRowNodes.map(
            (rowEl) => rowEl.getBoundingClientRect().height || lineHeightPx
          );
        } else if (blk.kind === "figure_group" && child instanceof HTMLTableElement) {
          metrics.figureSectionHeights = Array.from(child.tBodies, (section) =>
            section.getBoundingClientRect().height
          );
        } else if ((blk.kind === "ul" || blk.kind === "ol") && blk.items.length > 2) {
          const liNodes = Array.from(child.children) as HTMLElement[];
          metrics.listItemHeights = liNodes.map((li) => li.getBoundingClientRect().height);
        }

        // Unloaded images can be measured provisionally but must be remeasured on load.
        const cacheable = (blk.kind !== "image" && blk.kind !== "figure_group") ||
          Array.from(child.querySelectorAll("img")).every((img) => img.complete && img.naturalHeight > 0);
        measuredThisPass.set(blkKey, { value: metrics, cacheable });
      }
    }

    const nextOffset = measurementOffset + measurementBatch.length;
    if (nextOffset < unmeasuredIndices.length) {
      const frame = frameWindow.requestAnimationFrame(() => {
        setMeasurementProgress({ signature: measureSig, offset: nextOffset });
      });
      return () => frameWindow.cancelAnimationFrame(frame);
    }

    const mathCfgForMeasure = {
      inline_enabled: true,
      font: "Cambria Math",
      ...(rules.math || {}),
    };
    const measureMathOpts: InlineMathRenderOpts = {
      inlineEnabled: mathCfgForMeasure.inline_enabled,
      font: mathCfgForMeasure.font,
    };

    const measureParagraphHeight = (text: string, continued: boolean, splitNext = false): number => {
      const pKey = `${continued ? 1 : 0}:${splitNext ? 1 : 0}:${text}`;
      const hit = cache.paraSplits.get(pKey);
      if (hit !== undefined) return hit;
      scratchP.style.fontFamily = fontStack;
      scratchP.style.textIndent = continued ? "0" : indentCss;
      scratchP.style.marginBottom = "0px";
      scratchP.style.textAlignLast = splitNext && body.align === "justify" ? "justify" : "";
      scratchP.innerHTML = renderInlineHtml(text, monoStack, measureMathOpts);
      const measured = scratchP.getBoundingClientRect().height;
      if (cache.paraSplits.size >= 2000) {
        const oldest = cache.paraSplits.keys().next().value;
        if (oldest !== undefined) cache.paraSplits.delete(oldest);
      }
      cache.paraSplits.set(pKey, measured);
      return measured;
    };

    const resultPages: PreviewPage[] = [];
    let currentPage: PreviewBlock[] = [];
    let usedHeight = 0;
    let prevMb = 0;

    const flushPage = () => {
      if (currentPage.length > 0) {
        resultPages.push({ blocks: currentPage, scrollable: usedHeight > contentMaxHeightPx });
        currentPage = [];
        usedHeight = 0;
        prevMb = 0;
      }
    };

    const pushWholeBlock = (blk: PreviewBlock, mt: number, h: number, mb: number) => {
      if (currentPage.length === 0) {
        currentPage.push(blk);
        usedHeight = mt + h;
        prevMb = mb;
      } else {
        const gap = Math.max(prevMb, mt);
        currentPage.push(blk);
        usedHeight += gap + h;
        prevMb = mb;
      }
    };

    /** Flow a paragraph block across pages cleanly line-by-line when it overflows remaining height. */
    const placeParagraph = function* (
      text: string,
      continued: boolean,
      initialH: number,
      mb: number,
      lineStart: number,
      lineEnd: number
    ) {
      const points = findSafeSplitPoints(text);
      points.push(text.length);
      let offset = 0;
      let firstPoint = 0;
      let isCont = continued;
      let height = initialH;

      // Each pass consumes text or moves it from a nonempty page to an empty one.
      while (offset < text.length) {
        yield;
        const gap = currentPage.length === 0 ? 0 : prevMb;
        const remaining = safeMaxHeightPx - usedHeight - gap;

        if (height <= remaining) {
          pushWholeBlock(
            { kind: "p", text: text.slice(offset), continued: isCont, splitNext: false, lineStart, lineEnd },
            0, height, mb
          );
          return;
        }

        if (remaining >= lineHeightPx * 1.8) {
          // Probe progressively larger prefixes before binary-searching the first
          // overflow. This avoids laying out the entire remaining paragraph per page.
          let lo = firstPoint;
          let hi = firstPoint;
          let step = 1;
          let best = -1;
          let bestHeight = 0;
          const measurePrefix = (index: number) => measureParagraphHeight(
            text.slice(offset, points[index]).trimEnd(), isCont, points[index] < text.length
          );
          while (true) {
            const measured = measurePrefix(hi);
            if (measured > remaining) break;
            best = hi;
            bestHeight = measured;
            if (hi === points.length - 1) break;
            lo = hi + 1;
            hi = Math.min(hi + step, points.length - 1);
            step *= 2;
          }
          let right = hi - 1;
          while (lo <= right && best !== points.length - 1) {
            const mid = Math.floor((lo + right) / 2);
            const measured = measurePrefix(mid);
            if (measured <= remaining) {
              best = mid;
              bestHeight = measured;
              lo = mid + 1;
            } else {
              right = mid - 1;
            }
          }

          if (best >= firstPoint) {
            const split = points[best];
            const head = text.slice(offset, split).trimEnd();
            if (head) {
              let next = split;
              while (next < text.length && /\s/.test(text[next])) next++;
              const hasMore = next < text.length;
              pushWholeBlock(
                { kind: "p", text: head, continued: isCont, splitNext: hasMore, lineStart, lineEnd },
                0, bestHeight, hasMore ? 0 : mb
              );
              if (!hasMore) return;
              flushPage();
              offset = next;
              firstPoint = best + 1;
              while (points[firstPoint] <= offset) firstPoint++;
              isCont = true;
              height = Infinity;
              continue;
            }
          }
        }

        if (currentPage.length > 0) {
          flushPage();
        } else {
          const rest = text.slice(offset);
          // An indivisible span can overflow the page body, which then scrolls.
          const actualHeight = Number.isFinite(height) ? height : measureParagraphHeight(rest, isCont);
          pushWholeBlock(
            { kind: "p", text: rest, continued: isCont, splitNext: false, lineStart, lineEnd },
            0, actualHeight, mb
          );
          return;
        }
      }
    };

    /**
     * Flow a table row-by-row across pages. Each continuation repeats the
     * header row, just like Word, so rows are never clipped by the page body.
     */
    const placeTable = function* (
      blk: Extract<PreviewBlock, { kind: "table" }>,
      headerHeight: number,
      rowHeights: number[],
      mt: number,
      mb: number
    ) {
      const totalRows = blk.rows.length;
      if (totalRows === 0) return;

      let start = 0;
      // An empty page always takes at least one row, including oversized rows.
      while (start < totalRows) {
        yield;
        const isFirstFragment = start === 0;
        const fragmentMt = isFirstFragment ? mt : 0;
        const gap = currentPage.length === 0 ? fragmentMt : Math.max(prevMb, fragmentMt);
        const remaining = safeMaxHeightPx - usedHeight - gap;

        let accH = headerHeight;
        let take = 0;
        for (let k = start; k < totalRows; k++) {
          const rowH = rowHeights[k] ?? lineHeightPx;
          if (accH + rowH <= remaining) {
            accH += rowH;
            take++;
          } else {
            break;
          }
        }

        if (take === 0) {
          if (currentPage.length > 0) {
            flushPage();
            continue;
          }
          // Keep an indivisible row on its own page, with scrolling if it overflows.
          take = 1;
          accH = headerHeight + (rowHeights[start] ?? lineHeightPx);
        }

        const rows = blk.rows.slice(start, start + take);
        const rowLines = blk.rowLines.slice(start, start + take);
        const hasMore = start + take < totalRows;
        const fragment: Extract<PreviewBlock, { kind: "table" }> = {
          ...blk,
          rows,
          rowLines,
          continued: Boolean(blk.continued || start > 0),
          hasMore,
          lineStart: isFirstFragment ? blk.lineStart : rowLines[0] ?? blk.lineStart,
          lineEnd: rowLines[rowLines.length - 1] ?? blk.lineEnd,
        };
        pushWholeBlock(fragment, fragmentMt, accH, hasMore ? 0 : mb);
        start += take;
        if (hasMore) flushPage();
      }
    };

    function* paginate() {
      for (let idx = 0; idx < blocks.length; idx++) {
        yield;
        const blk = blocks[idx];
        if (!blk) continue;
        const blkKey = blockKeys[idx];
        const metrics = measuredThisPass.get(blkKey)?.value ?? cache.blocks.get(blkKey);
        if (!metrics) throw new Error(`Missing preview measurement for block ${idx + 1}`);

        const { mt, mb, h } = metrics;

        const forceBreak = blk.kind === "heading" && blk.pageBreakBefore;
        if (forceBreak && currentPage.length > 0) {
          flushPage();
        }

        const gap = currentPage.length === 0 ? mt : Math.max(prevMb, mt);
        const fits = usedHeight + gap + h <= safeMaxHeightPx;

        // Keep headings and table captions together with following content near page bottom
        if ((blk.kind === "heading" || blk.kind === "table_caption") && fits && currentPage.length > 0) {
          const afterRem = safeMaxHeightPx - (usedHeight + gap + h + mb);
          if (afterRem < lineHeightPx * 2.1) {
            flushPage();
            pushWholeBlock(blk, mt, h, mb);
            continue;
          }
        }

        if (fits) {
          pushWholeBlock(blk, mt, h, mb);
          continue;
        }

        if (blk.kind === "p") {
          yield* placeParagraph(blk.text, false, h, mb, blk.lineStart, blk.lineEnd);
          continue;
        }

        if (blk.kind === "table" && blk.rows.length > 0 && metrics.tableRowHeights) {
          yield* placeTable(blk, metrics.tableHeaderHeight || 0, metrics.tableRowHeights, mt, mb);
          continue;
        }

        if (blk.kind === "figure_group" && metrics.figureSectionHeights) {
          const heights = metrics.figureSectionHeights;
          let start = 0;
          while (start < heights.length) {
            yield;
            const fragmentMt = start === 0 ? mt : 0;
            const gap = currentPage.length ? Math.max(prevMb, fragmentMt) : fragmentMt;
            const available = safeMaxHeightPx - usedHeight - gap;
            let end = start;
            let height = 0;
            while (end < heights.length && height + heights[end] <= available) {
              height += heights[end++];
            }
            if (end === start) {
              if (currentPage.length) {
                flushPage();
                continue;
              }
              height = heights[end++];
            }
            const images = blk.images.slice(start * blk.columns, end * blk.columns);
            const total = end === heights.length ? blk.total : undefined;
            pushWholeBlock({
              ...blk, images, total, continued: start > 0,
              lineStart: images[0].lineStart,
              lineEnd: total?.line ?? images[images.length - 1].lineEnd,
            }, fragmentMt, height, total ? mb : 0);
            start = end;
            if (start < heights.length) flushPage();
          }
          continue;
        }

        // Split long lists between items if current page still has meaningful space
        if ((blk.kind === "ul" || blk.kind === "ol") && blk.items.length > 2 && metrics.listItemHeights) {
          const itemHeights = metrics.listItemHeights;
          let start = 0;
          while (start < blk.items.length) {
            yield;
            const curGap = currentPage.length === 0 ? mt : Math.max(prevMb, mt);
            const avail = safeMaxHeightPx - usedHeight - curGap;
            let accH = 0;
            let take = 0;
            for (let k = start; k < itemHeights.length; k++) {
              const lh = itemHeights[k] + (k > start ? 4 : 0);
              if (accH + lh <= avail) {
                accH += lh;
                take++;
              } else {
                break;
              }
            }
            if (take === 0) {
              if (currentPage.length > 0) {
                flushPage();
                continue;
              }
              take = 1;
              accH = itemHeights[start] ?? lineHeightPx;
            }
            const sliceItems = blk.items.slice(start, start + take);
            const sliceLines = blk.itemLines.slice(start, start + take);
            const sStart = sliceLines[0] ?? blk.lineStart;
            const sEnd = sliceLines[sliceLines.length - 1] ?? blk.lineEnd;
            const subBlk: PreviewBlock =
              blk.kind === "ol"
                ? { kind: "ol", items: sliceItems, itemLines: sliceLines, startIndex: start + 1, lineStart: sStart, lineEnd: sEnd }
                : { kind: "ul", items: sliceItems, itemLines: sliceLines, lineStart: sStart, lineEnd: sEnd };
            pushWholeBlock(subBlk, start === 0 ? mt : 0, accH, start + take >= blk.items.length ? mb : 0);
            start += take;
            if (start < blk.items.length) flushPage();
          }
          continue;
        }

        // Non-splittable block (table, quote, etc.): move to next page if current isn't empty
        if (currentPage.length > 0) {
          flushPage();
        }
        pushWholeBlock(blk, mt, h, mb);
      }
      flushPage();
    }

    const pagination = paginate();
    let frame = 0;
    const advancePagination = () => {
      try {
        const deadline = performance.now() + PAGINATION_FRAME_BUDGET_MS;
        do {
          if (pagination.next().done) {
            // Keep the full pass available until pagination completes, even if the
            // reusable cache would evict some of its metrics.
            for (const [key, { value, cacheable }] of measuredThisPass) {
              if (!cacheable) continue;
              if (cache.blocks.size >= 2000) {
                const oldest = cache.blocks.keys().next().value;
                if (oldest !== undefined) cache.blocks.delete(oldest);
              }
              cache.blocks.set(key, value);
            }
            measuredThisPass.clear();
            const nextPages = resultPages.length ? resultPages : [{ blocks: [], scrollable: false }];
            setPages((previous) => reuseUnchangedPages(previous, nextPages, resolvedImages));
            setMeasuredSig(measureSig);
            return;
          }
        } while (performance.now() < deadline);
        frame = frameWindow.requestAnimationFrame(advancePagination);
      } catch (error) {
        setLayoutError({ signature: measureSig, error });
      }
    };
    advancePagination();
    return () => frameWindow.cancelAnimationFrame(frame);
  }, [visible, ownerDocument, showMeasure, measureSig, blocks, blockKeys, unmeasuredIndices, measurementBatch, measurementOffset, layoutEnvVersion, contentMaxHeightPx, rules, body.font_size_pt, body.line_spacing, body.first_line_indent_chars, body.align, monoStack, fontStack, resolvedImages]);

  const headerResolved = (header_footer.header_text || "")
    .replace("{title}", fileName)
    .replace("{filename}", fileName)
    .replace("{date}", new Date().toISOString().slice(0, 10));

  const formatPageNum = (pageNum: number, total: number) => {
    if (header_footer.page_number_format === "of_total") {
      return tr("mord.preview.pageOfTotal", { page: pageNum, total });
    }
    if (header_footer.page_number_format === "dash") {
      return `— ${pageNum} —`;
    }
    return String(pageNum);
  };

  const totalPages = pages.length;
  const mountedPageCount = Math.min(renderedLimit, totalPages);
  const isPaginating = showMeasure || mountedPageCount < totalPages;
  useEffect(() => {
    if (!visible) return;
    const frameWindow = ownerDocument.defaultView ?? window;
    const nextLimit = Math.max(PAGE_RENDER_BATCH_SIZE, Math.min(mountedPageCount + PAGE_RENDER_BATCH_SIZE, totalPages));
    if (nextLimit === renderedLimit) return;
    const frame = frameWindow.requestAnimationFrame(() => setRenderedLimit(nextLimit));
    return () => frameWindow.cancelAnimationFrame(frame);
  }, [visible, ownerDocument, mountedPageCount, totalPages, renderedLimit]);
  const contentStats = useMemo(() => countPreviewBlocks(blocks), [blocks]);
  const onStatsChangeRef = useRef(onStatsChange);
  onStatsChangeRef.current = onStatsChange;
  useEffect(() => {
    // Wait until the current blocks have completed their pagination measurement so
    // the page count and text counts always describe the same rendered revision.
    if (!visible || isPaginating) return;
    onStatsChangeRef.current?.({
      pages: totalPages,
      words: contentStats.words,
      images: contentStats.images,
      tables: contentStats.tables,
      formulas: contentStats.formulas,
    });
  }, [visible, isPaginating, totalPages, contentStats, docPath, onStatsChange]);
  // Auto multi-page layout just like Microsoft Word: split into 2/3/N columns when zoomed out enough
  const availViewportW = Math.max(240, (viewportWidth || 800) - 48);
  const scaledPageW = pageWidthPx * zoom;
  const scaledPageH = pageHeightPx * zoom;
  const scaledGapW = 20 * zoom;
  const maxFittingCols = Math.max(
    1,
    Math.floor((availViewportW + scaledGapW) / Math.max(80, scaledPageW + scaledGapW))
  );
  const gridCols = rules.multiPagePreview !== false && zoom <= 0.7
    ? Math.max(1, Math.min(totalPages, maxFittingCols)) : 1;

  // The shadow lives on the unscaled page slot, not on the transformed sheet.
  // The sheet's transform scales a box-shadow down at low zoom (and its
  // content-visibility paint containment clipped it), which made the paper look
  // nearly flat while zoomed out. Keeping it on the slot gives every page a
  // consistent, slightly deeper lift at any zoom. The tighter variant avoids a
  // heavy overlap when several pages sit side by side.
  const pageShadow =
    gridCols > 1
      ? darkPaper
        ? "0 4px 12px -2px rgba(0, 0, 0, 0.50), 0 1px 4px -1px rgba(0, 0, 0, 0.36)"
        : "0 3px 10px -2px rgba(24, 24, 27, 0.12), 0 1px 4px -1px rgba(24, 24, 27, 0.09)"
      : darkPaper
        ? "0 8px 22px -2px rgba(0, 0, 0, 0.60), 0 2px 7px -1px rgba(0, 0, 0, 0.42)"
        : "0 5px 16px -2px rgba(24, 24, 27, 0.13), 0 1px 4px -1px rgba(24, 24, 27, 0.10)";

  const headerAlignClass =
    header_footer.header_align === "left"
      ? "text-left"
      : header_footer.header_align === "center"
      ? "text-center"
      : "text-right";
  const pageNumAlignClass =
    header_footer.page_number_align === "left"
      ? "text-left"
      : header_footer.page_number_align === "right"
      ? "text-right"
      : "text-center";

  // Mount only the uncached blocks in the current measurement batch.
  const measureNodes = useMemo(
    () =>
      visible && showMeasure
        ? measurementBatch.map((idx) =>
            renderSingleBlock(
              blocks[idx],
              idx,
              rules,
              false,
              null,
              false,
              resolvedImages,
              handleImageLoaded,
              idx > 0 ? blocks[idx - 1] : undefined
            )
          )
        : null,
    [visible, showMeasure, measurementBatch, blocks, rules, resolvedImages, handleImageLoaded]
  );

  // Precompute page line bounds once per pagination pass so cursor movement only re-renders the active page(s).
  const pageRanges = useMemo(
    () =>
      pages.map(({ blocks: pageBlocks }) => {
        if (pageBlocks.length === 0) return { start: 0, end: 0 };
        let start = pageBlocks[0].lineStart;
        let end = pageBlocks[0].lineEnd;
        for (let bi = 1; bi < pageBlocks.length; bi++) {
          if (pageBlocks[bi].lineStart < start) start = pageBlocks[bi].lineStart;
          if (pageBlocks[bi].lineEnd > end) end = pageBlocks[bi].lineEnd;
        }
        return { start, end };
      }),
    [pages]
  );

  // Each sheet is laid out at 100% and visually scaled inside a fixed-size viewport.
  // Using transform (instead of CSS zoom) keeps line wrapping identical at every zoom
  // level to the unzoomed height measurement, so a zoomed page can never grow a clipped tail line.
  const renderedPageCards = pages.slice(0, mountedPageCount).map(({ blocks: pageBlocks, scrollable }, pIdx) => {
    const pageNum = pIdx + 1;
    const range = pageRanges[pIdx] || { start: 0, end: 0 };
    const pageActiveSourceLine =
      activeSourceLine !== null &&
      pageBlocks.length > 0 &&
      activeSourceLine >= range.start &&
      activeSourceLine <= range.end
        ? activeSourceLine
        : null;

    return (
      <WordPageSheet
        key={pIdx}
        pIdx={pIdx}
        pageNum={pageNum}
        pageBlocks={pageBlocks}
        bodyScrollable={scrollable}
        pageLineStart={range.start}
        pageLineEnd={range.end}
        pageActiveSourceLine={pageActiveSourceLine}
        rules={rules}
        darkPaper={darkPaper}
        hasCustomPaperBg={hasCustomPaperBg}
        paperBgColor={paperBgColor}
        resolvedImages={resolvedImages}
        onImageLoaded={handleImageLoaded}
        pageWidthPx={pageWidthPx}
        pageHeightPx={pageHeightPx}
        padTop={padTop}
        padBottom={padBottom}
        padLeft={padLeft}
        padRight={padRight}
        contentWidthPx={contentWidthPx}
        contentMaxHeightPx={contentMaxHeightPx}
        headerResolved={headerResolved}
        headerAlignClass={headerAlignClass}
        pageNumAlignClass={pageNumAlignClass}
        pageNumText={formatPageNum(pageNum, totalPages)}
        zoom={zoom}
        scaledPageW={scaledPageW}
        scaledPageH={scaledPageH}
        pageShadow={pageShadow}
      />
    );
  });

  if (layoutError?.signature === measureSig) throw layoutError.error;

  return (
    <div
      style={{ fontFamily: fontStack }}
      className="relative flex flex-col items-center"
      data-word-preview-root="true"
      data-word-total-pages={totalPages}
      aria-busy={isPaginating}
    >
      {isPaginating && <div role="status" className="py-2 text-xs text-(--text-secondary)">{tr("mord.preview.paginating")}</div>}
      {visible && showMeasure && (
        <div
          aria-hidden="true"
          style={{
            position: "fixed",
            top: 0,
            left: "-99999px",
            width: `${contentWidthPx}px`,
            visibility: "hidden",
            pointerEvents: "none",
            contain: "layout style",
            fontFamily: fontStack,
          }}
        >
          <div ref={measureRef} className="flow-root">
            {measureNodes}
          </div>
          <p
            ref={scratchPRef}
            style={{
              fontSize: `${(body.font_size_pt * 1.25).toFixed(1)}px`,
              lineHeight: body.line_spacing,
              textAlign: body.align,
              margin: 0,
            }}
          />
        </div>
      )}

      {/* Single GPU-compositable layer scaled during live sidebar/pane resize */}
      <div
        data-word-zoom-layer="true"
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${gridCols}, ${scaledPageW}px)`,
          gap: `${scaledGapW}px`,
          justifyContent: "center",
          transformOrigin: "top center",
        }}
      >
        {renderedPageCards}
      </div>
    </div>
  );
});

export const WordLivePreview: React.FC<WordLivePreviewProps> = React.memo(
  ({
    rules,
    sourceMarkdown,
    docPath = "",
    workspaceFolders = [],
    visible = true,
    ownerDocument = document,
    fileName,
    referenceProvider = null,
    zoom = 1,
    paperTheme = "light",
    paperBgColor = "",
    viewportWidth = 800,
    activeSourceLine = null,
    onStatsChange,
  }) => {
    const { t: tr } = useI18n();
    const resolvedFileName = fileName ?? tr("mord.preview.sampleFileName");
    return (
      <div data-word-zoom-stage="true" className="inline-flex flex-col items-center min-w-full py-3">
        <PaginatedWordSheets
          rules={rules}
          sourceMarkdown={sourceMarkdown}
          docPath={docPath}
          workspaceFolders={workspaceFolders}
          visible={visible}
          ownerDocument={ownerDocument}
          fileName={resolvedFileName}
          referenceProvider={referenceProvider}
          paperTheme={paperTheme}
          paperBgColor={paperBgColor}
          viewportWidth={viewportWidth}
          zoom={zoom}
          activeSourceLine={activeSourceLine}
          onStatsChange={onStatsChange}
        />
      </div>
    );
  }
);
