import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ZoomIn, ZoomOut, Maximize2, PanelLeft } from "lucide-react";
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist";
import type { WorkspaceTabViews } from "../workspaceTabs";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?worker&url";
import { workspaceSeparatorClass } from "../../components/WorkspaceSplit";
import { PaperThemeSwitch, usePaperTheme } from "../../components/PaperThemeSwitch";
import { formatBackendError, t, useI18n } from "../../i18n";
import { usePreviewServices } from "../previewContext";
import { useAutoHideBar } from "../../utils/useAutoHideBar";
import type { PluginFileViewerToolbarItem } from "../../types";
import "./reader.css";

GlobalWorkerOptions.workerSrc = worker;
const base = new URL(import.meta.env.DEV ? "/node_modules/pdfjs-dist/" : "/pdfjs/", location.href).href;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const GAP = 16;

type Book = { pdf: PDFDocumentProxy; width: number; height: number };

type ReaderProps = Pick<WorkspaceTabViews, "openContextMenu"> & { visible: boolean };

export default function PdfReader({ path, visible, openContextMenu }: ReaderProps & { path: string }) {
  const { t: tr } = useI18n();
  const [book, setBook] = useState<Book>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let disposed = false;
    let task: ReturnType<typeof getDocument> | undefined;
    async function load() {
      const data = await invoke<ArrayBuffer>("read_pdf_file", { path });
      if (disposed) return;
      task = getDocument({
        data, cMapUrl: base + "cmaps/", cMapPacked: true,
        standardFontDataUrl: base + "standard_fonts/", wasmUrl: base + "wasm/", iccUrl: base + "iccs/",
      });
      const pdf = await task.promise;
      const first = await pdf.getPage(1);
      const { width, height } = first.getViewport({ scale: 4 / 3 });
      if (!disposed) setBook({ pdf, width, height });
    }
    setError("");
    setBook(undefined);
    load().catch(err => {
      if (!disposed) setError(err?.name === "PasswordException" ? t("pdf.passwordUnsupported")
        : err?.name === "InvalidPDFException" ? t("pdf.invalidPdf") : formatBackendError(err));
    });
    return () => {
      disposed = true;
      void task?.destroy();
    };
  }, [path, attempt]);

  if (book) return <Pages book={book} path={path} visible={visible} openContextMenu={openContextMenu} />;
  return <div className="m-auto p-5 text-center text-sm text-(--text-secondary)">
    {error ? <><p>{tr("pdf.cannotOpen")}</p><p className="my-2 break-all">{error}</p>
      <button className="cursor-pointer underline" onClick={() => setAttempt(n => n + 1)}>{tr("pdf.retry")}</button></> : tr("pdf.reading")}
  </div>;
}

function Sheet({ pdf, number, width: displayWidth }: { pdf: PDFDocumentProxy; number: number; width: number }) {
  const { t: tr } = useI18n();
  const ref = useRef<HTMLCanvasElement>(null);
  // Scale the existing canvas during a gesture, then rasterize at the final size.
  const [width, setWidth] = useState(displayWidth);
  useEffect(() => {
    if (width === displayWidth) return;
    const timer = window.setTimeout(() => setWidth(displayWidth), 100);
    return () => window.clearTimeout(timer);
  }, [displayWidth, width]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const canvas = ref.current!;
    let disposed = false;
    let task: RenderTask | undefined;
    async function draw() {
      const page = await pdf.getPage(number);
      if (disposed) return;
      const natural = page.getViewport({ scale: 1 });
      const height = width * natural.height / natural.width;
      canvas.parentElement!.style.aspectRatio = String(natural.width / natural.height);
      // Bound canvas memory at high zoom and on high-DPI displays.
      const ratio = Math.min(window.devicePixelRatio, Math.sqrt(8_000_000 / (width * height)), 8192 / Math.max(width, height));
      const viewport = page.getViewport({ scale: width * ratio / natural.width });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      task = page.render({ canvas, viewport });
      await task.promise;
    }
    setFailed(false);
    draw().catch(() => { if (!disposed) setFailed(true); });
    return () => {
      disposed = true;
      task?.cancel();
      canvas.width = canvas.height = 0;
    };
  }, [pdf, number, width]);
  return <>{failed && <span className="absolute inset-0 grid place-items-center text-red-600">{tr("pdf.pageRenderFailed", { page: number })}</span>}
    <canvas ref={ref} aria-label={tr("pdf.pageAria", { page: number })} className="block size-full" /></>;
}

function usePageVisibility(visible: boolean, count: number) {
  const [near, setNear] = useState(new Set<number>());
  const scroll = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!visible) return;
    const node = scroll.current!;
    const observer = new IntersectionObserver(entries => {
      setNear(prev => {
        const next = new Set(prev);
        for (const entry of entries) {
          const n = Number((entry.target as HTMLElement).dataset.number);
          if (entry.isIntersecting) next.add(n);
          else next.delete(n);
        }
        return next;
      });
    }, { root: node, rootMargin: "400px" });
    for (const page of grid.current!.children) observer.observe(page);
    return () => observer.disconnect();
  }, [visible, count]);

  return { scroll, grid, near };
}

function ThumbnailPanel({ book, current, jump, visible, width, setWidth }: {
  book: Book; current: number; jump: (page: number) => void; visible: boolean;
  width: number; setWidth: (width: number) => void;
}) {
  const { t: tr } = useI18n();
  const reducedMotion = useReducedMotion();
  const drag = useRef<{ x: number; width: number } | null>(null);
  const { scroll, grid, near } = usePageVisibility(visible, book.pdf.numPages);

  useEffect(() => {
    if (!visible) return;
    const node = scroll.current!;
    const button = grid.current!.children[current - 1] as HTMLElement;
    const reveal = () => {
      const top = button.offsetTop - 6;
      const bottom = button.offsetTop + button.offsetHeight + 6;
      if (top < node.scrollTop) node.scrollTop = top;
      else if (bottom > node.scrollTop + node.clientHeight) node.scrollTop = bottom - node.clientHeight;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(node);
    return () => observer.disconnect();
  }, [current, visible, grid, scroll]);

  const panelWidth = `min(${width}px, 45cqw)`;
  return <motion.aside aria-label={tr("pdf.outlineAria")}
    initial={{ "--outline-open": 0, opacity: 0 }}
    animate={{ "--outline-open": 1, opacity: 1 }}
    exit={{ "--outline-open": 0, opacity: 0 }}
    transition={{ duration: reducedMotion ? 0 : 0.24, ease: [0.22, 1, 0.36, 1] }}
    style={{ width: `calc(${panelWidth} * var(--outline-open, 1))` }}
    className="relative flex shrink-0 bg-(--surface-1)">
    <div ref={scroll} className="pdf-thumbnails min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
      <div ref={grid} style={{ width: `calc(${panelWidth} - 1px)` }} className="relative flex flex-col gap-4 px-5 py-4">
        {Array.from({ length: book.pdf.numPages }, (_, i) => {
          const number = i + 1;
          return <button key={number} data-number={number} aria-label={tr("pdf.viewPageAria", { page: number })}
            aria-current={current === number ? "page" : undefined} onClick={() => jump(number)}
            className="group flex cursor-pointer flex-col items-center gap-1.5 text-xs tabular-nums text-(--text-secondary)">
            <span className="pdf-thumbnail relative block w-full shadow-sm" style={{ aspectRatio: book.width / book.height }}>
              {visible && near.has(number) && <Sheet pdf={book.pdf} number={number} width={width - 40} />}
            </span>
            <span>{number}</span>
          </button>;
        })}
      </div>
    </div>
    <div role="separator" aria-label={tr("pdf.resizeOutlineAria")} aria-orientation="vertical" tabIndex={0}
      aria-valuenow={width} aria-valuemin={108} aria-valuemax={360}
      className={workspaceSeparatorClass(true)}
      onKeyDown={e => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        setWidth(clamp(width + (e.key === "ArrowLeft" ? -8 : 8), 108, 360));
      }}
      onPointerDown={e => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, width: e.currentTarget.parentElement!.offsetWidth };
      }}
      onPointerMove={e => {
        if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        setWidth(clamp(drag.current.width + e.clientX - drag.current.x, 108, 360));
      }}
      onLostPointerCapture={() => { drag.current = null; }}
    />
  </motion.aside>;
}

function SelectableText({ pdf, number, width }: { pdf: PDFDocumentProxy; number: number; width: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current!.style.setProperty("--page-width", String(width));
  }, [width]);

  useEffect(() => {
    const container = ref.current!;
    let disposed = false;
    let layer: TextLayer | undefined;
    async function render() {
      const page = await pdf.getPage(number);
      if (disposed) return;
      const viewport = page.getViewport({ scale: 1 });
      // Text uses CSS pixels, independent of the canvas rasterization scale.
      container.style.setProperty("--total-scale-factor", `calc(var(--page-width) * ${page.userUnit / viewport.width})`);
      layer = new TextLayer({ container, viewport, textContentSource: page.streamTextContent() });
      await layer.render();
    }
    render().catch(error => {
      if (!disposed) console.warn(`PDF page ${number} text layer load failed`, error);
    });
    return () => {
      disposed = true;
      layer?.cancel();
      container.replaceChildren();
    };
  }, [pdf, number]);
  return <div ref={ref} className="pdf-text-layer" />;
}

type PdfLinkItem = {
  key: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  left: string;
  top: string;
  width: string;
  height: string;
  url?: string;
  dest?: string | unknown[];
  resolvedPage?: number | null;
};

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
const MOD_KEY_LABEL = IS_MAC ? "Cmd" : "Ctrl";

async function resolvePdfDestinationPage(
  pdf: PDFDocumentProxy,
  dest: string | unknown[]
): Promise<number | null> {
  try {
    const resolved = typeof dest === "string" ? await pdf.getDestination(dest) : dest;
    const ref = Array.isArray(resolved) ? resolved[0] : null;
    if (ref && typeof ref === "object") {
      const pageIndex = await pdf.getPageIndex(ref as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
      return pageIndex + 1;
    }
    if (typeof ref === "number") {
      return ref + 1;
    }
  } catch (error) {
    console.warn("Unable to resolve PDF internal link destination", error);
  }
  return null;
}

function sanitizePdfUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:") {
      return parsed.href;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function LinkLayer({
  pdf,
  number,
  hoveredLinkKey,
  onLinksLoaded,
}: {
  pdf: PDFDocumentProxy;
  number: number;
  hoveredLinkKey: string | null;
  onLinksLoaded: (pageNumber: number, items: PdfLinkItem[]) => void;
}) {
  const [links, setLinks] = useState<PdfLinkItem[]>([]);

  useEffect(() => {
    let disposed = false;
    async function load() {
      const page = await pdf.getPage(number);
      if (disposed) return;
      const viewport = page.getViewport({ scale: 1 });
      const annotations = await page.getAnnotations({ intent: "display" });
      if (disposed) return;

      const items: PdfLinkItem[] = [];
      annotations.forEach((ann, index) => {
        if (!ann || ann.subtype !== "Link" || !Array.isArray(ann.rect) || ann.rect.length !== 4) {
          return;
        }
        const url = sanitizePdfUrl(ann.url ?? ann.unsafeUrl);
        const dest =
          typeof ann.dest === "string" || Array.isArray(ann.dest) ? ann.dest : undefined;
        if (!url && !dest) return;

        const [rx1, ry1, rx2, ry2] = ann.rect as [number, number, number, number];
        const [vx1, vy1] = viewport.convertToViewportPoint(rx1, ry1);
        const [vx2, vy2] = viewport.convertToViewportPoint(rx2, ry2);
        const xMin = Math.min(vx1, vx2);
        const xMax = Math.max(vx1, vx2);
        const yMin = Math.min(vy1, vy2);
        const yMax = Math.max(vy1, vy2);
        if (xMax <= xMin || yMax <= yMin) return;

        const x1 = xMin / viewport.width;
        const y1 = yMin / viewport.height;
        const x2 = xMax / viewport.width;
        const y2 = yMax / viewport.height;

        items.push({
          key: String(ann.id ?? `${number}-${index}`),
          x1,
          y1,
          x2,
          y2,
          left: `${x1 * 100}%`,
          top: `${y1 * 100}%`,
          width: `${(x2 - x1) * 100}%`,
          height: `${(y2 - y1) * 100}%`,
          url,
          dest,
        });
      });

      setLinks(items);
      onLinksLoaded(number, items);
    }

    load().catch((error) => {
      if (!disposed) console.warn(`PDF page ${number} link layer load failed`, error);
    });
    return () => {
      disposed = true;
      onLinksLoaded(number, []);
    };
  }, [pdf, number, onLinksLoaded]);

  if (links.length === 0) return null;
  return (
    <div className="pdf-link-layer">
      {links.map((link) => (
        <a
          key={link.key}
          href={link.url || "#"}
          data-hovered={hoveredLinkKey === link.key ? "true" : undefined}
          style={{
            left: link.left,
            top: link.top,
            width: link.width,
            height: link.height,
          }}
          onClick={(event) => {
            // Navigation is handled once in pdf-scroll's Ctrl+mousedown capture handler.
            event.preventDefault();
            event.stopPropagation();
          }}
        />
      ))}
    </div>
  );
}

function ViewerToolbarSlot({ item, path, visible }: { item: PluginFileViewerToolbarItem; path: string; visible: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = "";
    const cleanup = item.render(el, { path, ext: "pdf", visible });
    return () => {
      try {
        if (typeof cleanup === "function") cleanup();
      } catch {}
      el.innerHTML = "";
    };
  }, [item, path]);
  return <div ref={ref} className="inline-flex items-center" />;
}

function Pages({ book, path, visible, openContextMenu }: ReaderProps & { book: Book; path: string }) {
  const { t: tr } = useI18n();
  const { isDarkUi, fileViewerToolbarItems } = usePreviewServices();
  const pdfToolbarItems = useMemo(
    () => fileViewerToolbarItems.filter((item) => item.extensions.includes("pdf")),
    [fileViewerToolbarItems]
  );
  const [paperTheme, setPaperTheme] = usePaperTheme(isDarkUi);
  const [manual, setManual] = useState<number | null>(null);
  const [available, setAvailable] = useState(0);
  const [current, setCurrent] = useState(1);
  const [outline, setOutline] = useState(true);
  const [outlineWidth, setOutlineWidth] = useState(168);
  const toolbarAutoHide = useAutoHideBar(false);
  const [ctrlHeld, setCtrlHeld] = useState(false);
  const ctrlHeldRef = useRef(false);
  ctrlHeldRef.current = ctrlHeld;

  const linksByPageRef = useRef<Map<number, PdfLinkItem[]>>(new Map());
  const hoveredLinkRef = useRef<{ page: number; link: PdfLinkItem; x: number; y: number } | null>(null);
  const tooltipTimerRef = useRef<number | null>(null);
  const tooltipElRef = useRef<HTMLDivElement>(null);
  const [hoveredLink, setHoveredLink] = useState<{ page: number; key: string } | null>(null);
  const [tooltip, setTooltip] = useState<{
    visible: boolean;
    x: number;
    y: number;
    title: string;
    subtitle: string;
    linkKey: string;
  } | null>(null);

  const handleLinksLoaded = useCallback((pageNumber: number, items: PdfLinkItem[]) => {
    if (items.length > 0) {
      linksByPageRef.current.set(pageNumber, items);
    } else {
      linksByPageRef.current.delete(pageNumber);
    }
  }, []);

  const hideLinkTooltip = useCallback(() => {
    if (tooltipTimerRef.current !== null) {
      window.clearTimeout(tooltipTimerRef.current);
      tooltipTimerRef.current = null;
    }
    hoveredLinkRef.current = null;
    setHoveredLink((prev) => (prev === null ? prev : null));
    setTooltip((prev) => (prev && prev.visible ? { ...prev, visible: false } : prev));
  }, []);

  const buildTooltipContent = useCallback((link: PdfLinkItem) => {
    if (link.url) {
      return {
        title: link.url,
        subtitle: t("pdf.openLinkHint", { mod: MOD_KEY_LABEL }),
      };
    }
    return {
      title: link.resolvedPage ? t("pdf.pageLabel", { page: link.resolvedPage }) : t("pdf.internalDest"),
      subtitle: t("pdf.jumpHint", { mod: MOD_KEY_LABEL }),
    };
  }, []);

  const showTooltipForLink = useCallback(
    (link: PdfLinkItem, clientX: number, clientY: number) => {
      const { title, subtitle } = buildTooltipContent(link);
      setTooltip({
        visible: true,
        x: clientX,
        y: clientY,
        title,
        subtitle,
        linkKey: link.key,
      });
      if (!link.url && link.dest && link.resolvedPage === undefined) {
        void resolvePdfDestinationPage(book.pdf, link.dest).then((pageNum) => {
          link.resolvedPage = pageNum;
          if (pageNum && hoveredLinkRef.current?.link.key === link.key) {
            setTooltip((prev) =>
              prev && prev.linkKey === link.key && prev.visible
                ? { ...prev, title: t("pdf.pageLabel", { page: pageNum }) }
                : prev
            );
          }
        });
      }
    },
    [book.pdf, buildTooltipContent]
  );

  const { scroll, grid, near } = usePageVisibility(visible, book.pdf.numPages);

  useEffect(() => {
    const win = scroll.current?.ownerDocument.defaultView ?? window;
    const updateModifier = (event: KeyboardEvent) => {
      const held = event.ctrlKey || event.metaKey;
      setCtrlHeld(held);
      if (held && hoveredLinkRef.current) {
        if (tooltipTimerRef.current !== null) {
          window.clearTimeout(tooltipTimerRef.current);
          tooltipTimerRef.current = null;
        }
        const cur = hoveredLinkRef.current;
        showTooltipForLink(cur.link, cur.x, cur.y);
      }
    };
    const clearModifier = () => {
      setCtrlHeld(false);
      hideLinkTooltip();
    };
    win.addEventListener("keydown", updateModifier);
    win.addEventListener("keyup", updateModifier);
    win.addEventListener("blur", clearModifier);
    return () => {
      win.removeEventListener("keydown", updateModifier);
      win.removeEventListener("keyup", updateModifier);
      win.removeEventListener("blur", clearModifier);
    };
  }, [hideLinkTooltip, scroll, showTooltipForLink]);

  useEffect(() => {
    if (!visible) hideLinkTooltip();
    return () => hideLinkTooltip();
  }, [visible, hideLinkTooltip]);

  useLayoutEffect(() => {
    const el = tooltipElRef.current;
    if (!el || !tooltip?.visible) return;
    const win = el.ownerDocument.defaultView ?? window;
    const rect = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(tooltip.x + 12, win.innerWidth - rect.width - 8));
    const top =
      tooltip.y < rect.height + 18
        ? tooltip.y + 18
        : tooltip.y - rect.height - 10;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(Math.max(8, top))}px`;
  }, [tooltip]);
  const position = useRef({ top: 0, left: 0 });
  const jumpTop = useRef<number | null>(null);
  const anchor = useRef<{ index: number; x: number; y: number; left: number; top: number } | null>(null);
  const count = book.pdf.numPages;
  const fitWidth = Math.max(32, available - 2 * GAP);
  const zoom = manual ?? fitWidth / book.width;
  const width = manual === null ? fitWidth : book.width * manual;
  const columns = clamp(Math.floor((available - GAP) / (width + GAP)), 1, count);

  useEffect(() => {
    if (!visible) return;
    const node = scroll.current!;
    const restoreScroll = () => {
      if (node.scrollTop !== position.current.top || node.scrollLeft !== position.current.left) {
        node.scrollTo(position.current);
      }
    };
    restoreScroll();
    const dockHost = node.closest<HTMLElement>("[data-dock-host]");
    dockHost?.addEventListener("md-dock-reparent", restoreScroll);
    return () => {
      dockHost?.removeEventListener("md-dock-reparent", restoreScroll);
    };
  }, [visible]);

  const remember = useCallback((event?: WheelEvent) => {
    const node = scroll.current!;
    const rect = node.getBoundingClientRect();
    const left = event ? event.clientX - rect.left : node.clientWidth / 2;
    const top = event ? event.clientY - rect.top : node.clientHeight / 2;
    const hit = node.ownerDocument.elementFromPoint(rect.left + left, rect.top + top)?.closest<HTMLElement>("[data-page]");
    const selected = grid.current!.children[current - 1] as HTMLElement;
    const selectedBox = selected.getBoundingClientRect();
    const keepSelected = !event && selectedBox.top < rect.bottom && selectedBox.bottom > rect.top;
    const page = !keepSelected && hit && grid.current!.contains(hit) ? hit : selected;
    const box = page.getBoundingClientRect();
    anchor.current = { index: Number(page.dataset.page) - 1, left, top,
      x: clamp((rect.left + left - box.left) / box.width, 0, 1),
      y: clamp((rect.top + top - box.top) / box.height, 0, 1) };
  }, [current]);

  useEffect(() => {
    if (!visible) return;
    const node = scroll.current!;
    const owner = node.ownerDocument.defaultView ?? window;
    let settleTimer: number | undefined;
    const commitWidth = () => {
      const nextWidth = node.clientWidth;
      if (!nextWidth || nextWidth === available) return;
      if (available) remember();
      setAvailable(nextWidth);
    };
    if (available === 0 && node.clientWidth > 0) {
      commitWidth();
    }
    const resize = new ResizeObserver(() => {
      const nextWidth = node.clientWidth;
      if (!nextWidth || nextWidth === available) return;
      if (available === 0) {
        commitWidth();
        return;
      }
      if (settleTimer !== undefined) owner.clearTimeout(settleTimer);
      settleTimer = owner.setTimeout(() => {
        settleTimer = undefined;
        commitWidth();
      }, 85);
    });
    resize.observe(node);
    return () => {
      resize.disconnect();
      if (settleTimer !== undefined) owner.clearTimeout(settleTimer);
    };
  }, [visible, available, remember]);

  useLayoutEffect(() => {
    const point = anchor.current;
    if (!point) return;
    anchor.current = null;
    const node = scroll.current!;
    const page = grid.current!.children[point.index] as HTMLElement;
    const box = page.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    node.scrollBy(box.left - rect.left + point.x * box.width - point.left,
      box.top - rect.top + point.y * box.height - point.top);
    setCurrent(point.index + 1);
    jumpTop.current = node.scrollTop;
  }, [width, columns, manual, available]);

  const changeZoom = useCallback((step: number, event?: WheelEvent) => {
    remember(event);
    setManual(prev => {
      const from = prev ?? zoom;
      if (event) return clamp(from * Math.exp(-step / 750), 0.1, 5);
      return step ? clamp(from + step, 0.1, 5) : 1;
    });
  }, [zoom, remember]);

  useEffect(() => {
    const node = scroll.current!;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey || !event.deltaY) return;
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? node.clientHeight : 1;
      changeZoom(event.deltaY * unit, event);
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [changeZoom]);

  const jump = useCallback((n: number) => {
    const page = clamp(Math.round(n) || current, 1, count);
    setCurrent(page);
    const target = grid.current!.children[page - 1] as HTMLElement;
    const node = scroll.current!;
    node.scrollTo({ top: target.offsetTop - GAP, left: target.offsetLeft - GAP });
    jumpTop.current = node.scrollTop;
  }, [count, current, grid, scroll]);

  const activatePdfLink = useCallback((link: PdfLinkItem) => {
    hideLinkTooltip();
    if (link.url) {
      void invoke("open_path_in_system", {
        path: link.url,
        revealInFolder: false,
      });
      return;
    }
    if (link.dest) {
      if (link.resolvedPage) {
        jump(link.resolvedPage);
        return;
      }
      void resolvePdfDestinationPage(book.pdf, link.dest).then((pageNum) => {
        link.resolvedPage = pageNum;
        if (pageNum) jump(pageNum);
      });
    }
  }, [book.pdf, hideLinkTooltip, jump]);

  const findLinkAtPointer = useCallback((target: EventTarget | null, clientX: number, clientY: number) => {
    const el = target instanceof Element ? target : null;
    const pageEl = el?.closest<HTMLElement>("[data-page]");
    if (!pageEl) return null;
    const pageNo = Number(pageEl.dataset.page);
    const items = linksByPageRef.current.get(pageNo);
    if (!items || items.length === 0) return null;
    const rect = pageEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = (clientX - rect.left) / rect.width;
    const ny = (clientY - rect.top) / rect.height;
    for (const item of items) {
      if (nx >= item.x1 && nx <= item.x2 && ny >= item.y1 && ny <= item.y2) {
        return { page: pageNo, link: item };
      }
    }
    return null;
  }, []);

  const handleScrollPointerMove = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const modHeld = event.ctrlKey || event.metaKey;
    if (modHeld !== ctrlHeldRef.current) setCtrlHeld(modHeld);

    // Do not show link tooltip while dragging to select text.
    if (event.buttons !== 0) {
      if (hoveredLinkRef.current) hideLinkTooltip();
      return;
    }

    const hit = findLinkAtPointer(event.target, event.clientX, event.clientY);
    if (!hit) {
      if (hoveredLinkRef.current) hideLinkTooltip();
      return;
    }

    const prevKey = hoveredLinkRef.current?.link.key;
    hoveredLinkRef.current = { page: hit.page, link: hit.link, x: event.clientX, y: event.clientY };
    setHoveredLink((prev) =>
      prev && prev.page === hit.page && prev.key === hit.link.key
        ? prev
        : { page: hit.page, key: hit.link.key }
    );

    if (modHeld) {
      if (tooltipTimerRef.current !== null) {
        window.clearTimeout(tooltipTimerRef.current);
        tooltipTimerRef.current = null;
      }
      showTooltipForLink(hit.link, event.clientX, event.clientY);
      return;
    }

    if (prevKey === hit.link.key) {
      setTooltip((prev) =>
        prev && prev.visible && prev.linkKey === hit.link.key
          ? { ...prev, x: event.clientX, y: event.clientY }
          : prev
      );
      return;
    }

    if (tooltipTimerRef.current !== null) {
      window.clearTimeout(tooltipTimerRef.current);
      tooltipTimerRef.current = null;
    }
    setTooltip((prev) => (prev && prev.visible ? { ...prev, visible: false } : prev));
    const win = event.currentTarget.ownerDocument.defaultView ?? window;
    tooltipTimerRef.current = win.setTimeout(() => {
      tooltipTimerRef.current = null;
      const cur = hoveredLinkRef.current;
      if (cur && cur.link.key === hit.link.key) {
        showTooltipForLink(cur.link, cur.x, cur.y);
      }
    }, 180);
  }, [findLinkAtPointer, hideLinkTooltip, showTooltipForLink]);

  const handleScrollMouseDown = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (event.ctrlKey || event.metaKey) {
      const hit = findLinkAtPointer(event.target, event.clientX, event.clientY);
      if (hit) {
        event.preventDefault();
        event.stopPropagation();
        activatePdfLink(hit.link);
        return;
      }
    }
    hideLinkTooltip();
  }, [activatePdfLink, findLinkAtPointer, hideLinkTooltip]);

  function trackPage() {
    hideLinkTooltip();
    const node = scroll.current!;
    if (!visible || !node.clientWidth) return;
    position.current = { top: node.scrollTop, left: node.scrollLeft };
    if (jumpTop.current === node.scrollTop) return;
    jumpTop.current = null;
    const bottom = node.scrollTop > 0 && node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
    const line = bottom ? node.scrollHeight : node.scrollTop + node.clientHeight / 2;
    const pages = grid.current!.children;
    let low = 0, high = Math.ceil(count / columns);
    while (low + 1 < high) {
      const mid = Math.floor((low + high) / 2);
      if ((pages[mid * columns] as HTMLElement).offsetTop <= line) low = mid;
      else high = mid;
    }
    setCurrent(prev => Math.floor((prev - 1) / columns) === low ? prev : low * columns + 1);
  }

  return <section className="pdf-view relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-(--surface-0)" data-paper={paperTheme} data-cols={columns > 1 ? "multi" : "single"} data-ctrl={ctrlHeld ? "true" : undefined}>
    <div
      className={`pagella-autohide-chrome${toolbarAutoHide.visible ? " is-visible" : ""}`}
      {...toolbarAutoHide.handlers}
    >
      <div className="pagella-autohide-hotspot" aria-hidden="true" />
      <div className="pagella-autohide-bar">
        <div className="pdf-controls flex flex-wrap items-center justify-between gap-2 text-xs text-(--text-primary)">
          <div className="pdf-control-group shrink-0">
            <button title={outline ? tr("pdf.collapseOutline") : tr("pdf.expandOutline")} aria-expanded={outline} aria-pressed={outline}
              onClick={() => setOutline(value => !value)}><PanelLeft /></button>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 min-w-0">
            <span className="whitespace-nowrap px-1 tabular-nums">{current} / {count}</span>
            <div className="pdf-control-group">
              <button title={tr("pdf.zoomOut")} disabled={zoom <= 0.1} onClick={() => changeZoom(-0.1)}><ZoomOut /></button>
              <button title={tr("pdf.zoomReset")} className="min-w-12 tabular-nums" onClick={() => changeZoom(0)}>{Math.round(zoom * 100)}%</button>
              <button title={tr("pdf.zoomIn")} disabled={zoom >= 5} onClick={() => changeZoom(0.1)}><ZoomIn /></button>
              <button title={tr("pdf.fitWidth")} aria-pressed={manual === null} onClick={() => { if (manual !== null) { remember(); setManual(null); } }}><Maximize2 /></button>
            </div>
            <PaperThemeSwitch theme={paperTheme} onChange={setPaperTheme} />
          </div>
          <div className="pdf-toolbar-right shrink-0 flex items-center justify-end gap-1.5 min-w-[28px]">
            {pdfToolbarItems.map((item) => (
              <ViewerToolbarSlot key={item.id} item={item} path={path} visible={visible} />
            ))}
          </div>
        </div>
      </div>
    </div>
    <div className="flex min-h-0 flex-1 [container-type:inline-size]">
      <AnimatePresence initial={false}>
        {outline && <ThumbnailPanel key="pdf-outline" book={book} current={current} jump={jump}
          visible={visible} width={outlineWidth} setWidth={setOutlineWidth} />}
      </AnimatePresence>
      <div ref={scroll} onScroll={trackPage} onMouseMove={handleScrollPointerMove} onMouseLeave={hideLinkTooltip} onMouseDownCapture={handleScrollMouseDown} className="pdf-scroll min-w-0 min-h-0 flex-1 overflow-auto bg-(--surface-0) pt-2"
        onContextMenu={event => {
          const doc = event.currentTarget.ownerDocument;
          const selection = doc.getSelection();
          if (!selection || selection.isCollapsed || !event.currentTarget.contains(selection.anchorNode)) return;
          const text = selection.toString();
          openContextMenu(event, [{
            id: "pdf-copy", label: tr("editor.menu.copy"), shortcut: "Ctrl+C",
            onClick: () => doc.defaultView!.navigator.clipboard.writeText(text),
          }]);
        }}>
        <div ref={grid} className="relative mx-auto grid w-max items-start" style={{
          gridTemplateColumns: `repeat(${columns}, ${width}px)`, gap: GAP, padding: GAP,
        }}>
          {Array.from({ length: count }, (_, index) =>
            <div key={index} data-page={index + 1} data-number={index + 1} className="relative" style={{ aspectRatio: book.width / book.height }}>
              {visible && available > 0 && near.has(index + 1) && <>
                <Sheet pdf={book.pdf} number={index + 1} width={width} />
                <SelectableText pdf={book.pdf} number={index + 1} width={width} />
                <LinkLayer
                  pdf={book.pdf}
                  number={index + 1}
                  hoveredLinkKey={hoveredLink?.page === index + 1 ? hoveredLink.key : null}
                  onLinksLoaded={handleLinksLoaded}
                />
              </>}
            </div>)}
        </div>
      </div>
    </div>
    {tooltip && createPortal(
      <div
        ref={tooltipElRef}
        role="tooltip"
        className={`cm-ctrl-hover-tooltip pdf-link-tooltip${tooltip.visible ? " is-visible" : ""}`}
      >
        <div className="cm-ctrl-hover-tooltip-title">{tooltip.title}</div>
        <div className="cm-ctrl-hover-tooltip-sub">{tooltip.subtitle}</div>
      </div>,
      scroll.current?.ownerDocument.body ?? document.body
    )}
  </section>;
}
