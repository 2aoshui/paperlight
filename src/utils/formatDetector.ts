import type { DocumentFormat } from '../types/document';

const MARKDOWN_EXTS = new Set(['md', 'markdown', 'mdown', 'mkd', 'mdx']);
const PRESENTATION_EXTS = new Set(['pptx', 'ppt', 'ppsx', 'potx', 'odp']);
const SPREADSHEET_EXTS = new Set(['xlsx', 'xls', 'csv', 'tsv', 'ods']);
const JSON_EXTS = new Set(['json', 'jsonc', 'geojson']);
const YAML_EXTS = new Set(['yaml', 'yml']);
const HTML_EXTS = new Set(['html', 'htm', 'xhtml']);
const CODE_EXTS = new Set([
  'js', 'mjs', 'cjs', 'jsx',
  'ts', 'mts', 'cts', 'tsx',
  'py', 'pyw',
  'rs', 'go', 'java', 'kt', 'kts', 'swift',
  'c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'cs',
  'css', 'scss', 'sass', 'less',
  'xml', 'svg', 'plist', 'vue', 'svelte',
  'sql', 'graphql', 'gql',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat',
  'toml', 'ini', 'cfg', 'conf', 'env', 'properties',
  'dockerfile', 'makefile', 'cmake', 'rb', 'php', 'lua', 'r',
]);

export function getFileExtension(filename: string): string {
  const base = filename.split(/[\\/]/).pop() || filename;
  const lower = base.toLowerCase();
  if (lower === 'dockerfile') return 'dockerfile';
  if (lower === 'makefile') return 'makefile';
  const lastDot = lower.lastIndexOf('.');
  if (lastDot <= 0) return 'txt';
  return lower.slice(lastDot + 1);
}

export function detectDocumentFormat(filename: string): DocumentFormat {
  const ext = getFileExtension(filename);
  if (MARKDOWN_EXTS.has(ext)) return 'markdown';
  if (ext === 'docx') return 'docx';
  if (ext === 'pdf') return 'pdf';
  if (PRESENTATION_EXTS.has(ext)) return 'presentation';
  if (SPREADSHEET_EXTS.has(ext)) return 'spreadsheet';
  if (JSON_EXTS.has(ext)) return 'json';
  if (YAML_EXTS.has(ext)) return 'yaml';
  if (HTML_EXTS.has(ext)) return 'html';
  if (ext === 'epub') return 'epub';
  if (CODE_EXTS.has(ext)) return 'code';
  return 'text';
}

export function isBinaryFormat(format: DocumentFormat, extension?: string): boolean {
  if (format === 'docx' || format === 'pdf' || format === 'epub' || format === 'presentation') return true;
  if (format === 'spreadsheet') {
    const ext = (extension || '').toLowerCase();
    return ext === 'xlsx' || ext === 'xls' || ext === 'ods';
  }
  return false;
}

export function getFormatDisplayLabel(format: DocumentFormat, ext?: string): string {
  switch (format) {
    case 'markdown':
      return 'Markdown';
    case 'docx':
      return 'Word (.docx)';
    case 'pdf':
      return 'PDF 文档';
    case 'presentation':
      return ext ? `${ext.toUpperCase()} 演示文稿` : 'PPT 演示文稿';
    case 'spreadsheet':
      return ext ? ext.toUpperCase() + ' 表格' : '表格';
    case 'json':
      return 'JSON';
    case 'yaml':
      return 'YAML';
    case 'html':
      return 'HTML';
    case 'epub':
      return 'EPUB 电子书';
    case 'code':
      return ext ? ext.toUpperCase() + ' 代码' : '代码';
    case 'text':
      return '纯文本';
  }
}

export function getFormatBadge(format: DocumentFormat, ext?: string): string {
  switch (format) {
    case 'markdown':
      return 'MD';
    case 'docx':
      return 'DOC';
    case 'pdf':
      return 'PDF';
    case 'presentation':
      return (ext || 'PPT').toUpperCase().slice(0, 4);
    case 'spreadsheet':
      return (ext || 'XLS').toUpperCase().slice(0, 4);
    case 'json':
      return 'JSON';
    case 'yaml':
      return 'YAML';
    case 'html':
      return 'HTML';
    case 'epub':
      return 'EPUB';
    case 'code':
      return (ext || 'CODE').toUpperCase().slice(0, 4);
    case 'text':
      return 'TXT';
  }
}

export function getSupportedAcceptString(): string {
  return [
    '.md,.markdown,.mdx',
    '.docx,.pdf,.epub',
    '.pptx,.ppt,.ppsx,.potx,.odp',
    '.xlsx,.xls,.csv,.tsv,.ods',
    '.json,.yaml,.yml',
    '.html,.htm,.xml,.svg',
    '.txt,.log,.ini,.toml,.env',
    '.js,.ts,.tsx,.jsx,.py,.rs,.go,.java,.c,.cpp,.h,.css,.scss,.sql,.sh',
  ].join(',');
}

export function computeTextStats(text: string) {
  const trimmed = text.trim();
  if (!trimmed) {
    return { words: 0, chars: 0, lines: 1, readingMinutes: 0 };
  }
  const cjkMatches = trimmed.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjk = trimmed.replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g, ' ');
  const latinWords = nonCjk.split(/\s+/).filter(Boolean).length;
  const words = cjkCount + latinWords;
  const chars = text.replace(/\r?\n/g, '').length;
  const lines = text.split(/\r?\n/).length;
  const readingMinutes = Math.max(1, Math.ceil(words / 280));
  return { words, chars, lines, readingMinutes };
}
