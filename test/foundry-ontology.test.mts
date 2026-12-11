import assert from 'node:assert/strict';
import test from 'node:test';
import { startGateway } from './foundry/loopback.mts';
import manifest from '../src/fixtures/device-app-v0.1/manifest-v0.1.json' with { type: 'json' };

const root = '/api/v2/ontologies';
const base = `${root}/device-app-v0.1-initial`;
const device = 'example.invalid:device-001';
const installation = manifest.cases[0].expected.ok[0];
const { installationId, appId, releaseCid } = installation;
const key = encodeURIComponent(installationId);

test('Foundry v2 seven GET operations run over HTTP through the Worker', async (t) => {
  const gateway = await startGateway();
  t.after(gateway.close);
  const get = async (path, status = 200, init) => {
    const response = await fetch(gateway.origin + path, init);
    assert.equal(response.status, status, path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  };
  const list = await get(root);
  assert.deepEqual(list.data.map(({ apiName }) => apiName), ['device-app-v0.1-initial', 'device-app-v0.1-updated']);
  assert.deepEqual(await get(base), list.data[0]);
  assert.deepEqual(await get(`${root}/${list.data[0].rid}`), list.data[0]);
  const types = await get(`${base}/objectTypes?pageSize=2`);
  const lastTypes = await get(`${base}/objectTypes?pageSize=2&pageToken=${types.nextPageToken}`);
  assert.deepEqual([...types.data, ...lastTypes.data].map((type) => [type.apiName, type.primaryKey]),
    [['device', 'deviceId'], ['installation', 'installationId'], ['appRelease', 'releaseCid'], ['app', 'appId']]);
  assert.equal(lastTypes.nextPageToken, undefined);
  const type = await get(`${base}/objectTypes/installation`);
  assert.deepEqual(type, types.data[1]);
  assert.equal(type.properties.installationId.dataType.type, 'string');

  const devices = `${base}/objects/device`;
  const selected = `${devices}?select=label&pageSize=1`;
  const first = await get(selected);
  assert.deepEqual(await get(`${selected}&snapshot=true`), first);
  assert.equal(first.totalCount, '2');
  assert.deepEqual(Object.keys(first.data[0]).sort(), ['__apiName', '__primaryKey', '__rid', 'label']);
  const last = await get(`${selected}&pageToken=${first.nextPageToken}`);
  assert.notEqual(last.data[0].__primaryKey, first.data[0].__primaryKey);
  assert.equal(last.nextPageToken, undefined);
  await get(`${devices}?select=deviceId&pageSize=1&pageToken=${first.nextPageToken}`, 400);
  await get(`${selected}&pageToken=${first.nextPageToken}x`, 400);
  await get(`${devices}?pageSize=0`, 400);
  await get(`${devices}?select=missing`, 400);
  await get(`${devices}?branch=main`, 400);
  await get(`${devices}/missing`, 404);
  await get(devices, 405, { method: 'POST' });
  const direct = await get(`${base}/objects/installation/${key}?select=appId,scopeId&select=releaseCid`);
  assert.deepEqual(Object.keys(direct).sort(), ['__apiName', '__primaryKey', '__rid', 'appId', 'releaseCid', 'scopeId']);
  assert.equal(direct.__primaryKey, installationId);

  for (const [source, link, expected] of [
    [`device/${encodeURIComponent(device)}`, 'hasInstallation', installationId],
    [`installation/${key}`, 'device', device],
    [`installation/${key}`, 'usesRelease', releaseCid],
    [`appRelease/${releaseCid}`, 'installations', installationId],
    [`appRelease/${releaseCid}`, 'releaseOf', appId],
    [`app/${appId}`, 'releases', releaseCid],
  ]) {
    let query = `${base}/objects/${source}/links/${link}?pageSize=1&snapshot=true`;
    const keys = [];
    const start = query;
    while (query) {
      const page = await get(query);
      keys.push(...page.data.map((row) => row.__primaryKey));
      query = page.nextPageToken ? `${start}&pageToken=${page.nextPageToken}` : null;
    }
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(keys.includes(expected), link);
  }
  await get(`${base}/objects/installation/${key}/links/releases`, 404);
  await get(`${devices}/${encodeURIComponent(device)}/links/hasInstallation?snapshot=invalid`, 400);
  assert.deepEqual((await get(`${devices}/example.invalid%3Adevice-002/links/hasInstallation`)).data, []);
});

test('Foundry v2 rechecks Worker CID denial on direct, linked and continued reads', async (t) => {
  const env = {};
  const gateway = await startGateway(env);
  t.after(gateway.close);
  const get = (path) => fetch(gateway.origin + path);
  const link = `${base}/objects/device/${encodeURIComponent(device)}/links/hasInstallation?pageSize=1`;
  const { nextPageToken } = await (await get(link)).json();
  assert.ok(nextPageToken);

  env.READ_DENY_CIDS = releaseCid;
  for (const path of [base, `${base}/objects/installation/${key}`, link, `${link}&pageToken=${nextPageToken}`]) {
    const response = await get(path);
    assert.equal(response.status, 451);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    await response.arrayBuffer();
  }
  const list = await (await get(root)).json();
  assert.ok(!list.data.some(({ apiName }) => apiName === 'device-app-v0.1-initial'));
  env.READ_DENY_CIDS = 'invalid-cid';
  for (const path of [root, `${base}/objects/installation/${key}`, link, `${link}&pageToken=${nextPageToken}`]) {
    const response = await get(path);
    assert.equal(response.status, 503);
    await response.arrayBuffer();
  }
});
