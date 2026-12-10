// SQL result types encoded natively by the Arrow transport.
export type SqlArrowType = 'Null' | 'Utf8' | 'Bool' | 'Int8' | 'Int16' | 'Int32' | 'Int64'
  | 'Float32' | 'Float64' | 'Date32' | 'TimestampMicrosecond';

const names = new Map<string, SqlArrowType>([
  ['string', 'Utf8'], ['varchar', 'Utf8'], ['char', 'Utf8'], ['text', 'Utf8'],
  ['boolean', 'Bool'], ['bool', 'Bool'],
  ['byte', 'Int8'], ['tinyint', 'Int8'], ['short', 'Int16'], ['smallint', 'Int16'],
  ['integer', 'Int32'], ['int', 'Int32'], ['long', 'Int64'], ['bigint', 'Int64'],
  ['float', 'Float32'], ['real', 'Float32'], ['double', 'Float64'],
  ['date', 'Date32'], ['timestamp', 'TimestampMicrosecond'],
]);

export function nativeSqlType(name: unknown): SqlArrowType | undefined {
  return typeof name === 'string' ? names.get(name.toLowerCase()) : undefined;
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
    case 'cast': return nativeSqlType(expr.targetType);
    case 'literal': {
      const value = expr.value;
      if (value === null) return 'Null';
      if (typeof value === 'string') return 'Utf8';
      if (typeof value === 'boolean') return 'Bool';
      // The parser uses JS numbers for several SQL literal types.
      return undefined;
    }
    case 'is_null': case 'not': case 'in': case 'in_subquery': case 'exists':
    case 'like': case 'rlike': case 'between': return 'Bool';
    case 'binary':
      if (['=', '!=', '<>', '<', '>', '<=', '>=', 'AND', 'OR', '<=>'].includes(expr.op)) return 'Bool';
      return undefined;
    case 'agg': {
      if (expr.fn === 'COUNT') return 'Int64';
      const arg = typeOf(expr.arg);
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
    case 'call': return expr.fn === 'COALESCE'
      ? expr.args.map(typeOf).reduce(commonSqlType, 'Null')
      : undefined;
    default: return undefined;
  }
}
