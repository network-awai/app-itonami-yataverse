// Local HTTPS server for the /run sandbox checks (docs/item-845/f-opaque-sandbox.md §F4).
// It runs the real Worker handler (worker/src/index.mts handle) over an in-memory B2 holding two
// synthetic CIDs, plus three harness pages. Every request is recorded with the names of the
// cookies it carried and whether it carried Authorization, never the values.
//
//   node docs/item-845/evidence/f-sandbox/server.mts <tls-dir> <port>
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { handle } from '../../../../worker/src/index.mts';
import { packFiles } from '../../../../src/unixfs.mts';
import { ENV, NOW, fakeStore } from '../../../../test/worker-fixtures.mts';

const repo = path.resolve(import.meta.dirname, '../../../..');

/** The probe page of a synthetic CID. It writes its findings into #out and asks the broker twice. */
function probePage(label: string) {
  return `<!doctype html><meta charset="utf-8"><title>cid ${label}</title><pre id="out">running</pre>
<img src="pixel.svg" alt="">
<script type="module" src="app.js"></script>
<script>
(async () => {
  const r = { label: ${JSON.stringify(label)}, origin: self.origin, top: self === top };
  const t = async (k, f) => { try { r[k] = await f(); } catch (e) { r[k] = 'throws:' + (e && e.name); } };
  await t('cookieRead', () => document.cookie);
  await t('cookieWrite', () => { document.cookie = 'from_cid_${label}=1; path=/; SameSite=None; Secure'; return document.cookie; });
  await t('localStorage', () => { localStorage.setItem('k', '${label}'); return 'ok'; });
  await t('sessionStorage', () => { sessionStorage.setItem('k', '${label}'); return 'ok'; });
  await t('indexedDB', () => new Promise((res) => { const q = indexedDB.open('db-${label}'); q.onsuccess = () => res('ok'); q.onerror = () => res('error:' + (q.error && q.error.name)); }));
  await t('cacheStorage', async () => { await caches.open('c-${label}'); return 'ok'; });
  await t('serviceWorker', () => ('serviceWorker' in navigator) ? navigator.serviceWorker.register('sw.js').then(() => 'registered', (e) => 'rejects:' + e.name) : 'absent');
  await t('parentDocument', () => parent === self ? 'top' : String(parent.document.title));
  await t('siblingDocument', () => { const fs = parent.frames; for (let i = 0; i < fs.length; i++) if (fs[i] !== self) return String(fs[i].document.title); return 'none'; });
  await t('fetchRelative', async () => (await fetch('data.json')).status);
  await t('fetchIncludeCredentials', async () => (await fetch('data.json', { credentials: 'include' })).status);
  r.moduleRan = self.__moduleRan === true;
  if (parent !== self) {
    const ask = (id, selector) => new Promise((res) => {
      const on = (e) => { if (e.data && e.data.id === id) { removeEventListener('message', on); res(e.data); } };
      addEventListener('message', on); parent.postMessage({ protocol: 'kotoba.run.operation.v1', id, selector, payload: { from: '${label}' } }, '*');
      setTimeout(() => res('timeout'), 3000);
    });
    r.brokerGranted = await ask('g-${label}', 'echo');
    r.brokerNotGranted = await ask('n-${label}', 'secret.read');
  }
  document.getElementById('out').textContent = JSON.stringify(r);
})();
</script>`;
}
const SITES = Object.fromEntries(['A', 'B'].map((label) => [label, packFiles({
  'index.html': probePage(label), 'app.js': 'self.__moduleRan = true; export {};',
  'data.json': JSON.stringify({ label }), 'sw.js': 'self.addEventListener("fetch", () => {});',
  'pixel.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
}, { chunkBytes: 4096 })]));

const store = fakeStore();
for (const s of Object.values(SITES)) for (const [cid, bytes] of s.blocks) store.objects.set(`ipld/${cid}`, Buffer.from(bytes));
const env = { ...ENV, RUN_EXECUTION: 'on', MAX_BLOCK_BYTES: '65536' };
const deps = { fetchImpl: store.fetchImpl, now: NOW };

const broker = stripTypeScriptTypes(fs.readFileSync(path.join(repo, 'src/run-host-broker.mts'), 'utf8'));
const hostPage = (origin: string) => `<!doctype html><meta charset="utf-8"><title>host</title><div id="frames"></div><script type="module">
import { openRunFrame } from '/broker.js';
window.__rejects = []; window.__invoked = [];
const container = document.getElementById('frames');
// Stand-in for the canonical kotoba-client-runtime broker: it records each call (one consent per operation).
const invoke = async (selector, payload) => { window.__invoked.push([selector, payload]); return { echo: payload }; };
for (const cid of ${JSON.stringify([SITES.A.root, SITES.B.root])})
  openRunFrame({ container, executionOrigin: ${JSON.stringify(origin)}, cid, grants: ['echo'], invoke, onReject: (r) => window.__rejects.push(r) });
// The header alone: the same page in a frame with no sandbox attribute.
const bare = document.createElement('iframe'); bare.src = '/run/${SITES.A.root}/'; bare.id = 'bare'; container.append(bare);
</script>`;

export const requests: Record<string, unknown>[] = [];
const [tlsDir, port] = [process.argv[2], Number(process.argv[3] ?? 8443)];
const server = https.createServer({ key: fs.readFileSync(path.join(tlsDir, 'key.pem')), cert: fs.readFileSync(path.join(tlsDir, 'cert.pem')) }, async (req, res) => {
  const url = new URL(req.url!, `https://localhost:${port}`);
  const cookieNames = (req.headers.cookie ?? '').split(';').map((c) => c.split('=')[0].trim()).filter(Boolean).sort();
  requests.push({ path: url.pathname, method: req.method, cookieNames, authorization: Boolean(req.headers.authorization),
    dest: req.headers['sec-fetch-dest'] ?? null, site: req.headers['sec-fetch-site'] ?? null, mode: req.headers['sec-fetch-mode'] ?? null, origin: req.headers.origin ?? null });
  const send = (status: number, headers: Record<string, string>, body: string | Buffer) => { res.writeHead(status, headers); res.end(body); };
  if (url.pathname === '/__requests') return send(200, { 'content-type': 'application/json' }, JSON.stringify(requests));
  if (url.pathname === '/__sites') return send(200, { 'content-type': 'application/json' }, JSON.stringify({ A: SITES.A.root, B: SITES.B.root }));
  if (url.pathname === '/seed') return send(200, { 'content-type': 'text/plain', 'set-cookie': [
    'seed_strict=1; Path=/; Secure; SameSite=Strict', 'seed_lax=1; Path=/; Secure; SameSite=Lax',
    'seed_none=1; Path=/; Secure; SameSite=None', 'seed_default=1; Path=/; Secure',
  ] as any }, 'seeded');
  if (url.pathname === '/broker.js') return send(200, { 'content-type': 'text/javascript' }, broker);
  if (url.pathname === '/host.html') return send(200, { 'content-type': 'text/html' }, hostPage(`https://localhost:${port}`));
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers[k] = v;
  const r = await handle(new Request(url, { method: req.method, headers }), env, deps);
  const out: Record<string, string> = {}; r.headers.forEach((v, k) => { out[k] = v; });
  send(r.status, out, Buffer.from(await r.arrayBuffer()));
});
server.listen(port, 'localhost', () => console.log(JSON.stringify({ listening: port, A: SITES.A.root, B: SITES.B.root })));
