import { Code2, Columns2, Eye } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DocumentStats, OutlineItem } from '../../types/document';
import { computeTextStats } from '../../utils/formatDetector';
import { CodeEditor } from './CodeEditor';

interface HtmlViewerProps {
  readingKey?: string;
  findRequest?: { nonce: number; query?: string; replace?: boolean } | null;
  content: string;
  onChange: (next: string) => void;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
}

export function HtmlViewer({
  readingKey, findRequest,
  content,
  onChange,
  onOutlineChange,
  onStatsChange,
}: HtmlViewerProps) {
  const [mode, setMode] = useState<'preview' | 'split' | 'code'>('split');

  useEffect(() => {
    const s = computeTextStats(content);
    onStatsChange({
      label: 'HTML 网页',
      lines: s.lines,
      chars: s.chars,
    });
    onOutlineChange([]);
  }, [content, onOutlineChange, onStatsChange]);

  const [lastFind, setLastFind] = useState(findRequest?.nonce);
  if (lastFind !== findRequest?.nonce) {
    setLastFind(findRequest?.nonce);
    if (findRequest && mode === 'preview') setMode('split');
  }

  return (
    <div className="pl-viewer-container">
      <div className="pl-subbar">
        <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 500 }}>
          HTML 实时沙箱预览
        </span>
        <div className="pl-segmented">
          <button
            type="button"
            className={`pl-segmented-btn ${mode === 'preview' ? 'is-active' : ''}`}
            onClick={() => setMode('preview')}
          >
            <Eye size={13} />
            预览
          </button>
          <button
            type="button"
            className={`pl-segmented-btn ${mode === 'split' ? 'is-active' : ''}`}
            onClick={() => setMode('split')}
          >
            <Columns2 size={13} />
            分屏
          </button>
          <button
            type="button"
            className={`pl-segmented-btn ${mode === 'code' ? 'is-active' : ''}`}
            onClick={() => setMode('code')}
          >
            <Code2 size={13} />
            源码
          </button>
        </div>
      </div>

      <div className="pl-html-split">
        {(mode === 'code' || mode === 'split') && (
          <div className="pl-html-pane">
            <CodeEditor readingKey={readingKey} findRequest={findRequest} value={content} extension="html" onChange={onChange} />
          </div>
        )}
        {(mode === 'preview' || mode === 'split') && (
          <div className="pl-html-pane">
            <iframe
              title="HTML Preview"
              className="pl-html-iframe"
              sandbox="allow-scripts allow-same-origin"
              srcDoc={content}
            />
          </div>
        )}
      </div>
    </div>
  );
}
