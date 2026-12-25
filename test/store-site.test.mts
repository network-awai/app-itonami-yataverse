import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handle, HOST, READ_ORIGIN } from '../worker/store-site/index.mts';
import { clearNameCache } from '../worker/src/names.mts';
import { packFiles } from '../src/unixfs.mts';
import { isCidShape } from '../src/cid.mts';

const SITE = packFiles({ 'index.html': '<h1>store</h1>', 'site-manifest.json': '{"catalogRevision":117}', 'a/index.html': 'a' }, { chunkBytes: 8 });

function world(change: (cid: string, bytes: Buffer) => Response | null = () => null) {
  clearNameCache();
  const asked: string[] = [];
  const fetchImpl = async (u: string) => {
    asked.push(u);
    const cid = u.slice(`${READ_ORIGIN}/ipfs/`.length);
    const bytes = SITE.blocks.get(cid);
    if (!bytes) return new Response('{}', { status: 404 });
    return change(cid, Buffer.from(bytes)) ?? new Response(new Uint8Array(bytes));
  };
  const get = (path: string, init?: RequestInit, host = HOST) => handle(new Request(`https://${host}${path}`, init), { SITE_ROOT: SITE.root }, fetchImpl);
  return { asked, get };
}

test('the configured root is served, also under the second address, and only the bytes plane is asked', async () => {
  const w = world();
  for (const host of [HOST, 'store-site.example.workers.dev']) {
    const r = await w.get('/', undefined, host);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), '<h1>store</h1>');
    assert.equal(r.headers.get('x-ipfs-roots'), SITE.root);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=300, no-transform');
  }
  assert.deepEqual(await (await w.get('/site-manifest.json')).json(), { catalogRevision: 117 });
  assert.equal((await w.get('/a')).status, 301);
  assert.ok(w.asked.every((u) => u.startsWith(`${READ_ORIGIN}/ipfs/b`)));
});

test('missing files, other methods and wrong bytes do not pass', async () => {
  assert.equal((await world().get('/nosuch')).status, 404);
  assert.equal((await world().get('/', { method: 'POST' })).status, 405);
  const wrong = await world((_, b) => { b[b.length - 1]! ^= 1; return new Response(new Uint8Array(b)); }).get('/');
  assert.equal(wrong.status, 502);
  assert.deepEqual(await wrong.json(), { error: 'block-does-not-match-cid' });
  assert.equal((await world(() => new Response('x', { status: 500 })).get('/')).status, 502);
});

test('the config names one root, one route and no secret or store', () => {
  const c = JSON.parse(readFileSync(new URL('../worker/store-site/wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  assert.ok(isCidShape(c.vars.SITE_ROOT));
  assert.deepEqual(c.routes, [{ pattern: `${HOST}/*`, zone_name: 'itonami.app' }]);
  for (const k of ['r2_buckets', 'durable_objects', 'kv_namespaces', 'd1_databases']) assert.equal(c[k], undefined);
});
