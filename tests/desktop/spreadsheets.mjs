import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import * as XLSX from 'xlsx';

export async function testSpreadsheets({ page, dir, openFile, check }) {
  const run = Date.now();
  const grid = page.locator('.pl-sheet-grid');
  const cell = (row, col) => grid.locator('tr[data-row="' + row + '"] .pl-sheet-cell').nth(col);
  const text = (row, col) => cell(row, col).locator('.pl-sheet-cell-text').textContent();
  const editor = page.locator('.pl-sheet-inline-editor');
  const address = page.locator('.pl-sheet-namebox');
  const open = async (suffix, data) => {
    const name = 'sheet-' + run + '-' + suffix;
    const path = resolve(dir, name);
    await writeFile(path, data, { flag: 'wx' });
    await openFile(path);
    const tab = page.locator('.pl-tab').filter({ hasText: name });
    await tab.locator('.pl-tab-name').waitFor();
    assert.equal(await tab.getAttribute('aria-selected'), 'true', name);
    await cell(0, 0).waitFor();
    return { path, tab };
  };
  const close = async ({ tab }, discard = false) => {
    await tab.locator('.pl-tab-close').click();
    if (discard) {
      const dialog = page.locator('.pl-unsaved-dialog[open]');
      await dialog.getByRole('button', { name: '放弃更改', exact: true }).click();
    }
    await tab.waitFor({ state: 'detached' });
  };
  const saveText = async ({ tab, path }, expected) => {
    await page.keyboard.press('Control+s');
    await tab.locator('.pl-tab-dirty').waitFor({ state: 'detached' });
    assert.deepEqual(await readFile(path), Buffer.from(expected, 'utf8'), path);
  };

  const csv = '\uFEFF编号,订单,备注,数量\r\n00123,123456789012345678,原文,12.30\r\n';
  const orders = await open('orders.csv', csv);
  assert.ok(await page.locator('.pl-sheet-add-btn').isDisabled());
  await cell(0, 0).click();
  await cell(1, 1).click({ button: 'right' });
  assert.equal(await address.inputValue(), 'B2');
  await page.getByRole('menuitem', { name: /清除内容/ }).click();
  assert.equal(await text(0, 0), '编号');
  assert.equal(await text(1, 1), '');
  await page.keyboard.press('Control+z');
  assert.equal(await text(1, 1), '123456789012345678');
  await check('右键清除仅影响目标单元格，撤销还原长编号');

  // Deliberately save before Enter, blur or any wait for background work.
  await cell(1, 2).dblclick();
  await editor.fill('更新,完成');
  await saveText(orders, csv.replace('原文', '"更新,完成"'));
  await page.keyboard.press('Enter');
  await editor.waitFor({ state: 'detached' });
  assert.equal(await orders.tab.locator('.pl-tab-dirty').count(), 0);
  await close(orders);
  await check('CSV 编辑中立即保存，磁盘保留 BOM、CRLF、编号与数值原文');

  const tsv = '编号\t备注\t日期\t附加\n00007\t旧值\t2026-12-29\t';
  const notes = await open('notes.tsv', tsv);
  assert.ok(await page.locator('.pl-sheet-add-btn').isDisabled());
  await cell(1, 1).dblclick();
  await editor.fill('第一列\t第二列');
  await page.keyboard.press('Enter');
  await saveText(notes, tsv.replace('旧值', '"第一列\t第二列"'));
  await close(notes);
  await check('TSV 回车后立即保存，磁盘保留制表符、日期与行尾空字段');

  const sample = await open('auto.csv', csv);
  await cell(1, 2).dblclick();
  await editor.fill('未确认');
  await page.waitForTimeout(1800);
  assert.equal(await readFile(sample.path, 'utf8'), csv);
  await editor.fill('已确认');
  await page.keyboard.press('Enter');
  await sample.tab.locator('.pl-tab-dirty').waitFor({ state: 'detached' });
  assert.equal(await readFile(sample.path, 'utf8'), csv.replace('原文', '已确认'));
  await close(sample);
  await check('CSV 输入中不写盘，回车后自动保存且保留 BOM 和 CRLF');

  const rows = Array.from({ length: 2500 }, (_, r) =>
    Array.from({ length: 20 }, (_, c) => r * 20 + c + 1).join(','));
  const large = await open('grid.csv', rows.join('\r\n'));
  const mounted = grid.locator('tbody tr[data-row]');
  assert.ok(await mounted.count() < 250, 'Expected a window of rows on open');
  await cell(0, 0).click();
  await page.keyboard.press('Control+End');
  const end = grid.locator('tr[data-row="2499"] .is-active-cell');
  await end.waitFor();
  assert.equal(await address.inputValue(), 'T2500');
  assert.equal(await end.textContent(), '50000');
  assert.ok(await mounted.count() < 250, 'Expected a window of rows after Ctrl+End');
  assert.equal(await cell(0, 0).count(), 0);
  await close(large);
  await check('五万格 CSV 按窗口渲染，Ctrl+End 定位到 T2500');

  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ['单价', '金额', '编码'],
    [20, { t: 'n', f: 'A2*2', v: 40 }, '00123'],
    [10, { t: 'n', f: 'A3*2', v: 20 }, '00456'],
  ]);
  XLSX.utils.book_append_sheet(book, sheet, '明细');
  const original = XLSX.write(book, { bookType: 'xlsx', type: 'buffer' });
  const workbook = await open('details.xlsx', original);
  assert.equal(await text(1, 2), '00123');
  assert.equal(await text(1, 1), '40');
  await cell(0, 0).click();
  await page.getByTitle('按 A 列升序排列', { exact: true }).click();
  assert.equal(await text(1, 0), '10');
  assert.equal(await text(1, 1), '20');
  assert.equal(await text(1, 2), '00456');
  await cell(1, 0).dblclick();
  await editor.fill('999');
  await page.keyboard.press('Escape');
  await editor.waitFor({ state: 'detached' });
  assert.equal(await text(1, 0), '10');
  await close(workbook, true);
  assert.deepEqual(await readFile(workbook.path), original);
  await check('XLSX 排序跟随相对引用，Esc 取消编辑，放弃更改后原文件字节不变');
}
