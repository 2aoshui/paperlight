import * as yaml from 'js-yaml';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  GitFork,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { DocumentStats, OutlineItem } from '../../types/document';
import { computeTextStats } from '../../utils/formatDetector';
import { CodeEditor } from './CodeEditor';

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
  const [viewMode, setViewMode] = useState<'tree' | 'code'>('tree');
  const [filter, setFilter] = useState('');

  const parsed = useMemo(() => {
    try {
      const data = format === 'json' ? JSON.parse(content) : yaml.load(content);
      return { data, error: '' };
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : '语法解析失败' };
    }
  }, [content, format]);

  useEffect(() => {
    const s = computeTextStats(content);
    onStatsChange({
      label: `${format.toUpperCase()} ${parsed.error ? '· 语法错误' : '· 有效'}`,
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
  }, [content, format, parsed, onOutlineChange, onStatsChange]);

  const handleFormat = () => {
    if (parsed.error) return;
    if (format === 'json') {
      onChange(JSON.stringify(parsed.data, null, 2) + '\n');
    } else {
      onChange(yaml.dump(parsed.data, { indent: 2, lineWidth: 100 }));
    }
    onNotify('已完成美化格式化');
  };

  const handleConvertCopy = () => {
    if (parsed.error) return;
    const converted =
      format === 'json'
        ? yaml.dump(parsed.data, { indent: 2 })
        : JSON.stringify(parsed.data, null, 2);
    navigator.clipboard?.writeText(converted);
    onNotify(format === 'json' ? '已转换为 YAML 并复制到剪贴板' : '已转换为 JSON 并复制到剪贴板');
  };

  return (
    <div className="pl-viewer-container">
      <div className="pl-subbar">
        <div className="pl-subbar-group">
          <div className="pl-segmented">
            <button
              type="button"
              className={`pl-segmented-btn ${viewMode === 'tree' ? 'is-active' : ''}`}
              onClick={() => setViewMode('tree')}
            >
              <GitFork size={13} />
              结构树
            </button>
            <button
              type="button"
              className={`pl-segmented-btn ${viewMode === 'code' ? 'is-active' : ''}`}
              onClick={() => setViewMode('code')}
            >
              <Code2 size={13} />
              源码编辑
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
            disabled={Boolean(parsed.error)}
          >
            <Sparkles size={13} />
            格式化
          </button>
          <button
            type="button"
            className="pl-pill-btn"
            onClick={handleConvertCopy}
            disabled={Boolean(parsed.error)}
          >
            <ArrowLeftRight size={13} />
            复制为 {format === 'json' ? 'YAML' : 'JSON'}
          </button>
        </div>
      </div>

      {parsed.error && <div className="pl-banner is-error">解析错误：{parsed.error}</div>}

      {viewMode === 'tree' && !parsed.error ? (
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
        <CodeEditor value={content} extension={format} onChange={onChange} />
      )}
    </div>
  );
}
