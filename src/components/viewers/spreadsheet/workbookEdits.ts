import {
  cellKey, MIN_GRID_COLS, MIN_GRID_ROWS, parseCellKey,
  type CellCoord, type CellData, type SheetModel,
} from './types.ts';
import { adjustStructureReferences } from './formulaEngine.ts';

// A document snapshot can outlive the viewer (save, tab switch, undo). Edits
// replace cells instead of mutating the cell or source shared by older versions.
export function withCellEdit(
  sheets: SheetModel[], sheetIndex: number, coord: CellCoord, raw: string
): SheetModel[] {
  const sheet = sheets[sheetIndex];
  if (!sheet) return sheets;
  const key = cellKey(coord.row, coord.col);
  const previous = sheet.cells[key];
  if ((previous?.raw ?? '') === raw) return sheets;
  const cells = { ...sheet.cells };
  if (!raw && !previous?.format && !previous?.source) {
    delete cells[key];
  } else {
    cells[key] = {
      ...previous, raw,
      format: raw.includes('\n') ? { ...previous?.format, wrapText: true } : previous?.format,
    };
  }
  const result = sheets.slice();
  result[sheetIndex] = {
    ...sheet, cells,
    rowCount: coord.row >= sheet.rowCount - 2 ? coord.row + 10 : sheet.rowCount,
    colCount: coord.col >= sheet.colCount - 2 ? coord.col + 6 : sheet.colCount,
  };
  return result;
}

export function draftWorkbook(sheets: SheetModel[], activeIndex: number, allCells = false) {
  return sheets.map((sheet, index) => ({
    ...sheet,
    cells: allCells || index === activeIndex ? { ...sheet.cells } : sheet.cells,
    rowHeights: { ...sheet.rowHeights },
    colWidths: { ...sheet.colWidths },
    merges: sheet.merges.slice(),
  }));
}

export function editStructure(
  sheets: SheetModel[], activeIndex: number, axis: 'row' | 'col', index: number, delta: 1 | -1
) {
  const draft = draftWorkbook(sheets, activeIndex, true);
  const sheet = draft[activeIndex];
  const isRow = axis === 'row';
  const moved = (position: number) => position >= index ? position + delta : position;
  const cells: Record<string, CellData> = {};
  for (const [key, cell] of Object.entries(sheet.cells)) {
    const { row, col } = parseCellKey(key);
    if (delta === -1 && (isRow ? row : col) === index) continue;
    cells[isRow ? cellKey(moved(row), col) : cellKey(row, moved(col))] = cell;
  }
  sheet.cells = cells;
  const sizes: Record<number, number> = {};
  for (const [key, size] of Object.entries(isRow ? sheet.rowHeights : sheet.colWidths)) {
    if (delta === -1 && Number(key) === index) continue;
    sizes[moved(Number(key))] = size;
  }
  if (isRow) {
    sheet.rowHeights = sizes;
    sheet.rowCount = Math.max(MIN_GRID_ROWS, sheet.rowCount + delta);
  } else {
    sheet.colWidths = sizes;
    sheet.colCount = Math.max(MIN_GRID_COLS, sheet.colCount + delta);
  }
  sheet.merges = sheet.merges.flatMap((merge) => {
    const start = isRow ? merge.r1 : merge.c1;
    const end = isRow ? merge.r2 : merge.c2;
    if (delta === -1 && start === index && end === index) return [];
    const first = delta === -1 && start === index ? start : moved(start);
    const last = moved(end);
    const next = isRow ? { ...merge, r1: first, r2: last } : { ...merge, c1: first, c2: last };
    return next.r1 === next.r2 && next.c1 === next.c2 ? [] : [next];
  });
  adjustStructureReferences(draft, activeIndex, axis, index, delta);
  return draft;
}
