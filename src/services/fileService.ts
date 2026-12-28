import type { PaperlightDocument, WorkspaceFileEntry } from '../types/document';
import {
  detectDocumentFormat,
  getFileExtension,
  getSupportedAcceptString,
  isBinaryFormat,
} from '../utils/formatDetector';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

function createDocId(name: string, path?: string): string {
  return path ? `path:${path}` : `mem:${name}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Open one or more files from local disk via Tauri native dialog or Web File API.
 */
export async function openLocalFiles(): Promise<PaperlightDocument[]> {
  if (isTauriRuntime()) {
    const [{ open }, { readFile, readTextFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);

    const selected = await open({
      multiple: true,
      title: '打开文档 — Paperlight',
      filters: [
        {
          name: '所有支持文档',
          extensions: [
            'md', 'markdown', 'mdx', 'docx', 'pdf', 'epub',
            'pptx', 'ppt', 'ppsx', 'potx', 'odp',
            'xlsx', 'xls', 'csv', 'tsv', 'ods', 'json', 'yaml', 'yml',
            'html', 'htm', 'xml', 'txt', 'js', 'ts', 'tsx', 'jsx',
            'py', 'rs', 'go', 'java', 'c', 'cpp', 'css', 'sql', 'sh', 'toml',
          ],
        },
        { name: '演示文稿 (PPT)', extensions: ['pptx', 'ppt', 'ppsx', 'potx', 'odp'] },
        { name: '电子表格 (Excel)', extensions: ['xlsx', 'xls', 'csv', 'tsv', 'ods'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });

    if (!selected) return [];
    const paths = Array.isArray(selected) ? selected : [selected];
    const docs: PaperlightDocument[] = [];

    for (const filePath of paths) {
      const name = filePath.split(/[\\/]/).pop() || filePath;
      const ext = getFileExtension(name);
      const format = detectDocumentFormat(name);
      if (isBinaryFormat(format, ext)) {
        const bytes = await readFile(filePath);
        docs.push({
          id: createDocId(name, filePath),
          name,
          path: filePath,
          extension: ext,
          format,
          binaryContent: new Uint8Array(bytes),
          isDirty: false,
          lastModified: Date.now(),
        });
      } else {
        const text = await readTextFile(filePath);
        docs.push({
          id: createDocId(name, filePath),
          name,
          path: filePath,
          extension: ext,
          format,
          textContent: text,
          isDirty: false,
          lastModified: Date.now(),
        });
      }
    }
    return docs;
  }

  // Browser fallback: File input picker
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = getSupportedAcceptString();
    input.onchange = async () => {
      const files = Array.from(input.files || []);
      const docs = await Promise.all(files.map(readBrowserFile));
      resolve(docs);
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
  const { readFile, readTextFile } = await import('@tauri-apps/plugin-fs');
  const name = filePath.split(/[\\/]/).pop() || filePath;
  const ext = getFileExtension(name);
  const format = detectDocumentFormat(name);

  if (isBinaryFormat(format, ext)) {
    const bytes = await readFile(filePath);
    return {
      id: createDocId(name, filePath),
      name,
      path: filePath,
      extension: ext,
      format,
      binaryContent: new Uint8Array(bytes),
      isDirty: false,
      lastModified: Date.now(),
    };
  }

  const text = await readTextFile(filePath);
  return {
    id: createDocId(name, filePath),
    name,
    path: filePath,
    extension: ext,
    format,
    textContent: text,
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

  const text = await file.text();
  return {
    id: createDocId(file.name),
    name: file.name,
    extension: ext,
    format,
    textContent: text,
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

export async function renameLocalFile(oldPath: string, newName: string): Promise<string> {
  const { rename } = await import('@tauri-apps/plugin-fs');
  const cleanName = newName.trim().replace(/[\\/]/g, '');
  if (!cleanName) throw new Error('文件名不能为空');
  const sepIdx = Math.max(oldPath.lastIndexOf('/'), oldPath.lastIndexOf('\\'));
  const dir = sepIdx >= 0 ? oldPath.slice(0, sepIdx + 1) : '';
  const newPath = `${dir}${cleanName}`;
  if (newPath !== oldPath) {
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
  overrideContent?: { text?: string; binary?: Uint8Array; filename?: string; forceDialog?: boolean }
): Promise<{ savedPath?: string; savedName: string }> {
  const filename = overrideContent?.filename || doc.name;
  const text = overrideContent?.text ?? doc.textContent;
  const binary = overrideContent?.binary ?? doc.binaryContent;

  if (isTauriRuntime()) {
    const [{ save }, { writeFile, writeTextFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);

    let targetPath =
      overrideContent?.forceDialog || overrideContent?.filename ? undefined : doc.path;
    if (!targetPath) {
      const picked = await save({
        defaultPath: doc.path || filename,
        title: overrideContent?.forceDialog ? '另存为 — Paperlight' : '保存文档 — Paperlight',
      });
      if (!picked) {
        throw new Error('CANCELLED');
      }
      targetPath = picked;
    }

    if (binary) {
      await writeFile(targetPath, binary);
    } else {
      await writeTextFile(targetPath, text ?? '');
    }
    const savedName = targetPath.split(/[\\/]/).pop() || filename;
    return { savedPath: targetPath, savedName };
  }

  // Web download fallback
  const blob = binary
    ? new Blob([new Uint8Array(binary)], { type: 'application/octet-stream' })
    : new Blob([text ?? ''], { type: 'text/plain;charset=utf-8' });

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
