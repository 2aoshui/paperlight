import assert from 'node:assert/strict';
import test from 'node:test';
import { findOffsets, readPosition, savePosition } from '../src/components/viewers/readerSearch.ts';
import { pdfBookmarks } from '../src/components/viewers/pdfOutline.ts';
import { readEpubText } from '../src/components/viewers/epubBook.ts';
import JSZip from 'jszip';
import domino from '@mixmark-io/domino';

test('reader search uses UTF-16 document offsets and literal, case-insensitive queries', () => {
  const text = '😀中 A+B[1] a+b[1]';
  assert.deepEqual(findOffsets(text, 'a+b[1]'), [{ start: 4, end: 10 }, { start: 11, end: 17 }]);
  assert.deepEqual(findOffsets(text, '   '), []);
  assert.deepEqual(findOffsets('一\n\t二', '一 二'), [{ start: 0, end: 4 }]);
  assert.deepEqual(findOffsets('aaaaa', 'aa'), [{ start: 0, end: 2 }, { start: 2, end: 4 }]);
});

test('bookmarks resolve explicit and named locations without hiding siblings of broken links', async () => {
  const doc = {
    numPages: 5,
    getOutline: async () => [
      { title: 'Named', dest: 'Intro', items: [
        { title: 'Nested', dest: [3] },
        { title: 'Broken', dest: 'missing' },
      ] },
      { title: 'External', dest: null, items: [{ title: 'Inside', dest: [0] }] },
      { title: 'Invalid', dest: [5] },
    ],
    getDestination: async (name) => {
      if (name !== 'Intro') throw Error('Unknown destination');
      return [{ num: 42, gen: 0 }];
    },
    getPageIndex: async ({ num }) => num === 42 ? 1 : -1,
  };
  const controller = new AbortController();
  const outline = await pdfBookmarks(doc, controller.signal);
  assert.deepEqual(outline.map(({ text, level, targetIndex }) => [text, level, targetIndex]),
    [['Named', 1, 2], ['Nested', 2, 4], ['Inside', 1, 1]]);
  controller.abort();
  assert.deepEqual(await pdfBookmarks(doc, controller.signal), []);
});

test('reading positions are isolated by source, validated on restore and optional', (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const data = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key) => data.get(key),
    setItem: (key, value) => data.set(key, value),
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  const fallback = readPosition();
  savePosition('book', { page: 8, fraction: 0.42, scale: 1.55, mode: 'width' });
  savePosition('another', { page: 2, fraction: 1.2 });
  savePosition(undefined, { page: 4 });
  assert.equal(data.size, 2);
  assert.deepEqual(readPosition('book'), { page: 8, fraction: 0.42, scale: 1.55, mode: 'width' });
  assert.deepEqual(readPosition('another'), { ...fallback, page: 2, fraction: 1 });
  data.set('pl_reading_v1:book', '{"page":0,"fraction":-1,"scale":-1,"mode":"wrong"}');
  assert.deepEqual(readPosition('book'), fallback);
  data.set('pl_reading_v1:book', '{broken');
  assert.deepEqual(readPosition('book'), fallback);
});

test('EPUB indexing searches only chapter text and never inflates image data', async (t) => {
  globalThis.DOMParser = class {
    parseFromString(source) { return domino.createDocument(source); }
  };
  t.after(() => { delete globalThis.DOMParser; });
  const zip = new JSZip();
  zip.file('chapter.xhtml', '<title>Hidden</title><h1>A</h1><p>B<b>C</b></p>' +
    '<img src="cover.png"><script>hidden</script><style>hidden</style>');
  zip.file('cover.png', Uint8Array.of(1, 2, 3));
  const image = t.mock.method(zip.file('cover.png'), 'async');
  const book = { zip, chapters: [{ path: 'chapter.xhtml' }] };
  const controller = new AbortController();
  assert.equal(await readEpubText(book, 0, controller.signal), 'ABC');
  assert.equal(image.mock.callCount(), 0);
  controller.abort();
  assert.equal(await readEpubText(book, 0, controller.signal), '');
});
