import type { PaperlightDocument as Doc } from '../types/document';
import { detectDocumentFormat, getFileExtension } from '../utils/formatDetector.ts';
import { saveDocumentFile } from './fileService.ts';

export function withEdit(doc: Doc, edit: Pick<Doc, 'textContent' | 'sheets'>): Doc {
  return { ...doc, ...edit, revision: (doc.revision ?? 0) + 1, isDirty: true, lastModified: Date.now() };
}

// Only disk-backed edits with an established conflict-check baseline are eligible.
// Never let a background operation open a native file picker.
export function manualSaveReason(doc: Doc): string | undefined {
  if (doc.isSample || !doc.path) return '请按 Ctrl+S 选择首次保存位置';
  if (doc.pendingRead || !doc.diskVersion) return '缺少文件版本，请手动另存副本';
  if (doc.recovered) return '已恢复草稿，请先检查内容并按 Ctrl+S 确认保存';
  if (doc.requiresManualSave) return '可视化编辑可能改变原有标记，请检查源码后手动保存或另存';
  if (doc.format === 'spreadsheet') {
    if (!doc.sheets?.length || !(['csv', 'tsv'].includes(doc.extension) ||
        (doc.extension === 'xlsx' && doc.ownWorkbook))) return '为保护原工作簿，请先按 Ctrl+S 另存 XLSX 副本';
  } else if (doc.textContent === undefined || doc.binaryContent) return '请手动另存副本';
}

export async function writeSnapshot(doc: Doc, forceDialog: boolean, isOpenElsewhere: (path: string) => boolean) {
  let textContent = doc.textContent;
  let binaryContent = doc.binaryContent;
  let filename: string | undefined;
  let requireCopy = false;
  if (doc.sheets) {
    if (doc.extension === 'csv' || doc.extension === 'tsv') {
      if (doc.sheets.length !== 1) throw new Error('多工作表请导出为 XLSX');
      const codec = await import('../components/viewers/spreadsheet/xlsxCodec.ts');
      textContent = codec.serializeSheetToDelimited({ sheets: doc.sheets }, 0, doc.extension === 'tsv' ? '\t' : ',');
      binaryContent = undefined;
    } else {
      const { encodeXlsx } = await import('../components/viewers/spreadsheet/workbookWriter.ts');
      binaryContent = await encodeXlsx(doc.sheets);
      textContent = undefined;
      // The writer rebuilds a workbook. Only overwrite our own output, not a foreign original.
      requireCopy = !!doc.path && !doc.ownWorkbook;
      if (requireCopy || doc.extension !== 'xlsx') {
        filename = doc.name.replace(/\.[^.]+$/, '') + (requireCopy ? ' (副本)' : '') + '.xlsx';
      }
    }
  }
  if (textContent === undefined && !binaryContent) throw new Error('文档内容尚未就绪');
  const textEncoding = forceDialog && doc.textEncoding === 'gbk' ? 'utf-8' : doc.textEncoding;
  const result = await saveDocumentFile({ ...doc, textContent, binaryContent, textEncoding }, {
    filename, forceDialog: forceDialog || (!!doc.path && !!binaryContent && !doc.diskVersion),
    requireCopy, isOpenElsewhere,
  });
  return { ...result, textContent: result.savedMarkdown ?? textContent, binaryContent, requireCopy, textEncoding };
}

export function acknowledgeSave(current: Doc, snapshot: Doc, result: Awaited<ReturnType<typeof writeSnapshot>>): Doc {
  const changed = current.revision !== snapshot.revision;
  // A Save As can rewrite relative image paths while the user continues typing.
  // Keep the live buffer rooted in its original directory in that case.
  if (changed && snapshot.path && result.savedPath !== snapshot.path && result.savedMarkdown !== undefined) {
    return { ...current, isDirty: true };
  }
  return {
    ...current,
    name: result.savedName,
    extension: getFileExtension(result.savedName),
    format: detectDocumentFormat(result.savedName),
    path: result.savedPath,
    diskVersion: result.diskVersion,
    textEncoding: result.textEncoding,
    ownWorkbook: !!snapshot.sheets || current.ownWorkbook,
    isSample: false,
    isDirty: changed,
    ...(!changed && { textContent: result.textContent, binaryContent: result.binaryContent,
      requiresManualSave: false, recovered: false }),
  };
}
