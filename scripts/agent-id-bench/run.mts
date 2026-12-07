// item 876: measure the ledger Durable Object in workerd (miniflare, local only; no Cloudflare account).
//   (cd scripts/agent-id-bench && pnpm install --ignore-workspace) && node scripts/agent-id-bench/run.mts [out.json]
// Keys are generated in memory for the run and dropped.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { rawCid } from '../../src/cid.mts';
import { blockResource } from '../../src/cacao.mts';
import { RECEIPT_KEY } from '../../test/worker-fixtures.mts';
import { wallet, edKey, authFor, TERMS, POLICY } from '../../test/agent-identity-fixtures.mts';

const here = fileURLToPath(new URL('.', import.meta.url));
const bundle = await build({ entryPoints: [`${here}bench-worker.mts`], bundle: true, write: false, format: 'esm',
  platform: 'neutral', target: 'es2022', mainFields: ['module', 'main'], conditions: ['workerd', 'worker', 'import'],
  external: ['cloudflare:workers', 'node:*'], loader: { '.mts': 'ts' }, logLevel: 'error',
  banner: { js: "import { Buffer } from 'node:buffer'; globalThis.Buffer ??= Buffer;" },
  alias: { crypto: 'node:crypto', buffer: 'node:buffer' } });
const script = bundle.outputFiles[0].text;

const objects = new Map();
const b2 = { put: 0, get: 0, head: 0 };
async function outbound(req) {
  const u = new URL(req.url);
  if (u.host !== 's3.us-west-004.backblazeb2.com') return new Response('blocked', { status: 599 });
  if (req.method === 'PUT') { b2.put++; objects.set(u.pathname, new Uint8Array(await req.arrayBuffer())); return new Response(null, { status: 200 }); }
  const b = objects.get(u.pathname);
  if (req.method === 'HEAD') { b2.head++; return new Response(null, { status: b ? 200 : 404 }); }
  b2.get++; return b ? new Response(b) : new Response(null, { status: 404 });
}

function mf(extra = {}) {
  return new Miniflare({
    modules: true, script, compatibilityDate: '2026-08-06' /* newest this workerd supports; production uses 2026-11-01 */, compatibilityFlags: ['nodejs_compat'],
    durableObjects: { AGENT_ID_LEDGER: { className: 'AgentIdLedger', useSQLite: true } },
    ratelimits: { WRITE_REQUEST_LIMITER: { namespace_id: '9000001', simple: { limit: 1e9, period: 60 } }, WRITE_MIB_LIMITER: { namespace_id: '9000002', simple: { limit: 1e9, period: 60 } } },
    outboundService: outbound,
    bindings: {
      AGENT_IDENTITY_EVAL: 'on', AGENT_ID_PEPPER: crypto.randomBytes(32).toString('base64url'),
      AGENT_ID_DOMAIN: 'yataverse.com', AGENT_ID_URI: 'https://yataverse.com', AGENT_ID_TERMS_URL: TERMS, AGENT_ID_POLICY_URL: POLICY,
      RECEIPT_SIGNING_KEY: JSON.stringify(RECEIPT_KEY.jwk), RECEIPT_PUBLIC_KEYS: RECEIPT_KEY.keys, SOURCE_COMMIT: 'bench',
      B2_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com', B2_BUCKET: 'bucket', B2_KEY_ID: 'kid', B2_APP_KEY: 'secret', B2_PREFIX: 'ipld/',
      MAX_BLOCK_BYTES: String(1 << 20), ...extra,
    },
  });
}
const out = { runtime: 'workerd via miniflare 4.20260730.0 (local)', concurrency: [], fullPath: null };
const day = new Date().toISOString().slice(0, 10);

// 1. Concurrent charges against one ledger object: does the cap hold in workerd?
for (const conc of [50, 200, 1000]) {
  const m = mf();
  const limits = { idWrites: 50, idBytes: 1e15, netWrites: 1e9, netBytes: 1e15, allWrites: 1e9, allBytes: 1e15, nonceAll: 1e9 };
  const req = { requesterHex: 'aa'.repeat(32), netHex: 'bb'.repeat(32), bytes: 1024, nowMs: Date.now(), limits };
  const before = await (await m.dispatchFetch('http://bench/bench/usage')).json();
  const t0 = performance.now();
  const res = await Promise.all(Array.from({ length: conc }, () =>
    m.dispatchFetch('http://bench/bench/charge', { method: 'POST', body: JSON.stringify(req) }).then((r) => r.json())));
  const ms = performance.now() - t0;
  const after = await (await m.dispatchFetch('http://bench/bench/usage')).json();
  out.concurrency.push({ concurrent: conc, cap: 50, admitted: res.filter((x) => x.ok).length,
    rowsWritten: after.rowsWritten - before.rowsWritten, rowsRead: after.rowsRead - before.rowsRead, wallMs: Math.round(ms) });
  await m.dispose();
}

// 2. The full write path (real Worker + ledger): rows per free write, per refused write, per nonce.
{
  const m = mf({ AGENT_FREE_ID_WRITES_PER_DAY: '5' });
  const usage = async () => (await m.dispatchFetch('http://bench/bench/usage')).json();
  const nonce = async (ip) => (await (await m.dispatchFetch('https://yataverse.com/agent-id/nonce', { headers: { 'cf-connecting-ip': ip } })).json()).nonce;
  const keys = Array.from({ length: 20 }, (_, i) => (i % 2 ? wallet() : edKey()));
  const put = async (key, ip) => {
    const b = crypto.randomBytes(4096); const cid = rawCid(b);
    const n = await nonce(ip);
    const r = await m.dispatchFetch(`https://yataverse.com/ipfs/${cid}`, { method: 'PUT', body: b, headers: {
      'content-type': 'application/vnd.ipld.raw', authorization: authFor(key, blockResource(cid), n, {
        iat: new Date(Date.now() - 5000).toISOString().replace(/\.\d{3}Z$/, 'Z'), exp: new Date(Date.now() + 120_000).toISOString().replace(/\.\d{3}Z$/, 'Z') }),
      'cf-connecting-ip': ip } });
    return r.status;
  };
  await usage();  // create the table before counting
  const u0 = await usage();
  const n0 = await nonce('192.0.2.1');
  const u1 = await usage();
  let statuses = [];
  const N = 100;
  for (let i = 0; i < N; i++) statuses.push(await put(keys[i % keys.length], `100.64.${i % 25}.1`));
  const u2 = await usage();
  // 20 keys x 5 free writes = 100 accepted; now every further write is refused for the ID cap.
  const refused = [];
  for (let i = 0; i < 20; i++) refused.push(await put(keys[i], `100.64.${i}.1`));
  const u3 = await usage();
  const metrics = await (await m.dispatchFetch('http://bench/bench/metrics')).json();
  out.fullPath = {
    writes: N, accepted: statuses.filter((s) => s === 201).length, statuses: [...new Set(statuses)],
    rowsPerNonce: u1.rowsWritten - u0.rowsWritten,
    rowsPerAcceptedWrite: +((u2.rowsWritten - u1.rowsWritten) / N).toFixed(2),
    rowsReadPerAcceptedWrite: +((u2.rowsRead - u1.rowsRead) / N).toFixed(2),
    refused: refused.length, refusedStatuses: [...new Set(refused)],
    rowsPerRefusedWrite: +((u3.rowsWritten - u2.rowsWritten) / refused.length).toFixed(2),
    b2, b2ObjectsStored: objects.size, metricsToday: metrics.today, unusedNonce: Boolean(n0),
  };
  await m.dispose();
}

const text = JSON.stringify(out, null, 2);
if (process.argv[2]) fs.writeFileSync(process.argv[2], text + '\n'); else console.log(text);
