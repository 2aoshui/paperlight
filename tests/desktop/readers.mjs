import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { EPUB_SAMPLE_B64 } from '../../src/data/binarySamples.ts';
import { createSamplePptxBytes } from '../../src/utils/pptxBuilder.ts';

const wait = { timeout: 15_000 };

// An ASCII PDF with valid byte offsets, page labels and alternating red/blue
// rectangles. Reading the centre pixel distinguishes a rendered page from a
// canvas whose dimensions have merely been set.
export function makePdf({ bookmarks = false } = {}) {
  const pages = Array.from({ length: 8 }, (_, i) => 4 + i * 2);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R' + (bookmarks ? ' /Outlines 20 0 R' : '') + ' >>',
    '<< /Type /Pages /Count 8 /Kids [' + pages.map((n) => n + ' 0 R').join(' ') + '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const [idx, id] of pages.entries()) {
    const color = idx % 2 === 0 ? '1 0 0' : '0 0 1';
    const stream = color + ' rg 140 260 200 200 re f\nBT /F1 26 Tf 180 520 Td (Page ' + (idx + 1) + ') Tj ET\n';
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 720] ' +
        '/Resources << /Font << /F1 3 0 R >> >> /Contents ' + (id + 1) + ' 0 R >>',
      '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream'
    );
  }

  if (bookmarks) objects.push(
    '<< /Type /Outlines /Count 2 /First 21 0 R /Last 22 0 R >>',
    '<< /Title (Opening) /Parent 20 0 R /Next 22 0 R /Dest [4 0 R /Fit] >>',
    '<< /Title (Summary) /Parent 20 0 R /Prev 21 0 R /Dest [16 0 R /Fit] >>'
  );
  let pdf = '%PDF-1.4\n';
  const rows = ['0000000000 65535 f '];
  for (const [i, obj] of objects.entries()) {
    rows.push(String(pdf.length).padStart(10, '0') + ' 00000 n ');
    pdf += (i + 1) + ' 0 obj\n' + obj + '\nendobj\n';
  }
  const start = pdf.length;
  pdf += 'xref\n0 ' + rows.length + '\n' + rows.join('\n') + '\n';
  pdf += 'trailer\n<< /Size ' + rows.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
  return Buffer.from(pdf, 'ascii');
}

async function assertPdfPage(page, number, minimumWidth = 0) {
  await page.locator('.pl-subbar').getByText(number + ' / 8 页', { exact: true }).waitFor(wait);
  await page.waitForFunction(({ number, minimumWidth }) => {
    const canvas = document.querySelector('#pl-pdf-page-' + number + ' canvas');
    if (!canvas || canvas.width <= minimumWidth || !canvas.height) return false;
    const pixel = canvas.getContext('2d').getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;
    return pixel[3] === 255 && pixel[1] < 30 && pixel[number % 2 ? 0 : 2] > 220;
  }, { number, minimumWidth }, wait);
}

async function assertPdfWorker(page) {
  const localWorker = (url) => /\/pdf\.worker[^/]*\.m?js(?:\?|$)/.test(url) &&
    new URL(url).origin === new URL(page.url()).origin;
  if (page.workers().some((worker) => localWorker(worker.url()))) return;
  // WebView2 CDP attachment can expose worker targets only via Target.getTargets.
  const session = await page.context().newCDPSession(page);
  try {
    const { targetInfos } = await session.send('Target.getTargets');
    assert.ok(targetInfos.some((info) => info.type === 'worker' && localWorker(info.url)),
      '未发现本地 PDF.js Worker，请核对桌面包中的 Worker 路径和 MIME 类型');
  } finally {
    await session.detach();
  }
}

export async function testReaders({ page, dir, openFile, check }) {
  assert.ok(await page.evaluate(() => Boolean(window.__TAURI_INTERNALS__ && window.chrome?.webview)),
    '阅读器回归要求真实的 Tauri WebView2 窗口');
  const root = await mkdtemp(join(dir, 'readers-'));
  const tabs = [];
  const open = async (name, bytes) => {
    const path = join(root, basename(root) + '-' + name);
    tabs.push(basename(path));
    await writeFile(path, bytes, { flag: 'wx' });
    await openFile(path);
    return path;
  };
  const subbar = page.locator('.pl-subbar');
  const sidebar = page.locator('.pl-sidebar');
  const toggle = page.locator('button[title^="切换侧边栏"]');
  const collapsed = await page.locator('.pl-sidebar.is-collapsed').count() > 0;
  const filesTab = sidebar.locator('.pl-sidebar-tab').filter({ hasText: '文件' });
  const wasFiles = (await sidebar.locator('.pl-sidebar-tab.is-active').innerText(wait)).trim() === '文件';

  await open('产品演进概览.pptx', createSamplePptxBytes());
  const stage = page.locator('.pl-ppt-stage-card');
  await stage.getByText('Paperlight 轻笺 · 产品演进概览', { exact: true }).waitFor(wait);
  await subbar.locator('button[title^="下一页"]').click(wait);
  await stage.getByText('全格式办公能力升级', { exact: true }).waitFor(wait);
  await page.locator('.pl-ppt-notes-body').filter({ hasText: '本页总结' }).waitFor(wait);
  await page.locator('.pl-ppt-thumb-item[data-slide="3"]').click(wait);
  await stage.getByText('轻如纸笺，光洁通透', { exact: true }).waitFor(wait);
  assert.equal(await page.locator('.pl-ppt-print-page').count(), 0);
  await check('PPTX 示例翻页、备注和缩略图跳转');

  await open('纸笺随笔集.epub', Buffer.from(EPUB_SAMPLE_B64, 'base64'));
  const chapter = page.locator('article.pl-prose h1');
  await chapter.filter({ hasText: '纸张的温度' }).waitFor(wait);
  await subbar.getByText('下一章', { exact: true }).click(wait);
  await chapter.filter({ hasText: '少即是多' }).waitFor(wait);

  if (collapsed) await toggle.click(wait);
  await sidebar.locator('.pl-sidebar-tab').filter({ hasText: '大纲' }).click(wait);
  const last = sidebar.locator('.pl-outline-item').filter({ hasText: '开源之光' });
  await last.click(wait);
  await chapter.filter({ hasText: '开源之光' }).waitFor(wait);
  await subbar.getByText('上一章', { exact: true }).click(wait);
  await chapter.filter({ hasText: '少即是多' }).waitFor(wait);
  await last.click(wait);
  await chapter.filter({ hasText: '开源之光' }).waitFor(wait);
  await check('EPUB 首章、上下章及同一目录重复跳转');

  const find = page.locator('.pl-reader-find input');
  const count = page.locator('.pl-reader-count');
  const assertHit = (text) => page.waitForFunction((text) => {
    const group = CSS.highlights?.get('pl-reader-current');
    if (group) return group.size === 1 && [...group][0].toString() === text;
    return Boolean(document.querySelector('.pl-reader-mark.is-current'));
  }, text, wait);
  await page.keyboard.press('Control+f');
  await find.fill('paperlight', wait);
  await count.filter({ hasText: /^1 \/ 2$/ }).waitFor(wait);
  await chapter.filter({ hasText: '纸张的温度' }).waitFor(wait);
  await assertHit('Paperlight');
  await find.press('Enter', wait);
  await count.filter({ hasText: /^2 \/ 2$/ }).waitFor(wait);
  await chapter.filter({ hasText: '开源之光' }).waitFor(wait);
  await assertHit('Paperlight');
  await find.press('Escape', wait);
  await check('EPUB 全书查找，跨章高亮与计数');

  await open('八页色块.pdf', makePdf());
  await assertPdfPage(page, 1);
  await assertPdfWorker(page);
  const width = await page.locator('#pl-pdf-page-1 canvas').evaluate((canvas) => canvas.width);
  await subbar.locator('button[title="放大"]').click(wait);
  await subbar.getByText('140%', { exact: true }).waitFor(wait);
  await assertPdfPage(page, 1, width);
  await check('PDF 本地 Worker、首屏像素及缩放重绘');

  const seventh = sidebar.getByText('第 7 页', { exact: true });
  await seventh.click(wait);
  await assertPdfPage(page, 7);
  await page.locator('#pl-pdf-page-1 canvas').waitFor({ ...wait, state: 'detached' });
  await subbar.getByText('下一页', { exact: true }).click(wait);
  await assertPdfPage(page, 8);
  await seventh.click(wait);
  await assertPdfPage(page, 7);
  await check('PDF 跨页跳转、离屏画布回收和重复定位');
  const label = page.locator('#pl-pdf-page-7 .textLayer span').filter({ hasText: 'Page 7' });
  await label.dblclick(wait);
  assert.match(await page.evaluate(() => window.getSelection()?.toString() ?? ''), /Page|7/);
  await page.keyboard.press('Control+f');
  await find.fill('Page', wait);
  await count.filter({ hasText: /^1 \/ 8$/ }).waitFor(wait);
  await assertPdfPage(page, 1);
  await assertHit('Page');
  await find.press('Shift+Enter', wait);
  await count.filter({ hasText: /^8 \/ 8$/ }).waitFor(wait);
  await assertPdfPage(page, 8);
  await assertHit('Page');
  await find.press('Escape', wait);
  await subbar.locator('button[title="输入页码"]').click(wait);
  const jump = subbar.locator('input[aria-label="跳转页码"]');
  await jump.fill('5', wait);
  await jump.press('Enter', wait);
  await assertPdfPage(page, 5);
  await subbar.getByText('适合页面', { exact: true }).click(wait);
  await page.waitForFunction(() => {
    const area = document.querySelector('.pl-pdf-canvas-area');
    const page = document.querySelector('#pl-pdf-page-5');
    return page.offsetWidth < area.clientWidth && page.offsetHeight < area.clientHeight;
  }, null, wait);
  await check('PDF 选字、查找跨页循环、页码输入及适页');
  if (wasFiles) await filesTab.click(wait);
  if (collapsed) await toggle.click(wait);

  const graph = '~~~mermaid\ngraph LR\nA --> B\n~~~';
  const text = ['# 读写检查', '价格 \\$10 至 \\$20，公式 $x^2$。', '$$\n\\frac{a}{b}\n$$', '<u>约定</u>', graph].join('\n\n');
  const path = await open('公式与图表.md', text);
  const visual = page.locator('.ProseMirror');
  await page.locator('main').getByRole('button', { name: '可视化编辑', exact: true }).click(wait);
  await visual.locator('.pl-math-inline .katex').waitFor(wait);
  await visual.locator('.pl-math-block .katex').waitFor(wait);
  await visual.locator('.pl-mermaid-rendered svg').first().waitFor(wait);
  await visual.focus(wait);
  await page.keyboard.press('Control+Home');
  await page.keyboard.insertText('Visual-');

  const save = async () => {
    const dirty = page.locator('.pl-tab.is-active .pl-tab-dirty');
    await dirty.waitFor(wait);
    await page.keyboard.press('Control+s');
    await dirty.waitFor({ ...wait, state: 'detached' });
    return (await readFile(path, 'utf8')).replaceAll('\r\n', '\n');
  };
  const saved = await save();
  for (const part of ['# Visual-读写检查', '\\$10 至 \\$20', '$x^2$', '$$\n\\frac{a}{b}\n$$', '<u>约定</u>', 'mermaid\ngraph LR\nA --> B']) {
    assert.ok(saved.includes(part), 'Markdown 写回丢失 ' + part);
  }
  await check('Markdown 公式、图表、价格与下划线编辑后写回磁盘');

  await page.keyboard.press('Control+/');
  const source = page.locator('.cm-content');
  await source.focus(wait);
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.insertText('Source-');
  await page.keyboard.press('Control+/');
  const title = visual.locator('h1').filter({ hasText: 'Source-Visual-读写检查' });
  await title.waitFor(wait);
  await visual.focus(wait);
  await page.keyboard.press('Control+z');
  await title.waitFor(wait);
  const restored = await save();
  assert.equal(restored, saved.replace('# Visual-', '# Source-Visual-'));
  await check('Markdown 源码同步可视模式，撤销不会覆盖源码改动');
  for (const name of tabs) {
    const tab = page.locator('.pl-tab').filter({ hasText: name });
    await tab.hover(wait);
    await tab.locator('.pl-tab-close').click(wait);
    await tab.waitFor({ ...wait, state: 'detached' });
  }
}
