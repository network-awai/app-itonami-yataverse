import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { widget, releases } from './developer-releases-fixture.mts';
import type { Client } from './website-versions-fixture.mts';

export const repository = 'ri.stemma.main.repository.authorized';
export const registration = { widgetSetRid: widget, managed: true, repositoryRids: [repository], releases: [] };
export const publish = (rid: string, version = '1.0.0', branch = '') =>
  '/api/v2/widgets/repositories/' + rid + '/publish?preview=true&repositoryVersion=' + version
    + (branch ? '&branch=' + encodeURIComponent(branch) : '');

export function upload(rid = widget, version = '1.0.0', file = 'entry.js') {
  const definition = {
    id: 'probe', name: 'Probe', type: 'workshopWidgetV1', parameters: {}, events: {},
    entrypointJs: [{ path: file, type: 'module' }],
  };
  const value = { manifestVersion: '1.0.0', widgetSet: { rid, version, widgets: { probe: definition } } };
  return {
    method: 'POST', headers: { 'content-type': 'application/octet-stream' },
    body: zipSync({ '.palantir/widgets.config.json': strToU8(JSON.stringify(value)), 'entry.js': new Uint8Array() }),
  };
}

export async function exerciseWidgets(call: Client, other: Client) {
  const direct = publish(widget);
  const external = publish(repository, '2.0.0', 'feature/two');
  const deny = async (path: string, init: RequestInit, expected: number) =>
    assert.equal((await call(path, init)).status, expected, path);
  await deny(publish(repository + '-other'), upload(), 403);
  await deny(direct, upload(widget + '-other'), 403);
  await deny(direct, upload(widget, '1.0.1'), 400);
  await deny(direct, upload(widget, '1.0.0', 'missing.js'), 400);
  await deny(direct + '&branch=main&branch=next', upload(), 400);
  await deny(direct + '&pageSize=2', upload(), 400);
  await deny(direct, { ...upload(), body: zipSync({ 'entry.js': new Uint8Array() }) }, 400);
  assert.deepEqual(await (await call(releases)).json(), { data: [] });
  const pair = await Promise.all([call(direct, upload()), other(direct, upload())]);
  assert.deepEqual(pair.map(r => r.status).sort(), [200, 409]);
  const record = (version: string, repositoryRid: string) => ({
    widgetSetRid: widget, version, locator: { repositoryRid, repositoryVersion: version },
  });
  const created = pair.find(r => r.status === 200);
  assert.ok(created);
  assert.deepEqual(await created.json(), record('1.0.0', widget));
  const published = await call(external, upload(widget, '2.0.0'));
  assert.equal(published.status, 200);
  assert.deepEqual(await published.json(), record('2.0.0', repository));
  assert.deepEqual(await (await other(releases + '?preview=true')).json(), { data: [record('1.0.0', widget)] });
  assert.deepEqual(await (await other(releases + '?branch=feature%2Ftwo')).json(), { data: [record('2.0.0', repository)] });
  assert.deepEqual(await (await call(releases + '/2.0.0')).json(), record('2.0.0', repository));
  await deny(releases + '/2.0.0?branch=main', { method: 'DELETE' }, 400);
  await deny(releases + '/3.0.0', { method: 'DELETE' }, 404);
}

export async function widgetRestart(call: Client) {
  assert.equal((await call(releases + '/2.0.0')).status, 200);
  assert.equal((await call(releases + '/2.0.0?preview=true', { method: 'DELETE' })).status, 204);
  assert.equal((await call(releases + '/2.0.0')).status, 404);
  assert.deepEqual(await (await call(releases + '?branch=feature%2Ftwo')).json(), { data: [] });
  assert.equal((await call(releases + '/1.0.0')).status, 200);
}
