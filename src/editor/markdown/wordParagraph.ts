import { syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  EditorState,
  Prec,
  RangeSet,
  RangeValue,
  StateField,
  type Extension,
  type Range,
  type Text,
} from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import {
  frontmatterLines,
  isBlankContinuationLine,
  isParagraphSeparatorBlankLine,
  lastNonBlankLineNumber,
  shouldCollapseSeparatorBlankLine,
} from "../word/paperMetrics.ts";

const NON_PROSE_PREFIX_RE = /^\s*(?:#{1,6}\s|[>!|]|[-+*]\s|\d+[.)]\s|\$\$|~~~|\x60{3})/;
const HEADING_LINE_RE = /^\s*#{1,6}\s/;
const STANDALONE_IMAGE_RE = /^!\[(?:\\.|[^\]\\])*\]\((?:[^()\r\n]|\([^()\r\n]*\))+\)(?:\{[^{}]*\})?$/;

export type PlainProseCheck = (text: string) => boolean;

export function defaultIsPlainProse(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.length > 0 &&
    !NON_PROSE_PREFIX_RE.test(text) &&
    !STANDALONE_IMAGE_RE.test(trimmed)
  );
}

class SeparatorAtom extends RangeValue {}
const SEPARATOR_ATOM = new SeparatorAtom();

/**
 * Tracks blank lines that were intentionally created as visible extra blank
 * lines (2nd+ blank line) so typing below them does not collapse them.
 */
export const keptBlankLines = StateField.define<ReadonlySet<number>>({
  create: () => new Set(),
  update(prev, tr) {
    if (!tr.docChanged) return prev;
    const next = new Set<number>();
    const { doc } = tr.state;
    const oldDoc = tr.startState.doc;
    for (const oldPos of prev) {
      const mapped = tr.changes.mapPos(oldPos, -1);
      if (mapped >= 0 && mapped <= doc.length) {
        const line = doc.lineAt(mapped);
        if (line.text.trim() === "" && line.number > 2 && doc.line(line.number - 1).text.trim() === "") {
          next.add(line.from);
        }
      }
    }
    const oldLast = lastNonBlankLineNumber(oldDoc);
    const newLast = lastNonBlankLineNumber(doc);
    // Keep only intentional extra blank lines (2nd+ blank line after oldLast)
    // expanded; the 1st blank line is the standard Markdown paragraph separator.
    if (newLast > oldLast && oldLast >= 0) {
      const startLine = Math.max(2, oldLast + 2);
      const endLine = Math.min(doc.lines, newLast - 1);
      for (let n = startLine; n <= endLine; n++) {
        const line = doc.line(n);
        if (line.text.trim() === "") {
          next.add(line.from);
        }
      }
    }
    const oldHead = tr.startState.selection.main.empty ? tr.startState.selection.main.head : -1;
    const oldActiveEmptyLine =
      oldHead >= 0
        ? (() => {
            const ln = oldDoc.lineAt(Math.min(oldHead, oldDoc.length));
            return ln.text.trim() === "" ? ln.number : null;
          })()
        : null;
    const head = tr.state.selection.main.head;
    const editedLine = doc.lineAt(Math.min(head, doc.length));
    if (editedLine.text.trim() !== "" && editedLine.number >= 3) {
      const above = doc.line(editedLine.number - 1);
      if (
        above.text.trim() === "" &&
        !next.has(above.from) &&
        !isParagraphSeparatorBlankLine(doc, above.number, newLast)
      ) {
        const oldAbovePos = Math.min(
          oldDoc.length,
          Math.max(0, tr.changes.invert(oldDoc).mapPos(above.from, -1)),
        );
        const oldAboveLine = oldDoc.lineAt(oldAbovePos);
        if (
          oldAboveLine.text.trim() === "" &&
          !shouldCollapseSeparatorBlankLine(oldDoc, oldAboveLine.number, oldLast, oldActiveEmptyLine)
        ) {
          next.add(above.from);
        }
      }
    }
    return next.size === prev.size && [...next].every((v) => prev.has(v)) ? prev : next;
  },
});

export function getActiveEmptyLine(state: EditorState, focused: boolean): number | null {
  if (!focused) return null;
  const sel = state.selection.main;
  if (!sel.empty) return null;
  const ln = state.doc.lineAt(sel.head);
  return ln.text.trim() === "" ? ln.number : null;
}

function insideStructuredBlock(state: EditorState, pos: number): boolean {
  let node: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(pos, -1).node;
  while (node) {
    if (
      node.name === "FencedCode" ||
      node.name === "CodeBlock" ||
      node.name === "DisplayMath" ||
      node.name === "Table"
    ) {
      return true;
    }
    node = node.parent;
  }
  return false;
}

/**
 * Compute atomic ranges covering every collapsed blank paragraph separator
 * (`[sepLine.from - 1, sepLine.to + 1]`).
 *
 * Because CodeMirror's `skipAtomicRanges` uses strict inequality (`pos > from && pos < to`),
 * the endpoints `sepLine.from - 1` (end of previous paragraph) and `sepLine.to + 1`
 * (start of next paragraph or active empty paragraph) remain valid cursor positions, while:
 * - ArrowUp / ArrowDown / ArrowLeft / ArrowRight skip straight over hidden separators
 * - Mouse clicks never land inside a `0.02px` separator line
 * - Backspace at `|B` and Delete at `A|` remove the entire `\n\n` atomically instead of
 *   leaving a single `\n` that would strip B's first-line indent.
 */
export function buildParagraphSeparatorAtoms(state: EditorState, focused = true): RangeSet<RangeValue> {
  const { doc } = state;
  const fm = frontmatterLines(doc);
  const lastNonBlank = lastNonBlankLineNumber(doc);
  const kept = state.field(keptBlankLines, false);
  const activeEmpty = getActiveEmptyLine(state, focused);
  const ranges: Range<RangeValue>[] = [];

  for (let n = 2; n < doc.lines; n++) {
    if (fm && n <= fm) continue;
    const line = doc.line(n);
    if (line.length !== 0) continue;
    if (activeEmpty === n) continue;
    if (kept?.has(line.from)) continue;
    if (!shouldCollapseSeparatorBlankLine(doc, n, lastNonBlank, activeEmpty)) continue;
    if (insideStructuredBlock(state, line.from)) continue;
    const from = line.from - 1;
    const to = line.to + 1;
    if (from >= 0 && to <= doc.length && to > from) {
      ranges.push(SEPARATOR_ATOM.range(from, to));
    }
  }
  return RangeSet.of(ranges, true);
}

/**
 * Word-style Enter transaction spec for Live Mode.
 * Returns null if default CodeMirror Enter should handle the key.
 */
export function computeWordEnterTransaction(
  state: EditorState,
  isPlainProse: PlainProseCheck = defaultIsPlainProse,
): { changes: { from: number; to: number; insert: string }; selection: { anchor: number } } | null {
  if (state.selection.ranges.length !== 1) return null;
  const sel = state.selection.main;
  const { doc } = state;
  const line = doc.lineAt(sel.from);
  const endLine = doc.lineAt(sel.to);
  const fm = frontmatterLines(doc);
  if (fm && line.number <= fm) return null;
  if (insideStructuredBlock(state, sel.from)) return null;

  // Heading line at EOL followed immediately by plain prose (`# Title|\nPara`):
  // insert a single newline so caret lands on an empty line right under heading;
  // typing on that line auto-separates from `Para` via the typing filter.
  if (sel.empty && HEADING_LINE_RE.test(line.text) && sel.from === line.to) {
    return null;
  }

  if (!isPlainProse(line.text) || !isPlainProse(endLine.text)) {
    return null;
  }

  // Caret at very start of a plain paragraph (`|B`): push B down by 1 visible line.
  if (sel.empty && sel.from === line.from) {
    const prevBlank = line.number > 1 && doc.line(line.number - 1).text.trim() === "";
    if (line.number === 1 || prevBlank) {
      // `|B` at line 1 or `A\n\n|B`: single `\n` creates 1 visible blank line above `|B`.
      return {
        changes: { from: sel.from, to: sel.to, insert: "\n" },
        selection: { anchor: sel.from + 1 },
      };
    }
    // Directly below a heading (`# Title\n|B`): `\n\n` yields 1 collapsed sep + 1 visible blank.
    return {
      changes: { from: sel.from, to: sel.to, insert: "\n\n" },
      selection: { anchor: sel.from + 2 },
    };
  }

  // Caret at end of a plain paragraph (`A|`) whose next line is ALREADY a blank separator (`A|\n\nB`):
  // reuse the existing separator (`A\n\n|\nB`) so we create 1 empty paragraph line without leaving
  // 2 blank lines if the user moves away without typing.
  if (
    sel.empty &&
    sel.from === line.to &&
    line.number < doc.lines &&
    doc.line(line.number + 1).text.trim() === ""
  ) {
    const nextLine = doc.line(line.number + 1);
    if (nextLine.to < doc.length) {
      return {
        changes: { from: nextLine.to, to: nextLine.to, insert: "\n" },
        selection: { anchor: nextLine.to + 1 },
      };
    }
  }

  // Default for plain prose (end of paragraph at EOF, splitting mid-paragraph `你好|世界`,
  // or replacing a selection across plain prose): insert standard `\n\n` paragraph break.
  return {
    changes: { from: sel.from, to: sel.to, insert: "\n\n" },
    selection: { anchor: sel.from + 2 },
  };
}

/**
 * Word-style Backspace on an empty line immediately after a collapsed separator
 * (`A\n\n|\nB`): removes the empty line cleanly and returns caret to `A|` without
 * collapsing `A` and `B` into a single unindented hard-break paragraph.
 */
export function computeWordEmptyLineBackspace(
  state: EditorState,
): { changes: { from: number; to: number; insert: string }; selection: { anchor: number } } | null {
  if (state.selection.ranges.length !== 1) return null;
  const sel = state.selection.main;
  if (!sel.empty) return null;
  const { doc } = state;
  const line = doc.lineAt(sel.from);
  if (line.length !== 0 || line.number <= 2 || line.number >= doc.lines) return null;
  const prev = doc.line(line.number - 1);
  const prev2 = doc.line(line.number - 2);
  if (prev.length === 0 && prev2.text.trim() !== "") {
    // Delete this empty line's newline (`line.from - 1 .. line.from`), returning to `A|\n\n...`.
    return {
      changes: { from: line.from - 1, to: line.from, insert: "" },
      selection: { anchor: prev2.to },
    };
  }
  return null;
}

/**
 * Mirror of `computeWordEmptyLineBackspace` for Delete at the end of a paragraph
 * followed by a collapsed separator plus one or more visible extra blank lines
 * (`A|\n\n\nB`): deletes one extra blank line (`\n`) instead of ripping out the
 * atomic `\n\n` separator and collapsing `A` and `B` into a single hard break.
 */
export function computeWordExtraBlankDelete(
  state: EditorState,
): { changes: { from: number; to: number; insert: string }; selection: { anchor: number } } | null {
  if (state.selection.ranges.length !== 1) return null;
  const sel = state.selection.main;
  if (!sel.empty) return null;
  const { doc } = state;
  const line = doc.lineAt(sel.from);
  if (sel.from !== line.to || line.text.trim() === "" || line.number + 2 >= doc.lines) return null;
  const next1 = doc.line(line.number + 1);
  const next2 = doc.line(line.number + 2);
  if (next1.length === 0 && next2.length === 0) {
    return {
      changes: { from: next2.from - 1, to: next2.from, insert: "" },
      selection: { anchor: sel.from },
    };
  }
  return null;
}

/**
 * When typing printable text on an empty paragraph line that sits directly above
 * a plain prose line (`A\n\n|\nB` or `# Title\n|\nB`), automatically append a
 * trailing `\n` separator so `B` keeps its paragraph boundary and first-line indent.
 */
export function createEmptyLineTypingSeparatorFilter(
  isPlainProse: PlainProseCheck = defaultIsPlainProse,
): Extension {
  return EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || (!tr.isUserEvent("input.type") && !tr.isUserEvent("input.paste"))) return tr;
    const startState = tr.startState;
    if (startState.selection.ranges.length !== 1) return tr;
    const sel = startState.selection.main;
    if (!sel.empty) return tr;
    const doc = startState.doc;
    const line = doc.lineAt(sel.from);
    if (line.text.trim() !== "") return tr;
    if (line.number >= doc.lines) return tr;
    const fm = frontmatterLines(doc);
    if (fm && line.number <= fm) return tr;
    if (insideStructuredBlock(startState, sel.from)) return tr;
    // Preserve intentional Shift+Enter soft continuation lines (where previous line is plain prose).
    if (isBlankContinuationLine(doc, line.number, isPlainProse)) return tr;
    const nextLine = doc.line(line.number + 1);
    const isTrailingEofEmptyLine = nextLine.length === 0 && line.number + 1 === doc.lines;
    if (!isPlainProse(nextLine.text) && !isTrailingEofEmptyLine) return tr;

    let insertedText = "";
    let changeCount = 0;
    let changeFrom = -1;
    let changeTo = -1;
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      changeCount += 1;
      changeFrom = fromA;
      changeTo = toA;
      insertedText = inserted.toString();
    });
    if (
      changeCount !== 1 ||
      changeFrom !== sel.from ||
      changeTo !== sel.to ||
      !insertedText ||
      insertedText.includes("\n") ||
      !isPlainProse(insertedText)
    ) {
      return tr;
    }

    return {
      changes: { from: sel.from, to: sel.to, insert: insertedText + "\n" },
      selection: EditorSelection.cursor(sel.from + insertedText.length),
      userEvent: "input.type",
    };
  });
}

export interface WordParagraphOptions {
  isPlainProse?: PlainProseCheck;
  isCaptionEditing?: (state: EditorState) => boolean;
}

export function wordParagraphExtension(options: WordParagraphOptions = {}): Extension {
  const isPlainProse = options.isPlainProse ?? defaultIsPlainProse;
  const isCaptionEditing = options.isCaptionEditing;

  const paragraphKeymap = Prec.high(
    keymap.of([
      {
        key: "Enter",
        run(view) {
          if (view.composing || !view.state.facet(EditorView.editable)) return false;
          if (isCaptionEditing?.(view.state)) return false;
          const spec = computeWordEnterTransaction(view.state, isPlainProse);
          if (!spec) return false;
          view.dispatch({
            ...spec,
            scrollIntoView: true,
            userEvent: "input.type",
          });
          return true;
        },
      },
      {
        key: "Shift-Enter",
        run(view) {
          if (view.composing || !view.state.facet(EditorView.editable)) return false;
          if (isCaptionEditing?.(view.state)) return false;
          const sel = view.state.selection.main;
          if (view.state.selection.ranges.length !== 1) return false;
          view.dispatch({
            changes: { from: sel.from, to: sel.to, insert: "\n" },
            selection: { anchor: sel.from + 1 },
            scrollIntoView: true,
            userEvent: "input.type",
          });
          return true;
        },
      },
      {
        key: "Backspace",
        run(view) {
          if (view.composing || !view.state.facet(EditorView.editable)) return false;
          if (isCaptionEditing?.(view.state)) return false;
          const spec = computeWordEmptyLineBackspace(view.state);
          if (!spec) return false;
          view.dispatch({
            ...spec,
            scrollIntoView: true,
            userEvent: "delete.backward",
          });
          return true;
        },
      },
      {
        key: "Delete",
        run(view) {
          if (view.composing || !view.state.facet(EditorView.editable)) return false;
          if (isCaptionEditing?.(view.state)) return false;
          const spec = computeWordExtraBlankDelete(view.state);
          if (!spec) return false;
          view.dispatch({
            ...spec,
            scrollIntoView: true,
            userEvent: "delete.forward",
          });
          return true;
        },
      },
    ]),
  );

  return [
    keptBlankLines,
    paragraphKeymap,
    createEmptyLineTypingSeparatorFilter(isPlainProse),
    EditorView.atomicRanges.of((view) => {
      if (!view.state.facet(EditorView.editable)) return RangeSet.empty;
      return buildParagraphSeparatorAtoms(view.state, view.hasFocus);
    }),
  ];
}

export type LineVisualRole =
  | "heading"
  | "indented-prose"
  | "continuation-prose"
  | "indented-empty"
  | "continuation-empty"
  | "collapsed-separator"
  | "visible-blank"
  | "other";

/**
 * Pure mirror of `liveEditing.ts` line classification for automated behavioral tests.
 */
export function classifyLineRole(
  state: EditorState,
  lineNumber: number,
  focused: boolean,
  isPlainProse: PlainProseCheck = defaultIsPlainProse,
): LineVisualRole {
  const { doc } = state;
  const line = doc.line(lineNumber);
  if (HEADING_LINE_RE.test(line.text)) return "heading";
  const lastNonBlank = lastNonBlankLineNumber(doc);
  const kept = state.field(keptBlankLines, false);
  const activeEmpty = getActiveEmptyLine(state, focused);
  const sel = state.selection.main;
  const active =
    focused &&
    (sel.empty
      ? sel.from >= line.from && sel.from <= line.to
      : sel.from >= line.from && sel.to <= line.to && (sel.from > line.from || sel.to < line.to));

  if (line.text.trim() === "") {
    if (!active && !kept?.has(line.from) && shouldCollapseSeparatorBlankLine(doc, lineNumber, lastNonBlank, activeEmpty)) {
      return "collapsed-separator";
    }
    if (active && isBlankContinuationLine(doc, lineNumber, isPlainProse)) {
      return "continuation-empty";
    }
    if (active) return "indented-empty";
    return "visible-blank";
  }

  if (isPlainProse(line.text)) {
    if (lineNumber > 1 && isPlainProse(doc.line(lineNumber - 1).text)) {
      return "continuation-prose";
    }
    return "indented-prose";
  }
  return "other";
}

export function classifyAllLines(
  state: EditorState,
  focused = true,
  isPlainProse: PlainProseCheck = defaultIsPlainProse,
): LineVisualRole[] {
  const out: LineVisualRole[] = [];
  for (let n = 1; n <= state.doc.lines; n++) {
    out.push(classifyLineRole(state, n, focused, isPlainProse));
  }
  return out;
}

export type DocText = Text;
