import assert from 'node:assert/strict';
import test from 'node:test';
import { canAutoSaveSheet } from '../src/components/viewers/spreadsheet/autoSave.ts';
import { parseDelimited, serializeDelimited } from '../src/components/viewers/spreadsheet/delimited.ts';
import { editStructure, withCellEdit } from '../src/components/viewers/spreadsheet/workbookEdits.ts';

function documentFor(extension, ...sheets) {
  return { format: 'spreadsheet', extension, sheets };
}

for (const [extension, delimiter] of [['csv', ','], ['tsv', '\t']]) {
  test(extension + ' autosaves values and imported equals text without evaluating formulas', () => {
    const input = ['001', '=2+3', '"=A1"', '"a\nb"', ''].join(delimiter) + '\r\n';
    const sheet = parseDelimited(input, delimiter);
    const edited = withCellEdit([sheet], 0, { row: 0, col: 0 }, '000042');
    assert.equal(canAutoSaveSheet(documentFor(extension, ...edited)), true);
    assert.equal(serializeDelimited(edited[0], delimiter, () => assert.fail('unexpected evaluation')),
      input.replace('001', '000042'));

    for (const col of [0, 1, 2]) {
      const formula = withCellEdit(edited, 0, { row: 0, col }, '=5+8');
      assert.equal(canAutoSaveSheet(documentFor(extension, ...formula)), false);
      const plain = withCellEdit(formula, 0, { row: 0, col }, 'plain');
      assert.equal(canAutoSaveSheet(documentFor(extension, ...plain)), true);
    }
    assert.equal(canAutoSaveSheet(documentFor(extension, sheet)), true);
  });
}

test('CSV accepts representable row changes and rejects lost structure, styling and metadata', () => {
  const sheet = parseDelimited('one;two;\nthree;four;\n', ',');
  const inserted = editStructure([sheet], 0, 'row', 1, 1);
  assert.equal(canAutoSaveSheet(documentFor('csv', ...inserted)), true);
  assert.equal(serializeDelimited(inserted[0], ',', () => assert.fail()), 'one;two;\n;;\nthree;four;\n');

  for (const change of [
    { frozenRows: 1 }, { autoFilter: 'A1:B2' }, { name: 'Renamed' },
    { colWidths: { 0: 120 } }, { rowHeights: { 1: 34 } },
    { merges: [{ r1: 0, c1: 0, r2: 0, c2: 1 }] },
    { cells: { '0,0': { raw: '', format: { bold: true } } } },
    { cells: { '0,0': { raw: '10', format: { numFmt: 'percent' } } } },
    { cells: { '0,0': { raw: 'link', source: { raw: 'link', xlsx: { l: { Target: '#A1' } } } } } },
    { delimited: undefined },
  ]) {
    assert.equal(canAutoSaveSheet(documentFor('csv', { ...sheet, ...change })), false, JSON.stringify(change));
  }
  assert.equal(canAutoSaveSheet(documentFor('csv', sheet, sheet)), false);
  assert.equal(canAutoSaveSheet(documentFor('tsv', sheet)), false);
  assert.equal(canAutoSaveSheet(documentFor('csv', parseDelimited('sep=:\n1:2', ','))), true);
  assert.equal(canAutoSaveSheet(documentFor('tsv', parseDelimited('a,b', '\t', { separator: ',' }))), false);
});

test('only owned XLSX workbooks can autosave in place, with no cell scan', () => {
  const large = { get cells() { return assert.fail('unexpected workbook scan'); } };
  const doc = documentFor('xlsx', large, large);
  assert.equal(canAutoSaveSheet(doc), false);
  assert.equal(canAutoSaveSheet({ ...doc, ownWorkbook: true }), true);
  for (const extension of ['xls', 'xlsm', 'ods', 'xml']) {
    assert.equal(canAutoSaveSheet({ ...doc, extension, ownWorkbook: true }), false);
  }
  for (const change of [{ sheets: [] }, { sheets: undefined }, { format: 'code' }, { pendingRead: true }]) {
    assert.equal(canAutoSaveSheet({ ...doc, ownWorkbook: true, ...change }), false);
  }
});

test('sparse sheets stop at the first unsafe cell', () => {
  const sheet = parseDelimited('key,value', ',');
  sheet.rowCount = 1_000_000;
  sheet.cells['0,0'] = { raw: '=1' };
  Object.defineProperty(sheet.cells, '999999,3', {
    enumerable: true,
    get() { return assert.fail('unexpected scan after a formula'); },
  });
  assert.equal(canAutoSaveSheet(documentFor('csv', sheet)), false);
});
