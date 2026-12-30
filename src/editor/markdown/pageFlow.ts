// Offsets use CodeMirror's normalized document coordinates. A break reserves
// vertical space only. No text or line separators are inserted into the file.
export interface PaperRow {
  from: number;
  height: number;
  continued?: boolean;
  tableRow?: number;
  breakBefore?: boolean;
  keepNext?: boolean;
  repeatHeader?: number;
}

export interface PaperBreak {
  at: number;
  remaining: number;
  inline: boolean;
  tableRow?: number;
}

export function paginate(rows: Iterable<PaperRow>, capacity: number) {
  const breaks: PaperBreak[] = [];
  const blocks = Array.from(rows);
  // Compute the space a heading needs with the next paragraph in one pass,
  // even across a long run of blank lines or consecutive headings.
  const required = new Float64Array(blocks.length);
  for (let i = blocks.length - 1; i >= 0; i--) {
    const row = blocks[i];
    const next = blocks[i + 1];
    let height = row.height;
    if (next && !next.breakBefore) {
      if (row.keepNext || row.height <= 0.1) {
        height += required[i + 1];
      } else if (!row.continued && next.continued) {
        // Leave at least two lines, or all three if splitting would strand one.
        height += next.height;
        if (blocks[i + 2]?.continued && !blocks[i + 3]?.continued) height += blocks[i + 2].height;
      }
    }
    required[i] = height;
  }
  let used = 0;
  let pageStart = 0;
  for (let i = 0; i < blocks.length; i++) {
    const row = blocks[i];
    const needed = required[i] > capacity || row.height <= 0.1 ? row.height : required[i];
    if (used > 0.1 && (row.breakBefore || used + needed > capacity + 0.01)) {
      let cut = i;
      // If the last line alone would spill, leave at least two on either page.
      if (row.continued && !row.breakBefore && !blocks[i + 1]?.continued &&
          i - pageStart >= 3 && blocks[i - 2].continued && blocks[i - 1].continued &&
          blocks[i - 1].height + row.height <= capacity) cut--;
      const moved = cut < i ? blocks[cut].height : 0;
      const start = blocks[cut];
      breaks.push({ at: start.from, remaining: Math.max(0, capacity - used + moved),
        inline: !!start.continued, tableRow: start.tableRow });
      pageStart = cut;
      used = moved + (row.repeatHeader ?? 0);
    }
    used += row.height;
  }
  return { breaks, remaining: Math.max(0, capacity - used) };
}
