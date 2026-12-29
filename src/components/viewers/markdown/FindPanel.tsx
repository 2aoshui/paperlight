import type { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { ChevronDown, ChevronUp, Replace, X } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { highlightMatches, replaceMatches, textMatches } from './find';

export interface FindRequest {
  nonce: number;
  query?: string;
  replace?: boolean;
}

interface Props {
  editor: Editor;
  request: FindRequest;
  lastQuery: string;
  onQueryChange: (query: string) => void;
  onClose: () => void;
}

function selectedText(editor: Editor) {
  const { doc, selection: { from, to } } = editor.state;
  if (to - from > 160) return '';
  const text = doc.textBetween(from, to, '\n');
  return text.includes('\n') ? '' : text;
}

export function FindPanel({ editor, request, lastQuery, onQueryChange, onClose }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(() => request.query ?? (selectedText(editor) || lastQuery));
  const [replacement, setReplacement] = useState('');
  const [expanded, setExpanded] = useState(!!request.replace);
  const [index, setIndex] = useState(0);
  const doc = editor.state.doc;
  const [notice, setNotice] = useState<{ doc: typeof doc; count: number } | null>(null);
  const matches = useMemo(() => textMatches(doc, query), [doc, query]);
  const active = matches.length ? index % matches.length : -1;

  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
    return () => {
      if (!editor.isDestroyed) editor.view.dispatch(highlightMatches(editor.state, [], -1));
    };
  }, [editor]);

  useLayoutEffect(() => {
    if (editor.isDestroyed || editor.state.doc !== doc) return;
    editor.view.dispatch(highlightMatches(editor.state, matches, active));
    editor.view.dom.querySelector('.pl-md-match.is-current')?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [editor, doc, active, matches]);

  function move(delta: number) {
    if (active >= 0) setIndex((active + delta + matches.length) % matches.length);
  }

  function replace(all: boolean) {
    if (active < 0 || editor.state.doc !== doc) return;
    const targets = all ? matches : [matches[active]];
    const tr = replaceMatches(editor.state, targets, replacement);
    if (tr.doc.eq(doc)) return move(1);
    const next = tr.mapping.map(matches[active].to);
    editor.view.dispatch(tr);
    editor.view.dispatch(closeHistory(editor.state.tr));
    // A successful replacement can disable the last focused button. Keep
    // Ctrl+Z bound to the document, including after replacing every match.
    editor.view.focus();
    setNotice({ doc: editor.state.doc, count: targets.length });
    const nextIndex = all ? 0 : textMatches(editor.state.doc, query).findIndex((m) => m.from >= next);
    setIndex(Math.max(0, nextIndex));
  }

  function close() {
    onClose();
    editor.view.focus();
  }

  return (
    <div className="pl-md-panel" role="search" aria-label="查找与替换"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') {
          event.stopPropagation();
          close();
        } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          if (event.target === input.current) move(event.shiftKey ? -1 : 1);
          else replace(false);
        }
      }}>
      <input ref={input} aria-label="查找" placeholder="查找" value={query}
        onChange={(event) => { setQuery(event.target.value); onQueryChange(event.target.value); setIndex(0); setNotice(null); }} />
      <span role="status">{active + 1} / {matches.length}</span>
      <button className="pl-md-btn" title="上一项 (Shift+Enter)" disabled={active < 0} onClick={() => move(-1)}><ChevronUp size={15} /></button>
      <button className="pl-md-btn" title="下一项 (Enter)" disabled={active < 0} onClick={() => move(1)}><ChevronDown size={15} /></button>
      <button className="pl-md-btn" title="显示或隐藏替换" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><Replace size={15} /></button>
      {expanded && <>
        <input aria-label="替换为" placeholder="替换为" value={replacement} onChange={(event) => setReplacement(event.target.value)} />
        <button className="pl-md-btn" disabled={active < 0} onClick={() => replace(false)}>替换</button>
        <button className="pl-md-btn" disabled={active < 0} onClick={() => replace(true)}>全部替换</button>
        {notice?.doc === doc && <span role="status">已替换 {notice.count} 处</span>}
      </>}
      <button className="pl-md-btn pl-md-dismiss" title="关闭查找 (Esc)" onClick={close}><X size={15} /></button>
    </div>
  );
}
