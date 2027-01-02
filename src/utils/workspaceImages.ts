import { imageBudget, ImagePool } from "./imagePool";
import { invoke } from "@tauri-apps/api/core";
import { stripHtmlCommentsPreserveLayout } from "./markdownComments";

export const standaloneMarkdownImage = /^!\[((?:\\.|[^\]\\])*)\]\(((?:[^()\r\n]|\([^()\r\n]*\))*)\)(?:\{([^{}]*)\})?$/;

export interface ResolvedImageAsset {
  resolvedPath: string;
  blob: Blob;
  fingerprint?: string | null;
}

const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
const budget = (busy: boolean) => imageBudget(memory, navigator.hardwareConcurrency, busy);
const sources = new ImagePool<ResolvedImageAsset>(budget(false).bytes, 300);
const locations = new Map<string, { path: string; fingerprint?: string | null } | number>();
const requests = new Map<string, Promise<ResolvedImageAsset | null>>();
let generation = 0;

function remember(key: string, value: { path: string; fingerprint?: string | null } | number) {
  locations.delete(key);
  if (locations.size >= 600) locations.delete(locations.keys().next().value!);
  locations.set(key, value);
}
const MISSING_RECHECK_MS = 5000;
const imageMimeTypes: Record<string, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  bmp: "image/bmp",
  gif: "image/gif",
  avif: "image/avif",
  tif: "image/tiff",
  tiff: "image/tiff",
};

export interface LoadImageOptions {
  /** Allow a previously missing image to be resolved again (used by live preview polling). */
  retryMissing?: boolean;
  /** Asset already loaded by this preview, which may have aged out of the shared cache. */
  previousAsset?: ResolvedImageAsset;
}

function cacheKey(rawPath: string, docPath: string, workspaceFolders: string[]): string {
  return `${rawPath.trim()}|${docPath.toLowerCase()}|${workspaceFolders.map((w) => w.toLowerCase()).join(";")}`;
}

export function clearImageCache(): void {
  generation++;
  sources.clear();
  locations.clear();
  requests.clear();
  for (const entry of liveUrls.values()) {
    if (entry.revokeTimer !== undefined) clearTimeout(entry.revokeTimer);
    if (entry.refs <= 0) URL.revokeObjectURL(entry.url);
  }
  liveUrls.clear();
}

/**
 * Evict negative (missing-image) cache entries immediately so newly saved or
 * renamed figure files render without waiting for the 5s recheck window.
 */
export function clearMissingImageCache(rawPath?: string): void {
  if (!rawPath || !rawPath.trim()) {
    for (const [key, entry] of Array.from(locations.entries())) {
      if (typeof entry === "number") {
        locations.delete(key);
        requests.delete(key);
      }
    }
    return;
  }
  const needleRaw = rawPath.trim().replace(/^<|>$/g, "").toLowerCase();
  const needleNorm = needleRaw.replace(/\\/g, "/");
  for (const [key, entry] of Array.from(locations.entries())) {
    const keyRaw = key.split("|", 1)[0].trim().replace(/^<|>$/g, "").toLowerCase();
    const keyNorm = keyRaw.replace(/\\/g, "/");
    const resolvedNorm =
      typeof entry === "object" ? entry.path.replace(/\\/g, "/").toLowerCase() : "";
    if (
      keyRaw === needleRaw ||
      keyNorm === needleNorm ||
      (resolvedNorm && resolvedNorm === needleNorm)
    ) {
      locations.delete(key);
      requests.delete(key);
    }
  }
}

/** Extract all local image reference strings from Markdown (standard + Obsidian ![[...]]). */
export function extractImageRefsFromMarkdown(md: string): string[] {
  if (!md) return [];
  md = stripHtmlCommentsPreserveLayout(md);
  const refs = new Set<string>();
  const lines = md.split(/\r?\n/);
  let inFence = false;
  let fence = "";
  const mdImgRe = /!\[(?:\\.|[^\]\\])*\]\(((?:[^()\r\n]|\([^()\r\n]*\))+)\)/g;
  const obsImgRe = /!\[\[([^\]|]+?)(?:\|[^\]]+)?\]\]/g;

  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith("```") || t.startsWith("~~~")) {
      const mk = t.slice(0, 3);
      if (!inFence) {
        inFence = true;
        fence = mk;
      } else if (mk === fence) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;
    let m: RegExpExecArray | null;
    mdImgRe.lastIndex = 0;
    while ((m = mdImgRe.exec(line)) !== null) {
      const raw = m[1].trim().replace(/^<|>$/g, "");
      if (raw && !/^https?:\/\//i.test(raw) && !raw.startsWith("data:")) {
        refs.add(raw);
      }
    }
    obsImgRe.lastIndex = 0;
    while ((m = obsImgRe.exec(line)) !== null) {
      const raw = m[1].trim();
      if (raw) refs.add(raw);
    }
  }
  return Array.from(refs);
}

/** Resolve a single raw image reference to its disk path + Blob (cached, revalidated by mtime/size). */
export async function resolveAndLoadImage(
  rawPath: string,
  docPath: string,
  workspaceFolders: string[],
  options: LoadImageOptions = {}
): Promise<ResolvedImageAsset | null> {
  const key = cacheKey(rawPath, docPath, workspaceFolders);
  const location = locations.get(key);
  if (!options.previousAsset && typeof location === "number" &&
      (!options.retryMissing || Date.now() - location < MISSING_RECHECK_MS)) return null;
  const pending = requests.get(key);
  if (pending) return pending;
  const epoch = generation;
  const task = (async () => {
    const previous = options.previousAsset;
    let resolved = previous?.resolvedPath ?? (typeof location === "object" ? location.path : null);
    const fingerprintOf = (path: string) => invoke<string | null>("image_file_fingerprint", { path });
    let fingerprint: string | null = null;
    if (resolved) {
      try { fingerprint = await fingerprintOf(resolved); }
      catch { if (previous) return previous; }
      if (fingerprint && fingerprint === previous?.fingerprint) return previous;
      const known = previous?.fingerprint ?? (typeof location === "object" ? location.fingerprint : null);
      if (!fingerprint || fingerprint !== known) resolved = null;
    }
    if (!resolved) {
      resolved = await invoke<string | null>("resolve_workspace_image", {
        rawPath, docPath: docPath || null, workspaceFolders,
      });
      if (!resolved) return null;
      fingerprint = await fingerprintOf(resolved).catch(() => null);
    }
    const path = resolved;
    const read = async () => {
      const bytes = await invoke<ArrayBuffer>("read_image_file", { path });
      const ext = /\.([a-z]+)$/i.exec(path)?.[1].toLowerCase() ?? "";
      const blob = new Blob([bytes], { type: imageMimeTypes[ext] ?? "application/octet-stream" });
      return { resolvedPath: path, blob, fingerprint };
    };
    // Never reuse unversioned bytes or resurrect an invalidated cache.
    return fingerprint && epoch === generation
      ? sources.load(JSON.stringify([path, fingerprint]), read, asset => asset.blob.size)
      : read();
  })().catch(() => null).then(asset => {
    if (generation === epoch) remember(key, asset ? { path: asset.resolvedPath, fingerprint: asset.fingerprint } : Date.now());
    return asset;
  }).finally(() => {
    if (requests.get(key) === task) requests.delete(key);
  });
  requests.set(key, task);
  return task;
}

/** Rasterize an SVG image to a 300 DPI PNG data URL with the browser's canvas renderer. */
async function rasterizeSvgToPng(sourceUrl: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const natW = img.naturalWidth || 800;
        const natH = img.naturalHeight || 500;
        // Target crisp 300 DPI raster (~3x scale, clamped to 3000px max side)
        const scale = Math.min(3.5, Math.max(2, 2200 / Math.max(natW, natH)));
        const w = Math.max(1, Math.min(3200, Math.round(natW * scale)));
        const h = Math.max(1, Math.min(3200, Math.round(natH * scale)));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/png"));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = sourceUrl;
  });
}

/**
 * Scan one or more Markdown documents for .svg images, resolve them in the workspace,
 * and build a { resolvedPath -> pngDataUrl } map for Pandoc Word export.
 */
export async function buildSvgPngFallbackMap(
  docs: Array<{ docPath: string; markdown: string }>,
  workspaceFolders: string[]
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const seenResolved = new Set<string>();

  for (const d of docs) {
    const refs = extractImageRefsFromMarkdown(d.markdown);
    for (const raw of refs) {
      const asset = await resolveAndLoadImage(raw, d.docPath, workspaceFolders);
      if (!asset) continue;
      if (!asset.resolvedPath.toLowerCase().endsWith(".svg")) continue;
      const norm = asset.resolvedPath.toLowerCase();
      if (seenResolved.has(norm)) continue;
      seenResolved.add(norm);
      const sourceUrl = URL.createObjectURL(asset.blob);
      try {
        const pngDataUrl = await rasterizeSvgToPng(sourceUrl);
        if (pngDataUrl) result[asset.resolvedPath] = pngDataUrl;
      } finally {
        URL.revokeObjectURL(sourceUrl);
      }
    }
  }
  return result;
}
// One queue across both panes. Only mounted, nearby local figures consume
// decode slots. Export and plugin reads remain independent of viewport state.
interface LivePreviewUrl {
  url: string;
  refs: number;
  revokeTimer?: ReturnType<typeof setTimeout>;
}

const liveUrls = new Map<string, LivePreviewUrl>();
const URL_RETAIN_MS = 1500;

function acquirePreviewUrl(key: string, create: () => string): string {
  const existing = liveUrls.get(key);
  if (existing) {
    if (existing.revokeTimer !== undefined) {
      clearTimeout(existing.revokeTimer);
      existing.revokeTimer = undefined;
    }
    existing.refs++;
    return existing.url;
  }
  const url = create();
  liveUrls.set(key, { url, refs: 1 });
  return url;
}

function releasePreviewUrl(key: string | undefined, url: string) {
  if (!key) {
    URL.revokeObjectURL(url);
    return;
  }
  const entry = liveUrls.get(key);
  if (!entry || entry.url !== url) {
    URL.revokeObjectURL(url);
    return;
  }
  entry.refs--;
  if (entry.refs <= 0) {
    entry.refs = 0;
    if (entry.revokeTimer !== undefined) clearTimeout(entry.revokeTimer);
    entry.revokeTimer = setTimeout(() => {
      if (liveUrls.get(key) === entry && entry.refs === 0) {
        liveUrls.delete(key);
        URL.revokeObjectURL(entry.url);
      }
    }, URL_RETAIN_MS);
  }
}

interface Preview {
  image: HTMLImageElement;
  read: () => Promise<ResolvedImageAsset | null>;
  urlKey?: string;
  visible: boolean;
  nearby: boolean;
  running: boolean;
  disposed: boolean;
  decodedBytes?: number;
  cancelled?: boolean;
  url?: string;
}
const pending = new Set<Preview>();
const previews = new WeakMap<HTMLImageElement, Preview>();
const roots = new WeakMap<HTMLElement, ReturnType<typeof observeRoot>>();
let decodedBytes = 0;
let active = 0;
let pressure = 0;
let sample = 0;

function release(job: Preview) {
  pending.delete(job);
  if (!job.url) return;
  const img = job.image;
  if (img.naturalWidth && img.naturalHeight) {
    img.style.aspectRatio = `auto ${img.naturalWidth} / ${img.naturalHeight}`;
  }
  decodedBytes -= job.decodedBytes ?? 0;
  job.decodedBytes = 0;
  job.cancelled = job.running;
  img.style.visibility = "hidden";
  img.removeAttribute("src");
  releasePreviewUrl(job.urlKey, job.url);
  job.url = undefined;
}

function schedule(job: Preview) {
  if (job.disposed) return;
  if (!job.visible && !job.nearby) release(job);
  else if (!job.url && !job.running) pending.add(job);
}

function observeRoot(root: HTMLElement) {
  const watch = (field: "visible" | "nearby", margin: number) =>
    new IntersectionObserver(entries => {
      for (const entry of entries) {
        const job = previews.get(entry.target as HTMLImageElement);
        if (!job) continue;
        job[field] = entry.isIntersecting;
        schedule(job);
      }
      pump();
    }, { root, rootMargin: margin + "px 0px" });
  return { visible: watch("visible", 0), nearby: watch("nearby", budget(false).margin), count: 0 };
}

async function decode(job: Preview) {
  const asset = await job.read();
  if (!asset || job.disposed || !job.image.isConnected || !(job.visible || job.nearby)) return;
  job.url = job.urlKey
    ? acquirePreviewUrl(job.urlKey, () => URL.createObjectURL(asset.blob))
    : URL.createObjectURL(asset.blob);
  job.image.style.visibility = "";
  job.image.src = job.url;
  // Keep the slot until decoding ends, including cancellation on unmount.
  await job.image.decode().catch(() => {});
  if (job.url) {
    job.decodedBytes = job.image.naturalWidth * job.image.naturalHeight * 4;
    decodedBytes += job.decodedBytes;
  }
}

function pump() {
  if (!pending.size) return;
  const limits = budget(pressure >= 3);
  // Only prefetch within the estimated pixel budget. Never hide an image
  // in either viewport, even when visible content alone exceeds it.
  if (decodedBytes >= limits.decodedBytes && !Array.from(pending).some(job => job.visible)) return;
  if (!sample) {
    const start = performance.now();
    sample = requestAnimationFrame(() => {
      sample = 0;
      const busy = performance.now() - start > 24;
      pressure = Math.min(6, Math.max(0, pressure + (busy ? 2 : -1)));
      sources.trim(budget(pressure >= 3).bytes);
      if (pending.size) pump();
    });
  }
  const limit = limits.concurrent;
  while (pending.size && active < limit) {
    let next = pending.values().next().value!;
    for (const job of pending) if (job.visible) { next = job; break; }
    if (!next.visible && decodedBytes >= limits.decodedBytes) break;
    pending.delete(next);
    next.running = true;
    next.cancelled = false;
    active++;
    void decode(next).catch(() => release(next)).finally(() => {
      active--;
      next.running = false;
      if (next.cancelled) schedule(next);
      pump();
    });
  }
}

export function mountImagePreview(
  root: HTMLElement,
  image: HTMLImageElement,
  read: Preview["read"],
  urlKey?: string
) {
  const observers = roots.get(root) ?? observeRoot(root);
  roots.set(root, observers);
  observers.count++;
  const cached = urlKey ? liveUrls.get(urlKey) : undefined;
  let reusedUrl: string | undefined;
  if (cached) {
    if (cached.revokeTimer !== undefined) {
      clearTimeout(cached.revokeTimer);
      cached.revokeTimer = undefined;
    }
    cached.refs++;
    reusedUrl = cached.url;
    image.decoding = "sync";
    image.style.visibility = "";
    image.src = reusedUrl;
  } else {
    image.decoding = "async";
  }
  const job: Preview = {
    image,
    read,
    urlKey,
    url: reusedUrl,
    visible: !!reusedUrl,
    nearby: !!reusedUrl,
    disposed: false,
    running: false,
  };
  previews.set(image, job);
  observers.visible.observe(image);
  observers.nearby.observe(image);
  return () => {
    const activeJob = previews.get(image);
    if (!activeJob) return;
    activeJob.disposed = true;
    release(activeJob);
    previews.delete(image);
    if (pending.size) queueMicrotask(pump);
    observers.visible.unobserve(image);
    observers.nearby.unobserve(image);
    if (--observers.count === 0) {
      observers.visible.disconnect();
      observers.nearby.disconnect();
      roots.delete(root);
    }
  };
}
