import type { ChangeSpec, Extension, Text } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { LineReadableDoc } from "../word/paperMetrics";

const COLWIDTHS_COMMENT_RE = /^\s*<!--\s*colwidths\s*:\s*([0-9.,%\s]+?)\s*-->\s*$/i;
const MIN_COL_WIDTH_PCT = 8;

/**
 * Parse a `<!-- colwidths: 20%, 50%, 30% -->` comment line into normalized
 * percentages summing to 100. Returns null if the line is not a valid comment.
 */
export function parseColWidthsComment(lineText: string): number[] | null {
  const m = COLWIDTHS_COMMENT_RE.exec(lineText);
  if (!m) return null;
  const rawParts = m[1].includes(",") ? m[1].split(",") : m[1].trim().split(/\s+/);
  const nums: number[] = [];
  for (const part of rawParts) {
    const cleaned = part.trim().replace(/%$/, "").trim();
    if (!cleaned) continue;
    const val = Number(cleaned);
    if (!Number.isFinite(val) || val <= 0) return null;
    nums.push(val);
  }
  if (nums.length < 2) return null;
  return normalizeColWidths(nums);
}

/**
 * Normalize positive column width weights into percentages summing to 100.0
 * (rounded to 1 decimal place, with each column at least minPct when possible).
 */
export function normalizeColWidths(widths: number[], minPct = MIN_COL_WIDTH_PCT): number[] {
  const count = widths.length;
  if (count === 0) return [];
  const effectiveMin = Math.min(minPct, Math.floor((100 / count) * 10) / 10);
  const total = widths.reduce((sum, w) => sum + (Number.isFinite(w) && w > 0 ? w : 1), 0);
  if (total <= 0) {
    const even = Math.round((100 / count) * 10) / 10;
    const out = Array.from({ length: count }, () => even);
    out[count - 1] = Math.round((100 - even * (count - 1)) * 10) / 10;
    return out;
  }
  const scaled = widths.map((w) => Math.max(effectiveMin, (w / total) * 100));
  const scaledSum = scaled.reduce((a, b) => a + b, 0);
  const rounded = scaled.map((w) => Math.round(((w / scaledSum) * 100) * 10) / 10);
  const prefixSum = rounded.slice(0, -1).reduce((a, b) => a + b, 0);
  rounded[count - 1] = Math.round((100 - prefixSum) * 10) / 10;
  return rounded;
}

export function formatColWidthsComment(widths: number[]): string {
  const normalized = normalizeColWidths(widths);
  const formatted = normalized.map((w) => {
    const s = Number.isInteger(w) ? String(w) : w.toFixed(1).replace(/\.0$/, "");
    return `${s}%`;
  });
  return `<!-- colwidths: ${formatted.join(", ")} -->`;
}

/**
 * Look up a `<!-- colwidths: ... -->` comment immediately above a Markdown table
 * (either on line `tableLineNumber - 1`, or `tableLineNumber - 2` if separated by one blank line).
 */
export function findTableColWidthsLine(
  doc: LineReadableDoc,
  tableLineNumber: number,
): { lineNumber: number; widths: number[] } | null {
  if (tableLineNumber <= 1) return null;
  const prev = doc.line(tableLineNumber - 1).text;
  const direct = parseColWidthsComment(prev);
  if (direct) return { lineNumber: tableLineNumber - 1, widths: direct };
  if ((prev.trim() === "" || /^\s*<!-- table-spans:/.test(prev)) && tableLineNumber > 2) {
    const prev2 = doc.line(tableLineNumber - 2).text;
    const spaced = parseColWidthsComment(prev2);
    if (spaced) return { lineNumber: tableLineNumber - 2, widths: spaced };
  }
  return null;
}

/**
 * Build a CodeMirror ChangeSpec that updates an existing `<!-- colwidths: ... -->`
 * line above a table or inserts a new one immediately above `tableStartPos`.
 */
export function buildColWidthsChange(
  doc: Text,
  tableStartPos: number,
  widths: number[],
): ChangeSpec {
  const tableLine = doc.lineAt(tableStartPos);
  const comment = formatColWidthsComment(widths);
  const existing = findTableColWidthsLine(doc, tableLine.number);
  if (existing) {
    const targetLine = doc.line(existing.lineNumber);
    return { from: targetLine.from, to: targetLine.to, insert: comment };
  }
  return { from: tableLine.from, to: tableLine.from, insert: `${comment}\n` };
}

function applyColGroup(table: HTMLTableElement, widths: number[] | null) {
  const existing = table.querySelector<HTMLTableColElement>("colgroup[data-pg-colwidths]");
  const wrapper = table.closest<HTMLElement>(".tbl-table-wrapper");
  if (!widths) {
    if (existing) existing.remove();
    table.style.tableLayout = "";
    if (wrapper) wrapper.style.width = "";
    return;
  }
  const doc = table.ownerDocument;
  const colgroup = existing ?? doc.createElement("colgroup");
  colgroup.setAttribute("data-pg-colwidths", "1");
  while (colgroup.children.length > widths.length) {
    colgroup.lastElementChild?.remove();
  }
  while (colgroup.children.length < widths.length) {
    colgroup.appendChild(doc.createElement("col"));
  }
  widths.forEach((pct, idx) => {
    const col = colgroup.children[idx] as HTMLTableColElement;
    col.style.width = `${pct}%`;
  });
  if (!existing) {
    table.insertBefore(colgroup, table.firstChild);
  }
  table.style.tableLayout = "fixed";
  table.style.width = "100%";
  if (wrapper) wrapper.style.width = "100%";
}

function ensureResizeHandles(table: HTMLTableElement) {
  const headerRow = table.querySelector<HTMLTableRowElement>("tr.tbl-table-row");
  if (!headerRow) return;
  const ths = Array.from(headerRow.querySelectorAll<HTMLTableCellElement>("th.tbl-header-cell"));
  if (ths.length < 2) return;
  const doc = table.ownerDocument;
  ths.forEach((th, idx) => {
    const existing = th.querySelector<HTMLElement>(":scope > .pg-col-resize-handle");
    if (idx === ths.length - 1) {
      existing?.remove();
      return;
    }
    if (existing) {
      existing.dataset.colIndex = String(idx);
      return;
    }
    const handle = doc.createElement("span");
    handle.className = "pg-col-resize-handle";
    handle.dataset.colIndex = String(idx);
    handle.setAttribute("contenteditable", "false");
    th.appendChild(handle);
  });
}

/**
 * CodeMirror extension that:
 * 1. Applies `<!-- colwidths: ... -->` proportions to rendered Markdown tables.
 * 2. Adds draggable resize handles to table header column borders and persists
 *    updated percentages back into the `<!-- colwidths: ... -->` comment.
 */
export function tableColumnResize(): Extension {
  return ViewPlugin.fromClass(
    class {
      private readonly view: EditorView;
      private observer: MutationObserver;
      private dragging = false;
      private rafId = 0;

      constructor(view: EditorView) {
        this.view = view;
        this.observer = new MutationObserver(() => this.scheduleSync());
        this.observer.observe(view.contentDOM, { childList: true, subtree: true });
        view.contentDOM.addEventListener("pointerdown", this.onPointerDown, true);
        view.contentDOM.addEventListener("mousedown", this.onGuardHandleMouseDown, true);
        view.contentDOM.addEventListener("click", this.onGuardHandleClick, true);
        this.scheduleSync();
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.scheduleSync();
        }
      }

      destroy() {
        this.observer.disconnect();
        this.view.contentDOM.removeEventListener("pointerdown", this.onPointerDown, true);
        this.view.contentDOM.removeEventListener("mousedown", this.onGuardHandleMouseDown, true);
        this.view.contentDOM.removeEventListener("click", this.onGuardHandleClick, true);
        if (this.rafId) {
          this.view.dom.ownerDocument.defaultView?.cancelAnimationFrame(this.rafId);
        }
      }

      private scheduleSync = () => {
        if (this.dragging || this.rafId) return;
        const win = this.view.dom.ownerDocument.defaultView;
        if (!win) return;
        this.rafId = win.requestAnimationFrame(() => {
          this.rafId = 0;
          this.syncTables();
        });
      };

      private syncTables() {
        if (this.dragging) return;
        const { doc } = this.view.state;
        const widgets = this.view.contentDOM.querySelectorAll<HTMLElement>(".tbl-table-widget");
        for (const widget of widgets) {
          const table = widget.querySelector<HTMLTableElement>("table.tbl-table");
          if (!table) continue;
          let pos = -1;
          try {
            pos = this.view.posAtDOM(widget, 0);
          } catch {
            continue;
          }
          if (pos < 0 || pos > doc.length) continue;
          const tableLine = doc.lineAt(pos);
          const headerCells = table.querySelectorAll("tr.tbl-table-row:first-child th.tbl-header-cell");
          const found = findTableColWidthsLine(doc, tableLine.number);
          const widths = found && found.widths.length === headerCells.length ? found.widths : null;
          applyColGroup(table, widths);
          ensureResizeHandles(table);
        }
      }

      private onGuardHandleMouseDown = (event: MouseEvent) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest(".pg-col-resize-handle")) {
          event.preventDefault();
          event.stopPropagation();
        }
      };

      private onGuardHandleClick = (event: MouseEvent) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest(".pg-col-resize-handle")) {
          event.preventDefault();
          event.stopPropagation();
        }
      };

      private onPointerDown = (event: PointerEvent) => {
        const target = event.target as HTMLElement | null;
        const handle = target?.closest<HTMLElement>(".pg-col-resize-handle");
        if (!handle || event.button !== 0) return;

        const table = handle.closest<HTMLTableElement>("table.tbl-table");
        const widget = handle.closest<HTMLElement>(".tbl-table-widget");
        if (!table || !widget) return;

        const colIdx = Number(handle.dataset.colIndex);
        const ths = Array.from(
          table.querySelectorAll<HTMLTableCellElement>("tr.tbl-table-row:first-child th.tbl-header-cell"),
        );
        if (!Number.isInteger(colIdx) || colIdx < 0 || colIdx >= ths.length - 1) return;

        event.preventDefault();
        event.stopPropagation();

        const win = this.view.dom.ownerDocument.defaultView;
        if (!win) return;

        const startX = event.clientX;
        const startWidthsPx = ths.map((th) => th.getBoundingClientRect().width);
        const totalWidthPx = startWidthsPx.reduce((a, b) => a + b, 0);
        if (totalWidthPx <= 0) return;

        const minPx = Math.max(32 * this.view.scaleX, totalWidthPx * (MIN_COL_WIDTH_PCT / 100));
        let currentWidthsPct = normalizeColWidths(startWidthsPx);
        applyColGroup(table, currentWidthsPct);

        this.dragging = true;
        handle.classList.add("pg-col-resize-active");
        this.view.dom.ownerDocument.body.style.cursor = "col-resize";

        const onMove = (moveEvent: PointerEvent) => {
          const rawDelta = moveEvent.clientX - startX;
          const pairTotal = startWidthsPx[colIdx] + startWidthsPx[colIdx + 1];
          const clampedLeft = Math.max(minPx, Math.min(pairTotal - minPx, startWidthsPx[colIdx] + rawDelta));
          const clampedRight = pairTotal - clampedLeft;
          const nextPx = startWidthsPx.slice();
          nextPx[colIdx] = clampedLeft;
          nextPx[colIdx + 1] = clampedRight;
          currentWidthsPct = normalizeColWidths(nextPx);
          applyColGroup(table, currentWidthsPct);
        };

        const finish = (commit: boolean) => {
          win.removeEventListener("pointermove", onMove, true);
          win.removeEventListener("pointerup", onUp, true);
          win.removeEventListener("pointercancel", onCancel, true);
          handle.classList.remove("pg-col-resize-active");
          this.view.dom.ownerDocument.body.style.cursor = "";
          this.dragging = false;

          if (commit) {
            try {
              const pos = this.view.posAtDOM(widget, 0);
              if (pos >= 0 && pos <= this.view.state.doc.length) {
                const change = buildColWidthsChange(this.view.state.doc, pos, currentWidthsPct);
                this.view.dispatch({ changes: change });
              }
            } catch {
              // Ignore if widget unmounted mid-drag
            }
          }
          this.scheduleSync();
        };

        const onUp = () => finish(true);
        const onCancel = () => finish(false);

        win.addEventListener("pointermove", onMove, true);
        win.addEventListener("pointerup", onUp, true);
        win.addEventListener("pointercancel", onCancel, true);
      };
    },
  );
}
