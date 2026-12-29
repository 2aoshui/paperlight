import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { DEFAULT_COL_WIDTH, type CellCoord, type SheetModel } from './types';
import { getRowOffsets, getRowWindow, visibleMerges } from './rowWindow';

const HEADER_HEIGHT = 26;
const HEADER_WIDTH = 46;
const EMPTY = new Map<number, number>();

interface Measurements {
  id: string;
  heights: SheetModel['rowHeights'];
  widths: SheetModel['colWidths'];
  values: Map<number, number>;
}

export function useSheetViewport(sheet: SheetModel | null, editingRow?: number, hidden?: Uint8Array) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 640 });
  const [printing, setPrinting] = useState(false);
  const scrollTarget = useRef<CellCoord | null>(null);
  const reveal = useCallback((target: CellCoord) => { scrollTarget.current = target; }, []);
  const refresh = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const { scrollTop: top, clientHeight: height } = el;
    setViewport((old) => old.top === top && old.height === height ? old : { top, height });
  }, []);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = 0;
    el.scrollLeft = 0;
    refresh();
    const observer = new ResizeObserver(refresh);
    observer.observe(el);
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      observer.disconnect();
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, [refresh, sheet?.id]);

  // Wrapping and large fonts can make a physical row taller than its configured
  // minimum. Cache only those differences and invalidate when dimensions change.
  const [cache, setCache] = useState<Measurements>();
  const measured = cache && cache.id === sheet?.id &&
    cache.heights === sheet.rowHeights && cache.widths === sheet.colWidths ? cache.values : EMPTY;
  const offsets = useMemo(() => getRowOffsets(sheet?.rowCount ?? 0, sheet?.rowHeights ?? {}, measured, hidden),
    [sheet?.rowCount, sheet?.rowHeights, measured, hidden]);
  const rows = useMemo(() => getRowWindow(offsets, printing ? 0 : viewport.top,
    printing ? Infinity : viewport.height, sheet?.frozenRows ?? 0, editingRow),
    [offsets, viewport, printing, sheet?.frozenRows, editingRow]);
  const merges = useMemo(() => visibleMerges(rows, sheet?.merges ?? [], sheet?.colCount ?? 0),
    [rows, sheet?.merges, sheet?.colCount]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!sheet || !el || printing) return;
    const observer = new ResizeObserver((entries) => {
      let next: Map<number, number> | undefined;
      for (const entry of entries) {
        const row = Number((entry.target as HTMLTableRowElement).dataset.row);
        const height = entry.borderBoxSize[0]?.blockSize || entry.contentRect.height;
        if (height && Math.abs(height - (offsets[row + 1] - offsets[row])) > 0.5) {
          next ??= new Map(measured);
          next.set(row, height);
        }
      }
      if (next) setCache({
        id: sheet.id, heights: sheet.rowHeights, widths: sheet.colWidths, values: next,
      });
    });
    el.querySelectorAll('tr[data-row]').forEach((row) => observer.observe(row));
    return () => observer.disconnect();
  }, [rows, offsets, sheet, measured, printing]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const target = scrollTarget.current;
    if (!sheet || !el || !target) return;
    scrollTarget.current = null;
    const { row, col } = target;
    if (row >= sheet.frozenRows) {
      const above = offsets[row] - offsets[sheet.frozenRows];
      const below = offsets[row + 1] + HEADER_HEIGHT - el.clientHeight;
      if (above < el.scrollTop) el.scrollTop = above;
      else if (below > el.scrollTop) el.scrollTop = below;
    }
    let left = 0;
    for (let c = 0; c < col; c++) left += sheet.colWidths[c] || DEFAULT_COL_WIDTH;
    const right = HEADER_WIDTH + left + (sheet.colWidths[col] || DEFAULT_COL_WIDTH);
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth;
    if (el.scrollTop !== viewport.top) refresh();
  });

  return { scrollRef, refresh, rows, merges, offsets, reveal, printing };
}
