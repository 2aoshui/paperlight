import JSZip from 'jszip';
import { BookOpen, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DocumentStats, OutlineItem } from '../../types/document';

interface EpubChapter {
  id: string;
  title: string;
  html: string;
}

interface EpubViewerProps {
  binary: Uint8Array;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
  selectedChapterIndex?: number | null;
}

function resolvePath(baseDir: string, relative: string): string {
  const cleanRel = relative.split('#')[0];
  if (!baseDir) return cleanRel;
  const parts = `${baseDir}/${cleanRel}`.split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

export function EpubViewer({
  binary,
  onOutlineChange,
  onStatsChange,
  selectedChapterIndex,
}: EpubViewerProps) {
  const [bookTitle, setBookTitle] = useState('');
  const [bookAuthor, setBookAuthor] = useState('');
  const [chapters, setChapters] = useState<EpubChapter[]>([]);
  const [chapterIdx, setChapterIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const blobUrls: string[] = [];

    const parseEpub = async () => {
      setLoading(true);
      setError('');
      try {
        const zip = await JSZip.loadAsync(binary);
        const containerXml = await zip.file('META-INF/container.xml')?.async('string');
        if (!containerXml) throw new Error('无效的 EPUB：缺少 META-INF/container.xml');

        const parser = new DOMParser();
        const containerDoc = parser.parseFromString(containerXml, 'application/xml');
        const rootfilePath =
          containerDoc.querySelector('rootfile')?.getAttribute('full-path') || '';
        if (!rootfilePath) throw new Error('无效的 EPUB：找不到 OPF 索引文件');

        const opfDir = rootfilePath.includes('/')
          ? rootfilePath.slice(0, rootfilePath.lastIndexOf('/'))
          : '';
        const opfText = await zip.file(rootfilePath)?.async('string');
        if (!opfText) throw new Error(`找不到 ${rootfilePath}`);

        const opfDoc = parser.parseFromString(opfText, 'application/xml');
        const title =
          opfDoc.querySelector('metadata title, dc\\:title')?.textContent?.trim() || '电子书';
        const author =
          opfDoc.querySelector('metadata creator, dc\\:creator')?.textContent?.trim() || '';

        const manifestMap = new Map<string, { href: string; mediaType: string }>();
        opfDoc.querySelectorAll('manifest item').forEach((item) => {
          const id = item.getAttribute('id');
          const href = item.getAttribute('href');
          const mediaType = item.getAttribute('media-type') || '';
          if (id && href) manifestMap.set(id, { href, mediaType });
        });

        // Build resource blob map for embedded images
        const imageMap = new Map<string, string>();
        for (const [, meta] of manifestMap) {
          if (meta.mediaType.startsWith('image/')) {
            const full = resolvePath(opfDir, meta.href);
            const file = zip.file(full);
            if (file) {
              const bytes = await file.async('uint8array');
              const url = URL.createObjectURL(
                new Blob([new Uint8Array(bytes)], { type: meta.mediaType })
              );
              blobUrls.push(url);
              imageMap.set(full, url);
            }
          }
        }

        const spineIds = Array.from(opfDoc.querySelectorAll('spine itemref'))
          .map((ref) => ref.getAttribute('idref'))
          .filter(Boolean) as string[];

        const loadedChapters: EpubChapter[] = [];
        for (let i = 0; i < spineIds.length; i++) {
          const entry = manifestMap.get(spineIds[i]);
          if (!entry) continue;
          const chapterPath = resolvePath(opfDir, entry.href);
          const chapterDir = chapterPath.includes('/')
            ? chapterPath.slice(0, chapterPath.lastIndexOf('/'))
            : '';
          const rawXhtml = await zip.file(chapterPath)?.async('string');
          if (!rawXhtml) continue;

          const chDoc = parser.parseFromString(rawXhtml, 'text/html');
          // Rewrite relative image src to blob URLs
          chDoc.querySelectorAll('img').forEach((img) => {
            const src = img.getAttribute('src');
            if (!src) return;
            const resolved = resolvePath(chapterDir, src);
            const blobUrl = imageMap.get(resolved);
            if (blobUrl) img.setAttribute('src', blobUrl);
          });

          // Remove embedded scripts for safety
          chDoc.querySelectorAll('script, style').forEach((el) => el.remove());

          const headingText =
            chDoc.querySelector('h1, h2, h3, title')?.textContent?.trim() ||
            `第 ${i + 1} 章`;

          loadedChapters.push({
            id: `epub-ch-${i}`,
            title: headingText,
            html: chDoc.body.innerHTML,
          });
        }

        if (!cancelled) {
          setBookTitle(title);
          setBookAuthor(author);
          setChapters(loadedChapters);
          setChapterIdx(0);
          setLoading(false);

          onOutlineChange(
            loadedChapters.map((c, idx) => ({
              id: c.id,
              level: 1,
              text: c.title,
              targetIndex: idx,
            }))
          );
          onStatsChange({
            label: `EPUB · ${title}`,
            pages: loadedChapters.length,
            currentPage: 1,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'EPUB 解析失败');
          setLoading(false);
        }
      }
    };

    parseEpub();

    return () => {
      cancelled = true;
      blobUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [binary, onOutlineChange, onStatsChange]);

  const goToChapter = (idx: number) => {
    const clamped = Math.max(0, Math.min(chapters.length - 1, idx));
    setChapterIdx(clamped);
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    onStatsChange({
      label: `EPUB · ${bookTitle}`,
      pages: chapters.length,
      currentPage: clamped + 1,
    });
  };

  useEffect(() => {
    if (
      selectedChapterIndex !== null &&
      selectedChapterIndex !== undefined &&
      selectedChapterIndex >= 0 &&
      selectedChapterIndex < chapters.length
    ) {
      goToChapter(selectedChapterIndex);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChapterIndex]);

  const current = chapters[chapterIdx];

  return (
    <div className="pl-viewer-container">
      <div className="pl-subbar">
        <div className="pl-subbar-group">
          <BookOpen size={14} style={{ color: 'var(--accent)' }} />
          <span style={{ fontSize: 12.5, fontWeight: 600 }}>{bookTitle || 'EPUB 电子书'}</span>
          {bookAuthor && (
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>· {bookAuthor}</span>
          )}
        </div>

        <div className="pl-subbar-group">
          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => goToChapter(chapterIdx - 1)}
            disabled={chapterIdx <= 0}
          >
            <ChevronLeft size={14} />
            上一章
          </button>
          <span style={{ fontSize: 12, color: 'var(--text-secondary)', padding: '0 4px' }}>
            {chapters.length > 0 ? `${chapterIdx + 1} / ${chapters.length}` : '—'}
          </span>
          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => goToChapter(chapterIdx + 1)}
            disabled={chapterIdx >= chapters.length - 1}
          >
            下一章
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      {error ? (
        <div className="pl-banner is-error">{error}</div>
      ) : loading ? (
        <div className="pl-banner">正在打开 EPUB 电子书…</div>
      ) : current ? (
        <div ref={scrollRef} className="pl-scroll-canvas">
          <div className="pl-page-column">
            <div className="pl-epub-meta">
              <div className="pl-epub-book-title">{bookTitle}</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                章节 {chapterIdx + 1} / {chapters.length}
                {bookAuthor ? ` · ${bookAuthor}` : ''}
              </div>
            </div>
            <article className="pl-prose" dangerouslySetInnerHTML={{ __html: current.html }} />
            <div className="pl-epub-chapter-nav">
              <button
                type="button"
                className="pl-pill-btn"
                onClick={() => goToChapter(chapterIdx - 1)}
                disabled={chapterIdx <= 0}
              >
                <ChevronLeft size={14} />
                上一章
              </button>
              <button
                type="button"
                className="pl-pill-btn"
                onClick={() => goToChapter(chapterIdx + 1)}
                disabled={chapterIdx >= chapters.length - 1}
              >
                下一章
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="pl-banner">未在该 EPUB 中找到可读章节</div>
      )}
    </div>
  );
}
