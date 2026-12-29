import assert from 'node:assert/strict';
import test from 'node:test';
import { extractRtfText } from '../src/utils/rtf.ts';

const read = (rtf) => extractRtfText(new TextEncoder().encode(rtf));

test('RTF reads signed UTF-16 and respects group-scoped fallback lengths', () => {
  const rtf = String.raw`{\rtf1\ansi\u20013?{\uc2\u25991\'ce\'c4}{\uc0\u12290}\u-10179?\u-8704?}`;
  assert.equal(read(rtf), '中文。😀');
});

test('RTF decodes adjacent GBK escapes and switches code pages with fonts', () => {
  const rtf = String.raw`{\rtf1\ansi\ansicpg1252{\fonttbl{\f0 Arial;}{\f1\fcharset134 SimSun;}}caf\'e9 {\f1\'d6\'d0\'ce\'c4} \'80}`;
  assert.equal(read(rtf), 'café 中文 €');
  const raw = Buffer.concat([Buffer.from('{\\rtf1\\ansicpg936 '), Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0x7d])]);
  assert.equal(extractRtfText(raw), '中文');
});

test('RTF skips destinations, hidden text and opaque binary data, retaining field results', () => {
  const rtf = String.raw`{\rtf1{\info{\title Title}}{\*\unknown text}{\pict\bin4 }{{\}{\v secret}{\field{\fldinst HYPERLINK "url"}{\fldrslt Link}}\par A\cell B\cell\row \{C\}\\D}`;
  assert.equal(read(rtf), 'Link\nA\tB\n{C}\\D');
});

test('RTF rejects invalid input and truncated groups or binary data', () => {
  assert.throws(() => read('random text'), /RTF/);
  assert.throws(() => read('{\\rtf1 body'), /RTF/);
  assert.throws(() => read("{\\rtf1 \\'fg}"), /RTF/);
  assert.throws(() => read('{\\rtf1{\\pict\\bin40 123}}'), /RTF/);
});
