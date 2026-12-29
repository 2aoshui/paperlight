import assert from 'node:assert/strict';
import test from 'node:test';
import { draftWorkbook, editStructure, withCellEdit } from '../src/components/viewers/spreadsheet/workbookEdits.ts';
import { getRowOffsets, getRowWindow, visibleMerges } from '../src/components/viewers/spreadsheet/rowWindow.ts';

const sheet = () => ({
  id: 's', name: '合计', frozenRows: 1, rowCount: 2500, colCount: 20,
  rowHeights: { 7: 44 }, colWidths: { 3: 135 },
  merges: [{ r1: 6, c1: 2, r2: 8, c2: 4 }],
  cells: {
    '0,0': { raw: '0012', source: { raw: '0012', xlsx: { t: 's', v: '0012' } }, format: { bold: true } },
    '0,1': { raw: '=A1' },
  },
});

test('in-progress cell edits preserve old snapshots, metadata, and untouched cells for undo', () => {
  const original = [sheet(), { ...sheet(), id: 'b', name: '另一张表' }];
  const point = { row: 0, col: 0 };
  assert.equal(withCellEdit(original, 0, point, '0012'), original);
  const draft = withCellEdit(original, 0, point, 'new\ntext');
  const before = original[0].cells['0,0'];
  assert.equal(before.raw, '0012');
  assert.equal(before.format.wrapText, undefined);
  assert.deepEqual(draft[0].cells['0,0'].format, { bold: true, wrapText: true });
  assert.equal(draft[0].cells['0,0'].source, before.source);
  assert.equal(draft[0].cells['0,1'], original[0].cells['0,1']);
  assert.equal(draft[1], original[1]);
  const cleared = withCellEdit(draft, 0, point, '');
  assert.equal(cleared[0].cells['0,0'].raw, '');
  assert.equal(draft[0].cells['0,0'].raw, 'new\ntext');
  const across = draftWorkbook(draft, 0, true);
  delete across[1].cells['0,0'];
  assert.equal(original[1].cells['0,0'].raw, '0012');
});

test('row and column geometry follow insertions and deletions without mutating history', () => {
  const before = [sheet()];
  const taller = editStructure(before, 0, 'row', 7, 1);
  const bigger = editStructure(taller, 0, 'col', 3, 1);
  assert.deepEqual(bigger[0].rowHeights, { 8: 44 });
  assert.deepEqual(bigger[0].colWidths, { 4: 135 });
  assert.deepEqual(bigger[0].merges, [{ r1: 6, r2: 9, c1: 2, c2: 5 }]);
  const narrower = editStructure(bigger, 0, 'col', 3, -1);
  const after = editStructure(narrower, 0, 'row', 7, -1);
  assert.deepEqual(after[0], sheet());
  assert.deepEqual(before[0], sheet());
});

test('a 2500-row window keeps sticky and editing rows mounted with exact variable-height spacers', () => {
  const offsets = getRowOffsets(2500, { 7: 44 }, new Map([[200, 73]]));
  assert.equal(offsets[2500], 2500 * 28 + 16 + 45);
  for (const position of [0, 42000, offsets[2500] - 640]) {
    const rows = getRowWindow(offsets, position, 640, 1, 361);
    assert.ok(rows.length < 45);
    const visible = rows.filter((r) => r.spacer === undefined).map((r) => r.index);
    assert.equal(visible[0], 0);
    assert.ok(visible.includes(361));
    assert.equal(new Set(visible).size, visible.length);
    const height = rows.reduce((sum, r) => sum + (r.spacer ?? (offsets[r.index + 1] - offsets[r.index])), 0);
    assert.equal(height, offsets[2500]);
  }
  assert.equal(getRowWindow(offsets, 0, Infinity, 1, 1000).length, 2500);
});

test('merged cells crossing an offscreen gap have clipped spans and keep their actual anchor', () => {
  const offsets = getRowOffsets(5000, {}, new Map());
  const rows = getRowWindow(offsets, 28000, 280, 1);
  const { anchors, covered } = visibleMerges(rows, [{ r1: 0, r2: 4999, c1: 1, c2: 2 }], 20);
  assert.deepEqual(anchors.get('0,1'), { row: 0, rowSpan: 1, colSpan: 2 });
  assert.equal(anchors.size, 2);
  const first = rows.find((r) => r.index > 0 && !r.spacer).index;
  assert.equal(anchors.get(first + ',1').row, 0);
  assert.ok(covered.has(first + ',2'));
  assert.ok(covered.size < 60);
});
