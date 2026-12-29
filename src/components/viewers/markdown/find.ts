import { closeHistory } from '@tiptap/pm/history';
import type { Node } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface TextMatch {
  from: number;
  to: number;
}

// Positions are UTF-16 offsets in the document. A mark boundary (e.g. a bold
// word) is transparent to search, but an image or a new paragraph is not.
export function textMatches(doc: Node, query: string): TextMatch[] {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[.*+?^{}()|[\]\\]/g, '\\$&'), 'giu');
  const result: TextMatch[] = [];
  doc.descendants((block, pos) => {
    if (!block.isTextblock) return;
    let text = '';
    let start = pos + 1;
    function flush() {
      for (const match of text.matchAll(pattern)) {
        const from = start + match.index;
        result.push({ from, to: from + match[0].length });
      }
      text = '';
    }
    block.forEach((node, offset) => {
      if (node.isText) {
        if (!text) start = pos + 1 + offset;
        text += node.text;
      } else if (text) flush();
    });
    if (text) flush();
    return false;
  });
  return result;
}

export function replaceMatches(state: EditorState, matches: TextMatch[], replacement: string) {
  // Reverse order keeps positions valid. A single transaction makes Replace All
  // one undo step, separate from text typed just before opening the panel.
  const tr = closeHistory(state.tr);
  for (let i = matches.length - 1; i >= 0; i--) {
    const { from, to } = matches[i];
    const marks = state.doc.resolve(from).nodeAfter?.marks;
    if (!replacement) tr.delete(from, to);
    else tr.replaceWith(from, to, state.schema.text(replacement, marks));
  }
  return tr;
}

export const highlightKey = new PluginKey<DecorationSet>('markdownSearch');
export const highlightPlugin = new Plugin<DecorationSet>({
  key: highlightKey,
  state: {
    init: () => DecorationSet.empty,
    apply(tr, decorations) {
      return tr.getMeta(highlightKey) ?? decorations.map(tr.mapping, tr.doc);
    },
  },
  props: { decorations: (state) => highlightKey.getState(state) },
});

export function highlightMatches(state: EditorState, matches: TextMatch[], active: number) {
  const spans = matches.map(({ from, to }, index) => Decoration.inline(from, to, {
    class: index === active ? 'pl-md-match is-current' : 'pl-md-match',
  }));
  return state.tr.setMeta(highlightKey, DecorationSet.create(state.doc, spans));
}
