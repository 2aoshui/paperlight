import { Download, FileEdit, Printer } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ReaderFindBar, type FindRequest } from './ReaderFindBar';
import { findOffsets, highlightReaderMatches } from './readerSearch';
import type { DocumentStats, OutlineItem } from '../../types/document';
import { computeTextStats, getFileExtension, getFormatDisplayLabel } from '../../utils/formatDetector';
import { buildExportHtml, htmlToMarkdown } from '../../utils/markdownCodec';
import { parseWordDocument } from '../../utils/wordParser';
import { triggerBlobDownload } from '../../services/fileService';

interface DocxViewerProps {
  readingKey?: string;
  findRequest?: FindRequest | null;
  name: string;
  binary: Uint8Array;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
  onConvertToMarkdown: (title: string, markdown: string) => void;
  scrollToHeadingId?: string | null;
  scrollNonce?: number;
}

export function DocxViewer({
  name, readingKey, findRequest,
  binary,
  onOutlineChange,
  onStatsChange,
  onConvertToMarkdown,
  scrollToHeadingId,
  scrollNonce,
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
  }, [scrollToHeadingId, scrollNonce]);

  const area = useRef<HTMLDivElement>(null);
  const article = useRef<HTMLElement>(null);
  const [closed, setClosed] = useState<number>();
  const [search, setSearch] = useState({ term: '', index: 0, nonce: -1 });
  const visible = !!findRequest && closed !== findRequest.nonce;
  const query = search.nonce === findRequest?.nonce ? search.term : findRequest?.query ?? search.term;
  const hits = useMemo(() => visible && html ? findOffsets(
    new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '', query
  ) : [], [html, visible, query]);
  const index = search.nonce === findRequest?.nonce ? search.index : 0;
  const update = (term: string, i: number) => setSearch({ term, index: i, nonce: findRequest?.nonce ?? -1 });

  useEffect(() => {
    const root = area.current;
    if (!root || !readingKey || !html) return;
    const key = 'pl_word_position:' + readingKey;
    root.scrollTo({ top: Number(localStorage.getItem(key)) || 0, behavior: 'instant' });
    const save = () => localStorage.setItem(key, String(root.scrollTop));
    root.addEventListener('scrollend', save);
    window.addEventListener('pagehide', save);
    return () => {
      root.removeEventListener('scrollend', save);
      window.removeEventListener('pagehide', save);
      save();
    };
  }, [readingKey, html]);
  useEffect(() => {
    if (article.current && hits.length) return highlightReaderMatches(article.current, hits, index);
  }, [hits, index, findRequest]);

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
      {visible && <ReaderFindBar query={query} onQueryChange={(q) => update(q, 0)}
        activeIndex={index} count={hits.length} nonce={findRequest.nonce}
        onStep={(n) => hits.length && update(query, (index + n + hits.length) % hits.length)}
        onClose={() => setClosed(findRequest.nonce)} />}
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
        <div ref={area} className="pl-scroll-canvas" data-reading-page="1">
          <div className="pl-page-column">
            <article ref={article}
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
