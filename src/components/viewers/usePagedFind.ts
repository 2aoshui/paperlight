import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FindRequest, ReaderFindBarProps } from './ReaderFindBar';
import { findOffsets, type TextOffset } from './readerSearch';

export interface ActiveHit {
  page: number;
  localIndex: number;
  reveal: () => boolean;
}

export interface MatchPage {
  page: number;
  first: number;
  offsets: TextOffset[];
}

const noMatches: ReadonlyMap<number, MatchPage> = new Map();

function empty() {
  return { pages: new Map<number, MatchPage>(), count: 0, busy: false, incomplete: false };
}

/** Search text only. Never render offscreen pages or decompress EPUB artwork. */
export function usePagedFind(
  request: FindRequest | null | undefined,
  pageCount: number,
  getText: (page: number, signal: AbortSignal) => Promise<string>,
  goToPage: (page: number) => void,
) {
  const [search, setSearch] = useState({ open: false, query: '', nonce: 0, requestId: 0 });
  const [results, setResults] = useState(empty);
  const [cursor, setCursor] = useState({ index: 0 });
  const { index } = cursor;
  const source = useRef<{ getText: typeof getText; cache: Map<number, string> } | null>(null);
  const show = (query?: string) => {
    if (query !== undefined) {
      setResults({ ...empty(), busy: Boolean(query.trim()) });
      setCursor({ index: 0 });
    }
    setSearch((s) => ({
      open: true, query: query ?? s.query, nonce: s.nonce + 1,
      requestId: query === undefined ? s.requestId : s.requestId + 1,
    }));
  };
  const nonce = request?.nonce;
  const query = request?.query;
  useEffect(() => {
    if (nonce == null) return;
    const frame = requestAnimationFrame(() => show(query));
    return () => cancelAnimationFrame(frame);
  }, [nonce, query]);

  useEffect(() => {
    if (source.current?.getText !== getText) source.current = { getText, cache: new Map() };
    const { cache } = source.current;
    const controller = new AbortController();
    const { signal } = controller;
    const term = search.query.trim();
    const scan = async () => {
      const next = empty();
      next.busy = true;
      let lastUpdate = performance.now();
      for (let page = 1; page <= pageCount; page++) {
        let text = cache.get(page);
        if (text === undefined) {
          try {
            text = await getText(page, signal);
            if (signal.aborted) return;
            cache.set(page, text);
          } catch {
            if (signal.aborted) return;
            next.incomplete = true;
            continue;
          }
        }
        const offsets = findOffsets(text, term);
        if (offsets.length) {
          next.pages.set(page, { page, first: next.count, offsets });
          next.count += offsets.length;
        }
        const now = performance.now();
        if ((next.count === offsets.length && next.count > 0) || now - lastUpdate > 120) {
          setResults({ ...next, pages: new Map(next.pages) });
          lastUpdate = now;
        }
        if (page % 25 === 0) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          if (signal.aborted) return;
        }
      }
      setResults({ ...next, busy: false });
    };
    const timer = window.setTimeout(() => {
      setCursor({ index: 0 });
      setResults({ ...empty(), busy: true });
      void scan();
    }, 130);
    if (!search.open || !term || !pageCount) window.clearTimeout(timer);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [search.open, search.query, search.requestId, pageCount, getText]);

  const selected = useMemo(() => {
    for (const match of results.pages.values()) {
      if (index >= match.first && index < match.first + match.offsets.length) return match;
    }
  }, [results.pages, index]);

  // Loading or zooming may remount the text layer long after the jump. A hit
  // can request scrolling only once, so manual scrolling never snaps back.
  const active = useMemo<ActiveHit | undefined>(() => {
    if (!selected) return;
    let revealed = false;
    return {
      page: selected.page, localIndex: cursor.index - selected.first,
      reveal() {
        if (revealed) return false;
        revealed = true;
        return true;
      },
    };
  }, [selected, cursor]);
  useLayoutEffect(() => {
    if (active && search.open) goToPage(active.page);
  }, [active, goToPage, search.open]);

  const bar: ReaderFindBarProps | null = search.open ? {
    nonce: search.nonce,
    query: search.query,
    count: results.count,
    activeIndex: index,
    busy: results.busy,
    incomplete: results.incomplete,
    onStep: (by) => {
      if (results.count) setCursor((prev) => ({ index: (prev.index + by + results.count) % results.count }));
    },
    onQueryChange: (query) => {
      setSearch((s) => ({ ...s, query }));
      setCursor({ index: 0 });
      setResults({ ...empty(), busy: Boolean(query.trim()) });
    },
    onClose: () => {
      setSearch((prev) => ({ ...prev, open: false }));
      setResults(empty());
    },
  } : null;
  return { bar, show, pages: results.count ? results.pages : noMatches, active };
}
