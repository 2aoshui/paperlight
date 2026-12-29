import type { PaperlightDocument as Doc } from '../../types/document';
import { pathKey, readTauriFileByPath } from '../../services/fileService';
import { getFileExtension, SUPPORTED_EXTENSIONS } from '../../utils/formatDetector';
import { sourceOf, type Source } from './library';

export interface SearchResult {
  source: Source;
  page?: number;
  count: number;
  preview: string;
  nameOnly: boolean;
  query: string;
}

async function* segments(doc: Doc, signal: AbortSignal): AsyncGenerator<string> {
  if (doc.format === 'spreadsheet' && (doc.sheets || doc.binaryContent)) {
    const sheets = doc.sheets ?? (await (await import('../viewers/spreadsheet/xlsxCodec'))
      .parseWorkbookFromInput(doc.extension, doc.binaryContent, doc.textContent)).sheets;
    for (const sheet of sheets) {
      if (signal.aborted) return;
      yield Object.values(sheet.cells).map((cell) => cell.raw).join('\n');
    }
  } else if (doc.textContent !== undefined) {
    yield doc.textContent;
  } else if (doc.binaryContent) {
    const binary = doc.binaryContent;
    if (doc.format === 'pdf') {
      const [pdf, worker] = await Promise.all([
        import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
      ]);
      pdf.GlobalWorkerOptions.workerSrc = worker.default;
      const loader = pdf.getDocument({ data: binary.slice(), cMapUrl: '/pdfjs-cmaps/', cMapPacked: true,
        standardFontDataUrl: '/pdfjs-fonts/' });
      try {
        const book = await loader.promise;
        for (let i = 1; i <= book.numPages && !signal.aborted; i++) {
          const page = await book.getPage(i);
          const { items } = await page.getTextContent();
          page.cleanup();
          yield items.map((item) => 'str' in item ? item.str : '').join('');
        }
      } finally { await loader.destroy(); }
    } else if (doc.format === 'epub') {
      const { openEpub, readEpubText } = await import('../viewers/epubBook');
      const book = await openEpub(binary, signal);
      if (book) for (let i = 0; i < book.chapters.length && !signal.aborted; i++) {
        yield await readEpubText(book, i, signal);
      }
    } else if (doc.format === 'docx') {
      const { parseWordDocument } = await import('../../utils/wordParser');
      yield (await parseWordDocument(binary, doc.extension)).body.textContent ?? '';
    } else if (doc.format === 'presentation') {
      const { parsePresentation } = await import('../../utils/presentationParser');
      const deck = await parsePresentation(binary, doc.extension);
      try {
        for (const slide of deck.slides) {
          if (signal.aborted) return;
          const parts = [slide.title, slide.notes];
          for (const el of slide.elements) {
            if (el.kind === 'shape') parts.push(...el.paragraphs.map((p) => p.runs.map((r) => r.text).join('')));
            if (el.kind === 'table') for (const cell of el.rows.flat()) {
              parts.push(...cell.paragraphs.map((p) => p.runs.map((r) => r.text).join('')));
            }
          }
          yield parts.join('\n');
        }
      } finally { deck.cleanup(); }
    }
  }
}

async function searchDoc(doc: Doc, query: string, signal: AbortSignal): Promise<SearchResult | null> {
  const term = query.toLowerCase();
  let page: number | undefined, count = 0, preview = '', index = 0;
  for await (const text of segments(doc, signal)) {
    if (signal.aborted) return null;
    index++;
    const lower = text.toLowerCase();
    for (let from = lower.indexOf(term); from >= 0; from = lower.indexOf(term, from + term.length)) {
      if (!count) {
        page = index;
        preview = text.slice(Math.max(0, from - 30), from + term.length + 45).replace(/\s+/g, ' ');
      }
      count++;
    }
  }
  if (!count && !doc.name.toLowerCase().includes(term)) return null;
  return { source: sourceOf(doc), query, page, count, preview, nameOnly: !count };
}

export async function searchDocuments(
  docs: Doc[], folder: string | null, query: string, signal: AbortSignal,
  publish: (result: SearchResult) => void,
) {
  const seen = new Set<string>();
  let skipped = 0, scanned = 0;
  const visit = async (path?: string, input?: Doc) => {
    if (path) {
      if (seen.has(pathKey(path))) return;
      seen.add(pathKey(path));
    }
    if (signal.aborted) return;
    try {
      const doc = input && !input.pendingRead ? input : await readTauriFileByPath(path!);
      const result = await searchDoc(doc, query, signal);
      if (result && !signal.aborted) publish(result);
      scanned++;
    } catch { skipped++; }
  };
  for (const doc of docs) {
    if (signal.aborted) break;
    await visit(doc.path, doc);
  }
  if (folder && !signal.aborted) {
    const { readDir, lstat } = await import('@tauri-apps/plugin-fs');
    const queue = [folder];
    while (queue.length && !signal.aborted) {
      const root = queue.shift()!;
      try {
        for (const entry of await readDir(root)) {
          if (signal.aborted) break;
          if (entry.isSymlink || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
          const path = root + (root.includes('\\') ? '\\' : '/') + entry.name;
          if (entry.isDirectory) { queue.push(path); continue; }
          if (!entry.isFile || !SUPPORTED_EXTENSIONS.includes(getFileExtension(entry.name)) || seen.has(pathKey(path))) continue;
          try {
            // Open tabs are always searched. Avoid silently loading giant archives during folder scans.
            if ((await lstat(path)).size > 32 * 1024 * 1024) { skipped++; continue; }
            await visit(path);
          } catch { skipped++; }
        }
      } catch { skipped++; }
    }
  }
  return { scanned, skipped };
}
