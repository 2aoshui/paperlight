import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownAZ,
  ArrowUpZA,
  Bold,
  Columns3,
  Combine,
  Copy,
  Download,
  Eraser,
  FileSpreadsheet,
  FunctionSquare,
  Grid2x2,
  Italic,
  Lock,
  PaintBucket,
  Palette,
  Plus,
  Redo2,
  Rows3,
  Scissors,
  Search,
  Sigma,
  Strikethrough,
  Trash2,
  Underline,
  Undo2,
  WrapText,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { triggerBlobDownload } from '../../services/fileService';
import type { DocumentStats, OutlineItem } from '../../types/document';
import { ContextMenu, type ContextMenuItem } from '../ContextMenu';
import {
  createWorkbookEvaluator,
  FORMULA_CATALOG,
  generateAutoFillSequence,
  shiftFormulaReferences,
  toggleReferenceLockAtCursor,
} from './spreadsheet/formulaEngine';
import {
  a1ToCoord,
  cellKey,
  cloneCellData,
  cloneSheet,
  colIndexToLetter,
  coordToA1,
  DEFAULT_COL_WIDTH,
  DEFAULT_ROW_HEIGHT,
  formatRangeA1,
  isCellInRange,
  MIN_GRID_COLS,
  MIN_GRID_ROWS,
  normalizeRange,
  type CellCoord,
  type CellData,
  type CellFormat,
  type CellNumberFormat,
  type CellRange,
  type SheetModel,
} from './spreadsheet/types';
import {
  parseWorkbookFromInput,
  serializeSheetToDelimited,
  serializeWorkbookToXlsx,
} from './spreadsheet/xlsxCodec';

interface SpreadsheetViewerProps {
  name: string;
  extension: string;
  textContent?: string;
  binaryContent?: Uint8Array;
  onContentSync: (payload: { text?: string; binary?: Uint8Array; markDirty?: boolean }) => void;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
  onConvertToMarkdown: (title: string, markdown: string) => void;
  onNotify?: (msg: string) => void;
  selectedSheetIndex?: number | null;
}

interface InternalClipboard {
  mode: 'copy' | 'cut';
  sheetIndex: number;
  range: CellRange;
  cells: Array<Array<CellData | undefined>>;
}

interface HistorySnapshot {
  sheets: SheetModel[];
  activeSheetIdx: number;
}

const TEXT_COLORS = [
  '#24221e', '#59554d', '#c0392b', '#b85d3b', '#c28b2c', '#2f7d57',
  '#0969da', '#6e40c9', '#d63384', '#ffffff',
];

const FILL_COLORS = [
  '#fff8dc', '#fdebd0', '#fadbd8', '#d4efdf', '#d6eaf8', '#e8daef',
  '#f2f0e8', '#e5e7eb', '#24221e', '#b85d3b',
];

const FONT_SIZES = [11, 12, 13, 14, 16, 18, 20, 24];

// A filled cell with automatic text should contrast with the workbook's fill,
// even when the surrounding sheet switches to a dark theme.
function cellInk(format?: CellFormat): string | undefined {
  if (format?.color || !format?.bgColor) return format?.color;
  const rgb = Number.parseInt(format.bgColor.slice(1), 16);
  const linear = (byte: number) => {
    const channel = byte / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * linear(rgb >> 16) + 0.7152 * linear((rgb >> 8) & 255) + 0.0722 * linear(rgb & 255);
  return luminance > 0.179 ? '#000000' : '#ffffff';
}

function formatDateNow(withTime: boolean): string {
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (!withTime) return date;
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function SpreadsheetViewer({
  name,
  extension,
  textContent,
  binaryContent,
  onContentSync,
  onOutlineChange,
  onStatsChange,
  onConvertToMarkdown,
  onNotify,
  selectedSheetIndex,
}: SpreadsheetViewerProps) {
  const [sheets, setSheets] = useState<SheetModel[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Selection & Editing
  const [activeCell, setActiveCell] = useState<CellCoord>({ row: 0, col: 0 });
  const [selection, setSelection] = useState<CellRange>({ r1: 0, c1: 0, r2: 0, c2: 0 });
  const [editingCell, setEditingCell] = useState<CellCoord | null>(null);
  const [draftValue, setDraftValue] = useState('');
  const [nameBoxText, setNameBoxText] = useState('A1');
  const [nameBoxFocused, setNameBoxFocused] = useState(false);

  // Drag states
  const [dragMode, setDragMode] = useState<'none' | 'select' | 'fill' | 'move'>('none');
  const [fillTargetRange, setFillTargetRange] = useState<CellRange | null>(null);
  const [moveTargetOrigin, setMoveTargetOrigin] = useState<CellCoord | null>(null);
  const moveGrabOffsetRef = useRef<CellCoord>({ row: 0, col: 0 });

  // Clipboard & Undo/Redo
  const [clipboard, setClipboard] = useState<InternalClipboard | null>(null);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const undoStackRef = useRef<HistorySnapshot[]>([]);
  const redoStackRef = useRef<HistorySnapshot[]>([]);

  // Popovers & panels
  const [openPicker, setOpenPicker] = useState<'none' | 'textColor' | 'bgColor' | 'fx'>('none');
  const [fxQuery, setFxQuery] = useState('');
  const [findOpen, setFindOpen] = useState(false);
  const [findReplaceOpen, setFindReplaceOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [renamingSheetIdx, setRenamingSheetIdx] = useState<number | null>(null);
  const [renameSheetDraft, setRenameSheetDraft] = useState('');
  const [contextMenu, setContextMenu] = useState<{
    open: boolean;
    x: number;
    y: number;
    items: ContextMenuItem[];
  }>({ open: false, x: 0, y: 0, items: [] });

  const containerRef = useRef<HTMLDivElement>(null);
  const cellInputRef = useRef<HTMLTextAreaElement>(null);
  const formulaInputRef = useRef<HTMLInputElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const nameBoxInputRef = useRef<HTMLInputElement>(null);
  const syncTimerRef = useRef<number | null>(null);
  const initialLoadedRef = useRef(false);

  // Initial workbook load (only once per mounted viewer key={activeDoc.id})
  useEffect(() => {
    let cancelled = false;
    parseWorkbookFromInput(extension, binaryContent, textContent)
      .then((wb) => {
        if (cancelled) return;
        setSheets(wb.sheets);
        setActiveSheetIdx(0);
        setLoading(false);
        setError('');
        initialLoadedRef.current = true;
        onOutlineChange(
          wb.sheets.map((s, idx) => ({
            id: `sheet-${idx}`,
            level: 1,
            text: s.name,
            targetIndex: idx,
          }))
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '表格解析失败');
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // Intentionally load on mount per document key; live edits sync upward without reloading
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentSheet = sheets[activeSheetIdx] || null;
  const normSel = useMemo(() => normalizeRange(selection), [selection]);

  // Formula evaluator memoized over all sheets
  const evaluator = useMemo(() => createWorkbookEvaluator(sheets), [sheets]);

  // Sync outline when sheet list changes
  useEffect(() => {
    if (!initialLoadedRef.current || sheets.length === 0) return;
    onOutlineChange(
      sheets.map((s, idx) => ({
        id: `sheet-${idx}`,
        level: 1,
        text: s.name,
        targetIndex: idx,
      }))
    );
  }, [sheets, onOutlineChange]);

  // Sync outline selection click from sidebar
  useEffect(() => {
    if (
      selectedSheetIndex !== null &&
      selectedSheetIndex !== undefined &&
      selectedSheetIndex >= 0 &&
      selectedSheetIndex < sheets.length &&
      selectedSheetIndex !== activeSheetIdx
    ) {
      const raf = requestAnimationFrame(() => {
        setActiveSheetIdx(selectedSheetIndex);
        setEditingCell(null);
        setActiveCell({ row: 0, col: 0 });
        setSelection({ r1: 0, c1: 0, r2: 0, c2: 0 });
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [selectedSheetIndex, sheets.length, activeSheetIdx]);

  // Update bottom stats
  useEffect(() => {
    if (!currentSheet) return;
    let usedRows = 0;
    let usedCols = 0;
    for (const [k, cell] of Object.entries(currentSheet.cells)) {
      if (!cell || cell.raw === '') continue;
      const [r, c] = k.split(',').map(Number);
      if (r + 1 > usedRows) usedRows = r + 1;
      if (c + 1 > usedCols) usedCols = c + 1;
    }
    onStatsChange({
      label: `${extension.toUpperCase()} 表格 · ${currentSheet.name}`,
      rows: usedRows,
      cols: usedCols,
    });
  }, [currentSheet, extension, onStatsChange]);

  // Keep Name Box synced with selection when not focused
  const displayNameBox = nameBoxFocused ? nameBoxText : formatRangeA1(selection);

  // Schedule upward serialization so Ctrl+S always saves exact latest edits & styles
  const scheduleSyncToDocument = useCallback(
    (nextSheets: SheetModel[], sheetIdx: number) => {
      onContentSync({ markDirty: true });
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = window.setTimeout(async () => {
        const ext = extension.toLowerCase();
        try {
          if (ext === 'csv' || ext === 'tsv') {
            const text = serializeSheetToDelimited(
              { sheets: nextSheets },
              sheetIdx,
              ext === 'tsv' ? '\t' : ','
            );
            onContentSync({ text, markDirty: true });
          } else {
            const bytes = await serializeWorkbookToXlsx({ sheets: nextSheets });
            onContentSync({ binary: bytes, markDirty: true });
          }
        } catch {
          // Ignore background serialization errors
        }
      }, 320);
    },
    [extension, onContentSync]
  );

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    };
  }, []);

  // History helper
  const commitSheetsMutation = useCallback(
    (mutator: (draftSheets: SheetModel[]) => SheetModel[], nextIdx?: number) => {
      setSheets((prev) => {
        undoStackRef.current.push({
          sheets: prev.map(cloneSheet),
          activeSheetIdx,
        });
        if (undoStackRef.current.length > 60) undoStackRef.current.shift();
        redoStackRef.current = [];
        setUndoCount(undoStackRef.current.length);
        setRedoCount(0);

        const next = mutator(prev.map(cloneSheet));
        const resolvedIdx = nextIdx !== undefined ? nextIdx : activeSheetIdx;
        scheduleSyncToDocument(next, resolvedIdx);
        return next;
      });
      if (nextIdx !== undefined) setActiveSheetIdx(nextIdx);
    },
    [activeSheetIdx, scheduleSyncToDocument]
  );

  const handleUndo = useCallback(() => {
    const snap = undoStackRef.current.pop();
    if (!snap) return;
    redoStackRef.current.push({
      sheets: sheets.map(cloneSheet),
      activeSheetIdx,
    });
    setSheets(snap.sheets);
    setActiveSheetIdx(snap.activeSheetIdx);
    setEditingCell(null);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    scheduleSyncToDocument(snap.sheets, snap.activeSheetIdx);
  }, [sheets, activeSheetIdx, scheduleSyncToDocument]);

  const handleRedo = useCallback(() => {
    const snap = redoStackRef.current.pop();
    if (!snap) return;
    undoStackRef.current.push({
      sheets: sheets.map(cloneSheet),
      activeSheetIdx,
    });
    setSheets(snap.sheets);
    setActiveSheetIdx(snap.activeSheetIdx);
    setEditingCell(null);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    scheduleSyncToDocument(snap.sheets, snap.activeSheetIdx);
  }, [sheets, activeSheetIdx, scheduleSyncToDocument]);

  // Active cell raw data & format
  const activeCellData = currentSheet?.cells[cellKey(activeCell.row, activeCell.col)];
  const activeFormat = useMemo(() => activeCellData?.format || {}, [activeCellData]);

  // Merged cell lookup map for active sheet
  const mergeLookup = useMemo(() => {
    const anchorMap = new Map<string, { rowSpan: number; colSpan: number; range: CellRange }>();
    const coveredSet = new Set<string>();
    if (!currentSheet) return { anchorMap, coveredSet };
    for (const m of currentSheet.merges) {
      const n = normalizeRange(m);
      anchorMap.set(cellKey(n.r1, n.c1), {
        rowSpan: n.r2 - n.r1 + 1,
        colSpan: n.c2 - n.c1 + 1,
        range: n,
      });
      for (let r = n.r1; r <= n.r2; r++) {
        for (let c = n.c1; c <= n.c2; c++) {
          if (r !== n.r1 || c !== n.c1) coveredSet.add(cellKey(r, c));
        }
      }
    }
    return { anchorMap, coveredSet };
  }, [currentSheet]);

  // Live selection summary stats (like WPS bottom bar: 计数 / 求和 / 平均 / 最大 / 最小)
  const selectionStats = useMemo(() => {
    if (!currentSheet) return null;
    const totalSelected = (normSel.r2 - normSel.r1 + 1) * (normSel.c2 - normSel.c1 + 1);
    if (totalSelected <= 1) return null;
    let nonEmpty = 0;
    const nums: number[] = [];
    for (let r = normSel.r1; r <= normSel.r2; r++) {
      for (let c = normSel.c1; c <= normSel.c2; c++) {
        const val = evaluator.getValue(activeSheetIdx, r, c);
        if (val !== null && val !== '') {
          nonEmpty++;
          if (typeof val === 'number' && Number.isFinite(val)) nums.push(val);
        }
      }
    }
    if (nonEmpty === 0) return null;
    const sum = nums.reduce((a, b) => a + b, 0);
    return {
      count: nonEmpty,
      numCount: nums.length,
      sum,
      avg: nums.length > 0 ? sum / nums.length : 0,
      min: nums.length > 0 ? Math.min(...nums) : 0,
      max: nums.length > 0 ? Math.max(...nums) : 0,
    };
  }, [currentSheet, normSel, evaluator, activeSheetIdx]);

  // Find matches
  const findMatches = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q || !currentSheet) return [];
    const hits: CellCoord[] = [];
    for (let r = 0; r < currentSheet.rowCount; r++) {
      for (let c = 0; c < currentSheet.colCount; c++) {
        const cell = currentSheet.cells[cellKey(r, c)];
        if (!cell) continue;
        const disp = evaluator.getDisplayText(activeSheetIdx, r, c).toLowerCase();
        if (disp.includes(q) || cell.raw.toLowerCase().includes(q)) {
          hits.push({ row: r, col: c });
        }
      }
    }
    return hits;
  }, [findQuery, currentSheet, evaluator, activeSheetIdx]);

  const findMatchSet = useMemo(
    () => new Set(findMatches.map((m) => cellKey(m.row, m.col))),
    [findMatches]
  );

  // ============================================================================
  // Editing Operations
  // ============================================================================

  const startEditing = useCallback(
    (coord: CellCoord, initialText?: string) => {
      if (!currentSheet) return;
      const existing = currentSheet.cells[cellKey(coord.row, coord.col)]?.raw ?? '';
      setActiveCell(coord);
      setSelection({ r1: coord.row, c1: coord.col, r2: coord.row, c2: coord.col });
      setEditingCell(coord);
      setDraftValue(initialText !== undefined ? initialText : existing);
      requestAnimationFrame(() => {
        const el = cellInputRef.current;
        if (el) {
          el.focus();
          const len = el.value.length;
          el.setSelectionRange(len, len);
        }
      });
    },
    [currentSheet]
  );

  const commitEdit = useCallback(
    (targetCoord?: CellCoord, overrideVal?: string) => {
      const coord = targetCoord || editingCell;
      if (!coord || !currentSheet) {
        setEditingCell(null);
        return;
      }
      const nextRaw = overrideVal !== undefined ? overrideVal : draftValue;
      const prevRaw = currentSheet.cells[cellKey(coord.row, coord.col)]?.raw ?? '';

      setEditingCell(null);
      if (nextRaw === prevRaw) return;

      commitSheetsMutation((draft) => {
        const s = draft[activeSheetIdx];
        const k = cellKey(coord.row, coord.col);
        const existing = s.cells[k];
        if (nextRaw === '' && !existing?.format) {
          delete s.cells[k];
        } else {
          const nextFormat =
            nextRaw.includes('\n')
              ? { ...(existing?.format || {}), wrapText: true }
              : existing?.format;
          s.cells[k] = { raw: nextRaw, format: nextFormat };
        }
        if (coord.row >= s.rowCount - 2) s.rowCount = Math.max(s.rowCount, coord.row + 10);
        if (coord.col >= s.colCount - 2) s.colCount = Math.max(s.colCount, coord.col + 6);
        return draft;
      });
    },
    [editingCell, currentSheet, draftValue, commitSheetsMutation, activeSheetIdx]
  );

  // Apply formatting changes to entire selected range
  const applyFormatToSelection = useCallback(
    (updater: (prev: CellFormat) => CellFormat) => {
      if (!currentSheet) return;
      commitSheetsMutation((draft) => {
        const s = draft[activeSheetIdx];
        for (let r = normSel.r1; r <= normSel.r2; r++) {
          for (let c = normSel.c1; c <= normSel.c2; c++) {
            const k = cellKey(r, c);
            const existing = s.cells[k] || { raw: '' };
            const nextFmt = updater({ ...(existing.format || {}) });
            // Clean undefined keys
            const cleaned: CellFormat = {};
            for (const [fk, fv] of Object.entries(nextFmt)) {
              if (fv !== undefined && fv !== false) {
                (cleaned as Record<string, unknown>)[fk] = fv;
              }
            }
            if (existing.raw === '' && Object.keys(cleaned).length === 0) {
              delete s.cells[k];
            } else {
              s.cells[k] = {
                raw: existing.raw,
                format: Object.keys(cleaned).length > 0 ? cleaned : undefined,
              };
            }
          }
        }
        return draft;
      });
    },
    [currentSheet, normSel, commitSheetsMutation, activeSheetIdx]
  );

  const toggleFormatFlag = useCallback(
    (flag: 'bold' | 'italic' | 'underline' | 'strikethrough' | 'wrapText') => {
      const nextVal = !activeFormat[flag];
      applyFormatToSelection((prev) => ({ ...prev, [flag]: nextVal || undefined }));
    },
    [activeFormat, applyFormatToSelection]
  );

  const setNumberFormat = useCallback(
    (numFmt: CellNumberFormat) => {
      applyFormatToSelection((prev) => ({
        ...prev,
        numFmt: prev.numFmt === numFmt ? undefined : numFmt,
      }));
    },
    [applyFormatToSelection]
  );

  const clearSelectionContents = useCallback(() => {
    if (!currentSheet) return;
    commitSheetsMutation((draft) => {
      const s = draft[activeSheetIdx];
      for (let r = normSel.r1; r <= normSel.r2; r++) {
        for (let c = normSel.c1; c <= normSel.c2; c++) {
          const k = cellKey(r, c);
          if (s.cells[k]?.format) {
            s.cells[k] = { raw: '', format: s.cells[k].format };
          } else {
            delete s.cells[k];
          }
        }
      }
      return draft;
    });
  }, [currentSheet, normSel, commitSheetsMutation, activeSheetIdx]);

  const clearSelectionFormat = useCallback(() => {
    if (!currentSheet) return;
    commitSheetsMutation((draft) => {
      const s = draft[activeSheetIdx];
      for (let r = normSel.r1; r <= normSel.r2; r++) {
        for (let c = normSel.c1; c <= normSel.c2; c++) {
          const k = cellKey(r, c);
          const cell = s.cells[k];
          if (!cell) continue;
          if (cell.raw === '') delete s.cells[k];
          else s.cells[k] = { raw: cell.raw };
        }
      }
      return draft;
    });
  }, [currentSheet, normSel, commitSheetsMutation, activeSheetIdx]);

  // ============================================================================
  // Copy / Cut / Paste (with System Clipboard TSV interop + Formula Shifting!)
  // ============================================================================

  const copySelection = useCallback(
    (mode: 'copy' | 'cut') => {
      if (!currentSheet) return;
      const matrix: Array<Array<CellData | undefined>> = [];
      const tsvLines: string[] = [];
      for (let r = normSel.r1; r <= normSel.r2; r++) {
        const rowArr: Array<CellData | undefined> = [];
        const tsvCols: string[] = [];
        for (let c = normSel.c1; c <= normSel.c2; c++) {
          rowArr.push(cloneCellData(currentSheet.cells[cellKey(r, c)]));
          tsvCols.push(evaluator.getDisplayText(activeSheetIdx, r, c));
        }
        matrix.push(rowArr);
        tsvLines.push(tsvCols.join('\t'));
      }
      setClipboard({
        mode,
        sheetIndex: activeSheetIdx,
        range: { ...normSel },
        cells: matrix,
      });
      navigator.clipboard?.writeText(tsvLines.join('\n')).catch(() => {});
      onNotify?.(mode === 'cut' ? `已剪切 ${formatRangeA1(normSel)}` : `已复制 ${formatRangeA1(normSel)}`);
    },
    [currentSheet, normSel, evaluator, activeSheetIdx, onNotify]
  );

  const pasteAtSelection = useCallback(
    async (valuesOnly = false) => {
      if (!currentSheet) return;

      // Prefer internal clipboard if present; also check external clipboard text
      let externalText = '';
      try {
        externalText = await navigator.clipboard.readText();
      } catch {
        // Clipboard permission unavailable; use internal clipboard
      }

      if (clipboard) {
        // Check if user copied something different outside Paperlight
        const internalTsv = clipboard.cells
          .map((row, ri) =>
            row
              .map((_, ci) =>
                evaluator.getDisplayText(
                  clipboard.sheetIndex,
                  clipboard.range.r1 + ri,
                  clipboard.range.c1 + ci
                )
              )
              .join('\t')
          )
          .join('\n');

        if (!externalText || externalText.replace(/\r\n/g, '\n').trim() === internalTsv.trim()) {
          const srcRows = clipboard.cells.length;
          const srcCols = clipboard.cells[0]?.length || 0;
          const destR1 = normSel.r1;
          const destC1 = normSel.c1;
          const fillRows = Math.max(srcRows, normSel.r2 - normSel.r1 + 1);
          const fillCols = Math.max(srcCols, normSel.c2 - normSel.c1 + 1);

          commitSheetsMutation((draft) => {
            const targetSheet = draft[activeSheetIdx];
            if (clipboard.mode === 'cut') {
              const srcSheet = draft[clipboard.sheetIndex];
              if (srcSheet) {
                for (let r = clipboard.range.r1; r <= clipboard.range.r2; r++) {
                  for (let c = clipboard.range.c1; c <= clipboard.range.c2; c++) {
                    delete srcSheet.cells[cellKey(r, c)];
                  }
                }
              }
            }

            for (let ri = 0; ri < fillRows; ri++) {
              for (let ci = 0; ci < fillCols; ci++) {
                const sr = ri % srcRows;
                const sc = ci % srcCols;
                const tr = destR1 + ri;
                const tc = destC1 + ci;
                const srcCell = clipboard.cells[sr]?.[sc];
                const k = cellKey(tr, tc);

                if (valuesOnly) {
                  const val = evaluator.getDisplayText(
                    clipboard.sheetIndex,
                    clipboard.range.r1 + sr,
                    clipboard.range.c1 + sc
                  );
                  const existingFmt = targetSheet.cells[k]?.format;
                  if (val === '' && !existingFmt) delete targetSheet.cells[k];
                  else targetSheet.cells[k] = { raw: val, format: existingFmt };
                } else if (!srcCell) {
                  delete targetSheet.cells[k];
                } else {
                  const cloned = cloneCellData(srcCell)!;
                  if (cloned.raw.startsWith('=')) {
                    const dRow = tr - (clipboard.range.r1 + sr);
                    const dCol = tc - (clipboard.range.c1 + sc);
                    cloned.raw = shiftFormulaReferences(cloned.raw, dRow, dCol);
                  }
                  targetSheet.cells[k] = cloned;
                }
              }
            }

            targetSheet.rowCount = Math.max(targetSheet.rowCount, destR1 + fillRows + 8);
            targetSheet.colCount = Math.max(targetSheet.colCount, destC1 + fillCols + 4);
            return draft;
          });

          setSelection({
            r1: destR1,
            c1: destC1,
            r2: destR1 + fillRows - 1,
            c2: destC1 + fillCols - 1,
          });
          if (clipboard.mode === 'cut') setClipboard(null);
          return;
        }
      }

      // Paste external TSV/text table from WPS / Excel / web
      if (externalText) {
        const rows = externalText
          .replace(/\r\n/g, '\n')
          .replace(/\n$/, '')
          .split('\n')
          .map((line) => line.split('\t'));
        const destR1 = normSel.r1;
        const destC1 = normSel.c1;
        commitSheetsMutation((draft) => {
          const s = draft[activeSheetIdx];
          rows.forEach((cols, ri) => {
            cols.forEach((val, ci) => {
              const k = cellKey(destR1 + ri, destC1 + ci);
              const existingFmt = s.cells[k]?.format;
              s.cells[k] = { raw: val, format: existingFmt };
            });
          });
          s.rowCount = Math.max(s.rowCount, destR1 + rows.length + 8);
          s.colCount = Math.max(s.colCount, destC1 + Math.max(...rows.map((r) => r.length)) + 4);
          return draft;
        });
        setSelection({
          r1: destR1,
          c1: destC1,
          r2: destR1 + rows.length - 1,
          c2: destC1 + Math.max(1, ...rows.map((r) => r.length)) - 1,
        });
      }
    },
    [currentSheet, clipboard, evaluator, normSel, commitSheetsMutation, activeSheetIdx]
  );

  // ============================================================================
  // Fill Down (Ctrl+D), Fill Right (Ctrl+R), Auto-Fill Handle Drag, & Drag Move
  // ============================================================================

  const fillDownShortcut = useCallback(() => {
    if (!currentSheet) return;
    if (normSel.r2 === normSel.r1 && normSel.r1 > 0) {
      // Single row selected: copy from row above (WPS Ctrl+D behavior!)
      commitSheetsMutation((draft) => {
        const s = draft[activeSheetIdx];
        for (let c = normSel.c1; c <= normSel.c2; c++) {
          const above = cloneCellData(s.cells[cellKey(normSel.r1 - 1, c)]);
          if (!above) delete s.cells[cellKey(normSel.r1, c)];
          else {
            if (above.raw.startsWith('=')) above.raw = shiftFormulaReferences(above.raw, 1, 0);
            s.cells[cellKey(normSel.r1, c)] = above;
          }
        }
        return draft;
      });
      return;
    }
    if (normSel.r2 > normSel.r1) {
      commitSheetsMutation((draft) => {
        const s = draft[activeSheetIdx];
        for (let c = normSel.c1; c <= normSel.c2; c++) {
          const top = s.cells[cellKey(normSel.r1, c)];
          for (let r = normSel.r1 + 1; r <= normSel.r2; r++) {
            const cloned = cloneCellData(top);
            if (!cloned) delete s.cells[cellKey(r, c)];
            else {
              if (cloned.raw.startsWith('=')) {
                cloned.raw = shiftFormulaReferences(cloned.raw, r - normSel.r1, 0);
              }
              s.cells[cellKey(r, c)] = cloned;
            }
          }
        }
        return draft;
      });
    }
  }, [currentSheet, normSel, commitSheetsMutation, activeSheetIdx]);

  const fillRightShortcut = useCallback(() => {
    if (!currentSheet) return;
    if (normSel.c2 === normSel.c1 && normSel.c1 > 0) {
      commitSheetsMutation((draft) => {
        const s = draft[activeSheetIdx];
        for (let r = normSel.r1; r <= normSel.r2; r++) {
          const left = cloneCellData(s.cells[cellKey(r, normSel.c1 - 1)]);
          if (!left) delete s.cells[cellKey(r, normSel.c1)];
          else {
            if (left.raw.startsWith('=')) left.raw = shiftFormulaReferences(left.raw, 0, 1);
            s.cells[cellKey(r, normSel.c1)] = left;
          }
        }
        return draft;
      });
      return;
    }
    if (normSel.c2 > normSel.c1) {
      commitSheetsMutation((draft) => {
        const s = draft[activeSheetIdx];
        for (let r = normSel.r1; r <= normSel.r2; r++) {
          const left = s.cells[cellKey(r, normSel.c1)];
          for (let c = normSel.c1 + 1; c <= normSel.c2; c++) {
            const cloned = cloneCellData(left);
            if (!cloned) delete s.cells[cellKey(r, c)];
            else {
              if (cloned.raw.startsWith('=')) {
                cloned.raw = shiftFormulaReferences(cloned.raw, 0, c - normSel.c1);
              }
              s.cells[cellKey(r, c)] = cloned;
            }
          }
        }
        return draft;
      });
    }
  }, [currentSheet, normSel, commitSheetsMutation, activeSheetIdx]);

  const executeAutoFill = useCallback(
    (target: CellRange) => {
      if (!currentSheet) return;
      const src = normSel;
      const dst = normalizeRange(target);

      commitSheetsMutation((draft) => {
        const s = draft[activeSheetIdx];
        if (dst.r2 > src.r2) {
          // Fill Down
          const count = dst.r2 - src.r2;
          for (let c = src.c1; c <= src.c2; c++) {
            const srcCol: Array<CellData | undefined> = [];
            for (let r = src.r1; r <= src.r2; r++) srcCol.push(s.cells[cellKey(r, c)]);
            const generated = generateAutoFillSequence(srcCol, count, 1, 0);
            generated.forEach((cell, i) => {
              const tr = src.r2 + 1 + i;
              if (!cell) delete s.cells[cellKey(tr, c)];
              else s.cells[cellKey(tr, c)] = cell;
            });
          }
        } else if (dst.r1 < src.r1) {
          // Fill Up
          const count = src.r1 - dst.r1;
          for (let c = src.c1; c <= src.c2; c++) {
            const srcCol: Array<CellData | undefined> = [];
            for (let r = src.r2; r >= src.r1; r--) srcCol.push(s.cells[cellKey(r, c)]);
            const generated = generateAutoFillSequence(srcCol, count, -1, 0);
            generated.forEach((cell, i) => {
              const tr = src.r1 - 1 - i;
              if (!cell) delete s.cells[cellKey(tr, c)];
              else s.cells[cellKey(tr, c)] = cell;
            });
          }
        } else if (dst.c2 > src.c2) {
          // Fill Right
          const count = dst.c2 - src.c2;
          for (let r = src.r1; r <= src.r2; r++) {
            const srcRow: Array<CellData | undefined> = [];
            for (let c = src.c1; c <= src.c2; c++) srcRow.push(s.cells[cellKey(r, c)]);
            const generated = generateAutoFillSequence(srcRow, count, 0, 1);
            generated.forEach((cell, i) => {
              const tc = src.c2 + 1 + i;
              if (!cell) delete s.cells[cellKey(r, tc)];
              else s.cells[cellKey(r, tc)] = cell;
            });
          }
        } else if (dst.c1 < src.c1) {
          // Fill Left
          const count = src.c1 - dst.c1;
          for (let r = src.r1; r <= src.r2; r++) {
            const srcRow: Array<CellData | undefined> = [];
            for (let c = src.c2; c >= src.c1; c--) srcRow.push(s.cells[cellKey(r, c)]);
            const generated = generateAutoFillSequence(srcRow, count, 0, -1);
            generated.forEach((cell, i) => {
              const tc = src.c1 - 1 - i;
              if (!cell) delete s.cells[cellKey(r, tc)];
              else s.cells[cellKey(r, tc)] = cell;
            });
          }
        }
        return draft;
      });
      setSelection(dst);
    },
    [currentSheet, normSel, commitSheetsMutation, activeSheetIdx]
  );

  // Double-click fill handle: auto-fill down to match adjacent column
  const handleFillHandleDoubleClick = useCallback(() => {
    if (!currentSheet) return;
    const adjCol = normSel.c1 > 0 ? normSel.c1 - 1 : normSel.c2 + 1;
    let lastRow = normSel.r2;
    for (let r = normSel.r2 + 1; r < currentSheet.rowCount; r++) {
      const adj = currentSheet.cells[cellKey(r, adjCol)];
      if (adj && adj.raw.trim() !== '') lastRow = r;
      else break;
    }
    if (lastRow > normSel.r2) {
      executeAutoFill({ ...normSel, r2: lastRow });
    }
  }, [currentSheet, normSel, executeAutoFill]);

  // Execute drag-move of selected cell range
  const executeMoveSelection = useCallback(
    (destOrigin: CellCoord) => {
      if (!currentSheet) return;
      const dRow = destOrigin.row - normSel.r1;
      const dCol = destOrigin.col - normSel.c1;
      if (dRow === 0 && dCol === 0) return;

      const h = normSel.r2 - normSel.r1;
      const w = normSel.c2 - normSel.c1;
      const destR1 = Math.max(0, destOrigin.row);
      const destC1 = Math.max(0, destOrigin.col);

      commitSheetsMutation((draft) => {
        const s = draft[activeSheetIdx];
        const snapshot: Array<{ dr: number; dc: number; cell?: CellData }> = [];
        for (let r = normSel.r1; r <= normSel.r2; r++) {
          for (let c = normSel.c1; c <= normSel.c2; c++) {
            snapshot.push({
              dr: r - normSel.r1,
              dc: c - normSel.c1,
              cell: cloneCellData(s.cells[cellKey(r, c)]),
            });
            delete s.cells[cellKey(r, c)];
          }
        }
        for (const item of snapshot) {
          const tr = destR1 + item.dr;
          const tc = destC1 + item.dc;
          if (!item.cell) {
            delete s.cells[cellKey(tr, tc)];
          } else {
            if (item.cell.raw.startsWith('=')) {
              item.cell.raw = shiftFormulaReferences(item.cell.raw, destR1 - normSel.r1, destC1 - normSel.c1);
            }
            s.cells[cellKey(tr, tc)] = item.cell;
          }
        }
        s.rowCount = Math.max(s.rowCount, destR1 + h + 8);
        s.colCount = Math.max(s.colCount, destC1 + w + 4);
        return draft;
      });

      setActiveCell({ row: destR1, col: destC1 });
      setSelection({ r1: destR1, c1: destC1, r2: destR1 + h, c2: destC1 + w });
    },
    [currentSheet, normSel, commitSheetsMutation, activeSheetIdx]
  );

  // ============================================================================
  // AutoSum (Alt+=), Row/Col Insert & Delete, Sort, Merge, Sheet Management
  // ============================================================================

  const handleAutoSum = useCallback(() => {
    if (!currentSheet) return;
    const { row, col } = activeCell;
    // Detect contiguous numeric block above activeCell first
    let startR = row - 1;
    while (startR >= 0) {
      const val = evaluator.getValue(activeSheetIdx, startR, col);
      if (typeof val === 'number') startR--;
      else break;
    }
    if (startR < row - 1) {
      const formula = `=SUM(${coordToA1(startR + 1, col)}:${coordToA1(row - 1, col)})`;
      commitEdit(activeCell, formula);
      return;
    }
    // Otherwise check left contiguous numeric block
    let startC = col - 1;
    while (startC >= 0) {
      const val = evaluator.getValue(activeSheetIdx, row, startC);
      if (typeof val === 'number') startC--;
      else break;
    }
    if (startC < col - 1) {
      const formula = `=SUM(${coordToA1(row, startC + 1)}:${coordToA1(row, col - 1)})`;
      commitEdit(activeCell, formula);
      return;
    }
    // Otherwise start editing =SUM()
    startEditing(activeCell, '=SUM(');
  }, [currentSheet, activeCell, evaluator, activeSheetIdx, commitEdit, startEditing]);

  const insertRowAt = useCallback(
    (insertAt: number) => {
      commitSheetsMutation((draft) => {
        const s = draft[activeSheetIdx];
        const nextCells: Record<string, CellData> = {};
        for (const [k, cell] of Object.entries(s.cells)) {
          const [r, c] = k.split(',').map(Number);
          nextCells[cellKey(r >= insertAt ? r + 1 : r, c)] = cell;
        }
        s.cells = nextCells;
        s.rowCount += 1;
        s.merges = s.merges.map((m) => ({
          r1: m.r1 >= insertAt ? m.r1 + 1 : m.r1,
          r2: m.r2 >= insertAt ? m.r2 + 1 : m.r2,
          c1: m.c1,
          c2: m.c2,
        }));
        return draft;
      });
    },
    [commitSheetsMutation, activeSheetIdx]
  );

  const deleteRowAt = useCallback(
    (delRow: number) => {
      commitSheetsMutation((draft) => {
        const s = draft[activeSheetIdx];
        const nextCells: Record<string, CellData> = {};
        for (const [k, cell] of Object.entries(s.cells)) {
          const [r, c] = k.split(',').map(Number);
          if (r === delRow) continue;
          nextCells[cellKey(r > delRow ? r - 1 : r, c)] = cell;
        }
        s.cells = nextCells;
        s.rowCount = Math.max(MIN_GRID_ROWS, s.rowCount - 1);
        s.merges = s.merges
          .filter((m) => !(m.r1 === delRow && m.r2 === delRow))
          .map((m) => ({
            r1: m.r1 > delRow ? m.r1 - 1 : m.r1,
            r2: m.r2 >= delRow ? Math.max(m.r1, m.r2 - 1) : m.r2,
            c1: m.c1,
            c2: m.c2,
          }));
        return draft;
      });
    },
    [commitSheetsMutation, activeSheetIdx]
  );

  const insertColAt = useCallback(
    (insertAt: number) => {
      commitSheetsMutation((draft) => {
        const s = draft[activeSheetIdx];
        const nextCells: Record<string, CellData> = {};
        for (const [k, cell] of Object.entries(s.cells)) {
          const [r, c] = k.split(',').map(Number);
          nextCells[cellKey(r, c >= insertAt ? c + 1 : c)] = cell;
        }
        const nextWidths: Record<number, number> = {};
        for (const [cStr, w] of Object.entries(s.colWidths)) {
          const c = Number(cStr);
          nextWidths[c >= insertAt ? c + 1 : c] = w;
        }
        s.cells = nextCells;
        s.colWidths = nextWidths;
        s.colCount += 1;
        return draft;
      });
    },
    [commitSheetsMutation, activeSheetIdx]
  );

  const deleteColAt = useCallback(
    (delCol: number) => {
      commitSheetsMutation((draft) => {
        const s = draft[activeSheetIdx];
        const nextCells: Record<string, CellData> = {};
        for (const [k, cell] of Object.entries(s.cells)) {
          const [r, c] = k.split(',').map(Number);
          if (c === delCol) continue;
          nextCells[cellKey(r, c > delCol ? c - 1 : c)] = cell;
        }
        const nextWidths: Record<number, number> = {};
        for (const [cStr, w] of Object.entries(s.colWidths)) {
          const c = Number(cStr);
          if (c === delCol) continue;
          nextWidths[c > delCol ? c - 1 : c] = w;
        }
        s.cells = nextCells;
        s.colWidths = nextWidths;
        s.colCount = Math.max(MIN_GRID_COLS, s.colCount - 1);
        return draft;
      });
    },
    [commitSheetsMutation, activeSheetIdx]
  );

  const toggleMergeSelection = useCallback(() => {
    if (!currentSheet) return;
    if (normSel.r1 === normSel.r2 && normSel.c1 === normSel.c2) {
      // Unmerge if active cell is inside an existing merge
      const hasMerge = currentSheet.merges.some((m) => isCellInRange(normSel.r1, normSel.c1, m));
      if (!hasMerge) {
        onNotify?.('请先框选多个单元格后再合并');
        return;
      }
      commitSheetsMutation((draft) => {
        const s = draft[activeSheetIdx];
        s.merges = s.merges.filter((m) => !isCellInRange(normSel.r1, normSel.c1, m));
        return draft;
      });
      return;
    }

    commitSheetsMutation((draft) => {
      const s = draft[activeSheetIdx];
      const overlaps = s.merges.some(
        (m) => !(m.r2 < normSel.r1 || m.r1 > normSel.r2 || m.c2 < normSel.c1 || m.c1 > normSel.c2)
      );
      if (overlaps) {
        s.merges = s.merges.filter(
          (m) => m.r2 < normSel.r1 || m.r1 > normSel.r2 || m.c2 < normSel.c1 || m.c1 > normSel.c2
        );
      } else {
        s.merges.push({ ...normSel });
      }
      return draft;
    });
  }, [currentSheet, normSel, commitSheetsMutation, activeSheetIdx, onNotify]);

  const sortByColumn = useCallback(
    (colIdx: number, asc: boolean) => {
      if (!currentSheet) return;
      // Sort rows 1..lastUsedRow (preserving row 0 header!)
      let lastRow = 0;
      let lastCol = colIdx;
      for (const [k, cell] of Object.entries(currentSheet.cells)) {
        if (!cell || cell.raw === '') continue;
        const [r, c] = k.split(',').map(Number);
        if (r > lastRow) lastRow = r;
        if (c > lastCol) lastCol = c;
      }
      if (lastRow < 2) return;

      commitSheetsMutation((draft) => {
        const s = draft[activeSheetIdx];
        const rowIndices = Array.from({ length: lastRow }, (_, i) => i + 1);
        const rowsData = rowIndices.map((r) => {
          const vals: Record<number, CellData> = {};
          for (let c = 0; c <= lastCol; c++) {
            const cell = s.cells[cellKey(r, c)];
            if (cell) vals[c] = cell;
          }
          const sortVal = evaluator.getValue(activeSheetIdx, r, colIdx);
          return { vals, sortVal };
        });

        rowsData.sort((a, b) => {
          const av = a.sortVal;
          const bv = b.sortVal;
          if (av === null && bv === null) return 0;
          if (av === null) return 1;
          if (bv === null) return -1;
          let cmp: number;
          if (typeof av === 'number' && typeof bv === 'number') {
            cmp = av - bv;
          } else {
            cmp = String(av).localeCompare(String(bv), 'zh-CN');
          }
          return asc ? cmp : -cmp;
        });

        for (let i = 0; i < rowIndices.length; i++) {
          const r = rowIndices[i];
          for (let c = 0; c <= lastCol; c++) delete s.cells[cellKey(r, c)];
          for (const [cStr, cell] of Object.entries(rowsData[i].vals)) {
            s.cells[cellKey(r, Number(cStr))] = cell;
          }
        }
        return draft;
      });
      onNotify?.(`已按 ${colIndexToLetter(colIdx)} 列${asc ? '升序' : '降序'}排列`);
    },
    [currentSheet, evaluator, activeSheetIdx, commitSheetsMutation, onNotify]
  );

  // Sheet CRUD
  const addNewSheet = useCallback(() => {
    let idx = sheets.length + 1;
    while (sheets.some((s) => s.name === `Sheet${idx}`)) idx++;
    const newSheet: SheetModel = {
      id: `sheet-${Date.now()}`,
      name: `Sheet${idx}`,
      rowCount: MIN_GRID_ROWS,
      colCount: MIN_GRID_COLS,
      cells: {},
      colWidths: {},
      rowHeights: {},
      merges: [],
      frozenRows: 0,
    };
    commitSheetsMutation((draft) => [...draft, newSheet], sheets.length);
  }, [sheets, commitSheetsMutation]);

  const deleteSheetAt = useCallback(
    (idx: number) => {
      if (sheets.length <= 1) {
        onNotify?.('至少保留一个工作表');
        return;
      }
      const nextIdx = Math.max(0, Math.min(idx, sheets.length - 2));
      commitSheetsMutation((draft) => draft.filter((_, i) => i !== idx), nextIdx);
    },
    [sheets.length, commitSheetsMutation, onNotify]
  );

  const duplicateSheetAt = useCallback(
    (idx: number) => {
      const target = sheets[idx];
      if (!target) return;
      const copy = cloneSheet(target);
      copy.id = `sheet-${Date.now()}`;
      copy.name = `${target.name} (副本)`.slice(0, 31);
      commitSheetsMutation((draft) => {
        draft.splice(idx + 1, 0, copy);
        return draft;
      }, idx + 1);
    },
    [sheets, commitSheetsMutation]
  );

  const commitSheetRename = useCallback(
    (idx: number, nextName: string) => {
      const trimmed = nextName.trim().slice(0, 31);
      setRenamingSheetIdx(null);
      if (!trimmed || trimmed === sheets[idx]?.name) return;
      commitSheetsMutation((draft) => {
        if (draft[idx]) draft[idx].name = trimmed;
        return draft;
      });
    },
    [sheets, commitSheetsMutation]
  );

  // ============================================================================
  // Column & Row Resize Drag Handlers
  // ============================================================================

  const startColResize = (e: React.MouseEvent, colIdx: number) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = currentSheet?.colWidths[colIdx] || DEFAULT_COL_WIDTH;

    const onMove = (ev: MouseEvent) => {
      const nextW = Math.max(44, Math.min(520, startW + (ev.clientX - startX)));
      setSheets((prev) =>
        prev.map((s, idx) =>
          idx === activeSheetIdx ? { ...s, colWidths: { ...s.colWidths, [colIdx]: nextW } } : s
        )
      );
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      scheduleSyncToDocument(sheets, activeSheetIdx);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const autoFitColWidth = (colIdx: number) => {
    if (!currentSheet) return;
    let maxLen = 6;
    for (let r = 0; r < currentSheet.rowCount; r++) {
      const txt = evaluator.getDisplayText(activeSheetIdx, r, colIdx);
      if (!txt) continue;
      // Approximate CJK width = 2 chars
      let w = 0;
      for (const ch of txt) w += /[\u4e00-\u9fff]/.test(ch) ? 2 : 1;
      if (w > maxLen) maxLen = w;
    }
    const px = Math.max(64, Math.min(420, maxLen * 8 + 26));
    commitSheetsMutation((draft) => {
      draft[activeSheetIdx].colWidths[colIdx] = px;
      return draft;
    });
  };

  const startRowResize = (e: React.MouseEvent, rowIdx: number) => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startH = currentSheet?.rowHeights[rowIdx] || DEFAULT_ROW_HEIGHT;

    const onMove = (ev: MouseEvent) => {
      const nextH = Math.max(22, Math.min(240, startH + (ev.clientY - startY)));
      setSheets((prev) =>
        prev.map((s, idx) =>
          idx === activeSheetIdx ? { ...s, rowHeights: { ...s.rowHeights, [rowIdx]: nextH } } : s
        )
      );
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      scheduleSyncToDocument(sheets, activeSheetIdx);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Global mouseup to complete drag selection / fill handle / drag-move
  useEffect(() => {
    if (dragMode === 'none') return;
    const onMouseUp = () => {
      if (dragMode === 'fill' && fillTargetRange) {
        executeAutoFill(fillTargetRange);
      } else if (dragMode === 'move' && moveTargetOrigin) {
        executeMoveSelection(moveTargetOrigin);
      }
      setDragMode('none');
      setFillTargetRange(null);
      setMoveTargetOrigin(null);
    };
    window.addEventListener('mouseup', onMouseUp);
    return () => window.removeEventListener('mouseup', onMouseUp);
  }, [dragMode, fillTargetRange, moveTargetOrigin, executeAutoFill, executeMoveSelection]);

  // Close color/fx popovers on outside click
  useEffect(() => {
    if (openPicker === 'none') return;
    const close = () => setOpenPicker('none');
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [openPicker]);

  // ============================================================================
  // Navigation Helpers (including WPS Ctrl+Arrow jump to data edge)
  // ============================================================================

  const moveSelectionBy = useCallback(
    (dRow: number, dCol: number, extend: boolean, jumpEdge: boolean) => {
      if (!currentSheet) return;
      const anchor = extend ? { row: selection.r2, col: selection.c2 } : activeCell;
      let nextR = anchor.row;
      let nextC = anchor.col;

      const isNonEmpty = (r: number, c: number) => {
        const cell = currentSheet.cells[cellKey(r, c)];
        return Boolean(cell && cell.raw.trim() !== '');
      };

      if (jumpEdge) {
        const startFilled = isNonEmpty(nextR, nextC);
        const stepNextR = nextR + dRow;
        const stepNextC = nextC + dCol;
        const nextFilled =
          stepNextR >= 0 &&
          stepNextR < currentSheet.rowCount &&
          stepNextC >= 0 &&
          stepNextC < currentSheet.colCount &&
          isNonEmpty(stepNextR, stepNextC);

        if (startFilled && nextFilled) {
          while (
            nextR + dRow >= 0 &&
            nextR + dRow < currentSheet.rowCount &&
            nextC + dCol >= 0 &&
            nextC + dCol < currentSheet.colCount &&
            isNonEmpty(nextR + dRow, nextC + dCol)
          ) {
            nextR += dRow;
            nextC += dCol;
          }
        } else {
          nextR = Math.max(0, Math.min(currentSheet.rowCount - 1, nextR + dRow));
          nextC = Math.max(0, Math.min(currentSheet.colCount - 1, nextC + dCol));
          while (
            nextR + dRow >= 0 &&
            nextR + dRow < currentSheet.rowCount &&
            nextC + dCol >= 0 &&
            nextC + dCol < currentSheet.colCount &&
            !isNonEmpty(nextR, nextC)
          ) {
            nextR += dRow;
            nextC += dCol;
          }
        }
      } else {
        nextR = Math.max(0, Math.min(currentSheet.rowCount - 1, nextR + dRow));
        nextC = Math.max(0, Math.min(currentSheet.colCount - 1, nextC + dCol));
      }

      if (extend) {
        setSelection({ r1: activeCell.row, c1: activeCell.col, r2: nextR, c2: nextC });
      } else {
        setActiveCell({ row: nextR, col: nextC });
        setSelection({ r1: nextR, c1: nextC, r2: nextR, c2: nextC });
      }
    },
    [currentSheet, activeCell, selection]
  );

  // ============================================================================
  // WPS Spreadsheets Keyboard Shortcuts
  // ============================================================================

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!currentSheet) return;
      const target = e.target as HTMLElement | null;
      const isToolbarInput =
        target &&
        (target === formulaInputRef.current ||
          target === findInputRef.current ||
          target === nameBoxInputRef.current ||
          target.closest('.pl-modal-backdrop') ||
          target.closest('.pl-sheet-rename-input'));
      if (isToolbarInput) return;

      const mod = e.metaKey || e.ctrlKey;

      // When inline editing cell
      if (editingCell) {
        if (e.key === 'F4' && draftValue.startsWith('=') && cellInputRef.current) {
          e.preventDefault();
          const pos = cellInputRef.current.selectionStart ?? draftValue.length;
          const res = toggleReferenceLockAtCursor(draftValue, pos);
          if (res) {
            setDraftValue(res.nextFormula);
            requestAnimationFrame(() =>
              cellInputRef.current?.setSelectionRange(res.nextCursor, res.nextCursor)
            );
          }
        }
        return;
      }

      // Check focus is inside spreadsheet or body (not another modal/input)
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }

      // WPS Sheet Tab Switching: Ctrl+PageUp / Ctrl+PageDown
      if (mod && e.key === 'PageDown') {
        e.preventDefault();
        if (activeSheetIdx < sheets.length - 1) setActiveSheetIdx(activeSheetIdx + 1);
        return;
      }
      if (mod && e.key === 'PageUp') {
        e.preventDefault();
        if (activeSheetIdx > 0) setActiveSheetIdx(activeSheetIdx - 1);
        return;
      }

      // AutoSum: Alt + =
      if (e.altKey && e.key === '=') {
        e.preventDefault();
        handleAutoSum();
        return;
      }

      // F2: Edit active cell
      if (e.key === 'F2') {
        e.preventDefault();
        startEditing(activeCell);
        return;
      }

      if (mod) {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if (key === 'y' || (key === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
          return;
        }
        if (key === 'b') {
          e.preventDefault();
          toggleFormatFlag('bold');
          return;
        }
        if (key === 'i') {
          e.preventDefault();
          toggleFormatFlag('italic');
          return;
        }
        if (key === 'u') {
          e.preventDefault();
          toggleFormatFlag('underline');
          return;
        }
        if (key === '5' && !e.shiftKey) {
          e.preventDefault();
          toggleFormatFlag('strikethrough');
          return;
        }
        if (e.shiftKey && (e.key === '!' || e.code === 'Digit1')) {
          e.preventDefault();
          setNumberFormat('number');
          return;
        }
        if (e.shiftKey && (e.key === '$' || e.code === 'Digit4')) {
          e.preventDefault();
          setNumberFormat('currency');
          return;
        }
        if (e.shiftKey && (e.key === '%' || e.code === 'Digit5')) {
          e.preventDefault();
          setNumberFormat('percent');
          return;
        }
        if (key === 'c') {
          e.preventDefault();
          copySelection('copy');
          return;
        }
        if (key === 'x') {
          e.preventDefault();
          copySelection('cut');
          return;
        }
        if (key === 'v') {
          e.preventDefault();
          pasteAtSelection(e.shiftKey);
          return;
        }
        if (key === 'd') {
          e.preventDefault();
          fillDownShortcut();
          return;
        }
        if (key === 'r') {
          e.preventDefault();
          fillRightShortcut();
          return;
        }
        if (key === 'a') {
          e.preventDefault();
          setSelection({
            r1: 0,
            c1: 0,
            r2: currentSheet.rowCount - 1,
            c2: currentSheet.colCount - 1,
          });
          return;
        }
        if (key === 'f') {
          e.preventDefault();
          setFindOpen(true);
          setFindReplaceOpen(false);
          requestAnimationFrame(() => findInputRef.current?.focus());
          return;
        }
        if (key === 'h') {
          e.preventDefault();
          setFindOpen(true);
          setFindReplaceOpen(true);
          requestAnimationFrame(() => findInputRef.current?.focus());
          return;
        }
        if (key === 'g') {
          e.preventDefault();
          nameBoxInputRef.current?.focus();
          nameBoxInputRef.current?.select();
          return;
        }
        if (e.key === ';' || e.key === ':') {
          e.preventDefault();
          commitEdit(activeCell, formatDateNow(e.shiftKey));
          return;
        }
        if (e.key === 'Home') {
          e.preventDefault();
          setActiveCell({ row: 0, col: 0 });
          setSelection({ r1: 0, c1: 0, r2: 0, c2: 0 });
          return;
        }
        if (e.key === 'End') {
          e.preventDefault();
          let maxR = 0;
          let maxC = 0;
          for (const [k, cell] of Object.entries(currentSheet.cells)) {
            if (!cell || cell.raw === '') continue;
            const [r, c] = k.split(',').map(Number);
            if (r > maxR) maxR = r;
            if (c > maxC) maxC = c;
          }
          setActiveCell({ row: maxR, col: maxC });
          setSelection({ r1: maxR, c1: maxC, r2: maxR, c2: maxC });
          return;
        }
        if (e.key === ' ') {
          e.preventDefault();
          setSelection({ r1: 0, c1: normSel.c1, r2: currentSheet.rowCount - 1, c2: normSel.c2 });
          return;
        }
      }

      if (e.shiftKey && e.key === ' ') {
        e.preventDefault();
        setSelection({ r1: normSel.r1, c1: 0, r2: normSel.r2, c2: currentSheet.colCount - 1 });
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        moveSelectionBy(-1, 0, e.shiftKey, mod);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        moveSelectionBy(1, 0, e.shiftKey, mod);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        moveSelectionBy(0, -1, e.shiftKey, mod);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        moveSelectionBy(0, 1, e.shiftKey, mod);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        moveSelectionBy(0, e.shiftKey ? -1 : 1, false, false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        moveSelectionBy(e.shiftKey ? -1 : 1, 0, false, false);
      } else if (e.key === 'Home') {
        e.preventDefault();
        setActiveCell({ row: activeCell.row, col: 0 });
        setSelection({ r1: activeCell.row, c1: 0, r2: activeCell.row, c2: 0 });
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        clearSelectionContents();
      } else if (e.key === 'Escape') {
        setClipboard(null);
        setFindOpen(false);
        setOpenPicker('none');
      } else if (!mod && !e.altKey && (e.key.length === 1 || e.key === 'Process')) {
        // Mount and focus inline editor synchronously so the browser's own native
        // text input / IME inserts the character cleanly once without duplication.
        flushSync(() => {
          setSelection({
            r1: activeCell.row,
            c1: activeCell.col,
            r2: activeCell.row,
            c2: activeCell.col,
          });
          setEditingCell(activeCell);
          setDraftValue('');
        });
        cellInputRef.current?.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentSheet,
    editingCell,
    draftValue,
    activeCell,
    activeSheetIdx,
    sheets.length,
    normSel,
    handleAutoSum,
    startEditing,
    handleUndo,
    handleRedo,
    toggleFormatFlag,
    setNumberFormat,
    copySelection,
    pasteAtSelection,
    fillDownShortcut,
    fillRightShortcut,
    commitEdit,
    moveSelectionBy,
    clearSelectionContents,
  ]);

  // ============================================================================
  // Find & Replace Actions
  // ============================================================================

  const jumpNextMatch = () => {
    if (findMatches.length === 0) return;
    const after = findMatches.find(
      (m) => m.row > activeCell.row || (m.row === activeCell.row && m.col > activeCell.col)
    );
    const target = after || findMatches[0];
    setActiveCell(target);
    setSelection({ r1: target.row, c1: target.col, r2: target.row, c2: target.col });
  };

  const handleReplaceAll = () => {
    const q = findQuery;
    if (!q || !currentSheet) return;
    let count = 0;
    commitSheetsMutation((draft) => {
      const s = draft[activeSheetIdx];
      for (const [k, cell] of Object.entries(s.cells)) {
        if (cell.raw.includes(q)) {
          s.cells[k] = { ...cell, raw: cell.raw.split(q).join(replaceText) };
          count++;
        }
      }
      return draft;
    });
    onNotify?.(`已替换 ${count} 处匹配项`);
  };

  // ============================================================================
  // Exports
  // ============================================================================

  const exportWorkbook = async (format: 'xlsx' | 'csv') => {
    const baseName = name.replace(/\.[^.]+$/, '');
    if (format === 'csv') {
      const csv = serializeSheetToDelimited({ sheets }, activeSheetIdx, ',');
      triggerBlobDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${baseName}.csv`);
      onNotify?.(`已导出 ${baseName}.csv`);
    } else {
      const bytes = await serializeWorkbookToXlsx({ sheets });
      triggerBlobDownload(
        new Blob([new Uint8Array(bytes)], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        `${baseName}.xlsx`
      );
      onNotify?.(`已导出 ${baseName}.xlsx（含公式与格式）`);
    }
  };

  const exportToMarkdownTable = () => {
    if (!currentSheet) return;
    let maxR = 0;
    let maxC = 0;
    for (const [k, cell] of Object.entries(currentSheet.cells)) {
      if (!cell || cell.raw === '') continue;
      const [r, c] = k.split(',').map(Number);
      if (r > maxR) maxR = r;
      if (c > maxC) maxC = c;
    }
    const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
    const getRow = (r: number) =>
      Array.from({ length: maxC + 1 }, (_, c) => esc(evaluator.getDisplayText(activeSheetIdx, r, c)));
    const head = getRow(0);
    const lines = [
      `# ${name.replace(/\.[^.]+$/, '')} — ${currentSheet.name}`,
      '',
      `| ${head.join(' | ')} |`,
      `| ${head.map(() => '---').join(' | ')} |`,
      ...Array.from({ length: maxR }, (_, i) => `| ${getRow(i + 1).join(' | ')} |`),
    ];
    onConvertToMarkdown(`${name.replace(/\.[^.]+$/, '')}.md`, lines.join('\n') + '\n');
  };

  // ============================================================================
  // Context Menu Builders
  // ============================================================================

  const openCellContextMenu = (e: React.MouseEvent, row: number, col: number) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isCellInRange(row, col, selection)) {
      setActiveCell({ row, col });
      setSelection({ r1: row, c1: col, r2: row, c2: col });
    }
    const items: ContextMenuItem[] = [
      { id: 'c-cut', label: '剪切', shortcut: 'Ctrl+X', icon: <Scissors size={13} />, onClick: () => copySelection('cut') },
      { id: 'c-copy', label: '复制', shortcut: 'Ctrl+C', icon: <Copy size={13} />, onClick: () => copySelection('copy') },
      { id: 'c-paste', label: '粘贴', shortcut: 'Ctrl+V', onClick: () => pasteAtSelection(false) },
      { id: 'c-paste-val', label: '仅粘贴数值', shortcut: 'Ctrl+Shift+V', onClick: () => pasteAtSelection(true) },
      { id: 'c-div-1', divider: true },
      { id: 'c-ins-row', label: '在上方插入行', icon: <Rows3 size={13} />, onClick: () => insertRowAt(row) },
      { id: 'c-del-row', label: '删除当前行', danger: true, icon: <Trash2 size={13} />, onClick: () => deleteRowAt(row) },
      { id: 'c-ins-col', label: '在左侧插入列', icon: <Columns3 size={13} />, onClick: () => insertColAt(col) },
      { id: 'c-del-col', label: '删除当前列', danger: true, icon: <Trash2 size={13} />, onClick: () => deleteColAt(col) },
      { id: 'c-div-2', divider: true },
      { id: 'c-merge', label: '合并 / 取消合并单元格', icon: <Combine size={13} />, onClick: toggleMergeSelection },
      { id: 'c-clear', label: '清除内容', shortcut: 'Del', onClick: clearSelectionContents },
      { id: 'c-clear-fmt', label: '清除格式', icon: <Eraser size={13} />, onClick: clearSelectionFormat },
    ];
    setContextMenu({ open: true, x: e.clientX, y: e.clientY, items });
  };

  const openSheetTabContextMenu = (e: React.MouseEvent, idx: number) => {
    e.preventDefault();
    e.stopPropagation();
    const items: ContextMenuItem[] = [
      {
        id: 'st-rename',
        label: '重命名工作表',
        onClick: () => {
          setRenamingSheetIdx(idx);
          setRenameSheetDraft(sheets[idx]?.name || '');
        },
      },
      { id: 'st-dup', label: '创建工作表副本', onClick: () => duplicateSheetAt(idx) },
      { id: 'st-div', divider: true },
      {
        id: 'st-del',
        label: '删除工作表',
        danger: true,
        disabled: sheets.length <= 1,
        onClick: () => deleteSheetAt(idx),
      },
    ];
    setContextMenu({ open: true, x: e.clientX, y: e.clientY, items });
  };

  // ============================================================================
  // Mouse Interactions on Cells
  // ============================================================================

  const handleCellMouseDown = (e: React.MouseEvent, row: number, col: number) => {
    if (e.button !== 0) return;

    // Formula reference point-and-click insertion while editing a formula!
    if (editingCell && draftValue.startsWith('=') && (editingCell.row !== row || editingCell.col !== col)) {
      e.preventDefault();
      const ref = coordToA1(row, col);
      const input = cellInputRef.current;
      const pos = input?.selectionStart ?? draftValue.length;
      const end = input?.selectionEnd ?? draftValue.length;
      const next = draftValue.slice(0, pos) + ref + draftValue.slice(end);
      setDraftValue(next);
      requestAnimationFrame(() => {
        if (input) {
          input.focus();
          const p = pos + ref.length;
          input.setSelectionRange(p, p);
        }
      });
      return;
    }

    if (editingCell && (editingCell.row !== row || editingCell.col !== col)) {
      commitEdit();
    }

    if (e.shiftKey) {
      setSelection({ r1: activeCell.row, c1: activeCell.col, r2: row, c2: col });
      return;
    }

    setActiveCell({ row, col });
    setSelection({ r1: row, c1: col, r2: row, c2: col });
    setDragMode('select');
  };

  const handleCellMouseEnter = (row: number, col: number) => {
    if (dragMode === 'select') {
      setSelection((prev) => ({ ...prev, r2: row, c2: col }));
    } else if (dragMode === 'fill') {
      const drDown = row - normSel.r2;
      const drUp = normSel.r1 - row;
      const dcRight = col - normSel.c2;
      const dcLeft = normSel.c1 - col;
      const maxVert = Math.max(drDown, drUp);
      const maxHoriz = Math.max(dcRight, dcLeft);

      if (maxVert <= 0 && maxHoriz <= 0) {
        setFillTargetRange(null);
      } else if (maxVert >= maxHoriz) {
        if (drDown > 0) setFillTargetRange({ ...normSel, r2: row });
        else setFillTargetRange({ ...normSel, r1: row });
      } else {
        if (dcRight > 0) setFillTargetRange({ ...normSel, c2: col });
        else setFillTargetRange({ ...normSel, c1: col });
      }
    } else if (dragMode === 'move') {
      const originR = Math.max(0, row - moveGrabOffsetRef.current.row);
      const originC = Math.max(0, col - moveGrabOffsetRef.current.col);
      setMoveTargetOrigin({ row: originR, col: originC });
    }
  };

  const startMoveSelectionDrag = (e: React.MouseEvent, row: number, col: number) => {
    e.preventDefault();
    e.stopPropagation();
    moveGrabOffsetRef.current = { row: row - normSel.r1, col: col - normSel.c1 };
    setMoveTargetOrigin({ row: normSel.r1, col: normSel.c1 });
    setDragMode('move');
  };

  const filteredFunctions = useMemo(() => {
    const q = fxQuery.trim().toLowerCase();
    if (!q) return FORMULA_CATALOG;
    return FORMULA_CATALOG.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        f.desc.toLowerCase().includes(q) ||
        f.category.includes(q)
    );
  }, [fxQuery]);

  const movePreviewRange: CellRange | null = useMemo(() => {
    if (dragMode !== 'move' || !moveTargetOrigin) return null;
    const h = normSel.r2 - normSel.r1;
    const w = normSel.c2 - normSel.c1;
    return {
      r1: moveTargetOrigin.row,
      c1: moveTargetOrigin.col,
      r2: moveTargetOrigin.row + h,
      c2: moveTargetOrigin.col + w,
    };
  }, [dragMode, moveTargetOrigin, normSel]);

  if (error) return <div className="pl-banner is-error">{error}</div>;
  if (loading || !currentSheet) return <div className="pl-banner">正在加载电子表格…</div>;

  const formulaBarValue = editingCell ? draftValue : activeCellData?.raw ?? '';

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      style={{ outline: 'none' }}
      className="pl-viewer-container pl-sheet-editor"
    >
      {/* Row 1: Formatting & Action Ribbon Toolbar */}
      <div className="pl-sheet-ribbon">
        <div className="pl-sheet-ribbon-group">
          <button
            type="button"
            className="pl-md-btn"
            disabled={undoCount === 0}
            onClick={handleUndo}
            title="撤销 (Ctrl+Z)"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="pl-md-btn"
            disabled={redoCount === 0}
            onClick={handleRedo}
            title="重做 (Ctrl+Y)"
          >
            <Redo2 size={14} />
          </button>
        </div>

        <span className="pl-divider-v" />

        {/* Text Style */}
        <div className="pl-sheet-ribbon-group">
          <select
            className="pl-sheet-select"
            value={activeFormat.fontSize || 13}
            onChange={(e) =>
              applyFormatToSelection((prev) => ({ ...prev, fontSize: Number(e.target.value) }))
            }
            title="字号"
          >
            {FONT_SIZES.map((sz) => (
              <option key={sz} value={sz}>
                {sz}px
              </option>
            ))}
          </select>

          <button
            type="button"
            className={`pl-md-btn ${activeFormat.bold ? 'is-active' : ''}`}
            onClick={() => toggleFormatFlag('bold')}
            title="加粗 (Ctrl+B)"
          >
            <Bold size={14} />
          </button>
          <button
            type="button"
            className={`pl-md-btn ${activeFormat.italic ? 'is-active' : ''}`}
            onClick={() => toggleFormatFlag('italic')}
            title="斜体 (Ctrl+I)"
          >
            <Italic size={14} />
          </button>
          <button
            type="button"
            className={`pl-md-btn ${activeFormat.underline ? 'is-active' : ''}`}
            onClick={() => toggleFormatFlag('underline')}
            title="下划线 (Ctrl+U)"
          >
            <Underline size={14} />
          </button>
          <button
            type="button"
            className={`pl-md-btn ${activeFormat.strikethrough ? 'is-active' : ''}`}
            onClick={() => toggleFormatFlag('strikethrough')}
            title="删除线 (Ctrl+5)"
          >
            <Strikethrough size={14} />
          </button>

          {/* Text Color Picker */}
          <div className="pl-popover-anchor" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="pl-md-btn"
              onClick={() => setOpenPicker((p) => (p === 'textColor' ? 'none' : 'textColor'))}
              title="字体颜色"
            >
              <Palette size={14} style={{ color: activeFormat.color || 'currentColor' }} />
            </button>
            {openPicker === 'textColor' && (
              <div className="pl-popover pl-sheet-color-popover">
                <div className="pl-popover-label">字体颜色</div>
                <div className="pl-color-grid">
                  {TEXT_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      className="pl-color-swatch"
                      style={{ background: hex }}
                      onClick={() => {
                        applyFormatToSelection((prev) => ({ ...prev, color: hex }));
                        setOpenPicker('none');
                      }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  className="pl-popover-item"
                  onClick={() => {
                    applyFormatToSelection((prev) => ({ ...prev, color: undefined }));
                    setOpenPicker('none');
                  }}
                >
                  恢复默认颜色
                </button>
              </div>
            )}
          </div>

          {/* Background Fill Picker */}
          <div className="pl-popover-anchor" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="pl-md-btn"
              onClick={() => setOpenPicker((p) => (p === 'bgColor' ? 'none' : 'bgColor'))}
              title="单元格填充色"
            >
              <PaintBucket size={14} style={{ color: activeFormat.bgColor || 'currentColor' }} />
            </button>
            {openPicker === 'bgColor' && (
              <div className="pl-popover pl-sheet-color-popover">
                <div className="pl-popover-label">单元格背景色</div>
                <div className="pl-color-grid">
                  {FILL_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      className="pl-color-swatch"
                      style={{ background: hex }}
                      onClick={() => {
                        applyFormatToSelection((prev) => ({ ...prev, bgColor: hex }));
                        setOpenPicker('none');
                      }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  className="pl-popover-item"
                  onClick={() => {
                    applyFormatToSelection((prev) => ({ ...prev, bgColor: undefined }));
                    setOpenPicker('none');
                  }}
                >
                  清除背景色
                </button>
              </div>
            )}
          </div>
        </div>

        <span className="pl-divider-v" />

        {/* Alignment, Borders, Merge, Wrap */}
        <div className="pl-sheet-ribbon-group">
          <button
            type="button"
            className={`pl-md-btn ${activeFormat.align === 'left' ? 'is-active' : ''}`}
            onClick={() => applyFormatToSelection((p) => ({ ...p, align: 'left' }))}
            title="左对齐"
          >
            <AlignLeft size={14} />
          </button>
          <button
            type="button"
            className={`pl-md-btn ${activeFormat.align === 'center' ? 'is-active' : ''}`}
            onClick={() => applyFormatToSelection((p) => ({ ...p, align: 'center' }))}
            title="居中对齐"
          >
            <AlignCenter size={14} />
          </button>
          <button
            type="button"
            className={`pl-md-btn ${activeFormat.align === 'right' ? 'is-active' : ''}`}
            onClick={() => applyFormatToSelection((p) => ({ ...p, align: 'right' }))}
            title="右对齐"
          >
            <AlignRight size={14} />
          </button>
          <button
            type="button"
            className={`pl-md-btn ${activeFormat.wrapText ? 'is-active' : ''}`}
            onClick={() => toggleFormatFlag('wrapText')}
            title="自动换行 (编辑中按 Alt+Enter 强制换行)"
          >
            <WrapText size={14} />
          </button>
          <button
            type="button"
            className={`pl-md-btn ${activeFormat.borders ? 'is-active' : ''}`}
            onClick={() =>
              applyFormatToSelection((p) => ({
                ...p,
                borders: p.borders ? undefined : { top: true, right: true, bottom: true, left: true },
              }))
            }
            title="切换单元格边框"
          >
            <Grid2x2 size={14} />
          </button>
          <button
            type="button"
            className="pl-md-btn"
            onClick={toggleMergeSelection}
            title="合并 / 取消合并选区"
          >
            <Combine size={14} />
          </button>
        </div>

        <span className="pl-divider-v" />

        {/* Number Formats & Formulas */}
        <div className="pl-sheet-ribbon-group">
          <button
            type="button"
            className={`pl-md-btn ${activeFormat.numFmt === 'currency' ? 'is-active' : ''}`}
            onClick={() => setNumberFormat('currency')}
            title="货币格式 (Ctrl+Shift+4)"
          >
            ¥
          </button>
          <button
            type="button"
            className={`pl-md-btn ${activeFormat.numFmt === 'percent' ? 'is-active' : ''}`}
            onClick={() => setNumberFormat('percent')}
            title="百分比格式 (Ctrl+Shift+5)"
          >
            %
          </button>
          <button
            type="button"
            className={`pl-md-btn ${activeFormat.numFmt === 'number' ? 'is-active' : ''}`}
            onClick={() => setNumberFormat('number')}
            title="千分位小数 (Ctrl+Shift+1)"
          >
            ,00
          </button>
          <button
            type="button"
            className="pl-md-btn"
            onClick={handleAutoSum}
            title="自动求和 =SUM(...) (Alt+=)"
          >
            <Sigma size={14} />
            <span>求和</span>
          </button>
          <button
            type="button"
            className="pl-md-btn"
            onClick={clearSelectionFormat}
            title="清除所选单元格格式"
          >
            <Eraser size={14} />
          </button>
        </div>

        <span className="pl-divider-v" />

        {/* Structure & Sort & Search */}
        <div className="pl-sheet-ribbon-group">
          <button
            type="button"
            className="pl-md-btn"
            onClick={() => insertRowAt(normSel.r1)}
            title="在选区上方插入行"
          >
            <Rows3 size={14} />
          </button>
          <button
            type="button"
            className="pl-md-btn"
            onClick={() => insertColAt(normSel.c1)}
            title="在选区左侧插入列"
          >
            <Columns3 size={14} />
          </button>
          <button
            type="button"
            className="pl-md-btn"
            onClick={() => sortByColumn(activeCell.col, true)}
            title={`按 ${colIndexToLetter(activeCell.col)} 列升序排列`}
          >
            <ArrowDownAZ size={14} />
          </button>
          <button
            type="button"
            className="pl-md-btn"
            onClick={() => sortByColumn(activeCell.col, false)}
            title={`按 ${colIndexToLetter(activeCell.col)} 列降序排列`}
          >
            <ArrowUpZA size={14} />
          </button>
          <button
            type="button"
            className={`pl-md-btn ${currentSheet.frozenRows > 0 ? 'is-active' : ''}`}
            onClick={() =>
              commitSheetsMutation((draft) => {
                draft[activeSheetIdx].frozenRows = draft[activeSheetIdx].frozenRows > 0 ? 0 : 1;
                return draft;
              })
            }
            title="冻结 / 取消冻结首行"
          >
            <Lock size={13} />
            <span>冻结首行</span>
          </button>
          <button
            type="button"
            className={`pl-md-btn ${findOpen ? 'is-active' : ''}`}
            onClick={() => {
              setFindOpen((v) => !v);
              requestAnimationFrame(() => findInputRef.current?.focus());
            }}
            title="查找与替换 (Ctrl+F / Ctrl+H)"
          >
            <Search size={14} />
          </button>
        </div>

        {/* Right Exports */}
        <div className="pl-sheet-ribbon-group" style={{ marginLeft: 'auto' }}>
          <button type="button" className="pl-pill-btn" onClick={exportToMarkdownTable}>
            <FileSpreadsheet size={12} />
            转 MD
          </button>
          <button type="button" className="pl-pill-btn" onClick={() => exportWorkbook('csv')}>
            <Download size={12} />
            CSV
          </button>
          <button
            type="button"
            className="pl-pill-btn is-primary"
            onClick={() => exportWorkbook('xlsx')}
          >
            <Download size={12} />
            导出 XLSX
          </button>
        </div>
      </div>

      {/* Row 2: WPS/Excel Formula Bar */}
      <div className="pl-sheet-formulabar">
        <input
          ref={nameBoxInputRef}
          className="pl-sheet-namebox"
          value={displayNameBox}
          title="名称框：输入单元格地址（如 G15）回车即可快速定位 (Ctrl+G)"
          onFocus={() => {
            setNameBoxText(formatRangeA1(selection));
            setNameBoxFocused(true);
          }}
          onBlur={() => setNameBoxFocused(false)}
          onChange={(e) => setNameBoxText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              const target = a1ToCoord(nameBoxText);
              if (target) {
                setActiveCell(target);
                setSelection({ r1: target.row, c1: target.col, r2: target.row, c2: target.col });
                if (target.row >= currentSheet.rowCount || target.col >= currentSheet.colCount) {
                  commitSheetsMutation((draft) => {
                    draft[activeSheetIdx].rowCount = Math.max(draft[activeSheetIdx].rowCount, target.row + 10);
                    draft[activeSheetIdx].colCount = Math.max(draft[activeSheetIdx].colCount, target.col + 6);
                    return draft;
                  });
                }
              }
              setNameBoxFocused(false);
              nameBoxInputRef.current?.blur();
              containerRef.current?.focus({ preventScroll: true });
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setNameBoxFocused(false);
              nameBoxInputRef.current?.blur();
              containerRef.current?.focus({ preventScroll: true });
            }
          }}
        />

        <div className="pl-popover-anchor" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className={`pl-sheet-fx-btn ${openPicker === 'fx' ? 'is-active' : ''}`}
            onClick={() => {
              setFxQuery('');
              setOpenPicker((p) => (p === 'fx' ? 'none' : 'fx'));
            }}
            title="插入函数 (支持 45+ 常用 Excel/WPS 函数)"
          >
            <FunctionSquare size={14} />
            <span>fx</span>
          </button>
          {openPicker === 'fx' && (
            <div className="pl-popover pl-sheet-fx-popover">
              <input
                className="pl-dialog-input"
                style={{ height: 28, fontSize: 12, marginBottom: 6 }}
                placeholder="搜索函数名或用途（如 SUM、IF、VLOOKUP）…"
                value={fxQuery}
                autoFocus
                onChange={(e) => setFxQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setOpenPicker('none');
                    containerRef.current?.focus({ preventScroll: true });
                  }
                }}
              />
              <div className="pl-sheet-fx-list">
                {filteredFunctions.map((fn) => (
                  <button
                    key={fn.name}
                    type="button"
                    className="pl-sheet-fx-item"
                    onClick={() => {
                      setOpenPicker('none');
                      startEditing(activeCell, `=${fn.name}(`);
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <strong>{fn.name}</strong>
                      <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{fn.category}</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{fn.desc}</div>
                    <code style={{ fontSize: 10.5, color: 'var(--accent)' }}>{fn.syntax}</code>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <input
          ref={formulaInputRef}
          className="pl-sheet-formula-input"
          placeholder="输入数值、文本或以 = 开头的公式（如 =SUM(B2:B10)、=IF(C2>100,&quot;高&quot;,&quot;低&quot;)）"
          value={formulaBarValue}
          onFocus={() => {
            if (!editingCell) {
              setEditingCell(activeCell);
              setDraftValue(activeCellData?.raw ?? '');
            }
          }}
          onChange={(e) => {
            if (!editingCell) setEditingCell(activeCell);
            setDraftValue(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitEdit(activeCell, draftValue);
              formulaInputRef.current?.blur();
              moveSelectionBy(1, 0, false, false);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setEditingCell(null);
              formulaInputRef.current?.blur();
            } else if (e.key === 'F4' && draftValue.startsWith('=') && formulaInputRef.current) {
              e.preventDefault();
              const pos = formulaInputRef.current.selectionStart ?? draftValue.length;
              const res = toggleReferenceLockAtCursor(draftValue, pos);
              if (res) {
                setDraftValue(res.nextFormula);
                requestAnimationFrame(() =>
                  formulaInputRef.current?.setSelectionRange(res.nextCursor, res.nextCursor)
                );
              }
            }
          }}
        />
      </div>

      {/* Optional Find & Replace Bar (Ctrl+F / Ctrl+H) */}
      {findOpen && (
        <div className="pl-sheet-findbar">
          <Search size={13} style={{ color: 'var(--text-muted)' }} />
          <input
            ref={findInputRef}
            className="pl-search-input"
            placeholder="查找内容或公式…"
            value={findQuery}
            onChange={(e) => setFindQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') jumpNextMatch();
              if (e.key === 'Escape') setFindOpen(false);
            }}
          />
          <button type="button" className="pl-pill-btn" onClick={jumpNextMatch} disabled={findMatches.length === 0}>
            下一个 ({findMatches.length})
          </button>

          {findReplaceOpen ? (
            <>
              <input
                className="pl-search-input"
                placeholder="替换为…"
                value={replaceText}
                onChange={(e) => setReplaceText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleReplaceAll();
                  if (e.key === 'Escape') setFindOpen(false);
                }}
              />
              <button
                type="button"
                className="pl-pill-btn is-primary"
                onClick={handleReplaceAll}
                disabled={!findQuery}
              >
                全部替换
              </button>
            </>
          ) : (
            <button type="button" className="pl-pill-btn" onClick={() => setFindReplaceOpen(true)}>
              展开替换 (Ctrl+H)
            </button>
          )}

          <button
            type="button"
            className="pl-icon-btn"
            style={{ marginLeft: 'auto' }}
            onClick={() => setFindOpen(false)}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Main Editable Spreadsheet Grid */}
      <div className="pl-sheet-scroll">
        <table className="pl-sheet-grid">
          <colgroup>
            <col style={{ width: 46 }} />
            {Array.from({ length: currentSheet.colCount }, (_, c) => (
              <col key={c} style={{ width: currentSheet.colWidths[c] || DEFAULT_COL_WIDTH }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th
                className="pl-sheet-corner"
                title="点击全选工作表 (Ctrl+A)"
                onClick={() =>
                  setSelection({
                    r1: 0,
                    c1: 0,
                    r2: currentSheet.rowCount - 1,
                    c2: currentSheet.colCount - 1,
                  })
                }
              />
              {Array.from({ length: currentSheet.colCount }, (_, c) => {
                const isColSelected = c >= normSel.c1 && c <= normSel.c2;
                return (
                  <th
                    key={c}
                    className={`pl-sheet-col-header ${isColSelected ? 'is-selected' : ''}`}
                    onClick={(e) => {
                      if (e.shiftKey) {
                        setSelection({ r1: 0, c1: activeCell.col, r2: currentSheet.rowCount - 1, c2: c });
                      } else {
                        setActiveCell({ row: 0, col: c });
                        setSelection({ r1: 0, c1: c, r2: currentSheet.rowCount - 1, c2: c });
                      }
                    }}
                    onContextMenu={(e) => openCellContextMenu(e, 0, c)}
                  >
                    <span>{colIndexToLetter(c)}</span>
                    <div
                      className="pl-sheet-col-resizer"
                      onMouseDown={(e) => startColResize(e, c)}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        autoFitColWidth(c);
                      }}
                      title="拖拽调整列宽，双击自动适配"
                    />
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {Array.from({ length: currentSheet.rowCount }, (_, r) => {
              const rowH = currentSheet.rowHeights[r] || DEFAULT_ROW_HEIGHT;
              const isRowSelected = r >= normSel.r1 && r <= normSel.r2;
              const isFrozen = r < currentSheet.frozenRows;
              return (
                <tr
                  key={r}
                  style={{ height: rowH }}
                  className={isFrozen ? 'pl-sheet-frozen-row' : undefined}
                >
                  <td
                    className={`pl-sheet-row-header ${isRowSelected ? 'is-selected' : ''}`}
                    onClick={(e) => {
                      if (e.shiftKey) {
                        setSelection({ r1: activeCell.row, c1: 0, r2: r, c2: currentSheet.colCount - 1 });
                      } else {
                        setActiveCell({ row: r, col: 0 });
                        setSelection({ r1: r, c1: 0, r2: r, c2: currentSheet.colCount - 1 });
                      }
                    }}
                    onContextMenu={(e) => openCellContextMenu(e, r, 0)}
                  >
                    <span>{r + 1}</span>
                    <div
                      className="pl-sheet-row-resizer"
                      onMouseDown={(e) => startRowResize(e, r)}
                      title="拖拽调整行高"
                    />
                  </td>

                  {Array.from({ length: currentSheet.colCount }, (_, c) => {
                    const key = cellKey(r, c);
                    if (mergeLookup.coveredSet.has(key)) return null;

                    const mergeInfo = mergeLookup.anchorMap.get(key);
                    const cell = currentSheet.cells[key];
                    const fmt = cell?.format;
                    const isEditing = editingCell?.row === r && editingCell?.col === c;
                    const isActive = activeCell.row === r && activeCell.col === c;
                    const inSel = isCellInRange(r, c, normSel);
                    const inFillPreview = Boolean(
                      fillTargetRange &&
                        isCellInRange(r, c, fillTargetRange) &&
                        !isCellInRange(r, c, normSel)
                    );
                    const inMovePreview = Boolean(
                      movePreviewRange && isCellInRange(r, c, movePreviewRange)
                    );
                    const inClipboard = Boolean(
                      clipboard &&
                        clipboard.sheetIndex === activeSheetIdx &&
                        isCellInRange(r, c, clipboard.range)
                    );
                    const isFindMatch = findMatchSet.has(key);

                    const isSelTop = inSel && r === normSel.r1;
                    const isSelBottom = inSel && (r + (mergeInfo ? mergeInfo.rowSpan - 1 : 0)) === normSel.r2;
                    const isSelLeft = inSel && c === normSel.c1;
                    const isSelRight = inSel && (c + (mergeInfo ? mergeInfo.colSpan - 1 : 0)) === normSel.c2;
                    const isFillHandleHost = isSelBottom && isSelRight && !isEditing;

                    const rawVal = cell?.raw ?? '';
                    const evalVal = cell ? evaluator.getValue(activeSheetIdx, r, c) : null;
                    const displayText = cell ? evaluator.getDisplayText(activeSheetIdx, r, c) : '';
                    const isErrorVal =
                      typeof evalVal === 'string' && /^#[A-Z0-9/]+[!?]$/.test(evalVal);

                    const computedAlign =
                      fmt?.align ||
                      (typeof evalVal === 'number' && !isErrorVal ? 'right' : 'left');

                    const tdStyle: React.CSSProperties = {
                      fontWeight: fmt?.bold ? 700 : undefined,
                      fontStyle: fmt?.italic ? 'italic' : undefined,
                      textDecoration:
                        [fmt?.underline ? 'underline' : '', fmt?.strikethrough ? 'line-through' : '']
                          .filter(Boolean)
                          .join(' ') || undefined,
                      fontSize: fmt?.fontSize ? `${fmt.fontSize}px` : undefined,
                      color: isErrorVal ? 'var(--status-danger)' : cellInk(fmt),
                      backgroundColor: fmt?.bgColor || undefined,
                      textAlign: computedAlign,
                      verticalAlign: fmt?.valign || 'middle',
                      whiteSpace: fmt?.wrapText ? 'pre-wrap' : 'nowrap',
                      borderTop: fmt?.borders?.top ? `1px solid ${fmt.borders.color || 'var(--text-secondary)'}` : undefined,
                      borderRight: fmt?.borders?.right ? `1px solid ${fmt.borders.color || 'var(--text-secondary)'}` : undefined,
                      borderBottom: fmt?.borders?.bottom ? `1px solid ${fmt.borders.color || 'var(--text-secondary)'}` : undefined,
                      borderLeft: fmt?.borders?.left ? `1px solid ${fmt.borders.color || 'var(--text-secondary)'}` : undefined,
                    };

                    const classNames = [
                      'pl-sheet-cell',
                      inSel ? 'is-in-selection' : '',
                      isActive ? 'is-active-cell' : '',
                      isSelTop ? 'is-sel-top' : '',
                      isSelBottom ? 'is-sel-bottom' : '',
                      isSelLeft ? 'is-sel-left' : '',
                      isSelRight ? 'is-sel-right' : '',
                      inFillPreview ? 'is-fill-preview' : '',
                      inMovePreview ? 'is-move-preview' : '',
                      inClipboard ? 'is-copied' : '',
                      isFindMatch ? 'is-find-match' : '',
                    ]
                      .filter(Boolean)
                      .join(' ');

                    return (
                      <td
                        key={c}
                        rowSpan={mergeInfo?.rowSpan}
                        colSpan={mergeInfo?.colSpan}
                        className={classNames}
                        style={tdStyle}
                        onMouseDown={(e) => handleCellMouseDown(e, r, c)}
                        onMouseEnter={() => handleCellMouseEnter(r, c)}
                        onDoubleClick={() => startEditing({ row: r, col: c })}
                        onContextMenu={(e) => openCellContextMenu(e, r, c)}
                        title={rawVal.startsWith('=') ? `公式: ${rawVal}` : undefined}
                      >
                        {isEditing ? (
                          <textarea
                            ref={cellInputRef}
                            className="pl-sheet-inline-editor"
                            value={draftValue}
                            rows={1}
                            onChange={(e) => setDraftValue(e.target.value)}
                            onBlur={() => {
                              // Delay blur slightly so clicking another cell during formula editing works
                              if (!draftValue.startsWith('=')) commitEdit();
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && e.altKey) {
                                // WPS Alt+Enter: newline inside cell
                                e.preventDefault();
                                const el = e.currentTarget;
                                const pos = el.selectionStart ?? draftValue.length;
                                const next = draftValue.slice(0, pos) + '\n' + draftValue.slice(pos);
                                setDraftValue(next);
                                requestAnimationFrame(() => el.setSelectionRange(pos + 1, pos + 1));
                                return;
                              }
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitEdit({ row: r, col: c }, draftValue);
                                moveSelectionBy(e.shiftKey ? -1 : 1, 0, false, false);
                              } else if (e.key === 'Tab') {
                                e.preventDefault();
                                commitEdit({ row: r, col: c }, draftValue);
                                moveSelectionBy(0, e.shiftKey ? -1 : 1, false, false);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditingCell(null);
                              }
                            }}
                          />
                        ) : (
                          <div className="pl-sheet-cell-text">{displayText}</div>
                        )}

                        {/* Drag-Move Edge Grab Strip on Top of Selection */}
                        {isSelTop && !isEditing && (
                          <div
                            className="pl-sheet-move-edge"
                            onMouseDown={(e) => startMoveSelectionDrag(e, r, c)}
                            title="按住拖拽可移动选中单元格区域"
                          />
                        )}

                        {/* Bottom-Right Fill Handle (WPS/Excel Auto-Fill Drag!) */}
                        {isFillHandleHost && (
                          <div
                            className="pl-sheet-fill-handle"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setDragMode('fill');
                              setFillTargetRange(normSel);
                            }}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              handleFillHandleDoubleClick();
                            }}
                            title="拖拽填充公式、数字序列或格式（双击自动向下填充）"
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Bottom Sheet Tabs + WPS Selection Stats Bar */}
      <div className="pl-sheet-footer">
        <div className="pl-sheet-tabs">
          <button
            type="button"
            className="pl-sheet-add-btn"
            onClick={addNewSheet}
            title="新建工作表"
          >
            <Plus size={13} />
          </button>

          {sheets.map((s, idx) => (
            <div key={s.id} className="pl-sheet-tab-wrap">
              {renamingSheetIdx === idx ? (
                <input
                  className="pl-sheet-rename-input"
                  autoFocus
                  value={renameSheetDraft}
                  onChange={(e) => setRenameSheetDraft(e.target.value)}
                  onBlur={() => commitSheetRename(idx, renameSheetDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitSheetRename(idx, renameSheetDraft);
                    if (e.key === 'Escape') setRenamingSheetIdx(null);
                  }}
                />
              ) : (
                <button
                  type="button"
                  className={`pl-sheet-tab ${idx === activeSheetIdx ? 'is-active' : ''}`}
                  onClick={() => {
                    if (editingCell) commitEdit();
                    setActiveSheetIdx(idx);
                    setActiveCell({ row: 0, col: 0 });
                    setSelection({ r1: 0, c1: 0, r2: 0, c2: 0 });
                  }}
                  onDoubleClick={() => {
                    setRenamingSheetIdx(idx);
                    setRenameSheetDraft(s.name);
                  }}
                  onContextMenu={(e) => openSheetTabContextMenu(e, idx)}
                  title="双击重命名，右键可复制或删除工作表"
                >
                  {s.name}
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="pl-sheet-live-stats">
          {selectionStats ? (
            <>
              <span>计数: <strong>{selectionStats.count}</strong></span>
              {selectionStats.numCount > 0 && (
                <>
                  <span>求和: <strong>{Number(selectionStats.sum.toPrecision(10)).toLocaleString('zh-CN')}</strong></span>
                  <span>平均: <strong>{Number(selectionStats.avg.toPrecision(8)).toLocaleString('zh-CN')}</strong></span>
                  <span>最小: <strong>{Number(selectionStats.min.toPrecision(8)).toLocaleString('zh-CN')}</strong></span>
                  <span>最大: <strong>{Number(selectionStats.max.toPrecision(8)).toLocaleString('zh-CN')}</strong></span>
                </>
              )}
            </>
          ) : (
            <span>支持拖拽选区 · 右下角填充柄拖拽 · 顶部边线拖拽移动 · 公式与 WPS 快捷键</span>
          )}
        </div>
      </div>

      {/* Right-click Context Menu */}
      <ContextMenu
        open={contextMenu.open}
        x={contextMenu.x}
        y={contextMenu.y}
        items={contextMenu.items}
        onClose={() => setContextMenu((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
