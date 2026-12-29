import assert from 'node:assert/strict';
import test from 'node:test';
import domino from '@mixmark-io/domino';
import { getSchema } from '@tiptap/core';
import { DOMParser, DOMSerializer } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { history, undo, undoDepth } from '@tiptap/pm/history';
import { markdownExtensions } from '../src/components/viewers/markdown/extensions.ts';
import { createMarkdownSerializer, restoreVisualState } from '../src/components/viewers/markdown/serialize.ts';
import { buildMarkdownExportHtml, htmlToMarkdown, markdownToHtml } from '../src/utils/markdownCodec.ts';

const schema = getSchema(markdownExtensions);
const parseDocument = (md) => {
  const doc = domino.createDocument('<body>' + markdownToHtml(md) + '</body>');
  return DOMParser.fromSchema(schema).parse(doc.body);
};
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
const diagram = '```mermaid\ngraph TD\nA["输入"] --> B["输出"]\n```';

test('math and Mermaid atoms survive blank elements, adjacent text and formatting', () => {
  const source = ['序 $x^2$ 式', '$a$', '**$b$**', '$$\n\\frac{a}{b} < 2\n$$', diagram].join('\n\n');
  assert.equal(htmlToMarkdown(markdownToHtml(source)), source + '\n');
  assert.equal(htmlToMarkdown('<p><span data-type="math-inline" data-latex="x"></span></p>'), '$x$\n');
  assert.equal(htmlToMarkdown('<div data-type="mermaid-block" data-code="A--&gt;B"></div>'),
    '```mermaid\nA-->B\n```\n');
});

test('inline and fenced code keep literal math, highlights and placeholder text', () => {
  const source = ['`$$x$$ ==a==`', '```md\n$y$ ==b==\n```', '@@PL_MATHIN_0@@'].join('\n\n');
  const html = markdownToHtml(source);
  assert.doesNotMatch(html, /data-latex|<mark>/);
  assert.match(html, /@@PL_MATHIN_0@@/);
  assert.match(html, /<code>\$\$x\$\$ ==a==<\/code>/);
});

test('table cells keep links, styles, alignment, code, math and escaped pipes', () => {
  const table = '| 标题 | 属性 |\n| :--- | ---: |\n| [**链接**](https://example.com) | `a\\|b` ==高亮== |';
  const serializer = createMarkdownSerializer(domino.createDocument());
  assert.equal(serializer.serialize(parseDocument(table)), table + '\n');
  const mathTable = table.replace('==高亮==', '$b$');
  assert.equal(htmlToMarkdown(markdownToHtml(mathTable)), mathTable + '\n');
});

test('underline survives visual saves in paragraphs and linked table cells', () => {
  const md = '这是 <u>下划线</u>\n\n| 约定 |\n| --- |\n| [<u>联系</u>](https://example.com) |';
  const serializer = createMarkdownSerializer(domino.createDocument());
  const saved = serializer.serialize(parseDocument(md));
  assert.equal(saved, md + '\n');
  assert.equal(serializer.serialize(parseDocument(saved)), saved);
});

test('escaped and plain prices remain ordinary text next to real math', () => {
  const serializer = createMarkdownSerializer(domino.createDocument());
  for (const source of ['价格 \\$10 至 \\$20', '价格 $10 至 $20']) {
    const saved = serializer.serialize(parseDocument(source));
    assert.equal(saved, '价格 \\$10 至 \\$20\n');
    assert.doesNotMatch(markdownToHtml(saved), /data-latex/);
    assert.equal(serializer.serialize(parseDocument(saved)), saved);
  }
  const mixed = '价格 $5.50-$7.00，公式 $2+3$ 和 $x^2$';
  const html = markdownToHtml(mixed);
  assert.equal((html.match(/data-latex=/g) || []).length, 2);
  assert.equal(htmlToMarkdown(html), '价格 \\$5.50-\\$7.00，公式 $2+3$ 和 $x^2$\n');
});

test('escaping literal dollars leaves code, URLs, diagram source and math untouched', () => {
  const md = [
    '字面量 \\$x\\$ 与 `$x$ \\$10`',
    '```sh\necho "$HOME"\n```',
    '[价格](https://example.com/?price=$10)',
    '```mermaid\ngraph TD\nA["$20"] --> B\n```',
    '$x+\\$5$',
    '$$\n\\text{\\$10}\n$$',
  ].join('\n\n');
  assert.equal(htmlToMarkdown(markdownToHtml(md)), md + '\n');
});

test('embedded Word images survive a visual edit, incremental save and undo', (t) => {
  const initial = htmlToMarkdown(`<p>前 <img src="${image}" alt="图"> 后</p><p>正文</p>`);
  const doc = parseDocument(initial);
  assert.equal(doc.child(0).child(1).attrs.src, image);
  const next = schema.node('doc', null, [
    doc.child(0), schema.node('paragraph', null, schema.text('改写')),
  ]);
  const serializer = createMarkdownSerializer(domino.createDocument());
  const encode = t.mock.method(DOMSerializer.fromSchema(schema), 'serializeNode');
  assert.equal(serializer.serialize(doc), initial);
  assert.equal(encode.mock.callCount(), 2);
  assert.equal(serializer.serialize(next), initial.replace('正文', '改写'));
  assert.equal(encode.mock.callCount(), 3);
  assert.equal(serializer.serialize(doc), initial);
  assert.equal(encode.mock.callCount(), 3);
});

test('restored source becomes the visual undo baseline', (t) => {
  const previousWindow = globalThis.window;
  globalThis.window = {
    DOMParser: class {
      parseFromString(html) { return domino.createDocument(html); }
    },
  };
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  let state = EditorState.create({ doc: parseDocument('旧稿'), plugins: [history()] });
  state = state.apply(state.tr.insertText('之前的内容', 1));
  assert.equal(undoDepth(state), 1);
  state = restoreVisualState(state, '# 源码改写');
  assert.equal(state.doc.textContent, '源码改写');
  assert.equal(state.doc.firstChild.type.name, 'heading');
  assert.equal(undoDepth(state), 0);
  state = state.apply(state.tr.insertText('新增', 1));
  assert.ok(undo(state, (tr) => { state = state.apply(tr); }));
  assert.equal(state.doc.textContent, '源码改写');
  assert.equal(undoDepth(state), 0);
});

test('standalone export embeds MathML, diagram SVG and images without editor placeholders', async () => {
  const md = ['$x^2$', '$$a+b$$', diagram, `![图](${image})`, '- [x] 已完成'].join('\n\n');
  const html = await buildMarkdownExportHtml('A & B', md);
  assert.match(html, /<title>A &amp; B<\/title>/);
  assert.equal((html.match(/<math /g) || []).length, 2);
  assert.match(html, /<math [^>]*display="block"/);
  assert.match(html, /data:image\/svg\+xml;charset=utf-8,%3Csvg/);
  assert.ok(html.includes(image));
  assert.match(html, /<input [^>]*checked/);
  assert.doesNotMatch(html, /data-(latex|code)=|<script/);
});

test('invalid diagram export retains readable source', async () => {
  const html = await buildMarkdownExportHtml('未完成', '```mermaid\ninvalid <diagram>\n```');
  assert.match(html, /<code class="language-mermaid">invalid &lt;diagram&gt;<\/code>/);
});
