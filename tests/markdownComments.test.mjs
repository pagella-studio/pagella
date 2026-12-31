import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";
import { EditorState } from "@codemirror/state";
import { isLayoutComment, parseHtmlComments, stripHtmlCommentsPreserveLayout } from "../src/utils/markdownComments.ts";
import {
  COMMENT_FOCUS_EVENT,
  EMPTY_MARKDOWN_COMMENT,
  commentContentChange,
  commentDeletionRange,
  deleteMarkdownComment,
  insertMarkdownComment,
  sanitizeCommentContent,
  updateMarkdownComment,
} from "../src/editor/markdown/commentEditing.ts";
import {
  COMMENT_CARD_MAX_WIDTH,
  COMMENT_CARD_MIN_WIDTH,
  layoutCommentCards,
} from "../src/editor/markdown/commentLayout.ts";
import { getLocaleMode, setLocaleMode, tFor } from "../src/i18n/index.ts";

// The command modules import browser-side helpers without file extensions and
// read the recognition JSON without an import attribute. Resolve those paths
// and stub the recognition data so the real command/menu code runs in node:test.
register("data:text/javascript," + encodeURIComponent(`
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    if (specifier.startsWith(".") || specifier.startsWith("/")) {
      for (const suffix of [".ts", ".tsx", "/index.ts"]) {
        try { return await nextResolve(specifier + suffix, context); } catch {}
      }
    }
    throw error;
  }
}
export async function load(url, context, nextLoad) {
  if (url.endsWith("/engine/recognition.json")) {
    return { format: "module", source: "export default {}", shortCircuit: true };
  }
  return nextLoad(url, context);
}
`));
const { registerMarkdownEditorCommands } = await import("../src/editor/markdown/markdownEditorCommands.ts");
const { markdownContextMenu } = await import("../src/editor/markdown/editorBindings.ts");

test("parses standalone comments with exact offsets, line numbers and trimmed content", () => {
  const markdown = "前言\n\n<!-- 1111 -->\n后文";
  const comments = parseHtmlComments(markdown);
  assert.equal(comments.length, 1);
  const [comment] = comments;
  assert.equal(comment.from, markdown.indexOf("<!--"));
  assert.equal(comment.to, comment.from + "<!-- 1111 -->".length);
  assert.equal(comment.contentFrom, comment.from + 4);
  assert.equal(comment.contentTo, comment.to - 3);
  assert.equal(comment.content, "1111");
  assert.equal(comment.lineFrom, 3);
  assert.equal(comment.lineTo, 3);
  assert.equal(comment.standalone, true);
});

test("parses multiline standalone comments and keeps internal line breaks", () => {
  const markdown = "a\n  <!--\n  line1\n  line2\n  -->  \nb";
  const [comment] = parseHtmlComments(markdown);
  assert.equal(comment.content, "line1\n  line2");
  assert.equal(comment.lineFrom, 2);
  assert.equal(comment.lineTo, 5);
  assert.equal(comment.standalone, true);
  assert.equal(markdown.slice(comment.from, comment.contentFrom), "<!--");
  assert.equal(markdown.slice(comment.contentTo, comment.to), "-->");
});

test("parses multiple inline comments on one line and mixed boundary lines", () => {
  const markdown = "前 <!-- one --> 中 <!-- two --> 后\n<!-- a --> tail\nhead <!-- b -->";
  const comments = parseHtmlComments(markdown);
  assert.deepEqual(comments.map(comment => comment.content), ["one", "two", "a", "b"]);
  assert.deepEqual(comments.map(comment => comment.standalone), [false, false, false, false]);
  assert.deepEqual(comments.map(comment => [comment.lineFrom, comment.lineTo]), [[1, 1], [1, 1], [2, 2], [3, 3]]);
  for (const comment of comments) {
    assert.equal(markdown.slice(comment.from, comment.from + 4), "<!--");
    assert.equal(markdown.slice(comment.to - 3, comment.to), "-->");
  }
});

test("skips comments in fenced code, inline code and math", () => {
  const markdown = [
    "```",
    "<!-- fenced -->",
    "```",
    "~~~~",
    "<!-- tilde fence -->",
    "~~~~",
    "`<!-- inline code -->` and ``<!-- double backtick -->``",
    "$<!-- inline math -->$",
    "$$",
    "<!-- display math -->",
    "$$",
    "<!-- kept -->",
  ].join("\n");
  assert.deepEqual(parseHtmlComments(markdown).map(comment => comment.content), ["kept"]);
});

test("ignores unclosed comments and reports CRLF source lines", () => {
  assert.deepEqual(parseHtmlComments("a <!-- never closes\nb"), []);
  const markdown = "A\r\n<!-- c -->\r\nB";
  const [comment] = parseHtmlComments(markdown);
  assert.equal(comment.lineFrom, 2);
  assert.equal(comment.lineTo, 2);
  assert.equal(comment.standalone, true);
  assert.equal(comment.content, "c");
});

test("layout directives are identified separately from user comments", () => {
  const markdown = [
    "<!-- colwidths: 20%, 50%, 30% -->",
    "<!-- COLWIDTHS: 1, 2 -->",
    "<!-- note: colwidths -->",
    "<!-- 1111 -->",
  ].join("\n");
  assert.deepEqual(parseHtmlComments(markdown).map(isLayoutComment), [true, true, false, false]);
});

test("comment stripping still preserves layout and ignores code", () => {
  const markdown = "A\n<!-- x\ny -->\nB\n`<!-- code -->`\n```\n<!-- fence -->\n```";
  const stripped = stripHtmlCommentsPreserveLayout(markdown);
  assert.equal(stripped, "A\n\n\nB\n`<!-- code -->`\n```\n<!-- fence -->\n```");
  assert.equal(stripHtmlCommentsPreserveLayout(markdown, true).length, markdown.length);
  assert.ok(!stripHtmlCommentsPreserveLayout(markdown, true).includes("x"));
});

test("sanitizeCommentContent neutralizes closing sequences without touching normal text", () => {
  assert.equal(sanitizeCommentContent("hello"), "hello");
  assert.equal(sanitizeCommentContent("a --> b"), "a -- > b");
  assert.equal(sanitizeCommentContent("a --!> b"), "a -- !> b");
  for (const content of ["a --> b", "a --!> b", "-->", "--->", "x --> y --> z", "--!>-->"]) {
    const safe = sanitizeCommentContent(content);
    assert.ok(!safe.includes("-->"), safe);
    assert.ok(!safe.includes("--!>"), safe);
  }
});

test("commentContentChange normalizes outer spaces and preserves inner newlines", () => {
  const markdown = "x\n<!-- old -->\ny";
  const [comment] = parseHtmlComments(markdown);
  const change = commentContentChange(comment, "new\nline");
  assert.deepEqual(change, { from: comment.contentFrom, to: comment.contentTo, insert: " new\nline " });
  const next = markdown.slice(0, change.from) + change.insert + markdown.slice(change.to);
  assert.equal(next, "x\n<!-- new\nline -->\ny");
  assert.equal(commentContentChange(comment, "a --> b").insert, " a -- > b ");
  assert.equal(commentContentChange(comment, "").insert, "  ");
});

function deleteFromMarkdown(markdown, eol = "\n") {
  const state = EditorState.create({ doc: markdown.replace(/\n/g, eol) });
  const comments = parseHtmlComments(state.doc.toString());
  assert.ok(comments.length >= 1);
  const range = commentDeletionRange(state.doc, comments[0]);
  return {
    range,
    result: state.update({ changes: range }).state.doc.toString(),
    comment: comments[0],
  };
}

test("standalone comment deletion removes its line break for LF and CRLF", () => {
  const cases = [
    ["A\n<!-- c -->\nB", "A\nB"],
    ["A\n<!-- c -->", "A"],
    ["<!-- c -->", ""],
    ["<!-- c -->\nB", "B"],
    ["A\n<!-- c -->\n", "A\n"],
    ["A\n  <!-- c -->  \nB", "A\nB"],
    ["A\n<!--\nline1\nline2\n-->\nB", "A\nB"],
    ["A\n<!--\nline1\nline2\n-->", "A"],
  ];
  for (const eol of ["\n", "\r\n"]) {
    for (const [source, expected] of cases) {
      assert.equal(deleteFromMarkdown(source, eol).result, expected, `${JSON.stringify(source)} with ${JSON.stringify(eol)}`);
    }
  }
  const middle = deleteFromMarkdown("A\n<!-- c -->\nB");
  assert.equal(middle.range.from, 2);
  assert.equal(middle.range.to, 13);
});

test("inline and mixed multiline comments delete only the comment range", () => {
  const cases = [
    ["A <!-- c --> B", "A  B"],
    ["A <!-- c -->", "A "],
    ["A <!--\ncomment\n--> B", "A  B"],
    ["<!--\ncomment\n--> B", " B"],
    ["A <!-- c --> B <!-- d --> C", "A  B <!-- d --> C"],
  ];
  for (const eol of ["\n", "\r\n"]) {
    for (const [source, expected] of cases) {
      assert.equal(deleteFromMarkdown(source, eol).result, expected, `${JSON.stringify(source)} with ${JSON.stringify(eol)}`);
    }
  }
});

function fakeView(doc) {
  let state = EditorState.create({ doc });
  const dispatched = [];
  return {
    view: {
      get state() { return state; },
      dispatch(spec) {
        dispatched.push(spec);
        state = state.update(spec).state;
      },
    },
    dispatched,
    get state() { return state; },
  };
}

test("update and delete dispatch history-friendly user events and reject stale comments", () => {
  const markdown = "A\n<!-- old -->\nB";
  const [comment] = parseHtmlComments(markdown);
  const fake = fakeView(markdown);
  const { view, dispatched } = fake;

  assert.equal(updateMarkdownComment(view, comment, "newer"), true);
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].userEvent, "input");
  assert.deepEqual(dispatched[0].changes, { from: comment.contentFrom, to: comment.contentTo, insert: " newer " });
  const updated = fake.state.doc.toString();
  assert.equal(updated, "A\n<!-- newer -->\nB");

  assert.equal(updateMarkdownComment(view, comment, "stale"), false);
  assert.equal(dispatched.length, 1);

  const [fresh] = parseHtmlComments(updated);
  assert.equal(deleteMarkdownComment(view, fresh), true);
  assert.equal(dispatched.length, 2);
  assert.equal(dispatched[1].userEvent, "delete");
  assert.equal(fake.state.doc.toString(), "A\nB");
  assert.equal(deleteMarkdownComment(view, fresh), false);
  assert.equal(dispatched.length, 2);
});

function insertFakeView(doc, selection, readOnly = false) {
  let state = EditorState.create({
    doc,
    selection,
    extensions: readOnly ? [EditorState.readOnly.of(true)] : [],
  });
  const dispatched = [];
  const events = [];
  let focused = 0;
  return {
    view: {
      get state() { return state; },
      dispatch(spec) {
        dispatched.push(spec);
        state = state.update(spec).state;
      },
      focus() { focused += 1; },
      dom: {
        dispatchEvent(event) {
          events.push(event);
          return true;
        },
      },
    },
    dispatched,
    events,
    get state() { return state; },
    get focused() { return focused; },
  };
}

test("insertMarkdownComment inserts an empty block at the caret and requests card focus", () => {
  const fake = insertFakeView("abcdef", { anchor: 3 });
  const at = insertMarkdownComment(fake.view);
  assert.equal(at, 3);
  assert.equal(fake.state.doc.toString(), "abc<!--  -->def");
  assert.equal(fake.state.doc.sliceString(3, 3 + EMPTY_MARKDOWN_COMMENT.length), EMPTY_MARKDOWN_COMMENT);
  assert.equal(fake.state.selection.main.head, 3 + EMPTY_MARKDOWN_COMMENT.length);
  assert.equal(fake.state.selection.main.anchor, 3 + EMPTY_MARKDOWN_COMMENT.length);
  assert.equal(fake.dispatched.length, 1);
  assert.equal(fake.dispatched[0].userEvent, "input");
  assert.equal(fake.dispatched[0].scrollIntoView, true);
  assert.deepEqual(fake.dispatched[0].changes, { from: 3, to: 3, insert: "<!--  -->" });
  assert.equal(fake.focused, 1);
  assert.equal(fake.events.length, 1);
  assert.equal(fake.events[0].type, COMMENT_FOCUS_EVENT);
  assert.equal(fake.events[0].detail.from, 3);
});

test("insertMarkdownComment appends after a selection without replacing or wrapping it", () => {
  const fake = insertFakeView("abcdef", { anchor: 2, head: 4 });
  const at = insertMarkdownComment(fake.view);
  assert.equal(at, 4);
  assert.equal(fake.state.doc.toString(), "abcd<!--  -->ef");
  assert.ok(fake.state.doc.toString().includes("cd"));
  const comments = parseHtmlComments(fake.state.doc.toString());
  assert.equal(comments.length, 1);
  assert.equal(comments[0].from, 4);
  assert.equal(comments[0].content, "");
  assert.equal(fake.state.selection.main.head, 4 + EMPTY_MARKDOWN_COMMENT.length);
  assert.equal(fake.events.length, 1);
  assert.equal(fake.events[0].detail.from, 4);
});

test("insertMarkdownComment is a no-op in read-only state", () => {
  const fake = insertFakeView("abc", { anchor: 1 }, true);
  assert.equal(insertMarkdownComment(fake.view), null);
  assert.equal(fake.state.doc.toString(), "abc");
  assert.equal(fake.dispatched.length, 0);
  assert.equal(fake.events.length, 0);
  assert.equal(fake.focused, 0);
});

test("comment command is registered for Ctrl+/ and lives in the context insert submenu", () => {
  const previousLocale = getLocaleMode();
  setLocaleMode("zh-CN");
  try {
    const commands = [];
    registerMarkdownEditorCommands({
      registerCommand(command) {
        commands.push({ ...command, id: `core.markdown-editor:${command.id}` });
      },
      getEditorView() { return null; },
      getActiveDoc() { return null; },
      getRecognition() { return null; },
    });
    const comment = commands.find(command => command.id === "core.markdown-editor:comment");
    assert.ok(comment);
    assert.equal(comment.shortcut, "Ctrl+/");
    assert.equal(comment.showInEditorMenu, true);
    assert.equal(comment.label, tFor("zh-CN", "editor.cmd.comment"));
    assert.equal(comment.label, "插入注释");

    const heading = {
      pluginId: "Pagella",
      id: "core.markdown-editor:heading-1",
      label: "一级标题",
      showInEditorMenu: true,
      run() {},
    };
    const menuState = insertFakeView("abcdef", { anchor: 2, head: 4 });
    const menuView = {
      get state() { return menuState.state; },
      dispatch(spec) { menuState.view.dispatch(spec); },
      focus() { menuState.view.focus(); },
      dom: { isConnected: true, ownerDocument: { defaultView: null }, dispatchEvent(event) { return menuState.view.dom.dispatchEvent(event); } },
    };
    const menu = markdownContextMenu(menuView, { path: "", name: "test.md" }, [heading, comment], []);
    assert.equal(menu.some(item => item.id === "core.markdown-editor:comment"), false);
    const insert = menu.find(item => item.id === "insert-submenu");
    assert.ok(insert);
    const child = insert.children.find(item => item.id === "core.markdown-editor:comment");
    assert.ok(child);
    assert.equal(child.label, "插入注释");
    assert.ok(menu.some(item => item.id === "core.markdown-editor:heading-1" && item.label === "一级标题"));
    assert.equal(insert.children.some(item => item.id === "core.markdown-editor:heading-1"), false);

    child.onClick();
    assert.equal(menuState.state.doc.toString(), "abcd<!--  -->ef");
    assert.equal(menuState.events.length, 1);
    assert.equal(menuState.events[0].type, COMMENT_FOCUS_EVENT);
    assert.equal(menuState.events[0].detail.from, 4);
  } finally {
    setLocaleMode(previousLocale);
  }
});

const layoutOptions = {
  hostWidth: 1000,
  hostHeight: 600,
  paperLeft: 300,
  paperRight: 700,
  textLeft: 350,
  textRight: 650,
};

test("layoutCommentCards picks sides from the text midpoint and mirrors card/icon geometry", () => {
  const cards = layoutCommentCards(
    [
      { from: 1, kind: "gap", x: 650, top: 80, bottom: 80 },
      { from: 2, kind: "inline", x: 400, top: 100, bottom: 114 },
      { from: 3, kind: "inline", x: 500, top: 100, bottom: 114 },
      { from: 4, kind: "inline", x: 600, top: 100, bottom: 114 },
    ],
    new Map([[1, 60], [2, 60], [3, 60], [4, 60]]),
    layoutOptions,
  );
  assert.deepEqual(cards.map(card => card.from), [1, 2, 3, 4]);
  assert.deepEqual(cards.map(card => card.side), ["right", "left", "left", "right"]);
  const [gap, leftFirst, leftSecond, right] = cards;
  assert.equal(gap.width, 240);
  assert.equal(gap.width, COMMENT_CARD_MAX_WIDTH);
  assert.equal(gap.left, 714);
  assert.equal(gap.top, 68);
  assert.equal(gap.barX, 650);
  assert.equal(gap.barBottom, 80);
  assert.equal(gap.elbowY, 80);
  assert.equal(gap.anchorY, 80);
  assert.equal(gap.iconSize, 18);
  assert.equal(gap.iconLeft, 656);
  assert.equal(gap.iconTop, 71);
  assert.equal(leftFirst.left, 46); // paperLeft - sideOffset - width
  assert.equal(leftFirst.top, 106);
  assert.equal(leftFirst.barX, 400);
  assert.equal(leftFirst.barBottom, 114);
  assert.equal(leftFirst.elbowY, 118);
  assert.equal(leftFirst.anchorY, 118);
  assert.equal(leftFirst.iconLeft, 326);
  assert.equal(leftFirst.iconTop, 109);
  assert.ok(leftFirst.iconLeft + leftFirst.iconSize <= 350);
  assert.equal(leftFirst.elbowY - leftFirst.barBottom, 4);
  assert.equal(leftSecond.side, "left"); // equal to midpoint chooses left
  assert.equal(leftSecond.left, 46);
  assert.equal(leftSecond.top, 174); // left side independently avoids leftFirst
  assert.equal(right.side, "right");
  assert.equal(right.left, 714);
  assert.equal(right.top, 136); // right side independently avoids the gap card
  assert.equal(right.iconLeft, 656);
  assert.equal(right.iconTop, 109);
  assert.ok(right.iconLeft >= 650);
});

test("layoutCommentCards keeps left/right vertical avoidance independent, including long cards", () => {
  const cards = layoutCommentCards(
    [
      { from: 1, kind: "inline", x: 400, top: 100, bottom: 114 },
      { from: 2, kind: "inline", x: 600, top: 100, bottom: 114 },
      { from: 3, kind: "inline", x: 620, top: 100, bottom: 114 },
      { from: 4, kind: "inline", x: 400, top: 100, bottom: 114 },
    ],
    new Map([[1, 200], [2, 60], [3, 60], [4, 60]]),
    layoutOptions,
  );
  const byFrom = new Map(cards.map(card => [card.from, card]));
  assert.equal(byFrom.get(1).side, "left");
  assert.equal(byFrom.get(1).top, 106);
  assert.equal(byFrom.get(2).side, "right");
  assert.equal(byFrom.get(2).top, 106); // not pushed by the long left card
  assert.equal(byFrom.get(3).side, "right");
  assert.equal(byFrom.get(3).top, 174); // avoids card 2 on the right side
  assert.equal(byFrom.get(4).side, "left");
  assert.equal(byFrom.get(4).top, 314); // avoids the 200px card 1 on the left side
  assert.ok(byFrom.get(4).top >= byFrom.get(1).top + 200 + 8);
});

test("layoutCommentCards staggers adjacent icons toward their card on both sides", () => {
  const cards = layoutCommentCards(
    [
      { from: 1, kind: "inline", x: 600, top: 100, bottom: 114 },
      { from: 2, kind: "inline", x: 610, top: 100, bottom: 114 },
      { from: 3, kind: "inline", x: 400, top: 100, bottom: 114 },
      { from: 4, kind: "inline", x: 410, top: 100, bottom: 114 },
    ],
    new Map([[1, 60], [2, 60], [3, 60], [4, 60]]),
    layoutOptions,
  );
  const byFrom = new Map(cards.map(card => [card.from, card]));
  assert.equal(byFrom.get(1).side, "right");
  assert.equal(byFrom.get(2).iconLeft, 676); // steps right, toward the card
  assert.equal(byFrom.get(1).iconLeft, 656);
  assert.equal(byFrom.get(3).side, "left");
  assert.equal(byFrom.get(3).iconLeft, 326);
  assert.equal(byFrom.get(4).iconLeft, 306); // steps left, toward the card
  assert.equal(byFrom.get(1).iconTop, byFrom.get(2).iconTop);
  assert.equal(byFrom.get(3).iconTop, byFrom.get(4).iconTop);
  for (const card of [byFrom.get(3), byFrom.get(4)]) {
    assert.ok(card.iconLeft >= 46 + 240 + 8);
    assert.ok(card.iconLeft + card.iconSize <= 350);
  }
  for (const card of [byFrom.get(1), byFrom.get(2)]) {
    assert.ok(card.iconLeft >= 650);
    assert.ok(card.iconLeft + card.iconSize <= 714 - 8);
  }
});

test("layoutCommentCards clamps cards, bottom edges, estimates and narrow hosts", () => {
  const rightEdge = layoutCommentCards(
    [{ from: 1, kind: "inline", x: 950, top: 100, bottom: 114 }],
    new Map(),
    { ...layoutOptions, paperLeft: 400, paperRight: 738, textLeft: 450, textRight: 900 },
  );
  assert.equal(rightEdge[0].side, "right");
  assert.equal(rightEdge[0].width, 240);
  assert.equal(rightEdge[0].left, 752);
  assert.equal(rightEdge[0].height, 64);
  assert.equal(rightEdge[0].iconLeft, 726);
  assert.equal(rightEdge[0].iconTop, 109);

  const bottomEdge = layoutCommentCards(
    [{ from: 1, kind: "gap", x: 650, top: 590, bottom: 590 }],
    new Map([[1, 80]]),
    layoutOptions,
  );
  assert.equal(bottomEdge[0].top, 512);
  assert.equal(bottomEdge[0].elbowY, 590);

  const estimated = layoutCommentCards(
    [{ from: 1, kind: "inline", x: 600, top: 100, bottom: 114 }],
    new Map(),
    { ...layoutOptions, estimateHeight: 50 },
  );
  assert.equal(estimated[0].height, 50);

  const narrowOptions = {
    hostWidth: 300,
    hostHeight: 400,
    paperLeft: 30,
    paperRight: 270,
    textLeft: 80,
    textRight: 220,
  };
  const narrow = layoutCommentCards(
    [
      { from: 1, kind: "inline", x: 100, top: 100, bottom: 114 }, // midpoint 150 -> left
      { from: 2, kind: "inline", x: 200, top: 100, bottom: 114 }, // right
    ],
    new Map([[1, 60], [2, 60]]),
    narrowOptions,
  );
  assert.deepEqual(narrow.map(card => card.side), ["left", "right"]);
  assert.equal(narrow[0].width, COMMENT_CARD_MIN_WIDTH);
  assert.equal(narrow[1].width, COMMENT_CARD_MIN_WIDTH);
  assert.equal(narrow[0].left, 8);
  assert.equal(narrow[1].left, 172);
  for (const card of narrow) {
    assert.ok(card.left >= 8);
    assert.ok(card.left + card.width <= 300 - 8);
    assert.ok(card.iconLeft >= 4);
    assert.ok(card.iconLeft + card.iconSize <= 300 - 4);
  }
});

test("layoutCommentCards adapts each side width to its own margin space", () => {
  const options = {
    hostWidth: 940,
    hostHeight: 600,
    paperLeft: 250,
    paperRight: 720,
    textLeft: 300,
    textRight: 670,
  };
  const cards = layoutCommentCards(
    [
      { from: 1, kind: "inline", x: 350, top: 100, bottom: 114 },
      { from: 2, kind: "inline", x: 650, top: 100, bottom: 114 },
    ],
    new Map([[1, 60], [2, 60]]),
    options,
  );
  const [left, right] = cards;
  // leftAvailable = (250 - 14) - 8 = 228; rightAvailable = 940 - 8 - (720 + 14) = 198
  assert.equal(left.side, "left");
  assert.equal(left.width, 228);
  assert.equal(left.left, 8);
  assert.equal(left.left + left.width, 236); // paperLeft - sideOffset
  assert.equal(left.iconLeft, 276);
  assert.ok(left.iconLeft >= left.left + left.width + 8);
  assert.ok(left.iconLeft + left.iconSize <= 300);
  assert.equal(right.side, "right");
  assert.equal(right.width, 198);
  assert.equal(right.left, 734); // paperRight + sideOffset
  assert.equal(right.left + right.width, 932); // hostWidth - edge
  assert.equal(right.iconLeft, 676);
  assert.ok(right.iconLeft >= 670);
  assert.ok(right.iconLeft + right.iconSize <= right.left - 8);
  assert.equal(left.top, 106);
  assert.equal(right.top, 106);
});

test("layoutCommentCards keeps minimum width for tight margins and tiny hosts", () => {
  const smallOptions = {
    hostWidth: 880,
    hostHeight: 600,
    paperLeft: 110,
    paperRight: 770,
    textLeft: 160,
    textRight: 720,
  };
  const small = layoutCommentCards(
    [
      { from: 1, kind: "inline", x: 300, top: 100, bottom: 114 },
      { from: 2, kind: "inline", x: 600, top: 100, bottom: 114 },
    ],
    new Map([[1, 60], [2, 60]]),
    smallOptions,
  );
  const [smallLeft, smallRight] = small;
  // Both sides have 88px available, below the 120px minimum.
  assert.equal(smallLeft.width, COMMENT_CARD_MIN_WIDTH);
  assert.equal(smallRight.width, COMMENT_CARD_MIN_WIDTH);
  assert.equal(smallLeft.left, 8);
  assert.equal(smallRight.left, 752);
  for (const card of small) {
    assert.ok(card.left >= 8);
    assert.ok(card.left + card.width <= 880 - 8);
    assert.ok(card.iconLeft >= 4);
    assert.ok(card.iconLeft + card.iconSize <= 880 - 4);
  }
  assert.equal(smallLeft.iconLeft, 136);
  assert.ok(smallLeft.iconLeft >= smallLeft.left + smallLeft.width + 8);
  assert.ok(smallLeft.iconLeft + smallLeft.iconSize <= 160);
  assert.equal(smallRight.iconLeft, 726);
  assert.ok(smallRight.iconLeft >= 720 + 6);
  assert.ok(smallRight.iconLeft + smallRight.iconSize <= smallRight.left - 8);

  for (const hostWidth of [120, 110]) {
    const tiny = layoutCommentCards(
      [
        { from: 1, kind: "inline", x: 20, top: 100, bottom: 114 },
        { from: 2, kind: "inline", x: 90, top: 100, bottom: 114 },
        { from: 3, kind: "gap", x: 90, top: 140, bottom: 140 },
      ],
      new Map([[1, 60], [2, 60], [3, 60]]),
      {
        hostWidth,
        hostHeight: 400,
        paperLeft: 20,
        paperRight: 100,
        textLeft: 30,
        textRight: 90,
      },
    );
    assert.ok(tiny.every(card => card.width === COMMENT_CARD_MIN_WIDTH));
    assert.deepEqual(tiny.map(card => card.side), ["left", "right", "right"]);
    assert.ok(tiny.every(card => card.left === 8));
  }
});

test("layoutCommentCards shares each side's width across cards and keeps avoidance valid", () => {
  const options = {
    hostWidth: 940,
    hostHeight: 600,
    paperLeft: 250,
    paperRight: 720,
    textLeft: 300,
    textRight: 670,
  };
  const cards = layoutCommentCards(
    [
      { from: 1, kind: "inline", x: 350, top: 100, bottom: 114 },
      { from: 2, kind: "inline", x: 360, top: 100, bottom: 114 },
      { from: 3, kind: "inline", x: 650, top: 100, bottom: 114 },
      { from: 4, kind: "inline", x: 660, top: 100, bottom: 114 },
    ],
    new Map([[1, 100], [2, 60], [3, 60], [4, 60]]),
    options,
  );
  const byFrom = new Map(cards.map(card => [card.from, card]));
  assert.equal(byFrom.get(1).side, "left");
  assert.equal(byFrom.get(1).width, 228);
  assert.equal(byFrom.get(2).width, 228);
  assert.equal(byFrom.get(2).left, 8);
  assert.equal(byFrom.get(1).top, 106);
  assert.equal(byFrom.get(2).top, 214); // avoids card 1 on the left side
  assert.equal(byFrom.get(1).iconLeft, 276);
  assert.equal(byFrom.get(2).iconLeft, 256); // left icon steps toward the left card
  assert.ok(byFrom.get(2).iconLeft >= 8 + 228 + 8);

  assert.equal(byFrom.get(3).side, "right");
  assert.equal(byFrom.get(3).width, 198);
  assert.equal(byFrom.get(4).width, 198);
  assert.equal(byFrom.get(4).left, 734);
  assert.equal(byFrom.get(3).top, 106);
  assert.equal(byFrom.get(4).top, 174); // avoids card 3 on the right side
  assert.equal(byFrom.get(3).iconLeft, 676);
  assert.equal(byFrom.get(4).iconLeft, 696); // right icon steps toward the right card
  assert.ok(byFrom.get(4).iconLeft + byFrom.get(4).iconSize <= 734 - 8);
});
