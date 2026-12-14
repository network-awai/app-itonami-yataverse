import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { website } from './developer-releases-fixture.mts';
import { versions, upload, zip, deploy } from './website-versions-fixture.mts';

export const host = 'https://site.example.com';
export const viewScope = 'third-party-application:view-application-website';
export const deployScope = 'third-party-application:deploy-application-website';

export async function checkHosting(client, anonymous) {
  const writer = await client('writer', deployScope);
  const viewer = await client('viewer', viewScope);
  const other = await client('other', deployScope);
  const first = zipSync({
    'index.html': strToU8('first'), 'assets/test file.txt': strToU8('one'),
    'both.html': strToU8('file'), 'both/index.html': strToU8('folder'),
    'page.html': strToU8('page'), 'dir/index.html': strToU8('directory'),
    'api/v2/ontologies': strToU8('reserved'), 'image.png': new Uint8Array([0, 255, 2]),
  });
  const second = zipSync({ 'index.html': strToU8('second'), '404.html': strToU8('custom') });
  const site = host + '/';
  const preview = site + '.system/preview?previewVersion=1.0.0';
  const response = async (call, url, status, body?: string, init?: RequestInit) => {
    const res = await call(url, init);
    assert.equal(res.status, status, url);
    assert.match(res.headers.get('cache-control') ?? '', /no-store/);
    if (body !== undefined) assert.equal(await res.text(), body);
    return res;
  };
  const get = async (path, body) => response(viewer, site + path, 200, body);
  await response(anonymous, site, 401);
  await response(anonymous, preview, 401);
  await response(other, site, 403);
  await response(await client('writer', 'api:ontologies-read'), site, 403);
  await response(await client('writer', 'api:use-ontologies-read ' + deployScope), site, 403);
  await response(viewer, site, 404);
  await response(viewer, site, 403, '', { headers: { 'service-worker': 'script' } });
  await response(viewer, preview, 403);
  await response(writer, preview, 404);
  assert.equal((await writer(upload('1.0.0'), zip(first))).status, 200);
  await response(viewer, site, 404);
  await response(writer, preview + '&previewVersion=2.0.0', 400);
  const redirect = await response(writer, preview, 302);
  const location = new URL(redirect.headers.get('location')!);
  assert.match(location.href, /^https:\/\/preview-[a-f0-9]{40}\.site\.example\.com\/$/);
  await response(writer, location.href, 200, 'first');
  await response(writer, location.href + 'assets/test%20file.txt', 200, 'one');
  await response(viewer, location.href, 403);
  await response(anonymous, location.href, 401);
  await response(writer, site + 'api/v2/ontologies', 404);
  await response(writer, host + website, 404);
  await response(writer, site + 'multipass/api/oauth2/token', 405, '', { method: 'POST' });
  assert.equal((await writer(website + '/deploy', deploy('1.0.0'))).status, 200);
  const home = await get('', 'first');
  assert.equal(home.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.match(home.headers.get('content-security-policy')!, /default-src 'self'/);
  const head = await response(viewer, site, 200, '', { method: 'HEAD' });
  assert.equal(head.headers.get('content-length'), '5');
  assert.equal(head.headers.get('etag'), home.headers.get('etag'));
  for (const [path, expected] of [
    ['page', 'page'], ['page/', 'page'], ['page.html', 'page'], ['dir', 'directory'],
    ['dir/', 'directory'], ['dir/index.html', 'directory'], ['both', 'file'], ['both/', 'folder'],
    ['both.html', 'file'], ['both/index.html', 'folder'], ['missing/route?tab=1', 'first'],
    ['assets/test%20file.txt', 'one'],
  ]) await get(path, expected);
  const image = await response(viewer, site + 'image.png', 200);
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), new Uint8Array([0, 255, 2]));
  for (const path of ['api/v2/ontologies', '%61pi/v2/ontologies', '.system/other', 'ipfs/example',
    'health', 'ontology/sql', 'multipass/api/oauth2/token', '.well-known/keys', 'assets%2ftest%20file.txt']) {
    await response(viewer, site + path, 404, '');
  }
  assert.equal((await viewer(website)).status, 403);
  assert.equal((await writer(upload('2.0.0'), zip(second))).status, 200);
  assert.equal((await writer(website + '/deploy', deploy('2.0.0'))).status, 200);
  await get('', 'second');
  await response(viewer, site + 'unknown', 404, 'custom');
  await response(writer, location.href, 200, 'first');
  assert.equal((await writer(versions + '/1.0.0', { method: 'DELETE' })).status, 204);
  await response(writer, location.href, 404);
  assert.equal((await writer(upload('1.0.0'), zip(second))).status, 200);
  await response(writer, location.href, 404);
  const removed = await writer(website + '/undeploy', { method: 'POST' });
  assert.equal(removed.status, 200);
  assert.deepEqual(await removed.json(), { subdomains: [new URL(host).hostname] });
  await response(viewer, site, 404);
}
