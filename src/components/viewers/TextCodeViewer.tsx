import { Copy, WrapText } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DocumentStats, OutlineItem } from '../../types/document';
import { computeTextStats } from '../../utils/formatDetector';
import { CodeEditor } from './CodeEditor';

interface TextCodeViewerProps {
  extension: string;
  content: string;
  onChange: (next: string) => void;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
  onNotify: (msg: string) => void;
}

export function TextCodeViewer({
  extension,
  content,
  onChange,
  onOutlineChange,
  onStatsChange,
  onNotify,
}: TextCodeViewerProps) {
  const [wordWrap, setWordWrap] = useState(true);

  useEffect(() => {
    const s = computeTextStats(content);
    onStatsChange({
      label: extension ? `${extension.toUpperCase()} 文件` : '纯文本',
      words: s.words,
      chars: s.chars,
      lines: s.lines,
    });
    onOutlineChange([]);
  }, [content, extension, onOutlineChange, onStatsChange]);

  return (
    <div className="pl-viewer-container">
      <div className="pl-subbar">
        <div className="pl-subbar-group">
          <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 500 }}>
            {extension.toUpperCase() || 'TXT'} 编辑器 · 支持 Ctrl+F 查找替换
          </span>
        </div>
        <div className="pl-subbar-group">
          <button
            type="button"
            className={`pl-pill-btn ${wordWrap ? 'is-active' : ''}`}
            onClick={() => setWordWrap((v) => !v)}
          >
            <WrapText size={13} />
            自动换行
          </button>
          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => {
              navigator.clipboard?.writeText(content);
              onNotify('已复制全部内容');
            }}
          >
            <Copy size={13} />
            复制全文
          </button>
        </div>
      </div>

      <CodeEditor value={content} extension={extension} wordWrap={wordWrap} onChange={onChange} />
    </div>
  );
}
