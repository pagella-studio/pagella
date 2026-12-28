import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy } from "lucide-react";
import { useI18n } from "../i18n";

interface RgbColorPickerProps {
  value: string;
  onChange: (color: string) => void;
  title?: string;
  sizeClass?: string;
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

interface HSV {
  h: number;
  s: number;
  v: number;
}

const PRESET_COLORS = [
  "transparent",
  "#000000",
  "#1F2937",
  "#475569",
  "#1E3A5F",
  "#2563EB",
  "#4F46E5",
  "#0F766E",
  "#B91C1C",
  "#FFFFFF",
];

const CHECKERBOARD_BG =
  "repeating-conic-gradient(#cbd5e1 0% 25%, #ffffff 0% 50%) 50% / 8px 8px";

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function isTransparentColor(c?: string): boolean {
  const s = (c || "").trim().toLowerCase();
  return s === "transparent" || s === "none" || s === "透明";
}

function hexToRgb(hex: string): RGB {
  if (isTransparentColor(hex)) return { r: 255, g: 255, b: 255 };
  const clean = (hex || "#000000").trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  return { r: 0, g: 0, b: 0 };
}

function rgbToHex({ r, g, b }: RGB): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function rgbToHsv({ r, g, b }: RGB): HSV {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h = Math.round(h * 60);
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

function hsvToRgb({ h, s, v }: HSV): RGB {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (h < 60) [rp, gp, bp] = [c, x, 0];
  else if (h < 120) [rp, gp, bp] = [x, c, 0];
  else if (h < 180) [rp, gp, bp] = [0, c, x];
  else if (h < 240) [rp, gp, bp] = [0, x, c];
  else if (h < 300) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];
  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

function formatRgbText(rgb: RGB): string {
  return `${rgb.r}, ${rgb.g}, ${rgb.b}`;
}

function parseColorInput(raw: string): RGB | "transparent" | null {
  const s = raw.trim();
  if (!s) return null;
  if (isTransparentColor(s)) return "transparent";

  const hexMatch = s.match(/^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/);
  if (hexMatch) {
    return hexToRgb(hexMatch[1]);
  }

  const normalized = s
    .replace(/^rgba?\s*\(/i, "")
    .replace(/\)\s*$/, "")
    .replace(/[，、;；|]/g, ",")
    .trim();

  const parts = normalized.includes(",")
    ? normalized.split(",").map((p) => p.trim()).filter(Boolean)
    : normalized.split(/\s+/).filter(Boolean);

  if (parts.length === 3 || parts.length === 4) {
    if (parts.length === 4 && Number(parts[3]) === 0) {
      return "transparent";
    }
    const nums = parts.slice(0, 3).map((p) => Number(p));
    if (nums.every((n) => Number.isFinite(n) && n >= 0 && n <= 255)) {
      return {
        r: Math.round(nums[0]),
        g: Math.round(nums[1]),
        b: Math.round(nums[2]),
      };
    }
  }
  return null;
}

export const RgbColorPicker: React.FC<RgbColorPickerProps> = ({
  value,
  onChange,
  title,
  sizeClass = "w-8 h-8",
}) => {
  const { t } = useI18n();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const svBoxRef = useRef<HTMLDivElement>(null);
  const hueBarRef = useRef<HTMLDivElement>(null);

  const transparent = isTransparentColor(value);
  const currentRgb = hexToRgb(value);

  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [localColor, setLocalColor] = useState(value);
  const [hsv, setHsv] = useState<HSV>(() => rgbToHsv(currentRgb));
  const [rgbText, setRgbText] = useState(() =>
    transparent ? "transparent" : formatRgbText(currentRgb)
  );
  const [invalid, setInvalid] = useState(false);
  const [copied, setCopied] = useState(false);
  const editingTextRef = useRef(false);
  const draggingRef = useRef(false);
  const latestHexRef = useRef(value);
  const rafRef = useRef<number | null>(null);

  const displayTransparent = isTransparentColor(localColor);
  const displayRgb = hexToRgb(localColor);

  useEffect(() => {
    if (draggingRef.current) return;
    setLocalColor(value);
    latestHexRef.current = value;
    const isTrans = isTransparentColor(value);
    const rgb = hexToRgb(value);
    if (!isTrans) {
      setHsv((prev) => {
        const next = rgbToHsv(rgb);
        if (next.s === 0 || next.v === 0) return { ...next, h: prev.h };
        return next;
      });
    }
    if (!editingTextRef.current) {
      setRgbText(isTrans ? "transparent" : formatRgbText(rgb));
      setInvalid(false);
    }
  }, [value]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const popW = 246;
    const popH = 264;
    const left = clamp(rect.left, 8, window.innerWidth - popW - 8);
    const top =
      rect.bottom + 6 + popH > window.innerHeight
        ? Math.max(8, rect.top - popH - 6)
        : rect.bottom + 6;
    setPos({ top, left });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // Update only local picker UI during drag (120fps, zero heavy Word preview repagination), commit on pointerup
  const previewHsvLocal = (next: HSV) => {
    const rgb = hsvToRgb(next);
    const hex = rgbToHex(rgb);
    latestHexRef.current = hex;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      setHsv(next);
      setLocalColor(hex);
      setRgbText(formatRgbText(rgb));
      setInvalid(false);
    });
  };

  const commitDragColor = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (latestHexRef.current !== value) {
      onChange(latestHexRef.current);
    }
  };

  const handleSvPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = svBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const s = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const v = clamp(1 - (e.clientY - rect.top) / rect.height, 0, 1);
    previewHsvLocal({ h: hsv.h, s, v });
  };

  const handleHuePointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const bar = hueBarRef.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    const h = Math.round(clamp((e.clientX - rect.left) / rect.width, 0, 1) * 359);
    previewHsvLocal({ h, s: hsv.s, v: hsv.v });
  };

  const handleRgbChange = (raw: string) => {
    setRgbText(raw);
    const parsed = parseColorInput(raw);
    if (parsed === "transparent") {
      setInvalid(false);
      onChange("transparent");
    } else if (parsed) {
      setInvalid(false);
      setHsv((prev) => {
        const next = rgbToHsv(parsed);
        return next.s === 0 || next.v === 0 ? { ...next, h: prev.h } : next;
      });
      onChange(rgbToHex(parsed));
    } else {
      setInvalid(true);
    }
  };

  const commitRgbText = () => {
    editingTextRef.current = false;
    const parsed = parseColorInput(rgbText);
    if (parsed === "transparent") {
      setRgbText("transparent");
      setInvalid(false);
      onChange("transparent");
    } else if (parsed) {
      setRgbText(formatRgbText(parsed));
      setInvalid(false);
      onChange(rgbToHex(parsed));
    } else {
      setRgbText(isTransparentColor(value) ? "transparent" : formatRgbText(hexToRgb(value)));
      setInvalid(false);
    }
  };

  const handleCopyRgb = async () => {
    try {
      await navigator.clipboard.writeText(
        displayTransparent ? "transparent" : formatRgbText(displayRgb)
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {}
  };

  const hueColor = `hsl(${hsv.h}, 100%, 50%)`;
  const tooltipColor = displayTransparent ? t("colorPicker.transparent") : `rgb(${formatRgbText(displayRgb)})`;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        title={title ? `${title} · ${tooltipColor}` : tooltipColor}
        onClick={() => setOpen((o) => !o)}
        className={`${sizeClass} rounded-md border border-zinc-300 dark:border-[#353638] p-0.5 bg-white dark:bg-[#222224] cursor-pointer shrink-0 hover:border-zinc-500 dark:hover:border-[#63666c] transition-colors`}
      >
        <span
          className="relative block w-full h-full rounded-[4px] border border-black/10 dark:border-white/10 overflow-hidden"
          style={
            displayTransparent
              ? { background: CHECKERBOARD_BG }
              : { backgroundColor: localColor }
          }
        >
          {displayTransparent && (
            <span className="absolute inset-0 bg-[linear-gradient(to_top_right,transparent_calc(50%-0.8px),#ef4444_50%,transparent_calc(50%+0.8px))]" />
          )}
        </span>
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            style={{ top: `${pos.top}px`, left: `${pos.left}px` }}
            className="fixed z-[9999] w-[246px] rounded-xl border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#1b1b1c] shadow-xl p-3 space-y-2.5 select-none"
          >
            {/* 2D Saturation / Value Plane */}
            <div
              ref={svBoxRef}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                draggingRef.current = true;
                handleSvPointer(e);
              }}
              onPointerMove={(e) => {
                if (draggingRef.current && e.buttons === 1) handleSvPointer(e);
              }}
              onPointerUp={() => commitDragColor()}
              onPointerCancel={() => commitDragColor()}
              style={{ backgroundColor: hueColor }}
              className="relative h-32 w-full rounded-lg overflow-hidden cursor-crosshair border border-black/10 dark:border-white/10"
            >
              <div
                className="absolute inset-0"
                style={{
                  background: "linear-gradient(to right, #ffffff, rgba(255,255,255,0))",
                }}
              />
              <div
                className="absolute inset-0"
                style={{
                  background: "linear-gradient(to top, #000000, rgba(0,0,0,0))",
                }}
              />
              {!displayTransparent && (
                <div
                  style={{
                    left: `${hsv.s * 100}%`,
                    top: `${(1 - hsv.v) * 100}%`,
                    backgroundColor: localColor,
                  }}
                  className="absolute w-3.5 h-3.5 -ml-[7px] -mt-[7px] rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.45)] pointer-events-none"
                />
              )}
            </div>

            {/* Hue Slider + Current Swatch */}
            <div className="flex items-center gap-2">
              <span
                className="relative w-6 h-6 rounded-full border border-zinc-300 dark:border-zinc-600 shrink-0 overflow-hidden"
                style={displayTransparent ? { background: CHECKERBOARD_BG } : { backgroundColor: localColor }}
              >
                {displayTransparent && (
                  <span className="absolute inset-0 bg-[linear-gradient(to_top_right,transparent_calc(50%-0.8px),#ef4444_50%,transparent_calc(50%+0.8px))]" />
                )}
              </span>
              <div
                ref={hueBarRef}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  draggingRef.current = true;
                  handleHuePointer(e);
                }}
                onPointerMove={(e) => {
                  if (draggingRef.current && e.buttons === 1) handleHuePointer(e);
                }}
                onPointerUp={() => commitDragColor()}
                onPointerCancel={() => commitDragColor()}
                style={{
                  background:
                    "linear-gradient(to right, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)",
                }}
                className="relative flex-1 h-3 rounded-full cursor-ew-resize"
              >
                <div
                  style={{ left: `${(hsv.h / 359) * 100}%` }}
                  className="absolute top-1/2 -translate-y-1/2 -ml-2 w-4 h-4 rounded-full bg-white border-2 border-zinc-800 shadow-xs pointer-events-none"
                />
              </div>
            </div>

            {/* Unified Single RGB Input + Copy + Transparent Toggle */}
            <div className="flex items-center gap-1.5">
              <div
                className={`flex-1 flex items-center h-8 rounded-lg border px-2 bg-zinc-50 dark:bg-[#222224] transition-colors ${
                  invalid
                    ? "border-rose-500"
                    : "border-zinc-200 dark:border-[#353638] focus-within:border-zinc-500 dark:focus-within:border-[#63666c]"
                }`}
              >
                <span className="text-[10.5px] font-mono text-zinc-400 mr-1.5 shrink-0">RGB</span>
                <input
                  type="text"
                  value={rgbText}
                  onFocus={(e) => {
                    editingTextRef.current = true;
                    e.currentTarget.select();
                  }}
                  onChange={(e) => handleRgbChange(e.target.value)}
                  onBlur={commitRgbText}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      commitRgbText();
                      setOpen(false);
                    }
                  }}
                  placeholder="0, 0, 0"
                  className="w-full min-w-0 bg-transparent text-[12px] font-mono text-zinc-800 dark:text-zinc-100 focus:outline-none select-text"
                />
              </div>
              <button
                type="button"
                onClick={handleCopyRgb}
                title={t("colorPicker.copyRgb")}
                className="w-8 h-8 shrink-0 rounded-lg border border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] text-zinc-500 hover:text-zinc-900 dark:hover:text-[#f9fafb] hover:bg-zinc-50 dark:hover:bg-[#2d2d2e] flex items-center justify-center cursor-pointer"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  onChange("transparent");
                  setRgbText("transparent");
                  setInvalid(false);
                }}
                title={t("colorPicker.setTransparent")}
                className={`h-8 px-2 shrink-0 rounded-lg border text-[11.5px] font-medium cursor-pointer transition-colors ${
                  transparent
                    ? "border-zinc-900 dark:border-[#f9fafb] bg-zinc-900 dark:bg-[#f9fafb] text-white dark:text-[#151517]"
                    : "border-zinc-200 dark:border-[#353638] bg-white dark:bg-[#222224] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-[#2d2d2e]"
                }`}
              >
                {t("colorPicker.transparent")}
              </button>
            </div>

            {/* Quick Swatches (First swatch is Transparent) */}
            <div className="grid grid-cols-10 gap-1 pt-0.5">
              {PRESET_COLORS.map((c) => {
                const isTrans = c === "transparent";
                const active = isTrans
                  ? transparent
                  : !transparent && value.toUpperCase() === c.toUpperCase();
                return (
                  <button
                    key={c}
                    type="button"
                    title={isTrans ? t("colorPicker.transparent") : `rgb(${formatRgbText(hexToRgb(c))})`}
                    onClick={() => {
                      onChange(c);
                      setRgbText(isTrans ? "transparent" : formatRgbText(hexToRgb(c)));
                      setInvalid(false);
                    }}
                    style={isTrans ? { background: CHECKERBOARD_BG } : { backgroundColor: c }}
                    className={`relative w-4.5 h-4.5 rounded-sm border cursor-pointer overflow-hidden ${
                      active
                        ? "border-zinc-900 dark:border-[#f9fafb] ring-1 ring-zinc-900 dark:ring-[#f9fafb]"
                        : "border-black/15 dark:border-white/15 hover:scale-110 transition-transform"
                    }`}
                  >
                    {isTrans && (
                      <span className="absolute inset-0 bg-[linear-gradient(to_top_right,transparent_calc(50%-0.7px),#ef4444_50%,transparent_calc(50%+0.7px))]" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
