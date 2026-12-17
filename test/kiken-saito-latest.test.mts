// kiken-saito-latest/v1 (AWAI-4497): the B2 pointer to the newest kiken-saito-delta/v1.
// A publish needs auth, the delta and RPZ blocks on B2 with matching fields, a forward publishedAt,
// and wins an ETag CAS; every refusal leaves the stored pointer as it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { ENV, NOW, TOKEN, fakeStore } from './worker-fixtures.mts';
import { handle } from '../worker/src/index.mts';
import { rawCid } from '../src/cid.mts';
import { keyFromSeed, newSeed, mintDirect } from '../src/cacao.mts';
import {
  KIKEN_SAITO_LATEST_OBJECT_KEY,
  kikenSaitoLatestResource,
  validateKikenSaitoLatestPointer,
} from '../worker/src/kiken-saito-latest.mts';

const TENV = { ...ENV, MAX_BLOCK_BYTES: String(1024 * 1024) };
const URL_LATEST = 'https://yataverse.com/ontology/v2/kiken-saito/latest';
const POINTER_KEY = `ipld/${KIKEN_SAITO_LATEST_OBJECT_KEY}`;
const hex = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

function deltaFixture(tag: string, over: Record<string, unknown> = {}) {
  const delta = {
    schemaVersion: 'kiken-saito-delta/v1',
    deltaId: `delta-${tag}-v1`,
    baseSnapshotSha256: hex(`base-${tag}`),
    targetSnapshotSha256: hex(`target-${tag}`),
    deltaSha256: hex(`delta-${tag}`),
    ...over,
  };
  const deltaBytes = Buffer.from(`${JSON.stringify(delta, null, 2)}\n`);
  const policyBytes = Buffer.from(`{"policy":"${tag}"}\n`);
  const zoneBytes = Buffer.from(`; zone ${tag}\n`);
  return {
    delta,
    blocks: [deltaBytes, policyBytes, zoneBytes],
    pointer: {
      schemaVersion: 'kiken-saito-latest/v1',
      deltaId: delta.deltaId,
      deltaCid: rawCid(deltaBytes),
      deltaSha256: delta.deltaSha256,
      baseSnapshotSha256: delta.baseSnapshotSha256,
      targetSnapshotSha256: delta.targetSnapshotSha256,
      rpzPolicyCid: rawCid(policyBytes),
      rpzZoneCid: rawCid(zoneBytes),
      publishedAt: '2026-11-17T23:00:00.000Z',
      storageBackend: 'backblaze-b2',
      r2Used: false,
    } as Record<string, unknown>,
  };
}

function seed(s: ReturnType<typeof fakeStore>, blocks: Buffer[]) {
  for (const b of blocks) s.objects.set(`ipld/${rawCid(b)}`, b);
}

const deps = (s: ReturnType<typeof fakeStore>, extra: Record<string, unknown> = {}) => ({ fetchImpl: s.fetchImpl, now: NOW, ...extra });
const putReq = (body: unknown, auth = `Bearer ${TOKEN}`, ct = 'application/json') =>
  new Request(URL_LATEST, { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { authorization: auth, 'content-type': ct } });
const getReq = (method = 'GET') => new Request(URL_LATEST, { method });
const errorOf = async (r: Response) => ((await r.json()) as { error: string }).error;

test('GET before any publish is 404, fail-closed', async () => {
  const s = fakeStore();
  const r = await handle(getReq(), TENV, deps(s));
  assert.equal(r.status, 404);
  assert.equal(await errorOf(r), 'no-kiken-saito-delta-published');
});

test('publish then GET returns the pointer with B2-only invariants; read back from B2', async () => {
  const s = fakeStore(); const f = deltaFixture('a'); seed(s, f.blocks);
  const p = await handle(putReq(f.pointer), TENV, deps(s));
  assert.equal(p.status, 201, await p.clone().text());
  const pj = await p.json() as Record<string, unknown>;
  assert.equal(pj.ok, true); assert.equal(pj.headCasBackend, 'b2-conditional-cas'); assert.equal(pj.previousDeltaCid, null);
  assert.ok(s.objects.has(POINTER_KEY), 'pointer stored under the B2 prefix');

  const g = await handle(getReq(), TENV, deps(s));
  assert.equal(g.status, 200);
  assert.equal(g.headers.get('cache-control'), 'public, max-age=60');
  const gj = await g.json() as Record<string, unknown>;
  assert.equal(gj.ok, true);
  for (const [k, v] of Object.entries(f.pointer)) assert.deepEqual(gj[k], v, k);
  assert.equal(gj.storageBackend, 'backblaze-b2');
  assert.equal(gj.r2Used, false);

  const h = await handle(getReq('HEAD'), TENV, deps(s));
  assert.equal(h.status, 200); assert.equal(await h.text(), '');
  // Only B2 was contacted; no R2, no other host.
  assert.ok(s.log.every((e: { host: string }) => e.host === 's3.us-west-004.backblazeb2.com'));
});

test('a newer delta replaces the pointer by CAS; republishing the same pointer is a no-op', async () => {
  const s = fakeStore(); const a = deltaFixture('a'); const b = deltaFixture('b'); seed(s, [...a.blocks, ...b.blocks]);
  assert.equal((await handle(putReq(a.pointer), TENV, deps(s))).status, 201);
  const same = await handle(putReq(a.pointer), TENV, deps(s));
  assert.equal(same.status, 200); assert.equal((await same.json() as { unchanged?: boolean }).unchanged, true);
  const next = await handle(putReq({ ...b.pointer, publishedAt: '2026-11-17T23:30:00.000Z' }), TENV, deps(s));
  assert.equal(next.status, 200);
  assert.equal((await next.json() as { previousDeltaCid: string }).previousDeltaCid, a.pointer.deltaCid);
  const g = await (await handle(getReq(), TENV, deps(s))).json() as { deltaCid: string };
  assert.equal(g.deltaCid, b.pointer.deltaCid);
});

test('publishedAt may not move backwards or sideways, nor into the future', async () => {
  const s = fakeStore(); const a = deltaFixture('a'); const b = deltaFixture('b'); seed(s, [...a.blocks, ...b.blocks]);
  assert.equal((await handle(putReq(a.pointer), TENV, deps(s))).status, 201);
  const before = s.objects.get(POINTER_KEY);
  const stale = await handle(putReq({ ...b.pointer, publishedAt: '2026-11-17T22:00:00.000Z' }), TENV, deps(s));
  assert.equal(stale.status, 409); assert.equal(await errorOf(stale), 'stale-publishedAt');
  const equal = await handle(putReq(b.pointer), TENV, deps(s));
  assert.equal(equal.status, 409);
  const future = await handle(putReq({ ...b.pointer, publishedAt: '2026-11-18T01:00:00.000Z' }), TENV, deps(s));
  assert.equal(future.status, 400); assert.equal(await errorOf(future), 'publishedAt-in-the-future');
  assert.deepEqual(s.objects.get(POINTER_KEY), before, 'pointer untouched');
});

test('a publish is refused unless the delta and RPZ blocks are on B2 and match the pointer', async () => {
  const f = deltaFixture('a');
  // Delta block missing.
  let s = fakeStore(); seed(s, f.blocks.slice(1));
  let r = await handle(putReq(f.pointer), TENV, deps(s));
  assert.equal(r.status, 409); assert.equal(await errorOf(r), 'delta-block-not-on-b2');
  // RPZ zone missing.
  s = fakeStore(); seed(s, f.blocks.slice(0, 2));
  r = await handle(putReq(f.pointer), TENV, deps(s));
  assert.equal(r.status, 409); assert.equal(await errorOf(r), 'rpz-zone-block-not-on-b2');
  // Field mismatches between pointer and delta.
  for (const k of ['deltaId', 'deltaSha256', 'baseSnapshotSha256', 'targetSnapshotSha256']) {
    s = fakeStore(); seed(s, f.blocks);
    const bad = { ...f.pointer, [k]: k === 'deltaId' ? 'delta-other-v1' : hex(`other-${k}`) };
    r = await handle(putReq(bad), TENV, deps(s));
    assert.equal(r.status, 422, k); assert.equal(await errorOf(r), `delta-${k}-mismatch`);
    assert.ok(!s.objects.has(POINTER_KEY));
  }
  // Delta block of another schema.
  const other = deltaFixture('x', { schemaVersion: 'kiken-saito-delta/v0' });
  s = fakeStore(); seed(s, other.blocks);
  r = await handle(putReq(other.pointer), TENV, deps(s));
  assert.equal(r.status, 422); assert.equal(await errorOf(r), 'delta-schema-mismatch');
  // A delta present only on the read fallback is not on B2.
  const fallback = new Map([[f.pointer.deltaCid as string, f.blocks[0]]]);
  s = fakeStore({ fallback }); seed(s, f.blocks.slice(1));
  r = await handle(putReq(f.pointer), { ...TENV, READ_FALLBACK_URL: 'https://ipfs.yataverse.com' }, deps(s));
  assert.equal(r.status, 409); assert.equal(await errorOf(r), 'delta-block-not-on-b2');
});

test('strict pointer shape: R2, unknown fields, bad CIDs and hashes are refused', async () => {
  const f = deltaFixture('a');
  assert.equal(validateKikenSaitoLatestPointer(f.pointer), f.pointer);
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ ...f.pointer, r2Used: true }, 'r2Used-must-be-false'],
    [{ ...f.pointer, storageBackend: 'r2' }, 'storageBackend-must-be-backblaze-b2'],
    [{ ...f.pointer, extra: 1 }, 'unknown-field-extra'],
    [{ ...f.pointer, rpzZoneCid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' }, 'invalid-rpzZoneCid'],
    [{ ...f.pointer, deltaSha256: 'ABC' }, 'invalid-deltaSha256'],
    [{ ...f.pointer, targetSnapshotSha256: f.pointer.baseSnapshotSha256 }, 'base-equals-target'],
    [{ ...f.pointer, publishedAt: 'yesterday' }, 'invalid-publishedAt'],
    [{ ...f.pointer, schemaVersion: 'kiken-saito-latest/v2' }, 'invalid-schemaVersion'],
  ];
  const { publishedAt: _p, ...noPublishedAt } = f.pointer;
  cases.push([noPublishedAt, 'missing-publishedAt']);
  for (const [value, expected] of cases) assert.equal(validateKikenSaitoLatestPointer(value), expected);

  const s = fakeStore(); seed(s, f.blocks);
  const r = await handle(putReq({ ...f.pointer, r2Used: true }), TENV, deps(s));
  assert.equal(r.status, 400); assert.equal(((await r.json()) as { detail: string }).detail, 'r2Used-must-be-false');
});

test('writes need the write token or a CACAO naming the delta CID; bodies are bounded JSON', async () => {
  const f = deltaFixture('a'); const s = fakeStore(); seed(s, f.blocks);
  assert.equal((await handle(putReq(f.pointer, 'Bearer wrong-token-0000000'), TENV, deps(s))).status, 401);
  assert.equal((await handle(putReq(f.pointer, ''), TENV, deps(s))).status, 401);
  assert.equal((await handle(putReq(f.pointer, `Bearer ${TOKEN}`, 'text/plain'), TENV, deps(s))).status, 415);
  assert.equal((await handle(putReq('{not json'), TENV, deps(s))).status, 400);
  assert.equal((await handle(putReq('x'.repeat(5000)), TENV, deps(s))).status, 413);
  assert.equal((await handle(new Request(URL_LATEST, { method: 'DELETE' }), TENV, deps(s))).status, 405);
  assert.ok(!s.objects.has(POINTER_KEY));

  // CACAO: valid only for the resource that names this delta CID.
  const writer = keyFromSeed(newSeed());
  const CENV = { ...TENV, CACAO_NONCE_SECRET: 'test-nonce-secret-0123456789abcdef', CACAO_AUD: 'https://yataverse.com',
    CACAO_DOMAIN: 'yataverse.com', CACAO_WRITER_DIDS: writer.did };
  const nonce = async () => ((await (await handle(new Request('https://yataverse.com/auth/nonce'), CENV, deps(s))).json()) as { nonce: string }).nonce;
  const cacao = (n: string, resource: string) =>
    `CACAO ${mintDirect(writer, { aud: 'https://yataverse.com', domain: 'yataverse.com', nonce: n, resources: [resource], now: NOW().getTime(), ttlSec: 120 }).cacaoB64}`;
  const wrong = await handle(putReq(f.pointer, cacao(await nonce(), kikenSaitoLatestResource(rawCid(Buffer.from('other'))))), CENV, deps(s));
  assert.equal(wrong.status, 403);
  assert.ok(!s.objects.has(POINTER_KEY));
  const ok = await handle(putReq(f.pointer, cacao(await nonce(), kikenSaitoLatestResource(f.pointer.deltaCid as string))), CENV, deps(s));
  assert.equal(ok.status, 201, await ok.clone().text());
});

test('a concurrent pointer change loses the CAS and reports a conflict', async () => {
  const s = fakeStore(); const a = deltaFixture('a'); const b = deltaFixture('b'); seed(s, [...a.blocks, ...b.blocks]);
  assert.equal((await handle(putReq(a.pointer), TENV, deps(s))).status, 201);
  // Another publisher replaces the pointer between this request's read and its write.
  const realFetch = s.fetchImpl;
  let raced = false;
  const racing = async (url: string, init: Record<string, unknown> = {}) => {
    if (!raced && init.method === 'PUT' && new URL(url).pathname.endsWith(KIKEN_SAITO_LATEST_OBJECT_KEY)) {
      raced = true;
      s.etags.set(POINTER_KEY, '"someone-else"');
    }
    return realFetch(url, init);
  };
  const r = await handle(putReq({ ...b.pointer, publishedAt: '2026-11-17T23:30:00.000Z' }), TENV, { fetchImpl: racing, now: NOW });
  assert.equal(r.status, 409); assert.equal(await errorOf(r), 'pointer-cas-conflict');
});

test('a corrupt stored pointer fails GET closed instead of serving it', async () => {
  const s = fakeStore();
  s.objects.set(POINTER_KEY, Buffer.from('{"schemaVersion":"kiken-saito-latest/v1","r2Used":true}'));
  const r = await handle(getReq(), TENV, deps(s));
  assert.equal(r.status, 502);
  assert.match(await errorOf(r), /^stored-pointer-invalid:/);
});

/** Like Backblaze B2's S3 API: 501 Not Implemented for a PutObject with If-Match / If-None-Match. */
function noConditionalWrites(s: ReturnType<typeof fakeStore>, onPlainPut?: () => void) {
  const real = s.fetchImpl;
  return async (url: string, init: Record<string, unknown> = {}) => {
    const h = (init.headers ?? {}) as Record<string, string>;
    if (init.method === 'PUT' && (h['if-match'] !== undefined || h['if-none-match'] !== undefined)) {
      return new Response(null, { status: 501 });
    }
    if (init.method === 'PUT' && new URL(url).pathname.endsWith(KIKEN_SAITO_LATEST_OBJECT_KEY)) onPlainPut?.();
    return real(url, init);
  };
}

test('on a store without conditional writes (B2 501) the pointer is published by check-then-write', async () => {
  const s = fakeStore(); const a = deltaFixture('a'); const b = deltaFixture('b'); seed(s, [...a.blocks, ...b.blocks]);
  const fetchImpl = noConditionalWrites(s);
  const first = await handle(putReq(a.pointer), TENV, { fetchImpl, now: NOW });
  assert.equal(first.status, 201, await first.clone().text());
  assert.equal(((await first.json()) as { headCasBackend: string }).headCasBackend, 'b2-check-then-write');
  const next = await handle(putReq({ ...b.pointer, publishedAt: '2026-11-17T23:30:00.000Z' }), TENV, { fetchImpl, now: NOW });
  assert.equal(next.status, 200);
  const g = await (await handle(getReq(), TENV, deps(s))).json() as { deltaCid: string };
  assert.equal(g.deltaCid, b.pointer.deltaCid);
  // Stale publishes are still refused on this path.
  const stale = await handle(putReq({ ...a.pointer, publishedAt: '2026-11-17T23:10:00.000Z' }), TENV, { fetchImpl, now: NOW });
  assert.equal(stale.status, 409);
});

test('check-then-write: a concurrent writer that wins is reported as a conflict, never as success', async () => {
  const s = fakeStore(); const a = deltaFixture('a'); const b = deltaFixture('b'); const c = deltaFixture('c');
  seed(s, [...a.blocks, ...b.blocks, ...c.blocks]);
  assert.equal((await handle(putReq(a.pointer), TENV, { fetchImpl: noConditionalWrites(s), now: NOW })).status, 201);
  // Another publisher's pointer lands right after this request's plain PUT.
  const other = Buffer.from(`${JSON.stringify({ ...c.pointer, publishedAt: '2026-11-17T23:40:00.000Z' })}\n`);
  let raced = false;
  const base = noConditionalWrites(s);
  const fetchImpl = async (url: string, init: Record<string, unknown> = {}) => {
    const res = await base(url, init);
    if (!raced && init.method === 'PUT' && new URL(url).pathname.endsWith(KIKEN_SAITO_LATEST_OBJECT_KEY) && res.status === 200) {
      raced = true;
      s.objects.set(POINTER_KEY, other);
      s.etags.set(POINTER_KEY, '"someone-else"');
    }
    return res;
  };
  const r = await handle(putReq({ ...b.pointer, publishedAt: '2026-11-17T23:30:00.000Z' }), TENV, { fetchImpl, now: NOW });
  assert.equal(r.status, 409); assert.equal(await errorOf(r), 'pointer-cas-conflict');
});

// ── baseSnapshotCid: the full base snapshot a device without one bootstraps from ──

function baseSnapshotBlock(sha: string, over: Record<string, unknown> = {}) {
  return Buffer.from(`${JSON.stringify({
    schemaVersion: 'kiken-saito-snapshot/v1',
    snapshotId: 'kiken-saito-test-base',
    deploymentMode: 'commercial',
    snapshotSha256: sha,
    ...over,
  })}\n`);
}

test('baseSnapshotCid: a pointer naming its base snapshot on B2 is published and served', async () => {
  const s = fakeStore(); const f = deltaFixture('a');
  const base = baseSnapshotBlock(f.pointer.baseSnapshotSha256 as string);
  seed(s, [...f.blocks, base]);
  const pointer = { ...f.pointer, baseSnapshotCid: rawCid(base) };
  const p = await handle(putReq(pointer), TENV, deps(s));
  assert.equal(p.status, 201, await p.clone().text());
  const g = await (await handle(getReq(), TENV, deps(s))).json() as Record<string, unknown>;
  assert.equal(g.baseSnapshotCid, rawCid(base));
  // Old pointers without the field still encode exactly as before.
  assert.equal(validateKikenSaitoLatestPointer(f.pointer), f.pointer);
});

test('baseSnapshotCid: missing, wrong-hash, non-commercial or malformed base snapshots are refused', async () => {
  const s = fakeStore(); const f = deltaFixture('a'); seed(s, f.blocks);
  const sha = f.pointer.baseSnapshotSha256 as string;
  const absent = baseSnapshotBlock(sha, { snapshotId: 'not-seeded' });
  const r1 = await handle(putReq({ ...f.pointer, baseSnapshotCid: rawCid(absent) }), TENV, deps(s));
  assert.equal(r1.status, 409); assert.equal(await errorOf(r1), 'base-snapshot-block-not-on-b2');

  const wrong = baseSnapshotBlock(hex('some-other-snapshot'));
  const research = baseSnapshotBlock(sha, { deploymentMode: 'research-offline' });
  const schema = baseSnapshotBlock(sha, { schemaVersion: 'kiken-saito-snapshot/v0' });
  const notJson = Buffer.from('not json\n');
  seed(s, [wrong, research, schema, notJson]);
  for (const [block, code] of [
    [wrong, 'base-snapshot-sha256-mismatch'],
    [research, 'base-snapshot-not-commercial'],
    [schema, 'base-snapshot-schema-mismatch'],
    [notJson, 'base-snapshot-block-not-json'],
  ] as const) {
    const r = await handle(putReq({ ...f.pointer, baseSnapshotCid: rawCid(block) }), TENV, deps(s));
    assert.equal(r.status, 422, code); assert.equal(await errorOf(r), code);
  }
  assert.equal(validateKikenSaitoLatestPointer({ ...f.pointer, baseSnapshotCid: 'bafy-nope' }), 'invalid-baseSnapshotCid');
  assert.equal(validateKikenSaitoLatestPointer({ ...f.pointer, baseSnapshotCid: f.pointer.deltaCid }), 'baseSnapshotCid-equals-deltaCid');
  assert.ok(!s.objects.has(POINTER_KEY), 'no refused publish stored a pointer');
});

test('baseSnapshotCid: adding it to the current delta needs a newer publishedAt', async () => {
  const s = fakeStore(); const f = deltaFixture('a');
  const base = baseSnapshotBlock(f.pointer.baseSnapshotSha256 as string);
  seed(s, [...f.blocks, base]);
  assert.equal((await handle(putReq(f.pointer), TENV, deps(s))).status, 201);
  const same = await handle(putReq({ ...f.pointer, baseSnapshotCid: rawCid(base) }), TENV, deps(s));
  assert.equal(same.status, 409); assert.equal(await errorOf(same), 'stale-publishedAt');
  const next = await handle(putReq({ ...f.pointer, baseSnapshotCid: rawCid(base), publishedAt: '2026-11-17T23:30:00.000Z' }), TENV, deps(s));
  assert.equal(next.status, 200, await next.clone().text());
});
