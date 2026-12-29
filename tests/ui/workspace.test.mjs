import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { preview } from 'vite';
import * as XLSX from 'xlsx';

let server, browser;
before(async () => {
  server = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function workspace(t, files = {}, options = {}, init) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, ...options });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.route('https://**/*', (route) => route.abort());
  await page.addInitScript((files) => {
    const docs = Object.entries(files).map(([name, textContent]) =>
      ({ kind: 'memory', name, id: name, textContent }));
    if (docs.length && !sessionStorage.seeded) {
      localStorage.pl_session_v1 = JSON.stringify({ docs, activeDocId: docs[0].id });
      sessionStorage.seeded = 'yes';
    }
  }, files);
  if (init) await page.addInitScript(init);
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('#pl-launch').waitFor({ state: 'detached' });
  return page;
}

async function save(page) {
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  return readFile(await (await download).path());
}
async function open(page, name, buffer) {
  // On cold boots the first editor can take focus while the shortcut is being
  // sent. Use the visible command for setup and exercise Ctrl+O separately.
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTitle('打开文档 (Ctrl+O)', { exact: true }).click(),
  ]);
  await picker.setFiles({ name, buffer, mimeType: 'application/octet-stream' });
}
async function insert(page, text, selector = '.ProseMirror') {
  await page.locator(selector).focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.insertText(text);
}
async function waitForBackup(page, name, dirty = true) {
  // Poll the committed IDB record, not the promise returned by get().
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const saved = await page.evaluate(async (name) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('paperlight-workspace');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const request = db.transaction('drafts').objectStore('drafts').getAll();
          request.onsuccess = () => resolve(request.result.some((d) => d.name === name && d.isDirty));
          request.onerror = () => reject(request.error);
        });
      } finally { db.close(); }
    }, name);
    if (saved === dirty) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  assert.fail('Draft state not committed for ' + name);
}

test('welcome formulas and diagram survive an unrelated edit and HTML export', async (t) => {
  const page = await workspace(t);
  await page.locator('.katex').first().waitFor();
  await insert(page, '前言');
  const text = (await save(page)).toString();
  assert.match(text, /\$E = mc\^2\$/);
  assert.ok(text.includes('\\int_{-\\infty}'));
  assert.ok(text.includes('```mermaid'));
  await page.locator('button[title="更多"]').click();
  const download = page.waitForEvent('download');
  await page.getByText('导出为独立 HTML').first().click();
  const html = await readFile(await (await download).path(), 'utf8');
  assert.match(html, /<math/);
  assert.match(html, /data:image\/svg\+xml/);
  await page.locator('.pl-file-item').filter({ hasText: '可视化编辑、KaTeX' }).click();
  assert.equal(await page.locator('.pl-tab').count(), 2);
  assert.ok(!(await page.locator('.ProseMirror').innerText()).includes('前言'));
});

for (const source of [false, true]) {
  test('Ctrl+Z never crosses Markdown tabs in ' + (source ? 'source' : 'visual') + ' mode', async (t) => {
    const p = await workspace(t, { 'A.md': 'first', 'B.md': 'second' });
    await p.locator('.ProseMirror').waitFor();
    if (source) await p.keyboard.press('Control+/');
    const selector = source ? '.cm-content' : '.ProseMirror';
    await insert(p, 'new-', selector);
    await p.locator('.pl-tab').nth(1).click();
    await p.locator(selector).focus();
    await p.keyboard.press('Control+z');
    assert.equal((await save(p)).toString().trim(), 'second');
    await p.locator('.pl-tab').first().click();
    await p.locator(selector).waitFor();
    assert.equal((await save(p)).toString().trim(), 'new-first');
  });
}

test('source mode updates visual editor and dirty close supports cancel, discard and save', async (t) => {
  const p = await workspace(t, { 'A.md': 'original' });
  await p.locator('.ProseMirror').waitFor();
  await p.keyboard.press('Control+/');
  await insert(p, 'SOURCE-', '.cm-content');
  await p.keyboard.press('Control+/');
  assert.equal(await p.locator('.ProseMirror').innerText(), 'SOURCE-original');
  await insert(p, 'VISUAL-');
  await p.keyboard.press('Control+w');
  const dialog = p.getByRole('dialog');
  await dialog.getByText('取消').click();
  assert.equal(await p.locator('.ProseMirror').innerText(), 'VISUAL-SOURCE-original');
  await p.keyboard.press('Control+w');
  const download = p.waitForEvent('download');
  await dialog.getByText('保存', { exact: true }).click();
  assert.equal((await readFile(await (await download).path(), 'utf8')).trim(), 'VISUAL-SOURCE-original');
  await p.locator('.pl-tab').waitFor({ state: 'detached' });
  await open(p, 'new.md', Buffer.from('text'));
  await insert(p, 'draft');
  await p.keyboard.press('Control+w');
  await dialog.getByText('放弃更改').click();
  await p.locator('.pl-tab').waitFor({ state: 'detached' });
});

test('Markdown saves a Chinese composition immediately after the final selection', async (t) => {
  const p = await workspace(t, { 'composition.md': '正文' });
  const session = await p.context().newCDPSession(p);
  await p.locator('.ProseMirror').focus();
  await p.keyboard.press('Control+Home');
  for (const [text, word] of [['zhongwen', '中文'], ['shuru', '输入']]) {
    await session.send('Input.imeSetComposition', {
      text, selectionStart: text.length, selectionEnd: text.length,
    });
    await session.send('Input.insertText', { text: word });
  }
  assert.equal((await save(p)).toString().trim(), '中文输入正文');
});

test('CSV active cell survives immediate save, tab switch and reload without altering other data', async (t) => {
  const p = await workspace(t, { 'a.csv': 'Code,ID,Note\n00123,123456789012345678,foo', 'B.md': 'hello' });
  const cells = p.locator('.pl-sheet-grid tbody tr[data-row="1"] .pl-sheet-cell');
  const edit = async (text) => {
    await cells.nth(2).dblclick();
    await p.locator('.pl-sheet-inline-editor').fill(text);
  };
  await edit('bar');
  assert.equal((await save(p)).toString(), 'Code,ID,Note\n00123,123456789012345678,bar');
  await p.keyboard.press('Enter');
  assert.equal(await p.locator('.pl-tab-dirty').count(), 0);
  await edit('final');
  await p.keyboard.press('Enter');
  await p.locator('.pl-tab').nth(1).click();
  await p.locator('.pl-tab').first().click();
  assert.equal((await cells.nth(2).innerText()).trim(), 'final');
  assert.ok(await p.locator('.pl-sheet-add-btn').isDisabled());
  await waitForBackup(p, 'a.csv');
  await p.reload();
  assert.equal((await cells.nth(2).innerText()).trim(), 'final');
  assert.equal((await save(p)).toString(), 'Code,ID,Note\n00123,123456789012345678,final');
});

test('binary workbook and a long text draft survive reload', async (t) => {
  const p = await workspace(t, { 'long.txt': 'x'.repeat(401000) });
  await insert(p, 'LONG-', '.cm-content');
  await waitForBackup(p, 'long.txt');
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['A', '00123']]), 'Sheet1');
  await open(p, 'test.xlsx', XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }));
  const cell = p.locator('.pl-sheet-cell').first();
  await cell.dblclick();
  await p.locator('.pl-sheet-inline-editor').fill('NEW');
  await p.keyboard.press('Enter');
  await waitForBackup(p, 'test.xlsx');
  await p.reload();
  assert.equal((await cell.innerText()).trim(), 'NEW');
  const result = XLSX.read(await save(p), { type: 'buffer' });
  assert.equal(result.Sheets.Sheet1.A1.v, 'NEW');
  assert.equal(result.Sheets.Sheet1.B1.v, '00123');
  await p.locator('.pl-tab').first().click();
  await p.locator('.cm-content').waitFor();
  assert.equal((await save(p)).toString(), 'LONG-' + 'x'.repeat(401000));
});

test('Enter followed by save at 0, 100 and 500 ms always writes the latest CSV value', async (t) => {
  const p = await workspace(t, { 'delay.csv': '00123,original\r\n' });
  for (const delay of [0, 100, 500]) {
    await p.locator('.pl-sheet-cell').nth(1).dblclick();
    await p.locator('.pl-sheet-inline-editor').fill('updated' + delay);
    await p.keyboard.press('Enter');
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    assert.equal((await save(p)).toString(), '00123,updated' + delay + '\r\n');
    assert.equal(await p.locator('.pl-tab-dirty').count(), 0);
  }
});

test('Ctrl+O opens a document from the focused Markdown editor', async (t) => {
  const p = await workspace(t, { 'first.md': 'editor ready' });
  const editor = p.locator('.ProseMirror');
  await editor.getByText('editor ready').waitFor();
  await editor.focus();
  const [picker] = await Promise.all([
    p.waitForEvent('filechooser'),
    p.keyboard.press('Control+o'),
  ]);
  await picker.setFiles({ name: 'next.md', buffer: Buffer.from('shortcut opened'), mimeType: 'text/markdown' });
  await editor.getByText('shortcut opened').waitFor();
});

test('recovery still works when restoring clean tabs is disabled', async (t) => {
  const p = await workspace(t, {}, {}, () => { localStorage.pl_restore_session = 'false'; });
  await open(p, 'important.md', Buffer.from('initial'));
  await p.locator('.pl-tab.is-active').getByText('important.md', { exact: true }).waitFor();
  await insert(p, 'changed-');
  await waitForBackup(p, 'important.md');
  assert.equal(await p.evaluate(() => localStorage.getItem('pl_session_v1')), null);
  await p.reload();
  assert.equal(await p.locator('.ProseMirror').innerText(), 'changed-initial');
  assert.equal(await p.locator('.pl-tab').count(), 1);
  assert.equal(await p.locator('.pl-tab-dirty').count(), 1);
});

test('table mounts a window and scrolls directly to a distant cell', async (t) => {
  const table = Array.from({ length: 2500 }, (_, i) =>
    Array.from({ length: 20 }, (_, j) => i * 20 + j + 1).join(',')).join('\n');
  const p = await workspace(t, { 'grid.csv': table });
  await p.locator('.pl-sheet-cell').first().waitFor();
  assert.ok(await p.locator('.pl-sheet-cell').count() < 2000);
  await p.keyboard.press('Control+End');
  await p.locator('tr[data-row="2499"] .is-active-cell').waitFor();
  assert.equal(await p.locator('.pl-sheet-namebox').inputValue(), 'T2500');
  assert.equal((await p.locator('.is-active-cell').innerText()).trim(), '50000');
});

test('large XLSX saves in a worker without clearing edits made during serialization', async (t) => {
  const p = await workspace(t, { 'a.md': 'start' });
  const book = XLSX.utils.book_new();
  const data = Array.from({ length: 600 }, (_, i) =>
    Array.from({ length: 20 }, (_, j) => String(20 * i + j + 1)));
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(data), 'Data');
  await open(p, 'large.xlsx', XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }));
  await p.locator('.pl-sheet-cell').first().dblclick();
  const editor = p.locator('.pl-sheet-inline-editor');
  await editor.fill('first');
  const worker = p.waitForEvent('worker');
  const download = p.waitForEvent('download');
  await p.keyboard.press('Control+s');
  await editor.fill('later');
  assert.match((await worker).url(), /xlsx\.worker/);
  const snapshot = XLSX.read(await readFile(await (await download).path()), { type: 'buffer' });
  assert.equal(snapshot.Sheets.Data.A1.v, 'first');
  assert.equal(snapshot.Sheets.Data.T600.v, '12000');
  assert.equal(await p.locator('.pl-tab-dirty').count(), 1);
  assert.equal(XLSX.read(await save(p), { type: 'buffer' }).Sheets.Data.A1.v, 'later');
});

test('PDF uses a real worker, bounds canvases and renders all pages for printing', async (t) => {
  const p = await workspace(t, { 'a.md': 'hello' }, { deviceScaleFactor: 2 });
  const sample = await browser.newPage();
  await sample.setContent(Array.from({ length: 20 }, (_, i) =>
    '<div style="break-before:page">Page ' + i + '</div>').join(''));
  const binary = await sample.pdf({ format: 'A4' });
  await sample.close();
  await open(p, 'test.pdf', binary);
  await p.waitForFunction(() => document.querySelector('.pl-pdf-page-wrap canvas')?.width > 1000);
  assert.ok(p.workers().some((w) => /pdf\.worker/.test(w.url())));
  const count = await p.locator('.pl-pdf-canvas-area canvas').count();
  assert.ok(count <= 4);
  t.diagnostic('PDF canvases at 125% DPR 2: ' + count);
  await p.locator('button[title="放大"]').click();
  await p.getByText('大纲', { exact: true }).first().click();
  const fifth = p.locator('.pl-outline-item').nth(4);
  await fifth.click();
  await p.getByText('5 / 20 页', { exact: true }).waitFor();
  await p.getByText('下一页', { exact: true }).click();
  await p.getByText('6 / 20 页', { exact: true }).waitFor();
  await fifth.click();
  await p.getByText('5 / 20 页', { exact: true }).waitFor();
  await p.locator('#pl-pdf-page-1 canvas').waitFor({ state: 'detached' });
  await p.evaluate(() => {
    window.print = () => setTimeout(() => {
      window.pageCount = document.querySelectorAll('.pl-pdf-print canvas').length;
      window.dispatchEvent(new Event('afterprint'));
    }, 50);
  });
  await p.keyboard.press('Control+p');
  await p.waitForFunction(() => window.pageCount === 20);
  assert.equal(await p.locator('.pl-pdf-print canvas').count(), 0);
});

test('replace all processes more than the decoration cap', async (t) => {
  const p = await workspace(t, { 'replace.txt': 'old\n'.repeat(5100) });
  await p.locator('.cm-content').focus();
  await p.keyboard.press('Control+h');
  await p.getByPlaceholder('查找内容…').fill('old');
  await p.getByPlaceholder('替换为…').fill('new');
  await p.getByText('全部', { exact: true }).click();
  assert.equal((await save(p)).toString(), 'new\n'.repeat(5100));
});

test('JSON and YAML toolbar actions preserve long identifiers and comments on disk', async (t) => {
  const p = await workspace(t, {
    'a.json': '{"z":123456789012345678,"a":-0}',
    'b.yaml': '# header\nz: 123456789012345678 # id\na: ok\n',
  });
  const command = (label) => p.getByRole('button', { name: label, exact: true }).click();
  await command('格式化');
  await command('键排序');
  await command('压缩一行');
  assert.equal((await save(p)).toString(), '{"a":-0,"z":123456789012345678}');
  await p.locator('.pl-tab').nth(1).click();
  await command('格式化');
  await command('键排序');
  const text = (await save(p)).toString();
  assert.ok(text.includes('# header'));
  assert.ok(text.includes('123456789012345678 # id'));
});

test('sorting a workbook shifts relative formula references and keeps the header', async (t) => {
  const p = await workspace(t, { 'start.md': 'start' });
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([['Key', 'Value'], [20, 40], [10, 20]]);
  sheet.B2.f = 'A2*2';
  sheet.B3.f = 'A3*2';
  XLSX.utils.book_append_sheet(book, sheet, 'Data');
  await open(p, 'sort.xlsx', XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }));
  await p.locator('[title="按 A 列升序排列"]').click();
  const sorted = XLSX.read(await save(p), { type: 'buffer' }).Sheets.Data;
  assert.equal(sorted.A1.v, 'Key');
  assert.equal(sorted.A2.v, 10);
  assert.equal(sorted.B2.f, 'A2*2');
  assert.equal(sorted.B3.f, 'A3*2');
});

test('right-click clear acts on the cell under the pointer, not the previous selection', async (t) => {
  const p = await workspace(t, { 'test.csv': 'A1,B1\nA2,B2' });
  await p.locator('.pl-sheet-cell').first().click();
  await p.locator('tr[data-row="1"] .pl-sheet-cell').nth(1).click({ button: 'right' });
  await p.getByRole('menuitem', { name: /清除内容/ }).click();
  assert.equal((await save(p)).toString(), 'A1,B1\nA2,');
  await p.keyboard.press('Control+z');
  assert.equal((await save(p)).toString(), 'A1,B1\nA2,B2');
});

test('close all lists both edits, supports cancel and clears discarded drafts', async (t) => {
  const p = await workspace(t, { 'one.md': 'one', 'two.md': 'two' });
  const tabs = p.locator('.pl-tab');
  const dialog = p.getByRole('dialog');
  const closeAll = async () => {
    await tabs.first().click({ button: 'right' });
    await p.getByRole('menuitem', { name: /关闭全部文档/ }).click();
    await dialog.waitFor();
    assert.deepEqual(await dialog.locator('li').allTextContents(), ['one.md', 'two.md']);
  };
  await insert(p, 'draft1');
  await tabs.nth(1).click();
  await insert(p, 'draft2');
  await waitForBackup(p, 'two.md');
  await closeAll();
  await p.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await tabs.count(), 2);
  await closeAll();
  await dialog.getByText('放弃更改').click();
  await tabs.first().waitFor({ state: 'detached' });
  await waitForBackup(p, 'two.md', false);
  await p.reload();
  await p.locator('#pl-launch').waitFor({ state: 'detached' });
  assert.equal(await p.locator('.pl-tab-dirty').count(), 0);
});

test('desktop IPC opens only the active file, recovers drafts and guards reload and exit', async (t) => {
  const p = await workspace(t, {}, {}, () => {
    const callbacks = [], listeners = {};
    if (!localStorage.pl_session_v1) {
      const docs = Array.from({ length: 10 }, (_, i) => ({
        kind: 'path', path: 'D:/old-' + i + '.pdf', id: 'old-' + i,
      }));
      localStorage.pl_session_v1 = JSON.stringify({ docs, activeDocId: docs[0].id });
    }
    const paths = ['D:/disk.md'];
    window.diskReads = [];
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback(handler) { return callbacks.push(handler) - 1; },
      async invoke(cmd, args) {
        switch (cmd) {
          case 'take_open_files': return paths.splice(0);
          case 'is_primary_window': return true;
          case 'list_other_windows':
          case 'take_transferred_docs': return [];
          case 'plugin:window|is_maximized': return false;
          case 'plugin:event|listen': listeners[args.event] = callbacks[args.handler]; return args.handler;
          case 'plugin:app|version': return '0.5.1';
          case 'plugin:fs|lstat': return { mtime: 1, size: 4, isFile: true };
          case 'plugin:fs|read_file':
            window.diskReads.push(args.path);
            return new TextEncoder().encode('disk');
          case 'plugin:window|close': {
            const event = 'tauri://close-requested';
            await listeners[event]({ event, id: 1 });
            return;
          }
          case 'plugin:window|destroy': window.destroyed = true; return;
          default: return null;
        }
      },
    };
  });
  const dialog = p.getByRole('dialog');
  const closeWindow = p.locator('button[title="关闭"]').first();
  const reload = async () => {
    await p.locator('.pl-tab.is-active').filter({ hasText: 'disk.md' }).click({ button: 'right' });
    await p.getByRole('menuitem', { name: /从磁盘重新加载/ }).click();
  };
  await insert(p, 'draft-');
  assert.equal(await p.locator('.pl-tab').count(), 11);
  assert.deepEqual(await p.evaluate(() => window.diskReads), ['D:/disk.md']);
  await waitForBackup(p, 'disk.md');
  await p.reload();
  await p.locator('#pl-launch').waitFor({ state: 'detached' });
  assert.equal(await p.locator('.ProseMirror').innerText(), 'draft-disk');
  assert.deepEqual(await p.evaluate(() => window.diskReads), []);
  await reload();
  await dialog.getByText('取消').click();
  assert.equal(await p.locator('.ProseMirror').innerText(), 'draft-disk');
  assert.deepEqual(await p.evaluate(() => window.diskReads), []);
  await reload();
  await dialog.getByText('放弃更改').click();
  await p.locator('.ProseMirror').getByText('disk', { exact: true }).waitFor();
  assert.deepEqual(await p.evaluate(() => window.diskReads), ['D:/disk.md']);
  await insert(p, 'last-');
  await closeWindow.click();
  await dialog.getByText('取消').click();
  assert.equal(await p.evaluate(() => !!window.destroyed), false);
  await closeWindow.click();
  await dialog.getByText('放弃更改').click();
  await p.waitForFunction(() => window.destroyed);
});

test('compact toolbar keeps four primary actions and keyboard-accessible commands', async (t) => {
  const p = await workspace(t, { 'note.md': 'draft' });
  const toolbar = p.locator('.pl-topbar-actions');
  assert.deepEqual(await toolbar.locator('button').evaluateAll((buttons) => buttons.map((b) => b.title)),
    ['打开文档 (Ctrl+O)', '分屏阅读与笔记', '保存文档 (Ctrl+S)', '更多']);
  const more = toolbar.getByRole('button', { name: '更多' });
  await p.locator('.ProseMirror').getByText('draft').waitFor();
  await more.click();
  const focused = p.locator('.pl-more-menu [role=menuitem]:focus');
  await focused.filter({ hasText: '查找当前文档' }).waitFor();
  await p.keyboard.press('ArrowDown');
  await focused.filter({ hasText: '另存为' }).waitFor();
  await p.keyboard.press('Escape');
  await p.locator('.pl-more-menu').waitFor({ state: 'detached' });
  assert.ok(await more.evaluate((b) => b === document.activeElement));
  await p.keyboard.press('Control+k');
  await p.locator('.pl-palette-input').fill('分屏');
  await p.locator('.pl-palette-item').filter({ hasText: '分屏阅读与笔记' }).first().waitFor();
});

test('desktop background save pauses during composition, close confirmation and unsafe Markdown edits', async (t) => {
  const p = await workspace(t, {}, {}, () => {
    const paths = ['D:/front.md', 'D:/working.md'];
    const disk = window.disk = {
      [paths[0]]: new TextEncoder().encode('---\ntitle: keep\n---\n\nHello'),
      [paths[1]]: new TextEncoder().encode('draft'),
    };
    window.writes = [];
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback() { return 1; },
      async invoke(cmd, args, options) {
        switch (cmd) {
          case 'take_open_files': return paths.splice(0);
          case 'is_primary_window': return true;
          case 'list_other_windows':
          case 'take_transferred_docs': return [];
          case 'plugin:app|version': return '0.5.1';
          case 'plugin:fs|lstat': return { mtime: 1, size: disk[args.path].length, isFile: true };
          case 'plugin:fs|read_file': return disk[args.path];
          case 'plugin:fs|exists': return args.path in disk;
          case 'plugin:fs|write_file': disk[decodeURIComponent(options.headers.path)] = args; return;
          case 'plugin:fs|rename': {
            window.writes.push(args.newPath);
            disk[args.newPath] = disk[args.oldPath];
            delete disk[args.oldPath];
            return;
          }
          default: return null;
        }
      },
    };
  });
  const visual = p.locator('main .ProseMirror');
  const status = p.locator('.pl-save-status');
  await visual.getByText('draft', { exact: true }).waitFor();
  await insert(p, 'x');
  await visual.dispatchEvent('compositionstart', { bubbles: true });
  await p.waitForTimeout(1750);
  assert.deepEqual(await p.evaluate(() => window.writes), []);
  await visual.dispatchEvent('compositionend', { bubbles: true });
  await status.filter({ hasText: '已自动保存' }).waitFor();
  assert.deepEqual(await p.evaluate(() => window.writes), ['D:/working.md']);
  await insert(p, 'discard-');
  await p.keyboard.press('Control+w');
  const discard = p.getByRole('dialog').getByText('放弃更改');
  await discard.waitFor();
  await p.waitForTimeout(1750);
  await discard.click();
  await visual.getByText('Hello').waitFor();
  await insert(p, 'extra');
  await status.filter({ hasText: '需手动保存' }).waitFor();
  await p.waitForTimeout(1750);
  assert.deepEqual(await p.evaluate(() => window.writes), ['D:/working.md']);
  assert.match(await p.evaluate(() => new TextDecoder().decode(window.disk['D:/front.md'])), /^---\ntitle: keep/);
  assert.equal(await p.evaluate(() => new TextDecoder().decode(window.disk['D:/working.md']).trim()), 'xdraft');
});

test('desktop update checks for unsaved work after download and before installation', async (t) => {
  const p = await workspace(t, { 'draft.md': 'initial' }, {}, () => {
    window.updaterCalls = [];
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback() { return 1; },
      async invoke(cmd) {
        switch (cmd) {
          case 'is_primary_window': return true;
          case 'list_other_windows':
          case 'take_transferred_docs':
          case 'take_open_files': return [];
          case 'plugin:window|is_maximized': return false;
          case 'plugin:app|version': return '0.5.1';
          case 'plugin:updater|check': return { rid: 9, currentVersion: '0.5.1', version: 'test' };
          case 'plugin:updater|download': window.updaterCalls.push('download'); return 10;
          case 'plugin:updater|install': window.updaterCalls.push('install'); return;
          case 'plugin:process|restart': window.updaterCalls.push('restart'); return;
          default: return null;
        }
      },
    };
  });
  await insert(p, 'edit-');
  await p.locator('button.pl-status-btn').filter({ hasText: /v0\.5\.1|可更新/ }).click();
  const update = p.getByText('立即更新并重启', { exact: true });
  const dialog = p.getByRole('dialog');
  await update.click();
  await dialog.getByText('取消').click();
  assert.deepEqual(await p.evaluate(() => window.updaterCalls), ['download']);
  assert.equal(await p.locator('.ProseMirror').innerText(), 'edit-initial');
  await update.click();
  await dialog.getByText('放弃更改').click();
  await p.waitForFunction(() => window.updaterCalls.includes('restart'));
  assert.deepEqual(await p.evaluate(() => window.updaterCalls), ['download', 'download', 'install', 'restart']);
});

test('PPT mounts the full deck just for print and EPUB loads the next chapter', async (t) => {
  const p = await workspace(t);
  await p.locator('.pl-file-item').filter({ hasText: '.pptx' }).first().click();
  await p.locator('.pl-ppt-stage-card').waitFor();
  const slides = await p.locator('.pl-ppt-thumb-item').count();
  assert.ok(slides > 1);
  const pages = p.locator('.pl-ppt-print-page');
  assert.equal(await pages.count(), 0);
  await p.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  assert.equal(await pages.count(), slides);
  await p.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await pages.first().waitFor({ state: 'detached' });
  await p.locator('.pl-file-item').filter({ hasText: '.epub' }).first().click();
  await p.locator('.pl-epub-meta').waitFor();
  const first = await p.locator('article.pl-prose').innerText();
  await p.getByText('下一章', { exact: true }).first().click();
  await p.locator('.pl-epub-meta').getByText(/章节 2/).waitFor();
  assert.notEqual(await p.locator('article.pl-prose').innerText(), first);
});
