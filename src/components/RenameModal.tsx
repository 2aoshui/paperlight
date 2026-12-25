import { FileEdit, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface RenameModalProps {
  open: boolean;
  currentName: string;
  isDiskFile: boolean;
  onCancel: () => void;
  onConfirm: (nextName: string) => void;
}

export function RenameModal({
  open,
  currentName,
  isDiskFile,
  onCancel,
  onConfirm,
}: RenameModalProps) {
  const [value, setValue] = useState(currentName);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setValue(currentName);
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      const dotIdx = currentName.lastIndexOf('.');
      if (dotIdx > 0) {
        input.setSelectionRange(0, dotIdx);
      } else {
        input.select();
      }
    });
  }, [open, currentName]);

  if (!open) return null;

  const submit = () => {
    const trimmed = value.trim().replace(/[\\/]/g, '');
    if (!trimmed) return;
    onConfirm(trimmed);
  };

  return (
    <div className="pl-modal-backdrop" onClick={onCancel}>
      <div className="pl-dialog-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pl-update-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
            <FileEdit size={16} style={{ color: 'var(--accent)' }} />
            <span>重命名文档</span>
          </div>
          <button type="button" className="pl-icon-btn" onClick={onCancel} aria-label="关闭">
            <X size={15} />
          </button>
        </div>

        <div className="pl-update-body">
          <label
            htmlFor="pl-rename-input"
            style={{ display: 'block', fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 8 }}
          >
            {isDiskFile
              ? '修改后将同步重命名磁盘上的原文件（更改后缀会自动切换预览/编辑模式）：'
              : '输入新的文档名称（含扩展名，如 .md、.txt、.json）：'}
          </label>
          <input
            id="pl-rename-input"
            ref={inputRef}
            className="pl-dialog-input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submit();
              } else if (e.key === 'Escape') {
                onCancel();
              }
            }}
          />
        </div>

        <div className="pl-update-footer" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="pl-pill-btn" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="pl-pill-btn is-primary"
            onClick={submit}
            disabled={!value.trim()}
          >
            确认重命名
          </button>
        </div>
      </div>
    </div>
  );
}
