import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { EditorState } from "@codemirror/state";
import { isLayoutComment, parseHtmlComments } from "../src/utils/markdownComments.ts";

// Resolve extensionless TypeScript imports and JSON modules so we can test the
// real modules directly under node:test.
register(
  "data:text/javascript," +
    encodeURIComponent(`
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "@tauri-apps/api/core") {
    return { url: "data:text/javascript,export async function invoke() { return null; }", shortCircuit: true };
  }
  if (specifier === "@tauri-apps/plugin-dialog") {
    return { url: "data:text/javascript,export async function save() { return null; } export async function open() { return null; }", shortCircuit: true };
  }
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
  if (url.endsWith(".json")) {
    const text = readFileSync(fileURLToPath(url), "utf8");
    return { format: "module", source: "export default " + text + ";", shortCircuit: true };
  }
  return nextLoad(url, context);
}
`),
);

const {
  buildDirectionalFigureInsertion,
  buildFigureColsChange,
  buildFigureDeletion,
  buildPastedFigureLine,
  ensureFileExtension,
  extensionFromImageFile,
  extractPureFigureTitle,
  findFigureColsLine,
  formatFigureCaption,
  formatFigureColsComment,
  formatMarkdownImagePath,
  isPathInsideDir,
  nextFigureCaptionNumber,
  parseFigureColsComment,
  parseImageWidthPct,
  parseStandaloneImageLine,
  replaceCaptionTitleInLine,
  sanitizeFigureFileStem,
  stemFromFsPath,
  updateImageWidthInLine,
} = await import("../src/utils/figureLayout.ts");
const { derivePastedFigureTitle } = await import("../src/editor/markdown/figurePaste.ts");
const { collectFigureRenameCandidates, computeFigureRenamePatch } = await import("../src/editor/markdown/figureRename.ts");
const { documentBlocks } = await import("../src/editor/word/documentBlocks.ts");
const { recognition } = await import("../src/utils/recognition.ts");

const recognitionDefaults = JSON.parse(
  readFileSync(fileURLToPath(new URL("../engine/recognition.json", import.meta.url)), "utf8"),
);

const minimalRules = {
  preset_id: "test",
  name: "test",
  recognition: recognitionDefaults,
  page: { size: "A4", orientation: "portrait", margin_top_cm: 2.5, margin_bottom_cm: 2.5, margin_left_cm: 2.5, margin_right_cm: 2.5 },
  fonts: { cn_font: "宋体", en_font: "Times New Roman", mono_font: "Consolas" },
  body: { font_size_pt: 12, color: "#000000", line_spacing: 1.5, space_after_pt: 0, first_line_indent_chars: 2, align: "justify" },
  headings: [{ level: 1, size_pt: 16, color: "#000000", bold: true, space_before_pt: 12, space_after_pt: 6, page_break_before: false }],
  heading_auto_number: false,
  table: { style: "three_line", header_bg: "#fff", header_text: "#000", stripe_bg: "#fff", border_color: "#000", font_size_pt: 10.5, full_width: true },
  blockquote: { border_color: "#999", bg: "#fff", text_color: "#333", italic: false },
  header_footer: { show_header: false, header_text: "", show_footer: false, footer_text: "", show_page_number: false, page_number_format: "simple", different_first_page: false },
  image: { max_width_pct: 90, align: "center", show_caption: true },
};

test("extractPureFigureTitle strips figure number for single figures and skips subfigures", () => {
  assert.equal(extractPureFigureTitle("图 2-1 井筒径向多层结构"), "井筒径向多层结构");
  assert.equal(extractPureFigureTitle("Fig. 3-4 Model Architecture"), "Model Architecture");
  assert.equal(extractPureFigureTitle("图神经网络模型架构"), "图神经网络模型架构");
  // Subfigures with (a)/(b) must return null to preserve `<总标题>_a_<子标题>` naming
  assert.equal(extractPureFigureTitle("图 2-7 (a) X1 井井身结构与参数"), null);
  assert.equal(extractPureFigureTitle("图 2-7 （b） X2 井井身结构与参数"), null);
  assert.equal(extractPureFigureTitle("(a) 子图"), null);
  assert.equal(extractPureFigureTitle("   "), null);
});

test("figure-cols comments parse, format, insert, update and classify as layout directives", () => {
  assert.equal(parseFigureColsComment("<!-- figure-cols: 3 -->"), 3);
  assert.equal(parseFigureColsComment("  <!-- FIGURE-COLS : 6 -->  "), 6);
  assert.equal(parseFigureColsComment("<!-- figure-cols: 0 -->"), null);
  assert.equal(parseFigureColsComment("<!-- figure-cols: 7 -->"), null);
  assert.equal(formatFigureColsComment(3), "<!-- figure-cols: 3 -->");
  assert.equal(formatFigureColsComment(9), "<!-- figure-cols: 6 -->");
  assert.equal(formatFigureColsComment(0), "<!-- figure-cols: 1 -->");

  const comments = parseHtmlComments("<!-- figure-cols: 3 -->\n<!-- regular note -->");
  assert.deepEqual(comments.map(isLayoutComment), [true, false]);

  for (const eol of ["\n", "\r\n"]) {
    const initial = EditorState.create({
      doc: `正文${eol}${eol}![图 1-1 甲](a.png)${eol}![图 1-2 乙](b.png)`,
    });
    assert.equal(findFigureColsLine(initial.doc, 3), null);

    const inserted = initial.update({
      changes: buildFigureColsChange(initial.doc, initial.doc.line(3).from, 3),
    }).state;
    assert.equal(inserted.doc.line(3).text, "<!-- figure-cols: 3 -->");
    assert.deepEqual(findFigureColsLine(inserted.doc, 4), { lineNumber: 3, cols: 3 });

    const updated = inserted.update({
      changes: buildFigureColsChange(inserted.doc, inserted.doc.line(4).from, 4),
    }).state;
    assert.equal(updated.doc.line(3).text, "<!-- figure-cols: 4 -->");
    assert.equal(updated.doc.lines, inserted.doc.lines);
  }
});

test("buildDirectionalFigureInsertion inserts placeholders left/right (updating figure-cols) and above/below", () => {
  // Right insertion on a single figure creates `<!-- figure-cols: 2 -->` and appends placeholder
  const state1 = EditorState.create({
    doc: "正文\n\n![图 2-1 井筒结构](../Figures/PNG/井筒结构.png)",
  });
  const rightIns = buildDirectionalFigureInsertion(state1.doc, 3, "right", "图 2-2 图片");
  assert.ok(rightIns);
  const state2 = state1.update({ changes: rightIns.changes }).state;
  assert.equal(state2.doc.line(3).text, "<!-- figure-cols: 2 -->");
  assert.equal(state2.doc.line(4).text, "![图 2-1 井筒结构](../Figures/PNG/井筒结构.png)");
  assert.equal(rightIns.insertedLineNumber, 5);
  assert.equal(state2.doc.line(rightIns.insertedLineNumber).text, "![图 2-2 图片]()");

  // Left insertion on the second image increments columns from 2 to 3 without touching captions
  const leftIns = buildDirectionalFigureInsertion(state2.doc, rightIns.insertedLineNumber, "left", "图 2-3 图片");
  assert.ok(leftIns);
  const state3 = state2.update({ changes: leftIns.changes }).state;
  assert.equal(state3.doc.line(3).text, "<!-- figure-cols: 3 -->");
  assert.equal(state3.doc.line(leftIns.insertedLineNumber).text, "![图 2-3 图片]()");

  // Above / below insertion creates standalone placeholder without forcing figure-cols
  const single = EditorState.create({ doc: "![图 1-1 示例](a.png)" });
  const below = buildDirectionalFigureInsertion(single.doc, 1, "below", "图 1-2 图片");
  assert.ok(below);
  const afterBelow = single.update({ changes: below.changes }).state;
  assert.equal(afterBelow.doc.line(1).text, "![图 1-1 示例](a.png)");
  assert.equal(afterBelow.doc.line(below.insertedLineNumber).text, "![图 1-2 图片]()");
  assert.equal(afterBelow.doc.toString().includes("figure-cols"), false);

  const above = buildDirectionalFigureInsertion(single.doc, 1, "above", "图 1-2 图片");
  assert.ok(above);
  const afterAbove = single.update({ changes: above.changes }).state;
  assert.equal(afterAbove.doc.line(above.insertedLineNumber).text, "![图 1-2 图片]()");
  assert.equal(afterAbove.doc.line(3).text, "![图 1-1 示例](a.png)");
});

test("placeholder image lines parse cleanly and replaceCaptionTitleInLine updates title while keeping number", () => {
  const placeholder = "![图 2-6 图片]()";
  const parsed = parseStandaloneImageLine(placeholder);
  assert.ok(parsed);
  assert.equal(parsed.caption, "图 2-6 图片");
  assert.equal(parsed.rawPath, "");
  assert.equal(
    replaceCaptionTitleInLine("![图 2-6 图片](../Figures/PNG/验证方案流程.png)", "验证方案流程"),
    "![图 2-6 验证方案流程](../Figures/PNG/验证方案流程.png)",
  );
  assert.equal(
    ensureFileExtension("D:/Thesis/Figures/井筒结构", "png"),
    "D:/Thesis/Figures/井筒结构.png",
  );
  assert.equal(
    ensureFileExtension("D:/Thesis/Figures/井筒结构.webp", "png"),
    "D:/Thesis/Figures/井筒结构.webp",
  );
  assert.equal(stemFromFsPath("D:\\Thesis\\Figures\\井筒结构.png"), "井筒结构");
});

test("image width helpers parse and update {width=...} while preserving other attributes", () => {
  assert.equal(parseImageWidthPct("65%"), 65);
  assert.equal(parseImageWidthPct("42.5%"), 42.5);
  assert.equal(parseImageWidthPct("200px"), null);
  assert.equal(parseImageWidthPct(""), null);

  assert.equal(
    updateImageWidthInLine("![图 1-1 架构](figures/arch.png)", "60%"),
    "![图 1-1 架构](figures/arch.png){width=60%}",
  );
  assert.equal(
    updateImageWidthInLine("![图 1-1 架构](figures/arch.png){#fig:arch width=40% .center}", "75%"),
    "![图 1-1 架构](figures/arch.png){#fig:arch width=75% .center}",
  );
  assert.equal(
    updateImageWidthInLine("![图 1-1 架构](figures/arch.png){#fig:arch width=75% .center}", null),
    "![图 1-1 架构](figures/arch.png){#fig:arch .center}",
  );
  assert.equal(
    updateImageWidthInLine("  ![图 1-1 架构](<figures/my arch.png>){width=50%}  ", null),
    "  ![图 1-1 架构](<figures/my arch.png>)  ",
  );
  assert.equal(updateImageWidthInLine("普通正文", "50%"), "普通正文");
});

test("figure path formatting, stem sanitization and original format extensions", () => {
  assert.equal(
    sanitizeFigureFileStem("系统/架构*概览?  "),
    "系统 架构 概览",
  );
  assert.equal(sanitizeFigureFileStem("CON"), "CON_");
  assert.equal(sanitizeFigureFileStem("..."), "");

  assert.equal(isPathInsideDir("D:/Workspace/figures/a.png", "D:/Workspace/figures"), true);
  assert.equal(isPathInsideDir("D:/Workspace/figures2/a.png", "D:/Workspace/figures"), false);

  assert.equal(
    formatMarkdownImagePath("D:\\Workspace\\Figures\\PNG\\井筒结构.png", "D:\\Workspace\\ch1\\1.1.md", ["D:\\Workspace"]),
    "../Figures/PNG/井筒结构.png",
  );
  assert.equal(
    formatMarkdownImagePath("D:\\Workspace\\ch1\\figures\\arch.svg", "D:\\Workspace\\ch1\\1.1.md", ["D:\\Workspace"]),
    "figures/arch.svg",
  );
  assert.equal(
    formatMarkdownImagePath("E:\\External\\figs\\arch.webp", "D:\\Workspace\\ch1\\1.1.md", ["D:\\Workspace"]),
    "E:/External/figs/arch.webp",
  );

  assert.equal(extensionFromImageFile("diagram.jpeg", "image/png"), "jpeg");
  assert.equal(extensionFromImageFile("vector.SVG", "image/svg+xml"), "svg");
  assert.equal(extensionFromImageFile("scan.tif", "image/tiff"), "tif");
  assert.equal(extensionFromImageFile("clip", "image/webp"), "webp");
  assert.equal(extensionFromImageFile("clip", "image/avif"), "avif");
  assert.equal(extensionFromImageFile("clip", ""), "png");
});

test("caption numbering, pasted figure lines, title derivation and rename patches", () => {
  assert.equal(nextFigureCaptionNumber("", "D:/Thesis/2.3_method.md"), "2-1");
  assert.equal(
    nextFigureCaptionNumber("![图 2-1 (a) 左侧](a.png)\n![图 2-1 (b) 右侧](b.png)", "D:/Thesis/2.3_method.md"),
    "2-2",
  );
  assert.equal(
    nextFigureCaptionNumber("![图 3-4 实验结果](r.png)", "D:/Thesis/1.1_intro.md"),
    "3-5",
  );

  const caption = formatFigureCaption("2-2", "系统框架");
  assert.equal(caption, "图 2-2 系统框架");
  assert.equal(
    buildPastedFigureLine({ caption, imagePath: "../Figures/PNG/系统框架.png", widthSpec: "70%" }),
    "![图 2-2 系统框架](../Figures/PNG/系统框架.png){width=70%}",
  );

  assert.equal(derivePastedFigureTitle("image.png", "图片"), "图片");
  assert.equal(derivePastedFigureTitle("Screenshot 2.png", "图片"), "图片");
  assert.equal(derivePastedFigureTitle("井筒径向多层结构.png", "图片"), "井筒径向多层结构");

  const line = "![图 1-1 新名称](../Figures/PNG/旧名称.png){width=60%}";
  const patch = computeFigureRenamePatch(line, "../Figures/PNG/新名称.png");
  assert.ok(patch);
  const patched = line.slice(0, patch.from) + patch.insert + line.slice(patch.to);
  assert.equal(patched, "![图 1-1 新名称](../Figures/PNG/新名称.png){width=60%}");
  assert.equal(computeFigureRenamePatch(patched, "../Figures/PNG/新名称.png"), null);
});

test("documentBlocks honors figure-cols on (a)/(b) groups, adjacent standalone images, and placeholders", () => {
  const provider = {
    createSyntax(config, source) {
      return recognition(config, source);
    },
  };

  const md = [
    "<!-- figure-cols: 3 -->",
    "![图 1-1 (a) 甲](a.png)",
    "![图 1-1 (b) 乙](b.png)",
    "![图 1-1 (c) 丙](c.png)",
    "![图 1-1 三列子图]",
    "",
    "<!-- figure-cols: 2 -->",
    "![图 1-2 第一张](d.png)",
    "![图 1-3 图片]()",
    "",
    "![图 1-4 独立图](g.png)",
  ].join("\n");

  const blocks = documentBlocks(md, minimalRules, provider);
  assert.equal(blocks.length, 3);

  assert.equal(blocks[0].kind, "figure_group");
  assert.equal(blocks[0].columns, 3);
  assert.equal(blocks[0].images.length, 3);
  assert.ok(blocks[0].total);

  assert.equal(blocks[1].kind, "figure_group");
  assert.equal(blocks[1].columns, 2);
  assert.equal(blocks[1].images.length, 2);
  assert.equal(blocks[1].images[1].rawPath, "");

  assert.equal(blocks[2].kind, "image");
});

test("collectFigureRenameCandidates only triggers on in-place single-figure caption edits", () => {
  const baseDoc = [
    "正文段落",
    "",
    "![图 3-1 (a) 带压井占比](../Figures/PNG/stat_a.png){width=48%}",
    "",
    "![图 3-1 (b) 位置占比](../Figures/PNG/stat_b.png){width=48%}",
    "",
    "![图 3-1 统计结果]",
    "",
    "![图 3-2 典型压力曲线](../Figures/PNG/curve.png){width=95%}",
  ].join("\n");
  const state = EditorState.create({ doc: baseDoc });

  // 1) Inserting a placeholder above 图 3-2 must NOT rename 图 3-2.
  const insertAbove = buildDirectionalFigureInsertion(state.doc, 9, "above", "图 3-3 图片");
  assert.ok(insertAbove);
  const trAbove = state.update({ changes: insertAbove.changes });
  assert.deepEqual(collectFigureRenameCandidates(state.doc, trAbove.state.doc, trAbove.changes), []);

  // 2) Resizing {width=95%} -> {width=80%} must NOT rename 图 3-2.
  const line9 = state.doc.line(9);
  const resized = updateImageWidthInLine(line9.text, "80%");
  const trResize = state.update({ changes: { from: line9.from, to: line9.to, insert: resized } });
  assert.deepEqual(collectFigureRenameCandidates(state.doc, trResize.state.doc, trResize.changes), []);

  // 3) Replacing image path without changing caption must NOT rename.
  const oldPathStart = line9.text.indexOf("../Figures/PNG/curve.png");
  const trPath = state.update({
    changes: {
      from: line9.from + oldPathStart,
      to: line9.from + oldPathStart + "../Figures/PNG/curve.png".length,
      insert: "../Figures/PNG/other.png",
    },
  });
  assert.deepEqual(collectFigureRenameCandidates(state.doc, trPath.state.doc, trPath.changes), []);

  // 4) Deleting/editing text on line above must NOT rename 图 3-2.
  const trPrevLine = state.update({ changes: { from: state.doc.line(8).from, to: state.doc.line(8).to, insert: "插入一行说明" } });
  assert.deepEqual(collectFigureRenameCandidates(state.doc, trPrevLine.state.doc, trPrevLine.changes), []);

  // 5) Editing caption of a subfigure `(a)` must NOT rename.
  const line3 = state.doc.line(3);
  const oldSub = "带压井占比";
  const subPos = line3.from + line3.text.indexOf(oldSub);
  const trSub = state.update({ changes: { from: subPos, to: subPos + oldSub.length, insert: "新子标题" } });
  assert.deepEqual(collectFigureRenameCandidates(state.doc, trSub.state.doc, trSub.changes), []);

  // 6) Editing caption of single figure 图 3-2 (typing, deleting, or inline full-line replace) MUST trigger.
  const oldTitle = "典型压力曲线";
  const titlePos = line9.from + line9.text.indexOf(oldTitle);
  const trEdit = state.update({ changes: { from: titlePos, to: titlePos + oldTitle.length, insert: "新诊断曲线" } });
  assert.deepEqual(collectFigureRenameCandidates(state.doc, trEdit.state.doc, trEdit.changes), [
    { lineFrom: line9.from, rawPath: "../Figures/PNG/curve.png", initialCaption: "图 3-2 典型压力曲线" },
  ]);

  // Deleting last character of caption
  const trDel = state.update({ changes: { from: titlePos + oldTitle.length - 1, to: titlePos + oldTitle.length } });
  assert.deepEqual(collectFigureRenameCandidates(state.doc, trDel.state.doc, trDel.changes), [
    { lineFrom: line9.from, rawPath: "../Figures/PNG/curve.png", initialCaption: "图 3-2 典型压力曲线" },
  ]);

  // Full-line caption replace (same rawPath)
  const trFull = state.update({
    changes: {
      from: line9.from,
      to: line9.to,
      insert: "![图 3-2 全行修改曲线](../Figures/PNG/curve.png){width=95%}",
    },
  });
  assert.deepEqual(collectFigureRenameCandidates(state.doc, trFull.state.doc, trFull.changes), [
    { lineFrom: line9.from, rawPath: "../Figures/PNG/curve.png", initialCaption: "图 3-2 典型压力曲线" },
  ]);
});

test("buildDirectionalFigureInsertion above/below on subfigure panels keeps the group intact", () => {
  const provider = {
    createSyntax(config, source) {
      return recognition(config, source);
    },
  };
  const doc = [
    "正文",
    "",
    "![图 3-1 (a) 带压井占比](a.png){width=48%}",
    "",
    "![图 3-1 (b) 位置占比](b.png){width=48%}",
    "",
    "![图 3-1 统计结果]",
    "",
    "后续正文",
  ].join("\n");
  const st = EditorState.create({ doc });

  // Above on panel (b) (line 5) inserts before panel (a) (line 3), never splitting (a)/(b).
  const insAbove = buildDirectionalFigureInsertion(st.doc, 5, "above", "图 3-2 图片");
  assert.ok(insAbove);
  const afterAbove = st.update({ changes: insAbove.changes }).state;
  assert.equal(insAbove.insertedLineNumber, 3);
  assert.equal(afterAbove.doc.line(3).text, "![图 3-2 图片]()");
  const blocksAbove = documentBlocks(afterAbove.doc.toString(), minimalRules, provider);
  const groupAbove = blocksAbove.find((b) => b.kind === "figure_group");
  assert.ok(groupAbove);
  assert.equal(groupAbove.images.length, 2);
  assert.equal(groupAbove.total?.text, "图3-1 统计结果");

  // Below on panel (a) (line 3) inserts after total caption (line 7).
  const insBelow = buildDirectionalFigureInsertion(st.doc, 3, "below", "图 3-2 图片");
  assert.ok(insBelow);
  const afterBelow = st.update({ changes: insBelow.changes }).state;
  assert.equal(insBelow.insertedLineNumber, 9);
  assert.equal(afterBelow.doc.line(9).text, "![图 3-2 图片]()");
  const blocksBelow = documentBlocks(afterBelow.doc.toString(), minimalRules, provider);
  const groupBelow = blocksBelow.find((b) => b.kind === "figure_group");
  assert.ok(groupBelow);
  assert.equal(groupBelow.images.length, 2);
  assert.equal(groupBelow.total?.text, "图3-1 统计结果");
});

test("buildFigureDeletion removes standalone or grouped image lines and maintains figure-cols", () => {
  // 1) Standalone figure surrounded by blank lines collapses one blank line
  const single = EditorState.create({
    doc: "上文\n\n![图 1-1 示例](a.png)\n\n下文",
  });
  const singleDel = buildFigureDeletion(single.doc, 3);
  assert.ok(singleDel);
  assert.equal(single.update({ changes: singleDel }).state.doc.toString(), "上文\n\n下文");

  // 2) Only line in document
  const only = EditorState.create({ doc: "![图 1-1 唯一](a.png)" });
  const onlyDel = buildFigureDeletion(only.doc, 1);
  assert.ok(onlyDel);
  assert.equal(only.update({ changes: onlyDel }).state.doc.toString(), "");

  // 3) Last line preceded by blank line
  const tail = EditorState.create({ doc: "上文\n\n![图 1-1 末尾](a.png)" });
  const tailDel = buildFigureDeletion(tail.doc, 3);
  assert.ok(tailDel);
  assert.equal(tail.update({ changes: tailDel }).state.doc.toString(), "上文");

  // 4) Deleting one image from a 2-col group removes the figure-cols comment
  const twoCol = EditorState.create({
    doc: "正文\n\n<!-- figure-cols: 2 -->\n![图 1-1 甲](a.png)\n![图 1-2 乙](b.png)",
  });
  const delFirst = buildFigureDeletion(twoCol.doc, 4);
  assert.ok(delFirst);
  assert.equal(twoCol.update({ changes: delFirst }).state.doc.toString(), "正文\n\n![图 1-2 乙](b.png)");
  const delLast = buildFigureDeletion(twoCol.doc, 5);
  assert.ok(delLast);
  assert.equal(twoCol.update({ changes: delLast }).state.doc.toString(), "正文\n\n![图 1-1 甲](a.png)");

  // 5) Deleting middle image from a 3-col group decrements figure-cols to 2
  const threeCol = EditorState.create({
    doc: "<!-- figure-cols: 3 -->\n![图 1-1 甲](a.png)\n![图 1-2 乙](b.png)\n![图 1-3 丙](c.png)",
  });
  const delMid = buildFigureDeletion(threeCol.doc, 3);
  assert.ok(delMid);
  assert.equal(
    threeCol.update({ changes: delMid }).state.doc.toString(),
    "<!-- figure-cols: 2 -->\n![图 1-1 甲](a.png)\n![图 1-3 丙](c.png)",
  );

  // 6) Non-image line returns null
  assert.equal(buildFigureDeletion(single.doc, 1), null);
});
