import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { createWorkbookEvaluator } from '../src/components/viewers/spreadsheet/formulaEngine.ts';
import { isFormulaCell } from '../src/components/viewers/spreadsheet/types.ts';
import { editStructure, withCellEdit } from '../src/components/viewers/spreadsheet/workbookEdits.ts';
import {
  parseWorkbookFromInput,
  serializeSheetToDelimited,
  serializeWorkbookToXlsx,
} from '../src/components/viewers/spreadsheet/xlsxCodec.ts';

for (const [ext, sep] of [['csv', ','], ['tsv', '\t']]) {
  test(ext + ' preserves identifiers, date spelling, quoting, blank rows and line endings', async () => {
    const original = '\uFEFF' + ['00123', '123456789012345678', '2026-12-29', '12.30', '25%', ''].join(sep)
      + '\r\n\n"quoted"' + sep + '"a' + sep + 'b\r\n""c"""' + sep + '""\r\nold' + sep + '=2+3';
    const workbook = await parseWorkbookFromInput(ext, undefined, original);
    const display = createWorkbookEvaluator(workbook.sheets);
    assert.equal(display.getDisplayText(0, 0, 0), '00123');
    assert.equal(display.getDisplayText(0, 0, 1), '123456789012345678');
    assert.equal(display.getValue(0, 0, 3), 12.3);
    assert.equal(display.getValue(0, 0, 4), 0.25);
    assert.equal(display.getValue(0, 2, 1), 'a' + sep + 'b\r\n"c"');
    assert.equal(display.getValue(0, 3, 1), '=2+3');
    assert.equal(serializeSheetToDelimited(workbook, 0, sep), original);
    const sheets = withCellEdit(workbook.sheets, 0, { row: 3, col: 0 }, '新' + sep + '"值"');
    assert.equal(serializeSheetToDelimited({ sheets }, 0, sep),
      original.replace('old', '"新' + sep + '""值"""'));
    assert.equal(serializeSheetToDelimited(workbook, 0, sep), original);
  });
}

test('CSV preserves detected separators and explicit separator headers while editing', async () => {
  for (const prefix of ['', '\uFEFFsep=;\r\n']) {
    const input = prefix + '编号;备注\n001;"a,b,c,d"\n';
    const model = await parseWorkbookFromInput('csv', undefined, input);
    const sheets = withCellEdit(model.sheets, 0, { row: 1, col: 0 }, '2;3');
    assert.equal(serializeSheetToDelimited({ sheets }, 0), input.replace('001', '"2;3"'));
  }
});

test('delimited edits preserve trailing empty columns and calculate newly entered formulas', async () => {
  const model = await parseWorkbookFromInput('csv', undefined, '10,20,,\r\n30,40,,\r\n');
  const added = editStructure(model.sheets, 0, 'col', 1, 1);
  const edited = withCellEdit(added, 0, { row: 0, col: 1 }, '=SUM(A1,C1)');
  assert.equal(serializeSheetToDelimited({ sheets: edited }, 0), '10,30,20,,\r\n30,,40,,\r\n');
  const removed = editStructure(edited, 0, 'col', 1, -1);
  assert.equal(serializeSheetToDelimited({ sheets: removed }, 0), '10,20,,\r\n30,40,,\r\n');
  assert.equal(serializeSheetToDelimited(await parseWorkbookFromInput('csv', undefined, ''), 0), '');
});

test('XLSX retains text types, explicit numeric formats, notes, links, filter range and frozen rows', async () => {
  const book = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['00123', '123456789012345678', 'TRUE', '=A1', '000'],
    [12, 20, true, 45, { t: 'n', f: 'A2+B2', v: 32 }],
  ]);
  ws.A2.z = '000000';
  ws.B2.c = [{ a: '测试 & 记录', t: '备注内容' }];
  ws.C2.l = { Target: 'https://example.org/', Tooltip: '查看' };
  ws['!autofilter'] = { ref: 'A1:E2' };
  XLSX.utils.book_append_sheet(book, ws, '预算');
  const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
  const model = await parseWorkbookFromInput('xlsx', new Uint8Array(bytes));
  const sheets = withCellEdit(model.sheets, 0, { row: 1, col: 1 }, '25');
  sheets[0].frozenRows = 1;
  sheets[0].cells['0,0'] = { ...sheets[0].cells['0,0'], format: { bold: true } };
  const ev = createWorkbookEvaluator(sheets);
  assert.equal(ev.getValue(0, 0, 0), '00123');
  assert.equal(ev.getValue(0, 0, 2), 'TRUE');
  assert.equal(ev.getValue(0, 0, 3), '=A1');
  assert.equal(isFormulaCell(sheets[0].cells['0,3']), false);
  const output = await serializeWorkbookToXlsx({ sheets });
  const result = XLSX.read(output, { type: 'array', cellNF: true }).Sheets['预算'];
  for (const addr of ['A1', 'B1', 'C1', 'D1', 'E1']) {
    assert.equal(result[addr].t, 's');
    assert.equal(result[addr].v, ws[addr].v);
    assert.equal(result[addr].f, undefined);
  }
  assert.equal(result.A2.z, '000000');
  assert.equal(result.B2.c[0].t, '备注内容');
  const zip = await JSZip.loadAsync(output);
  assert.match(await zip.file('xl/comments1.xml').async('string'), /<author>测试 &amp; 记录<\/author>/);
  assert.equal(result.C2.l.Target, 'https://example.org/');
  assert.equal(result.C2.l.Tooltip, '查看');
  assert.equal(result.C2.t, 'b');
  assert.equal(result.E2.f, 'A2+B2');
  assert.equal(result.E2.v, 37);
  assert.equal(result['!autofilter'].ref, 'A1:E2');
  const reopened = await parseWorkbookFromInput('xlsx', output);
  assert.equal(reopened.sheets[0].frozenRows, 1);
});

function calculate(formula) {
  const cells = {
    '0,0': { raw: '10' }, '0,1': { raw: '3' },
    '1,0': { raw: '20' }, '1,1': { raw: '6' },
    '2,0': { raw: '20' }, '2,1': { raw: '8' },
    '0,2': { raw: formula },
  };
  return createWorkbookEvaluator([{ cells, name: '数据' }]).getValue(0, 0, 2);
}

test('IF and IFERROR only evaluate the chosen expression, including nested branches', () => {
  assert.equal(calculate('=IF(FALSE,1/0,42)'), 42);
  assert.equal(calculate('=IF(TRUE,42,1/0)'), 42);
  assert.equal(calculate('=IF(TRUE,1/0,42)'), '#DIV/0!');
  assert.equal(calculate('=IF(FALSE,#REF!,IF(A1=10,SUM(1,2),C1))+4'), 7);
  assert.equal(calculate('=IFERROR(3,1/0)'), 3);
  assert.equal(calculate('=IFERROR(SUM(1/0,2),IF(FALSE,C1,42))'), 42);
  assert.equal(calculate('=ISERROR(VLOOKUP(9,A1:B2,2,TRUE))'), true);
});

test('approximate VLOOKUP picks the last qualifying key and exact lookup the first match', () => {
  assert.equal(calculate('=VLOOKUP(15,A1:B2,2,TRUE)'), 3);
  assert.equal(calculate('=VLOOKUP(19,A1:B2,2)'), 3);
  assert.equal(calculate('=VLOOKUP(9,A1:B2,2,TRUE)'), '#N/A');
  assert.equal(calculate('=VLOOKUP(20,A1:B3,2,TRUE)'), 8);
  assert.equal(calculate('=VLOOKUP(30,A1:B3,2)'), 8);
  assert.equal(calculate('=VLOOKUP(20,A1:B3,2,FALSE)'), 6);
  assert.equal(calculate('=VLOOKUP(15,A1:B2,2,FALSE)'), '#N/A');
});

test('structural edits adjust absolute, local and cross-sheet references without changing history', async () => {
  const { sheets } = await parseWorkbookFromInput('csv', undefined, '10\n20\n');
  const first = sheets[0];
  first.name = "表 A's";
  first.autoFilter = 'A1:C2';
  first.cells['2,0'] = { raw: '=SUM(A1:$A$2)' };
  first.cells['2,1'] = { raw: '=A2+Data!B2+LEN("A2")' };
  const second = {
    ...first, name: 'Data', cells: {
      '0,0': { raw: "=SUM('表 A''s'!A1:B2)+B2" },
      '1,1': { raw: '7' },
    },
  };
  const inserted = editStructure([first, second], 0, 'row', 1, 1);
  assert.equal(first.cells['2,0'].raw, '=SUM(A1:$A$2)');
  assert.equal(second.cells['0,0'].raw, "=SUM('表 A''s'!A1:B2)+B2");
  assert.equal(inserted[0].cells['3,0'].raw, '=SUM(A1:$A$3)');
  assert.equal(inserted[0].cells['3,1'].raw, '=A3+Data!B2+LEN("A2")');
  assert.equal(inserted[1].cells['0,0'].raw, "=SUM('表 A''s'!A1:B3)+B2");
  assert.equal(inserted[0].autoFilter, 'A1:C3');
  assert.equal(createWorkbookEvaluator(inserted).getValue(0, 3, 0), 30);
  const moved = editStructure(inserted, 0, 'col', 0, 1);
  assert.equal(moved[0].cells['3,1'].raw, '=SUM(B1:$B$3)');
  assert.equal(moved[1].cells['0,0'].raw, "=SUM('表 A''s'!B1:C3)+B2");
  const removed = editStructure(moved, 0, 'row', 2, -1);
  assert.equal(removed[0].cells['2,1'].raw, '=SUM(B1:$B$2)');
  assert.equal(removed[0].cells['2,2'].raw, '=#REF!+Data!B2+LEN("A2")');
  assert.equal(createWorkbookEvaluator(removed).getValue(0, 2, 2), '#REF!');
  const trimmed = editStructure(removed, 0, 'col', 1, -1);
  assert.equal(trimmed[1].cells['0,0'].raw, "=SUM('表 A''s'!B1:B2)+B2");
  assert.equal(trimmed[0].autoFilter, 'B1:C2');
});
