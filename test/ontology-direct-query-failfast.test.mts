import test from 'node:test';
import assert from 'node:assert/strict';

// AWAI-4614 regression tests: malformed POST /ontology/sql and
// POST /ontology/sparql payloads must fail fast with HTTP 400 BEFORE any
// snapshot fetch from B2. Before the fix, handleDirectQuery materialized the
// default basis snapshot (B2 fetches, DAG-CBOR verification, composite-shard
// loading) and only then let invokeOntologyOperation reject unknown fields,
// so a cold invalid request paid the full ~12-17 s cold-snapshot cost.

import { handle as workerHandle } from '../worker/src/index.mts';
import { ENV, NOW, fakeStore } from './worker-fixtures.mts';
import { buildOntologySnapshot } from '../src/ontology.mts';

function b2GetCount(store) {
  return store.log.filter((entry) => entry.method === 'GET' && entry.path.startsWith('/bucket/')).length;
}

async function post(store, path, body, env = ENV) {
  const deps = { fetchImpl: store.fetchImpl, now: NOW };
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return workerHandle(
    new Request(`https://yataverse.com${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: raw,
    }),
    env,
    deps,
  );
}

const INVALID_SQL_CASES = [
  ['unknown sql field (live-probe payload)', { sql: 'SELECT COUNT(*) AS n FROM Msc2020Code' }, 'unknown-input-field'],
  ['unknown extra field', { query: 'SELECT id FROM tender', bogus: 1 }, 'unknown-input-field'],
  ['missing required query', {}, 'missing-required-field'],
  ['missing query with basisCid only', { basisCid: 'bafyreiguv25njqmgq3nksfula2pkkflztdcltyrc4jzo3gv4yonfnfa4em' }, 'missing-required-field'],
  ['non-string query', { query: 42 }, 'invalid-input-type'],
  ['empty query', { query: '   ' }, 'sql-empty'],
  ['oversized query', { query: 'SELECT ' + 'x'.repeat(9000) }, 'sql-query-too-large'],
  ['non-string basisCid', { query: 'SELECT id FROM tender', basisCid: 42 }, 'invalid-input-type'],
  ['malformed basisCid', { query: 'SELECT id FROM tender', basisCid: 'not-a-cid' }, 'invalid-basis-cid'],
  ['malformed cid alias', { query: 'SELECT id FROM tender', cid: 'not-a-cid' }, 'invalid-basis-cid'],
];

test('AWAI-4614: invalid POST /ontology/sql payloads return 400 with zero B2 fetches', async () => {
  for (const [name, body, expectedError] of INVALID_SQL_CASES) {
    const store = fakeStore();
    const res = await post(store, '/ontology/sql', body);
    const parsed = await res.json();
    assert.equal(res.status, 400, `${name}: status ${res.status} body ${JSON.stringify(parsed)}`);
    assert.equal(parsed.ok, false, name);
    assert.equal(parsed.error, expectedError, `${name}: got ${JSON.stringify(parsed)}`);
    assert.equal(b2GetCount(store), 0, `${name}: expected 0 B2 GETs, log=${JSON.stringify(store.log)}`);
  }
});

test('AWAI-4614: malformed JSON and non-object bodies return 400 with zero B2 fetches', async () => {
  const cases = [
    ['not json at all', 'not json{', 'body-not-json'],
    ['array body', '[1,2,3]', 'invalid-operation-input'],
    ['null body', 'null', 'invalid-operation-input'],
  ];
  for (const [name, raw, expectedError] of cases) {
    const store = fakeStore();
    const res = await post(store, '/ontology/sql', raw);
    const parsed = await res.json();
    assert.equal(res.status, 400, `${name}: status ${res.status}`);
    assert.equal(parsed.error, expectedError, `${name}: got ${JSON.stringify(parsed)}`);
    assert.equal(b2GetCount(store), 0, `${name}: expected 0 B2 GETs`);
  }
});

test('AWAI-4614: invalid POST /ontology/sparql payloads return 400 with zero B2 fetches', async () => {
  const cases = [
    ['unknown field', { query: 'SELECT * WHERE { ?s ?p ?o }', bogus: 1 }, 'unknown-input-field'],
    ['no query carrier', {}, 'invalid-sparql-arguments'],
    ['two query carriers', { query: 'SELECT * WHERE { ?s ?p ?o }', algebraEdn: '(bgp [])' }, 'invalid-sparql-arguments'],
    ['non-string query', { query: 42 }, 'invalid-input-type'],
    ['empty query', { query: '  ' }, 'sparql-empty'],
    ['oversized query', { query: 'SELECT ' + 'x'.repeat(9000) }, 'sparql-query-too-large'],
    ['non-object algebra', { algebra: 'nope' }, 'invalid-input-type'],
    ['malformed basisCid', { query: 'SELECT * WHERE { ?s ?p ?o }', basisCid: 'not-a-cid' }, 'invalid-basis-cid'],
  ];
  for (const [name, body, expectedError] of cases) {
    const store = fakeStore();
    const res = await post(store, '/ontology/sparql', body);
    const parsed = await res.json();
    assert.equal(res.status, 400, `${name}: status ${res.status} body ${JSON.stringify(parsed)}`);
    assert.equal(parsed.error, expectedError, `${name}: got ${JSON.stringify(parsed)}`);
    assert.equal(b2GetCount(store), 0, `${name}: expected 0 B2 GETs`);
  }
});

test('AWAI-4614: valid-shaped SQL still reaches the snapshot load (positive control)', async () => {
  // A well-formed query must not be rejected by the pre-check. With a
  // non-seeded default basis and an empty fake store it fails later at the
  // store miss, which proves validation passed and the load path still runs.
  const snap = buildOntologySnapshot({
    id: 'failfast-positive-control',
    objectTypes: [{ id: 'tender', name: 'Tender', attributes: { id: 'string' }, key: ['id'] }],
    connectors: [{ id: 'jp.kkj', name: 'KKJ', objectType: 'tender', status: 'implemented' }],
    facts: [{ id: 't-1', connectorId: 'jp.kkj', id: 't-1' }],
  });
  const env = { ...ENV, ONTOLOGY_DEFAULT_BASIS_CID: snap.basisCid, MAX_BLOCK_BYTES: '16777216' };
  const store = fakeStore();
  const res = await post(store, '/ontology/sql', { query: 'SELECT id FROM tender' }, env);
  const parsed = await res.json();
  assert.notEqual(parsed.error, 'unknown-input-field');
  assert.notEqual(parsed.error, 'missing-required-field');
  assert.equal(parsed.error, 'ontology-snapshot-not-found');
  assert.ok(b2GetCount(store) > 0, 'valid input should reach B2 snapshot loading');
});

