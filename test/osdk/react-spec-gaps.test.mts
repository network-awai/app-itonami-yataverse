// Reproductions of the spec gaps listed in docs/osdk-react-spec-gaps.md
// (Yataverse item 538). The cases exercise current loopback behavior and
// retain conformance checks for resolved gaps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { __EXPERIMENTAL__NOT_SUPPORTED_YET__linkSubscriptions } from '@osdk/api/unstable';
import { createClient } from '@osdk/client';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { handle } from '../../worker/src/index.mts';

type Json = any;

test('React OSDK routes reproduce documented restrictions and verify resolved gaps', async () => {
  const token = randomBytes(32).toString('base64url');
  const server = await startOsdkServer({ models: loadModels(['itonami-ui']), token, seed: false });
  server.stores.get('itonami-ui')!.replaceAll({ ItonamiReviewItem: [{ reviewId: 'r1', screenId: 's1', summary: 'one', recordedAt: '2026-12-03T00:00:00.000Z' }] });
  const base = `${server.url}api/v2/ontologies/itonami-ui`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const call = async (method: string, path: string, body?: Json) => {
    const response = await fetch(path.startsWith('http') ? path : base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => undefined) as Json };
  };
  const set = { type: 'base', objectType: 'ItonamiReviewItem' };
  try {
    // G1: these ontologies declare no interfaces. Unknown interface types return 404.
    assert.deepEqual((await call('GET', '/interfaceTypes')).body, { data: [] });
    assert.equal((await call('GET', '/interfaceTypes/Reviewable')).status, 404);
    const iface = await call('POST', '/objectSets/loadObjectsMultipleObjectTypes', {
      objectSet: { type: 'interfaceBase', interfaceType: 'Reviewable' }, select: [], selectV2: [],
    });
    assert.equal(iface.status, 404);
    assert.equal(iface.body.errorName, 'InterfaceTypeNotFound');

    // G2 queries (useOsdkFunction, ObjectTable function columns).
    assert.deepEqual((await call('GET', '/queryTypes')).body, { data: [] });
    assert.equal((await call('POST', '/queries/anyQuery/execute', { parameters: {} })).status, 404);

    // G3: attachment uploads validate the filename. Media references remain a gap.
    const invalidUpload = await call('POST', `${server.url}api/v2/ontologies/attachments/upload`);
    assert.equal(invalidUpload.status, 400);
    assert.equal(invalidUpload.body.errorName, 'InvalidAttachmentFilename');
    assert.equal((await call('GET', '/objects/ItonamiReviewItem/r1/attachments/summary')).status, 404);
    assert.equal((await call('GET', '/objects/ItonamiReviewItem/r1/media/summary/content')).status, 404);
    assert.equal((await call('GET', `${server.url}api/v2/mediasets/x/items/y`)).status, 404);

    // G4: ObjectTable can project a runtime derived property.
    const derived = await call('POST', '/objectSets/loadObjects', {
      objectSet: { type: 'withProperties', objectSet: set, derivedProperties: { summaryCopy: { type: 'property', apiName: 'summary' } } },
      select: ['summaryCopy'],
    });
    assert.equal(derived.status, 200);
    assert.deepEqual(derived.body.data.map(row => [row.reviewId, row.summaryCopy]), [['r1', 'one']]);

    // G5: check daily histogram buckets and positional filters.
    const duration = await call('POST', '/objectSets/aggregate', {
      objectSet: set, aggregation: [{ type: 'count', name: 'count' }], groupBy: [{ type: 'duration', field: 'recordedAt', value: 1, unit: 'DAYS' }],
    });
    assert.equal(duration.status, 200);
    assert.deepEqual(duration.body, { accuracy: 'ACCURATE', data: [
      { group: { recordedAt: '2026-12-03T00:00:00.000Z' }, metrics: [{ name: 'count', value: 1 }] },
    ] });
    const interval = (rule: Json) => call('POST', '/objectSets/loadObjects', {
      objectSet: { type: 'filter', objectSet: set, where: { type: 'interval', field: 'summary', rule } },
    });
    const valid = await interval({ type: 'match', query: 'one', ordered: true, maxGaps: 0 });
    assert.equal(valid.status, 200);
    assert.deepEqual(valid.body.data.map(row => row.reviewId), ['r1']);
    const invalid = await interval({});
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.errorName, 'InvalidIntervalRule');

    // G7 (closed): upstream now builds each property spec with a factory, so
    // every property keeps its own display name. Kept here as a regression
    // check for ObjectTable headers and ActionForm labels.
    const meta = await call('GET', '/objectTypes/ItonamiReviewItem/fullMetadata');
    assert.equal(meta.body.objectType.properties.summary.displayName, 'Summary');
    assert.equal(meta.body.objectType.properties.recordedAt.displayName, 'RecordedAt');
  } finally {
    await server.close();
  }
});

test('G6: official OSDK link subscriptions report additions and removals on both ends', { timeout: 5000 }, async (t) => {
  const token = randomBytes(32).toString('base64url');
  const [model] = loadModels(['itonami-ui']);
  const server = await startOsdkServer({ models: [model], token, seed: false });
  t.after(() => server.close());
  const store = server.stores.get(model.id)!;
  store.commit([{ type: 'addObject', objectType: 'ItonamiAppScreen', row: { screenId: 's1' } }]);

  const client = createClient(server.url, model.rid, async () => token);
  const { subscribeToLinks } = client(__EXPERIMENTAL__NOT_SUPPORTED_YET__linkSubscriptions);
  const screen = { type: 'object', apiName: 'ItonamiAppScreen' } as any;
  const review = { type: 'object', apiName: 'ItonamiReviewItem' } as any;
  const linkEvents: Json[] = [];
  const received = Promise.withResolvers<void>();
  const allReady = Promise.withResolvers<void>();
  let ready = 0;
  const listener = {
    onSuccessfulSubscription() { if (++ready === 2) allReady.resolve(); },
    onChange(event: Json) { if (linkEvents.push(event) === 4) received.resolve(); },
    onError(error: { error: unknown }) { (ready === 2 ? received : allReady).reject(error.error); },
  };
  const subscriptions = [
    subscribeToLinks(screen, { links: ['reviews'], objects: ['s1'], listener }),
    subscribeToLinks(review, { links: ['screen'], objects: ['r1'], listener }),
  ];
  t.after(async () => { for (const subscription of subscriptions) await subscription.unsubscribe(); });
  await allReady.promise;

  store.commit([{ type: 'addObject', objectType: 'ItonamiReviewItem', row: { reviewId: 'r1', screenId: 's1' } }]);
  store.commit([{ type: 'modifyObject', objectType: 'ItonamiReviewItem', primaryKey: 'r1', values: { summary: 'does not change links' } }]);
  store.commit([{ type: 'deleteObject', objectType: 'ItonamiReviewItem', primaryKey: 'r1' }]);
  await received.promise;

  const screenId = { $apiName: 'ItonamiAppScreen', $primaryKey: 's1' };
  const reviewId = { $apiName: 'ItonamiReviewItem', $primaryKey: 'r1' };
  assert.deepEqual(linkEvents.filter((event) => event.linkType === 'reviews'), [
    { linkType: 'reviews', source: screenId, target: reviewId, state: 'ADDED' },
    { linkType: 'reviews', source: screenId, target: reviewId, state: 'REMOVED' },
  ]);
  assert.deepEqual(linkEvents.filter((event) => event.linkType === 'screen'), [
    { linkType: 'screen', source: reviewId, target: screenId, state: 'ADDED' },
    { linkType: 'screen', source: reviewId, target: screenId, state: 'REMOVED' },
  ]);
});

test('G6: link subscriptions enforce authorization and both ends of the resident view', { timeout: 5000 }, async (t) => {
  const token = randomBytes(32).toString('base64url');
  const [model] = loadModels(['itonami-ui']);
  const resident = { ...model, resident: { objectTypes: ['ItonamiAppScreen'], actions: {} } };
  const server = await startOsdkServer({ models: [resident], token, seed: false, profile: 'resident' });
  t.after(() => server.close());
  const endpoint = `ws://127.0.0.1:${server.port}/api/v2/ontologySubscriptions/ontologies/${model.id}/linkTypeSubscriptions`;
  const rejected = await new Promise<number | undefined>((resolve, reject) => {
    const ws = new WebSocket(endpoint, ['Bearer-invalid']);
    ws.once('unexpected-response', (_request, response) => { response.resume(); resolve(response.statusCode); });
    ws.once('error', reject);
  });
  assert.equal(rejected, 401);

  const denied = await new Promise<Json>((resolve, reject) => {
    const ws = new WebSocket(endpoint, [`Bearer-${token}`]);
    ws.once('error', reject);
    ws.once('message', (data) => { resolve(JSON.parse(String(data))); ws.close(); });
    ws.once('open', () => ws.send(JSON.stringify({
      id: 'resident',
      requests: [
        { selectedObjects: [{ objectType: 'ItonamiAppScreen', primaryKey: { screenId: 's1' } }], linkTypes: ['reviews'] },
        { selectedObjects: [{ objectType: 'ItonamiReviewItem', primaryKey: { reviewId: 'r1' } }], linkTypes: ['screen'] },
      ],
    })));
  });
  assert.equal(denied.type, 'subscribeResponses');
  assert.deepEqual(denied.responses.map((row: Json) => row.errors[0].errorName), ['LinkTypeNotFound', 'ObjectTypeNotFound']);
});

// G8: Actions from browser pages stay closed on the public Worker (AWAI-4238,
// permanent common spec). From an allowed Origin, with a token that carries
// the write scope, the Worker answers 403 BrowserActionNotAllowed to the
// preflight, the actual POST and a VALIDATE_ONLY POST alike.
test('G8: Worker actions/{a}/apply refuses browser preflight, POST and VALIDATE_ONLY with 403 BrowserActionNotAllowed', async () => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const env = {
    FOUNDRY_ONTOLOGY_RID: 'ri.ontology.main.ontology.4e27b225-e842-4ae0-bf16-7661adca2713',
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'test' }] }),
    FOUNDRY_BROWSER_ORIGIN: 'https://example.com',
  };
  const bearer = await new SignJWT({ scope: 'api:ontologies-read api:ontologies-write', client_id: 'test-user' })
    .setProtectedHeader({ alg: 'ES256', kid: 'test', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com').setSubject('test-user')
    .setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const url = 'https://yataverse.com/api/v2/ontologies/yataverse/actions/importCar/apply';
  const body = (mode?: string) => JSON.stringify({ parameters: { carBase64: '' }, ...(mode ? { options: { mode } } : {}) });
  for (const origin of ['https://example.com', 'http://127.0.0.1:5173', 'http://localhost:1420', 'tauri://localhost', 'http://tauri.localhost']) {
    const requests = {
      preflight: new Request(url, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, content-type' } }),
      post: new Request(url, { method: 'POST', headers: { origin, authorization: `Bearer ${bearer}`, 'content-type': 'application/json' }, body: body() }),
      validateOnly: new Request(url, { method: 'POST', headers: { origin, authorization: `Bearer ${bearer}`, 'content-type': 'application/json' }, body: body('VALIDATE_ONLY') }),
    };
    for (const [kind, request] of Object.entries(requests)) {
      const response = await handle(request, env);
      assert.equal(response.status, 403, `${origin} ${kind}`);
      assert.equal((await response.json()).errorName, 'BrowserActionNotAllowed', `${origin} ${kind}`);
      assert.equal(response.headers.get('access-control-allow-origin'), null, `${origin} ${kind}`);
    }
  }
});
