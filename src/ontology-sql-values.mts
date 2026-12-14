import { castValue } from './ontology-sql-functions.mts';
import { isSqlTimestampType } from './ontology-sql-datetime.mts';
import { decimalType, isDecimalType } from './ontology-sql-decimal.mts';
import { makeSqlMap } from './ontology-sql-map.mts';
import { commonSqlType, mapOf, type ScalarArrowType, type SqlArrowType } from './ontology-sql-types.mts';

type ErrorCtor = new (code: string, message: string) => Error;
const integerPrecision = new Map<SqlArrowType, number>([['Int8', 3], ['Int16', 5], ['Int32', 10], ['Int64', 20]]);
const castNames: Record<Exclude<ScalarArrowType, 'Null'>, string> = {
  Utf8: 'STRING', Binary: 'BINARY', Bool: 'BOOLEAN', Int8: 'TINYINT', Int16: 'SMALLINT', Int32: 'INT',
  Int64: 'BIGINT', Float32: 'FLOAT', Float64: 'DOUBLE', Date32: 'DATE',
  TimestampMicrosecond: 'TIMESTAMP', TimestampMicrosecondNTZ: 'TIMESTAMP_NTZ',
};

export function commonInlineType(left: SqlArrowType, right: SqlArrowType,
  mode: 'values' | 'conditional' | 'extremum' = 'values'): SqlArrowType | undefined {
  if (left === right) return left;
  if (left === 'Null') return right;
  if (right === 'Null') return left;

  if (left === 'Utf8' || right === 'Utf8') {
    if (mode === 'extremum') return undefined;
    const other = left === 'Utf8' ? right : left;
    if (integerPrecision.has(other)) return 'Int64';
    if (isDecimalType(other) || other === 'Float32' || other === 'Float64') return 'Float64';
    if (other === 'Binary' || other === 'Bool' || other === 'Date32' || isSqlTimestampType(other)) return other;
    return undefined;
  }
  if (left === 'Float32' || right === 'Float32') {
    const other = left === 'Float32' ? right : left;
    if (other === 'Int32' || (mode !== 'values' && integerPrecision.has(other))) return 'Float64';
  }
  if (isDecimalType(right) && !isDecimalType(left)) return commonInlineType(right, left, mode);
  if (isDecimalType(left)) {
    if (right === 'Float32' || right === 'Float64') return 'Float64';
    const otherDigits = isDecimalType(right) ? right.precision - right.scale : integerPrecision.get(right);
    if (otherDigits === undefined) return undefined;
    // Spark 4 common types reserve integral digits before reducing scale.
    // Arithmetic precision and scale follow separate operator-specific rules.
    const integral = Math.max(left.precision - left.scale, otherDigits);
    const scale = Math.min(38 - integral, Math.max(left.scale, isDecimalType(right) ? right.scale : 0));
    return decimalType(integral + scale, scale);
  }
  if (left === 'Date32' && isSqlTimestampType(right)) return right;
  if (right === 'Date32' && isSqlTimestampType(left)) return left;

  if (typeof left === 'object' && typeof right === 'object') {
    if (left.kind === 'List' && right.kind === 'List') {
      const element = commonInlineType(left.element, right.element, mode);
      return element ? { kind: 'List', element } : undefined;
    }
    if (left.kind === 'Map' && right.kind === 'Map') {
      return mapOf(commonInlineType(left.key, right.key, mode), commonInlineType(left.value, right.value, mode));
    }
    if (left.kind === 'Struct' && right.kind === 'Struct' && left.fields.length === right.fields.length) {
      const fields = [];
      for (const [index, field] of left.fields.entries()) {
        const other = right.fields[index];
        if (field.name.toLowerCase() !== other.name.toLowerCase()) return undefined;
        const type = commonInlineType(field.type, other.type, mode);
        if (type === undefined) return undefined;
        fields.push({ name: field.name, type });
      }
      return { kind: 'Struct', fields };
    }
  }
  return commonSqlType(left, right);
}

export function comparisonPlan(left: SqlArrowType | undefined, right: SqlArrowType | undefined, Error: ErrorCtor) {
  if (left === undefined || right === undefined || left === right || left === 'Null' || right === 'Null') return;
  const target = commonInlineType(left, right, 'conditional');
  if (!target) throw new Error('sql-syntax-error', 'Incompatible SQL comparison types');
  return { left, right, target };
}

export function castComparisonValue(value: unknown, source: SqlArrowType, target: SqlArrowType, Error: ErrorCtor) {
  if (source === target || value == null) return value;
  // String/integer comparisons use BIGINT. Do not truncate fractional text or
  // expose a row's value in an implicit conversion error.
  if (source === 'Utf8' && target === 'Int64' && typeof value === 'string' && !/^[+-]?\d+$/.test(value.trim())) {
    throw new Error('sql-cast-error', 'Invalid integral comparison operand');
  }
  if (source === 'Utf8' && target === 'Float64' && typeof value === 'string' &&
      !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())) {
    throw new Error('sql-cast-error', 'Invalid floating-point comparison operand');
  }
  try {
    return castInlineValue(value, source, target, Error, 'comparison');
  } catch {
    throw new Error('sql-cast-error', 'Invalid SQL comparison operand');
  }
}

export function castInlineValue(value: unknown, source: SqlArrowType | undefined, target: SqlArrowType,
  Error: ErrorCtor, mode: 'legacy' | 'ansi' | 'comparison'): unknown {
  if (value == null || target === 'Null') return value ?? null;
  if (typeof target === 'string') {
    const converted = castValue(value, castNames[target], false, Error, source, mode !== 'legacy');
    return target === 'Float32' ? Math.fround(converted) : converted;
  }
  if (target.kind === 'Decimal') {
    return castValue(value, 'DECIMAL(' + target.precision + ',' + target.scale + ')', false, Error, source);
  }
  // Apply the same conversion rules at every container level.
  const nested = (item: unknown, from: SqlArrowType | undefined, to: SqlArrowType) =>
    mode === 'comparison' && from ? castComparisonValue(item, from, to, Error)
      : castInlineValue(item, from, to, Error, mode);
  if (target.kind === 'List' && Array.isArray(value)) {
    return value.map(item => nested(item, typeof source === 'object' && source.kind === 'List' ? source.element : undefined,
      target.element));
  }
  if (target.kind === 'Map' && value instanceof Map) {
    const input = typeof source === 'object' && source.kind === 'Map' ? source : undefined;
    return makeSqlMap(Array.from(value, ([key, item]) => [
      nested(key, input?.key, target.key),
      nested(item, input?.value, target.value),
    ]), Error);
  }
  if (target.kind === 'Struct' && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const input = typeof source === 'object' && source.kind === 'Struct' ? source : undefined;
    return Object.fromEntries(target.fields.map((field, index) => {
      const original = input?.fields[index];
      return [field.name, nested(record[original?.name ?? field.name], original?.type, field.type)];
    }));
  }
  throw new Error('sql-cast-error', 'could not convert a SQL value to its common type');
}
