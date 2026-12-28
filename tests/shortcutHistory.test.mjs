import assert from "node:assert/strict";
import { test } from "node:test";
import { isTextInputHistoryShortcut } from "../src/utils/textInputShortcuts.ts";

function keyEvent(target, key, modifiers = {}) {
  return {
    key,
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    composedPath: () => [target],
    ...modifiers,
  };
}

test("native undo and redo stay in the focused text control", () => {
  // The browser reports isContentEditable for plaintext-only and inherited editing.
  const editable = { isContentEditable: true, closest: () => null };
  const textarea = { isContentEditable: false, closest: (selector) => selector.includes("textarea") ? {} : null };
  assert.ok(isTextInputHistoryShortcut(keyEvent(editable, "z")));
  assert.ok(isTextInputHistoryShortcut(keyEvent(editable, "Z", { shiftKey: true })));
  assert.ok(isTextInputHistoryShortcut(keyEvent(textarea, "y")));
  assert.ok(isTextInputHistoryShortcut(keyEvent(editable, "z", { ctrlKey: false, metaKey: true })));
});

test("background shortcuts and unrelated input shortcuts remain available to the host", () => {
  const background = { isContentEditable: false, closest: () => null };
  const editable = { isContentEditable: true, closest: () => null };
  assert.ok(!isTextInputHistoryShortcut(keyEvent(background, "z")));
  assert.ok(!isTextInputHistoryShortcut(keyEvent(editable, "s")));
  assert.ok(!isTextInputHistoryShortcut(keyEvent(editable, "z", { altKey: true })));
  assert.ok(!isTextInputHistoryShortcut(keyEvent(editable, "y", { ctrlKey: false })));
});
