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

// The DOM reports fractional pixels (especially at noninteger zoom levels).
// Ignore negligible measurement noise when comparing successive page plans.
export function pagePlanKey(plan: ReturnType<typeof paginate>, zoom: number) {
  const px = (value: number) => Math.round(value * 4) / 4;
  return JSON.stringify([zoom, plan.breaks.map(b => [b.at, px(b.remaining), b.inline, b.tableRow]), px(plan.remaining)]);
}

export function tableContentHeight(rendered: number, pageGap: number) {
  return Math.max(0, rendered - pageGap);
}

interface Checkpoint { used: number; pageStart: number; count: number }
interface Snapshot {
  capacity: number;
  blocks: PaperRow[];
  breaks: PaperBreak[];
  remaining: number;
  checkpoints: Map<number, Checkpoint>;
}

// Keep one snapshot per view. Rows are immutable. Checkpoints are before
// paragraph starts, so a widow correction can never move a cached row.
export function createPaginator() {
  let previous: Snapshot | undefined;
  return (rows: Iterable<PaperRow>, capacity: number) => {
    previous = flow(Array.from(rows), capacity, previous);
    return { breaks: previous.breaks, remaining: previous.remaining };
  };
}

export function paginate(rows: Iterable<PaperRow>, capacity: number) {
  const { breaks, remaining } = flow(Array.from(rows), capacity);
  return { breaks, remaining };
}

function flow(blocks: PaperRow[], capacity: number, previous?: Snapshot): Snapshot {
  const checkpoints = new Map<number, Checkpoint>();
  let first = 0, suffix = blocks.length, used = 0, pageStart = 0;
  let breaks: PaperBreak[] = [];
  if (previous && previous.capacity === capacity) {
    const old = previous.blocks;
    let dirty = 0;
    while (dirty < blocks.length && blocks[dirty] === old[dirty]) dirty++;
    if (dirty === blocks.length && dirty === old.length) return previous;
    if (old.length === blocks.length) {
      while (suffix > dirty && blocks[suffix - 1] === old[suffix - 1]) suffix--;
    }
    // Lookahead spans up to three lines plus an arbitrary chain of
    // headings and separators. Rewind to a safe checkpoint before both.
    dirty = Math.max(0, dirty - 3);
    while (dirty && (blocks[dirty - 1].keepNext || blocks[dirty - 1].height <= 0.1)) dirty--;
    for (const [index, point] of previous.checkpoints) {
      if (index > dirty) break;
      checkpoints.set(index, point);
      first = index;
      used = point.used;
      pageStart = point.pageStart;
    }
    breaks = previous.breaks.slice(0, checkpoints.get(first)?.count ?? 0);
  }
  // Compute the space a heading needs with the next paragraph in one pass,
  // even across a long run of blank lines or consecutive headings.
  const required = new Float64Array(blocks.length);
  for (let i = blocks.length - 1; i >= first; i--) {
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
  let lastCheckpoint = first;
  for (let i = first; i < blocks.length; i++) {
    const row = blocks[i];
    if (i - lastCheckpoint >= 64 && !row.continued) {
      lastCheckpoint = i;
      checkpoints.set(i, { used, pageStart, count: breaks.length });
      const old = i >= suffix ? previous?.checkpoints.get(i) : undefined;
      if (previous && old && used === old.used && pageStart === old.pageStart) {
        const delta = breaks.length - old.count;
        for (const [index, point] of previous.checkpoints) {
          if (index > i) checkpoints.set(index, { ...point, count: point.count + delta });
        }
        return { blocks, capacity, checkpoints, remaining: previous.remaining,
          breaks: breaks.concat(previous.breaks.slice(old.count)) };
      }
    }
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
  return { blocks, capacity, checkpoints, breaks, remaining: Math.max(0, capacity - used) };
}
