import test from 'node:test';
import assert from 'node:assert/strict';
import { mockIPC, clearMocks } from '@tauri-apps/api/mocks';
import { assertCompatibleExtension, readTauriFileByPath, pathKey } from '../src/services/fileService.ts';
import { withEdit, acknowledgeSave, writeSnapshot, manualSaveReason } from '../src/services/documentSave.ts';
import { restoreDocuments } from '../src/services/documentSession.ts';
import { parseWorkbookFromInput } from '../src/components/viewers/spreadsheet/xlsxCodec.ts';
import * as XLSX from 'xlsx';

const disk = (t, path, source) => {
  const env = { version: 1, dest: null, failed: false, staged: null, original: source, events: [] };
  globalThis.window = {};
  t.after(() => { clearMocks(); delete globalThis.window; });
  mockIPC((cmd, args) => {
    env.events.push(cmd);
    switch (cmd) {
      case 'plugin:fs|lstat': return { mtime: env.version, size: 4, isFile: true, isSymlink: false };
      case 'plugin:fs|exists': return args.path === path;
      case 'plugin:fs|read_file': return source;
      case 'plugin:dialog|save': return env.dest;
      case 'plugin:fs|write_file':
        env.staged = args;
        if (env.conflict) env.version++;
        return;
      case 'plugin:fs|rename':
        assert.match(args.oldPath, /\.paperlight-.*\.tmp$/);
        if (env.failed) throw new Error('rename failed');
        env.version++;
        env.saved = args.newPath;
        if (args.newPath === path) env.original = env.staged;
        return;
      case 'plugin:fs|remove': env.staged = null; return;
      default: throw new Error(cmd);
    }
  });
  return env;
};
const other = () => false;
test('renaming or saving cannot silently change spreadsheet or binary formats', () => {
  for (const [from, to] of [['a.xlsx','a.txt'], ['a.csv','b.tsv'], ['a.txt','a.pdf'], ['a.pdf','b.txt']]) {
    assert.throws(() => assertCompatibleExtension(from, to), /扩展名/);
  }
  assert.doesNotThrow(() => assertCompatibleExtension('a.xlsx', 'b.XLSX'));
  assert.doesNotThrow(() => assertCompatibleExtension('a.md', 'a.txt'));
});

test('UTF-8 BOM is preserved on disk and excluded from editable JSON', async (t) => {
  const env = disk(t, '/a.json', Buffer.from('\uFEFF{"a":1}'));
  const doc = await readTauriFileByPath('/a.json');
  assert.equal(JSON.parse(doc.textContent).a, 1);
  await writeSnapshot(withEdit(doc, { textContent: '{"a":2}' }), false, other);
  assert.equal(Buffer.from(env.original).toString(), '\uFEFF{"a":2}');
});

test('GBK reports roundtrip on disk and require a UTF-8 copy for unrepresentable edits', async (t) => {
  const source = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 44, 48, 49]);
  const env = disk(t, '/doc.csv', source);
  const doc = await readTauriFileByPath('/doc.csv');
  assert.equal(doc.textContent, '中文,01');
  assert.equal(doc.textEncoding, 'gbk');
  const updated = acknowledgeSave(doc, doc, await writeSnapshot(doc, false, other));
  assert.deepEqual(Buffer.from(env.original), source);
  const edit = withEdit(updated, { textContent: '中文,🎉' });
  await assert.rejects(writeSnapshot(edit, false, other), /GBK/);
  env.dest = '/copy.csv';
  await writeSnapshot(edit, true, other);
  assert.equal(Buffer.from(env.staged).toString(), edit.textContent);
});

test('automatic save preserves Windows line endings after source editor normalization', async (t) => {
  const env = disk(t, '/note.md', Buffer.from('A\r\n\r\nB\r\n'));
  const doc = await readTauriFileByPath('/note.md');
  const current = withEdit(doc, { textContent: 'A\n\nB2\n' });
  assert.equal(manualSaveReason(current), undefined);
  await writeSnapshot(current, false, other);
  assert.equal(Buffer.from(env.original).toString(), 'A\r\n\r\nB2\r\n');
});

test('do not silently overwrite samples, restored drafts or content requiring review', () => {
  const doc = { path: 'readme.md', diskVersion: '1:10:', textContent: 'test', isDirty: true, format: 'markdown' };
  for (const diff of [{ path: undefined }, { diskVersion: undefined }, { isSample: true },
    { recovered: true }, { requiresManualSave: true }, { pendingRead: true },
    { format: 'spreadsheet', sheets: [{}], extension: 'xlsx' }]) {
    assert.ok(manualSaveReason({ ...doc, ...diff }));
  }
  const approved = acknowledgeSave({ ...doc, recovered: true }, doc, {
    savedName: doc.path, savedPath: doc.path, diskVersion: '2:', textContent: 'test',
  });
  assert.equal(manualSaveReason(approved), undefined);
});

test('invalid UTF-8 cannot silently introduce replacement characters on save', async (t) => {
  disk(t, '/a.txt', Uint8Array.of(0xC3, 0x28));
  await assert.rejects(readTauriFileByPath('/a.txt'), /UTF-8/);
});

test('slow save confirms only the snapshot written to disk, not a later edit', async (t) => {
  const env = disk(t, 'D:/a.md', Buffer.from('old'));
  const doc = await readTauriFileByPath('D:/a.md');
  const snapshot = withEdit(doc, { textContent: 'first' });
  const pending = writeSnapshot(snapshot, false, other);
  const later = withEdit(snapshot, { textContent: 'second' });
  const result = await pending;
  assert.equal(new TextDecoder().decode(env.original), 'first');
  const updated = acknowledgeSave(later, snapshot, result);
  assert.equal(updated.textContent, 'second');
  assert.equal(updated.isDirty, true);
  assert.equal(acknowledgeSave(snapshot, snapshot, result).isDirty, false);
  assert.equal(pathKey('D:/A.md'), pathKey('d:\\a.md'));
  await writeSnapshot(updated, false, other);
  assert.equal(new TextDecoder().decode(env.original), 'second');
});

test('cancel, duplicate open target, failed replace and external writes preserve original', async (t) => {
  const env = disk(t, '/a.md', Buffer.from('old'));
  const doc = withEdit(await readTauriFileByPath('/a.md'), { textContent: 'new' });
  await assert.rejects(writeSnapshot(doc, true, other), /CANCELLED/);
  env.dest = '/b.md';
  await assert.rejects(writeSnapshot(doc, true, () => true), /其他标签/);
  env.failed = true;
  await assert.rejects(writeSnapshot(doc, false, other), /rename failed/);
  env.failed = false;
  env.conflict = true;
  await assert.rejects(writeSnapshot(doc, false, other), /保存期间/);
  await assert.rejects(writeSnapshot(doc, false, other), /磁盘文件/);
  assert.equal(env.staged, null);
  assert.equal(env.original.toString(), 'old');
});

test('CSV saves use the current model immediately and refuse multiple sheets', async (t) => {
  const env = disk(t, '/a.csv', Buffer.from('00123,old'));
  const doc = await readTauriFileByPath('/a.csv');
  const { sheets } = await parseWorkbookFromInput('csv', undefined, doc.textContent);
  sheets[0].cells['0,1'] = { raw: 'edited' };
  await writeSnapshot(withEdit(doc, { sheets }), false, other);
  assert.equal(new TextDecoder().decode(env.original), '00123,edited');
  await assert.rejects(writeSnapshot(withEdit(doc, { sheets: [...sheets, ...sheets] }), false, other), /多工作表/);
});

for (const ext of ['xls','ods','xlsx']) {
  test(ext + ' edits require a separate XLSX target and correct extension', async (t) => {
    const path = '/a.' + ext;
    const env = disk(t, path, Buffer.from('original'));
    const input = await readTauriFileByPath(path);
    const { sheets } = await parseWorkbookFromInput('csv', undefined, 'a,b');
    const doc = withEdit(input, { sheets });
    env.dest = path;
    await assert.rejects(writeSnapshot(doc, false, other), /保留原工作簿/);
    env.dest = '/other.xls';
    await assert.rejects(writeSnapshot(doc, false, other), /扩展名/);
    env.dest = '/other.xlsx';
    const result = await writeSnapshot(doc, false, other);
    assert.equal(result.savedName, 'other.xlsx');
    assert.equal(env.original.toString(), 'original');
    assert.equal(XLSX.read(env.staged, { type: 'array' }).Sheets.Sheet1.A1.v, 'a');
  });
}

test('recovery prefers dirty records, restores sheets and long drafts, and defers clean disk reads', () => {
  const entries = [
    { id: 'disk', kind: 'path', path: '/demo.md' },
    { id: 'cold', kind: 'path', path: '/large.pdf' },
    { id: 'legacy', kind: 'memory', name: 'legacy.txt', textContent: 'legacy' },
  ];
  const drafts = [
    { id: 'disk', path: '/demo.md', isDirty: true, textContent: '未保存' },
    { id: 'large', isDirty: true, textContent: 'x'.repeat(500000) },
    { id: 'sheet', isDirty: true, binaryContent: Uint8Array.of(3), sheets: [{ name: '新表' }] },
  ];
  const docs = restoreDocuments(entries, drafts, () => undefined, true);
  assert.equal(docs.length, 5);
  assert.equal(docs[0].textContent, '未保存');
  assert.equal(docs[0].recovered, true);
  assert.equal(docs[1].pendingRead, true);
  assert.equal(docs[2].textContent, 'legacy');
  assert.equal(docs[3].textContent.length, 500000);
  assert.equal(docs[4].sheets[0].name, '新表');
});
