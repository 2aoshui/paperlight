import type { PaperlightDocument } from '../../../types/document';
import { isFormulaCell } from './types.ts';

/** Check the committed model once after the idle delay, before writeSnapshot. */
export function canAutoSaveSheet(doc: PaperlightDocument): boolean {
  const { extension, sheets } = doc;
  if (doc.format !== 'spreadsheet' || doc.pendingRead || !sheets?.length) return false;
  if (extension === 'xlsx') return doc.ownWorkbook === true;
  if ((extension !== 'csv' && extension !== 'tsv') || sheets.length !== 1) return false;

  const [sheet] = sheets;
  const layout = sheet.delimited;
  if (!layout || layout.format !== (extension === 'tsv' ? '\t' : ',')) return false;
  // An import override needs a sep= directive if the reader cannot detect it.
  const supported = extension === 'tsv' ? ['\t'] : [',', '\t', ';', '|'];
  if (!supported.includes(layout.delimiter) && !/^\uFEFF?sep=/i.test(layout.prefix)) return false;

  // The delimited writer preserves row widths and endings, but these workbook
  // properties disappear on reopening, even for cells without a value.
  if (sheet.name !== 'Sheet1' || sheet.merges.length || sheet.frozenRows || sheet.autoFilter ||
      Object.keys(sheet.colWidths).length || Object.keys(sheet.rowHeights).length) return false;

  // Walk only populated cells. Imported "=..." fields have their original
  // token; a new formula would instead be replaced by its displayed result.
  for (const key in sheet.cells) {
    const cell = sheet.cells[key];
    if (cell.format || cell.source?.xlsx || cell.source?.numFmt || isFormulaCell(cell)) return false;
    if (cell.raw.startsWith('=') && cell.source?.csvToken === undefined) return false;
  }
  return true;
}
