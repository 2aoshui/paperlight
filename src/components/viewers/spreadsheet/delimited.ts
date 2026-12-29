import { cellKey, MIN_GRID_COLS, MIN_GRID_ROWS, parseCellKey, type SheetModel } from './types.ts';

function detectSeparator(sample: string): string {
  // Preserve the common regional CSV dialects accepted by the previous importer.
  const counts = new Map([[',', 0], ['\t', 0], [';', 0], ['|', 0]]);
  let quoted = false;
  for (const ch of sample) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && counts.has(ch)) counts.set(ch, counts.get(ch)! + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}

// Keep the spelling of imported values independent of the evaluator. In particular,
// neither Date nor Number can round-trip every identifier that appears in a CSV.
export function parseDelimited(
  text: string, format: ',' | '\t', options: { separator?: string; limit?: number } = {}
): SheetModel {
  const header = text.match(/^\uFEFF?(?:sep=([^\r\n"])(?:\r\n?|\n))?/i);
  const delimiter = options.separator ?? header?.[1] ?? (format === '\t' ? format : detectSeparator(text.slice(0, 1024)));
  if (delimiter.length !== 1 || /[\r\n"]/.test(delimiter)) throw new Error('分隔符须为单个字符，不能使用双引号或换行符');
  const prefix = (header?.[0] ?? '').replace(/sep=./i, (match) => match.slice(0, 4) + delimiter);
  const cells: SheetModel['cells'] = {};
  const rows: { width: number; ending: string }[] = [];
  let maxWidth = 0;
  let pos = prefix.length;
  const atBoundary = () =>
    pos === text.length || text[pos] === delimiter || text[pos] === '\r' || text[pos] === '\n';

  while (pos < text.length && rows.length < (options.limit ?? Infinity)) {
    let width = 0;
    while (true) {
      const start = pos;
      const quoted = text[pos] === '"';
      if (quoted) {
        // A doubled quote represents a literal quote. Inside quotes the field can
        // contain delimiters and line breaks, including CRLF.
        pos++;
        while (pos < text.length) {
          if (text[pos++] !== '"') continue;
          if (text[pos] !== '"') break;
          pos++;
        }
      }
      while (!atBoundary()) pos++;
      const token = text.slice(start, pos);
      const raw = quoted && token.length >= 2 && token.endsWith('"')
        ? token.slice(1, -1).replace(/""/g, '"')
        : token;
      if (token) {
        const key = cellKey(rows.length, width);
        cells[key] = token.includes('"') || raw.startsWith('=')
          ? { raw, source: { raw, csvToken: token } }
          : { raw };
      }
      width++;
      if (text[pos] !== delimiter) break;
      pos++;
    }
    const end = pos;
    if (text[pos] === '\r') pos++;
    if (text[pos] === '\n') pos++;
    rows.push({ width, ending: text.slice(end, pos) });
    maxWidth = Math.max(maxWidth, width);
  }
  return {
    id: 'sheet-0-' + Date.now(),
    name: 'Sheet1',
    rowCount: Math.max(MIN_GRID_ROWS, rows.length + 15),
    colCount: Math.max(MIN_GRID_COLS, maxWidth + 7),
    colWidths: {},
    rowHeights: {},
    merges: [],
    frozenRows: 0,
    cells,
    delimited: { format, delimiter, prefix, rows },
  };
}

export function serializeDelimited(
  sheet: SheetModel,
  format: ',' | '\t',
  getText: (row: number, col: number) => string
): string {
  const layout = sheet.delimited?.format === format ? sheet.delimited : undefined;
  const delimiter = layout?.delimiter ?? format;
  const widths = layout?.rows.map((row) => row.width) ?? [];
  let maxWidth = 0;
  for (const key in sheet.cells) {
    const cell = sheet.cells[key];
    if (!cell.raw && !cell.source?.csvToken) continue;
    const { row: r, col } = parseCellKey(key);
    const width = col + 1;
    widths[r] = Math.max(widths[r] || 0, width);
    maxWidth = Math.max(maxWidth, width);
  }

  const lineBreak = layout?.rows.find((row) => row.ending)?.ending || '\n';
  const lines: string[] = [];
  for (let r = 0; r < widths.length; r++) {
    const fields: string[] = [];
    const width = layout?.rows[r] ? widths[r] : maxWidth;
    for (let c = 0; c < width; c++) {
      const cell = sheet.cells[cellKey(r, c)];
      if (!cell) {
        fields.push('');
      } else if (layout && cell.source?.csvToken !== undefined && cell.raw === cell.source.raw) {
        fields.push(cell.source.csvToken);
      } else {
        const value = cell.raw.startsWith('=') || (!layout && cell.format?.numFmt) ? getText(r, c) : cell.raw;
        fields.push(value.includes(delimiter) || /["\r\n]/.test(value)
          ? '"' + value.replace(/"/g, '""') + '"'
          : value);
      }
    }
    const ending = r === widths.length - 1
      ? layout?.rows.at(-1)?.ending ?? lineBreak
      : layout?.rows[r]?.ending || lineBreak;
    lines.push(fields.join(delimiter) + ending);
  }
  return (layout?.prefix ?? '') + lines.join('');
}
