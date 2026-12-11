import { crc32 } from 'node:zlib';
import type { DatasetFieldSchema } from '@osdk/foundry.core/v2';
import { datasetTableMaxRows, normalizeDatasetTables, type DatasetTable } from '../../src/foundry-dataset-tables.mts';
import { sqlCalendarText } from '../../src/ontology-sql-datetime.mts';
import { decimalType, SqlDecimal } from '../../src/ontology-sql-decimal.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { datasetFileSqlType } from './foundry-dataset-schemas.mts';

const maxExpandedBytes = 16 * 1024 * 1024;
const maxSchemaBytes = 64 * 1024;
const maxDecodedValues = 1_000_000;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const magic = Uint8Array.of(0x4f, 0x62, 0x6a, 0x01);

class AvroReadLimit extends Error {}
type Read = (input: AvroInput) => unknown;
type Schema = Record<string, unknown>;
type Codec = 'null' | 'deflate' | 'snappy';

function invalid(): never { throw new Error('Invalid Avro container'); }

function object(value: unknown): Schema {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as Schema;
}

function equal(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

class AvroInput {
  offset = 0;
  readonly bytes: Uint8Array;
  readonly budget: { values: number };
  readonly view: DataView;

  constructor(bytes: Uint8Array, budget: { values: number }) {
    this.bytes = bytes;
    this.budget = budget;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number { return this.bytes.length - this.offset; }

  take(size: number): Uint8Array {
    if (size < 0 || size > this.remaining) return invalid();
    const start = this.offset;
    this.offset += size;
    return this.bytes.subarray(start, this.offset);
  }

  byte(): number {
    if (!this.remaining) return invalid();
    return this.bytes[this.offset++];
  }

  unsignedVarint(): bigint {
    let encoded = 0n;
    for (let shift = 0n; shift <= 63n; shift += 7n) {
      const byte = this.byte();
      if (shift === 63n && byte > 1) return invalid();
      encoded |= BigInt(byte & 127) << shift;
      if (byte < 128) return encoded;
    }
    return invalid();
  }

  long(): bigint {
    const encoded = this.unsignedVarint();
    return (encoded >> 1n) ^ -(encoded & 1n);
  }

  int(): number {
    const value = this.long();
    if (value < -2147483648n || value > 2147483647n) return invalid();
    return Number(value);
  }

  size(): number {
    const value = this.long();
    if (value < 0n || value > BigInt(this.remaining)) return invalid();
    return Number(value);
  }

  littleEndian(width: number): number {
    let value = 0;
    let place = 1;
    for (const byte of this.take(width)) {
      value += byte * place;
      place *= 256;
    }
    return value;
  }

  float(width: 4 | 8): number {
    const start = this.offset;
    this.take(width);
    return width === 4 ? this.view.getFloat32(start, true) : this.view.getFloat64(start, true);
  }

  text(): string { return utf8.decode(this.take(this.size())); }

  charge(count: number) {
    this.budget.values -= count;
    if (this.budget.values < 0) throw new AvroReadLimit();
  }

  collection<T>(read: (input: AvroInput) => T): T[] {
    const values: T[] = [];
    while (true) {
      const encoded = this.long();
      if (!encoded) return values;
      const count = Number(encoded > 0n ? encoded : -encoded);
      this.charge(count);
      const block = encoded < 0n ? new AvroInput(this.take(this.size()), this.budget) : this;
      for (let index = 0; index < count; index++) values.push(read(block));
      if (block !== this && block.remaining) return invalid();
    }
  }

  map<T>(read: (input: AvroInput) => T): [string, T][] {
    const keys = new Set<string>();
    return this.collection(input => {
      const key = input.text();
      if (keys.has(key)) return invalid();
      keys.add(key);
      return [key, read(input)];
    });
  }
}

function timestamp(value: bigint): string {
  const fraction = (value % 1_000_000n + 1_000_000n) % 1_000_000n;
  const date = new Date(Number((value - fraction) / 1000n));
  return sqlCalendarText({ date, micros: fraction.toString().padStart(6, '0') }, false);
}

function decimalBytes(bytes: Uint8Array): bigint {
  if (!bytes.length) return invalid();
  let offset = 0;
  while (offset < bytes.length - 1 &&
    ((bytes[offset] === 0 && bytes[offset + 1] < 128) || (bytes[offset] === 255 && bytes[offset + 1] >= 128))) offset++;
  if (bytes.length - offset > 16) return invalid();
  let value = bytes[offset] >= 128 ? -1n : 0n;
  for (const byte of bytes.subarray(offset)) value = (value << 8n) + BigInt(byte);
  return value;
}

const avroPrimitiveTypes = new Set(['boolean', 'int', 'long', 'float', 'double', 'bytes', 'string', 'null']);
const datasetPrimitiveTypes: Partial<Record<DatasetFieldSchema['type'], string>> = {
  BOOLEAN: 'boolean', BYTE: 'int', SHORT: 'int', INTEGER: 'int', LONG: 'long', FLOAT: 'float', DOUBLE: 'double', STRING: 'string',
};
type NamedSchema = { schema: Schema; namespace: string };
const avroName = /^[A-Za-z_][A-Za-z0-9_]*$/;
const qualified = (name: string, namespace: string) => name.includes('.') || !namespace ? name : namespace + '.' + name;

function schemaReader(writer: unknown, field: DatasetFieldSchema, names: Map<string, NamedSchema>,
  namespace = '', depth = 0,
): Read {
  if (depth > 64) return invalid();
  if (Array.isArray(writer)) {
    const branches = writer.map(branch => {
      if (Array.isArray(branch)) return invalid();
      if (branch === 'null' || (branch && typeof branch === 'object' && branch.type === 'null')) return undefined;
      return schemaReader(branch, field, names, namespace, depth + 1);
    });
    if (branches.length !== 2 || branches.filter(Boolean).length !== 1) return invalid();
    return input => {
      const index = input.int();
      if (index !== 0 && index !== 1) return invalid();
      const read = branches[index];
      return read ? read(input) : field.nullable ? null : invalid();
    };
  }
  const schema = typeof writer === 'string' ? { type: writer } : object(writer);
  const kind = schema.type;
  if (typeof kind !== 'string') {
    if (kind === undefined) return invalid();
    return schemaReader(kind, field, names, namespace, depth + 1);
  }
  if (kind === 'record' || kind === 'fixed' || kind === 'enum') {
    if (typeof schema.name !== 'string' || (schema.namespace !== undefined && typeof schema.namespace !== 'string')) return invalid();
    const full = qualified(schema.name, (schema.namespace as string | undefined) ?? namespace);
    if (!full.split('.').every(segment => avroName.test(segment))) return invalid();
    namespace = full.slice(0, Math.max(0, full.lastIndexOf('.')));
    const previous = names.get(full);
    if (previous && previous.schema !== schema) return invalid();
    names.set(full, { schema, namespace });
  } else if (!avroPrimitiveTypes.has(kind) && kind !== 'array' && kind !== 'map') {
    const named = names.get(qualified(kind, namespace));
    if (!named) return invalid();
    return schemaReader(named.schema, field, names, named.namespace, depth + 1);
  }

  switch (field.type) {
    case 'STRUCT': {
      if (kind !== 'record' || !Array.isArray(schema.fields) || schema.fields.length !== field.subSchemas!.length) return invalid();
      const fields = new Map(field.subSchemas!.map(child => [child.name, child]));
      const readers = schema.fields.map(entry => {
        const definition = object(entry);
        const name = definition.name;
        if (typeof name !== 'string' || !avroName.test(name)) return invalid();
        const child = fields.get(name);
        if (!child) return invalid();
        fields.delete(name);
        return { name, read: schemaReader(definition.type, child, names, namespace, depth + 1) };
      });
      return input => {
        input.charge(readers.length);
        return Object.fromEntries(readers.map(({ name, read }) => [name, read(input)]));
      };
    }
    case 'ARRAY': {
      if (kind !== 'array') return invalid();
      const read = schemaReader(schema.items, field.arraySubtype!, names, namespace, depth + 1);
      return input => input.collection(read);
    }
    case 'MAP': {
      if (kind !== 'map' || field.mapKeyType!.type !== 'STRING') return invalid();
      const read = schemaReader(schema.values, field.mapValueType!, names, namespace, depth + 1);
      return input => input.map(read);
    }
    case 'DECIMAL': {
      const type = decimalType(field.precision ?? 10, field.scale ?? 0);
      if (!type || schema.logicalType !== 'decimal' || schema.precision !== type.precision || (schema.scale ?? 0) !== type.scale ||
        (kind !== 'bytes' && (kind !== 'fixed' || !Number.isSafeInteger(schema.size) || Number(schema.size) < 1))) return invalid();
      const limit = 10n ** BigInt(type.precision);
      return input => {
        const coefficient = decimalBytes(input.take(kind === 'bytes' ? input.size() : Number(schema.size)));
        if (coefficient <= -limit || coefficient >= limit) return invalid();
        return new SqlDecimal(coefficient, type).toString();
      };
    }
    case 'DATE':
      if (kind !== 'int' || schema.logicalType !== 'date') return invalid();
      return input => sqlCalendarText({ date: new Date(input.int() * 86_400_000), micros: '000000' }, true);
    case 'TIMESTAMP': {
      const encoding = schema.logicalType;
      if (kind !== 'long' || (encoding !== 'timestamp-millis' && encoding !== 'timestamp-micros' && encoding !== 'timestamp-nanos')) return invalid();
      return input => {
        const value = input.long();
        if (encoding === 'timestamp-nanos' && value % 1000n !== 0n) return invalid();
        return timestamp(encoding === 'timestamp-millis' ? value * 1000n : encoding === 'timestamp-nanos' ? value / 1000n : value);
      };
    }
    case 'STRING':
      if (kind === 'enum') {
        const symbols = schema.symbols;
        if (!Array.isArray(symbols) || !symbols.length || new Set(symbols).size !== symbols.length ||
          symbols.some(symbol => typeof symbol !== 'string' || !avroName.test(symbol))) return invalid();
        return input => symbols[input.int()] ?? invalid();
      }
  }
  if (kind !== datasetPrimitiveTypes[field.type] || schema.logicalType !== undefined) return invalid();
  switch (kind) {
    case 'boolean': return input => {
      const flag = input.byte();
      if (flag > 1) return invalid();
      return flag === 1;
    };
    case 'int': return input => input.int();
    case 'long': return input => input.long().toString();
    case 'float': return input => input.float(4);
    case 'double': return input => input.float(8);
    case 'string': return input => input.text();
    default: return invalid();
  }
}

async function inflate(block: Uint8Array, remaining: number): Promise<Uint8Array> {
  const stream = new Blob([block]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) return Buffer.concat(chunks, size);
    size += value.length;
    if (size > remaining) {
      await reader.cancel();
      throw new AvroReadLimit();
    }
    chunks.push(value);
  }
}

function decodeSnappy(compressed: Uint8Array, budget: { values: number }, remaining: number): Uint8Array {
  const input = new AvroInput(compressed, budget);
  const size = input.unsignedVarint();
  if (input.offset > 5 || size > 0xffffffffn) return invalid();
  if (size > BigInt(remaining)) throw new AvroReadLimit();
  const output = new Uint8Array(Number(size));
  let written = 0;
  while (input.remaining) {
    const tag = input.byte();
    const kind = tag & 3;
    const high = tag >> 2;
    if (kind === 0) {
      const length = (high < 60 ? high : input.littleEndian(high - 59)) + 1;
      if (length > output.length - written) return invalid();
      output.set(input.take(length), written);
      written += length;
    } else {
      const length = kind === 1 ? 4 + (high & 7) : high + 1;
      const offset = kind === 1 ? input.byte() + ((tag & 0xe0) << 3) : input.littleEndian(kind === 2 ? 2 : 4);
      if (offset === 0 || offset > written || length > output.length - written) return invalid();
      for (let index = 0; index < length; index++) {
        output[written] = output[written - offset];
        written++;
      }
    }
  }
  if (written !== output.length) return invalid();
  return output;
}

async function expand(codec: Codec, block: Uint8Array, remaining: number, budget: { values: number }): Promise<Uint8Array> {
  if (codec === 'null') return block;
  if (codec === 'deflate') return inflate(block, remaining);
  if (block.length < 5) return invalid();
  const data = decodeSnappy(block.subarray(0, block.length - 4), budget, remaining);
  const checksum = new DataView(block.buffer, block.byteOffset, block.length).getUint32(block.length - 4);
  if (crc32(data) !== checksum) return invalid();
  return data;
}

export async function decodeAvroDataset(datasetRid: string, fields: DatasetFieldSchema[], files: readonly { bytes: Uint8Array }[],
  rowLimit?: number,
): Promise<DatasetTable> {
  const columns = fields.map(field => ({ name: field.name!, type: datasetFileSqlType(field, datasetRid) }));
  const bad = () => new StoreError(500, 'INTERNAL', 'ReadTableError', { datasetRid, message: 'Avro data does not match the registered schema.' });
  const unsupported = () => new StoreError(400, 'INVALID_ARGUMENT', 'DatasetReadNotSupported', { datasetRid });
  if (!columns.length) throw unsupported();
  const limit = rowLimit ?? Number.MAX_SAFE_INTEGER;
  const budget = { values: maxDecodedValues };
  const rows: Record<string, unknown>[] = [];
  const schema: DatasetFieldSchema = { type: 'STRUCT', nullable: false, subSchemas: fields };
  let expanded = 0;
  try {
    for (const { bytes } of files) {
      if (rows.length === limit) break;
      const input = new AvroInput(bytes, budget);
      if (!equal(input.take(4), magic)) return invalid();
      const metadata = new Map(input.map(input => input.take(input.size())));
      const rawSchema = metadata.get('avro.schema');
      if (!rawSchema || rawSchema.length > maxSchemaBytes) return invalid();
      const rawCodec = metadata.get('avro.codec');
      const codec = rawCodec === undefined ? 'null' : utf8.decode(rawCodec);
      if (codec !== 'null' && codec !== 'deflate' && codec !== 'snappy') throw unsupported();
      const read = schemaReader(JSON.parse(utf8.decode(rawSchema)), schema, new Map());
      const sync = input.take(16);
      while (input.remaining && rows.length < limit) {
        const count = input.long();
        if (count <= 0n) return invalid();
        const compressed = input.take(input.size());
        if (!equal(input.take(16), sync)) return invalid();
        const wanted = limit - rows.length;
        const toRead = Number(count < BigInt(wanted) ? count : BigInt(wanted));
        if (toRead > datasetTableMaxRows - rows.length) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'ReadTableRowLimitExceeded', { datasetRid });
        }
        const block = await expand(codec, compressed, maxExpandedBytes - expanded, budget);
        expanded += block.length;
        if (expanded > maxExpandedBytes) throw unsupported();
        const records = new AvroInput(block, budget);
        for (let index = 0; index < toRead; index++) rows.push(read(records) as Record<string, unknown>);
        if (count === BigInt(toRead) && records.remaining) return invalid();
      }
    }
    return normalizeDatasetTables({ input: { columns, rows } }, datasetTableMaxRows, () => { throw bad(); }).input;
  } catch (error) {
    if (error instanceof StoreError) throw error;
    if (error instanceof AvroReadLimit) throw unsupported();
    throw bad();
  }
}
