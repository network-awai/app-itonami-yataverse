export type SqlFloatingType = 'Float32' | 'Float64';

export function isSqlFloatingType(type: unknown): type is SqlFloatingType {
  return type === 'Float32' || type === 'Float64';
}

/** Select a decimal inside the IEEE rounding interval, nearest first with even ties. */
function nearestDecimal(value: number, single: boolean, exponent: number) {
  const bits = new DataView(new ArrayBuffer(8));
  let encoded: bigint;
  if (single) {
    bits.setFloat32(0, value);
    encoded = BigInt(bits.getUint32(0));
  } else {
    bits.setFloat64(0, value);
    encoded = bits.getBigUint64(0);
  }
  const fractionBits = single ? 23n : 52n;
  const implicitBit = 1n << fractionBits;
  const biasedExponent = Number(encoded >> fractionBits);
  const fraction = encoded & (implicitBit - 1n);
  const significand = biasedExponent ? fraction + implicitBit : fraction;
  // Measure the interval in quarter ULPs. At normal powers of two above
  // the first binade, the preceding value is only half an ULP away.
  const binaryExponent = Math.max(1, biasedExponent) - (single ? 152 : 1077);
  const unit = 1n << BigInt(Math.max(binaryExponent, 0));
  const denominator = 1n << BigInt(Math.max(-binaryExponent, 0));
  const center = 4n * significand * unit;
  const lower = center - (biasedExponent > 1 && fraction === 0n ? unit : 2n * unit);
  const upper = center + 2n * unit;
  const inclusive = (significand & 1n) === 0n;

  const power = 10n ** BigInt(Math.abs(exponent));
  if (exponent < 0 ? center * power < denominator : center < denominator * power) exponent--;

  // The Java contract considers two-digit decimals even if one digit
  // suffices. Otherwise choose the shortest precision that round-trips.
  for (let precision = 2; precision <= (single ? 9 : 2); precision++) {
    const scale = exponent - precision + 1;
    const factor = 10n ** BigInt(Math.abs(scale));
    const multiplier = scale < 0 ? factor : 1n;
    const grid = scale > 0 ? denominator * factor : denominator;
    const scaled = center * multiplier;
    const below = scaled / grid;
    const remainder = scaled % grid;
    const aboveIsCloser = 2n * remainder > grid || (2n * remainder === grid && (below & 1n) === 1n);
    const low = lower * multiplier;
    const high = upper * multiplier;
    for (const candidate of aboveIsCloser ? [below + 1n, below] : [below, below + 1n]) {
      const decimal = candidate * grid;
      if (inclusive ? decimal >= low && decimal <= high : decimal > low && decimal < high) {
        const digits = candidate.toString();
        return { digits: digits.replace(/0+$/, ''), exponent: scale + digits.length - 1 };
      }
    }
  }
  throw new RangeError('No round-tripping floating point decimal');
}

/** Render FLOAT or DOUBLE with the Java decimal conventions used by Spark. */
export function sparkFloatText(value: number, type: SqlFloatingType): string {
  const single = type === 'Float32';
  if (single) value = Math.fround(value);
  if (!Number.isFinite(value)) return String(value);
  if (value === 0) return Object.is(value, -0) ? '-0.0' : '0.0';

  const magnitude = Math.abs(value);
  const [shortest, power] = magnitude.toExponential().split('e');
  let digits = shortest.replace('.', '');
  let exponent = Number(power);
  // V8 already selects the shortest nearest decimal for a binary64.
  // A one-digit result still needs Java's two-digit selection rule.
  if (single || digits.length === 1) ({ digits, exponent } = nearestDecimal(magnitude, single, exponent));

  const sign = value < 0 ? '-' : '';
  if (exponent < -3 || exponent >= 7) return `${sign}${digits[0]}.${digits.slice(1) || '0'}E${exponent}`;
  if (exponent < 0) return `${sign}0.${'0'.repeat(-exponent - 1)}${digits}`;
  const point = exponent + 1;
  return `${sign}${digits.slice(0, point).padEnd(point, '0')}.${digits.slice(point) || '0'}`;
}
