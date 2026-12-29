import type { Editor } from '@tiptap/core';
import { Unlink, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';

import { linkAddress, type selectLink } from './links';

interface Props {
  editor: Editor;
  link: ReturnType<typeof selectLink>;
  onClose: () => void;
}

export function LinkPanel({ editor, link, onClose }: Props) {
  const urlInput = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(link.text);
  const [address, setAddress] = useState(link.href);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    urlInput.current?.focus();
    urlInput.current?.select();
    editor.on('focus', onClose);
    return () => { editor.off('focus', onClose); };
  }, [editor, onClose]);

  function close() {
    onClose();
    editor.view.focus();
  }

  function apply(remove: boolean) {
    const { from, to, doc } = link;
    if (editor.state.doc !== doc) return close();
    const { tr, schema } = editor.state;
    const type = schema.marks.link;
    if (remove) tr.removeMark(from, to, type);
    else {
      const href = linkAddress(address);
      if (!href) return setError('请输入有效的网址、邮箱链接或相对路径');
      const mark = type.create({ href });
      if (!doc.resolve(from).parent.type.allowsMarkType(type)) return setError('请在正文中插入链接');
      if (from === to || (link.textOnly && text !== link.text)) {
        const marks = mark.addToSet(doc.resolve(from).marks());
        tr.replaceWith(from, to, schema.text(text || href, marks));
      } else tr.addMark(from, to, mark);
    }
    editor.view.dispatch(tr.scrollIntoView());
    close();
  }

  return (
    <form className="pl-md-panel" aria-label="编辑链接"
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}
      onSubmit={(event) => { event.preventDefault(); apply(false); }}>
      {link.textOnly && <input aria-label="链接文字" placeholder="链接文字" value={text} onChange={(event) => setText(event.target.value)} />}
      <input ref={urlInput} className="pl-md-href" aria-label="链接地址" value={address} placeholder="https://"
        onChange={(event) => { setAddress(event.target.value); setError(''); }} />
      <button className="pl-md-btn is-active" type="submit">{link.href ? '更新链接' : '插入链接'}</button>
      {link.href && <button type="button" className="pl-md-btn" title="移除链接" onClick={() => apply(true)}><Unlink size={14} />移除</button>}
      {error && <span role="alert">{error}</span>}
      <button type="button" className="pl-md-btn pl-md-dismiss" title="取消编辑链接" onClick={close}><X size={15} /></button>
    </form>
  );
}
