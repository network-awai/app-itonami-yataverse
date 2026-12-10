// item 876: regression tests of the ledger Durable Object in local workerd (miniflare).
//   pnpm --dir scripts/agent-id-bench install --ignore-workspace --frozen-lockfile
//   node --test scripts/agent-id-bench/workerd.test.mts
import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './harness.mts';
import { DEFAULT_LIMITS } from '../../worker/src/agent-identity.mts';

const now = Date.now();
const many = (n, f) => Promise.all(Array.from({ length: n }, (_, i) => f(i)));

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
