import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { openLocalFiles, readBrowserFile } from '../src/services/fileService.ts';
import {
  getFormatBadge,
  getFormatDisplayLabel,
  getSupportedAcceptString,
  PRESENTATION_EXTS,
  WORD_EXTS,
} from '../src/utils/formatDetector.ts';

const data = Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0, 0xff);
const formats = ['doc', 'docx', 'docs', 'docm', 'dot', 'dotx', 'dotm', 'wps', 'wpt', 'odt', 'ott', 'fodt', 'rtf'];

test('browser opens Word-family files as bytes and labels the actual extension', async () => {
  for (const ext of formats) {
    const doc = await readBrowserFile(new File([data], '季度.报告.' + ext.toUpperCase()));
    assert.equal(doc.format, 'docx');
    assert.equal(doc.extension, ext);
    assert.equal(doc.textContent, undefined);
    assert.deepEqual(doc.binaryContent, data);
    assert.equal(getFormatBadge(doc.format, ext), ext.toUpperCase());
    assert.ok(getFormatDisplayLabel(doc.format, ext).toLowerCase().includes(ext));
  }
  const txt = await readBrowserFile(new File(['原文'], '笔记.txt'));
  assert.equal(txt.textContent, '原文');
});

test('desktop picker and browser accept the same extensions and preserve file bytes', async (t) => {
  globalThis.window = {};
  t.after(() => {
    clearMocks();
    delete globalThis.window;
  });
  const paths = formats.map((ext) => 'D:\\文档\\报告.' + ext);
  mockIPC((cmd, args) => {
    if (cmd === 'plugin:dialog|open') {
      const [all, word] = args.options.filters;
      assert.equal(all.extensions.map((ext) => '.' + ext).join(','), getSupportedAcceptString());
      assert.deepEqual(new Set(word.extensions), new Set(formats));
      return paths;
    }
    assert.equal(cmd, 'plugin:fs|read_file');
    assert.ok(paths.includes(args.path));
    return data;
  });
  const docs = await openLocalFiles();
  assert.deepEqual(docs.map((doc) => doc.path), paths);
  for (const doc of docs) assert.deepEqual(doc.binaryContent, data);
});

test('desktop file associations cover viewer formats accepted by the browser', () => {
  const config = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url)));
  const associated = config.bundle.fileAssociations.flatMap((item) => item.ext);
  const accepted = getSupportedAcceptString().split(',');
  for (const ext of [...WORD_EXTS, ...PRESENTATION_EXTS]) {
    assert.ok(associated.includes(ext), ext);
    assert.ok(accepted.includes('.' + ext), ext);
  }
});
