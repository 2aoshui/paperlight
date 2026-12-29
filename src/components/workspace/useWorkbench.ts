import { useCallback, useEffect, useRef, useState } from 'react';
import type { PaperlightDocument as Doc } from '../../types/document';
import { canSplit, sourceKey, sourceOf, useLibrary, type FindRequest, type Panel } from './library';
import { captureNote, markdownExcerpt, useAnnotations, type Annotation } from './annotations';
import type { SearchResult } from './searchDocuments';
import type { NoteAction } from './LibraryPanels';
import { withEdit } from '../../services/documentSave';

interface Options {
  active: Doc | null;
  docs: Doc[];
  setDocs: (fn: (prev: Doc[]) => Doc[]) => void;
  activate: (id: string) => void;
  open: (docs: Doc[]) => void;
  showSidebar: (open: boolean) => void;
  setPanel: (panel: Panel) => void;
  navigation: (target: { docId: string; nonce: number; index?: number } | null) => void;
  sample: (id: string) => Doc | undefined;
  notify: (message: string) => void;
}
interface DropRequest { docId: string; nonce: number; paths?: string[]; files?: File[] }

export function useWorkbench({ active, docs, setDocs, activate, open, showSidebar, setPanel,
  navigation, sample, notify }: Options) {
  const library = useLibrary(docs, active, open, sample, notify);
  const annotations = useAnnotations(active, docs, notify);
  const [rightId, setRightId] = useState<string | null>(null);
  const [request, setRequest] = useState<(FindRequest & { docId: string }) | null>(null);
  const [drop, setDrop] = useState<DropRequest | null>(null);
  const [searchNonce, setSearchNonce] = useState(0);
  const [quick, setQuick] = useState<{ x: number; y: number } | null>(null);
  const nonce = useRef(0);
  const right = docs.find((d) => d.id === rightId && d.id !== active?.id && canSplit(d));
  const activeId = active?.id;
  const matches = request && request.docId === activeId ? request : null;
  if (request && !matches && request.docId !== right?.id) setRequest(null);
  if (drop && drop.docId !== activeId) setDrop(null);
  if (rightId && !right) setRightId(null);

  useEffect(() => {
    const selected = () => {
      const sel = window.getSelection();
      const root = document.querySelector('main.pl-stage');
      if (!sel || sel.isCollapsed || !sel.rangeCount || !root?.contains(sel.anchorNode) || !sel.toString().trim()) {
        setQuick(null);
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      setQuick({ x: Math.max(8, Math.min(window.innerWidth - 218, rect.left)), y: Math.max(10, rect.top - 43) });
    };
    const clear = () => setQuick(null);
    document.addEventListener('mouseup', selected);
    document.addEventListener('scroll', clear, true);
    document.addEventListener('keydown', clear);
    return () => {
      document.removeEventListener('mouseup', selected);
      document.removeEventListener('scroll', clear, true);
      document.removeEventListener('keydown', clear);
    };
  }, [activeId]);

  const find = useCallback((docId: string, query?: string, replace?: boolean) => {
    setRequest({ docId, query, replace, nonce: ++nonce.current });
  }, []);
  const show = useCallback((panel: Panel) => {
    showSidebar(true);
    setPanel(panel);
    if (panel === 'search') setSearchNonce((n) => n + 1);
  }, [setPanel, showSidebar]);
  const create = (text = '') => {
    const used = new Set(docs.map((d) => d.name));
    let i = 1;
    while (used.has('摘录笔记 ' + i + '.md')) i++;
    const doc: Doc = {
      id: 'new:' + crypto.randomUUID(), name: '摘录笔记 ' + i + '.md', extension: 'md', format: 'markdown',
      isDirty: !!text, textContent: text, lastModified: Date.now(),
    };
    setDocs((prev) => [...prev, doc]);
    setRightId(doc.id);
  };
  const toggleSplit = () => {
    if (right) { setRightId(null); return; }
    const choices = docs.filter((doc) => doc !== active && !doc.isSample && canSplit(doc));
    const existing = choices.find((d) => d.format === 'markdown') ?? choices[0];
    if (existing) setRightId(existing.id);
    else create();
  };
  const excerpt = (note: Annotation) => {
    const text = markdownExcerpt(note);
    if (right?.format === 'markdown' && !right.isSample) {
      setDocs((prev) => prev.map((doc) => doc.id === right.id ? withEdit(doc, {
        textContent: (doc.textContent ? doc.textContent.trimEnd() + '\n\n' : '') + text,
      }) : doc));
    } else create(text);
    notify('已摘录到右侧笔记，点击来源可返回原文');
  };
  const makeNote = (action: NoteAction) => {
    if (!active || active.pendingRead) return;
    const note = captureNote(active, action === 'excerpt' ? 'highlight' : action);
    setQuick(null);
    if (!note) return notify('请先选中同一页内的正文');
    if (!annotations.put(note)) return;
    document.getSelection()?.removeAllRanges();
    if (action === 'excerpt') excerpt(note);
    else {
      show('notes');
      if (action === 'note') requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.pl-note-card textarea')?.focus());
    }
  };
  const jumpNote = async (note: Annotation) => {
    const doc = await library.visit(note.source);
    if (!doc) return;
    if (active?.id !== doc.id && active?.format === 'markdown') setRightId(active.id);
    setRequest(null);
    navigation({ docId: doc.id, nonce: Date.now(), index: doc.format === 'epub' ? note.page - 1 : note.page });
    annotations.focusNote(note);
  };
  const citation = (id: string) => {
    const note = annotations.notes.find((n) => n.id === id);
    if (note) void jumpNote(note);
    else notify('本机没有这条摘录的来源记录');
  };
  const jumpSearch = async (hit: SearchResult) => {
    const doc = await library.visit(hit.source);
    if (!doc) return;
    const index = hit.page && doc.format === 'spreadsheet' ? hit.page - 1 : doc.format === 'presentation' ? hit.page : undefined;
    navigation(index === undefined ? null : { docId: doc.id, nonce: Date.now(), index });
    if (!hit.nameOnly) find(doc.id, hit.query);
  };
  const imageDrop = useCallback((doc: Doc | undefined, paths?: string[], files?: File[]) => {
    const names = paths ?? files?.map((f) => f.name);
    if (!doc || doc.format !== 'markdown' || !names?.length ||
        !names.every((n) => /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(n))) return false;
    setDrop({ docId: doc.id, nonce: ++nonce.current, paths, files });
    return true;
  }, []);

  return {
    library, annotations, find, show, request: matches, searchNonce, jumpSearch, jumpNote, citation,
    makeNote, quick, excerpt, imageDrop, drop: drop?.docId === activeId ? drop : null,
    readingKey: active ? sourceKey(sourceOf(active)) : undefined,
    right, setRightId, toggleSplit, create, sideRequest: request?.docId === right?.id ? request : null,
    swap: () => { if (active && right) { activate(right.id); setRightId(active.id); } },
  };
}
