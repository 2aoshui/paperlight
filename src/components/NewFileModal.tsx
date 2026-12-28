import { FileCode2, FilePlus2, FileSpreadsheet, FileText, Presentation, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { NEW_FILE_TEMPLATES, type FileTemplateOption } from '../utils/fileTemplates';

interface NewFileModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (extOrFilename: string) => void;
}

function TemplateIcon({ category }: { category: FileTemplateOption['category'] }) {
  if (category === 'presentation') return <Presentation size={15} />;
  if (category === 'data') return <FileSpreadsheet size={15} />;
  if (category === 'code') return <FileCode2 size={15} />;
  return <FileText size={15} />;
}

export function NewFileModal({ open, onClose, onCreate }: NewFileModalProps) {
  const [customName, setCustomName] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setCustomName('');
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  if (!open) return null;

  const handleCreateCustom = () => {
    const trimmed = customName.trim();
    if (!trimmed) return;
    onClose();
    onCreate(trimmed.includes('.') ? trimmed : `${trimmed}.md`);
  };

  return (
    <div className="pl-modal-backdrop" onClick={onClose}>
      <div className="pl-newfile-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pl-update-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
            <FilePlus2 size={16} style={{ color: 'var(--accent)' }} />
            <span>新建文档 — 选择文件类型</span>
          </div>
          <button type="button" className="pl-icon-btn" onClick={onClose} aria-label="关闭">
            <X size={15} />
          </button>
        </div>

        <div className="pl-update-body">
          <div className="pl-custom-create-row">
            <input
              ref={inputRef}
              className="pl-dialog-input"
              placeholder="输入文件名与后缀（如 汇报.pptx、预算.xlsx、笔记.md），回车新建"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleCreateCustom();
                } else if (e.key === 'Escape') {
                  onClose();
                }
              }}
            />
            <button
              type="button"
              className="pl-pill-btn is-primary"
              style={{ height: 34, padding: '0 14px' }}
              disabled={!customName.trim()}
              onClick={handleCreateCustom}
            >
              创建
            </button>
          </div>

          <div className="pl-popover-label" style={{ paddingLeft: 0, marginTop: 14, marginBottom: 8 }}>
            常用格式模板（点击直接创建）
          </div>
          <div className="pl-template-grid">
            {NEW_FILE_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="pl-template-card"
                onClick={() => {
                  onClose();
                  onCreate(tpl.ext);
                }}
              >
                <div className="pl-template-card-top">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <TemplateIcon category={tpl.category} />
                    {tpl.label}
                  </span>
                  <span className="pl-file-ext">.{tpl.ext}</span>
                </div>
                <span className="pl-sample-card-desc">{tpl.description}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
