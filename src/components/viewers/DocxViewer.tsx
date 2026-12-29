import { Download, FileEdit, Printer } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DocumentStats, OutlineItem } from '../../types/document';
import { computeTextStats, getFileExtension, getFormatDisplayLabel } from '../../utils/formatDetector';
import { buildExportHtml, htmlToMarkdown } from '../../utils/markdownCodec';
import { parseWordDocument } from '../../utils/wordParser';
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
  const [textOnly, setTextOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const ext = getFileExtension(name);
  const label = getFormatDisplayLabel('docx', ext);
  const basename = name.replace(/\.[^.]+$/, '');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setHtml('');
    setTextOnly(false);
    onOutlineChange([]);
    onStatsChange({ label });

    parseWordDocument(binary, ext)
      .then(({ body, textOnly }) => {
        if (cancelled) return;
        const headings = body.querySelectorAll('h1, h2, h3, h4, h5, h6');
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

        const plainText = Array.from(body.childNodes, (node) => node.textContent).join('\n');
        const s = computeTextStats(plainText);
        if (plainText.trim() || body.querySelector('img')) setHtml(body.innerHTML);
        setTextOnly(textOnly);
        onOutlineChange(outline);
        onStatsChange({
          label,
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
  }, [binary, ext, label, onOutlineChange, onStatsChange]);

  useEffect(() => {
    if (!scrollToHeadingId) return;
    const el = document.getElementById(scrollToHeadingId);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [scrollToHeadingId]);

  const handleConvert = () => {
    const md = htmlToMarkdown(html);
    onConvertToMarkdown(basename + '.md', md);
  };

  const handleExportHtml = () => {
    const out = buildExportHtml(name, html);
    triggerBlobDownload(
      new Blob([out], { type: 'text/html;charset=utf-8' }),
      basename + '.html'
    );
  };

  return (
    <div className="pl-viewer-container">
      <div className="pl-subbar">
        <div className="pl-subbar-group">
          <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 500 }}>
            {label} · {textOnly ? '正文预览' : '阅读视图'}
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
          <button type="button" className="pl-pill-btn" onClick={() => window.print()} disabled={!html}>
            <Printer size={13} />
            打印 / PDF
          </button>
        </div>
      </div>

      {error ? (
        <div className="pl-banner is-error">{error}</div>
      ) : loading ? (
        <div className="pl-banner">正在解析文档…</div>
      ) : !html ? (
        <div className="pl-banner">文档中没有可预览的正文或图片。</div>
      ) : (
        <div className="pl-scroll-canvas">
          <div className="pl-page-column">
            <article
              className="pl-prose"
              style={textOnly ? { whiteSpace: 'pre-wrap' } : undefined}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
