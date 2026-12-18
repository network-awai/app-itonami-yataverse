// Bounded, read-only, basis-pinned Palantir Foundry / Spark SQL parser, planner, and evaluator
// over an OntologySnapshot.
//
// Supported Palantir Ontology SQL features:
//   - Optional single leading DECLARE (scalar & Palantir Object Set variables)
//   - Backtick-quoted identifiers, bare or quoted Ontology table RIDs, and `@var` table references
//   - Non-recursive CTEs (WITH ... AS (...))
//   - Derived tables, inline VALUES, and scalar / IN / EXISTS subqueries
//   - Set operations (UNION, UNION ALL, INTERSECT, EXCEPT)
//   - INNER, outer, LEFT SEMI, LEFT ANTI, and CROSS JOINs with equi-hash join planning
//   - Window functions (ROW_NUMBER, RANK, DENSE_RANK, NTILE, LAG, LEAD, FIRST_VALUE, LAST_VALUE, windowed aggregates)
//   - CASE, CAST / TRY_CAST, %, boolean projections, 3-valued NULL semantics, LIKE ESCAPE / ILIKE / RLIKE
//   - Struct dot-field traversal (meta.level, e.meta.level) and array indexing (tags[0])
//   - Spark SQL standard function library (aggregation, string, date/time, math, array)
//   - Palantir dialect mode (SELECT * declared properties, OFFSET+LIMIT<=10000, mixed-table refusal)
//   - Branching, Scenarios, Derived Properties, and reusable Ontology SQL Functions
//   - Wave 2 optimizer speedups (pk-index, secondary-hash/range-index, hash-join, predicate pushdown, top-n-heap, EXPLAIN)
//
// Refuses: INSERT, UPDATE, DELETE, DROP, ALTER, CREATE, TRUNCATE, REPLACE, MERGE,
// GRANT, REVOKE, PRAGMA, ATTACH, EXEC, SET, recursive CTEs, multiple statements,
// non-leading or duplicate DECLARE, unallowlisted functions, deep nesting, prototype-polluting
// identifiers, caller limit escalation, timeouts, and scans/results exceeding bounds.

import { commonSqlType, containsSqlInt64, containsSqlMap, containsSqlTimestamp, encodeSqlBinary, expressionSqlType, listElementType, MAX_ARROW_NESTING, nativeSqlType, validStructFieldNames, type SqlArrowType } from './ontology-sql-types.mts';
import { parseSqlCalendar, parseSqlTimestamp, sqlCalendarText, SqlTimestamp } from './ontology-sql-datetime.mts';
import { datasetSqlTableKey, isDatasetBranch, isDatasetPath, isDatasetRid, isDatasetTransactionRid,
  type DatasetSqlReference } from './foundry-dataset-reference.mts';
import { lookupSqlMapKey, readTypedSqlValue, SqlMap } from './ontology-sql-map.mts';
import { collationLanguageTag, compareCollated, specCollator, SQL_COLLATION_ERROR } from './ontology-sql-collation.mts';
import { castComparisonValue, castInlineValue, commonInlineType, comparisonPlan } from './ontology-sql-values.mts';
import {
  calculateDecimal, calculateDecimalAggregate, castDecimal, decimalFromLiteral, decimalFromText,
  decimalType, isDecimalType, numericLiteralText, sparkFloatingLiteral, SqlDecimal,
} from './ontology-sql-decimal.mts';
import { fitsInt64, int64ToJson, parseInt64, stringifySqlJson } from './ontology-sql-int64.mts';
import {
  buildVisibilityFilter,
  resolveBoundedLimits,
  clampLimit,
  FORBIDDEN_OBJECT_KEYS,
  SYNTHETIC_PROVENANCE_COLUMNS,
  ROW_AUTO_ID,
  registerDerivedPropertyEvaluator,
  applyOverlayToTables,
  findOntologyBranch, firstOntologyFallbackBranch,
} from './ontology.mts';
import {
  getCachedAst,
  clearSqlAstCache,
  getSqlAstCacheStats,
  compareValues,
  compileExpr,
  compileQueryPlan,
  getOrBuildHashIndex,
  getExistingHashIndex,
  probeHashIndex,
  getOrBuildRangeIndex,
  getExistingRangeIndex,
  probeRangeIndex,
  TOP_N_HEAP_MIN_ROWS,
  extractConstant,
} from './ontology-sql-planner.mts';
import {
  AGGREGATE_FUNC_NAMES,
  WINDOW_ONLY_FUNC_NAMES,
  WINDOW_AGGREGATE_FUNC_NAMES,
  WINDOW_DEVIATIONS,
  windowDeviation,
  GENERATOR_FUNC_NAMES,
  SCALAR_FUNC_NAMES,
  CAST_TYPE_NAMES,
  likeMatch,
  compileBoundedRegex,
  castValue,
  extractDateField,
  evalScalarFunction,
  evalExtendedAggregate,
  valueDedupeKey,
} from './ontology-sql-functions.mts';

export { clearSqlAstCache, getSqlAstCacheStats };

export const DEFAULT_SQL_LIMITS = Object.freeze({
  maxQueryBytes: 32 * 1024,
  maxScanRows: 50_000,
  maxResultRows: 10_000,
  maxOutputBytes: 8 * 1024 * 1024,
  timeoutMs: 20_000,
});

export const PALANTIR_MAX_RESULT_ROWS = 10_000;

const CALLER_SQL_LIMIT_KEYS = Object.freeze(['maxScanRows', 'maxResultRows', 'maxOutputBytes', 'timeoutMs']);
const MAX_AST_DEPTH = 64;
const EMPTY_ROW = Object.freeze({});
const NUMERIC_STRING_RE = /^-?\d+(\.\d+)?$/;
const VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ONTOLOGY_TABLE_RID = /ri\.ontology\.[a-z0-9_-]*\.(object-type|relation|link-type|interface|interface-type)\.[a-z0-9_-]+(?:\.[a-z0-9_-]+)*/iy;

function ontologyTableRid(text: string, start: number) {
  ONTOLOGY_TABLE_RID.lastIndex = start;
  return ONTOLOGY_TABLE_RID.exec(text);
}

export function isOntologySqlObjectTypeRid(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const rid = ontologyTableRid(value, 0);
  return rid !== null && rid[0] === value && rid[1].toLowerCase() === 'object-type';
}

const DUAL_TABLE = Object.freeze({
  name: '__dual',
  rows: Object.freeze([Object.freeze({})]),
  pkColumn: null,
  pkIndex: null,
  columnMap: new Map(),
  tableKind: 'virtual',
  isVirtual: true,
});

const WRITE_OR_DDL_KEYWORDS = new Set([
  'INSERT', 'UPDATE', 'DELETE', 'DROP', 'ALTER', 'CREATE', 'TRUNCATE', 'REPLACE',
  'MERGE', 'GRANT', 'REVOKE', 'EXEC', 'EXECUTE', 'ATTACH', 'DETACH', 'PRAGMA',
  'COPY', 'CALL', 'VACUUM', 'REINDEX', 'BEGIN', 'COMMIT', 'ROLLBACK', 'SAVEPOINT',
]);

const ONTOLOGY_SINGLE_INPUT_AGGREGATES = new Set([
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'STDDEV', 'STDDEV_SAMP', 'STDDEV_POP',
]);
const PALANTIR_FIXED_ARITY = new Map([
  ['ABS', 1], ['CEIL', 1], ['CEILING', 1], ['FLOOR', 1], ['SQRT', 1], ['POWER', 2],
  ['MOD', 2], ['NULLIF', 2], ['IF', 3],
  ['LOWER', 1], ['UPPER', 1], ['LENGTH', 1], ['CHAR_LENGTH', 1], ['CHARACTER_LENGTH', 1],
  ['CONTAINS', 2], ['STARTSWITH', 2], ['REGEXP_REPLACE', 3],
  ['ARRAY_CONTAINS', 2],
]);
const CALENDAR_ARITY = new Map([
  ['CURRENT_TIMESTAMP', 0], ['CURRENT_DATE', 0],
  ['YEAR', 1], ['MONTH', 1], ['DAY', 1], ['QUARTER', 1],
  ['DATE_ADD', 2], ['DATE_SUB', 2], ['DATE_DIFF', 2], ['DATEDIFF', 2], ['DATE_FORMAT', 2],
]);
const WINDOW_NULL_MODE_FUNCTIONS = new Set(['LAG', 'LEAD', 'FIRST_VALUE', 'LAST_VALUE', 'NTH_VALUE']);

const UNSUPPORTED_CLAUSE_KEYWORDS = new Set([
  'INTO', 'FOR', 'FETCH', 'SET', 'PIVOT', 'UNPIVOT', 'LATERAL',
]);

const DECLARE_SCALAR_TYPES = new Set([
  ...CAST_TYPE_NAMES,
  'SHORT', 'BYTE', 'BINARY',
]);

export class SqlError extends Error {
  readonly parameters?: Record<string, unknown>;

  constructor(code, detail, parameters?: Record<string, unknown>) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'SqlError';
    this.code = code;
    this.detail = detail ?? null;
    this.parameters = parameters;
  }
}

const bad = (code, detail, parameters?: Record<string, unknown>) => { throw new SqlError(code, detail, parameters); };

function assertSafeSqlIdent(name) {
  if (typeof name !== 'string' || !name || FORBIDDEN_OBJECT_KEYS.has(name)) {
    bad('sql-forbidden-identifier', String(name));
  }
  return name;
}

// --- Tokenizer ---

// Decode only while consuming a regular Spark literal. A decoded quote or
// backslash is data, never a new delimiter or the start of another escape.
function readSparkEscape(sql: string, start: number): [string, number] {
  const ch = sql[start];
  if (ch === 'u' || ch === 'U') {
    const width = ch === 'u' ? 4 : 8;
    const digits = sql.slice(start + 1, start + 1 + width);
    if (digits.length === width && /^[0-9a-f]+$/i.test(digits)) {
      const code = parseInt(digits, 16);
      if (code > 0x10ffff) bad('sql-syntax-error', 'invalid Unicode code point');
      return [String.fromCodePoint(code), start + 1 + width];
    }
  }
  const octal = sql.slice(start, start + 3);
  if (/^[01][0-7]{2}$/.test(octal)) return [String.fromCharCode(parseInt(octal, 8)), start + 3];
  switch (ch) {
    case '0': return ['\0', start + 1];
    case 'b': return ['\b', start + 1];
    case 'n': return ['\n', start + 1];
    case 'r': return ['\r', start + 1];
    case 't': return ['\t', start + 1];
    case 'Z': return ['\x1a', start + 1];
    case '%':
    case '_': return ['\\' + ch, start + 1];
    default: return [ch, start + 1];
  }
}

function tokenize(sql, dialect) {
  const tokens = [];
  const sparkSuffix = /(?:BD|[LSYDF])(?![a-z0-9_])/iy;
  let positionalParameter = 0;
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
    const rawString = dialect === 'palantir' && (ch === 'r' || ch === 'R')
      && (sql[i + 1] === "'" || sql[i + 1] === '"');
    if (ch === "'" || ch === '"' || rawString) {
      if (rawString) i += 1;
      const quote = sql[i++];
      let val = '';
      let closed = false;
      while (i < n) {
        if (sql[i] === quote) {
          if (!rawString && sql[i + 1] === quote) { val += quote; i += 2; continue; }
          i += 1; closed = true; break;
        }
        if (!rawString && dialect === 'palantir' && sql[i] === '\\' && i + 1 < n) {
          const [decoded, end] = readSparkEscape(sql, i + 1);
          val += decoded;
          i = end;
        } else {
          val += sql[i++];
        }
      }
      if (!closed) bad('sql-syntax-error', 'unterminated string literal');
      if (ch === '"') {
        // Keep the delimiter for the parser. Relation names and explicit
        // aliases use parseIdent, even when expressions use Spark literals.
        if (!val && dialect !== 'palantir') bad('sql-syntax-error', 'invalid quoted identifier');
        tokens.push({ type: 'ident', value: val, quoted: true, quoteStyle: '"' });
      } else {
        tokens.push({ type: 'string', value: val });
      }
      continue;
    }
    const quotedMarker = dialect === 'palantir' && ch === ':' && sql[i + 1] === '`';
    if (ch === '`' || quotedMarker) {
      if (quotedMarker) i += 1;
      let val = '';
      i += 1;
      let closed = false;
      while (i < n) {
        if (sql[i] === '`') {
          if (sql[i + 1] === '`') { val += '`'; i += 2; continue; }
          i += 1; closed = true; break;
        }
        val += sql[i++];
      }
      if (!closed || !val) bad('sql-syntax-error', 'invalid backtick-quoted identifier');
      if (quotedMarker) {
        tokens.push({ type: 'var', value: assertSafeSqlIdent(val), marker: 'named', quoted: true });
      } else {
        tokens.push({ type: 'ident', value: val, quoted: true, quoteStyle: '`' });
      }
      continue;
    }
    if (ch === '?') {
      tokens.push({ type: 'var', value: `\0${positionalParameter++}`, marker: dialect === 'palantir' ? 'positional' : undefined });
      i += 1;
      continue;
    }
    if (ch === '@' || (ch === ':' && /[a-zA-Z_]/.test(sql[i + 1] ?? ''))) {
      const start = i + 1;
      i += 1;
      if (i >= n || !/[a-zA-Z_]/.test(sql[i])) {
        bad('sql-syntax-error', `invalid variable name at position ${start - 1}`);
      }
      while (i < n && /[a-zA-Z0-9_]/.test(sql[i])) i += 1;
      const name = sql.slice(start, i);
      if (!VAR_NAME_RE.test(name)) bad('sql-syntax-error', `invalid variable name "@${name}"`);
      assertSafeSqlIdent(name);
      const marker = dialect === 'palantir' && ch === ':' ? 'named' : undefined;
      tokens.push({ type: 'var', value: name, marker });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(sql[i + 1] ?? ''))) {
      const start = i;
      let sawDot = false;
      while (i < n && (/[0-9]/.test(sql[i]) || (!sawDot && sql[i] === '.'))) {
        if (sql[i] === '.') sawDot = true;
        i += 1;
      }
      if (i < n && (sql[i] === 'e' || sql[i] === 'E')) {
        const expStart = i;
        i += 1;
        if (i < n && (sql[i] === '+' || sql[i] === '-')) i += 1;
        if (i < n && /[0-9]/.test(sql[i])) {
          while (i < n && /[0-9]/.test(sql[i])) i += 1;
        } else {
          i = expStart;
        }
      }
      const raw = sql.slice(start, i);
      const num = Number(raw);
      sparkSuffix.lastIndex = i;
      const suffix = dialect === 'palantir' ? sparkSuffix.exec(sql)?.[0].toUpperCase() : undefined;
      if (suffix) i += suffix.length;
      if (!Number.isFinite(num) && dialect !== 'palantir') bad('sql-syntax-error', `bad number ${raw}`);
      const arrowType = /^[0-9]+$/.test(raw) && Number.isSafeInteger(num)
        ? num <= 0x7fffffff ? 'Int32' : 'Int64'
        : /e/i.test(raw) ? 'Float64' : undefined;
      tokens.push({ type: suffix ? 'typed_number' : 'number', value: num, raw, arrowType, suffix });
      continue;
    }
    if (dialect === 'palantir' && sql.startsWith('<=>', i)) {
      tokens.push({ type: 'op', value: '<=>' });
      i += 3;
      continue;
    }
    const two = sql.slice(i, i + 2);
    if (two === '!=' || two === '<>' || two === '<=' || two === '>=' || two === '==' || two === '||' || two === '::') {
      const norm = two === '<>' ? '!=' : (two === '==' ? '=' : two);
      tokens.push({ type: 'op', value: norm });
      i += 2;
      continue;
    }
    if ('=<>+-*/%()[],.;'.includes(ch) || (dialect === 'palantir' && ch === ':')) {
      tokens.push({ type: 'punc', value: ch });
      i += 1;
      continue;
    }
    if (ch === 'r' || ch === 'R') {
      const rid = ontologyTableRid(sql, i);
      if (rid) {
        tokens.push({ type: 'rid', value: rid[0] });
        i += rid[0].length;
        continue;
      }
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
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
  'INTERSECT', 'EXCEPT', 'INTO', 'SET', 'VALUES', 'EXPLAIN', 'DECLARE', 'WITH',
  'WHEN', 'THEN', 'ELSE', 'END', 'OVER', 'PARTITION', 'ROWS', 'RANGE', 'BETWEEN',
  'AND', 'OR', 'NOT', 'IN', 'IS', 'LIKE', 'ILIKE', 'RLIKE', 'REGEXP', 'ESCAPE',
  'NULLS', 'FIRST', 'LAST', 'FOR', 'FETCH', 'SELECT',
]);

function sparkNumericLiteral(token, negative = false) {
  const raw = (negative ? '-' : '') + token.raw;
  const suffix = token.suffix;
  const fail = () => bad('sql-syntax-error', `numeric literal ${raw}${suffix ?? ''} is outside its SQL type`);
  if (suffix === 'F' || suffix === 'D' || (!suffix && /e/i.test(raw))) {
    const value = sparkFloatingLiteral(raw, suffix === 'F');
    if (value === undefined) fail();
    return { kind: 'literal', raw, value, arrowType: suffix === 'F' ? 'Float32' : 'Float64' };
  }

  const integral = /^-?\d+$/.test(raw);
  if (suffix && suffix !== 'BD') {
    const integer = integral ? parseInt64(raw) : undefined;
    if (integer === undefined) fail();
    if (suffix === 'L') return { kind: 'literal', raw, value: integer, arrowType: 'Int64' };
    const bound = suffix === 'Y' ? 128n : 32768n;
    if (integer < -bound || integer >= bound) fail();
    return { kind: 'literal', raw, value: Number(integer), arrowType: suffix === 'Y' ? 'Int8' : 'Int16' };
  }
  if (!suffix && integral) {
    const integer = parseInt64(raw);
    if (integer !== undefined) {
      return integer >= -2147483648n && integer <= 2147483647n
        ? { kind: 'literal', raw, value: Number(integer), arrowType: 'Int32' }
        : { kind: 'literal', raw, value: integer, arrowType: 'Int64' };
    }
  }
  const value = decimalFromText(raw);
  if (!value) fail();
  return { kind: 'literal', raw, value };
}

// Implemented extensions marked unsupported in the Ontology column of
// https://www.palantir.com/docs/foundry/sql-warehousing/sql-dialect
// This is a function restriction, not a filter on identifiers, literals or operators.
const ONTOLOGY_UNSUPPORTED_FUNCTIONS = new Set([
  'ELEMENT_AT', 'MAP', 'MAP_KEYS', 'MAP_VALUES', 'STRUCT',
  'HOUR', 'MINUTE', 'SECOND', 'DATE_TRUNC', 'TO_DATE', 'TO_TIMESTAMP', 'DAYOFMONTH',
  'LN', 'LOG10', 'POW', 'CONCAT_WS', 'INITCAP', 'LPAD', 'RPAD', 'LTRIM', 'RTRIM',
  'RIGHT', 'SPLIT', 'INSTR', 'NVL', 'IFNULL', 'REGEXP_LIKE', 'RLIKE',
  'VARIANCE', 'VAR_POP', 'VAR_SAMP', 'COLLECT_SET', 'COLLECT_LIST',
  'PERCENTILE', 'APPROX_PERCENTILE', 'NTILE',
  // Yataverse multilingual extensions (codex:ontology-sql-i18n); see docs/ontology-sql-i18n.md.
  'FORMAT_MESSAGE', 'LOCALE_FALLBACK_RANK', 'CANONICAL_LANGUAGE_TAG', 'VALID_AT',
]);
const I18N_ARITY = new Map([
  ['CANONICAL_LANGUAGE_TAG', [1, 1]], ['LOCALE_FALLBACK_RANK', [2, 3]], ['VALID_AT', [3, 3]],
]);

function parseSqlUncached(sql, dialect = 'yataverse', ontologyFunctions = false) {
  const tokens = tokenize(sql, dialect);
  let parameterStyle: string | undefined;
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

  // ORDER BY item COLLATE 'ja-JP' | COLLATE "ja-JP" | COLLATE ja-JP (codex:ontology-sql-collate).
  // Returns the canonical tag, or null without COLLATE. Foundry-strict Ontology SQL has no COLLATE.
  function parseCollateClause() {
    if (!isWord('COLLATE')) return null;
    next();
    if (ontologyFunctions) bad('sql-unsupported-construct', 'COLLATE is unsupported in Ontology SQL');
    const first = peek();
    let raw;
    if (first.type === 'string' || (first.type === 'ident' && first.quoted)) {
      next();
      raw = first.value;
    } else if (first.type === 'word') {
      raw = next().value;
      while (isPunc('-') && (peek(1).type === 'word' || peek(1).type === 'number')) {
        next();
        const part = next();
        raw += '-' + (part.type === 'number' ? part.raw : part.value);
      }
    } else {
      bad(SQL_COLLATION_ERROR, `COLLATE requires a language tag, got ${first.value ?? 'EOF'}`);
    }
    return collationLanguageTag(raw, bad);
  }

  function checkDepth(depth) {
    if (depth > MAX_AST_DEPTH) bad('sql-expression-too-deep', `exceeded max nesting depth ${MAX_AST_DEPTH}`);
  }

  function parseIdent(allowRid = false) {
    const t = peek();
    if (t.type === 'ident' || t.type === 'word' || (allowRid && t.type === 'rid')) { next(); return assertSafeSqlIdent(t.value); }
    bad('sql-syntax-error', `expected identifier, got ${t.value ?? 'EOF'}`);
  }

  function parseTableRefIdent() {
    const t = peek();
    if (t.type === 'var') {
      if (t.marker) bad('sql-syntax-error', 'SQL parameter markers cannot be used as table names');
      next();
      return assertSafeSqlIdent(`@${t.value}`);
    }
    return parseIdent(true);
  }

  function parseOptionalAlias() {
    if (eatWord('AS')) return parseIdent();
    const t = peek();
    if (t.type === 'ident') { next(); return assertSafeSqlIdent(t.value); }
    if (dialect === 'palantir' && isWord('WINDOW') && isIdentifier(1) && isWord('AS', 2)) return null;
    if (t.type === 'word' && !RESERVED_ALIAS.has(t.upper)) { next(); return assertSafeSqlIdent(t.value); }
    return null;
  }

  function parseTypeSpec(depth = 0, afterField = false) {
    // With no space after the colon, the tokenizer emits one named-marker token.
    const compact = afterField && peek().marker === 'named' && !peek().quoted;
    if (afterField && !compact) expectPunc(':');
    const t = peek();
    if (!compact && t.type !== 'word') bad('sql-syntax-error', `expected type name, got ${t.value ?? 'EOF'}`);
    const typeName = compact ? t.value.toUpperCase() : t.upper;
    if (ontologyFunctions && (typeName === 'MAP' || typeName === 'BINARY')) {
      bad('sql-unsupported-type', typeName + ' is unsupported in Ontology SQL');
    }
    if (dialect === 'palantir' && typeName === 'STRUCT') {
      if (depth >= MAX_ARROW_NESTING) bad('sql-expression-too-deep', 'struct nesting exceeds the supported limit');
      next();
      expectPunc('<');
      const names: string[] = [];
      const fields: string[] = [];
      do {
        const name = parseIdent();
        names.push(name);
        const type = parseTypeSpec(depth + 1, true);
        fields.push('`' + name.replaceAll('`', '``') + '`:' + type);
      } while (isPunc(',') && next());
      expectPunc('>');
      if (!validStructFieldNames(names)) bad('sql-syntax-error', 'invalid or duplicate struct field name');
      return 'STRUCT<' + fields.join(',') + '>';
    }
    if (typeName === 'ARRAY' || typeName === 'MAP') {
      if (depth >= MAX_ARROW_NESTING) bad('sql-expression-too-deep', 'collection type nesting exceeds the supported limit');
      next();
      expectPunc('<');
      const element = parseTypeSpec(depth + 1);
      if (typeName === 'MAP') {
        expectPunc(',');
        const valueType = parseTypeSpec(depth + 1);
        expectPunc('>');
        return `MAP<${element},${valueType}>`;
      }
      expectPunc('>');
      return `ARRAY<${element}>`;
    }
    if (!DECLARE_SCALAR_TYPES.has(typeName)) {
      bad('sql-unsupported-type', `unsupported SQL type "${t.value}"`);
    }
    next();
    if (typeName === 'DECIMAL' || typeName === 'NUMERIC') {
      let precision = 10;
      let scale = 0;
      const readInteger = () => {
        const token = next();
        if (token.type !== 'number' || !/^\d+$/.test(token.raw)) bad('sql-syntax-error', 'expected an integer in DECIMAL type');
        return token.value;
      };
      if (isPunc('(')) {
        next();
        precision = readInteger();
        if (isPunc(',')) {
          next();
          scale = readInteger();
        }
        expectPunc(')');
      }
      if (!decimalType(precision, scale)) bad('sql-syntax-error', 'DECIMAL requires 1 <= precision <= 38 and 0 <= scale <= precision');
      return `DECIMAL(${precision},${scale})`;
    }
    // Optional width e.g. VARCHAR(64).
    if (isPunc('(')) {
      next();
      if (peek().type !== 'number') bad('sql-syntax-error', 'expected numeric type precision');
      next();
      if (isPunc(',')) {
        next();
        if (peek().type !== 'number') bad('sql-syntax-error', 'expected numeric type scale');
        next();
      }
      expectPunc(')');
    }
    return typeName;
  }

  function isIdentifier(offset = 0) {
    const { type } = peek(offset);
    return type === 'word' || type === 'ident';
  }

  type WindowSpec = ReturnType<typeof parseWindowSpec>;
  type WindowReference = { name: string; expression: object };
  let windowReferences: WindowReference[] | null = null;

  function parseWindowSpecOrName(depth): WindowSpec | string {
    if (isIdentifier()) return parseIdent();
    if (isPunc('(') && isIdentifier(1) && isPunc(')', 2)) {
      next();
      const name = parseIdent();
      expectPunc(')');
      return name;
    }
    return parseWindowSpec(depth);
  }

  function parseWindowNullMode(fn) {
    if (dialect !== 'palantir' && fn !== 'NTH_VALUE') return undefined;
    if ((!isWord('IGNORE') && !isWord('RESPECT')) || !isWord('NULLS', 1)) return undefined;
    const ignoreNulls = next().upper === 'IGNORE';
    expectWord('NULLS');
    if (ignoreNulls && !WINDOW_NULL_MODE_FUNCTIONS.has(fn)) {
      bad('sql-unsupported-construct', `${fn}() does not support IGNORE NULLS`);
    }
    return ignoreNulls;
  }

  function parseWindowExpression(expression: object, depth) {
    const spec = dialect === 'palantir' ? parseWindowSpecOrName(depth) : parseWindowSpec(depth);
    if (typeof spec !== 'string') return Object.assign(expression, spec);
    if (!windowReferences) bad('sql-syntax-error', 'a window reference is not allowed here');
    windowReferences.push({ name: spec, expression });
    return expression;
  }

  function parseNamedWindowClause(depth) {
    if (dialect !== 'palantir' || !eatWord('WINDOW')) return null;
    const definitions = new Map<string, WindowSpec | string>();
    const references = windowReferences;
    // A window definition cannot contain an expression that references itself.
    windowReferences = null;
    do {
      const name = parseIdent();
      if (definitions.has(name)) bad('sql-syntax-error', `duplicate window definition "${name}"`);
      expectWord('AS');
      definitions.set(name, parseWindowSpecOrName(depth + 1));
    } while (isPunc(',') && next());
    windowReferences = references;

    const resolved = new Map<string, WindowSpec>();
    for (const [name, definition] of definitions) {
      const spec = typeof definition === 'string' ? definitions.get(definition) : definition;
      if (!spec || typeof spec === 'string') {
        bad('sql-syntax-error', `"${definition}" does not name a window specification`);
      }
      resolved.set(name, spec);
    }
    return resolved;
  }

  function parseWindowSpec(depth) {
    expectPunc('(');
    const partitionBy = [];
    if (eatWord('PARTITION')) {
      expectWord('BY');
      do { partitionBy.push(parseOr(depth + 1)); } while (isPunc(',') && next());
    }
    const orderBy = [];
    if (eatWord('ORDER')) {
      expectWord('BY');
      do {
        const expr = parseOr(depth + 1);
        const collation = parseCollateClause();
        let dir = 'ASC';
        if (eatWord('DESC')) dir = 'DESC';
        else eatWord('ASC');
        let nulls = null;
        if (eatWord('NULLS')) {
          if (eatWord('FIRST')) nulls = 'FIRST';
          else if (eatWord('LAST')) nulls = 'LAST';
          else bad('sql-syntax-error', 'expected FIRST or LAST after NULLS');
        }
        orderBy.push(collation ? { expr, dir, nulls, collation } : { expr, dir, nulls });
      } while (isPunc(',') && next());
    }
    let frame = null;
    if (isWord('ROWS') || isWord('RANGE')) {
      const mode = next().upper;
      const parseBound = () => {
        if (eatWord('UNBOUNDED')) {
          if (eatWord('PRECEDING')) return { kind: 'unbounded_preceding' };
          if (eatWord('FOLLOWING')) return { kind: 'unbounded_following' };
          bad('sql-syntax-error', 'expected PRECEDING or FOLLOWING after UNBOUNDED');
        }
        if (eatWord('CURRENT')) {
          expectWord('ROW');
          return { kind: 'current_row' };
        }
        const nTok = next();
        const literal = nTok.type === 'number' || nTok.type === 'typed_number'
          ? (dialect === 'palantir' ? sparkNumericLiteral(nTok) : nTok)
          : undefined;
        const value = Number(literal?.value);
        if (!Number.isFinite(value) || value < 0 || (mode === 'ROWS' && !Number.isSafeInteger(value))) {
          bad('sql-syntax-error', mode === 'ROWS'
            ? 'ROWS frame offset must be a non-negative safe integer'
            : 'RANGE frame offset must be a non-negative number');
        }
        const offset = { offset: value, raw: nTok.raw };
        if (eatWord('PRECEDING')) return { kind: 'preceding', ...offset };
        if (eatWord('FOLLOWING')) return { kind: 'following', ...offset };
        bad('sql-syntax-error', 'expected PRECEDING or FOLLOWING in window frame');
      };
      if (eatWord('BETWEEN')) {
        const start = parseBound();
        expectWord('AND');
        const end = parseBound();
        frame = { mode, start, end };
      } else {
        const start = parseBound();
        frame = { mode, start, end: { kind: 'current_row' } };
      }
      if (frame.start.kind === 'unbounded_following' || frame.end.kind === 'unbounded_preceding') {
        bad('sql-syntax-error', 'invalid unbounded window frame boundary');
      }
      if (dialect === 'palantir' && (
        (frame.start.kind === 'following' && (frame.end.kind === 'current_row' || frame.end.kind === 'preceding'))
        || (frame.start.kind === 'current_row' && frame.end.kind === 'preceding')
      )) {
        bad('sql-syntax-error', 'window frame start cannot follow frame end');
      }
      if (mode === 'RANGE' && [frame.start, frame.end].some(bound => bound.offset !== undefined) && orderBy.length !== 1) {
        bad('sql-syntax-error', 'RANGE with a value offset requires one ORDER BY expression');
      }
    }
    expectPunc(')');
    return { partitionBy, orderBy, frame };
  }

  function parseSubstring(fn, depth) {
    const str = parseOr(depth);
    if (!eatWord('FROM')) expectPunc(',');
    const start = parseOr(depth);
    const args = [str, { kind: 'cast', expr: start, targetType: 'INT', tryCast: false }];
    if (eatWord('FOR') || (isPunc(',') && next())) {
      const length = parseOr(depth);
      args.push({ kind: 'cast', expr: length, targetType: 'INT', tryCast: false });
    }
    expectPunc(')');
    return { kind: 'call', fn, args };
  }

  function trimDirection() {
    const fn = isWord('LEADING') ? 'LTRIM' : isWord('TRAILING') ? 'RTRIM' : isWord('BOTH') ? 'TRIM' : null;
    if (!fn) return null;
    const nextToken = peek(1);
    if ((nextToken.type === 'punc' || nextToken.type === 'op') && !['(', '+', '-'].includes(nextToken.value)) return null;
    // Direction keywords are also legal column names in a normal function call.
    let nesting = 0;
    for (let i = 1; peek(i).type !== 'eof'; i++) {
      if (nesting === 0 && isWord('FROM', i)) return fn;
      if (isPunc('(', i) || isPunc('[', i)) nesting++;
      if (isPunc(')', i) || isPunc(']', i)) {
        if (nesting === 0) break;
        nesting--;
      }
    }
    return null;
  }

  function parseTrim(depth) {
    const direction = trimDirection();
    if (direction) next();
    const first = isWord('FROM') ? null : parseOr(depth);
    let source;
    let chars = { kind: 'literal', value: ' ' };
    if (eatWord('FROM')) {
      if (first) chars = first;
      source = parseOr(depth);
    } else if (isPunc(',')) {
      next();
      chars = first;
      source = parseOr(depth);
    } else {
      source = first;
    }
    expectPunc(')');
    return { kind: 'call', fn: direction ?? 'TRIM', args: [source, chars], nullIntolerant: true };
  }

  function isStringLiteral(offset = 0) {
    const token = peek(offset);
    return token.type === 'string' ||
      (dialect === 'palantir' && token.quoteStyle === '"' && !isPunc('.', offset + 1));
  }

  function readStringLiteral() {
    let value = next().value;
    // Adjacent pieces are decoded independently, including raw strings.
    while (dialect === 'palantir' && isStringLiteral()) value += next().value;
    return value;
  }

  function parsePrimary(depth) {
    checkDepth(depth);
    const t = peek();

    if (t.type === 'number' || t.type === 'typed_number') {
      next();
      if (dialect === 'palantir') return sparkNumericLiteral(t);
      const literal = { kind: 'literal', value: t.value, raw: t.raw, arrowType: t.arrowType };
      if (!t.arrowType && /^\d+$/.test(t.raw)) {
        return { ...literal, value: parseInt64(t.raw) ?? decimalFromLiteral(literal) ?? t.value };
      }
      return literal;
    }
    if (isStringLiteral()) return { kind: 'literal', value: readStringLiteral() };
    if (t.type === 'var') {
      // Count actual markers here. The colon in STRUCT<field:INT> is a type separator.
      if (t.marker && parameterStyle && t.marker !== parameterStyle) {
        bad('sql-syntax-error', 'Cannot mix named and positional SQL parameter markers');
      }
      if (t.marker) parameterStyle = t.marker;
      next();
      return { kind: 'var', name: t.value, marker: t.marker };
    }
    if (t.type === 'word' && t.upper === 'TRUE') { next(); return { kind: 'literal', value: true }; }
    if (t.type === 'word' && t.upper === 'FALSE') { next(); return { kind: 'literal', value: false }; }
    if (t.type === 'word' && t.upper === 'NULL') { next(); return { kind: 'literal', value: null }; }

    if (dialect === 'palantir' && t.type === 'word' && t.upper === 'TIMESTAMP_NTZ' && isStringLiteral(1)) {
      next();
      const value = parseSqlTimestamp(readStringLiteral(), 'TimestampMicrosecondNTZ', true);
      if (!value) bad('sql-syntax-error', 'invalid TIMESTAMP_NTZ literal');
      return { kind: 'literal', value, arrowType: value.type };
    }

    if (dialect === 'palantir' && t.type === 'word' && (t.upper === 'DATE' || t.upper === 'TIMESTAMP') && isStringLiteral(1)) {
      next();
      const literal = readStringLiteral();
      const dateOnly = t.upper === 'DATE';
      const parsed = parseSqlCalendar(literal, dateOnly);
      if (!parsed) bad('sql-syntax-error', 'invalid ' + t.upper + ' literal');
      return { kind: 'literal', value: sqlCalendarText(parsed, dateOnly), arrowType: dateOnly ? 'Date32' : 'TimestampMicrosecond' };
    }

    // Zero-arg SQL date/time keywords without parentheses
    if (t.type === 'word' && (t.upper === 'CURRENT_DATE' || t.upper === 'CURRENT_TIMESTAMP') && !isPunc('(', 1)) {
      next();
      return { kind: 'call', fn: t.upper, args: [] };
    }

    // EXISTS (SELECT ...)
    if (t.type === 'word' && t.upper === 'EXISTS' && isPunc('(', 1)) {
      next();
      expectPunc('(');
      const query = parseQueryBody(depth + 1);
      expectPunc(')');
      return { kind: 'exists', query, negated: false };
    }

    // CASE [subject] WHEN ... THEN ... [ELSE ...] END
    if (t.type === 'word' && t.upper === 'CASE') {
      next();
      let subject = null;
      if (!isWord('WHEN')) {
        subject = parseOr(depth + 1);
      }
      const branches = [];
      while (eatWord('WHEN')) {
        const when = parseOr(depth + 1);
        expectWord('THEN');
        const then = parseOr(depth + 1);
        branches.push({ when, then });
      }
      if (branches.length === 0) bad('sql-syntax-error', 'CASE requires at least one WHEN clause');
      let elseExpr = null;
      if (eatWord('ELSE')) elseExpr = parseOr(depth + 1);
      expectWord('END');
      return { kind: 'case', subject, branches, elseExpr };
    }

    // CAST(expr AS type) / TRY_CAST(expr AS type)
    if (t.type === 'word' && (t.upper === 'CAST' || t.upper === 'TRY_CAST') && isPunc('(', 1)) {
      const tryCast = t.upper === 'TRY_CAST';
      if (ontologyFunctions && tryCast) bad('sql-unsupported-function', 'TRY_CAST is unsupported in Ontology SQL');
      next();
      expectPunc('(');
      const expr = parseOr(depth + 1);
      expectWord('AS');
      const targetType = parseTypeSpec();
      expectPunc(')');
      return { kind: 'cast', expr, targetType, tryCast };
    }

    // EXTRACT(field FROM expr)
    if (t.type === 'word' && t.upper === 'EXTRACT' && isPunc('(', 1)) {
      next();
      expectPunc('(');
      const fTok = peek();
      if (fTok.type !== 'word') bad('sql-syntax-error', 'EXTRACT requires a date/time field');
      const field = fTok.upper;
      next();
      expectWord('FROM');
      const expr = parseOr(depth + 1);
      expectPunc(')');
      return { kind: 'extract', field, expr };
    }

    // Parenthesized expression or scalar subquery
    if (isPunc('(')) {
      next();
      if (isWord('SELECT') || isWord('WITH')) {
        const query = parseQueryWithOptionalCtes(depth + 1);
        expectPunc(')');
        return { kind: 'subquery_scalar', query };
      }
      const e = parseOr(depth + 1);
      expectPunc(')');
      return e;
    }

    if (isPunc('*')) { next(); return { kind: 'star', table: null }; }

    if (t.type === 'word' || t.type === 'ident') {
      // Function call (only unquoted words can be SQL function calls)
      if (t.type === 'word' && isPunc('(', 1)) {
        const fn = t.upper;
        if (ontologyFunctions && ONTOLOGY_UNSUPPORTED_FUNCTIONS.has(fn)) {
          bad('sql-unsupported-function', fn + ' is unsupported in Ontology SQL');
        }
        next();
        expectPunc('(');

        if (dialect === 'palantir') {
          if (fn === 'SUBSTR' || fn === 'SUBSTRING') return parseSubstring(fn, depth + 1);
          if (fn === 'TRIM') return parseTrim(depth + 1);
        }

        const isWinOnly = WINDOW_ONLY_FUNC_NAMES.has(fn);
        const isAgg = AGGREGATE_FUNC_NAMES.has(fn);
        const isGen = GENERATOR_FUNC_NAMES.has(fn);
        const isScalar = SCALAR_FUNC_NAMES.has(fn);

        if (isGen) {
          const args = [];
          if (!isPunc(')')) {
            do { args.push(parseOr(depth + 1)); } while (isPunc(',') && next());
          }
          expectPunc(')');
          if (args.length !== 1) bad('sql-syntax-error', `${fn}() requires exactly 1 argument`);
          return { kind: 'explode', fn, outer: fn === 'EXPLODE_OUTER', arg: args[0] };
        }

        if (isWinOnly) {
          const args = [];
          if (!isPunc(')')) {
            do { args.push(parseOr(depth + 1)); } while (isPunc(',') && next());
          }
          expectPunc(')');
          const ignoreNulls = parseWindowNullMode(fn);
          if (!eatWord('OVER')) bad('sql-syntax-error', `window function ${fn}() requires an OVER clause`);
          return parseWindowExpression({ kind: 'window', fn, distinct: false, args, ignoreNulls }, depth + 1);
        }

        if (isAgg) {
          const distinct = eatWord('DISTINCT');
          let arg;
          const extraArgs = [];
          // Foundry COUNT() counts rows, including rows whose properties are all NULL.
          const countRows = dialect === 'palantir' && fn === 'COUNT' && isPunc(')');
          if (isPunc('*') || countRows) {
            if (fn !== 'COUNT') bad('sql-syntax-error', `${fn}(*) is not valid`);
            if (dialect === 'palantir' && distinct) bad('sql-syntax-error', 'COUNT DISTINCT requires one property');
            if (!countRows) next();
            arg = { kind: 'star', table: null };
          } else {
            arg = parseOr(depth + 1);
            if (dialect === 'palantir' && ONTOLOGY_SINGLE_INPUT_AGGREGATES.has(fn) && isPunc(',')) {
              bad('sql-syntax-error', fn + ' accepts at most one input');
            }
            while (isPunc(',')) {
              next();
              extraArgs.push(parseOr(depth + 1));
            }
          }
          expectPunc(')');
          const ignoreNulls = parseWindowNullMode(fn);
          if (eatWord('OVER')) {
            if (WINDOW_DEVIATIONS.has(fn) && distinct) bad('sql-unsupported-construct', `DISTINCT ${fn} windows are not supported`);
            if (!WINDOW_AGGREGATE_FUNC_NAMES.has(fn) || (dialect !== 'palantir' && WINDOW_DEVIATIONS.has(fn))) {
              bad('sql-unsupported-construct', `${fn}() is not supported as a window function`);
            }
            // Ontology supports standard deviation as an aggregate only.
            if (ontologyFunctions && WINDOW_DEVIATIONS.has(fn)) {
              bad('sql-unsupported-function', fn + ' OVER is unsupported in Ontology SQL');
            }
            return parseWindowExpression({ kind: 'window', fn, distinct, args: [arg, ...extraArgs] }, depth + 1);
          }
          if (ignoreNulls !== undefined) bad('sql-syntax-error', `${fn}() null mode requires an OVER clause`);
          return { kind: 'agg', fn, distinct, arg, ...(extraArgs.length ? { extraArgs } : {}) };
        }

        if (fn === 'STRUCT') {
          const args = [];
          if (!isPunc(')')) {
            do {
              const expr = parseOr(depth + 1);
              const name = eatWord('AS') ? parseIdent()
                : expr.kind === 'column' ? expr.column
                : expr.kind === 'field_access' ? expr.field
                : `col${args.length / 2 + 1}`;
              args.push({ kind: 'literal', value: name }, expr);
            } while (isPunc(',') && next());
          }
          expectPunc(')');
          return { kind: 'call', fn: 'NAMED_STRUCT', args };
        }

        if (isScalar) {
          const args = [];
          if (!isPunc(')')) {
            do { args.push(parseOr(depth + 1)); } while (isPunc(',') && next());
          }
          expectPunc(')');
          if (ontologyFunctions && (fn === 'SIZE' || fn === 'CARDINALITY')) {
            if (args.length !== 1) bad('sql-syntax-error', fn + ' requires one array');
            return { kind: 'call', fn, args, arrayOnly: true };
          }
          if ((fn === 'URL_ENCODE' || fn === 'URL_DECODE' || fn === 'ARRAY_SIZE') && args.length !== 1) {
            bad('sql-syntax-error', `${fn}() requires exactly 1 argument`);
          }
          if (dialect === 'palantir') {
            if ((fn === 'REPLACE' || fn === 'REGEXP_EXTRACT') && (args.length < 2 || args.length > 3)) {
              bad('sql-syntax-error', fn + '() requires 2 or 3 arguments');
            }
            if ((fn === 'GREATEST' || fn === 'LEAST') && args.length < 2) bad('sql-syntax-error', fn + ' requires at least 2 arguments');
            if (fn === 'COALESCE' && !args.length) bad('sql-syntax-error', 'COALESCE requires at least 1 argument');
            if (fn === 'ROUND' && (args.length < 1 || args.length > 2)) {
              bad('sql-syntax-error', 'ROUND() requires 1 or 2 arguments');
            }
          }
          if ((fn === 'LOWER' || fn === 'UPPER') && (args.length < 1 || args.length > 2 || (ontologyFunctions && args.length !== 1))) {
            // The locale argument is a Yataverse extension; Foundry-strict Ontology SQL keeps LOWER(str).
            bad('sql-syntax-error', fn + (ontologyFunctions ? '() requires exactly 1 argument' : '() requires 1 or 2 arguments'));
          }
          const i18nArity = I18N_ARITY.get(fn);
          if (i18nArity && (args.length < i18nArity[0] || args.length > i18nArity[1])) {
            bad('sql-syntax-error', fn + '() requires ' + (i18nArity[0] === i18nArity[1] ? 'exactly ' + i18nArity[0] : i18nArity[0] + ' or ' + i18nArity[1]) + ' arguments');
          }
          if (fn === 'FORMAT_MESSAGE') {
            if (args.length < 2 || args.length % 2 !== 0) {
              bad('sql-syntax-error', 'FORMAT_MESSAGE() requires a pattern, a language tag and name/value pairs');
            }
            const names = new Set();
            for (let i = 2; i < args.length; i += 2) {
              const name = args[i];
              if (name.kind !== 'literal') continue;
              if (typeof name.value !== 'string' || !name.value) bad('sql-syntax-error', 'FORMAT_MESSAGE argument names must be non-empty strings');
              if (names.has(name.value)) bad('sql-syntax-error', `FORMAT_MESSAGE argument '${name.value}' is given twice`);
              names.add(name.value);
            }
          }
          const arity = (fn === 'LOWER' || fn === 'UPPER') ? undefined
            : CALENDAR_ARITY.get(fn) ?? (dialect === 'palantir' ? PALANTIR_FIXED_ARITY.get(fn) : undefined);
          if (arity !== undefined && arity !== args.length) {
            bad('sql-syntax-error', fn + '() requires exactly ' + arity + (arity === 1 ? ' argument' : ' arguments'));
          }
          if (dialect === 'palantir' && (fn === 'REGEXP_EXTRACT' || fn === 'REGEXP_REPLACE')) {
            return { kind: 'call', fn, args, sparkRegex: true, matchWithoutCaptures: fn === 'REGEXP_EXTRACT' && args.length === 2 };
          }
          if (fn === 'GET' && args.length !== 2) bad('sql-syntax-error', 'GET() requires exactly 2 arguments');
          if (fn === 'ARRAY_JOIN' && args.length !== 2 && args.length !== 3) {
            bad('sql-syntax-error', 'ARRAY_JOIN() requires 2 or 3 arguments');
          }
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

  function parsePostfix(depth, expr = parsePrimary(depth)) {
    while (expr.kind !== 'star') {
      if (isPunc('.')) {
        next();
        const field = parseIdent();
        expr = { kind: 'field_access', expr, field };
      } else if (isPunc('[')) {
        next();
        const index = parseOr(depth + 1);
        expectPunc(']');
        expr = { kind: 'index_access', expr, index };
      } else if (isPunc('::')) {
        next();
        const targetType = parseTypeSpec();
        expr = { kind: 'cast', expr, targetType, tryCast: false };
      } else {
        break;
      }
    }
    return expr;
  }

  function parseUnary(depth) {
    checkDepth(depth);
    if (isPunc('-')) {
      next();
      const token = peek();
      if (dialect === 'palantir' && (token.type === 'number' || token.type === 'typed_number')) {
        return parsePostfix(depth + 1, sparkNumericLiteral(next(), true));
      }
      const expr = parseUnary(depth + 1);
      if (expr.kind === 'literal' && expr.value instanceof SqlDecimal && expr.raw) {
        const raw = '-' + expr.raw;
        const value = parseInt64(raw);
        if (value !== undefined) return { kind: 'literal', raw, value, arrowType: 'Int64' };
      }
      return { kind: 'unary', op: '-', expr };
    }
    if (isPunc('+')) { next(); return parseUnary(depth + 1); }
    return parsePostfix(depth);
  }

  function parseMulDiv(depth) {
    let left = parseUnary(depth);
    while (isPunc('*') || isPunc('/') || isPunc('%')) {
      const op = next().value;
      left = { kind: 'binary', op, left, right: parseUnary(depth + 1) };
    }
    return left;
  }

  function parseAddSub(depth) {
    let left = parseMulDiv(depth);
    while (isPunc('+') || isPunc('-') || isPunc('||')) {
      const op = next().value;
      left = { kind: 'binary', op, left, right: parseMulDiv(depth + 1) };
    }
    return left;
  }

  function parseComparison(depth) {
    const left = parseAddSub(depth);
    if (eatWord('IS')) {
      const negated = eatWord('NOT');
      if (eatWord('NULL')) return { kind: 'is_null', expr: left, negated };
      if (dialect === 'palantir') {
        if (eatWord('DISTINCT')) {
          expectWord('FROM');
          const equal = { kind: 'binary', op: '<=>', left, right: parseAddSub(depth + 1) };
          return negated ? equal : { kind: 'not', expr: equal };
        }
        if (isWord('TRUE') || isWord('FALSE')) {
          const right = { kind: 'literal', value: next().upper === 'TRUE' };
          const equal = { kind: 'binary', op: '<=>', left, right, truthTest: true };
          return negated ? { kind: 'not', expr: equal } : equal;
        }
      }
      if (eatWord('TRUE')) return { kind: 'binary', op: negated ? '!=' : '=', left, right: { kind: 'literal', value: true } };
      if (eatWord('FALSE')) return { kind: 'binary', op: negated ? '!=' : '=', left, right: { kind: 'literal', value: false } };
      bad('sql-syntax-error', `expected NULL, TRUE, or FALSE after IS, got ${peek().value ?? 'EOF'}`);
    }
    const negated = eatWord('NOT');
    if (eatWord('IN')) {
      expectPunc('(');
      if (isWord('SELECT') || isWord('WITH')) {
        const query = parseQueryWithOptionalCtes(depth + 1);
        expectPunc(')');
        return { kind: 'in_subquery', expr: left, query, negated };
      }
      const items = [];
      do { items.push(parseOr(depth + 1)); } while (isPunc(',') && next());
      expectPunc(')');
      return { kind: 'in', expr: left, items, negated };
    }
    if (isWord('LIKE') || isWord('ILIKE')) {
      const caseInsensitive = next().upper === 'ILIKE';
      const pattern = parseAddSub(depth + 1);
      let escape = dialect === 'palantir' ? { kind: 'literal', value: '\\' } : null;
      if (eatWord('ESCAPE')) {
        if (dialect === 'palantir') {
          if (!isStringLiteral() || peek().value.length !== 1) {
            bad('sql-syntax-error', 'ESCAPE requires a single-character string literal');
          }
          escape = { kind: 'literal', value: next().value };
        } else escape = parseAddSub(depth + 1);
      }
      return { kind: 'like', expr: left, pattern, escape, negated, caseInsensitive, strictEscape: dialect === 'palantir' };
    }
    if (eatWord('RLIKE') || eatWord('REGEXP')) {
      if (ontologyFunctions) bad('sql-unsupported-function', 'RLIKE and REGEXP operators are unsupported in Ontology SQL');
      const pattern = parseAddSub(depth + 1);
      return { kind: 'rlike', expr: left, pattern, negated };
    }
    if (eatWord('BETWEEN')) {
      const low = parseAddSub(depth + 1);
      expectWord('AND');
      const high = parseAddSub(depth + 1);
      return { kind: 'between', expr: left, low, high, negated };
    }
    if (negated) bad('sql-syntax-error', 'unexpected NOT after expression');

    const t = peek();
    if ((t.type === 'punc' && (t.value === '=' || t.value === '<' || t.value === '>')) || (t.type === 'op' && t.value !== '||')) {
      const op = next().value;
      return { kind: 'binary', op, left, right: parseAddSub(depth + 1) };
    }
    return left;
  }

  function parseNot(depth) {
    checkDepth(depth);
    if (eatWord('NOT')) {
      if (isWord('EXISTS') && isPunc('(', 1)) {
        next();
        expectPunc('(');
        const query = parseQueryBody(depth + 1);
        expectPunc(')');
        return { kind: 'exists', query, negated: true };
      }
      return { kind: 'not', expr: parseNot(depth + 1) };
    }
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

  function parseOrderByClause(depth) {
    if (!eatWord('ORDER')) return null;
    expectWord('BY');
    const orderBy = [];
    do {
      const expr = parseOr(depth);
      const collation = parseCollateClause();
      let dir = 'ASC';
      if (eatWord('DESC')) dir = 'DESC';
      else eatWord('ASC');
      let nulls = null;
      if (eatWord('NULLS')) {
        if (eatWord('FIRST')) nulls = 'FIRST';
        else if (eatWord('LAST')) nulls = 'LAST';
        else bad('sql-syntax-error', 'expected FIRST or LAST after NULLS');
      }
      orderBy.push(collation ? { expr, dir, nulls, collation } : { expr, dir, nulls });
    } while (isPunc(',') && next());
    return orderBy;
  }

  function parseLimitOffsetClause(depth) {
    let limit = null;
    let offset = 0;
    const readCount = (label) => {
      if (dialect === 'palantir') return { kind: 'pagination', label, expr: parseOr(depth + 1) };
      const tok = next();
      if (tok.type === 'var') return { kind: 'var', name: tok.value, marker: tok.marker };
      if (tok.type !== 'number' || !Number.isSafeInteger(tok.value) || tok.value < 0) {
        bad('sql-syntax-error', `${label} requires a non-negative integer`);
      }
      return tok.value;
    };
    const readLimit = () => dialect === 'palantir' && eatWord('ALL') ? null : readCount('LIMIT');
    if (eatWord('LIMIT')) {
      limit = readLimit();
      if (eatWord('OFFSET')) offset = readCount('OFFSET');
    } else if (eatWord('OFFSET')) {
      offset = readCount('OFFSET');
      if (eatWord('LIMIT')) limit = readLimit();
    }
    return { limit, offset };
  }

  let subqCounter = 0;

  function parseRelationColumnAliases(relation: string): string[] {
    expectPunc('(');
    const columns: string[] = [];
    const seen = new Set<string>();
    do {
      const column = parseIdent();
      const normalized = column.toLowerCase();
      if (seen.has(normalized)) bad('sql-syntax-error', `duplicate ${relation} column alias "${column}"`);
      seen.add(normalized);
      columns.push(column);
    } while (isPunc(',') && next());
    expectPunc(')');
    return columns;
  }

  function parseInlineValues(depth, wrapped: boolean) {
    expectWord('VALUES');
    const rows = [];
    do {
      expectPunc('(');
      const row = [];
      do { row.push(parseOr(depth + 1)); } while (isPunc(',') && next());
      expectPunc(')');
      if (rows.length && rows[0].length !== row.length) {
        bad('sql-syntax-error', 'VALUES rows must have the same number of columns');
      }
      rows.push(row);
    } while (isPunc(',') && isPunc('(', 1) && next());
    if (wrapped) expectPunc(')');

    const alias = parseOptionalAlias();
    const columns = alias && isPunc('(')
      ? parseRelationColumnAliases('VALUES')
      : rows[0].map((_, index) => `col${index + 1}`);
    if (columns.length !== rows[0].length) bad('sql-syntax-error', 'VALUES column alias count does not match its rows');
    return { table: null, subquery: { kind: 'values', columns, rows }, alias: alias ?? '__values_' + (++subqCounter) };
  }

  function parseTableSource(depth) {
    if (dialect === 'palantir' && isWord('VALUES')) return parseInlineValues(depth, false);
    if (isPunc('(')) {
      next();
      if (dialect === 'palantir' && isWord('VALUES')) return parseInlineValues(depth, true);
      const subquery = parseQueryWithOptionalCtes(depth + 1);
      expectPunc(')');
      const alias = parseOptionalAlias() ?? `__subq_${++subqCounter}`;
      return { table: null, subquery, alias };
    }
    const table = parseTableRefIdent();
    if (dialect === 'palantir') {
      const datasetName = name => isDatasetPath(name) || isDatasetRid(name);
      let dataset: DatasetSqlReference | undefined;
      if (datasetName(table)) {
        dataset = { identifier: table };
        if (isPunc('.')) {
          next();
          const suffix = parseIdent();
          if (!suffix.startsWith('branch_') || !isDatasetBranch(suffix.slice(7))) bad('sql-syntax-error', 'invalid Dataset branch qualifier');
          dataset.branch = suffix.slice(7);
        }
      } else if (isPunc('.') && peek(1).type === 'ident' && datasetName(peek(1).value)) {
        if (!isDatasetBranch(table)) bad('sql-syntax-error', 'invalid Dataset branch qualifier');
        next();
        dataset = { identifier: parseIdent(), branch: table };
      }
      if (dataset) {
        if (eatWord('VERSION')) {
          expectWord('AS');
          expectWord('OF');
          const version = parseIdent();
          if (!isDatasetTransactionRid(version)) bad('sql-syntax-error', 'expected a Dataset transaction RID');
          dataset.version = version;
        }
        return { table: datasetSqlTableKey(dataset), subquery: null, alias: parseOptionalAlias() ?? dataset.identifier, dataset };
      }
    }
    const alias = parseOptionalAlias() ?? table;
    return { table, subquery: null, alias };
  }

  function parseSelectCore(depth) {
    checkDepth(depth);
    expectWord('SELECT');
    const distinct = eatWord('DISTINCT');
    if (dialect === 'palantir') {
      const all = !distinct && eatWord('ALL');
      if ((distinct && isWord('ALL')) || (all && isWord('DISTINCT'))) {
        bad('sql-syntax-error', 'SELECT accepts at most one ALL or DISTINCT modifier');
      }
    }

    const select = [];
    do {
      const expr = parseOr(depth);
      if (expr.kind === 'star') {
        select.push({ expr, alias: null });
      } else {
        const alias = parseOptionalAlias();
        select.push({ expr, alias });
      }
    } while (isPunc(',') && next());

    if (isWord('INTO')) bad('sql-write-refused', 'SELECT INTO is forbidden');

    let from;
    const joins = [];
    if (eatWord('FROM')) {
      from = parseTableSource(depth);
      for (;;) {
        let joinKind = null;
        if (eatWord('JOIN')) joinKind = 'inner';
        else if (eatWord('INNER')) { expectWord('JOIN'); joinKind = 'inner'; }
        else if (eatWord('LEFT')) {
          if (eatWord('SEMI')) joinKind = 'semi';
          else if (eatWord('ANTI')) joinKind = 'anti';
          else { eatWord('OUTER'); joinKind = 'left'; }
          expectWord('JOIN');
        }
        else if (eatWord('RIGHT')) { eatWord('OUTER'); expectWord('JOIN'); joinKind = 'right'; }
        else if (eatWord('FULL')) { eatWord('OUTER'); expectWord('JOIN'); joinKind = 'full'; }
        else if (eatWord('CROSS')) { expectWord('JOIN'); joinKind = 'cross'; }
        else break;

        const src = parseTableSource(depth);
        let on = null;
        if (joinKind !== 'cross' || (dialect === 'palantir' && isWord('ON'))) {
          expectWord('ON');
          on = parseOr(depth);
          // A conditional CROSS JOIN is equivalent to an INNER JOIN on its predicate.
          if (joinKind === 'cross') joinKind = 'inner';
        }
        joins.push({ ...src, kind: joinKind, on });
      }
    } else {
      from = { table: '__dual', subquery: null, alias: '__dual' };
    }

    let where = null;
    if (eatWord('WHERE')) where = parseOr(depth);

    let groupBy = null;
    if (eatWord('GROUP')) {
      expectWord('BY');
      groupBy = [];
      do { groupBy.push(parseOr(depth)); } while (isPunc(',') && next());
    }

    let having = null;
    if (eatWord('HAVING')) having = parseOr(depth);

    if (isWord('FOR') || isWord('FETCH')) {
      bad('sql-unsupported-construct', `${peek().upper} is not supported`);
    }

    return {
      kind: 'select',
      distinct,
      select,
      from,
      joins,
      where,
      groupBy,
      having,
      orderBy: null,
      limit: null,
      offset: 0,
    };
  }

  function parseSelectBranch(depth, inSet: boolean) {
    if (isPunc('(')) {
      next();
      const inner = parseQueryWithOptionalCtes(depth + 1);
      expectPunc(')');
      return inner;
    }
    const outerReferences = windowReferences;
    const references: WindowReference[] = [];
    windowReferences = references;
    const stmt = parseSelectCore(depth);
    let windows = parseNamedWindowClause(depth);

    // A bare right operand leaves its tail to the entire set expression.
    // Parentheses start a new query above, so their ORDER BY and LIMIT stay local.
    if (!inSet && !isWord('UNION') && !isWord('INTERSECT') && !isWord('EXCEPT')) {
      stmt.orderBy = parseOrderByClause(depth);
      if (!windows) windows = parseNamedWindowClause(depth);
      ({ limit: stmt.limit, offset: stmt.offset } = parseLimitOffsetClause(depth));
    }

    windowReferences = outerReferences;
    for (const { name, expression } of references) {
      const spec = windows?.get(name);
      if (!spec) bad('sql-syntax-error', `unknown window "${name}"`);
      Object.assign(expression, spec);
    }
    return stmt;
  }

  function parseIntersectQuery(depth, inSet = false) {
    let left = parseSelectBranch(depth, inSet);
    while (eatWord('INTERSECT')) {
      const all = eatWord('ALL');
      if (!all) eatWord('DISTINCT');
      const right = parseSelectBranch(depth, true);
      left = { kind: 'set_op', op: 'INTERSECT', all, left, right, orderBy: null, limit: null, offset: 0 };
    }
    return left;
  }

  function parseQueryBody(depth) {
    let left = parseIntersectQuery(depth);
    while (isWord('UNION') || isWord('EXCEPT')) {
      const op = next().upper;
      const all = eatWord('ALL');
      if (!all) eatWord('DISTINCT');
      const right = parseIntersectQuery(depth, true);
      left = { kind: 'set_op', op, all, left, right, orderBy: null, limit: null, offset: 0 };
    }
    if (left.kind === 'set_op') {
      const trailingOrder = parseOrderByClause(depth);
      if (trailingOrder) left.orderBy = trailingOrder;
      const lo = parseLimitOffsetClause(depth);
      if (lo.limit !== null) left.limit = lo.limit;
      if (lo.offset) left.offset = lo.offset;
    }
    return left;
  }

  function parseCtes(depth) {
    if (!eatWord('WITH')) return null;
    if (isWord('RECURSIVE')) {
      bad('sql-unsupported-construct', 'WITH RECURSIVE CTEs are not supported');
    }
    const ctes = [];
    const seen = new Set();
    do {
      const name = parseIdent();
      const low = name.toLowerCase();
      if (seen.has(low)) bad('sql-syntax-error', `duplicate CTE name "${name}"`);
      seen.add(low);
      const columns = dialect === 'palantir' && isPunc('(') ? parseRelationColumnAliases('CTE') : undefined;
      expectWord('AS');
      expectPunc('(');
      const query = dialect === 'palantir' ? parseQueryWithOptionalCtes(depth + 1) : parseQueryBody(depth + 1);
      expectPunc(')');
      ctes.push({ name, query, columns });
    } while (isPunc(',') && next());
    return ctes;
  }

  function parseQueryWithOptionalCtes(depth) {
    const ctes = parseCtes(depth);
    const body = parseQueryBody(depth);
    if (ctes) body.ctes = ctes;
    return body;
  }

  function parseDeclareStatement() {
    expectWord('DECLARE');
    const declares = [];
    const seen = new Set();
    do {
      const vTok = next();
      if (vTok.type !== 'var' || vTok.marker) {
        bad('sql-syntax-error', `DECLARE requires @variable name, got "${vTok.value ?? 'EOF'}"`);
      }
      const name = vTok.value;
      const low = name.toLowerCase();
      if (seen.has(low)) bad('sql-syntax-error', `duplicate DECLARE variable "@${name}"`);
      seen.add(low);

      const typeTok = peek();
      // Palantir Object Set variable: DECLARE @employees `ri.ontology.main.object-type.<rid>`
      // or DECLARE @employees OBJECT_SET `...`
      if (typeTok.type === 'word' && typeTok.upper === 'OBJECT_SET') {
        next();
        const objectType = parseIdent(true);
        declares.push({ kind: 'objectSet', name, objectType });
      } else if (typeTok.type === 'ident' || typeTok.type === 'rid') {
        const objectType = parseIdent(true);
        declares.push({ kind: 'objectSet', name, objectType });
      } else if (typeTok.type === 'word' && (DECLARE_SCALAR_TYPES.has(typeTok.upper)
          || (dialect === 'palantir' && ['STRUCT', 'ARRAY', 'MAP'].includes(typeTok.upper) && isPunc('<', 1)))) {
        const dataType = parseTypeSpec();
        let defaultExpr = null;
        if (isPunc('=')) {
          next();
          defaultExpr = parseOr(0);
        }
        declares.push({ kind: 'scalar', name, dataType, defaultExpr });
      } else if (isPunc('=')) {
        next();
        const defaultExpr = parseOr(0);
        declares.push({ kind: 'scalar', name, dataType: null, defaultExpr });
      } else if (typeTok.type === 'word') {
        // Unquoted object type name: DECLARE @employees employee;
        const objectType = parseIdent();
        declares.push({ kind: 'objectSet', name, objectType });
      } else {
        bad('sql-syntax-error', `expected type or object type after @${name}`);
      }
    } while (isPunc(',') && next());

    if (!isPunc(';')) {
      bad('sql-syntax-error', 'DECLARE statement must be terminated by ";" before SELECT');
    }
    next();
    return declares;
  }

  const explain = eatWord('EXPLAIN');

  const checkLeadingToken = (tok) => {
    if (tok.type === 'word' && WRITE_OR_DDL_KEYWORDS.has(tok.upper)) {
      bad('sql-write-refused', `${tok.upper} statements are forbidden (read-only engine)`);
    }
    if (tok.type === 'word' && UNSUPPORTED_CLAUSE_KEYWORDS.has(tok.upper)) {
      bad('sql-unsupported-construct', `${tok.upper} is not supported`);
    }
  };

  checkLeadingToken(peek());

  let declares = null;
  if (isWord('DECLARE')) {
    declares = parseDeclareStatement();
    checkLeadingToken(peek());
    if (isWord('DECLARE')) {
      bad('sql-unsupported-construct', 'only a single leading DECLARE statement is supported');
    }
  }

  const startTok = peek();
  checkLeadingToken(startTok);
  if (!isWord('SELECT') && !isWord('WITH') && !isPunc('(')) {
    bad('sql-unsupported-construct', `only SELECT queries are supported (got ${startTok.value ?? 'EOF'})`);
  }

  const queryAst = parseQueryWithOptionalCtes(0);

  if (isPunc(';')) next();
  if (peek().type !== 'eof') {
    const rem = peek();
    if (rem.type === 'word' && WRITE_OR_DDL_KEYWORDS.has(rem.upper)) {
      bad('sql-write-refused', `multiple/write statement "${rem.upper}" is forbidden`);
    }
    if (rem.type === 'word' && rem.upper === 'DECLARE') {
      bad('sql-unsupported-construct', 'DECLARE is only allowed as a single leading statement');
    }
    if (rem.type === 'word' && (UNSUPPORTED_CLAUSE_KEYWORDS.has(rem.upper) || rem.upper === 'SELECT' || rem.upper === 'WITH')) {
      bad('sql-unsupported-construct', `multiple statements / ${rem.upper} are not supported`);
    }
    bad('sql-syntax-error', `unexpected trailing token "${rem.value}"`);
  }

  return {
    ...queryAst,
    explain,
    declares,
  };
}

export function parseSql(sql, {
  maxQueryBytes = DEFAULT_SQL_LIMITS.maxQueryBytes, dialect = 'yataverse', ontologyFunctions = false,
} = {}) {
  if (typeof sql !== 'string' || !sql.trim()) bad('sql-empty', 'SQL query must be a non-empty string');
  if (Buffer.byteLength(sql, 'utf8') > maxQueryBytes) {
    bad('sql-query-too-large', `exceeds ${maxQueryBytes} bytes`);
  }
  // An AST accepted by an extended server cannot satisfy a restricted parse.
  const profile = ontologyFunctions ? dialect + ':ontology' : dialect;
  return getCachedAst(sql, text => parseSqlUncached(text, dialect, ontologyFunctions), profile);
}

// --- Pure Single-Row Expression Evaluator (for Derived Properties) ---

const derivedExprCache = new Map();

export function evalPureSqlExpression(exprText, row) {
  if (typeof exprText !== 'string' || !exprText.trim()) return null;
  let ast = derivedExprCache.get(exprText);
  if (!ast) {
    const parsed = parseSqlUncached(`SELECT ${exprText} AS __v FROM __dual`);
    ast = parsed.select[0].expr;
    if (derivedExprCache.size >= 256) {
      const oldest = derivedExprCache.keys().next().value;
      if (oldest !== undefined) derivedExprCache.delete(oldest);
    }
    derivedExprCache.set(exprText, ast);
  }
  const colMap = new Map();
  for (const k of Object.keys(row)) {
    const low = k.toLowerCase();
    if (!colMap.has(low)) colMap.set(low, k);
  }
  const fakeScope = {
    tables: [{ slot: 0, tableName: '__row', alias: '__row', aliasLower: '__row', columnMap: colMap, table: { rows: [row] } }],
    aliasToSlot: new Map([['__row', 0]]),
    isSingleTable: true,
  };
  const compiled = compileExprSafeForDerived(ast, fakeScope);
  return publicSqlValue(evalCompiled(compiled, row, null, null, () => {}, 0, null));
}

function compileExprSafeForDerived(expr, scope) {
  if (!expr) return null;
  switch (expr.kind) {
    case 'literal': return expr;
    case 'column': {
      if (expr.table) {
        const canonical = scope.tables[0].columnMap.get(expr.table.toLowerCase());
        if (canonical) return { kind: 'field_access', expr: { kind: 'col_single', key: canonical }, field: expr.column };
        return { kind: 'col_null' };
      }
      const canonical = scope.tables[0].columnMap.get(expr.column.toLowerCase());
      return canonical ? { kind: 'col_single', key: canonical } : { kind: 'col_null' };
    }
    case 'field_access': return { kind: 'field_access', expr: compileExprSafeForDerived(expr.expr, scope), field: expr.field };
    case 'index_access': return { kind: 'index_access', expr: compileExprSafeForDerived(expr.expr, scope), index: compileExprSafeForDerived(expr.index, scope) };
    case 'unary': return { kind: 'unary', op: expr.op, expr: compileExprSafeForDerived(expr.expr, scope) };
    case 'not': return { kind: 'not', expr: compileExprSafeForDerived(expr.expr, scope) };
    case 'is_null': return { kind: 'is_null', negated: expr.negated, expr: compileExprSafeForDerived(expr.expr, scope) };
    case 'case':
      return {
        kind: 'case',
        subject: expr.subject ? compileExprSafeForDerived(expr.subject, scope) : null,
        branches: expr.branches.map((b) => ({
          when: compileExprSafeForDerived(b.when, scope),
          then: compileExprSafeForDerived(b.then, scope),
        })),
        elseExpr: expr.elseExpr ? compileExprSafeForDerived(expr.elseExpr, scope) : null,
      };
    case 'cast': return { kind: 'cast', expr: compileExprSafeForDerived(expr.expr, scope), targetType: expr.targetType, tryCast: expr.tryCast };
    case 'extract': return { kind: 'extract', field: expr.field, expr: compileExprSafeForDerived(expr.expr, scope) };
    case 'call': return { ...expr, args: expr.args.map((a) => compileExprSafeForDerived(a, scope)) };
    case 'in': return { kind: 'in', negated: expr.negated, expr: compileExprSafeForDerived(expr.expr, scope), items: expr.items.map((a) => compileExprSafeForDerived(a, scope)), constSet: null, constType: null, constHasNull: false };
    case 'like': return { kind: 'like', strictEscape: expr.strictEscape, negated: expr.negated, caseInsensitive: expr.caseInsensitive, expr: compileExprSafeForDerived(expr.expr, scope), pattern: compileExprSafeForDerived(expr.pattern, scope), escape: expr.escape ? compileExprSafeForDerived(expr.escape, scope) : null };
    case 'rlike': return { kind: 'rlike', negated: expr.negated, expr: compileExprSafeForDerived(expr.expr, scope), pattern: compileExprSafeForDerived(expr.pattern, scope) };
    case 'between': return { kind: 'between', negated: expr.negated, expr: compileExprSafeForDerived(expr.expr, scope), low: compileExprSafeForDerived(expr.low, scope), high: compileExprSafeForDerived(expr.high, scope) };
    case 'binary': return { kind: 'binary', op: expr.op, left: compileExprSafeForDerived(expr.left, scope), right: compileExprSafeForDerived(expr.right, scope) };
    default: return expr;
  }
}

registerDerivedPropertyEvaluator(evalPureSqlExpression);

// --- Pre-Plan DECLARE Resolution & AST Variable Substitution ---

function normalizeParamMap(raw) {
  const map = new Map();
  if (!raw || typeof raw !== 'object') return map;
  for (const [k, v] of Object.entries(raw)) {
    const clean = k.startsWith('@') ? k.slice(1) : k;
    map.set(clean.toLowerCase(), v);
  }
  return map;
}

function evaluateCompiledConstant(expr) {
  return evalCompiled(expr, EMPTY_ROW, null, null, () => {}, 0, null);
}

function compileConstAstExpr(expr, dialect, paginationExpression = false) {
  const scope = {
    tables: [{ columnMap: new Map(), table: {} }],
    aliasToSlot: new Map(),
    isSingleTable: true,
    dialect,
    paginationExpression,
    strictColumns: paginationExpression,
    evaluateConstant: evaluateCompiledConstant,
  };
  return compileExpr(expr, scope, SqlError, { singleTableSlot: 0 });
}

function evalConstAstExpr(expr, dialect) {
  if (!expr) return null;
  const c = extractConstant(expr);
  if (c.ok) return c.value;
  return evaluateCompiledConstant(compileConstAstExpr(expr, dialect));
}

const nonConstantExpressionKinds = new Set([
  'column', 'star', 'subquery_scalar', 'in_subquery', 'exists', 'agg', 'window', 'explode',
]);

function requireConstantExpression(node, label, depth = 0) {
  if (!node || typeof node !== 'object' || node.kind === 'literal') return;
  if (depth > MAX_AST_DEPTH) bad('sql-syntax-error', `${label} expression exceeds max nesting depth ${MAX_AST_DEPTH}`);
  if (nonConstantExpressionKinds.has(node.kind)) {
    bad('sql-syntax-error', `${label} requires a constant expression`);
  }
  for (const child of Object.values(node)) requireConstantExpression(child, label, depth + 1);
}

function evaluatePagination(expr, label) {
  try {
    const compiled = compileConstAstExpr(expr, 'palantir', true);
    if (expressionSqlType(compiled, []) === 'Int32') {
      const value = evaluateCompiledConstant(compiled);
      if (Number.isInteger(value) && value >= 0 && value <= 2147483647) return value === 0 ? 0 : value;
    }
  } catch (err) {
    if (!(err instanceof SqlError)) throw err;
    bad('sql-syntax-error', `${label}: ${err.detail ?? err.message}`);
  }
  bad('sql-syntax-error', `${label} expression must return a non-negative 32-bit integer`);
}

// The parsed AST can outlive a statement. Resolve both clock expressions
// alongside parameters so declarations, subqueries and rows share one instant.
function statementClockCall(node: { kind?: string, fn?: string }) {
  return node.kind === 'call' && (node.fn === 'CURRENT_TIMESTAMP' || node.fn === 'CURRENT_DATE');
}

function astNeedsBinding(node) {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) if (astNeedsBinding(node[i])) return true;
    return false;
  }
  if (node.kind === 'literal') return false;
  if (node.kind === 'var' || node.kind === 'pagination' || statementClockCall(node)) return true;
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object' && astNeedsBinding(v)) return true;
  }
  return false;
}

function substituteVarsInAst(node, readBinding) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(item => substituteVarsInAst(item, readBinding));
  if (node.kind === 'literal') return node;
  if (node.kind === 'var' || statementClockCall(node)) return { kind: 'literal', ...readBinding(node) };
  if (node.kind === 'pagination') {
    requireConstantExpression(node.expr, node.label);
    return evaluatePagination(substituteVarsInAst(node.expr, readBinding), node.label);
  }

  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if ((key === 'limit' || key === 'offset') && value?.kind === 'var') {
      const label = key.toUpperCase();
      const { value: bound } = readBinding(value);
      const number = Number(bound);
      if (!Number.isInteger(number) || number < 0) bad('sql-syntax-error', `${label} variable must be a non-negative integer`);
      out[key] = number;
    } else {
      out[key] = substituteVarsInAst(value, readBinding);
    }
  }
  return out;
}

function resolveObjectSetOverride(baseTable, override) {
  if (override === undefined || override === null) {
    return baseTable;
  }
  if (Array.isArray(override)) {
    if (override.length === 0) {
      return { ...baseTable, rows: [], pkIndex: baseTable.pkColumn ? new Map() : null };
    }
    // Array of row objects vs array of primary key values
    if (typeof override[0] === 'object' && override[0] !== null && !Array.isArray(override[0])) {
      const colMap = new Map(baseTable.columnMap);
      for (const r of override) {
        for (const k of Object.keys(r)) {
          const low = k.toLowerCase();
          if (!colMap.has(low)) colMap.set(low, k);
        }
      }
      return { ...baseTable, rows: override, pkIndex: null, columnMap: colMap, isVirtual: true };
    }
    const pkCol = baseTable.pkColumn ?? 'id';
    const pkSet = new Set(override.map((v) => String(v)));
    const filtered = [];
    const newPkIndex = baseTable.pkIndex ? new Map() : null;
    for (let i = 0; i < baseTable.rows.length; i++) {
      const r = baseTable.rows[i];
      const pk = r[pkCol];
      if (pk !== undefined && pk !== null && pkSet.has(String(pk))) {
        filtered.push(r);
        if (newPkIndex) newPkIndex.set(String(pk), r);
      }
    }
    return { ...baseTable, rows: filtered, pkIndex: newPkIndex };
  }
  if (typeof override === 'object') {
    if (Array.isArray(override.primaryKeys)) return resolveObjectSetOverride(baseTable, override.primaryKeys);
    if (Array.isArray(override.rows)) return resolveObjectSetOverride(baseTable, override.rows);
  }
  bad('sql-invalid-object-set', 'object set parameter must be an array of primary keys, rows, or { primaryKeys / rows }');
}

function resolveDeclaresAndBindings(ast, tablesMap, opts, statementTime = new Date()) {
  const paramMap = normalizeParamMap(opts.parameters);
  const objSetMap = normalizeParamMap(opts.objectSets);
  const scalarBindings = new Map();
  const scalarTypes = normalizeParamMap(opts.parameterTypes);
  const markerBindings = new Map(Object.entries(opts.parameters ?? {}));
  const markerTypes = new Map(Object.entries(opts.parameterTypes ?? {}));
  function readBinding(node) {
    if (statementClockCall(node)) {
      const iso = statementTime.toISOString();
      return node.fn === 'CURRENT_TIMESTAMP'
        ? { value: iso, arrowType: 'TimestampMicrosecond' }
        : { value: iso.split('T', 1)[0], arrowType: 'Date32' };
    }
    if (node.marker) {
      if (!markerBindings.has(node.name)) {
        const label = node.marker === 'named' ? ':' + node.name : 'at position ' + (Number(node.name.slice(1)) + 1);
        bad('sql-unbound-parameter', `SQL parameter ${label} is not bound`);
      }
      return { value: markerBindings.get(node.name), arrowType: markerTypes.get(node.name) };
    }
    const key = node.name.toLowerCase();
    if (!scalarBindings.has(key)) bad('sql-unbound-variable', `variable "@${node.name}" is not declared or bound`);
    return { value: scalarBindings.get(key), arrowType: scalarTypes.get(key) };
  }
  const bind = node => substituteVarsInAst(node, readBinding);
  const virtualTables = new Map();
  virtualTables.set('__dual', DUAL_TABLE);

  // Seed any caller-provided scalar parameters directly (allows @param even without DECLARE)
  for (const [k, v] of paramMap.entries()) {
    scalarBindings.set(k, v);
  }

  if (Array.isArray(ast.declares)) {
    for (const decl of ast.declares) {
      const low = decl.name.toLowerCase();
      if (decl.kind === 'objectSet') {
        const baseTable = tablesMap.get(decl.objectType.toLowerCase());
        if (!baseTable) {
          bad('sql-unknown-table', `DECLARE @${decl.name} references unknown object type "${decl.objectType}"`, { tableName: decl.objectType });
        }
        const override = objSetMap.has(low) ? objSetMap.get(low) : (paramMap.has(low) ? paramMap.get(low) : undefined);
        const resolvedTable = resolveObjectSetOverride(baseTable, override);
        virtualTables.set(`@${low}`, resolvedTable);
      } else {
        let val;
        const defaultExpr = opts.dialect === 'palantir' && astNeedsBinding(decl.defaultExpr)
          ? bind(decl.defaultExpr) : decl.defaultExpr;
        const sourceType = opts.dialect === 'palantir'
          ? paramMap.has(low) ? scalarTypes.get(low) : expressionSqlType(defaultExpr, [])
          : undefined;
        if (paramMap.has(low)) {
          val = paramMap.get(low);
        } else if (defaultExpr) {
          val = decl.dataType?.startsWith('DECIMAL(')
            ? numericLiteralText(defaultExpr) ?? evalConstAstExpr(defaultExpr, opts.dialect)
            : evalConstAstExpr(defaultExpr, opts.dialect);
        } else {
          val = null;
        }
        if (decl.dataType && val !== null && val !== undefined) {
          val = castValue(val, decl.dataType, false, SqlError, sourceType, opts.dialect === 'palantir');
        }
        scalarBindings.set(low, val);
        if (opts.dialect === 'palantir') {
          scalarTypes.set(low, decl.dataType ? nativeSqlType(decl.dataType) : sourceType);
        }
      }
    }
  }

  // Also bind caller-supplied objectSets directly if referenced as `@name`
  for (const [k, v] of objSetMap.entries()) {
    if (!virtualTables.has(`@${k}`) && v && typeof v === 'object') {
      if (v.objectType) {
        const baseTable = tablesMap.get(String(v.objectType).toLowerCase());
        if (baseTable) virtualTables.set(`@${k}`, resolveObjectSetOverride(baseTable, v));
      } else if (Array.isArray(v)) {
        const colMap = new Map();
        for (const r of v) {
          if (r && typeof r === 'object') {
            for (const c of Object.keys(r)) {
              if (!colMap.has(c.toLowerCase())) colMap.set(c.toLowerCase(), c);
            }
          }
        }
        virtualTables.set(`@${k}`, { name: `@${k}`, rows: v, pkColumn: null, pkIndex: null, columnMap: colMap, tableKind: 'ontology', isVirtual: true });
      }
    }
  }

  const effectiveAst = astNeedsBinding(ast) ? bind(ast) : ast;
  return { ast: effectiveAst, scalarBindings, virtualTables };
}

// --- Expression Evaluator (3-Valued SQL NULL Semantics + Subqueries + Windows) ---

function checkSqlInteger(value, type, operation) {
  const bound = type === 'Int32' ? 2147483648 : type === 'Int16' ? 32768 : type === 'Int8' ? 128 : undefined;
  if (bound !== undefined && value != null && (!Number.isInteger(value) || value < -bound || value >= bound)) {
    bad('sql-integer-overflow', `${operation} exceeds ${type}`);
  }
  return value;
}

function requireInt64(value: bigint, operation: string): bigint {
  if (!fitsInt64(value)) bad('sql-int64-overflow', `${operation} exceeds BIGINT`);
  return value;
}

function integerArithmetic(op: string, left: bigint, right: bigint): bigint | null {
  if (op === '%') return right === 0n ? null : left % right;
  const result = op === '+' ? left + right : op === '-' ? left - right : left * right;
  return requireInt64(result, op);
}

function finishIntegerAggregate(fn: string, total: bigint, count: number): number | bigint | null {
  if (count === 0) return null;
  return fn === 'AVG' ? Number(total) / count : requireInt64(total, fn);
}

function compareOperands(a: unknown, b: unknown, plan: ReturnType<typeof comparisonPlan>) {
  if (!plan) return compareValues(a, b);
  return compareValues(castComparisonValue(a, plan.left, plan.target, SqlError),
    castComparisonValue(b, plan.right, plan.target, SqlError));
}

function evalCompiled(expr, rowOrTuple, projected, groupRows, checkTimeout, depth = 0, ctx = null) {
  if (depth > MAX_AST_DEPTH) bad('sql-expression-too-deep', `exceeded max nesting depth ${MAX_AST_DEPTH}`);
  switch (expr.kind) {
    case 'literal':
      return containsSqlTimestamp(expr.arrowType) ? readTypedSqlValue(expr.value, expr.arrowType, SqlError) : expr.value;
    case 'col_single': {
      const v = rowOrTuple[expr.key];
      return readTypedSqlValue(v ?? null, expr.valueType, SqlError);
    }
    case 'col_slot': {
      const tObj = rowOrTuple[expr.slot];
      if (!tObj) return null;
      const v = tObj[expr.key];
      return readTypedSqlValue(v ?? null, expr.valueType, SqlError);
    }
    case 'col_outer': {
      const ob = ctx?.outerBindings;
      if (!ob) return null;
      const tObj = expr.outerIsSingle ? ob.rowOrTuple : ob.rowOrTuple[expr.slot];
      if (!tObj) return null;
      const v = tObj[expr.key];
      return readTypedSqlValue(v ?? null, expr.valueType, SqlError);
    }
    case 'col_null':
      return null;
    case 'col_projected':
      if (projected && Object.hasOwn(projected, expr.name)) return projected[expr.name];
      return evalCompiled(expr.fallback, rowOrTuple, null, groupRows, checkTimeout, depth, ctx);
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
          value = readTypedSqlValue(tObj[c.key], c.valueType, SqlError);
        }
      }
      return value === undefined ? null : value;
    }
    case 'field_access': {
      const base = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      if (!base || typeof base !== 'object' || Array.isArray(base)) return null;
      const f = expr.field;
      if (FORBIDDEN_OBJECT_KEYS.has(f)) bad('sql-forbidden-identifier', f);
      if (Object.hasOwn(base, f)) {
        const v = base[f];
        return v === undefined ? null : v;
      }
      const low = f.toLowerCase();
      for (const k of Object.keys(base)) {
        if (k.toLowerCase() === low) {
          const v = base[k];
          return v === undefined ? null : v;
        }
      }
      return null;
    }
    case 'index_access': {
      const base = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      const idx = evalCompiled(expr.index, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      if (base === null || base === undefined || idx === null || idx === undefined) return null;
      if (base instanceof Map) return base.get(lookupSqlMapKey(base, idx)) ?? null;
      if (Array.isArray(base)) {
        const i = Math.trunc(Number(idx));
        if (!Number.isFinite(i) || i < 0 || i >= base.length) return null;
        const v = base[i];
        return v === undefined ? null : v;
      }
      if (typeof base === 'object') {
        const key = String(idx);
        if (FORBIDDEN_OBJECT_KEYS.has(key)) bad('sql-forbidden-identifier', key);
        return Object.hasOwn(base, key) ? (base[key] ?? null) : null;
      }
      return null;
    }
    case 'window': {
      if (!ctx?.windowValues) bad('sql-window-not-allowed-here', 'window function evaluated outside SELECT');
      return ctx.windowValues[expr.winId][ctx.currentRowIdx];
    }
    case 'explode_val':
      return ctx ? (ctx.explodeVal ?? null) : null;
    case 'case': {
      if (expr.subject !== null) {
        const subj = evalCompiled(expr.subject, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
        if (subj !== null && subj !== undefined) {
          for (let i = 0; i < expr.branches.length; i++) {
            const w = evalCompiled(expr.branches[i].when, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
            if (w !== null && w !== undefined && compareOperands(subj, w, expr.branches[i].comparison) === 0) {
              return evalCompiled(expr.branches[i].then, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
            }
          }
        }
      } else {
        for (let i = 0; i < expr.branches.length; i++) {
          const w = evalCompiled(expr.branches[i].when, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
          if (w === true) {
            return evalCompiled(expr.branches[i].then, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
          }
        }
      }
      return expr.elseExpr
        ? evalCompiled(expr.elseExpr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx)
        : null;
    }
    case 'coerce': {
      // Implicit casts add no user-supplied nesting.
      const value: unknown = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth, ctx);
      return expr.comparison ? castComparisonValue(value, expr.sourceType, expr.target, SqlError)
        : castInlineValue(value, expr.sourceType, expr.target, SqlError, 'ansi');
    }
    case 'cast': {
      const literal = expr.targetType.startsWith('DECIMAL(') ? numericLiteralText(expr.expr) : undefined;
      const v = literal ?? evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      return castValue(v, expr.targetType, expr.tryCast, SqlError, expr.sourceType, expr.ansi);
    }
    case 'extract': {
      const v = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      return extractDateField(expr.field, v, SqlError);
    }
    case 'unary': {
      const v = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      if (v === null || v === undefined) return null;
      if (typeof v === 'bigint') return requireInt64(-v, 'negation');
      return v instanceof SqlDecimal ? new SqlDecimal(-v.coefficient, v.type)
        : checkSqlInteger(-Number(v), expr.checkedIntegerType, 'negation');
    }
    case 'not': {
      const v = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      if (v === null || v === undefined) return null;
      return !v;
    }
    case 'is_null': {
      const v = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      const isNull = v === null || v === undefined;
      return expr.negated ? !isNull : isNull;
    }
    case 'in': {
      const v = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      if (v === null || v === undefined) return null;
      let matched = false;
      let sawNull = false;
      if (expr.constSet !== null && !expr.constHasNull && typeof v === expr.constType) {
        matched = expr.constSet.has(v);
      } else {
        const items = expr.items;
        for (let i = 0; i < items.length; i++) {
          const iv = evalCompiled(items[i], rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
          if (iv === null || iv === undefined) {
            sawNull = true;
          } else if (compareValues(v, iv) === 0) {
            matched = true;
            break;
          }
        }
      }
      if (matched) return expr.negated ? false : true;
      if (sawNull) return null; // 3-valued SQL UNKNOWN: x NOT IN (1, NULL) -> UNKNOWN (falsy)
      return expr.negated ? true : false;
    }
    case 'in_subquery': {
      const v = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      // In ANSI mode, even NULL is not a member of an empty result. A row
      // containing NULL is different from no rows, including for NOT IN.
      const nullInput = v === null || v === undefined;
      if (nullInput && expr.scope.dialect !== 'palantir') return null;
      const subRes = evalSubqueryInExpr(expr.query, expr.scope, rowOrTuple, ctx);
      if (subRes.rows.length === 0) return expr.negated;
      if (nullInput) return null;
      const colName = subRes.columns[0];
      const plan = comparisonPlan(expr.inputType, subRes.columnTypes?.get(colName), SqlError);
      let matched = false;
      let sawNull = false;
      for (let i = 0; i < subRes.rows.length; i++) {
        checkTimeout();
        const iv = colName !== undefined ? subRes.rows[i][colName] : Object.values(subRes.rows[i])[0];
        if (iv === null || iv === undefined) {
          sawNull = true;
        } else if (compareOperands(v, iv, plan) === 0) {
          matched = true;
          break;
        }
      }
      if (matched) return expr.negated ? false : true;
      if (sawNull) return null;
      return expr.negated ? true : false;
    }
    case 'subquery_scalar': {
      const subRes = evalSubqueryInExpr(expr.query, expr.scope, rowOrTuple, ctx);
      if (subRes.rows.length === 0) return null;
      if (subRes.rows.length > 1) {
        bad('sql-subquery-cardinality', `scalar subquery returned ${subRes.rows.length} rows (expected at most 1)`);
      }
      const row0 = subRes.rows[0];
      const colName = subRes.columns[0];
      const val = colName !== undefined ? row0[colName] : Object.values(row0)[0];
      return val === undefined ? null : val;
    }
    case 'exists': {
      const subRes = evalSubqueryInExpr(expr.query, expr.scope, rowOrTuple, ctx);
      const hasAny = subRes.rows.length > 0;
      return expr.negated ? !hasAny : hasAny;
    }
    case 'like': {
      const v = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      const p = evalCompiled(expr.pattern, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      const esc = expr.escape
        ? evalCompiled(expr.escape, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx)
        : null;
      const matched = likeMatch(v, p, { escapeChar: esc, caseInsensitive: expr.caseInsensitive }, expr.strictEscape ? SqlError : undefined);
      if (matched === null) return null;
      return expr.negated ? !matched : matched;
    }
    case 'rlike': {
      const v = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      const p = evalCompiled(expr.pattern, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      if (v === null || v === undefined || p === null || p === undefined) return null;
      const re = compileBoundedRegex(String(p), SqlError);
      const matched = re.test(String(v));
      return expr.negated ? !matched : matched;
    }
    case 'between': {
      const v = evalCompiled(expr.expr, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      if (expr.ansi && v == null) return null;
      const lo = evalCompiled(expr.low, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      // BETWEEN is an AND. False dominates unknown and skips the upper bound.
      if (expr.ansi && lo != null && compareOperands(v, lo, expr.lowerComparison) < 0) return expr.negated;
      const hi = evalCompiled(expr.high, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      if (expr.ansi && hi != null && compareOperands(v, hi, expr.upperComparison) > 0) return expr.negated;
      if (v == null || lo == null || hi == null) return null;
      if (expr.ansi) return !expr.negated;
      const matched = compareValues(v, lo) >= 0 && compareValues(v, hi) <= 0;
      return expr.negated ? !matched : matched;
    }
    case 'call': {
      const args = expr.args;
      if (expr.fn === 'ARRAY_CONTAINS' && expr.ansi) {
        const arr: unknown = evalCompiled(args[0], rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
        if (arr == null) return null;
        if (!Array.isArray(arr)) bad('sql-syntax-error', 'ARRAY_CONTAINS requires an array as its first argument');
        const needle: unknown = evalCompiled(args[1], rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
        if (needle == null) return null;
        const plan = expr.comparison;
        const targetNeedle = plan ? castComparisonValue(needle, plan.right, plan.target, SqlError) : needle;
        let hasNull = false;
        for (let i = 0; i < arr.length; i++) {
          const item = arr[i];
          if (item == null) {
            hasNull = true;
          } else {
            const candidate = plan ? castComparisonValue(item, plan.left, plan.target, SqlError) : item;
            if (compareValues(candidate, targetNeedle) === 0) return true;
          }
        }
        return hasNull ? null : false;
      }
      if (expr.fn === 'NULLIF' && expr.ansi) {
        const first: unknown = evalCompiled(args[0], rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
        if (first == null) return null;
        const second: unknown = evalCompiled(args[1], rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
        return second != null && compareOperands(first, second, expr.comparison) === 0 ? null : first;
      }
      // Short-circuit IF and COALESCE for performance & safety
      if (expr.fn === 'IF') {
        if (args.length !== 3) bad('sql-syntax-error', 'IF requires 3 arguments');
        const cond = evalCompiled(args[0], rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
        return evalCompiled(cond === true ? args[1] : args[2], rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      }
      if (expr.fn === 'COALESCE' || expr.fn === 'NVL' || expr.fn === 'IFNULL') {
        for (let i = 0; i < args.length; i++) {
          const v = evalCompiled(args[i], rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
          if (v !== null && v !== undefined) return v;
        }
        return null;
      }
      const evalArgs = new Array(args.length);
      for (let i = 0; i < args.length; i++) {
        const value = evalCompiled(args[i], rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
        if (expr.nullIntolerant && value == null) return null;
        evalArgs[i] = value;
      }
      const value = evalScalarFunction(expr.fn, evalArgs, compareValues, SqlError,
        ctx?.limits?.maxOutputBytes ?? DEFAULT_SQL_LIMITS.maxOutputBytes, expr.sourceType ?? expr.sourceElementType,
        expr.matchWithoutCaptures, expr.sparkRegex, checkTimeout);
      if (expr.numericInput === 'Float32' && value != null) return Math.fround(value);
      return checkSqlInteger(value, expr.paginationType ?? expr.numericInput, expr.fn);
    }
    case 'agg': {
      if (!groupRows) bad('sql-aggregate-not-allowed-here', expr.fn);
      const n = groupRows.length;
      if (expr.fn === 'COUNT' && expr.arg.kind === 'star') return n;
      const arg = expr.arg;
      const fn = expr.fn;

      if (expr.decimalInput && expr.decimalOutput) {
        let total = 0n;
        let count = 0;
        const seen = expr.distinct ? new Set<bigint>() : undefined;
        for (let i = 0; i < n; i++) {
          checkTimeout();
          const value = evalCompiled(arg, groupRows[i], null, null, checkTimeout, depth + 1, ctx);
          if (value == null) continue;
          const decimal = castDecimal(value, expr.decimalInput);
          if (!decimal) bad('sql-decimal-overflow', 'aggregate input exceeds its DECIMAL precision');
          if (seen?.has(decimal.coefficient)) continue;
          seen?.add(decimal.coefficient);
          total += decimal.coefficient;
          count++;
        }
        if (!count) return null;
        const decimal = calculateDecimalAggregate(total, expr.decimalInput.scale, fn === 'AVG' ? count : 1, expr.decimalOutput);
        if (!decimal) bad('sql-decimal-overflow', `${fn} exceeds its DECIMAL precision`);
        return decimal;
      }

      if (expr.integerAggregate) {
        let total = 0n;
        let count = 0;
        const seen = expr.distinct ? new Set<bigint>() : undefined;
        for (let i = 0; i < n; i++) {
          checkTimeout();
          const value = evalCompiled(arg, groupRows[i], null, null, checkTimeout, depth + 1, ctx);
          if (value == null) continue;
          const integer = parseInt64(value);
          if (integer === undefined) bad('sql-int64-out-of-range', `${fn} expected an integer value`);
          if (seen?.has(integer)) continue;
          seen?.add(integer);
          total += integer;
          count += 1;
        }
        return finishIntegerAggregate(fn, total, count);
      }

      // Extended Spark SQL aggregates
      if (fn !== 'COUNT' && fn !== 'SUM' && fn !== 'AVG' && fn !== 'MIN' && fn !== 'MAX') {
        const vals = new Array(n);
        for (let i = 0; i < n; i++) {
          checkTimeout();
          vals[i] = evalCompiled(arg, groupRows[i], null, null, checkTimeout, depth + 1, ctx);
        }
        const sample = groupRows[0] ?? rowOrTuple;
        const extraArgs = (expr.extraArgs ?? []).map((a) => evalCompiled(a, sample, null, null, checkTimeout, depth + 1, ctx));
        return evalExtendedAggregate(fn, vals, expr.distinct, extraArgs, compareValues, SqlError);
      }

      if (!expr.distinct) {
        if (fn === 'COUNT') {
          let cnt = 0;
          for (let i = 0; i < n; i++) {
            checkTimeout();
            const v = evalCompiled(arg, groupRows[i], null, null, checkTimeout, depth + 1, ctx);
            if (v !== null && v !== undefined) cnt += 1;
          }
          return cnt;
        }
        if (fn === 'SUM' || fn === 'AVG') {
          let sum = 0;
          let numCount = 0;
          for (let i = 0; i < n; i++) {
            checkTimeout();
            const v = evalCompiled(arg, groupRows[i], null, null, checkTimeout, depth + 1, ctx);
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
            const v = evalCompiled(arg, groupRows[i], null, null, checkTimeout, depth + 1, ctx);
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
      }

      // DISTINCT core aggregate
      const seen = new Set();
      let cnt = 0;
      let sum = 0;
      let numCount = 0;
      let best = null;
      let hasBest = false;
      for (let i = 0; i < n; i++) {
        checkTimeout();
        const v = evalCompiled(arg, groupRows[i], null, null, checkTimeout, depth + 1, ctx);
        if (v === null || v === undefined) continue;
        const k = valueDedupeKey(v);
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
        const lv = evalCompiled(expr.left, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
        if (lv === false) return false;
        const rv = evalCompiled(expr.right, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
        if (rv === false) return false;
        if (lv === true && rv === true) return true;
        return null;
      }
      if (op === 'OR') {
        const lv = evalCompiled(expr.left, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
        if (lv === true) return true;
        const rv = evalCompiled(expr.right, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
        if (rv === true) return true;
        if (lv === false && rv === false) return false;
        return null;
      }
      const l = evalCompiled(expr.left, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      const r = evalCompiled(expr.right, rowOrTuple, projected, groupRows, checkTimeout, depth + 1, ctx);
      if (l instanceof Map || r instanceof Map) bad('sql-unsupported-construct', `operator ${op} does not accept Map values`);
      if (op === '||') {
        if (l === null || r === null || l === undefined || r === undefined) return null;
        return String(l) + String(r);
      }
      if (op === '+' || op === '-' || op === '*' || op === '/' || op === '%') {
        if (l === null || r === null || l === undefined || r === undefined) return null;
        if ((op === '/' || op === '%') && (r instanceof SqlDecimal ? r.coefficient === 0n : r === 0 || r === 0n)) {
          if (expr.failOnZeroDivisor) bad('sql-divide-by-zero', `operator ${op} requires a nonzero divisor`);
          return null;
        }
        if (isDecimalType(expr.arithmeticType)) {
          const result = calculateDecimal(op, l, r, expr.arithmeticType);
          if (!result) bad('sql-decimal-overflow', `operator ${op} exceeds its DECIMAL precision`);
          return result;
        }
        if (op !== '/' && (expr.arithmeticType === 'Int64'
            || (expr.arithmeticType === undefined && (typeof l === 'bigint' || typeof r === 'bigint')))) {
          const lhs = parseInt64(l);
          const rhs = parseInt64(r);
          if (lhs !== undefined && rhs !== undefined) return integerArithmetic(op, lhs, rhs);
        }
        const ln = typeof l === 'number' ? l : Number(l);
        const rn = typeof r === 'number' ? r : Number(r);
        if (!Number.isFinite(ln) || !Number.isFinite(rn)) return null;
        if ((op === '/' || op === '%') && rn === 0) return null;
        const left = expr.arithmeticType === 'Float32' ? Math.fround(ln) : ln;
        const right = expr.arithmeticType === 'Float32' ? Math.fround(rn) : rn;
        const value = op === '+' ? left + right : op === '-' ? left - right : op === '*' ? left * right
          : op === '/' ? left / right : left % right;
        const rounded = expr.arithmeticType === 'Float32' ? Math.fround(value)
          : checkSqlInteger(value, expr.arithmeticType, op);
        return op === '%' && Object.is(rounded, -0) ? 0 : rounded;
      }
      if (l == null || r == null) return op === '<=>' ? l == null && r == null : null;
      const cmp = compareOperands(l, r, expr.comparison);
      if (op === '=' || op === '<=>') return cmp === 0;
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

function evalPredicates(preds, rowOrTuple, checkTimeout, ctx = null) {
  for (let i = 0; i < preds.length; i++) {
    if (evalCompiled(preds[i], rowOrTuple, null, null, checkTimeout, 0, ctx) !== true) return false;
  }
  return true;
}

function setSafeProp(obj, key, value) {
  assertSafeSqlIdent(key);
  Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
}

// --- Correlated & Uncorrelated Subquery Helper ---

function subqueryHasOuterRef(ast, outerScope) {
  if (!ast || !outerScope) return false;
  const aliases = outerScope.aliasToSlot;
  // Quick structural check: look for any column referencing an outer alias not shadowed locally
  const localAliases = new Set();
  const collectLocals = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.kind === 'select') {
      if (node.from?.alias) localAliases.add(node.from.alias.toLowerCase());
      for (const j of (node.joins ?? [])) if (j.alias) localAliases.add(j.alias.toLowerCase());
    } else if (node.kind === 'set_op') {
      collectLocals(node.left);
      collectLocals(node.right);
    }
  };
  collectLocals(ast);

  const visit = (node) => {
    if (!node || typeof node !== 'object') return false;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) if (visit(node[i])) return true;
      return false;
    }
    if (node.kind === 'column') {
      if (node.table) {
        const tl = node.table.toLowerCase();
        if (!localAliases.has(tl) && aliases.has(tl)) return true;
      }
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'from' || k === 'joins') continue;
      if (v && typeof v === 'object' && visit(v)) return true;
    }
    return false;
  };
  return visit(ast);
}

function evalSubqueryInExpr(subAst, outerScope, rowOrTuple, ctx) {
  if (!ctx) bad('sql-unsupported-construct', 'subquery requires execution context');
  const isCorr = ctx.subqueryBindings?.get(subAst)?.correlated ?? subqueryHasOuterRef(subAst, outerScope);
  if (!isCorr && ctx.uncorrelatedCache.has(subAst)) {
    return ctx.uncorrelatedCache.get(subAst);
  }
  const subCtx = {
    ...ctx,
    outerBindings: isCorr ? { scope: outerScope, rowOrTuple } : null,
    outerScope: isCorr ? outerScope : null,
  };
  const res = executeQueryNode(subAst, subCtx);
  if (!isCorr) ctx.uncorrelatedCache.set(subAst, res);
  return res;
}

// --- Physical Execution Operators ---

function executeTableScan(scan, visible, tickScan, checkTimeout, maxCollect = Infinity, ctx = null) {
  if (scan.emptyResult || maxCollect <= 0) return [];
  const table = scan.table;
  const skipVis = Boolean(table.isVirtual);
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
      if (!skipVis && !visible(row)) continue;
      if (hasResidual && !evalPredicates(residual, row, checkTimeout, ctx)) continue;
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
        if (!skipVis && !visible(row)) continue;
        if (hasResidual && !evalPredicates(residual, row, checkTimeout, ctx)) continue;
        out.push(row);
        if (out.length >= maxCollect) return out;
      }
    }
    if (!needFallback) return out;
    out.length = 0;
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
        if (!skipVis && !visible(row)) continue;
        if (hasResidual && !evalPredicates(residual, row, checkTimeout, ctx)) continue;
        out.push(row);
        if (out.length >= maxCollect) break;
      }
      return out;
    }
  }

  // Table scan (direct or fallback)
  const rows = table.rows;
  const filters = scan.accessPath === 'table-scan' ? residual : scan.allCompiledPushed;
  const hasFilters = filters.length > 0;
  for (let i = 0; i < rows.length; i++) {
    tickScan(1);
    checkTimeout();
    const row = rows[i];
    if (!skipVis && !visible(row)) continue;
    if (hasFilters && !evalPredicates(filters, row, checkTimeout, ctx)) continue;
    out.push(row);
    if (out.length >= maxCollect) break;
  }
  return out;
}

function executeIndexOrderScan(table, col, dir, limit, offset, visible, tickScan, checkTimeout) {
  const index = getExistingRangeIndex(table, col);
  if (!index || index.valueType === 'mixed') return null;
  const skipVis = Boolean(table.isVirtual);
  const maxNeeded = limit + offset;
  if (maxNeeded <= 0) return [];
  const collected = [];
  const { entries, nullRows } = index;

  const collectNulls = () => {
    for (let i = 0; i < nullRows.length && collected.length < maxNeeded; i++) {
      tickScan(1);
      checkTimeout();
      const row = nullRows[i];
      if (skipVis || visible(row)) collected.push(row);
    }
  };

  if (dir === 'ASC') {
    collectNulls();
    for (let i = 0; i < entries.length && collected.length < maxNeeded; i++) {
      tickScan(1);
      checkTimeout();
      const row = entries[i].row;
      if (skipVis || visible(row)) collected.push(row);
    }
  } else {
    let hi = entries.length - 1;
    while (hi >= 0 && collected.length < maxNeeded) {
      const val = entries[hi].value;
      let lo = hi;
      while (lo > 0 && entries[lo - 1].value === val) lo -= 1;
      for (let i = lo; i <= hi && collected.length < maxNeeded; i++) {
        tickScan(1);
        checkTimeout();
        const row = entries[i].row;
        if (skipVis || visible(row)) collected.push(row);
      }
      hi = lo - 1;
    }
    if (collected.length < maxNeeded) collectNulls();
  }

  return offset > 0 ? collected.slice(offset, offset + limit) : collected.slice(0, limit);
}

// --- Equi-Hash Join, Index-Probe Join, RIGHT / FULL OUTER / CROSS Join ---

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
    } else if (v instanceof Uint8Array) {
      part = `x:${encodeSqlBinary(v)}`;
    } else if (v instanceof SqlTimestamp) {
      part = `t:${v.microsSinceEpoch}`;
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
  let key = val instanceof SqlTimestamp ? val.microsSinceEpoch : val;
  const buckets = val instanceof Uint8Array ? (jm.binaryMap ??= new Map()) : jm.map;
  if (val instanceof Uint8Array) {
    key = encodeSqlBinary(val);
  } else if (typeof val === 'number') {
    jm.hasNumbers = true;
    if (val === 0) key = 0;
  } else if (typeof val === 'string') {
    jm.hasStrings = true;
    if (!jm.hasNonCanonicalNumericStrings && NUMERIC_STRING_RE.test(val.trim())) {
      const num = Number(val);
      if (Number.isFinite(num) && String(num) !== val) jm.hasNonCanonicalNumericStrings = true;
    }
  }
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = [item];
    buckets.set(key, bucket);
  } else {
    bucket.push(item);
  }
}

function cloneTupleWithRight(leftTuple, rightSlot, rightRow) {
  const next = leftTuple.slice();
  next[rightSlot] = rightRow;
  return next;
}

function makeNullLeftTuple(slotCount, rightSlot, rightRow) {
  const tuple = new Array(slotCount);
  for (let i = 0; i < rightSlot; i++) tuple[i] = EMPTY_ROW;
  tuple[rightSlot] = rightRow;
  return tuple;
}

function executeJoinStep(working, joinStep, slotCount, visible, tickScan, checkTimeout, ctx = null) {
  const { kind, rightSlot, rightScan, equiKeys, residualOnCompiled, strategy } = joinStep;
  const hasResidualOn = residualOnCompiled.length > 0;
  const existenceJoin = kind === 'semi' || kind === 'anti';
  const finishLeft = (out, leftTuple, matched) => {
    if (existenceJoin) {
      if (matched === (kind === 'semi')) out.push(leftTuple);
    } else if (!matched && kind === 'left') {
      out.push(cloneTupleWithRight(leftTuple, rightSlot, EMPTY_ROW));
    }
  };

  // --- CROSS JOIN ---
  if (kind === 'cross') {
    if (working.length === 0) return [];
    const rightRows = executeTableScan(rightScan, visible, tickScan, checkTimeout, Infinity, ctx);
    const out = [];
    for (let li = 0; li < working.length; li++) {
      const leftTuple = working[li];
      for (let ri = 0; ri < rightRows.length; ri++) {
        tickScan(1);
        checkTimeout();
        out.push(cloneTupleWithRight(leftTuple, rightSlot, rightRows[ri]));
      }
    }
    return out;
  }

  // Empty left side handling:
  // Only RIGHT and FULL joins can produce rows with no left input.
  if (working.length === 0) {
    if (kind !== 'right' && kind !== 'full') return [];
    const rightRows = executeTableScan(rightScan, visible, tickScan, checkTimeout, Infinity, ctx);
    const out = new Array(rightRows.length);
    for (let ri = 0; ri < rightRows.length; ri++) {
      checkTimeout();
      out[ri] = makeNullLeftTuple(slotCount, rightSlot, rightRows[ri]);
    }
    return out;
  }

  // --- RIGHT / FULL OUTER JOIN (O(N+M) Equi-Hash Join + Nested-Loop Fallback) ---
  if (kind === 'right' || kind === 'full') {
    const rightRows = executeTableScan(rightScan, visible, tickScan, checkTimeout, Infinity, ctx);
    const matchedLeft = kind === 'full' ? new Uint8Array(working.length) : null;
    const out = [];

    if (strategy === 'hash-join' && equiKeys.length > 0) {
      if (equiKeys.length === 1) {
        const leftKeyExpr = equiKeys[0].leftCompiled;
        const rightKeyExpr = equiKeys[0].rightCompiled;
        const jm = makeSingleJoinMap();
        for (let li = 0; li < working.length; li++) {
          checkTimeout();
          const lv = evalCompiled(leftKeyExpr, working[li], null, null, checkTimeout, 0, ctx);
          addSingleJoinEntry(jm, lv, li);
        }
        if (!jm.hasNonCanonicalNumericStrings) {
          for (let ri = 0; ri < rightRows.length; ri++) {
            checkTimeout();
            const rr = rightRows[ri];
            const rv = evalCompiled(rightKeyExpr, rr, null, null, checkTimeout, 0, ctx);
            let rightMatched = false;
            if (rv !== null && rv !== undefined) {
              const bucket = probeHashIndex(jm, rv);
              if (bucket && bucket.length > 0) {
                for (let bi = 0; bi < bucket.length; bi++) {
                  if (bi > 0) tickScan(1);
                  checkTimeout();
                  const li = bucket[bi];
                  const candidate = cloneTupleWithRight(working[li], rightSlot, rr);
                  if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout, ctx)) {
                    out.push(candidate);
                    rightMatched = true;
                    if (matchedLeft) matchedLeft[li] = 1;
                  }
                }
              }
            }
            if (!rightMatched) {
              out.push(makeNullLeftTuple(slotCount, rightSlot, rr));
            }
          }
          if (matchedLeft) {
            for (let li = 0; li < working.length; li++) {
              if (!matchedLeft[li]) out.push(cloneTupleWithRight(working[li], rightSlot, EMPTY_ROW));
            }
          }
          return out;
        }
      }

      // Composite-key (or non-canonical numeric) hash join for RIGHT / FULL
      const keyCount = equiKeys.length;
      const tmpVals = new Array(keyCount);
      const map = new Map();
      for (let li = 0; li < working.length; li++) {
        checkTimeout();
        let hasNull = false;
        for (let k = 0; k < keyCount; k++) {
          const v = evalCompiled(equiKeys[k].leftCompiled, working[li], null, null, checkTimeout, 0, ctx);
          if (v === null || v === undefined) { hasNull = true; break; }
          tmpVals[k] = v;
        }
        if (hasNull) continue;
        const hk = makeCompositeHashKey(tmpVals);
        if (hk === null) continue;
        const entry = { li, keys: tmpVals.slice() };
        let bucket = map.get(hk);
        if (!bucket) { bucket = [entry]; map.set(hk, bucket); }
        else bucket.push(entry);
      }
      for (let ri = 0; ri < rightRows.length; ri++) {
        checkTimeout();
        const rr = rightRows[ri];
        let hasNull = false;
        for (let k = 0; k < keyCount; k++) {
          const v = evalCompiled(equiKeys[k].rightCompiled, rr, null, null, checkTimeout, 0, ctx);
          if (v === null || v === undefined) { hasNull = true; break; }
          tmpVals[k] = v;
        }
        let rightMatched = false;
        if (!hasNull) {
          const hk = makeCompositeHashKey(tmpVals);
          const bucket = hk !== null ? map.get(hk) : undefined;
          if (bucket) {
            for (let bi = 0; bi < bucket.length; bi++) {
              if (bi > 0) tickScan(1);
              checkTimeout();
              const bEntry = bucket[bi];
              let eq = true;
              for (let k = 0; k < keyCount; k++) {
                if (compareValues(bEntry.keys[k], tmpVals[k]) !== 0) { eq = false; break; }
              }
              if (!eq) continue;
              const candidate = cloneTupleWithRight(working[bEntry.li], rightSlot, rr);
              if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout, ctx)) {
                out.push(candidate);
                rightMatched = true;
                if (matchedLeft) matchedLeft[bEntry.li] = 1;
              }
            }
          }
        }
        if (!rightMatched) out.push(makeNullLeftTuple(slotCount, rightSlot, rr));
      }
      if (matchedLeft) {
        for (let li = 0; li < working.length; li++) {
          if (!matchedLeft[li]) out.push(cloneTupleWithRight(working[li], rightSlot, EMPTY_ROW));
        }
      }
      return out;
    }

    // Nested-loop fallback for non-equi RIGHT / FULL JOIN
    for (let ri = 0; ri < rightRows.length; ri++) {
      const rr = rightRows[ri];
      let rightMatched = false;
      for (let li = 0; li < working.length; li++) {
        tickScan(1);
        checkTimeout();
        const candidate = cloneTupleWithRight(working[li], rightSlot, rr);
        if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout, ctx)) {
          out.push(candidate);
          rightMatched = true;
          if (matchedLeft) matchedLeft[li] = 1;
        }
      }
      if (!rightMatched) out.push(makeNullLeftTuple(slotCount, rightSlot, rr));
    }
    if (matchedLeft) {
      for (let li = 0; li < working.length; li++) {
        if (!matchedLeft[li]) out.push(cloneTupleWithRight(working[li], rightSlot, EMPTY_ROW));
      }
    }
    return out;
  }

  // --- Nested-loop fallback for left-driven joins ---
  if (strategy !== 'hash-join' || equiKeys.length === 0) {
    const rightRows = executeTableScan(rightScan, visible, tickScan, checkTimeout, Infinity, ctx);
    const out = [];
    for (let li = 0; li < working.length; li++) {
      const leftTuple = working[li];
      let matched = false;
      for (let ri = 0; ri < rightRows.length; ri++) {
        tickScan(1);
        checkTimeout();
        const candidate = cloneTupleWithRight(leftTuple, rightSlot, rightRows[ri]);
        if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout, ctx)) {
          matched = true;
          if (existenceJoin) break;
          out.push(candidate);
        }
      }
      finishLeft(out, leftTuple, matched);
    }
    return out;
  }

  // Fast short-circuit when right scan is statically empty
  if (rightScan.emptyResult) {
    if (kind === 'inner' || kind === 'semi') return [];
    if (kind === 'anti') return working;
    const out = new Array(working.length);
    for (let li = 0; li < working.length; li++) {
      out[li] = cloneTupleWithRight(working[li], rightSlot, EMPTY_ROW);
    }
    return out;
  }

  // --- Index-Probe Hash Join (O(|left| * fanout) without full right scan!) ---
  if (equiKeys.length === 1 && equiKeys[0].rightColumn) {
    const rightTable = rightScan.table;
    const skipRightVis = Boolean(rightTable.isVirtual);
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
        const lv = evalCompiled(leftKeyExpr, leftTuple, null, null, checkTimeout, 0, ctx);
        let matched = false;
        if (lv !== null && lv !== undefined) {
          const rr = pkIndex.get(String(lv));
          if (rr) {
            tickScan(1);
            if (
              compareValues(lv, rr[rightCol]) === 0
              && (skipRightVis || visible(rr))
              && (!hasRightFilters || evalPredicates(rightFilters, rr, checkTimeout, ctx))
            ) {
              const candidate = cloneTupleWithRight(leftTuple, rightSlot, rr);
              if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout, ctx)) {
                matched = true;
                if (!existenceJoin) out.push(candidate);
              }
            }
          }
        }
        finishLeft(out, leftTuple, matched);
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
        const lv = evalCompiled(leftKeyExpr, leftTuple, null, null, checkTimeout, 0, ctx);
        let matched = false;
        if (lv !== null && lv !== undefined) {
          const bucket = probeHashIndex(hashIdx, lv);
          if (bucket === null) { fallbackToFull = true; break; }
          for (let bi = 0; bi < bucket.length; bi++) {
            tickScan(1);
            checkTimeout();
            const rr = bucket[bi];
            if (!skipRightVis && !visible(rr)) continue;
            if (hasRightFilters && !evalPredicates(rightFilters, rr, checkTimeout, ctx)) continue;
            const candidate = cloneTupleWithRight(leftTuple, rightSlot, rr);
            if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout, ctx)) {
              matched = true;
              if (existenceJoin) break;
              out.push(candidate);
            }
          }
        }
        finishLeft(out, leftTuple, matched);
      }
      if (!fallbackToFull) return out;
    }
  }

  // --- Standard equi-hash join for left-driven joins ---
  const rightRows = executeTableScan(rightScan, visible, tickScan, checkTimeout, Infinity, ctx);
  if (rightRows.length === 0) {
    if (kind === 'inner' || kind === 'semi') return [];
    if (kind === 'anti') return working;
  }

  const isSingleKey = equiKeys.length === 1;
  const out = [];

  if (isSingleKey) {
    const leftKeyExpr = equiKeys[0].leftCompiled;
    const rightKeyExpr = equiKeys[0].rightCompiled;
    const buildRight = kind !== 'inner' || rightRows.length <= working.length;

    if (buildRight) {
      const jm = makeSingleJoinMap();
      for (let ri = 0; ri < rightRows.length; ri++) {
        checkTimeout();
        const rr = rightRows[ri];
        const rv = evalCompiled(rightKeyExpr, rr, null, null, checkTimeout, 0, ctx);
        addSingleJoinEntry(jm, rv, rr);
      }

      if (!jm.hasNonCanonicalNumericStrings) {
        for (let li = 0; li < working.length; li++) {
          checkTimeout();
          const leftTuple = working[li];
          const lv = evalCompiled(leftKeyExpr, leftTuple, null, null, checkTimeout, 0, ctx);
          let matched = false;
          if (lv !== null && lv !== undefined) {
            const bucket = probeHashIndex(jm, lv);
            if (bucket && bucket.length > 0) {
              for (let bi = 0; bi < bucket.length; bi++) {
                if (bi > 0) tickScan(1);
                checkTimeout();
                const candidate = cloneTupleWithRight(leftTuple, rightSlot, bucket[bi]);
                if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout, ctx)) {
                  matched = true;
                  if (existenceJoin) break;
                  out.push(candidate);
                }
              }
            }
          }
          finishLeft(out, leftTuple, matched);
        }
        return out;
      }
    } else {
      const jm = makeSingleJoinMap();
      for (let li = 0; li < working.length; li++) {
        checkTimeout();
        const lt = working[li];
        const lv = evalCompiled(leftKeyExpr, lt, null, null, checkTimeout, 0, ctx);
        addSingleJoinEntry(jm, lv, lt);
      }
      if (!jm.hasNonCanonicalNumericStrings) {
        for (let ri = 0; ri < rightRows.length; ri++) {
          checkTimeout();
          const rr = rightRows[ri];
          const rv = evalCompiled(rightKeyExpr, rr, null, null, checkTimeout, 0, ctx);
          if (rv === null || rv === undefined) continue;
          const bucket = probeHashIndex(jm, rv);
          if (!bucket || bucket.length === 0) continue;
          for (let bi = 0; bi < bucket.length; bi++) {
            if (bi > 0) tickScan(1);
            checkTimeout();
            const candidate = cloneTupleWithRight(bucket[bi], rightSlot, rr);
            if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout, ctx)) {
              out.push(candidate);
            }
          }
        }
        return out;
      }
    }
  }

  // Composite multi-key Equi-Hash Join
  const keyCount = equiKeys.length;
  const buildRight = kind !== 'inner' || rightRows.length <= working.length;
  const tmpVals = new Array(keyCount);

  if (buildRight) {
    const map = new Map();
    for (let ri = 0; ri < rightRows.length; ri++) {
      checkTimeout();
      const rr = rightRows[ri];
      let hasNull = false;
      for (let k = 0; k < keyCount; k++) {
        const v = evalCompiled(equiKeys[k].rightCompiled, rr, null, null, checkTimeout, 0, ctx);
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
        const v = evalCompiled(equiKeys[k].leftCompiled, leftTuple, null, null, checkTimeout, 0, ctx);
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
            if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout, ctx)) {
              matched = true;
              if (existenceJoin) break;
              out.push(candidate);
            }
          }
        }
      }
      finishLeft(out, leftTuple, matched);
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
      const v = evalCompiled(equiKeys[k].leftCompiled, lt, null, null, checkTimeout, 0, ctx);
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
      const v = evalCompiled(equiKeys[k].rightCompiled, rr, null, null, checkTimeout, 0, ctx);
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
      if (!hasResidualOn || evalPredicates(residualOnCompiled, candidate, checkTimeout, ctx)) {
        out.push(candidate);
      }
    }
  }
  return out;
}

// --- Window Function Evaluator ---

function compareSortVal(a, b, desc, nulls, collator = null) {
  const aNull = a === null || a === undefined;
  const bNull = b === null || b === undefined;
  if (aNull && bNull) return 0;
  if (nulls === 'FIRST') {
    if (aNull) return -1;
    if (bNull) return 1;
  } else if (nulls === 'LAST') {
    if (aNull) return 1;
    if (bNull) return -1;
  }
  const c = collator ? compareCollated(a, b, collator, compareValues) : compareValues(a, b);
  return desc ? -c : c;
}

function rangeFrameBoundary(bound, decorated, spec, upper) {
  const m = decorated.length;
  if (bound.kind === 'unbounded_preceding') return () => 0;
  if (bound.kind === 'unbounded_following') return () => m - 1;
  const offset = bound.offset;
  const { rangeOrderType } = spec;
  const numericOffset = offset !== undefined;
  const dateKeys = numericOffset && rangeOrderType === 'Date32';
  const { decimalOffset } = bound;
  const direction = bound.kind === 'preceding' ? -1 : 1;
  const columns = numericOffset ? 1 : spec.orderBy.length;
  const descending = spec.orderBy[0]?.dir === 'DESC';

  function keyAt(index, column) {
    const key = decorated[index].orderKeys?.[column];
    return dateKeys && key != null ? Date.parse(key) : key;
  }

  return index => {
    let shifted;
    if (numericOffset) {
      const key = keyAt(index, 0);
      const sign = descending ? -direction : direction;
      if (key == null) shifted = null;
      else if (decimalOffset || key instanceof SqlDecimal) {
        const value = decimalOffset ? castDecimal(key, decimalOffset.type) : key;
        if (!(value instanceof SqlDecimal)) bad('sql-decimal-overflow', 'RANGE key exceeds its ORDER BY DECIMAL precision');
        const step = decimalOffset ?? castDecimal(bound.raw, value.type);
        if (!step) bad('sql-decimal-overflow', 'RANGE offset exceeds its ORDER BY DECIMAL precision');
        // Boundary addition is used only for comparison. It can exceed the stored key's precision.
        shifted = new SqlDecimal(value.coefficient + BigInt(sign) * step.coefficient, value.type);
      } else if (typeof key === 'bigint') {
        const step = bound.integerOffset ?? parseInt64(bound.raw);
        if (step === undefined) bad('sql-invalid-argument', 'RANGE with BIGINT ordering requires a BIGINT offset');
        // The comparison boundary may lie outside the range of a stored BIGINT.
        shifted = key + BigInt(sign) * step;
      } else if (typeof key === 'number' && Number.isFinite(key)) {
        const step = dateKeys ? offset * 86_400_000
          : typeof rangeOrderType === 'string' && rangeOrderType.startsWith('Int') ? Math.trunc(offset) : offset;
        shifted = rangeOrderType === 'Float32'
          ? Math.fround(key + sign * Math.fround(step)) : key + sign * step;
      } else {
        bad('sql-invalid-argument', 'RANGE offsets require numeric or DATE ordering');
      }
    }

    // Lower and upper insertion points among equal peers are different.
    let left = 0;
    let right = m;
    while (left < right) {
      const mid = left + ((right - left) >>> 1);
      let comparison = 0;
      for (let col = 0; col < columns && comparison === 0; col++) {
        const { dir, nulls } = spec.orderBy[col];
        const target = numericOffset ? shifted : keyAt(index, col);
        comparison = compareSortVal(keyAt(mid, col), target, dir === 'DESC', nulls, collatorsOf(spec)[col]);
      }
      if (comparison < 0 || (upper && comparison === 0)) left = mid + 1;
      else right = mid;
    }
    return upper ? left - 1 : left;
  };
}

// Maintain multiplicities while the frame moves. A duplicate leaving the
// frame must not remove a key that is still present in a later row.
function windowDistinctCounts(values: unknown[], checkTimeout: () => void) {
  const counts = new Map<string, number>();
  let start = 0;
  let end = 0;
  return (lo: number, hi: number) => {
    if (lo < start || hi + 1 < end || lo >= end) {
      counts.clear();
      start = end = lo;
    }
    while (start < lo) {
      checkTimeout();
      const value = values[start++];
      if (value == null) continue;
      const key = valueDedupeKey(value);
      const count = counts.get(key)!;
      if (count === 1) counts.delete(key);
      else counts.set(key, count - 1);
    }
    while (end <= hi) {
      checkTimeout();
      const value = values[end++];
      if (value == null) continue;
      const key = valueDedupeKey(value);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts.size;
  };
}

function exactWindowAggregate(values, spec, checkTimeout) {
  const { decimalInput, decimalOutput, fn, distinct, integerAggregate } = spec;
  if (!decimalOutput && !integerAggregate) return undefined;
  function finish(total: bigint, count: number) {
    if (integerAggregate) return finishIntegerAggregate(fn, total, count);
    if (!count) return null;
    const result = calculateDecimalAggregate(total, decimalInput.scale, fn === 'AVG' ? count : 1, decimalOutput);
    if (!result) bad('sql-decimal-overflow', `${fn} exceeds its DECIMAL precision`);
    return result;
  }
  const coefficients = values.map(value => {
    checkTimeout();
    if (value == null) return null;
    if (integerAggregate) {
      const integer = parseInt64(value);
      if (integer === undefined) bad('sql-int64-out-of-range', `${fn} expected an integer value`);
      return integer;
    }
    const decimal = castDecimal(value, decimalInput);
    if (!decimal) bad('sql-decimal-overflow', 'aggregate input exceeds its DECIMAL precision');
    return decimal.coefficient;
  });
  if (distinct) {
    return (lo: number, hi: number) => {
      const seen = new Set<bigint>();
      let total = 0n;
      for (let i = lo; i <= hi; i++) {
        checkTimeout();
        const coefficient = coefficients[i];
        if (coefficient == null || seen.has(coefficient)) continue;
        seen.add(coefficient);
        total += coefficient;
      }
      return finish(total, seen.size);
    };
  }

  // Prefix totals keep cumulative and moving exact windows linear in the number of rows.
  const totals = [0n];
  const counts = [0];
  for (const coefficient of coefficients) {
    checkTimeout();
    totals.push(totals[totals.length - 1] + (coefficient ?? 0n));
    counts.push(counts[counts.length - 1] + (coefficient == null ? 0 : 1));
  }
  return (lo: number, hi: number) =>
    finish(totals[hi + 1] - totals[lo], counts[hi + 1] - counts[lo]);
}

function evaluateWindowSpecs(windowSpecs, items, getRow, getGroupRows, checkTimeout, ctx) {
  const n = items.length;
  const results = windowSpecs.map(() => new Array(n).fill(null));

  for (let w = 0; w < windowSpecs.length; w++) {
    const spec = windowSpecs[w];
    const outArr = results[w];
    if (n === 0) continue;

    // 1. Partition row indices
    const partitions = new Map();
    if (spec.partitionBy.length === 0) {
      const all = new Array(n);
      for (let i = 0; i < n; i++) all[i] = i;
      partitions.set('__all__', all);
    } else {
      for (let i = 0; i < n; i++) {
        checkTimeout();
        const row = getRow(items[i]);
        const grp = getGroupRows ? getGroupRows(items[i]) : null;
        const pVals = new Array(spec.partitionBy.length);
        for (let p = 0; p < spec.partitionBy.length; p++) {
          pVals[p] = evalCompiled(spec.partitionBy[p], row, null, grp, checkTimeout, 0, ctx);
        }
        const key = pVals.length === 1
          ? (pVals[0] == null ? null : valueDedupeKey(pVals[0]))
          : JSON.stringify(pVals.map(v => v == null ? null : valueDedupeKey(v)));
        let part = partitions.get(key);
        if (!part) { part = [i]; partitions.set(key, part); }
        else part.push(i);
      }
    }

    const hasOrder = spec.orderBy.length > 0;
    const dirs = spec.orderBy.map((o) => o.dir === 'DESC');
    const nullsOpts = spec.orderBy.map((o) => o.nulls ?? null);
    const collators = collatorsOf(spec);

    // 2. Sort each partition and evaluate the window function
    for (const partIdxs of partitions.values()) {
      const m = partIdxs.length;
      const decorated = new Array(m);
      for (let i = 0; i < m; i++) {
        checkTimeout();
        const rowIdx = partIdxs[i];
        const row = getRow(items[rowIdx]);
        const grp = getGroupRows ? getGroupRows(items[rowIdx]) : null;
        let orderKeys = null;
        if (hasOrder) {
          orderKeys = new Array(spec.orderBy.length);
          for (let k = 0; k < spec.orderBy.length; k++) {
            orderKeys[k] = evalCompiled(spec.orderBy[k].expr, row, null, grp, checkTimeout, 0, ctx);
          }
        }
        decorated[i] = { rowIdx, seq: i, orderKeys };
      }

      if (hasOrder) {
        decorated.sort((a, b) => {
          for (let k = 0; k < dirs.length; k++) {
            const c = compareSortVal(a.orderKeys[k], b.orderKeys[k], dirs[k], nullsOpts[k], collators[k]);
            if (c !== 0) return c;
          }
          return a.seq - b.seq;
        });
      }

      const peersEqual = (a, b) => {
        if (!hasOrder) return true;
        for (let k = 0; k < dirs.length; k++) {
          const ak = a.orderKeys[k];
          const bk = b.orderKeys[k];
          const c = collators[k] && ak != null && bk != null
            ? compareCollated(ak, bk, collators[k], compareValues) : compareValues(ak, bk);
          if (c !== 0) return false;
        }
        return true;
      };

      const evalArgAt = (posIdx, argIdx) => {
        const item = items[decorated[posIdx].rowIdx];
        const arg = spec.args[argIdx];
        if (!arg) return null;
        if (arg.kind === 'star') return 1;
        return evalCompiled(arg, getRow(item), null, getGroupRows ? getGroupRows(item) : null, checkTimeout, 0, ctx);
      };

      function collectWindowInput(countStar = false) {
        const values = new Array(m);
        const indexNonNulls = spec.ignoreNulls || (spec.fn === 'COUNT' && !countStar && !spec.distinct);
        const nonNulls = indexNonNulls ? { preceding: new Uint32Array(m + 1), positions: [] } : null;
        for (let i = 0; i < m; i++) {
          checkTimeout();
          values[i] = countStar ? 1 : evalArgAt(i, 0);
          if (nonNulls) {
            if (values[i] != null) nonNulls.positions.push(i);
            nonNulls.preceding[i + 1] = nonNulls.positions.length;
          }
        }
        return { values, nonNulls };
      }

      const fn = spec.fn;
      if (fn === 'ROW_NUMBER') {
        for (let i = 0; i < m; i++) outArr[decorated[i].rowIdx] = i + 1;
      } else if (fn === 'RANK') {
        let rank = 1;
        for (let i = 0; i < m; i++) {
          if (i > 0 && !peersEqual(decorated[i - 1], decorated[i])) rank = i + 1;
          outArr[decorated[i].rowIdx] = rank;
        }
      } else if (fn === 'DENSE_RANK') {
        let rank = 1;
        for (let i = 0; i < m; i++) {
          if (i > 0 && !peersEqual(decorated[i - 1], decorated[i])) rank += 1;
          outArr[decorated[i].rowIdx] = rank;
        }
      } else if (fn === 'NTILE') {
        const buckets = Math.trunc(Number(evalArgAt(0, 0)));
        if (!Number.isInteger(buckets) || buckets < 1) bad('sql-invalid-argument', 'NTILE requires a positive integer');
        const base = Math.floor(m / buckets);
        const extra = m % buckets;
        let idx = 0;
        for (let b = 1; b <= buckets && idx < m; b++) {
          const sz = base + (b <= extra ? 1 : 0);
          for (let c = 0; c < sz && idx < m; c++, idx++) {
            outArr[decorated[idx].rowIdx] = b;
          }
        }
      } else if (fn === 'LAG' || fn === 'LEAD') {
        const dirSign = fn === 'LAG' ? -1 : 1;
        const input = spec.ignoreNulls && spec.relativeOffset !== 0 ? collectWindowInput() : null;
        for (let i = 0; i < m; i++) {
          checkTimeout();
          const offset = spec.relativeOffset ?? (spec.args.length >= 2 ? Math.trunc(Number(evalArgAt(i, 1))) : 1);
          const delta = dirSign * offset;
          const nonNulls = input?.nonNulls;
          // A nonzero offset counts the rows strictly before or after the current row.
          const target = nonNulls && delta !== 0
            ? nonNulls.positions[delta < 0 ? nonNulls.preceding[i] + delta : nonNulls.preceding[i + 1] + delta - 1]
            : i + delta;
          if (target >= 0 && target < m) {
            outArr[decorated[i].rowIdx] = input ? input.values[target] : evalArgAt(target, 0);
          } else {
            let fallback = spec.args.length >= 3 ? evalArgAt(i, 2) : null;
            if (fallback != null && spec.decimalInput) {
              fallback = castDecimal(numericLiteralText(spec.args[2]) ?? fallback, spec.decimalInput);
              if (!fallback) bad('sql-decimal-overflow', `${fn} default exceeds its DECIMAL precision`);
            }
            outArr[decorated[i].rowIdx] = fallback;
          }
        }
      } else if (fn === 'FIRST_VALUE' || fn === 'LAST_VALUE' || fn === 'NTH_VALUE' || WINDOW_AGGREGATE_FUNC_NAMES.has(fn)) {
        const isCountStar = fn === 'COUNT' && spec.args[0]?.kind === 'star';
        const { values: vals, nonNulls } = collectWindowInput(isCountStar);
        const frame = spec.frame ?? {
          mode: 'RANGE',
          start: { kind: 'unbounded_preceding' },
          end: { kind: hasOrder ? 'current_row' : 'unbounded_following' },
        };
        const rangeStart = frame.mode === 'RANGE' ? rangeFrameBoundary(frame.start, decorated, spec, false) : null;
        const rangeEnd = frame.mode === 'RANGE' ? rangeFrameBoundary(frame.end, decorated, spec, true) : null;
        const rowBoundary = (bound, i) => {
          switch (bound.kind) {
            case 'unbounded_preceding': return 0;
            case 'unbounded_following': return m - 1;
            case 'preceding': return i - bound.offset;
            case 'following': return i + bound.offset;
            default: return i;
          }
        };
        const exactAggregate = WINDOW_DEVIATIONS.has(fn)
          ? windowDeviation(vals, fn === 'STDDEV_POP', checkTimeout)
          : exactWindowAggregate(vals, spec, checkTimeout);
        const distinctCounts = fn === 'COUNT' && spec.distinct ? windowDistinctCounts(vals, checkTimeout) : null;

        for (let i = 0; i < m; i++) {
          checkTimeout();
          const lo = rangeStart ? rangeStart(i) : Math.max(0, rowBoundary(frame.start, i));
          const hi = rangeEnd ? rangeEnd(i) : Math.min(m - 1, rowBoundary(frame.end, i));
          if (lo > hi) {
            outArr[decorated[i].rowIdx] = fn === 'COUNT' ? 0 : null;
            continue;
          }
          if (fn === 'FIRST_VALUE' || fn === 'LAST_VALUE' || fn === 'NTH_VALUE') {
            // Prefix counts locate values inside the frame without scanning it for every row.
            const offset = fn === 'NTH_VALUE' ? spec.nthOffset - 1 : 0;
            const target = fn === 'LAST_VALUE'
              ? nonNulls ? nonNulls.positions[nonNulls.preceding[hi + 1] - 1] : hi
              : nonNulls ? nonNulls.positions[nonNulls.preceding[lo] + offset] : lo + offset;
            outArr[decorated[i].rowIdx] = target >= lo && target <= hi ? vals[target] ?? null : null;
          } else if (fn === 'COUNT') {
            if (isCountStar) {
              outArr[decorated[i].rowIdx] = hi - lo + 1;
            } else if (distinctCounts) {
              outArr[decorated[i].rowIdx] = distinctCounts(lo, hi);
            } else {
              outArr[decorated[i].rowIdx] = nonNulls.preceding[hi + 1] - nonNulls.preceding[lo];
            }
          } else if (exactAggregate) {
            outArr[decorated[i].rowIdx] = exactAggregate(lo, hi);
          } else if (fn === 'SUM' || fn === 'AVG') {
            let sum = 0;
            let cnt = 0;
            const seen = spec.distinct ? new Set() : null;
            for (let j = lo; j <= hi; j++) {
              const v = vals[j];
              if (v === null || v === undefined) continue;
              if (seen) {
                const k = valueDedupeKey(v);
                if (seen.has(k)) continue;
                seen.add(k);
              }
              const num = typeof v === 'number' ? v : Number(v);
              if (Number.isFinite(num)) { sum += num; cnt += 1; }
            }
            outArr[decorated[i].rowIdx] = cnt === 0 ? null : (fn === 'SUM' ? sum : sum / cnt);
          } else if (fn === 'MIN' || fn === 'MAX') {
            let best = null;
            let hasBest = false;
            const wantMin = fn === 'MIN';
            for (let j = lo; j <= hi; j++) {
              const v = vals[j];
              if (v === null || v === undefined) continue;
              if (!hasBest) { best = v; hasBest = true; }
              else {
                const c = compareValues(v, best);
                if (wantMin ? c < 0 : c > 0) best = v;
              }
            }
            outArr[decorated[i].rowIdx] = hasBest ? best : null;
          }
        }
      }
    }
  }
  return results;
}

// --- Schwartzian Transform + Bounded Top-N Binary Heap ---

// COLLATE collators of a window spec, computed once per spec.
const specCollators = new WeakMap();
function collatorsOf(spec) {
  let collators = specCollators.get(spec);
  if (!collators) {
    collators = spec.orderBy.map(specCollator);
    specCollators.set(spec, collators);
  }
  return collators;
}

function compareSingleSort(aKey, aSeq, bKey, bSeq, desc, nulls = null, collator = null) {
  const c = compareSortVal(aKey, bKey, desc, nulls, collator);
  if (c !== 0) return c;
  return aSeq - bSeq;
}

function compareMultiSort(aKeys, aSeq, bKeys, bSeq, dirs, nullsOpts = null, collators = null) {
  for (let i = 0; i < dirs.length; i++) {
    const c = compareSortVal(aKeys[i], bKeys[i], dirs[i], nullsOpts ? nullsOpts[i] : null, collators ? collators[i] : null);
    if (c !== 0) return c;
  }
  return aSeq - bSeq;
}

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
    const nulls = spec.nulls ?? null;
    const collator = specCollator(spec);

    if (useHeap) {
      const heap = new Array(k);
      let size = 0;

      const siftUp = (idx) => {
        const node = heap[idx];
        while (idx > 0) {
          const parentIdx = (idx - 1) >>> 1;
          const parent = heap[parentIdx];
          if (compareSingleSort(node.key, node.seq, parent.key, parent.seq, desc, nulls, collator) > 0) {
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
            && compareSingleSort(heap[rightIdx].key, heap[rightIdx].seq, child.key, child.seq, desc, nulls, collator) > 0
          ) {
            childIdx = rightIdx;
            child = heap[rightIdx];
          }
          if (compareSingleSort(child.key, child.seq, node.key, node.seq, desc, nulls, collator) > 0) {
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
          const root = heap[0];
          const c = compareSortVal(key, root.key, desc, nulls, collator);
          if (c < 0) {
            heap[0] = { key, seq: i, item };
            siftDown(0);
          }
        }
      }

      const winners = heap.slice(0, size);
      winners.sort((a, b) => compareSingleSort(a.key, a.seq, b.key, b.seq, desc, nulls, collator));
      const start = Math.min(offset, winners.length);
      const end = Math.min(start + limit, winners.length);
      const out = new Array(end - start);
      for (let i = start; i < end; i++) out[i - start] = winners[i].item;
      return out;
    }

    const decorated = new Array(n);
    for (let i = 0; i < n; i++) {
      checkTimeout();
      decorated[i] = { key: evalKey(items[i], spec), seq: i, item: items[i] };
    }
    decorated.sort((a, b) => {
      checkTimeout();
      return compareSingleSort(a.key, a.seq, b.key, b.seq, desc, nulls, collator);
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
  const nullsOpts = orderBy.map((s) => s.nulls ?? null);
  const collators = orderBy.some((s) => s.collation) ? orderBy.map(specCollator) : null;

  if (useHeap) {
    const heap = new Array(k);
    let size = 0;

    const siftUp = (idx) => {
      const node = heap[idx];
      while (idx > 0) {
        const parentIdx = (idx - 1) >>> 1;
        const parent = heap[parentIdx];
        if (compareMultiSort(node.keys, node.seq, parent.keys, parent.seq, dirs, nullsOpts, collators) > 0) {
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
          && compareMultiSort(heap[rightIdx].keys, heap[rightIdx].seq, child.keys, child.seq, dirs, nullsOpts, collators) > 0
        ) {
          childIdx = rightIdx;
          child = heap[rightIdx];
        }
        if (compareMultiSort(child.keys, child.seq, node.keys, node.seq, dirs, nullsOpts, collators) > 0) {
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
        if (compareMultiSort(tmpKeys, i, root.keys, root.seq, dirs, nullsOpts, collators) < 0) {
          heap[0] = { keys: tmpKeys.slice(), seq: i, item };
          siftDown(0);
        }
      }
    }

    const winners = heap.slice(0, size);
    winners.sort((a, b) => compareMultiSort(a.keys, a.seq, b.keys, b.seq, dirs, nullsOpts, collators));
    const start = Math.min(offset, winners.length);
    const end = Math.min(start + limit, winners.length);
    const out = new Array(end - start);
    for (let i = start; i < end; i++) out[i - start] = winners[i].item;
    return out;
  }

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
    return compareMultiSort(a.keys, a.seq, b.keys, b.seq, dirs, nullsOpts, collators);
  });
  const start = Math.min(offset, n);
  const end = limit !== null ? Math.min(start + limit, n) : n;
  const out = new Array(end - start);
  for (let i = start; i < end; i++) out[i - start] = decorated[i].item;
  return out;
}

// --- Projection Helpers ---

function shouldIncludeStarKey(key, row, tableEntry, dialect) {
  if (dialect !== 'palantir') return true;
  if (SYNTHETIC_PROVENANCE_COLUMNS.has(key)) return false;
  if (key === 'id' && tableEntry?.table?.palantirDeclaredCols && !tableEntry.table.palantirDeclaredCols.has('id')) {
    if ((row && row[ROW_AUTO_ID]) || (tableEntry.table.pkColumn && tableEntry.table.pkColumn !== 'id')) {
      return false;
    }
  }
  return true;
}

function describeProjection(plan, useKnownColumns = false) {
  type Column = { name: string; type?: SqlArrowType; expr?: any; slot?: number; key?: string };
  const columns: Column[] = [];
  const used = new Set<string>();
  let complete = true;
  for (const item of plan.select) {
    if (!item.isStar) {
      const type = item.expr.kind === 'explode_val'
        ? listElementType(expressionSqlType(plan.explode?.arg, plan.scope.tables))
        : expressionSqlType(item.expr, plan.scope.tables);
      columns.push({ name: item.colName, type, expr: item.expr });
      used.add(item.colName);
      continue;
    }
    const unqualifiedJoin = item.starSlot === null && !plan.isSingleTable;
    const sources = item.starSlot === null ? plan.projectTables : [plan.scope.tables[item.starSlot]];
    for (const source of sources) {
      const declared = source.table.palantirDeclaredCols;
      if (!declared && !useKnownColumns) {
        complete = false;
        continue;
      }
      for (const key of source.columnMap.values()) {
        if ((declared && !declared.has(key)) || !shouldIncludeStarKey(key, null, source, plan.dialect)) continue;
        const name = unqualifiedJoin && used.has(key) ? `${source.aliasLower}_${key}` : key;
        columns.push({ name, type: source.table.columnTypes?.get(key), slot: source.slot, key });
        used.add(name);
      }
    }
  }
  return { columns, complete };
}

// A relation alias list binds by position. Give repeated labels distinct row keys until that list is applied.
function keyProjectionByPosition<T extends { name: string }>(columns: T[]): T[] {
  const reserved = new Set(columns.map(column => column.name.toLowerCase()));
  if (reserved.size === columns.length) return columns;

  const seen = new Set<string>();
  return columns.map((column, position) => {
    const label = column.name.toLowerCase();
    if (!seen.has(label)) {
      seen.add(label);
      return column;
    }
    let name = `__cte_column_${position + 1}`;
    while (reserved.has(name)) name += '_';
    reserved.add(name);
    return { ...column, name };
  });
}

function validateProjectionOrder(orderBy, labels: string[]) {
  if (!orderBy) return;
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  for (const label of labels) {
    const name = label.toLowerCase();
    if (seen.has(name)) ambiguous.add(name);
    seen.add(name);
  }

  const pending = orderBy.map(({ expr }) => expr);
  while (pending.length) {
    const expr = pending.pop();
    if (!expr || typeof expr !== 'object' || expr.kind === 'literal') continue;
    if (expr.kind === 'column' && !expr.table && ambiguous.has(expr.column.toLowerCase())) {
      bad('sql-ambiguous-column', expr.column);
    }
    // A subquery has its own column namespace.
    for (const [key, value] of Object.entries(expr)) {
      if (key !== 'query') pending.push(value);
    }
  }
}

function readStarValue(value: unknown, source: {
  table: { columnTypes?: ReadonlyMap<string, SqlArrowType> };
  integerId?: boolean;
}, key: string) {
  const type = source.table.columnTypes?.get(key);
  return containsSqlInt64(type) || (source.integerId && key === 'id')
    ? readTypedSqlValue(value, type, SqlError) : value;
}

function projectRow(plan, rowOrTuple, groupRows, colSet, checkTimeout, ctx = null) {
  const projected = {};
  if (plan.resultProjection) {
    for (const column of plan.resultProjection) {
      const value = column.slot === undefined
        ? evalCompiled(column.expr, rowOrTuple, null, groupRows, checkTimeout, 0, ctx)
        : readStarValue((plan.isSingleTable ? rowOrTuple : rowOrTuple[column.slot])?.[column.key] ?? null, plan.scope.tables[column.slot], column.key);
      setSafeProp(projected, column.name, value);
      colSet?.add(column.name);
    }
    return projected;
  }
  const select = plan.select;
  const tables = plan.scope.tables;
  const dialect = plan.dialect ?? 'yataverse';

  for (let i = 0; i < select.length; i++) {
    const item = select[i];
    if (item.isStar) {
      if (item.starSlot !== null) {
        const tEntry = tables[item.starSlot];
        const tObj = plan.isSingleTable ? rowOrTuple : rowOrTuple[item.starSlot];
        if (!tObj) bad('sql-unknown-table-alias', item.starTable);
        const keys = Object.keys(tObj);
        for (let k = 0; k < keys.length; k++) {
          const key = keys[k];
          if (!shouldIncludeStarKey(key, tObj, tEntry, dialect)) continue;
          setSafeProp(projected, key, readStarValue(tObj[key], tEntry, key));
          if (colSet) colSet.add(key);
        }
      } else if (plan.isSingleTable) {
        const tEntry = tables[0];
        const keys = Object.keys(rowOrTuple);
        for (let k = 0; k < keys.length; k++) {
          const key = keys[k];
          if (!shouldIncludeStarKey(key, rowOrTuple, tEntry, dialect)) continue;
          setSafeProp(projected, key, readStarValue(rowOrTuple[key], tEntry, key));
          if (colSet) colSet.add(key);
        }
      } else {
        for (const tEntry of plan.projectTables) {
          const alias = tEntry.aliasLower;
          const tObj = rowOrTuple[tEntry.slot];
          if (!tObj) continue;
          const keys = Object.keys(tObj);
          for (let k = 0; k < keys.length; k++) {
            const rawKey = keys[k];
            if (!shouldIncludeStarKey(rawKey, tObj, tEntry, dialect)) continue;
            const outKey = Object.hasOwn(projected, rawKey) ? `${alias}_${rawKey}` : rawKey;
            setSafeProp(projected, outKey, readStarValue(tObj[rawKey], tEntry, rawKey));
            if (colSet) colSet.add(outKey);
          }
        }
      }
    } else {
      setSafeProp(projected, item.colName, evalCompiled(item.expr, rowOrTuple, null, groupRows, checkTimeout, 0, ctx));
      if (colSet) colSet.add(item.colName);
    }
  }
  return projected;
}

// --- Core Query Node Executor (handles CTEs, Derived Tables, SELECT, Set Ops) ---

function enforcePalantirPaginationBounds(limit, offset, dialect) {
  if (dialect !== 'palantir') return;
  const off = offset ?? 0;
  const lim = limit ?? 0;
  if (off > PALANTIR_MAX_RESULT_ROWS || lim > PALANTIR_MAX_RESULT_ROWS || (off + lim) > PALANTIR_MAX_RESULT_ROWS) {
    bad('result-limit-exceeded', `OFFSET (${off}) + LIMIT (${lim}) exceeds Palantir maximum of ${PALANTIR_MAX_RESULT_ROWS}`,
      { paginationLimit: PALANTIR_MAX_RESULT_ROWS });
  }
}

function materializeVirtualTable(name, subRes, tableKind = 'ontology') {
  const colMap = new Map();
  for (const c of subRes.columns) {
    const low = c.toLowerCase();
    if (!colMap.has(low)) colMap.set(low, c);
  }
  for (let i = 0; i < subRes.rows.length; i++) {
    const keys = Object.keys(subRes.rows[i]);
    for (let j = 0; j < keys.length; j++) {
      const c = keys[j];
      const low = c.toLowerCase();
      if (!colMap.has(low)) colMap.set(low, c);
    }
  }
  return {
    name,
    rows: subRes.rows,
    pkColumn: null,
    pkIndex: null,
    columnMap: colMap,
    columnTypes: subRes.columnTypes,
    palantirDeclaredCols: subRes.columnTypes && new Set(subRes.columns),
    tableKind,
    isVirtual: true,
  };
}

function compileSetOrder(node, columns, labels, ctx) {
  if (!node.orderBy) return null;
  if (labels) validateProjectionOrder(node.orderBy, labels);
  const columnMap = new Map(columns.map((column, index) => [(labels?.[index] ?? column).toLowerCase(), column]));
  const scope = {
    tables: [{ slot: 0, tableName: '__setop', alias: '__setop', columnMap, table: {} }],
    aliasToSlot: new Map([['__setop', 0]]),
    isSingleTable: true,
    strictColumns: ctx.validateOnly,
  };
  if (ctx.validateOnly) validateExpressionSubqueries(node.orderBy, ctx, scope);
  return node.orderBy.map(({ dir, nulls, collation, expr }) => {
    if (ctx.dialect === 'palantir' && expr.kind === 'literal' && expr.arrowType === 'Int32' && expr.raw !== undefined) {
      if (expr.value < 1 || expr.value > columns.length) bad('sql-syntax-error', 'ORDER BY position outside the result');
      return { dir, nulls: nulls ?? null, collation: collation ?? null, expr: { kind: 'col_projected', name: columns[expr.value - 1] } };
    }
    return {
      dir,
      nulls: nulls ?? null,
      collation: collation ?? null,
      expr: ctx.validateOnly
        ? compileExpr(expr, scope, SqlError, { singleTableSlot: 0 })
        : compileExprSafeForDerived(expr, scope),
    };
  });
}

function executeSetOpNode(node, ctx, preserveColumnPositions: boolean) {
  const { limits, dialect, checkTimeout } = ctx;
  enforcePalantirPaginationBounds(node.limit, node.offset, dialect);

  const leftRes = executeQueryNode(node.left, ctx, preserveColumnPositions);
  const rightRes = executeQueryNode(node.right, ctx, preserveColumnPositions);
  if ((node.op !== 'UNION' || !node.all) && [leftRes, rightRes].some(result =>
    result.columnTypes && [...result.columnTypes.values()].some(containsSqlMap))) {
    bad('sql-unsupported-construct', `${node.op} does not support Map columns`);
  }
  const { columns: cols, columnLabels } = leftRes.columns.length > 0 ? leftRes : rightRes;
  if (leftRes.columns.length > 0 && rightRes.columns.length > 0 && leftRes.columns.length !== rightRes.columns.length) {
    bad('sql-syntax-error', `${node.op} branches must have the same number of columns (${leftRes.columns.length} vs ${rightRes.columns.length})`);
  }
  // Bind by position, even for empty branches and dry runs. SQL set equality
  // and ORDER BY operate on values converted to this common type.
  const columnTypes = new Map<string, SqlArrowType | undefined>();
  for (const [i, column] of cols.entries()) {
    const left = leftRes.columnTypes?.get(leftRes.columns[i]);
    const right = rightRes.columnTypes?.get(rightRes.columns[i]);
    if (dialect === 'palantir' && left !== undefined && right !== undefined) {
      const target = commonInlineType(left, right, 'conditional');
      if (!target) bad('sql-syntax-error', `${node.op} column ${i + 1} has incompatible types`);
      columnTypes.set(column, target);
    } else {
      columnTypes.set(column, commonSqlType(left, right));
    }
  }
  const tableKind = leftRes.tableKind ?? rightRes.tableKind ?? 'ontology';
  const orderBy = compileSetOrder(node, cols, columnLabels, ctx);
  if (ctx.validateOnly) {
    return { columns: cols, rows: [], columnTypes, columnLabels, tableKind };
  }

  const align = (result) => {
    const fields = cols.map((column, i) => ({
      column, key: result.columns[i], source: result.columnTypes?.get(result.columns[i]),
      target: dialect === 'palantir' ? columnTypes.get(column) : undefined,
    }));
    return result.rows.map(row => {
      checkTimeout();
      const out = {};
      for (const { column, key, source, target } of fields) {
        const value = key === undefined ? null : row[key] ?? null;
        setSafeProp(out, column, source && target ? castComparisonValue(value, source, target, SqlError) : value);
      }
      return out;
    });
  };

  const rowKey = (row) => {
    const vals = new Array(cols.length);
    for (let i = 0; i < cols.length; i++) vals[i] = row[cols[i]] ?? null;
    return stringifySqlJson(vals);
  };

  const leftAligned = align(leftRes);
  const rightAligned = align(rightRes);

  let combined = [];
  if (node.op === 'UNION') {
    if (node.all) {
      combined = [...leftAligned, ...rightAligned];
    } else {
      const seen = new Set();
      for (const r of [...leftAligned, ...rightAligned]) {
        checkTimeout();
        const k = rowKey(r);
        if (seen.has(k)) continue;
        seen.add(k);
        combined.push(r);
      }
    }
  } else if (node.op === 'INTERSECT') {
    const rightCounts = new Map();
    for (const r of rightAligned) {
      checkTimeout();
      const k = rowKey(r);
      rightCounts.set(k, (rightCounts.get(k) ?? 0) + 1);
    }
    const seen = new Set();
    for (const r of leftAligned) {
      checkTimeout();
      const k = rowKey(r);
      const cnt = rightCounts.get(k) ?? 0;
      if (cnt <= 0) continue;
      if (node.all) {
        rightCounts.set(k, cnt - 1);
        combined.push(r);
      } else if (!seen.has(k)) {
        seen.add(k);
        combined.push(r);
      }
    }
  } else if (node.op === 'EXCEPT') {
    const rightCounts = new Map();
    for (const r of rightAligned) {
      checkTimeout();
      const k = rowKey(r);
      rightCounts.set(k, (rightCounts.get(k) ?? 0) + 1);
    }
    const seen = new Set();
    for (const r of leftAligned) {
      checkTimeout();
      const k = rowKey(r);
      const cnt = rightCounts.get(k) ?? 0;
      if (cnt > 0) {
        if (node.all) rightCounts.set(k, cnt - 1);
        continue;
      }
      if (node.all) {
        combined.push(r);
      } else if (!seen.has(k)) {
        seen.add(k);
        combined.push(r);
      }
    }
  }

  let rows = combined;
  if (node.orderBy || node.limit !== null || node.offset) {
    rows = orderAndSlice(
      rows,
      orderBy,
      node.limit,
      node.offset ?? 0,
      (row, spec) => evalCompiled(spec.expr, row, row, null, checkTimeout, 0, ctx),
      checkTimeout,
    );
  }

  if (rows.length > limits.maxResultRows) {
    bad('result-limit-exceeded', `result has ${rows.length} rows (maxResultRows=${limits.maxResultRows}; add LIMIT)`);
  }

  return { columns: cols, rows, columnTypes, columnLabels, tableKind };
}

// Bind without evaluating rows, even in an unselected CASE branch. A parsed
// query can be reused with different types, so cache only for this invocation.
// The runtime result cache remains separate and excludes correlated queries.
type SubqueryBinding = { correlated: boolean; type: SqlArrowType | undefined };

function subqueryResolver(ctx: { dialect: string; subqueryBindings: WeakMap<object, SubqueryBinding> }) {
  if (ctx.dialect !== 'palantir') return undefined;
  return (query: object, scope: object, singleColumn: boolean): SqlArrowType | undefined => {
    const existing = ctx.subqueryBindings.get(query);
    if (existing) return existing.type;
    let correlated = false;
    const outerScope = { ...scope, onReference() { correlated = true; } };
    // Count output positions before duplicate aliases can collapse into one key.
    const result = executeQueryNode(query, {
      ...ctx, outerScope, outerBindings: null, validateOnly: true, describeResult: true,
    }, singleColumn);
    if (singleColumn && result.columns.length !== 1) {
      bad('sql-syntax-error', 'scalar and IN subqueries must project exactly one column');
    }
    const type = result.columnTypes?.get(result.columns[0]);
    ctx.subqueryBindings.set(query, { correlated, type });
    return type;
  };
}

function validateExpressionSubqueries(expressions, ctx, scope) {
  const pending = [expressions];
  while (pending.length) {
    const node = pending.pop();
    if (!node || typeof node !== 'object' || node.kind === 'literal') continue;
    if (node.kind === 'subquery_scalar' || node.kind === 'in_subquery' || node.kind === 'exists') {
      if (node.kind === 'in_subquery') pending.push(node.expr);
      if (ctx.subqueryBindings?.has(node.query)) continue;
      const outerScope = subqueryHasOuterRef(node.query, scope) ? scope : null;
      const result = executeQueryNode(node.query, { ...ctx, outerScope });
      if (node.kind !== 'exists' && result.columns.length !== 1) {
        bad('sql-syntax-error', 'scalar and IN subqueries must project exactly one column');
      }
      continue;
    }
    for (const child of Object.values(node)) pending.push(child);
  }
}

function executeSelectNode(ast, ctx, preserveColumnPositions: boolean) {
  const { snapshot, tablesMap, limits, dialect, visible, tickScan, checkTimeout, checkTimeoutNow, outerScope } = ctx;
  enforcePalantirPaginationBounds(ast.limit, ast.offset, dialect);

  // Materialize any derived subqueries in FROM / JOIN into query-scoped virtualTables
  let localVirtual = ctx.virtualTables;
  let effectiveAst = ast;
  const hasDerived = Boolean(ast.from.subquery) || ast.joins.some((j) => Boolean(j.subquery));
  if (hasDerived) {
    localVirtual = new Map(ctx.virtualTables);
    let derivedIdx = 0;
    const matSubq = (subquery, alias) => {
      const subRes = executeQueryNode(subquery, { ...ctx, virtualTables: localVirtual });
      const vName = `__derived_${++derivedIdx}_${alias}`;
      localVirtual.set(vName.toLowerCase(), materializeVirtualTable(vName, subRes, subRes.tableKind));
      return vName;
    };
    const newFrom = ast.from.subquery
      ? { table: matSubq(ast.from.subquery, ast.from.alias), subquery: null, alias: ast.from.alias }
      : ast.from;
    const newJoins = ast.joins.map((j) => (j.subquery
      ? { ...j, table: matSubq(j.subquery, j.alias), subquery: null }
      : j));
    effectiveAst = { ...ast, from: newFrom, joins: newJoins };
  }

  const evalCtx = { ...ctx, virtualTables: localVirtual };
  const compiled = compileQueryPlan(snapshot, effectiveAst, SqlError, {
    virtualTables: localVirtual,
    outerScope,
    dialect,
    tablesMap,
    strictColumns: ctx.validateOnly,
    evaluateConstant: evaluateCompiledConstant,
  }, subqueryResolver(evalCtx));
  const description = describeProjection(compiled, ctx.validateOnly || preserveColumnPositions);
  const projectedColumns = preserveColumnPositions ? keyProjectionByPosition(description.columns) : description.columns;
  const columnLabels = projectedColumns === description.columns ? undefined : description.columns.map(column => column.name);
  if (columnLabels) validateProjectionOrder(effectiveAst.orderBy, columnLabels);
  const resultProjection = (ctx.describeResult || preserveColumnPositions) && description.complete ? projectedColumns : undefined;
  const plan = { ...compiled, resultProjection };
  const resultTypes = new Map(projectedColumns.map(({ name, type }) => [name, type]));
  if (plan.groupBy?.some(expr => containsSqlMap(expressionSqlType(expr, plan.scope.tables)))) {
    bad('sql-unsupported-construct', 'GROUP BY does not support Map expressions');
  }
  if (plan.orderBy?.some(({ expr }) => containsSqlMap(expr.kind === 'col_projected'
    ? resultTypes?.get(expr.name) ?? expressionSqlType(expr.fallback, plan.scope.tables)
    : expressionSqlType(expr, plan.scope.tables)))) {
    bad('sql-unsupported-construct', 'ORDER BY does not support Map expressions');
  }
  if (plan.distinct && resultTypes && [...resultTypes.values()].some(containsSqlMap)) {
    bad('sql-unsupported-construct', 'SELECT DISTINCT does not support Map columns');
  }
  const tableKind = plan.scope.hasOntologyTable ? 'ontology' : (plan.scope.hasDatasetTable ? 'dataset' : 'virtual');
  const finish = (columns, rows) => ({
    columns: description?.complete ? [...resultTypes!.keys()] : columns, rows,
    columnTypes: description.complete ? resultTypes : undefined,
    columnLabels,
    tableKind,
  });

  if (ctx.validateOnly) {
    const { select, where, groupBy, having, orderBy, joins } = effectiveAst;
    validateExpressionSubqueries([select, where, groupBy, having, orderBy], evalCtx, plan.scope);
    for (const [index, join] of joins.entries()) {
      validateExpressionSubqueries(join.on, evalCtx, plan.joinScopes.get(index + 1) ?? plan.scope);
    }
    return finish([], []);
  }

  // Only a top-level physical object table can use the pinned source
  // allowance. CTEs, joins, repeated probes and row expansion stay metered.
  const sourceScan = ast === ctx.rootSelect && plan.isSingleTable && !hasDerived
    && !ast.ctes?.length && plan.baseScan.table.ontologyKind === 'objectType'
    && plan.baseScan.table.rows.length > limits.maxScanRows
    && plan.baseScan.table.rows.length <= ctx.verifiedSourceRows;
  const tickBase = sourceScan ? ctx.sourceMeter(plan.baseScan.table.rows.length) : tickScan;

  // --- Fast Path: Index-Order Scan for unfiltered single-table ORDER BY col LIMIT K ---
  if (plan.sort.strategy === 'index-order') {
    const orderedRows = executeIndexOrderScan(
      plan.baseScan.table,
      plan.sort.indexOrderColumn,
      plan.sort.indexOrderDir,
      plan.limit,
      plan.offset,
      visible,
      tickBase,
      checkTimeout,
    );
    if (orderedRows !== null) {
      if (orderedRows.length > limits.maxResultRows) {
        bad('result-limit-exceeded', `result has ${orderedRows.length} rows (maxResultRows=${limits.maxResultRows}; add LIMIT)`);
      }
      const colSet = new Set();
      const rows = new Array(orderedRows.length);
      for (let i = 0; i < orderedRows.length; i++) {
        rows[i] = projectRow(plan, orderedRows[i], null, colSet, checkTimeout, evalCtx);
      }
      return finish([...colSet], rows);
    }
  }

  // --- Base Table Scan ---
  const canEarlyLimit = plan.isSingleTable
    && !plan.isAggregate
    && !plan.hasWindows
    && !plan.distinct
    && !plan.orderBy
    && plan.residualWhere.length === 0
    && plan.limit !== null;
  const baseMaxCollect = canEarlyLimit ? (plan.limit + plan.offset) : Infinity;

  const baseRows = executeTableScan(plan.baseScan, visible, tickBase, checkTimeout, baseMaxCollect, evalCtx);
  checkTimeoutNow();

  let working;
  if (plan.isSingleTable) {
    working = baseRows;
  } else {
    const slotCount = plan.slotCount;
    const baseSlot = plan.baseSlot;
    working = new Array(baseRows.length);
    for (let i = 0; i < baseRows.length; i++) {
      const tuple = new Array(slotCount);
      tuple[baseSlot] = baseRows[i];
      working[i] = tuple;
    }
    for (let j = 0; j < plan.joins.length; j++) {
      working = executeJoinStep(working, plan.joins[j], slotCount, visible, tickScan, checkTimeout, evalCtx);
      checkTimeoutNow();
      if (working.length === 0) {
        // Only break early if no remaining join is RIGHT or FULL OUTER
        let hasRightOrFullAhead = false;
        for (let k = j + 1; k < plan.joins.length; k++) {
          if (plan.joins[k].kind === 'right' || plan.joins[k].kind === 'full') {
            hasRightOrFullAhead = true;
            break;
          }
        }
        if (!hasRightOrFullAhead) break;
      }
    }
  }

  // Residual WHERE
  if (plan.residualWhere.length > 0 && working.length > 0) {
    const filtered = [];
    for (let i = 0; i < working.length; i++) {
      checkTimeout();
      if (evalPredicates(plan.residualWhere, working[i], checkTimeout, evalCtx)) {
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
          const v = evalCompiled(gExpr, rowOrTuple, null, null, checkTimeout, 0, evalCtx);
          const key = v == null ? null : valueDedupeKey(v);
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
            gVals[g] = evalCompiled(plan.groupBy[g], rowOrTuple, null, null, checkTimeout, 0, evalCtx);
          }
          const keyStr = JSON.stringify(gVals.map(v => v == null ? null : valueDedupeKey(v)));
          let bucket = groups.get(keyStr);
          if (!bucket) { bucket = [rowOrTuple]; groups.set(keyStr, bucket); }
          else bucket.push(rowOrTuple);
        }
      }
    } else {
      groups.set('__all__', working);
    }

    const emptySample = plan.isSingleTable ? EMPTY_ROW : new Array(plan.slotCount).fill(EMPTY_ROW);
    const qualifiedGroups = [];
    for (const groupRows of groups.values()) {
      checkTimeout();
      const sample = groupRows[0] ?? emptySample;
      if (plan.having && evalCompiled(plan.having, sample, null, groupRows, checkTimeout, 0, evalCtx) !== true) continue;
      qualifiedGroups.push({ sample, groupRows });
    }

    const windowValues = plan.hasWindows
      ? evaluateWindowSpecs(plan.windowSpecs, qualifiedGroups, (g) => g.sample, (g) => g.groupRows, checkTimeout, evalCtx)
      : null;

    let outputEntries = [];
    for (let gi = 0; gi < qualifiedGroups.length; gi++) {
      checkTimeout();
      const { sample, groupRows } = qualifiedGroups[gi];
      const rowCtx = windowValues ? { ...evalCtx, windowValues, currentRowIdx: gi } : evalCtx;
      const colSet = columns.length === 0 ? new Set() : null;
      const projected = projectRow(plan, sample, groupRows, colSet, checkTimeout, rowCtx);
      if (colSet) columns = [...colSet];
      outputEntries.push({ projected, sample, groupRows, gi });
    }

    if (plan.distinct) {
      const seen = new Set();
      const deduped = [];
      for (let i = 0; i < outputEntries.length; i++) {
        checkTimeout();
        const k = stringifySqlJson(outputEntries[i].projected);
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
      (entry, spec) => {
        const rowCtx = windowValues ? { ...evalCtx, windowValues, currentRowIdx: entry.gi } : evalCtx;
        return evalCompiled(spec.expr, entry.sample, entry.projected, entry.groupRows, checkTimeout, 0, rowCtx);
      },
      checkTimeout,
    );
    if (limitedEntries.length > limits.maxResultRows) {
      bad('result-limit-exceeded', `result has ${limitedEntries.length} rows (maxResultRows=${limits.maxResultRows}; add LIMIT)`);
    }
    rows = new Array(limitedEntries.length);
    for (let i = 0; i < limitedEntries.length; i++) rows[i] = limitedEntries[i].projected;
  } else if (plan.hasWindows) {
    const windowValues = evaluateWindowSpecs(plan.windowSpecs, working, (r) => r, null, checkTimeout, evalCtx);
    const colSet = new Set();
    let entries = new Array(working.length);
    for (let i = 0; i < working.length; i++) {
      checkTimeout();
      const rowCtx = { ...evalCtx, windowValues, currentRowIdx: i };
      entries[i] = { projected: projectRow(plan, working[i], null, colSet, checkTimeout, rowCtx), rowOrTuple: working[i], idx: i };
    }
    columns = [...colSet];

    if (plan.distinct) {
      const seen = new Set();
      const deduped = [];
      for (let i = 0; i < entries.length; i++) {
        const k = stringifySqlJson(entries[i].projected);
        if (seen.has(k)) continue;
        seen.add(k);
        deduped.push(entries[i]);
      }
      entries = deduped;
    }

    const limitedEntries = orderAndSlice(
      entries,
      plan.orderBy,
      plan.limit,
      plan.offset,
      (entry, spec) => {
        const rowCtx = { ...evalCtx, windowValues, currentRowIdx: entry.idx };
        return evalCompiled(spec.expr, entry.rowOrTuple, entry.projected, null, checkTimeout, 0, rowCtx);
      },
      checkTimeout,
    );
    if (limitedEntries.length > limits.maxResultRows) {
      bad('result-limit-exceeded', `result has ${limitedEntries.length} rows (maxResultRows=${limits.maxResultRows}; add LIMIT)`);
    }
    rows = new Array(limitedEntries.length);
    for (let i = 0; i < limitedEntries.length; i++) rows[i] = limitedEntries[i].projected;
  } else if (plan.hasExplode) {
    const colSet = new Set();
    let entries = [];
    for (let i = 0; i < working.length; i++) {
      checkTimeout();
      const rowOrTuple = working[i];
      const arr = evalCompiled(plan.explode.arg, rowOrTuple, null, null, checkTimeout, 0, evalCtx);
      if (Array.isArray(arr) && arr.length > 0) {
        for (let j = 0; j < arr.length; j++) {
          tickScan(1);
          checkTimeout();
          const rowCtx = { ...evalCtx, explodeVal: arr[j] === undefined ? null : arr[j] };
          entries.push({ projected: projectRow(plan, rowOrTuple, null, colSet, checkTimeout, rowCtx), rowOrTuple });
        }
      } else if (plan.explode.outer) {
        tickScan(1);
        checkTimeout();
        const rowCtx = { ...evalCtx, explodeVal: null };
        entries.push({ projected: projectRow(plan, rowOrTuple, null, colSet, checkTimeout, rowCtx), rowOrTuple });
      }
    }
    columns = [...colSet];

    if (plan.distinct) {
      const seen = new Set();
      const deduped = [];
      for (let i = 0; i < entries.length; i++) {
        checkTimeout();
        const k = stringifySqlJson(entries[i].projected);
        if (seen.has(k)) continue;
        seen.add(k);
        deduped.push(entries[i]);
      }
      entries = deduped;
    }

    const limitedEntries = orderAndSlice(
      entries,
      plan.orderBy,
      plan.limit,
      plan.offset,
      (entry, spec) => evalCompiled(spec.expr, entry.rowOrTuple, entry.projected, null, checkTimeout, 0, evalCtx),
      checkTimeout,
    );
    if (limitedEntries.length > limits.maxResultRows) {
      bad('result-limit-exceeded', `result has ${limitedEntries.length} rows (maxResultRows=${limits.maxResultRows}; add LIMIT)`);
    }
    rows = new Array(limitedEntries.length);
    for (let i = 0; i < limitedEntries.length; i++) rows[i] = limitedEntries[i].projected;
  } else if (plan.canSortBeforeProject) {
    const winningItems = orderAndSlice(
      working,
      plan.orderBy,
      plan.limit,
      plan.offset,
      (rowOrTuple, spec) => evalCompiled(spec.expr, rowOrTuple, null, null, checkTimeout, 0, evalCtx),
      checkTimeout,
    );
    if (winningItems.length > limits.maxResultRows) {
      bad('result-limit-exceeded', `result has ${winningItems.length} rows (maxResultRows=${limits.maxResultRows}; add LIMIT)`);
    }
    const colSet = new Set();
    rows = new Array(winningItems.length);
    for (let i = 0; i < winningItems.length; i++) {
      checkTimeout();
      rows[i] = projectRow(plan, winningItems[i], null, colSet, checkTimeout, evalCtx);
    }
    columns = [...colSet];
  } else if (!plan.distinct) {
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
      rows[i - start] = projectRow(plan, working[i], null, colSet, checkTimeout, evalCtx);
    }
    columns = [...colSet];
  } else {
    const colSet = new Set();
    const seen = new Set();
    const deduped = [];
    for (let i = 0; i < working.length; i++) {
      checkTimeout();
      const rowOrTuple = working[i];
      const projected = projectRow(plan, rowOrTuple, null, colSet, checkTimeout, evalCtx);
      const k = stringifySqlJson(projected);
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
      (entry, spec) => evalCompiled(spec.expr, entry.rowOrTuple, entry.projected, null, checkTimeout, 0, evalCtx),
      checkTimeout,
    );
    if (limitedEntries.length > limits.maxResultRows) {
      bad('result-limit-exceeded', `result has ${limitedEntries.length} rows (maxResultRows=${limits.maxResultRows}; add LIMIT)`);
    }
    rows = new Array(limitedEntries.length);
    for (let i = 0; i < limitedEntries.length; i++) rows[i] = limitedEntries[i].projected;
  }

  // If 0 rows were returned and SELECT has explicit column names, still populate `columns`
  if (columns.length === 0 && !plan.hasStarSelect) {
    columns = plan.select.map((s) => s.colName);
  }

  return finish(columns, rows);
}

function executeInlineValues(node, ctx) {
  const { columns } = node;
  const checkTimeout = ctx.checkTimeout ?? (() => {});
  const columnTypes = new Map<string, SqlArrowType>();
  const rows: { value: unknown; type: SqlArrowType | undefined }[][] = [];
  for (const row of node.rows) {
    if (!ctx.validateOnly) ctx.tickScan(1);
    const cells = row.map((expr, index) => {
      checkTimeout();
      requireConstantExpression(expr, 'VALUES');
      const compiled = compileConstAstExpr(expr, ctx.dialect);
      const type = expressionSqlType(compiled, []);
      const value = ctx.validateOnly ? undefined : evalCompiled(compiled, EMPTY_ROW, null, null, checkTimeout, 0, ctx);
      const inferred = type ?? inferInlineValueType(value);
      if (inferred !== undefined) {
        const name = columns[index];
        const previous = columnTypes.get(name);
        const common = previous === undefined ? inferred : commonInlineType(previous, inferred);
        if (common === undefined) bad('sql-syntax-error', 'VALUES column "' + name + '" has incompatible types');
        columnTypes.set(name, common);
      }
      return { type: inferred, value };
    });
    if (!ctx.validateOnly) rows.push(cells);
  }
  const aligned = rows.map(cells => {
    const record = {};
    for (const [index, { type, value }] of cells.entries()) {
      checkTimeout();
      const name = columns[index];
      const target = columnTypes.get(name);
      setSafeProp(record, name, target ? castInlineValue(value, type, target, SqlError, ctx.dialect === 'palantir' ? 'ansi' : 'legacy') : value ?? null);
    }
    return record;
  });
  return { columns, rows: aligned, columnTypes, tableKind: 'virtual' };
}

function inferInlineValueType(value: unknown): SqlArrowType | undefined {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= -2147483648 && value <= 2147483647 ? 'Int32' : 'Float64';
  }
  if (Array.isArray(value)) {
    let element: SqlArrowType = 'Null';
    for (const item of value) {
      const inferred = inferInlineValueType(item);
      const common = inferred === undefined ? undefined : commonInlineType(element, inferred);
      if (common === undefined) return undefined;
      element = common;
    }
    return { kind: 'List', element };
  }
  return expressionSqlType({ kind: 'literal', value }, []);
}

function aliasCteResult(result, name: string, columns: string[], checkTimeout: () => void) {
  if (columns.length !== result.columns.length) {
    bad('sql-syntax-error', `CTE "${name}" column alias count ${columns.length} does not match its ${result.columns.length} projected columns`);
  }
  const columnTypes = result.columnTypes && new Map(columns.map((alias, index) =>
    [alias, result.columnTypes.get(result.columns[index])]));
  const rows = result.rows.map(row => {
    checkTimeout();
    const renamed = {};
    for (const [index, alias] of columns.entries()) {
      setSafeProp(renamed, alias, row[result.columns[index]] ?? null);
    }
    return renamed;
  });
  return { columns, columnTypes, rows, tableKind: result.tableKind };
}

function executeQueryNode(ast, ctx, preserveColumnPositions = false) {
  let localVirtual = ctx.virtualTables;
  if (Array.isArray(ast.ctes) && ast.ctes.length > 0) {
    localVirtual = new Map(ctx.virtualTables);
    for (let i = 0; i < ast.ctes.length; i++) {
      const cte = ast.ctes[i];
      const cteCtx = { ...ctx, virtualTables: localVirtual, outerScope: null, outerBindings: null };
      const cteRes = executeQueryNode(cte.query, cteCtx, Boolean(cte.columns));
      if (cteRes.rows.length > ctx.limits.maxScanRows) {
        bad('scan-limit-exceeded', `CTE "${cte.name}" materialized ${cteRes.rows.length} rows (maxScanRows=${ctx.limits.maxScanRows})`,
          { scannedRows: cteRes.rows.length, maxScanRows: ctx.limits.maxScanRows });
      }
      const result = cte.columns ? aliasCteResult(cteRes, cte.name, cte.columns, ctx.checkTimeout) : cteRes;
      localVirtual.set(cte.name.toLowerCase(), materializeVirtualTable(cte.name, result, result.tableKind));
    }
  }
  const nextCtx = localVirtual === ctx.virtualTables ? ctx : { ...ctx, virtualTables: localVirtual };
  if (ast.kind === 'set_op') return executeSetOpNode(ast, nextCtx, preserveColumnPositions);
  if (ast.kind === 'values') return executeInlineValues(ast, nextCtx);
  return executeSelectNode(ast, nextCtx, preserveColumnPositions);
}

// --- Limits, Branch/Scenario Resolution, Derived Properties ---

function resolveLimitsAndValidate(snapshot, opts) {
  if (!snapshot || !(snapshot.tables instanceof Map)) bad('invalid-snapshot', 'verified OntologySnapshot required');
  if (opts.basisCid && snapshot.basisCid !== opts.basisCid) {
    bad('basis-cid-mismatch', `expected ${opts.basisCid}, got ${snapshot.basisCid}`);
  }
  const dialect = opts.dialect ?? 'yataverse';
  if (dialect !== 'yataverse' && dialect !== 'palantir') {
    bad('sql-invalid-dialect', `unsupported dialect "${dialect}"`);
  }
  const hardCaps = { ...DEFAULT_SQL_LIMITS, ...(opts.hardLimits ?? {}) };
  if (dialect === 'palantir') {
    hardCaps.maxResultRows = Math.min(hardCaps.maxResultRows, PALANTIR_MAX_RESULT_ROWS);
  }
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
  // Only the Foundry adapter supplies this bound after verifying the CAR.
  const verifiedSourceRows = dialect === 'palantir' && opts.maxScanRows === undefined
    && opts.limits?.maxScanRows === undefined && !opts.materializeTableProviders
    && Number.isSafeInteger(opts.verifiedSourceRows) ? opts.verifiedSourceRows : 0;
  return { limits, dialect, verifiedSourceRows, ontologyFunctions: opts.ontologyFunctions === true };
}

// Replacing a table catalog must not evaluate the facts or RDF getters.
export function withOntologySqlTables<T extends { tables: unknown }>(snapshot: T, tables: T['tables']): T {
  return Object.defineProperties({}, {
    ...Object.getOwnPropertyDescriptors(snapshot),
    tables: { value: tables, writable: true, enumerable: true, configurable: true },
  }) as T;
}

/**
 * Reuse the pinned snapshot's column metadata. Only relation declarations can
 * change a branch's schema, so projecting them never needs the overlay's facts.
 */
export function ontologySqlSchemaTables(snapshot, overlay?) {
  const tables = new Map(snapshot.tables);
  if (overlay?.relations?.length) {
    const schema = { registry: snapshot.registry, baseIri: snapshot.baseIri, joinMappings: [], facts: [], quads: [] };
    const relations = applyOverlayToTables(schema, { relations: overlay.relations });
    for (const [name, table] of relations) {
      if (table.ontologyKind === 'relation') tables.set(name, table);
    }
  }
  return new Map([...tables].map(([name, table]) => {
    // A schema-only query must never pull a deferred row set into memory.
    const { rows: _rows, pkIndex: _index, columnMap: _columns, ...schema } = Object.getOwnPropertyDescriptors(table);
    return [name, Object.assign(Object.defineProperties({}, schema), {
      rows: [], pkIndex: null, columnMap: table.columnMap ?? new Map(),
    })];
  }));
}

function resolveTablesForQuery(snapshot, opts, schemaOnly = false) {
  let tables = snapshot.tables;
  let workingSnap = snapshot;
  const applyOverlay = (source, overlay) => schemaOnly
    ? ontologySqlSchemaTables(source, overlay)
    : applyOverlayToTables(source, overlay, { derivedEvaluator: evalPureSqlExpression });

  // Resolve branch overlay
  const requestedBranch = opts.branch ?? firstOntologyFallbackBranch(snapshot.branches, opts.fallbackBranchIds);
  const branchOverlay = requestedBranch === 'main' || requestedBranch === 'master'
    ? undefined : findOntologyBranch(snapshot.branches, requestedBranch);
  if (opts.branchOverlay) {
    tables = applyOverlay(workingSnap, opts.branchOverlay);
    workingSnap = withOntologySqlTables(workingSnap, tables);
  } else if (requestedBranch && requestedBranch !== 'main' && requestedBranch !== 'master') {
    if (!branchOverlay) {
      if (opts.branch) bad('sql-unknown-branch', `unknown branch "${requestedBranch}"`);
    } else {
      tables = applyOverlay(workingSnap, branchOverlay);
      workingSnap = withOntologySqlTables(workingSnap, tables);
    }
  }

  // Resolve scenario overlay (read-time non-destructive overlay on top of branch/snapshot)
  if (opts.scenario) {
    // If a branch was already applied, materialize its facts into a synthetic overlay chain
    if (workingSnap !== snapshot && branchOverlay) {
      const mergedOverlay = {
        edits: [
          ...(branchOverlay.edits ?? []),
          ...(opts.scenario.edits ?? []),
        ],
        creates: [
          ...(branchOverlay.creates ?? []),
          ...(opts.scenario.creates ?? []),
        ],
        modifies: [
          ...(branchOverlay.modifies ?? []),
          ...(opts.scenario.modifies ?? []),
        ],
        deletes: [
          ...(branchOverlay.deletes ?? []),
          ...(opts.scenario.deletes ?? []),
        ],
        ...(schemaOnly ? { relations: [...(branchOverlay.relations ?? []), ...(opts.scenario.relations ?? [])] } : {}),
      };
      tables = applyOverlay(snapshot, mergedOverlay);
    } else {
      tables = applyOverlay(workingSnap, opts.scenario);
    }
  }

  if (schemaOnly && tables === snapshot.tables) tables = ontologySqlSchemaTables(snapshot);
  return opts.materializeTableProviders ? opts.materializeTableProviders(tables, schemaOnly) : tables;
}

/** Bind SQL names and validate nested projections without executing the query. */
export function validateSql(snapshot, sql, opts = {}) {
  const { limits, dialect, ontologyFunctions } = resolveLimitsAndValidate(snapshot, opts);
  const rawAst = parseSql(sql, { maxQueryBytes: limits.maxQueryBytes, dialect, ontologyFunctions });
  const tablesMap = resolveTablesForQuery(snapshot, opts, true);
  const { ast, virtualTables } = resolveDeclaresAndBindings(rawAst, tablesMap, opts);
  executeQueryNode(ast, {
    snapshot, tablesMap, virtualTables, limits, dialect, describeResult: true, validateOnly: true,
    subqueryBindings: new WeakMap<object, SubqueryBinding>(),
  });
}

/**
 * Compile and return the structured logical/physical query plan for a read-only SQL query
 * without executing it. Accepts `SELECT ...`, `DECLARE ...; SELECT ...`, or `EXPLAIN ...`.
 */
export function explainSql(snapshot, sql, opts = {}) {
  const { limits, dialect, ontologyFunctions } = resolveLimitsAndValidate(snapshot, opts);
  const rawAst = parseSql(sql, { maxQueryBytes: limits.maxQueryBytes, dialect, ontologyFunctions });
  const tablesMap = resolveTablesForQuery(snapshot, opts);
  const { ast, virtualTables } = resolveDeclaresAndBindings(rawAst, tablesMap, opts);

  if (ast.kind === 'set_op' || (ast.ctes && ast.ctes.length > 0) || ast.from?.subquery || ast.joins?.some((j) => j.subquery)) {
    return {
      basisCid: snapshot.basisCid,
      query: sql,
      readOnly: true,
      limits,
      plan: {
        kind: ast.kind,
        hasCtes: Boolean(ast.ctes?.length),
        cteNames: (ast.ctes ?? []).map((c) => c.name),
        setOp: ast.kind === 'set_op' ? ast.op : null,
      },
    };
  }

  const context = { snapshot, virtualTables, dialect, tablesMap, limits, subqueryBindings: new WeakMap<object, SubqueryBinding>() };
  const plan = compileQueryPlan(snapshot, ast, SqlError, {
    virtualTables, dialect, tablesMap, evaluateConstant: evaluateCompiledConstant,
  }, subqueryResolver(context));
  return {
    basisCid: snapshot.basisCid,
    query: sql,
    readOnly: true,
    limits,
    plan: plan.explain,
  };
}

function publicSqlValue(value: unknown): unknown {
  if (value instanceof Uint8Array) return encodeSqlBinary(value);
  if (typeof value === 'bigint') return int64ToJson(value);
  if (value instanceof SqlTimestamp) return value.toString();
  if (value instanceof SqlMap) {
    return new SqlMap(Array.from(value, ([key, field]) => [key, publicSqlValue(field)]));
  }
  if (Array.isArray(value)) return value.map(publicSqlValue);
  if (value && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, publicSqlValue(field)]));
  }
  return value;
}

export function sqlJsonRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map(row => publicSqlValue(row) as Record<string, unknown>);
}

/**
 * Execute a read-only SQL query against a pinned OntologySnapshot.
 * Enforces basisCid equality, fail-closed visibility filter, cooperative timeout,
 * and hard upper bounds on limits. Supports `EXPLAIN ...`, `DECLARE ...`, CTEs,
 * subqueries, set operations, window functions, and `'palantir'` dialect mode.
 */
export function executeSql(snapshot, sql, opts = {}) {
  const statementTime = new Date();
  const { limits, dialect, verifiedSourceRows, ontologyFunctions } = resolveLimitsAndValidate(snapshot, opts);
  const rawAst = parseSql(sql, { maxQueryBytes: limits.maxQueryBytes, dialect, ontologyFunctions });
  const deadline = performance.now() + limits.timeoutMs;
  const checkTimeoutNow = () => {
    if (performance.now() >= deadline) {
      bad('sql-timeout', `query exceeded timeoutMs=${limits.timeoutMs}`);
    }
  };
  const tablesMap = resolveTablesForQuery(snapshot, opts);
  checkTimeoutNow();
  const { ast, virtualTables } = resolveDeclaresAndBindings(rawAst, tablesMap, opts, statementTime);
  // Validate the user's query before the REST cap can reduce an explicit LIMIT.
  if (opts.resultRowLimit !== undefined) enforcePalantirPaginationBounds(ast.limit, ast.offset, dialect);

  if (ast.explain) {
    const exp = explainSql(snapshot, sql, opts);
    checkTimeoutNow();
    return {
      basisCid: snapshot.basisCid,
      query: sql,
      columns: ['plan'],
      rows: [exp.plan],
      rowCount: 1,
      scannedRows: 0,
      readOnly: true,
      limits,
      plan: exp.plan,
    };
  }

  const visible = buildVisibilityFilter(opts);
  let opCount = 0;
  const checkTimeout = () => {
    if ((++opCount & 1023) === 0) checkTimeoutNow();
  };

  let scannedRows = 0;
  const tickScan = (n = 1) => {
    scannedRows += n;
    if (scannedRows > limits.maxScanRows) {
      bad('scan-limit-exceeded', `exceeded maxScanRows=${limits.maxScanRows}`, { scannedRows, maxScanRows: limits.maxScanRows });
    }
  };

  // With an explicit outer output cap, intermediate results use the scan
  // budget. This allows SQL to aggregate large inputs without truncating them.
  const executionLimits = opts.resultRowLimit === undefined ? limits : {
    ...limits, maxResultRows: Math.max(limits.maxResultRows, limits.maxScanRows),
  };
  const ctx = {
    snapshot,
    tablesMap,
    virtualTables,
    limits: executionLimits,
    dialect,
    visible,
    tickScan,
    checkTimeout,
    checkTimeoutNow,
    outerScope: null,
    outerBindings: null,
    uncorrelatedCache: new WeakMap(),
    describeResult: opts.describeResult === true,
  };

  // The REST row limit applies to the result of the outermost query.
  const cappedAst = opts.resultRowLimit === undefined ? ast : {
    ...ast,
    limit: Math.min(ast.limit ?? Infinity, opts.resultRowLimit, Math.max(0, limits.maxResultRows - (ast.offset ?? 0))),
  };
  // Never derive this allowance from the SQL request or from an untrusted
  // table provider. Keep caller-specified scan limits authoritative.
  let sourceScanned = 0;
  const sourceMeter = (size: number) => (count = 1) => {
    const fromSource = Math.min(count, size - sourceScanned);
    sourceScanned += fromSource;
    if (count > fromSource) tickScan(count - fromSource);
  };
  const { columns, rows, columnTypes } = executeQueryNode(cappedAst, {
    ...ctx, rootSelect: cappedAst, sourceMeter, verifiedSourceRows, subqueryBindings: new WeakMap<object, SubqueryBinding>(),
  });
  checkTimeoutNow();

  const outputBytes = Buffer.byteLength(stringifySqlJson(rows), 'utf8');
  checkTimeoutNow();
  if (outputBytes > limits.maxOutputBytes) {
    bad('output-size-exceeded', `result size ${outputBytes} exceeds maxOutputBytes=${limits.maxOutputBytes}`);
  }

  return {
    basisCid: snapshot.basisCid,
    query: sql,
    columns,
    rows: opts.describeResult || opts.preserveBigInt ? rows : sqlJsonRows(rows),
    ...((opts.describeResult || opts.preserveBigInt) && columnTypes ? { columnTypes } : {}),
    rowCount: rows.length,
    scannedRows: scannedRows + sourceScanned,
    readOnly: true,
    limits,
  };
}

// --- Reusable Parameterized Ontology SQL Functions ---

/**
 * Define and validate a reusable, read-only parameterized Palantir Ontology SQL Function.
 * Validates single optional DECLARE + single SELECT, extracts scalar & Object Set parameter specs.
 */
export function defineOntologySqlFunction(def) {
  if (!def || typeof def !== 'object' || Array.isArray(def)) {
    bad('sql-invalid-function', 'function definition must be an object');
  }
  const apiName = typeof def.apiName === 'string' ? def.apiName.trim() : '';
  if (!apiName || !/^[A-Za-z_][A-Za-z0-9_-]{0,127}$/.test(apiName)) {
    bad('sql-invalid-function', `invalid function apiName "${String(def.apiName)}"`);
  }
  assertSafeSqlIdent(apiName);
  if (typeof def.sql !== 'string' || !def.sql.trim()) {
    bad('sql-invalid-function', `${apiName}: sql query string is required`);
  }
  // Parse & validate read-only single DECLARE + single SELECT (throws SqlError if write/DDL/SET/multi-stmt)
  const ast = parseSql(def.sql, { dialect: 'palantir' });
  if (ast.explain) bad('sql-invalid-function', `${apiName}: EXPLAIN is not allowed in SQL function body`);

  const inferredParams = {};
  if (Array.isArray(ast.declares)) {
    for (const d of ast.declares) {
      if (d.kind === 'objectSet') {
        inferredParams[d.name] = {
          kind: 'objectSet',
          objectType: d.objectType,
          required: false,
          dataType: { type: 'objectSet', objectTypeApiName: d.objectType },
        };
      } else {
        inferredParams[d.name] = {
          kind: 'scalar',
          type: d.dataType ?? 'STRING',
          required: d.defaultExpr === null,
          dataType: { type: (d.dataType ?? 'string').toLowerCase() },
        };
      }
    }
  }
  const parameters = def.parameters
    ? { ...inferredParams, ...def.parameters }
    : inferredParams;

  return Object.freeze({
    apiName,
    rid: def.rid ?? `ri.function-registry.main.function.${apiName}`,
    version: def.version ?? '1.0.0',
    description: def.description ?? '',
    sql: def.sql,
    parameters: Object.freeze(parameters),
    output: def.output ?? { type: 'array', subType: { type: 'struct', fields: [] } },
    typeReferences: def.typeReferences ?? {},
  });
}

export function ontologySqlFunctionMetadata(definition: ReturnType<typeof defineOntologySqlFunction>) {
  const { apiName, rid, version, description, parameters, output, typeReferences } = definition;
  return { apiName, rid, version, description, parameters, output, typeReferences };
}

/**
 * Execute a defined Ontology SQL Function by definition object or registered `apiName`.
 * Binds caller parameters (scalars + object sets) and returns typed list-of-structs output.
 */
export function executeOntologySqlFunction(snapshot, fnDefOrName, params = {}, opts = {}) {
  let fnDef = null;
  if (typeof fnDefOrName === 'string') {
    const registry = opts.sqlFunctions ?? snapshot?.sqlFunctions;
    if (Array.isArray(registry)) {
      fnDef = registry.find((f) => f.apiName === fnDefOrName) ?? null;
    } else if (registry instanceof Map) {
      fnDef = registry.get(fnDefOrName) ?? null;
    } else if (registry && typeof registry === 'object') {
      fnDef = registry[fnDefOrName] ?? null;
    }
    if (!fnDef) bad('sql-unknown-function', `ontology SQL function "${fnDefOrName}" not found`);
  } else {
    fnDef = fnDefOrName;
  }
  const validated = fnDef?.sql ? defineOntologySqlFunction(fnDef) : bad('sql-invalid-function', 'invalid function');

  const inputParams = params && typeof params === 'object' ? params : {};
  const scalarParams = {};
  const objectSets = {};
  for (const [pName, pSpec] of Object.entries(validated.parameters ?? {})) {
    const hasVal = Object.hasOwn(inputParams, pName) || Object.hasOwn(inputParams, `@${pName}`);
    const rawVal = Object.hasOwn(inputParams, pName) ? inputParams[pName] : inputParams[`@${pName}`];
    if (!hasVal || rawVal === undefined) {
      if (pSpec?.required) bad('sql-missing-parameter', `${validated.apiName}: missing required parameter "${pName}"`);
      continue;
    }
    if (pSpec?.kind === 'objectSet' || pSpec?.dataType?.type === 'objectSet') {
      objectSets[pName] = rawVal;
    } else {
      scalarParams[pName] = rawVal;
    }
  }
  // Forward any additional params not explicitly declared in metadata
  for (const [k, v] of Object.entries(inputParams)) {
    const clean = k.startsWith('@') ? k.slice(1) : k;
    if (!Object.hasOwn(scalarParams, clean) && !Object.hasOwn(objectSets, clean)) {
      scalarParams[clean] = v;
    }
  }

  const res = executeSql(snapshot, validated.sql, {
    ...opts,
    dialect: opts.dialect ?? 'palantir',
    parameters: { ...(opts.parameters ?? {}), ...scalarParams },
    objectSets: { ...(opts.objectSets ?? {}), ...objectSets },
  });

  return {
    apiName: validated.apiName,
    rid: validated.rid,
    version: validated.version,
    basisCid: res.basisCid,
    columns: res.columns,
    value: res.rows,
    rows: res.rows,
    rowCount: res.rowCount,
    scannedRows: res.scannedRows,
    readOnly: true,
  };
}
