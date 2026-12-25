import { Download, FileEdit, Printer } from 'lucide-react';
import mammoth from 'mammoth';
import { useEffect, useState } from 'react';
import type { DocumentStats, OutlineItem } from '../../types/document';
import { computeTextStats } from '../../utils/formatDetector';
import { buildExportHtml, htmlToMarkdown } from '../../utils/markdownCodec';
import { triggerBlobDownload } from '../../services/fileService';

interface DocxViewerProps {
  name: string;
  binary: Uint8Array;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
  onConvertToMarkdown: (title: string, markdown: string) => void;
  scrollToHeadingId?: string | null;
}

export function DocxViewer({
  name,
  binary,
  onOutlineChange,
  onStatsChange,
  onConvertToMarkdown,
  scrollToHeadingId,
}: DocxViewerProps) {
  const [html, setHtml] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');

    const arrayBuffer = binary.buffer.slice(
      binary.byteOffset,
      binary.byteOffset + binary.byteLength
    ) as ArrayBuffer;

    mammoth
      .convertToHtml({ arrayBuffer })
      .then((result) => {
        if (cancelled) return;
        const parser = new DOMParser();
        const parsed = parser.parseFromString(result.value, 'text/html');
        const headings = parsed.querySelectorAll('h1, h2, h3, h4');
        const outline: OutlineItem[] = [];
        headings.forEach((h, idx) => {
          const text = (h.textContent || '').trim();
          if (!text) return;
          const hid = `pl-docx-h-${idx}`;
          h.setAttribute('id', hid);
          outline.push({
            id: hid,
            level: Number(h.tagName.slice(1)),
            text,
          });
        });

        const plainText = parsed.body.textContent || '';
        const s = computeTextStats(plainText);
        setHtml(parsed.body.innerHTML);
        onOutlineChange(outline);
        onStatsChange({
          label: 'Word (.docx)',
          words: s.words,
          chars: s.chars,
          readingMinutes: s.readingMinutes,
        });
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '无法解析此 Word 文档');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [binary, onOutlineChange, onStatsChange]);

  useEffect(() => {
    if (!scrollToHeadingId) return;
    const el = document.getElementById(scrollToHeadingId);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [scrollToHeadingId]);

  const handleConvert = () => {
    const md = htmlToMarkdown(html);
    const mdName = name.replace(/\.docx$/i, '') + '.md';
    onConvertToMarkdown(mdName, md);
  };

  const handleExportHtml = () => {
    const out = buildExportHtml(name, html);
    triggerBlobDownload(
      new Blob([out], { type: 'text/html;charset=utf-8' }),
      name.replace(/\.docx$/i, '') + '.html'
    );
  };

  return (
    <div className="pl-viewer-container">
      <div className="pl-subbar">
        <div className="pl-subbar-group">
          <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 500 }}>
            Word 文档阅读视图
          </span>
        </div>
        <div className="pl-subbar-group">
          <button type="button" className="pl-pill-btn is-primary" onClick={handleConvert} disabled={!html}>
            <FileEdit size={13} />
            转为 Markdown 编辑
          </button>
          <button type="button" className="pl-pill-btn" onClick={handleExportHtml} disabled={!html}>
            <Download size={13} />
            导出 HTML
          </button>
          <button type="button" className="pl-pill-btn" onClick={() => window.print()}>
            <Printer size={13} />
            打印 / PDF
          </button>
        </div>
      </div>

      {error ? (
        <div className="pl-banner is-error">{error}</div>
      ) : loading ? (
        <div className="pl-banner">正在解析 Word 文档…</div>
      ) : (
        <div className="pl-scroll-canvas">
          <div className="pl-page-column">
            <article className="pl-prose" dangerouslySetInnerHTML={{ __html: html }} />
          </div>
        </div>
      )}
    </div>
  );
}
