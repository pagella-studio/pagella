export type OrderedListStyle =
  | "decimal"
  | "circled"
  | "paren"
  | "full_paren"
  | "bracket"
  | "lower_alpha";

export const ORDERED_LIST_STYLES: ReadonlyArray<{
  value: OrderedListStyle;
  label: string;
}> = [
  { value: "decimal", label: "1." },
  { value: "circled", label: "①" },
  { value: "paren", label: "(1)" },
  { value: "full_paren", label: "（1）" },
  { value: "bracket", label: "[1]" },
  { value: "lower_alpha", label: "a." },
];

export const DEFAULT_ORDERED_LIST_STYLE: OrderedListStyle = "decimal";

export function normalizeOrderedListStyle(raw?: string | null): OrderedListStyle {
  if (
    raw === "decimal" ||
    raw === "circled" ||
    raw === "paren" ||
    raw === "full_paren" ||
    raw === "bracket" ||
    raw === "lower_alpha"
  ) {
    return raw;
  }
  return DEFAULT_ORDERED_LIST_STYLE;
}

function toLowerAlpha(n: number): string {
  let num = Math.max(1, Math.floor(n));
  let out = "";
  while (num > 0) {
    num -= 1;
    out = String.fromCharCode(97 + (num % 26)) + out;
    num = Math.floor(num / 26);
  }
  return out;
}

function toCircledNumber(n: number): string {
  const num = Math.floor(n);
  if (num >= 1 && num <= 20) return String.fromCharCode(0x2460 + num - 1);
  if (num >= 21 && num <= 35) return String.fromCharCode(0x3251 + num - 21);
  if (num >= 36 && num <= 50) return String.fromCharCode(0x32b1 + num - 36);
  return `(${num})`;
}

export function formatOrderedMarker(index: number, style: OrderedListStyle = DEFAULT_ORDERED_LIST_STYLE): string {
  const n = Math.max(1, Math.floor(index));
  switch (style) {
    case "circled":
      return toCircledNumber(n);
    case "paren":
      return `(${n})`;
    case "full_paren":
      return `（${n}）`;
    case "bracket":
      return `[${n}]`;
    case "lower_alpha":
      return `${toLowerAlpha(n)}.`;
    case "decimal":
    default:
      return `${n}.`;
  }
}
