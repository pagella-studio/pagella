import { sharedTheme } from "./sharedTheme";
import React, { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Compartment, EditorState, type Extension, RangeSetBuilder, type Text, Transaction } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab, redoDepth, undoDepth } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, bracketMatching, syntaxHighlighting } from "@codemirror/language";
import {
  SearchQuery,
  highlightSelectionMatches,
  searchKeymap,
  setSearchQuery,
} from "@codemirror/search";
import {
  acceptCompletion,
  autocompletion,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { tags } from "@lezer/highlight";
import { markdownTables, TableStyle, TableTheme } from "codemirror-markdown-tables";
import { markdownMathExtension } from "../../utils/markdownMath";
import { findHighlightSpans } from "../../utils/markdownHighlight";
import { editorDocumentPath } from "../../documents/editorDocumentPath";
import {
  cancelEditorReview,
  editorReviewExtension,
  editorTableModeEffect,
  registerEditorReviewCompartment,
  setEditorTableMode,
  unregisterEditorReviewCompartment,
} from "./editorReview";
import { clearInlineDiff, inlineDiffExtension } from "../../plugins/editorDiff/inlineDiffExtension";
import { jumpHighlightExtension } from "./jumpHighlight";
import { useLocale } from "../../i18n";

interface MarkdownCodeEditorProps {
  tabKey?: string;
  value: string;
  fontSize: number;
  showLineNumbers: boolean;
  sourceMode?: boolean;
  centerCaretOnInput?: boolean;
  caretAnchorPercent?: number;
  bgColor?: string;
  editorViewRef?: React.MutableRefObject<EditorView | null>;
  onEditorViewChange?: (view: EditorView | null) => void;
  documentRoot?: Document;
  extraExtensions?: Extension[];
  onChange: (next: string) => void;
  onCursorLineChange?: (lineIdx: number) => void;
  onHistoryChange?: (state: { canUndo: boolean; canRedo: boolean }) => void;
  onSave?: () => void;
  completionSources?: CompletionSource[];
  docPath?: string;
  startInBody?: boolean;
}

// Keep navigation and occurrence selection available independently of search UI.
const EDITOR_NAVIGATION_KEYMAP = searchKeymap.filter(
  (binding) =>
    binding.key !== "Mod-f" &&
    binding.key !== "F3" &&
    binding.key !== "Mod-g" &&
    binding.key !== "Escape"
);

const ZH_CM_PHRASES: Record<string, string> = {
  Find: "查找",
  Replace: "替换",
  next: "下一个",
  previous: "上一个",
  all: "全部",
  "match case": "区分大小写",
  "by word": "全词匹配",
  regexp: "正则",
  replace: "替换",
  "replace all": "全部替换",
  close: "关闭",
  "current match": "当前匹配",
  "replaced $ matches": "已替换 $ 处",
  "replaced match on line $": "已替换第 $ 行匹配项",
  "on line": "位于第",
};

/** Editor typography: Fira Code for Latin/symbols + regular Microsoft YaHei for Chinese. */
const IDE_FONT_FAMILY =
  "'Fira Code', 'Microsoft YaHei', Consolas, 'Courier New', monospace";
const IDE_FONT_LIGATURES =
  "'cv01', 'cv02', 'cv06', 'ss01', 'ss03', 'ss04', 'cv16', 'cv31', 'cv30', 'cv28'";

/**
 * Match the interactive Markdown table widget to the surrounding editor.
 * Theme values use CSS variables (instead of the package's separate dark
 * theme) so the table follows the app's `.dark` class just like the rest of
 * the CodeMirror UI.
 *
 * `patches/codemirror-markdown-tables@1.0.1.patch` keeps unformatted tables
 * visible without rewriting the file as soon as it opens; alignment is written
 * only after an actual document edit.
 */
const RAW_TABLES: Extension = [];
const MD_TABLE_EXTENSION = markdownTables({
  theme: TableTheme.light.with({
    "--tbl-theme-row-background": "var(--cm-bg)",
    "--tbl-theme-header-row-background": "var(--cm-table-header-bg)",
    "--tbl-theme-even-row-background": "var(--cm-bg)",
    "--tbl-theme-odd-row-background": "var(--cm-bg)",
    "--tbl-theme-border-color": "var(--cm-table-border)",
    "--tbl-theme-border-hover-color": "var(--cm-table-border-hover)",
    "--tbl-theme-border-active-color": "var(--cm-table-border-active)",
    "--tbl-theme-outline-color": "var(--cm-table-accent)",
    "--tbl-theme-text-color": "var(--cm-fg)",
    "--tbl-theme-menu-border-color": "var(--cm-table-border)",
    "--tbl-theme-menu-background": "var(--surface-0)",
    "--tbl-theme-menu-hover-background": "var(--surface-2)",
    "--tbl-theme-menu-text-color": "var(--text-primary)",
    "--tbl-theme-menu-hover-text-color": "var(--text-primary)",
    "--tbl-theme-select-all-focus-overlay": "var(--cm-table-selection)",
    "--tbl-theme-select-all-blur-overlay": "var(--cm-table-selection-blur)",
  }),
  style: TableStyle.default.with({
    "--tbl-style-font-family": IDE_FONT_FAMILY,
    "--tbl-style-font-size": "inherit",
    "--tbl-style-menu-font-family": "'Inter', 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif",
    "--tbl-style-menu-font-size": "12px",
    "--tbl-style-default-header-alignment": "left",
  }),
  selectionType: "codemirror",
  handlePosition: "inside",
  lineWrapping: "wrap",
  extensions: [keymap.of(defaultKeymap)],
  globalKeyBindings: [...historyKeymap],
});

/** Foreground-only Markdown highlight style (no background fill blocks). */
const mdHighlightStyle = HighlightStyle.define([
  { tag: tags.processingInstruction, color: "var(--cm-meta)" },
  { tag: tags.meta, color: "var(--cm-meta)" },
  { tag: tags.contentSeparator, color: "var(--cm-meta)" },
  { tag: tags.comment, color: "var(--cm-comment)", fontStyle: "italic" },
  // Put headings AFTER processingInstruction so leading '###' hashes inherit the heading color
  { tag: [tags.heading, tags.heading1, tags.heading2, tags.heading3, tags.heading4, tags.heading5, tags.heading6], color: "var(--cm-heading)", fontWeight: "700" },
  { tag: tags.strong, color: "var(--cm-strong)", fontWeight: "700" },
  { tag: tags.emphasis, color: "var(--cm-emphasis)", fontStyle: "italic" },
  { tag: tags.quote, color: "var(--cm-quote)" },
  { tag: tags.link, color: "var(--cm-link)" },
  { tag: tags.url, color: "var(--cm-url)", textDecoration: "underline" },
  { tag: tags.monospace, color: "var(--cm-code)" },
  { tag: tags.list, color: "var(--cm-list)" },
]);

/**
 * Token-level LaTeX math foreground syntax highlighter ($...$ and $$...$$):
 * - $, $$: muted gray
 * - \frac, \mathrm, \text, \sqrt, \tag, ...: teal (#56b6c2)
 * - \partial, \rho_g, Greek & symbol commands: coral red (#e06c75)
 * - \mathrm{d} argument: warm gold (#e5c07b)
 * - {}, (): neutral light silver (#abb2bf)
 * - numbers & \%: warm orange (#d88c5a)
 * - operators (+, -, =): muted gray (#8b949e)
 * - plain variables (v_g, t, z, A): neutral light gray (#cccccc)
 */
const mathDelimMark = Decoration.mark({ class: "cm-math-delim" });
const mathCmdMark = Decoration.mark({ class: "cm-math-cmd" });
const mathSymMark = Decoration.mark({ class: "cm-math-sym" });
const mathArgMark = Decoration.mark({ class: "cm-math-arg" });
const mathBraceMark = Decoration.mark({ class: "cm-math-brace" });
const mathNumMark = Decoration.mark({ class: "cm-math-num" });
const mathOpMark = Decoration.mark({ class: "cm-math-op" });
const mathVarMark = Decoration.mark({ class: "cm-math-var" });

/**
 * Syntax highlighter for color-mask tags (`<mark style="background-color: #HEX">...</mark>`
 * and `==...==`) in Source mode, matching the token palette used for LaTeX math.
 */
const highlightTagHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    wasLive: boolean;
    constructor(view: EditorView) {
      this.wasLive = view.dom.classList.contains("pg-live");
      this.decorations = this.build(view);
    }
    update(update: ViewUpdate) {
      const isLive = update.view.dom.classList.contains("pg-live");
      if (update.docChanged || update.viewportChanged || isLive !== this.wasLive) {
        this.wasLive = isLive;
        this.decorations = this.build(update.view);
      }
    }
    build(view: EditorView): DecorationSet {
      // Live Preview hides these tags entirely; only highlight them in Source mode.
      if (view.dom.classList.contains("pg-live")) return Decoration.none;
      const ranges: Array<{ from: number; to: number; deco: Decoration }> = [];
      const { doc } = view.state;
      for (const { from: vFrom, to: vTo } of view.visibleRanges) {
        for (let pos = vFrom; pos <= vTo; ) {
          const line = doc.lineAt(pos);
          if (line.text.includes("==") || line.text.toLowerCase().includes("<mark")) {
            for (const hl of findHighlightSpans(line.text, line.from)) {
              const openText = doc.sliceString(hl.from, hl.openEnd);
              const closeText = doc.sliceString(hl.closeStart, hl.to);
              if (openText === "==") {
                ranges.push({ from: hl.from, to: hl.openEnd, deco: mathDelimMark });
                ranges.push({ from: hl.closeStart, to: hl.to, deco: mathDelimMark });
              } else {
                // `<`, tag name `mark`, `style`, quoted value with color underline, `>`
                ranges.push({ from: hl.from, to: hl.from + 1, deco: mathBraceMark });
                const tagMatch = /^mark\b/i.exec(openText.slice(1));
                if (tagMatch) {
                  ranges.push({ from: hl.from + 1, to: hl.from + 1 + tagMatch[0].length, deco: mathSymMark });
                }
                const attrMatch = /\b(style)\s*(=)\s*(["'][^"']*["'])/i.exec(openText);
                if (attrMatch) {
                  const aStart = hl.from + attrMatch.index;
                  ranges.push({ from: aStart, to: aStart + attrMatch[1].length, deco: mathCmdMark });
                  const eqPos = hl.from + attrMatch.index + attrMatch[0].indexOf("=");
                  ranges.push({ from: eqPos, to: eqPos + 1, deco: mathOpMark });
                  const valStart = hl.from + attrMatch.index + attrMatch[0].indexOf(attrMatch[3]);
                  const valEnd = valStart + attrMatch[3].length;
                  ranges.push({
                    from: valStart,
                    to: valEnd,
                    deco: Decoration.mark({
                      class: "cm-math-arg",
                      attributes: { style: `border-bottom: 2px solid ${hl.color};` },
                    }),
                  });
                }
                ranges.push({ from: hl.openEnd - 1, to: hl.openEnd, deco: mathBraceMark });
                // Closing `</mark>`
                if (closeText.startsWith("</") && closeText.endsWith(">")) {
                  ranges.push({ from: hl.closeStart, to: hl.closeStart + 2, deco: mathBraceMark });
                  ranges.push({ from: hl.closeStart + 2, to: hl.to - 1, deco: mathSymMark });
                  ranges.push({ from: hl.to - 1, to: hl.to, deco: mathBraceMark });
                }
              }
            }
          }
          pos = line.to + 1;
        }
      }
      if (ranges.length === 0) return Decoration.none;
      ranges.sort((a, b) => a.from - b.from || a.to - b.to);
      const builder = new RangeSetBuilder<Decoration>();
      for (const r of ranges) {
        if (r.from < r.to) builder.add(r.from, r.to, r.deco);
      }
      return builder.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

const STRUCTURAL_LATEX_CMDS = new Set([
  "\\frac", "\\dfrac", "\\tfrac", "\\sqrt", "\\sum", "\\int", "\\iint", "\\iiint", "\\oint",
  "\\prod", "\\lim", "\\left", "\\right", "\\big", "\\Big", "\\bigg", "\\Bigg",
  "\\mathrm", "\\mathbf", "\\mathit", "\\mathcal", "\\mathbb", "\\mathsf", "\\mathtt",
  "\\text", "\\textbf", "\\textit", "\\operatorname", "\\overline", "\\underline",
  "\\hat", "\\widehat", "\\tilde", "\\widetilde", "\\bar", "\\vec", "\\dot", "\\ddot",
  "\\tag", "\\label", "\\begin", "\\end", "\\sin", "\\cos", "\\tan", "\\ln", "\\log", "\\exp",
]);
const TEXT_ARG_LATEX_CMDS = new Set([
  "\\mathrm", "\\mathbf", "\\mathit", "\\mathcal", "\\mathbb", "\\text", "\\textbf", "\\textit", "\\operatorname",
]);

interface MathSpan {
  from: number;
  to: number;
  isBlock: boolean;
}

/**
 * Find exact $$...$$ display math and $...$ inline math spans intersecting
 * [visFrom, visTo] (skipping inline code).
 *
 * Lines strictly above visFrom only check `$$` block fence parity (no regex),
 * and scanning stops as soon as `offset > visTo` outside an open `$$` block.
 * This preserves exact document-start `$$` parity while keeping keystroke cost
 * proportional to the visible viewport instead of the entire document.
 */
const INLINE_CODE_OR_MATH_RE = /(`+[^`]*?`+|\$\$[^\n]+?\$\$|\$(?!\s)(?:\\.|[^$\n\\])+?(?<!\s)\$)/g;
const mathBlockSpanCache = new WeakMap<Text, MathSpan[]>();

function getDocMathBlockSpans(doc: Text): MathSpan[] {
  const cached = mathBlockSpanCache.get(doc);
  if (cached) return cached;
  const blocks: MathSpan[] = [];
  let inMathBlock = false;
  let mathBlockStart = 0;
  let offset = 0;
  for (const text of doc.iterLines()) {
    const from = offset;
    offset += text.length + 1;
    if (!text.includes("$$")) continue;
    const trimmed = text.trim();
    if (trimmed === "$$") {
      if (!inMathBlock) {
        inMathBlock = true;
        mathBlockStart = from + text.indexOf("$$");
      } else {
        blocks.push({ from: mathBlockStart, to: from + text.indexOf("$$") + 2, isBlock: true });
        inMathBlock = false;
      }
      continue;
    }
    if (inMathBlock) {
      if (trimmed.endsWith("$$") && trimmed.length > 2) {
        blocks.push({ from: mathBlockStart, to: from + text.lastIndexOf("$$") + 2, isBlock: true });
        inMathBlock = false;
      }
      continue;
    }
    if (trimmed.startsWith("$$") && trimmed.length > 2 && !trimmed.endsWith("$$")) {
      inMathBlock = true;
      mathBlockStart = from + text.indexOf("$$");
    }
  }
  mathBlockSpanCache.set(doc, blocks);
  return blocks;
}

function findVisibleMathSpans(doc: Text, visFrom: number, visTo: number): MathSpan[] {
  const spans: MathSpan[] = [];
  const blocks = getDocMathBlockSpans(doc);
  // Collect display math blocks overlapping [visFrom, visTo]
  const visibleBlocks: MathSpan[] = [];
  for (const blk of blocks) {
    if (blk.from > visTo) break;
    if (blk.to >= visFrom) {
      spans.push(blk);
      visibleBlocks.push(blk);
    }
  }

  let blockIdx = 0;
  const startLine = doc.lineAt(Math.max(0, Math.min(doc.length, visFrom))).number;
  const endLine = doc.lineAt(Math.max(0, Math.min(doc.length, visTo))).number;
  for (let lineNo = startLine; lineNo <= endLine; lineNo++) {
    const line = doc.line(lineNo);
    while (blockIdx < visibleBlocks.length && visibleBlocks[blockIdx].to < line.from) {
      blockIdx++;
    }
    const activeBlock = visibleBlocks[blockIdx];
    if (activeBlock && activeBlock.from <= line.from && activeBlock.to >= line.to) {
      continue;
    }
    const text = line.text;
    if (!text.includes("$")) continue;
    INLINE_CODE_OR_MATH_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = INLINE_CODE_OR_MATH_RE.exec(text)) !== null) {
      const tok = m[0];
      if (tok.startsWith("`")) continue;
      const isBlock = tok.startsWith("$$") && tok.endsWith("$$") && tok.length >= 4;
      const spanFrom = line.from + m.index;
      const spanTo = spanFrom + tok.length;
      if (activeBlock && spanFrom >= activeBlock.from && spanTo <= activeBlock.to) continue;
      spans.push({ from: spanFrom, to: spanTo, isBlock });
    }
  }

  spans.sort((a, b) => a.from - b.from);
  return spans;
}

const mathHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    wasLive: boolean;
    constructor(view: EditorView) {
      this.wasLive = view.dom.classList.contains("pg-live");
      this.decorations = this.build(view);
    }
    update(update: ViewUpdate) {
      const isLive = update.view.dom.classList.contains("pg-live");
      if (update.docChanged || update.viewportChanged || isLive !== this.wasLive) {
        this.wasLive = isLive;
        this.decorations = this.build(update.view);
      }
    }
    build(view: EditorView): DecorationSet {
      const builder = new RangeSetBuilder<Decoration>();
      const visibleRanges = view.visibleRanges;
      if (visibleRanges.length === 0) return builder.finish();
      const visFrom = visibleRanges[0].from;
      const visTo = visibleRanges[visibleRanges.length - 1].to;

      const spans = findVisibleMathSpans(view.state.doc, visFrom, visTo);
      const tokenRe = /(\\[A-Za-z]+(?:_(?:\{[^{}]*\}|[A-Za-z0-9]))?|\\.|[{}[\]()]|\d+(?:\.\d+)?|[+\-=/*|<>]|[^\\{}[\]()\d+\-=/*|<>\s]+|\s+)/g;

      for (const span of spans) {
        if (span.from > visTo) break;
        if (span.to < visFrom) continue;
        const full = view.state.doc.sliceString(span.from, span.to);
        const dLen = span.isBlock ? 2 : 1;
        if (full.length <= dLen * 2) continue;

        const innerStart = span.from + dLen;
        const innerEnd = span.to - dLen;

        builder.add(span.from, innerStart, mathDelimMark);

        const inner = full.slice(dLen, full.length - dLen);
        let tm: RegExpExecArray | null;
        let expectTextArgBrace = false;
        let inTextArgDepth = 0;
        tokenRe.lastIndex = 0;
        while ((tm = tokenRe.exec(inner)) !== null) {
          const tok = tm[0];
          if (/^\s+$/.test(tok)) continue;
          const tFrom = innerStart + tm.index;
          const tTo = tFrom + tok.length;

          if (expectTextArgBrace && tok === "{") {
            expectTextArgBrace = false;
            inTextArgDepth = 1;
            builder.add(tFrom, tTo, mathArgMark);
            continue;
          }
          expectTextArgBrace = false;

          if (inTextArgDepth > 0) {
            if (tok === "{") inTextArgDepth++;
            else if (tok === "}") inTextArgDepth--;
            builder.add(tFrom, tTo, mathArgMark);
            continue;
          }

          if (tok === "\\%") {
            builder.add(tFrom, tTo, mathNumMark);
          } else if (tok === "\\," || tok === "\\;" || tok === "\\:" || tok === "\\!" || tok === "\\ ") {
            builder.add(tFrom, tTo, mathDelimMark);
          } else if (tok.startsWith("\\")) {
            const baseCmd = tok.split("_")[0];
            if (STRUCTURAL_LATEX_CMDS.has(baseCmd)) {
              builder.add(tFrom, tTo, mathCmdMark);
              if (TEXT_ARG_LATEX_CMDS.has(baseCmd)) {
                expectTextArgBrace = true;
              }
            } else {
              builder.add(tFrom, tTo, mathSymMark);
            }
          } else if (/^[{}[\]()]$/.test(tok)) {
            builder.add(tFrom, tTo, mathBraceMark);
          } else if (/^\d/.test(tok)) {
            builder.add(tFrom, tTo, mathNumMark);
          } else if (/^[+\-=/*|<>]$/.test(tok)) {
            builder.add(tFrom, tTo, mathOpMark);
          } else {
            builder.add(tFrom, tTo, mathVarMark);
          }
        }

        builder.add(innerEnd, span.to, mathDelimMark);
      }
      return builder.finish();
    }
  },
  { decorations: (v) => v.decorations }
);

function buildFontTheme(fontSize: number, bgColor?: string): Extension {
  const lineHeightPx = Math.round(fontSize * 1.75);
  const bgVal = bgColor && bgColor.trim() ? bgColor.trim() : "var(--cm-bg)";
  const gutterBgVal = bgColor && bgColor.trim() ? bgColor.trim() : "var(--cm-gutter-bg)";
  return sharedTheme({
    "&": {
      height: "100%",
      fontSize: `${fontSize}px`,
      fontFamily: IDE_FONT_FAMILY,
      fontFeatureSettings: IDE_FONT_LIGATURES,
      WebkitFontSmoothing: "antialiased",
      backgroundColor: bgVal,
      color: "var(--cm-fg)",
    },
    ".cm-scroller": {
      overflow: "auto",
      fontFamily: IDE_FONT_FAMILY,
      fontFeatureSettings: IDE_FONT_LIGATURES,
      WebkitFontSmoothing: "antialiased",
      lineHeight: `${lineHeightPx}px`,
    },
    ".cm-content": {
      // The component sets these variables from the live viewport height:
      // a half-viewport tail keeps continuous scrolling in normal mode, and
      // equal top/bottom room lets typewriter mode center the active line.
      padding: "14px 12px var(--editor-pad-bottom, 70vh)",
      fontFamily: IDE_FONT_FAMILY,
      fontFeatureSettings: IDE_FONT_LIGATURES,
      caretColor: "var(--cm-caret)",
    },
    ".cm-line": {
      padding: "0 2px",
    },
    ".cm-gutters": {
      backgroundColor: gutterBgVal,
      color: "var(--cm-gutter-fg)",
      borderRight: "1px solid var(--cm-gutter-border)",
      paddingRight: "4px",
      minWidth: "42px",
      userSelect: "none",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      padding: "0 10px 0 6px",
      minWidth: "34px",
      fontSize: `${Math.max(11, Math.min(13, fontSize - 1))}px`,
      lineHeight: `${lineHeightPx}px`,
    },
    ".cm-activeLineGutter": {
      backgroundColor: "var(--cm-active-gutter-bg)",
      color: "var(--cm-active-gutter-fg)",
      fontWeight: "600",
    },
    ".cm-activeLine": {
      backgroundColor: "var(--cm-active-line-bg)",
      boxShadow: "inset 0 0 0 1px var(--cm-active-line-border)",
      borderRadius: "6px",
    },
    "&.cm-focused .cm-selectionBackground": {
      backgroundColor: "var(--cm-selection-bg) !important",
    },
    ".cm-selectionBackground": {
      backgroundColor: "var(--cm-selection-bg-blur) !important",
    },
    ".cm-content ::selection": {
      backgroundColor: "var(--cm-selection-bg)",
    },
    "&:not(.cm-focused) .cm-content ::selection": {
      backgroundColor: "var(--cm-selection-bg-blur)",
    },
    ".cm-cursor": {
      borderLeftColor: "var(--cm-caret)",
      borderLeftWidth: "2px",
    },
    "&.cm-focused": {
      outline: "none",
    },
  });
}

export const MarkdownCodeEditor: React.FC<MarkdownCodeEditorProps> = ({
  tabKey = "__default__",
  value: sourceText,
  fontSize,
  showLineNumbers,
  sourceMode,
  centerCaretOnInput = true,
  caretAnchorPercent = 30,
  bgColor,
  editorViewRef,
  onEditorViewChange,
  documentRoot,
  extraExtensions,
  onChange,
  onCursorLineChange,
  onHistoryChange,
  onSave,
  completionSources,
  docPath,
  startInBody,
}) => {
  // Compare and patch using the same line endings as CodeMirror's document.
  const value = useMemo(
    () => (sourceText.includes("\r") ? sourceText.replace(/\r\n?/g, "\n") : sourceText),
    [sourceText]
  );
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const activeTabKeyRef = useRef(tabKey);
  const tabSnapshotsRef = useRef<Map<string, { state: EditorState; scrollTop: number }>>(new Map());

  const locale = useLocale();
  const appliedLocale = useRef(locale);
  const phrasesComp = useRef(new Compartment());
  const lineNumbersComp = useRef(new Compartment());
  const fontComp = useRef(new Compartment());
  const pluginExtComp = useRef(new Compartment());
  const completionComp = useRef(new Compartment());
  const documentPathComp = useRef(new Compartment());
  const reviewComp = useRef(new Compartment());
  const tableMode = sourceMode ? RAW_TABLES : MD_TABLE_EXTENSION;

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const lastLocalEdit = useRef<{ tabKey: string | undefined; doc: Text; value: string } | null>(null);
  const pendingChangeRef = useRef<{
    tabKey: string | undefined;
    doc: Text;
    emit: (next: string) => void;
  } | null>(null);
  const pendingChangeTimerRef = useRef<number | null>(null);
  const lastReportedLineRef = useRef<number | null>(null);
  const onCursorLineRef = useRef(onCursorLineChange);
  onCursorLineRef.current = onCursorLineChange;
  const lastHistoryStateRef = useRef<{ canUndo: boolean; canRedo: boolean } | null>(null);
  const onHistoryChangeRef = useRef(onHistoryChange);
  onHistoryChangeRef.current = onHistoryChange;
  const reportHistoryState = (view: EditorView) => {
    const canUndo = undoDepth(view.state) > 0;
    const canRedo = redoDepth(view.state) > 0;
    const prev = lastHistoryStateRef.current;
    if (!prev || prev.canUndo !== canUndo || prev.canRedo !== canRedo) {
      const next = { canUndo, canRedo };
      lastHistoryStateRef.current = next;
      onHistoryChangeRef.current?.(next);
    }
  };
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const flushPendingChange = () => {
    if (pendingChangeTimerRef.current !== null) {
      window.clearTimeout(pendingChangeTimerRef.current);
      pendingChangeTimerRef.current = null;
    }
    const pending = pendingChangeRef.current;
    if (!pending) return;
    pendingChangeRef.current = null;
    const text = pending.doc.toString();
    lastLocalEdit.current = { tabKey: pending.tabKey, doc: pending.doc, value: text };
    pending.emit(text);
  };

  const scheduleLocalChange = (doc: Text) => {
    const targetTabKey = activeTabKeyRef.current;
    const emit = onChangeRef.current;
    pendingChangeRef.current = { tabKey: targetTabKey, doc, emit };
    if (pendingChangeTimerRef.current !== null) {
      window.clearTimeout(pendingChangeTimerRef.current);
    }
    // Coalesce rapid keystrokes so doc.toString() and root React state updates
    // do not run synchronously on every single character.
    const delayMs = doc.length > 12000 ? 110 : 75;
    pendingChangeTimerRef.current = window.setTimeout(() => {
      pendingChangeTimerRef.current = null;
      flushPendingChange();
    }, delayMs);
  };
  const completionExtension = () => completionSources?.length ? autocompletion({
    override: completionSources,
    activateOnTyping: true,
    activateOnTypingDelay: 60,
    closeOnBlur: true,
    defaultKeymap: true,
    maxRenderedOptions: 90,
    tooltipClass: () => "md-completion-tooltip",
  }) : [];
  const externalSyncRef = useRef(false);
  const centerCaretRef = useRef(centerCaretOnInput !== false);
  centerCaretRef.current = centerCaretOnInput !== false;
  const fontSizeRef = useRef(fontSize);
  fontSizeRef.current = fontSize;
  const centerRafRef = useRef<number | null>(null);
  const scrollAnimRafRef = useRef<number | null>(null);
  const caretAnchorRef = useRef(0.3);
  caretAnchorRef.current = Math.min(
    0.6,
    Math.max(0.2, (caretAnchorPercent || 30) / 100)
  );

  const scrollCaretToAnchor = (view: EditorView, smooth = true) => {
    if (!centerCaretRef.current) return;
    const scroller = view.scrollDOM;
    const viewportHeight = scroller.clientHeight;
    if (viewportHeight <= 0) return;
    const head = view.state.selection.main.head;
    const block = view.lineBlockAt(head);
    const rect = scroller.getBoundingClientRect();
    const caret = view.coordsAtPos(head);
    const lineCenterInViewport = ((caret ? (caret.top + caret.bottom) / 2 :
      view.documentTop + block.top + block.height / 2) - rect.top) / view.scaleY;
    const maxScroll = Math.max(0, scroller.scrollHeight - viewportHeight);
    const target = Math.min(
      maxScroll,
      Math.max(
        0,
        scroller.scrollTop +
          lineCenterInViewport -
          viewportHeight * caretAnchorRef.current
      )
    );

    if (scrollAnimRafRef.current !== null) {
      cancelAnimationFrame(scrollAnimRafRef.current);
      scrollAnimRafRef.current = null;
    }
    const distance = target - scroller.scrollTop;
    if (Math.abs(distance) < 1) return;
    const reduceMotion =
      typeof window !== "undefined" &&
      (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
        document.documentElement.dataset.motion === "off");
    if (!smooth || reduceMotion) {
      scroller.scrollTop = target;
      return;
    }

    const startTop = scroller.scrollTop;
    const startedAt = performance.now();
    const duration = Math.min(
      300,
      Math.max(140, Math.sqrt(Math.abs(distance)) * 9)
    );
    const step = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      scroller.scrollTop = startTop + distance * eased;
      if (progress < 1) {
        scrollAnimRafRef.current = requestAnimationFrame(step);
      } else {
        scrollAnimRafRef.current = null;
      }
    };
    scrollAnimRafRef.current = requestAnimationFrame(step);
  };

  const createEditorState = (docText: string) => {
    const saveKeymap = keymap.of([
      {
        key: "Mod-s",
        run: () => {
          flushPendingChange();
          onSaveRef.current?.();
          return true;
        },
      },
      {
        key: "Tab",
        run: acceptCompletion,
      },
      indentWithTab,
    ]);

    return EditorState.create({
      doc: docText,
      selection: startInBody ? { anchor: docText.length } : undefined,
      extensions: [
        phrasesComp.current.of(EditorState.phrases.of(locale === "zh-CN" ? ZH_CM_PHRASES : {})),
        lineNumbersComp.current.of(
          showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []
        ),
        fontComp.current.of(buildFontTheme(fontSize, bgColor)),
        documentPathComp.current.of(editorDocumentPath.of(docPath ?? "")),
        history(),
        // Use native browser selection & caret so paper margins and first-line
        // text-indent never produce CodeMirror drawSelection staircase artifacts.
        highlightActiveLine(),
        bracketMatching(),
        highlightSelectionMatches(),
        EditorView.lineWrapping,
        markdown({ base: markdownLanguage, extensions: [markdownMathExtension] }),
        syntaxHighlighting(mdHighlightStyle),
        mathHighlighter,
        highlightTagHighlighter,
        completionComp.current.of(completionExtension()),
        saveKeymap,
        keymap.of([...EDITOR_NAVIGATION_KEYMAP, ...defaultKeymap, ...historyKeymap]),
        pluginExtComp.current.of(extraExtensions || []),
        reviewComp.current.of(tableMode),
        ...editorReviewExtension,
        inlineDiffExtension,
        jumpHighlightExtension,
        EditorView.domEventHandlers({
          click(event, view) {
            if (event.button !== 0 || view.hasFocus || !view.state.facet(EditorView.editable)) return false;
            const target = event.target as Element;
            if (!target.closest(".cm-line") || target.closest("[contenteditable=false],button,input,textarea")) return false;
            // WebView2 can leave the host focused after activating a pane.
            // Let CodeMirror handle the pointer selection before restoring focus.
            const doc = view.dom.ownerDocument;
            if (!doc.hasFocus()) doc.defaultView?.focus();
            view.focus();
            return false;
          },
          blur() {
            flushPendingChange();
            return false;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !externalSyncRef.current) {
            scheduleLocalChange(update.state.doc);
          }
          const suppressCenterCaret = update.transactions.some(
            (transaction) =>
              transaction.isUserEvent("select.pointer") ||
              transaction.isUserEvent("select.navigation")
          );
          if (suppressCenterCaret) {
            if (centerRafRef.current !== null) {
              cancelAnimationFrame(centerRafRef.current);
              centerRafRef.current = null;
            }
            if (scrollAnimRafRef.current !== null) {
              cancelAnimationFrame(scrollAnimRafRef.current);
              scrollAnimRafRef.current = null;
            }
          }
          if (
            centerCaretRef.current &&
            update.view.hasFocus &&
            !update.view.composing &&
            !externalSyncRef.current &&
            !suppressCenterCaret &&
            (update.docChanged || update.selectionSet)
          ) {
            const targetView = update.view;
            if (centerRafRef.current !== null) {
              cancelAnimationFrame(centerRafRef.current);
            }
            centerRafRef.current = requestAnimationFrame(() => {
              centerRafRef.current = null;
              if (
                viewRef.current !== targetView ||
                !centerCaretRef.current ||
                !targetView.hasFocus
              ) {
                return;
              }
              scrollCaretToAnchor(targetView, true);
            });
          }
          if (update.selectionSet || update.docChanged) {
            const head = update.state.selection.main.head;
            const lineIdx = update.state.doc.lineAt(head).number - 1;
            if (lastReportedLineRef.current !== lineIdx) {
              lastReportedLineRef.current = lineIdx;
              onCursorLineRef.current?.(lineIdx);
            }
          }
          reportHistoryState(update.view);
        }),
      ],
    });
  };

  const appliedConfigRef = useRef<{
    showLineNumbers: boolean;
    fontSize: number;
    bgColor?: string;
    extraExtensions?: Extension[];
    completionSources?: CompletionSource[];
    docPath?: string;
  startInBody?: boolean;
  } | null>(null);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const state = createEditorState(value);
    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    // Manual navigation always wins over an in-flight typewriter animation.
    // Otherwise its next frame writes a position calculated before the wheel
    // or scrollbar drag and pulls the viewport back under the user's pointer.
    const cancelCaretScroll = () => {
      if (centerRafRef.current !== null) {
        cancelAnimationFrame(centerRafRef.current);
        centerRafRef.current = null;
      }
      if (scrollAnimRafRef.current !== null) {
        cancelAnimationFrame(scrollAnimRafRef.current);
        scrollAnimRafRef.current = null;
      }
    };
    view.scrollDOM.addEventListener("wheel", cancelCaretScroll, { passive: true, capture: true });
    view.scrollDOM.addEventListener("pointerdown", cancelCaretScroll, true);
    view.scrollDOM.addEventListener("touchstart", cancelCaretScroll, { passive: true, capture: true });
    registerEditorReviewCompartment(view, reviewComp.current, tableMode);
    activeTabKeyRef.current = tabKey;
    lastLocalEdit.current = { tabKey, doc: state.doc, value };
    appliedConfigRef.current = {
      showLineNumbers,
      fontSize,
      bgColor,
      extraExtensions,
      completionSources,
      docPath,
    };

    return () => {
      flushPendingChange();
      appliedConfigRef.current = null;
      cancelEditorReview(view);
      unregisterEditorReviewCompartment(view);
      view.scrollDOM.removeEventListener("wheel", cancelCaretScroll, true);
      view.scrollDOM.removeEventListener("pointerdown", cancelCaretScroll, true);
      view.scrollDOM.removeEventListener("touchstart", cancelCaretScroll, true);
      if (centerRafRef.current !== null) {
        cancelAnimationFrame(centerRafRef.current);
        centerRafRef.current = null;
      }
      if (scrollAnimRafRef.current !== null) {
        cancelAnimationFrame(scrollAnimRafRef.current);
        scrollAnimRafRef.current = null;
      }
      viewRef.current = null;
      view.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (onHistoryChange) {
      lastHistoryStateRef.current = null;
      reportHistoryState(view);
    }
  }, [onHistoryChange]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (editorViewRef) editorViewRef.current = view;
    onEditorViewChange?.(view);
    if (editorViewRef) {
      onCursorLineRef.current?.(view.state.doc.lineAt(view.state.selection.main.head).number - 1);
    }
    return () => {
      if (editorViewRef?.current === view) editorViewRef.current = null;
      onEditorViewChange?.(null);
    };
  }, [editorViewRef, onEditorViewChange]);

  useEffect(() => {
    const view = viewRef.current;
    if (view && documentRoot && view.root !== documentRoot) view.setRoot(documentRoot);
  }, [documentRoot]);

  // Keep a generous scroll tail below the last line. Typewriter mode places
  // the active line at the configured viewport ratio; the tail is sized so
  // that even the last line can reach that position. No top padding is added,
  // so the first lines never leave a blank half-page above the document.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    let lastHeight = -1;
    const applyPadding = () => {
      if (view.dom.hasAttribute("data-pg-zooming")) return;
      const viewportHeight = view.scrollDOM.clientHeight;
      if (viewportHeight === lastHeight) return;
      lastHeight = viewportHeight;
      const lineHeight = Math.round(fontSizeRef.current * 1.75);
      if (centerCaretOnInput !== false) {
        if (viewportHeight > 0) {
          const anchor = Math.min(
            0.6,
            Math.max(0.2, (caretAnchorPercent || 30) / 100)
          );
          const tail = Math.ceil(viewportHeight * (1 - anchor)) + Math.ceil(lineHeight / 2) + 4;
          view.dom.style.setProperty("--editor-pad-bottom", `${tail}px`);
        } else {
          view.dom.style.removeProperty("--editor-pad-bottom");
        }
      } else {
        if (scrollAnimRafRef.current !== null) {
          cancelAnimationFrame(scrollAnimRafRef.current);
          scrollAnimRafRef.current = null;
        }
        view.dom.style.setProperty(
          "--editor-pad-bottom",
          viewportHeight > 0 ? `${Math.max(160, Math.round(viewportHeight * 0.55))}px` : "50vh"
        );
      }
    };

    applyPadding();
    let resizeTimer: number | null = null;
    const schedulePadding = () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        applyPadding();
      }, 120);
    };
    let rafId: number | null = null;
    if (centerCaretOnInput !== false && view.hasFocus) {
      rafId = requestAnimationFrame(() => {
        if (viewRef.current === view && view.hasFocus && centerCaretRef.current) {
          scrollCaretToAnchor(view, true);
        }
      });
    }
    const observer = new ResizeObserver(schedulePadding);
    observer.observe(view.scrollDOM);
    view.dom.addEventListener("pagella-zoom-settled", schedulePadding);
    return () => {
      observer.disconnect();
      view.dom.removeEventListener("pagella-zoom-settled", schedulePadding);
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [centerCaretOnInput, caretAnchorPercent]);

  // Swap per-tab EditorState & scroll position smoothly when active tab changes
  useEffect(() => {
    const view = viewRef.current;
    if (!view || tabKey === activeTabKeyRef.current) return;

    flushPendingChange();
    lastReportedLineRef.current = null;
    const prevKey = activeTabKeyRef.current;
    // An inline review belongs to the visible document; switching tabs rejects it
    // before snapshotting the per-tab state so no locked editor state is stored.
    cancelEditorReview(view);
    clearInlineDiff(view);
    // Search highlights belong to the currently visible editor only. Strip the
    // transient search state before snapshotting so switching back to this tab
    // never resurrects stale match decorations.
    const snapshotState = view.state.update({
      effects: setSearchQuery.of(new SearchQuery({ search: "" })),
    }).state;
    tabSnapshotsRef.current.set(prevKey, {
      state: snapshotState,
      scrollTop: view.scrollDOM.scrollTop,
    });
    if (tabSnapshotsRef.current.size > 40) {
      const oldestKey = tabSnapshotsRef.current.keys().next().value;
      if (oldestKey !== undefined && oldestKey !== tabKey) {
        tabSnapshotsRef.current.delete(oldestKey);
      }
    }

    activeTabKeyRef.current = tabKey;
    const saved = tabSnapshotsRef.current.get(tabKey);
    externalSyncRef.current = true;
    if (saved) {
      view.setState(saved.state);
      const effects = [
        phrasesComp.current.reconfigure(EditorState.phrases.of(locale === "zh-CN" ? ZH_CM_PHRASES : {})),
        lineNumbersComp.current.reconfigure(
          showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []
        ),
        fontComp.current.reconfigure(buildFontTheme(fontSize, bgColor)),
        pluginExtComp.current.reconfigure(extraExtensions || []),
        reviewComp.current.reconfigure(tableMode),
        completionComp.current.reconfigure(completionExtension()),
        documentPathComp.current.reconfigure(editorDocumentPath.of(docPath ?? "")),
      ];
      const curText = view.state.doc.toString();
      view.dispatch({
        effects,
        ...(curText !== value ? { changes: { from: 0, to: curText.length, insert: value } } : {}),
      });
      requestAnimationFrame(() => {
        if (viewRef.current) {
          viewRef.current.scrollDOM.scrollTop = saved.scrollTop;
        }
      });
    } else {
      view.setState(createEditorState(value));
      requestAnimationFrame(() => {
        if (viewRef.current) {
          viewRef.current.scrollDOM.scrollTop = 0;
        }
      });
    }
    lastLocalEdit.current = { tabKey, doc: view.state.doc, value };
    appliedConfigRef.current = {
      showLineNumbers,
      fontSize,
      bgColor,
      extraExtensions,
      completionSources,
      docPath,
    };
    externalSyncRef.current = false;

    const head = view.state.selection.main.head;
    const lineIdx = view.state.doc.lineAt(head).number - 1;
    onCursorLineRef.current?.(lineIdx);
    lastHistoryStateRef.current = null;
    reportHistoryState(view);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabKey]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || appliedLocale.current === locale) return;
    appliedLocale.current = locale;
    view.dispatch({
      effects: phrasesComp.current.reconfigure(
        EditorState.phrases.of(locale === "zh-CN" ? ZH_CM_PHRASES : {})
      ),
    });
  }, [locale]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (appliedConfigRef.current && appliedConfigRef.current.showLineNumbers === showLineNumbers) return;
    if (appliedConfigRef.current) appliedConfigRef.current.showLineNumbers = showLineNumbers;
    view.dispatch({
      effects: lineNumbersComp.current.reconfigure(
        showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []
      ),
    });
  }, [showLineNumbers]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (
      appliedConfigRef.current &&
      appliedConfigRef.current.fontSize === fontSize &&
      appliedConfigRef.current.bgColor === bgColor
    ) {
      return;
    }
    if (appliedConfigRef.current) {
      appliedConfigRef.current.fontSize = fontSize;
      appliedConfigRef.current.bgColor = bgColor;
    }
    view.dispatch({
      effects: fontComp.current.reconfigure(buildFontTheme(fontSize, bgColor)),
    });
  }, [fontSize, bgColor]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (appliedConfigRef.current && appliedConfigRef.current.extraExtensions === extraExtensions) return;
    if (appliedConfigRef.current) appliedConfigRef.current.extraExtensions = extraExtensions;
    // Anchor by document position. Pixel scrollTop can be several pages off
    // after switching between a Word preset and the source font in a long file.
    const head = view.state.selection.main.head;
    const caret = view.coordsAtPos(head);
    const viewport = view.scrollDOM.getBoundingClientRect();
    const anchor = caret && caret.top >= viewport.top && caret.bottom <= viewport.bottom
      ? EditorView.scrollIntoView(head, { y: "start", yMargin: caret.top - viewport.top })
      : view.scrollSnapshot();
    const tableEffect = editorTableModeEffect(view, tableMode);
    const effects = [pluginExtComp.current.reconfigure(extraExtensions || []), anchor];
    if (tableEffect) effects.push(tableEffect);
    view.dispatch({ effects });
  }, [extraExtensions, tableMode]);

  useEffect(() => {
    if (viewRef.current) setEditorTableMode(viewRef.current, tableMode);
  }, [tableMode]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (appliedConfigRef.current && appliedConfigRef.current.completionSources === completionSources) return;
    if (appliedConfigRef.current) appliedConfigRef.current.completionSources = completionSources;
    view.dispatch({
      effects: completionComp.current.reconfigure(completionExtension()),
    });
  }, [completionSources]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (appliedConfigRef.current && appliedConfigRef.current.docPath === docPath) return;
    if (appliedConfigRef.current) appliedConfigRef.current.docPath = docPath;
    view.dispatch({
      effects: documentPathComp.current.reconfigure(editorDocumentPath.of(docPath ?? "")),
    });
  }, [docPath]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    // Tab swaps flush queued input and restore their own selection in the
    // tab effect. Never apply a new tab's text to the outgoing document.
    if (tabKey !== activeTabKeyRef.current) return;
    const local = lastLocalEdit.current;
    if (local && local.tabKey === activeTabKeyRef.current && local.value === value) {
      if (local.doc === view.state.doc) return;
      // This prop update is an async React echo of an earlier local edit while
      // newer keystrokes are already queued in pendingChangeRef; do not revert.
      if (pendingChangeRef.current?.tabKey === activeTabKeyRef.current) return;
    }
    if (pendingChangeRef.current?.tabKey === activeTabKeyRef.current) {
      if (pendingChangeTimerRef.current !== null) {
        window.clearTimeout(pendingChangeTimerRef.current);
        pendingChangeTimerRef.current = null;
      }
      pendingChangeRef.current = null;
    }
    lastLocalEdit.current = null;
    const current = view.state.doc.toString();
    if (value !== current) {
      cancelEditorReview(view);
      // Map the other view's caret and undo history through the changed range.
      let from = 0;
      let to = current.length;
      let insertEnd = value.length;
      while (from < to && from < insertEnd && current[from] === value[from]) from++;
      while (to > from && insertEnd > from && current[to - 1] === value[insertEnd - 1]) {
        to--;
        insertEnd--;
      }
      externalSyncRef.current = true;
      view.dispatch({
        changes: { from, to, insert: value.slice(from, insertEnd) },
        // The other view already applied input filters, including table edits.
        filter: false,
        userEvent: "sync.external",
        annotations: Transaction.addToHistory.of(false),
      });
      externalSyncRef.current = false;
    }
  }, [value, tabKey]);

  return (
    <div
      ref={hostRef}
      className="relative flex-1 min-h-0 w-full h-full overflow-hidden"
    />
  );
};
