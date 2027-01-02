import assert from "node:assert/strict";
import { test } from "node:test";
import {
  collectPreviewStats,
  countPreviewBlocks,
  getPreviewStats,
  publishPreviewStats,
  subscribePreviewStats,
  updatePreviewErrorStats,
} from "../src/utils/previewStats.ts";

test("collectPreviewStats aggregates counts and 1-based navigable items for images, tables, formulas, pages and errors", () => {
  const blocks = [
    { kind: "heading", text: "实验结果", lineStart: 0, lineEnd: 0 },
    { kind: "p", text: "正文测试 Hello world", lineStart: 2, lineEnd: 2 },
    {
      kind: "image",
      caption: "图 1-1 系统架构",
      alt: "图 1-1 系统架构",
      rawPath: "fig/arch.png",
      lineStart: 4,
      lineEnd: 4,
    },
    {
      kind: "figure_group",
      lineStart: 6,
      lineEnd: 8,
      total: { text: "图 1-2 对比实验", line: 8 },
      images: [
        { caption: "(a) 基线", alt: "基线", rawPath: "fig/a.png", lineStart: 6, lineEnd: 6 },
        { caption: "(b) 改进", alt: "改进", rawPath: "fig/b.png", lineStart: 7, lineEnd: 7 },
      ],
    },
    { kind: "table_caption", text: "表 1-1 性能指标", lineStart: 10, lineEnd: 10 },
    {
      kind: "table",
      headers: ["模型", "延迟", "吞吐"],
      rows: [["Pagella", "12ms", "500"]],
      headerLine: 11,
      lineStart: 11,
      lineEnd: 13,
    },
    {
      kind: "table",
      headers: ["键", "值"],
      rows: [["a", "1"]],
      headerLine: 15,
      lineStart: 15,
      lineEnd: 17,
    },
    {
      kind: "math_block",
      expr: "E = mc^2 \\tag{1-1}",
      lineStart: 19,
      lineEnd: 21,
    },
    {
      kind: "math_block",
      expr: "\\sum_{i=1}^n x_i",
      lineStart: 23,
      lineEnd: 23,
    },
  ];

  const pageItems = [
    { id: "page:1", label: "第 1 页", detail: "实验结果", line: 1, from: 0 },
    { id: "page:2", label: "第 2 页", detail: "表 1-1 性能指标", line: 11, from: 120 },
  ];
  const errorItems = [
    {
      id: "syntax:unclosed-bold:2:10:12:0",
      label: "粗体标记未闭合",
      detail: "**",
      line: 2,
      from: 10,
      to: 12,
      kind: "syntax",
    },
  ];

  const stats = collectPreviewStats(blocks, {
    pages: 2,
    pageItems,
    errorItems,
    hasDocument: true,
  });

  assert.equal(stats.pages, 2);
  assert.equal(stats.images, 3);
  assert.equal(stats.tables, 2);
  assert.equal(stats.formulas, 2);
  assert.equal(stats.errors, 1);
  assert.equal(stats.hasDocument, true);

  // Backward-compatible countPreviewBlocks matches counts
  const legacyCounts = countPreviewBlocks(blocks);
  assert.deepEqual(legacyCounts, {
    words: stats.words,
    images: stats.images,
    tables: stats.tables,
    formulas: stats.formulas,
  });

  // Images items (1-based lines)
  assert.equal(stats.items.images.length, 3);
  assert.equal(stats.items.images[0].label, "图 1-1 系统架构");
  assert.equal(stats.items.images[0].line, 5);
  assert.equal(stats.items.images[1].label, "(a) 基线");
  assert.equal(stats.items.images[1].detail, "图 1-2 对比实验");
  assert.equal(stats.items.images[1].line, 7);
  assert.equal(stats.items.images[2].line, 8);

  // Tables items (first uses table_caption, second falls back to header summary)
  assert.equal(stats.items.tables.length, 2);
  assert.equal(stats.items.tables[0].label, "表 1-1 性能指标");
  assert.equal(stats.items.tables[0].detail, "模型 / 延迟 / 吞吐");
  assert.equal(stats.items.tables[0].line, 12);
  assert.equal(stats.items.tables[1].label, "键 / 值");
  assert.equal(stats.items.tables[1].line, 16);

  // Formulas items (first uses \tag, second uses compact expression)
  assert.equal(stats.items.formulas.length, 2);
  assert.equal(stats.items.formulas[0].label, "(1-1)");
  assert.equal(stats.items.formulas[0].detail, "E = mc^2");
  assert.equal(stats.items.formulas[0].line, 20);
  assert.equal(stats.items.formulas[1].label, "\\sum_{i=1}^n x_i");
  assert.equal(stats.items.formulas[1].line, 24);

  // Pages & errors items
  assert.deepEqual(stats.items.pages, pageItems);
  assert.deepEqual(stats.items.errors, errorItems);
});

test("publishPreviewStats preserves error stats for legacy callers and updatePreviewErrorStats updates live", () => {
  const snapshots = [];
  const unsub = subscribePreviewStats((stats) => {
    snapshots.push(stats);
  });

  try {
    // Reset clean state
    publishPreviewStats({
      pages: 0,
      words: 0,
      images: 0,
      tables: 0,
      formulas: 0,
      hasDocument: false,
    });

    const errA = {
      id: "forbidden:1",
      label: "包含违禁词「大概」",
      detail: "大概",
      line: 3,
      from: 20,
      to: 22,
      kind: "forbidden",
    };
    updatePreviewErrorStats([errA]);
    assert.equal(getPreviewStats().errors, 1);
    assert.deepEqual(getPreviewStats().items.errors, [errA]);

    // Legacy caller without errors/items must preserve current errors
    publishPreviewStats({
      pages: 1,
      words: 42,
      images: 1,
      tables: 0,
      formulas: 1,
      hasDocument: true,
    });
    assert.equal(getPreviewStats().pages, 1);
    assert.equal(getPreviewStats().words, 42);
    assert.equal(getPreviewStats().errors, 1);
    assert.deepEqual(getPreviewStats().items.errors, [errA]);

    // Identical error update should not trigger duplicate notifications
    const beforeCount = snapshots.length;
    updatePreviewErrorStats([errA]);
    assert.equal(snapshots.length, beforeCount);

    // Clearing errors drops count to 0
    updatePreviewErrorStats([]);
    assert.equal(getPreviewStats().errors, 0);
    assert.deepEqual(getPreviewStats().items.errors, []);

    // Closing document resets everything
    updatePreviewErrorStats([errA]);
    publishPreviewStats({
      pages: 0,
      words: 0,
      images: 0,
      tables: 0,
      formulas: 0,
      hasDocument: false,
    });
    assert.equal(getPreviewStats().hasDocument, false);
    assert.equal(getPreviewStats().errors, 0);
    assert.deepEqual(getPreviewStats().items.errors, []);
  } finally {
    unsub();
    publishPreviewStats({
      pages: 0,
      words: 0,
      images: 0,
      tables: 0,
      formulas: 0,
      hasDocument: false,
    });
  }
});
