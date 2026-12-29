import { createDocument } from '@tiptap/core';
import { DOMSerializer, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { htmlToMarkdown, markdownToHtml } from '../../../utils/markdownCodec.ts';

// Source edits are a new baseline. A setContent transaction would allow a
// subsequent visual undo to restore the entire pre-edit document.
export function restoreVisualState(previous: EditorState, markdown: string) {
  const doc = createDocument(markdownToHtml(markdown), previous.schema);
  // Saving a local image changes only its URL. Keep the user's selection and
  // history in that case, without recording the rewritten URL as an edit.
  if (markdown.includes('.assets/') && doc.content.size === previous.doc.content.size) {
    const tr = previous.tr;
    doc.descendants((node, pos) => {
      if (node.type.name !== 'image') return;
      const old = previous.doc.nodeAt(pos);
      if (old?.type === node.type && old.attrs.src !== node.attrs.src) {
        tr.setNodeAttribute(pos, 'src', node.attrs.src);
      }
    });
    if (tr.docChanged && tr.doc.eq(doc)) return previous.apply(tr.setMeta('addToHistory', false));
  }
  return EditorState.create({ doc, plugins: previous.plugins });
}

/**
 * ProseMirror reuses immutable block nodes across transactions. Only regenerate
 * changed blocks, keeping the full Markdown string available synchronously.
 * Top-level blocks are independent because links are emitted inline.
 */
export function createMarkdownSerializer(ownerDocument: Document = document) {
  const cache = new WeakMap<ProseMirrorNode, string>();
  const scratch = ownerDocument.implementation.createHTMLDocument();

  function serializeBlock(block: ProseMirrorNode): string {
    const cached = cache.get(block);
    if (cached !== undefined) return cached;
    const serializer = DOMSerializer.fromSchema(block.type.schema);
    const fragment = scratch.createDocumentFragment();
    fragment.appendChild(serializer.serializeNode(block, { document: scratch }));
    const md = htmlToMarkdown(fragment).trimEnd();
    cache.set(block, md);
    return md;
  }

  function serialize(doc: ProseMirrorNode) {
    const parts: string[] = [];
    doc.forEach((block) => {
      const md = serializeBlock(block);
      if (md) parts.push(md);
    });
    return parts.join('\n\n') + '\n';
  }

  // Prepare untouched blocks after first paint without a long initial task.
  function warm(doc: ProseMirrorNode) {
    let index = 0;
    let frame: number;
    const run = () => {
      const deadline = performance.now() + 4;
      while (index < doc.childCount && performance.now() < deadline) {
        serializeBlock(doc.child(index++));
      }
      if (index < doc.childCount) frame = requestAnimationFrame(run);
    };
    frame = requestAnimationFrame(run);
    return () => cancelAnimationFrame(frame);
  }

  return { serialize, warm };
}
