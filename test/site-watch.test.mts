// site-watch/v1 (AWAI-5059): the newest measurement, written only by the node that measures, never put back to an older one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { ENV, fakeStore } from './worker-fixtures.mts';
import { handle } from '../worker/src/index.mts';
import { SITE_WATCH_NODES, SITE_WATCH_SCHEMA, handleSiteWatch, siteWatchKey } from '../worker/src/site-watch.mts';

const NOW = Date.parse('2027-01-02T03:05:00.000Z');
const url = (name = 'main') => `https://yataverse.com/api/v1/site-watch/${name}`;
const node = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { id: publicKey.export({ format: 'jwk' }).x!, privateKey };
};
const gad = node(), stranger = node();
const watch = (over: object = {}) => ({
  schemaVersion: SITE_WATCH_SCHEMA, name: 'main', at: new Date(NOW).toISOString(), everySec: 300,
  targets: [{ id: 'site', rounds: 'uu-d', ms: 210 }, { id: 'model', rounds: 'u..b', ms: null }],
  stops: [{ n: 3, id: 'site', from: '2027-01-02T03:05:00.000Z', to: null }], ...over,
});
const signed = (w: object, by = gad) => { const payload = JSON.stringify(w); return { payload, node: by.id, signature: sign(null, Buffer.from(payload), by.privateKey).toString('base64url') }; };
const put = (body: object, name = 'main') => new Request(url(name), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

function place(status = 200) {
  const objects = new Map<string, Uint8Array>();
  const store = {
    getAyatoriObject: async (k: string) => (status !== 200 ? new Response(null, { status }) : objects.has(k) ? new Response(Buffer.from(objects.get(k)!)) : new Response(null, { status: 404 })),
    putAyatoriObject: async (k: string, b: Uint8Array) => { objects.set(k, b); return new Response(null, { status: 200 }); },
  };
  const helpers = { readCapped: async (r: Request | Response, cap: number) => { const b = new Uint8Array(await r.arrayBuffer()); return b.length > cap ? null : b; }, admitWriteRequest: async () => null };
  return { objects, send: async (r: Request, now = NOW) => {
    const res = await handleSiteWatch(r, {}, { now: () => new Date(now) }, store, helpers, { main: [gad.id], trial: [gad.id] });
    return { status: res.status, body: (await res.json()) as { error?: string } };
  } };
}

test('a newer record replaces the older one, and never the other way round', async () => {
  const p = place(), first = signed(watch()), later = signed(watch({ at: new Date(NOW + 300_000).toISOString() }));
  assert.deepEqual([(await p.send(new Request(url()))).status, (await p.send(put(first))).status], [404, 200]);
  assert.deepEqual((await p.send(new Request(url()))).body, first, 'the reader gets the signed text as it was written');
  assert.equal((await p.send(put(later), NOW + 300_000)).status, 200);
  for (const again of [first, later]) assert.deepEqual([(await p.send(put(again), NOW + 300_000)).status, (await p.send(new Request(url()))).body], [409, later]);
});

test('only the node that measures writes, only now, only under its name, and nothing but the fields', async () => {
  const p = place(), good = signed(watch());
  const stop = { n: 1, id: 'site', from: '2027-01-02T03:00:00.000Z', to: null };
  for (const [body, status, error] of [
    [signed(watch(), stranger), 403, 'not-signed-by-the-node-that-measures'],
    [{ ...good, payload: good.payload.replace('uu-d', 'uuuu') }, 403, 'not-signed-by-the-node-that-measures'],
    [{ ...good, note: 'x' }, 400, 'unexpected-fields'],
    [signed(watch({ note: 'x' })), 400, 'unexpected-payload-fields'],
    [signed(watch({ name: 'trial' })), 400, 'another-name-than-the-address'],
    [signed(watch({ at: new Date(NOW - 11 * 60_000).toISOString() })), 400, 'at-is-not-now'],
    [signed(watch({ at: new Date(NOW + 11 * 60_000).toISOString() })), 400, 'at-is-not-now'],
    [signed(watch({ targets: [{ id: 'site', rounds: 'uu<b>', ms: 1 }] })), 400, 'invalid-rounds'],
    [signed(watch({ targets: [{ id: 'site', rounds: 'u'.repeat(289), ms: 1 }] })), 400, 'invalid-rounds'],
    [signed(watch({ targets: [{ id: 'site', rounds: 'u', ms: 1, detail: 'free text' }] })), 400, 'invalid-target'],
    [signed(watch({ stops: [stop, stop] })), 400, 'invalid-stop'],
    [signed(watch({ stops: [{ ...stop, to: '2027-01-02T02:00:00.000Z' }] })), 400, 'invalid-stop-time'],
  ] as const) assert.deepEqual(await p.send(put(body)), { status, body: { ok: false, error } });
  assert.equal(p.objects.size, 0);
  assert.equal((await p.send(put(good, 'other'))).status, 404);
});

test('an unreadable record is replaced; a store that does not answer changes nothing', async () => {
  const p = place(); p.objects.set(siteWatchKey('main'), new TextEncoder().encode('{'));
  assert.equal((await p.send(new Request(url()))).status, 502);
  assert.equal((await p.send(put(signed(watch())))).status, 200);
  const down = place(500); assert.equal((await down.send(put(signed(watch())))).status, 502); assert.equal(down.objects.size, 0);
});

test('a full day of twelve targets and twenty stops fits', async () => {
  const stops = Array.from({ length: 20 }, (_, i) => ({ n: i + 1, id: 'site', from: '2027-01-02T03:00:00.000Z', to: '2027-01-02T03:01:00.000Z' }));
  const targets = Array.from({ length: 12 }, (_, i) => ({ id: `target-${i}`, rounds: 'u'.repeat(288), ms: 1234 }));
  assert.equal((await place().send(put(signed(watch({ targets, stops }))))).status, 200);
});

test('the Worker has the address, and nobody writes there without the key', async () => {
  const s = fakeStore(), deps = { fetchImpl: s.fetchImpl, now: () => new Date('2026-11-18T00:00:00Z') };
  assert.equal((await handle(new Request(url()), ENV, deps)).status, 404);
  assert.equal((await handle(put({ ...signed(watch(), stranger), node: SITE_WATCH_NODES.main![0] }), ENV, deps)).status, 403);
  assert.equal(s.objects.size, 0);
  for (const keys of Object.values(SITE_WATCH_NODES)) for (const k of keys) assert.equal(Buffer.from(k, 'base64url').length, 32);
});
