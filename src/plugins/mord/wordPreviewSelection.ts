import { findCursorInSourceRange, findTextInSourceRange, sourceLineRange } from "../../utils/previewSourceMap";

function previewBlockElement(node: Node | null, right: HTMLElement): HTMLElement | null {
  const element = node
    ? node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement
    : null;
  const block = element?.closest<HTMLElement>("[data-line], [data-line-start]");
  return block && right.contains(block) ? block : null;
}

function previewBlockLineRange(block: HTMLElement): { lineStart: number; lineEnd: number } | null {
  if (block.dataset.line !== undefined) {
    const line = Number(block.dataset.line);
    return Number.isFinite(line) ? { lineStart: line, lineEnd: line } : null;
  }
  const lineStart = Number(block.dataset.lineStart);
  if (!Number.isFinite(lineStart)) return null;
  const lineEnd = Number(block.dataset.lineEnd);
  return { lineStart, lineEnd: Number.isFinite(lineEnd) ? lineEnd : lineStart };
}

function previewTokenElement(node: Node | null, right: HTMLElement): HTMLElement | null {
  const element = node
    ? node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement
    : null;
  const token = element?.closest<HTMLElement>("[data-preview-source]");
  return token && right.contains(token) ? token : null;
}

export function mapWordPreviewSelection(right: HTMLElement, range: Range, source: string) {
  const ownerDocument = right.ownerDocument;
  const startBlock = previewBlockElement(range.startContainer, right);
  const endBlock = previewBlockElement(range.endContainer, right);
  if (!startBlock || !endBlock) return null;
  const startLines = previewBlockLineRange(startBlock);
  const endLines = previewBlockLineRange(endBlock);
  if (!startLines || !endLines) return null;

  let from: number | null = null;
  let to: number | null = null;

  const textBefore = (block: HTMLElement, node: Node, offset: number) => {
    const r = ownerDocument.createRange();
    r.selectNodeContents(block);
    try {
      r.setEnd(node, offset);
      return r.toString();
    } catch {
      return "";
    }
  };
  const textAfter = (block: HTMLElement, node: Node, offset: number) => {
    const r = ownerDocument.createRange();
    r.selectNodeContents(block);
    try {
      r.setStart(node, offset);
      return r.toString();
    } catch {
      return "";
    }
  };

  if (range.collapsed) {
    const before = textBefore(startBlock, range.startContainer, range.startOffset);
    const after = textAfter(startBlock, range.endContainer, range.endOffset);
    let cursor: number | null = null;
    const token = previewTokenElement(range.startContainer, right);
    if (token && startBlock.contains(token)) {
      const rawToken = token.dataset.previewSource || "";
      const match = findTextInSourceRange(
        source,
        startLines.lineStart,
        startLines.lineEnd,
        rawToken,
        { before, after }
      );
      if (match) cursor = match.from;
    }
    if (cursor === null) {
      const point = findCursorInSourceRange(
        source,
        startLines.lineStart,
        startLines.lineEnd,
        before,
        after
      );
      if (point) cursor = point.from;
    }
    return cursor === null ? null : { from: cursor, to: cursor };
  }

  if (startBlock === endBlock) {
    const before = textBefore(startBlock, range.startContainer, range.startOffset);
    const after = textAfter(startBlock, range.endContainer, range.endOffset);
    const startToken = previewTokenElement(range.startContainer, right);
    const endToken = previewTokenElement(range.endContainer, right);

    // A rendered formula or inline code block exposes its raw Markdown in
    // data-preview-source, so selections inside it can map exactly instead of
    // searching for the rendered KaTeX/glyph text.
    if (startToken && startToken === endToken && startToken.contains(range.endContainer)) {
      const rawToken = startToken.dataset.previewSource || "";
      const match = findTextInSourceRange(
        source,
        startLines.lineStart,
        startLines.lineEnd,
        rawToken,
        { before, after }
      );
      if (match) {
        from = match.from;
        to = match.to;
      }
    }

    if (from === null) {
      const match = findTextInSourceRange(
        source,
        startLines.lineStart,
        startLines.lineEnd,
        range.toString(),
        { before, after }
      );
      if (match) {
        from = match.from;
        to = match.to;
      }
    }

    if (from === null || to === null) {
      const fallback = sourceLineRange(source, startLines.lineStart, startLines.lineEnd);
      if (fallback) {
        from = fallback.from;
        to = fallback.to;
      }
    }
  } else {
    const startRange = ownerDocument.createRange();
    try {
      startRange.setStart(range.startContainer, range.startOffset);
      startRange.setEnd(startBlock, startBlock.childNodes.length);
    } catch {}
    const endRange = ownerDocument.createRange();
    try {
      endRange.setStart(endBlock, 0);
      endRange.setEnd(range.endContainer, range.endOffset);
    } catch {}
    const startPartial = startRange.toString();
    const endPartial = endRange.toString();
    const startMatch = startPartial.trim()
      ? findTextInSourceRange(source, startLines.lineStart, startLines.lineEnd, startPartial)
      : null;
    const endMatch = endPartial.trim()
      ? findTextInSourceRange(source, endLines.lineStart, endLines.lineEnd, endPartial)
      : null;
    const startFallback = sourceLineRange(source, startLines.lineStart, startLines.lineEnd);
    const endFallback = sourceLineRange(source, endLines.lineStart, endLines.lineEnd);
    from = startMatch?.from ?? startFallback?.from ?? null;
    to = endMatch?.to ?? endFallback?.to ?? null;
    if (from !== null && to !== null && to < from) {
      from = startFallback?.from ?? from;
      to = endFallback?.to ?? to;
    }
  }

  return from === null || to === null ? null : { from, to };
}
