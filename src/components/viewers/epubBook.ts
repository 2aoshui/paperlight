import DOMPurify from 'dompurify';
import JSZip from 'jszip';
import type { OutlineItem } from '../../types/document';

interface EpubChapter {
  path: string;
  title: string;
}

export interface EpubBook {
  title: string;
  author: string;
  zip: JSZip;
  chapters: EpubChapter[];
  images: Map<string, string>;
}

function resolvePath(base: string, href: string) {
  const parts = base.split('/').slice(0, -1);
  for (const part of href.split('#')[0].split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

// Opening a book reads only its package and spine. No image or chapter is
// decompressed here, so the reader can start on any chapter immediately.
export async function openEpub(binary: Uint8Array, signal: AbortSignal): Promise<EpubBook | null> {
  const zip = await JSZip.loadAsync(binary);
  if (signal.aborted) return null;
  const container = await zip.file('META-INF/container.xml')?.async('string');
  if (signal.aborted) return null;
  if (!container) throw new Error('无效的 EPUB：缺少 META-INF/container.xml');
  const parser = new DOMParser();
  const root = parser.parseFromString(container, 'application/xml')
    .querySelector('rootfile')?.getAttribute('full-path');
  if (!root) throw new Error('无效的 EPUB：找不到 OPF 索引文件');
  const xml = await zip.file(root)?.async('string');
  if (signal.aborted) return null;
  if (!xml) throw new Error('找不到 ' + root);

  const opf = parser.parseFromString(xml, 'application/xml');
  const title = opf.querySelector('metadata title, dc\\:title')?.textContent?.trim() || '电子书';
  const author = opf.querySelector('metadata creator, dc\\:creator')?.textContent?.trim() || '';
  const manifest = new Map<string, string>();
  const images = new Map<string, string>();
  opf.querySelectorAll('manifest item').forEach((item) => {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (!id || !href) return;
    const path = resolvePath(root, href);
    manifest.set(id, path);
    const type = item.getAttribute('media-type');
    if (type?.startsWith('image/')) images.set(path, type);
  });

  const chapters: EpubChapter[] = [];
  opf.querySelectorAll('spine itemref').forEach((ref) => {
    const path = manifest.get(ref.getAttribute('idref') || '');
    if (path && zip.file(path)) chapters.push({ path, title: '' });
  });
  return { title, author, zip, images, chapters };
}

async function readChapter(book: EpubBook, chapter: EpubChapter, signal: AbortSignal) {
  const html = await book.zip.file(chapter.path)?.async('string');
  if (!html || signal.aborted) return null;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style').forEach((el) => el.remove());
  // Sanitize before indexing as well as rendering so character offsets agree.
  // Package image paths are resolved to reader-owned blob URLs afterwards.
  if (DOMPurify.isSupported) {
    DOMPurify.sanitize(doc.body, {
      IN_PLACE: true,
      FORBID_TAGS: ['style', 'link', 'meta', 'iframe', 'object', 'embed', 'form'],
      FORBID_ATTR: ['style', 'srcset'],
    });
  }
  chapter.title = doc.querySelector('h1, h2, h3, title')?.textContent?.trim() || '';
  return doc;
}

export async function readEpubText(book: EpubBook, index: number, signal: AbortSignal) {
  const doc = await readChapter(book, book.chapters[index], signal);
  return doc?.body.textContent ?? '';
}

// Keep chapter headings in the outline without keeping the whole book's HTML.
// Start after the first chapter is available, and yield between small batches.
export async function indexEpubTitles(book: EpubBook, signal: AbortSignal, publish: (items: OutlineItem[]) => void) {
  if (signal.aborted) return;
  function emit() {
    publish(book.chapters.map((chapter, idx) => ({
      id: 'epub-ch-' + idx,
      text: chapter.title || '第 ' + (idx + 1) + ' 章',
      level: 1,
      targetIndex: idx,
    })));
  }

  emit();
  // Cap complete sidebar rebuilds even for books with thousands of entries.
  const publishEvery = Math.max(12, Math.ceil(book.chapters.length / 12));
  for (let i = 0; i < book.chapters.length; i++) {
    if (i % 12 === 0) {
      await new Promise((resolve) => setTimeout(resolve, 16));
      if (signal.aborted) return;
    }
    if (i > 0 && i % publishEvery === 0) emit();
    const chapter = book.chapters[i];
    if (!chapter.title) {
      // A damaged chapter should not prevent navigation to the others.
      await readChapter(book, chapter, signal).catch(() => null);
      if (signal.aborted) return;
    }
  }
  emit();
}

// Blob URLs belong to the current chapter only. JSZip inflation can't be
// interrupted, so check the signal again before allocating each URL.
export async function loadEpubChapter(book: EpubBook, index: number, signal: AbortSignal) {
  const chapter = book.chapters[index];
  const doc = await readChapter(book, chapter, signal);
  if (signal.aborted) return null;
  if (!doc) throw new Error('章节内容为空。');

  const urls = new Map<string, string>();
  const release = () => {
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls.clear();
  };
  signal.addEventListener('abort', release, { once: true });
  try {
    for (const img of Array.from(doc.querySelectorAll('img[src]'))) {
      const path = resolvePath(chapter.path, img.getAttribute('src') || '');
      const type = book.images.get(path);
      if (!type) continue;
      let url = urls.get(path);
      if (!url) {
        const data = await book.zip.file(path)?.async('arraybuffer');
        if (signal.aborted) return null;
        if (!data) continue;
        url = URL.createObjectURL(new Blob([data], { type }));
        urls.set(path, url);
      }
      img.setAttribute('src', url);
    }
    return doc.body.innerHTML;
  } catch (err) {
    release();
    throw err;
  }
}
