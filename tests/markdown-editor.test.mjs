import assert from 'node:assert/strict';
import test from 'node:test';
import domino from '@mixmark-io/domino';
import { getSchema } from '@tiptap/core';
import { history, undo, undoDepth } from '@tiptap/pm/history';
import { EditorState } from '@tiptap/pm/state';
import { markdownExtensions } from '../src/components/viewers/markdown/extensions.ts';
import { highlightKey, highlightMatches, highlightPlugin, replaceMatches, textMatches } from '../src/components/viewers/markdown/find.ts';
import { linkAddress } from '../src/components/viewers/markdown/links.ts';
import { restoreVisualState } from '../src/components/viewers/markdown/serialize.ts';
import { visualEditNeedsManualSave } from '../src/components/viewers/markdown/visualSave.ts';
import { mapMarkdownImages } from '../src/utils/markdownCodec.ts';
import { inlineLocalImages, relativeImagePath, saveMarkdownImages } from '../src/utils/markdownImages.ts';

const schema = getSchema(markdownExtensions);
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg==';
const png = Uint8Array.from(atob(image.split(',')[1]), c => c.charCodeAt(0));

test('visual imports protect front matter, raw comments, reference definitions and MDX components', () => {
  for (const source of [
    '\uFEFF---\r\ntitle: demo\r\n---\r\n\r\n正文',
    '---\ntags: [design]\n...\n正文',
    '+++\ntitle = "demo"\n+++\n正文',
    '普通段落 <!-- keep --> 正文',
    '> <!-- hidden -->',
    '[//]: # (保留注释)',
    '[id]: https://example.org',
    '<Component answer="42" />',
    '请查看 <UI.Card color="green" />。',
    '<Widget action={() => setState(true)} />',
    '<>内容</>',
    '<details><summary>摘要</summary>原文</details>',
  ]) assert.equal(visualEditNeedsManualSave(source), true, source);
});

test('ordinary Markdown, autolinks and code examples remain eligible for visual autosave', () => {
  for (const source of [
    '# 标题\n\n正文 **高亮** [链接](https://example.org)',
    '普通段落\n\n---\n\n新段落',
    '---\n\n正文\n\n---\n',
    '正文 <u>下划线</u> 和 <https://example.org>',
    '普通比较 a < b，公式 $a < b$',
    '示例 \x60<!-- comment -->\x60 和 \x60<Card />\x60',
    '~~~mdx\n---\ntitle: demo\n---\n<!-- 示例 -->\n<Component />\n~~~',
    '![封面](' + image + ')',
  ]) assert.equal(visualEditNeedsManualSave(source), false, source);
});

test('visual search matches marked runs without crossing image and paragraph boundaries', () => {
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [
      schema.text('📚a.'),
      schema.text('B', [schema.marks.bold.create()]),
      schema.text('a.'), schema.node('image', { src: image }), schema.text('B'),
    ]),
    schema.node('paragraph', null, schema.text('a.')),
    schema.node('paragraph', null, schema.text('b A.B')),
  ]);
  const matches = textMatches(doc, 'a.b');
  assert.deepEqual(matches.map(m => doc.textBetween(m.from, m.to)), ['a.B', 'A.B']);
  assert.equal(textMatches(doc, '').length, 0);
  let state = EditorState.create({ doc, plugins: [highlightPlugin] });
  state = state.apply(highlightMatches(state, matches, 1));
  assert.equal(highlightKey.getState(state).find().length, 2);
  assert.equal(state.doc, doc);
});

test('Replace All keeps marks and is undone independently from earlier typing', () => {
  const link = schema.marks.link.create({ href: 'https://paperlight.local/note/abc' });
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [schema.text('测试'), schema.text('测试', [link])]),
  ]);
  let state = EditorState.create({ doc, plugins: [history()] });
  state = state.apply(state.tr.insertText('测试', 1));
  const original = state.doc;
  state = state.apply(replaceMatches(state, textMatches(original, '测试'), '修订稿'));
  assert.equal(state.doc.textContent, '修订稿修订稿修订稿');
  assert.ok(link.isInSet(state.doc.firstChild.lastChild.marks));
  assert.equal(undoDepth(state), 2);
  assert.ok(undo(state, tr => { state = state.apply(tr); }));
  assert.ok(state.doc.eq(original));
  state = state.apply(replaceMatches(state, [textMatches(state.doc, '测试')[1]], ''));
  assert.equal(state.doc.textContent, '测试测试');
});

test('link addresses retain internal citations and encode spaces in relative paths', () => {
  assert.equal(linkAddress('https://paperlight.local/note/123'), 'https://paperlight.local/note/123');
  assert.equal(linkAddress(' ./notes/a b.md '), './notes/a%20b.md');
  assert.equal(linkAddress('example.com'), 'https://example.com');
  assert.equal(linkAddress('javascript:alert(1)'), undefined);
});

test('image rewriting leaves fenced examples, inline code and original line endings intact', async () => {
  const example = '![示例](photo.png "标题")';
  const literal = '\x60\x60\x60md\r\n' + example + '\r\n\x60\x60\x60\r\n\r\n\x60' + example + '\x60 ';
  const md = literal + example + '\r\n\r\n<img alt="封面" src="photo.png">\r\n';
  let calls = 0;
  const result = await mapMarkdownImages(md, async () => { calls++; return './out.png'; });
  assert.equal(calls, 1);
  assert.equal(result, literal + '![示例](./out.png "标题")\r\n\r\n<img alt="封面" src="./out.png">\r\n');
  const quoted = '> ~~~md\n> ' + example + '\n> ~~~\n\n';
  assert.equal(await mapMarkdownImages(quoted + example, async () => 'other.png'),
    quoted + '![示例](other.png "标题")');
});

test('writing an inserted image to disk preserves the caret and undo history', t => {
  const original = globalThis.window;
  globalThis.window = { DOMParser: class { parseFromString(html) { return domino.createDocument(html); } } };
  t.after(() => {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  });
  const doc = schema.node('doc', null, [schema.node('paragraph', null, schema.text('text'))]);
  let state = EditorState.create({ doc, plugins: [history()] });
  state = state.apply(state.tr.insert(1, schema.node('image', { src: image, alt: '图' })));
  const caret = state.selection.from;
  state = restoreVisualState(state, '![图](./notes.assets/one.png)text');
  assert.equal(state.selection.from, caret);
  assert.equal(state.doc.firstChild.firstChild.attrs.src, './notes.assets/one.png');
  assert.ok(undo(state, tr => { state = state.apply(tr); }));
  assert.ok(state.doc.eq(doc));
});

function assetFiles() {
  const contents = new Map();
  const folders = [];
  return {
    contents, folders,
    mkdir: async path => { folders.push(path); },
    writeFile: async (path, data, opts) => {
      assert.ok(opts.createNew);
      assert.ok(!contents.has(path));
      contents.set(path, data);
    },
    readFile: async path => {
      assert.ok(contents.has(path), path);
      return contents.get(path);
    },
  };
}

test('desktop insert, normal save, Save As and standalone HTML image embedding use the right directory', async () => {
  const fs = assetFiles();
  const original = 'C:\\笔记\\第 1 (版).md';
  const target = 'D:\\其他\\新文档.md';
  const source = '![图](' + image + ')\n\n第二次 ![图](' + image + ')';
  const saved = await saveMarkdownImages(source, undefined, original, fs);
  assert.equal(fs.contents.size, 1);
  assert.deepEqual(fs.folders, ['C:\\笔记\\第 1 (版).assets']);
  assert.ok(saved.startsWith('![图](./%E7%AC%AC%201%20%28%E7%89%88%29.assets/'));
  assert.equal(await saveMarkdownImages(saved, original, original, fs), saved);
  assert.equal(fs.contents.size, 1);
  assert.equal(await inlineLocalImages(saved, original, fs), source);
  const copy = await saveMarkdownImages(saved, original, target, fs);
  assert.equal(fs.contents.size, 2);
  assert.equal(fs.folders[1], 'D:\\其他\\新文档.assets');
  assert.notEqual(saved, copy);
  assert.equal(await inlineLocalImages(copy, target, fs), source);
  assert.equal(await inlineLocalImages(saved, original, fs), source);
});

test('relative paths resolve from the file location and missing images cannot silently break a copy', async () => {
  const fs = assetFiles();
  fs.contents.set('/root/图 1.png', png);
  const source = '/root/docs/notes.md';
  assert.equal(relativeImagePath(source, '../图%201.png?x=1'), '/root/图 1.png');
  for (const path of ['https://example.com/a.png', '//host/img.png', 'file:///tmp/p.png', 'a.txt', image]) {
    assert.equal(relativeImagePath(source, path), undefined);
  }
  const marked = '![图片][id]\n\n[id]: ../图%201.png';
  assert.ok((await inlineLocalImages(marked, source, fs)).startsWith('![图片](' + image + ')'));
  await assert.rejects(() => saveMarkdownImages('![](missing.png)', source, '/root/copy.md', fs), /无法读取图片/);
  fs.contents.set('/root/docs/fake.png', new TextEncoder().encode('plain text'));
  await assert.rejects(() => inlineLocalImages('![](fake.png)', source, fs), /无法读取图片/);
});
