import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ZoomIn, ZoomOut, Maximize2, PanelLeft } from "lucide-react";
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist";
import type { WorkspaceTabViews } from "../workspaceTabs";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?worker&url";
import { workspaceSeparatorClass } from "../../components/WorkspaceSplit";
import { PaperThemeSwitch, usePaperTheme } from "../../components/PaperThemeSwitch";
import { usePreviewServices } from "../previewContext";
import type { PluginFileViewerToolbarItem } from "../../types";
import "./reader.css";

GlobalWorkerOptions.workerSrc = worker;
const base = new URL(import.meta.env.DEV ? "/node_modules/pdfjs-dist/" : "/pdfjs/", location.href).href;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const GAP = 16;

type Book = { pdf: PDFDocumentProxy; width: number; height: number };

type ReaderProps = Pick<WorkspaceTabViews, "openContextMenu"> & { visible: boolean };

export default function PdfReader({ path, visible, openContextMenu }: ReaderProps & { path: string }) {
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
      if (!disposed) setError(err?.name === "PasswordException" ? "暂不支持需要密码的 PDF"
        : err?.name === "InvalidPDFException" ? "文件损坏或不是有效的 PDF" : String(err));
    });
    return () => {
      disposed = true;
      void task?.destroy();
    };
  }, [path, attempt]);

  if (book) return <Pages book={book} path={path} visible={visible} openContextMenu={openContextMenu} />;
  return <div className="m-auto p-5 text-center text-sm text-zinc-600 dark:text-zinc-300">
    {error ? <><p>无法打开 PDF</p><p className="my-2 break-all">{error}</p>
      <button className="cursor-pointer underline" onClick={() => setAttempt(n => n + 1)}>重试</button></> : "正在读取 PDF…"}
  </div>;
}

function Sheet({ pdf, number, width: displayWidth }: { pdf: PDFDocumentProxy; number: number; width: number }) {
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
  return <>{failed && <span className="absolute inset-0 grid place-items-center text-red-600">第 {number} 页渲染失败</span>}
    <canvas ref={ref} aria-label={`第 ${number} 页`} className="block size-full" /></>;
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
  return <motion.aside aria-label="PDF 大纲"
    initial={{ "--outline-open": 0, opacity: 0 }}
    animate={{ "--outline-open": 1, opacity: 1 }}
    exit={{ "--outline-open": 0, opacity: 0 }}
    transition={{ duration: reducedMotion ? 0 : 0.24, ease: [0.22, 1, 0.36, 1] }}
    style={{ width: `calc(${panelWidth} * var(--outline-open, 1))` }}
    className="relative flex shrink-0 bg-zinc-50 dark:bg-[#1c1c1e]">
    <div ref={scroll} className="pdf-thumbnails min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
      <div ref={grid} style={{ width: `calc(${panelWidth} - 1px)` }} className="relative flex flex-col gap-4 px-5 py-4">
        {Array.from({ length: book.pdf.numPages }, (_, i) => {
          const number = i + 1;
          return <button key={number} data-number={number} aria-label={`查看第 ${number} 页`}
            aria-current={current === number ? "page" : undefined} onClick={() => jump(number)}
            className="group flex cursor-pointer flex-col items-center gap-1.5 text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
            <span className="pdf-thumbnail relative block w-full bg-white shadow-sm" style={{ aspectRatio: book.width / book.height }}>
              {visible && near.has(number) && <Sheet pdf={book.pdf} number={number} width={width - 40} />}
            </span>
            <span>{number}</span>
          </button>;
        })}
      </div>
    </div>
    <div role="separator" aria-label="调整大纲宽度" aria-orientation="vertical" tabIndex={0}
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
      if (!disposed) console.warn(`PDF 第 ${number} 页文字层加载失败`, error);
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
  left: string;
  top: string;
  width: string;
  height: string;
  url?: string;
  dest?: string | unknown[];
};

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
  onJump,
}: {
  pdf: PDFDocumentProxy;
  number: number;
  onJump: (page: number) => void;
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

        items.push({
          key: String(ann.id ?? `${number}-${index}`),
          left: `${(xMin / viewport.width) * 100}%`,
          top: `${(yMin / viewport.height) * 100}%`,
          width: `${((xMax - xMin) / viewport.width) * 100}%`,
          height: `${((yMax - yMin) / viewport.height) * 100}%`,
          url,
          dest,
        });
      });

      setLinks(items);
    }

    load().catch((error) => {
      if (!disposed) console.warn(`PDF 第 ${number} 页链接层加载失败`, error);
    });
    return () => {
      disposed = true;
    };
  }, [pdf, number]);

  const handleClick = async (event: React.MouseEvent<HTMLAnchorElement>, link: PdfLinkItem) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return;

    if (link.url) {
      void invoke("open_path_in_system", {
        path: link.url,
        revealInFolder: false,
      });
      return;
    }

    if (link.dest) {
      try {
        const resolved =
          typeof link.dest === "string" ? await pdf.getDestination(link.dest) : link.dest;
        const ref = Array.isArray(resolved) ? resolved[0] : null;
        if (ref && typeof ref === "object") {
          const pageIndex = await pdf.getPageIndex(ref as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
          onJump(pageIndex + 1);
        } else if (typeof ref === "number") {
          onJump(ref + 1);
        }
      } catch (error) {
        console.warn("无法解析 PDF 内部链接目标", error);
      }
    }
  };

  if (links.length === 0) return null;
  return (
    <div className="pdf-link-layer">
      {links.map((link) => (
        <a
          key={link.key}
          href={link.url || "#"}
          style={{
            left: link.left,
            top: link.top,
            width: link.width,
            height: link.height,
          }}
          title={link.url ? `Ctrl + 单击打开：${link.url}` : "Ctrl + 单击跳转至文档内位置"}
          onClick={(event) => void handleClick(event, link)}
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
  const [ctrlHeld, setCtrlHeld] = useState(false);

  useEffect(() => {
    const updateModifier = (event: KeyboardEvent) => {
      setCtrlHeld(event.ctrlKey || event.metaKey);
    };
    const clearModifier = () => setCtrlHeld(false);
    window.addEventListener("keydown", updateModifier);
    window.addEventListener("keyup", updateModifier);
    window.addEventListener("blur", clearModifier);
    return () => {
      window.removeEventListener("keydown", updateModifier);
      window.removeEventListener("keyup", updateModifier);
      window.removeEventListener("blur", clearModifier);
    };
  }, []);
  const { scroll, grid, near } = usePageVisibility(visible, book.pdf.numPages);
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
    // Inactive portal hosts are removed from the DOM by the workspace.
    node.scrollTo(position.current);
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
    const resize = new ResizeObserver(() => {
      if (!node.clientWidth || node.clientWidth === available) return;
      if (available) remember();
      setAvailable(node.clientWidth);
    });
    resize.observe(node);
    return () => resize.disconnect();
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

  function jump(n: number) {
    const page = clamp(Math.round(n) || current, 1, count);
    setCurrent(page);
    const target = grid.current!.children[page - 1] as HTMLElement;
    const node = scroll.current!;
    node.scrollTo({ top: target.offsetTop - GAP, left: target.offsetLeft - GAP });
    jumpTop.current = node.scrollTop;
  }

  function trackPage() {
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

  return <section className="pdf-view flex min-h-0 min-w-0 flex-1 flex-col" data-paper={paperTheme} data-ctrl={ctrlHeld ? "true" : undefined}>
    <div className="pdf-controls flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50 px-2 py-1 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-[#18181a] dark:text-zinc-200">
      <div className="pdf-control-group shrink-0">
        <button title={outline ? "收起大纲" : "展开大纲"} aria-expanded={outline} aria-pressed={outline}
          onClick={() => setOutline(value => !value)}><PanelLeft /></button>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2 min-w-0">
        <span className="whitespace-nowrap px-1 tabular-nums">{current} / {count}</span>
        <div className="pdf-control-group">
          <button title="缩小" disabled={zoom <= 0.1} onClick={() => changeZoom(-0.1)}><ZoomOut /></button>
          <button title="重置为 100%" className="min-w-12 tabular-nums" onClick={() => changeZoom(0)}>{Math.round(zoom * 100)}%</button>
          <button title="放大" disabled={zoom >= 5} onClick={() => changeZoom(0.1)}><ZoomIn /></button>
          <button title="适应宽度" aria-pressed={manual === null} onClick={() => { if (manual !== null) { remember(); setManual(null); } }}><Maximize2 /></button>
        </div>
        <PaperThemeSwitch theme={paperTheme} onChange={setPaperTheme} />
      </div>
      <div className="pdf-toolbar-right shrink-0 flex items-center justify-end gap-1.5 min-w-[28px]">
        {pdfToolbarItems.map((item) => (
          <ViewerToolbarSlot key={item.id} item={item} path={path} visible={visible} />
        ))}
      </div>
    </div>
    <div className="flex min-h-0 flex-1 [container-type:inline-size]">
      <AnimatePresence initial={false}>
        {outline && <ThumbnailPanel key="pdf-outline" book={book} current={current} jump={jump}
          visible={visible} width={outlineWidth} setWidth={setOutlineWidth} />}
      </AnimatePresence>
      <div ref={scroll} onScroll={trackPage} className="pdf-scroll min-w-0 min-h-0 flex-1 overflow-auto bg-[#e7e7eb] dark:bg-[#151517]"
        onContextMenu={event => {
          const doc = event.currentTarget.ownerDocument;
          const selection = doc.getSelection();
          if (!selection || selection.isCollapsed || !event.currentTarget.contains(selection.anchorNode)) return;
          const text = selection.toString();
          openContextMenu(event, [{
            id: "pdf-copy", label: "复制", shortcut: "Ctrl+C",
            onClick: () => doc.defaultView!.navigator.clipboard.writeText(text),
          }]);
        }}>
        <div ref={grid} className="relative mx-auto grid w-max items-start" style={{
          gridTemplateColumns: `repeat(${columns}, ${width}px)`, gap: GAP, padding: GAP,
        }}>
          {Array.from({ length: count }, (_, index) =>
            <div key={index} data-page={index + 1} data-number={index + 1} className="relative bg-white shadow-md" style={{ aspectRatio: book.width / book.height }}>
              {visible && available > 0 && near.has(index + 1) && <>
                <Sheet pdf={book.pdf} number={index + 1} width={width} />
                <SelectableText pdf={book.pdf} number={index + 1} width={width} />
                <LinkLayer pdf={book.pdf} number={index + 1} onJump={jump} />
              </>}
            </div>)}
        </div>
      </div>
    </div>
  </section>;
}
