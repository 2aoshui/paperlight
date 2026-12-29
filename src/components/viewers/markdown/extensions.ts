import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import Typography from '@tiptap/extension-typography';
import StarterKit from '@tiptap/starter-kit';
import { common, createLowlight } from 'lowlight';

// Keep extension identities stable between keystrokes. The React node views
// for math and Mermaid are added separately by MarkdownEditor.
export const markdownExtensions = [
  StarterKit.configure({ codeBlock: false, link: false }),
  CodeBlockLowlight.configure({ lowlight: createLowlight(common) }),
  Placeholder.configure({
    placeholder: '开始书写… 支持 Markdown 实时渲染、$LaTeX$ 公式与 Mermaid 图表',
  }),
  Table.configure({ resizable: false }),
  TableRow,
  TableHeader,
  TableCell,
  TaskList,
  TaskItem.configure({ nested: true }),
  Link.configure({
    // MarkdownEditor routes citations internally before opening ordinary links.
    openOnClick: false,
    HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
  }),
  // Mammoth embeds local Word images as data URIs, often inside paragraphs.
  Image.configure({ allowBase64: true, inline: true }),
  Highlight,
  Typography,
];
