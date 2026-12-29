import { parseTree, type Node as JsonNode, type ParseError } from 'jsonc-parser';
import { isAlias, isMap, isScalar, parseDocument, visit } from 'yaml';

// Reuse the original tokens. Parsing and stringifying JS numbers changes long IDs,
// decimals, -0, and exponent spelling even when the user only asks for whitespace.
export function layoutJson(source: string, mode: 'format' | 'sort' | 'compact' = 'format'): string {
  const errors: ParseError[] = [];
  const root = parseTree(source, errors, { disallowComments: true });
  if (!root || errors.length) throw new Error('请先修复 JSON 语法');
  const compact = mode === 'compact';
  function print(node: JsonNode, depth: number): string {
    const children = node.children ?? [];
    if (node.type === 'property') {
      return print(children[0], depth) + (compact ? ':' : ': ') + print(children[1], depth);
    }
    if (node.type !== 'object' && node.type !== 'array') {
      return source.slice(node.offset, node.offset + node.length);
    }
    const [open, close] = node.type === 'object' ? ['{', '}'] : ['[', ']'];
    if (!children.length) return open + close;
    if (mode === 'sort' && node.type === 'object') {
      children.sort((a, b) => a.children![0].value.localeCompare(b.children![0].value));
    }
    const line = compact ? '' : '\n' + '  '.repeat(depth + 1);
    return open + line + children.map((n) => print(n, depth + 1)).join(',' + line)
      + (compact ? '' : '\n' + '  '.repeat(depth)) + close;
  }
  return print(root, 0) + (compact ? '' : '\n');
}

export function layoutYaml(source: string, sort = false): string {
  const doc = parseDocument(source, { intAsBigInt: true });
  if (doc.errors.length || doc.warnings.length) throw new Error('此 YAML 包含无法安全格式化的内容');
  visit(doc, (_key, node) => {
    if (sort && isAlias(node)) throw new Error('排序可能改变锚点引用，已保留原文');
    if (sort && isMap(node)) {
      node.items.sort((a, b) => String(a.key).localeCompare(String(b.key)));
    }
    // Preserve the exact spelling of floating-point literals, including precision.
    if (isScalar(node) && typeof node.value === 'number' && node.source !== undefined) {
      const token = node.source;
      if (!Number.isFinite(node.value) || Number(token) !== node.value ||
          token.replace(/[-+.eE]/g, '').length > 15) {
        throw new Error('格式化可能改变数字精度，已保留原文');
      }
    }
  });
  return doc.toString({ indent: 2, lineWidth: 100 });
}

// Conversions to another data model are opt-in. Never copy a rounded identifier.
export function checkConversion(source: string, format: 'json' | 'yaml') {
  if (format === 'json') {
    const root = parseTree(source);
    function inspect(node: JsonNode) {
      if (node.type === 'number') {
        const token = source.slice(node.offset, node.offset + node.length);
        if (!Number.isFinite(node.value) || (Number.isInteger(node.value) && !Number.isSafeInteger(node.value))
            || (token.length > 16 && String(node.value) !== token)) {
          throw new Error('转换可能改变数字精度，请将长编号设为字符串');
        }
      }
      node.children?.forEach(inspect);
    }
    if (root) inspect(root);
  } else {
    const doc = parseDocument(source, { intAsBigInt: true });
    visit(doc, (_key, node) => {
      if (isScalar(node) && ((typeof node.value === 'bigint' && !Number.isSafeInteger(Number(node.value))) ||
          (typeof node.value === 'number' && (!Number.isFinite(node.value) || (node.source?.length ?? 0) > 16)))) {
        throw new Error('转换可能改变数字精度，请将长编号设为字符串');
      }
    });
  }
}
