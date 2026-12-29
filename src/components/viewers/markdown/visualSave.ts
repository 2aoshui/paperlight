import { marked } from 'marked';

function hasFrontMatter(source: string) {
  const opening = /^\uFEFF?(?:[ \t]*\r?\n)*(\+\+\+|---)[ \t]*\r?\n/.exec(source);
  if (!opening) return false;
  const rest = source.slice(opening[0].length);
  const closing = opening[1] === '---' ? /^(?:---|\.\.\.)[ \t]*\r?$/m : /^\+\+\+[ \t]*\r?$/m;
  const end = closing.exec(rest);
  if (!end) return false;
  const body = rest.slice(0, end.index);
  // Two horizontal rules separated by ordinary paragraphs aren't metadata.
  return !!body.trim() && (!/^[ \t]*\r?\n/.test(body) || /[:=]/.test(body));
}

// Inspect the source before its first visual edit. ProseMirror cannot report
// nodes that were discarded while importing the original Markdown.
export function visualEditNeedsManualSave(source: string): boolean {
  if (hasFrontMatter(source)) return true;
  // Most notes need no second tokenization. When markup is present, use the
  // lexer so literal examples inside code spans and fences don't block saves.
  if (!source.includes('<') && !source.includes(']:')) return false;
  let unsafe = false;
  marked.walkTokens(marked.lexer(source), token => {
    if (unsafe) return;
    if (token.type === 'html') {
      // Attribute-free inline formatting supported by the editor.
      unsafe = !/^<\/?(?:u|em|strong|i|b|s|del|mark|code|br)\s*\/?>$/.test(token.raw.trim());
    } else if (token.type === 'def') {
      // Definitions, including [//]: # (comments), disappear on export.
      unsafe = true;
    } else if (token.type === 'text' && !token.tokens) {
      // JSX fragments, member names and expression attributes are sometimes
      // tokenized as plain text rather than HTML.
      unsafe = /<!--|<>|<\/?[A-Z][\w.$:-]*(?=[\s/>])/.test(token.raw);
    }
  });
  return unsafe;
}
