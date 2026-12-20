// Fixed-point values for qualified Ontology SQL DECIMAL and Arrow Decimal128.
export type DecimalType = { kind: 'Decimal'; precision: number; scale: number };

const decimalNames = /^(?:decimal|numeric)(?:\(\s*([0-9]+)\s*(?:,\s*([0-9]+)\s*)?\))?$/i;
const decimalLiteral = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/;
const powers = Array.from({ length: 117 }, (_, index) => 10n ** BigInt(index));

function pow10(exponent: number): bigint {
  return powers[exponent] ?? 10n ** BigInt(exponent);
}

export function decimalType(precision: number, scale: number): DecimalType | undefined {
  if (!Number.isInteger(precision) || precision < 1 || precision > 38
    || !Number.isInteger(scale) || scale < 0 || scale > precision) return undefined;
  return { kind: 'Decimal', precision, scale };
}

export function parseDecimalType(name: string): DecimalType | undefined {
  const match = decimalNames.exec(name);
  return match ? decimalType(Number(match[1] ?? 10), Number(match[2] ?? 0)) : undefined;
}

export class SqlDecimal {
  readonly coefficient: bigint;
  readonly type: DecimalType;

  constructor(coefficient: bigint, type: DecimalType) {
    this.coefficient = coefficient;
    this.type = type;
  }

  toString(): string {
    const negative = this.coefficient < 0n;
    const { scale } = this.type;
    const digits = (negative ? -this.coefficient : this.coefficient).toString().padStart(scale + 1, '0');
    return (negative ? '-' : '') + (scale ? digits.slice(0, -scale) + '.' + digits.slice(-scale) : digits);
  }

  toJSON(): string {
    return this.toString();
  }
}

function roundRatio(numerator: bigint, denominator: bigint): bigint {
  if (denominator < 0n) return roundRatio(-numerator, -denominator);
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  if (remainder * 2n >= denominator) return quotient + 1n;
  if (remainder * -2n >= denominator) return quotient - 1n;
  return quotient;
}

function fitDecimal(coefficient: bigint, type: DecimalType): SqlDecimal | undefined {
  const limit = pow10(type.precision);
  return coefficient > -limit && coefficient < limit ? new SqlDecimal(coefficient, type) : undefined;
}

function rescale(coefficient: bigint, difference: number): bigint {
  return difference >= 0 ? coefficient * pow10(difference) : roundRatio(coefficient, pow10(-difference));
}

export function decimalRoundType(type: DecimalType, places: number): DecimalType {
  const integralDigits = type.precision - type.scale + 1;
  const scale = Math.max(0, Math.min(type.scale, places));
  const precision = places < 0 ? Math.max(integralDigits, 1 - places) : integralDigits + scale;
  return decimalType(Math.min(38, precision), scale)!;
}

export function roundDecimal(value: SqlDecimal, places: number): SqlDecimal | undefined {
  const type = decimalRoundType(value.type, places);
  if (places >= 0) return castDecimal(value, type);
  const discarded = value.type.scale - places;
  // More discarded places than input digits cannot round to a nonzero value.
  if (discarded > value.type.precision) return new SqlDecimal(0n, type);
  return fitDecimal(roundRatio(value.coefficient, pow10(discarded)) * pow10(-places), type);
}

// HALF_UP operates on decimal digits. Bound the divisor by the significant
// digits before exponentiation, including for INT_MIN and INT_MAX scales.
export function roundPrimitive(value: number | bigint, places: number): number | bigint {
  if (typeof value === 'bigint') {
    if (places >= 0) return value;
    if (places < -19) return 0n;
    const unit = pow10(-places);
    return roundRatio(value, unit) * unit;
  }
  if (value === 0) return 0;
  const [mantissa, exponent] = Math.abs(value).toExponential().split('e');
  const digits = mantissa.replace('.', '');
  const keep = Number(exponent) + 1 + places;
  if (keep >= digits.length) return value;
  if (keep < 0) return 0;
  const coefficient = roundRatio(BigInt(digits), pow10(digits.length - keep));
  if (coefficient === 0n) return 0;
  const result = Number(String(coefficient) + 'e' + String(-places));
  return value < 0 ? -result : result;
}

export function decimalIntegralType(type: DecimalType): DecimalType {
  return type.scale === 0 ? type : decimalType(type.precision - type.scale + 1, 0)!;
}

export function decimalIntegral(value: SqlDecimal, upward: boolean): SqlDecimal {
  if (value.type.scale === 0) return value;
  const divisor = pow10(value.type.scale);
  let whole = value.coefficient / divisor;
  const fraction = value.coefficient % divisor;
  if (upward && fraction > 0n) whole += 1n;
  if (!upward && fraction < 0n) whole -= 1n;
  return new SqlDecimal(whole, decimalIntegralType(value.type));
}

export function castDecimal(value: unknown, type: DecimalType): SqlDecimal | undefined {
  if (value instanceof SqlDecimal) {
    return fitDecimal(rescale(value.coefficient, type.scale - value.type.scale), type);
  }
  if (typeof value === 'boolean') value = value ? 1 : 0;
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') return undefined;
  const match = decimalLiteral.exec(String(value).trim());
  if (!match) return undefined;
  const fraction = match[3] ?? match[4] ?? '';
  const digits = ((match[2] ?? '') + fraction).replace(/^0+/, '');
  if (!digits) return new SqlDecimal(0n, type);

  const shift = Number(match[5] ?? 0) + type.scale - fraction.length;
  const kept = digits.length + shift;
  if (kept > type.precision) return undefined;
  if (kept < 0) return new SqlDecimal(0n, type);
  // Only the destination digits and first discarded digit affect rounding.
  let coefficient = BigInt(digits.slice(0, kept).padEnd(kept, '0') || '0');
  if ((digits[kept] ?? '0') >= '5') coefficient += 1n;
  return fitDecimal(match[1] === '-' ? -coefficient : coefficient, type);
}

type NumericLiteral = { kind: string; raw?: string; op?: string; expr?: NumericLiteral };

export function numericLiteralText(expr: NumericLiteral): string | undefined {
  if (expr.kind === 'literal') return expr.raw;
  if (expr.kind !== 'unary' || expr.op !== '-' || !expr.expr) return undefined;
  const text = numericLiteralText(expr.expr);
  if (text === undefined) return undefined;
  return text.startsWith('-') ? text.slice(1) : '-' + text;
}

export function decimalFromLiteral(expr: NumericLiteral): SqlDecimal | undefined {
  const raw = numericLiteralText(expr);
  if (raw === undefined || /e/i.test(raw)) return undefined;
  return decimalFromText(raw);
}

export function decimalFromText(raw: string): SqlDecimal | undefined {
  const match = decimalLiteral.exec(raw);
  if (!match) return undefined;
  const fraction = match[3] ?? match[4] ?? '';
  const digits = ((match[2] ?? '') + fraction).replace(/^0+/, '');
  const rawScale = fraction.length - Number(match[5] ?? 0);
  const scale = Math.max(0, rawScale);
  // A negative scale can be represented exactly at scale zero if its
  // expanded integral part fits in Decimal128.
  const precision = Math.max(scale, Math.max(1, digits.length) + Math.max(0, -rawScale));
  const type = decimalType(precision, scale);
  return type && castDecimal(raw, type);
}

function decimalMagnitude(raw: string) {
  const match = decimalLiteral.exec(raw)!;
  const fraction = match[3] ?? match[4] ?? '';
  const digits = ((match[2] ?? '') + fraction).replace(/^0+/, '');
  return { digits, point: digits.length - fraction.length + Number(match[5] ?? 0) };
}

function compareMagnitudes(a: ReturnType<typeof decimalMagnitude>, b: ReturnType<typeof decimalMagnitude>): number {
  if (a.point !== b.point) return Math.sign(a.point - b.point);
  const length = Math.max(a.digits.length, b.digits.length);
  const lhs = a.digits.padEnd(length, '0');
  const rhs = b.digits.padEnd(length, '0');
  return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
}

const floatMax = decimalMagnitude('3.4028234663852886e38');
const doubleMax = decimalMagnitude('1.7976931348623157e308');

/** Convert decimal text to FLOAT or DOUBLE with Spark's finite literal bounds. */
export function sparkFloatingLiteral(raw: string, single: boolean): number | undefined {
  const number = Number(raw);
  const magnitude = Math.abs(number);
  const maximum = single ? 3.4028234663852886e38 : Number.MAX_VALUE;
  if (!Number.isFinite(number) || magnitude > maximum) return undefined;
  if (magnitude === maximum && compareMagnitudes(decimalMagnitude(raw), single ? floatMax : doubleMax) > 0) {
    return undefined;
  }
  if (!single) return number;

  const rounded = Math.fround(number);
  const nearest = Math.abs(rounded);
  if (magnitude === nearest) return rounded;

  // Decimal-to-double-to-float can move the value onto an exact FLOAT midpoint.
  // Only that case needs comparison using the original decimal digits.
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat32(0, nearest);
  const towardHigher = magnitude > nearest;
  bits.setUint32(0, bits.getUint32(0) + (towardHigher ? 1 : -1));
  const neighbor = bits.getFloat32(0);
  if (magnitude !== (nearest + neighbor) / 2) return rounded;

  bits.setFloat64(0, magnitude);
  const encoded = bits.getBigUint64(0);
  const exponent = Number(encoded >> 52n) - 1075;
  const significand = (encoded & ((1n << 52n) - 1n)) | (1n << 52n);
  const digits = (exponent < 0 ? significand * (5n ** BigInt(-exponent)) : significand << BigInt(exponent)).toString();
  const midpoint = { digits, point: digits.length + Math.min(exponent, 0) };
  const comparison = compareMagnitudes(decimalMagnitude(raw), midpoint);
  if (towardHigher ? comparison > 0 : comparison < 0) return number < 0 ? -neighbor : neighbor;
  return rounded;
}

type ArithmeticOp = '+' | '-' | '*' | '/' | '%';
const integerTypes = new Map([['Int8', 3], ['Int16', 5], ['Int32', 10], ['Int64', 20]]);

export function isDecimalType(type: unknown): type is DecimalType {
  return type != null && typeof type === 'object' && 'kind' in type && type.kind === 'Decimal';
}

function decimalOperandType(type: unknown): DecimalType | undefined {
  if (isDecimalType(type)) return type;
  const precision = typeof type === 'string' ? integerTypes.get(type) : undefined;
  return precision ? decimalType(precision, 0) : undefined;
}

export function decimalArithmeticType(op: string, left: unknown, right: unknown): DecimalType | 'Float64' | undefined {
  if (!isDecimalType(left) && !isDecimalType(right)) return undefined;
  if (!['+', '-', '*', '/', '%'].includes(op)) return undefined;
  if (left === 'Float32' || left === 'Float64' || right === 'Float32' || right === 'Float64') return 'Float64';
  const l = decimalOperandType(op === '%' && left === 'Null' ? right : left);
  const r = decimalOperandType(op === '%' && right === 'Null' ? left : right);
  if (!l || !r) return undefined;
  const lWhole = l.precision - l.scale;
  const rWhole = r.precision - r.scale;
  let scale = Math.max(l.scale, r.scale);
  let precision = Math.max(lWhole, rWhole) + scale + 1;
  if (op === '*') {
    scale = l.scale + r.scale;
    precision = l.precision + r.precision + 1;
  } else if (op === '/') {
    scale = Math.max(6, l.scale + r.precision + 1);
    precision = lWhole + r.scale + scale;
  } else if (op === '%') {
    precision = Math.min(lWhole, rWhole) + scale;
  }
  if (precision > 38) scale = Math.max(38 - (precision - scale), Math.min(scale, 6));
  return decimalType(Math.min(precision, 38), scale);
}

function valueDecimal(value: unknown): SqlDecimal | undefined {
  if (value instanceof SqlDecimal) return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return new SqlDecimal(BigInt(value), decimalType(value >= -2147483648 && value <= 2147483647 ? 10 : 20, 0)!);
  }
  if (typeof value === 'bigint') return castDecimal(value, decimalType(20, 0)!);
  return undefined;
}

export function compareDecimals(left: unknown, right: unknown): number | undefined {
  if (!(left instanceof SqlDecimal) && !(right instanceof SqlDecimal)) return undefined;
  const l = valueDecimal(left);
  const r = valueDecimal(right);
  if (!l || !r) {
    const lhs = Number(left);
    const rhs = Number(right);
    return Number.isFinite(lhs) && Number.isFinite(rhs) ? (lhs < rhs ? -1 : lhs > rhs ? 1 : 0) : undefined;
  }
  const scale = Math.max(l.type.scale, r.type.scale);
  const lhs = rescale(l.coefficient, scale - l.type.scale);
  const rhs = rescale(r.coefficient, scale - r.type.scale);
  return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
}

export function calculateDecimal(op: ArithmeticOp, left: unknown, right: unknown, target?: DecimalType): SqlDecimal | undefined {
  const l = valueDecimal(left);
  const r = valueDecimal(right);
  if (!l || !r) return undefined;
  const type = target ?? decimalArithmeticType(op, l.type, r.type);
  if (!isDecimalType(type)) return undefined;
  if (op === '*') {
    return fitDecimal(rescale(l.coefficient * r.coefficient, type.scale - l.type.scale - r.type.scale), type);
  }
  if (op === '/') {
    const shift = type.scale - l.type.scale + r.type.scale;
    const numerator = l.coefficient * pow10(Math.max(0, shift));
    const denominator = r.coefficient * pow10(Math.max(0, -shift));
    return denominator === 0n ? undefined : fitDecimal(roundRatio(numerator, denominator), type);
  }
  const scale = Math.max(l.type.scale, r.type.scale);
  const lhs = rescale(l.coefficient, scale - l.type.scale);
  const rhs = rescale(r.coefficient, scale - r.type.scale);
  if (op === '%' && rhs === 0n) return undefined;
  const coefficient = op === '+' ? lhs + rhs : op === '-' ? lhs - rhs : lhs % rhs;
  return fitDecimal(rescale(coefficient, type.scale - scale), type);
}

export function decimalAggregateType(fn: string, type: unknown): DecimalType | undefined {
  if (!isDecimalType(type)) return undefined;
  if (fn === 'SUM') return decimalType(Math.min(38, type.precision + 10), type.scale);
  if (fn === 'AVG') return decimalType(Math.min(38, type.precision + 4), Math.min(38, type.scale + 4));
  return undefined;
}

export function calculateDecimalAggregate(total: bigint, scale: number, count: number, type: DecimalType): SqlDecimal | undefined {
  const shift = type.scale - scale;
  const numerator = total * pow10(Math.max(0, shift));
  const denominator = BigInt(count) * pow10(Math.max(0, -shift));
  return fitDecimal(roundRatio(numerator, denominator), type);
}
