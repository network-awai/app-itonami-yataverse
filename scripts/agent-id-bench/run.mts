// item 876: measure the ledger Durable Object in workerd (miniflare, local only; no Cloudflare account).
//   pnpm --dir scripts/agent-id-bench install --ignore-workspace --frozen-lockfile
//   node scripts/agent-id-bench/run.mts [out.json]
// Keys are generated in memory for the run and dropped.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { rawCid } from '../../src/cid.mts';
import { blockResource } from '../../src/cacao.mts';
import { wallet, edKey, authFor } from '../../test/agent-identity-fixtures.mts';
import { start } from './harness.mts';

const out = { runtime: 'workerd via miniflare 4.20260730.0 (local), compatibility date 2026-08-06', concurrency: [], fullPath: null };
const utc = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

// 1. Concurrent charges against one ledger object: does the cap hold in workerd?
for (const conc of [50, 200, 1000]) {
  const w = await start();
  const limits = { idWrites: 50, idBytes: 1e15, netWrites: 1e9, netBytes: 1e15, allWrites: 1e9, allBytes: 1e15, nonceAll: 1e9 };
  const req = { requesterHex: 'aa'.repeat(32), netHex: 'bb'.repeat(32), bytes: 1024, nowMs: Date.now(), limits };
  const before = await w.get('/bench/usage');
  const t0 = performance.now();
  const res = await Promise.all(Array.from({ length: conc }, () => w.post('/bench/charge', req)));
  const ms = performance.now() - t0;
  const after = await w.get('/bench/usage');
  out.concurrency.push({ concurrent: conc, cap: 50, admitted: res.filter((x) => x.ok).length,
    rowsWritten: after.rowsWritten - before.rowsWritten, rowsRead: after.rowsRead - before.rowsRead, wallMs: Math.round(ms) });
  await w.mf.dispose();
}

// 2. The full write path (real Worker + ledger): rows per free write, per refused write, per nonce.
{
  const w = await start({ AGENT_FREE_ID_WRITES_PER_DAY: '5' });
  const nonce = async (ip) => (await (await w.mf.dispatchFetch('https://yataverse.com/agent-id/nonce', { headers: { 'cf-connecting-ip': ip } })).json()).nonce;
  const keys = Array.from({ length: 20 }, (_, i) => (i % 2 ? wallet() : edKey()));
  const put = async (key, ip) => {
    const b = crypto.randomBytes(4096); const cid = rawCid(b);
    const n = await nonce(ip);
    const r = await w.mf.dispatchFetch(`https://yataverse.com/ipfs/${cid}`, { method: 'PUT', body: b, headers: {
      'content-type': 'application/vnd.ipld.raw',
      authorization: authFor(key, blockResource(cid), n, { iat: utc(Date.now() - 5000), exp: utc(Date.now() + 120_000) }),
      'cf-connecting-ip': ip } });
    return r.status;
  };
  await w.get('/bench/usage');
  const u0 = await w.get('/bench/usage');
  await nonce('192.0.2.1');
  const u1 = await w.get('/bench/usage');
  const N = 100; const statuses = [];
  for (let i = 0; i < N; i++) statuses.push(await put(keys[i % keys.length], `100.64.${i % 25}.1`));
  const u2 = await w.get('/bench/usage');
  const refused = [];
  for (let i = 0; i < 20; i++) refused.push(await put(keys[i], `100.64.${i}.1`));
  const u3 = await w.get('/bench/usage');
  const metrics = await w.get('/bench/metrics');
  const keysStored = [...w.b2.objects.keys()];
  out.fullPath = {
    writes: N, accepted: statuses.filter((s) => s === 201).length, statuses: [...new Set(statuses)],
    rowsPerNonce: u1.rowsWritten - u0.rowsWritten,
    rowsPerAcceptedWrite: +((u2.rowsWritten - u1.rowsWritten) / N).toFixed(2),
    rowsReadPerAcceptedWrite: +((u2.rowsRead - u1.rowsRead) / N).toFixed(2),
    refused: refused.length, refusedStatuses: [...new Set(refused)],
    rowsPerRefusedWrite: +((u3.rowsWritten - u2.rowsWritten) / refused.length).toFixed(2),
    b2: w.b2.calls, b2Objects: keysStored.length,
    requesterIndexEntries: keysStored.filter((k) => k.includes('/receipts/by-requester/')).length,
    metricsToday: metrics.today,
  };
  await w.mf.dispose();
}

// 3. Expiry work (Dev 6224993701 item 3): many unused nonces at staggered times, then a day close
//    with full counters. Rows read and written per alarm.
{
  const w = await start();
  const DAY = 86_400_000; const day0 = Math.floor(Date.now() / DAY) * DAY + DAY;   // the start of tomorrow (UTC)
  const limits = { idWrites: 1e9, idBytes: 1e15, netWrites: 1e9, netBytes: 1e15, allWrites: 1e9, allBytes: 1e15, nonceAll: 1e9 };
  const N = 5000; const step = 10_000;   // one unused nonce every 10 s, 13.9 hours
  for (let i = 0; i < N; i += 500) await w.post('/bench/issue-many', { times: Array.from({ length: Math.min(500, N - i) }, (_, j) => day0 + (i + j) * step), limits });
  // Full counters: the global cap's worth of writes (10,000), every one from its own ID and network.
  const W = 10_000;
  for (let i = 0; i < W; i += 1000) await w.post('/bench/charge-many', { list: Array.from({ length: 1000 }, (_, j) => ({ requesterHex: `${(i + j).toString(16).padStart(64, '0')}`, netHex: `${(i + j).toString(16).padStart(64, 'f')}`, bytes: 26_843, nowMs: day0 + 1000 + i + j, limits })) });
  let at = (await w.get('/bench/alarm-at')).at; const sweeps = [];
  while (at !== null && at < day0 + DAY) {
    const u0 = await w.get('/bench/usage');
    const { next } = await w.post('/bench/alarm', { nowMs: at });
    const u1 = await w.get('/bench/usage');
    sweeps.push({ read: u1.rowsRead - u0.rowsRead, written: u1.rowsWritten - u0.rowsWritten });
    at = next;
  }
  const deleted = sweeps.reduce((a, s) => a + s.written, 0);
  const u0 = await w.get('/bench/usage');
  await w.post('/bench/alarm', { nowMs: at });
  const u1 = await w.get('/bench/usage');
  out.expiry = {
    unusedNonces: N, nonceSpacingMs: step, sweeps: sweeps.length, noncesDeleted: deleted,
    rowsReadPerSweepMax: Math.max(...sweeps.map((s) => s.read)), rowsReadPerSweepFixed: Math.max(...sweeps.map((s) => s.read - s.written)),
    rowsWrittenPerNonceDeleted: +(deleted / N).toFixed(3),
    dayClose: { freeWrites: W, counterRows: 2 * W + 2, rowsRead: u1.rowsRead - u0.rowsRead, rowsWritten: u1.rowsWritten - u0.rowsWritten },
  };
  await w.mf.dispose();
}

const text = JSON.stringify(out, null, 2);
if (process.argv[2]) fs.writeFileSync(process.argv[2], text + '\n'); else console.log(text);
