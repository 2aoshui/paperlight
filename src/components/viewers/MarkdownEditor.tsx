import { Extension } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import type { EditorProps } from '@tiptap/pm/view';
import { EditorContent, useEditor } from '@tiptap/react';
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
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  Search,
  Sigma,
  Strikethrough,
  Table as TableIcon,
} from 'lucide-react';
import { lazy, useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import type { DocumentStats, OutlineItem } from '../../types/document';
import { computeTextStats } from '../../utils/formatDetector';
import { markdownToHtml } from '../../utils/markdownCodec';
import { fileImage, imageAccept, imageAlt, isImageFile, localImage } from '../../utils/markdownImages';
import type { CodeEditorHandle } from './CodeEditor';
import { FindPanel, type FindRequest } from './markdown/FindPanel';
import { LinkPanel } from './markdown/LinkPanel';
import { selectLink } from './markdown/links';
import { MathBlockExtension } from './markdown/MathBlockExtension';
import { MathInlineExtension } from './markdown/MathInlineExtension';
import { MermaidBlockExtension } from './markdown/MermaidBlockExtension';
import { markdownExtensions } from './markdown/extensions';
import { highlightPlugin } from './markdown/find';
import { createImageViews } from './markdown/imageView';
import { createMarkdownSerializer, restoreVisualState } from './markdown/serialize';
import { useVisualProgress } from './markdown/useVisualProgress';
import { visualEditNeedsManualSave } from './markdown/visualSave';
import './markdown/editor.css';

const CodeEditor = lazy(() => import('./CodeEditor').then((m) => ({ default: m.CodeEditor })));
const editorProps: EditorProps = {
  attributes: { class: 'pl-prose', spellcheck: 'false' },
  // A native jump to the first character just after focus can be mistaken for
  // Chromium resetting the caret. Commit the user's shortcut to editor state.
  handleKeyDown(view, event) {
    if (event.key !== 'Home' || !(event.ctrlKey || event.metaKey) || event.altKey ||
        event.shiftKey || event.isComposing || view.composing) return false;
    const { doc, tr } = view.state;
    view.dispatch(tr.setSelection(Selection.atStart(doc)).scrollIntoView());
    return true;
  },
};
// The workspace keeps its latest event when the active tab changes. A remount
// of that tab must not insert the same drop a second time.
const consumedDrops = new WeakSet<object>();

interface MarkdownEditorProps {
  docId: string;
  documentPath?: string;
  readingKey?: string;
  findRequest?: FindRequest | null;
  imageDropRequest?: { nonce: number; paths?: string[]; files?: File[] } | null;
  onCitation?: (id: string) => void;
  content: string;
  sourceMode: boolean;
  focusMode: boolean;
  typewriterMode: boolean;
  onToggleSourceMode: () => void;
  onChange: (nextMarkdown: string, requiresManualSave?: boolean) => void;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
  scrollToHeadingId?: string | null;
  scrollNonce?: number;
}

export function MarkdownEditor({
  docId,
  documentPath,
  readingKey,
  findRequest,
  imageDropRequest,
  onCitation,
  content,
  sourceMode,
  focusMode,
  typewriterMode,
  onToggleSourceMode,
  onChange,
  onOutlineChange,
  onStatsChange,
  scrollToHeadingId,
  scrollNonce,
}: MarkdownEditorProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const sourceEditor = useRef<CodeEditorHandle>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [lastQuery, setLastQuery] = useState('');
  const [imageError, setImageError] = useState('');
  const request = findRequest?.nonce;
  const [panel, setPanel] = useState<{
    request?: number; find?: FindRequest; link?: ReturnType<typeof selectLink>;
  }>({});
  const find = panel.request === request ? panel.find : findRequest;
  const link = panel.request === request ? panel.link : undefined;
  const closePanel = useCallback(() => setPanel({ request }), [request]);
  const [images] = useState(() => createImageViews(documentPath));
  const [extensions] = useState(() => [
    ...markdownExtensions, MathBlockExtension, MathInlineExtension, MermaidBlockExtension,
    Extension.create({
      name: 'markdownInteraction',
      addProseMirrorPlugins: () => [highlightPlugin, images.plugin],
    }),
  ]);
  const focusedBlockRef = useRef<HTMLElement | null>(null);
  // This tracks what Tiptap actually contains. CodeMirror edits must not update it.
  const visualMarkdown = useRef(sourceMode ? null : content);
  const [initial] = useState(() => ({
    html: sourceMode ? '' : markdownToHtml(content),
    protect: !sourceMode && visualEditNeedsManualSave(content),
  }));
  const protectImport = useRef(initial.protect);
  const [serializer] = useState(createMarkdownSerializer);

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
    extensions,
    content: initial.html,
    editorProps,
    onUpdate: ({ editor: ed }) => {
      // Save and tab-switch actions must always see the latest transaction.
      const md = serializer.serialize(ed.state.doc);
      visualMarkdown.current = md;
      // The document owns this flag until a successful manual save. Never
      // clear it on later keystrokes, switching to source, or remounting.
      if (protectImport.current) {
        protectImport.current = false;
        onChange(md, true);
      } else onChange(md);
    },
    onSelectionUpdate: ({ editor: ed }) => {
      // Focus mode active block tracking
      if (!focusMode && !typewriterMode) return;
      const dom = ed.view.dom;
      const { from } = ed.state.selection;
      const domAtPos = ed.view.domAtPos(from);
      let node: Node | null = domAtPos.node;
      while (node && node.parentNode !== dom) {
        node = node.parentNode;
      }
      if (node instanceof HTMLElement) {
        if (focusMode && focusedBlockRef.current !== node) {
          focusedBlockRef.current?.classList.remove('has-focus');
          node.classList.add('has-focus');
          focusedBlockRef.current = node;
        }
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

  // Parse external edits once, before the restored visual surface is painted.
  useLayoutEffect(() => {
    if (!editor || sourceMode || content === visualMarkdown.current) return;
    editor.view.updateState(restoreVisualState(editor.state, content));
    protectImport.current = visualEditNeedsManualSave(content);
    visualMarkdown.current = content;
  }, [content, sourceMode, editor]);

  useVisualProgress(sourceMode ? null : editor, scrollContainerRef, readingKey ?? docId);
  useLayoutEffect(() => { images.setPath(documentPath); }, [images, documentPath]);

  const insertImages = useCallback(async (items: (File | string)[]) => {
    if (!editor || !items.length) return;
    try {
      const pictures = await Promise.all(items.map(async (item) => ({
        src: typeof item === 'string' ? await localImage(item) : await fileImage(item),
        alt: imageAlt(typeof item === 'string' ? item : item.name),
      })));
      if (editor.isDestroyed) return;
      setImageError('');
      if (sourceMode) {
        sourceEditor.current?.insertText(pictures.map(({ src, alt }) => '![' + alt + '](' + src + ')').join('\n'));
      } else if (scrollContainerRef.current) {
        const ok = editor.chain().focus().insertContent(pictures.map((attrs) => ({ type: 'image', attrs }))).run();
        if (!ok) setImageError('请在正文中插入图片');
      }
    } catch (error) {
      setImageError(error instanceof Error ? error.message : '图片读取失败');
    }
  }, [editor, sourceMode]);

  useEffect(() => {
    if (!editor || !imageDropRequest || consumedDrops.has(imageDropRequest)) return;
    consumedDrops.add(imageDropRequest);
    queueMicrotask(() => { void insertImages(imageDropRequest.files ?? imageDropRequest.paths ?? []); });
  }, [editor, insertImages, imageDropRequest]);

  function editLink(anchor?: HTMLAnchorElement) {
    if (!editor) return;
    setPanel({ request, link: selectLink(editor, anchor) });
  }

  function handleLink(event: MouseEvent<HTMLDivElement>) {
    const anchor = event.target instanceof Element ? event.target.closest('a') : null;
    if (!anchor) return;
    if (anchor.origin === 'https://paperlight.local' && anchor.pathname.startsWith('/note/')) {
      event.preventDefault();
      event.stopPropagation();
      if (event.button !== 0) return;
      let id = anchor.pathname.slice('/note/'.length);
      try { id = decodeURIComponent(id); } catch { /* Use the literal ID. */ }
      onCitation?.(id);
    } else if (event.button === 0 && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      editLink(anchor);
    }
  }

  useEffect(() => {
    if (focusMode && !sourceMode) return;
    focusedBlockRef.current?.classList.remove('has-focus');
    focusedBlockRef.current = null;
  }, [focusMode, sourceMode]);

  useEffect(() => {
    if (!editor || sourceMode) return;
    return serializer.warm(editor.state.doc);
  }, [editor, serializer, sourceMode]);

  useEffect(() => {
    if (!editor) return;
    const timer = window.setTimeout(() => {
      if (!editor.isDestroyed) extractOutlineAndStats(content, sourceMode ? null : editor.view.dom);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [docId, content, sourceMode, editor, extractOutlineAndStats]);

  // Scroll to heading when clicked in Outline sidebar
  useEffect(() => {
    if (!scrollToHeadingId || sourceMode) return;
    const el = document.getElementById(scrollToHeadingId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [scrollToHeadingId, scrollNonce, sourceMode]);

  return (
    <div className="pl-viewer-container" onPasteCapture={(event) => {
      const files = Array.from(event.clipboardData.files).filter(isImageFile);
      if (!files.length || (event.target instanceof Element && event.target.closest('.pl-md-panel'))) return;
      event.preventDefault();
      event.stopPropagation();
      void insertImages(files);
    }}>
      <input ref={picker} type="file" aria-label="选择图片" accept={imageAccept} multiple hidden
        onChange={(event) => {
          void insertImages(Array.from(event.currentTarget.files ?? []));
          event.currentTarget.value = '';
        }} />
      {/* Minimal Editorial Formatting Bar */}
      <div className="pl-md-toolbar">
        <div className="pl-md-tools">
          <button type="button" className="pl-md-btn" title="插入图片（也可粘贴或拖入）" onClick={() => picker.current?.click()}>
            <ImagePlus size={15} />
          </button>
          {!sourceMode && editor && (
            <>
              <button type="button" className="pl-md-btn" title="插入或编辑链接" onClick={() => editLink()}>
                <Link2 size={15} />
              </button>
              <button type="button" className="pl-md-btn" title="查找 (Ctrl+F) 和替换 (Ctrl+H)"
                onClick={() => setPanel({ request, find: { nonce: Date.now() } })}>
                <Search size={15} />
              </button>
              <span className="pl-divider-v" />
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

      {imageError && <div className="pl-md-panel" role="alert">{imageError}
        <button type="button" className="pl-md-btn" onClick={() => setImageError('')}>关闭</button>
      </div>}
      {!sourceMode && editor && find && <FindPanel key={find.nonce} editor={editor} request={find}
        lastQuery={lastQuery} onQueryChange={setLastQuery} onClose={closePanel} />}
      {!sourceMode && editor && link && <LinkPanel key={link.from + ':' + link.to} editor={editor} link={link} onClose={closePanel} />}

      {sourceMode ? (
        <CodeEditor ref={sourceEditor} value={content} extension="md" onChange={onChange}
          readingKey={readingKey ?? docId} findRequest={findRequest} />
      ) : (
        <div
          ref={scrollContainerRef}
          onKeyDown={(event) => { if (event.key === 'Escape' && find) closePanel(); }}
          onClickCapture={handleLink}
          onAuxClickCapture={handleLink}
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
