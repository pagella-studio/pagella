import assert from "node:assert/strict";
import { test } from "node:test";
import {
  analyzeDocumentGrammar,
  normalizeGrammarSettings,
} from "../src/plugins/grammarCheck/grammarAnalyzer.ts";
import {
  clearGrammarDiagnostics,
  getActiveDiagnostics,
  getDocumentDiagnostics,
  getGrammarSettings,
  publishDocumentDiagnostics,
  setGrammarSettings,
  subscribeGrammarDiagnostics,
  subscribeGrammarSettings,
} from "../src/plugins/grammarCheck/grammarStore.ts";

test("valid Markdown and Pagella syntax produces zero false positives", () => {
  const markdown = [
    "---",
    "title: Pagella 语法测试",
    "author: 测试作者",
    "---",
    "",
    "# 1.1 绪论",
    "",
    "正文包含**粗体**、~~删除线~~、行内代码 `$未闭合 ** 坏语法`、以及正常行内公式 $x_1 + y_2 = z$。",
    "费用为 $100 或 $19.99，区间是 $5 and $10，总预算 $1,200，转义金额 \\$x 不报错。",
    "引用示例见 [@ 图 1-1]、[@ 表 1-1] 与参考文献 [^1] 和 [^2]。",
    "",
    "<!-- 普通 HTML 注释中可以有 $x 和 **未闭合 -->",
    "",
    "```python",
    "#标题不加空格",
    "x = $unclosed",
    "```",
    "",
    "![表 1-1 常规三线表]",
    "<!-- colwidths: 20%, 50%, 30% -->",
    "| 名称 | 说明 | 数值 |",
    "| --- | --- | --- |",
    "| A \\| B | 含转义竖线与 `a|b` | 12 |",
    "",
    "![表 1-2 合并单元格表]",
    "<!-- table-spans: 0,1,1,2;1,0,2,1 -->",
    "| 项目 | 指标 A | 指标 B |",
    "| --- | --- | --- |",
    "| 汇总 | 98 |",
    "",
    "<!-- figure-cols: 2 -->",
    "![图 1-1(a) 左子图](figures/a.png){width=45%}",
    "![图 1-1(b) 右子图](figures/b.png){width=45%}",
    "![图 1-1 组合图总标题]",
    "",
    "![[diagram.png|50%]]",
    "",
    "$$",
    "E = mc^2 \\tag{1-1}",
    "$$",
    "",
    "$$a^2 + b^2 = c^2 \\tag{1-2}$$",
    "",
    "[^1]: 张三. 测试文献.",
    "[^2]\\: 李四. 转义冒号文献.",
  ].join("\n");

  const diagnostics = analyzeDocumentGrammar({
    markdown,
    settings: {
      enableSyntaxCheck: true,
      enableForbiddenWords: true,
      forbiddenWords: ["违禁词"],
    },
  });

  assert.deepEqual(diagnostics, []);
});

test("detects standard Markdown syntax errors accurately", () => {
  const markdown = [
    "#缺少空格的标题",
    "正文含 #行内井号 与转义 \\`反引号 不应误报。",
    "这里有 `未闭合行内代码。",
    "这里有 **未闭合粗体 和 ~~未闭合删除线。",
    "未闭合链接 [文档](https://example.com",
    "空链接 [点击]() 和空图片 ![图]()。",
    "",
    "| 列一 | 列二 |",
    "| --- | --- |",
    "| 只有一列 |",
    "",
    "<!-- 未闭合注释",
  ].join("\n");

  const diagnostics = analyzeDocumentGrammar({ markdown });
  const codes = diagnostics.map((d) => d.code);

  assert.ok(codes.includes("heading-space"));
  assert.ok(codes.includes("unclosed-inline-code"));
  assert.ok(codes.includes("unclosed-bold"));
  assert.ok(codes.includes("unclosed-strike"));
  assert.ok(codes.includes("unclosed-link"));
  assert.ok(codes.includes("empty-link-target"));
  assert.ok(codes.includes("empty-image-target"));
  assert.ok(codes.includes("table-columns"));
  assert.ok(codes.includes("unclosed-comment"));

  // Every diagnostic slice matches raw text
  for (const diag of diagnostics) {
    assert.ok(diag.to > diag.from, `expected non-empty range for ${diag.code}`);
    assert.equal(markdown.slice(diag.from, diag.to), diag.raw);
  }
});

test("detects unclosed fenced code block and unclosed display math", () => {
  const unclosedFence = "```ts\nconst a = 1;\n";
  const fenceDiags = analyzeDocumentGrammar({ markdown: unclosedFence });
  assert.equal(fenceDiags.length, 1);
  assert.equal(fenceDiags[0].code, "unclosed-fence");
  assert.equal(fenceDiags[0].line, 1);

  const unclosedMath = "$$\nx + y = z\n";
  const mathDiags = analyzeDocumentGrammar({ markdown: unclosedMath });
  assert.equal(mathDiags.length, 1);
  assert.equal(mathDiags[0].code, "unclosed-display-math");
  assert.equal(mathDiags[0].line, 1);
});

test("distinguishes currency $100 from unclosed inline math $x + y and catches math padding", () => {
  const currencyDoc = "售价 $100，折扣后 $19.99，两档价格 $5 and $10。";
  assert.deepEqual(analyzeDocumentGrammar({ markdown: currencyDoc }), []);

  const unclosedMathDoc = "计算公式 $x + y 尚未闭合";
  const unclosed = analyzeDocumentGrammar({ markdown: unclosedMathDoc });
  assert.equal(unclosed.length, 1);
  assert.equal(unclosed[0].code, "unclosed-inline-math");
  assert.equal(unclosed[0].line, 1);

  const paddedMathDoc = "行内公式 $ x + y $ 首尾多了空格";
  const padded = analyzeDocumentGrammar({ markdown: paddedMathDoc });
  assert.equal(padded.length, 1);
  assert.equal(padded[0].code, "inline-math-padding");
  assert.equal(padded[0].raw, "$ x + y $");
});

test("detects malformed Pagella layout comments, image attributes, and duplicate caption/equation targets", () => {
  const markdown = [
    "<!-- colwidths: abc -->",
    "<!-- table-spans: bad -->",
    "<!-- figure-cols: 0 -->",
    "<!-- figure-cols: 9 -->",
    "![图 1-1 标题](a.png){width=}",
    "![图 1-2 标题](b.png){width=abc}",
    "![图 1-1 重复图号](c.png){width=50%}",
    "![表 2-1 首表]",
    "![表 2-1 重复表]",
    "$$a = b \\tag{3-1}$$",
    "$$c = d \\tag{3-1}$$",
  ].join("\n");

  const diagnostics = analyzeDocumentGrammar({ markdown });
  const badLayouts = diagnostics.filter((d) => d.code === "bad-layout-comment");
  const badAttrs = diagnostics.filter((d) => d.code === "bad-image-attr");
  const duplicates = diagnostics.filter((d) => d.code === "duplicate-target");

  assert.equal(badLayouts.length, 4);
  assert.equal(badAttrs.length, 2);
  assert.equal(duplicates.length, 3);
  assert.deepEqual(
    duplicates.map((d) => d.line),
    [7, 9, 11],
  );
});

test("merges cross-reference warnings with accurate CRLF and LF offsets", () => {
  for (const eol of ["\n", "\r\n"]) {
    const markdown = ["第一行", "参见 [@ ] 以及 [@ 图 9-9]。"].join(eol);
    const line2 = "参见 [@ ] 以及 [@ 图 9-9]。";
    const pFrom = line2.indexOf("[@ ]");
    const mFrom = line2.indexOf("[@ 图 9-9]");
    const referenceWarnings = new Map([
      [
        2,
        [
          { kind: "placeholder", from: pFrom, to: pFrom + "[@ ]".length, raw: "[@ ]" },
          { kind: "missing", from: mFrom, to: mFrom + "[@ 图 9-9]".length, raw: "[@ 图 9-9]" },
        ],
      ],
    ]);

    const diagnostics = analyzeDocumentGrammar({
      markdown,
      referenceWarnings,
    });
    assert.equal(diagnostics.length, 2);
    assert.equal(diagnostics[0].code, "ref-placeholder");
    assert.equal(diagnostics[1].code, "ref-missing");
    assert.equal(markdown.slice(diagnostics[0].from, diagnostics[0].to), "[@ ]");
    assert.equal(markdown.slice(diagnostics[1].from, diagnostics[1].to), "[@ 图 9-9]");
  }
});

test("checks forbidden words across prose/headings/captions/tables while skipping protected regions", () => {
  const markdown = [
    "---",
    "title: 违禁词 TODO",
    "---",
    "",
    "# 标题含违禁词",
    "正文出现极其严重和 todo，但 todolist 不应误报。",
    "链接 [含违禁词文本](https://example.com/todo/违禁词) 与图片 ![图 1-1 含违禁词](todo.png){width=50%}。",
    "行内代码 `违禁词 TODO` 与公式 $todo + 1$ 跳过。",
    "<!-- 注释里的违禁词与 TODO 跳过 -->",
    "```",
    "代码块中的违禁词与 TODO 跳过",
    "```",
    "| 表格含违禁词 | 值 |",
    "| --- | --- |",
    "| TODO 单元格 | 1 |",
  ].join("\r\n");

  const diagnostics = analyzeDocumentGrammar({
    markdown,
    settings: {
      enableSyntaxCheck: false,
      enableForbiddenWords: true,
      forbiddenWords: ["严重", "极其严重", "违禁词", "TODO"],
    },
  });

  // Expected matches:
  // line 5: 违禁词
  // line 6: 极其严重 (longest match prevents redundant 严重), todo
  // line 7: 含违禁词文本 -> 违禁词; 图 1-1 含违禁词 -> 违禁词 (URLs skipped)
  // line 13: 违禁词
  // line 15: TODO
  assert.equal(diagnostics.length, 7);
  assert.ok(diagnostics.every((d) => d.category === "forbidden"));
  assert.deepEqual(
    diagnostics.map((d) => [d.line, d.raw]),
    [
      [5, "违禁词"],
      [6, "极其严重"],
      [6, "todo"],
      [7, "违禁词"],
      [7, "违禁词"],
      [13, "违禁词"],
      [15, "TODO"],
    ],
  );
  for (const diag of diagnostics) {
    assert.equal(markdown.slice(diag.from, diag.to), diag.raw);
  }
});

test("grammarStore normalizes settings and publishes/clears document diagnostics reactively", () => {
  const prev = getGrammarSettings();
  let settingsEvents = 0;
  let diagEvents = 0;
  const unsubSettings = subscribeGrammarSettings(() => {
    settingsEvents += 1;
  });
  const unsubDiags = subscribeGrammarDiagnostics(() => {
    diagEvents += 1;
  });

  try {
    const normalized = normalizeGrammarSettings({
      enableSyntaxCheck: false,
      enableForbiddenWords: true,
      forbiddenWords: ["  TODO ", "todo", "", "禁用词", "禁用词"],
    });
    assert.deepEqual(normalized, {
      enableSyntaxCheck: false,
      enableForbiddenWords: true,
      forbiddenWords: ["TODO", "禁用词"],
    });

    setGrammarSettings(normalized);
    assert.equal(settingsEvents, 1);
    assert.deepEqual(getGrammarSettings().forbiddenWords, ["TODO", "禁用词"]);

    const diags = analyzeDocumentGrammar({
      markdown: "包含禁用词",
      settings: normalized,
    });
    publishDocumentDiagnostics("C:\\Docs\\Note.md", diags);
    assert.equal(diagEvents, 1);
    assert.equal(getDocumentDiagnostics("c:/docs/note.md").length, 1);
    assert.equal(getActiveDiagnostics().length, 1);

    clearGrammarDiagnostics();
    assert.equal(getActiveDiagnostics().length, 0);
    assert.equal(getDocumentDiagnostics("c:/docs/note.md").length, 0);
  } finally {
    setGrammarSettings(prev);
    clearGrammarDiagnostics();
    unsubSettings();
    unsubDiags();
  }
});
