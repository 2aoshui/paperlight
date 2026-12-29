import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { createWorkbookEvaluator } from '../src/components/viewers/spreadsheet/formulaEngine.ts';
import { mergedTarget, sortSheetRows } from '../src/components/viewers/spreadsheet/structure.ts';
import {
  parseWorkbookFromInput, serializeSheetToDelimited, serializeWorkbookToXlsx,
} from '../src/components/viewers/spreadsheet/xlsxCodec.ts';

function sort(sheet, ascending = true) {
  const evaluator = createWorkbookEvaluator([sheet]);
  return sortSheetRows(sheet, ascending, (r) => evaluator.getValue(0, r, 0));
}

async function table(text = 'price,total\n20,\n10,') {
  return (await parseWorkbookFromInput('csv', undefined, text)).sheets[0];
}

test('sorting updates relative rows in XLSX, protecting locks, sheet names, strings and undo', async () => {
  const sheet = await table();
  sheet.cells['1,1'] = { raw: '=A2*2' };
  sheet.cells['2,1'] = { raw: '=A3*2' };
  sheet.cells['2,2'] = { raw: '=SUM($A3:B$5)+$A$1+Sheet1!A3+\'A3\'!B3+LEN("A3 ""A3""")' };
  sheet.rowHeights[2] = 58;
  const sorted = sort(sheet);
  assert.equal(sorted.cells['1,2'].raw, '=SUM($A2:B$5)+$A$1+Sheet1!A2+\'A3\'!B2+LEN("A3 ""A3""")');
  assert.equal(sorted.rowHeights[1], 58);
  assert.equal(sheet.cells['2,1'].raw, '=A3*2');
  assert.equal(sheet.rowHeights[2], 58);
  const out = await serializeWorkbookToXlsx({ sheets: [sorted] });
  const saved = XLSX.read(out, { type: 'array' }).Sheets.Sheet1;
  assert.equal(saved.A2.v, 10);
  assert.equal(saved.B2.f, 'A2*2');
  assert.equal(saved.B2.v, 20);
  assert.equal(saved.B3.f, 'A3*2');
  assert.equal(saved.B3.v, 40);
});

test('CSV sorting keeps variable-width records, quoted fields and final newline status', async () => {
  const original = '\uFEFFkey,code\r\n20,0012,,,""\r\n10,"=A3"\r\n10,"a\r\nb",';
  const sheet = await table(original);
  const sorted = sort(sheet);
  const csv = (s) => serializeSheetToDelimited({ sheets: [s] }, 0);
  assert.equal(csv(sorted), '\uFEFFkey,code\r\n10,"=A3"\r\n10,"a\r\nb",\r\n20,0012,,,""');
  assert.equal(csv(sheet), original);
  assert.equal(csv(sort(sorted, false)), original);
});

test('unsafe references and merges refuse sorting without changing the source', async () => {
  const sheet = await table();
  for (const raw of ['=A1', '=SUM(2:3)', '=[External]Sheet1!A3']) {
    sheet.cells['2,1'] = { raw };
    assert.equal(sort(sheet), 'unsupported');
    assert.equal(sheet.cells['2,1'].raw, raw);
  }
  sheet.merges = [{ r1: 0, r2: 0, c1: 0, c2: 1 }];
  assert.equal(sort(sheet), 'merged');
  assert.equal(sheet.cells['1,0'].raw, '20');
});

test('keyboard navigation skips merged cells and direct addresses resolve to the visible anchor', async () => {
  const sheet = await table();
  sheet.merges = [{ r1: 3, r2: 4, c1: 0, c2: 1 }, { r1: 2, r2: 3, c1: 2, c2: 3 }];
  const anchor = { row: 3, col: 0 };
  assert.deepEqual(mergedTarget(sheet, { row: 4, col: 1 }), anchor);
  assert.deepEqual(mergedTarget(sheet, { row: 4, col: 0 }, anchor), { row: 5, col: 0 });
  assert.deepEqual(mergedTarget(sheet, { row: 3, col: 1 }, anchor), { row: 2, col: 2 });
  assert.deepEqual(mergedTarget(sheet, { row: 3, col: 1 }, { row: 3, col: 2 }), anchor);
  sheet.merges.pop();
  assert.deepEqual(mergedTarget(sheet, { row: 3, col: 1 }, anchor), { row: 3, col: 2 });
});
