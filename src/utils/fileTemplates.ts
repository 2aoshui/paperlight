import type { PaperlightDocument } from '../types/document';
import { detectDocumentFormat, getFileExtension } from '../utils/formatDetector';
import { createBlankPptxBytes } from './pptxBuilder';

export interface FileTemplateOption {
  id: string;
  label: string;
  ext: string;
  badge: string;
  description: string;
  category: 'doc' | 'data' | 'code' | 'presentation';
}

export const NEW_FILE_TEMPLATES: FileTemplateOption[] = [
  {
    id: 'md',
    label: 'Markdown 文档',
    ext: 'md',
    badge: 'MD',
    description: '空白笔记，支持可视化编辑、公式和图表',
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
    id: 'pptx',
    label: 'PPT 演示文稿',
    ext: 'pptx',
    badge: 'PPTX',
    description: '16:9 演示文稿，支持缩略图、备注与 F5 放映',
    category: 'presentation',
  },
  {
    id: 'xlsx',
    label: 'Excel 工作簿',
    ext: 'xlsx',
    badge: 'XLSX',
    description: '可编辑电子表格，支持公式函数、格式与拖拽填充',
    category: 'data',
  },
  {
    id: 'csv',
    label: 'CSV 表格',
    ext: 'csv',
    badge: 'CSV',
    description: '逗号分隔表格，支持公式、排序、格式与导出',
    category: 'data',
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

async function createBlankXlsxBytes(): Promise<Uint8Array> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['项目名称', '数量', '单价', '小计'],
    ['示例条目 1', 2, 150, { t: 'n', f: 'B2*C2', v: 300 }],
    ['示例条目 2', 3, 200, { t: 'n', f: 'B3*C3', v: 600 }],
    ['合计', { t: 'n', f: 'SUM(B2:B3)', v: 5 }, '', { t: 'n', f: 'SUM(D2:D3)', v: 900 }],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(buf);
}

export async function createNewDocumentByType(
  extOrFilename: string,
  existingDocs: PaperlightDocument[]
): Promise<PaperlightDocument> {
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
      binaryContent: await createBlankXlsxBytes(),
      isDirty: false,
      lastModified: Date.now(),
    };
  }

  if (ext === 'pptx') {
    return {
      id: `new:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
      name: filename,
      extension: 'pptx',
      format: 'presentation',
      binaryContent: createBlankPptxBytes(),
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
