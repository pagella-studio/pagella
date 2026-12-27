import type { BlockParser, InlineParser, MarkdownConfig } from "@lezer/markdown";

const DOLLAR = 36;
const NEWLINE = 10;
const CARRIAGE_RETURN = 13;

function isWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === NEWLINE || code === CARRIAGE_RETURN;
}

function isEscaped(text: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text.charCodeAt(i) === 92; i--) slashes++;
  return slashes % 2 === 1;
}

/**
 * Inline `$...$` / single-line `$$...$$` math must be consumed before the
 * Markdown emphasis parser sees it. Otherwise LaTeX subscripts such as
 * `\mathcal{C}_{xi}` are misread as `_..._` emphasis and paint the prose
 * between two formulas in italic.
 */
const inlineMathParser: InlineParser = {
  name: "InlineMath",
  before: "Emphasis",
  parse(cx, next, absolutePos) {
    if (next !== DOLLAR) return -1;
    const start = absolutePos - cx.offset;
    const text = cx.text;
    const end = text.length;

    // Single-line display math `$$...$$`.
    if (text.charCodeAt(start + 1) === DOLLAR) {
      if (isEscaped(text, start)) return -1;
      for (let i = start + 2; i + 1 < end; i++) {
        const code = text.charCodeAt(i);
        if (code === NEWLINE || code === CARRIAGE_RETURN) return -1;
        if (code === 92) {
          i++;
          continue;
        }
        if (text.charCodeAt(i) === DOLLAR && text.charCodeAt(i + 1) === DOLLAR) {
          if (!text.slice(start + 2, i).trim()) return -1;
          return cx.addElement(cx.elt("InlineMath", absolutePos, cx.offset + i + 2));
        }
      }
      return -1;
    }

    const first = text.charCodeAt(start + 1);
    if (!Number.isFinite(first) || isWhitespace(first) || first === DOLLAR) return -1;
    for (let i = start + 1; i < end; i++) {
      const code = text.charCodeAt(i);
      if (code === NEWLINE || code === CARRIAGE_RETURN) return -1;
      if (code === 92) {
        i++;
        continue;
      }
      if (code !== DOLLAR) continue;
      // `$5 and $10`: a closing dollar preceded by whitespace is not a valid
      // closer, and the opening dollar should stay plain text.
      if (isWhitespace(text.charCodeAt(i - 1)) || i === start + 1) return -1;
      return cx.addElement(cx.elt("InlineMath", absolutePos, cx.offset + i + 1));
    }
    return -1;
  },
};

/** Multi-line `$$ ... $$` display blocks. */
const displayMathBlock: BlockParser = {
  name: "DisplayMath",
  parse(cx, line) {
    if (line.next !== DOLLAR || line.text.charCodeAt(line.pos + 1) !== DOLLAR) return false;
    const openerRest = line.text.slice(line.pos + 2);
    // A complete single-line display formula is handled by the inline parser.
    if (/(?<!\\)\$\$/.test(openerRest)) return false;

    const from = cx.lineStart + line.pos;
    const baseDepth = cx.depth;
    let end = cx.lineStart + line.text.length;
    while (cx.nextLine() && cx.depth >= baseDepth) {
      const trimmed = line.text.slice(line.pos).trim();
      end = cx.lineStart + line.text.length;
      if (/^\${2,}\s*$/.test(trimmed)) {
        const closeOffset = line.text.lastIndexOf("$$");
        end = cx.lineStart + closeOffset + 2;
        cx.nextLine();
        break;
      }
    }
    cx.addElement(cx.elt("DisplayMath", from, end));
    return true;
  },
};

export const markdownMathExtension: MarkdownConfig = {
  defineNodes: ["InlineMath", { name: "DisplayMath", block: true }],
  parseInline: [inlineMathParser],
  parseBlock: [displayMathBlock],
};
