import assert from 'node:assert/strict';
import test from 'node:test';
import * as CFB from 'cfb';
import { extractLegacyWordText } from '../src/utils/legacyWord.ts';

// A small Word 97 container with the compressed piece stored after the Unicode one.
function fixture(flags = 0, edit = () => {}) {
  const word = Buffer.alloc(4096);
  const table = Buffer.alloc(64);
  const first = '\x93Paperlight\x94\r';
  const body = '你好\x13 HYPERLINK "url"\x14链接\x15\r甲\x07乙\x07\x07';
  const header = '页眉';
  word.writeUInt16LE(0xa5ec, 0);
  word.writeUInt16LE(0xc1, 2);
  word.writeUInt16LE(flags, 10);
  word.writeUInt32LE(first.length + body.length, 76);
  word.writeUInt32LE(header.length, 84);
  word.writeUInt32LE(0, 418);
  word.writeUInt32LE(38, 422);
  word.write(first, 3072, 'latin1');
  word.write(body + header + '\r', 2048, 'utf16le');
  table.set([1, 2, 0, 0, 0, 2], 0); // Prc followed by Pcdt
  table.writeUInt32LE(28, 6);
  table.writeUInt32LE(first.length, 14);
  table.writeUInt32LE(first.length + body.length + header.length + 1, 18);
  table.writeUInt32LE(0x40000000 + 3072 * 2, 24);
  table.writeUInt32LE(2048, 32);
  edit(word, table);
  const file = CFB.utils.cfb_new();
  CFB.utils.cfb_add(file, 'WordDocument', word);
  CFB.utils.cfb_add(file, flags & 0x0200 ? '1Table' : '0Table', table);
  return new Uint8Array(CFB.write(file, { type: 'buffer' }));
}

test('DOC reads mixed pieces in logical order, omits headers and displays field results', () => {
  for (const flags of [0, 0x0200]) {
    assert.equal(extractLegacyWordText(fixture(flags)), '“Paperlight”\n你好链接\n甲\t乙');
  }
});

test('DOC rejects encrypted files and malformed piece tables', () => {
  assert.throws(() => extractLegacyWordText(fixture(0x0100)), /加密/);
  assert.throws(() => extractLegacyWordText(fixture().slice(0, 512)), /损坏/);
  for (const corrupt of [
    (word) => word.writeUInt32LE(1000, 422),
    (_, table) => table.writeUInt32LE(0, 14),
    (_, table) => table.writeUInt32LE(0, 32),
    (_, table) => table.writeUInt32LE(4094, 32),
  ]) {
    assert.throws(() => extractLegacyWordText(fixture(0, corrupt)), /损坏/);
  }
});
