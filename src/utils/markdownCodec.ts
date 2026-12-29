import { Marked } from 'marked';
import TurndownService from 'turndown';

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

type MathRenderer = (latex: string, display: boolean) => string;
type DiagramRenderer = (code: string) => string;

function isMermaid(lang?: string) {
  return lang?.trim().toLowerCase() === 'mermaid';
}

// Let marked handle fences and inline code. Parsing extensions avoid repeated
// whole-document placeholder replacements and leave literal code untouched.
function createMarkdownParser(math: MathRenderer, diagram: DiagramRenderer) {
  return new Marked({
    gfm: true,
    renderer: {
      code({ lang, text }) {
        return isMermaid(lang) ? diagram(text) : false;
      },
    },
    extensions: [
      {
        name: 'mathBlock',
        level: 'block',
        start(src) {
          // Stop at the end of the current paragraph instead of searching
          // the rest of the document again for every paragraph.
          let i = src.indexOf('\n');
          while (i >= 0 && src[i + 1] !== '\n') {
            if (src.startsWith('$$', i + 1)) return i + 1;
            i = src.indexOf('\n', i + 1);
          }
        },
        tokenizer(src) {
          const match = /^ {0,3}\$\$((?:(?!\$\$)[\s\S])+)\$\$[ \t]*(?:\n|$)/.exec(src);
          if (match) return { type: 'mathBlock', raw: match[0], text: match[1].trim() };
        },
        renderer: (token) => math(token.text, true),
      },
      {
        name: 'mathInline',
        level: 'inline',
        start: (src) => src.indexOf('$'),
        tokenizer(src) {
          const match = /^\$(?!\$)((?:\\.|[^\\$\n])+)\$(?!\$)/.exec(src);
          if (!match) return;
          // In "$10 to $20" the second dollar starts another price. A price
          // followed by a real formula ("$10 and $x$") must not consume it.
          if (/^\d/.test(match[1]) &&
              (/\d/.test(src[match[0].length] ?? '') || /\s$/.test(match[1]))) return;
          return { type: 'mathInline', raw: match[0], text: match[1].trim() };
        },
        renderer: (token) => math(token.text, false),
      },
      {
        name: 'highlight',
        level: 'inline',
        start: (src) => src.indexOf('=='),
        tokenizer(src) {
          const match = /^==([^=\n]+)==/.exec(src);
          if (match) {
            return { type: 'highlight', raw: match[0], tokens: this.lexer.inlineTokens(match[1]) };
          }
        },
        renderer(token) {
          return '<mark>' + this.parser.parseInline(token.tokens || []) + '</mark>';
        },
      },
    ],
  });
}

const editorParser = createMarkdownParser(
  (latex, display) => display
    ? '<div data-type="math-block" data-latex="' + escapeAttr(latex) + '"></div>'
    : `<span data-type="math-inline" data-latex="${escapeAttr(latex)}">${escapeAttr(latex)}</span>`,
  (code) => '<div data-type="mermaid-block" data-code="' + escapeAttr(code) + '"></div>'
);

export function markdownToHtml(markdown: string): string {
  const html = editorParser.parse(markdown, { async: false });
  return html.includes('type="checkbox"') ? convertMarkedTaskListsToTipTap(html) : html;
}

// Only change actual image tokens. Re-rendering the entire file here would
// reformat the user's source and also rewrite examples inside literal code.
export async function mapMarkdownImages(markdown: string, map: (src: string) => Promise<string>) {
  if (!markdown.includes('![') && !/<img\b/i.test(markdown)) return markdown;
  type Span = { start: number; end: number; src: string; render: (next: string) => string };
  const spans: Span[] = [];
  const crlf = markdown.includes('\r\n');
  let cursor = 0;
  editorParser.walkTokens(editorParser.lexer(markdown), (token) => {
    if (!['code', 'codespan', 'escape', 'mathBlock', 'mathInline', 'image', 'html'].includes(token.type)) return;
    const raw = crlf ? token.raw.replaceAll('\n', '\r\n') : token.raw;
    const offset = markdown.indexOf(raw, cursor);
    if (offset < 0) {
      // Blockquotes and list items lose their indentation during tokenization.
      // Skip those literal lines so a later, identical real image is matched.
      if (token.type === 'code' || token.type === 'mathBlock') {
        for (const line of token.raw.split('\n')) {
          if (!line) continue;
          const pos = markdown.indexOf(line, cursor);
          if (pos >= 0) cursor = pos + line.length;
        }
      }
      return;
    }
    cursor = offset + raw.length;
    if (token.type === 'image') {
      const src = token.href;
      const direct = raw.indexOf('](');
      const destination = direct < 0 ? -1 : raw.indexOf(src, direct + 2);
      if (destination >= 0) {
        const start = offset + destination;
        spans.push({ start, end: start + src.length, src, render: (next) => next });
      } else {
        // Reference-style links may be shared with ordinary hyperlinks.
        const title = token.title ? ' "' + token.title.replaceAll('"', '\\"') + '"' : '';
        spans.push({ start: offset, end: cursor, src,
          render: (next) => '![' + token.text + '](' + next + title + ')' });
      }
    } else if (token.type === 'html' && !/^\s*<(?:pre|code|script|style|textarea|!)/i.test(raw)) {
      for (const match of raw.matchAll(/<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi)) {
        const src = match[1] || match[2] || match[3];
        const start = offset + match.index + match[0].lastIndexOf(src);
        spans.push({ start, end: start + src.length, src, render: (next) => next });
      }
    }
  });
  const replacements = new Map<string, string>();
  let last = 0;
  const parts: string[] = [];
  for (const span of spans) {
    const next = replacements.get(span.src) ?? await map(span.src);
    replacements.set(span.src, next);
    if (next === span.src) continue;
    parts.push(markdown.slice(last, span.start), span.render(next));
    last = span.end;
  }
  return parts.join('') + markdown.slice(last);
}

function convertMarkedTaskListsToTipTap(html: string): string {
  if (typeof DOMParser === 'undefined') return html;
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  const uls = Array.from(doc.querySelectorAll('ul'));
  for (const ul of uls) {
    const directLis = Array.from(ul.children).filter((el) => el.tagName === 'LI');
    const hasCheckbox = directLis.some((li) =>
      li.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]')
    );
    if (!hasCheckbox) continue;

    ul.setAttribute('data-type', 'taskList');
    for (const li of directLis) {
      const checkbox = li.querySelector(
        ':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]'
      ) as HTMLInputElement | null;
      if (checkbox) {
        const checked = checkbox.hasAttribute('checked');
        li.setAttribute('data-type', 'taskItem');
        li.setAttribute('data-checked', checked ? 'true' : 'false');
        checkbox.remove();
        // Trim leading whitespace left after checkbox removal
        if (li.firstChild && li.firstChild.nodeType === Node.TEXT_NODE) {
          li.firstChild.textContent = (li.firstChild.textContent || '').replace(/^\s+/, '');
        }
        // Wrap bare inline content in <p> as expected by TipTap TaskItem
        const firstEl = li.firstElementChild;
        if (!firstEl || firstEl.tagName !== 'P') {
          const p = doc.createElement('p');
          while (li.firstChild && li.firstChild.nodeName !== 'UL' && li.firstChild.nodeName !== 'OL') {
            p.appendChild(li.firstChild);
          }
          li.insertBefore(p, li.firstChild);
        }
      }
    }
  }

  return doc.body.innerHTML;
}

function serializeAtom(node: HTMLElement): string | undefined {
  switch (node.getAttribute('data-type')) {
    case 'math-block':
      return `\n\n$$\n${node.getAttribute('data-latex') ?? node.textContent}\n$$\n\n`;
    case 'math-inline':
      return `$${node.getAttribute('data-latex') ?? node.textContent}$`;
    case 'mermaid-block': {
      const code = node.getAttribute('data-code') ?? node.textContent ?? '';
      const fence = code.includes('```') ? '~~~' : '```';
      return `\n\n${fence}mermaid\n${code}\n${fence}\n\n`;
    }
  }
}

function createTurndown(): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    strongDelimiter: '**',
    // Turndown routes empty elements (including an enclosing paragraph with
    // just an inline atom) here before considering any custom node rules.
    blankReplacement: (content, node) => {
      const atom = serializeAtom(node);
      if (atom !== undefined) return atom;
      return (node as HTMLElement & { isBlock: boolean }).isBlock
        ? `\n\n${content}\n\n`
        : content;
    },
  });

  // Escape only ordinary text. Turndown bypasses escape for code, and atom
  // rules below write their own delimiters and raw data attributes.
  const escapeText = td.escape.bind(td);
  td.escape = (text) => escapeText(text).replace(/\$/g, '\\$');

  td.addRule('atom', {
    filter: (node) => {
      const type = node.getAttribute('data-type');
      return type === 'math-inline' || type === 'math-block' || type === 'mermaid-block';
    },
    replacement: (_content, node) => serializeAtom(node) || '',
  });

  // Markdown has no native underline delimiter. Keep the inline HTML tag.
  td.addRule('underline', {
    filter: 'u',
    replacement: (content) => `<u>${content}</u>`,
  });

  // Highlight <mark>
  td.addRule('highlight', {
    filter: 'mark',
    replacement: (content) => `==${content}==`,
  });

  // Strikethrough
  td.addRule('strikethrough', {
    filter: (node) => ['DEL', 'S', 'STRIKE'].includes(node.nodeName),
    replacement: (content) => `~~${content}~~`,
  });

  // TipTap Task List Items
  td.addRule('taskListItem', {
    filter: (node) =>
      node.nodeName === 'LI' && node.getAttribute('data-type') === 'taskItem',
    replacement: (content, node) => {
      const checked = (node as HTMLElement).getAttribute('data-checked') === 'true';
      const cleaned = content.trim().replace(/\n+/g, '\n  ');
      return `- [${checked ? 'x' : ' '}] ${cleaned}\n`;
    },
  });

  // Capture fully formatted cell Markdown during Turndown's bottom-up walk.
  // Reading textContent here would drop all links, marks and inline atoms.
  const cells = new WeakMap<Element, string>();
  td.addRule('tableCell', {
    filter: ['td', 'th'],
    replacement: (content, cell) => {
      cells.set(cell, content.trim().replace(/ *\n+/g, '<br>').replace(/\|/g, '\\|'));
      return '';
    },
  });

  td.addRule('gfmTable', {
    filter: 'table',
    replacement: (_content, node) => {
      const table = node as HTMLTableElement;
      const rows = Array.from(table.querySelectorAll('tr'));
      if (rows.length === 0) return '';

      const matrix = rows.map((tr) => Array.from(tr.children, (cell) => cells.get(cell) ?? ''));

      const colCount = Math.max(...matrix.map((r) => r.length));
      if (colCount === 0) return '';

      const padRow = (r: string[]) => {
        const out = [...r];
        while (out.length < colCount) out.push('');
        return `| ${out.join(' | ')} |`;
      };

      const header = padRow(matrix[0]);
      const sep = padRow(Array.from({ length: colCount }, (_, i) => {
        const cell = rows[0].children[i] as HTMLElement | undefined;
        const align = cell?.style.textAlign || cell?.getAttribute('align');
        return align === 'center' ? ':---:' : align === 'right' ? '---:' : align === 'left' ? ':---' : '---';
      }));
      const body = matrix.slice(1).map(padRow);
      return `\n\n${[header, sep, ...body].join('\n')}\n\n`;
    },
  });

  return td;
}

const turndownInstance = createTurndown();

export function htmlToMarkdown(html: string | DocumentFragment): string {
  return turndownInstance.turndown(html).trim() + '\n';
}

let diagramId = 0;

async function exportDiagram(code: string): Promise<string> {
  try {
    const { default: mermaid } = await import('mermaid');
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: 'neutral',
    });
    const { svg } = await mermaid.render(`pl-export-${++diagramId}`, code);
    return `<figure><img alt="Mermaid 图表" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}"></figure>`;
  } catch {
    // A malformed or unsupported diagram must still be readable offline.
    return `<pre><code class="language-mermaid">${escapeAttr(code)}</code></pre>`;
  }
}

/** Export static content without the editor's node views, scripts or external fonts. */
export async function buildMarkdownExportHtml(title: string, md: string, documentPath?: string): Promise<string> {
  if (documentPath && (md.includes('![') || /<img\b/i.test(md))) {
    const { inlineLocalImages } = await import('./markdownImages.ts');
    md = await inlineLocalImages(md, documentPath);
  }
  const katex = md.includes('$') ? (await import('katex')).default : null;
  const diagrams = new Map<string, string>();
  const parser = createMarkdownParser(
    (latex, displayMode) => {
      try {
        // Native MathML needs neither the KaTeX stylesheet nor its font files.
        return katex!.renderToString(latex, { displayMode, output: 'mathml', strict: false });
      } catch {
        return `<code>${escapeAttr(latex)}</code>`;
      }
    },
    (code) => diagrams.get(code)!
  );
  const tokens = parser.lexer(md);
  parser.walkTokens(tokens, (token) => {
    if (token.type === 'code' && isMermaid(token.lang)) diagrams.set(token.text, '');
  });
  // Mermaid renders into a temporary DOM container. Process diagrams in sequence.
  for (const code of diagrams.keys()) diagrams.set(code, await exportDiagram(code));
  return buildExportHtml(title, parser.parser(tokens));
}

/**
 * Generate a clean, self-contained HTML file suitable for exporting & sharing.
 */
export function buildExportHtml(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeAttr(title)}</title>
  <style>
    body {
      max-width: 780px;
      margin: 48px auto;
      padding: 0 24px 80px;
      font-family: -apple-system, BlinkMacSystemFont, "Noto Sans SC", "Segoe UI", sans-serif;
      font-size: 16px;
      line-height: 1.78;
      color: #24221e;
      background: #faf9f5;
    }
    h1, h2 { border-bottom: 1px solid #e7e3d9; padding-bottom: 0.25em; }
    code { font-family: ui-monospace, Menlo, Consolas, monospace; background: #f1eee7; padding: 0.15em 0.35em; border-radius: 4px; font-size: 0.88em; }
    pre { background: #f4f1ea; border: 1px solid #e7e3d9; padding: 14px 18px; border-radius: 8px; overflow-x: auto; }
    pre code { background: none; padding: 0; }
    blockquote { border-left: 3px solid #b85d3b; margin: 1.2em 0; padding-left: 1.1em; color: #59554d; }
    table { border-collapse: collapse; width: 100%; margin: 1.2em 0; }
    th, td { border: 1px solid #dcd7ca; padding: 8px 12px; text-align: left; }
    [align="center"] { text-align: center; }
    [align="right"] { text-align: right; }
    th { background: #f2f0e8; }
    img { max-width: 100%; border-radius: 6px; }
  </style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}
