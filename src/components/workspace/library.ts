import { useCallback, useEffect, useRef, useState } from 'react';
import type { PaperlightDocument as Doc } from '../../types/document';
import { pathKey, readTauriFileByPath } from '../../services/fileService';

export interface Source {
  id: string;
  name: string;
  path?: string;
  sampleId?: string;
  pinned?: boolean;
}
export type FindRequest = { nonce: number; query?: string; replace?: boolean };
export type Panel = 'files' | 'outline' | 'search' | 'notes';
export const canSplit = (doc: Doc) => !doc.pendingRead && !['presentation', 'spreadsheet'].includes(doc.format);
export function sourceOf(doc: Doc): Source {
  return { id: doc.id, name: doc.name, path: doc.path, sampleId: doc.isSample ? doc.sampleId ?? doc.id : undefined };
}
export function sourceKey(item: Source) {
  return item.path ? pathKey(item.path) : item.sampleId ?? item.id;
}
export function readList<T>(key: string): T[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch { return []; }
}
const historyKey = 'pl_recent_v1';
export function useLibrary(
  docs: Doc[], active: Doc | null, open: (docs: Doc[]) => void, sample: (id: string) => Doc | undefined,
  notify: (s: string) => void,
) {
  const [recent, setRecent] = useState(() => readList<Source>(historyKey));
  const [closed, setClosed] = useState<Source[]>([]);
  const memory = useRef(new Map<string, Doc>());
  const update = useCallback((list: Source[]) => {
    list = [...list.filter((d) => d.pinned), ...list.filter((d) => !d.pinned).slice(0, 20)];
    setRecent(list);
    try { localStorage.setItem(historyKey, JSON.stringify(list.filter((d) => d.path))); }
    catch { notify('无法保存最近文件列表'); }
  }, [notify]);
  const path = active?.path, name = active?.name, id = active?.id;
  const ready = !!active && !active.pendingRead && !active.isSample;
  useEffect(() => {
    if (!ready || !id || !name) return;
    const item = { id, name, path };
    const same = (entry: Source) => entry.id === id || sourceKey(entry) === sourceKey(item);
    const entries = readList<Source>(historyKey);
    const frame = requestAnimationFrame(() => {
      setRecent((prev) => {
        const all = [...entries, ...prev.filter((d) => !d.path)];
        const next = [{ ...item, pinned: all.find(same)?.pinned }, ...all.filter((d) => !same(d))];
        return [...next.filter((d) => d.pinned), ...next.filter((d) => !d.pinned).slice(0, 20)];
      });
      if (path) {
        const next = [{ ...item, pinned: entries.find(same)?.pinned }, ...entries.filter((d) => !same(d))];
        try { localStorage.setItem(historyKey, JSON.stringify([...next.filter((d) => d.pinned),
          ...next.filter((d) => !d.pinned).slice(0, 20)])); } catch { /* Session remains available. */ }
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [id, name, path, ready]);
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === historyKey) setRecent((prev) => [...readList<Source>(historyKey), ...prev.filter((d) => !d.path)]);
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  const rememberClosed = useCallback((targets: Doc[]) => {
    const list: Source[] = [];
    for (const doc of targets) {
      // Never resurrect a discarded draft, nor keep unlimited binary files resident.
      if (!doc.path && !doc.isSample) {
        if (doc.isDirty || (doc.binaryContent?.byteLength ?? doc.textContent?.length ?? 0) > 8_000_000) continue;
        memory.current.set(doc.id, doc);
        if (memory.current.size > 5) memory.current.delete(memory.current.keys().next().value!);
      }
      list.push(sourceOf(doc));
    }
    setClosed((prev) => [...list, ...prev].slice(0, 20));
    setRecent((prev) => prev.filter((item) => item.path || memory.current.has(item.id) ||
      !targets.some((doc) => doc.id === item.id)));
  }, []);
  const visit = useCallback(async (item: Source) => {
    try {
      let doc = docs.find((d) => sourceKey(sourceOf(d)) === sourceKey(item));
      if (!doc && !item.path) doc = docs.find((d) => d.id === item.id);
      if (!doc && item.path) doc = await readTauriFileByPath(item.path);
      if (!doc && item.sampleId) {
        doc = sample(item.sampleId);
        if (doc && docs.some((d) => d.id === doc?.id)) doc.id = crypto.randomUUID();
      }
      if (!doc) doc = memory.current.get(item.id);
      if (!doc) throw new Error('临时文档已不可用，请重新打开文件');
      open([doc]);
      return doc;
    } catch (e) {
      notify(e instanceof Error ? e.message : '文件已移动或无法访问');
    }
  }, [docs, open, sample, notify]);
  const reopen = useCallback(async () => {
    if (!closed.length) return notify('没有可重新打开的标签');
    const item = closed[0];
    setClosed((prev) => prev.slice(1));
    await visit(item);
  }, [closed, notify, visit]);
  return { recent, visit, reopen, rememberClosed, update, hasClosed: !!closed.length };
}
