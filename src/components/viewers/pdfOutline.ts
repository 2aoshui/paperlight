import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { OutlineItem } from '../../types/document';

// A tree may mix named destinations, explicit page references and links to
// external documents. Only navigable destinations in this PDF belong here.
export async function pdfBookmarks(doc: PDFDocumentProxy, signal: AbortSignal) {
  const bookmarks = await doc.getOutline();
  const outline: OutlineItem[] = [];
  async function visit(items: typeof bookmarks, level: number) {
    for (const item of items) {
      if (signal.aborted) return;
      let index = -1;
      try {
        const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
        const ref = dest?.[0];
        if (Number.isInteger(ref)) index = ref;
        else if (ref && typeof ref === 'object') index = await doc.getPageIndex(ref);
      } catch { /* A broken bookmark must not hide the rest of the outline. */ }
      const valid = index >= 0 && index < doc.numPages;
      if (valid) {
        outline.push({
          id: 'pl-pdf-mark-' + outline.length,
          text: item.title.trim() || '第 ' + (index + 1) + ' 页',
          level, targetIndex: index + 1,
        });
      }
      if (item.items?.length) await visit(item.items, valid ? level + 1 : level);
    }
  }
  if (bookmarks) await visit(bookmarks, 1);
  return outline;
}
