import { encodeSqlBinary } from './ontology-sql-types.mts';

const MIN = -(1n << 63n);
const MAX = (1n << 63n) - 1n;

export function fitsInt64(value: bigint): boolean {
  return value >= MIN && value <= MAX;
}

/** Read an integer from JSON or SQL without accepting an already rounded number. */
export function parseInt64(value: unknown): bigint | undefined {
  let integer: bigint;
  if (typeof value === 'bigint') {
    integer = value;
  } else if (typeof value === 'number' && Number.isSafeInteger(value)) {
    integer = BigInt(value);
  } else if (typeof value === 'string') {
    const match = /^([+-]?)0*(\d{1,19})$/.exec(value);
    if (!match) return undefined;
    integer = BigInt(match[1] + match[2]);
  } else {
    return undefined;
  }
  return fitsInt64(integer) ? integer : undefined;
}

export function isSqlIntegerType(type: unknown): boolean {
  return type === 'Int8' || type === 'Int16' || type === 'Int32' || type === 'Int64';
}

/** Preserve the existing JSON representation for small integers. */
export function int64ToJson(integer: bigint): number | string {
  const number = Number(integer);
  return Number.isSafeInteger(number) ? number : String(integer);
}

export function stringifySqlJson(value: unknown): string {
  return JSON.stringify(value, (_key, field) => {
    if (typeof field === 'bigint') return int64ToJson(field);
    if (field instanceof Uint8Array) return { $binary: encodeSqlBinary(field) };
    return field instanceof Map ? [...field] : field;
  });
}
