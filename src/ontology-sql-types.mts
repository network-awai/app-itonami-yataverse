// SQL result types encoded natively by the Arrow transport.
type ScalarArrowType = 'Null' | 'Utf8' | 'Bool' | 'Int8' | 'Int16' | 'Int32' | 'Int64'
  | 'Float32' | 'Float64' | 'Date32' | 'TimestampMicrosecond';

export type SqlArrowType = ScalarArrowType | { kind: 'List'; element: SqlArrowType };
export const MAX_ARROW_NESTING = 32;

const names = new Map<string, ScalarArrowType>([
  ['string', 'Utf8'], ['varchar', 'Utf8'], ['char', 'Utf8'], ['text', 'Utf8'],
  ['boolean', 'Bool'], ['bool', 'Bool'],
  ['byte', 'Int8'], ['tinyint', 'Int8'], ['short', 'Int16'], ['smallint', 'Int16'],
  ['integer', 'Int32'], ['int', 'Int32'], ['long', 'Int64'], ['bigint', 'Int64'],
  ['float', 'Float32'], ['real', 'Float32'], ['double', 'Float64'],
  ['date', 'Date32'], ['timestamp', 'TimestampMicrosecond'],
]);

type ArrayWireType = { type: string; subType?: unknown };

export function parseOntologyType(name: string, depth = 0): ArrayWireType {
  if (depth >= MAX_ARROW_NESTING) return { type: name };
  const array = /^array\s*<(.*)>$/i.exec(name.trim());
  return array ? { type: 'array', subType: parseOntologyType(array[1], depth + 1) } : { type: name.trim() };
}

/** Preserve a loopback WireDataType in a registry's string type representation. */
export function ontologyTypeName(value: ArrayWireType, depth = 0): string {
  if (value.type !== 'array' || depth >= MAX_ARROW_NESTING || !isWireType(value.subType)) return value.type;
  return `array<${ontologyTypeName(value.subType, depth + 1)}>`;
}

function isWireType(value: unknown): value is ArrayWireType {
  return !!value && typeof value === 'object' && 'type' in value && typeof value.type === 'string';
}

function listOf(element: SqlArrowType | undefined): SqlArrowType | undefined {
  return element === undefined ? undefined : { kind: 'List', element };
}

export function nativeSqlType(value: unknown, depth = 0): SqlArrowType | undefined {
  if (depth > MAX_ARROW_NESTING) return undefined;
  const spec = typeof value === 'string' ? parseOntologyType(value) : value;
  if (!isWireType(spec)) return undefined;
  return spec.type === 'array' ? listOf(nativeSqlType(spec.subType, depth + 1)) : names.get(spec.type.toLowerCase());
}

export function listElementType(type: SqlArrowType | undefined): SqlArrowType | undefined {
  return typeof type === 'object' ? type.element : undefined;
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
  if (typeof left === 'object' && typeof right === 'object') {
    return listOf(commonSqlType(left.element, right.element));
  }
  const l = numeric.findIndex(type => type === left);
  const r = numeric.findIndex(type => type === right);
  if (l < 0 || r < 0) return undefined;
  if ((left === 'Float32' && right === 'Int64') || (left === 'Int64' && right === 'Float32')) return 'Float64';
  return numeric[Math.max(l, r)];
}

type TypeSource = { table: { columnTypes?: Map<string, SqlArrowType> } };

export function expressionSqlType(expr, sources: TypeSource[]): SqlArrowType | undefined {
  if (!expr) return undefined;
  const typeOf = child => expressionSqlType(child, sources);
  switch (expr.kind) {
    case 'col_null': return 'Null';
    case 'col_single': return sources[0]?.table.columnTypes?.get(expr.key);
    case 'col_slot': return sources[expr.slot]?.table.columnTypes?.get(expr.key);
    case 'index_access': return listElementType(typeOf(expr.expr));
    case 'cast': return nativeSqlType(expr.targetType);
    case 'literal': {
      const value = expr.value;
      if (value === null) return 'Null';
      if (typeof value === 'string') return 'Utf8';
      if (typeof value === 'boolean') return 'Bool';
      // Precision-qualified and other unresolved numerical literal types still use value inference.
      return expr.arrowType;
    }
    case 'unary': return typeOf(expr.expr);
    case 'is_null': case 'not': case 'in': case 'in_subquery': case 'exists':
    case 'like': case 'rlike': case 'between': return 'Bool';
    case 'binary':
      if (['=', '!=', '<>', '<', '>', '<=', '>=', 'AND', 'OR', '<=>'].includes(expr.op)) return 'Bool';
      return undefined;
    case 'agg': {
      if (expr.fn === 'COUNT') return 'Int64';
      const arg = typeOf(expr.arg);
      if (expr.fn === 'COLLECT_LIST' || expr.fn === 'COLLECT_SET') return listOf(arg);
      if (expr.fn === 'MIN' || expr.fn === 'MAX') return arg;
      if (expr.fn === 'AVG' && numeric.some(type => type === arg)) return 'Float64';
      if (expr.fn === 'SUM' && numeric.some(type => type === arg)) {
        return arg === 'Float32' || arg === 'Float64' ? 'Float64' : 'Int64';
      }
      return undefined;
    }
    case 'case': return [
      ...expr.branches.map(branch => typeOf(branch.then)), expr.elseExpr ? typeOf(expr.elseExpr) : 'Null',
    ].reduce(commonSqlType, 'Null');
    case 'call':
      if (expr.fn === 'SPLIT') return listOf('Utf8');
      if (expr.fn === 'ARRAY') return listOf(expr.args.map(typeOf).reduce(commonSqlType, 'Null'));
      if (expr.fn === 'ARRAY_CONTAINS') return 'Bool';
      if (expr.fn === 'SIZE' || expr.fn === 'CARDINALITY') return 'Int32';
      if (expr.fn === 'ELEMENT_AT') return listElementType(typeOf(expr.args[0]));
      if (expr.fn === 'COALESCE') return expr.args.map(typeOf).reduce(commonSqlType, 'Null');
      return undefined;
    default: return undefined;
  }
}
