import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState } from "@codemirror/state";
import { fontPixels, frontmatterLines, imageWidth, imageWidthCss, paperFields, paperMetrics, resolveSpacingPx,
  substituteFields, textHeight } from "../src/editor/word/paperMetrics.ts";
import { paginate, pagePlanKey, tableContentHeight } from "../src/editor/markdown/pageFlow.ts";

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

test("CSS image widths scale with the zoom variable and keep point units", () => {
  assert.equal(imageWidthCss("40%", 500), "calc(200px * var(--pg-zoom, 1))");
  assert.equal(imageWidthCss("72pt"), "calc(90px * var(--pg-zoom, 1))");
  assert.equal(imageWidthCss("2in"), "calc(180px * var(--pg-zoom, 1))");
  assert.equal(imageWidthCss("", 500), "");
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

test("table pagination does not count its own reserved page space again", () => {
  const natural = [28, 32, 36, 40, 35, 28];
  const pageGaps = [0, 0, 155, 0, 140, 0];
  const rows = gaps => natural.map((height, i) => ({ from: 12, tableRow: i,
    height: tableContentHeight(height + gaps[i], gaps[i]), repeatHeader: i > 1 ? natural[0] : undefined }));
  assert.deepEqual(paginate(rows(pageGaps), 100), paginate(rows(natural.map(() => 0)), 100));
});

test("subpixel noise does not replace page furniture, but a real break or zoom does", () => {
  const plan = paginate([{from: 0, height: 60}, {from: 10, height: 45}], 100);
  const noise = { breaks: plan.breaks.map(b => ({...b, remaining: b.remaining + 0.02})), remaining: plan.remaining - 0.02 };
  assert.equal(pagePlanKey(plan, 1), pagePlanKey(noise, 1));
  assert.notEqual(pagePlanKey(plan, 1), pagePlanKey(plan, 1.1));
  assert.notEqual(pagePlanKey(plan, 1), pagePlanKey({...plan, breaks: plan.breaks.map(b => ({...b, at: b.at + 1}))}, 1));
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

test("wheel zoom preserves small trackpad deltas and normalizes wheel modes", async () => {
  const { wheelZoomDelta, paperViewportGeometry, logicalRect } =
    await import("../src/editor/markdown/editorZoom.ts");
  assert.equal(wheelZoomDelta(-8, 0, 800), 0.05);
  assert.equal(wheelZoomDelta(3, 1, 800), -0.3);
  assert.equal(wheelZoomDelta(-1, 2, 800), 2);
  assert.equal(wheelZoomDelta(Infinity, 0, 800), 0);
  for (const zoom of [0.5, 0.79, 1, 1.5, 1.71]) {
    const geometry = paperViewportGeometry(zoom);
    assert.ok(Math.abs(parseFloat(geometry.width) * zoom - 100) < 1e-8);
    const view = { dom: { style: { getPropertyValue: () => String(zoom) } } };
    const rect = logicalRect(view, {top: 20 * zoom, bottom: 60 * zoom,
      left: 10 * zoom, right: 110 * zoom, width: 100 * zoom, height: 40 * zoom});
    assert.ok(Math.abs(rect.width - 100) < 1e-8);
    assert.ok(Math.abs(rect.height - 40) < 1e-8);
  }
});

test("visual zoom does not dispatch editor state or repeat an unchanged scale", async () => {
  const { applyEditorZoom } = await import("../src/editor/markdown/editorZoom.ts");
  const vars = new Map();
  const style = {
    getPropertyValue: key => vars.get(key) ?? "",
    setProperty: (key, value) => vars.set(key, value),
    removeProperty: key => vars.delete(key),
  };
  let measurements = 0;
  const view = {
    dom: { style },
    requestMeasure: () => measurements++,
    dispatch: () => assert.fail("zoom must not dispatch a layout transaction"),
  };
  for (const zoom of [1, 1.71, 0.79, 1.71, 1]) {
    applyEditorZoom(view, zoom);
    assert.equal(style.transform, `scale(${zoom})`);
    assert.equal(style.transformOrigin, "top left");
  }
  applyEditorZoom(view, 1);
  assert.equal(measurements, 5);
});
test("continuous wheel zoom keeps viewport geometry stable and settles once", async () => {
  const { applyEditorZoom, finishEditorZoom, displayZoom } =
    await import("../src/editor/markdown/editorZoom.ts");
  const vars = new Map();
  const attrs = new Set();
  const style = {
    getPropertyValue: key => vars.get(key) ?? "",
    setProperty: (key, value) => vars.set(key, value),
    removeProperty: key => vars.delete(key),
  };
  let measurements = 0, settled = 0;
  const view = {
    dom: { style, setAttribute: key => attrs.add(key), removeAttribute: key => attrs.delete(key),
      dispatchEvent: e => { assert.equal(e.type, "pagella-zoom-settled"); settled++; } },
    scrollDOM: { scrollTop: 2300, scrollLeft: 120 },
    requestMeasure: () => measurements++,
  };
  applyEditorZoom(view, 1);
  measurements = 0;
  for (const zoom of [1.7, 0.8, 1.3, 0.9, 1.5]) {
    applyEditorZoom(view, zoom, true, 0.75);
    assert.equal(displayZoom(view), zoom);
    assert.equal(style.width, 100 / 0.75 + "%");
    assert.equal(style.height, style.width);
    assert.equal(style.transform, `translateX(-50%) scale(${zoom})`);
    assert.equal(vars.get("--pg-display-zoom"), "1");
    assert.ok(attrs.has("data-pg-zooming"));
    assert.equal(measurements, 0);
  }
  // A larger temporary viewport may clamp a scroll position at the document edge.
  view.scrollDOM.scrollTop = 2100;
  view.scrollDOM.scrollLeft = 0;
  finishEditorZoom(view);
  finishEditorZoom(view);
  assert.equal(view.scrollDOM.scrollTop, 2300);
  assert.equal(view.scrollDOM.scrollLeft, 120);
  assert.equal(style.width, 100 / 1.5 + "%");
  assert.equal(style.transform, "scale(1.5)");
  assert.equal(vars.get("--pg-display-zoom"), "1.5");
  assert.ok(!attrs.has("data-pg-zooming"));
  assert.equal(measurements, 1);
  assert.equal(settled, 1);
});

test("incremental pagination matches full layout through edits, heading chains and tables", async () => {
  const { createPaginator } = await import("../src/editor/markdown/pageFlow.ts");
  const incremental = createPaginator();
  let seed = 453;
  const pick = n => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n;
  const makeRow = from => ({from, height: pick(9) ? 10 + pick(60) : 0,
    continued: pick(4) === 0, keepNext: pick(9) === 0, breakBefore: pick(70) === 0,
    ...(from % 11 === 0 ? {tableRow: from, repeatHeader: 13} : {})});
  const rows = Array.from({length: 900}, (_, i) => makeRow(i));
  for (let step = 0; step < 300; ++step) {
    const i = pick(rows.length);
    if (step % 13 === 0) rows.splice(i, 1);
    else if (step % 7 === 0) rows.splice(i, 0, makeRow(i));
    else rows[i] = makeRow(i);
    const capacity = step < 150 ? 540 : 610;
    assert.deepEqual(incremental(rows, capacity), paginate(rows, capacity));
  }
});

test("Ctrl-wheel coalesces burst deltas, leaves ordinary scroll alone and cancels on disposal", async () => {
  const { bindWheelZoom } = await import("../src/editor/markdown/editorZoom.ts");
  const host = new EventTarget();
  const frames = new Map();
  const steps = [];
  let id = 0;
  const oldRequest = globalThis.requestAnimationFrame, oldCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = fn => { frames.set(++id, fn); return id; };
  globalThis.cancelAnimationFrame = key => frames.delete(key);
  const wheel = (ctrlKey, deltaY) => host.dispatchEvent(Object.assign(
    new Event("wheel", {cancelable: true}), {ctrlKey, deltaY, deltaMode: 0}));
  try {
    const dispose = bindWheelZoom(host, step => steps.push(step));
    assert.equal(wheel(false, -120), true);
    assert.equal(frames.size, 0);
    for (let i = 0; i < 40; i++) assert.equal(wheel(true, -8), false);
    assert.equal(frames.size, 1);
    frames.get(id)();
    frames.clear();
    assert.ok(Math.abs(steps[0] - 2) < 1e-8);
    wheel(true, 120);
    dispose();
    assert.equal(frames.size, 0);
    assert.equal(wheel(true, 120), true);
  } finally {
    if (oldRequest) globalThis.requestAnimationFrame = oldRequest;
    else delete globalThis.requestAnimationFrame;
    if (oldCancel) globalThis.cancelAnimationFrame = oldCancel;
    else delete globalThis.cancelAnimationFrame;
  }
});
