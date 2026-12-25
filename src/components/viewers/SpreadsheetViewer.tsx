import { ArrowUpDown, Download, FileSpreadsheet, Plus, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { triggerBlobDownload } from '../../services/fileService';
import type { DocumentStats, OutlineItem } from '../../types/document';

interface SpreadsheetViewerProps {
  name: string;
  extension: string;
  textContent?: string;
  binaryContent?: Uint8Array;
  onDirtyChange: () => void;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
  onConvertToMarkdown: (title: string, markdown: string) => void;
}

interface SheetData {
  name: string;
  rows: string[][];
}

export function SpreadsheetViewer({
  name,
  extension,
  textContent,
  binaryContent,
  onDirtyChange,
  onOutlineChange,
  onStatsChange,
  onConvertToMarkdown,
}: SpreadsheetViewerProps) {
  const [sheets, setSheets] = useState<SheetData[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [query, setQuery] = useState('');
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [editingCell, setEditingCell] = useState<{ row: number; col: number } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    try {
      setError('');
      let wb: XLSX.WorkBook;
      if (binaryContent) {
        wb = XLSX.read(binaryContent, { type: 'array' });
      } else {
        wb = XLSX.read(textContent || '', { type: 'string' });
      }

      const parsed: SheetData[] = wb.SheetNames.map((sheetName) => {
        const ws = wb.Sheets[sheetName];
        const raw = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
        const maxCols = Math.max(1, ...raw.map((r) => r.length));
        const normalized = raw.map((row) => {
          const arr = Array.from({ length: maxCols }, (_, i) =>
            row[i] === undefined || row[i] === null ? '' : String(row[i])
          );
          return arr;
        });
        return {
          name: sheetName,
          rows: normalized.length > 0 ? normalized : [['']],
        };
      });

      setSheets(parsed);
      setActiveSheetIdx(0);
      setSortCol(null);
      setQuery('');
      onOutlineChange(
        parsed.map((s, idx) => ({
          id: `sheet-${idx}`,
          level: 1,
          text: s.name,
          targetIndex: idx,
        }))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '表格解析失败');
    }
  }, [binaryContent, textContent, onOutlineChange]);

  const currentSheet = sheets[activeSheetIdx];
  const headers = currentSheet?.rows[0] || [];
  const dataRows = useMemo(() => {
    if (!currentSheet) return [];
    const indexed = currentSheet.rows.slice(1).map((row, idx) => ({
      origIdx: idx + 1,
      cells: row,
    }));

    const q = query.trim().toLowerCase();
    const filtered = q
      ? indexed.filter((r) => r.cells.some((c) => c.toLowerCase().includes(q)))
      : indexed;

    if (sortCol !== null) {
      return [...filtered].sort((a, b) => {
        const av = a.cells[sortCol] || '';
        const bv = b.cells[sortCol] || '';
        const an = Number(av.replace(/[,¥$%]/g, ''));
        const bn = Number(bv.replace(/[,¥$%]/g, ''));
        const cmp =
          !Number.isNaN(an) && !Number.isNaN(bn) && av !== '' && bv !== ''
            ? an - bn
            : av.localeCompare(bv, 'zh-CN');
        return sortAsc ? cmp : -cmp;
      });
    }
    return filtered;
  }, [currentSheet, query, sortCol, sortAsc]);

  useEffect(() => {
    if (!currentSheet) return;
    onStatsChange({
      label: `${extension.toUpperCase()} 表格 · ${currentSheet.name}`,
      rows: Math.max(0, currentSheet.rows.length - 1),
      cols: headers.length,
    });
  }, [currentSheet, headers.length, extension, onStatsChange]);

  const updateCell = (origRowIdx: number, colIdx: number, value: string) => {
    setSheets((prev) =>
      prev.map((sheet, sIdx) => {
        if (sIdx !== activeSheetIdx) return sheet;
        const nextRows = sheet.rows.map((r, rIdx) =>
          rIdx === origRowIdx ? r.map((c, cIdx) => (cIdx === colIdx ? value : c)) : r
        );
        return { ...sheet, rows: nextRows };
      })
    );
    onDirtyChange();
  };

  const addRow = () => {
    if (!currentSheet) return;
    const emptyRow = Array(headers.length || 1).fill('');
    setSheets((prev) =>
      prev.map((sheet, sIdx) =>
        sIdx === activeSheetIdx ? { ...sheet, rows: [...sheet.rows, emptyRow] } : sheet
      )
    );
    onDirtyChange();
  };

  const handleSort = (colIdx: number) => {
    if (sortCol === colIdx) {
      setSortAsc((v) => !v);
    } else {
      setSortCol(colIdx);
      setSortAsc(true);
    }
  };

  const exportWorkbook = (format: 'xlsx' | 'csv') => {
    const wb = XLSX.utils.book_new();
    for (const sheet of sheets) {
      const ws = XLSX.utils.aoa_to_sheet(sheet.rows);
      XLSX.utils.book_append_sheet(wb, ws, sheet.name);
    }
    const baseName = name.replace(/\.[^.]+$/, '');
    if (format === 'csv') {
      const csv = XLSX.utils.sheet_to_csv(wb.Sheets[currentSheet.name]);
      triggerBlobDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${baseName}.csv`);
    } else {
      const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      triggerBlobDownload(
        new Blob([out], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        `${baseName}.xlsx`
      );
    }
  };

  const exportToMarkdownTable = () => {
    if (!currentSheet) return;
    const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
    const lines = [
      `# ${name.replace(/\.[^.]+$/, '')} — ${currentSheet.name}`,
      '',
      `| ${headers.map(esc).join(' | ')} |`,
      `| ${headers.map(() => '---').join(' | ')} |`,
      ...currentSheet.rows.slice(1).map((r) => `| ${r.map(esc).join(' | ')} |`),
    ];
    onConvertToMarkdown(`${name.replace(/\.[^.]+$/, '')}.md`, lines.join('\n') + '\n');
  };

  if (error) {
    return <div className="pl-banner is-error">{error}</div>;
  }

  return (
    <div className="pl-viewer-container">
      <div className="pl-subbar">
        <div className="pl-subbar-group">
          <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
            <Search
              size={13}
              style={{
                position: 'absolute',
                left: 8,
                color: 'var(--text-muted)',
                pointerEvents: 'none',
              }}
            />
            <input
              type="text"
              className="pl-search-input"
              style={{ paddingLeft: 26 }}
              placeholder="筛选表格内容…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button type="button" className="pl-pill-btn" onClick={addRow}>
            <Plus size={13} />
            新增行
          </button>
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>双击任意单元格可直接编辑</span>
        </div>

        <div className="pl-subbar-group">
          <button type="button" className="pl-pill-btn" onClick={exportToMarkdownTable}>
            <FileSpreadsheet size={13} />
            转为 Markdown 表格
          </button>
          <button type="button" className="pl-pill-btn" onClick={() => exportWorkbook('csv')}>
            <Download size={13} />
            导出 CSV
          </button>
          <button type="button" className="pl-pill-btn is-primary" onClick={() => exportWorkbook('xlsx')}>
            <Download size={13} />
            导出 XLSX
          </button>
        </div>
      </div>

      <div className="pl-sheet-scroll">
        {currentSheet && (
          <table className="pl-sheet-table">
            <thead>
              <tr>
                <th className="pl-sheet-rownum">#</th>
                {headers.map((h, cIdx) => (
                  <th key={cIdx} onClick={() => handleSort(cIdx)} title="点击排序">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      {h || `列 ${cIdx + 1}`}
                      <ArrowUpDown
                        size={11}
                        style={{
                          opacity: sortCol === cIdx ? 1 : 0.35,
                          color: sortCol === cIdx ? 'var(--accent)' : 'inherit',
                        }}
                      />
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dataRows.map((rowObj, displayIdx) => (
                <tr key={rowObj.origIdx}>
                  <td className="pl-sheet-rownum">{displayIdx + 1}</td>
                  {rowObj.cells.map((cell, cIdx) => {
                    const isEditing =
                      editingCell?.row === rowObj.origIdx && editingCell?.col === cIdx;
                    return (
                      <td
                        key={cIdx}
                        onDoubleClick={() => setEditingCell({ row: rowObj.origIdx, col: cIdx })}
                      >
                        {isEditing ? (
                          <input
                            className="pl-sheet-cell-input"
                            autoFocus
                            value={cell}
                            onChange={(e) => updateCell(rowObj.origIdx, cIdx, e.target.value)}
                            onBlur={() => setEditingCell(null)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === 'Escape') {
                                setEditingCell(null);
                              }
                            }}
                          />
                        ) : (
                          cell
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {sheets.length > 0 && (
        <div className="pl-sheet-tabs">
          {sheets.map((s, idx) => (
            <button
              key={s.name}
              type="button"
              className={`pl-sheet-tab ${idx === activeSheetIdx ? 'is-active' : ''}`}
              onClick={() => {
                setActiveSheetIdx(idx);
                setSortCol(null);
                setEditingCell(null);
              }}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
