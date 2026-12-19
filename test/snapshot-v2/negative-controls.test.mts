import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BlockStore,
  CarV2Reader,
  CidLink,
  DEFAULT_ORDERED_MAP_PROFILE,
  Decimal128,
  ExactF64,
  Float32Vector,
  KotobaseOrderedIndexLayout,
  SNAPSHOT_V2_SCHEMA,
  SnapshotV2Error,
  assertCidKind,
  cidToBytes,
  encodeDagCborBlock,
  encodeRawBlock,
  encodeUtf8,
  openSnapshotV2,
  packCarV2,
  parseCidBytes,
  validateSnapshotV2Manifest,
  verifyBlock,
  writeSnapshotV2,
  type EntityRecord,
} from '../../src/snapshot-v2/index.mts';

function assertRefusalCode(fn: () => unknown, expectedCode: string): void {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof SnapshotV2Error, `expected SnapshotV2Error, got ${String(err)}`);
    assert.equal(err.code, expectedCode);
    return true;
  });
}

function sampleEntity(): EntityRecord {
  return {
    eid: 1n,
    entityClass: ':kotoba/CompatModule',
    name: 'mod.neg-control',
    domain: 'security',
    relPath: 'lang/compat/security.kotoba',
    byteSize: 256n,
    lineCount: 10n,
    symbolCount: 2n,
    exportCount: 1n,
    commentRatio: ExactF64.fromNumber(0.5),
    isPureForm: true,
    hasExports: true,
    sourceCid: new CidLink(encodeRawBlock(encodeUtf8('neg-control-src')).cid, ':cid/source-form'),
    txEpoch: 1n,
  };
}

test('Negative control: :opaque-unordered range query refusal', () => {
  const ent = sampleEntity();
  const store = new BlockStore();
  const opaqueProfile = { ...DEFAULT_ORDERED_MAP_PROFILE, comparator: ':opaque-unordered' as const };
  const layout = KotobaseOrderedIndexLayout.build(store, [ent], [], {
    treeKind: 'prolly',
    indexPolicy: 'selective',
    profile: opaqueProfile,
  });

  assertRefusalCode(
    () => layout.rangeScanByteSize(100n, 1000n),
    ':kotobase.storage/opaque-unordered-range-refused',
  );

  // Also verified through snapshot/v2 CARv2 manifest round-trip
  const schemaCid = new CidLink(
    'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
    ':cid/ontology',
  );
  const written = writeSnapshotV2({
    oacSchemaCid: schemaCid,
    entities: [ent],
    edges: [],
    orderedMapProfile: opaqueProfile,
  });
  const snap = openSnapshotV2(written.carv2.archiveBytes);
  assertRefusalCode(
    () => snap.rangeScanByteSize(100n, 1000n),
    ':kotobase.storage/opaque-unordered-range-refused',
  );
});

test('Negative control: 1-bit block corruption detected in BlockStore and CARv2', () => {
  const payload = encodeUtf8('kotoba-984-integrity-check-payload');
  const { cid } = encodeRawBlock(payload);
  const corrupted = payload.slice();
  corrupted[0] ^= 0x01;

  assertRefusalCode(() => verifyBlock(cid, corrupted), ':block/cid-mismatch');

  // Inside CARv2 archive (both getBlock and readContiguousRange)
  const packed = packCarV2([cid], [{ cid, bytes: payload }], { includeIndex: true });
  const mutArchive = packed.archiveBytes.slice();
  mutArchive[packed.entries[0].blockOffset] ^= 0x01;

  const reader = new CarV2Reader(mutArchive);
  assertRefusalCode(() => reader.getBlock(cid, { verify: true }), ':block/cid-mismatch');
  assertRefusalCode(
    () => reader.readContiguousRange(packed.entries[0].fileOffset, packed.entries[0].frameLength, { verify: true }),
    ':block/cid-mismatch',
  );
});

test('Negative control: tampered CARv2 0x0401 index offset caught fail-closed (index is untrusted hint)', () => {
  const aRaw = encodeUtf8('block-alpha');
  const bRaw = encodeUtf8('block-beta');
  const { cid: cidA } = encodeRawBlock(aRaw);
  const { cid: cidB } = encodeRawBlock(bRaw);
  const packed = packCarV2([cidA], [{ cid: cidA, bytes: aRaw }, { cid: cidB, bytes: bRaw }], { includeIndex: true });

  // Point BOTH index entries to entry[0]'s payloadOffset so requesting cidB lands on cidA's valid frame!
  const tampered = packed.archiveBytes.slice();
  const idxTableStart = packed.indexOffset + 2 + 4 + 12 + 12; // varint(0x0401)=2, nCodes=4, group=12, width=12
  const dv = new DataView(tampered.buffer, tampered.byteOffset, tampered.byteLength);
  const off0 = packed.entries[0].payloadOffset;
  dv.setBigUint64(idxTableStart + 32, BigInt(off0), true);
  dv.setBigUint64(idxTableStart + 40 + 32, BigInt(off0), true);

  const reader = new CarV2Reader(tampered);
  assertRefusalCode(() => reader.getBlock(cidB, { verify: true }), ':block/cid-mismatch');
});

test('Negative control: CIDv0 refused fail-closed in string and binary frame forms', () => {
  const cidv0 = 'QmYjtig7VJQ6XsnUjqqJvj7QaMcCAwtrgNdahSiFofrE7o';
  assertRefusalCode(() => cidToBytes(cidv0), ':car/cidv0-rejected');
  assertRefusalCode(() => new CidLink(cidv0, ':cid/value'), ':car/cidv0-rejected');

  const rawCidV0 = new Uint8Array(34);
  rawCidV0[0] = 0x12;
  rawCidV0[1] = 0x20;
  assertRefusalCode(() => parseCidBytes(rawCidV0, 0), ':car/cidv0-rejected');
});

test('Negative control: CID-kind conflation refused fail-closed', () => {
  const ent = sampleEntity();
  assertRefusalCode(
    () => assertCidKind(ent.sourceCid, ':cid/definition-v2'),
    ':oac/cid-kind-conflation',
  );
  assertRefusalCode(
    () =>
      writeSnapshotV2({
        oacSchemaCid: ent.sourceCid, // wrong kind: :cid/source-form instead of :cid/ontology
        entities: [ent],
        edges: [],
      }),
    ':oac/cid-kind-conflation',
  );
});

test('Negative control: NaN and Infinity F64 refused fail-closed', () => {
  assertRefusalCode(() => ExactF64.fromNumber(Number.NaN), ':ipld/non-finite-f64');
  assertRefusalCode(() => ExactF64.fromNumber(Number.POSITIVE_INFINITY), ':ipld/non-finite-f64');
  assertRefusalCode(() => ExactF64.fromNumber(Number.NEGATIVE_INFINITY), ':ipld/non-finite-f64');
  assertRefusalCode(() => ExactF64.fromHex('7ff8000000000000'), ':ipld/non-finite-f64'); // quiet NaN
  assertRefusalCode(() => ExactF64.fromHex('7ff0000000000000'), ':ipld/non-finite-f64'); // +Inf
  assertRefusalCode(() => ExactF64.fromHex('fff0000000000000'), ':ipld/non-finite-f64'); // -Inf
});

test('Negative control: unknown ADL version refused fail-closed', () => {
  const schemaCid = new CidLink(
    'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
    ':cid/ontology',
  );
  const badManifest = {
    schema: SNAPSHOT_V2_SCHEMA,
    adlVersion: 2n,
    oacSchemaVersion: 'kotoba/oac/v1',
    oacSchemaCid: schemaCid,
    rootMode: 'single-root',
    lossDeclarations: [],
    views: { prollySelective: { root: schemaCid } },
    packing: { format: 'carv2', indexCodec: 0x0401n, dataOffset: 51n },
  };
  assertRefusalCode(() => validateSnapshotV2Manifest(badManifest), ':snapshot-v2/unsupported-adl-version');

  const { cid, raw } = encodeDagCborBlock(badManifest);
  const packed = packCarV2([cid], [{ cid, bytes: raw }], { includeIndex: true });
  assertRefusalCode(() => openSnapshotV2(packed.archiveBytes), ':snapshot-v2/unsupported-adl-version');
});

test('Negative control: invalid Decimal128 and Float32Vector refused fail-closed', () => {
  assertRefusalCode(() => Decimal128.parse('123.456', 5, 2), ':snapshot-v2/invalid-decimal128');
  assertRefusalCode(() => Decimal128.parse('999999', 5, 0), ':snapshot-v2/invalid-decimal128');
  assertRefusalCode(() => new Float32Vector([]), ':snapshot-v2/invalid-vector');
  assertRefusalCode(() => new Float32Vector([1.0, Number.NaN]), ':snapshot-v2/invalid-vector');
  assertRefusalCode(() => new Float32Vector([Number.POSITIVE_INFINITY]), ':snapshot-v2/invalid-vector');
});
