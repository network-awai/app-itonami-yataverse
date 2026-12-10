// item 876: regression tests of the ledger Durable Object in local workerd (miniflare).
//   pnpm --dir scripts/agent-id-bench install --ignore-workspace --frozen-lockfile
//   node --test scripts/agent-id-bench/workerd.test.mts
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createClient, createPlatformClient, createScenario, withScenario } from '@osdk/client';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { buildOntologySnapshot } from '../../src/ontology.mts';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { fakeB2, start } from './harness.mts';
import { DEFAULT_LIMITS } from '../../worker/src/agent-identity.mts';

const now = Date.now();
const many = (n, f) => Promise.all(Array.from({ length: n }, (_, i) => f(i)));

async function readRevision(coordinator) {
  const value = await coordinator.getRevision();
  return value && { revision: value.revision, envelope: value.envelope, expiresAt: value.expiresAt };
}

test('Scenario revision has one winner under concurrency and its expiry alarm removes the record', async (t) => {
  const { mf } = await start();
  t.after(() => mf.dispose());
  const namespace = await mf.getDurableObjectNamespace('FOUNDRY_SCENARIO_REVISIONS');
  const coordinator = namespace.get(namespace.idFromName('scenario-test'));
  const separate = namespace.get(namespace.idFromName('different-scenario'));
  assert.equal(await coordinator.getRevision(), null);
  const expiresAt = Date.now() + 4000;
  const results = await many(12, async i => {
    const revision = { revision: randomUUID(), envelope: `ciphertext-${i}`, expiresAt };
    return { revision, result: await coordinator.compareAndSet(null, revision) };
  });
  const committed = results.filter(entry => entry.result === 'committed');
  assert.equal(committed.length, 1);
  assert.equal(results.filter(entry => entry.result === 'conflict').length, 11);
  assert.deepEqual(await readRevision(coordinator), committed[0].revision);
  assert.equal(await separate.getRevision(), null);
  const next = { ...committed[0].revision, revision: randomUUID(), envelope: 'second-ciphertext' };
  assert.equal(await coordinator.compareAndSet(committed[0].revision.revision, next), 'committed');
  assert.equal(await coordinator.compareAndSet(committed[0].revision.revision, next), 'conflict');
  assert.deepEqual(await readRevision(coordinator), next);
  const deadline = expiresAt + 4000;
  while ((await coordinator.getRevision()) !== null && Date.now() < deadline) await delay(50);
  assert.equal(await coordinator.getRevision(), null);
  assert.equal(await coordinator.compareAndSet(null, next), 'expired');
});

test('official SDK rebases a Worker Scenario onto the current CAR and reads it after a runtime restart', async () => {
  const output = fileURLToPath(new URL('../../.agent-output/', import.meta.url));
  await mkdir(output, { recursive: true });
  const root = await mkdtemp(join(output, 'scenario-workerd-'));
  const b2 = fakeB2();
  let running;
  try {
    const identifier = 'ri.ontology.main.ontology.4e27b225-e842-4ae0-bf16-7661adca2713';
    const { privateKey, publicKey } = await generateKeyPair('ES256');
    const issue = (sub, scope) => new SignJWT({ scope })
      .setProtectedHeader({ alg: 'ES256', kid: 'scenario-test', typ: 'at+jwt' })
      .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
      .setSubject(sub).setIssuedAt().setExpirationTime('5m').sign(privateKey);
    const write = await issue('owner', 'api:ontologies-read api:ontologies-write api:sql-queries-execute');
    const read = await issue('owner', 'api:ontologies-read');
    const other = await issue('other', 'api:ontologies-read api:ontologies-write');
    const branch = 'ri.branch..branch.lab';
    const item = { type: 'object', apiName: 'Device' } as const;
    const snapshot = (label: string, withBranch = true) => buildOntologySnapshot({
      id: 'scenario-workerd',
      connectors: [{ id: 'devices', objectType: item.apiName }],
      objectTypes: [{ id: item.apiName, name: 'Device', key: ['id'], attributes: { id: 'string', label: 'string', version: 'integer' } }],
      facts: [
        { connectorId: 'devices', id: 'a', label, version: 0 },
        { connectorId: 'devices', id: 'b', label: 'second', version: 0 },
      ],
      branches: withBranch ? { lab: { rid: branch, modifies: [{ objectType: 'Device', primaryKey: 'a', properties: { version: 7 } }] } } : {},
    });
    const original = snapshot('old');
    const latest = snapshot('new');
    const unbranched = snapshot('missing branch', false);
    for (const car of [original, latest, unbranched]) {
      for (const [cid, bytes] of car.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
    }
    const initial = {
      FOUNDRY_ONTOLOGY_RID: identifier,
      FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'scenario-test' }] }),
      FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
      FOUNDRY_SNAPSHOT_CID: original.basisCid,
    };
    const use = async (bindings) => {
      if (running) await running.mf.dispose();
      running = await start(bindings, b2, root);
    };
    const fetcher = (input, init) => running.mf.dispatchFetch(input, init);
    const client = (token, branchOption?: string) => createClient(
      'https://yataverse.com', identifier, async () => token,
      { UNSTABLE_DO_NOT_USE_BRANCH: branchOption }, fetcher,
    );
    await use(initial);
    const expiresAt = new Date(Date.now() + 120_000);
    const created = await createScenario(client(write, branch), { expireAfter: expiresAt });
    const rid = created.getScenarioReference();
    const scoped = token => withScenario(client(token), rid);
    const options = { $pageSize: 1, $orderBy: { id: 'asc' } } as const;
    const page = await scoped(read)(item).fetchPage(options);
    assert.equal(page.data[0].label, 'old');
    assert.ok(page.nextPageToken);

    await use({ ...initial, FOUNDRY_SNAPSHOT_CID: unbranched.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: original.basisCid });
    await assert.rejects(scoped(write).EXPERIMENTAL_DO_NOT_USE_rebase(), { statusCode: 404, errorName: 'OntologyBranchNotFound' });
    await use({ ...initial, FOUNDRY_SNAPSHOT_CID: latest.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: original.basisCid,
      READ_DENY_CIDS: latest.blockCids.facts });
    await assert.rejects(scoped(write).EXPERIMENTAL_DO_NOT_USE_rebase(), { statusCode: 451 });
    const unchanged = await fetcher(`https://yataverse.com/api/v2/ontologies/${identifier}/objects/Device/a?scenarioRid=${rid}`,
      { headers: { authorization: `Bearer ${read}` } });
    assert.equal(unchanged.status, 200);
    assert.equal((await unchanged.json()).label, 'old');

    const published = { ...initial, FOUNDRY_SNAPSHOT_CID: latest.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: original.basisCid };
    await use(published);
    await assert.rejects(scoped(read).EXPERIMENTAL_DO_NOT_USE_rebase(), { statusCode: 403 });
    await assert.rejects(scoped(other).EXPERIMENTAL_DO_NOT_USE_rebase(), { statusCode: 404, errorName: 'OntologyScenarioNotFound' });
    const putBefore = b2.calls.put;
    await scoped(write).EXPERIMENTAL_DO_NOT_USE_rebase();
    assert.equal(b2.calls.put, putBefore);
    const changed = await scoped(read)(item).fetchOne('a');
    assert.equal(changed.label, 'new');
    assert.equal(changed.version, 7);
    assert.equal((await client(read)(item).fetchOne('a')).version, 0);
    await assert.rejects(scoped(read)(item).fetchPage({ ...options, $nextPageToken: page.nextPageToken }), { errorName: 'InvalidPageToken' });
    const namespace = await running.mf.getDurableObjectNamespace('FOUNDRY_SCENARIO_REVISIONS');
    const record = await readRevision(namespace.get(namespace.idFromName(rid)));
    assert.equal(record.expiresAt, expiresAt.getTime());
    assert.match(record.envelope, /^[A-Za-z0-9_-]+\.\.[A-Za-z0-9_-]+\./);
    assert.equal(record.envelope.includes(latest.basisCid), false);

    await use(published);
    assert.equal((await scoped(read)(item).fetchOne('a')).label, 'new');
    assert.deepEqual(await scoped(read).getEditedEntityTypes(), { objectTypes: [], linkTypes: [] });
    const platform = createPlatformClient('https://yataverse.com', async () => write, undefined, fetcher);
    const result = await SqlQueries.executeOntology(platform, {
      ontologyIdentifier: identifier, scenarioRid: rid, query: "SELECT label, version FROM Device WHERE id = 'a'",
    }, { preview: true });
    assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await result.arrayBuffer())).rows, [{ label: 'new', version: 7 }]);
    await scoped(write).EXPERIMENTAL_DO_NOT_USE_rebase();
    const restarted = await running.mf.getDurableObjectNamespace('FOUNDRY_SCENARIO_REVISIONS');
    assert.deepEqual(await readRevision(restarted.get(restarted.idFromName(rid))), record);
  } finally {
    await running?.mf.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test('concurrent nonce issuance: every nonce distinct, the service-wide cap exact', async () => {
  const w = await start();
  try {
    const limits = { ...DEFAULT_LIMITS, nonceAll: 120 };
    const before = (await w.get('/bench/usage')).rowsWritten;   // the table is created on first use
    const r = await many(300, () => w.post('/bench/issue', { nowMs: now, limits }));
    const ok = r.filter((x) => x.nonce);
    assert.equal(ok.length, 120);
    assert.equal(new Set(ok.map((x) => x.nonce)).size, 120);
    assert.ok(r.filter((x) => x.error).every((x) => x.error === 'nonce-quota-exhausted'));
    assert.equal((await w.get('/bench/usage')).rowsWritten - before, 240);   // nonce row + counter, refusals write nothing
  } finally { await w.mf.dispose(); }
});

test('concurrent consumption of one nonce: exactly one succeeds', async () => {
  const w = await start();
  try {
    const { nonce } = await w.post('/bench/issue', { nowMs: now, limits: DEFAULT_LIMITS });
    const r = await many(200, () => w.post('/bench/consume', { nonce, nowMs: now }));
    assert.equal(r.filter((x) => x === true).length, 1);
  } finally { await w.mf.dispose(); }
});

test('network cap under concurrency: many IDs from one network stop exactly at the cap', async () => {
  const w = await start();
  try {
    const limits = { ...DEFAULT_LIMITS, netWrites: 40 };
    const r = await many(400, (i) => w.post('/bench/charge', { requesterHex: `id${i}`, netHex: 'net-a', bytes: 100, nowMs: now, limits }));
    assert.equal(r.filter((x) => x.ok).length, 40);
    assert.ok(r.filter((x) => !x.ok).every((x) => x.reason === 'free-quota-exhausted-net'));
  } finally { await w.mf.dispose(); }
});

test('global cap under concurrency: many IDs and networks stop exactly at the cap, by writes and by bytes', async () => {
  const w = await start();
  try {
    const byWrites = { ...DEFAULT_LIMITS, allWrites: 75 };
    const r = await many(600, (i) => w.post('/bench/charge', { requesterHex: `id${i}`, netHex: `net${i}`, bytes: 100, nowMs: now, limits: byWrites }));
    assert.equal(r.filter((x) => x.ok).length, 75);
    const byBytes = { ...DEFAULT_LIMITS, allBytes: 75 * 100 + 50 };
    const w2 = await start();
    try {
      const r2 = await many(600, (i) => w2.post('/bench/charge', { requesterHex: `id${i}`, netHex: `net${i}`, bytes: 100, nowMs: now, limits: byBytes }));
      assert.equal(r2.filter((x) => x.ok).length, 75);
    } finally { await w2.mf.dispose(); }
    const m = await w.get('/bench/metrics');
    assert.equal(m.today.writes, 75); assert.equal(m.today.capReached, true);
  } finally { await w.mf.dispose(); }
});

test('nonce sweep (Dev 6224993701 item 3): rows read per alarm are the nonces it deletes plus a fixed few, whatever else is stored', async () => {
  const w = await start();
  try {
    const DAY = 86_400_000; const day0 = Math.floor(now / DAY) * DAY + DAY;
    const limits = { ...DEFAULT_LIMITS, nonceAll: 1e9, allWrites: 1e9, allBytes: 1e15, netWrites: 1e9, netBytes: 1e15 };
    await w.post('/bench/charge-many', { list: Array.from({ length: 2000 }, (_, i) => ({ requesterHex: `i${i}`, netHex: `n${i}`, bytes: 1, nowMs: day0 + i, limits })) });
    await w.post('/bench/issue-many', { times: Array.from({ length: 300 }, (_, i) => day0 + 60_000 + i * 7_000), limits });
    let at = (await w.get('/bench/alarm-at')).at; let deleted = 0; let worst = 0; let sweeps = 0;
    while (at !== null && at < day0 + DAY) {
      const u0 = await w.get('/bench/usage');
      ({ next: at } = await w.post('/bench/alarm', { nowMs: at }));
      const u1 = await w.get('/bench/usage');
      deleted += u1.rowsWritten - u0.rowsWritten; worst = Math.max(worst, u1.rowsRead - u0.rowsRead - (u1.rowsWritten - u0.rowsWritten)); sweeps++;
    }
    assert.equal(deleted, 300);
    assert.ok(worst <= 16, `fixed rows read per sweep: ${worst}`);
    assert.ok(sweeps <= Math.ceil((300 * 7_000) / 60_000) + 2, `sweeps: ${sweeps}`);
    assert.equal(await w.post('/bench/rows', { prefix: 'd:' }), 2 * 2000 + 2);   // ID, network, service and nonce counters untouched until the day close
  } finally { await w.mf.dispose(); }
});
