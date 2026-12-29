import DOMPurify from 'dompurify';
import JSZip from 'jszip';
import { extractRtfText } from './rtf';

interface WordPreview {
  body: Element;
  textOnly: boolean;
}

const invalidDocument = '无法识别此文档，文件可能已损坏或格式不受支持。请用 Word 或 WPS 另存为 .docx 后重试。';

// Both Mammoth and HTML exported with a .doc suffix can contain untrusted markup.
// Only keep document formatting and embedded images. Never load linked resources.
function htmlPreview(html: string): WordPreview {
  const body = DOMPurify.sanitize(html, {
    RETURN_DOM: true,
    ALLOWED_TAGS: [
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'span', 'br', 'hr', 'a', 'img',
      'strong', 'em', 'b', 'i', 'u', 's', 'del', 'sup', 'sub', 'mark', 'pre', 'code',
      'blockquote', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
    ],
    ALLOWED_ATTR: ['id', 'href', 'src', 'alt', 'title', 'colspan', 'rowspan', 'start'],
    ALLOW_DATA_ATTR: false,
  });
  if (!body) throw new Error(invalidDocument);
  body.querySelectorAll('img').forEach((img) => {
    if (!/^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,/i.test(img.getAttribute('src') || '')) {
      img.replaceWith(img.alt);
    }
  });
  return { body, textOnly: false };
}

function textPreview(text: string): WordPreview {
  const body = document.createElement('div');
  for (const line of text.split(/\r\n?|\n/)) {
    const p = document.createElement('p');
    p.textContent = line;
    body.append(p);
  }
  return { body, textOnly: true };
}

// Read ODF paragraphs and headings. The same plain-text path can recover a
// Word body when a broken style, numbering or relationship part fails conversion.
async function xmlPreview(xml: string, zip?: JSZip): Promise<WordPreview> {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const odt = doc.querySelector('body > text');
  const source = odt ?? doc.querySelector('body');
  if (!source || doc.querySelector('parsererror')) throw new Error(invalidDocument);
  // Some export tools put the entire document in an embedded HTML part.
  // Resolve only the referenced part inside this archive, never an external URL.
  const chunk = source.querySelector('altChunk');
  if (chunk && zip && !source.querySelector('t')) {
    const id = chunk.getAttribute('r:id');
    const rels = await zip.file('word/_rels/document.xml.rels')?.async('string');
    if (id && rels) {
      const relationships = new DOMParser().parseFromString(rels, 'application/xml');
      const relation = Array.from(relationships.querySelectorAll('Relationship')).find(
        (item) => item.getAttribute('Id') === id && item.getAttribute('TargetMode') !== 'External'
      );
      const target = relation?.getAttribute('Target');
      if (target && /\.html?$/i.test(target)) {
        const path = target.startsWith('/') ? target.slice(1) : 'word/' + target;
        const html = await zip.file(path)?.async('string');
        if (html) return htmlPreview(html);
      }
    }
    throw new Error('此文档的正文使用了不支持的嵌入格式，请用 Word 打开并另存为 .docx 后重试。');
  }
  const body = document.createElement('div');
  source.querySelectorAll('tracked-changes, annotation, del, binary-data').forEach((el) => el.remove());
  if (odt) {
    source.querySelectorAll('s, tab, line-break').forEach((el) => {
      const count = Number(el.getAttribute('text:c')) || 1;
      const spaces = ' '.repeat(Math.min(256, Math.max(1, count)));
      el.replaceWith(el.localName === 's' ? spaces : el.localName === 'tab' ? '\t' : '\n');
    });
  }
  source.querySelectorAll(odt ? 'p, h' : 'p').forEach((block) => {
    // A text frame anchored in a paragraph can contain its own paragraphs.
    // Their text is already included when reading the enclosing block.
    if (block.parentElement?.closest('p, h')) return;
    const level = Number(block.getAttribute('text:outline-level')) || 1;
    const tag = block.localName === 'h' ? 'h' + Math.min(6, Math.max(1, Math.floor(level))) : 'p';
    const p = document.createElement(tag);
    if (odt) {
      p.textContent = block.textContent;
    } else {
      block.querySelectorAll('t, tab, br, cr').forEach((run) => {
        p.append(run.localName === 't' ? run.textContent || '' : run.localName === 'tab' ? '\t' : '\n');
      });
    }
    body.append(p);
  });
  return { body, textOnly: true };
}

async function zipPreview(binary: Uint8Array, ext: string): Promise<WordPreview> {
  if (ext !== 'odt' && ext !== 'ott') {
    try {
      const { default: mammoth } = await import('mammoth');
      const { value } = await mammoth.convertToHtml(
        { arrayBuffer: binary.slice().buffer },
        { includeEmbeddedStyleMap: false, externalFileAccess: false }
      );
      if (value.trim()) return htmlPreview(value);
    } catch {
      // Inspect the actual archive below, including ODT saved under a Word suffix.
    }
  }
  const zip = await JSZip.loadAsync(binary).catch(() => null);
  const part = zip?.file('word/document.xml') ?? zip?.file('content.xml');
  if (!zip || !part) throw new Error(invalidDocument);
  const xml = await part.async('string').catch(() => '');
  if (!xml.trimStart().startsWith('<') && zip.file('META-INF/manifest.xml')) {
    throw new Error('无法读取此 OpenDocument 文档，请确认文件未加密且内容完整。');
  }
  return xmlPreview(xml, zip);
}

export async function parseWordDocument(binary: Uint8Array, ext: string): Promise<WordPreview> {
  if (!binary.length) throw new Error('文件为空，没有可读取的内容。');
  // A .doc, .docs or .wps may contain OOXML, an OLE document, RTF or exported HTML.
  if (binary[0] === 0x50 && binary[1] === 0x4b) return zipPreview(binary, ext);
  if (binary[0] === 0xd0 && binary[1] === 0xcf) {
    const { extractLegacyWordText } = await import('./legacyWord');
    return textPreview(extractLegacyWordText(binary));
  }
  const encoding = binary[0] === 0xff && binary[1] === 0xfe ? 'utf-16le'
    : binary[0] === 0xfe && binary[1] === 0xff ? 'utf-16be' : 'utf-8';
  const head = new TextDecoder(encoding).decode(binary.subarray(0, 2048)).trimStart();
  if (/^\{\\rtf\d/i.test(head)) return textPreview(extractRtfText(binary));
  if (/^(?:<\?xml[^>]*>\s*)?<(?:!doctype\s+html|html|head|body|p|table|div)\b/i.test(head)) {
    const charset = head.match(/<meta\b[^>]*\bcharset\s*=\s*["']?\s*([\w.-]+)/i)?.[1];
    const utf8Bom = binary[0] === 0xef && binary[1] === 0xbb && binary[2] === 0xbf;
    let decoder = new TextDecoder(encoding);
    if (charset && encoding === 'utf-8' && !utf8Bom) {
      try {
        decoder = new TextDecoder(charset);
      } catch {
        // Keep UTF-8 if the exporting application specified an unknown charset.
      }
    }
    return htmlPreview(decoder.decode(binary));
  }
  if (head.includes('urn:oasis:names:tc:opendocument:') || head.includes('word/2003/wordml')) {
    return xmlPreview(new TextDecoder(encoding).decode(binary));
  }
  if (ext === 'docs' || ext === 'doc') {
    const text = new TextDecoder(encoding, { fatal: true });
    let content: string;
    try {
      content = text.decode(binary);
    } catch {
      throw new Error(invalidDocument);
    }
    if (!/(?!\s)\p{Cc}/u.test(content)) return textPreview(content);
  }
  throw new Error(invalidDocument);
}
