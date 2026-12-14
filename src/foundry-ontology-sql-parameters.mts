import { parseSqlCalendar, parseSqlTimestamp, sqlCalendarText } from './ontology-sql-datetime.mts';
import { castDecimal, compareDecimals, decimalFromText, decimalType, isDecimalType } from './ontology-sql-decimal.mts';
import { parseInt64 } from './ontology-sql-int64.mts';
import { SqlMap } from './ontology-sql-map.mts';
import { commonSqlType, mapOf, validStructFieldNames, type ScalarArrowType, type SqlArrowType } from './ontology-sql-types.mts';
import { StoreError } from './osdk/store.mts';

type JsonObject = Record<string, unknown>;
type BoundParameter = { value: unknown; type: SqlArrowType | undefined };
type ParameterField = { name: string; type: SqlArrowType | undefined };
type ParameterEntry = { name: string; value: BoundParameter };

const maxDepth = 32;
const scalarTypes = new Map<string, ScalarArrowType>([
  ['boolean', 'Bool'], ['binary', 'Binary'], ['date', 'Date32'], ['double', 'Float64'], ['float', 'Float32'],
  ['integer', 'Int32'], ['long', 'Int64'], ['short', 'Int16'], ['string', 'Utf8'], ['timestamp', 'TimestampMicrosecond'],
]);

function object(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalid(): never {
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidSqlQueryParameter', { parameter: 'parameters' });
}

function structType(fields: ParameterField[]): SqlArrowType | undefined {
  if (!validStructFieldNames(fields.map(field => field.name))) return invalid();
  if (fields.some(field => field.type === undefined)) return undefined;
  return { kind: 'Struct', fields: fields.map(({ name, type }) => ({ name, type: type! })) };
}

function columnType(value: unknown, depth: number): SqlArrowType | undefined {
  if (!object(value) || depth >= maxDepth || typeof value.type !== 'string') return invalid();
  const scalar = scalarTypes.get(value.type);
  if (scalar) return scalar;
  switch (value.type) {
    case 'any': return undefined;
    case 'decimal': {
      if (typeof value.precision !== 'number' || typeof value.scale !== 'number') return invalid();
      return decimalType(value.precision, value.scale) ?? invalid();
    }
    case 'list': {
      const element = columnType(value.elementType, depth + 1);
      return element === undefined ? undefined : { kind: 'List', element };
    }
    case 'map': {
      const key = columnType(value.keyType, depth + 1);
      const element = columnType(value.valueType, depth + 1);
      if (key === undefined || element === undefined) return undefined;
      return mapOf(key, element) ?? invalid();
    }
    case 'struct':
      if (Array.isArray(value.fields)) return structType(value.fields.map(field => {
        if (!object(field) || typeof field.name !== 'string') return invalid();
        return { name: field.name, type: columnType(field.type, depth + 1) };
      }));
  }
  return invalid();
}

function structFieldName(value: unknown): string {
  // Older callers also supplied the field name directly.
  if (typeof value === 'string') return value;
  if (object(value) && (value.type === 'structFieldKey' || value.type === 'structFieldRid') && typeof value.value === 'string') {
    return value.value;
  }
  return invalid();
}

function sameType(left: SqlArrowType | undefined, right: SqlArrowType | undefined): boolean {
  return left === right || (typeof left === 'object' && typeof right === 'object' && JSON.stringify(left) === JSON.stringify(right));
}

function inferredType(values: BoundParameter[]): SqlArrowType | undefined {
  return values.reduce<SqlArrowType | undefined>((type, value) => commonSqlType(type, value.type), 'Null');
}

function parameterValue(raw: unknown, depth = 0, expected?: SqlArrowType): BoundParameter {
  if (!object(raw) || depth >= maxDepth) return invalid();
  const { value } = raw;
  const bound = (value: unknown, type: SqlArrowType | undefined): BoundParameter => {
    if (expected !== undefined && type !== 'Null' && !sameType(type, expected)) return invalid();
    return { value, type };
  };
  switch (raw.type) {
    case 'null': return bound(null, 'Null');
    case 'boolean':
      if (typeof value === 'boolean') return bound(value, 'Bool');
      break;
    case 'double':
      if (typeof value === 'number' && Number.isFinite(value)) return bound(value, 'Float64');
      break;
    case 'float':
      if (typeof value === 'number' && Number.isFinite(Math.fround(value))) return bound(Math.fround(value), 'Float32');
      break;
    case 'integer':
    case 'short': {
      const limit = 2 ** (raw.type === 'short' ? 15 : 31);
      if (typeof value === 'number' && Number.isInteger(value) && value >= -limit && value < limit) {
        return bound(value, raw.type === 'short' ? 'Int16' : 'Int32');
      }
      break;
    }
    case 'long': {
      if (typeof value !== 'string' || !/^-?\d+$/.test(value)) break;
      const integer = parseInt64(value);
      if (integer !== undefined) return bound(integer, 'Int64');
      break;
    }
    case 'date': {
      if (typeof value !== 'string' || !/^(?:\d{4}|[+-]\d{6})-\d{2}-\d{2}$/.test(value)) break;
      const date = parseSqlCalendar(value, true);
      if (date) return bound(sqlCalendarText(date, true), 'Date32');
      break;
    }
    case 'timestamp': {
      const timestamp = typeof value === 'string' && parseSqlTimestamp(value);
      if (timestamp) return bound(timestamp, 'TimestampMicrosecond');
      break;
    }
    case 'decimal': {
      const parsed = typeof value === 'string' && decimalFromText(value);
      if (!parsed) break;
      if (isDecimalType(expected)) {
        const exact = castDecimal(parsed, expected);
        if (!exact || compareDecimals(parsed, exact) !== 0) break;
        return bound(exact, expected);
      }
      return bound(parsed, parsed.type);
    }
    case 'string':
      if (typeof value === 'string') return bound(value, 'Utf8');
      break;
    case 'any':
      if (Object.hasOwn(raw, 'value')) return bound(value, undefined);
      break;
    case 'list': {
      if (!Array.isArray(raw.values)) break;
      const described = raw.elementType !== undefined ? columnType(raw.elementType, depth + 1) : undefined;
      const expectedElement = typeof expected === 'object' && expected.kind === 'List' ? expected.element : undefined;
      if (described !== undefined && expectedElement !== undefined && !sameType(described, expectedElement)) break;
      const declared = described ?? expectedElement;
      const values = raw.values.map(item => parameterValue(item, depth + 1, declared));
      const element = declared ?? inferredType(values);
      return bound(values.map(item => item.value), element === undefined ? undefined : { kind: 'List', element });
    }
    case 'map': {
      if (!object(raw.values)) break;
      const schema = typeof expected === 'object' && expected.kind === 'Map' ? expected : undefined;
      if (schema && schema.key !== 'Utf8') break;
      const items = Object.entries(raw.values).map(([key, item]) => [key, parameterValue(item, depth + 1, schema?.value)] as const);
      const type = schema ?? mapOf('Utf8', inferredType(items.map(([, item]) => item)));
      const values = items.map(([key, item]) => [key, item.value] as const);
      return bound(type ? new SqlMap(values) : Object.fromEntries(values), type);
    }
    case 'struct': {
      if (!Array.isArray(raw.structElements)) break;
      const schema = typeof expected === 'object' && expected.kind === 'Struct' ? expected : undefined;
      const fields = schema && new Map(schema.fields.map(field => [field.name, field.type]));
      const values: ParameterEntry[] = raw.structElements.map(entry => {
        if (!object(entry)) return invalid();
        const name = structFieldName(entry.structElementName);
        if (fields && !fields.has(name)) return invalid();
        return { name, value: parameterValue(entry.structElementValue, depth + 1, fields?.get(name)) };
      });
      if (!validStructFieldNames(values.map(field => field.name)) || (schema && schema.fields.length !== values.length)) break;
      const type = schema ?? structType(values.map(({ name, value }) => ({ name, type: value.type })));
      return bound(Object.fromEntries(values.map(({ name, value }) => [name, value.value])), type);
    }
  }
  return invalid();
}

export function decodeOntologySqlParameters(input: unknown) {
  if (input === undefined) return {};
  if (!object(input)) return invalid();
  let entries: [string, unknown][];
  if (input.type === 'namedParameterMapping' && object(input.mapping)) {
    entries = Object.entries(input.mapping);
    if (entries.some(([name]) => !name || /[\u0000-\u001F\u007F]/.test(name))) return invalid();
  } else if (input.type === 'unnamedParameterValues' && Array.isArray(input.values)) {
    entries = input.values.map((value, index) => [`\0${index}`, value]);
  } else {
    return invalid();
  }
  const decoded = entries.map(([key, value]) => [key, parameterValue(value)] as const);
  return {
    parameters: Object.fromEntries(decoded.map(([name, value]) => [name, value.value])),
    parameterTypes: Object.fromEntries(decoded.flatMap(([name, value]) =>
      value.type === undefined ? [] : [[name, value.type] as const])),
  };
}
