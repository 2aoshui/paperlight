import * as yaml from 'js-yaml';

export interface StructuredDiagnostic {
  from: number;
  to: number;
  line: number; // 1-based
  col: number; // 1-based
  message: string;
  shortMessage: string;
}

export interface StructuredParseResult {
  data: unknown;
  diagnostic: StructuredDiagnostic | null;
}

function offsetToLineCol(text: string, offset: number): { line: number; col: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < clamped; i++) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastNewline = i;
    }
  }
  return { line, col: clamped - lastNewline };
}

function lineColToOffset(text: string, targetLine: number, targetCol: number): number {
  let line = 1;
  let i = 0;
  while (i < text.length && line < targetLine) {
    if (text.charCodeAt(i) === 10) line += 1;
    i += 1;
  }
  return Math.max(0, Math.min(text.length, i + Math.max(0, targetCol - 1)));
}

function expandErrorSpan(text: string, rawPos: number): { from: number; to: number } {
  if (text.length === 0) return { from: 0, to: 0 };

  let pos = Math.max(0, Math.min(rawPos, text.length));

  // If error points at EOF or whitespace/newline, step back to the nearest visible character
  if (pos >= text.length || /\s/.test(text[pos])) {
    let back = Math.min(pos, text.length - 1);
    while (back > 0 && /\s/.test(text[back])) {
      back -= 1;
    }
    pos = back;
  }

  const ch = text[pos];
  let to = Math.min(text.length, pos + 1);

  // Expand to cover an identifier / number / literal token for clearer red squiggle
  if (/[A-Za-z0-9_$-]/.test(ch)) {
    while (to < text.length && /[A-Za-z0-9_.$-]/.test(text[to])) {
      to += 1;
    }
  } else if (ch === '"') {
    while (to < text.length && text[to] !== '"' && text[to] !== '\n') {
      if (text[to] === '\\' && to + 1 < text.length) to += 2;
      else to += 1;
    }
    if (to < text.length && text[to] === '"') to += 1;
  }

  return { from: pos, to: Math.max(pos + 1, to) };
}

function summarizeJsonError(rawMessage: string): string {
  const msg = rawMessage.trim();
  if (/Expected double-quoted property name/i.test(msg)) {
    return '属性名须使用双引号（或存在多余逗号）';
  }
  if (/Expected ',' or '}'/i.test(msg)) {
    return '缺少逗号 "," 或右花括号 "}"';
  }
  if (/Expected ',' or '\]'/i.test(msg)) {
    return '缺少逗号 "," 或右方括号 "]"';
  }
  if (/Expected ':' after property name/i.test(msg)) {
    return '属性名后缺少冒号 ":"';
  }
  if (/Unexpected end of JSON input/i.test(msg)) {
    return 'JSON 结构未闭合';
  }
  if (/Unterminated string/i.test(msg)) {
    return '字符串引号未闭合';
  }
  if (/Bad control character|Bad escaped character/i.test(msg)) {
    return '字符串包含非法转义或控制字符';
  }
  if (/Unexpected non-whitespace character after JSON/i.test(msg)) {
    return 'JSON 结束后存在多余字符';
  }
  if (/is not valid JSON/i.test(msg) || /Unexpected token/i.test(msg)) {
    return '存在意外字符或语法无效';
  }
  return msg.length > 48 ? `${msg.slice(0, 48)}…` : msg;
}

export function parseStructuredContent(
  format: 'json' | 'yaml',
  text: string
): StructuredParseResult {
  if (text.trim().length === 0) {
    return { data: null, diagnostic: null };
  }

  if (format === 'json') {
    try {
      return { data: JSON.parse(text), diagnostic: null };
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : 'JSON 语法解析失败';
      let rawPos = 0;

      const posMatch = rawMessage.match(/at position (\d+)/i);
      const lineColMatch = rawMessage.match(/line (\d+) column (\d+)/i);

      if (posMatch) {
        rawPos = Number(posMatch[1]);
      } else if (lineColMatch) {
        rawPos = lineColToOffset(text, Number(lineColMatch[1]), Number(lineColMatch[2]));
      } else if (/unexpected end/i.test(rawMessage)) {
        rawPos = text.length;
      }

      const { from, to } = expandErrorSpan(text, rawPos);
      const { line, col } = offsetToLineCol(text, from);

      return {
        data: null,
        diagnostic: {
          from,
          to,
          line,
          col,
          message: rawMessage,
          shortMessage: summarizeJsonError(rawMessage),
        },
      };
    }
  }

  // YAML parsing with js-yaml YAMLException mark extraction
  try {
    return { data: yaml.load(text), diagnostic: null };
  } catch (err) {
    const yamlErr = err as {
      reason?: string;
      message?: string;
      mark?: { line?: number; column?: number; position?: number };
    };
    const rawMessage = yamlErr?.reason || yamlErr?.message || 'YAML 语法解析失败';
    let rawPos = 0;
    if (typeof yamlErr?.mark?.position === 'number') {
      rawPos = yamlErr.mark.position;
    } else if (typeof yamlErr?.mark?.line === 'number') {
      rawPos = lineColToOffset(
        text,
        yamlErr.mark.line + 1,
        (yamlErr.mark.column ?? 0) + 1
      );
    }
    const { from, to } = expandErrorSpan(text, rawPos);
    const { line, col } = offsetToLineCol(text, from);

    return {
      data: null,
      diagnostic: {
        from,
        to,
        line,
        col,
        message: rawMessage,
        shortMessage: rawMessage.length > 48 ? `${rawMessage.slice(0, 48)}…` : rawMessage,
      },
    };
  }
}
