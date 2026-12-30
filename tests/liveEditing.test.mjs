import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { markdownMathExtension } from "../src/utils/markdownMath.ts";
import { displayRanges, editing, visibleTokens } from "../src/editor/markdown/liveSyntax.ts";

function documentState(doc) {
  return EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage, extensions: [markdownMathExtension] })] });
}
function tokens(state, focused = false) {
  return visibleTokens(state, 0, state.doc.length, focused, true);
}
function visibleText(state, focused = false) {
  const marks = tokens(state, focused).filter(t => t.kind === "hide");
  return marks.reverse().reduce((text, t) => text.slice(0, t.from) + text.slice(t.to), state.doc.toString());
}

test("live editing exposes only the touched span, preserving identical text and normalized offsets", () => {
  for (const eol of ["\r\n", "\n"]) {
    const state = documentState("# 标题" + eol + eol + "**重复** 与 **重复**，还有 [链接](url)");
    const doc = state.doc.toString();
    const anchor = doc.lastIndexOf("重复");
    const selected = state.update({ selection: { anchor, head: anchor + 1 } }).state;
    assert.equal(visibleText(state), "标题\n\n重复 与 重复，还有 链接");
    assert.equal(visibleText(selected, true), "标题\n\n重复 与 **重复**，还有 链接");
    assert.equal(selected.doc, state.doc);
    assert.equal(selected.doc.sliceString(anchor, anchor + 1), "重");
    const changed = selected.update({ changes: { from: anchor, to: anchor + 1, insert: "恢" } }).state;
    assert.equal(changed.doc.toString(), "# 标题\n\n**重复** 与 **恢复**，还有 [链接](url)");
    assert.equal(visibleText(state.update({selection: {anchor: 2}}).state, true).split("\n")[0], "# 标题");
  }
});

test("numbered headings use the full outline even when scrolled, without duplicating a manual number", () => {
  const state = documentState("# 第一章\n\n## 2.4 小节\n\n## 后续\n\n# 末章");
  const last = state.doc.line(5).from;
  assert.deepEqual(visibleTokens(state, last, state.doc.length, false, true)
    .filter(t => t.kind === "heading").map(t => t.number), ["2.5 ", "3 "]);
  assert.equal(visibleText(state), "第一章\n\n小节\n\n后续\n\n末章");
  const selected = state.update({ selection: {anchor: state.doc.line(3).to} }).state;
  assert.equal(visibleText(selected, true).split("\n")[2], "## 2.4 小节");
  assert.equal(tokens(selected, true).find(t => t.from === state.doc.line(3).from).number, undefined);
});

test("inline and display math respect code, incomplete delimiters and a partial selection", () => {
  const state = documentState("公式 $x_i$ 和 \x60$a$\x60\n\n$$\nx=2\n$$\n\n~~~\n$$\nx\n$$\n~~~\n\n$$\n未完成");
  assert.equal(tokens(state).filter(t => t.kind === "math").length, 1);
  const blocks = displayRanges(state);
  assert.equal(blocks.length, 1);
  const [{ from, to }] = blocks;
  assert.equal(state.doc.sliceString(from, to), "$$\nx=2\n$$");
  const selected = state.update({ selection: {anchor: from + 4, head: to + 1} }).state;
  assert.ok(editing(selected, true, from, to));
  const inside = state.update({ selection: {anchor: 4} }).state;
  assert.equal(tokens(inside, true).filter(t => t.kind === "math").length, 0);
});

test("code and table cells are owned by their respective editors", () => {
  const state = documentState("~~~md\n# Heading **raw**\n~~~\n\n| **cell** | b |\n| --- | --- |\n| 1 | 2 |\n\n![图](a.svg)");
  assert.deepEqual(tokens(state).map(t => t.kind), ["image"]);
  const focused = state.update({selection:{anchor: state.doc.length}}).state;
  assert.deepEqual(tokens(focused, true), []);
});
