import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { t } from "../../i18n";
import type { ContentStatItem, MdToWordRules } from "../../types";
import { fitEquation, fontPixels, frontmatterLines, isParagraphSeparatorBlankLine, lastNonBlankLineNumber, paperFields, paperMetrics, proseMetrics, resolveSpacingPx, substituteFields, textHeight } from "../word/paperMetrics";
import { createPaginator, paginate, pagePlanKey, tableContentHeight, type PaperRow } from "./pageFlow";
import { displayZoom, logicalRect } from "./editorZoom";
import { EDITOR_SCROLL_SETTLED, editorLineLanding, isEditorScrollingToLine } from "../../utils/editorScroll";

const gutter = 18;
const setPages = StateEffect.define<DecorationSet>();
const editorPageStarts = new WeakMap<EditorView, ContentStatItem[]>();

export function getEditorPageStarts(view: EditorView | null | undefined): ContentStatItem[] {
  if (!view) return [];
  return editorPageStarts.get(view) ?? [];
}

function summarizePageStart(view: EditorView, startLine: number): string | undefined {
  const { doc } = view.state;
  const limit = Math.min(doc.lines, startLine + 4);
  for (let ln = startLine; ln <= limit; ln++) {
    const raw = doc.line(ln).text.trim();
    if (!raw || raw === "---" || raw === "...") continue;
    const cleaned = raw
      .replace(/^#{1,6}\s+/, "")
      .replace(/^>\s?/, "")
      .replace(/^[-*+]\s+/, "")
      .replace(/^\d+[.)]\s+/, "")
      .trim();
    if (cleaned) {
      return cleaned.length > 52 ? `${cleaned.slice(0, 51)}…` : cleaned;
    }
  }
  return undefined;
}

function buildEditorPageStarts(
  view: EditorView,
  breaks: ReadonlyArray<{ at: number }>,
): ContentStatItem[] {
  const { doc } = view.state;
  const items: ContentStatItem[] = [
    {
      id: "page:1",
      label: t("stats.pageItem", { page: 1 }),
      detail: summarizePageStart(view, 1),
      line: 1,
      from: 0,
    },
  ];
  for (let i = 0; i < breaks.length; i++) {
    const page = i + 2;
    const pos = Math.max(0, Math.min(doc.length, breaks[i].at));
    const lineObj = doc.lineAt(pos);
    items.push({
      id: `page:${page}`,
      label: t("stats.pageItem", { page }),
      detail: summarizePageStart(view, lineObj.number),
      line: lineObj.number,
      from: pos,
    });
  }
  return items;
}

// Block widgets need to be present before CodeMirror computes its viewport.
const pageField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    const next = tr.effects.find(e => e.is(setPages));
    if (next) return next.value;
    if (!tr.docChanged) return value;
    // Rewrap edited paragraphs without the previous soft page boundaries.
    return value.update({
      filter(from, _to, deco) {
        if (!deco.spec.continuation) return true;
        const line = tr.startState.doc.lineAt(from);
        return line.length >= longLine || !tr.changes.touchesRange(line.from, line.to);
      },
    }).map(tr.changes);
  },
  provide: field => EditorView.decorations.from(field),
});

class PageMargin extends WidgetType {
  constructor(readonly top: number, readonly bottom: number, readonly space: number,
    readonly header: string, readonly footer: string, readonly page: number,
    readonly style: MdToWordRules["header_footer"], readonly continuation: boolean) { super(); }

  get estimatedHeight() {
    return this.top + this.bottom + this.space + (this.top && this.bottom ? gutter : 0);
  }

  eq(other: PageMargin) {
    return this.top === other.top && this.bottom === other.bottom && this.space === other.space &&
      this.header === other.header && this.footer === other.footer && this.page === other.page && this.continuation === other.continuation && this.style === other.style;
  }

  updateDOM(dom: HTMLElement, _view: EditorView, previous: PageMargin) {
    // Only the geometry changes during a zoom. Reuse the existing furniture
    // instead of tearing down its DOM and forcing a second editor layout.
    if (this.header !== previous.header || this.footer !== previous.footer ||
        this.page !== previous.page || this.style !== previous.style ||
        this.continuation !== previous.continuation || !!this.top !== !!previous.top ||
        !!this.bottom !== !!previous.bottom) return false;
    dom.style.paddingTop = this.space + "px";
    const header = dom.querySelector<HTMLElement>(".pg-header");
    const footer = dom.querySelector<HTMLElement>(".pg-footer");
    if (header) header.style.height = this.top + "px";
    if (footer) footer.style.height = this.bottom + "px";
    return true;
  }

  toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument;
    const wrap = doc.createElement("span");
    wrap.className = this.continuation ? "pg-margin pg-continuation" : "pg-margin";
    wrap.setAttribute("aria-hidden", "true");
    const part = (name: string, height: number, text: string, align = "center") => {
      const el = doc.createElement("span");
      el.className = name;
      el.style.height = height + "px";
      el.style.textAlign = align;
      el.textContent = text;
      wrap.appendChild(el);
      return el;
    };
    if (this.bottom) {
      wrap.style.paddingTop = this.space + "px";
      part("pg-footer", this.bottom, this.footer, this.style.page_number_align).dataset.page = String(this.page);
    }
    if (this.bottom && this.top) part("pg-gutter", gutter, "");
    if (this.top) part("pg-header", this.top, this.header, this.style.header_align).dataset.page = String(this.page + 1);
    wrap.addEventListener("mousedown", event => {
      if (event.button || wrap.closest(".tbl-table-widget") || !view.state.facet(EditorView.editable)) return;
      event.preventDefault();
      const at = view.posAtDOM(wrap);
      const above = this.bottom && this.top && !this.continuation && !(event.target as Element).closest(".pg-header");
      const head = above ? Math.max(0, at - 1) : at;
      view.dispatch({ selection: { anchor: event.shiftKey ? view.state.selection.main.anchor : head, head },
        userEvent: "select.pointer", scrollIntoView: true });
      view.focus();
    });
    return wrap;
  }
}

interface Measurement {
  end: number;
  rows: PaperRow[];
}

// Locate actual browser wrap points, including CJK punctuation and inline
// formatting. Ignore the furniture already inserted by the preceding pass.
function wrappedRows(view: EditorView, el: HTMLElement, from: number, height: number, lineHeight: number,
  plain = false, originalNodes?: Map<Node, Node>) {
  const rows: PaperRow[] = [{ from, height }];
  if (height < lineHeight * 1.8 || el.querySelector(".pg-figure, .pg-equation")) return rows;
  const doc = el.ownerDocument;
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  const gaps = Array.from(el.querySelectorAll(".pg-margin"), gap => logicalRect(view, gap.getBoundingClientRect()));
  const start = logicalRect(view, el.getBoundingClientRect()).top;
  let lastY = -Infinity, textOffset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest("[contenteditable=false]")) continue;
    const nodeOffset = textOffset;
    textOffset += node.nodeValue!.length;
    range.selectNodeContents(node);
    for (const physical of range.getClientRects()) {
      const rect = logicalRect(view, physical);
      if (!rect.width || rect.top < lastY + lineHeight / 2) continue;
      if (lastY !== -Infinity) {
        let lo = 0, hi = node.nodeValue!.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          range.setStart(node, mid);
          range.setEnd(node, mid + 1);
          if (logicalRect(view, range.getBoundingClientRect()).top < rect.top - 1) lo = mid + 1;
          else hi = mid;
        }
        const at = plain ? from + nodeOffset + lo : view.posAtDOM(originalNodes?.get(node) ?? node, lo);
        const prior = rows[rows.length - 1];
        const offset = rect.top - start - gaps.reduce((n, g) => n + (g.bottom <= rect.top ? g.height : 0), 0)
          - (lineHeight - rect.height) / 2;
        if (at > prior.from && offset > height - prior.height && offset < height) {
          prior.height -= height - offset;
          rows.push({ from: at, height: height - offset, continued: true });
        }
      }
      lastY = rect.top;
    }
  }
  return rows;
}

// Measure paragraphs that already contain page furniture in a neutral copy.
// Subtracting the gaps' heights alone isn't sufficient: a block inside an
// inline line can change the browser's trailing wrap and create an oscillation.
function measureUnpaginated(view: EditorView, lines: HTMLElement[], lineHeight: number) {
  const result = new Map<HTMLElement, PaperRow[]>();
  if (!lines.length) return result;
  const sheet = measurementSheet(view);
  const nodes = (el: HTMLElement) => {
    const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const text: Node[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.parentElement?.closest(".pg-margin")) text.push(n);
    }
    return text;
  };
  const clones = lines.map(el => {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(".pg-margin").forEach(gap => gap.remove());
    const original = nodes(el);
    const mapping = new Map(nodes(clone).map((node, i) => [node, original[i]]));
    sheet.append(clone);
    return { el, clone, mapping };
  });
  view.scrollDOM.append(sheet);
  try {
    for (const { el, clone, mapping } of clones) {
      const from = view.state.doc.lineAt(view.posAtDOM(el, 0)).from;
      const lh = parseFloat(view.dom.ownerDocument.defaultView!.getComputedStyle(clone).lineHeight) || lineHeight;
      result.set(el, wrappedRows(view, clone, from, logicalRect(view, clone.getBoundingClientRect()).height, lh, false, mapping));
    }
  } finally { sheet.remove(); }
  return result;
}

// CodeMirror can replace the middle of a very long logical line with a
// height estimate. Measure it in a temporary, non-editable copy at paper
// width, then use block breaks so each fragment stays below that threshold.
const longLine = 10000;
interface ProseLine {
  from: number;
  text: string;
  continued: boolean;
  continues: boolean;
}

// Render a small batch outside the viewport with the same font runs and
// wrapping width. A single layout read serves the entire batch. No editor
// instances, editable elements or source changes are created here.
function measurementSheet(view: EditorView) {
  const sheet = view.contentDOM.cloneNode(false) as HTMLElement;
  sheet.removeAttribute("role");
  sheet.removeAttribute("contenteditable");
  sheet.setAttribute("aria-hidden", "true");
  sheet.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;top:0;left:0;contain:layout style;";
  sheet.style.width = logicalRect(view, view.contentDOM.getBoundingClientRect()).width + "px";
  return sheet;
}

function measureProse(view: EditorView, batch: ProseLine[], measured: Map<number, Measurement>, lineHeight: number) {
  const sheet = measurementSheet(view);
  const lines = batch.map(({text, continued, continues}) => {
    const line = sheet.ownerDocument.createElement("div");
    line.className = "cm-line";
    if (continued) line.classList.add("pg-hard-break");
    if (continues) line.classList.add("pg-before-break");
    const runs = proseMetrics(text);
    if (runs) line.classList.add("pg-latin-prose");
    let start = 0;
    for (const run of runs ?? []) {
      if (start < run.from) line.append(text.slice(start, run.from));
      const span = sheet.ownerDocument.createElement("span");
      span.className = "pg-cjk";
      span.textContent = text.slice(run.from, run.to);
      line.append(span);
      start = run.to;
    }
    if (start < text.length) line.append(text.slice(start));
    sheet.appendChild(line);
    return line;
  });
  view.scrollDOM.appendChild(sheet);
  try {
    lines.forEach((line, index) => {
      const {from, text} = batch[index];
      const lh = parseFloat(view.dom.ownerDocument.defaultView!.getComputedStyle(line).lineHeight) || lineHeight;
      const rows = wrappedRows(view, line, from, logicalRect(view, line.getBoundingClientRect()).height, lh, true);
      measured.set(from, { end: from + text.length, rows });
    });
  } finally {
    sheet.remove();
  }
}

export function pageLayout(rules: MdToWordRules, name: string): Extension {
  const metrics = paperMetrics(rules.page);
  const hf = rules.header_footer;
  const headerTemplate = hf.show_header ? hf.header_text || "" : "";
  const footerTemplate = hf.show_footer ? hf.footer_text || "" : "";
  const usesMetadata = /\{(title|author|date)\}/.test(headerTemplate + footerTemplate);
  let header = substituteFields(headerTemplate, name, {});
  let footerText = substituteFields(footerTemplate, name, {});
  const body = rules.body;
  const spacingBase = (style: typeof body | typeof rules.headings[number], size: number) => (
    resolveSpacingPx(style.space_before_pt, style.space_before_unit, style.space_before_lines, size) +
    resolveSpacingPx(style.space_after_pt, style.space_after_unit, style.space_after_lines, size));
  function layoutAt(zoom: number) {
    const top = metrics.padTop * zoom;
    const bottom = metrics.padBottom * zoom;
    return {
      zoom, top, bottom,
      capacity: Math.max(80, metrics.pageHeightPx * zoom - top - bottom),
      lineHeight: textHeight(body.font_size_pt, body.line_spacing) * zoom,
      bodySpacing: zoom * spacingBase(body, body.font_size_pt),
      spacing: (style: typeof body | typeof rules.headings[number], size: number) => zoom * spacingBase(style, size),
    };
  }
  type Frame = ReturnType<typeof layoutAt>;

  function furniture(total: number, page: number, space: number, zoom: number, continuation = false) {
    const label = hf.page_number_format === "of_total" ? t("mord.preview.pageOfTotal", { page, total }) :
        hf.page_number_format === "dash" ? "— " + page + " —" : String(page);
    const footer = [hf.show_footer && footerText, hf.show_page_number && label].filter(Boolean).join("    ");
    return new PageMargin(page < total ? metrics.padTop * zoom : 0, page ? metrics.padBottom * zoom : 0, space,
        hf.show_header && !(hf.different_first_page && !page) ? header : "",
        hf.different_first_page && page === 1 ? "" : footer, page, hf, continuation);
  }

  function decorations(plan: ReturnType<typeof paginate>, view: EditorView, zoom: number) {
    const total = plan.breaks.length + 1;
    const margin = (page: number, space: number, continuation = false, at = 0) => {
      const widget = furniture(total, page, space, zoom, continuation);
      return Decoration.widget({ widget, continuation, block: !continuation || view.state.doc.lineAt(at).length >= longLine, side: page === total ? 1 : -1 });
    };
    return Decoration.set([
      margin(0, 0).range(0),
      ...plan.breaks.flatMap((b, i) => b.tableRow ? [] : [margin(i + 1, b.remaining, b.inline, b.at).range(b.at)]),
      margin(total, plan.remaining).range(view.state.doc.length),
    ], true);
  }

  // Tables own a single replacement range. Reserve the page interval inside
  // each real row's cell padding, so the grid, hit boxes, nested editors and
  // scrolling geometry all stay in the same coordinate space. No fake rows.
  const tableLayouts = new WeakMap<HTMLElement, string>();
  const rowGap = (row: HTMLElement) => parseFloat(row.style.getPropertyValue("--pg-row-gap")) || 0;
  function prepareTable(view: EditorView, el: HTMLElement, from: number, zoom: number, plan?: ReturnType<typeof paginate>) {
    if (plan && !el.isConnected) return false;
    const breaks = new Map<number, PageMargin>();
    plan?.breaks.forEach((b, i) => {
      if (b.at === from && b.tableRow)
        breaks.set(b.tableRow, furniture(plan.breaks.length + 1, i + 1, b.remaining, zoom));
    });
    if (!breaks.size && !el.hasAttribute("data-paginated")) return false;
    const rows = el.querySelectorAll<HTMLElement>(".tbl-table-row");
    const top = logicalRect(view, el.getBoundingClientRect()).top;
    let existingGap = 0;
    const starts = Array.from(rows, row => {
      const start = logicalRect(view, row.getBoundingClientRect()).top - top - existingGap;
      existingGap += rowGap(row);
      return start;
    });
    const repeatHeader = !el.querySelector("table[data-pg-cross-head]");
    const labels = Array.from(repeatHeader ? rows[0]?.querySelectorAll("th:not([data-pg-covered-cell])") ?? [] : [], th => ({
      content: th.querySelector<HTMLElement>(".tbl-cell-view"),
      width: logicalRect(view, th.getBoundingClientRect()).width,
      align: th.getAttribute("align") || "",
    }));
    const headerHeight = repeatHeader && rows[0] ? logicalRect(view, rows[0].getBoundingClientRect()).height : 0;
    const key = JSON.stringify([starts.map(n => Math.round(n * 4)),
      Array.from(breaks, ([index, widget]) => [index, widget.page, Math.round(widget.estimatedHeight * 4), widget.header, widget.footer, zoom]),
      labels.map(label => [label.content?.innerHTML, label.align, Math.round(label.width * 4)]), Math.round(headerHeight * 4)]);
    if (key === tableLayouts.get(el) && el.querySelectorAll(":scope > .pg-margin").length === breaks.size &&
        Array.from(breaks.keys()).every(index => rows[index] && rowGap(rows[index]) > 0)) return false;
    return () => {
      el.querySelectorAll(":scope > .pg-margin").forEach(node => node.remove());
      el.toggleAttribute("data-paginated", !!breaks.size);
      tableLayouts.set(el, key);
      let offset = 0;
      rows.forEach((row, index) => {
        const widget = breaks.get(index);
        row.style.removeProperty("top");
        let gap = 0;
        if (widget) {
          const margin = widget.toDOM(view);
          margin.style.top = starts[index] + offset + "px";
          margin.setAttribute("contenteditable", "false");
          // Mirror the rendered cell contents only. The grid, editing surfaces
          // and resize handles belong to the original table.
          const repeated = el.ownerDocument.createElement("span");
          repeated.className = "pg-repeated-header";
          repeated.style.height = headerHeight + "px";
          for (const label of labels) {
            const cell = el.ownerDocument.createElement("span");
            cell.className = "pg-repeated-cell";
            cell.style.width = label.width + "px";
            cell.style.textAlign = label.align;
            for (const child of label.content?.childNodes ?? []) cell.append(child.cloneNode(true));
            repeated.append(cell);
          }
          margin.append(repeated);
          el.append(margin);
          gap = widget.estimatedHeight + headerHeight;
          offset += gap;
        }
        if (gap) row.style.setProperty("--pg-row-gap", gap + "px");
        else row.style.removeProperty("--pg-row-gap");
      });
      el.style.removeProperty("--pg-table-tail");
    };
  }

  return [pageField, ViewPlugin.fromClass(class {
    paginateRows = createPaginator();
    measured = new Map<number, Measurement>();
    estimates = new Map<number, { row: PaperRow; next: number; prose?: ProseLine }>();
    pending: ProseLine[] = [];
    tables = new Map<number, HTMLElement>();
    changedTables = new Set<HTMLElement>();
    observer: ResizeObserver;
    width = 0;
    visualZoom = 1;
    forceMeasure = true;
    equationsDirty = true;
    dirtyRanges: Array<{ from: number; to: number }> = [];
    seen = new WeakMap<HTMLElement, number>();
    keepCaret = false;
    last = "";
    frame = 0;
    deferredTimer = 0;
    tableBreakKeys = new WeakMap<HTMLElement, string>();
    parked?: HTMLElement;
    resume = () => {
      this.parked = undefined;
      this.schedule();
    };
    constructor(readonly view: EditorView) {
      this.observer = new ResizeObserver(entries => {
        // A new table or a change to its page gaps does not invalidate
        // measurements of the surrounding paragraphs and other tables.
        for (const entry of entries) this.seen.delete(entry.target as HTMLElement);
        this.schedule();
      });
      this.schedule();
      view.contentDOM.addEventListener("compositionend", this.schedule);
      view.contentDOM.addEventListener("load", this.invalidate, true);
      view.contentDOM.addEventListener("pagella-table-math-rendered", this.invalidate);
      view.dom.addEventListener("pagella-zoom-settled", this.schedule);
      view.dom.addEventListener(EDITOR_SCROLL_SETTLED, this.schedule);
      view.scrollDOM.addEventListener("wheel", this.releaseCaret, { passive: true, capture: true });
      view.scrollDOM.addEventListener("pointerdown", this.releaseCaret, true);
      view.scrollDOM.addEventListener("touchstart", this.releaseCaret, { passive: true, capture: true });
    }
    destroy() {
      this.parked?.removeEventListener("md-dock-reparent", this.resume);
      const win = this.view.dom.ownerDocument.defaultView!;
      win.cancelAnimationFrame(this.frame);
      if (this.deferredTimer) win.clearTimeout(this.deferredTimer);
      this.view.contentDOM.removeEventListener("compositionend", this.schedule);
      this.view.contentDOM.removeEventListener("load", this.invalidate, true);
      this.view.contentDOM.removeEventListener("pagella-table-math-rendered", this.invalidate);
      this.view.dom.removeEventListener("pagella-zoom-settled", this.schedule);
      this.view.dom.removeEventListener(EDITOR_SCROLL_SETTLED, this.schedule);
      this.view.scrollDOM.removeEventListener("wheel", this.releaseCaret, true);
      this.view.scrollDOM.removeEventListener("pointerdown", this.releaseCaret, true);
      this.view.scrollDOM.removeEventListener("touchstart", this.releaseCaret, true);
      this.observer.disconnect();
      for (const [from, el] of this.tables) {
        const clear = prepareTable(this.view, el, from, 1);
        if (clear) clear();
      }
      delete this.view.dom.dataset.pages;
      editorPageStarts.delete(this.view);
    }
    releaseCaret = () => { this.keepCaret = false; };
    invalidate = (event: Event) => {
      const block = (event.target as Element).closest<HTMLElement>(".tbl-table-widget, .cm-line");
      if (block) this.seen.delete(block);
      else this.forceMeasure = true;
      this.schedule();
    };
    update(u: ViewUpdate) {
      if (u.docChanged) this.keepCaret = true;
      const zoom = displayZoom(u.view);
      const visualChanged = zoom !== this.visualZoom;
      this.visualZoom = zoom;
      const reconfigured = u.transactions.some(tr => tr.reconfigured);
      if (u.docChanged || reconfigured) {
        this.forceMeasure = true;
        this.equationsDirty = true;
        this.dirtyRanges.length = 0;
      } else if (u.selectionSet || u.focusChanged) {
        const prev = u.startState.selection.main;
        const next = u.state.selection.main;
        const fm = frontmatterLines(u.state.doc);
        const fmEnd = fm ? u.state.doc.line(fm).to : -1;
        if (fmEnd >= 0 && ((u.selectionSet && prev.from <= fmEnd) || next.from <= fmEnd)) {
          this.forceMeasure = true;
          this.dirtyRanges.length = 0;
        } else {
          if (u.selectionSet) this.dirtyRanges.push({ from: prev.from, to: prev.to });
          this.dirtyRanges.push({ from: next.from, to: next.to });
        }
      }
      if (u.docChanged) {
        this.estimates.clear();
        const next = new Map<number, Measurement>();
        for (const [from, block] of this.measured) {
          if (u.changes.touchesRange(from, block.end)) continue;
          const offset = u.changes.mapPos(from) - from;
          next.set(from + offset, offset ? { end: block.end + offset,
            rows: block.rows.map(r => ({ ...r, from: r.from + offset })) } : block);
        }
        this.measured = next;
        this.last = "";
      }
      // A magnification changes screen coordinates, not logical page geometry.
      // Pure selection/focus transitions (e.g. toggling a block math edit card)
      // should paint immediately on the current frame and defer pagination.
      if (u.docChanged || reconfigured || this.forceMeasure) {
        this.schedule();
      } else if (u.selectionSet || u.focusChanged || (this.deferredTimer && (u.geometryChanged || u.viewportChanged))) {
        this.scheduleDeferred(80);
      } else if (u.viewportChanged || (u.geometryChanged && !visualChanged)) {
        // Height-only changes (format bar expand, split open, divider drag)
        // never alter paper line wraps; defer pagination until motion settles.
        const widthSame = this.width > 0 && this.width === u.view.contentDOM.clientWidth;
        if (widthSame) this.scheduleDeferred(100);
        else this.schedule();
      }
    }
    scheduleDeferred = (delayMs: number) => {
      if (this.frame || this.parked) return;
      const win = this.view.dom.ownerDocument.defaultView!;
      if (this.deferredTimer) win.clearTimeout(this.deferredTimer);
      this.deferredTimer = win.setTimeout(() => {
        this.deferredTimer = 0;
        this.schedule();
      }, delayMs);
    };
    schedule = () => {
      const win = this.view.dom.ownerDocument.defaultView!;
      if (this.deferredTimer) {
        win.clearTimeout(this.deferredTimer);
        this.deferredTimer = 0;
      }
      if (this.frame || this.parked) return;
      this.frame = win.requestAnimationFrame(() => {
        this.frame = 0;
        const { view } = this;
        if (isEditorScrollingToLine(view)) return;
        // Reading clientWidth inside content-visibility:hidden forces layout
        // of the parked tab. Resume pending work only after it is visible.
        const parked = view.dom.closest<HTMLElement>(".dock-host-inactive");
        if (parked) {
          this.parked = parked;
          parked.addEventListener("md-dock-reparent", this.resume, { once: true });
          return;
        }
        if (view.composing || view.dom.hasAttribute("data-pg-zooming") || !view.contentDOM.clientWidth) return;
        const zoom = 1;
        const layout = layoutAt(zoom);
        if (usesMetadata && !this.last) {
          const meta = paperFields(view.state.doc);
          header = substituteFields(headerTemplate, name, meta);
          footerText = substituteFields(footerTemplate, name, meta);
        }
        const initial = !this.last;
        const force = this.forceMeasure;
        this.forceMeasure = false;
        const dirtyRanges = this.dirtyRanges;
        this.dirtyRanges = [];
        const widthChanged = this.width !== view.contentDOM.clientWidth;
        const equationsDirty = this.equationsDirty || force || widthChanged;
        this.equationsDirty = false;
        this.fitEquations(zoom, !equationsDirty);
        this.pending = [];
        // Consume mounted measurements once. On the initial pass of a newly
        // opened document, dispatch the first page layout immediately using
        // estimates for offscreen lines and defer offscreen measurement to
        // subsequent frames so the page appears without delay.
        const oldTables = this.tables;
        const rows = this.rows(layout, force, dirtyRanges);
        if (this.pending.length) {
          if (!initial) {
            measureProse(view, this.pending, this.measured, layout.lineHeight);
            // Replace the provisional rows in one backwards pass. No second
            // traversal of the document or DOM reads during this expansion.
            let write = rows.length;
            for (const line of this.pending) write += this.measured.get(line.from)!.rows.length - 1;
            let index = this.pending.length - 1;
            for (let read = rows.length - 1; read >= 0 && index >= 0; read--) {
              const row = rows[read];
              if (row === this.estimates.get(this.pending[index].from)?.row) {
                const actual = this.measured.get(row.from)!.rows;
                for (let i = actual.length - 1; i >= 0; i--) rows[--write] = actual[i];
                index--;
              } else rows[--write] = row;
            }
          }
          this.schedule();
        }
        const plan = this.paginateRows(rows, layout.capacity);
        // A row gap changes the layout of every following table. Finish
        // reading all of them before writing the first gap.
        const key = pagePlanKey(plan, zoom);
        const writes: Array<() => void> = [];
        // Table row offsets can be unchanged while the page number or
        // total in a repeated footer changes after an edit elsewhere.
        const tableKeys = new Map<number, string>();
        if (this.tables.size) plan.breaks.forEach((b, index) => {
          if (!b.tableRow || !this.tables.has(b.at)) return;
          const total = hf.page_number_format === "of_total" ? plan.breaks.length + 1 : 0;
          const part = [index + 1, total, b.tableRow, Math.round(b.remaining * 4)].join(":");
          tableKeys.set(b.at, (tableKeys.get(b.at) ?? "") + "," + part);
        });
        for (const [from, el] of this.tables) {
          const tableBreaks = tableKeys.get(from) ?? "";
          const unchanged = !force && oldTables.get(from) === el && !this.changedTables.has(el) &&
            (key === this.last || this.tableBreakKeys.get(el) === tableBreaks);
          if (unchanged) continue;
          this.tableBreakKeys.set(el, tableBreaks);
          const write = prepareTable(view, el, from, zoom, plan);
          if (write) writes.push(write);
        }
        for (const write of writes) write();
        if (writes.length) view.requestMeasure();
        const keepCaret = this.keepCaret;
        this.keepCaret = false;
        if (key === this.last) return;
        this.last = key;
        const effects: StateEffect<unknown>[] = [setPages.of(decorations(plan, view, zoom))];
        const landing = editorLineLanding(view);
        if (landing) {
          effects.push(landing);
        } else if (keepCaret) {
          const head = view.state.selection.main.head;
          const anchor = view.coordsAtPos(head);
          const bounds = view.scrollDOM.getBoundingClientRect();
          if (anchor && anchor.top >= bounds.top && anchor.bottom <= bounds.bottom && view.hasFocus)
            effects.push(EditorView.scrollIntoView(head, { y: "nearest" }));
        }
        // Let CodeMirror anchor relative to the *current* scroll offset during
        // measurement. Explicit scroll snapshots are delayed absolute targets
        // and can undo wheel/trackpad movement between dispatch and measurement.
        view.dispatch({ effects });
        view.dom.dataset.pages = String(plan.breaks.length + 1);
        editorPageStarts.set(view, buildEditorPageStarts(view, plan.breaks));
        view.dom.dispatchEvent(new CustomEvent("pagella-pages", { bubbles: true }));
      });
    };

    fitEquations(zoom: number, onlyUnfitted = false) {
      const { math } = rules;
      const pt = math && !math.block_follow_body_size ? math.block_size_pt : body.font_size_pt;
      const viewStyle = (el: HTMLElement) => el.ownerDocument.defaultView!.getComputedStyle(el);
      const all = Array.from(this.view.contentDOM.querySelectorAll<HTMLElement>(".pg-equation:not(.pg-equation-preview)"));
      const targets = onlyUnfitted ? all.filter(el => !el.style.getPropertyValue("--pg-eq-left")) : all;
      if (!targets.length) return;
      const boxes = targets.map(el => {
        const content = el.querySelector<HTMLElement>(".pg-math-body")!;
        const base = fontPixels(pt) * zoom;
        const natural = logicalRect(this.view, content.getBoundingClientRect()).width * base / (parseFloat(viewStyle(content).fontSize) || base);
        const fit = fitEquation(logicalRect(this.view, el.getBoundingClientRect()).width, natural, el.dataset.number ?? "",
          math?.block_align === "center", body.font_size_pt, pt, zoom);
        return { el, content, fit };
      });
      for (const { el, content, fit } of boxes) {
        const scaled = (value: number) => `${Math.round(value * 10000) / 10000}px`;
        const left = scaled(fit.left), right = scaled(fit.right), size = scaled(fit.size);
        if (el.style.getPropertyValue("--pg-eq-left") !== left) el.style.setProperty("--pg-eq-left", left);
        if (el.style.getPropertyValue("--pg-eq-right") !== right) el.style.setProperty("--pg-eq-right", right);
        if (content.style.fontSize !== size) content.style.fontSize = size;
      }
    }

    rows(layout: Frame, force: boolean, dirtyRanges: Array<{ from: number; to: number }>): PaperRow[] {
      const { view } = this;
      const { doc } = view.state;
      const width = view.contentDOM.clientWidth;
      if (this.width !== width) {
        this.estimates.clear();
        this.measured.clear();
        this.seen = new WeakMap();
        this.width = width;
        force = true;
      }
      this.changedTables.clear();
      const tables = new Map<number, HTMLElement>();
      const children = Array.from(view.contentDOM.children);
      const touchesDirty = (from: number, end: number) =>
        dirtyRanges.some(range => range.from <= end && range.to >= from);
      const fresh = (el: Element, from: number, end: number) =>
        force || this.seen.get(el as HTMLElement) !== from || !this.measured.has(from) || touchesDirty(from, end);
      const unpaginated = measureUnpaginated(view, children.filter((el): el is HTMLElement => {
        if (!el.matches(".cm-line") || !el.querySelector(".pg-margin")) return false;
        const line = doc.lineAt(view.posAtDOM(el, 0));
        const end = Math.max(line.to, view.lineBlockAt(line.from).to);
        return line.length < longLine && fresh(el, line.from, end);
      }), layout.lineHeight);
      for (const child of children) {
        const el = child as HTMLElement;
        if (!el.matches(".cm-line, .tbl-table-widget")) continue;
        const line = doc.lineAt(view.posAtDOM(el, 0));
        const from = line.from;
        const end = Math.max(line.to, view.lineBlockAt(from).to);
        if (el.matches(".tbl-table-widget")) {
          tables.set(from, el);
          if (this.tables.get(from) !== el) this.observer.observe(el);
        }
        if (!fresh(el, from, end)) continue;
        this.seen.set(el, from);
        if (line.length >= longLine && el.matches(".cm-line") && !el.querySelector(".pg-equation, .pg-figure")) {
          if (!this.measured.has(from))
            measureProse(view, [{from, text: line.text, continued: false, continues: false}], this.measured, layout.lineHeight);
          continue;
        }
        if (el.matches(".tbl-table-widget")) {
          this.changedTables.add(el);
          const table = el.querySelector("table");
          const cells = Array.from(el.querySelectorAll<HTMLElement>(".tbl-table-row"));
          if (table && cells.length > 2) {
            const heights = cells.map(row => tableContentHeight(logicalRect(view, row.getBoundingClientRect()).height, rowGap(row)));
            const naturalTableHeight = tableContentHeight(logicalRect(view, table.getBoundingClientRect()).height, cells.reduce((sum, row) => sum + rowGap(row), 0));
            const padding = Math.max(0, (naturalTableHeight - heights.reduce((a, b) => a + b, 0)) / 2);
            const rows: PaperRow[] = [];
            const extent = cells.map((row, i) => Math.min(cells.length, i + Math.max(1,
              ...Array.from(row.querySelectorAll<HTMLTableCellElement>("td[rowspan],th[rowspan]"), cell => cell.rowSpan))));
            for (let i = 0; i < heights.length;) {
              let end = i === 0 ? 2 : i + 1;
              for (let j = i; j < end; j++) end = Math.max(end, extent[j]);
              const height = heights.slice(i, end).reduce((a, b) => a + b, 0)
                + (i === 0 ? padding : 0) + (end === heights.length ? padding : 0);
              rows.push(i === 0 ? { from, height } : {
                from, height, tableRow: i, repeatHeader: table.hasAttribute("data-pg-cross-head") ? 0 : heights[0],
              });
              i = end;
            }
            this.measured.set(from, { end, rows });
            continue;
          }
        }
        const height = logicalRect(view, el.getBoundingClientRect()).height -
          Array.from(el.querySelectorAll(".pg-margin")).reduce((v, gap) => v + logicalRect(view, gap.getBoundingClientRect()).height, 0);
        if (!height) continue;
        const style = view.dom.ownerDocument.defaultView!.getComputedStyle(el);
        const rows = el.matches(".cm-line") ? unpaginated.get(el) ?? wrappedRows(view, el, from, height, parseFloat(style.lineHeight) || layout.lineHeight)
          : [{ from, height: height + parseFloat(style.marginTop) + parseFloat(style.marginBottom) }];
        const heading = rules.headings.find(h => el.classList.contains("pg-h" + h.level));
        rows[0].breakBefore = heading?.page_break_before;
        if (heading || el.matches(".pg-table-caption")) rows[rows.length - 1].keepNext = true;
        this.measured.set(from, { end, rows });
      }
      const mounted = new Set(tables.values());
      for (const el of this.tables.values()) if (!mounted.has(el)) this.observer.unobserve(el);
      this.tables = tables;
      // CodeMirror virtualizes distant lines. Keep measured blocks when they
      // scroll out of view and estimate only the ones not yet mounted.
      const chars = Math.max(1, Math.floor((width - (metrics.padLeft + metrics.padRight) * layout.zoom) / (fontPixels(body.font_size_pt) * layout.zoom)));
      const lastNonBlank = lastNonBlankLineNumber(doc);
      const prose = (text: string) => !!text.trim() && !/^\s*(?:#{1,6}\s|[>!|]|[-+*]\s|\d+[.)]\s|\$\$|~~~|\x60{3})/.test(text);
      const output: PaperRow[] = [];
      for (let pos = 0; pos <= doc.length;) {
        const measured = this.measured.get(pos);
        if (measured) {
          for (const row of measured.rows) output.push(row);
          pos = measured.end + 1;
        } else {
          const estimate = this.estimates.get(pos);
          if (estimate) {
            if (estimate.prose && this.pending.length < 24) this.pending.push(estimate.prose);
            output.push(estimate.row);
            pos = estimate.next;
            continue;
          }
          const line = doc.lineAt(pos);
          const level = line.text.match(/^(#{1,6})\s/)?.[1].length;
          const h = level && rules.headings.find(item => item.level === level);
          // Rich blocks retain their own measured dimensions when mounted.
          // Only plain paragraphs can be safely measured without their widgets.
          let candidate: ProseLine | undefined;
          if (line.length && line.length < longLine &&
              !/^(?:\s*[-+>#*!|~]|\d+[.)]\s)|[$*\x60[\]<>_]/.test(line.text)) {
            candidate = { from: pos, text: line.text,
              continued: line.number > 1 && prose(doc.line(line.number - 1).text),
              continues: line.number < doc.lines && prose(doc.line(line.number + 1).text) };
            if (this.pending.length < 24) this.pending.push(candidate);
          }
          const isSeparator = isParagraphSeparatorBlankLine(doc, line.number, lastNonBlank);
          const height = h ? textHeight(h.size_pt, 1.25) * layout.zoom + layout.spacing(h, h.size_pt)
            : line.length ? layout.lineHeight * Math.ceil(line.length / chars) + layout.bodySpacing
            : isSeparator ? 0.015625 : layout.lineHeight + layout.bodySpacing;
          const row = { from: pos, height, breakBefore: h ? h.page_break_before : false, keepNext: !!h };
          this.estimates.set(pos, { row, next: line.to + 1, prose: candidate });
          output.push(row);
          pos = line.to + 1;
        }
      }
      return output;
    }
  })];
}
