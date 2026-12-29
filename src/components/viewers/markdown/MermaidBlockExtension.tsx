import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { useContext, useEffect, useId, useState } from 'react';
import { DarkModeContext } from '../../../themes';

let mermaidCounter = 0;

function MermaidBlockComponent({ node, updateAttributes }: NodeViewProps) {
  const isDark = useContext(DarkModeContext);
  const code = (node.attrs.code as string) || '';
  const [editing, setEditing] = useState(!code.trim());
  const [draft, setDraft] = useState(code);
  const [svg, setSvg] = useState('');
  const [error, setError] = useState('');
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, '');

  useEffect(() => {
    setDraft(code);
  }, [code]);

  useEffect(() => {
    let cancelled = false;
    const renderDiagram = async () => {
      if (!draft.trim()) {
        setSvg('');
        setError('');
        return;
      }
      try {
        const { default: mermaid } = await import('mermaid');
        if (cancelled) return;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          suppressErrorRendering: true,
          theme: isDark ? 'dark' : 'neutral',
          fontFamily: 'Inter, Noto Sans SC, sans-serif',
        });
        mermaidCounter += 1;
        const uniqueId = `pl-mmd-${reactId}-${mermaidCounter}`;
        const result = await mermaid.render(uniqueId, draft.trim());
        if (!cancelled) {
          setSvg(result.svg);
          setError('');
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Mermaid 语法解析失败');
        }
      }
    };
    const timer = setTimeout(renderDiagram, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [draft, reactId, isDark]);

  return (
    <NodeViewWrapper className="pl-mermaid-block" contentEditable={false}>
      <div className="pl-block-header">
        <span>Mermaid 流程图</span>
        <button
          type="button"
          className="pl-sidebar-section-action"
          onClick={() => {
            updateAttributes({ code: draft });
            setEditing((v) => !v);
          }}
        >
          {editing ? '收起代码' : '编辑图表'}
        </button>
      </div>

      {editing && (
        <textarea
          className="pl-block-textarea"
          value={draft}
          placeholder={'graph LR\n  A[灵感] --> B[轻笺写作]\n  B --> C[多格式导出]'}
          onChange={(e) => {
            setDraft(e.target.value);
            updateAttributes({ code: e.target.value });
          }}
        />
      )}

      <div
        className="pl-mermaid-rendered"
        onClick={() => !editing && setEditing(true)}
        title="点击编辑 Mermaid 图表代码"
      >
        {error ? (
          <span style={{ color: 'var(--status-danger)', fontSize: 12.5 }}>{error}</span>
        ) : svg ? (
          <div dangerouslySetInnerHTML={{ __html: svg }} />
        ) : (
          <span style={{ color: 'var(--text-muted)', fontSize: 12.5 }}>正在渲染图表…</span>
        )}
      </div>
    </NodeViewWrapper>
  );
}

export const MermaidBlockExtension = Node.create({
  name: 'mermaidBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      code: {
        default: 'graph LR\n  A[打开文档] --> B[Paperlight 轻笺]\n  B --> C[沉浸阅读与写作]',
        parseHTML: (el) => el.getAttribute('data-code') || el.textContent || '',
        renderHTML: (attrs) => ({
          'data-type': 'mermaid-block',
          'data-code': attrs.code,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="mermaid-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'mermaid-block' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MermaidBlockComponent);
  },
});
