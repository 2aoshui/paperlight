import { a1ToCoord, normalizeRange, parseCellKey, type SheetModel, type CellCoord } from './types.ts';

export interface ReportView {
  header: boolean;
  filters: Readonly<Record<number, ReadonlySet<string>>>;
}
export const DEFAULT_VIEW: ReportView = { header: true, filters: {} };
export type DisplayValue = (row: number, col: number) => string;

export function matchingCells(sheet: SheetModel, query: string, display: DisplayValue, hidden?: Uint8Array) {
  const term = query.trim().toLowerCase();
  const hits: CellCoord[] = [];
  if (!term) return hits;
  for (const key in sheet.cells) {
    const { row, col } = parseCellKey(key);
    if (hidden?.[row]) continue;
    if (sheet.cells[key].raw.toLowerCase().includes(term) || display(row, col).toLowerCase().includes(term)) {
      hits.push({ row, col });
    }
  }
  return hits.sort((a, b) => a.row - b.row || a.col - b.col);
}

export function usedSize(sheet: SheetModel | null) {
  let rows = sheet?.delimited?.rows.length ?? 0;
  let cols = 0;
  if (sheet) {
    for (const key in sheet.cells) {
      if (!sheet.cells[key].raw && !sheet.cells[key].source?.csvToken) continue;
      const { row, col } = parseCellKey(key);
      if (row + 1 > rows) rows = row + 1;
      if (col + 1 > cols) cols = col + 1;
    }
    for (const record of sheet.delimited?.rows ?? []) cols = Math.max(cols, record.width);
  }
  return { rows, cols };
}

export function parseSortRange(text: string, sheet: SheetModel) {
  const refs = text.trim().split(':');
  if (refs.length !== 2) return null;
  const start = a1ToCoord(refs[0]);
  const end = a1ToCoord(refs[1]);
  if (!start || !end) return null;
  const range = normalizeRange({ r1: start.row, c1: start.col, r2: end.row, c2: end.col });
  return range.r2 < sheet.rowCount && range.c2 < sheet.colCount && range.r1 < range.r2 ? range : null;
}

// Original row numbers survive filtering. Blank grid padding remains editable,
// while the reported counts only include actual records (excluding the header).
export function projectRows(view: ReportView, rowCount: number, display: DisplayValue) {
  const filters = Object.entries(view.filters).map(([col, values]) => [Number(col), values] as const);
  if (!filters.length) return undefined;
  const first = Number(view.header);
  const hidden = new Uint8Array(rowCount);
  let count = 0;
  for (let row = first; row < rowCount; row++) {
    if (filters.every(([col, values]) => values.has(display(row, col)))) count++;
    else hidden[row] = 1;
  }
  return { hidden, count, total: Math.max(0, rowCount - first) };
}

export function visibleRow(hidden: Uint8Array | undefined, row: number, direction: 1 | -1, limit: number) {
  while (hidden?.[row]) row += direction;
  return row >= 0 && row < limit ? row : -1;
}

// Ctrl+Arrow traverses consecutive visible values. A blank in a filtered-out
// record must neither stop a jump nor become its destination.
export function dataEdge(
  from: number, direction: 1 | -1, limit: number, filled: (index: number) => boolean, hidden?: Uint8Array
) {
  let current = from;
  let next = visibleRow(hidden, current + direction, direction, limit);
  if (next < 0) return current;
  const contiguous = filled(current) && filled(next);
  while (next >= 0) {
    if (contiguous && !filled(next)) break;
    current = next;
    if (!contiguous && filled(current)) break;
    next = visibleRow(hidden, current + direction, direction, limit);
  }
  return current;
}

export function setColumnFilter(view: ReportView, column: number, values?: ReadonlySet<string>): ReportView {
  const filters = { ...view.filters };
  if (values) filters[column] = values;
  else delete filters[column];
  return { ...view, filters };
}

export function columnChoices(view: ReportView, column: number, rows: number, display: DisplayValue) {
  const { filters } = setColumnFilter(view, column);
  const others = projectRows({ ...view, filters }, rows, display);
  const result = new Map<string, number>();
  for (let r = Number(view.header); r < rows; r++) {
    if (others?.hidden[r]) continue;
    const value = display(r, column);
    result.set(value, (result.get(value) ?? 0) + 1);
  }
  // Selected values excluded by another column stay available to deselect.
  for (const value of view.filters[column] ?? []) if (!result.has(value)) result.set(value, 0);
  return result;
}
