import { cellKey, DEFAULT_ROW_HEIGHT, type CellRange } from './types.ts';

export function getRowOffsets(
  count: number, sizes: Record<number, number>, measured: ReadonlyMap<number, number>, hidden?: Uint8Array
) {
  const offsets = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) {
    offsets[i + 1] = offsets[i] + (hidden?.[i] ? 0 : measured.get(i) ?? sizes[i] ?? DEFAULT_ROW_HEIGHT);
  }
  return offsets;
}

function rowAt(offsets: Float64Array, position: number) {
  let low = 0;
  let high = offsets.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (offsets[middle + 1] <= position) low = middle + 1;
    else high = middle;
  }
  return low;
}

type Row = { index: number; spacer?: undefined } | { index: number; spacer: number };

// Preserve original row coordinates. Offscreen rows are represented by a single
// spacer per gap, keeping frozen rows and an active textarea mounted on scroll.
export function getRowWindow(
  offsets: Float64Array, top: number, height: number, frozen: number, editing?: number
) {
  const count = offsets.length - 1;
  const start = Math.max(0, rowAt(offsets, top) - 6);
  const end = Math.min(count, rowAt(offsets, top + height) + 7);
  const rows: Row[] = [];
  let next = 0;
  const gap = (until: number) => {
    if (offsets[until] > offsets[next]) rows.push({ index: next, spacer: offsets[until] - offsets[next] });
    next = until;
  };
  const include = (index: number) => {
    if (index < next || index >= count || offsets[index + 1] === offsets[index]) return;
    gap(index);
    rows.push({ index });
    next++;
  };
  for (let r = 0; r < Math.min(frozen, count); r++) include(r);
  if (editing !== undefined && editing < start) include(editing);
  for (let r = start; r < end; r++) include(r);
  if (editing !== undefined && editing >= end) include(editing);
  gap(count);
  return rows;
}

// A native rowSpan cannot cross a spacer. Clip each visible segment and route
// clicks, edits and formula references back to the real top-left cell.
export function visibleMerges(rows: Row[], ranges: CellRange[], columns: number) {
  const anchors = new Map<string, { row: number; rowSpan: number; colSpan: number }>();
  const covered = new Set<string>();
  if (!ranges.length) return { anchors, covered };
  const segments: { first: number; last: number }[] = [];
  for (const row of rows) {
    if (row.spacer !== undefined) continue;
    const last = segments.at(-1);
    if (last && last.last + 1 === row.index) last.last++;
    else segments.push({ first: row.index, last: row.index });
  }
  for (const m of ranges) {
    const right = Math.min(m.c2, columns - 1);
    for (const { first, last } of segments) {
      const start = Math.max(m.r1, first);
      const end = Math.min(m.r2, last);
      if (start > end || m.c1 > right) continue;
      anchors.set(cellKey(start, m.c1), {
        row: m.r1, rowSpan: end - start + 1, colSpan: right - m.c1 + 1,
      });
      for (let r = start; r <= end; r++) {
        for (let c = m.c1; c <= right; c++) {
          if (r !== start || c !== m.c1) covered.add(cellKey(r, c));
        }
      }
    }
  }
  return { anchors, covered };
}
