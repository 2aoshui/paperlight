import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import katex from 'katex';
import { useEffect, useRef, useState } from 'react';

function MathBlockComponent({ node, updateAttributes }: NodeViewProps) {
  const latex = (node.attrs.latex as string) || '';
  const [editing, setEditing] = useState(!latex.trim());
  const [draft, setDraft] = useState(latex);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setDraft(latex);
  }, [latex]);

  useEffect(() => {
    if (editing && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [editing]);

  let rendered = '';
  let renderError = '';
  try {
    rendered = katex.renderToString(draft || '\\text{点击输入 LaTeX 公式}', {
      displayMode: true,
      throwOnError: false,
      strict: false,
    });
  } catch (err) {
    renderError = err instanceof Error ? err.message : '公式渲染失败';
  }

  const commit = () => {
    updateAttributes({ latex: draft.trim() });
    if (draft.trim()) setEditing(false);
  };

  return (
    <NodeViewWrapper className="pl-math-block" contentEditable={false}>
      <div className="pl-block-header">
        <span>LaTeX 数学公式</span>
        <button
          type="button"
          className="pl-sidebar-section-action"
          onClick={() => (editing ? commit() : setEditing(true))}
        >
          {editing ? '完成渲染' : '编辑公式'}
        </button>
      </div>

      {editing && (
        <textarea
          ref={textareaRef}
          className="pl-block-textarea"
          value={draft}
          placeholder="例如: \int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}"
          onChange={(e) => {
            setDraft(e.target.value);
            updateAttributes({ latex: e.target.value });
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              commit();
            }
          }}
        />
      )}

      <div
        className="pl-math-rendered"
        onClick={() => setEditing(true)}
        title="点击编辑 LaTeX 公式"
      >
        {renderError ? (
          <span style={{ color: 'var(--status-danger)', fontSize: 13 }}>{renderError}</span>
        ) : (
          <div dangerouslySetInnerHTML={{ __html: rendered }} />
        )}
      </div>
    </NodeViewWrapper>
  );
}

export const MathBlockExtension = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      latex: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-latex') || el.textContent || '',
        renderHTML: (attrs) => ({
          'data-type': 'math-block',
          'data-latex': attrs.latex,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="math-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'math-block' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MathBlockComponent);
  },
});
