import assert from "node:assert/strict";
import { test } from "node:test";
import { timedScroll } from "../scripts/editor_replay.mjs";
import { computeEditorLineScrollTop, isEditorScrollingToLine, smoothScrollEditorToLine } from "../src/utils/editorScroll.ts";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { markdownTables } from "codemirror-markdown-tables";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";

test("background Markdown parsing preserves existing table widgets and recognizes new tables", t => {
  const prev = globalThis.window;
  t.after(() => {
    if (prev === undefined) delete globalThis.window;
    else globalThis.window = prev;
  });
  globalThis.window = {matchMedia: () => ({matches:false})};
  const doc = ("|a|b|\n|---|---|\n|1|2|\n\n" + "text ".repeat(250) + "\n\n").repeat(200);
  const state = EditorState.create({doc, extensions:[markdown({base:markdownLanguage}), markdownTables()]});
  const tables = state => state.facet(EditorView.decorations).flatMap(d => {
    const a = [];
    if (d.between) d.between(0,state.doc.length,(_s,_t,v) => {
      if (v.spec?.widget?.tableDescription) a.push(v.spec.widget);
    });
    return a;
  });
  const before = tables(state);
  assert.ok(before.length > 0 && syntaxTree(state).length < doc.length);
  assert.ok(ensureSyntaxTree(state, doc.length, 5000));
  const after = state.update({}).state;
  const complete = tables(after);
  assert.equal(complete.length, 200);
  before.forEach((widget, index) => assert.equal(complete[index], widget));
  const edited = after.update({ changes: { from: 1, to: 2, insert: "标题" } }).state;
  assert.notEqual(tables(edited)[0], before[0]);
  assert.equal(tables(edited)[0].tableDescription.editorTableText.line(1).text, "|标题|b|");
});

test("time-based scrolling tolerates frame drops without reads between writes", async t => {
  const prev = globalThis.requestAnimationFrame;
  t.after(() => {
    if (prev === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prev;
  });
  const times = [0, 25, 100, 160, 205];
  globalThis.requestAnimationFrame = callback => callback(times.shift());
  const writes = [];
  const el = y => ({
    isConnected: true,
    get scrollTop() { assert.equal(writes.length, 0); return y; },
    set scrollTop(v) { writes.push(v); },
  });
  const result = await timedScroll([el(0), el(10)], {speed: 1000, distance: 100});
  assert.deepEqual(writes, [25,35,100,110,40,50,0,10]);
  assert.equal(result.over50, 2);
  assert.equal(result.frames, 4);
});

test("computeEditorLineScrollTop converts scaled CodeMirror geometry to logical scrollTop", () => {
  const scaleY = 1.25;
  const scrollerTop = 80;
  const paddingTop = 14;
  let scrollTop = 200;
  const lineLogicalTop = 1000;
  const view = {
    scaleY,
    get documentTop() {
      return scrollerTop + (paddingTop - scrollTop) * scaleY;
    },
    lineBlockAt() {
      return { top: lineLogicalTop * scaleY, bottom: (lineLogicalTop + 28) * scaleY, height: 28 * scaleY };
    },
    scrollDOM: {
      get scrollTop() { return scrollTop; },
      set scrollTop(v) { scrollTop = v; },
      scrollHeight: 4000,
      clientHeight: 800,
      getBoundingClientRect() {
        return { top: scrollerTop, height: 800 * scaleY };
      },
    },
  };

  // Exact logical position: paddingTop (14) + lineLogicalTop (1000) - yMargin (24) = 990
  assert.equal(computeEditorLineScrollTop(view, 0, 24), 990);

  // Fallback path when detached (rect height 0) still divides block.top by scaleY
  view.scrollDOM.getBoundingClientRect = () => ({ top: 0, height: 0 });
  assert.equal(computeEditorLineScrollTop(view, 0, 24), 976);
});

test("outline navigation scrolls natively, settles the caret and cancels on a newer jump or wheel", () => {
  const scaleY = 1.25;
  const doc = EditorState.create({ doc: "# H1\n\nBody\n\n## Last" }).doc;
  const tops = new Map([[doc.line(1).from, 100], [doc.line(5).from, 2800]]);
  const dispatches = [];
  const scrolls = [];
  const frames = new Map();
  const timers = new Map();
  const flushFrames = () => {
    while (frames.size) {
      const [id, callback] = frames.entries().next().value;
      frames.delete(id);
      callback();
    }
  };
  let token = 0;
  let focused = 0;
  const fakeWindow = {
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: cb => { frames.set(++token, cb); return token; },
    cancelAnimationFrame: id => frames.delete(id),
    setTimeout: cb => { timers.set(++token, cb); return token; },
    clearTimeout: id => timers.delete(id),
  };
  const owner = Object.assign(new EventTarget(), { defaultView: fakeWindow, documentElement: { dataset: {} } });
  const scroller = Object.assign(new EventTarget(), {
    isConnected: true, ownerDocument: owner,
    scrollTop: 3200, scrollHeight: 4000, clientHeight: 800,
    getBoundingClientRect: () => ({ top: 60, height: 800 * scaleY }),
    scrollTo(options) { scrolls.push(options); if (options.behavior === "instant") this.scrollTop = options.top; },
  });
  const view = {
    state: { doc },
    viewport: { from: 0, to: doc.length },
    scaleY,
    dom: Object.assign(new EventTarget(), { offsetWidth: 800, setAttribute() {}, removeAttribute() {} }),
    get documentTop() { return 60 + (14 - scroller.scrollTop) * scaleY; },
    lineBlockAt(pos) { return { top: (tops.get(pos) ?? 0) * scaleY }; },
    dispatch(tr) { dispatches.push(tr); },
    requestMeasure() {},
    focus() { focused++; },
    scrollDOM: scroller,
  };

  assert.equal(smoothScrollEditorToLine(view, 1), 1);
  assert.equal(scroller.scrollTop, 690);
  assert.equal(dispatches.length, 0);
  assert.equal(frames.size, 1);
  flushFrames();
  assert.deepEqual(scrolls.at(-1), { top: 90, behavior: "smooth" });
  assert.equal(isEditorScrollingToLine(view), true);
  scroller.dispatchEvent(new Event("scrollend")); // The preceding instant jump can also dispatch scrollend.
  assert.equal(dispatches.length, 0);
  scroller.scrollTop = 90;
  scroller.dispatchEvent(new Event("scrollend"));
  assert.equal(dispatches[0].userEvent, "select.navigation");
  assert.equal(focused, 1);
  assert.equal(timers.size, 1);
  assert.equal(isEditorScrollingToLine(view), false);

  assert.equal(smoothScrollEditorToLine(view, 5), 5);
  scroller.dispatchEvent(new Event("wheel"));
  assert.equal(frames.size, 0);
  assert.equal(scrolls.at(-1).behavior, "instant");
  assert.equal(dispatches.length, 1);

  smoothScrollEditorToLine(view, 1);
  smoothScrollEditorToLine(view, 5);
  flushFrames();
  assert.equal(scrolls.at(-1).behavior, "smooth");
  for (const cb of [...timers.values()]) cb();
  assert.equal(scrolls.at(-1).top, 2790);
  assert.equal(dispatches[1].selection.anchor, doc.line(5).from);
  assert.ok(dispatches[1].effects);
  assert.equal(isEditorScrollingToLine(view), false);
});
