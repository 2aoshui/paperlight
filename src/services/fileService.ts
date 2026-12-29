import type { PaperlightDocument, WorkspaceFileEntry } from '../types/document';
import {
  detectDocumentFormat,
  getFileExtension,
  getSupportedAcceptString,
  isBinaryFormat,
  PRESENTATION_EXTS,
  SPREADSHEET_EXTS,
  SUPPORTED_EXTENSIONS,
  WORD_EXTS,
} from '../utils/formatDetector.ts';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

function createDocId(name: string): string {
  return `mem:${name}:${crypto.randomUUID()}`;
}

export function pathKey(path: string): string {
  return /^[a-z]:[\\/]|^\\\\/i.test(path) ? path.replaceAll('/', '\\').toLowerCase() : path;
}

async function fileVersion(path: string) {
  const { lstat } = await import('@tauri-apps/plugin-fs');
  const info = await lstat(path);
  return { info, version: [info.mtime?.getTime(), info.size, info.ino].join(':') };
}

// Older Chinese reports often arrive in GBK. Build the reverse map only
// for these documents and require a byte-for-byte round trip on import.
let gbk: Map<string, number> | undefined;
export function encodeText(value: string, encoding?: PaperlightDocument['textEncoding']) {
  if (encoding !== 'gbk') return new TextEncoder().encode(value);
  if (!gbk) {
    gbk = new Map([['€', 128]]);
    const decoder = new TextDecoder('gbk');
    const pair = new Uint8Array(2);
    for (let hi = 129; hi <= 254; hi++) {
      pair[0] = hi;
      for (let lo = 64; lo <= 254; lo++) {
        if (lo === 127) continue;
        pair[1] = lo;
        const char = decoder.decode(pair);
        if (char.length === 1 && char !== '�' && !gbk.has(char)) gbk.set(char, hi * 256 + lo);
      }
    }
  }
  const out = new Uint8Array(value.length * 2);
  let index = 0;
  for (const ch of value) {
    const code = ch.charCodeAt(0) < 128 ? ch.charCodeAt(0) : gbk.get(ch);
    if (code === undefined) throw new Error('新内容包含 GBK 无法表示的字符，请另存为 UTF-8 副本');
    if (code > 255) out[index++] = code >> 8;
    out[index++] = code & 255;
  }
  return out.subarray(0, index);
}

function decodeText(bytes: Uint8Array, report = false) {
  try {
    return {
      textContent: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      textEncoding: 'utf-8' as const,
      utf8Bom: bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
    };
  } catch {
    if (report) {
      try {
        const textContent = new TextDecoder('gbk', { fatal: true }).decode(bytes);
        const check = encodeText(textContent, 'gbk');
        if (check.length === bytes.length && bytes.every((value, i) => value === check[i])) {
          return { textContent, textEncoding: 'gbk' as const };
        }
      } catch { /* Report the unsupported encoding below. */ }
    }
    throw new Error('无法按 UTF-8 无损读取文件，请先转换编码并另存副本');
  }
}

/**
 * Open one or more files from local disk via Tauri native dialog or Web File API.
 */
export async function openLocalFiles(): Promise<PaperlightDocument[]> {
  if (isTauriRuntime()) {
    const { open } = await import('@tauri-apps/plugin-dialog');

    const selected = await open({
      multiple: true,
      title: '打开文档 — Paperlight',
      filters: [
        { name: '所有支持文档', extensions: SUPPORTED_EXTENSIONS },
        { name: '文字文档 (Word / WPS / ODT / RTF)', extensions: [...WORD_EXTS] },
        { name: '演示文稿 (PPT)', extensions: [...PRESENTATION_EXTS] },
        { name: '电子表格 (Excel)', extensions: [...SPREADSHEET_EXTS] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });

    if (!selected) return [];
    const paths = Array.isArray(selected) ? selected : [selected];
    return Promise.all(paths.map(readTauriFileByPath));
  }

  // Browser fallback: File input picker
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = getSupportedAcceptString();
    input.oncancel = () => resolve([]);
    input.onchange = () => {
      const files = Array.from(input.files || []);
      Promise.all(files.map(readBrowserFile)).then(resolve, reject);
    };
    input.click();
  });
}

/**
 * Open a folder in Tauri to display in the sidebar file tree.
 */
export async function openLocalFolder(): Promise<{
  rootName: string;
  rootPath: string;
  entries: WorkspaceFileEntry[];
} | null> {
  if (isTauriRuntime()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const dirPath = await open({
      directory: true,
      multiple: false,
      title: '打开文件夹 — Paperlight',
    });
    if (!dirPath || Array.isArray(dirPath)) return null;
    return readTauriDirByPath(dirPath);
  }

  return null;
}

export async function readTauriFileByPath(filePath: string): Promise<PaperlightDocument> {
  const { readFile } = await import('@tauri-apps/plugin-fs');
  const name = filePath.split(/[\\/]/).pop() || filePath;
  const ext = getFileExtension(name);
  const format = detectDocumentFormat(name);

  const binary = isBinaryFormat(format, ext);
  const editable = !binary || format === 'spreadsheet';
  const version = editable ? (await fileVersion(filePath)).version : undefined;
  const bytes = await readFile(filePath);
  if (editable && version !== (await fileVersion(filePath)).version) {
    throw new Error('读取期间文件已被其他程序修改，请重新打开');
  }
  const decoded = binary ? undefined : decodeText(bytes, format === 'spreadsheet');
  const text = decoded?.textContent;
  const lineEnding = format !== 'spreadsheet' && text?.includes('\r')
    ? (!/(^|[^\r])\n|\r(?!\n)/.test(text) ? '\r\n' : !text.includes('\n') ? '\r' : undefined)
    : undefined;
  return {
    id: createDocId(name),
    lineEnding,
    name,
    path: filePath,
    extension: ext,
    format,
    ...(binary ? { binaryContent: bytes } : decoded),
    diskVersion: version,
    isDirty: false,
    lastModified: Date.now(),
  };
}

/**
 * Convert a standard Web File object (from Drag & Drop or <input type="file">) into PaperlightDocument.
 */
export async function readBrowserFile(file: File): Promise<PaperlightDocument> {
  const ext = getFileExtension(file.name);
  const format = detectDocumentFormat(file.name);

  if (isBinaryFormat(format, ext)) {
    const buffer = await file.arrayBuffer();
    return {
      id: createDocId(file.name),
      name: file.name,
      extension: ext,
      format,
      binaryContent: new Uint8Array(buffer),
      isDirty: false,
      lastModified: file.lastModified || Date.now(),
    };
  }

  const text = decodeText(new Uint8Array(await file.arrayBuffer()), format === 'spreadsheet');
  return {
    id: createDocId(file.name),
    name: file.name,
    extension: ext,
    format,
    ...text,
    isDirty: false,
    lastModified: file.lastModified || Date.now(),
  };
}

export async function readTauriDirByPath(dirPath: string): Promise<{
  rootName: string;
  rootPath: string;
  entries: WorkspaceFileEntry[];
}> {
  const { readDir } = await import('@tauri-apps/plugin-fs');
  const rootName = dirPath.split(/[\\/]/).pop() || dirPath;
  const rawEntries = await readDir(dirPath);
  const sep = dirPath.includes('\\') ? '\\' : '/';
  const normalizedRoot = dirPath.replace(/[\\/]+$/, '');
  const entries: WorkspaceFileEntry[] = rawEntries
    .filter((e) => !e.name.startsWith('.'))
    .map((e) => ({
      name: e.name,
      path: `${normalizedRoot}${sep}${e.name}`,
      isDir: e.isDirectory,
      extension: e.isDirectory ? undefined : getFileExtension(e.name),
    }))
    .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));

  return { rootName, rootPath: dirPath, entries };
}

export function assertCompatibleExtension(source: string, target: string) {
  if (getFileExtension(source) === getFileExtension(target)) return;
  if ([source, target].some((name) => {
    const format = detectDocumentFormat(name);
    return format === 'spreadsheet' || isBinaryFormat(format, getFileExtension(name));
  })) {
    throw new Error(`重命名和保存不会转换文件格式，请保留 .${getFileExtension(source)} 扩展名`);
  }
}

export async function renameLocalFile(oldPath: string, newName: string): Promise<string> {
  const { rename, exists } = await import('@tauri-apps/plugin-fs');
  const cleanName = newName.trim().replace(/[\\/]/g, '');
  if (!cleanName) throw new Error('文件名不能为空');
  const sepIdx = Math.max(oldPath.lastIndexOf('/'), oldPath.lastIndexOf('\\'));
  const dir = sepIdx >= 0 ? oldPath.slice(0, sepIdx + 1) : '';
  const newPath = `${dir}${cleanName}`;
  if (newPath !== oldPath) {
    if (await exists(newPath)) throw new Error('已存在同名文件，请选择其他名称');
    await rename(oldPath, newPath);
  }
  return newPath;
}

/**
 * Save text or binary file via Tauri FS or browser download fallback.
 * Pass forceDialog: true for "Save As..." behavior.
 */
export async function saveDocumentFile(
  doc: PaperlightDocument,
  overrideContent?: {
    text?: string; binary?: Uint8Array; filename?: string; forceDialog?: boolean;
    requireCopy?: boolean; isOpenElsewhere?: (path: string) => boolean;
  }
): Promise<{ savedPath?: string; savedName: string; diskVersion?: string; savedMarkdown?: string }> {
  const filename = overrideContent?.filename || doc.name;
  const content = overrideContent?.text ?? doc.textContent ?? '';
  const bom = doc.utf8Bom ? '\uFEFF' : '';
  const binary = overrideContent?.binary ?? doc.binaryContent;

  if (isTauriRuntime()) {
    const [{ save }, fs] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);
    const { exists, writeFile, rename, remove } = fs;

    let targetPath =
      overrideContent?.forceDialog || overrideContent?.filename || overrideContent?.requireCopy ? undefined : doc.path;
    if (!targetPath) {
      const picked = await save({
        defaultPath: overrideContent?.filename || doc.path || filename,
        title: overrideContent?.requireCopy ? '保留原工作簿，另存 XLSX 副本' :
          overrideContent?.forceDialog ? '另存为 — Paperlight' : '保存文档 — Paperlight',
      });
      if (!picked) {
        throw new Error('CANCELLED');
      }
      targetPath = picked;
    }

    const sameFile = doc.path && pathKey(targetPath) === pathKey(doc.path);
    if (sameFile && overrideContent?.requireCopy) throw new Error('请另选文件名，保留原工作簿');
    if (overrideContent?.isOpenElsewhere?.(targetPath)) throw new Error('目标已在其他标签中打开');
    assertCompatibleExtension(filename, targetPath);
    const existing = await exists(targetPath) ? await fileVersion(targetPath) : undefined;
    if (sameFile && (!existing || !doc.diskVersion || existing.version !== doc.diskVersion)) {
      throw new Error('磁盘文件已改变或被移动，请另存副本或重新加载');
    }
    if (existing && (existing.info.readonly || existing.info.isSymlink || !existing.info.isFile)) {
      throw new Error('无法安全替换此文件，请另存副本');
    }
    const temp = targetPath + '.paperlight-' + crypto.randomUUID() + '.tmp';
    let savedMarkdown: string | undefined;
    if (!binary && doc.format === 'markdown' && (!sameFile || /data:image\//i.test(content))) {
      const { saveMarkdownImages } = await import('../utils/markdownImages.ts');
      savedMarkdown = await saveMarkdownImages(content, sameFile ? targetPath : doc.path, targetPath, fs);
    }
    const value = savedMarkdown ?? content;
    const text = bom + (doc.lineEnding ? value.replace(/\r\n?|\n/g, doc.lineEnding) : value);
    const data = binary ?? encodeText(text, doc.textEncoding);
    try {
      const mode = existing?.info.mode;
      await writeFile(temp, data, { createNew: true, mode: mode == null ? undefined : mode & 0o777 });
      const current = await exists(targetPath) ? await fileVersion(targetPath) : undefined;
      if (current?.version !== existing?.version || overrideContent?.isOpenElsewhere?.(targetPath)) {
        throw new Error('保存期间目标文件发生变化，请另存副本');
      }
      await rename(temp, targetPath);
    } catch (err) {
      await remove(temp).catch(() => {});
      throw err;
    }
    const savedName = targetPath.split(/[\\/]/).pop() || filename;
    return { savedPath: targetPath, savedName, savedMarkdown, diskVersion: (await fileVersion(targetPath)).version };
  }

  // Web download fallback
  const blob = binary
    ? new Blob([new Uint8Array(binary)], { type: 'application/octet-stream' })
    : new Blob([bom, content], { type: 'text/plain;charset=utf-8' });

  triggerBlobDownload(blob, filename);
  return { savedName: filename };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
