import katex from "katex";
import { isTransparentColor } from "../../components/RgbColorPicker";

/** Determine whether a hex color is dark so dark paper mode can adapt text legibility cleanly. */
export function adaptColorForPaper(hex: string, darkPaper: boolean, fallbackLight = "#E4E4E7"): string {
  if (isTransparentColor(hex)) return "transparent";
  if (!darkPaper) return hex;
  const clean = (hex || "").replace("#", "");
  if (clean.length !== 6) return fallbackLight;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (lum < 0.48) return fallbackLight;
  return hex;
}

const katexHtmlCache = new Map<string, string>();
export function renderKatexCached(expr: string, displayMode: boolean): string {
  const key = `${displayMode ? "D" : "I"}:${expr}`;
  const hit = katexHtmlCache.get(key);
  if (hit !== undefined) return hit;
  let rendered = "";
  try {
    rendered = katex.renderToString(expr, {
      displayMode,
      output: "html",
      throwOnError: false,
      strict: false,
    });
  } catch {
    rendered = expr.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  if (katexHtmlCache.size > 2000) {
    const firstKey = katexHtmlCache.keys().next().value;
    if (firstKey !== undefined) katexHtmlCache.delete(firstKey);
  }
  katexHtmlCache.set(key, rendered);
  return rendered;
}
