import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { readPublishedSdk } from '../../src/osdk/sdk-packages.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { checkPublication, packagePath, publication, versionPath } from '../foundry/sdk-package-fixture.mts';
import { deleteProbe } from './load.mts';

test('standalone SDK resolution returns one registered npm version on the authenticated full server', async t => {
  const model = deleteProbe();
  const token = randomBytes(32).toString('base64url');
  const options = { models: [model], token, seed: false };
  const auth = { headers: { authorization: 'Bearer ' + token } };
  const pkg = publication(model.rid, 'ri.ontology.yataverse.object-type.delete-probe.ProbeItem');
  const server = await startOsdkServer({ ...options, sdkPackages: [pkg] });
  t.after(() => server.close());
  const read = (path: string, method = 'GET') => fetch(new URL(path, server.url), { ...auth, method });
  const metadata = await (await read('/api/v2/ontologies/' + model.rid + '/fullMetadata')).json();
  await checkPublication(read, model.rid, metadata.objectTypes.ProbeItem.objectType.rid);
  assert.equal((await read(packagePath + '-missing')).status, 404);
  for (const path of [packagePath, versionPath]) {
    assert.equal((await fetch(new URL(path, server.url))).status, 401);
  }
  const resident = await startOsdkServer({ ...options, profile: 'resident', sdkPackages: [pkg] });
  t.after(() => resident.close());
  assert.equal((await fetch(new URL(packagePath, resident.url), auth)).status, 404);
  for (const sdkPackages of [
    [pkg, pkg], [pkg, { ...pkg, rid: pkg.rid + '-alias' }],
    [{ ...pkg, versions: [...pkg.versions, pkg.versions[0]] }],
    [{ ...pkg, versions: [{ ...pkg.versions[0], version: '2.01.0' }] }],
    [publication(model.rid + '-other', 'ri.example.object.item')],
  ]) {
    await assert.rejects(startOsdkServer({ ...options, sdkPackages }), { errorName: 'SdkCatalogUnavailable' });
  }
});

test('standalone SDK worker catalog checks the current grant and validates registration before serving', () => {
  const model = deleteProbe();
  const pkg = publication(model.rid, 'ri.example.object.item');
  const caller = { issuer: 'issuer', subject: 'user', clientId: 'sdk' };
  const registration = { packages: [pkg], readers: [{ ...caller, packageRids: [pkg.rid] }] };
  const lookup = (config: string | undefined, who = caller) =>
    readPublishedSdk({ packageRid: pkg.rid }, config, model.rid, who);
  const raw = JSON.stringify(registration);
  assert.equal(lookup(raw).packageName, pkg.packageName);
  assert.throws(() => lookup(raw, { ...caller, issuer: 'other' }), { status: 403 });
  assert.throws(() => lookup(JSON.stringify({ ...registration, readers: [] })), { status: 403 });
  assert.throws(() => lookup(undefined), { status: 404 });
  assert.throws(() => lookup('{'), { status: 503 });
  assert.throws(() => lookup(JSON.stringify({ ...registration, packages: [publication(model.rid + '-other', 'ri.example.object.item')] })),
    { status: 503 });
});
