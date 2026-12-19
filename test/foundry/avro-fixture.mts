import { execFileSync } from 'node:child_process';
import { constants, crc32, zstdCompressSync } from 'node:zlib';
import avsc from 'avsc';
import snappy from 'snappyjs';

const writerSchema = {
  type: 'record', name: 'Ledger', namespace: 'foundry.fixture',
  fields: [
    { name: 'at', type: { type: 'long', logicalType: 'timestamp-micros' } },
    { name: 'id', type: 'long' },
    { name: 'balance', type: { type: 'fixed', name: 'Balance', size: 16, logicalType: 'decimal', precision: 24, scale: 4 } },
    { name: 'day', type: [{ type: 'int', logicalType: 'date' }, 'null'] },
    { name: 'owner', type: { type: 'record', name: 'Owner', fields: [{ name: 'label', type: 'string' }] } },
    { name: 'flags', type: { type: 'array', items: 'boolean' } },
    { name: 'tags', type: { type: 'map', values: 'int' } },
    { name: 'payload', type: ['null', 'bytes'] },
    { name: 'packets', type: { type: 'array', items: ['null', 'bytes'] } },
  ],
};

class LogicalValue extends avsc.types.LogicalType {
  readonly #schema: { precision?: number; scale?: number };

  constructor(schema, options) {
    super(schema, options);
    this.#schema = schema;
  }

  _fromValue(value) { return value; }
  _toValue(value) { return value; }
  _export(schema) {
    if (this.#schema.precision !== undefined) schema.precision = this.#schema.precision;
    if (this.#schema.scale !== undefined) schema.scale = this.#schema.scale;
  }
}

const rawLong = avsc.types.LongType.__with({
  toBuffer(value: bigint) {
    const bytes = Buffer.alloc(8);
    bytes.writeBigInt64LE(value);
    return bytes;
  },
  fromBuffer: bytes => bytes.readBigInt64LE(),
  fromJSON: BigInt,
  toJSON: String,
  isValid: value => typeof value === 'bigint',
  compare: (left, right) => left === right ? 0 : left < right ? -1 : 1,
});

function ledgerType() {
  return avsc.Type.forSchema(writerSchema, {
    registry: { long: rawLong },
    logicalTypes: { decimal: LogicalValue, date: LogicalValue, 'timestamp-micros': LogicalValue },
    assertLogicalTypes: true,
  });
}

type AvroCodec = 'null' | 'deflate' | 'snappy' | 'bzip2' | 'xz' | 'zstandard';
type LedgerRow = {
  id: number | string; at: string; balance: string; day: string | null;
  owner: { label: string }; flags: boolean[]; tags: Map<string, number>;
  payload: Uint8Array | null; packets: (Uint8Array | null)[];
};

export async function writeAvroLedger(row: LedgerRow, codec: AvroCodec,
  options: { truncateBlock?: boolean; largeWindow?: boolean } = {},
): Promise<Buffer> {
  const compress = (encoder: (bytes: Buffer) => Buffer) => (input: Buffer, callback) => {
    let output: Buffer;
    try { output = encoder(input); }
    catch (error) { return callback(error); }
    callback(null, options.truncateBlock ? output.subarray(0, -1) : output);
  };
  const coefficient = BigInt(row.balance.replace('.', ''));
  const balance = Buffer.alloc(16);
  balance.writeBigInt64BE(coefficient >> 64n);
  balance.writeBigUInt64BE(BigInt.asUintN(64, coefficient), 8);
  const writer = new avsc.streams.BlockEncoder(ledgerType(), {
    codec,
    codecs: {
      ...avsc.streams.BlockEncoder.getDefaultCodecs(),
      snappy: compress(input => {
        const checksum = Buffer.alloc(4);
        checksum.writeUInt32BE(crc32(input));
        return Buffer.concat([snappy.compress(input), checksum]);
      }),
      bzip2: compress(input => execFileSync('bzip2', ['--stdout'], { input })),
      xz: compress(input => execFileSync('xz', options.largeWindow
        ? ['--stdout', '--lzma2=preset=0,dict=128MiB'] : ['--stdout'], { input })),
      zstandard: compress(input => zstdCompressSync(input, { params: {
        [constants.ZSTD_c_checksumFlag]: 1,
        ...(options.largeWindow ? { [constants.ZSTD_c_windowLog]: 25, [constants.ZSTD_c_contentSizeFlag]: 0 } : {}),
      } })),
    },
    writeHeader: 'always',
  });
  writer.end({
    ...row,
    at: Date.parse(row.at.slice(0, 19) + 'Z') * 1000 + Number(row.at.slice(-7, -1)),
    id: BigInt(row.id),
    balance,
    day: row.day === null ? null : Date.parse(row.day) / 86_400_000,
    tags: Object.fromEntries(row.tags),
    payload: row.payload === null ? null : Buffer.from(row.payload),
    packets: row.packets.map(packet => packet === null ? null : Buffer.from(packet)),
  });
  const chunks: Buffer[] = [];
  for await (const chunk of writer) chunks.push(chunk);
  return Buffer.concat(chunks);
}
