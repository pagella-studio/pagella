import type { EditorState } from "@codemirror/state";
import { extractReferenceTargets, type ReferenceTarget, type ReferenceTargetKind } from "../../utils/crossReferences";
import { isPositionInCode, isPositionInMath } from "../../utils/mathCompletions";
import { resolveRecognition, type Recognition } from "../../utils/recognition";

export interface WritingSuggestion {
  from: number;
  to: number;
  text: string;
}

function incrementNumber(raw: string): string {
  const match = raw.match(/^(.*?)(\d+)([^\d]*)$/);
  if (!match) return "1";
  const next = String(Number(match[2]) + 1);
  return `${match[1]}${next}${match[3]}`;
}

function parseNumberParts(raw: string): number[] {
  return (raw.match(/\d+/g) ?? []).map((part) => Number(part));
}

function compareNumberParts(a: number[], b: number[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function findNextNumber(targets: ReferenceTarget[], kind: ReferenceTargetKind): string {
  const items = targets.filter((target) => target.kind === kind);
  if (!items.length) return "1";
  let best = items[items.length - 1];
  let bestParts = parseNumberParts(best.number);
  for (const item of items) {
    const parts = parseNumberParts(item.number);
    if (parts.length && compareNumberParts(parts, bestParts) > 0) {
      best = item;
      bestParts = parts;
    }
  }
  return incrementNumber(best.number);
}

function getLabelWords(raw: string | undefined, fallback: string[]): string[] {
  if (!raw) return fallback;
  const words = raw
    .split(/[\s,，]+/)
    .map((word) => word.trim())
    .filter(Boolean);
  return words.length ? words : fallback;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findBestTarget(
  targets: ReferenceTarget[],
  kindFilter: ReferenceTargetKind | null,
  query: string,
): ReferenceTarget | null {
  const pool = kindFilter ? targets.filter((target) => target.kind === kindFilter) : targets;
  if (!pool.length) return null;
  const q = query.trim().toLowerCase().replace(/\s+/g, "");
  if (!q) return pool[pool.length - 1];

  let best: ReferenceTarget | null = null;
  let bestScore = -1;
  for (const target of pool) {
    const number = target.number.toLowerCase().replace(/\s+/g, "");
    const title = target.title.toLowerCase().replace(/\s+/g, "");
    const ref = target.reference.toLowerCase().replace(/\s+/g, "");
    let score = 0;
    if (number === q) score = 100;
    else if (number.startsWith(q)) score = 80;
    else if (title.startsWith(q)) score = 60;
    else if (ref.includes(q)) score = 50;
    else if (number.includes(q) || title.includes(q)) score = 40;
    if (score > bestScore) {
      bestScore = score;
      best = target;
    }
  }
  return bestScore > 0 ? best : null;
}

function isInsideDisplayMathBlock(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos);
  const textBefore = state.doc.sliceString(0, line.from);
  const trimmed = line.text.trim();
  const blocksBefore = (textBefore.match(/\$\$/g) ?? []).length;
  if (blocksBefore % 2 === 1) return true;
  if (trimmed.startsWith("$$") && (trimmed.match(/\$\$/g) ?? []).length === 1) return true;
  return isPositionInMath(state, pos) && (trimmed.includes("$$") || blocksBefore % 2 === 1);
}

const targetsCache = new WeakMap<object, { config: Recognition | undefined; docPath: string; targets: ReferenceTarget[] }>();

function getCachedTargets(state: EditorState, config: Recognition | undefined, docPath: string): ReferenceTarget[] {
  const hit = targetsCache.get(state.doc);
  if (hit && hit.config === config && hit.docPath === docPath) return hit.targets;
  const targets = extractReferenceTargets(state.doc.toString(), config, docPath);
  targetsCache.set(state.doc, { config, docPath, targets });
  return targets;
}

export function computeWritingSuggestion(
  state: EditorState,
  pos: number,
  config: Recognition | undefined,
  docPath: string,
): WritingSuggestion | null {
  if (!state.selection.main.empty) return null;
  const line = state.doc.lineAt(pos);
  // Only show inline ghost text when caret is at the end of the line.
  if (pos !== line.to) return null;

  const before = line.text;
  const trimmedBefore = before.trimStart();
  if (!trimmedBefore) return null;

  const resolved = resolveRecognition(config);
  const figWords = getLabelWords(resolved.figures, ["图"]);
  const tblWords = getLabelWords(resolved.tables, ["表"]);
  const eqWords = getLabelWords(resolved.equations, ["式"]);

  const getTargets = () => getCachedTargets(state, config, docPath);

  // Fast single-line guard: skip full-document math check unless line looks like math or could be in a block.
  const mightBeMathBlock = !/\\tag\*?\{/.test(before) &&
    trimmedBefore.length >= 2 &&
    trimmedBefore !== "$$" &&
    !trimmedBefore.endsWith("$$") &&
    (/[=\\^_{}+\-*/]|^[a-zA-Z0-9\s().,]+$/.test(trimmedBefore));

  // 1. Display math equation \tag{n} suggestion
  if (mightBeMathBlock && isInsideDisplayMathBlock(state, pos)) {
    const nextEq = findNextNumber(getTargets(), "equation");
    const prefix = before.endsWith(" ") ? "" : " ";
    return { from: pos, to: pos, text: `${prefix}\\tag{${nextEq}}` };
  }

  if (isPositionInCode(state, pos) || isPositionInMath(state, pos)) return null;

  // 2. Bibliography citation: [^ or [@ prefix
  const bibMatch = before.match(/\[\^([0-9]*)$/);
  if (bibMatch) {
    const query = bibMatch[1];
    const target = findBestTarget(getTargets(), "bibliography", query);
    if (target) {
      const rest = target.number.startsWith(query) ? target.number.slice(query.length) : "";
      const suggestion = `${rest}]`;
      if (suggestion.length > 0 && (rest.length > 0 || query.length > 0)) {
        return { from: pos, to: pos, text: suggestion };
      }
    } else if (!query) {
      const nextBib = findNextNumber(getTargets(), "bibliography");
      return { from: pos, to: pos, text: `${nextBib}]` };
    }
    return null;
  }

  // 3. Cross-reference inline trigger: 如图/见表/如式/参见/[@
  const refPrefixRegex = new RegExp(
    `(?:(?:如|见|参见|详见|参照)\\s*(${[...figWords, ...tblWords, ...eqWords, "节"].map(escapeRegExp).join("|")})\\s*([\\d\\-—–.]*))|(?:\\[@\\s*([^\\]]*))$`,
    "i",
  );
  const refMatch = before.match(refPrefixRegex);
  if (refMatch) {
    const label = (refMatch[1] || "").trim().toLowerCase();
    const numQuery = (refMatch[2] || "").trim();
    const atQuery = refMatch[3];
    if (atQuery !== undefined) {
      const target = findBestTarget(getTargets(), null, atQuery);
      if (!target) return null;
      const body = target.kind === "bibliography"
        ? target.number
        : `${target.kindLabel} ${target.number}`;
      const suffix = `${body}]`;
      if (atQuery && body.toLowerCase().startsWith(atQuery.toLowerCase())) {
        return { from: pos, to: pos, text: `${body.slice(atQuery.length)}]` };
      }
      if (!atQuery) return { from: pos, to: pos, text: suffix };
      return null;
    }

    const kind: ReferenceTargetKind = figWords.some((w) => w.toLowerCase() === label)
      ? "figure"
      : tblWords.some((w) => w.toLowerCase() === label)
        ? "table"
        : eqWords.some((w) => w.toLowerCase() === label)
          ? "equation"
          : "section";
    const target = findBestTarget(getTargets(), kind, numQuery);
    if (!target) return null;
    if (kind === "equation") {
      const formatted = `（${target.number}）`;
      if (numQuery && target.number.startsWith(numQuery)) {
        const rest = target.number.slice(numQuery.length);
        return rest ? { from: pos, to: pos, text: rest } : null;
      }
      return { from: pos, to: pos, text: before.endsWith(" ") ? formatted : formatted };
    }
    const leadSpace = before.endsWith(" ") || numQuery.length > 0 ? "" : " ";
    if (numQuery) {
      if (target.number.startsWith(numQuery) && target.number.length > numQuery.length) {
        return { from: pos, to: pos, text: target.number.slice(numQuery.length) };
      }
      return null;
    }
    return { from: pos, to: pos, text: `${leadSpace}${target.number}` };
  }

  // 4. Caption auto-numbering at start of line: 图 / 表
  const figCaptionRe = new RegExp(`^(?:${figWords.map(escapeRegExp).join("|")})(\\s*)$`, "i");
  const figCapMatch = trimmedBefore.match(figCaptionRe);
  if (figCapMatch) {
    const nextNum = findNextNumber(getTargets(), "figure");
    const leadSpace = figCapMatch[1] ? "" : " ";
    return { from: pos, to: pos, text: `${leadSpace}${nextNum} ` };
  }

  const tblCaptionRe = new RegExp(`^(?:${tblWords.map(escapeRegExp).join("|")})(\\s*)$`, "i");
  const tblCapMatch = trimmedBefore.match(tblCaptionRe);
  if (tblCapMatch) {
    const nextNum = findNextNumber(getTargets(), "table");
    const leadSpace = tblCapMatch[1] ? "" : " ";
    return { from: pos, to: pos, text: `${leadSpace}${nextNum} ` };
  }

  return null;
}
