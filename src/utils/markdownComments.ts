export interface MarkdownComment {
  from: number;        // "<!--" 的起始 offset
  to: number;          // "-->" 之后（不含）的 offset
  contentFrom: number; // 注释体起始（"<!--" 之后）
  contentTo: number;   // 注释体结束（"-->" 之前）
  content: string;     // 注释体 trim 后的展示文本（内部换行保留）
  lineFrom: number;    // 1-based
  lineTo: number;      // 1-based
  standalone: boolean; // 注释占据整行/整段行（边界行除注释外只有空白）
}

interface ScannedComment {
  from: number;
  to: number;
  contentFrom: number;
  contentTo: number;
  closed: boolean;
}

/**
 * Walk Markdown once and report HTML comments outside fenced code, inline code
 * and math. Everything else is handed back unchanged through `onText`.
 */
function scanHtmlComments(
  markdown: string,
  onText: (text: string) => void,
  onComment: (comment: ScannedComment) => void,
): void {
  const n = markdown.length;
  let i = 0;
  let emitFrom = 0;
  let lineStart = true;
  let fenceChar = "";
  let fenceLen = 0;

  const flush = (until: number) => {
    if (until > emitFrom) {
      onText(markdown.slice(emitFrom, until));
      emitFrom = until;
    }
  };
  const consumeLine = (pos: number) => {
    const nl = markdown.indexOf("\n", pos);
    return nl < 0 ? n : nl + 1;
  };

  while (i < n) {
    if (lineStart && !fenceChar) {
      let j = i;
      let indent = 0;
      while (j < n && markdown[j] === " " && indent < 3) {
        j++;
        indent++;
      }
      if (j < n && (markdown[j] === "`" || markdown[j] === "~")) {
        const ch = markdown[j];
        let k = j;
        while (k < n && markdown[k] === ch) k++;
        if (k - j >= 3) {
          i = consumeLine(k);
          lineStart = true;
          fenceChar = ch;
          fenceLen = k - j;
          continue;
        }
      }
    } else if (lineStart && fenceChar) {
      let j = i;
      let indent = 0;
      while (j < n && markdown[j] === " " && indent < 3) {
        j++;
        indent++;
      }
      if (j < n && markdown[j] === fenceChar) {
        let k = j;
        while (k < n && markdown[k] === fenceChar) k++;
        if (k - j >= fenceLen) {
          let m = k;
          while (m < n && (markdown[m] === " " || markdown[m] === "\t" || markdown[m] === "\r")) m++;
          if (m === n || markdown[m] === "\n") {
            i = m === n ? n : m + 1;
            lineStart = true;
            fenceChar = "";
            fenceLen = 0;
            continue;
          }
        }
      }
    }

    if (fenceChar) {
      const ch = markdown[i];
      i++;
      lineStart = ch === "\n";
      continue;
    }

    if (markdown.startsWith("<!--", i)) {
      const close = markdown.indexOf("-->", i + 4);
      const closed = close >= 0;
      const end = closed ? close + 3 : n;
      flush(i);
      onComment({ from: i, to: end, contentFrom: i + 4, contentTo: closed ? close : n, closed });
      i = end;
      emitFrom = i;
      lineStart = i > 0 && markdown[i - 1] === "\n";
      continue;
    }

    if (markdown[i] === "`") {
      let k = i;
      while (k < n && markdown[k] === "`") k++;
      const run = markdown.slice(i, k);
      const close = markdown.indexOf(run, k);
      if (close >= 0) {
        i = close + run.length;
        lineStart = markdown[i - 1] === "\n";
        continue;
      }
      i = k;
      lineStart = false;
      continue;
    }

    if (markdown[i] === "$") {
      if (markdown.startsWith("$$", i)) {
        const close = markdown.indexOf("$$", i + 2);
        if (close >= 0) {
          i = close + 2;
          lineStart = markdown[i - 1] === "\n";
          continue;
        }
      } else if (i + 1 < n && !/\s/.test(markdown[i + 1])) {
        let k = i + 1;
        let found = false;
        while (k < n && markdown[k] !== "\n") {
          if (
            markdown[k] === "$" &&
            markdown[k - 1] !== "\\" &&
            !/\s/.test(markdown[k - 1])
          ) {
            i = k + 1;
            lineStart = false;
            found = true;
            break;
          }
          k++;
        }
        if (found) continue;
      }
    }

    const ch = markdown[i];
    i++;
    lineStart = ch === "\n";
  }

  flush(n);
}

/**
 * Remove HTML comments (<!-- ... -->) outside fenced code, inline code and math.
 * Line endings inside removed comments are kept so source line numbers stay stable
 * for outline navigation and preview synchronization.
 */
export function stripHtmlCommentsPreserveLayout(markdown: string, preserveColumns = false): string {
  if (!markdown || !markdown.includes("<!--")) return markdown;

  const out: string[] = [];
  scanHtmlComments(
    markdown,
    text => out.push(text),
    comment => {
      for (let k = comment.from; k < comment.to; k++) {
        const ch = markdown[k];
        if (ch === "\r" || ch === "\n") out.push(ch);
        else if (preserveColumns) out.push(" ");
      }
    },
  );
  return out.join("");
}

/**
 * Parse closed HTML comments outside fenced code, inline code and math.
 * Unclosed `<!--` sequences are ignored so they can remain visible as text.
 */
export function parseHtmlComments(markdown: string): MarkdownComment[] {
  if (!markdown || !markdown.includes("<!--")) return [];
  const scanned: ScannedComment[] = [];
  scanHtmlComments(markdown, () => {}, comment => {
    if (comment.closed) scanned.push(comment);
  });
  if (!scanned.length) return [];

  const lineStarts = [0];
  for (let nl = markdown.indexOf("\n"); nl >= 0; nl = markdown.indexOf("\n", nl + 1)) {
    lineStarts.push(nl + 1);
  }
  const lineAt = (offset: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  return scanned.map(comment => {
    const lineFrom = lineAt(comment.from);
    const lineTo = lineAt(comment.to - 1);
    const before = markdown.slice(lineStarts[lineFrom - 1], comment.from);
    const lineTextEnd = lineTo < lineStarts.length ? lineStarts[lineTo] - 1 : markdown.length;
    const after = markdown.slice(comment.to, lineTextEnd);
    return {
      from: comment.from,
      to: comment.to,
      contentFrom: comment.contentFrom,
      contentTo: comment.contentTo,
      content: markdown.slice(comment.contentFrom, comment.contentTo).trim(),
      lineFrom,
      lineTo,
      standalone: /^\s*$/.test(before) && /^\s*$/.test(after),
    };
  });
}

export const TABLE_SPANS_COMMENT = /^\s*<!-- table-spans: ((?:[0-9]{1,4},){3}[0-9]{1,4}(?:;(?:[0-9]{1,4},){3}[0-9]{1,4})*) -->\s*$/;
export const FIGURE_COLS_COMMENT = /^\s*<!--\s*figure-cols\s*:\s*([1-6])\s*-->\s*$/i;

/** Layout directives are not user annotations. */
export function isLayoutComment(comment: MarkdownComment): boolean {
  return (
    /^\s*colwidths\s*:/i.test(comment.content) ||
    /^\s*figure-cols\s*:/i.test(comment.content) ||
    TABLE_SPANS_COMMENT.test(`<!-- ${comment.content} -->`)
  );
}
