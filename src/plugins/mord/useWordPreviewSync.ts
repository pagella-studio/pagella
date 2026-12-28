import { useCallback, useEffect, useRef, type RefObject, type UIEvent } from "react";
import { EditorView } from "@codemirror/view";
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

interface PreviewLineAnchor {
  top: number;
  height: number;
  lineStart: number;
  lineEnd: number;
}

interface PreviewPageAnchor extends PreviewLineAnchor {
  node: HTMLElement;
  /** Lazily measured on demand so offscreen pages keep content-visibility: auto intact. */
  blocks: PreviewLineAnchor[] | null;
}

interface PreviewScrollCache {
  signature: string;
  pages: PreviewPageAnchor[];
}

function measurePageBlocks(right: HTMLDivElement, page: PreviewPageAnchor): PreviewLineAnchor[] {
  if (page.blocks !== null) return page.blocks;
  const rightRect = right.getBoundingClientRect();
  const topOffset = right.scrollTop - rightRect.top;
  const blocks: PreviewLineAnchor[] = [];
  for (const block of Array.from(
    page.node.querySelectorAll<HTMLElement>("[data-line-start]")
  )) {
    const rect = block.getBoundingClientRect();
    if (rect.height <= 0) continue;
    const blockStart = Number(block.dataset.lineStart ?? -1);
    if (blockStart < 0) continue;
    blocks.push({
      top: rect.top + topOffset,
      height: rect.height,
      lineStart: blockStart,
      lineEnd: Math.max(
        blockStart,
        Number(block.dataset.lineEnd ?? blockStart)
      ),
    });
  }
  blocks.sort((a, b) => a.lineStart - b.lineStart);
  page.blocks = blocks;
  return blocks;
}

interface WordPreviewSyncOptions {
  editorViewRef: RefObject<EditorView | null>;
  activeEditor: EditorView | null;
  syncScroll: boolean;
  wordPanelVisible: boolean;
  activeSourceLine: number | null;
  documentId: string;
}

export function useWordPreviewSync({
  editorViewRef, activeEditor, syncScroll, wordPanelVisible, activeSourceLine, documentId,
}: WordPreviewSyncOptions) {
  const rightScrollRef = useRef<HTMLDivElement>(null);
  const syncSourceRef = useRef<"left" | "right" | null>(null);
  const syncUnlockTimerRef = useRef<number | null>(null);
  const previewScrollCacheRef = useRef<PreviewScrollCache | null>(null);
  const leftScrollSyncRafRef = useRef<number | null>(null);
  const pendingLeftScrollElRef = useRef<HTMLElement | null>(null);
  const rightScrollSyncRafRef = useRef<number | null>(null);
  const pendingRightScrollElRef = useRef<HTMLDivElement | null>(null);
  const syncScrollRef = useRef(syncScroll);
  syncScrollRef.current = syncScroll && wordPanelVisible;
  const invalidatePreviewScrollCache = useCallback(() => { previewScrollCacheRef.current = null; }, []);

  const scheduleSyncUnlock = useCallback(() => {
    if (syncUnlockTimerRef.current !== null) {
      window.clearTimeout(syncUnlockTimerRef.current);
    }
    syncUnlockTimerRef.current = window.setTimeout(() => {
      syncSourceRef.current = null;
      syncUnlockTimerRef.current = null;
    }, 65);
  }, []);

  const scrollPreviewForZoom = useCallback((adjust: () => void) => {
    invalidatePreviewScrollCache();
    syncSourceRef.current = "left";
    adjust();
    scheduleSyncUnlock();
  }, [invalidatePreviewScrollCache, scheduleSyncUnlock]);

  const getPreviewScrollCache = useCallback((right: HTMLDivElement): PreviewScrollCache => {
    const pageNodes = Array.from(
      right.querySelectorAll<HTMLElement>("[data-page-line-start]")
    );
    const firstPage = pageNodes[0];
    const lastPage = pageNodes[pageNodes.length - 1];
    const signature = [
      right.scrollWidth,
      right.scrollHeight,
      right.clientHeight,
      pageNodes.length,
      firstPage?.dataset.pageLineStart || "",
      lastPage?.dataset.pageLineEnd || "",
    ].join(":");
    const cached = previewScrollCacheRef.current;
    if (cached?.signature === signature) return cached;

    const rightRect = right.getBoundingClientRect();
    const topOffset = right.scrollTop - rightRect.top;
    // Measure only the fixed-size page wrappers upfront; defer descendant block
    // measurements until a specific page is targeted so Chromium keeps
    // content-visibility: auto layout skipping intact for offscreen pages.
    const pages: PreviewPageAnchor[] = pageNodes.map((pageNode) => {
      const pageRect = pageNode.getBoundingClientRect();
      const lineStart = Number(pageNode.dataset.pageLineStart ?? -1);
      return {
        node: pageNode,
        top: pageRect.top + topOffset,
        height: pageRect.height,
        lineStart,
        lineEnd: Math.max(
          lineStart,
          Number(pageNode.dataset.pageLineEnd ?? lineStart)
        ),
        blocks: null,
      };
    });
    const next = { signature, pages };
    previewScrollCacheRef.current = next;
    return next;
  }, []);

  const alignPreviewToSourceLine = useCallback(
    (targetLine: number, desiredViewportY: number) => {
      const right = rightScrollRef.current;
      if (!right || right.clientHeight < 60) return;
      const rightMax = right.scrollHeight - right.clientHeight;
      if (rightMax <= 0) return;
      const cache = getPreviewScrollCache(right);
      if (cache.pages.length === 0) return;

      let page = cache.pages.find(
        (item) => item.lineStart <= targetLine && targetLine <= item.lineEnd
      );
      if (!page) {
        page = cache.pages.find((item) => item.lineStart <= targetLine) ||
          cache.pages[cache.pages.length - 1];
      }

      const pageBlocks = measurePageBlocks(right, page);
      let containing: PreviewLineAnchor | null = null;
      let previous: PreviewLineAnchor | null = null;
      let next: PreviewLineAnchor | null = null;
      for (const block of pageBlocks) {
        if (block.lineStart <= targetLine && targetLine <= block.lineEnd) {
          containing = block;
          break;
        }
        if (block.lineStart <= targetLine) previous = block;
        else if (!next) next = block;
      }

      const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
      let targetTop: number;
      if (containing) {
        const span = containing.lineEnd - containing.lineStart;
        const frac = span > 0 ? clamp01((targetLine - containing.lineStart) / span) : 0;
        targetTop = containing.top + frac * Math.max(0, containing.height - 24);
      } else if (previous && next && next.lineStart > previous.lineStart) {
        const frac = clamp01(
          (targetLine - previous.lineStart) / (next.lineStart - previous.lineStart)
        );
        targetTop = previous.top + frac * (next.top - previous.top);
      } else {
        const span = page.lineEnd - page.lineStart;
        const frac = span > 0 ? clamp01((targetLine - page.lineStart) / span) : 0;
        targetTop = page.top + 24 + frac * Math.max(0, page.height - 48);
      }

      const nextScrollTop = Math.max(
        0,
        Math.min(rightMax, targetTop - desiredViewportY)
      );
      if (Math.abs(right.scrollTop - nextScrollTop) < 0.5) return;
      syncSourceRef.current = "left";
      right.scrollTop = nextScrollTop;
      scheduleSyncUnlock();
    },
    [getPreviewScrollCache, scheduleSyncUnlock]
  );

  // Keep active editing line and corresponding Word preview block simultaneously visible at matching vertical eye level
  useEffect(() => {
    if (activeSourceLine === null || !syncScroll || !wordPanelVisible) return;
    if (syncSourceRef.current === "right") return;
    const right = rightScrollRef.current;
    if (!right || right.clientHeight < 60) return;

    let desiredY = Math.round(right.clientHeight * 0.35);
    const view = editorViewRef.current;
    if (view && activeSourceLine >= 0 && activeSourceLine + 1 <= view.state.doc.lines) {
      try {
        const lineInfo = view.state.doc.line(activeSourceLine + 1);
        const coords = view.coordsAtPos(lineInfo.from);
        const leftRect = view.scrollDOM.getBoundingClientRect();
        if (coords && leftRect.height > 0) {
          const relY = coords.top - leftRect.top;
          desiredY = Math.max(
            Math.round(right.clientHeight * 0.16),
            Math.min(Math.round(right.clientHeight * 0.72), Math.round(relY))
          );
        }
      } catch {}
    }

    const rafId = requestAnimationFrame(() => {
      alignPreviewToSourceLine(activeSourceLine, desiredY);
    });
    return () => cancelAnimationFrame(rafId);
  }, [activeSourceLine, syncScroll, editorViewRef, alignPreviewToSourceLine, wordPanelVisible, activeEditor, documentId]);

  const handleLeftPaneScroll = useCallback(
    (el: HTMLElement) => {
      if (!syncScrollRef.current) return;
      pendingLeftScrollElRef.current = el;
      if (leftScrollSyncRafRef.current !== null) return;
      leftScrollSyncRafRef.current = requestAnimationFrame(() => {
        leftScrollSyncRafRef.current = null;
        const scroller = pendingLeftScrollElRef.current;
        pendingLeftScrollElRef.current = null;
        if (
          !scroller || scroller !== editorViewRef.current?.scrollDOM ||
          !syncScrollRef.current ||
          syncSourceRef.current === "right"
        ) return;
        const right = rightScrollRef.current;
        if (!right) return;
        const leftMax = scroller.scrollHeight - scroller.clientHeight;
        const rightMax = right.scrollHeight - right.clientHeight;
        if (leftMax <= 0 || rightMax <= 0) return;

        const applyTop = (top: number) => {
          const next = Math.max(0, Math.min(rightMax, top));
          if (Math.abs(right.scrollTop - next) < 0.5) return;
          syncSourceRef.current = "left";
          right.scrollTop = next;
          scheduleSyncUnlock();
        };

        if (scroller.scrollTop <= 2) {
          applyTop(0);
          return;
        }
        if (scroller.scrollTop >= leftMax - 2) {
          applyTop(rightMax);
          return;
        }

        const view = editorViewRef.current;
        if (view) {
          try {
            const anchorOffset = Math.min(120, Math.round(scroller.clientHeight * 0.2));
            const block = view.lineBlockAtHeight(scroller.scrollTop + anchorOffset);
            const anchorLine = view.state.doc.lineAt(block.from).number - 1;
            alignPreviewToSourceLine(
              anchorLine,
              Math.min(120, Math.round(right.clientHeight * 0.2))
            );
            return;
          } catch {}
        }

        const ratio = Math.min(1, Math.max(0, scroller.scrollTop / leftMax));
        applyTop(ratio * rightMax);
      });
    },
    [scheduleSyncUnlock, editorViewRef, alignPreviewToSourceLine]
  );

  useEffect(() => {
    const scroller = activeEditor?.scrollDOM;
    if (!scroller || !syncScroll || !wordPanelVisible) return;
    const onScroll = () => handleLeftPaneScroll(scroller);
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [activeEditor, handleLeftPaneScroll, syncScroll, wordPanelVisible]);

  const handleRightPaneScroll = useCallback(
    (e: UIEvent<HTMLDivElement>) => {
      if (!syncScroll || !wordPanelVisible) return;
      if (syncSourceRef.current === "left") return;
      pendingRightScrollElRef.current = e.currentTarget;
      if (rightScrollSyncRafRef.current !== null) return;
      rightScrollSyncRafRef.current = requestAnimationFrame(() => {
        rightScrollSyncRafRef.current = null;
        const right = pendingRightScrollElRef.current;
        pendingRightScrollElRef.current = null;
        if (!right || !syncScrollRef.current || syncSourceRef.current === "left") return;
        const left = editorViewRef.current?.scrollDOM;
        if (!left) return;
        const rightMax = right.scrollHeight - right.clientHeight;
        const leftMax = left.scrollHeight - left.clientHeight;
        if (rightMax <= 0 || leftMax <= 0) return;

        if (right.scrollTop <= 2) {
          syncSourceRef.current = "right";
          left.scrollTop = 0;
          scheduleSyncUnlock();
          return;
        }
        if (right.scrollTop >= rightMax - 2) {
          syncSourceRef.current = "right";
          left.scrollTop = leftMax;
          scheduleSyncUnlock();
          return;
        }

        const view = editorViewRef.current;
        if (view) {
          try {
            const rightRect = right.getBoundingClientRect();
            const probeY = rightRect.top + Math.min(120, Math.round(right.clientHeight * 0.2));
            const allPages = right.querySelectorAll<HTMLElement>("[data-page-line-start]");
            const visiblePages: HTMLElement[] = [];
            for (const pg of allPages) {
              const r = pg.getBoundingClientRect();
              if (r.bottom >= rightRect.top - 40 && r.top <= rightRect.bottom + 40) {
                visiblePages.push(pg);
              } else if (visiblePages.length > 0 && r.top > rightRect.bottom + 40) {
                break;
              }
            }
            let bestLine: number | null = null;
            let bestDist = Infinity;
            for (const pg of visiblePages) {
              const blocks = pg.querySelectorAll<HTMLElement>("[data-line-start]");
              for (const blk of blocks) {
                const r = blk.getBoundingClientRect();
                if (r.height === 0) continue;
                const ls = Number(blk.dataset.lineStart ?? -1);
                const le = Number(blk.dataset.lineEnd ?? ls);
                if (ls < 0) continue;
                if (r.top <= probeY && r.bottom >= probeY) {
                  const frac = r.height > 0 ? Math.min(1, Math.max(0, (probeY - r.top) / r.height)) : 0;
                  bestLine = Math.round(ls + frac * (le - ls));
                  bestDist = 0;
                  break;
                }
                const dist = Math.abs(r.top - probeY);
                if (dist < bestDist) {
                  bestDist = dist;
                  bestLine = ls;
                }
              }
              if (bestDist === 0) break;
            }
            if (bestLine !== null && view.state.doc.lines > 0) {
              const clampedLine = Math.max(1, Math.min(view.state.doc.lines, bestLine + 1));
              const linePos = view.state.doc.line(clampedLine).from;
              const lb = view.lineBlockAt(linePos);
              const anchorOffset = Math.min(120, Math.round(left.clientHeight * 0.2));
              syncSourceRef.current = "right";
              left.scrollTop = Math.max(0, Math.min(leftMax, lb.top - anchorOffset));
              scheduleSyncUnlock();
              return;
            }
          } catch {}
        }

        syncSourceRef.current = "right";
        const ratio = Math.min(1, Math.max(0, right.scrollTop / rightMax));
        left.scrollTop = ratio * leftMax;
        scheduleSyncUnlock();
      });
    },
    [syncScroll, wordPanelVisible, scheduleSyncUnlock, editorViewRef]
  );

  const handlePreviewSelectionSync = useCallback(() => {
    const right = rightScrollRef.current;
    const view = editorViewRef.current;
    if (!right || !view) return;
    const ownerDocument = right.ownerDocument;
    const selection = ownerDocument.getSelection();
    if (!selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (!right.contains(range.commonAncestorContainer)) return;

    const startBlock = previewBlockElement(range.startContainer, right);
    const endBlock = previewBlockElement(range.endContainer, right);
    if (!startBlock || !endBlock) return;
    const startLines = previewBlockLineRange(startBlock);
    const endLines = previewBlockLineRange(endBlock);
    if (!startLines || !endLines) return;

    const source = view.state.doc.toString();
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
      if (cursor === null) return;
      const anchor = Math.max(0, Math.min(source.length, cursor));
      syncSourceRef.current = "right";
      view.dispatch({
        selection: { anchor, head: anchor },
        effects: EditorView.scrollIntoView(anchor, { y: "center" }),
      });
      scheduleSyncUnlock();
      return;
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

    if (from === null || to === null) return;
    const anchor = Math.max(0, Math.min(source.length, from));
    const head = Math.max(anchor, Math.min(source.length, to));
    syncSourceRef.current = "right";
    view.dispatch({
      selection: { anchor, head },
      effects: EditorView.scrollIntoView(anchor, { y: "center" }),
    });
    scheduleSyncUnlock();
  }, [editorViewRef, scheduleSyncUnlock]);

  useEffect(() => {
    return () => {
      if (syncUnlockTimerRef.current !== null) {
        window.clearTimeout(syncUnlockTimerRef.current);
      }
      if (leftScrollSyncRafRef.current !== null) {
        cancelAnimationFrame(leftScrollSyncRafRef.current);
        leftScrollSyncRafRef.current = null;
      }
      pendingLeftScrollElRef.current = null;
      previewScrollCacheRef.current = null;
    };
  }, []);

  return {
    rightScrollRef, handleRightPaneScroll,
    handlePreviewSelectionSync, invalidatePreviewScrollCache, scrollPreviewForZoom,
  };
}
