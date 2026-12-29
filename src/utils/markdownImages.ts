import { mapMarkdownImages } from './markdownCodec.ts';

const imageTypes: Record<string, string> = {
  jpg: 'jpeg', jpeg: 'jpeg', png: 'png', gif: 'gif', webp: 'webp',
  avif: 'avif', bmp: 'bmp', svg: 'svg+xml',
};

export const imageAccept = Object.keys(imageTypes).map((ext) => '.' + ext).join(',');

function imageType(path: string) {
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase();
  return extension && Object.hasOwn(imageTypes, extension) ? imageTypes[extension] : undefined;
}

export function isImageFile(file: File) {
  return !!imageType(file.name) || (file.type.startsWith('image/') && Object.values(imageTypes).includes(file.type.slice(6)));
}

export function imageAlt(path: string) {
  return (path.split(/[\\/]/).pop() ?? '').replace(/\.[^.]+$/, '').replace(/[[\]\\\r\n]/g, '') || '图片';
}

function directory(path: string) {
  return path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

export function relativeImagePath(documentPath: string, src: string) {
  if (/^(?:[a-z][\w+.-]*:|[\\/])/i.test(src)) return;
  let relative = src.split(/[?#]/, 1)[0];
  try { relative = decodeURIComponent(relative); } catch { /* a literal percent in a file name */ }
  if (!imageType(relative) || /^[\\/]/.test(relative) || /[:\0]/.test(relative)) return;
  let parent = directory(documentPath);
  const separator = parent.endsWith('\\') ? '\\' : '/';
  for (const part of relative.split(/[\\/]/)) {
    if (!part || part === '.') continue;
    if (part === '..') {
      parent = directory(parent.slice(0, -1));
      if (!parent || parent === separator + separator) return;
    } else parent += part + separator;
  }
  return parent.slice(0, -1);
}

// Check the file contents before embedding bytes from a document-relative path
// in an exported file. A filename ending in ".png" alone is insufficient.
function checkedImage(bytes: Uint8Array, type?: string) {
  const head = new TextDecoder().decode(bytes.subarray(0, 512));
  const valid =
    (type === 'png' && bytes[0] === 0x89 && head.slice(1, 4) === 'PNG') ||
    (type === 'jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
    (type === 'gif' && /^GIF8[79]a/.test(head)) ||
    (type === 'webp' && head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') ||
    (type === 'avif' && head.slice(4, 8) === 'ftyp' && /avi[fs]/.test(head)) ||
    (type === 'bmp' && head.startsWith('BM')) ||
    (type === 'svg+xml' && /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]+>\s*)?<svg\b/i.test(head));
  if (!type || !valid) throw new Error('图片格式无效或暂不支持');
  return { bytes, type };
}

function dataUrl({ bytes, type }: ReturnType<typeof checkedImage>) {
  const chunks: string[] = [];
  // Split into multiples of three so only the last chunk receives padding.
  for (let start = 0; start < bytes.length; start += 24576) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(start, start + 24576))));
  }
  return 'data:image/' + type + ';base64,' + chunks.join('');
}

function embeddedImage(src: string) {
  const match = /^data:image\/([\w+.-]+)(?:;charset=[\w-]+)?;base64,/i.exec(src);
  if (!match) return;
  const type = imageTypes[match[1]] ?? match[1];
  if (!Object.values(imageTypes).includes(type)) return;
  try {
    const binary = atob(src.slice(match[0].length));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return checkedImage(bytes, type);
  } catch {
    // Preserve unrecognized or malformed URIs verbatim.
    return;
  }
}

type AssetFiles = Pick<typeof import('@tauri-apps/plugin-fs'), 'readFile' | 'mkdir' | 'writeFile'>;

async function diskImage(path: string, fs: Pick<AssetFiles, 'readFile'>) {
  try {
    return checkedImage(await fs.readFile(path), imageType(path));
  } catch {
    throw new Error('无法读取图片，请检查路径和格式：' + path);
  }
}

export async function fileImage(file: File) {
  const type = imageType(file.name) ?? file.type.slice(6);
  return dataUrl(checkedImage(new Uint8Array(await file.arrayBuffer()), type));
}

export async function localImage(path: string) {
  return dataUrl(await diskImage(path, await import('@tauri-apps/plugin-fs')));
}

export async function inlineLocalImages(md: string, documentPath: string, fs?: Pick<AssetFiles, 'readFile'>) {
  return mapMarkdownImages(md, async (src) => {
    const path = relativeImagePath(documentPath, src);
    return path ? dataUrl(await diskImage(path, fs ?? await import('@tauri-apps/plugin-fs'))) : src;
  });
}

export async function saveMarkdownImages(
  md: string, originalPath: string | undefined, targetPath: string, fs: AssetFiles
) {
  const base = directory(targetPath);
  const folder = targetPath.slice(base.length).replace(/\.[^.]+$/, '') + '.assets';
  const assetDir = base + folder;
  let ready = false;
  return mapMarkdownImages(md, async (src) => {
    const path = originalPath && originalPath !== targetPath && relativeImagePath(originalPath, src);
    const image = path ? await diskImage(path, fs) : embeddedImage(src);
    if (!image) return src;
    if (!ready) {
      await fs.mkdir(assetDir, { recursive: true });
      ready = true;
    }
    const ext = image.type === 'svg+xml' ? 'svg' : image.type === 'jpeg' ? 'jpg' : image.type;
    const name = crypto.randomUUID() + '.' + ext;
    await fs.writeFile(assetDir + (base.endsWith('\\') ? '\\' : '/') + name, image.bytes, { createNew: true });
    const encoded = encodeURIComponent(folder).replaceAll('(', '%28').replaceAll(')', '%29');
    return './' + encoded + '/' + name;
  });
}
