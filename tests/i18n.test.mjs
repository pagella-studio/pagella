import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import {
  MESSAGES,
  defineLocalizedGetter,
  detectSystemLocale,
  formatMessage,
  getLocale,
  getLocaleMode,
  localize,
  normalizeLocaleMode,
  resolveLocale,
  setLocaleMode,
  subscribeLocale,
  t,
  tFor,
  translateBackendMessage,
} from "../src/i18n/index.ts";
import { getAppChangelog } from "../src/changelog.ts";
import { getMathCompletions } from "../src/utils/mathCompletions.ts";

const CJK_RE = /[\u4e00-\u9fff]/;

// Intentional Chinese text allowed in English catalog:
// - Native language option label
// - Reserved literal Chinese keyword "节" mentioned in validation guidance
// - Bilingual search keywords so Chinese queries still find settings in English UI
const EN_CJK_ALLOWLIST = new Set([
  "lang.zhCN",
  "editor.recognition.errLabelsDup",
]);

function extractPlaceholders(template) {
  return Array.from(template.matchAll(/\{([a-zA-Z0-9_]+)\}/g), (m) => m[1]).sort();
}

test("zh-CN and en catalogs have identical keys and non-empty values", () => {
  const zhKeys = Object.keys(MESSAGES["zh-CN"]).sort();
  const enKeys = Object.keys(MESSAGES.en).sort();
  assert.ok(zhKeys.length > 300, `expected >300 i18n keys, got ${zhKeys.length}`);
  assert.deepEqual(enKeys, zhKeys);

  for (const key of zhKeys) {
    assert.ok(MESSAGES["zh-CN"][key].trim().length > 0, `zh-CN key "${key}" is empty`);
    assert.ok(MESSAGES.en[key].trim().length > 0, `en key "${key}" is empty`);
  }
});

test("zh-CN and en catalogs have identical interpolation placeholders for every key", () => {
  for (const key of Object.keys(MESSAGES["zh-CN"])) {
    const zhPh = extractPlaceholders(MESSAGES["zh-CN"][key]);
    const enPh = extractPlaceholders(MESSAGES.en[key]);
    assert.deepEqual(
      enPh,
      zhPh,
      `placeholder mismatch on key "${key}": zh=${JSON.stringify(zhPh)} en=${JSON.stringify(enPh)}`,
    );
  }
});

test("en catalog contains no accidental CJK characters outside explicit allowlist", () => {
  const offenders = [];
  for (const [key, value] of Object.entries(MESSAGES.en)) {
    if (EN_CJK_ALLOWLIST.has(key)) continue;
    if (key.endsWith("Keywords") || key.endsWith("keywords")) continue;
    if (CJK_RE.test(value)) offenders.push(`${key}: ${value}`);
  }
  assert.deepEqual(offenders, []);
});

test("locale normalization, system detection, and resolution handle all edge cases", () => {
  assert.equal(normalizeLocaleMode("system"), "system");
  assert.equal(normalizeLocaleMode("zh-CN"), "zh-CN");
  assert.equal(normalizeLocaleMode("en"), "en");
  assert.equal(normalizeLocaleMode("en-US"), "en");
  assert.equal(normalizeLocaleMode("zh-TW"), "zh-CN");
  assert.equal(normalizeLocaleMode("invalid"), "system");
  assert.equal(normalizeLocaleMode(undefined), "system");

  assert.equal(detectSystemLocale(["zh-CN", "en-US"]), "zh-CN");
  assert.equal(detectSystemLocale(["zh-Hant-TW"]), "zh-CN");
  assert.equal(detectSystemLocale(["en-US", "zh-CN"]), "en");
  assert.equal(detectSystemLocale(["en-GB"]), "en");
  assert.equal(detectSystemLocale(["fr-FR", "de-DE"]), "en");
  assert.equal(detectSystemLocale([]), "zh-CN");

  assert.equal(resolveLocale("zh-CN", ["en-US"]), "zh-CN");
  assert.equal(resolveLocale("en", ["zh-CN"]), "en");
  assert.equal(resolveLocale("system", ["en-US"]), "en");
  assert.equal(resolveLocale("system", ["zh-CN"]), "zh-CN");
});

test("formatMessage interpolates parameters and preserves unknown placeholders", () => {
  assert.equal(
    formatMessage("Exported {count} file(s) to {path}", { count: 3, path: "out.docx" }),
    "Exported 3 file(s) to out.docx",
  );
  assert.equal(formatMessage("Keep {unknown}", { other: 1 }), "Keep {unknown}");
});

test("reactive locale store updates live getters and notifies subscribers", () => {
  const prevMode = getLocaleMode();
  let notifications = 0;
  const unsub = subscribeLocale(() => {
    notifications += 1;
  });

  try {
    setLocaleMode("zh-CN");
    const obj = { label: "" };
    defineLocalizedGetter(obj, "label", () => t("common.save"));
    assert.equal(getLocale(), "zh-CN");
    assert.equal(obj.label, "保存");
    assert.equal(localize("中", "EN"), "中");

    const before = notifications;
    setLocaleMode("en");
    assert.equal(getLocale(), "en");
    assert.equal(obj.label, "Save");
    assert.equal(localize("中", "EN"), "EN");
    assert.equal(tFor("zh-CN", "common.save"), "保存");
    assert.equal(tFor("en", "common.save"), "Save");
    assert.ok(notifications > before);
  } finally {
    unsub();
    setLocaleMode(prevMode);
  }
});

test("translateBackendMessage translates Rust, Git, and updater messages in English mode only", () => {
  const sample = "找不到 Git。请安装 Git 并确认 git 命令已加入 PATH，然后重启应用。";
  assert.equal(translateBackendMessage(sample, "zh-CN"), sample);
  assert.ok(!CJK_RE.test(translateBackendMessage(sample, "en")));

  assert.equal(
    translateBackendMessage("正在获取 v1.2.3 安装包信息…", "en"),
    "Fetching installer info for v1.2.3…",
  );
  assert.equal(
    translateBackendMessage("文件已存在: demo.md", "en"),
    "File already exists: demo.md",
  );
  assert.equal(
    translateBackendMessage("已抓取 origin", "en"),
    "Fetched origin",
  );
  assert.equal(
    translateBackendMessage("拉取已完成，推送失败。远程分支不存在，请检查分支名或发布当前分支", "en"),
    "Pull succeeded, but push failed. Remote branch does not exist. Check the branch name or publish the current branch.",
  );
});

test("changelog, core plugin metadata, and math completions are fully translated in English", () => {
  const enChangelog = getAppChangelog("en");
  assert.ok(enChangelog.length > 0);
  for (const entry of enChangelog) {
    assert.ok(!CJK_RE.test(entry.title), `CJK in changelog title: ${entry.title}`);
    assert.ok(!CJK_RE.test(entry.summary), `CJK in changelog summary: ${entry.summary}`);
    for (const item of entry.items) {
      assert.ok(!CJK_RE.test(item.text), `CJK in changelog item: ${item.text}`);
    }
  }

  const builtinSource = fs.readFileSync(
    new URL("../src/plugins/builtinPlugins.ts", import.meta.url),
    "utf8",
  );
  const coreKeys = Array.from(
    builtinSource.matchAll(/id:\s*CORE_PLUGIN_IDS\.([A-Z0-9_]+)/g),
    (m) => m[1],
  );
  const declaredKeys = [...builtinSource.matchAll(/^  ([A-Z0-9_]+): /gm)].map(match => match[1]);
  assert.ok(declaredKeys.length > 0);
  assert.deepEqual([...coreKeys].sort(), declaredKeys.sort(), "every core plugin must have metadata");
  assert.ok(!coreKeys.includes("MARKDOWN_EDITOR") && !coreKeys.includes("MORD"),
    "native document surfaces must not appear in the plugin catalog");
  const enStart = builtinSource.indexOf("const CORE_PLUGINS_EN");
  assert.ok(enStart > 0, "expected CORE_PLUGINS_EN table in builtinPlugins.ts");
  const enBlock = builtinSource.slice(enStart);
  for (const key of coreKeys) {
    assert.ok(enBlock.includes(`[CORE_PLUGIN_IDS.${key}]`), `missing English metadata for ${key} in CORE_PLUGINS_EN`);
  }
  assert.ok(!CJK_RE.test(enBlock), "unexpected CJK text inside CORE_PLUGINS_EN");

  const enMath = getMathCompletions("en");
  assert.ok(enMath.length > 50);
  for (const item of enMath) {
    assert.ok(!CJK_RE.test(item.detail || ""), `CJK in math completion detail: ${item.label} -> ${item.detail}`);
  }
});

test("tooltips rail selector is locale-independent", () => {
  const railSource = fs.readFileSync(
    new URL("../src/components/ActivityRail.tsx", import.meta.url),
    "utf8",
  );
  const tooltipSource = fs.readFileSync(
    new URL("../src/utils/tooltips.ts", import.meta.url),
    "utf8",
  );
  assert.ok(railSource.includes('data-activity-rail="true"'));
  assert.ok(tooltipSource.includes('[data-activity-rail="true"]'));
});
