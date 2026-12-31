// bot-week/v1 (AWAI-4966): one record per week, signed by a node of the bot, never replaced, also when two nodes write.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { ENV, fakeStore } from './worker-fixtures.mts';
import { handle } from '../worker/src/index.mts';
import { BOT_WEEK_NODES, BOT_WEEK_SCHEMA, botWeekKey, botWeekText, handleBotWeek } from '../worker/src/bot-week.mts';

const NOW = () => new Date('2027-01-04T00:05:00.000Z');
const WEEK = '2026-12-28';
const url = (week = WEEK, bot = 'weekly-1') => `https://yataverse.com/api/v1/bot-week/${bot}/${week}`;
const node = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { id: publicKey.export({ format: 'jwk' }).x!, privateKey };
};
const [one, two, stranger] = [node(), node(), node()];
const nodes = { 'weekly-1': [one.id, two.id] };
const doc = (by: ReturnType<typeof node>, pack: string, over: object = {}) => {
  const d = { schemaVersion: BOT_WEEK_SCHEMA, bot: 'weekly-1', week: WEEK, pack: pack.repeat(64), at: NOW().toISOString(), ...over };
  return { ...d, node: by.id, signature: sign(null, Buffer.from(botWeekText(d)), by.privateKey).toString('base64url') };
};
const put = (body: object, week = WEEK) => new Request(url(week), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

function place() {
  const objects = new Map<string, Uint8Array>();
  let beforeWrite = async (): Promise<void> => {};
  const store = {
    getAyatoriObject: async (k: string) => (objects.has(k) ? new Response(Buffer.from(objects.get(k)!)) : new Response(null, { status: 404 })),
    putAyatoriObject: async (k: string, b: Uint8Array) => { await beforeWrite(); objects.set(k, b); return new Response(null, { status: 200 }); },
  };
  const helpers = { readCapped: async (r: Request | Response, cap: number) => { const b = new Uint8Array(await r.arrayBuffer()); return b.length > cap ? null : b; }, admitWriteRequest: async () => null };
  const send = async (r: Request, deps: object = {}) => {
    const res = await handleBotWeek(r, {}, { now: NOW, wait: async () => {}, ...deps }, store, helpers, nodes);
    return { status: res.status, body: (await res.json()) as { error?: string; counts?: object } };
  };
  /** Nobody passes before n writers are there. */
  const gate = (n: number) => { const waits: (() => void)[] = []; return () => new Promise<void>((r) => { waits.push(r); if (waits.length === n) waits.forEach((w) => w()); }); };
  /** All n writers saw an empty place before one writes, and all have written before one reads again. */
  const together = (n: number) => { beforeWrite = gate(n); return gate(n); };
  return { objects, send, together };
}

test('the first record stays, the same one is confirmed again, and another node hears which one counts', async () => {
  const p = place(), first = doc(one, 'a');
  assert.equal((await p.send(new Request(url()))).status, 404);
  assert.deepEqual(await p.send(put(first)), { status: 200, body: { ok: true, counts: first } });
  assert.equal((await p.send(put(first))).status, 200);
  assert.deepEqual(await p.send(put(doc(two, 'b'))), { status: 409, body: { ok: false, error: 'another-record-counts', counts: first } });
  assert.deepEqual((await p.send(new Request(url()))).body, first);
});

test('two nodes that write at the same moment get the same answer', async () => {
  const p = place(), wait = p.together(2);
  const [a, b] = await Promise.all([p.send(put(doc(one, 'a')), { wait }), p.send(put(doc(two, 'b')), { wait })]);
  assert.deepEqual([a!.status, b!.status].sort(), [200, 409]);
  assert.deepEqual(a!.body.counts, b!.body.counts);
});

test('a node that asks again hears only what stays, also while the slower write of another node is on its way', async () => {
  const p = place(), a = doc(one, 'a'), b = doc(two, 'b');
  assert.equal((await p.send(put(a))).status, 200);
  // The other node saw the empty place too; its write lands during the wait.
  const again = await p.send(put(a), { wait: async () => { p.objects.set(botWeekKey('weekly-1', WEEK), new TextEncoder().encode(JSON.stringify(b))); } });
  assert.deepEqual(again, { status: 409, body: { ok: false, error: 'another-record-counts', counts: b } });
});

test('a write that took too long is not confirmed', async () => {
  let t = NOW().getTime();
  const p = place();
  const r = await p.send(put(doc(one, 'a')), { now: () => new Date((t += 4500)) });
  assert.deepEqual([r.status, r.body.error], [503, 'write-took-too-long-ask-again']);
});

test('only a node of the bot writes, only a week that is over, and nothing but the fields', async () => {
  const p = place(), good = doc(one, 'a');
  for (const [body, status, error] of [
    [doc(stranger, 'a'), 403, 'not-signed-by-a-node-of-this-bot'],
    [{ ...good, pack: 'b'.repeat(64) }, 403, 'not-signed-by-a-node-of-this-bot'],
    [{ ...good, node: two.id }, 403, 'not-signed-by-a-node-of-this-bot'],
    [doc(one, 'a', { at: '2027-01-03T00:00:00.000Z' }), 400, 'at-is-not-now'],
    [doc(one, 'a', { week: '2026-12-21' }), 400, 'another-week-than-the-address'],
    [doc(one, 'z'), 400, 'invalid-pack'],
    [{ ...good, note: 'some words' }, 400, 'unexpected-fields'],
    [{ ...good, pack: 7 }, 400, 'unexpected-fields'],
  ] as const) {
    const r = await p.send(put(body));
    assert.deepEqual([r.status, r.body.error], [status, error]);
  }
  assert.equal((await p.send(put(doc(one, 'a', { week: '2027-01-04' }), '2027-01-04'))).body.error, 'week-is-not-over');
  const at = '2027-01-03T14:59:00.000Z'; // one minute before Monday in Tokyo
  assert.equal((await p.send(put(doc(one, 'a', { at })), { now: () => new Date(at) })).body.error, 'week-is-not-over');
  assert.equal((await p.send(put(doc(one, 'a', { week: '1970-01-05' }), '1970-01-05'))).body.error, 'week-is-too-old');
  for (const u of [url('2026-12-29'), url('2026-13-01'), url(WEEK, 'other')]) assert.equal((await p.send(new Request(u))).status, 404);
  assert.equal((await p.send(new Request(url(), { method: 'DELETE' }))).status, 405);
  assert.equal(p.objects.size, 0);
});

test('the worker has the route, and nobody writes there without a key of the bot', async () => {
  const s = fakeStore(), deps = { fetchImpl: s.fetchImpl, now: () => new Date('2026-11-18T00:00:00Z') };
  assert.equal((await handle(new Request(url('2026-11-09')), ENV, deps)).status, 404);
  const d = { ...doc(stranger, 'a', { week: '2026-11-09', at: '2026-11-18T00:00:00.000Z' }), node: BOT_WEEK_NODES['weekly-1']![0] };
  assert.equal((await handle(put(d, '2026-11-09'), ENV, deps)).status, 403);
  assert.equal(s.objects.size, 0);
  assert.equal(botWeekKey('weekly-1', WEEK), 'bot-week/v1/weekly-1/2026-12-28.json');
});
