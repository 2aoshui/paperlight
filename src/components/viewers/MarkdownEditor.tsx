import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import Typography from '@tiptap/extension-typography';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { common, createLowlight } from 'lowlight';
import {
  Bold,
  CheckSquare,
  Code,
  Code2,
  Eye,
  FileCode2,
  GitBranch,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  List,
  ListOrdered,
  Minus,
  Quote,
  Sigma,
  Strikethrough,
  Table as TableIcon,
} from 'lucide-react';
import { lazy, useCallback, useEffect, useRef } from 'react';
import type { DocumentStats, OutlineItem } from '../../types/document';
import { computeTextStats } from '../../utils/formatDetector';
import { htmlToMarkdown, markdownToHtml } from '../../utils/markdownCodec';
import { MathBlockExtension } from './markdown/MathBlockExtension';
import { MathInlineExtension } from './markdown/MathInlineExtension';
import { MermaidBlockExtension } from './markdown/MermaidBlockExtension';

const CodeEditor = lazy(() => import('./CodeEditor').then((m) => ({ default: m.CodeEditor })));
const lowlight = createLowlight(common);

interface MarkdownEditorProps {
  docId: string;
  content: string;
  sourceMode: boolean;
  focusMode: boolean;
  typewriterMode: boolean;
  onToggleSourceMode: () => void;
  onChange: (nextMarkdown: string) => void;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
  scrollToHeadingId?: string | null;
}

export function MarkdownEditor({
  docId,
  content,
  sourceMode,
  focusMode,
  typewriterMode,
  onToggleSourceMode,
  onChange,
  onOutlineChange,
  onStatsChange,
  scrollToHeadingId,
}: MarkdownEditorProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const lastSerializedRef = useRef<string>(content);
  const isUpdatingFromPropRef = useRef(false);

  const extractOutlineAndStats = useCallback(
    (mdText: string, rootEl?: HTMLElement | null) => {
      const s = computeTextStats(mdText);
      onStatsChange({
        label: 'Markdown',
        words: s.words,
        chars: s.chars,
        lines: s.lines,
        readingMinutes: s.readingMinutes,
      });

      const items: OutlineItem[] = [];
      if (rootEl) {
        const headings = rootEl.querySelectorAll('h1, h2, h3, h4');
        headings.forEach((el, idx) => {
          const text = (el.textContent || '').trim();
          if (!text) return;
          const hid = `pl-h-${idx}`;
          el.setAttribute('id', hid);
          items.push({
            id: hid,
            level: Number(el.tagName.slice(1)),
            text,
          });
        });
      } else {
        const lines = mdText.split('\n');
        let idx = 0;
        for (const line of lines) {
          const match = line.match(/^(#{1,4})\s+(.+)/);
          if (match) {
            items.push({
              id: `pl-h-${idx++}`,
              level: match[1].length,
              text: match[2].trim(),
            });
          }
        }
      }
      onOutlineChange(items);
    },
    [onOutlineChange, onStatsChange]
  );

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        codeBlock: false,
      }),
      CodeBlockLowlight.configure({
        lowlight,
      }),
      Placeholder.configure({
        placeholder: '开始书写… 支持 Markdown 实时渲染、$LaTeX$ 公式与 Mermaid 图表',
      }),
      Table.configure({
        resizable: false,
      }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      Link.configure({
        openOnClick: true,
        HTMLAttributes: {
          rel: 'noopener noreferrer',
          target: '_blank',
        },
      }),
      Image,
      Highlight,
      Typography,
      MathBlockExtension,
      MathInlineExtension,
      MermaidBlockExtension,
    ],
    content: markdownToHtml(content),
    editorProps: {
      attributes: {
        class: 'pl-prose',
        spellcheck: 'false',
      },
    },
    onUpdate: ({ editor: ed }) => {
      if (isUpdatingFromPropRef.current) return;
      const md = htmlToMarkdown(ed.getHTML());
      lastSerializedRef.current = md;
      onChange(md);
      extractOutlineAndStats(md, ed.view.dom);
    },
    onSelectionUpdate: ({ editor: ed }) => {
      // Focus mode active block tracking
      const dom = ed.view.dom;
      const prev = dom.querySelectorAll('.has-focus');
      prev.forEach((n) => n.classList.remove('has-focus'));

      const { from } = ed.state.selection;
      const domAtPos = ed.view.domAtPos(from);
      let node: Node | null = domAtPos.node;
      while (node && node.parentNode !== dom) {
        node = node.parentNode;
      }
      if (node instanceof HTMLElement) {
        node.classList.add('has-focus');
        if (typewriterMode && scrollContainerRef.current) {
          const container = scrollContainerRef.current;
          const rect = node.getBoundingClientRect();
          const containerRect = container.getBoundingClientRect();
          const target =
            container.scrollTop +
            (rect.top - containerRect.top) -
            container.clientHeight * 0.42;
          container.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
        }
      }
    },
  });

  // Sync editor when switching documents or returning from source mode
  useEffect(() => {
    if (!editor) return;
    if (content !== lastSerializedRef.current || !sourceMode) {
      if (content !== lastSerializedRef.current) {
        isUpdatingFromPropRef.current = true;
        editor.commands.setContent(markdownToHtml(content), { emitUpdate: false });
        lastSerializedRef.current = content;
        isUpdatingFromPropRef.current = false;
      }
      requestAnimationFrame(() => {
        extractOutlineAndStats(content, sourceMode ? null : editor.view.dom);
      });
    }
  }, [docId, content, sourceMode, editor, extractOutlineAndStats]);

  // Scroll to heading when clicked in Outline sidebar
  useEffect(() => {
    if (!scrollToHeadingId || sourceMode) return;
    const el = document.getElementById(scrollToHeadingId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [scrollToHeadingId, sourceMode]);

  const handleSourceChange = (nextMd: string) => {
    lastSerializedRef.current = nextMd;
    onChange(nextMd);
    extractOutlineAndStats(nextMd, null);
  };

  return (
    <div className="pl-viewer-container">
      {/* Minimal Editorial Formatting Bar */}
      <div className="pl-md-toolbar">
        <div className="pl-md-tools">
          {!sourceMode && editor && (
            <>
              <button
                type="button"
                className={`pl-md-btn ${editor.isActive('heading', { level: 1 }) ? 'is-active' : ''}`}
                onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
                title="一级标题"
              >
                <Heading1 size={15} />
              </button>
              <button
                type="button"
                className={`pl-md-btn ${editor.isActive('heading', { level: 2 }) ? 'is-active' : ''}`}
                onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
                title="二级标题"
              >
                <Heading2 size={15} />
              </button>
              <button
                type="button"
                className={`pl-md-btn ${editor.isActive('heading', { level: 3 }) ? 'is-active' : ''}`}
                onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
                title="三级标题"
              >
                <Heading3 size={15} />
              </button>

              <span className="pl-divider-v" />

              <button
                type="button"
                className={`pl-md-btn ${editor.isActive('bold') ? 'is-active' : ''}`}
                onClick={() => editor.chain().focus().toggleBold().run()}
                title="加粗 (Ctrl+B)"
              >
                <Bold size={14} />
              </button>
              <button
                type="button"
                className={`pl-md-btn ${editor.isActive('italic') ? 'is-active' : ''}`}
                onClick={() => editor.chain().focus().toggleItalic().run()}
                title="斜体 (Ctrl+I)"
              >
                <Italic size={14} />
              </button>
              <button
                type="button"
                className={`pl-md-btn ${editor.isActive('strike') ? 'is-active' : ''}`}
                onClick={() => editor.chain().focus().toggleStrike().run()}
                title="删除线"
              >
                <Strikethrough size={14} />
              </button>
              <button
                type="button"
                className={`pl-md-btn ${editor.isActive('highlight') ? 'is-active' : ''}`}
                onClick={() => editor.chain().focus().toggleHighlight().run()}
                title="荧光标记"
              >
                <Highlighter size={14} />
              </button>
              <button
                type="button"
                className={`pl-md-btn ${editor.isActive('code') ? 'is-active' : ''}`}
                onClick={() => editor.chain().focus().toggleCode().run()}
                title="行内代码"
              >
                <Code size={14} />
              </button>

              <span className="pl-divider-v" />

              <button
                type="button"
                className={`pl-md-btn ${editor.isActive('bulletList') ? 'is-active' : ''}`}
                onClick={() => editor.chain().focus().toggleBulletList().run()}
                title="无序列表"
              >
                <List size={14} />
              </button>
              <button
                type="button"
                className={`pl-md-btn ${editor.isActive('orderedList') ? 'is-active' : ''}`}
                onClick={() => editor.chain().focus().toggleOrderedList().run()}
                title="有序列表"
              >
                <ListOrdered size={14} />
              </button>
              <button
                type="button"
                className={`pl-md-btn ${editor.isActive('taskList') ? 'is-active' : ''}`}
                onClick={() => editor.chain().focus().toggleTaskList().run()}
                title="待办清单"
              >
                <CheckSquare size={14} />
              </button>
              <button
                type="button"
                className={`pl-md-btn ${editor.isActive('blockquote') ? 'is-active' : ''}`}
                onClick={() => editor.chain().focus().toggleBlockquote().run()}
                title="引用块"
              >
                <Quote size={14} />
              </button>
              <button
                type="button"
                className={`pl-md-btn ${editor.isActive('codeBlock') ? 'is-active' : ''}`}
                onClick={() => editor.chain().focus().toggleCodeBlock().run()}
                title="代码块"
              >
                <FileCode2 size={14} />
              </button>

              <span className="pl-divider-v" />

              <button
                type="button"
                className="pl-md-btn"
                onClick={() =>
                  editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
                }
                title="插入表格"
              >
                <TableIcon size={14} />
              </button>
              <button
                type="button"
                className="pl-md-btn"
                onClick={() =>
                  editor
                    .chain()
                    .focus()
                    .insertContent({
                      type: 'mathBlock',
                      attrs: { latex: 'E = mc^2' },
                    })
                    .run()
                }
                title="插入 LaTeX 数学公式"
              >
                <Sigma size={14} />
              </button>
              <button
                type="button"
                className="pl-md-btn"
                onClick={() =>
                  editor
                    .chain()
                    .focus()
                    .insertContent({
                      type: 'mermaidBlock',
                      attrs: {
                        code: 'graph LR\n  A[开始] --> B[处理]\n  B --> C[完成]',
                      },
                    })
                    .run()
                }
                title="插入 Mermaid 图表"
              >
                <GitBranch size={14} />
              </button>
              <button
                type="button"
                className="pl-md-btn"
                onClick={() => editor.chain().focus().setHorizontalRule().run()}
                title="分割线"
              >
                <Minus size={14} />
              </button>
            </>
          )}
          {sourceMode && (
            <span style={{ fontSize: 12, color: 'var(--text-muted)', paddingLeft: 4 }}>
              Markdown 源码模式 — 按 Ctrl+/ 返回可视化编辑
            </span>
          )}
        </div>

        <div className="pl-segmented">
          <button
            type="button"
            className={`pl-segmented-btn ${!sourceMode ? 'is-active' : ''}`}
            onClick={() => sourceMode && onToggleSourceMode()}
          >
            <Eye size={13} />
            可视化编辑
          </button>
          <button
            type="button"
            className={`pl-segmented-btn ${sourceMode ? 'is-active' : ''}`}
            onClick={() => !sourceMode && onToggleSourceMode()}
          >
            <Code2 size={13} />
            源码
          </button>
        </div>
      </div>

      {/* Editor Surface */}
      {sourceMode ? (
        <CodeEditor value={content} extension="md" onChange={handleSourceChange} />
      ) : (
        <div
          ref={scrollContainerRef}
          className={`pl-scroll-canvas ${focusMode ? 'pl-focus-mode' : ''} ${
            typewriterMode ? 'pl-typewriter-mode' : ''
          }`}
        >
          <div className="pl-page-column">
            <EditorContent editor={editor} />
          </div>
        </div>
      )}
    </div>
  );
}
