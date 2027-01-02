import { headingLabel, manualNumberLength } from "../word/headingLabel.ts";
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";

// Even a short paper can contain thousands of KaTeX or table nodes.
// Bound the scan to the small-document path in the paper viewport patch.
const windowed = new WeakMap<EditorState["doc"], boolean>();
export function needsWindowing(doc: EditorState["doc"]) {
  if (doc.length > 24000 || doc.lines > 450) return true;
  const cached = windowed.get(doc);
  if (cached !== undefined) return cached;
  let cost = doc.length / 160;
  for (const line of doc.iterLines()) {
    for (let i = 0; i < line.length; i++) {
      if (line[i] === "$") cost += 1;
      else if (line[i] === "|") cost += 0.5;
      else if (line[i] === "!" && line[i + 1] === "[") cost += 6;
    }
    if (cost >= 120) break;
  }
  windowed.set(doc, cost >= 120);
  return cost >= 120;
}

export type LiveToken = {
  kind: "hide" | "math" | "display" | "heading" | "quote" | "list" | "code" | "link" | "bullet" | "ordered" | "image" | "emphasis" | "strong";
  from: number;
  to: number;
  level?: number;
  number?: string;
  value?: number;
};

export function editing(state: EditorState, focused: boolean, from: number, to: number) {
  if (!focused) return false;
  return state.selection.ranges.some(range =>
    range.empty
      ? range.from <= to && range.to >= from
      : range.from >= from && range.to <= to && (range.from > from || range.to < to)
  );
}

function editingCaret(state: EditorState, focused: boolean, from: number, to: number) {
  if (!focused) return false;
  return state.selection.ranges.some(range => range.empty && range.from <= to && range.to >= from);
}

// Only inspect the viewport. Never infer offset ranges from rendered text.
export function visibleTokens(state: EditorState, from: number, to: number, focused: boolean, numbered = false) {
  const tokens: LiveToken[] = [];
  const { doc } = state;
  const numbers = numbered ? headingNumbers(state) : undefined;
  syntaxTree(state).iterate({
    from, to,
    enter(node) {
      const { name, from: start, to: end } = node;
      const active = editing(state, focused, start, end);
      const hide = (a: number, b: number) => {
        if (a < b && doc.lineAt(a).number === doc.lineAt(b).number)
          tokens.push({ kind: "hide", from: a, to: b });
      };
      if (name === "Table" || name === "FencedCode" || name === "CodeBlock" || name === "DisplayMath") return false;
      if (name.startsWith("ATXHeading")) {
        const headingActive = editingCaret(state, focused, start, end);
        const number = headingActive ? undefined : numbers?.get(start);
        tokens.push({ kind: "heading", from: doc.lineAt(start).from, to: end, level: Number(name.at(-1)), number });
        if (!headingActive) {
          const prefix = doc.sliceString(start, end).match(/^#+[ \t]+/)?.[0];
          if (prefix) {
            const titleStart = start + prefix.length;
            hide(start, titleStart + (number ? manualNumberLength(doc.sliceString(titleStart, end)) : 0));
          }
        }
      } else if (name === "StrongEmphasis" || name === "Emphasis" || name === "Strikethrough" || name === "InlineCode") {
        const first = node.node.firstChild, last = node.node.lastChild;
        if (name === "InlineCode") tokens.push({ kind: "code", from: start, to: end });
        else if (name === "Emphasis") tokens.push({ kind: "emphasis", from: start, to: end });
        else if (name === "StrongEmphasis") tokens.push({ kind: "strong", from: start, to: end });
        if (!active && first && last && first.from !== last.from) {
          hide(first.from, first.to);
          hide(last.from, last.to);
        }
      } else if (name === "Link") {
        const close = node.node.getChildren("LinkMark")[1];
        if (close && close.from > start + 1) {
          tokens.push({ kind: "link", from: start + 1, to: close.from });
          if (!active) {
            hide(start, start + 1);
            hide(close.from, end);
          }
        }
      } else if (name === "Image") {
        const line = doc.lineAt(start);
        if (!editing(state, focused, line.from, line.to) && line.text.trimStart().startsWith("![")) {
          tokens.push({ kind: "image", from: line.from, to: line.to });
        }
        return false;
      } else if (name === "QuoteMark") {
        const line = doc.lineAt(start);
        tokens.push({ kind: "quote", from: line.from, to: end });
        if (!editingCaret(state, focused, line.from, line.to)) hide(start, end);
      } else if (name === "ListMark") {
        const line = doc.lineAt(start);
        const markText = doc.sliceString(start, end);
        tokens.push({ kind: "list", from: line.from, to: end });
        if (/^[-+*]$/.test(markText) && !editingCaret(state, focused, line.from, line.to)) {
          tokens.push({ kind: "bullet", from: start, to: end });
        } else if (/^\d+[.)]$/.test(markText) && !editingCaret(state, focused, start, end)) {
          let itemNumber = Number(markText.slice(0, -1)) || 1;
          const itemNode = node.node.parent;
          const listNode = itemNode?.parent;
          if (itemNode && listNode && listNode.name === "OrderedList") {
            const items = listNode.getChildren("ListItem");
            const firstMark = items[0]?.getChild("ListMark");
            const firstText = firstMark ? doc.sliceString(firstMark.from, firstMark.to) : "";
            const startNum = /^\d+[.)]$/.test(firstText) ? Number(firstText.slice(0, -1)) : 1;
            const idx = items.findIndex((it) => it.from === itemNode.from);
            if (idx >= 0) itemNumber = startNum + idx;
          }
          tokens.push({ kind: "ordered", from: start, to: end, value: itemNumber });
        }
      } else if (name === "InlineMath" && !active) {
        const display = doc.sliceString(start, start + 2) === "$$";
        tokens.push({ kind: display ? "display" : "math", from: start, to: end });
      }
    },
  });
  return tokens;
}

// Cache by parsed tree. Moving the caret and scrolling must not renumber the document.
const numberCache = new WeakMap<ReturnType<typeof syntaxTree>, Map<number, string>>();
function headingNumbers(state: EditorState) {
  const tree = syntaxTree(state);
  const cached = numberCache.get(tree);
  if (cached) return cached;
  const numbers = new Map<number, string>();
  const counters = [0, 0, 0, 0, 0, 0];
  tree.iterate({
    enter({ name, from, to }) {
      if (name === "Document") return;
      if (name.startsWith("ATXHeading")) {
        const title = state.doc.sliceString(from, to).match(/^#+\s+(.+)$/)?.[1];
        if (title) numbers.set(from, headingLabel(title, Number(name.at(-1)), counters, true).numPrefix);
      }
      return false;
    },
  });
  numberCache.set(tree, numbers);
  return numbers;
}

// Multiline replacements must come from a state field before CodeMirror computes its viewport.
export function displayRanges(state: EditorState) {
  const ranges: LiveToken[] = [];
  syntaxTree(state).iterate({
    enter({ name, from, to }) {
      if (name === "Document") return;
      if (name === "DisplayMath" && to - from > 4 && state.doc.sliceString(to - 2, to) === "$$") {
        ranges.push({ kind: "display", from, to });
      }
      return false;
    },
  });
  return ranges;
}
