import { marked } from 'marked';
import TurndownService from 'turndown';

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Convert Markdown string to TipTap-compatible HTML, preserving
 * block math ($$...$$), inline math ($...$), mermaid diagrams,
 * GFM task lists, tables, and highlights (==...==).
 */
export function markdownToHtml(markdown: string): string {
  const placeholders: Array<{ key: string; html: string }> = [];
  let text = markdown.replace(/\r\n/g, '\n');

  // 1. Protect fenced code blocks (converting ```mermaid into mermaid-block node)
  text = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_full, lang: string, code: string) => {
    const cleanLang = (lang || '').trim().toLowerCase();
    if (cleanLang === 'mermaid') {
      const key = `@@PL_MERMAID_${placeholders.length}@@`;
      placeholders.push({
        key,
        html: `<div data-type="mermaid-block" data-code="${escapeAttr(code.trimEnd())}"></div>`,
      });
      return `\n\n${key}\n\n`;
    }
    const key = `@@PL_CODE_${placeholders.length}@@`;
    const classAttr = cleanLang ? ` class="language-${escapeAttr(cleanLang)}"` : '';
    const escapedCode = code
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    placeholders.push({
      key,
      html: `<pre><code${classAttr}>${escapedCode.replace(/\n$/, '')}</code></pre>`,
    });
    return `\n\n${key}\n\n`;
  });

  // 2. Protect block math $$...$$
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_full, latex: string) => {
    const key = `@@PL_MATHBLK_${placeholders.length}@@`;
    placeholders.push({
      key,
      html: `<div data-type="math-block" data-latex="${escapeAttr(latex.trim())}"></div>`,
    });
    return `\n\n${key}\n\n`;
  });

  // 3. Protect inline code `...` before parsing inline math
  const inlineCodePlaceholders: Array<{ key: string; raw: string }> = [];
  text = text.replace(/`([^`\n]+)`/g, (full) => {
    const key = `@@PL_INCODE_${inlineCodePlaceholders.length}@@`;
    inlineCodePlaceholders.push({ key, raw: full });
    return key;
  });

  // 4. Protect inline math $...$
  text = text.replace(/(?<!\$)\$(?!\$)([^$\n]+?)(?<!\$)\$(?!\$)/g, (_full, latex: string) => {
    const key = `@@PL_MATHIN_${placeholders.length}@@`;
    placeholders.push({
      key,
      html: `<span data-type="math-inline" data-latex="${escapeAttr(latex.trim())}"></span>`,
    });
    return key;
  });

  // 5. Highlight syntax ==text==
  text = text.replace(/==([^=\n]+)==/g, '<mark>$1</mark>');

  // Restore inline code backticks for marked
  for (const item of inlineCodePlaceholders) {
    text = text.replace(item.key, () => item.raw);
  }

  let html = marked.parse(text, {
    gfm: true,
    breaks: false,
    async: false,
  }) as string;

  // Restore placeholders (stripping wrapping <p> around block placeholders)
  for (const p of placeholders) {
    html = html.replace(new RegExp(`<p>\\s*${p.key}\\s*</p>`, 'g'), () => p.html);
    html = html.replace(new RegExp(p.key, 'g'), () => p.html);
  }

  // Convert standard marked task list HTML into TipTap TaskList/TaskItem HTML
  html = convertMarkedTaskListsToTipTap(html);

  return html;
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

/**
 * Create configured Turndown instance for lossless TipTap HTML -> Markdown conversion.
 */
function createTurndown(): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    strongDelimiter: '**',
  });

  // Math block
  td.addRule('mathBlock', {
    filter: (node) =>
      node.nodeName === 'DIV' && node.getAttribute('data-type') === 'math-block',
    replacement: (_content, node) => {
      const latex = (node as HTMLElement).getAttribute('data-latex') || '';
      return `\n\n$$\n${latex}\n$$\n\n`;
    },
  });

  // Math inline
  td.addRule('mathInline', {
    filter: (node) =>
      node.nodeName === 'SPAN' && node.getAttribute('data-type') === 'math-inline',
    replacement: (_content, node) => {
      const latex = (node as HTMLElement).getAttribute('data-latex') || '';
      return `$${latex}$`;
    },
  });

  // Mermaid block
  td.addRule('mermaidBlock', {
    filter: (node) =>
      node.nodeName === 'DIV' && node.getAttribute('data-type') === 'mermaid-block',
    replacement: (_content, node) => {
      const code = (node as HTMLElement).getAttribute('data-code') || '';
      return `\n\n\`\`\`mermaid\n${code}\n\`\`\`\n\n`;
    },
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

  // Fenced code blocks preserving language
  td.addRule('fencedCodeBlock', {
    filter: (node) =>
      node.nodeName === 'PRE' &&
      node.firstChild !== null &&
      node.firstChild.nodeName === 'CODE',
    replacement: (_content, node) => {
      const codeNode = node.firstChild as HTMLElement;
      const cls = codeNode.getAttribute('class') || '';
      const langMatch = cls.match(/language-([a-zA-Z0-9_-]+)/);
      const lang = langMatch ? langMatch[1] : '';
      const code = (codeNode.textContent || '').replace(/\n$/, '');
      return `\n\n\`\`\`${lang}\n${code}\n\`\`\`\n\n`;
    },
  });

  // GFM Tables
  td.addRule('gfmTable', {
    filter: 'table',
    replacement: (_content, node) => {
      const table = node as HTMLTableElement;
      const rows = Array.from(table.querySelectorAll('tr'));
      if (rows.length === 0) return '';

      const matrix = rows.map((tr) =>
        Array.from(tr.children).map((cell) =>
          (cell.textContent || '')
            .replace(/\n+/g, ' ')
            .replace(/\|/g, '\\|')
            .trim()
        )
      );

      const colCount = Math.max(...matrix.map((r) => r.length));
      if (colCount === 0) return '';

      const padRow = (r: string[]) => {
        const out = [...r];
        while (out.length < colCount) out.push('');
        return `| ${out.join(' | ')} |`;
      };

      const header = padRow(matrix[0]);
      const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
      const body = matrix.slice(1).map(padRow);
      return `\n\n${[header, sep, ...body].join('\n')}\n\n`;
    },
  });

  return td;
}

const turndownInstance = createTurndown();

export function htmlToMarkdown(html: string): string {
  return turndownInstance.turndown(html).trim() + '\n';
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
    th { background: #f2f0e8; }
    img { max-width: 100%; border-radius: 6px; }
  </style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}
