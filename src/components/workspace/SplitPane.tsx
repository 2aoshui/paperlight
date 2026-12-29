import { ArrowLeftRight, FilePlus2, Save, X } from 'lucide-react';
import { lazy, useRef, useState } from 'react';
import { ViewerErrorBoundary } from '../ViewerErrorBoundary';
import type { PaperlightDocument as Doc } from '../../types/document';
import { canSplit, sourceKey, sourceOf, type FindRequest } from './library';

const Markdown = lazy(() => import('../viewers/MarkdownEditor').then((m) => ({ default: m.MarkdownEditor })));
const Code = lazy(() => import('../viewers/CodeEditor').then((m) => ({ default: m.CodeEditor })));
const Pdf = lazy(() => import('../viewers/PdfViewer').then((m) => ({ default: m.PdfViewer })));
const Epub = lazy(() => import('../viewers/EpubViewer').then((m) => ({ default: m.EpubViewer })));
const Word = lazy(() => import('../viewers/DocxViewer').then((m) => ({ default: m.DocxViewer })));
const ignore = () => {};

interface Props {
  doc: Doc;
  docs: Doc[];
  active: Doc;
  setDoc: (id: string | null) => void;
  create: () => void;
  swap: () => void;
  save: (doc: Doc) => void;
  change: (id: string, value: string, requiresManualSave?: boolean) => void;
  convert: (title: string, md: string) => void;
  onCitation: (id: string) => void;
  request: FindRequest | null;
}
export function SplitPane({ doc, docs, active, setDoc, create, swap, save, change, convert, onCitation, request }: Props) {
  const [source, setSource] = useState(false);
  const [width, setWidth] = useState(43);
  const side = useRef<HTMLElement>(null);
  const common = { onOutlineChange: ignore, onStatsChange: ignore, findRequest: request, readingKey: sourceKey(sourceOf(doc)) };
  const onChange = (text: string, requiresManualSave?: boolean) => change(doc.id, text, requiresManualSave);
  return <>
    <input aria-label="分屏宽度" type="range" min="24" max="74" value={width} onChange={(e) => setWidth(+e.target.value)}
      className="pl-split-grip" title="拖动调整分屏宽度"
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const right = side.current!.getBoundingClientRect();
        const left = document.querySelector('main.pl-stage')!.getBoundingClientRect();
        setWidth(Math.min(74, Math.max(24, (right.right - e.clientX) * 100 / (right.right - left.left))));
      }} />
    <aside className="pl-split-notes" aria-label="右侧分屏" ref={side}
      onKeyDownCapture={(e) => {
        if (doc.format === 'markdown' && (e.metaKey || e.ctrlKey) && e.key === '/') {
          e.stopPropagation();
          e.preventDefault();
          setSource((value) => !value);
        }
      }} style={{ flexGrow: width / (100 - width) }}>
      <div className="pl-split-bar">
        <select aria-label="选择右侧文档" value={doc.id} onChange={(e) => setDoc(e.target.value)}>
          {docs.filter((d) => d.id !== active.id && canSplit(d)).map((d) =>
            <option key={d.id} value={d.id}>{d.name}{d.isDirty ? ' ·' : ''}</option>)}
        </select>
        <button className="pl-icon-btn" title="新建分屏笔记" onClick={create}><FilePlus2 size={15}/></button>
        {canSplit(active) && <button className="pl-icon-btn" title="交换左右文档" onClick={swap}><ArrowLeftRight size={15}/></button>}
        {doc.textContent !== undefined && <button className="pl-icon-btn" title="保存右侧文档" onClick={() => save(doc)}><Save size={15}/></button>}
        <button className="pl-icon-btn" title="关闭分屏" onClick={() => setDoc(null)}><X size={15}/></button>
      </div>
      <ViewerErrorBoundary key={doc.id + ':' + doc.generation}>
        {doc.format === 'markdown' ? <Markdown {...common} docId={doc.id} documentPath={doc.path} content={doc.textContent ?? ''}
          sourceMode={source} onChange={onChange} onToggleSourceMode={() => setSource(!source)} onCitation={onCitation}
          focusMode={false} typewriterMode={false} /> :
          doc.format === 'pdf' && doc.binaryContent ? <Pdf {...common} binary={doc.binaryContent} printRef={null}/> :
          doc.format === 'epub' && doc.binaryContent ? <Epub {...common} binary={doc.binaryContent}/> :
          doc.format === 'docx' && doc.binaryContent ? <Word {...common} name={doc.name} binary={doc.binaryContent} onConvertToMarkdown={convert}/> :
          <Code readingKey={common.readingKey} findRequest={request} extension={doc.extension} value={doc.textContent ?? ''} onChange={onChange}/>}
      </ViewerErrorBoundary>
    </aside>
  </>;
}
