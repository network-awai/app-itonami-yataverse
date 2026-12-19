import { calculateDecimalAggregate, decimalType, SqlDecimal } from '../ontology-sql-decimal.mts';
import { fitsInt64, int64ToJson, parseInt64 } from '../ontology-sql-int64.mts';
import { StoreError } from './store.mts';

function invalid(name: string): never {
  throw new StoreError(400, 'INVALID_ARGUMENT', name);
}

// Storage uses numbers for safe integers and decimal strings otherwise.
// Do not round an input before computing a sum, a rank or a bucket.
export function longOperand(value: unknown): bigint {
  return parseInt64(value) ?? invalid('InvalidDerivedPropertyOperand');
}

export function longExpression(operation: string, values: unknown[]): number | string | undefined {
  const items = values.filter(value => value != null).map(longOperand);
  if (!items.length) return undefined;
  const [a, b] = items;
  let value: bigint;
  if (operation === 'least') value = items.reduce((x, y) => x < y ? x : y);
  else if (operation === 'greatest') value = items.reduce((x, y) => x > y ? x : y);
  else {
    if (items.length !== values.length) return undefined;
    switch (operation) {
      case 'add': value = items.reduce((x, y) => x + y); break;
      case 'multiply': value = items.reduce((x, y) => x * y); break;
      case 'subtract': value = a - b; break;
      case 'divide':
        if (!b) return undefined;
        value = a / b;
        break;
      case 'absoluteValue': value = a < 0n ? -a : a; break;
      case 'negate': value = -a; break;
      default: return invalid('UnsupportedDerivedProperty');
    }
  }
  if (!fitsInt64(value)) return invalid('InvalidDerivedPropertyOperand');
  return int64ToJson(value);
}

// A mean of signed 64-bit inputs needs at most 19 integral digits.
// Use the remaining Decimal128 precision for the fractional part.
const meanType = decimalType(38, 19)!;

export function longMetric(operation: string, values: unknown[], percentile = 0.5): bigint | SqlDecimal | undefined {
  const items = values.map(value => parseInt64(value) ?? invalid('InvalidAggregationProperty'));
  if (!items.length && operation !== 'sum') return undefined;
  switch (operation) {
    case 'sum': return items.reduce((x, y) => x + y, 0n);
    case 'avg': return calculateDecimalAggregate(items.reduce((x, y) => x + y, 0n), 0, items.length, meanType);
    case 'min': return items.reduce((x, y) => x < y ? x : y);
    case 'max': return items.reduce((x, y) => x > y ? x : y);
    case 'approximatePercentile':
      items.sort((x, y) => x < y ? -1 : x > y ? 1 : 0);
      return items[Math.max(0, Math.ceil(percentile * items.length) - 1)];
    default: return invalid('UnsupportedAggregationType');
  }
}

export function metricValue(value: unknown): unknown {
  if (typeof value === 'bigint') return String(value);
  if (value instanceof SqlDecimal) return value.toString().replace(/0+$/, '').replace(/\.$/, '');
  return value;
}
