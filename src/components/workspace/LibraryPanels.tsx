import { useEffect, useRef, useState } from 'react';
import { BookMarked, ChevronDown, CornerDownLeft, Highlighter, MessageSquarePlus, Pin, PinOff, RotateCcw, Search, Trash2, X } from 'lucide-react';
import type { PaperlightDocument as Doc } from '../../types/document';
import { sourceKey, sourceOf, type useLibrary } from './library';
import { noteLabel, type Annotation } from './annotations';
import { searchDocuments, type SearchResult } from './searchDocuments';

export function RecentFiles({ library }: { library: ReturnType<typeof useLibrary> }) {
  const { recent, visit, hasClosed, reopen, update } = library;
  const [expanded, setExpanded] = useState(false);
  if (!recent.length && !hasClosed) return null;
  return <section className="pl-library">
    <div className="pl-sidebar-section-header">
      <button className="pl-sidebar-section-toggle" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        <ChevronDown size={13} style={{ transform: expanded ? '' : 'rotate(-90deg)' }} />最近文件 ({recent.length})
      </button>
      <button className="pl-sidebar-section-action" title="重新打开已关闭的标签 (Ctrl+Shift+T)" disabled={!hasClosed}
        onClick={reopen}><RotateCcw size={13} /></button>
    </div>
    {recent.filter((item) => expanded || item.pinned).map((item) =>
      <div className="pl-recent-row" key={sourceKey(item)}>
        <button className="pl-recent-file" title={item.path ?? item.name} onClick={() => visit(item)}>{item.name}</button>
        {item.path && <button className="pl-icon-btn" onClick={() => update(recent.map((entry) =>
          entry === item ? { ...entry, pinned: !item.pinned } : entry))} title={item.pinned ? '取消固定' : '固定文件'}>
          {item.pinned ? <PinOff size={13} /> : <Pin size={13} />}</button>}
        <button className="pl-icon-btn" title="从最近文件移除" onClick={() => update(recent.filter((entry) => entry !== item))}><X size={13} /></button>
      </div>)}
    {expanded && recent.some((d) => !d.pinned) && <button className="pl-sidebar-section-action"
      onClick={() => update(recent.filter((item) => item.pinned))}>清除未固定记录</button>}
  </section>;
}

export function WorkspaceSearch({ docs, folder, jump, nonce }: {
  docs: Doc[]; folder: string | null; jump: (item: SearchResult) => void; nonce: number;
}) {
  const [query, setQuery] = useState('');
  const [includeFolder, setIncludeFolder] = useState(!!folder);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [summary, setSummary] = useState('');
  const [run, setRun] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, [nonce]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(async () => {
      setResults([]);
      if (!query.trim()) { setSummary(''); return; }
      setSummary('正在搜索…');
      try {
        const { scanned, skipped } = await searchDocuments(docs, includeFolder ? folder : null, query.trim(), signal,
          (entry) => setResults((prev) => [...prev, entry]));
        if (!signal.aborted) setSummary('已检索 ' + scanned + ' 份文档' + (skipped ? ' · 跳过 ' + skipped + ' 个不可读或超大文件' : ''));
      } catch { if (!signal.aborted) setSummary('未能读取目录，请检查文件权限'); }
    }, 260);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [docs, query, folder, includeFolder, run]);
  return <div className="pl-library-panel">
    <form onSubmit={(e) => { e.preventDefault(); if (results[0] && query.trim() === results[0].query) jump(results[0]); else setRun(run + 1); }}>
      <input className="pl-search-input" value={query} ref={input} placeholder="跨文档搜索" aria-label="跨文档搜索"
        onChange={(e) => setQuery(e.target.value)} />
      <button className="pl-icon-btn" type="button" title="重新检索" onClick={() => setRun(run + 1)}><Search size={15}/></button>
    </form>
    {folder && <label title={folder}><input type="checkbox" checked={includeFolder}
      onChange={(e) => setIncludeFolder(e.target.checked)} /> 包含当前文件夹及子目录</label>}
    <div className="pl-library-hint">{summary ? summary + ' · ' + results.length + ' 份匹配' : '搜索已打开文档的名称和正文，支持未保存的编辑。'}</div>
    {results.map((item) => <button key={sourceKey(item.source)} className="pl-search-hit" title={item.source.path}
      onClick={() => jump(item)}>
      <b>{item.source.name}</b>
      <small>{item.nameOnly ? '文件名匹配' : item.count + ' 处匹配'}</small>
      {item.preview && <span>{item.preview}</span>}
    </button>)}
  </div>;
}

export type NoteAction = Annotation['kind'] | 'excerpt';
export function NotePanel({ active, notes, create, jump, save, remove, excerpt }: {
  active: Doc | null; notes: Annotation[]; create: (kind: NoteAction) => void;
  jump: (note: Annotation) => void; save: (note: Annotation) => void;
  remove: (id: string) => void; excerpt: (note: Annotation) => void;
}) {
  const [all, setAll] = useState(false);
  const filtered = notes.filter((note) => all || (active && sourceKey(sourceOf(active)) === sourceKey(note.source)));
  return <div className="pl-library-panel">
    <div className="pl-note-actions" onMouseDown={(e) => e.preventDefault()}>
      <button className="pl-pill-btn" onClick={() => create('highlight')}><Highlighter size={13}/>划线</button>
      <button className="pl-pill-btn" onClick={() => create('note')}><MessageSquarePlus size={13}/>批注</button>
      <button className="pl-pill-btn" onClick={() => create('bookmark')}><BookMarked size={13}/>书签</button>
      <button className="pl-pill-btn" onClick={() => create('excerpt')}>摘录到 Markdown</button>
    </div>
    <label><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> 显示全部文档</label>
    {!filtered.length && <div className="pl-library-hint">选中正文后添加划线或摘录，点击来源可以回到原文。批注和书签保存在本机。</div>}
    {filtered.map((note) => <section key={note.id} className="pl-note-card">
      <button className="pl-note-jump" title="回到原文" onClick={() => jump(note)}>
        <CornerDownLeft size={13}/> {noteLabel(note)}
      </button>
      {note.quote && <blockquote>{note.quote}</blockquote>}
      <textarea placeholder="添加批注…" aria-label="批注内容" rows={2} defaultValue={note.body}
        onBlur={(e) => { if (note.body !== e.target.value) save({ ...note, body: e.target.value }); }}/>
      <div className="pl-recent-row">
        <button className="pl-sidebar-section-action" onClick={() => excerpt(note)}>摘录到 Markdown</button>
        <button className="pl-icon-btn" title="删除批注或书签" onClick={() => remove(note.id)}><Trash2 size={13}/></button>
      </div>
    </section>)}
  </div>;
}
