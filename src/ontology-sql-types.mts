// SQL result types encoded natively by the Arrow transport.
import { isSqlTimestampType, SqlTimestamp, type SqlTimestampType } from './ontology-sql-datetime.mts';
import { decimalAggregateType, decimalArithmeticType, decimalIntegralType, decimalType, isDecimalType, SqlDecimal, type DecimalType } from './ontology-sql-decimal.mts';
import { vectorDimension, vectorMetric, type VectorMetric } from './ontology-vector-types.mts';

export type ScalarArrowType = 'Null' | 'Utf8' | 'Binary' | 'Bool' | 'Int8' | 'Int16' | 'Int32' | 'Int64'
  | 'Float32' | 'Float64' | 'Date32' | SqlTimestampType;

type TypedField = { name: string; type: SqlArrowType };
type MapArrowType = { kind: 'Map'; key: Exclude<ScalarArrowType, 'Binary'>; value: SqlArrowType };
export type SqlArrowType = ScalarArrowType | DecimalType | { kind: 'List'; element: SqlArrowType } | { kind: 'Struct'; fields: TypedField[] } | MapArrowType;
export const MAX_ARROW_NESTING = 32;

export function encodeSqlBinary(value: Uint8Array): string {
  return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64');
}

const names = new Map<string, ScalarArrowType>([
  ['string', 'Utf8'], ['varchar', 'Utf8'], ['char', 'Utf8'], ['text', 'Utf8'],
  ['binary', 'Binary'],
  ['boolean', 'Bool'], ['bool', 'Bool'],
  ['byte', 'Int8'], ['tinyint', 'Int8'], ['short', 'Int16'], ['smallint', 'Int16'],
  ['integer', 'Int32'], ['int', 'Int32'], ['long', 'Int64'], ['bigint', 'Int64'],
  ['float', 'Float32'], ['real', 'Float32'], ['double', 'Float64'],
  ['date', 'Date32'], ['timestamp', 'TimestampMicrosecond'], ['timestamp_ntz', 'TimestampMicrosecondNTZ'],
]);

type WireStructField = { apiName: string; dataType: unknown; rid?: string; typeClasses?: unknown[] };
type WireType = { type: string; subType?: unknown; structFieldTypes?: WireStructField[]; keyType?: WireType; valueType?: WireType; precision?: number; scale?: number; dimension?: number; supportsSearchWith?: { value?: VectorMetric }[] };

// The parser creates full field metadata even though incoming wire values can omit it.
type ParsedField = { apiName: string; dataType: ParsedType; rid: string; typeClasses: unknown[] };
type ParsedType = Omit<WireType, 'structFieldTypes'> & { structFieldTypes?: ParsedField[] };

export function validStructFieldNames(names: unknown[]): names is string[] {
  const keys = new Set<string>();
  for (const name of names) {
    if (typeof name !== 'string' || !name.trim()) return false;
    const key = name.toLowerCase();
    if (keys.has(key) || key === '__proto__' || key === 'constructor' || key === 'prototype') return false;
    keys.add(key);
  }
  return true;
}

/** Parse the registry's representation of arrays, maps and ordered struct fields. */
export function parseOntologyType(name: string): ParsedType {
  const source = name.trim();
  let position = 0;
  const whitespace = /\s*/y;
  const identifier = /[a-zA-Z_][a-zA-Z0-9_./-]*/y;
  const quoted = /`(?:[^`]|``)*`/y;

  function consume(pattern: RegExp): string | undefined {
    whitespace.lastIndex = position;
    whitespace.exec(source);
    pattern.lastIndex = whitespace.lastIndex;
    const match = pattern.exec(source);
    if (!match) return undefined;
    position = pattern.lastIndex;
    return match[0];
  }

  function parse(depth: number): ParsedType | undefined {
    if (depth > MAX_ARROW_NESTING) return undefined;
    const type = consume(identifier);
    if (!type) return undefined;
    if (type.toLowerCase() === 'geopoint') return { type: 'geohash' };
    if (['decimal', 'numeric'].includes(type.toLowerCase()) && consume(/\(/y)) {
      const precision = Number(consume(/[0-9]+/y));
      const scale = consume(/,/y) ? Number(consume(/[0-9]+/y)) : 0;
      return decimalType(precision, scale) && consume(/\)/y) ? { type: 'decimal', precision, scale } : undefined;
    }
    if (type.toLowerCase() === 'vector' && consume(/</y)) {
      const dimension = Number(consume(/[0-9]+/y));
      const metric = consume(/,/y) ? consume(identifier)?.toUpperCase() : undefined;
      if (!vectorDimension(dimension) || !vectorMetric(metric) || !consume(/>/y)) return undefined;
      return { type: 'vector', dimension, supportsSearchWith: [{ value: metric }] };
    }
    if (type.toLowerCase() === 'array' && consume(/</y)) {
      const subType = parse(depth + 1);
      return subType && consume(/>/y) ? { type: 'array', subType } : undefined;
    }
    if (type.toLowerCase() === 'map' && consume(/</y)) {
      const keyType = parse(depth + 1);
      if (!keyType || !consume(/,/y)) return undefined;
      const valueType = parse(depth + 1);
      return valueType && consume(/>/y) ? { type: 'map', keyType, valueType } : undefined;
    }
    if (type.toLowerCase() === 'struct' && consume(/</y)) {
      const fields: ParsedField[] = [];
      if (!consume(/>/y)) {
        do {
          const raw = consume(quoted) ?? consume(identifier);
          if (!raw || !consume(/:/y)) return undefined;
          const apiName = raw.startsWith('`') ? raw.slice(1, -1).replaceAll('``', '`') : raw;
          const dataType = parse(depth + 1);
          if (!dataType) return undefined;
          fields.push({ apiName, dataType, rid: `ri.ontology.yataverse.struct-field-type.${encodeURIComponent(apiName)}`, typeClasses: [] });
        } while (consume(/,/y));
        if (!consume(/>/y) || !validStructFieldNames(fields.map(field => field.apiName))) return undefined;
      }
      return { type: 'struct', structFieldTypes: fields };
    }
    return { type };
  }

  const parsed = parse(0);
  return parsed && !source.slice(position).trim() ? parsed : { type: source };
}

function isWireType(value: unknown): value is WireType {
  return !!value && typeof value === 'object' && 'type' in value && typeof value.type === 'string';
}

/** Preserve a loopback WireDataType in a registry's string type representation. */
export function ontologyTypeName(value: WireType, depth = 0): string {
  if (depth >= MAX_ARROW_NESTING) return value.type;
  if (value.type.toLowerCase() === 'decimal' && value.precision !== undefined) {
    return `decimal(${value.precision},${value.scale ?? 0})`;
  }
  if (value.type === 'vector' && vectorDimension(value.dimension)) {
    const metric = value.supportsSearchWith?.[0]?.value;
    if (vectorMetric(metric)) return `vector<${value.dimension},${metric}>`;
  }
  if (value.type === 'array' && isWireType(value.subType)) {
    return `array<${ontologyTypeName(value.subType, depth + 1)}>`;
  }
  if (value.type === 'map' && isWireType(value.keyType) && isWireType(value.valueType)) {
    return `map<${ontologyTypeName(value.keyType, depth + 1)},${ontologyTypeName(value.valueType, depth + 1)}>`;
  }
  if (value.type === 'struct' && Array.isArray(value.structFieldTypes)) {
    const fields = value.structFieldTypes.map(({ apiName, dataType }) => {
      const field = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(apiName) ? apiName : '`' + apiName.replaceAll('`', '``') + '`';
      return field + ':' + (isWireType(dataType) ? ontologyTypeName(dataType, depth + 1) : 'any');
    });
    return `struct<${fields.join(',')}>`;
  }
  return value.type;
}

function listOf(element: SqlArrowType | undefined): SqlArrowType | undefined {
  return element === undefined ? undefined : { kind: 'List', element };
}

export function mapOf(key?: SqlArrowType, value?: SqlArrowType): MapArrowType | undefined {
  return typeof key === 'string' && key !== 'Binary' && value !== undefined ? { kind: 'Map', key, value } : undefined;
}

export function containsSqlMap(type: SqlArrowType | undefined): boolean {
  if (typeof type !== 'object') return false;
  if (type.kind === 'Map') return true;
  if (type.kind === 'List') return containsSqlMap(type.element);
  return type.kind === 'Struct' && type.fields.some(field => containsSqlMap(field.type));
}

export function containsSqlDecimal(type: SqlArrowType | undefined): boolean {
  if (typeof type !== 'object') return false;
  if (type.kind === 'Decimal') return true;
  if (type.kind === 'Map') return containsSqlDecimal(type.value);
  if (type.kind === 'List') return containsSqlDecimal(type.element);
  return type.fields.some(field => containsSqlDecimal(field.type));
}

export function containsSqlInt64(type: SqlArrowType | undefined): boolean {
  if (type === 'Int64') return true;
  if (typeof type !== 'object') return false;
  if (type.kind === 'Map') return type.key === 'Int64' || containsSqlInt64(type.value);
  if (type.kind === 'List') return containsSqlInt64(type.element);
  return type.kind === 'Struct' && type.fields.some(field => containsSqlInt64(field.type));
}

export function containsSqlTimestamp(type: SqlArrowType | undefined): boolean {
  if (isSqlTimestampType(type)) return true;
  if (typeof type !== 'object' || type.kind === 'Decimal') return false;
  if (type.kind === 'Map') return isSqlTimestampType(type.key) || containsSqlTimestamp(type.value);
  if (type.kind === 'List') return containsSqlTimestamp(type.element);
  return type.fields.some(field => containsSqlTimestamp(field.type));
}

export function needsSqlValueDecoding(type: SqlArrowType | undefined): boolean {
  return containsSqlMap(type) || containsSqlDecimal(type) || containsSqlInt64(type) || containsSqlTimestamp(type);
}

export function nativeSqlType(value: unknown, depth = 0): SqlArrowType | undefined {
  if (depth > MAX_ARROW_NESTING) return undefined;
  const spec = typeof value === 'string' ? parseOntologyType(value) : value;
  if (!isWireType(spec)) return undefined;
  // Resource references are projected as deterministic Struct descriptors so
  // SQL never silently drops attachment or mediaReference columns. The value
  // itself stays a {rid} / {mimeType,reference} object (AWAI-4607).
  if (spec.type === 'attachment') {
    return structOf([{ name: 'rid', type: 'Utf8' }]);
  }
  if (spec.type === 'mediaReference') {
    return structOf([
      { name: 'mimeType', type: 'Utf8' },
      { name: 'reference', type: structOf([
        { name: 'type', type: 'Utf8' },
        { name: 'mediaSetViewItem', type: structOf([
          { name: 'mediaSetRid', type: 'Utf8' },
          { name: 'mediaSetViewRid', type: 'Utf8' },
          { name: 'mediaItemRid', type: 'Utf8' },
        ]) },
      ]) },
    ]);
  }
  if (spec.type === 'vector' && vectorDimension(spec.dimension)) return listOf('Float32');
  if (spec.type === 'array') return listOf(nativeSqlType(spec.subType, depth + 1));
  if (spec.type === 'map') return mapOf(nativeSqlType(spec.keyType, depth + 1), nativeSqlType(spec.valueType, depth + 1));
  if (spec.type === 'struct' && Array.isArray(spec.structFieldTypes)) {
    return structOf(spec.structFieldTypes.map(field => ({
      name: field.apiName, type: nativeSqlType(field.dataType, depth + 1),
    })));
  }
  if (['decimal', 'numeric'].includes(spec.type.toLowerCase()) && spec.precision !== undefined) {
    return decimalType(spec.precision, spec.scale ?? 0);
  }
  return names.get(spec.type.toLowerCase());
}

export function listElementType(type: SqlArrowType | undefined): SqlArrowType | undefined {
  return typeof type === 'object' && type.kind === 'List' ? type.element : undefined;
}

function structOf(fields: { name: string; type?: SqlArrowType }[]): SqlArrowType | undefined {
  if (!validStructFieldNames(fields.map(field => field.name)) || fields.some(field => field.type === undefined)) return undefined;
  return { kind: 'Struct', fields: fields.map(field => ({ name: field.name, type: field.type! })) };
}

function structFieldType(struct: SqlArrowType | undefined, key: unknown, caseInsensitive = false): SqlArrowType | undefined {
  if (typeof struct !== 'object' || struct.kind !== 'Struct' || typeof key !== 'string') return undefined;
  return (struct.fields.find(field => field.name === key)
    ?? (caseInsensitive ? struct.fields.find(field => field.name.toLowerCase() === key.toLowerCase()) : undefined))?.type;
}

export function declaredColumnTypes(properties: Record<string, unknown> = {}, normalize = false): Map<string, SqlArrowType> {
  return new Map(Object.entries(properties).flatMap(([key, property]) => {
    const type = nativeSqlType(property);
    return type ? [[normalize ? key.replace(/[./-]/g, '_') : key, type] as const] : [];
  }));
}

const numeric = ['Int8', 'Int16', 'Int32', 'Int64', 'Float32', 'Float64'] as const;

export function commonSqlType(left?: SqlArrowType, right?: SqlArrowType): SqlArrowType | undefined {
  if (left === right) return left;
  if (left === 'Null') return right;
  if (right === 'Null') return left;
  if (isSqlTimestampType(left) && isSqlTimestampType(right)) return 'TimestampMicrosecond';
  if (typeof left === 'object' && typeof right === 'object') {
    if (isDecimalType(left) && isDecimalType(right)) {
      const scale = Math.max(left.scale, right.scale);
      return decimalType(Math.min(38, Math.max(left.precision - left.scale, right.precision - right.scale) + scale), scale);
    }
    if (left.kind === 'List' && right.kind === 'List') return listOf(commonSqlType(left.element, right.element));
    if (left.kind === 'Map' && right.kind === 'Map') return mapOf(commonSqlType(left.key, right.key), commonSqlType(left.value, right.value));
    if (left.kind === 'Struct' && right.kind === 'Struct' && left.fields.length === right.fields.length
      && left.fields.every((field, index) => field.name === right.fields[index].name)) {
      return structOf(left.fields.map((field, index) => ({
        name: field.name, type: commonSqlType(field.type, right.fields[index].type),
      })));
    }
    return undefined;
  }
  const l = numeric.findIndex(type => type === left);
  const r = numeric.findIndex(type => type === right);
  if (l < 0 || r < 0) return undefined;
  if ((left === 'Float32' && right === 'Int64') || (left === 'Int64' && right === 'Float32')) return 'Float64';
  return numeric[Math.max(l, r)];
}

function aggregateSqlType(fn: string, arg: SqlArrowType | undefined): SqlArrowType | undefined {
  if (fn === 'COUNT') return 'Int64';
  // Standard deviation is double even for decimal inputs, integer results and empty groups.
  if (fn === 'STDDEV' || fn === 'STDDEV_SAMP' || fn === 'STDDEV_POP') return 'Float64';
  if (fn === 'COLLECT_LIST' || fn === 'COLLECT_SET') return listOf(arg);
  if (fn === 'MIN' || fn === 'MAX') return arg;
  if (isDecimalType(arg)) return decimalAggregateType(fn, arg);
  if (arg === 'Null' && (fn === 'SUM' || fn === 'AVG')) return 'Float64';
  if (!numeric.some(type => type === arg)) return undefined;
  if (fn === 'AVG') return 'Float64';
  if (fn === 'SUM') return arg === 'Float32' || arg === 'Float64' ? 'Float64' : 'Int64';
  return undefined;
}

type TypeSource = { table: { columnTypes?: Map<string, SqlArrowType> } };

export function expressionSqlType(expr, sources: TypeSource[]): SqlArrowType | undefined {
  if (!expr) return undefined;
  const typeOf = child => expressionSqlType(child, sources);
  switch (expr.kind) {
    case 'col_null': return 'Null';
    case 'col_single': return expr.valueType ?? sources[0]?.table.columnTypes?.get(expr.key);
    case 'col_slot': return expr.valueType ?? sources[expr.slot]?.table.columnTypes?.get(expr.key);
    case 'col_outer': case 'subquery_scalar': return expr.valueType;
    case 'field_access': return structFieldType(typeOf(expr.expr), expr.field, true);
    case 'index_access': {
      const parent = typeOf(expr.expr);
      if (typeof parent === 'object' && parent.kind === 'Map') return parent.value;
      return listElementType(parent) ?? (expr.index.kind === 'literal' ? structFieldType(parent, expr.index.value) : undefined);
    }
    case 'coerce': return expr.target;
    case 'cast': return nativeSqlType(expr.targetType);
    case 'literal': {
      const value = expr.value;
      if (value === null) return 'Null';
      if (value instanceof SqlDecimal) return value.type;
      if (value instanceof SqlTimestamp) return value.type;
      if (value instanceof Uint8Array) return 'Binary';
      if (typeof value === 'bigint') return 'Int64';
      if (typeof value === 'string') return expr.arrowType === 'Date32' || isSqlTimestampType(expr.arrowType) ? expr.arrowType : 'Utf8';
      if (typeof value === 'boolean') return 'Bool';
      // Precision-qualified and other unresolved numerical literal types still use value inference.
      return expr.arrowType;
    }
    case 'unary': return typeOf(expr.expr);
    case 'is_null': case 'not': case 'in': case 'in_subquery': case 'exists':
    case 'like': case 'rlike': case 'between': return 'Bool';
    case 'binary':
      if (['=', '!=', '<>', '<', '>', '<=', '>=', 'AND', 'OR', '<=>'].includes(expr.op)) return 'Bool';
      return expr.arithmeticType ?? decimalArithmeticType(expr.op, typeOf(expr.left), typeOf(expr.right));
    case 'window': {
      const { fn, args } = expr.spec;
      if (['ROW_NUMBER', 'RANK', 'DENSE_RANK', 'NTILE'].includes(fn)) return 'Int32';
      const arg = typeOf(args[0]);
      if (['FIRST_VALUE', 'LAST_VALUE', 'NTH_VALUE', 'LAG', 'LEAD'].includes(fn)) return arg;
      return aggregateSqlType(fn, arg);
    }
    case 'agg': return aggregateSqlType(expr.fn, typeOf(expr.arg));
    case 'case': return [
      ...expr.branches.map(branch => typeOf(branch.then)), expr.elseExpr ? typeOf(expr.elseExpr) : 'Null',
    ].reduce(commonSqlType, 'Null');
    case 'call':
      if (expr.paginationType) return expr.paginationType;
      if (expr.decimalOutput) return expr.decimalOutput;
      if (expr.fn === 'POWER' || expr.fn === 'SQRT') return 'Float64';
      if (expr.fn === 'NULLIF') return typeOf(expr.args[0]);
      if (expr.fn === 'IF') return commonSqlType(typeOf(expr.args[1]), typeOf(expr.args[2]));
      if (expr.fn === 'GREATEST' || expr.fn === 'LEAST') return expr.args.map(typeOf).reduce(commonSqlType, 'Null');
      if (expr.fn === 'CEIL' || expr.fn === 'CEILING' || expr.fn === 'FLOOR') {
        const input = typeOf(expr.args[0]);
        if (isDecimalType(input)) return decimalIntegralType(input);
        if (numeric.some(type => type === input)) return 'Int64';
      }
      if (expr.fn === 'ABS' || expr.fn === 'ROUND') {
        const input = typeOf(expr.args[0]);
        if (numeric.some(type => type === input) || (expr.fn === 'ABS' && isDecimalType(input))) return input;
      }
      if (expr.fn === 'MOD' && expr.args.some(arg => typeOf(arg) === 'Int64')) {
        return commonSqlType(typeOf(expr.args[0]), typeOf(expr.args[1]));
      }
      if (expr.fn === 'MAP') {
        if (expr.args.length % 2 !== 0) return undefined;
        let key: SqlArrowType | undefined = 'Null';
        let value: SqlArrowType | undefined = 'Null';
        for (let i = 0; i < expr.args.length; i += 2) {
          key = commonSqlType(key, typeOf(expr.args[i]));
          value = commonSqlType(value, typeOf(expr.args[i + 1]));
        }
        return mapOf(key, value);
      }
      if (expr.fn === 'MAP_FROM_ARRAYS') return mapOf(listElementType(typeOf(expr.args[0])), listElementType(typeOf(expr.args[1])));
      if (expr.fn === 'MAP_FROM_ENTRIES') {
        const entry = listElementType(typeOf(expr.args[0]));
        return typeof entry === 'object' && entry.kind === 'Struct' && entry.fields.length === 2
          ? mapOf(entry.fields[0].type, entry.fields[1].type) : undefined;
      }
      if (expr.fn === 'MAP_CONCAT') return expr.args.length ? expr.args.map(typeOf).reduce(commonSqlType, 'Null') : mapOf('Null', 'Null');
      if (expr.fn === 'MAP_KEYS' || expr.fn === 'MAP_VALUES' || expr.fn === 'MAP_ENTRIES') {
        const map = typeOf(expr.args[0]);
        if (typeof map !== 'object' || map.kind !== 'Map') return undefined;
        if (expr.fn === 'MAP_KEYS') return listOf(map.key);
        if (expr.fn === 'MAP_VALUES') return listOf(map.value);
        return listOf(structOf([{ name: 'key', type: map.key }, { name: 'value', type: map.value }]));
      }
      if (expr.fn === 'NAMED_STRUCT') {
        const fields = [];
        if (expr.args.length % 2 !== 0) return undefined;
        for (let i = 0; i < expr.args.length; i += 2) {
          const key = expr.args[i];
          if (key.kind !== 'literal' || typeof key.value !== 'string') return undefined;
          fields.push({ name: key.value, type: typeOf(expr.args[i + 1]) });
        }
        return structOf(fields);
      }
      if (expr.fn === 'DATE_FORMAT') return 'Utf8';
      if (expr.fn === 'CURRENT_TIMESTAMP') return 'TimestampMicrosecond';
      if (['CURRENT_DATE', 'DATE_ADD', 'DATE_SUB'].includes(expr.fn)) return 'Date32';
      if (['DATE_DIFF', 'DATEDIFF', 'YEAR', 'MONTH', 'DAY', 'QUARTER'].includes(expr.fn)) return 'Int32';
      if (expr.fn === 'SPLIT') return listOf('Utf8');
      if (['LENGTH', 'CHAR_LENGTH', 'CHARACTER_LENGTH'].includes(expr.fn)) return 'Int32';
      if (expr.fn === 'CONTAINS' || expr.fn === 'STARTSWITH') return 'Bool';
      if (['LOWER', 'UPPER', 'CONCAT', 'REPLACE', 'REGEXP_EXTRACT', 'REGEXP_REPLACE'].includes(expr.fn)) return 'Utf8';
      if (['SUBSTR', 'SUBSTRING', 'TRIM', 'LTRIM', 'RTRIM', 'URL_ENCODE', 'URL_DECODE', 'ARRAY_JOIN'].includes(expr.fn)) return 'Utf8';
      if (expr.fn === 'FORMAT_MESSAGE' || expr.fn === 'CANONICAL_LANGUAGE_TAG') return 'Utf8';
      if (expr.fn === 'LOCALE_FALLBACK_RANK') return 'Int32';
      if (expr.fn === 'VALID_AT') return 'Bool';
      if (expr.fn === 'ARRAY') return listOf(expr.args.map(typeOf).reduce(commonSqlType, 'Null'));
      if (expr.fn === 'ARRAY_CONTAINS' || expr.fn === 'MAP_CONTAINS_KEY') return 'Bool';
      if (expr.fn === 'SIZE' || expr.fn === 'CARDINALITY' || expr.fn === 'ARRAY_SIZE') return 'Int32';
      if (expr.fn === 'GET') return listElementType(typeOf(expr.args[0]));
      if (expr.fn === 'ELEMENT_AT') {
        const container = typeOf(expr.args[0]);
        return typeof container === 'object' && container.kind === 'Map' ? container.value : listElementType(container);
      }
      if (expr.fn === 'COALESCE') return expr.args.map(typeOf).reduce(commonSqlType, 'Null');
      return undefined;
    default: return undefined;
  }
}
