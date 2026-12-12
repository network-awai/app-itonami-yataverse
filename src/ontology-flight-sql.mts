// Zero-dependency Apache Arrow IPC Stream encoder + decoder (spec-compliant FlatBuffers v5)
// and Palantir-compatible Arrow Flight SQL service handler + HTTP/2 / HTTP/1.1 loopback server.

import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { commonSqlType, mapOf, MAX_ARROW_NESTING, validStructFieldNames, type SqlArrowType } from './ontology-sql-types.mts';
import { isSqlTimestampType, parseSqlTimestamp, SqlTimestamp } from './ontology-sql-datetime.mts';
import { castDecimal, decimalType, SqlDecimal } from './ontology-sql-decimal.mts';
import { checkSqlMapKey, sqlMapEntries, type SqlMapKey } from './ontology-sql-map.mts';
import { stringifySqlJson } from './ontology-sql-int64.mts';
import { executeSql, SqlError } from './ontology-sql.mts';

export const ARROW_IPC_MIME = 'application/vnd.apache.arrow.stream';

const ARROW_CONTINUATION = -1; // 0xFFFFFFFF
const METADATA_VERSION_V5 = 4;

// Arrow MessageHeader union enum
const MSG_HEADER_SCHEMA = 1;
const MSG_HEADER_RECORD_BATCH = 3;

// Arrow Type union enum (Schema.fbs)
const ARROW_TYPE_NULL = 1;
const ARROW_TYPE_INT = 2;
const ARROW_TYPE_FLOATING_POINT = 3;
const ARROW_TYPE_BINARY = 4;
const ARROW_TYPE_UTF8 = 5;
const ARROW_TYPE_BOOL = 6;
const ARROW_TYPE_DECIMAL = 7;
const ARROW_TYPE_DATE = 8;
const ARROW_TYPE_TIMESTAMP = 10;
const ARROW_TYPE_LIST = 12;
const ARROW_TYPE_STRUCT = 13;
const ARROW_TYPE_UNION = 14;
const ARROW_TYPE_FIXED_SIZE_BINARY = 15;
const ARROW_TYPE_MAP = 17;
const ARROW_TYPE_LARGE_BINARY = 19;

const PRECISION_SINGLE = 1;
const PRECISION_DOUBLE = 2;
const TIME_UNIT_MICROSECOND = 2;
const TIME_UNIT_NANOSECOND = 3;
const timestampUnits = new Map([[0, 1_000_000n], [1, 1_000n], [2, 1n]]);
const MILLIS_PER_DAY = 86_400_000;
const integerBits = new Map([['Int8', 8], ['Int16', 16], ['Int32', 32], ['Int64', 64]]);
const fixedWidths = new Map([
  ['Int8', 1], ['Int16', 2], ['Int32', 4], ['Int64', 8],
  ['Decimal', 16], ['Float32', 4], ['Float64', 8], ['Date32', 4], ['TimestampMicrosecond', 8], ['TimestampMicrosecondNTZ', 8], ['TimestampNanosecond', 8],
]);

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function align8(n) {
  return (n + 7) & ~7;
}

// --- Minimal Spec-Compliant FlatBuffer Builder (little-endian, backward-growing) ---

class FlatBufferBuilder {
  constructor(initialSize = 1024) {
    this.buf = new Uint8Array(initialSize);
    this.view = new DataView(this.buf.buffer);
    this.space = initialSize;
    this.minalign = 1;
    this.vtable = null;
    this.objectStart = 0;
    this.vtables = [];
    this.vectorNumElems = 0;
  }

  offset() {
    return this.buf.length - this.space;
  }

  grow(needed) {
    const oldSize = this.buf.length;
    let newSize = oldSize * 2;
    while (newSize - oldSize < needed) newSize *= 2;
    const next = new Uint8Array(newSize);
    next.set(this.buf, newSize - oldSize);
    this.buf = next;
    this.view = new DataView(next.buffer);
    this.space += newSize - oldSize;
  }

  prep(size, additionalBytes) {
    if (size > this.minalign) this.minalign = size;
    const alignSize = (~(this.buf.length - this.space + additionalBytes) + 1) & (size - 1);
    const needed = alignSize + size + additionalBytes;
    if (this.space < needed) this.grow(needed);
    for (let i = 0; i < alignSize; i++) {
      this.buf[--this.space] = 0;
    }
  }

  writeInt8(v) {
    this.buf[--this.space] = v & 0xff;
  }

  writeInt16(v) {
    this.space -= 2;
    this.view.setInt16(this.space, v, true);
  }

  writeInt32(v) {
    this.space -= 4;
    this.view.setInt32(this.space, v, true);
  }

  writeBigInt64(v) {
    this.space -= 8;
    this.view.setBigInt64(this.space, BigInt(v), true);
  }

  addInt8(v) { this.prep(1, 0); this.writeInt8(v); }
  addInt16(v) { this.prep(2, 0); this.writeInt16(v); }
  addInt32(v) { this.prep(4, 0); this.writeInt32(v); }
  addBigInt64(v) { this.prep(8, 0); this.writeBigInt64(v); }

  addOffset(off) {
    this.prep(4, 0);
    this.writeInt32(this.offset() - off + 4);
  }

  createString(str) {
    const bytes = textEncoder.encode(str);
    this.addInt8(0); // null terminator
    this.startVector(1, bytes.length, 1);
    this.space -= bytes.length;
    this.buf.set(bytes, this.space);
    return this.endVector();
  }

  startVector(elemSize, numElems, alignment) {
    this.vectorNumElems = numElems;
    this.prep(4, elemSize * numElems);
    this.prep(alignment, elemSize * numElems);
  }

  endVector() {
    this.writeInt32(this.vectorNumElems);
    return this.offset();
  }

  createOffsetVector(offsets) {
    this.startVector(4, offsets.length, 4);
    for (let i = offsets.length - 1; i >= 0; i--) {
      this.addOffset(offsets[i]);
    }
    return this.endVector();
  }

  startObject(numFields) {
    this.vtable = new Int32Array(numFields);
    this.objectStart = this.offset();
  }

  slot(voffset) {
    this.vtable[voffset] = this.offset();
  }

  addFieldInt8(voffset, value, defaultVal = 0) {
    if (value !== defaultVal) { this.addInt8(value); this.slot(voffset); }
  }

  addFieldInt16(voffset, value, defaultVal = 0) {
    if (value !== defaultVal) { this.addInt16(value); this.slot(voffset); }
  }

  addFieldInt32(voffset, value, defaultVal = 0) {
    if (value !== defaultVal) { this.addInt32(value); this.slot(voffset); }
  }

  addFieldBigInt64(voffset, value, defaultVal = 0n) {
    const bv = BigInt(value);
    if (bv !== BigInt(defaultVal)) { this.addBigInt64(bv); this.slot(voffset); }
  }

  addFieldOffset(voffset, off) {
    if (off !== 0) { this.addOffset(off); this.slot(voffset); }
  }

  endObject() {
    this.addInt32(0); // placeholder for vtable soffset
    const objectloc = this.offset();
    let i = this.vtable.length - 1;
    while (i >= 0 && this.vtable[i] === 0) i -= 1;
    const trimmed = i + 1;
    for (let j = trimmed - 1; j >= 0; j--) {
      this.addInt16(this.vtable[j] !== 0 ? objectloc - this.vtable[j] : 0);
    }
    this.addInt16(objectloc - this.objectStart); // object size
    this.addInt16((trimmed + 2) * 2); // vtable size
    const vtableloc = this.offset();
    // Patch soffset at objectloc (signed offset = objectloc - vtableloc)
    const patchPos = this.buf.length - objectloc;
    this.view.setInt32(patchPos, vtableloc - objectloc, true);
    this.vtable = null;
    return objectloc;
  }

  finish(rootTable) {
    this.prep(this.minalign, 4);
    this.addOffset(rootTable);
    return this.buf.slice(this.space);
  }
}

// --- Minimal FlatBuffer Reader ---

class FlatBufferReader {
  constructor(bytes) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  rootTable() {
    return this.view.getInt32(0, true);
  }

  fieldOffset(tablePos, fieldIdx) {
    const vtablePos = tablePos - this.view.getInt32(tablePos, true);
    const vtableLen = this.view.getUint16(vtablePos, true);
    const voffsetPos = 4 + fieldIdx * 2;
    if (voffsetPos >= vtableLen) return 0;
    const rel = this.view.getUint16(vtablePos + voffsetPos, true);
    return rel === 0 ? 0 : tablePos + rel;
  }

  readInt8(tablePos, fieldIdx, def = 0) {
    const p = this.fieldOffset(tablePos, fieldIdx);
    return p ? this.view.getInt8(p) : def;
  }

  readUint8(tablePos, fieldIdx, def = 0) {
    const p = this.fieldOffset(tablePos, fieldIdx);
    return p ? this.view.getUint8(p) : def;
  }

  readInt16(tablePos, fieldIdx, def = 0) {
    const p = this.fieldOffset(tablePos, fieldIdx);
    return p ? this.view.getInt16(p, true) : def;
  }

  readInt32(tablePos, fieldIdx, def = 0) {
    const p = this.fieldOffset(tablePos, fieldIdx);
    return p ? this.view.getInt32(p, true) : def;
  }

  readBigInt64(tablePos, fieldIdx, def = 0n) {
    const p = this.fieldOffset(tablePos, fieldIdx);
    return p ? this.view.getBigInt64(p, true) : def;
  }

  readTable(tablePos, fieldIdx) {
    const p = this.fieldOffset(tablePos, fieldIdx);
    if (!p) return 0;
    return p + this.view.getInt32(p, true);
  }

  readString(tablePos, fieldIdx) {
    const p = this.fieldOffset(tablePos, fieldIdx);
    if (!p) return null;
    const strPos = p + this.view.getInt32(p, true);
    const len = this.view.getInt32(strPos, true);
    return textDecoder.decode(this.bytes.subarray(strPos + 4, strPos + 4 + len));
  }

  readVectorMeta(tablePos, fieldIdx) {
    const p = this.fieldOffset(tablePos, fieldIdx);
    if (!p) return { len: 0, start: 0 };
    const vecPos = p + this.view.getInt32(p, true);
    const len = this.view.getInt32(vecPos, true);
    return { len, start: vecPos + 4 };
  }

  readOffsetVector(tablePos, fieldIdx) {
    const { len, start } = this.readVectorMeta(tablePos, fieldIdx);
    const out = new Array(len);
    for (let i = 0; i < len; i++) {
      const elemPos = start + i * 4;
      out[i] = elemPos + this.view.getInt32(elemPos, true);
    }
    return out;
  }
}

// --- Arrow Schema Inference & IPC Encoding ---

function typedArrowField(name: string, type: SqlArrowType) {
  if (typeof type === 'string') return { name, type, nullable: true, metadata: {} };
  if (type.kind === 'Decimal') {
    return { name, type: 'Decimal', precision: type.precision, scale: type.scale, bitWidth: 128, nullable: true, metadata: {} };
  }
  if (type.kind === 'Map') {
    return { name, type: 'Map', nullable: true, metadata: {}, children: [
      { name: 'entries', type: 'Struct', nullable: false, metadata: {}, children: [
        { ...typedArrowField('key', type.key), nullable: false }, typedArrowField('value', type.value),
      ] },
    ] };
  }
  const children = type.kind === 'List' ? [typedArrowField('item', type.element)]
    : type.fields.map(field => typedArrowField(field.name, field.type));
  return { name, type: type.kind, nullable: true, metadata: {}, children };
}

function inferMapComponent(value: unknown, depth: number): SqlArrowType | undefined {
  if (depth > MAX_ARROW_NESTING) return undefined;
  if (value == null) return 'Null';
  if (typeof value === 'string') return 'Utf8';
  if (value instanceof Uint8Array) return 'Binary';
  if (typeof value === 'boolean') return 'Bool';
  if (typeof value === 'bigint') return 'Int64';
  if (value instanceof SqlDecimal) return value.type;
  if (value instanceof SqlTimestamp) return value.type;
  if (typeof value === 'number') return Number.isSafeInteger(value) ? 'Int64' : 'Float64';
  if (value instanceof Map) {
    let key: SqlArrowType | undefined = 'Null';
    let element: SqlArrowType | undefined = 'Null';
    for (const [k, v] of value) {
      key = commonSqlType(key, inferMapComponent(k, depth + 1));
      element = commonSqlType(element, inferMapComponent(v, depth + 1));
    }
    return mapOf(key, element);
  }
  if (Array.isArray(value)) {
    const element = value.reduce<SqlArrowType | undefined>((type, v) =>
      commonSqlType(type, inferMapComponent(v, depth + 1)), 'Null');
    return element === undefined ? undefined : { kind: 'List', element };
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    if (!validStructFieldNames(entries.map(([name]) => name))) return undefined;
    const fields = [];
    for (const [name, val] of entries) {
      const type = inferMapComponent(val, depth + 1);
      if (type === undefined) return undefined;
      fields.push({ name, type });
    }
    return { kind: 'Struct', fields };
  }
  return undefined;
}

export function inferArrowSchema(columns, rows, columnTypes = undefined) {
  const cols = Array.isArray(columns) && columns.length > 0
    ? columns
    : (rows.length > 0 ? Object.keys(rows[0]) : []);

  return cols.map((name) => {
    const declared = columnTypes?.get(name);
    if (declared) return typedArrowField(name, declared);
    let sawBool = false;
    let sawInt = false;
    let sawFloat = false;
    let sawString = false;
    let sawBinary = false;
    let sawComplex = false;
    let sawNull = false;
    let inferredComplex: SqlArrowType | undefined = 'Null';

    for (let i = 0; i < rows.length; i++) {
      const v = rows[i]?.[name];
      if (v === null || v === undefined) { sawNull = true; continue; }
      if (inferredComplex !== undefined) inferredComplex = v instanceof Map || v instanceof SqlDecimal || v instanceof SqlTimestamp
        ? commonSqlType(inferredComplex, inferMapComponent(v, 0)) : undefined;
      const t = typeof v;
      if (t === 'boolean') sawBool = true;
      else if (t === 'number') {
        if (Number.isSafeInteger(v)) sawInt = true;
        else sawFloat = true;
      } else if (t === 'bigint') {
        sawInt = true;
      } else if (t === 'string') {
        sawString = true;
      } else if (v instanceof Uint8Array) {
        sawBinary = true;
      } else {
        sawComplex = true;
      }
    }

    if (typeof inferredComplex === 'object') return typedArrowField(name, inferredComplex);
    const nonNullKinds = Number(sawBool) + Number(sawInt || sawFloat) + Number(sawString || sawComplex) + Number(sawBinary);
    if (nonNullKinds === 0) {
      return { name, type: 'Null', nullable: true, metadata: {} };
    }
    if (nonNullKinds > 1 || sawString || sawComplex) {
      return {
        name,
        type: 'Utf8',
        nullable: sawNull || true,
        metadata: sawComplex ? { 'yataverse:encoding': 'json' } : {},
      };
    }
    if (sawBool) return { name, type: 'Bool', nullable: true, metadata: {} };
    if (sawBinary) return { name, type: 'Binary', nullable: true, metadata: {} };
    if (sawFloat) return { name, type: 'Float64', nullable: true, metadata: {} };
    return { name, type: 'Int64', nullable: true, metadata: {} };
  });
}

function buildKeyValueVector(b, metadata) {
  const entries = metadata ? Object.entries(metadata) : [];
  if (entries.length === 0) return 0;
  const kvOffsets = entries.map(([k, v]) => {
    const ko = b.createString(String(k));
    const vo = b.createString(String(v));
    b.startObject(2);
    b.addFieldOffset(0, ko);
    b.addFieldOffset(1, vo);
    return b.endObject();
  });
  return b.createOffsetVector(kvOffsets);
}

function encodeSchemaMessageBytes(schemaFields) {
  const b = new FlatBufferBuilder(512);
  function writeField(f, depth = 0) {
    if (depth > MAX_ARROW_NESTING) throw new SqlError('sql-arrow-nesting-limit', 'Arrow schema nesting exceeds the supported limit');
    const nameOff = b.createString(f.name);
    let typeEnum = ARROW_TYPE_UTF8;
    let typeTableOff = 0;

    if (f.type === 'Null') {
      typeEnum = ARROW_TYPE_NULL;
      b.startObject(0);
      typeTableOff = b.endObject();
    } else if (integerBits.has(f.type)) {
      typeEnum = ARROW_TYPE_INT;
      b.startObject(2);
      b.addFieldInt32(0, integerBits.get(f.type), 0);
      b.addFieldInt8(1, 1, 0); // is_signed = true
      typeTableOff = b.endObject();
    } else if (f.type === 'Float64' || f.type === 'Float32') {
      typeEnum = ARROW_TYPE_FLOATING_POINT;
      b.startObject(1);
      b.addFieldInt16(0, f.type === 'Float32' ? PRECISION_SINGLE : PRECISION_DOUBLE, 0);
      typeTableOff = b.endObject();
    } else if (f.type === 'Decimal') {
      if (!decimalType(f.precision, f.scale) || (f.bitWidth ?? 128) !== 128) throw new Error('Unsupported Arrow Decimal type');
      typeEnum = ARROW_TYPE_DECIMAL;
      b.startObject(3);
      b.addFieldInt32(0, f.precision, 0);
      b.addFieldInt32(1, f.scale, 0);
      // Arrow defaults bitWidth to 128.
      typeTableOff = b.endObject();
    } else if (f.type === 'Date32') {
      typeEnum = ARROW_TYPE_DATE;
      b.startObject(1);
      b.addFieldInt16(0, 0, 1); // DateUnit.DAY, whose default is MILLISECOND
      typeTableOff = b.endObject();
    } else if (f.type === 'DenseUnion') {
      const count = f.children?.length ?? 0;
      if (!count || count > 128) throw new Error('Invalid Arrow dense union children');
      typeEnum = ARROW_TYPE_UNION;
      b.startVector(4, count, 4);
      for (let id = count - 1; id >= 0; id--) b.addInt32(id);
      const typeIds = b.endVector();
      b.startObject(2);
      b.addFieldInt16(0, 1, 0); // UnionMode.Dense
      b.addFieldOffset(1, typeIds);
      typeTableOff = b.endObject();
    } else if (f.type === 'TimestampNanosecond' || isSqlTimestampType(f.type)) {
      typeEnum = ARROW_TYPE_TIMESTAMP;
      const timezone = f.type === 'TimestampMicrosecondNTZ' ? null : b.createString('UTC');
      b.startObject(2);
      b.addFieldInt16(0, f.type === 'TimestampNanosecond' ? TIME_UNIT_NANOSECOND : TIME_UNIT_MICROSECOND, 0);
      if (timezone !== null) b.addFieldOffset(1, timezone);
      typeTableOff = b.endObject();
    } else if (f.type === 'List') {
      typeEnum = ARROW_TYPE_LIST;
      b.startObject(0);
      typeTableOff = b.endObject();
    } else if (f.type === 'Map') {
      typeEnum = ARROW_TYPE_MAP;
      b.startObject(1); // keysSorted defaults to false.
      typeTableOff = b.endObject();
    } else if (f.type === 'Struct') {
      typeEnum = ARROW_TYPE_STRUCT;
      b.startObject(0);
      typeTableOff = b.endObject();
    } else if (f.type === 'Bool') {
      typeEnum = ARROW_TYPE_BOOL;
      b.startObject(0);
      typeTableOff = b.endObject();
    } else {
      typeEnum = f.type === 'Binary' ? ARROW_TYPE_BINARY : ARROW_TYPE_UTF8;
      b.startObject(0);
      typeTableOff = b.endObject();
    }

    if (f.type === 'List' && f.children?.length !== 1) throw new Error('Arrow List requires exactly one child field');
    if (f.type === 'Map') mapFields(f.children);
    const children = (f.type === 'List' || f.type === 'Struct' || f.type === 'Map' || f.type === 'DenseUnion')
      ? (f.children ?? []).map(child => writeField(child, depth + 1)) : [];
    const childrenOff = b.createOffsetVector(children);
    const metaOff = buildKeyValueVector(b, f.metadata);

    b.startObject(7);
    b.addFieldOffset(0, nameOff);
    b.addFieldInt8(1, f.nullable === false ? 0 : 1, 0);
    b.addFieldInt8(2, typeEnum, 0);
    b.addFieldOffset(3, typeTableOff);
    b.addFieldOffset(5, childrenOff);
    if (metaOff) b.addFieldOffset(6, metaOff);
    return b.endObject();
  }

  const fieldsVec = b.createOffsetVector(schemaFields.map(f => writeField(f)));
  b.startObject(4);
  b.addFieldInt16(0, 0, 0); // Endianness.Little
  b.addFieldOffset(1, fieldsVec);
  const schemaOff = b.endObject();

  b.startObject(5);
  b.addFieldInt16(0, METADATA_VERSION_V5, 0);
  b.addFieldInt8(1, MSG_HEADER_SCHEMA, 0);
  b.addFieldOffset(2, schemaOff);
  b.addFieldBigInt64(3, 0n, 0n);
  const msgOff = b.endObject();

  return b.finish(msgOff);
}

function mapFields(children) {
  const entries = children?.[0];
  const [key, value] = entries?.children ?? [];
  if (children?.length !== 1 || entries.type !== 'Struct' || entries.nullable !== false
      || entries.children?.length !== 2 || key.nullable !== false || key.name === value.name) {
    throw new Error('Arrow Map requires a non-null entries struct with distinct key/value fields and a non-null key field');
  }
  return { entries, key, value };
}

function checkedInteger(value, bits) {
  const invalid = () => new SqlError('sql-arrow-value-out-of-range', `result value cannot be encoded as Int${bits}`);
  let integer;
  if (typeof value === 'bigint') integer = value;
  else if (typeof value === 'number' && Number.isSafeInteger(value)) integer = BigInt(value);
  else if (typeof value === 'string' && /^[+-]?\d{1,19}$/.test(value)) integer = BigInt(value);
  else throw invalid();
  const boundary = 1n << BigInt(bits - 1);
  if (integer < -boundary || integer >= boundary) throw invalid();
  return integer;
}

function writeFixedValue(view, offset, field, value) {
  const { type } = field;
  if (type === 'Decimal') {
    const decimal = castDecimal(value, decimalType(field.precision, field.scale)!);
    if (!decimal) throw new SqlError('sql-arrow-value-out-of-range', 'result value cannot be encoded as Decimal128');
    view.setBigUint64(offset, BigInt.asUintN(64, decimal.coefficient), true);
    view.setBigInt64(offset + 8, decimal.coefficient >> 64n, true);
    return;
  }
  if (type === 'TimestampNanosecond') {
    view.setBigInt64(offset, checkedInteger(value, 64), true);
    return;
  }
  const bits = integerBits.get(type);
  if (bits) {
    const integer = checkedInteger(value, bits);
    if (bits === 8) view.setInt8(offset, Number(integer));
    else if (bits === 16) view.setInt16(offset, Number(integer), true);
    else if (bits === 32) view.setInt32(offset, Number(integer), true);
    else view.setBigInt64(offset, integer, true);
    return;
  }
  if (type === 'Date32') {
    const days = typeof value === 'string' && /^(?:\d{4}|[+-]\d{6})-\d{2}-\d{2}$/.test(value)
      ? Date.parse(value) / MILLIS_PER_DAY : Number.NaN;
    if (!Number.isInteger(days) || new Date(days * MILLIS_PER_DAY).toISOString().split('T', 1)[0] !== value) {
      throw new SqlError('sql-arrow-invalid-date', 'result value is not a valid ISO date');
    }
    view.setInt32(offset, days, true);
    return;
  }
  if (isSqlTimestampType(type)) {
    const timestamp = parseSqlTimestamp(value, type);
    if (!timestamp) throw new SqlError('sql-arrow-invalid-timestamp', 'result value is not a timestamp');
    view.setBigInt64(offset, timestamp.microsSinceEpoch, true);
    return;
  }
  const float = typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : Number.NaN;
  if (!Number.isFinite(float) || (type === 'Float32' && !Number.isFinite(Math.fround(float)))) {
    throw new SqlError('sql-arrow-value-out-of-range', `result value cannot be encoded as ${type}`);
  }
  if (type === 'Float32') view.setFloat32(offset, float, true);
  else view.setFloat64(offset, float, true);
}

function readFixedValue(view, offset, field) {
  switch (field.type) {
    case 'Decimal': {
      const coefficient = (view.getBigInt64(offset + 8, true) << 64n) | view.getBigUint64(offset, true);
      return new SqlDecimal(coefficient, decimalType(field.precision, field.scale)!).toString();
    }
    case 'Int8': return view.getInt8(offset);
    case 'Int16': return view.getInt16(offset, true);
    case 'Int32': return view.getInt32(offset, true);
    case 'Int64': {
      const integer = view.getBigInt64(offset, true);
      return integer >= BigInt(Number.MIN_SAFE_INTEGER) && integer <= BigInt(Number.MAX_SAFE_INTEGER)
        ? Number(integer) : integer.toString();
    }
    case 'Float32': return view.getFloat32(offset, true);
    case 'Float64': return view.getFloat64(offset, true);
    case 'Date32': return new Date(view.getInt32(offset, true) * MILLIS_PER_DAY).toISOString().split('T', 1)[0];
    case 'TimestampMicrosecond':
    case 'TimestampMicrosecondNTZ': {
      const raw = view.getBigInt64(offset, true);
      const unit = field.timestampUnit ?? TIME_UNIT_MICROSECOND;
      if (unit === 3 && raw % 1_000n !== 0n) throw new Error('Arrow timestamp cannot be represented in microseconds');
      const micros = unit === 3 ? raw / 1_000n : raw * timestampUnits.get(unit);
      const remainder = (micros % 1_000_000n + 1_000_000n) % 1_000_000n;
      const second = new Date(Number((micros - remainder) / 1_000n)).toISOString();
      const digits = remainder.toString().padStart(6, '0');
      const suffix = field.type === 'TimestampMicrosecondNTZ' ? '' : 'Z';
      return `${second.slice(0, -4)}${digits.endsWith('000') ? digits.slice(0, 3) : digits}${suffix}`;
    }
  }
}

function encodeRecordBatchMessage(schemaFields, rows) {
  const rowCount = rows.length;
  const fieldNodes = [];
  const buffers = []; // { offset, length, bytes }
  let bodyOffset = 0;

  const pushBuffer = (bytes) => {
    const offset = bodyOffset;
    const length = bytes.byteLength;
    buffers.push({ offset, length, bytes });
    bodyOffset += align8(length);
  };

  function writeColumn(field, length, get) {
    if (field.type === 'Null') {
      fieldNodes.push({ length, nullCount: length });
      return;
    }

    // IPC V5 unions have type IDs and offsets instead of a parent validity bitmap.
    if (field.type === 'DenseUnion') {
      const children: unknown[][] = field.children.map(() => []);
      const ids = new Uint8Array(length);
      const offsets = new Uint8Array(length * 4);
      const view = new DataView(offsets.buffer);
      for (let i = 0; i < length; i++) {
        const entry = get(i);
        const id = entry?.typeId;
        if (!Number.isInteger(id) || id < 0 || id >= children.length || entry.value == null) {
          throw new Error('Invalid non-null Arrow union value');
        }
        ids[i] = id;
        view.setInt32(i * 4, children[id].length, true);
        children[id].push(entry.value);
      }
      fieldNodes.push({ length, nullCount: 0 });
      pushBuffer(ids);
      pushBuffer(offsets);
      children.forEach((values, i) => writeColumn(field.children[i], values.length, j => values[j]));
      return;
    }
    const validity = new Uint8Array(Math.ceil(length / 8));
    let nullCount = 0;
    for (let i = 0; i < length; i++) {
      if (get(i) == null) nullCount += 1;
      else validity[i >>> 3] |= 1 << (i & 7);
    }
    fieldNodes.push({ length, nullCount });
    pushBuffer(validity);

    const width = fixedWidths.get(field.type);
    if (width) {
      const data = new Uint8Array(length * width);
      const view = new DataView(data.buffer);
      for (let i = 0; i < length; i++) {
        const value = get(i);
        if (value != null) writeFixedValue(view, i * width, field, value);
      }
      pushBuffer(data);
    } else if (field.type === 'Bool') {
      const data = new Uint8Array(Math.ceil(length / 8));
      for (let i = 0; i < length; i++) {
        const value = get(i);
        if (value == null) continue;
        if (typeof value !== 'boolean') throw new SqlError('sql-arrow-invalid-boolean', 'result value is not a boolean');
        if (value) data[i >>> 3] |= 1 << (i & 7);
      }
      pushBuffer(data);
    } else if (field.type === 'List' || field.type === 'Map') {
      const offsets = new Uint8Array((length + 1) * 4);
      const view = new DataView(offsets.buffer);
      const elements = [];
      const map = field.type === 'Map' ? mapFields(field.children) : undefined;
      const timestamp = isSqlTimestampType(map?.key.type) ? new DataView(new ArrayBuffer(8)) : undefined;
      for (let i = 0; i < length; i++) {
        const value = get(i);
        if (value != null && map) {
          const keys = new Set<SqlMapKey>();
          for (const [key, val] of sqlMapEntries(value, SqlError)) {
            checkSqlMapKey(key, map.key.type, SqlError);
            const bits = integerBits.get(map.key.type);
            let canonical = bits ? checkedInteger(key, bits) : map.key.type === 'Float32' ? Math.fround(Number(key)) : key;
            if (timestamp) {
              writeFixedValue(timestamp, 0, map.key, key);
              canonical = timestamp.getBigInt64(0, true);
            }
            if (keys.has(canonical)) throw new SqlError('sql-duplicate-map-key', 'Map keys must be unique in the Arrow type');
            keys.add(canonical);
            if (elements.length >= 0x7fffffff) throw new SqlError('output-size-exceeded', 'Arrow Map offsets exceed the signed 32-bit limit');
            elements.push({ [map.key.name]: key, [map.value.name]: val ?? null });
          }
        } else if (value != null) {
          if (!Array.isArray(value)) throw new SqlError('sql-arrow-invalid-list', 'result value is not an array');
          if (elements.length + value.length > 0x7fffffff) {
            throw new SqlError('output-size-exceeded', 'Arrow List offsets exceed the signed 32-bit limit');
          }
          for (const element of value) elements.push(element);
        }
        view.setInt32((i + 1) * 4, elements.length, true);
      }
      pushBuffer(offsets);
      writeColumn(field.children[0], elements.length, i => elements[i]);
    } else if (field.type === 'Struct') {
      for (let i = 0; i < length; i++) {
        const value = get(i);
        if (value != null && (typeof value !== 'object' || Array.isArray(value))) {
          throw new SqlError('sql-arrow-invalid-struct', 'result value is not a struct object');
        }
      }
      for (const child of field.children ?? []) {
        writeColumn(child, length, i => {
          const value = get(i);
          return value != null && Object.hasOwn(value, child.name) ? value[child.name] : null;
        });
      }
    } else {
      const offsets = new Uint8Array((length + 1) * 4);
      const view = new DataView(offsets.buffer);
      const parts = new Array(length);
      let bytes = 0;
      const json = field.metadata?.['yataverse:encoding'] === 'json';
      for (let i = 0; i < length; i++) {
        const value = get(i);
        if (value != null) {
          if (field.type === 'Binary' && !(value instanceof Uint8Array)) {
            throw new SqlError('sql-arrow-invalid-binary', 'result value is not a byte sequence');
          }
          const encoded = field.type === 'Binary' ? value
            : textEncoder.encode(json || typeof value === 'object' ? stringifySqlJson(value) : String(value));
          parts[i] = encoded;
          bytes += encoded.byteLength;
          if (bytes > 0x7fffffff) {
            throw new SqlError('output-size-exceeded', 'Arrow variable-width offsets exceed the signed 32-bit limit');
          }
        }
        view.setInt32((i + 1) * 4, bytes, true);
      }
      const data = new Uint8Array(bytes);
      let offset = 0;
      for (const part of parts) {
        if (!part) continue;
        data.set(part, offset);
        offset += part.byteLength;
      }
      pushBuffer(offsets);
      pushBuffer(data);
    }
  }

  for (const field of schemaFields) writeColumn(field, rowCount, i => rows[i]?.[field.name]);

  // Build RecordBatch FlatBuffer
  const b = new FlatBufferBuilder(512);

  // FieldNode vector (struct { length: int64, null_count: int64 }, 16 bytes each)
  b.startVector(16, fieldNodes.length, 8);
  for (let i = fieldNodes.length - 1; i >= 0; i--) {
    b.prep(8, 16);
    b.writeBigInt64(fieldNodes[i].nullCount);
    b.writeBigInt64(fieldNodes[i].length);
  }
  const nodesVec = b.endVector();

  // Buffer vector (struct { offset: int64, length: int64 }, 16 bytes each)
  b.startVector(16, buffers.length, 8);
  for (let i = buffers.length - 1; i >= 0; i--) {
    b.prep(8, 16);
    b.writeBigInt64(buffers[i].length);
    b.writeBigInt64(buffers[i].offset);
  }
  const buffersVec = b.endVector();

  b.startObject(4);
  b.addFieldBigInt64(0, BigInt(rowCount), 0n);
  b.addFieldOffset(1, nodesVec);
  b.addFieldOffset(2, buffersVec);
  const rbOff = b.endObject();

  b.startObject(5);
  b.addFieldInt16(0, METADATA_VERSION_V5, 0);
  b.addFieldInt8(1, MSG_HEADER_RECORD_BATCH, 0);
  b.addFieldOffset(2, rbOff);
  b.addFieldBigInt64(3, BigInt(bodyOffset), 0n);
  const msgOff = b.endObject();

  const metaBytes = b.finish(msgOff);
  const body = new Uint8Array(bodyOffset);
  for (let i = 0; i < buffers.length; i++) {
    body.set(buffers[i].bytes, buffers[i].offset);
  }

  return { metaBytes, body };
}

function frameIpcMessage(metaBytes, bodyBytes = null) {
  const paddedMetaLen = align8(metaBytes.byteLength);
  const bodyLen = bodyBytes ? bodyBytes.byteLength : 0;
  const frame = new Uint8Array(8 + paddedMetaLen + bodyLen);
  const dv = new DataView(frame.buffer);
  dv.setInt32(0, ARROW_CONTINUATION, true);
  dv.setInt32(4, paddedMetaLen, true);
  frame.set(metaBytes, 8);
  if (bodyBytes && bodyLen > 0) frame.set(bodyBytes, 8 + paddedMetaLen);
  return frame;
}

/** Emit a schema, one IPC frame per batch, and EOS without retaining earlier batches. */
export function* arrowIpcFrames(schemaFields: readonly object[], batches: Iterable<readonly object[]>) {
  yield frameIpcMessage(encodeSchemaMessageBytes(schemaFields));
  for (const rows of batches) {
    const { metaBytes, body } = encodeRecordBatchMessage(schemaFields, rows);
    yield frameIpcMessage(metaBytes, body);
  }
  const eos = new Uint8Array(8);
  new DataView(eos.buffer).setInt32(0, ARROW_CONTINUATION, true);
  yield eos;
}

/** Encode a complete Apache Arrow IPC stream. Empty results still carry a batch. */
export function encodeArrowIpcStream({ columns = [], rows = [], schema = null, columnTypes = undefined, batchSize = 4096 } = {}) {
  const schemaFields = schema ?? inferArrowSchema(columns, rows, columnTypes);
  function* batches() {
    if (rows.length === 0) yield [];
    for (let start = 0; start < rows.length; start += batchSize) yield rows.slice(start, start + batchSize);
  }
  const frames = Array.from(arrowIpcFrames(schemaFields, batches()));

  let total = 0;
  for (const f of frames) total += f.byteLength;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const f of frames) {
    out.set(f, pos);
    pos += f.byteLength;
  }
  return out;
}

/**
 * Decode an Apache Arrow IPC Stream (`Uint8Array`) back into `{ schema, columns, rows, rowCount, batches }`.
 */
export function decodeArrowIpcStream(bytes, { parseJsonComplex = true, strictTypes = false, maxRows = Number.MAX_SAFE_INTEGER } = {}) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let pos = 0;
  let schema = null;
  const allRows = [];
  let batches = 0;

  while (pos + 8 <= buf.byteLength) {
    const continuation = dv.getInt32(pos, true);
    let metaLen;
    if (continuation === ARROW_CONTINUATION) {
      metaLen = dv.getInt32(pos + 4, true);
      pos += 8;
    } else {
      // Legacy IPC v4 without continuation prefix
      metaLen = continuation;
      pos += 4;
    }
    if (metaLen === 0) break; // EOS
    if (metaLen < 0 || pos + metaLen > buf.byteLength) {
      throw new Error(`Invalid Arrow IPC metadata length ${metaLen} at offset ${pos}`);
    }

    const metaSlice = buf.subarray(pos, pos + metaLen);
    pos += metaLen;

    const r = new FlatBufferReader(metaSlice);
    const msgPos = r.rootTable();
    const headerType = r.readUint8(msgPos, 1, 0);
    const headerPos = r.readTable(msgPos, 2);
    const bodyLength = Number(r.readBigInt64(msgPos, 3, 0n));

    if (bodyLength < 0 || pos + bodyLength > buf.byteLength) {
      throw new Error(`Invalid Arrow IPC body length ${bodyLength} at offset ${pos}`);
    }
    const bodySlice = buf.subarray(pos, pos + bodyLength);
    pos += bodyLength;

    if (headerType === MSG_HEADER_SCHEMA) {
      const fieldPositions = r.readOffsetVector(headerPos, 1);
      function readField(fp, depth = 0) {
        if (depth > MAX_ARROW_NESTING) throw new Error('Arrow schema nesting exceeds the supported limit');
        const name = r.readString(fp, 0) ?? '';
        const nullable = r.readUint8(fp, 1, 0) !== 0;
        const typeEnum = r.readUint8(fp, 2, 0);
        const typePos = r.readTable(fp, 3);
        let type = 'Utf8';
        let decimal;
        let timestamp;
        let binary;
        if (typeEnum === ARROW_TYPE_NULL) type = 'Null';
        else if (typeEnum === ARROW_TYPE_INT) {
          const bits = typePos ? r.readInt32(typePos, 0, 64) : 64;
          type = `Int${bits}`;
          if (!integerBits.has(type) || !r.readUint8(typePos, 1, 0)) throw new Error('Unsupported Arrow integer type');
        } else if (typeEnum === ARROW_TYPE_FLOATING_POINT) {
          const precision = r.readInt16(typePos, 0, 0);
          if (precision !== PRECISION_SINGLE && precision !== PRECISION_DOUBLE) throw new Error('Unsupported Arrow float precision');
          type = precision === PRECISION_SINGLE ? 'Float32' : 'Float64';
        } else if (typeEnum === ARROW_TYPE_DECIMAL) {
          const precision = r.readInt32(typePos, 0, 0);
          const scale = r.readInt32(typePos, 1, 0);
          const bitWidth = r.readInt32(typePos, 2, 128);
          if (bitWidth !== 128 || !decimalType(precision, scale)) throw new Error('Unsupported Arrow Decimal type');
          type = 'Decimal';
          decimal = { precision, scale, bitWidth };
        } else if (typeEnum === ARROW_TYPE_DATE) {
          if (r.readInt16(typePos, 0, 1) !== 0) throw new Error('Unsupported Arrow date unit');
          type = 'Date32';
        } else if (typeEnum === ARROW_TYPE_TIMESTAMP) {
          const unit = r.readInt16(typePos, 0, 0);
          if (!timestampUnits.has(unit) && unit !== 3) throw new Error('Unsupported Arrow timestamp unit');
          if (unit !== TIME_UNIT_MICROSECOND) timestamp = { timestampUnit: unit };
          type = r.readString(typePos, 1) ? 'TimestampMicrosecond' : 'TimestampMicrosecondNTZ';
        } else if (typeEnum === ARROW_TYPE_LIST) {
          type = 'List';
        } else if (typeEnum === ARROW_TYPE_MAP) {
          type = 'Map';
        } else if (typeEnum === ARROW_TYPE_STRUCT) {
          type = 'Struct';
        } else if (typeEnum === ARROW_TYPE_BOOL) {
          type = 'Bool';
        } else if (typeEnum === ARROW_TYPE_BINARY || typeEnum === ARROW_TYPE_LARGE_BINARY) {
          type = 'Binary';
          if (typeEnum === ARROW_TYPE_LARGE_BINARY) binary = { largeBinaryOffsets: true };
        } else if (typeEnum === ARROW_TYPE_FIXED_SIZE_BINARY) {
          type = 'Binary';
          const fixedBinaryWidth = r.readInt32(typePos, 0, 0);
          if (fixedBinaryWidth < 0) throw new Error('Invalid Arrow fixed-size binary width');
          binary = { fixedBinaryWidth };
        } else if (typeEnum === ARROW_TYPE_UTF8) {
          type = 'Utf8';
        } else if (strictTypes) {
          throw new Error('Unsupported Arrow field type');
        }
        const kvPositions = r.readOffsetVector(fp, 6);
        const metadata = {};
        for (const kvp of kvPositions) {
          const k = r.readString(kvp, 0);
          const v = r.readString(kvp, 1);
          if (k !== null) metadata[k] = v ?? '';
        }
        if (type === 'List' || type === 'Struct' || type === 'Map') {
          const children = r.readOffsetVector(fp, 5);
          if (type === 'List' && children.length !== 1) throw new Error('Arrow List requires exactly one child field');
          const fields = children.map(child => readField(child, depth + 1));
          if (type === 'Map') mapFields(fields);
          return { name, type, nullable, metadata, children: fields };
        }
        return { name, type, nullable, metadata, ...decimal, ...timestamp, ...binary };
      }
      schema = fieldPositions.map(fp => readField(fp));
    } else if (headerType === MSG_HEADER_RECORD_BATCH) {
      if (!schema) throw new Error('Arrow IPC RecordBatch arrived before Schema');
      batches += 1;
      const rowCount = Number(r.readBigInt64(headerPos, 0, 0n));
      if (!Number.isSafeInteger(rowCount) || rowCount < 0 || allRows.length + rowCount > maxRows) {
        throw new Error('Arrow IPC row count exceeds the supported limit');
      }
      const bufMeta = r.readVectorMeta(headerPos, 2);
      const bufDescs = new Array(bufMeta.len);
      for (let i = 0; i < bufMeta.len; i++) {
        const off = bufMeta.start + i * 16;
        bufDescs[i] = {
          offset: Number(r.view.getBigInt64(off, true)),
          length: Number(r.view.getBigInt64(off + 8, true)),
        };
      }

      const nodeMeta = r.readVectorMeta(headerPos, 1);
      let nodeIdx = 0;
      let bufIdx = 0;
      const nextBuffer = () => {
        const desc = bufDescs[bufIdx++];
        if (!desc || desc.offset < 0 || desc.length < 0 || desc.offset + desc.length > bodySlice.byteLength) {
          throw new Error('Invalid Arrow column buffer');
        }
        return bodySlice.subarray(desc.offset, desc.offset + desc.length);
      };
      const nextView = () => {
        const bytes = nextBuffer();
        return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      };

      function readColumn(field, expectedLength = undefined) {
        if (nodeIdx >= nodeMeta.len) throw new Error('Missing Arrow field node');
        const count = Number(r.view.getBigInt64(nodeMeta.start + 16 * nodeIdx++, true));
        if (!Number.isSafeInteger(count) || count < 0 || (expectedLength !== undefined && count !== expectedLength)) {
          throw new Error('Invalid Arrow field length');
        }
        if (field.type === 'Null') return { count, get: () => null };
        const validity = nextBuffer();
        const valid = i => !validity.length || (validity[i >>> 3] & (1 << (i & 7))) !== 0;

        const width = fixedWidths.get(field.type);
        if (width) {
          const values = nextView();
          return { count, get: i => valid(i) ? readFixedValue(values, i * width, field) : null };
        }
        if (field.type === 'Bool') {
          const bytes = nextBuffer();
          return { count, get: i => valid(i) ? (bytes[i >>> 3] & (1 << (i & 7))) !== 0 : null };
        }
        if (field.type === 'Struct') {
          const children = field.children.map(child => readColumn(child, count));
          return { count, get: i => valid(i)
            ? Object.fromEntries(field.children.map((child, j) => [child.name, children[j].get(i)]))
            : null };
        }
        if (field.fixedBinaryWidth !== undefined) {
          const bytes = nextBuffer();
          const width = field.fixedBinaryWidth;
          if (count * width > bytes.byteLength) throw new Error('Invalid Arrow fixed-size binary buffer');
          return { count, get: i => valid(i) ? Uint8Array.from(bytes.subarray(i * width, (i + 1) * width)) : null };
        }
        const offsets = nextView();
        if (field.type === 'List' || field.type === 'Map') {
          const child = readColumn(field.children[0]);
          const map = field.type === 'Map' ? mapFields(field.children) : undefined;
          let previous = offsets.getInt32(0, true);
          if (previous < 0 || previous > child.count) throw new Error('Invalid Arrow List offset');
          for (let i = 1; i <= count; i++) {
            const offset = offsets.getInt32(i * 4, true);
            if (offset < previous || offset > child.count) throw new Error('Invalid Arrow List offset');
            previous = offset;
          }
          return { count, get: i => {
            if (!valid(i)) return null;
            const start = offsets.getInt32(i * 4, true);
            const end = offsets.getInt32((i + 1) * 4, true);
            if (!map) return Array.from({ length: end - start }, (_, j) => child.get(start + j));
            const result = new Map();
            for (let j = start; j < end; j++) {
              const entry = child.get(j);
              const key = entry?.[map.key.name];
              if (key == null || result.has(key)) throw new Error('Invalid Arrow Map key');
              result.set(key, entry[map.value.name]);
            }
            return result;
          } };
        }
        const bytes = nextBuffer();
        if (field.type === 'Binary') {
          const offsetWidth = field.largeBinaryOffsets ? 8 : 4;
          if ((count + 1) * offsetWidth > offsets.byteLength) throw new Error('Invalid Arrow Binary offset buffer');
          const at = i => field.largeBinaryOffsets ? Number(offsets.getBigInt64(i * 8, true)) : offsets.getInt32(i * 4, true);
          let previous = 0;
          for (let i = 0; i <= count; i++) {
            const offset = at(i);
            if (offset < previous || offset > bytes.byteLength) throw new Error('Invalid Arrow Binary offset');
            previous = offset;
          }
          return { count, get: i => valid(i) ? Uint8Array.from(bytes.subarray(at(i), at(i + 1))) : null };
        }
        const isJson = parseJsonComplex && field.metadata?.['yataverse:encoding'] === 'json';
        return { count, get: i => {
          if (!valid(i)) return null;
          const start = offsets.getInt32(i * 4, true);
          const end = offsets.getInt32((i + 1) * 4, true);
          const str = textDecoder.decode(bytes.subarray(start, end));
          if (isJson) {
            try { return JSON.parse(str); } catch { return str; }
          }
          return str;
        } };
      }

      const columns = schema.map(field => readColumn(field, rowCount));
      for (let i = 0; i < rowCount; i++) {
        allRows.push(Object.fromEntries(schema.map((field, j) => [field.name, columns[j].get(i)])));
      }
    }
  }

  return {
    schema: schema ?? [],
    columns: (schema ?? []).map((f) => f.name),
    rows: allRows,
    rowCount: allRows.length,
    batches,
  };
}

// --- Arrow Flight SQL Service Handler & Loopback HTTP/2 + HTTP/1.1 Server ---

const MAX_FLIGHT_TICKETS = 256;

export function createFlightSqlService({
  resolveSnapshot,
  verifyToken = null,
  token = null,
  dialect = 'palantir',
  sqlLimits = {},
} = {}) {
  if (typeof resolveSnapshot !== 'function') {
    throw new Error('createFlightSqlService requires resolveSnapshot(req) function');
  }
  const expectedDigest = token ? createHash('sha256').update(token).digest() : null;
  const tickets = new Map();

  const checkAuth = async (authorization) => {
    if (typeof verifyToken === 'function') {
      const ok = await verifyToken(authorization);
      if (!ok) return false;
      return true;
    }
    if (!expectedDigest) return true;
    if (typeof authorization !== 'string') return false;
    const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
    if (!match) return false;
    const presented = createHash('sha256').update(match[1]).digest();
    return timingSafeEqual(expectedDigest, presented);
  };

  const storeTicket = (entry) => {
    while (tickets.size >= MAX_FLIGHT_TICKETS) {
      const oldest = tickets.keys().next().value;
      if (oldest === undefined) break;
      tickets.delete(oldest);
    }
    const id = randomUUID();
    tickets.set(id, { ...entry, createdAt: Date.now() });
    return id;
  };

  const handleRequest = async (req) => {
    const authed = await checkAuth(req.authorization ?? req.headers?.authorization);
    if (!authed) {
      return { status: 401, contentType: 'application/json', body: { errorCode: 'UNAUTHORIZED', errorName: 'Unauthenticated' } };
    }

    const action = req.action;
    if (action === 'GetFlightInfo' || action === 'GetSchema') {
      const cmd = req.command ?? req.body ?? {};
      const cmdType = cmd.type ?? 'CommandStatementQuery';

      if (cmdType === 'CommandGetTables') {
        const snapshot = await resolveSnapshot(req);
        const seen = new Set();
        const catalogRows = [];
        for (const tbl of snapshot.tables.values()) {
          if (seen.has(tbl)) continue;
          seen.add(tbl);
          catalogRows.push({
            table_name: tbl.name,
            table_rid: tbl.rid ?? null,
            table_type: tbl.tableKind ?? 'ontology',
            ontology_kind: tbl.ontologyKind ?? null,
          });
        }
        const columns = ['table_name', 'table_rid', 'table_type', 'ontology_kind'];
        const schema = inferArrowSchema(columns, catalogRows);
        const ipcBytes = encodeArrowIpcStream({ columns, rows: catalogRows, schema });
        const schemaBytes = encodeSchemaMessageBytes(schema);
        const ticketId = storeTicket({ ipcBytes, columns, rowCount: catalogRows.length, basisCid: snapshot.basisCid });
        return {
          status: 200,
          contentType: 'application/json',
          body: {
            schema: Buffer.from(schemaBytes).toString('base64'),
            schemaFields: schema,
            flightDescriptor: { type: 'CMD', cmd: cmdType },
            endpoint: [{ ticket: { ticket: ticketId }, location: req.location ? [{ uri: req.location }] : [] }],
            totalRecords: catalogRows.length,
            totalBytes: ipcBytes.byteLength,
            basisCid: snapshot.basisCid,
          },
        };
      }

      const query = cmd.query;
      if (typeof query !== 'string' || !query.trim()) {
        return { status: 400, contentType: 'application/json', body: { errorCode: 'INVALID_ARGUMENT', errorName: 'MissingQuery' } };
      }
      try {
        const snapshot = await resolveSnapshot(req);
        const queryDialect = cmd.dialect ?? dialect;
        const res = executeSql(snapshot, query, {
          ...sqlLimits,
          dialect: queryDialect,
          describeResult: queryDialect === 'palantir',
          preserveBigInt: true,
          parameters: cmd.parameters,
          objectSets: cmd.objectSets,
          branch: cmd.branch,
          fallbackBranchIds: cmd.fallbackBranchIds,
          scenario: cmd.scenario,
        });
        const schema = inferArrowSchema(res.columns, res.rows, res.columnTypes);
        const ipcBytes = encodeArrowIpcStream({ columns: res.columns, rows: res.rows, schema });
        const schemaBytes = encodeSchemaMessageBytes(schema);
        if (action === 'GetSchema') {
          return {
            status: 200,
            contentType: 'application/json',
            body: {
              schema: Buffer.from(schemaBytes).toString('base64'),
              schemaFields: schema,
              basisCid: res.basisCid,
            },
          };
        }
        const ticketId = storeTicket({ ipcBytes, columns: res.columns, rowCount: res.rowCount, basisCid: res.basisCid });
        return {
          status: 200,
          contentType: 'application/json',
          body: {
            schema: Buffer.from(schemaBytes).toString('base64'),
            schemaFields: schema,
            flightDescriptor: { type: 'CMD', cmd: 'CommandStatementQuery' },
            endpoint: [{ ticket: { ticket: ticketId }, location: req.location ? [{ uri: req.location }] : [] }],
            totalRecords: res.rowCount,
            totalBytes: ipcBytes.byteLength,
            basisCid: res.basisCid,
          },
        };
      } catch (err) {
        if (err instanceof SqlError) {
          return {
            status: 400,
            contentType: 'application/json',
            body: { errorCode: 'INVALID_ARGUMENT', errorName: err.code, errorMessage: err.message },
          };
        }
        throw err;
      }
    }

    if (action === 'DoGet') {
      const ticketId = typeof req.ticket === 'string'
        ? req.ticket
        : (req.ticket?.ticket ?? req.body?.ticket ?? null);
      if (!ticketId || !tickets.has(ticketId)) {
        return { status: 404, contentType: 'application/json', body: { errorCode: 'NOT_FOUND', errorName: 'FlightTicketNotFound' } };
      }
      const entry = tickets.get(ticketId);
      return {
        status: 200,
        contentType: ARROW_IPC_MIME,
        body: entry.ipcBytes,
        columns: entry.columns,
        rowCount: entry.rowCount,
        basisCid: entry.basisCid,
      };
    }

    if (action === 'DoAction') {
      const actType = req.body?.type ?? req.actionType ?? '';
      if (actType === 'CancelQuery' || actType === 'CancelFlightInfo') {
        const tid = req.body?.ticket ?? req.ticket;
        const deleted = tid ? tickets.delete(tid) : false;
        return { status: 200, contentType: 'application/json', body: { status: deleted ? 'CANCELLED' : 'NOT_FOUND' } };
      }
      return { status: 400, contentType: 'application/json', body: { errorCode: 'INVALID_ARGUMENT', errorName: 'UnsupportedFlightAction' } };
    }

    return { status: 404, contentType: 'application/json', body: { errorCode: 'NOT_FOUND', errorName: 'FlightMethodNotFound' } };
  };

  return { handleRequest, tickets };
}

/** Convenience direct handler for single-shot programmatic Flight SQL calls. */
export async function handleFlightSqlRequest(req, ctx) {
  const service = ctx?.handleRequest ? ctx : createFlightSqlService(ctx);
  return service.handleRequest(req);
}

/**
 * Start a loopback HTTP/2 + HTTP/1.1 (`allowHTTP1: true`) Arrow Flight SQL server.
 */
export async function startFlightSqlServer({
  resolveSnapshot,
  token,
  verifyToken = null,
  port = 0,
  host = '127.0.0.1',
  dialect = 'palantir',
  sqlLimits = {},
} = {}) {
  const service = createFlightSqlService({ resolveSnapshot, token, verifyToken, dialect, sqlLimits });
  let boundPort = port;

  const readJsonBody = async (req) => {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > 1024 * 1024) throw new Error('Body too large');
      chunks.push(chunk);
    }
    if (total === 0) return {};
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };

  const handleHttp = async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${host}:${boundPort}`);
    try {
      if (url.pathname === '/healthz' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, protocol: 'arrow-flight-sql' }));
        return;
      }
      const methodMap = {
        '/arrow.flight.protocol.FlightService/GetFlightInfo': 'GetFlightInfo',
        '/arrow.flight.protocol.FlightService/GetSchema': 'GetSchema',
        '/arrow.flight.protocol.FlightService/DoGet': 'DoGet',
        '/arrow.flight.protocol.FlightService/DoAction': 'DoAction',
      };
      const action = methodMap[url.pathname];
      if (!action || req.method !== 'POST') {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ errorCode: 'NOT_FOUND', errorName: 'FlightRouteNotFound' }));
        return;
      }
      const body = await readJsonBody(req);
      const out = await service.handleRequest({
        action,
        authorization: req.headers.authorization,
        command: body,
        ticket: body.ticket,
        body,
        location: `grpc+http://${host}:${boundPort}`,
      });
      if (out.contentType === ARROW_IPC_MIME) {
        res.writeHead(out.status, {
          'content-type': ARROW_IPC_MIME,
          'content-length': String(out.body.byteLength),
          'cache-control': 'no-store',
        });
        res.end(out.body);
      } else {
        const text = JSON.stringify(out.body);
        res.writeHead(out.status, {
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(text, 'utf8')),
          'cache-control': 'no-store',
        });
        res.end(text);
      }
    } catch (err) {
      const text = JSON.stringify({ errorCode: 'INVALID_ARGUMENT', errorName: 'FlightSqlError', errorMessage: err?.message ?? String(err) });
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(text);
    }
  };

  // Multiplex cleartext HTTP/1.1 and HTTP/2 (h2c) on a single loopback TCP port
  const [{ createServer: createHttpServer }, { createServer: createHttp2Server }, { createServer: createNetServer }, { once }] = await Promise.all([
    import('node:http'),
    import('node:http2'),
    import('node:net'),
    import('node:events'),
  ]);
  const http1Server = createHttpServer(handleHttp);
  const http2Server = createHttp2Server(handleHttp);
  const sockets = new Set();
  const netServer = createNetServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.once('readable', () => {
      const head = socket.read(4);
      if (!head) return;
      socket.unshift(head);
      if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x52 && head[2] === 0x49 && head[3] === 0x20) {
        http2Server.emit('connection', socket);
      } else {
        http1Server.emit('connection', socket);
      }
    });
  });

  netServer.listen(port, host);
  await once(netServer, 'listening');
  boundPort = netServer.address().port;

  return {
    url: `http://${host}:${boundPort}`,
    port: boundPort,
    service,
    async close() {
      for (const s of sockets) s.destroy();
      sockets.clear();
      http1Server.closeAllConnections?.();
      await new Promise((resolve) => netServer.close(() => resolve()));
    },
  };
}
