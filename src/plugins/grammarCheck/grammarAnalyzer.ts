import { t } from "../../i18n/index.ts";
import { FIGURE_COLS_COMMENT, TABLE_SPANS_COMMENT } from "../../utils/markdownComments.ts";
import type { ReferenceTarget, ReferenceWarnings } from "../../utils/crossReferences";

export interface GrammarSettings {
  enableSyntaxCheck: boolean;
  enableForbiddenWords: boolean;
  forbiddenWords: string[];
}

export const DEFAULT_GRAMMAR_SETTINGS: GrammarSettings = {
  enableSyntaxCheck: true,
  enableForbiddenWords: true,
  forbiddenWords: [],
};

export interface GrammarDiagnostic {
  id: string;
  category: "syntax" | "forbidden";
  code: string;
  message: string;
  line: number; // 1-based
  from: number; // 0-based doc offset
  to: number;   // 0-based doc offset (to > from when possible)
  raw: string;
}

export interface GrammarAnalyzeInput {
  markdown: string;
  settings?: Partial<GrammarSettings>;
  referenceWarnings?: ReferenceWarnings;
  localTargets?: readonly ReferenceTarget[];
}

interface LineInfo {
  number: number; // 1-based
  text: string;
  from: number;
  to: number;
}

interface Span {
  from: number; // column offset within line
  to: number;
  kind: "comment" | "code" | "math" | "url" | "attr" | "obsidian";
}

interface RawDiagnostic {
  category: "syntax" | "forbidden";
  code: string;
  message: string;
  line: number;
  from: number;
  to: number;
  raw: string;
}

export function normalizeGrammarSettings(
  raw?: Record<string, unknown> | Partial<GrammarSettings> | null,
): GrammarSettings {
  const enableSyntaxCheck =
    typeof raw?.enableSyntaxCheck === "boolean"
      ? raw.enableSyntaxCheck
      : DEFAULT_GRAMMAR_SETTINGS.enableSyntaxCheck;
  const enableForbiddenWords =
    typeof raw?.enableForbiddenWords === "boolean"
      ? raw.enableForbiddenWords
      : DEFAULT_GRAMMAR_SETTINGS.enableForbiddenWords;

  const rawWords = Array.isArray(raw?.forbiddenWords) ? raw.forbiddenWords : [];
  const seen = new Set<string>();
  const forbiddenWords: string[] = [];
  for (const item of rawWords) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = /[A-Za-z]/.test(trimmed) ? trimmed.toLowerCase() : trimmed;
    if (seen.has(key)) continue;
    seen.add(key);
    forbiddenWords.push(trimmed);
  }

  return { enableSyntaxCheck, enableForbiddenWords, forbiddenWords };
}

function splitDocumentLines(markdown: string): LineInfo[] {
  const lines: LineInfo[] = [];
  let offset = 0;
  let lineNo = 1;
  while (offset <= markdown.length) {
    const nl = markdown.indexOf("\n", offset);
    const rawEnd = nl < 0 ? markdown.length : nl;
    const textEnd =
      rawEnd > offset && markdown.charCodeAt(rawEnd - 1) === 13 ? rawEnd - 1 : rawEnd;
    lines.push({
      number: lineNo++,
      text: markdown.slice(offset, textEnd),
      from: offset,
      to: textEnd,
    });
    if (nl < 0) break;
    offset = nl + 1;
  }
  return lines;
}

function isEscaped(text: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text.charCodeAt(i) === 92; i--) slashes++;
  return slashes % 2 === 1;
}

function inSpans(col: number, spans: readonly Span[]): Span | undefined {
  for (const span of spans) {
    if (col >= span.from && col < span.to) return span;
  }
  return undefined;
}

function overlapsSpan(from: number, to: number, spans: readonly Span[]): boolean {
  for (const span of spans) {
    if (from < span.to && to > span.from) return true;
  }
  return false;
}

const VALID_COLWIDTHS_RE = /^\s*<!--\s*colwidths\s*:\s*([0-9.,%\s]+?)\s*-->\s*$/i;
const VALID_IMAGE_WIDTH_RE = /^\d+(?:\.\d+)?(?:%|px|pt|cm|in)$/i;

function isValidColWidthsComment(commentText: string): boolean {
  const m = VALID_COLWIDTHS_RE.exec(commentText);
  if (!m) return false;
  const rawParts = m[1].includes(",") ? m[1].split(",") : m[1].trim().split(/\s+/);
  const nums: number[] = [];
  for (const part of rawParts) {
    const cleaned = part.trim().replace(/%$/, "").trim();
    if (!cleaned) continue;
    const val = Number(cleaned);
    if (!Number.isFinite(val) || val <= 0) return false;
    nums.push(val);
  }
  return nums.length >= 2;
}

function validateLayoutComment(fullComment: string): "valid" | "invalid" | "none" {
  const innerMatch = /^\s*<!--([\s\S]*?)-->\s*$/.exec(fullComment);
  if (!innerMatch) return "none";
  const inner = innerMatch[1].trim();
  if (/^colwidths\s*:/i.test(inner)) {
    return isValidColWidthsComment(fullComment) ? "valid" : "invalid";
  }
  if (/^table-spans\s*:/i.test(inner)) {
    return TABLE_SPANS_COMMENT.test(fullComment) ? "valid" : "invalid";
  }
  if (/^figure-cols\s*:/i.test(inner)) {
    return FIGURE_COLS_COMMENT.test(fullComment) ? "valid" : "invalid";
  }
  return "none";
}

function isCurrencyAt(text: string, dollarIndex: number): boolean {
  const rest = text.slice(dollarIndex + 1);
  // Matches `$100`, `$19.99`, `$1,200.50`, `$5k` followed by separator/punctuation/EOL
  return /^\d+(?:,\d{3})*(?:\.\d+)?(?:[kKmMbB](?![A-Za-z0-9_]))?(?=$|[\s,.;:!?，。；：！？)）\]】%+\-/~—–])/.test(rest);
}

function isValidImageAttrBlock(attrBody: string): boolean {
  const trimmed = attrBody.trim();
  if (!trimmed) return false;
  // Tokenize key=value (supporting quotes), #id, .class
  const tokenRe = /(?:[#.][^\s}]+|([A-Za-z][\w-]*)=("[^"]*"|'[^']*'|[^\s}]*))/g;
  let consumed = 0;
  let match: RegExpExecArray | null;
  let tokenCount = 0;
  while ((match = tokenRe.exec(trimmed)) !== null) {
    const gap = trimmed.slice(consumed, match.index);
    if (gap.trim().length > 0) return false;
    consumed = match.index + match[0].length;
    tokenCount++;
    const key = match[1];
    if (key && key.toLowerCase() === "width") {
      const rawVal = (match[2] ?? "").replace(/^["']|["']$/g, "").trim();
      if (!rawVal || !VALID_IMAGE_WIDTH_RE.test(rawVal)) return false;
      const numeric = parseFloat(rawVal);
      if (!Number.isFinite(numeric) || numeric <= 0) return false;
    } else if (key) {
      const rawVal = (match[2] ?? "").replace(/^["']|["']$/g, "").trim();
      if (!rawVal) return false;
    }
  }
  if (tokenCount === 0 || trimmed.slice(consumed).trim().length > 0) return false;
  return true;
}

function countTableColumns(rowText: string): number {
  let trimmed = rowText.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !isEscaped(trimmed, trimmed.length - 1)) {
    trimmed = trimmed.slice(0, -1);
  }
  let cols = 1;
  let inCode = 0;
  let inMath = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "\\" && inCode === 0) {
      i++;
      continue;
    }
    if (ch === "`") {
      let run = 1;
      while (i + run < trimmed.length && trimmed[i + run] === "`") run++;
      if (inCode === 0) inCode = run;
      else if (inCode === run) inCode = 0;
      i += run - 1;
      continue;
    }
    if (inCode > 0) continue;
    if (ch === "$") {
      if (trimmed[i + 1] === "$") {
        i++;
        continue;
      }
      if (!inMath && i + 1 < trimmed.length && !/\s/.test(trimmed[i + 1])) {
        inMath = true;
      } else if (inMath && i > 0 && !/\s/.test(trimmed[i - 1])) {
        inMath = false;
      }
      continue;
    }
    if (inMath) continue;
    if (ch === "|") cols++;
  }
  return cols;
}

const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{1,}:?\s*\|)+\s*(?::?-{1,}:?\s*\|?)?\s*$/;

function isTableSeparatorLine(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.includes("|") || !trimmed.includes("-")) return false;
  return TABLE_SEP_RE.test(trimmed);
}

const STANDALONE_CAPTION_TARGET_RE =
  /^!\[(图|表|Figure|Fig\.?|Table|Tab\.?)[ \t]*(\d+(?:[\-—–.．·:：/、_~]\d+)*(?:[ \t]*[（(][a-z][）)])?)(?=[ \t]+\S|\s*$)/i;

function normalizeTargetNumber(num: string): string {
  return num
    .replace(/\s+/g, "")
    .replace(/[—–]/g, "-")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .toLowerCase();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isAsciiLetter(ch: string | undefined): boolean {
  return !!ch && ((ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z"));
}

function isParagraphBreakLine(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (/^#{1,6}(?:\s|$)/.test(trimmed)) return true;
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) return true;
  if (/^>/.test(trimmed)) return true;
  if (/^(?:[-*+]|\d+[.)])\s+/.test(trimmed)) return true;
  if (/^!\[/.test(trimmed)) return true;
  if (/^\[\^[^\]]+\]\\?:/.test(trimmed)) return true;
  if (trimmed.includes("|") && trimmed.startsWith("|")) return true;
  return false;
}

export function analyzeDocumentGrammar(input: GrammarAnalyzeInput): GrammarDiagnostic[] {
  const markdown = input.markdown ?? "";
  const settings = normalizeGrammarSettings(input.settings);
  if (!markdown || (!settings.enableSyntaxCheck && !settings.enableForbiddenWords)) {
    return [];
  }

  const lines = splitDocumentLines(markdown);
  const rawDiagnostics: RawDiagnostic[] = [];
  const pushDiag = (diag: RawDiagnostic) => {
    const safeFrom = Math.max(0, Math.min(markdown.length, diag.from));
    let safeTo = Math.max(safeFrom, Math.min(markdown.length, diag.to));
    if (safeTo === safeFrom && safeFrom < markdown.length) {
      safeTo = Math.min(markdown.length, safeFrom + 1);
    }
    rawDiagnostics.push({
      ...diag,
      from: safeFrom,
      to: safeTo,
    });
  };

  // Determine frontmatter region (only if properly closed)
  let frontmatterEndLine = 0; // 1-based inclusive
  if (lines.length >= 2 && lines[0].text === "---") {
    for (let i = 1; i < lines.length; i++) {
      const trimmed = lines[i].text.trim();
      if (trimmed === "---" || trimmed === "...") {
        frontmatterEndLine = i + 1;
        break;
      }
    }
  }

  // Per-line classification and comment spans
  const lineSkipped = new Array<boolean>(lines.length).fill(false);
  const lineSpans: Span[][] = Array.from({ length: lines.length }, () => []);
  const tableSpansCommentLines = new Set<number>(); // 1-based line numbers
  const colWidthsCommentLines = new Set<number>(); // 1-based line numbers
  const extractedTargets: Array<{
    kind: "figure" | "table" | "equation";
    kindLabel: string;
    number: string;
    normNumber: string;
    line: number;
    from: number;
    to: number;
    raw: string;
  }> = [];

  for (let i = 0; i < frontmatterEndLine; i++) {
    lineSkipped[i] = true;
  }

  // Pass 1: fenced code blocks, display math blocks, multi-line/single-line HTML comments
  let fence: { char: string; len: number; lineIdx: number } | null = null;
  let displayMath: { lineIdx: number } | null = null;
  let openComment: { lineIdx: number; col: number; docOffset: number; chunks: string[] } | null = null;

  for (let i = frontmatterEndLine; i < lines.length; i++) {
    const line = lines[i];
    const text = line.text;
    const trimmed = text.trim();

    if (fence) {
      lineSkipped[i] = true;
      const closeMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(text);
      if (closeMatch && closeMatch[1][0] === fence.char && closeMatch[1].length >= fence.len) {
        fence = null;
      }
      continue;
    }

    if (openComment) {
      const closeIdx = text.indexOf("-->");
      if (closeIdx >= 0) {
        openComment.chunks.push(text.slice(0, closeIdx + 3));
        lineSpans[i].push({ from: 0, to: closeIdx + 3, kind: "comment" });
        const fullComment = openComment.chunks.join("\n");
        const layoutStatus = validateLayoutComment(fullComment);
        if (layoutStatus === "invalid" && settings.enableSyntaxCheck) {
          const openLine = lines[openComment.lineIdx];
          pushDiag({
            category: "syntax",
            code: "bad-layout-comment",
            message: t("grammar.errBadLayoutComment"),
            line: openLine.number,
            from: openComment.docOffset,
            to: openLine.to,
            raw: openLine.text.slice(openComment.col),
          });
        }
        openComment = null;
        if (text.slice(closeIdx + 3).trim() === "") {
          lineSkipped[i] = true;
          continue;
        }
      } else {
        openComment.chunks.push(text);
        lineSkipped[i] = true;
        continue;
      }
    }

    if (displayMath) {
      lineSkipped[i] = true;
      for (const m of text.matchAll(/\\tag\*?\{([^{}]+)\}/g)) {
        const rawNum = m[1].replace(/[()（）]/g, "").trim();
        if (rawNum) {
          const idx = m.index ?? 0;
          extractedTargets.push({
            kind: "equation",
            kindLabel: "式",
            number: rawNum,
            normNumber: normalizeTargetNumber(rawNum),
            line: line.number,
            from: line.from + idx,
            to: line.from + idx + m[0].length,
            raw: m[0],
          });
        }
      }
      // Check for closing $$
      const closeMatch = text.match(/(^|[^\\])\$\$\s*$/);
      if (closeMatch || trimmed === "$$") {
        displayMath = null;
      }
      continue;
    }

    // Check fence opener (not inside comment/math)
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const info = fenceMatch[2];
      // Backtick fences cannot contain backticks in info string (otherwise it's inline code)
      if (marker[0] !== "`" || !info.includes("`")) {
        fence = { char: marker[0], len: marker.length, lineIdx: i };
        lineSkipped[i] = true;
        continue;
      }
    }

    // Check display math opener at start of line
    if (trimmed.startsWith("$$")) {
      lineSkipped[i] = true;
      for (const m of text.matchAll(/\\tag\*?\{([^{}]+)\}/g)) {
        const rawNum = m[1].replace(/[()（）]/g, "").trim();
        if (rawNum) {
          const idx = m.index ?? 0;
          extractedTargets.push({
            kind: "equation",
            kindLabel: "式",
            number: rawNum,
            normNumber: normalizeTargetNumber(rawNum),
            line: line.number,
            from: line.from + idx,
            to: line.from + idx + m[0].length,
            raw: m[0],
          });
        }
      }
      // Check if single-line closed `$$ ... $$`
      const firstIdx = text.indexOf("$$");
      const rest = text.slice(firstIdx + 2);
      const hasCloser = /(?:^|[^\\])\$\$/.test(rest);
      if (!hasCloser) {
        displayMath = { lineIdx: i };
      }
      continue;
    }

    // Scan HTML comments on this line (respecting inline code and inline math)
    let pos = lineSpans[i].length > 0 ? lineSpans[i][lineSpans[i].length - 1].to : 0;
    while (pos < text.length) {
      if (text[pos] === "\\" && pos + 1 < text.length) {
        pos += 2;
        continue;
      }
      if (text[pos] === "`") {
        let k = pos;
        while (k < text.length && text[k] === "`") k++;
        const run = text.slice(pos, k);
        const close = text.indexOf(run, k);
        if (close >= 0) {
          pos = close + run.length;
          continue;
        }
        pos = k;
        continue;
      }
      if (text.startsWith("<!--", pos)) {
        const closeIdx = text.indexOf("-->", pos + 4);
        if (closeIdx >= 0) {
          const end = closeIdx + 3;
          const fullComment = text.slice(pos, end);
          lineSpans[i].push({ from: pos, to: end, kind: "comment" });
          const isStandalone =
            text.slice(0, pos).trim() === "" && text.slice(end).trim() === "";
          if (isStandalone) {
            const layoutStatus = validateLayoutComment(fullComment);
            if (layoutStatus === "valid") {
              if (/table-spans\s*:/i.test(fullComment)) tableSpansCommentLines.add(line.number);
              if (/colwidths\s*:/i.test(fullComment)) colWidthsCommentLines.add(line.number);
            } else if (layoutStatus === "invalid" && settings.enableSyntaxCheck) {
              pushDiag({
                category: "syntax",
                code: "bad-layout-comment",
                message: t("grammar.errBadLayoutComment"),
                line: line.number,
                from: line.from + pos,
                to: line.from + end,
                raw: fullComment,
              });
            }
            lineSkipped[i] = true;
          }
          pos = end;
          continue;
        }
        // Starts multi-line or unclosed comment
        openComment = {
          lineIdx: i,
          col: pos,
          docOffset: line.from + pos,
          chunks: [text.slice(pos)],
        };
        lineSpans[i].push({ from: pos, to: text.length, kind: "comment" });
        if (text.slice(0, pos).trim() === "") {
          lineSkipped[i] = true;
        }
        break;
      }
      pos++;
    }
  }

  // Unclosed structural blocks at EOF
  if (settings.enableSyntaxCheck) {
    if (fence) {
      const fLine = lines[fence.lineIdx];
      pushDiag({
        category: "syntax",
        code: "unclosed-fence",
        message: t("grammar.errUnclosedFence"),
        line: fLine.number,
        from: fLine.from,
        to: Math.max(fLine.from + fence.len, fLine.to),
        raw: fLine.text,
      });
    }
    if (displayMath) {
      const mLine = lines[displayMath.lineIdx];
      const idx = mLine.text.indexOf("$$");
      pushDiag({
        category: "syntax",
        code: "unclosed-display-math",
        message: t("grammar.errUnclosedDisplayMath"),
        line: mLine.number,
        from: mLine.from + Math.max(0, idx),
        to: Math.max(mLine.from + Math.max(0, idx) + 2, mLine.to),
        raw: mLine.text.slice(Math.max(0, idx)),
      });
    }
    if (openComment) {
      const cLine = lines[openComment.lineIdx];
      pushDiag({
        category: "syntax",
        code: "unclosed-comment",
        message: t("grammar.errUnclosedComment"),
        line: cLine.number,
        from: openComment.docOffset,
        to: Math.max(openComment.docOffset + 4, cLine.to),
        raw: cLine.text.slice(openComment.col),
      });
    }
  }

  // Pass 2: GFM tables column count validation
  const tableLines = new Set<number>();
  for (let i = frontmatterEndLine; i < lines.length - 1; i++) {
    if (lineSkipped[i] || lineSkipped[i + 1]) continue;
    const header = lines[i];
    const sep = lines[i + 1];
    if (!header.text.includes("|") || !isTableSeparatorLine(sep.text)) continue;

    // Check if covered by `<!-- table-spans: ... -->` on line above (or 2 lines above over colwidths/blank)
    const headerLineNo = header.number;
    const prev1 = headerLineNo - 1;
    const prev2 = headerLineNo - 2;
    const prev1Text = prev1 >= 1 ? lines[prev1 - 1].text.trim() : "";
    const coveredBySpans =
      tableSpansCommentLines.has(prev1) ||
      ((prev1Text === "" || colWidthsCommentLines.has(prev1)) && tableSpansCommentLines.has(prev2));

    const expectedCols = countTableColumns(header.text);
    tableLines.add(i);
    tableLines.add(i + 1);

    if (settings.enableSyntaxCheck && !coveredBySpans) {
      const sepCols = countTableColumns(sep.text);
      if (sepCols !== expectedCols) {
        pushDiag({
          category: "syntax",
          code: "table-columns",
          message: t("grammar.errTableColumns", { expected: expectedCols, actual: sepCols }),
          line: sep.number,
          from: sep.from,
          to: sep.to,
          raw: sep.text,
        });
      }
    }

    let r = i + 2;
    while (r < lines.length && !lineSkipped[r]) {
      const row = lines[r];
      const trimmedRow = row.text.trim();
      if (!trimmedRow || !trimmedRow.includes("|")) break;
      tableLines.add(r);
      if (settings.enableSyntaxCheck && !coveredBySpans) {
        const actualCols = countTableColumns(row.text);
        if (actualCols !== expectedCols) {
          pushDiag({
            category: "syntax",
            code: "table-columns",
            message: t("grammar.errTableColumns", { expected: expectedCols, actual: actualCols }),
            line: row.number,
            from: row.from,
            to: row.to,
            raw: row.text,
          });
        }
      }
      r++;
    }
    i = r - 1;
  }

  // Pass 3: Inline syntax, headings, links/images, math, captions & protected spans per line
  interface DelimToken {
    line: number;
    from: number;
    to: number;
    raw: string;
  }
  let paraBoldTokens: DelimToken[] = [];
  let paraStrikeTokens: DelimToken[] = [];

  const flushParagraphDelims = () => {
    if (settings.enableSyntaxCheck) {
      if (paraBoldTokens.length % 2 === 1) {
        const last = paraBoldTokens[paraBoldTokens.length - 1];
        pushDiag({
          category: "syntax",
          code: "unclosed-bold",
          message: t("grammar.errUnclosedBold"),
          line: last.line,
          from: last.from,
          to: last.to,
          raw: last.raw,
        });
      }
      if (paraStrikeTokens.length % 2 === 1) {
        const last = paraStrikeTokens[paraStrikeTokens.length - 1];
        pushDiag({
          category: "syntax",
          code: "unclosed-strike",
          message: t("grammar.errUnclosedStrike"),
          line: last.line,
          from: last.from,
          to: last.to,
          raw: last.raw,
        });
      }
    }
    paraBoldTokens = [];
    paraStrikeTokens = [];
  };

  for (let i = frontmatterEndLine; i < lines.length; i++) {
    const line = lines[i];
    const text = line.text;
    const spans = lineSpans[i];

    if (lineSkipped[i]) {
      flushParagraphDelims();
      continue;
    }

    const trimmed = text.trim();
    const isTable = tableLines.has(i);
    if (isParagraphBreakLine(text) || isTable) {
      flushParagraphDelims();
    }

    if (!trimmed) continue;

    // 3a. Heading missing space (`^#{1,6}[^\s#]`)
    if (settings.enableSyntaxCheck) {
      const headingNoSpace = /^(#{1,6})([^\s#])/.exec(text);
      if (headingNoSpace && !inSpans(0, spans)) {
        const endCol = Math.min(text.length, headingNoSpace[1].length + 1);
        pushDiag({
          category: "syntax",
          code: "heading-space",
          message: t("grammar.errHeadingSpace"),
          line: line.number,
          from: line.from,
          to: line.from + endCol,
          raw: text.slice(0, endCol),
        });
      }
    }

    // 3b. Extract local caption targets when localTargets wasn't supplied
    if (!input.localTargets) {
      const capMatch = STANDALONE_CAPTION_TARGET_RE.exec(trimmed);
      if (capMatch) {
        const label = capMatch[1];
        const rawNum = capMatch[2].trim();
        const isTableCap = /^(?:表|Table|Tab\.?)$/i.test(label);
        const leading = text.length - text.trimStart().length;
        extractedTargets.push({
          kind: isTableCap ? "table" : "figure",
          kindLabel: label,
          number: rawNum,
          normNumber: normalizeTargetNumber(rawNum),
          line: line.number,
          from: line.from + leading,
          to: line.from + leading + trimmed.length,
          raw: trimmed,
        });
      }
    }

    // 3c. Inline code spans
    for (let pos = 0; pos < text.length; ) {
      const hitSpan = inSpans(pos, spans);
      if (hitSpan) {
        pos = hitSpan.to;
        continue;
      }
      if (text[pos] === "`" && !isEscaped(text, pos)) {
        let k = pos;
        while (k < text.length && text[k] === "`") k++;
        const len = k - pos;
        let closePos = -1;
        let scan = k;
        while (scan < text.length) {
          const innerSpan = inSpans(scan, spans);
          if (innerSpan) {
            scan = innerSpan.to;
            continue;
          }
          if (text[scan] === "`") {
            let runEnd = scan;
            while (runEnd < text.length && text[runEnd] === "`") runEnd++;
            if (runEnd - scan === len) {
              closePos = runEnd;
              break;
            }
            scan = runEnd;
            continue;
          }
          scan++;
        }
        if (closePos >= 0) {
          spans.push({ from: pos, to: closePos, kind: "code" });
          pos = closePos;
          continue;
        }
        if (settings.enableSyntaxCheck) {
          pushDiag({
            category: "syntax",
            code: "unclosed-inline-code",
            message: t("grammar.errUnclosedInlineCode"),
            line: line.number,
            from: line.from + pos,
            to: line.from + k,
            raw: text.slice(pos, k),
          });
        }
        pos = k;
        continue;
      }
      pos++;
    }

    // 3d. Inline math `$...$` & inline `$$...$$`
    for (let pos = 0; pos < text.length; ) {
      const hitSpan = inSpans(pos, spans);
      if (hitSpan) {
        pos = hitSpan.to;
        continue;
      }
      if (text[pos] === "$" && !isEscaped(text, pos)) {
        // Inline `$$...$$`
        if (text[pos + 1] === "$") {
          let closeIdx = -1;
          for (let j = pos + 2; j + 1 < text.length; j++) {
            const innerSpan = inSpans(j, spans);
            if (innerSpan) {
              j = innerSpan.to - 1;
              continue;
            }
            if (text[j] === "$" && text[j + 1] === "$" && !isEscaped(text, j)) {
              closeIdx = j;
              break;
            }
          }
          if (closeIdx >= 0) {
            spans.push({ from: pos, to: closeIdx + 2, kind: "math" });
            pos = closeIdx + 2;
            continue;
          }
          if (settings.enableSyntaxCheck) {
            pushDiag({
              category: "syntax",
              code: "unclosed-display-math",
              message: t("grammar.errUnclosedDisplayMath"),
              line: line.number,
              from: line.from + pos,
              to: line.from + Math.min(text.length, pos + 2),
              raw: "$$",
            });
          }
          pos += 2;
          continue;
        }

        // Single `$`: find next unescaped single `$` outside code/comments
        let closeIdx = -1;
        for (let j = pos + 1; j < text.length; j++) {
          const innerSpan = inSpans(j, spans);
          if (innerSpan) {
            j = innerSpan.to - 1;
            continue;
          }
          if (text[j] === "$" && !isEscaped(text, j)) {
            if (text[j + 1] === "$") {
              j++;
              continue;
            }
            closeIdx = j;
            break;
          }
        }

        if (closeIdx >= 0) {
          const inner = text.slice(pos + 1, closeIdx);
          const leadingSpace = /^\s/.test(inner);
          const trailingSpace = /\s$/.test(inner);

          if (!leadingSpace && !trailingSpace && inner.length > 0) {
            spans.push({ from: pos, to: closeIdx + 1, kind: "math" });
            pos = closeIdx + 1;
            continue;
          }

          // `$5 and $10` or `$100 + $200`: both `$` are currency tokens
          if (isCurrencyAt(text, pos) && (trailingSpace || isCurrencyAt(text, closeIdx))) {
            pos++;
            continue;
          }

          // Pagella inline math padding error: `$ x + y $`, `$x + y $`, `$ x + y$`
          if (inner.trim().length > 0 && (leadingSpace || trailingSpace)) {
            spans.push({ from: pos, to: closeIdx + 1, kind: "math" });
            if (settings.enableSyntaxCheck) {
              pushDiag({
                category: "syntax",
                code: "inline-math-padding",
                message: t("grammar.errInlineMathPadding"),
                line: line.number,
                from: line.from + pos,
                to: line.from + closeIdx + 1,
                raw: text.slice(pos, closeIdx + 1),
              });
            }
            pos = closeIdx + 1;
            continue;
          }

          pos++;
          continue;
        }

        // No closing `$` on this line
        if (isCurrencyAt(text, pos)) {
          pos++;
          continue;
        }

        // Standalone `$` followed by whitespace and nothing math-like? Still check if followed by non-empty content
        const afterDollar = text.slice(pos + 1);
        if (afterDollar.trim().length > 0) {
          if (settings.enableSyntaxCheck) {
            const rawSlice = text.slice(pos);
            pushDiag({
              category: "syntax",
              code: "unclosed-inline-math",
              message: t("grammar.errUnclosedInlineMath"),
              line: line.number,
              from: line.from + pos,
              to: line.from + text.length,
              raw: rawSlice,
            });
          }
          // Mask rest of line as math so unclosed math doesn't trigger bogus bold/link errors
          spans.push({ from: pos, to: text.length, kind: "math" });
          break;
        }
      }
      pos++;
    }

    // 3e. Obsidian images `![[...]]`, Markdown images/links, image attribute blocks
    for (const m of text.matchAll(/!\[\[[^\]\r\n]+\]\]/g)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (!overlapsSpan(start, end, spans)) {
        spans.push({ from: start, to: end, kind: "obsidian" });
      }
    }

    for (let pos = 0; pos < text.length; ) {
      const hitSpan = inSpans(pos, spans);
      if (hitSpan) {
        pos = hitSpan.to;
        continue;
      }
      const isImage = text[pos] === "!" && text[pos + 1] === "[" && !isEscaped(text, pos);
      const isLinkStart = !isImage && text[pos] === "[" && !isEscaped(text, pos);
      if (!isImage && !isLinkStart) {
        pos++;
        continue;
      }

      const bracketStart = isImage ? pos + 1 : pos;
      // Skip Obsidian wiki links `[[...]]` or `![[...]]`
      if (text[bracketStart + 1] === "[") {
        pos++;
        continue;
      }
      // Find matching `]` respecting escapes and nested brackets
      let depth = 0;
      let closeBracket = -1;
      for (let j = bracketStart; j < text.length; j++) {
        const innerSpan = inSpans(j, spans);
        if (innerSpan) {
          j = innerSpan.to - 1;
          continue;
        }
        if (text[j] === "\\" && j + 1 < text.length) {
          j++;
          continue;
        }
        if (text[j] === "[") depth++;
        else if (text[j] === "]") {
          depth--;
          if (depth === 0) {
            closeBracket = j;
            break;
          }
        }
      }
      if (closeBracket < 0) {
        pos++;
        continue;
      }

      // Only validate `(dest)` when `(` immediately follows `]`
      // Standalone `![表 1-1 标题]`, `![图 1-1 总标题]`, `[@ 图 1-1]`, `[^1]` have no `(` and are valid Pagella syntax!
      if (text[closeBracket + 1] !== "(") {
        pos = closeBracket + 1;
        continue;
      }

      // Scan for matching `)` respecting balanced nested parens and escapes
      let pDepth = 0;
      let closeParen = -1;
      for (let j = closeBracket + 1; j < text.length; j++) {
        const innerSpan = inSpans(j, spans);
        if (innerSpan && innerSpan.kind === "comment") {
          j = innerSpan.to - 1;
          continue;
        }
        if (text[j] === "\\" && j + 1 < text.length) {
          j++;
          continue;
        }
        if (text[j] === "(") pDepth++;
        else if (text[j] === ")") {
          pDepth--;
          if (pDepth === 0) {
            closeParen = j;
            break;
          }
        }
      }

      if (closeParen < 0) {
        if (settings.enableSyntaxCheck) {
          pushDiag({
            category: "syntax",
            code: "unclosed-link",
            message: t("grammar.errUnclosedLink"),
            line: line.number,
            from: line.from + pos,
            to: line.from + text.length,
            raw: text.slice(pos),
          });
        }
        spans.push({ from: closeBracket + 1, to: text.length, kind: "url" });
        break;
      }

      const target = text.slice(closeBracket + 2, closeParen).trim();
      spans.push({ from: closeBracket + 1, to: closeParen + 1, kind: "url" });

      if (!target && settings.enableSyntaxCheck) {
        pushDiag({
          category: "syntax",
          code: isImage ? "empty-image-target" : "empty-link-target",
          message: isImage ? t("grammar.errEmptyImageTarget") : t("grammar.errEmptyLinkTarget"),
          line: line.number,
          from: line.from + pos,
          to: line.from + closeParen + 1,
          raw: text.slice(pos, closeParen + 1),
        });
      }

      let afterPos = closeParen + 1;
      // Validate optional Pagella/Pandoc attribute block `{...}` after image
      if (isImage && text[afterPos] === "{") {
        const closeBrace = text.indexOf("}", afterPos + 1);
        if (closeBrace < 0) {
          if (settings.enableSyntaxCheck) {
            pushDiag({
              category: "syntax",
              code: "bad-image-attr",
              message: t("grammar.errBadImageAttr"),
              line: line.number,
              from: line.from + afterPos,
              to: line.from + text.length,
              raw: text.slice(afterPos),
            });
          }
          spans.push({ from: afterPos, to: text.length, kind: "attr" });
          afterPos = text.length;
        } else {
          const attrBody = text.slice(afterPos + 1, closeBrace);
          spans.push({ from: afterPos, to: closeBrace + 1, kind: "attr" });
          if (settings.enableSyntaxCheck && !isValidImageAttrBlock(attrBody)) {
            pushDiag({
              category: "syntax",
              code: "bad-image-attr",
              message: t("grammar.errBadImageAttr"),
              line: line.number,
              from: line.from + afterPos,
              to: line.from + closeBrace + 1,
              raw: text.slice(afterPos, closeBrace + 1),
            });
          }
          afterPos = closeBrace + 1;
        }
      }

      pos = afterPos;
    }

    // 3f. Unclosed bold `**` and strikethrough `~~`
    // Skip horizontal rules `***` / `---` / `___`
    if (settings.enableSyntaxCheck && !/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      const lineBold: DelimToken[] = [];
      const lineStrike: DelimToken[] = [];
      for (let pos = 0; pos < text.length; ) {
        const hitSpan = inSpans(pos, spans);
        if (hitSpan) {
          pos = hitSpan.to;
          continue;
        }
        if (text[pos] === "*" && text[pos + 1] === "*" && !isEscaped(text, pos)) {
          let runEnd = pos;
          while (runEnd < text.length && text[runEnd] === "*") runEnd++;
          const runLen = runEnd - pos;
          if (runLen === 2 || runLen === 3) {
            const prevCh = pos > 0 ? text[pos - 1] : " ";
            const nextCh = runEnd < text.length ? text[runEnd] : " ";
            // Ignore `a ** b` (whitespace on both sides)
            if (!(/\s/.test(prevCh) && /\s/.test(nextCh))) {
              lineBold.push({
                line: line.number,
                from: line.from + pos,
                to: line.from + pos + 2,
                raw: "**",
              });
            }
          }
          pos = runEnd;
          continue;
        }
        if (text[pos] === "~" && text[pos + 1] === "~" && !isEscaped(text, pos)) {
          let runEnd = pos;
          while (runEnd < text.length && text[runEnd] === "~") runEnd++;
          const runLen = runEnd - pos;
          if (runLen === 2) {
            const prevCh = pos > 0 ? text[pos - 1] : " ";
            const nextCh = runEnd < text.length ? text[runEnd] : " ";
            if (!(/\s/.test(prevCh) && /\s/.test(nextCh))) {
              lineStrike.push({
                line: line.number,
                from: line.from + pos,
                to: line.from + pos + 2,
                raw: "~~",
              });
            }
          }
          pos = runEnd;
          continue;
        }
        pos++;
      }

      if (isTable || /^#{1,6}\s/.test(trimmed)) {
        // Tables and headings are single-line blocks
        if (lineBold.length % 2 === 1) {
          const last = lineBold[lineBold.length - 1];
          pushDiag({
            category: "syntax",
            code: "unclosed-bold",
            message: t("grammar.errUnclosedBold"),
            line: last.line,
            from: last.from,
            to: last.to,
            raw: last.raw,
          });
        }
        if (lineStrike.length % 2 === 1) {
          const last = lineStrike[lineStrike.length - 1];
          pushDiag({
            category: "syntax",
            code: "unclosed-strike",
            message: t("grammar.errUnclosedStrike"),
            line: last.line,
            from: last.from,
            to: last.to,
            raw: last.raw,
          });
        }
      } else {
        paraBoldTokens.push(...lineBold);
        paraStrikeTokens.push(...lineStrike);
      }
    }
  }
  flushParagraphDelims();

  // Pass 4: Duplicate figure/table/equation targets in same document
  if (settings.enableSyntaxCheck) {
    const seenTargets = new Map<string, number>();
    if (input.localTargets && input.localTargets.length > 0) {
      const seenLineKeys = new Set<string>();
      for (const target of input.localTargets) {
        if (target.implicit) continue;
        if (target.kind !== "figure" && target.kind !== "table" && target.kind !== "equation") {
          continue;
        }
        const normNum = normalizeTargetNumber(target.number);
        const key = `${target.kind}:${normNum}`;
        const lineKey = `${key}@${target.line}`;
        if (seenLineKeys.has(lineKey)) continue;
        seenLineKeys.add(lineKey);
        if (seenTargets.has(key)) {
          const line = lines[target.line - 1];
          if (line) {
            const trimmed = line.text.trim();
            const leading = line.text.length - line.text.trimStart().length;
            pushDiag({
              category: "syntax",
              code: "duplicate-target",
              message: t("grammar.errDuplicateTarget", {
                target: `${target.kindLabel} ${target.number}`.trim(),
              }),
              line: line.number,
              from: line.from + leading,
              to: line.from + leading + Math.max(1, trimmed.length),
              raw: trimmed,
            });
          }
        } else {
          seenTargets.set(key, target.line);
        }
      }
    } else {
      for (const target of extractedTargets) {
        const key = `${target.kind}:${target.normNumber}`;
        if (seenTargets.has(key)) {
          pushDiag({
            category: "syntax",
            code: "duplicate-target",
            message: t("grammar.errDuplicateTarget", {
              target: `${target.kindLabel} ${target.number}`.trim(),
            }),
            line: target.line,
            from: target.from,
            to: target.to,
            raw: target.raw,
          });
        } else {
          seenTargets.set(key, target.line);
        }
      }
    }
  }

  // Pass 5: Merge cross-reference warnings from crossReferences.ts
  if (settings.enableSyntaxCheck && input.referenceWarnings) {
    for (const [lineNo, warnings] of input.referenceWarnings) {
      if (lineNo < 1 || lineNo > lines.length) continue;
      const line = lines[lineNo - 1];
      for (const warning of warnings) {
        if (line.text.slice(warning.from, warning.to) !== warning.raw) continue;
        pushDiag({
          category: "syntax",
          code: warning.kind === "placeholder" ? "ref-placeholder" : "ref-missing",
          message:
            warning.kind === "placeholder"
              ? t("grammar.errRefPlaceholder")
              : t("grammar.errRefMissing"),
          line: lineNo,
          from: line.from + warning.from,
          to: line.from + warning.to,
          raw: warning.raw,
        });
      }
    }
  }

  // Pass 6: Forbidden words scan (longest first, skipping protected spans)
  if (settings.enableForbiddenWords && settings.forbiddenWords.length > 0) {
    const sortedWords = [...settings.forbiddenWords].sort((a, b) => b.length - a.length);
    const compiled = sortedWords.map((word) => {
      const hasAscii = /[A-Za-z]/.test(word);
      const flags = hasAscii ? "gi" : "g";
      return {
        word,
        hasAscii,
        startsAscii: isAsciiLetter(word[0]),
        endsAscii: isAsciiLetter(word[word.length - 1]),
        regex: new RegExp(escapeRegex(word), flags),
      };
    });

    for (let i = frontmatterEndLine; i < lines.length; i++) {
      if (lineSkipped[i]) continue;
      const line = lines[i];
      const text = line.text;
      if (!text.trim()) continue;

      const spans = lineSpans[i];
      const claimed: Array<{ from: number; to: number }> = [];

      for (const entry of compiled) {
        entry.regex.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = entry.regex.exec(text)) !== null) {
          const start = match.index;
          const end = start + match[0].length;
          if (entry.startsAscii && start > 0 && isAsciiLetter(text[start - 1])) continue;
          if (entry.endsAscii && end < text.length && isAsciiLetter(text[end])) continue;
          if (overlapsSpan(start, end, spans)) continue;
          if (claimed.some((r) => start < r.to && end > r.from)) continue;
          claimed.push({ from: start, to: end });
          pushDiag({
            category: "forbidden",
            code: "forbidden-word",
            message: t("grammar.errForbiddenWord", { word: entry.word }),
            line: line.number,
            from: line.from + start,
            to: line.from + end,
            raw: match[0],
          });
        }
      }
    }
  }

  rawDiagnostics.sort(
    (a, b) =>
      a.from - b.from ||
      a.to - b.to ||
      (a.category === b.category ? 0 : a.category === "syntax" ? -1 : 1) ||
      a.code.localeCompare(b.code),
  );

  return rawDiagnostics.map((d, idx) => ({
    ...d,
    id: `${d.category}:${d.code}:${d.line}:${d.from}:${d.to}:${idx}`,
  }));
}
