import type { ReferenceProvider } from "../../plugins/pluginManager";
import { documentBlocks } from "../word/documentBlocks";
import { pageLayout } from "./pageLayout";
import { syntaxTree } from "@codemirror/language";
import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type ViewUpdate } from "@codemirror/view";
import type { MdToWordRules } from "../../types";
import { resolveAndLoadImage, standaloneMarkdownImage } from "../../utils/workspaceImages";
import { adaptColorForPaper, renderKatexCached } from "../word/wordLayout";
import { displayEquation, fontPixels, frontmatterLines, imageWidth, latinLine, paperMetrics, points, proseMetrics, resolveSpacingPx, wordLine } from "../word/paperMetrics";
import { displayRanges, editing, visibleTokens, type LiveToken } from "./liveSyntax";

class Formula extends WidgetType {
  constructor(readonly expr: string, readonly display: boolean) { super(); }
  eq(other: Formula) { return this.expr === other.expr && this.display === other.display; }
  toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument;
    const el = doc.createElement("span");
    el.className = this.display ? "pg-equation" : "pg-inline-math";
    el.setAttribute("aria-label", this.expr);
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
  ignoreEvent() { return false; }
}

function formula(state: EditorState, token: LiveToken) {
  const display = token.kind === "display";
  const trim = display ? 2 : 1;
  const expr = state.doc.sliceString(token.from + trim, token.to - trim).trim();
  return Decoration.replace({ widget: new Formula(expr, display) }).range(token.from, token.to);
}

const focusEffect = StateEffect.define<boolean>();
function displayFormulas() {
  const build = (state: EditorState, focused: boolean, blocks = displayRanges(state)) => ({
    blocks, focused,
    decorations: state.facet(EditorView.editable)
      ? Decoration.set(blocks.filter(b => !editing(state, focused, b.from, b.to)).map(b => formula(state, b)))
      : Decoration.none,
  });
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

class Figure extends WidgetType {
  constructor(readonly path: string, readonly alt: string, readonly width: string,
    readonly config: MdToWordRules["image"], readonly docPath: string, readonly folders: string[], readonly zoom: number, readonly textWidth: number) { super(); }
  eq(other: Figure) {
    return this.path === other.path && this.alt === other.alt && this.width === other.width &&
      this.zoom === other.zoom && this.textWidth === other.textWidth && this.config === other.config && this.docPath === other.docPath && this.folders === other.folders;
  }
  toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument;
    const wrap = doc.createElement("span");
    wrap.className = "pg-figure";
    wrap.style.textAlign = this.config.align;
    const image = doc.createElement("img");
    image.alt = this.alt || this.path;
    const max = this.textWidth * Math.min(100, Math.max(10, this.config.max_width_pct)) / 100;
    image.style.maxWidth = "min(100%, " + max + "px)";
    image.style.width = this.config.respect_md_width === false ? max + "px" : imageWidth(this.width, this.zoom, this.textWidth);
    if (this.config.border_enabled) image.style.border = "1px solid " + this.config.border_color;
    image.onload = () => {
      if (!image.style.width && image.naturalWidth) image.style.width = points(image.naturalWidth) * this.zoom + "px";
      view.requestMeasure();
    };
    wrap.append(image);
    if (this.alt && this.config.show_caption) {
      const caption = doc.createElement("span");
      caption.textContent = this.alt;
      wrap.append(caption);
    }
    if (/^(https?:\/\/|data:image\/)/i.test(this.path)) image.src = this.path;
    else void resolveAndLoadImage(this.path, this.docPath, this.folders, { retryMissing: true }).then(asset => {
      if (asset && wrap.isConnected) image.src = URL.createObjectURL(asset.blob);
    });
    return wrap;
  }
  destroy(dom: HTMLElement) {
    const image = dom.querySelector("img");
    if (image?.src.startsWith("blob:")) URL.revokeObjectURL(image.src);
  }
  ignoreEvent() { return false; }
}

class FigureGroup extends WidgetType {
  constructor(readonly panels: { figure: Figure; offset: number }[], readonly title: string) { super(); }
  eq(other: FigureGroup) {
    return this.title === other.title && this.panels.length === other.panels.length &&
      this.panels.every(({ figure, offset }, i) => offset === other.panels[i].offset && figure.eq(other.panels[i].figure));
  }
  toDOM(view: EditorView) {
    const grid = view.dom.ownerDocument.createElement("span");
    grid.className = "pg-figure-group";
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
  ignoreEvent() { return false; }
}

function figureGroups(rules: MdToWordRules, provider: ReferenceProvider, path: string, folders: string[], zoom: number, textWidth: number) {
  function groups(state: EditorState) {
    const text = state.doc.toString();
    if (!/!\[.*?[（(][a-z][）)]/i.test(text)) return [];
    const result = [];
    for (const block of documentBlocks(text, rules, provider)) {
      if (block.kind !== "figure_group" || block.lineEnd >= state.doc.lines) continue;
      const from = state.doc.line(block.lineStart + 1).from;
      const to = state.doc.line(block.lineEnd + 1).to;
      // Word keeps a picture row and its captions together but allows a
      // break between rows. Reveal the whole group's Markdown when editing.
      const rows = [];
      for (let i = 0; i < block.images.length; i += 2) {
        const last = i + 2 >= block.images.length;
        const start = state.doc.line(block.images[i].lineStart + 1).from;
        const end = last ? to : state.doc.line(block.images[i + 2].lineStart + 1).from - 1;
        const panels = block.images.slice(i, i + 2).map(image => ({
          figure: new Figure(image.rawPath, image.caption ?? image.alt, image.mdWidthSpec ?? "", rules.image, path, folders, zoom, textWidth),
          offset: state.doc.line(image.lineStart + 1).from - start,
        }));
        const widget = new FigureGroup(panels, last ? block.total?.text ?? "" : "");
        rows.push(Decoration.replace({ widget }).range(start, end));
      }
      result.push({ from, to, rows });
    }
    return result;
  }
  function build(state: EditorState, focused: boolean, blocks = groups(state)) {
    const active = state.facet(EditorView.editable) ? blocks.filter(b => !editing(state, focused, b.from, b.to)) : [];
    const decorations = Decoration.set(active.flatMap(b => b.rows));
    return { blocks, focused, decorations, active };
  }
  return StateField.define({
    create: state => build(state, false),
    update(previous, tr) {
      const focused = tr.effects.find(e => e.is(focusEffect))?.value ?? previous.focused;
      if (!tr.docChanged && !tr.selection && !tr.reconfigured && focused === previous.focused) return previous;
      return build(tr.state, focused, tr.docChanged ? undefined : previous.blocks);
    },
    provide: field => EditorView.decorations.from(field, value => value.decorations),
  });
}

class Bullet extends WidgetType {
  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement("span");
    el.textContent = "•";
    return el;
  }
  ignoreEvent() { return false; }
}

function paperTheme(rules: MdToWordRules, dark: boolean, zoom: number, highlight: boolean) {
  const { fonts, body, headings, blockquote, math, table } = rules;
  const fallback = { ...fonts, font_size_pt: 10.5, color: "#000000", align: "center" as const,
    space_before_pt: 0, space_after_pt: 0 };
  const caption = rules.figure_caption ?? fallback;
  const tableCaption = rules.table_caption ?? fallback;
  const { pageWidthPx, pageHeightPx, padLeft, padRight, padTop, padBottom } = paperMetrics(rules.page);
  const px = (n: number) => n * zoom + "px";
  const pt = (n: number) => px(fontPixels(n));
  const family = (style: { en_font?: string; cn_font?: string }) =>
    [style.en_font || fonts.en_font, style.cn_font || fonts.cn_font].map(f => JSON.stringify(f)).join(",") + ", sans-serif";
  const spacing = (style: Partial<Pick<typeof body, "space_before_pt" | "space_after_pt" | "space_after_unit" | "space_after_lines" | "space_before_unit" | "space_before_lines">>, size: number) => ({
    paddingTop: px(resolveSpacingPx(style.space_before_pt, style.space_before_unit, style.space_before_lines, size)),
    paddingBottom: px(resolveSpacingPx(style.space_after_pt, style.space_after_unit, style.space_after_lines, size)),
  });
  const paper = dark ? "dark" : "light";
  return EditorView.theme({
    "&.pg-live": { background: "var(--surface-1)", "--cm-caret": adaptColorForPaper(body.color, dark) },
    "&.pg-live > .cm-scroller": { background: "var(--surface-1)", alignItems: "flex-start", padding: "14px 16px var(--editor-pad-bottom, 60vh)", lineHeight: String(wordLine(body.line_spacing)) },
    "&.pg-live > .cm-scroller > .cm-content": {
      "--cm-strong": "currentColor", "--cm-emphasis": "currentColor",
      "--cm-heading": "currentColor", "--cm-list": "currentColor", "--cm-quote": "currentColor",
      flex: "0 0 " + px(pageWidthPx), minWidth: px(pageWidthPx), margin: "0 auto", fontFamily: family(fonts), fontFeatureSettings: "normal",
      fontSize: pt(body.font_size_pt), color: adaptColorForPaper(body.color, dark),
      padding: "0 " + px(padRight) + " 0 " + px(padLeft),
      background: "var(--pagella-paper-" + paper + ")", boxShadow: "0 0 0 1px var(--pagella-paper-ring-" + paper + "), 0 4px 14px #00000010",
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
    "&.pg-live .tbl-cell-editor .cm-line": { padding: "0", textIndent: "0", textAlign: "inherit" },
    "&.pg-live .cm-line.cm-activeLine": { boxShadow: "none", background: highlight ? "var(--pagella-accent-fill)" : "transparent" },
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
      color: adaptColorForPaper(tableCaption.color, dark), ...spacing(tableCaption, tableCaption.font_size_pt),
    },
    "&.pg-live .pg-quote": {
      borderLeft: "3px solid " + blockquote.border_color, paddingLeft: "1em", textIndent: "0",
      color: adaptColorForPaper(blockquote.text_color, dark), fontStyle: blockquote.italic ? "italic" : "normal",
    },
    "&.pg-live .pg-code": { fontFamily: JSON.stringify(fonts.mono_font) + ", monospace", background: "var(--surface-2)" },
    "&.pg-live .pg-link": { color: "var(--pagella-accent)", textDecoration: "underline" },
    // A block inside an inline replacement used to put CodeMirror's two
    // caret buffers on separate text lines, adding two rows to every formula.
    "&.pg-live .cm-line:has(> :is(.pg-equation, .pg-figure, .pg-figure-group))": {
      textIndent: "0", lineHeight: "0", paddingBlock: "0",
    },
    "&.pg-live .pg-equation, &.pg-live .pg-figure": {
      display: "block", maxHeight: px(pageHeightPx - padTop - padBottom - 24), textIndent: "0", overflowX: "auto", maxWidth: "100%", cursor: "text",
    },
    "&.pg-live .pg-equation": {
      display: "inline-grid", width: "100%", verticalAlign: "top", alignItems: "center",
      gridTemplateColumns: "var(--pg-eq-left, 0px) minmax(0, 1fr) var(--pg-eq-right, 0px)",
      lineHeight: "normal", textAlign: math?.block_align ?? "center",
    },
    "&.pg-live .pg-equation[data-number]": { paddingBlock: px(points(4)) },
    "&.pg-live .pg-math-body": {
      gridColumn: "2", width: "max-content", justifySelf: math?.block_align ?? "center",
      fontSize: pt(math && !math.block_follow_body_size ? math.block_size_pt : body.font_size_pt),
    },
    "&.pg-live .pg-math-tag": { gridColumn: "3", textAlign: "right", whiteSpace: "nowrap", fontSize: pt(body.font_size_pt) },
    "&.pg-live .pg-math-body .katex, &.pg-live .pg-inline-math .katex": { fontSize: "1em" },
    "&.pg-live .pg-equation .katex-display, &.pg-live .pg-equation .katex-display > .katex": { margin: "0", textAlign: "inherit" },
    "&.pg-live .pg-figure-group": {
      display: "inline-flex", width: "100%", verticalAlign: "top", alignItems: "end",
      flexWrap: "wrap", justifyContent: "center", textIndent: "0", cursor: "text",
    },
    "&.pg-live .pg-figure-group > .pg-figure": {
      width: "50%", boxSizing: "border-box", paddingInline: px(points(2.25)), textAlign: "center !important",
    },
    "&.pg-live .pg-figure-group > .pg-group-title": {
      width: "100%", textAlign: "center", fontFamily: family(caption), fontSize: pt(caption.font_size_pt),
      color: adaptColorForPaper(caption.color, dark), lineHeight: String(wordLine(1.25)), ...spacing(caption, caption.font_size_pt),
    },
    "&.pg-live .pg-figure": { ...spacing(rules.image, body.font_size_pt), lineHeight: "0" },
    "&.pg-live .cm-line > .pg-figure": { display: "inline-block", width: "100%", verticalAlign: "top" },
    "&.pg-live .pg-figure img": { display: "inline-block", verticalAlign: "top", height: "auto", objectFit: "contain", maxHeight: px(pageHeightPx - padTop - padBottom - 60) },
    "&.pg-live .pg-figure span": { display: "block", fontFamily: family(caption), fontSize: pt(caption.font_size_pt), color: adaptColorForPaper(caption.color, dark), lineHeight: String(wordLine(1.25)), ...spacing(caption, caption.font_size_pt), textAlign: caption?.align ?? "center" },
    "&.pg-live .tbl-table-widget": {
      padding: "0", overflow: "visible", contain: "none",
      "--tbl-style-font-family": family(table), "--tbl-style-font-size": pt(table.font_size_pt),
      "--tbl-theme-row-background": "transparent", "--tbl-theme-odd-row-background": "transparent",
      "--tbl-theme-even-row-background": table.style === "grid" && !dark ? table.stripe_bg : "transparent",
      "--tbl-theme-header-row-background": table.style === "grid" && !dark ? table.header_bg : "transparent",
      "--tbl-theme-border-color": table.style === "grid" ? (dark ? "#52525b" : table.border_color) : "transparent",
      "--tbl-theme-text-color": adaptColorForPaper(body.color, dark),
    },
    "&.pg-live .tbl-table-widget[data-paginated]": {
      position: "relative", paddingBottom: "var(--pg-table-tail)",
    },
    "&.pg-live .tbl-table-widget[data-paginated] .tbl-table-row": { position: "relative" },
    "&.pg-live .tbl-table-widget > .pg-margin": { position: "absolute", insetInline: "0", zIndex: "1" },
    "&.pg-live .pg-repeated-header": {
      display: "flex", alignItems: "center", justifyContent: "center", fontFamily: family(table),
      fontSize: pt(table.font_size_pt), color: adaptColorForPaper(table.header_text, dark),
      textAlign: table.align ?? "center", background: "var(--tbl-theme-header-row-background)",
      borderBottom: "1px solid currentColor", overflow: "hidden", whiteSpace: "normal",
    },
    "&.pg-live .tbl-table-wrapper": {
      width: table.full_width ? "100%" : "fit-content", marginInline: "auto",
    },
    "&.pg-live .tbl-table": {
      width: table.full_width ? "100%" : "auto", marginInline: "auto",
      ...(table.style === "three_line" ? { borderBlock: "2px solid currentColor" } : {}),
    },
    "&.pg-live .tbl-table .tbl-cell": {
      padding: "0", textAlign: table.align ?? "center",
      ...(table.style === "three_line" ? { borderWidth: "0" } : {}),
    },
    // The table extension has separate read and edit surfaces. Apply Word's
    // cell margins once so entering a cell doesn't move the rows below it.
    "&.pg-live .tbl-table .tbl-cell-view, &.pg-live .tbl-table .tbl-cell-editor .cm-content": {
      padding: pt(4.5) + " " + pt(6.5), lineHeight: "1.46",
    },
    "&.pg-live .tbl-table .tbl-cell.tbl-header-cell": {
      "--tbl-theme-text-color": adaptColorForPaper(table.header_text, dark),
      ...(table.style === "three_line" ? { borderBottom: "1px solid currentColor" } : {}),
    },
    ...Object.fromEntries(headings.map(h => ["&.pg-live .cm-line.pg-h" + h.level, {
      fontFamily: family(h), fontWeight: h.bold ? "700" : "400", fontSize: pt(h.size_pt),
      color: adaptColorForPaper(h.color, dark), lineHeight: String(wordLine(1.25)), textAlign: h.align || "left", textIndent: "0",
      ...spacing(h, h.size_pt),
    }])),
    "&.pg-live .cm-line.pg-heading > span": { color: "inherit", fontWeight: "inherit" },
  });
}

export function liveEditing(rules: MdToWordRules, dark: boolean, zoom: number, path: string, folders: string[], name: string, highlight: boolean, provider: ReferenceProvider | null): Extension {
  const metrics = paperMetrics(rules.page);
  const textWidth = (metrics.pageWidthPx - metrics.padLeft - metrics.padRight) * zoom;
  const groups = provider && rules.image.show_caption ? figureGroups(rules, provider, path, folders, zoom, textWidth) : null;
  const reference = provider?.createSyntax(rules.recognition);
  function decorate(view: EditorView) {
    const { state, viewport } = view;
    if (!state.facet(EditorView.editable)) return Decoration.none;
    const ranges: Range<Decoration>[] = [];
    const { doc } = state;
    const frontmatter = frontmatterLines(doc);
    const hideMetadata = frontmatter && !editing(state, view.hasFocus, 0, doc.line(frontmatter).to);
    const plain = (text: string) => !!text.trim() && !/^\s*(?:#{1,6}\s|[>!|]|[-+*]\s|\d+[.)]\s|\$\$|~~~|\x60{3})/.test(text)
      && !reference?.caption(text);
    const lineClass = (from: number, name: string) => ranges.push(Decoration.line({ class: name }).range(from));
    for (let pos = viewport.from; pos <= viewport.to;) {
      const line = doc.lineAt(pos);
      const code = syntaxTree(state).resolveInner(line.from, 1).node;
      if (!code.type.is("CodeText") && !code.type.is("CodeMark")) {
        const active = editing(state, view.hasFocus, line.from, line.to);
        if (hideMetadata && line.number <= frontmatter) {
          lineClass(line.from, "pg-separator");
          if (line.length) ranges.push(Decoration.replace({}).range(line.from, line.to));
        } else if (!line.text.trim() && !active && doc.length > 0) {
          lineClass(line.from, "pg-separator");
        } else if (reference?.caption(line.text)?.kind === "表") {
          lineClass(line.from, "pg-table-caption");
          if (!active && line.text.trim().startsWith("![") && line.text.trim().endsWith("]")) {
            ranges.push(Decoration.replace({}).range(line.from, line.from + line.text.indexOf("![") + 2));
            ranges.push(Decoration.replace({}).range(line.from + line.text.lastIndexOf("]"), line.to));
          }
        } else if (plain(line.text)) {
          const runs = proseMetrics(line.text);
          if (runs) {
            lineClass(line.from, "pg-latin-prose");
            for (const run of runs)
              ranges.push(Decoration.mark({ class: "pg-cjk" }).range(line.from + run.from, line.from + run.to));
          }
          if (line.number > 1 && plain(doc.line(line.number - 1).text)) lineClass(line.from, "pg-hard-break");
          if (line.number < doc.lines && plain(doc.line(line.number + 1).text)) lineClass(line.from, "pg-before-break");
        }
      }
      pos = line.to + 1;
    }
    for (const token of visibleTokens(state, viewport.from, viewport.to, view.hasFocus, rules.heading_auto_number)) {
      const { from, to, kind } = token;
      if (hideMetadata && from <= doc.line(frontmatter).to) continue;
      if (groups && state.field(groups).active.some(b => from >= b.from && to <= b.to)) continue;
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
          const match = state.doc.sliceString(from, to).trim().match(standaloneMarkdownImage);
          if (!match) break;
          const src = match[2].trim().replace(/^<|>$/g, "");
          const width = match[3]?.match(/width\s*=\s*([^\s,}]+)/i)?.[1].replace(/^["']|["']$/g, "") ?? "";
          ranges.push(Decoration.replace({ widget: new Figure(src, match[1], width, rules.image, path, folders, zoom, textWidth) }).range(from, to));
          break;
        }
      }
    }
    return Decoration.set(ranges, true);
  }
  return [
    EditorView.editorAttributes.of({ class: "pg-live" }),
    paperTheme(rules, dark, zoom, highlight),
    pageLayout(rules, zoom, name),
    EditorView.focusChangeEffect.of((_, focused) => focusEffect.of(focused)),
    groups ?? [],
    rules.math?.block_enabled === false ? [] : displayFormulas(),
    ViewPlugin.fromClass(class {
      decorations;
      constructor(view: EditorView) { this.decorations = decorate(view); }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged || update.focusChanged || update.selectionSet ||
          syntaxTree(update.startState) !== syntaxTree(update.state) || update.startState.facet(EditorView.editable) !== update.state.facet(EditorView.editable))
          this.decorations = decorate(update.view);
      }
    }, { decorations: plugin => plugin.decorations }),
    EditorView.domEventHandlers({
      mousedown(event, view) {
        const target = (event.target as Element).closest(".pg-equation, .pg-inline-math, .pg-figure, .pg-figure-group");
        if (!target || event.button !== 0 || event.shiftKey) return false;
        event.preventDefault();
        const from = view.posAtDOM(target.closest(".pg-figure-group") ?? target) + Number(target.getAttribute("data-offset") ?? 0);
        const offset = target.classList.contains("pg-equation") ? 2 : 1;
        view.dispatch({
          selection: { anchor: Math.min(view.state.doc.length, from + offset) },
          effects: focusEffect.of(true),
          userEvent: "select.pointer",
        });
        view.focus();
        return true;
      },
    }),
  ];
}
