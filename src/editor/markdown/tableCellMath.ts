import type { Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { renderKatexCached } from "../word/wordLayout";

type MathPart = string | { math: string };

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
    parts.push({ math: expr });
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

/**
 * Render inline math inside the read-only table cell views produced by the
 * table extension. The rendered content is rebuilt from the current Markdown
 * table source so table edits and cell-view re-renders cannot leave stale
 * formulas. Editing still uses the table extension's nested CodeMirror editor
 * with the original Markdown text.
 */
export function tableCellMath(enabled = true): Extension {
  if (!enabled) return [];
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
      if (update.viewportChanged || update.transactions.some(tr => tr.reconfigured)) {
        this.schedule();
        return;
      }
      if (!update.docChanged) return;
      for (const widget of Array.from(this.view.contentDOM.querySelectorAll<HTMLElement>(".tbl-table-widget"))) {
        try {
          const from = this.view.posAtDOM(widget, 0);
          const to = this.view.lineBlockAt(from).to;
          if (update.changes.touchesRange(from, to)) {
            this.schedule();
            return;
          }
        } catch {
          // Ignore a widget that was detached during this update.
        }
      }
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
      for (const widget of this.view.contentDOM.querySelectorAll(".tbl-table-widget")) {
        if (this.clean.has(widget)) continue;
        this.clean.add(widget);
        // A table without math needs no per-cell traversal. Check existing
        // rendered math as well, since it no longer contains dollar signs.
        if (widget.textContent?.includes("$") || widget.querySelector("[data-pg-math-content]")) {
          for (const cell of widget.querySelectorAll<HTMLElement>(".tbl-cell-view")) cells.push(cell);
        }
      }
      if (!cells.length) return;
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
      let changed = false;
      for (const cellView of cells) {
        const container = Array.from(cellView.childNodes).find(
          (node): node is HTMLElement => node.nodeType === 1 && (node as HTMLElement).dataset.pgMathContent === "1",
        );
        if (!container && !(cellView.textContent ?? "").includes("$")) continue;
        const raw = rawCellText(cellView);
        if (raw === null) continue;
        const significant = Array.from(cellView.childNodes).filter(node => node.nodeType !== 8);
        const clean = !!container && significant.length === 1 && significant[0] === container;
        const pieces = splitInlineMath(raw);
        if (!pieces) {
          if (container) {
            cellView.textContent = raw;
            delete cellView.dataset.pgRawText;
            changed = true;
          }
          continue;
        }
        if (container && clean && container.dataset.pgRaw === raw) continue;
        cellView.textContent = "";
        const next = cellView.ownerDocument.createElement("span");
        next.className = "pg-table-math-content";
        next.dataset.pgMathContent = "1";
        next.dataset.pgRaw = raw;
        for (const part of pieces) {
          if (typeof part === "string") {
            if (part) next.appendChild(cellView.ownerDocument.createTextNode(part));
          } else {
            next.appendChild(mathSpan(cellView.ownerDocument, part.math));
          }
        }
        cellView.appendChild(next);
        cellView.dataset.pgRawText = raw;
        changed = true;
      }
      if (changed) this.view.requestMeasure();
    }
  });
}
