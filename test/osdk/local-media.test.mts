import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createClient } from '@osdk/client';
import { createMediaFromReference } from '@osdk/client/internal';
import { transformAndWait } from '@osdk/api/unstable';
import { generateToken } from '../../src/osdk/token.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { deleteProbe } from './load.mts';

test('official OSDK loopback Media Set upload, lifecycle, transform and persisted results honor owner and scopes', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'osdk-local-media-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const token = generateToken(), uploadKey = randomBytes(32).toString('base64url'), transformKey = randomBytes(32).toString('base64url');
  const model = deleteProbe(), ontology = model.rid;
  const add = { type: 'action', apiName: 'add-picture' } as const;
  const type = { type: 'object', apiName: 'ProbeItem' } as const;
  model.objectTypes.ProbeItem.properties.media = { displayName: 'Picture', dataType: { type: 'mediaReference' } };
  model.actionTypes[add.apiName] = {
    apiName: add.apiName, displayName: 'Add picture', criteria: [], parameterOrdering: ['id', 'media'],
    parameters: { id: { dataType: { type: 'string' }, required: true }, media: { dataType: { type: 'mediaReference' }, required: true } },
    rules: [{ type: 'addObject', objectType: type.apiName, propertyValues: {
      itemId: { type: 'parameterId', parameterId: 'id' }, media: { type: 'parameterId', parameterId: 'media' },
    } }],
  };
  let clock = Date.now();
  const signing = { key: randomBytes(32).toString('base64url'), issuer: 'test-loopback' };
  const open = (clientId = 'writer', write = true, sign = false) => startOsdkServer({
    token, dataDir: directory, seed: false, models: [model],
    media: { ontologyRid: ontology, directory, subject: 'media-principal', clientId, uploadKey, transformKey,
      signing: sign ? signing : undefined,
      scopes: sign ? ['api:ontologies-read', 'api:mediasets-transform'] : write ? ['api:mediasets-read', 'api:mediasets-transform', 'api:ontologies-read', 'api:ontologies-write']
        : ['api:mediasets-read', 'api:ontologies-read'], now: () => new Date(clock) },
  });
  let server = await open();
  t.after(() => server.close());
  const log: string[] = [];
  let job = '';
  const sdk = () => createClient(server.url, ontology, async () => token, undefined, async (input, init) => {
    const req = new Request(input, init);
    const path = new URL(req.url).pathname;
    log.push(req.method + ' ' + path);
    const res = await fetch(req);
    if (path.endsWith('/transform') && res.ok) job = (await res.clone().json()).jobId;
    return res;
  });
  const png = Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAE0lEQVR4nGP4z8AARGAChv6DAQB1pAv148sEswAAAABJRU5ErkJggg==', 'base64'));
  const uploadPath = '/api/v2/mediasets/media/upload';
  const headers = { authorization: 'Bearer ' + token };
  const get = (path: string) => fetch(new URL(path, server.url), { headers });
  const upload = (filename: string, rid: string) => fetch(new URL(uploadPath + '?' + new URLSearchParams({ filename, mediaItemRid: rid }), server.url),
    { method: 'PUT', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: png });
  const link = (id: string, media: unknown, mode: string) => fetch(new URL('/api/v2/ontologies/' + ontology + '/actions/add-picture/apply', server.url),
    { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ parameters: { id, media }, options: { mode } }) });
  const pathOf = (ref: any) => {
    const { mediaSetRid, mediaItemRid } = ref.reference.mediaSetViewItem;
    return '/api/v2/mediasets/' + mediaSetRid + '/items/' + mediaItemRid;
  };
  const rid = 'ri.mio.main.media-item.' + randomUUID();
  assert.equal((await upload('../bad.png', rid)).status, 400);
  const pending = await (await upload('pending.png', rid)).json();
  assert.equal((await upload('again.png', rid)).status, 409);
  const pendingPath = pathOf(pending) + '/content';
  assert.equal((await get(pendingPath)).status, 200);
  assert.equal((await link('validated', pending, 'VALIDATE_ONLY')).status, 200);
  await server.close();
  server = await open('alternate');
  assert.equal((await get(pendingPath)).status, 404);
  assert.equal((await link('cross-client', pending, 'VALIDATE_AND_EXECUTE')).status, 404);
  await server.close();
  server = await open();
  await (sdk()(add) as any).applyAction({ id: 'committed', media: { fileName: 'photos/表紙.png', data: new Blob([png]) } });
  assert.ok(log.includes('PUT ' + uploadPath));
  const picture = async () => (await (sdk()(type) as any).fetchOne('committed')).media;
  const media = await picture();
  const ref = media.getMediaReference();
  assert.equal((await media.fetchMetadata()).path, 'photos/表紙.png');
  clock += 3_600_001;
  assert.equal((await get(pendingPath)).status, 404);
  assert.equal((await link('expired', pending, 'VALIDATE_AND_EXECUTE')).status, 404);
  assert.deepEqual(new Uint8Array(await (await media.fetchContents()).arrayBuffer()), png);
  const transform = async () => {
    const client = sdk();
    return client(transformAndWait).transformAndWait({ media: createMediaFromReference(client, ref),
      transformation: { $image: { $encoding: 'png', $operations: [{ $resize: { $width: 2, $height: 3 } }] } } });
  };
  const output = Buffer.from(await (await transform()).arrayBuffer());
  assert.equal(output.readUInt32BE(16), 2);
  assert.equal(output.readUInt32BE(20), 3);
  assert.ok(job);
  const status = pathOf(ref) + '/transformationJobs/' + job;
  assert.ok(log.includes('POST ' + pathOf(ref) + '/transform'));
  assert.ok(log.includes('GET ' + status + '/result'));
  await server.close();
  const db = readFileSync(join(directory, 'osdk-envelopes', 'sealed.sqlite'));
  assert.ok(!db.includes(png) && !db.includes('media-principal') && !db.includes('pending.png'));
  server = await open();
  assert.deepEqual(await (await get(status + '?preview=true')).json(), { jobId: job, status: 'SUCCESSFUL' });
  assert.deepEqual(Buffer.from(await (await get(status + '/result?preview=true')).arrayBuffer()), output);
  assert.deepEqual(new Uint8Array(await (await (await picture()).fetchContents()).arrayBuffer()), png);
  await server.close();
  server = await open('alternate');
  assert.equal((await get(status + '?preview=true')).status, 404);
  await server.close();
  server = await open('writer', false);
  assert.equal((await upload('denied.png', rid)).status, 403);
  await assert.rejects(transform(), { statusCode: 403, errorName: 'TransformMediaItemPermissionDenied' });
  assert.equal((await get(status + '/result?preview=true')).status, 403);
  await server.close();
  server = await open('writer', false, true);
  const signed = (await picture()).getMediaReference();
  const readToken = signed.reference.mediaSetViewItem.token;
  assert.equal(readToken.split('.').length, 5);
  const content = pathOf(ref) + '/content';
  const use = (path = content, value = readToken) =>
    fetch(new URL(path, server.url), { headers: { ...headers, ReadToken: value } });
  assert.equal((await get(content)).status, 403);
  assert.equal((await use(pendingPath)).status, 403);
  assert.equal((await use(content, readToken + '.bad')).status, 403);
  const limited = sdk();
  const scoped = createMediaFromReference(limited, signed);
  assert.deepEqual(new Uint8Array(await (await scoped.fetchContents()).arrayBuffer()), png);
  const converted = await limited(transformAndWait).transformAndWait({
    media: scoped, transformation: { $image: { $encoding: 'png', $operations: [{ $resize: { $width: 2 } }] } },
  });
  assert.equal(Buffer.from(await converted.arrayBuffer()).readUInt32BE(16), 2);
  assert.equal((await get(pathOf(ref) + '/transformationJobs/' + job + '/result?preview=true')).status, 404);
  await server.close();
  server = await open('other', false, true);
  assert.equal((await use()).status, 403);
  await server.close();
  server = await open('writer', false, true);
  assert.equal((await use()).status, 200);
  clock += 300_001;
  assert.equal((await use()).status, 403);
  const renewed = (await picture()).getMediaReference().reference.mediaSetViewItem.token;
  assert.equal((await use(content, renewed)).status, 200);
  await server.close();
  server = await open();
  const remove = new URL('/api/v2/ontologies/' + ontology + '/actions/delete-probe-item/apply', server.url);
  const deleted = await fetch(remove, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ parameters: { objectToDeleteParameter: 'committed' } }) });
  assert.equal(deleted.status, 200);
  await server.close();
  server = await open('writer', false, true);
  assert.equal((await use(content, renewed)).status, 403);
});
