// Pure browser TypeScript Apache Arrow IPC Stream (FlatBuffers v5) decoder.
// Zero Node.js built-ins; mirrors the stream encoding emitted by
// POST /api/v2/sqlQueries/executeOntology.

const ARROW_CONTINUATION = -1;
const MSG_HEADER_SCHEMA = 1;
const MSG_HEADER_RECORD_BATCH = 3;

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
const ARROW_TYPE_FIXED_SIZE_BINARY = 15;
const ARROW_TYPE_MAP = 17;
const ARROW_TYPE_LARGE_BINARY = 19;

const PRECISION_SINGLE = 1;
const PRECISION_DOUBLE = 2;
const MILLIS_PER_DAY = 86_400_000;
const MAX_NESTING = 32;
const textDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export interface DecodedArrowField {
  readonly name: string;
  readonly type: string;
  readonly nullable: boolean;
  readonly metadata: Readonly<Record<string, string>>;
  readonly precision?: number;
  readonly scale?: number;
  readonly timestampUnit?: number;
  readonly fixedBinaryWidth?: number;
  readonly largeBinaryOffsets?: boolean;
  readonly children?: readonly DecodedArrowField[];
}

export interface DecodedArrowStreamResult {
  readonly schema: readonly DecodedArrowField[];
  readonly columns: readonly string[];
  readonly rows: readonly Record<string, unknown>[];
  readonly rowCount: number;
  readonly batches: number;
}

class FlatBufferSliceReader {
  readonly bytes: Uint8Array;
  readonly view: DataView;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  rootTable(): number {
    return this.view.getInt32(0, true);
  }

  private fieldOffset(tablePos: number, fieldIdx: number): number {
    const vtablePos = tablePos - this.view.getInt32(tablePos, true);
    const vtableLen = this.view.getUint16(vtablePos, true);
    const voffsetPos = 4 + fieldIdx * 2;
    if (voffsetPos >= vtableLen) return 0;
    const rel = this.view.getUint16(vtablePos + voffsetPos, true);
    return rel === 0 ? 0 : tablePos + rel;
  }

  readUint8(tablePos: number, fieldIdx: number, def = 0): number {
    const p = this.fieldOffset(tablePos, fieldIdx);
    return p ? this.view.getUint8(p) : def;
  }

  readInt16(tablePos: number, fieldIdx: number, def = 0): number {
    const p = this.fieldOffset(tablePos, fieldIdx);
    return p ? this.view.getInt16(p, true) : def;
  }

  readInt32(tablePos: number, fieldIdx: number, def = 0): number {
    const p = this.fieldOffset(tablePos, fieldIdx);
    return p ? this.view.getInt32(p, true) : def;
  }

  readBigInt64(tablePos: number, fieldIdx: number, def = 0n): bigint {
    const p = this.fieldOffset(tablePos, fieldIdx);
    return p ? this.view.getBigInt64(p, true) : def;
  }

  readTable(tablePos: number, fieldIdx: number): number {
    const p = this.fieldOffset(tablePos, fieldIdx);
    if (!p) return 0;
    return p + this.view.getInt32(p, true);
  }

  readString(tablePos: number, fieldIdx: number): string | null {
    const p = this.fieldOffset(tablePos, fieldIdx);
    if (!p) return null;
    const strPos = p + this.view.getInt32(p, true);
    const len = this.view.getInt32(strPos, true);
    return textDecoder.decode(this.bytes.subarray(strPos + 4, strPos + 4 + len));
  }

  readVectorMeta(tablePos: number, fieldIdx: number): { len: number; start: number } {
    const p = this.fieldOffset(tablePos, fieldIdx);
    if (!p) return { len: 0, start: 0 };
    const vecPos = p + this.view.getInt32(p, true);
    const len = this.view.getInt32(vecPos, true);
    return { len, start: vecPos + 4 };
  }

  readOffsetVector(tablePos: number, fieldIdx: number): number[] {
    const { len, start } = this.readVectorMeta(tablePos, fieldIdx);
    const out = new Array<number>(len);
    for (let i = 0; i < len; i++) {
      const elemPos = start + i * 4;
      out[i] = elemPos + this.view.getInt32(elemPos, true);
    }
    return out;
  }
}

const FIXED_WIDTHS = new Map<string, number>([
  ['Int8', 1],
  ['Int16', 2],
  ['Int32', 4],
  ['Int64', 8],
  ['Decimal', 16],
  ['Float32', 4],
  ['Float64', 8],
  ['Date32', 4],
  ['TimestampMicrosecond', 8],
  ['TimestampMicrosecondNTZ', 8],
  ['TimestampNanosecond', 8],
]);

const TIMESTAMP_UNIT_TO_MICROS = new Map<number, bigint>([
  [0, 1_000_000n],
  [1, 1_000n],
  [2, 1n],
]);

function formatDecimal128(lo: bigint, hi: bigint, scale: number): string {
  const signed = (hi << 64n) | lo;
  const neg = signed < 0n;
  const abs = neg ? -signed : signed;
  const raw = abs.toString();
  if (scale <= 0) return `${neg ? '-' : ''}${raw}`;
  const padded = raw.padStart(scale + 1, '0');
  const split = padded.length - scale;
  return `${neg ? '-' : ''}${padded.slice(0, split)}.${padded.slice(split)}`;
}

function readFixedCell(view: DataView, offset: number, field: DecodedArrowField): unknown {
  switch (field.type) {
    case 'Decimal':
      return formatDecimal128(
        view.getBigUint64(offset, true),
        view.getBigInt64(offset + 8, true),
        field.scale ?? 0,
      );
    case 'Int8':
      return view.getInt8(offset);
    case 'Int16':
      return view.getInt16(offset, true);
    case 'Int32':
      return view.getInt32(offset, true);
    case 'Int64': {
      const val = view.getBigInt64(offset, true);
      return val >= BigInt(Number.MIN_SAFE_INTEGER) && val <= BigInt(Number.MAX_SAFE_INTEGER)
        ? Number(val)
        : val.toString();
    }
    case 'Float32':
      return view.getFloat32(offset, true);
    case 'Float64':
      return view.getFloat64(offset, true);
    case 'Date32':
      return new Date(view.getInt32(offset, true) * MILLIS_PER_DAY).toISOString().split('T', 1)[0];
    case 'TimestampNanosecond':
      return view.getBigInt64(offset, true).toString();
    case 'TimestampMicrosecond':
    case 'TimestampMicrosecondNTZ': {
      const raw = view.getBigInt64(offset, true);
      const unit = field.timestampUnit ?? 2;
      const micros = unit === 3 ? raw / 1_000n : raw * (TIMESTAMP_UNIT_TO_MICROS.get(unit) ?? 1n);
      const remainder = ((micros % 1_000_000n) + 1_000_000n) % 1_000_000n;
      const second = new Date(Number((micros - remainder) / 1_000n)).toISOString();
      const digits = remainder.toString().padStart(6, '0');
      const suffix = field.type === 'TimestampMicrosecondNTZ' ? '' : 'Z';
      return `${second.slice(0, -4)}${digits.endsWith('000') ? digits.slice(0, 3) : digits}${suffix}`;
    }
    default:
      return null;
  }
}

export function decodeArrowIpcStreamBrowser(
  input: ArrayBuffer | Uint8Array,
  maxRows = 10_000,
): DecodedArrowStreamResult {
  const buf = input instanceof Uint8Array ? input : new Uint8Array(input);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let pos = 0;
  let schema: DecodedArrowField[] | null = null;
  const rows: Record<string, unknown>[] = [];
  let batches = 0;

  while (pos + 8 <= buf.byteLength) {
    const continuation = dv.getInt32(pos, true);
    let metaLen: number;
    if (continuation === ARROW_CONTINUATION) {
      metaLen = dv.getInt32(pos + 4, true);
      pos += 8;
    } else {
      metaLen = continuation;
      pos += 4;
    }
    if (metaLen === 0) break;
    if (metaLen < 0 || pos + metaLen > buf.byteLength) {
      throw new Error(`Invalid Arrow IPC metadata length ${metaLen}`);
    }

    const metaSlice = buf.subarray(pos, pos + metaLen);
    pos += metaLen;
    const r = new FlatBufferSliceReader(metaSlice);
    const msgPos = r.rootTable();
    const headerType = r.readUint8(msgPos, 1, 0);
    const headerPos = r.readTable(msgPos, 2);
    const bodyLength = Number(r.readBigInt64(msgPos, 3, 0n));
    if (bodyLength < 0 || pos + bodyLength > buf.byteLength) {
      throw new Error(`Invalid Arrow IPC body length ${bodyLength}`);
    }
    const bodySlice = buf.subarray(pos, pos + bodyLength);
    pos += bodyLength;

    if (headerType === MSG_HEADER_SCHEMA) {
      const readField = (fp: number, depth = 0): DecodedArrowField => {
        if (depth > MAX_NESTING) throw new Error('Arrow schema nesting exceeds limit');
        const name = r.readString(fp, 0) ?? '';
        const nullable = r.readUint8(fp, 1, 0) !== 0;
        const typeEnum = r.readUint8(fp, 2, 0);
        const typePos = r.readTable(fp, 3);
        let type = 'Utf8';
        let precision: number | undefined;
        let scale: number | undefined;
        let timestampUnit: number | undefined;
        let fixedBinaryWidth: number | undefined;
        let largeBinaryOffsets: boolean | undefined;

        if (typeEnum === ARROW_TYPE_NULL) {
          type = 'Null';
        } else if (typeEnum === ARROW_TYPE_INT) {
          const bits = typePos ? r.readInt32(typePos, 0, 64) : 64;
          type = `Int${bits}`;
        } else if (typeEnum === ARROW_TYPE_FLOATING_POINT) {
          const prec = r.readInt16(typePos, 0, 0);
          type = prec === PRECISION_SINGLE ? 'Float32' : prec === PRECISION_DOUBLE ? 'Float64' : 'Float64';
        } else if (typeEnum === ARROW_TYPE_DECIMAL) {
          type = 'Decimal';
          precision = r.readInt32(typePos, 0, 38);
          scale = r.readInt32(typePos, 1, 0);
        } else if (typeEnum === ARROW_TYPE_DATE) {
          type = 'Date32';
        } else if (typeEnum === ARROW_TYPE_TIMESTAMP) {
          timestampUnit = r.readInt16(typePos, 0, 2);
          type = timestampUnit === 3
            ? 'TimestampNanosecond'
            : r.readString(typePos, 1)
              ? 'TimestampMicrosecond'
              : 'TimestampMicrosecondNTZ';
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
          if (typeEnum === ARROW_TYPE_LARGE_BINARY) largeBinaryOffsets = true;
        } else if (typeEnum === ARROW_TYPE_FIXED_SIZE_BINARY) {
          type = 'Binary';
          fixedBinaryWidth = r.readInt32(typePos, 0, 0);
        } else if (typeEnum === ARROW_TYPE_UTF8) {
          type = 'Utf8';
        }

        const kvPositions = r.readOffsetVector(fp, 6);
        const metadata: Record<string, string> = {};
        for (const kvp of kvPositions) {
          const k = r.readString(kvp, 0);
          const v = r.readString(kvp, 1);
          if (k !== null) metadata[k] = v ?? '';
        }

        if (type === 'List' || type === 'Struct' || type === 'Map') {
          const children = r.readOffsetVector(fp, 5).map((child) => readField(child, depth + 1));
          return { name, type, nullable, metadata, children };
        }
        return {
          name,
          type,
          nullable,
          metadata,
          ...(precision !== undefined ? { precision, scale } : {}),
          ...(timestampUnit !== undefined ? { timestampUnit } : {}),
          ...(fixedBinaryWidth !== undefined ? { fixedBinaryWidth } : {}),
          ...(largeBinaryOffsets ? { largeBinaryOffsets } : {}),
        };
      };

      schema = r.readOffsetVector(headerPos, 1).map((fp) => readField(fp));
    } else if (headerType === MSG_HEADER_RECORD_BATCH) {
      if (!schema) throw new Error('Arrow IPC RecordBatch arrived before Schema');
      batches += 1;
      const rowCount = Number(r.readBigInt64(headerPos, 0, 0n));
      if (!Number.isSafeInteger(rowCount) || rowCount < 0 || rows.length + rowCount > maxRows) {
        throw new Error('Arrow IPC row count exceeds limit');
      }

      const bufMeta = r.readVectorMeta(headerPos, 2);
      const bufDescs: Array<{ offset: number; length: number }> = [];
      for (let i = 0; i < bufMeta.len; i++) {
        const off = bufMeta.start + i * 16;
        bufDescs.push({
          offset: Number(r.view.getBigInt64(off, true)),
          length: Number(r.view.getBigInt64(off + 8, true)),
        });
      }
      const nodeMeta = r.readVectorMeta(headerPos, 1);
      let nodeIdx = 0;
      let bufIdx = 0;
      const nextBuffer = (): Uint8Array => {
        const desc = bufDescs[bufIdx++];
        if (!desc || desc.offset < 0 || desc.length < 0 || desc.offset + desc.length > bodySlice.byteLength) {
          throw new Error('Invalid Arrow IPC column buffer');
        }
        return bodySlice.subarray(desc.offset, desc.offset + desc.length);
      };
      const nextView = (): DataView => {
        const b = nextBuffer();
        return new DataView(b.buffer, b.byteOffset, b.byteLength);
      };

      const readColumn = (field: DecodedArrowField, expectedLength?: number): { count: number; get: (i: number) => unknown } => {
        if (nodeIdx >= nodeMeta.len) throw new Error('Missing Arrow field node');
        const count = Number(r.view.getBigInt64(nodeMeta.start + 16 * nodeIdx++, true));
        if (!Number.isSafeInteger(count) || count < 0 || (expectedLength !== undefined && count !== expectedLength)) {
          throw new Error('Invalid Arrow field length');
        }
        if (field.type === 'Null') return { count, get: () => null };
        const validity = nextBuffer();
        const valid = (i: number) => !validity.length || (validity[i >>> 3] & (1 << (i & 7))) !== 0;

        if (FIXED_WIDTHS.has(field.type)) {
          const width = FIXED_WIDTHS.get(field.type)!;
          const values = nextView();
          return { count, get: (i) => (valid(i) ? readFixedCell(values, i * width, field) : null) };
        }
        if (field.type === 'Bool') {
          const bytes = nextBuffer();
          return { count, get: (i) => (valid(i) ? (bytes[i >>> 3] & (1 << (i & 7))) !== 0 : null) };
        }
        if (field.type === 'Struct') {
          const children = (field.children ?? []).map((child) => readColumn(child, count));
          return {
            count,
            get: (i) =>
              valid(i)
                ? Object.fromEntries((field.children ?? []).map((child, j) => [child.name, children[j].get(i)]))
                : null,
          };
        }
        if (field.fixedBinaryWidth !== undefined) {
          const bytes = nextBuffer();
          const w = field.fixedBinaryWidth;
          return {
            count,
            get: (i) => (valid(i) ? Array.from(bytes.subarray(i * w, (i + 1) * w)) : null),
          };
        }

        const offsets = nextView();
        if (field.type === 'List' || field.type === 'Map') {
          const child = readColumn(field.children![0]);
          return {
            count,
            get: (i) => {
              if (!valid(i)) return null;
              const start = offsets.getInt32(i * 4, true);
              const end = offsets.getInt32((i + 1) * 4, true);
              if (field.type === 'List') {
                return Array.from({ length: end - start }, (_, j) => child.get(start + j));
              }
              const entries = child.get as (idx: number) => Record<string, unknown>;
              const keyField = field.children![0].children?.[0]?.name ?? 'key';
              const valField = field.children![0].children?.[1]?.name ?? 'value';
              const obj: Record<string, unknown> = {};
              for (let j = start; j < end; j++) {
                const entry = entries(j);
                obj[String(entry?.[keyField] ?? '')] = entry?.[valField];
              }
              return obj;
            },
          };
        }

        const bytes = nextBuffer();
        if (field.type === 'Binary') {
          const at = (i: number) => (field.largeBinaryOffsets ? Number(offsets.getBigInt64(i * 8, true)) : offsets.getInt32(i * 4, true));
          return {
            count,
            get: (i) => (valid(i) ? Array.from(bytes.subarray(at(i), at(i + 1))) : null),
          };
        }

        const isJson = field.metadata['yataverse:encoding'] === 'json';
        return {
          count,
          get: (i) => {
            if (!valid(i)) return null;
            const start = offsets.getInt32(i * 4, true);
            const end = offsets.getInt32((i + 1) * 4, true);
            const text = textDecoder.decode(bytes.subarray(start, end));
            if (isJson) {
              try {
                return JSON.parse(text);
              } catch {
                return text;
              }
            }
            return text;
          },
        };
      };

      const cols = schema.map((field) => readColumn(field, rowCount));
      for (let i = 0; i < rowCount; i++) {
        rows.push(Object.fromEntries(schema.map((field, j) => [field.name, cols[j].get(i)])));
      }
    }
  }

  return {
    schema: schema ?? [],
    columns: (schema ?? []).map((f) => f.name),
    rows,
    rowCount: rows.length,
    batches,
  };
}
