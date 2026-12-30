import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { t } from "../../i18n";
import type { MdToWordRules } from "../../types";
import { fitEquation, fontPixels, paperFields, paperMetrics, proseMetrics, resolveSpacingPx, substituteFields, textHeight } from "../word/paperMetrics";
import { paginate, type PaperRow } from "./pageFlow";

const gutter = 18;
const setPages = StateEffect.define<DecorationSet>();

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
function wrappedRows(view: EditorView, el: HTMLElement, from: number, height: number, lineHeight: number, plain = false) {
  const rows: PaperRow[] = [{ from, height }];
  if (height < lineHeight * 1.8 || el.querySelector(".pg-figure, .pg-equation")) return rows;
  const doc = el.ownerDocument;
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  const gaps = Array.from(el.querySelectorAll(".pg-margin"), gap => gap.getBoundingClientRect());
  const start = el.getBoundingClientRect().top;
  let lastY = -Infinity, textOffset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest("[contenteditable=false]")) continue;
    const nodeOffset = textOffset;
    textOffset += node.nodeValue!.length;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (!rect.width || rect.top < lastY + lineHeight / 2) continue;
      if (lastY !== -Infinity) {
        let lo = 0, hi = node.nodeValue!.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          range.setStart(node, mid);
          range.setEnd(node, mid + 1);
          if (range.getBoundingClientRect().top < rect.top - 1) lo = mid + 1;
          else hi = mid;
        }
        const at = plain ? from + nodeOffset + lo : view.posAtDOM(node, lo);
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
function measureProse(view: EditorView, batch: ProseLine[], measured: Map<number, Measurement>, lineHeight: number) {
  const sheet = view.contentDOM.cloneNode(false) as HTMLElement;
  sheet.removeAttribute("role");
  sheet.removeAttribute("contenteditable");
  sheet.setAttribute("aria-hidden", "true");
  sheet.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;top:0;left:0;contain:layout style;";
  sheet.style.width = view.contentDOM.getBoundingClientRect().width + "px";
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
      const rows = wrappedRows(view, line, from, line.getBoundingClientRect().height, lineHeight, true);
      measured.set(from, { end: from + text.length, rows });
    });
  } finally {
    sheet.remove();
  }
}

export function pageLayout(rules: MdToWordRules, zoom: number, name: string): Extension {
  const metrics = paperMetrics(rules.page);
  const top = metrics.padTop * zoom, bottom = metrics.padBottom * zoom;
  const capacity = Math.max(80, metrics.pageHeightPx * zoom - top - bottom);
  const hf = rules.header_footer;
  const headerTemplate = hf.show_header ? hf.header_text || "" : "";
  const footerTemplate = hf.show_footer ? hf.footer_text || "" : "";
  const usesMetadata = /\{(title|author|date)\}/.test(headerTemplate + footerTemplate);
  let header = substituteFields(headerTemplate, name, {});
  let footerText = substituteFields(footerTemplate, name, {});
  const body = rules.body;
  const lineHeight = textHeight(body.font_size_pt, body.line_spacing) * zoom;
  const spacing = (style: typeof body | typeof rules.headings[number], size: number) => zoom * (
    resolveSpacingPx(style.space_before_pt, style.space_before_unit, style.space_before_lines, size) +
    resolveSpacingPx(style.space_after_pt, style.space_after_unit, style.space_after_lines, size));
  const bodySpacing = spacing(body, body.font_size_pt);

  function furniture(total: number, page: number, space: number, continuation = false) {
    const label = hf.page_number_format === "of_total" ? t("mord.preview.pageOfTotal", { page, total }) :
        hf.page_number_format === "dash" ? "— " + page + " —" : String(page);
    const footer = [hf.show_footer && footerText, hf.show_page_number && label].filter(Boolean).join("    ");
    return new PageMargin(page < total ? top : 0, page ? bottom : 0, space,
        hf.show_header && !(hf.different_first_page && !page) ? header : "",
        hf.different_first_page && page === 1 ? "" : footer, page, hf, continuation);
  }

  function decorations(plan: ReturnType<typeof paginate>, view: EditorView) {
    const total = plan.breaks.length + 1;
    const margin = (page: number, space: number, continuation = false, at = 0) => {
      const widget = furniture(total, page, space, continuation);
      return Decoration.widget({ widget, continuation, block: !continuation || view.state.doc.lineAt(at).length >= longLine, side: page === total ? 1 : -1 });
    };
    return Decoration.set([
      margin(0, 0).range(0),
      ...plan.breaks.flatMap((b, i) => b.tableRow ? [] : [margin(i + 1, b.remaining, b.inline, b.at).range(b.at)]),
      margin(total, plan.remaining).range(view.state.doc.length),
    ], true);
  }

  // Tables own a single replacement range. Keep the cell editors and their
  // indexes intact, moving existing rows without inserting synthetic cells.
  const tableLayouts = new WeakMap<HTMLElement, string>();
  function layoutTable(view: EditorView, el: HTMLElement, from: number, plan?: ReturnType<typeof paginate>) {
    const breaks = new Map<number, PageMargin>();
    plan?.breaks.forEach((b, i) => {
      if (b.at === from && b.tableRow)
        breaks.set(b.tableRow, furniture(plan.breaks.length + 1, i + 1, b.remaining));
    });
    if (!breaks.size && !el.hasAttribute("data-paginated")) return;
    const rows = el.querySelectorAll<HTMLElement>(".tbl-table-row");
    const top = el.getBoundingClientRect().top;
    const starts = Array.from(rows, row => row.getBoundingClientRect().top - top - (parseFloat(row.style.top) || 0));
    const labels = Array.from(rows[0]?.querySelectorAll("th") ?? [], th => ({
      text: th.innerText, width: th.getBoundingClientRect().width,
    }));
    const key = JSON.stringify([starts, Array.from(breaks), labels]);
    if (key === tableLayouts.get(el) && el.querySelectorAll(":scope > .pg-margin").length === breaks.size &&
        rows[rows.length - 1]?.style.top) return;
    el.querySelectorAll(":scope > .pg-margin").forEach(node => node.remove());
    el.toggleAttribute("data-paginated", !!breaks.size);
    tableLayouts.set(el, key);
    let offset = 0;
    rows.forEach((row, index) => {
      const widget = breaks.get(index);
      if (widget) {
        const margin = widget.toDOM(view);
        margin.style.top = starts[index] + offset + "px";
        // Mirror only text into the page furniture. Cloning the interactive
        // grid would duplicate editable cells, handles and document positions.
        const repeated = el.ownerDocument.createElement("span");
        repeated.className = "pg-repeated-header";
        repeated.style.height = rows[0].getBoundingClientRect().height + "px";
        for (const label of labels) {
          const cell = el.ownerDocument.createElement("span");
          cell.style.width = label.width + "px";
          cell.textContent = label.text;
          repeated.append(cell);
        }
        margin.append(repeated);
        offset += rows[0].getBoundingClientRect().height;
        el.append(margin);
        offset += widget.estimatedHeight;
      }
      row.style.top = offset ? offset + "px" : "";
    });
    el.style.setProperty("--pg-table-tail", offset + "px");
    if (plan) view.requestMeasure();
  }

  return [pageField, ViewPlugin.fromClass(class {
    measured = new Map<number, Measurement>();
    pending: ProseLine[] = [];
    tables = new Map<number, HTMLElement>();
    observer: ResizeObserver;
    width = 0;
    last = "";
    frame = 0;
    constructor(readonly view: EditorView) {
      this.observer = new ResizeObserver(this.schedule);
      this.schedule();
      view.contentDOM.addEventListener("compositionend", this.schedule);
      view.contentDOM.addEventListener("load", this.schedule, true);
    }
    destroy() {
      this.view.dom.ownerDocument.defaultView!.cancelAnimationFrame(this.frame);
      this.view.contentDOM.removeEventListener("compositionend", this.schedule);
      this.view.contentDOM.removeEventListener("load", this.schedule, true);
      this.observer.disconnect();
      for (const [from, el] of this.tables) layoutTable(this.view, el, from);
      delete this.view.dom.dataset.pages;
    }
    update(u: ViewUpdate) {
      if (u.docChanged) {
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
      if (u.docChanged || u.viewportChanged || u.geometryChanged || u.focusChanged || u.selectionSet || u.transactions.some(tr => tr.reconfigured))
        this.schedule();
    }
    schedule = () => {
      if (this.frame) return;
      this.frame = this.view.dom.ownerDocument.defaultView!.requestAnimationFrame(() => {
        this.frame = 0;
        const { view } = this;
        if (view.composing || !view.contentDOM.clientWidth) return;
        if (usesMetadata && !this.last) {
          const meta = paperFields(view.state.doc);
          header = substituteFields(headerTemplate, name, meta);
          footerText = substituteFields(footerTemplate, name, meta);
        }
        this.fitEquations();
        this.pending = [];
        const plan = paginate(this.rows(), capacity);
        if (this.pending.length) {
          measureProse(view, this.pending, this.measured, lineHeight);
          this.schedule();
        }
        for (const [from, el] of this.tables) layoutTable(view, el, from, plan);
        const key = JSON.stringify(plan);
        if (key === this.last) return;
        this.last = key;
        const head = view.state.selection.main.head;
        const anchor = view.coordsAtPos(head);
        const bounds = view.scrollDOM.getBoundingClientRect();
        const effects: StateEffect<unknown>[] = [setPages.of(decorations(plan, view))];
        if (anchor && anchor.top >= bounds.top && anchor.bottom <= bounds.bottom && view.hasFocus)
          effects.push(EditorView.scrollIntoView(head, { y: "nearest" }));
        view.dispatch({ effects });
        view.dom.dataset.pages = String(plan.breaks.length + 1);
        view.dom.dispatchEvent(new CustomEvent("pagella-pages", { bubbles: true }));
      });
    };

    fitEquations() {
      const { math } = rules;
      const pt = math && !math.block_follow_body_size ? math.block_size_pt : body.font_size_pt;
      const boxes = Array.from(this.view.contentDOM.querySelectorAll<HTMLElement>(".pg-equation"), el => {
        const content = el.querySelector<HTMLElement>(".pg-math-body")!;
        const base = fontPixels(pt) * zoom;
        const natural = content.getBoundingClientRect().width * base / (parseFloat(content.style.fontSize) || base);
        const fit = fitEquation(el.getBoundingClientRect().width, natural, el.dataset.number ?? "",
          math?.block_align === "center", body.font_size_pt, pt, zoom);
        return { el, content, fit };
      });
      for (const { el, content, fit } of boxes) {
        el.style.setProperty("--pg-eq-left", fit.left + "px");
        el.style.setProperty("--pg-eq-right", fit.right + "px");
        content.style.fontSize = fit.size + "px";
      }
    }

    *rows(): Generator<PaperRow> {
      const { view } = this;
      const { doc } = view.state;
      const width = view.contentDOM.clientWidth;
      if (this.width !== width) {
        this.width = width;
        this.measured.clear();
      }
      const tables = new Map<number, HTMLElement>();
      for (const child of Array.from(view.contentDOM.children)) {
        const el = child as HTMLElement;
        if (!el.matches(".cm-line, .tbl-table-widget")) continue;
        const line = doc.lineAt(view.posAtDOM(el, 0));
        const from = line.from;
        if (line.length >= longLine && el.matches(".cm-line") && !el.querySelector(".pg-equation, .pg-figure")) {
          if (!this.measured.has(from))
            measureProse(view, [{from, text: line.text, continued: false, continues: false}], this.measured, lineHeight);
          continue;
        }
        const end = view.lineBlockAt(from).to;
        if (el.matches(".tbl-table-widget")) {
          tables.set(from, el);
          if (this.tables.get(from) !== el) this.observer.observe(el);
          const table = el.querySelector("table");
          const cells = Array.from(el.querySelectorAll(".tbl-table-row"));
          if (table && cells.length > 2) {
            const heights = cells.map(row => row.getBoundingClientRect().height);
            const padding = (table.getBoundingClientRect().height - heights.reduce((a, b) => a + b, 0)) / 2;
            const rows: PaperRow[] = [{ from, height: padding + heights[0] + heights[1] }];
            for (let i = 2; i < heights.length; i++)
              rows.push({ from, height: heights[i] + (i === heights.length - 1 ? padding : 0), tableRow: i, repeatHeader: heights[0] });
            this.measured.set(from, { end, rows });
            continue;
          }
        }
        const height = el.getBoundingClientRect().height -
          Array.from(el.querySelectorAll(".pg-margin")).reduce((v, gap) => v + gap.getBoundingClientRect().height, 0);
        if (!height) continue;
        const style = view.dom.ownerDocument.defaultView!.getComputedStyle(el);
        const rows = el.matches(".cm-line") ? wrappedRows(view, el, from, height, parseFloat(style.lineHeight) || lineHeight)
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
      const chars = Math.max(1, Math.floor((width - (metrics.padLeft + metrics.padRight) * zoom) / (fontPixels(body.font_size_pt) * zoom)));
      for (let pos = 0; pos <= doc.length;) {
        const measured = this.measured.get(pos);
        if (measured) {
          yield* measured.rows;
          pos = measured.end + 1;
        } else {
          const line = doc.lineAt(pos);
          const level = line.text.match(/^(#{1,6})\s/)?.[1].length;
          const h = level && rules.headings.find(item => item.level === level);
          // Rich blocks retain their own measured dimensions when mounted.
          // Only plain paragraphs can be safely measured without their widgets.
          if (this.pending.length < 48 && line.length && line.length < longLine &&
              !/^(?:\s*[-+>#*!|~]|\d+[.)]\s)|[$*\x60[\]<>_]/.test(line.text)) {
            this.pending.push({ from: pos, text: line.text,
              continued: line.number > 1 && !!doc.line(line.number - 1).text.trim(),
              continues: line.number < doc.lines && !!doc.line(line.number + 1).text.trim() });
          }
          const height = h ? textHeight(h.size_pt, 1.25) * zoom + spacing(h, h.size_pt)
            : line.length ? lineHeight * Math.ceil(line.length / chars) + bodySpacing : 0.015625;
          yield { from: pos, height, breakBefore: h ? h.page_break_before : false, keepNext: !!h };
          pos = line.to + 1;
        }
      }
    }
  })];
}
