export interface TextOffset { start: number; end: number }

export function findOffsets(text: string, query: string): TextOffset[] {
  const term = query.trim();
  if (!term) return [];
  const pattern = new RegExp(term.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'giu');
  const offsets: TextOffset[] = [];
  for (const match of text.matchAll(pattern)) {
    offsets.push({ start: match.index, end: match.index + match[0].length });
  }
  return offsets;
}

// Input offsets are sorted and non-overlapping, measured in UTF-16 against
// root.textContent. Walk once, including hits spanning adjacent text runs.
export function rangesForOffsets(root: HTMLElement, offsets: TextOffset[]): Range[] {
  const ranges: Range[] = [];
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  let base = 0;
  for (const { start, end } of offsets) {
    while (node && base + node.length <= start) {
      base += node.length;
      node = walker.nextNode() as Text | null;
    }
    if (!node) break;
    const range = doc.createRange();
    range.setStart(node, start - base);
    while (node && base + node.length < end) {
      base += node.length;
      node = walker.nextNode() as Text | null;
    }
    if (!node) break;
    range.setEnd(node, end - base);
    ranges.push(range);
  }
  return ranges;
}

export function highlightReaderMatches(root: HTMLElement, offsets: TextOffset[], selected: number, reveal = true) {
  const ranges = rangesForOffsets(root, offsets);
  const current = ranges[selected];
  if (current && reveal) {
    const scroll = root.closest<HTMLElement>('[data-reading-page]');
    if (scroll) {
      const rect = current.getBoundingClientRect();
      const bounds = scroll.getBoundingClientRect();
      const offscreen = rect.left < bounds.left || rect.right > bounds.right;
      scroll.scrollBy({
        top: rect.top - bounds.top - scroll.clientHeight * 0.30,
        left: offscreen ? rect.left - bounds.left - 30 : 0,
        behavior: 'instant',
      });
    }
  }

  if (typeof Highlight !== 'undefined' && CSS.highlights) {
    // Each mounted PDF page contributes its own ranges. Releasing one page
    // must not remove highlights on adjacent pages or unrelated annotations.
    const register = (name: string) => {
      const group = CSS.highlights.get(name) ?? new Highlight();
      CSS.highlights.set(name, group);
      return group;
    };
    const normal = register('pl-reader-hit');
    const active = register('pl-reader-current');
    active.priority = 1;
    for (const range of ranges) (range === current ? active : normal).add(range);
    return () => {
      for (const range of ranges) (range === current ? active : normal).delete(range);
      if (!normal.size) CSS.highlights.delete('pl-reader-hit');
      if (!active.size) CSS.highlights.delete('pl-reader-current');
    };
  }

  // Older WebViews have Range but lack the CSS Custom Highlight API. Paint
  // non-interactive rectangles instead of splitting selectable document text.
  const bounds = root.getBoundingClientRect();
  const nodes: HTMLElement[] = [];
  for (const range of ranges) {
    for (const rect of Array.from(range.getClientRects())) {
      const el = document.createElement('i');
      el.className = range === current ? 'pl-reader-mark is-current' : 'pl-reader-mark';
      Object.assign(el.style, {
        left: rect.left - bounds.left + 'px', top: rect.top - bounds.top + 'px',
        width: rect.width + 'px', height: rect.height + 'px',
      });
      root.append(el);
      nodes.push(el);
    }
  }
  return () => nodes.forEach((el) => el.remove());
}

export interface ReadingPosition {
  page: number;
  fraction: number;
  scale: number;
  mode: 'manual' | 'width' | 'page';
}

export function readPosition(key?: string): ReadingPosition {
  const base: ReadingPosition = { page: 1, fraction: 0, scale: 1.25, mode: 'manual' };
  if (!key) return base;
  try {
    const saved = JSON.parse(localStorage.getItem('pl_reading_v1:' + key) || '{}');
    if (Number.isSafeInteger(saved.page) && saved.page > 0) base.page = saved.page;
    if (Number.isFinite(saved.fraction)) base.fraction = Math.max(0, Math.min(1, saved.fraction));
    if (Number.isFinite(saved.scale) && saved.scale > 0) base.scale = Math.max(0.01, Math.min(5, saved.scale));
    if (saved.mode === 'width' || saved.mode === 'page') base.mode = saved.mode;
  } catch { /* Older or unavailable storage. */ }
  return base;
}

export function savePosition(key: string | undefined, position: Partial<ReadingPosition>) {
  if (!key) return;
  try {
    localStorage.setItem('pl_reading_v1:' + key, JSON.stringify({
      ...position, fraction: Math.max(0, Math.min(1, position.fraction ?? 0)),
    }));
  } catch { /* Reading must remain available if local storage is disabled. */ }
}
