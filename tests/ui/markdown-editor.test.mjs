import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { preview } from 'vite';

let server, browser;
before(async () => {
  server = await preview({
    build: { outDir: process.env.PAPERLIGHT_MD_BUILD ?? 'dist' },
    preview: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function workspace(t, files, init) {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.route('https://**/*', (route) => route.abort());
  await page.addInitScript((files) => {
    const docs = Object.entries(files).map(([name, textContent]) => ({ kind: 'memory', name, id: name, textContent }));
    if (docs.length) localStorage.pl_session_v1 = JSON.stringify({ docs, activeDocId: docs[0].id });
  }, files);
  if (init) await page.addInitScript(init);
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('.ProseMirror').waitFor();
  return page;
}

async function save(page) {
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  return readFile(await (await download).path(), 'utf8');
}

test('visual find cycles through hits, Replace All undoes once and links remain editable', async t => {
  const page = await workspace(t, { 'find.md': 'Search **here**\n\n[search](https://example.com)' });
  const editor = page.locator('.ProseMirror');
  await editor.focus();
  await page.keyboard.press('Control+f');
  await page.locator('.pl-md-panel input[aria-label="查找"]').fill('search');
  assert.equal(await page.locator('.pl-md-match').count(), 2);
  assert.equal(await page.locator('.pl-md-match.is-current').innerText(), 'Search');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.pl-md-match.is-current').innerText(), 'search');
  await page.keyboard.press('Shift+Enter');
  assert.equal(await page.locator('.pl-md-match.is-current').innerText(), 'Search');
  await page.keyboard.press('Control+h');
  await page.locator('.pl-md-panel input[aria-label="替换为"]').fill('结果');
  await page.locator('.pl-md-panel').getByText('全部替换').click();
  assert.equal(await editor.innerText(), '结果 here\n\n结果');
  await page.keyboard.press('Control+z');
  assert.equal(await editor.innerText(), 'Search here\n\nsearch');
  await page.keyboard.press('Escape');
  await editor.locator('a').click();
  await page.getByLabel('链接文字').fill('新标题');
  await page.getByLabel('链接地址').fill('https://example.org/new');
  await page.keyboard.press('Enter');
  assert.match(await save(page), /\[新标题\]\(https:\/\/example\.org\/new\)/);
  await editor.locator('a').click();
  await page.getByTitle('移除链接').click();
  assert.equal(await editor.locator('a').count(), 0);
});

test('choosing, pasting and dropping pictures persist through source mode without repeating on tab changes', async t => {
  const page = await workspace(t, { 'image.md': '图文笔记', 'other.md': '另一个文件' });
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg==';
  const editor = page.locator('.ProseMirror');
  await editor.focus();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('button[title^="插入图片"]').click();
  await (await chooser).setFiles({ name: 'cat.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await editor.locator('img[alt="cat"]').waitFor();
  await editor.evaluate((el, png) => {
    const data = new DataTransfer();
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
    data.items.add(new File([bytes], 'dog.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, png);
  await editor.locator('img[alt="dog"]').waitFor();
  await editor.evaluate((el, png) => {
    const data = new DataTransfer();
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
    data.items.add(new File([bytes], 'owl.png', { type: 'image/png' }));
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  }, png);
  await editor.locator('img[alt="owl"]').waitFor();
  await page.keyboard.press('Control+/');
  await page.locator('.cm-editor').waitFor();
  const content = await save(page);
  for (const name of ['cat', 'dog', 'owl']) assert.ok(content.includes('![' + name + '](data:image/png;base64,' + png + ')'));
  await page.keyboard.press('Control+/');
  await editor.waitFor();
  await page.keyboard.press('Control+Tab');
  await editor.getByText('另一个文件').waitFor();
  await page.keyboard.press('Control+Tab');
  await editor.locator('img[alt="owl"]').waitFor();
  assert.equal(await editor.locator('img[src^="data:image"]').count(), 3);
});

test('Markdown tabs independently restore scroll and caret', async t => {
  const paragraphs = Array.from({ length: 160 }, (_, n) => 'paragraph ' + n).join('\n\n');
  const page = await workspace(t, { 'one.md': paragraphs, 'two.md': 'Another tab' });
  const editor = page.locator('.ProseMirror');
  const canvas = page.locator('.pl-scroll-canvas');
  await editor.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => window.getSelection()?.anchorOffset === 2);
  await canvas.evaluate((el) => el.scrollTo({ top: 1000, behavior: 'instant' }));
  await page.keyboard.press('Control+Tab');
  await editor.getByText('Another tab').waitFor();
  assert.equal(await canvas.evaluate((el) => el.scrollTop), 0);
  await page.keyboard.press('Control+Tab');
  await editor.getByText('paragraph 0', { exact: true }).waitFor();
  assert.equal(await canvas.evaluate((el) => el.scrollTop), 1000);
  await editor.focus();
  await page.keyboard.insertText('插入');
  assert.ok((await editor.innerText()).startsWith('pa插入ragraph 0'));
});

test('Ctrl+Home immediately after focusing a restored tab overrides the old caret', async t => {
  const page = await workspace(t, { 'one.md': 'first line', 'two.md': 'second tab' });
  const editor = page.locator('.ProseMirror');
  await editor.focus();
  await page.keyboard.press('Control+End');
  await page.waitForFunction(() => getSelection()?.anchorOffset === 10);
  await page.keyboard.press('Control+Tab');
  await editor.getByText('second tab').waitFor();
  await page.keyboard.press('Control+Tab');
  await editor.getByText('first line').waitFor();
  await editor.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.insertText('start-');
  assert.equal(await editor.innerText(), 'start-first line');
});

test('a citation returns to its annotated source in the same window', async t => {
  const page = await workspace(t, {
    'excerpt.md': '[来源](https://paperlight.local/note/note-1)',
    'source.md': '原始记录',
  }, () => {
    localStorage.pl_annotations_v1 = JSON.stringify([{
      id: 'note-1', source: { id: 'source.md', name: 'source.md' }, page: 1, offset: 0, top: 0,
      quote: '原始记录', body: '', kind: 'highlight',
    }]);
  });
  const main = page.locator('main.pl-stage .ProseMirror');
  await main.locator('a').click();
  await main.getByText('原始记录').waitFor();
  assert.equal(page.context().pages().length, 1);
  await page.locator('.pl-split-notes .ProseMirror a').waitFor();
});

test('mock desktop opens relative images, copies them on Save As and embeds them in exported HTML', async t => {
  const page = await workspace(t, {}, () => {
    const paths = ['C:\\资料\\old.md'];
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg==';
    const disk = window.disk = {
      [paths[0]]: new TextEncoder().encode('![封面](./a.png)\n\n正文'),
      'C:\\资料\\a.png': Uint8Array.from(atob(png), c => c.charCodeAt(0)),
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback() { return 1; },
      async invoke(cmd, args, options) {
        switch (cmd) {
          case 'take_open_files': return paths.splice(0);
          case 'plugin:app|version': return '0.5.1';
          case 'plugin:fs|lstat': return { mtime: 1, size: disk[args.path].length, isFile: true };
          case 'plugin:fs|read_file': return disk[args.path];
          case 'plugin:fs|exists': return args.path in disk;
          case 'plugin:dialog|save': return 'D:\\副本\\copy.md';
          case 'plugin:fs|write_file': disk[decodeURIComponent(options.headers.path)] = args; return;
          case 'plugin:fs|rename': disk[args.newPath] = disk[args.oldPath]; delete disk[args.oldPath]; return;
          default: return null;
        }
      },
    };
  });
  await page.locator('.ProseMirror img[alt="封面"][src^="data:image/png"]').waitFor();
  await page.keyboard.press('F12');
  await page.waitForFunction(() => window.disk['D:\\副本\\copy.md']);
  const paths = await page.evaluate(() => Object.keys(window.disk));
  assert.ok(paths.includes('C:\\资料\\a.png'));
  assert.ok(paths.some(path => path.startsWith('D:\\副本\\copy.assets\\') && path.endsWith('.png')));
  const copy = await page.evaluate(() => new TextDecoder().decode(window.disk['D:\\副本\\copy.md']));
  assert.match(copy, /!\[封面\]\(\.\/copy\.assets\//);
  await page.locator('.ProseMirror img[alt="封面"][src^="data:image/png"]').waitFor();
  await page.getByRole('button', { name: '更多', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByText('导出为独立 HTML').first().click();
  const html = await readFile(await (await download).path(), 'utf8');
  assert.match(html, /src="data:image\/png;base64,/);
  assert.doesNotMatch(html, /copy\.assets\//);
});
