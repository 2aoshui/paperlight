import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { parseDelimited } from './delimited';
import { columnChoices, parseSortRange, setColumnFilter, type DisplayValue, type ReportView } from './report';
import { cellKey, colIndexToLetter, formatRangeA1, type CellRange, type SheetModel } from './types';

export type ReportAction = { mode: 'filter'; col: number } | { mode: 'sort' } | { mode: 'import' };

interface Props {
  action: ReportAction;
  sheet: SheetModel;
  view: ReportView;
  size: { rows: number; cols: number };
  display: DisplayValue;
  selected: CellRange;
  activeCol: number;
  encoding: string;
  onView: (view: ReportView) => void;
  onClose: () => void;
  onSort: (col: number, ascending: boolean, range: CellRange, header: boolean) => void;
  source: () => string;
  onImport: (sheet: SheetModel | undefined, header: boolean) => void;
}

const titles = { filter: '列筛选', sort: '范围排序', import: '导入预览' };
export function ReportDialog(props: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const { action, onClose } = props;
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-initial]')?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog className={'pl-report-dialog is-' + action.mode} aria-label={titles[action.mode]} ref={ref}
      onCancel={(e) => { e.preventDefault(); onClose(); }} onKeyDown={(e) => e.stopPropagation()}>
      <header>
        <h2>{titles[action.mode]}</h2>
        <button className="pl-md-btn" aria-label="关闭" onClick={onClose}><X size={16} /></button>
      </header>
      {action.mode === 'filter' ? <Filter {...props} initialCol={action.col} />
        : action.mode === 'sort' ? <Sort {...props} /> : <Import {...props} />}
    </dialog>
  );
}

function columnTitle(col: number, title: string) {
  return colIndexToLetter(col) + ' 列' + (title ? ' · ' + title.slice(0, 40) : '');
}

function Filter(props: Props & { initialCol: number }) {
  const { initialCol, size, view, display } = props;
  const [column, setColumn] = useState(initialCol);
  const [header, setHeader] = useState(view.header);
  return <>
    <div className="pl-report-row">
      <select aria-label="筛选列" value={column} onChange={(e) => setColumn(Number(e.target.value))}>
        {Array.from({ length: Math.max(initialCol + 1, size.cols) }, (_, i) =>
          <option key={i} value={i}>{columnTitle(i, header ? display(0, i) : '')}</option>)}
      </select>
      <label><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />首行是表头</label>
    </div>
    <ValueList key={column} {...props} column={column} header={header} />
  </>;
}

function ValueList({ column, header, size, view, display, onView, onClose }: Props & { column: number; header: boolean }) {
  const [selected, setSelected] = useState(() => new Set(view.filters[column]));
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(80);
  const choices = useMemo(() => columnChoices({ ...view, header }, column, size.rows, display),
    [view, header, column, size.rows, display]);
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    return Array.from(choices.keys()).filter((value) => (value || '空白').toLowerCase().includes(term));
  }, [choices, query]);
  const apply = (values?: Set<string>) => onView(setColumnFilter({ ...view, header }, column, values));
  return <>
    <label className="pl-report-search"><Search size={15} />
      <input type="search" data-initial placeholder="搜索列值" value={query} onChange={(e) => {
        setQuery(e.target.value);
        setLimit(80);
      }} />
    </label>
    <div className="pl-report-row pl-report-tools">
      <span>保留选中值 · 已选 {selected.size}</span>
      <button onClick={() => setSelected(new Set(matches))}>{query ? '仅选匹配项' : '全选'}</button>
      <button onClick={() => setSelected(new Set())}>清空选择</button>
    </div>
    <div className="pl-report-choices">
      {matches.slice(0, limit).map((value) => (
        <label key={value}>
          <input type="checkbox" checked={selected.has(value)} onChange={(e) => {
            const next = new Set(selected);
            if (e.target.checked) next.add(value);
            else next.delete(value);
            setSelected(next);
          }} />
          <span title={value}>{value || '（空白）'}</span><small>{choices.get(value)}</small>
        </label>
      ))}
      {!matches.length && <p>没有匹配值</p>}
      {matches.length > limit &&
        <button className="pl-pill-btn" onClick={() => setLimit(limit + 80)}>显示更多（共 {matches.length} 项）</button>}
    </div>
    <footer>
      <button className="pl-pill-btn" disabled={!view.filters[column]} onClick={() => apply()}>清除本列</button>
      <button className="pl-pill-btn" onClick={onClose}>取消</button>
      <button className="pl-pill-btn is-primary" disabled={!selected.size} onClick={() => apply(selected)}>应用筛选</button>
    </footer>
  </>;
}

function Sort({ sheet, view, activeCol, selected, size, display, onSort, onClose }: Props) {
  const all = { r1: 0, c1: 0, r2: Math.max(1, size.rows - 1), c2: Math.max(0, size.cols - 1) };
  const initial = selected.r1 !== selected.r2 ? selected : all;
  const [text, setText] = useState(() => formatRangeA1(initial));
  const [column, setColumn] = useState(activeCol);
  const [ascending, setAscending] = useState(true);
  const [header, setHeader] = useState(view.header && initial.r1 === 0);
  const range = parseSortRange(text, sheet);
  const key = range && column >= range.c1 && column <= range.c2 ? column : range?.c1 ?? 0;
  const valid = range && range.r2 - range.r1 >= (header ? 2 : 1);
  return <>
    <div className="pl-report-row">
      <label>排序区域<input data-initial value={text} onChange={(e) => setText(e.target.value)} /></label>
      <button className="pl-pill-btn" onClick={() => { setText(formatRangeA1(all)); setHeader(view.header); }}>全部数据</button>
    </div>
    <label><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />区域首行是表头</label>
    <div className="pl-report-row">
      <select aria-label="排序列" value={key} onChange={(e) => setColumn(Number(e.target.value))}>
        {range && Array.from({ length: range.c2 - range.c1 + 1 }, (_, i) => i + range.c1).map((col) =>
          <option key={col} value={col}>{columnTitle(col, header ? display(range.r1, col) : '')}</option>)}
      </select>
      <select aria-label="排序方向" value={ascending ? 'asc' : 'desc'} onChange={(e) => setAscending(e.target.value === 'asc')}>
        <option value="asc">升序</option><option value="desc">降序</option>
      </select>
    </div>
    <p>{valid ? '只移动区域内的可见数据，其他列和隐藏行保留原位。' : '请输入至少包含两行数据的区域，如 A1:D20。'}</p>
    <footer>
      <button className="pl-pill-btn" onClick={onClose}>取消</button>
      <button className="pl-pill-btn is-primary" disabled={!valid}
        onClick={() => range && onSort(key, ascending, range, header)}>应用排序</button>
    </footer>
  </>;
}

function Import({ view, source, sheet, onImport, onClose, encoding }: Props) {
  const [text] = useState(source);
  const layout = sheet.delimited!;
  const [delimiter, setDelimiter] = useState(layout.delimiter);
  const [header, setHeader] = useState(view.header);
  const separators = new Map([[',', '逗号（,）'], ['\t', '制表符（Tab）'], [';', '分号（;）'], ['|', '竖线（|）']]);
  if (!separators.has(layout.delimiter)) separators.set(layout.delimiter, layout.delimiter);
  const preview = useMemo(() => parseDelimited(text, layout.format, { separator: delimiter, limit: 12 }),
    [text, layout.format, delimiter]);
  const rows = preview.delimited!.rows;
  const width = Math.max(1, ...rows.map((row) => row.width));
  const changed = delimiter !== layout.delimiter;
  return <>
    <div className="pl-report-row">
      <label>分隔符<select data-initial value={delimiter} onChange={(e) => setDelimiter(e.target.value)}>
        {Array.from(separators, ([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select></label>
      <label><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />首行是表头</label>
    </div>
    <p>{encoding.toUpperCase()} · 预览前 {rows.length} 行 · {width} 列{width > 24 ? '（仅显示前 24 列）' : ''} · 保留编号前导零和长数字</p>
    <div className="pl-report-preview">
      <table><tbody>
        {rows.map((_, r) => {
          const Cell = header && !r ? 'th' : 'td';
          return <tr key={r}>{Array.from({ length: Math.min(width, 24) }, (_, c) =>
            <Cell key={c}>{preview.cells[cellKey(r, c)]?.raw}</Cell>)}</tr>;
        })}
      </tbody></table>
    </div>
    <p>{changed ? '按当前文本重新分列，公式转为结果，清除单元格格式和筛选。可撤销。' :
      '表头选项用于筛选与快速排序。分隔符未改变时会保留当前编辑。'}</p>
    <footer>
      <button className="pl-pill-btn" onClick={onClose}>取消</button>
      <button className="pl-pill-btn is-primary" onClick={() => onImport(
        changed ? parseDelimited(text, layout.format, { separator: delimiter }) : undefined, header
      )}>应用导入设置</button>
    </footer>
  </>;
}
