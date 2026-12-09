// Yataverse SQL Logical & Physical Query Planner, AST LRU Cache,
// Zero-Allocation Expression Compiler, and Lazy Secondary Auto-Indexes.
//
// Decouples parsing/caching, predicate pushdown, cardinality-aware join planning,
// access-path selection (PK index / secondary hash / secondary range / table scan),
// and sort strategy planning (index-order / top-n-heap / full-sort) from execution.

import { compareCodeUnits, FORBIDDEN_OBJECT_KEYS } from './ontology.mts';

export const SQL_AST_CACHE_MAX_ENTRIES = 256;
export const MAX_SECONDARY_INDEXES_PER_TABLE = 16;
export const TOP_N_HEAP_MIN_ROWS = 16;

const NUMERIC_STRING_RE = /^-?\d+(\.\d+)?$/;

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

export function getCachedAst(sql, parseFn) {
  const key = sql.trim();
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
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return (a ? 1 : 0) - (b ? 1 : 0);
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
  let hasNumbers = false;
  let hasStrings = false;
  let hasNonCanonicalNumericStrings = false;
  const rows = table.rows;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const v = row[canonicalCol];
    if (v === null || v === undefined) continue;
    let key = v;
    if (typeof v === 'number') {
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
    let bucket = map.get(key);
    if (!bucket) {
      bucket = [row];
      map.set(key, bucket);
    } else {
      bucket.push(row);
    }
  }
  const index = {
    kind: 'hash',
    column: canonicalCol,
    map,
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
  if (expr.kind === 'binary') {
    return hasAggregate(expr.left, maxDepth, ErrorCtor, depth + 1)
      || hasAggregate(expr.right, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'unary' || expr.kind === 'not' || expr.kind === 'is_null') {
    return hasAggregate(expr.expr, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'call') return expr.args.some((a) => hasAggregate(a, maxDepth, ErrorCtor, depth + 1));
  if (expr.kind === 'in') {
    return hasAggregate(expr.expr, maxDepth, ErrorCtor, depth + 1)
      || expr.items.some((a) => hasAggregate(a, maxDepth, ErrorCtor, depth + 1));
  }
  if (expr.kind === 'like') {
    return hasAggregate(expr.expr, maxDepth, ErrorCtor, depth + 1)
      || hasAggregate(expr.pattern, maxDepth, ErrorCtor, depth + 1);
  }
  if (expr.kind === 'between') {
    return hasAggregate(expr.expr, maxDepth, ErrorCtor, depth + 1)
      || hasAggregate(expr.low, maxDepth, ErrorCtor, depth + 1)
      || hasAggregate(expr.high, maxDepth, ErrorCtor, depth + 1);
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
  if (expr.kind === 'literal') return { ok: true, value: expr.value };
  if (expr.kind === 'unary' && expr.op === '-') {
    const inner = extractConstant(expr.expr);
    if (!inner.ok) return { ok: false, value: null };
    if (inner.value === null || inner.value === undefined) return { ok: true, value: null };
    const n = -Number(inner.value);
    return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, value: null };
  }
  if (expr.kind === 'binary' && (expr.op === '+' || expr.op === '-' || expr.op === '*' || expr.op === '/')) {
    const l = extractConstant(expr.left);
    if (!l.ok) return { ok: false, value: null };
    const r = extractConstant(expr.right);
    if (!r.ok) return { ok: false, value: null };
    if (l.value === null || r.value === null) return { ok: true, value: null };
    const ln = Number(l.value);
    const rn = Number(r.value);
    if (!Number.isFinite(ln) || !Number.isFinite(rn)) return { ok: true, value: null };
    if (expr.op === '+') return { ok: true, value: ln + rn };
    if (expr.op === '-') return { ok: true, value: ln - rn };
    if (expr.op === '*') return { ok: true, value: ln * rn };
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
      return `${formatExpr(expr.expr)} ${expr.negated ? 'NOT ' : ''}LIKE ${formatExpr(expr.pattern)}`;
    case 'between':
      return `${formatExpr(expr.expr)} ${expr.negated ? 'NOT ' : ''}BETWEEN ${formatExpr(expr.low)} AND ${formatExpr(expr.high)}`;
    case 'call':
      return `${expr.fn}(${expr.args.map(formatExpr).join(', ')})`;
    case 'agg':
      return `${expr.fn}(${expr.distinct ? 'DISTINCT ' : ''}${formatExpr(expr.arg)})`;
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

/**
 * Collect referenced table slots for an AST expression.
 * Returns `{ slots: Set<number>, hasAmbiguous: boolean }`.
 */
function collectReferencedSlots(expr, scope, ErrorCtor, result = { slots: new Set(), hasAmbiguous: false }) {
  if (!expr) return result;
  switch (expr.kind) {
    case 'column': {
      if (expr.table) {
        const slot = scope.aliasToSlot.get(expr.table.toLowerCase());
        if (slot === undefined) throw new ErrorCtor('sql-unknown-table-alias', expr.table);
        result.slots.add(slot);
      } else {
        const colLower = expr.column.toLowerCase();
        const matches = [];
        for (let i = 0; i < scope.tables.length; i++) {
          if (scope.tables[i].columnMap.has(colLower)) matches.push(i);
        }
        if (matches.length === 1) result.slots.add(matches[0]);
        else if (matches.length > 1) {
          result.hasAmbiguous = true;
          for (const m of matches) result.slots.add(m);
        }
      }
      return result;
    }
    case 'binary':
      collectReferencedSlots(expr.left, scope, ErrorCtor, result);
      collectReferencedSlots(expr.right, scope, ErrorCtor, result);
      return result;
    case 'unary':
    case 'not':
    case 'is_null':
      return collectReferencedSlots(expr.expr, scope, ErrorCtor, result);
    case 'call':
      for (const a of expr.args) collectReferencedSlots(a, scope, ErrorCtor, result);
      return result;
    case 'agg':
      return collectReferencedSlots(expr.arg, scope, ErrorCtor, result);
    case 'in':
      collectReferencedSlots(expr.expr, scope, ErrorCtor, result);
      for (const item of expr.items) collectReferencedSlots(item, scope, ErrorCtor, result);
      return result;
    case 'like':
      collectReferencedSlots(expr.expr, scope, ErrorCtor, result);
      collectReferencedSlots(expr.pattern, scope, ErrorCtor, result);
      return result;
    case 'between':
      collectReferencedSlots(expr.expr, scope, ErrorCtor, result);
      collectReferencedSlots(expr.low, scope, ErrorCtor, result);
      collectReferencedSlots(expr.high, scope, ErrorCtor, result);
      return result;
    default:
      return result;
  }
}

// --- Zero-Allocation Expression Compiler ---

/**
 * Compile an AST expression so every column reference is resolved ONCE at plan time
 * to either a direct single-row property read (`col_single`), a fixed-slot tuple read (`col_slot`),
 * a constant null (`col_null`), a pre-resolved projected alias lookup (`col_projected`),
 * or a zero-alloc multi-candidate ambiguity check (`col_ambiguous`).
 *
 * When `singleTableSlot !== null`, compiles expressions targeting a single table's raw `Row`
 * (used for pushed table-scan predicates and single-table fast path).
 */
export function compileExpr(expr, scope, ErrorCtor, {
  singleTableSlot = null,
  projectedAliases = null,
  inlineAliasExprs = null,
} = {}) {
  if (!expr) return null;
  switch (expr.kind) {
    case 'literal':
    case 'star':
      return expr;
    case 'column': {
      if (expr.table) {
        const slot = scope.aliasToSlot.get(expr.table.toLowerCase());
        if (slot === undefined) throw new ErrorCtor('sql-unknown-table-alias', expr.table);
        const canonical = scope.tables[slot].columnMap.get(expr.column.toLowerCase()) ?? null;
        if (!canonical) return { kind: 'col_null' };
        if (singleTableSlot !== null) {
          return { kind: 'col_single', key: canonical };
        }
        return { kind: 'col_slot', slot, key: canonical };
      }

      // Unqualified column: check projected alias (e.g. ORDER BY total DESC)
      if (inlineAliasExprs && inlineAliasExprs.has(expr.column)) {
        return inlineAliasExprs.get(expr.column);
      }

      const colLower = expr.column.toLowerCase();
      let resolvedBase;
      if (singleTableSlot !== null) {
        const canonical = scope.tables[singleTableSlot].columnMap.get(colLower) ?? null;
        resolvedBase = canonical ? { kind: 'col_single', key: canonical } : { kind: 'col_null' };
      } else {
        const candidates = [];
        for (let i = 0; i < scope.tables.length; i++) {
          const canonical = scope.tables[i].columnMap.get(colLower);
          if (canonical) candidates.push({ slot: i, key: canonical });
        }
        if (candidates.length === 0) {
          resolvedBase = { kind: 'col_null' };
        } else if (candidates.length === 1) {
          resolvedBase = { kind: 'col_slot', slot: candidates[0].slot, key: candidates[0].key };
        } else {
          resolvedBase = { kind: 'col_ambiguous', column: expr.column, candidates };
        }
      }

      if (projectedAliases && projectedAliases.has(expr.column)) {
        return { kind: 'col_projected', name: expr.column, fallback: resolvedBase };
      }
      return resolvedBase;
    }
    case 'unary':
      return {
        kind: 'unary',
        op: expr.op,
        expr: compileExpr(expr.expr, scope, ErrorCtor, { singleTableSlot, projectedAliases, inlineAliasExprs }),
      };
    case 'not':
      return {
        kind: 'not',
        expr: compileExpr(expr.expr, scope, ErrorCtor, { singleTableSlot, projectedAliases, inlineAliasExprs }),
      };
    case 'is_null':
      return {
        kind: 'is_null',
        negated: expr.negated,
        expr: compileExpr(expr.expr, scope, ErrorCtor, { singleTableSlot, projectedAliases, inlineAliasExprs }),
      };
    case 'in': {
      const compiledExpr = compileExpr(expr.expr, scope, ErrorCtor, { singleTableSlot, projectedAliases, inlineAliasExprs });
      const compiledItems = expr.items.map((it) => compileExpr(it, scope, ErrorCtor, { singleTableSlot, projectedAliases, inlineAliasExprs }));
      // Pre-extract constant IN list into a fast Set when all items are homogeneous constants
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
      if (allConst && !constHasNull && constType !== 'mixed' && constType !== null && constVals.length >= 2) {
        constSet = new Set(constVals);
      }
      return {
        kind: 'in',
        negated: expr.negated,
        expr: compiledExpr,
        items: compiledItems,
        constSet,
        constType,
      };
    }
    case 'like':
      return {
        kind: 'like',
        negated: expr.negated,
        expr: compileExpr(expr.expr, scope, ErrorCtor, { singleTableSlot, projectedAliases, inlineAliasExprs }),
        pattern: compileExpr(expr.pattern, scope, ErrorCtor, { singleTableSlot, projectedAliases, inlineAliasExprs }),
      };
    case 'between':
      return {
        kind: 'between',
        negated: expr.negated,
        expr: compileExpr(expr.expr, scope, ErrorCtor, { singleTableSlot, projectedAliases, inlineAliasExprs }),
        low: compileExpr(expr.low, scope, ErrorCtor, { singleTableSlot, projectedAliases, inlineAliasExprs }),
        high: compileExpr(expr.high, scope, ErrorCtor, { singleTableSlot, projectedAliases, inlineAliasExprs }),
      };
    case 'call':
      return {
        kind: 'call',
        fn: expr.fn,
        args: expr.args.map((a) => compileExpr(a, scope, ErrorCtor, { singleTableSlot, projectedAliases, inlineAliasExprs })),
      };
    case 'agg':
      return {
        kind: 'agg',
        fn: expr.fn,
        distinct: expr.distinct,
        arg: compileExpr(expr.arg, scope, ErrorCtor, { singleTableSlot, projectedAliases: null, inlineAliasExprs: null }),
      };
    case 'binary':
      return {
        kind: 'binary',
        op: expr.op,
        left: compileExpr(expr.left, scope, ErrorCtor, { singleTableSlot, projectedAliases, inlineAliasExprs }),
        right: compileExpr(expr.right, scope, ErrorCtor, { singleTableSlot, projectedAliases, inlineAliasExprs }),
      };
    default:
      return expr;
  }
}

// --- Sargable Predicate Analysis & Access Path Planning ---

function resolveSingleTableColumn(expr, tableEntry, aliasLower) {
  if (!expr || expr.kind !== 'column') return null;
  if (expr.table && expr.table.toLowerCase() !== aliasLower) return null;
  const canonical = tableEntry.columnMap.get(expr.column.toLowerCase()) ?? null;
  return canonical;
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

  for (let i = 0; i < pushedAstPreds.length; i++) {
    const pred = pushedAstPreds[i];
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
          if (c.ok) {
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
          if (!c.ok) { allConst = false; break; }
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
        if (lo.ok && hi.ok) {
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

  // Compile all pushed predicates for single-table row evaluation
  const compiledPushed = pushedAstPreds.map((p) => compileExpr(p, scope, ErrorCtor, { singleTableSlot: slot }));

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

      if (lOnlyLeft && rOnlyRight) {
        const rightColumn = resolveSingleTableColumn(p.right, rightEntry, rightEntry.aliasLower);
        equiKeys.push({
          leftAst: p.left,
          rightAst: p.right,
          leftCompiled: compileExpr(p.left, scope, ErrorCtor),
          rightCompiled: compileExpr(p.right, scope, ErrorCtor, { singleTableSlot: rightSlot }),
          rightColumn,
        });
        continue;
      }
      if (rOnlyLeft && lOnlyRight) {
        const rightColumn = resolveSingleTableColumn(p.left, rightEntry, rightEntry.aliasLower);
        equiKeys.push({
          leftAst: p.right,
          rightAst: p.left,
          leftCompiled: compileExpr(p.right, scope, ErrorCtor),
          rightCompiled: compileExpr(p.left, scope, ErrorCtor, { singleTableSlot: rightSlot }),
          rightColumn,
        });
        continue;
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
  return `col_${index + 1}`;
}

// --- Main Logical & Physical Query Plan Compiler ---

export function compileQueryPlan(snapshot, ast, ErrorCtor) {
  const loadTable = (tableName) => {
    const t = snapshot.tables.get(tableName.toLowerCase());
    if (!t) {
      throw new ErrorCtor(
        'sql-unknown-table',
        `${tableName} (available: ${[...snapshot.tables.keys()].join(', ')})`,
      );
    }
    return t;
  };

  // 1. Resolve FROM + JOIN tables into fixed slots 0..K-1
  const tables = [];
  const aliasToSlot = new Map();

  const registerTable = (tableName, alias, joinKind) => {
    const aliasLower = alias.toLowerCase();
    if (aliasToSlot.has(aliasLower)) {
      throw new ErrorCtor('sql-duplicate-table-alias', alias);
    }
    const table = loadTable(tableName);
    const slot = tables.length;
    const entry = {
      slot,
      tableName,
      alias,
      aliasLower,
      joinKind, // 'base' | 'inner' | 'left'
      table,
      columnMap: ensureColumnMap(table),
    };
    tables.push(entry);
    aliasToSlot.set(aliasLower, slot);
    return entry;
  };

  registerTable(ast.from.table, ast.from.alias, 'base');
  for (let i = 0; i < ast.joins.length; i++) {
    registerTable(ast.joins[i].table, ast.joins[i].alias, ast.joins[i].kind);
  }

  const scope = {
    tables,
    aliasToSlot,
    isSingleTable: tables.length === 1,
  };

  // Identify leading contiguous INNER JOIN prefix (slot 0 .. innerPrefixEnd inclusive)
  let innerPrefixEnd = 0;
  while (innerPrefixEnd + 1 < tables.length && tables[innerPrefixEnd + 1].joinKind === 'inner') {
    innerPrefixEnd += 1;
  }

  // Nullable slots: right side of any LEFT JOIN
  const nullableSlots = new Set();
  for (let s = 1; s < tables.length; s++) {
    if (tables[s].joinKind === 'left') nullableSlots.add(s);
  }

  // 2. Predicate Pushdown: split WHERE into top-level AND conjuncts
  const pushedPredsBySlot = Array.from({ length: tables.length }, () => []);
  const innerPrefixPredPool = [];
  const residualWhereAsts = [];

  const whereConjuncts = splitConjuncts(ast.where);
  for (let i = 0; i < whereConjuncts.length; i++) {
    const pred = whereConjuncts[i];
    const ref = collectReferencedSlots(pred, scope, ErrorCtor);
    if (!ref.hasAmbiguous && ref.slots.size === 1) {
      const targetSlot = ref.slots.values().next().value;
      // NEVER push WHERE predicates onto a LEFT JOIN's right table (preserves ANSI NULL rows)
      if (!nullableSlots.has(targetSlot)) {
        pushedPredsBySlot[targetSlot].push(pred);
        continue;
      }
    }
    // Multi-table equi-join predicates inside the leading INNER JOIN prefix can assist join planning
    if (
      !ref.hasAmbiguous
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
      const ref = collectReferencedSlots(pred, scope, ErrorCtor);
      if (!ref.hasAmbiguous && ref.slots.size === 1) {
        const targetSlot = ref.slots.values().next().value;
        if (targetSlot <= innerPrefixEnd) {
          pushedPredsBySlot[targetSlot].push(pred);
          continue;
        }
      }
      innerPrefixPredPool.push(pred);
    }
  }

  // Subsequent joins (starting at first LEFT JOIN): preserve exact order & ANSI LEFT JOIN semantics
  const postPrefixJoinOnConjuncts = new Map(); // slot -> remaining ON conjuncts
  for (let j = innerPrefixEnd; j < ast.joins.length; j++) {
    const rightSlot = j + 1;
    const joinKind = ast.joins[j].kind;
    const onConjuncts = splitConjuncts(ast.joins[j].on);
    const keptOn = [];
    for (let k = 0; k < onConjuncts.length; k++) {
      const pred = onConjuncts[k];
      const ref = collectReferencedSlots(pred, scope, ErrorCtor);
      // Push single-table ON predicates referencing ONLY rightSlot onto rightSlot's scan!
      // NEVER push left-side ON predicates of a LEFT JOIN onto left tables!
      if (!ref.hasAmbiguous && ref.slots.size === 1 && ref.slots.has(rightSlot)) {
        pushedPredsBySlot[rightSlot].push(pred);
      } else if (joinKind === 'inner' && !ref.hasAmbiguous && ref.slots.size === 1 && !nullableSlots.has(ref.slots.values().next().value)) {
        // An INNER JOIN after a LEFT JOIN: only push rightSlot above; keep anything touching earlier tables in ON
        keptOn.push(pred);
      } else {
        keptOn.push(pred);
      }
    }
    postPrefixJoinOnConjuncts.set(rightSlot, keptOn);
  }

  // 4. Plan AccessPath for every table
  const scanBySlot = tables.map((entry, s) => planTableAccessPath(entry, pushedPredsBySlot[s], scope, ErrorCtor));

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

  // Add post-prefix joins (LEFT JOINs and any joins after them) in exact original order
  const placedSoFar = new Set();
  for (let s = 0; s <= innerPrefixEnd; s++) placedSoFar.add(s);
  for (let j = innerPrefixEnd; j < ast.joins.length; j++) {
    const rightSlot = j + 1;
    const onPreds = postPrefixJoinOnConjuncts.get(rightSlot) ?? [];
    const { equiKeys, residualAsts, residualCompiled } = extractEquiKeysAndResidual(
      onPreds,
      placedSoFar,
      rightSlot,
      scope,
      ErrorCtor,
    );
    joinSteps.push({
      kind: ast.joins[j].kind,
      rightSlot,
      rightScan: scanBySlot[rightSlot],
      equiKeys,
      residualOnAsts: residualAsts,
      residualOnCompiled: residualCompiled,
      strategy: equiKeys.length > 0 ? 'hash-join' : 'nested-loop',
      reordered: false,
    });
    placedSoFar.add(rightSlot);
  }

  // 6. Compile residual WHERE, SELECT, GROUP BY, HAVING, ORDER BY
  const singleSlotArg = scope.isSingleTable ? 0 : null;
  const residualWhereCompiled = residualWhereAsts.map((p) =>
    compileExpr(p, scope, ErrorCtor, { singleTableSlot: singleSlotArg }));

  const isAggregate = Boolean(ast.groupBy)
    || ast.select.some((s) => hasAggregate(s.expr, 64, ErrorCtor))
    || hasAggregate(ast.having, 64, ErrorCtor);

  const hasStarSelect = ast.select.some((s) => s.expr.kind === 'star');
  if (isAggregate && hasStarSelect) {
    throw new ErrorCtor('sql-syntax-error', 'SELECT * cannot be combined with GROUP BY / aggregates');
  }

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
    return {
      isStar: false,
      colName,
      alias: item.alias,
      expr: compileExpr(item.expr, scope, ErrorCtor, { singleTableSlot: singleSlotArg }),
      rawExpr: item.expr,
    };
  });

  // Track projected column names for ORDER BY alias resolution
  const projectedAliases = new Set();
  const inlineAliasExprs = new Map();
  for (let i = 0; i < compiledSelect.length; i++) {
    const item = compiledSelect[i];
    if (!item.isStar) {
      projectedAliases.add(item.colName);
      inlineAliasExprs.set(item.colName, item.expr);
    }
  }

  const compiledGroupBy = ast.groupBy
    ? ast.groupBy.map((g) => compileExpr(g, scope, ErrorCtor, { singleTableSlot: singleSlotArg }))
    : null;

  const compiledHaving = ast.having
    ? compileExpr(ast.having, scope, ErrorCtor, { singleTableSlot: singleSlotArg })
    : null;

  // Can we sort/Top-N BEFORE projecting?
  // Yes when !isAggregate && !ast.distinct && orderBy exists!
  // We resolve SELECT aliases in ORDER BY to their underlying compiled SELECT expressions.
  const canSortBeforeProject = Boolean(!isAggregate && !ast.distinct && ast.orderBy && ast.orderBy.length > 0);

  const compiledOrderBy = ast.orderBy
    ? ast.orderBy.map((spec) => ({
      dir: spec.dir,
      rawExpr: spec.expr,
      expr: compileExpr(spec.expr, scope, ErrorCtor, {
        singleTableSlot: singleSlotArg,
        projectedAliases: canSortBeforeProject ? null : projectedAliases,
        inlineAliasExprs: canSortBeforeProject ? inlineAliasExprs : null,
      }),
    }))
    : null;

  // 7. Determine SortPlan & Index-Order eligibility
  const baseScan = scanBySlot[baseSlot];
  let sortStrategy = 'none';
  let indexOrderColumn = null;
  let indexOrderDir = null;

  if (compiledOrderBy && compiledOrderBy.length > 0) {
    // Check index-order scan eligibility:
    // Single-table, unfiltered, non-aggregate, non-distinct, single-column ORDER BY with LIMIT,
    // and an EXISTING homogeneous sorted range index on that column.
    if (
      scope.isSingleTable
      && !isAggregate
      && !ast.distinct
      && baseScan.pushedAstPreds.length === 0
      && residualWhereCompiled.length === 0
      && compiledOrderBy.length === 1
      && ast.limit !== null
    ) {
      const ordExpr = compiledOrderBy[0].expr;
      if (ordExpr.kind === 'col_single') {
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
    sortStrategy,
    indexOrderColumn,
    indexOrderDir,
  });

  return {
    ast,
    scope,
    isSingleTable: scope.isSingleTable,
    slotCount: tables.length,
    baseSlot,
    baseScan,
    scanBySlot,
    joins: joinSteps,
    residualWhere: residualWhereCompiled,
    isAggregate,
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

    let probeMode = 'nested-loop';
    if (j.strategy === 'hash-join') {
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
      else if (j.kind === 'left') probeMode = 'build-right';
      else probeMode = j.rightScan.estimatedRows <= baseScan.estimatedRows ? 'build-right' : 'build-left';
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
      keys: ast.orderBy ? ast.orderBy.map((o) => ({ expr: formatExpr(o.expr), dir: o.dir })) : [],
      limit: ast.limit,
      offset: ast.offset,
    },
  };
}
