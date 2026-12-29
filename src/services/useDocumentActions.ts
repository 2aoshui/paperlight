import { useCallback, useRef, useState } from 'react';
import type { UnsavedPrompt } from '../components/UnsavedDialog';
import type { PaperlightDocument as Doc } from '../types/document';
import { acknowledgeSave, writeSnapshot } from './documentSave';
import { pathKey } from './fileService';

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

export function useDocumentActions(
  live: ReturnType<typeof useDocuments>['live'],
  setDocs: ReturnType<typeof useDocuments>['setDocs'],
  notify: (message: string) => void
) {
  const [prompt, setPrompt] = useState<UnsavedPrompt | null>(null);
  const prompting = useRef(false);
  const saving = useRef(new Set<string>());

  const handleSaveDoc = useCallback(async (requested: Doc, forceDialog = false) => {
    const doc = live.current.find((d) => d.id === requested.id);
    if (!doc || doc.pendingRead) return false;
    if (saving.current.has(doc.id)) {
      notify('此文档正在保存，请稍后再试');
      return false;
    }
    saving.current.add(doc.id);
    try {
      const result = await writeSnapshot(doc, forceDialog, (path) => live.current.some(
        (other) => other.id !== doc.id && other.path && pathKey(other.path) === pathKey(path)
      ));
      setDocs((prev) => prev.map((d) => d.id === doc.id ? acknowledgeSave(d, doc, result) : d));
      const edited = live.current.find((d) => d.id === doc.id)?.isDirty;
      if (edited) notify('已保存上一版本，仍有新的未保存更改');
      else notify(`${result.requireCopy || forceDialog ? '已另存为' : '已保存'} ${result.savedName}`);
      return !edited;
    } catch (err) {
      if (!(err instanceof Error && err.message === 'CANCELLED')) {
        notify(err instanceof Error ? err.message : '保存失败，请检查权限或另存副本');
      }
      return false;
    } finally {
      saving.current.delete(doc.id);
    }
  }, [live, notify, setDocs]);

  const confirmChanges = useCallback(async (targets: Doc[], action: string) => {
    if (prompting.current) return false;
    if (targets.some((d) => saving.current.has(d.id))) {
      notify('文档正在保存，请在完成后重试');
      return false;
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
        for (const doc of dirty) if (!(await handleSaveDoc(doc))) return false;
      }
      // A delayed native save must not authorize discarding subsequent edits.
      return targets.every((before) => {
        const current = live.current.find((d) => d.id === before.id);
        return current && (choice === 'discard' ? current === before : !current.isDirty);
      });
    } finally {
      prompting.current = false;
    }
  }, [live, handleSaveDoc, notify]);
  return { handleSaveDoc, confirmChanges, prompt };
}
