// Loopback guard, authentication and persistence checks for the OSDK server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { createClient, createPlatformClient } from '@osdk/client';
import { __EXPERIMENTAL__NOT_SUPPORTED_YET__getBulkLinks as getBulkLinks } from '@osdk/api/unstable';
import { createAndFetchTempObjectSetRid, hydrateObjectSetFromRid } from '@osdk/client/internal';
import { OntologyObjectSets } from '@osdk/foundry.ontologies';
import { listLinkedObjects, getLinkedObject } from '@osdk/foundry.ontologies/LinkedObjectV2';
import { list, get, search, count, aggregate, loadLinks as loadLinksByType } from '@osdk/foundry.ontologies/OntologyObjectV2';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { deleteProbe } from './load.mts';

const root = fileURLToPath(new URL('../..', import.meta.url));

function raw(port: number, pathName: string, headers: Record<string, string>, method = 'GET', body?: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: pathName, method, headers }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('binds loopback, requires the bearer token and a loopback Host header', async () => {
  const token = randomBytes(32).toString('base64url');
  const logged: string[] = [];
  const server = await startOsdkServer({ models: loadModels(['storage-worktree']), token, log: (entry) => logged.push(JSON.stringify(entry)) });
  try {
    assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    const host = `127.0.0.1:${server.port}`;
    assert.equal((await raw(server.port, '/api/v2/ontologies', { host })).status, 401);
    assert.equal((await raw(server.port, '/api/v2/ontologies', { host, authorization: 'Bearer wrong' })).status, 401);
    assert.equal((await raw(server.port, '/api/v2/ontologies', { host: `evil.example:${server.port}`, authorization: `Bearer ${token}` })).status, 421);
    const ok = await raw(server.port, '/api/v2/ontologies', { host, authorization: `Bearer ${token}` });
    assert.equal(ok.status, 200);
    assert.equal(JSON.parse(ok.text).data[0].apiName, 'storage-worktree');
    assert.equal((await raw(server.port, '/healthz', { host })).status, 200);
    const ws = new WebSocket(`ws://${host}/api/v2/ontologySubscriptions/ontologies/storage-worktree/streamSubscriptions`, ['Bearer-wrong']);
    const outcome = await new Promise((resolve) => { ws.on('open', () => resolve('open')); ws.on('error', () => resolve('rejected')); });
    assert.equal(outcome, 'rejected');
    assert.ok(!logged.some((line) => line.includes(token)), 'token appeared in the request log');
  } finally {
    await server.close();
  }
});

test('edits survive a restart through the data directory', async () => {
  const dataDir = path.join(root, '.agent-output', 'osdk-test-data', randomBytes(6).toString('hex'));
  mkdirSync(dataDir, { recursive: true });
  const token = randomBytes(32).toString('base64url');
  const headers = (port: number) => ({ host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, 'content-type': 'application/json' });
  try {
    let server = await startOsdkServer({ models: [deleteProbe()], token, dataDir });
    const created = await raw(server.port, '/api/v2/ontologies/delete-probe/actions/create-probe-item/apply', headers(server.port), 'POST',
      JSON.stringify({ parameters: { itemId: 'persisted', label: 'kept', weight: 3 }, options: { returnEdits: 'ALL' } }));
    assert.equal(created.status, 200, created.text);
    await server.close();
    assert.ok(readFileSync(path.join(dataDir, 'delete-probe', 'objects.json'), 'utf8').includes('persisted'));
    assert.ok(!readFileSync(path.join(dataDir, 'delete-probe', 'objects.json'), 'utf8').includes(token));
    server = await startOsdkServer({ models: [deleteProbe()], token, dataDir });
    const read = await raw(server.port, '/api/v2/ontologies/delete-probe/objects/ProbeItem/persisted', headers(server.port));
    assert.equal(read.status, 200);
    assert.equal(JSON.parse(read.text).weight, 3);
    await server.close();
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('official OSDK iterates grouped links across source object pages', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const [model] = loadModels(['itonami-ui']);
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({
    ItonamiAppScreen: Array.from({ length: 1001 }, (_, index) => ({ screenId: `s${index}` })),
    ItonamiReviewItem: [
      { reviewId: 'r0', screenId: 's0' },
      { reviewId: 'r1000', screenId: 's1000' },
    ],
  });

  const requestTokens: Array<string | undefined> = [];
  const client = createClient(server.url, model.rid, async () => token, undefined, async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname.endsWith('/objectSets/loadLinks')) {
      requestTokens.push((await request.clone().json()).pageToken);
    }
    return fetch(request);
  });
  const screen = { type: 'object', apiName: 'ItonamiAppScreen' } as any;
  const links = [];
  for await (const link of client(screen).experimental_asyncIterLinks(['reviews'])) links.push(link);
  assert.deepEqual(links, ['0', '1000'].map((suffix) => ({
    source: { $apiName: 'ItonamiAppScreen', $primaryKey: `s${suffix}` },
    target: { $apiName: 'ItonamiReviewItem', $primaryKey: `r${suffix}` },
    linkType: 'reviews',
  })));
  assert.equal(requestTokens.length, 2);
  assert.equal(requestTokens[0], undefined);
  assert.equal(typeof requestTokens[1], 'string');
  for await (const link of client(screen).where({ screenId: 's1' }).experimental_asyncIterLinks(['reviews'])) {
    assert.fail(`Unexpected link on an empty source: ${JSON.stringify(link)}`);
  }
});

test('official experimental getBulkLinks reads both directions across Conjure pages', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const [model] = loadModels(['itonami-ui']);
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({
    ItonamiAppScreen: Array.from({ length: 1001 }, (_, index) => ({ screenId: `s${index}` })),
    ItonamiReviewItem: [{ reviewId: 'r0', screenId: 's0' }, { reviewId: 'r1000', screenId: 's1000' }],
  });
  const requests: Array<{ method: string; path: string; status: number; body: any }> = [];
  const client = createClient(server.url, model.rid, async () => token, undefined, async (input, options) => {
    const request = new Request(input, options);
    const path = new URL(request.url).pathname;
    const body = path.startsWith('/api/v2/') ? undefined : await request.clone().json();
    const response = await fetch(request);
    if (body !== undefined) requests.push({ method: request.method, path, status: response.status, body });
    return response;
  });
  const screen = { type: 'object', apiName: 'ItonamiAppScreen' } as any;
  const review = { type: 'object', apiName: 'ItonamiReviewItem' } as any;
  const screens = [];
  for await (const row of client(screen).asyncIter()) screens.push(row);
  const links = client(getBulkLinks).getBulkLinks;
  const result = [];
  // Put one linked source on each page regardless of object ordering.
  screens.sort((a, b) => Number(a.$primaryKey.slice(1)) - Number(b.$primaryKey.slice(1)));
  for await (const entry of links(screens, ['reviews'])) {
    result.push([entry.object.$primaryKey, entry.linkApiName, entry.otherObjectApiName, entry.otherObjectPk]);
  }
  assert.deepEqual(result, ['0', '1000'].map(n => [`s${n}`, 'reviews', 'ItonamiReviewItem', `r${n}`]));
  const reverseName = model.links.find(link => link.sourceType === review.apiName && link.targetType === screen.apiName)!.apiName;
  const reverse = [];
  for await (const entry of links([await client(review).fetchOne('r1000')], [reverseName])) reverse.push(entry.otherObjectPk);
  assert.deepEqual(reverse, ['s1000']);
  const pages = requests.filter(request => request.path === '/object-set-service/api/bulk-links');
  assert.equal(pages.length, 3);
  assert.equal(pages[0].body.pageToken, undefined);
  assert.equal(pages[1].body.pageToken.type, 'pageToken');
  assert.ok(requests.every(request => request.status === 200));
  assert.equal(new Set(requests.map(request => request.path)).size, 4);

  const last = pages[2].body;
  const path = '/object-set-service/api/bulk-links';
  const host = `127.0.0.1:${server.port}`;
  assert.equal((await raw(server.port, path, { host, 'content-type': 'application/json' }, 'PUT', JSON.stringify(last))).status, 401);
  const headers = { host, authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const wrongDirection = structuredClone(last);
  wrongDirection.linksRequests[0].directedLinkTypes[0].linkSide = 'SOURCE';
  const denied = await raw(server.port, path, headers, 'PUT', JSON.stringify(wrongDirection));
  assert.equal(JSON.parse(denied.text).errorName, 'LinkTypeNotFound');
});

test('direct object and link reads use one branch view and bind both kinds of cursor to the projection', async t => {
  const token = randomBytes(32).toString('base64url');
  const model = deleteProbe();
  const branch = 'ri.branch..branch.lab';
  const objectType = 'ProbeItem';
  const server = await startOsdkServer({ models: [model], token, seed: false, branches: {
    lab: { rid: branch, deletes: [{ objectType, primaryKey: 'a' }],
      modifies: [{ objectType, primaryKey: 'b', properties: { label: 'edited' } }] },
  } });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({
    ProbeParent: [{ parentId: 'p' }],
    ProbeItem: ['a', 'b', 'c'].map(itemId => ({ itemId, parentId: 'p', label: itemId })),
  });
  const platform = createPlatformClient(server.url, async () => token);
  const items = [platform, model.rid, objectType] as const;
  const linked = [platform, model.rid, 'ProbeParent', 'p', 'items'] as const;
  const projection = { select: ['label'], excludeRid: true };
  const options = { ...projection, branch };
  const edited = await get(...items, 'b', options);
  assert.equal(edited.label, 'edited');
  assert.equal(Object.hasOwn(edited, '__rid'), false);
  assert.equal(Object.hasOwn(edited, 'parentId'), false);
  assert.deepEqual(await getLinkedObject(...linked, 'b', options), edited);
  assert.deepEqual(await getLinkedObject(...linked, 'b', projection), await get(...items, 'b', projection));
  await assert.rejects(getLinkedObject(...linked, 'b', { select: ['missing'] }),
    { statusCode: 400, errorName: 'PropertiesNotFound' });
  await assert.rejects(get(...items, 'a', options), { statusCode: 404, errorName: 'ObjectNotFound' });
  await assert.rejects(getLinkedObject(...linked, 'a', options), { statusCode: 404, errorName: 'LinkedObjectNotFound' });
  await assert.rejects(get(...items, 'a', { ...projection, branch: 'unknown' }),
    { statusCode: 404, errorName: 'OntologyBranchNotFound' });
  assert.deepEqual(await count(...items, { branch, preview: true }), { count: 2 });
  assert.deepEqual(await count(...items, { preview: true }), { count: 3 });
  const where = { type: 'eq' as const, field: 'label', value: 'edited' };
  assert.deepEqual((await search(...items, { ...projection, selectV2: [], where }, { branch })).data, [edited]);
  assert.deepEqual((await aggregate(...items, {
    aggregation: [{ type: 'count', name: 'n' }], groupBy: [], where,
  }, { branch })).data, [{ group: {}, metrics: [{ name: 'n', value: 1 }] }]);
  const invalid = { statusCode: 400, errorName: 'InvalidPageToken' };
  for (const snapshot of [false, true]) {
    const page = { ...options, snapshot, pageSize: 1, orderBy: 'itemId:asc' };
    type Page = typeof page & { pageToken?: string };
    for (const read of [(p: Page) => list(...items, p), (p: Page) => listLinkedObjects(...linked, p)]) {
      const first = await read(page);
      assert.deepEqual(first.data, [edited]);
      assert.ok(first.nextPageToken);
      const next = { ...page, pageToken: first.nextPageToken };
      await assert.rejects(read({ ...next, branch: 'main' }), invalid);
      await assert.rejects(read({ ...next, excludeRid: false }), invalid);
      await assert.rejects(read({ ...page, pageToken: '' }), invalid);
      await assert.rejects(read({ ...page, pageToken: first.nextPageToken.replace('y1.1.', 'y1.01.') }), invalid);
      const last = await read(next);
      assert.deepEqual(last.data.map(row => row.label), ['c']);
      assert.equal(last.nextPageToken, undefined);
    }
    const body = { ...projection, selectV2: [], snapshot, pageSize: 1 };
    const first = await search(...items, body, { branch });
    assert.ok(first.nextPageToken);
    await assert.rejects(search(...items, { ...body, pageToken: first.nextPageToken }), invalid);
    for (const pageToken of ['', null, [first.nextPageToken], first.nextPageToken.replace('y1.1.', 'y1.01.')]) {
      await assert.rejects(search(...items, { ...body, pageToken: pageToken as string }, { branch }), invalid);
    }
    for (const pageSize of ['1', true, [1], null]) {
      await assert.rejects(search(...items, { ...body, pageSize: pageSize as unknown as number }, { branch }),
        { statusCode: 400, errorName: 'InvalidPageSize' });
    }
    assert.equal((await search(...items, { ...body, pageToken: first.nextPageToken }, { branch })).data.length, 1);
  }
  assert.equal((await get(...items, 'b', projection)).label, 'b');
});

test('official Object Set reads share the selected loopback branch across pages, links and aggregates', async t => {
  const token = randomBytes(32).toString('base64url');
  const [model] = loadModels(['itonami-ui']);
  const branch = 'ri.branch..branch.lab';
  const type = 'ItonamiAppScreen';
  const screen = { type: 'object', apiName: type } as any;
  const server = await startOsdkServer({
    models: [model], token, seed: false,
    branches: { lab: { rid: branch, deletes: [{ objectType: 'ItonamiReviewItem', primaryKey: 'r1' }] } },
  });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({
    ItonamiAppScreen: Array.from({ length: 1001 }, (_, i) => ({ screenId: 's' + i })),
    ItonamiReviewItem: [{ screenId: 's0', reviewId: 'r1' }, { screenId: 's1000', reviewId: 'r2' }],
  });
  const client = createClient(server.url, model.rid, async () => token, { UNSTABLE_DO_NOT_USE_BRANCH: branch });
  const platform = createPlatformClient(server.url, async () => token);
  const body = { objectSet: { type: 'base' as const, objectType: type }, links: ['reviews'] };
  const options = { branch, preview: true };
  const load = (pageToken?: string, selected = options) =>
    OntologyObjectSets.loadLinks(platform, model.rid, { ...body, pageToken }, selected);
  const invalid = { statusCode: 400, errorName: 'InvalidPageToken' };
  await t.test('branch name, RID and main return their own links', async () => {
    const first = await load();
    assert.equal(first.data.length, 1000);
    assert.ok(first.nextPageToken);
    assert.equal(first.data.flatMap(row => row.linkedObjects).length, 0);
    assert.deepEqual((await load(undefined, { ...options, branch: 'lab' })).data, first.data);
    const last = await load(first.nextPageToken);
    assert.equal(last.nextPageToken, undefined);
    assert.deepEqual(last.data.flatMap(row => row.linkedObjects.map(edge => edge.targetObject?.__primaryKey)), ['r2']);
    const main = await load(undefined, { ...options, branch: 'main' });
    assert.deepEqual(main.data.flatMap(row => row.linkedObjects.map(edge => edge.targetObject?.__primaryKey)), ['r1']);
    await assert.rejects(load(first.nextPageToken, { ...options, branch: 'main' }), invalid);
    await assert.rejects(load(main.nextPageToken), invalid);
    await assert.rejects(load(undefined, { ...options, branch: 'absent' }), { statusCode: 404, errorName: 'OntologyBranchNotFound' });
    await assert.rejects(OntologyObjectSets.loadLinks(platform, model.rid, {
      ...body, links: ['unknown'], pageToken: first.nextPageToken,
    }, options), invalid);
  });
  await t.test('OSDK iterator advances past an empty first page', async () => {
    const found = [];
    for await (const link of client(screen).experimental_asyncIterLinks(['reviews'])) found.push(link.target.$primaryKey);
    assert.deepEqual(found, ['r2']);
  });
  await t.test('OSDK pivot, filtered reads and aggregation see the same overlay', async () => {
    const reviews = client(screen).pivotTo('reviews');
    assert.equal((await reviews.aggregate({ $select: { $count: 'unordered' } })).$count, 1);
    assert.deepEqual((await reviews.fetchPage()).data.map(row => row.$primaryKey), ['r2']);
    const empty = await client(screen).where({ screenId: 's0' }).pivotTo('reviews').fetchPage();
    assert.deepEqual(empty.data, []);
  });
  await t.test('temporary definitions evaluate on the requested branch and keep page scope', async () => {
    const objectSet = { type: 'searchAround' as const, objectSet: body.objectSet, link: 'reviews' };
    const { objectSetRid } = await OntologyObjectSets.createTemporary(platform, model.rid, { objectSet }, options);
    const read = { objectSet: { type: 'reference' as const, reference: objectSetRid }, select: [], selectV2: [], pageSize: 1 };
    const main = await OntologyObjectSets.load(platform, model.rid, read);
    assert.ok(main.nextPageToken);
    await assert.rejects(OntologyObjectSets.load(platform, model.rid, { ...read, pageToken: main.nextPageToken }, options), invalid);
    const lab = await OntologyObjectSets.load(platform, model.rid, read, options);
    assert.deepEqual(lab.data.map(row => row.__primaryKey), ['r2']);
    assert.equal(lab.nextPageToken, undefined);
  });
});

test('official Platform SDK loads typed links across pages and loopback branches', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const [model] = loadModels(['itonami-ui']);
  const type = 'ItonamiAppScreen';
  const link = 'reviews';
  const branch = 'ri.branch..branch.lab';
  const server = await startOsdkServer({
    models: [model], token, seed: false,
    branches: { lab: { rid: branch, deletes: [{ objectType: 'ItonamiReviewItem', primaryKey: 'r2' }] } },
  });
  t.after(() => server.close());
  server.stores.get(model.id)!.replaceAll({
    ItonamiAppScreen: [{ screenId: 's1' }, { screenId: 's2' }],
    ItonamiReviewItem: [{ screenId: 's1', reviewId: 'r1' }, { screenId: 's1', reviewId: 'r2' }],
  });
  const platform = createPlatformClient(server.url, async () => token);
  const body = { primaryKeys: ['s1', 's2', 's1', 'absent'], links: [link], pageSize: 1 };
  const first = await loadLinksByType(platform, model.rid, type, body, { preview: true });
  assert.deepEqual(first.data, [{ sourceObject: { __apiName: type, __primaryKey: 's1' },
    linkedObjects: [{ linkType: link, targetObject: { __apiName: 'ItonamiReviewItem', __primaryKey: 'r1' } }] }]);
  assert.ok(first.nextPageToken);
  const next = { ...body, pageToken: first.nextPageToken };
  const second = await loadLinksByType(platform, model.rid, type, next, { preview: true });
  assert.equal(second.data[0].linkedObjects[0].targetObject?.__primaryKey, 'r2');
  assert.equal(second.nextPageToken, undefined);
  const lab = await loadLinksByType(platform, model.rid, type, body, { preview: true, branch });
  assert.deepEqual(lab, { data: first.data });
  await assert.rejects(loadLinksByType(platform, model.rid, type, next, { preview: true, branch }),
    { statusCode: 400, errorName: 'InvalidPageToken' });
  await assert.rejects(loadLinksByType(platform, model.rid, type, { ...body, links: [] }),
    { statusCode: 400, errorName: 'InvalidLinkTypes' });
  await assert.rejects(loadLinksByType(platform, model.rid, type, { ...body, links: Array(51).fill(link) }),
    { statusCode: 400, errorName: 'InvalidLinkTypes' });
  const keys = Array.from({ length: 5_000 }, (_, index) => `missing-${index}`);
  assert.deepEqual(await loadLinksByType(platform, model.rid, type, { ...body, primaryKeys: [...keys, keys[0]] }), { data: [] });
  await assert.rejects(loadLinksByType(platform, model.rid, type, { ...body, primaryKeys: [...keys, 'one-more'] }),
    { statusCode: 400, errorName: 'TooManyPrimaryKeys' });
});

test('official OSDK creates and hydrates temporary Object Sets within their ontology and one-hour lifetime', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const [model] = loadModels(['itonami-ui']);
  const other = {
    ...model, id: 'other-ui', apiName: 'other-ui', rid: 'ri.ontology.main.ontology.71443755-2c67-4a34-a409-c36080c72a1e',
  };
  const server = await startOsdkServer({ models: [model, other], token, seed: false });
  t.after(() => server.close());
  for (const store of server.stores.values()) {
    store.replaceAll({ ItonamiAppScreen: [{ screenId: 's1' }, { screenId: 's2' }] });
  }
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  const createUrls: URL[] = [];
  const client = createClient(server.url, model.rid, async () => token, undefined, async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname.endsWith('/objectSets/createTemporary')) createUrls.push(url);
    return fetch(request);
  });
  const type = { type: 'object', apiName: 'ItonamiAppScreen' } as const;
  const rid = await createAndFetchTempObjectSetRid(client, client(type).where({ screenId: 's1' }));
  assert.match(rid, /^ri\.object-set\.main\.temporary-object-set\.[0-9a-f-]{36}$/);
  assert.equal(createUrls.length, 1);
  assert.equal(createUrls[0].searchParams.has('preview'), false);

  const load = () => hydrateObjectSetFromRid(client, type, rid).fetchPage();
  assert.deepEqual((await load()).data.map(row => row.$primaryKey), ['s1']);
  const platform = createPlatformClient(server.url, async () => token);
  const definition = await OntologyObjectSets.get(platform, model.apiName, rid, { preview: true });
  assert.equal(definition.type, 'filter');
  const prefixed = await OntologyObjectSets.createTemporary(platform, model.apiName, { objectSet: definition }, {
    preview: true, sdkPackageRid: 'ri.sdk.main.package.fixture', sdkVersion: '1.0.0',
  });
  assert.deepEqual(await OntologyObjectSets.get(platform, model.rid, prefixed.objectSetRid), definition);
  const request = async (ontology: string, operation: string, objectSet?: object) => fetch(
    new URL(`/api/v2/ontologies/${ontology}/objectSets/${operation}`, server.url),
    { method: objectSet ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(objectSet && { body: JSON.stringify({ objectSet }) }) },
  );
  const reference = { type: 'reference', reference: rid };
  for (const denied of [await request(other.rid, rid), await request(other.rid, 'loadObjects', reference)]) {
    assert.equal(denied.status, 404);
    assert.equal((await denied.json()).errorName, 'ObjectSetNotFound');
  }
  t.mock.timers.setTime(now + 3_599_999);
  assert.deepEqual((await load()).data.map(row => row.$primaryKey), ['s1']);
  t.mock.timers.setTime(now + 3_600_000);
  for (const expired of [await request(model.rid, rid), await request(model.rid, 'loadObjects', reference)]) {
    assert.equal(expired.status, 404);
    assert.equal((await expired.json()).errorName, 'ObjectSetNotFound');
  }
});
