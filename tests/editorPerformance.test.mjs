import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { EditorState } from "@codemirror/state";

// Allow Node's native TypeScript runner to resolve Vite-style extensionless `.ts` imports.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.[a-z]+$/i.test(specifier)) {
        const candidate = `${specifier}.ts`;
        try {
          const resolved = nextResolve(candidate, context);
          if (fs.existsSync(fileURLToPath(resolved.url))) return resolved;
        } catch {}
      }
      throw err;
    }
  },
  load(url, context, nextLoad) {
    if (url.endsWith(".json")) {
      return {
        format: "module",
        shortCircuit: true,
        source: `export default ${fs.readFileSync(fileURLToPath(url), "utf8")};`,
      };
    }
    return nextLoad(url, context);
  },
});

const { getDelimiterContext, isPositionInCode, isPositionInMath } = await import(
  "../src/utils/mathCompletions.ts"
);
const { computeWritingSuggestion } = await import(
  "../src/plugins/writingSuggestions/suggestionEngine.ts"
);

function stateAtEnd(doc) {
  return EditorState.create({ doc, selection: { anchor: doc.length } });
}

test("getDelimiterContext accurately tracks inline math, display math, and code fences", () => {
  const doc = [
    "普通中文段落，包含 $x + y$ 行内公式与 `$not_math$` 行内代码。",
    "```python",
    "$$",
    "a = $x$",
    "```",
    "$$",
    "H_l = H_p - h_g",
    "$$",
    "公式后的正文，包含未闭合公式 $E = mc^2",
  ].join("\n");
  const state = EditorState.create({ doc });

  // Inside inline math $x + y$
  const inlineMathPos = doc.indexOf("x + y") + 2;
  assert.deepEqual(getDelimiterContext(state, inlineMathPos), {
    math: true,
    code: false,
    displayMath: false,
  });

  // Inside inline code `$not_math$`
  const inlineCodePos = doc.indexOf("$not_math$") + 3;
  assert.deepEqual(getDelimiterContext(state, inlineCodePos), {
    math: false,
    code: true,
    displayMath: false,
  });

  // Inside fenced code containing $$ and $x$
  const fencedPos = doc.indexOf("a = $x$") + 5;
  assert.equal(isPositionInCode(state, fencedPos), true);
  assert.equal(isPositionInMath(state, fencedPos), false);

  // Inside display math block
  const displayPos = doc.indexOf("H_l = H_p") + 4;
  assert.deepEqual(getDelimiterContext(state, displayPos), {
    math: true,
    code: false,
    displayMath: true,
  });

  // Plain prose after display math
  const prosePos = doc.indexOf("公式后的正文") + 3;
  assert.deepEqual(getDelimiterContext(state, prosePos), {
    math: false,
    code: false,
    displayMath: false,
  });

  // Unclosed inline math at end of document
  assert.deepEqual(getDelimiterContext(state, doc.length), {
    math: true,
    code: false,
    displayMath: false,
  });
});

test("computeWritingSuggestion handles display math, captions, references, and ignores code blocks", () => {
  const docWithEq = [
    "$$",
    "a = b \\tag{4-1}",
    "$$",
    "",
    "$$",
    "H_l = H_p - h_g",
  ].join("\n");
  const eqState = stateAtEnd(docWithEq);
  const eqSuggestion = computeWritingSuggestion(eqState, docWithEq.length, undefined, "test.md");
  assert.equal(eqSuggestion?.text, " \\tag{4-2}");

  // Inside fenced code block: must NOT suggest \tag or references
  const codeDoc = [
    "```",
    "H_l = H_p - h_g",
  ].join("\n");
  const codeState = stateAtEnd(codeDoc);
  assert.equal(computeWritingSuggestion(codeState, codeDoc.length, undefined, "test.md"), null);

  // Caption auto-numbering
  const figDoc = [
    "![图 4-1 示意图](a.png)",
    "图 4-1 示意图",
    "",
    "图",
  ].join("\n");
  const figState = stateAtEnd(figDoc);
  const figSuggestion = computeWritingSuggestion(figState, figDoc.length, undefined, "test.md");
  assert.equal(figSuggestion?.text, " 4-2 ");

  // Cross-reference inline trigger
  const refDoc = [
    "![图 4-1 示意图](a.png)",
    "图 4-1 示意图",
    "",
    "具体流程如图",
  ].join("\n");
  const refState = stateAtEnd(refDoc);
  const refSuggestion = computeWritingSuggestion(refState, refDoc.length, undefined, "test.md");
  assert.equal(refSuggestion?.text, " 4-1");
});

test("long document keystroke simulation stays fast with cached delimiter context", () => {
  const chunks = [];
  for (let i = 1; i <= 300; i++) {
    chunks.push(
      `### 4.${i} 环空液面高度与压力耦合计算`,
      `第 ${i} 段正文描述井筒瞬态温压场 $T_a(z, t)$ 与环空气柱体积 $V_g(h_g) = \\int_0^{h_g} A_a(z)\\mathrm{d}z$ 的关系。`,
      "$$",
      `V_g^{(${i})} = V_{a0} - V_m^{(${i})} \\tag{4-${i}}`,
      "$$",
      ""
    );
  }
  const baseDoc = chunks.join("\n") + "当前正在键入的新段落内容：";
  let state = stateAtEnd(baseDoc);

  const start = performance.now();
  const sampleInput = "现场受控泄压测试中沿着管柱变径节点划分环空并计算气柱体积变化趋势";
  for (const ch of sampleInput) {
    state = state.update({
      changes: { from: state.doc.length, insert: ch },
      selection: { anchor: state.doc.length + ch.length },
    }).state;
    const suggestion = computeWritingSuggestion(state, state.doc.length, undefined, "chapter4.md");
    assert.equal(suggestion, null);
    // Repeated delimiter queries on the same snapshot hit the per-Text cache
    const d1 = getDelimiterContext(state, state.doc.length);
    const d2 = getDelimiterContext(state, state.doc.length);
    assert.equal(d1, d2);
    assert.equal(d1.math, false);
    assert.equal(d1.code, false);
  }
  const elapsedMs = performance.now() - start;
  assert.ok(elapsedMs < 250, `Expected 30+ keystrokes on 1800-line doc < 250ms, got ${elapsedMs.toFixed(1)}ms`);
});

test("bibliography citations preserve offsets and leave protected Markdown untouched", async () => {
  const { recognition } = await import("../src/utils/recognition.ts");
  const { bibliographyEntry, citationLabel } = await import("../src/editor/word/bibliography.ts");
  const syntax = recognition();
  const line = "模拟结果[^3][^4]。说明[^5]。" + " \x60[^7]\x60 $[^8]$";
  const refs = syntax.referenceTokens(line).filter(t => t.bibliography);
  assert.deepEqual(refs.map(t => citationLabel(t.key)), ["[3]", "[4]", "[5]"]);
  assert.deepEqual(refs.map(t => line.slice(t.from,t.to)), ["[^3]", "[^4]", "[^5]"]);
  assert.equal(bibliographyEntry("    [^3]: code", syntax), null);
  assert.equal(bibliographyEntry("[^3]:  ", syntax), null);
  for (const text of ["  [^3]:  Author", "[^3]\\: Author", "[^3]:Author"]) {
    const entry = bibliographyEntry(text, syntax);
    assert.equal(entry.label, "[3]");
    assert.equal(text.slice(entry.contentStart), "Author");
  }
});

test("adjacent bibliography entries stay separate from the preceding paragraph", async () => {
  const { recognition } = await import("../src/utils/recognition.ts");
  const { documentBlocks } = await import("../src/editor/word/documentBlocks.ts");
  const blocks = documentBlocks("正文\n[^3]: Paper A\n[^4]: Paper B", {}, {createSyntax: recognition});
  assert.deepEqual(blocks.map(b => [b.text, b.lineStart, b.lineEnd]), [
    ["正文", 0, 0], ["[3] Paper A", 1, 1], ["[4] Paper B", 2, 2],
  ]);
});
