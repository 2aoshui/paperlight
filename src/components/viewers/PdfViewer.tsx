import '../../utils/polyfills';
import { ChevronLeft, ChevronRight, Search, ZoomIn, ZoomOut } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import type { DocumentStats, OutlineItem } from '../../types/document';
import { ReaderFindBar, type FindRequest } from './ReaderFindBar';
import { highlightReaderMatches, readPosition, savePosition } from './readerSearch';
import { usePagedFind, type ActiveHit, type MatchPage } from './usePagedFind';
import { pdfBookmarks } from './pdfOutline';

// Resolve locally in both Tauri and the browser. PDF.js can fall back to the same
// module on the main thread when the WebView does not support module workers.
pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

type PdfPrint = (() => Promise<void>) | null;

interface PdfViewerProps {
  binary: Uint8Array;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
  scrollToPage?: number | null;
  scrollNonce?: number;
  readingKey?: string;
  findRequest?: FindRequest | null;
  printRef: Ref<PdfPrint>;
}

interface Size { width: number; height: number }

interface PdfPageProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  estimate: Size;
  near: boolean;
  match?: MatchPage;
  active?: ActiveHit;
}

function paint(page: pdfjsLib.PDFPageProxy, canvas: HTMLCanvasElement, scale: number, density: number) {
  const viewport = page.getViewport({ scale });
  const ratio = Math.min(density, Math.sqrt(16_000_000 / (viewport.width * viewport.height)));
  canvas.width = Math.floor(viewport.width * ratio);
  canvas.height = Math.floor(viewport.height * ratio);
  return page.render({
    canvas, viewport,
    transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
  });
}

const PdfPage = memo(function PdfPage({ pdfDoc, pageNumber, near, scale, estimate, match, active }: PdfPageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [revision, setRevision] = useState(0);
  const [size, setSize] = useState(estimate);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!near || !canvas) return;
    let cancelled = false;
    let task: pdfjsLib.RenderTask | undefined;
    let layer: pdfjsLib.TextLayer | undefined;
    let page: pdfjsLib.PDFPageProxy | undefined;
    void pdfDoc.getPage(pageNumber).then((loaded) => {
      if (cancelled) return;
      page = loaded;
      const { width, height } = page.getViewport({ scale: 1 });
      setSize((s) => s.width === width && s.height === height ? s : { width, height });
      setFailed(false);
      task = paint(page, canvas, scale, Math.min(window.devicePixelRatio || 1, 2));
      const container = layerRef.current;
      const renderText = async () => {
        if (!container) return;
        container.style.setProperty('--total-scale-factor', String(scale * loaded.userUnit));
        layer = new pdfjsLib.TextLayer({
          container, viewport: loaded.getViewport({ scale }),
          textContentSource: loaded.streamTextContent(),
        });
        await layer.render();
        if (!cancelled) {
          container.dataset.ready = 'true';
          setRevision((v) => v + 1);
        }
      };
      void renderText().catch(() => { /* Image-only or inaccessible text must not hide the canvas. */ });
      return task.promise;
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      layer?.cancel();
      task?.cancel();
      canvas.width = canvas.height = 0;
      page?.cleanup();
    };
  }, [near, pdfDoc, pageNumber, scale]);

  useEffect(() => {
    const root = layerRef.current;
    if (root?.dataset.ready && match) {
      return highlightReaderMatches(root, match.offsets, active?.localIndex ?? -1, active?.reveal());
    }
  }, [revision, match, active, near, scale]);

  return (
    <div id={`pl-pdf-page-${pageNumber}`} className="pl-pdf-page-wrap" data-page={pageNumber}
      style={{ width: Math.floor(size.width * scale), height: Math.floor(size.height * scale) }}>
      {near && <canvas ref={canvasRef} style={{ display: 'block', width: '100%', height: '100%' }} />}
      {near && <div key={scale} ref={layerRef} className="textLayer" />}
      {failed && <span style={{ position: 'absolute', top: 20, left: 20 }}>此页渲染失败</span>}
      <span className="pl-pdf-page-label">{pageNumber}</span>
    </div>
  );
});

export function PdfViewer({
  binary,
  onOutlineChange,
  onStatsChange,
  scrollToPage,
  scrollNonce,
  readingKey,
  findRequest,
  printRef,
}: PdfViewerProps) {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const numPages = pdfDoc?.numPages ?? 0;
  const [estimate, setEstimate] = useState<Size>({ width: 595, height: 842 });
  const [saved] = useState(() => readPosition(readingKey));
  const initial = useRef({ page: scrollToPage ?? saved.page, fraction: scrollToPage ? 0 : saved.fraction });
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(saved.scale);
  const [mode, setMode] = useState(saved.mode);
  const [editingPage, setEditingPage] = useState(false);
  const [near, setNear] = useState(() => new Set([1, 2]));
  const [error, setError] = useState('');
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const printHost = useRef<HTMLDivElement>(null);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const loadingTask = pdfjsLib.getDocument({
      data: binary.slice(), cMapUrl: '/pdfjs-cmaps/', cMapPacked: true,
      standardFontDataUrl: '/pdfjs-fonts/', useSystemFonts: true,
    });
    void loadingTask.promise.then(async (doc) => {
      const first = await doc.getPage(1);
      if (cancelled) return;
      const { width, height } = first.getViewport({ scale: 1 });
      setEstimate({ width, height });
      const target = Math.min(doc.numPages, Math.max(1, initial.current.page));
      setNear(new Set([target]));
      setCurrentPage(target);
      setPdfDoc(doc);
      onOutlineChange(Array.from({ length: doc.numPages }, (_, idx) => ({
        id: `pl-pdf-page-${idx + 1}`, level: 1, text: `第 ${idx + 1} 页`, targetIndex: idx + 1,
      })));
      void pdfBookmarks(doc, controller.signal).then((bookmarks) => {
        if (!cancelled && bookmarks.length) onOutlineChange(bookmarks);
      }).catch(() => { /* Retain the page list when bookmarks cannot be resolved. */ });
    }).catch((err) => {
      if (!cancelled) setError(err instanceof Error ? err.message : 'PDF 加载失败');
    });
    return () => {
      cancelled = true;
      controller.abort();
      loadingTask.destroy().catch(() => {});
    };
  }, [binary, onOutlineChange]);

  useEffect(() => {
    if (numPages) onStatsChange({ label: 'PDF 文档', pages: numPages, currentPage });
  }, [currentPage, numPages, onStatsChange]);

  useEffect(() => {
    const root = scrollAreaRef.current;
    if (!root) return;
    const observer = new IntersectionObserver((entries) => {
      setNear((previous) => {
        const next = new Set(previous);
        for (const entry of entries) {
          const number = Number((entry.target as HTMLElement).dataset.page);
          if (entry.isIntersecting) next.add(number);
          else next.delete(number);
        }
        return next;
      });
    }, { root, rootMargin: '850px 0px' });
    for (const child of Array.from(root.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [pdfDoc]);

  const jumpToPage = useCallback((page: number) => {
    const root = scrollAreaRef.current;
    const el = root?.children[page - 1] as HTMLElement | undefined;
    if (!root || !el) return;
    root.scrollTop = Math.max(0, el.offsetTop - 20);
    setCurrentPage(page);
  }, []);

  const getText = useCallback(async (number: number, signal: AbortSignal) => {
    if (!pdfDoc) return '';
    const page = await pdfDoc.getPage(number);
    if (signal.aborted) return '';
    const text = await page.getTextContent();
    return text.items.map((item) => 'str' in item ? item.str : '').join('');
  }, [pdfDoc]);
  const find = usePagedFind(findRequest, numPages, getText, jumpToPage);

  useLayoutEffect(() => {
    const root = scrollAreaRef.current;
    if (!pdfDoc || !root) return;
    const page = Math.max(1, Math.min(pdfDoc.numPages, initial.current.page));
    const el = root.children[page - 1] as HTMLElement;
    root.scrollTop = page === 1 && !initial.current.fraction ? 0 :
      el.offsetTop + initial.current.fraction * el.offsetHeight - 20;
  }, [pdfDoc]);

  // Flush only the most recent position on exit. During a page jump or a
  // scale change, the old effect's coordinates already belong to a new layout.
  const saveOnExit = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => saveOnExit.current?.(), []);
  useLayoutEffect(() => {
    const root = scrollAreaRef.current;
    if (!root || !readingKey) return;
    let timer: number;
    const persist = () => {
      const el = root.children[currentPage - 1] as HTMLElement;
      if (!el) return;
      const fraction = (root.scrollTop - el.offsetTop + 20) / Math.max(1, el.offsetHeight);
      savePosition(readingKey, { page: currentPage, fraction, scale, mode });
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = window.setTimeout(persist, 220);
    };
    saveOnExit.current = persist;
    schedule();
    root.addEventListener('scroll', schedule);
    return () => {
      root.removeEventListener('scroll', schedule);
      clearTimeout(timer);
    };
  }, [pdfDoc, currentPage, scale, mode, readingKey]);

  const handleScroll = useCallback(() => {
    const root = scrollAreaRef.current;
    if (!root || !numPages) return;
    const midpoint = root.scrollTop + root.clientHeight * 0.35;
    let lo = 0, hi = numPages;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if ((root.children[mid] as HTMLElement).offsetTop <= midpoint) lo = mid;
      else hi = mid;
    }
    const atEnd = root.scrollTop > 0 && root.scrollTop + root.clientHeight >= root.scrollHeight - 1;
    setCurrentPage(atEnd ? numPages : lo + 1);
  }, [numPages]);

  useEffect(() => {
    if (scrollToPage && scrollToPage <= numPages) jumpToPage(scrollToPage);
  }, [scrollToPage, scrollNonce, numPages, jumpToPage]);

  const anchor = useRef<{ page: number; fraction: number } | null>(null);
  const resize = useCallback((target: number) => {
    const root = scrollAreaRef.current;
    const el = root?.children[currentPage - 1] as HTMLElement | undefined;
    if (!root || !el) return;
    anchor.current = { page: currentPage, fraction: (root.scrollTop - el.offsetTop) / el.offsetHeight };
    setScale(target);
  }, [currentPage]);

  const zoom = (delta: number) => {
    setMode('manual');
    resize(Math.max(0.1, Math.min(5, +(scale + delta).toFixed(2))));
  };
  useEffect(() => {
    const root = scrollAreaRef.current;
    if (!pdfDoc || !root || mode === 'manual') return;
    let cancelled = false;
    let observer: ResizeObserver | undefined;
    void pdfDoc.getPage(currentPage).then((page) => {
      if (cancelled) return;
      const size = page.getViewport({ scale: 1 });
      const fit = () => {
        if (!root.clientWidth || !root.clientHeight) return;
        const width = (root.clientWidth - 42) / size.width;
        const height = (root.clientHeight - 48) / size.height;
        resize(Math.max(0.01, mode === 'width' ? width : Math.min(width, height)));
      };
      fit();
      observer = new ResizeObserver(fit);
      observer.observe(root);
    }).catch(() => { /* Retain the last usable zoom. */ });
    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, [pdfDoc, currentPage, mode, resize]);
  useLayoutEffect(() => {
    const root = scrollAreaRef.current;
    if (!anchor.current || !root) return;
    const el = root.children[anchor.current.page - 1] as HTMLElement;
    root.scrollTop = el.offsetTop + el.offsetHeight * anchor.current.fraction;
    anchor.current = null;
  }, [scale]);

  // Typing in the search box or scrolling within the same viewport should
  // not recreate thousands of offscreen page placeholders.
  const { pages: matches, active } = find;
  const pages = useMemo(() => pdfDoc && Array.from({ length: numPages }, (_, idx) => (
    <PdfPage
      estimate={estimate}
      near={near.has(idx + 1)}
      key={idx + 1}
      match={near.has(idx + 1) ? matches.get(idx + 1) : undefined}
      active={active?.page === idx + 1 ? active : undefined}
      pdfDoc={pdfDoc}
      pageNumber={idx + 1}
      scale={scale}
    />
  )), [numPages, pdfDoc, estimate, near, matches, active, scale]);

  // Printing has its own full-document pass, independent of the on-screen window.
  const releasePrint = useRef<(() => void) | null>(null);
  useEffect(() => () => releasePrint.current?.(), []);
  useImperativeHandle<PdfPrint, PdfPrint>(printRef, () => !pdfDoc ? null : async () => {
    const host = printHost.current;
    if (!host || releasePrint.current) return;
    let timer: number | undefined;
    const release = () => {
      window.removeEventListener('afterprint', release);
      window.clearTimeout(timer);
      host.replaceChildren();
      releasePrint.current = null;
      if (host.isConnected) setPrinting(false);
    };
    releasePrint.current = release;
    setPrinting(true);
    try {
      for (let number = 1; number <= pdfDoc.numPages; number++) {
        if (!host.isConnected) return;
        const page = await pdfDoc.getPage(number);
        const canvas = document.createElement('canvas');
        await paint(page, canvas, 1.35, 1).promise;
        host.appendChild(canvas);
        page.cleanup();
      }
      if (!host.isConnected) return;
      // WebViews may return before the system print dialog snapshots the DOM.
      window.addEventListener('afterprint', release, { once: true });
      timer = window.setTimeout(release, 120_000);
      window.print();
    } catch (error) {
      release();
      if (host.isConnected) throw error;
    }
  }, [pdfDoc]);

  return (
    <div className="pl-viewer-container pl-reader-pdf">
      <div className="pl-subbar">
        <div className="pl-subbar-group">
          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => jumpToPage(currentPage - 1)}
            disabled={currentPage <= 1}
          >
            <ChevronLeft size={14} />
            上一页
          </button>
          {editingPage ? (
            <input className="pl-reader-jump" type="number" min={1} max={numPages}
              aria-label="跳转页码" defaultValue={currentPage} autoFocus
              onFocus={(e) => e.currentTarget.select()}
              onBlur={() => setEditingPage(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (e.currentTarget.reportValidity() && e.currentTarget.value) {
                    jumpToPage(e.currentTarget.valueAsNumber);
                    setEditingPage(false);
                  } else e.currentTarget.select();
                } else if (e.key === 'Escape') setEditingPage(false);
              }}
            />
          ) : (
            <button type="button" className="pl-pill-btn" title="输入页码" disabled={!numPages}
              onClick={() => setEditingPage(true)}>
              {numPages > 0 ? `${currentPage} / ${numPages} 页` : '—'}
            </button>
          )}
          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => jumpToPage(currentPage + 1)}
            disabled={currentPage >= numPages}
          >
            下一页
            <ChevronRight size={14} />
          </button>
          <button type="button" className="pl-pill-btn" onClick={() => find.show()} title="全文查找 (Ctrl+F)">
            <Search size={14} /> 查找
          </button>
        </div>

        <div className="pl-subbar-group">
          <button type="button" className={`pl-pill-btn ${mode === 'width' ? 'is-active' : ''}`}
            onClick={() => setMode('width')}>适合宽度</button>
          <button type="button" className={`pl-pill-btn ${mode === 'page' ? 'is-active' : ''}`}
            onClick={() => {
              jumpToPage(currentPage);
              setMode('page');
            }}>适合页面</button>
          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => zoom(-0.15)}
            title="缩小"
          >
            <ZoomOut size={14} />
          </button>
          <span style={{ fontSize: 12, color: 'var(--text-secondary)', minWidth: 44, textAlign: 'center' }}>
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => zoom(0.15)}
            title="放大"
          >
            <ZoomIn size={14} />
          </button>
        </div>
      </div>

      {find.bar && <ReaderFindBar {...find.bar} placeholder="查找 PDF 文本" />}
      <div ref={printHost} className="pl-pdf-print" />
      {printing && <div role="status" className="pl-banner">正在准备全部页面…</div>}
      {error ? (
        <div className="pl-banner is-error">{error}</div>
      ) : !pdfDoc ? (
        <div className="pl-banner">正在渲染 PDF 页面…</div>
      ) : (
        <div
          ref={scrollAreaRef}
          data-reading-page={currentPage}
          className="pl-pdf-canvas-area"
          style={{ position: 'relative' }}
          onScroll={handleScroll}
        >
          {pages}
        </div>
      )}
    </div>
  );
}
