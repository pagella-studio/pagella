import { invoke } from "@tauri-apps/api/core";
import { stripHtmlCommentsPreserveLayout } from "./markdownComments";

export const standaloneMarkdownImage = /^!\[((?:\\.|[^\]\\])*)\]\(((?:[^()\r\n]|\([^()\r\n]*\))+)\)(?:\{([^{}]*)\})?$/;

export interface ResolvedImageAsset {
  resolvedPath: string;
  blob: Blob;
  fingerprint?: string | null;
}

const imageCache = new Map<string, ResolvedImageAsset | null>();
const imageMissingCheckedAt = new Map<string, number>();
const MISSING_RECHECK_MS = 5000;
const imageMimeTypes: Record<string, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  bmp: "image/bmp",
  gif: "image/gif",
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
  imageCache.clear();
  imageMissingCheckedAt.clear();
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
  const cached = options.previousAsset ?? imageCache.get(key);
  if (cached === null) {
    if (!options.retryMissing) return null;
    const lastChecked = imageMissingCheckedAt.get(key) ?? 0;
    if (Date.now() - lastChecked < MISSING_RECHECK_MS) return null;
  } else if (cached) {
    try {
      const fingerprint = await invoke<string | null>("image_file_fingerprint", {
        path: cached.resolvedPath,
      });
      if (fingerprint && fingerprint === cached.fingerprint) return cached;
    } catch {
      // Older host builds do not expose the fingerprint command; keep the cached asset.
      return cached;
    }
    imageCache.delete(key);
  }
  try {
    const resolved = await invoke<string | null>("resolve_workspace_image", {
      rawPath,
      docPath: docPath || null,
      workspaceFolders,
    });
    if (!resolved) {
      imageCache.set(key, null);
      imageMissingCheckedAt.set(key, Date.now());
      return null;
    }
    let fingerprint: string | null = null;
    try {
      fingerprint = await invoke<string | null>("image_file_fingerprint", { path: resolved });
    } catch {
      fingerprint = null;
    }
    const bytes = await invoke<ArrayBuffer>("read_image_file", { path: resolved });
    const extension = /\.([a-z]+)$/i.exec(resolved)?.[1].toLowerCase() ?? "";
    const blob = new Blob([bytes], { type: imageMimeTypes[extension] ?? "application/octet-stream" });
    const asset: ResolvedImageAsset = { resolvedPath: resolved, blob, fingerprint };
    if (imageCache.size >= 300) {
      const first = imageCache.keys().next().value;
      if (first !== undefined) {
        imageCache.delete(first);
        imageMissingCheckedAt.delete(first);
      }
    }
    imageCache.set(key, asset);
    imageMissingCheckedAt.delete(key);
    return asset;
  } catch {
    imageCache.set(key, null);
    imageMissingCheckedAt.set(key, Date.now());
    return null;
  }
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
