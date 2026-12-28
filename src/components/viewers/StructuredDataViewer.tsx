import * as yaml from 'js-yaml';
import {
  ArrowDownAZ,
  ArrowLeftRight,
  Braces,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  GitFork,
  Minimize2,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DocumentStats, OutlineItem } from '../../types/document';
import { computeTextStats } from '../../utils/formatDetector';
import { parseStructuredContent } from '../../utils/structuredDiagnostics';
import { CodeEditor, type CodeEditorDiagnostic, type CodeEditorHandle } from './CodeEditor';

interface StructuredDataViewerProps {
  format: 'json' | 'yaml';
  content: string;
  onChange: (next: string) => void;
  onOutlineChange: (outline: OutlineItem[]) => void;
  onStatsChange: (stats: DocumentStats) => void;
  onNotify: (msg: string) => void;
}

interface TreeNodeProps {
  label?: string;
  value: unknown;
  path: string;
  depth: number;
  filter: string;
  onCopy: (text: string) => void;
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort((a, b) =>
      a.localeCompare(b)
    )) {
      sorted[key] = sortKeysDeep((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

function matchesFilter(key: string | undefined, value: unknown, filter: string): boolean {
  if (!filter) return true;
  const f = filter.toLowerCase();
  if (key && key.toLowerCase().includes(f)) return true;
  if (value === null || value === undefined) return 'null'.includes(f);
  if (typeof value !== 'object') return String(value).toLowerCase().includes(f);
  if (Array.isArray(value)) return value.some((v, i) => matchesFilter(String(i), v, f));
  return Object.entries(value as Record<string, unknown>).some(([k, v]) =>
    matchesFilter(k, v, f)
  );
}

function JsonTreeNode({ label, value, path, depth, filter, onCopy }: TreeNodeProps) {
  const [collapsed, setCollapsed] = useState(depth > 2);

  if (!matchesFilter(label, value, filter)) return null;

  const isObj = value !== null && typeof value === 'object';
  const isArr = Array.isArray(value);

  if (!isObj) {
    let valEl: React.ReactNode;
    if (value === null) {
      valEl = <span className="pl-tree-null">null</span>;
    } else if (typeof value === 'string') {
      valEl = <span className="pl-tree-str">&quot;{value}&quot;</span>;
    } else if (typeof value === 'number') {
      valEl = <span className="pl-tree-num">{value}</span>;
    } else if (typeof value === 'boolean') {
      valEl = <span className="pl-tree-bool">{String(value)}</span>;
    } else {
      valEl = <span>{String(value)}</span>;
    }

    return (
      <div className="pl-tree-row">
        <span style={{ width: 16, display: 'inline-block' }} />
        {label !== undefined && (
          <>
            <span className="pl-tree-key">{label}</span>
            <span style={{ color: 'var(--text-muted)' }}>:</span>
          </>
        )}
        {valEl}
        <button
          type="button"
          className="pl-sidebar-section-action"
          style={{ marginLeft: 'auto', opacity: 0.7 }}
          title={`复制路径 ${path}`}
          onClick={() => onCopy(typeof value === 'string' ? value : JSON.stringify(value))}
        >
          <Copy size={11} />
        </button>
      </div>
    );
  }

  const entries = isArr
    ? (value as unknown[]).map((v, i) => [String(i), v] as const)
    : Object.entries(value as Record<string, unknown>);

  const openBracket = isArr ? '[' : '{';
  const closeBracket = isArr ? ']' : '}';

  return (
    <div>
      <div className="pl-tree-row">
        <button
          type="button"
          className="pl-tree-toggle"
          onClick={() => setCollapsed((v) => !v)}
        >
          {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
        </button>
        {label !== undefined && (
          <>
            <span className="pl-tree-key">{label}</span>
            <span style={{ color: 'var(--text-muted)' }}>:</span>
          </>
        )}
        <span className="pl-tree-meta">
          {openBracket} {entries.length} {isArr ? '项' : '键'} {collapsed ? closeBracket : ''}
        </span>
      </div>

      {!collapsed && (
        <div className="pl-tree-node">
          {entries.map(([k, v]) => (
            <JsonTreeNode
              key={k}
              label={k}
              value={v}
              path={isArr ? `${path}[${k}]` : `${path}.${k}`}
              depth={depth + 1}
              filter={filter}
              onCopy={onCopy}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function StructuredDataViewer({
  format,
  content,
  onChange,
  onOutlineChange,
  onStatsChange,
  onNotify,
}: StructuredDataViewerProps) {
  // Default to Source Code editor so users can immediately paste, format, minify, or find/replace
  const [viewMode, setViewMode] = useState<'code' | 'tree'>('code');
  const [filter, setFilter] = useState('');
  const editorRef = useRef<CodeEditorHandle>(null);

  const isEmpty = content.trim().length === 0;

  const parsed = useMemo(() => parseStructuredContent(format, content), [content, format]);

  const diagnostics = useMemo<CodeEditorDiagnostic[]>(
    () => (parsed.diagnostic ? [parsed.diagnostic] : []),
    [parsed.diagnostic]
  );

  const hasError = Boolean(parsed.diagnostic);

  useEffect(() => {
    const s = computeTextStats(content);
    const statusLabel = isEmpty
      ? `${format.toUpperCase()} · 空白（直接粘贴内容即可格式化与校验）`
      : parsed.diagnostic
        ? `${format.toUpperCase()} · 第 ${parsed.diagnostic.line} 行语法异常`
        : `${format.toUpperCase()} · 有效`;
    onStatsChange({
      label: statusLabel,
      lines: s.lines,
      chars: s.chars,
    });

    if (parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)) {
      const keys = Object.keys(parsed.data as Record<string, unknown>);
      onOutlineChange(
        keys.map((k, idx) => ({
          id: `key-${idx}`,
          level: 1,
          text: k,
        }))
      );
    } else {
      onOutlineChange([]);
    }
  }, [content, format, isEmpty, parsed, onOutlineChange, onStatsChange]);

  const handleFormat = () => {
    if (isEmpty || hasError) return;
    if (format === 'json') {
      onChange(JSON.stringify(parsed.data, null, 2) + '\n');
    } else {
      onChange(yaml.dump(parsed.data, { indent: 2, lineWidth: 100 }));
    }
    onNotify('已完成格式化美化');
  };

  const handleMinify = () => {
    if (format !== 'json' || isEmpty || hasError) return;
    onChange(JSON.stringify(parsed.data));
    onNotify('已压缩为单行 JSON');
  };

  const handleSortKeys = () => {
    if (isEmpty || hasError) return;
    const sorted = sortKeysDeep(parsed.data);
    if (format === 'json') {
      onChange(JSON.stringify(sorted, null, 2) + '\n');
    } else {
      onChange(yaml.dump(sorted, { indent: 2, lineWidth: 100 }));
    }
    onNotify('已按键名 A–Z 排序');
  };

  const handleToggleEscape = () => {
    if (format !== 'json' || isEmpty) return;
    const trimmed = content.trim();
    // Case 1: Content is a JSON-encoded string literal like "{\"a\":1}" -> unescape & format
    if (!hasError && typeof parsed.data === 'string') {
      try {
        const inner = JSON.parse(parsed.data);
        onChange(JSON.stringify(inner, null, 2) + '\n');
        onNotify('已去除转义并格式化 JSON');
        return;
      } catch {
        // Fall through
      }
    }
    // Case 2: Raw escaped JSON without outer quotes like {\"a\":1} -> unescape
    if (trimmed.includes('\\"')) {
      try {
        const unescaped = JSON.parse(`"${trimmed.replace(/(^"|"$)/g, '')}"`);
        const inner = JSON.parse(unescaped);
        onChange(JSON.stringify(inner, null, 2) + '\n');
        onNotify('已去除转义并格式化 JSON');
        return;
      } catch {
        // Fall through to escaping
      }
    }
    // Case 3: Valid JSON object/array -> escape into a compact JSON string literal
    if (!hasError) {
      onChange(JSON.stringify(JSON.stringify(parsed.data)));
      onNotify('已转义为 JSON 字符串');
    }
  };

  const handleFindReplace = () => {
    if (viewMode !== 'code') {
      setViewMode('code');
      requestAnimationFrame(() => editorRef.current?.openFindReplace(true));
      return;
    }
    editorRef.current?.openFindReplace(true);
  };

  const handleConvertCopy = () => {
    if (isEmpty || hasError) return;
    const converted =
      format === 'json'
        ? yaml.dump(parsed.data, { indent: 2 })
        : JSON.stringify(parsed.data, null, 2);
    navigator.clipboard?.writeText(converted);
    onNotify(format === 'json' ? '已转换为 YAML 并复制到剪贴板' : '已转换为 JSON 并复制到剪贴板');
  };

  const canTransform = !isEmpty && !hasError;

  return (
    <div className="pl-viewer-container">
      <div className="pl-subbar">
        <div className="pl-subbar-group">
          <div className="pl-segmented">
            <button
              type="button"
              className={`pl-segmented-btn ${viewMode === 'code' ? 'is-active' : ''}`}
              onClick={() => setViewMode('code')}
            >
              <Code2 size={13} />
              源码编辑
            </button>
            <button
              type="button"
              className={`pl-segmented-btn ${viewMode === 'tree' ? 'is-active' : ''}`}
              onClick={() => setViewMode('tree')}
              disabled={isEmpty || hasError}
              title={
                isEmpty
                  ? '粘贴有效内容后可查看结构树'
                  : hasError
                    ? '修正红色标记处的语法异常后可切换结构树'
                    : '可视化折叠结构树'
              }
            >
              <GitFork size={13} />
              结构树
            </button>
          </div>

          {viewMode === 'tree' && (
            <input
              type="text"
              className="pl-search-input"
              placeholder="过滤键名或值…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          )}
        </div>

        <div className="pl-subbar-group">
          <button
            type="button"
            className="pl-pill-btn"
            onClick={handleFormat}
            disabled={!canTransform}
            title="格式化美化（2 空格缩进）"
          >
            <Sparkles size={13} />
            格式化
          </button>

          {format === 'json' && (
            <button
              type="button"
              className="pl-pill-btn"
              onClick={handleMinify}
              disabled={!canTransform}
              title="去除换行与空格，压缩成一行"
            >
              <Minimize2 size={13} />
              压缩一行
            </button>
          )}

          {format === 'json' && (
            <button
              type="button"
              className="pl-pill-btn"
              onClick={handleToggleEscape}
              disabled={isEmpty}
              title="智能转义 / 去除转义"
            >
              <Braces size={13} />
              转义/去转义
            </button>
          )}

          <button
            type="button"
            className="pl-pill-btn"
            onClick={handleSortKeys}
            disabled={!canTransform}
            title="按键名 A–Z 排序"
          >
            <ArrowDownAZ size={13} />
            键排序
          </button>

          <button
            type="button"
            className="pl-pill-btn"
            onClick={handleFindReplace}
            title="查找与全局替换 (Ctrl+F / Ctrl+H)"
          >
            <Search size={13} />
            查找替换
          </button>

          <button
            type="button"
            className="pl-pill-btn"
            onClick={handleConvertCopy}
            disabled={!canTransform}
            title={`转换为 ${format === 'json' ? 'YAML' : 'JSON'} 并复制`}
          >
            <ArrowLeftRight size={13} />
            转 {format === 'json' ? 'YAML' : 'JSON'}
          </button>

          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => {
              navigator.clipboard?.writeText(content);
              onNotify('已复制全部内容');
            }}
            disabled={isEmpty}
            title="复制全文"
          >
            <Copy size={13} />
            复制
          </button>

          <button
            type="button"
            className="pl-pill-btn"
            onClick={() => {
              onChange('');
              setViewMode('code');
              requestAnimationFrame(() => editorRef.current?.focus());
            }}
            disabled={isEmpty}
            title="清空内容"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      <div className="pl-structured-stage">
        {viewMode === 'tree' && canTransform ? (
          <div className="pl-tree-scroll">
            <JsonTreeNode
              value={parsed.data}
              path="$"
              depth={0}
              filter={filter}
              onCopy={(txt) => {
                navigator.clipboard?.writeText(txt);
                onNotify('已复制到剪贴板');
              }}
            />
          </div>
        ) : (
          <CodeEditor
            ref={editorRef}
            value={content}
            extension={format}
            diagnostics={diagnostics}
            placeholder={
              format === 'json'
                ? '直接在此粘贴或输入 JSON 内容… 支持格式化、压缩一行、转义/去转义、键排序、全局查找替换与结构树视图'
                : '直接在此粘贴或输入 YAML 内容… 支持语法校验、格式化、键排序、查找替换与结构树视图'
            }
            onChange={onChange}
          />
        )}

        {!isEmpty && parsed.diagnostic && (
          <button
            type="button"
            className="pl-editor-error-chip"
            title={`${parsed.diagnostic.message}\n点击定位到第 ${parsed.diagnostic.line} 行第 ${parsed.diagnostic.col} 列`}
            onClick={() => {
              if (viewMode !== 'code') {
                setViewMode('code');
                requestAnimationFrame(() =>
                  editorRef.current?.jumpToPosition(parsed.diagnostic!.from)
                );
              } else {
                editorRef.current?.jumpToPosition(parsed.diagnostic!.from);
              }
            }}
          >
            <span className="pl-editor-error-dot" />
            <span className="pl-editor-error-loc">
              第 {parsed.diagnostic.line} 行:{parsed.diagnostic.col}
            </span>
            <span className="pl-editor-error-text">{parsed.diagnostic.shortMessage}</span>
          </button>
        )}
      </div>
    </div>
  );
}
