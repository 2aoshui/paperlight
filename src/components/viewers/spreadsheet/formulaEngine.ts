import {
  cellKey,
  cloneCellData,
  colIndexToLetter,
  isFormulaCell,
  letterToColIndex,
  type CellData,
  type CellNumberFormat,
  type SheetModel,
} from './types.ts';
export { adjustStructureReferences } from './structure.ts';

export type EvalScalar = number | string | boolean | null;

export interface FormulaCatalogItem {
  name: string;
  category: '统计聚合' | '逻辑判断' | '查找引用' | '文本处理' | '数学计算' | '日期时间';
  syntax: string;
  desc: string;
}

export const FORMULA_CATALOG: FormulaCatalogItem[] = [
  { name: 'SUM', category: '统计聚合', syntax: '=SUM(A1:A10)', desc: '计算区域内所有数值之和' },
  { name: 'AVERAGE', category: '统计聚合', syntax: '=AVERAGE(A1:A10)', desc: '计算算术平均值' },
  { name: 'COUNT', category: '统计聚合', syntax: '=COUNT(A1:A10)', desc: '统计包含数字的单元格个数' },
  { name: 'COUNTA', category: '统计聚合', syntax: '=COUNTA(A1:A10)', desc: '统计非空单元格个数' },
  { name: 'MAX', category: '统计聚合', syntax: '=MAX(A1:A10)', desc: '返回最大值' },
  { name: 'MIN', category: '统计聚合', syntax: '=MIN(A1:A10)', desc: '返回最小值' },
  { name: 'MEDIAN', category: '统计聚合', syntax: '=MEDIAN(A1:A10)', desc: '返回中位数' },
  { name: 'SUMIF', category: '统计聚合', syntax: '=SUMIF(A1:A10, ">100", B1:B10)', desc: '按条件对区域求和' },
  { name: 'COUNTIF', category: '统计聚合', syntax: '=COUNTIF(A1:A10, "已完成")', desc: '按条件统计单元格数量' },
  { name: 'AVERAGEIF', category: '统计聚合', syntax: '=AVERAGEIF(A1:A10, ">0", B1:B10)', desc: '按条件求平均值' },
  { name: 'SUMPRODUCT', category: '统计聚合', syntax: '=SUMPRODUCT(A1:A5, B1:B5)', desc: '数组对应元素相乘再求和' },
  { name: 'IF', category: '逻辑判断', syntax: '=IF(A1>=60, "及格", "不及格")', desc: '根据条件返回不同结果' },
  { name: 'IFS', category: '逻辑判断', syntax: '=IFS(A1>=90,"优", A1>=60,"及格", TRUE,"不及格")', desc: '多分支条件判断' },
  { name: 'IFERROR', category: '逻辑判断', syntax: '=IFERROR(A1/B1, 0)', desc: '表达式出错时返回备用值' },
  { name: 'AND', category: '逻辑判断', syntax: '=AND(A1>0, B1>0)', desc: '全部条件为真时返回 TRUE' },
  { name: 'OR', category: '逻辑判断', syntax: '=OR(A1>0, B1>0)', desc: '任一条件为真时返回 TRUE' },
  { name: 'NOT', category: '逻辑判断', syntax: '=NOT(A1=0)', desc: '对逻辑值取反' },
  { name: 'VLOOKUP', category: '查找引用', syntax: '=VLOOKUP(E1, A1:C10, 3, FALSE)', desc: '按首列纵向查找并返回指定列值' },
  { name: 'INDEX', category: '查找引用', syntax: '=INDEX(A1:C10, 2, 3)', desc: '按行列号返回区域内的值' },
  { name: 'MATCH', category: '查找引用', syntax: '=MATCH("目标", A1:A10, 0)', desc: '查找值在区域中的相对位置' },
  { name: 'ROUND', category: '数学计算', syntax: '=ROUND(A1, 2)', desc: '四舍五入到指定小数位' },
  { name: 'ABS', category: '数学计算', syntax: '=ABS(A1)', desc: '返回绝对值' },
  { name: 'INT', category: '数学计算', syntax: '=INT(A1)', desc: '向下取整' },
  { name: 'MOD', category: '数学计算', syntax: '=MOD(A1, 3)', desc: '返回两数相除的余数' },
  { name: 'POWER', category: '数学计算', syntax: '=POWER(A1, 2)', desc: '计算乘幂' },
  { name: 'SQRT', category: '数学计算', syntax: '=SQRT(A1)', desc: '计算平方根' },
  { name: 'CONCAT', category: '文本处理', syntax: '=CONCAT(A1, "-", B1)', desc: '拼接多个文本或区域' },
  { name: 'LEFT', category: '文本处理', syntax: '=LEFT(A1, 3)', desc: '从左侧提取指定字符数' },
  { name: 'RIGHT', category: '文本处理', syntax: '=RIGHT(A1, 3)', desc: '从右侧提取指定字符数' },
  { name: 'MID', category: '文本处理', syntax: '=MID(A1, 2, 4)', desc: '从指定位置提取子串' },
  { name: 'LEN', category: '文本处理', syntax: '=LEN(A1)', desc: '返回文本字符长度' },
  { name: 'TRIM', category: '文本处理', syntax: '=TRIM(A1)', desc: '去除首尾与多余空格' },
  { name: 'UPPER', category: '文本处理', syntax: '=UPPER(A1)', desc: '转为大写字母' },
  { name: 'LOWER', category: '文本处理', syntax: '=LOWER(A1)', desc: '转为小写字母' },
  { name: 'SUBSTITUTE', category: '文本处理', syntax: '=SUBSTITUTE(A1, "旧", "新")', desc: '替换文本中的指定内容' },
  { name: 'TODAY', category: '日期时间', syntax: '=TODAY()', desc: '返回当前日期 (YYYY-MM-DD)' },
  { name: 'NOW', category: '日期时间', syntax: '=NOW()', desc: '返回当前日期和时间' },
  { name: 'YEAR', category: '日期时间', syntax: '=YEAR(A1)', desc: '提取日期的年份' },
  { name: 'MONTH', category: '日期时间', syntax: '=MONTH(A1)', desc: '提取日期的月份' },
  { name: 'DAY', category: '日期时间', syntax: '=DAY(A1)', desc: '提取日期的日份' },
];

class FormulaError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

function isErrorString(v: EvalScalar): v is `#${string}` {
  return typeof v === 'string' && /^#(?:N\/A|[A-Z0-9/]+[!?])$/.test(v);
}

export function parseRawScalar(raw: string): EvalScalar {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (/^true$/i.test(trimmed)) return true;
  if (/^false$/i.test(trimmed)) return false;

  // Percentage literal like "12.5%"
  if (/^-?\d+(?:\.\d+)?%$/.test(trimmed)) {
    return parseFloat(trimmed.slice(0, -1)) / 100;
  }
  // Currency / thousand-separated number like "¥1,234.50" or "$99.5" or "1,200"
  const numCandidate = trimmed.replace(/^[¥$€£]\s*/, '').replace(/,/g, '');
  if (/^-?\d+(?:\.\d+)?$/.test(numCandidate)) {
    const n = Number(numCandidate);
    if (!Number.isNaN(n) && Number.isFinite(n)) return n;
  }
  return raw;
}

function toNumber(val: EvalScalar): number {
  if (val === null || val === '') return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (isErrorString(val)) throw new FormulaError(val);
  const parsed = parseRawScalar(val);
  if (typeof parsed === 'number') return parsed;
  throw new FormulaError('#VALUE!');
}

function toBool(val: EvalScalar): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (val === null || val === '') return false;
  if (isErrorString(val)) throw new FormulaError(val);
  if (/^true$/i.test(val)) return true;
  if (/^false$/i.test(val)) return false;
  return Boolean(val);
}

function toStr(val: EvalScalar): string {
  if (val === null) return '';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  return String(val);
}

function matchCriteria(val: EvalScalar, criteria: EvalScalar): boolean {
  if (criteria === null) return val === null || val === '';
  const cStr = toStr(criteria).trim();
  const cmpMatch = cStr.match(/^(>=|<=|<>|!=|>|<|=)(.*)$/);
  if (cmpMatch) {
    const op = cmpMatch[1];
    const rhsRaw = cmpMatch[2].trim();
    const rhsParsed = parseRawScalar(rhsRaw);
    if (typeof rhsParsed === 'number') {
      const lhsNum = typeof val === 'number' ? val : parseRawScalar(toStr(val));
      if (typeof lhsNum !== 'number') return op === '<>' || op === '!=';
      switch (op) {
        case '>':
          return lhsNum > rhsParsed;
        case '>=':
          return lhsNum >= rhsParsed;
        case '<':
          return lhsNum < rhsParsed;
        case '<=':
          return lhsNum <= rhsParsed;
        case '=':
          return lhsNum === rhsParsed;
        case '<>':
        case '!=':
          return lhsNum !== rhsParsed;
      }
    } else {
      const a = toStr(val).toLowerCase();
      const b = rhsRaw.toLowerCase();
      if (op === '=') return a === b;
      if (op === '<>' || op === '!=') return a !== b;
      if (op === '>') return a > b;
      if (op === '>=') return a >= b;
      if (op === '<') return a < b;
      if (op === '<=') return a <= b;
    }
  }
  if (typeof criteria === 'number') {
    const lhs = typeof val === 'number' ? val : parseRawScalar(toStr(val));
    return lhs === criteria;
  }
  // Wildcard support (* and ?)
  if (cStr.includes('*') || cStr.includes('?')) {
    const escaped = cStr
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.');
    return new RegExp(`^${escaped}$`, 'i').test(toStr(val));
  }
  return toStr(val).toLowerCase() === cStr.toLowerCase();
}

// ============================================================================
// Tokenizer & Parser
// ============================================================================

type TokenType =
  | 'number'
  | 'error'
  | 'string'
  | 'ident'
  | 'cell'
  | 'sheetPrefix'
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'comma'
  | 'colon'
  | 'eof';

interface Token {
  type: TokenType;
  value: string;
}

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = expr.length;

  while (i < len) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === '#') {
      const error = expr.slice(i).match(/^#(?:N\/A|[A-Z0-9/]+[!?])/i)?.[0];
      if (!error) throw new FormulaError('#VALUE!');
      tokens.push({ type: 'error', value: error.toUpperCase() });
      i += error.length;
      continue;
    }

    // Quoted sheet name e.g. '预算表'!A1
    if (ch === "'") {
      let j = i + 1;
      let name = '';
      while (j < len) {
        if (expr[j] === "'" && expr[j + 1] === "'") {
          name += "'";
          j += 2;
        } else if (expr[j] === "'") {
          j++;
          break;
        } else {
          name += expr[j++];
        }
      }
      if (expr[j] === '!') {
        tokens.push({ type: 'sheetPrefix', value: name });
        i = j + 1;
        continue;
      }
      throw new FormulaError('#NAME?');
    }

    // String literal "..."
    if (ch === '"') {
      let j = i + 1;
      let str = '';
      while (j < len) {
        if (expr[j] === '"' && expr[j + 1] === '"') {
          str += '"';
          j += 2;
        } else if (expr[j] === '"') {
          j++;
          break;
        } else {
          str += expr[j++];
        }
      }
      tokens.push({ type: 'string', value: str });
      i = j;
      continue;
    }

    // Number literal
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(expr[i + 1] || ''))) {
      let j = i;
      while (j < len && /[\d.]/.test(expr[j])) j++;
      if ((expr[j] === 'e' || expr[j] === 'E') && /[+-]?\d/.test(expr.slice(j + 1))) {
        j++;
        if (expr[j] === '+' || expr[j] === '-') j++;
        while (j < len && /\d/.test(expr[j])) j++;
      }
      tokens.push({ type: 'number', value: expr.slice(i, j) });
      i = j;
      continue;
    }

    // Multi-char operators
    const two = expr.slice(i, i + 2);
    if (two === '>=' || two === '<=' || two === '<>' || two === '!=') {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }

    if ('+-*/^&=%<>'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ')' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ',' });
      i++;
      continue;
    }
    if (ch === ':') {
      tokens.push({ type: 'colon', value: ':' });
      i++;
      continue;
    }

    // Cell reference, function name, boolean, or unquoted sheet name!
    if (/[$A-Za-z_\u4e00-\u9fff]/.test(ch)) {
      let j = i;
      while (j < len && /[$A-Za-z0-9_.\u4e00-\u9fff]/.test(expr[j])) j++;
      const word = expr.slice(i, j);
      if (expr[j] === '!') {
        tokens.push({ type: 'sheetPrefix', value: word });
        i = j + 1;
        continue;
      }
      if (/^\$?[A-Za-z]{1,3}\$?\d+$/.test(word) && expr[j] !== '(') {
        tokens.push({ type: 'cell', value: word });
      } else {
        tokens.push({ type: 'ident', value: word });
      }
      i = j;
      continue;
    }

    throw new FormulaError('#VALUE!');
  }

  tokens.push({ type: 'eof', value: '' });
  return tokens;
}

type EvalArg = EvalScalar | { kind: 'matrix'; rows: EvalScalar[][]; r1: number; c1: number };

function flattenArg(arg: EvalArg): EvalScalar[] {
  if (arg && typeof arg === 'object' && 'kind' in arg) {
    const flat: EvalScalar[] = [];
    for (const r of arg.rows) flat.push(...r);
    return flat;
  }
  return [arg];
}

function asScalar(arg: EvalArg): EvalScalar {
  if (arg && typeof arg === 'object' && 'kind' in arg) {
    return arg.rows[0]?.[0] ?? null;
  }
  return arg;
}

function parseRefParts(ref: string): { row: number; col: number } {
  const m = ref.match(/^\$?([A-Za-z]{1,3})\$?(\d+)$/);
  if (!m) throw new FormulaError('#REF!');
  return { row: Number(m[2]) - 1, col: letterToColIndex(m[1]) };
}

export interface SheetEvaluator {
  getValue: (sheetIndex: number, row: number, col: number) => EvalScalar;
  getDisplayText: (sheetIndex: number, row: number, col: number) => string;
}

export function createWorkbookEvaluator(sheets: SheetModel[]): SheetEvaluator {
  const cache = new Map<string, EvalScalar>();
  const visiting = new Set<string>();

  const findSheetIndex = (name: string): number => {
    const idx = sheets.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
    if (idx >= 0) return idx;
    throw new FormulaError('#REF!');
  };

  const evaluateCell = (sheetIndex: number, row: number, col: number): EvalScalar => {
    const sheet = sheets[sheetIndex];
    if (!sheet || row < 0 || col < 0) return null;
    const ck = `${sheetIndex}:${row},${col}`;
    if (cache.has(ck)) return cache.get(ck)!;

    const cell = sheet.cells[cellKey(row, col)];
    if (!cell || cell.raw === '') {
      cache.set(ck, null);
      return null;
    }

    if (!isFormulaCell(cell)) {
      const original = cell.source?.raw === cell.raw ? cell.source.xlsx : undefined;
      let val: EvalScalar;
      if (original?.t === 'n' && typeof original.v === 'number') val = original.v;
      else if (original?.t === 's' || /^[-+]?(?:0\d+|\d{16,})$/.test(cell.raw)) val = cell.raw;
      else if (original?.t === 'e') val = original.w || '#ERROR!';
      else val = parseRawScalar(cell.raw);
      cache.set(ck, val);
      return val;
    }

    if (visiting.has(ck)) {
      return '#CYCLE!';
    }
    visiting.add(ck);
    try {
      const result = evaluateFormula(cell.raw.slice(1), sheetIndex, row, col);
      cache.set(ck, result);
      return result;
    } catch (err) {
      const code = err instanceof FormulaError ? err.code : '#ERROR!';
      cache.set(ck, code);
      return code;
    } finally {
      visiting.delete(ck);
    }
  };

  const evalFunction = (
    rawName: string,
    args: EvalArg[],
    curRow: number,
    curCol: number
  ): EvalScalar => {
    const fn = rawName.toUpperCase();

    const numericValues = (list: EvalArg[]): number[] => {
      const nums: number[] = [];
      for (const a of list) {
        if (a && typeof a === 'object' && 'kind' in a) {
          for (const r of a.rows) {
            for (const v of r) {
              if (typeof v === 'number') nums.push(v);
              else if (isErrorString(v)) throw new FormulaError(v);
            }
          }
        } else {
          if (typeof a === 'number') nums.push(a);
          else if (typeof a === 'boolean') nums.push(a ? 1 : 0);
          else if (typeof a === 'string' && a.trim() !== '') {
            if (isErrorString(a)) throw new FormulaError(a);
            const p = parseRawScalar(a);
            if (typeof p === 'number') nums.push(p);
          }
        }
      }
      return nums;
    };

    switch (fn) {
      case 'SUM':
        return numericValues(args).reduce((acc, n) => acc + n, 0);
      case 'AVERAGE':
      case 'AVG': {
        const nums = numericValues(args);
        if (nums.length === 0) throw new FormulaError('#DIV/0!');
        return nums.reduce((a, b) => a + b, 0) / nums.length;
      }
      case 'COUNT':
        return numericValues(args).length;
      case 'COUNTA':
        return args.flatMap(flattenArg).filter((v) => v !== null && v !== '').length;
      case 'COUNTBLANK':
        return args.flatMap(flattenArg).filter((v) => v === null || v === '').length;
      case 'MIN': {
        const nums = numericValues(args);
        return nums.length === 0 ? 0 : Math.min(...nums);
      }
      case 'MAX': {
        const nums = numericValues(args);
        return nums.length === 0 ? 0 : Math.max(...nums);
      }
      case 'MEDIAN': {
        const nums = numericValues(args).sort((a, b) => a - b);
        if (nums.length === 0) throw new FormulaError('#NUM!');
        const mid = Math.floor(nums.length / 2);
        return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
      }
      case 'PRODUCT': {
        const nums = numericValues(args);
        return nums.length === 0 ? 0 : nums.reduce((a, b) => a * b, 1);
      }
      case 'SUMIF': {
        if (args.length < 2) throw new FormulaError('#VALUE!');
        const rangeVals = flattenArg(args[0]);
        const crit = asScalar(args[1]);
        const sumVals = args[2] ? flattenArg(args[2]) : rangeVals;
        let total = 0;
        for (let i = 0; i < rangeVals.length; i++) {
          if (matchCriteria(rangeVals[i], crit)) {
            const sv = sumVals[i];
            if (typeof sv === 'number') total += sv;
          }
        }
        return total;
      }
      case 'COUNTIF': {
        if (args.length < 2) throw new FormulaError('#VALUE!');
        const rangeVals = flattenArg(args[0]);
        const crit = asScalar(args[1]);
        return rangeVals.filter((v) => matchCriteria(v, crit)).length;
      }
      case 'AVERAGEIF': {
        if (args.length < 2) throw new FormulaError('#VALUE!');
        const rangeVals = flattenArg(args[0]);
        const crit = asScalar(args[1]);
        const avgVals = args[2] ? flattenArg(args[2]) : rangeVals;
        let sum = 0;
        let cnt = 0;
        for (let i = 0; i < rangeVals.length; i++) {
          if (matchCriteria(rangeVals[i], crit)) {
            const v = avgVals[i];
            if (typeof v === 'number') {
              sum += v;
              cnt++;
            }
          }
        }
        if (cnt === 0) throw new FormulaError('#DIV/0!');
        return sum / cnt;
      }
      case 'SUMPRODUCT': {
        if (args.length === 0) return 0;
        const arrays = args.map(flattenArg);
        const len = arrays[0].length;
        let total = 0;
        for (let i = 0; i < len; i++) {
          let prod = 1;
          for (const arr of arrays) {
            const v = arr[i];
            prod *= typeof v === 'number' ? v : 0;
          }
          total += prod;
        }
        return total;
      }
      case 'ABS':
        return Math.abs(toNumber(asScalar(args[0] ?? 0)));
      case 'ROUND': {
        const n = toNumber(asScalar(args[0] ?? 0));
        const d = toNumber(asScalar(args[1] ?? 0));
        const f = Math.pow(10, d);
        return Math.round(n * f) / f;
      }
      case 'ROUNDUP': {
        const n = toNumber(asScalar(args[0] ?? 0));
        const d = toNumber(asScalar(args[1] ?? 0));
        const f = Math.pow(10, d);
        return (n >= 0 ? Math.ceil(n * f) : Math.floor(n * f)) / f;
      }
      case 'ROUNDDOWN': {
        const n = toNumber(asScalar(args[0] ?? 0));
        const d = toNumber(asScalar(args[1] ?? 0));
        const f = Math.pow(10, d);
        return (n >= 0 ? Math.floor(n * f) : Math.ceil(n * f)) / f;
      }
      case 'INT':
        return Math.floor(toNumber(asScalar(args[0] ?? 0)));
      case 'FLOOR': {
        const n = toNumber(asScalar(args[0] ?? 0));
        const sig = toNumber(asScalar(args[1] ?? 1));
        if (sig === 0) throw new FormulaError('#DIV/0!');
        return Math.floor(n / sig) * sig;
      }
      case 'CEILING': {
        const n = toNumber(asScalar(args[0] ?? 0));
        const sig = toNumber(asScalar(args[1] ?? 1));
        if (sig === 0) throw new FormulaError('#DIV/0!');
        return Math.ceil(n / sig) * sig;
      }
      case 'MOD': {
        const n = toNumber(asScalar(args[0] ?? 0));
        const d = toNumber(asScalar(args[1] ?? 1));
        if (d === 0) throw new FormulaError('#DIV/0!');
        return ((n % d) + d) % d;
      }
      case 'POWER':
        return Math.pow(toNumber(asScalar(args[0] ?? 0)), toNumber(asScalar(args[1] ?? 1)));
      case 'SQRT': {
        const n = toNumber(asScalar(args[0] ?? 0));
        if (n < 0) throw new FormulaError('#NUM!');
        return Math.sqrt(n);
      }
      case 'PI':
        return Math.PI;
      case 'LN': {
        const n = toNumber(asScalar(args[0] ?? 0));
        if (n <= 0) throw new FormulaError('#NUM!');
        return Math.log(n);
      }
      case 'LOG': {
        const n = toNumber(asScalar(args[0] ?? 0));
        const base = args[1] !== undefined ? toNumber(asScalar(args[1])) : 10;
        if (n <= 0 || base <= 0 || base === 1) throw new FormulaError('#NUM!');
        return Math.log(n) / Math.log(base);
      }
      case 'EXP':
        return Math.exp(toNumber(asScalar(args[0] ?? 0)));
      case 'RAND':
        return Math.random();
      case 'RANDBETWEEN': {
        const lo = Math.ceil(toNumber(asScalar(args[0] ?? 0)));
        const hi = Math.floor(toNumber(asScalar(args[1] ?? 100)));
        return Math.floor(Math.random() * (hi - lo + 1)) + lo;
      }
      case 'IFS': {
        for (let i = 0; i + 1 < args.length; i += 2) {
          if (toBool(asScalar(args[i]))) return asScalar(args[i + 1]);
        }
        throw new FormulaError('#N/A');
      }
      case 'AND':
        return args.flatMap(flattenArg).every((v) => v === null || toBool(v));
      case 'OR':
        return args.flatMap(flattenArg).some((v) => v !== null && toBool(v));
      case 'NOT':
        return !toBool(asScalar(args[0] ?? false));
      case 'XOR': {
        const trues = args.flatMap(flattenArg).filter((v) => v !== null && toBool(v)).length;
        return trues % 2 === 1;
      }
      case 'ISBLANK': {
        const v = asScalar(args[0] ?? null);
        return v === null || v === '';
      }
      case 'ISNUMBER':
        return typeof asScalar(args[0] ?? null) === 'number';
      case 'ISTEXT': {
        const v = asScalar(args[0] ?? null);
        return typeof v === 'string' && !isErrorString(v);
      }
      case 'VLOOKUP':
      case 'HLOOKUP': {
        if (args.length < 3) throw new FormulaError('#VALUE!');
        const lookup = asScalar(args[0]);
        const table = args[1];
        const index = Math.trunc(toNumber(asScalar(args[2]))) - 1;
        const approx = args[3] !== undefined ? toBool(asScalar(args[3])) : true;
        if (!table || typeof table !== 'object' || !('kind' in table)) throw new FormulaError('#REF!');
        const vertical = fn === 'VLOOKUP';
        const height = table.rows.length;
        const width = table.rows[0]?.length || 0;
        if (index < 0 || index >= (vertical ? width : height)) throw new FormulaError('#REF!');
        let match = -1;
        for (let i = 0; i < (vertical ? height : width); i++) {
          const first = vertical ? table.rows[i][0] : table.rows[0][i];
          if (!approx) {
            if (toStr(first).toLowerCase() === toStr(lookup).toLowerCase()) {
              match = i;
              break;
            }
            continue;
          }
          // Approximate lookup uses the last key <= the target in an ascending table.
          if (first == null || typeof first !== typeof lookup || isErrorString(first)) continue;
          if (typeof first === 'number' && typeof lookup === 'number'
            ? first > lookup
            : toStr(first).toLowerCase() > toStr(lookup).toLowerCase()) break;
          match = i;
        }
        if (match < 0) throw new FormulaError('#N/A');
        return (vertical ? table.rows[match][index] : table.rows[index][match]) ?? null;
      }
      case 'INDEX': {
        const arr = args[0];
        const r = Math.floor(toNumber(asScalar(args[1] ?? 1)));
        const c = Math.floor(toNumber(asScalar(args[2] ?? 1)));
        if (!arr || typeof arr !== 'object' || !('kind' in arr)) return asScalar(arr ?? null);
        const val = arr.rows[r - 1]?.[c - 1];
        if (val === undefined) throw new FormulaError('#REF!');
        return val;
      }
      case 'MATCH': {
        const lookup = asScalar(args[0] ?? null);
        const flat = flattenArg(args[1] ?? null);
        for (let i = 0; i < flat.length; i++) {
          if (toStr(flat[i]).toLowerCase() === toStr(lookup).toLowerCase()) return i + 1;
        }
        throw new FormulaError('#N/A');
      }
      case 'CHOOSE': {
        const idx = Math.floor(toNumber(asScalar(args[0] ?? 1)));
        if (idx < 1 || idx >= args.length) throw new FormulaError('#VALUE!');
        return asScalar(args[idx]);
      }
      case 'ROW': {
        const a = args[0];
        if (a && typeof a === 'object' && 'kind' in a) return a.r1 + 1;
        return curRow + 1;
      }
      case 'COLUMN': {
        const a = args[0];
        if (a && typeof a === 'object' && 'kind' in a) return a.c1 + 1;
        return curCol + 1;
      }
      case 'ROWS': {
        const a = args[0];
        return a && typeof a === 'object' && 'kind' in a ? a.rows.length : 1;
      }
      case 'COLUMNS': {
        const a = args[0];
        return a && typeof a === 'object' && 'kind' in a ? a.rows[0]?.length || 0 : 1;
      }
      case 'CONCAT':
      case 'CONCATENATE':
        return args.flatMap(flattenArg).map(toStr).join('');
      case 'LEFT': {
        const s = toStr(asScalar(args[0] ?? ''));
        const n = Math.max(0, Math.floor(toNumber(asScalar(args[1] ?? 1))));
        return s.slice(0, n);
      }
      case 'RIGHT': {
        const s = toStr(asScalar(args[0] ?? ''));
        const n = Math.max(0, Math.floor(toNumber(asScalar(args[1] ?? 1))));
        return n === 0 ? '' : s.slice(-n);
      }
      case 'MID': {
        const s = toStr(asScalar(args[0] ?? ''));
        const start = Math.max(1, Math.floor(toNumber(asScalar(args[1] ?? 1))));
        const len = Math.max(0, Math.floor(toNumber(asScalar(args[2] ?? 0))));
        return s.slice(start - 1, start - 1 + len);
      }
      case 'LEN':
        return toStr(asScalar(args[0] ?? '')).length;
      case 'LOWER':
        return toStr(asScalar(args[0] ?? '')).toLowerCase();
      case 'UPPER':
        return toStr(asScalar(args[0] ?? '')).toUpperCase();
      case 'TRIM':
        return toStr(asScalar(args[0] ?? '')).trim().replace(/\s+/g, ' ');
      case 'SUBSTITUTE': {
        const s = toStr(asScalar(args[0] ?? ''));
        const oldS = toStr(asScalar(args[1] ?? ''));
        const newS = toStr(asScalar(args[2] ?? ''));
        if (!oldS) return s;
        return s.split(oldS).join(newS);
      }
      case 'REPLACE': {
        const s = toStr(asScalar(args[0] ?? ''));
        const start = Math.max(1, Math.floor(toNumber(asScalar(args[1] ?? 1))));
        const count = Math.max(0, Math.floor(toNumber(asScalar(args[2] ?? 0))));
        const replacement = toStr(asScalar(args[3] ?? ''));
        return s.slice(0, start - 1) + replacement + s.slice(start - 1 + count);
      }
      case 'FIND':
      case 'SEARCH': {
        const needle = toStr(asScalar(args[0] ?? ''));
        const hay = toStr(asScalar(args[1] ?? ''));
        const start = Math.max(1, Math.floor(toNumber(asScalar(args[2] ?? 1))));
        const idx =
          fn === 'FIND'
            ? hay.indexOf(needle, start - 1)
            : hay.toLowerCase().indexOf(needle.toLowerCase(), start - 1);
        if (idx < 0) throw new FormulaError('#VALUE!');
        return idx + 1;
      }
      case 'VALUE':
        return toNumber(asScalar(args[0] ?? 0));
      case 'REPT': {
        const s = toStr(asScalar(args[0] ?? ''));
        const n = Math.max(0, Math.min(200, Math.floor(toNumber(asScalar(args[1] ?? 0)))));
        return s.repeat(n);
      }
      case 'TEXT': {
        const v = asScalar(args[0] ?? '');
        const fmt = toStr(asScalar(args[1] ?? ''));
        if (typeof v === 'number') {
          if (fmt.includes('%')) return `${(v * 100).toFixed(fmt.includes('.00') ? 2 : 1)}%`;
          if (fmt.includes('0.00')) return v.toFixed(2);
          if (fmt.includes('#,##0')) return v.toLocaleString('zh-CN');
        }
        return toStr(v);
      }
      case 'TODAY': {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }
      case 'NOW': {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      }
      case 'YEAR': {
        const d = new Date(toStr(asScalar(args[0] ?? '')));
        if (Number.isNaN(d.getTime())) throw new FormulaError('#VALUE!');
        return d.getFullYear();
      }
      case 'MONTH': {
        const d = new Date(toStr(asScalar(args[0] ?? '')));
        if (Number.isNaN(d.getTime())) throw new FormulaError('#VALUE!');
        return d.getMonth() + 1;
      }
      case 'DAY': {
        const d = new Date(toStr(asScalar(args[0] ?? '')));
        if (Number.isNaN(d.getTime())) throw new FormulaError('#VALUE!');
        return d.getDate();
      }
      case 'DATE': {
        const y = Math.floor(toNumber(asScalar(args[0] ?? 2026)));
        const m = Math.floor(toNumber(asScalar(args[1] ?? 1)));
        const d = Math.floor(toNumber(asScalar(args[2] ?? 1)));
        const dt = new Date(y, m - 1, d);
        return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      }
      default:
        throw new FormulaError('#NAME?');
    }
  };

  const evaluateFormula = (
    expr: string,
    sheetIndex: number,
    curRow: number,
    curCol: number
  ): EvalScalar => {
    const tokens = tokenize(expr);
    let pos = 0;

    const peek = () => tokens[pos];
    const consume = () => tokens[pos++];

    const parseComparison = (): EvalArg => {
      let left = parseConcat();
      while (
        peek().type === 'op' &&
        ['=', '<>', '!=', '<', '<=', '>', '>='].includes(peek().value)
      ) {
        const op = consume().value;
        const right = parseConcat();
        const a = asScalar(left);
        const b = asScalar(right);
        if (isErrorString(a)) throw new FormulaError(a);
        if (isErrorString(b)) throw new FormulaError(b);

        let res: boolean;
        if (typeof a === 'number' && typeof b === 'number') {
          res =
            op === '='
              ? a === b
              : op === '<>' || op === '!='
                ? a !== b
                : op === '<'
                  ? a < b
                  : op === '<='
                    ? a <= b
                    : op === '>'
                      ? a > b
                      : a >= b;
        } else {
          const sa = toStr(a).toLowerCase();
          const sb = toStr(b).toLowerCase();
          res =
            op === '='
              ? sa === sb
              : op === '<>' || op === '!='
                ? sa !== sb
                : op === '<'
                  ? sa < sb
                  : op === '<='
                    ? sa <= sb
                    : op === '>'
                      ? sa > sb
                      : sa >= sb;
        }
        left = res;
      }
      return left;
    };

    const parseConcat = (): EvalArg => {
      let left = parseAddSub();
      while (peek().type === 'op' && peek().value === '&') {
        consume();
        const right = parseAddSub();
        left = toStr(asScalar(left)) + toStr(asScalar(right));
      }
      return left;
    };

    const parseAddSub = (): EvalArg => {
      let left = parseMulDiv();
      while (peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const right = parseMulDiv();
        const a = toNumber(asScalar(left));
        const b = toNumber(asScalar(right));
        left = op === '+' ? a + b : a - b;
      }
      return left;
    };

    const parseMulDiv = (): EvalArg => {
      let left = parsePower();
      while (peek().type === 'op' && (peek().value === '*' || peek().value === '/')) {
        const op = consume().value;
        const right = parsePower();
        const a = toNumber(asScalar(left));
        const b = toNumber(asScalar(right));
        if (op === '/' && b === 0) throw new FormulaError('#DIV/0!');
        left = op === '*' ? a * b : a / b;
      }
      return left;
    };

    const parsePower = (): EvalArg => {
      let left = parseUnary();
      while (peek().type === 'op' && peek().value === '^') {
        consume();
        const right = parseUnary();
        left = Math.pow(toNumber(asScalar(left)), toNumber(asScalar(right)));
      }
      return left;
    };

    const parseUnary = (): EvalArg => {
      if (peek().type === 'op' && (peek().value === '-' || peek().value === '+')) {
        const op = consume().value;
        const v = toNumber(asScalar(parseUnary()));
        return op === '-' ? -v : v;
      }
      let val = parsePrimary();
      while (peek().type === 'op' && peek().value === '%') {
        consume();
        val = toNumber(asScalar(val)) / 100;
      }
      return val;
    };

    // Locate arguments before evaluating them. An inactive IF branch must never
    // visit referenced cells, run volatile functions or propagate a calculation error.
    const parseConditional = (name: string): EvalScalar => {
      const spans: Array<[number, number]> = [];
      let start = pos;
      let depth = 0;
      while (peek().type !== 'eof') {
        const type = consume().type;
        if (depth === 0 && (type === 'comma' || type === 'rparen')) {
          spans.push([start, pos - 1]);
          start = pos;
          if (type === 'rparen') break;
        } else if (type === 'lparen') depth++;
        else if (type === 'rparen') depth--;
      }
      const resume = pos;
      const read = (index: number, fallback: EvalScalar): EvalScalar => {
        if (!spans[index]) return fallback;
        const [from, end] = spans[index];
        if (from === end) return 0;
        pos = from;
        try {
          const value = asScalar(parseComparison());
          if (pos !== end) throw new FormulaError('#VALUE!');
          return value;
        } finally {
          pos = resume;
        }
      };
      if (name === 'IF') return toBool(read(0, false)) ? read(1, true) : read(2, false);
      let value: EvalScalar;
      try {
        value = read(0, null);
      } catch (err) {
        if (!(err instanceof FormulaError)) throw err;
        value = err.code;
      }
      if (name === 'ISERROR') return isErrorString(value);
      return isErrorString(value) ? read(1, '') : value;
    };

    const parsePrimary = (): EvalArg => {
      const tok = peek();

      if (tok.type === 'error') throw new FormulaError(tok.value);
      if (tok.type === 'number') {
        consume();
        return Number(tok.value);
      }
      if (tok.type === 'string') {
        consume();
        return tok.value;
      }
      if (tok.type === 'lparen') {
        consume();
        const inner = parseComparison();
        if (peek().type === 'rparen') consume();
        return inner;
      }

      if (tok.type === 'sheetPrefix' || tok.type === 'cell') {
        let targetSheetIdx = sheetIndex;
        if (tok.type === 'sheetPrefix') {
          targetSheetIdx = findSheetIndex(consume().value);
        }
        const firstTok = peek();
        if (firstTok.type !== 'cell') throw new FormulaError('#REF!');
        consume();
        const start = parseRefParts(firstTok.value);

        if (peek().type === 'colon') {
          consume();
          if (peek().type === 'sheetPrefix') consume();
          const endTok = peek();
          if (endTok.type !== 'cell') throw new FormulaError('#REF!');
          consume();
          const end = parseRefParts(endTok.value);
          const r1 = Math.min(start.row, end.row);
          const r2 = Math.max(start.row, end.row);
          const c1 = Math.min(start.col, end.col);
          const c2 = Math.max(start.col, end.col);
          const rows: EvalScalar[][] = [];
          for (let r = r1; r <= r2; r++) {
            const rowVals: EvalScalar[] = [];
            for (let c = c1; c <= c2; c++) {
              rowVals.push(evaluateCell(targetSheetIdx, r, c));
            }
            rows.push(rowVals);
          }
          return { kind: 'matrix', rows, r1, c1 };
        }

        return evaluateCell(targetSheetIdx, start.row, start.col);
      }

      if (tok.type === 'ident') {
        const name = consume().value;
        if (peek().type === 'lparen') {
          consume();
          const fnArgs: EvalArg[] = [];
          const upper = name.toUpperCase();
          if (upper === 'IF' || upper === 'IFERROR' || upper === 'ISERROR') {
            return parseConditional(upper);
          }

          if (peek().type !== 'rparen') {
            while (true) {
              fnArgs.push(parseComparison());
              if (peek().type === 'comma') {
                consume();
              } else {
                break;
              }
            }
          }
          if (peek().type === 'rparen') consume();
          return evalFunction(name, fnArgs, curRow, curCol);
        }

        if (/^true$/i.test(name)) return true;
        if (/^false$/i.test(name)) return false;
        throw new FormulaError('#NAME?');
      }

      throw new FormulaError('#VALUE!');
    };

    const result = asScalar(parseComparison());
    return result;
  };

  return {
    getValue: evaluateCell,
    getDisplayText: (sheetIndex: number, row: number, col: number) => {
      const sheet = sheets[sheetIndex];
      const cell = sheet?.cells[cellKey(row, col)];
      if (!cell || cell.raw === '') return '';
      if (sheet.delimited && !isFormulaCell(cell) && !cell.format?.numFmt) return cell.raw;
      const source = cell.source;
      if (source?.raw === cell.raw && source.xlsx?.w && !source.xlsx.f
        && source.numFmt === cell.format?.numFmt && source.xlsx.z !== 'General') return source.xlsx.w;
      const val = evaluateCell(sheetIndex, row, col);
      return formatDisplayValue(val, cell.format?.numFmt, cell.raw);
    },
  };
}

// ============================================================================
// Display Formatting
// ============================================================================

export function formatDisplayValue(
  val: EvalScalar,
  numFmt?: CellNumberFormat,
  rawFallback?: string
): string {
  if (val === null) return '';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (typeof val === 'string') return val;

  if (!Number.isFinite(val)) return '#NUM!';

  switch (numFmt) {
    case 'currency':
      return `¥${val.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case 'percent':
      return `${(val * 100).toFixed(1)}%`;
    case 'number':
      return val.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    case 'integer':
      return Math.round(val).toLocaleString('zh-CN');
    default: {
      // Preserve explicit user formatting like "¥1,200" or "25%" if not a formula
      if (rawFallback && !rawFallback.startsWith('=') && /[¥$€£%,]/.test(rawFallback)) {
        return rawFallback;
      }
      // Trim floating point noise e.g. 0.30000000000000004
      const rounded = Number(val.toPrecision(12));
      return String(rounded);
    }
  }
}

// ============================================================================
// Formula Reference Shifting (for Fill Handle, Copy/Paste, Insert/Delete Row/Col)
// ============================================================================

const CELL_REF_REGEX = /(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?!\s*\()/g;

export function shiftFormulaReferences(formula: string, dRow: number, dCol: number): string {
  if (!formula.startsWith('=') || (dRow === 0 && dCol === 0)) return formula;
  // Avoid touching text inside double quotes
  const parts = formula.split(/("[^"]*")/g);
  return parts
    .map((segment, idx) => {
      if (idx % 2 === 1) return segment; // quoted string
      return segment.replace(
        CELL_REF_REGEX,
        (match, absCol: string, colLetters: string, absRow: string, rowNumStr: string) => {
          const origCol = letterToColIndex(colLetters);
          const origRow = Number(rowNumStr) - 1;
          if (origCol < 0 || origCol > 16383 || origRow < 0) return match;
          const nextCol = absCol ? origCol : origCol + dCol;
          const nextRow = absRow ? origRow : origRow + dRow;
          if (nextCol < 0 || nextRow < 0) return '#REF!';
          return `${absCol}${colIndexToLetter(nextCol)}${absRow}${nextRow + 1}`;
        }
      );
    })
    .join('');
}

/**
 * WPS/Excel F4 shortcut: cycles A1 -> $A$1 -> A$1 -> $A1 -> A1 around cursor in formula input.
 */
export function toggleReferenceLockAtCursor(
  formula: string,
  cursorPos: number
): { nextFormula: string; nextCursor: number } | null {
  if (!formula.startsWith('=')) return null;
  let match: RegExpExecArray | null;
  const re = /(\$?)([A-Za-z]{1,3})(\$?)(\d+)/g;
  while ((match = re.exec(formula)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (cursorPos >= start && cursorPos <= end) {
      const [, absCol, colL, absRow, rowN] = match;
      let nextRef: string;
      if (!absCol && !absRow) nextRef = `$${colL}$${rowN}`;
      else if (absCol && absRow) nextRef = `${colL}$${rowN}`;
      else if (!absCol && absRow) nextRef = `$${colL}${rowN}`;
      else nextRef = `${colL}${rowN}`;

      const nextFormula = formula.slice(0, start) + nextRef + formula.slice(end);
      return { nextFormula, nextCursor: start + nextRef.length };
    }
  }
  return null;
}

// ============================================================================
// Smart Auto-Fill Generator (for Fill Handle Drag, Ctrl+D, Ctrl+R)
// ============================================================================

const CN_WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const CN_WEEKDAYS_FULL = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];

export function generateAutoFillSequence(
  sourceCells: Array<CellData | undefined>,
  targetCount: number,
  stepRow: number,
  stepCol: number
): Array<CellData | undefined> {
  const srcLen = sourceCells.length;
  if (srcLen === 0 || targetCount <= 0) return [];

  // Check if all source cells are pure numbers (for arithmetic progression)
  const numericSrc = sourceCells.map((c) => {
    if (!c || c.raw.trim() === '' || c.raw.startsWith('=')) return null;
    const n = Number(c.raw.trim());
    return Number.isNaN(n) ? null : n;
  });

  const allNumeric = numericSrc.every((n) => n !== null);
  const firstRaw = sourceCells[0]?.raw.trim() || '';

  const results: Array<CellData | undefined> = [];

  for (let i = 0; i < targetCount; i++) {
    const srcIdx = i % srcLen;
    const template = sourceCells[srcIdx];
    const cloned = cloneCellData(template);

    if (!cloned || cloned.raw === '') {
      results.push(cloned);
      continue;
    }

    // 1. Formula: shift relative references by exact step offset
    if (isFormulaCell(cloned)) {
      const deltaSteps = i + srcLen - srcIdx;
      cloned.raw = shiftFormulaReferences(
        cloned.raw,
        stepRow * deltaSteps,
        stepCol * deltaSteps
      );
      results.push(cloned);
      continue;
    }

    // 2. Arithmetic progression when 2+ numbers are selected
    if (allNumeric && srcLen >= 2) {
      const nums = numericSrc as number[];
      const diff = nums[srcLen - 1] - nums[srcLen - 2];
      const nextVal = nums[srcLen - 1] + diff * (i + 1);
      cloned.raw = String(Number(nextVal.toPrecision(12)));
      results.push(cloned);
      continue;
    }

    // 3. Single-cell smart patterns
    if (srcLen === 1) {
      // ISO Date YYYY-MM-DD
      const dateMatch = firstRaw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
      if (dateMatch) {
        const dt = new Date(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]));
        dt.setDate(dt.getDate() + (i + 1));
        cloned.raw = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        results.push(cloned);
        continue;
      }

      // Chinese weekdays
      const wIdx = CN_WEEKDAYS.indexOf(firstRaw);
      if (wIdx >= 0) {
        cloned.raw = CN_WEEKDAYS[(wIdx + i + 1) % 7];
        results.push(cloned);
        continue;
      }
      const wfIdx = CN_WEEKDAYS_FULL.indexOf(firstRaw);
      if (wfIdx >= 0) {
        cloned.raw = CN_WEEKDAYS_FULL[(wfIdx + i + 1) % 7];
        results.push(cloned);
        continue;
      }

      // Month pattern e.g. "1月" -> "2月"
      const monthMatch = firstRaw.match(/^(\d{1,2})月$/);
      if (monthMatch) {
        const m = ((Number(monthMatch[1]) - 1 + i + 1) % 12) + 1;
        cloned.raw = `${m}月`;
        results.push(cloned);
        continue;
      }

      // Prefix + number + optional suffix e.g. "Q1", "第1周", "项目 1"
      const patternMatch = firstRaw.match(/^(.*?)(\d+)([^\d]*)$/);
      if (patternMatch && (patternMatch[1] || patternMatch[3])) {
        const [, pre, numStr, suf] = patternMatch;
        const nextNum = Number(numStr) + (i + 1);
        const padded =
          numStr.length > 1 && numStr.startsWith('0')
            ? String(nextNum).padStart(numStr.length, '0')
            : String(nextNum);
        cloned.raw = `${pre}${padded}${suf}`;
        results.push(cloned);
        continue;
      }
    }

    // Default: repeat value + style
    results.push(cloned);
  }

  return results;
}
