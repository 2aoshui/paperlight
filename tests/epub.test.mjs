import assert from 'node:assert/strict';
import test from 'node:test';
import domino from '@mixmark-io/domino';
import JSZip from 'jszip';
import { EPUB_SAMPLE_B64 } from '../src/data/binarySamples.ts';
import { indexEpubTitles, loadEpubChapter, openEpub } from '../src/components/viewers/epubBook.ts';

// Node has no native DOMParser. These fixtures use the same tag names for
// the HTML test DOM and the WebView's XML package parser.
globalThis.DOMParser = class {
  parseFromString(source) { return domino.createDocument(source); }
};

test('EPUB opens the first chapter before indexing remaining chapter titles', async (t) => {
  const controller = new AbortController();
  const book = await openEpub(Buffer.from(EPUB_SAMPLE_B64, 'base64'), controller.signal);
  assert.equal(book.title, '纸笺随笔集');
  assert.equal(book.chapters.length, 3);
  const second = t.mock.method(book.zip.file(book.chapters[1].path), 'async');
  const html = await loadEpubChapter(book, 0, controller.signal);
  assert.match(html, /纸张的温度/);
  assert.equal(second.mock.callCount(), 0);
  const outlines = [];
  await indexEpubTitles(book, controller.signal, (items) => outlines.push(items));
  assert.equal(second.mock.callCount(), 1);
  assert.deepEqual(outlines.at(-1).map((item) => item.targetIndex), [0, 1, 2]);
  assert.match(outlines.at(-1)[2].text, /开源之光/);
  controller.abort();
});

function illustratedBook() {
  const zip = new JSZip();
  zip.file('text/ch1.xhtml', '<h1>图</h1><img src="../a.png"><img src="../a.png">');
  zip.file('text/ch2.xhtml', '<h1>二</h1><img src="../b.png">');
  zip.file('a.png', Uint8Array.of(1));
  zip.file('b.png', Uint8Array.of(2));
  return {
    chapters: [{ path: 'text/ch1.xhtml' }, { path: 'text/ch2.xhtml' }],
    images: new Map([['a.png', 'image/png'], ['b.png', 'image/png']]),
    zip,
  };
}

test('EPUB inflates only referenced images once and revokes URLs on chapter exit', async (t) => {
  const book = illustratedBook();
  const controller = new AbortController();
  const first = t.mock.method(book.zip.file('a.png'), 'async');
  const second = t.mock.method(book.zip.file('b.png'), 'async');
  const release = t.mock.method(URL, 'revokeObjectURL');
  const html = await loadEpubChapter(book, 0, controller.signal);
  assert.equal(first.mock.callCount(), 1);
  assert.equal(second.mock.callCount(), 0);
  assert.equal((html.match(/src="blob:/g) || []).length, 2);
  controller.abort();
  assert.equal(release.mock.callCount(), 1);
});

test('EPUB never creates late image URLs after cancellation during decompression', async (t) => {
  const book = illustratedBook();
  const controller = new AbortController();
  const create = t.mock.method(URL, 'createObjectURL');
  t.mock.method(book.zip.file('a.png'), 'async', async () => {
    controller.abort();
    return new ArrayBuffer(3);
  });
  assert.equal(await loadEpubChapter(book, 0, controller.signal), null);
  assert.equal(create.mock.callCount(), 0);
});
