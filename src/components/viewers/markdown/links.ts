import type { Editor } from '@tiptap/core';

export function selectLink(editor: Editor, anchor?: HTMLAnchorElement) {
  if (anchor) {
    const from = editor.view.posAtDOM(anchor, 0);
    const to = editor.view.posAtDOM(anchor, anchor.childNodes.length);
    editor.commands.setTextSelection({ from, to });
  }
  if (anchor || editor.isActive('link')) editor.commands.extendMarkRange('link');
  const { doc, selection: { from, to } } = editor.state;
  return {
    from, to, text: doc.textBetween(from, to, '\n'), doc,
    href: String(editor.getAttributes('link').href ?? ''),
    textOnly: doc.resolve(from).sameParent(doc.resolve(to)) && doc.textBetween(from, to).length === to - from,
  };
}

export function linkAddress(value: string) {
  const href = value.trim();
  if (!href || Array.from(href).some((char) => char.charCodeAt(0) < 32)) return;
  if (/^(?:#|\.{1,2}\/)/.test(href)) return href.replaceAll(' ', '%20');
  const address = /^[a-z][\w+.-]*:/i.test(href) ? href : 'https://' + href;
  try {
    const url = new URL(address);
    if (['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)) return address.replaceAll(' ', '%20');
  } catch { /* Invalid link. */ }
}
