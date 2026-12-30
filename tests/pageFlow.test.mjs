import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState } from "@codemirror/state";
import { fontPixels, frontmatterLines, imageWidth, paperFields, paperMetrics, resolveSpacingPx,
  substituteFields, textHeight } from "../src/editor/word/paperMetrics.ts";
import { paginate } from "../src/editor/markdown/pageFlow.ts";

test("empty, exact-fit and forced first headings do not leave a blank page", () => {
  assert.deepEqual(paginate([], 100), { breaks: [], remaining: 100 });
  const rows = [
    { from: 0, height: 30.25, breakBefore: true },
    { from: 6, height: 69.75 },
    { from: 21, height: 10 },
    { from: 27, height: 30, breakBefore: true },
  ];
  const flow = paginate(rows, 100);
  assert.deepEqual(flow.breaks.map(b => [b.at, b.remaining]), [[21, 0], [27, 90]]);
  assert.equal(flow.remaining, 70);
  assert.deepEqual(paginate(rows, 120).breaks.map(b => b.at), [27]);
});

test("wrapped lines span pages without changing Markdown, CRLF offsets or duplicate prefixes", () => {
  for (const eol of ["\n", "\r\n"]) {
    const s = EditorState.create({ doc: "# 标题" + eol + "重复😀重复😀重复" });
    const from = s.doc.line(2).from;
    const rows = [0, 4, 8].map(offset => ({ from: from + offset, height: 30, continued: offset !== 0 }));
    const flow = paginate([{ from: 0, height: 25 }, ...rows], 55);
    assert.deepEqual(flow.breaks.map(b => [b.at, b.inline]), [[9, true], [13, true]]);
    const start = flow.breaks[0].at;
    const end = flow.breaks[1].at;
    assert.equal(s.doc.sliceString(start, end), "重复😀");
    assert.equal(s.update({ changes: { from: start, to: end, insert: "新" } }).state.doc.toString(), "# 标题\n重复😀新重复");
    assert.equal(s.doc.toString(), "# 标题\n重复😀重复😀重复");
  }
});

test("table continuation identifies actual rows inside one document range", () => {
  const table = Array.from({length: 90}, (_, i) => ({ from: 12, height: 20, tableRow: i }));
  const flow = paginate([{ from: 0, height: 40 }, ...table], 400);
  assert.deepEqual(flow.breaks.map(b => [b.at, b.tableRow]), [[12,18], [12,38], [12,58], [12,78]]);
  assert.equal(flow.remaining, 160);
});

test("oversized blocks and long documents preserve the last row", () => {
  const rows = Array.from({ length: 2500 }, (_, i) => ({ from: i + 1, height: 20 }));
  const flow = paginate([{ from: 0, height: 130 }, ...rows], 100);
  assert.equal(flow.breaks.length, 500);
  assert.equal(flow.breaks.at(-1).at, 2496);
  assert.ok(flow.breaks.every(b => b.remaining >= 0));
  assert.equal(flow.remaining, 0);
});

test("headings, blank separators and short paragraphs travel together", () => {
  const paragraph = Array.from({length: 3}, (_, i) => ({ from: 10 + i, height: 20, continued: i > 0 }));
  const rows = [{ from: 0, height: 35 }, { from: 4, height: 15, keepNext: true },
    { from: 8, height: 1/64 }, ...paragraph];
  assert.deepEqual(paginate(rows, 100).breaks.map(b => b.at), [4]);
  assert.deepEqual(paginate([{ from: 0, height: 50 }, ...paragraph], 100).breaks.map(b => b.at), [10]);
  const four = [...paragraph, { from: 13, height: 20, continued: true }];
  const flow = paginate([{ from: 0, height: 30 }, ...four], 100);
  assert.deepEqual(flow.breaks.map(b => [b.at, b.inline, b.remaining]), [[12, true, 30]]);
  assert.equal(flow.remaining, 60);
});

test("continuation pages deduct repeated header height without adding source rows", () => {
  const rows = [{ from: 0, height: 40 }, ...Array.from({length: 89}, (_, i) =>
    ({ from: 0, tableRow: i + 2, height: 20, repeatHeader: 20 }))];
  assert.deepEqual(paginate(rows, 560).breaks.map(b => b.tableRow), [28, 55, 82]);
});

test("paper dimensions, physical image units and paragraph spacing use one point scale", () => {
  const page = { size: "A4", orientation: "portrait", margin_top_cm: 2.54, margin_bottom_cm: 2.54,
    margin_left_cm: 3.17, margin_right_cm: 3.17 };
  const portrait = paperMetrics(page);
  assert.equal(portrait.padTop, 90);
  assert.equal(portrait.pageHeightPx, 16838 / 16);
  assert.equal(paperMetrics({...page, orientation: "landscape"}).pageWidthPx, portrait.pageHeightPx);
  assert.equal(fontPixels(12.1), 15);
  assert.equal(resolveSpacingPx(4, "pt", 2, 12), 5);
  assert.equal(resolveSpacingPx(4, "lines", 2, 12), 19.5);
  for (const width of ["1in", "72pt", "96px", "2.54cm"]) assert.equal(imageWidth(width, 2), "180px");
  assert.equal(imageWidth("80%", 2), "80%");
  const height = textHeight(12, 1.25);
  const area = portrait.pageHeightPx - portrait.padTop - portrait.padBottom;
  const rows = Array.from({length: 99}, (_, i) => ({ from: i + 1, height }));
  assert.deepEqual(paginate(rows, area).breaks.map(b => b.at), [37, 73]);
});

test("header fields use frontmatter, heading or file stem without changing source offsets", () => {
  for (const eol of ["\n", "\r\n"]) {
    const doc = EditorState.create({ doc: ["---", "author: '作者'", 'title: "文档 #1"', "date: 2026-01-01",
      "---", "# 2. 标题", "", "正文"].join(eol) }).doc;
    assert.equal(frontmatterLines(doc), 5);
    assert.equal(substituteFields("{filename} {title} {author} {date}", "文件", paperFields(doc)),
      "文件 文档 #1 作者 2026-01-01");
    assert.equal(doc.line(8).text, "正文");
  }
  const title = text => substituteFields("{title}", "文件", paperFields(EditorState.create({doc:text}).doc));
  assert.equal(title("<!--\n# 忽略\n-->\n# 2. 正文"), "正文");
  assert.equal(title("# 标题1"), "文件");
  assert.equal(title("---\n无结束分隔符"), "文件");
});
