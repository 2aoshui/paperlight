import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import katex from 'katex';
import { useEffect, useRef, useState } from 'react';

function MathInlineComponent({ node, updateAttributes }: NodeViewProps) {
  const latex = (node.attrs.latex as string) || '';
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(latex);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(latex);
  }, [latex]);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const rendered = katex.renderToString(latex || 'x', {
    displayMode: false,
    throwOnError: false,
    strict: false,
  });

  const commit = () => {
    updateAttributes({ latex: draft.trim() || 'x' });
    setEditing(false);
  };

  return (
    <NodeViewWrapper as="span" className="pl-math-inline" contentEditable={false}>
      {editing ? (
        <input
          ref={inputRef}
          className="pl-math-inline-input"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            updateAttributes({ latex: e.target.value });
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'Escape') {
              e.preventDefault();
              commit();
            }
          }}
        />
      ) : (
        <span
          title="点击编辑行内公式"
          onClick={() => setEditing(true)}
          dangerouslySetInnerHTML={{ __html: rendered }}
        />
      )}
    </NodeViewWrapper>
  );
}

export const MathInlineExtension = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      latex: {
        default: 'E = mc^2',
        parseHTML: (el) => el.getAttribute('data-latex') || el.textContent || '',
        renderHTML: (attrs) => ({
          'data-type': 'math-inline',
          'data-latex': attrs.latex,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="math-inline"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    // Text keeps spaces and formatting around the atom intact in HTML converters.
    return ['span', mergeAttributes(HTMLAttributes, { 'data-type': 'math-inline' }), node.attrs.latex];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MathInlineComponent);
  },
});
