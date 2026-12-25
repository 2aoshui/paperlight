import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Command,
  Download,
  FileCode2,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Focus,
  FolderOpen,
  ListTree,
  MoveHorizontal,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Printer,
  RefreshCw,
  Rows2,
  Save,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CommandPalette, type PaletteAction } from './components/CommandPalette';
import { UpdateModal } from './components/UpdateModal';
import { ViewerErrorBoundary } from './components/ViewerErrorBoundary';
import { DocxViewer } from './components/viewers/DocxViewer';
import { EpubViewer } from './components/viewers/EpubViewer';
import { HtmlViewer } from './components/viewers/HtmlViewer';
import { MarkdownEditor } from './components/viewers/MarkdownEditor';
import { PdfViewer } from './components/viewers/PdfViewer';
import { SpreadsheetViewer } from './components/viewers/SpreadsheetViewer';
import { StructuredDataViewer } from './components/viewers/StructuredDataViewer';
import { TextCodeViewer } from './components/viewers/TextCodeViewer';
import { decodeBase64ToBytes } from './data/binarySamples';
import { SAMPLE_FILES, WELCOME_MARKDOWN } from './data/sampleDocs';
import {
  isTauriRuntime,
  openLocalFiles,
  openLocalFolder,
  readBrowserFile,
  readTauriFileByPath,
  saveDocumentFile,
  triggerBlobDownload,
} from './services/fileService';
import {
  APP_VERSION,
  checkForAppUpdate,
  getCurrentAppVersion,
  type AppUpdateCheckResult,
} from './services/updaterService';
import type {
  DocumentFormat,
  DocumentStats,
  FontFamilyMode,
  OutlineItem,
  PaperlightDocument,
  SampleFileDescriptor,
  ThemeId,
  WorkspaceFileEntry,
} from './types/document';
import { getFormatBadge, isBinaryFormat } from './utils/formatDetector';
import { buildExportHtml, markdownToHtml } from './utils/markdownCodec';

const THEMES: Array<{ id: ThemeId; name: string; swatch: string }> = [
  { id: 'paper', name: '素纸 Paper', swatch: '#faf9f5' },
  { id: 'github', name: '明净 GitHub', swatch: '#ffffff' },
  { id: 'sepia', name: '古卷 Sepia', swatch: '#f5eedc' },
  { id: 'night', name: '静夜 Night', swatch: '#17181a' },
];

function FormatIcon({ format, size = 14 }: { format: DocumentFormat; size?: number }) {
  switch (format) {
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
  const [docs, setDocs] = useState<PaperlightDocument[]>(() => [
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
  ]);
  const [activeDocId, setActiveDocId] = useState<string | null>('sample:welcome.md');

  // UI state
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<'files' | 'outline'>('files');
  const [theme, setTheme] = useState<ThemeId>(
    () => (localStorage.getItem('pl_theme') as ThemeId) || 'paper'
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
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const isTauri = isTauriRuntime();

  // Popovers & Modals
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [appVersion, setAppVersion] = useState(APP_VERSION);
  const [updateResult, setUpdateResult] = useState<AppUpdateCheckResult | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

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
  const [folderEntries, setFolderEntries] = useState<WorkspaceFileEntry[]>([]);

  const dragCounterRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const tabsStripRef = useRef<HTMLDivElement>(null);

  const activeDoc = useMemo(
    () => docs.find((d) => d.id === activeDocId) || null,
    [docs, activeDocId]
  );

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  // Apply theme, font family, and font size to <html> + sync Tauri native window theme
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('pl_theme', theme);
    if (isTauri) {
      import('@tauri-apps/api/window')
        .then(({ getCurrentWindow }) =>
          getCurrentWindow().setTheme(theme === 'night' ? 'dark' : 'light')
        )
        .catch(() => {});
    }
  }, [theme, isTauri]);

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

  // Load current version & silently check for desktop updates on startup
  useEffect(() => {
    getCurrentAppVersion().then(setAppVersion).catch(() => {});
    if (!isTauri) return;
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
  }, [notify, isTauri]);

  const openOrFocusDocs = useCallback((incoming: PaperlightDocument[]) => {
    if (incoming.length === 0) return;
    setDocs((prev) => {
      const next = [...prev];
      for (const item of incoming) {
        const idx = next.findIndex((d) => d.id === item.id);
        if (idx >= 0) {
          next[idx] = item;
        } else {
          next.push(item);
        }
      }
      return next;
    });
    setActiveDocId(incoming[incoming.length - 1].id);
  }, []);

  const handleCreateNewMarkdown = useCallback(() => {
    const count = docs.filter((d) => d.name.startsWith('未命名')).length + 1;
    const newDoc: PaperlightDocument = {
      id: `new:${Date.now()}`,
      name: `未命名文档 ${count}.md`,
      extension: 'md',
      format: 'markdown',
      textContent: `# 未命名文档 ${count}\n\n`,
      isDirty: true,
      lastModified: Date.now(),
    };
    openOrFocusDocs([newDoc]);
    setSourceMode(false);
  }, [docs, openOrFocusDocs]);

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
        setFolderEntries(res.entries);
        setSidebarOpen(true);
        setSidebarTab('files');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '打开文件夹失败');
    }
  }, [notify]);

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

  const handleSaveCurrent = useCallback(async () => {
    if (!activeDoc) return;
    if (activeDoc.textContent === undefined && activeDoc.binaryContent === undefined) return;
    try {
      const res = await saveDocumentFile(activeDoc);
      setDocs((prev) =>
        prev.map((d) =>
          d.id === activeDoc.id
            ? { ...d, name: res.savedName, path: res.savedPath || d.path, isDirty: false }
            : d
        )
      );
      notify(`已保存 ${res.savedName}`);
    } catch (err) {
      if (err instanceof Error && err.message === 'CANCELLED') return;
      notify(err instanceof Error ? err.message : '保存失败');
    }
  }, [activeDoc, notify]);

  const handleExportHtml = useCallback(() => {
    if (!activeDoc || activeDoc.format !== 'markdown') return;
    const htmlBody = markdownToHtml(activeDoc.textContent || '');
    const full = buildExportHtml(activeDoc.name, htmlBody);
    triggerBlobDownload(
      new Blob([full], { type: 'text/html;charset=utf-8' }),
      activeDoc.name.replace(/\.[^.]+$/, '') + '.html'
    );
    notify('已导出独立 HTML 文件');
  }, [activeDoc, notify]);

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

  const handleUpdateText = useCallback((docId: string, nextText: string) => {
    setDocs((prev) =>
      prev.map((d) =>
        d.id === docId
          ? { ...d, textContent: nextText, isDirty: true, lastModified: Date.now() }
          : d
      )
    );
  }, []);

  const handleMarkDirty = useCallback((docId: string) => {
    setDocs((prev) =>
      prev.map((d) => (d.id === docId ? { ...d, isDirty: true, lastModified: Date.now() } : d))
    );
  }, []);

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

  // Global keyboard shortcuts (Typora muscle memory)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;

      if (e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveCurrent();
      } else if (e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleOpenFiles();
      } else if (e.key.toLowerCase() === 'n' && e.shiftKey) {
        e.preventDefault();
        handleCreateNewMarkdown();
      } else if (e.key === '/') {
        e.preventDefault();
        setSourceMode((v) => !v);
      } else if (e.key === '\\') {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSaveCurrent, handleOpenFiles, handleCreateNewMarkdown]);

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
        label: '新建 Markdown 文档',
        shortcut: 'Ctrl+Shift+N',
        run: handleCreateNewMarkdown,
      },
      {
        id: 'act-open',
        category: '文档',
        label: '打开本地文件（支持 MD / DOCX / PDF / XLSX / EPUB / 代码）',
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
        id: 'act-source',
        category: '视图',
        label: sourceMode ? '切换到所见即所得视图' : '切换到 Markdown 源码模式',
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
        run: () => setTheme(t.id),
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
    handleCreateNewMarkdown,
    handleOpenFiles,
    handleSaveCurrent,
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

  const renderTabItem = (doc: PaperlightDocument) => {
    const isActive = doc.id === activeDocId;
    return (
      <div
        key={doc.id}
        role="tab"
        aria-selected={isActive}
        className={`pl-tab ${isActive ? 'is-active' : ''}`}
        onClick={() => setActiveDocId(doc.id)}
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

  return (
    <div
      className="pl-shell"
      onDragEnter={onDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* Integrated Themed Topbar (Frameless Desktop Titlebar + Tab Strip) */}
      <header className="pl-topbar">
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
              className="pl-logo-btn"
              onClick={() => setActiveDocId(null)}
              title="返回欢迎主页"
            >
              <img src="/favicon.svg" alt="Paperlight" />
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
                  onClick={handleCreateNewMarkdown}
                  title="新建 Markdown 文档"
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

            {activeDoc && activeDoc.textContent !== undefined && (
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
                    {activeDoc.textContent !== undefined && (
                      <button
                        type="button"
                        className="pl-popover-item"
                        onClick={() => {
                          setExportOpen(false);
                          handleSaveCurrent();
                        }}
                      >
                        <span>保存原格式 ({activeDoc.extension.toUpperCase()})</span>
                        <Save size={13} />
                      </button>
                    )}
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
            <div className="pl-popover-anchor" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className={`pl-icon-btn ${appearanceOpen ? 'is-active' : ''}`}
                onClick={() => {
                  setAppearanceOpen((v) => !v);
                  setExportOpen(false);
                }}
                title="主题与排版设置"
              >
                <Palette size={15} />
              </button>

              {appearanceOpen && (
                <div className="pl-popover" style={{ minWidth: 268 }}>
                  <div className="pl-popover-label">纸感主题</div>
                  {THEMES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={`pl-popover-item ${theme === t.id ? 'is-selected' : ''}`}
                      onClick={() => setTheme(t.id)}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <span className="pl-theme-dot" style={{ background: t.swatch }} />
                        {t.name}
                      </span>
                      {theme === t.id && <Check size={14} />}
                    </button>
                  ))}

                  <div className="pl-popover-divider" />
                  <div className="pl-popover-label">顶部标签栏</div>
                  <div style={{ display: 'flex', gap: 4, padding: '2px 4px 6px' }}>
                    <button
                      type="button"
                      className={`pl-pill-btn ${tabLayout === 'scroll' ? 'is-active' : ''}`}
                      style={{ flex: 1, justifyContent: 'center' }}
                      onClick={() => setTabLayout('scroll')}
                    >
                      单行滑动
                    </button>
                    <button
                      type="button"
                      className={`pl-pill-btn ${tabLayout === 'wrap' ? 'is-active' : ''}`}
                      style={{ flex: 1, justifyContent: 'center' }}
                      onClick={() => setTabLayout('wrap')}
                    >
                      多行排列
                    </button>
                  </div>

                  <div className="pl-popover-label">正文字体</div>
                  <div style={{ display: 'flex', gap: 4, padding: '2px 4px 6px' }}>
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
                        style={{ flex: 1, justifyContent: 'center' }}
                        onClick={() => setFontMode(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="pl-popover-label">字号 ({fontSize}px)</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 4px 6px' }}>
                    <button
                      type="button"
                      className="pl-pill-btn"
                      style={{ flex: 1, justifyContent: 'center' }}
                      onClick={() => setFontSize((s) => Math.max(13, s - 1))}
                    >
                      A-
                    </button>
                    <button
                      type="button"
                      className="pl-pill-btn"
                      style={{ flex: 1, justifyContent: 'center' }}
                      onClick={() => setFontSize(16)}
                    >
                      默认
                    </button>
                    <button
                      type="button"
                      className="pl-pill-btn"
                      style={{ flex: 1, justifyContent: 'center' }}
                      onClick={() => setFontSize((s) => Math.min(22, s + 1))}
                    >
                      A+
                    </button>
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
          <div className="pl-tabs-multirow" role="tablist">
            {docs.map(renderTabItem)}
            <button
              type="button"
              className="pl-icon-btn"
              onClick={handleCreateNewMarkdown}
              title="新建 Markdown 文档"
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

          <div className="pl-sidebar-body">
            {sidebarTab === 'files' ? (
              <>
                {/* Opened Folder (Tauri desktop) */}
                {folderRoot && (
                  <>
                    <div className="pl-sidebar-section-header">
                      <span>{folderRoot}</span>
                    </div>
                    <div className="pl-file-list">
                      {folderEntries.map((entry) => (
                        <button
                          key={entry.path}
                          type="button"
                          className="pl-file-item"
                          onClick={async () => {
                            if (entry.isDir) return;
                            try {
                              const loaded = await readTauriFileByPath(entry.path);
                              openOrFocusDocs([loaded]);
                            } catch (err) {
                              notify(err instanceof Error ? err.message : '读取文件失败');
                            }
                          }}
                        >
                          <FileText size={14} style={{ flexShrink: 0, opacity: 0.7 }} />
                          <span className="pl-file-item-name">{entry.name}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}

                {/* Currently Opened Tabs */}
                {docs.length > 0 && (
                  <>
                    <div className="pl-sidebar-section-header">
                      <span>已打开 ({docs.length})</span>
                      <button
                        type="button"
                        className="pl-sidebar-section-action"
                        onClick={handleCreateNewMarkdown}
                      >
                        + 新建
                      </button>
                    </div>
                    <div className="pl-file-list">
                      {docs.map((doc) => (
                        <button
                          key={doc.id}
                          type="button"
                          className={`pl-file-item ${doc.id === activeDocId ? 'is-active' : ''}`}
                          onClick={() => setActiveDocId(doc.id)}
                        >
                          <FormatIcon format={doc.format} />
                          <div className="pl-file-item-text">
                            <span className="pl-file-item-name">{doc.name}</span>
                          </div>
                          <span className="pl-file-ext">
                            {getFormatBadge(doc.format, doc.extension)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                )}

                {/* Multi-Format Sample Library */}
                <div className="pl-sidebar-section-header">
                  <span>多格式示例库</span>
                </div>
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
              </>
            ) : (
              <>
                {outline.length === 0 ? (
                  <div className="pl-outline-empty">
                    当前文档没有可提取的目录大纲。
                    <br />
                    在 Markdown 中使用 <code># 标题</code>，或打开 Word / PDF / EPUB 即可自动生成大纲。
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
            <button type="button" className="pl-sidebar-primary-btn" onClick={handleOpenFiles}>
              <Upload size={13} />
              打开文档
            </button>
            {isTauriRuntime() && (
              <button type="button" className="pl-sidebar-primary-btn" onClick={handleOpenFolder}>
                <FolderOpen size={13} />
                目录
              </button>
            )}
          </div>
        </aside>

        {/* Main Viewer Stage */}
        <main className="pl-stage">
          {!activeDoc ? (
            <div className="pl-welcome">
              <div className="pl-welcome-inner">
                <div className="pl-welcome-head">
                  <img src="/favicon.svg" alt="Paperlight" />
                  <div>
                    <h1>Paperlight 轻笺</h1>
                    <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 2 }}>
                      免费 · 开源 · 轻量全格式本地文档空间
                    </div>
                  </div>
                </div>
                <p className="pl-welcome-lead">
                  像 Typora 一样安静纯粹地写作与阅读。直接将电脑里的 Markdown、Word、PDF、Excel、CSV、JSON、YAML、HTML、EPUB 或源代码文件拖入此窗口即可打开。
                </p>

                <div className="pl-welcome-actions">
                  <button
                    type="button"
                    className="pl-action-btn is-primary"
                    onClick={handleCreateNewMarkdown}
                  >
                    <FilePlus2 size={15} />
                    新建 Markdown
                  </button>
                  <button type="button" className="pl-action-btn" onClick={handleOpenFiles}>
                    <FolderOpen size={15} />
                    打开本地文件
                  </button>
                  <button
                    type="button"
                    className="pl-action-btn"
                    onClick={() => setPaletteOpen(true)}
                  >
                    <Command size={15} />
                    快捷命令 (Ctrl+K)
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
                  name={activeDoc.name}
                  binary={activeDoc.binaryContent}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                  onConvertToMarkdown={handleConvertToMarkdown}
                  scrollToHeadingId={scrollTarget?.id}
                />
              ) : activeDoc.format === 'pdf' && activeDoc.binaryContent ? (
                <PdfViewer
                  binary={activeDoc.binaryContent}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                  scrollToPage={scrollTarget?.index}
                />
              ) : activeDoc.format === 'spreadsheet' ? (
                <SpreadsheetViewer
                  name={activeDoc.name}
                  extension={activeDoc.extension}
                  textContent={activeDoc.textContent}
                  binaryContent={activeDoc.binaryContent}
                  onDirtyChange={() => handleMarkDirty(activeDoc.id)}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                  onConvertToMarkdown={handleConvertToMarkdown}
                />
              ) : activeDoc.format === 'json' || activeDoc.format === 'yaml' ? (
                <StructuredDataViewer
                  format={activeDoc.format}
                  content={activeDoc.textContent || ''}
                  onChange={(next) => handleUpdateText(activeDoc.id, next)}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                  onNotify={notify}
                />
              ) : activeDoc.format === 'html' ? (
                <HtmlViewer
                  content={activeDoc.textContent || ''}
                  onChange={(next) => handleUpdateText(activeDoc.id, next)}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                />
              ) : activeDoc.format === 'epub' && activeDoc.binaryContent ? (
                <EpubViewer
                  binary={activeDoc.binaryContent}
                  onOutlineChange={setOutline}
                  onStatsChange={setStats}
                  selectedChapterIndex={scrollTarget?.index}
                />
              ) : (
                <TextCodeViewer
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
              title="切换源码模式 (Ctrl+/)"
            >
              <Code2 size={12} />
              {sourceMode ? '源码模式' : '所见即所得'}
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
          <span>{THEMES.find((t) => t.id === theme)?.name}</span>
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
              支持 Markdown (.md)、Word (.docx)、PDF、Excel (.xlsx/.csv)、EPUB、JSON、YAML、HTML 与各类代码文件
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

      {/* Software Update Modal */}
      <UpdateModal
        open={updateModalOpen}
        initialResult={updateResult}
        onClose={() => setUpdateModalOpen(false)}
        onResultUpdate={setUpdateResult}
      />

      {/* Toast Notification */}
      {toast && <div className="pl-toast">{toast}</div>}
    </div>
  );
}
