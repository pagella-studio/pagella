import assert from "node:assert/strict";
import { test } from "node:test";
import { moveDockTab, readDockLayout, reconcileDockGroups, resizeDockPair } from "../src/utils/workspaceDockLayout.ts";

const group = (id, ...tabs) => ({ id, tabs, active: tabs[0], weight: 1 });

test("right-edge drops insert after any target and can grow beyond three groups", () => {
  const initial = [group("a", "A"), group("b", "B"), group("c", "C", "D", "E")];
  const fourth = moveDockTab(initial, "D", "a", { newId: "d" });
  const fifth = moveDockTab(fourth, "E", "b", { newId: "e" });
  assert.deepEqual(fifth.map(({ id, tabs }) => [id, tabs]), [
    ["a", ["A"]], ["d", ["D"]], ["b", ["B"]], ["e", ["E"]], ["c", ["C"]],
  ]);
  assert.equal(fourth[0].weight + fourth[1].weight, initial[0].weight);
  assert.strictEqual(moveDockTab(fifth, "B", "b", { newId: "unused" }), fifth);
});

test("merging a tab removes its empty group and selects it in the destination", () => {
  const merged = moveDockTab([group("a", "A"), group("b", "B", "C")], "A", "b", { before: "C" });
  assert.deepEqual(merged, [{ id: "b", tabs: ["B", "A", "C"], active: "A", weight: 1 }]);
  assert.deepEqual(reconcileDockGroups(merged, [], "b"), [{ id: "b", tabs: [], active: undefined, weight: 1 }]);
});

test("recovery removes stale and duplicate tabs and places new tabs in the focused group", () => {
  const restored = reconcileDockGroups(
    [group("a", "A", "closed"), group("b", "B", "A"), group("c", "missing")],
    ["A", "B", "new"],
    "b",
  );
  assert.deepEqual(restored.map(({ tabs }) => tabs), [["A"], ["B", "new"]]);
  assert.strictEqual(reconcileDockGroups(restored, ["A", "B", "new"], "b"), restored);
  assert.deepEqual(readDockLayout([null, { tabs: ["A", 4], active: "missing", weight: -10 }]), [
    { tabs: ["A"], active: undefined, weight: 1 },
  ]);
});

test("a divider changes only its adjacent widths and respects the minimum", () => {
  assert.deepEqual(resizeDockPair([160, 220, 240, 160], 1, 50, 120), [160, 270, 190, 160]);
  assert.deepEqual(resizeDockPair([160, 220, 240, 160], 1, -180, 120), [160, 120, 340, 160]);
});
