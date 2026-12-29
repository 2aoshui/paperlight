import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { createWorkbookEvaluator } from './formulaEngine.ts';
import { parseDelimited, serializeDelimited } from './delimited.ts';
import {
  cellKey,
  coordToA1,
  DEFAULT_COL_WIDTH,
  DEFAULT_ROW_HEIGHT,
  isFormulaCell,
  MIN_GRID_COLS,
  MIN_GRID_ROWS,
  parseCellKey,
  type CellData,
  type CellFormat,
  type CellNumberFormat,
  type CellRange,
  type SheetModel,
  type WorkbookModel,
} from './types.ts';

// ============================================================================
// OOXML Style Reader (reads cell styles from xl/styles.xml + sheet*.xml)
// ============================================================================

function parseXml(xml: string): Document {
  return new DOMParser().parseFromString(xml, 'application/xml');
}

function normalizeArgbToHex(argb: string | null): string | undefined {
  if (!argb) return undefined;
  const clean = argb.replace(/^#/, '').toUpperCase();
  if (clean.length === 8) return `#${clean.slice(2)}`;
  if (clean.length === 6) return `#${clean}`;
  return undefined;
}

function numFmtCodeToKind(code?: string): CellNumberFormat | undefined {
  if (!code || code === 'General') return undefined;
  if (code.includes('%')) return 'percent';
  if (/[¥$€£]/.test(code)) return 'currency';
  if (/yyyy|mm-dd|m\/d/i.test(code)) return 'date';
  if (code.includes('#,##0.00') || code.includes('0.00')) return 'number';
  if (code === '#,##0' || code === '0') return 'integer';
  return undefined;
}

async function readXlsxStylesMap(binary: Uint8Array, frozenRows: number[]): Promise<Map<number, Record<string, CellFormat>>> {
  const sheetStyles = new Map<number, Record<string, CellFormat>>();
  if (binary.length < 4 || binary[0] !== 0x50 || binary[1] !== 0x4b) return sheetStyles;

  try {
    const zip = await JSZip.loadAsync(binary);
    const stylesFile = zip.file('xl/styles.xml');
    const xfs = stylesFile && typeof DOMParser !== 'undefined'
      ? parseStyles(parseXml(await stylesFile.async('string')))
      : [];
    const hasStyles = xfs.some((xf) => Object.keys(xf).length > 0);

    const sheetPaths = worksheetPaths(zip);
    for (let sIdx = 0; sIdx < sheetPaths.length; sIdx++) {
      const sf = zip.file(sheetPaths[sIdx]);
      if (!sf) continue;
      const xml = await sf.async('string');
      const pane = xml.match(/<(?:\w+:)?pane\b[^>]*>/)?.[0];
      if (pane && /\bstate=["']frozen(?:Split)?["']/.test(pane)) {
        frozenRows[sIdx] = Number(pane.match(/\bySplit=["'](\d+)["']/)?.[1] || 0);
      }
      if (!hasStyles) continue;
      const cNodes = parseXml(xml).getElementsByTagName('c');
      const map: Record<string, CellFormat> = {};
      for (let i = 0; i < cNodes.length; i++) {
        const c = cNodes[i];
        const ref = c.getAttribute('r');
        const sAttr = c.getAttribute('s');
        if (!ref || sAttr === null) continue;
        const xf = xfs[Number(sAttr)];
        if (xf && Object.keys(xf).length > 0) map[ref] = xf;
      }
      sheetStyles.set(sIdx, map);
    }
  } catch {
    // Gracefully ignore malformed style XML and still show data
  }
  return sheetStyles;
}

function worksheetPaths(zip: JSZip): string[] {
  return Object.keys(zip.files)
    .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
    .sort((a, b) => Number(a.match(/sheet(\d+)/i)?.[1]) - Number(b.match(/sheet(\d+)/i)?.[1]));
}

function parseStyles(stylesXml: Document): CellFormat[] {

    // 1. Custom numFmts
    const numFmts: Record<number, string> = {
      1: '0',
      2: '0.00',
      3: '#,##0',
      4: '#,##0.00',
      9: '0%',
      10: '0.00%',
      14: 'yyyy-mm-dd',
      164: '¥#,##0.00',
    };
    const numFmtNodes = stylesXml.getElementsByTagName('numFmt');
    for (let i = 0; i < numFmtNodes.length; i++) {
      const id = Number(numFmtNodes[i].getAttribute('numFmtId') || -1);
      const code = numFmtNodes[i].getAttribute('formatCode') || '';
      if (id >= 0) numFmts[id] = code;
    }

    // 2. Fonts
    interface ParsedFont {
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      strikethrough?: boolean;
      fontSize?: number;
      color?: string;
    }
    const fonts: ParsedFont[] = [];
    const fontsRoot = stylesXml.getElementsByTagName('fonts')[0];
    if (fontsRoot) {
      const fontNodes = fontsRoot.getElementsByTagName('font');
      for (let i = 0; i < fontNodes.length; i++) {
        const f = fontNodes[i];
        const b = f.getElementsByTagName('b')[0];
        const it = f.getElementsByTagName('i')[0];
        const u = f.getElementsByTagName('u')[0];
        const strike = f.getElementsByTagName('strike')[0];
        const sz = f.getElementsByTagName('sz')[0];
        const clr = f.getElementsByTagName('color')[0];
        fonts.push({
          bold: b ? b.getAttribute('val') !== '0' : undefined,
          italic: it ? it.getAttribute('val') !== '0' : undefined,
          underline: u ? u.getAttribute('val') !== 'none' : undefined,
          strikethrough: strike ? strike.getAttribute('val') !== '0' : undefined,
          fontSize: sz ? Math.round(Number(sz.getAttribute('val') || 11) * 1.15) : undefined,
          color: normalizeArgbToHex(clr?.getAttribute('rgb') || null),
        });
      }
    }

    // 3. Fills
    const fills: Array<string | undefined> = [];
    const fillsRoot = stylesXml.getElementsByTagName('fills')[0];
    if (fillsRoot) {
      const fillNodes = fillsRoot.getElementsByTagName('fill');
      for (let i = 0; i < fillNodes.length; i++) {
        const pf = fillNodes[i].getElementsByTagName('patternFill')[0];
        const pt = pf?.getAttribute('patternType');
        if (pf && pt === 'solid') {
          const fg = pf.getElementsByTagName('fgColor')[0];
          fills.push(normalizeArgbToHex(fg?.getAttribute('rgb') || null));
        } else {
          fills.push(undefined);
        }
      }
    }

    // 4. Borders
    const borders: Array<CellFormat['borders']> = [];
    const bordersRoot = stylesXml.getElementsByTagName('borders')[0];
    if (bordersRoot) {
      const bNodes = bordersRoot.getElementsByTagName('border');
      for (let i = 0; i < bNodes.length; i++) {
        const b = bNodes[i];
        const hasSide = (name: string) => {
          const el = b.getElementsByTagName(name)[0];
          return Boolean(el && el.getAttribute('style') && el.getAttribute('style') !== 'none');
        };
        const top = hasSide('top');
        const right = hasSide('right');
        const bottom = hasSide('bottom');
        const left = hasSide('left');
        borders.push(top || right || bottom || left ? { top, right, bottom, left } : undefined);
      }
    }

    // 5. cellXfs
    const xfs: CellFormat[] = [];
    const cellXfsRoot = stylesXml.getElementsByTagName('cellXfs')[0];
    if (cellXfsRoot) {
      const xfNodes = cellXfsRoot.getElementsByTagName('xf');
      for (let i = 0; i < xfNodes.length; i++) {
        const xf = xfNodes[i];
        const fontId = Number(xf.getAttribute('fontId') || 0);
        const fillId = Number(xf.getAttribute('fillId') || 0);
        const borderId = Number(xf.getAttribute('borderId') || 0);
        const numFmtId = Number(xf.getAttribute('numFmtId') || 0);

        const alignNode = xf.getElementsByTagName('alignment')[0];
        const h = alignNode?.getAttribute('horizontal');
        const v = alignNode?.getAttribute('vertical');
        const wrap = alignNode?.getAttribute('wrapText') === '1';

        const f = fonts[fontId] || {};
        const fmt: CellFormat = {};
        if (f.bold) fmt.bold = true;
        if (f.italic) fmt.italic = true;
        if (f.underline) fmt.underline = true;
        if (f.strikethrough) fmt.strikethrough = true;
        if (f.fontSize && f.fontSize !== 13) fmt.fontSize = f.fontSize;
        if (f.color && f.color !== '#000000') fmt.color = f.color;
        if (fills[fillId]) fmt.bgColor = fills[fillId];
        if (borders[borderId]) fmt.borders = borders[borderId];
        if (h === 'left' || h === 'center' || h === 'right') fmt.align = h;
        if (v === 'top' || v === 'center' || v === 'bottom') {
          fmt.valign = v === 'center' ? 'middle' : v;
        }
        if (wrap) fmt.wrapText = true;
        const nf = numFmtCodeToKind(numFmts[numFmtId]);
        if (nf) fmt.numFmt = nf;
        xfs.push(fmt);
      }
    }

    return xfs;
}

// ============================================================================
// Import Workbook (.xlsx / .xls / .ods / .csv / .tsv)
// ============================================================================

// SheetJS 0.18 reads <author> as raw XML bytes even when it correctly decodes
// the note text. Decode once on import so writing a copy does not corrupt names.
function decodeAuthor(name: string): string {
  if (/[\u0080-\u00ff]/.test(name) && !/[\u0100-\uffff]/.test(name)) {
    try {
      const bytes = Uint8Array.from(name, (ch) => ch.charCodeAt(0));
      name = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      // Already a Unicode author name.
    }
  }
  return name.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

export async function parseWorkbookFromInput(
  extension: string,
  binaryContent?: Uint8Array,
  textContent?: string
): Promise<WorkbookModel> {
  const ext = extension.toLowerCase();
  if (ext === 'csv' || ext === 'tsv') {
    const text = textContent ?? new TextDecoder('utf-8', { ignoreBOM: true }).decode(binaryContent);
    return { sheets: [parseDelimited(text, ext === 'tsv' ? '\t' : ',')] };
  }
  let wb: XLSX.WorkBook;
  const frozenRows: number[] = [];
  let stylesBySheet = new Map<number, Record<string, CellFormat>>();

  if (binaryContent) {
    wb = XLSX.read(binaryContent, {
      type: 'array',
      cellFormula: true,
      cellNF: true,
      cellStyles: true,
    });
    if (ext === 'xlsx') {
      stylesBySheet = await readXlsxStylesMap(binaryContent, frozenRows);
    }
  } else {
    wb = XLSX.read(textContent || '', { type: 'string' });
  }

  const sheets: SheetModel[] = wb.SheetNames.map((sheetName, sIdx) => {
    const ws = wb.Sheets[sheetName];
    const refStr = ws['!ref'];
    const range = refStr ? XLSX.utils.decode_range(refStr) : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
    const cells: Record<string, CellData> = {};
    const styleMap = stylesBySheet.get(sIdx) || {};

    let maxRow = range.e.r;
    let maxCol = range.e.c;

    for (const addr of Object.keys(ws)) {
      if (addr.startsWith('!')) continue;
      const cellObj = ws[addr] as XLSX.CellObject;
      if (!cellObj) continue;
      const pos = XLSX.utils.decode_cell(addr);
      if (pos.r > maxRow) maxRow = pos.r;
      if (pos.c > maxCol) maxCol = pos.c;

      let raw = '';
      if (cellObj.f) {
        raw = `=${cellObj.f}`;
      } else if (cellObj.v !== undefined && cellObj.v !== null) {
        if (cellObj.t === 'b') raw = cellObj.v ? 'TRUE' : 'FALSE';
        else raw = String(cellObj.v);
      }

      const fmt: CellFormat = { ...(styleMap[addr] || {}) };
      if (!fmt.numFmt && typeof cellObj.z === 'string') {
        const inferred = numFmtCodeToKind(cellObj.z);
        if (inferred) fmt.numFmt = inferred;
      }

      if (raw !== '' || Object.keys(fmt).length > 0 || cellObj.c || cellObj.l || cellObj.t === 's') {
        const { t, v, f, c, l, z, w } = cellObj;
        if (c && ext === 'xlsx') {
          for (const note of c) if (note.a && !note.T) note.a = decodeAuthor(note.a);
        }
        cells[cellKey(pos.r, pos.c)] = {
          raw,
          format: Object.keys(fmt).length > 0 ? fmt : undefined,
          source: { raw, xlsx: { t, v, f, c, l, z, w }, numFmt: fmt.numFmt },
        };
      }
    }

    const colWidths: Record<number, number> = {};
    const wsCols = ws['!cols'];
    if (Array.isArray(wsCols)) {
      wsCols.forEach((colInfo, cIdx) => {
        if (!colInfo) return;
        if (colInfo.wpx && colInfo.wpx > 30) {
          colWidths[cIdx] = Math.round(colInfo.wpx);
        } else if (colInfo.wch && colInfo.wch > 3) {
          colWidths[cIdx] = Math.round(colInfo.wch * 8.5 + 18);
        }
      });
    }

    const rowHeights: Record<number, number> = {};
    const wsRows = ws['!rows'];
    if (Array.isArray(wsRows)) {
      wsRows.forEach((rowInfo, rIdx) => {
        if (!rowInfo) return;
        if (rowInfo.hpx && rowInfo.hpx >= 18) {
          rowHeights[rIdx] = Math.round(rowInfo.hpx);
        } else if (rowInfo.hpt && rowInfo.hpt >= 14) {
          rowHeights[rIdx] = Math.round(rowInfo.hpt * 1.35);
        }
      });
    }

    const merges: CellRange[] = Array.isArray(ws['!merges'])
      ? ws['!merges'].map((m) => ({ r1: m.s.r, c1: m.s.c, r2: m.e.r, c2: m.e.c }))
      : [];

    return {
      id: `sheet-${sIdx}-${Date.now()}`,
      name: sheetName,
      rowCount: Math.max(MIN_GRID_ROWS, maxRow + 16),
      colCount: Math.max(MIN_GRID_COLS, maxCol + 8),
      cells,
      colWidths,
      rowHeights,
      merges,
      frozenRows: frozenRows[sIdx] || 0,
      autoFilter: ws['!autofilter']?.ref,
    };
  });

  if (sheets.length === 0) {
    sheets.push({
      id: `sheet-0-${Date.now()}`,
      name: 'Sheet1',
      rowCount: MIN_GRID_ROWS,
      colCount: MIN_GRID_COLS,
      cells: {},
      colWidths: {},
      rowHeights: {},
      merges: [],
      frozenRows: 0,
    });
  }

  return { sheets };
}

// ============================================================================
// Export Workbook to Styled .xlsx (OOXML ZIP post-processed with styles.xml)
// ============================================================================

function hexToArgb(hex?: string): string {
  if (!hex) return 'FF000000';
  const clean = hex.replace(/^#/, '').toUpperCase();
  return clean.length === 6 ? `FF${clean}` : 'FF000000';
}

function numFmtIdFor(numFmt?: CellNumberFormat): number {
  switch (numFmt) {
    case 'integer':
      return 3; // #,##0
    case 'number':
      return 4; // #,##0.00
    case 'percent':
      return 10; // 0.00%
    case 'date':
      return 14; // yyyy-mm-dd
    case 'currency':
      return 164; // custom ¥#,##0.00
    default:
      return 0;
  }
}

function originalNumberFormat(cell: CellData): string | undefined {
  const { source } = cell;
  const z = source?.xlsx?.z;
  if (typeof z === 'string' && z !== 'General' && source?.numFmt === cell.format?.numFmt) return z;
}

export async function serializeWorkbookToXlsx(workbook: WorkbookModel): Promise<Uint8Array> {
  const wb = XLSX.utils.book_new();
  const evaluator = createWorkbookEvaluator(workbook.sheets);

  workbook.sheets.forEach((sheet, sIdx) => {
    const ws: XLSX.WorkSheet = {};
    let maxR = 0;
    let maxC = 0;
    let hasAny = false;

    for (const k in sheet.cells) {
      const cell = sheet.cells[k];
      const original = cell?.source?.xlsx;
      if (!cell || (cell.raw === '' && !cell.format && !original)) continue;
      const { row: r, col: c } = parseCellKey(k);
      if (r > maxR) maxR = r;
      if (c > maxC) maxC = c;
      hasAny = true;

      const addr = coordToA1(r, c);
      const cellObj: XLSX.CellObject = { t: 's', v: cell.raw };
      if (original?.l) cellObj.l = { ...original.l };
      if (original?.c) cellObj.c = structuredClone(original.c);

      if (original && !original.f && original.t !== 'z' && cell.raw === cell.source?.raw) {
        cellObj.t = original.t;
        cellObj.v = original.v;
      } else if (isFormulaCell(cell)) {
        const evalVal = evaluator.getValue(sIdx, r, c);
        cellObj.f = cell.raw.slice(1);
        if (typeof evalVal === 'number') {
          cellObj.t = 'n';
          cellObj.v = evalVal;
        } else if (typeof evalVal === 'boolean') {
          cellObj.t = 'b';
          cellObj.v = evalVal;
        } else {
          cellObj.t = 's';
          cellObj.v = evalVal === null ? '' : String(evalVal);
        }
      } else {
        const value = evaluator.getValue(sIdx, r, c);
        if (typeof value === 'number' && !/[¥$€£%,]/.test(cell.raw)) {
          cellObj.t = 'n';
          cellObj.v = value;
        } else if (typeof value === 'boolean') {
          cellObj.t = 'b';
          cellObj.v = value;
        }
      }

      const originalFormat = originalNumberFormat(cell);
      if (originalFormat) cellObj.z = originalFormat;
      else if (cell.format?.numFmt === 'currency') cellObj.z = '¥#,##0.00';
      else if (cell.format?.numFmt === 'percent') cellObj.z = '0.0%';
      else if (cell.format?.numFmt === 'number') cellObj.z = '#,##0.00';
      else if (cell.format?.numFmt === 'integer') cellObj.z = '#,##0';

      ws[addr] = cellObj;
    }

    if (hasAny) {
      ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } });
    } else {
      ws['!ref'] = 'A1:A1';
    }

    if (sheet.autoFilter) ws['!autofilter'] = { ref: sheet.autoFilter };
    if (sheet.merges.length > 0) {
      ws['!merges'] = sheet.merges.map((m) => ({
        s: { r: Math.min(m.r1, m.r2), c: Math.min(m.c1, m.c2) },
        e: { r: Math.max(m.r1, m.r2), c: Math.max(m.c1, m.c2) },
      }));
    }

    const colKeys = Object.keys(sheet.colWidths).map(Number);
    if (colKeys.length > 0) {
      const highestCol = Math.max(maxC, ...colKeys);
      ws['!cols'] = Array.from({ length: highestCol + 1 }, (_, c) => ({
        wpx: sheet.colWidths[c] || DEFAULT_COL_WIDTH,
      }));
    }

    const rowKeys = Object.keys(sheet.rowHeights).map(Number);
    if (rowKeys.length > 0) {
      const highestRow = Math.max(maxR, ...rowKeys);
      ws['!rows'] = Array.from({ length: highestRow + 1 }, (_, r) => ({
        hpx: sheet.rowHeights[r] || DEFAULT_ROW_HEIGHT,
      }));
    }

    XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31) || `Sheet${sIdx + 1}`);
  });

  const rawBuf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return injectStylesIntoXlsx(new Uint8Array(rawBuf), workbook);
}

async function injectStylesIntoXlsx(
  baseXlsx: Uint8Array,
  workbook: WorkbookModel
): Promise<Uint8Array> {
  const needsStyles = workbook.sheets.some((sheet) => {
    if (sheet.frozenRows) return true;
    for (const k in sheet.cells) if (sheet.cells[k].format) return true;
    return false;
  });
  if (!needsStyles) return baseXlsx;

  const zip = await JSZip.loadAsync(baseXlsx);

  // Deduplicated style registries
  const fontKeys = new Map<string, number>();
  const fontXmls: string[] = [
    '<font><sz val="11"/><name val="Calibri"/></font>',
  ];

  const fillKeys = new Map<string, number>();
  const fillXmls: string[] = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
  ];

  const borderKeys = new Map<string, number>();
  const borderXmls: string[] = [
    '<border><left/><right/><top/><bottom/><diagonal/></border>',
  ];

  const xfKeys = new Map<string, number>();
  const xfXmls: string[] = [
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
  ];

  const numFormats = new Map<string, number>([['¥#,##0.00', 164]]);
  const getXfIndex = (fmt: CellFormat, code?: string): number => {
    const fKey = JSON.stringify({
      b: Boolean(fmt.bold),
      i: Boolean(fmt.italic),
      u: Boolean(fmt.underline),
      s: Boolean(fmt.strikethrough),
      sz: fmt.fontSize || 13,
      c: fmt.color || '',
    });
    let fontId = fontKeys.get(fKey);
    if (fontId === undefined) {
      fontId = fontXmls.length;
      const pt = Math.max(8, Math.round((fmt.fontSize || 13) / 1.15));
      fontXmls.push(
        `<font>${fmt.bold ? '<b/>' : ''}${fmt.italic ? '<i/>' : ''}${fmt.underline ? '<u/>' : ''}${fmt.strikethrough ? '<strike/>' : ''}<sz val="${pt}"/>${fmt.color ? `<color rgb="${hexToArgb(fmt.color)}"/>` : ''}<name val="Calibri"/></font>`
      );
      fontKeys.set(fKey, fontId);
    }

    let fillId = 0;
    if (fmt.bgColor) {
      const existing = fillKeys.get(fmt.bgColor);
      if (existing !== undefined) {
        fillId = existing;
      } else {
        fillId = fillXmls.length;
        fillXmls.push(
          `<fill><patternFill patternType="solid"><fgColor rgb="${hexToArgb(fmt.bgColor)}"/><bgColor indexed="64"/></patternFill></fill>`
        );
        fillKeys.set(fmt.bgColor, fillId);
      }
    }

    let borderId = 0;
    if (fmt.borders && (fmt.borders.top || fmt.borders.right || fmt.borders.bottom || fmt.borders.left)) {
      const bKey = JSON.stringify(fmt.borders);
      const existing = borderKeys.get(bKey);
      if (existing !== undefined) {
        borderId = existing;
      } else {
        borderId = borderXmls.length;
        const bColor = hexToArgb(fmt.borders.color || '#666666');
        const side = (tag: string, on?: boolean) =>
          on ? `<${tag} style="thin"><color rgb="${bColor}"/></${tag}>` : `<${tag}/>`;
        borderXmls.push(
          `<border>${side('left', fmt.borders.left)}${side('right', fmt.borders.right)}${side('top', fmt.borders.top)}${side('bottom', fmt.borders.bottom)}<diagonal/></border>`
        );
        borderKeys.set(bKey, borderId);
      }
    }

    if (code && !numFormats.has(code)) numFormats.set(code, 164 + numFormats.size);
    const numFmtId = code ? numFormats.get(code)! : numFmtIdFor(fmt.numFmt);
    const alignAttr = [
      fmt.align ? `horizontal="${fmt.align}"` : '',
      fmt.valign ? `vertical="${fmt.valign === 'middle' ? 'center' : fmt.valign}"` : '',
      fmt.wrapText ? 'wrapText="1"' : '',
    ]
      .filter(Boolean)
      .join(' ');

    const xKey = `${numFmtId}|${fontId}|${fillId}|${borderId}|${alignAttr}`;
    let xfId = xfKeys.get(xKey);
    if (xfId === undefined) {
      xfId = xfXmls.length;
      xfXmls.push(
        `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"${fontId ? ' applyFont="1"' : ''}${fillId ? ' applyFill="1"' : ''}${borderId ? ' applyBorder="1"' : ''}${numFmtId ? ' applyNumberFormat="1"' : ''}${alignAttr ? ` applyAlignment="1"><alignment ${alignAttr}/></xf>` : '/>'}`
      );
      xfKeys.set(xKey, xfId);
    }
    return xfId;
  };

  // Patch each worksheet XML
  const sheetPaths = worksheetPaths(zip);

  for (let sIdx = 0; sIdx < sheetPaths.length && sIdx < workbook.sheets.length; sIdx++) {
    const sheet = workbook.sheets[sIdx];
    const addrToXf = new Map<string, number>();
    for (const k in sheet.cells) {
      const cell = sheet.cells[k];
      const code = originalNumberFormat(cell);
      if (code || (cell.format && Object.keys(cell.format).length > 0)) {
        const { row: r, col: c } = parseCellKey(k);
        addrToXf.set(coordToA1(r, c), getXfIndex(cell.format || {}, code));
      }
    }
    if (addrToXf.size === 0 && !sheet.frozenRows) continue;

    const sf = zip.file(sheetPaths[sIdx]);
    if (!sf) continue;
    let xml = await sf.async('string');
    if (sheet.frozenRows > 0) {
      const pane = '<pane state="frozen" activePane="bottomLeft" ySplit="' + sheet.frozenRows +
        '" topLeftCell="A' + (sheet.frozenRows + 1) + '"/>';
      xml = xml.replace(/<sheetView\b([^>]*)\/>/, '<sheetView$1>' + pane + '</sheetView>');
    }
    xml = xml.replace(/<c\s+([^>]*?)r="([A-Z]+\d+)"([^>]*?)(\/?>)/g, (full, pre, ref, post, end) => {
      const xfIdx = addrToXf.get(ref);
      if (xfIdx === undefined) return full;
      const attrs = `${pre}r="${ref}"${post}`.replace(/\s+s="\d+"/g, '');
      return `<c ${attrs} s="${xfIdx}"${end}`;
    });
    zip.file(sheetPaths[sIdx], xml);
  }

  const formatXml = Array.from(numFormats, ([code, id]) => {
    const escaped = code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    return `<numFmt numFmtId="${id}" formatCode="${escaped}"/>`;
  }).join('');
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="${numFormats.size}">${formatXml}</numFmts>
  <fonts count="${fontXmls.length}">${fontXmls.join('')}</fonts>
  <fills count="${fillXmls.length}">${fillXmls.join('')}</fills>
  <borders count="${borderXmls.length}">${borderXmls.join('')}</borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="${xfXmls.length}">${xfXmls.join('')}</cellXfs>
</styleSheet>`;

  zip.file('xl/styles.xml', stylesXml);

  // Ensure Content_Types and workbook.xml.rels reference xl/styles.xml
  const ctFile = zip.file('[Content_Types].xml');
  if (ctFile) {
    let ct = await ctFile.async('string');
    if (!ct.includes('/xl/styles.xml')) {
      ct = ct.replace(
        '</Types>',
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'
      );
      zip.file('[Content_Types].xml', ct);
    }
  }
  const relsFile = zip.file('xl/_rels/workbook.xml.rels');
  if (relsFile) {
    let rels = await relsFile.async('string');
    if (!rels.includes('styles.xml')) {
      rels = rels.replace(
        '</Relationships>',
        '<Relationship Id="rIdStylesPl" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'
      );
      zip.file('xl/_rels/workbook.xml.rels', rels);
    }
  }

  return zip.generateAsync({ type: 'uint8array' });
}

export function serializeSheetToDelimited(
  workbook: WorkbookModel,
  sheetIndex: number,
  delimiter: ',' | '\t' = ','
): string {
  const sheet = workbook.sheets[sheetIndex];
  if (!sheet) return '';
  const evaluator = createWorkbookEvaluator(workbook.sheets);
  return serializeDelimited(sheet, delimiter, (r, c) => evaluator.getDisplayText(sheetIndex, r, c));
}
