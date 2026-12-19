import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  BRIDGE_WIRE_PROTOCOL_VERSION,
  CidLink,
  ExactF64,
  KOTOBA_984_GOLDEN_VECTOR,
  SnapshotV2Error,
  createFramedWireBridge,
  createFramedWireServer,
  createTsOtehonBridge,
  decodeBridgeWireFrame,
  encodeBridgeWireFrame,
  encodeRawBlock,
  encodeUtf8,
  verifyBridgeConformance,
  type BridgeWireResponse,
} from '../../src/snapshot-v2/index.mts';
import { createSubprocessNativeBridge } from '../../src/snapshot-v2/native-subprocess.mts';

test('Framed-IPC bridge client + server passes full verifyBridgeConformance with KOTOBA_984_GOLDEN_VECTOR', () => {
  const backend = createTsOtehonBridge();
  const server = createFramedWireServer(backend);

  let frameCount = 0;
  let totalWireBytes = 0;
  const instrumentedTransport = (reqFrame: Uint8Array): Uint8Array => {
    frameCount += 1;
    totalWireBytes += reqFrame.length;
    const resFrame = server(reqFrame);
    totalWireBytes += resFrame.length;
    return resFrame;
  };

  const client = createFramedWireBridge(instrumentedTransport, {
    providerId: 'kotobase-framed-ipc-test',
    role: 'kotobase-direct-binding',
    target: 'amu-native-aarch64',
    transport: 'framed-ipc-dag-cbor',
  });

  const report = verifyBridgeConformance(client, KOTOBA_984_GOLDEN_VECTOR);
  assert.equal(report.passed, true, `conformance failed: ${JSON.stringify(report.checks)}`);
  assert.equal(report.target, 'amu-native-aarch64');
  assert.ok(frameCount >= 6);
  assert.ok(totalWireBytes > 0);
});

test('Framed-IPC bridge: exact BigInt I64 & bit-exact ExactF64 + full snapshot operations over wire', () => {
  const server = createFramedWireServer(createTsOtehonBridge());
  const client = createFramedWireBridge(server, {
    target: 'amu-native-x86_64',
    transport: 'c-abi-slice',
  });

  const schemaCid = new CidLink(
    'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
    ':cid/ontology',
  );
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8('framed-wire-src')).cid, ':cid/source-form');

  const encoded = client.encodeSnapshot({
    oacSchemaCid: schemaCid,
    entities: [
      {
        eid: 1n,
        entityClass: ':kotoba/CompatModule',
        name: 'wire.alpha',
        domain: 'wire',
        relPath: 'wire/alpha.kotoba',
        byteSize: KOTOBA_984_GOLDEN_VECTOR.exactI64Pos,
        lineCount: 10n,
        symbolCount: 2n,
        exportCount: 1n,
        commentRatio: ExactF64.fromHex(KOTOBA_984_GOLDEN_VECTOR.exactF64Hex),
        isPureForm: true,
        hasExports: true,
        sourceCid: srcCid,
        txEpoch: 1n,
      },
      {
        eid: 2n,
        entityClass: ':kotoba/CompatModule',
        name: 'wire.beta',
        domain: 'wire',
        relPath: 'wire/beta.kotoba',
        byteSize: KOTOBA_984_GOLDEN_VECTOR.exactI64Neg,
        lineCount: 20n,
        symbolCount: 3n,
        exportCount: 1n,
        commentRatio: ExactF64.fromHex(KOTOBA_984_GOLDEN_VECTOR.negZeroF64Hex),
        isPureForm: false,
        hasExports: true,
        sourceCid: srcCid,
        txEpoch: 1n,
      },
      {
        eid: 3n,
        entityClass: ':kotoba/CompatModule',
        name: 'wire.gamma',
        domain: 'wire',
        relPath: 'wire/gamma.kotoba',
        byteSize: 4096n,
        lineCount: 30n,
        symbolCount: 4n,
        exportCount: 1n,
        commentRatio: ExactF64.fromNumber(0.5),
        isPureForm: true,
        hasExports: true,
        sourceCid: srcCid,
        txEpoch: 1n,
      },
    ],
    edges: [
      { srcEid: 1n, relKind: ':kotoba/requires', dstEid: 2n },
      { srcEid: 2n, relKind: ':kotoba/requires', dstEid: 3n },
    ],
    profile: { includeColumnDag: true, includePagedCsr: true },
  });

  const handle = client.openSnapshot(encoded.carv2Bytes);
  handle.resetReadStats();

  // Exact BigInt I64 + bit-exact ExactF64 (-0.0 and 1/7) over wire
  const p1 = handle.pointLookup(1n);
  const p2 = handle.pointLookup(2n);
  assert.equal(p1?.entity.byteSize, KOTOBA_984_GOLDEN_VECTOR.exactI64Pos);
  assert.equal(p1?.entity.commentRatio.toHex(), KOTOBA_984_GOLDEN_VECTOR.exactF64Hex);
  assert.equal(p2?.entity.byteSize, KOTOBA_984_GOLDEN_VECTOR.exactI64Neg);
  assert.equal(p2?.entity.commentRatio.toHex(), KOTOBA_984_GOLDEN_VECTOR.negZeroF64Hex);

  // Project columns, hydrate CSR handles, traverse 2-hop, read stats
  const projected = handle.projectColumns();
  assert.equal(projected.length, 3);
  assert.equal(projected[0].byteSize, KOTOBA_984_GOLDEN_VECTOR.exactI64Pos);
  assert.equal(projected[1].commentRatio.toHex(), KOTOBA_984_GOLDEN_VECTOR.negZeroF64Hex);

  const hydratedCount = handle.hydrateCsrHandles();
  assert.equal(hydratedCount, 1);
  assert.deepEqual(handle.traverse2Hop(1n, ':kotoba/requires', { useHandles: true }), [2n, 3n]);

  const stats = handle.readStats();
  assert.ok(stats.blocksRead > 0);
  assert.ok(stats.cidVerifications > 0);

  // Diff Prolly roots over wire
  const rA = client.buildProllyRoot([['a', 1n], ['b', 2n]], 32);
  const rB = client.buildProllyRoot([['a', 1n], ['b', 2n], ['c', 3n]], 32);
  const mergedBlocks = new Map<string, Uint8Array>([...rA.blocks, ...rB.blocks]);
  const diff = client.diffProllyRoots(mergedBlocks, rA.rootCid, rB.rootCid);
  assert.ok(diff.deltaBlocks >= 1);
  assert.ok(diff.deltaBytes > 0);
});

test('Framed-IPC negative controls: malformed, truncated, wrong-protocol, unknown-op, & requestId mismatch fail closed', () => {
  const server = createFramedWireServer(createTsOtehonBridge());

  // 1. Truncated frame (< 4 bytes) -> structured error response frame
  const shortRes = decodeBridgeWireFrame<BridgeWireResponse>(server(new Uint8Array([1, 2])));
  assert.equal(shortRes.ok, false);
  if (!shortRes.ok) assert.equal(shortRes.code, ':bridge/truncated-frame');

  // 2. Declared length mismatch / trailing bytes -> :bridge/frame-length-mismatch
  const validReq = encodeBridgeWireFrame({
    op: 'describe',
    protocol: BRIDGE_WIRE_PROTOCOL_VERSION,
    requestId: 1n,
  });
  const withTrailing = new Uint8Array(validReq.length + 2);
  withTrailing.set(validReq);
  const trailingRes = decodeBridgeWireFrame<BridgeWireResponse>(server(withTrailing));
  assert.equal(trailingRes.ok, false);
  if (!trailingRes.ok) assert.equal(trailingRes.code, ':bridge/frame-length-mismatch');

  // 3. Wrong protocol version -> :bridge/unsupported-protocol
  const badProtoFrame = encodeBridgeWireFrame({
    op: 'describe',
    protocol: 'wrong.protocol/v99' as typeof BRIDGE_WIRE_PROTOCOL_VERSION,
    requestId: 5n,
  });
  const badProtoRes = decodeBridgeWireFrame<BridgeWireResponse>(server(badProtoFrame));
  assert.equal(badProtoRes.ok, false);
  if (!badProtoRes.ok) assert.equal(badProtoRes.code, ':bridge/unsupported-protocol');

  // 4. Unknown op -> :bridge/unknown-op
  const badOpFrame = encodeBridgeWireFrame({
    op: 'drop_database' as 'describe',
    protocol: BRIDGE_WIRE_PROTOCOL_VERSION,
    requestId: 6n,
  });
  const badOpRes = decodeBridgeWireFrame<BridgeWireResponse>(server(badOpFrame));
  assert.equal(badOpRes.ok, false);
  if (!badOpRes.ok) assert.equal(badOpRes.code, ':bridge/unknown-op');

  // 5. Client rejects mismatched requestId from misbehaving transport
  const mismatchedClient = createFramedWireBridge((_req) =>
    encodeBridgeWireFrame({
      ok: true,
      protocol: BRIDGE_WIRE_PROTOCOL_VERSION,
      requestId: 999n,
      result: {},
    }),
  );
  assert.throws(
    () => mismatchedClient.verifyBlock('bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy', new Uint8Array()),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':bridge/request-id-mismatch',
  );
});

test('External subprocess bridge client passes full verifyBridgeConformance over OS stdin/stdout DAG-CBOR frames', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const subprocessEntry = `
    import { createTsOtehonBridge } from './src/snapshot-v2/index.mts';
    import { serveSingleFramedRequestOverStdio } from './src/snapshot-v2/native-subprocess.mts';
    await serveSingleFramedRequestOverStdio(createTsOtehonBridge());
  `;

  const subBridge = createSubprocessNativeBridge(
    process.execPath,
    ['--input-type=module', '-e', subprocessEntry],
    {
      providerId: 'kotobase-subprocess-conformance-test',
      target: process.arch === 'arm64' ? 'amu-native-aarch64' : 'amu-native-x86_64',
    },
    { cwd: repoRoot },
  );

  const report = verifyBridgeConformance(subBridge, KOTOBA_984_GOLDEN_VECTOR);
  assert.equal(report.passed, true, `subprocess conformance failed: ${JSON.stringify(report.checks)}`);
});

test('Workerd compatibility guard: ZERO node:* imports in all workerd-safe src/snapshot-v2 core modules', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const coreFiles = [
    'codec.mts',
    'carv2.mts',
    'oac-projection.mts',
    'layouts.mts',
    'bridge-contract.mts',
    'private-pages.mts',
    'commit-dag.mts',
    'store-persistence.mts',
    'sql-table-adapter.mts',
    'native-bridge-client.mts',
    'index.mts',
  ];
  const nodeImportRe = /\b(?:from|import)\s*['"]node:[^'"]+['"]/;
  for (const file of coreFiles) {
    const src = readFileSync(path.join(repoRoot, 'src/snapshot-v2', file), 'utf8');
    assert.equal(nodeImportRe.test(src), false, `workerd-safe module src/snapshot-v2/${file} must not import node:*`);
  }
});
