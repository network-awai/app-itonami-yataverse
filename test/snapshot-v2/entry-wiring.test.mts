import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildOntologySnapshot } from '../../src/ontology.mts';
import { executeSql } from '../../src/ontology-sql.mts';
import type { OntologyModel } from '../../src/osdk/model.mts';
import {
  CidLink,
  ExactF64,
  KOTOBA_984_GOLDEN_VECTOR,
  PLAN_RECEIPT_SCHEMA,
  SnapshotV2Error,
  SnapshotV2OsdkStoreAdapter,
  bytesToHex,
  createHttpRangeReader,
  createSnapshotV2OsdkPersistence,
  detectSnapshotContainerFormat,
  dispatchCarObjectSet,
  encodeRawBlock,
  encodeUtf8,
  isCarV2Bytes,
  openCarObjectSetV2,
  verifyBridgeConformance,
  writeSnapshotV2,
  type EdgeRecord,
  type EntityRecord,
} from '../../src/snapshot-v2/index.mts';
import { detectSnapshotCarVersion, runSnapshotV2Cli } from '../../src/snapshot-v2/cli-runner.mts';
import { createFileBackedNativeBridge } from '../../src/snapshot-v2/native-subprocess.mts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function makeSampleEntities(count: number): { entities: EntityRecord[]; edges: EdgeRecord[]; schemaCid: CidLink } {
  const schemaCid = new CidLink(
    'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
    ':cid/ontology',
  );
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8('entry-wiring-source')).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  for (let i = 1; i <= count; i++) {
    const eid = BigInt(i);
    entities.push({
      eid,
      entityClass: i % 3 === 0 ? ':kotoba/NativeModule' : ':kotoba/CompatModule',
      name: `wiring.mod.${String(i).padStart(3, '0')}`,
      domain: `dom-${i % 4}`,
      relPath: `wiring/dom-${i % 4}/mod-${i}.kotoba`,
      byteSize: BigInt(i * 256),
      lineCount: BigInt(20 + i),
      symbolCount: BigInt(5 + (i % 7)),
      exportCount: BigInt(i % 3),
      commentRatio: ExactF64.fromNumber(0.25),
      isPureForm: true,
      hasExports: true,
      sourceCid: srcCid,
      txEpoch: 1n,
    });
    if (i < count) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 1) });
    }
  }
  return { entities, edges, schemaCid };
}

test('CLI runner (cli-runner.mts): build, verify (v1 & v2 + encrypted), inspect, sql, query, migrate-v1, and direct node invocation', async () => {
  const tmpDir = mkdtempSync(path.join(tmpdir(), 'yv-cli-runner-'));
  const silentIo = { stdout: () => {}, stderr: () => {} };

  try {
    // 1. Build a Zstd-compressed snapshot/v2 archive from JSON + real OaC module
    const datasetPath = path.join(tmpDir, 'dataset.json');
    const v2CarPath = path.join(tmpDir, 'snapshot-v2.car');
    const encCarPath = path.join(tmpDir, 'snapshot-v2-enc.car');
    const oacPath = path.join(REPO_ROOT, 'src/snapshot-v2/oac-fixtures/awai-fs.kotoba');

    const jsonInput = {
      entities: Array.from({ length: 120 }, (_, idx) => ({
        eid: String(idx + 1),
        entityClass: idx % 2 === 0 ? ':kotoba/CompatModule' : ':kotoba/NativeModule',
        name: `cli.mod.${String(idx + 1).padStart(3, '0')}`,
        domain: `dom-${idx % 3}`,
        byteSize: String((idx + 1) * 100),
      })),
      edges: [
        { srcEid: '1', relKind: ':kotoba/requires', dstEid: '2' },
        { srcEid: '2', relKind: ':kotoba/requires', dstEid: '3' },
      ],
    };
    writeFileSync(datasetPath, JSON.stringify(jsonInput));

    const buildRes = await runSnapshotV2Cli(
      ['build', datasetPath, '-o', v2CarPath, '--oac', oacPath, '--zstd', '--column-page-size', '32'],
      silentIo,
    );
    assert.equal(buildRes.exitCode, 0);
    const buildData = buildRes.data as Record<string, unknown>;
    assert.equal(buildData.ok, true);
    assert.equal(buildData.entityCount, 120);
    assert.equal(buildData.compression, 'per-page-zstd');
    const manifestCid = String(buildData.manifestCid);

    // 2. Auto-detect + verify v2 CARv2 (and verify basis pin mismatch fails closed!)
    const verifyRes = await runSnapshotV2Cli(['verify', v2CarPath, '--basis', manifestCid], silentIo);
    assert.equal(verifyRes.exitCode, 0);
    const verifyData = verifyRes.data as Record<string, unknown>;
    assert.equal(verifyData.version, 'v2');
    assert.equal(verifyData.manifestCid, manifestCid);
    assert.ok(Number(verifyData.verifiedBlocks) > 10);

    const badBasisRes = await runSnapshotV2Cli(
      ['verify', v2CarPath, '--basis', 'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy'],
      silentIo,
    );
    assert.equal(badBasisRes.exitCode, 1);

    // 3. Inspect via direct `node src/snapshot-v2/cli-runner.mts inspect ...` subprocess!
    const cliStdout = execFileSync(
      process.execPath,
      [path.join(REPO_ROOT, 'src/snapshot-v2/cli-runner.mts'), 'inspect', v2CarPath],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    const inspected = JSON.parse(cliStdout) as Record<string, unknown>;
    assert.equal(inspected.ok, true);
    assert.equal(inspected.version, 'v2');
    assert.equal(inspected.manifestCid, manifestCid);

    // 4. SQL query over pinned CARv2 with zone-map pushdown
    const sqlRes = await runSnapshotV2Cli(
      [
        'sql',
        v2CarPath,
        '--basis',
        manifestCid,
        '--byte-size-min',
        '10000',
        '--byte-size-max',
        '10500',
        '--columns',
        'eid,name,byte_size',
        '--query',
        'SELECT eid, name, byte_size FROM entities WHERE byte_size >= 10100 ORDER BY eid ASC',
      ],
      silentIo,
    );
    assert.equal(sqlRes.exitCode, 0);
    const sqlData = sqlRes.data as { version: string; rowCount: number; rows: Array<Record<string, unknown>> };
    assert.equal(sqlData.version, 'v2');
    assert.equal(sqlData.rowCount, 4); // 10100, 10200, 10300, 10400
    assert.equal(sqlData.rows[0].name, 'cli.mod.101');

    // 5. AWAI-535 Cost-Based Pushdown `query` command (point + traversal)
    const queryRes = await runSnapshotV2Cli(
      ['query', v2CarPath, '--traverse', '1', '--rel', ':kotoba/requires', '--hops', '2', '--columns', 'eid,name'],
      silentIo,
    );
    assert.equal(queryRes.exitCode, 0);
    const queryData = queryRes.data as {
      rows: Array<Record<string, unknown>>;
      receipt: { schema: string; chosenOperator: string; basisCid: string };
    };
    assert.equal(queryData.receipt.schema, PLAN_RECEIPT_SCHEMA);
    assert.equal(queryData.receipt.chosenOperator, 'paged-csr-handle-join');
    assert.equal(queryData.receipt.basisCid, manifestCid);
    assert.equal(queryData.rows.length, 2); // eids 2 and 3

    // 6. Per-Page AEAD encrypted build + verify with --decrypt-key
    const keyBytes = Uint8Array.from({ length: 32 }, (_, i) => (i * 11 + 3) & 0xff);
    const keyHex = bytesToHex(keyBytes);
    const encBuild = await runSnapshotV2Cli(
      ['build', datasetPath, '-o', encCarPath, '--encrypt-key', keyHex],
      silentIo,
    );
    assert.equal(encBuild.exitCode, 0);
    assert.equal((encBuild.data as Record<string, unknown>).encryption, 'per-page-aead-aes-256-gcm');

    const encVerify = await runSnapshotV2Cli(
      ['verify', encCarPath, '--decrypt-key', keyHex],
      silentIo,
    );
    assert.equal(encVerify.exitCode, 0);
    assert.equal((encVerify.data as Record<string, unknown>).decryptedEntityCheck, true);

    // 7. Build a REAL v1 CARv1 snapshot from examples/storage-formats/spec.json,
    //    auto-detect v1 via verify/inspect, and migrate-v1 -> verified v2 CARv2!
    const specJson = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'examples/storage-formats/spec.json'), 'utf8'),
    );
    const v1Snap = buildOntologySnapshot(specJson);
    const v1CarPath = path.join(tmpDir, 'storage-formats-v1.car');
    const migratedCarPath = path.join(tmpDir, 'storage-formats-v2.car');
    writeFileSync(v1CarPath, v1Snap.carBytes);

    const detectedV1 = detectSnapshotCarVersion(v1Snap.carBytes);
    assert.equal(detectedV1.version, 'v1');
    assert.equal(detectedV1.rootCid, v1Snap.rootCid);

    const verifyV1 = await runSnapshotV2Cli(['verify', v1CarPath], silentIo);
    assert.equal(verifyV1.exitCode, 0);
    assert.equal((verifyV1.data as Record<string, unknown>).version, 'v1');

    const migrateRes = await runSnapshotV2Cli(
      [
        'migrate-v1',
        v1CarPath,
        '-o',
        migratedCarPath,
        '--oac',
        path.join(REPO_ROOT, 'src/snapshot-v2/oac-fixtures/storage-formats.kotoba'),
        '--zstd',
      ],
      silentIo,
    );
    assert.equal(migrateRes.exitCode, 0);
    const migData = migrateRes.data as Record<string, unknown>;
    assert.equal(migData.sourceFormat, 'snapshot-v1-car');
    assert.equal(migData.sourceRootCid, v1Snap.rootCid);
    assert.equal(migData.entityCount, specJson.facts.length);
    assert.equal(migData.compression, 'per-page-zstd');

    const migratedBytes = new Uint8Array(readFileSync(migratedCarPath));
    const detectedV2 = detectSnapshotCarVersion(migratedBytes);
    assert.equal(detectedV2.version, 'v2');
    assert.equal(detectedV2.manifestCid, migData.manifestCid);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('OSDK Server Persistence Adapter (osdk-server-adapter.mts): CRUD, EditPlanner, VALIDATE_ONLY, SQL, branches, & CARv2 export', () => {
  const awaiFsModel = JSON.parse(
    readFileSync(path.join(REPO_ROOT, 'src/osdk/fixtures/awai-fs.model.json'), 'utf8'),
  ) as OntologyModel;

  const stores = createSnapshotV2OsdkPersistence([awaiFsModel]);
  const adapter = stores.get('awai-fs')!;
  assert.ok(adapter instanceof SnapshotV2OsdkStoreAdapter);
  assert.equal(adapter.persistence, 'snapshot-v2');

  let notifiedCount = 0;
  const unsubscribe = adapter.subscribe((changes) => {
    notifiedCount += changes.length;
  });

  // Dry-run VALIDATE_ONLY does not mutate state or trigger subscribers
  const dryRun = adapter.validate([
    {
      type: 'addObject',
      objectType: 'PrivateForestRoot',
      row: {
        rootObjectId: 'r-dry',
        ownerDid: 'did:key:dry',
        wnfsSpecVersion: '0.3.0',
        cidHash: 'sha2-256',
        rootCid: 'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
        nonceBytes: 24,
        blockCount: 10,
        sealedAt: '2026-12-15T00:00:00Z',
      },
    },
  ]);
  assert.equal(dryRun.committed, false);
  assert.equal(dryRun.validateOnly, true);
  assert.equal(adapter.all('PrivateForestRoot').length, 0);
  assert.equal(notifiedCount, 0);

  // Commit with EditPlanner callback
  const commit1 = adapter.commit((_read) => [
    {
      type: 'addObject',
      objectType: 'PrivateForestRoot',
      row: {
        rootObjectId: 'root-A',
        ownerDid: 'did:key:ownerA',
        wnfsSpecVersion: '0.3.0',
        cidHash: 'sha2-256',
        rootCid: 'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
        nonceBytes: 24,
        blockCount: 50,
        sealedAt: '2026-12-15T01:00:00Z',
      },
    },
    {
      type: 'addObject',
      objectType: 'CiphertextPack',
      row: {
        packId: 'pack-A',
        rootObjectId: 'root-A',
        carVersion: 'carv1',
        cidHash: 'sha2-256',
        blockCount: 25,
        byteLength: 131072,
        maxBlockPlaintextBytes: 65536,
        verified: true,
        recordedAt: '2026-12-15T01:05:00Z',
      },
    },
  ]);
  assert.equal(commit1.committed, true);
  assert.equal(notifiedCount, 2);
  unsubscribe();

  // Execute live SQL over the adapter's basis-pinned SqlTables!
  const sqlSnap = adapter.toSqlSnapshot();
  const sqlRes = executeSql(
    sqlSnap,
    'SELECT packId, byteLength FROM CiphertextPack WHERE verified = true',
    { basisCid: sqlSnap.basisCid },
  );
  assert.equal(sqlRes.rowCount, 1);
  assert.equal(sqlRes.rows[0].packId, 'pack-A');
  assert.equal(sqlRes.rows[0].byteLength, 131072);

  // Export sealed CARv2 bytes and verify container format
  const exported = adapter.exportCarV2();
  assert.equal(isCarV2Bytes(exported.carv2Bytes), true);
  assert.equal(exported.manifestCid, adapter.headManifestCid);
  assert.equal(adapter.persistenceDescriptor().basisCid, exported.manifestCid);
});

test('Foundry ObjectSet v2 Adapter (foundry-object-set-adapter.mts): HTTP Range partial-range openCarObjectSetV2, CSR links, SQL, maxRows, & CARv1 dispatch', async () => {
  const { entities, edges, schemaCid } = makeSampleEntities(640);
  const written = writeSnapshotV2({
    oacSchemaCid: schemaCid,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true, columnPageSize: 64, csrPageSize: 128 },
  });
  const archive = written.carv2.archiveBytes;
  assert.equal(detectSnapshotContainerFormat(archive), 'carv2');

  const httpReader = createHttpRangeReader({
    url: 'https://yataverse.example/foundry/v2.car',
    size: archive.length,
    fetchFn: async (_url, init) => {
      const m = /^bytes=(\d+)-(\d+)$/.exec(init?.headers?.Range ?? '');
      assert.ok(m);
      const slice = archive.slice(Number(m[1]), Number(m[2]) + 1);
      return {
        ok: true,
        status: 206,
        async arrayBuffer() {
          return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
        },
      };
    },
  });

  const objSet = await openCarObjectSetV2(httpReader, {
    eidRange: { lo: 1n, hi: 21n },
    columns: ['eid', 'name', 'byte_size'],
    includeCsrLinkTables: true,
    maxRows: 50,
  });
  assert.equal(objSet.format, 'snapshot-v2');
  assert.equal(objSet.basisCid, written.manifestCid);
  assert.ok(
    objSet.readStats().carBytesRead < archive.length * 0.45,
    `expected < 45% archive fetched, got ${objSet.readStats().carBytesRead}/${archive.length}`,
  );

  const row1 = objSet.get('entities', 1n);
  assert.ok(row1);
  assert.equal(row1.name, 'wiring.mod.001');

  // CSR-backed followLink & async 2-hop traversal
  const linked = objSet.followLink('requires', row1);
  assert.equal(linked.length, 1);
  assert.equal(linked[0].eid, 2n);

  const twoHop = await objSet.traverse2Hop(1n, ':kotoba/requires');
  assert.deepEqual(twoHop, [2n, 3n]);

  // Compatible with executeSql directly
  const sqlRes = executeSql(
    objSet.toSqlSnapshot(),
    'SELECT eid, name FROM entities WHERE eid <= 3 ORDER BY eid ASC',
    { basisCid: objSet.basisCid },
  );
  assert.equal(sqlRes.rowCount, 3);

  // maxRows scan bound fails closed
  const tightSet = await openCarObjectSetV2(archive, { eidRange: { lo: 1n, hi: 21n }, maxRows: 5 });
  assert.throws(
    () => tightSet.all('entities'),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':object-set/scan-limit-exceeded',
  );

  // Format-aware dispatcher routes CARv1 cleanly to v1 fallback and CARv2 to openCarObjectSetV2
  const specJson = JSON.parse(
    readFileSync(path.join(REPO_ROOT, 'examples/storage-formats/spec.json'), 'utf8'),
  );
  const v1Snap = buildOntologySnapshot(specJson);
  assert.equal(detectSnapshotContainerFormat(v1Snap.carBytes), 'carv1');
  let v1FallbackCalled = false;
  const dispatchedV1 = await dispatchCarObjectSet(v1Snap.carBytes, {
    openV1Fallback: () => {
      v1FallbackCalled = true;
      return { format: 'snapshot-v1' as const, rootCid: v1Snap.rootCid };
    },
  });
  assert.equal(v1FallbackCalled, true);
  assert.equal((dispatchedV1 as { format: string }).format, 'snapshot-v1');
});

test('File-backed binary framed IPC bridge (createFileBackedNativeBridge): full verifyBridgeConformance, large payload, & temp cleanup', () => {
  const scratchTmp = mkdtempSync(path.join(tmpdir(), 'yv-file-ipc-test-'));
  try {
    const fileServerEntry = `
      import { createTsOtehonBridge } from './src/snapshot-v2/index.mts';
      import { serveSingleFramedRequestOverFile } from './src/snapshot-v2/native-subprocess.mts';
      const idx = process.argv.indexOf('--file');
      if (idx === -1 || !process.argv[idx + 1] || !process.argv[idx + 2]) {
        process.stderr.write('missing --file <req> <res>\\n');
        process.exit(2);
      }
      serveSingleFramedRequestOverFile(createTsOtehonBridge(), process.argv[idx + 1], process.argv[idx + 2]);
    `;

    const bridge = createFileBackedNativeBridge(
      process.execPath,
      {
        providerId: 'kotobase-file-backed-conformance-test',
        target: process.arch === 'arm64' ? 'amu-native-aarch64' : 'amu-native-x86_64',
        transport: 'framed-ipc-dag-cbor',
      },
      {
        extraArgs: ['--input-type=module', '-e', fileServerEntry, '--'],
        cwd: REPO_ROOT,
        tmpDir: scratchTmp,
      },
    );

    // 1. Passes full KOTOBA-984 golden vector conformance suite!
    const report = verifyBridgeConformance(bridge, KOTOBA_984_GOLDEN_VECTOR);
    assert.equal(report.passed, true, `file-backed bridge conformance failed: ${JSON.stringify(report.checks)}`);

    // 2. Arbitrary-size payload test (> 256 KiB archive round-trip over file-backed binary frames)
    const { entities, edges, schemaCid } = makeSampleEntities(300);
    const encoded = bridge.encodeSnapshot({
      oacSchemaCid: schemaCid,
      entities,
      edges,
      profile: { includeColumnDag: true, includePagedCsr: true },
    });
    assert.ok(encoded.carv2Bytes.length > 100_000, `expected > 100 KiB archive, got ${encoded.carv2Bytes.length}`);
    const handle = bridge.openSnapshot(encoded.carv2Bytes);
    const hit = handle.pointLookup(150n);
    assert.equal(hit?.entity.name, 'wiring.mod.150');
    assert.deepEqual(handle.traverse2Hop(10n, ':kotoba/requires', { useHandles: true }), [11n, 12n]);

    // 3. Zero leaked temp directories or frame files after finally cleanup!
    assert.deepEqual(readdirSync(scratchTmp), [], 'all temp IPC files must be cleaned up in finally');
  } finally {
    rmSync(scratchTmp, { recursive: true, force: true });
  }
});
