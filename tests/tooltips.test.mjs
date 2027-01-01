import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveTooltipElement } from "../src/utils/tooltips.ts";

test("tooltip targets resolve elements without realm-bound instanceof checks", () => {
  const element = { nodeType: 1, dataset: {}, getAttribute: () => "清空 Tutor" };
  const svg = { nodeType: 1 };
  const text = { nodeType: 3, parentElement: element };
  assert.equal(resolveTooltipElement(element), element);
  assert.equal(resolveTooltipElement(svg), svg);
  assert.equal(resolveTooltipElement(text), element);
  assert.equal(resolveTooltipElement({ nodeType: undefined }), null);
  assert.equal(resolveTooltipElement(null), null);
});
