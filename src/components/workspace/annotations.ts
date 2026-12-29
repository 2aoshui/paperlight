import { useCallback, useEffect, useState } from 'react';
import type { PaperlightDocument as Doc } from '../../types/document';
import { rangesForOffsets } from '../viewers/readerSearch';
import { readList, sourceKey, sourceOf, type Source } from './library';

const storageKey = 'pl_annotations_v1';
export interface Annotation {
  id: string;
  source: Source;
  page: number;
  offset: number;
  top: number;
  quote: string;
  body: string;
  kind: 'bookmark' | 'highlight' | 'note';
}

function content(scope: HTMLElement, page: number) {
  const root = scope.querySelector<HTMLElement>('[data-page="' + page + '"] .textLayer');
  if (root) return root;
  if (scope.querySelector('.pl-epub-meta') &&
      Number(scope.querySelector<HTMLElement>('[data-reading-page]')?.dataset.readingPage) !== page) return;
  return scope.querySelector<HTMLElement>('.ProseMirror, article.pl-prose, .pl-ppt-stage-card, .cm-content');
}

export function captureNote(doc: Doc, kind: Annotation['kind']): Annotation | undefined {
  const scope = document.querySelector<HTMLElement>('main.pl-stage');
  if (!scope) return;
  const selection = window.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  const selected = kind !== 'bookmark' && range && !range.collapsed && scope.contains(range.commonAncestorContainer);
  const page = Number((selected ? range.startContainer.parentElement?.closest<HTMLElement>('[data-page]')?.dataset.page : 0)
    || scope.querySelector<HTMLElement>('[data-reading-page]')?.dataset.readingPage || 1);
  const root = content(scope, page);
  const scroll = scope.querySelector<HTMLElement>('.pl-scroll-canvas,.cm-scroller');
  let quote = '', offset = 0;
  if (selected && root?.contains(range.commonAncestorContainer)) {
    const before = range.cloneRange();
    before.selectNodeContents(root);
    before.setEnd(range.startContainer, range.startOffset);
    offset = before.toString().length;
    quote = range.toString().slice(0, 12000);
  }
  if (kind === 'highlight' && !quote.trim()) return;
  return {
    id: crypto.randomUUID(), source: sourceOf(doc), page, offset, top: scroll?.scrollTop ?? 0,
    quote, body: '', kind,
  };
}

export function noteLabel(note: Annotation) {
  const name = note.source.name;
  if (/\.epub$/i.test(name)) return name + ' · 第 ' + note.page + ' 章';
  if (/\.(pdf|pptx?|odp|ppsx)$/i.test(name)) return name + ' · 第 ' + note.page + ' 页';
  return name;
}

export function markdownExcerpt(note: Annotation) {
  const label = noteLabel(note).replaceAll('[', '［').replaceAll(']', '］');
  const quote = (note.quote.trim() || note.body.trim()).replace(/([\\`*_[\]<>$])/g, '\\$1');
  const cite = '[' + label + '](https://paperlight.local/note/' + note.id + ')';
  return (quote ? '> ' + quote.split(/\r?\n/).join('\n> ') + '\n\n' : '') + cite +
    (note.body && note.quote ? '\n\n' + note.body : '') + '\n';
}

function locate(root: HTMLElement, note: Annotation) {
  const text = root.textContent ?? '';
  if (!note.quote) return;
  const offset = text.startsWith(note.quote, note.offset) ? note.offset : text.indexOf(note.quote);
  if (offset >= 0) return rangesForOffsets(root, [{ start: offset, end: offset + note.quote.length }])[0];
}

export function useAnnotations(active: Doc | null, docs: Doc[], notify: (s: string) => void) {
  const [notes, setNotes] = useState(() => readList<Annotation>(storageKey));
  const [jump, setJump] = useState<Annotation | null>(null);
  const key = active && sourceKey(sourceOf(active));
  const write = useCallback((next: Annotation[]) => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setNotes(next);
      return true;
    } catch {
      notify('批注存储空间不足，请先将摘录保存到 Markdown');
      return false;
    }
  }, [notify]);
  // A note created before the first Save As needs the new disk path for
  // reopening its source after that tab or the application has been closed.
  useEffect(() => {
    const moved = new Map<string, Source>();
    for (const note of notes) {
      if (note.source.sampleId) continue;
      const doc = docs.find((d) => d.id === note.source.id);
      if (doc?.path && doc.path !== note.source.path) moved.set(doc.id, sourceOf(doc));
    }
    if (moved.size) write(readList<Annotation>(storageKey).map((note) => {
      const source = moved.get(note.source.id);
      return source ? { ...note, source } : note;
    }));
  }, [docs, notes, write]);
  const put = (note: Annotation) => write([note, ...readList<Annotation>(storageKey).filter((n) => n.id !== note.id)]);
  const remove = (id: string) => write(readList<Annotation>(storageKey).filter((n) => n.id !== id));
  useEffect(() => {
    const sync = (e: StorageEvent) => { if (e.key === storageKey) setNotes(readList(storageKey)); };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  useEffect(() => {
    const scope = document.querySelector<HTMLElement>('main.pl-stage');
    if (!scope || !key) return;
    const current = notes.filter((note) => sourceKey(note.source) === key);
    if (!current.length) return;
    let raf = 0;
    let pending = jump && sourceKey(jump.source) === key ? jump : null;
    function refresh() {
      if (!scope) return;
      const ranges: Range[] = [];
      for (const note of current) {
        const root = content(scope, note.page);
        if (!root) continue;
        const range = locate(root, note);
        if (range) ranges.push(range);
        if (pending?.id === note.id) {
          const canvas = root.closest<HTMLElement>('.pl-scroll-canvas,.cm-scroller,.pl-pdf-canvas-area');
          if (range && canvas) {
            canvas.scrollTop += range.getBoundingClientRect().top - canvas.getBoundingClientRect().top - canvas.clientHeight * 0.32;
          } else if (canvas && !canvas.classList.contains('pl-pdf-canvas-area')) canvas.scrollTop = note.top;
          if (!note.quote || range) pending = null;
        }
      }
      if (typeof Highlight !== 'undefined' && CSS.highlights) CSS.highlights.set('pl-annotation', new Highlight(...ranges));
    }
    const schedule = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(refresh); };
    schedule();
    const observer = new MutationObserver(schedule);
    observer.observe(scope, { childList: true, subtree: true, characterData: true });
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      CSS.highlights?.delete('pl-annotation');
    };
  }, [key, notes, jump]);
  return { notes, put, remove, focusNote: (note: Annotation) => setJump({ ...note }) };
}
