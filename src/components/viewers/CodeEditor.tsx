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
import { openSearchPanel } from '@codemirror/search';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, placeholder as cmPlaceholder } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

export interface CodeEditorHandle {
  openFindReplace: () => void;
  focus: () => void;
}

interface CodeEditorProps {
  value: string;
  extension?: string;
  wordWrap?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  onChange?: (next: string) => void;
}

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

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  { value, extension, wordWrap = true, readOnly = false, placeholder, onChange },
  ref
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const isSyncingExternalRef = useRef(false);
  onChangeRef.current = onChange;

  useImperativeHandle(
    ref,
    () => ({
      openFindReplace: () => {
        const view = viewRef.current;
        if (!view) return;
        view.focus();
        openSearchPanel(view);
      },
      focus: () => {
        viewRef.current?.focus();
      },
    }),
    []
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const extensions: Extension[] = [
      basicSetup,
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !isSyncingExternalRef.current && onChangeRef.current) {
          onChangeRef.current(update.state.doc.toString());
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

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Recreate editor when language, wrap, placeholder, or readonly mode changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extension, wordWrap, readOnly, placeholder]);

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

  return <div ref={hostRef} className="pl-cm-host" />;
});
