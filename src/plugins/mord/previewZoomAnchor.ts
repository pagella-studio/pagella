type Point = { x: number; y: number };

export interface PreviewZoomAnchor {
  page: HTMLElement;
  offset: Point;
  pageFraction: Point;
}

function viewportOrigin(scroller: HTMLElement) {
  const bounds = scroller.getBoundingClientRect();
  return { x: bounds.left + scroller.clientLeft, y: bounds.top + scroller.clientTop };
}

export function capturePreviewZoomAnchor(scroller: HTMLElement, focus?: Point): PreviewZoomAnchor | null {
  const origin = viewportOrigin(scroller);
  const x = focus?.x ?? origin.x + scroller.clientWidth / 2;
  const y = focus?.y ?? origin.y + scroller.clientHeight / 2;
  let nearest = Infinity;
  let anchor: PreviewZoomAnchor | null = null;
  for (const page of scroller.querySelectorAll<HTMLElement>("[data-page-idx]")) {
    const rect = page.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const pageX = Math.min(rect.right, Math.max(rect.left, x));
    const pageY = Math.min(rect.bottom, Math.max(rect.top, y));
    const distance = Math.hypot(x - pageX, y - pageY);
    if (distance >= nearest) continue;
    nearest = distance;
    anchor = {
      page,
      offset: { x: pageX - origin.x, y: pageY - origin.y },
      pageFraction: { x: (pageX - rect.left) / rect.width, y: (pageY - rect.top) / rect.height },
    };
    if (distance === 0) break;
  }
  return anchor;
}

export function restorePreviewZoomAnchor(scroller: HTMLElement, anchor: PreviewZoomAnchor) {
  if (!scroller.contains(anchor.page)) return;
  const origin = viewportOrigin(scroller);
  const page = anchor.page.getBoundingClientRect();
  scroller.scrollBy({
    left: page.left + page.width * anchor.pageFraction.x - origin.x - anchor.offset.x,
    top: page.top + page.height * anchor.pageFraction.y - origin.y - anchor.offset.y,
    behavior: "instant",
  });
}
