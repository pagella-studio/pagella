import { bibliographyEntry, citationLabel } from "../word/bibliography";
import { sharedTheme } from "./sharedTheme";
import type { ReferenceProvider } from "../../plugins/pluginManager";
import { documentBlocks } from "../word/documentBlocks";
import { pageLayout } from "./pageLayout";
import { syntaxTree } from "@codemirror/language";
import { StateEffect, StateField, type ChangeDesc, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type ViewUpdate } from "@codemirror/view";
import type { MdToWordRules } from "../../types";
import { mountImagePreview, resolveAndLoadImage, standaloneMarkdownImage } from "../../utils/workspaceImages";
import { adaptColorForPaper, renderKatexCached } from "../word/wordLayout";
import { displayEquation, fontPixels, frontmatterLines, imageWidthCss, isParagraphSeparatorBlankLine, lastNonBlankLineNumber, latinLine, paperMetrics, points, proseMetrics, resolveSpacingPx, wordLine } from "../word/paperMetrics";
import { displayRanges, editing, needsWindowing, visibleTokens, type LiveToken } from "./liveSyntax";
import { parseColWidthsComment, tableColumnResize } from "./tableColWidths";
import { tableCellMath } from "./tableCellMath";
import { captionTitleRange, captionTitleText } from "./captionEdit";
import { isLayoutComment, parseHtmlComments, TABLE_SPANS_COMMENT, type MarkdownComment } from "../../utils/markdownComments";

export const PAPER_CHANGE_EVENT = "pagella-paper-change";

const objectIds = new WeakMap<object, number>();
let nextObjectId = 0;
function objectId(value: object | null | undefined): number {
  if (!value) return 0;
  let id = objectIds.get(value);
  if (id === undefined) {
    id = ++nextObjectId;
    objectIds.set(value, id);
  }
  return id;
}

class Formula extends WidgetType {
  constructor(readonly expr: string, readonly display: boolean, readonly preview = false) { super(); }
  eq(other: Formula) { return this.expr === other.expr && this.display === other.display && this.preview === other.preview; }
  toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument;
    const el = doc.createElement("span");
    el.className = this.preview ? "pg-equation pg-equation-preview" : this.display ? "pg-equation" : "pg-inline-math";
    el.setAttribute("aria-label", this.expr);
    if (this.preview) {
      el.setAttribute("contenteditable", "false");
      el.setAttribute("aria-hidden", "true");
    }
    if (!this.display) {
      el.innerHTML = renderKatexCached(this.expr, false);
      return el;
    }
    const { number, body } = displayEquation(this.expr);
    const content = doc.createElement("span");
    content.className = "pg-math-body";
    content.innerHTML = renderKatexCached(body, true);
    el.append(content);
    if (number) {
      el.dataset.number = number;
      const tag = doc.createElement("span");
      tag.className = "pg-math-tag";
      tag.textContent = "(" + number + ")";
      el.append(tag);
    }
    return el;
  }
  ignoreEvent() { return this.preview; }
}

function formula(state: EditorState, token: LiveToken) {
  const display = token.kind === "display";
  const trim = display ? 2 : 1;
  const expr = state.doc.sliceString(token.from + trim, token.to - trim).trim();
  return Decoration.replace({ widget: new Formula(expr, display) }).range(token.from, token.to);
}

const focusEffect = StateEffect.define<boolean>();
function displayFormulas() {
  const build = (state: EditorState, focused: boolean, blocks = displayRanges(state)) => {
    if (!state.facet(EditorView.editable)) {
      return { blocks, focused, decorations: Decoration.none };
    }
    const ranges: Range<Decoration>[] = [];
    for (const b of blocks) {
      if (!editing(state, focused, b.from, b.to)) {
        ranges.push(formula(state, b));
      } else {
        const startLine = state.doc.lineAt(b.from).number;
        const endLine = state.doc.lineAt(b.to).number;
        for (let lineNo = startLine; lineNo <= endLine; lineNo++) {
          const line = state.doc.line(lineNo);
          const classes = ["pg-math-edit-line"];
          if (lineNo === startLine) classes.push("pg-math-edit-first");
          if (lineNo === endLine) classes.push("pg-math-edit-last");
          ranges.push(Decoration.line({ class: classes.join(" ") }).range(line.from));
        }
        const expr = state.doc.sliceString(b.from + 2, b.to - 2).trim();
        if (expr) {
          ranges.push(Decoration.widget({
            widget: new Formula(expr, true, true),
            side: 1,
            block: true,
          }).range(b.to));
        }
      }
    }
    return { blocks, focused, decorations: Decoration.set(ranges, true) };
  };
  return [
    StateField.define({
      create: state => build(state, false),
      update(previous, tr) {
        const focused = tr.effects.find(e => e.is(focusEffect))?.value ?? previous.focused;
        const changed = tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state);
        if (!changed && !tr.selection && !tr.reconfigured && focused === previous.focused) return previous;
        return build(tr.state, focused, changed ? undefined : previous.blocks);
      },
      provide: field => EditorView.decorations.from(field, value => value.decorations),
    }),
  ];
}

const releasePreview = new WeakMap<HTMLElement, () => void>();
// Keep only intrinsic dimensions, never image elements or decoded buffers.
// Returning to a previously visited page should not collapse every figure
// while IntersectionObserver and the local file read catch up.
const figureSizes = new WeakMap<EditorView, Map<string, { width: number; height: number }>>();

class Figure extends WidgetType {
  constructor(readonly path: string, readonly alt: string, readonly width: string,
    readonly config: MdToWordRules["image"], readonly docPath: string, readonly folders: string[],
    readonly textWidth: number, readonly showCaption = true) { super(); }
  eq(other: Figure) {
    // While a caption is being edited the image is shown without its caption
    // span; the alt text changes on every keystroke but must not rebuild (and
    // reload) the image element.
    return this.path === other.path && (this.alt === other.alt || !this.showCaption) && this.width === other.width &&
      this.textWidth === other.textWidth && this.config === other.config && this.docPath === other.docPath &&
      this.folders === other.folders && this.showCaption === other.showCaption;
  }
  key() {
    // Keep showCaption out of the structural key so entering/exiting caption
    // editing reuses the existing <img> DOM without reloading or flickering.
    return [this.path, this.width, this.textWidth, this.docPath,
      this.folders.map(folder => folder.toLowerCase()).join("\u0000"), objectId(this.config)].join("\u0001");
  }
  updateDOM(dom: HTMLElement) {
    if (dom.dataset.pgKey !== this.key()) return false;
    dom.classList.toggle("pg-figure-image", !this.showCaption);
    const image = dom.querySelector("img");
    if (image) image.alt = this.alt || this.path;
    const caption = dom.querySelector<HTMLElement>(":scope > .pg-figure-caption-text");
    const wantCaption = !!(this.alt && this.config.show_caption && this.showCaption);
    if (wantCaption) {
      if (caption) {
        if (!caption.querySelector(".pg-caption-edit")) caption.textContent = this.alt;
      } else {
        const next = dom.ownerDocument.createElement("span");
        next.className = "pg-figure-caption-text";
        next.textContent = this.alt;
        dom.append(next);
      }
    } else if (caption && !caption.querySelector(".pg-caption-edit")) {
      caption.remove();
    }
    return true;
  }
  toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument;
    const wrap = doc.createElement("span");
    wrap.className = this.showCaption ? "pg-figure" : "pg-figure pg-figure-image";
    wrap.style.textAlign = this.config.align;
    wrap.dataset.pgKey = this.key();
    const image = doc.createElement("img");
    image.alt = this.alt || this.path;
    const zoomed = (base: number) => `${base}px`;
    const max = this.textWidth * Math.min(100, Math.max(10, this.config.max_width_pct)) / 100;
    image.style.maxWidth = "min(100%, " + zoomed(max) + ")";
    image.style.width = this.config.respect_md_width === false ? zoomed(max) : imageWidthCss(this.width, this.textWidth);
    if (this.config.border_enabled) image.style.border = "1px solid " + this.config.border_color;
    const autoWidth = !image.style.width;
    const key = wrap.dataset.pgKey;
    const remember = key.length <= 2048;
    const reserve = (width: number, height: number) => {
      if (autoWidth) image.style.width = zoomed(points(width));
      image.style.aspectRatio = `auto ${width} / ${height}`;
    };
    const prior = remember && figureSizes.get(view)?.get(key);
    if (prior) reserve(prior.width, prior.height);
    image.onload = () => {
      const { naturalWidth: width, naturalHeight: height } = image;
      if (width && height) {
        reserve(width, height);
        if (remember) {
          const sizes = figureSizes.get(view) ?? new Map();
          sizes.delete(key);
          if (sizes.size >= 300) sizes.delete(sizes.keys().next().value!);
          sizes.set(key, { width, height });
          figureSizes.set(view, sizes);
        }
      }
      view.requestMeasure();
    };
    wrap.append(image);
    if (this.alt && this.config.show_caption && this.showCaption) {
      const caption = doc.createElement("span");
      caption.className = "pg-figure-caption-text";
      caption.textContent = this.alt;
      wrap.append(caption);
    }
    if (/^(https?:\/\/|data:image\/)/i.test(this.path)) image.src = this.path;
    else {
      const urlKey = `${this.path.trim()}|${this.docPath.toLowerCase()}|${this.folders.map(f => f.toLowerCase()).join(";")}`;
      releasePreview.set(wrap, mountImagePreview(view.scrollDOM, image, () =>
        resolveAndLoadImage(this.path, this.docPath, this.folders, { retryMissing: true }), urlKey));
    }
    return wrap;
  }
  destroy(dom: HTMLElement) {
    releasePreview.get(dom)?.();
    releasePreview.delete(dom);
  }
  ignoreEvent() { return false; }
}

interface FigurePanel { figure: Figure; offset: number; }

class FigureGroup extends WidgetType {
  constructor(readonly panels: FigurePanel[], readonly title: string) { super(); }
  eq(other: FigureGroup) {
    return this.title === other.title && this.panels.length === other.panels.length &&
      this.panels.every(({ figure, offset }, i) => offset === other.panels[i].offset && figure.eq(other.panels[i].figure));
  }
  structuralKey() {
    return this.panels.map(panel => panel.figure.key()).join("\u0002") + "\u0002" + (this.title ? "1" : "0");
  }
  updateDOM(dom: HTMLElement) {
    if (dom.dataset.pgKey !== this.structuralKey()) return false;
    const panels = Array.from(dom.children).filter(element => element.classList.contains("pg-figure"));
    if (panels.length !== this.panels.length) return false;
    for (let i = 0; i < panels.length; i++) {
      if (!this.panels[i].figure.updateDOM(panels[i] as HTMLElement)) return false;
      (panels[i] as HTMLElement).dataset.offset = String(this.panels[i].offset);
    }
    const title = dom.querySelector<HTMLElement>(":scope > .pg-group-title");
    if (title && this.title && !title.querySelector(".pg-caption-edit")) title.textContent = this.title;
    return true;
  }
  toDOM(view: EditorView) {
    const grid = view.dom.ownerDocument.createElement("span");
    grid.className = "pg-figure-group";
    grid.dataset.pgKey = this.structuralKey();
    for (const { figure, offset } of this.panels) {
      const panel = figure.toDOM(view);
      panel.dataset.offset = String(offset);
      grid.append(panel);
    }
    if (this.title) {
      const title = grid.ownerDocument.createElement("span");
      title.className = "pg-group-title";
      title.textContent = this.title;
      grid.append(title);
    }
    return grid;
  }
  destroy(dom: HTMLElement) {
    this.panels.forEach(({ figure }, index) => figure.destroy(dom.children[index] as HTMLElement));
  }
  ignoreEvent(event: Event) {
    return !!(event.target as HTMLElement | null)?.closest?.(".pg-caption-edit");
  }
}

class FigureGroupEditing extends WidgetType {
  constructor(readonly panels: Figure[]) { super(); }
  eq(other: FigureGroupEditing) {
    return this.panels.length === other.panels.length && this.panels.every((figure, i) => figure.eq(other.panels[i]));
  }
  toDOM(view: EditorView) {
    const grid = view.dom.ownerDocument.createElement("span");
    grid.className = "pg-figure-group pg-figure-group-editing";
    this.panels.forEach((figure, index) => {
      const panel = figure.toDOM(view);
      panel.dataset.panelIndex = String(index);
      grid.append(panel);
    });
    return grid;
  }
  destroy(dom: HTMLElement) {
    this.panels.forEach((figure, index) => figure.destroy(dom.children[index] as HTMLElement));
  }
  ignoreEvent() { return false; }
}

class GroupTitle extends WidgetType {
  constructor(readonly title: string) { super(); }
  eq(other: GroupTitle) { return this.title === other.title; }
  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement("span");
    el.className = "pg-group-title pg-group-title-widget";
    el.textContent = this.title;
    return el;
  }
  ignoreEvent() { return false; }
}

function captionSourceRange(text: string, title: boolean): { prefixEnd: number; suffixStart: number } | null {
  const leading = text.length - text.trimStart().length;
  const trimmed = text.trim();
  if (title) {
    const match = /^!\[([\s\S]*)\]$/.exec(trimmed);
    return match ? { prefixEnd: leading + 2, suffixStart: leading + 2 + match[1].length } : null;
  }
  const match = standaloneMarkdownImage.exec(trimmed);
  return match ? { prefixEnd: leading + 2, suffixStart: leading + 2 + match[1].length } : null;
}

function captionPosition(line: { from: number; text: string }, title = false) {
  const range = captionSourceRange(line.text, title);
  return range ? line.from + range.prefixEnd : line.from;
}

function figureGroups(rules: MdToWordRules, provider: ReferenceProvider, path: string, folders: string[], textWidth: number) {
  type GroupImage = { lineStart: number; rawPath: string; alt: string; caption?: string; mdWidthSpec?: string };
  interface GroupBlock {
    from: number;
    to: number;
    lineStart: number;
    lineEnd: number;
    rows: Range<Decoration>[];
    images: readonly GroupImage[];
    total?: { text: string; line: number };
    positions: number[];
    titlePos?: number;
  }
  const groupMarker = /!\[.*?[（(][a-z][）)]/i;
  function groups(state: EditorState, text: string): GroupBlock[] {
    const result: GroupBlock[] = [];
    for (const block of documentBlocks(text, rules, provider)) {
      if (block.kind !== "figure_group" || block.lineEnd >= state.doc.lines) continue;
      const from = state.doc.line(block.lineStart + 1).from;
      const to = state.doc.line(block.lineEnd + 1).to;
      const positions = block.images.map(image => captionPosition(state.doc.line(image.lineStart + 1)));
      const titlePos = block.total ? captionPosition(state.doc.line(block.total.line + 1), true) : undefined;
      // Word keeps a picture row and its captions together but allows a
      // break between rows.
      const rows: Range<Decoration>[] = [];
      for (let i = 0; i < block.images.length; i += 2) {
        const last = i + 2 >= block.images.length;
        const start = state.doc.line(block.images[i].lineStart + 1).from;
        const end = last ? to : state.doc.line(block.images[i + 2].lineStart + 1).from - 1;
        const panels = block.images.slice(i, i + 2).map((image, panelIndex) => ({
          figure: new Figure(image.rawPath, image.caption ?? image.alt, image.mdWidthSpec ?? "",
            rules.image, path, folders, textWidth, true),
          offset: state.doc.line(image.lineStart + 1).from - start,
        }));
        const widget = new FigureGroup(panels, last ? block.total?.text ?? "" : "");
        rows.push(Decoration.replace({ widget }).range(start, end));
      }
      result.push({
        from, to, lineStart: block.lineStart, lineEnd: block.lineEnd, rows,
        images: block.images, total: block.total, positions, titlePos,
      });
    }
    return result;
  }
  function build(state: EditorState, focused: boolean, cached?: { blocks: GroupBlock[]; hasMarker: boolean }) {
    const text = cached ? "" : state.doc.toString();
    const hasMarker = cached?.hasMarker ?? groupMarker.test(text);
    const blocks = cached?.blocks ?? (hasMarker ? groups(state, text) : []);
    const active = state.facet(EditorView.editable) ? blocks.filter(b => !editing(state, focused, b.from, b.to)) : [];
    const decorations = Decoration.set(active.flatMap(b => b.rows));
    return { blocks, focused, decorations, active, hasMarker };
  }
  return StateField.define({
    create: state => build(state, false),
    update(previous, tr) {
      const focused = tr.effects.find(e => e.is(focusEffect))?.value ?? previous.focused;
      if (!tr.docChanged && !tr.selection && !tr.reconfigured && focused === previous.focused) return previous;
      if (!tr.docChanged) return build(tr.state, focused, previous);
        // A group marker cannot span lines. Include both sides of joins.
        if (!previous.hasMarker) {
          let found = false;
          const doc = tr.newDoc;
          tr.changes.iterChangedRanges((_a, _b, from, to) => {
            if (!found) found = groupMarker.test(doc.sliceString(doc.lineAt(from).from, doc.lineAt(to).to));
          });
          if (!found) return focused === previous.focused ? previous : build(tr.state, focused, previous);
        }
        return build(tr.state, focused);
    },
    provide: field => EditorView.decorations.from(field, value => value.decorations),
  });
}

class ReferenceWidget extends WidgetType {
  constructor(readonly display: string, readonly from: number, readonly citation = false) { super(); }
  eq(other: ReferenceWidget) {
    return this.display === other.display && this.from === other.from && this.citation === other.citation;
  }
  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement(this.citation ? "sup" : "span");
    el.className = "pg-ref pg-ref-widget";
    el.textContent = this.display;
    el.dataset.refFrom = String(this.from);
    return el;
  }
  ignoreEvent() { return false; }
}

class Bullet extends WidgetType {
  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement("span");
    el.textContent = "•";
    return el;
  }
  ignoreEvent() { return false; }
}

class CommentMark extends WidgetType {
  constructor(readonly from: number) { super(); }
  eq(other: CommentMark) { return this.from === other.from; }
  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement("span");
    el.className = "pg-comment-mark";
    el.dataset.commentFrom = String(this.from);
    el.setAttribute("aria-hidden", "true");
    return el;
  }
  ignoreEvent() { return false; }
}

function paperTheme(rules: MdToWordRules, dark: boolean) {
  const { fonts, body, headings, blockquote, math, table } = rules;
  const fallback = { ...fonts, font_size_pt: 10.5, color: "#000000", align: "center" as const,
    space_before_pt: 0, space_after_pt: 0 };
  const caption = rules.figure_caption ?? fallback;
  const tableCaption = rules.table_caption ?? fallback;
  const { pageWidthPx, pageHeightPx, padLeft, padRight, padTop, padBottom } = paperMetrics(rules.page);
  const px = (n: number) => `${n}px`;
  const pt = (n: number) => px(fontPixels(n));
  const family = (style: { en_font?: string; cn_font?: string }) =>
    [style.en_font || fonts.en_font, style.cn_font || fonts.cn_font].map(f => JSON.stringify(f)).join(",") + ", sans-serif";
  const spacing = (style: Partial<Pick<typeof body, "space_before_pt" | "space_after_pt" | "space_after_unit" | "space_after_lines" | "space_before_unit" | "space_before_lines">>, size: number) => ({
    paddingTop: px(resolveSpacingPx(style.space_before_pt, style.space_before_unit, style.space_before_lines, size)),
    paddingBottom: px(resolveSpacingPx(style.space_after_pt, style.space_after_unit, style.space_after_lines, size)),
  });
  const paper = dark ? "dark" : "light";
  return sharedTheme({
    "&.pg-live": { background: "var(--surface-1)", "--cm-caret": adaptColorForPaper(body.color, dark) },
    "&.pg-live > .cm-scroller": { background: "var(--surface-1)", alignItems: "flex-start", padding: "14px 16px var(--editor-pad-bottom, 60vh)", lineHeight: String(wordLine(body.line_spacing)) },
    "&.pg-live > .cm-scroller > .cm-content": {
      "--cm-strong": "currentColor", "--cm-emphasis": "currentColor",
      "--cm-heading": "currentColor", "--cm-list": "currentColor", "--cm-quote": "currentColor",
      flex: "0 0 " + px(pageWidthPx), minWidth: px(pageWidthPx), margin: "0 auto", fontFamily: family(fonts), fontFeatureSettings: "normal",
      fontSize: pt(body.font_size_pt), color: adaptColorForPaper(body.color, dark),
      caretColor: adaptColorForPaper(body.color, dark),
      padding: "0 " + px(padRight) + " 0 " + px(padLeft),
      background: "var(--pagella-paper-" + paper + ")",
      boxShadow: "0 0 0 1px var(--pagella-paper-ring-" + paper + "), 0 4px 14px #00000010",
    },
    "&.pg-live .pg-margin": {
      display: "block", userSelect: "none", cursor: "default", textIndent: "0", fontWeight: "400",
      fontStyle: "normal", fontFamily: family(fonts), fontSize: pt(8.5), color: adaptColorForPaper("#6B7280", dark),
      background: "var(--pagella-paper-" + paper + ")",
    },
    "&.pg-live .pg-header, &.pg-live .pg-footer": {
      display: "grid", alignItems: "center", whiteSpace: "pre", overflow: "hidden",
    },
    "&.pg-live .pg-header:not(:empty)": { position: "relative" },
    "&.pg-live .pg-header:not(:empty)::after": {
      content: '""', position: "absolute", insetInline: "0", bottom: "27%", borderBottom: "1px solid #e5e7eb",
    },
    "&.pg-live .pg-gutter": {
      display: "block", marginLeft: px(-padLeft - 1), marginRight: px(-padRight - 1),
      background: "var(--surface-1)", borderBlock: "1px solid var(--pagella-paper-ring-" + paper + ")",
    },
    "&.pg-live .cm-line:is(.pg-list, .pg-quote) .pg-gutter": { marginLeft: "calc(-1em - " + px(padLeft + 1) + ")" },
    "&.pg-live .cm-content > .cm-line": {
      ...spacing(body, body.font_size_pt),
      paddingInline: "0", textAlign: body.align,
      textIndent: body.align === "left" || body.align === "justify" ? body.first_line_indent_chars + "em" : "0",
    },
    "&.pg-live .cm-content > .pg-continuation + .cm-line": { textIndent: "0", paddingTop: "0" },
    "&.pg-live .cm-content > .cm-line:has(+ .pg-continuation)": { paddingBottom: "0" },
    "&.pg-live .cm-line.pg-list": { textIndent: "0", paddingLeft: "1em", textAlign: "left" },
    "&.pg-live .tbl-cell-editor .cm-editor": {
      height: "auto", minHeight: "0", fontFamily: family(table), fontSize: pt(table.font_size_pt), lineHeight: "1.46",
    },
    "&.pg-live .tbl-cell-editor .cm-scroller": {
      padding: "0", margin: "0", overflow: "hidden", fontFamily: family(table), fontSize: pt(table.font_size_pt), lineHeight: "1.46",
    },
    "&.pg-live .tbl-cell-editor .cm-line": {
      padding: "0", margin: "0", textIndent: "0", textAlign: "inherit", lineHeight: "1.46",
    },
    "&.pg-live .cm-line.cm-activeLine": {
      boxShadow: "none",
      background: "transparent",
    },
    "&.pg-live.pg-has-selection .cm-line.cm-activeLine": {
      background: "transparent",
    },
    "&.pg-live .cm-content ::selection": { backgroundColor: "var(--cm-selection-bg)" },
    "&.pg-live .cm-line.pg-heading[data-number]::before": { content: "attr(data-number)" },
    // The view can regain focus after its decorations were computed. Always
    // leave a real line box under the caret, including in a brand new draft.
    "&.pg-live > .cm-scroller > .cm-content > .cm-line.pg-separator:not(.cm-activeLine), &.pg-live:not(.cm-focused) > .cm-scroller > .cm-content > .cm-line.pg-separator": {
      height: "0.02px", lineHeight: "0.02px", paddingBlock: "0",
    },
    "&.pg-live .cm-line.pg-latin-prose": { lineHeight: String(latinLine(body.line_spacing)) },
    "&.pg-live .pg-latin-prose .pg-cjk": { lineHeight: String(wordLine(body.line_spacing)) },
    "&.pg-live .cm-line.pg-hard-break": { textIndent: "0", paddingTop: "0" },
    "&.pg-live .cm-line.pg-before-break": { paddingBottom: "0" },
    "&.pg-live .cm-line.pg-table-caption": {
      fontFamily: family(tableCaption), fontSize: pt(tableCaption.font_size_pt),
      textAlign: tableCaption.align, textIndent: "0", lineHeight: String(wordLine(1.25)),
      color: "var(--cm-link)", ...spacing(tableCaption, tableCaption.font_size_pt),
    },
    "&.pg-live .cm-line.pg-figure-caption": {
      fontFamily: family(caption), fontSize: pt(caption.font_size_pt),
      textAlign: caption.align ?? "center", textIndent: "0", lineHeight: String(wordLine(1.25)),
      color: "var(--cm-link)", ...spacing(caption, caption.font_size_pt),
    },
    "&.pg-live .pg-quote": {
      borderLeft: "3px solid " + blockquote.border_color, paddingLeft: "1em", textIndent: "0",
      color: adaptColorForPaper(blockquote.text_color, dark), fontStyle: blockquote.italic ? "italic" : "normal",
    },
    "&.pg-live .pg-code": { fontFamily: JSON.stringify(fonts.mono_font) + ", monospace", background: "var(--surface-2)" },
    "&.pg-live .pg-link": { color: "var(--pagella-accent)", textDecoration: "underline" },
    "&.pg-live .pg-comment-mark": {
      display: "inline-block", width: "2.5px", height: "1.08em", margin: "0 2px",
      verticalAlign: "-0.16em", borderRadius: "999px", background: "var(--pagella-accent)",
      cursor: "text", userSelect: "none",
      transition: "background-color 120ms ease, box-shadow 120ms ease",
    },
    "&.pg-live .pg-comment-mark:hover, &.pg-live .pg-comment-mark[data-comment-active=\"true\"]": {
      boxShadow: "0 0 0 2px var(--pagella-accent-fill)",
    },
    "&.pg-live sup.pg-ref-widget": { fontSize: "0.75em", lineHeight: "0", verticalAlign: "super", top: "auto" },
    "&.pg-live .pg-ref": { color: "var(--cm-link)", textDecoration: "none" },
    "&.pg-live .pg-ref-widget": { color: "var(--cm-link)", textDecoration: "none", cursor: "text" },
    // A block inside an inline replacement used to put CodeMirror's two
    // caret buffers on separate text lines, adding two rows to every formula.
    "&.pg-live .cm-line:has(> :is(.pg-equation, .pg-figure:not(.pg-figure-image), .pg-figure-group:not(.pg-figure-group-editing)))": {
      textIndent: "0", lineHeight: "0", paddingBlock: "0",
    },
    "&.pg-live .pg-equation, &.pg-live .pg-figure": {
      display: "block", maxHeight: px(pageHeightPx - padTop - padBottom - 24), textIndent: "0", overflowX: "auto", maxWidth: "100%", cursor: "text",
    },
    "&.pg-live .pg-equation": {
      display: "inline-grid", width: "100%", verticalAlign: "top", alignItems: "center",
      gridTemplateColumns: "var(--pg-eq-left, 1fr) minmax(0, auto) var(--pg-eq-right, 1fr)",
      lineHeight: "normal", textAlign: math?.block_align ?? "center",
    },
    "&.pg-live .pg-equation[data-number]": { paddingBlock: px(points(4)) },
    "&.pg-live .pg-math-body": {
      gridColumn: "2", width: "max-content", justifySelf: math?.block_align ?? "center",
      fontSize: pt(math && !math.block_follow_body_size ? math.block_size_pt : body.font_size_pt),
    },
    "&.pg-live .pg-math-tag": { gridColumn: "3", textAlign: "right", whiteSpace: "nowrap", fontSize: pt(body.font_size_pt), color: "var(--cm-link)" },
    "&.pg-live .cm-line.pg-math-edit-line, &.pg-live .cm-line.cm-activeLine.pg-math-edit-line": {
      textIndent: "0", textAlign: "left",
      fontFamily: JSON.stringify(fonts.mono_font) + ", 'Fira Code', Consolas, monospace",
      fontSize: "0.9em", lineHeight: "1.55",
      background: "var(--surface-1)",
      borderLeft: "1px solid var(--border-subtle)",
      borderRight: "1px solid var(--border-subtle)",
      borderRadius: "0",
      paddingInline: "12px", paddingTop: "2px", paddingBottom: "2px",
      marginTop: "0", marginBottom: "0",
      position: "relative",
      boxShadow: "none",
    },
    "&.pg-live .cm-line.pg-math-edit-line:not(.pg-math-edit-last), &.pg-live .cm-line.cm-activeLine.pg-math-edit-line:not(.pg-math-edit-last)": {
      paddingBottom: "3px",
      marginBottom: "-1px",
    },
    "&.pg-live .cm-line.pg-math-edit-first, &.pg-live .cm-line.cm-activeLine.pg-math-edit-first": {
      borderTop: "1px solid var(--border-subtle)",
      borderTopLeftRadius: "6px", borderTopRightRadius: "6px",
      paddingTop: "6px", marginTop: "4px",
    },
    "&.pg-live .cm-line.pg-math-edit-last, &.pg-live .cm-line.cm-activeLine.pg-math-edit-last": {
      borderBottom: "1px solid var(--border-subtle)",
      borderBottomLeftRadius: "6px", borderBottomRightRadius: "6px",
      paddingBottom: "6px",
    },
    "&.pg-live .pg-equation.pg-equation-preview": {
      gridTemplateColumns: "1fr auto 1fr",
      marginTop: "4px", marginBottom: "6px",
      paddingBlock: "6px", paddingInline: "8px",
      borderRadius: "6px",
      background: "color-mix(in srgb, var(--surface-1) 55%, transparent)",
      border: "1px dashed var(--border-subtle)",
      pointerEvents: "none",
    },
    "&.pg-live .pg-equation.pg-equation-preview .pg-math-tag": {
      justifySelf: "end",
    },
    "&.pg-live .pg-math-body .katex, &.pg-live .pg-inline-math .katex": { fontSize: "1em" },
    "&.pg-live .pg-equation .katex-display, &.pg-live .pg-equation .katex-display > .katex": { margin: "0", textAlign: "inherit" },
    "&.pg-live .pg-figure-group": {
      display: "inline-flex", width: "100%", verticalAlign: "top", alignItems: "start",
      flexWrap: "wrap", justifyContent: "center", textIndent: "0", cursor: "text",
    },
    "&.pg-live .pg-figure-group > .pg-figure": {
      width: "50%", boxSizing: "border-box", paddingInline: px(points(2.25)), textAlign: "center !important",
    },
    "&.pg-live .pg-group-title": {
      display: "block", width: "100%", textAlign: "center", fontFamily: family(caption), fontSize: pt(caption.font_size_pt),
      color: "var(--cm-link)", lineHeight: String(wordLine(1.25)), ...spacing(caption, caption.font_size_pt),
    },
    "&.pg-live .pg-figure": { ...spacing(rules.image, body.font_size_pt), lineHeight: "0" },
    "&.pg-live .cm-line > .pg-figure:not(.pg-figure-image)": { display: "inline-block", width: "100%", verticalAlign: "top" },
    "&.pg-live .cm-line > .pg-figure-image": { display: "block", width: "100%", verticalAlign: "top" },
    "&.pg-live .pg-figure img": { display: "inline-block", verticalAlign: "top", height: "auto", objectFit: "contain", maxHeight: px(pageHeightPx - padTop - padBottom - 60) },
    "&.pg-live .pg-figure > .pg-figure-caption-text": { display: "block", fontFamily: family(caption), fontSize: pt(caption.font_size_pt), color: "var(--cm-link)", lineHeight: String(wordLine(1.25)), ...spacing(caption, caption.font_size_pt), textAlign: caption?.align ?? "center" },
    "&.pg-live .pg-caption-edit": {
      display: "inline", font: "inherit", color: "inherit", textAlign: "inherit", lineHeight: "inherit",
      background: "transparent", border: "0", outline: "none", padding: "0", margin: "0",
      whiteSpace: "inherit", cursor: "text", caretColor: "currentColor", userSelect: "text",
    },
    "&.pg-live .tbl-table-widget": {
      padding: "0", marginLeft: "0", overflow: "visible", contain: "none",
      "--tbl-style-font-family": family(table), "--tbl-style-font-size": pt(table.font_size_pt),
      "--tbl-theme-row-background": "transparent", "--tbl-theme-odd-row-background": "transparent",
      "--tbl-theme-even-row-background": table.style === "grid" && !dark ? table.stripe_bg : "transparent",
      "--tbl-theme-header-row-background": table.style === "grid" && !dark ? table.header_bg : "transparent",
      "--tbl-theme-border-color": table.style === "grid" ? (dark ? "#52525b" : table.border_color) : "transparent",
      "--tbl-theme-text-color": adaptColorForPaper(body.color, dark),
      "--pg-table-rule-color": adaptColorForPaper(body.color, dark),
    },
    "&.pg-live .tbl-table-widget[data-paginated]": {
      position: "relative",
    },
    "&.pg-live .tbl-table-widget > .pg-margin": {
      position: "absolute", insetInline: "0", zIndex: "300", pointerEvents: "auto",
    },
    // Percentage-height nested editors can absorb the page gap in a table
    // cell and cause the next measurement to count that space again.
    "&.pg-live .tbl-table-widget[data-paginated] .tbl-cell-view, &.pg-live .tbl-table-widget[data-paginated] .tbl-cell-editor, &.pg-live .tbl-table-widget[data-paginated] .tbl-cell-editor .cm-editor": {
      height: "auto",
    },
    "&.pg-live .pg-repeated-header": {
      display: "flex", alignItems: "center", justifyContent: "center", fontFamily: family(table),
      fontSize: pt(table.font_size_pt), color: adaptColorForPaper(table.header_text, dark),
      textAlign: table.align ?? "center", background: "var(--tbl-theme-header-row-background)",
      fontWeight: "normal", boxSizing: "border-box", overflow: "hidden", whiteSpace: "normal",
      ...(table.style === "three_line"
        ? { borderBottom: "1px solid var(--pg-table-rule-color)" }
        : { border: "1px solid var(--tbl-theme-border-color)" }),
    },
    "&.pg-live .pg-repeated-cell": {
      flexShrink: "0", padding: pt(4.5) + " " + pt(6.5), boxSizing: "border-box",
      lineHeight: "1.46", overflowWrap: "break-word", whiteSpaceCollapse: "break-spaces",
    },
    "&.pg-live .pg-repeated-header .pg-repeated-cell:not(:last-child)": {
      ...(table.style === "grid" ? { borderInlineEnd: "1px solid var(--tbl-theme-border-color)" } : {}),
    },
    "&.pg-live .tbl-table-wrapper": {
      width: table.full_width ? "100%" : "fit-content", marginInline: "auto",
    },
    "&.pg-live .tbl-table": {
      width: table.full_width ? "100%" : "auto", marginInline: "auto",
    },
    "&.pg-live .tbl-table [data-pg-covered-cell]": { display: "none" },
    "&.pg-live .tbl-table[data-pg-cross-head] > thead, &.pg-live .tbl-table[data-pg-cross-head] > tbody": {
      display: "contents",
    },
    "&.pg-live .tbl-table .tbl-cell": {
      padding: "0", paddingTop: "var(--pg-row-gap, 0px)", textAlign: table.align ?? "center", verticalAlign: "middle",
      ...(table.style === "three_line" ? { borderWidth: "0" } : {}),
    },
    ...(table.style === "three_line" ? {
      // Keep the top and bottom rules on the actual first and last rows.
      // Table-level borders do not move when pagination shifts rows down.
      "&.pg-live .tbl-table .tbl-table-head .tbl-cell": { borderTop: "2px solid var(--pg-table-rule-color)" },
      "&.pg-live .tbl-table .tbl-table-body .tbl-table-row:last-child .tbl-cell, &.pg-live .tbl-table .tbl-cell[data-pg-span-bottom]": {
        borderBottom: "2px solid var(--pg-table-rule-color)",
      },
    } : {}),
    // The table extension has separate read and edit surfaces. Apply Word's
    // cell margins once so entering a cell doesn't move the rows below it.
    "&.pg-live .tbl-table .tbl-cell-view, &.pg-live .tbl-table .tbl-cell-editor .cm-content": {
      padding: pt(4.5) + " " + pt(6.5), margin: "0", minHeight: "0", boxSizing: "border-box",
      fontFamily: family(table), fontSize: pt(table.font_size_pt), lineHeight: "1.46",
    },
    "&.pg-live .tbl-cell-view .pg-table-math, &.pg-live .pg-repeated-cell .pg-table-math": {
      display: "inline-block", verticalAlign: "middle", whiteSpace: "nowrap", lineHeight: "1.2",
      pointerEvents: "none",
    },
    "&.pg-live .tbl-cell-view .pg-table-math-content": { pointerEvents: "none" },
    "&.pg-live .tbl-table .tbl-cell.tbl-header-cell": {
      fontWeight: "normal",
      "--tbl-theme-text-color": adaptColorForPaper(table.header_text, dark),
      position: "relative",
      ...(table.style === "three_line" ? { borderBottom: "1px solid var(--pg-table-rule-color)" } : {}),
    },
    "&.pg-live .tbl-table .pg-col-resize-handle": {
      position: "absolute",
      top: "0",
      right: "-5px",
      bottom: "0",
      width: "10px",
      cursor: "col-resize",
      zIndex: "8",
      userSelect: "none",
      touchAction: "none",
    },
    "&.pg-live .tbl-table .pg-col-resize-handle::after": {
      content: '""',
      position: "absolute",
      top: "10%",
      bottom: "10%",
      left: "4px",
      width: "2px",
      borderRadius: "999px",
      background: "transparent",
      transition: "background-color 120ms ease",
    },
    "&.pg-live .tbl-table .pg-col-resize-handle:hover::after, &.pg-live .tbl-table .pg-col-resize-handle.pg-col-resize-active::after": {
      background: "var(--accent)",
    },
    ...Object.fromEntries(headings.map(h => ["&.pg-live .cm-line.pg-h" + h.level, {
      fontFamily: family(h), fontWeight: h.bold ? "700" : "400", fontSize: pt(h.size_pt),
      color: adaptColorForPaper(h.color, dark), lineHeight: String(wordLine(1.25)), textAlign: h.align || "left", textIndent: "0",
      ...spacing(h, h.size_pt),
    }])),
    "&.pg-live .cm-line.pg-heading > span": { color: "inherit", fontWeight: "inherit" },
  });
}

function sourceLineNumbersPlugin(): Extension {
  function decorate(view: EditorView) {
    const ranges: Range<Decoration>[] = [];
    const { doc } = view.state;
    const { from, to } = view.viewport;
    for (let pos = from; pos <= to;) {
      const line = doc.lineAt(pos);
      ranges.push(Decoration.line({ attributes: { "data-line-num": String(line.number) } }).range(line.from));
      pos = line.to + 1;
    }
    return Decoration.set(ranges, true);
  }
  return ViewPlugin.fromClass(class {
    decorations;
    constructor(view: EditorView) { this.decorations = decorate(view); }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = decorate(update.view);
      }
    }
  }, { decorations: (plugin) => plugin.decorations });
}

/**
 * Centered paper container for Source mode so toggling between Live editing
 * and Markdown source stays visually grounded on the exact same page shell
 * without layout jumps or external gutter strips. Line numbers render inside
 * the paper's left margin so the active-line highlight spans across them.
 */
export function sourcePaperTheme(
  rules: MdToWordRules,
  dark: boolean,
  highlight: boolean,
  showLineNumbers = true,
): Extension {
  const { fonts, body } = rules;
  const { pageWidthPx, pageHeightPx, padLeft, padRight, padTop, padBottom } = paperMetrics(rules.page);
  const px = (n: number) => `${n}px`;
  const pt = (n: number) => px(fontPixels(n));
  const paper = dark ? "dark" : "light";
  const monoStack = [fonts.mono_font, fonts.cn_font].filter(Boolean).map(f => JSON.stringify(f)).join(",") + ", ui-monospace, monospace";
  const gutter = `${Math.min(44, Math.max(26, padLeft - 8))}px`;
  return [
    EditorView.editorAttributes.of({ class: "pg-source" }),
    EditorView.editorAttributes.of((view) => view.state.selection.main.empty ? null : { class: "pg-has-selection" }),
    showLineNumbers ? sourceLineNumbersPlugin() : [],
    sharedTheme({
      "&.pg-source": { background: "var(--surface-1)", "--cm-caret": adaptColorForPaper(body.color, dark) },
      "&.pg-source > .cm-scroller": {
        background: "var(--surface-1)",
        alignItems: "flex-start",
        padding: "14px 16px var(--editor-pad-bottom, 60vh)",
        lineHeight: String(wordLine(body.line_spacing)),
      },
      "&.pg-source > .cm-scroller > .cm-content": {
        "--pg-source-gutter": gutter,
        flex: "0 0 " + px(pageWidthPx),
        minWidth: px(pageWidthPx),
        minHeight: px(pageHeightPx),
        margin: "0 auto",
        fontFamily: monoStack,
        fontFeatureSettings: "normal",
        fontSize: pt(Math.max(9.5, body.font_size_pt - 0.5)),
        color: adaptColorForPaper(body.color, dark),
        caretColor: adaptColorForPaper(body.color, dark),
        padding: px(padTop) + " " + px(padRight) + " " + px(padBottom) + " " + px(padLeft),
        background: "var(--pagella-paper-" + paper + ")",
        boxShadow: "0 0 0 1px var(--pagella-paper-ring-" + paper + "), 0 4px 14px #00000010",
      },
      "&.pg-source .cm-content > .cm-line": {
        paddingInline: "0",
        paddingBlock: "1px",
        lineHeight: "1.65",
        textIndent: "0",
        textAlign: "left",
      },
      "&.pg-source .cm-content > .cm-line[data-line-num]": {
        position: "relative",
        marginLeft: "calc(-1 * var(--pg-source-gutter))",
        paddingLeft: "var(--pg-source-gutter)",
      },
      "&.pg-source .cm-content > .cm-line[data-line-num]::before": {
        content: "attr(data-line-num)",
        position: "absolute",
        left: "6px",
        top: "1px",
        height: "calc(1.65em / 0.82)",
        width: "max(16px, calc(var(--pg-source-gutter) - 18px))",
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-end",
        lineHeight: "1",
        fontSize: "0.82em",
        color: "var(--text-muted)",
        opacity: "0.75",
        userSelect: "none",
        pointerEvents: "none",
        fontVariantNumeric: "tabular-nums",
      },
      "&.pg-source .cm-content > .cm-line.cm-activeLine[data-line-num]::before": {
        color: "var(--text-secondary)",
        opacity: "1",
      },
      "&.pg-source .cm-line.cm-activeLine": {
        boxShadow: "none",
        background: highlight ? "var(--pg-active-line, var(--pagella-accent-fill))" : "transparent",
        backgroundClip: "border-box",
        borderRadius: "4px",
      },
      "&.pg-source.pg-has-selection .cm-line.cm-activeLine": {
        background: "transparent",
      },
      "&.pg-source .cm-content ::selection": { backgroundColor: "var(--cm-selection-bg)" },
    }),
  ];
}

const keptBlankLines = StateField.define<ReadonlySet<number>>({
  create: () => new Set(),
  update(prev, tr) {
    if (!tr.docChanged) return prev;
    const next = new Set<number>();
    const { doc } = tr.state;
    const oldDoc = tr.startState.doc;
    for (const oldPos of prev) {
      const mapped = tr.changes.mapPos(oldPos, -1);
      if (mapped >= 0 && mapped <= doc.length) {
        const line = doc.lineAt(mapped);
        if (line.text.trim() === "") next.add(line.from);
      }
    }
    const oldLast = lastNonBlankLineNumber(oldDoc);
    const newLast = lastNonBlankLineNumber(doc);
    // When typing on any trailing blank line advances lastNonBlank, keep every
    // blank line between the previous end-of-content and the new one expanded
    // so none of them suddenly collapse and pull the active line upward.
    if (newLast > oldLast && oldLast >= 0) {
      const startLine = Math.max(2, oldLast + 1);
      const endLine = Math.min(doc.lines, newLast - 1);
      for (let n = startLine; n <= endLine; n++) {
        const line = doc.line(n);
        if (line.text.trim() === "") {
          next.add(line.from);
        }
      }
    }
    // Also guard the line immediately above the edited line if it was not a
    // collapsed separator before this transaction.
    const head = tr.state.selection.main.head;
    const editedLine = doc.lineAt(Math.min(head, doc.length));
    if (editedLine.text.trim() !== "" && editedLine.number >= 3) {
      const above = doc.line(editedLine.number - 1);
      if (above.text.trim() === "" && !next.has(above.from)) {
        const oldAbovePos = Math.min(oldDoc.length, Math.max(0, tr.changes.invert(oldDoc).mapPos(above.from, -1)));
        const oldAboveLine = oldDoc.lineAt(oldAbovePos);
        if (oldAboveLine.text.trim() === "" && !isParagraphSeparatorBlankLine(oldDoc, oldAboveLine.number, oldLast)) {
          next.add(above.from);
        }
      }
    }
    return next.size === prev.size && [...next].every(v => prev.has(v)) ? prev : next;
  },
});

export function liveEditing(rules: MdToWordRules, dark: boolean, path: string, folders: string[], name: string, provider: ReferenceProvider | null): Extension {
  const metrics = paperMetrics(rules.page);
  const textWidth = metrics.pageWidthPx - metrics.padLeft - metrics.padRight;
  const groupField = provider && rules.image.show_caption ? figureGroups(rules, provider, path, folders, textWidth) : null;
  const reference = provider?.createSyntax(rules.recognition);
  let inlineCaption: { view: EditorView; element: HTMLElement; commit: () => void; cancel: () => void; map: (changes: ChangeDesc) => void } | null = null;
  let commentsDoc: EditorState["doc"] | null = null;
  let commentsCache: MarkdownComment[] = [];
  let commentAtomicRanges: ReturnType<typeof Decoration.set> = Decoration.none;
  const docComments = (doc: EditorState["doc"]) => {
    if (doc !== commentsDoc) {
      commentsDoc = doc;
      commentsCache = parseHtmlComments(doc.toString()).filter(comment => !isLayoutComment(comment));
      commentAtomicRanges = commentsCache.length
        ? Decoration.set(commentsCache.map(comment => Decoration.mark({}).range(comment.from, comment.to)), true)
        : Decoration.none;
    }
    return commentsCache;
  };

  function openInlineCaption(view: EditorView, host: HTMLElement, altFrom: number, original: string, event: MouseEvent) {
    inlineCaption?.commit();
    const ownerDocument = view.dom.ownerDocument;
    const originalText = host.textContent ?? "";
    const title = reference?.caption(`![${original}](probe)`)?.title ?? "";
    const range = captionTitleRange(original, originalText, title);
    if (!range || !host.isConnected) return false;
    const savedCaret = ownerDocument.caretRangeFromPoint(event.clientX, event.clientY);
    const offset = savedCaret && host.contains(savedCaret.startContainer) ? savedCaret.startOffset : range.displayTo;
    let from = altFrom + range.sourceFrom;
    let to = altFrom + range.sourceTo;
    const originalTitle = original.slice(range.sourceFrom, range.sourceTo);
    const element = ownerDocument.createElement("span");
    element.className = "pg-caption-edit";
    element.contentEditable = "plaintext-only";
    element.tabIndex = -1;
    element.spellcheck = false;
    element.textContent = originalText.slice(range.displayFrom, range.displayTo);
    host.replaceChildren(originalText.slice(0, range.displayFrom), element, originalText.slice(range.displayTo));
    let done = false;
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      if (inlineCaption?.element === element) inlineCaption = null;
      const value = captionTitleText(element.textContent ?? "");
      if (element.parentElement === host) host.textContent = originalText;
      if (!commit || !value.trim() || value === originalTitle) return;
      const state = view.state;
      if (from < 0 || to > state.doc.length || state.doc.sliceString(from, to) !== originalTitle) return;
      view.dispatch({ changes: { from, to, insert: value }, userEvent: "input" });
    };
    inlineCaption = { view, element, commit: () => finish(true), cancel: () => finish(false), map: changes => {
      if (changes.touchesRange(from, to)) { finish(false); return; }
      from = changes.mapPos(from, 1);
      to = changes.mapPos(to, -1);
    } };
    element.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter") {
        event.preventDefault();
        finish(true);
        view.focus();
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
        view.focus();
      }
    });
    element.addEventListener("keyup", event => event.stopPropagation());
    for (const name of ["beforeinput", "input", "compositionstart", "compositionupdate", "compositionend", "paste", "cut", "copy", "mousedown", "click", "pointerdown"]) {
      element.addEventListener(name, event => event.stopPropagation());
    }
    // Blur can be caused by CodeMirror reconciling DOM; don't dispatch while
    // its update is running. The stale-source guard also protects external edits.
    element.addEventListener("blur", () => queueMicrotask(() => finish(true)));
    element.focus({ preventScroll: true });
    const caret = ownerDocument.createRange();
    if (element.firstChild) caret.setStart(element.firstChild, Math.max(0, Math.min(originalTitle.length, offset - range.displayFrom)));
    else caret.setStart(element, 0);
    caret.collapse(true);
    const selection = ownerDocument.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(caret);
    return true;
  }

  function startGroupCaptionEdit(view: EditorView, groupEl: HTMLElement, titleEl: Element | null, panelEl: Element | null, event: MouseEvent) {
    if (!groupField) return false;
    inlineCaption?.commit();
    if (!groupEl.isConnected) return false;
    const state = view.state;
    const blocks = state.field(groupField, false)?.blocks ?? [];
    if (titleEl) {
      const at = view.posAtDOM(groupEl);
      const block = blocks.find(item => at >= item.from && at <= item.to) ??
        blocks.find(item => at - 1 >= item.from && at - 1 <= item.to);
      if (!block?.total) return false;
      const line = state.doc.line(block.total.line + 1);
      const range = captionSourceRange(line.text, true);
      if (!range) return false;
      return openInlineCaption(view, titleEl as HTMLElement, line.from + range.prefixEnd,
        line.text.slice(range.prefixEnd, range.suffixStart), event);
    }
    if (!panelEl) return false;
    const base = view.posAtDOM(groupEl) + Number(panelEl.getAttribute("data-offset") ?? 0);
    const line = state.doc.lineAt(Math.min(state.doc.length, Math.max(0, base)));
    const range = captionSourceRange(line.text, false);
    const host = panelEl.querySelector<HTMLElement>(".pg-figure-caption-text");
    if (!range || !host) return false;
    return openInlineCaption(view, host, line.from + range.prefixEnd,
      line.text.slice(range.prefixEnd, range.suffixStart), event);
  }

  function decorate(view: EditorView) {
    const { state, viewport } = view;
    if (!state.facet(EditorView.editable)) return Decoration.none;
    const ranges: Range<Decoration>[] = [];
    const { doc } = state;
    const frontmatter = frontmatterLines(doc);
    const lastNonBlank = lastNonBlankLineNumber(doc);
    const keptBlanks = state.field(keptBlankLines, false);
    const hideMetadata = frontmatter && !editing(state, view.hasFocus, 0, doc.line(frontmatter).to);
    const plain = (text: string) => !!text.trim() && !/^\s*(?:#{1,6}\s|[>!|]|[-+*]\s|\d+[.)]\s|\$\$|~~~|\x60{3})/.test(text)
      && !reference?.caption(text);
    const lineClass = (from: number, name: string) => ranges.push(Decoration.line({ class: name }).range(from));
    const groupState = groupField ? state.field(groupField, false) : undefined;
    const groupBlocks = groupState?.blocks ?? [];
    const renderedGroups = new Set(groupState?.active ?? []);
    const refSpans = new Map<number, { from: number; to: number }[]>();
    const captionImageLines = new Set<number>();
    const comments = docComments(doc);
    let commentCursor = 0;
    const overlapsComment = (from: number, to: number) => {
      let lo = 0;
      let hi = comments.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (comments[mid].to <= from) lo = mid + 1;
        else hi = mid;
      }
      return lo < comments.length && comments[lo].from < to && comments[lo].to > from;
    };

    // Editing a figure group keeps the picture grid mounted and exposes only
    // the caption that owns the caret. Other rows collapse in place, which
    // preserves CodeMirror's document positions and editing history.
    for (const block of groupBlocks) {
      if (renderedGroups.has(block)) continue;
      const selection = state.selection.ranges.find(range => range.from <= block.to && range.to >= block.from);
      if (!selection) continue;
      let activePos = selection.head;
      if (activePos < block.from || activePos > block.to) activePos = selection.anchor;
      if (activePos < block.from || activePos > block.to) activePos = block.from;
      let activeLineIdx = doc.lineAt(activePos).number - 1;
      const valid = new Set(block.images.map(image => image.lineStart));
      if (block.total) valid.add(block.total.line);
      if (!valid.has(activeLineIdx)) {
        let closest = -1;
        let distance = Infinity;
        for (const lineIdx of valid) {
          const next = Math.abs(lineIdx - activeLineIdx);
          if (next < distance) {
            closest = lineIdx;
            distance = next;
          }
        }
        if (closest >= 0) activeLineIdx = closest;
      }
      const activeLine = doc.line(activeLineIdx + 1);
      const titleActive = block.total?.line === activeLineIdx;
      const sourceRange = captionSourceRange(activeLine.text, titleActive);
      const panels = block.images.map((image) =>
        new Figure(image.rawPath, image.caption ?? image.alt, image.mdWidthSpec ?? "",
          rules.image, path, folders, textWidth, image.lineStart !== activeLineIdx));
      ranges.push(Decoration.widget({ widget: new FigureGroupEditing(panels), side: -1 }).range(activeLine.from));
      lineClass(activeLine.from, "pg-figure-caption");
      if (sourceRange) {
        const openBracket = activeLine.from + sourceRange.prefixEnd - 1;
        const closeBracket = activeLine.from + sourceRange.suffixStart;
        if (activeLine.text[sourceRange.prefixEnd - 1] === "[")
          ranges.push(Decoration.mark({ class: "cm-math-delim" }).range(openBracket, openBracket + 1));
        if (activeLine.text[sourceRange.suffixStart] === "]")
          ranges.push(Decoration.mark({ class: "cm-math-delim" }).range(closeBracket, closeBracket + 1));
      }
      if (!titleActive && block.total) {
        ranges.push(Decoration.widget({ widget: new GroupTitle(block.total.text), side: 1 }).range(activeLine.to));
      }
      for (let n = block.lineStart + 1; n <= block.lineEnd + 1; n++) {
        if (n - 1 === activeLineIdx) continue;
        const line = doc.line(n);
        lineClass(line.from, "pg-separator");
        if (line.length) ranges.push(Decoration.replace({}).range(line.from, line.to));
      }
    }

    const addReferences = (line: { from: number; text: string }) => {
      const syntax = reference;
      const entry = bibliographyEntry(line.text, syntax);
      if (entry) {
        const from = line.from + entry.start;
        const to = line.from + entry.contentStart;
        if (!editing(state, view.hasFocus, from, to)) {
          ranges.push(Decoration.replace({ widget: new ReferenceWidget(entry.label + " ", from) }).range(from, to));
        }
        refSpans.set(line.from, [{ from, to }]);
        return;
      }
      if (!syntax?.referenceTokens) return;
      const tokens = syntax.referenceTokens(line.text, line.text);
      if (!tokens.length) return;
      const seen = new Set<string>();
      const spans: { from: number; to: number }[] = [];
      for (const token of tokens) {
        if (token.key === null) continue;
        if (token.from < 0 || token.to > line.text.length || token.to <= token.from) continue;
        const id = token.from + ":" + token.to;
        if (seen.has(id)) continue;
        seen.add(id);
        const from = line.from + token.from;
        const to = line.from + token.to;
        spans.push({ from, to });
        const display = token.bibliography ? citationLabel(token.key) : syntax.normalize(token.raw);
        if (editing(state, view.hasFocus, from, to) || !display || (!token.bibliography && display === token.raw)) {
          ranges.push(Decoration.mark({ class: "pg-ref" }).range(from, to));
          if (token.raw.startsWith("["))
            ranges.push(Decoration.mark({ class: "cm-math-delim" }).range(from, from + 1));
          if (token.raw.endsWith("]") && to - from > 1)
            ranges.push(Decoration.mark({ class: "cm-math-delim" }).range(to - 1, to));
        } else {
          ranges.push(Decoration.replace({ widget: new ReferenceWidget(display, from, token.bibliography) }).range(from, to));
        }
      }
      if (spans.length) refSpans.set(line.from, spans);
    };

    for (let pos = viewport.from; pos <= viewport.to;) {
      const line = doc.lineAt(pos);
      while (commentCursor < comments.length && comments[commentCursor].to <= line.from) commentCursor++;
      let lineComments: MarkdownComment[] | null = null;
      for (let ci = commentCursor; ci < comments.length && comments[ci].from <= line.to; ci++) {
        if (comments[ci].to > line.from) (lineComments ??= []).push(comments[ci]);
      }
      if (groupBlocks.some(block => line.from >= block.from && line.from <= block.to)) {
        pos = line.to + 1;
        continue;
      }
      const node = syntaxTree(state).resolveInner(line.from, 1).node;
      let blocked = false;
      for (let current: typeof node | null = node; current; current = current.parent) {
        if (current.name === "Table") {
          // The table widget owns its entire range, including cell math.
          // Skip caption and reference scans for every row in the block.
          pos = doc.lineAt(current.to).to + 1;
          break;
        }
        if (current.name === "FencedCode" || current.name === "CodeBlock" || current.name === "DisplayMath") {
          blocked = true;
          break;
        }
      }
      if (pos > line.to) continue;
      if (!blocked && TABLE_SPANS_COMMENT.test(line.text)) {
        if (!editing(state, view.hasFocus, line.from, line.to)) {
          lineClass(line.from, "pg-separator");
          ranges.push(Decoration.replace({}).range(line.from, line.to));
        }
        pos = line.to + 1;
        continue;
      }
      if (lineComments) {
        for (const comment of lineComments) {
          if (comment.standalone) {
            if (line.number === comment.lineFrom) {
              ranges.push(Decoration.line({
                class: "pg-separator pg-comment-gap",
                attributes: { "data-comment-gap": String(comment.from) },
              }).range(line.from));
            } else {
              lineClass(line.from, "pg-separator");
            }
            if (line.length) ranges.push(Decoration.replace({}).range(line.from, line.to));
            continue;
          }
          const mark = new CommentMark(comment.from);
          const startsHere = comment.from >= line.from && comment.from <= line.to;
          const endsHere = comment.to >= line.from && comment.to <= line.to;
          if (startsHere && endsHere) {
            ranges.push(Decoration.replace({ widget: mark }).range(comment.from, comment.to));
          } else if (startsHere) {
            if (comment.from < line.to) ranges.push(Decoration.replace({ widget: mark }).range(comment.from, line.to));
            else ranges.push(Decoration.widget({ widget: mark, side: 1 }).range(comment.from));
          } else if (endsHere) {
            if (line.from < comment.to) ranges.push(Decoration.replace({}).range(line.from, comment.to));
          } else {
            lineClass(line.from, "pg-separator");
            if (line.length) ranges.push(Decoration.replace({}).range(line.from, line.to));
          }
        }
        pos = line.to + 1;
        continue;
      }
      if (!node.type.is("CodeText") && !node.type.is("CodeMark")) {
        const active = editing(state, view.hasFocus, line.from, line.to);
        const caption = reference?.caption(line.text);
        const captionRange = rules.image.show_caption
          ? captionSourceRange(line.text, false) : null;
        const imageMatch = captionRange ? standaloneMarkdownImage.exec(line.text.trim()) : null;
        if (captionRange && imageMatch) {
          const src = imageMatch[2].trim().replace(/^<|>$/g, "");
          const width = imageMatch[3]?.match(/width\s*=\s*([^\s,}]+)/i)?.[1].replace(/^["']|["']$/g, "") ?? "";
          ranges.push(Decoration.widget({
            widget: new Figure(src, imageMatch[1], width, rules.image, path, folders, textWidth, false),
            side: -1,
          }).range(line.from));
          lineClass(line.from, "pg-figure-caption");
          if (!active) {
            ranges.push(Decoration.replace({}).range(line.from, line.from + captionRange.prefixEnd));
            if (captionRange.suffixStart < line.text.length)
              ranges.push(Decoration.replace({}).range(line.from + captionRange.suffixStart, line.to));
          } else {
            const openBracket = line.from + captionRange.prefixEnd - 1;
            const closeBracket = line.from + captionRange.suffixStart;
            if (line.text[captionRange.prefixEnd - 1] === "[")
              ranges.push(Decoration.mark({ class: "cm-math-delim" }).range(openBracket, openBracket + 1));
            if (line.text[captionRange.suffixStart] === "]")
              ranges.push(Decoration.mark({ class: "cm-math-delim" }).range(closeBracket, closeBracket + 1));
          }
          captionImageLines.add(line.from);
          pos = line.to + 1;
          continue;
        }
        if (hideMetadata && line.number <= frontmatter) {
          lineClass(line.from, "pg-separator");
          if (line.length) ranges.push(Decoration.replace({}).range(line.from, line.to));
        } else if (!active && parseColWidthsComment(line.text)) {
          lineClass(line.from, "pg-separator");
          if (line.length) ranges.push(Decoration.replace({}).range(line.from, line.to));
        } else if (!active && !keptBlanks?.has(line.from) && isParagraphSeparatorBlankLine(doc, line.number, lastNonBlank)) {
          lineClass(line.from, "pg-separator");
        } else if (caption?.kind === "表") {
          lineClass(line.from, "pg-table-caption");
          const trimmed = line.text.trim();
          if (trimmed.startsWith("![") && trimmed.endsWith("]")) {
            const openIdx = line.text.indexOf("![");
            const closeIdx = line.text.lastIndexOf("]");
            if (!active) {
              ranges.push(Decoration.replace({}).range(line.from, line.from + openIdx + 2));
              ranges.push(Decoration.replace({}).range(line.from + closeIdx, line.to));
            } else {
              ranges.push(Decoration.mark({ class: "cm-math-delim" }).range(line.from + openIdx + 1, line.from + openIdx + 2));
              ranges.push(Decoration.mark({ class: "cm-math-delim" }).range(line.from + closeIdx, line.from + closeIdx + 1));
            }
          }
        } else if (plain(line.text)) {
          const runs = proseMetrics(line.text);
          // Avoid collapsing an active pure-Latin draft line (e.g. typing pinyin
          // or English before committing CJK) from wordLine down to latinLine.
          if (runs && (runs.length > 0 || !active)) {
            lineClass(line.from, "pg-latin-prose");
            for (const run of runs)
              ranges.push(Decoration.mark({ class: "pg-cjk" }).range(line.from + run.from, line.from + run.to));
          }
          if (line.number > 1 && plain(doc.line(line.number - 1).text)) lineClass(line.from, "pg-hard-break");
          if (line.number < doc.lines && plain(doc.line(line.number + 1).text)) lineClass(line.from, "pg-before-break");
        }
        if (!blocked && !caption && !(frontmatter && line.number <= frontmatter) && !parseColWidthsComment(line.text)) {
          addReferences(line);
        }
      }
      pos = line.to + 1;
    }
    for (const token of visibleTokens(state, viewport.from, viewport.to, view.hasFocus, rules.heading_auto_number)) {
      const { from, to, kind } = token;
      if (hideMetadata && from <= doc.line(frontmatter).to) continue;
      if (groupBlocks.some(block => from >= block.from && to <= block.to)) continue;
      if (overlapsComment(from, to)) continue;
      const spans = refSpans.get(doc.lineAt(from).from);
      if (spans && (kind === "link" || kind === "hide") && spans.some(span => from < span.to && to > span.from)) continue;
      switch (kind) {
        case "heading":
          ranges.push(Decoration.line({
            class: "pg-heading pg-h" + token.level,
            attributes: token.number ? { "data-number": token.number } : {},
          }).range(from));
          break;
        case "list":
        case "quote":
          ranges.push(Decoration.line({ class: "pg-" + kind }).range(from));
          break;
        case "code":
        case "link":
          ranges.push(Decoration.mark({ class: "pg-" + kind }).range(from, to));
          break;
        case "bullet":
          ranges.push(Decoration.replace({ widget: new Bullet() }).range(from, to));
          break;
        case "hide":
          ranges.push(Decoration.replace({}).range(from, to));
          break;
        case "display":
        case "math":
          if ((kind === "math" ? rules.math?.inline_enabled : rules.math?.block_enabled) !== false)
            ranges.push(formula(state, token));
          break;
        case "image": {
          if (captionImageLines.has(doc.lineAt(from).from)) break;
          const match = state.doc.sliceString(from, to).trim().match(standaloneMarkdownImage);
          if (!match) break;
          const src = match[2].trim().replace(/^<|>$/g, "");
          const width = match[3]?.match(/width\s*=\s*([^\s,}]+)/i)?.[1].replace(/^["']|["']$/g, "") ?? "";
          ranges.push(Decoration.replace({
            widget: new Figure(src, match[1], width, rules.image, path, folders, textWidth, true),
          }).range(from, to));
          break;
        }
      }
    }
    return Decoration.set(ranges, true);
  }
  return [
    EditorView.editorAttributes.of(view => ({ class: needsWindowing(view.state.doc) ? "pg-live pg-windowed" : "pg-live" })),
    EditorView.editorAttributes.of((view) => view.state.selection.main.empty ? null : { class: "pg-has-selection" }),
    // The focus-state fields are created unfocused. If the pane auto-focuses
    // the editor immediately after mount there may be no focus transition
    // left to observe, so publish the real state once on the next microtask.
    ViewPlugin.fromClass(class {
      constructor(view: EditorView) {
        queueMicrotask(() => {
          if (view.dom.isConnected) view.dispatch({ effects: focusEffect.of(view.hasFocus) });
        });
      }
    }),
    keptBlankLines,
    paperTheme(rules, dark),
    pageLayout(rules, name),
    tableColumnResize(),
    tableCellMath(rules.math?.inline_enabled !== false),
    EditorView.focusChangeEffect.of((_, focused) => focusEffect.of(focused)),
    groupField ?? [],
    rules.math?.block_enabled === false ? [] : displayFormulas(),
    ViewPlugin.fromClass(class {
      decorations;
      constructor(readonly view: EditorView) { this.decorations = decorate(view); }
      destroy() { if (inlineCaption?.view === this.view) inlineCaption.cancel(); }
      update(update: ViewUpdate) {
        if (update.docChanged && inlineCaption?.view === update.view) inlineCaption.map(update.changes);
        if (inlineCaption?.view === update.view && update.viewportChanged) {
          const draft = inlineCaption;
          queueMicrotask(() => { if (inlineCaption === draft && !draft.element.isConnected) draft.commit(); });
        }
        if (update.docChanged || update.viewportChanged || update.focusChanged || update.selectionSet ||
          update.transactions.some(tr => tr.effects.some(effect => effect.is(focusEffect))) ||
          syntaxTree(update.startState) !== syntaxTree(update.state) || update.startState.facet(EditorView.editable) !== update.state.facet(EditorView.editable))
          this.decorations = decorate(update.view);
      }
    }, { decorations: plugin => plugin.decorations }),
    EditorView.updateListener.of((update) => {
      update.view.dom.dispatchEvent(new CustomEvent(PAPER_CHANGE_EVENT));
    }),
    EditorView.atomicRanges.of((view) => {
      docComments(view.state.doc);
      return commentAtomicRanges;
    }),
    EditorView.domEventHandlers({
      mousedown(event, view) {
        const target = (event.target as Element).closest(".pg-equation, .pg-inline-math, .pg-figure, .pg-figure-group, .pg-ref-widget, .pg-group-title");
        if (!target || event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey) return false;
        const normalGroup = target.closest(".pg-figure-group:not(.pg-figure-group-editing)");
        // Clicking the image itself in a figure group should not enter edit mode;
        // clicking a sub-caption or group title falls through to native Markdown edit.
        if (normalGroup && target.classList.contains("pg-figure") && !(event.target as Element).closest(".pg-figure-caption-text")) {
          event.preventDefault();
          return true;
        }
        const doc = view.state.doc;
        const clamp = (pos: number) => Math.min(doc.length, Math.max(0, pos));
        const groupState = groupField ? view.state.field(groupField, false) : undefined;
        const blockAt = (pos: number) => groupState?.blocks.find(block => pos >= block.from && pos <= block.to);
        let anchor: number | null = null;
        const referenceFrom = target.getAttribute("data-ref-from");
        if (referenceFrom !== null) {
          anchor = Number(referenceFrom) + 1;
        } else if (target.classList.contains("pg-group-title")) {
          if (groupState) {
            const at = view.posAtDOM(target.closest(".pg-figure-group") ?? target);
            const block = blockAt(at) ?? blockAt(at - 1);
            if (block?.titlePos !== undefined) anchor = block.titlePos;
          }
        } else if (target.closest(".pg-figure-group-editing")) {
          const panel = target.closest(".pg-figure") as HTMLElement | null;
          const grid = target.closest(".pg-figure-group-editing")!;
          const indexAttr = panel?.getAttribute("data-panel-index");
          if (groupState && panel && indexAttr !== null && indexAttr !== undefined) {
            const at = view.posAtDOM(grid);
            const block = blockAt(at) ?? blockAt(at - 1);
            const index = Number(indexAttr);
            if (block && Number.isInteger(index) && block.positions[index] !== undefined) anchor = block.positions[index];
          }
        } else if (target.classList.contains("pg-figure")) {
          const group = target.closest(".pg-figure-group");
          const at = view.posAtDOM(group ?? target) + (group ? Number(target.getAttribute("data-offset") ?? 0) : 0);
          const line = doc.lineAt(clamp(at));
          const leading = line.text.length - line.text.trimStart().length;
          anchor = line.from + leading + (line.text.trimStart().startsWith("![") ? 2 : 0);
        } else {
          const from = view.posAtDOM(target.closest(".pg-figure-group") ?? target) + Number(target.getAttribute("data-offset") ?? 0);
          const offset = target.classList.contains("pg-equation") ? 2 : 1;
          anchor = from + offset;
        }
        if (anchor === null || !Number.isFinite(anchor)) return false;
        event.preventDefault();
        view.dispatch({
          selection: { anchor: clamp(anchor) },
          effects: focusEffect.of(true),
          userEvent: "select.pointer",
        });
        view.focus();
        return true;
      },
    }),
  ];
}
