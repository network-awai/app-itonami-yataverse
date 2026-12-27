// AWAI-4703: L0 Edge Cache (`caches.default`) tests for immutable CID-keyed v1 ontology blocks.
import test from 'node:test';
import assert from 'node:assert/strict';

import { handle as workerHandle } from '../worker/src/index.mts';
import {
  clearSnapshotCache,
  FOUNDRY_SNAPSHOT_LIMITS,
  loadSnapshotFromStore,
  ontologyBlockCacheUrl,
  resolveOntologyEdgeCache,
  SNAPSHOT_CACHE_HEADER,
  ONTOLOGY_CACHE_HITS_HEADER,
  ONTOLOGY_CACHE_MISSES_HEADER,
  ONTOLOGY_BLOCK_CACHE_CONTROL,
} from '../worker/src/ontology.mts';
import { MemoryEdgeSegmentCache } from '../worker/src/b2-range.mts';
import { buildOntologySnapshot, DEFAULT_BASE_IRI } from '../src/ontology.mts';
import { cidFor, CODEC_DAG_CBOR } from '../src/cid.mts';
import { ENV, NOW, fakeStore } from './worker-fixtures.mts';

function b2GetCount(store: ReturnType<typeof fakeStore>): number {
  return store.log.filter((entry) => entry.method === 'GET' && entry.path.startsWith('/bucket/')).length;
}

function makeSnapshot(id: string, amount = 42) {
  return buildOntologySnapshot({
    id,
    objectTypes: [
      { id: 'tender', name: 'Tender', attributes: { id: 'string', amount: 'long' }, key: ['id'] },
    ],
    connectors: [
      { id: 'jp.kkj', name: 'KKJ', objectType: 'tender', status: 'implemented' },
    ],
    facts: [
      { id: `t-${id}`, connectorId: 'jp.kkj', amount },
    ],
  });
}

function seedStore(store: ReturnType<typeof fakeStore>, snap: ReturnType<typeof makeSnapshot>) {
  for (const [cid, bytes] of snap.blocks) {
    store.objects.set(`ipld/${cid}`, bytes);
  }
}

function postJson(path: string, body: unknown, env: Record<string, unknown>, deps: Record<string, unknown>) {
  return workerHandle(
    new Request(`https://yataverse.com${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    env,
    deps,
  );
}

function getPath(path: string, env: Record<string, unknown>, deps: Record<string, unknown>) {
  return workerHandle(new Request(`https://yataverse.com${path}`), env, deps);
}

function spyingEdgeCache(base: MemoryEdgeSegmentCache) {
  const matchedUrls: string[] = [];
  const putUrls: string[] = [];
  return {
    matchedUrls,
    putUrls,
    async match(keyUrl: string) {
      matchedUrls.push(keyUrl);
      return base.match(keyUrl);
    },
    async put(keyUrl: string, response: Response) {
      putUrls.push(keyUrl);
      return base.put(keyUrl, response);
    },
  };
}

test('AWAI-4703: cold miss populates immutable CID-keyed edge cache; fresh isolates hit with 0 B2 GETs across SQL, SPARQL, and graph', async () => {
  clearSnapshotCache();
  const snap = makeSnapshot('edge-hit', 777);
  const store = fakeStore();
  seedStore(store, snap);
  const edgeCache = new MemoryEdgeSegmentCache();
  const env = { ...ENV, MAX_BLOCK_BYTES: '16777216' };
  const deps = { fetchImpl: store.fetchImpl, now: NOW, edgeCache };

  // Cold miss on POST /ontology/sql fetches all 5 blocks from B2 and caches them
  const coldSql = await postJson(
    '/ontology/sql',
    { basisCid: snap.basisCid, query: 'SELECT id, amount FROM tender' },
    env,
    deps,
  );
  assert.equal(coldSql.status, 200);
  const coldSqlJson = await coldSql.json();
  assert.deepEqual(coldSqlJson.result.rows, [{ id: 't-edge-hit', amount: 777 }]);
  assert.equal(b2GetCount(store), 5);
  assert.equal(coldSql.headers.get(SNAPSHOT_CACHE_HEADER), 'miss');
  assert.equal(coldSql.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '0');
  assert.equal(coldSql.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '5');
  assert.equal(edgeCache.size, 5);

  for (const cid of snap.blocks.keys()) {
    const keyUrl = ontologyBlockCacheUrl(cid);
    assert.equal(keyUrl, `https://ontology-cache.yataverse.internal/v1/block/${cid}`);
    const entry = await edgeCache.match(keyUrl);
    assert.ok(entry, `expected cached block for ${cid}`);
    assert.equal(entry.status, 200);
    assert.equal(entry.headers.get('cache-control'), ONTOLOGY_BLOCK_CACHE_CONTROL);
  }

  // Same-isolate LRU hit skips both edge cache and B2
  const lruGetsBefore = b2GetCount(store);
  const lruSql = await postJson(
    '/ontology/sql',
    { basisCid: snap.basisCid, query: 'SELECT id, amount FROM tender' },
    env,
    deps,
  );
  assert.equal(lruSql.status, 200);
  assert.equal(b2GetCount(store), lruGetsBefore);
  assert.equal(lruSql.headers.get(SNAPSHOT_CACHE_HEADER), 'hit');
  assert.equal(lruSql.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '0');
  assert.equal(lruSql.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '0');

  // Fresh isolate (empty L1 LRU) on POST /ontology/sql -> 0 B2 GETs, 5 edge cache hits
  clearSnapshotCache();
  const warmGetsBefore = b2GetCount(store);
  const warmSql = await postJson(
    '/ontology/sql',
    { basisCid: snap.basisCid, query: 'SELECT id, amount FROM tender' },
    env,
    deps,
  );
  assert.equal(warmSql.status, 200);
  assert.deepEqual((await warmSql.json()).result.rows, [{ id: 't-edge-hit', amount: 777 }]);
  assert.equal(b2GetCount(store), warmGetsBefore);
  assert.equal(warmSql.headers.get(SNAPSHOT_CACHE_HEADER), 'miss');
  assert.equal(warmSql.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '5');
  assert.equal(warmSql.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '0');

  // Fresh isolate on POST /ontology/sparql -> 0 B2 GETs, 5 edge cache hits
  clearSnapshotCache();
  const warmSparql = await postJson(
    '/ontology/sparql',
    {
      basisCid: snap.basisCid,
      query: `PREFIX onto: <${DEFAULT_BASE_IRI}> SELECT ?a WHERE { ?s onto:amount ?a . }`,
    },
    env,
    deps,
  );
  assert.equal(warmSparql.status, 200);
  assert.deepEqual((await warmSparql.json()).result.rows, [{ '?a': 777 }]);
  assert.equal(b2GetCount(store), warmGetsBefore);
  assert.equal(warmSparql.headers.get(SNAPSHOT_CACHE_HEADER), 'miss');
  assert.equal(warmSparql.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '5');
  assert.equal(warmSparql.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '0');

  // Fresh isolate on GET /ontology/graph (JSON) -> 0 B2 GETs, 5 edge cache hits
  clearSnapshotCache();
  const warmGraphJson = await getPath(`/ontology/graph?cid=${snap.basisCid}`, env, deps);
  assert.equal(warmGraphJson.status, 200);
  const graphJsonBody = await warmGraphJson.json();
  assert.equal(graphJsonBody.basisCid, snap.basisCid);
  assert.equal(b2GetCount(store), warmGetsBefore);
  assert.equal(warmGraphJson.headers.get(SNAPSHOT_CACHE_HEADER), 'miss');
  assert.equal(warmGraphJson.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '5');
  assert.equal(warmGraphJson.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '0');

  // Fresh isolate on GET /ontology/graph (DAG-CBOR) -> 0 B2 GETs, 5 edge cache hits
  clearSnapshotCache();
  const warmGraphCbor = await getPath(`/ontology/graph?cid=${snap.basisCid}&format=dag-cbor`, env, deps);
  assert.equal(warmGraphCbor.status, 200);
  assert.equal(warmGraphCbor.headers.get('content-type'), 'application/vnd.ipld.dag-cbor');
  assert.equal(warmGraphCbor.headers.get('yataverse-graph-cid'), graphJsonBody.graphCid);
  assert.equal(b2GetCount(store), warmGetsBefore);
  assert.equal(warmGraphCbor.headers.get(SNAPSHOT_CACHE_HEADER), 'miss');
  assert.equal(warmGraphCbor.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '5');
  assert.equal(warmGraphCbor.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '0');
});

test('AWAI-4703: bare composed default basis caches immutable shard blocks while respecting dynamic ONTOLOGY_DEFAULT_BASIS_CID changes', async () => {
  clearSnapshotCache();
  const shard = buildOntologySnapshot({
    id: 'msc-shard',
    objectTypes: [{ id: 'Msc2020Code', name: 'MSC 2020 Code', attributes: { mscCode: 'string', label: 'string' }, key: ['mscCode'] }],
    connectors: [{ id: 'itonami.math.msc2020', name: 'MSC 2020 Codes', objectType: 'Msc2020Code', status: 'implemented' }],
    facts: [{ id: 'msc-code:00A05', connectorId: 'itonami.math.msc2020', mscCode: '00A05', label: 'Mathematics in general' }],
  });
  const root = buildOntologySnapshot({
    id: 'msc-root',
    objectTypes: [],
    connectors: [],
    datasetTables: {
      Msc2020Shard: {
        columns: [
          { name: 'shardId', type: 'string' },
          { name: 'basisCid', type: 'string' },
          { name: 'tableName', type: 'string' },
          { name: 'rows', type: 'long' },
          { name: 'bytes', type: 'long' },
        ],
        rows: [{ shardId: 'msc-01', basisCid: shard.basisCid, tableName: 'Msc2020Code', rows: 1, bytes: 1 }],
      },
    },
  });
  const snapB = makeSnapshot('pointer-updated', 999);
  const store = fakeStore();
  seedStore(store, shard);
  seedStore(store, root);
  seedStore(store, snapB);
  const edgeCache = new MemoryEdgeSegmentCache();
  const deps = { fetchImpl: store.fetchImpl, now: NOW, edgeCache };
  const envA = { ...ENV, MAX_BLOCK_BYTES: '16777216', ONTOLOGY_DEFAULT_BASIS_CID: root.basisCid };

  // Cold bare SQL loads root + shard blocks; any CID shared across both (e.g. empty joins)
  // is fetched once from B2 and deduplicated via the CID-keyed edge cache on the shard load.
  const totalBlockLoads = root.blocks.size + shard.blocks.size;
  const uniqueBlocks = new Set([...root.blocks.keys(), ...shard.blocks.keys()]).size;
  const sharedBlocks = totalBlockLoads - uniqueBlocks;
  const cold = await postJson(
    '/ontology/sql',
    { query: "SELECT label FROM Msc2020Code WHERE mscCode = '00A05'" },
    envA,
    deps,
  );
  assert.equal(cold.status, 200);
  assert.deepEqual((await cold.json()).result.rows, [{ label: 'Mathematics in general' }]);
  assert.equal(b2GetCount(store), uniqueBlocks);
  assert.equal(cold.headers.get(SNAPSHOT_CACHE_HEADER), 'miss');
  assert.equal(cold.headers.get(ONTOLOGY_CACHE_HITS_HEADER), String(sharedBlocks));
  assert.equal(cold.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), String(uniqueBlocks));

  // Fresh isolate bare SQL hits all cached immutable blocks with 0 B2 GETs
  clearSnapshotCache();
  const warm = await postJson(
    '/ontology/sql',
    { query: "SELECT label FROM Msc2020Code WHERE mscCode = '00A05'" },
    envA,
    deps,
  );
  assert.equal(warm.status, 200);
  assert.deepEqual((await warm.json()).result.rows, [{ label: 'Mathematics in general' }]);
  assert.equal(b2GetCount(store), uniqueBlocks);
  assert.equal(warm.headers.get(SNAPSHOT_CACHE_HEADER), 'miss');
  assert.equal(warm.headers.get(ONTOLOGY_CACHE_HITS_HEADER), String(totalBlockLoads));
  assert.equal(warm.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '0');

  // Changing ONTOLOGY_DEFAULT_BASIS_CID takes effect immediately (mutable pointer is never cached)
  clearSnapshotCache();
  const snapBShared = [...snapB.blocks.keys()].filter((cid) => edgeCache.has(ontologyBlockCacheUrl(cid))).length;
  const snapBMisses = snapB.blocks.size - snapBShared;
  const envB = { ...ENV, MAX_BLOCK_BYTES: '16777216', ONTOLOGY_DEFAULT_BASIS_CID: snapB.basisCid };
  const switched = await postJson('/ontology/sql', { query: 'SELECT id, amount FROM tender' }, envB, deps);
  assert.equal(switched.status, 200);
  const switchedJson = await switched.json();
  assert.equal(switchedJson.basisCid, snapB.basisCid);
  assert.deepEqual(switchedJson.result.rows, [{ id: 't-pointer-updated', amount: 999 }]);
  assert.equal(b2GetCount(store), uniqueBlocks + snapBMisses);
  assert.equal(switched.headers.get(ONTOLOGY_CACHE_HITS_HEADER), String(snapBShared));
  assert.equal(switched.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), String(snapBMisses));
});

test('AWAI-4703: READ_DENY_CIDS returns 451 fail-closed strictly before edge cache lookup (0 bypass)', async () => {
  clearSnapshotCache();
  const snap = makeSnapshot('deny-check', 123);
  const store = fakeStore();
  seedStore(store, snap);
  const baseCache = new MemoryEdgeSegmentCache();
  const env = { ...ENV, MAX_BLOCK_BYTES: '16777216' };

  // Warm edgeCache first
  const warmRes = await postJson(
    '/ontology/sql',
    { basisCid: snap.basisCid, query: 'SELECT id FROM tender' },
    env,
    { fetchImpl: store.fetchImpl, now: NOW, edgeCache: baseCache },
  );
  assert.equal(warmRes.status, 200);
  assert.equal(baseCache.size, 5);

  const getsAfterWarm = b2GetCount(store);
  const denyRootEnv = { ...env, READ_DENY_CIDS: snap.basisCid };

  // Root denied on BOTH warm L1 LRU and cold L1 LRU across SQL, SPARQL, and graph
  for (const clearLru of [false, true]) {
    if (clearLru) clearSnapshotCache();
    const spy = spyingEdgeCache(baseCache);
    const deps = { fetchImpl: store.fetchImpl, now: NOW, edgeCache: spy };

    const sqlRes = await postJson('/ontology/sql', { basisCid: snap.basisCid, query: 'SELECT id FROM tender' }, denyRootEnv, deps);
    assert.equal(sqlRes.status, 451);
    assert.equal(sqlRes.headers.get('cache-control'), 'no-store');

    const sparqlRes = await postJson(
      '/ontology/sparql',
      { basisCid: snap.basisCid, query: `PREFIX onto: <${DEFAULT_BASE_IRI}> SELECT ?s WHERE { ?s a onto:tender . }` },
      denyRootEnv,
      deps,
    );
    assert.equal(sparqlRes.status, 451);
    assert.equal(sparqlRes.headers.get('cache-control'), 'no-store');

    const graphRes = await getPath(`/ontology/graph?cid=${snap.basisCid}`, denyRootEnv, deps);
    assert.equal(graphRes.status, 451);
    assert.equal(graphRes.headers.get('cache-control'), 'no-store');

    assert.equal(spy.matchedUrls.length, 0, `root deny (clearLru=${clearLru}) must not call edgeCache.match`);
    assert.equal(spy.putUrls.length, 0, `root deny (clearLru=${clearLru}) must not call edgeCache.put`);
    assert.equal(b2GetCount(store), getsAfterWarm);
  }

  // Child denied after clearing L1 LRU: denied child URL is NEVER passed to edgeCache.match
  clearSnapshotCache();
  const childSpy = spyingEdgeCache(baseCache);
  const denyChildEnv = { ...env, READ_DENY_CIDS: snap.blockCids.facts };
  const childDeniedRes = await postJson(
    '/ontology/sql',
    { basisCid: snap.basisCid, query: 'SELECT id FROM tender' },
    denyChildEnv,
    { fetchImpl: store.fetchImpl, now: NOW, edgeCache: childSpy },
  );
  assert.equal(childDeniedRes.status, 451);
  assert.equal(childDeniedRes.headers.get('cache-control'), 'no-store');
  assert.ok(
    !childSpy.matchedUrls.includes(ontologyBlockCacheUrl(snap.blockCids.facts)),
    'denied child CID must never be looked up in edgeCache',
  );
  assert.equal(b2GetCount(store), getsAfterWarm);

  // Malformed READ_DENY_CIDS fails closed with 503 before edgeCache or B2
  clearSnapshotCache();
  const invalidSpy = spyingEdgeCache(baseCache);
  const invalidRes = await postJson(
    '/ontology/sql',
    { basisCid: snap.basisCid, query: 'SELECT id FROM tender' },
    { ...env, READ_DENY_CIDS: 'not-a-cid' },
    { fetchImpl: store.fetchImpl, now: NOW, edgeCache: invalidSpy },
  );
  assert.equal(invalidRes.status, 503);
  assert.equal(invalidSpy.matchedUrls.length, 0);
  assert.equal(b2GetCount(store), getsAfterWarm);
});

test('AWAI-4703: corrupt cached block fails SHA-256 verification, falls back to B2, and self-heals; failed loads cache nothing', async () => {
  clearSnapshotCache();
  const snap = makeSnapshot('integrity', 55);
  const store = fakeStore();
  seedStore(store, snap);
  const edgeCache = new MemoryEdgeSegmentCache();
  const env = { ...ENV, MAX_BLOCK_BYTES: '16777216' };
  const deps = { fetchImpl: store.fetchImpl, now: NOW, edgeCache };

  // Populate cache cleanly
  assert.equal(
    (await postJson('/ontology/sql', { basisCid: snap.basisCid, query: 'SELECT amount FROM tender' }, env, deps)).status,
    200,
  );
  assert.equal(b2GetCount(store), 5);

  // Tamper cached facts block bytes in place
  const factsUrl = ontologyBlockCacheUrl(snap.blockCids.facts);
  const validFacts = snap.blocks.get(snap.blockCids.facts)!;
  const tampered = new Uint8Array(validFacts);
  tampered[tampered.length - 1] ^= 0xff;
  await edgeCache.put(
    factsUrl,
    new Response(tampered, {
      status: 200,
      headers: {
        'content-type': 'application/vnd.ipld.dag-cbor',
        'content-length': String(tampered.length),
        'cache-control': ONTOLOGY_BLOCK_CACHE_CONTROL,
      },
    }),
  );

  // Fresh isolate detects SHA-256 mismatch, fetches only that 1 block from B2, returns valid data, and self-heals
  clearSnapshotCache();
  const healed = await postJson(
    '/ontology/sql',
    { basisCid: snap.basisCid, query: 'SELECT amount FROM tender' },
    env,
    deps,
  );
  assert.equal(healed.status, 200);
  assert.deepEqual((await healed.json()).result.rows, [{ amount: 55 }]);
  assert.equal(b2GetCount(store), 6);
  assert.equal(healed.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '4');
  assert.equal(healed.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '1');

  // Next fresh isolate hits all 5 blocks cleanly with 0 B2 GETs
  clearSnapshotCache();
  const afterHeal = await postJson(
    '/ontology/sql',
    { basisCid: snap.basisCid, query: 'SELECT amount FROM tender' },
    env,
    deps,
  );
  assert.equal(afterHeal.status, 200);
  assert.equal(b2GetCount(store), 6);
  assert.equal(afterHeal.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '5');
  assert.equal(afterHeal.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '0');

  // Incomplete closure (missing child block -> 502) caches 0 entries
  clearSnapshotCache();
  const incompleteSnap = makeSnapshot('incomplete', 1);
  const incompleteStore = fakeStore();
  incompleteStore.objects.set(`ipld/${incompleteSnap.basisCid}`, incompleteSnap.blocks.get(incompleteSnap.basisCid)!);
  const emptyCache = new MemoryEdgeSegmentCache();
  const incRes = await postJson(
    '/ontology/sql',
    { basisCid: incompleteSnap.basisCid, query: 'SELECT id FROM tender' },
    env,
    { fetchImpl: incompleteStore.fetchImpl, now: NOW, edgeCache: emptyCache },
  );
  assert.equal(incRes.status, 502);
  assert.equal(emptyCache.size, 0);

  // Non-canonical DAG-CBOR block (400) caches 0 entries
  clearSnapshotCache();
  const badCbor = Buffer.from('a2616201616102', 'hex');
  const badCid = cidFor(badCbor, CODEC_DAG_CBOR);
  const badStore = fakeStore();
  badStore.objects.set(`ipld/${badCid}`, badCbor);
  const badCache = new MemoryEdgeSegmentCache();
  const badRes = await getPath(`/ontology/graph?cid=${badCid}`, env, {
    fetchImpl: badStore.fetchImpl,
    now: NOW,
    edgeCache: badCache,
  });
  assert.equal(badRes.status, 400);
  assert.equal(badCache.size, 0);

  // ontologyBlockCacheUrl rejects CIDv0, malformed strings, and path-traversal inputs
  for (const invalidCid of ['QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG', 'not-a-cid', '../secret', '']) {
    assert.throws(() => ontologyBlockCacheUrl(invalidCid), /invalid-basis-cid/);
  }
});

test('AWAI-4703: absent caches.default, globalThis.caches.default, opt-out flags, and throwing cache degrade safely', async () => {
  clearSnapshotCache();
  const snap = makeSnapshot('runtime-seam', 321);
  const store = fakeStore();
  seedStore(store, snap);
  const env = { ...ENV, MAX_BLOCK_BYTES: '16777216' };

  // 1. Default Node runtime (no caches.default, no deps.edgeCache) works cleanly
  assert.equal('caches' in globalThis ? (globalThis as { caches?: { default?: unknown } }).caches?.default : undefined, undefined);
  const nodeRes = await postJson(
    '/ontology/sql',
    { basisCid: snap.basisCid, query: 'SELECT amount FROM tender' },
    env,
    { fetchImpl: store.fetchImpl, now: NOW },
  );
  assert.equal(nodeRes.status, 200);
  assert.deepEqual((await nodeRes.json()).result.rows, [{ amount: 321 }]);
  assert.equal(nodeRes.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '0');
  assert.equal(nodeRes.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '0');
  assert.equal(b2GetCount(store), 5);

  // 2. Simulated workerd globalThis.caches.default is picked up automatically
  const globalBacking = new MemoryEdgeSegmentCache();
  const hadCaches = Object.prototype.hasOwnProperty.call(globalThis, 'caches');
  const prevCachesDesc = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    writable: true,
    value: {
      default: {
        match: (req: Request | string) => globalBacking.match(typeof req === 'string' ? req : req.url),
        put: (req: Request | string, res: Response) => globalBacking.put(typeof req === 'string' ? req : req.url, res),
      },
    },
  });
  try {
    clearSnapshotCache();
    const coldCf = await postJson(
      '/ontology/sql',
      { basisCid: snap.basisCid, query: 'SELECT amount FROM tender' },
      env,
      { fetchImpl: store.fetchImpl, now: NOW },
    );
    assert.equal(coldCf.status, 200);
    assert.equal(coldCf.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '0');
    assert.equal(coldCf.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '5');
    assert.equal(b2GetCount(store), 10);

    clearSnapshotCache();
    const warmCf = await postJson(
      '/ontology/sql',
      { basisCid: snap.basisCid, query: 'SELECT amount FROM tender' },
      env,
      { fetchImpl: store.fetchImpl, now: NOW },
    );
    assert.equal(warmCf.status, 200);
    assert.equal(warmCf.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '5');
    assert.equal(warmCf.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '0');
    assert.equal(b2GetCount(store), 10);

    // deps.edgeCache: null opts out even when globalThis.caches.default is warm
    clearSnapshotCache();
    const optOutDeps = await postJson(
      '/ontology/sql',
      { basisCid: snap.basisCid, query: 'SELECT amount FROM tender' },
      env,
      { fetchImpl: store.fetchImpl, now: NOW, edgeCache: null },
    );
    assert.equal(optOutDeps.status, 200);
    assert.equal(optOutDeps.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '0');
    assert.equal(optOutDeps.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '0');
    assert.equal(b2GetCount(store), 15);

    // ONTOLOGY_DISABLE_EDGE_CACHE='true' opts out even when globalThis.caches.default is warm
    clearSnapshotCache();
    const optOutEnv = await postJson(
      '/ontology/sql',
      { basisCid: snap.basisCid, query: 'SELECT amount FROM tender' },
      { ...env, ONTOLOGY_DISABLE_EDGE_CACHE: 'true' },
      { fetchImpl: store.fetchImpl, now: NOW },
    );
    assert.equal(optOutEnv.status, 200);
    assert.equal(optOutEnv.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '0');
    assert.equal(optOutEnv.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '0');
    assert.equal(b2GetCount(store), 20);
  } finally {
    if (hadCaches && prevCachesDesc) {
      Object.defineProperty(globalThis, 'caches', prevCachesDesc);
    } else {
      delete (globalThis as { caches?: unknown }).caches;
    }
  }

  // 3. Throwing edgeCache degrades gracefully to B2 without failing requests
  clearSnapshotCache();
  const brokenCache = {
    async match() {
      throw new Error('cache read failed');
    },
    async put() {
      throw new Error('cache write failed');
    },
  };
  const degraded = await getPath(`/ontology/graph?cid=${snap.basisCid}`, env, {
    fetchImpl: store.fetchImpl,
    now: NOW,
    edgeCache: brokenCache,
  });
  assert.equal(degraded.status, 200);
  assert.equal(degraded.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '0');
  assert.equal(degraded.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '5');
  assert.equal(b2GetCount(store), 25);
});

test('AWAI-4703: FOUNDRY_SNAPSHOT_LIMITS (objectPayload) bypasses public v1 edgeCache so authorized Foundry loads never warm or read caches.default', async () => {
  clearSnapshotCache();
  const snap = makeSnapshot('foundry-isolated', 888);
  const store = fakeStore();
  seedStore(store, snap);
  const baseCache = new MemoryEdgeSegmentCache();
  const spy = spyingEdgeCache(baseCache);
  const env = { ...ENV, MAX_BLOCK_BYTES: '16777216' };

  assert.equal(resolveOntologyEdgeCache({ edgeCache: spy }, FOUNDRY_SNAPSHOT_LIMITS), null);

  let directReads = 0;
  const loaded = await loadSnapshotFromStore(
    snap.basisCid,
    {
      hasStore: true,
      storeScope: 'foundry-isolation-test',
      edgeCache: spy,
      readPublicBlock: async (cid: string) => {
        directReads += 1;
        const bytes = snap.blocks.get(cid);
        return bytes ? { bytes, source: 'store' } : { absent: true };
      },
      readDenied: () => null,
      readDenyInvalid: false,
      denyHeaders: { 'cache-control': 'no-store' },
    },
    FOUNDRY_SNAPSHOT_LIMITS,
  );
  assert.equal(loaded.basisCid, snap.basisCid);
  assert.equal(directReads, 5);
  assert.equal(spy.matchedUrls.length, 0);
  assert.equal(spy.putUrls.length, 0);
  assert.equal(baseCache.size, 0);

  // Subsequent cold public read via /ontology/v1/inspect/<cid> hits B2 (5 misses, 0 hits) and warms edgeCache
  clearSnapshotCache();
  const coldPublic = await getPath(`/ontology/v1/inspect/${snap.basisCid}`, env, {
    fetchImpl: store.fetchImpl,
    now: NOW,
    edgeCache: baseCache,
  });
  assert.equal(coldPublic.status, 200);
  assert.equal(b2GetCount(store), 5);
  assert.equal(baseCache.size, 5);

  // Fresh isolate public read now hits edgeCache with 0 additional B2 GETs
  clearSnapshotCache();
  const warmPublic = await getPath(`/ontology/graph?cid=${snap.basisCid}`, env, {
    fetchImpl: store.fetchImpl,
    now: NOW,
    edgeCache: baseCache,
  });
  assert.equal(warmPublic.status, 200);
  assert.equal(b2GetCount(store), 5);
  assert.equal(warmPublic.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '5');
  assert.equal(warmPublic.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '0');
});
