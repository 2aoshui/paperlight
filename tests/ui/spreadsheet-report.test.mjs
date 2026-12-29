import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { preview } from 'vite';

let server, browser;
before(async () => {
  server = await preview({
    build: { outDir: process.env.PAPERLIGHT_REPORT_BUILD ?? 'dist' },
    preview: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function table(t, source, ext = 'csv') {
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  p.setDefaultTimeout(8000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  t.after(async () => {
    await p.close();
    assert.deepEqual(errors, []);
  });
  await p.route('https://**/*', (route) => route.abort());
  await p.goto(server.resolvedUrls.local[0]);
  await p.locator('#pl-launch').waitFor({ state: 'detached' });
  // The initial editor may still be taking keyboard focus as the startup
  // screen disappears. Click the app's Open command before testing grid keys.
  const [picker] = await Promise.all([
    p.waitForEvent('filechooser'),
    p.getByTitle('打开文档 (Ctrl+O)', { exact: true }).click(),
  ]);
  await picker.setFiles({
    name: 'report.' + ext, mimeType: 'text/plain', buffer: Buffer.from(source),
  });
  const cell = (r, c) => p.locator('tr[data-row="' + r + '"] .pl-sheet-cell').nth(c);
  await cell(0, 0).waitFor();
  const button = (name) => p.getByRole('button', { name, exact: true });
  const save = async () => {
    const download = p.waitForEvent('download');
    await p.keyboard.press('Control+s');
    return readFile(await (await download).path(), 'utf8');
  };
  const filter = async (column, value) => {
    await p.getByTitle('筛选 ' + column + ' 列', { exact: true }).click();
    await p.getByPlaceholder('搜索列值').fill(value);
    await button('仅选匹配项').click();
    await button('应用筛选').click();
    await p.locator('.pl-report-dialog').waitFor({ state: 'detached' });
  };
  return { p, cell, button, save, filter };
}

test('column filters skip hidden rows in navigation, find, replace and selection deletion', async (t) => {
  const source = '区域,状态,备注\r\n东,已发,old1\r\n西,已发,old2\r\n东,待发,old3\r\n东,已发,old4';
  const { p, cell, button, save, filter } = await table(t, source);
  await filter('A', '东');
  await filter('B', '已发');
  assert.match(await p.locator('.pl-report-status').innerText(), /2 \/ 4 行/);
  assert.equal(await p.locator('.pl-tab-dirty').count(), 0);
  assert.equal(await cell(2, 2).count(), 0);
  await cell(1, 2).click();
  await p.keyboard.press('ArrowDown');
  assert.equal(await p.locator('.pl-sheet-namebox').inputValue(), 'C5');
  await p.keyboard.press('Control+f');
  await p.getByPlaceholder('查找内容或公式…').fill('old');
  await button('下一个 (2)').waitFor();
  await p.keyboard.press('Control+h');
  await p.locator('.pl-sheet-findbar').getByPlaceholder('替换为…').fill('new');
  await button('全部替换').click();
  assert.equal(await save(), source.replace('old1', 'new1').replace('old4', 'new4'));
  await cell(1, 2).click();
  await cell(4, 2).click({ modifiers: ['Shift'] });
  await p.keyboard.press('Delete');
  assert.equal(await save(), source.replace('old1', '').replace('old4', ''));
  await button('清除全部筛选').click();
  assert.equal(await cell(2, 2).innerText(), 'old2');
  assert.equal(await cell(3, 2).innerText(), 'old3');
});

test('filtered virtual rows keep the frozen header and jump to the last matching record', async (t) => {
  const source = ['region,id', ...Array.from({ length: 2500 }, (_, i) =>
    (i % 5 === 1 ? 'match,' : 'other,') + i)].join('\n');
  const { p, cell, button, filter, save } = await table(t, source);
  await button('冻结首行').click();
  await filter('A', 'match');
  await cell(0, 0).click();
  await p.keyboard.press('Control+ArrowDown');
  await cell(2497, 0).waitFor();
  assert.equal(await p.locator('.pl-sheet-namebox').inputValue(), 'A2498');
  await p.keyboard.press('Control+End');
  await cell(2497, 1).waitFor();
  assert.equal(await p.locator('.pl-sheet-namebox').inputValue(), 'B2498');
  assert.equal(await cell(0, 0).innerText(), 'region');
  assert.ok(await p.locator('tr[data-row]').count() < 80);
  assert.equal(await save(), source);
});

test('filtered fill and paste target visible records and leave hidden rows unchanged', async (t) => {
  const source = 'region,item,copy\neast,a,one\nwest,b,two\neast,c,three';
  const { p, cell, filter, save } = await table(t, source);
  await filter('A', 'east');
  await cell(1, 1).click();
  await cell(3, 1).click({ modifiers: ['Shift'] });
  await p.keyboard.press('Control+c');
  await cell(1, 2).click();
  await p.keyboard.press('Control+v');
  await cell(3, 2).getByText('c', { exact: true }).waitFor();
  assert.equal(await save(), 'region,item,copy\neast,a,a\nwest,b,two\neast,c,c');
  await cell(3, 2).click();
  await p.keyboard.press('Control+d');
  assert.equal(await save(), 'region,item,copy\neast,a,a\nwest,b,two\neast,c,a');
});

test('range sort without a header leaves adjacent columns untouched and supports undo', async (t) => {
  const source = '30,00123,keep1\n10,99999,keep2\n20,01234,keep3';
  const { p, button, save } = await table(t, source);
  await button('范围排序').click();
  await p.getByLabel('排序区域').fill('A1:B3');
  await p.getByLabel('区域首行是表头').uncheck();
  await button('应用排序').click();
  assert.equal(await save(), '10,99999,keep1\n20,01234,keep2\n30,00123,keep3');
  await p.keyboard.press('Control+z');
  assert.equal(await save(), source);
});

test('TSV import preview reparses a different delimiter without losing identifiers or edits', async (t) => {
  const source = 'id;comment\r\n00001;first\r\n123456789012345678;second';
  const { p, cell, button, save } = await table(t, source, 'tsv');
  await button('导入预览').click();
  await p.getByLabel('分隔符').selectOption(';');
  assert.equal(await p.locator('.pl-report-preview th').count(), 2);
  assert.match(await p.locator('.pl-report-preview').innerText(), /123456789012345678/);
  await button('应用导入设置').click();
  assert.equal(await cell(1, 0).innerText(), '00001');
  await cell(1, 1).dblclick();
  await p.locator('.pl-sheet-inline-editor').fill('edited');
  assert.equal(await save(), source.replace('first', 'edited'));
});
