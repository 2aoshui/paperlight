import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import './reader.css';

export interface FindRequest { nonce: number; query?: string }

export interface ReaderFindBarProps {
  query: string;
  onQueryChange: (query: string) => void;
  activeIndex: number;
  count: number;
  busy?: boolean;
  onStep: (direction: 1 | -1) => void;
  onClose: () => void;
  nonce?: number;
  placeholder?: string;
  incomplete?: boolean;
}

export function ReaderFindBar({
  query, onQueryChange, activeIndex, count, busy, onStep, onClose, nonce, placeholder, incomplete,
}: ReaderFindBarProps) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, [nonce]);
  return (
    <div className="pl-reader-find" role="search" aria-label="文档查找">
      <Search size={15} />
      <input
        ref={ref}
        type="text"
        aria-label="查找内容"
        placeholder={placeholder ?? '查找全文'}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape' || event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Escape') onClose();
            else if (count) onStep(event.shiftKey ? -1 : 1);
          }
        }}
      />
      <span role="status" className="pl-reader-count">
        {count ? (activeIndex + 1) + ' / ' + count : busy ? '查找中' : query.trim() ? '无匹配' : ''}
        {busy && count > 0 && '…'}
        {incomplete && ' · 部分内容不可读'}
      </span>
      <button type="button" className="pl-icon-btn" title="上一项 (Shift+Enter)" disabled={!count} onClick={() => onStep(-1)}>
        <ChevronUp size={15} />
      </button>
      <button type="button" className="pl-icon-btn" title="下一项 (Enter)" disabled={!count} onClick={() => onStep(1)}>
        <ChevronDown size={15} />
      </button>
      <button type="button" className="pl-icon-btn" title="关闭查找 (Esc)" onClick={onClose}>
        <X size={15} />
      </button>
    </div>
  );
}
