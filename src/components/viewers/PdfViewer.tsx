import '../../utils/polyfills';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfjsWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocumentStats, OutlineItem } from '../../types/document';

// Register PDF.js legacy worker handler in-memory for 100% offline WebView2 / Safari / WebKit reliability
(globalThis as unknown as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorker;

interface PdfViewerProps {
  binary: Uint8Array;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
  scrollToPage?: number | null;
}

interface PdfPageCanvasProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
}

function PdfPageCanvas({ pdfDoc, pageNumber, scale }: PdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    pdfDoc.getPage(pageNumber).then((page) => {
      if (cancelled || !canvasRef.current) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderTask = page.render({ canvasContext: ctx, viewport, canvas });
      renderTask.promise.catch(() => {
        // Ignore cancellation errors on rapid zoom
      });
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, pageNumber, scale]);

  return (
    <div id={`pl-pdf-page-${pageNumber}`} className="pl-pdf-page-wrap" data-page={pageNumber}>
      <canvas ref={canvasRef} style={{ display: 'block' }} />
      <span className="pl-pdf-page-label">{pageNumber}</span>
    </div>
  );
}

export function PdfViewer({
  binary,
  onOutlineChange,
  onStatsChange,
  scrollToPage,
}: PdfViewerProps) {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1.25);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const scrollAreaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');

    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    try {
      const dataCopy = new Uint8Array(binary);
      loadingTask = pdfjsLib.getDocument({
        data: dataCopy,
        cMapUrl: '/pdfjs-cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/pdfjs-fonts/',
        useSystemFonts: true,
      });

      loadingTask.promise
        .then((doc) => {
          if (cancelled) return;
          setPdfDoc(doc);
          setNumPages(doc.numPages);
          setCurrentPage(1);
          setLoading(false);

          const outline: OutlineItem[] = Array.from({ length: doc.numPages }, (_, idx) => ({
            id: `pl-pdf-page-${idx + 1}`,
            level: 1,
            text: `第 ${idx + 1} 页`,
            targetIndex: idx + 1,
          }));
          onOutlineChange(outline);
          onStatsChange({
            label: 'PDF 文档',
            pages: doc.numPages,
            currentPage: 1,
          });
        })
        .catch((err) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : 'PDF 加载失败');
          onStatsChange({ label: 'PDF 文档' });
          setLoading(false);
        });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF 初始化失败');
      onStatsChange({ label: 'PDF 文档' });
      setLoading(false);
    }

    return () => {
      cancelled = true;
      loadingTask?.destroy().catch(() => {});
    };
  }, [binary, onOutlineChange, onStatsChange]);

  const jumpToPage = useCallback(
    (pageNum: number) => {
      if (numPages <= 0) return;
      const clamped = Math.max(1, Math.min(numPages, pageNum));
      setCurrentPage(clamped);
      onStatsChange({
        label: 'PDF 文档',
        pages: numPages,
        currentPage: clamped,
      });
      const container = scrollAreaRef.current;
      const el = document.getElementById(`pl-pdf-page-${clamped}`);
      if (container && el) {
        const targetTop = Math.max(0, el.offsetTop - 20);
        container.scrollTo({ top: targetTop, behavior: 'smooth' });
      }
    },
    [numPages, onStatsChange]
  );

  // Sync active page indicator while scrolling through PDF pages
  const handleScroll = useCallback(() => {
    const container = scrollAreaRef.current;
    if (!container || numPages <= 1) return;
    const midpoint = container.scrollTop + container.clientHeight * 0.35;
    const wraps = container.querySelectorAll<HTMLElement>('.pl-pdf-page-wrap');
    let detected = 1;
    wraps.forEach((el) => {
      if (el.offsetTop <= midpoint) {
        detected = Number(el.dataset.page) || detected;
      }
    });
    if (detected !== currentPage) {
      setCurrentPage(detected);
      onStatsChange({
        label: 'PDF 文档',
        pages: numPages,
        currentPage: detected,
      });
    }
  }, [currentPage, numPages, onStatsChange]);

  useEffect(() => {
    if (scrollToPage && scrollToPage >= 1 && scrollToPage <= numPages) {
      jumpToPage(scrollToPage);
    }
  }, [scrollToPage, numPages, jumpToPage]);

  return (
    <div className="pl-viewer-container">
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
          <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', padding: '0 4px' }}>
            {numPages > 0 ? `${currentPage} / ${numPages} 页` : '—'}
          </span>
          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => jumpToPage(currentPage + 1)}
            disabled={currentPage >= numPages}
          >
            下一页
            <ChevronRight size={14} />
          </button>
        </div>

        <div className="pl-subbar-group">
          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => setScale((s) => Math.max(0.6, +(s - 0.15).toFixed(2)))}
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
            onClick={() => setScale((s) => Math.min(2.6, +(s + 0.15).toFixed(2)))}
            title="放大"
          >
            <ZoomIn size={14} />
          </button>
        </div>
      </div>

      {error ? (
        <div className="pl-banner is-error">{error}</div>
      ) : loading || !pdfDoc ? (
        <div className="pl-banner">正在渲染 PDF 页面…</div>
      ) : (
        <div
          ref={scrollAreaRef}
          className="pl-pdf-canvas-area"
          style={{ position: 'relative' }}
          onScroll={handleScroll}
        >
          {Array.from({ length: numPages }, (_, idx) => (
            <PdfPageCanvas
              key={idx + 1}
              pdfDoc={pdfDoc}
              pageNumber={idx + 1}
              scale={scale}
            />
          ))}
        </div>
      )}
    </div>
  );
}
