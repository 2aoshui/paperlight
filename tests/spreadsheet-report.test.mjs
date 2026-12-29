import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkbookEvaluator } from '../src/components/viewers/spreadsheet/formulaEngine.ts';
import { parseDelimited } from '../src/components/viewers/spreadsheet/delimited.ts';
import {
  DEFAULT_VIEW, columnChoices, dataEdge, parseSortRange, projectRows, setColumnFilter, usedSize, visibleRow,
} from '../src/components/viewers/spreadsheet/report.ts';
import { getRowOffsets, getRowWindow } from '../src/components/viewers/spreadsheet/rowWindow.ts';
import { sortSheetRows } from '../src/components/viewers/spreadsheet/structure.ts';
import { serializeSheetToDelimited } from '../src/components/viewers/spreadsheet/xlsxCodec.ts';

const sample = '区域,状态,金额,编号\r\n东,已发,30,001\r\n西,已发,20,002\r\n东,待发,40,003\r\n东,已发,10,004';

function filtered() {
  const sheet = parseDelimited(sample, ',');
  const evaluate = createWorkbookEvaluator([sheet]);
  const display = (r, c) => evaluate.getDisplayText(0, r, c);
  const region = setColumnFilter(DEFAULT_VIEW, 0, new Set(['东']));
  const view = setColumnFilter(region, 1, new Set(['已发']));
  return { sheet, evaluate, view, display, ...projectRows(view, usedSize(sheet).rows, display) };
}

test('filters intersect columns, keep source coordinates and scope choices to the other filters', () => {
  const { sheet, view, display, hidden, total, count } = filtered();
  assert.deepEqual([...hidden], [0, 0, 1, 1, 0]);
  assert.equal(total, 4);
  assert.equal(count, 2);
  assert.equal(visibleRow(hidden, 2, 1, sheet.rowCount), 4);
  assert.equal(visibleRow(hidden, 3, -1, sheet.rowCount), 1);
  assert.deepEqual([...columnChoices(view, 1, 5, display)], [['已发', 2], ['待发', 1]]);
  const all = setColumnFilter(setColumnFilter(view, 1), 0);
  assert.equal(projectRows(all, 5, display), undefined);
  assert.equal(serializeSheetToDelimited({ sheets: [sheet] }, 0), sample);
});

test('visible range sort leaves other columns and hidden records byte-for-byte intact', () => {
  const { sheet, hidden, evaluate } = filtered();
  assert.equal(parseSortRange('A1:Z999', sheet), null);
  const range = parseSortRange('D5:C1', sheet);
  assert.deepEqual(range, { r1: 0, r2: 4, c1: 2, c2: 3 });
  const sorted = sortSheetRows(sheet, true, (row) => evaluate.getValue(0, row, 2), { hidden, range });
  assert.equal(serializeSheetToDelimited({ sheets: [sorted] }, 0), sample
    .replace('30,001', 'temp').replace('10,004', '30,001').replace('temp', '10,004'));
  assert.equal(sorted.cells['2,2'], sheet.cells['2,2']);
  assert.equal(sorted.cells['3,2'], sheet.cells['3,2']);
  assert.equal(serializeSheetToDelimited({ sheets: [sheet] }, 0), sample);
});

test('reinterpreting a separator keeps quoted identifiers and supports a headerless sort', () => {
  const source = '\uFEFFsep=;\r\n30|"00001"|left\r\n10|123456789012345678|right\r\n';
  const preview = parseDelimited(source, ',', { separator: '|', limit: 1 });
  assert.equal(preview.delimited.rows.length, 1);
  assert.equal(preview.cells['0,1'].raw, '00001');
  const sheet = parseDelimited(source, ',', { separator: '|' });
  const sorted = sortSheetRows(sheet, true, (row) => Number(sheet.cells[row + ',0'].raw),
    { range: parseSortRange('A1:B2', sheet), header: false });
  assert.equal(serializeSheetToDelimited({ sheets: [sorted] }, 0),
    '\uFEFFsep=|\r\n10|123456789012345678|left\r\n30|"00001"|right\r\n');
});

test('partial sorts leave trailing empty CSV fields in their original rows', () => {
  const sheet = parseDelimited('id,amount\r\n1,30,,\r\n2,10,\r\n', ',');
  const sorted = sortSheetRows(sheet, true, (row) => Number(sheet.cells[row + ',1'].raw),
    { range: parseSortRange('A1:B3', sheet) });
  assert.equal(serializeSheetToDelimited({ sheets: [sorted] }, 0), 'id,amount\r\n2,10,,\r\n1,30,\r\n');
});

test('filtered virtual rows retain a sticky header without allocating space for hidden records', () => {
  const hidden = new Uint8Array(3000).fill(1);
  for (let r = 0; r < 3000; r += 3) hidden[r] = 0;
  const offsets = getRowOffsets(3000, { 42: 52 }, new Map(), hidden);
  assert.equal(offsets.at(-1), 1000 * 28 + 24);
  const rows = getRowWindow(offsets, 27000, 480, 1);
  assert.equal(rows[0].index, 0);
  assert.ok(rows.length < 40);
  assert.ok(rows.every((r) => r.spacer || !hidden[r.index]));
  assert.equal(getRowWindow(offsets, 0, Infinity, 1).length, 1000);
});

test('Ctrl+Arrow skips gaps and matching cells hidden by a filter', () => {
  const hidden = Uint8Array.from([0, 1, 0, 0, 1, 0, 1, 0]);
  const filled = (i) => [0, 2, 4, 5, 6].includes(i);
  assert.equal(dataEdge(0, 1, 8, filled, hidden), 2);
  assert.equal(dataEdge(2, 1, 8, filled, hidden), 5);
  assert.equal(dataEdge(5, -1, 8, filled, hidden), 2);
  assert.equal(dataEdge(2, -1, 8, filled, hidden), 0);
});
