// Spark SQL / Palantir Foundry Ontology SQL standard function library,
// CAST / TRY_CAST conversions, LIKE / ILIKE / RLIKE matching, and UTC date/time helpers.
//
// Zero external dependencies. Fail-closed on ReDoS-prone regex patterns and invalid casts.

import { castDecimal, decimalIntegral, parseDecimalType, roundDecimal, roundPrimitive, SqlDecimal } from './ontology-sql-decimal.mts';
import { formatSqlCalendar, isSqlTimestampType, parseSqlCalendar, parseSqlTimestamp, SqlTimestamp } from './ontology-sql-datetime.mts';
import { fitsInt64, parseInt64, stringifySqlJson } from './ontology-sql-int64.mts';
import { listElementType, ontologyTypeName, parseOntologyType, validStructFieldNames, type SqlArrowType } from './ontology-sql-types.mts';
import { isSqlFloatingType, sparkFloatText } from './ontology-sql-float-text.mts';
import { lookupSqlMapKey, makeSqlMap } from './ontology-sql-map.mts';
import { decodeFormUrl, encodeFormUrl } from './ontology-sql-url.mts';
import { canonicalLanguageTag, formatMf2, localeFallbackRank, Mf2OutputLimitError, Mf2PatternError } from './ontology-sql-mf2.mts';

const MAX_REGEX_PATTERN_LENGTH = 256;
const MAX_PAD_LENGTH = 65_536;

export const AGGREGATE_FUNC_NAMES = new Set([
  'COUNT',
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'COLLECT_SET',
  'COLLECT_LIST',
  'STDDEV',
  'STDDEV_SAMP',
  'STDDEV_POP',
  'VARIANCE',
  'VAR_SAMP',
  'VAR_POP',
  'PERCENTILE',
  'APPROX_PERCENTILE',
]);

export const WINDOW_ONLY_FUNC_NAMES = new Set([
  'ROW_NUMBER',
  'RANK',
  'DENSE_RANK',
  'NTILE',
  'LAG',
  'LEAD',
  'FIRST_VALUE',
  'LAST_VALUE',
  'NTH_VALUE',
]);

export const WINDOW_DEVIATIONS = new Set(['STDDEV', 'STDDEV_POP', 'STDDEV_SAMP']);

export const WINDOW_AGGREGATE_FUNC_NAMES = new Set([
  ...WINDOW_DEVIATIONS,
  'COUNT',
  'SUM',
  'AVG',
  'MIN',
  'MAX',
]);

export const GENERATOR_FUNC_NAMES = new Set([
  'EXPLODE',
  'EXPLODE_OUTER',
]);

export const SCALAR_FUNC_NAMES = new Set([
  // String & general
  'LOWER',
  'UPPER',
  'LENGTH',
  'CHAR_LENGTH',
  'CHARACTER_LENGTH',
  'COALESCE',
  'NVL',
  'IFNULL',
  'NULLIF',
  'IF',
  'TRIM',
  'LTRIM',
  'RTRIM',
  'CONCAT',
  'CONCAT_WS',
  'CONTAINS',
  'STARTSWITH',
  'ENDSWITH',
  'SPLIT',
  'SUBSTR',
  'SUBSTRING',
  'REPLACE',
  'URL_ENCODE',
  'URL_DECODE',
  'LEFT',
  'RIGHT',
  'LPAD',
  'RPAD',
  'INSTR',
  'INITCAP',
  'REGEXP_LIKE',
  'REGEXP_EXTRACT',
  'REGEXP_REPLACE',
  'RLIKE',
  // Multilingual (Yataverse extensions, codex:ontology-sql-i18n)
  'FORMAT_MESSAGE',
  'LOCALE_FALLBACK_RANK',
  'CANONICAL_LANGUAGE_TAG',
  'VALID_AT',
  // Date / Time
  'CURRENT_DATE',
  'CURRENT_TIMESTAMP',
  'DATE_FORMAT',
  'QUARTER',
  'DATE_ADD',
  'DATE_SUB',
  'DATE_DIFF',
  'DATEDIFF',
  'TO_DATE',
  'TO_TIMESTAMP',
  'DATE_TRUNC',
  'YEAR',
  'MONTH',
  'DAY',
  'DAYOFMONTH',
  'HOUR',
  'MINUTE',
  'SECOND',
  // Math
  'ABS',
  'ROUND',
  'CEIL',
  'CEILING',
  'FLOOR',
  'POWER',
  'POW',
  'SQRT',
  'MOD',
  'LN',
  'LOG10',
  'GREATEST',
  'LEAST',
  // Array / Complex
  'SIZE',
  'ARRAY',
  'MAP',
  'MAP_FROM_ARRAYS',
  'MAP_FROM_ENTRIES',
  'MAP_CONCAT',
  'MAP_KEYS',
  'MAP_VALUES',
  'MAP_ENTRIES',
  'MAP_CONTAINS_KEY',
  'NAMED_STRUCT',
  'ARRAY_SIZE',
  'ARRAY_JOIN',
  'ARRAY_CONTAINS',
  'GET',
  'ELEMENT_AT',
  'CARDINALITY',
]);

export const CAST_TYPE_NAMES = new Set([
  'STRING', 'VARCHAR', 'CHAR', 'TEXT', 'BINARY',
  'INT', 'INTEGER', 'SMALLINT', 'TINYINT', 'BIGINT', 'LONG',
  'DOUBLE', 'FLOAT', 'REAL', 'DECIMAL', 'NUMERIC',
  'BOOLEAN', 'BOOL',
  'DATE', 'TIMESTAMP', 'TIMESTAMP_NTZ',
]);

const NESTED_QUANTIFIER_RE = /\([^)]*[+*?][^)]*\)[+*?]/;

// The two Foundry regex functions use Spark's Java pattern syntax.
// Keep native SQL on its original matcher. Generated assertions and
// alternations must not add captures: both functions expose group numbers.
const JAVA_SPACES = new Map([
  ['s', '\\x09-\\x0d\\x20'],
  ['h', '\\t\\x20\\xa0\\u1680\\u180e\\u2000-\\u200a\\u202f\\u205f\\u3000'],
  ['v', '\\x0a-\\x0d\\x85\\u2028\\u2029'],
]);

const JAVA_NON_SPACES = new Map([
  ['S', '\\x00-\\x08\\x0e-\\x1f\\x21-\\u{10ffff}'],
  ['H', '\\x00-\\x08\\x0a-\\x1f\\x21-\\x9f\\xa1-\\u167f\\u1681-\\u180d\\u180f-\\u1fff\\u200b-\\u202e\\u2030-\\u205e\\u2060-\\u2fff\\u3001-\\u{10ffff}'],
  ['V', '\\x00-\\x09\\x0e-\\x84\\x86-\\u2027\\u202a-\\u{10ffff}'],
]);

function sparkPattern(pattern: string): RegExp {
  let start = 0;
  const flags = new Set<string>();
  for (;;) {
    const prefix = /^\(\?([dimsu]+)\)/.exec(pattern.slice(start));
    if (!prefix) break;
    for (const flag of prefix[1]) flags.add(flag);
    start += prefix[0].length;
  }
  const unix = flags.has('d');
  const single = flags.has('s');
  const multi = flags.has('m');
  const asciiFold = flags.has('i') && !flags.has('u');
  const line = unix ? '\\n' : '(?:\\r\\n|(?<!\\r)\\n|[\\r\\x85\\u2028\\u2029])';
  const finalLine = '(?=$|' + line + '$)';
  const begin = unix ? '(?:^|(?<=\\n))' : '(?:^|(?<=[\\n\\x85\\u2028\\u2029])|(?<=\\r)(?!\\n))';
  const literal = (c: string) => '\\u{' + c.codePointAt(0)!.toString(16) + '}';
  const opposite = (c: string) => c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase();
  let source = '';
  let inClass = false;
  let quoted = false;
  for (let i = start; i < pattern.length; i++) {
    const c = pattern[i];
    if (quoted) {
      if (pattern.startsWith('\\E', i)) { quoted = false; i++; continue; }
      const point = String.fromCodePoint(pattern.codePointAt(i)!);
      source += asciiFold && /[a-zA-Z]/.test(point)
        ? (inClass ? point + opposite(point) : '[' + point + opposite(point) + ']')
        : literal(point);
      i += point.length - 1;
      continue;
    }
    if (c === '\\') {
      const next = pattern[++i];
      if (!next) throw new SyntaxError('incomplete regex escape');
      if (next === 'Q') { quoted = true; continue; }
      if (!inClass && next === 'A') { source += '^'; continue; }
      if (!inClass && next === 'z') { source += '$'; continue; }
      if (!inClass && next === 'Z') { source += finalLine; continue; }
      if (!inClass && next === 'R') { source += '(?:\\r\\n|[' + JAVA_SPACES.get('v') + '])'; continue; }
      const chars = JAVA_SPACES.get(next.toLowerCase());
      if (chars) {
        const negative = next === next.toUpperCase();
        source += inClass ? (JAVA_NON_SPACES.get(next) ?? chars) : '[' + (negative ? '^' : '') + chars + ']';
        continue;
      }
      // Preserve names and escape bodies even in ASCII case-insensitive mode.
      const atom = /^(?:[pP]\{[^}]+\}|k<[a-zA-Z][a-zA-Z0-9]*>|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|c[A-Za-z])/.exec(pattern.slice(i));
      if (atom) {
        source += '\\' + atom[0];
        i += atom[0].length - 1;
      } else if (!/[a-zA-Z0-9]/.test(next)) {
        source += literal(next);
      } else source += '\\' + next;
      continue;
    }
    if (!inClass && c === '(') {
      const named = /^\(\?<([a-zA-Z][a-zA-Z0-9]*)>/.exec(pattern.slice(i));
      if (named) { source += named[0]; i += named[0].length - 1; continue; }
    }
    if (!inClass && c === '.') {
      source += single ? '[\\s\\S]' : unix ? '[^\\n]' : '[^\\r\\n\\x85\\u2028\\u2029]';
    } else if (!inClass && c === '$') {
      source += multi ? '(?=$|' + line + ')' : finalLine;
    } else if (!inClass && c === '^' && multi) {
      source += '(?=[\\s\\S])' + begin;
    } else if (asciiFold && /[a-zA-Z]/.test(c)) {
      const range = inClass && /^(?:[a-z]-[a-z]|[A-Z]-[A-Z])/.exec(pattern.slice(i));
      if (range) {
        source += range[0] + opposite(c) + '-' + opposite(pattern[i + 2]);
        i += 2;
      } else source += inClass ? c + opposite(c) : '[' + c + opposite(c) + ']';
    } else {
      if (c === '[') inClass = true;
      if (c === ']') inClass = false;
      source += c;
    }
  }
  return new RegExp(source, flags.has('i') && !asciiFold ? 'iu' : 'u');
}

export function compileBoundedRegex(pattern, ErrorCtor, spark = false) {
  if (typeof pattern !== 'string') return null;
  if (pattern.length > MAX_REGEX_PATTERN_LENGTH) {
    throw new ErrorCtor('sql-invalid-regex', `regex pattern exceeds ${MAX_REGEX_PATTERN_LENGTH} characters`);
  }
  if (NESTED_QUANTIFIER_RE.test(pattern)) {
    throw new ErrorCtor('sql-invalid-regex', 'nested quantifiers are refused to prevent ReDoS');
  }
  try {
    return spark ? sparkPattern(pattern) : new RegExp(pattern);
  } catch (e) {
    throw new ErrorCtor('sql-invalid-regex', e.message);
  }
}

// Spark uses Matcher.appendReplacement. Parse on the first match only:
// an unused replacement (even a malformed one) never contributes to a row.
type Substitution = string | number | { name: string };

function replacementParts(template: string, first: RegExpMatchArray, ErrorCtor): Substitution[] {
  const parts: Substitution[] = [];
  const invalid = (): never => {
    throw new ErrorCtor('sql-invalid-argument', 'invalid REGEXP_REPLACE replacement');
  };
  let literal = 0;
  for (let i = 0; i < template.length; i++) {
    const c = template[i];
    if (c !== '\\' && c !== '$') continue;
    if (literal < i) parts.push(template.slice(literal, i));
    if (++i === template.length) invalid();
    if (c === '\\') {
      parts.push(template[i]);
    } else if (template[i] === '{') {
      const end = template.indexOf('}', i + 1);
      if (end === -1) invalid();
      const name = template.slice(i + 1, end);
      if (!/^[A-Za-z][A-Za-z0-9]*$/.test(name) || !first.groups || !Object.hasOwn(first.groups, name)) invalid();
      parts.push({ name });
      i = end;
    } else {
      // Group zero is the whole match. Consume additional digits only
      // while the capture exists, leaving the rest as literal text.
      let index = template.charCodeAt(i) - 48;
      if (index < 0 || index > 9 || index >= first.length) invalid();
      while (i + 1 < template.length) {
        const digit = template.charCodeAt(i + 1) - 48;
        const next = index * 10 + digit;
        if (digit < 0 || digit > 9 || next >= first.length) break;
        index = next;
        i++;
      }
      parts.push(index);
    }
    literal = i + 1;
  }
  if (literal < template.length) parts.push(template.slice(literal));
  return parts;
}

function replaceSpark(input: string, re: RegExp, template: string, ErrorCtor, maxOutputBytes: number,
  checkTimeout?: () => void) {
  let parts: Substitution[] | undefined;
  let output = '';
  let previous = 0;
  function append(text: string) {
    checkTimeout?.();
    // Each UTF-16 code unit requires at least one byte of UTF-8.
    if (output.length + text.length > maxOutputBytes) {
      throw new ErrorCtor('output-size-exceeded', 'REGEXP_REPLACE exceeds the output limit');
    }
    output += text;
  }
  for (const match of input.matchAll(re)) {
    parts ??= replacementParts(template, match, ErrorCtor);
    append(input.slice(previous, match.index));
    for (const part of parts) {
      if (typeof part === 'string') append(part);
      else if (typeof part === 'number') append(match[part] ?? '');
      else append(match.groups![part.name] ?? '');
    }
    previous = match.index! + match[0].length;
  }
  if (!parts) return input;
  append(input.slice(previous));
  return output;
}

/**
 * SQL LIKE / ILIKE matcher supporting optional single-character ESCAPE clause.
 * Returns `null` (SQL UNKNOWN) when value or pattern is null/undefined.
 */
export function likeMatch(value, pattern, { escapeChar = null, caseInsensitive = false } = {}, ErrorCtor?) {
  if (value === null || value === undefined || pattern === null || pattern === undefined) return null;
  // SQL's single-character wildcard consumes one code point.
  const s = [...(caseInsensitive ? String(value).toLowerCase() : String(value))];
  const p = [...(caseInsensitive ? String(pattern).toLowerCase() : String(pattern))];
  const esc = escapeChar == null ? undefined : [...String(escapeChar)][0];

  // Tokenize pattern into literal / anyChar (_) / wildcard (%)
  const toks = [];
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === esc) {
      if (ErrorCtor && p[i + 1] !== '%' && p[i + 1] !== '_' && p[i + 1] !== esc) {
        throw new ErrorCtor('sql-invalid-argument', 'invalid escape in LIKE pattern');
      }
      if (i + 1 < p.length) {
        toks.push({ kind: 'lit', ch: p[i + 1] });
        i += 1;
      } else {
        toks.push({ kind: 'lit', ch });
      }
    } else if (ch === '%') {
      if (toks.length === 0 || toks[toks.length - 1].kind !== 'wild') {
        toks.push({ kind: 'wild' });
      }
    } else if (ch === '_') {
      toks.push({ kind: 'any' });
    } else {
      toks.push({ kind: 'lit', ch });
    }
  }

  let si = 0;
  let ti = 0;
  let starTi = -1;
  let matchSi = 0;
  while (si < s.length) {
    if (ti < toks.length && (toks[ti].kind === 'any' || (toks[ti].kind === 'lit' && toks[ti].ch === s[si]))) {
      si += 1;
      ti += 1;
    } else if (ti < toks.length && toks[ti].kind === 'wild') {
      starTi = ti++;
      matchSi = si;
    } else if (starTi !== -1) {
      ti = starTi + 1;
      si = ++matchSi;
    } else {
      return false;
    }
  }
  while (ti < toks.length && toks[ti].kind === 'wild') ti += 1;
  return ti === toks.length;
}

// --- UTC Date / Time Helpers ---

const ISO_DATE_ONLY_RE = /^(?:\d{4}|[+-]\d{4,6})-\d{2}-\d{2}$/;
const ISO_TS_SPACE_RE = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z|[+-]\d{2}:?\d{2})?$/;

export function parseSqlDate(val) {
  if (val instanceof SqlTimestamp) {
    val = val.toString() + (val.type === 'TimestampMicrosecondNTZ' ? 'Z' : '');
  }
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return null;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof val !== 'string') return null;
  const s = val.trim();
  if (!s) return null;
  if (ISO_DATE_ONLY_RE.test(s)) return parseSqlCalendar(s, true)?.date ?? null;
  const tm = ISO_TS_SPACE_RE.exec(s);
  if (tm) {
    const iso = `${tm[1]}T${tm[2]}${tm[3] ?? 'Z'}`;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  // If ISO timestamp has no timezone suffix, interpret as UTC for deterministic behavior
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s) ? `${s}Z` : s;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatIsoDate(d) {
  return d.toISOString().split('T', 1)[0];
}

export function formatIsoTimestamp(d) {
  return d.toISOString();
}

export function extractDateField(field, val, ErrorCtor) {
  if (val === null || val === undefined) return null;
  const d = parseSqlDate(val);
  if (!d) return null;
  const f = String(field).toUpperCase();
  switch (f) {
    case 'YEAR': return d.getUTCFullYear();
    case 'QUARTER': return Math.floor(d.getUTCMonth() / 3) + 1;
    case 'MONTH': return d.getUTCMonth() + 1;
    case 'DAY':
    case 'DAYOFMONTH': return d.getUTCDate();
    case 'HOUR': return d.getUTCHours();
    case 'MINUTE': return d.getUTCMinutes();
    case 'SECOND': return d.getUTCSeconds();
    case 'DOW':
    case 'DAYOFWEEK': return d.getUTCDay() + 1; // Spark SQL: Sunday=1 .. Saturday=7
    case 'DOY':
    case 'DAYOFYEAR': {
      const start = Date.UTC(d.getUTCFullYear(), 0, 1);
      return Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - start) / 86_400_000) + 1;
    }
    case 'EPOCH': return Math.floor(d.getTime() / 1000);
    default:
      throw new ErrorCtor('sql-unsupported-extract-field', `unsupported EXTRACT field "${field}"`);
  }
}

// --- CAST / TRY_CAST ---

export function castValue(val, targetType, tryCast, ErrorCtor, sourceType?: SqlArrowType, ansi = false) {
  if (val === null || val === undefined) return null;
  if (sourceType === 'Float32' && typeof val === 'number') val = Math.fround(val);
  const t = String(targetType).toUpperCase();
  const fail = (detail) => {
    if (tryCast) return null;
    throw new ErrorCtor('sql-cast-error', ansi
      ? `cannot CAST value AS ${t}${detail ? `: ${detail}` : ''}`
      : `cannot CAST ${stringifySqlJson(val)} AS ${t}${detail ? `: ${detail}` : ''}`);
  };

  const decimal = parseDecimalType(t);
  if (decimal) return castDecimal(val, decimal) ?? fail('invalid decimal or precision exceeded');
  if (t.startsWith('ARRAY<') && t.endsWith('>')) {
    if (!Array.isArray(val)) return fail('expected an array');
    // Nested STRUCT field names are case-sensitive in the Arrow schema.
    const element = String(targetType).slice(6, -1);
    const sourceElement = listElementType(sourceType);
    return val.map(value => castValue(value, element, tryCast, ErrorCtor, sourceElement, ansi));
  }
  if (t.startsWith('STRUCT<') && t.endsWith('>')) {
    const fields = parseOntologyType(String(targetType)).structFieldTypes;
    if (!fields || typeof val !== 'object' || Array.isArray(val) || val instanceof Map
        || val instanceof Uint8Array || val instanceof SqlDecimal || val instanceof SqlTimestamp) {
      return fail('expected a struct');
    }
    const source = typeof sourceType === 'object' && sourceType.kind === 'Struct' ? sourceType.fields : undefined;
    const names = source?.map(field => field.name) ?? Object.keys(val);
    if (names.length !== fields.length) return fail('struct field count mismatch');
    // Spark converts struct fields by ordinal, using the target names for the result.
    return Object.fromEntries(fields.map(({ apiName, dataType }, i): [string, unknown] => {
      const input = Object.hasOwn(val, names[i]) ? val[names[i]] : null;
      return [apiName, castValue(input, ontologyTypeName(dataType), tryCast, ErrorCtor, source?.[i].type, ansi)];
    }));
  }
  if (t.startsWith('MAP<') && t.endsWith('>')) {
    const map = parseOntologyType(String(targetType));
    if (!map.keyType || !map.valueType || !(val instanceof Map)) return fail('expected a map');
    const keyType = ontologyTypeName(map.keyType);
    const valueType = ontologyTypeName(map.valueType);
    try {
      return makeSqlMap(Array.from(val, ([key, value]) => [
        castValue(key, keyType, tryCast, ErrorCtor, undefined, ansi),
        castValue(value, valueType, tryCast, ErrorCtor, undefined, ansi),
      ]), ErrorCtor);
    } catch (error) {
      if (tryCast) return null;
      throw error;
    }
  }

  switch (t) {
    case 'STRING':
    case 'VARCHAR':
    case 'CHAR':
    case 'TEXT':
      if (val instanceof Uint8Array) return new TextDecoder('utf-8', { ignoreBOM: true }).decode(val);
      if (isSqlFloatingType(sourceType) && (typeof val === 'number' || typeof val === 'bigint' || val instanceof SqlDecimal)) {
        return sparkFloatText(Number(val), sourceType);
      }
      if (val instanceof SqlTimestamp && val.type === 'TimestampMicrosecondNTZ') {
        return val.toString().replace('T', ' ').replace(/\.?0+$/, '');
      }
      if (val instanceof SqlDecimal || val instanceof SqlTimestamp) return val.toString();
      if (typeof val === 'object') return stringifySqlJson(val);
      return String(val);

    case 'BINARY':
      if (val instanceof Uint8Array) return val;
      return typeof val === 'string' ? new TextEncoder().encode(val) : fail('expected a string or byte sequence');

    case 'INT':
    case 'INTEGER':
    case 'SHORT':
    case 'SMALLINT':
    case 'TINYINT':
    case 'BYTE':
    case 'BIGINT':
    case 'LONG': {
      let n: bigint | undefined;
      if (val instanceof SqlDecimal) n = val.coefficient / (10n ** BigInt(val.type.scale));
      else if (typeof val === 'boolean') n = val ? 1n : 0n;
      else if (typeof val === 'number' && Number.isFinite(val)) n = BigInt(Math.trunc(val));
      // ANSI integer casts parse the entire string. Only numeric inputs
      // truncate towards zero. Keep the legacy text rule in other dialects.
      else if (typeof val === 'string' && ansi) n = parseInt64(val.trim());
      else if (typeof val === 'string' && /^[+-]?\d+(?:\.\d+)?$/.test(val.trim())) n = parseInt64(val.trim().split('.')[0]);
      else if (typeof val === 'bigint') n = val;
      else return fail('invalid integer literal');
      const bits = (t === 'TINYINT' || t === 'BYTE') ? 8 : (t === 'SMALLINT' || t === 'SHORT') ? 16 : t === 'INT' || t === 'INTEGER' ? 32 : 64;
      const bound = 1n << BigInt(bits - 1);
      if (n === undefined || n < -bound || n >= bound) {
        if (ansi && typeof val === 'string') {
          if (tryCast) return null;
          throw new ErrorCtor('sql-cast-error', 'Invalid integer text or out of range');
        }
        return fail('integer out of range');
      }
      return bits === 64 ? n : Number(n);
    }

    case 'DOUBLE':
    case 'FLOAT':
    case 'REAL': {
      const finishFloat = (n: number) => {
        const out = t === 'DOUBLE' ? n : Math.fround(n);
        return Number.isFinite(out) ? out : fail('non-finite number');
      };
      if (val instanceof SqlDecimal) return finishFloat(Number(val.toString()));
      if (typeof val === 'boolean') return val ? 1 : 0;
      if (typeof val === 'bigint') return finishFloat(Number(val));
      if (typeof val === 'number') return Number.isFinite(val) ? finishFloat(val) : fail('non-finite number');
      if (typeof val === 'string') {
        const s = val.trim();
        if (!s) return fail('empty string');
        if (ansi && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return fail('invalid number');
        const n = Number(s);
        if (!Number.isFinite(n)) return fail('invalid number');
        return finishFloat(n);
      }
      return fail('unsupported source type');
    }

    case 'BOOLEAN':
    case 'BOOL': {
      if (val instanceof SqlDecimal) return val.coefficient !== 0n;
      if (typeof val === 'bigint') return val !== 0n;
      if (typeof val === 'boolean') return val;
      if (typeof val === 'number') return val !== 0;
      if (typeof val === 'string') {
        const low = val.trim().toLowerCase();
        if (low === 'true' || low === 't' || low === '1' || low === 'yes' || low === 'y') return true;
        if (low === 'false' || low === 'f' || low === '0' || low === 'no' || low === 'n') return false;
        return fail('invalid boolean literal');
      }
      return fail('unsupported source type');
    }

    case 'DATE': {
      const d = ansi ? parseSqlCalendar(val)?.date
        : (val instanceof SqlTimestamp ? parseSqlCalendar(val)?.date : parseSqlDate(val));
      if (!d) return fail('invalid date');
      return formatIsoDate(d);
    }

    case 'TIMESTAMP': {
      return (ansi ? parseSqlTimestamp(val) : (parseSqlTimestamp(val) ?? parseSqlTimestamp(parseSqlDate(val))))
        ?? fail('invalid timestamp');
    }

    case 'TIMESTAMP_NTZ':
      return parseSqlTimestamp(val, 'TimestampMicrosecondNTZ', true) ?? fail('invalid timestamp without time zone');

    default:
      throw new ErrorCtor('sql-unsupported-type', `unsupported CAST target type "${targetType}"`);
  }
}

// --- String Helpers ---

function trimWithChars(str, chars, mode) {
  if (chars === undefined || chars === null) {
    if (mode === 'both') return str.trim();
    if (mode === 'left') return str.trimStart();
    return str.trimEnd();
  }
  const set = new Set(String(chars));
  const points = [...str];
  let start = 0;
  let end = points.length;
  if (mode === 'both' || mode === 'left') {
    while (start < end && set.has(points[start])) start += 1;
  }
  if (mode === 'both' || mode === 'right') {
    while (end > start && set.has(points[end - 1])) end -= 1;
  }
  return start === 0 && end === points.length ? str : points.slice(start, end).join('');
}

function toFiniteNumber(v) {
  if (v === null || v === undefined || typeof v === 'boolean') return NaN;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : NaN;
}

// --- Multilingual helpers (codex:ontology-sql-i18n) ---

/** Yataverse multilingual extensions; Foundry-strict Ontology SQL (ontologyFunctions) rejects them. */
export const I18N_FUNC_NAMES = new Set(['FORMAT_MESSAGE', 'LOCALE_FALLBACK_RANK', 'CANONICAL_LANGUAGE_TAG', 'VALID_AT']);

function sqlLocale(raw, fn, ErrorCtor) {
  const tag = canonicalLanguageTag(raw);
  if (!tag) throw new ErrorCtor('sql-invalid-argument', `${fn} language tag is not a well-formed BCP 47 tag`);
  return tag;
}

function caseMap(fn, args, ErrorCtor) {
  const v0 = args[0];
  if (v0 == null) return null;
  if (args.length < 2) return fn === 'LOWER' ? String(v0).toLowerCase() : String(v0).toUpperCase();
  if (args[1] == null) return null;
  // Locale-sensitive case mapping (Unicode SpecialCasing: tr/az dotted I, lt dot above), as
  // String.prototype.toLocale{Lower,Upper}Case; the same input and tag always give the same output.
  const tag = sqlLocale(args[1], fn, ErrorCtor);
  return fn === 'LOWER' ? String(v0).toLocaleLowerCase(tag) : String(v0).toLocaleUpperCase(tag);
}

function validityInstant(value, fn, ErrorCtor) {
  const timestamp = parseSqlTimestamp(value);
  if (!timestamp) throw new ErrorCtor('sql-invalid-argument', `${fn} expects timestamps`);
  return timestamp.microsSinceEpoch;
}

// FORMAT_MESSAGE(pattern, languageTag [, name, value]...): MF2 subset of ontology-sql-mf2.mts.
function formatMessage(args, ErrorCtor, maxOutputBytes) {
  if (args.length < 2 || args.length % 2 !== 0) {
    throw new ErrorCtor('sql-syntax-error', 'FORMAT_MESSAGE requires a pattern, a language tag and name/value pairs');
  }
  if (args[0] == null || args[1] == null) return null;
  if (typeof args[0] !== 'string') throw new ErrorCtor('sql-invalid-argument', 'FORMAT_MESSAGE pattern must be a string');
  const tag = sqlLocale(args[1], 'FORMAT_MESSAGE', ErrorCtor);
  const named = new Map();
  for (let i = 2; i < args.length; i += 2) {
    const name = args[i];
    if (typeof name !== 'string' || !name) throw new ErrorCtor('sql-invalid-argument', 'FORMAT_MESSAGE argument names must be non-empty strings');
    if (named.has(name)) throw new ErrorCtor('sql-invalid-argument', `FORMAT_MESSAGE argument '${name}' is given twice`);
    named.set(name, args[i + 1]);
  }
  try {
    return formatMf2(args[0], tag, named, maxOutputBytes);
  } catch (err) {
    if (err instanceof Mf2PatternError) throw new ErrorCtor('sql-invalid-message-pattern', err.message, { mf2Error: err.type });
    if (err instanceof Mf2OutputLimitError) throw new ErrorCtor('output-size-exceeded', `FORMAT_MESSAGE exceeds maxOutputBytes=${maxOutputBytes}`);
    throw err;
  }
}

// --- Scalar Function Evaluator ---

export function evalScalarFunction(fn, args, compareValues, ErrorCtor, maxOutputBytes, sourceType?: SqlArrowType,
  matchWithoutCaptures = false, sparkRegex = false, checkTimeout?: () => void) {
  const n = args.length;
  switch (fn) {
    // --- General / Null handling ---
    case 'COALESCE':
    case 'NVL':
    case 'IFNULL': {
      for (let i = 0; i < n; i++) {
        if (args[i] !== null && args[i] !== undefined) return args[i];
      }
      return null;
    }
    case 'NULLIF': {
      if (n < 2) throw new ErrorCtor('sql-syntax-error', 'NULLIF requires 2 arguments');
      const a = args[0];
      const b = args[1];
      if (a === null || a === undefined) return null;
      if (b !== null && b !== undefined && compareValues(a, b) === 0) return null;
      return a;
    }
    case 'IF': {
      if (n !== 3) throw new ErrorCtor('sql-syntax-error', 'IF requires 3 arguments');
      return args[0] === true ? args[1] : args[2];
    }

    // --- String functions ---
    case 'LOWER':
    case 'UPPER':
      return caseMap(fn, args, ErrorCtor);
    case 'FORMAT_MESSAGE':
      return formatMessage(args, ErrorCtor, maxOutputBytes);
    case 'CANONICAL_LANGUAGE_TAG':
      return args[0] == null ? null : canonicalLanguageTag(args[0]);
    case 'LOCALE_FALLBACK_RANK': {
      if (args[0] == null || args[1] == null || (n > 2 && args[2] == null)) return null;
      if (n > 2) sqlLocale(args[2], fn, ErrorCtor);
      sqlLocale(args[1], fn, ErrorCtor);
      return n > 2 ? localeFallbackRank(args[0], args[1], args[2]) : localeFallbackRank(args[0], args[1]);
    }
    case 'VALID_AT': {
      // Half-open validity window [validFrom, validTo); a NULL bound is open.
      if (args[2] == null) return null;
      const at = validityInstant(args[2], fn, ErrorCtor);
      if (args[0] != null && validityInstant(args[0], fn, ErrorCtor) > at) return false;
      if (args[1] != null && validityInstant(args[1], fn, ErrorCtor) <= at) return false;
      return true;
    }
    case 'LENGTH':
    case 'CHAR_LENGTH':
    case 'CHARACTER_LENGTH': {
      const v0 = args[0];
      if (v0 == null || v0 instanceof Uint8Array) return v0?.byteLength ?? null;
      return [...String(v0)].length;
    }
    case 'TRIM': {
      if (args[0] == null) return null;
      return trimWithChars(String(args[0]), n >= 2 ? args[1] : null, 'both');
    }
    case 'LTRIM': {
      if (args[0] == null) return null;
      return trimWithChars(String(args[0]), n >= 2 ? args[1] : null, 'left');
    }
    case 'RTRIM': {
      if (args[0] == null) return null;
      return trimWithChars(String(args[0]), n >= 2 ? args[1] : null, 'right');
    }
    case 'CONCAT': {
      let out = '';
      for (let i = 0; i < n; i++) {
        if (args[i] === null || args[i] === undefined) return null;
        out += String(args[i]);
      }
      return out;
    }
    case 'CONCAT_WS': {
      if (n < 1 || args[0] === null || args[0] === undefined) return null;
      const sep = String(args[0]);
      const parts = [];
      for (let i = 1; i < n; i++) {
        const a = args[i];
        if (a === null || a === undefined) continue;
        if (Array.isArray(a)) {
          for (const item of a) {
            if (item !== null && item !== undefined) parts.push(String(item));
          }
        } else {
          parts.push(String(a));
        }
      }
      return parts.join(sep);
    }
    case 'CONTAINS': {
      if (args[0] == null || args[1] == null) return null;
      return String(args[0]).includes(String(args[1]));
    }
    case 'STARTSWITH': {
      if (args[0] == null || args[1] == null) return null;
      return String(args[0]).startsWith(String(args[1]));
    }
    case 'ENDSWITH': {
      if (args[0] == null || args[1] == null) return null;
      return String(args[0]).endsWith(String(args[1]));
    }
    case 'SPLIT': {
      if (args[0] == null || args[1] == null) return null;
      const str = String(args[0]);
      const pat = String(args[1]);
      const lim = n >= 3 && args[2] != null ? Math.trunc(Number(args[2])) : -1;
      const re = compileBoundedRegex(pat, ErrorCtor);
      if (lim > 0) {
        // Spark SQL SPLIT(str, regex, limit): at most `limit` elements, remainder unsplit
        const out = [];
        const globalRe = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
        let lastIdx = 0;
        let match;
        while (out.length < lim - 1 && (match = globalRe.exec(str)) !== null) {
          out.push(str.slice(lastIdx, match.index));
          lastIdx = match.index + match[0].length;
          if (match[0].length === 0) globalRe.lastIndex += 1;
        }
        out.push(str.slice(lastIdx));
        return out;
      }
      return str.split(re);
    }
    case 'SUBSTR':
    case 'SUBSTRING': {
      if (args[0] == null || args[1] == null) return null;
      const characters = [...String(args[0])];
      const pos = Math.trunc(Number(args[1]));
      if (!Number.isFinite(pos)) return null;
      const start = pos > 0 ? pos - 1 : (pos < 0 ? characters.length + pos : 0);
      if (n >= 3) {
        if (args[2] == null) return null;
        const len = Math.trunc(Number(args[2]));
        if (!Number.isFinite(len) || len <= 0) return '';
        return characters.slice(Math.max(0, start), Math.max(0, start + len)).join('');
      }
      return characters.slice(Math.max(0, start)).join('');
    }
    case 'REPLACE': {
      if (args[0] == null || args[1] == null) return null;
      const str = String(args[0]);
      const search = String(args[1]);
      const repl = n >= 3 ? (args[2] == null ? null : String(args[2])) : '';
      if (repl === null) return null;
      if (search === '') return str;
      return str.split(search).join(repl);
    }
    case 'URL_ENCODE':
      return args[0] == null ? null : encodeFormUrl(String(args[0]));
    case 'URL_DECODE': {
      if (args[0] == null) return null;
      const decoded = decodeFormUrl(String(args[0]));
      if (decoded === undefined) throw new ErrorCtor('sql-invalid-url-escape', 'URL_DECODE requires a valid percent escape');
      return decoded;
    }
    case 'LEFT': {
      if (args[0] == null || args[1] == null) return null;
      const len = Math.trunc(Number(args[1]));
      if (!Number.isFinite(len) || len <= 0) return '';
      return String(args[0]).slice(0, len);
    }
    case 'RIGHT': {
      if (args[0] == null || args[1] == null) return null;
      const s = String(args[0]);
      const len = Math.trunc(Number(args[1]));
      if (!Number.isFinite(len) || len <= 0) return '';
      return len >= s.length ? s : s.slice(s.length - len);
    }
    case 'LPAD':
    case 'RPAD': {
      if (args[0] == null || args[1] == null) return null;
      const s = String(args[0]);
      const targetLen = Math.trunc(Number(args[1]));
      if (!Number.isFinite(targetLen) || targetLen < 0) return '';
      if (targetLen > MAX_PAD_LENGTH) {
        throw new ErrorCtor('sql-limit-exceeded', `${fn} length exceeds ${MAX_PAD_LENGTH}`);
      }
      const pad = n >= 3 ? (args[2] == null ? null : String(args[2])) : ' ';
      if (pad === null) return null;
      if (s.length >= targetLen) return s.slice(0, targetLen);
      if (pad.length === 0) return s;
      const needed = targetLen - s.length;
      const repeated = pad.repeat(Math.ceil(needed / pad.length)).slice(0, needed);
      return fn === 'LPAD' ? repeated + s : s + repeated;
    }
    case 'INSTR': {
      if (args[0] == null || args[1] == null) return null;
      const idx = String(args[0]).indexOf(String(args[1]));
      return idx >= 0 ? idx + 1 : 0;
    }
    case 'INITCAP': {
      if (args[0] == null) return null;
      return String(args[0])
        .toLowerCase()
        .replace(/(^|\s)([a-z\u00C0-\u024F])/g, (_, sep, ch) => sep + ch.toUpperCase());
    }
    case 'REGEXP_LIKE':
    case 'RLIKE': {
      if (args[0] == null || args[1] == null) return null;
      const re = compileBoundedRegex(String(args[1]), ErrorCtor);
      return re.test(String(args[0]));
    }
    case 'REGEXP_EXTRACT': {
      if (n < 2 || n > 3) {
        throw new ErrorCtor('sql-syntax-error', 'REGEXP_EXTRACT requires 2 or 3 arguments');
      }
      if (args[0] == null || args[1] == null) return null;
      const idx = n >= 3 ? (args[2] == null ? null : Math.trunc(Number(args[2]))) : 1;
      if (idx === null || !Number.isFinite(idx)) return null;
      if (idx < 0) {
        throw new ErrorCtor('sql-invalid-argument', 'REGEXP_EXTRACT group index must be non-negative');
      }
      const re = compileBoundedRegex(String(args[1]), ErrorCtor, sparkRegex);
      const match = re.exec(String(args[0]));
      if (!match) return '';
      // Foundry documents regexp_extract('hello123', '[0-9]+') without a capture.
      // A group that did not participate still occupies a slot and must stay empty.
      if (matchWithoutCaptures && match.length === 1) return match[0];
      return idx < match.length && match[idx] !== undefined ? match[idx] : '';
    }
    case 'REGEXP_REPLACE': {
      if (n !== 3) {
        throw new ErrorCtor('sql-syntax-error', 'REGEXP_REPLACE requires 3 arguments');
      }
      if (args[0] == null || args[1] == null || args[2] == null) return null;
      const re = compileBoundedRegex(String(args[1]), ErrorCtor, sparkRegex);
      const globalRe = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
      if (sparkRegex) return replaceSpark(String(args[0]), globalRe, String(args[2]), ErrorCtor, maxOutputBytes, checkTimeout);
      return String(args[0]).replace(globalRe, String(args[2]));
    }

    // --- Date / Time functions ---
    case 'CURRENT_DATE':
      return formatIsoDate(new Date());
    case 'CURRENT_TIMESTAMP':
      return formatIsoTimestamp(new Date());
    case 'DATE_FORMAT': {
      if (args[0] == null || args[1] == null) return null;
      const instant = parseSqlCalendar(args[0]);
      if (!instant) throw new ErrorCtor('sql-invalid-argument', 'DATE_FORMAT requires a valid date or timestamp');
      const formatted = formatSqlCalendar(instant, String(args[1]));
      if (formatted === undefined) throw new ErrorCtor('sql-invalid-argument', 'invalid DATE_FORMAT pattern');
      return formatted;
    }
    case 'QUARTER': {
      if (args[0] == null) return null;
      const instant = parseSqlCalendar(args[0], !isSqlTimestampType(sourceType));
      if (!instant) throw new ErrorCtor('sql-invalid-argument', 'QUARTER requires a valid date or timestamp');
      return extractDateField('QUARTER', instant.date, ErrorCtor);
    }
    case 'DATE_ADD':
    case 'DATE_SUB': {
      if (args[0] == null || args[1] == null) return null;
      const d = parseSqlDate(args[0]);
      const days = Math.trunc(Number(args[1]));
      if (!d || !Number.isFinite(days)) return null;
      const delta = fn === 'DATE_ADD' ? days : -days;
      // Date.UTC interprets years 0..99 as 1900..1999. Work in whole UTC
      // days, including negative epochs and sub-day timestamp inputs.
      const out = new Date((Math.floor(d.getTime() / 86_400_000) + delta) * 86_400_000);
      if (!Number.isFinite(out.getTime())) throw new ErrorCtor('sql-invalid-argument', fn + ' result out of range');
      return formatIsoDate(out);
    }
    case 'DATE_DIFF':
    case 'DATEDIFF': {
      if (args[0] == null || args[1] == null) return null;
      const end = parseSqlDate(args[0]);
      const start = parseSqlDate(args[1]);
      if (!end || !start) return null;
      return Math.floor(end.getTime() / 86_400_000) - Math.floor(start.getTime() / 86_400_000);
    }
    case 'TO_DATE': {
      if (args[0] == null) return null;
      const d = parseSqlDate(args[0]);
      return d ? formatIsoDate(d) : null;
    }
    case 'TO_TIMESTAMP': {
      if (args[0] == null) return null;
      const d = parseSqlDate(args[0]);
      return d ? formatIsoTimestamp(d) : null;
    }
    case 'DATE_TRUNC': {
      if (args[0] == null || args[1] == null) return null;
      const unit = String(args[0]).trim().toLowerCase();
      const d = parseSqlDate(args[1]);
      if (!d) return null;
      const y = d.getUTCFullYear();
      const mo = d.getUTCMonth();
      const day = d.getUTCDate();
      const hr = d.getUTCHours();
      const mi = d.getUTCMinutes();
      const sec = d.getUTCSeconds();
      let truncated;
      switch (unit) {
        case 'year':
        case 'yyyy':
        case 'yy':
          truncated = new Date(Date.UTC(y, 0, 1));
          break;
        case 'quarter':
          truncated = new Date(Date.UTC(y, Math.floor(mo / 3) * 3, 1));
          break;
        case 'month':
        case 'mon':
        case 'mm':
          truncated = new Date(Date.UTC(y, mo, 1));
          break;
        case 'week': {
          // ISO week starts Monday
          const dow = (d.getUTCDay() + 6) % 7;
          truncated = new Date(Date.UTC(y, mo, day - dow));
          break;
        }
        case 'day':
        case 'dd':
          truncated = new Date(Date.UTC(y, mo, day));
          break;
        case 'hour':
          truncated = new Date(Date.UTC(y, mo, day, hr));
          break;
        case 'minute':
          truncated = new Date(Date.UTC(y, mo, day, hr, mi));
          break;
        case 'second':
          truncated = new Date(Date.UTC(y, mo, day, hr, mi, sec));
          break;
        default:
          throw new ErrorCtor('sql-invalid-argument', `unsupported DATE_TRUNC unit "${args[0]}"`);
      }
      return formatIsoTimestamp(truncated);
    }
    case 'YEAR':
      return extractDateField('YEAR', args[0], ErrorCtor);
    case 'MONTH':
      return extractDateField('MONTH', args[0], ErrorCtor);
    case 'DAY':
    case 'DAYOFMONTH':
      return extractDateField('DAY', args[0], ErrorCtor);
    case 'HOUR':
      return extractDateField('HOUR', args[0], ErrorCtor);
    case 'MINUTE':
      return extractDateField('MINUTE', args[0], ErrorCtor);
    case 'SECOND':
      return extractDateField('SECOND', args[0], ErrorCtor);

    // --- Math functions ---
    case 'ABS': {
      if (typeof args[0] === 'bigint') {
        const value = args[0] < 0n ? -args[0] : args[0];
        if (!fitsInt64(value)) throw new ErrorCtor('sql-int64-overflow', 'ABS exceeds BIGINT');
        return value;
      }
      if (args[0] instanceof SqlDecimal) {
        const { coefficient, type } = args[0];
        return new SqlDecimal(coefficient < 0n ? -coefficient : coefficient, type);
      }
      const v = toFiniteNumber(args[0]);
      return Number.isFinite(v) ? Math.abs(v) : null;
    }
    case 'ROUND': {
      if (args[0] == null || (n >= 2 && args[1] == null)) return null;
      const places = n >= 2 ? Number(args[1]) : 0;
      if (!Number.isInteger(places) || places < -2147483648 || places > 2147483647) {
        throw new ErrorCtor('sql-invalid-argument', 'ROUND scale must be a 32-bit integer');
      }
      if (args[0] instanceof SqlDecimal) {
        const result = roundDecimal(args[0], places);
        if (!result) throw new ErrorCtor('sql-decimal-overflow', 'ROUND exceeds its DECIMAL precision');
        return result;
      }
      const v = typeof args[0] === 'bigint' ? args[0] : toFiniteNumber(args[0]);
      if (typeof v !== 'bigint' && !Number.isFinite(v)) return null;
      const result = roundPrimitive(v, places);
      if (typeof result === 'bigint' && !fitsInt64(result)) {
        throw new ErrorCtor('sql-int64-overflow', 'ROUND exceeds BIGINT');
      }
      return result;
    }
    case 'CEIL':
    case 'CEILING': {
      if (typeof args[0] === 'bigint') return args[0];
      if (args[0] instanceof SqlDecimal) return decimalIntegral(args[0], true);
      const v = toFiniteNumber(args[0]);
      if (!Number.isFinite(v)) return null;
      const r = Math.ceil(v);
      return Object.is(r, -0) ? 0 : r;
    }
    case 'FLOOR': {
      if (typeof args[0] === 'bigint') return args[0];
      if (args[0] instanceof SqlDecimal) return decimalIntegral(args[0], false);
      const v = toFiniteNumber(args[0]);
      if (!Number.isFinite(v)) return null;
      const r = Math.floor(v);
      return Object.is(r, -0) ? 0 : r;
    }
    case 'POWER':
    case 'POW': {
      const a = toFiniteNumber(args[0]);
      const b = toFiniteNumber(args[1]);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      const r = Math.pow(a, b);
      return Number.isFinite(r) ? r : null;
    }
    case 'SQRT': {
      const v = toFiniteNumber(args[0]);
      if (!Number.isFinite(v) || v < 0) return null;
      return Math.sqrt(v);
    }
    case 'MOD': {
      if (typeof args[0] === 'bigint' || typeof args[1] === 'bigint') {
        const lhs = parseInt64(args[0]);
        const rhs = parseInt64(args[1]);
        if (lhs !== undefined && rhs !== undefined) return rhs === 0n ? null : lhs % rhs;
      }
      const a = toFiniteNumber(args[0]);
      const b = toFiniteNumber(args[1]);
      if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null;
      const r = a % b;
      return Object.is(r, -0) ? 0 : r;
    }
    case 'LN': {
      const v = toFiniteNumber(args[0]);
      if (!Number.isFinite(v) || v <= 0) return null;
      return Math.log(v);
    }
    case 'LOG10': {
      const v = toFiniteNumber(args[0]);
      if (!Number.isFinite(v) || v <= 0) return null;
      return Math.log10(v);
    }
    case 'GREATEST':
    case 'LEAST': {
      const wantMax = fn === 'GREATEST';
      let best = null;
      let hasBest = false;
      for (let i = 0; i < n; i++) {
        const v = args[i];
        if (v === null || v === undefined) continue;
        if (!hasBest) {
          best = v;
          hasBest = true;
        } else {
          const c = compareValues(v, best);
          if (wantMax ? c > 0 : c < 0) best = v;
        }
      }
      return hasBest ? best : null;
    }

    // --- Array / Complex functions ---
    case 'ARRAY': return args;
    case 'MAP': {
      if (n % 2 !== 0) throw new ErrorCtor('sql-syntax-error', 'MAP requires key and value pairs');
      const entries = [];
      for (let i = 0; i < n; i += 2) entries.push([args[i], args[i + 1]]);
      return makeSqlMap(entries, ErrorCtor);
    }
    case 'MAP_FROM_ARRAYS': {
      if (n !== 2) throw new ErrorCtor('sql-syntax-error', 'MAP_FROM_ARRAYS requires two arrays');
      const [keys, values] = args;
      if (keys == null || values == null) return null;
      if (!Array.isArray(keys) || !Array.isArray(values) || keys.length !== values.length) {
        throw new ErrorCtor('sql-invalid-map', 'MAP_FROM_ARRAYS needs arrays of the same length');
      }
      return makeSqlMap(keys.map((key, i) => [key, values[i]]), ErrorCtor);
    }
    case 'MAP_FROM_ENTRIES': {
      if (n !== 1) throw new ErrorCtor('sql-syntax-error', 'MAP_FROM_ENTRIES requires one array');
      const [entries] = args;
      if (entries == null) return null;
      if (!Array.isArray(entries)) throw new ErrorCtor('sql-invalid-map', 'MAP_FROM_ENTRIES requires an array');
      if (entries.some(entry => entry == null)) return null;
      return makeSqlMap(entries.map(entry => {
        const fields = entry && typeof entry === 'object' && !Array.isArray(entry) && !(entry instanceof Map)
          ? Object.values(entry) : [];
        if (fields.length !== 2) throw new ErrorCtor('sql-invalid-map', 'Map entries must be two-field structs');
        return fields;
      }), ErrorCtor);
    }
    case 'MAP_CONCAT': {
      if (args.some(map => map == null)) return null;
      if (args.some(map => !(map instanceof Map))) throw new ErrorCtor('sql-invalid-map', 'MAP_CONCAT requires maps');
      return makeSqlMap(args.flatMap(map => [...map]), ErrorCtor);
    }
    case 'MAP_KEYS': case 'MAP_VALUES': case 'MAP_ENTRIES': case 'MAP_CONTAINS_KEY': {
      if (n !== (fn === 'MAP_CONTAINS_KEY' ? 2 : 1)) throw new ErrorCtor('sql-syntax-error', `invalid number of arguments for ${fn}`);
      const [map, key] = args;
      if (map == null) return null;
      if (!(map instanceof Map)) throw new ErrorCtor('sql-invalid-map', `${fn} requires a map`);
      if (fn === 'MAP_CONTAINS_KEY') return key == null ? null : map.has(lookupSqlMapKey(map, key));
      if (fn === 'MAP_KEYS') return [...map.keys()];
      if (fn === 'MAP_VALUES') return [...map.values()];
      return Array.from(map, ([key, value]) => ({ key, value }));
    }
    case 'NAMED_STRUCT': {
      if (!n || n % 2 !== 0) throw new ErrorCtor('sql-syntax-error', 'NAMED_STRUCT requires field name and value pairs');
      const names = args.filter((_, i) => i % 2 === 0);
      if (!validStructFieldNames(names)) throw new ErrorCtor('sql-syntax-error', 'invalid or duplicate struct field name');
      return Object.fromEntries(names.map((name, i) => [name, args[i * 2 + 1] ?? null]));
    }
    case 'SIZE':
    case 'CARDINALITY': {
      const v0 = args[0];
      if (v0 === null || v0 === undefined) return null;
      if (Array.isArray(v0)) return v0.length;
      if (v0 instanceof Map) return v0.size;
      if (typeof v0 === 'object') return Object.keys(v0).length;
      return null;
    }
    case 'ARRAY_SIZE':
      if (args[0] == null) return null;
      if (!Array.isArray(args[0])) throw new ErrorCtor('sql-syntax-error', 'ARRAY_SIZE requires an array');
      return args[0].length;
    case 'ARRAY_JOIN': {
      const [values, delimiter, replacement] = args;
      if (values == null || delimiter == null || (n === 3 && replacement == null)) return null;
      if (!Array.isArray(values) || typeof delimiter !== 'string' || (n === 3 && typeof replacement !== 'string')) {
        throw new ErrorCtor('sql-syntax-error', 'ARRAY_JOIN requires an array and string separators');
      }
      const parts: string[] = [];
      let length = 0;
      for (const value of values) {
        if (value == null && n === 2) continue;
        if (value !== null && typeof value === 'object' && !(value instanceof SqlDecimal) && !(value instanceof SqlTimestamp)) {
          throw new ErrorCtor('sql-syntax-error', 'ARRAY_JOIN requires scalar array elements');
        }
        const part: string = value == null ? replacement : castValue(value, 'STRING', false, ErrorCtor, sourceType);
        length += (parts.length ? delimiter.length : 0) + part.length;
        if (length > maxOutputBytes) {
          throw new ErrorCtor('output-size-exceeded', `ARRAY_JOIN exceeds maxOutputBytes=${maxOutputBytes}`);
        }
        parts.push(part);
      }
      return parts.join(delimiter);
    }
    case 'GET': {
      const [values, index] = args;
      if (values == null || index == null) return null;
      const integral = typeof index === 'number' || typeof index === 'bigint' ? parseInt64(index) : undefined;
      if (!Array.isArray(values) || integral === undefined) {
        throw new ErrorCtor('sql-syntax-error', 'GET requires an array and an integer index');
      }
      // Spark's GetArrayItem reads integral ordinals with Number.intValue().
      const position = Number(BigInt.asIntN(32, integral));
      return position >= 0 && position < values.length ? values[position] ?? null : null;
    }
    case 'ARRAY_CONTAINS': {
      const arr = args[0];
      const needle = args[1];
      if (!Array.isArray(arr) || needle === null || needle === undefined) return null;
      let hasNull = false;
      for (const value of arr) {
        if (value == null) hasNull = true;
        else if (compareValues(value, needle) === 0) return true;
      }
      return hasNull ? null : false;
    }
    case 'ELEMENT_AT': {
      const container = args[0];
      const idxOrKey = args[1];
      if (container === null || container === undefined || idxOrKey === null || idxOrKey === undefined) return null;
      if (container instanceof Map) return container.get(lookupSqlMapKey(container, idxOrKey)) ?? null;
      if (Array.isArray(container)) {
        // Spark SQL ELEMENT_AT uses 1-based indexing (negative indexes from end)
        const idx = Math.trunc(Number(idxOrKey));
        if (!Number.isFinite(idx) || idx === 0) return null;
        const pos = idx > 0 ? idx - 1 : container.length + idx;
        return pos >= 0 && pos < container.length ? container[pos] : null;
      }
      if (typeof container === 'object') {
        const key = String(idxOrKey);
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') return null;
        return Object.hasOwn(container, key) ? container[key] : null;
      }
      return null;
    }

    default:
      throw new ErrorCtor('sql-unsupported-function', fn);
  }
}

// --- Extended Aggregate Evaluator ---

// Preserve nested field and element boundaries for grouping, partitions and aggregates.
export function valueDedupeKey(v: unknown) {
  if (v instanceof SqlDecimal) {
    const text = v.toString();
    return `d:${v.type.scale === 0 ? text : text.replace(/0+$/, '').replace(/\.$/, '')}`;
  }
  if (v !== null && typeof v === 'object') return `o:${stringifySqlJson(v)}`;
  return `${typeof v}:${String(v)}`;
}

// A moving frame can lose all its variance when a large outlier leaves.
// Keep both moments exact in units of 1 / (10^places * 2^bits). The scale
// grows only when an input needs more precision, never with the row count.
export function windowDeviation(values: unknown[], population: boolean, checkTimeout: () => void) {
  const view = new DataView(new ArrayBuffer(8));
  let bits = 0, places = 0;
  let sum = 0n, squares = 0n, count = 0n;
  let start = 0, end = 0;

  function update(value: unknown, sign: bigint) {
    checkTimeout();
    if (value == null) return;
    let coefficient: bigint;
    let decimalPlaces = 0, binaryPlaces = 0;
    if (value instanceof SqlDecimal) {
      coefficient = value.coefficient;
      decimalPlaces = value.type.scale;
    } else if (typeof value === 'bigint') {
      coefficient = value;
    } else {
      const x = Number(value);
      if (!Number.isFinite(x)) return;
      if (Number.isInteger(x)) {
        coefficient = BigInt(x);
      } else {
        // Binary64 has 52 fraction bits and an exponent bias of 1023.
        // Subnormals share the first normal exponent but lack its leading bit.
        view.setFloat64(0, Math.abs(x));
        const exponent = view.getUint16(0) >> 4;
        const leading = 1n << 52n;
        coefficient = view.getBigUint64(0) & (leading - 1n);
        if (exponent) coefficient += leading;
        if (x < 0) coefficient = -coefficient;
        binaryPlaces = 52 + 1023 - Math.max(1, exponent);
      }
    }
    if (decimalPlaces > places || binaryPlaces > bits) {
      const factor = 10n ** BigInt(Math.max(0, decimalPlaces - places)) << BigInt(Math.max(0, binaryPlaces - bits));
      sum *= factor;
      squares *= factor * factor;
      places = Math.max(places, decimalPlaces);
      bits = Math.max(bits, binaryPlaces);
    }
    const scaled = coefficient * 10n ** BigInt(places - decimalPlaces) << BigInt(bits - binaryPlaces);
    count += sign;
    sum += sign * scaled;
    squares += sign * scaled * scaled;
  }

  // Unordered partitions and RANGE peers share the entire calculation.
  let previous: number | null = null;
  return (lo: number, hi: number) => {
    if (lo === start && hi + 1 === end) return previous;
    if (lo < start || hi + 1 < end || lo >= end) {
      start = end = lo;
      sum = squares = count = 0n;
      bits = places = 0;
    }
    while (start < lo) update(values[start++], -1n);
    while (end <= hi) update(values[end++], 1n);
    previous = null;
    if (!count || (!population && count === 1n)) return null;

    const numerator = count * squares - sum * sum;
    const divisor = count * (population ? count : count - 1n) * 10n ** BigInt(2 * places);
    // The variance may overflow a double even when its square root fits.
    // Remove an even power of two and restore half of it after sqrt.
    const shift = numerator >= (1n << 1023n) ? Math.floor(numerator.toString(2).length / 2) - 500 : 0;
    const variance = Number(numerator >> BigInt(2 * shift)) / Number(divisor);
    previous = Math.sqrt(variance) * 2 ** (shift - bits);
    return previous;
  };
}

// For DECIMAL and integer inputs, keep the variance numerator exact. The
// difference between adjacent BIGINTs can disappear in a double conversion.
function deviation(values: unknown[], population: boolean, stddev: boolean): number | null {
  const present = values.filter(v => v != null);
  if (present.length === 0 || (!population && present.length < 2)) return null;
  if (present.every(v => v instanceof SqlDecimal || typeof v === 'bigint' || Number.isSafeInteger(v))) {
    let scale = 0;
    for (const value of present) {
      if (value instanceof SqlDecimal) scale = Math.max(scale, value.type.scale);
    }
    let sum = 0n;
    let squares = 0n;
    for (const value of present) {
      const coefficient = value instanceof SqlDecimal ? value.coefficient : BigInt(value as number | bigint);
      const places = scale - (value instanceof SqlDecimal ? value.type.scale : 0);
      const x = places ? coefficient * 10n ** BigInt(places) : coefficient;
      sum += x;
      squares += x * x;
    }
    const count = BigInt(present.length);
    const numerator = count * squares - sum * sum;
    const denominator = count * (population ? count : count - 1n) * 10n ** BigInt(2 * scale);
    const variance = Number(numerator) / Number(denominator);
    return stddev ? Math.sqrt(variance) : variance;
  }

  // Center before summation, then work in units of the spread. For inputs
  // spanning zero even max - min can overflow, so use zero as the origin.
  const numbers: number[] = [];
  let low = Infinity;
  let high = -Infinity;
  for (const value of present) {
    const x = Number(value);
    if (!Number.isFinite(x)) continue;
    numbers.push(x);
    low = Math.min(low, x);
    high = Math.max(high, x);
  }
  if (!numbers.length || (!population && numbers.length < 2)) return null;
  if (low === high) return 0;
  const origin = low < 0 && high > 0 ? 0 : low;
  const spread = Math.max(origin - low, high - origin);
  let sum = 0;
  for (let i = 0; i < numbers.length; i++) {
    numbers[i] = (numbers[i] - origin) / spread;
    sum += numbers[i];
  }
  const mean = sum / numbers.length;
  let squares = 0;
  for (const x of numbers) squares += (x - mean) ** 2;
  const variance = squares / (population ? numbers.length : numbers.length - 1);
  return stddev ? Math.sqrt(variance) * spread : variance * spread * spread;
}

export function evalExtendedAggregate(fn, values, distinct, extraArgs, compareValues, ErrorCtor) {
  let vals = values;
  if (distinct) {
    const seen = new Set();
    const deduped = [];
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (v === null || v === undefined) continue;
      const k = valueDedupeKey(v);
      if (seen.has(k)) continue;
      seen.add(k);
      deduped.push(v);
    }
    vals = deduped;
  }

  switch (fn) {
    case 'COLLECT_LIST': {
      const out = [];
      for (let i = 0; i < vals.length; i++) {
        if (vals[i] !== null && vals[i] !== undefined) out.push(vals[i]);
      }
      return out;
    }
    case 'COLLECT_SET': {
      const seen = new Set();
      const out = [];
      for (let i = 0; i < vals.length; i++) {
        const v = vals[i];
        if (v === null || v === undefined) continue;
        const k = valueDedupeKey(v);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(v);
      }
      return out;
    }
    case 'STDDEV':
    case 'STDDEV_SAMP':
    case 'STDDEV_POP':
    case 'VARIANCE':
    case 'VAR_SAMP':
    case 'VAR_POP':
      return deviation(vals, fn === 'STDDEV_POP' || fn === 'VAR_POP', fn.startsWith('STDDEV'));
    case 'PERCENTILE':
    case 'APPROX_PERCENTILE': {
      const nums = [];
      for (let i = 0; i < vals.length; i++) {
        const v = vals[i];
        if (v === null || v === undefined) continue;
        const num = typeof v === 'number' ? v : Number(v);
        if (Number.isFinite(num)) nums.push(num);
      }
      if (nums.length === 0) return null;
      nums.sort((a, b) => a - b);
      const pArg = extraArgs?.[0];
      if (pArg === null || pArg === undefined) return null;
      const calcOne = (pRaw) => {
        const p = Number(pRaw);
        if (!Number.isFinite(p) || p < 0 || p > 1) {
          throw new ErrorCtor('sql-invalid-argument', `${fn} percentage must be in [0, 1]`);
        }
        const idx = p * (nums.length - 1);
        const lo = Math.floor(idx);
        const hi = Math.ceil(idx);
        if (lo === hi) return nums[lo];
        return nums[lo] + (nums[hi] - nums[lo]) * (idx - lo);
      };
      if (Array.isArray(pArg)) return pArg.map(calcOne);
      return calcOne(pArg);
    }
    default:
      throw new ErrorCtor('sql-unsupported-function', fn);
  }
}
