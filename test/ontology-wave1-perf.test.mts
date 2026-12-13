import { FOUNDRY_SNAPSHOT_LIMITS as foundryLimits } from '../src/osdk/snapshot-limits.mts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  encodeDagCbor,
  encodeDagCborChunks,
  decodeDagCbor,
  decodeDagCborWithLinks,
  linksIn,
  validateDagCbor,
  DagCborError,
} from '../src/dag-cbor.mts';
import { verifyWritableBlock, checkWritableBlock } from '../src/block.mts';
import { cidFor, cidToBytes, cidFromBytes, CODEC_DAG_CBOR } from '../src/cid.mts';
import {
  buildOntologySnapshot,
  ROW_PROVENANCE,
  snapshotFactRows,
  verifyOntologySnapshot,
  toDagCborSafe,
  fromDagCborSafe,
  isDenseNumericVector,
  DEFAULT_LIMITS,
  OntologyError,
} from '../src/ontology.mts';
import { executeSql, DEFAULT_SQL_LIMITS } from '../src/ontology-sql.mts';
import { handle as workerHandle } from '../worker/src/index.mts';
import {
  WORKER_SNAPSHOT_LIMITS,
  WORKER_SQL_LIMITS,
  SNAPSHOT_CACHE_HEADER,
  SNAPSHOT_CACHE_MAX_ENTRIES,
  clearSnapshotCache,
  getSnapshotCacheStats,
} from '../worker/src/ontology.mts';
import { ENV, NOW, fakeStore } from './worker-fixtures.mts';

const h = (s) => Buffer.from(s.replace(/\s+/g, ''), 'hex');

test('Wave 1A.1: growable Uint8Array DAG-CBOR encoder preserves exact canonical bytes, CIDs, and strict validation', () => {
  const leafBytes = encodeDagCbor({ leaf: 'ok', count: 42 });
  const leafCid = cidFor(leafBytes, CODEC_DAG_CBOR);
  const leafCidBytes = cidToBytes(leafCid);

  const sample = {
    z: null,
    a: true,
    b: false,
    aa: [0, 23, 24, 255, 256, 65535, 65536, 4294967295, 4294967296, Number.MAX_SAFE_INTEGER, -1, -24, -25, -100000, Number.MIN_SAFE_INTEGER],
    big: 0xffffffffffffffffn,
    negBig: -0x10000000000000000n,
    utf8: '日本語🚀\uD800\uDC00\uE000',
    bin: new Uint8Array([0, 1, 2, 255]),
    link: { cid: leafCidBytes },
    emptyMap: {},
    singleKeyMap: { only: 1 },
    nestedMap: new Map([['bb', 2], ['a', 1], ['\uE000', 3], ['\uD800\uDC00', 4]]),
  };

  const encoded = encodeDagCbor(sample);
  assert.equal(validateDagCbor(encoded), null);
  const { value, links } = decodeDagCborWithLinks(encoded);
  assert.equal(links.length, 1);
  assert.equal(cidFromBytes(links[0]), leafCid);
  assert.deepEqual(links, linksIn(value));
  assert.equal(value.get('utf8'), sample.utf8);
  assert.equal(value.get('big'), 0xffffffffffffffffn);
  assert.equal(value.get('negBig'), -0x10000000000000000n);
  assert.deepEqual(value.get('aa'), sample.aa.map((n) => BigInt(n)));

  // Exact canonical CID parity on twin-schema/spec-v2.json against published receipt
  const twinSpec = JSON.parse(fs.readFileSync(path.resolve('examples/twin-schema/spec-v2.json'), 'utf8'));
  const twinReceipt = JSON.parse(fs.readFileSync(path.resolve('examples/twin-schema/publish-receipt-v2.json'), 'utf8'));
  const twinSnap = buildOntologySnapshot(twinSpec);
  assert.equal(twinSnap.basisCid, twinReceipt.roots[0]);

  // Inline strict rejections without needing post-encode decode
  assert.throws(() => encodeDagCbor(1.5), (e) => e instanceof DagCborError && e.code === 'number-not-a-safe-integer');
  assert.throws(() => encodeDagCbor(1n << 64n), (e) => e instanceof DagCborError && e.code === 'integer-out-of-range');
  assert.throws(() => encodeDagCbor({ cid: new Uint8Array(0) }), (e) => e instanceof DagCborError);
  assert.throws(() => encodeDagCbor({ cid: new Uint8Array([0x02, 0x71, 0x12, 0x20]) }), (e) => e instanceof DagCborError && e.code === 'cid-link-unsupported-version');
  assert.throws(() => encodeDagCbor(new Map([[1, 'bad']])), (e) => e instanceof DagCborError && e.code === 'map-key-not-text');
});

test('Wave 1A.1: encodeDagCbor encodes 50,000 synthetic employees + 50,000 link facts under default V8 heap without OOM', () => {
  const N = 50_000;
  const employees = new Array(N);
  const links = new Array(N);
  for (let i = 0; i < N; i++) {
    employees[i] = {
      id: `emp-${i}`,
      'ontology/type': 'employee',
      'ontology/source': 'hr.core',
      name: `Employee ${i}`,
      dept_id: `dept-${i % 100}`,
      salary: 80_000 + (i % 50_000),
    };
    links[i] = {
      id: `link-${i}`,
      'ontology/type': 'reports_to',
      'ontology/source': 'hr.core',
      from_id: `emp-${i}`,
      to_id: `emp-${Math.floor(i / 2)}`,
    };
  }
  const encoded = encodeDagCbor({
    schema: 'yataverse.ontology.facts/v1',
    version: 1,
    facts: [...employees, ...links],
  });
  assert.ok(encoded instanceof Uint8Array);
  assert.ok(encoded.byteLength > 5_000_000);
  const cid = cidFor(encoded, CODEC_DAG_CBOR);
  assert.equal(checkWritableBlock(cid, encoded), null);
});

test('Wave 1A.2: single-pass decodeDagCborWithLinks & verifyWritableBlock reject malformed CBOR and match linksIn', () => {
  const childA = encodeDagCbor({ name: 'a' });
  const childB = encodeDagCbor({ name: 'b' });
  const cidA = cidFor(childA, CODEC_DAG_CBOR);
  const cidB = cidFor(childB, CODEC_DAG_CBOR);
  const parentBytes = encodeDagCbor({
    first: { cid: cidToBytes(cidA) },
    nested: [{ cid: cidToBytes(cidB) }, { cid: cidToBytes(cidA) }],
  });
  const parentCid = cidFor(parentBytes, CODEC_DAG_CBOR);

  const singlePass = decodeDagCborWithLinks(parentBytes);
  const legacy = decodeDagCbor(parentBytes);
  assert.deepEqual(singlePass.links, linksIn(legacy.value));
  assert.deepEqual(singlePass.links.map((b) => cidFromBytes(b)), [cidA, cidB, cidA]);

  const verified = verifyWritableBlock(parentCid, parentBytes);
  assert.equal(verified.error, null);
  assert.equal(verified.codec, CODEC_DAG_CBOR);
  assert.deepEqual(verified.links.map((b) => cidFromBytes(b)), [cidA, cidB, cidA]);

  // Strict rejection of non-canonical / malformed DAG-CBOR
  const malformedCases = {
    '': 'empty',
    '0101': 'trailing-bytes',
    '1805': 'integer-not-minimal',
    '9fff': 'indefinite-length',
    'a2616201616102': 'map-keys-not-sorted',
    'a2616101616102': 'map-key-duplicate',
    'c100': 'tag-not-42',
    'd82a01': 'cid-link-not-bytes',
    'd82a4101': 'cid-link-missing-identity-prefix',
    'fb7ff8000000000000': 'float-not-finite',
  };
  for (const [hex, code] of Object.entries(malformedCases)) {
    assert.throws(
      () => decodeDagCborWithLinks(h(hex)),
      (e) => e instanceof DagCborError && e.code === code,
      `decodeDagCborWithLinks should reject ${hex} with ${code}`,
    );
    const badBytes = h(hex);
    const badCid = cidFor(badBytes, CODEC_DAG_CBOR);
    const res = verifyWritableBlock(badCid, badBytes);
    assert.equal(res.error, `not-canonical-dag-cbor:${code}`);
  }
});

test('Wave 1A.3: Worker POST /ontology/sql succeeds (200) on twin-schema-v2 (1.51 MiB), hits LRU cache, and enforces READ_DENY_CIDS on cache hit', async () => {
  clearSnapshotCache();
  const twinSpec = JSON.parse(fs.readFileSync(path.resolve('examples/twin-schema/spec-v2.json'), 'utf8'));
  const twinSnap = buildOntologySnapshot(twinSpec);
  let totalBytes = 0;
  for (const b of twinSnap.blocks.values()) totalBytes += b.length;
  assert.ok(totalBytes > 1024 * 1024, 'twin-schema-v2 should exceed old 1 MiB cap');
  assert.ok(totalBytes < WORKER_SNAPSHOT_LIMITS.maxBytes, 'twin-schema-v2 should fit under new 8 MiB cap');

  const store = fakeStore();
  let fetchCount = 0;
  const countingFetch = async (url, init) => {
    fetchCount += 1;
    return store.fetchImpl(url, init);
  };
  for (const [cid, bytes] of twinSnap.blocks) {
    store.objects.set(`ipld/${cid}`, bytes);
  }
  const deps = { fetchImpl: countingFetch, now: NOW };
  const env = { ...ENV, MAX_BLOCK_BYTES: '16777216' };

  // Request 1: cold miss -> 200 OK
  const res1 = await workerHandle(
    new Request('https://yataverse.com/ontology/sql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        basisCid: twinSnap.basisCid,
        query: 'SELECT COUNT(*) AS cnt FROM ontology_facts',
      }),
    }),
    env,
    deps,
  );
  assert.equal(res1.status, 200);
  assert.equal(res1.headers.get(SNAPSHOT_CACHE_HEADER), 'miss');
  const body1 = await res1.json();
  assert.equal(body1.ok, true);
  assert.equal(body1.basisCid, twinSnap.basisCid);
  assert.equal(body1.result.rows[0].cnt, twinSnap.facts.length);
  const fetchesAfterCold = fetchCount;
  assert.equal(fetchesAfterCold, 5);

  // Request 2: warm hit -> 200 OK with zero store fetches
  const res2 = await workerHandle(
    new Request('https://yataverse.com/ontology/sql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        basisCid: twinSnap.basisCid,
        query: 'SELECT COUNT(*) AS cnt FROM ontology_facts',
      }),
    }),
    env,
    deps,
  );
  assert.equal(res2.status, 200);
  assert.equal(res2.headers.get(SNAPSHOT_CACHE_HEADER), 'hit');
  assert.equal(fetchCount, fetchesAfterCold, 'warm LRU hit must not re-fetch blocks from store');
  const stats = getSnapshotCacheStats();
  assert.equal(stats.hits, 1);
  assert.equal(stats.misses, 1);
  assert.equal(stats.entries, 1);

  // READ_DENY_CIDS on child block MUST still fail closed with 451 even on a warm cache hit
  const deniedEnv = { ...env, READ_DENY_CIDS: twinSnap.blockCids.facts };
  const resDenied = await workerHandle(
    new Request('https://yataverse.com/ontology/sql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        basisCid: twinSnap.basisCid,
        query: 'SELECT COUNT(*) AS cnt FROM ontology_facts',
      }),
    }),
    deniedEnv,
    deps,
  );
  assert.equal(resDenied.status, 451);

  // Bounded LRU eviction when exceeding SNAPSHOT_CACHE_MAX_ENTRIES
  for (let i = 0; i < SNAPSHOT_CACHE_MAX_ENTRIES + 2; i++) {
    const small = buildOntologySnapshot({
      id: `lru-snap-${i}`,
      facts: [{ id: `f-${i}`, connectorId: 'jp.kkj', status: 'open' }],
    });
    for (const [cid, bytes] of small.blocks) store.objects.set(`ipld/${cid}`, bytes);
    const r = await workerHandle(
      new Request('https://yataverse.com/ontology/sql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ basisCid: small.basisCid, query: 'SELECT id FROM tender' }),
      }),
      env,
      deps,
    );
    assert.equal(r.status, 200);
  }
  assert.ok(getSnapshotCacheStats().entries <= SNAPSHOT_CACHE_MAX_ENTRIES);

  // Verify default SQL limits raised to 10,000 rows
  assert.equal(DEFAULT_SQL_LIMITS.maxResultRows, 10_000);
  assert.equal(DEFAULT_SQL_LIMITS.maxOutputBytes, 8 * 1024 * 1024);
  assert.equal(WORKER_SQL_LIMITS.maxResultRows, 10_000);
  assert.equal(WORKER_SQL_LIMITS.maxOutputBytes, 4 * 1024 * 1024);
});

test('Wave 1A.4: 67-char Palantir UUID RIDs & compact float[1536] vector storage without quad explosion', () => {
  const empRid = 'ri.ontology.main.object-type.4e27b225-0000-0000-0000-000000000000';
  const deptRid = 'ri.ontology.main.object-type.9a12c334-1111-2222-3333-444444444444';
  const relRid = 'ri.ontology.main.relation.7f88e110-aaaa-bbbb-cccc-dddddddddddd';
  assert.equal(empRid.length, 65);
  const full67Rid = 'ri.ontology.main.object-type.4e27b225-0000-0000-0000-000000000000ab';
  assert.equal(full67Rid.length, 67);

  // 67-char RID as objectType id and rid, plus relation RID on joinMapping
  const ridSnap = buildOntologySnapshot({
    id: 'palantir-rid-test',
    includeDefaults: false,
    objectTypes: [
      { id: full67Rid, rid: full67Rid, name: 'Employee', attributes: { name: 'string', dept_id: 'string' }, key: ['id'] },
      { id: deptRid, rid: deptRid, name: 'Department', attributes: { label: 'string' }, key: ['id'] },
    ],
    connectors: [
      { id: 'hr.emp', objectType: full67Rid },
      { id: 'hr.dept', objectType: deptRid },
    ],
    facts: [
      { id: 'e-1', connectorId: 'hr.emp', name: 'Alice', dept_id: 'd-1' },
      { id: 'd-1', connectorId: 'hr.dept', label: 'Engineering' },
    ],
    joinMappings: [
      { name: relRid, rid: relRid, leftType: full67Rid, rightType: deptRid, leftKey: 'dept_id', rightKey: 'id', kind: 'inner' },
    ],
  });
  const ridVerified = verifyOntologySnapshot(ridSnap.carBytes, { expectedBasisCid: ridSnap.basisCid });
  assert.equal(ridVerified.registry.objectTypesById.get(full67Rid).rid, full67Rid);
  assert.equal(ridVerified.joinMappings[0].rid, relRid);
  assert.equal(ridVerified.joinMappings[0].name, relRid);

  // Over 128-char ID still rejected
  assert.throws(
    () => buildOntologySnapshot({
      objectTypes: [{ id: 'a' + 'x'.repeat(128), attributes: {} }],
    }),
    (e) => e instanceof OntologyError && e.code === 'invalid-object-type-id',
  );

  // Compact vector roundtrip: number[], Float64Array, Float32Array, -0 canonicalization, non-finite rejection
  const vec1536 = Array.from({ length: 1536 }, (_, i) => (i === 0 ? -0 : Math.sin(i * 0.01) * 1.25));
  assert.equal(isDenseNumericVector(vec1536), true);
  assert.equal(isDenseNumericVector([1, 2, 3]), false);

  const safeVec = toDagCborSafe(vec1536);
  assert.equal(safeVec.$awaiType, 'vector-f64');
  assert.ok(safeVec.bytes instanceof Uint8Array);
  assert.equal(safeVec.bytes.byteLength, 1536 * 8);
  const cborVec = encodeDagCbor(safeVec);
  const roundtripVec = fromDagCborSafe(decodeDagCbor(cborVec).value);
  assert.equal(roundtripVec.length, 1536);
  assert.ok(Object.is(roundtripVec[0], 0), '-0 should canonicalize to +0');
  for (let i = 1; i < 1536; i++) assert.equal(roundtripVec[i], vec1536[i]);

  // Float32Array compact roundtrip
  const f32 = new Float32Array([0.25, -1.5, 3.75, 0]);
  const safeF32 = toDagCborSafe(f32);
  assert.equal(safeF32.$awaiType, 'vector-f32');
  assert.equal(safeF32.bytes.byteLength, 16);
  assert.deepEqual(fromDagCborSafe(decodeDagCbor(encodeDagCbor(safeF32)).value), [0.25, -1.5, 3.75, 0]);

  // Non-finite values inside vectors are refused
  assert.throws(() => toDagCborSafe([...vec1536.slice(0, 15), Number.NaN]), (e) => e instanceof OntologyError && e.code === 'non-finite-number');
  assert.throws(() => toDagCborSafe([...vec1536.slice(0, 15), Infinity]), (e) => e instanceof OntologyError && e.code === 'non-finite-number');

  // Legacy decimal-wrapped array still decodes cleanly for backwards compatibility
  const legacyWrapped = [
    { $awaiType: 'decimal', value: '0.125' },
    { $awaiType: 'decimal', value: '-2.5' },
  ];
  assert.deepEqual(fromDagCborSafe(decodeDagCbor(encodeDagCbor(legacyWrapped)).value), [0.125, -2.5]);

  // 50 employees x float[1536]: < 1 MiB CAR and < 500 quads
  const makeEmployees = (count) => Array.from({ length: count }, (_, i) => ({
    id: `emp-${i}`,
    connectorId: 'hr.vec',
    name: `Emp ${i}`,
    embedding: Array.from({ length: 1536 }, (_, j) => ((i + j) % 1000) / 1000.0 + 0.0001),
  }));
  const snap50 = buildOntologySnapshot({
    id: 'vec-50',
    includeDefaults: false,
    objectTypes: [{ id: 'employee', name: 'Employee', attributes: { name: 'string' }, key: ['id'] }],
    connectors: [{ id: 'hr.vec', objectType: 'employee' }],
    facts: makeEmployees(50),
  });
  assert.ok(snap50.carBytes.length < 1024 * 1024, `expected < 1 MiB CAR, got ${snap50.carBytes.length}`);
  assert.ok(snap50.quads.length < 500, `expected < 500 quads, got ${snap50.quads.length}`);
  const ver50 = verifyOntologySnapshot(snap50.carBytes, { expectedBasisCid: snap50.basisCid });
  assert.equal(ver50.facts[0].embedding.length, 1536);
  assert.equal(ver50.facts[0].embedding[10], snap50.facts[0].embedding[10]);

  // 1,000 employees x float[1536]: fits cleanly under DEFAULT_LIMITS (16 MiB / 100k quads)
  const snap1000 = buildOntologySnapshot({
    id: 'vec-1000',
    includeDefaults: false,
    objectTypes: [{ id: 'employee', name: 'Employee', attributes: { name: 'string' }, key: ['id'] }],
    connectors: [{ id: 'hr.vec', objectType: 'employee' }],
    facts: makeEmployees(1000),
  });
  assert.ok(snap1000.carBytes.length < DEFAULT_LIMITS.maxBytes, `expected < 16 MiB, got ${snap1000.carBytes.length}`);
  assert.ok(snap1000.quads.length < 10_000, `expected < 10k quads, got ${snap1000.quads.length}`);
});

test('Wave 1A.5: projectTables builds pkColumn, pkIndex (when unique), and lowercase->canonical columnMap', () => {
  const snap = buildOntologySnapshot({
    id: 'pk-index-test',
    objectTypes: [
      { id: 'hr.employee', name: 'Employee', attributes: { employeeCode: 'string', fullName: 'string' }, key: ['employeeCode'] },
      { id: 'note', name: 'Note', attributes: { body: 'string' }, key: [] },
    ],
    connectors: [
      { id: 'hr.emp', objectType: 'hr.employee' },
      { id: 'hr.note', objectType: 'note' },
    ],
    facts: [
      { id: 'e1', connectorId: 'hr.emp', employeeCode: 'E-100', fullName: 'Alice' },
      { id: 'e2', connectorId: 'hr.emp', employeeCode: 'E-200', fullName: 'Bob' },
      { id: 'n1', connectorId: 'hr.note', body: 'Hello' },
      // Default :tender declares key: ['status'] which has duplicate 'open' values
      { id: 't1', connectorId: 'jp.kkj', status: 'open', title: 'One' },
      { id: 't2', connectorId: 'jp.kkj', status: 'open', title: 'Two' },
    ],
  });

  const empTable = snap.tables.get('hr.employee');
  const empAlias = snap.tables.get('hr_employee');
  assert.equal(empTable.pkColumn, 'employeeCode');
  assert.ok(empTable.pkIndex instanceof Map);
  assert.equal(empTable.pkIndex.size, 2);
  assert.equal(empTable.pkIndex.get('E-100').fullName, 'Alice');
  assert.equal(empTable.pkIndex.get('E-200').fullName, 'Bob');
  assert.equal(empAlias.pkIndex, empTable.pkIndex);
  assert.ok(empTable.columnMap instanceof Map);
  assert.equal(empTable.columnMap.get('employeecode'), 'employeeCode');
  assert.equal(empTable.columnMap.get('fullname'), 'fullName');
  assert.equal(empTable.columnMap.get('id'), 'id');

  const noteTable = snap.tables.get('note');
  assert.equal(noteTable.pkColumn, null);
  assert.equal(noteTable.pkIndex, null);
  assert.equal(noteTable.columnMap.get('body'), 'body');

  // Non-unique declared key disables pkIndex so SQL lookups never drop duplicate rows
  const tenderTable = snap.tables.get('tender');
  assert.equal(tenderTable.pkColumn, 'status');
  assert.equal(tenderTable.pkIndex, null);
  const sqlRes = executeSql(snap, "SELECT id FROM tender WHERE status = 'open' ORDER BY id ASC");
  assert.deepEqual(sqlRes.rows, [{ id: 't1' }, { id: 't2' }]);
});

test('incremental quad decoding preserves links, canonical validation, bounds and document order', () => {
  const cid = cidFor(encodeDagCbor({ id: 1 }), CODEC_DAG_CBOR);
  const nested = { quads: ['nested'] };
  const input = encodeDagCbor({ quads: [{ cid: cidToBytes(cid) }, nested], extra: nested });
  const rows: unknown[] = [];
  const lengths: number[] = [];
  const visitor = { field: 'quads', checkLength: (n: number) => lengths.push(n), visit: (row: unknown) => rows.push(row) };
  const all = decodeDagCborWithLinks(input);
  const streamed = decodeDagCborWithLinks(input, { visitor });
  assert.deepEqual(lengths, [2]);
  assert.deepEqual(streamed.links, all.links);
  assert.equal(cidFromBytes(streamed.links[0]), cid);
  assert.ok(all.value instanceof Map && streamed.value instanceof Map);
  assert.deepEqual(rows, all.value.get('quads'));
  assert.deepEqual(streamed.value.get('quads'), []);
  assert.deepEqual(streamed.value.get('extra'), all.value.get('extra'));
  assert.throws(() => decodeDagCborWithLinks(Buffer.concat([input, h('00')]), { visitor }), /trailing-bytes/);
  assert.throws(() => decodeDagCborWithLinks(h('a1657175616473811817'), { visitor }), /integer-not-minimal/);

  const quad = { subject: 'urn:a', predicate: 'urn:b', object: 'literal' };
  const snapshot = buildOntologySnapshot({ quads: [quad] });
  const reversed = new Map([...snapshot.blocks].reverse());
  const options = { rootCid: snapshot.basisCid };
  const verified = verifyOntologySnapshot(reversed, options);
  assert.deepEqual(verified.quads, snapshot.quads);
  assert.deepEqual(verified.tables.get('ontology_quads').rows, snapshot.tables.get('ontology_quads').rows);
  assert.throws(() => verifyOntologySnapshot(reversed, { ...options, limits: { maxQuads: 0 } }), /maxQuads/);
});

test('CAR framing allowance is bounded and never extends mixed or public payloads', () => {
  const plain = buildOntologySnapshot({ id: 'plain' });
  const mixed = buildOntologySnapshot({ id: 'mixed', datasetTables: { data: {
    columns: [{ name: 'a', type: 'long' }], rows: [{ a: 1 }],
  } } });
  const size = (blocks: Map<string, Uint8Array>) => [...blocks.values()].reduce((n, bytes) => n + bytes.length, 0);
  const maxBytes = size(plain.blocks);
  const framingBytes = plain.carBytes.length - maxBytes;
  const limits = { ...WORKER_SNAPSHOT_LIMITS, maxBytes, objectPayload: { maxBytes, framingBytes, maxQuads: 100_000 } };
  assert.equal(verifyOntologySnapshot(plain.carBytes, { limits }).basisCid, plain.basisCid);
  assert.throws(() => verifyOntologySnapshot(plain.carBytes, { limits: { maxBytes } }), /maxBytes/);
  for (const change of [{ maxBytes: maxBytes - 1 }, { framingBytes: framingBytes - 1 }]) {
    assert.throws(() => verifyOntologySnapshot(plain.carBytes, {
      limits: { ...limits, objectPayload: { ...limits.objectPayload, ...change } },
    }), /maxBytes/);
  }
  const mixedLimits = { ...limits, maxBytes: size(mixed.blocks) - 1, objectPayload: { ...limits.objectPayload, maxBytes: mixed.carBytes.length } };
  assert.throws(() => verifyOntologySnapshot(mixed.blocks, { rootCid: mixed.basisCid, limits: mixedLimits }), /maxBytes/);
  assert.throws(() => verifyOntologySnapshot(mixed.carBytes, { limits: mixedLimits }), /maxBytes/);
});

test('a verified private quad block can be deferred without reusing plaintext, permissions or limits', async () => {
  const { openPrivateOntologyCar, sealPrivateOntologyCar } = await import('../src/osdk/private-ontology-car.mts');
  const { FOUNDRY_SNAPSHOT_LIMITS: limits } = await import('../worker/src/ontology.mts');
  const { encodeCarV1 } = await import('../src/car.mts');
  const { randomBytes } = await import('node:crypto');
  const rid = 'ri.ontology.main.ontology.test';
  const key = randomBytes(32).toString('base64url');
  const snapshot = buildOntologySnapshot({
    id: 'private-quads',
    quads: [{ subject: 'urn:private-subject', predicate: 'urn:property', object: 'private-value' }],
  });
  const { envelope, basisCid } = await sealPrivateOntologyCar(snapshot.carBytes, rid, key);
  const bytes = new TextEncoder().encode(envelope);
  const open = () => openPrivateOntologyCar(bytes, rid, basisCid, key, limits);
  const first = await open();
  const repeated = await open();
  const table = repeated.tables.get('ontology_quads');
  assert.equal(typeof Object.getOwnPropertyDescriptor(table, 'rows')?.get, 'function');
  assert.equal(repeated.stats.quads, 1);
  assert.deepEqual(table.rows, first.tables.get('ontology_quads').rows);
  assert.equal(table.rows, table.rows);
  assert.deepEqual(repeated.quads, snapshot.quads);
  assert.notEqual(repeated.quads, first.quads);
  assert.notEqual(repeated.quads[0], first.quads[0]);
  await assert.rejects(openPrivateOntologyCar(bytes, rid, basisCid, key, {
    ...limits, objectPayload: { ...limits.objectPayload, maxQuads: 0 },
  }), /maxQuads/);
  await assert.rejects(openPrivateOntologyCar(bytes, rid, basisCid, randomBytes(32).toString('base64url'), limits));
  await assert.rejects(openPrivateOntologyCar(bytes, rid + 'x', basisCid, key, limits), /identity mismatch/);
  // The CID is unchanged, but these bytes no longer hash to it.
  const badCar = encodeCarV1([basisCid], snapshot.blockList.map(({ cid, bytes }) => {
    const copy = Uint8Array.from(bytes);
    if (cid === snapshot.blockCids.quads) copy[copy.length - 1] ^= 1;
    return { cid, bytes: copy };
  }));
  assert.throws(() => verifyOntologySnapshot(badCar, { limits, reuseVerifiedQuads: true }), /bytes-do-not-hash/);
  const plain = verifyOntologySnapshot(snapshot.carBytes, { limits });
  assert.ok(Array.isArray(Object.getOwnPropertyDescriptor(plain.tables.get('ontology_quads'), 'rows')?.value));
  assert.deepEqual((await open()).quads, snapshot.quads);
});

test('deferred private reads validate new quads immediately and follow every CID link on each read', async () => {
  const { FOUNDRY_SNAPSHOT_LIMITS: limits } = await import('../worker/src/ontology.mts');
  const { encodeCarV1 } = await import('../src/car.mts');
  const original = buildOntologySnapshot({ id: 'quad-validation' });
  const leaf = encodeDagCbor({ content: 'linked' });
  const leafCid = cidFor(leaf, CODEC_DAG_CBOR);
  const car = (extra: object, includeLeaf: boolean) => {
    const doc = decodeDagCbor(original.blocks.get(original.blockCids.quads)).value;
    const root = decodeDagCbor(original.blocks.get(original.basisCid)).value;
    assert.ok(doc instanceof Map && root instanceof Map);
    const quadBytes = encodeDagCbor({ ...Object.fromEntries(doc), ...extra });
    const quadCid = cidFor(quadBytes, CODEC_DAG_CBOR);
    root.set('quads', { cid: cidToBytes(quadCid) });
    const rootBytes = encodeDagCbor(root);
    const rootCid = cidFor(rootBytes, CODEC_DAG_CBOR);
    const rest = original.blockList.filter(b => b.cid !== original.basisCid && b.cid !== original.blockCids.quads);
    return encodeCarV1([rootCid], [
      { cid: rootCid, bytes: rootBytes }, { cid: quadCid, bytes: quadBytes }, ...rest,
      ...(includeLeaf ? [{ cid: leafCid, bytes: leaf }] : []),
    ]);
  };
  const options = { limits, reuseVerifiedQuads: true };
  const link = { extra: { cid: cidToBytes(leafCid) } };
  assert.equal(verifyOntologySnapshot(car(link, true), options).stats.quads, 0);
  assert.throws(() => verifyOntologySnapshot(car(link, false), options), /closure-incomplete/);
  assert.throws(() => verifyOntologySnapshot(car({ quads: [false] }, false), options), /invalid-quad/);
  assert.throws(() => verifyOntologySnapshot(car({ quads: 'invalid' }, false), options), /invalid-quads-block/);
});

test('object admission follows the verified payload type, independent of Dataset and public caps', async () => {
  const { FOUNDRY_SNAPSHOT_LIMITS: foundry } = await import('../worker/src/ontology.mts');
  const limits = {
    ...foundry, maxFacts: 1, maxOntologyFacts: 2,
    objectPayload: { ...foundry.objectPayload, maxOntologyFacts: 3 },
  };
  const input = {
    id: 'object-budget',
    connectors: [{ id: 's', objectType: 'Screen' }],
    objectTypes: [{ id: 'Screen', key: ['id'], attributes: { id: 'string' } }],
    facts: ['a', 'b', 'c'].map(id => ({ id, connectorId: 's' })),
  };
  const snapshot = buildOntologySnapshot(input, { limits });
  const read = verifyOntologySnapshot(snapshot.carBytes, { limits });
  assert.deepEqual(read.facts, snapshot.facts);
  assert.deepEqual(read.quads, snapshot.quads);
  assert.equal(read.tables.get('screen').rows.length, 3);
  assert.throws(() => verifyOntologySnapshot(snapshot.carBytes, { limits: { maxFacts: 1 } }), /maxFacts/);
  const above = buildOntologySnapshot({ ...input, facts: [...input.facts, { id: 'd', connectorId: 's' }] });
  assert.throws(() => verifyOntologySnapshot(above.carBytes, { limits }), /maxFacts/);
  const mixed = { ...input, datasetFileChanges: { data: [{ path: 'a', deleted: true }] } };
  assert.throws(() => buildOntologySnapshot(mixed, { limits }), /maxFacts/);
  const backup = buildOntologySnapshot(mixed);
  assert.throws(() => verifyOntologySnapshot(backup.carBytes, { limits }), /maxFacts/);
  const two = buildOntologySnapshot({ ...mixed, facts: input.facts.slice(0, 2) }, { limits });
  assert.equal(verifyOntologySnapshot(two.carBytes, { limits }).stats.facts, 2);
});

test('object cache hits respect narrower fact and quad limits without materializing the RDF table', async () => {
  const { FOUNDRY_SNAPSHOT_LIMITS: limits, loadSnapshotFromStore } = await import('../worker/src/ontology.mts');
  const snapshot = buildOntologySnapshot({
    id: 'strict-hit',
    connectors: [{ id: 's', objectType: 'Screen' }],
    objectTypes: [{ id: 'Screen', key: ['id'], attributes: { id: 'string' } }],
    facts: [{ connectorId: 's', id: 'screen' }],
  });
  let reads = 0;
  const store = {
    hasStore: true, storeScope: 'strict-hit', readDenied: () => undefined,
    async readPublicBlock(cid: string) { reads++; return { bytes: snapshot.blocks.get(cid) }; },
  };
  const load = (overrides: { maxOntologyFacts?: number; maxQuads?: number }) => {
    const profile = { ...limits, objectPayload: { ...limits.objectPayload, ...overrides } };
    return loadSnapshotFromStore(snapshot.basisCid, store, profile);
  };
  const cached = await load({});
  assert.equal(reads, snapshot.blocks.size);
  await assert.rejects(load({ maxOntologyFacts: 0 }), /maxFacts/);
  await assert.rejects(load({ maxQuads: 0 }), /maxQuads/);
  assert.equal(reads, snapshot.blocks.size);
  assert.equal(typeof Object.getOwnPropertyDescriptor(cached, 'quads')?.get, 'function');
  assert.deepEqual(cached.tables.get('ontology_quads').rows, snapshot.tables.get('ontology_quads').rows);
  assert.deepEqual(cached.quads, snapshot.quads);
});

test('deferred RDF lookup preserves the captured connector and jurisdiction, including ties', async () => {
  const { buildVisibilityFilter, ROW_PROVENANCE } = await import('../src/ontology.mts');
  const input = {
    id: 'origin-ties',
    connectors: [{ id: 'a', objectType: 'Screen' }, { id: 'b', objectType: 'Screen' }],
    objectTypes: [{ id: 'Screen', key: ['id'], attributes: { id: 'string' } }],
    facts: [
      { id: '1', iri: 'urn:tie', connectorId: 'a', jurisdiction: 'US' },
      { id: '2', iri: 'urn:other', connectorId: 'a', jurisdiction: 'US' },
      { id: '3', iri: 'urn:tie', connectorId: 'b', jurisdiction: 'JP' },
      { id: '4', iri: 'urn:tie', connectorId: 'a', jurisdiction: 'EU' },
      { id: '5', iri: 'urn:last', connectorId: 'a', jurisdiction: 'EU' },
    ],
    quads: [{ s: 'urn:unknown', p: 'urn:p', o: 'value' }],
  };
  const original = buildOntologySnapshot(input);
  const limits = foundryLimits;
  const saved = buildOntologySnapshot(input, { limits });
  assert.deepEqual(saved.carBytes, original.carBytes);
  const allowed = buildVisibilityFilter({ allowedSources: ['a'], jurisdiction: 'EU' });
  const denied = buildVisibilityFilter({ allowedSources: ['b'], jurisdiction: 'JP' });
  for (const data of [saved, verifyOntologySnapshot(saved.blocks, { rootCid: saved.basisCid, limits })]) {
    const rows = data.tables.get('screen').rows;
    const metadata = rows[3][ROW_PROVENANCE];
    assert.equal(metadata, rows[4][ROW_PROVENANCE]);
    assert.throws(() => { metadata.sources[0] = 'b'; }, TypeError);
    assert.throws(() => { metadata.jurisdictions[0] = 'JP'; }, TypeError);
    assert.ok(allowed(rows[3]));
    assert.ok(!allowed(rows[2]));
    const table = data.tables.get('ontology_quads');
    assert.equal(typeof Object.getOwnPropertyDescriptor(table, 'rows')?.get, 'function');
    // An unrelated consumer may reorder or edit exposed facts before the
    // lazy table is requested. Its authorization inputs must not change.
    Object.assign(data.facts[3], { iri: 'urn:other', jurisdiction: 'JP', 'ontology/source': 'b' });
    data.facts.reverse();
    rows.reverse();
    assert.deepEqual(table.rows, original.tables.get('ontology_quads').rows);
    assert.deepEqual(new Set(table.rows.filter(allowed).map((q: { subject: string }) => q.subject)), new Set(['urn:tie', 'urn:last']));
    assert.equal(table.rows.filter(denied).length, 0);
    assert.equal(table.rows, table.rows);
  }
});

test('object source encoding preserves canonical values and charges stored bytes', () => {
  const limits = foundryLimits;
  const input = {
    id: 'source-bytes', connectors: [{ id: 's', objectType: 'Screen' }],
    objectTypes: [{ id: 'Screen', key: ['id'], attributes: { id: 'string' } }],
    facts: Array.from({ length: 80 }, (_, i) => ({
      id: String(i), connectorId: 's', label: '𠮷'.repeat(350),
      score: 0.25, nested: { data: [1, true] }, vector: new Float32Array([2, 3]),
    })),
  };
  const saved = buildOntologySnapshot(input, { limits });
  assert.deepEqual(saved.carBytes, buildOntologySnapshot(input).carBytes);
  const bytes = saved.blocks.get(saved.blockCids.facts).length;
  assert.ok(bytes > 65536);
  const narrow = { ...limits, objectPayload: { ...limits.objectPayload, maxBytes: bytes - 1 } };
  assert.throws(() => buildOntologySnapshot(input, { limits: narrow }), /maxBytes/);
  assert.throws(() => verifyOntologySnapshot(saved.blocks, { rootCid: saved.basisCid, limits: narrow }), /maxBytes/);
});

test('incremental object admission checks the complete source before exposing any page', async () => {
  const { FOUNDRY_SNAPSHOT_LIMITS: limits } = await import('../worker/src/ontology.mts');
  const { encodeCarV1 } = await import('../src/car.mts');
  const source = buildOntologySnapshot({
    id: 'validate-every-row', connectors: [{ id: 's', objectType: 'Screen' }],
    objectTypes: [{ id: 'Screen', key: ['id'], attributes: { id: 'string' } }],
    facts: [{ connectorId: 's', id: 'first' }],
  });
  const withFacts = (facts: unknown) => {
    const doc = decodeDagCbor(source.blocks.get(source.blockCids.facts)).value;
    const root = decodeDagCbor(source.blocks.get(source.basisCid)).value;
    assert.ok(doc instanceof Map && root instanceof Map);
    doc.set('facts', facts);
    const bytes = encodeDagCbor(doc);
    const cid = cidFor(bytes, CODEC_DAG_CBOR);
    root.set('facts', { cid: cidToBytes(cid) });
    const rootBytes = encodeDagCbor(root);
    const rootCid = cidFor(rootBytes, CODEC_DAG_CBOR);
    return encodeCarV1([rootCid], [
      { cid: rootCid, bytes: rootBytes }, { cid, bytes },
      ...source.blockList.filter(b => b.cid !== source.basisCid && b.cid !== source.blockCids.facts),
    ]);
  };
  const invalid = withFacts([source.facts[0], { ...source.facts[0], 'ontology/source': 'unknown' }]);
  assert.throws(() => verifyOntologySnapshot(invalid, { limits }), /fact-provenance-invalid/);
  assert.throws(() => verifyOntologySnapshot(invalid, {
    limits: { ...limits, objectPayload: { ...limits.objectPayload, maxOntologyFacts: 1 } },
  }), /maxFacts/);
  assert.throws(() => verifyOntologySnapshot(withFacts('bad'), { limits }), /invalid-facts-block/);
});

function scanFixture() {
  return buildOntologySnapshot({
    id: 'source-scan', connectors: [{ id: 's', objectType: 'Screen' }],
    objectTypes: [{ id: 'Screen', key: ['id'], attributes: { id: 'string', label: 'string' } }],
    facts: ['b', 'c', 'a'].map(id => ({ connectorId: 's', id, label: id.toUpperCase() })),
  });
}

test('one verified source scan keeps SQL visibility, filters, nested and requested budgets', () => {
  const snapshot = scanFixture();
  const query = 'SELECT COUNT(*) AS n FROM Screen';
  const opts = { dialect: 'palantir', hardLimits: { maxScanRows: 2 }, verifiedSourceRows: 3 };
  const run = (sql = query, input = opts) => executeSql(snapshot, sql, input);
  const failure = { code: 'scan-limit-exceeded' };
  assert.throws(() => run(query, { ...opts, verifiedSourceRows: 2 }), failure);
  assert.throws(() => executeSql(snapshot, query, { ...opts, maxScanRows: 2 }), failure);
  assert.throws(() => executeSql(snapshot, query, { ...opts, limits: { maxScanRows: 2 } }), failure);
  assert.throws(() => run(query, { ...opts, dialect: 'yataverse' }), failure);
  assert.throws(() => run('SELECT COUNT(*) AS n FROM Screen a CROSS JOIN Screen b'), failure);
  assert.throws(() => run('WITH src AS (SELECT id FROM Screen) SELECT COUNT(*) AS n FROM src'), failure);
  const result = run();
  assert.equal(result.scannedRows, 3);
  assert.equal(Number(result.rows[0].n), 3);
  assert.equal(Number(run(query + " WHERE label <> 'B'").rows[0].n), 2);
  assert.equal(Number(executeSql(snapshot, query, { ...opts, allowedSources: [] }).rows[0].n), 0);
  assert.deepEqual(run('SELECT id FROM Screen ORDER BY id DESC LIMIT 2').rows, [{ id: 'c' }, { id: 'b' }]);
});

test('ordered CAR pages validate off-page keys and only project requested rows', async () => {
  const { carObjectSetSchema } = await import('../src/osdk/car-object-sets.mts');
  const { loadObjectsPage } = await import('../src/osdk/object-set-reads.mts');
  const snapshot = scanFixture();
  const schema = carObjectSetSchema({
    apiName: 'Scan', displayName: 'Scan', description: '', rid: 'ri.ontology.main.ontology.scan',
  }, snapshot.registry, 2);
  const tables = snapshot.tables;
  const table = tables.get('screen');
  assert.ok(table);
  const view = schema.view(tables, true, 3);
  let projections = 0;
  for (const row of table.rows) {
    const label = row.label;
    Object.defineProperty(row, 'label', { enumerable: true, get() { projections++; return label; } });
  }
  const orderBy = { fields: [{ field: 'id', direction: 'desc' }] };
  const hits = view.orderedBase('Screen', orderBy);
  assert.ok(hits);
  assert.equal(projections, 0);
  const result = { types: new Set(['Screen']), hits };
  const read = (pageToken?: string) => loadObjectsPage(schema.model, result, {
    objectSet: { type: 'base', objectType: 'Screen' }, orderBy, pageSize: 1, pageToken, excludeRid: true,
  }, '/page', 'loadObjects');
  const first = read();
  assert.equal(first.totalCount, '3');
  assert.equal(first.data[0].label, 'C');
  assert.ok(first.nextPageToken);
  const perRow = projections;
  assert.equal(perRow, 1);
  const middle = read(first.nextPageToken);
  assert.equal(middle.data[0].label, 'B');
  assert.equal(projections, 2 * perRow);
  assert.equal(read(middle.nextPageToken).data[0].label, 'A');
  assert.equal(projections, 3 * perRow);
  assert.throws(() => read('invalid'), { errorName: 'InvalidPageToken' });
  assert.equal(projections, 3 * perRow);
  // A lookahead row can require a new security entry. Never return its
  // markings or advance the request token past a row that did not fit.
  const limited = (maxBytes: number, pageToken?: string) => loadObjectsPage(schema.model, result, {
    objectSet: { type: 'base', objectType: 'Screen' }, orderBy, pageSize: 3, pageToken,
    excludeRid: true, loadPropertySecurities: true,
  }, '/limited', 'loadObjects', false, hit => [{ conjunctive: [String(hit.row.id)] }], { maxBytes, stream: true });
  const all = limited(4096);
  const size = Buffer.byteLength(JSON.stringify(all.data[0])) + 1;
  const before = projections;
  const short = limited(size);
  assert.equal(projections - before, 2 * perRow);
  assert.deepEqual(short.data, all.data.slice(0, 1));
  assert.deepEqual(short.propertySecurities, all.propertySecurities.slice(0, 1));
  assert.equal(short.totalCount, '3');
  assert.ok(short.nextPageToken);
  const next = limited(size, short.nextPageToken);
  assert.equal(next.data[0].label.value, 'B');
  assert.deepEqual(next.propertySecurities, all.propertySecurities.slice(1, 2));
  assert.ok(next.nextPageToken);
  const last = limited(size, next.nextPageToken);
  assert.equal(last.data[0].label.value, 'A');
  assert.equal(last.nextPageToken, undefined);
  assert.equal(view.orderedBase('Screen', { fields: [{ field: 'label' }] }), undefined);
  assert.throws(() => schema.view(tables, true).orderedBase('Screen'), { errorName: 'ObjectSetScanLimitExceeded' });
  assert.equal(schema.view(tables, true, 3).context.store.all('Screen').length, 3);
  assert.throws(() => view.context.store.all('Screen'), { errorName: 'ObjectSetScanLimitExceeded' });
  assert.throws(() => schema.view(tables, true).context.store.all('Screen'), { errorName: 'ObjectSetScanLimitExceeded' });
  table.rows.reverse();
  assert.equal(view.orderedBase('Screen'), undefined);
  table.rows.reverse();
  table.rows[2].id = 'b';
  assert.equal(view.orderedBase('Screen'), undefined);
  assert.throws(() => schema.view(tables, true, 3).context.store.all('Screen'), {
    errorName: 'InvalidSqlObjectSetPrimaryKey',
  });
});

test('encrypted snapshot pages only open authorized ranges and publish the manifest last', async () => {
  const { workerSnapshotPages } = await import('../worker/src/foundry-snapshot-pages.mts');
  const { readSnapshotPage, SNAPSHOT_PAGE_TTL_MS } = await import('../src/osdk/object-set-snapshot.mts');
  const records = new Map<string, Uint8Array>();
  const gets: string[] = [];
  const charged: number[] = [];
  const storage = {
    async getTemporaryObjectSet(path: string) {
      gets.push(path);
      const data = records.get(path);
      return data ? new Response(new Uint8Array(data)) : new Response(null, { status: 404 });
    },
    async putTemporaryObjectSet(path: string, data: Uint8Array) {
      records.set(path, data);
      return new Response(null, { status: 201 });
    },
  };
  const open = () => workerSnapshotPages(() => storage, Buffer.alloc(32, 7).toString('base64url'),
    async (source, limit) => {
      const bytes = new Uint8Array(await source.arrayBuffer());
      return bytes.length <= limit ? bytes : null;
    }, async bytes => { charged.push(bytes); });
  const payload = '密'.repeat(16 * 1024);
  const data = Array.from({ length: 128 }, (_, id) => ({ id, payload }));
  let now = 1;
  let allowed = true;
  let builds = 0;
  const fetchPage = (pageToken?: string, user = 'reader') => readSnapshotPage({
    body: { pageSize: 36, pageToken, snapshot: true }, scope: [user], now: () => now, store: open(),
    materialize() { builds++; return { result: { data, totalCount: '128' }, cids: ['pinned'] }; },
    async authorize(cids) {
      assert.deepEqual(cids, ['pinned']);
      if (!allowed) throw new Error('revoked');
    },
  });
  const first = await fetchPage();
  assert.deepEqual(first.data, data.slice(0, 36));
  const [partA, partB, manifest] = records.keys();
  assert.equal(records.size, 3);
  assert.equal(partA, manifest + '/0');
  assert.ok(partB.startsWith(manifest + '/'));
  assert.deepEqual(charged, [...records.values()].map(bytes => bytes.length));
  assert.ok(charged.every(size => size < 6 * 1024 * 1024));
  const token = first.nextPageToken;
  assert.ok(token);
  allowed = false;
  await assert.rejects(fetchPage(token), /revoked/);
  await assert.rejects(fetchPage(token, 'other'), { errorName: 'InvalidPageToken' });
  assert.deepEqual(gets.splice(0), [manifest, manifest]);
  allowed = true;
  const second = await fetchPage(token);
  assert.deepEqual(gets.splice(0), [manifest, partA]);
  assert.deepEqual(second.data, data.slice(36, 72));
  const third = await fetchPage(second.nextPageToken);
  assert.deepEqual(gets.splice(0), [manifest, partA, partB]);
  assert.deepEqual(third.data, data.slice(72, 108));
  const last = await fetchPage(third.nextPageToken);
  assert.deepEqual(gets.splice(0), [manifest, partB]);
  assert.equal(last.nextPageToken, undefined);
  assert.deepEqual(last.data, data.slice(108));
  const original = records.get(partB)!;
  records.set(partB, records.get(partA)!);
  await assert.rejects(fetchPage(third.nextPageToken), { errorName: 'SnapshotPaginationUnavailable' });
  records.delete(partB);
  await assert.rejects(fetchPage(third.nextPageToken), { errorName: 'ConsistentSnapshotError' });
  records.set(partB, original);
  now += SNAPSHOT_PAGE_TTL_MS;
  await assert.rejects(fetchPage(token), { errorName: 'ConsistentSnapshotError' });
  assert.equal(builds, 1);
  records.clear();
  let writes = 0;
  const put = storage.putTemporaryObjectSet;
  storage.putTemporaryObjectSet = async (key, bytes) => {
    if (++writes === 2) return new Response(null, { status: 503 });
    return put(key, bytes);
  };
  await assert.rejects(fetchPage(), { errorName: 'SnapshotPaginationUnavailable' });
  assert.equal(writes, 2);
  assert.deepEqual([...records.keys()].map(key => key.split('/').length), [3]);
});

test('CAR cursor storage preflights exact UTF-8 bytes before writing any encrypted record', async () => {
  const { workerSnapshotPages, MAX_CAR_PAGE_RESULT_BYTES } = await import('../worker/src/foundry-snapshot-pages.mts');
  const { MAX_SNAPSHOT_PAGE_BYTES } = await import('../src/osdk/object-set-snapshot.mts');
  const paths: string[] = [];
  const charged: number[] = [];
  const store = workerSnapshotPages(() => ({
    async getTemporaryObjectSet() { throw new Error('unexpected read'); },
    async putTemporaryObjectSet(path, bytes) {
      assert.equal(charged[paths.length], bytes.length);
      paths.push(path);
      return new Response(null, { status: 201 });
    },
  }), Buffer.alloc(32, 5).toString('base64url'), async () => null, async n => { charged.push(n); });
  const entry = {
    id: 'test', nonce: 'nonce', expiresAt: 20, requestKey: 'key', cids: ['cid'],
    result: { data: [{ v: '' }] },
  };
  const header = Buffer.byteLength(JSON.stringify(entry));
  entry.result.data[0].v = 'x'.repeat(MAX_SNAPSHOT_PAGE_BYTES - header);
  await store.save(entry);
  assert.deepEqual(paths, ['pages/test']);
  paths.length = charged.length = 0;
  entry.result.data[0].v += 'x';
  await assert.rejects(store.save(entry), { errorName: 'ConsistentSnapshotError' });
  const value = '密'.repeat(200_000);
  entry.result.data = Array.from({ length: 54 }, () => ({ v: value }));
  const last = { v: '' };
  entry.result.data.push(last);
  const remaining = MAX_CAR_PAGE_RESULT_BYTES - Buffer.byteLength(JSON.stringify(entry));
  last.v = 'x'.repeat(remaining + 1);
  await assert.rejects(store.save(entry), { errorName: 'ConsistentSnapshotError' });
  assert.equal(paths.length + charged.length, 0);
  last.v = last.v.slice(1);
  await store.save(entry);
  assert.ok(paths.length > 5);
  assert.equal(paths.at(-1), 'pages/test');
  assert.equal(paths.length, charged.length);
  assert.ok(charged.every(n => n <= 4 * Math.ceil(MAX_SNAPSHOT_PAGE_BYTES / 3) + 1024));
});

test('projected CAR cursor counts identity field names separately and bounds aggregate wire bytes', async () => {
  const { workerSnapshotPages, MAX_CAR_PAGE_RESULT_BYTES } = await import('../worker/src/foundry-snapshot-pages.mts');
  const { MAX_SNAPSHOT_PAGE_BYTES } = await import('../src/osdk/object-set-snapshot.mts');
  let writes = 0;
  const store = workerSnapshotPages(() => ({
    async putTemporaryObjectSet() {
      writes++;
      return new Response(null, { status: 201 });
    },
    async getTemporaryObjectSet() { throw new Error('no read'); },
  }), Buffer.alloc(32, 4).toString('base64url'), async () => null, async () => {});
  const entry = {
    id: 'test', nonce: 'nonce', expiresAt: 20, requestKey: 'key', cids: ['cid'], result: { data: [] },
  };
  const base = 2 * MAX_CAR_PAGE_RESULT_BYTES;
  async function send(count: number, bytes: number, fields: Record<string, string>) {
    writes = 0;
    const width = Math.floor(bytes / count);
    const remaining = bytes % count;
    const overhead = Buffer.byteLength(JSON.stringify({ ...fields, label: '' })) + 1;
    const label = 'x'.repeat(width - overhead);
    const small = { ...fields, label }, large = { ...fields, label: label + 'x' };
    function* rows() {
      for (let i = 0; i < count; i++) yield i < remaining ? large : small;
    }
    return store.saveProjected!(entry, { rows: rows(), length: count }, 1);
  }
  for (const prefix of ['__', '$']) {
    const identity = { [prefix + 'apiName']: 'Screen', [prefix + 'primaryKey']: '001' };
    const size = base + Object.keys(identity).join('').length * 100;
    assert.equal((await send(100, size, identity)).length, 1);
    assert.ok(writes > 1);
    await assert.rejects(send(100, size + 1, identity), { errorName: 'ConsistentSnapshotError' });
    assert.equal(writes, 0);
  }
  await assert.rejects(send(100, base + 1, { __apiName: 'Screen' }), { errorName: 'ConsistentSnapshotError' });
  assert.equal(writes, 0);
  const many = { __apiName: 'Screen', __primaryKey: '001' };
  assert.equal((await send(210_000, base + MAX_SNAPSHOT_PAGE_BYTES, many)).length, 1);
  assert.ok(writes > 1);
  await assert.rejects(send(210_000, base + MAX_SNAPSHOT_PAGE_BYTES + 1, many), { errorName: 'ConsistentSnapshotError' });
  assert.equal(writes, 0);
});

test('streamed CAR projections pin wide rows, preflight quotas and never publish an incomplete cursor', async () => {
  const { workerSnapshotPages } = await import('../worker/src/foundry-snapshot-pages.mts');
  const { readSnapshotPage, snapshotProjection, SNAPSHOT_PAGE_TTL_MS } = await import('../src/osdk/object-set-snapshot.mts');
  const records = new Map<string, Uint8Array>();
  const reads: string[] = [];
  let now = 0, written = 0, seen = 0, rejectAt = 0;
  let denied = false;
  const store = workerSnapshotPages(() => ({
    async putTemporaryObjectSet(id, bytes) {
      records.set(id, bytes);
      return new Response(null, { status: 201 });
    },
    async getTemporaryObjectSet(id) {
      reads.push(id);
      const bytes = records.get(id);
      return bytes ? new Response(new Uint8Array(bytes)) : new Response(null, { status: 404 });
    },
  }), Buffer.alloc(32, 4).toString('base64url'), async (response, max) => {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length <= max ? bytes : null;
  }, async bytes => {
    if (rejectAt && records.size === rejectAt) throw new Error('quota');
    written += bytes;
  });
  const label = '語'.repeat(1700);
  function* rows(length: number) {
    for (let i = 0; i < length; ++i) {
      seen++;
      yield { i, label };
    }
  }
  const fetchPage = (pageToken?: string, length = 6800, declared = length) => readSnapshotPage({
    scope: ['test'], body: { pageSize: 500, pageToken }, store, now: () => now,
    authorize: async cids => {
      assert.deepEqual(cids, ['cid']);
      if (denied) throw new Error('revoked');
    },
    materialize: () => ({
      result: { data: [], [snapshotProjection]: { length: declared, rows: rows(length) } }, cids: ['cid'],
    }),
  });
  await assert.rejects(fetchPage(undefined, 15000), { errorName: 'ConsistentSnapshotError' });
  await assert.rejects(fetchPage(undefined, 1000, 1001), { errorName: 'ConsistentSnapshotError' });
  await assert.rejects(fetchPage(undefined, 1001, 1000), { errorName: 'ConsistentSnapshotError' });
  assert.equal(written, 0);
  assert.equal(records.size, 0);
  // A wide second page must neither abort the first nor advance past
  // the first omitted row. Reauthorize shortened pages on every read.
  const wide = '語'.repeat(1_200_000);
  const source = Array.from({ length: 20 }, (_, i) => ({ i, value: i < 10 ? 'small' : wide }));
  const adaptive = (pageSize: number, pageToken?: string) => readSnapshotPage({
    scope: ['adaptive'], body: { pageSize, pageToken }, store, now: () => now,
    authorize: async () => { if (denied) throw new Error('revoked'); },
    materialize: () => ({
      result: { data: [], [snapshotProjection]: { length: source.length, rows: source } }, cids: [],
    }),
  });
  const initial = await adaptive(10);
  assert.equal(initial.data.length, 10);
  assert.ok(initial.nextPageToken);
  const shorter = await adaptive(10, initial.nextPageToken);
  assert.equal(shorter.data.length, 9);
  assert.ok(shorter.nextPageToken);
  await assert.rejects(adaptive(9, shorter.nextPageToken), { errorName: 'InvalidPageToken' });
  denied = true;
  await assert.rejects(adaptive(10, shorter.nextPageToken), /revoked/);
  denied = false;
  const final = await adaptive(10, shorter.nextPageToken);
  assert.equal(final.nextPageToken, undefined);
  assert.deepEqual([...initial.data, ...shorter.data, ...final.data].map(row => row.i), source.map(row => row.i));
  assert.equal(final.data[0].value, wide);
  records.clear();
  reads.length = written = 0;
  // A single wire object can span multiple independently encrypted
  // storage records. Decode UTF-8 only after authenticating every piece.
  const largeValue = '語'.repeat(1_600_000);
  const mixed = [{ i: 0 }, { i: 1, value: largeValue }, { i: 2 }, { i: 3, value: largeValue + 'x' }];
  const fragmented = (pageToken?: string) => readSnapshotPage({
    scope: ['fragments'], body: { pageSize: 1, pageToken }, store, now: () => now,
    authorize: async () => { if (denied) throw new Error('revoked'); },
    materialize: () => ({
      result: { data: [], [snapshotProjection]: { length: mixed.length, rows: mixed } }, cids: [],
    }),
  });
  const a = await fragmented();
  assert.deepEqual(a.data, [mixed[0]]);
  const saved = [...records.keys()];
  const root = saved.at(-1)!;
  const fragment = (i: number, n: number) => root + '/' + i + '.' + n;
  assert.ok(saved.every(path => records.get(path)!.length <= 4 * Math.ceil(4194304 / 3) + 1024));
  denied = true;
  await assert.rejects(fragmented(a.nextPageToken), /revoked/);
  assert.deepEqual(reads.splice(0), [root]);
  denied = false;
  const b = await fragmented(a.nextPageToken);
  assert.deepEqual(reads.splice(0), [root, fragment(1, 0), fragment(1, 1)]);
  assert.equal(b.data[0].value, largeValue);
  const c = await fragmented(b.nextPageToken);
  assert.deepEqual(c.data, [mixed[2]]);
  const d = await fragmented(c.nextPageToken);
  assert.equal(d.data[0].value, largeValue + 'x');
  assert.equal(d.nextPageToken, undefined);
  const key = fragment(1, 1);
  const original = records.get(key)!;
  for (const substitute of [records.get(fragment(1, 0))!, records.get(fragment(3, 1))!, original.slice(1)]) {
    records.set(key, substitute);
    await assert.rejects(fragmented(a.nextPageToken), { errorName: 'SnapshotPaginationUnavailable' });
  }
  records.delete(key);
  await assert.rejects(fragmented(a.nextPageToken), { errorName: 'ConsistentSnapshotError' });
  records.clear();
  reads.length = written = 0;
  const properties: { disjunction: string[] }[] = [];
  function* marked() {
    for (const value of ['a', 'b']) {
      properties.push({ disjunction: [value] });
      yield { column: { value, propertySecurityIndex: properties.length - 1 } };
    }
  }
  const small = (pageToken?: string) => readSnapshotPage({
    scope: ['marked'], body: { pageSize: 1, pageToken }, store, now: () => now,
    materialize: () => ({
      result: { data: [], propertySecurities: properties, [snapshotProjection]: { length: 2, rows: marked() } }, cids: [],
    }),
  });
  const head = await small();
  assert.deepEqual(head.propertySecurities, [{ disjunction: ['a'] }]);
  const tail = await small(head.nextPageToken);
  assert.deepEqual(tail.propertySecurities, [{ disjunction: ['b'] }]);
  assert.deepEqual(tail.data, [{ column: { value: 'b', propertySecurityIndex: 0 } }]);
  assert.equal(records.size, 1);
  records.clear();
  reads.length = written = 0;
  seen = 0;
  const first = await fetchPage();
  assert.equal(first.data.length, 500);
  assert.equal(seen, 6800);
  assert.equal(Object.getOwnPropertySymbols(first).length, 0);
  assert.deepEqual(first.data[499], { i: 499, label });
  const keys = [...records.keys()];
  assert.ok(keys.length > 8);
  const manifest = keys.at(-1)!;
  assert.equal(manifest.split('/').length, 2);
  assert.ok(written < 1024 * 1024);
  denied = true;
  await assert.rejects(fetchPage(first.nextPageToken), /revoked/);
  assert.deepEqual(reads, [manifest]);
  denied = false;
  reads.length = 0;
  const second = await fetchPage(first.nextPageToken);
  assert.deepEqual(reads, [manifest, keys[0], keys[1]]);
  assert.equal(seen, 6800);
  assert.deepEqual(second.data.map(row => row.i), Array.from({ length: 500 }, (_, i) => i + 500));
  assert.equal(second.data[499].label, label);
  records.set(keys[1], records.get(keys[0])!);
  await assert.rejects(fetchPage(first.nextPageToken), { errorName: 'SnapshotPaginationUnavailable' });
  records.delete(keys[1]);
  await assert.rejects(fetchPage(first.nextPageToken), { errorName: 'ConsistentSnapshotError' });
  now += SNAPSHOT_PAGE_TTL_MS;
  reads.length = 0;
  await assert.rejects(fetchPage(first.nextPageToken), { errorName: 'ConsistentSnapshotError' });
  assert.deepEqual(reads, [manifest]);
  records.clear();
  rejectAt = 1;
  await assert.rejects(fetchPage(), /quota/);
  assert.equal(records.size, 1);
  assert.equal([...records.keys()][0].split('/').length, 3);
});

test('streamed DAG-CBOR arrays require the exact declared row count', () => {
  for (const length of [-1, 0, 1.5, 2, NaN, Infinity]) {
    const array = { length, *[Symbol.iterator]() { yield 1; } };
    assert.throws(() => encodeDagCborChunks({ array }, {
      array, prepare: x => x, write() {},
    }), /invalid-array-length/);
  }
});

test('subject ordering preserves overlapping prefixes, duplicates and original ties', () => {
  const { input, limits } = packedFixture();
  const mixed = {
    ...input,
    facts: ['urn:z', 'urn:a|I:urn:p', 'urn:a', 'urn:a', 'urn:aa'].map((iri, i) => ({
      id: String(99 - i), iri, connectorId: 's',
    })),
    quads: [
      { s: 'urn:a|I:urn:p', p: 'urn:q', o: 'urn:r' },
      { s: 'urn:a', p: 'urn:p|I:urn:q', o: 'urn:r' },
      { s: '_:b', p: 'urn:q', o: 'urn:r' },
      ...input.quads, ...input.quads,
    ],
  };
  const original = buildOntologySnapshot(mixed);
  const streamed = buildOntologySnapshot(mixed, { limits });
  assert.equal(streamed.packedRdf?.contentCid, original.blockCids.quads);
  assert.equal(streamed.stats.quads, original.stats.quads);
  assert.equal(typeof Object.getOwnPropertyDescriptor(streamed, 'quads')?.get, 'function');
  assert.deepEqual(streamed.quads, original.quads);
  const checked = verifyOntologySnapshot(streamed.carBytes, { limits });
  assert.equal(typeof Object.getOwnPropertyDescriptor(checked, 'quads')?.get, 'function');
  assert.deepEqual(checked.tables.get('ontology_quads').rows, original.tables.get('ontology_quads').rows);
  assert.throws(() => buildOntologySnapshot(mixed, {
    limits: { ...limits, objectPayload: { ...limits.objectPayload, maxQuads: original.stats.quads - 1 } },
  }), /maxQuads/);
});

function packedFixture() {
  const limits = { ...foundryLimits, objectPayload: {
    ...foundryLimits.objectPayload, maxQuads: Number(foundryLimits.objectPayload.maxQuads),
    packed: { ...foundryLimits.objectPayload.packed, maxLegacyQuads: 1 },
  } };
  const input = {
    id: 'rdf-source', connectors: [{ id: 's', objectType: 'Screen' }],
    objectTypes: [{ id: 'Screen', key: ['id'], attributes: { id: 'string' } }],
    facts: [{ connectorId: 's', id: 'x' }],
    quads: [{ subject: 'urn:extra', predicate: 'urn:test', object: { '@value': 'ことば', '@language': 'ja' }, graph: 'urn:graph' }],
    jsonLd: { '@id': 'urn:jsonld', 'urn:score': 13.42 },
  };
  return { limits, input, source: buildOntologySnapshot(input, { limits }), original: buildOntologySnapshot(input) };
}

test('only verified dedicated packed RDF has a separate bounded section on cold and warm reads', async () => {
  const { loadSnapshotFromStore } = await import('../worker/src/ontology.mts');
  const { input, limits } = packedFixture();
  for (const wide of [false, true]) {
    const data = wide
      ? { ...input, quads: Array.from({ length: 600 }, (_, i) => ({ s: 'urn:s' + i, p: 'urn:p', o: 'urn:v' + i })) }
      : { ...input, facts: [{ ...input.facts[0], label: 'x'.repeat(2048) }] };
    const saved = buildOntologySnapshot(data, { limits });
    const total = [...saved.blocks.values()].reduce((sum, b) => sum + b.length, 0);
    const projection = saved.blocks.get(saved.blockCids.quads).length;
    const base = total - projection;
    assert.equal(projection > base, wide);
    const section = Math.max(base, projection);
    const profile = (maxSectionBytes: number, maxBytes = total) => ({
      ...limits, objectPayload: { ...limits.objectPayload, maxSectionBytes, maxBytes },
    });
    const exact = profile(section);
    assert.deepEqual(buildOntologySnapshot(data, { limits: exact }).carBytes, saved.carBytes);
    const car = (policy: typeof exact) => verifyOntologySnapshot(saved.carBytes, { limits: policy, reuseVerifiedQuads: true });
    let reads = 0;
    const store = {
      hasStore: true, storeScope: 'separate-' + wide, readDenied: () => undefined,
      async readPublicBlock(cid: string) { reads++; return { bytes: saved.blocks.get(cid) }; },
    };
    const load = (policy: typeof exact) => loadSnapshotFromStore(saved.basisCid, store, policy);
    const smaller = [profile(section - 1), profile(section, total - 1)];
    for (const policy of smaller) {
      assert.throws(() => buildOntologySnapshot(data, { limits: policy }), /maxBytes/);
      assert.throws(() => car(policy), /maxBytes/);
      await assert.rejects(load(policy), /maxBytes/);
    }
    assert.equal(car(exact).basisCid, saved.basisCid);
    assert.equal((await load(exact)).basisCid, saved.basisCid);
    const before = reads;
    for (const policy of smaller) {
      assert.throws(() => car(policy), /maxBytes/);
      await assert.rejects(load(policy), /maxBytes/);
    }
    assert.equal(reads, before);
  }
});

test('raw RDF and shared roles cannot spend the packed section', async () => {
  const { loadSnapshotFromStore } = await import('../worker/src/ontology.mts');
  const { original } = packedFixture();
  const total = [...original.blocks.values()].reduce((sum, b) => sum + b.length, 0);
  const limited = (maxSectionBytes: number) => ({
    ...foundryLimits, objectPayload: { ...foundryLimits.objectPayload, maxSectionBytes },
  });
  const limits = limited(total - 1);
  const reuse = (profile: typeof limits) => verifyOntologySnapshot(original.carBytes, { limits: profile, reuseVerifiedQuads: true });
  assert.equal(reuse(limited(total)).basisCid, original.basisCid);
  assert.throws(() => reuse(limits), /maxBytes/);
  assert.throws(() => verifyOntologySnapshot(original.blocks, { rootCid: original.basisCid, limits }), /maxBytes/);
  const store = {
    hasStore: true, storeScope: 'raw-section', readDenied: () => undefined,
    async readPublicBlock(cid: string) { return { bytes: original.blocks.get(cid) }; },
  };
  assert.equal((await loadSnapshotFromStore(original.basisCid, store, limited(total))).basisCid, original.basisCid);
  await assert.rejects(loadSnapshotFromStore(original.basisCid, store, limits), /maxBytes/);

  const root = decodeDagCbor(original.blocks.get(original.basisCid)).value;
  assert.ok(root instanceof Map);
  root.set('quads', root.get('facts'));
  const bytes = encodeDagCbor(root);
  const rootCid = cidFor(bytes, CODEC_DAG_CBOR);
  const blocks = new Map(original.blocks);
  blocks.delete(original.basisCid);
  blocks.delete(original.blockCids.quads);
  blocks.set(rootCid, bytes);
  const size = [...blocks.values()].reduce((sum, block) => sum + block.length, 0);
  assert.throws(() => verifyOntologySnapshot(blocks, { rootCid, limits: limited(size - 1) }), /maxBytes/);
});

test('private envelope streaming enforces the observed and declared body length', async () => {
  const { readPrivateEnvelope } = await import('../worker/src/foundry-private-snapshots.mts');
  let fallbacks = 0;
  const fallback = async () => { fallbacks++; return null; };
  const response = (length: string) => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(Uint8Array.of(1, 2));
      controller.enqueue(Uint8Array.of(3));
      controller.close();
    },
  }), { headers: { 'content-length': length } });
  assert.deepEqual(await readPrivateEnvelope(response('3'), 3, fallback), Uint8Array.of(1, 2, 3));
  for (const length of ['0', '-1', '3.1', '1', '2', '4', '99999999999999999999']) {
    assert.equal(await readPrivateEnvelope(response(length), 4, fallback), null);
  }
  assert.equal(await readPrivateEnvelope(response('3'), 2, fallback), null);
  assert.equal(fallbacks, 0);
  await readPrivateEnvelope(new Response(null), 3, fallback);
  const encoded = response('3');
  encoded.headers.set('content-encoding', 'gzip');
  await readPrivateEnvelope(encoded, 3, fallback);
  assert.equal(fallbacks, 2);
});

test('packed RDF preserves the canonical block and checks read policy even on cache hits', async () => {
  const { loadSnapshotFromStore } = await import('../worker/src/ontology.mts');
  const { limits, input, source, original } = packedFixture();
  assert.equal(buildOntologySnapshot(input, { limits: foundryLimits }).basisCid, original.basisCid);
  assert.equal(source.packedRdf?.contentCid, original.blockCids.quads);
  assert.equal(source.stats.quads, 6);
  assert.throws(() => verifyOntologySnapshot(source.carBytes), /invalid-quads-block/);
  const mixed = buildOntologySnapshot({ ...input, datasetFileChanges: { data: [{ path: 'a', deleted: true }] } }, { limits });
  assert.equal(mixed.packedRdf, undefined);
  const verify = (profile: typeof limits) => verifyOntologySnapshot(source.carBytes, { limits: profile, reuseVerifiedQuads: true });
  const checked = verify(limits);
  assert.deepEqual(checked.quads, original.quads);
  assert.deepEqual(verify(limits).tables.get('ontology_quads').rows, original.tables.get('ontology_quads').rows);
  const fewer = { ...limits, objectPayload: { ...limits.objectPayload, maxQuads: 5 } };
  const smaller = { ...limits, objectPayload: { ...limits.objectPayload, packed: { ...limits.objectPayload.packed, maxBytes: 1 } } };
  assert.throws(() => verify(fewer), /maxQuads/);
  assert.throws(() => verify(smaller), /expanded RDF bytes/);
  assert.throws(() => buildOntologySnapshot(input, { limits: smaller }), /expanded RDF bytes/);
  let denied = true;
  let reads = 0;
  const store = {
    hasStore: true, storeScope: 'packed-rdf',
    readDenied: (cid: string) => denied && cid === original.blockCids.quads ? [451, 'rdf-denied'] : undefined,
    async readPublicBlock(cid: string) { reads++; return { bytes: source.blocks.get(cid) }; },
  };
  const load = (profile = limits) => loadSnapshotFromStore(source.basisCid, store, profile);
  await assert.rejects(load(), /rdf-denied/);
  denied = false;
  assert.deepEqual((await load()).quads, original.quads);
  const before = reads;
  await assert.rejects(load(fewer), /maxQuads/);
  await assert.rejects(load(smaller), /expanded RDF bytes/);
  denied = true;
  await assert.rejects(load(), /rdf-denied/);
  assert.equal(reads, before);
});

test('packed RDF rejects malformed frames and invalid inner blocks even with recomputed outer CIDs', async () => {
  const { encodeCarV1 } = await import('../src/car.mts');
  const { deflateRawSync } = await import('node:zlib');
  const { limits, source, original } = packedFixture();
  function modified(edit: (doc: Map<string, unknown>) => void) {
    const doc = decodeDagCbor(source.blocks.get(source.blockCids.quads)).value;
    const root = decodeDagCbor(source.blocks.get(source.basisCid)).value;
    assert.ok(doc instanceof Map && root instanceof Map);
    edit(doc);
    const bytes = encodeDagCbor(doc);
    const cid = cidFor(bytes, CODEC_DAG_CBOR);
    root.set('quads', { cid: cidToBytes(cid) });
    const rootBytes = encodeDagCbor(root);
    const rootCid = cidFor(rootBytes, CODEC_DAG_CBOR);
    return encodeCarV1([rootCid], [
      { cid: rootCid, bytes: rootBytes }, { cid, bytes },
      ...source.blockList.filter(b => b.cid !== source.basisCid && b.cid !== source.blockCids.quads),
    ]);
  }
  for (const [field, value] of [
    ['schema', 'unknown'], ['version', 2n], ['size', 1n], ['size', 0n],
    ['frames', []], ['frames', [new Uint8Array([255])]], ['frames', ['bad']],
    ['contentCid', original.blockCids.facts], ['extra', { cid: cidToBytes(original.blockCids.facts) }],
  ] as const) {
    assert.throws(() => verifyOntologySnapshot(modified(doc => doc.set(field, value)), { limits }), /invalid-quads-block/);
  }
  for (const key of ['bad-row', 'hidden-link', 'nested']) {
    const inner = decodeDagCbor(original.blocks.get(original.blockCids.quads)).value;
    assert.ok(inner instanceof Map);
    if (key === 'bad-row') inner.get('quads').push(null);
    if (key === 'hidden-link') inner.set('other', { cid: cidToBytes(original.blockCids.facts) });
    const raw = key === 'nested' ? source.blocks.get(source.blockCids.quads) : encodeDagCbor(inner);
    const car = modified(doc => {
      doc.set('size', BigInt(raw.length));
      doc.set('frames', [deflateRawSync(raw)]);
      doc.set('contentCid', cidFor(raw, CODEC_DAG_CBOR));
    });
    assert.throws(() => verifyOntologySnapshot(car, { limits }), /invalid-quad/);
  }
});

test('large sources preserve canonical facts, cache charges and inner CID policy', async () => {
  const { loadSnapshotFromStore } = await import('../worker/src/ontology.mts');
  const { limits, input } = packedFixture();
  const data = { ...input, facts: [{ ...input.facts[0], label: 's'.repeat(8192) }] };
  const legacy = buildOntologySnapshot(data, { limits });
  const raw = legacy.blocks.get(legacy.blockCids.facts).length;
  const section = [...legacy.blocks].reduce((n, [cid, b]) => n + (cid === legacy.blockCids.quads ? 0 : b.length), 0);
  const profile = (thresholdBytes: number, maxBytes = raw) => ({
    ...limits, objectPayload: { ...limits.objectPayload, factFrames: { thresholdBytes, maxBytes } },
  });
  assert.deepEqual(buildOntologySnapshot(data, { limits: profile(section) }).carBytes, legacy.carBytes);
  const exact = profile(section - 1);
  const saved = buildOntologySnapshot(data, { limits: exact });
  assert.equal(saved.packedFacts?.contentCid, legacy.blockCids.facts);
  assert.equal(saved.packedFacts?.size, raw);
  assert.ok(saved.blocks.get(saved.blockCids.facts).length < raw);
  assert.deepEqual(verifyOntologySnapshot(legacy.carBytes, { limits: exact }).facts, legacy.facts);
  const restored = verifyOntologySnapshot(saved.carBytes, { limits: exact });
  assert.deepEqual(restored.facts, legacy.facts);
  assert.deepEqual(restored.quads, legacy.quads);
  assert.throws(() => verifyOntologySnapshot(saved.carBytes), /invalid-facts-block|invalid-quads-block/);
  const short = profile(section - 1, raw - 1);
  assert.throws(() => buildOntologySnapshot(data, { limits: short }), /expanded facts bytes/);
  assert.throws(() => verifyOntologySnapshot(saved.carBytes, { limits: short }), /expanded facts bytes/);
  const mixed = buildOntologySnapshot({ ...data, datasetTables: {} }, { limits: exact });
  assert.equal(mixed.packedFacts, undefined);
  let denied = true;
  let reads = 0;
  const store = {
    hasStore: true, storeScope: 'packed-facts',
    readDenied: (cid: string) => denied && cid === legacy.blockCids.facts ? [451, 'facts-denied'] : undefined,
    async readPublicBlock(cid: string) { reads++; return { bytes: saved.blocks.get(cid) }; },
  };
  const load = (policy = exact) => loadSnapshotFromStore(saved.basisCid, store, policy);
  clearSnapshotCache();
  await assert.rejects(load(), /facts-denied/);
  denied = false;
  await assert.rejects(load(short), /expanded facts bytes/);
  assert.equal(getSnapshotCacheStats().entries, 0);
  assert.deepEqual((await load()).facts, legacy.facts);
  assert.equal(getSnapshotCacheStats().bytes, [...saved.blocks.values()].reduce((n, b) => n + b.length, raw));
  const before = reads;
  await assert.rejects(load(short), /expanded facts bytes/);
  denied = true;
  await assert.rejects(load(), /facts-denied/);
  assert.equal(reads, before);
  clearSnapshotCache();
});

test('packed source rows replay wide Unicode fields from verified bytes without materializing the original array', () => {
  const { input, limits: base } = packedFixture();
  const limits = { ...base, objectPayload: {
    ...base.objectPayload, factFrames: { ...base.objectPayload.factFrames, thresholdBytes: 1 },
  } };
  const data = {
    ...input,
    objectTypes: [{ id: 'Screen', key: ['id'], attributes: { id: 'string', label: 'string', detail: 'string' } }],
    facts: Array.from({ length: 4200 }, (_, i) => ({
      id: String(i).padStart(5, '0'), connectorId: 's',
      label: '語'.repeat(i === 2051 ? 800000 : 141) + i,
      detail: i + '🦊'.repeat(100),
    })),
  };
  const built = buildOntologySnapshot(data, { limits });
  const eager = buildOntologySnapshot(data, { limits: base });
  assert.equal(built.packedFacts?.contentCid, eager.blockCids.facts);
  const bytes = new Uint8Array(built.carBytes);
  const saved = verifyOntologySnapshot(bytes, { limits });
  const table = saved.tables.get('screen');
  assert.equal(saved.stats.facts, data.facts.length);
  assert.equal(table.rows.length, data.facts.length);
  assert.equal(typeof Object.getOwnPropertyDescriptor(saved, 'facts')?.get, 'function');
  assert.equal(typeof Object.getOwnPropertyDescriptor(table.rows[0], 'label')?.get, 'function');
  // Neither later CAR mutation nor the public block Map can redirect a replay.
  bytes.fill(0);
  saved.blocks.get(built.blockCids.facts).fill(0);
  for (let i = data.facts.length - 1; i >= 0; i--) {
    const expected = data.facts[i];
    const row = table.pkIndex.get(expected.id);
    assert.equal(row.label, expected.label);
    assert.equal(row.detail, expected.detail);
    assert.equal(row[ROW_PROVENANCE].sources[0], 's');
    assert.equal(row, table.rows[i]);
  }
  assert.equal(typeof Object.getOwnPropertyDescriptor(saved, 'facts')?.get, 'function');
  assert.deepEqual(saved.facts, eager.facts);
  assert.equal(Object.getOwnPropertyDescriptor(saved, 'facts')?.get, undefined);
  Object.assign(saved.facts[0], { label: 'edited' });
  assert.equal(table.rows[0].label, data.facts[0].label);
  table.rows[0].label = 'overlay';
  assert.equal(table.rows[0].label, 'overlay');
  assert.equal(table.rows[1].label, data.facts[1].label);
  assert.equal(Reflect.get(saved.facts[0], 'label'), 'edited');
});

test('packed fact cache rechecks the verified count without forcing raw rows', async () => {
  const { loadSnapshotFromStore } = await import('../worker/src/ontology.mts');
  const { input, limits: base } = packedFixture();
  const limits = { ...base, objectPayload: {
    ...base.objectPayload, factFrames: { ...base.objectPayload.factFrames, thresholdBytes: 1 },
  } };
  const saved = buildOntologySnapshot(input, { limits });
  let reads = 0;
  const store = {
    hasStore: true, storeScope: 'packed-fact-count', readDenied: () => undefined,
    async readPublicBlock(cid: string) { reads++; return { bytes: saved.blocks.get(cid) }; },
  };
  clearSnapshotCache();
  try {
    const snapshot = await loadSnapshotFromStore(saved.basisCid, store, limits);
    const before = reads;
    assert.equal(typeof Object.getOwnPropertyDescriptor(snapshot, 'facts')?.get, 'function');
    assert.equal(await loadSnapshotFromStore(saved.basisCid, store, limits), snapshot);
    const stricter = { ...limits, objectPayload: { ...limits.objectPayload, maxOntologyFacts: 0 } };
    await assert.rejects(loadSnapshotFromStore(saved.basisCid, store, stricter), /maxFacts/);
    assert.equal(reads, before);
    assert.equal(typeof Object.getOwnPropertyDescriptor(snapshot, 'facts')?.get, 'function');
  } finally {
    clearSnapshotCache();
  }
});

for (const kind of ['facts', 'quads'] as const) test(`packed ${kind} validates multi-frame values and final frames before cache admission`, async () => {
  const { encodeCarV1 } = await import('../src/car.mts');
  const { deflateRawSync } = await import('node:zlib');
  const { input, limits: base } = packedFixture();
  const limits = { ...base, objectPayload: {
    ...base.objectPayload, factFrames: { ...base.objectPayload.factFrames, thresholdBytes: 1 },
  } };
  const text = 'あ🦊'.repeat(310_000);
  const data = kind === 'facts' ? { ...input, facts: [{ ...input.facts[0], label: text }, { ...input.facts[0], id: 'last' }] }
    : { ...input, quads: [{ subject: 'urn:large', predicate: 'urn:text', object: { '@value': text, '@language': 'ja' } }] };
  const source = buildOntologySnapshot(data, { limits });
  const baseline = buildOntologySnapshot(data);
  const packed = kind === 'facts' ? source.packedFacts : source.packedRdf;
  assert.equal(packed?.contentCid, baseline.blockCids[kind]);
  const options = { limits, reuseVerifiedQuads: true };
  const valid = verifyOntologySnapshot(source.carBytes, options);
  assert.deepEqual(valid[kind], baseline[kind]);
  function changed(mode: 'tail' | 'hash' | 'row' | 'links' | 'length' | 'short' | 'oversize') {
    const doc = decodeDagCbor(source.blocks.get(source.blockCids[kind])).value;
    const root = decodeDagCbor(source.blocks.get(source.basisCid)).value;
    assert.ok(doc instanceof Map && root instanceof Map);
    const frames = doc.get('frames');
    assert.ok(frames.length >= 3);
    if (mode === 'tail') frames[frames.length - 1] = new Uint8Array([255]);
    if (mode === 'length') doc.set('size', doc.get('size') + 1n);
    if (mode === 'short') doc.set('size', doc.get('size') - 1n);
    if (mode === 'oversize') frames[0] = deflateRawSync(new Uint8Array(1024 * 1024 + 1));
    if (mode === 'hash') doc.set('contentCid', baseline.blockCids.registry);
    if (mode === 'row' || mode === 'links') {
      const inner = decodeDagCbor(baseline.blocks.get(baseline.blockCids[kind])).value;
      assert.ok(inner instanceof Map);
      const rows = inner.get(kind);
      if (mode === 'row' && kind === 'facts') rows.at(-1).set('ontology/source', 'unregistered');
      else if (mode === 'row') rows.push(null);
      else rows.push(new Map([...rows[0], ['extra', { cid: cidToBytes(baseline.blockCids.registry) }]]));
      const raw = encodeDagCbor(inner);
      doc.set('size', BigInt(raw.length));
      doc.set('contentCid', cidFor(raw, CODEC_DAG_CBOR));
      frames.length = 0;
      const step = 1024 * 1024;
      for (let i = 0; i < raw.length; i += step) frames.push(deflateRawSync(raw.subarray(i, i + step)));
    }
    const bytes = encodeDagCbor(doc);
    const cid = cidFor(bytes, CODEC_DAG_CBOR);
    root.set(kind, { cid: cidToBytes(cid) });
    const rootBytes = encodeDagCbor(root);
    const rootCid = cidFor(rootBytes, CODEC_DAG_CBOR);
    return encodeCarV1([rootCid], [
      { cid: rootCid, bytes: rootBytes }, { cid, bytes },
      ...source.blockList.filter(b => b.cid !== source.basisCid && b.cid !== source.blockCids[kind]),
    ]);
  }
  for (const mode of ['tail', 'hash', 'row', 'links', 'length', 'short', 'oversize'] as const) {
    const bad = changed(mode);
    const expected = kind === 'quads' ? /invalid-quad/
      : mode === 'row' ? /fact-provenance-invalid/ : /invalid-facts-block/;
    for (let i = 0; i < 2; i++) assert.throws(() => verifyOntologySnapshot(bad, options), expected);
  }
  assert.deepEqual(verifyOntologySnapshot(source.carBytes, options)[kind], baseline[kind]);
});

test('restricted packed views keep source arrays lazy and only replay the granted projection', async () => {
  const { parsePrivateAccessView, projectPrivateAccessView } = await import('../worker/src/foundry-private-access-view.mts');
  const { input, limits: base } = packedFixture();
  const limits = { ...base, objectPayload: {
    ...base.objectPayload, factFrames: { ...base.objectPayload.factFrames, thresholdBytes: 1 },
  } };
  const data = {
    ...input,
    objectTypes: [{ id: 'Screen', key: ['id'], attributes: { id: 'string', label: 'string', detail: 'string' } }],
    facts: ['a', 'b', 'c'].map(id => ({
      connectorId: 's', id, label: id === 'b' ? '語'.repeat(400000) : id, detail: 'secret-' + id,
    })),
  };
  const packed = buildOntologySnapshot(data, { limits });
  const source = verifyOntologySnapshot(packed.carBytes, { limits, reuseVerifiedQuads: true });
  const eager = buildOntologySnapshot(data);
  const assertLazy = () => {
    for (const field of ['facts', 'quads']) assert.equal(typeof Object.getOwnPropertyDescriptor(source, field)?.get, 'function', field);
  };
  const grant = { objectType: 'Screen', primaryKey: 'c', properties: ['label'] };
  const disjunction = [{ conjunctive: ['test-mark'] }];
  const rows = [{ ...grant, markings: { label: { disjunction } } }, { ...grant, primaryKey: 'a', properties: [] }];
  const restrict = (snapshot: Parameters<typeof projectPrivateAccessView>[0], allowed: unknown[]) =>
    projectPrivateAccessView(snapshot, parsePrivateAccessView({ rows: allowed }), 'r1', limits);
  assertLazy();
  const empty = restrict(source, []);
  assert.equal(empty.facts.length, 0);
  assert.equal(empty.quads.length, 0);
  assertLazy();
  const view = restrict(source, rows);
  const expected = restrict(verifyOntologySnapshot(eager.carBytes), rows);
  assert.deepEqual(view.facts, expected.facts);
  assert.deepEqual(view.quads, expected.quads);
  assert.deepEqual(view.tables.get('screen').rows, expected.tables.get('screen').rows);
  assert.deepEqual(view.facts.map(row => [row.id, row.label, row.detail]), [['a', null, null], ['c', 'c', null]]);
  assert.deepEqual(view.propertyMarkings?.('Screen', 'c', 'label'), disjunction);
  assert.equal(JSON.stringify(view.quads).includes('secret-'), false);
  assert.deepEqual([...snapshotFactRows(view)], view.facts);
  assert.throws(() => restrict({ ...view, branches: undefined }, [{ ...grant, primaryKey: 'b' }]), /Unknown access row/);
  assert.throws(() => restrict(source, [{ ...grant, primaryKey: 'missing' }]), /Unknown access row/);
  assert.throws(() => restrict(source, [{ ...grant, properties: ['missing'] }]), /Unknown access property/);
  assert.throws(() => restrict(source, [{ ...grant, markings: { detail: { disjunction } } }]), /requires read permission/);
  assertLazy();
  const wide = restrict(source, [{ ...grant, primaryKey: 'b' }]);
  assert.equal(Reflect.get(wide.facts[0], 'label'), data.facts[1].label);
  assertLazy();

  const replaced = verifyOntologySnapshot(packed.carBytes, { limits });
  Object.defineProperty(replaced, 'facts', { get: () => [] });
  assert.throws(() => restrict(replaced, [grant]), /Unknown access row/);
  const duplicate = buildOntologySnapshot({ ...data, facts: [...data.facts, data.facts[2]] }, { limits });
  const repeated = verifyOntologySnapshot(duplicate.carBytes, { limits });
  assert.throws(() => restrict(repeated, [grant]), /Ambiguous access row/);
  assert.equal(typeof Object.getOwnPropertyDescriptor(repeated, 'facts')?.get, 'function');
  // An explicit consumer can edit materialized facts. Never recover the old
  // source through a cached iterator, even with the very same basis CID.
  Object.assign(source.facts[2], { label: 'changed' });
  assert.equal(Reflect.get(restrict(source, [grant]).facts[0], 'label'), 'changed');
  Object.assign(source.facts[0], { id: 'c' });
  assert.throws(() => restrict(source, [grant]), /Ambiguous access row/);
});

test('packed overlays keep ordered row lifetimes, grants and table positions without expanding source arrays', async () => {
  const { applyOntologyOverlay, applyOverlayToTables } = await import('../src/ontology.mts');
  const { parsePrivateAccessView, projectPrivateAccessView } = await import('../worker/src/foundry-private-access-view.mts');
  const { input, limits: base } = packedFixture();
  const limits = { ...base, objectPayload: {
    ...base.objectPayload, factFrames: { ...base.objectPayload.factFrames, thresholdBytes: 1 },
  } };
  const data = {
    ...input,
    objectTypes: [{ id: 'Screen', key: ['code'], attributes: { code: 'string', label: 'string', detail: 'string' } }],
    facts: ['a', 'b', 'c', 'd'].map(code => ({
      connectorId: 's', id: 'original-' + code, code, label: code.repeat(300), detail: 'hidden-' + code,
    })),
  };
  const packed = buildOntologySnapshot(data, { limits });
  const source = verifyOntologySnapshot(packed.carBytes, { limits, reuseVerifiedQuads: true });
  const eager = verifyOntologySnapshot(buildOntologySnapshot(data).carBytes);
  const lazy = (s: object, field: string) => assert.equal(typeof Object.getOwnPropertyDescriptor(s, field)?.get, 'function', field);
  const create = (code: string) => ({ type: 'addObject', objectType: 'Screen', row: { code, label: 'new-' + code } });
  const edits = [
    { type: 'deleteObject', objectType: 'Screen', primaryKey: 'a' },
    { type: 'modify', objectType: 'screen', primaryKey: 'b', properties: { code: 'renamed' } },
    { type: 'modifyObject', objectType: 'Screen', primaryKey: 'renamed', values: { label: 'changed'.repeat(40) } },
    { type: 'modify', objectType: 'Screen', id: 'original-d', properties: { detail: 'secret' } },
    create('a'), create('e'),
    { type: 'delete', objectType: 'Screen', primaryKey: 'e' },
    create('e'),
    { type: 'update', objectType: 'Screen', primaryKey: 'e', values: { label: 'last' } },
  ];
  const view = parsePrivateAccessView({ rows: ['a', 'renamed', 'c', 'e'].map(primaryKey =>
    ({ objectType: 'Screen', primaryKey, properties: ['label'] })) });
  const branch = applyOntologyOverlay(source, { edits });
  const reference = applyOntologyOverlay(eager, { edits });
  const project = (snap: typeof source) => projectPrivateAccessView(snap, view, 'r', limits);
  const visible = project(branch);
  const expected = project(reference);
  assert.deepEqual(visible.facts, expected.facts);
  assert.deepEqual(visible.quads, expected.quads);
  assert.deepEqual(visible.facts.map(row => [row.code, row.label, row.detail]), [
    ['renamed', 'changed'.repeat(40), null], ['c', 'c'.repeat(300), null], ['a', 'new-a', null], ['e', 'last', null],
  ]);
  assert.throws(() => project(applyOntologyOverlay(source, { edits: [...edits, create('a')] })), /Ambiguous access row/);
  for (const overlay of [{ edits }, { edits: [] }]) {
    const tables = applyOverlayToTables(source, overlay);
    const control = applyOverlayToTables(eager, overlay);
    const rows = tables.get('screen').rows;
    const unchanged = rows.find((row: { code: string }) => row.code === 'c');
    lazy(unchanged, 'label');
    assert.deepEqual(rows, control.get('screen').rows);
    assert.deepEqual(tables.get('ontology_facts').rows, control.get('ontology_facts').rows);
    lazy(tables.get('ontology_quads'), 'rows');
  }
  lazy(source, 'facts');
  lazy(source, 'quads');
  lazy(branch, 'facts');
  assert.deepEqual(branch.facts, reference.facts);
  branch.facts[0].label = 'local';
  assert.equal(project(branch).facts[0].label, 'local');
  assert.equal(source.tables.get('screen').rows[1].label, 'b'.repeat(300));
  assert.deepEqual(branch.quads, reference.quads);
});

test('private RDF captures only granted terms and origins while SQL schema and object reads stay lazy', async () => {
  const { parsePrivateAccessView, projectPrivateAccessView } = await import('../worker/src/foundry-private-access-view.mts');
  const { ontologySqlSchemaTables, withOntologySqlTables } = await import('../src/ontology-sql.mts');
  const { projectTables, factToQuads } = await import('../src/ontology.mts');
  const { input, limits } = packedFixture();
  const attributes = { id: 'string', label: 'string', jurisdiction: 'string', scores: 'array<integer>' };
  const built = buildOntologySnapshot({
    ...input, objectTypes: [{ id: 'Screen', key: ['id'], attributes }],
    facts: ['a', 'b', 'c'].map(id => ({ id, connectorId: 's', label: 'text-' + id,
      jurisdiction: 'place-' + id, scores: [1, 2, 1] })),
  }, { limits });
  const source = verifyOntologySnapshot(built.carBytes, { limits });
  const disjunction = [{ conjunctive: ['m'] }];
  const grants = parsePrivateAccessView({ rows: [
    { objectType: 'Screen', primaryKey: 'a', properties: ['label', 'jurisdiction', 'scores'],
      markings: { scores: { elements: [null, { disjunction }, null] } } },
    { objectType: 'Screen', primaryKey: 'c', properties: [] },
  ] });
  const restrict = () => projectPrivateAccessView(source, grants, 'view1', limits);
  const view = restrict();
  const expected = view.facts.flatMap(f => factToQuads(f, { baseIri: source.baseIri }));
  const eager = projectTables({ ...source, facts: view.facts, quads: expected }).get('ontology_quads').rows;
  const lazy = (o: object, key: string) => assert.equal(typeof Object.getOwnPropertyDescriptor(o, key)?.get, 'function', key);
  const table = view.tables.get('ontology_quads');
  lazy(view, 'quads');
  lazy(table, 'rows');
  assert.equal(view.stats.quads, expected.length);
  assert.deepEqual(view.propertyMarkings?.('Screen', 'a', 'scores', 1), disjunction);
  assert.equal(view.tables.get('screen').rows[1].label, null);
  const schema = ontologySqlSchemaTables(view, { relations: [{
    apiName: 'siblings', sourceObjectType: 'Screen', targetObjectType: 'Screen',
    sourceRelationApiName: 'next', targetRelationApiName: 'previous',
  }] });
  assert.deepEqual(schema.get('ontology_quads')!.rows, []);
  assert.deepEqual(schema.get('siblings')!.rows, []);
  const dryRun = withOntologySqlTables(view, schema);
  lazy(dryRun, 'quads');
  assert.equal(dryRun.tables, schema);
  lazy(table, 'rows');
  lazy(view, 'quads');
  // A consumer can mutate projected data. Its changes must not alter either
  // the grant-time RDF or the provenance used for SQL visibility.
  Object.assign(view.facts[0], { jurisdiction: 'replaced', label: 'forged' });
  Reflect.get(view.facts[0], 'scores')[0] = 77;
  Object.assign(view.tables.get('screen').rows[1], { label: 'injected' });
  assert.deepEqual(view.quads, expected);
  assert.equal(view.quads, view.quads);
  view.quads.length = 0;
  lazy(table, 'rows');
  assert.deepEqual(table.rows, eager);
  assert.equal(table.rows, table.rows);
  assert.ok(eager.some((row: { [ROW_PROVENANCE]: { jurisdictions: unknown[] } }) => row[ROW_PROVENANCE].jurisdictions[0] === 'place-a'));
  for (const [index, row] of table.rows.entries()) {
    assert.deepEqual(row[ROW_PROVENANCE], eager[index][ROW_PROVENANCE]);
    assert.equal(Object.getOwnPropertyDescriptor(row, ROW_PROVENANCE)?.enumerable, false);
  }
  assert.doesNotMatch(JSON.stringify(table.rows), /text-[bc]|place-[bc]|forged|injected|replaced/);
  const reverse = restrict();
  assert.deepEqual(reverse.tables.get('ontology_quads').rows, eager);
  lazy(reverse, 'quads');
  assert.deepEqual(reverse.quads, expected);
  const tiny = { ...limits, objectPayload: { ...limits.objectPayload, maxQuads: expected.length - 1 } };
  assert.throws(() => projectPrivateAccessView(source, grants, 'view2', tiny), /quad limit/);
});

test('wide snapshot pages preserve exact generated RIDs, legacy parts and reauthorization across restart', async () => {
  const { workerSnapshotPages } = await import('../worker/src/foundry-snapshot-pages.mts');
  const { readSnapshotPage, snapshotProjection } = await import('../src/osdk/object-set-snapshot.mts');
  const { decodeProtectedHeader } = await import('jose');
  const records = new Map<string, Uint8Array>();
  const open = () => workerSnapshotPages(() => ({
    async putTemporaryObjectSet(id, bytes) {
      records.set(id, bytes);
      return new Response(null, { status: 201 });
    },
    async getTemporaryObjectSet(id) {
      const bytes = records.get(id);
      return bytes ? new Response(new Uint8Array(bytes)) : new Response(null, { status: 404 });
    },
  }), Buffer.alloc(32, 4).toString('base64url'), async (response, max) => {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length <= max ? bytes : null;
  }, async () => {});
  const label = '語'.repeat(197);
  const count = 100_000;
  function row(i: number, valid = true) {
    const pk = i % 997 === 1 ? '語 /"%' + i : String(i).padStart(6, '0');
    const suffix = encodeURIComponent(JSON.stringify(pk));
    return {
      __apiName: 'Screen', __primaryKey: pk,
      __rid: 'ri.phonograph2-objects.yataverse.object.yataverse.Screen.' + suffix + (valid ? '' : '-custom'),
      __title: pk, id: pk, label,
    };
  }
  function* rows(length: number, valid: boolean) {
    for (let i = 0; i < length; i++) yield row(i, valid);
  }
  let revoked = false, calls = 0;
  const page = (pageToken?: string, length = count, valid = true, verifiedFactBytes?: number) => readSnapshotPage({
    scope: ['authorized-view'], body: { pageSize: 10_000, pageToken }, store: open(), now: () => 0,
    authorize: async cids => {
      assert.deepEqual(cids, ['cid']);
      if (revoked) throw new Error('revoked');
    },
    materialize: () => {
      calls++;
      return { result: { data: [], [snapshotProjection]: { length, rows: rows(length, valid), verifiedFactBytes } }, cids: ['cid'] };
    },
  });
  const type = (bytes: Uint8Array) => decodeProtectedHeader(new TextDecoder().decode(bytes)).typ;
  const compact = 'yataverse.snapshot-page.part.rid.deflate.v1';
  const old = await page(undefined, 12_000);
  assert.ok(old.nextPageToken);
  assert.equal([...records.values()].some(bytes => type(bytes) === compact), false);
  assert.deepEqual((await page(old.nextPageToken)).data[0], row(10_000));
  records.clear();
  await assert.rejects(page(undefined, count, false), { errorName: 'ConsistentSnapshotError' });
  assert.equal(records.size, 0);
  // Even fully reconstructible RIDs have a bounded total expansion. The
  // remaining fields alone would fit once every RID was removed.
  const prefix = 'ri.phonograph2-objects.yataverse.object.' + 'z'.repeat(190) + '.Screen.';
  function* longIds() {
    for (let i = 0; i < count; i++) {
      const item = row(i);
      item.__rid = prefix + encodeURIComponent(JSON.stringify(item.__primaryKey));
      yield item;
    }
  }
  await assert.rejects(open().saveProjected!({
    id: 'bounded', nonce: 'nonce', expiresAt: 20, requestKey: 'q', cids: [], result: { data: [] },
  }, { rows: longIds(), length: count }, 2), { errorName: 'ConsistentSnapshotError' });
  assert.equal(records.size, 0);
  const first = await page();
  assert.equal(calls, 3);
  const packed = [...records].filter(([, bytes]) => type(bytes) === compact);
  assert.ok(packed.length > 2);
  revoked = true;
  await assert.rejects(page(first.nextPageToken), /revoked/);
  revoked = false;
  // An authenticated part copied to a different offset still cannot be used.
  const [path, bytes] = packed[1];
  records.set(path, packed[0][1]);
  await assert.rejects(page(first.nextPageToken), { errorName: 'SnapshotPaginationUnavailable' });
  records.set(path, bytes);
  let offset = 0, current = first;
  for (;;) {
    assert.ok(current.data.length > 0);
    for (const item of current.data) assert.equal(JSON.stringify(item), JSON.stringify(row(offset++)));
    if (!current.nextPageToken) break;
    current = await page(current.nextPageToken);
  }
  assert.equal(offset, count);
  assert.equal(calls, 3);
  // Verified fact sources can keep the original deflate representation
  // when it already saves at least the exact generated-RID overhead.
  records.clear();
  const compatible = await page(undefined, count, true, 64 * 1024 * 1024);
  assert.ok(compatible.nextPageToken);
  assert.equal([...records.values()].some(bytes => type(bytes) === compact), false);
  assert.deepEqual((await page(compatible.nextPageToken)).data[0], row(10_000));
});

test('wide secured snapshots keep exact property indexes, existing encrypted records and aggregate bounds', async () => {
  const { workerSnapshotPages } = await import('../worker/src/foundry-snapshot-pages.mts');
  const { readSnapshotPage, snapshotProjection } = await import('../src/osdk/object-set-snapshot.mts');
  const { decodeProtectedHeader } = await import('jose');
  const records = new Map<string, Uint8Array>();
  const open = () => workerSnapshotPages(() => ({
    async putTemporaryObjectSet(id, bytes) {
      records.set(id, bytes);
      return new Response(null, { status: 201 });
    },
    async getTemporaryObjectSet(id) {
      const bytes = records.get(id);
      return bytes ? new Response(new Uint8Array(bytes)) : new Response(null, { status: 404 });
    },
  }), Buffer.alloc(32, 8).toString('base64url'), async (response, max) => {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length <= max ? bytes : null;
  }, async () => {});
  const length = 100_000;
  const label = '語'.repeat(199);
  const securities = Array.from({ length: 2501 }, (_, i) => ({
    disjunction: [{ type: 'propertyMarkingSummary', conjunctive: ['m' + i] }],
  }));
  const field = (value: string, propertySecurityIndex = 0) => ({ value, propertySecurityIndex });
  const row = (i: number, index: number, extra = '') => {
    const id = String(i).padStart(6, '0');
    return {
      __apiName: 'Screen', __primaryKey: field(id),
      __rid: 'ri.phonograph2-objects.yataverse.object.yataverse.Screen.' + encodeURIComponent(JSON.stringify(id)),
      __title: field(id), id: field(id),
      ...(i === 8807 ? {} : { label: field(label + extra, index + (i % 250)) }),
      ...(i % 10_000 === 2 ? { aliases: [field('語', index), field('x')] } : {}),
    };
  };
  function* rows(extra: string) {
    for (let i = 0; i < length; i++) yield row(i, 250 * Math.floor(i / 10_000) + 1, extra);
  }
  let calls = 0, revoked = false;
  const page = (pageToken?: string, extra = '', marked = true) => readSnapshotPage({
    scope: ['authorized'], body: { pageToken, pageSize: 10_000, loadPropertySecurities: marked },
    now: () => 0, store: open(),
    authorize: async () => { if (revoked) throw new Error('revoked'); },
    materialize() {
      calls++;
      return { cids: ['cid'], result: {
        data: [], ...(marked ? { propertySecurities: securities } : {}),
        [snapshotProjection]: { length, rows: rows(extra) },
      } };
    },
  });
  // Repeated user values must still consume their full quota despite deflate.
  await assert.rejects(page(undefined, 'xxxxxxxxxx'), { errorName: 'ConsistentSnapshotError' });
  await assert.rejects(page(undefined, '', false), { errorName: 'ConsistentSnapshotError' });
  // Removing all wrapper syntax would admit this set. The fixed allowance
  // still limits arrays of small secured values, even with repeated indexes.
  function* manyElements() {
    const tags = Array.from({ length: 10 }, () => field('x'));
    for (let i = 0; i < length; i++) yield { ...row(i, 1), label: field(label.slice(0, 155)), tags };
  }
  await assert.rejects(open().saveProjected!({
    id: 'many', nonce: 'n', expiresAt: 20, requestKey: 'q', cids: [],
    result: { data: [], propertySecurities: securities },
  }, { rows: manyElements(), length }, 2), { errorName: 'ConsistentSnapshotError' });
  assert.equal(records.size, 0);
  let current = await page();
  assert.ok(current.nextPageToken);
  const types = new Set([...records.values()].map(bytes => decodeProtectedHeader(new TextDecoder().decode(bytes)).typ));
  assert.deepEqual(types, new Set(['yataverse.snapshot-page.part.deflate.v1', 'yataverse.snapshot-page.manifest.v1']));
  revoked = true;
  await assert.rejects(page(current.nextPageToken), /revoked/);
  revoked = false;
  for (let n = 0; n < 10; n++) {
    assert.deepEqual(current.propertySecurities, [securities[0], ...securities.slice(n * 250 + 1, n * 250 + 251)]);
    assert.equal(current.data.length, 10_000);
    for (let i = 0; i < 10_000; i++) {
      assert.equal(JSON.stringify(current.data[i]), JSON.stringify(row(n * 10_000 + i, 1)));
    }
    if (n === 9) assert.equal(current.nextPageToken, undefined);
    else {
      assert.ok(current.nextPageToken);
      current = await page(current.nextPageToken);
    }
  }
  assert.equal(calls, 3);
});

test('packed facts share the stored and expanded budget across order, RDF reuse and Worker cache hits', async () => {
  const { loadSnapshotFromStore } = await import('../worker/src/ontology.mts');
  const { input, limits } = packedFixture();
  const data = { ...input, facts: [{ ...input.facts[0], label: '界'.repeat(8192) }] };
  const profile = (maxStoredAndExpandedBytes: number) => ({
    ...limits, objectPayload: {
      ...limits.objectPayload, maxStoredAndExpandedBytes,
      factFrames: { ...limits.objectPayload.factFrames, thresholdBytes: 1 },
    },
  });
  const saved = buildOntologySnapshot(data, { limits: profile(1_000_000) });
  assert.ok(saved.packedRdf && saved.packedFacts);
  const stored = [...saved.blocks.values()].reduce((n, block) => n + block.length, 0);
  const total = stored + saved.packedFacts.size + saved.packedRdf.size;
  const exact = profile(total);
  const short = profile(total - 1);
  const over = /stored and expanded bytes/;
  assert.throws(() => buildOntologySnapshot(data, { limits: short }), over);
  assert.deepEqual(buildOntologySnapshot(data, { limits: exact }).carBytes, saved.carBytes);
  assert.throws(() => verifyOntologySnapshot(saved.carBytes, { limits: short }), over);
  const reversed = new Map([...saved.blocks].reverse());
  assert.throws(() => verifyOntologySnapshot(reversed, { rootCid: saved.basisCid, limits: short }), over);
  const read = (limits: typeof exact) => verifyOntologySnapshot(saved.carBytes, { limits, reuseVerifiedQuads: true });
  assert.deepEqual(read(exact).facts, saved.facts);
  assert.throws(() => read(short), over);
  let reads = 0;
  const store = {
    hasStore: true, storeScope: 'combined-frames',
    readDenied: () => undefined,
    async readPublicBlock(cid: string) { reads++; return { bytes: saved.blocks.get(cid) }; },
  };
  clearSnapshotCache();
  await assert.rejects(loadSnapshotFromStore(saved.basisCid, store, short), over);
  assert.equal(getSnapshotCacheStats().entries, 0);
  const cached = await loadSnapshotFromStore(saved.basisCid, store, exact);
  assert.deepEqual(cached.facts, saved.facts);
  const before = reads;
  await assert.rejects(loadSnapshotFromStore(saved.basisCid, store, short), over);
  assert.equal(reads, before);
  clearSnapshotCache();
  const mib = 1024 * 1024;
  assert.equal(foundryLimits.objectPayload.maxStoredAndExpandedBytes, 352 * mib);
  assert.equal(foundryLimits.objectPayload.factFrames.maxBytes, 128 * mib);
  assert.equal(foundryLimits.objectPayload.packed.maxBytes, 256 * mib);
  assert.equal(foundryLimits.objectPayload.maxBytes, 32 * mib);
});

test('only verified fact bytes can extend a projected cursor, within the independent storage and page limits', async () => {
  const { workerSnapshotPages, MAX_CAR_PAGE_RESULT_BYTES } = await import('../worker/src/foundry-snapshot-pages.mts');
  let writes = 0;
  const store = workerSnapshotPages(() => ({
    async putTemporaryObjectSet() { writes++; return new Response(null, { status: 201 }); },
    async getTemporaryObjectSet() { throw new Error('unused'); },
  }), Buffer.alloc(32, 5).toString('base64url'), async () => null, async () => {});
  const entry = {
    id: 'wide', nonce: 'n', expiresAt: 20, requestKey: 'key', cids: ['cid'], result: { data: [] },
  };
  const maximum = 2 * MAX_CAR_PAGE_RESULT_BYTES;
  const rowBytes = 1024 * 1024;
  const overhead = Buffer.byteLength(JSON.stringify({ label: '' })) + 1;
  const label = 'a'.repeat(rowBytes - overhead);
  async function save(verifiedFactBytes?: number) {
    writes = 0;
    function* rows() {
      for (let i = 0; i < 64; i++) yield { label: i ? label : label + 'x' };
    }
    return store.saveProjected!(entry, { length: 64, rows: rows(), verifiedFactBytes }, 63);
  }
  const denied = { errorName: 'ConsistentSnapshotError' };
  for (const bytes of [undefined, maximum, Number.NaN, 128 * 1024 * 1024 + 1]) {
    await assert.rejects(save(bytes), denied);
    assert.equal(writes, 0);
  }
  assert.equal((await save(maximum + 1)).length, 31);
  assert.ok(writes > 1);
});
