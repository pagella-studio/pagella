import { bibliographyEntry, citationLabel } from "../word/bibliography";
import { sharedTheme } from "./sharedTheme";
import type { ReferenceProvider } from "../../plugins/pluginManager";
import { documentBlocks } from "../word/documentBlocks";
import { pageLayout } from "./pageLayout";
import { syntaxTree } from "@codemirror/language";
import { RangeSet, StateEffect, StateField, type ChangeDesc, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, WidgetType, type ViewUpdate } from "@codemirror/view";
import type { MdToWordRules } from "../../types";
import { mountImagePreview, resolveAndLoadImage, standaloneMarkdownImage } from "../../utils/workspaceImages";
import { adaptColorForPaper, renderKatexCached } from "../word/wordLayout";
import { displayEquation, fontPixels, frontmatterLines, imageWidthCss, isBlankContinuationLine, lastNonBlankLineNumber, latinLine, paperMetrics, points, proseMetrics, resolveSpacingPx, shouldCollapseSeparatorBlankLine, wordLine } from "../word/paperMetrics";
import { getActiveEmptyLine, keptBlankLines, wordParagraphExtension } from "./wordParagraph";
import { adaptHighlightForDarkPaper, findHighlightSpans } from "../../utils/markdownHighlight";
import { formatOrderedMarker, normalizeOrderedListStyle, type OrderedListStyle } from "../../utils/orderedList";
import { displayRanges, editing, needsWindowing, visibleTokens, type LiveToken } from "./liveSyntax";
import { parseColWidthsComment, tableColumnResize } from "./tableColWidths";
import { splitInlineMath, tableCellMath } from "./tableCellMath";
import { isLayoutComment, parseHtmlComments, TABLE_SPANS_COMMENT, type MarkdownComment } from "../../utils/markdownComments";
import { parseFigureColsComment, updateImageWidthInLine } from "../../utils/figureLayout";
import { figureRenameSyncAnnotation } from "./figureRename";
import { selectedFigureField, selectFigureEffect } from "./figureSelection";
import { t } from "../../i18n";

export const PAPER_CHANGE_EVENT = "pagella-paper-change";
export const FIGURE_PICK_EVENT = "pagella-figure-pick";

export function figureLineFromTarget(target: EventTarget | null): number | null {
  const el = target instanceof Element ? target : null;
  if (!el || el.closest(".pg-caption-edit")) return null;
  const fig = el.closest<HTMLElement>(".pg-figure[data-figure-line]");
  if (!fig) return null;
  const lineNumber = Number(fig.dataset.figureLine);
  return Number.isInteger(lineNumber) && lineNumber >= 1 ? lineNumber : null;
}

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
const editingCaptionLineEffect = StateEffect.define<number | null>();

const editingCaptionLineField = StateField.define<{ lineNumber: number; lineFrom: number } | null>({
  create: () => null,
  update(value, tr) {
    let next = value;
    if (next && tr.docChanged) {
      const mapped = Math.min(tr.state.doc.length, Math.max(0, tr.changes.mapPos(next.lineFrom, 1)));
      const line = tr.state.doc.lineAt(mapped);
      next = standaloneMarkdownImage.test(line.text.trim())
        ? { lineNumber: line.number, lineFrom: line.from }
        : null;
    }
    for (const effect of tr.effects) {
      if (effect.is(editingCaptionLineEffect)) {
        const lineNo = effect.value;
        if (lineNo !== null && lineNo >= 1 && lineNo <= tr.state.doc.lines) {
          const line = tr.state.doc.line(lineNo);
          next = standaloneMarkdownImage.test(line.text.trim())
            ? { lineNumber: line.number, lineFrom: line.from }
            : null;
        } else {
          next = null;
        }
      } else if (effect.is(selectFigureEffect) && effect.value !== null) {
        next = null;
      } else if (effect.is(focusEffect) && !effect.value) {
        next = null;
      }
    }
    if (next && tr.selection && !tr.effects.some(e => e.is(editingCaptionLineEffect))) {
      const head = Math.min(tr.state.doc.length, Math.max(0, tr.state.selection.main.head));
      if (tr.state.doc.lineAt(head).number !== next.lineNumber) next = null;
    }
    return next;
  },
});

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

function renderFigureCaption(host: HTMLElement, text: string, enabled = true) {
  host.dataset.captionSource = text;
  host.dataset.captionMath = enabled ? "true" : "false";
  const inner = host.ownerDocument.createElement("span");
  inner.className = "pg-figure-caption-inner";
  const parts = enabled ? splitInlineMath(text) : null;
  if (!parts) {
    inner.textContent = text;
  } else {
    inner.replaceChildren(...parts.map(part => {
      if (typeof part === "string") return part;
      const math = host.ownerDocument.createElement("span");
      math.className = "pg-inline-math";
      math.setAttribute("aria-label", part.math);
      math.innerHTML = renderKatexCached(part.math, false);
      return math;
    }));
  }
  host.replaceChildren(inner);
}

const FIGURE_RESIZE_HANDLES = ["nw", "ne", "sw", "se", "w", "e"] as const;
type FigureResizeHandle = (typeof FIGURE_RESIZE_HANDLES)[number];

class Figure extends WidgetType {
  constructor(
    readonly path: string,
    readonly alt: string,
    readonly width: string,
    readonly config: MdToWordRules["image"],
    readonly docPath: string,
    readonly folders: string[],
    readonly textWidth: number,
    readonly showCaption = true,
    readonly selected = false,
    readonly inlineMath = true,
    readonly lineNumber = 0,
  ) { super(); }
  eq(other: Figure) {
    return this.path === other.path &&
      (this.alt === other.alt || !this.showCaption) &&
      this.width === other.width &&
      this.textWidth === other.textWidth &&
      this.config === other.config &&
      this.docPath === other.docPath &&
      this.folders === other.folders &&
      this.showCaption === other.showCaption &&
      this.selected === other.selected &&
      this.inlineMath === other.inlineMath &&
      this.lineNumber === other.lineNumber;
  }
  key() {
    // Keep showCaption, width, selected and lineNumber out of the structural key
    // so selecting or dragging resize handles updates the existing DOM in-place
    // without reloading or flickering.
    return [
      this.path,
      this.textWidth,
      this.docPath,
      this.folders.map(folder => folder.toLowerCase()).join("\u0000"),
      objectId(this.config),
      this.inlineMath,
    ].join("\u0001");
  }
  private applyElementWidth(el: HTMLElement, view?: EditorView, key?: string) {
    const zoomed = (base: number) => `${base}px`;
    const max = this.textWidth * Math.min(100, Math.max(10, this.config.max_width_pct)) / 100;
    el.style.maxWidth = "min(100%, " + zoomed(max) + ")";
    const explicit = this.config.respect_md_width === false ? zoomed(max) : imageWidthCss(this.width, this.textWidth);
    if (explicit) {
      el.style.width = explicit;
    } else if (el instanceof HTMLImageElement && el.naturalWidth) {
      el.style.width = zoomed(points(el.naturalWidth));
    } else if (el instanceof HTMLImageElement) {
      const prior = view && key ? figureSizes.get(view)?.get(key) : undefined;
      el.style.width = prior ? zoomed(points(prior.width)) : "";
    } else {
      el.style.width = zoomed(Math.min(max, 260));
    }
  }
  private attachResizeHandlers(
    view: EditorView,
    wrap: HTMLElement,
    frame: HTMLElement,
    mediaEl: HTMLElement,
    badge: HTMLElement,
  ) {
    const win = view.dom.ownerDocument.defaultView ?? window;
    for (const dir of FIGURE_RESIZE_HANDLES) {
      const handle = view.dom.ownerDocument.createElement("span");
      handle.className = `pg-figure-handle pg-figure-handle-${dir}`;
      handle.dataset.handle = dir;
      handle.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      handle.addEventListener("pointerdown", (downEvent) => {
        if (downEvent.button !== 0) return;
        downEvent.preventDefault();
        downEvent.stopPropagation();
        handle.setPointerCapture?.(downEvent.pointerId);

        const scaleX = view.scaleX || 1;
        const startClientX = downEvent.clientX;
        const startRect = mediaEl.getBoundingClientRect();
        const startWidthLogical = startRect.width / scaleX;
        const baseTextWidth = Math.max(40, this.textWidth);
        const origInlineWidth = mediaEl.style.width;
        const isLeftHandle = dir === "w" || dir === "nw" || dir === "sw";
        const inGroup = Boolean(wrap.closest(".pg-figure-group"));
        const isCentered = inGroup || this.config.align === "center";
        const multiplier = isCentered ? 2 : 1;

        let latestPct = Math.min(100, Math.max(10, Math.round((startWidthLogical / baseTextWidth) * 100)));
        frame.classList.add("pg-figure-resizing");
        badge.textContent = `${latestPct}%`;
        badge.hidden = false;

        const onPointerMove = (moveEvent: PointerEvent) => {
          const rawDx = (moveEvent.clientX - startClientX) / scaleX;
          const signedDx = isLeftHandle ? -rawDx : rawDx;
          const nextWidth = Math.max(baseTextWidth * 0.1, startWidthLogical + signedDx * multiplier);
          latestPct = Math.min(100, Math.max(10, Math.round((nextWidth / baseTextWidth) * 100)));
          const cssWidth = imageWidthCss(`${latestPct}%`, baseTextWidth);
          if (cssWidth) mediaEl.style.width = cssWidth;
          badge.textContent = `${latestPct}%`;
        };

        const cleanup = () => {
          frame.classList.remove("pg-figure-resizing");
          badge.hidden = true;
          win.removeEventListener("pointermove", onPointerMove);
          win.removeEventListener("pointerup", onPointerUp);
          win.removeEventListener("pointercancel", onCancel);
          win.removeEventListener("keydown", onKeyDown, true);
          try { handle.releasePointerCapture?.(downEvent.pointerId); } catch {}
        };

        const onCancel = () => {
          mediaEl.style.width = origInlineWidth;
          cleanup();
        };

        const onKeyDown = (keyEvent: KeyboardEvent) => {
          if (keyEvent.key === "Escape") {
            keyEvent.preventDefault();
            keyEvent.stopPropagation();
            onCancel();
          }
        };

        const onPointerUp = () => {
          cleanup();
          const lineNo = Number(wrap.dataset.figureLine);
          if (!Number.isInteger(lineNo) || lineNo < 1 || lineNo > view.state.doc.lines) return;
          const line = view.state.doc.line(lineNo);
          const updated = updateImageWidthInLine(line.text, `${latestPct}%`);
          if (updated !== line.text) {
            view.dispatch({
              changes: { from: line.from, to: line.to, insert: updated },
              effects: selectFigureEffect.of(lineNo),
              annotations: [figureRenameSyncAnnotation.of(true)],
              userEvent: "input",
            });
          }
          view.requestMeasure();
        };

        win.addEventListener("pointermove", onPointerMove);
        win.addEventListener("pointerup", onPointerUp);
        win.addEventListener("pointercancel", onCancel);
        win.addEventListener("keydown", onKeyDown, true);
      });
      frame.append(handle);
    }
  }
  updateDOM(dom: HTMLElement, view: EditorView) {
    if (dom.dataset.pgKey !== this.key()) return false;
    dom.classList.toggle("pg-figure-image", !this.showCaption);
    dom.classList.toggle("pg-figure-selected", this.selected);
    if (this.lineNumber > 0) dom.dataset.figureLine = String(this.lineNumber);
    const frame = dom.querySelector<HTMLElement>(":scope > .pg-figure-frame");
    if (!frame?.classList.contains("pg-figure-resizing")) {
      const media = frame?.querySelector<HTMLElement>("img, .pg-figure-placeholder");
      if (media) {
        if (media instanceof HTMLImageElement) media.alt = this.alt || this.path;
        this.applyElementWidth(media, view, dom.dataset.pgKey);
      }
    }
    const caption = dom.querySelector<HTMLElement>(":scope > .pg-figure-caption-text");
    const wantCaption = !!(this.alt && this.config.show_caption && this.showCaption);
    if (wantCaption) {
      if (caption) {
        if (this.lineNumber > 0) caption.dataset.captionLine = String(this.lineNumber);
        if (caption.dataset.captionSource !== this.alt && !caption.querySelector(".pg-caption-edit")) {
          renderFigureCaption(caption, this.alt, this.inlineMath);
        }
      } else {
        const next = dom.ownerDocument.createElement("span");
        next.className = "pg-figure-caption-text";
        if (this.lineNumber > 0) next.dataset.captionLine = String(this.lineNumber);
        renderFigureCaption(next, this.alt, this.inlineMath);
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
    wrap.className =
      (this.showCaption ? "pg-figure" : "pg-figure pg-figure-image") +
      (this.selected ? " pg-figure-selected" : "");
    wrap.style.textAlign = this.config.align;
    wrap.dataset.pgKey = this.key();
    if (this.lineNumber > 0) wrap.dataset.figureLine = String(this.lineNumber);

    const frame = doc.createElement("span");
    frame.className = "pg-figure-frame";

    const badge = doc.createElement("span");
    badge.className = "pg-figure-resize-badge";
    badge.hidden = true;

    let mediaEl: HTMLElement;
    if (!this.path.trim()) {
      const placeholder = doc.createElement("span");
      placeholder.className = "pg-figure-placeholder";
      placeholder.innerHTML =
        '<svg class="pg-figure-placeholder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>';
      const hint = doc.createElement("span");
      hint.className = "pg-figure-placeholder-hint";
      hint.textContent = t("editor.figure.placeholderHint");
      placeholder.append(hint);
      placeholder.addEventListener("dblclick", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const lineNo = Number(wrap.dataset.figureLine);
        if (Number.isInteger(lineNo) && lineNo >= 1) {
          view.dom.dispatchEvent(new CustomEvent(FIGURE_PICK_EVENT, {
            bubbles: true,
            detail: { lineNumber: lineNo },
          }));
        }
      });
      this.applyElementWidth(placeholder, view);
      mediaEl = placeholder;
    } else {
      const image = doc.createElement("img");
      image.alt = this.alt || this.path;
      image.draggable = false;
      const zoomed = (base: number) => `${base}px`;
      if (this.config.border_enabled) image.style.border = "1px solid " + this.config.border_color;
      const key = wrap.dataset.pgKey;
      const remember = key.length <= 2048;
      this.applyElementWidth(image, view, remember ? key : undefined);
      const reserve = (width: number, height: number) => {
        const explicit = this.config.respect_md_width === false || Boolean(imageWidthCss(this.width, this.textWidth));
        if (!explicit) image.style.width = zoomed(points(width));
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
      if (/^(https?:\/\/|data:image\/)/i.test(this.path)) image.src = this.path;
      else {
        const urlKey = `${this.path.trim()}|${this.docPath.toLowerCase()}|${this.folders.map(f => f.toLowerCase()).join(";")}`;
        releasePreview.set(wrap, mountImagePreview(view.scrollDOM, image, () =>
          resolveAndLoadImage(this.path, this.docPath, this.folders, { retryMissing: true }), urlKey));
      }
      mediaEl = image;
    }

    frame.append(mediaEl);
    this.attachResizeHandlers(view, wrap, frame, mediaEl, badge);
    frame.append(badge);
    wrap.append(frame);

    if (this.alt && this.config.show_caption && this.showCaption) {
      const caption = doc.createElement("span");
      caption.className = "pg-figure-caption-text";
      if (this.lineNumber > 0) caption.dataset.captionLine = String(this.lineNumber);
      renderFigureCaption(caption, this.alt, this.inlineMath);
      wrap.append(caption);
    }
    return wrap;
  }
  destroy(dom: HTMLElement) {
    releasePreview.get(dom)?.();
    releasePreview.delete(dom);
  }
  ignoreEvent(event: Event) {
    const target = event.target as HTMLElement | null;
    return Boolean(target?.closest?.(".pg-caption-edit, .pg-figure-handle"));
  }
}

interface FigurePanel { figure: Figure; offset: number; }

class FigureGroup extends WidgetType {
  constructor(
    readonly panels: FigurePanel[],
    readonly title: string,
    readonly columns = 2,
    readonly titleLine = 0,
  ) { super(); }
  eq(other: FigureGroup) {
    return this.columns === other.columns && this.title === other.title &&
      this.titleLine === other.titleLine && this.panels.length === other.panels.length &&
      this.panels.every(({ figure, offset }, i) => offset === other.panels[i].offset && figure.eq(other.panels[i].figure));
  }
  structuralKey() {
    return this.columns + "\u0002" + this.panels.map(panel => panel.figure.key()).join("\u0002") + "\u0002" + (this.title ? "1" : "0");
  }
  updateDOM(dom: HTMLElement, view: EditorView) {
    if (dom.dataset.pgKey !== this.structuralKey()) return false;
    dom.style.setProperty("--pg-figure-cols", String(this.columns));
    const row = dom.querySelector<HTMLElement>(":scope > .pg-figure-group-row");
    if (!row) return false;
    const panels = Array.from(row.children).filter(element => element.classList.contains("pg-figure"));
    if (panels.length !== this.panels.length) return false;
    for (let i = 0; i < panels.length; i++) {
      if (!this.panels[i].figure.updateDOM(panels[i] as HTMLElement, view)) return false;
      (panels[i] as HTMLElement).dataset.offset = String(this.panels[i].offset);
    }
    const title = dom.querySelector<HTMLElement>(":scope > .pg-group-title");
    if (title && this.title) {
      if (this.titleLine > 0) title.dataset.captionLine = String(this.titleLine);
      if (title.dataset.captionSource !== this.title && !title.querySelector(".pg-caption-edit")) {
        renderFigureCaption(title, this.title, this.panels[0]?.figure.inlineMath);
      }
    }
    return true;
  }
  toDOM(view: EditorView) {
    const grid = view.dom.ownerDocument.createElement("span");
    grid.className = "pg-figure-group";
    grid.style.setProperty("--pg-figure-cols", String(this.columns));
    grid.dataset.pgKey = this.structuralKey();
    const row = grid.ownerDocument.createElement("span");
    row.className = "pg-figure-group-row";
    for (const { figure, offset } of this.panels) {
      const panel = figure.toDOM(view);
      panel.dataset.offset = String(offset);
      row.append(panel);
    }
    grid.append(row);
    if (this.title) {
      const title = grid.ownerDocument.createElement("span");
      title.className = "pg-group-title";
      if (this.titleLine > 0) title.dataset.captionLine = String(this.titleLine);
      renderFigureCaption(title, this.title, this.panels[0]?.figure.inlineMath);
      grid.append(title);
    }
    return grid;
  }
  destroy(dom: HTMLElement) {
    const row = dom.querySelector(":scope > .pg-figure-group-row") ?? dom;
    this.panels.forEach(({ figure }, index) => {
      const panel = row.children[index] as HTMLElement | undefined;
      if (panel) figure.destroy(panel);
    });
  }
  ignoreEvent(event: Event) {
    return !!(event.target as HTMLElement | null)?.closest?.(".pg-caption-edit, .pg-figure-handle");
  }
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

function figureGroups(rules: MdToWordRules, provider: ReferenceProvider | null, path: string, folders: string[], textWidth: number) {
  type GroupImage = { lineStart: number; rawPath: string; alt: string; caption?: string; mdWidthSpec?: string };
  interface GroupBlock {
    from: number;
    to: number;
    lineStart: number;
    lineEnd: number;
    columns: number;
    images: readonly GroupImage[];
    total?: { text: string; line: number };
    positions: number[];
    titlePos?: number;
  }
  const groupMarker = /(?:!\[.*?[（(][a-z][）)]|<!--\s*figure-cols\s*:\s*[1-6]\s*-->)/i;
  function groups(state: EditorState, text: string): GroupBlock[] {
    const result: GroupBlock[] = [];
    for (const block of documentBlocks(text, rules, provider)) {
      if (block.kind !== "figure_group" || block.lineEnd >= state.doc.lines) continue;
      const from = state.doc.line(block.lineStart + 1).from;
      const to = state.doc.line(block.lineEnd + 1).to;
      const columns = Math.max(1, Math.min(6, block.columns || 2));
      const positions = block.images.map(image => captionPosition(state.doc.line(image.lineStart + 1)));
      const titlePos = block.total ? captionPosition(state.doc.line(block.total.line + 1), true) : undefined;
      result.push({
        from, to, lineStart: block.lineStart, lineEnd: block.lineEnd, columns,
        images: block.images, total: block.total, positions, titlePos,
      });
    }
    return result;
  }
  function buildDecorations(state: EditorState, blocks: GroupBlock[], selectedLine: number | null): DecorationSet {
    if (!state.facet(EditorView.editable) || blocks.length === 0) return Decoration.none;
    const rows: Range<Decoration>[] = [];
    const inlineMath = rules.math?.inline_enabled !== false;
    for (const block of blocks) {
      const { columns, to } = block;
      for (let i = 0; i < block.images.length; i += columns) {
        const last = i + columns >= block.images.length;
        const start = state.doc.line(block.images[i].lineStart + 1).from;
        const end = last ? to : state.doc.line(block.images[i + columns].lineStart + 1).from - 1;
        const panels = block.images.slice(i, i + columns).map((image) => {
          const lineNo = image.lineStart + 1;
          return {
            figure: new Figure(
              image.rawPath,
              image.caption ?? image.alt,
              image.mdWidthSpec ?? "",
              rules.image,
              path,
              folders,
              textWidth,
              true,
              selectedLine === lineNo,
              inlineMath,
              lineNo,
            ),
            offset: state.doc.line(lineNo).from - start,
          };
        });
        const widget = new FigureGroup(
          panels,
          last ? block.total?.text ?? "" : "",
          columns,
          last && block.total ? block.total.line + 1 : 0,
        );
        rows.push(Decoration.replace({ widget }).range(start, end));
      }
    }
    return Decoration.set(rows, true);
  }
  function build(state: EditorState, cached?: { blocks: GroupBlock[]; hasMarker: boolean }) {
    const text = cached ? "" : state.doc.toString();
    const hasMarker = cached?.hasMarker ?? groupMarker.test(text);
    const blocks = cached?.blocks ?? (hasMarker ? groups(state, text) : []);
    const selectedLine = state.field(selectedFigureField, false)?.lineNumber ?? null;
    const decorations = buildDecorations(state, blocks, selectedLine);
    return { blocks, decorations, hasMarker, selectedLine };
  }
  return StateField.define({
    create: state => build(state),
    update(previous, tr) {
      const selectedLine = tr.state.field(selectedFigureField, false)?.lineNumber ?? null;
      const selChanged = selectedLine !== previous.selectedLine;
      if (!tr.docChanged && !tr.reconfigured && !selChanged) return previous;
      if (!tr.docChanged) return build(tr.state, previous);
      if (!previous.hasMarker) {
        let found = false;
        const doc = tr.newDoc;
        tr.changes.iterChangedRanges((_a, _b, from, to) => {
          if (!found) found = groupMarker.test(doc.sliceString(doc.lineAt(from).from, doc.lineAt(to).to));
        });
        if (!found) return selChanged ? build(tr.state, previous) : previous;
      }
      return build(tr.state);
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

class OrderedMarker extends WidgetType {
  constructor(readonly value: number, readonly style: OrderedListStyle) { super(); }
  eq(other: OrderedMarker) { return this.value === other.value && this.style === other.style; }
  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement("span");
    el.className = "pg-ordered-mark";
    el.textContent = formatOrderedMarker(this.value, this.style);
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
      boxShadow: "var(--pagella-paper-shadow-" + paper + ")",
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
      display: "block", marginLeft: px(-padLeft), marginRight: px(-padRight),
      background: "var(--surface-1)",
      boxShadow: dark
        ? "inset 0 8px 12px -6px rgb(0 0 0 / 42%), inset 0 -4px 8px -6px rgb(0 0 0 / 28%)"
        : "inset 0 6px 10px -6px rgb(0 0 0 / 12%), inset 0 -3px 6px -5px rgb(0 0 0 / 7%)",
    },
    "&.pg-live .cm-line:is(.pg-list, .pg-quote) .pg-gutter": { marginLeft: "calc(-1em - " + px(padLeft) + ")" },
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
    "&.pg-live:not(.cm-focused) .cm-content ::selection": { backgroundColor: "var(--cm-selection-bg-blur)" },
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
    "&.pg-live .pg-emphasis": { fontStyle: "italic" },
    "&.pg-live .pg-strong": { fontWeight: "700" },
    "&.pg-live .pg-highlight": { borderRadius: "2px" },
    "&.pg-live .pg-ordered-mark": { display: "inline-block", minWidth: "1.25em", fontVariantNumeric: "tabular-nums" },
    "&.pg-live .pg-link": {
      color: "var(--pagella-accent)", textDecoration: "underline",
      // The table widget's bottom handle extends into the following line.
      position: "relative", zIndex: "201",
    },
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
      display: "inline-block", width: "100%", verticalAlign: "top",
      textIndent: "0", cursor: "text",
    },
    "&.pg-live .pg-figure-group-row": {
      display: "flex",
      flexWrap: "nowrap",
      justifyContent: "center",
      alignItems: "stretch",
      width: "100%",
    },
    "&.pg-live .pg-figure-group-row > .pg-figure": {
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      width: "calc(100% / var(--pg-figure-cols, 2))",
      minWidth: "0",
      overflowX: "visible",
      boxSizing: "border-box",
      paddingInline: px(points(2.25)),
      textAlign: "center !important",
    },
    "&.pg-live .pg-figure-group-row > .pg-figure > .pg-figure-frame": {
      marginTop: "auto",
      maxWidth: "100%",
    },
    "&.pg-live .pg-figure-group-row > .pg-figure > .pg-figure-frame > img": {
      display: "block",
      maxWidth: "100%",
      height: "auto",
    },
    "&.pg-live .pg-figure-group-row > .pg-figure > .pg-figure-frame:has(> .pg-figure-placeholder)": {
      marginTop: "0",
      flex: "1 1 auto",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "stretch",
    },
    "&.pg-live .pg-figure-group-row > .pg-figure > .pg-figure-frame > .pg-figure-placeholder": {
      flex: "1 1 auto",
      minHeight: "108px",
    },
    "&.pg-live .pg-figure-group-row > .pg-figure > .pg-figure-caption-text": {
      flex: "0 0 auto",
      width: "100%",
    },
    "&.pg-live .pg-figure-frame": {
      position: "relative",
      display: "inline-block",
      maxWidth: "100%",
      verticalAlign: "top",
      lineHeight: "0",
      cursor: "pointer",
      userSelect: "none",
    },
    "&.pg-live .pg-figure.pg-figure-selected > .pg-figure-frame": {
      outline: "1.5px solid var(--pagella-accent)",
      outlineOffset: "0px",
    },
    "&.pg-live .pg-figure-handle": {
      display: "none",
      position: "absolute",
      width: "8px",
      height: "8px",
      borderRadius: "50%",
      background: "#ffffff",
      border: "1.5px solid var(--pagella-accent)",
      boxShadow: "0 1px 3px rgba(0, 0, 0, 0.25)",
      boxSizing: "border-box",
      zIndex: "6",
    },
    "&.pg-live .pg-figure.pg-figure-selected > .pg-figure-frame > .pg-figure-handle": {
      display: "block",
    },
    "&.pg-live .pg-figure-handle-nw": { top: "-4px", left: "-4px", cursor: "nwse-resize" },
    "&.pg-live .pg-figure-handle-ne": { top: "-4px", right: "-4px", cursor: "nesw-resize" },
    "&.pg-live .pg-figure-handle-sw": { bottom: "-4px", left: "-4px", cursor: "nesw-resize" },
    "&.pg-live .pg-figure-handle-se": { bottom: "-4px", right: "-4px", cursor: "nwse-resize" },
    "&.pg-live .pg-figure-handle-w": { top: "50%", left: "-4px", marginTop: "-4px", cursor: "ew-resize" },
    "&.pg-live .pg-figure-handle-e": { top: "50%", right: "-4px", marginTop: "-4px", cursor: "ew-resize" },
    "&.pg-live .pg-figure-resize-badge": {
      position: "absolute",
      right: "6px",
      bottom: "6px",
      padding: "2px 6px",
      borderRadius: "4px",
      background: "rgba(24, 24, 27, 0.82)",
      color: "#ffffff",
      fontFamily: "var(--font-ui, system-ui, -apple-system, sans-serif)",
      fontSize: "11px",
      fontWeight: "600",
      lineHeight: "1.3",
      fontVariantNumeric: "tabular-nums",
      pointerEvents: "none",
      zIndex: "8",
    },
    "&.pg-live .pg-figure-placeholder": {
      display: "inline-flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      gap: "6px",
      minHeight: "108px",
      padding: "16px 14px",
      boxSizing: "border-box",
      border: "1.5px dashed color-mix(in srgb, var(--text-muted) 55%, var(--border-subtle))",
      borderRadius: "6px",
      background: "color-mix(in srgb, var(--surface-1) 55%, transparent)",
      color: "var(--text-muted)",
      lineHeight: "1.4",
      textAlign: "center",
      transition: "border-color 120ms ease, background-color 120ms ease",
    },
    "&.pg-live .pg-figure-placeholder:hover, &.pg-live .pg-figure.pg-figure-selected .pg-figure-placeholder": {
      borderColor: "var(--pagella-accent)",
      background: "color-mix(in srgb, var(--pagella-accent) 6%, transparent)",
    },
    "&.pg-live .pg-figure-placeholder-icon": {
      width: "22px",
      height: "22px",
      opacity: "0.75",
    },
    "&.pg-live .pg-figure-placeholder-hint": {
      fontFamily: "var(--font-ui, system-ui, -apple-system, sans-serif)",
      fontSize: "11.5px",
      color: "var(--text-secondary)",
      maxWidth: "220px",
      whiteSpace: "normal",
    },
    "&.pg-live .pg-group-title": {
      display: "block", width: "100%", textAlign: "center", fontFamily: family(caption), fontSize: pt(caption.font_size_pt),
      color: "var(--cm-link)", lineHeight: String(wordLine(1.25)), ...spacing(caption, caption.font_size_pt), cursor: "text",
    },
    "&.pg-live .pg-figure": { ...spacing(rules.image, body.font_size_pt), lineHeight: "0" },
    "&.pg-live .cm-line > .pg-figure:not(.pg-figure-image)": { display: "inline-block", width: "100%", verticalAlign: "top" },
    "&.pg-live .cm-line > .pg-figure-image": { display: "block", width: "100%", verticalAlign: "top" },
    "&.pg-live .pg-figure img": { display: "inline-block", verticalAlign: "top", height: "auto", objectFit: "contain", maxHeight: px(pageHeightPx - padTop - padBottom - 60) },
    "&.pg-live .pg-figure > .pg-figure-caption-text": { display: "block", fontFamily: family(caption), fontSize: pt(caption.font_size_pt), color: "var(--cm-link)", lineHeight: String(wordLine(1.25)), ...spacing(caption, caption.font_size_pt), textAlign: caption?.align ?? "center", cursor: "text" },
    "&.pg-live .pg-caption-edit": {
      display: "inline", font: "inherit", color: "inherit", textAlign: "inherit", lineHeight: "inherit",
      background: "transparent", border: "0", outline: "none", padding: "0", margin: "0",
      whiteSpace: "pre-wrap", overflowWrap: "anywhere", wordBreak: "break-word",
      cursor: "text", caretColor: "currentColor", userSelect: "text",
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
        boxShadow: "var(--pagella-paper-shadow-" + paper + ")",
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
      "&.pg-source:not(.cm-focused) .cm-content ::selection": { backgroundColor: "var(--cm-selection-bg-blur)" },
    }),
  ];
}

export function liveEditing(rules: MdToWordRules, dark: boolean, path: string, folders: string[], name: string, provider: ReferenceProvider | null): Extension {
  const metrics = paperMetrics(rules.page);
  const textWidth = metrics.pageWidthPx - metrics.padLeft - metrics.padRight;
  const groupField = figureGroups(rules, provider, path, folders, textWidth);
  const reference = provider?.createSyntax(rules.recognition);
  let inlineCaption: { view: EditorView; element: HTMLElement; commit: () => void; cancel: () => void; map: (changes: ChangeDesc) => void } | null = null;
  let commentsDoc: EditorState["doc"] | null = null;
  let commentsCache: MarkdownComment[] = [];
  let commentAtomicRanges: ReturnType<typeof Decoration.set> = Decoration.none;
  let highlightAtomicDoc: EditorState["doc"] | null = null;
  let highlightAtomicRanges: ReturnType<typeof Decoration.set> = Decoration.none;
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
  const docHighlightAtoms = (view: EditorView) => {
    const { doc } = view.state;
    if (doc !== highlightAtomicDoc) {
      highlightAtomicDoc = doc;
      const items: Range<Decoration>[] = [];
      for (let n = 1; n <= doc.lines; n++) {
        const line = doc.line(n);
        if (!line.text.includes("==") && !line.text.toLowerCase().includes("<mark")) continue;
        for (const hl of findHighlightSpans(line.text, line.from)) {
          if (hl.from < hl.openEnd) items.push(Decoration.mark({}).range(hl.from, hl.openEnd));
          if (hl.closeStart < hl.to) items.push(Decoration.mark({}).range(hl.closeStart, hl.to));
        }
      }
      highlightAtomicRanges = items.length ? Decoration.set(items, true) : RangeSet.empty;
    }
    return highlightAtomicRanges;
  };

  function openInlineCaption(view: EditorView, host: HTMLElement, lineFrom: number, lineTo: number, originalLine: string, event: MouseEvent) {
    inlineCaption?.commit();
    const ownerDocument = view.dom.ownerDocument;
    if (!host.isConnected) return false;
    const originalDisplay = host.dataset.captionSource ?? host.textContent ?? "";
    const leading = originalLine.length - originalLine.trimStart().length;
    const rawLine = originalLine.slice(leading);
    let from = lineFrom + leading;
    let to = lineTo;
    const savedCaret = ownerDocument.caretRangeFromPoint(event.clientX, event.clientY);
    const clickOffset = savedCaret && host.contains(savedCaret.startContainer) ? savedCaret.startOffset : originalDisplay.length;
    const approxOffset = Math.max(0, Math.min(rawLine.length, clickOffset + (rawLine.startsWith("![") ? 2 : 0)));
    const element = ownerDocument.createElement("span");
    element.className = "pg-caption-edit";
    element.contentEditable = "plaintext-only";
    element.tabIndex = -1;
    element.spellcheck = false;
    element.textContent = rawLine;
    host.replaceChildren(element);
    let done = false;
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      if (inlineCaption?.element === element) inlineCaption = null;
      const value = (element.textContent ?? "").replace(/\r\n|\r|\n/g, " ");
      if (element.parentElement === host) renderFigureCaption(host, originalDisplay, host.dataset.captionMath !== "false");
      if (!commit || !value.trim() || value === rawLine) return;
      const state = view.state;
      if (from < 0 || to > state.doc.length || state.doc.sliceString(from, to) !== rawLine) return;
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
    if (element.firstChild) caret.setStart(element.firstChild, approxOffset);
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
      return openInlineCaption(view, titleEl as HTMLElement, line.from, line.to, line.text, event);
    }
    if (!panelEl) return false;
    const base = view.posAtDOM(groupEl) + Number(panelEl.getAttribute("data-offset") ?? 0);
    const line = state.doc.lineAt(Math.min(state.doc.length, Math.max(0, base)));
    const host = panelEl.querySelector<HTMLElement>(".pg-figure-caption-text");
    if (!host) return false;
    return openInlineCaption(view, host, line.from, line.to, line.text, event);
  }

  function decorate(view: EditorView) {
    const { state, viewport } = view;
    if (!state.facet(EditorView.editable)) return Decoration.none;
    const ranges: Range<Decoration>[] = [];
    const { doc } = state;
    const frontmatter = frontmatterLines(doc);
    const lastNonBlank = lastNonBlankLineNumber(doc);
    const keptBlanks = state.field(keptBlankLines, false);
    const orderedStyle = normalizeOrderedListStyle(rules.list?.ordered_style);
    const activeEmptyLine = getActiveEmptyLine(state, view.hasFocus);
    const hideMetadata = frontmatter && !editing(state, view.hasFocus, 0, doc.line(frontmatter).to);
    const plain = (text: string) => !!text.trim() && !/^\s*(?:#{1,6}\s|[>!|]|[-+*]\s|\d+[.)]\s|\$\$|~~~|\x60{3})/.test(text)
      && !reference?.caption(text);
    const lineClass = (from: number, name: string) => ranges.push(Decoration.line({ class: name }).range(from));
    const groupState = groupField ? state.field(groupField, false) : undefined;
    const groupBlocks = groupState?.blocks ?? [];
    const selectedLine = state.field(selectedFigureField, false)?.lineNumber ?? null;
    const editingCaptionLine = state.field(editingCaptionLineField, false)?.lineNumber ?? null;
    const refSpans = new Map<number, { from: number; to: number }[]>();
    const captionImageLines = new Set<number>();
    const showInlineMath = rules.math?.inline_enabled !== false;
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
        const imageMatch = standaloneMarkdownImage.exec(line.text.trim());
        if (imageMatch) {
          const src = imageMatch[2].trim().replace(/^<|>$/g, "");
          const width = imageMatch[3]?.match(/width\s*=\s*([^\s,}]+)/i)?.[1].replace(/^["']|["']$/g, "") ?? "";
          if (editingCaptionLine === line.number && view.hasFocus) {
            ranges.push(Decoration.widget({
              widget: new Figure(
                src,
                imageMatch[1],
                width,
                rules.image,
                path,
                folders,
                textWidth,
                false,
                false,
                showInlineMath,
                line.number,
              ),
              side: -1,
            }).range(line.from));
            lineClass(line.from, "pg-figure-caption");
            const range = captionSourceRange(line.text, false);
            if (range) {
              const openBracket = line.from + range.prefixEnd - 1;
              const closeBracket = line.from + range.suffixStart;
              if (line.text[range.prefixEnd - 1] === "[") {
                ranges.push(Decoration.mark({ class: "cm-math-delim" }).range(openBracket, openBracket + 1));
              }
              if (line.text[range.suffixStart] === "]") {
                ranges.push(Decoration.mark({ class: "cm-math-delim" }).range(closeBracket, closeBracket + 1));
              }
            }
          } else {
            const captionText = caption?.panel
              ? `${caption.panel} ${caption.title}`.trim()
              : caption?.text ?? imageMatch[1];
            ranges.push(Decoration.replace({
              widget: new Figure(
                src,
                captionText,
                width,
                rules.image,
                path,
                folders,
                textWidth,
                true,
                selectedLine === line.number,
                showInlineMath,
                line.number,
              ),
            }).range(line.from, line.to));
          }
          captionImageLines.add(line.from);
          pos = line.to + 1;
          continue;
        }
        if (hideMetadata && line.number <= frontmatter) {
          lineClass(line.from, "pg-separator");
          if (line.length) ranges.push(Decoration.replace({}).range(line.from, line.to));
        } else if (!active && (parseColWidthsComment(line.text) || parseFigureColsComment(line.text) !== null)) {
          lineClass(line.from, "pg-separator");
          if (line.length) ranges.push(Decoration.replace({}).range(line.from, line.to));
        } else if (!active && !keptBlanks?.has(line.from) && shouldCollapseSeparatorBlankLine(doc, line.number, lastNonBlank, activeEmptyLine)) {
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
        } else if (active && isBlankContinuationLine(doc, line.number, plain)) {
          lineClass(line.from, "pg-hard-break");
        }
        if (!blocked && !caption && !(frontmatter && line.number <= frontmatter) && !parseColWidthsComment(line.text) && parseFigureColsComment(line.text) === null) {
          addReferences(line);
          for (const hl of findHighlightSpans(line.text, line.from)) {
            const bg = dark ? adaptHighlightForDarkPaper(hl.color) : hl.color;
            // Always hide highlight delimiters (`<mark...>`, `</mark>`, `==`) in Live Preview
            // so raw HTML tags never appear on the paper surface.
            if (hl.from < hl.openEnd) ranges.push(Decoration.replace({}).range(hl.from, hl.openEnd));
            if (hl.openEnd < hl.closeStart) {
              ranges.push(
                Decoration.mark({
                  class: "pg-highlight",
                  attributes: { style: `background-color: ${bg};` },
                }).range(hl.openEnd, hl.closeStart),
              );
            }
            if (hl.closeStart < hl.to) ranges.push(Decoration.replace({}).range(hl.closeStart, hl.to));
          }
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
        case "emphasis":
        case "strong":
          ranges.push(Decoration.mark({ class: "pg-" + kind }).range(from, to));
          break;
        case "bullet":
          ranges.push(Decoration.replace({ widget: new Bullet() }).range(from, to));
          break;
        case "ordered":
          ranges.push(Decoration.replace({ widget: new OrderedMarker(token.value ?? 1, orderedStyle) }).range(from, to));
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
          const line = doc.lineAt(from);
          if (captionImageLines.has(line.from)) break;
          const match = state.doc.sliceString(from, to).trim().match(standaloneMarkdownImage);
          if (!match) break;
          const src = match[2].trim().replace(/^<|>$/g, "");
          const width = match[3]?.match(/width\s*=\s*([^\s,}]+)/i)?.[1].replace(/^["']|["']$/g, "") ?? "";
          ranges.push(Decoration.replace({
            widget: new Figure(src, match[1], width, rules.image, path, folders, textWidth, true, selectedLine === line.number, showInlineMath, line.number),
          }).range(from, to));
          break;
        }
      }
    }
    return Decoration.set(ranges, true);
  }
  const isPlainProse = (text: string) =>
    !!text.trim() &&
    !/^\s*(?:#{1,6}\s|[>!|]|[-+*]\s|\d+[.)]\s|\$\$|~~~|\x60{3})/.test(text) &&
    !reference?.caption(text) &&
    !standaloneMarkdownImage.test(text.trim());

  return [
    wordParagraphExtension({
      isPlainProse,
      isCaptionEditing: (state) => Boolean(state.field(editingCaptionLineField, false)),
    }),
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
    selectedFigureField,
    editingCaptionLineField,
    paperTheme(rules, dark),
    pageLayout(rules, name),
    tableColumnResize(),
    tableCellMath(rules.math?.inline_enabled !== false),
    EditorView.focusChangeEffect.of((_, focused) => focusEffect.of(focused)),
    groupField,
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
          update.transactions.some(tr => tr.effects.some(effect =>
            effect.is(focusEffect) || effect.is(selectFigureEffect) || effect.is(editingCaptionLineEffect))) ||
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
    EditorView.atomicRanges.of((view) => docHighlightAtoms(view)),
    EditorView.domEventHandlers({
      keydown(event, view) {
        if (event.isComposing || event.keyCode === 229) return false;
        if (event.key === "Escape" && view.state.field(selectedFigureField, false)) {
          event.preventDefault();
          view.dispatch({ effects: selectFigureEffect.of(null) });
          return true;
        }
        if ((event.key === "Escape" || event.key === "Enter") && view.state.field(editingCaptionLineField, false)) {
          event.preventDefault();
          view.dispatch({ effects: editingCaptionLineEffect.of(null) });
          return true;
        }
        return false;
      },
      mousedown(event, view) {
        const rawTarget = event.target as Element | null;
        if (rawTarget?.closest(".pg-figure-handle, .pg-caption-edit")) return false;
        const hasSelectedFigure = Boolean(view.state.field(selectedFigureField, false));

        // Clicking any figure caption or group title opens inline caption editing
        // directly without exposing raw Markdown source.
        if (event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
          const captionEl = rawTarget?.closest<HTMLElement>(".pg-figure-caption-text");
          if (captionEl) {
            const figureEl = captionEl.closest<HTMLElement>(".pg-figure");
            const groupEl = figureEl?.closest<HTMLElement>(".pg-figure-group");
            event.preventDefault();
            if (hasSelectedFigure) view.dispatch({ effects: selectFigureEffect.of(null) });
            if (groupEl && figureEl) {
              startGroupCaptionEdit(view, groupEl, null, figureEl, event);
              return true;
            }
            const lineNo = Number(figureEl?.dataset.figureLine);
            if (Number.isInteger(lineNo) && lineNo >= 1 && lineNo <= view.state.doc.lines) {
              const line = view.state.doc.line(lineNo);
              const range = captionSourceRange(line.text, false);
              const anchor = range ? line.from + range.prefixEnd : line.from;
              view.dispatch({
                selection: { anchor },
                effects: [focusEffect.of(true), selectFigureEffect.of(null), editingCaptionLineEffect.of(lineNo)],
                userEvent: "select.pointer",
              });
              view.focus();
              return true;
            }
            return true;
          }

          const titleEl = rawTarget?.closest<HTMLElement>(".pg-group-title");
          if (titleEl) {
            const groupEl = titleEl.closest<HTMLElement>(".pg-figure-group");
            if (groupEl) {
              event.preventDefault();
              if (hasSelectedFigure) view.dispatch({ effects: selectFigureEffect.of(null) });
              startGroupCaptionEdit(view, groupEl, titleEl, null, event);
              return true;
            }
          }

          // Clicking the image or dashed placeholder selects the figure object
          // (Word-style frame + resize handles) without exposing Markdown source.
          const frameEl = rawTarget?.closest<HTMLElement>(".pg-figure-frame");
          if (frameEl) {
            const figureEl = frameEl.closest<HTMLElement>(".pg-figure[data-figure-line]");
            const lineNo = Number(figureEl?.dataset.figureLine);
            if (Number.isInteger(lineNo) && lineNo >= 1 && lineNo <= view.state.doc.lines) {
              inlineCaption?.commit();
              event.preventDefault();
              view.dispatch({
                effects: [focusEffect.of(true), selectFigureEffect.of(lineNo)],
              });
              view.contentDOM.focus({ preventScroll: true });
              return true;
            }
          }
        }

        // Clicking outside any figure clears the active figure selection.
        if (hasSelectedFigure && !rawTarget?.closest(".pg-figure")) {
          view.dispatch({ effects: selectFigureEffect.of(null) });
        }

        const target = rawTarget?.closest(".pg-equation, .pg-inline-math, .pg-ref-widget");
        if (!target || event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey) {
          return false;
        }
        const doc = view.state.doc;
        const clamp = (pos: number) => Math.min(doc.length, Math.max(0, pos));
        let anchor: number | null = null;
        const referenceFrom = target.getAttribute("data-ref-from");
        if (referenceFrom !== null) {
          anchor = Number(referenceFrom) + 1;
        } else {
          const from = view.posAtDOM(target) + Number(target.getAttribute("data-offset") ?? 0);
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
