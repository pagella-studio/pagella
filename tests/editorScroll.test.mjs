import assert from "node:assert/strict";
import { test } from "node:test";
import { timedScroll } from "../scripts/editor_replay.mjs";
import { computeEditorLineScrollTop, smoothScrollEditorToLine } from "../src/utils/editorScroll.ts";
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

test("smoothScrollEditorToLine recovers from bottom of scaled document and cancels on new jump or wheel", t => {
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  const prevPerf = globalThis.performance;
  t.after(() => {
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancel;
    globalThis.performance = prevPerf;
  });

  let now = 0;
  let nextId = 1;
  const callbacks = new Map();
  globalThis.performance = { now: () => now };
  globalThis.requestAnimationFrame = cb => {
    const id = nextId++;
    callbacks.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = id => callbacks.delete(id);

  const scaleY = 1.25;
  const doc = EditorState.create({ doc: "# H1\n\nBody\n\n## Last" }).doc;
  const logicalTops = new Map([
    [doc.line(1).from, 100],
    [doc.line(5).from, 2800],
  ]);
  const listeners = new Map();
  let scrollTop = 3200; // already at maxScroll (4000 - 800)
  const dispatched = [];
  let focused = 0;
  const view = {
    state: { doc },
    scaleY,
    dom: {
      addEventListener() {},
      removeEventListener() {},
    },
    get documentTop() {
      return 60 + (14 - scrollTop) * scaleY;
    },
    lineBlockAt(pos) {
      const top = (logicalTops.get(pos) ?? 0) * scaleY;
      return { top, bottom: top + 30, height: 30 };
    },
    dispatch(tr) { dispatched.push(tr); },
    focus() { focused++; },
    scrollDOM: {
      isConnected: true,
      get scrollTop() { return scrollTop; },
      set scrollTop(v) { scrollTop = v; },
      scrollHeight: 4000,
      clientHeight: 800,
      getBoundingClientRect() { return { top: 60, height: 800 * scaleY }; },
      addEventListener(type, fn) { listeners.set(type, fn); },
      removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
    },
  };

  // Jump from scrolled bottom back to heading on line 1
  assert.equal(smoothScrollEditorToLine(view, 1, 24), 1);
  assert.equal(focused, 1);
  assert.equal(dispatched[0].userEvent, "select.navigation");
  assert.equal(callbacks.size, 1);

  // Even if something snaps scrollTop back to bottom before frame 1, the animation drives to target (14 + 100 - 24 = 90)
  scrollTop = 3200;
  now = 16;
  const [firstId, firstCb] = [...callbacks.entries()][0];
  callbacks.delete(firstId);
  firstCb(now);
  assert.ok(scrollTop < 3200, `expected frame 1 to leave bottom, got ${scrollTop}`);

  // Finish animation
  now = 400;
  const [endId, endCb] = [...callbacks.entries()][0];
  callbacks.delete(endId);
  endCb(now);
  assert.equal(scrollTop, 90);
  assert.equal(callbacks.size, 0);

  // Jump to last heading (14 + 2800 - 24 = 2790, NOT clamped to 3200!) and cancel mid-flight via wheel
  now = 500;
  assert.equal(smoothScrollEditorToLine(view, 5, 24), 5);
  assert.equal(callbacks.size, 1);
  listeners.get("wheel")?.();
  assert.equal(callbacks.size, 0);

  // Re-jump to last heading and let it settle cleanly at 2790
  assert.equal(smoothScrollEditorToLine(view, 5, 24), 5);
  now = 900;
  const [lastId, lastCb] = [...callbacks.entries()][0];
  callbacks.delete(lastId);
  lastCb(now);
  assert.equal(scrollTop, 2790);
});