import {
  cellKey, colIndexToLetter, isCellInRange, isFormulaCell, letterToColIndex, parseCellKey,
  type CellCoord, type CellRange, type SheetModel,
} from './types.ts';

// Match a whole A1 range at once so deleting its first/last row shrinks the
// range instead of producing #REF!. Skip string constants and structured names.
const SHEET_CELL = /(?:('(?:[^']|'')+'|[\p{L}\p{N}_.]+)!)?(\$?[a-z]{1,3}\$?[1-9]\d*)/u.source;
const REFERENCES = new RegExp(
  /"(?:[^"]|"")*"|\[[^\]]*\]|/u.source
    + SHEET_CELL + '(?:\\s*:\\s*' + SHEET_CELL + ')?'
    + /(?![\p{L}\p{N}_.$![]|\s*\()/u.source,
  'giu'
);

// Avoid lookbehind in the desktop Safari 15 target. Skip the tail of a
// longer identifier and the address after an unsupported workbook prefix.
function startsReference(formula: string, offset: number) {
  return !/[\p{L}\p{N}_.$!\]]$/u.test(formula.slice(Math.max(0, offset - 2), offset));
}

function decode(ref: string) {
  const [, colLock, letters, rowLock, number] = /^(\$?)([a-z]+)(\$?)(\d+)$/i.exec(ref)!;
  return { colLock, rowLock, row: Number(number) - 1, col: letterToColIndex(letters) };
}

function sheetName(name: string) {
  return name.replace(/^'|'$/g, '').replace(/''/g, "'").toLowerCase();
}

// A direct address lands on the anchor. When moving away from that anchor,
// skip the rest of its merge so the next arrow key can leave the cell.
export function mergedTarget(sheet: SheetModel, target: CellCoord, from?: CellCoord): CellCoord {
  const at = (point: CellCoord) => sheet.merges.find((range) => isCellInRange(point.row, point.col, range));
  let merge = at(target);
  if (merge && from && merge.r1 === from.row && merge.c1 === from.col) {
    if (target.col > from.col && merge.c2 + 1 < sheet.colCount) {
      target = { row: from.row, col: merge.c2 + 1 };
    } else if (target.row > from.row && merge.r2 + 1 < sheet.rowCount) {
      target = { row: merge.r2 + 1, col: from.col };
    } else return from;
    merge = at(target);
  }
  return merge && (merge.r1 !== target.row || merge.c1 !== target.col)
    ? { row: merge.r1, col: merge.c1 } : target;
}

function sortedFormula(raw: string, delta: number): string | null {
  // Do not guess at unsupported external, structured or whole-row references.
  const expression = raw.replace(/"(?:[^"]|"")*"/g, '');
  if (/\[|\b\d+\s*:\s*\$?\d+\b/.test(expression)) return null;
  let valid = true;
  const shift = (ref: string) => {
    const { row, rowLock, col } = decode(ref);
    if (rowLock || col >= 16384) return ref;
    const next = row + delta;
    if (next < 0 || next >= 1048576) valid = false;
    return ref.replace(/\d+$/, String(next + 1));
  };
  const formula = raw.replace(REFERENCES, (token, prefix, from, prefix2, to, offset) => {
    if (!from || !startsReference(raw, offset)) return token;
    const first = (prefix ? prefix + '!' : '') + shift(from);
    return to ? first + ':' + (prefix2 ? prefix2 + '!' : '') + shift(to) : first;
  });
  return valid ? formula : null;
}

export function sortSheetRows(
  sheet: SheetModel, ascending: boolean, valueAt: (row: number) => string | number | boolean | null,
  options: { header?: boolean; range?: CellRange; hidden?: Uint8Array } = {}
): SheetModel | 'merged' | 'unsupported' {
  if (sheet.merges.length) return 'merged';
  const { header = true, range, hidden } = options;
  const begin = (range?.r1 ?? 0) + Number(header);
  let last = 0;
  let lastCol = 0;
  for (const key in sheet.cells) {
    const cell = sheet.cells[key];
    const { row, col } = parseCellKey(key);
    if (cell.raw || cell.source?.csvToken) last = Math.max(last, row);
    lastCol = Math.max(lastCol, col);
  }
  // Trailing empty fields are part of a CSV record even though they have no
  // cell object. A partial sort must leave those columns on the original row.
  for (const record of sheet.delimited?.rows ?? []) lastCol = Math.max(lastCol, record.width - 1);
  if (range) last = Math.min(range.r2, last);
  const slots: number[] = [];
  for (let r = begin; r <= last; r++) if (!hidden?.[r]) slots.push(r);
  if (slots.length < 2) return sheet;
  // Restrict both ends of the permutation to the same visible slots. Hidden
  // records and cells outside the selected rectangle keep their exact address.
  const order = slots.map((row) => ({ row, value: valueAt(row) }));
  order.sort(({ value: a }, { value: b }) => {
    if (a === null) return b === null ? 0 : 1;
    if (b === null) return -1;
    const cmp = typeof a === 'number' && typeof b === 'number'
      ? a - b : String(a).localeCompare(String(b), 'zh-CN');
    return ascending ? cmp : -cmp;
  });
  if (order.every((entry, i) => entry.row === slots[i])) return sheet;

  const destination = new Map(order.map(({ row }, i) => [row, slots[i]]));
  const wholeRows = !range || (range.c1 === 0 && range.c2 >= lastCol);
  const cells: SheetModel['cells'] = {};
  for (const key in sheet.cells) {
    const { row, col } = parseCellKey(key);
    const dest = range && (col < range.c1 || col > range.c2) ? row : destination.get(row) ?? row;
    const cell = sheet.cells[key];
    const raw = dest !== row && isFormulaCell(cell) ? sortedFormula(cell.raw, dest - row) : cell.raw;
    if (raw === null) return 'unsupported';
    cells[cellKey(dest, col)] = raw === cell.raw ? cell : { ...cell, raw };
  }
  if (!wholeRows) return { ...sheet, cells };
  const rowHeights: SheetModel['rowHeights'] = {};
  for (const [key, height] of Object.entries(sheet.rowHeights)) {
    rowHeights[destination.get(Number(key)) ?? Number(key)] = height;
  }
  const result = { ...sheet, cells, rowHeights };
  const layout = sheet.delimited;
  if (layout) {
    const rows = layout.rows.slice();
    const lineBreak = rows.find((r) => r.ending)?.ending || '\n';
    const ending = rows.at(-1)?.ending ?? lineBreak;
    while (rows.length <= last) rows.push({ width: 1, ending: lineBreak });
    for (const [source, dest] of destination) {
      rows[dest] = { width: layout.rows[source]?.width ?? 1, ending: rows[dest].ending || lineBreak };
    }
    rows[rows.length - 1] = { ...rows.at(-1)!, ending };
    result.delimited = { ...layout, rows };
  }
  return result;
}

/** Apply to a workbook draft immediately after moving the cells. */
export function adjustStructureReferences(
  sheets: SheetModel[], activeIndex: number, axis: 'row' | 'col', index: number, delta: 1 | -1
): void {
  const active = sheets[activeIndex];
  const target = active.name.toLowerCase();
  const rewrite = (formula: string, local: boolean) => formula.replace(
    REFERENCES,
    (token, prefix: string, from: string, prefix2: string, to: string, offset: number) => {
      if (!from || !startsReference(formula, offset) || (prefix ? sheetName(prefix) !== target : !local)) return token;
      if (prefix2 && sheetName(prefix2) !== target) return token;
      const a = decode(from);
      const b = to ? decode(to) : a;
      if ([a, b].some((ref) => ref.col >= 16384 || ref.row >= 1048576)) return token;
      if (a[axis] < index && b[axis] < index) return token;
      if (delta === -1 && a[axis] === index && b[axis] === index) return '#REF!';

      const move = (ref: typeof a, other: typeof a) => {
        let position = ref[axis];
        if (position >= index) {
          const deletedStart = delta === -1 && position === index && other[axis] > index;
          if (!deletedStart) position += delta;
        }
        const col = axis === 'col' ? position : ref.col;
        const row = axis === 'row' ? position : ref.row;
        return ref.colLock + colIndexToLetter(col) + ref.rowLock + (row + 1);
      };
      const first = (prefix ? prefix + '!' : '') + move(a, b);
      return to ? first + ':' + (prefix2 ? prefix2 + '!' : '') + move(b, a) : first;
    }
  );

  for (const sheet of sheets) {
    for (const key in sheet.cells) {
      const cell = sheet.cells[key];
      if (!isFormulaCell(cell)) continue;
      const raw = rewrite(cell.raw, sheet === active);
      if (raw !== cell.raw) sheet.cells[key] = { ...cell, raw };
    }
  }
  if (active.autoFilter) {
    const range = rewrite(active.autoFilter, true);
    active.autoFilter = range === '#REF!' ? undefined : range;
  }

  const layout = active.delimited;
  if (!layout) return;
  let rows = layout.rows.slice();
  if (axis === 'col') {
    rows = rows.map((row) => row.width > index
      ? { ...row, width: Math.max(1, row.width + delta) } : row);
  } else if (index < rows.length) {
    const lastEnding = rows.at(-1)!.ending;
    if (delta === 1) rows.splice(index, 0, { width: rows[index].width, ending: rows[0].ending });
    else rows.splice(index, 1);
    if (rows.length) rows[rows.length - 1] = { ...rows.at(-1)!, ending: lastEnding };
  }
  active.delimited = { ...layout, rows };
}
