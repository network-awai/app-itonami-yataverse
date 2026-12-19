import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createClient } from '@osdk/client';
import { createMediaFromReference } from '@osdk/client/internal';
import { buildOntologySnapshot } from '../../src/ontology.mts';
import { loopbackCar } from '../../src/osdk/loopback-car.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { generateToken } from '../../src/osdk/token.mts';

test('official OSDK reads mounted CAR media properties and separately granted Media Set items', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'osdk-media-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'reports.car');
  const id = 'ReportLab', key = 'report/2026', token = generateToken();
  const mediaSetRid = 'ri.mio.main.media-set.reports', mediaSetViewRid = 'ri.mio.main.view.public';
  const items = ['main', 'lab'].map((name, i) => ({
    mediaSetRid, mediaSetViewRids: [mediaSetViewRid], mediaItemRid: 'ri.mio.main.media-item.' + name,
    path: name + '.bin', mediaType: 'application/octet-stream', bytes: Uint8Array.of(0, 255, i),
  }));
  const ref = (index: number) => ({
    mimeType: items[index].mediaType, reference: { type: 'mediaSetViewItem',
      mediaSetViewItem: { mediaSetRid, mediaSetViewRid, mediaItemRid: items[index].mediaItemRid } },
  });
  const snapshot = buildOntologySnapshot({
    id, objectTypes: [{ id: 'Report', key: ['id'], attributes: { id: 'string', media: 'mediaReference' } }],
    connectors: [{ id: 'reports', objectType: 'Report' }],
    facts: [{ connectorId: 'reports', id: key, media: ref(0) }, { connectorId: 'reports', id: 'other', media: null }],
    branches: { lab: { modifies: [{ objectType: 'Report', primaryKey: key, properties: { media: ref(1) } }] } },
    mediaItems: items,
  });
  assert.ok('carBytes' in snapshot && snapshot.carBytes instanceof Uint8Array);
  writeFileSync(file, snapshot.carBytes);
  const open = (directMediaSetRids?: Set<string>) => startOsdkServer({
    ...loopbackCar(file, id, snapshot.basisCid), token, directMediaSetRids,
  });
  let server = await open();
  t.after(() => server.close());
  const rid = 'ri.ontology.yataverse.ontology.' + id;
  const sdk = (branch?: string) => createClient(server.url, rid, async () => token, { UNSTABLE_DO_NOT_USE_BRANCH: branch });
  const load = (branch?: string) => sdk(branch)({ type: 'object', apiName: 'Report' } as any).fetchOne(key) as Promise<any>;
  const get = (path: string, headers = {}) => fetch(new URL(path, server.url), {
    headers: { authorization: 'Bearer ' + token, ...headers },
  });
  const property = '/api/v2/ontologies/' + rid + '/objects/Report/report%2F2026/media/media/content';
  const item = '/api/v2/mediasets/' + mediaSetRid + '/items/' + items[0].mediaItemRid;
  const row = await load();
  assert.deepEqual(row.media.getMediaReference(), ref(0));
  const expected = { path: items[0].path, mediaType: items[0].mediaType, sizeBytes: 3 };
  assert.deepEqual(await row.media.fetchMetadata(), expected);
  assert.deepEqual(new Uint8Array(await (await row.media.fetchContents()).arrayBuffer()), items[0].bytes);
  const lab = await load('lab');
  assert.deepEqual(new Uint8Array(await (await lab.media.fetchContents()).arrayBuffer()), items[1].bytes);
  await assert.rejects(row.media.fetchFullMetadata(), { statusCode: 403 });
  assert.equal((await get(item)).status, 403);
  assert.equal((await get(property)).status, 400);
  assert.equal((await get(property.replace('report%2F2026', 'other') + '?preview=true')).status, 404);
  const part = await get(property + '?preview=true', { range: 'bytes=1-2' });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 1-2/3');
  assert.equal(part.headers.get('content-security-policy'), 'sandbox');
  assert.deepEqual(new Uint8Array(await part.arrayBuffer()), Uint8Array.of(255, 0));
  await server.close();
  server = await open(new Set([mediaSetRid]));
  const media = createMediaFromReference(sdk(), row.media.getMediaReference());
  assert.deepEqual(await media.fetchMetadata(), expected);
  assert.deepEqual(new Uint8Array(await (await media.fetchContents()).arrayBuffer()), items[0].bytes);
  assert.deepEqual(await (await load()).media.fetchFullMetadata(), {
    itemMetadata: { type: 'untyped', sizeBytes: 3, sizeBytesLong: '3' },
  });
  assert.equal((await get(item + '/content', { range: 'bytes=3-' })).status, 416);
  assert.equal((await get(item, { readtoken: 'invalid' })).status, 403);
  assert.equal((await get(item.replace('reports', 'private'))).status, 403);
  assert.equal((await get(item.replace('item.main', 'item.absent'))).status, 404);
  assert.equal((await get(item + '?branch=lab')).status, 400);
});
