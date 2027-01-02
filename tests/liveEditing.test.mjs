import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { markdownMathExtension } from "../src/utils/markdownMath.ts";
import { displayRanges, editing, visibleTokens } from "../src/editor/markdown/liveSyntax.ts";
import { isBlankContinuationLine, isParagraphSeparatorBlankLine, lastNonBlankLineNumber, shouldCollapseSeparatorBlankLine } from "../src/editor/word/paperMetrics.ts";
import { computeClearHighlightChanges, findHighlightSpans } from "../src/utils/markdownHighlight.ts";
import { formatOrderedMarker } from "../src/utils/orderedList.ts";
import { buildColWidthsChange, findTableColWidthsLine, formatColWidthsComment, normalizeColWidths, parseColWidthsComment } from "../src/editor/markdown/tableColWidths.ts";
import { captionTitleRange, captionTitleText } from "../src/editor/markdown/captionEdit.ts";

function documentState(doc) {
  return EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage, extensions: [markdownMathExtension] })] });
}
function tokens(state, focused = false) {
  return visibleTokens(state, 0, state.doc.length, focused, true);
}
function visibleText(state, focused = false) {
  const marks = tokens(state, focused).filter(t => t.kind === "hide").sort((a, b) => b.from - a.from);
  return marks.reduce((text, t) => text.slice(0, t.from) + text.slice(t.to), state.doc.toString());
}

test("group caption edits preserve hidden numbering, repeated prefixes, image destination and EOL", () => {
  for (const eol of ["\r\n", "\n"]) {
    const original = "Fig 3-1(a) Fig 3-1 test";
    const title = "Fig 3-1 test";
    const display = "(a) Fig 3-1 test";
    const range = captionTitleRange(original, display, title);
    assert.equal(display.slice(range.displayFrom, range.displayTo), title);
    const state = documentState(`previous${eol}![${original}](image.png){width=40%}`);
    const start = state.doc.line(2).from + 2;
    const next = state.update({changes: {from: start + range.sourceFrom, to: start + range.sourceTo, insert: captionTitleText("new  title [a]\nsecond")}}).state;
    assert.equal(next.doc.line(2).text, "![Fig 3-1(a) new  title [a\\] second](image.png){width=40%}");
  }
  assert.equal(captionTitleRange("unrelated", "(a) title", "title"), null);
  assert.equal(captionTitleText("already \\]"), "already \\]");
});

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

test("inline and display math respect code, incomplete delimiters and range selection", () => {
  const state = documentState("公式 $x_i$ 和 \x60$a$\x60\n\n$$\nx=2\n$$\n\n~~~\n$$\nx\n$$\n~~~\n\n$$\n未完成");
  assert.equal(tokens(state).filter(t => t.kind === "math").length, 1);
  const blocks = displayRanges(state);
  assert.equal(blocks.length, 1);
  const [{ from, to }] = blocks;
  assert.equal(state.doc.sliceString(from, to), "$$\nx=2\n$$");
  // Selecting strictly inside an already-open display math block keeps it in edit mode
  const innerSelection = state.update({ selection: { anchor: from + 3, head: to - 3 } }).state;
  assert.ok(editing(innerSelection, true, from, to));
  // Drag-selecting across prose/math boundaries keeps rendered widgets instead of exploding into raw Markdown
  const crossSelection = state.update({ selection: { anchor: 0, head: to + 1 } }).state;
  assert.equal(editing(crossSelection, true, from, to), false);
  assert.equal(tokens(crossSelection, true).filter(t => t.kind === "math").length, 1);
  const inside = state.update({ selection: { anchor: 4 } }).state;
  assert.equal(tokens(inside, true).filter(t => t.kind === "math").length, 0);
});

test("code and table cells are owned by their respective editors", () => {
  const state = documentState("~~~md\n# Heading **raw**\n~~~\n\n| **cell** | b |\n| --- | --- |\n| 1 | 2 |\n\n![图](a.svg){width=95%}");
  assert.deepEqual(tokens(state).map(t => t.kind), ["image"]);
  const focused = state.update({selection:{anchor: state.doc.length}}).state;
  assert.deepEqual(tokens(focused, true), []);
  // Selecting `{width=95%}` right up to the closing `}` stays in edit mode
  const imgLine = state.doc.line(9);
  const attrStart = imgLine.from + imgLine.text.indexOf("{width=95%}");
  const attrSelected = state.update({ selection: { anchor: attrStart, head: imgLine.to } }).state;
  assert.ok(editing(attrSelected, true, imgLine.from, imgLine.to));
  assert.deepEqual(tokens(attrSelected, true), []);
  // Selecting the whole image atomically stays in preview mode
  const wholeSelected = state.update({ selection: { anchor: imgLine.from, head: imgLine.to } }).state;
  assert.equal(editing(wholeSelected, true, imgLine.from, imgLine.to), false);
});

test("blank line separator collapses only first blank between paragraphs and preserves extra/trailing blanks", () => {
  for (const eol of ["\r\n", "\n"]) {
    const doc = documentState(`A${eol}${eol}B${eol}${eol}${eol}C${eol}${eol}`).doc;
    const last = lastNonBlankLineNumber(doc);
    assert.equal(last, 6);
    assert.equal(isParagraphSeparatorBlankLine(doc, 1, last), false); // "A"
    assert.equal(isParagraphSeparatorBlankLine(doc, 2, last), true);  // 1st blank between A & B
    assert.equal(isParagraphSeparatorBlankLine(doc, 3, last), false); // "B"
    assert.equal(isParagraphSeparatorBlankLine(doc, 4, last), true);  // 1st blank between B & C
    assert.equal(isParagraphSeparatorBlankLine(doc, 5, last), false); // 2nd consecutive blank -> keep height
    assert.equal(isParagraphSeparatorBlankLine(doc, 6, last), false); // "C"
    assert.equal(isParagraphSeparatorBlankLine(doc, 7, last), false); // trailing blank -> keep height
    assert.equal(isParagraphSeparatorBlankLine(doc, 8, last), false); // 2nd trailing blank -> keep height
  }
});

test("table colwidths comment parses, normalizes, inserts and updates cleanly", () => {
  assert.deepEqual(parseColWidthsComment("<!-- colwidths: 20%, 50%, 30% -->"), [20, 50, 30]);
  assert.deepEqual(parseColWidthsComment("  <!-- COLWIDTHS: 1, 2, 1 -->  "), [25, 50, 25]);
  assert.equal(parseColWidthsComment("<!-- normal comment -->"), null);
  assert.equal(formatColWidthsComment([1, 2, 1]), "<!-- colwidths: 25%, 50%, 25% -->");
  assert.equal(normalizeColWidths([20, 50, 30]).reduce((a, b) => a + b, 0), 100);

  const initial = documentState("正文\n\n| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |");
  const tableStart = initial.doc.line(3).from;
  assert.equal(findTableColWidthsLine(initial.doc, 3), null);
  const inserted = initial.update({ changes: buildColWidthsChange(initial.doc, tableStart, [20, 50, 30]) }).state;
  assert.equal(inserted.doc.line(3).text, "<!-- colwidths: 20%, 50%, 30% -->");
  assert.deepEqual(findTableColWidthsLine(inserted.doc, 4), { lineNumber: 3, widths: [20, 50, 30] });

  const updated = inserted.update({ changes: buildColWidthsChange(inserted.doc, inserted.doc.line(4).from, [30, 40, 30]) }).state;
  assert.equal(updated.doc.line(3).text, "<!-- colwidths: 30%, 40%, 30% -->");
  assert.equal(updated.doc.lines, inserted.doc.lines);
});

test("small documents window dense formulas, tables and images without changing their source", async () => {
  const { needsWindowing } = await import("../src/editor/markdown/liveSyntax.ts");
  const doc = documentState("short note").doc;
  assert.equal(needsWindowing(doc), false);
  for (const text of ["$x$ ".repeat(80), "|a|b|c|\n".repeat(80), "![x](x.jpg)\n".repeat(22), "a".repeat(26000)]) {
    const next = doc.replace(0, doc.length, documentState(text).doc);
    assert.equal(needsWindowing(next), true);
    assert.equal(next.toString(), text);
    assert.equal(needsWindowing(doc), false);
  }
});

test("blank continuation lines match typed continuation indent without snapping", () => {
  const plain = (text) => !!text.trim() && !/^\s*#{1,6}\s/.test(text);
  for (const eol of ["\r\n", "\n"]) {
    // Heading followed by empty line -> new paragraph (keep first-line indent)
    const afterHeading = documentState(`# 标题${eol}`).doc;
    assert.equal(isBlankContinuationLine(afterHeading, 2, plain), false);
    // Plain paragraph followed by single Enter -> continuation line (no indent jump on typing)
    const afterProse = documentState(`# 标题${eol}第一行${eol}`).doc;
    assert.equal(isBlankContinuationLine(afterProse, 3, plain), true);
    // Plain paragraph followed by blank line + Enter -> new paragraph (keep first-line indent)
    const afterBlank = documentState(`# 标题${eol}第一行${eol}${eol}`).doc;
    assert.equal(isBlankContinuationLine(afterBlank, 4, plain), false);
  }
});

test("pressing Enter at paragraph end keeps the existing separator collapsed so caret drops one line", () => {
  for (const eol of ["\r\n", "\n"]) {
    const doc = documentState(`Paragraph A${eol}${eol}${eol}Paragraph B`).doc;
    const last = lastNonBlankLineNumber(doc);
    assert.equal(last, 4);
    // Caret sits on line 2 (freshly inserted blank line right after Paragraph A)
    assert.equal(shouldCollapseSeparatorBlankLine(doc, 3, last, 2), true);
    // Word-style Enter (`A\n\n|\n\nB`): both surrounding separators stay collapsed
    const split = documentState(`Paragraph A${eol}${eol}${eol}${eol}Paragraph B`).doc;
    assert.equal(shouldCollapseSeparatorBlankLine(split, 2, 5, 3), true);
    assert.equal(shouldCollapseSeparatorBlankLine(split, 4, 5, 3), true);
    // Word-style Enter at EOF (`# 标题\nA\n\n|`): separator between A and caret stays collapsed
    const eof = documentState(`# 标题${eol}A${eol}${eol}`).doc;
    assert.equal(shouldCollapseSeparatorBlankLine(eof, 3, 2, 4), true);
    // Once user starts typing on line 2, the separator stays collapsed
    const typed = documentState(`Paragraph A${eol}X${eol}${eol}Paragraph B`).doc;
    assert.equal(shouldCollapseSeparatorBlankLine(typed, 3, 4, null), true);
    // Trailing blank lines stay expanded
    const trailing = documentState(`Paragraph A${eol}${eol}`).doc;
    assert.equal(shouldCollapseSeparatorBlankLine(trailing, 2, 1, 2), false);
  }
});

test("italic emphasis and ordered list numbering tokens render accurately", () => {
  const state = documentState("普通 *斜体* 与 _italic_ 以及 ***粗斜体***。\n\n1. 第一项\n1. 第二项\n1. 第三项\n\n分隔段\n\n3. 起始三\n4. 第四项");
  const all = tokens(state);
  assert.equal(all.filter((t) => t.kind === "emphasis").length, 3);
  assert.ok(all.some((t) => t.kind === "strong"));
  assert.deepEqual(
    all.filter((t) => t.kind === "ordered").map((t) => t.value),
    [1, 2, 3, 3, 4],
  );
  assert.equal(visibleText(state).split("\n")[0], "普通 斜体 与 italic 以及 粗斜体。");
  assert.equal(formatOrderedMarker(1, "decimal"), "1.");
  assert.equal(formatOrderedMarker(1, "circled"), "①");
  assert.equal(formatOrderedMarker(2, "paren"), "(2)");
  assert.equal(formatOrderedMarker(3, "full_paren"), "（3）");
  assert.equal(formatOrderedMarker(4, "bracket"), "[4]");
  assert.equal(formatOrderedMarker(1, "lower_alpha"), "a.");
  assert.equal(formatOrderedMarker(27, "lower_alpha"), "aa.");
});

test("highlight color mask spans support ==text== and <mark> while skipping code and math", () => {
  const line = '普通 ==黄色== 和 <mark style="background-color: #bbf7d0">绿色</mark> 与 <mark>默认</mark>，忽略 `==代码==` 和 $==x==$。';
  const spans = findHighlightSpans(line, 10);
  assert.equal(spans.length, 3);
  assert.equal(spans[0].color, "#FEF08A");
  assert.equal(line.slice(spans[0].openEnd - 10, spans[0].closeStart - 10), "黄色");
  assert.equal(spans[1].color, "#BBF7D0");
  assert.equal(line.slice(spans[1].openEnd - 10, spans[1].closeStart - 10), "绿色");
  assert.equal(spans[2].color, "#FEF08A");
  assert.equal(line.slice(spans[2].openEnd - 10, spans[2].closeStart - 10), "默认");
});

test("clear highlight removes enclosing, multi-line, caret-inside, and partial overlapping spans", () => {
  const apply = (text, from, to) => {
    const state = documentState(text);
    return state.update({ changes: computeClearHighlightChanges(state.doc, from, to) }).state.doc.toString();
  };
  // 1. Multi-line selection enclosing a highlighted phrase (exact screenshot case)
  const multi = '第一行内容\n其中 <mark style="background-color: #FEF08A">64%</mark>。\n安全<mark style="background-color: #BBF7D0">风险突出</mark>，前提。';
  assert.equal(
    apply(multi, multi.indexOf("其中"), multi.indexOf("前提。")),
    "第一行内容\n其中 64%。\n安全风险突出，前提。",
  );
  // 2. Single-line selection strictly inside a span -> split around middle
  const inner = '安全<mark style="background-color: #FEF08A">风险突出</mark>';
  assert.equal(
    apply(inner, inner.indexOf("险"), inner.indexOf("突")),
    '安全<mark style="background-color: #FEF08A">风</mark>险<mark style="background-color: #FEF08A">突出</mark>',
  );
  // 3. Left & right overlaps trim instead of leaving broken tags
  assert.equal(
    apply(inner, 0, inner.indexOf("突")),
    '安全风险<mark style="background-color: #FEF08A">突出</mark>',
  );
  assert.equal(
    apply(inner, inner.indexOf("突"), inner.length),
    '安全<mark style="background-color: #FEF08A">风险</mark>突出',
  );
  // 4. Empty caret inside `==黄色==` clears the whole span
  const eq = "普通 ==黄色== 文本";
  assert.equal(apply(eq, eq.indexOf("色"), eq.indexOf("色")), "普通 黄色 文本");
});
