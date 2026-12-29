import { useEffect, useRef } from 'react';
import type { PaperlightDocument } from '../types/document';

export interface UnsavedPrompt {
  docs: PaperlightDocument[];
  action: string;
  resolve: (answer: 'save' | 'discard' | 'cancel') => void;
}

export function UnsavedDialog({ docs, action, resolve }: UnsavedPrompt) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>('[data-cancel]')?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog className="pl-unsaved-dialog" ref={ref} aria-labelledby="unsaved-title"
      onCancel={(event) => { event.preventDefault(); resolve('cancel'); }}>
      <h2 id="unsaved-title">{action}前要保存更改吗？</h2>
      <ul>{docs.map((doc) => <li key={doc.id}>{doc.path || doc.name}</li>)}</ul>
      <p>放弃后，这些文档中未保存的更改会丢失。</p>
      <div>
        <button type="button" className="pl-pill-btn" onClick={() => resolve('discard')}>放弃更改</button>
        <button type="button" data-cancel className="pl-pill-btn" onClick={() => resolve('cancel')}>取消</button>
        <button type="button" className="pl-pill-btn is-primary" onClick={() => resolve('save')}>
          {docs.length > 1 ? '全部保存' : '保存'}
        </button>
      </div>
    </dialog>
  );
}
