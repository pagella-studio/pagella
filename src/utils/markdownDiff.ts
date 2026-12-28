import { t } from "../i18n";

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function tokenize(text: string): string[] {
  return String(text ?? "").match(/\s+|[\u3400-\u9fff]|[A-Za-z0-9_]+|[^\sA-Za-z0-9_\u3400-\u9fff]/g) ?? [];
}

function buildWordDiff(before: string, after: string): Array<{ type: "same" | "del" | "ins"; text: string }> {
  const a = tokenize(before);
  const b = tokenize(after);
  const n = a.length;
  const m = b.length;
  if (n * m > 500_000) {
    return [
      { type: "del", text: before },
      { type: "ins", text: after },
    ];
  }
  const dp = new Uint32Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[at(i, j)] = a[i] === b[j]
        ? dp[at(i + 1, j + 1)] + 1
        : Math.max(dp[at(i + 1, j)], dp[at(i, j + 1)]);
    }
  }
  const parts: Array<{ type: "same" | "del" | "ins"; text: string }> = [];
  const push = (type: "same" | "del" | "ins", text: string) => {
    if (!text) return;
    const last = parts[parts.length - 1];
    if (last && last.type === type) last.text += text;
    else parts.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push("same", a[i]);
      i++;
      j++;
    } else if (dp[at(i + 1, j)] >= dp[at(i, j + 1)]) {
      push("del", a[i++]);
    } else {
      push("ins", b[j++]);
    }
  }
  while (i < n) push("del", a[i++]);
  while (j < m) push("ins", b[j++]);
  return parts;
}

function splitDiffLines(text: string): string[] {
  return String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
}

type LineOp = { type: "same" | "del" | "ins"; text: string; oldNo?: number; newNo?: number };

function buildLineDiffOps(before: string, after: string): LineOp[] {
  const a = splitDiffLines(before);
  const b = splitDiffLines(after);
  const n = a.length;
  const m = b.length;

  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < n - prefix
    && suffix < m - prefix
    && a[n - 1 - suffix] === b[m - 1 - suffix]
  ) suffix++;

  const ops: LineOp[] = [];
  for (let i = 0; i < prefix; i++) {
    ops.push({ type: "same", text: a[i], oldNo: i + 1, newNo: i + 1 });
  }
  const aMid = a.slice(prefix, n - suffix);
  const bMid = b.slice(prefix, m - suffix);
  const midN = aMid.length;
  const midM = bMid.length;
  const oldOffset = prefix;
  const newOffset = prefix;

  if (midN * midM > 400_000) {
    for (let i = 0; i < midN; i++) ops.push({ type: "del", text: aMid[i], oldNo: oldOffset + i + 1 });
    for (let j = 0; j < midM; j++) ops.push({ type: "ins", text: bMid[j], newNo: newOffset + j + 1 });
  } else {
    const width = midM + 1;
    const dp = new Uint32Array((midN + 1) * width);
    for (let i = midN - 1; i >= 0; i--) {
      for (let j = midM - 1; j >= 0; j--) {
        dp[i * width + j] = aMid[i] === bMid[j]
          ? dp[(i + 1) * width + j + 1] + 1
          : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < midN && j < midM) {
      if (aMid[i] === bMid[j]) {
        ops.push({ type: "same", text: aMid[i], oldNo: oldOffset + i + 1, newNo: newOffset + j + 1 });
        i++;
        j++;
      } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
        ops.push({ type: "del", text: aMid[i], oldNo: oldOffset + i + 1 });
        i++;
      } else {
        ops.push({ type: "ins", text: bMid[j], newNo: newOffset + j + 1 });
        j++;
      }
    }
    while (i < midN) ops.push({ type: "del", text: aMid[i], oldNo: oldOffset + i + 1 }), i++;
    while (j < midM) ops.push({ type: "ins", text: bMid[j], newNo: newOffset + j + 1 }), j++;
  }

  for (let s = 0; s < suffix; s++) {
    ops.push({
      type: "same",
      text: a[n - suffix + s],
      oldNo: n - suffix + s + 1,
      newNo: m - suffix + s + 1,
    });
  }
  return ops;
}

function renderWordDiffSide(text: string, otherText: string, side: "del" | "ins"): string {
  const parts = side === "del" ? buildWordDiff(text, otherText) : buildWordDiff(otherText, text);
  return parts
    .filter((part) => part.type === "same" || part.type === side)
    .map((part) => `<span class="columbia-diff-${part.type}">${escapeHtml(part.text)}</span>`)
    .join("");
}

function diffRow(type: "same" | "del" | "ins", oldNo: number | string, newNo: number | string, sign: string, html: string): string {
  return `<div class="columbia-diff-row ${type}" role="row">` +
    `<span class="columbia-diff-num" aria-hidden="true">${oldNo || ""}</span>` +
    `<span class="columbia-diff-num" aria-hidden="true">${newNo || ""}</span>` +
    `<span class="columbia-diff-sign" aria-hidden="true">${sign}</span>` +
    `<span class="columbia-diff-code">${html || " "}</span>` +
    `</div>`;
}

function renderChangedLines(deleted: LineOp[], inserted: LineOp[]): string {
  let html = "";
  const paired = Math.min(deleted.length, inserted.length);
  for (let p = 0; p < deleted.length; p++) {
    const inner = p < paired
      ? renderWordDiffSide(deleted[p].text, inserted[p].text, "del")
      : escapeHtml(deleted[p].text);
    html += diffRow("del", deleted[p].oldNo ?? 0, "", "−", inner);
  }
  for (let p = 0; p < inserted.length; p++) {
    const inner = p < paired
      ? renderWordDiffSide(inserted[p].text, deleted[p].text, "ins")
      : escapeHtml(inserted[p].text);
    html += diffRow("ins", "", inserted[p].newNo ?? 0, "+", inner);
  }
  return html;
}

export interface InlineColumbiaDiffBlock {
  kind: "replace" | "before-line" | "append";
  startLine?: number;
  endLine?: number;
  line?: number;
  html: string;
}

export interface InlineColumbiaDiffResult {
  blocks: InlineColumbiaDiffBlock[];
  additions: number;
  deletions: number;
  unchanged: boolean;
}

/**
 * Build Columbia's line/word diff markup for each changed block only. The
 * toolbar diff tool places these blocks directly in the CodeMirror document
 * flow at the edited lines; unchanged lines are not wrapped or covered.
 */
export function buildInlineColumbiaDiff(before: string, after: string): InlineColumbiaDiffResult {
  const ops = buildLineDiffOps(before, after);
  let additions = 0;
  let deletions = 0;
  const drafts: Array<Omit<InlineColumbiaDiffBlock, "html"> & { rowsHtml: string }> = [];

  let index = 0;
  while (index < ops.length) {
    if (ops[index].type === "same") {
      index++;
      continue;
    }
    const deleted: LineOp[] = [];
    const inserted: LineOp[] = [];
    while (index < ops.length && ops[index].type !== "same") {
      if (ops[index].type === "del") {
        deleted.push(ops[index]);
        deletions++;
      } else {
        inserted.push(ops[index]);
        additions++;
      }
      index++;
    }
    const rowsHtml = renderChangedLines(deleted, inserted);
    if (inserted.length > 0) {
      drafts.push({
        kind: "replace",
        startLine: inserted[0].newNo,
        endLine: inserted[inserted.length - 1].newNo,
        rowsHtml,
      });
      continue;
    }

    let nextLine: number | undefined;
    for (let lookahead = index; lookahead < ops.length; lookahead++) {
      if (ops[lookahead].newNo != null) {
        nextLine = ops[lookahead].newNo;
        break;
      }
    }
    drafts.push(nextLine != null
      ? { kind: "before-line", line: nextLine, rowsHtml }
      : { kind: "append", rowsHtml });
  }

  if (drafts.length === 0) {
    return { blocks: [], additions: 0, deletions: 0, unchanged: true };
  }

  const summary =
    `<div class="columbia-diff-summary">` +
    `<span class="columbia-diff-badge del">${escapeHtml(t("diff.deletedLines", { count: deletions }))}</span>` +
    `<span class="columbia-diff-badge ins">${escapeHtml(t("diff.addedLines", { count: additions }))}</span>` +
    `</div>`;

  const blocks = drafts.map((draft, draftIndex) => ({
    kind: draft.kind,
    ...(draft.startLine != null ? { startLine: draft.startLine } : {}),
    ...(draft.endLine != null ? { endLine: draft.endLine } : {}),
    ...(draft.line != null ? { line: draft.line } : {}),
    html:
      `<div class="columbia-diff cm-columbia-inline-diff" data-columbia-inline-diff>` +
      `${draftIndex === 0 ? summary : ""}` +
      `<div class="columbia-diff-lines" role="table" aria-label="${escapeHtml(t("diff.ariaLabel"))}">${draft.rowsHtml}</div>` +
      `</div>`,
  }));

  return { blocks, additions, deletions, unchanged: false };
}
