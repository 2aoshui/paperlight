import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { useLayoutEffect, type RefObject } from 'react';

export function useVisualProgress(
  editor: Editor | null, container: RefObject<HTMLDivElement | null>, readingKey?: string
) {
  useLayoutEffect(() => {
    const el = container.current;
    if (!readingKey || !editor || editor.isDestroyed || !el) return;
    const key = 'pl_reading_v1:markdown:' + readingKey;
    try {
      const { top, anchor, head } = JSON.parse(localStorage.getItem(key) || '{}');
      const { doc, tr } = editor.state;
      if (Number.isSafeInteger(anchor) && Number.isSafeInteger(head)) {
        const resolve = (pos: number) => doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
        const selection = TextSelection.between(resolve(anchor), resolve(head));
        editor.view.updateState(editor.state.apply(tr.setSelection(selection)));
      }
      if (Number.isFinite(top)) el.scrollTo({ top, behavior: 'instant' });
    } catch { /* A missing or outdated reading position is optional. */ }

    // ProseMirror defers native selection synchronization on focus. Keyboard
    // input immediately after a tab switch must land at the restored caret.
    // A pointer click instead gets to place the caret at its own coordinates.
    const view = editor.view;
    const syncCaret = () => {
      if (!editor.isDestroyed && !view.dom.matches(':active')) view.focus();
    };
    view.dom.addEventListener('focus', syncCaret);
    let timer = 0;
    const persist = () => {
      clearTimeout(timer);
      if (editor.isDestroyed) return;
      let { anchor, head } = editor.state.selection;
      try {
        // A tab shortcut can outrun ProseMirror's selectionchange listener.
        const native = el.ownerDocument.getSelection();
        if (native?.anchorNode && native.focusNode && view.dom.contains(native.anchorNode) && view.dom.contains(native.focusNode)) {
          anchor = view.posAtDOM(native.anchorNode, native.anchorOffset);
          head = view.posAtDOM(native.focusNode, native.focusOffset);
        }
        localStorage.setItem(key, JSON.stringify({ top: el.scrollTop, anchor, head }));
      } catch { /* Writing and editing should also work with storage disabled. */ }
    };
    function schedule() {
      clearTimeout(timer);
      timer = window.setTimeout(persist, 250);
    }
    editor.on('selectionUpdate', schedule);
    el.addEventListener('scroll', schedule);
    window.addEventListener('pagehide', persist);
    return () => {
      view.dom.removeEventListener('focus', syncCaret);
      persist();
      editor.off('selectionUpdate', schedule);
      el.removeEventListener('scroll', schedule);
      window.removeEventListener('pagehide', persist);
    };
  }, [editor, readingKey, container]);
}
