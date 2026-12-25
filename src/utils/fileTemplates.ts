import * as XLSX from 'xlsx';
import type { PaperlightDocument } from '../types/document';
import { detectDocumentFormat, getFileExtension } from '../utils/formatDetector';

export interface FileTemplateOption {
  id: string;
  label: string;
  ext: string;
  badge: string;
  description: string;
  category: 'doc' | 'data' | 'code';
}

export const NEW_FILE_TEMPLATES: FileTemplateOption[] = [
  {
    id: 'md',
    label: 'Markdown 文档',
    ext: 'md',
    badge: 'MD',
    description: '空白笔记，支持所见即所得与公式图表',
    category: 'doc',
  },
  {
    id: 'txt',
    label: '纯文本',
    ext: 'txt',
    badge: 'TXT',
    description: '空白纯文本文档，支持查找替换',
    category: 'doc',
  },
  {
    id: 'json',
    label: 'JSON 文档',
    ext: 'json',
    badge: 'JSON',
    description: '空白文件，直接粘贴即可格式化/压缩/查找替换',
    category: 'data',
  },
  {
    id: 'yaml',
    label: 'YAML 配置',
    ext: 'yaml',
    badge: 'YAML',
    description: '空白配置，支持校验、美化与 JSON 互转',
    category: 'data',
  },
  {
    id: 'xlsx',
    label: 'Excel 工作簿',
    ext: 'xlsx',
    badge: 'XLSX',
    description: '空白表格，支持双击单元格直接编辑',
    category: 'data',
  },
  {
    id: 'csv',
    label: 'CSV 表格',
    ext: 'csv',
    badge: 'CSV',
    description: '空白逗号分隔表格，支持排序与导出',
    category: 'data',
  },
  {
    id: 'html',
    label: 'HTML 网页',
    ext: 'html',
    badge: 'HTML',
    description: '空白 HTML，支持代码与实时分屏预览',
    category: 'code',
  },
  {
    id: 'py',
    label: 'Python 脚本',
    ext: 'py',
    badge: 'PY',
    description: '空白 Python 文件，带语法高亮',
    category: 'code',
  },
  {
    id: 'ts',
    label: 'TypeScript',
    ext: 'ts',
    badge: 'TS',
    description: '空白 TypeScript 文件，带语法高亮',
    category: 'code',
  },
  {
    id: 'sql',
    label: 'SQL 查询',
    ext: 'sql',
    badge: 'SQL',
    description: '空白 SQL 文件，带语法高亮',
    category: 'code',
  },
];

function createBlankXlsxBytes(): Uint8Array {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['列 A', '列 B', '列 C', '列 D'],
    ['', '', '', ''],
    ['', '', '', ''],
    ['', '', '', ''],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(buf);
}

export function createNewDocumentByType(
  extOrFilename: string,
  existingDocs: PaperlightDocument[]
): PaperlightDocument {
  let filename = extOrFilename.trim();
  if (!filename.includes('.')) {
    const cleanExt = filename.replace(/^\.+/, '') || 'md';
    const basePrefix = '未命名';
    let idx = 1;
    while (existingDocs.some((d) => d.name === `${basePrefix} ${idx}.${cleanExt}`)) {
      idx += 1;
    }
    filename = `${basePrefix} ${idx}.${cleanExt}`;
  }

  const ext = getFileExtension(filename);
  const format = detectDocumentFormat(filename);

  if (ext === 'xlsx') {
    return {
      id: `new:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
      name: filename,
      extension: 'xlsx',
      format: 'spreadsheet',
      binaryContent: createBlankXlsxBytes(),
      isDirty: false,
      lastModified: Date.now(),
    };
  }

  // All text-based files (JSON, YAML, Markdown, TXT, CSV, HTML, Code) start completely blank
  // so users can immediately type or paste without deleting boilerplate.
  const initialText = ext === 'csv' ? '列 A,列 B,列 C,列 D\n,,,\n' : '';

  return {
    id: `new:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
    name: filename,
    extension: ext,
    format,
    textContent: initialText,
    isDirty: false,
    lastModified: Date.now(),
  };
}
