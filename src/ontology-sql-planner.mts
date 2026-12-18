// Yataverse SQL Logical & Physical Query Planner, AST LRU Cache,
// Zero-Allocation Expression Compiler, and Lazy Secondary Auto-Indexes.
//
// Decouples parsing/caching, predicate pushdown, cardinality-aware join planning,
// access-path selection (PK index / secondary hash / secondary range / table scan),
// and sort strategy planning (index-order / top-n-heap / full-sort) from execution.

import { compareCodeUnits, FORBIDDEN_OBJECT_KEYS } from './ontology.mts';
import { commonSqlType, containsSqlDecimal, containsSqlInt64, containsSqlMap, containsSqlTimestamp, encodeSqlBinary, expressionSqlType, listElementType, nativeSqlType, needsSqlValueDecoding, type SqlArrowType } from './ontology-sql-types.mts';
import { compareSqlTimestamps, isSqlTimestampType, SqlTimestamp } from './ontology-sql-datetime.mts';
import { commonInlineType, comparisonPlan } from './ontology-sql-values.mts';
import { fitsInt64, isSqlIntegerType, parseInt64 } from './ontology-sql-int64.mts';
import { castDecimal, compareDecimals, decimalAggregateType, decimalArithmeticType, decimalFromLiteral, decimalRoundType, decimalType, isDecimalType, numericLiteralText, SqlDecimal } from './ontology-sql-decimal.mts';

export const SQL_AST_CACHE_MAX_ENTRIES = 256;
export const MAX_SECONDARY_INDEXES_PER_TABLE = 16;
export const TOP_N_HEAP_MIN_ROWS = 16;

const NUMERIC_STRING_RE = /^-?\d+(\.\d+)?$/;
const INTEGER_PAGINATION_FUNCTIONS = new Set([
  'DAY', 'DAYOFMONTH', 'DAYOFWEEK', 'DAYOFYEAR', 'HOUR', 'MINUTE', 'SECOND', 'MONTH', 'YEAR',
  'DATEDIFF', 'DATE_DIFF', 'WEEKOFYEAR', 'INSTR',
]);

// --- Bounded LRU Cache for Parsed SQL ASTs ---

const astCache = new Map();
let astCacheHits = 0;
let astCacheMisses = 0;

export function clearSqlAstCache() {
  astCache.clear();
  astCacheHits = 0;
  astCacheMisses = 0;
}

export function getSqlAstCacheStats() {
  return {
    entries: astCache.size,
    maxEntries: SQL_AST_CACHE_MAX_ENTRIES,
    hits: astCacheHits,
    misses: astCacheMisses,
  };
}

export function getCachedAst(sql, parseFn, dialect) {
  const key = `${dialect}\0${sql.trim()}`;
  const hit = astCache.get(key);
  if (hit !== undefined) {
    // Refresh LRU recency
    astCache.delete(key);
    astCache.set(key, hit);
    astCacheHits += 1;
    return hit;
  }
  const ast = parseFn(sql);
  astCacheMisses += 1;
  if (astCache.size >= SQL_AST_CACHE_MAX_ENTRIES) {
    const oldestKey = astCache.keys().next().value;
    if (oldestKey !== undefined) astCache.delete(oldestKey);
  }
  astCache.set(key, ast);
  return ast;
}

// --- Shared Canonical SQL Value Comparator ---

export function compareValues(a, b) {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (a instanceof Uint8Array) return b instanceof Uint8Array ? Buffer.compare(a, b) : -1;
  if (b instanceof Uint8Array) return 1;
  if (a instanceof SqlTimestamp || b instanceof SqlTimestamp) {
    const comparison = compareSqlTimestamps(a, b);
    if (comparison !== undefined) return comparison;
  }
  if (a instanceof SqlDecimal || b instanceof SqlDecimal) {
    const comparison = compareDecimals(a, b);
    if (comparison !== undefined) return comparison;
  }
  if (typeof a === 'bigint' || typeof b === 'bigint') {
    const lhs = typeof a === 'number' || typeof a === 'bigint' ? a : parseInt64(a);
    const rhs = typeof b === 'number' || typeof b === 'bigint' ? b : parseInt64(b);
    if (lhs !== undefined && rhs !== undefined) return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
  }
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return (a ? 1 : 0) - (b ? 1 : 0);
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const c = compareValues(a[i], b[i]);
      if (c !== 0) return c;
    }
    return a.length - b.length;
  }
  if (typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)
      && !(a instanceof Map) && !(b instanceof Map) && !(a instanceof Date) && !(b instanceof Date)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    const len = Math.min(aKeys.length, bKeys.length);
    for (let i = 0; i < len; i++) {
      const c = compareValues(a[aKeys[i]], b[bKeys[i]]);
      if (c !== 0) return c;
    }
    return aKeys.length - bKeys.length;
  }
  const na = typeof a === 'number' ? a : (typeof a === 'string' && NUMERIC_STRING_RE.test(a.trim()) ? Number(a) : NaN);
  const nb = typeof b === 'number' ? b : (typeof b === 'string' && NUMERIC_STRING_RE.test(b.trim()) ? Number(b) : NaN);
  if (Number.isFinite(na) && Number.isFinite(nb) && typeof a !== typeof b) return na - nb;
  return compareCodeUnits(a, b);
}

// --- Lazy Secondary Auto-Indexes (WeakMap keyed by immutable table.rows) ---

const tableIndexStores = new WeakMap();

function getIndexStore(table) {
  let store = tableIndexStores.get(table.rows);
  if (!store) {
    // Single combined LRU map keyed by "hash:<col>" or "range:<col>", capped at MAX_SECONDARY_INDEXES_PER_TABLE
    store = new Map();
    tableIndexStores.set(table.rows, store);
  }
  return store;
}

function lruGetIndex(store, key) {
  const entry = store.get(key);
  if (entry === undefined) return null;
  store.delete(key);
  store.set(key, entry);
  return entry;
}

function lruSetIndex(store, key, entry) {
  if (store.has(key)) store.delete(key);
  while (store.size >= MAX_SECONDARY_INDEXES_PER_TABLE) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
  store.set(key, entry);
}

export function getTableIndexStats(table) {
  const store = table?.rows ? tableIndexStores.get(table.rows) : null;
  if (!store) {
    return {
      total: 0,
      maxPerTable: MAX_SECONDARY_INDEXES_PER_TABLE,
      hashColumns: [],
      rangeColumns: [],
    };
  }
  const hashColumns = [];
  const rangeColumns = [];
  for (const k of store.keys()) {
    if (k.startsWith('hash:')) hashColumns.push(k.slice(5));
    else if (k.startsWith('range:')) rangeColumns.push(k.slice(6));
  }
  return {
    total: store.size,
    maxPerTable: MAX_SECONDARY_INDEXES_PER_TABLE,
    hashColumns,
    rangeColumns,
  };
}

export function getExistingHashIndex(table, canonicalCol) {
  const store = tableIndexStores.get(table.rows);
  if (!store) return null;
  return lruGetIndex(store, `hash:${canonicalCol}`);
}

export function getExistingRangeIndex(table, canonicalCol) {
  const store = tableIndexStores.get(table.rows);
  if (!store) return null;
  return lruGetIndex(store, `range:${canonicalCol}`);
}

export function getOrBuildHashIndex(table, canonicalCol) {
  const store = getIndexStore(table);
  const cacheKey = `hash:${canonicalCol}`;
  const existing = lruGetIndex(store, cacheKey);
  if (existing) return existing;

  const map = new Map();
  let binaryMap: Map<string, Record<string, unknown>[]> | undefined;
  let hasNumbers = false;
  let hasStrings = false;
  let hasNonCanonicalNumericStrings = false;
  const rows = table.rows;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const v = row[canonicalCol];
    if (v === null || v === undefined) continue;
    let key = v;
    const buckets = v instanceof Uint8Array ? (binaryMap ??= new Map()) : map;
    if (v instanceof Uint8Array) {
      key = encodeSqlBinary(v);
    } else if (typeof v === 'number') {
      hasNumbers = true;
      if (v === 0) key = 0;
    } else if (typeof v === 'string') {
      hasStrings = true;
      if (!hasNonCanonicalNumericStrings && NUMERIC_STRING_RE.test(v.trim())) {
        const num = Number(v);
        if (Number.isFinite(num) && String(num) !== v) {
          hasNonCanonicalNumericStrings = true;
        }
      }
    }
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = [row];
      buckets.set(key, bucket);
    } else {
      bucket.push(row);
    }
  }
  const index = {
    kind: 'hash',
    column: canonicalCol,
    map,
    binaryMap,
    hasNumbers,
    hasStrings,
    hasNonCanonicalNumericStrings,
  };
  lruSetIndex(store, cacheKey, index);
  return index;
}

/**
 * Probe a secondary hash index for rows matching `litVal` under `compareValues === 0`.
 * Returns `null` only in the rare mixed-type case (numeric lookup against non-canonical numeric strings)
 * to signal a safe fallback to table scan.
 */
export function probeHashIndex(index, litVal) {
  if (litVal instanceof Uint8Array) return index.binaryMap?.get(encodeSqlBinary(litVal)) ?? [];
  if (litVal instanceof SqlTimestamp) return index.map.get(litVal.microsSinceEpoch);
  if (litVal === null || litVal === undefined) return [];
  const t = typeof litVal;
  if (t === 'number') {
    if (index.hasNonCanonicalNumericStrings) return null;
    const norm = litVal === 0 ? 0 : litVal;
    const direct = index.map.get(norm);
    if (!index.hasStrings) return direct ?? [];
    const asStr = index.map.get(String(norm));
    if (!direct) return asStr ?? [];
    if (!asStr) return direct;
    return [...direct, ...asStr];
  }
  if (t === 'string') {
    const direct = index.map.get(litVal);
    if (!index.hasNumbers) return direct ?? [];
    if (!NUMERIC_STRING_RE.test(litVal.trim())) return direct ?? [];
    const asNum = Number(litVal);
    if (!Number.isFinite(asNum)) return direct ?? [];
    const numBucket = index.map.get(asNum === 0 ? 0 : asNum);
    if (!direct) return numBucket ?? [];
    if (!numBucket) return direct;
    return [...direct, ...numBucket];
  }
  return index.map.get(litVal) ?? [];
}

export function getOrBuildRangeIndex(table, canonicalCol) {
  const store = getIndexStore(table);
  const cacheKey = `range:${canonicalCol}`;
  const existing = lruGetIndex(store, cacheKey);
  if (existing) return existing;

  const rows = table.rows;
  const entries = [];
  const nullRows = [];
  let valueType = 'empty';
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const v = row[canonicalCol];
    if (v === null || v === undefined) {
      nullRows.push(row);
      continue;
    }
    const vt = typeof v;
    if (valueType === 'empty') valueType = vt;
    else if (valueType !== vt) valueType = 'mixed';
    entries.push({ value: v, row });
  }

  if (valueType === 'number') {
    entries.sort((a, b) => a.value - b.value);
  } else if (valueType === 'string') {
    entries.sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
  } else if (valueType === 'boolean') {
    entries.sort((a, b) => (a.value ? 1 : 0) - (b.value ? 1 : 0));
  } else if (valueType === 'mixed') {
    entries.sort((a, b) => compareValues(a.value, b.value));
  }

  const index = {
    kind: 'range',
    column: canonicalCol,
    entries,
    nullRows,
    valueType,
  };
  lruSetIndex(store, cacheKey, index);
  return index;
}

function coerceRangeBound(val, valueType) {
  if (valueType === 'empty') return { ok: true, value: val };
  if (valueType === 'mixed') return { ok: false, value: null };
  if (typeof val === valueType) return { ok: true, value: val };
  if (valueType === 'number' && typeof val === 'string' && NUMERIC_STRING_RE.test(val.trim())) {
    const n = Number(val);
    if (Number.isFinite(n)) return { ok: true, value: n };
  }
  // Cross-type range on string/boolean index (e.g. string col >= number) uses numeric comparison
  // in compareValues which disagrees with lexicographical index order -> safe fallback to scan.
  return { ok: false, value: null };
}

function lowerBoundNum(entries, target, inclusive) {
  let lo = 0;
  let hi = entries.length;
  if (inclusive) {
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (entries[mid].value < target) lo = mid + 1;
      else hi = mid;
    }
  } else {
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (entries[mid].value <= target) lo = mid + 1;
      else hi = mid;
    }
  }
  return lo;
}

function upperBoundNum(entries, target, inclusive) {
  let lo = 0;
  let hi = entries.length;
  if (inclusive) {
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (entries[mid].value <= target) lo = mid + 1;
      else hi = mid;
    }
  } else {
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (entries[mid].value < target) lo = mid + 1;
      else hi = mid;
    }
  }
  return lo;
}

/**
 * Binary-search a sorted range index for `{ lower, lowerInclusive, upper, upperInclusive }`.
 * Returns `{ entries, start, end }` or `null` if types are incompatible (caller falls back to table scan).
 */
export function probeRangeIndex(index, rangeSpec) {
  const { entries, valueType } = index;
  if (entries.length === 0) return { entries, start: 0, end: 0 };
  if (valueType === 'mixed') return null;

  let start = 0;
  let end = entries.length;
  if (rangeSpec.hasLower) {
    const c = coerceRangeBound(rangeSpec.lower, valueType);
    if (!c.ok) return null;
    start = lowerBoundNum(entries, c.value, rangeSpec.lowerInclusive);
  }
  if (rangeSpec.hasUpper) {
    const c = coerceRangeBound(rangeSpec.upper, valueType);
    if (!c.ok) return null;
    end = upperBoundNum(entries, c.value, rangeSpec.upperInclusive);
  }
  if (end < start) end = start;
  return { entries, start, end };
}

// --- AST Analysis & Formatting Helpers ---

export function hasAggregate(expr, maxDepth = 64, ErrorCtor = Error, depth = 0) {
  if (!expr) return false;
  if (depth > maxDepth) throw new ErrorCtor('sql-expression-too-deep', `exceeded max nesting depth ${maxDepth}`);
  if (expr.kind === 'agg') return true;
  if (expr.kind === 'window') {
    const src = expr.spec ?? expr;
    return (src.args ?? []).some((a) => hasAggregate(a, maxDepth, ErrorCtor, depth + 1))
      || (src.partitionBy ?? []).some((a) => hasAggregate(a, maxDepth, ErrorCtor, depth + 1))
      || (src.orderBy ?? []).some((o) => hasAggregate(o.expr, maxDepth, ErrorCtor, depth + 1));
  }
  if (expr.kind === 'binary') {
    return hasAggregate(expr.left, maxDepth, ErrorCtor, depth + 1)
      || hasAggregate(expr.right, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'explode') return hasAggregate(expr.arg, maxDepth, ErrorCtor, depth + 1);
  if (expr.kind === 'unary' || expr.kind === 'not' || expr.kind === 'is_null' || expr.kind === 'cast' || expr.kind === 'coerce' || expr.kind === 'extract' || expr.kind === 'field_access') {
    return hasAggregate(expr.expr, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'index_access') {
    return hasAggregate(expr.expr, maxDepth, ErrorCtor, depth + 1)
      || hasAggregate(expr.index, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'case') {
    return hasAggregate(expr.subject, maxDepth, ErrorCtor, depth + 1)
      || expr.branches.some((b) => hasAggregate(b.when, maxDepth, ErrorCtor, depth + 1) || hasAggregate(b.then, maxDepth, ErrorCtor, depth + 1))
      || hasAggregate(expr.elseExpr, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'call') return expr.args.some((a) => hasAggregate(a, maxDepth, ErrorCtor, depth + 1));
  if (expr.kind === 'in') {
    return hasAggregate(expr.expr, maxDepth, ErrorCtor, depth + 1)
      || expr.items.some((a) => hasAggregate(a, maxDepth, ErrorCtor, depth + 1));
  }
  if (expr.kind === 'in_subquery') {
    return hasAggregate(expr.expr, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'like' || expr.kind === 'rlike') {
    return hasAggregate(expr.expr, maxDepth, ErrorCtor, depth + 1)
      || hasAggregate(expr.pattern, maxDepth, ErrorCtor, depth + 1)
      || hasAggregate(expr.escape, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'between') {
    return hasAggregate(expr.expr, maxDepth, ErrorCtor, depth + 1)
      || hasAggregate(expr.low, maxDepth, ErrorCtor, depth + 1)
      || hasAggregate(expr.high, maxDepth, ErrorCtor, depth + 1);
  }
  return false;
}

export function hasWindow(expr, maxDepth = 64, ErrorCtor = Error, depth = 0) {
  if (!expr) return false;
  if (depth > maxDepth) throw new ErrorCtor('sql-expression-too-deep', `exceeded max nesting depth ${maxDepth}`);
  if (expr.kind === 'window') return true;
  if (expr.kind === 'agg') {
    return hasWindow(expr.arg, maxDepth, ErrorCtor, depth + 1)
      || (expr.extraArgs ?? []).some((a) => hasWindow(a, maxDepth, ErrorCtor, depth + 1));
  }
  if (expr.kind === 'binary') {
    return hasWindow(expr.left, maxDepth, ErrorCtor, depth + 1)
      || hasWindow(expr.right, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'explode') return hasWindow(expr.arg, maxDepth, ErrorCtor, depth + 1);
  if (expr.kind === 'unary' || expr.kind === 'not' || expr.kind === 'is_null' || expr.kind === 'cast' || expr.kind === 'coerce' || expr.kind === 'extract' || expr.kind === 'field_access') {
    return hasWindow(expr.expr, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'index_access') {
    return hasWindow(expr.expr, maxDepth, ErrorCtor, depth + 1)
      || hasWindow(expr.index, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'case') {
    return hasWindow(expr.subject, maxDepth, ErrorCtor, depth + 1)
      || expr.branches.some((b) => hasWindow(b.when, maxDepth, ErrorCtor, depth + 1) || hasWindow(b.then, maxDepth, ErrorCtor, depth + 1))
      || hasWindow(expr.elseExpr, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'call') return expr.args.some((a) => hasWindow(a, maxDepth, ErrorCtor, depth + 1));
  if (expr.kind === 'in') {
    return hasWindow(expr.expr, maxDepth, ErrorCtor, depth + 1)
      || expr.items.some((a) => hasWindow(a, maxDepth, ErrorCtor, depth + 1));
  }
  if (expr.kind === 'in_subquery') {
    return hasWindow(expr.expr, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'like' || expr.kind === 'rlike') {
    return hasWindow(expr.expr, maxDepth, ErrorCtor, depth + 1)
      || hasWindow(expr.pattern, maxDepth, ErrorCtor, depth + 1)
      || hasWindow(expr.escape, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'between') {
    return hasWindow(expr.expr, maxDepth, ErrorCtor, depth + 1)
      || hasWindow(expr.low, maxDepth, ErrorCtor, depth + 1)
      || hasWindow(expr.high, maxDepth, ErrorCtor, depth + 1);
  }
  return false;
}

export function splitConjuncts(expr, out = []) {
  if (!expr) return out;
  if (expr.kind === 'binary' && expr.op === 'AND') {
    splitConjuncts(expr.left, out);
    splitConjuncts(expr.right, out);
  } else {
    out.push(expr);
  }
  return out;
}

export function extractConstant(expr) {
  if (!expr) return { ok: false, value: null };
  if (expr.kind === 'literal') return { ok: true, value: expr.value, arrowType: expr.arrowType };
  if (expr.kind === 'unary' && expr.op === '-') {
    const inner = extractConstant(expr.expr);
    if (!inner.ok) return { ok: false, value: null };
    if (inner.value === null || inner.value === undefined) return { ok: true, value: null };
    if (typeof inner.value === 'bigint') {
      const value = -inner.value;
      return { ok: fitsInt64(value), value };
    }
    if (inner.value instanceof SqlDecimal) return { ok: true, value: new SqlDecimal(-inner.value.coefficient, inner.value.type) };
    const n = -Number(inner.value);
    return Number.isFinite(n) ? { ok: true, value: n, arrowType: inner.arrowType } : { ok: false, value: null };
  }
  if (expr.kind === 'binary' && (expr.op === '+' || expr.op === '-' || expr.op === '*' || expr.op === '/' || expr.op === '%')) {
    const l = extractConstant(expr.left);
    if (!l.ok) return { ok: false, value: null };
    const r = extractConstant(expr.right);
    if (!r.ok) return { ok: false, value: null };
    if (l.value === null || r.value === null) return { ok: true, value: null };
    // Binary FLOAT arithmetic rounds at each operation in the evaluator.
    if (l.arrowType === 'Float32' || r.arrowType === 'Float32') return { ok: false, value: null };
    if (typeof l.value === 'bigint' || typeof r.value === 'bigint'
        || l.value instanceof SqlDecimal || r.value instanceof SqlDecimal) return { ok: false, value: null };
    const ln = Number(l.value);
    const rn = Number(r.value);
    if (!Number.isFinite(ln) || !Number.isFinite(rn)) return { ok: true, value: null };
    if (expr.op === '+') return { ok: true, value: ln + rn };
    if (expr.op === '-') return { ok: true, value: ln - rn };
    if (expr.op === '*') return { ok: true, value: ln * rn };
    if (expr.op === '%') return { ok: true, value: rn === 0 ? null : ln % rn };
    return { ok: true, value: rn === 0 ? null : ln / rn };
  }
  return { ok: false, value: null };
}

export function formatExpr(expr) {
  if (!expr) return '';
  switch (expr.kind) {
    case 'literal':
      if (expr.value === null) return 'NULL';
      if (typeof expr.value === 'string') return `'${expr.value.replace(/'/g, "''")}'`;
      return String(expr.value);
    case 'column':
      return expr.table ? `${expr.table}.${expr.column}` : expr.column;
    case 'star':
      return expr.table ? `${expr.table}.*` : '*';
    case 'unary':
      return `${expr.op}${formatExpr(expr.expr)}`;
    case 'not':
      return `NOT (${formatExpr(expr.expr)})`;
    case 'is_null':
      return `${formatExpr(expr.expr)} IS ${expr.negated ? 'NOT ' : ''}NULL`;
    case 'in':
      return `${formatExpr(expr.expr)} ${expr.negated ? 'NOT ' : ''}IN (${expr.items.map(formatExpr).join(', ')})`;
    case 'like':
      return `${formatExpr(expr.expr)} ${expr.negated ? 'NOT ' : ''}${expr.caseInsensitive ? 'ILIKE' : 'LIKE'} ${formatExpr(expr.pattern)}${expr.escape ? ` ESCAPE ${formatExpr(expr.escape)}` : ''}`;
    case 'rlike':
      return `${formatExpr(expr.expr)} ${expr.negated ? 'NOT ' : ''}RLIKE ${formatExpr(expr.pattern)}`;
    case 'between':
      return `${formatExpr(expr.expr)} ${expr.negated ? 'NOT ' : ''}BETWEEN ${formatExpr(expr.low)} AND ${formatExpr(expr.high)}`;
    case 'call':
      return `${expr.fn}(${expr.args.map(formatExpr).join(', ')})`;
    case 'agg': {
      const extras = expr.extraArgs?.length ? `, ${expr.extraArgs.map(formatExpr).join(', ')}` : '';
      return `${expr.fn}(${expr.distinct ? 'DISTINCT ' : ''}${formatExpr(expr.arg)}${extras})`;
    }
    case 'window':
      return `${expr.fn}(${(expr.args ?? []).map(formatExpr).join(', ')}) OVER (...)`;
    case 'case':
      return `CASE ${expr.subject ? `${formatExpr(expr.subject)} ` : ''}${expr.branches.map((b) => `WHEN ${formatExpr(b.when)} THEN ${formatExpr(b.then)}`).join(' ')}${expr.elseExpr ? ` ELSE ${formatExpr(expr.elseExpr)}` : ''} END`;
    case 'explode':
      return `${expr.fn}(${formatExpr(expr.arg)})`;
    case 'cast':
      return `${expr.tryCast ? 'TRY_CAST' : 'CAST'}(${formatExpr(expr.expr)} AS ${expr.targetType})`;
    case 'extract':
      return `EXTRACT(${expr.field} FROM ${formatExpr(expr.expr)})`;
    case 'field_access':
      return `${formatExpr(expr.expr)}.${expr.field}`;
    case 'index_access':
      return `${formatExpr(expr.expr)}[${formatExpr(expr.index)}]`;
    case 'var':
      return `@${expr.name}`;
    case 'subquery_scalar':
      return '(SELECT ...)';
    case 'in_subquery':
      return `${formatExpr(expr.expr)} ${expr.negated ? 'NOT ' : ''}IN (SELECT ...)`;
    case 'exists':
      return `${expr.negated ? 'NOT ' : ''}EXISTS (SELECT ...)`;
    case 'binary':
      return `${formatExpr(expr.left)} ${expr.op} ${formatExpr(expr.right)}`;
    default:
      return String(expr.kind);
  }
}

function ensureColumnMap(table) {
  if (table.columnMap instanceof Map) return table.columnMap;
  const map = new Map();
  const rows = table.rows ?? [];
  for (let i = 0; i < rows.length; i++) {
    const keys = Object.keys(rows[i]);
    for (let j = 0; j < keys.length; j++) {
      const k = keys[j];
      const low = k.toLowerCase();
      if (!map.has(low)) map.set(low, k);
    }
  }
  return map;
}

function resolveUnqualifiedInScope(colLower, scope) {
  const matches = [];
  const count = scope.visibleSlots?.length ?? scope.tables.length;
  for (let index = 0; index < count; index++) {
    const slot = scope.visibleSlots?.[index] ?? index;
    const canonical = scope.tables[slot].columnMap.get(colLower);
    if (canonical) matches.push({ slot, key: canonical });
  }
  return matches;
}

/**
 * Collect referenced table slots for an AST expression.
 * Returns `{ slots: Set<number>, hasAmbiguous: boolean, hasSubquery: boolean, hasOuterRef: boolean }`.
 */
function collectReferencedSlots(
  expr,
  scope,
  ErrorCtor,
  result = { slots: new Set(), hasAmbiguous: false, hasSubquery: false, hasOuterRef: false },
  outerScope = null,
) {
  if (!expr) return result;
  switch (expr.kind) {
    case 'column': {
      if (expr.table) {
        const slot = scope.aliasToSlot.get(expr.table.toLowerCase());
        if (slot !== undefined) {
          result.slots.add(slot);
          return result;
        }
        // Check struct dot-field traversal: left side may be a column name (e.g. `meta.level`)
        const structMatches = resolveUnqualifiedInScope(expr.table.toLowerCase(), scope);
        if (structMatches.length === 1) {
          result.slots.add(structMatches[0].slot);
          return result;
        }
        if (structMatches.length > 1) {
          result.hasAmbiguous = true;
          for (const m of structMatches) result.slots.add(m.slot);
          return result;
        }
        // Correlated subquery outer alias check
        if (outerScope && (outerScope.aliasToSlot.has(expr.table.toLowerCase()) || resolveUnqualifiedInScope(expr.table.toLowerCase(), outerScope).length > 0)) {
          result.hasOuterRef = true;
          return result;
        }
        throw new ErrorCtor('sql-unknown-table-alias', expr.table);
      } else {
        const colLower = expr.column.toLowerCase();
        const matches = resolveUnqualifiedInScope(colLower, scope);
        if (matches.length === 1) result.slots.add(matches[0].slot);
        else if (matches.length > 1) {
          result.hasAmbiguous = true;
          for (const m of matches) result.slots.add(m.slot);
        } else if (outerScope && resolveUnqualifiedInScope(colLower, outerScope).length > 0) {
          result.hasOuterRef = true;
        }
      }
      return result;
    }
    case 'binary':
      collectReferencedSlots(expr.left, scope, ErrorCtor, result, outerScope);
      collectReferencedSlots(expr.right, scope, ErrorCtor, result, outerScope);
      return result;
    case 'unary':
    case 'not':
    case 'is_null':
    case 'cast':
    case 'extract':
    case 'field_access':
      return collectReferencedSlots(expr.expr, scope, ErrorCtor, result, outerScope);
    case 'index_access':
      collectReferencedSlots(expr.expr, scope, ErrorCtor, result, outerScope);
      collectReferencedSlots(expr.index, scope, ErrorCtor, result, outerScope);
      return result;
    case 'case':
      collectReferencedSlots(expr.subject, scope, ErrorCtor, result, outerScope);
      for (const b of expr.branches) {
        collectReferencedSlots(b.when, scope, ErrorCtor, result, outerScope);
        collectReferencedSlots(b.then, scope, ErrorCtor, result, outerScope);
      }
      collectReferencedSlots(expr.elseExpr, scope, ErrorCtor, result, outerScope);
      return result;
    case 'explode':
      return collectReferencedSlots(expr.arg, scope, ErrorCtor, result, outerScope);
    case 'call':
      for (const a of expr.args) collectReferencedSlots(a, scope, ErrorCtor, result, outerScope);
      return result;
    case 'agg':
      collectReferencedSlots(expr.arg, scope, ErrorCtor, result, outerScope);
      if (expr.extraArgs) {
        for (const a of expr.extraArgs) collectReferencedSlots(a, scope, ErrorCtor, result, outerScope);
      }
      return result;
    case 'window':
      for (const a of (expr.args ?? [])) collectReferencedSlots(a, scope, ErrorCtor, result, outerScope);
      for (const p of (expr.partitionBy ?? [])) collectReferencedSlots(p, scope, ErrorCtor, result, outerScope);
      for (const o of (expr.orderBy ?? [])) collectReferencedSlots(o.expr, scope, ErrorCtor, result, outerScope);
      return result;
    case 'in':
      collectReferencedSlots(expr.expr, scope, ErrorCtor, result, outerScope);
      for (const item of expr.items) collectReferencedSlots(item, scope, ErrorCtor, result, outerScope);
      return result;
    case 'in_subquery':
      collectReferencedSlots(expr.expr, scope, ErrorCtor, result, outerScope);
      result.hasSubquery = true;
      return result;
    case 'subquery_scalar':
    case 'exists':
      result.hasSubquery = true;
      return result;
    case 'like':
    case 'rlike':
      collectReferencedSlots(expr.expr, scope, ErrorCtor, result, outerScope);
      collectReferencedSlots(expr.pattern, scope, ErrorCtor, result, outerScope);
      if (expr.escape) collectReferencedSlots(expr.escape, scope, ErrorCtor, result, outerScope);
      return result;
    case 'between':
      collectReferencedSlots(expr.expr, scope, ErrorCtor, result, outerScope);
      collectReferencedSlots(expr.low, scope, ErrorCtor, result, outerScope);
      collectReferencedSlots(expr.high, scope, ErrorCtor, result, outerScope);
      return result;
    default:
      return result;
  }
}

// --- Zero-Allocation Expression Compiler ---

function bindTypedColumn(column, tableScope) {
  const valueType = tableScope.table.columnTypes?.get(column.key);
  return needsSqlValueDecoding(valueType) || (tableScope.integerId && column.key === 'id')
    ? { ...column, valueType } : column;
}

// An outer column's slot belongs to its parent, not the inner type sources.
// Record correlation only after resolving local aliases and column shadowing.
function bindOuterColumn(scope: { isSingleTable: boolean; tables: TypeSources; dialect?: string; onReference?: () => void },
  { slot, key }: { slot: number; key: string }) {
  const column = { kind: 'col_outer', slot, key, outerIsSingle: scope.isSingleTable };
  if (scope.dialect !== 'palantir') return bindTypedColumn(column, scope.tables[slot]);
  scope.onReference?.();
  return { ...column, valueType: scope.tables[slot].table.columnTypes?.get(key) };
}

// Spark's DataTypeUtils.fromLiteral narrows SHORT, INT and LONG, but
// keeps BYTE at precision 3. Columns and explicit casts keep their width.
function decimalArithmeticOperandType(expr, type) {
  if (!isSqlIntegerType(type) || type === 'Int8' || numericLiteralText(expr) === undefined) return type;
  const literal = extractConstant(expr);
  if (!literal.ok) return type;
  const digits = String(literal.value).replace(/^-/, '').length;
  return decimalType(digits, 0) ?? type;
}

// Validate the declared shape even on dryRun and empty inputs, before reading any values.
function compatibleStructFields(source?: SqlArrowType, target?: SqlArrowType): boolean {
  if (source === undefined || source === 'Null' || typeof target !== 'object') return true;
  if (target.kind === 'List') {
    return typeof source === 'object' && source.kind === 'List' && compatibleStructFields(source.element, target.element);
  }
  if (target.kind !== 'Struct') return true;
  return typeof source === 'object' && source.kind === 'Struct'
    && source.fields.length === target.fields.length
    && target.fields.every((field, i) => compatibleStructFields(source.fields[i].type, field.type));
}

function compatibleListCast(source?: SqlArrowType, target?: SqlArrowType): boolean {
  if (source === undefined || source === 'Null' || target === undefined || target === 'Null') return true;
  if (typeof target === 'object' && target.kind === 'List') {
    return typeof source === 'object' && source.kind === 'List' && compatibleListCast(source.element, target.element);
  }
  if (typeof source === 'object' && source.kind === 'List') return target === 'Utf8';
  return true;
}

type TypeSources = Parameters<typeof expressionSqlType>[1];
type SqlErrorCtor = new (code: string, message: string) => Error;

function planComparison(left: unknown, right: unknown, sources: TypeSources, ErrorCtor: SqlErrorCtor) {
  return comparisonPlan(expressionSqlType(left, sources), expressionSqlType(right, sources), ErrorCtor);
}

function requirePredicate(predicate: unknown, sources: TypeSources, ErrorCtor: SqlErrorCtor) {
  const type = expressionSqlType(predicate, sources);
  if (type !== undefined && type !== 'Null' && type !== 'Bool') {
    throw new ErrorCtor('sql-syntax-error', 'Expected a boolean condition');
  }
}

// Merge declared types before reading rows. Insert conversions on the individual
// expressions so CASE, IF and COALESCE never evaluate a skipped branch.
function coerceResults(fn: string, results: unknown[], sources: TypeSources, ErrorCtor: SqlErrorCtor) {
  const types = results.map(result => expressionSqlType(result, sources));
  const mode = fn === 'GREATEST' || fn === 'LEAST' ? 'extremum' : 'conditional';
  let target: SqlArrowType = 'Null';
  for (const type of types) {
    if (type === undefined) continue;
    const common = commonInlineType(target, type, mode);
    if (common === undefined) throw new ErrorCtor('sql-syntax-error', fn + ' requires compatible result types');
    target = common;
  }
  // An untyped expression may widen the result further. Keep dynamic inference
  // for it instead of coercing to the type of only the known operands.
  if (types.includes(undefined)) return results;
  if (mode === 'extremum' && containsSqlMap(target)) {
    throw new ErrorCtor('sql-syntax-error', fn + ' requires orderable arguments');
  }
  return results.map((expr, i) => types[i] === target ? expr : {
    kind: 'coerce', expr, sourceType: types[i], target, comparison: fn === 'IN',
  });
}

const NUMERIC_AGGREGATE_FUNCTIONS = new Set(['SUM', 'AVG', 'STDDEV', 'STDDEV_SAMP', 'STDDEV_POP']);

function isNumericAggregateInput(type: SqlArrowType | undefined): boolean {
  return type === undefined || type === 'Null' || isDecimalType(type)
    || isSqlIntegerType(type) || type === 'Float32' || type === 'Float64';
}

function compiledExprEquals(a: any, b: any): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'literal':
      if (a.value instanceof SqlDecimal && b.value instanceof SqlDecimal) {
        return a.value.coefficient === b.value.coefficient
          && a.value.type.precision === b.value.type.precision
          && a.value.type.scale === b.value.type.scale;
      }
      if (a.value instanceof SqlTimestamp && b.value instanceof SqlTimestamp) {
        return a.value.microsSinceEpoch === b.value.microsSinceEpoch && a.value.type === b.value.type;
      }
      return a.value === b.value && a.arrowType === b.arrowType;
    case 'col_single':
      return a.key === b.key;
    case 'col_slot':
    case 'col_outer':
      return a.slot === b.slot && a.key === b.key;
    case 'col_null':
      return true;
    case 'unary':
      return a.op === b.op && compiledExprEquals(a.expr, b.expr);
    case 'not':
      return compiledExprEquals(a.expr, b.expr);
    case 'is_null':
      return a.negated === b.negated && compiledExprEquals(a.expr, b.expr);
    case 'cast':
      return a.targetType === b.targetType && a.tryCast === b.tryCast && compiledExprEquals(a.expr, b.expr);
    case 'coerce':
      return JSON.stringify(a.target) === JSON.stringify(b.target) && compiledExprEquals(a.expr, b.expr);
    case 'extract':
      return a.field === b.field && compiledExprEquals(a.expr, b.expr);
    case 'field_access':
      return a.field.toLowerCase() === b.field.toLowerCase() && compiledExprEquals(a.expr, b.expr);
    case 'index_access':
      return compiledExprEquals(a.expr, b.expr) && compiledExprEquals(a.index, b.index);
    case 'binary':
      return a.op === b.op && compiledExprEquals(a.left, b.left) && compiledExprEquals(a.right, b.right);
    case 'call':
      return a.fn === b.fn && a.args.length === b.args.length
        && a.args.every((arg, i) => compiledExprEquals(arg, b.args[i]));
    case 'case':
      return compiledExprEquals(a.subject, b.subject)
        && a.branches.length === b.branches.length
        && a.branches.every((br, i) => compiledExprEquals(br.when, b.branches[i].when)
          && compiledExprEquals(br.then, b.branches[i].then))
        && compiledExprEquals(a.elseExpr, b.elseExpr);
    case 'between':
      return a.negated === b.negated && compiledExprEquals(a.expr, b.expr)
        && compiledExprEquals(a.low, b.low) && compiledExprEquals(a.high, b.high);
    case 'like':
      return a.negated === b.negated && a.caseInsensitive === b.caseInsensitive
        && compiledExprEquals(a.expr, b.expr) && compiledExprEquals(a.pattern, b.pattern)
        && compiledExprEquals(a.escape, b.escape);
    case 'rlike':
      return a.negated === b.negated && compiledExprEquals(a.expr, b.expr)
        && compiledExprEquals(a.pattern, b.pattern);
    case 'in':
      return a.negated === b.negated && compiledExprEquals(a.expr, b.expr)
        && a.items.length === b.items.length && a.items.every((item, i) => compiledExprEquals(item, b.items[i]));
    default:
      return false;
  }
}

function validateGroupedExpr(expr: any, groupExprs: any[], ErrorCtor: SqlErrorCtor) {
  if (!expr) return;
  if (groupExprs.some(g => compiledExprEquals(expr, g))) return;
  switch (expr.kind) {
    case 'agg':
    case 'literal':
    case 'col_null':
    case 'col_outer':
    case 'col_projected':
    case 'star':
    case 'subquery_scalar':
    case 'exists':
      return;
    case 'col_single':
    case 'col_slot':
    case 'col_ambiguous':
      throw new ErrorCtor('sql-syntax-error',
        `Column "${expr.key ?? expr.column}" must appear in GROUP BY or be used in an aggregate function`);
    case 'window':
      for (const a of expr.spec.args ?? []) validateGroupedExpr(a, groupExprs, ErrorCtor);
      for (const p of expr.spec.partitionBy ?? []) validateGroupedExpr(p, groupExprs, ErrorCtor);
      for (const o of expr.spec.orderBy ?? []) validateGroupedExpr(o.expr, groupExprs, ErrorCtor);
      return;
    case 'binary':
      validateGroupedExpr(expr.left, groupExprs, ErrorCtor);
      validateGroupedExpr(expr.right, groupExprs, ErrorCtor);
      return;
    case 'unary':
    case 'not':
    case 'is_null':
    case 'cast':
    case 'coerce':
    case 'extract':
    case 'field_access':
      validateGroupedExpr(expr.expr, groupExprs, ErrorCtor);
      return;
    case 'index_access':
      validateGroupedExpr(expr.expr, groupExprs, ErrorCtor);
      validateGroupedExpr(expr.index, groupExprs, ErrorCtor);
      return;
    case 'call':
      for (const a of expr.args ?? []) validateGroupedExpr(a, groupExprs, ErrorCtor);
      return;
    case 'case':
      validateGroupedExpr(expr.subject, groupExprs, ErrorCtor);
      for (const b of expr.branches) {
        validateGroupedExpr(b.when, groupExprs, ErrorCtor);
        validateGroupedExpr(b.then, groupExprs, ErrorCtor);
      }
      validateGroupedExpr(expr.elseExpr, groupExprs, ErrorCtor);
      return;
    case 'in':
      validateGroupedExpr(expr.expr, groupExprs, ErrorCtor);
      for (const item of expr.items) validateGroupedExpr(item, groupExprs, ErrorCtor);
      return;
    case 'in_subquery':
      validateGroupedExpr(expr.expr, groupExprs, ErrorCtor);
      return;
    case 'like':
    case 'rlike':
      validateGroupedExpr(expr.expr, groupExprs, ErrorCtor);
      validateGroupedExpr(expr.pattern, groupExprs, ErrorCtor);
      validateGroupedExpr(expr.escape, groupExprs, ErrorCtor);
      return;
    case 'between':
      validateGroupedExpr(expr.expr, groupExprs, ErrorCtor);
      validateGroupedExpr(expr.low, groupExprs, ErrorCtor);
      validateGroupedExpr(expr.high, groupExprs, ErrorCtor);
      return;
  }
}

export function compileExpr(expr, scope, ErrorCtor, {
  singleTableSlot = null,
  projectedAliases = null,
  inlineAliasExprs = null,
  fallbackAliasExprs = null,
  outerScope = null,
  windowSpecs = null,
} = {}) {
  if (!expr) return null;
  const subOpts = { singleTableSlot, projectedAliases, inlineAliasExprs, fallbackAliasExprs, outerScope, windowSpecs };
  switch (expr.kind) {
    case 'literal':
      if (scope.paginationExpression && expr.arrowType === undefined && typeof expr.value === 'number') {
        const integer = Number.isInteger(expr.value) && expr.value >= -2147483648 && expr.value <= 2147483647;
        return { ...expr, arrowType: integer ? 'Int32' : 'Float64' };
      }
      return expr;
    case 'star':
      return expr;
    case 'column': {
      const missingColumn = () => {
        const hiddenColumn = scope.hiddenSlots?.some(slot => scope.tables[slot].columnMap.has(expr.column.toLowerCase()));
        if (scope.strictColumns || hiddenColumn) {
          throw new ErrorCtor('sql-unknown-column', expr.table ? `${expr.table}.${expr.column}` : expr.column);
        }
        return { kind: 'col_null' };
      };
      if (expr.table) {
        const tblLower = expr.table.toLowerCase();
        const slot = scope.aliasToSlot.get(tblLower);
        if (slot !== undefined) {
          const canonical = scope.tables[slot].columnMap.get(expr.column.toLowerCase()) ?? null;
          if (!canonical) return missingColumn();
          if (singleTableSlot !== null) {
            return bindTypedColumn({ kind: 'col_single', key: canonical }, scope.tables[slot]);
          }
          return bindTypedColumn({ kind: 'col_slot', slot, key: canonical }, scope.tables[slot]);
        }
        // Struct dot-field traversal: `meta.level` where `meta` is a column in scope
        const structMatches = resolveUnqualifiedInScope(tblLower, scope);
        if (structMatches.length > 0) {
          let baseExpr;
          if (singleTableSlot !== null) {
            const canonical = scope.tables[singleTableSlot].columnMap.get(tblLower) ?? null;
            baseExpr = canonical ? bindTypedColumn({ kind: 'col_single', key: canonical }, scope.tables[singleTableSlot]) : { kind: 'col_null' };
          } else if (structMatches.length === 1) {
            const match = structMatches[0];
            baseExpr = bindTypedColumn({ kind: 'col_slot', ...match }, scope.tables[match.slot]);
          } else {
            baseExpr = { kind: 'col_ambiguous', column: expr.table, candidates: structMatches.map(match => bindTypedColumn(match, scope.tables[match.slot])) };
          }
          return { kind: 'field_access', expr: baseExpr, field: expr.column };
        }
        // Correlated subquery outer alias
        if (outerScope) {
          const outerSlot = outerScope.aliasToSlot.get(tblLower);
          if (outerSlot !== undefined) {
            const canonical = outerScope.tables[outerSlot].columnMap.get(expr.column.toLowerCase()) ?? null;
            if (!canonical) return missingColumn();
            return bindOuterColumn(outerScope, { slot: outerSlot, key: canonical });
          }
          const outerStruct = resolveUnqualifiedInScope(tblLower, outerScope);
          if (outerStruct.length === 1) {
            return {
              kind: 'field_access',
              expr: bindOuterColumn(outerScope, outerStruct[0]),
              field: expr.column,
            };
          }
        }
        throw new ErrorCtor('sql-unknown-table-alias', expr.table);
      }

      // Unqualified column: check projected alias (e.g. ORDER BY total DESC)
      if (inlineAliasExprs && inlineAliasExprs.has(expr.column)) {
        return inlineAliasExprs.get(expr.column);
      }

      const colLower = expr.column.toLowerCase();
      let resolvedBase;
      if (singleTableSlot !== null) {
        const canonical = scope.tables[singleTableSlot].columnMap.get(colLower) ?? null;
        if (canonical) {
          resolvedBase = bindTypedColumn({ kind: 'col_single', key: canonical }, scope.tables[singleTableSlot]);
        } else if (outerScope) {
          const om = resolveUnqualifiedInScope(colLower, outerScope);
          if (om.length === 1) {
            resolvedBase = bindOuterColumn(outerScope, om[0]);
          } else {
            resolvedBase = { kind: 'col_null' };
          }
        } else {
          resolvedBase = { kind: 'col_null' };
        }
      } else {
        const candidates = resolveUnqualifiedInScope(colLower, scope);
        if (candidates.length === 0) {
          if (outerScope) {
            const om = resolveUnqualifiedInScope(colLower, outerScope);
            if (om.length === 1) {
              resolvedBase = bindOuterColumn(outerScope, om[0]);
            } else {
              resolvedBase = { kind: 'col_null' };
            }
          } else {
            resolvedBase = { kind: 'col_null' };
          }
        } else if (candidates.length === 1) {
          const match = candidates[0];
          resolvedBase = bindTypedColumn({ kind: 'col_slot', ...match }, scope.tables[match.slot]);
        } else {
          resolvedBase = { kind: 'col_ambiguous', column: expr.column, candidates: candidates.map(match => bindTypedColumn(match, scope.tables[match.slot])) };
        }
      }

      if (projectedAliases && projectedAliases.has(expr.column)) {
        return { kind: 'col_projected', name: expr.column, fallback: resolvedBase };
      }
      if (resolvedBase.kind === 'col_null' && fallbackAliasExprs && fallbackAliasExprs.has(expr.column)) {
        return fallbackAliasExprs.get(expr.column);
      }
      if (resolvedBase.kind === 'col_null') return missingColumn();
      if (resolvedBase.kind === 'col_ambiguous' && scope.strictColumns) {
        throw new ErrorCtor('sql-ambiguous-column', expr.column);
      }
      return resolvedBase;
    }
    case 'field_access':
      return {
        kind: 'field_access',
        expr: compileExpr(expr.expr, scope, ErrorCtor, subOpts),
        field: expr.field,
      };
    case 'index_access': {
      const parent = compileExpr(expr.expr, scope, ErrorCtor, subOpts);
      const index = compileExpr(expr.index, scope, ErrorCtor, subOpts);
      if (scope.dialect === 'palantir') {
        const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
        const parentType = expressionSqlType(parent, sources);
        const indexType = expressionSqlType(index, sources);
        if (parentType !== undefined && parentType !== 'Null') {
          if (typeof parentType === 'object' && parentType.kind === 'List') {
            if (indexType !== undefined && indexType !== 'Null' && !isSqlIntegerType(indexType)) {
              throw new ErrorCtor('sql-syntax-error', 'Array subscript requires an integer index');
            }
          } else if (typeof parentType !== 'object' || (parentType.kind !== 'Map' && parentType.kind !== 'Struct')) {
            throw new ErrorCtor('sql-syntax-error', 'Subscript access requires an array, map or struct');
          }
        }
      }
      return { kind: 'index_access', expr: parent, index };
    }
    case 'case': {
      const subject: unknown = expr.subject ? compileExpr(expr.subject, scope, ErrorCtor, subOpts) : null;
      const branches: { when: unknown; then: unknown; comparison?: ReturnType<typeof comparisonPlan> }[] = expr.branches.map((b: { when: unknown; then: unknown }) => ({
        when: compileExpr(b.when, scope, ErrorCtor, subOpts),
        then: compileExpr(b.then, scope, ErrorCtor, subOpts),
      }));
      let elseExpr: unknown = expr.elseExpr ? compileExpr(expr.elseExpr, scope, ErrorCtor, subOpts) : null;
      if (scope.dialect === 'palantir') {
        const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
        for (const branch of branches) {
          if (subject) branch.comparison = planComparison(subject, branch.when, sources, ErrorCtor);
          else requirePredicate(branch.when, sources, ErrorCtor);
        }
        const results = branches.map(b => b.then);
        if (elseExpr) results.push(elseExpr);
        const coerced = coerceResults('CASE', results, sources, ErrorCtor);
        for (const [i, branch] of branches.entries()) branch.then = coerced[i];
        if (elseExpr) elseExpr = coerced[branches.length];
      }
      return { kind: 'case', subject, branches, elseExpr };
    }
    case 'cast': {
      const input = compileExpr(expr.expr, scope, ErrorCtor, subOpts);
      const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
      const sourceType = scope.dialect === 'palantir' ? expressionSqlType(input, sources) : undefined;
      const targetType = nativeSqlType(expr.targetType);
      if (expr.targetType.includes('STRUCT<') && !compatibleStructFields(sourceType, targetType)) {
        throw new ErrorCtor('sql-syntax-error', 'CAST to STRUCT requires a struct with the same field count');
      }
      if (scope.dialect === 'palantir' && !compatibleListCast(sourceType, targetType)) {
        throw new ErrorCtor('sql-syntax-error', 'Incompatible ARRAY CAST types');
      }
      return {
        kind: 'cast',
        expr: input,
        targetType: expr.targetType,
        tryCast: Boolean(expr.tryCast),
        ansi: scope.dialect === 'palantir',
        sourceType,
      };
    }
    case 'extract':
      return {
        kind: 'extract',
        field: expr.field,
        expr: compileExpr(expr.expr, scope, ErrorCtor, subOpts),
      };
    case 'unary': {
      const child = compileExpr(expr.expr, scope, ErrorCtor, subOpts);
      const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
      return {
        kind: 'unary',
        op: expr.op,
        expr: child,
        checkedIntegerType: scope.paginationExpression || scope.dialect === 'palantir'
          ? expressionSqlType(child, sources) : undefined,
      };
    }
    case 'not':
      return {
        kind: 'not',
        expr: compileExpr(expr.expr, scope, ErrorCtor, subOpts),
      };
    case 'is_null':
      return {
        kind: 'is_null',
        negated: expr.negated,
        expr: compileExpr(expr.expr, scope, ErrorCtor, subOpts),
      };
    case 'in': {
      let compiledExpr = compileExpr(expr.expr, scope, ErrorCtor, subOpts);
      let compiledItems = expr.items.map((it) => compileExpr(it, scope, ErrorCtor, subOpts));
      if (scope.dialect === 'palantir') {
        const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
        [compiledExpr, ...compiledItems] = coerceResults('IN', [compiledExpr, ...compiledItems], sources, ErrorCtor);
      }
      let constSet = null;
      let constHasNull = false;
      let constType = null;
      let allConst = compiledItems.length > 0;
      const constVals = [];
      for (let i = 0; i < compiledItems.length; i++) {
        const c = extractConstant(compiledItems[i]);
        if (!c.ok) { allConst = false; break; }
        if (c.value === null || c.value === undefined) {
          constHasNull = true;
          continue;
        }
        const vt = typeof c.value;
        if (constType === null) constType = vt;
        else if (constType !== vt) constType = 'mixed';
        constVals.push(c.value);
      }
      if (allConst && !constHasNull && constType !== 'mixed' && constType !== 'object' && constType !== null && constVals.length >= 2) {
        constSet = new Set(constVals);
      }
      return {
        kind: 'in',
        negated: expr.negated,
        expr: compiledExpr,
        items: compiledItems,
        constSet,
        constType,
        constHasNull,
      };
    }
    case 'in_subquery': {
      const input: unknown = compileExpr(expr.expr, scope, ErrorCtor, subOpts);
      const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
      const inputType = scope.dialect === 'palantir' ? expressionSqlType(input, sources) : undefined;
      comparisonPlan(inputType, scope.resolveSubquery?.(expr.query, scope, true), ErrorCtor);
      return { kind: 'in_subquery', negated: expr.negated, expr: input, query: expr.query, scope, inputType };
    }
    case 'subquery_scalar':
      return {
        kind: 'subquery_scalar',
        valueType: scope.resolveSubquery?.(expr.query, scope, true),
        query: expr.query,
        scope,
      };
    case 'exists':
      scope.resolveSubquery?.(expr.query, scope, false);
      return {
        kind: 'exists',
        negated: expr.negated,
        query: expr.query,
        scope,
      };
    case 'like':
      return {
        kind: 'like',
        strictEscape: expr.strictEscape,
        negated: expr.negated,
        caseInsensitive: Boolean(expr.caseInsensitive),
        expr: compileExpr(expr.expr, scope, ErrorCtor, subOpts),
        pattern: compileExpr(expr.pattern, scope, ErrorCtor, subOpts),
        escape: expr.escape ? compileExpr(expr.escape, scope, ErrorCtor, subOpts) : null,
      };
    case 'rlike':
      return {
        kind: 'rlike',
        negated: expr.negated,
        expr: compileExpr(expr.expr, scope, ErrorCtor, subOpts),
        pattern: compileExpr(expr.pattern, scope, ErrorCtor, subOpts),
      };
    case 'between': {
      const input: unknown = compileExpr(expr.expr, scope, ErrorCtor, subOpts);
      const low: unknown = compileExpr(expr.low, scope, ErrorCtor, subOpts);
      const high: unknown = compileExpr(expr.high, scope, ErrorCtor, subOpts);
      const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
      const ansi = scope.dialect === 'palantir';
      return {
        kind: 'between', negated: expr.negated, expr: input, low, high, ansi,
        lowerComparison: ansi ? planComparison(input, low, sources, ErrorCtor) : undefined,
        upperComparison: ansi ? planComparison(input, high, sources, ErrorCtor) : undefined,
      };
    }
    case 'explode':
      throw new ErrorCtor('sql-unsupported-construct', `${expr.fn}() is only allowed as a top-level SELECT expression`);
    case 'call': {
      const { fn } = expr;
      if (fn === 'MOD' && scope.dialect === 'palantir') {
        return compileExpr({ kind: 'binary', op: '%', left: expr.args[0], right: expr.args[1] }, scope, ErrorCtor, subOpts);
      }
      let args = expr.args.map(a => compileExpr(a, scope, ErrorCtor, subOpts));
      if (scope.dialect === 'palantir' && fn === 'NULLIF') {
        const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
        return { ...expr, args, comparison: planComparison(args[0], args[1], sources, ErrorCtor), ansi: true };
      }
      if (scope.dialect === 'palantir' && ['IF', 'COALESCE', 'GREATEST', 'LEAST'].includes(fn)) {
        const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
        if (fn === 'IF') {
          requirePredicate(args[0], sources, ErrorCtor);
          args = [args[0], ...coerceResults(fn, args.slice(1), sources, ErrorCtor)];
        } else {
          args = coerceResults(fn, args, sources, ErrorCtor);
        }
      }
      if (scope.dialect === 'palantir' && (fn === 'DATE_ADD' || fn === 'DATE_SUB')) {
        const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
        const days = expressionSqlType(args[1], sources);
        if (days !== undefined && days !== 'Null' && !isSqlIntegerType(days)) {
          throw new ErrorCtor('sql-syntax-error', fn + ' requires an integer number of days');
        }
      }
      if (fn === 'QUARTER') {
        const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
        return { ...expr, args, sourceType: expressionSqlType(args[0], sources) };
      }
      if (fn === 'ABS' && scope.dialect === 'palantir' && !scope.paginationExpression) {
        const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
        return { ...expr, args, numericInput: expressionSqlType(args[0], sources) };
      }
      if (fn === 'ROUND' && scope.dialect === 'palantir') {
        const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
        const input = expressionSqlType(args[0], sources);
        let scale = 0;
        if (args.length === 2) {
          const references = collectReferencedSlots(expr.args[1], scope, ErrorCtor, undefined, outerScope);
          if (references.slots.size || references.hasSubquery || references.hasOuterRef || references.hasAmbiguous) {
            throw new ErrorCtor('sql-invalid-argument', 'ROUND scale must be constant');
          }
          const constant = extractConstant(args[1]);
          const places = constant.ok ? constant.value : scope.evaluateConstant?.(args[1]);
          scale = typeof places === 'bigint' ? Number(places) : places;
          if (scale !== null && (!Number.isInteger(scale) || scale < -2147483648 || scale > 2147483647)) {
            throw new ErrorCtor('sql-invalid-argument', 'ROUND scale must be a 32-bit integer constant');
          }
        }
        return {
          ...expr, args: [args[0], { kind: 'literal', value: scale }], numericInput: input,
          decimalOutput: isDecimalType(input) ? decimalRoundType(input, scale ?? 0) : undefined,
        };
      }
      if (scope.dialect === 'palantir' && fn === 'ARRAY' && args.length > 0) {
        const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
        args = coerceResults('ARRAY', args, sources, ErrorCtor);
      }
      if (scope.dialect === 'palantir' && fn === 'ARRAY_CONTAINS') {
        const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
        const [arrayType, needleType] = args.map(arg => expressionSqlType(arg, sources));
        const element = listElementType(arrayType);
        if (arrayType !== undefined && arrayType !== 'Null' && element === undefined) {
          throw new ErrorCtor('sql-syntax-error', 'ARRAY_CONTAINS requires an array as its first argument');
        }
        return { ...expr, args, comparison: comparisonPlan(element, needleType, ErrorCtor), ansi: true };
      }
      // SIZE and CARDINALITY support arrays but not their map overloads on executeOntology.
      if (expr.arrayOnly) {
        const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
        const type = expressionSqlType(args[0], sources);
        if (type !== undefined && type !== 'Null' && listElementType(type) === undefined) {
          if (typeof type === 'object' && type.kind === 'Map') {
            throw new ErrorCtor('sql-unsupported-function', fn + ' requires an array in Ontology SQL');
          }
          throw new ErrorCtor('sql-syntax-error', fn + ' requires an array');
        }
        // Keep the runtime array check when a static type is unavailable.
        return { ...expr, args, fn: 'ARRAY_SIZE' };
      }
      if (fn === 'GET' || fn === 'ARRAY_SIZE' || fn === 'ARRAY_JOIN') {
        const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
        const [array, second, replacement] = args.map(arg => expressionSqlType(arg, sources));
        const element = listElementType(array);
        if (array !== undefined && array !== 'Null' && element === undefined) {
          throw new ErrorCtor('sql-syntax-error', `${fn} requires an array as its first argument`);
        }
        if (fn === 'GET' && second !== undefined && second !== 'Null' && !isSqlIntegerType(second)) {
          throw new ErrorCtor('sql-syntax-error', 'GET requires an integer index');
        }
        if (fn === 'ARRAY_JOIN') {
          if (typeof element === 'object' && !isDecimalType(element)) {
            throw new ErrorCtor('sql-syntax-error', 'ARRAY_JOIN requires scalar array elements');
          }
          if ([second, replacement].some(type => type !== undefined && type !== 'Null' && type !== 'Utf8')) {
            throw new ErrorCtor('sql-syntax-error', 'ARRAY_JOIN requires a string delimiter and string null replacement');
          }
          return { ...expr, args, sourceElementType: scope.dialect === 'palantir' ? element : undefined };
        }
      }
      if (scope.paginationExpression) {
        if (INTEGER_PAGINATION_FUNCTIONS.has(fn)) return { ...expr, args, paginationType: 'Int32' };
        if (fn === 'ABS' || fn === 'GREATEST' || fn === 'LEAST') {
          const types = args.map(arg => expressionSqlType(arg, scope.tables));
          const paginationType = types.reduce(commonSqlType, 'Null');
          return { ...expr, args, paginationType };
        }
      }
      return { ...expr, args };
    }
    case 'agg': {
      const palantir = scope.dialect === 'palantir';
      if (palantir) {
        if (hasAggregate(expr.arg, 64, ErrorCtor) || (expr.extraArgs ?? []).some(a => hasAggregate(a, 64, ErrorCtor))) {
          throw new ErrorCtor('sql-syntax-error', 'Aggregate functions cannot be nested');
        }
        if (hasWindow(expr.arg, 64, ErrorCtor) || (expr.extraArgs ?? []).some(a => hasWindow(a, 64, ErrorCtor))) {
          throw new ErrorCtor('sql-syntax-error', 'Window functions are not allowed inside aggregate functions');
        }
      }
      const innerOpts = { singleTableSlot, projectedAliases: null, inlineAliasExprs: null, outerScope };
      const arg = compileExpr(expr.arg, scope, ErrorCtor, innerOpts);
      const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
      const inputType = expressionSqlType(arg, sources);
      if (palantir) {
        if (expr.fn === 'COUNT' && expr.distinct && containsSqlMap(inputType)) {
          throw new ErrorCtor('sql-unsupported-construct', 'COUNT DISTINCT does not support Map arguments');
        }
        if ((expr.fn === 'MIN' || expr.fn === 'MAX') && containsSqlMap(inputType)) {
          throw new ErrorCtor('sql-unsupported-construct', `${expr.fn} does not support Map arguments`);
        }
        if (NUMERIC_AGGREGATE_FUNCTIONS.has(expr.fn) && !isNumericAggregateInput(inputType)) {
          throw new ErrorCtor('sql-syntax-error', `${expr.fn} requires a numeric argument`);
        }
      }
      return {
        kind: 'agg',
        fn: expr.fn,
        distinct: expr.distinct,
        arg,
        decimalInput: isDecimalType(inputType) ? inputType : undefined,
        decimalOutput: decimalAggregateType(expr.fn, inputType),
        integerAggregate: (expr.fn === 'SUM' || expr.fn === 'AVG') && isSqlIntegerType(inputType),
        extraArgs: (expr.extraArgs ?? []).map(a => compileExpr(a, scope, ErrorCtor, innerOpts)),
      };
    }
    case 'window': {
      const palantir = scope.dialect === 'palantir';
      if (palantir && (
        (expr.args ?? []).some(a => hasWindow(a, 64, ErrorCtor))
        || (expr.partitionBy ?? []).some(p => hasWindow(p, 64, ErrorCtor))
        || (expr.orderBy ?? []).some(o => hasWindow(o.expr, 64, ErrorCtor))
      )) {
        throw new ErrorCtor('sql-syntax-error', 'Window functions cannot be nested');
      }
      const innerOpts = { singleTableSlot, projectedAliases: null, inlineAliasExprs: null, outerScope };
      const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
      const args = (expr.args ?? []).map(a => compileExpr(a, scope, ErrorCtor, innerOpts));
      const partitionBy = (expr.partitionBy ?? []).map(p => compileExpr(p, scope, ErrorCtor, innerOpts));
      const orderBy = (expr.orderBy ?? []).map(o => ({
        dir: o.dir,
        nulls: o.nulls ?? null,
        collation: o.collation ?? null,
        expr: compileExpr(o.expr, scope, ErrorCtor, innerOpts),
      }));
      let inputType = expressionSqlType(args[0], sources);
      const fn = expr.fn;
      if (palantir) {
        if (partitionBy.some(p => containsSqlMap(expressionSqlType(p, sources)))) {
          throw new ErrorCtor('sql-unsupported-construct', 'PARTITION BY does not support Map expressions');
        }
        if (orderBy.some(o => containsSqlMap(expressionSqlType(o.expr, sources)))) {
          throw new ErrorCtor('sql-unsupported-construct', 'Window ORDER BY does not support Map expressions');
        }
        if (fn === 'COUNT' && expr.distinct && containsSqlMap(inputType)) {
          throw new ErrorCtor('sql-unsupported-construct', 'COUNT DISTINCT does not support Map arguments');
        }
        if ((fn === 'MIN' || fn === 'MAX') && containsSqlMap(inputType)) {
          throw new ErrorCtor('sql-unsupported-construct', `${fn} does not support Map arguments`);
        }
        if (NUMERIC_AGGREGATE_FUNCTIONS.has(fn) && !isNumericAggregateInput(inputType)) {
          throw new ErrorCtor('sql-syntax-error', `${fn} requires a numeric argument`);
        }
      }
      const rangeOrderType = expressionSqlType(orderBy[0]?.expr, sources);
      let ignoreNulls = expr.ignoreNulls ?? false;
      let nthOffset;
      let relativeOffset;
      let nullMode;
      const readOffset = minimum => {
        const references = collectReferencedSlots(expr.args[1], scope, ErrorCtor, undefined, outerScope);
        if (references.slots.size || references.hasSubquery || references.hasOuterRef || references.hasAmbiguous) {
          throw new ErrorCtor('sql-syntax-error', `${fn} offset must be constant`);
        }
        const constant = extractConstant(args[1]);
        const value = constant.ok ? constant.value : scope.evaluateConstant?.(args[1]);
        const offset = typeof value === 'bigint' ? Number(value) : value;
        if (!Number.isInteger(offset) || offset < minimum || offset > 2147483647) {
          const requirement = minimum > 0 ? 'a positive 32-bit integer' : 'a signed 32-bit integer';
          throw new ErrorCtor('sql-syntax-error', `${fn} offset must be ${requirement} constant`);
        }
        return offset;
      };

      if (palantir && (fn === 'ROW_NUMBER' || fn === 'RANK' || fn === 'DENSE_RANK')) {
        if (args.length !== 0) {
          throw new ErrorCtor('sql-syntax-error', `${fn}() takes no arguments`);
        }
        if (orderBy.length === 0) {
          throw new ErrorCtor('sql-syntax-error', `${fn} requires ORDER BY in its window`);
        }
        if (expr.frame) {
          throw new ErrorCtor('sql-syntax-error', `${fn} does not support a window frame`);
        }
      } else if (fn === 'NTH_VALUE') {
        if (args.length < 2 || args.length > 3) {
          throw new ErrorCtor('sql-syntax-error', 'NTH_VALUE requires a value, an offset and an optional boolean');
        }
        if (orderBy.length === 0) throw new ErrorCtor('sql-syntax-error', 'NTH_VALUE requires ORDER BY in its window');
        nthOffset = readOffset(1);
        nullMode = args[2];
      } else if (palantir && (fn === 'FIRST_VALUE' || fn === 'LAST_VALUE')) {
        if (args.length < 1 || args.length > 2) {
          throw new ErrorCtor('sql-syntax-error', `${fn} requires a value and an optional boolean`);
        }
        nullMode = args[1];
      } else if (palantir && (fn === 'LAG' || fn === 'LEAD')) {
        if (args.length < 1 || args.length > 4) {
          throw new ErrorCtor('sql-syntax-error', `${fn} requires a value, with optional offset, default and boolean`);
        }
        if (orderBy.length === 0) throw new ErrorCtor('sql-syntax-error', `${fn} requires ORDER BY in its window`);
        if (expr.frame) throw new ErrorCtor('sql-syntax-error', `${fn} does not support a window frame`);
        relativeOffset = args.length >= 2 ? readOffset(-2147483648) : 1;
        if (args.length >= 3) {
          const [coercedInput, coercedDefault] = coerceResults(fn, [args[0], args[2]], sources, ErrorCtor);
          args[0] = coercedInput;
          args[2] = coercedDefault;
          inputType = expressionSqlType(args[0], sources);
        }
        nullMode = args[3];
      }
      if (nullMode) {
        if (nullMode.kind !== 'literal' || typeof nullMode.value !== 'boolean') {
          throw new ErrorCtor('sql-syntax-error', `${fn} null mode must be a boolean literal`);
        }
        ignoreNulls = palantir ? ignoreNulls || nullMode.value : expr.ignoreNulls ?? nullMode.value;
      }
      let frame = expr.frame ?? null;
      if (frame?.mode === 'RANGE' && [frame.start, frame.end].some(bound => bound.offset !== undefined)) {
        if (rangeOrderType && !isDecimalType(rangeOrderType)
          && !['Int8', 'Int16', 'Int32', 'Int64', 'Float32', 'Float64', 'Date32', 'Null'].includes(rangeOrderType as string)) {
          throw new ErrorCtor('sql-invalid-argument', 'RANGE offsets require numeric or DATE ordering');
        }
        const prepareBound = bound => {
          if (bound.offset === undefined) return bound;
          if (rangeOrderType === 'Date32' && !Number.isSafeInteger(bound.offset)) {
            throw new ErrorCtor('sql-invalid-argument', 'RANGE with DATE ordering requires an integer day offset');
          }
          if (rangeOrderType === 'Int64') {
            const integerOffset = parseInt64(bound.raw);
            if (integerOffset === undefined) throw new ErrorCtor('sql-invalid-argument', 'RANGE with BIGINT ordering requires a BIGINT offset');
            return { ...bound, integerOffset };
          }
          if (!isDecimalType(rangeOrderType)) return bound;
          const decimalOffset = castDecimal(bound.raw, rangeOrderType);
          if (!decimalOffset) throw new ErrorCtor('sql-decimal-overflow', 'RANGE offset exceeds its ORDER BY DECIMAL precision');
          return { ...bound, decimalOffset };
        };
        frame = { ...frame, start: prepareBound(frame.start), end: prepareBound(frame.end) };
      }
      const spec = {
        winId: windowSpecs ? windowSpecs.length : 0,
        fn: expr.fn,
        distinct: Boolean(expr.distinct),
        args,
        decimalInput: isDecimalType(inputType) ? inputType : undefined,
        decimalOutput: decimalAggregateType(expr.fn, inputType),
        integerAggregate: (expr.fn === 'SUM' || expr.fn === 'AVG') && isSqlIntegerType(inputType),
        partitionBy,
        orderBy,
        rangeOrderType,
        frame,
        ignoreNulls,
        nthOffset,
        relativeOffset,
      };
      if (windowSpecs) windowSpecs.push(spec);
      return { kind: 'window', winId: spec.winId, spec };
    }
    case 'binary': {
      let left = compileExpr(expr.left, scope, ErrorCtor, subOpts);
      let right = compileExpr(expr.right, scope, ErrorCtor, subOpts);
      const sources = singleTableSlot === null ? scope.tables : [scope.tables[singleTableSlot]];
      let leftType = expressionSqlType(left, sources);
      let rightType = expressionSqlType(right, sources);
      // Preserve fractional and wide integer tokens when the other operand has a Decimal type.
      if (isDecimalType(leftType) && rightType === undefined) {
        const value = decimalFromLiteral(right);
        if (value) { right = { kind: 'literal', value }; rightType = value.type; }
      }
      if (isDecimalType(rightType) && leftType === undefined) {
        const value = decimalFromLiteral(left);
        if (value) { left = { kind: 'literal', value }; leftType = value.type; }
      }
      const palantir = scope.dialect === 'palantir';
      if (palantir && ['=', '!=', '>', '>=', '<', '<=', '<=>'].includes(expr.op)) {
        if (expr.truthTest) requirePredicate(left, sources, ErrorCtor);
        return { kind: 'binary', op: expr.op, left, right, comparison: comparisonPlan(leftType, rightType, ErrorCtor) };
      }
      const arithmetic = ['+', '-', '*', '/', '%'].includes(expr.op);
      if (palantir && arithmetic && (isDecimalType(leftType) || isDecimalType(rightType))) {
        leftType = decimalArithmeticOperandType(left, leftType);
        rightType = decimalArithmeticOperandType(right, rightType);
        // Spark resolves division before implicit NULL casts. An untyped
        // NULL dividend takes the double path, a DECIMAL dividend keeps its type.
        if (leftType === 'Null') leftType = expr.op === '/' ? 'Float64' : rightType;
        if (rightType === 'Null') rightType = leftType;
      }
      // ANSI arithmetic promotes mixed integral and FLOAT operands to DOUBLE
      // before evaluation. Rounding the integer to FLOAT first loses low bits.
      const mixedFloat = (leftType === 'Float32' && isSqlIntegerType(rightType))
        || (rightType === 'Float32' && isSqlIntegerType(leftType));
      const commonType = palantir && mixedFloat ? 'Float64' : commonSqlType(leftType, rightType);
      const numericType = arithmetic
        ? commonType === 'Int64' || commonType === 'Float32' || commonType === 'Float64'
          || ((scope.paginationExpression || palantir) && isSqlIntegerType(commonType))
          ? expr.op === '/' ? 'Float64' : commonType
          : undefined
        : undefined;
      return {
        kind: 'binary', op: expr.op, left, right,
        arithmeticType: decimalArithmeticType(expr.op, leftType, rightType) ?? numericType,
        failOnZeroDivisor: palantir && (expr.op === '/' || expr.op === '%'),
      };
    }
    default:
      return expr;
  }
}

// --- Sargable Predicate Analysis & Access Path Planning ---

function resolveSingleTableColumn(expr, tableEntry, aliasLower) {
  if (!expr || expr.kind !== 'column') return null;
  if (expr.table && expr.table.toLowerCase() !== aliasLower) return null;
  const canonical = tableEntry.columnMap.get(expr.column.toLowerCase()) ?? null;
  // Raw JSON indexes cannot compare canonical numeric values stored as strings.
  const type = canonical ? tableEntry.table.columnTypes?.get(canonical) : undefined;
  if (canonical === 'id' && tableEntry.integerId) return null;
  return containsSqlDecimal(type) || containsSqlInt64(type) || containsSqlTimestamp(type) ? null : canonical;
}

const FLIP_CMP_OP = Object.freeze({
  '=': '=',
  '<': '>',
  '<=': '>=',
  '>': '<',
  '>=': '<=',
});

/**
 * Analyze pushed single-table predicates for a table and produce a physical `AccessPath`.
 * Priority: empty-contradiction > pk-index > secondary-hash-index > secondary-range-index > table-scan.
 */
function planTableAccessPath(tableEntry, pushedAstPreds, scope, ErrorCtor) {
  const { table, alias, aliasLower, slot } = tableEntry;
  const totalRows = table.rows.length;

  // Classify each pushed predicate for sargability
  const eqCandidates = []; // { predIdx, col, values: any[], isPk, isIn, isEmpty }
  const rangeByCol = new Map(); // col -> { predIdxs: number[], hasLower, lower, lowerInclusive, hasUpper, upper, upperInclusive, isEmpty }

  const getOrInitRange = (col) => {
    let r = rangeByCol.get(col);
    if (!r) {
      r = {
        col,
        predIdxs: [],
        hasLower: false,
        lower: null,
        lowerInclusive: false,
        hasUpper: false,
        upper: null,
        upperInclusive: false,
        isEmpty: false,
      };
      rangeByCol.set(col, r);
    }
    return r;
  };

  const tightenLower = (r, val, inclusive) => {
    if (val === null || val === undefined) { r.isEmpty = true; return; }
    if (!r.hasLower) {
      r.hasLower = true;
      r.lower = val;
      r.lowerInclusive = inclusive;
      return;
    }
    const c = compareValues(val, r.lower);
    if (c > 0) {
      r.lower = val;
      r.lowerInclusive = inclusive;
    } else if (c === 0 && !inclusive) {
      r.lowerInclusive = false;
    }
  };

  const tightenUpper = (r, val, inclusive) => {
    if (val === null || val === undefined) { r.isEmpty = true; return; }
    if (!r.hasUpper) {
      r.hasUpper = true;
      r.upper = val;
      r.upperInclusive = inclusive;
      return;
    }
    const c = compareValues(val, r.upper);
    if (c < 0) {
      r.upper = val;
      r.upperInclusive = inclusive;
    } else if (c === 0 && !inclusive) {
      r.upperInclusive = false;
    }
  };

  const compiledPushed = pushedAstPreds.map((p) => compileExpr(p, scope, ErrorCtor, { singleTableSlot: slot }));
  for (let i = 0; i < pushedAstPreds.length; i++) {
    const pred = pushedAstPreds[i];
    const compiled = compiledPushed[i];
    // A raw lookup cannot see converted keys (e.g. '01' = 1) or cast failures.
    if (compiled.comparison || compiled.lowerComparison || compiled.upperComparison ||
        (compiled.kind === 'in' && (compiled.expr.kind === 'coerce' ||
          compiled.items.some((item: { kind: string }) => item.kind === 'coerce')))) continue;
    if (pred.kind === 'binary') {
      const op = pred.op;
      if (op === '=' || op === '<' || op === '<=' || op === '>' || op === '>=') {
        let col = resolveSingleTableColumn(pred.left, tableEntry, aliasLower);
        let constSide = pred.right;
        let normOp = op;
        if (!col) {
          col = resolveSingleTableColumn(pred.right, tableEntry, aliasLower);
          constSide = pred.left;
          normOp = FLIP_CMP_OP[op];
        }
        if (col) {
          const c = extractConstant(constSide);
          if (c.ok && typeof c.value !== 'bigint' && !(c.value instanceof SqlDecimal)) {
            if (normOp === '=') {
              const isEmpty = c.value === null || c.value === undefined;
              const isPk = Boolean(table.pkIndex && table.pkColumn === col);
              eqCandidates.push({
                predIdx: i,
                col,
                values: isEmpty ? [] : [c.value],
                isPk,
                isIn: false,
                isEmpty,
              });
            } else {
              const r = getOrInitRange(col);
              r.predIdxs.push(i);
              if (normOp === '>') tightenLower(r, c.value, false);
              else if (normOp === '>=') tightenLower(r, c.value, true);
              else if (normOp === '<') tightenUpper(r, c.value, false);
              else if (normOp === '<=') tightenUpper(r, c.value, true);
            }
          }
        }
      }
    } else if (pred.kind === 'in' && !pred.negated) {
      const col = resolveSingleTableColumn(pred.expr, tableEntry, aliasLower);
      if (col) {
        let allConst = true;
        const vals = [];
        for (let j = 0; j < pred.items.length; j++) {
          const c = extractConstant(pred.items[j]);
          if (!c.ok || typeof c.value === 'bigint' || c.value instanceof SqlDecimal) { allConst = false; break; }
          if (c.value !== null && c.value !== undefined) vals.push(c.value);
        }
        if (allConst) {
          const isPk = Boolean(table.pkIndex && table.pkColumn === col);
          eqCandidates.push({
            predIdx: i,
            col,
            values: vals,
            isPk,
            isIn: true,
            isEmpty: vals.length === 0,
          });
        }
      }
    } else if (pred.kind === 'between' && !pred.negated) {
      const col = resolveSingleTableColumn(pred.expr, tableEntry, aliasLower);
      if (col) {
        const lo = extractConstant(pred.low);
        const hi = extractConstant(pred.high);
        if (lo.ok && hi.ok && typeof lo.value !== 'bigint' && typeof hi.value !== 'bigint'
            && !(lo.value instanceof SqlDecimal) && !(hi.value instanceof SqlDecimal)) {
          const r = getOrInitRange(col);
          r.predIdxs.push(i);
          tightenLower(r, lo.value, true);
          tightenUpper(r, hi.value, true);
        }
      }
    }
  }

  // Finalize range emptiness check
  for (const r of rangeByCol.values()) {
    if (!r.isEmpty && r.hasLower && r.hasUpper) {
      const c = compareValues(r.lower, r.upper);
      if (c > 0 || (c === 0 && (!r.lowerInclusive || !r.upperInclusive))) {
        r.isEmpty = true;
      }
    }
  }

  // Check for empty-contradiction first (e.g., col = NULL or col BETWEEN 10 AND 5)
  const emptyEq = eqCandidates.find((c) => c.isEmpty);
  const emptyRange = [...rangeByCol.values()].find((r) => r.isEmpty);

  let accessPath = 'table-scan';
  let indexColumn = null;
  let lookupValues = null;
  let rangeSpec = null;
  let consumedPredIdxs = new Set();
  let emptyResult = false;
  let estimatedRows = totalRows;

  // 1. Primary-key index candidate
  const pkCand = eqCandidates.find((c) => c.isPk && !c.isIn) ?? eqCandidates.find((c) => c.isPk);
  if (pkCand) {
    accessPath = 'pk-index';
    indexColumn = pkCand.col;
    lookupValues = pkCand.values;
    emptyResult = pkCand.isEmpty;
    consumedPredIdxs.add(pkCand.predIdx);
    estimatedRows = pkCand.isEmpty ? 0 : Math.min(totalRows, pkCand.values.length);
  } else if (eqCandidates.length > 0) {
    // 2. Secondary hash index: prefer exact `=` over `IN`, and prefer already-cached index
    eqCandidates.sort((a, b) => {
      if (a.isEmpty !== b.isEmpty) return a.isEmpty ? -1 : 1;
      if (a.isIn !== b.isIn) return a.isIn ? 1 : -1;
      const aCached = getExistingHashIndex(table, a.col) ? 0 : 1;
      const bCached = getExistingHashIndex(table, b.col) ? 0 : 1;
      return aCached - bCached;
    });
    const best = eqCandidates[0];
    accessPath = 'secondary-hash-index';
    indexColumn = best.col;
    lookupValues = best.values;
    emptyResult = best.isEmpty;
    consumedPredIdxs.add(best.predIdx);
    if (best.isEmpty) {
      estimatedRows = 0;
    } else {
      const existing = getExistingHashIndex(table, best.col);
      if (existing) {
        let sum = 0;
        for (const v of best.values) {
          const b = probeHashIndex(existing, v);
          sum += b ? b.length : Math.ceil(totalRows / 10);
        }
        estimatedRows = Math.min(totalRows, sum);
      } else {
        estimatedRows = Math.max(1, Math.min(totalRows, Math.ceil((totalRows / 20) * best.values.length)));
      }
    }
  } else if (rangeByCol.size > 0) {
    // 3. Secondary sorted range index: prefer bounded [lo, hi], then already-cached index
    const ranges = [...rangeByCol.values()];
    ranges.sort((a, b) => {
      if (a.isEmpty !== b.isEmpty) return a.isEmpty ? -1 : 1;
      const aBounded = a.hasLower && a.hasUpper ? 0 : 1;
      const bBounded = b.hasLower && b.hasUpper ? 0 : 1;
      if (aBounded !== bBounded) return aBounded - bBounded;
      const aCached = getExistingRangeIndex(table, a.col) ? 0 : 1;
      const bCached = getExistingRangeIndex(table, b.col) ? 0 : 1;
      return aCached - bCached;
    });
    const best = ranges[0];
    accessPath = 'secondary-range-index';
    indexColumn = best.col;
    rangeSpec = {
      hasLower: best.hasLower,
      lower: best.lower,
      lowerInclusive: best.lowerInclusive,
      hasUpper: best.hasUpper,
      upper: best.upper,
      upperInclusive: best.upperInclusive,
    };
    emptyResult = best.isEmpty;
    for (const idx of best.predIdxs) consumedPredIdxs.add(idx);
    if (best.isEmpty) {
      estimatedRows = 0;
    } else {
      const existing = getExistingRangeIndex(table, best.col);
      if (existing) {
        const probed = probeRangeIndex(existing, rangeSpec);
        estimatedRows = probed ? (probed.end - probed.start) : Math.ceil(totalRows / 4);
      } else {
        estimatedRows = Math.max(1, Math.ceil(totalRows / 4));
      }
    }
  } else {
    // 4. Table scan
    if (pushedAstPreds.length > 0) {
      estimatedRows = Math.max(1, Math.ceil(totalRows * 0.5));
    }
  }

  if (emptyEq || emptyRange) {
    emptyResult = true;
    estimatedRows = 0;
  }

  const residualFilters = [];
  for (let i = 0; i < compiledPushed.length; i++) {
    if (!consumedPredIdxs.has(i)) residualFilters.push(compiledPushed[i]);
  }

  return {
    slot,
    tableName: table.name,
    alias,
    aliasLower,
    table,
    accessPath,
    indexColumn,
    lookupValues,
    rangeSpec,
    emptyResult,
    pushedAstPreds,
    allCompiledPushed: compiledPushed,
    residualFilters,
    estimatedRows,
  };
}

// --- Equi-Join Key Extraction ---

function extractEquiKeysAndResidual(predAsts, leftSlotsSet, rightSlot, scope, ErrorCtor) {
  const rightEntry = scope.tables[rightSlot];
  const equiKeys = [];
  const residualAsts = [];

  for (let i = 0; i < predAsts.length; i++) {
    const p = predAsts[i];
    if (p.kind === 'binary' && p.op === '=') {
      const lRef = collectReferencedSlots(p.left, scope, ErrorCtor);
      const rRef = collectReferencedSlots(p.right, scope, ErrorCtor);
      const lOnlyLeft = !lRef.hasAmbiguous && lRef.slots.size > 0
        && !lRef.slots.has(rightSlot)
        && [...lRef.slots].every((s) => leftSlotsSet.has(s));
      const rOnlyRight = !rRef.hasAmbiguous && rRef.slots.size === 1 && rRef.slots.has(rightSlot);
      const rOnlyLeft = !rRef.hasAmbiguous && rRef.slots.size > 0
        && !rRef.slots.has(rightSlot)
        && [...rRef.slots].every((s) => leftSlotsSet.has(s));
      const lOnlyRight = !lRef.hasAmbiguous && lRef.slots.size === 1 && lRef.slots.has(rightSlot);

      if ((lOnlyLeft && rOnlyRight) || (rOnlyLeft && lOnlyRight)) {
        const leftAst = lOnlyLeft ? p.left : p.right;
        const rightAst = lOnlyLeft ? p.right : p.left;
        const leftCompiled = compileExpr(leftAst, scope, ErrorCtor);
        const rightCompiled = compileExpr(rightAst, scope, ErrorCtor, { singleTableSlot: rightSlot });
        const leftType = expressionSqlType(leftCompiled, scope.tables);
        const rightType = expressionSqlType(rightCompiled, [rightEntry]);
        // Two declared BIGINT columns use decoded keys without a raw-value index.
        const typedInt64Pair = leftCompiled.valueType === 'Int64' && rightCompiled.valueType === 'Int64';
        const typedTimestampPair = isSqlTimestampType(leftType) && isSqlTimestampType(rightType);
        const rawCompatible = !containsSqlDecimal(leftType) && !containsSqlDecimal(rightType)
          && !containsSqlInt64(leftType) && !containsSqlInt64(rightType)
          && !containsSqlTimestamp(leftType) && !containsSqlTimestamp(rightType);
        if (rawCompatible || typedInt64Pair || typedTimestampPair) {
          const plan = scope.dialect === 'palantir' ? comparisonPlan(leftType, rightType, ErrorCtor) : undefined;
          const key = (expr: unknown, sourceType?: SqlArrowType) => plan && sourceType !== plan.target
            ? { kind: 'coerce', expr, sourceType, target: plan.target, comparison: true } : expr;
          equiKeys.push({
            leftAst, rightAst, leftCompiled: key(leftCompiled, leftType), rightCompiled: key(rightCompiled, rightType),
            rightColumn: plan ? null : resolveSingleTableColumn(rightAst, rightEntry, rightEntry.aliasLower),
          });
          continue;
        }
      }
    }
    residualAsts.push(p);
  }

  return {
    equiKeys,
    residualAsts,
    residualCompiled: residualAsts.map((p) => compileExpr(p, scope, ErrorCtor)),
  };
}

function hasEquiEdgeBetween(predAsts, placedSet, candidateSlot, scope, ErrorCtor) {
  for (let i = 0; i < predAsts.length; i++) {
    const p = predAsts[i];
    if (p.kind !== 'binary' || p.op !== '=') continue;
    const lRef = collectReferencedSlots(p.left, scope, ErrorCtor);
    const rRef = collectReferencedSlots(p.right, scope, ErrorCtor);
    const lInPlaced = !lRef.hasAmbiguous && lRef.slots.size > 0 && !lRef.slots.has(candidateSlot)
      && [...lRef.slots].every((s) => placedSet.has(s));
    const rIsCand = !rRef.hasAmbiguous && rRef.slots.size === 1 && rRef.slots.has(candidateSlot);
    if (lInPlaced && rIsCand) {
      const rightEntry = scope.tables[candidateSlot];
      const rightCol = resolveSingleTableColumn(p.right, rightEntry, rightEntry.aliasLower);
      return { connected: true, hitsPk: Boolean(rightCol && rightEntry.table.pkIndex && rightEntry.table.pkColumn === rightCol) };
    }
    const rInPlaced = !rRef.hasAmbiguous && rRef.slots.size > 0 && !rRef.slots.has(candidateSlot)
      && [...rRef.slots].every((s) => placedSet.has(s));
    const lIsCand = !lRef.hasAmbiguous && lRef.slots.size === 1 && lRef.slots.has(candidateSlot);
    if (rInPlaced && lIsCand) {
      const rightEntry = scope.tables[candidateSlot];
      const rightCol = resolveSingleTableColumn(p.left, rightEntry, rightEntry.aliasLower);
      return { connected: true, hitsPk: Boolean(rightCol && rightEntry.table.pkIndex && rightEntry.table.pkColumn === rightCol) };
    }
  }
  return { connected: false, hitsPk: false };
}

// --- Default Column Name Helper ---

export function defaultColName(expr, index, ErrorCtor = Error) {
  if (expr.kind === 'column') {
    if (typeof expr.column !== 'string' || !expr.column || FORBIDDEN_OBJECT_KEYS.has(expr.column)) {
      throw new ErrorCtor('sql-forbidden-identifier', String(expr.column));
    }
    return expr.column;
  }
  if (expr.kind === 'agg') {
    const inner = expr.arg.kind === 'star' ? 'all' : (expr.arg.kind === 'column' ? expr.arg.column : `expr${index}`);
    return `${expr.fn.toLowerCase()}_${inner}`;
  }
  if (expr.kind === 'explode') {
    return 'col';
  }
  return `col_${index + 1}`;
}

// --- Main Logical & Physical Query Plan Compiler ---

export function compileQueryPlan(
  snapshot,
  ast,
  ErrorCtor,
  { virtualTables = null, outerScope = null, dialect = 'yataverse', tablesMap = null, strictColumns = false, evaluateConstant = null } = {},
  resolveSubquery?: (query: object, scope: object, singleColumn: boolean) => SqlArrowType | undefined,
) {
  const baseTables = tablesMap ?? snapshot.tables;
  const loadTable = (tableName) => {
    const low = tableName.toLowerCase();
    const vt = virtualTables?.get(low);
    if (vt) return vt;
    const t = baseTables.get(low);
    if (!t) {
      const avail = new Set([...baseTables.keys(), ...(virtualTables ? virtualTables.keys() : [])]);
      throw new ErrorCtor(
        'sql-unknown-table',
        `${tableName} (available: ${[...avail].join(', ')})`,
        { tableName },
      );
    }
    return t;
  };

  // 1. Resolve FROM + JOIN tables into fixed slots 0..K-1
  const tables = [];
  const aliasToSlot = new Map();
  let hasOntologyTable = false;
  let hasDatasetTable = false;

  const registerTable = (tableName, alias, joinKind) => {
    const aliasLower = alias.toLowerCase();
    if (aliasToSlot.has(aliasLower)) {
      throw new ErrorCtor('sql-duplicate-table-alias', alias);
    }
    const table = loadTable(tableName);
    if (table.tableKind === 'ontology') hasOntologyTable = true;
    else if (table.tableKind === 'dataset') hasDatasetTable = true;
    const slot = tables.length;
    const entry = {
      slot,
      tableName,
      alias,
      aliasLower,
      joinKind,
      table,
      columnMap: ensureColumnMap(table),
      // Snapshot identities are stored as strings even for declared integer properties.
      integerId: dialect === 'palantir' && table.tableKind === 'ontology' && isSqlIntegerType(table.columnTypes?.get('id')),
    };
    tables.push(entry);
    aliasToSlot.set(aliasLower, slot);
    return entry;
  };

  registerTable(ast.from.table, ast.from.alias, 'base');
  for (let i = 0; i < ast.joins.length; i++) {
    registerTable(ast.joins[i].table, ast.joins[i].alias, ast.joins[i].kind);
  }

  if (dialect === 'palantir' && hasOntologyTable && hasDatasetTable) {
    throw new ErrorCtor(
      'sql-mixed-table-sources',
      'cannot mix ontology object types with non-ontology dataset tables in Palantir dialect',
    );
  }

  const existenceSlots = tables.filter(table => table.joinKind === 'semi' || table.joinKind === 'anti')
    .map(table => table.slot);
  const scope = {
    tables,
    aliasToSlot,
    dialect,
    resolveSubquery,
    isSingleTable: tables.length === 1,
    hasOntologyTable,
    hasDatasetTable,
    strictColumns,
    evaluateConstant,
  };

  const joinScopes = new Map();
  const projectTables = tables.filter(table => !existenceSlots.includes(table.slot));
  if (existenceSlots.length > 0) {
    const withVisibility = (entries, hiddenSlots = existenceSlots) => ({
      ...scope,
      aliasToSlot: new Map(entries.map(({ aliasLower, slot }) => [aliasLower, slot])),
      visibleSlots: entries.map(({ slot }) => slot),
      hiddenSlots,
    });
    const visible = [tables[0]];
    const hidden = [];
    for (const table of tables.slice(1)) {
      joinScopes.set(table.slot, withVisibility([...visible, table], [...hidden]));
      if (existenceSlots.includes(table.slot)) hidden.push(table.slot);
      else visible.push(table);
    }
    Object.assign(scope, withVisibility(projectTables));
  }

  // Keep the lexical ON scope for joins when a prior semi/anti join can remove
  // a table from visibility. Ordinary inner-join prefixes keep their optimizer.
  let innerPrefixEnd = 0;
  if (existenceSlots.length === 0) {
    while (innerPrefixEnd + 1 < tables.length && tables[innerPrefixEnd + 1].joinKind === 'inner') {
      innerPrefixEnd += 1;
    }
  }

  // Nullable slots: never push WHERE predicates onto nullable sides of OUTER joins
  const nullableSlots = new Set();
  for (let s = 1; s < tables.length; s++) {
    const jk = tables[s].joinKind;
    if (jk === 'left') {
      nullableSlots.add(s);
    } else if (jk === 'right') {
      for (let p = 0; p < s; p++) nullableSlots.add(p);
    } else if (jk === 'full') {
      for (let p = 0; p <= s; p++) nullableSlots.add(p);
    }
  }

  // 2. Predicate Pushdown: split WHERE into top-level AND conjuncts
  const pushedPredsBySlot = Array.from({ length: tables.length }, () => []);
  const innerPrefixPredPool = [];
  const residualWhereAsts = [];

  const whereConjuncts = splitConjuncts(ast.where);
  for (let i = 0; i < whereConjuncts.length; i++) {
    const pred = whereConjuncts[i];
    const ref = collectReferencedSlots(pred, scope, ErrorCtor, undefined, outerScope);
    if (!ref.hasSubquery && !ref.hasOuterRef && !ref.hasAmbiguous && ref.slots.size === 1) {
      const targetSlot = ref.slots.values().next().value;
      // NEVER push WHERE predicates onto a nullable side of an OUTER JOIN
      if (!nullableSlots.has(targetSlot)) {
        pushedPredsBySlot[targetSlot].push(pred);
        continue;
      }
    }
    // Multi-table equi-join predicates inside the leading INNER JOIN prefix can assist join planning
    if (
      !ref.hasSubquery
      && !ref.hasOuterRef
      && !ref.hasAmbiguous
      && ref.slots.size >= 2
      && pIsEquiCandidate(pred)
      && [...ref.slots].every((s) => s <= innerPrefixEnd)
    ) {
      innerPrefixPredPool.push(pred);
      continue;
    }
    residualWhereAsts.push(pred);
  }

  // 3. Process JOIN ON clauses
  // Leading INNER JOIN ON clauses: push single-table predicates; pool multi-table predicates
  for (let j = 0; j < innerPrefixEnd; j++) {
    const onConjuncts = splitConjuncts(ast.joins[j].on);
    for (let k = 0; k < onConjuncts.length; k++) {
      const pred = onConjuncts[k];
      const ref = collectReferencedSlots(pred, scope, ErrorCtor, undefined, outerScope);
      if (!ref.hasSubquery && !ref.hasOuterRef && !ref.hasAmbiguous && ref.slots.size === 1) {
        const targetSlot = ref.slots.values().next().value;
        if (targetSlot <= innerPrefixEnd) {
          pushedPredsBySlot[targetSlot].push(pred);
          continue;
        }
      }
      innerPrefixPredPool.push(pred);
    }
  }

  // Subsequent joins (starting at first non-INNER join): preserve exact order & ANSI OUTER/CROSS semantics
  const postPrefixJoinOnConjuncts = new Map(); // slot -> remaining ON conjuncts
  for (let j = innerPrefixEnd; j < ast.joins.length; j++) {
    const rightSlot = j + 1;
    const joinKind = ast.joins[j].kind;
    const onScope = joinScopes.get(rightSlot) ?? scope;
    if (joinKind === 'cross') {
      postPrefixJoinOnConjuncts.set(rightSlot, []);
      continue;
    }
    const onConjuncts = splitConjuncts(ast.joins[j].on);
    const keptOn = [];
    for (let k = 0; k < onConjuncts.length; k++) {
      const pred = onConjuncts[k];
      const ref = collectReferencedSlots(pred, onScope, ErrorCtor, undefined, outerScope);
      // Push single-table ON predicates referencing ONLY rightSlot onto rightSlot's scan
      // Right-only ON predicates can move to the scan when this join cannot emit unmatched right rows.
      if (
        (joinKind === 'inner' || joinKind === 'left' || joinKind === 'semi' || joinKind === 'anti')
        && !ref.hasSubquery
        && !ref.hasOuterRef
        && !ref.hasAmbiguous
        && ref.slots.size === 1
        && ref.slots.has(rightSlot)
      ) {
        pushedPredsBySlot[rightSlot].push(pred);
      } else {
        keptOn.push(pred);
      }
    }
    postPrefixJoinOnConjuncts.set(rightSlot, keptOn);
  }

  // 4. Plan AccessPath for every table
  const scanBySlot = tables.map((entry, s) => planTableAccessPath(entry, pushedPredsBySlot[s], joinScopes.get(s) ?? scope, ErrorCtor));

  // 5. Cardinality-Aware Join Ordering for leading INNER JOIN prefix
  let baseSlot = 0;
  const joinSteps = [];
  let reordered = false;

  if (innerPrefixEnd > 0) {
    const prefixCount = innerPrefixEnd + 1;
    // Decide whether to reorder the leading INNER JOIN prefix:
    // Reorder if prefix has >= 3 tables, OR if a later table has a much smaller pushed-filter estimate
    // (e.g., selective PK/hash/range lookup on a joined table).
    const baseEst = scanBySlot[0].estimatedRows;
    let shouldConsiderReorder = prefixCount >= 3;
    if (!shouldConsiderReorder && prefixCount === 2) {
      const s1 = scanBySlot[1];
      if (s1.pushedAstPreds.length > 0 && s1.estimatedRows * 4 < baseEst) {
        shouldConsiderReorder = true;
      }
    }

    const order = [];
    if (shouldConsiderReorder) {
      const remaining = new Set();
      for (let s = 0; s < prefixCount; s++) remaining.add(s);

      // Pick starting table with smallest estimatedRows (tie-break by original SQL order)
      let firstSlot = 0;
      for (const s of remaining) {
        if (scanBySlot[s].estimatedRows < scanBySlot[firstSlot].estimatedRows) {
          firstSlot = s;
        }
      }
      order.push(firstSlot);
      remaining.delete(firstSlot);

      const placed = new Set([firstSlot]);
      while (remaining.size > 0) {
        let bestSlot = -1;
        let bestConnected = false;
        let bestHitsPk = false;
        let bestEst = Infinity;

        for (const cand of remaining) {
          const edge = hasEquiEdgeBetween(innerPrefixPredPool, placed, cand, scope, ErrorCtor);
          const est = scanBySlot[cand].estimatedRows;
          if (bestSlot === -1) {
            bestSlot = cand;
            bestConnected = edge.connected;
            bestHitsPk = edge.hitsPk;
            bestEst = est;
            continue;
          }
          // Strongly prefer connected tables (avoid Cartesian product)
          if (edge.connected !== bestConnected) {
            if (edge.connected) {
              bestSlot = cand;
              bestConnected = true;
              bestHitsPk = edge.hitsPk;
              bestEst = est;
            }
            continue;
          }
          // Among connected tables: prefer selective pushed access paths first, then PK probe, then smallest est
          const candHasFilter = scanBySlot[cand].pushedAstPreds.length > 0;
          const bestHasFilter = scanBySlot[bestSlot].pushedAstPreds.length > 0;
          if (candHasFilter && !bestHasFilter && est < bestEst) {
            bestSlot = cand; bestHitsPk = edge.hitsPk; bestEst = est; continue;
          }
          if (!candHasFilter && bestHasFilter && bestEst < est) {
            continue;
          }
          if (edge.hitsPk !== bestHitsPk && !candHasFilter && !bestHasFilter) {
            if (edge.hitsPk) {
              bestSlot = cand; bestHitsPk = true; bestEst = est;
            }
            continue;
          }
          if (est < bestEst) {
            bestSlot = cand; bestHitsPk = edge.hitsPk; bestEst = est;
          }
        }
        order.push(bestSlot);
        placed.add(bestSlot);
        remaining.delete(bestSlot);
      }

      for (let i = 0; i < order.length; i++) {
        if (order[i] !== i) { reordered = true; break; }
      }
    } else {
      for (let s = 0; s < prefixCount; s++) order.push(s);
    }

    baseSlot = order[0];
    const placed = new Set([baseSlot]);
    const unusedPreds = [...innerPrefixPredPool];

    for (let i = 1; i < order.length; i++) {
      const rightSlot = order[i];
      const nextPlaced = new Set(placed);
      nextPlaced.add(rightSlot);

      // Partition unusedPreds: those whose slots are now a subset of nextPlaced attach here
      const stepPreds = [];
      const stillUnused = [];
      for (let k = 0; k < unusedPreds.length; k++) {
        const p = unusedPreds[k];
        const ref = collectReferencedSlots(p, scope, ErrorCtor);
        const allPlaced = [...ref.slots].every((s) => nextPlaced.has(s));
        if (allPlaced) stepPreds.push(p);
        else stillUnused.push(p);
      }
      unusedPreds.length = 0;
      unusedPreds.push(...stillUnused);

      const { equiKeys, residualAsts, residualCompiled } = extractEquiKeysAndResidual(
        stepPreds,
        placed,
        rightSlot,
        scope,
        ErrorCtor,
      );
      joinSteps.push({
        kind: 'inner',
        rightSlot,
        rightScan: scanBySlot[rightSlot],
        equiKeys,
        residualOnAsts: residualAsts,
        residualOnCompiled: residualCompiled,
        strategy: equiKeys.length > 0 ? 'hash-join' : 'nested-loop',
        reordered,
      });
      placed.add(rightSlot);
    }

    // Any leftover predicates (e.g., 0-table constants or ambiguous refs) go to residualWhere
    for (const p of unusedPreds) residualWhereAsts.push(p);
  }

  // Add post-prefix joins (LEFT / RIGHT / FULL / CROSS and any joins after them) in exact original order
  const placedSoFar = new Set();
  for (let s = 0; s <= innerPrefixEnd; s++) placedSoFar.add(s);
  for (let j = innerPrefixEnd; j < ast.joins.length; j++) {
    const rightSlot = j + 1;
    const joinKind = ast.joins[j].kind;
    const onPreds = postPrefixJoinOnConjuncts.get(rightSlot) ?? [];
    if (joinKind === 'cross') {
      joinSteps.push({
        kind: 'cross',
        rightSlot,
        rightScan: scanBySlot[rightSlot],
        equiKeys: [],
        residualOnAsts: [],
        residualOnCompiled: [],
        strategy: 'cross-join',
        reordered: false,
      });
    } else {
      const { equiKeys, residualAsts, residualCompiled } = extractEquiKeysAndResidual(
        onPreds,
        placedSoFar,
        rightSlot,
        joinScopes.get(rightSlot) ?? scope,
        ErrorCtor,
      );
      joinSteps.push({
        kind: joinKind,
        rightSlot,
        rightScan: scanBySlot[rightSlot],
        equiKeys,
        residualOnAsts: residualAsts,
        residualOnCompiled: residualCompiled,
        strategy: equiKeys.length > 0 ? 'hash-join' : 'nested-loop',
        reordered: false,
      });
    }
    if (!existenceSlots.includes(rightSlot)) placedSoFar.add(rightSlot);
  }

  // 6. Compile residual WHERE, SELECT, GROUP BY, HAVING, ORDER BY
  const singleSlotArg = scope.isSingleTable ? 0 : null;
  if (dialect === 'palantir') {
    if (hasAggregate(ast.where, 64, ErrorCtor)) {
      throw new ErrorCtor('sql-syntax-error', 'Aggregate functions are not allowed in WHERE');
    }
    if (hasWindow(ast.where, 64, ErrorCtor)) {
      throw new ErrorCtor('sql-syntax-error', 'Window functions are not allowed in WHERE');
    }
    for (const join of ast.joins) {
      if (hasAggregate(join.on, 64, ErrorCtor)) {
        throw new ErrorCtor('sql-syntax-error', 'Aggregate functions are not allowed in JOIN ON');
      }
      if (hasWindow(join.on, 64, ErrorCtor)) {
        throw new ErrorCtor('sql-syntax-error', 'Window functions are not allowed in JOIN ON');
      }
    }
  }
  const residualWhereCompiled = residualWhereAsts.map((p) =>
    compileExpr(p, scope, ErrorCtor, { singleTableSlot: singleSlotArg, outerScope }));

  const isAggregate = Boolean(ast.groupBy)
    || (dialect === 'palantir' && Boolean(ast.having))
    || ast.select.some((s) => hasAggregate(s.expr, 64, ErrorCtor))
    || hasAggregate(ast.having, 64, ErrorCtor);

  const hasStarSelect = ast.select.some((s) => s.expr.kind === 'star');
  if (isAggregate && hasStarSelect) {
    throw new ErrorCtor('sql-syntax-error', 'SELECT * cannot be combined with GROUP BY / aggregates');
  }

  const windowSpecs = [];
  let explodePlan = null;
  const compiledSelect = ast.select.map((item, idx) => {
    if (item.expr.kind === 'star') {
      let starSlot = null;
      if (item.expr.table) {
        starSlot = scope.aliasToSlot.get(item.expr.table.toLowerCase());
        if (starSlot === undefined) throw new ErrorCtor('sql-unknown-table-alias', item.expr.table);
      }
      return { isStar: true, starSlot, starTable: item.expr.table, alias: null, colName: null, expr: item.expr };
    }
    const colName = item.alias ?? defaultColName(item.expr, idx, ErrorCtor);
    if (item.expr.kind === 'explode') {
      if (explodePlan !== null) {
        throw new ErrorCtor('sql-unsupported-construct', 'at most one EXPLODE / EXPLODE_OUTER generator is allowed per SELECT');
      }
      if (isAggregate) {
        throw new ErrorCtor('sql-unsupported-construct', `${item.expr.fn}() cannot be combined with GROUP BY / aggregates in the same SELECT (use a CTE or subquery)`);
      }
      explodePlan = {
        fn: item.expr.fn,
        outer: Boolean(item.expr.outer),
        colName,
        arg: compileExpr(item.expr.arg, scope, ErrorCtor, { singleTableSlot: singleSlotArg, outerScope }),
      };
      return {
        isStar: false,
        colName,
        alias: item.alias,
        expr: { kind: 'explode_val' },
        rawExpr: item.expr,
      };
    }
    return {
      isStar: false,
      colName,
      alias: item.alias,
      expr: compileExpr(item.expr, scope, ErrorCtor, { singleTableSlot: singleSlotArg, outerScope, windowSpecs }),
      rawExpr: item.expr,
    };
  });
  const hasExplode = explodePlan !== null;

  // Track projected column names for ORDER BY / GROUP BY / HAVING alias resolution
  const projectedAliases = new Set();
  const inlineAliasExprs = new Map();
  const explicitAliasExprs = new Map();
  for (let i = 0; i < compiledSelect.length; i++) {
    const item = compiledSelect[i];
    if (!item.isStar) {
      projectedAliases.add(item.colName);
      inlineAliasExprs.set(item.colName, item.expr);
      if (item.alias) explicitAliasExprs.set(item.alias, item.expr);
    }
  }

  const fallbackAliasExprs = dialect === 'palantir' ? explicitAliasExprs : null;
  const compiledGroupBy = ast.groupBy
    ? ast.groupBy.map((g) => compileExpr(g, scope, ErrorCtor, { singleTableSlot: singleSlotArg, fallbackAliasExprs, outerScope }))
    : null;

  if (dialect === 'palantir' && compiledGroupBy) {
    for (const g of compiledGroupBy) {
      if (hasAggregate(g, 64, ErrorCtor)) {
        throw new ErrorCtor('sql-syntax-error', 'Aggregate functions are not allowed in GROUP BY');
      }
      if (hasWindow(g, 64, ErrorCtor)) {
        throw new ErrorCtor('sql-syntax-error', 'Window functions are not allowed in GROUP BY');
      }
    }
  }

  const compiledHaving = ast.having
    ? compileExpr(ast.having, scope, ErrorCtor, { singleTableSlot: singleSlotArg, fallbackAliasExprs, outerScope })
    : null;

  if (dialect === 'palantir' && compiledHaving) {
    if (hasWindow(ast.having, 64, ErrorCtor) || hasWindow(compiledHaving, 64, ErrorCtor)) {
      throw new ErrorCtor('sql-syntax-error', 'Window functions are not allowed in HAVING');
    }
    const sources = singleSlotArg === null ? scope.tables : [scope.tables[singleSlotArg]];
    requirePredicate(compiledHaving, sources, ErrorCtor);
  }

  const hasOrderWindows = Boolean(ast.orderBy?.some(spec => hasWindow(spec.expr, 64, ErrorCtor)));
  // Can we sort/Top-N BEFORE projecting?
  // Yes when !isAggregate && !hasWindows && !hasExplode && !ast.distinct && orderBy exists!
  const canSortBeforeProject = Boolean(!isAggregate && windowSpecs.length === 0 && !hasOrderWindows && !hasExplode && !ast.distinct && ast.orderBy && ast.orderBy.length > 0);

  const compiledOrderBy = ast.orderBy
    ? ast.orderBy.map((spec) => ({
      dir: spec.dir,
      nulls: spec.nulls ?? null,
      collation: spec.collation ?? null,
      rawExpr: spec.expr,
      expr: compileExpr(spec.expr, scope, ErrorCtor, {
        singleTableSlot: singleSlotArg,
        projectedAliases: canSortBeforeProject ? null : projectedAliases,
        inlineAliasExprs: canSortBeforeProject ? inlineAliasExprs : null,
        outerScope,
        windowSpecs: canSortBeforeProject ? null : windowSpecs,
      }),
    }))
    : null;

  const hasWindows = windowSpecs.length > 0;
  if (hasExplode && hasWindows) {
    throw new ErrorCtor('sql-unsupported-construct', 'EXPLODE / EXPLODE_OUTER cannot be combined with window functions in the same SELECT (use a CTE or subquery)');
  }

  if (dialect === 'palantir' && isAggregate) {
    const groupExprs = compiledGroupBy ?? [];
    for (const item of compiledSelect) {
      if (!item.isStar) validateGroupedExpr(item.expr, groupExprs, ErrorCtor);
    }
    if (compiledHaving) validateGroupedExpr(compiledHaving, groupExprs, ErrorCtor);
    if (compiledOrderBy) {
      for (const spec of compiledOrderBy) validateGroupedExpr(spec.expr, groupExprs, ErrorCtor);
    }
  }

  // 7. Determine SortPlan & Index-Order eligibility
  const baseScan = scanBySlot[baseSlot];
  let sortStrategy = 'none';
  let indexOrderColumn = null;
  let indexOrderDir = null;

  if (compiledOrderBy && compiledOrderBy.length > 0) {
    if (
      scope.isSingleTable
      && !isAggregate
      && !hasWindows
      && !hasExplode
      && !ast.distinct
      && baseScan.pushedAstPreds.length === 0
      && residualWhereCompiled.length === 0
      && compiledOrderBy.length === 1
      && !compiledOrderBy[0].nulls
      && !compiledOrderBy[0].collation
      && ast.limit !== null
    ) {
      const ordExpr = compiledOrderBy[0].expr;
      if (ordExpr.kind === 'col_single' && !ordExpr.valueType) {
        const existingRange = getExistingRangeIndex(baseScan.table, ordExpr.key);
        if (existingRange && existingRange.valueType !== 'mixed') {
          sortStrategy = 'index-order';
          indexOrderColumn = ordExpr.key;
          indexOrderDir = compiledOrderBy[0].dir;
        }
      }
    }

    if (sortStrategy === 'none') {
      const k = ast.limit !== null ? (ast.limit + ast.offset) : null;
      const estInput = scope.isSingleTable ? baseScan.estimatedRows : Math.max(baseScan.estimatedRows, 1);
      if (k !== null && k >= 0 && (estInput > TOP_N_HEAP_MIN_ROWS && k < estInput / 2)) {
        sortStrategy = 'top-n-heap';
      } else {
        sortStrategy = 'full-sort';
      }
    }
  }

  // Build EXPLAIN metadata
  const explain = buildExplainSummary({
    baseScan,
    joinSteps,
    residualWhereAsts,
    ast,
    isAggregate,
    hasWindows,
    sortStrategy,
    indexOrderColumn,
    indexOrderDir,
  });

  return {
    ast,
    scope,
    dialect,
    isSingleTable: scope.isSingleTable,
    slotCount: tables.length,
    baseSlot,
    baseScan,
    scanBySlot,
    projectTables,
    joinScopes,
    joins: joinSteps,
    residualWhere: residualWhereCompiled,
    isAggregate,
    hasWindows,
    hasExplode,
    explode: explodePlan,
    windowSpecs,
    hasStarSelect,
    select: compiledSelect,
    groupBy: compiledGroupBy,
    having: compiledHaving,
    orderBy: compiledOrderBy,
    canSortBeforeProject,
    distinct: ast.distinct,
    limit: ast.limit,
    offset: ast.offset,
    sort: {
      strategy: sortStrategy,
      indexOrderColumn,
      indexOrderDir,
    },
    explain,
  };
}

function pIsEquiCandidate(pred) {
  return pred && pred.kind === 'binary' && pred.op === '=';
}

function buildExplainSummary({
  baseScan,
  joinSteps,
  residualWhereAsts,
  ast,
  isAggregate,
  hasWindows = false,
  sortStrategy,
  indexOrderColumn,
  indexOrderDir,
}) {
  const formatScan = (scan) => ({
    table: scan.tableName,
    alias: scan.alias,
    accessPath: scan.accessPath,
    indexColumn: scan.indexColumn,
    pushedPredicates: scan.pushedAstPreds.map(formatExpr),
    estimatedRows: scan.estimatedRows,
  });

  const baseScanSummary = formatScan(baseScan);
  const scans = [baseScanSummary];
  const joins = [];

  for (let i = 0; i < joinSteps.length; i++) {
    const j = joinSteps[i];
    const rightSummary = formatScan(j.rightScan);
    scans.push(rightSummary);

    let probeMode = j.strategy === 'cross-join' ? 'cross-join' : 'nested-loop';
    if (j.strategy === 'hash-join') {
      if (j.kind === 'right' || j.kind === 'full') {
        probeMode = 'build-left';
      } else {
        const canPkProbe = j.equiKeys.length === 1
          && Boolean(j.equiKeys[0].rightColumn)
          && Boolean(j.rightScan.table.pkIndex && j.rightScan.table.pkColumn === j.equiKeys[0].rightColumn)
          && baseScan.estimatedRows * 2 < j.rightScan.table.rows.length;
        const canSecProbe = !canPkProbe
          && j.equiKeys.length === 1
          && Boolean(j.equiKeys[0].rightColumn)
          && j.rightScan.accessPath === 'table-scan'
          && baseScan.estimatedRows <= 256
          && baseScan.estimatedRows * 8 < j.rightScan.table.rows.length
          && j.rightScan.table.rows.length >= 64;
        if (canPkProbe || canSecProbe) probeMode = 'index-probe';
        else if (j.kind === 'left' || j.kind === 'semi' || j.kind === 'anti') probeMode = 'build-right';
        else probeMode = j.rightScan.estimatedRows <= baseScan.estimatedRows ? 'build-right' : 'build-left';
      }
    }

    joins.push({
      kind: j.kind,
      table: j.rightScan.tableName,
      alias: j.rightScan.alias,
      strategy: j.strategy,
      probeMode,
      equiKeys: j.equiKeys.map((k) => ({
        left: formatExpr(k.leftAst),
        right: formatExpr(k.rightAst),
      })),
      pushedRightPredicates: j.rightScan.pushedAstPreds.map(formatExpr),
      residualOnPredicates: j.residualOnAsts.map(formatExpr),
      reordered: j.reordered,
    });
  }

  return {
    baseScan: baseScanSummary,
    scans,
    joins,
    residualWhere: residualWhereAsts.map(formatExpr),
    aggregate: {
      enabled: isAggregate,
      groupBy: ast.groupBy ? ast.groupBy.map(formatExpr) : [],
      hasHaving: Boolean(ast.having),
    },
    distinct: ast.distinct,
    sort: {
      enabled: Boolean(ast.orderBy && ast.orderBy.length > 0),
      strategy: sortStrategy,
      indexOrderColumn,
      indexOrderDir,
      keys: ast.orderBy ? ast.orderBy.map((o) => (o.collation
        ? { expr: formatExpr(o.expr), dir: o.dir, collation: o.collation }
        : { expr: formatExpr(o.expr), dir: o.dir })) : [],
      limit: ast.limit,
      offset: ast.offset,
    },
  };
}
