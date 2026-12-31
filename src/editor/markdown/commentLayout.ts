export interface CommentAnchorPosition {
  from: number;
  kind: "inline" | "gap";
  x: number;      // inline: bar center x (relative to host); gap: textRight
  top: number;    // inline: bar top; gap: collapsed row y
  bottom: number; // inline: bar bottom; gap: same as top
}

export interface CommentCardLayout {
  from: number;
  kind: "inline" | "gap";
  side: "left" | "right";
  left: number;
  top: number;
  width: number;
  height: number;
  anchorY: number;
  barX: number;
  barBottom: number;
  elbowY: number;
  iconLeft: number;
  iconTop: number;
  iconSize: number;
}

export interface CommentLayoutOptions {
  hostWidth: number;
  hostHeight: number;
  paperLeft: number;
  paperRight: number;
  textLeft: number;
  textRight: number;
  cardWidth?: number;
  minCardWidth?: number;
  estimateHeight?: number;
  topOffset?: number;
  gap?: number;
  edge?: number;
  sideOffset?: number;
  iconSize?: number;
}

export const COMMENT_CARD_MIN_WIDTH = 120;
export const COMMENT_CARD_MAX_WIDTH = 240;

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Place comment cards in the paper's side margins, sorted by anchor height.
 * Inline comments on the left half of the text column go to the left margin;
 * comments on the right half (and standalone gap rows) go to the right margin.
 * Each side's width adapts to its own margin space (between 120px and 240px),
 * avoids overlap independently, and stays clamped inside the host.
 * Inline anchors route a vertical and horizontal lead through the line spacing
 * to a margin icon; gap anchors only need the icon and the curve to the card.
 */
export function layoutCommentCards(
  anchors: readonly CommentAnchorPosition[],
  heights: ReadonlyMap<number, number>,
  options: CommentLayoutOptions,
): CommentCardLayout[] {
  const { hostWidth, hostHeight, paperLeft, paperRight, textLeft, textRight } = options;
  const edge = options.edge ?? 8;
  const gap = options.gap ?? 8;
  const sideOffset = options.sideOffset ?? 14;
  const topOffset = options.topOffset ?? 12;
  const estimateHeight = options.estimateHeight ?? 64;
  const iconSize = options.iconSize ?? 18;
  const maxCardWidth = options.cardWidth ?? COMMENT_CARD_MAX_WIDTH;
  const minCardWidth = options.minCardWidth ?? COMMENT_CARD_MIN_WIDTH;
  const maxFit = hostWidth - edge * 2;
  const rightAvailable = hostWidth - edge - (paperRight + sideOffset);
  const leftAvailable = (paperLeft - sideOffset) - edge;
  const rightWidth = round2(Math.max(minCardWidth, Math.min(maxCardWidth, rightAvailable, maxFit)));
  const leftWidth = round2(Math.max(minCardWidth, Math.min(maxCardWidth, leftAvailable, maxFit)));
  const rightCardLeft = Math.max(edge, Math.min(paperRight + sideOffset, hostWidth - edge - rightWidth));
  const leftCardLeft = Math.max(edge, Math.min(paperLeft - sideOffset - leftWidth, hostWidth - edge - leftWidth));
  const leftCardRight = leftCardLeft + leftWidth;
  const centerX = (textLeft + textRight) / 2;

  const rightIconMax = Math.max(4, rightCardLeft - iconSize - 8);
  const rightIconBase = Math.max(4, Math.min(textRight + 6, rightIconMax));
  const leftIconMin = leftCardRight + 8;
  const leftIconBase = Math.max(4, Math.min(
    Math.max(textLeft - 6 - iconSize, leftIconMin),
    hostWidth - iconSize - 4,
  ));

  const sorted = anchors
    .map(anchor => ({
      anchor,
      side: (anchor.kind === "inline" && anchor.x <= centerX ? "left" : "right") as "left" | "right",
      elbowY: anchor.kind === "inline" ? anchor.bottom + 4 : anchor.top,
    }))
    .sort((a, b) => a.elbowY - b.elbowY || a.anchor.from - b.anchor.from);
  const cards: CommentCardLayout[] = [];
  const placedIcons: Record<"left" | "right", { left: number; top: number }[]> = { left: [], right: [] };
  const previousBottom: Record<"left" | "right", number> = {
    left: Number.NEGATIVE_INFINITY,
    right: Number.NEGATIVE_INFINITY,
  };

  for (const { anchor, side, elbowY } of sorted) {
    const height = Math.max(1, heights.get(anchor.from) ?? estimateHeight);
    const width = side === "right" ? rightWidth : leftWidth;
    const desiredTop = Math.max(edge, elbowY - topOffset, previousBottom[side] + gap);
    const maxTop = Math.max(edge, hostHeight - edge - height);
    const top = Math.min(desiredTop, maxTop);
    const barX = anchor.kind === "inline" ? anchor.x : textRight;
    const barBottom = anchor.kind === "inline" ? anchor.bottom : anchor.top;
    const iconTop = elbowY - iconSize / 2;
    const sideIcons = placedIcons[side];
    const overlapsPlacedIcon = (candidate: number) => sideIcons.some(icon =>
      Math.abs(icon.top - iconTop) < iconSize + 2 &&
      candidate < icon.left + iconSize + 2 && candidate + iconSize + 2 > icon.left);
    let iconLeft = side === "right" ? rightIconBase : leftIconBase;
    const iconStep = iconSize + 2;
    if (overlapsPlacedIcon(iconLeft)) {
      if (side === "right") {
        let candidate = rightIconBase;
        while (candidate + iconStep <= rightIconMax) {
          candidate += iconStep;
          if (!overlapsPlacedIcon(candidate)) {
            iconLeft = candidate;
            break;
          }
        }
      } else {
        let candidate = leftIconBase;
        while (candidate - iconStep >= leftIconMin) {
          candidate -= iconStep;
          if (!overlapsPlacedIcon(candidate)) {
            iconLeft = candidate;
            break;
          }
        }
      }
    }
    sideIcons.push({ left: iconLeft, top: iconTop });
    cards.push({
      from: anchor.from,
      kind: anchor.kind,
      side,
      left: round2(side === "right" ? rightCardLeft : leftCardLeft),
      top: round2(top),
      width,
      height,
      anchorY: round2(elbowY),
      barX: round2(barX),
      barBottom: round2(barBottom),
      elbowY: round2(elbowY),
      iconLeft: round2(iconLeft),
      iconTop: round2(iconTop),
      iconSize,
    });
    previousBottom[side] = top + height;
  }

  return cards;
}
