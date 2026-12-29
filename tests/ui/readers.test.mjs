import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';
import JSZip from 'jszip';
import { makePdf } from '../desktop/readers.mjs';
import { EPUB_SAMPLE_B64 } from '../../src/data/binarySamples.ts';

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

async function open(t, name, buffer) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' });
  await page.locator('#pl-launch').waitFor({ state: 'detached' });
  const openFile = page.getByTitle('打开文档 (Ctrl+O)');
  await openFile.waitFor();
  const picker = page.waitForEvent('filechooser');
  await openFile.click();
  await (await picker).setFiles({ name, buffer, mimeType: 'application/octet-stream' });
  await page.locator('.pl-tab.is-active').filter({ hasText: name }).waitFor();
  return page;
}

async function hit(page, text, pageNumber, status) {
  await page.waitForFunction(({ text, pageNumber, status }) => {
    const active = [...CSS.highlights.get('pl-reader-current') ?? []];
    return Number(document.querySelector('[data-reading-page]')?.dataset.readingPage) === pageNumber &&
      document.querySelector('.pl-reader-count')?.textContent === status &&
      active.length === 1 && active[0].toString() === text;
  }, { text, pageNumber, status });
}

test('PDF text selection, native bookmarks, wrapping search, fit modes and zoom restore', async (t) => {
  const page = await open(t, 'readers.pdf', makePdf({ bookmarks: true }));
  const area = page.locator('.pl-pdf-canvas-area');
  const bar = page.locator('.pl-subbar');
  const text = page.locator('#pl-pdf-page-1 .textLayer span');
  await text.dblclick();
  assert.match(await page.evaluate(() => getSelection().toString()), /Page/);
  await page.locator('.pl-sidebar-tab').filter({ hasText: '大纲' }).click();
  await page.locator('.pl-outline-item').filter({ hasText: 'Summary' }).click();
  await page.locator('[data-reading-page="7"] #pl-pdf-page-7 .textLayer span').waitFor();
  await page.keyboard.press('Control+f');
  const input = page.locator('.pl-reader-find input');
  await input.fill('page');
  await hit(page, 'Page', 1, '1 / 8');
  await input.press('Shift+Enter');
  await hit(page, 'Page', 8, '8 / 8');
  await page.keyboard.press('Control+f');
  await page.waitForFunction(() => {
    const input = document.querySelector('.pl-reader-find input');
    return input.selectionStart === 0 && input.selectionEnd === input.value.length;
  });
  await input.press('Enter');
  await hit(page, 'Page', 1, '1 / 8');
  await input.fill('missing text');
  await page.getByText('无匹配', { exact: true }).waitFor();
  await input.press('Escape');
  await page.waitForFunction(() => !CSS.highlights.has('pl-reader-current'));

  await bar.getByTitle('输入页码').click();
  const number = bar.getByLabel('跳转页码');
  await number.fill('5');
  await number.press('Enter');
  await page.locator('[data-reading-page="5"] #pl-pdf-page-5 .textLayer span').waitFor();
  await bar.getByTitle('放大').click();
  await bar.getByText('140%', { exact: true }).waitFor();
  await page.locator('.pl-tab').first().click();
  await area.waitFor({ state: 'detached' });
  await page.locator('.pl-tab').filter({ hasText: 'readers.pdf' }).click();
  await page.locator('[data-reading-page="5"] #pl-pdf-page-5 .textLayer span').waitFor();
  await bar.getByText('140%', { exact: true }).waitFor();
  assert.equal(await input.count(), 0);

  await bar.getByText('适合宽度').click();
  await page.waitForFunction(() => {
    const area = document.querySelector('.pl-pdf-canvas-area');
    const space = area.clientWidth - document.querySelector('#pl-pdf-page-5').offsetWidth;
    return space >= 40 && space <= 45;
  });
  await bar.getByText('适合页面').click();
  await page.waitForFunction(() => {
    const area = document.querySelector('.pl-pdf-canvas-area').getBoundingClientRect();
    const page = document.querySelector('#pl-pdf-page-5').getBoundingClientRect();
    return page.top >= area.top && page.bottom <= area.bottom;
  });
});

test('EPUB search crosses chapters and inline tags, restores position and strips event attributes', async (t) => {
  const zip = await JSZip.loadAsync(Buffer.from(EPUB_SAMPLE_B64, 'base64'));
  const second = 'OEBPS/ch2.xhtml';
  const chapter = await zip.file(second).async('string');
  zip.file(second, chapter.replace('</body>', '<p onclick="return true">开头</p>' +
    '<p>正文</p>'.repeat(120) + '<p>末尾的<b>关键</b>文本</p></body>'));
  const page = await open(t, 'readers.epub', await zip.generateAsync({ type: 'nodebuffer' }));
  const article = page.locator('article.pl-prose');
  const firstHeading = await article.getByText(/纸张的温度/).elementHandle();
  await page.keyboard.press('Control+f');
  const input = page.locator('.pl-reader-find input');
  await input.fill('Paperlight');
  await hit(page, 'Paperlight', 1, '1 / 2');
  assert.ok(await firstHeading.evaluate((heading) => heading.isConnected));
  await input.press('Enter');
  await hit(page, 'Paperlight', 3, '2 / 2');
  await input.fill('末尾的关键文本');
  await hit(page, '末尾的关键文本', 2, '1 / 1');
  assert.equal(await article.locator('[onclick]').count(), 0);
  await input.press('Escape');
  await page.waitForFunction(() => document.querySelector('[data-reading-page="2"]')?.scrollTop > 1000);

  await page.locator('.pl-tab').first().click();
  await article.waitFor({ state: 'detached' });
  await page.locator('.pl-tab').filter({ hasText: 'readers.epub' }).click();
  await page.waitForFunction(() => document.querySelector('[data-reading-page="2"]')?.scrollTop > 1000);
});
