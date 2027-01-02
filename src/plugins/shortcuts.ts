import type { EditorView } from "@codemirror/view";
import type { PluginEditorCommand } from "../types";
import { recognition, resolveRecognition, type Recognition } from "../utils/recognition";
import { computeClearHighlightChanges, findHighlightSpans, DEFAULT_HIGHLIGHT_COLOR, normalizeHighlightHex } from "../utils/markdownHighlight";
export { computeClearHighlightChanges };
import { t } from "../i18n";

const MOD_ORDER = ["Ctrl", "Alt", "Shift", "Meta"] as const;

const SPECIAL_KEY_DISPLAY: Record<string, string> = {
  " ": "Space",
  space: "Space",
  escape: "Esc",
  esc: "Esc",
  enter: "Enter",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  "`": "`",
  backquote: "`",
  "/": "/",
  slash: "/",
  "\\": "\\",
  backslash: "\\",
  "-": "-",
  minus: "-",
  "=": "=",
  equal: "=",
  "[": "[",
  bracketleft: "[",
  "]": "]",
  bracketright: "]",
  ",": ",",
  comma: ",",
  ".": ".",
  period: ".",
  ";": ";",
  semicolon: ";",
  "'": "'",
  quote: "'",
};

/** Latency allowed between the two chords of a press-twice shortcut. */
export const SHORTCUT_SEQUENCE_DELAY_MS = 400;

function normalizeChord(raw: string): string {
  if (!raw.trim()) return "";
  const tokens = raw
    .trim()
    .split(/[+-]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  // Handle trailing "+" key or "-" key like "Ctrl+-" or "Ctrl++"
  if (raw.trim().endsWith("+")) tokens.push("+");
  else if (raw.trim().endsWith("-") && tokens.length >= 1) tokens.push("-");

  const mods = new Set<string>();
  let mainKey = "";

  for (const tok of tokens) {
    const low = tok.toLowerCase();
    if (low === "ctrl" || low === "control" || low === "mod" || low === "cmdorctrl") {
      mods.add("Ctrl");
    } else if (low === "alt" || low === "option") {
      mods.add("Alt");
    } else if (low === "shift") {
      mods.add("Shift");
    } else if (low === "meta" || low === "cmd" || low === "command" || low === "super") {
      mods.add("Meta");
    } else if (SPECIAL_KEY_DISPLAY[low]) {
      mainKey = SPECIAL_KEY_DISPLAY[low];
    } else if (/^f\d{1,2}$/i.test(tok)) {
      mainKey = tok.toUpperCase();
    } else if (tok.length === 1) {
      mainKey = tok.toUpperCase();
    } else {
      mainKey = tok.charAt(0).toUpperCase() + tok.slice(1);
    }
  }

  if (!mainKey) return "";
  const orderedMods = MOD_ORDER.filter((m) => mods.has(m));
  return [...orderedMods, mainKey].join("+");
}

/**
 * Split a shortcut into chords. Multi-chord shortcuts are written as
 * "Ctrl+M Ctrl+M" (or comma separated in user input).
 */
function splitShortcutChords(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (/[,;]/.test(trimmed)) {
    return trimmed
      .split(/\s*[,;]\s*/)
      .map((part) => part.trim())
      .filter(Boolean);
  }
  const spaced = trimmed.split(/\s+/).filter(Boolean);
  if (
    spaced.length > 1 &&
    spaced.every((part) => part.includes("+") || /^f\d{1,2}$/i.test(part))
  ) {
    return spaced;
  }
  return [trimmed];
}

/** Normalize any shortcut string (e.g. "mod+shift+m", "ctrl+b") into canonical display form ("Ctrl+Shift+M"). */
export function normalizeShortcut(raw?: string | null): string {
  if (!raw || !raw.trim()) return "";
  return splitShortcutChords(raw)
    .map(normalizeChord)
    .filter(Boolean)
    .join(" ");
}

/** Canonical chords of a shortcut, e.g. ["Ctrl+M", "Ctrl+M"]. */
export function shortcutChords(shortcut?: string | null): string[] {
  const normalized = normalizeShortcut(shortcut);
  return normalized ? normalized.split(" ") : [];
}

export function isSequenceShortcut(shortcut?: string | null): boolean {
  return shortcutChords(shortcut).length > 1;
}

/** Capture a KeyboardEvent into canonical shortcut format (returns null for bare modifier presses). */
export function eventToShortcut(e: KeyboardEvent): string | null {
  if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return null;

  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Meta");

  let key = "";
  const code = e.code || "";
  if (/^Digit(\d)$/.test(code)) {
    key = code.slice(5);
  } else if (/^Key([A-Z])$/.test(code)) {
    key = code.slice(3);
  } else if (code === "Backquote") {
    key = "`";
  } else if (code === "Slash") {
    key = "/";
  } else if (code === "Backslash") {
    key = "\\";
  } else if (code === "Minus") {
    key = "-";
  } else if (code === "Equal") {
    key = "=";
  } else if (code === "BracketLeft") {
    key = "[";
  } else if (code === "BracketRight") {
    key = "]";
  } else if (code === "Comma") {
    key = ",";
  } else if (code === "Period") {
    key = ".";
  } else if (code === "Semicolon") {
    key = ";";
  } else if (code === "Quote") {
    key = "'";
  } else if (SPECIAL_KEY_DISPLAY[e.key.toLowerCase()]) {
    key = SPECIAL_KEY_DISPLAY[e.key.toLowerCase()];
  } else if (/^F\d{1,2}$/i.test(e.key)) {
    key = e.key.toUpperCase();
  } else if (e.key.length === 1) {
    key = e.key.toUpperCase();
  } else {
    key = e.key;
  }

  if (!key) return null;
  // Require at least one modifier or a function key for safety
  if (mods.length === 0 && !/^F\d{1,2}$/.test(key)) return null;
  return normalizeShortcut([...mods, key].join("+"));
}

/** Split canonical shortcut into display keycap tokens. */
export function splitShortcutTokens(shortcut?: string | null): string[] {
  const chords = shortcutChords(shortcut);
  if (chords.length <= 1) return chords.length ? chords[0].split("+") : [];
  // Sequence shortcuts are shown as two complete keycaps:
  // [Ctrl+M] [Ctrl+M], rather than an ambiguous [Ctrl] [M Ctrl] [M].
  return chords;
}

/** Check whether a DOM KeyboardEvent matches one canonical chord. */
export function matchesShortcutChordEvent(e: KeyboardEvent, chord?: string | null): boolean {
  const norm = normalizeShortcut(chord);
  if (!norm || norm.includes(" ")) return false;
  const captured = eventToShortcut(e);
  return captured !== null && captured === norm;
}

export function commandShortcuts(command: PluginEditorCommand): string[] {
  return command.shortcut ? [command.shortcut, ...(command.shortcutAliases ?? [])] : [];
}

export function findSingleShortcutCommand(commands: readonly PluginEditorCommand[], event: KeyboardEvent) {
  return commands.find((command) => commandShortcuts(command).some((shortcut) => matchesShortcutEvent(event, shortcut)));
}

export function isBrowserReloadShortcut(event: KeyboardEvent) {
  return (event.ctrlKey || event.metaKey) && !event.altKey &&
    (event.key.toLowerCase() === "r" || event.code === "KeyR");
}

/** Check whether a DOM KeyboardEvent matches a single-chord shortcut. */
export function matchesShortcutEvent(e: KeyboardEvent, shortcut?: string | null): boolean {
  const chords = shortcutChords(shortcut);
  return chords.length === 1 && matchesShortcutChordEvent(e, chords[0]);
}

// =============================================================================
// Markdown Editing Transformations (CodeMirror 6 EditorView operations)
// =============================================================================

/** Wrap or unwrap selection with symmetric or asymmetric markers (e.g. **, *, ~~, `, $). */
export function toggleInlineWrap(
  view: EditorView,
  open: string,
  close: string = open
): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const doc = state.doc;
  const selected = doc.sliceString(sel.from, sel.to);
  const oLen = open.length;
  const cLen = close.length;

  // Case 1: markers sit directly outside the current selection -> unwrap
  if (
    sel.from >= oLen &&
    sel.to + cLen <= doc.length &&
    doc.sliceString(sel.from - oLen, sel.from) === open &&
    doc.sliceString(sel.to, sel.to + cLen) === close
  ) {
    view.dispatch({
      changes: [
        { from: sel.from - oLen, to: sel.from, insert: "" },
        { from: sel.to, to: sel.to + cLen, insert: "" },
      ],
      selection: { anchor: sel.from - oLen, head: sel.to - oLen },
    });
    view.focus();
    return true;
  }

  // Case 2: selection itself starts & ends with markers -> unwrap
  if (selected.length >= oLen + cLen && selected.startsWith(open) && selected.endsWith(close)) {
    const inner = selected.slice(oLen, selected.length - cLen);
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: inner },
      selection: { anchor: sel.from, head: sel.from + inner.length },
    });
    view.focus();
    return true;
  }

  // Case 3: wrap selection or insert empty pair with cursor centered
  const insert = `${open}${selected}${close}`;
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert },
    selection: selected
      ? { anchor: sel.from + oLen, head: sel.from + oLen + selected.length }
      : { anchor: sel.from + oLen },
  });
  view.focus();
  return true;
}

/**
 * Apply, replace, or clear a text color mask (highlight background) on the selection.
 * Passing `color === null` clears every overlapping `<mark>` or `==...==` highlight
 * across single-line or multi-line selections (splitting partial overlaps like Word).
 */
export function applyTextHighlight(
  view: EditorView,
  color: string | null = DEFAULT_HIGHLIGHT_COLOR,
): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const doc = state.doc;

  if (color === null) {
    const changes = computeClearHighlightChanges(doc, sel.from, sel.to);
    if (changes.length > 0) {
      view.dispatch({ changes, userEvent: "input" });
    }
    view.focus();
    return changes.length > 0;
  }

  const line = doc.lineAt(sel.from);
  const sameLine = doc.lineAt(sel.to).number === line.number;

  if (sameLine) {
    const spans = findHighlightSpans(line.text, line.from);
    const hit = spans.find(
      (s) =>
        (sel.empty && sel.from >= s.from && sel.from <= s.to) ||
        (!sel.empty && sel.from <= s.to && sel.to >= s.from && sel.from >= s.from && sel.to <= s.to) ||
        (!sel.empty && sel.from === s.openEnd && sel.to === s.closeStart),
    );
    if (hit) {
      const inner = doc.sliceString(hit.openEnd, hit.closeStart);
      if (normalizeHighlightHex(color) === hit.color && sel.from >= hit.openEnd && sel.to <= hit.closeStart) {
        view.dispatch({
          changes: { from: hit.from, to: hit.to, insert: inner },
          selection: { anchor: hit.from, head: hit.from + inner.length },
          userEvent: "input",
        });
        view.focus();
        return true;
      }
      const hex = normalizeHighlightHex(color);
      const open = `<mark style="background-color: ${hex}">`;
      const close = "</mark>";
      const insert = `${open}${inner}${close}`;
      view.dispatch({
        changes: { from: hit.from, to: hit.to, insert },
        selection: { anchor: hit.from + open.length, head: hit.from + open.length + inner.length },
        userEvent: "input",
      });
      view.focus();
      return true;
    }
  }

  const hex = normalizeHighlightHex(color);
  const selected = doc.sliceString(sel.from, sel.to);
  const open = `<mark style="background-color: ${hex}">`;
  const close = "</mark>";
  const insert = `${open}${selected}${close}`;
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert },
    selection: selected
      ? { anchor: sel.from + open.length, head: sel.from + open.length + selected.length }
      : { anchor: sel.from + open.length },
    userEvent: "input",
  });
  view.focus();
  return true;
}

/** Toggle ordered (numbered) list prefix `1. `, `2. `, ... on all lines touched by the selection. */
export function toggleOrderedList(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const startLine = state.doc.lineAt(sel.from).number;
  const endLine = state.doc.lineAt(sel.to).number;
  const lines = Array.from({ length: endLine - startLine + 1 }, (_, idx) => state.doc.line(startLine + idx));
  const nonEmpty = lines.filter((line) => line.text.trim().length > 0);
  const targets = nonEmpty.length > 0 ? nonEmpty : lines;
  const allOrdered = targets.every((line) => /^\s*\d+[.)]\s+/.test(line.text));
  const changes: Array<{ from: number; to: number; insert: string }> = [];

  if (allOrdered) {
    for (const line of targets) {
      const m = /^(\s*)\d+[.)]\s+/.exec(line.text);
      if (m) {
        changes.push({ from: line.from + m[1].length, to: line.from + m[0].length, insert: "" });
      }
    }
  } else {
    let index = 1;
    // Continue numbering from an immediately preceding ordered list item
    if (startLine > 1) {
      const prev = /^\s*(\d+)[.)]\s+/.exec(state.doc.line(startLine - 1).text);
      if (prev) index = Number(prev[1]) + 1;
    }
    for (const line of targets) {
      const existing = /^(\s*)(?:#{1,6}\s+|>\s*|[-+*]\s+|\d+[.)]\s+)/.exec(line.text);
      const prefix = `${index}. `;
      index += 1;
      if (existing) {
        changes.push({ from: line.from + existing[1].length, to: line.from + existing[0].length, insert: prefix });
      } else {
        const leading = /^(\s*)/.exec(line.text)?.[1].length ?? 0;
        changes.push({ from: line.from + leading, to: line.from + leading, insert: prefix });
      }
    }
  }

  if (changes.length > 0) view.dispatch({ changes, userEvent: "input" });
  view.focus();
  return true;
}

/** Toggle display / block math ($$ ... $$) around selection or insert new display equation block. */
export function toggleBlockMath(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const selected = state.doc.sliceString(sel.from, sel.to);

  if (selected.startsWith("$$") && selected.endsWith("$$") && selected.length >= 4) {
    const inner = selected.slice(2, -2).replace(/^\n+|\n+$/g, "");
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: inner },
      selection: { anchor: sel.from, head: sel.from + inner.length },
    });
    view.focus();
    return true;
  }

  const line = state.doc.lineAt(sel.from);
  const needLeadNl = sel.from > line.from ? "\n" : "";
  const endLine = state.doc.lineAt(sel.to);
  const needTrailNl = sel.to < endLine.to ? "\n" : "";

  if (selected) {
    const body = selected.trim();
    const insert = `${needLeadNl}$$\n${body}\n$$${needTrailNl}`;
    const bodyStart = sel.from + needLeadNl.length + 3;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: { anchor: bodyStart, head: bodyStart + body.length },
    });
  } else {
    const insert = `${needLeadNl}$$\n\n$$${needTrailNl}`;
    const cursorPos = sel.from + needLeadNl.length + 3;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: { anchor: cursorPos },
    });
  }
  view.focus();
  return true;
}

/** Convert all lines touched by the current selection to plain body paragraphs. */
export function setBodyParagraph(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const startLine = state.doc.lineAt(sel.from).number;
  const endLine = state.doc.lineAt(sel.to).number;
  const changes: Array<{ from: number; to: number; insert: string }> = [];

  for (let ln = startLine; ln <= endLine; ln++) {
    const line = state.doc.line(ln);
    const match = line.text.match(/^(?:#{1,6}\s+|>\s*|[-+*]\s+|\d+[.)]\s+)/);
    if (match) {
      changes.push({ from: line.from, to: line.from + match[0].length, insert: "" });
    }
  }

  if (changes.length > 0) view.dispatch({ changes });
  view.focus();
  return true;
}

/** Set or toggle heading level (1-6) on all lines touched by the current selection. */
export function toggleHeadingLevel(view: EditorView, level: number): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const startLine = state.doc.lineAt(sel.from).number;
  const endLine = state.doc.lineAt(sel.to).number;
  const targetPrefix = `${"#".repeat(Math.max(1, Math.min(6, level)))} `;
  const changes: Array<{ from: number; to: number; insert: string }> = [];

  for (let ln = startLine; ln <= endLine; ln++) {
    const line = state.doc.line(ln);
    const existing = line.text.match(/^(#{1,6})\s+/);
    if (existing && existing[0] === targetPrefix) {
      changes.push({ from: line.from, to: line.from + existing[0].length, insert: "" });
    } else if (existing) {
      changes.push({ from: line.from, to: line.from + existing[0].length, insert: targetPrefix });
    } else {
      changes.push({ from: line.from, to: line.from, insert: targetPrefix });
    }
  }

  view.dispatch({ changes });
  view.focus();
  return true;
}

/** Insert a Markdown image ![alt](path) with the URL/path selected for editing. */
export function insertImage(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const selected = state.doc.sliceString(sel.from, sel.to);
  const placeholderUrl = "image.png";
  const label = selected || t("shortcuts.imageAlt");
  const insert = `![${label}](${placeholderUrl})`;
  const urlStart = sel.from + 2 + label.length + 2;

  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert },
    selection: { anchor: urlStart, head: urlStart + placeholderUrl.length },
  });
  view.focus();
  return true;
}

function firstConfigWord(value: string, fallback: string): string {
  return value.split(/[\s,，]+/).map((part) => part.trim()).find(Boolean) || fallback;
}

function nextCaptionNumber(
  kind: "figure" | "table",
  config: Recognition,
  markdown: string,
  docPath: string
): string {
  const syntax = recognition(config, markdown);
  const expectedKind = kind === "figure" ? "图" : "表";
  let lastNumber = "";
  for (const line of markdown.split(/\r?\n/)) {
    const caption = syntax.caption(line);
    if (caption?.kind === expectedKind && caption.number) lastNumber = caption.number;
  }

  if (lastNumber) {
    const base = lastNumber.replace(/\s*[（(][a-z][）)]\s*$/i, "");
    const match = /^(.*?)(\d+)$/.exec(base);
    if (match) return `${match[1]}${Number(match[2]) + 1}`;
  }

  const separator = Array.from(config.separators || "-")[0] || "-";
  const fileName = (docPath || "").split(/[\\/]/).pop() || "";
  const chapter = /^(\d+)[._ -]/.exec(fileName)?.[1];
  return `${chapter || 1}${separator}1`;
}

/**
 * Insert a book-style figure/table caption using the user's current recognition
 * templates. Existing caption numbers in the document are continued; otherwise
 * the chapter number from a filename like `2.4_title.md` is used.
 */
export function insertCaption(
  view: EditorView,
  kind: "figure" | "table",
  recognitionConfig?: Recognition,
  docPath = ""
): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const markdown = state.doc.toString();
  const config = resolveRecognition(recognitionConfig);
  const selectedTitle = markdown.slice(sel.from, sel.to).trim();
  const title = selectedTitle || t("shortcuts.captionTitle");
  const label = firstConfigWord(kind === "figure" ? config.figures : config.tables, kind === "figure" ? "图" : "表");
  const number = nextCaptionNumber(kind, config, markdown, docPath);
  const template = (kind === "figure" ? config.figureCaptions[0] : config.tableCaptions[0]) || "";
  const slot = kind === "figure" ? "{图号}" : "{表号}";
  const filled = template
    .replace(slot, () => `${label} ${number}`)
    .replace("{标题}", () => title);
  const text = kind === "figure" ? `![${filled}](image.png)` : filled;
  const foundTitleOffset = text.lastIndexOf(title);

  let from = sel.from;
  let to = sel.to;
  let insertText = text;
  let leading = 0;
  if (sel.empty) {
    const line = state.doc.lineAt(sel.from);
    if (!line.text.trim()) {
      from = line.from;
      to = line.to;
    } else {
      insertText = `\n\n${text}\n\n`;
      leading = 2;
    }
  }
  const insertedEnd = from + insertText.length;
  const titleStart =
    foundTitleOffset >= 0
      ? Math.min(insertedEnd, from + leading + foundTitleOffset)
      : insertedEnd;
  const titleEnd =
    foundTitleOffset >= 0 ? Math.min(insertedEnd, titleStart + title.length) : titleStart;
  view.dispatch({
    changes: { from, to, insert: insertText },
    selection: { anchor: titleStart, head: titleEnd },
  });
  view.focus();
  return true;
}

/** Insert a standard 3-column Markdown table snippet. */
export function insertMarkdownTable(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.from);
  const leadNl = sel.from > line.from ? "\n\n" : "";
  const col1 = t("shortcuts.tableCol1");
  const col2 = t("shortcuts.tableCol2");
  const col3 = t("shortcuts.tableCol3");
  const cell = t("shortcuts.tableCell");
  const snippet =
    `${leadNl}| ${col1} | ${col2} | ${col3} |\n` +
    `| --- | --- | --- |\n` +
    `| ${cell} | ${cell} | ${cell} |\n`;
  const firstCellStart = sel.from + leadNl.length + 2;
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: snippet },
    selection: { anchor: firstCellStart, head: firstCellStart + col1.length },
  });
  view.focus();
  return true;
}
