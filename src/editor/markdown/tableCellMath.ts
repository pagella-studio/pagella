import type { Extension } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { markdownMathExtension } from "../../utils/markdownMath";
import { TABLE_SPANS_COMMENT } from "../../utils/markdownComments";
import { renderKatexCached } from "../word/wordLayout";

type MathPart = string | { math: string; from: number; to: number };

/**
 * Split table-cell text into plain text and inline `$...$` math. Code spans and
 * escaped dollars are left untouched. Table cells cannot contain newlines, so
 * inline math is always single-line here.
 */
export function splitInlineMath(text: string): MathPart[] | null {
  if (!text.includes("$")) return null;
  const parts: MathPart[] = [];
  let textStart = 0;
  let found = false;
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") { index += 2; continue; }
    if (char === "`") {
      const end = text.indexOf("`", index + 1);
      index = end !== -1 ? end + 1 : index + 1;
      continue;
    }
    if (char !== "$") { index++; continue; }
    if (text[index + 1] === "$") { index += 2; continue; }
    let close = index + 1;
    while (close < text.length) {
      if (text[close] === "\\") { close += 2; continue; }
      if (text[close] === "$" || text[close] === "\n") break;
      close++;
    }
    if (close >= text.length || text[close] !== "$") { index++; continue; }
    const expr = text.slice(index + 1, close).trim();
    if (!expr) { index = close + 1; continue; }
    if (index > textStart) parts.push(text.slice(textStart, index));
    parts.push({ math: expr, from: index, to: close + 1 });
    found = true;
    index = close + 1;
    textStart = index;
  }
  if (!found) return null;
  if (textStart < text.length) parts.push(text.slice(textStart));
  return parts;
}

function splitTableRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "\\" && text[i + 1] === "|") {
      current += "\\|";
      i++;
      continue;
    }
    if (char === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

function mathSpan(ownerDocument: Document, expr: string): HTMLElement {
  const span = ownerDocument.createElement("span");
  span.className = "pg-inline-math pg-table-math";
  span.dataset.pgMath = "1";
  span.setAttribute("contenteditable", "false");
  span.setAttribute("aria-label", expr);
  span.innerHTML = renderKatexCached(expr, false);
  return span;
}

const headerParser = markdown({ base: markdownLanguage, extensions: [markdownMathExtension] }).language.parser;
const headerTags: Record<string, string> = {
  StrongEmphasis: "strong", Emphasis: "em", InlineCode: "code", Strikethrough: "s",
};

function renderHeaderCell(target: HTMLElement, raw: string, mathEnabled: boolean) {
  // Start within a paragraph so a leading #, -, or > remains inline text.
  const text = "x " + raw;
  const paragraph = headerParser.parse(text).topNode.firstChild;
  if (!paragraph) {
    target.textContent = raw;
    return;
  }
  const render = (parent: HTMLElement, node: typeof paragraph, from: number, to: number) => {
    let cursor = from;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.from < from || child.to > to) continue;
      const tag = headerTags[child.name];
      const first = child.firstChild, last = child.lastChild;
      if (child.name === "InlineMath" && mathEnabled) {
        parent.append(text.slice(cursor, child.from), mathSpan(parent.ownerDocument, text.slice(child.from + 1, child.to - 1)));
      } else if (tag && first && last && first !== last) {
        const element = parent.ownerDocument.createElement(tag);
        render(element, child, first.to, last.from);
        parent.append(text.slice(cursor, child.from), element);
      } else if (child.name === "Escape") {
        parent.append(text.slice(cursor, child.from), text.slice(child.from + 1, child.to));
      } else {
        continue;
      }
      cursor = child.to;
    }
    parent.append(text.slice(cursor, to));
  };
  render(target, paragraph, 2, text.length);
}

const cellBreak = /(?<!\\)<br\s*\/?>/i;

function applyTableSpans(view: EditorView, widget: Element): boolean {
  const table = widget.querySelector<HTMLTableElement>("table.tbl-table");
  if (!table) return false;
  const {doc} = view.state;
  const line = doc.lineAt(view.posAtDOM(widget, 0)).number;
  const prior = line > 1 ? doc.line(line - 1).text : "";
  const marker = TABLE_SPANS_COMMENT.exec(prior) ??
    (line > 2 && /^\s*<!--\s*colwidths\s*:/i.test(prior) ? TABLE_SPANS_COMMENT.exec(doc.line(line - 2).text) : null);
  if (!marker && !table.hasAttribute("data-pg-spans")) return false;
  const rows = Array.from(table.rows, row => Array.from(row.cells));
  const covered = new Set<HTMLTableCellElement>();
  const anchors = new Map<HTMLTableCellElement, [number, number]>();
  let crossHeader = false;
  const occupied = new Set<HTMLTableCellElement>();
  const valid = marker?.[1].split(";").every(spec => {
    const [r, c, height, width] = spec.split(",").map(Number);
    if (!height || !width || height * width > 5000 || r + height > rows.length ||
        rows.slice(r, r + height).some(row => c + width > row.length)) return false;
    for (let y = r; y < r + height; y++) {
      const sourceLine = y ? line + y + 1 : line;
      if (sourceLine > doc.lines) return false;
      const source = splitTableRow(doc.line(sourceLine).text);
      for (let x = c; x < c + width; x++) {
        const cell = rows[y][x];
        if (occupied.has(cell)) return false;
        occupied.add(cell);
        if (y !== r || x !== c) {
          if (source[x] !== "") return false;
          covered.add(cell);
        }
      }
    }
    anchors.set(rows[r][c], [height, width]);
    if (r === 0 && height > 1) crossHeader = true;
    return true;
  });
  let changed = table.hasAttribute("data-pg-spans") !== !!valid;
  if (!valid) { anchors.clear(); covered.clear(); }
  table.toggleAttribute("data-pg-spans", !!valid);
  table.toggleAttribute("data-pg-cross-head", !!valid && crossHeader);
  for (const cell of rows.flat()) {
    const [height, width] = anchors.get(cell) ?? [1, 1];
    const hidden = covered.has(cell);
    if (cell.rowSpan !== height) { cell.rowSpan = height; changed = true; }
    if (cell.colSpan !== width) { cell.colSpan = width; changed = true; }
    cell.toggleAttribute("data-pg-span-bottom",
      height > 1 && (cell.parentElement as HTMLTableRowElement).rowIndex + height === rows.length);
    if (cell.hasAttribute("data-pg-covered-cell") !== hidden) {
      cell.toggleAttribute("data-pg-covered-cell", hidden);
      changed = true;
    }
  }
  return changed;
}

/**
 * Render header Markdown and inline math in the read-only views produced by the
 * table extension. The rendered content is rebuilt from the current Markdown
 * table source so table edits and cell-view re-renders cannot leave stale
 * formulas. Editing still uses the table extension's nested CodeMirror editor
 * with the original Markdown text.
 */
export function tableCellMath(enabled = true): Extension {
  return ViewPlugin.fromClass(class {
    private readonly view: EditorView;
    private readonly observer: MutationObserver;
    private frame = 0;
    private clean = new WeakSet<Element>();

    constructor(view: EditorView) {
      this.view = view;
      this.observer = new MutationObserver(records => {
        for (const record of records) {
          const target = record.target.nodeType === 1 ? record.target as Element : record.target.parentElement;
          const widget = target?.closest(".tbl-table-widget");
          if (widget) {
            this.clean.delete(widget);
            this.schedule();
            continue;
          }
          if (record.type !== "childList") continue;
          for (const node of Array.from(record.addedNodes)) {
            if (node.nodeType !== 1) continue;
            const element = node as Element;
            if (element.matches(".tbl-table-widget")) {
              this.clean.delete(element);
              this.schedule();
            } else if (element.querySelector(".tbl-table-widget")) {
              this.clean = new WeakSet();
              this.schedule();
            }
          }
        }
      });
      this.observer.observe(view.contentDOM, { childList: true, subtree: true, characterData: true });
      this.schedule();
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.transactions.some(tr => tr.reconfigured)) this.clean = new WeakSet();
      if (update.docChanged || update.viewportChanged || update.transactions.some(tr => tr.reconfigured)) this.schedule();
    }

    destroy() {
      this.observer.disconnect();
      if (this.frame) this.view.dom.ownerDocument.defaultView?.cancelAnimationFrame(this.frame);
    }

    private schedule = () => {
      if (this.frame) return;
      const win = this.view.dom.ownerDocument.defaultView;
      if (!win) return;
      this.frame = win.requestAnimationFrame(() => {
        this.frame = 0;
        this.sync();
      });
    };

    private sync() {
      const cells: HTMLElement[] = [];
      let structureChanged = false;
      const hasBreak = (widget: Element) => cellBreak.test(widget.textContent ?? "") ||
        !!widget.querySelector("[data-pg-cell-break]");
      for (const widget of this.view.contentDOM.querySelectorAll(".tbl-table-widget")) {
        if (this.clean.has(widget)) continue;
        this.clean.add(widget);
        structureChanged = applyTableSpans(this.view, widget) || structureChanged;
        // A table without math needs no per-cell traversal. Check existing
        // rendered math as well, since it no longer contains dollar signs.
        const hasMath = enabled && (widget.textContent?.includes("$") || widget.querySelector(".tbl-data-cell [data-pg-math-content]"));
        const selector = hasMath || hasBreak(widget) ? ".tbl-cell-view" : "th.tbl-header-cell .tbl-cell-view";
        for (const cell of widget.querySelectorAll<HTMLElement>(selector)) cells.push(cell);
      }
      if (!cells.length && !structureChanged) return;
      const tables = new Map<HTMLElement, { lineNumber: number; rows: Map<number, string[]> }>();
      const rawCellText = (cellView: HTMLElement): string | null => {
        const cell = cellView.closest<HTMLElement>(".tbl-cell");
        const widget = cellView.closest<HTMLElement>(".tbl-table-widget");
        if (!cell || !widget) return null;
        const row = Number(cell.dataset.row);
        const col = Number(cell.dataset.col);
        if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0) return null;
        const doc = this.view.state.doc;
        let table = tables.get(widget);
        if (!table) {
          let position: number;
          try {
            position = this.view.posAtDOM(widget, 0);
          } catch {
            return null;
          }
          if (position < 0 || position > doc.length) return null;
          table = { lineNumber: doc.lineAt(position).number, rows: new Map() };
          tables.set(widget, table);
        }
        const lineNumber = row === 0 ? table.lineNumber : table.lineNumber + 1 + row;
        if (lineNumber < 1 || lineNumber > doc.lines) return null;
        let rowCells = table.rows.get(lineNumber);
        if (!rowCells) {
          rowCells = splitTableRow(doc.line(lineNumber).text);
          table.rows.set(lineNumber, rowCells);
        }
        return rowCells[col] ?? null;
      };
      const changed = new Set<HTMLElement>();
      for (const cellView of cells) {
        const isHeader = !!cellView.closest("th.tbl-header-cell");
        const container = Array.from(cellView.childNodes).find(
          (node): node is HTMLElement => node.nodeType === 1 && (node as HTMLElement).dataset.pgMathContent === "1",
        );
        const visible = cellView.textContent ?? "";
        if (!isHeader && !container && !visible.includes("$") && !cellBreak.test(visible)) continue;
        const raw = rawCellText(cellView);
        if (raw === null) continue;
        const significant = Array.from(cellView.childNodes).filter(node => node.nodeType !== 8);
        const clean = !!container && significant.length === 1 && significant[0] === container;
        if (container && clean && container.dataset.pgRaw === raw) continue;
        const lines = raw.split(cellBreak);
        const math = enabled && !isHeader && raw.includes("$");
        if (!isHeader && lines.length === 1 && (!math || !splitInlineMath(raw))) {
          if (container) {
            cellView.textContent = raw;
            changed.add(cellView);
          }
          continue;
        }
        cellView.textContent = "";
        const next = cellView.ownerDocument.createElement("span");
        next.className = "pg-table-math-content";
        next.dataset.pgMathContent = "1";
        next.dataset.pgRaw = raw;
        if (lines.length > 1) next.dataset.pgCellBreak = "1";
        for (const [index, line] of lines.entries()) {
          if (index) next.appendChild(cellView.ownerDocument.createElement("br"));
          if (isHeader) renderHeaderCell(next, line, enabled);
          else for (const part of (math ? splitInlineMath(line) : null) ?? [line]) {
            if (typeof part === "string") next.append(part);
            else next.appendChild(mathSpan(cellView.ownerDocument, part.math));
          }
        }
        cellView.appendChild(next);
        changed.add(cellView);
      }
      for (const cell of changed) {
        cell.dispatchEvent(new CustomEvent("pagella-table-math-rendered", { bubbles: true }));
      }
      if (changed.size || structureChanged) this.view.requestMeasure();
    }
  });
}
