import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { main as cliMain } from '../src/cli.mts';
import { CAR_CONTENT_TYPE } from '../src/car.mts';
import { rawCid } from '../src/cid.mts';
import { buildOntologySnapshot } from '../src/ontology.mts';
import type { OntologyModel } from '../src/osdk/model.mts';
import { startOsdkServer } from '../src/osdk/server.mts';
import { StoreError } from '../src/osdk/store.mts';
import {
  CidLink,
  ExactF64,
  PLAN_RECEIPT_SCHEMA,
  encodeRawBlock,
  encodeUtf8,
  isCarV2Bytes,
  writeSnapshotV2,
  type EdgeRecord,
  type EntityRecord,
} from '../src/snapshot-v2/index.mts';
import { HEADER_B2_BYTES_READ, HEADER_B2_RANGE_REQUESTS } from '../worker/src/b2-range.mts';
import {
  detectSnapshotContainerFormat,
  dispatchWorkerCarObjectSet,
  openCarObjectSetV2,
  querySnapshotV2ObjectSetView,
} from '../worker/src/foundry-object-sets.mts';
import { handle } from '../worker/src/index.mts';
import { ENV, NOW, TOKEN, fakeStore } from './worker-fixtures.mts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEST_TOKEN = 'awai-535-test-bearer-token-32-chars-min-0001';

function makeBufferStream() {
  let text = '';
  return {
    stream: {
      write(chunk: string | Uint8Array) {
        text += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
        return true;
      },
    },
    output: () => text,
  };
}

function makeSampleEntities(count: number): { entities: EntityRecord[]; edges: EdgeRecord[]; schemaCid: CidLink } {
  const schemaCid = new CidLink(
    'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
    ':cid/ontology',
  );
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8('awai-535-wire-source')).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  for (let i = 1; i <= count; i++) {
    const eid = BigInt(i);
    entities.push({
      eid,
      entityClass: i % 3 === 0 ? ':kotoba/NativeModule' : ':kotoba/CompatModule',
      name: `wire.mod.${String(i).padStart(4, '0')}`,
      domain: `dom-${i % 4}`,
      relPath: `wire/dom-${i % 4}/mod-${i}.kotoba`,
      byteSize: BigInt(i * 128),
      lineCount: BigInt(10 + i),
      symbolCount: BigInt(2 + (i % 5)),
      exportCount: BigInt(i % 3),
      commentRatio: ExactF64.fromNumber(0.25),
      isPureForm: i % 2 === 0,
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

async function runCli(argv: string[]) {
  const out = makeBufferStream();
  const err = makeBufferStream();
  const exitCode = await cliMain(argv, { stdout: out.stream as any, stderr: err.stream as any });
  return { exitCode, stdout: out.output(), stderr: err.output() };
}

// ── 1. CLI Entrypoint Wiring (`src/cli.mts` -> `cli-runner.mts`) ─────────────

test('AWAI-535 CLI wiring: yataverse snapshot-v2 & ontology --snapshot-v2 dispatch (positive + negative + backward compat)', async () => {
  const tmpDir = mkdtempSync(path.join(tmpdir(), 'yv-awai535-cli-'));
  try {
    const datasetPath = path.join(tmpDir, 'dataset.json');
    const carPath = path.join(tmpDir, 'snap-v2.car');
    const dataset = {
      entities: Array.from({ length: 24 }, (_, idx) => ({
        eid: String(idx + 1),
        entityClass: idx % 2 === 0 ? ':kotoba/CompatModule' : ':kotoba/NativeModule',
        name: `cli.wire.${String(idx + 1).padStart(3, '0')}`,
        domain: `dom-${idx % 3}`,
        byteSize: String((idx + 1) * 100),
      })),
      edges: [
        { srcEid: '1', relKind: ':kotoba/requires', dstEid: '2' },
        { srcEid: '2', relKind: ':kotoba/requires', dstEid: '3' },
      ],
    };
    writeFileSync(datasetPath, JSON.stringify(dataset));

    // Help mentions snapshot-v2 and preserves existing ontology schema behavior
    const helpRes = await runCli(['help']);
    assert.equal(helpRes.exitCode, 0);
    assert.match(helpRes.stdout, /yataverse snapshot-v2/);

    const schemaRes = await runCli(['ontology', 'schema']);
    assert.equal(schemaRes.exitCode, 0);
    assert.ok(JSON.parse(schemaRes.stdout).operations);

    // Build via `yataverse snapshot-v2 build`
    const buildRes = await runCli(['snapshot-v2', 'build', datasetPath, '-o', carPath, '--zstd', '--column-page-size', '8']);
    assert.equal(buildRes.exitCode, 0, buildRes.stderr);
    const built = JSON.parse(buildRes.stdout) as Record<string, unknown>;
    assert.equal(built.ok, true);
    assert.equal(built.entityCount, 24);
    assert.equal(built.compression, 'per-page-zstd');
    const manifestCid = String(built.manifestCid);

    // Verify via `yataverse snapshot-v2 verify --basis`
    const verifyRes = await runCli(['snapshot-v2', 'verify', carPath, '--basis', manifestCid]);
    assert.equal(verifyRes.exitCode, 0, verifyRes.stderr);
    const verified = JSON.parse(verifyRes.stdout) as Record<string, unknown>;
    assert.equal(verified.version, 'v2');
    assert.equal(verified.manifestCid, manifestCid);

    // Inspect via `yataverse ontology snapshot-v2 inspect` & `--snapshot-v2` flag form
    const inspectSub = await runCli(['ontology', 'snapshot-v2', 'inspect', carPath]);
    assert.equal(inspectSub.exitCode, 0, inspectSub.stderr);
    assert.equal((JSON.parse(inspectSub.stdout) as Record<string, unknown>).manifestCid, manifestCid);

    const verifyFlag = await runCli(['ontology', 'verify', carPath, '--snapshot-v2', '--basis', manifestCid]);
    assert.equal(verifyFlag.exitCode, 0, verifyFlag.stderr);
    assert.equal((JSON.parse(verifyFlag.stdout) as Record<string, unknown>).manifestCid, manifestCid);

    // SQL via `yataverse snapshot-v2 sql`
    const sqlRes = await runCli([
      'snapshot-v2', 'sql', carPath,
      '--basis', manifestCid,
      '--columns', 'eid,name,byte_size',
      '--query', 'SELECT eid, name FROM entities WHERE eid <= 3 ORDER BY eid ASC',
    ]);
    assert.equal(sqlRes.exitCode, 0, sqlRes.stderr);
    const sqlData = JSON.parse(sqlRes.stdout) as { rowCount: number; rows: Array<Record<string, unknown>> };
    assert.equal(sqlData.rowCount, 3);
    assert.equal(sqlData.rows[0].name, 'cli.wire.001');

    // Cost-based pushdown query via `yataverse snapshot-v2 query`
    const queryRes = await runCli([
      'snapshot-v2', 'query', carPath,
      '--traverse', '1', '--rel', ':kotoba/requires', '--hops', '2', '--columns', 'eid,name',
    ]);
    assert.equal(queryRes.exitCode, 0, queryRes.stderr);
    const queryData = JSON.parse(queryRes.stdout) as {
      rows: Array<Record<string, unknown>>;
      receipt: { schema: string; chosenOperator: string; basisCid: string };
    };
    assert.equal(queryData.receipt.schema, PLAN_RECEIPT_SCHEMA);
    assert.equal(queryData.receipt.chosenOperator, 'paged-csr-handle-join');
    assert.equal(queryData.receipt.basisCid, manifestCid);
    assert.equal(queryData.rows.length, 2);

    // Negative cases: basis mismatch & unknown subcommand fail closed with exitCode 1
    const mismatchRes = await runCli([
      'snapshot-v2', 'verify', carPath, '--basis', 'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
    ]);
    assert.equal(mismatchRes.exitCode, 1);
    assert.equal((JSON.parse(mismatchRes.stderr) as Record<string, unknown>).code, ':snapshot-v2/basis-cid-mismatch');

    const badSubRes = await runCli(['snapshot-v2', 'not-a-subcommand']);
    assert.equal(badSubRes.exitCode, 1);
    assert.equal((JSON.parse(badSubRes.stderr) as Record<string, unknown>).code, ':cli/unknown-command');
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ── 2. OSDK Server Wiring (`src/osdk/server.mts` -> `osdk-server-adapter.mts`) ─

test('AWAI-535 OSDK server wiring: opt-in persistence snapshot-v2 routes, live commit mirror, & legacy/resident isolation', async () => {
  const awaiFsModel = JSON.parse(
    readFileSync(path.join(REPO_ROOT, 'src/osdk/fixtures/awai-fs.model.json'), 'utf8'),
  ) as OntologyModel;

  // A. Opt-in snapshot-v2 persistence on ephemeral loopback port 0 (never touches 8788)
  const server = await startOsdkServer({
    models: [awaiFsModel],
    token: TEST_TOKEN,
    port: 0,
    seed: false,
    persistence: 'snapshot-v2',
  });
  const authHeaders = { authorization: `Bearer ${TEST_TOKEN}` };
  try {
    assert.ok(server.snapshotV2Stores?.has('awai-fs'));
    assert.notEqual(server.port, 8788);

    // /healthz advertises snapshot-v2 when opted in
    const healthRes = await fetch(`${server.url}healthz`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json() as Record<string, unknown>;
    assert.equal(health.ok, true);
    assert.equal(health.persistence, 'snapshot-v2');

    // Empty branch descriptor + 404 on CAR export before first commit
    const desc0Res = await fetch(`${server.url}api/v2/ontologies/awai-fs/snapshotV2`, { headers: authHeaders });
    assert.equal(desc0Res.status, 200);
    const desc0 = await desc0Res.json() as Record<string, unknown>;
    assert.equal(desc0.persistence, 'snapshot-v2');
    assert.equal(desc0.commitCid, null);

    const emptyCarRes = await fetch(`${server.url}api/v2/ontologies/awai-fs/snapshotV2/car`, { headers: authHeaders });
    assert.equal(emptyCarRes.status, 404);
    assert.equal((await emptyCarRes.json() as Record<string, unknown>).errorName, 'SnapshotV2EmptyBranch');

    // Commit objects into OntologyStore -> automatically mirrored to SnapshotV2OsdkStoreAdapter
    const mainStore = server.stores.get('awai-fs')!;
    mainStore.commit([
      {
        type: 'addObject',
        objectType: 'PrivateForestRoot',
        row: {
          rootObjectId: 'root-535',
          ownerDid: 'did:key:awai535',
          wnfsSpecVersion: '0.3.0',
          cidHash: 'sha2-256',
          rootCid: 'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
          nonceBytes: 24,
          blockCount: 12,
          sealedAt: '2026-12-16T00:00:00Z',
        },
      },
      {
        type: 'addObject',
        objectType: 'CiphertextPack',
        row: {
          packId: 'pack-535',
          rootObjectId: 'root-535',
          carVersion: 'carv2',
          cidHash: 'sha2-256',
          blockCount: 12,
          byteLength: 65536,
          maxBlockPlaintextBytes: 16384,
          verified: true,
          recordedAt: '2026-12-16T00:05:00Z',
        },
      },
    ]);

    // Modify mirrored row to verify update mirroring
    mainStore.commit([
      {
        type: 'modifyObject',
        objectType: 'CiphertextPack',
        primaryKey: 'pack-535',
        values: { byteLength: 98304 },
      },
    ]);

    const desc1Res = await fetch(`${server.url}api/v2/ontologies/awai-fs/snapshotV2`, { headers: authHeaders });
    assert.equal(desc1Res.status, 200);
    const desc1 = await desc1Res.json() as Record<string, unknown>;
    assert.equal(typeof desc1.commitCid, 'string');
    assert.equal(typeof desc1.basisCid, 'string');
    assert.ok(Number(desc1.archiveBytes) > 0);

    // Export sealed CARv2 archive bytes
    const carRes = await fetch(`${server.url}api/v2/ontologies/awai-fs/snapshotV2/car`, { headers: authHeaders });
    assert.equal(carRes.status, 200);
    assert.equal(carRes.headers.get('content-type'), CAR_CONTENT_TYPE);
    assert.equal(carRes.headers.get('x-yataverse-basis-cid'), desc1.basisCid);
    assert.equal(carRes.headers.get('x-yataverse-commit-cid'), desc1.commitCid);
    const carBytes = new Uint8Array(await carRes.arrayBuffer());
    assert.equal(isCarV2Bytes(carBytes), true);

    // Execute basis-pinned SQL over mirrored snapshot/v2 state
    const sqlRes = await fetch(`${server.url}api/v2/ontologies/awai-fs/snapshotV2/sql`, {
      method: 'POST',
      headers: { ...authHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'SELECT packId, byteLength FROM CiphertextPack WHERE verified = true' }),
    });
    assert.equal(sqlRes.status, 200);
    const sqlBody = await sqlRes.json() as { basisCid: string; commitCid: string; rowCount: number; rows: Array<Record<string, unknown>> };
    assert.equal(sqlBody.basisCid, desc1.basisCid);
    assert.equal(sqlBody.commitCid, desc1.commitCid);
    assert.equal(sqlBody.rowCount, 1);
    assert.equal(sqlBody.rows[0].packId, 'pack-535');
    assert.equal(sqlBody.rows[0].byteLength, 98304);

    // Negative cases: missing auth, bad method, invalid SQL
    const unauthRes = await fetch(`${server.url}api/v2/ontologies/awai-fs/snapshotV2`);
    assert.equal(unauthRes.status, 401);

    const badMethodRes = await fetch(`${server.url}api/v2/ontologies/awai-fs/snapshotV2`, {
      method: 'POST',
      headers: { ...authHeaders, 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(badMethodRes.status, 405);

    const badSqlRes = await fetch(`${server.url}api/v2/ontologies/awai-fs/snapshotV2/sql`, {
      method: 'POST',
      headers: { ...authHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'DROP TABLE CiphertextPack' }),
    });
    assert.equal(badSqlRes.status, 400);
    assert.equal((await badSqlRes.json() as Record<string, unknown>).errorName, 'InvalidSqlQuery');
  } finally {
    await server.close();
  }

  // B. Legacy default & resident profile keep snapshotV2 completely disabled (zero regression)
  for (const cfg of [
    { profile: 'full' as const, persistence: undefined },
    { profile: 'resident' as const, persistence: 'snapshot-v2' as const },
  ]) {
    const legacyServer = await startOsdkServer({
      models: [awaiFsModel],
      token: TEST_TOKEN,
      port: 0,
      seed: false,
      profile: cfg.profile,
      ...(cfg.persistence ? { persistence: cfg.persistence } : {}),
    });
    try {
      assert.equal(legacyServer.snapshotV2Stores, undefined);
      const h = await (await fetch(`${legacyServer.url}healthz`)).json() as Record<string, unknown>;
      assert.equal(Object.hasOwn(h, 'persistence'), false);
      const notFound = await fetch(`${legacyServer.url}api/v2/ontologies/awai-fs/snapshotV2`, { headers: authHeaders });
      assert.equal(notFound.status, 404);
    } finally {
      await legacyServer.close();
    }
  }
});

// ── 3. Worker ObjectSet Wiring (`worker/src/` -> `foundry-object-set-adapter.mts`) ─

test('AWAI-535 Worker ObjectSet wiring: format dispatch, B2 Range /ontology/v2/object-sets/:packCid, negative guards, & zero node:* adapter', async () => {
  // Static check: foundry-object-set-adapter.mts has zero node:* imports (workerd-safe)
  const adapterSrc = readFileSync(path.join(REPO_ROOT, 'src/snapshot-v2/foundry-object-set-adapter.mts'), 'utf8');
  assert.equal(/from ['"]node:/.test(adapterSrc), false, 'foundry-object-set-adapter.mts must have zero node:* imports');

  // Build a real 320-entity CARv2 snapshot/v2 archive with Column DAG + Paged CSR
  const { entities, edges, schemaCid } = makeSampleEntities(320);
  const written = writeSnapshotV2({
    oacSchemaCid: schemaCid,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true, columnPageSize: 32, csrPageSize: 64 },
  });
  const archive = written.carv2.archiveBytes;
  const packCid = rawCid(archive);
  assert.equal(detectSnapshotContainerFormat(archive), 'carv2');

  // A. Direct format-aware Worker dispatcher (`dispatchWorkerCarObjectSet`)
  const v2View = await dispatchWorkerCarObjectSet(archive, {
    eidRange: { lo: 1n, hi: 17n },
    columns: ['eid', 'name', 'byte_size'],
    includeCsrLinkTables: true,
    maxRows: 64,
  });
  assert.equal((v2View as { format: string }).format, 'snapshot-v2');
  const directLoad = await querySnapshotV2ObjectSetView(v2View as Awaited<ReturnType<typeof openCarObjectSetV2>>, {
    operation: 'loadObjects',
    objectType: 'entities',
    where: { name: 'wire.mod.0001' },
  });
  assert.equal(directLoad.returnedCount, 1);
  assert.equal(directLoad.data[0].eid, 1);

  // CARv1 routes cleanly to v1 fallback; garbage fails closed with StoreError
  const specJson = JSON.parse(readFileSync(path.join(REPO_ROOT, 'examples/storage-formats/spec.json'), 'utf8'));
  const v1Snap = buildOntologySnapshot(specJson);
  let fallbackUsed = false;
  const v1Res = await dispatchWorkerCarObjectSet(v1Snap.carBytes, {
    openV1Fallback: () => {
      fallbackUsed = true;
      return { format: 'snapshot-v1', rootCid: v1Snap.rootCid };
    },
  });
  assert.equal(fallbackUsed, true);
  assert.equal((v1Res as { format: string }).format, 'snapshot-v1');

  await assert.rejects(
    () => dispatchWorkerCarObjectSet(new Uint8Array([0xff, 0x00, 0x11, 0x22])),
    (err: unknown) => err instanceof StoreError && err.status === 400 && err.errorName === 'UnsupportedObjectSetContainer',
  );

  // B. End-to-end Worker HTTP route: PUT /ontology/v2/packs/:packCid -> POST /ontology/v2/object-sets/:packCid
  const s = fakeStore();
  const env = { ...ENV };
  const deps = { fetchImpl: s.fetchImpl, now: NOW };

  const putRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/packs/${packCid}`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${TOKEN}`,
        'content-type': CAR_CONTENT_TYPE,
      },
      body: archive,
    }),
    env,
    deps,
  );
  assert.equal(putRes.status, 201, await putRes.clone().text());

  const postObjSet = (body: unknown, overrideEnv: Record<string, unknown> = env) =>
    handle(
      new Request(`https://yataverse.com/ontology/v2/object-sets/${packCid}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      overrideEnv,
      deps,
    );

  // 1. Partial-range loadObjects with eidRange + columns + where
  const loadRes = await postObjSet({
    operation: 'loadObjects',
    objectType: 'entities',
    eidRange: { lo: 1, hi: 17 },
    columns: ['eid', 'name', 'byte_size'],
    where: { name: 'wire.mod.0002' },
    limit: 10,
  });
  assert.equal(loadRes.status, 200, await loadRes.clone().text());
  assert.ok(Number(loadRes.headers.get(HEADER_B2_RANGE_REQUESTS)) >= 1);
  const b2BytesRead = Number(loadRes.headers.get(HEADER_B2_BYTES_READ));
  assert.ok(b2BytesRead > 0 && b2BytesRead < archive.length, `expected partial B2 range read (${b2BytesRead} < ${archive.length})`);
  const loadBody = await loadRes.json() as Record<string, any>;
  assert.equal(loadBody.ok, true);
  assert.equal(loadBody.format, 'snapshot-v2');
  assert.equal(loadBody.manifestCid, written.manifestCid);
  assert.equal(loadBody.returnedCount, 1);
  assert.equal(loadBody.data[0].eid, 2);

  // 2. getObject
  const getRes = await postObjSet({
    operation: 'getObject',
    objectType: 'entities',
    primaryKey: 3,
    eidRange: { lo: 1, hi: 17 },
    columns: ['eid', 'name'],
  });
  assert.equal(getRes.status, 200);
  const getBody = await getRes.json() as Record<string, any>;
  assert.equal(getBody.found, true);
  assert.equal(getBody.data.name, 'wire.mod.0003');

  // 3. countObjects
  const countRes = await postObjSet({
    operation: 'countObjects',
    objectType: 'entities',
    eidRange: { lo: 1, hi: 17 },
    columns: ['eid'],
  });
  assert.equal(countRes.status, 200);
  assert.equal((await countRes.json() as Record<string, any>).count, 16);

  // 4. followLink + traverse2Hop via Paged CSR
  const followRes = await postObjSet({
    operation: 'followLink',
    linkType: 'requires',
    sourceEid: 1,
    eidRange: { lo: 1, hi: 17 },
    columns: ['eid', 'name'],
    includeCsrLinkTables: true,
  });
  assert.equal(followRes.status, 200);
  const followBody = await followRes.json() as Record<string, any>;
  assert.equal(followBody.count, 1);
  assert.equal(followBody.data[0].eid, 2);

  const travRes = await postObjSet({
    operation: 'traverse2Hop',
    startEid: 1,
    relKind: ':kotoba/requires',
    eidRange: { lo: 1, hi: 17 },
    columns: ['eid'],
  });
  assert.equal(travRes.status, 200);
  const travBody = await travRes.json() as Record<string, any>;
  assert.deepEqual(travBody.targetEids, ['2', '3']);

  // 5. SQL via ObjectSet v2 route
  const sqlRes = await postObjSet({
    operation: 'sql',
    query: 'SELECT eid, name FROM entities WHERE eid <= 3 ORDER BY eid ASC',
    eidRange: { lo: 1, hi: 17 },
    columns: ['eid', 'name'],
  });
  assert.equal(sqlRes.status, 200);
  const sqlBody = await sqlRes.json() as Record<string, any>;
  assert.equal(sqlBody.rowCount, 3);
  assert.equal(sqlBody.rows[0].name, 'wire.mod.0001');

  // Negative cases on Worker ObjectSet route:
  // - maxRows scan limit exceeded -> 400 ObjectSetScanLimitExceeded
  const tightRes = await postObjSet({
    operation: 'loadObjects',
    objectType: 'entities',
    eidRange: { lo: 1, hi: 17 },
    columns: ['eid'],
    maxRows: 4,
  });
  assert.equal(tightRes.status, 400);
  assert.equal((await tightRes.json() as Record<string, any>).error, 'ObjectSetScanLimitExceeded');

  // - Unknown objectType -> 404 ObjectTypeNotFound
  const missingTypeRes = await postObjSet({
    operation: 'countObjects',
    objectType: 'DoesNotExist',
    eidRange: { lo: 1, hi: 17 },
    columns: ['eid'],
  });
  assert.equal(missingTypeRes.status, 404);
  assert.equal((await missingTypeRes.json() as Record<string, any>).error, 'ObjectTypeNotFound');

  // - Unknown operation -> 400 UnsupportedObjectSetOperation
  const badOpRes = await postObjSet({ operation: 'deleteEverything', eidRange: { lo: 1, hi: 17 }, columns: ['eid'] });
  assert.equal(badOpRes.status, 400);
  assert.equal((await badOpRes.json() as Record<string, any>).error, 'UnsupportedObjectSetOperation');

  // - Wrong HTTP method -> 405
  const getMethodRes = await handle(
    new Request(`https://yataverse.com/ontology/v2/object-sets/${packCid}`, { method: 'GET' }),
    env,
    deps,
  );
  assert.equal(getMethodRes.status, 405);

  // - READ_DENY_CIDS enforced fail-closed (451) BEFORE touching B2
  const deniedRes = await postObjSet(
    { operation: 'countObjects', objectType: 'entities' },
    { ...env, READ_DENY_CIDS: packCid },
  );
  assert.equal(deniedRes.status, 451);
});
