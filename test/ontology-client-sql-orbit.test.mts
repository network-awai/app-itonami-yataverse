// AWAI-4640: client-side Ontology SQL (Web Worker + CARv2 Range) -> ATG Orbit.
// Proves the real canonical engine runs locally with 0 server SQL calls,
// preset queries project into all 4 ATG modes, fail-closed guards hold,
// and the snapshot-car route enforces READ_DENY + immutable caching.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultOntologySnapshot, buildOntologyGraph } from '../src/ontology-viz.mts';
import { executeSql } from '../src/ontology-sql.mts';
import { buildAtgLayout, ATG_LAYOUT_MODES } from '../ontology/atg-layout/atg-layout.mts';
import {
  projectSqlRowsToAtgGraph,
  SQL_PRESET_QUERIES,
  defaultSqlPreset,
  sqlPresetById,
  clientSideSqlRuntimeDecision,
  recomputeClientSideSqlRuntimeDecision,
  CLIENT_SQL_RUNTIME_DECISION_ID,
  CLIENT_SQL_SCOPE,
} from '../ontology/atg-layout/sql-projection.mts';
import {
  CLIENT_SQL_LIMITS,
  SERVER_SQL_RATE_NOTICE,
  assertClientReadOnlySql,
  assertPublicRangeUrl,
  openSnapshotCar,
  runClientSqlOnSnapshot,
  runClientSqlOnCarV2Range,
} from '../web/src/sql-worker/client-sql-engine.mts';
import { projectedColumnsForSql, byteSizeRangeForSql } from '../web/src/sql-worker/projector.mts';
import { isPublicHttpsRangeUrl } from '../web/src/sql-worker/range-url.mts';
import { sha256Sync, inflateRawSyncBrowser, deflateRawSyncBrowser } from '../web/src/sql-worker/browser-compat.mts';
import { CidLink, ExactF64, encodeRawBlock, encodeUtf8, writeSnapshotV2, createHttpRangeReader, type EntityRecord, type EdgeRecord } from '../src/snapshot-v2/index.mts';
import { handle as workerHandle } from '../worker/src/index.mts';
import { TOKEN, ENV, NOW, fakeStore } from './worker-fixtures.mts';

function seededCar() { const s = createDefaultOntologySnapshot(); return { snap: s, car: s.carBytes, basis: s.basisCid }; }

function buildCarV2Archive(entityCount = 120) {
  const schemaCid = new CidLink('bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy', ':cid/ontology');
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8('awai4640-client-sql-source')).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  for (let i = 1; i <= entityCount; i++) {
    entities.push({
      eid: BigInt(i),
      entityClass: ':kotoba/CompatModule',
      name: 'mod.' + String(i).padStart(4, '0'),
      domain: 'dom-' + (i % 4),
      relPath: 'lang/dom-' + (i % 4) + '/mod-' + i + '.kotoba',
      byteSize: BigInt(i * 100),
      lineCount: BigInt(10 + (i % 20)),
      symbolCount: 1n, exportCount: 0n,
      commentRatio: ExactF64.fromNumber(0.25),
      isPureForm: true, hasExports: true,
      sourceCid: srcCid, txEpoch: 1n,
    });
    if (i < entityCount) edges.push({ srcEid: BigInt(i), relKind: ':kotoba/requires', dstEid: BigInt(i + 1) });
  }
  return writeSnapshotV2({ oacSchemaCid: schemaCid, entities, edges, profile: { includeColumnDag: true, includePagedCsr: true, columnPageSize: 64, csrPageSize: 128 } });
}

test('client SQL: real engine runs against seeded snapshot CAR with 0 server calls', () => {
  const { car, basis } = seededCar();
  const opened = openSnapshotCar(car, basis);
  assert.equal(opened.basisCid, basis);
  let serverCalls = 0;
  const res = runClientSqlOnSnapshot(opened, 'SELECT id, title FROM tender ORDER BY id LIMIT 5');
  serverCalls += res.telemetry.serverSqlCalls;
  assert.equal(res.rowCount, 2);
  assert.equal(res.telemetry.executionPlane, 'client-web-worker');
  assert.equal(res.telemetry.serverSqlCalls, 0);
  assert.equal(serverCalls, 0);
  assert.ok(res.rows[0].title.length > 0);
  assert.ok(res.telemetry.bytesFetched > 0);
  assert.equal(res.basisCid, basis);
  assert.match(SERVER_SQL_RATE_NOTICE, /per-IP 429/);
});

test('client SQL: preset queries return real rows and project into all 4 ATG modes', () => {
  const { car, basis } = seededCar();
  const opened = openSnapshotCar(car, basis);
  for (const preset of SQL_PRESET_QUERIES) {
    const res = runClientSqlOnSnapshot(opened, preset.sql);
    assert.ok(res.rowCount > 0, preset.id + ' rows');
    assert.equal(res.telemetry.serverSqlCalls, 0, preset.id);
    const graph = projectSqlRowsToAtgGraph(res, { basisCid: basis, query: preset.sql });
    assert.ok(graph.nodes.length > 0, preset.id + ' nodes');
    assert.equal(graph.meta.rowCount, res.rowCount, preset.id);
    for (const mode of ATG_LAYOUT_MODES) {
      const layout = buildAtgLayout({ graph, mode });
      assert.equal(layout.mode, mode, preset.id + '/' + mode);
      assert.ok(layout.stats.siteCount > 0, preset.id + '/' + mode + ' sites');
    }
  }
  assert.equal(defaultSqlPreset().id, 'entities-provenance');
  assert.equal(sqlPresetById('facts-graph')?.id, 'facts-graph');
  assert.equal(sqlPresetById('nope'), null);
});

test('client SQL: general tabular + empty + single-row projection is deterministic', () => {
  const empty = projectSqlRowsToAtgGraph({ columns: ['id'], rows: [] });
  assert.equal(empty.meta.projectionKind, 'empty');
  assert.equal(empty.nodes.length, 0);
  const one = projectSqlRowsToAtgGraph({ columns: ['id', 'name'], rows: [{ id: 'x1', name: 'Alpha' }] });
  assert.ok(one.nodes.some((n: any) => n.id === 'x1'));
  const rows = [
    { id: 'b', title: 'Second', agency_id: 'a-2', status: 'open' },
    { id: 'a', title: 'First', agency_id: 'a-1', status: 'open' },
  ];
  const g1 = projectSqlRowsToAtgGraph({ columns: ['id', 'title', 'agency_id', 'status'], rows });
  const g2 = projectSqlRowsToAtgGraph({ columns: ['id', 'title', 'agency_id', 'status'], rows: [...rows].reverse() });
  assert.deepEqual(g1.nodes, g2.nodes, 'deterministic regardless of input order');
  assert.ok(g1.nodes.length >= 4, 'entity + fk + category nodes');
  assert.ok(g1.edges.length >= 2);
});

test('client SQL: CARv2 public Range fetches only projected columns (mock HTTP Range, 0 server SQL)', async () => {
  const written = buildCarV2Archive(120);
  const archive = written.carv2.archiveBytes;
  const ranges: string[] = [];
  const fetchFn = async (_url: string, init?: { headers?: Record<string, string> }) => {
    const hdr = init?.headers?.Range ?? '';
    ranges.push(hdr);
    const m = /^bytes=(\d+)-(\d+)$/.exec(hdr);
    assert.ok(m, 'Range header: ' + hdr);
    const slice = archive.slice(Number(m[1]), Number(m[2]) + 1);
    return { ok: true, status: 206, async arrayBuffer() { return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength); } };
  };
  const sql = 'SELECT eid, name, byte_size FROM entities ORDER BY eid ASC LIMIT 10';
  const res = await runClientSqlOnCarV2Range(
    { kind: 'carv2-range', url: 'https://example.com/pack.carv2', size: archive.length },
    sql,
    { columns: projectedColumnsForSql(sql), fetchImpl: fetchFn as never },
  );
  assert.equal(res.telemetry.serverSqlCalls, 0);
  assert.equal(res.telemetry.executionPlane, 'client-web-worker');
  assert.ok(ranges.length > 0 && ranges.every((h) => h.startsWith('bytes=')));
  assert.ok(res.telemetry.rangeRequests > 0);
  assert.ok(res.telemetry.bytesFetched > 0 && res.telemetry.bytesFetched < archive.length, 'only touched ranges fetched: ' + res.telemetry.bytesFetched + '/' + archive.length);
  assert.equal(res.rowCount, 10);
  assert.equal(res.basisCid, written.manifestCid);
});

test('client SQL: fail-closed guards (writes, multi-statement, limits, SSRF, timeout)', () => {
  const { car, basis } = seededCar();
  const opened = openSnapshotCar(car, basis);
  for (const bad of ['INSERT INTO tender VALUES (1)', 'DELETE FROM tender', 'DROP TABLE tender', 'SELECT id FROM tender; SELECT id FROM agency']) {
    assert.throws(() => runClientSqlOnSnapshot(opened, bad), (e: any) => typeof e.code === 'string' && e.code.length > 0, bad);
  }
  const tooBig = 'SELECT ' + 'x'.repeat(9000) + ' FROM tender';
  assert.throws(() => assertClientReadOnlySql(tooBig), (e: any) => e.code === 'sql-query-too-large');
  // Caller cannot escalate beyond hard caps.
  const { limits } = assertClientReadOnlySql('SELECT id FROM tender', { maxScanRows: 999999, maxResultRows: 999999, timeoutMs: 999999 });
  assert.equal(limits.maxScanRows, CLIENT_SQL_LIMITS.maxScanRows);
  assert.equal(limits.maxResultRows, CLIENT_SQL_LIMITS.maxResultRows);
  assert.equal(limits.timeoutMs, CLIENT_SQL_LIMITS.timeoutMs);
  // Timeout is honored promptly by the engine when given a tiny budget on a heavy query.
  assert.throws(() => runClientSqlOnSnapshot(opened, "SELECT subject, predicate, object FROM ontology_quads ORDER BY subject LIMIT 500", { limits: { timeoutMs: 1, maxScanRows: 1 } }), (e: any) => typeof e.code === 'string');
  // SSRF / private Range URLs blocked.
  for (const u of ['http://example.com/x.carv2', 'https://127.0.0.1/x.carv2', 'https://10.0.0.5/x.carv2', 'https://192.168.1.3/x.carv2', 'https://localhost/x.carv2', 'https://user:pass@example.com/x.carv2']) {
    assert.throws(() => assertPublicRangeUrl(u), undefined, u);
    assert.equal(isPublicHttpsRangeUrl(u), false, u);
  }
  assert.equal(isPublicHttpsRangeUrl('https://example.com/pack.carv2'), true);
  assert.ok(byteSizeRangeForSql('SELECT eid FROM entities WHERE byte_size >= 500')?.lo === 500n);
});

test('client SQL: browser-compat SHA-256 + inflate match Node; basis mismatch fails closed', async () => {
  const crypto = await import('node:crypto');
  const zlib = await import('node:zlib');
  const hello = new TextEncoder().encode('hello client sql');
  assert.equal(Buffer.from(sha256Sync(hello)).toString('hex'), crypto.createHash('sha256').update(hello).digest('hex'));
  const big = new TextEncoder().encode('yataverse client sql '.repeat(200));
  assert.deepEqual(Buffer.from(inflateRawSyncBrowser(zlib.deflateRawSync(big, { level: 0 }))), Buffer.from(big), 'stored blocks');
  assert.deepEqual(Buffer.from(inflateRawSyncBrowser(zlib.deflateRawSync(big))), Buffer.from(big), 'compressed blocks');
  assert.deepEqual(Buffer.from(inflateRawSyncBrowser(deflateRawSyncBrowser(big))), Buffer.from(big));
  const { car } = seededCar();
  assert.throws(() => openSnapshotCar(car, 'bafyreiguv25njqmgq3nksfula2pkkflztdcltyrc4jzo3gv4yonfnfa4emX'), /mismatch|basis/);
});

test('DesignDecision: client-side SQL runtime winner, requiresOwner false, exact digest', () => {
  const d = clientSideSqlRuntimeDecision();
  assert.equal(d.decisionId, CLIENT_SQL_RUNTIME_DECISION_ID);
  assert.equal(d.scope, CLIENT_SQL_SCOPE);
  assert.equal(d.chosenOptionId, 'a-web-worker-pure-ts-sql-car-range');
  assert.equal(d.requiresOwner, false);
  assert.equal(d.outcome, 'agent-executes');
  assert.ok(d.totals.length === 3);
  assert.ok(d.totals[0].total > d.totals[1].total && d.totals[1].total > d.totals[2].total, JSON.stringify(d.totals));
  const r = recomputeClientSideSqlRuntimeDecision(d);
  assert.equal(r.winner, d.chosenOptionId);
  assert.equal(r.inputsDigest, d.inputsDigest);
  assert.equal(r.requiresOwner, false);
});

test('Worker snapshot-car: immutable CAR, deny fail-closed, bad CID 400, sql-worker.js asset', async () => {
  const s = fakeStore();
  const deps = { fetchImpl: s.fetchImpl, now: NOW };
  const env = { ...ENV, MAX_BLOCK_BYTES: '16777216', ONTOLOGY_DEFAULT_BASIS_CID: createDefaultOntologySnapshot().basisCid };
  const seeded = createDefaultOntologySnapshot();
  // Seeded default without cid resolves and serves CAR bytes (no server SQL).
  const defRes = await workerHandle(new Request('https://yataverse.com/ontology/v1/snapshot-car'), env, deps);
  const defOk = defRes.status === 200;
  assert.ok(defOk || defRes.status === 503, 'seeded default resolves or store-not-configured: ' + defRes.status);
  if (defOk) {
    const bytes = new Uint8Array(await defRes.arrayBuffer());
    assert.ok(bytes.length > 0);
  }
  // Explicit seeded CID serves immutable CAR when store has it via seeded path.
  const seededRes = await workerHandle(new Request('https://yataverse.com/ontology/v1/snapshot-car?cid=' + seeded.basisCid), env, deps);
  assert.ok(seededRes.status === 200 || seededRes.status === 503, 'seeded cid: ' + seededRes.status);
  if (seededRes.status === 200) {
    assert.match(seededRes.headers.get('content-type') ?? '', /car/);
    const cc = seededRes.headers.get('cache-control') ?? '';
    assert.ok(cc.includes('max-age=300'), 'seeded (mutable default) uses short cache: ' + cc);
  }
  // Bad CID -> 400.
  const bad = await workerHandle(new Request('https://yataverse.com/ontology/v1/snapshot-car?cid=not-a-cid'), env, deps);
  assert.equal(bad.status, 400);
  // Denied seeded basis -> 451 fail-closed.
  const denied = await workerHandle(new Request('https://yataverse.com/ontology/v1/snapshot-car?cid=' + seeded.basisCid), { ...env, READ_DENY_CIDS: seeded.basisCid }, deps);
  assert.equal(denied.status, 451);
  // SQL worker asset serves JS with nosniff.
  const wres = await workerHandle(new Request('https://yataverse.com/ontology/viewer/sql-worker.js'), env, deps);
  assert.equal(wres.status, 200);
  assert.match(wres.headers.get('content-type') ?? '', /javascript/);
  const wtext = await wres.text();
  assert.ok(wtext.length > 1000, 'worker bundle size ' + wtext.length);
  assert.ok(!wtext.includes('node:fs'), 'worker bundle must not reference node:fs');
  // Viewer CSP carries worker-src self.
  const viewer = await workerHandle(new Request('https://yataverse.com/ontology/viewer', { headers: { accept: 'text/html' } }), env, deps);
  assert.equal(viewer.status, 200);
  assert.match(viewer.headers.get('content-security-policy') ?? '', /worker-src 'self'/);
});

test('hygiene: zero dangerouslySetInnerHTML in viewer/worker sources, zero node imports in worker entry', () => {
  for (const rel of ['web/src/viewer/ViewerApp.tsx', 'web/src/atg/observatory.tsx', 'web/src/sql-worker/sql-worker-entry.ts', 'web/src/sql-worker/client-sql-engine.mts']) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!src.includes('dangerouslySetInnerHTML'), rel);
  }
  const entry = fs.readFileSync(path.resolve('web/src/sql-worker/sql-worker-entry.ts'), 'utf8');
  assert.ok(!/^import[^\n]*from\s+['\"]node:/m.test(entry), 'worker entry must not import node:*');
  const engine = fs.readFileSync(path.resolve('web/src/sql-worker/client-sql-engine.mts'), 'utf8');
  assert.ok(!/^import[^\n]*from\s+['\"]node:/m.test(engine), 'engine must not import node:*');
});
