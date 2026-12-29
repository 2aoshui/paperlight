import {
  ChevronLeft,
  ChevronRight,
  FileEdit,
  Maximize2,
  Minimize2,
  PanelLeft,
  Play,
  Printer,
  Search,
  StickyNote,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { DocumentStats, OutlineItem } from '../../types/document';
import {
  parsePresentation,
  type ParsedPresentation,
  type PresentationSlide,
  type SlideElement,
  type SlideParagraph,
} from '../../utils/presentationParser';

interface PresentationViewerProps {
  name: string;
  extension: string;
  binary: Uint8Array;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
  onConvertToMarkdown: (title: string, markdown: string) => void;
  scrollToSlide?: number | null;
  scrollNonce?: number;
  readingKey?: string;
  findRequest?: { nonce: number; query?: string } | null;
}

function renderParagraphs(
  paragraphs: SlideParagraph[],
  scale: number,
  highlightQuery?: string
) {
  const q = highlightQuery?.trim().toLowerCase() || '';

  return paragraphs.map((p, pIdx) => {
    const hasContent = p.runs.some((r) => r.text.length > 0);
    if (!hasContent) {
      return <div key={pIdx} style={{ height: `${Math.max(4, 12 * scale)}px` }} />;
    }

    const indentPx = (p.level || 0) * 18 * scale;
    const marginTop = p.spaceBeforePt ? p.spaceBeforePt * scale : 0;
    const marginBottom = p.spaceAfterPt !== undefined ? p.spaceAfterPt * scale : 4 * scale;

    return (
      <div
        key={pIdx}
        className="pl-ppt-para"
        style={{
          textAlign: p.align || 'left',
          paddingLeft: `${indentPx}px`,
          marginTop: `${marginTop}px`,
          marginBottom: `${marginBottom}px`,
          display: p.bullet ? 'flex' : 'block',
          alignItems: 'flex-start',
          gap: p.bullet ? `${6 * scale}px` : undefined,
        }}
      >
        {p.bullet && (
          <span
            className="pl-ppt-bullet"
            style={{
              fontSize: `${Math.max(6, (p.runs[0]?.fontSizePt || 16) * scale)}px`,
              color: p.runs[0]?.color || '#24221e',
              lineHeight: 1.38,
              flexShrink: 0,
            }}
          >
            {p.bullet}
          </span>
        )}
        <div style={{ flex: 1, minWidth: 0, wordBreak: 'break-word', lineHeight: 1.38 }}>
          {p.runs.map((run, rIdx) => {
            if (run.text === '\n') return <br key={rIdx} />;
            const fontSizePx = Math.max(5, (run.fontSizePt || 16) * scale);
            const isMatch = q.length > 0 && run.text.toLowerCase().includes(q);
            const style: React.CSSProperties = {
              fontSize: `${fontSizePx}px`,
              fontWeight: run.bold ? 700 : 400,
              fontStyle: run.italic ? 'italic' : 'normal',
              textDecoration:
                [run.underline ? 'underline' : '', run.strike ? 'line-through' : '']
                  .filter(Boolean)
                  .join(' ') || undefined,
              color: run.color || '#24221e',
              fontFamily: run.fontFamily || undefined,
              backgroundColor: isMatch ? 'rgba(245, 194, 66, 0.45)' : undefined,
              borderRadius: isMatch ? '2px' : undefined,
            };

            if (run.link) {
              return (
                <a
                  key={rIdx}
                  href={run.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ ...style, textDecoration: 'underline' }}
                  onClick={(e) => e.stopPropagation()}
                >
                  {run.text}
                </a>
              );
            }
            return (
              <span key={rIdx} style={style}>
                {run.text}
              </span>
            );
          })}
        </div>
      </div>
    );
  });
}

const SlideCanvas = memo(function SlideCanvas({
  slide,
  slideWidthPt,
  slideHeightPt,
  widthPx,
  highlightQuery,
}: {
  slide: PresentationSlide;
  slideWidthPt: number;
  slideHeightPt: number;
  widthPx: number;
  highlightQuery?: string;
}) {
  const aspectRatio = slideHeightPt / (slideWidthPt || 960);
  const heightPx = widthPx * aspectRatio;
  // 1 pt = 1.333px at 96dpi; scale relative to slideWidthPt so typography matches PowerPoint proportions
  const scale = widthPx / (slideWidthPt || 960);

  const bgStyle: React.CSSProperties = {
    width: `${widthPx}px`,
    height: `${heightPx}px`,
    backgroundColor: slide.background.color || '#ffffff',
    backgroundImage: slide.background.imageUrl
      ? `url(${slide.background.imageUrl})`
      : slide.background.gradient || undefined,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
  };

  const renderElement = (el: SlideElement) => {
    const transforms: string[] = [];
    if (el.rotation) transforms.push(`rotate(${el.rotation}deg)`);
    if (el.flipH) transforms.push('scaleX(-1)');
    if (el.flipV) transforms.push('scaleY(-1)');

    const baseStyle: React.CSSProperties = {
      position: 'absolute',
      left: `${el.x}%`,
      top: `${el.y}%`,
      width: `${el.w}%`,
      height: `${el.h}%`,
      transform: transforms.length > 0 ? transforms.join(' ') : undefined,
      transformOrigin: 'center center',
    };

    if (el.kind === 'image') {
      return (
        <div key={el.id} style={baseStyle}>
          <img
            src={el.src}
            alt={el.alt || ''}
            draggable={false}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              display: 'block',
            }}
          />
        </div>
      );
    }

    if (el.kind === 'table') {
      return (
        <div key={el.id} style={{ ...baseStyle, overflow: 'hidden' }}>
          <table className="pl-ppt-table">
            <tbody>
              {el.rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => {
                    if (cell.hMergeContinue || cell.vMergeContinue) return null;
                    return (
                      <td
                        key={cIdx}
                        colSpan={cell.colSpan}
                        rowSpan={cell.rowSpan}
                        style={{
                          width: el.colWidthsPct[cIdx] ? `${el.colWidthsPct[cIdx]}%` : undefined,
                          background: cell.fill || (rIdx === 0 ? 'rgba(184,93,59,0.12)' : '#ffffff'),
                          borderColor: cell.borderColor || '#d4d0c8',
                          verticalAlign: cell.valign || 'middle',
                          padding: `${Math.max(2, 4 * scale)}px ${Math.max(3, 6 * scale)}px`,
                        }}
                      >
                        {renderParagraphs(cell.paragraphs, scale, highlightQuery)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    // Shape / TextBox
    const isLine = el.geom === 'line' || el.geom === 'straightConnector1';
    if (isLine) {
      return (
        <div
          key={el.id}
          style={{
            ...baseStyle,
            borderTop: `${Math.max(1, (el.strokeWidthPt || 1.5) * scale)}px solid ${el.stroke || '#666'}`,
            height: 0,
          }}
        />
      );
    }

    const justifyContent =
      el.valign === 'middle' ? 'center' : el.valign === 'bottom' ? 'flex-end' : 'flex-start';

    const clipPath =
      el.geom === 'triangle'
        ? 'polygon(50% 0%, 0% 100%, 100% 100%)'
        : el.geom === 'diamond'
          ? 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)'
          : el.geom === 'rightArrow'
            ? 'polygon(0% 25%, 65% 25%, 65% 0%, 100% 50%, 65% 100%, 65% 75%, 0% 75%)'
            : undefined;

    return (
      <div
        key={el.id}
        style={{
          ...baseStyle,
          background: el.fill && el.fill !== 'transparent' ? el.fill : 'transparent',
          border:
            el.stroke && el.strokeWidthPt
              ? `${Math.max(1, el.strokeWidthPt * scale)}px solid ${el.stroke}`
              : undefined,
          borderRadius: el.borderRadiusPx ? `${el.borderRadiusPx * scale}px` : undefined,
          clipPath,
          display: 'flex',
          flexDirection: 'column',
          justifyContent,
          padding: `${Math.max(1, 4 * scale)}px ${Math.max(2, 8 * scale)}px`,
          overflow: 'hidden',
        }}
      >
        {renderParagraphs(el.paragraphs, scale, highlightQuery)}
      </div>
    );
  };

  return (
    <div className="pl-ppt-slide-surface" style={bgStyle}>
      {slide.elements.map(renderElement)}
    </div>
  );
});

const Thumbnails = memo(function Thumbnails({
  parsed, currentIndex, matches, query, onSelect,
}: {
  parsed: ParsedPresentation;
  currentIndex: number;
  matches: number[];
  query: string;
  onSelect: (index: number) => void;
}) {
  const strip = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(() => new Set<number>());
  const hits = useMemo(() => new Set(matches), [matches]);
  const { slideWidthPt, slideHeightPt, slides } = parsed;
  const height = 148 * slideHeightPt / (slideWidthPt || 960);

  useEffect(() => {
    const root = strip.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      setVisible((prev) => {
        const next = new Set(prev);
        for (const entry of entries) {
          const index = Number(entry.target.getAttribute('data-slide'));
          if (entry.isIntersecting) next.add(index);
          else next.delete(index);
        }
        return next;
      });
    }, { root, rootMargin: '240px 0px' });
    for (const item of Array.from(root.children)) observer.observe(item);
    return () => observer.disconnect();
  }, [slides]);

  useEffect(() => {
    strip.current?.children[currentIndex]?.scrollIntoView({ block: 'nearest' });
  }, [currentIndex]);

  return (
    <aside ref={strip} className="pl-ppt-thumbs">
      {slides.map((slide, idx) => {
        const isActive = idx === currentIndex;
        const isMatched = hits.has(idx);
        return (
          <button
            key={slide.index}
            type="button"
            className={`pl-ppt-thumb-item ${isActive ? 'is-active' : ''} ${isMatched ? 'is-matched' : ''}`}
            style={{ flexShrink: 0 }}
            data-slide={idx}
            aria-label={`第 ${idx + 1} 页 ${slide.title}`}
            onClick={() => onSelect(idx)}
          >
            <span className="pl-ppt-thumb-num">{idx + 1}</span>
            <div className="pl-ppt-thumb-frame" style={{ width: 150, height: height + 2 }}>
              {(isActive || visible.has(idx) || typeof IntersectionObserver === 'undefined') && (
                <SlideCanvas
                  slide={slide}
                  slideWidthPt={slideWidthPt}
                  slideHeightPt={slideHeightPt}
                  widthPx={148}
                  highlightQuery={isMatched ? query : ''}
                />
              )}
            </div>
          </button>
        );
      })}
    </aside>
  );
});

export function PresentationViewer({
  name,
  extension,
  binary,
  onOutlineChange,
  onStatsChange,
  onConvertToMarkdown,
  scrollToSlide, readingKey, findRequest,
  scrollNonce,
}: PresentationViewerProps) {
  const [parsed, setParsed] = useState<ParsedPresentation | null>(null);
  const [error, setError] = useState('');
  const key = 'pl_slide_position:' + readingKey;
  const [currentIndex, setCurrentIndex] = useState(0);
  const [showThumbs, setShowThumbs] = useState(true);
  const [showNotes, setShowNotes] = useState(true);
  const [zoomMode, setZoomMode] = useState<'fit' | 'manual'>('fit');
  const [manualZoom, setManualZoom] = useState(1);
  const [stageSize, setStageSize] = useState({ width: 900, height: 540 });
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [printing, setPrinting] = useState(false);

  // Fullscreen Slideshow State
  const [presenting, setPresenting] = useState(false);
  const [screenCurtain, setScreenCurtain] = useState<'none' | 'black' | 'white'>('none');
  const [viewportSize, setViewportSize] = useState({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720,
  });

  const stageRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const jumpDigitsRef = useRef('');
  const jumpTimerRef = useRef<number | null>(null);
  const enteredNativeFsAtRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let cleanupFn: (() => void) | null = null;

    parsePresentation(binary, extension)
      .then((res) => {
        if (cancelled) {
          res.cleanup();
          return;
        }
        cleanupFn = res.cleanup;
        setParsed(res);
        setError('');
        const restored = readingKey ? Number(localStorage.getItem(key)) || 0 : 0;
        setCurrentIndex(Math.max(0, Math.min(res.slides.length - 1, restored)));
        onOutlineChange(
          res.slides.map((s, idx) => ({
            id: `pl-ppt-slide-${idx + 1}`,
            level: 1,
            text: `${idx + 1}. ${s.title}`,
            targetIndex: idx + 1,
          }))
        );
        onStatsChange({
          label: `${extension.toUpperCase()} 演示文稿`,
          pages: res.slides.length,
          currentPage: Math.max(1, Math.min(res.slides.length, restored + 1)),
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '演示文稿解析失败');
        onStatsChange({ label: `${extension.toUpperCase()} 演示文稿` });
      });

    return () => {
      cancelled = true;
      cleanupFn?.();
    };
  }, [binary, extension, onOutlineChange, onStatsChange, key, readingKey]);

  const slides = useMemo(() => parsed?.slides || [], [parsed]);
  const totalSlides = slides.length;
  const activeSlide = slides[currentIndex] || null;

  // The app menu, keyboard shortcut and viewer all use window.print().
  // Commit every slide synchronously before the browser snapshots print layout.
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);

  const goToSlide = useCallback(
    (idx: number) => {
      if (totalSlides === 0) return;
      const clamped = Math.max(0, Math.min(totalSlides - 1, idx));
      setCurrentIndex(clamped);
      onStatsChange({
        label: `${extension.toUpperCase()} 演示文稿`,
        pages: totalSlides,
        currentPage: clamped + 1,
      });
    },
    [totalSlides, extension, onStatsChange]
  );

  // Sync outline clicks from App
  useEffect(() => {
    if (scrollToSlide && scrollToSlide >= 1 && scrollToSlide <= totalSlides) {
      const target = scrollToSlide - 1;
      const raf = requestAnimationFrame(() => goToSlide(target));
      return () => cancelAnimationFrame(raf);
    }
  }, [scrollToSlide, scrollNonce, totalSlides, goToSlide]);

  // Measure main stage for responsive Fit zoom
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [parsed, showThumbs, showNotes]);

  // Track window size for fullscreen presentation
  useEffect(() => {
    if (!presenting) return;
    const onResize = () =>
      setViewportSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [presenting]);

  const startPresentation = useCallback(
    (fromBeginning: boolean) => {
      if (totalSlides === 0) return;
      if (fromBeginning) goToSlide(0);
      enteredNativeFsAtRef.current = 0;
      setViewportSize({ width: window.innerWidth, height: window.innerHeight });
      setScreenCurtain('none');
      setPresenting(true);
      document.documentElement.requestFullscreen?.().catch(() => {});
    },
    [totalSlides, goToSlide]
  );

  const stopPresentation = useCallback(() => {
    enteredNativeFsAtRef.current = 0;
    setPresenting(false);
    setScreenCurtain('none');
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  // Sync only if user stayed in native fullscreen and then exited via browser Esc
  useEffect(() => {
    const onFsChange = () => {
      if (document.fullscreenElement) {
        enteredNativeFsAtRef.current = Date.now();
      } else if (
        enteredNativeFsAtRef.current > 0 &&
        Date.now() - enteredNativeFsAtRef.current > 800 &&
        presenting
      ) {
        enteredNativeFsAtRef.current = 0;
        setPresenting(false);
        setScreenCurtain('none');
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [presenting]);

  // Build the search text once when opening search, not on every keystroke.
  const searchText = useMemo(() => {
    if (!searchOpen) return [];
    return slides.map((s) => {
      const textParts: string[] = [s.title, s.notes];
      for (const el of s.elements) {
        if (el.kind === 'shape') {
          textParts.push(...el.paragraphs.map((p) => p.runs.map((r) => r.text).join('')));
        } else if (el.kind === 'table') {
          for (const row of el.rows) {
            for (const c of row) {
              textParts.push(...c.paragraphs.map((p) => p.runs.map((r) => r.text).join('')));
            }
          }
        }
      }
      return textParts.join('\n').toLowerCase();
    });
  }, [slides, searchOpen]);

  const matchedSlideIndices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const hits: number[] = [];
    searchText.forEach((text, idx) => {
      if (text.includes(q)) hits.push(idx);
    });
    return hits;
  }, [searchText, searchQuery]);

  useEffect(() => {
    if (totalSlides && readingKey) localStorage.setItem(key, String(currentIndex));
  }, [key, currentIndex, totalSlides, readingKey]);

  useEffect(() => {
    if (!findRequest) return;
    const raf = requestAnimationFrame(() => {
      setSearchOpen(true);
      if (findRequest.query !== undefined) setSearchQuery(findRequest.query);
      requestAnimationFrame(() => searchInputRef.current?.focus());
    });
    return () => cancelAnimationFrame(raf);
  }, [findRequest]);

  // WPS Presentation Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.pl-split-notes, .pl-sidebar, dialog, .pl-modal-backdrop')) return;
      const isInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      const mod = e.metaKey || e.ctrlKey;

      // F5: Start from slide 1 | Shift+F5: Start from current slide (WPS Presentation classic)
      if (e.key === 'F5') {
        e.preventDefault();
        startPresentation(!e.shiftKey);
        return;
      }

      if (presenting) {
        if (e.key === 'Escape') {
          e.preventDefault();
          stopPresentation();
          return;
        }
        if (e.key.toLowerCase() === 'b') {
          e.preventDefault();
          setScreenCurtain((c) => (c === 'black' ? 'none' : 'black'));
          return;
        }
        if (e.key.toLowerCase() === 'w') {
          e.preventDefault();
          setScreenCurtain((c) => (c === 'white' ? 'none' : 'white'));
          return;
        }
        if (/^[0-9]$/.test(e.key)) {
          jumpDigitsRef.current += e.key;
          if (jumpTimerRef.current) window.clearTimeout(jumpTimerRef.current);
          jumpTimerRef.current = window.setTimeout(() => {
            jumpDigitsRef.current = '';
          }, 1500);
          return;
        }
        if (e.key === 'Enter' && jumpDigitsRef.current) {
          e.preventDefault();
          const num = Number(jumpDigitsRef.current);
          jumpDigitsRef.current = '';
          if (num >= 1 && num <= totalSlides) goToSlide(num - 1);
          return;
        }
        if (
          e.key === 'ArrowRight' ||
          e.key === 'ArrowDown' ||
          e.key === 'PageDown' ||
          e.key === ' ' ||
          e.key === 'Enter'
        ) {
          e.preventDefault();
          setScreenCurtain('none');
          goToSlide(currentIndex + 1);
          return;
        }
        if (
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowUp' ||
          e.key === 'PageUp' ||
          e.key === 'Backspace'
        ) {
          e.preventDefault();
          setScreenCurtain('none');
          goToSlide(currentIndex - 1);
          return;
        }
        if (e.key === 'Home') {
          e.preventDefault();
          goToSlide(0);
          return;
        }
        if (e.key === 'End') {
          e.preventDefault();
          goToSlide(totalSlides - 1);
          return;
        }
        return;
      }

      // Non-presenting viewer shortcuts
      if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        requestAnimationFrame(() => searchInputRef.current?.focus());
        return;
      }
      if (mod && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        setZoomMode('manual');
        setManualZoom((z) => Math.min(2, +(z + 0.15).toFixed(2)));
        return;
      }
      if (mod && e.key === '-') {
        e.preventDefault();
        setZoomMode('manual');
        setManualZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)));
        return;
      }
      if (mod && e.key === '0') {
        e.preventDefault();
        setZoomMode('fit');
        setManualZoom(1);
        return;
      }
      if (isInput) return;

      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        goToSlide(currentIndex + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        goToSlide(currentIndex - 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        goToSlide(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        goToSlide(totalSlides - 1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [presenting, currentIndex, totalSlides, goToSlide, startPresentation, stopPresentation]);

  const computeSlideWidthPx = (containerW: number, containerH: number, padX: number, padY: number) => {
    const sw = parsed?.slideWidthPt || 960;
    const sh = parsed?.slideHeightPt || 540;
    const availW = Math.max(240, containerW - padX);
    const availH = Math.max(160, containerH - padY);
    const fitW = Math.min(availW, (availH * sw) / sh);
    return zoomMode === 'fit' ? Math.floor(fitW) : Math.floor(fitW * manualZoom);
  };

  const mainSlideWidth = computeSlideWidthPx(stageSize.width, stageSize.height, 48, 48);

  const presentSlideWidth = (() => {
    const sw = parsed?.slideWidthPt || 960;
    const sh = parsed?.slideHeightPt || 540;
    return Math.floor(Math.min(viewportSize.width, (viewportSize.height * sw) / sh));
  })();

  const handleExportMarkdown = () => {
    if (!parsed) return;
    const title = name.replace(/\.[^.]+$/, '');
    const lines: string[] = [`# ${title}`, ''];
    parsed.slides.forEach((s, idx) => {
      lines.push(`## ${idx + 1}. ${s.title}`, '');
      for (const el of s.elements) {
        if (el.kind === 'shape') {
          for (const p of el.paragraphs) {
            const text = p.runs.map((r) => r.text).join('').trim();
            if (!text || text === s.title) continue;
            if (p.bullet) {
              const indent = '  '.repeat(p.level || 0);
              lines.push(`${indent}- ${text}`);
            } else {
              lines.push(text, '');
            }
          }
        } else if (el.kind === 'table' && el.rows.length > 0) {
          const esc = (t: string) => t.replace(/\|/g, '\\|').replace(/\n/g, ' ');
          const rowText = (r: typeof el.rows[number]) =>
            r.map((c) => esc(c.paragraphs.map((p) => p.runs.map((x) => x.text).join('')).join(' ')));
          const header = rowText(el.rows[0]);
          lines.push('', `| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`);
          for (let r = 1; r < el.rows.length; r++) {
            lines.push(`| ${rowText(el.rows[r]).join(' | ')} |`);
          }
          lines.push('');
        }
      }
      if (s.notes.trim()) {
        lines.push('', `> 演讲者备注：${s.notes.trim().replace(/\n/g, ' ')}`, '');
      }
      lines.push('', '---', '');
    });
    onConvertToMarkdown(`${title}.md`, lines.join('\n'));
  };

  if (error) {
    return <div className="pl-banner is-error">{error}</div>;
  }

  if (!parsed) {
    return <div className="pl-banner">正在解析演示文稿…</div>;
  }

  return (
    <div className="pl-viewer-container">
      {/* Sub-toolbar */}
      <div className="pl-subbar">
        <div className="pl-subbar-group">
          <button
            type="button"
            className={`pl-pill-btn ${showThumbs ? 'is-active' : ''}`}
            onClick={() => setShowThumbs((v) => !v)}
            title="切换左侧缩略图栏"
          >
            <PanelLeft size={13} />
            缩略图
          </button>

          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => goToSlide(currentIndex - 1)}
            disabled={currentIndex <= 0}
            title="上一页 (← / PageUp)"
          >
            <ChevronLeft size={14} />
          </button>
          <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', minWidth: 58, textAlign: 'center' }}>
            {totalSlides > 0 ? `${currentIndex + 1} / ${totalSlides}` : '0 / 0'}
          </span>
          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => goToSlide(currentIndex + 1)}
            disabled={currentIndex >= totalSlides - 1}
            title="下一页 (→ / PageDown)"
          >
            <ChevronRight size={14} />
          </button>

          <button
            type="button"
            className={`pl-pill-btn ${showNotes ? 'is-active' : ''}`}
            onClick={() => setShowNotes((v) => !v)}
            title="显示/隐藏演讲者备注"
          >
            <StickyNote size={13} />
            备注
          </button>

          {searchOpen ? (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <input
                ref={searchInputRef}
                className="pl-search-input"
                style={{ width: 150 }}
                placeholder="搜索幻灯片…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearchOpen(false);
                    setSearchQuery('');
                  } else if (e.key === 'Enter' && matchedSlideIndices.length > 0) {
                    const nextHit =
                      matchedSlideIndices.find((i) => i > currentIndex) ?? matchedSlideIndices[0];
                    goToSlide(nextHit);
                  }
                }}
              />
              {searchQuery.trim() && (
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  {matchedSlideIndices.length} 页匹配
                </span>
              )}
              <button
                type="button"
                className="pl-icon-btn"
                onClick={() => {
                  setSearchOpen(false);
                  setSearchQuery('');
                }}
                title="关闭搜索"
              >
                <X size={13} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="pl-pill-btn"
              onClick={() => {
                setSearchOpen(true);
                requestAnimationFrame(() => searchInputRef.current?.focus());
              }}
              title="搜索文本 (Ctrl+F)"
            >
              <Search size={13} />
            </button>
          )}
        </div>

        <div className="pl-subbar-group">
          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => {
              setZoomMode('manual');
              setManualZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)));
            }}
            title="缩小 (Ctrl+-)"
          >
            <ZoomOut size={13} />
          </button>
          <button
            type="button"
            className={`pl-pill-btn ${zoomMode === 'fit' ? 'is-active' : ''}`}
            onClick={() => {
              setZoomMode('fit');
              setManualZoom(1);
            }}
            title="适应窗口 (Ctrl+0)"
          >
            {zoomMode === 'fit' ? '适应' : `${Math.round(manualZoom * 100)}%`}
          </button>
          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => {
              setZoomMode('manual');
              setManualZoom((z) => Math.min(2, +(z + 0.15).toFixed(2)));
            }}
            title="放大 (Ctrl+=)"
          >
            <ZoomIn size={13} />
          </button>

          <button
            type="button"
            className="pl-pill-btn is-primary"
            onClick={() => startPresentation(true)}
            title="从头放映 (F5) · Shift+F5 从当前页放映"
          >
            <Play size={12} />
            放映 (F5)
          </button>
          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => startPresentation(false)}
            title="从当前页放映 (Shift+F5)"
          >
            <Maximize2 size={12} />
            从当前页
          </button>
          <button type="button" className="pl-pill-btn" onClick={handleExportMarkdown}>
            <FileEdit size={13} />
            转为 Markdown
          </button>
          <button type="button" className="pl-pill-btn" onClick={() => window.print()} title="打印 / 导出 PDF (Ctrl+P)">
            <Printer size={13} />
          </button>
        </div>
      </div>

      {parsed.notice && (
        <div className="pl-ppt-notice">{parsed.notice}</div>
      )}

      {/* Workspace: Thumbnail Strip + Main Slide Stage + Notes */}
      <div className="pl-ppt-layout">
        {showThumbs && (
          <Thumbnails
            parsed={parsed}
            currentIndex={currentIndex}
            matches={matchedSlideIndices}
            query={searchQuery}
            onSelect={goToSlide}
          />
        )}

        <div className="pl-ppt-main">
          <div ref={stageRef} className="pl-ppt-stage" data-reading-page={currentIndex + 1}>
            {activeSlide && (
              <div className="pl-ppt-stage-card">
                <SlideCanvas
                  slide={activeSlide}
                  slideWidthPt={parsed.slideWidthPt}
                  slideHeightPt={parsed.slideHeightPt}
                  widthPx={mainSlideWidth}
                  highlightQuery={searchQuery}
                />
              </div>
            )}
          </div>

          {showNotes && (
            <div className="pl-ppt-notes">
              <div className="pl-ppt-notes-label">
                演讲者备注 · 第 {currentIndex + 1} 页
              </div>
              <div className="pl-ppt-notes-body">
                {activeSlide?.notes.trim() || '（本页无演讲者备注）'}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Print-only all slides view */}
      {printing && (
        <div className="pl-ppt-print-all" aria-hidden="true">
          {slides.map((s) => (
            <div key={s.index} className="pl-ppt-print-page">
              <SlideCanvas
                slide={s}
                slideWidthPt={parsed.slideWidthPt}
                slideHeightPt={parsed.slideHeightPt}
                widthPx={960}
              />
            </div>
          ))}
        </div>
      )}

      {/* Fullscreen Slideshow Overlay (portaled to document.body to sit above all chrome) */}
      {presenting &&
        activeSlide &&
        createPortal(
          <div
            className="pl-ppt-fullscreen"
            onClick={() => {
              if (screenCurtain !== 'none') {
                setScreenCurtain('none');
              } else if (currentIndex < totalSlides - 1) {
                goToSlide(currentIndex + 1);
              }
            }}
          >
            {screenCurtain === 'black' ? (
              <div className="pl-ppt-curtain is-black">黑屏（按 B 或点击恢复）</div>
            ) : screenCurtain === 'white' ? (
              <div className="pl-ppt-curtain is-white">白屏（按 W 或点击恢复）</div>
            ) : (
              <SlideCanvas
                slide={activeSlide}
                slideWidthPt={parsed.slideWidthPt}
                slideHeightPt={parsed.slideHeightPt}
                widthPx={presentSlideWidth}
              />
            )}

            <div className="pl-ppt-fs-hud" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => goToSlide(currentIndex - 1)}
                disabled={currentIndex <= 0}
                title="上一页 (←)"
              >
                <ChevronLeft size={16} />
              </button>
              <span>
                {currentIndex + 1} / {totalSlides}
              </span>
              <button
                type="button"
                onClick={() => goToSlide(currentIndex + 1)}
                disabled={currentIndex >= totalSlides - 1}
                title="下一页 (→ / 空格)"
              >
                <ChevronRight size={16} />
              </button>
              <button
                type="button"
                onClick={() => setScreenCurtain((c) => (c === 'black' ? 'none' : 'black'))}
                title="黑屏 (B)"
              >
                黑屏
              </button>
              <button
                type="button"
                onClick={() => setScreenCurtain((c) => (c === 'white' ? 'none' : 'white'))}
                title="白屏 (W)"
              >
                白屏
              </button>
              <button type="button" onClick={stopPresentation} title="退出放映 (ESC)">
                <Minimize2 size={15} />
                退出
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
