import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { preview } from 'vite';

let server, browser;
before(async () => {
  server = await preview({
    build: { outDir: process.env.PAPERLIGHT_UI_DIST || 'dist' },
    preview: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function workbench(t, files, desktop) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 840 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.route('https://**/*', (route) => route.abort());
  await page.addInitScript(({ files, desktop }) => {
    if (sessionStorage.seeded) return;
    const docs = Object.entries(files).map(([name, textContent]) => ({ kind: 'memory', name, id: name, textContent }));
    localStorage.pl_session_v1 = JSON.stringify({ docs, activeDocId: docs[0].id, folderPath: desktop ? 'D:/library' : null });
    sessionStorage.seeded = 'yes';
  }, { files, desktop: !!desktop });
  if (desktop) await page.addInitScript(desktop);
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' });
  const left = page.locator('main.pl-stage .ProseMirror');
  const right = page.locator('.pl-split-notes .ProseMirror');
  const tab = (name) => page.locator('.pl-tab').filter({ hasText: name });
  await left.waitFor();
  return { page, left, right, tab };
}

async function prepend(editor, text) {
  await editor.focus();
  await editor.press('Control+Home');
  await editor.page().keyboard.insertText(text);
}

async function save(page, action = () => page.keyboard.press('Control+s')) {
  const pending = page.waitForEvent('download');
  await action();
  const download = await pending;
  const text = await readFile(await download.path(), 'utf8');
  return { name: download.suggestedFilename(), text: text.trimEnd() };
}

test('cross-document search includes unsaved text and jumps to the highlighted document position', async t => {
  const body = Array.from({ length: 90 }, (_, i) => '段落 ' + i).join('\n\n');
  const { page, left, tab } = await workbench(t, {
    'draft.md': '正在编辑',
    'report.md': body + '\n\n调查项目 Starfish，复核 starfish。',
    'starfish.md': '这里仅文件名匹配',
  });
  await prepend(left, 'STARFISH ');
  await page.keyboard.press('Control+Shift+f');
  await page.getByLabel('跨文档搜索', { exact: true }).fill('starfish');
  await page.locator('.pl-library-hint').filter({ hasText: '3 份匹配' }).waitFor();
  const hit = name => page.locator('.pl-search-hit').filter({ hasText: name });
  assert.match(await hit('starfish.md').innerText(), /文件名匹配/);
  assert.match(await hit('report.md').innerText(), /2 处匹配/);
  await hit('report.md').click();
  const current = left.locator('.pl-md-match.is-current');
  await current.waitFor();
  assert.equal(await current.innerText(), 'Starfish');
  assert.equal(await left.locator('.pl-md-match').count(), 2);
  assert.ok(await current.evaluate(el => {
    const viewport = el.closest('.pl-scroll-canvas').getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    return rect.top >= viewport.top && rect.bottom <= viewport.bottom;
  }));
  await hit('draft.md').click();
  await left.locator('.pl-md-match.is-current').filter({ hasText: /^STARFISH$/ }).waitFor();
  assert.match(await left.innerText(), /STARFISH 正在编辑/);
  assert.equal(await tab('draft.md').locator('.pl-tab-dirty').count(), 1);
  assert.equal(await page.getByRole('tab').count(), 3);
});

test('an annotation becomes a right-pane excerpt whose citation returns to the selected source', async t => {
  const body = Array.from({ length: 65 }, (_, i) => '正文 ' + i).join('\n\n');
  const { page, left, right, tab } = await workbench(t, { 'source.md': body + '\n\nCheckpoint\n\n结论' });
  const source = left.getByText('Checkpoint', { exact: true });
  await source.scrollIntoViewIfNeeded();
  await source.dblclick({ position: { x: 18, y: 12 } });
  await page.locator('.pl-quick-quote').getByText('批注', { exact: true }).click();
  const note = page.locator('.pl-note-card');
  assert.equal(await note.locator('blockquote').innerText(), 'Checkpoint');
  const comment = note.getByLabel('批注内容');
  await comment.fill('回顾此段的结论');
  await comment.blur();
  await note.getByText('摘录到 Markdown').click();
  await right.getByText('回顾此段的结论').waitFor();
  assert.equal(await right.locator('blockquote').innerText(), 'Checkpoint');
  const citation = right.locator('a');
  assert.match(await citation.getAttribute('href'), /^https:\/\/paperlight\.local\/note\/.+/);
  assert.equal(await tab('source.md').locator('.pl-tab-dirty').count(), 0);
  assert.equal(await tab('摘录笔记 1.md').locator('.pl-tab-dirty').count(), 1);
  await page.locator('main.pl-stage .pl-scroll-canvas').evaluate(el => el.scrollTo({ top: 0, behavior: 'instant' }));
  await page.getByTitle('交换左右文档').click();
  await left.locator('a').click();
  await source.waitFor();
  await page.waitForFunction(() => {
    const canvas = document.querySelector('main.pl-stage .pl-scroll-canvas');
    const marks = [...(CSS.highlights.get('pl-annotation') ?? [])];
    return canvas.scrollTop > 800 && marks.some(mark => mark.toString() === 'Checkpoint');
  });
  assert.equal(await page.locator('.pl-tab.is-active .pl-tab-name').innerText(), 'source.md');
  assert.equal(await right.locator('a').innerText(), 'source.md');
  assert.equal(page.context().pages().length, 1);
  assert.equal(await comment.inputValue(), '回顾此段的结论');
});

test('split-pane keyboard and toolbar saves write only the intended document, including after a swap', async t => {
  const { page, left, right, tab } = await workbench(t, { 'left.md': 'left', 'right.md': 'right' });
  await page.getByTitle('分屏阅读与笔记').click();
  await right.getByText('right', { exact: true }).waitFor();
  await prepend(left, 'A-');
  await prepend(right, 'B-');
  assert.equal(await page.locator('.pl-tab-dirty').count(), 2);
  assert.deepEqual(await save(page), { name: 'right.md', text: 'B-right' });
  await tab('right.md').locator('.pl-tab-dirty').waitFor({ state: 'detached' });
  assert.equal(await tab('left.md').locator('.pl-tab-dirty').count(), 1);
  await page.getByTitle('交换左右文档').click();
  await right.getByText('A-left', { exact: true }).waitFor();
  await prepend(left, 'C-');
  assert.deepEqual(await save(page, () => page.getByTitle('保存右侧文档').click()), { name: 'left.md', text: 'A-left' });
  assert.equal(await tab('right.md').locator('.pl-tab-dirty').count(), 1);
  await left.focus();
  assert.deepEqual(await save(page), { name: 'right.md', text: 'C-B-right' });
  await page.locator('.pl-tab-dirty').waitFor({ state: 'detached' });
});

test('recent files and Ctrl+Shift+T restore a closed memory tab without duplicating it', async t => {
  const { page, left, tab } = await workbench(t, { 'first.md': '第一页', 'other.md': '第二页' });
  await tab('other.md').click();
  await left.getByText('第二页').waitFor();
  await page.keyboard.press('Control+w');
  await left.getByText('第一页').waitFor();
  await page.keyboard.press('Control+Shift+t');
  await left.getByText('第二页').waitFor();
  assert.equal(await tab('other.md').count(), 1);
  await page.keyboard.press('Control+w');
  await left.getByText('第一页').waitFor();
  await page.locator('.pl-library .pl-sidebar-section-toggle').click();
  const row = page.locator('.pl-recent-file').filter({ hasText: 'other.md' });
  await row.click();
  await left.getByText('第二页').waitFor();
  await row.click();
  assert.equal(await tab('other.md').count(), 1);
  assert.equal(await page.locator('.pl-tab-dirty').count(), 0);
});

test('discarded edits are not revived by the reopen shortcut', async t => {
  const { page, left, tab } = await workbench(t, { 'discard.md': '草案', 'keep.md': '保留稿' });
  await prepend(left, '待丢弃');
  await page.keyboard.press('Control+w');
  await page.getByRole('dialog').getByText('放弃更改').click();
  await left.getByText('保留稿').waitFor();
  await page.keyboard.press('Control+Shift+t');
  await page.getByText('没有可重新打开的标签').waitFor();
  assert.equal(await tab('discard.md').count(), 0);
});

function mockLibrary() {
  window.libraryReads = [];
  const path = 'D:/library/guide.md';
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback() { return 1; },
    async invoke(cmd, args) {
      switch (cmd) {
        case 'take_open_files':
          if (sessionStorage.delivered) return [];
          sessionStorage.delivered = 'yes';
          return [path];
        case 'plugin:app|version': return '0.5.0';
        case 'plugin:fs|read_dir':
          if (args.path === 'D:/library') return [
            { name: 'notes', isDirectory: true }, { name: 'guide.md', isFile: true },
            { name: 'huge.md', isFile: true }, { name: '.hidden.md', isFile: true },
            { name: 'linked.md', isFile: true, isSymlink: true },
          ];
          if (args.path === 'D:/library/notes') return [{ name: 'report.md', isFile: true }];
          throw new Error('Unexpected directory ' + args.path);
        case 'plugin:fs|lstat':
          return { mtime: 1, size: args.path.endsWith('huge.md') ? 40 * 1024 * 1024 : 15, isFile: true };
        case 'plugin:fs|read_file':
          window.libraryReads.push(args.path);
          if (args.path === 'D:/library/notes/report.md') return new TextEncoder().encode('归档记录：紫色风筝');
          if (args.path !== path) throw new Error('Unexpected file ' + args.path);
          return new TextEncoder().encode(sessionStorage.opened ? '修订后的原文' : '磁盘原文');
        default: return null;
      }
    },
  };
}

test('desktop folder search finds a nested file, skips huge documents and avoids duplicate reads', async t => {
  const { page, left } = await workbench(t, { 'scratch.md': '内存草稿' }, mockLibrary);
  await left.getByText('磁盘原文').waitFor();
  await page.keyboard.press('Control+Shift+f');
  const folder = page.getByLabel('包含当前文件夹及子目录');
  assert.equal(await folder.isChecked(), true);
  await page.getByLabel('跨文档搜索', { exact: true }).fill('紫色风筝');
  const summary = page.locator('.pl-library-hint');
  await summary.filter({ hasText: '1 份匹配' }).waitFor();
  assert.match(await summary.innerText(), /跳过 1 个/);
  assert.deepEqual(await page.evaluate(() => window.libraryReads), ['D:/library/guide.md', 'D:/library/notes/report.md']);
  await folder.uncheck();
  await summary.filter({ hasText: '0 份匹配' }).waitFor();
  await folder.check();
  await page.locator('.pl-search-hit').filter({ hasText: 'report.md' }).click();
  await left.locator('.pl-md-match.is-current').filter({ hasText: '紫色风筝' }).waitFor();
  assert.equal(await page.locator('.pl-tab.is-active .pl-tab-name').innerText(), 'report.md');
});

test('pinned disk history survives a switch to a memory document and reopens the on-disk file', async t => {
  const { page, left } = await workbench(t, { 'scratch.md': '内存草稿' }, mockLibrary);
  await left.getByText('磁盘原文').waitFor();
  await page.locator('.pl-library .pl-sidebar-section-toggle').click();
  await page.getByTitle('固定文件', { exact: true }).click();
  await page.getByTitle('取消固定', { exact: true }).waitFor();
  await page.locator('.pl-library .pl-sidebar-section-toggle').click();
  await page.keyboard.press('Control+w');
  await left.getByText('内存草稿').waitFor();
  const pinned = page.locator('.pl-recent-file').filter({ hasText: 'guide.md' });
  await pinned.waitFor();
  await page.evaluate(() => { sessionStorage.opened = 'yes'; });
  await pinned.click();
  await left.getByText('修订后的原文').waitFor();
  await page.reload();
  await page.getByTitle('取消固定', { exact: true }).waitFor();
  assert.equal(await pinned.count(), 1);
});
