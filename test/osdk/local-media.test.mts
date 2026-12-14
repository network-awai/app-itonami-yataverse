import test from 'node:test';
import { directClients, MediaSets, readOriginal } from '../foundry/direct-client-versions.mts';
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

async function mediaServer(t: import('node:test').TestContext, create = createClient, execute?: import('../../src/osdk/server.mts').StagedAction['execute'],
  propertyBackings?: import('../../src/osdk/local-media.mts').LocalMedia['propertyBackings'],
  setCatalog?: import('../../src/osdk/local-media.mts').LocalMedia['setCatalog'],
  mediaItems?: import('../../src/osdk/media-read.mts').MediaRecords,
  federatedStore?: import('../../src/osdk/local-media.mts').LocalMedia['federatedStore']) {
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
  if (execute) model.actionTypes['stage-picture'] = {
    apiName: 'stage-picture', displayName: 'Stage picture', criteria: [], parameterOrdering: [], parameters: {}, rules: [],
  };
  let clock = Date.now();
  const signing = { key: randomBytes(32).toString('base64url'), issuer: 'test-loopback' };
  const open = (clientId = 'writer', write = true, sign = false) => startOsdkServer({
    token, dataDir: directory, seed: false, models: [model],
    mediaItems, directMediaSetRids: mediaItems && new Set([...mediaItems.values()].map(item => item.mediaSetRid)),
    stagedActions: execute && [{ ontology, actionType: 'stage-picture', editObjectTypes: ['ProbeItem'], invokeActions: [add.apiName], execute }],
    media: { ontologyRid: ontology, directory, subject: 'media-principal', clientId, uploadKey, transformKey, propertyBackings, setCatalog, federatedStore,
      signing: sign ? signing : undefined,
      scopes: sign ? ['api:ontologies-read', 'api:mediasets-transform'] : write ? ['api:mediasets-write', 'api:mediasets-read', 'api:mediasets-transform', 'api:ontologies-read', 'api:ontologies-write']
        : ['api:mediasets-read', 'api:ontologies-read'], now: () => new Date(clock) },
  });
  let server = await open();
  t.after(() => server.close());
  const log: string[] = [];
  let job = '';
  const sdk = () => create(server.url, ontology, async () => token, undefined, async (input, init) => {
    const req = new Request(input, init);
    const path = new URL(req.url).pathname;
    log.push(req.method + ' ' + path);
    const res = await fetch(req);
    if (path.endsWith('/transform') && res.ok) job = (await res.clone().json()).jobId;
    return res;
  });
  return {
    directory, type, add, log, sdk, token, ontology, open, uploadKey,
    get clock() { return clock; }, set clock(value: number) { clock = value; },
    get job() { return job; },
    get server() { return server; }, set server(value) { server = value; },
  };
}

test('property path publication handles rejected writes, lost acknowledgements and later publishers', async t => {
  const { localSealedBucket } = await import('../../src/osdk/local-sealed-bucket.mts');
  const { sealedR2 } = await import('../../src/osdk/foundry-r2-envelope.mts');
  const { workerMediaUploads } = await import('../../worker/src/foundry-media-uploads.mts');
  const directory = mkdtempSync(join(tmpdir(), 'osdk-path-fault-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const db = localSealedBucket(directory);
  const key = randomBytes(32).toString('base64url');
  const reader = { ontologyRid: deleteProbe().rid, subject: 'a', clientId: 'app' };
  const scope = reader.ontologyRid.split('.').at(-1);
  const records = sealedR2<Record<string, unknown>>(db, key, {
    prefix: 'media/properties/' + scope + '/', type: 'yataverse-media-property-v1', limit: 12 * 1024 * 1024,
    unavailable: 'MediaUploadStorageUnavailable', tooLarge: 'MediaUploadTooLarge',
  });
  const backing = { objectType: 'ProbeItem', property: 'media', branch: 'main',
    mediaSetRid: 'ri.mio.main.media-set.photos', mediaSetViewRid: 'ri.mio.main.view.photos' };
  const ids: string[] = [];
  let fault = '', retries = 0;
  const bucket = {
    async get(name: string) {
      if (name.includes('/paths/') && fault === 'read') throw new Error('index offline');
      return db.get(name);
    },
    async put(...args: Parameters<typeof db.put>) {
      const [name] = args;
      if (name.includes('/properties/') && 'etagDoesNotMatch' in args[2].onlyIf) ids.push(name.split('/').at(-1)!);
      if (!name.includes('/paths/')) return db.put(...args);
      if (fault === 'reject') { retries++; return null; }
      const saved = await db.put(...args);
      if (fault === 'replace') {
        fault = '';
        await upload(5);
        throw new Error('superseded before acknowledgement');
      }
      if (fault === 'lost') throw new Error('lost acknowledgement');
      return saved;
    },
  };
  const uploads = workerMediaUploads(bucket, key, reader, () => new Date(), undefined, [backing]);
  const lookup = () => uploads.lookup(backing.mediaSetRid, backing.mediaSetViewRid, 'main', 'file.bin');
  async function upload(byte: number) {
    const request = new Request('https://example.invalid/?mediaItemPath=file.bin', {
      method: 'POST', headers: { 'content-type': 'application/octet-stream' },
    });
    return uploads.upload(new URL(request.url), request, async () => new Uint8Array([byte]), async () => {}, backing);
  }
  await upload(1);
  for (fault of ['reject', 'read']) {
    await assert.rejects(upload(2), { errorName: 'MediaUploadStorageUnavailable' });
    fault = '';
    assert.equal(await lookup(), ids[0]);
    assert.deepEqual((await records.get(ids.at(-1)!))?.value, { expired: true });
  }
  assert.equal(retries, 4);
  fault = 'lost';
  const saved = await upload(3);
  assert.equal(await lookup(), saved.reference.mediaSetViewItem.mediaItemRid);
  fault = 'replace';
  await assert.rejects(upload(4), { errorName: 'MediaUploadStorageUnavailable' });
  assert.equal(await lookup(), ids.at(-1));
  assert.deepEqual((await uploads.get(backing.mediaSetRid, ids.at(-2)!))?.bytes, new Uint8Array([4]));
  assert.deepEqual((await uploads.get(backing.mediaSetRid, ids.at(-1)!))?.bytes, new Uint8Array([5]));
  assert.deepEqual((await uploads.get(backing.mediaSetRid, ids[0]))?.bytes, new Uint8Array([1]));
});

test('Media Set manifest faults preserve complete batches and allow interrupted aborts to resume', async t => {
  const { localSealedBucket } = await import('../../src/osdk/local-sealed-bucket.mts');
  const { sealedR2 } = await import('../../src/osdk/foundry-r2-envelope.mts');
  const { mediaSetWriteRoute } = await import('../../src/osdk/media-catalog.mts');
  const { workerMediaUploads } = await import('../../worker/src/foundry-media-uploads.mts');
  const directory = mkdtempSync(join(tmpdir(), 'osdk-batch-fault-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const db = localSealedBucket(directory), key = randomBytes(32).toString('base64url');
  const reader = { ontologyRid: deleteProbe().rid, subject: 'sam', clientId: 'media-app' };
  const files = sealedR2<Record<string, unknown>>(db, key, {
    prefix: 'media/properties/' + reader.ontologyRid.split('.').at(-1) + '/', type: 'yataverse-media-property-v1',
    limit: 12 * 1024 * 1024, unavailable: 'MediaUploadStorageUnavailable', tooLarge: 'MediaUploadTooLarge',
  });
  let mode = '', refusals = 0, erasures = 0;
  const bucket = {
    get: db.get,
    async put(...args: Parameters<typeof db.put>) {
      const [name, , condition] = args;
      const payload = name.includes('/properties/');
      const manifest = name.includes('/set-manifests/');
      if (mode === 'deny' && manifest) { refusals++; return null; }
      if (mode === 'stop' && payload && 'etagMatches' in condition.onlyIf && ++erasures === 2) {
        throw new Error('interrupted erase');
      }
      const stored = await db.put(...args);
      if ((mode === 'lost-file' && payload) || (mode === 'lost-index' && manifest)) {
        mode = '';
        throw new Error('reply lost');
      }
      return stored;
    },
  };
  const set = 'ri.mio.main.media-set.files', viewRid = 'ri.mio.main.view.files';
  const connect = () => workerMediaUploads(bucket, key, reader, () => new Date(), undefined, [], [{
    rid: set, mediaSchema: 'MULTIMODAL', defaultBranchName: 'main', transactionPolicy: { type: 'batchTransactions' },
    writable: true, pathsRequired: true, branches: [{ name: 'main', rid: 'ri.mio.main.branch.files', viewRid }],
  }]);
  const request = (suffix: string, params: Record<string, string> = {}) => {
    const url = new URL('https://example.invalid/api/v2/mediasets/' + set + '/' + suffix);
    url.search = new URLSearchParams({ preview: 'true', ...params }).toString();
    const input = new Request(url, { method: 'POST', headers: { 'content-type': 'application/octet-stream' } });
    return connect().writeSet(mediaSetWriteRoute(url.pathname)!, url, input, async () => new Uint8Array([1, 2]), async () => {});
  };
  const begin = async () => await (await request('transactions')).json() as string;
  const put = (transactionId: string, mediaItemPath: string, mediaItemRid: string) =>
    request('items', { transactionId, mediaItemPath, mediaItemRid });
  const finish = (tx: string, action: 'abort' | 'commit') => request('transactions/' + tx + '/' + action);
  const file = () => 'ri.mio.main.media-item.' + randomUUID();
  const lookup = (path: string) => connect().lookup(set, viewRid, 'main', path);
  const erased = async (id: string) => assert.deepEqual((await files.get(id))?.value, { expired: true });
  const first = await begin(), rejected = file(), a = file(), b = file();
  mode = 'deny';
  await assert.rejects(put(first, 'a', rejected), { status: 503 });
  assert.equal(refusals, 8);
  await erased(rejected);
  mode = 'lost-file';
  await put(first, 'a', a);
  mode = 'lost-index';
  await put(first, 'b', b);
  mode = 'deny';
  await assert.rejects(finish(first, 'commit'), { status: 503 });
  for (const name of ['a', 'b']) assert.equal(await lookup(name), undefined);
  mode = 'lost-index';
  assert.equal((await finish(first, 'commit')).status, 204);
  assert.equal(await lookup('a'), a);
  assert.equal(await lookup('b'), b);
  const second = await begin(), c = file(), d = file();
  await put(second, 'a', c);
  await put(second, 'b', d);
  mode = 'stop';
  await assert.rejects(finish(second, 'abort'), { status: 503 });
  await erased(c);
  assert.ok((await files.get(d))?.value.data);
  await assert.rejects(finish(second, 'commit'), { status: 404 });
  await assert.rejects(put(second, 'x', file()), { status: 404 });
  await assert.rejects(begin(), { status: 409 });
  mode = '';
  assert.equal((await finish(second, 'abort')).status, 204);
  await erased(c);
  await erased(d);
  assert.equal(await lookup('a'), a);
  assert.equal(await lookup('b'), b);
  const competing = await Promise.allSettled([begin(), begin()]);
  const winner = competing.filter(result => result.status === 'fulfilled');
  assert.equal(winner.length, 1);
  const last = winner[0].value;
  const finalItem = file();
  await put(last, 'a', finalItem);
  const [commit, abort] = await Promise.allSettled([finish(last, 'commit'), finish(last, 'abort')]);
  assert.notEqual(commit.status, abort.status);
  assert.equal(await lookup('a'), commit.status === 'fulfilled' ? finalItem : a);
  if (abort.status === 'fulfilled') await erased(finalItem);
  else assert.deepEqual((await connect().get(set, finalItem))?.bytes, new Uint8Array([1, 2]));
});

test('official MediaSets.register revalidates concurrent additions and fences reads racing a clear', { timeout: 20000 }, async t => {
  const set = 'ri.mio.main.media-set.race';
  const branch = { name: 'main', rid: 'ri.mio.main.branch.race', viewRid: 'ri.mio.main.view.race' };
  const grants: { ontologyRid: string; subject: string; clientId: string }[] = [];
  const catalog = { rid: set, mediaSchema: 'IMAGERY', pathsRequired: true, writable: true,
    federation: { prefix: 'tenant', grants }, transactionPolicy: { type: 'batchTransactions' },
    defaultBranchName: 'main', branches: [branch] } as const;
  const png = Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAE0lEQVR4nGP4z8AARGAChv6DAQB1pAv148sEswAAAABJRU5ErkJggg==', 'base64'));
  const files = new Map([['tenant/a.png', png], ['tenant/b.png', png]]);
  let pause: (() => Promise<void>) | undefined;
  const holdOneRead = () => {
    const arrival = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
    pause = async () => { pause = undefined; arrival.resolve(); await resume.promise; };
    return { started: arrival.promise, release: () => resume.resolve() };
  };
  const fixture = await mediaServer(t, directClients[0].createClient, undefined, undefined, [catalog], undefined, {
    async get(key) {
      const bytes = files.get(key);
      if (!bytes) return null;
      if (pause) await pause();
      return { size: bytes.length, body: new Blob([bytes]).stream() };
    },
  });
  grants.push({ ontologyRid: fixture.ontology, subject: 'media-principal', clientId: 'writer' });
  const { sdk } = fixture;
  const preview = { preview: true };
  const create = () => MediaSets.create(sdk(), set, preview);
  const commit = (tx: string) => MediaSets.commit(sdk(), set, tx, preview);
  const find = (mediaItemPath: string) => MediaSets.getRidByPath(sdk(), set, { ...preview, mediaItemPath });
  const tx = await create();
  const put = (name: string) => MediaSets.register(sdk(), set, { physicalItemName: name, mediaItemPath: name },
    { ...preview, transactionId: tx });
  const first = await put('a.png');
  const blocked = holdOneRead();
  const publication = assert.rejects(commit(tx), { statusCode: 404 });
  await blocked.started;
  try {
    await put('b.png');
    files.delete('tenant/b.png');
  } finally { blocked.release(); }
  await publication;
  assert.deepEqual(await find('a.png'), {});
  assert.deepEqual(await find('b.png'), {});
  files.set('tenant/b.png', png);
  await commit(tx);
  assert.deepEqual(await find('a.png'), { mediaItemRid: first.mediaItemRid });
  assert.ok((await find('b.png')).mediaItemRid);
  const clearing = await create();
  await MediaSets.clear(sdk(), set, { ...preview, transactionId: clearing, mediaItemPath: 'a.png' });
  const slow = holdOneRead();
  const reading = assert.rejects(readOriginal(sdk(), set, first.mediaItemRid), { statusCode: 404 });
  await slow.started;
  try { await commit(clearing); } finally { slow.release(); }
  await reading;
  assert.deepEqual(await find('a.png'), {});
  assert.ok((await find('b.png')).mediaItemRid);
});

test('official MediaSets.register validates grants, pins source bytes and reopens a federated item', async t => {
  const set = 'ri.mio.main.media-set.external';
  const branch = { name: 'main', rid: 'ri.mio.main.branch.external', viewRid: 'ri.mio.main.view.external' };
  const grants: { ontologyRid: string; subject: string; clientId: string }[] = [];
  const federation = { prefix: 'tenant-a', grants };
  const catalog = { rid: set, mediaSchema: 'IMAGERY', pathsRequired: true, writable: true, federation,
    transactionPolicy: { type: 'noTransactions' }, defaultBranchName: 'main', branches: [branch] } as const;
  const png = Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAE0lEQVR4nGP4z8AARGAChv6DAQB1pAv148sEswAAAABJRU5ErkJggg==', 'base64'));
  const body = { physicalItemName: 'private/原本 + one.png', mediaItemPath: '公開/photo.png' };
  const key = federation.prefix + '/' + body.physicalItemName;
  const preview = { preview: true };
  const objects = new Map([[key, png]]);
  const accesses: string[] = [];
  let oversize = false;
  const fixture = await mediaServer(t, directClients[0].createClient, undefined, undefined, [catalog], undefined, {
    async get(name) {
      accesses.push(name);
      const bytes = objects.get(name);
      return bytes ? { size: oversize ? 9 * 1024 * 1024 : bytes.length, body: new Blob([bytes]).stream() } : null;
    },
  });
  const { sdk, open } = fixture;
  const grant = { ontologyRid: fixture.ontology, subject: 'media-principal', clientId: 'writer' };
  const register = (edits = {}, options = {}) => MediaSets.register(sdk(), set, { ...body, ...edits }, { ...preview, ...options });
  await assert.rejects(register(), { statusCode: 403 });
  grants.push(grant);
  await assert.rejects(register({}, { preview: false }), { statusCode: 400 });
  await assert.rejects(register({}, { viewRid: branch.viewRid, branchName: 'main' }), { statusCode: 400 });
  await assert.rejects(register({ mediaItemPath: undefined }), { statusCode: 400, errorName: 'MissingMediaItemPath' });
  await assert.rejects(register({ mediaItemPath: 'a'.repeat(256) }), { statusCode: 400 });
  for (const physicalItemName of ['../other', '/outside', 'bad//name', 'https://example.invalid', '%2e%2e/other', 'bad\\name']) {
    await assert.rejects(register({ physicalItemName }), { statusCode: 400 });
  }
  await assert.rejects(MediaSets.upload(sdk(), set, new Blob([png]), { ...preview, mediaItemPath: body.mediaItemPath }), { statusCode: 403 });
  assert.deepEqual(accesses, []);
  assert.ok(!JSON.stringify(await MediaSets.get(sdk(), set, preview)).includes(federation.prefix));
  await assert.rejects(register({ physicalItemName: 'absent' }), { statusCode: 404 });
  objects.set(key, png.slice(0, 10));
  await assert.rejects(register(), { statusCode: 400, errorName: 'InvalidMediaItemSchema' });
  objects.set(key, png);
  oversize = true;
  await assert.rejects(register(), { statusCode: 413 });
  oversize = false;
  const registered = await register({}, { viewRid: branch.viewRid });
  const id = registered.mediaItemRid;
  assert.deepEqual(registered, { mediaItemRid: id, mediaType: 'image/png' });
  assert.equal(accesses.at(-1), key);
  const read = () => readOriginal(sdk(), set, id);
  const lookup = () => MediaSets.getRidByPath(sdk(), set, { ...preview, mediaItemPath: body.mediaItemPath });
  const restart = async (client = 'writer', write = true) => {
    await fixture.server.close();
    fixture.server = await open(client, write);
  };
  await restart('other');
  const count = accesses.length;
  await assert.rejects(read(), { statusCode: 404 });
  await assert.rejects(register(), { statusCode: 403 });
  assert.equal(accesses.length, count);
  await restart('writer', false);
  await assert.rejects(register(), { statusCode: 403 });
  assert.deepEqual(await lookup(), { mediaItemRid: id });
  assert.deepEqual(new Uint8Array(await (await read()).arrayBuffer()), png);
  const meta = await MediaSets.metadata(sdk(), set, id);
  assert.equal(meta.type, 'imagery');
  assert.equal(meta.format, 'PNG');
  assert.equal(meta.sizeBytesLong, String(png.length));
  assert.deepEqual(meta.dimensions, { width: 4, height: 2 });
  assert.ok(!JSON.stringify(meta).includes(body.physicalItemName));
  objects.set(key, png.map((x, i) => i === 40 ? x ^ 1 : x));
  await assert.rejects(read(), { statusCode: 404 });
  assert.deepEqual(await lookup(), {});
  objects.delete(key);
  await assert.rejects(read(), { statusCode: 404 });
  objects.set(key, png);
  grants.pop();
  await assert.rejects(read(), { statusCode: 404 });
  grants.push(grant);
  await restart();
  const next = await register({}, { branchName: 'main' });
  assert.notEqual(next.mediaItemRid, id);
  assert.deepEqual(await lookup(), { mediaItemRid: next.mediaItemRid });
  assert.deepEqual(new Uint8Array(await (await read()).arrayBuffer()), png);
  await MediaSets.clear(sdk(), set, { ...preview, mediaItemPath: body.mediaItemPath });
  await assert.rejects(read(), { statusCode: 404 });
  await assert.rejects(readOriginal(sdk(), set, next.mediaItemRid), { statusCode: 404 });
  assert.equal(objects.get(key), png);
});

test('official MediaSets tile and tileJson locate projected and geographic images across restart', async t => {
  const { mapImage, checkMapImage } = await import('../foundry/map-image.mts');
  const set = 'ri.mio.main.media-set.maps';
  const main = { name: 'main', rid: 'ri.mio.main.branch.main', viewRid: 'ri.mio.main.view.maps' };
  const catalog = { rid: set, mediaSchema: 'IMAGERY', pathsRequired: true, writable: true,
    transactionPolicy: { type: 'noTransactions' }, defaultBranchName: 'main', branches: [main] } as const;
  const fixture = await mediaServer(t, directClients[0].createClient, undefined, undefined, [catalog]);
  const { sdk, open } = fixture;
  const preview = { preview: true };
  const path = { ...preview, mediaItemPath: 'maps/source.tiff' };
  const put = async (bytes: Uint8Array<ArrayBuffer>) => (await MediaSets.upload(sdk(), set, new Blob([bytes]), path)).mediaItemRid;
  const bad = await put(mapImage(false, 9999));
  await assert.rejects(MediaSets.tileJson(sdk(), set, bad, preview), { statusCode: 404, errorName: 'TileJsonUnavailable' });
  await assert.rejects(MediaSets.tile(sdk(), set, bad, 0, 0, 0, preview), { statusCode: 400, errorName: 'TransformationUnavailable' });
  const id = await put(mapImage());
  const latlon = await put(mapImage(true));
  await fixture.server.close();
  fixture.server = await open();
  await checkMapImage(sdk(), set, id);
  await checkMapImage(sdk(), set, latlon, true);
  const blank = await fetch(new URL('/api/v2/mediasets/' + set + '/items/' + id + '/tiles/1/1/0?preview=true', fixture.server.url),
    { headers: { authorization: 'Bearer ' + fixture.token } });
  assert.equal(blank.status, 204);
  assert.equal(blank.body, null);
  await MediaSets.clear(sdk(), set, path);
  await assert.rejects(MediaSets.tileJson(sdk(), set, latlon, preview), { statusCode: 404 });
  await assert.rejects(MediaSets.tile(sdk(), set, id, 0, 0, 0, preview), { statusCode: 404 });
});

test('official MediaSets thumbnails require an accessible source and persist 200px WebP after restart', async t => {
  const set = 'ri.mio.main.media-set.pictures';
  const main = { name: 'main', rid: 'ri.mio.main.branch.main', viewRid: 'ri.mio.main.view.pictures' };
  const catalog = { rid: set, mediaSchema: 'MULTIMODAL', pathsRequired: true, writable: true,
    transactionPolicy: { type: 'noTransactions' }, defaultBranchName: 'main', branches: [main] } as const;
  const fixture = await mediaServer(t, directClients[0].createClient, undefined, undefined, [catalog]);
  const { sdk, open } = fixture;
  const preview = { preview: true }, path = { ...preview, mediaItemPath: 'images/source.png' };
  const png = Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAE0lEQVR4nGP4z8AARGAChv6DAQB1pAv148sEswAAAABJRU5ErkJggg==', 'base64'));
  const bad = await MediaSets.upload(sdk(), set, new Blob(['not an image']), { ...preview, mediaItemPath: 'misc/data.bin' });
  assert.deepEqual(await MediaSets.calculate(sdk(), set, bad.mediaItemRid, preview), { type: 'failed' });
  await assert.rejects(MediaSets.retrieve(sdk(), set, bad.mediaItemRid, preview), { statusCode: 404 });
  const { mediaItemRid: id } = await MediaSets.upload(sdk(), set, new Blob([png]), path);
  const retrieve = () => MediaSets.retrieve(sdk(), set, id, preview);
  await assert.rejects(retrieve(), { statusCode: 404 });
  await assert.rejects(MediaSets.calculate(sdk(), set, id, { preview: false }), { statusCode: 400 });
  await fixture.server.close();
  fixture.server = await open('writer', false);
  for (let i = 0; i < 2; i++) assert.deepEqual(await MediaSets.calculate(sdk(), set, id, preview), { type: 'successful' });
  const result = await retrieve();
  assert.equal(result.headers.get('content-type'), 'image/webp');
  assert.match(result.headers.get('cache-control')!, /no-store/);
  const data = Buffer.from(await result.arrayBuffer());
  assert.equal(data.toString('ascii', 8, 16), 'WEBPVP8 ');
  assert.equal(data.readUInt16LE(26) & 0x3fff, 200);
  assert.equal(data.readUInt16LE(28) & 0x3fff, 100);
  await fixture.server.close();
  fixture.server = await open('other-app', false);
  await assert.rejects(retrieve(), { statusCode: 404 });
  await fixture.server.close();
  fixture.server = await open();
  assert.deepEqual(Buffer.from(await (await retrieve()).arrayBuffer()), data);
  await MediaSets.clear(sdk(), set, path);
  await assert.rejects(retrieve(), { statusCode: 404 });
  await assert.rejects(MediaSets.calculate(sdk(), set, id, preview), { statusCode: 404 });
});

test('official MediaSets.clear masks old paths, original files, linked properties and signed references across restart', async t => {
  const set = 'ri.mio.main.media-set.pictures';
  const main = { name: 'main', rid: 'ri.mio.main.branch.main', viewRid: 'ri.mio.main.view.pictures' };
  const dev = { name: 'dev', rid: 'ri.mio.main.branch.dev', viewRid: 'ri.mio.main.view.dev' };
  const catalog = { rid: set, mediaSchema: 'MULTIMODAL', pathsRequired: true, writable: true,
    transactionPolicy: { type: 'noTransactions' }, defaultBranchName: 'main', branches: [main, dev] } as const;
  const backing = { objectType: 'ProbeItem', property: 'media', branch: 'main', requirePath: true,
    mediaSetRid: set, mediaSetViewRid: main.viewRid };
  const { MediaReferenceProperties } = await import('osdk-ontologies-293');
  const preview = { preview: true }, path = { ...preview, mediaItemPath: 'assets/写真 + file.bin' };
  const snapshot = { mediaSetRid: set, mediaItemRid: 'ri.mio.main.media-item.snapshot', path: path.mediaItemPath,
    mediaSetViewRids: [main.viewRid], viewRid: main.viewRid, mediaType: 'application/octet-stream',
    bytes: new Uint8Array([1, 2]), originalFile: { mediaType: 'application/octet-stream', bytes: new Uint8Array([1, 2]) } };
  const fixture = await mediaServer(t, directClients[0].createClient, undefined, [backing], [catalog],
    new Map([[set + '/' + snapshot.mediaItemRid, snapshot]]));
  const { sdk, open, token, ontology } = fixture;
  const restart = async (write: boolean, sign = false) => {
    await fixture.server.close();
    fixture.server = await open('writer', write, sign);
  };
  const find = (extra = {}) => MediaSets.getRidByPath(sdk(), set, { ...path, ...extra });
  const put = async (body: string, extra = {}) => (await MediaSets.upload(sdk(), set, new Blob([body]), { ...path, ...extra })).mediaItemRid;
  const remove = (extra = {}) => MediaSets.clear(sdk(), set, { ...path, ...extra });
  const read = async (id: string) => (await readOriginal(sdk(), set, id)).text();
  const headers = { authorization: 'Bearer ' + token };
  const get = (url: string) => fetch(new URL(url, fixture.server.url), { headers });
  const route = '/api/v2/mediasets/' + set + '/items/';
  const prop = '/api/v2/ontologies/' + ontology + '/objects/ProbeItem/property/media/media/content?preview=true';
  const preflight = await fetch(new URL(route + 'clearAtPath', fixture.server.url), {
    method: 'OPTIONS', headers: { origin: 'http://localhost:5173', 'access-control-request-method': 'DELETE' },
  });
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'DELETE');
  assert.deepEqual(await find(), { mediaItemRid: snapshot.mediaItemRid });
  assert.equal((await get(route + snapshot.mediaItemRid + '/content')).status, 200);
  const old = await put('one'), latest = await put('two');
  const alternate = await put('other branch', { branchName: 'dev' });
  assert.equal(await read(old), 'one');
  const linked = await MediaReferenceProperties.upload(sdk(), ontology, 'ProbeItem', 'media', new Blob(['linked']), path);
  const id = linked.reference.mediaSetViewItem.mediaItemRid;
  const link = await fetch(new URL('/api/v2/ontologies/' + ontology + '/actions/add-picture/apply', fixture.server.url), {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ parameters: { id: 'property', media: linked } }),
  });
  assert.equal(link.status, 200, await link.text());
  assert.equal(await (await get(prop)).text(), 'linked');
  await restart(false, true);
  const cell = await (sdk()(fixture.type) as any).fetchOne('property');
  const ReadToken = cell.media.getMediaReference().reference.mediaSetViewItem.token;
  const signed = () => readOriginal(sdk(), set, id, { ReadToken });
  assert.equal(await (await signed()).text(), 'linked');
  await assert.rejects(remove(), { statusCode: 403 });
  await restart(true);
  await assert.rejects(remove({ preview: false }), { statusCode: 400 });
  await assert.rejects(remove({ branchName: 'main', branchRid: main.rid }), { statusCode: 400 });
  await assert.rejects(remove({ mediaItemPath: '../file' }), { statusCode: 400 });
  await assert.rejects(remove({ branchName: 'absent' }), { statusCode: 404 });
  await assert.rejects(remove({ transactionId: 'wrong' }), { statusCode: 400 });
  assert.deepEqual(await find(), { mediaItemRid: id });
  await remove({ viewRid: main.viewRid });
  assert(fixture.log.includes('DELETE ' + route + 'clearAtPath'));
  await restart(false, true);
  await assert.rejects(signed(), { statusCode: 403, errorName: 'InvalidMediaItemReadToken' });
  await restart(true);
  assert.deepEqual(await find(), {});
  assert.equal((await get(prop)).status, 404);
  for (const rid of [snapshot.mediaItemRid, old, latest, id]) {
    for (const suffix of ['', '/metadata', '/content', '/original', '/reference?preview=true']) {
      assert.equal((await get(route + rid + suffix)).status, 404, rid + suffix);
    }
  }
  assert.equal(await read(alternate), 'other branch');
  assert.deepEqual(await find({ branchRid: dev.rid }), { mediaItemRid: alternate });
  const again = await put('new');
  const newest = await put('newer');
  assert.equal(await read(again), 'new');
  assert.deepEqual(await find(), { mediaItemRid: newest });
  await assert.rejects(read(old), { statusCode: 404 });
  await remove({ branchRid: main.rid });
  await assert.rejects(read(again), { statusCode: 404 });
  const replacement = await MediaReferenceProperties.upload(sdk(), ontology, 'ProbeItem', 'media', new Blob(['property']), path);
  assert.equal(await read(replacement.reference.mediaSetViewItem.mediaItemRid), 'property');
  await assert.rejects(read(id), { statusCode: 404 });
});

test('official MediaSets.clear commits in order and abort restores all previous versions', async t => {
  const set = 'ri.mio.main.media-set.photos';
  const fixture = await mediaServer(t, directClients[1].createClient, undefined, [], [{
    rid: set, mediaSchema: 'MULTIMODAL', pathsRequired: true, writable: true, defaultBranchName: 'main',
    transactionPolicy: { type: 'batchTransactions' },
    branches: [{ name: 'main', rid: 'ri.mio.main.branch.main', viewRid: 'ri.mio.main.view.pictures' }],
  }]);
  const { sdk } = fixture;
  const preview = { preview: true }, path = { ...preview, mediaItemPath: 'asset.bin' };
  const create = () => MediaSets.create(sdk(), set, preview);
  const write = async (transactionId: string, text: string) =>
    (await MediaSets.upload(sdk(), set, new Blob([text]), { ...path, transactionId })).mediaItemRid;
  const clear = (transactionId?: string) => MediaSets.clear(sdk(), set, { ...path, transactionId });
  const find = () => MediaSets.getRidByPath(sdk(), set, path);
  const commit = (id: string) => MediaSets.commit(sdk(), set, id, preview);
  const read = async (id: string) => (await readOriginal(sdk(), set, id)).text();
  const first = await create();
  const a = await write(first, 'a'), b = await write(first, 'b');
  await commit(first);
  await assert.rejects(clear(), { statusCode: 400 });
  const second = await create();
  await clear(second);
  assert.equal(await read(a), 'a');
  assert.deepEqual(await find(), { mediaItemRid: b });
  await MediaSets.abort(sdk(), set, second, preview);
  assert.equal(await read(b), 'b');
  await assert.rejects(clear(second), { statusCode: 404 });
  const third = await create();
  const c = await write(third, 'c');
  await clear(third);
  const d = await write(third, 'd');
  await fixture.server.close();
  fixture.server = await fixture.open();
  assert.deepEqual(await find(), { mediaItemRid: b });
  await commit(third);
  assert.deepEqual(await find(), { mediaItemRid: d });
  for (const rid of [a, b, c]) await assert.rejects(read(rid), { statusCode: 404 });
  assert.equal(await read(d), 'd');
  const last = await create();
  await clear(last);
  await commit(last);
  assert.deepEqual(await find(), {});
  await assert.rejects(read(d), { statusCode: 404 });
});

test('official MediaSets upload, commit and abort isolate branches and keep pending bytes invisible across restart', async t => {
  const set = 'ri.mio.main.media-set.batch', single = 'ri.mio.main.media-set.single';
  const branches = [{ name: 'main', rid: 'ri.mio.main.branch.photos', viewRid: 'ri.mio.main.view.photos' },
    { name: 'dev', rid: 'ri.mio.main.branch.dev', viewRid: 'ri.mio.main.view.dev' }];
  const metadata = { rid: set, defaultBranchName: 'main', mediaSchema: 'MULTIMODAL', writable: true,
    transactionPolicy: { type: 'batchTransactions' }, pathsRequired: true, branches } as const;
  const fixture = await mediaServer(t, directClients[0].createClient, undefined, [], [metadata,
    { ...metadata, rid: single, transactionPolicy: { type: 'noTransactions' } },
    { ...metadata, rid: set + 'readonly', writable: false }]);
  const { sdk, open } = fixture;
  const restart = async (client = 'writer', write = true) => {
    await fixture.server.close();
    fixture.server = await open(client, write);
  };
  const preview = { preview: true };
  const path = { ...preview, mediaItemPath: 'directory/写真 + one.bin' };
  const data = new Blob(['original']);
  const find = (options = {}) => MediaSets.getRidByPath(sdk(), set, { ...path, ...options });
  const create = (options = {}) => MediaSets.create(sdk(), set, { ...preview, ...options });
  const put = (options = {}) => MediaSets.upload(sdk(), set, data, { ...path, ...options });
  const content = async (id: string) => (await readOriginal(sdk(), set, id)).text();
  const close = (tx: string) => MediaSets.commit(sdk(), set, tx, preview);
  const cancel = (tx: string) => MediaSets.abort(sdk(), set, tx, preview);
  await assert.rejects(MediaSets.create(sdk(), set), { statusCode: 400 });
  await assert.rejects(MediaSets.create(sdk(), set + 'readonly', preview), { statusCode: 403 });
  await assert.rejects(MediaSets.create(sdk(), single, preview), { statusCode: 400 });
  await assert.rejects(put(), { statusCode: 400 });
  const transactionId = await create();
  assert.equal(typeof transactionId, 'string');
  await assert.rejects(create(), { statusCode: 409 });
  const dev = await create({ branchName: 'dev' });
  await assert.rejects(put({ transactionId, branchName: 'dev' }), { statusCode: 404 });
  await assert.rejects(put({ transactionId, branchName: 'main', viewRid: branches[0].viewRid }), { statusCode: 400 });
  await assert.rejects(MediaSets.upload(sdk(), set, data, { ...preview, transactionId }), { statusCode: 400 });
  await assert.rejects(MediaSets.upload(sdk(), set, new Blob([]), { ...path, transactionId }), { statusCode: 400 });
  await assert.rejects(put({ transactionId, mediaItemPath: '../bad' }), { statusCode: 400 });
  const mediaItemRid = 'ri.mio.main.media-item.' + randomUUID();
  const first = await put({ transactionId, mediaItemRid });
  assert.deepEqual(first, { mediaItemRid, mediaSetViewRid: branches[0].viewRid });
  await assert.rejects(put({ transactionId, mediaItemRid }), { statusCode: 409 });
  const second = await put({ transactionId, mediaItemPath: 'second', viewRid: branches[0].viewRid });
  const other = await put({ transactionId: dev, branchRid: branches[1].rid });
  assert.deepEqual(await find(), {});
  await assert.rejects(content(mediaItemRid), { statusCode: 404 });
  await assert.rejects(MediaSets.reference(sdk(), set, mediaItemRid, preview), { statusCode: 404 });
  await restart('another');
  await assert.rejects(close(transactionId), { statusCode: 404 });
  await assert.rejects(cancel(transactionId), { statusCode: 404 });
  await assert.rejects(put({ transactionId }), { statusCode: 404 });
  await restart('writer', false);
  await assert.rejects(close(transactionId), { statusCode: 403 });
  await assert.rejects(put({ transactionId }), { statusCode: 403 });
  await restart();
  assert.deepEqual(await find(), {});
  await close(transactionId);
  await assert.rejects(close(transactionId), { statusCode: 404 });
  await assert.rejects(cancel(transactionId), { statusCode: 404 });
  assert.deepEqual(await find(), { mediaItemRid });
  assert.deepEqual(await find({ mediaItemPath: 'second' }), { mediaItemRid: second.mediaItemRid });
  assert.equal(await content(mediaItemRid), 'original');
  assert.equal(await content(second.mediaItemRid), 'original');
  assert.deepEqual(await find({ branchName: 'dev' }), {});
  await cancel(dev);
  await assert.rejects(content(other.mediaItemRid), { statusCode: 404 });
  const next = await create();
  const staged = await put({ transactionId: next });
  assert.deepEqual(await find(), { mediaItemRid });
  await cancel(next);
  await assert.rejects(close(next), { statusCode: 404 });
  await restart();
  assert.deepEqual(await find(), { mediaItemRid });
  await assert.rejects(content(staged.mediaItemRid), { statusCode: 404 });
  const direct = await MediaSets.upload(sdk(), single, data, path);
  assert.deepEqual(await MediaSets.getRidByPath(sdk(), single, path), { mediaItemRid: direct.mediaItemRid });
  assert.equal(await (await readOriginal(sdk(), single, direct.mediaItemRid)).text(), 'original');
  await restart('another');
  assert.deepEqual(await find(), {});
  await assert.rejects(content(mediaItemRid), { statusCode: 404 });
});

test('official MediaSets catalog and path lookup preserve permissions, view selection and restart', async t => {
  const backing = {
    objectType: 'ProbeItem', property: 'media', branch: 'main', requirePath: true,
    mediaSetRid: 'ri.mio.main.media-set.photos', mediaSetViewRid: 'ri.mio.main.view.photos',
  };
  const set = backing.mediaSetRid;
  const branches = [{ name: 'main', rid: 'ri.mio.main.branch.photos', viewRid: backing.mediaSetViewRid },
    { name: 'dev', rid: 'ri.mio.main.branch.dev', viewRid: 'ri.mio.main.view.dev' }];
  const metadata = { rid: set, defaultBranchName: 'main', mediaSchema: 'MULTIMODAL',
    transactionPolicy: { type: 'noTransactions' }, pathsRequired: true } as const;
  const fixture = await mediaServer(t, directClients[0].createClient, undefined, [backing], [{ ...metadata, branches }]);
  const { sdk, open } = fixture;
  const { MediaReferenceProperties } = await import('osdk-ontologies-293');
  const mediaItemPath = 'folder/one + 二.bin';
  const preview = { preview: true };
  const query = (options = {}) => MediaSets.getRidByPath(sdk(), set, { ...preview, mediaItemPath, ...options });
  assert.deepEqual(await MediaSets.get(sdk(), set, preview), metadata);
  await assert.rejects(MediaSets.get(sdk(), set), { statusCode: 400 });
  await assert.rejects(MediaSets.get(sdk(), 'ri.mio.main.media-set.missing', preview), { statusCode: 404 });
  await assert.rejects(query({ branchName: 'main', branchRid: branches[0].rid }), { statusCode: 400 });
  await assert.rejects(query({ viewRid: 'ri.mio.main.view.unknown' }), { statusCode: 404 });
  assert.deepEqual(await query(), {});
  const media = await MediaReferenceProperties.upload(sdk(), fixture.ontology, 'ProbeItem', 'media',
    new Blob(['source']), { preview: true, mediaItemPath });
  const { mediaItemRid } = media.reference.mediaSetViewItem;
  for (const scope of [{}, { viewRid: backing.mediaSetViewRid }, { branchName: 'main' }, { branchRid: branches[0].rid }]) {
    assert.deepEqual(await query(scope), { mediaItemRid });
  }
  assert.deepEqual(await query({ branchName: 'dev' }), {});
  assert.deepEqual(await query({ mediaItemPath: 'other' }), {});
  assert.deepEqual(await MediaSets.reference(sdk(), set, mediaItemRid, preview), media);
  await assert.rejects(MediaSets.reference(sdk(), set, mediaItemRid), { statusCode: 400 });
  await fixture.server.close();
  fixture.server = await open('other');
  assert.deepEqual(await query(), {});
  await assert.rejects(MediaSets.reference(sdk(), set, mediaItemRid, preview), { statusCode: 404 });
  await fixture.server.close();
  fixture.server = await open();
  assert.deepEqual(await query(), { mediaItemRid });
  await fixture.server.close();
  fixture.server = await open('writer', false, true);
  await assert.rejects(query(), { statusCode: 403 });
  await assert.rejects(MediaSets.get(sdk(), set, preview), { statusCode: 403 });
});

test('official MediaReferenceProperties.upload persists the bound loopback file independently of an Action', async t => {
  const { MediaReferenceProperties: legacy } = await import('@osdk/foundry.ontologies');
  const { MediaReferenceProperties: current } = await import('osdk-ontologies-293');
  const { localSealedBucket } = await import('../../src/osdk/local-sealed-bucket.mts');
  const backing = {
    objectType: 'ProbeItem', property: 'media', branch: 'main', requirePath: true,
    mediaSetRid: 'ri.mio.main.media-set.photos', mediaSetViewRid: 'ri.mio.main.view.photos',
  };
  const fixture = await mediaServer(t, directClients[0].createClient, undefined, [backing]);
  const { ontology, token, sdk, open } = fixture;
  const bytes = new Uint8Array([1, 2, 3]);
  const write = (name?: string, property = 'media', type = 'ProbeItem', rid = ontology) =>
    current.upload(sdk(), rid, type, property, new Blob([bytes]), { preview: true, mediaItemPath: name });
  await assert.rejects(write(), { statusCode: 400, errorName: 'InvalidMediaItemPath' });
  await assert.rejects(write('../x'), { statusCode: 400 });
  await assert.rejects(write('x', 'itemId'), { statusCode: 404, errorName: 'PropertyNotFound' });
  await assert.rejects(write('x', 'media', 'Missing'), { statusCode: 404 });
  await assert.rejects(write('x', 'media', 'ProbeItem', 'other'), { statusCode: 404 });
  await assert.rejects(legacy.upload(sdk(), ontology, 'ProbeItem', 'media', new Blob([bytes])),
    { statusCode: 400, errorName: 'PreviewModeRequired' });
  const reference = await write('photos/表紙.bin');
  const parts = reference.reference.mediaSetViewItem;
  assert.equal(parts.mediaSetRid, backing.mediaSetRid);
  assert.equal(parts.mediaSetViewRid, backing.mediaSetViewRid);
  const read = () => readOriginal(sdk(), parts.mediaSetRid, parts.mediaItemRid);
  const path = '/api/v2/mediasets/' + parts.mediaSetRid + '/items/' + parts.mediaItemRid;
  const headers = { authorization: 'Bearer ' + token };
  assert.equal((await (await fetch(new URL(path, fixture.server.url), { headers })).json()).path, 'photos/表紙.bin');
  assert.ok(fixture.log.includes('POST /api/v2/ontologies/' + ontology + '/objectTypes/ProbeItem/media/media/upload'));
  assert.deepEqual(await localSealedBucket(fixture.directory).mediaExpiry(ontology).due(Number.MAX_SAFE_INTEGER), []);
  await fixture.server.close();
  fixture.clock += 7200000;
  fixture.server = await open('other');
  await assert.rejects(read(), { statusCode: 404 });
  await fixture.server.close();
  fixture.server = await open('writer', false);
  await assert.rejects(write('denied.bin'), { statusCode: 403 });
  await fixture.server.close();
  fixture.server = await open();
  assert.deepEqual(new Uint8Array(await (await read()).arrayBuffer()), bytes);
  const link = await fetch(new URL('/api/v2/ontologies/' + ontology + '/actions/add-picture/apply', fixture.server.url), {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ parameters: { id: 'property', media: reference } }),
  });
  assert.equal(link.status, 200, await link.text());
  await fixture.server.close();
  fixture.server = await open('other');
  assert.deepEqual(new Uint8Array(await (await read()).arrayBuffer()), bytes);
  const linked = await (sdk()(fixture.type) as any).fetchOne('property');
  assert.deepEqual(new Uint8Array(await (await linked.media.fetchContents()).arrayBuffer()), bytes);
});

test('loopback property uploads reject ambiguous backings and allow pathless sets only when declared', async t => {
  const { MediaReferenceProperties } = await import('@osdk/foundry.ontologies');
  const backing = {
    objectType: 'ProbeItem', property: 'media', branch: 'main',
    mediaSetRid: 'ri.mio.main.media-set.assets', mediaSetViewRid: 'ri.mio.main.view.assets',
  };
  for (const targets of [[], [backing, { ...backing, branch: 'dev' }],
    [backing, { ...backing, mediaSetRid: 'ri.mio.main.media-set.other' }], [backing]]) {
    const fixture = await mediaServer(t, createClient, undefined, targets);
    const upload = () => MediaReferenceProperties.upload(fixture.sdk(), fixture.ontology, 'ProbeItem', 'media',
      new Blob(['original']), { preview: true });
    if (targets.length !== 1) await assert.rejects(upload(), { statusCode: 400, errorName: 'InvalidMediaPropertyBacking' });
    else {
      const { mediaSetRid, mediaItemRid } = (await upload()).reference.mediaSetViewItem;
      assert.equal(await (await readOriginal(fixture.sdk(), mediaSetRid, mediaItemRid)).text(), 'original');
    }
  }
});

test('original media requires original bytes even when the displayed type matches', async () => {
  const { mediaItemResponse } = await import('../../src/osdk/media-read.mts');
  const request = new Request('https://example.invalid/original');
  const item = {
    mediaSetRid: 'set', mediaItemRid: 'item', mediaSetViewRids: ['view'],
    mediaType: 'image/png', originallyUploadedFileMimeType: 'image/png', bytes: new Uint8Array([9]),
  };
  await assert.rejects(mediaItemResponse(item, 'original', request), { status: 404, errorName: 'MediaItemNotFound' });
  const converted = { ...item, originallyUploadedFileMimeType: 'image/tiff',
    originalFile: { mediaType: 'image/tiff', bytes: new Uint8Array([1, 2, 3]) } };
  const original = await mediaItemResponse(converted, 'original', request);
  assert.equal(original.headers.get('content-type'), 'image/tiff');
  assert.deepEqual(new Uint8Array(await original.arrayBuffer()), new Uint8Array([1, 2, 3]));
  assert.deepEqual(new Uint8Array(await (await mediaItemResponse(converted, 'content', request)).arrayBuffer()), item.bytes);
});

test('official MediaSets.readOriginal honors loopback upload identity, byte ranges and expiry', async t => {
  const fixture = await mediaServer(t, directClients[0].createClient);
  const bytes = new Uint8Array([0, 1, 2, 255]);
  const uploaded = await fetch(new URL('/api/v2/mediasets/media/upload?filename=raw.bin', fixture.server.url), {
    method: 'PUT', body: bytes, headers: { authorization: 'Bearer ' + fixture.token, 'content-type': 'application/octet-stream' },
  });
  const { mediaSetRid, mediaItemRid } = (await uploaded.json()).reference.mediaSetViewItem;
  const get = () => readOriginal(fixture.sdk(), mediaSetRid, mediaItemRid);
  assert.deepEqual(new Uint8Array(await (await get()).arrayBuffer()), bytes);
  const path = '/api/v2/mediasets/' + mediaSetRid + '/items/' + mediaItemRid + '/original';
  assert.ok(fixture.log.includes('GET ' + path));
  const part = await fetch(new URL(path, fixture.server.url), { headers: { authorization: 'Bearer ' + fixture.token, range: 'bytes=1-2' } });
  assert.equal(part.status, 206);
  assert.deepEqual(new Uint8Array(await part.arrayBuffer()), bytes.slice(1, 3));
  await fixture.server.close();
  fixture.server = await fixture.open('alternate');
  await assert.rejects(get(), { statusCode: 404 });
  await fixture.server.close();
  fixture.server = await fixture.open();
  fixture.clock += 3600000;
  await assert.rejects(get(), { statusCode: 404 });
});

test('media retention races preserve a winning reference and reject a link after expiry wins', async t => {
  const { localSealedBucket } = await import('../../src/osdk/local-sealed-bucket.mts');
  const { workerMediaUploads } = await import('../../worker/src/foundry-media-uploads.mts');
  const directory = mkdtempSync(join(tmpdir(), 'osdk-retention-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const db = localSealedBucket(directory);
  const model = deleteProbe();
  model.objectTypes.ProbeItem.properties.media = { displayName: 'Picture', dataType: { type: 'mediaReference' } };
  const reader = { ontologyRid: model.rid, subject: 'a', clientId: 'app' };
  const key = randomBytes(32).toString('base64url');
  const now = Date.now(), index = db.mediaExpiry(model.rid);
  let intervene: (() => Promise<void>) | undefined;
  const bucket = {
    get: db.get,
    async put(...args: Parameters<typeof db.put>) {
      const other = intervene;
      intervene = undefined;
      await other?.();
      return db.put(...args);
    },
  };
  const uploader = workerMediaUploads(bucket, key, reader, () => new Date(now), index);
  const cleaner = workerMediaUploads(bucket, key, reader, () => new Date(now + 3600000), index);
  for (const winner of ['commit', 'expiry']) {
    const request = new Request('https://example.invalid/?filename=a.bin', {
      method: 'PUT', headers: { 'content-type': 'application/octet-stream' },
    });
    const media = await uploader.upload(new URL(request.url), request, async () => new Uint8Array([1, 2, 3]), async () => {});
    const view = { type: () => model.objectTypes.ProbeItem };
    const commit = () => uploader.protectChanges(view, [{
      objectType: 'ProbeItem', primaryKey: '1', before: undefined, after: { media },
    }], begin => begin());
    if (winner === 'commit') {
      intervene = commit;
      await cleaner.sweep();
      assert.deepEqual((await cleaner.fromReference(media))?.bytes, new Uint8Array([1, 2, 3]));
    } else {
      intervene = cleaner.sweep;
      await assert.rejects(commit(), { errorName: 'MediaItemNotFound' });
      assert.equal(await uploader.fromReference(media), undefined);
    }
    assert.equal(intervene, undefined);
    assert.deepEqual(await index.due(now + 3600000), []);
  }
});

test('media reservations isolate overlapping aborts, failed batches and unknown graph outcomes', async t => {
  const { localSealedBucket } = await import('../../src/osdk/local-sealed-bucket.mts');
  const { workerMediaUploads } = await import('../../worker/src/foundry-media-uploads.mts');
  const directory = mkdtempSync(join(tmpdir(), 'osdk-reservations-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const db = localSealedBucket(directory);
  const model = deleteProbe();
  model.objectTypes.ProbeItem.properties.media = { displayName: 'Picture', dataType: { type: 'mediaReference' } };
  const reader = { ontologyRid: model.rid, subject: 'a', clientId: 'app' };
  const key = randomBytes(32).toString('base64url');
  const now = Date.now(), index = db.mediaExpiry(model.rid);
  const uploader = workerMediaUploads(db, key, reader, () => new Date(now), index);
  let sweepTime = now + 3600000;
  const cleaner = workerMediaUploads(db, key, reader, () => new Date(sweepTime), index);
  const view = { type: () => model.objectTypes.ProbeItem };
  const bytes = new Uint8Array([1, 2, 3]);
  for (const outcome of ['abort-first', 'commit-first', 'abort-both', 'unknown', 'invalid-batch']) {
    const request = new Request('https://example.invalid/?filename=test.bin', {
      method: 'PUT', headers: { 'content-type': 'application/octet-stream' },
    });
    const media = await uploader.upload(new URL(request.url), request, async () => bytes, async () => {});
    const change = { objectType: 'ProbeItem', primaryKey: '1', before: undefined, after: { media } };
    const write = uploader.guardRevision(view, [change, change]);
    if (outcome === 'invalid-batch') {
      const invalid = structuredClone(media);
      invalid.reference.mediaSetViewItem.mediaItemRid = 'ri.mio.main.media-item.' + randomUUID();
      await assert.rejects(uploader.protectChanges(view, [change, { ...change, after: { media: invalid } }],
        () => assert.fail('invalid batch must not reach graph')), { errorName: 'MediaItemNotFound' });
    } else if (outcome === 'unknown') {
      await assert.rejects(write(async () => { throw new Error('lost reply'); }), /lost reply/);
    } else {
      const result = await write(async () => {
        assert.equal(await write(async () => {
          await cleaner.sweep();
          const item = await cleaner.fromReference(media);
          assert.ok(item);
          assert.equal('reservations' in item, false);
          assert.equal(cleaner.pendingForCaller(item), false);
          assert.equal((await index.due(sweepTime)).length, 0);
          assert.equal((await index.due(sweepTime + 60000)).length, 1);
          return outcome === 'commit-first' ? 'committed' : 'conflict';
        }), outcome === 'commit-first' ? 'committed' : 'conflict');
        await cleaner.sweep();
        assert.deepEqual((await cleaner.fromReference(media))?.bytes, bytes);
        return outcome === 'abort-first' ? 'committed' : 'expired';
      });
      assert.equal(result, outcome === 'abort-first' ? 'committed' : 'expired');
    }
    sweepTime += 60000;
    await cleaner.sweep();
    assert.deepEqual((await cleaner.fromReference(media))?.bytes,
      outcome === 'abort-both' || outcome === 'invalid-batch' ? undefined : bytes);
    assert.deepEqual(await index.due(sweepTime), []);
  }
});

test('loopback staged media retains only an outer commit and rechecks expiry', async t => {
  let pending: unknown, outcome = '', nested = 0;
  const fixture = await mediaServer(t, createClient, async context => {
    const url = new URL('/api/v2/ontologies/' + context.ontologyRid + '/actions/add-picture/apply', context.baseUrl);
    url.searchParams.set('transactionId', context.transactionId);
    const result = await fetch(url, {
      method: 'POST', headers: { authorization: 'Bearer ' + context.token, 'content-type': 'application/json' },
      body: JSON.stringify({ parameters: { id: outcome, media: pending } }),
    });
    assert.equal(result.status, 200);
    nested++;
    if (outcome === 'abort') throw new Error('reject after staging');
    if (outcome === 'expire') fixture.clock += 3600000;
  });
  const { directory, uploadKey, ontology, token } = fixture;
  const { localSealedBucket } = await import('../../src/osdk/local-sealed-bucket.mts');
  const { sealedR2 } = await import('../../src/osdk/foundry-r2-envelope.mts');
  const records = sealedR2<Record<string, unknown>>(localSealedBucket(directory), uploadKey, {
    prefix: 'media/uploads/' + ontology.split('.').at(-1) + '/', type: 'yataverse-media-upload-v1', limit: 12 * 1024 * 1024,
    unavailable: 'MediaUploadStorageUnavailable', tooLarge: 'MediaUploadTooLarge',
  });
  const headers = { authorization: 'Bearer ' + token };
  for (outcome of ['abort', 'commit', 'expire']) {
    const id = 'ri.mio.main.media-item.' + randomUUID();
    pending = await (await fetch(new URL('/api/v2/mediasets/media/upload?filename=test.bin&mediaItemRid=' + id, fixture.server.url), {
      method: 'PUT', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: new Uint8Array([1, 2, 3]),
    })).json();
    const result = await fetch(new URL('/api/v2/ontologies/' + ontology + '/actions/stage-picture/apply', fixture.server.url), {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: '{"parameters":{}}',
    });
    assert.equal(result.status, outcome === 'commit' ? 200 : outcome === 'abort' ? 500 : 404, await result.text());
    const stored = (await records.get(id))?.value;
    if (outcome === 'expire') assert.deepEqual(stored, { expired: true });
    else assert.equal(stored?.retention, outcome === 'commit' ? 'protected' : 'temporary');
    const row = await fetch(new URL('/api/v2/ontologies/' + ontology + '/objects/ProbeItem/' + outcome, fixture.server.url), { headers });
    assert.equal(row.status, outcome === 'commit' ? 200 : 404);
  }
  assert.equal(nested, 3);
});

test('media expiry reaches later uploads past a full page of unresolved writes', async t => {
  const { localSealedBucket } = await import('../../src/osdk/local-sealed-bucket.mts');
  const { workerMediaUploads } = await import('../../worker/src/foundry-media-uploads.mts');
  const directory = mkdtempSync(join(tmpdir(), 'osdk-expiry-page-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const db = localSealedBucket(directory);
  const model = deleteProbe();
  model.objectTypes.ProbeItem.properties.media = { displayName: 'Picture', dataType: { type: 'mediaReference' } };
  const reader = { ontologyRid: model.rid, subject: 'a', clientId: 'app' };
  const key = randomBytes(32).toString('base64url');
  const index = db.mediaExpiry(model.rid);
  let clock = Date.now(), failNext = false;
  const uploads = workerMediaUploads(db, key, reader, () => new Date(clock), {
    ...index,
    async track(id, until) {
      if (failNext) {
        failNext = false;
        throw new Error('retry index unavailable');
      }
      await index.track(id, until);
    },
  });
  const upload = async () => {
    const request = new Request('https://example.invalid/?filename=test.bin', {
      method: 'PUT', headers: { 'content-type': 'application/octet-stream' },
    });
    return uploads.upload(new URL(request.url), request, async () => new Uint8Array([1]), async () => {});
  };
  const changes = [];
  for (let i = 0; i < 32; i++) {
    changes.push({ objectType: 'ProbeItem', primaryKey: String(i), before: undefined, after: { media: await upload() } });
  }
  clock++;
  const later = await upload();
  const target = later.reference.mediaSetViewItem.mediaItemRid;
  const view = { type: () => model.objectTypes.ProbeItem };
  const guard = uploads.guardRevision(view, changes);
  const result = await guard(async () => {
    clock += 3600000;
    assert.equal((await index.due(clock)).length, 32);
    failNext = true;
    await assert.rejects(uploads.sweep(), { errorName: 'MediaUploadStorageUnavailable' });
    const remaining = await index.due(clock);
    assert.equal(remaining.length, 2);
    assert.ok(remaining.some(row => row.id === target));
    await uploads.sweep();
    assert.deepEqual(await index.due(clock), []);
    assert.equal((await index.due(clock + 60000)).length, 32);
    assert.equal(await uploads.fromReference(later), undefined);
    assert.deepEqual((await uploads.fromReference(changes[0].after.media))?.bytes, new Uint8Array([1]));
    return 'conflict';
  });
  assert.equal(result, 'conflict');
  clock += 60000;
  await uploads.sweep();
  assert.deepEqual(await index.due(clock), []);
  assert.equal(await uploads.fromReference(changes[0].after.media), undefined);
});

test('media retention drops expired uncommitted bytes on loopback restart and never reuses the RID', async t => {
  const fixture = await mediaServer(t);
  const { directory, uploadKey, token, ontology, open } = fixture;
  const { localSealedBucket } = await import('../../src/osdk/local-sealed-bucket.mts');
  const { sealedR2 } = await import('../../src/osdk/foundry-r2-envelope.mts');
  const db = localSealedBucket(directory);
  const records = sealedR2<Record<string, unknown>>(db, uploadKey, {
    prefix: 'media/uploads/' + ontology.split('.').at(-1) + '/', type: 'yataverse-media-upload-v1', limit: 12 * 1024 * 1024,
    unavailable: 'MediaUploadStorageUnavailable', tooLarge: 'MediaUploadTooLarge',
  });
  const id = 'ri.mio.main.media-item.' + randomUUID();
  const upload = () => fetch(new URL('/api/v2/mediasets/media/upload?filename=a.bin&mediaItemRid=' + id, fixture.server.url), {
    method: 'PUT', body: new Uint8Array([1, 2, 3]),
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/octet-stream' },
  });
  const pending = await (await upload()).json();
  const validation = await fetch(new URL('/api/v2/ontologies/' + ontology + '/actions/add-picture/apply', fixture.server.url), {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ parameters: { id: 'validated', media: pending }, options: { mode: 'VALIDATE_ONLY' } }),
  });
  assert.equal(validation.status, 200);
  await fixture.server.close();
  fixture.clock += 3_599_999;
  fixture.server = await open();
  await fixture.server.close();
  assert.equal((await records.get(id))?.value.data, 'AQID');
  fixture.clock++;
  fixture.server = await open();
  await fixture.server.close();
  assert.deepEqual((await records.get(id))?.value, { expired: true });
  assert.deepEqual(await db.mediaExpiry(ontology).due(fixture.clock), []);
  fixture.server = await open();
  assert.equal((await upload()).status, 409);
});

test('official OSDK loopback Media Set upload, lifecycle, transform and persisted results honor owner and scopes', t =>
  exerciseMedialifecycle(t, createClient, createMediaFromReference, transformAndWait));
for (const sdk of directClients) {
  test(sdk.name + ' loopback Media lifecycle', t => exerciseMedialifecycle(t,
    sdk.createClient as unknown as typeof createClient,
    sdk.createMediaFromReference as unknown as typeof createMediaFromReference, sdk.transformAndWait));
}

async function exerciseMedialifecycle(t: import('node:test').TestContext,
  createClient: typeof import('@osdk/client').createClient,
  createMediaFromReference: typeof import('@osdk/client/internal').createMediaFromReference,
  transformAndWait: typeof import('@osdk/api/unstable').transformAndWait,
) {
  const fixture = await mediaServer(t, createClient);
  const { directory, type, add, log, sdk, token, ontology, open } = fixture;
  const png = Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAE0lEQVR4nGP4z8AARGAChv6DAQB1pAv148sEswAAAABJRU5ErkJggg==', 'base64'));
  const uploadPath = '/api/v2/mediasets/media/upload';
  const headers = { authorization: 'Bearer ' + token };
  const get = (path: string) => fetch(new URL(path, fixture.server.url), { headers });
  const upload = (filename: string, rid: string) => fetch(new URL(uploadPath + '?' + new URLSearchParams({ filename, mediaItemRid: rid }), fixture.server.url),
    { method: 'PUT', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: png });
  const link = (id: string, media: unknown, mode: string) => fetch(new URL('/api/v2/ontologies/' + ontology + '/actions/add-picture/apply', fixture.server.url),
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
  await fixture.server.close();
  fixture.server = await open('alternate');
  assert.equal((await get(pendingPath)).status, 404);
  assert.equal((await link('cross-client', pending, 'VALIDATE_AND_EXECUTE')).status, 404);
  await fixture.server.close();
  fixture.server = await open();
  await (sdk()(add) as any).applyAction({ id: 'committed', media: { fileName: 'photos/表紙.png', data: new Blob([png]) } });
  assert.ok(log.includes('PUT ' + uploadPath));
  const picture = async () => (await (sdk()(type) as any).fetchOne('committed')).media;
  const media = await picture();
  const ref = media.getMediaReference();
  assert.equal((await media.fetchMetadata()).path, 'photos/表紙.png');
  fixture.clock += 3_600_001;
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
  assert.ok(fixture.job);
  const status = pathOf(ref) + '/transformationJobs/' + fixture.job;
  assert.ok(log.includes('POST ' + pathOf(ref) + '/transform'));
  assert.ok(log.includes('GET ' + status + '/result'));
  await fixture.server.close();
  const db = readFileSync(join(directory, 'osdk-envelopes', 'sealed.sqlite'));
  assert.ok(!db.includes(png) && !db.includes('media-principal') && !db.includes('pending.png'));
  fixture.server = await open();
  assert.deepEqual(await (await get(status + '?preview=true')).json(), { jobId: fixture.job, status: 'SUCCESSFUL' });
  assert.deepEqual(Buffer.from(await (await get(status + '/result?preview=true')).arrayBuffer()), output);
  assert.deepEqual(new Uint8Array(await (await (await picture()).fetchContents()).arrayBuffer()), png);
  await fixture.server.close();
  fixture.server = await open('alternate');
  assert.equal((await get(status + '?preview=true')).status, 404);
  await fixture.server.close();
  fixture.server = await open('writer', false);
  assert.equal((await upload('denied.png', rid)).status, 403);
  await assert.rejects(transform(), { statusCode: 403, errorName: 'TransformMediaItemPermissionDenied' });
  assert.equal((await get(status + '/result?preview=true')).status, 403);
  await fixture.server.close();
  fixture.server = await open('writer', false, true);
  const signed = (await picture()).getMediaReference();
  const readToken = signed.reference.mediaSetViewItem.token;
  assert.equal(readToken.split('.').length, 5);
  const content = pathOf(ref) + '/content';
  const use = (path = content, value = readToken) =>
    fetch(new URL(path, fixture.server.url), { headers: { ...headers, ReadToken: value } });
  assert.equal((await get(content)).status, 403);
  assert.equal((await use(pendingPath)).status, 403);
  assert.equal((await use(content, readToken + '.bad')).status, 403);
  const limited = sdk();
  const scoped = createMediaFromReference(limited, signed);
  const { mediaSetRid: setRid, mediaItemRid: itemRid } = signed.reference.mediaSetViewItem;
  assert.equal((await get(pathOf(ref) + '/original')).status, 403);
  assert.deepEqual(await MediaSets.reference(limited, setRid, itemRid, { preview: true }, { ReadToken: readToken }), ref);
  assert.deepEqual(new Uint8Array(await (await readOriginal(limited, setRid, itemRid, { ReadToken: readToken })).arrayBuffer()), png);
  const signedPreview = { preview: true };
  assert.deepEqual(await MediaSets.calculate(limited, setRid, itemRid, signedPreview, { ReadToken: readToken }), { type: 'successful' });
  const thumbnail = await MediaSets.retrieve(limited, setRid, itemRid, signedPreview, { ReadToken: readToken });
  assert.equal(thumbnail.headers.get('content-type'), 'image/webp');
  await thumbnail.arrayBuffer();
  await assert.rejects(MediaSets.retrieve(limited, setRid, itemRid, signedPreview), { statusCode: 403 });
  assert.deepEqual(new Uint8Array(await (await scoped.fetchContents()).arrayBuffer()), png);
  const converted = await limited(transformAndWait).transformAndWait({
    media: scoped, transformation: { $image: { $encoding: 'png', $operations: [{ $resize: { $width: 2 } }] } },
  });
  assert.equal(Buffer.from(await converted.arrayBuffer()).readUInt32BE(16), 2);
  assert.equal((await get(pathOf(ref) + '/transformationJobs/' + fixture.job + '/result?preview=true')).status, 404);
  await fixture.server.close();
  fixture.server = await open('other', false, true);
  assert.equal((await use()).status, 403);
  await fixture.server.close();
  fixture.server = await open('writer', false, true);
  assert.equal((await use()).status, 200);
  // Reopening the server binds a new port. Use this same live client on
  // both sides of the expiry boundary to distinguish a denial from I/O.
  const reconnected = sdk();
  const resolveReference = () => MediaSets.reference(reconnected, setRid, itemRid, { preview: true }, { ReadToken: readToken });
  assert.deepEqual(await resolveReference(), ref);
  fixture.clock += 300_001;
  assert.equal((await use()).status, 403);
  assert.equal((await use(pathOf(ref) + '/original')).status, 403);
  await assert.rejects(resolveReference(), { statusCode: 403, errorName: 'InvalidMediaItemReadToken' });
  await assert.rejects(MediaSets.retrieve(reconnected, setRid, itemRid, signedPreview, { ReadToken: readToken }), { statusCode: 403 });
  const renewed = (await picture()).getMediaReference().reference.mediaSetViewItem.token;
  assert.equal((await use(content, renewed)).status, 200);
  await fixture.server.close();
  fixture.server = await open();
  const remove = new URL('/api/v2/ontologies/' + ontology + '/actions/delete-probe-item/apply', fixture.server.url);
  const deleted = await fetch(remove, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ parameters: { objectToDeleteParameter: 'committed' } }) });
  assert.equal(deleted.status, 200);
  await fixture.server.close();
  fixture.server = await open('writer', false, true);
  assert.equal((await use(content, renewed)).status, 403);
}

test('official OSDK loopback Media converts stereo WAV to MP3 and back using packaged codecs', t =>
  exerciseMediaaudio(t, createClient, createMediaFromReference, transformAndWait));
for (const sdk of directClients) {
  test(sdk.name + ' loopback Media audio', t => exerciseMediaaudio(t,
    sdk.createClient as unknown as typeof createClient,
    sdk.createMediaFromReference as unknown as typeof createMediaFromReference, sdk.transformAndWait));
}

async function exerciseMediaaudio(t: import('node:test').TestContext,
  createClient: typeof import('@osdk/client').createClient,
  createMediaFromReference: typeof import('@osdk/client/internal').createMediaFromReference,
  transformAndWait: typeof import('@osdk/api/unstable').transformAndWait,
) {
  const { sdk, add, type } = await mediaServer(t, createClient);
  const sampleRate = 8000;
  const wav = Buffer.alloc(44 + 10000 * 4);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  for (let i = 0; i < 10000; i++) {
    wav.writeInt16LE(Math.round(16384 * Math.sin(2 * Math.PI * 440 * i / sampleRate)), 44 + i * 4);
    wav.writeInt16LE(Math.round(8192 * Math.sin(2 * Math.PI * 880 * i / sampleRate)), 46 + i * 4);
  }
  const client = sdk();
  const put = async (id: string, bytes: Uint8Array<ArrayBuffer>) => {
    await (client(add) as any).applyAction({ id, media: { fileName: id, data: new Blob([bytes]) } });
    return (await (client(type) as any).fetchOne(id)).media;
  };
  const audio = await put('stereo.wav', Uint8Array.from(wav));
  const full = (await audio.fetchFullMetadata()).itemMetadata;
  assert.equal(full.type, 'audio');
  assert.equal(full.format, 'WAV');
  const encode = await client(transformAndWait).transformAndWait({
    media: audio, transformation: { $audio: { $operation: { $channel: { $encodeFormat: 'mp3', $channel: 1 } } } },
  });
  assert.equal(encode.headers.get('content-type'), 'audio/mpeg');
  const encoded = new Uint8Array(await encode.arrayBuffer());
  assert.equal(encoded[0], 255);
  const compressed = await put('right.mp3', encoded);
  const decode = await client(transformAndWait).transformAndWait({
    media: compressed, transformation: { $audio: { $operation: { $convert: { $encodeFormat: { $wav: { $sampleRate: 8000 } } } } } },
  });
  const result = Buffer.from(await decode.arrayBuffer());
  assert.equal(result.readUInt16LE(22), 1);
  assert.equal(result.readUInt32LE(24), sampleRate);
  let crossings = 0;
  for (let i = 2000; i < 6000; i++) {
    if (result.readInt16LE(42 + i * 2) < 0 && result.readInt16LE(44 + i * 2) >= 0) crossings++;
  }
  assert.ok(Math.abs(crossings - 440) < 4, 'Expected the 880 Hz channel over 500 ms');
}

test('loopback Media resolves the packaged codecs and language models locally', async () => {
  const { loadLocalMediaAsset } = await import('../../src/osdk/local-media-assets.mts');
  const resources = [
    './foundry-aac-decoder.wasm',
    './foundry-video-decoder.wasm',
    '@embedpdf/pdfium/pdfium.wasm',
    '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
    '@tesseract.js-data/jpn/4.0.0_best_int/jpn.traineddata.gz',
    'tesseract.js-core/tesseract-core-lstm.wasm',
    './foundry-mpg123.wasm',
    './foundry-mp3-encoder.wasm',
  ] as const;
  for (const name of resources) {
    const value = await loadLocalMediaAsset(name);
    if (name.endsWith('.gz')) {
      assert.ok(value instanceof ArrayBuffer);
      assert.deepEqual([...new Uint8Array(value, 0, 2)], [31, 139]);
    } else assert.ok(value instanceof WebAssembly.Module, name);
  }
});
