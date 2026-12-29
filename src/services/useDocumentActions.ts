import { useCallback, useEffect, useRef, useState } from 'react';
import type { UnsavedPrompt } from '../components/UnsavedDialog';
import type { PaperlightDocument as Doc } from '../types/document';
import { acknowledgeSave, manualSaveReason, writeSnapshot } from './documentSave';
import { pathKey } from './fileService';
import { canAutoSaveSheet } from '../components/viewers/spreadsheet/autoSave';

// Keep the latest committed document list available to commands across awaits
// (including native dialogs and the window-close handler).
export function useDocuments(initial: () => Doc[]) {
  const [docs, render] = useState(initial);
  const live = useRef(docs);
  const setDocs = useCallback((update: Doc[] | ((prev: Doc[]) => Doc[])) => {
    const next = typeof update === 'function' ? update(live.current) : update;
    live.current = next;
    render(next);
  }, []);
  return { docs, setDocs, live };
}

const idleMs = 1500;
type Feedback = {
  kind: 'busy' | 'automatic' | 'manual' | 'error' | 'review';
  detail?: string;
  generation?: number;
  path?: string;
  revision?: number;
};

export function useDocumentActions(
  docs: Doc[],
  live: ReturnType<typeof useDocuments>['live'],
  setDocs: ReturnType<typeof useDocuments>['setDocs'],
  notify: (message: string) => void,
  autoSave: boolean,
  editingSheetId?: string
) {
  const [prompt, setPrompt] = useState<UnsavedPrompt | null>(null);
  const prompting = useRef(false);
  const saving = useRef(new Map<string, { automatic: boolean; task: Promise<boolean> }>());
  const [feedback, setFeedback] = useState<Map<string, Feedback>>(new Map());
  const [resumeAt, setResumeAt] = useState(0);
  const paused = useRef(0);
  const composing = useRef(false);

  const report = useCallback((doc: Doc, kind: Feedback['kind'], detail?: string) => {
    setFeedback((old) => {
      const next = new Map(old);
      for (const id of old.keys()) if (!live.current.some((d) => d.id === id)) next.delete(id);
      next.set(doc.id, { kind, detail, path: doc.path, generation: doc.generation, revision: doc.revision });
      return next;
    });
  }, [live]);

  const persist = useCallback(async (doc: Doc, forceDialog: boolean, automatic: boolean) => {
    try {
      if (automatic && doc.format === 'spreadsheet' && !canAutoSaveSheet(doc)) {
        report(doc, 'review', '当前表格包含此格式无法保留的内容，请手动导出 XLSX');
        return false;
      }
      report(doc, 'busy');
      const result = await writeSnapshot(doc, forceDialog, (path) => live.current.some(
        (other) => other.id !== doc.id && other.path && pathKey(other.path) === pathKey(path)
      ));
      const current = live.current.find((d) => d.id === doc.id);
      if (!current || current.path !== doc.path || current.generation !== doc.generation) return false;
      const saved = acknowledgeSave(current, doc, result);
      setDocs((prev) => prev.map((d) => d === current ? saved : d));
      report(saved, automatic ? 'automatic' : 'manual');
      if (!automatic) {
        if (saved.isDirty) notify('已保存上一版本，仍有新的未保存更改');
        else notify(`${result.requireCopy || forceDialog ? '已另存为' : '已保存'} ${result.savedName}`);
      }
      return !saved.isDirty;
    } catch (err) {
      if (err instanceof Error && err.message === 'CANCELLED') {
        setFeedback((old) => { const next = new Map(old); next.delete(doc.id); return next; });
      } else {
        const reason = err instanceof Error ? err.message : '保存失败，请检查权限或另存副本';
        report(doc, 'error', reason);
        notify(automatic ? `${doc.name} 自动保存暂停：${reason}` : reason);
      }
      return false;
    }
  }, [live, notify, report, setDocs]);

  const save = useCallback(async (requested: Doc, forceDialog = false, automatic = false) => {
    const pending = saving.current.get(requested.id);
    if (pending) {
      if (automatic) return false;
      if (!pending.automatic) return pending.task;
      // Ctrl+S during a background write should also include any more recent edits.
      const complete = await pending.task;
      if (complete && !forceDialog) return true;
      if (saving.current.has(requested.id)) return false;
    }
    const doc = live.current.find((d) => d.id === requested.id);
    if (!doc || doc.pendingRead || (automatic && (requested !== doc || !doc.isDirty || manualSaveReason(doc)))) return false;
    const task = persist(doc, forceDialog, automatic);
    saving.current.set(doc.id, { task, automatic });
    try { return await task; }
    finally { saving.current.delete(doc.id); }
  }, [live, persist]);

  // Keep automatic writes out of native renames, transfers and reload/discard operations.
  const withPausedWrites = useCallback(async <T,>(operation: () => Promise<T>) => {
    paused.current++;
    try {
      await Promise.all(Array.from(saving.current.values(), (s) => s.task));
      return await operation();
    } finally {
      paused.current--;
      setResumeAt(Date.now() + idleMs);
    }
  }, []);

  useEffect(() => {
    const start = () => { composing.current = true; };
    const end = () => { composing.current = false; setResumeAt(Date.now() + idleMs); };
    document.addEventListener('compositionstart', start, true);
    document.addEventListener('compositionend', end, true);
    return () => {
      document.removeEventListener('compositionstart', start, true);
      document.removeEventListener('compositionend', end, true);
    };
  }, []);

  useEffect(() => {
    if (!autoSave || prompt || paused.current || composing.current) return;
    const timers: number[] = [];
    for (const doc of docs) {
      if (!doc.isDirty || doc.id === editingSheetId || manualSaveReason(doc)) continue;
      const info = feedback.get(doc.id);
      if (info && info.generation === doc.generation && info.path === doc.path &&
          (info.kind === 'busy' || info.kind === 'error' || (info.kind === 'review' && info.revision === doc.revision))) continue;
      // Absolute deadlines keep typing in one pane from delaying another pane's save.
      const due = Math.max(doc.lastModified + idleMs, resumeAt);
      timers.push(window.setTimeout(() => {
        if (!prompting.current && !paused.current && !composing.current) void save(doc, false, true);
      }, Math.max(0, due - Date.now())));
    }
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [autoSave, docs, editingSheetId, feedback, prompt, resumeAt, save]);

  const saveStatus = (doc: Doc) => {
    const info = feedback.get(doc.id);
    if (info && info.generation === doc.generation && info.path === doc.path) {
      if (info.kind === 'busy') return { label: '正在保存…' };
      if (info.kind === 'error') return { label: '保存失败', detail: info.detail, warning: true };
      if (info.kind === 'review' && info.revision === doc.revision) return { label: '需手动保存', detail: info.detail };
      if (!doc.isDirty) return { label: info.kind === 'automatic' ? '已自动保存' : '已保存' };
    }
    if (!doc.isDirty) return;
    const reason = manualSaveReason(doc);
    if (!doc.path || doc.isSample) return { label: '草稿 · Ctrl+S 保存', detail: reason };
    if (reason) return { label: doc.recovered ? '草稿待确认' : '需手动保存', detail: reason };
    if (!autoSave) return { label: '未保存', detail: '自动保存已关闭，按 Ctrl+S 保存' };
    return { label: editingSheetId === doc.id ? '编辑中' : '等待自动保存' };
  };

  const confirmChanges = useCallback(async (targets: Doc[], action: string) => {
    if (prompting.current) return false;
    const pending = targets.flatMap((d) => saving.current.get(d.id) ?? []);
    if (pending.some((s) => !s.automatic)) {
      notify('文档正在保存，请在完成后重试');
      return false;
    }
    if (pending.length) {
      await Promise.all(pending.map((s) => s.task));
      if (prompting.current) return false;
      targets = targets.map((doc) => live.current.find((d) => d.id === doc.id) ?? doc);
    }
    const dirty = targets.filter((d) => d.isDirty);
    if (!dirty.length) return true;
    prompting.current = true;
    try {
      const choice = await new Promise<'save' | 'discard' | 'cancel'>((resolve) =>
        setPrompt({ docs: dirty, action, resolve })
      );
      setPrompt(null);
      if (choice === 'cancel') return false;
      if (choice === 'save') {
        for (const doc of dirty) if (!(await save(doc))) return false;
      }
      // A delayed native save must not authorize discarding subsequent edits.
      return targets.every((before) => {
        const current = live.current.find((d) => d.id === before.id);
        return current && (choice === 'discard' ? current === before : !current.isDirty);
      });
    } finally {
      prompting.current = false;
      setResumeAt(Date.now() + idleMs);
    }
  }, [live, save, notify]);
  return { handleSaveDoc: save, confirmChanges, prompt, withPausedWrites, saveStatus };
}
