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
    description: '所见即所得笔记、公式与图表',
    category: 'doc',
  },
  {
    id: 'txt',
    label: '纯文本',
    ext: 'txt',
    badge: 'TXT',
    description: '轻量无格式纯文本记录',
    category: 'doc',
  },
  {
    id: 'xlsx',
    label: 'Excel 工作簿',
    ext: 'xlsx',
    badge: 'XLSX',
    description: '支持双击编辑与多工作表',
    category: 'data',
  },
  {
    id: 'csv',
    label: 'CSV 表格',
    ext: 'csv',
    badge: 'CSV',
    description: '逗号分隔结构化表格',
    category: 'data',
  },
  {
    id: 'json',
    label: 'JSON 数据',
    ext: 'json',
    badge: 'JSON',
    description: '树状视图、校验与格式化',
    category: 'data',
  },
  {
    id: 'yaml',
    label: 'YAML 配置',
    ext: 'yaml',
    badge: 'YAML',
    description: '配置文件、与 JSON 互转',
    category: 'data',
  },
  {
    id: 'html',
    label: 'HTML 网页',
    ext: 'html',
    badge: 'HTML',
    description: '代码与实时分屏预览',
    category: 'code',
  },
  {
    id: 'py',
    label: 'Python 脚本',
    ext: 'py',
    badge: 'PY',
    description: 'Python 语法高亮编辑',
    category: 'code',
  },
  {
    id: 'ts',
    label: 'TypeScript',
    ext: 'ts',
    badge: 'TS',
    description: 'TypeScript 语法高亮编辑',
    category: 'code',
  },
  {
    id: 'sql',
    label: 'SQL 查询',
    ext: 'sql',
    badge: 'SQL',
    description: 'SQL 脚本高亮编辑',
    category: 'code',
  },
];

function createEmptyXlsxBytes(): Uint8Array {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['项目', '负责人', '状态', '备注'],
    ['示例条目 1', '', '进行中', '双击单元格即可编辑'],
    ['示例条目 2', '', '待开始', ''],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(buf);
}

function getDefaultContentForExtension(ext: string, baseTitle: string): string {
  switch (ext.toLowerCase()) {
    case 'md':
    case 'markdown':
    case 'mdx':
      return `# ${baseTitle}\n\n`;
    case 'csv':
      return '名称,分类,数值,备注\n示例 1,默认,100,双击单元格可编辑\n示例 2,默认,200,\n';
    case 'tsv':
      return '名称\t分类\t数值\t备注\n示例 1\t默认\t100\t\n';
    case 'json':
      return JSON.stringify(
        {
          name: baseTitle,
          version: '1.0.0',
          enabled: true,
          items: [],
        },
        null,
        2
      ) + '\n';
    case 'yaml':
    case 'yml':
      return `# ${baseTitle}\nname: ${baseTitle}\nversion: 1.0.0\nenabled: true\nitems:\n  - example\n`;
    case 'html':
    case 'htm':
      return `<!doctype html>\n<html lang="zh-CN">\n<head>\n  <meta charset="UTF-8" />\n  <title>${baseTitle}</title>\n  <style>\n    body { font-family: -apple-system, BlinkMacSystemFont, "Noto Sans SC", sans-serif; padding: 32px; color: #24221e; }\n  </style>\n</head>\n<body>\n  <h1>${baseTitle}</h1>\n  <p>在这里编写 HTML 内容，右侧会实时渲染预览。</p>\n</body>\n</html>\n`;
    case 'py':
      return `# ${baseTitle}\n\ndef main() -> None:\n    print("Hello from Paperlight")\n\n\nif __name__ == "__main__":\n    main()\n`;
    case 'ts':
    case 'tsx':
      return `// ${baseTitle}\n\nexport function greet(name: string): string {\n  return \`Hello, \${name}!\`;\n}\n`;
    case 'js':
    case 'jsx':
      return `// ${baseTitle}\n\nexport function greet(name) {\n  return \`Hello, \${name}!\`;\n}\n`;
    case 'sql':
      return `-- ${baseTitle}\nSELECT id, name, created_at\nFROM documents\nORDER BY created_at DESC\nLIMIT 20;\n`;
    case 'rs':
      return `// ${baseTitle}\n\nfn main() {\n    println!("Hello from Paperlight!");\n}\n`;
    default:
      return '';
  }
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
  const baseTitle = filename.replace(/\.[^.]+$/, '') || '未命名文档';

  if (ext === 'xlsx') {
    return {
      id: `new:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
      name: filename,
      extension: 'xlsx',
      format: 'spreadsheet',
      binaryContent: createEmptyXlsxBytes(),
      isDirty: true,
      lastModified: Date.now(),
    };
  }

  return {
    id: `new:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
    name: filename,
    extension: ext,
    format,
    textContent: getDefaultContentForExtension(ext, baseTitle),
    isDirty: true,
    lastModified: Date.now(),
  };
}
