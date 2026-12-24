// Unpaid writes while x402.nexus does not answer (AWAI-4325): held here, within limits, handed over later.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOKEN, ENV, NOW, fakeStore } from './worker-fixtures.mts';
import { handle } from '../worker/src/index.mts';
import { SkippedReservations, reconcileSkipped, INSTANCE, MAX_SKIPPED, MAX_OUTAGE_SECONDS, LOST_DAYS } from '../worker/src/skipped-reservations.mts';
import { signerFor } from '../worker/src/receipts.mts';
import { SIGNER_DID } from '../src/receipt.mts';
import { rawCid } from '../src/cid.mts';

/** The storage of one Durable Object: one transaction at a time, listed in key order. */
function storage() {
  const m = new Map(); let alarm = null, queue = Promise.resolve();
  const s = {
    get: async (k) => structuredClone(m.get(k)), put: async (k, v) => { m.set(k, structuredClone(v)); }, delete: async (k) => m.delete(k),
    list: async ({ prefix = '', limit = Infinity } = {}) => new Map([...m].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, limit)),
    getAlarm: async () => alarm, setAlarm: async (t) => { alarm = t; },
    transaction: (f) => { const r = queue.then(() => f(s)); queue = r.then(() => undefined, () => undefined); return r; },
  };
  return s;
}
function world() {
  const s = fakeStore({ mode: 'ok' }), st = storage(), skipped = new SkippedReservations(st), held = new Map(), w = { up: true, nowMs: NOW().getTime(), lines: [] };
  const now = () => new Date(w.nowMs);
  const fetchImpl = async (url, init = {}) => {
    if (new URL(url).host !== 'reserve.test') return s.fetchImpl(url, init);
    if (!w.up) throw new Error('down');
    const r = JSON.parse(init.body), t = Math.floor(w.nowMs / 1000), cur = held.get(r.key);
    if (cur && r.replaces !== cur.attempt && t <= cur.expires) return new Response(JSON.stringify({ sameHolder: cur.holder === r.holder, attempt: cur.attempt, at: cur.at }), { status: 409 });
    held.set(r.key, { holder: r.holder, attempt: r.attempt, at: t, expires: r.expires });
    return new Response(JSON.stringify({ reserved: true, attempt: r.attempt }), { status: 200 });
  };
  const stub = { skipReservation: (k, h, n) => skipped.skip(k, h, n), reservationStanding: (k) => skipped.standing(k) };
  const env = { ...ENV, RESERVATION_URL: 'https://reserve.test/v1/reservations', AGENT_ID_LEDGER: { idFromName: (n) => { assert.equal(n, INSTANCE); return n; }, get: () => stub } };
  const deps = { fetchImpl, now, log: (l) => w.lines.push(l) };
  const write = (text, id) => { const b = Buffer.from(text); return handle(new Request(`https://yataverse.com/ipfs/${rawCid(b)}`, { method: 'PUT', body: b, headers: { 'content-type': 'application/vnd.ipld.raw', authorization: `Bearer ${TOKEN}`, ...(id ? { 'yataverse-request-id': id } : {}) } }), env, deps); };
  const alarm = async () => reconcileSkipped(skipped, env, SIGNER_DID, await signerFor(env), { now, fetchImpl });
  return Object.assign(w, { s, st, skipped, held, env, write, alarm });
}
const id = (n) => n.toString(16).padStart(64, '0');
const said = async (r) => [r.status, (await r.json()).error ?? null, r.headers.get('yataverse-reservation')];

test('during an outage a write is accepted, held here, and handed over when the service is back', async () => {
  const w = world(); w.up = false;
  assert.deepEqual(await said(await w.write('one', id(1))), [201, null, 'pending']);
  assert.deepEqual(await said(await w.write('two', id(1))), [409, 'request-id-conflict', null], 'other content under the same id');
  assert.ok(w.lines.some((l) => l.includes('"reservation-skipped"') && l.includes('"held"')));
  assert.deepEqual(await w.alarm(), { registered: 0, lost: 0, left: 1 });
  assert.equal(await w.st.getAlarm(), w.nowMs + 30_000, 'tries again');
  w.up = true;
  assert.deepEqual(await w.alarm(), { registered: 1, lost: 0, left: 0 });
  assert.ok(w.held.has(id(1)));
  assert.deepEqual(await said(await w.write('one', id(1))), [201, null, null], 'the same receipt again');
  assert.deepEqual(await said(await w.write('two', id(1))), [409, 'request-id-conflict', null]);
});

test('two different writes with one id at the same moment of an outage: one is accepted', async () => {
  const w = world(); w.up = false;
  const r = await Promise.all(['a', 'b', 'c'].map((t) => w.write(t, id(2))));
  assert.deepEqual(r.map((x) => x.status).sort(), [201, 409, 409]);
});

test('an id the service holds for other content: the write that skipped it gets 409 instead of its receipt', async () => {
  const w = world(), t = Math.floor(w.nowMs / 1000);
  w.held.set(id(3), { holder: 'f'.repeat(64), attempt: 'e'.repeat(64), at: t, expires: t + 600 });
  w.up = false;
  assert.equal((await w.write('mine', id(3))).status, 201);
  w.up = true;
  assert.deepEqual(await w.alarm(), { registered: 0, lost: 1, left: 0 });
  assert.deepEqual(await said(await w.write('mine', id(3))), [409, 'request-id-conflict', null]);
  w.nowMs += (LOST_DAYS + 1) * 86_400_000; await w.alarm();
  assert.equal(await w.skipped.active(), false, 'forgotten with the receipt');
});

test('the outage is limited in number and in time; a write without an id of its own goes on', async () => {
  const w = world(); w.up = false;
  for (let i = 0; i < MAX_SKIPPED; i++) assert.equal((await w.skipped.skip(id(1000 + i), 'a'.repeat(64), w.nowMs)).state, 'held');
  assert.deepEqual(await said(await w.write('x', id(4))), [503, 'reservation-unreachable', null]);
  assert.equal((await w.write('x')).status, 201);
  const v = world(); v.up = false;
  assert.equal((await v.write('x', id(5))).status, 201);
  v.nowMs += MAX_OUTAGE_SECONDS * 1000 + 1;
  assert.deepEqual(await said(await v.write('y', id(6))), [503, 'reservation-unreachable', null]);
  assert.equal((await v.write('x', id(5))).status, 201, 'a repeat still gets its receipt');
  v.up = true; await v.alarm();
  assert.equal((await v.write('y', id(6))).status, 201);
});

test('without a place to hold the id the write is refused', async () => {
  const w = world(); w.up = false; delete w.env.AGENT_ID_LEDGER;
  assert.deepEqual(await said(await w.write('x', id(7))), [503, 'reservation-unreachable', null]);
});
