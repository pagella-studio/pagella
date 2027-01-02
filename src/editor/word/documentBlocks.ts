import { bibliographyEntry } from "./bibliography";
import { headingLabel } from "./headingLabel";
import type { MdToWordRules } from "../../types";
import { standaloneMarkdownImage } from "../../utils/workspaceImages";
import { stripHtmlCommentsPreserveLayout } from "../../utils/markdownComments";
import { parseFigureColsComment } from "../../utils/figureLayout";
import type { PluginReferenceSyntax, ReferenceProvider } from "../../plugins/pluginManager";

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

const NO_REFERENCE_SYNTAX: PluginReferenceSyntax = {
  caption: () => null,
  normalize: (text) => text,
};

const blocksCache: Array<{
  md: string;
  rules: MdToWordRules;
  referenceProvider: ReferenceProvider | null | undefined;
  blocks: PreviewBlock[];
}> = [];

export function documentBlocks(
  md: string,
  rules: MdToWordRules,
  referenceProvider?: ReferenceProvider | null
): PreviewBlock[] {
  for (let idx = blocksCache.length - 1; idx >= 0; idx--) {
    const entry = blocksCache[idx];
    if (entry.md === md && entry.rules === rules && entry.referenceProvider === referenceProvider) {
      return entry.blocks;
    }
  }
  const fmMatch = md.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  const fmOffset = fmMatch ? fmMatch[0].split(/\r?\n/).length - 1 : 0;
  const rawBody = fmMatch ? md.slice(fmMatch[0].length) : md;
  const rawLines = rawBody.split(/\r?\n/);
  const figureColsAbove = (bodyIndex: number): number | null => {
    if (bodyIndex <= 0) return null;
    const prev1 = parseFigureColsComment(rawLines[bodyIndex - 1] ?? "");
    if (prev1 !== null) return prev1;
    if (bodyIndex > 1 && (rawLines[bodyIndex - 1] ?? "").trim() === "") {
      return parseFigureColsComment(rawLines[bodyIndex - 2] ?? "");
    }
    return null;
  };
  const bodyWithoutComments = stripHtmlCommentsPreserveLayout(rawBody);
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
      const explicitCols = figureColsAbove(i);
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
            kind: "figure_group", images, columns: explicitCols ?? 2,
            total: {text: group.text, line: endLine}, lineStart: fmOffset + i, lineEnd: endLine,
          });
        } else {
          blocks.push(...images);
        }
        i = group.end + 1;
      } else if (explicitCols !== null && explicitCols >= 2) {
        const collected: Array<{ index: number; match: RegExpMatchArray }> = [{ index: i, match: mdImgMatch }];
        let j = i + 1;
        while (j < lines.length) {
          if (parseFigureColsComment(rawLines[j] ?? "") !== null) break;
          const nextTrim = lines[j].trim();
          if (!nextTrim) break;
          const nextImg = nextTrim.match(standaloneMarkdownImage);
          if (!nextImg) break;
          const nextCap = syntax.caption(lines[j]);
          if (nextCap?.groupNumber) break;
          collected.push({ index: j, match: nextImg });
          j++;
        }
        if (collected.length >= 2) {
          const images = collected.map(({ index, match }) => {
            const panelCaption = syntax.caption(lines[index]);
            const panelText = panelCaption?.panel
              ? `${panelCaption.panel} ${panelCaption.title}`.trim()
              : panelCaption?.text;
            return previewImage(match, index, panelText);
          });
          const endLine = fmOffset + collected[collected.length - 1].index;
          blocks.push({
            kind: "figure_group",
            images,
            columns: explicitCols,
            lineStart: fmOffset + i,
            lineEnd: endLine,
          });
          i = collected[collected.length - 1].index + 1;
        } else {
          const imgCaptionText = caption?.panel
            ? `${caption.panel} ${caption.title}`.trim()
            : caption?.text;
          blocks.push(previewImage(mdImgMatch, i, imgCaptionText));
          i++;
        }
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
      const { cleanTitle, numPrefix } = headingLabel(hm[2], lvl, counters, rules.heading_auto_number);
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

    const startLine = fmOffset + i;
    const entry = bibliographyEntry(raw, syntax);
    if (entry) {
      blocks.push({ kind: "p", text: entry.label + " " + entry.content, lineStart: startLine, lineEnd: startLine });
      i++;
      continue;
    }
    const pbuf: string[] = [s];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== "" && !syntax.caption(lines[i]) && !bibliographyEntry(lines[i], syntax) &&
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

  if (blocksCache.length >= 4) blocksCache.shift();
  blocksCache.push({ md, rules, referenceProvider, blocks });
  return blocks;
}
