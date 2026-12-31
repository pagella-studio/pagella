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

test("repeated single-tab splits and restored fractional weights fill the dock", () => {
  let groups = [{ ...group("a", "A"), weight: .5 }, { ...group("b", "B"), weight: .5 }];
  for (let i = 0; i < 50; ++i) {
    groups = moveDockTab(groups, groups[0].active, groups[1].id, {newId: String(i)});
    assert.deepEqual(groups.map(g => g.weight), [.5, .5]);
  }
  const restored = reconcileDockGroups(
    [{...group("a","A"), weight:.1}, {...group("b","B"), weight:.3}], ["A","B"], "a");
  assert.equal(restored[0].weight, .25);
  assert.ok(Math.abs(restored.reduce((sum,g) => sum + g.weight, 0) - 1) < 1e-12);
  assert.strictEqual(reconcileDockGroups(restored, ["A","B"], "a"), restored);
});
