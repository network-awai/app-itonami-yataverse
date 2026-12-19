import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { app, website } from './developer-releases-fixture.mts';

export const managed = { applicationRid: app, subdomains: ['site.example.com'], versions: [], managed: true };
export const versions = website + '/versions';
export const archive = zipSync({ 'index.html': strToU8('<title>release</title>') });
export const upload = (version: string) => versions + '/upload?preview=true&version=' + encodeURIComponent(version);
export const zip = (bytes = archive) => ({
  method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: bytes,
});
export const deploy = (version: string) => ({
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version }),
});
export type Client = (path: string, init?: RequestInit) => Promise<Response>;

export async function exerciseWebsite(call: Client, other: Client) {
  const bad = async (path: string, init: RequestInit, status: number, name: string, parameters?: object) => {
    const response = await call(path, init);
    assert.equal(response.status, status, path);
    const failure = await response.json();
    assert.equal(failure.errorName, name);
    if (parameters) assert.deepEqual(failure.parameters, parameters);
  };
  assert.deepEqual(await (await call(versions)).json(), { data: [] });
  await bad(upload('invalid'), zip(), 400, 'InvalidVersion', { version: 'invalid' });
  await bad(upload('1.0.0'), zip(new Uint8Array([1, 2])), 400, 'InvalidWebsiteArchive');
  await bad(upload('1.0.0'), zip(zipSync({ '../outside': strToU8('bad') })), 400, 'InvalidWebsiteArchive');
  const corrupt = zipSync({ 'index.html': strToU8('broken') }, { level: 0 });
  corrupt[30 + 'index.html'.length] ^= 1;
  await bad(upload('1.0.0'), zip(corrupt), 400, 'InvalidWebsiteArchive');
  await bad(upload('1.0.0') + '&version=2.0.0', zip(), 400, 'InvalidQueryParameter');
  await bad(upload('1.0.0'), deploy('1.0.0'), 400, 'InvalidContentType');
  await bad(website + '/deploy', deploy('1.0.0'), 404, 'VersionNotFound');
  const entry = strToU8('x');
  const files = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => ['dist/f' + i, entry]));
  const directory = { 'dist/': new Uint8Array() };
  const overCount = zipSync({ ...directory, ...files, 'dist/one-more': entry }, { level: 0 });
  const maxFile = 20 * 1024 * 1024;
  const oversize = zipSync({ 'big.txt': new Uint8Array(maxFile + 1) });
  const check = async (bytes: Uint8Array, errorName: string, parameters: Record<string, unknown>) => {
    const response = await call(upload('3.0.0'), zip(bytes));
    assert.equal(response.status, 400, errorName);
    const error = await response.json();
    assert.equal(error.errorName, errorName);
    assert.deepEqual(error.parameters, parameters);
  };
  await check(overCount, 'FileCountLimitExceeded', { fileCountLimit: 1000 });
  await check(oversize, 'FileSizeLimitExceeded', {
    currentFilePath: 'big.txt', currentFileSizeBytes: maxFile + 1, fileSizeBytesLimit: maxFile,
  });
  assert.deepEqual(await (await call(versions)).json(), { data: [] });
  const exact = zipSync({ ...directory, ...files, 'dist/f0': new Uint8Array(maxFile) });
  const response = await call(upload('3.0.0'), zip(exact));
  assert.equal(response.status, 200);
  assert.equal((await call(versions + '/3.0.0', { method: 'DELETE' })).status, 204);
  const snapshot = versions + '/uploadSnapshot?preview=true&version=1.0.0&snapshotIdentifier=review';
  assert.deepEqual(await (await call(snapshot, zip())).json(), { version: '1.0.0' });
  assert.deepEqual(await (await other(versions)).json(), { data: [] });
  await bad(website + '/deploy', deploy('1.0.0'), 404, 'VersionNotFound');
  const pair = await Promise.all([call(upload('1.0.0'), zip()), other(upload('1.0.0'), zip())]);
  assert.deepEqual(pair.map(response => response.status).sort(), [200, 409]);
  for (const response of pair) {
    const value = await response.json();
    if (response.ok) assert.deepEqual(value, { version: '1.0.0' });
    else {
      assert.equal(value.errorName, 'VersionAlreadyExists');
      assert.deepEqual(value.parameters, { version: '1.0.0' });
    }
  }
  const deployed = { subdomains: managed.subdomains, deployedVersion: '1.0.0' };
  assert.deepEqual(await (await call(website + '/deploy?preview=true', deploy('1.0.0'))).json(), deployed);
  await bad(versions + '/1.0.0?preview=true', { method: 'DELETE' }, 409, 'CannotDeleteDeployedVersion', { version: '1.0.0' });
  await bad(website + '/deploy', deploy('2.0.0'), 404, 'VersionNotFound');
  await bad(website + '/undeploy', deploy('1.0.0'), 400, 'InvalidRequestBody');
  assert.deepEqual(await (await other(website)).json(), deployed);
  const concurrent = await Promise.all([call(upload('1.1.0'), zip()), other(upload('1.2.0+build'), zip())]);
  for (const result of concurrent) assert.equal(result.status, 200);
  assert.deepEqual(await (await call(versions + '/1.2.0%2Bbuild')).json(), { version: '1.2.0+build' });
  const page = await (await call(versions + '?pageSize=1')).json();
  assert.ok(page.nextPageToken);
  assert.equal((await other(versions + '/1.2.0%2Bbuild', { method: 'DELETE' })).status, 204);
  await bad(versions + '?pageToken=' + page.nextPageToken, {}, 400, 'InvalidPageToken');
}

export async function afterRestart(call: Client) {
  assert.deepEqual(await (await call(website)).json(), { subdomains: managed.subdomains, deployedVersion: '1.0.0' });
  assert.deepEqual(await (await call(versions)).json(), { data: [{ version: '1.0.0' }, { version: '1.1.0' }] });
  const removed = await call(website + '/undeploy?preview=true', { method: 'POST' });
  assert.equal(removed.status, 200);
  assert.deepEqual(await removed.json(), { subdomains: managed.subdomains });
  assert.deepEqual(await (await call(website)).json(), { subdomains: managed.subdomains });
  assert.equal((await call(versions + '/1.0.0', { method: 'DELETE' })).status, 204);
  const missing = await call(versions + '/1.0.0');
  assert.equal(missing.status, 404);
  assert.deepEqual((await missing.json()).parameters, { thirdPartyApplicationRid: app, versionVersion: '1.0.0' });
  assert.deepEqual(await (await call(versions)).json(), { data: [{ version: '1.1.0' }] });
}
