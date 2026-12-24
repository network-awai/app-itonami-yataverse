// The bytes an account may keep, with a synthetic account (AWAI-4205). Sizes are made up.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { cidFor } from '../src/cid.mts';
import { commitDigest } from '../worker/src/volume-commits.mts';
import { planText } from '../worker/src/volume-plans.mts';
import { A, commit, owner, sha, world } from './volume-fixtures.mts';
import { NOW } from './worker-fixtures.mts';

const ISSUER = owner(); const S = Math.floor(NOW().getTime() / 1000); const DAY = 86_400;
const ENV = { VOLUME_PLANS: '{"base":1000,"plus":5000}', VOLUME_PLAN_ISSUERS: ISSUER.key };
const event = (seq: number, plan = 'plus', over: Record<string, unknown> = {}, by = ISSUER) => {
  const e = { v: 1, volume: A.volume, seq, plan, from: S - DAY, until: S + 30 * DAY, issuer: by.key, ...over } as any;
  return { ...e, sig: crypto.sign(null, Buffer.from(planText(e)), by.privateKey).toString('hex') };
};
const pack = (n: number, fill: string) => Buffer.alloc(n, fill);
const manifest = (...packs: Buffer[]) => Buffer.from(JSON.stringify({ v: 1, packs: packs.map((p) => [sha(p), p.length]), sealed: 'x' }));
type Instance = ReturnType<ReturnType<typeof world>['instance']>;
/** What a client does: the packs, the manifest, then the commit. */
async function save(i: Instance, base: any, ...packs: Buffer[]) {
  for (const b of [...packs, manifest(...packs)]) assert.equal((await i.put(b)).status, 200);
  const c = commit(base?.epoch ?? 0, base ? commitDigest(base) : null, cidFor(manifest(...packs), 0x55));
  return { c, r: await i.post(c) };
}
const error = (r: { status: number; body: any }) => [r.status, r.body.error];

test('a write above the limit is refused, what is stored stays readable, and a higher limit lets the same write in', async () => {
  const w = world(); const i = w.instance(ENV); const a = pack(700, 'a'); const b = pack(800, 'b');
  const first = await save(i, null, a);
  assert.equal(first.r.status, 201);
  assert.deepEqual([first.r.body.used, first.r.body.limit], [700 + manifest(a).length, 1000]);
  const over = await save(i, first.c, a, b);
  assert.deepEqual(error(over.r), [409, 'limit-reached']);
  assert.deepEqual([over.r.body.used, over.r.body.needed, over.r.body.limit], [700 + manifest(a).length, 1500 + manifest(a, b).length, 1000]);
  assert.equal((await i.get('head')).body.commit.epoch, 1);
  assert.ok((await i.object(sha(a))).bytes.equals(a));
  assert.equal((await i.plan(event(1))).status, 201);
  assert.equal((await i.post(over.c)).status, 201);
  assert.ok((await i.object(sha(b))).bytes.equals(b));
  assert.deepEqual((await i.usage()).body, { epoch: 2, used: 1500 + manifest(a, b).length, plan: 'plus', limit: 5000, until: S + 30 * DAY });
});

test('the same purchase again changes nothing, and an early one waits for the one before it', async () => {
  const w = world(); const i = w.instance(ENV); const objects = () => w.store.objects.size;
  assert.deepEqual([(await i.plan(event(2, 'base'))).body.expected, (await i.usage()).body.plan], [1, 'base']);
  assert.equal((await i.plan(event(1))).status, 201);
  const before = objects();
  for (let n = 0; n < 3; n++) assert.deepEqual([(await i.plan(event(1))).body.repeated, (await i.usage()).body.limit], [true, 5000]);
  assert.equal(objects(), before);
  assert.equal((await i.plan(event(2, 'base'))).status, 201);
  assert.equal((await i.usage()).body.limit, 1000);
  // The purchase arrives once more, after the cancellation.
  assert.equal((await i.plan(event(1))).body.repeated, true);
  assert.equal((await i.usage()).body.limit, 1000);
  assert.deepEqual(error(await i.plan(event(1, 'plus', { until: null }))), [409, 'plan-event-conflict']);
});

test('an event of another account, of an unknown issuer, changed or without a size is refused', async () => {
  const w = world(); const i = w.instance(ENV); const other = owner();
  for (const e of [event(1, 'plus', { volume: other.volume }), { ...event(1, 'plus', { volume: other.volume }), volume: A.volume }, event(1, 'plus', {}, A),
    { ...event(1, 'base'), plan: 'plus' }, { ...event(1), until: null }, { ...event(1), extra: 1 }, event(1, 'plus', { until: S - 2 * DAY }), event(0), null])
    assert.deepEqual(error(await i.plan(e)), [400, 'plan-event-not-accepted']);
  assert.deepEqual(error(await i.plan(event(1, 'gold'))), [400, 'plan-unknown']);
  assert.deepEqual(error(await w.instance({ ...ENV, VOLUME_PLAN_ISSUERS: '' }).plan(event(1))), [400, 'plan-event-not-accepted']);
  assert.equal((await i.usage()).body.plan, 'base');
});

test('after the plan ends nothing larger is accepted, everything can be read, and less can be saved', async () => {
  const w = world(); const i = w.instance(ENV); const [a, b, c] = ['a', 'b', 'c'].map((f) => pack(900, f));
  await i.plan(event(1, 'plus', { until: S + 3600 })); const one = await save(i, null, a, b); assert.equal(one.r.status, 201);
  w.clock.ms += 3601 * 1000;
  assert.deepEqual([(await i.usage()).body.limit, (await i.usage()).body.used > 1000], [1000, true]);
  assert.deepEqual(error((await save(i, one.c, a, b, c)).r), [409, 'limit-reached']);
  for (const p of [a, b]) assert.ok((await i.object(sha(p))).bytes.equals(p));
  assert.equal((await save(i, one.c, a)).r.status, 201);
});

test('two writers that each fit but not together: one commit, one count', async () => {
  const w = world(); const packs = Array.from({ length: 6 }, (_, n) => pack(600, String(n)));
  const all = await Promise.all(packs.map((p) => save(w.instance(ENV), null, p)));
  assert.equal(all.filter((x) => x.r.status === 201).length, 1);
  const { c } = all.find((x) => x.r.status === 201)!; const kept = packs[all.findIndex((x) => x.r.status === 201)];
  const more = await Promise.all(packs.filter((p) => p !== kept).map((p) => save(w.instance(ENV), c, kept, p)));
  for (const m of more) assert.deepEqual(error(m.r), [409, 'limit-reached']);
  assert.equal((await w.instance(ENV).usage()).body.used, 600 + manifest(kept).length);
});

test('the count is made from what is stored, not from what the client says', async () => {
  const w = world(); const i = w.instance(ENV); const a = pack(700, 'a');
  const lie = Buffer.from(JSON.stringify({ v: 1, packs: [[sha(a), 10]], sealed: 'x' }));
  await i.put(a); await i.put(lie);
  assert.deepEqual((await i.post(commit(0, null, cidFor(lie, 0x55)))).body.missing, [sha(a)]);
  const absent = manifest(pack(5, 'z')); await i.put(absent);
  assert.deepEqual(error(await i.post(commit(0, null, cidFor(absent, 0x55)))), [409, 'objects-missing']);
  assert.deepEqual(error(await i.post(commit(0, null, cidFor(Buffer.from('never sent'), 0x55)))), [409, 'manifest-missing']);
  const twice = Buffer.from(JSON.stringify({ v: 1, packs: [[sha(a), 700], [sha(a), 700]], sealed: 'x' })); await i.put(twice);
  assert.deepEqual(error(await i.post(commit(0, null, cidFor(twice, 0x55)))), [409, 'manifest-missing']);
});

test('objects and usage only for the key of the volume, for a short time, and whole', async () => {
  const w = world(); const i = w.instance(ENV); const a = pack(50, 'a'); const other = owner(); await i.put(a);
  const stale = w.signed('GET', sha(a), A, S - 301);
  for (const h of [{}, w.signed('GET', sha(a), other), w.signed('PUT', sha(a), A), w.signed('GET', 'usage', A), stale]) assert.equal((await i.object(sha(a), h as any)).status, 401);
  assert.deepEqual(error(await i.put(a, A, 'f'.repeat(64))), [400, 'object-does-not-hash-to-id']);
  assert.deepEqual(error(await i.put(pack(1001, 'x'))), [409, 'limit-reached']);
  w.store.objects.set(`ipld/volume-commits/${A.volume}/objects/${sha(a)}`, Buffer.from('changed'));
  assert.equal((await i.object(sha(a))).status, 502);
  assert.equal((await i.object(sha('nothing'))).status, 404);
  const off = w.instance({ ...ENV, VOLUME_COMMIT_ALLOWLIST: '' });
  for (const r of [await off.put(a), await off.usage(), await off.plan(event(1))]) assert.deepEqual(error(r), [404, 'volume-not-served']);
  const unset = w.instance({ ...ENV, VOLUME_PLANS: undefined });
  for (const r of [await unset.put(a), await unset.usage(), await unset.plan(event(1))]) assert.deepEqual(error(r), [503, 'plans-not-configured']);
});
