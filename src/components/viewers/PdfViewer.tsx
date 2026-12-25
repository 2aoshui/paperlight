import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs';
import { useEffect, useRef, useState } from 'react';
import type { DocumentStats, OutlineItem } from '../../types/document';

// Register PDF.js worker handler in-memory for 100% offline reliability across Web & Tauri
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
    <div id={`pl-pdf-page-${pageNumber}`} className="pl-pdf-page-wrap">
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

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');

    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    try {
      const dataCopy = new Uint8Array(binary);
      loadingTask = pdfjsLib.getDocument({ data: dataCopy });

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

  const jumpToPage = (pageNum: number) => {
    const clamped = Math.max(1, Math.min(numPages, pageNum));
    setCurrentPage(clamped);
    onStatsChange({
      label: 'PDF 文档',
      pages: numPages,
      currentPage: clamped,
    });
    const el = document.getElementById(`pl-pdf-page-${clamped}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  useEffect(() => {
    if (scrollToPage && scrollToPage >= 1 && scrollToPage <= numPages) {
      jumpToPage(scrollToPage);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollToPage]);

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
        <div className="pl-pdf-canvas-area">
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
