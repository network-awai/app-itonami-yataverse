import { isSqlTimestampType, parseSqlTimestamp, SqlTimestamp } from './ontology-sql-datetime.mts';
import { castDecimal } from './ontology-sql-decimal.mts';
import { int64ToJson, parseInt64 } from './ontology-sql-int64.mts';
import { needsSqlValueDecoding, type ScalarArrowType, type SqlArrowType } from './ontology-sql-types.mts';

// SQL Map keys must survive JSON transport without conversion to property names.
export type SqlMapKey = string | number | boolean | bigint;

export class SqlMap extends Map<SqlMapKey, unknown> {
  toJSON() {
    return Array.from(this, ([key, value]) => [typeof key === 'bigint' ? int64ToJson(key) : key, value]);
  }
}

type ErrorCtor = new (code: string, message: string) => Error;
class InvalidMapValue extends Error {
  constructor(_code: string, message: string) { super(message); }
}

export function makeSqlMap(entries: Iterable<readonly [unknown, unknown]>, Error: ErrorCtor = InvalidMapValue): SqlMap {
  const result = new SqlMap();
  let keyKind: string | undefined;
  for (const [key, value] of entries) {
    const scalarKey = key instanceof SqlTimestamp ? key.toString() : key;
    const kind = typeof scalarKey;
    if (scalarKey == null || !['string', 'number', 'boolean', 'bigint'].includes(kind)
        || (typeof scalarKey === 'number' && !Number.isFinite(scalarKey))) {
      throw new Error('sql-invalid-map-key', 'Map keys must be non-null scalar values');
    }
    if (keyKind !== undefined && keyKind !== kind) {
      throw new Error('sql-invalid-map-key', 'Map keys must have a common type');
    }
    keyKind = kind;
    const typedKey = scalarKey as SqlMapKey;
    if (result.has(typedKey)) throw new Error('sql-duplicate-map-key', 'Map keys must be unique');
    result.set(typedKey, value ?? null);
  }
  return result;
}

/** JSON CARs can store maps as objects with string keys or arrays of typed pairs. */
export function sqlMapEntries(value: unknown, Error: ErrorCtor = InvalidMapValue): Iterable<readonly [unknown, unknown]> {
  if (value instanceof Map) return value;
  if (Array.isArray(value) && value.every(entry => Array.isArray(entry) && entry.length === 2)) return value;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) return Object.entries(value);
  }
  throw new Error('sql-invalid-map', 'expected a Map, a string-keyed object, or key/value pairs');
}

export function checkSqlMapKey(key: unknown, type: ScalarArrowType, Error: ErrorCtor): asserts key is SqlMapKey {
  const valid = type === 'Bool' ? typeof key === 'boolean'
    : type === 'Utf8' || type === 'Date32' || isSqlTimestampType(type) ? typeof key === 'string'
    : type.startsWith('Int') ? typeof key === 'bigint' || (typeof key === 'number' && Number.isSafeInteger(key))
    : (type === 'Float32' || type === 'Float64') && typeof key === 'number' && Number.isFinite(key);
  if (!valid) throw new Error('sql-invalid-map-key', `result key does not match ${type}`);
}

export function lookupSqlMapKey(map: Map<unknown, unknown>, key: unknown): unknown {
  if (key instanceof SqlTimestamp) return key.toString();
  if (map.has(key)) return key;
  if (typeof key === 'number' && Number.isSafeInteger(key)) return BigInt(key);
  if (typeof key === 'bigint' && Number.isSafeInteger(Number(key))) return Number(key);
  return key;
}

/** Restore typed values lazily when reading a declared column from stored JSON. */
export function readTypedSqlValue(value: unknown, type: SqlArrowType | undefined, Error: ErrorCtor): unknown {
  if (value == null) return value;
  if (isSqlTimestampType(type)) {
    const timestamp = parseSqlTimestamp(value, type);
    if (!timestamp) throw new Error('sql-invalid-timestamp', 'stored value is not a timestamp');
    return timestamp;
  }
  if (type === 'Int8' || type === 'Int16' || type === 'Int32') {
    const integer = parseInt64(value);
    const bound = type === 'Int8' ? 128n : type === 'Int16' ? 32768n : 2147483648n;
    if (integer === undefined || integer < -bound || integer >= bound) {
      throw new Error('sql-integer-out-of-range', `stored value does not fit ${type}`);
    }
    return Number(integer);
  }
  if (type === 'Int64') {
    const integer = parseInt64(value);
    if (integer === undefined) throw new Error('sql-int64-out-of-range', 'stored value does not fit BIGINT');
    return integer;
  }
  if (typeof type !== 'object') return value;
  if (type.kind === 'Decimal') {
    const decimal = castDecimal(value, type);
    if (!decimal) throw new Error('sql-invalid-decimal', 'stored value does not fit the declared Decimal type');
    return decimal;
  }
  if (type.kind === 'Map') {
    if (value instanceof SqlMap) return value;
    const entries = Array.from(sqlMapEntries(value, Error), ([storedKey, entry]) => {
      const key = isSqlTimestampType(type.key) ? parseSqlTimestamp(storedKey, type.key)?.toString()
        : type.key === 'Int64' ? readTypedSqlValue(storedKey, type.key, Error) : storedKey;
      checkSqlMapKey(key, type.key, Error);
      return [key, readTypedSqlValue(entry, type.value, Error)] as const;
    });
    return makeSqlMap(entries, Error);
  }
  if (type.kind === 'List') return Array.isArray(value) && needsSqlValueDecoding(type.element)
    ? value.map(item => readTypedSqlValue(item, type.element, Error)) : value;
  if (typeof value !== 'object' || Array.isArray(value)) return value;
  const mapped = type.fields.filter(field => needsSqlValueDecoding(field.type) && Object.hasOwn(value, field.name));
  if (!mapped.length) return value;
  return { ...value, ...Object.fromEntries(mapped.map(field =>
    [field.name, readTypedSqlValue((value as Record<string, unknown>)[field.name], field.type, Error)])) };
}
