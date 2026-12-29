import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Command,
  Copy,
  CopyPlus,
  Download,
  ExternalLink,
  FileCode2,
  FileEdit,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Focus,
  Folder,
  FolderOpen,
  ListTree,
  Merge,
  Moon,
  MoveHorizontal,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Presentation,
  Printer,
  RefreshCw,
  Rows2,
  Save,
  Settings,
  Sun,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CommandPalette, type PaletteAction } from './components/CommandPalette';
import { ContextMenu, type ContextMenuItem } from './components/ContextMenu';
import { NewFileModal } from './components/NewFileModal';
import { RenameModal } from './components/RenameModal';
import { SettingsModal } from './components/SettingsModal';
import { ThemePicker } from './components/ThemePicker';
import { UpdateModal } from './components/UpdateModal';
import { ViewerErrorBoundary } from './components/ViewerErrorBoundary';
import { BrandMark } from './components/BrandMark';
import { MarkdownEditor } from './components/viewers/MarkdownEditor';
import { decodeBase64ToBytes } from './data/binarySamples';
import { SAMPLE_FILES, WELCOME_MARKDOWN } from './data/sampleDocs';
import {
  isTauriRuntime,
  openLocalFiles,
  openLocalFolder,
  readBrowserFile,
  readTauriDirByPath,
  readTauriFileByPath,
  renameLocalFile,
  saveDocumentFile,
  triggerBlobDownload,
} from './services/fileService';
import {
  APP_VERSION,
  checkForAppUpdate,
  getCurrentAppVersion,
  type AppUpdateCheckResult,
} from './services/updaterService';
import { DarkModeContext, THEMES } from './themes';
import type {
  DocumentFormat,
  DocumentStats,
  FontFamilyMode,
  OutlineItem,
  PaperlightDocument,
  SampleFileDescriptor,
  WorkspaceFileEntry,
} from './types/document';
import { createNewDocumentByType } from './utils/fileTemplates';
import {
  detectDocumentFormat,
  getFileExtension,
  getFormatBadge,
  getFormatDisplayLabel,
  isBinaryFormat,
} from './utils/formatDetector';
import { buildExportHtml, markdownToHtml } from './utils/markdownCodec';
import {
  computeTabInsertSlot,
  hydrateTransferredDocument,
  insertOrMergeDocAt,
  reorderTabs,
  serializeDocumentForTransfer,
  shouldDetachTab,
  type PendingTransfer,
  type TabDragHoverEvent,
  type TabHoverTarget,
  type WindowSummary,
} from './utils/tabTransfer';

// Keep the welcome editor available immediately. Load other formats on first use.
const DocxViewer = lazy(() =>
  import('./components/viewers/DocxViewer').then((m) => ({ default: m.DocxViewer }))
);
const EpubViewer = lazy(() =>
  import('./components/viewers/EpubViewer').then((m) => ({ default: m.EpubViewer }))
);
const HtmlViewer = lazy(() =>
  import('./components/viewers/HtmlViewer').then((m) => ({ default: m.HtmlViewer }))
);
const PdfViewer = lazy(() =>
  import('./components/viewers/PdfViewer').then((m) => ({ default: m.PdfViewer }))
);
const PresentationViewer = lazy(() =>
  import('./components/viewers/PresentationViewer').then((m) => ({ default: m.PresentationViewer }))
);
const SpreadsheetViewer = lazy(() =>
  import('./components/viewers/SpreadsheetViewer').then((m) => ({ default: m.SpreadsheetViewer }))
);
const StructuredDataViewer = lazy(() =>
  import('./components/viewers/StructuredDataViewer').then((m) => ({ default: m.StructuredDataViewer }))
);
const TextCodeViewer = lazy(() =>
  import('./components/viewers/TextCodeViewer').then((m) => ({ default: m.TextCodeViewer }))
);

interface PersistedDocEntry {
  kind: 'path' | 'sample' | 'memory';
  id: string;
  path?: string;
  sampleId?: string;
  name?: string;
  extension?: string;
  format?: DocumentFormat;
  textContent?: string;
  isDirty?: boolean;
}

interface PersistedSession {
  docs: PersistedDocEntry[];
  activeDocId: string | null;
  folderPath?: string | null;
}

const SESSION_STORAGE_KEY = 'pl_session_v1';

interface ActiveTabDrag {
  docId: string;
  docName: string;
  docBadge: string;
  pointerX: number;
  pointerY: number;
  mode: 'reorder' | 'detach' | 'merge';
  insertSlot: number | null;
  targetWindowLabel: string | null;
  canDetach: boolean;
}

interface IncomingTabHover {
  docName: string;
  docBadge: string;
  insertSlot: number | null;
}

async function loadSampleDocumentById(sampleId: string): Promise<PaperlightDocument | null> {
  if (sampleId === 'sample:welcome.md') {
    return {
      id: 'sample:welcome.md',
      name: '欢迎使用 Paperlight.md',
      extension: 'md',
      format: 'markdown',
      textContent: WELCOME_MARKDOWN,
      isDirty: false,
      isSample: true,
      lastModified: Date.now(),
    };
  }
  const sample = SAMPLE_FILES.find((s) => s.id === sampleId);
  if (!sample) return null;
  if (sample.inlineText !== undefined) {
    return {
      id: sample.id,
      name: sample.name,
      extension: sample.extension,
      format: sample.format,
      textContent: sample.inlineText,
      isDirty: false,
      isSample: true,
      lastModified: Date.now(),
    };
  }
  if (sample.inlineBase64 !== undefined) {
    return {
      id: sample.id,
      name: sample.name,
      extension: sample.extension,
      format: sample.format,
      binaryContent: decodeBase64ToBytes(sample.inlineBase64),
      isDirty: false,
      isSample: true,
      lastModified: Date.now(),
    };
  }
  if (sample.inlineBytes !== undefined) {
    return {
      id: sample.id,
      name: sample.name,
      extension: sample.extension,
      format: sample.format,
      binaryContent: sample.inlineBytes(),
      isDirty: false,
      isSample: true,
      lastModified: Date.now(),
    };
  }
  if (sample.url) {
    const resp = await fetch(sample.url);
    if (!resp.ok) throw new Error(`示例文件加载失败 (${resp.status})`);
    if (isBinaryFormat(sample.format, sample.extension)) {
      const buf = await resp.arrayBuffer();
      return {
        id: sample.id,
        name: sample.name,
        extension: sample.extension,
        format: sample.format,
        binaryContent: new Uint8Array(buf),
        isDirty: false,
        isSample: true,
        lastModified: Date.now(),
      };
    }
    const txt = await resp.text();
    return {
      id: sample.id,
      name: sample.name,
      extension: sample.extension,
      format: sample.format,
      textContent: txt,
      isDirty: false,
      isSample: true,
      lastModified: Date.now(),
    };
  }
  return null;
}

function FormatIcon({ format, size = 14 }: { format: DocumentFormat; size?: number }) {
  switch (format) {
    case 'presentation':
      return <Presentation size={size} />;
    case 'spreadsheet':
      return <FileSpreadsheet size={size} />;
    case 'epub':
      return <BookOpen size={size} />;
    case 'code':
    case 'json':
    case 'yaml':
    case 'html':
      return <FileCode2 size={size} />;
    default:
      return <FileText size={size} />;
  }
}

export default function App() {
  const isDetachedWindow = useMemo(
    () =>
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('detached') === '1',
    []
  );
  const [isPrimaryWindow, setIsPrimaryWindow] = useState(!isDetachedWindow);

  const [docs, setDocs] = useState<PaperlightDocument[]>(() =>
    isDetachedWindow
      ? []
      : [
          {
            id: 'sample:welcome.md',
            name: '欢迎使用 Paperlight.md',
            extension: 'md',
            format: 'markdown',
            textContent: WELCOME_MARKDOWN,
            isDirty: false,
            isSample: true,
            lastModified: Date.now(),
          },
        ]
  );
  const [activeDocId, setActiveDocId] = useState<string | null>(
    isDetachedWindow ? null : 'sample:welcome.md'
  );

  // UI state
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<'files' | 'outline'>('files');
  const [theme, setTheme] = useState(
    () => THEMES.find((item) => item.id === document.documentElement.dataset.theme) ?? THEMES[0]
  );
  const [fontMode, setFontMode] = useState<FontFamilyMode>(
    () => (localStorage.getItem('pl_font') as FontFamilyMode) || 'sans'
  );
  const [fontSize, setFontSize] = useState<number>(() => {
    const saved = Number(localStorage.getItem('pl_fontsize'));
    return saved >= 13 && saved <= 22 ? saved : 16;
  });
  const [sourceMode, setSourceMode] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [typewriterMode, setTypewriterMode] = useState(false);
  const [tabLayout, setTabLayout] = useState<'scroll' | 'wrap'>(() =>
    localStorage.getItem('pl_tab_layout') === 'wrap' ? 'wrap' : 'scroll'
  );
  const [restoreSession, setRestoreSession] = useState<boolean>(
    () => localStorage.getItem('pl_restore_session') !== 'false'
  );
  const [showSamples, setShowSamples] = useState<boolean>(
    () => localStorage.getItem('pl_show_samples') !== 'false'
  );
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const isTauri = isTauriRuntime();

  // Popovers & Modals
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newFileModalOpen, setNewFileModalOpen] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{
    kind: 'doc' | 'folderEntry';
    docId?: string;
    path?: string;
    currentName: string;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    open: boolean;
    x: number;
    y: number;
    items: ContextMenuItem[];
  }>({ open: false, x: 0, y: 0, items: [] });

  const [appVersion, setAppVersion] = useState(APP_VERSION);
  const [updateResult, setUpdateResult] = useState<AppUpdateCheckResult | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [tabDrag, setTabDrag] = useState<ActiveTabDrag | null>(null);
  const [incomingDragHover, setIncomingDragHover] = useState<IncomingTabHover | null>(null);

  // Active document metadata
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [stats, setStats] = useState<DocumentStats>({ label: 'Markdown' });
  const [scrollTarget, setScrollTarget] = useState<{
    id?: string;
    index?: number;
    nonce: number;
  } | null>(null);

  // Tauri folder tree (optional)
  const [folderRoot, setFolderRoot] = useState<string | null>(null);
  const [folderPath, setFolderPath] = useState<string | null>(null);
  const [folderEntries, setFolderEntries] = useState<WorkspaceFileEntry[]>([]);
  const [folderCollapsed, setFolderCollapsed] = useState(false);
  const [openedCollapsed, setOpenedCollapsed] = useState(false);
  const [samplesCollapsed, setSamplesCollapsed] = useState<boolean>(
    () => localStorage.getItem('pl_samples_collapsed') === 'true'
  );
  const [expandedSubdirs, setExpandedSubdirs] = useState<Record<string, WorkspaceFileEntry[]>>({});

  const dragCounterRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const headerRef = useRef<HTMLElement>(null);
  const tabsStripRef = useRef<HTMLDivElement>(null);
  const tabsMultirowRef = useRef<HTMLDivElement>(null);
  const docsRef = useRef(docs);
  const activeDocIdRef = useRef(activeDocId);
  useEffect(() => {
    docsRef.current = docs;
    activeDocIdRef.current = activeDocId;
  }, [docs, activeDocId]);
  const suppressTabClickRef = useRef(false);
  const incomingDropSlotRef = useRef<number | null>(null);
  const [sessionReady, setSessionReady] = useState(false);

  const activeDoc = useMemo(
    () => docs.find((d) => d.id === activeDocId) || null,
    [docs, activeDocId]
  );

  useEffect(() => {
    if (!activeDoc) {
      setStats({ label: '就绪' });
      setOutline([]);
      return;
    }
    setStats({ label: getFormatDisplayLabel(activeDoc.format, activeDoc.extension) });
  }, [activeDoc?.id, activeDoc?.format, activeDoc?.extension]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  // Prevent raw WebView2 browser context menu ("Reload / Inspect") on non-editable app chrome
  useEffect(() => {
    const onGlobalContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const isEditableOrSelectable = target.closest(
        'input, textarea, [contenteditable="true"], .ProseMirror, .cm-editor, .pl-prose'
      );
      if (!isEditableOrSelectable) {
        e.preventDefault();
      }
    };
    window.addEventListener('contextmenu', onGlobalContextMenu);
    return () => window.removeEventListener('contextmenu', onGlobalContextMenu);
  }, []);

  useEffect(() => {
    localStorage.setItem('pl_restore_session', String(restoreSession));
  }, [restoreSession]);

  useEffect(() => {
    localStorage.setItem('pl_show_samples', String(showSamples));
  }, [showSamples]);

  useEffect(() => {
    localStorage.setItem('pl_samples_collapsed', String(samplesCollapsed));
  }, [samplesCollapsed]);

  // Sync primary-window ownership from Rust (e.g. if main closes while detached windows remain)
  useEffect(() => {
    if (!isTauri) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const [{ invoke }, { listen }] = await Promise.all([
          import('@tauri-apps/api/core'),
          import('@tauri-apps/api/event'),
        ]);
        if (cancelled) return;
        const primary = await invoke<boolean>('is_primary_window');
        if (!cancelled) setIsPrimaryWindow(primary);
        const stop = await listen<boolean>('window-primary-changed', ({ payload }) => {
          if (!cancelled) setIsPrimaryWindow(Boolean(payload));
        });
        if (cancelled) stop();
        else unlisten = stop;
      } catch {
        // Ignore outside desktop runtime
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [isTauri]);

  // Keep appearance preferences in sync across multiple Paperlight windows
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'pl_theme' && e.newValue) {
        const nextTheme = THEMES.find((item) => item.id === e.newValue);
        if (nextTheme) setTheme(nextTheme);
      } else if (e.key === 'pl_font' && (e.newValue === 'sans' || e.newValue === 'serif' || e.newValue === 'mono')) {
        setFontMode(e.newValue);
      } else if (e.key === 'pl_fontsize' && e.newValue) {
        const size = Number(e.newValue);
        if (size >= 13 && size <= 22) setFontSize(size);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Restore last opened session on startup/reload (primary window) or hydrate
  // the transferred tab (detached window) so detached windows only show their own tab.
  useEffect(() => {
    let cancelled = false;
    if (isDetachedWindow) {
      if (!isTauri) {
        setSessionReady(true);
        return;
      }
      (async () => {
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          const pending = await invoke<PendingTransfer[]>('take_transferred_docs');
          const hydrated: PaperlightDocument[] = [];
          for (const item of pending) {
            try {
              const doc = await hydrateTransferredDocument(item.doc, {
                readFileByPath: readTauriFileByPath,
                loadSampleById: loadSampleDocumentById,
              });
              hydrated.push(doc);
            } catch {
              // Skip unreadable transfer
            }
          }
          if (!cancelled && hydrated.length > 0) {
            setDocs(hydrated);
            setActiveDocId(hydrated[hydrated.length - 1].id);
          }
        } catch {
          // Ignore transfer fetch errors
        } finally {
          if (!cancelled) setSessionReady(true);
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    if (!restoreSession) {
      setSessionReady(true);
      return;
    }
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      setSessionReady(true);
      return;
    }
    (async () => {
      try {
        const saved = JSON.parse(raw) as PersistedSession;
        const restored: PaperlightDocument[] = [];
        for (const entry of saved.docs || []) {
          if (entry.kind === 'path' && entry.path && isTauri) {
            try {
              const doc = await readTauriFileByPath(entry.path);
              restored.push(doc);
            } catch {
              // File moved or deleted on disk; skip gracefully
            }
          } else if (entry.kind === 'sample' && entry.sampleId) {
            const sampleDoc = await loadSampleDocumentById(entry.sampleId).catch(() => null);
            if (sampleDoc) {
              restored.push(sampleDoc);
            }
          } else if (entry.kind === 'memory' && entry.name && entry.textContent !== undefined) {
            const ext = entry.extension || getFileExtension(entry.name);
            restored.push({
              id: entry.id,
              name: entry.name,
              extension: ext,
              format: entry.format || detectDocumentFormat(entry.name),
              textContent: entry.textContent,
              isDirty: Boolean(entry.isDirty),
              lastModified: Date.now(),
            });
          }
        }

        if (!cancelled && restored.length > 0) {
          setDocs(restored);
          const validActive =
            saved.activeDocId && restored.some((d) => d.id === saved.activeDocId)
              ? saved.activeDocId
              : restored[0].id;
          setActiveDocId(validActive);
        }

        if (!cancelled && saved.folderPath && isTauri) {
          try {
            const dirRes = await readTauriDirByPath(saved.folderPath);
            if (!cancelled) {
              setFolderRoot(dirRes.rootName);
              setFolderPath(dirRes.rootPath);
              setFolderEntries(dirRes.entries);
            }
          } catch {
            // Folder removed; ignore
          }
        }
      } catch {
        // Corrupted session JSON; ignore
      } finally {
        if (!cancelled) {
          setSessionReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isDetachedWindow, isTauri, restoreSession]);

  // Fade over the restored workspace, without keeping a ready app waiting.
  useEffect(() => {
    if (!sessionReady) return;
    const launch = document.getElementById('pl-launch');
    if (!launch) return;
    const frame = requestAnimationFrame(() => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        launch.remove();
        return;
      }
      launch.style.pointerEvents = 'none';
      launch.setAttribute('aria-hidden', 'true');
      const fade = launch.animate({ opacity: [1, 0] }, {
        duration: 240,
        easing: 'ease-out',
        fill: 'forwards',
      });
      fade.onfinish = () => launch.remove();
    });
    return () => cancelAnimationFrame(frame);
  }, [sessionReady]);

  // Persist open session automatically whenever tabs or folder change
  // (only after hydration completes and only from the primary window)
  useEffect(() => {
    if (!sessionReady || !isPrimaryWindow) return;
    if (!restoreSession) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      return;
    }
    const entries: PersistedDocEntry[] = [];
    for (const d of docs) {
      if (d.path) {
        entries.push({ kind: 'path', id: d.id, path: d.path, name: d.name });
      } else if (d.isSample) {
        entries.push({ kind: 'sample', id: d.id, sampleId: d.id });
      } else if (d.textContent !== undefined && d.textContent.length <= 400_000) {
        entries.push({
          kind: 'memory',
          id: d.id,
          name: d.name,
          extension: d.extension,
          format: d.format,
          textContent: d.textContent,
          isDirty: d.isDirty,
        });
      }
    }
    const payload: PersistedSession = {
      docs: entries,
      activeDocId,
      folderPath,
    };
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [docs, activeDocId, folderPath, restoreSession, sessionReady, isPrimaryWindow]);

  // Keep the document palette in sync with the viewer context before paint.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme.id;
    root.dataset.mode = theme.mode;
    localStorage.setItem('pl_theme', theme.id);
  }, [theme]);

  useEffect(() => {
    if (isTauri) {
      import('@tauri-apps/api/window')
        .then(({ getCurrentWindow }) => getCurrentWindow().setTheme(theme.mode))
        .catch(() => {});
    }
  }, [theme.mode, isTauri]);

  useEffect(() => {
    localStorage.setItem('pl_tab_layout', tabLayout);
  }, [tabLayout]);

  // Track Tauri maximized state for custom titlebar icon
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    import('@tauri-apps/api/window')
      .then(async ({ getCurrentWindow }) => {
        const win = getCurrentWindow();
        setIsMaximized(await win.isMaximized());
        unlisten = await win.onResized(async () => {
          setIsMaximized(await win.isMaximized());
        });
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, [isTauri]);

  const handleWinMinimize = useCallback(() => {
    if (!isTauri) return;
    import('@tauri-apps/api/window')
      .then(({ getCurrentWindow }) => getCurrentWindow().minimize())
      .catch(() => {});
  }, [isTauri]);

  const handleWinToggleMaximize = useCallback(() => {
    if (!isTauri) return;
    import('@tauri-apps/api/window')
      .then(({ getCurrentWindow }) => getCurrentWindow().toggleMaximize())
      .catch(() => {});
  }, [isTauri]);

  const handleWinClose = useCallback(() => {
    if (!isTauri) return;
    import('@tauri-apps/api/window')
      .then(({ getCurrentWindow }) => getCurrentWindow().close())
      .catch(() => {});
  }, [isTauri]);

  const updateTabScrollState = useCallback(() => {
    const el = tabsStripRef.current;
    if (!el || tabLayout !== 'scroll') {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, [tabLayout]);

  const scrollTabsBy = useCallback((delta: number) => {
    const el = tabsStripRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  }, []);

  // Enable smooth horizontal mouse-wheel scrolling + resize overflow detection on tab strip
  useEffect(() => {
    const el = tabsStripRef.current;
    if (!el || tabLayout !== 'scroll') {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    updateTabScrollState();

    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };

    const ro = new ResizeObserver(updateTabScrollState);
    ro.observe(el);
    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', updateTabScrollState);

    return () => {
      ro.disconnect();
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', updateTabScrollState);
    };
  }, [tabLayout, docs.length, sidebarOpen, updateTabScrollState]);

  // Keep active tab smoothly scrolled into view in single-row mode
  useEffect(() => {
    if (tabLayout !== 'scroll' || !activeDocId) return;
    const raf = requestAnimationFrame(() => {
      const activeEl = tabsStripRef.current?.querySelector<HTMLElement>('.pl-tab.is-active');
      if (activeEl) {
        activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      }
      updateTabScrollState();
    });
    return () => cancelAnimationFrame(raf);
  }, [activeDocId, tabLayout, docs.length, updateTabScrollState]);

  useEffect(() => {
    document.documentElement.setAttribute('data-font', fontMode);
    localStorage.setItem('pl_font', fontMode);
  }, [fontMode]);

  useEffect(() => {
    document.documentElement.style.setProperty('--doc-font-size', `${fontSize}px`);
    localStorage.setItem('pl_fontsize', String(fontSize));
  }, [fontSize]);

  // Close popovers on outside click
  useEffect(() => {
    const close = () => {
      setAppearanceOpen(false);
      setExportOpen(false);
    };
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  // Load current version & silently check for desktop updates on startup (primary window only)
  useEffect(() => {
    getCurrentAppVersion().then(setAppVersion).catch(() => {});
    if (!isTauri || isDetachedWindow) return;
    const timer = window.setTimeout(() => {
      checkForAppUpdate()
        .then((res) => {
          setUpdateResult(res);
          if (res.available && res.latestVersion) {
            notify(`发现新版本 v${res.latestVersion}，点击右下角版本号即可一键更新`);
          }
        })
        .catch(() => {});
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [notify, isTauri, isDetachedWindow]);

  // Keep Rust window manager aware of this window's active document and tab count
  useEffect(() => {
    if (!isTauri || !sessionReady) return;
    import('@tauri-apps/api/core')
      .then(({ invoke }) =>
        invoke('update_window_meta', {
          activeDocName: activeDoc?.name ?? null,
          docCount: docs.length,
        })
      )
      .catch(() => {});
  }, [isTauri, sessionReady, activeDoc?.name, docs.length]);

  const openOrFocusDocs = useCallback((incoming: PaperlightDocument[]) => {
    if (incoming.length === 0) return;
    setDocs((prev) => {
      const next = [...prev];
      for (const item of incoming) {
        const idx = next.findIndex((d) => d.id === item.id);
        if (idx >= 0) {
          if (!next[idx].isDirty) next[idx] = item;
        } else {
          next.push(item);
        }
      }
      return next;
    });
    setActiveDocId(incoming[incoming.length - 1].id);
  }, []);

  const getActiveTabBarEl = useCallback(() => {
    return tabLayout === 'wrap' ? tabsMultirowRef.current : tabsStripRef.current;
  }, [tabLayout]);

  const getTabRects = useCallback((container: HTMLElement | null) => {
    if (!container) return [];
    return Array.from(container.querySelectorAll<HTMLElement>('.pl-tab')).map((el) =>
      el.getBoundingClientRect()
    );
  }, []);

  const removeDocAfterTransfer = useCallback(
    (docId: string, closeIfEmpty: boolean) => {
      setDocs((prev) => {
        const idx = prev.findIndex((d) => d.id === docId);
        if (idx < 0) return prev;
        const next = prev.filter((d) => d.id !== docId);
        if (activeDocIdRef.current === docId) {
          const fallback = next[Math.min(idx, next.length - 1)] || null;
          setActiveDocId(fallback ? fallback.id : null);
        }
        if (closeIfEmpty && next.length === 0 && isTauri) {
          import('@tauri-apps/api/window')
            .then(({ getCurrentWindow }) => getCurrentWindow().close())
            .catch(() => {});
        }
        return next;
      });
    },
    [isTauri]
  );

  const handleDetachDocToNewWindow = useCallback(
    async (docId: string, dropAtCursor: boolean) => {
      if (!isTauri) return;
      const doc = docsRef.current.find((d) => d.id === docId);
      if (!doc) return;
      if (docsRef.current.length <= 1) {
        notify('当前窗口只有 1 份文档，无需单独拆出');
        return;
      }
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const payload = serializeDocumentForTransfer(doc);
        await invoke<string>('detach_tab_to_new_window', {
          doc: payload,
          dropAtCursor,
        });
        removeDocAfterTransfer(docId, false);
      } catch (err) {
        notify(err instanceof Error ? err.message : '无法将标签页拆出到新窗口');
      }
    },
    [isTauri, notify, removeDocAfterTransfer]
  );

  const handleTransferDocToWindow = useCallback(
    async (docId: string, targetLabel: string, insertIndex?: number | null) => {
      if (!isTauri) return false;
      const doc = docsRef.current.find((d) => d.id === docId);
      if (!doc) return false;
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const payload = serializeDocumentForTransfer(doc);
        const transferred = await invoke<boolean>('transfer_tab_to_window', {
          targetLabel,
          doc: payload,
          insertIndex: insertIndex ?? null,
        });
        if (transferred) {
          removeDocAfterTransfer(docId, true);
        }
        return transferred;
      } catch (err) {
        notify(err instanceof Error ? err.message : '无法将标签页合并到目标窗口');
        return false;
      }
    },
    [isTauri, notify, removeDocAfterTransfer]
  );

  const handleTabPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, doc: PaperlightDocument) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement).closest('.pl-tab-close')) return;

      const sourceEl = e.currentTarget;
      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startY = e.clientY;
      const docId = doc.id;
      const docName = doc.name;
      const docBadge = getFormatBadge(doc.format, doc.extension);

      let started = false;
      let cleanedUp = false;
      let hoverInFlight = false;
      let lastHoverCheck = 0;
      let latestHoverTarget: TabHoverTarget | null = null;
      let latestInsertSlot: number | null = null;
      let latestDetachZone = false;
      let tauriInvoke: typeof import('@tauri-apps/api/core').invoke | null = null;

      if (isTauri) {
        import('@tauri-apps/api/core')
          .then(({ invoke }) => {
            tauriInvoke = invoke;
          })
          .catch(() => {});
      }

      const updateVisualDrag = (clientX: number, clientY: number) => {
        const tabBarEl = getActiveTabBarEl();
        const tabBarRect =
          tabBarEl?.getBoundingClientRect() ?? headerRef.current?.getBoundingClientRect();
        const canDetach = docsRef.current.length > 1;
        const inDetachZone =
          isTauri && tabBarRect
            ? shouldDetachTab(clientX, clientY, tabBarRect, {
                width: window.innerWidth,
                height: window.innerHeight,
              })
            : false;
        latestDetachZone = inDetachZone;

        // Smooth horizontal edge auto-scroll in single-row mode
        if (tabLayout === 'scroll' && tabsStripRef.current && !inDetachZone) {
          const strip = tabsStripRef.current;
          const rect = strip.getBoundingClientRect();
          if (clientX < rect.left + 28) {
            strip.scrollLeft -= 10;
          } else if (clientX > rect.right - 28) {
            strip.scrollLeft += 10;
          }
        }

        const slot =
          !inDetachZone && !latestHoverTarget
            ? computeTabInsertSlot(clientX, clientY, getTabRects(tabBarEl))
            : null;
        latestInsertSlot = slot;

        const mode: ActiveTabDrag['mode'] = latestHoverTarget
          ? 'merge'
          : inDetachZone
            ? 'detach'
            : 'reorder';

        setTabDrag({
          docId,
          docName,
          docBadge,
          pointerX: clientX,
          pointerY: clientY,
          mode,
          insertSlot: slot,
          targetWindowLabel: latestHoverTarget?.label ?? null,
          canDetach,
        });
      };

      const pollHoverTarget = (clientX: number, clientY: number) => {
        if (!isTauri || !tauriInvoke || hoverInFlight) return;
        const now = performance.now();
        if (now - lastHoverCheck < 36) return;
        lastHoverCheck = now;
        hoverInFlight = true;
        tauriInvoke<TabHoverTarget | null>('update_tab_drag_hover', {
          docName,
          docBadge,
        })
          .then((target) => {
            if (cleanedUp) return;
            latestHoverTarget = target;
            updateVisualDrag(clientX, clientY);
          })
          .catch(() => {})
          .finally(() => {
            hoverInFlight = false;
          });
      };

      const cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('keydown', onKeyDown);
        document.body.classList.remove('pl-is-tab-dragging');
        try {
          if (sourceEl.hasPointerCapture(pointerId)) {
            sourceEl.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore release errors if element unmounted
        }
        setTabDrag(null);
      };

      const clearHoverOnBackend = () => {
        if (!isTauri) return;
        if (tauriInvoke) {
          void tauriInvoke('clear_tab_drag_hover').catch(() => {});
        } else {
          import('@tauri-apps/api/core')
            .then(({ invoke }) => invoke('clear_tab_drag_hover'))
            .catch(() => {});
        }
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        if (!started) {
          if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 6) {
            return;
          }
          started = true;
          suppressTabClickRef.current = true;
          document.body.classList.add('pl-is-tab-dragging');
          try {
            sourceEl.setPointerCapture(pointerId);
          } catch {
            // Pointer capture may fail in synthetic events
          }
        }
        updateVisualDrag(moveEvent.clientX, moveEvent.clientY);
        pollHoverTarget(moveEvent.clientX, moveEvent.clientY);
      };

      const onPointerCancel = (cancelEvent: PointerEvent) => {
        if (cancelEvent.pointerId !== pointerId) return;
        cleanup();
        clearHoverOnBackend();
        window.setTimeout(() => {
          suppressTabClickRef.current = false;
        }, 0);
      };

      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === 'Escape') {
          cleanup();
          clearHoverOnBackend();
          window.setTimeout(() => {
            suppressTabClickRef.current = false;
          }, 0);
        }
      };

      const onPointerUp = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== pointerId) return;
        const wasStarted = started;
        const finalX = upEvent.clientX;
        const finalY = upEvent.clientY;
        const tabBarEl = getActiveTabBarEl();
        const tabBarRect =
          tabBarEl?.getBoundingClientRect() ?? headerRef.current?.getBoundingClientRect();
        const finalDetachZone =
          isTauri && tabBarRect
            ? shouldDetachTab(finalX, finalY, tabBarRect, {
                width: window.innerWidth,
                height: window.innerHeight,
              })
            : latestDetachZone;
        const finalSlot = !finalDetachZone
          ? computeTabInsertSlot(finalX, finalY, getTabRects(tabBarEl))
          : latestInsertSlot;

        cleanup();

        if (!wasStarted) {
          return;
        }

        window.setTimeout(() => {
          suppressTabClickRef.current = false;
        }, 0);

        void (async () => {
          try {
            let target = latestHoverTarget;
            if (isTauri) {
              const invokeFn = tauriInvoke ?? (await import('@tauri-apps/api/core')).invoke;
              target = await invokeFn<TabHoverTarget | null>('update_tab_drag_hover', {
                docName,
                docBadge,
              }).catch(() => target);
            }

            if (target && isTauri) {
              await handleTransferDocToWindow(docId, target.label, null);
              return;
            }

            if (isTauri && finalDetachZone) {
              if (docsRef.current.length > 1) {
                await handleDetachDocToNewWindow(docId, true);
              }
              return;
            }

            if (finalSlot !== null) {
              setDocs((prev) => {
                const fromIndex = prev.findIndex((d) => d.id === docId);
                return reorderTabs(prev, fromIndex, finalSlot);
              });
            }
          } finally {
            clearHoverOnBackend();
          }
        })();
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('keydown', onKeyDown);
    },
    [
      getActiveTabBarEl,
      getTabRects,
      handleDetachDocToNewWindow,
      handleTransferDocToWindow,
      isTauri,
      tabLayout,
    ]
  );

  // The native WebView handles file drops itself. Wait for session restoration
  // before opening paths passed by the OS so the requested tab stays active.
  useEffect(() => {
    if (!isTauri || !sessionReady) return;
    let cancelled = false;
    const listeners: Array<() => void> = [];
    const subscribe = (unlisten: () => void) => {
      if (cancelled) unlisten();
      else listeners.push(unlisten);
    };
    const openPaths = async (paths: string[]) => {
      if (cancelled || !paths.length) return;
      const results = await Promise.allSettled(paths.map(readTauriFileByPath));
      if (cancelled) return;
      const opened = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      openOrFocusDocs(opened);
      const failed = paths.length - opened.length;
      if (failed) notify(`${failed} 个文件无法读取，请检查文件是否存在或有权限访问`);
    };
    const listenForEvents = async () => {
      const [{ invoke }, { listen }, { getCurrentWebview }] = await Promise.all([
        import('@tauri-apps/api/core'),
        import('@tauri-apps/api/event'),
        import('@tauri-apps/api/webview'),
      ]);
      if (cancelled) return;
      const openPending = () =>
        invoke<string[]>('take_open_files')
          .then(openPaths)
          .catch(() => notify('无法获取系统传入的文件路径'));
      subscribe(await listen('open-files', openPending));
      if (cancelled) return;
      void openPending();

      const receivePendingTransfers = async () => {
        try {
          const transfers = await invoke<PendingTransfer[]>('take_transferred_docs');
          if (cancelled || !transfers.length) return;
          const fallbackSlot = incomingDropSlotRef.current;
          incomingDropSlotRef.current = null;
          setIncomingDragHover(null);
          for (const item of transfers) {
            try {
              const doc = await hydrateTransferredDocument(item.doc, {
                readFileByPath: readTauriFileByPath,
                loadSampleById: loadSampleDocumentById,
              });
              if (cancelled) return;
              const slot = item.insertIndex ?? fallbackSlot;
              setDocs((prev) => insertOrMergeDocAt(prev, doc, slot));
              setActiveDocId(doc.id);
            } catch {
              notify(`无法接收拖入的文档：${item.doc.name}`);
            }
          }
        } catch {
          // Ignore transfer fetch errors
        }
      };
      subscribe(await listen('pending-transfers-updated', receivePendingTransfers));
      if (cancelled) return;
      void receivePendingTransfers();

      subscribe(
        await listen<TabDragHoverEvent>('tab-drag-hover', ({ payload }) => {
          if (cancelled) return;
          if (!payload.active) {
            incomingDropSlotRef.current = null;
            setIncomingDragHover(null);
            return;
          }
          const headerRect = headerRef.current?.getBoundingClientRect();
          const tabBarEl = getActiveTabBarEl();
          let insertSlot: number | null = null;
          if (
            headerRect &&
            payload.relX !== undefined &&
            payload.relY !== undefined &&
            payload.relY <= headerRect.bottom + 28
          ) {
            insertSlot = computeTabInsertSlot(payload.relX, payload.relY, getTabRects(tabBarEl));
          }
          incomingDropSlotRef.current = insertSlot;
          setIncomingDragHover({
            docName: payload.docName || '文档',
            docBadge: payload.docBadge || '',
            insertSlot,
          });
        })
      );
      if (cancelled) return;

      subscribe(
        await getCurrentWebview().onDragDropEvent(({ payload }) => {
          if (cancelled || payload.type === 'over') return;
          setIsDragging(payload.type === 'enter');
          if (payload.type === 'drop') void openPaths(payload.paths);
        })
      );
    };
    void listenForEvents().catch(() => notify('无法监听桌面文件打开事件'));
    return () => {
      cancelled = true;
      for (const unlisten of listeners) unlisten();
    };
  }, [isTauri, sessionReady, openOrFocusDocs, notify, getActiveTabBarEl, getTabRects]);

  const handleCreateByType = useCallback(
    async (extOrFilename: string) => {
      try {
        const newDoc = await createNewDocumentByType(extOrFilename, docs);
        openOrFocusDocs([newDoc]);
        if (newDoc.format === 'markdown') {
          setSourceMode(false);
        }
        notify(`已新建 ${newDoc.name}`);
      } catch (err) {
        notify(err instanceof Error ? err.message : '新建文档失败');
      }
    },
    [docs, openOrFocusDocs, notify]
  );

  const handleOpenFiles = useCallback(async () => {
    try {
      const opened = await openLocalFiles();
      if (opened.length > 0) {
        openOrFocusDocs(opened);
        notify(`已打开 ${opened.length} 个文档`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '打开文件失败');
    }
  }, [openOrFocusDocs, notify]);

  const handleOpenFolder = useCallback(async () => {
    if (!isTauriRuntime()) {
      notify('文件夹树仅在桌面端支持，浏览器模式下请点击“打开文件”或直接拖拽文档');
      return;
    }
    try {
      const res = await openLocalFolder();
      if (res) {
        setFolderRoot(res.rootName);
        setFolderPath(res.rootPath);
        setFolderEntries(res.entries);
        setExpandedSubdirs({});
        setFolderCollapsed(false);
        setSidebarOpen(true);
        setSidebarTab('files');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '打开文件夹失败');
    }
  }, [notify]);

  const handleCloseFolder = useCallback(() => {
    setFolderRoot(null);
    setFolderPath(null);
    setFolderEntries([]);
    setExpandedSubdirs({});
  }, []);

  const handleRefreshFolder = useCallback(async () => {
    if (!folderPath || !isTauri) return;
    try {
      const res = await readTauriDirByPath(folderPath);
      setFolderRoot(res.rootName);
      setFolderEntries(res.entries);
      // Refresh currently expanded subdirectories too
      const expandedKeys = Object.keys(expandedSubdirs);
      if (expandedKeys.length > 0) {
        const nextExpanded: Record<string, WorkspaceFileEntry[]> = {};
        for (const dirPath of expandedKeys) {
          try {
            const sub = await readTauriDirByPath(dirPath);
            nextExpanded[dirPath] = sub.entries;
          } catch {
            // Subdirectory removed
          }
        }
        setExpandedSubdirs(nextExpanded);
      }
      notify('已刷新目录文件列表');
    } catch (err) {
      notify(err instanceof Error ? err.message : '刷新目录失败');
    }
  }, [folderPath, expandedSubdirs, isTauri, notify]);

  const handleToggleSubdir = useCallback(
    async (dirPath: string) => {
      if (expandedSubdirs[dirPath]) {
        setExpandedSubdirs((prev) => {
          const next = { ...prev };
          delete next[dirPath];
          return next;
        });
        return;
      }
      try {
        const res = await readTauriDirByPath(dirPath);
        setExpandedSubdirs((prev) => ({ ...prev, [dirPath]: res.entries }));
      } catch (err) {
        notify(err instanceof Error ? err.message : '读取子目录失败');
      }
    },
    [expandedSubdirs, notify]
  );

  const handleOpenSample = useCallback(
    async (sample: SampleFileDescriptor) => {
      const existing = docs.find((d) => d.id === sample.id);
      if (existing) {
        setActiveDocId(existing.id);
        return;
      }

      try {
        if (sample.inlineText !== undefined) {
          openOrFocusDocs([
            {
              id: sample.id,
              name: sample.name,
              extension: sample.extension,
              format: sample.format,
              textContent: sample.inlineText,
              isDirty: false,
              isSample: true,
              lastModified: Date.now(),
            },
          ]);
          return;
        }

        if (sample.inlineBase64 !== undefined) {
          openOrFocusDocs([
            {
              id: sample.id,
              name: sample.name,
              extension: sample.extension,
              format: sample.format,
              binaryContent: decodeBase64ToBytes(sample.inlineBase64),
              isDirty: false,
              isSample: true,
              lastModified: Date.now(),
            },
          ]);
          return;
        }

        if (sample.inlineBytes !== undefined) {
          openOrFocusDocs([
            {
              id: sample.id,
              name: sample.name,
              extension: sample.extension,
              format: sample.format,
              binaryContent: sample.inlineBytes(),
              isDirty: false,
              isSample: true,
              lastModified: Date.now(),
            },
          ]);
          return;
        }

        if (sample.url) {
          const resp = await fetch(sample.url);
          if (!resp.ok) throw new Error(`示例文件加载失败 (${resp.status})`);
          if (isBinaryFormat(sample.format, sample.extension)) {
            const buf = await resp.arrayBuffer();
            openOrFocusDocs([
              {
                id: sample.id,
                name: sample.name,
                extension: sample.extension,
                format: sample.format,
                binaryContent: new Uint8Array(buf),
                isDirty: false,
                isSample: true,
                lastModified: Date.now(),
              },
            ]);
          } else {
            const txt = await resp.text();
            openOrFocusDocs([
              {
                id: sample.id,
                name: sample.name,
                extension: sample.extension,
                format: sample.format,
                textContent: txt,
                isDirty: false,
                isSample: true,
                lastModified: Date.now(),
              },
            ]);
          }
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : '无法加载示例文档');
      }
    },
    [docs, openOrFocusDocs, notify]
  );

  const handleSaveDoc = useCallback(
    async (targetDoc: PaperlightDocument, forceDialog = false) => {
      if (targetDoc.textContent === undefined && targetDoc.binaryContent === undefined) return;
      try {
        const res = await saveDocumentFile(targetDoc, { forceDialog });
        const nextExt = getFileExtension(res.savedName);
        const nextFormat = detectDocumentFormat(res.savedName);
        setDocs((prev) =>
          prev.map((d) =>
            d.id === targetDoc.id
              ? {
                  ...d,
                  name: res.savedName,
                  path: res.savedPath || d.path,
                  extension: nextExt,
                  format: nextFormat,
                  isSample: false,
                  isDirty: false,
                }
              : d
          )
        );
        notify(forceDialog ? `已另存为 ${res.savedName}` : `已保存 ${res.savedName}`);
      } catch (err) {
        if (err instanceof Error && err.message === 'CANCELLED') return;
        notify(err instanceof Error ? err.message : '保存失败');
      }
    },
    [notify]
  );

  const handleSaveCurrent = useCallback(async () => {
    if (!activeDoc) return;
    await handleSaveDoc(activeDoc, false);
  }, [activeDoc, handleSaveDoc]);

  const handleDuplicateDoc = useCallback(
    (doc: PaperlightDocument) => {
      const dotIdx = doc.name.lastIndexOf('.');
      const stem = dotIdx > 0 ? doc.name.slice(0, dotIdx) : doc.name;
      const suffix = dotIdx > 0 ? doc.name.slice(dotIdx) : '';
      const copyName = `${stem} (副本)${suffix}`;
      const cloned: PaperlightDocument = {
        ...doc,
        id: `copy:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
        name: copyName,
        path: undefined,
        isSample: false,
        isDirty: true,
        binaryContent: doc.binaryContent ? new Uint8Array(doc.binaryContent) : undefined,
        lastModified: Date.now(),
      };
      openOrFocusDocs([cloned]);
      notify(`已创建副本 ${copyName}`);
    },
    [openOrFocusDocs, notify]
  );

  const handleReloadDocFromDisk = useCallback(
    async (doc: PaperlightDocument) => {
      if (!doc.path || !isTauri) {
        notify('仅磁盘本地文件支持重新加载');
        return;
      }
      try {
        const fresh = await readTauriFileByPath(doc.path);
        setDocs((prev) =>
          prev.map((d) => (d.id === doc.id ? { ...fresh, id: doc.id } : d))
        );
        notify(`已从磁盘重新加载 ${doc.name}`);
      } catch (err) {
        notify(err instanceof Error ? err.message : '重新加载失败');
      }
    },
    [isTauri, notify]
  );

  const handleReloadAllDiskDocs = useCallback(async () => {
    if (!isTauri) {
      notify('浏览器模式下无需重新加载磁盘文件');
      return;
    }
    let count = 0;
    const updated = await Promise.all(
      docs.map(async (d) => {
        if (!d.path) return d;
        try {
          const fresh = await readTauriFileByPath(d.path);
          count += 1;
          return { ...fresh, id: d.id };
        } catch {
          return d;
        }
      })
    );
    setDocs(updated);
    if (folderPath) {
      await handleRefreshFolder();
    }
    notify(count > 0 ? `已从磁盘刷新 ${count} 个本地文件` : '当前没有需要刷新的磁盘文件');
  }, [docs, folderPath, handleRefreshFolder, isTauri, notify]);

  const handleRenameConfirm = useCallback(
    async (nextName: string) => {
      if (!renameTarget) return;
      const target = renameTarget;
      setRenameTarget(null);
      if (nextName === target.currentName) return;

      try {
        if (target.kind === 'folderEntry' && target.path && isTauri) {
          const newPath = await renameLocalFile(target.path, nextName);
          const nextExt = getFileExtension(nextName);
          const nextFormat = detectDocumentFormat(nextName);
          setDocs((prev) =>
            prev.map((d) =>
              d.path === target.path
                ? { ...d, name: nextName, path: newPath, extension: nextExt, format: nextFormat }
                : d
            )
          );
          await handleRefreshFolder();
          notify(`已重命名为 ${nextName}`);
          return;
        }

        if (target.kind === 'doc' && target.docId) {
          const existing = docs.find((d) => d.id === target.docId);
          if (!existing) return;
          let updatedPath = existing.path;
          if (existing.path && isTauri) {
            updatedPath = await renameLocalFile(existing.path, nextName);
          }
          const nextExt = getFileExtension(nextName);
          const nextFormat = detectDocumentFormat(nextName);
          setDocs((prev) =>
            prev.map((d) =>
              d.id === existing.id
                ? {
                    ...d,
                    name: nextName,
                    path: updatedPath,
                    extension: nextExt,
                    format: nextFormat,
                    isSample: false,
                    isDirty: updatedPath ? d.isDirty : true,
                  }
                : d
            )
          );
          if (existing.path && folderPath) {
            await handleRefreshFolder();
          }
          notify(`已重命名为 ${nextName}`);
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : '重命名失败');
      }
    },
    [renameTarget, docs, isTauri, folderPath, handleRefreshFolder, notify]
  );

  const handleExportHtml = useCallback(
    (targetDoc?: PaperlightDocument) => {
      const doc = targetDoc || activeDoc;
      if (!doc || doc.format !== 'markdown') return;
      const htmlBody = markdownToHtml(doc.textContent || '');
      const full = buildExportHtml(doc.name, htmlBody);
      triggerBlobDownload(
        new Blob([full], { type: 'text/html;charset=utf-8' }),
        doc.name.replace(/\.[^.]+$/, '') + '.html'
      );
      notify('已导出独立 HTML 文件');
    },
    [activeDoc, notify]
  );

  const handleCloseDoc = useCallback(
    (id: string) => {
      setDocs((prev) => {
        const idx = prev.findIndex((d) => d.id === id);
        const next = prev.filter((d) => d.id !== id);
        if (activeDocId === id) {
          const fallback = next[Math.min(idx, next.length - 1)] || null;
          setActiveDocId(fallback ? fallback.id : null);
        }
        return next;
      });
    },
    [activeDocId]
  );

  const handleCloseOthers = useCallback((keepId: string) => {
    setDocs((prev) => prev.filter((d) => d.id === keepId));
    setActiveDocId(keepId);
  }, []);

  const handleCloseAll = useCallback(() => {
    setDocs([]);
    setActiveDocId(null);
  }, []);

  const openDocContextMenu = useCallback(
    (e: React.MouseEvent, doc: PaperlightDocument) => {
      e.preventDefault();
      e.stopPropagation();
      const x = e.clientX;
      const y = e.clientY;

      const buildItems = (otherWindows: WindowSummary[]): ContextMenuItem[] => {
        const items: ContextMenuItem[] = [
          {
            id: 'ctx-rename',
            label: '重命名…',
            icon: <FileEdit size={14} />,
            onClick: () =>
              setRenameTarget({
                kind: 'doc',
                docId: doc.id,
                path: doc.path,
                currentName: doc.name,
              }),
          },
          {
            id: 'ctx-save',
            label: '保存',
            shortcut: 'Ctrl+S',
            icon: <Save size={14} />,
            disabled: doc.textContent === undefined && doc.binaryContent === undefined,
            onClick: () => handleSaveDoc(doc, false),
          },
          {
            id: 'ctx-save-as',
            label: '另存为…',
            icon: <Download size={14} />,
            disabled: doc.textContent === undefined && doc.binaryContent === undefined,
            onClick: () => handleSaveDoc(doc, true),
          },
          {
            id: 'ctx-duplicate',
            label: '创建副本',
            icon: <CopyPlus size={14} />,
            onClick: () => handleDuplicateDoc(doc),
          },
          {
            id: 'ctx-copy-path',
            label: doc.path ? '复制文件路径' : '复制文件名',
            icon: <Copy size={14} />,
            onClick: () => {
              navigator.clipboard?.writeText(doc.path || doc.name);
              notify(doc.path ? '已复制文件路径' : '已复制文件名');
            },
          },
        ];

        if (doc.path && isTauri) {
          items.push({
            id: 'ctx-reload',
            label: '从磁盘重新加载',
            icon: <RefreshCw size={14} />,
            onClick: () => handleReloadDocFromDisk(doc),
          });
        }

        if (doc.format === 'markdown') {
          items.push({
            id: 'ctx-export-html',
            label: '导出为独立 HTML',
            icon: <FileCode2 size={14} />,
            onClick: () => handleExportHtml(doc),
          });
        }

        if (isTauri) {
          items.push({ id: 'ctx-div-win', divider: true });
          items.push({
            id: 'ctx-detach-window',
            label: '移至新窗口',
            icon: <ExternalLink size={14} />,
            disabled: docs.length <= 1,
            onClick: () => {
              void handleDetachDocToNewWindow(doc.id, false);
            },
          });
          for (const win of otherWindows) {
            const summary = win.activeDocName
              ? win.docCount > 1
                ? `${win.activeDocName} 等 ${win.docCount} 份`
                : win.activeDocName
              : `${win.docCount} 份文档`;
            items.push({
              id: `ctx-merge-${win.label}`,
              label: `合并到窗口（${summary}）`,
              icon: <Merge size={14} />,
              onClick: () => {
                void handleTransferDocToWindow(doc.id, win.label, null);
              },
            });
          }
        }

        items.push(
          { id: 'ctx-div-1', divider: true },
          {
            id: 'ctx-close',
            label: '关闭此文档',
            icon: <X size={14} />,
            onClick: () => handleCloseDoc(doc.id),
          },
          {
            id: 'ctx-close-others',
            label: '关闭其他文档',
            disabled: docs.length <= 1,
            onClick: () => handleCloseOthers(doc.id),
          },
          {
            id: 'ctx-close-all',
            label: '关闭全部文档',
            danger: true,
            onClick: handleCloseAll,
          }
        );

        return items;
      };

      if (!isTauri) {
        setContextMenu({ open: true, x, y, items: buildItems([]) });
        return;
      }

      void import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke<WindowSummary[]>('list_other_windows'))
        .catch(() => [] as WindowSummary[])
        .then((otherWindows) => {
          setContextMenu({ open: true, x, y, items: buildItems(otherWindows) });
        });
    },
    [
      docs.length,
      handleCloseAll,
      handleCloseDoc,
      handleCloseOthers,
      handleDetachDocToNewWindow,
      handleDuplicateDoc,
      handleExportHtml,
      handleReloadDocFromDisk,
      handleSaveDoc,
      handleTransferDocToWindow,
      isTauri,
      notify,
    ]
  );

  const openFolderEntryContextMenu = useCallback(
    (e: React.MouseEvent, entry: WorkspaceFileEntry) => {
      e.preventDefault();
      e.stopPropagation();
      const items: ContextMenuItem[] = [
        {
          id: 'fctx-open',
          label: '打开文档',
          icon: <FolderOpen size={14} />,
          disabled: entry.isDir,
          onClick: async () => {
            try {
              const loaded = await readTauriFileByPath(entry.path);
              openOrFocusDocs([loaded]);
            } catch (err) {
              notify(err instanceof Error ? err.message : '读取文件失败');
            }
          },
        },
        {
          id: 'fctx-rename',
          label: '重命名…',
          icon: <FileEdit size={14} />,
          onClick: () =>
            setRenameTarget({
              kind: 'folderEntry',
              path: entry.path,
              currentName: entry.name,
            }),
        },
        {
          id: 'fctx-copy',
          label: '复制完整路径',
          icon: <Copy size={14} />,
          onClick: () => {
            navigator.clipboard?.writeText(entry.path);
            notify('已复制文件路径');
          },
        },
        { id: 'fctx-div', divider: true },
        {
          id: 'fctx-refresh',
          label: '刷新目录列表',
          icon: <RefreshCw size={14} />,
          onClick: handleRefreshFolder,
        },
      ];
      setContextMenu({ open: true, x: e.clientX, y: e.clientY, items });
    },
    [handleRefreshFolder, notify, openOrFocusDocs]
  );

  const openSidebarContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const items: ContextMenuItem[] = [
        {
          id: 'sctx-new',
          label: '新建文档…',
          icon: <FilePlus2 size={14} />,
          onClick: () => setNewFileModalOpen(true),
        },
        {
          id: 'sctx-open',
          label: '打开本地文件…',
          shortcut: 'Ctrl+O',
          icon: <FolderOpen size={14} />,
          onClick: handleOpenFiles,
        },
        ...(isTauri
          ? [
              {
                id: 'sctx-reload-disk',
                label: '刷新全部本地磁盘文档',
                icon: <RefreshCw size={14} />,
                onClick: handleReloadAllDiskDocs,
              } as ContextMenuItem,
            ]
          : []),
        { id: 'sctx-div', divider: true },
        {
          id: 'sctx-settings',
          label: '偏好设置…',
          shortcut: 'Ctrl+,',
          icon: <Settings size={14} />,
          onClick: () => setSettingsOpen(true),
        },
      ];
      setContextMenu({ open: true, x: e.clientX, y: e.clientY, items });
    },
    [handleOpenFiles, handleReloadAllDiskDocs, isTauri]
  );

  const handleUpdateText = useCallback((docId: string, nextText: string) => {
    setDocs((prev) =>
      prev.map((d) =>
        d.id === docId
          ? { ...d, textContent: nextText, isDirty: true, lastModified: Date.now() }
          : d
      )
    );
  }, []);

  const handleSyncSpreadsheetContent = useCallback(
    (docId: string, payload: { text?: string; binary?: Uint8Array; markDirty?: boolean }) => {
      setDocs((prev) =>
        prev.map((d) => {
          if (d.id !== docId) return d;
          return {
            ...d,
            textContent: payload.text !== undefined ? payload.text : d.textContent,
            binaryContent: payload.binary !== undefined ? payload.binary : d.binaryContent,
            isDirty: payload.markDirty ? true : d.isDirty,
            lastModified: Date.now(),
          };
        })
      );
    },
    []
  );

  const handleConvertToMarkdown = useCallback(
    (title: string, markdown: string) => {
      const converted: PaperlightDocument = {
        id: `converted:${Date.now()}`,
        name: title,
        extension: 'md',
        format: 'markdown',
        textContent: markdown,
        isDirty: true,
        lastModified: Date.now(),
      };
      openOrFocusDocs([converted]);
      setSourceMode(false);
      notify(`已转换为可编辑 Markdown：${title}`);
    },
    [openOrFocusDocs, notify]
  );

  // Global keyboard shortcuts (WPS Office compatible)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;

      // F12: Save As (classic WPS / Office shortcut)
      if (e.key === 'F12' && !mod && !e.altKey) {
        if (activeDoc) {
          e.preventDefault();
          handleSaveDoc(activeDoc, true);
        }
        return;
      }

      if (!mod) return;

      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === ',') {
        e.preventDefault();
        setSettingsOpen((v) => !v);
      } else if (key === 's' && e.shiftKey) {
        e.preventDefault();
        if (activeDoc) handleSaveDoc(activeDoc, true);
      } else if (key === 's') {
        e.preventDefault();
        handleSaveCurrent();
      } else if (key === 'o') {
        e.preventDefault();
        handleOpenFiles();
      } else if (key === 'n') {
        e.preventDefault();
        setNewFileModalOpen(true);
      } else if (key === 'w' || e.key === 'F4') {
        if (activeDocId) {
          e.preventDefault();
          handleCloseDoc(activeDocId);
        }
      } else if (e.key === 'Tab' && docs.length > 1) {
        e.preventDefault();
        const curIdx = docs.findIndex((d) => d.id === activeDocId);
        if (curIdx >= 0) {
          const nextIdx = e.shiftKey
            ? (curIdx - 1 + docs.length) % docs.length
            : (curIdx + 1) % docs.length;
          setActiveDocId(docs[nextIdx].id);
        }
      } else if (key === 'p') {
        e.preventDefault();
        window.print();
      } else if (e.key === '/') {
        if (activeDoc?.format === 'markdown') {
          e.preventDefault();
          setSourceMode((v) => !v);
        }
      } else if (e.key === '\\') {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDoc, activeDocId, docs, handleCloseDoc, handleOpenFiles, handleSaveCurrent, handleSaveDoc]);

  // Global drag & drop support
  const onDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current += 1;
    if (e.dataTransfer.types.includes('Files')) setIsDragging(true);
  };

  const onDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsDragging(false);
    }
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDragging(false);
    if (isTauri) return;
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;
    try {
      const loaded = await Promise.all(files.map(readBrowserFile));
      openOrFocusDocs(loaded);
      notify(`已打开 ${loaded.length} 个拖入文档`);
    } catch (err) {
      notify(err instanceof Error ? err.message : '读取拖入文件失败');
    }
  };

  const paletteActions = useMemo<PaletteAction[]>(() => {
    const base: PaletteAction[] = [
      {
        id: 'act-new',
        category: '文档',
        label: '新建文档（MD / PPTX / XLSX / CSV / JSON / 代码等）',
        shortcut: 'Ctrl+N',
        run: () => setNewFileModalOpen(true),
      },
      {
        id: 'act-open',
        category: '文档',
        label: '打开本地文件（MD / DOC / DOCX / WPS / ODT / RTF / PDF / PPT / XLSX / EPUB / 代码）',
        shortcut: 'Ctrl+O',
        run: handleOpenFiles,
      },
      {
        id: 'act-save',
        category: '文档',
        label: '保存当前文档',
        shortcut: 'Ctrl+S',
        run: handleSaveCurrent,
      },
      {
        id: 'act-save-as',
        category: '文档',
        label: '另存为当前文档',
        shortcut: 'F12',
        run: () => {
          if (activeDoc) handleSaveDoc(activeDoc, true);
        },
      },
      {
        id: 'act-close-tab',
        category: '文档',
        label: '关闭当前文档标签页',
        shortcut: 'Ctrl+W',
        run: () => {
          if (activeDocId) handleCloseDoc(activeDocId);
        },
      },
      {
        id: 'act-print',
        category: '文档',
        label: '打印 / 另存为 PDF',
        shortcut: 'Ctrl+P',
        run: () => window.print(),
      },
      {
        id: 'act-settings',
        category: '系统',
        label: '打开偏好设置与快捷键一览',
        shortcut: 'Ctrl+,',
        run: () => setSettingsOpen(true),
      },
      {
        id: 'act-source',
        category: '视图',
        label: sourceMode ? '切换到可视化编辑' : '切换到 Markdown 源码模式',
        shortcut: 'Ctrl+/',
        run: () => setSourceMode((v) => !v),
      },
      {
        id: 'act-sidebar',
        category: '视图',
        label: sidebarOpen ? '收起侧边栏' : '展开侧边栏',
        shortcut: 'Ctrl+\\',
        run: () => setSidebarOpen((v) => !v),
      },
      {
        id: 'act-focus',
        category: '写作',
        label: focusMode ? '关闭专注模式' : '开启专注模式（淡化非当前段落）',
        run: () => setFocusMode((v) => !v),
      },
      {
        id: 'act-typewriter',
        category: '写作',
        label: typewriterMode ? '关闭打字机模式' : '开启打字机模式（光标居中）',
        run: () => setTypewriterMode((v) => !v),
      },
      {
        id: 'act-tab-layout',
        category: '视图',
        label: tabLayout === 'scroll' ? '切换顶部标签栏为多行排列' : '切换顶部标签栏为单行左右滑动',
        run: () => setTabLayout((m) => (m === 'scroll' ? 'wrap' : 'scroll')),
      },
      {
        id: 'act-update',
        category: '系统',
        label: '检查软件更新（一键在线升级）',
        run: () => setUpdateModalOpen(true),
      },
      ...THEMES.map((t) => ({
        id: `theme-${t.id}`,
        category: '主题',
        label: `切换主题：${t.name}`,
        run: () => setTheme(t),
      })),
      ...SAMPLE_FILES.map((s) => ({
        id: `sample-${s.id}`,
        category: '示例',
        label: `打开示例：${s.name}`,
        run: () => handleOpenSample(s),
      })),
    ];
    return base;
  }, [
    activeDoc,
    activeDocId,
    handleCloseDoc,
    handleOpenFiles,
    handleSaveCurrent,
    handleSaveDoc,
    handleOpenSample,
    sourceMode,
    sidebarOpen,
    focusMode,
    typewriterMode,
    tabLayout,
  ]);

  const handleOutlineClick = (item: OutlineItem) => {
    setScrollTarget({ id: item.id, index: item.targetIndex, nonce: Date.now() });
  };

  const activeInsertSlot =
    incomingDragHover?.insertSlot !== undefined && incomingDragHover?.insertSlot !== null
      ? incomingDragHover.insertSlot
      : tabDrag?.mode === 'reorder'
        ? tabDrag.insertSlot
        : null;

  const renderTabItem = (doc: PaperlightDocument, index: number) => {
    const isActive = doc.id === activeDocId;
    const isDraggingSource = tabDrag?.docId === doc.id;
    const isDropBefore = activeInsertSlot === index && !isDraggingSource;
    const isDropAfter =
      activeInsertSlot === docs.length && index === docs.length - 1 && !isDraggingSource;
    return (
      <div
        key={doc.id}
        role="tab"
        aria-selected={isActive}
        className={`pl-tab ${isActive ? 'is-active' : ''} ${isDraggingSource ? 'is-dragging-source' : ''} ${isDropBefore ? 'is-drop-before' : ''} ${isDropAfter ? 'is-drop-after' : ''}`}
        onPointerDown={(e) => handleTabPointerDown(e, doc)}
        onClick={() => {
          if (suppressTabClickRef.current) {
            suppressTabClickRef.current = false;
            return;
          }
          setActiveDocId(doc.id);
        }}
        onContextMenu={(e) => openDocContextMenu(e, doc)}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            handleCloseDoc(doc.id);
          }
        }}
        title={doc.path || doc.name}
      >
        <span className="pl-tab-badge">{getFormatBadge(doc.format, doc.extension)}</span>
        <span className="pl-tab-name">{doc.name}</span>
        {doc.isDirty && <span className="pl-tab-dirty" title="有未保存更改" />}
        <button
          type="button"
          className="pl-tab-close"
          aria-label={`关闭 ${doc.name}`}
          onClick={(e) => {
            e.stopPropagation();
            handleCloseDoc(doc.id);
          }}
        >
          <X size={12} />
        </button>
      </div>
    );
  };

  const shell = (
    <div
      className={`pl-shell ${incomingDragHover ? 'is-tab-drop-target' : ''}`}
      onDragEnter={onDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* Integrated Themed Topbar (Frameless Desktop Titlebar + Tab Strip) */}
      <header ref={headerRef} className={`pl-topbar ${incomingDragHover ? 'is-tab-drop-target' : ''}`}>
        <div
          className={`pl-topbar-main ${isTauri ? 'is-tauri' : ''}`}
          data-tauri-drag-region
          onDoubleClick={(e) => {
            if (isTauri && (e.target as HTMLElement).hasAttribute('data-tauri-drag-region')) {
              handleWinToggleMaximize();
            }
          }}
        >
          <div className="pl-brand-group">
            <button
              type="button"
              className="pl-icon-btn"
              onClick={() => setSidebarOpen((v) => !v)}
              title="切换侧边栏 (Ctrl+\)"
            >
              {sidebarOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
            </button>

            <button
              type="button"
              className={`pl-icon-btn ${settingsOpen ? 'is-active' : ''}`}
              onClick={() => setSettingsOpen(true)}
              title="偏好设置 (Ctrl+,)"
              aria-label="偏好设置"
            >
              <Settings size={15} />
            </button>

            <button
              type="button"
              className="pl-logo-btn"
              onClick={() => setActiveDocId(null)}
              title="返回欢迎主页"
            >
              <BrandMark size={20} />
              <span className="pl-logo-title">Paperlight</span>
              <span className="pl-logo-sub">轻笺</span>
            </button>
          </div>

          <span className="pl-divider-v" />

          {/* Single-Row Scrollable Tab Strip OR Draggable Title Area when Multi-Row is active */}
          {tabLayout === 'scroll' ? (
            <div className="pl-tabs-viewport">
              {canScrollLeft && (
                <button
                  type="button"
                  className="pl-tab-scroll-btn"
                  onClick={() => scrollTabsBy(-240)}
                  title="向左滑动标签"
                  aria-label="向左滑动标签"
                >
                  <ChevronLeft size={14} />
                </button>
              )}

              <div
                ref={tabsStripRef}
                className="pl-tabs-strip"
                role="tablist"
                onScroll={updateTabScrollState}
                data-tauri-drag-region
              >
                {docs.map(renderTabItem)}
                <button
                  type="button"
                  className="pl-icon-btn"
                  onClick={() => setNewFileModalOpen(true)}
                  title="新建文档（Ctrl+Shift+N）"
                  aria-label="新建文档"
                >
                  <FilePlus2 size={15} />
                </button>
                <div className="pl-tabs-drag-spacer" data-tauri-drag-region />
              </div>

              {canScrollRight && (
                <button
                  type="button"
                  className="pl-tab-scroll-btn"
                  onClick={() => scrollTabsBy(240)}
                  title="向右滑动标签"
                  aria-label="向右滑动标签"
                >
                  <ChevronRight size={14} />
                </button>
              )}
            </div>
          ) : (
            <div className="pl-topbar-drag-fill" data-tauri-drag-region>
              <span className="pl-topbar-active-title" data-tauri-drag-region>
                {activeDoc ? activeDoc.name : `已打开 ${docs.length} 个文档`}
              </span>
            </div>
          )}

          {/* Right Utility Actions */}
          <div className="pl-topbar-actions">
            <button
              type="button"
              className={`pl-icon-btn ${tabLayout === 'wrap' ? 'is-active' : ''}`}
              onClick={() => {
                const next = tabLayout === 'scroll' ? 'wrap' : 'scroll';
                setTabLayout(next);
                notify(next === 'wrap' ? '已切换为多行标签排列' : '已切换为单行左右滑动（支持滚轮横向滚动）');
              }}
              title={
                tabLayout === 'scroll'
                  ? '切换为多行标签排列'
                  : '切换为单行左右滑动'
              }
            >
              {tabLayout === 'scroll' ? <Rows2 size={15} /> : <MoveHorizontal size={15} />}
            </button>

            <button
              type="button"
              className="pl-icon-btn"
              onClick={handleOpenFiles}
              title="打开文档 (Ctrl+O)"
            >
              <FolderOpen size={15} />
              <span style={{ fontSize: 12 }}>打开</span>
            </button>

            {activeDoc && (activeDoc.textContent !== undefined || activeDoc.format === 'spreadsheet') && (
              <button
                type="button"
                className="pl-icon-btn"
                onClick={handleSaveCurrent}
                title="保存文档 (Ctrl+S)"
              >
                <Save size={15} />
              </button>
            )}

            {/* Export Menu */}
            {activeDoc && (
              <div className="pl-popover-anchor" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className={`pl-icon-btn ${exportOpen ? 'is-active' : ''}`}
                  onClick={() => {
                    setExportOpen((v) => !v);
                    setAppearanceOpen(false);
                  }}
                  title="导出与打印"
                >
                  <Download size={15} />
                </button>

                {exportOpen && (
                  <div className="pl-popover">
                    <div className="pl-popover-label">导出当前文档</div>
                    {(activeDoc.textContent !== undefined || activeDoc.format === 'spreadsheet') && (
                      <button
                        type="button"
                        className="pl-popover-item"
                        onClick={() => {
                          setExportOpen(false);
                          handleSaveCurrent();
                        }}
                      >
                        <span>保存 ({activeDoc.extension.toUpperCase()})</span>
                        <Save size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="pl-popover-item"
                      onClick={() => {
                        setExportOpen(false);
                        handleSaveDoc(activeDoc, true);
                      }}
                    >
                      <span>另存为…</span>
                      <Download size={13} />
                    </button>
                    {activeDoc.format === 'markdown' && (
                      <button
                        type="button"
                        className="pl-popover-item"
                        onClick={() => {
                          setExportOpen(false);
                          handleExportHtml();
                        }}
                      >
                        <span>导出为独立 HTML</span>
                        <FileCode2 size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="pl-popover-item"
                      onClick={() => {
                        setExportOpen(false);
                        window.print();
                      }}
                    >
                      <span>打印 / 另存为 PDF</span>
                      <Printer size={13} />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Appearance & Theme Popover */}
            <div
              className="pl-popover-anchor"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (appearanceOpen && e.key === 'Escape') {
                  setAppearanceOpen(false);
                  e.currentTarget.querySelector('button')?.focus();
                }
              }}
            >
              <button
                type="button"
                className={`pl-icon-btn ${appearanceOpen ? 'is-active' : ''}`}
                onClick={() => {
                  setAppearanceOpen((v) => !v);
                  setExportOpen(false);
                }}
                title="主题与排版设置"
                aria-label="主题与排版设置"
                aria-expanded={appearanceOpen}
              >
                <Palette size={15} />
              </button>

              {appearanceOpen && (
                <div className="pl-popover pl-appearance-popover">
                  <div className="pl-popover-label pl-theme-heading">
                    纸感主题
                    <span>
                      {theme.mode === 'dark' ? <Moon size={13} /> : <Sun size={13} />}
                      {theme.name}
                    </span>
                  </div>
                  <ThemePicker theme={theme} onChange={setTheme} compact />

                  <div className="pl-popover-divider" />
                  <div className="pl-appearance-controls">
                    <div className="pl-popover-label">顶部标签栏</div>
                    <div className="pl-appearance-options">
                      <button
                        type="button"
                        className={`pl-pill-btn ${tabLayout === 'scroll' ? 'is-active' : ''}`}
                        onClick={() => setTabLayout('scroll')}
                      >
                        单行滑动
                      </button>
                      <button
                        type="button"
                        className={`pl-pill-btn ${tabLayout === 'wrap' ? 'is-active' : ''}`}
                        onClick={() => setTabLayout('wrap')}
                      >
                        多行排列
                      </button>
                    </div>

                    <div className="pl-popover-label">正文字体</div>
                    <div className="pl-appearance-options">
                      {(
                        [
                          ['sans', '无衬线'],
                          ['serif', '衬线书卷'],
                          ['mono', '等宽'],
                        ] as Array<[FontFamilyMode, string]>
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          className={`pl-pill-btn ${fontMode === id ? 'is-active' : ''}`}
                          onClick={() => setFontMode(id)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="pl-popover-label">字号 ({fontSize}px)</div>
                    <div className="pl-appearance-options">
                      <button
                        type="button"
                        className="pl-pill-btn"
                        onClick={() => setFontSize((s) => Math.max(13, s - 1))}
                      >
                        A-
                      </button>
                      <button
                        type="button"
                        className="pl-pill-btn"
                        onClick={() => setFontSize(16)}
                      >
                        默认
                      </button>
                      <button
                        type="button"
                        className="pl-pill-btn"
                        onClick={() => setFontSize((s) => Math.min(22, s + 1))}
                      >
                        A+
                      </button>
                    </div>
                  </div>

                  <div className="pl-popover-divider" />
                  <button
                    type="button"
                    className={`pl-popover-item ${focusMode ? 'is-selected' : ''}`}
                    onClick={() => setFocusMode((v) => !v)}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <Focus size={14} />
                      专注模式
                    </span>
                    {focusMode && <Check size={14} />}
                  </button>
                  <button
                    type="button"
                    className={`pl-popover-item ${typewriterMode ? 'is-selected' : ''}`}
                    onClick={() => setTypewriterMode((v) => !v)}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <Type size={14} />
                      打字机模式
                    </span>
                    {typewriterMode && <Check size={14} />}
                  </button>
                  <div className="pl-popover-divider" />
                  <button
                    type="button"
                    className="pl-popover-item"
                    onClick={() => {
                      setAppearanceOpen(false);
                      setSettingsOpen(true);
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <Settings size={14} />
                      更多偏好设置…
                    </span>
                    <span className="pl-kbd">Ctrl+,</span>
                  </button>
                  <button
                    type="button"
                    className="pl-popover-item"
                    onClick={() => {
                      setAppearanceOpen(false);
                      setUpdateModalOpen(true);
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <RefreshCw size={14} />
                      检查更新
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      {updateResult?.available && <span className="pl-update-dot" />}
                      v{appVersion}
                    </span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              className="pl-icon-btn"
              onClick={() => setPaletteOpen(true)}
              title="命令面板 (Ctrl+K)"
            >
              <Command size={14} />
            </button>
          </div>

          {/* Native-feel Themed Window Controls (Desktop Only) */}
          {isTauri && (
            <div className="pl-win-controls">
              <button
                type="button"
                className="pl-win-btn"
                onClick={handleWinMinimize}
                title="最小化"
                aria-label="最小化"
              >
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                  <path d="M1 5.5H9" stroke="currentColor" strokeWidth="1.15" />
                </svg>
              </button>
              <button
                type="button"
                className="pl-win-btn"
                onClick={handleWinToggleMaximize}
                title={isMaximized ? '还原窗口' : '最大化'}
                aria-label={isMaximized ? '还原窗口' : '最大化'}
              >
                {isMaximized ? (
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                    <rect x="1.5" y="3" width="5.5" height="5.5" stroke="currentColor" strokeWidth="1.1" />
                    <path d="M3 3V1.5H8.5V7H7" stroke="currentColor" strokeWidth="1.1" />
                  </svg>
                ) : (
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                    <rect x="1.5" y="1.5" width="7" height="7" stroke="currentColor" strokeWidth="1.1" />
                  </svg>
                )}
              </button>
              <button
                type="button"
                className="pl-win-btn is-close"
                onClick={handleWinClose}
                title="关闭"
                aria-label="关闭"
              >
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                  <path d="M1.5 1.5L8.5 8.5M8.5 1.5L1.5 8.5" stroke="currentColor" strokeWidth="1.2" />
                </svg>
              </button>
            </div>
          )}
        </div>

        {/* Multi-Row Wrapped Tab Bar (when user switches to wrap mode) */}
        {tabLayout === 'wrap' && (
          <div ref={tabsMultirowRef} className="pl-tabs-multirow" role="tablist">
            {docs.map(renderTabItem)}
            <button
              type="button"
              className="pl-icon-btn"
              onClick={() => setNewFileModalOpen(true)}
              title="新建文档（Ctrl+Shift+N）"
              aria-label="新建文档"
            >
              <FilePlus2 size={15} />
            </button>
          </div>
        )}
      </header>

      {/* Main Workspace */}
      <div className="pl-workspace">
        {/* Left Sidebar */}
        <aside className={`pl-sidebar ${sidebarOpen ? '' : 'is-collapsed'}`}>
          <div className="pl-sidebar-header">
            <button
              type="button"
              className={`pl-sidebar-tab ${sidebarTab === 'files' ? 'is-active' : ''}`}
              onClick={() => setSidebarTab('files')}
            >
              <FolderOpen size={13} />
              文件
            </button>
            <button
              type="button"
              className={`pl-sidebar-tab ${sidebarTab === 'outline' ? 'is-active' : ''}`}
              onClick={() => setSidebarTab('outline')}
            >
              <ListTree size={13} />
              大纲
            </button>
          </div>

          <div className="pl-sidebar-body" onContextMenu={openSidebarContextMenu}>
            {sidebarTab === 'files' ? (
              <>
                {/* Opened Folder (Tauri desktop) — Collapsible + Recursive Subfolders */}
                {folderRoot && (
                  <>
                    <div className="pl-sidebar-section-header">
                      <button
                        type="button"
                        className="pl-sidebar-section-toggle"
                        onClick={() => setFolderCollapsed((v) => !v)}
                        title={folderCollapsed ? '展开目录' : '折叠目录'}
                      >
                        {folderCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        <span>{folderRoot}</span>
                      </button>
                      <div className="pl-sidebar-section-actions">
                        <button
                          type="button"
                          className="pl-sidebar-section-action"
                          onClick={handleRefreshFolder}
                          title="刷新目录"
                        >
                          <RefreshCw size={11} />
                        </button>
                        <button
                          type="button"
                          className="pl-sidebar-section-action"
                          onClick={handleCloseFolder}
                          title="关闭当前目录"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    </div>
                    {!folderCollapsed && (
                      <div className="pl-file-list">
                        {(() => {
                          const renderEntries = (
                            entries: WorkspaceFileEntry[],
                            depth: number
                          ): React.ReactNode =>
                            entries.map((entry) => {
                              const isExpanded = Boolean(expandedSubdirs[entry.path]);
                              return (
                                <div key={entry.path}>
                                  <button
                                    type="button"
                                    className="pl-file-item"
                                    style={{ paddingLeft: `${8 + depth * 14}px` }}
                                    onContextMenu={(e) => openFolderEntryContextMenu(e, entry)}
                                    onClick={async () => {
                                      if (entry.isDir) {
                                        await handleToggleSubdir(entry.path);
                                        return;
                                      }
                                      try {
                                        const loaded = await readTauriFileByPath(entry.path);
                                        openOrFocusDocs([loaded]);
                                      } catch (err) {
                                        notify(err instanceof Error ? err.message : '读取文件失败');
                                      }
                                    }}
                                  >
                                    {entry.isDir ? (
                                      <>
                                        {isExpanded ? (
                                          <ChevronDown size={12} style={{ flexShrink: 0, opacity: 0.7 }} />
                                        ) : (
                                          <ChevronRight size={12} style={{ flexShrink: 0, opacity: 0.7 }} />
                                        )}
                                        {isExpanded ? (
                                          <FolderOpen size={14} style={{ flexShrink: 0, opacity: 0.85 }} />
                                        ) : (
                                          <Folder size={14} style={{ flexShrink: 0, opacity: 0.75 }} />
                                        )}
                                      </>
                                    ) : (
                                      <FileText size={14} style={{ flexShrink: 0, opacity: 0.7 }} />
                                    )}
                                    <span className="pl-file-item-name">{entry.name}</span>
                                  </button>
                                  {entry.isDir && isExpanded && (
                                    <div>
                                      {expandedSubdirs[entry.path].length > 0 ? (
                                        renderEntries(expandedSubdirs[entry.path], depth + 1)
                                      ) : (
                                        <div
                                          style={{
                                            paddingLeft: `${28 + depth * 14}px`,
                                            paddingTop: 3,
                                            paddingBottom: 3,
                                            fontSize: 11.5,
                                            color: 'var(--text-faint)',
                                          }}
                                        >
                                          （空文件夹）
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            });
                          return renderEntries(folderEntries, 0);
                        })()}
                      </div>
                    )}
                  </>
                )}

                {/* Currently Opened Tabs — Collapsible */}
                <div className="pl-sidebar-section-header">
                  <button
                    type="button"
                    className="pl-sidebar-section-toggle"
                    onClick={() => setOpenedCollapsed((v) => !v)}
                    title={openedCollapsed ? '展开已打开文档' : '折叠已打开文档'}
                  >
                    {openedCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                    <span>已打开 ({docs.length})</span>
                  </button>
                  <button
                    type="button"
                    className="pl-sidebar-section-action"
                    onClick={() => setNewFileModalOpen(true)}
                    title="新建文档（Ctrl+Shift+N）"
                  >
                    + 新建文档
                  </button>
                </div>
                {!openedCollapsed &&
                  (docs.length > 0 ? (
                    <div className="pl-file-list">
                      {docs.map((doc) => (
                        <button
                          key={doc.id}
                          type="button"
                          className={`pl-file-item ${doc.id === activeDocId ? 'is-active' : ''}`}
                          onClick={() => setActiveDocId(doc.id)}
                          onContextMenu={(e) => openDocContextMenu(e, doc)}
                          title="左键切换，右键可重命名 / 另存为 / 副本 / 关闭"
                        >
                          <FormatIcon format={doc.format} />
                          <div className="pl-file-item-text">
                            <span className="pl-file-item-name">
                              {doc.name}
                              {doc.isDirty ? ' ·' : ''}
                            </span>
                          </div>
                          <span className="pl-file-ext">
                            {getFormatBadge(doc.format, doc.extension)}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div
                      style={{
                        padding: '8px 10px 14px',
                        fontSize: 12,
                        color: 'var(--text-muted)',
                      }}
                    >
                      暂无打开的文档，点击上方「+ 新建文档」或拖入文件。
                    </div>
                  ))}

                {/* Multi-Format Sample Library — Collapsible & Hideable */}
                {showSamples && (
                  <>
                    <div className="pl-sidebar-section-header">
                      <button
                        type="button"
                        className="pl-sidebar-section-toggle"
                        onClick={() => setSamplesCollapsed((v) => !v)}
                        title={samplesCollapsed ? '展开多格式示例库' : '折叠多格式示例库'}
                      >
                        {samplesCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        <span>多格式示例库 ({SAMPLE_FILES.length})</span>
                      </button>
                    </div>
                    {!samplesCollapsed && (
                      <div className="pl-file-list">
                        {SAMPLE_FILES.map((sample) => (
                          <button
                            key={sample.id}
                            type="button"
                            className={`pl-file-item ${activeDocId === sample.id ? 'is-active' : ''}`}
                            onClick={() => handleOpenSample(sample)}
                          >
                            <FormatIcon format={sample.format} />
                            <div className="pl-file-item-text">
                              <span className="pl-file-item-name">{sample.name}</span>
                              <span className="pl-file-item-meta">{sample.description}</span>
                            </div>
                            <span className="pl-file-ext">{sample.category}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </>
            ) : (
              <>
                {outline.length === 0 ? (
                  <div className="pl-outline-empty">
                    当前文档没有可提取的目录大纲。
                    <br />
                    在 Markdown 中使用 <code># 标题</code>，或打开 Word / PDF / PPT / Excel / EPUB 即可自动生成大纲。
                  </div>
                ) : (
                  <div className="pl-outline-list">
                    {outline.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="pl-outline-item"
                        style={{ paddingLeft: `${8 + (item.level - 1) * 14}px` }}
                        onClick={() => handleOutlineClick(item)}
                        title={item.text}
                      >
                        {item.text}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="pl-sidebar-footer">
            <button
              type="button"
              className="pl-sidebar-primary-btn"
              onClick={() => setNewFileModalOpen(true)}
              title="新建文档（Ctrl+N）"
            >
              <FilePlus2 size={13} />
              新建
            </button>
            <button type="button" className="pl-sidebar-primary-btn" onClick={handleOpenFiles}>
              <Upload size={13} />
              打开
            </button>
            {isTauri && (
              <button type="button" className="pl-sidebar-primary-btn" onClick={handleOpenFolder}>
                <FolderOpen size={13} />
                目录
              </button>
            )}
          </div>
        </aside>

        {/* Main Viewer Stage */}
        <main className="pl-stage">
          {!sessionReady ? null : !activeDoc ? (
            <div className="pl-welcome">
              <div className="pl-welcome-inner">
                <div className="pl-welcome-head">
                  <BrandMark size={44} />
                  <div>
                    <h1>Paperlight 轻笺</h1>
                    <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 2 }}>
                      免费 · 开源 · 轻量全格式本地文档空间
                    </div>
                  </div>
                </div>
                <p className="pl-welcome-lead">
                  轻如纸笺，光洁通透。专注于安静、纯粹的本地文档阅读与写作——直接将电脑里的 Markdown、Word、PDF、PPT、Excel、CSV、JSON、YAML、HTML、EPUB 或源代码文件拖入此窗口即可打开。
                </p>

                <div className="pl-welcome-actions">
                  <button
                    type="button"
                    className="pl-action-btn is-primary"
                    onClick={() => setNewFileModalOpen(true)}
                  >
                    <FilePlus2 size={15} />
                    新建文档
                  </button>
                  <button type="button" className="pl-action-btn" onClick={handleOpenFiles}>
                    <FolderOpen size={15} />
                    打开本地文件
                  </button>
                  <button
                    type="button"
                    className="pl-action-btn"
                    onClick={() => setSettingsOpen(true)}
                  >
                    <Settings size={15} />
                    偏好设置
                  </button>
                </div>

                <div className="pl-sidebar-section-header" style={{ paddingLeft: 0, marginBottom: 8 }}>
                  <span>快速体验全格式示例</span>
                </div>
                <div className="pl-sample-grid">
                  {SAMPLE_FILES.map((sample) => (
                    <button
                      key={sample.id}
                      type="button"
                      className="pl-sample-card"
                      onClick={() => handleOpenSample(sample)}
                    >
                      <div className="pl-sample-card-top">
                        <span className="pl-sample-card-title">{sample.name}</span>
                        <span className="pl-file-ext">{sample.category}</span>
                      </div>
                      <span className="pl-sample-card-desc">{sample.description}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <ViewerErrorBoundary resetKey={activeDoc.id}>
              {activeDoc.format === 'markdown' ? (
                <MarkdownEditor
                  docId={activeDoc.id}
                  content={activeDoc.textContent || ''}
                  sourceMode={sourceMode}
                  focusMode={focusMode}
                  typewriterMode={typewriterMode}
                  onToggleSourceMode={() => setSourceMode((v) => !v)}
                  onChange={(next) => handleUpdateText(activeDoc.id, next)}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                  scrollToHeadingId={scrollTarget?.id}
                />
              ) : activeDoc.format === 'docx' && activeDoc.binaryContent ? (
                <DocxViewer
                  key={activeDoc.id}
                  name={activeDoc.name}
                  binary={activeDoc.binaryContent}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                  onConvertToMarkdown={handleConvertToMarkdown}
                  scrollToHeadingId={scrollTarget?.id}
                />
              ) : activeDoc.format === 'pdf' && activeDoc.binaryContent ? (
                <PdfViewer
                  key={activeDoc.id}
                  binary={activeDoc.binaryContent}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                  scrollToPage={scrollTarget?.index}
                />
              ) : activeDoc.format === 'presentation' && activeDoc.binaryContent ? (
                <PresentationViewer
                  key={activeDoc.id}
                  name={activeDoc.name}
                  extension={activeDoc.extension}
                  binary={activeDoc.binaryContent}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                  onConvertToMarkdown={handleConvertToMarkdown}
                  scrollToSlide={scrollTarget?.index}
                />
              ) : activeDoc.format === 'spreadsheet' ? (
                <SpreadsheetViewer
                  key={activeDoc.id}
                  name={activeDoc.name}
                  extension={activeDoc.extension}
                  textContent={activeDoc.textContent}
                  binaryContent={activeDoc.binaryContent}
                  onContentSync={(payload) => handleSyncSpreadsheetContent(activeDoc.id, payload)}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                  onConvertToMarkdown={handleConvertToMarkdown}
                  onNotify={notify}
                  selectedSheetIndex={scrollTarget?.index}
                />
              ) : activeDoc.format === 'json' || activeDoc.format === 'yaml' ? (
                <StructuredDataViewer
                  key={activeDoc.id}
                  format={activeDoc.format}
                  content={activeDoc.textContent || ''}
                  onChange={(next) => handleUpdateText(activeDoc.id, next)}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                  onNotify={notify}
                />
              ) : activeDoc.format === 'html' ? (
                <HtmlViewer
                  key={activeDoc.id}
                  content={activeDoc.textContent || ''}
                  onChange={(next) => handleUpdateText(activeDoc.id, next)}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                />
              ) : activeDoc.format === 'epub' && activeDoc.binaryContent ? (
                <EpubViewer
                  key={activeDoc.id}
                  binary={activeDoc.binaryContent}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                  selectedChapterIndex={scrollTarget?.index}
                />
              ) : (
                <TextCodeViewer
                  key={activeDoc.id}
                  extension={activeDoc.extension}
                  content={activeDoc.textContent || ''}
                  onChange={(next) => handleUpdateText(activeDoc.id, next)}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                  onNotify={notify}
                />
              )}
            </ViewerErrorBoundary>
          )}
        </main>
      </div>

      {/* Subtle Bottom Status Bar */}
      <footer className="pl-statusbar">
        <div className="pl-status-group">
          {activeDoc?.format === 'markdown' && (
            <button
              type="button"
              className={`pl-status-btn ${sourceMode ? 'is-active' : ''}`}
              onClick={() => setSourceMode((v) => !v)}
              title={sourceMode ? '切换到可视化编辑（Ctrl+/）' : '切换到源码模式（Ctrl+/）'}
            >
              <Code2 size={12} />
              {sourceMode ? '源码模式' : '可视化编辑'}
            </button>
          )}
          <span>{activeDoc ? stats.label : '就绪 · 支持拖放打开任意文档'}</span>
        </div>

        <div className="pl-status-group">
          {activeDoc && stats.words !== undefined && (
            <span>
              {stats.words} 字
              {stats.readingMinutes ? ` · 约 ${stats.readingMinutes} 分钟阅读` : ''}
            </span>
          )}
          {activeDoc && stats.pages !== undefined && (
            <span>
              第 {stats.currentPage || 1} / {stats.pages} 页
            </span>
          )}
          {activeDoc && stats.rows !== undefined && (
            <span>
              {stats.rows} 行 × {stats.cols} 列
            </span>
          )}
          {activeDoc && stats.lines !== undefined && stats.words === undefined && (
            <span>{stats.lines} 行</span>
          )}

          {activeDoc?.format === 'markdown' && (
            <button
              type="button"
              className={`pl-status-btn ${focusMode ? 'is-active' : ''}`}
              onClick={() => setFocusMode((v) => !v)}
              title="专注模式"
            >
              <Focus size={12} />
              专注
            </button>
          )}
          <span>{theme.name}</span>
          <button
            type="button"
            className={`pl-status-btn ${updateResult?.available ? 'is-active' : ''}`}
            onClick={() => setUpdateModalOpen(true)}
            title={
              updateResult?.available
                ? `有新版本 v${updateResult.latestVersion} 可用，点击一键更新`
                : '点击检查软件更新'
            }
          >
            {updateResult?.available && <span className="pl-update-dot" />}
            {updateResult?.available ? `可更新 v${updateResult.latestVersion}` : `v${appVersion}`}
          </button>
        </div>
      </footer>

      {/* Universal Drag & Drop Overlay */}
      {isDragging && (
        <div className="pl-drop-overlay">
          <div className="pl-drop-card">
            <Upload size={36} style={{ color: 'var(--accent)' }} />
            <h3>松开即可在 Paperlight 中打开</h3>
            <p>
              支持 Markdown、Word (.doc/.docx/.docs)、WPS、ODT、RTF、PDF、PPT、Excel、EPUB、JSON、YAML、HTML 与各类代码文件
            </p>
          </div>
        </div>
      )}

      {/* Command Palette */}
      <CommandPalette
        open={paletteOpen}
        actions={paletteActions}
        onClose={() => setPaletteOpen(false)}
      />

      {/* New File Type Picker Modal */}
      <NewFileModal
        open={newFileModalOpen}
        onClose={() => setNewFileModalOpen(false)}
        onCreate={handleCreateByType}
      />

      {/* Rename Document Modal */}
      <RenameModal
        open={Boolean(renameTarget)}
        currentName={renameTarget?.currentName || ''}
        isDiskFile={Boolean(renameTarget?.path && isTauri)}
        onCancel={() => setRenameTarget(null)}
        onConfirm={handleRenameConfirm}
      />

      {/* Full Preferences Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        theme={theme}
        fontMode={fontMode}
        fontSize={fontSize}
        focusMode={focusMode}
        typewriterMode={typewriterMode}
        tabLayout={tabLayout}
        restoreSession={restoreSession}
        showSamples={showSamples}
        appVersion={appVersion}
        updateResult={updateResult}
        onClose={() => setSettingsOpen(false)}
        onThemeChange={setTheme}
        onFontModeChange={setFontMode}
        onFontSizeChange={setFontSize}
        onFocusModeToggle={() => setFocusMode((v) => !v)}
        onTypewriterModeToggle={() => setTypewriterMode((v) => !v)}
        onTabLayoutChange={setTabLayout}
        onRestoreSessionToggle={() => setRestoreSession((v) => !v)}
        onShowSamplesToggle={() => setShowSamples((v) => !v)}
        onOpenUpdateModal={() => setUpdateModalOpen(true)}
      />

      {/* Software Update Modal */}
      <UpdateModal
        open={updateModalOpen}
        initialResult={updateResult}
        onClose={() => setUpdateModalOpen(false)}
        onResultUpdate={setUpdateResult}
      />

      {/* Desktop File Context Menu */}
      <ContextMenu
        open={contextMenu.open}
        x={contextMenu.x}
        y={contextMenu.y}
        items={contextMenu.items}
        onClose={() => setContextMenu((prev) => ({ ...prev, open: false }))}
      />

      {/* Cross-Window Incoming Tab Drop Banner */}
      {incomingDragHover && (
        <div className="pl-tab-merge-banner" role="status" aria-live="polite">
          {incomingDragHover.docBadge && (
            <span className="pl-tab-badge">{incomingDragHover.docBadge}</span>
          )}
          <span>
            松开以将「{incomingDragHover.docName}」合并到此窗口（合并后共 {docs.length + 1} 份文档）
          </span>
        </div>
      )}

      {/* Floating Tab Drag Ghost */}
      {tabDrag && (
        <div
          className={`pl-tab-drag-ghost is-${tabDrag.mode} ${tabDrag.mode === 'detach' && !tabDrag.canDetach ? 'is-muted' : ''}`}
          style={{
            transform: `translate3d(${Math.round(tabDrag.pointerX + 12)}px, ${Math.round(tabDrag.pointerY + 14)}px, 0)`,
          }}
        >
          <span className="pl-tab-badge">{tabDrag.docBadge}</span>
          <span className="pl-tab-drag-ghost-name">{tabDrag.docName}</span>
          {tabDrag.mode === 'merge' && (
            <span className="pl-tab-drag-ghost-hint">合并到目标窗口</span>
          )}
          {tabDrag.mode === 'detach' && tabDrag.canDetach && (
            <span className="pl-tab-drag-ghost-hint">松开在新窗口打开</span>
          )}
          {tabDrag.mode === 'detach' && !tabDrag.canDetach && (
            <span className="pl-tab-drag-ghost-hint is-muted">拖入其他窗口可合并</span>
          )}
        </div>
      )}

      {/* Toast Notification */}
      {toast && <div className="pl-toast">{toast}</div>}
    </div>
  );

  return <DarkModeContext.Provider value={theme.mode === 'dark'}>{shell}</DarkModeContext.Provider>;
}
