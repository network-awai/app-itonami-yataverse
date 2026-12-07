// /run/<cid>/: a UnixFS directory as a page in an opaque origin (item 845 option 1), and the pin
// that /ipfs/<cid> keeps its byte-plane behaviour exactly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENV, NOW, fakeStore } from './worker-fixtures.mts';
import { handle } from '../worker/src/index.mts';
import { RUN_SANDBOX, runFrameAncestors } from '../worker/src/run.mts';
import { packFiles } from '../src/unixfs.mts';
import { rawCid } from '../src/cid.mts';

const RUN_ENV = { ...ENV, RUN_EXECUTION: 'on', MAX_BLOCK_BYTES: '4096' };
const FILES = { 'index.html': '<!doctype html><title>a</title><script type="module" src="app.js"></script>', 'app.js': 'export {}', 'sub/index.html': 'sub', 'x.bin': Buffer.alloc(5, 1) };
const SITE = packFiles(FILES, { chunkBytes: 16 });
const H = 'https://yataverse.com';

function world({ fallbackDown = false } = {}) {
  const s = fakeStore();
  for (const [cid, bytes] of SITE.blocks) s.objects.set(`ipld/${cid}`, Buffer.from(bytes));
  const fetchImpl = async (url, init) => {
    if (fallbackDown && new URL(url).host === 'ipfs.yataverse.com') throw new TypeError('network');
    return s.fetchImpl(url, init);
  };
  return { s, deps: { fetchImpl, now: NOW } };
}
const run = (path, env = RUN_ENV, init = {}, w = world()) => handle(new Request(`${H}${path}`, init), env, w.deps);

function assertRunHeaders(res) {
  const csp = res.headers.get('content-security-policy');
  assert.ok(csp.startsWith(`${RUN_SANDBOX};`), csp);
  assert.ok(!/allow-same-origin/.test(csp), 'never allow-same-origin');
  assert.match(csp, /frame-ancestors 'self'/);
  assert.equal(res.headers.get('set-cookie'), null);
  assert.equal(res.headers.get('www-authenticate'), null);
  assert.equal(res.headers.get('access-control-allow-credentials'), null);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
}

test('/ipfs is unchanged: attachment bytes, no execution headers, with or without RUN_EXECUTION', async () => {
  const bytes = Buffer.from('pinned raw block'); const cid = rawCid(bytes);
  for (const env of [ENV, RUN_ENV]) {
    const w = world(); w.s.objects.set(`ipld/${cid}`, bytes);
    const r = await handle(new Request(`${H}/ipfs/${cid}`), env, w.deps);
    assert.equal(r.status, 200);
    assert.deepEqual(Object.fromEntries(r.headers), {
      'accept-ranges': 'bytes', 'cache-control': 'public, max-age=31536000, immutable', 'content-disposition': `attachment; filename="${cid}.bin"`,
      'content-length': String(bytes.length), 'content-type': 'application/vnd.ipld.raw', etag: `"${cid}"`,
      vary: 'Origin', 'x-content-type-options': 'nosniff', 'yataverse-read-source': 'store',
    });
    // The directory root is also served as an attachment on /ipfs, never as a page.
    const dir = await handle(new Request(`${H}/ipfs/${SITE.root}`), env, w.deps);
    assert.equal(dir.status, 200); assert.match(dir.headers.get('content-disposition'), /^attachment/);
    assert.equal(dir.headers.get('content-security-policy'), null);
  }
});

test('/ipfs failure responses are unchanged: a B2 miss through an unreachable fallback is 504', async () => {
  const cid = rawCid(Buffer.from('missing everywhere'));
  const env = { ...ENV, READ_FALLBACK_URL: 'https://ipfs.yataverse.com' };
  for (const e of [env, { ...env, RUN_EXECUTION: 'on' }]) {
    const down = await handle(new Request(`${H}/ipfs/${cid}`), e, world({ fallbackDown: true }).deps);
    assert.equal(down.status, 504); assert.equal((await down.json()).error, 'read-fallback-unreachable');
    const absent = await handle(new Request(`${H}/ipfs/${cid}`), e, world().deps);
    assert.equal(absent.status, 404); assert.equal((await absent.json()).error, 'block-not-found');
  }
});

test('/run is off unless RUN_EXECUTION is "on"', async () => {
  for (const v of [undefined, '', 'true', 'ON']) {
    const r = await run(`/run/${SITE.root}/`, { ...ENV, RUN_EXECUTION: v });
    assert.equal(r.status, 404); assert.equal(r.headers.get('content-security-policy'), null);
  }
});

test('/run serves the directory index and its files in an opaque-origin sandbox', async () => {
  const redirect = await run(`/run/${SITE.root}`);
  assert.equal(redirect.status, 301); assert.equal(redirect.headers.get('location'), `/run/${SITE.root}/`);
  assertRunHeaders(redirect);
  const page = await run(`/run/${SITE.root}/`);
  assert.equal(page.status, 200); assertRunHeaders(page);
  assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(page.headers.get('content-disposition'), null);
  assert.equal(await page.text(), FILES['index.html']);
  const js = await run(`/run/${SITE.root}/app.js`);
  assert.equal(js.headers.get('content-type'), 'text/javascript; charset=utf-8'); assertRunHeaders(js);
  const sub = await run(`/run/${SITE.root}/sub`);
  assert.equal(sub.status, 301); assert.equal(sub.headers.get('location'), `/run/${SITE.root}/sub/`);
  assert.equal(await (await run(`/run/${SITE.root}/sub/`)).text(), 'sub');
  const head = await run(`/run/${SITE.root}/`, RUN_ENV, { method: 'HEAD' });
  assert.equal(head.status, 200); assert.equal(head.headers.get('content-length'), String(FILES['index.html'].length));
  const etag = page.headers.get('etag');
  assert.equal((await run(`/run/${SITE.root}/`, RUN_ENV, { headers: { 'if-none-match': etag } })).status, 304);
});

test('/run ignores credentials: a request with Cookie and Authorization gets the identical response', async () => {
  const plain = await run(`/run/${SITE.root}/`);
  const withCreds = await run(`/run/${SITE.root}/`, RUN_ENV, { headers: { cookie: 'session=synthetic', authorization: 'Bearer synthetic' } });
  assert.deepEqual(Object.fromEntries(withCreds.headers), Object.fromEntries(plain.headers));
  assert.equal(await withCreds.text(), await plain.text());
});

test('/run refusals keep the sandbox header', async () => {
  const cases: [string, RequestInit, number, string][] = [
    [`/run/${SITE.root}/nope.html`, {}, 404, 'not-found'],
    [`/run/${SITE.root}/a%2Fb`, {}, 400, 'bad-path'],
    [`/run/${SITE.root}/../x`, {}, 400, 'bad-cid'],          // the URL parser folds it to /run/x
    [`/run/${rawCid(Buffer.from('raw'))}/`, {}, 400, 'run-needs-a-unixfs-directory'],
    [`/run/not-a-cid/`, {}, 400, 'bad-cid'],
    [`/run/${SITE.root}/`, { method: 'POST', body: 'x' }, 405, 'method-not-allowed'],
  ];
  for (const [path, init, status, error] of cases) {
    const r = await run(path, RUN_ENV, init);
    assert.equal(r.status, status, path); assertRunHeaders(r);
    if (status !== 301) assert.equal((await r.json()).error, error, path);
  }
  const fileRoot = [...SITE.blocks.keys()].find((c) => c !== SITE.root && c.startsWith('bafy'));
  if (fileRoot) assert.equal((await run(`/run/${fileRoot}/`)).status, 400);
});

test('/run applies the read deny list and the fallback errors, with the sandbox header', async () => {
  const denied = await run(`/run/${SITE.root}/`, { ...RUN_ENV, READ_DENY_CIDS: SITE.root });
  assert.equal(denied.status, 451); assertRunHeaders(denied);
  const missing = packFiles({ 'index.html': 'not stored' });
  const env = { ...RUN_ENV, READ_FALLBACK_URL: 'https://ipfs.yataverse.com' };
  const down = await run(`/run/${missing.root}/`, env, {}, world({ fallbackDown: true }));
  assert.equal(down.status, 504); assertRunHeaders(down);
  assert.equal((await run(`/run/${missing.root}/`)).status, 404);
});

test('RUN_FRAME_ANCESTORS accepts only plain sources', () => {
  assert.equal(runFrameAncestors({}), "'self'");
  assert.equal(runFrameAncestors({ RUN_FRAME_ANCESTORS: "'self' https://app.example.test" }), "'self' https://app.example.test");
  for (const bad of ['*', "https://a.test; script-src *", 'javascript:', 'https://*.example.test'])
    assert.equal(runFrameAncestors({ RUN_FRAME_ANCESTORS: bad }), "'self'", bad);
});
