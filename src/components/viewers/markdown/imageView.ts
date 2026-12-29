import { Plugin } from '@tiptap/pm/state';
import { localImage, relativeImagePath } from '../../../utils/markdownImages.ts';

// Keep the Markdown URL in the document model. The DOM-only preview may use a
// data URI without changing dirty state, clipboard serialization or history.
export function createImageViews(initialPath?: string) {
  let documentPath = initialPath;
  const mounted = new Map<HTMLImageElement, string>();

  function render(dom: HTMLImageElement, src: string) {
    const path = documentPath && relativeImagePath(documentPath, src);
    if (!path) {
      dom.src = src;
      return;
    }
    dom.removeAttribute('src');
    const base = documentPath;
    void localImage(path).then((url) => {
      if (documentPath === base && mounted.has(dom)) dom.src = url;
    }).catch(() => {
      if (documentPath === base && mounted.has(dom)) dom.title = '无法读取图片：' + src;
    });
  }

  return {
    plugin: new Plugin({
      props: {
        nodeViews: {
          image(node) {
            const dom = document.createElement('img');
            const { src, alt, title, width, height } = node.attrs;
            dom.alt = alt ?? '';
            if (title) dom.title = title;
            if (width) dom.setAttribute('width', width);
            if (height) dom.setAttribute('height', height);
            mounted.set(dom, src);
            render(dom, src);
            return { dom, destroy: () => { mounted.delete(dom); } };
          },
        },
      },
    }),
    setPath(path?: string) {
      if (documentPath === path) return;
      documentPath = path;
      mounted.forEach((src, dom) => render(dom, src));
    },
  };
}
