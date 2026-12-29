import { BookOpen, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DocumentStats, OutlineItem } from '../../types/document';
import { indexEpubTitles, loadEpubChapter, openEpub, readEpubText, type EpubBook } from './epubBook';
import { ReaderFindBar, type FindRequest } from './ReaderFindBar';
import { highlightReaderMatches, readPosition, savePosition } from './readerSearch';
import { usePagedFind } from './usePagedFind';

interface EpubViewerProps {
  binary: Uint8Array;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
  selectedChapterIndex?: number | null;
  scrollNonce?: number;
  readingKey?: string;
  findRequest?: FindRequest | null;
}

export function EpubViewer({
  binary,
  onOutlineChange,
  onStatsChange,
  selectedChapterIndex,
  scrollNonce,
  readingKey,
  findRequest,
}: EpubViewerProps) {
  const [saved] = useState(() => readPosition(readingKey));
  const initialIndex = useRef(selectedChapterIndex ?? saved.page - 1);
  const restoreFraction = useRef(selectedChapterIndex == null ? saved.fraction : 0);
  const [book, setBook] = useState<EpubBook | null>(null);
  const [chapterIdx, setChapterIdx] = useState(0);
  const [page, setPage] = useState<{
    book: EpubBook;
    index: number;
    html: string;
    error?: string;
  } | null>(null);
  const [bookError, setBookError] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const chapters = book?.chapters || [];
  const bookTitle = book?.title;
  const bookAuthor = book?.author;
  const current = page?.book === book && page?.index === chapterIdx ? page : null;
  // Keep the same DOM nodes while search counts update. Replacing innerHTML
  // would invalidate both user selections and the ranges in CSS.highlights.
  const markup = useMemo(() => ({ __html: current?.html ?? '' }), [current]);
  const loading = !book || (chapters.length > 0 && !current);
  const error = bookError || current?.error;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    openEpub(binary, signal).then((result) => {
      if (signal.aborted || !result) return;
      setBook(result);
      setBookError('');
      setChapterIdx(result.chapters[initialIndex.current] ? initialIndex.current : 0);
    }).catch((err) => {
      if (!signal.aborted) setBookError(err instanceof Error ? err.message : 'EPUB 解析失败');
    });
    return () => controller.abort();
  }, [binary]);

  useEffect(() => {
    if (!book || !book.chapters[chapterIdx]) return;
    const controller = new AbortController();
    const { signal } = controller;
    onStatsChange({
      label: `EPUB · ${book.title}`,
      pages: book.chapters.length,
      currentPage: chapterIdx + 1,
    });
    loadEpubChapter(book, chapterIdx, signal).then((html) => {
      if (!signal.aborted && html !== null) setPage({ book, index: chapterIdx, html });
    }).catch((err) => {
      if (!signal.aborted) {
        setPage({ book, index: chapterIdx, html: '', error: err instanceof Error ? err.message : '章节读取失败' });
      }
    });
    return () => controller.abort();
  }, [book, chapterIdx, onStatsChange]);

  // Only begin indexing after the first chapter's render. Changing chapters
  // neither restarts indexing nor waits for the remaining chapter titles.
  const openedBook = page?.book;
  useEffect(() => {
    if (!openedBook) return;
    const controller = new AbortController();
    void indexEpubTitles(openedBook, controller.signal, onOutlineChange);
    return () => controller.abort();
  }, [openedBook, onOutlineChange]);

  const goToChapter = useCallback((index: number) => {
    if (index < 0 || index >= chapters.length) return;
    restoreFraction.current = 0;
    setChapterIdx(index);
    if (Number(scrollRef.current?.dataset.readingPage) === index + 1) {
      scrollRef.current?.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [chapters.length]);

  useLayoutEffect(() => {
    if (selectedChapterIndex == null) return;
    const frame = requestAnimationFrame(() => goToChapter(selectedChapterIndex));
    return () => cancelAnimationFrame(frame);
  }, [selectedChapterIndex, scrollNonce, goToChapter]);

  const getText = useCallback(async (page: number, signal: AbortSignal) =>
    book ? readEpubText(book, page - 1, signal) : '', [book]);
  const navigate = useCallback((page: number) => goToChapter(page - 1), [goToChapter]);
  const find = usePagedFind(findRequest, chapters.length, getText, navigate);
  const match = find.pages.get(chapterIdx + 1);

  useLayoutEffect(() => {
    const root = scrollRef.current;
    if (!current || !root) return;
    const ratio = restoreFraction.current;
    restoreFraction.current = 0;
    root.scrollTo({ top: ratio * (root.scrollHeight - root.clientHeight), behavior: 'instant' });
    let timer: number;
    const persist = () => savePosition(readingKey, {
      page: current.index + 1,
      fraction: root.scrollTop / Math.max(1, root.scrollHeight - root.clientHeight),
    });
    const schedule = () => {
      clearTimeout(timer);
      timer = window.setTimeout(persist, 200);
    };
    persist();
    root.addEventListener('scroll', schedule);
    return () => {
      root.removeEventListener('scroll', schedule);
      clearTimeout(timer);
      persist();
    };
  }, [current, readingKey]);

  useEffect(() => {
    if (articleRef.current && current && match) {
      const active = find.active?.page === match.page ? find.active : undefined;
      return highlightReaderMatches(articleRef.current, match.offsets, active?.localIndex ?? -1, active?.reveal());
    }
  }, [current, match, find.active]);

  return (
    <div className="pl-viewer-container pl-reader-epub">
      <div className="pl-subbar">
        <div className="pl-subbar-group">
          <BookOpen size={14} style={{ color: 'var(--accent)' }} />
          <span style={{ fontSize: 12.5, fontWeight: 600 }}>{bookTitle || 'EPUB 电子书'}</span>
          {bookAuthor && (
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>· {bookAuthor}</span>
          )}
        </div>

        <div className="pl-subbar-group">
          <button type="button" className="pl-pill-btn" onClick={() => find.show()} title="全书查找 (Ctrl+F)">
            <Search size={14} /> 查找
          </button>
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

      {find.bar && <ReaderFindBar {...find.bar} placeholder="全书查找" />}
      {error ? (
        <div className="pl-banner is-error">{error}</div>
      ) : loading ? (
        <div className="pl-banner">正在打开 EPUB 电子书…</div>
      ) : current ? (
        <div ref={scrollRef} className="pl-scroll-canvas" data-reading-page={chapterIdx + 1}>
          <div className="pl-page-column">
            <div className="pl-epub-meta">
              <div className="pl-epub-book-title">{bookTitle}</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                章节 {chapterIdx + 1} / {chapters.length}
                {bookAuthor ? ` · ${bookAuthor}` : ''}
              </div>
            </div>
            <article ref={articleRef} className="pl-prose" dangerouslySetInnerHTML={markup} />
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
