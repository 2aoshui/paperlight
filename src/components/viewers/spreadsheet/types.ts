import type { CellObject } from 'xlsx';

export type CellNumberFormat =
  | 'general'
  | 'number'
  | 'integer'
  | 'currency'
  | 'percent'
  | 'date';

export interface CellBorders {
  top?: boolean;
  right?: boolean;
  bottom?: boolean;
  left?: boolean;
  color?: string;
}

export interface CellFormat {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  fontSize?: number;
  color?: string;
  bgColor?: string;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  wrapText?: boolean;
  numFmt?: CellNumberFormat;
  borders?: CellBorders;
}

export interface CellData {
  /** Raw user string. Imported text beginning with "=" is still text. */
  raw: string;
  format?: CellFormat;
  /** Immutable source fields shared between undo snapshots. */
  source?: Readonly<{
    raw: string;
    xlsx?: Readonly<Pick<CellObject, 't' | 'v' | 'f' | 'c' | 'l' | 'z' | 'w'>>;
    numFmt?: CellNumberFormat;
    csvToken?: string;
  }>;
}

export function isFormulaCell(cell: CellData): boolean {
  return cell.raw.startsWith('=') && (cell.source?.raw !== cell.raw || !!cell.source.xlsx?.f);
}

export interface DelimitedLayout {
  format: ',' | '\t';
  delimiter: string;
  prefix: string;
  rows: ReadonlyArray<{ width: number; ending: string }>;
}

export interface CellCoord {
  row: number;
  col: number;
}

export interface CellRange {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export interface SheetModel {
  id: string;
  name: string;
  rowCount: number;
  colCount: number;
  cells: Record<string, CellData>;
  colWidths: Record<number, number>;
  rowHeights: Record<number, number>;
  merges: CellRange[];
  frozenRows: number;
  autoFilter?: string;
  delimited?: DelimitedLayout;
}

export interface WorkbookModel {
  sheets: SheetModel[];
}

export const DEFAULT_COL_WIDTH = 112;
export const DEFAULT_ROW_HEIGHT = 28;
export const MIN_GRID_ROWS = 40;
export const MIN_GRID_COLS = 16;

export function cellKey(row: number, col: number): string {
  return `${row},${col}`;
}

export function parseCellKey(key: string): CellCoord {
  const split = key.indexOf(',');
  return { row: Number(key.slice(0, split)), col: Number(key.slice(split + 1)) };
}

export function colIndexToLetter(col: number): string {
  let n = col;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

export function letterToColIndex(letters: string): number {
  const upper = letters.toUpperCase();
  let col = 0;
  for (let i = 0; i < upper.length; i++) {
    col = col * 26 + (upper.charCodeAt(i) - 64);
  }
  return col - 1;
}

export function coordToA1(row: number, col: number): string {
  return `${colIndexToLetter(col)}${row + 1}`;
}

export function a1ToCoord(ref: string): CellCoord | null {
  const m = ref.trim().match(/^\$?([A-Za-z]{1,3})\$?(\d+)$/);
  if (!m) return null;
  const col = letterToColIndex(m[1]);
  const row = Number(m[2]) - 1;
  if (row < 0 || col < 0) return null;
  return { row, col };
}

export function normalizeRange(range: CellRange): CellRange {
  return {
    r1: Math.min(range.r1, range.r2),
    c1: Math.min(range.c1, range.c2),
    r2: Math.max(range.r1, range.r2),
    c2: Math.max(range.c1, range.c2),
  };
}

export function formatRangeA1(range: CellRange): string {
  const n = normalizeRange(range);
  if (n.r1 === n.r2 && n.c1 === n.c2) {
    return coordToA1(n.r1, n.c1);
  }
  return `${coordToA1(n.r1, n.c1)}:${coordToA1(n.r2, n.c2)}`;
}

export function isCellInRange(row: number, col: number, range: CellRange): boolean {
  const n = normalizeRange(range);
  return row >= n.r1 && row <= n.r2 && col >= n.c1 && col <= n.c2;
}

export function cloneCellData(cell?: CellData): CellData | undefined {
  if (!cell) return undefined;
  return {
    ...cell,
    format: cell.format
      ? {
          ...cell.format,
          borders: cell.format.borders ? { ...cell.format.borders } : undefined,
        }
      : undefined,
  };
}

export function cloneSheet(sheet: SheetModel): SheetModel {
  const cells: Record<string, CellData> = {};
  for (const [k, v] of Object.entries(sheet.cells)) {
    const c = cloneCellData(v);
    if (c) cells[k] = c;
  }
  return {
    ...sheet,
    cells,
    colWidths: { ...sheet.colWidths },
    rowHeights: { ...sheet.rowHeights },
    merges: sheet.merges.map((m) => ({ ...m })),
  };
}
