import { Copy, Search, WrapText } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DocumentStats, OutlineItem } from '../../types/document';
import { computeTextStats } from '../../utils/formatDetector';
import { CodeEditor, type CodeEditorHandle } from './CodeEditor';

interface TextCodeViewerProps {
  readingKey?: string;
  findRequest?: { nonce: number; query?: string; replace?: boolean } | null;
  extension: string;
  content: string;
  onChange: (next: string) => void;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
  onNotify: (msg: string) => void;
}

export function TextCodeViewer({
  readingKey, findRequest,
  extension,
  content,
  onChange,
  onOutlineChange,
  onStatsChange,
  onNotify,
}: TextCodeViewerProps) {
  const [wordWrap, setWordWrap] = useState(true);
  const editorRef = useRef<CodeEditorHandle>(null);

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
            {extension.toUpperCase() || 'TXT'} 编辑器
          </span>
        </div>
        <div className="pl-subbar-group">
          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => editorRef.current?.openFindReplace()}
            title="打开查找与全局替换面板 (Ctrl+F)"
          >
            <Search size={13} />
            查找替换
          </button>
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

      <CodeEditor readingKey={readingKey} findRequest={findRequest}
        ref={editorRef}
        value={content}
        extension={extension}
        wordWrap={wordWrap}
        placeholder="开始输入或直接粘贴文本/代码…"
        onChange={onChange}
      />
    </div>
  );
}
