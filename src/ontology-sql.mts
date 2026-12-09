// Bounded, read-only, basis-pinned SQL subset parser, planner, and evaluator over an OntologySnapshot.
//
// Supported grammar (fail-closed on everything else):
//   [EXPLAIN]
//   SELECT [DISTINCT] <select_item> (, <select_item>)*
//   FROM <table> [[AS] <alias>]
//   [(INNER | LEFT [OUTER]) JOIN <table> [[AS] <alias>] ON <expr>]*
//   [WHERE <expr>]
//   [GROUP BY <col_ref> (, <col_ref>)*]
//   [HAVING <expr>]
//   [ORDER BY <expr> [ASC | DESC] (, ...)*]
//   [LIMIT <int> [OFFSET <int>]]
//   [;]
//
// Refuses: INSERT, UPDATE, DELETE, DROP, ALTER, CREATE, TRUNCATE, REPLACE, MERGE,
// GRANT, REVOKE, PRAGMA, ATTACH, EXEC, WITH, UNION, subqueries, multiple statements,
// arbitrary functions, deep expression nesting, prototype-polluting aliases,
// caller limit escalation, wall-clock timeouts, and scans/results exceeding configured bounds.

import {
  buildVisibilityFilter,
  resolveBoundedLimits,
  clampLimit,
  FORBIDDEN_OBJECT_KEYS,
} from './ontology.mts';
import {
  getCachedAst,
  clearSqlAstCache,
  getSqlAstCacheStats,
  compareValues,
  compileQueryPlan,
  getOrBuildHashIndex,
  getExistingHashIndex,
  probeHashIndex,
  getOrBuildRangeIndex,
  getExistingRangeIndex,
  probeRangeIndex,
  TOP_N_HEAP_MIN_ROWS,
} from './ontology-sql-planner.mts';

export { clearSqlAstCache, getSqlAstCacheStats };

export const DEFAULT_SQL_LIMITS = Object.freeze({
  maxQueryBytes: 16 * 1024,
  maxScanRows: 50_000,
  maxResultRows: 10_000,
  maxOutputBytes: 8 * 1024 * 1024,
  timeoutMs: 20_000,
});

const CALLER_SQL_LIMIT_KEYS = Object.freeze(['maxScanRows', 'maxResultRows', 'maxOutputBytes', 'timeoutMs']);
const MAX_AST_DEPTH = 64;
const EMPTY_ROW = Object.freeze({});
const NUMERIC_STRING_RE = /^-?\d+(\.\d+)?$/;

const WRITE_OR_DDL_KEYWORDS = new Set([
  'INSERT', 'UPDATE', 'DELETE', 'DROP', 'ALTER', 'CREATE', 'TRUNCATE', 'REPLACE',
  'MERGE', 'GRANT', 'REVOKE', 'EXEC', 'EXECUTE', 'ATTACH', 'DETACH', 'PRAGMA',
  'COPY', 'CALL', 'VACUUM', 'REINDEX', 'BEGIN', 'COMMIT', 'ROLLBACK', 'SAVEPOINT',
]);

const UNSUPPORTED_CLAUSE_KEYWORDS = new Set([
  'WITH', 'UNION', 'INTERSECT', 'EXCEPT', 'WINDOW', 'OVER', 'INTO', 'FOR', 'FETCH',
]);

const AGGREGATE_FUNCS = new Set(['COUNT', 'SUM', 'AVG', 'MIN', 'MAX']);
const SCALAR_FUNCS = new Set(['LOWER', 'UPPER', 'LENGTH', 'COALESCE']);

export class SqlError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'SqlError';
    this.code = code;
    this.detail = detail ?? null;
  }
}

const bad = (code, detail) => { throw new SqlError(code, detail); };

function assertSafeSqlIdent(name) {
  if (typeof name !== 'string' || !name || FORBIDDEN_OBJECT_KEYS.has(name)) {
    bad('sql-forbidden-identifier', String(name));
  }
  return name;
}

// --- Tokenizer ---

function tokenize(sql) {
  const tokens = [];
  let i = 0;
  const n = sql.length;

  while (i < n) {
    const ch = sql[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < n && sql[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end < 0) bad('sql-syntax-error', 'unterminated block comment');
      i = end + 2;
      continue;
    }
    if (ch === "'") {
      let val = '';
      i += 1;
      let closed = false;
      while (i < n) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { val += "'"; i += 2; continue; }
          i += 1; closed = true; break;
        }
        val += sql[i++];
      }
      if (!closed) bad('sql-syntax-error', 'unterminated string literal');
      tokens.push({ type: 'string', value: val });
      continue;
    }
    if (ch === '"') {
      let val = '';
      i += 1;
      let closed = false;
      while (i < n) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') { val += '"'; i += 2; continue; }
          i += 1; closed = true; break;
        }
        val += sql[i++];
      }
      if (!closed || !val) bad('sql-syntax-error', 'invalid quoted identifier');
      tokens.push({ type: 'ident', value: val, quoted: true });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(sql[i + 1] ?? ''))) {
      let start = i;
      let sawDot = false;
      while (i < n && (/[0-9]/.test(sql[i]) || (!sawDot && sql[i] === '.'))) {
        if (sql[i] === '.') sawDot = true;
        i += 1;
      }
      const raw = sql.slice(start, i);
      const num = Number(raw);
      if (!Number.isFinite(num)) bad('sql-syntax-error', `bad number ${raw}`);
      tokens.push({ type: 'number', value: num });
      continue;
    }
    const two = sql.slice(i, i + 2);
    if (two === '!=' || two === '<>' || two === '<=' || two === '>=') {
      tokens.push({ type: 'op', value: two === '<>' ? '!=' : two });
      i += 2;
      continue;
    }
    if ('=<>+-*/(),.;'.includes(ch)) {
      tokens.push({ type: 'punc', value: ch });
      i += 1;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let start = i;
      while (i < n && /[a-zA-Z0-9_]/.test(sql[i])) i += 1;
      const word = sql.slice(start, i);
      tokens.push({ type: 'word', value: word, upper: word.toUpperCase() });
      continue;
    }
    bad('sql-syntax-error', `unexpected character "${ch}" at position ${i}`);
  }
  tokens.push({ type: 'eof', value: null });
  return tokens;
}

// --- Parser (with bounded recursion depth + LRU AST Cache) ---

const RESERVED_ALIAS = new Set([
  'FROM', 'WHERE', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER',
  'ON', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET', 'ASC', 'DESC', 'UNION',
  'INTERSECT', 'EXCEPT', 'INTO', 'SET', 'VALUES', 'EXPLAIN',
]);

function parseSqlUncached(sql) {
  const tokens = tokenize(sql);
  let pos = 0;

  const peek = (offset = 0) => tokens[pos + offset] ?? { type: 'eof', value: null };
  const next = () => tokens[pos++];
  const isWord = (kw, offset = 0) => {
    const t = peek(offset);
    return t.type === 'word' && t.upper === kw;
  };
  const isPunc = (ch, offset = 0) => {
    const t = peek(offset);
    return (t.type === 'punc' || t.type === 'op') && t.value === ch;
  };
  const eatWord = (kw) => { if (isWord(kw)) { next(); return true; } return false; };
  const expectWord = (kw) => {
    if (!isWord(kw)) bad('sql-syntax-error', `expected ${kw}, got ${peek().value ?? 'EOF'}`);
    return next();
  };
  const expectPunc = (ch) => {
    if (!isPunc(ch)) bad('sql-syntax-error', `expected "${ch}", got ${peek().value ?? 'EOF'}`);
    return next();
  };

  const explain = eatWord('EXPLAIN');

  const first = peek();
  if (first.type === 'word' && WRITE_OR_DDL_KEYWORDS.has(first.upper)) {
    bad('sql-write-refused', `${first.upper} statements are forbidden (read-only engine)`);
  }
  if (first.type === 'word' && UNSUPPORTED_CLAUSE_KEYWORDS.has(first.upper)) {
    bad('sql-unsupported-construct', `${first.upper} is not supported`);
  }
  if (!eatWord('SELECT')) {
    bad('sql-unsupported-construct', `only SELECT queries are supported (got ${first.value ?? 'EOF'})`);
  }

  function parseIdent() {
    const t = peek();
    if (t.type === 'ident' || t.type === 'word') { next(); return assertSafeSqlIdent(t.value); }
    bad('sql-syntax-error', `expected identifier, got ${t.value ?? 'EOF'}`);
  }

  function parseOptionalAlias() {
    if (eatWord('AS')) return parseIdent();
    const t = peek();
    if (t.type === 'ident') { next(); return assertSafeSqlIdent(t.value); }
    if (t.type === 'word' && !RESERVED_ALIAS.has(t.upper)) { next(); return assertSafeSqlIdent(t.value); }
    return null;
  }

  function checkDepth(depth) {
    if (depth > MAX_AST_DEPTH) bad('sql-expression-too-deep', `exceeded max nesting depth ${MAX_AST_DEPTH}`);
  }

  function parsePrimary(depth) {
    checkDepth(depth);
    const t = peek();
    if (t.type === 'number') { next(); return { kind: 'literal', value: t.value }; }
    if (t.type === 'string') { next(); return { kind: 'literal', value: t.value }; }
    if (t.type === 'word' && t.upper === 'TRUE') { next(); return { kind: 'literal', value: true }; }
    if (t.type === 'word' && t.upper === 'FALSE') { next(); return { kind: 'literal', value: false }; }
    if (t.type === 'word' && t.upper === 'NULL') { next(); return { kind: 'literal', value: null }; }
    if (isPunc('(')) {
      next();
      if (isWord('SELECT')) bad('sql-unsupported-construct', 'subqueries are not supported');
      const e = parseOr(depth + 1);
      expectPunc(')');
      return e;
    }
    if (isPunc('*')) { next(); return { kind: 'star', table: null }; }
    if (t.type === 'word' || t.type === 'ident') {
      if (t.type === 'word' && isPunc('(', 1)) {
        const fn = t.upper;
        next();
        expectPunc('(');
        if (AGGREGATE_FUNCS.has(fn)) {
          const distinct = eatWord('DISTINCT');
          let arg;
          if (isPunc('*')) {
            if (fn !== 'COUNT') bad('sql-syntax-error', `${fn}(*) is not valid`);
            next();
            arg = { kind: 'star', table: null };
          } else {
            arg = parseAddSub(depth + 1);
          }
          expectPunc(')');
          if (isWord('OVER')) bad('sql-unsupported-construct', 'window functions (OVER) are not supported');
          return { kind: 'agg', fn, distinct, arg };
        }
        if (SCALAR_FUNCS.has(fn)) {
          const args = [];
          if (!isPunc(')')) {
            do { args.push(parseAddSub(depth + 1)); } while (isPunc(',') && next());
          }
          expectPunc(')');
          return { kind: 'call', fn, args };
        }
        bad('sql-unsupported-function', `function "${t.value}" is not allowlisted`);
      }
      const firstPart = parseIdent();
      if (isPunc('.')) {
        next();
        if (isPunc('*')) { next(); return { kind: 'star', table: firstPart }; }
        const col = parseIdent();
        return { kind: 'column', table: firstPart, column: col };
      }
      return { kind: 'column', table: null, column: firstPart };
    }
    bad('sql-syntax-error', `unexpected token "${t.value ?? 'EOF'}" in expression`);
  }

  function parseUnary(depth) {
    checkDepth(depth);
    if (isPunc('-')) { next(); return { kind: 'unary', op: '-', expr: parseUnary(depth + 1) }; }
    if (isPunc('+')) { next(); return parseUnary(depth + 1); }
    return parsePrimary(depth);
  }

  function parseMulDiv(depth) {
    let left = parseUnary(depth);
    while (isPunc('*') || isPunc('/')) {
      const op = next().value;
      left = { kind: 'binary', op, left, right: parseUnary(depth + 1) };
    }
    return left;
  }

  function parseAddSub(depth) {
    let left = parseMulDiv(depth);
    while (isPunc('+') || isPunc('-')) {
      const op = next().value;
      left = { kind: 'binary', op, left, right: parseMulDiv(depth + 1) };
    }
    return left;
  }

  function parseComparison(depth) {
    const left = parseAddSub(depth);
    if (eatWord('IS')) {
      const negated = eatWord('NOT');
      expectWord('NULL');
      return { kind: 'is_null', expr: left, negated };
    }
    const negated = eatWord('NOT');
    if (eatWord('IN')) {
      expectPunc('(');
      if (isWord('SELECT')) bad('sql-unsupported-construct', 'IN (SELECT ...) subqueries are not supported');
      const items = [];
      do { items.push(parseAddSub(depth + 1)); } while (isPunc(',') && next());
      expectPunc(')');
      return { kind: 'in', expr: left, items, negated };
    }
    if (eatWord('LIKE')) {
      const pattern = parseAddSub(depth + 1);
      return { kind: 'like', expr: left, pattern, negated };
    }
    if (eatWord('BETWEEN')) {
      const low = parseAddSub(depth + 1);
      expectWord('AND');
      const high = parseAddSub(depth + 1);
      return { kind: 'between', expr: left, low, high, negated };
    }
    if (negated) bad('sql-syntax-error', 'unexpected NOT after expression');

    const t = peek();
    if ((t.type === 'punc' && (t.value === '=' || t.value === '<' || t.value === '>')) || t.type === 'op') {
      const op = next().value;
      return { kind: 'binary', op, left, right: parseAddSub(depth + 1) };
    }
    return left;
  }

  function parseNot(depth) {
    checkDepth(depth);
    if (eatWord('NOT')) return { kind: 'not', expr: parseNot(depth + 1) };
    return parseComparison(depth);
  }

  function parseAnd(depth) {
    let left = parseNot(depth);
    while (eatWord('AND')) left = { kind: 'binary', op: 'AND', left, right: parseNot(depth + 1) };
    return left;
  }

  function parseOr(depth) {
    checkDepth(depth);
    let left = parseAnd(depth);
    while (eatWord('OR')) left = { kind: 'binary', op: 'OR', left, right: parseAnd(depth + 1) };
    return left;
  }

  const distinct = eatWord('DISTINCT');

  const select = [];
  do {
    const expr = parseAddSub(0);
    if (expr.kind === 'star') {
      select.push({ expr, alias: null });
    } else {
      const alias = parseOptionalAlias();
      select.push({ expr, alias });
    }
  } while (isPunc(',') && next());

  if (isWord('INTO')) bad('sql-write-refused', 'SELECT INTO is forbidden');

  expectWord('FROM');
  if (isPunc('(')) bad('sql-unsupported-construct', 'subqueries in FROM are not supported');
  const fromTable = parseIdent();
  const fromAlias = parseOptionalAlias() ?? fromTable;
  const from = { table: fromTable, alias: fromAlias };

  const joins = [];
  for (;;) {
    let joinKind = null;
    if (eatWord('JOIN')) joinKind = 'inner';
    else if (eatWord('INNER')) { expectWord('JOIN'); joinKind = 'inner'; }
    else if (eatWord('LEFT')) { eatWord('OUTER'); expectWord('JOIN'); joinKind = 'left'; }
    else if (isWord('RIGHT') || isWord('FULL') || isWord('CROSS')) {
      bad('sql-unsupported-construct', `${peek().upper} JOIN is not supported (use INNER or LEFT JOIN)`);
    } else {
      break;
    }
    if (isPunc('(')) bad('sql-unsupported-construct', 'subqueries in JOIN are not supported');
    const table = parseIdent();
    const alias = parseOptionalAlias() ?? table;
    expectWord('ON');
    const on = parseOr(0);
    joins.push({ kind: joinKind, table, alias, on });
  }

  let where = null;
  if (eatWord('WHERE')) where = parseOr(0);

  let groupBy = null;
  if (eatWord('GROUP')) {
    expectWord('BY');
    groupBy = [];
    do { groupBy.push(parseAddSub(0)); } while (isPunc(',') && next());
  }

  let having = null;
  if (eatWord('HAVING')) having = parseOr(0);

  let orderBy = null;
  if (eatWord('ORDER')) {
    expectWord('BY');
    orderBy = [];
    do {
      const expr = parseAddSub(0);
      let dir = 'ASC';
      if (eatWord('DESC')) dir = 'DESC';
      else eatWord('ASC');
      orderBy.push({ expr, dir });
    } while (isPunc(',') && next());
  }

  let limit = null;
  let offset = 0;
  if (eatWord('LIMIT')) {
    const t = next();
    if (t.type !== 'number' || !Number.isInteger(t.value) || t.value < 0) {
      bad('sql-syntax-error', 'LIMIT requires a non-negative integer');
    }
    limit = t.value;
    if (eatWord('OFFSET')) {
      const o = next();
      if (o.type !== 'number' || !Number.isInteger(o.value) || o.value < 0) {
        bad('sql-syntax-error', 'OFFSET requires a non-negative integer');
      }
      offset = o.value;
    }
  } else if (eatWord('OFFSET')) {
    const o = next();
    if (o.type !== 'number' || !Number.isInteger(o.value) || o.value < 0) {
      bad('sql-syntax-error', 'OFFSET requires a non-negative integer');
    }
    offset = o.value;
  }

  if (isPunc(';')) next();
  if (peek().type !== 'eof') {
    const rem = peek();
    if (rem.type === 'word' && WRITE_OR_DDL_KEYWORDS.has(rem.upper)) {
      bad('sql-write-refused', `multiple/write statement "${rem.upper}" is forbidden`);
    }
    if (rem.type === 'word' && UNSUPPORTED_CLAUSE_KEYWORDS.has(rem.upper)) {
      bad('sql-unsupported-construct', `${rem.upper} is not supported`);
    }
    bad('sql-syntax-error', `unexpected trailing token "${rem.value}"`);
  }

  return { explain, distinct, select, from, joins, where, groupBy, having, orderBy, limit, offset };
}

export function parseSql(sql, { maxQueryBytes = DEFAULT_SQL_LIMITS.maxQueryBytes } = {}) {
  if (typeof sql !== 'string' || !sql.trim()) bad('sql-empty', 'SQL query must be a non-empty string');
  if (Buffer.byteLength(sql, 'utf8') > maxQueryBytes) {
    bad('sql-query-too-large', `exceeds ${maxQueryBytes} bytes`);
  }
  return getCachedAst(sql, parseSqlUncached);
}

// --- Zero-Allocation Compiled Expression Evaluator ---

function likeMatch(value, pattern) {
  if (value === null || value === undefined || pattern === null || pattern === undefined) return false;
  const s = String(value);
  const p = String(pattern);
  let si = 0, pi = 0, starIdx = -1, matchIdx = 0;
  while (si < s.length) {
    if (pi < p.length && (p[pi] === '_' || p[pi] === s[si])) { si += 1; pi += 1; }
    else if (pi < p.length && p[pi] === '%') { starIdx = pi++; matchIdx = si; }
    else if (starIdx !== -1) { pi = starIdx + 1; si = ++matchIdx; }
    else return false;
  }
  while (pi < p.length && p[pi] === '%') pi += 1;
  return pi === p.length;
}

function evalCompiled(expr, rowOrTuple, projected, groupRows, checkTimeout, depth = 0) {
  if (depth > MAX_AST_DEPTH) bad('sql-expression-too-deep', `exceeded max nesting depth ${MAX_AST_DEPTH}`);
  switch (expr.kind) {
    case 'literal':
      return expr.value;
    case 'col_single': {
      const v = rowOrTuple[expr.key];
      return v === undefined ? null : v;
    }
    case 'col_slot': {
      const tObj = rowOrTuple[expr.slot];
      if (!tObj) return null;
      const v = tObj[expr.key];
      return v === undefined ? null : v;
    }
    case 'col_null':
      return null;
    case 'col_projected':
      if (projected && Object.hasOwn(projected, expr.name)) return projected[expr.name];
      return evalCompiled(expr.fallback, rowOrTuple, null, groupRows, checkTimeout, depth);
    case 'col_ambiguous': {
      let found = false;
      let value = null;
      const cands = expr.candidates;
      for (let i = 0; i < cands.length; i++) {
        const c = cands[i];
        const tObj = rowOrTuple[c.slot];
        if (tObj && Object.hasOwn(tObj, c.key)) {
          if (found) bad('sql-ambiguous-column', expr.column);
          found = true;
          value = tObj[c.key];
        }
      }
      return value === undefined ? null : value;
    }
    case 'unary': {
      const v = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1);
      if (v === null || v === undefined) return null;
      return -Number(v);
    }
    case 'not':
      return !evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1);
    case 'is_null': {
      const v = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1);
      const isNull = v === null || v === undefined;
      return expr.negated ? !isNull : isNull;
    }
    case 'in': {
      const v = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1);
      let matched = false;
      if (v !== null && v !== undefined) {
        if (expr.constSet !== null && typeof v === expr.constType) {
          matched = expr.constSet.has(v);
        } else {
          const items = expr.items;
          for (let i = 0; i < items.length; i++) {
            const iv = evalCompiled(items[i], rowOrTuple, projected, groupRows, checkTimeout, depth + 1);
            if (iv !== null && iv !== undefined && compareValues(v, iv) === 0) {
              matched = true;
              break;
            }
          }
        }
      }
      return expr.negated ? !matched : matched;
    }
    case 'like': {
      const v = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1);
      const p = evalCompiled(expr.pattern, rowOrTuple, projected, groupRows, checkTimeout, depth + 1);
      const matched = likeMatch(v, p);
      return expr.negated ? !matched : matched;
    }
    case 'between': {
      const v = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1);
      const lo = evalCompiled(expr.low, rowOrTuple, projected, groupRows, checkTimeout, depth + 1);
      const hi = evalCompiled(expr.high, rowOrTuple, projected, groupRows, checkTimeout, depth + 1);
      const matched = v !== null && v !== undefined
        && lo !== null && lo !== undefined
        && hi !== null && hi !== undefined
        && compareValues(v, lo) >= 0 && compareValues(v, hi) <= 0;
      return expr.negated ? !matched : matched;
    }
    case 'call': {
      const args = expr.args;
      if (expr.fn === 'LOWER') {
        const v0 = args.length > 0 ? evalCompiled(args[0], rowOrTuple, projected, groupRows, checkTimeout, depth + 1) : null;
        return v0 == null ? null : String(v0).toLowerCase();
      }
      if (expr.fn === 'UPPER') {
        const v0 = args.length > 0 ? evalCompiled(args[0], rowOrTuple, projected, groupRows, checkTimeout, depth + 1) : null;
        return v0 == null ? null : String(v0).toUpperCase();
      }
      if (expr.fn === 'LENGTH') {
        const v0 = args.length > 0 ? evalCompiled(args[0], rowOrTuple, projected, groupRows, checkTimeout, depth + 1) : null;
        return v0 == null ? null : String(v0).length;
      }
      if (expr.fn === 'COALESCE') {
        for (let i = 0; i < args.length; i++) {
          const v = evalCompiled(args[i], rowOrTuple, projected, groupRows, checkTimeout, depth + 1);
          if (v !== null && v !== undefined) return v;
        }
        return null;
      }
      bad('sql-unsupported-function', expr.fn);
      return null;
    }
    case 'agg': {
      if (!groupRows) bad('sql-aggregate-not-allowed-here', expr.fn);
      const n = groupRows.length;
      if (expr.fn === 'COUNT' && expr.arg.kind === 'star') return n;
      const arg = expr.arg;
      const fn = expr.fn;
      if (!expr.distinct) {
        if (fn === 'COUNT') {
          let cnt = 0;
          for (let i = 0; i < n; i++) {
            checkTimeout();
            const v = evalCompiled(arg, groupRows[i], null, null, checkTimeout, depth + 1);
            if (v !== null && v !== undefined) cnt += 1;
          }
          return cnt;
        }
        if (fn === 'SUM' || fn === 'AVG') {
          let sum = 0;
          let numCount = 0;
          for (let i = 0; i < n; i++) {
            checkTimeout();
            const v = evalCompiled(arg, groupRows[i], null, null, checkTimeout, depth + 1);
            if (v === null || v === undefined) continue;
            const num = typeof v === 'number' ? v : Number(v);
            if (Number.isFinite(num)) {
              sum += num;
              numCount += 1;
            }
          }
          if (numCount === 0) return null;
          return fn === 'SUM' ? sum : sum / numCount;
        }
        if (fn === 'MIN' || fn === 'MAX') {
          let best = null;
          let hasBest = false;
          const wantMin = fn === 'MIN';
          for (let i = 0; i < n; i++) {
            checkTimeout();
            const v = evalCompiled(arg, groupRows[i], null, null, checkTimeout, depth + 1);
            if (v === null || v === undefined) continue;
            if (!hasBest) {
              best = v;
              hasBest = true;
            } else {
              const c = compareValues(v, best);
              if (wantMin ? c < 0 : c > 0) best = v;
            }
          }
          return hasBest ? best : null;
        }
        bad('sql-unsupported-function', fn);
        return null;
      }

      // DISTINCT aggregate
      const seen = new Set();
      let cnt = 0;
      let sum = 0;
      let numCount = 0;
      let best = null;
      let hasBest = false;
      for (let i = 0; i < n; i++) {
        checkTimeout();
        const v = evalCompiled(arg, groupRows[i], null, null, checkTimeout, depth + 1);
        if (v === null || v === undefined) continue;
        const k = `${typeof v}:${String(v)}`;
        if (seen.has(k)) continue;
        seen.add(k);
        cnt += 1;
        if (fn === 'SUM' || fn === 'AVG') {
          const num = typeof v === 'number' ? v : Number(v);
          if (Number.isFinite(num)) { sum += num; numCount += 1; }
        } else if (fn === 'MIN' || fn === 'MAX') {
          if (!hasBest) { best = v; hasBest = true; }
          else {
            const c = compareValues(v, best);
            if (fn === 'MIN' ? c < 0 : c > 0) best = v;
          }
        }
      }
      if (fn === 'COUNT') return cnt;
      if (cnt === 0) return null;
      if (fn === 'MIN' || fn === 'MAX') return hasBest ? best : null;
      if (numCount === 0) return null;
      if (fn === 'SUM') return sum;
      if (fn === 'AVG') return sum / numCount;
      bad('sql-unsupported-function', fn);
      return null;
    }
    case 'binary': {
      const op = expr.op;
      if (op === 'AND') {
        return Boolean(evalCompiled(expr.left, rowOrTuple, projected, groupRows, checkTimeout, depth + 1))
          && Boolean(evalCompiled(expr.right, rowOrTuple, projected, groupRows, checkTimeout, depth + 1));
      }
      if (op === 'OR') {
        return Boolean(evalCompiled(expr.left, rowOrTuple, projected, groupRows, checkTimeout, depth + 1))
          || Boolean(evalCompiled(expr.right, rowOrTuple, projected, groupRows, checkTimeout, depth + 1));
      }
      const l = evalCompiled(expr.left, rowOrTuple, projected, groupRows, checkTimeout, depth + 1);
      const r = evalCompiled(expr.right, rowOrTuple, projected, groupRows, checkTimeout, depth + 1);
      if (op === '+' || op === '-' || op === '*' || op === '/') {
        if (l === null || r === null || l === undefined || r === undefined) return null;
        const ln = typeof l === 'number' ? l : Number(l);
        const rn = typeof r === 'number' ? r : Number(r);
        if (!Number.isFinite(ln) || !Number.isFinite(rn)) return null;
        if (op === '+') return ln + rn;
        if (op === '-') return ln - rn;
        if (op === '*') return ln * rn;
        return rn === 0 ? null : ln / rn;
      }
      if (l === null || r === null || l === undefined || r === undefined) return false;
      const cmp = compareValues(l, r);
      if (op === '=') return cmp === 0;
      if (op === '!=') return cmp !== 0;
      if (op === '<') return cmp < 0;
      if (op === '<=') return cmp <= 0;
      if (op === '>') return cmp > 0;
      if (op === '>=') return cmp >= 0;
      bad('sql-unsupported-operator', op);
      return false;
    }
    default:
      bad('sql-unsupported-expression', expr.kind);
      return null;
  }
}

function evalPredicates(preds, rowOrTuple, checkTimeout) {
  for (let i = 0; i < preds.length; i++) {
    if (!evalCompiled(preds[i], rowOrTuple, null, null, checkTimeout)) return false;
  }
  return true;
}

function setSafeProp(obj, key, value) {
  assertSafeSqlIdent(key);
  Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
}

// --- Physical Execution Operators ---

function executeTableScan(scan, visible, tickScan, checkTimeout, maxCollect = Infinity) {
  if (scan.emptyResult || maxCollect <= 0) return [];
  const table = scan.table;
  const residual = scan.residualFilters;
  const hasResidual = residual.length > 0;
  const out = [];

  if (scan.accessPath === 'pk-index' && table.pkIndex) {
    const pkCol = scan.indexColumn;
    const vals = scan.lookupValues;
    const seen = vals.length > 1 ? new Set() : null;
    for (let i = 0; i < vals.length; i++) {
      checkTimeout();
      const target = vals[i];
      if (target === null || target === undefined) continue;
      const row = table.pkIndex.get(String(target));
      if (!row) continue;
      if (seen) {
        if (seen.has(row)) continue;
        seen.add(row);
      }
      tickScan(1);
      if (compareValues(row[pkCol], target) !== 0) continue;
      if (!visible(row)) continue;
      if (hasResidual && !evalPredicates(residual, row, checkTimeout)) continue;
      out.push(row);
      if (out.length >= maxCollect) break;
    }
    return out;
  }

  if (scan.accessPath === 'secondary-hash-index') {
    const idx = getOrBuildHashIndex(table, scan.indexColumn);
    const vals = scan.lookupValues;
    const seen = vals.length > 1 ? new Set() : null;
    let needFallback = false;
    for (let i = 0; i < vals.length; i++) {
      checkTimeout();
      const bucket = probeHashIndex(idx, vals[i]);
      if (bucket === null) { needFallback = true; break; }
      for (let j = 0; j < bucket.length; j++) {
        const row = bucket[j];
        if (seen) {
          if (seen.has(row)) continue;
          seen.add(row);
        }
        tickScan(1);
        checkTimeout();
        if (!visible(row)) continue;
        if (hasResidual && !evalPredicates(residual, row, checkTimeout)) continue;
        out.push(row);
        if (out.length >= maxCollect) return out;
      }
    }
    if (!needFallback) return out;
    out.length = 0;
    // Rare mixed-type fallback to full table scan with all pushed predicates
  }

  if (scan.accessPath === 'secondary-range-index') {
    const idx = getOrBuildRangeIndex(table, scan.indexColumn);
    const probed = probeRangeIndex(idx, scan.rangeSpec);
    if (probed !== null) {
      const { entries, start, end } = probed;
      for (let i = start; i < end; i++) {
        tickScan(1);
        checkTimeout();
        const row = entries[i].row;
        if (!visible(row)) continue;
        if (hasResidual && !evalPredicates(residual, row, checkTimeout)) continue;
        out.push(row);
        if (out.length >= maxCollect) break;
      }
      return out;
    }
    // Cross-type / mixed-type fallback to full table scan with all pushed predicates
  }

  // Table scan (direct or fallback)
  const rows = table.rows;
  const filters = scan.accessPath === 'table-scan' ? residual : scan.allCompiledPushed;
  const hasFilters = filters.length > 0;
  for (let i = 0; i < rows.length; i++) {
    tickScan(1);
    checkTimeout();
    const row = rows[i];
    if (!visible(row)) continue;
    if (hasFilters && !evalPredicates(filters, row, checkTimeout)) continue;
    out.push(row);
    if (out.length >= maxCollect) break;
  }
  return out;
}

/**
 * Index-order scan for unfiltered single-table `ORDER BY col [ASC|DESC] LIMIT K [OFFSET M]`
 * when an existing homogeneous sorted range index already exists on `col`.
 * Preserves exact stable tie order (ascending original row order on ties) and NULL ordering
 * (NULLs first in ASC, NULLs last in DESC, matching compareValues).
 */
function executeIndexOrderScan(table, col, dir, limit, offset, visible, tickScan, checkTimeout) {
  const index = getExistingRangeIndex(table, col);
  if (!index || index.valueType === 'mixed') return null;
  const maxNeeded = limit + offset;
  if (maxNeeded <= 0) return [];
  const collected = [];
  const { entries, nullRows } = index;

  const collectNulls = () => {
    for (let i = 0; i < nullRows.length && collected.length < maxNeeded; i++) {
      tickScan(1);
      checkTimeout();
      const row = nullRows[i];
      if (visible(row)) collected.push(row);
    }
  };

  if (dir === 'ASC') {
    collectNulls();
    for (let i = 0; i < entries.length && collected.length < maxNeeded; i++) {
      tickScan(1);
      checkTimeout();
      const row = entries[i].row;
      if (visible(row)) collected.push(row);
    }
  } else {
    // DESC: emit equal-value tie runs in forward order to match stable sort exactly
    let hi = entries.length - 1;
    while (hi >= 0 && collected.length < maxNeeded) {
      const val = entries[hi].value;
      let lo = hi;
      while (lo > 0 && entries[lo - 1].value === val) lo -= 1;
      for (let i = lo; i <= hi && collected.length < maxNeeded; i++) {
        tickScan(1);
        checkTimeout();
        const row = entries[i].row;
        if (visible(row)) collected.push(row);
      }
      hi = lo - 1;
    }
    if (collected.length < maxNeeded) collectNulls();
  }

  return offset > 0 ? collected.slice(offset, offset + limit) : collected.slice(0, limit);
}

// --- Equi-Hash Join & Index-Probe Join ---

function makeCompositeHashKey(values) {
  let key = '';
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === undefined) return null;
    let part;
    if (typeof v === 'number') {
      part = `n:${v === 0 ? 0 : v}`;
    } else if (typeof v === 'string') {
      const trimmed = v.trim();
      if (NUMERIC_STRING_RE.test(trimmed)) {
        const num = Number(trimmed);
        part = Number.isFinite(num) ? `n:${num === 0 ? 0 : num}` : `s:${v.length}:${v}`;
      } else {
        part = `s:${v.length}:${v}`;
      }
    } else if (typeof v === 'boolean') {
      part = v ? 'b:1' : 'b:0';
    } else {
      part = `o:${String(v)}`;
    }
    key = i === 0 ? part : `${key}\0${part}`;
  }
  return key;
}

function makeSingleJoinMap() {
  return { map: new Map(), hasNumbers: false, hasStrings: false, hasNonCanonicalNumericStrings: false };
}

function addSingleJoinEntry(jm, val, item) {
  if (val === null || val === undefined) return;
  let key = val;
  if (typeof val === 'number') {
    jm.hasNumbers = true;
    if (val === 0) key = 0;
  } else if (typeof val === 'string') {
    jm.hasStrings = true;
    if (!jm.hasNonCanonicalNumericStrings && NUMERIC_STRING_RE.test(val.trim())) {
      const num = Number(val);
      if (Number.isFinite(num) && String(num) !== val) jm.hasNonCanonicalNumericStrings = true;
    }
  }
  let bucket = jm.map.get(key);
  if (!bucket) {
    bucket = [item];
    jm.map.set(key, bucket);
  } else {
    bucket.push(item);
  }
}

function cloneTupleWithRight(leftTuple, rightSlot, rightRow) {
  const next = leftTuple.slice();
  next[rightSlot] = rightRow;
  return next;
}

function executeJoinStep(working, joinStep, visible, tickScan, checkTimeout) {
  if (working.length === 0) return [];
  const { kind, rightSlot, rightScan, equiKeys, residualOnCompiled, strategy } = joinStep;
  const hasResidualOn = residualOnCompiled.length > 0;

  // --- Nested-Loop Fallback (only when ON has no equi-join key pair) ---
  if (strategy !== 'hash-join' || equiKeys.length === 0) {
    const rightRows = executeTableScan(rightScan, visible, tickScan, checkTimeout);
    const out = [];
    for (let li = 0; li < working.length; li++) {
      const leftTuple = working[li];
      let matched = false;
      for (let ri = 0; ri < rightRows.length; ri++) {
        tickScan(1);
        checkTimeout();
        const candidate = cloneTupleWithRight(leftTuple, rightSlot, rightRows[ri]);
        if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout)) {
          out.push(candidate);
          matched = true;
        }
      }
      if (!matched && kind === 'left') {
        out.push(cloneTupleWithRight(leftTuple, rightSlot, EMPTY_ROW));
      }
    }
    return out;
  }

  // Fast short-circuit when right scan is statically empty
  if (rightScan.emptyResult) {
    if (kind === 'inner') return [];
    const out = new Array(working.length);
    for (let li = 0; li < working.length; li++) {
      out[li] = cloneTupleWithRight(working[li], rightSlot, EMPTY_ROW);
    }
    return out;
  }

  // --- Index-Probe Hash Join (O(|left| * fanout) without full right scan!) ---
  if (equiKeys.length === 1 && equiKeys[0].rightColumn) {
    const rightTable = rightScan.table;
    const rightCol = equiKeys[0].rightColumn;
    const leftKeyExpr = equiKeys[0].leftCompiled;
    const rightFilters = rightScan.accessPath === 'table-scan' ? rightScan.residualFilters : rightScan.allCompiledPushed;
    const hasRightFilters = rightFilters.length > 0;

    const usePkProbe = Boolean(
      rightTable.pkIndex
      && rightTable.pkColumn === rightCol
      && working.length * 2 < rightTable.rows.length
      && (rightScan.accessPath === 'table-scan' || working.length < rightScan.estimatedRows),
    );
    const existingSecHash = (!usePkProbe && rightScan.accessPath === 'table-scan')
      ? getExistingHashIndex(rightTable, rightCol)
      : null;
    const useSecHashProbe = !usePkProbe && rightScan.accessPath === 'table-scan' && (
      (existingSecHash !== null && working.length * 4 < rightTable.rows.length)
      || (working.length <= 256 && working.length * 8 < rightTable.rows.length && rightTable.rows.length >= 64)
    );

    if (usePkProbe) {
      const pkIndex = rightTable.pkIndex;
      const out = [];
      for (let li = 0; li < working.length; li++) {
        checkTimeout();
        const leftTuple = working[li];
        const lv = evalCompiled(leftKeyExpr, leftTuple, null, null, checkTimeout);
        let matched = false;
        if (lv !== null && lv !== undefined) {
          const rr = pkIndex.get(String(lv));
          if (rr) {
            tickScan(1);
            if (
              compareValues(lv, rr[rightCol]) === 0
              && visible(rr)
              && (!hasRightFilters || evalPredicates(rightFilters, rr, checkTimeout))
            ) {
              const candidate = cloneTupleWithRight(leftTuple, rightSlot, rr);
              if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout)) {
                out.push(candidate);
                matched = true;
              }
            }
          }
        }
        if (!matched && kind === 'left') {
          out.push(cloneTupleWithRight(leftTuple, rightSlot, EMPTY_ROW));
        }
      }
      return out;
    }

    if (useSecHashProbe) {
      const hashIdx = existingSecHash ?? getOrBuildHashIndex(rightTable, rightCol);
      const out = [];
      let fallbackToFull = false;
      for (let li = 0; li < working.length; li++) {
        checkTimeout();
        const leftTuple = working[li];
        const lv = evalCompiled(leftKeyExpr, leftTuple, null, null, checkTimeout);
        let matched = false;
        if (lv !== null && lv !== undefined) {
          const bucket = probeHashIndex(hashIdx, lv);
          if (bucket === null) { fallbackToFull = true; break; }
          for (let bi = 0; bi < bucket.length; bi++) {
            tickScan(1);
            checkTimeout();
            const rr = bucket[bi];
            if (!visible(rr)) continue;
            if (hasRightFilters && !evalPredicates(rightFilters, rr, checkTimeout)) continue;
            const candidate = cloneTupleWithRight(leftTuple, rightSlot, rr);
            if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout)) {
              out.push(candidate);
              matched = true;
            }
          }
        }
        if (!matched && kind === 'left') {
          out.push(cloneTupleWithRight(leftTuple, rightSlot, EMPTY_ROW));
        }
      }
      if (!fallbackToFull) return out;
    }
  }

  // --- Standard O(N + M) Equi-Hash Join ---
  const rightRows = executeTableScan(rightScan, visible, tickScan, checkTimeout);
  if (kind === 'inner' && rightRows.length === 0) return [];

  const isSingleKey = equiKeys.length === 1;
  const out = [];

  if (isSingleKey) {
    const leftKeyExpr = equiKeys[0].leftCompiled;
    const rightKeyExpr = equiKeys[0].rightCompiled;
    const buildRight = kind === 'left' || rightRows.length <= working.length;

    if (buildRight) {
      const jm = makeSingleJoinMap();
      for (let ri = 0; ri < rightRows.length; ri++) {
        checkTimeout();
        const rr = rightRows[ri];
        const rv = evalCompiled(rightKeyExpr, rr, null, null, checkTimeout);
        addSingleJoinEntry(jm, rv, rr);
      }

      if (!jm.hasNonCanonicalNumericStrings) {
        for (let li = 0; li < working.length; li++) {
          checkTimeout();
          const leftTuple = working[li];
          const lv = evalCompiled(leftKeyExpr, leftTuple, null, null, checkTimeout);
          let matched = false;
          if (lv !== null && lv !== undefined) {
            const bucket = probeHashIndex(jm, lv);
            if (bucket && bucket.length > 0) {
              for (let bi = 0; bi < bucket.length; bi++) {
                if (bi > 0) tickScan(1);
                checkTimeout();
                const candidate = cloneTupleWithRight(leftTuple, rightSlot, bucket[bi]);
                if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout)) {
                  out.push(candidate);
                  matched = true;
                }
              }
            }
          }
          if (!matched && kind === 'left') {
            out.push(cloneTupleWithRight(leftTuple, rightSlot, EMPTY_ROW));
          }
        }
        return out;
      }
    } else {
      // INNER JOIN with smaller left side: build hash map on left tuples, probe with right rows
      const jm = makeSingleJoinMap();
      for (let li = 0; li < working.length; li++) {
        checkTimeout();
        const lt = working[li];
        const lv = evalCompiled(leftKeyExpr, lt, null, null, checkTimeout);
        addSingleJoinEntry(jm, lv, lt);
      }
      if (!jm.hasNonCanonicalNumericStrings) {
        for (let ri = 0; ri < rightRows.length; ri++) {
          checkTimeout();
          const rr = rightRows[ri];
          const rv = evalCompiled(rightKeyExpr, rr, null, null, checkTimeout);
          if (rv === null || rv === undefined) continue;
          const bucket = probeHashIndex(jm, rv);
          if (!bucket || bucket.length === 0) continue;
          for (let bi = 0; bi < bucket.length; bi++) {
            if (bi > 0) tickScan(1);
            checkTimeout();
            const candidate = cloneTupleWithRight(bucket[bi], rightSlot, rr);
            if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout)) {
              out.push(candidate);
            }
          }
        }
        return out;
      }
    }
  }

  // Composite multi-key (or rare non-canonical numeric string) Equi-Hash Join
  const keyCount = equiKeys.length;
  const buildRight = kind === 'left' || rightRows.length <= working.length;
  const tmpVals = new Array(keyCount);

  if (buildRight) {
    const map = new Map();
    for (let ri = 0; ri < rightRows.length; ri++) {
      checkTimeout();
      const rr = rightRows[ri];
      let hasNull = false;
      for (let k = 0; k < keyCount; k++) {
        const v = evalCompiled(equiKeys[k].rightCompiled, rr, null, null, checkTimeout);
        if (v === null || v === undefined) { hasNull = true; break; }
        tmpVals[k] = v;
      }
      if (hasNull) continue;
      const hk = makeCompositeHashKey(tmpVals);
      if (hk === null) continue;
      const entry = { row: rr, keys: tmpVals.slice() };
      let bucket = map.get(hk);
      if (!bucket) { bucket = [entry]; map.set(hk, bucket); }
      else bucket.push(entry);
    }

    for (let li = 0; li < working.length; li++) {
      checkTimeout();
      const leftTuple = working[li];
      let hasNull = false;
      for (let k = 0; k < keyCount; k++) {
        const v = evalCompiled(equiKeys[k].leftCompiled, leftTuple, null, null, checkTimeout);
        if (v === null || v === undefined) { hasNull = true; break; }
        tmpVals[k] = v;
      }
      let matched = false;
      if (!hasNull) {
        const hk = makeCompositeHashKey(tmpVals);
        const bucket = hk !== null ? map.get(hk) : undefined;
        if (bucket) {
          for (let bi = 0; bi < bucket.length; bi++) {
            if (bi > 0) tickScan(1);
            checkTimeout();
            const bEntry = bucket[bi];
            let keysEqual = true;
            for (let k = 0; k < keyCount; k++) {
              if (compareValues(tmpVals[k], bEntry.keys[k]) !== 0) { keysEqual = false; break; }
            }
            if (!keysEqual) continue;
            const candidate = cloneTupleWithRight(leftTuple, rightSlot, bEntry.row);
            if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout)) {
              out.push(candidate);
              matched = true;
            }
          }
        }
      }
      if (!matched && kind === 'left') {
        out.push(cloneTupleWithRight(leftTuple, rightSlot, EMPTY_ROW));
      }
    }
    return out;
  }

  // Composite INNER JOIN building on smaller left side
  const map = new Map();
  for (let li = 0; li < working.length; li++) {
    checkTimeout();
    const lt = working[li];
    let hasNull = false;
    for (let k = 0; k < keyCount; k++) {
      const v = evalCompiled(equiKeys[k].leftCompiled, lt, null, null, checkTimeout);
      if (v === null || v === undefined) { hasNull = true; break; }
      tmpVals[k] = v;
    }
    if (hasNull) continue;
    const hk = makeCompositeHashKey(tmpVals);
    if (hk === null) continue;
    const entry = { tuple: lt, keys: tmpVals.slice() };
    let bucket = map.get(hk);
    if (!bucket) { bucket = [entry]; map.set(hk, bucket); }
    else bucket.push(entry);
  }

  for (let ri = 0; ri < rightRows.length; ri++) {
    checkTimeout();
    const rr = rightRows[ri];
    let hasNull = false;
    for (let k = 0; k < keyCount; k++) {
      const v = evalCompiled(equiKeys[k].rightCompiled, rr, null, null, checkTimeout);
      if (v === null || v === undefined) { hasNull = true; break; }
      tmpVals[k] = v;
    }
    if (hasNull) continue;
    const hk = makeCompositeHashKey(tmpVals);
    const bucket = hk !== null ? map.get(hk) : undefined;
    if (!bucket) continue;
    for (let bi = 0; bi < bucket.length; bi++) {
      if (bi > 0) tickScan(1);
      checkTimeout();
      const bEntry = bucket[bi];
      let keysEqual = true;
      for (let k = 0; k < keyCount; k++) {
        if (compareValues(bEntry.keys[k], tmpVals[k]) !== 0) { keysEqual = false; break; }
      }
      if (!keysEqual) continue;
      const candidate = cloneTupleWithRight(bEntry.tuple, rightSlot, rr);
      if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout)) {
        out.push(candidate);
      }
    }
  }
  return out;
}

// --- Schwartzian Transform + Bounded Top-N Binary Heap ---

/**
 * Compare two Schwartzian sort entries according to `orderBy`, with `seq` tie-breaker for stability.
 * Returns < 0 if `a` should appear BEFORE `b` in the final output.
 */
function compareSingleSort(aKey, aSeq, bKey, bSeq, desc) {
  const c = compareValues(aKey, bKey);
  if (c !== 0) return desc ? -c : c;
  return aSeq - bSeq;
}

function compareMultiSort(aKeys, aSeq, bKeys, bSeq, dirs) {
  for (let i = 0; i < dirs.length; i++) {
    const c = compareValues(aKeys[i], bKeys[i]);
    if (c !== 0) return dirs[i] ? -c : c;
  }
  return aSeq - bSeq;
}

/**
 * Sort or select Top-K (`limit + offset`) from `items` using Schwartzian transform
 * (evaluating ORDER BY expressions ONCE per item) and a worst-at-root bounded binary heap
 * when `limit !== null && items.length > TOP_N_HEAP_MIN_ROWS && k < items.length / 2`.
 *
 * `evalKey(item, orderSpec)` returns the value of one ORDER BY expression for `item`.
 */
function orderAndSlice(items, orderBy, limit, offset, evalKey, checkTimeout) {
  const n = items.length;
  if (n === 0) return [];
  if (!orderBy || orderBy.length === 0) {
    const sliced = offset > 0 ? items.slice(offset) : items;
    return limit !== null ? sliced.slice(0, limit) : sliced;
  }
  if (limit === 0) return [];

  const k = limit !== null ? (limit + offset) : null;
  const useHeap = k !== null && n > TOP_N_HEAP_MIN_ROWS && k < (n >>> 1);

  if (orderBy.length === 1) {
    const spec = orderBy[0];
    const desc = spec.dir === 'DESC';

    if (useHeap) {
      // Worst-at-root binary heap of max size k (node is "worse" if compareSingleSort(a, b) > 0)
      const heap = new Array(k);
      let size = 0;

      const siftUp = (idx) => {
        const node = heap[idx];
        while (idx > 0) {
          const parentIdx = (idx - 1) >>> 1;
          const parent = heap[parentIdx];
          if (compareSingleSort(node.key, node.seq, parent.key, parent.seq, desc) > 0) {
            heap[idx] = parent;
            idx = parentIdx;
          } else {
            break;
          }
        }
        heap[idx] = node;
      };

      const siftDown = (idx) => {
        const node = heap[idx];
        const half = size >>> 1;
        while (idx < half) {
          let childIdx = (idx << 1) + 1;
          let child = heap[childIdx];
          const rightIdx = childIdx + 1;
          if (
            rightIdx < size
            && compareSingleSort(heap[rightIdx].key, heap[rightIdx].seq, child.key, child.seq, desc) > 0
          ) {
            childIdx = rightIdx;
            child = heap[rightIdx];
          }
          if (compareSingleSort(child.key, child.seq, node.key, node.seq, desc) > 0) {
            heap[idx] = child;
            idx = childIdx;
          } else {
            break;
          }
        }
        heap[idx] = node;
      };

      for (let i = 0; i < n; i++) {
        checkTimeout();
        const item = items[i];
        const key = evalKey(item, spec);
        if (size < k) {
          heap[size] = { key, seq: i, item };
          siftUp(size);
          size += 1;
        } else {
          // Zero-allocation reject path: skip ~99% of rows without allocating an entry
          const root = heap[0];
          const c = compareValues(key, root.key);
          // Candidate beats root strictly iff (desc ? c > 0 : c < 0).
          // On tie (c === 0), candidate has i > root.seq so it loses to root!
          if (desc ? c > 0 : c < 0) {
            heap[0] = { key, seq: i, item };
            siftDown(0);
          }
        }
      }

      const winners = heap.slice(0, size);
      winners.sort((a, b) => compareSingleSort(a.key, a.seq, b.key, b.seq, desc));
      const start = Math.min(offset, winners.length);
      const end = Math.min(start + limit, winners.length);
      const out = new Array(end - start);
      for (let i = start; i < end; i++) out[i - start] = winners[i].item;
      return out;
    }

    // Full Schwartzian sort (single key)
    const decorated = new Array(n);
    for (let i = 0; i < n; i++) {
      checkTimeout();
      decorated[i] = { key: evalKey(items[i], spec), seq: i, item: items[i] };
    }
    decorated.sort((a, b) => {
      checkTimeout();
      return compareSingleSort(a.key, a.seq, b.key, b.seq, desc);
    });
    const start = Math.min(offset, n);
    const end = limit !== null ? Math.min(start + limit, n) : n;
    const out = new Array(end - start);
    for (let i = start; i < end; i++) out[i - start] = decorated[i].item;
    return out;
  }

  // Multi-column ORDER BY
  const keyCount = orderBy.length;
  const dirs = orderBy.map((s) => s.dir === 'DESC');

  if (useHeap) {
    const heap = new Array(k);
    let size = 0;

    const siftUp = (idx) => {
      const node = heap[idx];
      while (idx > 0) {
        const parentIdx = (idx - 1) >>> 1;
        const parent = heap[parentIdx];
        if (compareMultiSort(node.keys, node.seq, parent.keys, parent.seq, dirs) > 0) {
          heap[idx] = parent;
          idx = parentIdx;
        } else {
          break;
        }
      }
      heap[idx] = node;
    };

    const siftDown = (idx) => {
      const node = heap[idx];
      const half = size >>> 1;
      while (idx < half) {
        let childIdx = (idx << 1) + 1;
        let child = heap[childIdx];
        const rightIdx = childIdx + 1;
        if (
          rightIdx < size
          && compareMultiSort(heap[rightIdx].keys, heap[rightIdx].seq, child.keys, child.seq, dirs) > 0
        ) {
          childIdx = rightIdx;
          child = heap[rightIdx];
        }
        if (compareMultiSort(child.keys, child.seq, node.keys, node.seq, dirs) > 0) {
          heap[idx] = child;
          idx = childIdx;
        } else {
          break;
        }
      }
      heap[idx] = node;
    };

    const tmpKeys = new Array(keyCount);
    for (let i = 0; i < n; i++) {
      checkTimeout();
      const item = items[i];
      for (let m = 0; m < keyCount; m++) tmpKeys[m] = evalKey(item, orderBy[m]);
      if (size < k) {
        heap[size] = { keys: tmpKeys.slice(), seq: i, item };
        siftUp(size);
        size += 1;
      } else {
        const root = heap[0];
        if (compareMultiSort(tmpKeys, i, root.keys, root.seq, dirs) < 0) {
          heap[0] = { keys: tmpKeys.slice(), seq: i, item };
          siftDown(0);
        }
      }
    }

    const winners = heap.slice(0, size);
    winners.sort((a, b) => compareMultiSort(a.keys, a.seq, b.keys, b.seq, dirs));
    const start = Math.min(offset, winners.length);
    const end = Math.min(start + limit, winners.length);
    const out = new Array(end - start);
    for (let i = start; i < end; i++) out[i - start] = winners[i].item;
    return out;
  }

  // Full Schwartzian sort (multi-column)
  const decorated = new Array(n);
  for (let i = 0; i < n; i++) {
    checkTimeout();
    const item = items[i];
    const keys = new Array(keyCount);
    for (let m = 0; m < keyCount; m++) keys[m] = evalKey(item, orderBy[m]);
    decorated[i] = { keys, seq: i, item };
  }
  decorated.sort((a, b) => {
    checkTimeout();
    return compareMultiSort(a.keys, a.seq, b.keys, b.seq, dirs);
  });
  const start = Math.min(offset, n);
  const end = limit !== null ? Math.min(start + limit, n) : n;
  const out = new Array(end - start);
  for (let i = start; i < end; i++) out[i - start] = decorated[i].item;
  return out;
}

// --- Projection Helpers ---

function projectRow(plan, rowOrTuple, groupRows, colSet, checkTimeout) {
  const projected = {};
  const select = plan.select;
  const tables = plan.scope.tables;

  for (let i = 0; i < select.length; i++) {
    const item = select[i];
    if (item.isStar) {
      if (item.starSlot !== null) {
        const tObj = plan.isSingleTable ? rowOrTuple : rowOrTuple[item.starSlot];
        if (!tObj) bad('sql-unknown-table-alias', item.starTable);
        const keys = Object.keys(tObj);
        for (let k = 0; k < keys.length; k++) {
          const key = keys[k];
          setSafeProp(projected, key, tObj[key]);
          if (colSet) colSet.add(key);
        }
      } else if (plan.isSingleTable) {
        const keys = Object.keys(rowOrTuple);
        for (let k = 0; k < keys.length; k++) {
          const key = keys[k];
          setSafeProp(projected, key, rowOrTuple[key]);
          if (colSet) colSet.add(key);
        }
      } else {
        for (let s = 0; s < tables.length; s++) {
          const alias = tables[s].aliasLower;
          const tObj = rowOrTuple[s];
          if (!tObj) continue;
          const keys = Object.keys(tObj);
          for (let k = 0; k < keys.length; k++) {
            const rawKey = keys[k];
            const outKey = Object.hasOwn(projected, rawKey) ? `${alias}_${rawKey}` : rawKey;
            setSafeProp(projected, outKey, tObj[rawKey]);
            if (colSet) colSet.add(outKey);
          }
        }
      }
    } else {
      setSafeProp(projected, item.colName, evalCompiled(item.expr, rowOrTuple, null, groupRows, checkTimeout));
      if (colSet) colSet.add(item.colName);
    }
  }
  return projected;
}

function resolveLimitsAndValidate(snapshot, opts) {
  if (!snapshot || !(snapshot.tables instanceof Map)) bad('invalid-snapshot', 'verified OntologySnapshot required');
  if (opts.basisCid && snapshot.basisCid !== opts.basisCid) {
    bad('basis-cid-mismatch', `expected ${opts.basisCid}, got ${snapshot.basisCid}`);
  }
  // Caller-provided limits can ONLY tighten below hardCaps (never raise them).
  const hardCaps = { ...DEFAULT_SQL_LIMITS, ...(opts.hardLimits ?? {}) };
  const limits = resolveBoundedLimits(opts.limits, hardCaps, CALLER_SQL_LIMIT_KEYS, SqlError);
  if (opts.maxScanRows !== undefined) {
    limits.maxScanRows = clampLimit(opts.maxScanRows, limits.maxScanRows, hardCaps.maxScanRows, 'maxScanRows', SqlError);
  }
  if (opts.maxResultRows !== undefined) {
    limits.maxResultRows = clampLimit(opts.maxResultRows, limits.maxResultRows, hardCaps.maxResultRows, 'maxResultRows', SqlError);
  }
  if (opts.maxOutputBytes !== undefined) {
    limits.maxOutputBytes = clampLimit(opts.maxOutputBytes, limits.maxOutputBytes, hardCaps.maxOutputBytes, 'maxOutputBytes', SqlError);
  }
  if (opts.timeoutMs !== undefined) {
    limits.timeoutMs = clampLimit(opts.timeoutMs, limits.timeoutMs, hardCaps.timeoutMs, 'timeoutMs', SqlError);
  }
  return limits;
}

/**
 * Compile and return the structured logical/physical query plan for a read-only SQL query
 * without executing it. Accepts either `SELECT ...` or `EXPLAIN SELECT ...`.
 */
export function explainSql(snapshot, sql, opts = {}) {
  const limits = resolveLimitsAndValidate(snapshot, opts);
  const ast = parseSql(sql, { maxQueryBytes: limits.maxQueryBytes });
  const plan = compileQueryPlan(snapshot, ast, SqlError);
  return {
    basisCid: snapshot.basisCid,
    query: sql,
    readOnly: true,
    limits,
    plan: plan.explain,
  };
}

/**
 * Execute a read-only SQL query against a pinned OntologySnapshot.
 * Enforces basisCid equality, fail-closed visibility filter, cooperative timeout,
 * and hard upper bounds on limits. Supports `EXPLAIN SELECT ...` syntax.
 */
export function executeSql(snapshot, sql, opts = {}) {
  const limits = resolveLimitsAndValidate(snapshot, opts);
  const ast = parseSql(sql, { maxQueryBytes: limits.maxQueryBytes });
  const plan = compileQueryPlan(snapshot, ast, SqlError);

  if (ast.explain) {
    return {
      basisCid: snapshot.basisCid,
      query: sql,
      columns: ['plan'],
      rows: [plan.explain],
      rowCount: 1,
      scannedRows: 0,
      readOnly: true,
      limits,
      plan: plan.explain,
    };
  }

  const visible = buildVisibilityFilter(opts);
  const deadline = performance.now() + limits.timeoutMs;
  let opCount = 0;
  const checkTimeout = () => {
    if ((++opCount & 1023) === 0 && performance.now() > deadline) {
      bad('sql-timeout', `query exceeded timeoutMs=${limits.timeoutMs}`);
    }
  };
  const checkTimeoutNow = () => {
    if (performance.now() > deadline) {
      bad('sql-timeout', `query exceeded timeoutMs=${limits.timeoutMs}`);
    }
  };

  let scannedRows = 0;
  const tickScan = (n = 1) => {
    scannedRows += n;
    if (scannedRows > limits.maxScanRows) {
      bad('scan-limit-exceeded', `exceeded maxScanRows=${limits.maxScanRows}`);
    }
  };

  // --- Fast Path: Index-Order Scan for unfiltered single-table ORDER BY col LIMIT K ---
  if (plan.sort.strategy === 'index-order') {
    const orderedRows = executeIndexOrderScan(
      plan.baseScan.table,
      plan.sort.indexOrderColumn,
      plan.sort.indexOrderDir,
      plan.limit,
      plan.offset,
      visible,
      tickScan,
      checkTimeout,
    );
    if (orderedRows !== null) {
      if (orderedRows.length > limits.maxResultRows) {
        bad('result-limit-exceeded', `result has ${orderedRows.length} rows (maxResultRows=${limits.maxResultRows}; add LIMIT)`);
      }
      const colSet = new Set();
      const rows = new Array(orderedRows.length);
      for (let i = 0; i < orderedRows.length; i++) {
        rows[i] = projectRow(plan, orderedRows[i], null, colSet, checkTimeout);
      }
      const outputBytes = Buffer.byteLength(JSON.stringify(rows), 'utf8');
      if (outputBytes > limits.maxOutputBytes) {
        bad('output-size-exceeded', `result size ${outputBytes} exceeds maxOutputBytes=${limits.maxOutputBytes}`);
      }
      return {
        basisCid: snapshot.basisCid,
        query: sql,
        columns: [...colSet],
        rows,
        rowCount: rows.length,
        scannedRows,
        readOnly: true,
        limits,
      };
    }
  }

  // --- Base Table Scan ---
  // When single-table with no ORDER BY / DISTINCT / GROUP BY / residual WHERE and a LIMIT,
  // stop scanning as soon as limit + offset matching visible rows are collected.
  const canEarlyLimit = plan.isSingleTable
    && !plan.isAggregate
    && !plan.distinct
    && !plan.orderBy
    && plan.residualWhere.length === 0
    && plan.limit !== null;
  const baseMaxCollect = canEarlyLimit ? (plan.limit + plan.offset) : Infinity;

  const baseRows = executeTableScan(plan.baseScan, visible, tickScan, checkTimeout, baseMaxCollect);
  checkTimeoutNow();

  let working;
  if (plan.isSingleTable) {
    working = baseRows;
  } else {
    // Wrap base rows into fixed-size slot arrays (zero Map allocations)
    const slotCount = plan.slotCount;
    const baseSlot = plan.baseSlot;
    working = new Array(baseRows.length);
    for (let i = 0; i < baseRows.length; i++) {
      const tuple = new Array(slotCount);
      tuple[baseSlot] = baseRows[i];
      working[i] = tuple;
    }
    for (let j = 0; j < plan.joins.length; j++) {
      working = executeJoinStep(working, plan.joins[j], visible, tickScan, checkTimeout);
      checkTimeoutNow();
      if (working.length === 0) break;
    }
  }

  // Residual WHERE (post-join predicates, LEFT JOIN right-table WHERE predicates, 0-table constants)
  if (plan.residualWhere.length > 0 && working.length > 0) {
    const filtered = [];
    for (let i = 0; i < working.length; i++) {
      checkTimeout();
      if (evalPredicates(plan.residualWhere, working[i], checkTimeout)) {
        filtered.push(working[i]);
      }
    }
    working = filtered;
  }

  checkTimeoutNow();

  let rows = [];
  let columns = [];

  if (plan.isAggregate) {
    const groups = new Map();
    if (plan.groupBy && plan.groupBy.length > 0) {
      if (plan.groupBy.length === 1) {
        const gExpr = plan.groupBy[0];
        for (let i = 0; i < working.length; i++) {
          checkTimeout();
          const rowOrTuple = working[i];
          const v = evalCompiled(gExpr, rowOrTuple, null, null, checkTimeout);
          const key = v === undefined ? null : (v === 0 ? 0 : v);
          let bucket = groups.get(key);
          if (!bucket) { bucket = [rowOrTuple]; groups.set(key, bucket); }
          else bucket.push(rowOrTuple);
        }
      } else {
        const gCount = plan.groupBy.length;
        const gVals = new Array(gCount);
        for (let i = 0; i < working.length; i++) {
          checkTimeout();
          const rowOrTuple = working[i];
          for (let g = 0; g < gCount; g++) {
            gVals[g] = evalCompiled(plan.groupBy[g], rowOrTuple, null, null, checkTimeout);
          }
          const keyStr = JSON.stringify(gVals);
          let bucket = groups.get(keyStr);
          if (!bucket) { bucket = [rowOrTuple]; groups.set(keyStr, bucket); }
          else bucket.push(rowOrTuple);
        }
      }
    } else {
      groups.set('__all__', working);
    }

    const emptySample = plan.isSingleTable ? EMPTY_ROW : new Array(plan.slotCount).fill(EMPTY_ROW);
    let outputEntries = [];
    for (const groupRows of groups.values()) {
      checkTimeout();
      const sample = groupRows[0] ?? emptySample;
      if (plan.having && !evalCompiled(plan.having, sample, null, groupRows, checkTimeout)) continue;
      const colSet = columns.length === 0 ? new Set() : null;
      const projected = projectRow(plan, sample, groupRows, colSet, checkTimeout);
      if (colSet) columns = [...colSet];
      outputEntries.push({ projected, sample, groupRows });
    }

    if (plan.distinct) {
      const seen = new Set();
      const deduped = [];
      for (let i = 0; i < outputEntries.length; i++) {
        checkTimeout();
        const k = JSON.stringify(outputEntries[i].projected);
        if (seen.has(k)) continue;
        seen.add(k);
        deduped.push(outputEntries[i]);
      }
      outputEntries = deduped;
    }

    const limitedEntries = orderAndSlice(
      outputEntries,
      plan.orderBy,
      plan.limit,
      plan.offset,
      (entry, spec) => evalCompiled(spec.expr, entry.sample, entry.projected, entry.groupRows, checkTimeout),
      checkTimeout,
    );
    if (limitedEntries.length > limits.maxResultRows) {
      bad('result-limit-exceeded', `result has ${limitedEntries.length} rows (maxResultRows=${limits.maxResultRows}; add LIMIT)`);
    }
    rows = new Array(limitedEntries.length);
    for (let i = 0; i < limitedEntries.length; i++) rows[i] = limitedEntries[i].projected;
  } else if (plan.canSortBeforeProject) {
    // Sort / Top-N Heap BEFORE projection so we only project the winning LIMIT rows!
    const winningItems = orderAndSlice(
      working,
      plan.orderBy,
      plan.limit,
      plan.offset,
      (rowOrTuple, spec) => evalCompiled(spec.expr, rowOrTuple, null, null, checkTimeout),
      checkTimeout,
    );
    if (winningItems.length > limits.maxResultRows) {
      bad('result-limit-exceeded', `result has ${winningItems.length} rows (maxResultRows=${limits.maxResultRows}; add LIMIT)`);
    }
    const colSet = new Set();
    rows = new Array(winningItems.length);
    for (let i = 0; i < winningItems.length; i++) {
      checkTimeout();
      rows[i] = projectRow(plan, winningItems[i], null, colSet, checkTimeout);
    }
    columns = [...colSet];
  } else if (!plan.distinct) {
    // No ORDER BY, no DISTINCT: slice BEFORE projection!
    const start = Math.min(plan.offset, working.length);
    const end = plan.limit !== null ? Math.min(start + plan.limit, working.length) : working.length;
    const count = end - start;
    if (count > limits.maxResultRows) {
      bad('result-limit-exceeded', `result has ${count} rows (maxResultRows=${limits.maxResultRows}; add LIMIT)`);
    }
    const colSet = new Set();
    rows = new Array(count);
    for (let i = start; i < end; i++) {
      checkTimeout();
      rows[i - start] = projectRow(plan, working[i], null, colSet, checkTimeout);
    }
    columns = [...colSet];
  } else {
    // DISTINCT (with optional ORDER BY + LIMIT/OFFSET)
    const colSet = new Set();
    const seen = new Set();
    const deduped = [];
    for (let i = 0; i < working.length; i++) {
      checkTimeout();
      const rowOrTuple = working[i];
      const projected = projectRow(plan, rowOrTuple, null, colSet, checkTimeout);
      const k = JSON.stringify(projected);
      if (seen.has(k)) continue;
      seen.add(k);
      deduped.push({ projected, rowOrTuple });
    }
    columns = [...colSet];
    const limitedEntries = orderAndSlice(
      deduped,
      plan.orderBy,
      plan.limit,
      plan.offset,
      (entry, spec) => evalCompiled(spec.expr, entry.rowOrTuple, entry.projected, null, checkTimeout),
      checkTimeout,
    );
    if (limitedEntries.length > limits.maxResultRows) {
      bad('result-limit-exceeded', `result has ${limitedEntries.length} rows (maxResultRows=${limits.maxResultRows}; add LIMIT)`);
    }
    rows = new Array(limitedEntries.length);
    for (let i = 0; i < limitedEntries.length; i++) rows[i] = limitedEntries[i].projected;
  }

  const outputBytes = Buffer.byteLength(JSON.stringify(rows), 'utf8');
  if (outputBytes > limits.maxOutputBytes) {
    bad('output-size-exceeded', `result size ${outputBytes} exceeds maxOutputBytes=${limits.maxOutputBytes}`);
  }

  return {
    basisCid: snapshot.basisCid,
    query: sql,
    columns,
    rows,
    rowCount: rows.length,
    scannedRows,
    readOnly: true,
    limits,
  };
}
