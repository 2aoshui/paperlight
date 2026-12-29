import * as CFB from 'cfb';

const invalid = '无法读取旧版 Word 文档。文件可能已损坏，请用 Word 或 WPS 另存为 .docx 后重试。';
const encrypted = '暂不支持加密的 Word 文档，请先在 Word 或 WPS 中另存为未加密的副本。';
const minFibSize = 426; // Through the lcbClx field

function readStream(file: CFB.CFB$Container, path: string): Uint8Array {
  const entry = CFB.find(file, path);
  if (!entry?.content || entry.content.length !== entry.size) throw new Error(invalid);
  return Array.isArray(entry.content) ? new Uint8Array(entry.content) : entry.content;
}

// Keep the displayed result of a Word field, never its instructions (e.g. HYPERLINK).
function visibleText(text: string): string {
  let depth = 0;
  let hiddenAt = 0;
  let result = '';
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 32) continue;
    if (!hiddenAt) result += text.slice(start, i);
    if (code === 0x13) {
      depth++;
      hiddenAt ||= depth;
    } else if (code === 0x14 || code === 0x15) {
      if (depth === hiddenAt) hiddenAt = 0;
      if (code === 0x15 && depth > 0) depth--;
    } else if (!hiddenAt) {
      if (code === 7 && text[i + 1] === '\x07') {
        result += '\n'; // Last cell + row marker
        i++;
      } else if (code === 7 || code === 9) result += '\t';
      else if (code >= 10 && code <= 14) result += '\n';
      else if (code === 0x1e) result += '‑';
    }
    start = i + 1;
  }
  if (!hiddenAt) result += text.slice(start);
  return result.replace(/\n$/, '');
}

/** Read just the main story from a Word 97–2003 file or template (MS-DOC §2.4.1). */
export function extractLegacyWordText(binary: Uint8Array): string {
  if (binary.length < 512 || binary[0] !== 0xd0 || binary[1] !== 0xcf) throw new Error(invalid);
  let file: CFB.CFB$Container;
  try {
    file = CFB.read(binary, { type: 'array' });
  } catch {
    throw new Error(invalid);
  }
  if (CFB.find(file, '/EncryptedPackage')) throw new Error(encrypted);
  const word = readStream(file, '/WordDocument');
  const fib = new DataView(word.buffer, word.byteOffset, word.length);
  if (word.length < minFibSize || fib.getUint16(0, true) !== 0xa5ec) throw new Error(invalid);
  if (fib.getUint16(2, true) < 0xc1) {
    throw new Error('此 Word 文档版本过早，请用 Word 或 WPS 另存为 .docx 后重试。');
  }
  const flags = fib.getUint16(10, true);
  if (flags & 0x0100) throw new Error(encrypted);
  const table = readStream(file, flags & 0x0200 ? '/1Table' : '/0Table');

  // FibRgLw97.ccpText excludes headers, footnotes and other document parts.
  const bodyLength = fib.getUint32(76, true);
  const fcClx = fib.getUint32(418, true);
  const lcbClx = fib.getUint32(422, true);
  if (bodyLength > word.length || fcClx + lcbClx > table.length) throw new Error(invalid);
  const clx = new DataView(table.buffer, table.byteOffset + fcClx, lcbClx);

  // Skip optional formatting records (Prc), then read the Pcdt piece table.
  let pos = 0;
  while (pos + 3 <= lcbClx && clx.getUint8(pos) === 1) {
    pos += 3 + clx.getUint16(pos + 1, true);
  }
  if (pos + 9 > lcbClx || clx.getUint8(pos) !== 2) throw new Error(invalid);
  const size = clx.getUint32(pos + 1, true);
  pos += 5;
  // PlcPcd contains n+1 four-byte character positions followed by n eight-byte descriptors.
  const count = (size - 4) / 12;
  if (pos + size !== lcbClx || !Number.isInteger(count) || clx.getUint32(pos, true) !== 0) {
    throw new Error(invalid);
  }
  const descriptors = pos + 4 * (count + 1);
  const ansi = new TextDecoder('windows-1252');
  const unicode = new TextDecoder('utf-16le');
  let text = '';
  let cp = 0;
  for (let i = 0; i < count && cp < bodyLength; i++) {
    const next = Math.min(clx.getUint32(pos + 4 * (i + 1), true), bodyLength);
    const fc = clx.getUint32(descriptors + 8 * i + 2, true);
    const compressed = Boolean(fc & 0x40000000);
    const start = (fc & 0x3fffffff) / (compressed ? 2 : 1);
    const end = start + (next - cp) * (compressed ? 1 : 2);
    if (next <= cp || !Number.isInteger(start) || start < minFibSize || end > word.length) {
      throw new Error(invalid);
    }
    text += (compressed ? ansi : unicode).decode(word.subarray(start, end));
    cp = next;
  }
  if (cp !== bodyLength) throw new Error(invalid);
  return visibleText(text);
}
