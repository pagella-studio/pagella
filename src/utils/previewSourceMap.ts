export interface SourceRange {
  from: number;
  to: number;
  exact: boolean;
}

interface NormalizedText {
  text: string;
  startMap: number[];
  endMap: number[];
}

type WhitespaceMode = "keep" | "collapse" | "remove";

function isAsciiAlnum(ch: string | undefined): boolean {
  return !!ch && /[A-Za-z0-9]/.test(ch);
}

function normalizeText(
  input: string,
  stripMarkup: boolean,
  whitespace: WhitespaceMode
): NormalizedText {
  let text = "";
  const startMap: number[] = [];
  const endMap: number[] = [];

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (stripMarkup) {
      if (ch === "*" || ch === "`" || ch === "~") continue;
      if (ch === "_" && (!isAsciiAlnum(input[i - 1]) || !isAsciiAlnum(input[i + 1]))) {
        continue;
      }
    }

    if (/\s/.test(ch)) {
      if (whitespace === "remove") continue;
      if (whitespace === "collapse") {
        if (!text || text[text.length - 1] === " ") continue;
        text += " ";
        startMap.push(i);
        endMap.push(i + 1);
      } else {
        text += ch;
        startMap.push(i);
        endMap.push(i + 1);
      }
      continue;
    }

    text += ch;
    startMap.push(i);
    endMap.push(i + 1);
  }

  return { text, startMap, endMap };
}

function commonSuffixLength(a: string, b: string): number {
  let count = 0;
  while (count < a.length && count < b.length && a[a.length - 1 - count] === b[b.length - 1 - count]) {
    count++;
  }
  return count;
}

function commonPrefixLength(a: string, b: string): number {
  let count = 0;
  while (count < a.length && count < b.length && a[count] === b[count]) count++;
  return count;
}

function lineOffsets(source: string): number[] {
  const lines = source.split("\n");
  const offsets: number[] = [];
  let offset = 0;
  for (const line of lines) {
    offsets.push(offset);
    offset += line.length + 1;
  }
  return offsets;
}

/** Source span for a 0-based inclusive line range from preview block metadata. */
export function sourceLineRange(
  source: string,
  lineStart: number,
  lineEnd: number
): SourceRange | null {
  const lines = source.split("\n");
  if (lines.length === 0) return null;
  const startLine = Math.max(0, Math.min(lines.length - 1, Math.floor(lineStart)));
  const endLine = Math.max(startLine, Math.min(lines.length - 1, Math.floor(lineEnd)));
  const offsets = lineOffsets(source);
  return {
    from: offsets[startLine],
    to: offsets[endLine] + lines[endLine].length,
    exact: false,
  };
}

/**
 * Locate rendered text inside one preview block's original Markdown lines.
 *
 * The preview strips some Markdown markers and CJK spacing, so exact search is
 * only the first attempt. Later variants collapse whitespace, remove it, and
 * strip inline emphasis/code markers while retaining a map back to source
 * characters. `before` / `after` are the nearby visible texts, used to pick the
 * right occurrence when a short phrase appears more than once in the block.
 */
export function findTextInSourceRange(
  source: string,
  lineStart: number,
  lineEnd: number,
  query: string,
  options: { before?: string; after?: string } = {}
): SourceRange | null {
  const lines = source.split("\n");
  if (lines.length === 0) return null;
  const startLine = Math.max(0, Math.min(lines.length - 1, Math.floor(lineStart)));
  const endLine = Math.max(startLine, Math.min(lines.length - 1, Math.floor(lineEnd)));
  const offsets = lineOffsets(source);
  const blockSource = lines.slice(startLine, endLine + 1).join("\n");
  const blockStartOffset = offsets[startLine];
  const trimmedQuery = query.replace(/^\s+|\s+$/g, "");
  if (!trimmedQuery) return null;

  const variants: Array<{ stripMarkup: boolean; whitespace: WhitespaceMode }> = [
    { stripMarkup: false, whitespace: "keep" },
    { stripMarkup: false, whitespace: "collapse" },
    { stripMarkup: false, whitespace: "remove" },
    { stripMarkup: true, whitespace: "keep" },
    { stripMarkup: true, whitespace: "collapse" },
    { stripMarkup: true, whitespace: "remove" },
  ];

  for (const variant of variants) {
    const haystack = normalizeText(blockSource, variant.stripMarkup, variant.whitespace);
    const needle = normalizeText(trimmedQuery, false, variant.whitespace).text;
    if (!needle) continue;

    const positions: number[] = [];
    let from = 0;
    while (from <= haystack.text.length - needle.length) {
      const found = haystack.text.indexOf(needle, from);
      if (found < 0) break;
      positions.push(found);
      from = found + Math.max(1, needle.length);
    }
    if (positions.length === 0) continue;

    const before = normalizeText(options.before || "", false, variant.whitespace).text;
    const after = normalizeText(options.after || "", false, variant.whitespace).text;
    let bestPos = positions[0];
    let bestScore = -1;
    for (const pos of positions) {
      const score =
        commonSuffixLength(before, haystack.text.slice(0, pos)) +
        commonPrefixLength(after, haystack.text.slice(pos + needle.length));
      if (score > bestScore) {
        bestScore = score;
        bestPos = pos;
      }
    }

    const first = haystack.startMap[bestPos];
    const last = haystack.endMap[bestPos + needle.length - 1];
    if (first === undefined || last === undefined) continue;
    return {
      from: blockStartOffset + first,
      to: blockStartOffset + last,
      exact: true,
    };
  }

  return null;
}

/**
 * Map a collapsed preview caret to a source offset. When the click is after
 * visible text, anchor on the last non-space character before it; otherwise
 * anchor on the first non-space character after it.
 */
export function findCursorInSourceRange(
  source: string,
  lineStart: number,
  lineEnd: number,
  before: string,
  after: string
): SourceRange | null {
  const range = sourceLineRange(source, lineStart, lineEnd);
  let cursor: number | null = null;
  const trailing = before.replace(/\s+$/g, "");
  if (trailing) {
    const ch = trailing.slice(-1);
    const match = findTextInSourceRange(source, lineStart, lineEnd, ch, {
      before: trailing.slice(0, -1),
      after,
    });
    if (match) cursor = match.to;
  }

  if (cursor === null) {
    const leading = after.replace(/^\s+/g, "");
    if (leading) {
      const ch = leading[0];
      const match = findTextInSourceRange(source, lineStart, lineEnd, ch, {
        before,
        after: leading.slice(1),
      });
      if (match) cursor = match.from;
    }
  }

  if (cursor === null) {
    return range ? { from: range.from, to: range.from, exact: false } : null;
  }

  // A click after rendered bold/italic/code/link text maps to the last visible
  // character; move the caret past the closing Markdown delimiter so it sits
  // between formatting spans instead of inside the closing `**` / backtick.
  const end = range?.to ?? source.length;
  while (cursor < end) {
    const ch = source[cursor];
    if (ch === "*" || ch === "`" || ch === "~") {
      cursor++;
      continue;
    }
    if (source.startsWith("__", cursor)) {
      cursor += 2;
      continue;
    }
    if (ch === "]" && source[cursor + 1] === "(") {
      const close = source.indexOf(")", cursor + 2);
      if (close >= 0 && close < end) {
        cursor = close + 1;
        continue;
      }
    }
    break;
  }
  return { from: cursor, to: cursor, exact: true };
}
