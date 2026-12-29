import { cpp } from '@codemirror/lang-cpp';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { java } from '@codemirror/lang-java';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { sql } from '@codemirror/lang-sql';
import { xml } from '@codemirror/lang-xml';
import { yaml } from '@codemirror/lang-yaml';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { SearchQuery } from '@codemirror/search';
import {
  Compartment,
  EditorState,
  Prec,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  hoverTooltip,
  keymap,
  placeholder as cmPlaceholder,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { basicSetup } from 'codemirror';
import {
  CaseSensitive,
  ChevronDown,
  ChevronUp,
  GripHorizontal,
  Regex,
  Replace,
  ReplaceAll,
  Search,
  WholeWord,
  X,
} from 'lucide-react';
import {
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { DarkModeContext } from '../../themes';

export interface CodeEditorDiagnostic {
  from: number;
  to: number;
  line: number;
  col: number;
  message: string;
  shortMessage?: string;
}

export interface CodeEditorHandle {
  insertText: (text: string) => void;
  openFindReplace: (withReplace?: boolean) => void;
  focus: () => void;
  jumpToPosition: (pos: number) => void;
}

interface CodeEditorProps {
  readingKey?: string;
  findRequest?: { nonce: number; query?: string; replace?: boolean } | null;
  value: string;
  extension?: string;
  wordWrap?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  diagnostics?: CodeEditorDiagnostic[];
  onChange?: (next: string) => void;
}

interface MatchRange {
  from: number;
  to: number;
}

interface SearchHighlightState {
  matches: MatchRange[];
  activeIndex: number;
}

// Share the Markdown palette. CodeMirror's fallback highlighter assumes a light canvas.
const syntaxColors = syntaxHighlighting(HighlightStyle.define([
  { tag: [tags.keyword, tags.bool], class: 'hljs-keyword' },
  { tag: [tags.literal, tags.inserted], class: 'hljs-string' },
  { tag: [tags.number, tags.escape, tags.color], class: 'hljs-number' },
  { tag: [tags.propertyName, tags.labelName, tags.meta], class: 'hljs-attr' },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.macroName,
    tags.definition(tags.variableName), tags.function(tags.variableName)], class: 'hljs-title' },
  { tag: tags.comment, class: 'hljs-comment' },
  { tag: [tags.invalid, tags.deleted], color: 'var(--status-danger)' },
  { tag: [tags.link, tags.url], color: 'var(--accent)', textDecoration: 'underline' },
  { tag: tags.heading, color: 'var(--hljs-title)', fontWeight: 'bold' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
]));
const colorMode = new Compartment();

const setDiagnosticsEffect = StateEffect.define<CodeEditorDiagnostic[]>();
const setSearchHighlightsEffect = StateEffect.define<SearchHighlightState>();

const diagnosticsField = StateField.define<CodeEditorDiagnostic[]>({
  create: () => [],
  update(diags, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setDiagnosticsEffect)) {
        return effect.value;
      }
    }
    return diags;
  },
});

const diagnosticDecorations = EditorView.decorations.compute([diagnosticsField], (state) => {
  const diags = state.field(diagnosticsField);
  if (diags.length === 0) return Decoration.none;

  const docLen = state.doc.length;
  const lineStarts = new Set<number>();
  const marks: Array<{ from: number; to: number }> = [];

  for (const d of diags) {
    const safeFrom = Math.max(0, Math.min(d.from, docLen));
    const safeTo = Math.max(safeFrom, Math.min(d.to, docLen));
    const lineInfo = state.doc.lineAt(safeFrom);
    lineStarts.add(lineInfo.from);
    if (safeTo > safeFrom) {
      marks.push({ from: safeFrom, to: safeTo });
    }
  }

  // RangeSetBuilder requires decorations sorted by `from` (and line decos before marks at same pos)
  const items: Array<{ from: number; to: number; deco: Decoration; order: number }> = [];
  for (const lineFrom of lineStarts) {
    items.push({
      from: lineFrom,
      to: lineFrom,
      deco: Decoration.line({ class: 'pl-cm-error-line' }),
      order: 0,
    });
  }
  for (const m of marks) {
    items.push({
      from: m.from,
      to: m.to,
      deco: Decoration.mark({ class: 'pl-cm-error-mark' }),
      order: 1,
    });
  }
  items.sort((a, b) => a.from - b.from || a.order - b.order || a.to - b.to);

  const builder = new RangeSetBuilder<Decoration>();
  for (const item of items) {
    builder.add(item.from, item.to, item.deco);
  }
  return builder.finish();
});

const diagnosticHoverTooltip = hoverTooltip((view, pos) => {
  const diags = view.state.field(diagnosticsField, false);
  if (!diags || diags.length === 0) return null;

  const hoverLine = view.state.doc.lineAt(pos).number;
  const matched = diags.find((d) => (pos >= d.from && pos <= d.to) || d.line === hoverLine);
  if (!matched) return null;

  return {
    pos: Math.max(0, Math.min(matched.from, view.state.doc.length)),
    end: Math.max(0, Math.min(matched.to, view.state.doc.length)),
    above: true,
    create() {
      const dom = document.createElement('div');
      dom.className = 'pl-cm-diag-tooltip';

      const head = document.createElement('div');
      head.className = 'pl-cm-diag-tooltip-head';
      head.textContent = `第 ${matched.line} 行，第 ${matched.col} 列 · 语法异常`;
      dom.appendChild(head);

      if (matched.shortMessage) {
        const summary = document.createElement('div');
        summary.className = 'pl-cm-diag-tooltip-summary';
        summary.textContent = matched.shortMessage;
        dom.appendChild(summary);
      }

      if (matched.message && matched.message !== matched.shortMessage) {
        const detail = document.createElement('div');
        detail.className = 'pl-cm-diag-tooltip-detail';
        detail.textContent = matched.message;
        dom.appendChild(detail);
      }

      return { dom };
    },
  };
});

const searchHighlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setSearchHighlightsEffect)) {
        const { matches, activeIndex } = effect.value;
        if (matches.length === 0) return Decoration.none;
        const docLen = tr.state.doc.length;
        const builder = new RangeSetBuilder<Decoration>();
        for (let i = 0; i < matches.length; i++) {
          const from = Math.max(0, Math.min(matches[i].from, docLen));
          const to = Math.max(from, Math.min(matches[i].to, docLen));
          if (to > from) {
            builder.add(
              from,
              to,
              Decoration.mark({
                class: i === activeIndex ? 'pl-cm-search-match is-active' : 'pl-cm-search-match',
              })
            );
          }
        }
        return builder.finish();
      }
    }
    return tr.docChanged ? deco.map(tr.changes) : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function getLanguageExtension(ext?: string): Extension | null {
  switch ((ext || '').toLowerCase()) {
    case 'js':
    case 'mjs':
    case 'cjs':
      return javascript();
    case 'jsx':
      return javascript({ jsx: true });
    case 'ts':
    case 'mts':
    case 'cts':
      return javascript({ typescript: true });
    case 'tsx':
      return javascript({ typescript: true, jsx: true });
    case 'py':
    case 'pyw':
      return python();
    case 'html':
    case 'htm':
    case 'xhtml':
    case 'vue':
    case 'svelte':
      return html();
    case 'css':
    case 'scss':
    case 'less':
      return css();
    case 'json':
    case 'jsonc':
    case 'geojson':
      return json();
    case 'md':
    case 'markdown':
    case 'mdx':
      return markdown();
    case 'rs':
      return rust();
    case 'xml':
    case 'svg':
    case 'plist':
      return xml();
    case 'yaml':
    case 'yml':
      return yaml();
    case 'sql':
      return sql();
    case 'c':
    case 'h':
    case 'cpp':
    case 'cc':
    case 'hpp':
      return cpp();
    case 'java':
    case 'kt':
      return java();
    default:
      return null;
  }
}

const MAX_SEARCH_MATCHES = 5000;

function computeMatches(
  state: EditorState,
  findText: string,
  caseSensitive: boolean,
  wholeWord: boolean,
  regexp: boolean,
  limit = MAX_SEARCH_MATCHES
): { matches: MatchRange[]; regexError: boolean } {
  if (!findText) return { matches: [], regexError: false };
  const query = new SearchQuery({
    search: findText,
    caseSensitive,
    wholeWord,
    regexp,
    literal: !regexp,
  });
  if (!query.valid) {
    return { matches: [], regexError: regexp };
  }
  const matches: MatchRange[] = [];
  const cursor = query.getCursor(state);
  let step = cursor.next();
  while (!step.done && matches.length < limit) {
    if (step.value.to > step.value.from) {
      matches.push({ from: step.value.from, to: step.value.to });
    }
    step = cursor.next();
  }
  return { matches, regexError: false };
}

function buildReplacementText(
  matchedText: string,
  findText: string,
  replaceText: string,
  caseSensitive: boolean,
  regexp: boolean
): string {
  if (!regexp) return replaceText;
  try {
    const re = new RegExp(findText, caseSensitive ? '' : 'i');
    return matchedText.replace(re, replaceText);
  } catch {
    return replaceText;
  }
}

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  { value, readingKey, findRequest, extension, wordWrap = true, readOnly = false, placeholder, diagnostics, onChange },
  ref
) {
  const isDark = useContext(DarkModeContext);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  const onChangeRef = useRef(onChange);
  const isSyncingExternalRef = useRef(false);

  // Floating Find & Replace popup state
  const [searchOpen, setSearchOpen] = useState(false);
  const [showReplace, setShowReplace] = useState(true);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regexp, setRegexp] = useState(false);
  const [matches, setMatches] = useState<MatchRange[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(-1);
  const [regexError, setRegexError] = useState(false);
  const [replaceNotice, setReplaceNotice] = useState('');
  const [docTick, setDocTick] = useState(0);

  // Draggable offset for the floating popup
  const [popupOffset, setPopupOffset] = useState({ x: 0, y: 0 });
  const dragStateRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const openPopup = useCallback((withReplace = true) => {
    const view = viewRef.current;
    if (view) {
      const sel = view.state.selection.main;
      if (!sel.empty && sel.to - sel.from <= 160) {
        const selected = view.state.sliceDoc(sel.from, sel.to);
        if (!selected.includes('\n')) {
          setFindText(selected);
        }
      }
    }
    setShowReplace(withReplace);
    setReplaceNotice('');
    setSearchOpen(true);
    requestAnimationFrame(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
  }, []);

  const closePopup = useCallback(() => {
    setSearchOpen(false);
    setReplaceNotice('');
    setPopupOffset({ x: 0, y: 0 });
    const view = viewRef.current;
    if (view) {
      view.dispatch({
        effects: setSearchHighlightsEffect.of({ matches: [], activeIndex: -1 }),
      });
      view.focus();
    }
  }, []);

  const openPopupRef = useRef(openPopup);
  const closePopupRef = useRef(closePopup);
  const searchOpenRef = useRef(searchOpen);
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
    openPopupRef.current = openPopup;
    closePopupRef.current = closePopup;
    searchOpenRef.current = searchOpen;
  }, [onChange, openPopup, closePopup, searchOpen]);

  useImperativeHandle(
    ref,
    () => ({
      openFindReplace: (withReplace = true) => {
        openPopup(withReplace);
      },
      insertText: (text) => {
        const view = viewRef.current;
        if (!view || view.state.readOnly) return;
        view.dispatch(view.state.replaceSelection(text));
        view.focus();
      },
      focus: () => {
        viewRef.current?.focus();
      },
      jumpToPosition: (pos: number) => {
        const view = viewRef.current;
        if (!view) return;
        const clamped = Math.max(0, Math.min(pos, view.state.doc.length));
        view.dispatch({
          selection: { anchor: clamped },
          effects: EditorView.scrollIntoView(clamped, { y: 'center' }),
        });
        view.focus();
      },
    }),
    [openPopup]
  );

  // Mount / recreate CodeMirror instance
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const extensions: Extension[] = [
      basicSetup,
      syntaxColors,
      colorMode.of(EditorView.darkTheme.of(isDark)),
      diagnosticsField,
      diagnosticDecorations,
      diagnosticHoverTooltip,
      searchHighlightField,
      Prec.highest(
        keymap.of([
          {
            key: 'Mod-f',
            run: () => {
              openPopupRef.current(true);
              return true;
            },
          },
          {
            key: 'Mod-h',
            run: () => {
              openPopupRef.current(true);
              requestAnimationFrame(() => replaceInputRef.current?.focus());
              return true;
            },
          },
          {
            key: 'Escape',
            run: () => {
              if (searchOpenRef.current) {
                closePopupRef.current();
                return true;
              }
              return false;
            },
          },
        ])
      ),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          if (searchOpenRef.current) setDocTick((n) => n + 1);
          if (!isSyncingExternalRef.current && onChangeRef.current) {
            onChangeRef.current(update.state.doc.toString());
          }
        }
      }),
    ];

    if (wordWrap) {
      extensions.push(EditorView.lineWrapping);
    }

    if (readOnly) {
      extensions.push(EditorState.readOnly.of(true));
    }

    if (placeholder) {
      extensions.push(cmPlaceholder(placeholder));
    }

    const lang = getLanguageExtension(extension);
    if (lang) {
      extensions.push(lang);
    }

    const state = EditorState.create({
      doc: value,
      extensions,
    });

    const view = new EditorView({
      state,
      parent: host,
    });

    viewRef.current = view;
    const key = readingKey && 'pl_code_position:' + readingKey;
    let frame = 0;
    if (key) {
      try {
        const pos = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (pos && Number.isInteger(pos.cursor)) {
          view.dispatch({ selection: { anchor: Math.max(0, Math.min(pos.cursor, view.state.doc.length)) } });
          frame = requestAnimationFrame(() => { view.scrollDOM.scrollTop = pos.top; });
        }
      } catch { /* Older position format */ }
    }
    const remember = () => {
      if (!key) return;
      try {
        localStorage.setItem(key, JSON.stringify({ cursor: view.state.selection.main.head, top: view.scrollDOM.scrollTop }));
      } catch { /* Draft storage has priority. */ }
    };
    window.addEventListener('pagehide', remember);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pagehide', remember);
      remember();
      view.destroy();
      viewRef.current = null;
    };
    // Recreate editor when language, wrap, placeholder, or readonly mode changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extension, wordWrap, readOnly, placeholder, readingKey]);

  useEffect(() => {
    if (!findRequest) return;
    const frame = requestAnimationFrame(() => {
      openPopup(!!findRequest.replace);
      if (findRequest.query !== undefined) {
        setRegexp(false);
        setWholeWord(false);
        setCaseSensitive(false);
        setFindText(findRequest.query);
        const view = viewRef.current;
        if (view) {
          const pos = view.state.doc.toString().toLowerCase().indexOf(findRequest.query.toLowerCase());
          if (pos >= 0) view.dispatch({
            selection: { anchor: pos, head: pos + findRequest.query.length },
            effects: EditorView.scrollIntoView(pos, { y: 'center' }),
          });
        }
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [findRequest, openPopup]);

  // Reconfigure built-in panels and tooltips without recreating the editor or losing undo history.
  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.facet(EditorView.darkTheme) !== isDark) {
      view.dispatch({ effects: colorMode.reconfigure(EditorView.darkTheme.of(isDark)) });
    }
  }, [isDark]);

  // Keep doc synced when external value changes (without falsely marking file dirty)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      isSyncingExternalRef.current = true;
      try {
        view.dispatch({
          changes: { from: 0, to: current.length, insert: value },
        });
      } finally {
        isSyncingExternalRef.current = false;
      }
    }
  }, [value]);

  // Push inline diagnostics into CodeMirror state (zero layout shift!)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: setDiagnosticsEffect.of(diagnostics ?? []),
    });
  }, [diagnostics, extension, wordWrap, readOnly, placeholder]);

  // Recompute search matches & highlight decorations whenever query or doc changes
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    if (!searchOpen) return;
    if (!findText) {
      setMatches([]);
      setActiveMatchIdx(-1);
      setRegexError(false);
      view.dispatch({
        effects: setSearchHighlightsEffect.of({ matches: [], activeIndex: -1 }),
      });
      return;
    }

    const { matches: found, regexError: isBadRegex } = computeMatches(
      view.state,
      findText,
      caseSensitive,
      wholeWord,
      regexp
    );
    setMatches(found);
    setRegexError(isBadRegex);

    if (found.length === 0) {
      setActiveMatchIdx(-1);
      view.dispatch({
        effects: setSearchHighlightsEffect.of({ matches: [], activeIndex: -1 }),
      });
      return;
    }

    const cursorPos = view.state.selection.main.from;
    let nextIdx = found.findIndex((m) => m.from >= cursorPos);
    if (nextIdx === -1) nextIdx = 0;

    setActiveMatchIdx(nextIdx);
    view.dispatch({
      effects: setSearchHighlightsEffect.of({ matches: found, activeIndex: nextIdx }),
    });
  }, [searchOpen, findText, caseSensitive, wholeWord, regexp, docTick, value]);

  const navigateMatch = useCallback(
    (delta: 1 | -1) => {
      const view = viewRef.current;
      if (!view || matches.length === 0) return;

      const base = activeMatchIdx < 0 ? (delta > 0 ? -1 : 0) : activeMatchIdx;
      const nextIdx = (base + delta + matches.length) % matches.length;
      const target = matches[nextIdx];

      setActiveMatchIdx(nextIdx);
      setReplaceNotice('');
      view.dispatch({
        selection: { anchor: target.from, head: target.to },
        effects: [
          setSearchHighlightsEffect.of({ matches, activeIndex: nextIdx }),
          EditorView.scrollIntoView(target.from, { y: 'center' }),
        ],
      });
    },
    [matches, activeMatchIdx]
  );

  const handleReplaceCurrent = useCallback(() => {
    const view = viewRef.current;
    if (!view || readOnly || matches.length === 0) return;

    const idx = activeMatchIdx >= 0 && activeMatchIdx < matches.length ? activeMatchIdx : 0;
    const target = matches[idx];
    const matchedStr = view.state.sliceDoc(target.from, target.to);
    const replacement = buildReplacementText(
      matchedStr,
      findText,
      replaceText,
      caseSensitive,
      regexp
    );

    view.dispatch({
      changes: { from: target.from, to: target.to, insert: replacement },
      selection: { anchor: target.from + replacement.length },
      effects: EditorView.scrollIntoView(target.from + replacement.length, { y: 'center' }),
    });
    setReplaceNotice('已替换 1 处');
  }, [readOnly, matches, activeMatchIdx, findText, replaceText, caseSensitive, regexp]);

  const handleReplaceAll = useCallback(() => {
    const view = viewRef.current;
    if (!view || readOnly || matches.length === 0) return;

    // Only decorations are capped. A replacement must cover the complete document.
    const all = computeMatches(view.state, findText, caseSensitive, wholeWord, regexp, Infinity).matches;
    const changes = all.map((m) => {
      const matchedStr = view.state.sliceDoc(m.from, m.to);
      return {
        from: m.from,
        to: m.to,
        insert: buildReplacementText(matchedStr, findText, replaceText, caseSensitive, regexp),
      };
    });

    const count = changes.length;
    view.dispatch({ changes });
    setReplaceNotice(`已全局替换 ${count} 处`);
  }, [readOnly, matches, findText, replaceText, caseSensitive, wholeWord, regexp]);

  // Drag handlers for moving the floating Find & Replace mini-popup
  const handleHeaderMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    dragStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: popupOffset.x,
      origY: popupOffset.y,
    };

    const onMove = (ev: MouseEvent) => {
      if (!dragStateRef.current) return;
      const dx = ev.clientX - dragStateRef.current.startX;
      const dy = ev.clientY - dragStateRef.current.startY;
      setPopupOffset({
        x: dragStateRef.current.origX + dx,
        y: dragStateRef.current.origY + dy,
      });
    };

    const onUp = () => {
      dragStateRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div ref={wrapperRef} className="pl-cm-wrapper">
      <div ref={hostRef} className="pl-cm-host" />

      {searchOpen && (
        <div
          className="pl-find-popup"
          role="dialog"
          aria-label="查找与替换"
          style={{ transform: `translate(${popupOffset.x}px, ${popupOffset.y}px)` }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              closePopup();
            }
          }}
        >
          <div
            className="pl-find-popup-header"
            onMouseDown={handleHeaderMouseDown}
            title="按住拖动弹窗位置"
          >
            <div className="pl-find-popup-title">
              <GripHorizontal size={13} style={{ opacity: 0.5 }} />
              <Search size={12} />
              <span>查找与替换</span>
            </div>

            <div className="pl-find-popup-meta">
              {regexError ? (
                <span className="pl-find-count is-error">正则无效</span>
              ) : findText ? (
                <span className={`pl-find-count ${matches.length === 0 ? 'is-empty' : ''}`}>
                  {matches.length > 0
                    ? `${activeMatchIdx + 1} / ${matches.length}${matches.length >= MAX_SEARCH_MATCHES ? '+' : ''}`
                    : '无匹配'}
                </span>
              ) : null}

              <button
                type="button"
                className="pl-find-icon-btn"
                onClick={closePopup}
                title="关闭 (Esc)"
                aria-label="关闭查找替换"
              >
                <X size={13} />
              </button>
            </div>
          </div>

          <div className="pl-find-popup-body">
            {/* Find Row */}
            <div className="pl-find-row">
              <div className="pl-find-input-box">
                <input
                  ref={findInputRef}
                  type="text"
                  className="pl-find-input"
                  placeholder="查找内容…"
                  value={findText}
                  onChange={(e) => {
                    setFindText(e.target.value);
                    setReplaceNotice('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      navigateMatch(e.shiftKey ? -1 : 1);
                    }
                  }}
                />
                <div className="pl-find-toggles">
                  <button
                    type="button"
                    className={`pl-find-toggle ${caseSensitive ? 'is-active' : ''}`}
                    onClick={() => setCaseSensitive((v) => !v)}
                    title="区分大小写"
                    aria-label="区分大小写"
                  >
                    <CaseSensitive size={13} />
                  </button>
                  <button
                    type="button"
                    className={`pl-find-toggle ${wholeWord ? 'is-active' : ''}`}
                    onClick={() => setWholeWord((v) => !v)}
                    title="全词匹配"
                    aria-label="全词匹配"
                  >
                    <WholeWord size={13} />
                  </button>
                  <button
                    type="button"
                    className={`pl-find-toggle ${regexp ? 'is-active' : ''}`}
                    onClick={() => setRegexp((v) => !v)}
                    title="正则表达式"
                    aria-label="正则表达式"
                  >
                    <Regex size={13} />
                  </button>
                </div>
              </div>

              <button
                type="button"
                className="pl-find-nav-btn"
                onClick={() => navigateMatch(-1)}
                disabled={matches.length === 0}
                title="上一个 (Shift+Enter)"
                aria-label="上一个匹配"
              >
                <ChevronUp size={14} />
              </button>
              <button
                type="button"
                className="pl-find-nav-btn"
                onClick={() => navigateMatch(1)}
                disabled={matches.length === 0}
                title="下一个 (Enter)"
                aria-label="下一个匹配"
              >
                <ChevronDown size={14} />
              </button>
            </div>

            {/* Replace Row */}
            {!readOnly && showReplace && (
              <div className="pl-find-row">
                <div className="pl-find-input-box">
                  <input
                    ref={replaceInputRef}
                    type="text"
                    className="pl-find-input"
                    placeholder="替换为…"
                    value={replaceText}
                    onChange={(e) => {
                      setReplaceText(e.target.value);
                      setReplaceNotice('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (e.metaKey || e.ctrlKey) {
                          handleReplaceAll();
                        } else {
                          handleReplaceCurrent();
                        }
                      }
                    }}
                  />
                </div>

                <button
                  type="button"
                  className="pl-find-action-btn"
                  onClick={handleReplaceCurrent}
                  disabled={matches.length === 0}
                  title="替换当前匹配 (Enter)"
                >
                  <Replace size={12} />
                  替换
                </button>
                <button
                  type="button"
                  className="pl-find-action-btn is-primary"
                  onClick={handleReplaceAll}
                  disabled={matches.length === 0}
                  title="全局替换全部匹配 (Ctrl+Enter)"
                >
                  <ReplaceAll size={12} />
                  全部
                </button>
              </div>
            )}

            {replaceNotice && <div className="pl-find-notice">{replaceNotice}</div>}
          </div>
        </div>
      )}
    </div>
  );
});
