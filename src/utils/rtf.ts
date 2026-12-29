const destinations = new Set([
  '*', 'colortbl', 'stylesheet', 'info', 'generator', 'filetbl', 'revtbl',
  'listtable', 'listoverridetable', 'rsidtbl', 'xmlnstbl', 'datastore',
  'pict', 'nonshppict', 'shppict', 'object', 'objdata', 'shp', 'themedata',
  'header', 'headerf', 'headerl', 'headerr', 'footer', 'footerf', 'footerl', 'footerr',
  'annotation', 'footnote', 'fldinst', 'xe', 'tc',
]);

const symbols: Record<string, string> = {
  par: '\n', line: '\n', page: '\n', sect: '\n', row: '\n', cell: '\t', tab: '\t',
  emdash: '—', endash: '–', bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“',
  rdblquote: '”', '~': '\u00a0', '_': '‑', '\r': '\n', '\n': '\n', '\r\n': '\n',
};

const fontCodePages: Record<number, number> = {
  0: 1252, 128: 932, 129: 949, 134: 936, 136: 950, 161: 1253, 162: 1254,
  163: 1258, 177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250,
};
const encodings: Record<number, string> = {
  932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 65001: 'utf-8',
};

/** Read RTF text locally, including Word's Unicode + ANSI fallback representation. */
export function extractRtfText(binary: Uint8Array): string {
  if (binary[0] === 0xef && binary[1] === 0xbb && binary[2] === 0xbf) binary = binary.subarray(3);
  // A single-byte view keeps token offsets aligned with the original bytes, including \bin data.
  const source = new TextDecoder('windows-1252').decode(binary);
  if (!/^\s*\{\\rtf\d+/i.test(source)) throw new Error('无法识别此 RTF 文档');
  const token = /\\(?:([a-zA-Z]+)(-?\d+)? ?|'([a-fA-F0-9]{2})|(\r\n|[\s\S]))|[{}]|[\r\n]+|[^{}\\\r\n]+/gy;
  token.lastIndex = source.indexOf('{');

  const fonts = new Map<number, number>();
  let defaultFont = 0;
  let state = { skip: false, fontTable: false, hidden: false, font: 0, page: 1252, uc: 1 };
  const stack: (typeof state)[] = [];
  const parts: string[] = [];
  let fallback = 0;
  const bytes: number[] = [];
  let decoder = new TextDecoder('windows-1252');
  let decoderPage = 1252;

  // Adjacent hex escapes may form a single multibyte character (e.g. GBK).
  function flush() {
    if (!bytes.length) return;
    const page = fonts.get(state.font) ?? state.page;
    if (page !== decoderPage) {
      try {
        decoder = new TextDecoder(encodings[page] ?? 'windows-' + page);
      } catch {
        decoder = new TextDecoder('windows-1252');
      }
      decoderPage = page;
    }
    parts.push(decoder.decode(Uint8Array.from(bytes)));
    bytes.length = 0;
  }

  let match: RegExpExecArray | null;
  while ((match = token.exec(source))) {
    const [raw, word, arg, hex, symbol] = match;
    if (raw === '{' || raw === '}') {
      flush();
      fallback = 0;
      if (raw === '{') {
        if (stack.length >= 1024) throw new Error('RTF 文档嵌套层数过多');
        stack.push(state);
        state = { ...state };
      } else {
        state = stack.pop()!;
        if (!stack.length) return parts.join('').replace(/\t\n/g, '\n').trimEnd();
      }
      continue;
    }
    if (raw[0] === '\r' || raw[0] === '\n') continue;
    const key = word?.toLowerCase() ?? symbol;
    const value = Number(arg);
    if (key === 'bin') {
      if (!Number.isInteger(value) || value < 0 || value > source.length - token.lastIndex) {
        throw new Error('RTF 二进制数据损坏');
      }
      token.lastIndex += value;
      continue;
    }
    if (state.skip) continue;
    if (symbol === "'") throw new Error('RTF 字符编码损坏');
    if (!key || key === '\\' || key === '{' || key === '}') {
      if (state.hidden || state.fontTable) continue;
      if (hex || symbol) {
        if (fallback) fallback--;
        else bytes.push(hex ? parseInt(hex, 16) : symbol.charCodeAt(0));
      } else {
        const skip = Math.min(fallback, raw.length);
        fallback -= skip;
        for (let i = match.index + skip; i < token.lastIndex; i++) bytes.push(binary[i]);
      }
      continue;
    }

    flush();
    if (destinations.has(key)) state.skip = true;
    else if (key === 'fonttbl') state.fontTable = true;
    else if (key === 'f') state.font = value;
    else if (state.fontTable) {
      if (key === 'fcharset' && fontCodePages[value]) fonts.set(state.font, fontCodePages[value]);
      if (key === 'cpg') fonts.set(state.font, value);
    } else if (key === 'ansicpg') state.page = value;
    else if (key === 'deff') state.font = defaultFont = value;
    else if (key === 'plain') {
      state.font = defaultFont;
      state.hidden = false;
    } else if (key === 'v') state.hidden = value !== 0;
    else if (key === 'uc' && value >= 0 && value <= 32767) state.uc = value;
    else if (state.hidden) continue;
    else if (key === 'u' && Number.isFinite(value)) {
      parts.push(String.fromCharCode(value));
      fallback = state.uc;
    } else if (Object.hasOwn(symbols, key)) {
      if (fallback) fallback--;
      else parts.push(symbols[key]);
    }
  }
  throw new Error('RTF 文档不完整或已损坏');
}
