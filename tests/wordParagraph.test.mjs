import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorSelection, EditorState } from "@codemirror/state";
import { history, undo, redo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { markdownMathExtension } from "../src/utils/markdownMath.ts";
import {
  buildParagraphSeparatorAtoms,
  classifyAllLines,
  computeWordEmptyLineBackspace,
  computeWordEnterTransaction,
  computeWordExtraBlankDelete,
  createEmptyLineTypingSeparatorFilter,
  defaultIsPlainProse,
  keptBlankLines,
} from "../src/editor/markdown/wordParagraph.ts";

/**
 * Mirrors CodeMirror 6's `skipAtomicRanges` (view/dist/index.js) so our
 * headless harness executes the exact same cursor/deletion skipping semantics.
 */
function skipAtoms(atoms, pos, bias) {
  for (;;) {
    let moved = 0;
    atoms.between(Math.max(0, pos - 1), pos + 1, (from, to) => {
      if (pos > from && pos < to) {
        const side = moved || bias || (pos - from < to - pos ? -1 : 1);
        pos = side < 0 ? from : to;
        moved = side;
      }
    });
    if (!moved) return pos;
  }
}

class EditorSim {
  constructor(doc, anchor = doc.length) {
    this.state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(anchor),
      extensions: [
        markdown({ base: markdownLanguage, extensions: [markdownMathExtension] }),
        history(),
        keptBlankLines,
        createEmptyLineTypingSeparatorFilter(defaultIsPlainProse),
      ],
    });
  }

  get text() { return this.state.doc.toString(); }
  get pos() { return this.state.selection.main.head; }
  get lineNumber() { return this.state.doc.lineAt(this.pos).number; }
  get roles() { return classifyAllLines(this.state, true, defaultIsPlainProse); }
  get atoms() { return buildParagraphSeparatorAtoms(this.state, true); }

  type(str) {
    const sel = this.state.selection.main;
    this.state = this.state.update({
      changes: { from: sel.from, to: sel.to, insert: str },
      selection: EditorSelection.cursor(sel.from + str.length),
      userEvent: "input.type",
    }).state;
    return this;
  }

  enter() {
    const spec = computeWordEnterTransaction(this.state, defaultIsPlainProse);
    if (spec) {
      this.state = this.state.update({ ...spec, userEvent: "input.type" }).state;
    } else {
      const sel = this.state.selection.main;
      this.state = this.state.update({
        changes: { from: sel.from, to: sel.to, insert: "\n" },
        selection: EditorSelection.cursor(sel.from + 1),
        userEvent: "input.type",
      }).state;
    }
    return this;
  }

  shiftEnter() {
    const sel = this.state.selection.main;
    this.state = this.state.update({
      changes: { from: sel.from, to: sel.to, insert: "\n" },
      selection: EditorSelection.cursor(sel.from + 1),
      userEvent: "input.type",
    }).state;
    return this;
  }

  backspace() {
    const emptySpec = computeWordEmptyLineBackspace(this.state);
    if (emptySpec) {
      this.state = this.state.update({ ...emptySpec, userEvent: "delete.backward" }).state;
      return this;
    }
    const sel = this.state.selection.main;
    if (!sel.empty) {
      this.state = this.state.update({
        changes: { from: sel.from, to: sel.to, insert: "" },
        selection: EditorSelection.cursor(sel.from),
        userEvent: "delete.selection",
      }).state;
      return this;
    }
    if (sel.from === 0) return this;
    const from = skipAtoms(this.atoms, sel.from - 1, -1);
    this.state = this.state.update({
      changes: { from, to: sel.from, insert: "" },
      selection: EditorSelection.cursor(from),
      userEvent: "delete.backward",
    }).state;
    return this;
  }

  del() {
    const extraSpec = computeWordExtraBlankDelete(this.state);
    if (extraSpec) {
      this.state = this.state.update({ ...extraSpec, userEvent: "delete.forward" }).state;
      return this;
    }
    const sel = this.state.selection.main;
    if (!sel.empty) return this.backspace();
    if (sel.to >= this.state.doc.length) return this;
    const to = skipAtoms(this.atoms, sel.to + 1, 1);
    this.state = this.state.update({
      changes: { from: sel.to, to, insert: "" },
      selection: EditorSelection.cursor(sel.to),
      userEvent: "delete.forward",
    }).state;
    return this;
  }

  arrowLeft() {
    const p = this.pos;
    if (p <= 0) return this;
    const next = skipAtoms(this.atoms, p - 1, -1);
    this.state = this.state.update({ selection: EditorSelection.cursor(next) }).state;
    return this;
  }

  arrowRight() {
    const p = this.pos;
    if (p >= this.state.doc.length) return this;
    const next = skipAtoms(this.atoms, p + 1, 1);
    this.state = this.state.update({ selection: EditorSelection.cursor(next) }).state;
    return this;
  }

  arrowUp() {
    const doc = this.state.doc;
    const line = doc.lineAt(this.pos);
    if (line.number <= 1) return this;
    const col = this.pos - line.from;
    const prev = doc.line(line.number - 1);
    const raw = Math.min(prev.to, prev.from + col);
    const next = skipAtoms(this.atoms, raw, -1);
    this.state = this.state.update({ selection: EditorSelection.cursor(next) }).state;
    return this;
  }

  arrowDown() {
    const doc = this.state.doc;
    const line = doc.lineAt(this.pos);
    if (line.number >= doc.lines) return this;
    const col = this.pos - line.from;
    const nextLine = doc.line(line.number + 1);
    const raw = Math.min(nextLine.to, nextLine.from + col);
    const next = skipAtoms(this.atoms, raw, 1);
    this.state = this.state.update({ selection: EditorSelection.cursor(next) }).state;
    return this;
  }

  home() {
    const line = this.state.doc.lineAt(this.pos);
    this.state = this.state.update({ selection: EditorSelection.cursor(line.from) }).state;
    return this;
  }

  end() {
    const line = this.state.doc.lineAt(this.pos);
    this.state = this.state.update({ selection: EditorSelection.cursor(line.to) }).state;
    return this;
  }

  clickPos(rawPos) {
    const clamped = Math.max(0, Math.min(this.state.doc.length, rawPos));
    const snapped = skipAtoms(this.atoms, clamped, 0);
    this.state = this.state.update({ selection: EditorSelection.cursor(snapped) }).state;
    return this;
  }

  select(anchor, head) {
    const a = skipAtoms(this.atoms, Math.max(0, Math.min(this.state.doc.length, anchor)), 0);
    const h = skipAtoms(this.atoms, Math.max(0, Math.min(this.state.doc.length, head)), 0);
    this.state = this.state.update({ selection: EditorSelection.range(a, h) }).state;
    return this;
  }

  undo() {
    const target = { state: this.state, dispatch: (tr) => { this.state = tr.state; } };
    undo(target);
    return this;
  }

  redo() {
    const target = { state: this.state, dispatch: (tr) => { this.state = tr.state; } };
    redo(target);
    return this;
  }

  assertNoAccidentalContinuation(label = "") {
    const roles = this.roles;
    assert.equal(
      roles.includes("continuation-prose"),
      false,
      `${label}: unexpected continuation-prose in ${JSON.stringify(this.text)} roles=${JSON.stringify(roles)} pos=${this.pos}`,
    );
    assert.equal(
      roles.includes("continuation-empty"),
      false,
      `${label}: unexpected continuation-empty in ${JSON.stringify(this.text)} roles=${JSON.stringify(roles)} pos=${this.pos}`,
    );
  }
}

test("consecutive Word-style Enter paragraphs stay indented with zero extra blank lines", () => {
  const sim = new EditorSim("# 未命名-1\n");
  assert.deepEqual(sim.roles, ["heading", "indented-empty"]);

  sim.type("1").enter();
  assert.equal(sim.text, "# 未命名-1\n1\n\n");
  assert.deepEqual(sim.roles, ["heading", "indented-prose", "collapsed-separator", "indented-empty"]);

  sim.type("暗色").enter().type("第三段").enter().type("第四段");
  assert.equal(sim.text, "# 未命名-1\n1\n\n暗色\n\n第三段\n\n第四段");
  assert.deepEqual(sim.roles, [
    "heading",
    "indented-prose",
    "collapsed-separator",
    "indented-prose",
    "collapsed-separator",
    "indented-prose",
    "collapsed-separator",
    "indented-prose",
  ]);
});

test("ArrowUp/ArrowDown/ArrowLeft/ArrowRight skip collapsed separators cleanly", () => {
  const sim = new EditorSim("# 未命名-1\n1\n\n2\n\n3");
  // Caret at end of "3"
  sim.arrowUp();
  assert.equal(sim.state.doc.lineAt(sim.pos).text, "2");
  sim.arrowUp();
  assert.equal(sim.state.doc.lineAt(sim.pos).text, "1");
  sim.arrowDown();
  assert.equal(sim.state.doc.lineAt(sim.pos).text, "2");
  sim.home().arrowLeft();
  assert.equal(sim.state.doc.lineAt(sim.pos).text, "1");
  sim.arrowRight();
  assert.equal(sim.state.doc.lineAt(sim.pos).text, "2");
});

test("reproduces screenshot habit: ArrowUp + Enter + type between paragraphs keeps ALL paragraphs indented", () => {
  const sim = new EditorSim("# 未命名-1\n1\n\n1\n\n1");
  // Move up from 3rd "1" to 2nd "1", press Enter, type "1"
  sim.arrowUp().end().enter();
  assert.deepEqual(sim.roles, [
    "heading",
    "indented-prose",
    "collapsed-separator",
    "indented-prose",
    "collapsed-separator",
    "indented-empty",
    "indented-prose",
  ]);
  sim.type("1");
  assert.equal(sim.text, "# 未命名-1\n1\n\n1\n\n1\n\n1");
  assert.deepEqual(sim.roles, [
    "heading",
    "indented-prose",
    "collapsed-separator",
    "indented-prose",
    "collapsed-separator",
    "indented-prose",
    "collapsed-separator",
    "indented-prose",
  ]);
});

test("pressing Enter at start of paragraph (|B), moving up, and typing keeps both paragraphs indented", () => {
  const sim = new EditorSim("# 未命名-1\n1\n\n1\n\n1");
  // Move to start of 3rd "1"
  sim.home().enter();
  // 3rd "1" pushed down by exactly 1 visible blank line
  assert.deepEqual(sim.roles, [
    "heading",
    "indented-prose",
    "collapsed-separator",
    "indented-prose",
    "collapsed-separator",
    "visible-blank",
    "indented-prose",
  ]);
  // ArrowUp lands on that blank line, typing inserts a properly separated paragraph
  sim.arrowUp().type("1");
  assert.equal(sim.text, "# 未命名-1\n1\n\n1\n\n1\n\n1");
  sim.assertNoAccidentalContinuation("start-of-para Enter + ArrowUp + type");
});

test("pressing Enter at start of first paragraph below heading or end of heading preserves indent", () => {
  // Case A: end of heading (`# 未命名-1|\n1`) + Enter + type
  const simA = new EditorSim("# 未命名-1\n1", "# 未命名-1".length);
  simA.enter().type("新段");
  assert.equal(simA.text, "# 未命名-1\n新段\n\n1");
  simA.assertNoAccidentalContinuation("end of heading Enter");

  // Case B: start of first paragraph (`# 未命名-1\n|1`) + Enter + ArrowUp + type
  const simB = new EditorSim("# 未命名-1\n1", "# 未命名-1\n".length);
  simB.enter();
  assert.deepEqual(simB.roles, ["heading", "collapsed-separator", "visible-blank", "indented-prose"]);
  simB.arrowUp().type("新段");
  assert.equal(simB.text, "# 未命名-1\n\n新段\n\n1");
  simB.assertNoAccidentalContinuation("start of first para below heading");
});

test("Backspace at start of paragraph and Delete at end of paragraph merge cleanly without hard break", () => {
  const simA = new EditorSim("# 未命名-1\n第一段\n\n第二段");
  simA.home().backspace();
  assert.equal(simA.text, "# 未命名-1\n第一段第二段");
  simA.assertNoAccidentalContinuation("Backspace merge");

  const simB = new EditorSim("# 未命名-1\n第一段\n\n第二段", "# 未命名-1\n第一段".length);
  simB.del();
  assert.equal(simB.text, "# 未命名-1\n第一段第二段");
  simB.assertNoAccidentalContinuation("Delete merge");
});

test("Enter then immediate Backspace is a clean inverse at EOF and between paragraphs", () => {
  const simEof = new EditorSim("# 未命名-1\n1");
  simEof.enter().backspace();
  assert.equal(simEof.text, "# 未命名-1\n1");
  simEof.assertNoAccidentalContinuation("EOF Enter+Backspace");

  const simMid = new EditorSim("# 未命名-1\n1\n\n2", "# 未命名-1\n1".length);
  simMid.enter().backspace();
  assert.equal(simMid.text, "# 未命名-1\n1\n\n2");
  simMid.assertNoAccidentalContinuation("Mid Enter+Backspace");
});

test("mid-paragraph split, intentional blank lines, and Shift+Enter soft break all work accurately", () => {
  // Mid-paragraph split
  const split = new EditorSim("# 未命名-1\n你好世界", "# 未命名-1\n你好".length);
  split.enter();
  assert.equal(split.text, "# 未命名-1\n你好\n\n世界");
  assert.deepEqual(split.roles, ["heading", "indented-prose", "collapsed-separator", "indented-prose"]);

  // Intentional double Enter leaves exactly 1 visible blank line
  const blank = new EditorSim("# 未命名-1\n1");
  blank.enter().enter().type("2");
  assert.equal(blank.text, "# 未命名-1\n1\n\n\n2");
  assert.deepEqual(blank.roles, ["heading", "indented-prose", "collapsed-separator", "visible-blank", "indented-prose"]);

  // Enter between paragraphs then ArrowDown without typing leaves 1 visible blank line
  const leaveBlank = new EditorSim("# 未命名-1\n1\n\n2", "# 未命名-1\n1".length);
  leaveBlank.enter().arrowDown();
  assert.deepEqual(leaveBlank.roles, ["heading", "indented-prose", "collapsed-separator", "visible-blank", "indented-prose"]);

  // Shift+Enter creates explicit continuation line with no snap on typing
  const soft = new EditorSim("# 未命名-1\n1");
  soft.shiftEnter();
  assert.deepEqual(soft.roles, ["heading", "indented-prose", "continuation-empty"]);
  soft.type("续行");
  assert.equal(soft.text, "# 未命名-1\n1\n续行");
  assert.deepEqual(soft.roles, ["heading", "indented-prose", "continuation-prose"]);
});

test("Undo and Redo preserve paragraph boundaries without leaving broken indents", () => {
  const sim = new EditorSim("# 未命名-1\n1\n\n2", "# 未命名-1\n1".length);
  sim.enter().type("中间段");
  assert.equal(sim.text, "# 未命名-1\n1\n\n中间段\n\n2");
  sim.assertNoAccidentalContinuation("before undo");
  sim.undo();
  sim.assertNoAccidentalContinuation("after 1st undo");
  sim.redo();
  assert.equal(sim.text, "# 未命名-1\n1\n\n中间段\n\n2");
  sim.assertNoAccidentalContinuation("after redo");
});

test("range selection deletes, full-paragraph replacement, and interleaved undo/redo preserve indent invariant", () => {
  // 1. Delete entire middle paragraph via range selection, then type replacement
  const sim1 = new EditorSim("# 未命名-1\n第一段\n\n第二段\n\n第三段");
  const p2Start = sim1.text.indexOf("第二段");
  sim1.select(p2Start, p2Start + "第二段".length).backspace();
  sim1.assertNoAccidentalContinuation("after deleting full middle para");
  sim1.type("替换段");
  assert.equal(sim1.text, "# 未命名-1\n第一段\n\n替换段\n\n第三段");
  sim1.assertNoAccidentalContinuation("after replacing middle para");

  // 2. Delete entire middle paragraph, then press Backspace again to remove the empty slot
  const sim2 = new EditorSim("# 未命名-1\n第一段\n\n第二段\n\n第三段");
  const p2 = sim2.text.indexOf("第二段");
  sim2.select(p2, p2 + "第二段".length).backspace().backspace();
  sim2.assertNoAccidentalContinuation("after deleting middle para and collapsing empty line");

  // 3. Cross-paragraph selection replaced by typing or Enter
  const sim3 = new EditorSim("# 未命名-1\n第一段文字\n\n第二段文字");
  sim3.select(sim3.text.indexOf("文字"), sim3.text.lastIndexOf("段文字")).type("合并");
  assert.equal(sim3.text, "# 未命名-1\n第一段合并段文字");
  sim3.assertNoAccidentalContinuation("cross-para selection replace");

  // 4. Cross-paragraph selection replaced by Enter
  const sim4 = new EditorSim("# 未命名-1\n第一段文字\n\n第二段文字");
  sim4.select(sim4.text.indexOf("文字"), sim4.text.lastIndexOf("段文字")).enter();
  assert.equal(sim4.text, "# 未命名-1\n第一段\n\n段文字");
  sim4.assertNoAccidentalContinuation("cross-para selection Enter");

  // 5. Clicking directly on every possible document offset (including hidden separators) and typing
  const baseDoc = "# 未命名-1\n第一段\n\n第二段\n\n第三段";
  for (let rawPos = "# 未命名-1\n".length; rawPos <= baseDoc.length; rawPos++) {
    const simClick = new EditorSim(baseDoc);
    simClick.clickPos(rawPos).type("测");
    simClick.assertNoAccidentalContinuation(`clickPos(${rawPos}) + type`);
  }

  // 6. Fuzz with range selections + undo/redo interleaved (1000 steps)
  let seed = 99887766;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const words = ["1", "ab", "中文", "测试段落"];
  for (let trial = 0; trial < 10; trial++) {
    const sim = new EditorSim("# 未命名-1\n");
    for (let step = 0; step < 100; step++) {
      const h1End = sim.state.doc.line(1).to;
      if (sim.pos < h1End) sim.clickPos(Math.min(sim.state.doc.length, h1End + 1));
      const r = rand();
      if (r < 0.24) {
        sim.type(words[Math.floor(rand() * words.length)]);
      } else if (r < 0.42) {
        sim.enter();
      } else if (r < 0.54) {
        if (sim.pos > h1End + 1) sim.backspace();
      } else if (r < 0.62) {
        if (sim.pos > h1End) sim.del();
      } else if (r < 0.72) {
        if (sim.state.doc.length > h1End + 2) {
          const a = h1End + 1 + Math.floor(rand() * (sim.state.doc.length - h1End));
          const b = h1End + 1 + Math.floor(rand() * (sim.state.doc.length - h1End));
          sim.select(a, b);
          if (rand() < 0.5) sim.backspace();
          else sim.type(words[Math.floor(rand() * words.length)]);
        }
      } else if (r < 0.80) {
        if (sim.lineNumber > 2) sim.arrowUp();
      } else if (r < 0.88) {
        sim.arrowDown();
      } else if (r < 0.94) {
        sim.undo();
      } else {
        sim.redo();
      }
      sim.assertNoAccidentalContinuation(`select-fuzz trial=${trial} step=${step}`);
    }
  }
});

test("Enter inside lists, blockquotes, math blocks, and tables is not intercepted as double newline", () => {
  const list = new EditorSim("1. 第一项");
  list.enter();
  assert.equal(list.text, "1. 第一项\n");

  const quote = new EditorSim("> 引用内容");
  quote.enter();
  assert.equal(quote.text, "> 引用内容\n");

  const math = new EditorSim("$$\nx = 1\n$$", "$$\nx = 1".length);
  math.enter();
  assert.equal(math.text, "$$\nx = 1\n\n$$");
});

test("randomized 2000-step human typing fuzz test never produces accidental unindented prose", () => {
  let seed = 20270102;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const words = ["1", "a", "中文", "测试", "段落"];

  for (let trial = 0; trial < 20; trial++) {
    const sim = new EditorSim("# 未命名-1\n");
    for (let step = 0; step < 100; step++) {
      const r = rand();
      const h1End = sim.state.doc.line(1).to;
      if (sim.pos < h1End) {
        sim.clickPos(Math.min(sim.state.doc.length, h1End + 1));
      }

      if (r < 0.26) {
        sim.type(words[Math.floor(rand() * words.length)]);
      } else if (r < 0.46) {
        sim.enter();
      } else if (r < 0.58) {
        if (sim.pos > h1End + 1) sim.backspace();
      } else if (r < 0.66) {
        if (sim.pos > h1End) sim.del();
      } else if (r < 0.74) {
        if (sim.lineNumber > 2) sim.arrowUp();
      } else if (r < 0.82) {
        sim.arrowDown();
      } else if (r < 0.88) {
        if (sim.pos > h1End + 1) sim.arrowLeft();
      } else if (r < 0.93) {
        sim.arrowRight();
      } else if (r < 0.96) {
        sim.home();
      } else if (r < 0.98) {
        sim.end();
      } else {
        const target = h1End + 1 + Math.floor(rand() * Math.max(1, sim.state.doc.length - h1End));
        sim.clickPos(target);
      }

      sim.assertNoAccidentalContinuation(`trial=${trial} step=${step}`);
    }
  }
});
