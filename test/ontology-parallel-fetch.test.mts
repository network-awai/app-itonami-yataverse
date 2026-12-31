// AWAI-5057: bounded-concurrency parallel block & composite-shard fetch tests.
import test from 'node:test';
import assert from 'node:assert/strict';

import { handle as workerHandle } from '../worker/src/index.mts';
import {
  clearSnapshotCache,
  FOUNDRY_SNAPSHOT_LIMITS,
  loadSnapshotFromStore,
  ONTOLOGY_FETCH_DEFAULT_CONCURRENCY,
  ONTOLOGY_FETCH_MAX_CONCURRENCY,
  ONTOLOGY_CACHE_HITS_HEADER,
  ONTOLOGY_CACHE_MISSES_HEADER,
  ontologyBlockCacheUrl,
  resolveOntologyFetchConcurrency,
  SNAPSHOT_CACHE_HEADER,
} from '../worker/src/ontology.mts';
import { MemoryEdgeSegmentCache } from '../worker/src/b2-range.mts';
import { buildOntologySnapshot, DEFAULT_BASE_IRI } from '../src/ontology.mts';
import { ENV, NOW, fakeStore } from './worker-fixtures.mts';

function seedStore(store: ReturnType<typeof fakeStore>, snap: ReturnType<typeof buildOntologySnapshot>) {
  for (const [cid, bytes] of snap.blocks) {
    store.objects.set(`ipld/${cid}`, bytes);
  }
}

function makeMscShard(shardId: string, mscCode: string, label: string) {
  return buildOntologySnapshot({
    id: shardId,
    objectTypes: [
      { id: 'Msc2020Code', name: 'MSC 2020 Code', attributes: { mscCode: 'string', label: 'string' }, key: ['mscCode'] },
    ],
    connectors: [
      { id: 'itonami.math.msc2020', name: 'MSC 2020 Codes', objectType: 'Msc2020Code', status: 'implemented' },
    ],
    facts: [
      { id: `msc-code:${mscCode}`, connectorId: 'itonami.math.msc2020', mscCode, label },
    ],
  });
}

function makeCompositeRoot(id: string, shards: Array<{ shardId: string; basisCid: string; tableName?: string; rows?: number }>) {
  return buildOntologySnapshot({
    id,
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
        rows: shards.map((s) => ({
          shardId: s.shardId,
          basisCid: s.basisCid,
          tableName: s.tableName ?? 'Msc2020Code',
          rows: s.rows ?? 1,
          bytes: 1,
        })),
      },
    },
  });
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

interface BarrierFetchOptions {
  skipCids?: Set<string>;
  gateTarget?: number;
  releaseOrder?: 'fifo' | 'lifo';
  timeoutMs?: number;
  delayCids?: Map<string, number>;
}

function createBarrierFetch(baseFetch: typeof fetch, opts: BarrierFetchOptions = {}) {
  const skipCids = opts.skipCids ?? new Set<string>();
  const gateTarget = opts.gateTarget ?? 2;
  const releaseOrder = opts.releaseOrder ?? 'lifo';
  const timeoutMs = opts.timeoutMs ?? 250;
  const delayCids = opts.delayCids ?? new Map<string, number>();

  let inFlight = 0;
  let peakInFlight = 0;
  let totalGets = 0;
  const getsByCid = new Map<string, number>();
  const waiters: Array<() => void> = [];
  let gateOpened = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const releaseAll = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    const pending = waiters.splice(0);
    if (releaseOrder === 'lifo') pending.reverse();
    for (const release of pending) release();
  };

  const fetchImpl = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
    const u = new URL(rawUrl);
    const method = init?.method ?? 'GET';
    const isB2Get = method === 'GET' && u.pathname.startsWith('/bucket/ipld/');
    if (!isB2Get) return baseFetch(url, init);

    const cid = u.pathname.slice('/bucket/ipld/'.length);
    totalGets += 1;
    getsByCid.set(cid, (getsByCid.get(cid) ?? 0) + 1);

    inFlight += 1;
    if (inFlight > peakInFlight) peakInFlight = inFlight;

    try {
      const explicitDelay = delayCids.get(cid);
      if (explicitDelay && explicitDelay > 0) {
        await new Promise((resolve) => setTimeout(resolve, explicitDelay));
      } else if (!skipCids.has(cid) && !gateOpened && gateTarget > 1) {
        await new Promise<void>((resolve) => {
          waiters.push(resolve);
          if (waiters.length >= gateTarget) {
            gateOpened = true;
            releaseAll();
          } else if (timer === null) {
            timer = setTimeout(() => {
              releaseAll();
            }, timeoutMs);
          }
        });
      }
      return await baseFetch(url, init);
    } finally {
      inFlight -= 1;
    }
  };

  return {
    fetchImpl,
    get peakInFlight() {
      return peakInFlight;
    },
    get totalGets() {
      return totalGets;
    },
    getsByCid,
    resetGate() {
      gateOpened = false;
      releaseAll();
    },
  };
}

test('AWAI-5057: resolveOntologyFetchConcurrency clamps values safely to [1, 6]', () => {
  assert.equal(ONTOLOGY_FETCH_DEFAULT_CONCURRENCY, 6);
  assert.equal(ONTOLOGY_FETCH_MAX_CONCURRENCY, 6);
  assert.equal(resolveOntologyFetchConcurrency({}), 6);
  assert.equal(resolveOntologyFetchConcurrency({ env: { ONTOLOGY_FETCH_CONCURRENCY: '' } }), 6);
  assert.equal(resolveOntologyFetchConcurrency({ env: { ONTOLOGY_FETCH_CONCURRENCY: '   ' } }), 6);
  assert.equal(resolveOntologyFetchConcurrency({ env: { ONTOLOGY_FETCH_CONCURRENCY: 'abc' } }), 6);
  assert.equal(resolveOntologyFetchConcurrency({ env: { ONTOLOGY_FETCH_CONCURRENCY: '2' } }), 2);
  assert.equal(resolveOntologyFetchConcurrency({ env: { ONTOLOGY_FETCH_CONCURRENCY: '0' } }), 1);
  assert.equal(resolveOntologyFetchConcurrency({ env: { ONTOLOGY_FETCH_CONCURRENCY: '-3' } }), 1);
  assert.equal(resolveOntologyFetchConcurrency({ env: { ONTOLOGY_FETCH_CONCURRENCY: '99' } }), 6);
  assert.equal(resolveOntologyFetchConcurrency({ fetchConcurrency: 3, deps: { fetchConcurrency: 4 }, env: { ONTOLOGY_FETCH_CONCURRENCY: '5' } }), 3);
  assert.equal(resolveOntologyFetchConcurrency({ deps: { fetchConcurrency: 4 }, env: { ONTOLOGY_FETCH_CONCURRENCY: '5' } }), 4);
  assert.equal(resolveOntologyFetchConcurrency({ fetchConcurrency: 0 }), 1);
  assert.equal(resolveOntologyFetchConcurrency({ fetchConcurrency: 50 }), 6);
});

test('AWAI-5057: cold composite-shard POST /ontology/sql overlaps fetches in parallel within cap and keeps deterministic row order', async () => {
  const shards = [
    makeMscShard('msc-shard-01', '00A01', 'Alpha'),
    makeMscShard('msc-shard-02', '00A02', 'Beta'),
    makeMscShard('msc-shard-03', '00A03', 'Gamma'),
    makeMscShard('msc-shard-04', '00A04', 'Delta'),
  ];
  const root = makeCompositeRoot(
    'msc-parallel-root',
    shards.map((s, idx) => ({ shardId: `msc-0${idx + 1}`, basisCid: s.basisCid })),
  );

  // Default concurrency (6): overlaps > 1, capped at <= 6, LIFO completion still yields deterministic order
  {
    clearSnapshotCache();
    const store = fakeStore();
    for (const s of shards) seedStore(store, s);
    seedStore(store, root);
    const gate = createBarrierFetch(store.fetchImpl, {
      skipCids: new Set([root.basisCid]),
      gateTarget: 4,
      releaseOrder: 'lifo',
    });
    const edgeCache = new MemoryEdgeSegmentCache();
    const env = { ...ENV, MAX_BLOCK_BYTES: '16777216', ONTOLOGY_DEFAULT_BASIS_CID: root.basisCid };
    const res = await postJson('/ontology/sql', { query: 'SELECT mscCode, label FROM Msc2020Code' }, env, {
      fetchImpl: gate.fetchImpl,
      now: NOW,
      edgeCache,
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(
      body.result.rows,
      [
        { mscCode: '00A01', label: 'Alpha' },
        { mscCode: '00A02', label: 'Beta' },
        { mscCode: '00A03', label: 'Gamma' },
        { mscCode: '00A04', label: 'Delta' },
      ],
    );
    assert.ok(gate.peakInFlight > 1, `expected parallel overlap > 1, got ${gate.peakInFlight}`);
    assert.ok(gate.peakInFlight <= ONTOLOGY_FETCH_DEFAULT_CONCURRENCY, `expected <= 6, got ${gate.peakInFlight}`);
  }

  // Explicit concurrency cap = 2: peakInFlight must be strictly 2 (never exceeds cap even across shards * children)
  {
    clearSnapshotCache();
    const store = fakeStore();
    for (const s of shards) seedStore(store, s);
    seedStore(store, root);
    const gate = createBarrierFetch(store.fetchImpl, {
      skipCids: new Set([root.basisCid]),
      gateTarget: 2,
      releaseOrder: 'lifo',
    });
    const env = {
      ...ENV,
      MAX_BLOCK_BYTES: '16777216',
      ONTOLOGY_DEFAULT_BASIS_CID: root.basisCid,
      ONTOLOGY_FETCH_CONCURRENCY: '2',
    };
    const res = await postJson('/ontology/sql', { query: 'SELECT mscCode FROM Msc2020Code' }, env, {
      fetchImpl: gate.fetchImpl,
      now: NOW,
      edgeCache: new MemoryEdgeSegmentCache(),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(
      (await res.json()).result.rows,
      [{ mscCode: '00A01' }, { mscCode: '00A02' }, { mscCode: '00A03' }, { mscCode: '00A04' }],
    );
    assert.equal(gate.peakInFlight, 2);
  }

  // Oversized concurrency env (50) is clamped to ONTOLOGY_FETCH_MAX_CONCURRENCY (6)
  {
    clearSnapshotCache();
    const store = fakeStore();
    for (const s of shards) seedStore(store, s);
    seedStore(store, root);
    const gate = createBarrierFetch(store.fetchImpl, {
      skipCids: new Set([root.basisCid]),
      gateTarget: 6,
      releaseOrder: 'lifo',
    });
    const env = {
      ...ENV,
      MAX_BLOCK_BYTES: '16777216',
      ONTOLOGY_DEFAULT_BASIS_CID: root.basisCid,
      ONTOLOGY_FETCH_CONCURRENCY: '50',
    };
    const res = await postJson('/ontology/sql', { query: 'SELECT mscCode FROM Msc2020Code' }, env, {
      fetchImpl: gate.fetchImpl,
      now: NOW,
      edgeCache: new MemoryEdgeSegmentCache(),
    });
    assert.equal(res.status, 200);
    assert.ok(gate.peakInFlight > 1, `expected parallel overlap > 1, got ${gate.peakInFlight}`);
    assert.ok(gate.peakInFlight <= ONTOLOGY_FETCH_MAX_CONCURRENCY, `expected <= 6, got ${gate.peakInFlight}`);
  }
});

test('AWAI-5057: cold POST /ontology/sparql and GET /ontology/graph overlap child block fetches in parallel', async () => {
  const snap = buildOntologySnapshot({
    id: 'parallel-single-snap',
    objectTypes: [
      { id: 'tender', name: 'Tender', attributes: { id: 'string', amount: 'long' }, key: ['id'] },
    ],
    connectors: [
      { id: 'jp.kkj', name: 'KKJ', objectType: 'tender', status: 'implemented' },
    ],
    facts: [
      { id: 't-par', connectorId: 'jp.kkj', amount: 314 },
    ],
    datasetTables: {
      ExtraMeta: {
        columns: [{ name: 'k', type: 'string' }],
        rows: [{ k: 'v' }],
      },
    },
  });
  const env = { ...ENV, MAX_BLOCK_BYTES: '16777216' };

  // Cold POST /ontology/sparql
  {
    clearSnapshotCache();
    const store = fakeStore();
    seedStore(store, snap);
    const gate = createBarrierFetch(store.fetchImpl, {
      skipCids: new Set([snap.basisCid]),
      gateTarget: 3,
      releaseOrder: 'lifo',
    });
    const res = await postJson(
      '/ontology/sparql',
      {
        basisCid: snap.basisCid,
        query: `PREFIX onto: <${DEFAULT_BASE_IRI}> SELECT ?a WHERE { ?s onto:amount ?a . }`,
      },
      env,
      { fetchImpl: gate.fetchImpl, now: NOW, edgeCache: new MemoryEdgeSegmentCache() },
    );
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).result.rows, [{ '?a': 314 }]);
    assert.ok(gate.peakInFlight >= 2 && gate.peakInFlight <= ONTOLOGY_FETCH_MAX_CONCURRENCY, `sparql peak=${gate.peakInFlight}`);
  }

  // Cold GET /ontology/graph
  {
    clearSnapshotCache();
    const store = fakeStore();
    seedStore(store, snap);
    const gate = createBarrierFetch(store.fetchImpl, {
      skipCids: new Set([snap.basisCid]),
      gateTarget: 3,
      releaseOrder: 'lifo',
    });
    const res = await getPath(`/ontology/graph?cid=${snap.basisCid}`, env, {
      fetchImpl: gate.fetchImpl,
      now: NOW,
      edgeCache: new MemoryEdgeSegmentCache(),
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).basisCid, snap.basisCid);
    assert.ok(gate.peakInFlight >= 2 && gate.peakInFlight <= ONTOLOGY_FETCH_MAX_CONCURRENCY, `graph peak=${gate.peakInFlight}`);
  }
});

test('AWAI-5057: shared child CIDs across shards and duplicate shard refs are fetched only once (with and without edgeCache)', async () => {
  const shardA = makeMscShard('shared-a', '00A01', 'Alpha');
  const shardB = makeMscShard('shared-b', '00A02', 'Beta');
  const shardC = makeMscShard('shared-c', '00A03', 'Gamma');
  const root = makeCompositeRoot('shared-dedup-root', [
    { shardId: 'a', basisCid: shardA.basisCid },
    { shardId: 'b', basisCid: shardB.basisCid },
    { shardId: 'c', basisCid: shardC.basisCid },
    { shardId: 'c-dup', basisCid: shardC.basisCid },
  ]);

  assert.equal(shardA.blockCids.registry, shardB.blockCids.registry);
  assert.notEqual(shardA.blockCids.registry, root.blockCids.registry);
  assert.equal(shardA.blockCids.joins, root.blockCids.joins);

  const uniqueShards = [shardA, shardB, shardC];
  const allUniqueBlocks = new Set([
    ...root.blocks.keys(),
    ...uniqueShards.flatMap((s) => [...s.blocks.keys()]),
  ]);
  const totalBlockLoads = root.blocks.size + uniqueShards.reduce((sum, s) => sum + s.blocks.size, 0);
  const sharedBlocks = totalBlockLoads - allUniqueBlocks.size;
  assert.ok(sharedBlocks > 0);

  const env = { ...ENV, MAX_BLOCK_BYTES: '16777216', ONTOLOGY_DEFAULT_BASIS_CID: root.basisCid };

  // 1. With MemoryEdgeSegmentCache: shared CID delayed to force concurrent in-flight collision
  {
    clearSnapshotCache();
    const store = fakeStore();
    for (const s of uniqueShards) seedStore(store, s);
    seedStore(store, root);
    const delayCids = new Map([[shardA.blockCids.registry, 50]]);
    const gate = createBarrierFetch(store.fetchImpl, {
      skipCids: new Set([root.basisCid]),
      gateTarget: 1,
      delayCids,
    });
    const edgeCache = new MemoryEdgeSegmentCache();
    const cold = await postJson('/ontology/sql', { query: 'SELECT COUNT(*) AS n FROM Msc2020Code' }, env, {
      fetchImpl: gate.fetchImpl,
      now: NOW,
      edgeCache,
    });
    assert.equal(cold.status, 200);
    assert.deepEqual((await cold.json()).result.rows, [{ n: 4 }]);
    assert.equal(gate.totalGets, allUniqueBlocks.size);
    for (const cid of allUniqueBlocks) {
      assert.equal(gate.getsByCid.get(cid), 1, `expected single B2 GET for ${cid}`);
    }
    assert.equal(cold.headers.get(SNAPSHOT_CACHE_HEADER), 'miss');
    assert.equal(cold.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), String(allUniqueBlocks.size));
    assert.equal(cold.headers.get(ONTOLOGY_CACHE_HITS_HEADER), String(sharedBlocks));

    // Fresh isolate warm follow-up hits edgeCache with 0 B2 GETs
    clearSnapshotCache();
    const warmGetsBefore = gate.totalGets;
    const warm = await postJson('/ontology/sql', { query: 'SELECT COUNT(*) AS n FROM Msc2020Code' }, env, {
      fetchImpl: gate.fetchImpl,
      now: NOW,
      edgeCache,
    });
    assert.equal(warm.status, 200);
    assert.equal(gate.totalGets, warmGetsBefore);
    assert.equal(warm.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '0');
    assert.equal(warm.headers.get(ONTOLOGY_CACHE_HITS_HEADER), String(totalBlockLoads));
  }

  // 2. With edgeCache: null (pure per-session in-flight dedup)
  {
    clearSnapshotCache();
    const store = fakeStore();
    for (const s of uniqueShards) seedStore(store, s);
    seedStore(store, root);
    const delayCids = new Map([[shardA.blockCids.registry, 50]]);
    const gate = createBarrierFetch(store.fetchImpl, {
      skipCids: new Set([root.basisCid]),
      gateTarget: 1,
      delayCids,
    });
    const res = await postJson('/ontology/sql', { query: 'SELECT COUNT(*) AS n FROM Msc2020Code' }, env, {
      fetchImpl: gate.fetchImpl,
      now: NOW,
      edgeCache: null,
    });
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).result.rows, [{ n: 4 }]);
    assert.equal(gate.totalGets, allUniqueBlocks.size);
    for (const cid of allUniqueBlocks) {
      assert.equal(gate.getsByCid.get(cid), 1, `expected single B2 GET without edgeCache for ${cid}`);
    }
    assert.equal(res.headers.get(ONTOLOGY_CACHE_HITS_HEADER), '0');
    assert.equal(res.headers.get(ONTOLOGY_CACHE_MISSES_HEADER), '0');
  }
});

test('AWAI-5057: READ_DENY_CIDS fails closed (451/503) before any edgeCache.match, edgeCache.put, or B2 GET', async () => {
  const shard1 = makeMscShard('deny-s1', '00A01', 'Alpha');
  const shard2 = makeMscShard('deny-s2', '00A02', 'Beta');
  const shard3 = makeMscShard('deny-s3', '00A03', 'Gamma');
  const root = makeCompositeRoot('deny-composite-root', [
    { shardId: 's1', basisCid: shard1.basisCid },
    { shardId: 's2', basisCid: shard2.basisCid },
    { shardId: 's3', basisCid: shard3.basisCid },
  ]);
  const store = fakeStore();
  for (const s of [shard1, shard2, shard3]) seedStore(store, s);
  seedStore(store, root);
  const baseCache = new MemoryEdgeSegmentCache();
  const baseEnv = { ...ENV, MAX_BLOCK_BYTES: '16777216', ONTOLOGY_DEFAULT_BASIS_CID: root.basisCid };

  // Warm cache cleanly first
  clearSnapshotCache();
  const warmRes = await postJson('/ontology/sql', { query: 'SELECT COUNT(*) AS n FROM Msc2020Code' }, baseEnv, {
    fetchImpl: store.fetchImpl,
    now: NOW,
    edgeCache: baseCache,
  });
  assert.equal(warmRes.status, 200);
  const getsAfterWarm = store.log.filter((e) => e.method === 'GET' && e.path.startsWith('/bucket/')).length;

  const checkDeny = async (
    label: string,
    denyEnvValue: string,
    expectedStatus: number,
    forbiddenCid: string | null,
    expectZeroMatches: boolean,
  ) => {
    clearSnapshotCache();
    const spy = spyingEdgeCache(baseCache);
    const res = await postJson(
      '/ontology/sql',
      { query: 'SELECT COUNT(*) AS n FROM Msc2020Code' },
      { ...baseEnv, READ_DENY_CIDS: denyEnvValue },
      { fetchImpl: store.fetchImpl, now: NOW, edgeCache: spy },
    );
    assert.equal(res.status, expectedStatus, label);
    assert.equal(res.headers.get('cache-control'), 'no-store', label);
    const getsNow = store.log.filter((e) => e.method === 'GET' && e.path.startsWith('/bucket/')).length;
    assert.equal(getsNow, getsAfterWarm, `${label}: expected 0 B2 GETs`);
    assert.equal(spy.putUrls.length, 0, `${label}: expected 0 edgeCache.put calls`);
    if (expectZeroMatches) {
      assert.equal(spy.matchedUrls.length, 0, `${label}: expected 0 edgeCache.match calls`);
    }
    if (forbiddenCid) {
      const forbiddenUrl = ontologyBlockCacheUrl(forbiddenCid);
      assert.ok(!spy.matchedUrls.includes(forbiddenUrl), `${label}: denied CID must never call edgeCache.match`);
      assert.ok(!spy.putUrls.includes(forbiddenUrl), `${label}: denied CID must never call edgeCache.put`);
    }
  };

  await checkDeny('denied root CID', root.basisCid, 451, root.basisCid, true);
  await checkDeny('denied root child CID', root.blockCids.datasetTables, 451, root.blockCids.datasetTables, false);
  await checkDeny('denied shard basisCid', shard2.basisCid, 451, shard2.basisCid, false);
  await checkDeny('denied shard child CID', shard2.blockCids.facts, 451, shard2.blockCids.facts, false);
  await checkDeny('malformed READ_DENY_CIDS', 'not-a-cid', 503, null, true);
});

test('AWAI-5057: FOUNDRY_SNAPSHOT_LIMITS (objectPayload) parallelizes fetches while staying excluded from caches.default', async () => {
  clearSnapshotCache();
  const snap = buildOntologySnapshot({
    id: 'foundry-parallel-isolated',
    objectTypes: [
      { id: 'tender', name: 'Tender', attributes: { id: 'string', amount: 'long' }, key: ['id'] },
    ],
    connectors: [
      { id: 'jp.kkj', name: 'KKJ', objectType: 'tender', status: 'implemented' },
    ],
    facts: [
      { id: 't-f1', connectorId: 'jp.kkj', amount: 55 },
    ],
  });
  const baseCache = new MemoryEdgeSegmentCache();
  const spy = spyingEdgeCache(baseCache);
  const globalMatched: string[] = [];
  const globalPut: string[] = [];

  const hadCaches = Object.prototype.hasOwnProperty.call(globalThis, 'caches');
  const prevCachesDesc = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    writable: true,
    value: {
      default: {
        match: async (req: Request | string) => {
          globalMatched.push(typeof req === 'string' ? req : req.url);
          return undefined;
        },
        put: async (req: Request | string) => {
          globalPut.push(typeof req === 'string' ? req : req.url);
        },
      },
    },
  });

  let inFlight = 0;
  let peakInFlight = 0;
  let gateOpened = false;
  const waiters: Array<() => void> = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const releaseAll = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    for (const r of waiters.splice(0)) r();
  };

  try {
    const loaded = await loadSnapshotFromStore(
      snap.basisCid,
      {
        hasStore: true,
        storeScope: 'foundry-parallel-isolation-test',
        edgeCache: spy,
        readPublicBlock: async (cid: string) => {
          inFlight += 1;
          if (inFlight > peakInFlight) peakInFlight = inFlight;
          try {
            if (cid !== snap.basisCid && !gateOpened) {
              await new Promise<void>((resolve) => {
                waiters.push(resolve);
                if (waiters.length >= 3) {
                  gateOpened = true;
                  releaseAll();
                } else if (timer === null) {
                  timer = setTimeout(releaseAll, 250);
                }
              });
            }
            const bytes = snap.blocks.get(cid);
            return bytes ? { bytes, source: 'store' } : { absent: true };
          } finally {
            inFlight -= 1;
          }
        },
        readDenied: () => null,
        readDenyInvalid: false,
        denyHeaders: { 'cache-control': 'no-store' },
      },
      FOUNDRY_SNAPSHOT_LIMITS,
    );
    assert.equal(loaded.basisCid, snap.basisCid);
    assert.ok(peakInFlight >= 2 && peakInFlight <= ONTOLOGY_FETCH_MAX_CONCURRENCY, `foundry peak=${peakInFlight}`);
    assert.equal(spy.matchedUrls.length, 0);
    assert.equal(spy.putUrls.length, 0);
    assert.equal(globalMatched.length, 0);
    assert.equal(globalPut.length, 0);
    assert.equal(baseCache.size, 0);
  } finally {
    releaseAll();
    if (hadCaches && prevCachesDesc) {
      Object.defineProperty(globalThis, 'caches', prevCachesDesc);
    } else {
      delete (globalThis as { caches?: unknown }).caches;
    }
  }
});

test('AWAI-5057: missing child block during parallel fetch returns 502 and caches nothing', async () => {
  clearSnapshotCache();
  const snap = buildOntologySnapshot({
    id: 'parallel-missing-child',
    objectTypes: [
      { id: 'tender', name: 'Tender', attributes: { id: 'string' }, key: ['id'] },
    ],
    connectors: [
      { id: 'jp.kkj', name: 'KKJ', objectType: 'tender', status: 'implemented' },
    ],
    facts: [
      { id: 't-miss', connectorId: 'jp.kkj' },
    ],
  });
  const store = fakeStore();
  for (const [cid, bytes] of snap.blocks) {
    if (cid === snap.blockCids.facts) continue;
    store.objects.set(`ipld/${cid}`, bytes);
  }
  const edgeCache = new MemoryEdgeSegmentCache();
  const res = await postJson(
    '/ontology/sql',
    { basisCid: snap.basisCid, query: 'SELECT id FROM tender' },
    { ...ENV, MAX_BLOCK_BYTES: '16777216' },
    { fetchImpl: store.fetchImpl, now: NOW, edgeCache },
  );
  assert.equal(res.status, 502);
  assert.equal(edgeCache.size, 0);
});
