// item 876: regression tests of the ledger Durable Object in local workerd (miniflare).
//   pnpm --dir scripts/agent-id-bench install --ignore-workspace --frozen-lockfile
//   node --test scripts/agent-id-bench/workerd.test.mts
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { on, once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { request as requestHttp } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { __EXPERIMENTAL__NOT_SUPPORTED_YET__getBulkLinks as getBulkLinks,
  __EXPERIMENTAL__NOT_SUPPORTED_YET__linkSubscriptions } from '@osdk/api/unstable';
import { createAttachmentUpload, createClient, createPlatformClient, createScenario, withScenario } from '@osdk/client';
import { OntologiesV2, OntologyObjectSets, OntologyScenarios } from '@osdk/foundry.ontologies';
import { execute as executeOntologyQuery } from '@osdk/foundry.ontologies/Query';
import { get as getOntologyQueryType, getByRidBatch as getOntologyQueryTypeBatch, list as listOntologyQueryTypes } from '@osdk/foundry.ontologies/QueryType';
import { aggregate as aggregateObjects, list as listObjects, loadLinks as loadLinksByType, search as searchObjects } from '@osdk/foundry.ontologies/OntologyObjectV2';
import { listLinkedObjects } from '@osdk/foundry.ontologies/LinkedObjectV2';
import { search as searchActionTypes } from '@osdk/foundry.ontologies/ActionTypeV2';
import { search as searchActionDetails } from '@osdk/foundry.ontologies/ActionTypeFullMetadata';
import { streamPoints } from '@osdk/foundry.ontologies/TimeSeriesPropertyV2';
import WebSocket from 'ws';
import { __EXPERIMENTAL__NOT_SUPPORTED_YET__executeStreamingFunction as streamingFunction } from '@osdk/api/unstable';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { Branches, Datasets, Files, Transactions } from '@osdk/foundry.datasets';
import { assertOntologySqlParameterTransport } from '../../test/foundry/ontology-sql-parameter-fixture.mts';
import { assertSavedSqlFormats } from '../../test/foundry/saved-sql-fixture.mts';
import { startFunctionExecutionCoordinator } from '../../src/osdk/function-execution-coordinator.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../../src/ontology.mts';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { page } from '../../src/osdk/query.mts';
import { assertAsyncFunctionsV2, assertFunctionsV2, assertGeneratedQuerySdk, assertOntologyQueryCatalog, assertOntologyQueryVersions, branchRid, deferredName, Execution, globalName, preview, Query, sqlName, sqlPriceFunction } from '../../test/foundry/functions-query-fixture.mts';
import { assertFunctionValueTypes, ValueType, VersionId } from '../../test/foundry/function-value-types-fixture.mts';
import { previousValueType, valueTypeCatalog, valueTypeRid } from '../../test/foundry/function-value-types-model.mts';
import { fakeB2, start } from './harness.mts';
import { assertPrivateCarRoutes, carReader, privateCarFixture } from '../../test/foundry/private-ontology-car-fixture.mts';
import { accessScopes, assertPrivateAccessView, privateAccessFixture, restrictedReader } from '../../test/foundry/private-access-view-fixture.mts';
import { assertPrivateMarkings, privateMarkingsFixture } from '../../test/foundry/private-property-markings-fixture.mts';
import { assertPrivateBranches, branchScopes, privateBranchesFixture } from '../../test/foundry/private-branch-fixture.mts';
import { assertPrivateScenario, createScenarioRevisionFixture, editScenarioFixture, privateScenarioFixture, scenarioOtherClient, scenarioOtherSubject, scenarioScopes } from '../../test/foundry/private-scenario-fixture.mts';
import { DEFAULT_LIMITS } from '../../worker/src/agent-identity.mts';
import { child as stagedChild, functionBranchRid, setLabel as stagedSetLabel, staged, stagedSnapshot, sqlFunctions as stagedSqlFunctions } from '../../test/foundry/worker-staged-fixture.mts';

const now = Date.now();
const many = (n, f) => Promise.all(Array.from({ length: n }, (_, i) => f(i)));

async function readRevision(coordinator) {
  const value = await coordinator.getRevision();
  return value && { revision: value.revision, envelope: value.envelope, expiresAt: value.expiresAt };
}

async function watchWire(origin: string, ontology: string, token: string, stream: string, query?: Record<string, string>) {
  const url = new URL(`/api/v2/ontologySubscriptions/ontologies/${ontology}/${stream}`, origin.replace(/^http/, 'ws'));
  if (query) url.search = new URLSearchParams(query).toString();
  const socket = new WebSocket(url, [`Bearer-${token}`]);
  const messages = on(socket, 'message', { close: ['close'] });
  await once(socket, 'open');
  return {
    socket,
    send: (id: string, requests: unknown[]) => socket.send(JSON.stringify({ id, requests })),
    next: async () => JSON.parse(String((await messages.next()).value[0])),
  };
}

test('official SDKs read encrypted private Ontology CARs without publishing their blocks', { timeout: 15000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (clientId: string) => new SignJWT({
    scope: 'api:ontologies-read api:sql-queries-execute', client_id: clientId,
  }).setProtectedHeader({ alg: 'ES256', kid: 'private-car', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(carReader.subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const fixture = await privateCarFixture('ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222');
  const b2 = fakeB2();
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const { mf } = await start({
    ...fixture.configuration,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'private-car' }] }),
  }, b2);
  t.after(() => mf.dispose());
  const fetcher: typeof fetch = (input, init) => mf.dispatchFetch(input, init);
  await assertPrivateCarRoutes(fetcher, fixture, await issue(carReader.clientId), await issue('other-app'));
});

test('official SDKs read only granted rows and cells of a private CAR through workerd', { timeout: 15000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = clientId => new SignJWT({ scope: accessScopes, client_id: clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'private-view', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(carReader.subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const fixture = await privateAccessFixture('ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222');
  const b2 = fakeB2();
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const { mf } = await start({
    ...fixture.configuration,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'private-view' }] }),
  }, b2);
  t.after(() => mf.dispose());
  const fetcher: typeof fetch = (input, init) => mf.dispatchFetch(input, init);
  await assertPrivateAccessView(fetcher, fixture.ontologyRid, await issue(restrictedReader.clientId), await issue(carReader.clientId));
});

test('official SDKs decode private property markings and receive only the current page through workerd', { timeout: 15000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (clientId: string) => new SignJWT({ scope: 'api:ontologies-read', client_id: clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'private-markings', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(carReader.subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const fixture = await privateMarkingsFixture('ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222');
  const b2 = fakeB2();
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const { mf } = await start({
    ...fixture.configuration,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'private-markings' }] }),
  }, b2);
  t.after(() => mf.dispose());
  const fetcher: typeof fetch = (input, init) => mf.dispatchFetch(input, init);
  await assertPrivateMarkings(fetcher, fixture.ontologyRid, await issue(restrictedReader.clientId), await issue(carReader.clientId));
});

test('official SDKs isolate private branch rows, cells and markings through workerd', { timeout: 15000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (clientId: string) => new SignJWT({ scope: branchScopes, client_id: clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'private-branches', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(carReader.subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const fixture = await privateBranchesFixture('ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222');
  const b2 = fakeB2();
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const { mf } = await start({
    ...fixture.configuration,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'private-branches' }] }),
  }, b2);
  t.after(() => mf.dispose());
  const fetcher: typeof fetch = (input, init) => mf.dispatchFetch(input, init);
  await assertPrivateBranches(fetcher, fixture.ontologyRid, await issue(restrictedReader.clientId), await issue(carReader.clientId));
});

test('official SDK reauthorizes the selected private Scenario revision through workerd', { timeout: 18000 }, async t => {
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'private-scenario-'));
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = ({ clientId, subject }: { clientId: string; subject: string }) =>
    new SignJWT({ scope: scenarioScopes, client_id: clientId })
      .setProtectedHeader({ alg: 'ES256', kid: 'private-scenario', typ: 'at+jwt' })
      .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
      .setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const full = await issue(carReader);
  const restricted = await issue(restrictedReader);
  const otherClient = await issue(scenarioOtherClient);
  const otherSubject = await issue(scenarioOtherSubject);
  const fixture = await privateScenarioFixture('ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222');
  const b2 = fakeB2();
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const initial = {
    ...fixture.configuration,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'private-scenario' }] }),
  };
  let running = await start(initial, b2, directory);
  t.after(async () => { await running.mf.dispose(); await rm(directory, { recursive: true, force: true }); });
  const fetcher: typeof fetch = (input, init) => running.mf.dispatchFetch(input, init);
  const scenarioRid = await createScenarioRevisionFixture(fetcher, fixture.ontologyRid, full);
  const namespace = await running.mf.getDurableObjectNamespace('FOUNDRY_SCENARIO_REVISIONS');
  const stored = await readRevision(namespace.get(namespace.idFromName(scenarioRid)));
  assert.ok(stored?.revision);
  await running.mf.dispose();
  running = await start({ ...initial, FOUNDRY_PRIVATE_SNAPSHOTS: fixture.config(scenarioRid, stored.revision) }, b2, directory);
  const { body, pageToken } = await assertPrivateScenario(fetcher, fixture.ontologyRid, scenarioRid, { full, restricted, otherClient, otherSubject });
  const origin = (await running.mf.ready).origin;
  const objectReady = Promise.withResolvers<void>();
  const objectUpdates = [];
  const objectClosed = Promise.withResolvers<unknown>();
  const client = withScenario(createClient(origin, fixture.ontologyRid, async () => restricted, undefined, fetcher), scenarioRid);
  const objectWatch = client(stagedChild).subscribe({
    onSuccessfulSubscription: () => objectReady.resolve(),
    onChange: update => objectUpdates.push(update),
    onError: error => { objectReady.reject(error); objectClosed.resolve(error); },
  });
  const linkSocket = await watchWire(origin, fixture.ontologyRid, restricted, 'linkTypeSubscriptions', { scenarioRid });
  t.after(() => linkSocket.socket.terminate());
  const linkRequest = { selectedObjects: [{ objectType: 'Parent', primaryKey: { id: 'p' } }], linkTypes: ['children'] };
  try {
    linkSocket.send('start', [linkRequest]);
    const { responses: [link] } = await linkSocket.next();
    assert.equal(link.type, 'success');
    await objectReady.promise;
    await editScenarioFixture(fetcher, fixture.ontologyRid, full, scenarioRid);
    const cause = { type: 'error', error: 'RestrictedOntologySnapshot', args: [] };
    assert.deepEqual(await linkSocket.next(), { type: 'subscriptionClosed', id: link.id, cause });
    assert.deepEqual(await objectClosed.promise, { subscriptionClosed: true, error: cause });
    assert.deepEqual(objectUpdates, []);
  } finally {
    await objectWatch.unsubscribe();
  }
  const platform = createPlatformClient('https://yataverse.com', async () => restricted, undefined, fetcher);
  await assert.rejects(OntologyObjectSets.load(platform, fixture.ontologyRid, { ...body, pageToken }, { scenarioRid }),
    { errorName: 'RestrictedOntologySnapshot' });
});


test('private publication subscriptions emit only current authorized object and link changes', { timeout: 20000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.f53e8e64-d061-4f20-85dc-07ec68bb9b33';
  const publisher = 'restricted-view-publisher';
  const branch = 'ri.branch.main.branch.restricted-live';
  const key = randomBytes(32).toString('base64url');
  async function revision(label: string, hidden: boolean, linked: string) {
    return privateCarFixture(ontology, buildOntologySnapshot({
      id: 'private-live-publication',
      objectTypes: [
        { id: 'Parent', key: ['id'], attributes: { id: 'string' } },
        { id: 'Child', key: ['id'], attributes: { id: 'string', label: 'string', secret: 'string' } },
      ],
      connectors: [{ id: 'parents', objectType: 'Parent' }, { id: 'children', objectType: 'Child' }],
      facts: [
        { connectorId: 'parents', id: 'p' },
        { connectorId: 'children', id: 'shared', label, secret: hidden ? 'unreadable' : 'old secret' },
        { connectorId: 'children', id: 'next', label: linked === 'next' ? label : 'next', secret: 'next secret' },
        ...(hidden ? [{ connectorId: 'children', id: 'hidden', label: 'private row', secret: 'hidden secret' }] : []),
      ],
      relations: [{ sourceObjectType: 'Parent', targetObjectType: 'Child', sourceRelationApiName: 'children',
        targetRelationApiName: 'parents', links: [
          { source: 'p', target: linked }, ...(hidden ? [{ source: 'p', target: 'hidden' }] : []),
        ] }],
      branches: { lab: { rid: branch, modifies: [
        { objectType: 'Child', primaryKey: 'shared', properties: { label: `${label} (lab)` } },
      ] } },
    }), key);
  }
  const [initial, hidden, visible, stale, denied] = await Promise.all([
    revision('before', false, 'shared'), revision('before', true, 'shared'), revision('after', true, 'next'),
    revision('stale', true, 'next'), revision('denied', true, 'shared'),
  ]);
  const publisherGrant = { subject: publisher, clientId: publisher };
  const view = (child: string) => ({ rows: [
    { objectType: 'Parent', primaryKey: 'p', properties: [] },
    { objectType: 'Child', primaryKey: child, properties: ['label'] },
  ] });
  const grant = (child: string) => ({ ...restrictedReader, view: view(child), branches: { lab: view('shared') } });
  const cars = [initial, hidden, visible, stale, denied];
  const b2 = fakeB2();
  for (const car of cars) b2.objects.set('/bucket/ipld/' + car.storeKey, car.encrypted);
  const refreshEntered = Promise.withResolvers<void>();
  const releaseRefresh = Promise.withResolvers<void>();
  const hiddenRead = Promise.withResolvers<void>();
  let staleReads = 0;
  let hiddenReads = 0;
  const outbound = b2.outbound;
  b2.outbound = async request => {
    const path = new URL(request.url).pathname;
    if (request.method === 'GET') {
      // The publisher reads the encrypted candidate first. The next read evaluates the subscription.
      if (path.endsWith(hidden.storeKey) && ++hiddenReads === 2) hiddenRead.resolve();
      if (path.endsWith(stale.storeKey) && ++staleReads === 2) {
        refreshEntered.resolve();
        await releaseRefresh.promise;
      }
    }
    return outbound(request);
  };

  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (subject: string, clientId: string, scope: string) => new SignJWT({ scope, client_id: clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'private-live', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const read = await issue(restrictedReader.subject, restrictedReader.clientId, 'api:ontologies-read');
  const other = await issue(restrictedReader.subject, 'ungranted-client', 'api:ontologies-read');
  const publish = await issue(publisher, publisher, 'api:ontologies-read api:ontologies-write');
  const { mf } = await start({
    ...initial.configuration,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'private-live' }] }),
    FOUNDRY_PUBLICATIONS_ENABLED: 'true', FOUNDRY_PUBLICATION_CLIENT_ID: publisher,
    FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS: cars.slice(1).map(car => car.snapshot.basisCid).join(','),
    FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify(Object.fromEntries(cars.map(car => [
      car.snapshot.basisCid,
      car === denied ? [publisherGrant] : [publisherGrant, grant(car === visible || car === stale ? 'next' : 'shared')],
    ]))),
  }, b2);
  t.after(() => mf.dispose());
  const origin = (await mf.ready).origin;
  const fetcher: typeof fetch = (input, init) => mf.dispatchFetch(input, init);
  async function put(car: typeof initial, expectedRevision: string | null) {
    const response = await fetcher(`https://yataverse.com/api/v2/ontologies/${ontology}/publications/main`, {
      method: 'PUT', headers: { authorization: `Bearer ${publish}`, 'content-type': 'application/json' },
      body: JSON.stringify({ basisCid: car.snapshot.basisCid, expectedRevision }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).revision;
  }

  const request = { objectSet: { type: 'base', objectType: 'Child' }, propertySet: ['label', 'secret'] };
  const otherSocket = await watchWire(origin, ontology, other, 'streamSubscriptions');
  try {
    otherSocket.send('denied', [request]);
    assert.deepEqual((await otherSocket.next()).responses, [
      { type: 'error', errors: [{ error: 'SnapshotPermissionDenied', args: [] }] },
    ]);
  } finally {
    otherSocket.socket.terminate();
  }
  const raw = await watchWire(origin, ontology, read, 'streamSubscriptions');
  try {
    raw.send('start', [request]);
    const { responses: [sub] } = await raw.next();
    assert.equal(sub.type, 'success');
    const hiddenRevision = await put(hidden, null);
    await hiddenRead.promise;
    raw.send('barrier', [request]);
    assert.deepEqual(await raw.next(), { type: 'subscribeResponses', id: 'barrier', responses: [sub] });

    const sdk = createClient(origin, ontology, async () => read, { UNSTABLE_DO_NOT_USE_BRANCH: branch }, fetcher);
    const objectReady = Promise.withResolvers<void>();
    const objectChange = Promise.withResolvers<unknown[]>();
    const objectWatch = sdk(stagedChild).subscribe({
      onSuccessfulSubscription: () => objectReady.resolve(),
      onChange: event => objectChange.resolve([event.state, event.object.$primaryKey, event.object.label, event.object.secret ?? null]),
      onError: error => { objectReady.reject(error); objectChange.reject(error); },
    }, { properties: ['label', 'secret'] });
    const linkReady = Promise.withResolvers<void>();
    const linkChange = Promise.withResolvers<void>();
    const edges: unknown[][] = [];
    const mainSdk = createClient(origin, ontology, async () => read, undefined, fetcher);
    const linkWatch = mainSdk(__EXPERIMENTAL__NOT_SUPPORTED_YET__linkSubscriptions).subscribeToLinks(
      { type: 'object', apiName: 'Parent' }, {
        links: ['children'], objects: ['p'], listener: {
          onSuccessfulSubscription: () => linkReady.resolve(),
          onChange: event => { if (edges.push([event.state, event.target.$primaryKey]) === 2) linkChange.resolve(); },
          onError: error => { linkReady.reject(error); linkChange.reject(error); },
        },
      },
    );
    let visibleRevision;
    try {
      await Promise.all([objectReady.promise, linkReady.promise]);
      visibleRevision = await put(visible, hiddenRevision);
      const changes = await raw.next();
      assert.equal(changes.type, 'objectSetChanged');
      const [removed, added] = changes.updates;
      assert.equal(changes.updates.length, 2);
      assert.deepEqual(removed, { type: 'object', state: 'REMOVED',
        object: { __apiName: 'Child', __primaryKey: 'shared', id: 'shared' } });
      assert.deepEqual([added.state, added.object.__primaryKey, added.object.label, added.object.secret ?? null],
        ['ADDED_OR_UPDATED', 'next', 'after', null]);
      const [object] = await Promise.all([objectChange.promise, linkChange.promise]);
      assert.deepEqual(object, ['ADDED_OR_UPDATED', 'shared', 'after (lab)', null]);
      assert.deepEqual(edges, [['REMOVED', 'shared'], ['ADDED', 'next']]);
    } finally {
      await objectWatch.unsubscribe();
      await linkWatch.unsubscribe();
    }

    const staleRevision = await put(stale, visibleRevision);
    await refreshEntered.promise;
    await put(denied, staleRevision);
    releaseRefresh.resolve();
    assert.deepEqual(await raw.next(), { type: 'subscriptionClosed', id: sub.id,
      cause: { type: 'error', error: 'SnapshotPermissionDenied', args: [] } });
  } finally {
    releaseRefresh.resolve();
    raw.socket.terminate();
  }
});

test('workerd scopes stored SQL results and cancellation to the OAuth client', { timeout: 15000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (clientId: string, scope = 'api:sql-queries-execute api:sql-queries-read') => new SignJWT({ scope, client_id: clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'sql-scope', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject('sql-reader').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const owner = await issue('client-a');
  const otherClient = await issue('client-b');
  const executeOnly = await issue('client-a', 'api:sql-queries-execute');
  const readOnly = await issue('client-a', 'api:sql-queries-read');
  const snapshot = stagedSnapshot();
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222',
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'sql-scope' }] }),
  }, b2);
  t.after(() => mf.dispose());
  const sdk = (bearer: string) => createPlatformClient('https://yataverse.com', async () => bearer, undefined,
    (input, init) => mf.dispatchFetch(input, init));
  await assertSavedSqlFormats(sdk(executeOnly), sdk(readOnly), "FROM Child WHERE id = 'old'");
  const sql = (path, bearer, options: RequestInit = {}) => mf.dispatchFetch('https://yataverse.com/api/v2/sqlQueries/' + path, {
    ...options, headers: { authorization: `Bearer ${bearer}`, ...options.headers },
  });
  const submitted = await sql('execute', owner, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: "SELECT label FROM Child WHERE id = 'old'" }),
  });
  assert.equal(submitted.status, 200);
  const { queryId } = await submitted.json();
  for (const [operation, method] of [['getStatus', 'GET'], ['getResults', 'GET'], ['cancel', 'POST']]) {
    const denied = await sql(`${queryId}/${operation}`, otherClient, { method });
    assert.equal(denied.status, 404);
    assert.equal((await denied.json()).errorName, 'SqlQueryNotFound');
  }
  const status = await sql(`${queryId}/getStatus`, owner);
  assert.equal((await status.json()).status.type, 'succeeded');
  const arrow = await sql(`${queryId}/getResults?format=arrow`, owner);
  assert.equal(arrow.status, 200);
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await arrow.arrayBuffer())).rows, [{ label: 'before' }]);
});


test('saved SQL returns authorized Arrow, CSV and status after a Worker restart', { timeout: 20000 }, async t => {
  const fixture = await privateAccessFixture('ri.ontology.main.ontology.e7c65991-337a-4571-8a2c-2a8d554830e1');
  const b2 = fakeB2();
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const outbound = b2.outbound;
  let storageDown = false;
  b2.outbound = req => storageDown && req.method === 'PUT' && new URL(req.url).pathname.includes('/foundry-sql-results/')
    ? Promise.resolve(new Response(null, { status: 503 })) : outbound(req);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (subject: string, clientId: string) => new SignJWT({ scope: accessScopes, client_id: clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'durable-sql', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const owner = await issue(restrictedReader.subject, restrictedReader.clientId);
  const otherApp = await issue(restrictedReader.subject, carReader.clientId);
  const otherSubject = await issue('another-sql-reader', restrictedReader.clientId);
  const config = {
    ...fixture.configuration,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'durable-sql' }] }),
    FOUNDRY_SQL_RESULT_KEY: randomBytes(32).toString('base64url'),
  };
  let running = await start(config, b2);
  t.after(() => running.mf.dispose());
  async function restart(extra: Record<string, string | undefined> = {}) {
    await running.mf.dispose();
    const bindings = Object.fromEntries(Object.entries({ ...config, ...extra }).filter(([, value]) => value !== undefined));
    running = await start(bindings, b2);
  }
  const base = 'https://yataverse.com';
  const fetcher: typeof fetch = (input, init) => running.mf.dispatchFetch(input, init);
  const sdk = (token: string) => createPlatformClient(base, async () => token, undefined, fetcher);
  const client = sdk(owner);
  const request = (path: string, init: RequestInit = {}) => fetcher(`${base}/api/v2/sqlQueries/${path}`, {
    ...init, headers: { authorization: `Bearer ${owner}`, ...init.headers },
  });
  const query = 'SELECT id, label, 9007199254740993L AS exact FROM Child ORDER BY id';
  const submit = async (serializationFormat: 'ARROW' | 'CSV') => {
    const submitted = await SqlQueries.execute(client, { query, serializationFormat });
    assert.equal(submitted.type, 'succeeded');
    assert.match(submitted.queryId, /^ysq1-/);
    return submitted.queryId;
  };
  async function assertStorageUnavailable(response: Response) {
    assert.equal(response.status, 503);
    assert.equal((await response.json()).errorName, 'SqlQueryStorageUnavailable');
  }
  storageDown = true;
  await assertStorageUnavailable(await request('execute', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query }),
  }));
  assert.equal([...b2.objects.keys()].filter(key => key.includes('/foundry-sql-results/')).length, 0);
  storageDown = false;
  const arrowId = await submit('ARROW');
  const csvId = await submit('CSV');
  const failed = await request('execute', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: 'SELECT label FROM MissingTable' }),
  });
  assert.equal(failed.status, 400);
  const { queryId: failedId } = await failed.json();
  assert.match(failedId, /^ysq1-/);

  const resultRecords = [...b2.objects.entries()].filter(([k]) => k.includes('/foundry-sql-results/'));
  assert.equal(resultRecords.length, 3);
  for (const [path, envelope] of resultRecords) {
    assert.match(path, /\/foundry-sql-results\/[0-9a-f]{64}$/);
    assert.match(new TextDecoder().decode(envelope), /^[-\w]+\.\.[-\w]+\.[-\w]+\.[-\w]+$/);
    const publicResponse = await fetcher(`${base}/ipfs/${path.split('/').at(-1)}`);
    assert.equal(publicResponse.status, 400);
    await publicResponse.body?.cancel();
  }

  await restart();
  for (const id of [arrowId, csvId]) assert.equal((await SqlQueries.getStatus(client, id)).type, 'succeeded');
  assert.equal((await SqlQueries.getStatus(client, failedId)).type, 'failed');
  await SqlQueries.cancel(client, arrowId);
  const expectedRows = [{ id: 'old', label: null, exact: '9007199254740993' },
    { id: 'second', label: 'visible-property', exact: '9007199254740993' }];
  const arrow = await SqlQueries.getResults(client, arrowId);
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await arrow.arrayBuffer())).rows, expectedRows);
  const csv = await SqlQueries.getResults(client, csvId);
  assert.equal(await csv.text(), 'id,label,exact\r\nold,,9007199254740993\r\nsecond,visible-property,9007199254740993\r\n');
  const json = await request(`${arrowId}/getResults?format=json`);
  assert.deepEqual((await json.json()).rows, expectedRows);
  for (const token of [otherApp, otherSubject]) {
    for (const operation of [SqlQueries.getStatus, SqlQueries.getResults, SqlQueries.cancel]) {
      await assert.rejects(operation(sdk(token), arrowId), { statusCode: 404, errorName: 'SqlQueryNotFound' });
    }
  }

  const [first, second] = resultRecords;
  b2.objects.set(first[0], second[1]);
  await assertStorageUnavailable(await request(`${arrowId}/getStatus`));
  b2.objects.set(first[0], first[1]);

  await restart({ FOUNDRY_PRIVATE_SNAPSHOTS: fixture.access(fixture.rows.filter(row => row.primaryKey !== 'old')) });
  await assert.rejects(SqlQueries.getResults(client, arrowId), { errorName: 'ReadQueryInputsPermissionDenied' });
  await restart({ READ_DENY_CIDS: fixture.snapshot.blockCids.facts });
  await assert.rejects(SqlQueries.getStatus(client, arrowId), { statusCode: 451 });
  await restart({ FOUNDRY_SQL_RESULT_KEY: undefined });
  await assertStorageUnavailable(await request(`${arrowId}/getResults`));
});


test('asynchronous saved SQL shares status, polling and cancellation across independent Workers', { timeout: 20000 }, async t => {
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'saved-sql-executions-'));
  const key = randomBytes(32).toString('base64url');
  let coordinator = await startFunctionExecutionCoordinator({ directory, key });
  const workers = [];
  const releases: Array<() => void> = [];
  t.after(async () => {
    for (const release of releases) release();
    await Promise.all(workers.map(worker => worker.dispose()));
    await coordinator.close();
    await rm(directory, { recursive: true, force: true });
  });

  const fixture = await privateAccessFixture('ri.ontology.main.ontology.01c312b7-2e4a-41af-9c3d-93ccc54e5f55');
  const b2 = fakeB2();
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const host = 'sql-execution-node.yataverse.test';
  let gate: { entering: () => void; resume: Promise<void> } | undefined;
  const finishResponses = new Map<string, (outcome: string) => void>();
  const statusRequests = new Map<string, () => void>();
  const egress = { ...b2, outbound: async request => {
    const url = new URL(request.url);
    if (url.hostname === host) {
      const body = await request.arrayBuffer();
      const response = await fetch(new URL(url.pathname, coordinator.url), { method: 'POST', headers: request.headers, body });
      if (url.pathname === '/v1/saved-sql-executions/status') {
        const { id } = JSON.parse(new TextDecoder().decode(body));
        statusRequests.get(id)?.();
      }
      if (url.pathname === '/v1/saved-sql-executions/finish') {
        const { id } = JSON.parse(new TextDecoder().decode(body));
        const result = await response.clone().json();
        finishResponses.get(id)?.(result.outcome.type);
      }
      return response;
    }
    if (gate && request.method === 'PUT' && url.pathname.includes('/foundry-sql-results/')) {
      const active = gate;
      gate = undefined;
      active.entering();
      await active.resume;
    }
    return b2.outbound(request);
  } };
  const blockNextWrite = () => {
    const entering = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    gate = { entering: entering.resolve, resume: resume.promise };
    releases.push(resume.resolve);
    return { entered: entering.promise, release: resume.resolve };
  };
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (subject: string, clientId: string) => new SignJWT({ scope: accessScopes, client_id: clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'async-sql', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const bindings = {
    ...fixture.configuration,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'async-sql' }] }),
    FOUNDRY_SQL_RESULT_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_SQL_ASYNC_ENABLED: 'true',
    FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://' + host,
    FOUNDRY_EXECUTION_COORDINATOR_KEY: key,
  };
  const first = (await start(bindings, egress)).mf;
  workers.push(first);
  const second = (await start(bindings, egress)).mf;
  workers.push(second);
  const bearer = await issue(restrictedReader.subject, restrictedReader.clientId);
  const client = (worker, token = bearer) => createPlatformClient('https://yataverse.com', async () => token, undefined,
    (request, init) => worker.dispatchFetch(request, init));
  const producer = client(first);
  const observer = client(second);
  const other = client(second, await issue(restrictedReader.subject, carReader.clientId));
  async function submit(query = 'SELECT id, label FROM Child ORDER BY id') {
    const answer = await SqlQueries.execute(producer, { query });
    assert.equal(answer.type, 'running');
    assert.match(answer.queryId, /^ysa1-/);
    return answer.queryId;
  }

  const blocked = blockNextWrite();
  const canceled = await submit();
  await blocked.entered;
  assert.equal((await SqlQueries.getStatus(observer, canceled)).type, 'running');
  await assert.rejects(SqlQueries.getStatus(other, canceled), { statusCode: 404, errorName: 'SqlQueryNotFound' });
  await assert.rejects(SqlQueries.cancel(other, canceled), { statusCode: 404, errorName: 'SqlQueryNotFound' });

  const pollingCanceled = assert.rejects(SqlQueries.getResults(observer, canceled), { errorName: 'QueryCanceled' });
  await SqlQueries.cancel(observer, canceled);
  assert.equal((await SqlQueries.getStatus(producer, canceled)).type, 'canceled');
  await pollingCanceled;
  const lateFinish = Promise.withResolvers<string>();
  finishResponses.set(canceled.slice('ysa1-'.length), lateFinish.resolve);
  blocked.release();
  assert.equal(await lateFinish.promise, 'canceled');
  await assert.rejects(SqlQueries.getResults(observer, canceled), { errorName: 'QueryCanceled' });

  const waiting = blockNextWrite();
  const completed = await submit();
  await waiting.entered;
  let settled = false;
  let polls = 0;
  const repolled = Promise.withResolvers<void>();
  const executionId = completed.slice('ysa1-'.length);
  statusRequests.set(executionId, () => { if (++polls === 2) repolled.resolve(); });
  const result = SqlQueries.getResults(observer, completed).finally(() => { settled = true; });
  // Only the result reader polls while the background Worker is blocked in the PUT.
  await repolled.promise;
  statusRequests.delete(executionId);
  assert.equal(settled, false);
  waiting.release();
  const arrow = await result;
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await arrow.arrayBuffer())).rows,
    [{ id: 'old', label: null }, { id: 'second', label: 'visible-property' }]);
  await SqlQueries.cancel(observer, completed);
  assert.equal((await SqlQueries.getStatus(producer, completed)).type, 'succeeded');

  await coordinator.close();
  coordinator = await startFunctionExecutionCoordinator({ directory, key });
  assert.equal((await SqlQueries.getStatus(observer, completed)).type, 'succeeded');
  assert.equal((await SqlQueries.getStatus(observer, canceled)).type, 'canceled');

  const revoked = (await start({ ...bindings,
    FOUNDRY_PRIVATE_SNAPSHOTS: fixture.access(fixture.rows.filter(row => row.primaryKey !== 'old')),
  }, egress)).mf;
  workers.push(revoked);
  await assert.rejects(SqlQueries.getStatus(client(revoked), completed), { errorName: 'ReadQueryInputsPermissionDenied' });
  await assert.rejects(SqlQueries.getResults(client(revoked), completed), { errorName: 'ReadQueryInputsPermissionDenied' });
  await assert.rejects(SqlQueries.cancel(client(revoked), completed), { errorName: 'ReadQueryInputsPermissionDenied' });

  const invalid = await submit('SELECT label FROM MissingTable');
  const failed = await second.dispatchFetch(`https://yataverse.com/api/v2/sqlQueries/${invalid}/getResults`, {
    headers: { authorization: `Bearer ${bearer}` },
  });
  assert.equal(failed.status, 500);
  assert.equal((await failed.json()).errorName, 'QueryFailed');
  assert.equal((await SqlQueries.getStatus(observer, invalid)).type, 'failed');
});


test('Foundry Dataset transaction staging and lifecycle transitions survive restart through the official SDK', { timeout: 30000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.4d3ce075-5d95-4cd1-afd6-feb1b59d4a72';
  const rid = 'ri.foundry.main.dataset.4b655e46-b08c-4dcb-9c26-b882215f2249';
  const oldHead = 'ri.foundry.main.transaction.47532637-2f94-438c-b13c-da44b3a09679';
  const testBranch = 'pilot/2026';
  const key = randomBytes(32).toString('base64url');
  const fixture = await privateCarFixture(ontology, buildOntologySnapshot({
    id: 'transaction-base',
    datasetFileChanges: { files: [{
      path: 'base.txt', bytes: new TextEncoder().encode('published'), updatedTime: '2026-01-01T00:00:00Z',
    }] },
  }), key);
  const b2 = fakeB2();
  let badReadback: string | undefined;
  let failCarPut = false;
  const egress = { ...b2, outbound: async (request: Request) => {
    if (badReadback && request.method === 'GET'
        && new URL(request.url).pathname.includes('/foundry-dataset-transactions/' + rid + '/' + badReadback + '/')) {
      return new Response('corrupted encrypted CAR');
    }
    if (failCarPut && request.method === 'PUT' && new URL(request.url).pathname.includes('/foundry-dataset-transactions/')) {
      return new Response(null, { status: 503 });
    }
    return b2.outbound(request);
  } };
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const otherWriter = { ...carReader, clientId: 'same-subject-other-app' };
  const readOnly = { ...carReader, clientId: 'reader-only' };
  const restricted = { ...restrictedReader, view: { rows: [] } };
  const readers = [carReader, otherWriter, readOnly, restricted];
  const issue = (identity = carReader, scope = 'api:datasets-read api:datasets-write') => new SignJWT({ scope, client_id: identity.clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'dataset-lifecycle', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(identity.subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const snapshot = {
    basisCid: fixture.snapshot.basisCid, table: 'files', parentTransactionRid: null,
    transactionMetadata: { transactionType: 'SNAPSHOT', createdTime: '2026-01-01T00:00:00Z' },
  };
  const bindings = {
    ...fixture.configuration,
    FOUNDRY_DATASET_TRANSACTION_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'dataset-lifecycle' }] }),
    FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({ [fixture.snapshot.basisCid]: readers }),
    FOUNDRY_SQL_DATASETS: JSON.stringify([{
      rid, path: '/Pilot/Files', readers, writers: [carReader, otherWriter, restricted],
      branches: {
        master: { ...snapshot, transactionRid: oldHead },
        [testBranch]: snapshot,
      },
    }]),
  };
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'dataset-lifecycle-'));
  let running: Awaited<ReturnType<typeof start>> | undefined;
  t.after(async () => {
    await running?.mf.dispose();
    await rm(directory, { recursive: true, force: true });
  });
  const token = await issue();
  const client = (jwt = token) => createPlatformClient('https://yataverse.com', async () => jwt, undefined,
    (input, init) => running!.mf.dispatchFetch(input, init));
  const sdk = client();
  running = await start(bindings, egress, directory);
  const base = 'https://yataverse.com/api/v2/datasets/' + rid + '/transactions';

  const [publicReader, scopeReader, viewReader, differentWriter] = await Promise.all([
    issue(readOnly), issue(carReader, 'api:datasets-read'), issue(restricted), issue(otherWriter),
  ]);
  await assert.rejects(Transactions.create(client(publicReader), rid, { transactionType: 'UPDATE' }), {
    errorName: 'CreateTransactionPermissionDenied', parameters: { datasetRid: rid },
  });
  await assert.rejects(Transactions.create(client(scopeReader), rid, { transactionType: 'UPDATE' }), {
    errorName: 'CreateTransactionPermissionDenied', parameters: { datasetRid: rid },
  });
  await assert.rejects(Transactions.create(client(viewReader), rid, { transactionType: 'UPDATE' }),
    { errorName: 'DatasetNotFound' });
  await assert.rejects(Transactions.create(sdk, rid, { transactionType: 'APPEND' }, { branchName: 'missing' }), {
    errorName: 'BranchNotFound', parameters: { datasetRid: rid, branchName: 'missing' },
  });
  await assert.rejects(Transactions.create(sdk, rid, { transactionType: 'APPEND' }, { branchName: '' }),
    { errorName: 'InvalidBranchName' });
  const browser = await running.mf.dispatchFetch(base, {
    method: 'POST', headers: { origin: 'http://localhost:5173', authorization: 'Bearer ' + token },
  });
  assert.equal(browser.status, 403);
  assert.equal((await browser.json()).errorName, 'BrowserDatasetWriteNotAllowed');

  const attempts = await Promise.allSettled([
    Transactions.create(sdk, rid, { transactionType: 'APPEND' }),
    Transactions.create(sdk, rid, { transactionType: 'UPDATE' }),
  ]);
  const [success] = attempts.filter(result => result.status === 'fulfilled');
  const [conflict] = attempts.filter(result => result.status === 'rejected');
  assert.ok(success);
  assert.equal(conflict?.reason?.errorName, 'OpenTransactionAlreadyExists');
  assert.deepEqual(conflict.reason.parameters, { datasetRid: rid, branchName: 'master' });
  const open = success.value;
  assert.equal(open.status, 'OPEN');
  assert.ok(Number.isFinite(Date.parse(open.createdTime)));
  assert.equal(open.closedTime, undefined);
  assert.deepEqual(await Transactions.get(sdk, rid, open.rid), open);
  await assert.rejects(Transactions.get(client(differentWriter), rid, open.rid), { errorName: 'TransactionNotFound' });
  await assert.rejects(Transactions.abort(client(differentWriter), rid, open.rid), { errorName: 'TransactionNotFound' });
  await assert.rejects(Transactions.abort(client(scopeReader), rid, open.rid), { errorName: 'AbortTransactionPermissionDenied' });
  await assert.rejects(Transactions.abort(sdk, rid, oldHead), {
    errorName: 'TransactionNotOpen',
    parameters: { datasetRid: rid, transactionRid: oldHead, transactionStatus: 'COMMITTED' },
  });
  const lab = await Transactions.create(sdk, rid, { transactionType: 'SNAPSHOT' }, { branchName: testBranch });
  assert.equal(lab.status, 'OPEN');
  await assert.rejects(Files.list(sdk, rid, { endTransactionRid: open.rid }), { errorName: 'TransactionNotFound' });

  await running.mf.dispose();
  running = undefined;
  running = await start(bindings, egress, directory);
  assert.deepEqual(await Transactions.get(sdk, rid, open.rid), open);
  await assert.rejects(Transactions.create(sdk, rid, { transactionType: 'UPDATE' }), { errorName: 'OpenTransactionAlreadyExists' });
  const aborted = await Transactions.abort(sdk, rid, open.rid);
  assert.equal(aborted.status, 'ABORTED');
  assert.equal(aborted.createdTime, open.createdTime);
  assert.ok(Date.parse(aborted.closedTime!) >= Date.parse(open.createdTime));
  await assert.rejects(Transactions.abort(sdk, rid, open.rid), {
    errorName: 'TransactionNotOpen',
    parameters: { datasetRid: rid, transactionRid: open.rid, transactionStatus: 'ABORTED' },
  });
  assert.deepEqual(await Transactions.get(sdk, rid, open.rid), aborted);
  assert.deepEqual(await Transactions.get(sdk, rid, lab.rid), lab);
  assert.equal((await Branches.get(sdk, rid, 'master')).transactionRid, oldHead);
  const history = await Datasets.transactions(sdk, rid, { preview: true });
  assert.equal(history.data.length, 2);
  assert.ok(history.data.every(txn => txn.status === 'COMMITTED'));
  assert.deepEqual((await Files.list(sdk, rid)).data.map(file => file.path), ['base.txt']);
  const next = await Transactions.create(sdk, rid, { transactionType: 'DELETE' });
  assert.notEqual(next.rid, open.rid);
  assert.equal(next.status, 'OPEN');

  await t.test('stages encrypted changes, publishes after CAR verification, and preserves historical files', async () => {
    const authorizedReader = client(publicReader);
    const branchHead = async () => (await Branches.get(authorizedReader, rid, 'master')).transactionRid;
    const paths = async (options = {}) => (await Files.list(authorizedReader, rid, options)).data.map(file => file.path);
    const upload = (tx: string, file: string, contents: string) =>
      Files.upload(sdk, rid, file, new Blob([contents], { type: 'application/octet-stream' }), { transactionRid: tx });

    await assert.rejects(Files.deleteFile(client(scopeReader), rid, 'base.txt', { transactionRid: next.rid }), {
      errorName: 'DeleteFilePermissionDenied', parameters: { datasetRid: rid, filePath: 'base.txt' },
    });
    await assert.rejects(Files.deleteFile(client(differentWriter), rid, 'base.txt', { transactionRid: next.rid }),
      { errorName: 'TransactionNotFound' });
    await assert.rejects(upload(next.rid, 'incompatible', ''), { errorName: 'InvalidTransactionType' });
    await assert.rejects(Files.deleteFile(sdk, rid, 'unregistered.txt', { transactionRid: next.rid }),
      { errorName: 'FileNotFoundOnBranch' });

    await Files.deleteFile(sdk, rid, 'base.txt', { transactionRid: next.rid, branchName: 'master' });
    assert.equal(await branchHead(), oldHead);
    assert.deepEqual(await paths(), ['base.txt']);
    await running!.mf.dispose();
    running = undefined;
    running = await start(bindings, egress, directory);
    assert.deepEqual(await Transactions.get(sdk, rid, next.rid), next);

    badReadback = next.rid;
    const failedCommit = await running!.mf.dispatchFetch(base + '/' + next.rid + '/commit', {
      method: 'POST', headers: { authorization: 'Bearer ' + token },
    });
    assert.equal(failedCommit.status, 503);
    assert.equal((await failedCommit.json()).errorName, 'DatasetTransactionUnavailable');
    assert.equal(await branchHead(), oldHead);
    assert.deepEqual(await paths(), ['base.txt']);
    assert.equal((await Transactions.get(sdk, rid, next.rid)).status, 'OPEN');
    badReadback = undefined;
    const deletion = await Transactions.commit(sdk, rid, next.rid);
    assert.equal(deletion.status, 'COMMITTED');
    assert.equal(deletion.createdTime, next.createdTime);
    assert.ok(Date.parse(deletion.closedTime!) >= Date.parse(next.createdTime));
    assert.deepEqual(await Transactions.get(authorizedReader, rid, next.rid), deletion);
    assert.equal(await branchHead(), next.rid);
    assert.deepEqual(await paths(), []);
    assert.deepEqual(await paths({ endTransactionRid: oldHead }), ['base.txt']);
    await assert.rejects(Transactions.commit(sdk, rid, next.rid), { errorName: 'TransactionNotOpen',
      parameters: { datasetRid: rid, transactionRid: next.rid, transactionStatus: 'COMMITTED' } });
    await assert.rejects(Transactions.abort(sdk, rid, next.rid), { errorName: 'TransactionNotOpen' });

    const txn = await Transactions.create(sdk, rid, { transactionType: 'APPEND' });
    const tricky = 'subfolder/日本語 + %.dat';
    const marker = 'confirmed-encrypted-fixture-payload';
    badReadback = txn.rid;
    const failedUpload = await running!.mf.dispatchFetch(
      base.replace(/transactions$/, 'files/') + encodeURIComponent(tricky) + '/upload?transactionRid=' + txn.rid,
      { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/octet-stream' }, body: marker },
    );
    assert.equal(failedUpload.status, 503);
    assert.equal((await failedUpload.json()).errorName, 'DatasetTransactionUnavailable');
    badReadback = undefined;
    const uploaded = await Promise.all([upload(txn.rid, tricky, marker), upload(txn.rid, 'zero.bin', '')]);
    assert.deepEqual(uploaded.map(file => [file.path, file.transactionRid, file.sizeBytes]),
      [[tricky, txn.rid, String(marker.length)], ['zero.bin', txn.rid, '0']]);
    await assert.rejects(upload(txn.rid, tricky, 'duplicate'), { errorName: 'FileAlreadyExists' });
    assert.deepEqual(await paths(), []);
    await assert.rejects(Files.list(authorizedReader, rid, { endTransactionRid: txn.rid }), { errorName: 'TransactionNotFound' });
    const privateObjects = [...b2.objects].filter(([path]) => path.includes('/foundry-dataset-transactions/'));
    assert.ok(privateObjects.length >= 3);
    for (const [path, bytes] of privateObjects) {
      assert.ok(path.includes(rid));
      const envelope = Buffer.from(bytes).toString('ascii');
      assert.equal(envelope.split('.').length, 5);
      assert.ok(!envelope.includes(marker));
    }

    const sameTransaction = { startTransactionRid: txn.rid, endTransactionRid: txn.rid };
    assert.equal((await Transactions.commit(sdk, rid, txn.rid)).status, 'COMMITTED');
    assert.equal(await branchHead(), txn.rid);
    assert.deepEqual(await paths(sameTransaction), [tricky, 'zero.bin']);
    assert.equal(await (await Files.content(authorizedReader, rid, tricky)).text(), marker);
    assert.equal((await (await Files.content(authorizedReader, rid, 'zero.bin')).arrayBuffer()).byteLength, 0);

    const racing = await Transactions.create(sdk, rid, { transactionType: 'UPDATE' });
    await upload(racing.rid, tricky, 'updated');
    const results = await Promise.allSettled([
      Transactions.commit(sdk, rid, racing.rid), Transactions.abort(sdk, rid, racing.rid),
    ]);
    const closed = await Transactions.get(sdk, rid, racing.rid);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    if (closed.status === 'COMMITTED') {
      assert.equal(await branchHead(), racing.rid);
      assert.equal(await (await Files.content(authorizedReader, rid, tricky)).text(), 'updated');
    } else {
      assert.equal(closed.status, 'ABORTED');
      assert.equal(await branchHead(), txn.rid);
      assert.equal(await (await Files.content(authorizedReader, rid, tricky)).text(), marker);
      await assert.rejects(Files.list(authorizedReader, rid, { endTransactionRid: racing.rid }), { errorName: 'TransactionNotFound' });
    }

    const replacement = await Transactions.create(sdk, rid, { transactionType: 'SNAPSHOT' });
    const result = await upload(replacement.rid, tricky, 'replacement');
    assert.equal(result.transactionRid, replacement.rid);
    const published = await Transactions.commit(sdk, rid, replacement.rid);
    await running!.mf.dispose();
    running = undefined;
    running = await start(bindings, egress, directory);
    assert.deepEqual(await Transactions.get(authorizedReader, rid, replacement.rid), published);
    assert.equal(await branchHead(), replacement.rid);
    assert.deepEqual(await paths(), [tricky]);
    assert.equal(await (await Files.content(authorizedReader, rid, tricky)).text(), 'replacement');
    assert.equal(await (await Files.content(authorizedReader, rid, 'base.txt', { endTransactionRid: oldHead })).text(), 'published');
    const publishedHistory = await Datasets.transactions(authorizedReader, rid, { preview: true });
    assert.equal(publishedHistory.data[0].rid, replacement.rid);
    assert.ok(publishedHistory.data.every(item => item.status === 'COMMITTED'));

    const deniedBindings = { ...bindings, FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({
      [fixture.snapshot.basisCid]: [carReader, otherWriter, restricted],
    }) };
    await running!.mf.dispose();
    running = undefined;
    running = await start(deniedBindings, egress, directory);
    await assert.rejects(Files.list(authorizedReader, rid), { errorName: 'DatasetNotFound' });
    await assert.rejects(Transactions.get(authorizedReader, rid, replacement.rid), { errorName: 'DatasetNotFound' });
  });

  await t.test('commits implicit SDK file changes without persisting an OPEN slot', async () => {
    await running!.mf.dispose();
    running = undefined;
    running = await start(bindings, egress, directory);
    const reader = client(publicReader);
    const key = 'implicit/space + 日本語.dat';
    const content = (value: string) => new Blob([value], { type: 'application/octet-stream' });
    const options = { branchName: testBranch };
    const head = async (branch = 'master') => (await Branches.get(reader, rid, branch)).transactionRid!;
    const implicitPaths = async (branchName = 'master') => (await Files.list(reader, rid, { branchName })).data.map(file => file.path);
    const masterBefore = await head();
    const labBefore = await head(testBranch);
    await assert.rejects(Files.upload(sdk, rid, key, content('blocked'), options), {
      errorName: 'OpenTransactionAlreadyExists', parameters: { datasetRid: rid, branchName: testBranch },
    });
    assert.equal(await head(testBranch), labBefore);
    assert.equal((await Transactions.get(sdk, rid, lab.rid)).status, 'OPEN');
    await Transactions.abort(sdk, rid, lab.rid);

    const priorHistory = (await Datasets.transactions(reader, rid, { preview: true })).data;
    failCarPut = true;
    const failed = await running!.mf.dispatchFetch(base.replace(/transactions$/, 'files/') + encodeURIComponent(key) + '/upload', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/octet-stream' }, body: 'failed',
    });
    assert.equal(failed.status, 503);
    assert.equal((await failed.json()).errorName, 'DatasetTransactionUnavailable');
    failCarPut = false;
    assert.equal(await head(), masterBefore);
    assert.deepEqual((await Datasets.transactions(reader, rid, { preview: true })).data, priorHistory);

    const first = await Files.upload(sdk, rid, key, content('default'));
    const implicit = await Transactions.get(reader, rid, first.transactionRid!);
    assert.equal(implicit.status, 'COMMITTED');
    assert.equal(implicit.transactionType, 'UPDATE');
    assert.equal(await head(), first.transactionRid);
    assert.equal(await (await Files.content(reader, rid, key)).text(), 'default');

    const addOnLab = await Files.upload(sdk, rid, key, content('lab'), { ...options, transactionType: 'APPEND' });
    assert.equal((await Transactions.get(reader, rid, addOnLab.transactionRid!)).transactionType, 'APPEND');
    assert.equal(await head(testBranch), addOnLab.transactionRid);
    assert.equal(await head(), first.transactionRid);
    await assert.rejects(Files.upload(sdk, rid, key, content('duplicate'), { ...options, transactionType: 'APPEND' }),
      { errorName: 'FileAlreadyExists' });
    await assert.rejects(Files.upload(client(scopeReader), rid, 'scope.bin', content('forbidden')),
      { errorName: 'UploadFilePermissionDenied' });
    await assert.rejects(Files.deleteFile(reader, rid, key), { errorName: 'DeleteFilePermissionDenied' });

    await Files.deleteFile(sdk, rid, key);
    const deleted = await head();
    assert.equal((await Transactions.get(reader, rid, deleted)).transactionType, 'DELETE');
    assert.ok(!(await implicitPaths()).includes(key));
    assert.ok((await implicitPaths(testBranch)).includes(key));
    assert.equal(await (await Files.content(reader, rid, key, { endTransactionRid: first.transactionRid })).text(), 'default');
    await assert.rejects(Files.deleteFile(sdk, rid, key), { errorName: 'FileNotFoundOnBranch' });

    const results = await Promise.all([
      Files.upload(sdk, rid, 'parallel-a.bin', content('a')),
      Files.upload(sdk, rid, 'parallel-b.bin', content('b')),
    ]);
    assert.notEqual(results[0].transactionRid, results[1].transactionRid);
    await running!.mf.dispose();
    running = undefined;
    running = await start(bindings, egress, directory);
    const files = await implicitPaths();
    assert.ok(files.includes('parallel-a.bin'));
    assert.ok(files.includes('parallel-b.bin'));
    assert.ok(!files.includes(key));
    for (const result of results) {
      assert.equal((await Transactions.get(reader, rid, result.transactionRid!)).status, 'COMMITTED');
    }
  });
});

test('official SDK registers and reads Dataset schemas pinned to an authorized committed view', { timeout: 20000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.4d3ce075-5d95-4cd1-afd6-feb1b59d4a72';
  const dataset = 'ri.foundry.main.dataset.4b655e46-b08c-4dcb-9c26-b882215f2249';
  const branch = 'pilot/schema';
  const key = randomBytes(32).toString('base64url');
  const fixture = await privateCarFixture(ontology, buildOntologySnapshot({
    id: 'schema-registration',
    datasetTables: { data: { columns: [{ name: 'originalId', type: 'long' }], rows: [{ originalId: 7 }] } },
    datasetFileChanges: { data: [{ path: 'original.csv', bytes: new TextEncoder().encode('originalId\n7\n'),
      updatedTime: '2026-01-01T00:00:00Z' }] },
  }), key);
  const b2 = fakeB2();
  let pauseRead: { transactionRid: string; reached: () => void; resume: Promise<void> } | undefined;
  const egress = { ...b2, outbound: async (request: Request) => {
    if (request.method === 'GET' && pauseRead
        && new URL(request.url).pathname.includes('/foundry-dataset-transactions/' + dataset + '/' + pauseRead.transactionRid + '/')) {
      const pause = pauseRead;
      pauseRead = undefined;
      pause.reached();
      await pause.resume;
    }
    return b2.outbound(request);
  } };
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const secondReader = { ...carReader, clientId: 'schema-reader' };
  const issue = (identity, scope) => new SignJWT({ scope, client_id: identity.clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'dataset-schema', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(identity.subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const snapshot = {
    basisCid: fixture.snapshot.basisCid, table: 'data', parentTransactionRid: null,
    transactionMetadata: { transactionType: 'SNAPSHOT', createdTime: '2026-01-01T00:00:00Z' },
  };
  const bindings = {
    ...fixture.configuration,
    FOUNDRY_DATASET_TRANSACTION_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'dataset-schema' }] }),
    FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({ [snapshot.basisCid]: [carReader, secondReader] }),
    FOUNDRY_SQL_DATASETS: JSON.stringify([{
      rid: dataset, path: '/Pilot/Schema', readers: [carReader, secondReader], writers: [carReader],
      branches: { master: snapshot, [branch]: snapshot },
    }]),
  };
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'dataset-schema-'));
  let running: Awaited<ReturnType<typeof start>> | undefined;
  t.after(async () => {
    await running?.mf.dispose();
    await rm(directory, { recursive: true, force: true });
  });
  const both = 'api:datasets-read api:datasets-write';
  const [owner, reader, readOnly] = await Promise.all([
    issue(carReader, both), issue(secondReader, both), issue(carReader, 'api:datasets-read'),
  ]);
  const client = (jwt: string) => createPlatformClient('https://yataverse.com', async () => jwt, undefined,
    (input, init) => running!.mf.dispatchFetch(input, init));
  const sdk = client(owner);
  running = await start(bindings, egress, directory);
  const original = await Datasets.getSchema(sdk, dataset);
  const lab = await Datasets.getSchema(sdk, dataset, { branchName: branch });
  assert.deepEqual(original.schema.fieldSchemaList, [{ name: 'originalId', type: 'LONG', nullable: true }]);

  const uploaded = await Files.upload(sdk, dataset, 'latest.csv', new Blob(['id\n9\n'], { type: 'application/octet-stream' }));
  await assert.rejects(Datasets.getSchema(sdk, dataset), { errorName: 'SchemaNotFound' });
  const marker = 'verified-schema-acl-receipt';
  const shape = { fieldSchemaList: [
    { name: 'id', type: 'LONG', nullable: false, customMetadata: { tags: ['identifier'], description: marker } },
    { name: 'attributes', type: 'STRUCT', nullable: true, subSchemas: [
      { name: 'bytes', type: 'BINARY', nullable: true },
      { name: 'tags', type: 'ARRAY', nullable: false, arraySubtype: { type: 'STRING', nullable: false } },
      { name: 'balances', type: 'MAP', nullable: true, mapKeyType: { type: 'STRING', nullable: false },
        mapValueType: { type: 'DECIMAL', nullable: true, precision: 24, scale: 4 } },
    ] },
  ] } as const;
  const schema = structuredClone(shape) as unknown as Parameters<typeof Datasets.putSchema>[2]['schema'];
  await assert.rejects(Datasets.putSchema(client(readOnly), dataset, { schema }),
    { errorName: 'PutDatasetSchemaPermissionDenied', parameters: { datasetRid: dataset } });
  await assert.rejects(Datasets.putSchema(client(reader), dataset, { schema }),
    { errorName: 'PutDatasetSchemaPermissionDenied', parameters: { datasetRid: dataset } });
  await assert.rejects(Datasets.putSchema(sdk, dataset, { schema, branchName: 'missing' }),
    { errorName: 'BranchNotFound', parameters: { datasetRid: dataset, branchName: 'missing' } });
  await assert.rejects(Datasets.putSchema(sdk, dataset, { schema: { fieldSchemaList: [...schema.fieldSchemaList, schema.fieldSchemaList[0]] } }),
    { errorName: 'InvalidSchema' });
  const browser = await running.mf.dispatchFetch('https://yataverse.com/api/v2/datasets/' + dataset + '/putSchema', {
    method: 'PUT', headers: { origin: 'http://localhost:5173', authorization: 'Bearer ' + owner },
  });
  assert.equal((await browser.json()).errorName, 'BrowserDatasetWriteNotAllowed');

  const first = await Datasets.putSchema(sdk, dataset, { schema, dataframeReader: 'CSV' });
  assert.equal(first.branchName, 'master');
  assert.equal(first.endTransactionRid, uploaded.transactionRid);
  assert.deepEqual(first.schema, schema);
  assert.match(first.versionId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(await Datasets.putSchema(sdk, dataset, { schema, dataframeReader: 'CSV' }), first);
  const otherReader = await Datasets.putSchema(sdk, dataset, { schema, dataframeReader: 'PARQUET' });
  assert.notEqual(otherReader.versionId, first.versionId);
  assert.deepEqual(await Datasets.getSchema(client(reader), dataset), otherReader);
  assert.deepEqual(await Datasets.getSchema(client(reader), dataset, { versionId: first.versionId }), first);
  assert.deepEqual(await Datasets.getSchema(sdk, dataset, { branchName: branch }), lab);
  await assert.rejects(Datasets.getSchema(sdk, dataset, { branchName: branch, versionId: first.versionId }),
    { errorName: 'SchemaNotFound' });
  assert.deepEqual(await Datasets.getSchema(sdk, dataset, { endTransactionRid: original.endTransactionRid }), original);

  const pending = await Transactions.create(sdk, dataset, { transactionType: 'UPDATE' });
  await assert.rejects(Datasets.putSchema(sdk, dataset, { schema, endTransactionRid: pending.rid }),
    { errorName: 'DatasetViewNotFound', parameters: { datasetRid: dataset, branch: 'master' } });
  await Transactions.abort(sdk, dataset, pending.rid);

  const labSaved = await Datasets.putSchema(sdk, dataset, { branchName: branch, endTransactionRid: lab.endTransactionRid, schema });
  const view = createHash('sha256').update(JSON.stringify([branch, lab.endTransactionRid, snapshot.basisCid, snapshot.table])).digest('hex');
  const coord = (await running.mf.getDurableObjectNamespace('FOUNDRY_DATASET_REVISIONS')).getByName(JSON.stringify([ontology, dataset]));
  const record = await coord.getDatasetSchema(view, labSaved.versionId);
  assert.equal(record.envelope.split('.').length, 5);
  assert.ok(!record.envelope.includes(marker));
  await running.mf.dispose();
  running = undefined;
  running = await start(bindings, egress, directory);
  assert.deepEqual(await Datasets.getSchema(client(reader), dataset, { versionId: first.versionId }), first);
  const batch = await Datasets.getSchemaBatch(client(reader), [{ datasetRid: dataset, branchName: branch, versionId: labSaved.versionId }]);
  assert.deepEqual(batch.data, { [dataset]: labSaved });

  const reached = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  pauseRead = { transactionRid: uploaded.transactionRid!, reached: reached.resolve, resume: resume.promise };
  const stale = running.mf.dispatchFetch('https://yataverse.com/api/v2/datasets/' + dataset + '/putSchema', {
    method: 'PUT', headers: { authorization: 'Bearer ' + owner, 'content-type': 'application/json' },
    body: JSON.stringify({ schema, dataframeReader: 'AVRO' }),
  });
  try {
    await reached.promise;
    await Files.upload(sdk, dataset, 'new-head.csv', new Blob(['id\n5\n'], { type: 'application/octet-stream' }));
  } finally {
    resume.resolve();
  }
  const staleResponse = await stale;
  assert.equal(staleResponse.status, 404);
  assert.equal((await staleResponse.json()).errorName, 'DatasetViewNotFound');
  assert.deepEqual(await Datasets.getSchema(sdk, dataset, { endTransactionRid: uploaded.transactionRid }), otherReader);

  await running.mf.dispose();
  running = undefined;
  running = await start({ ...bindings, FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({ [snapshot.basisCid]: [carReader] }) }, b2, directory);
  await assert.rejects(Datasets.getSchema(client(reader), dataset, { endTransactionRid: uploaded.transactionRid }),
    { errorName: 'DatasetNotFound' });
  assert.deepEqual((await Datasets.getSchemaBatch(client(reader), [{ datasetRid: dataset }])).data, {});
});

test('official SDK reads committed CSV dataset files as tables and saved SQL inputs', { timeout: 20000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.4d3ce075-5d95-4cd1-afd6-feb1b59d4a72';
  const rid = 'ri.foundry.main.dataset.4b655e46-b08c-4dcb-9c26-b882215f2249';
  const rootRid = 'ri.foundry.main.transaction.47532637-2f94-438c-b13c-da44b3a09679';
  const anchorRid = 'ri.foundry.main.transaction.ea2d5982-9815-4ad0-b7c0-f0a03f0cad14';
  const secondReader = { ...carReader, clientId: 'csv-read-access' };
  const snapshotKey = randomBytes(32).toString('base64url');
  const bytes = (text: string) => new TextEncoder().encode(text);
  function input(id: string, path: string, value: string) {
    return privateCarFixture(ontology, buildOntologySnapshot({ id, datasetFileChanges: { rows: [
      { path, bytes: bytes(value), updatedTime: '2026-01-01T00:00:00Z' },
    ] } }), snapshotKey);
  }
  const [root, anchor] = await Promise.all([
    input('csv-root', '01.csv', '1,legacy,true,1.25\n'),
    input('csv-anchor', '02.csv', '2,,false,-2.0001\r\n'),
  ]);
  const b2 = fakeB2();
  for (const item of [root, anchor]) b2.objects.set('/bucket/ipld/' + item.storeKey, item.encrypted);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = identity => new SignJWT({ scope: accessScopes + ' api:datasets-read api:datasets-write', client_id: identity.clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'csv-dataset', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(identity.subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const [owner, observer] = await Promise.all([issue(carReader), issue(secondReader)]);
  const readerList = [carReader, secondReader];
  const snapshotReaders = { [root.snapshot.basisCid]: readerList, [anchor.snapshot.basisCid]: readerList };
  const bindings = {
    ...anchor.configuration,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'csv-dataset' }] }),
    FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS: root.snapshot.basisCid,
    FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify(snapshotReaders),
    FOUNDRY_DATASET_TRANSACTION_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_SQL_RESULT_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_SQL_DATASETS: JSON.stringify([{
      rid, path: '/Pilot/CSV', readers: readerList, writers: [carReader],
      branches: { master: { basisCid: anchor.snapshot.basisCid, table: 'rows', transactionRid: anchorRid,
        parentTransactionRid: rootRid, transactionMetadata: { transactionType: 'APPEND', createdTime: '2026-01-02T00:00:00Z' } } },
      transactions: { [rootRid]: { basisCid: root.snapshot.basisCid, table: 'rows', branch: 'master',
        parentTransactionRid: null, transactionMetadata: { transactionType: 'SNAPSHOT', createdTime: '2026-01-01T00:00:00Z' } } },
    }]),
  };
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'csv-dataset-'));
  let running: Awaited<ReturnType<typeof start>> | undefined;
  let coordinator: Awaited<ReturnType<typeof startFunctionExecutionCoordinator>> | undefined;
  t.after(async () => {
    await running?.mf.dispose();
    await coordinator?.close();
    await rm(directory, { recursive: true, force: true });
  });
  const client = (jwt = owner) => createPlatformClient('https://yataverse.com', async () => jwt, undefined,
    (input, init) => running!.mf.dispatchFetch(input, init));
  const sdk = client();
  const sqlReader = client(observer);
  running = await start(bindings, b2, directory);
  const fixture = '9223372036854775807,"hello, ""world""\ncontinued",true,12345678901234567890.1250\r\n4,"",false,0\r\n';
  const upload = (path: string, value: string, transactionType: 'APPEND' | 'SNAPSHOT') =>
    Files.upload(sdk, rid, path, new Blob([value], { type: 'application/octet-stream' }), { transactionType });
  const written = await upload('03.csv', fixture, 'APPEND');
  const end = written.transactionRid!;
  const schema: Parameters<typeof Datasets.putSchema>[2]['schema'] = { fieldSchemaList: [
    { name: 'id', type: 'LONG', nullable: false },
    { name: 'note', type: 'STRING', nullable: true },
    { name: 'flag', type: 'BOOLEAN', nullable: false },
    { name: 'amount', type: 'DECIMAL', nullable: false, precision: 24, scale: 4 },
  ] };
  await assert.rejects(Datasets.readTable(sdk, rid, { format: 'ARROW', columns: [] }),
    { errorName: 'DatasetReadNotSupported' });
  await Datasets.putSchema(sdk, rid, { schema, dataframeReader: 'CSV' });
  const read = async (options: Partial<Parameters<typeof Datasets.readTable>[2]> = {}, platform = sdk) =>
    decodeArrowIpcStream(new Uint8Array(await (await Datasets.readTable(platform, rid,
      { format: 'ARROW', columns: [], ...options })).arrayBuffer())).rows;
  const all = await read();
  assert.deepEqual(all.map(row => [row.id, row.note, row.flag]), [
    [1, 'legacy', true], [2, null, false], ['9223372036854775807', 'hello, "world"\ncontinued', true], [4, '', false],
  ]);
  assert.equal(all[2].amount, '12345678901234567890.1250');
  assert.deepEqual(await read({ startTransactionRid: anchorRid, endTransactionRid: end, columns: ['id'] }),
    [{ id: 2 }, { id: '9223372036854775807' }, { id: 4 }]);
  assert.deepEqual(await read({ startTransactionRid: end, endTransactionRid: end, columns: ['id'], rowLimit: 1 }),
    [{ id: '9223372036854775807' }]);
  const csv = await Datasets.readTable(sdk, rid, { endTransactionRid: end, format: 'CSV', columns: ['note'] });
  assert.match(await csv.text(), /"hello, ""world""\ncontinued"/);

  const query = 'SELECT id, note FROM `/Pilot/CSV` WHERE flag = TRUE ORDER BY id';
  const submit = async (sql: string) => {
    const result = await SqlQueries.execute(sqlReader, { query: sql });
    assert.equal(result.type, 'succeeded');
    return result.queryId;
  };
  const readResult = async (id: string) =>
    decodeArrowIpcStream(new Uint8Array(await (await SqlQueries.getResults(sqlReader, id)).arrayBuffer())).rows;
  const saved = await submit(query);
  assert.deepEqual(await readResult(saved), [{ id: 1, note: 'legacy' },
    { id: '9223372036854775807', note: 'hello, "world"\ncontinued' }]);
  const revised = { fieldSchemaList: schema.fieldSchemaList.map(field => ({ ...field, customMetadata: { revised: true } })) };
  await Datasets.putSchema(sdk, rid, { schema: revised, dataframeReader: 'CSV' });
  await assert.rejects(SqlQueries.getStatus(sqlReader, saved), { errorName: 'ReadQueryInputsPermissionDenied' });
  const pinned = await submit('SELECT id FROM `/Pilot/CSV` VERSION AS OF `' + end + '` WHERE id = 4');
  assert.deepEqual(await readResult(pinned), [{ id: 4 }]);

  await upload('not-typed.csv', 'invalid,broken,true,0\n', 'SNAPSHOT');
  await Datasets.putSchema(sdk, rid, { schema, dataframeReader: 'CSV' });
  const invalid = await running.mf.dispatchFetch('https://yataverse.com/api/v2/datasets/' + rid + '/readTable?format=ARROW',
    { headers: { authorization: 'Bearer ' + owner } });
  assert.equal(invalid.status, 500);
  assert.equal((await invalid.json()).errorName, 'ReadTableError');

  const coordinatorKey = randomBytes(32).toString('base64url');
  coordinator = await startFunctionExecutionCoordinator({ directory: join(directory, 'sql-coordinator'), key: coordinatorKey });
  const egress = { ...b2, outbound: async (request: Request) => {
    const url = new URL(request.url);
    if (url.hostname !== 'csv-coordinator.yataverse.test') return b2.outbound(request);
    return fetch(new URL(url.pathname, coordinator!.url), {
      method: request.method, headers: request.headers, body: await request.arrayBuffer(),
    });
  } };
  await running.mf.dispose();
  running = undefined;
  running = await start({
    ...bindings,
    FOUNDRY_SQL_ASYNC_ENABLED: 'true',
    FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://csv-coordinator.yataverse.test',
    FOUNDRY_EXECUTION_COORDINATOR_KEY: coordinatorKey,
  }, egress, directory);
  const asyncQuery = await SqlQueries.execute(sqlReader, { query: 'SELECT id FROM `/Pilot/CSV` VERSION AS OF `' + end + '` WHERE id = 4' });
  assert.equal(asyncQuery.type, 'running');
  assert.deepEqual(await readResult(asyncQuery.queryId), [{ id: 4 }]);

  await running.mf.dispose();
  running = undefined;
  running = await start({ ...bindings, FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({
    ...snapshotReaders, [root.snapshot.basisCid]: [carReader],
  }) }, b2, directory);
  assert.deepEqual(await read({ endTransactionRid: end, columns: ['id'], rowLimit: 1 }), [{ id: 1 }]);
  await assert.rejects(Datasets.readTable(sqlReader, rid, { endTransactionRid: end, format: 'ARROW', columns: [] }),
    { errorName: 'TransactionNotFound' });
  await assert.rejects(SqlQueries.getResults(sqlReader, pinned), { errorName: 'ReadQueryInputsPermissionDenied' });
});

async function verifyRegisteredDatasetFiles(format: 'Avro' | 'Parquet', t: import('node:test').TestContext) {
  const avro = format === 'Avro';
  const extension = format.toLowerCase();
  const path = '/Pilot/' + format;
  const ontology = 'ri.ontology.main.ontology.4d3ce075-5d95-4cd1-afd6-feb1b59d4a72';
  const rid = 'ri.foundry.main.dataset.4b655e46-b08c-4dcb-9c26-b882215f2249';
  const secondReader = { ...carReader, clientId: extension + '-read-access' };
  const base = await privateCarFixture(ontology, buildOntologySnapshot({
    id: extension + '-empty', datasetFileChanges: { data: [] },
  }), randomBytes(32).toString('base64url'));
  const binary = Uint8Array.of(0, 255, 128, 0, 195, 40, 0);
  const fixtureRows = [
    { id: '9223372036854775807', balance: '-12345678901234567890.1250', at: '1969-12-31T23:59:59.123456Z',
      day: '2026-01-01', owner: { label: '夏' }, flags: [true, false], tags: new Map([['key', 7]]),
      payload: binary, packets: [binary.slice(), new Uint8Array(), null] },
    { id: 2, balance: '0.8750', at: '2026-10-11T00:01:02.654321Z', day: null,
      owner: { label: '冬' }, flags: [], tags: new Map(), payload: null, packets: [] },
  ];
  const arrowTypes = new Map([
    ['id', 'Int64'], ['balance', { kind: 'Decimal', precision: 24, scale: 4 }],
    ['at', 'TimestampMicrosecond'], ['day', 'Date32'],
    ['owner', { kind: 'Struct', fields: [{ name: 'label', type: 'Utf8' }] }],
    ['flags', { kind: 'List', element: 'Bool' }],
    ['tags', { kind: 'Map', key: 'Utf8', value: 'Int32' }],
    ['payload', 'Binary'], ['packets', { kind: 'List', element: 'Binary' }],
  ]);
  const { Compression, Table, writeParquet, WriterPropertiesBuilder } = await import('parquet-wasm/node');
  const { encodeArrowIpcStream } = await import('../../src/ontology-flight-sql.mts');
  const parquet = (row: typeof fixtureRows[number], compression: number) => writeParquet(
    Table.fromIPCStream(encodeArrowIpcStream({ columns: Object.keys(row), rows: [row], columnTypes: arrowTypes })),
    new WriterPropertiesBuilder().setCompression(compression).build(),
  );
  const { writeAvroLedger } = await import('../../test/foundry/avro-fixture.mts');
  const physical = (row: typeof fixtureRows[number], codec: 'first' | 'second') => avro
    ? writeAvroLedger(row, codec === 'first' ? 'null' : 'deflate')
    : parquet(row, codec === 'first' ? Compression.SNAPPY : Compression.GZIP);
  const b2 = fakeB2();
  b2.objects.set('/bucket/ipld/' + base.storeKey, base.encrypted);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = identity => new SignJWT({ scope: accessScopes + ' api:datasets-read api:datasets-write', client_id: identity.clientId })
    .setProtectedHeader({ alg: 'ES256', kid: extension + '-dataset', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(identity.subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const [owner, reader] = await Promise.all([issue(carReader), issue(secondReader)]);
  const allReaders = [carReader, secondReader];
  const bindings = {
    ...base.configuration,
    FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({ [base.snapshot.basisCid]: allReaders }),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: extension + '-dataset' }] }),
    FOUNDRY_DATASET_TRANSACTION_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_SQL_RESULT_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_SQL_DATASETS: JSON.stringify([{
      rid, path: path, readers: allReaders, writers: [carReader],
      branches: { master: { basisCid: base.snapshot.basisCid, table: 'data',
        parentTransactionRid: null, transactionMetadata: { transactionType: 'SNAPSHOT', createdTime: '2026-01-01T00:00:00Z' } } },
    }]),
  };
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', extension + '-dataset-'));
  const coordinatorKey = randomBytes(32).toString('base64url');
  const coordinator = await startFunctionExecutionCoordinator({ directory: join(directory, 'sql'), key: coordinatorKey });
  const egress = { ...b2, outbound: async (request: Request) => {
    const url = new URL(request.url);
    if (url.hostname !== 'dataset-coordinator.yataverse.test') return b2.outbound(request);
    return fetch(new URL(url.pathname, coordinator.url), {
      method: request.method, headers: request.headers, body: await request.arrayBuffer(),
    });
  } };
  let running: Awaited<ReturnType<typeof start>> | undefined;
  t.after(async () => {
    await running?.mf.dispose();
    await coordinator.close();
    await rm(directory, { recursive: true, force: true });
  });
  const client = (jwt = owner) => createPlatformClient('https://yataverse.com', async () => jwt, undefined,
    (input, init) => running!.mf.dispatchFetch(input, init));
  const sdk = client();
  const observer = client(reader);
  running = await start(bindings, egress, directory);
  const upload = (path: string, bytes: Uint8Array, transactionType: 'APPEND' | 'SNAPSHOT' = 'APPEND') =>
    Files.upload(sdk, rid, path, new Blob([bytes], { type: 'application/octet-stream' }), { transactionType });
  const first = await upload('01.' + extension, await physical(fixtureRows[0], 'first'));
  const second = await upload('02.' + extension, await physical(fixtureRows[1], 'second'));
  const schema: Parameters<typeof Datasets.putSchema>[2]['schema'] = { fieldSchemaList: [
    { name: 'id', type: 'LONG', nullable: false },
    { name: 'balance', type: 'DECIMAL', precision: 24, scale: 4, nullable: false },
    { name: 'at', type: 'TIMESTAMP', nullable: false },
    { name: 'day', type: 'DATE', nullable: true },
    { name: 'owner', type: 'STRUCT', nullable: false, subSchemas: [{ name: 'label', type: 'STRING', nullable: false }] },
    { name: 'flags', type: 'ARRAY', nullable: false, arraySubtype: { type: 'BOOLEAN', nullable: false } },
    { name: 'tags', type: 'MAP', nullable: false,
      mapKeyType: { type: 'STRING', nullable: false }, mapValueType: { type: 'INTEGER', nullable: false } },
    { name: 'payload', type: 'BINARY', nullable: true },
    { name: 'packets', type: 'ARRAY', nullable: false, arraySubtype: { type: 'BINARY', nullable: true } },
  ] };
  const register = (value = schema) => Datasets.putSchema(sdk, rid, {
    schema: value, ...(avro ? { dataframeReader: 'AVRO' } : {}), // PARQUET is the wire default.
  });
  const registration = await register();
  assert.equal(registration.endTransactionRid, second.transactionRid);
  const readArrow = async (options: Partial<Parameters<typeof Datasets.readTable>[2]> = {}) =>
    new Uint8Array(await (await Datasets.readTable(observer, rid, { format: 'ARROW', columns: [], ...options })).arrayBuffer());
  const read = async (options: Partial<Parameters<typeof Datasets.readTable>[2]> = {}) =>
    decodeArrowIpcStream(await readArrow(options)).rows;
  const actual = decodeArrowIpcStream(await readArrow());
  assert.deepEqual(actual.rows, fixtureRows);
  assert.equal(actual.schema.find(field => field.name === 'payload')?.type, 'Binary');
  assert.equal(actual.schema.find(field => field.name === 'packets')?.children?.[0]?.type, 'Binary');
  // Independent Arrow reader in parquet-wasm accepts the HTTP response as a native Arrow table.
  const responseTable = Table.fromIPCStream(await readArrow({ columns: ['payload'] }));
  assert.deepEqual(decodeArrowIpcStream(responseTable.intoIPCStream()).rows, [{ payload: binary }, { payload: null }]);
  assert.deepEqual(await read({ startTransactionRid: first.transactionRid, endTransactionRid: second.transactionRid,
    columns: ['id', 'balance'], rowLimit: 1 }), [{ id: fixtureRows[0].id, balance: fixtureRows[0].balance }]);
  assert.deepEqual(await read({ startTransactionRid: second.transactionRid, endTransactionRid: second.transactionRid,
    columns: ['id'] }), [{ id: 2 }]);
  assert.deepEqual(await read({ startTransactionRid: first.transactionRid, endTransactionRid: second.transactionRid,
    columns: ['payload'], rowLimit: 1 }), [{ payload: binary }]);
  await assert.rejects(Datasets.readTable(observer, rid, { format: 'CSV', columns: ['payload'] }),
    { errorName: 'ColumnTypesNotSupported' });
  const csv = await Datasets.readTable(observer, rid, { format: 'CSV', columns: ['balance'] });
  assert.match(await csv.text(), /-12345678901234567890\.1250/);
  const query = 'SELECT id, at, balance, payload, LENGTH(payload) AS bytes FROM `' + path + '` ORDER BY id';
  const stored = await SqlQueries.execute(observer, { query });
  assert.equal(stored.type, 'succeeded');
  const readResult = async (queryId: string) =>
    decodeArrowIpcStream(new Uint8Array(await (await SqlQueries.getResults(observer, queryId)).arrayBuffer())).rows;
  const expected = [fixtureRows[1], fixtureRows[0]].map(({ id, at, balance, payload }) =>
    ({ id, at, balance, payload, bytes: payload?.byteLength ?? null }));
  assert.deepEqual(await readResult(stored.queryId), expected);
  const byBytes = await SqlQueries.execute(observer, {
    query: 'SELECT payload, COUNT(*) AS matches FROM `' + path + '` WHERE payload = packets[0] GROUP BY payload',
  });
  assert.equal(byBytes.type, 'succeeded');
  assert.deepEqual(await readResult(byBytes.queryId), [{ payload: binary, matches: 1 }]);

  await running.mf.dispose();
  running = undefined;
  running = await start({ ...bindings, FOUNDRY_SQL_ASYNC_ENABLED: 'true',
    FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://dataset-coordinator.yataverse.test',
    FOUNDRY_EXECUTION_COORDINATOR_KEY: coordinatorKey }, egress, directory);
  const submitted = await SqlQueries.execute(observer, { query });
  assert.equal(submitted.type, 'running');
  assert.deepEqual(await readResult(submitted.queryId), expected);
  await register({ fieldSchemaList: schema.fieldSchemaList.map(field =>
    ({ ...field, customMetadata: { revision: 'schema-changed' } })) });
  await assert.rejects(SqlQueries.getStatus(observer, submitted.queryId), { errorName: 'ReadQueryInputsPermissionDenied' });

  if (avro) {
    const repeated = { ...fixtureRows[0], owner: { label: 'Snappy copy sequence '.repeat(256) } };
    const snappy = await writeAvroLedger(repeated, 'snappy');
    assert.ok(snappy.length < repeated.owner.label.length);
    await upload('valid-snappy.avro', snappy, 'SNAPSHOT');
    await register();
    assert.deepEqual(await read(), [repeated]);

    await register({ fieldSchemaList: schema.fieldSchemaList.map(field =>
      field.name === 'balance' ? { ...field, scale: 3 } : field) });
    await assert.rejects(Datasets.readTable(observer, rid, { format: 'ARROW', columns: [] }), { errorName: 'ReadTableError' });

    snappy[snappy.length - 17] ^= 0x01; // Corrupt the Snappy CRC immediately before the OCF sync marker.
    await upload('bad-checksum.avro', snappy, 'SNAPSHOT');
    await register();
    await assert.rejects(Datasets.readTable(observer, rid, { format: 'ARROW', columns: [] }), { errorName: 'ReadTableError' });

    const large = { ...fixtureRows[0], owner: { label: 'x'.repeat(17 * 1024 * 1024) } };
    for (const codec of ['bzip2', 'xz', 'zstandard'] as const) {
      await upload(codec + '.avro', await writeAvroLedger(repeated, codec), 'SNAPSHOT');
      await register();
      assert.deepEqual(await read(), [repeated], codec);
      const stored = await SqlQueries.execute(observer, { query });
      assert.deepEqual(await readResult(stored.queryId), [expected[1]], codec);

      await upload('truncated-' + codec + '.avro', await writeAvroLedger(repeated, codec, { truncateBlock: true }), 'SNAPSHOT');
      await register();
      await assert.rejects(Datasets.readTable(observer, rid, { format: 'ARROW', columns: [] }), { errorName: 'ReadTableError' }, codec);

      const compressed = await writeAvroLedger(large, codec);
      assert.ok(compressed.length < 1024 * 1024, codec);
      await upload('large-' + codec + '.avro', compressed, 'SNAPSHOT');
      await register();
      await assert.rejects(Datasets.readTable(observer, rid, { format: 'ARROW', columns: [] }), { errorName: 'DatasetReadNotSupported' }, codec);
    }

    // The tiny XZ result fits the table budget, while its declared dictionary does not fit the decoder budget.
    await upload('large-dictionary.avro', await writeAvroLedger(repeated, 'xz', { largeWindow: true }), 'SNAPSHOT');
    await register();
    await assert.rejects(Datasets.readTable(observer, rid, { format: 'ARROW', columns: [] }), { errorName: 'DatasetReadNotSupported' });

    await upload('large-window.avro', await writeAvroLedger(large, 'zstandard', { largeWindow: true }), 'SNAPSHOT');
    await register();
    await assert.rejects(Datasets.readTable(observer, rid, { format: 'ARROW', columns: [] }), { errorName: 'DatasetReadNotSupported' });
  }
  const oversized = await physical({ ...fixtureRows[0], owner: { label: 'x'.repeat(17 * 1024 * 1024) } }, 'second');
  assert.ok(oversized.byteLength < 1024 * 1024);
  await upload('oversized.' + extension, oversized, 'SNAPSHOT');
  await register();
  const overBudget = await running.mf.dispatchFetch('https://yataverse.com/api/v2/datasets/' + rid + '/readTable?format=ARROW',
    { headers: { authorization: 'Bearer ' + owner } });
  assert.equal(overBudget.status, 400);
  assert.equal((await overBudget.json()).errorName, 'DatasetReadNotSupported');

  await upload('corrupt.' + extension, new TextEncoder().encode('PAR1corrupt bytesPAR1'), 'SNAPSHOT');
  await register();
  const malformed = await running.mf.dispatchFetch('https://yataverse.com/api/v2/datasets/' + rid + '/readTable?format=ARROW',
    { headers: { authorization: 'Bearer ' + owner } });
  assert.equal(malformed.status, 500);
  assert.equal((await malformed.json()).errorName, 'ReadTableError');
}

test('official SDK reads Snappy and GZIP Parquet files with the registered Dataset types', { timeout: 25000 },
  t => verifyRegisteredDatasetFiles('Parquet', t));

test('official SDK reads all standard Avro codecs with the registered Dataset types', { timeout: 35000 },
  t => verifyRegisteredDatasetFiles('Avro', t));

test('Foundry Dataset SQL resolves verified tables by path, RID, branch and transaction with per-input authorization', { timeout: 20000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.4d3ce075-5d95-4cd1-afd6-feb1b59d4a72';
  const orders = 'ri.foundry.main.dataset.4b655e46-b08c-4dcb-9c26-b882215f2249';
  const rates = 'ri.foundry.main.dataset.fe3b3f79-8df2-470c-ae9b-6c8f134c6319';
  const transaction = 'ri.foundry.main.transaction.47532637-2f94-438c-b13c-da44b3a09679';
  const branch = 'lab/2026';
  const path = '`/Pilot/Orders`';
  const key = randomBytes(32).toString('base64url');
  const qty = (quantity: number) => ({
    columns: [{ name: 'item', type: 'string' }, { name: 'quantity', type: 'integer' }],
    rows: [{ item: 'a', quantity }],
  });
  const car = (name, table) => privateCarFixture(ontology, buildOntologySnapshot({
    id: name, datasetTables: { publishedRows: table, unregisteredRows: qty(999) },
  }), key);
  const [master, lab, history, price] = await Promise.all([
    car('master', qty(2)), car('lab', qty(7)), car('history', qty(1)),
    car('rates', {
      columns: [{ name: 'item', type: 'string' }, { name: 'unit', type: 'integer' }],
      rows: [{ item: 'a', unit: 3 }],
    }),
  ]);
  assert.notEqual(master.snapshot.basisCid, lab.snapshot.basisCid);
  assert.deepEqual(verifyOntologySnapshot(lab.car).datasetTables.publishedRows, qty(7));

  const cases = [master, lab, history, price];
  const b2 = fakeB2();
  for (const item of cases) b2.objects.set('/bucket/ipld/' + item.storeKey, item.encrypted);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const otherIdentity = { ...carReader, clientId: 'one-dataset-reader' };
  const restricted = { ...restrictedReader, view: { rows: [] } };
  const issue = ({ subject, clientId }) => new SignJWT({ scope: accessScopes, client_id: clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'dataset-sql', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const pin = item => ({ basisCid: item.snapshot.basisCid, table: 'publishedRows' });
  const catalog = [
    {
      rid: orders, path: '/Pilot/Orders', branches: { master: pin(master), [branch]: pin(lab) },
      transactions: { [transaction]: { ...pin(history), branch: 'master' } },
    },
    { rid: rates, path: '/Pilot/Rates', branches: { master: pin(price) }, readers: [carReader, otherIdentity] },
  ];
  const bindings = {
    ...master.configuration,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'dataset-sql' }] }),
    FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS: cases.slice(1).map(item => item.snapshot.basisCid).join(','),
    FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify(Object.fromEntries(cases.map(item => [
      item.snapshot.basisCid, item === price ? [carReader] : [carReader, otherIdentity, restricted],
    ]))),
    FOUNDRY_SQL_DATASETS: JSON.stringify(catalog),
    FOUNDRY_SQL_RESULT_KEY: randomBytes(32).toString('base64url'),
  };
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'dataset-sql-executions-'));
  const rpcKey = randomBytes(32).toString('base64url');
  const node = await startFunctionExecutionCoordinator({ directory, key: rpcKey });
  const egress = { ...b2, outbound: async request => {
    const url = new URL(request.url);
    if (url.hostname !== 'dataset-coordinator.yataverse.test') return b2.outbound(request);
    return fetch(new URL(url.pathname, node.url), { method: request.method, headers: request.headers, body: await request.arrayBuffer() });
  } };
  const first = (await start(bindings, egress)).mf;
  const workers = [first];
  t.after(async () => {
    await Promise.all(workers.map(worker => worker.dispose()));
    await node.close();
    await rm(directory, { recursive: true, force: true });
  });
  const owner = await issue(carReader);
  const client = (mf = first, token = owner) => createPlatformClient('https://yataverse.com', async () => token, undefined,
    (input, init) => mf.dispatchFetch(input, init));
  const sdk = client();
  const readRows = async (platform, queryId) =>
    decodeArrowIpcStream(new Uint8Array(await (await SqlQueries.getResults(platform, queryId)).arrayBuffer())).rows;
  async function run(query: string, fallbackBranchIds?: string[]) {
    const result = await SqlQueries.execute(sdk, { query, fallbackBranchIds });
    assert.equal(result.type, 'succeeded');
    return readRows(sdk, result.queryId);
  }
  assert.deepEqual(await run(`SELECT quantity FROM ${path}`), [{ quantity: 2 }]);
  assert.deepEqual(await run(`SELECT quantity FROM \`${orders}\`.branch_master`, [branch]), [{ quantity: 2 }]);
  assert.deepEqual(await run(`SELECT quantity FROM \`${branch}\`.${path}`), [{ quantity: 7 }]);
  assert.deepEqual(await run(`SELECT quantity FROM ${path}.\`branch_${branch}\``), [{ quantity: 7 }]);
  assert.deepEqual(await run(`SELECT quantity FROM ${path} VERSION AS OF \`${transaction}\``), [{ quantity: 1 }]);
  await assert.rejects(SqlQueries.execute(sdk, { query: 'SELECT * FROM `/pilot/orders`' }), { errorName: 'QueryParseError' });
  await assert.rejects(SqlQueries.execute(sdk, { query: 'SELECT * FROM unregisteredRows' }), { errorName: 'sql-unknown-table' });
  await assert.rejects(SqlQueries.execute(client(first, await issue(restricted)), { query: `SELECT * FROM ${path}` }),
    { errorName: 'ReadQueryInputsPermissionDenied' });

  const joinQuery = `WITH items AS (SELECT item, quantity FROM ${path})
    SELECT o.quantity * r.unit AS total FROM items o JOIN \`${rates}\` r ON o.item = r.item`;
  const submitted = await SqlQueries.execute(sdk, { query: joinQuery, fallbackBranchIds: ['missing', branch, 'master'] });
  assert.equal(submitted.type, 'succeeded');
  assert.deepEqual(await readRows(sdk, submitted.queryId), [{ total: 21 }]);
  await assert.rejects(SqlQueries.execute(client(first, await issue(otherIdentity)), { query: joinQuery }),
    { errorName: 'ReadQueryInputsPermissionDenied' });

  const asyncBindings = {
    ...bindings, FOUNDRY_SQL_ASYNC_ENABLED: 'true',
    FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://dataset-coordinator.yataverse.test',
    FOUNDRY_EXECUTION_COORDINATOR_KEY: rpcKey,
  };
  const asyncWorker = (await start(asyncBindings, egress)).mf;
  workers.push(asyncWorker);
  const asyncQuery = await SqlQueries.execute(client(asyncWorker), { query: joinQuery });
  assert.equal(asyncQuery.type, 'running');
  const observer = (await start({ ...asyncBindings, FOUNDRY_SQL_ASYNC_ENABLED: 'false' }, egress)).mf;
  workers.push(observer);
  assert.deepEqual(await readRows(client(observer), asyncQuery.queryId), [{ total: 6 }]);

  const denied = (await start({ ...asyncBindings, FOUNDRY_SQL_DATASETS: JSON.stringify([
    catalog[0], { ...catalog[1], readers: [otherIdentity] },
  ]) }, egress)).mf;
  workers.push(denied);
  for (const queryId of [submitted.queryId, asyncQuery.queryId]) {
    await assert.rejects(SqlQueries.getStatus(client(denied), queryId), { errorName: 'ReadQueryInputsPermissionDenied' });
    await assert.rejects(SqlQueries.getResults(client(denied), queryId), { errorName: 'ReadQueryInputsPermissionDenied' });
  }
  const advanced = (await start({ ...bindings, FOUNDRY_SQL_DATASETS: JSON.stringify([
    { ...catalog[0], branches: { master: pin(master), [branch]: pin(history) } }, catalog[1],
  ]) }, egress)).mf;
  workers.push(advanced);
  await assert.rejects(SqlQueries.getResults(client(advanced), submitted.queryId), { errorName: 'ReadQueryInputsPermissionDenied' });
});

test('official Platform SDK reads Dataset metadata, branches, schemas and tables with CAR authorization', { timeout: 25000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.4d3ce075-5d95-4cd1-afd6-feb1b59d4a72';
  const rid = 'ri.foundry.main.dataset.4b655e46-b08c-4dcb-9c26-b882215f2249';
  const ridLab = 'ri.foundry.main.dataset.844841c3-cfdc-4348-b8a6-1df4c9ae82c0';
  const ridHidden = 'ri.foundry.main.dataset.edd530b4-ca40-4167-ba57-d2e7b4671276';
  const ridUnknown = 'ri.foundry.main.dataset.839e9a24-e969-4627-9a32-d15f04db772f';
  const parentFolderRid = 'ri.compass.main.folder.d8186b62-4410-454b-bd4a-48ee43216286';
  const historical = 'ri.foundry.main.transaction.47532637-2f94-438c-b13c-da44b3a09679';
  const legacy = 'ri.foundry.main.transaction.cbd1f18d-8eaf-461a-9b2f-b149d7e20623';
  const explicitHead = 'ri.foundry.main.transaction.11532637-2f94-438c-b13c-da44b3a09679';
  const branch = 'lab/2026';
  const branchReader = { ...carReader, clientId: 'dataset-master-only' };
  const restricted = { ...restrictedReader, view: { rows: [] } };
  const key = randomBytes(32).toString('base64url');
  const sku = { name: 'sku', type: 'string' };
  const units = { name: 'units', type: 'long' };
  const price = { name: 'price', type: 'decimal(22,3)' };
  const labels = { name: 'labels', type: 'array<string>' };
  const entry = (id, columns, rows) => privateCarFixture(ontology,
    buildOntologySnapshot({ id, datasetTables: { rows: { columns, rows } } }), key);
  const [master, lab, old] = await Promise.all([
    entry('dataset-head', [sku, units, price, labels], [
      { sku: 'a,z', units: '9223372036854775807', price: '1234567890123456789.125', labels: ['fresh'] },
      { sku: 'b', units: null, price: null, labels: [] },
    ]),
    entry('dataset-lab', [sku, units], [{ sku: 'experiment', units: 1 }]),
    entry('dataset-historical', [sku, units], [{ sku: 'archive', units: 3 }]),
  ]);
  const b2 = fakeB2();
  for (const item of [master, lab, old]) b2.objects.set('/bucket/ipld/' + item.storeKey, item.encrypted);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (identity = carReader, scope = 'api:datasets-read') => new SignJWT({ scope, client_id: identity.clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'dataset-reads', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(identity.subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const pin = item => ({ basisCid: item.snapshot.basisCid, table: 'rows' });
  const masterMetadata = { transactionType: 'APPEND', createdTime: '2026-01-02T00:00:00.123456789Z', closedTime: '2026-01-02T00:01:00Z' };
  const labMetadata = { transactionType: 'UPDATE', createdTime: '2026-01-02T01:00:00.123456788+01:00' };
  const historicalMetadata = { transactionType: 'SNAPSHOT', createdTime: '2026-01-01T09:00:00Z' };
  const catalog = {
    rid, path: '/Pilot/Orders', parentFolderRid,
    readers: [carReader, branchReader, restricted],
    branches: {
      master: { ...pin(master), transactionMetadata: masterMetadata },
      [branch]: { ...pin(lab), transactionRid: explicitHead },
    },
    transactions: {
      [historical]: { ...pin(old), branch: 'master', transactionMetadata: historicalMetadata },
      [explicitHead]: { ...pin(lab), branch, transactionMetadata: labMetadata },
      [legacy]: { ...pin(old), branch: 'master' },
    },
  };
  const bindings = {
    ...master.configuration,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'dataset-reads' }] }),
    FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS: [lab, old].map(item => item.snapshot.basisCid).join(','),
    FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({
      [master.snapshot.basisCid]: [carReader, branchReader, restricted],
      [lab.snapshot.basisCid]: [carReader], [old.snapshot.basisCid]: [carReader],
    }),
    FOUNDRY_SQL_DATASETS: JSON.stringify([
      catalog,
      { rid: ridLab, path: '/Pilot/Lab', branches: { master: pin(lab) } },
      { rid: ridHidden, path: '/Pilot/Restricted', branches: { master: pin(master) }, readers: [] },
    ]),
  };
  const { mf } = await start(bindings, b2);
  t.after(() => mf.dispose());
  const owner = await issue();
  const client = (token = owner) => createPlatformClient('https://yataverse.com', async () => token, undefined,
    (input, init) => mf.dispatchFetch(input, init));
  const sdk = client();
  assert.deepEqual(await Datasets.get(sdk, rid), { rid, name: 'Orders', parentFolderRid });
  assert.deepEqual(await Branches.get(sdk, rid, branch), { name: branch, transactionRid: explicitHead });
  const first = await Branches.list(sdk, rid, { pageSize: 1 });
  assert.deepEqual(first.data, [{ name: branch, transactionRid: explicitHead }]);
  assert.ok(first.nextPageToken);
  const second = await Branches.list(sdk, rid, { pageSize: 1, pageToken: first.nextPageToken });
  const [head] = second.data;
  assert.match(head.transactionRid!, /^ri\.foundry\.yataverse\.transaction\./);
  assert.equal(head.name, 'master');
  assert.equal(second.nextPageToken, undefined);
  await assert.rejects(Branches.list(sdk, rid, { pageSize: 0 }), { errorName: 'InvalidPageSize' });

  await t.test('official SDK discovers committed Dataset transactions and authorized history', async () => {
    const masterTransaction = { rid: head.transactionRid, status: 'COMMITTED', ...masterMetadata };
    const labTransaction = { rid: explicitHead, status: 'COMMITTED', ...labMetadata };
    const historicalTransaction = { rid: historical, status: 'COMMITTED', ...historicalMetadata };
    assert.deepEqual(await Transactions.get(sdk, rid, head.transactionRid!), masterTransaction);
    assert.deepEqual(await Transactions.get(sdk, rid, explicitHead), labTransaction);
    assert.deepEqual(await Transactions.get(sdk, rid, historical), historicalTransaction);
    assert.equal((await Datasets.getSchema(sdk, rid, { endTransactionRid: legacy })).endTransactionRid, legacy);
    await assert.rejects(Transactions.get(sdk, rid, legacy), { errorName: 'TransactionNotFound' });
    await assert.rejects(Transactions.get(sdk, ridUnknown, legacy), { errorName: 'DatasetNotFound' });

    const firstPage = await Datasets.transactions(sdk, rid, { preview: true, pageSize: 1 });
    assert.deepEqual(firstPage.data, [masterTransaction]);
    assert.ok(firstPage.nextPageToken);
    const secondPage = await Datasets.transactions(sdk, rid, { preview: true, pageSize: 1, pageToken: firstPage.nextPageToken });
    assert.deepEqual(secondPage.data, [labTransaction]);
    assert.ok(secondPage.nextPageToken);
    assert.deepEqual(await Datasets.transactions(sdk, rid, { preview: true, pageSize: 1, pageToken: secondPage.nextPageToken }),
      { data: [historicalTransaction] });
    assert.deepEqual(await Branches.transactions(sdk, rid, 'master', { preview: true }), { data: [masterTransaction, historicalTransaction] });
    assert.deepEqual(await Branches.transactions(sdk, rid, branch, { preview: true, pageSize: 50 }), { data: [labTransaction] });
    assert.deepEqual(await Datasets.transactions(sdk, ridLab, { preview: true }), { data: [] });
    await assert.rejects(Branches.transactions(sdk, rid, branch, { preview: true, pageSize: 51 }), { errorName: 'InvalidPageSize' });
    await assert.rejects(Branches.transactions(sdk, rid, branch, { preview: true, pageSize: 0 }), { errorName: 'InvalidPageSize' });
    await assert.rejects(Datasets.transactions(sdk, rid), { errorName: 'PreviewModeRequired' });
    await assert.rejects(Branches.transactions(sdk, rid, branch, { preview: false }), { errorName: 'PreviewModeRequired' });

    const limitedClient = client(await issue(branchReader));
    assert.deepEqual(await Datasets.transactions(limitedClient, rid, { preview: true }), { data: [masterTransaction] });
    await assert.rejects(Transactions.get(limitedClient, rid, historical), { errorName: 'TransactionNotFound' });
    await assert.rejects(Branches.transactions(limitedClient, rid, branch, { preview: true }), { errorName: 'BranchNotFound' });
    await assert.rejects(Datasets.transactions(limitedClient, rid, { preview: true, pageSize: 1, pageToken: firstPage.nextPageToken }),
      { errorName: 'InvalidPageToken' });
    await assert.rejects(Branches.transactions(sdk, rid, branch, { preview: true, pageToken: firstPage.nextPageToken }),
      { errorName: 'InvalidPageToken' });
    const onlyRowView = client(await issue(restricted));
    await assert.rejects(Datasets.transactions(onlyRowView, rid, { preview: true }), { errorName: 'DatasetNotFound' });
    const wrongScope = client(await issue(carReader, 'api:ontologies-read'));
    await assert.rejects(Branches.transactions(wrongScope, rid, branch, { preview: true }), {
      errorName: 'GetBranchTransactionHistoryPermissionDenied', parameters: { datasetRid: rid, branchName: branch },
    });

    const malformedCatalog = { ...catalog, transactions: { [historical]: {
      ...catalog.transactions[historical], transactionMetadata: { ...historicalMetadata, createdTime: '2026-02-30T01:00:00Z' },
    } } };
    const invalid = (await start({ ...bindings, FOUNDRY_SQL_DATASETS: JSON.stringify([malformedCatalog]) }, b2)).mf;
    t.after(() => invalid.dispose());
    const response = await invalid.dispatchFetch('https://yataverse.com/api/v2/datasets/' + rid + '/transactions/' + historical, {
      headers: { authorization: 'Bearer ' + owner },
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).errorName, 'DatasetSqlCatalogUnavailable');
  });

  const schema = await Datasets.getSchema(sdk, rid);
  assert.equal(schema.endTransactionRid, head.transactionRid);
  assert.deepEqual(schema.schema.fieldSchemaList, [
    { name: 'sku', nullable: true, type: 'STRING' },
    { name: 'units', nullable: true, type: 'LONG' },
    { name: 'price', nullable: true, type: 'DECIMAL', precision: 22, scale: 3 },
    { name: 'labels', nullable: true, type: 'ARRAY', arraySubtype: { nullable: true, type: 'STRING' } },
  ]);
  assert.deepEqual(await Datasets.getSchema(sdk, rid, {
    endTransactionRid: head.transactionRid, versionId: schema.versionId,
  }), schema);
  const past = await Datasets.getSchema(sdk, rid, { endTransactionRid: historical });
  assert.notEqual(past.versionId, schema.versionId);
  assert.equal(past.endTransactionRid, historical);
  assert.equal((await Datasets.getSchema(sdk, rid, { branchName: branch })).endTransactionRid, explicitHead);
  await assert.rejects(Datasets.getSchema(sdk, rid, { versionId: 'unknown' }), { errorName: 'SchemaNotFound' });

  await t.test('official SDK fetches a batch of authorized Dataset schemas', async () => {
    const labSchema = await Datasets.getSchema(sdk, ridLab);
    assert.deepEqual(await Datasets.getSchemaBatch(sdk, [
      { datasetRid: ridHidden }, { datasetRid: ridUnknown }, { datasetRid: ridLab },
      { datasetRid: rid, branchName: 'master', endTransactionRid: historical, versionId: past.versionId },
    ]), { data: { [ridLab]: labSchema, [rid]: past } });
    assert.deepEqual(await Datasets.getSchemaBatch(sdk, [{ datasetRid: rid, versionId: 'unknown' }]), { data: {} });
    assert.deepEqual(await Datasets.getSchemaBatch(sdk, []), { data: {} });

    const limitedClient = client(await issue(branchReader));
    assert.deepEqual(await Datasets.getSchemaBatch(limitedClient, [
      { datasetRid: rid }, { datasetRid: ridLab }, { datasetRid: ridHidden }, { datasetRid: ridUnknown },
    ]), { data: { [rid]: schema } });
    assert.deepEqual(await Datasets.getSchemaBatch(limitedClient, [{ datasetRid: rid, endTransactionRid: historical }]), { data: {} });
    assert.deepEqual(await Datasets.getSchemaBatch(limitedClient, [
      { datasetRid: rid }, { datasetRid: rid, branchName: branch },
    ]), { data: {} });
    const onlyRowView = client(await issue(restricted));
    assert.deepEqual(await Datasets.getSchemaBatch(onlyRowView, [{ datasetRid: rid }]), { data: {} });
    const deniedWorker = (await start({ ...bindings, READ_DENY_CIDS: lab.snapshot.basisCid }, b2)).mf;
    t.after(() => deniedWorker.dispose());
    const deniedClient = createPlatformClient('https://yataverse.com', async () => owner, undefined,
      (input, init) => deniedWorker.dispatchFetch(input, init));
    assert.deepEqual(await Datasets.getSchemaBatch(deniedClient, [
      { datasetRid: rid }, { datasetRid: ridLab },
    ]), { data: { [rid]: schema } });
    await assert.rejects(Datasets.getSchemaBatch(client(await issue(carReader, 'api:ontologies-read')), [{ datasetRid: rid }]),
      { statusCode: 403, errorName: 'PermissionDenied' });

    const inputs = Array.from({ length: 1000 }, () => ({ datasetRid: rid }));
    assert.deepEqual(await Datasets.getSchemaBatch(sdk, inputs), { data: { [rid]: schema } });
    await assert.rejects(Datasets.getSchemaBatch(sdk, [...inputs, { datasetRid: rid }]),
      { statusCode: 400, errorName: 'InvalidBatchRequest' });

    const url = 'https://yataverse.com/api/v2/datasets/getSchemaBatch';
    const headers = { authorization: 'Bearer ' + owner, 'content-type': 'application/json', origin: 'http://localhost:3000' };
    const wire = await mf.dispatchFetch(url, { method: 'POST', headers, body: JSON.stringify([{ datasetRid: rid }]) });
    assert.equal(wire.headers.get('access-control-allow-origin'), headers.origin);
    assert.equal(wire.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await wire.json(), { data: { [rid]: schema } });
    const wrongMethod = await mf.dispatchFetch(url, { headers });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get('allow'), 'POST');
    await wrongMethod.body?.cancel();
    for (const body of [null, [null], [{ datasetRid: rid, branchName: true }], [{ datasetRid: rid, endTransactionRid: 'bad' }]]) {
      const invalid = await mf.dispatchFetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
      assert.equal(invalid.status, 400);
      assert.equal((await invalid.json()).errorName, 'InvalidBatchRequest');
    }
    const tooLarge = await mf.dispatchFetch(url, { method: 'POST', headers, body: ' '.repeat(2 * 1024 * 1024 + 1) });
    assert.equal(tooLarge.status, 413);
    assert.equal((await tooLarge.json()).errorName, 'RequestBodyTooLarge');
  });

  const csv = await Datasets.readTable(sdk, rid, { format: 'CSV', columns: ['units', 'sku', 'price'], rowLimit: 1 });
  assert.match(csv.headers.get('content-type')!, /^text\/csv/);
  assert.equal(csv.headers.get('cache-control'), 'no-store');
  assert.equal(await csv.text(), 'units,sku,price\r\n9223372036854775807,"a,z",1234567890123456789.125\r\n');
  const readArrow = async (options: Parameters<typeof Datasets.readTable>[2]) =>
    decodeArrowIpcStream(new Uint8Array(await (await Datasets.readTable(sdk, rid, options)).arrayBuffer()));
  const result = await readArrow({ format: 'ARROW', columns: ['labels', 'units'], endTransactionRid: head.transactionRid });
  assert.deepEqual(result.rows, [{ labels: ['fresh'], units: '9223372036854775807' }, { labels: [], units: null }]);
  const noRows = await readArrow({ format: 'ARROW', columns: [], rowLimit: 0 });
  assert.deepEqual(noRows.columns, ['sku', 'units', 'price', 'labels']);
  assert.deepEqual(noRows.rows, []);
  assert.deepEqual((await readArrow({
    format: 'ARROW', columns: [], startTransactionRid: historical, endTransactionRid: historical,
  })).rows, [{ sku: 'archive', units: 3 }]);
  const csvQuery = new URL('https://yataverse.com/api/v2/datasets/' + rid + '/readTable');
  csvQuery.search = 'format=CSV&columns=units%2Csku&rowLimit=1';
  const anonymous = await mf.dispatchFetch(csvQuery.href);
  assert.equal(anonymous.status, 401);
  assert.equal((await anonymous.json()).errorName, 'Unauthorized');
  const requestHeaders = { authorization: 'Bearer ' + owner, origin: 'http://localhost:3000' };
  const wire = await mf.dispatchFetch(csvQuery.href, { headers: requestHeaders });
  assert.equal(wire.headers.get('access-control-allow-origin'), requestHeaders.origin);
  assert.equal(await wire.text(), 'units,sku\r\n9223372036854775807,"a,z"\r\n');
  await assert.rejects(Datasets.readTable(sdk, rid, { format: 'CSV', columns: [] }), { errorName: 'ColumnTypesNotSupported' });
  await assert.rejects(Datasets.readTable(sdk, rid, {
    format: 'ARROW', columns: [], startTransactionRid: historical, endTransactionRid: head.transactionRid,
  }), { errorName: 'InvalidParameterCombination' });

  const sdkMasterOnly = client(await issue(branchReader));
  assert.deepEqual(await Branches.list(sdkMasterOnly, rid), { data: [head] });
  await assert.rejects(Branches.list(sdkMasterOnly, rid, { pageSize: 1, pageToken: first.nextPageToken }),
    { errorName: 'InvalidPageToken' });
  await assert.rejects(Branches.get(sdkMasterOnly, rid, branch), { errorName: 'BranchNotFound' });
  await assert.rejects(Datasets.getSchema(sdkMasterOnly, rid, { branchName: branch }), { errorName: 'BranchNotFound' });
  await assert.rejects(Datasets.readTable(sdkMasterOnly, rid, { format: 'ARROW', columns: [], endTransactionRid: historical }),
    { errorName: 'SchemaNotFound' });
  const sdkRestricted = client(await issue(restricted));
  await assert.rejects(Datasets.get(sdkRestricted, rid), { errorName: 'DatasetNotFound' });
  await assert.rejects(Branches.list(sdkRestricted, rid), { errorName: 'DatasetNotFound' });
  const sdkOutsideCatalog = client(await issue({ ...carReader, clientId: 'unknown' }));
  await assert.rejects(Datasets.get(sdkOutsideCatalog, rid), { errorName: 'DatasetNotFound' });
  const sdkSqlOnly = client(await issue(carReader, 'api:sql-queries-read api:sql-queries-execute api:ontologies-read'));
  await assert.rejects(Datasets.getSchema(sdkSqlOnly, rid), { errorName: 'GetDatasetSchemaPermissionDenied' });
  await assert.rejects(Datasets.readTable(sdkSqlOnly, rid, { format: 'ARROW', columns: [] }),
    { errorName: 'ReadTableDatasetPermissionDenied' });
  const sql = 'SELECT sku FROM ' + '`' + rid + '` VERSION AS OF `' + head.transactionRid + '`';
  await assert.rejects(SqlQueries.execute(sdk, { query: sql }), { errorName: 'ExecuteSqlQueryPermissionDenied' });
  const saved = await SqlQueries.execute(sdkSqlOnly, { query: sql });
  const savedRows = decodeArrowIpcStream(new Uint8Array(await (await SqlQueries.getResults(sdkSqlOnly, saved.queryId)).arrayBuffer()));
  assert.deepEqual(savedRows.rows, [{ sku: 'a,z' }, { sku: 'b' }]);
});

test('official Platform SDK reads authorized Dataset files across a committed transaction lineage', { timeout: 25000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.4d3ce075-5d95-4cd1-afd6-feb1b59d4a72';
  const rid = 'ri.foundry.main.dataset.files';
  const legacyRid = 'ri.foundry.main.dataset.legacy';
  const base = 'ri.foundry.main.transaction.files-root';
  const append = 'ri.foundry.main.transaction.files-append';
  const update = 'ri.foundry.main.transaction.files-update';
  const drop = 'ri.foundry.main.transaction.files-drop';
  const reset = 'ri.foundry.main.transaction.files-reset';
  const fork = 'ri.foundry.main.transaction.files-fork';
  const sharedPath = '送付/January + 100%.csv';
  const relatedPath = sharedPath + '.backup';
  const untouched = 'kept.txt';
  const removed = 'removed.txt';
  const fileTime = '2026-12-01T12:30:00.123456789Z';
  const key = randomBytes(32).toString('base64url');
  const content = (path: string, text: string) => ({ path, updatedTime: fileTime, contentBase64: Buffer.from(text).toString('base64') });
  const typeTable = { columns: [{ name: 'count', type: 'integer' }], rows: [{ count: 23 }] };
  const snapshot = (id: string, changes?: unknown[]) => buildOntologySnapshot({
    id, ...(changes === undefined
      ? { datasetTables: { orders: typeTable } } : { datasetFileChanges: { orders: changes } }),
  });
  const original = snapshot('files-root', [content(relatedPath, ''), content(sharedPath, 'first'),
    content(untouched, 'kept'), content(removed, 'remove me')]);
  const originalVerified = verifyOntologySnapshot(original.carBytes);
  assert.deepEqual(originalVerified.datasetFileChanges, original.datasetFileChanges);
  const tampered = new Map(original.blocks);
  tampered.delete(original.blockCids.datasetFileChanges);
  assert.throws(() => verifyOntologySnapshot(tampered, { rootCid: original.basisCid }), { code: 'closure-incomplete' });
  assert.throws(() => snapshot('invalid-path', [content('a/../b', '')]), { code: 'invalid-dataset-file-path' });
  assert.throws(() => snapshot('duplicate', [content(sharedPath, 'a'), { path: sharedPath, deleted: true }]),
    { code: 'invalid-dataset-file-path' });

  const snapshots = await Promise.all([
    original,
    snapshot('files-append', [content('added.txt', 'append')]),
    snapshot('files-update', [content(sharedPath, 'second')]),
    snapshot('files-drop', [{ path: removed, deleted: true }]),
    snapshot('files-reset', [content('fresh.txt', 'only fresh'), content('zero', '')]),
    snapshot('files-fork', [content('fork.txt', 'a fork')]),
    snapshot('typed-legacy'),
  ].map(source => privateCarFixture(ontology, source, key)));
  const [rootCar, appendCar, updateCar, dropCar, resetCar, forkCar, legacyCar] = snapshots;
  const b2 = fakeB2();
  for (const car of snapshots) b2.objects.set('/bucket/ipld/' + car.storeKey, car.encrypted);
  const partial = { ...carReader, clientId: 'missing-files-append' };
  const secondReader = { ...carReader, clientId: 'second-file-reader' };
  const restricted = { ...restrictedReader, view: { rows: [] } };
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (identity = carReader, scope = 'api:datasets-read') => new SignJWT({ scope, client_id: identity.clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'dataset-files', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(identity.subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const pin = car => ({ basisCid: car.snapshot.basisCid, table: 'orders' });
  const tx = (car, transactionType: string, parentTransactionRid: string | null) => ({
    ...pin(car), parentTransactionRid, transactionMetadata: { transactionType, createdTime: fileTime },
  });
  const branch = 'research/fork';
  const catalog = [
    {
      rid, path: '/Pilot/Files',
      branches: {
        master: { ...tx(dropCar, 'DELETE', update), transactionRid: drop },
        reset: { ...tx(resetCar, 'SNAPSHOT', drop), transactionRid: reset },
        [branch]: { ...tx(forkCar, 'APPEND', base), transactionRid: fork },
      },
      transactions: {
        [base]: { ...tx(rootCar, 'SNAPSHOT', null), branch: 'master' },
        [append]: { ...tx(appendCar, 'APPEND', base), branch: 'master' },
        [update]: { ...tx(updateCar, 'UPDATE', append), branch: 'master' },
      },
    },
    { rid: legacyRid, path: '/Pilot/Legacy', branches: { master: pin(legacyCar) } },
  ];
  const bindings = {
    ...dropCar.configuration,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'dataset-files' }] }),
    FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS: snapshots.filter(car => car !== dropCar).map(car => car.snapshot.basisCid).join(','),
    FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify(Object.fromEntries(snapshots.map(car => [
      car.snapshot.basisCid, [carReader, secondReader, restricted, ...(car === appendCar ? [] : [partial])],
    ]))),
    FOUNDRY_SQL_DATASETS: JSON.stringify(catalog),
  };
  const { mf } = await start(bindings, b2);
  t.after(() => mf.dispose());
  const token = await issue();
  const client = (auth = token) => createPlatformClient('https://yataverse.com', async () => auth, undefined,
    (input, init) => mf.dispatchFetch(input, init));
  const sdk = client();
  const list = async (options?: Parameters<typeof Files.list>[2]) => (await Files.list(sdk, rid, options)).data;
  const names = async (options?: Parameters<typeof Files.list>[2]) => (await list(options)).map(file => file.path);
  const metadata = (path, sizeBytes, transactionRid) => ({ path, sizeBytes, transactionRid, updatedTime: fileTime });

  assert.deepEqual(await names(), ['added.txt', untouched, sharedPath, relatedPath]);
  assert.deepEqual(await Files.get(sdk, rid, sharedPath), metadata(sharedPath, '6', update));
  const body = await Files.content(sdk, rid, sharedPath);
  assert.equal(body.headers.get('content-type'), 'application/octet-stream');
  assert.equal(body.headers.get('cache-control'), 'no-store');
  assert.equal(await body.text(), 'second');
  assert.equal((await (await Files.content(sdk, rid, relatedPath)).arrayBuffer()).byteLength, 0);
  assert.deepEqual(await list({ pathPrefix: sharedPath }), [metadata(sharedPath, '6', update)]);
  assert.deepEqual(await names({ pathPrefix: '送付/' }), [sharedPath, relatedPath]);
  assert.deepEqual(await names({ pathPrefix: '' }), ['added.txt', untouched, sharedPath, relatedPath]);
  assert.deepEqual(await names({ endTransactionRid: append }), ['added.txt', untouched, removed, sharedPath, relatedPath]);
  assert.deepEqual(await Files.get(sdk, rid, sharedPath, { endTransactionRid: append }), metadata(sharedPath, '5', base));
  assert.deepEqual(await names({ startTransactionRid: append, endTransactionRid: append }), ['added.txt']);
  assert.deepEqual(await names({ startTransactionRid: append, endTransactionRid: update }), ['added.txt', sharedPath]);
  assert.deepEqual(await names({ branchName: 'reset', startTransactionRid: base, endTransactionRid: reset }), ['fresh.txt', 'zero']);
  assert.deepEqual(await names({ branchName: branch }), ['fork.txt', untouched, removed, sharedPath, relatedPath]);
  assert.deepEqual(await names({ branchName: branch, endTransactionRid: base }), [untouched, removed, sharedPath, relatedPath]);
  await assert.rejects(Files.list(sdk, rid, { branchName: branch, endTransactionRid: update }), { errorName: 'InvalidParameterCombination' });
  await assert.rejects(Files.list(sdk, rid, { startTransactionRid: append, endTransactionRid: fork }), { errorName: 'InvalidParameterCombination' });
  await assert.rejects(Files.list(sdk, rid, { startTransactionRid: append }), { errorName: 'InvalidParameterCombination' });
  assert.deepEqual(await names({ endTransactionRid: update }), ['added.txt', untouched, removed, sharedPath, relatedPath]);
  assert.deepEqual(await names({ startTransactionRid: drop, endTransactionRid: drop }), []);
  await assert.rejects(Files.get(sdk, rid, removed), { errorName: 'FileNotFoundOnBranch' });
  await assert.rejects(Files.content(sdk, rid, removed, { startTransactionRid: drop, endTransactionRid: drop }),
    { errorName: 'FileNotFoundOnTransactionRange' });
  await assert.rejects(Files.get(sdk, rid, '/bad'), { errorName: 'InvalidFilePath' });

  const page = await Files.list(sdk, rid, { pageSize: 2 });
  assert.deepEqual(page.data.map(file => file.path), ['added.txt', untouched]);
  assert.ok(page.nextPageToken);
  assert.deepEqual(await names({ pageSize: 2, pageToken: page.nextPageToken }), [sharedPath, relatedPath]);
  await assert.rejects(Files.list(client(await issue(secondReader)), rid, { pageSize: 2, pageToken: page.nextPageToken }),
    { errorName: 'InvalidPageToken' });
  await assert.rejects(Files.list(sdk, rid, { pathPrefix: '送付/', pageToken: page.nextPageToken }),
    { errorName: 'InvalidPageToken' });

  const narrowed = client(await issue(partial));
  await assert.rejects(Files.list(narrowed, rid), { errorName: 'TransactionNotFound', parameters: { datasetRid: rid, transactionRid: append } });
  assert.deepEqual((await Files.list(narrowed, rid, { branchName: 'reset', startTransactionRid: base, endTransactionRid: reset }))
    .data.map(file => file.path), ['fresh.txt', 'zero']);
  await assert.rejects(Files.list(client(await issue(restricted)), rid), { errorName: 'DatasetNotFound' });
  await assert.rejects(Files.content(client(await issue(carReader, 'api:ontologies-read')), rid, sharedPath),
    { errorName: 'GetFileContentPermissionDenied', parameters: { datasetRid: rid, filePath: sharedPath } });
  assert.equal((await Datasets.get(sdk, rid)).name, 'Files');
  assert.equal((await Transactions.get(sdk, rid, drop)).status, 'COMMITTED');
  assert.equal((await Datasets.getSchema(sdk, legacyRid)).schema.fieldSchemaList[0].name, 'count');
  await assert.rejects(Datasets.getSchema(sdk, rid), { errorName: 'SchemaNotFound' });
  const legacyResponse = await mf.dispatchFetch('https://yataverse.com/api/v2/datasets/' + legacyRid + '/files', {
    headers: { authorization: 'Bearer ' + token },
  });
  assert.equal(legacyResponse.status, 503);
  assert.equal((await legacyResponse.json()).errorName, 'DatasetFileHistoryUnavailable');
});

test('official Platform SDK reads and executes preview Functions v2 through workerd', { timeout: 15000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const auth = (scope: string, subject: string, clientId: string) => new SignJWT({ scope, client_id: clientId })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'functions' }).setIssuer('https://auth.awai.network')
    .setAudience('https://yataverse.com').setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const snapshot = stagedSnapshot();
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const ontology = 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222';
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_VALUE_TYPES: JSON.stringify(valueTypeCatalog(ontology)),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'functions' }] }),
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_SQL_FUNCTIONS: JSON.stringify([sqlPriceFunction, { apiName: 'unrelatedInvalidSql', sql: '' }]),
  }, b2);
  t.after(() => mf.dispose());
  const scopedClient = (scope: string, subject = 'functions-user', clientId = 'functions-client') =>
    createPlatformClient('https://yataverse.com', () => auth(scope, subject, clientId), undefined,
    (input, init) => mf.dispatchFetch(input, init));
  const both = scopedClient('api:functions-read api:functions-execute');
  await assertFunctionsV2(both);
  const id = await assertAsyncFunctionsV2(both, 'yataverse');
  for (let attempt = 0; attempt < 20; attempt++) {
    const count = await (await mf.dispatchFetch('https://yataverse.com/bench/function-canceled')).json();
    if (count === 1) break;
    await delay(25);
  }
  assert.equal(await (await mf.dispatchFetch('https://yataverse.com/bench/function-canceled')).json(), 1);
  for (const outsider of [
    scopedClient('api:functions-execute', 'another-user'),
    scopedClient('api:functions-execute', 'functions-user', 'another-client'),
  ]) {
    await assert.rejects(Execution.getResult(outsider, id, {}, preview), { statusCode: 404, errorName: 'ExecutionNotFound' });
    await assert.rejects(Execution.cancel(outsider, id, preview), { statusCode: 404, errorName: 'ExecutionNotFound' });
  }

  const reader = scopedClient('api:functions-read');
  await assert.rejects(Query.executeAsync(reader, globalName, { parameters: { price: 2 } }, preview),
    { statusCode: 403, errorName: 'ExecuteAsyncQueryPermissionDenied' });
  await assert.rejects(Execution.getResult(reader, id, {}, preview),
    { statusCode: 403, errorName: 'GetResultExecutionPermissionDenied' });
  await assert.rejects(Execution.cancel(reader, id, preview), { statusCode: 403, errorName: 'CancelExecutionPermissionDenied' });
  assert.equal((await Query.get(reader, 'getAwaiVmUiPolicy', preview)).apiName, 'getAwaiVmUiPolicy');
  await assertFunctionValueTypes(reader);
  await assert.rejects(Query.execute(reader, globalName, { parameters: { price: 2 } }, preview),
    { statusCode: 403, errorName: 'ExecuteQueryPermissionDenied' });
  const executor = scopedClient('api:functions-execute');
  assert.deepEqual(await Query.execute(executor, globalName, { parameters: { price: 2 } }, preview), { value: 12 });
  await assert.rejects(Query.get(executor, globalName, preview), { statusCode: 403 });
  await assert.rejects(ValueType.get(executor, valueTypeRid, preview), { statusCode: 403, errorName: 'PermissionDenied' });
  await assert.rejects(VersionId.get(executor, valueTypeRid, previousValueType.versionId, preview),
    { statusCode: 403, errorName: 'PermissionDenied' });
  const ontologyReader = scopedClient('api:ontologies-read');
  await assert.rejects(Query.get(ontologyReader, globalName, preview), { statusCode: 403 });
  await assertOntologyQueryVersions(ontologyReader, ontology);
  const full = await assertOntologyQueryCatalog(ontologyReader, ontology);
  const sdk = createClient('https://yataverse.com', ontology,
    () => auth('api:ontologies-read', 'functions-user', 'functions-client'), undefined,
    (input, init) => mf.dispatchFetch(input, init));
  await assertGeneratedQuerySdk(t, full, sdk);
  await assert.rejects(listOntologyQueryTypes(both, ontology), { statusCode: 403, errorName: 'PermissionDenied' });
  for (const branch of [branchRid, functionBranchRid]) {
    await assert.rejects(getOntologyQueryType(ontologyReader, ontology, 'getAwaiVmUiPolicy', { branch }),
      { statusCode: 404, errorName: 'QueryTypeNotFound' });
  }
  assert.equal((await getOntologyQueryType(ontologyReader, ontology, sqlName, { branch: functionBranchRid })).apiName, sqlName);
  await assert.rejects(getOntologyQueryType(both, ontology, sqlName, { branch: branchRid }),
    { statusCode: 403, errorName: 'PermissionDenied' });
  const page = await listOntologyQueryTypes(ontologyReader, ontology, { pageSize: 1 });
  const otherReader = scopedClient('api:ontologies-read', 'other-subject');
  await assert.rejects(listOntologyQueryTypes(otherReader, ontology, { pageSize: 1, pageToken: page.nextPageToken }),
    { statusCode: 400, errorName: 'InvalidPageToken' });
  const builtIn = await executeOntologyQuery(ontologyReader, ontology, 'getAwaiVmUiPolicy', { parameters: {} }, { version: '~1.0' });
  assert.equal(JSON.parse(String(builtIn.value)).schema, 'awai.vm.ui.v1');
});

test('official SDK reads and executes SQL Function versions pinned by an approved Ontology CAR', { timeout: 15000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const authorization = await new SignJWT({ scope: 'api:ontologies-read api:functions-read api:functions-execute', client_id: 'car-sql-reader' })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'car-sql' }).setIssuer('https://auth.awai.network')
    .setAudience('https://yataverse.com').setSubject('car-sql-reader').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const name = 'readCarPrice';
  const sql = amount => 'SELECT price + ' + amount + ' AS total FROM Reading';
  const v1 = { apiName: name, rid: 'ri.function-registry.main.function.car-price', version: '1.0.0',
    sql: sql(1), publishedAt: '2026-12-11T09:00:00Z',
    output: { type: 'array', subType: { type: 'typeReference', typeId: 'Row' } },
    typeReferences: { Row: { type: 'struct', fields: [{ name: 'total', fieldType: { type: 'integer' } }] } } };
  const spec = {
    id: 'published-sql-functions', includeDefaults: false,
    objectTypes: [{ id: 'Reading', key: ['id'], attributes: { id: 'string', price: 'integer' } }],
    connectors: [{ id: 'readings', objectType: 'Reading' }],
    facts: [{ connectorId: 'readings', id: 'sample', price: 40 }],
  };
  const v2 = { ...v1, version: '2.0.0', sql: sql(2), publishedAt: '2026-12-11T08:00:00Z' };
  const snapshot = buildOntologySnapshot({ ...spec, sqlFunctions: [v1, v2] });
  const unapproved = buildOntologySnapshot({ ...spec, sqlFunctions: [{ ...v1, apiName: 'unapprovedQuery' }] });
  const b2 = fakeB2();
  for (const car of [snapshot, unapproved]) {
    for (const [cid, bytes] of car.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  }
  const config = {
    FOUNDRY_ONTOLOGY_RID: 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222',
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'car-sql' }] }),
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_SQL_FUNCTIONS: JSON.stringify([{ ...v1, version: '9.0.0', sql: sql(99) }, { apiName: 'legacyQuery', sql: sql(7) }]),
  };
  async function clients(extra = {}) {
    const { mf } = await start({ ...config, ...extra }, b2);
    const fetcher: typeof fetch = (input, init) => mf.dispatchFetch(input, init);
    const client = createPlatformClient('https://yataverse.com', async () => authorization, undefined, fetcher);
    return { mf, client };
  }
  const selected = (client: Awaited<ReturnType<typeof clients>>['client']) =>
    OntologiesV2.loadMetadata(client, config.FOUNDRY_ONTOLOGY_RID, {
      objectTypes: [], linkTypes: [], actionTypes: [], interfaceTypes: [],
      queryTypes: [name, name + ':2.0.0', name + ':9.0.0', 'unapprovedQuery'],
    }, preview);
  async function verify(client: Awaited<ReturnType<typeof clients>>['client']) {
    const latest = await Query.get(client, name, preview);
    assert.equal(latest.version, '2.0.0');
    assert.deepEqual(latest.typeReferences, v1.typeReferences);
    assert.equal((await Query.getByRid(client, { ...preview, rid: v1.rid, version: v1.version })).version, '1.0.0');
    const scope = { ontology: config.FOUNDRY_ONTOLOGY_RID };
    await assert.rejects(Query.execute(client, name, {}, preview), { statusCode: 404 });
    assert.deepEqual(await Query.executeAsync(client, name, scope, preview), { type: 'completed', value: [{ total: 42 }] });
    assert.deepEqual(await Query.executeAsync(client, name, { ...scope, version: v1.version }, preview),
      { type: 'completed', value: [{ total: 41 }] });
    assert.deepEqual(await Query.executeAsync(client, name, { ...scope, latestVersionResolution: 'PUBLISH_TIME' }, preview),
      { type: 'completed', value: [{ total: 41 }] });
    assert.deepEqual(await Query.executeAsync(client, 'legacyQuery', scope, preview),
      { type: 'completed', value: [{ total: 47 }] });
    await assert.rejects(Query.get(client, 'unapprovedQuery', preview), { statusCode: 404 });
    await assert.rejects(Query.executeAsync(client, name, { ...scope, branch: 'missing' }, preview), { statusCode: 404 });
    const ranged = (version: string) => executeOntologyQuery(client, scope.ontology, name, { parameters: {} }, { version });
    assert.deepEqual((await ranged('^1.0.0')).value, [{ total: 41 }]);
    assert.deepEqual((await ranged('>=1.0.0 <3.0.0')).value, [{ total: 42 }]);
    await assert.rejects(ranged('^9.0.0'), { statusCode: 404, errorName: 'QueryTypeNotFound' });
    const metadata = await OntologiesV2.getFullMetadata(client, config.FOUNDRY_ONTOLOGY_RID, preview);
    assert.equal(metadata.queryTypes[name].version, '1.0.0');
    const selection = (await selected(client)).queryTypes;
    assert.deepEqual(Object.keys(selection), [name, name + ':2.0.0']);
    assert.deepEqual(selection[name], metadata.queryTypes[name]);
    assert.equal(selection[name + ':2.0.0'].version, '2.0.0');
    const catalog = await listOntologyQueryTypes(client, scope.ontology);
    assert.deepEqual(catalog.data.find(entry => entry.apiName === name), metadata.queryTypes[name]);
    assert.ok(!catalog.data.some(entry => entry.apiName === 'unapprovedQuery'));
    const batch = await getOntologyQueryTypeBatch(client, scope.ontology, { requests: [
      { queryTypeRid: v1.rid }, { queryTypeRid: v1.rid, functionVersion: '2.0.0' },
      { queryTypeRid: v1.rid, functionVersion: '9.0.0' },
    ] }, preview);
    assert.deepEqual(batch.data.map(entry => entry.version), ['1.0.0', '2.0.0']);
  }

  const first = await clients();
  try {
    await verify(first.client);
  } finally {
    await first.mf.dispose();
  }
  const restarted = await clients();
  t.after(() => restarted.mf.dispose());
  await verify(restarted.client);
  const denied = await clients({ READ_DENY_CIDS: snapshot.blockCids.sqlFunctions });
  t.after(() => denied.mf.dispose());
  await assert.rejects(Query.get(denied.client, name, preview), { statusCode: 451 });
  await assert.rejects(listOntologyQueryTypes(denied.client, config.FOUNDRY_ONTOLOGY_RID), { statusCode: 451 });
  await assert.rejects(OntologiesV2.getFullMetadata(denied.client, config.FOUNDRY_ONTOLOGY_RID, preview), { statusCode: 451 });
  await assert.rejects(selected(denied.client), { statusCode: 451 });
  await assert.rejects(getOntologyQueryType(denied.client, config.FOUNDRY_ONTOLOGY_RID, name, { branch: branchRid }),
    { statusCode: 451 });
  await assert.rejects(getOntologyQueryTypeBatch(denied.client, config.FOUNDRY_ONTOLOGY_RID,
    { requests: [{ queryTypeRid: v1.rid }] }, preview), { statusCode: 451 });
  await assert.rejects(Query.executeAsync(denied.client, name, { ontology: config.FOUNDRY_ONTOLOGY_RID }, preview),
    { statusCode: 451 });
  assert.equal(b2.calls.put, 0);
});

test('independent workerd instances share Function execution results and cancellation through the node', { timeout: 25_000 }, async t => {
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'function-executions-'));
  const key = randomBytes(32).toString('base64url');
  let coordinator = await startFunctionExecutionCoordinator({ directory, key });
  const workers = [];
  t.after(async () => {
    await Promise.all(workers.map(worker => worker.dispose()));
    await coordinator.close();
    await rm(directory, { recursive: true, force: true });
  });
  const coordinatorHost = 'execution-node.yataverse.test';
  const b2 = fakeB2();
  const egress = { ...b2, outbound: async request => {
    const url = new URL(request.url);
    if (url.hostname !== coordinatorHost) return b2.outbound(request);
    return fetch(new URL(url.pathname, coordinator.url), {
      method: request.method, headers: request.headers, body: await request.arrayBuffer(),
    });
  } };
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  async function authorization(subject: string) {
    return new SignJWT({ scope: 'api:functions-execute', client_id: 'test-client' })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'shared-state' })
      .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com').setSubject(subject)
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
  }
  const bindings = {
    FOUNDRY_ONTOLOGY_RID: 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222',
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'shared-state' }] }),
    FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://' + coordinatorHost,
    FOUNDRY_EXECUTION_COORDINATOR_KEY: key,
  };
  const first = (await start(bindings, egress)).mf;
  workers.push(first);
  const second = (await start(bindings, egress)).mf;
  workers.push(second);
  const bearer = await authorization('test-user');
  const client = (worker, token = bearer) => createPlatformClient('https://yataverse.com', async () => token, undefined,
    (request, init) => worker.dispatchFetch(request, init));
  const producer = client(first);
  const observer = client(second);
  const other = client(second, await authorization('other-user'));
  async function submit(price: number) {
    const answer = await Query.executeAsync(producer, deferredName, { parameters: { price } }, preview);
    assert.equal(answer.type, 'submitted');
    return answer.executionId;
  }
  const cancellable = await submit(-2);
  assert.deepEqual(await Execution.getResult(observer, cancellable, {}, preview), { type: 'running' });
  await assert.rejects(Execution.getResult(other, cancellable, {}, preview), { statusCode: 404, errorName: 'ExecutionNotFound' });
  await assert.rejects(Execution.cancel(other, cancellable, preview), { statusCode: 404, errorName: 'ExecutionNotFound' });
  assert.deepEqual(await Execution.cancel(observer, cancellable, preview), { id: cancellable });
  assert.deepEqual(await Execution.cancel(producer, cancellable, preview), { id: cancellable });
  await assert.rejects(Execution.getResult(producer, cancellable, {}, preview), { statusCode: 400, errorName: 'AsyncQueryCanceled' });
  const deadline = Date.now() + 4_000;
  let aborted = 0;
  while (Date.now() < deadline) {
    aborted = await (await first.dispatchFetch('https://yataverse.com/bench/function-canceled')).json();
    if (aborted) break;
    await delay(50);
  }
  assert.equal(aborted, 1);

  const completed = await submit(7);
  assert.deepEqual(await Execution.getResult(observer, completed, { timeout: 4 }, preview), { type: 'succeeded', value: 14 });
  assert.deepEqual(await Execution.cancel(observer, completed, preview), { id: completed });
  await coordinator.close();
  coordinator = await startFunctionExecutionCoordinator({ directory, key });
  assert.deepEqual(await Execution.getResult(observer, completed, {}, preview), { type: 'succeeded', value: 14 });
  await assert.rejects(Execution.getResult(observer, cancellable, {}, preview), { statusCode: 400, errorName: 'AsyncQueryCanceled' });

  const expired = await submit(-2);
  const db = new DatabaseSync(join(directory, 'function-executions', 'state.sqlite'));
  try { db.prepare('UPDATE function_executions SET deadline=? WHERE id=?').run(Date.now() - 1_000, expired); }
  finally { db.close(); }
  await assert.rejects(Execution.getResult(observer, expired, {}, preview), { statusCode: 400, errorName: 'AsyncQueryTimeExceededLimit' });
  await Execution.cancel(observer, expired, preview);
  await assert.rejects(Execution.getResult(observer, expired, {}, preview), { statusCode: 400, errorName: 'AsyncQueryTimeExceededLimit' });

  const racing = await submit(-2);
  const replica = await startFunctionExecutionCoordinator({ directory, key });
  try {
    const owner = JSON.stringify([bindings.FOUNDRY_ONTOLOGY_RID, 'test-user', 'test-client']);
    const [finish, cancel] = await Promise.all([
      fetch(replica.url + '/v1/function-executions/finish', {
        method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
        body: JSON.stringify({ id: racing, owner, outcome: { type: 'succeeded', value: 77 } }),
      }),
      Execution.cancel(observer, racing, preview),
    ]);
    assert.equal(finish.status, 200);
    assert.deepEqual(cancel, { id: racing });
    const settled = await finish.json();
    for (const participant of [observer, producer]) {
      const result = Execution.getResult(participant, racing, {}, preview);
      if (settled.type === 'failed') {
        await assert.rejects(result, { statusCode: 400, errorName: 'AsyncQueryCanceled' });
      } else {
        assert.deepEqual(await result, { type: 'succeeded', value: 77 });
      }
    }
  } finally { await replica.close(); }
  await first.dispose();
  workers.splice(workers.indexOf(first), 1);
  assert.deepEqual(await Execution.getResult(observer, completed, {}, preview), { type: 'succeeded', value: 14 });
});

test('workerd streams hosted Function batches to the official SDK and cancels disconnected producers', { timeout: 20000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const ontology = 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222';
  const auth = (scope: string) => new SignJWT({ scope })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'stream' }).setIssuer('https://auth.awai.network')
    .setAudience('https://yataverse.com').setSubject('streaming-client').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'stream' }] }),
  }, undefined, undefined, true);
  t.after(() => mf.dispose());
  const base = (await mf.unsafeGetDirectURL()).origin;
  const token = await auth('api:ontologies-read api:functions-execute');
  const fetcher = fetch;
  const sdk = createClient(base, ontology, async () => token, undefined, fetcher);
  const query = { type: 'query', apiName: 'sampleBatches' } as const;
  const batches = sdk(streamingFunction).executeStreamingFunction(query, { mode: 'multiple' });
  assert.deepEqual(await Array.fromAsync(batches), ['first', 'second']);
  const platform = createPlatformClient(base, async () => token, undefined, fetcher);
  const requestEvents = { ontology, parameters: { mode: 'multiple' } };
  const events = await Query.streamingExecuteEvents(platform, query.apiName, requestEvents, preview);
  assert.deepEqual(await Array.fromAsync(events), [
    { type: 'data', value: ['first'] }, { type: 'data', value: ['second'] },
  ]);
  const reader = createPlatformClient(base, () => auth('api:ontologies-read'), undefined, fetcher);
  await assert.rejects(Query.streamingExecuteEvents(reader, query.apiName, requestEvents, preview), error => {
    assert.equal(error.statusCode, 403);
    assert.equal(error.errorName, 'StreamingExecuteEventsQueryPermissionDenied');
    assert.equal(error.parameters.queryApiName, query.apiName);
    return true;
  });
  const failedEvents = await Query.streamingExecuteEvents(platform, query.apiName, {
    ontology, parameters: { mode: 'error' },
  }, preview);
  assert.deepEqual(await failedEvents.next(), { done: false, value: { type: 'data', value: ['first'] } });
  await assert.rejects(failedEvents.next(), error => {
    assert.equal(error.statusCode, 200);
    assert.equal(error.errorName, 'QueryRuntimeError');
    assert.match(error.errorInstanceId, /^[a-f0-9-]{36}$/);
    assert.doesNotMatch(JSON.stringify(error), /private producer diagnostic/);
    return true;
  });

  const stream = (mode: string, bearer = token, signal?: AbortSignal) =>
    fetcher(base + '/api/v2/functions/queries/sampleBatches/streamingExecute?preview=true', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bearer },
      body: JSON.stringify({ ontology, parameters: { mode } }), signal,
    });
  const denied = await stream('multiple', await auth('api:ontologies-read'));
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).errorName, 'StreamingExecuteQueryPermissionDenied');
  const failure = await stream('error');
  const frames = (await failure.text()).trim().split('\n\n').map(frame => JSON.parse(frame.slice('data: '.length)));
  assert.deepEqual(frames[0], { type: 'data', value: ['first'] });
  assert.equal(frames.length, 2);
  assert.equal(frames[1].errorName, 'QueryRuntimeError');
  assert.equal(frames[1].errorDescription, undefined);

  const body = JSON.stringify({ ontology, parameters: { mode: 'cancel' } });
  const request = requestHttp(base + '/api/v2/functions/queries/sampleBatches/streamingExecuteEvents?preview=true', {
    method: 'POST', agent: false,
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), authorization: 'Bearer ' + token },
  });
  request.end(body);
  const [early] = await once(request, 'response');
  const [first] = await once(early, 'data');
  assert.match(first.toString('utf8'), /"value":\["first"\]/);
  // A TCP reset makes workerd observe the disconnect while the next pull is pending.
  early.socket.resetAndDestroy();
  const deadline = Date.now() + 4000;
  let status;
  while (Date.now() < deadline) {
    status = await (await fetcher(base + '/bench/stream-canceled')).json();
    if (status.canceled && status.finalized) return;
    await delay(50);
  }
  assert.fail('workerd did not cancel the active Function producer after the HTTP client aborted: ' + JSON.stringify(status));
});

test('Worker preserves typed SQL scalars from a verified CAR and Foundry parameters', async t => {
  const high = '9223372036854775807';
  const low = '-9223372036854775808';
  const snapshot = buildOntologySnapshot({
    id: 'bigint-car',
    objectTypes: [{ id: 'Measurement', key: ['id'], attributes: { id: 'string', reading: 'long', amount: 'decimal(22,3)', observed: 'timestamp' } }],
    connectors: [{ id: 'readings', objectType: 'Measurement' }],
    facts: [
      { connectorId: 'readings', id: 'high', reading: high, amount: '9007199254740993.125',
        observed: '2024-06-30T21:15:03.007005-04:00' },
      { connectorId: 'readings', id: 'low', reading: low, amount: '0.000', observed: '2024-01-15T00:00:00Z' },
      { connectorId: 'readings', id: 'same-ms', reading: '0', amount: '0.000', observed: '2024-07-01T01:15:03.007Z' },
    ],
  });
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const ontology = 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222';
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const bearer = await new SignJWT({ scope: 'api:ontologies-read api:sql-queries-execute' })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'bigint' }).setIssuer('https://auth.awai.network')
    .setAudience('https://yataverse.com').setSubject('bigint-reader').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const { mf } = await start({
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid, FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'bigint' }] }),
  }, b2);
  t.after(() => mf.dispose());
  const platform = createPlatformClient('https://yataverse.com', async () => bearer, undefined,
    (input, init) => mf.dispatchFetch(input, init));
  const response = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: ontology,
    query: 'SELECT reading, reading + 1 AS plusOne FROM Measurement WHERE reading = ?',
    parameters: { type: 'unnamedParameterValues', values: [{ type: 'long', value: low }] },
  }, { preview: true });
  const result = decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
  assert.deepEqual(result.schema.map(field => field.type), ['Int64', 'Int64']);
  assert.deepEqual(result.rows, [{ reading: low, plusOne: '-9223372036854775807' }]);

  const exact = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: ontology,
    query: `SELECT reading, 1.200E-2BD AS fraction, 1.0000000596046447753906250001F AS rounded
      FROM Measurement WHERE reading = -9223372036854775808L`,
  }, { preview: true });
  const typed = decodeArrowIpcStream(new Uint8Array(await exact.arrayBuffer()));
  assert.deepEqual(typed.schema.map(field => field.type), ['Int64', 'Decimal', 'Float32']);
  assert.deepEqual(typed.rows, [{ reading: low, fraction: '0.01200', rounded: 1 + 2 ** -23 }]);

  const strings = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: ontology,
    query: `SELECT trim(BOTH '💡' FROM '💡💢漢💢💡') AS trimmed,
      substring('A💡界' FROM 2 FOR 1) AS middle FROM Measurement WHERE reading = -9223372036854775808L`,
  }, { preview: true });
  const text = decodeArrowIpcStream(new Uint8Array(await strings.arrayBuffer()));
  assert.deepEqual(text.schema.map(field => field.type), ['Utf8', 'Utf8']);
  assert.deepEqual(text.rows, [{ trimmed: '💢漢💢', middle: '💡' }]);

  const urls = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: ontology,
    query: `SELECT url_encode('日本 語+') AS encoded, url_decode('%E6%97%A5%E6%9C%AC+%E8%AA%9E%2B') AS decoded
      FROM Measurement WHERE reading = -9223372036854775808L`,
  }, { preview: true });
  const urlText = decodeArrowIpcStream(new Uint8Array(await urls.arrayBuffer()));
  assert.deepEqual(urlText.schema.map(field => field.type), ['Utf8', 'Utf8']);
  assert.deepEqual(urlText.rows, [{ encoded: '%E6%97%A5%E6%9C%AC+%E8%AA%9E%2B', decoded: '日本 語+' }]);

  const arrays = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: ontology,
    query: `SELECT get(array(reading), 0) AS item, get(array(reading), 1) AS missing,
      array_size(array(reading, NULL)) AS size, array_join(array(reading, NULL), '/', '∅') AS joined,
      array_contains(array(reading, NULL), 1L) AS unknown FROM Measurement WHERE reading = -9223372036854775808L`,
  }, { preview: true });
  const arrayValues = decodeArrowIpcStream(new Uint8Array(await arrays.arrayBuffer()));
  assert.deepEqual(arrayValues.schema.map(field => field.type), ['Int64', 'Int64', 'Int32', 'Utf8', 'Bool']);
  assert.deepEqual(arrayValues.rows, [{ item: low, missing: null, size: 2, joined: `${low}/∅`, unknown: null }]);

  const floats = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: ontology,
    query: `SELECT CAST(? AS STRING) AS single_text, CAST(-0.0D AS STRING) AS negative_zero,
      ARRAY_JOIN(ARRAY(1.0D,4.25D), ',') AS joined FROM Measurement WHERE reading = -9223372036854775808L`,
    parameters: { type: 'unnamedParameterValues', values: [{ type: 'float', value: 1.2 }] },
  }, { preview: true });
  const floatText = decodeArrowIpcStream(new Uint8Array(await floats.arrayBuffer()));
  assert.deepEqual(floatText.schema.map(field => field.type), ['Utf8', 'Utf8', 'Utf8']);
  assert.deepEqual(floatText.rows, [{ single_text: '1.2', negative_zero: '-0.0', joined: '1.0,4.25' }]);

  const decimalQuery = `SELECT ROUND(amount, 2) AS rounded, CEIL(amount) AS ceiling,
    FLOOR(-amount) AS floor, MOD(-amount, 2) AS remainder FROM Measurement`;
  for (const id of ['high', 'missing']) {
    const response = await SqlQueries.executeOntology(platform, {
      ontologyIdentifier: ontology,
      query: decimalQuery + " WHERE id = '" + id + "'",
    }, { preview: true });
    const decimals = decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer()));
    assert.deepEqual(decimals.schema.map(({ type, precision, scale, bitWidth }) => [type, precision, scale, bitWidth]), [
      ['Decimal', 22, 2, 128], ['Decimal', 20, 0, 128], ['Decimal', 20, 0, 128], ['Decimal', 4, 3, 128],
    ]);
    assert.deepEqual(decimals.rows, id === 'high'
      ? [{ rounded: '9007199254740993.13', ceiling: '9007199254740994', floor: '-9007199254740994', remainder: '-1.125' }]
      : []);
  }

  const calendar = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: ontology,
    query: `SELECT DATE_FORMAT(observed, 'yyyy-MM-dd''T''HH:mm:ss.SSSSSSXXX') AS stamp,
      QUARTER(observed) AS period, TIMESTAMP '1969-12-31 23:59:59.999999Z' AS prior
      FROM Measurement WHERE id = 'high'`,
  }, { preview: true });
  const dates = decodeArrowIpcStream(new Uint8Array(await calendar.arrayBuffer()));
  assert.deepEqual(dates.schema.map(field => field.type), ['Utf8', 'Int32', 'TimestampMicrosecond']);
  assert.deepEqual(dates.rows, [{
    stamp: '2024-07-01T01:15:03.007005Z', period: 3, prior: '1969-12-31T23:59:59.999999Z',
  }]);
  const wire = createClient('https://yataverse.com', ontology, async () => bearer, undefined,
    (input, init) => mf.dispatchFetch(input, init));
  const measurements = wire({ type: 'object', apiName: 'Measurement' } as any);
  const threshold = '2024-07-01T01:15:03.007Z';
  assert.deepEqual((await measurements.where({ observed: { $gt: threshold } })
    .fetchPage({ $pageSize: 10 })).data.map(row => row.$primaryKey), ['high']);
  const ordered = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: ontology,
    query: 'SELECT id, observed FROM Measurement WHERE observed >= ? ORDER BY observed LIMIT 10',
    parameters: { type: 'unnamedParameterValues', values: [{ type: 'timestamp', value: threshold }] },
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await ordered.arrayBuffer())).rows, [
    { id: 'same-ms', observed: threshold }, { id: 'high', observed: '2024-07-01T01:15:03.007005Z' },
  ]);
  await assertOntologySqlParameterTransport((query, options) =>
    SqlQueries.executeOntology(platform, { query, ontologyIdentifier: ontology, ...options }, { preview: true }));
});

test('Worker runs the official WriteableClient inside an authorized staged Action', { timeout: 30_000 }, async t => {
  const snapshot = stagedSnapshot();
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const ontology = 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222';
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const writer = 'staged-writer';
  const jwt = (subject: string, scope: string) => new SignJWT({ scope, client_id: writer })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'staged' }).setIssuer('https://auth.awai.network')
    .setAudience('https://yataverse.com').setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const scopes = 'api:ontologies-read api:ontologies-write api:functions-execute';
  const bearer = await jwt(writer, scopes);
  const delegated = await jwt('reader', scopes);
  const { mf } = await start({
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid, FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'staged' }] }),
    FOUNDRY_MAIN_WRITER_CLIENT_ID: writer, FOUNDRY_MAIN_WRITE_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_SQL_FUNCTIONS: stagedSqlFunctions,
  }, b2);
  t.after(() => mf.dispose());
  const fetcher: typeof fetch = (input, init) => mf.dispatchFetch(input, init);
  const client = (token: string) => createClient('https://yataverse.com', ontology, async () => token, undefined, fetcher);
  const main = client(bearer);
  const query = { type: 'query', apiName: 'readStagedChildren' } as const;
  const streamUrl = 'https://yataverse.com/api/v2/functions/queries/readStagedChildren/streamingExecute?preview=true';
  const stream = (token: string, suffix = '') => fetcher(streamUrl + suffix, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({ ontology, parameters: {} }),
  });
  const readOnly = await jwt(writer, 'api:ontologies-read');
  const actionClient = (token: string) => createPlatformClient('https://yataverse.com', async () => token, undefined, fetcher);
  const search = {
    where: { type: 'or', value: [staged.apiName, stagedSetLabel.apiName].map(value =>
      ({ type: 'actionTypeApiName', value: { type: 'exact', value } } as const)) },
    orderBy: { field: 'actionTypeDisplayName', direction: 'desc' }, pageSize: 1,
  } as const;
  const reader = actionClient(readOnly);
  const basic = await searchActionTypes(reader, ontology, search, preview);
  assert.equal(basic.data[0]?.apiName, staged.apiName);
  assert.equal(String(basic.totalCount), '2');
  const firstDetails = await searchActionDetails(reader, ontology, search, preview);
  assert.deepEqual(firstDetails.data, []);
  assert.equal(String(firstDetails.totalCount), '2');
  assert.ok(firstDetails.nextPageToken);
  const continuation = { ...search, pageToken: firstDetails.nextPageToken };
  const nextDetails = await searchActionDetails(reader, ontology, continuation, preview);
  assert.equal(nextDetails.data[0]?.actionType.apiName, stagedSetLabel.apiName);
  assert.equal(nextDetails.nextPageToken, undefined);
  assert.equal((await searchActionTypes(reader, ontology, search, { ...preview, branch: functionBranchRid })).data[0]?.apiName,
    staged.apiName);
  await assert.rejects(searchActionDetails(reader, ontology, continuation, { ...preview, branch: functionBranchRid }),
    { statusCode: 400, errorName: 'InvalidPageToken' });
  await assert.rejects(searchActionDetails(actionClient(delegated), ontology, continuation, preview),
    { statusCode: 400, errorName: 'InvalidPageToken' });
  const noScope = await stream(readOnly);
  assert.equal(noScope.status, 403);
  assert.equal((await noScope.json()).errorName, 'StreamingExecuteQueryPermissionDenied');
  assert.match(noScope.headers.get('www-authenticate'), /scope="api:functions-execute"/);
  const functionOnly = await jwt(writer, 'api:functions-execute');
  await assert.rejects(searchActionTypes(actionClient(functionOnly), ontology, search, preview),
    { statusCode: 403, errorName: 'PermissionDenied' });
  const direct = await stream(functionOnly);
  assert.equal(direct.status, 200);
  assert.equal(direct.headers.get('content-type'), 'text/event-stream');
  assert.equal(await direct.text(), 'data: {"type":"data","value":[{"id":"old","label":"before"},{"id":"other","label":"unrelated"}]}\n\n');
  await assert.rejects(client(functionOnly)(stagedChild).fetchOne('old'), { statusCode: 403 });
  const outsideTransaction = await stream(bearer, '&transactionId=unowned-transaction');
  assert.equal(outsideTransaction.status, 404);
  assert.equal((await outsideTransaction.json()).errorName, 'OntologyTransactionNotFound');
  const eventsClient = createPlatformClient('https://yataverse.com', async () => functionOnly, undefined, fetcher);
  const sqlEvents = await Query.streamingExecuteEvents(eventsClient, query.apiName, { ontology, parameters: {} }, preview);
  assert.deepEqual(await Array.fromAsync(sqlEvents), [{
    type: 'data', value: [{ id: 'old', label: 'before' }, { id: 'other', label: 'unrelated' }],
  }]);
  await assert.rejects(Query.streamingExecuteEvents(eventsClient, query.apiName, { ontology, parameters: {} },
    { ...preview, transactionId: 'unowned-transaction' }), { statusCode: 404, errorName: 'OntologyTransactionNotFound' });
  const policy = await fetcher(streamUrl.replace(query.apiName, 'getAwaiVmUiPolicy'), {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + functionOnly },
    body: JSON.stringify({ ontology: 'yataverse' }),
  });
  assert.equal(policy.status, 200);
  const policyFrame = await policy.text();
  assert.match(policyFrame, /^data: [^\n]+\n\n$/);
  const policyEvent = JSON.parse(policyFrame.slice('data: '.length));
  assert.equal(policyEvent.type, 'data');
  assert.equal(typeof JSON.parse(policyEvent.value), 'object');
  const rows = await Array.fromAsync(main(streamingFunction).executeStreamingFunction(query, {}));
  assert.deepEqual(rows, [{ id: 'old', label: 'before' }, { id: 'other', label: 'unrelated' }]);
  const branch = createClient('https://yataverse.com', ontology, async () => bearer,
    { UNSTABLE_DO_NOT_USE_BRANCH: functionBranchRid }, fetcher);
  const expectedBranch = [{ id: 'old', label: 'before' }, { id: 'other', label: 'branch only' }];
  assert.deepEqual(await branch(query as any).executeFunction({}), expectedBranch);
  assert.deepEqual(await Array.fromAsync(branch(streamingFunction).executeStreamingFunction(query, {})), expectedBranch);
  await assert.rejects(client(delegated)(staged).applyAction({ mode: 'commit' }), { statusCode: 403 });
  const browser = await fetcher('https://yataverse.com/api/v2/ontologies/yataverse/actions/stage-children/apply', {
    method: 'POST', headers: { origin: 'http://localhost:3000', authorization: 'Bearer ' + bearer },
  });
  assert.equal((await browser.json()).errorName, 'BrowserActionNotAllowed');
  const revisions = await mf.getDurableObjectNamespace('FOUNDRY_SCENARIO_REVISIONS');
  const saved = revisions.get(revisions.idFromName('main:' + ontology));
  assert.equal((await main(staged).applyAction({ mode: 'commit' }, { $validateOnly: true })).result, 'VALID');
  assert.equal(await readRevision(saved), null);
  await assert.rejects(main(staged).applyAction({ mode: 'fail' }), { statusCode: 500, errorName: 'StagedActionExecutionFailed' });
  assert.equal(await readRevision(saved), null);
  assert.equal((await main(stagedChild).fetchOne('old')).label, 'before');
  const applied = await fetcher('https://yataverse.com/api/v2/ontologies/yataverse/actions/stage-children/apply', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bearer },
    body: JSON.stringify({ parameters: { mode: 'stream-commit' }, options: { returnEdits: 'ALL_V2_WITH_DELETIONS' } }),
  });
  const result = await applied.json();
  assert.equal(applied.status, 200, JSON.stringify(result));
  assert.deepEqual(result.returnValue, {
    label: 'staged', linked: [['new', 'staged']], report: [['new', 'staged'], ['other', 'unrelated']],
  });
  assert.ok(result.edits.edits.some(edit => edit.type === 'addLink'));
  assert.equal((await main(stagedChild).fetchOne('new')).label, 'staged');
  assert.equal((await main(stagedChild).where({ id: 'old' }).fetchPage()).data.length, 0);
  assert.ok((await readRevision(saved)).envelope);
});

test('Scenario revision has one winner under concurrency and its expiry alarm removes the record', async (t) => {
  const { mf } = await start();
  t.after(() => mf.dispose());
  const namespace = await mf.getDurableObjectNamespace('FOUNDRY_SCENARIO_REVISIONS');
  const coordinator = namespace.get(namespace.idFromName('scenario-test'));
  const separate = namespace.get(namespace.idFromName('different-scenario'));
  assert.equal(await coordinator.getRevision(), null);
  const expiresAt = Date.now() + 4000;
  const results = await many(12, async i => {
    const revision = { revision: randomUUID(), envelope: `ciphertext-${i}`, expiresAt };
    return { revision, result: await coordinator.compareAndSet(null, revision) };
  });
  const committed = results.filter(entry => entry.result === 'committed');
  assert.equal(committed.length, 1);
  assert.equal(results.filter(entry => entry.result === 'conflict').length, 11);
  assert.deepEqual(await readRevision(coordinator), committed[0].revision);
  assert.equal(await separate.getRevision(), null);
  const next = { ...committed[0].revision, revision: randomUUID(), envelope: 'second-ciphertext' };
  assert.equal(await coordinator.compareAndSet(committed[0].revision.revision, next), 'committed');
  assert.equal(await coordinator.compareAndSet(committed[0].revision.revision, next), 'conflict');
  assert.deepEqual(await readRevision(coordinator), next);
  const deadline = expiresAt + 4000;
  while ((await coordinator.getRevision()) !== null && Date.now() < deadline) await delay(50);
  assert.equal(await coordinator.getRevision(), null);
  assert.equal(await coordinator.compareAndSet(null, next), 'expired');
});

test('official SDK edits, subscribes to and rebases Worker Ontology views', { timeout: 25000 }, async (t) => {
  const output = fileURLToPath(new URL('../../.agent-output/', import.meta.url));
  await mkdir(output, { recursive: true });
  const root = await mkdtemp(join(output, 'scenario-workerd-'));
  const b2 = fakeB2();
  let running;
  try {
    const identifier = 'ri.ontology.main.ontology.4e27b225-e842-4ae0-bf16-7661adca2713';
    const { privateKey, publicKey } = await generateKeyPair('ES256');
    const issue = (sub, scope, clientId?: string) => new SignJWT({ scope, client_id: clientId })
      .setProtectedHeader({ alg: 'ES256', kid: 'scenario-test', typ: 'at+jwt' })
      .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
      .setSubject(sub).setIssuedAt().setExpirationTime('5m').sign(privateKey);
    const write = await issue('owner', 'api:ontologies-read api:ontologies-write api:sql-queries-execute');
    const read = await issue('owner', 'api:ontologies-read');
    const other = await issue('other', 'api:ontologies-read api:ontologies-write');
    const branch = 'ri.branch..branch.lab';
    const item = { type: 'object', apiName: 'Device' } as const;
    const setVersion = { type: 'action', apiName: 'set-version' } as const;
    const addDevice = { type: 'action', apiName: 'add-device' } as const;
    const removeDevice = { type: 'action', apiName: 'remove-device' } as const;
    const parameter = (type: string, extra = {}) => ({ dataType: { type, ...extra }, required: true });
    const source = (parameterId: string) => ({ type: 'parameterId', parameterId });
    const definition = (action, parameters, rule) => ({
      apiName: action.apiName, displayName: action.apiName, parameters,
      parameterOrdering: Object.keys(parameters), rules: [rule], criteria: [],
    });
    const actions = {
      [setVersion.apiName]: definition(setVersion, {
        device: parameter('object', { objectTypeApiName: item.apiName }), version: parameter('integer'),
      }, { type: 'modifyObject', objectType: item.apiName, objectParameter: 'device', propertyValues: { version: source('version') } }),
      [addDevice.apiName]: definition(addDevice, { id: parameter('string'), label: parameter('string') },
        { type: 'addObject', objectType: item.apiName, propertyValues: { id: source('id'), label: source('label') } }),
      [removeDevice.apiName]: definition(removeDevice, { device: parameter('object', { objectTypeApiName: item.apiName }) },
        { type: 'deleteObject', objectType: item.apiName, objectParameter: 'device', propertyValues: {} }),
    };
    const snapshot = (label: string, withBranch = true, overlappingCreate = false, actionTypes = actions, includeFirst = true) => buildOntologySnapshot({
      id: 'scenario-workerd',
      connectors: [{ id: 'devices', objectType: item.apiName }],
      objectTypes: [{
        id: item.apiName, name: 'Device', key: ['id'],
        attributes: { id: 'string', label: 'string', version: 'integer', embedding: 'vector<2,EUCLIDEAN_DISTANCE>', point: 'geopoint' },
        implements: ['VersionedDevice'], propertyMapping: { VersionedDevice: { revisionNumber: 'version' } },
      }],
      interfaces: [{ id: 'VersionedDevice', properties: { revisionNumber: 'integer' } }],
      facts: [
        ...(includeFirst ? [{ connectorId: 'devices', id: 'a', label, version: 0, embedding: [1, 0], point: '0,179' }] : []),
        { connectorId: 'devices', id: 'b', label: 'second', version: 0, embedding: [0.5, 0], point: '0,0' },
        ...(overlappingCreate ? [{ connectorId: 'devices', id: 'c', label: 'already present', version: 0, embedding: [0, 0], point: '0,0' }] : []),
      ],
      branches: withBranch ? { lab: { rid: branch, modifies: [{
        objectType: 'Device', primaryKey: 'a', properties: { version: 7, embedding: [4, 0], point: '0,-179' },
      }] } } : {},
      actionTypes,
    });
    assert.throws(() => snapshot('invalid', true, false, {
      ...actions, [setVersion.apiName]: { ...actions[setVersion.apiName], rules: [{
        type: 'modifyObject', objectType: item.apiName, objectParameter: 'device', propertyValues: { unknown: source('version') },
      }] },
    }), { code: 'invalid-action-types' });
    const original = snapshot('old');
    const latest = snapshot('new');
    const unbranched = snapshot('missing branch', false);
    const conflict = snapshot('conflict', true, true);
    const duplicate = snapshot('old', true, true);
    for (const car of [original, latest, unbranched, conflict, duplicate]) {
      for (const [cid, bytes] of car.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
    }
    const initial = {
      FOUNDRY_ONTOLOGY_RID: identifier,
      FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'scenario-test' }] }),
      FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
      FOUNDRY_SNAPSHOT_CID: original.basisCid,
    };
    const use = async (bindings) => {
      if (running) await running.mf.dispose();
      running = await start(bindings, b2, root);
    };
    const fetcher = (input, init) => running.mf.dispatchFetch(input, init);
    const client = (token, branchOption?: string) => createClient(
      'https://yataverse.com', identifier, async () => token,
      { UNSTABLE_DO_NOT_USE_BRANCH: branchOption }, fetcher,
    );
    await use(initial);
    const expiresAt = new Date(Date.now() + 120_000);
    const created = await createScenario(client(write, branch), { expireAfter: expiresAt });
    const rid = created.getScenarioReference();
    const scoped = token => withScenario(client(token), rid);
    const region = { point: { $within: [-180, -2, -175, 2] } };
    const branchPoint = await scoped(read)(item).where(region).fetchPage({ $select: ['point'] });
    assert.deepEqual(branchPoint.data.map(row => [row.$primaryKey, row.point]), [['a', { type: 'Point', coordinates: [-179, 0] }]]);
    assert.deepEqual((await client(read)(item).where(region).fetchPage()).data, []);
    const branchNeighbor = await scoped(read)(item).nearestNeighbors([1, 0], 1, 'embedding')
      .fetchPage({ $orderBy: 'relevance', $select: ['embedding'] });
    assert.deepEqual(branchNeighbor.data.map(row => [row.$primaryKey, row.embedding]), [['b', [0.5, 0]]]);
    const securedOptions = { $loadPropertySecurityMetadata: true, $select: ['embedding'] } as const;
    const secured = await scoped(read)(item).fetchOne('a', securedOptions);
    const unavailable = [{ type: 'errorComputingSecurity' }];
    assert.equal(secured.$primaryKey, 'a');
    assert.deepEqual(secured.embedding, [4, 0]);
    assert.deepEqual(secured.$propertySecurities.embedding, [unavailable, unavailable]);
    assert.equal(Object.hasOwn(secured.$propertySecurities, 'version'), false);
    await assert.rejects(scoped(other)(item).fetchOne('a', securedOptions),
      { statusCode: 404, errorName: 'OntologyScenarioNotFound' });
    const securePage = {
      $loadPropertySecurityMetadata: true, $pageSize: 1, $select: ['revisionNumber'],
      $orderBy: { revisionNumber: 'desc' },
    } as const;
    const views = scoped(read)({ type: 'interface', apiName: 'VersionedDevice' } as const);
    const firstSecure = await views.fetchPage(securePage);
    assert.equal(firstSecure.data[0].revisionNumber, 7);
    assert.deepEqual(firstSecure.data[0].$propertySecurities.revisionNumber, unavailable);
    assert.ok(firstSecure.nextPageToken);
    await assert.rejects(views.fetchPage({
      ...securePage, $loadPropertySecurityMetadata: false, $nextPageToken: firstSecure.nextPageToken,
    }), { statusCode: 400, errorName: 'InvalidPageToken' });
    const nextSecure = await views.fetchPage({ ...securePage, $nextPageToken: firstSecure.nextPageToken });
    assert.equal(nextSecure.data[0].revisionNumber, 0);
    assert.deepEqual(nextSecure.data[0].$propertySecurities.revisionNumber, unavailable);
    const mainNeighbor = await client(read)(item).nearestNeighbors([1, 0], 1, 'embedding').fetchPage({ $orderBy: 'relevance' });
    assert.deepEqual(mainNeighbor.data.map(row => [row.$primaryKey, row.$score, row.embedding]), [['a', 1, undefined]]);
    const options = { $pageSize: 1, $orderBy: { id: 'asc' } } as const;
    const page = await scoped(read)(item).fetchPage(options);
    assert.equal(page.data[0].label, 'old');
    assert.ok(page.nextPageToken);
    await assert.rejects(scoped(read)(setVersion).applyAction({ device: 'a', version: 19 }), { statusCode: 403 });
    await assert.rejects(scoped(other)(setVersion).applyAction({ device: 'a', version: 19 }), { statusCode: 404 });
    const browserBatch = await fetcher(`https://yataverse.com/api/v2/ontologies/${identifier}/actions/add-device/applyBatch?scenarioRid=${rid}`, {
      method: 'POST', headers: { origin: 'http://localhost:3000', 'content-type': 'application/json', authorization: `Bearer ${write}` },
      body: JSON.stringify({ requests: [{ parameters: { id: 'browser', label: 'Browser' } }] }),
    });
    assert.equal(browserBatch.status, 403);
    assert.equal((await browserBatch.json()).errorName, 'BrowserActionNotAllowed');
    assert.equal((await scoped(write)(setVersion).applyAction({ device: 'a', version: 17 }, { $validateOnly: true })).result, 'VALID');
    assert.equal((await scoped(read)(item).fetchOne('a')).version, 7);
    const listenOrigin = (await running.mf.ready).origin;
    const listener = withScenario(createClient(listenOrigin, identifier, async () => read, undefined, fetcher), rid);
    const ready = Promise.withResolvers<void>();
    const edited = Promise.withResolvers<void>();
    const departed = Promise.withResolvers<void>();
    const observed: Array<[string, unknown, unknown]> = [];
    let active = false;
    const subscription = listener(item).where({ version: { $gte: 7 } }).subscribe({
      onSuccessfulSubscription: () => { active = true; ready.resolve(); },
      onError: failure => {
        if (!active) ready.reject(failure);
        else if (observed.length === 0) edited.reject(failure);
        else if (observed.length === 1) departed.reject(failure);
      },
      onChange: ({ state, object }) => {
        observed.push([state, object.$primaryKey, object.version]);
        if (observed.length === 1) edited.resolve();
        if (observed.length === 2) departed.resolve();
      },
    });
    let interfaceSubscription;
    try {
      await ready.promise;
      const interfaceReady = Promise.withResolvers<void>();
      const interfaceChange = Promise.withResolvers<unknown>();
      let interfaceActive = false;
      interfaceSubscription = listener({ type: 'interface', apiName: 'VersionedDevice' }).subscribe({
        onSuccessfulSubscription: () => { interfaceActive = true; interfaceReady.resolve(); },
        onError: failure => (interfaceActive ? interfaceChange : interfaceReady).reject(failure),
        onChange: ({ object }) => interfaceChange.resolve(object.revisionNumber),
      }, { properties: ['revisionNumber'] });
      const [, revision] = await Promise.all([edited.promise, interfaceChange.promise, interfaceReady.promise.then(() =>
        scoped(write)(setVersion).applyAction({ device: 'a', version: 17 }, { $returnEdits: true }))]);
      assert.equal(revision, 17);
      await Promise.all([departed.promise, scoped(write)(setVersion).applyAction({ device: 'a', version: 2 })]);
      assert.deepEqual(observed, [['ADDED_OR_UPDATED', 'a', 17], ['REMOVED', 'a', undefined]]);
    } finally {
      await interfaceSubscription?.unsubscribe();
      await subscription.unsubscribe();
    }

    const wsEndpoint = `${listenOrigin.replace(/^http/, 'ws')}/api/v2/ontologySubscriptions/ontologies/${identifier}/streamSubscriptions`;
    const raw = new WebSocket(wsEndpoint, [`Bearer-${read}`]);
    const unauthorized = new WebSocket(wsEndpoint, [`Bearer-${other}`]);
    const incoming = on(raw, 'message', { close: ['close'] });
    const incomingOther = on(unauthorized, 'message', { close: ['close'] });
    const next = async (messages) => JSON.parse(String((await messages.next()).value[0]));
    const subscribe = (connection, id, requests) => connection.send(JSON.stringify({ id, requests }));
    const request = { scenarioRid: rid, objectSet: { type: 'base', objectType: 'Device' }, propertySet: ['label'] };
    const iface = {
      scenarioRid: rid, objectSet: { type: 'interfaceBase', interfaceType: 'VersionedDevice' },
      propertySet: ['revisionNumber'], objectLoadingResponseOptions: { shouldLoadObjectRids: true },
    };
    try {
      await Promise.all([once(raw, 'open'), once(unauthorized, 'open')]);
      subscribe(unauthorized, 'other', [request]);
      assert.deepEqual((await next(incomingOther)).responses, [{ type: 'error', errors: [{ error: 'OntologyScenarioNotFound', args: [] }] }]);
      subscribe(raw, 'first', [request, iface]);
      const first = await next(incoming);
      assert.equal(first.responses[0].type, 'success');
      const subId = first.responses[0].id;
      assert.equal(first.responses[1].type, 'success');
      const interfaceId = first.responses[1].id;
      subscribe(raw, 'retained', [request, iface]);
      assert.deepEqual((await next(incoming)).responses, [{ type: 'success', id: subId }, { type: 'success', id: interfaceId }]);
      await assert.rejects(scoped(write)(addDevice).applyAction([{ id: 'rolled-back', label: 'No' }, { id: 'a', label: 'Duplicate' }]),
        { statusCode: 409, errorName: 'ObjectAlreadyExists' });
      await scoped(write)(setVersion).applyAction({ device: 'a', version: 17 });
      const update = await next(incoming);
      assert.equal(update.id, subId);
      assert.equal(update.type, 'objectSetChanged');
      assert.deepEqual(update.updates.map(entry => [entry.state, entry.object.id, entry.object.__rid, entry.object.label]),
        [['ADDED_OR_UPDATED', 'a', undefined, 'old']]);
      const interfaceUpdate = await next(incoming);
      assert.equal(interfaceUpdate.id, interfaceId);
      assert.equal(interfaceUpdate.type, 'objectSetChanged');
      assert.deepEqual(interfaceUpdate.updates.map(entry => [entry.object.__apiName, entry.object.id, entry.object.version,
        entry.object.revisionNumber, entry.object.label, typeof entry.object.__rid]),
      [['Device', 'a', 17, undefined, undefined, 'string']]);
      subscribe(unauthorized, 'still-empty', []);
      assert.deepEqual(await next(incomingOther), { type: 'subscribeResponses', id: 'still-empty', responses: [] });
      subscribe(raw, 'empty', []);
      assert.deepEqual((await next(incoming)).responses, []);
      assert.deepEqual(await next(incoming), { type: 'subscriptionClosed', id: subId, cause: { type: 'reason', reason: 'USER_CLOSED' } });
      assert.deepEqual(await next(incoming), { type: 'subscriptionClosed', id: interfaceId, cause: { type: 'reason', reason: 'USER_CLOSED' } });
    } finally {
      raw.terminate();
      unauthorized.terminate();
    }
    assert.equal((await scoped(read)(item).fetchOne('a')).version, 17);
    const afterEdit = await scoped(read)(item).fetchPage({ ...options, $nextPageToken: page.nextPageToken });
    assert.deepEqual(afterEdit.data.map(row => row.$primaryKey), ['b']);
    assert.equal(afterEdit.nextPageToken, undefined);
    assert.deepEqual((await scoped(read)(item).where({ id: 'rolled-back' }).fetchPage()).data, []);
    await scoped(write)(addDevice).applyAction([{ id: 'c', label: 'Created' }, { id: 'd', label: 'Deleted' }], { $returnEdits: true });
    await scoped(write)(removeDevice).applyAction({ device: 'd' });
    assert.deepEqual((await scoped(read)(item).where({ id: 'd' }).fetchPage()).data, []);
    assert.deepEqual((await client(read)(item).where({ id: 'c' }).fetchPage()).data, []);
    const firstEdited = await scoped(read).getEditedObjects(item, { pageSize: 1 });
    assert.deepEqual(firstEdited.data, [{ $apiName: 'Device', $primaryKey: 'a' }]);
    assert.ok(firstEdited.nextPageToken);
    assert.deepEqual(await scoped(read).getEditedObjects(item, { pageSize: 1, pageToken: firstEdited.nextPageToken }), {
      data: [{ $apiName: 'Device', $primaryKey: 'c' }], nextPageToken: undefined,
    });
    await assert.rejects(scoped(other).getEditedObjects(item, { pageSize: 1, pageToken: firstEdited.nextPageToken }),
      { statusCode: 404, errorName: 'OntologyScenarioNotFound' });
    const scenarioPlatform = createPlatformClient('https://yataverse.com', async () => read, undefined, fetcher);
    assert.deepEqual(await OntologyScenarios.listScenarioEditedObjectTypes(scenarioPlatform, identifier, rid, { preview: true }),
      { data: ['Device'] });

    await use({ ...initial, FOUNDRY_SNAPSHOT_CID: unbranched.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: original.basisCid });
    await assert.rejects(scoped(write).EXPERIMENTAL_DO_NOT_USE_rebase(), { statusCode: 404, errorName: 'OntologyBranchNotFound' });
    await use({ ...initial, FOUNDRY_SNAPSHOT_CID: latest.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: original.basisCid,
      READ_DENY_CIDS: latest.blockCids.facts });
    await assert.rejects(scoped(write).EXPERIMENTAL_DO_NOT_USE_rebase(), { statusCode: 451 });
    await assert.rejects(scoped(read).EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item), { statusCode: 451 });
    await assert.rejects(client(read)(item).fetchOne('a', securedOptions), { statusCode: 451 });
    const unchanged = await fetcher(`https://yataverse.com/api/v2/ontologies/${identifier}/objects/Device/a?scenarioRid=${rid}`,
      { headers: { authorization: `Bearer ${read}` } });
    assert.equal(unchanged.status, 200);
    assert.equal((await unchanged.json()).label, 'old');
    await use({ ...initial, FOUNDRY_SNAPSHOT_CID: duplicate.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: original.basisCid });
    const candidatePage = await scoped(read).EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item, { pageSize: 1 });
    assert.deepEqual(candidatePage.data, []);
    assert.ok(candidatePage.nextPageToken);
    assert.deepEqual(await scoped(read).EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item, {
      pageSize: 1, pageToken: candidatePage.nextPageToken,
    }), { data: [{ $apiName: 'Device', $primaryKey: 'c' }], nextPageToken: undefined });
    await assert.rejects(scoped(write).EXPERIMENTAL_DO_NOT_USE_rebase(),
      { statusCode: 409, errorName: 'OntologyScenarioRebaseConflict' });
    assert.equal((await scoped(read)(item).fetchOne('c')).label, 'Created');

    const published = { ...initial, FOUNDRY_SNAPSHOT_CID: latest.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: original.basisCid };
    await use(published);
    await assert.rejects(scoped(read).EXPERIMENTAL_DO_NOT_USE_rebase(), { statusCode: 403 });
    await assert.rejects(scoped(other).EXPERIMENTAL_DO_NOT_USE_rebase(), { statusCode: 404, errorName: 'OntologyScenarioNotFound' });
    const putBefore = b2.calls.put;
    await scoped(write).EXPERIMENTAL_DO_NOT_USE_rebase();
    assert.equal(b2.calls.put, putBefore);
    await assert.rejects(scoped(read).getEditedObjects(item, { pageSize: 1, pageToken: firstEdited.nextPageToken }),
      { statusCode: 400, errorName: 'InvalidPageToken' });
    assert.deepEqual((await scoped(read).EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item)).data, []);
    const changed = await scoped(read)(item).fetchOne('a');
    assert.equal(changed.label, 'new');
    assert.equal(changed.version, 17);
    assert.equal((await scoped(read)(item).fetchOne('c')).label, 'Created');
    assert.equal((await client(read)(item).fetchOne('a')).version, 0);
    const afterRebase = await scoped(read)(item).fetchPage({ ...options, $nextPageToken: page.nextPageToken });
    assert.equal(afterRebase.data[0].$primaryKey, 'b');
    assert.ok(afterRebase.nextPageToken);
    assert.deepEqual((await scoped(read)(item).fetchPage({ ...options, $nextPageToken: afterRebase.nextPageToken })).data
      .map(row => row.$primaryKey), ['c']);
    const namespace = await running.mf.getDurableObjectNamespace('FOUNDRY_SCENARIO_REVISIONS');
    const record = await readRevision(namespace.get(namespace.idFromName(rid)));
    assert.equal(record.expiresAt, expiresAt.getTime());
    assert.match(record.envelope, /^[A-Za-z0-9_-]+\.\.[A-Za-z0-9_-]+\./);
    assert.equal(record.envelope.includes(latest.basisCid), false);

    await use(published);
    assert.equal((await scoped(read)(item).fetchOne('a')).label, 'new');
    assert.deepEqual(await scoped(read).getEditedEntityTypes(), { objectTypes: ['Device'], linkTypes: [] });
    const platform = createPlatformClient('https://yataverse.com', async () => write, undefined, fetcher);
    const missingType = 'ri.ontology.main.object-type.00000000-0000-4000-8000-000000000000';
    await assert.rejects(SqlQueries.executeOntology(platform, {
      ontologyIdentifier: identifier, scenarioRid: rid, query: `SELECT * FROM ${missingType}`,
    }, { preview: true }), {
      statusCode: 404, errorCode: 'NOT_FOUND', errorName: 'OntologyObjectTypeNotFound', parameters: { objectTypeRid: missingType },
    });
    const result = await SqlQueries.executeOntology(platform, {
      ontologyIdentifier: identifier, scenarioRid: rid, query: "SELECT label, version FROM Device WHERE id = 'a'",
    }, { preview: true });
    assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await result.arrayBuffer())).rows, [{ label: 'new', version: 17 }]);
    const dryQuery = {
      ontologyIdentifier: identifier, scenarioRid: rid, dryRun: true,
      query: `WITH chosen AS (SELECT id, label FROM selected)
        SELECT c.label FROM chosen c WHERE EXISTS (SELECT 1 FROM Device d WHERE d.id = c.id)
        UNION ALL SELECT label FROM (SELECT label FROM chosen) q ORDER BY label`,
      tableProviders: { selected: { type: 'base', objectType: 'Device' } },
    } as const;
    const dry = await SqlQueries.executeOntology(platform, dryQuery, { preview: true });
    assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await dry.arrayBuffer())).rows, []);
    await assert.rejects(SqlQueries.executeOntology(platform, {
      ...dryQuery, query: 'SELECT label FROM selected WHERE EXISTS (SELECT missing FROM Device)',
    }, { preview: true }), { statusCode: 500, errorName: 'OntologyQueryFailed' });
    const selected = await SqlQueries.executeOntology(platform, {
      ontologyIdentifier: identifier, scenarioRid: rid, query: "SELECT label FROM selected WHERE id = 'c'",
      tableProviders: { selected: { type: 'base', objectType: 'Device' } },
    }, { preview: true });
    assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await selected.arrayBuffer())).rows, [{ label: 'Created' }]);
    await scoped(write).EXPERIMENTAL_DO_NOT_USE_rebase();
    const restarted = await running.mf.getDurableObjectNamespace('FOUNDRY_SCENARIO_REVISIONS');
    assert.deepEqual(await readRevision(restarted.get(restarted.idFromName(rid))), record);

    await t.test('main writeback uses service authorization and persists across CAR publication', async () => {
      const writerId = 'workerd-main-writer';
      const writeScopes = 'api:ontologies-read api:ontologies-write';
      const writer = await issue(writerId, writeScopes, writerId);
      const delegated = await issue('owner', writeScopes, writerId);
      const limited = await issue(writerId, 'api:ontologies-read', writerId);
      const configured = {
        ...initial,
        FOUNDRY_MAIN_WRITER_CLIENT_ID: writerId,
        FOUNDRY_MAIN_WRITE_KEY: randomBytes(32).toString('base64url'),
      };
      await use(configured);
      const main = client(writer);
      const readers = client(read);
      const pinned = await createScenario(client(write), { expireAfter: expiresAt });
      const preEdit = withScenario(client(write), pinned.getScenarioReference());
      const previousPage = await readers(item).fetchPage(options);
      assert.ok(previousPage.nextPageToken);
      await assert.rejects(client(write)(setVersion).applyAction({ device: 'a', version: 20 }), { statusCode: 403 });
      await assert.rejects(client(delegated)(setVersion).applyAction({ device: 'a', version: 20 }), { statusCode: 403 });
      await assert.rejects(client(limited)(setVersion).applyAction({ device: 'a', version: 20 }), { statusCode: 403 });
      await assert.rejects(client(writer, branch)(setVersion).applyAction({ device: 'a', version: 20 }),
        { statusCode: 400, errorName: 'OntologyBranchWriteUnsupported' });
      const browser = await fetcher(`https://yataverse.com/api/v2/ontologies/${identifier}/actions/add-device/apply`, {
        method: 'POST', headers: { origin: 'http://localhost:3000', 'content-type': 'application/json', authorization: `Bearer ${writer}` },
        body: JSON.stringify({ parameters: { id: 'browser', label: 'Browser' } }),
      });
      assert.equal((await browser.json()).errorName, 'BrowserActionNotAllowed');
      assert.equal((await main(setVersion).applyAction({ device: 'a', version: 20 }, { $validateOnly: true })).result, 'VALID');
      assert.equal((await readers(item).fetchOne('a')).version, 0);
      const mainNamespace = await running.mf.getDurableObjectNamespace('FOUNDRY_SCENARIO_REVISIONS');
      const mainCoordinator = mainNamespace.get(mainNamespace.idFromName(`main:${identifier}`));
      assert.equal(await mainCoordinator.getRevision(), null);

      const origin = (await running.mf.ready).origin;
      const listener = createClient(origin, identifier, async () => read, undefined, fetcher);
      const subscribed = Promise.withResolvers<void>();
      const received = Promise.withResolvers<unknown>();
      let listening = false;
      const watch = listener(item).where({ id: 'a' }).subscribe({
        onSuccessfulSubscription: () => { listening = true; subscribed.resolve(); },
        onError: failure => (listening ? received : subscribed).reject(failure),
        onChange: ({ state, object }) => received.resolve([state, object.$primaryKey, object.version]),
      });
      try {
        await subscribed.promise;
        const [, event] = await Promise.all([main(setVersion).applyAction({ device: 'a', version: 20 }), received.promise]);
        assert.deepEqual(event, ['ADDED_OR_UPDATED', 'a', 20]);
      } finally {
        await watch.unsubscribe();
      }
      assert.deepEqual((await readers(item).fetchPage({ ...options, $nextPageToken: previousPage.nextPageToken })).data
        .map(row => row.$primaryKey), ['b']);
      const committed = await readRevision(mainCoordinator);
      assert.equal(committed.expiresAt, null);
      assert.match(committed.envelope, /^[A-Za-z0-9_-]+\.\.[A-Za-z0-9_-]+\./);
      assert.equal(await mainCoordinator.compareAndSet(null, { ...committed, revision: randomUUID() }), 'conflict');
      await assert.rejects(main(addDevice).applyAction([{ id: 'aborted', label: 'No' }, { id: 'a', label: 'Duplicate' }]), {
        statusCode: 409, errorName: 'ObjectAlreadyExists',
      });
      assert.deepEqual(await readRevision(mainCoordinator), committed);
      assert.deepEqual((await readers(item).where({ id: 'aborted' }).fetchPage()).data, []);
      await main(addDevice).applyAction([{ id: 'c', label: 'User-created' }, { id: 'd', label: 'Other' }]);
      await main(removeDevice).applyAction({ device: 'b' });
      assert.deepEqual((await readers(item).fetchPage({ ...options, $nextPageToken: previousPage.nextPageToken })).data
        .map(row => row.$primaryKey), ['c']);
      assert.equal((await preEdit(item).fetchOne('a')).version, 0);
      assert.equal((await preEdit(item).fetchOne('b')).label, 'second');
      assert.equal((await client(read, branch)(item).fetchOne('a')).version, 7);
      const afterEdit = await createScenario(client(write), { expireAfter: expiresAt });
      assert.equal((await afterEdit(item).fetchOne('a')).version, 20);
      assert.deepEqual(await afterEdit.getEditedEntityTypes(), { objectTypes: [], linkTypes: [] });
      await afterEdit(setVersion).applyAction({ device: 'a', version: 27 });
      await main(setVersion).applyAction({ device: 'a', version: 21 });
      await main(setVersion).applyAction({ device: 'a', version: 20 });
      assert.deepEqual((await afterEdit.EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item)).data,
        [{ $apiName: 'Device', $primaryKey: 'a' }]);
      await afterEdit.EXPERIMENTAL_DO_NOT_USE_rebase();
      assert.equal((await afterEdit(item).fetchOne('a')).version, 27);
      assert.deepEqual((await afterEdit.EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item)).data, []);
      await preEdit.EXPERIMENTAL_DO_NOT_USE_rebase();
      assert.equal((await preEdit(item).fetchOne('a')).version, 20);
      assert.deepEqual((await preEdit(item).where({ id: 'b' }).fetchPage()).data, []);
      const rows = await SqlQueries.executeOntology(platform, {
        ontologyIdentifier: identifier,
        query: "SELECT label, version FROM chosen WHERE id = 'a'",
        tableProviders: { chosen: { type: 'base', objectType: 'Device' } },
      }, { preview: true });
      assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await rows.arrayBuffer())).rows, [{ label: 'old', version: 20 }]);
      const missing = snapshot('source missing', true, false, actions, false);
      for (const [cid, bytes] of missing.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
      await use({ ...configured, FOUNDRY_SNAPSHOT_CID: missing.basisCid });
      assert.equal((await readers(item).fetchOne('a')).label, 'old');
      assert.equal((await readers(item).fetchOne('a')).version, 20);
      const replacement = { ...configured, FOUNDRY_SNAPSHOT_CID: conflict.basisCid,
        FOUNDRY_ADDITIONAL_SNAPSHOT_CID: original.basisCid };
      await use(replacement);
      assert.equal((await readers(item).fetchOne('a')).label, 'conflict');
      assert.equal((await readers(item).fetchOne('a')).version, 20);
      assert.equal((await readers(item).fetchOne('c')).label, 'User-created');
      assert.deepEqual((await readers(item).where({ id: 'b' }).fetchPage()).data, []);
      const direct = await fetcher(`https://yataverse.com/api/v2/ontologies/${identifier}/objects/Device/b`,
        { headers: { authorization: `Bearer ${read}` } });
      assert.equal(direct.status, 404);
      assert.equal((await afterEdit(item).fetchOne('a')).label, 'old');
      await main(addDevice).applyAction({ id: 'b', label: 'Recreated' });
      assert.equal((await readers(item).fetchOne('b')).label, 'Recreated');
      assert.equal((await readers(item).fetchOne('b')).version, undefined);
      await use({ ...replacement, FOUNDRY_MAIN_WRITE_KEY: randomBytes(32).toString('base64url') });
      await assert.rejects(readers(item).fetchOne('a'), { statusCode: 503, errorName: 'OntologyWritebackUnavailable' });
      await use({ ...replacement, FOUNDRY_MAIN_WRITER_CLIENT_ID: '' });
      assert.equal((await readers(item).fetchOne('b')).label, 'Recreated');
    });
  } finally {
    await running?.mf.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test('official SDK applies Worker Scenario edits atomically to main and another Scenario', { timeout: 20000 }, async (t) => {
  const output = fileURLToPath(new URL('../../.agent-output/', import.meta.url));
  await mkdir(output, { recursive: true });
  const root = await mkdtemp(join(output, 'apply-scenario-workerd-'));
  const b2 = fakeB2();
  let running;
  t.after(async () => {
    await running?.mf.dispose();
    await rm(root, { recursive: true, force: true });
  });

  const ontology = 'ri.ontology.main.ontology.887fb49a-71ff-4583-8606-2f25476f540a';
  const device = { type: 'object', apiName: 'Device' } as const;
  const tag = { type: 'object', apiName: 'Tag' } as const;
  const add = { type: 'action', apiName: 'add-device' } as const;
  const remove = { type: 'action', apiName: 'remove-device' } as const;
  const rename = { type: 'action', apiName: 'rename-device' } as const;
  const version = { type: 'action', apiName: 'bump-device' } as const;
  const renameTag = { type: 'action', apiName: 'rename-tag' } as const;
  const merge = { type: 'action', apiName: 'merge-scenario' } as const;
  const mergeWithAudit = { type: 'action', apiName: 'merge-and-audit' } as const;
  const parameter = (type: string, fields = {}) => ({ dataType: { type, ...fields }, required: true });
  const source = (parameterId: string) => ({ type: 'parameterId', parameterId });
  const action = (apiName: string, parameters, ...rules) => ({
    apiName, displayName: apiName, parameters, parameterOrdering: Object.keys(parameters), rules, criteria: [],
  });
  const modify = (objectType: string, property: string) => ({
    type: 'modifyObject', objectType, objectParameter: 'item', propertyValues: { [property]: source(property) },
  });
  const deviceParameter = parameter('object', { objectTypeApiName: device.apiName });
  const removeRule = { type: 'deleteObject', objectType: device.apiName, objectParameter: 'item', propertyValues: {} };
  const mergeRule = { type: 'applyScenario', scenarioParameter: 'scenario', objectTypes: [device.apiName] };
  const mergeParams = { scenario: parameter('scenarioReference') };
  const actions = {
    [add.apiName]: action(add.apiName, { id: parameter('string'), label: parameter('string') }, {
      type: 'addObject', objectType: device.apiName, propertyValues: { id: source('id'), label: source('label') },
    }),
    [remove.apiName]: action(remove.apiName, { item: deviceParameter }, removeRule),
    [rename.apiName]: action(rename.apiName, { item: deviceParameter, label: parameter('string') }, modify(device.apiName, 'label')),
    [version.apiName]: action(version.apiName, { item: deviceParameter, version: parameter('integer') }, modify(device.apiName, 'version')),
    [renameTag.apiName]: action(renameTag.apiName, { item: parameter('object', { objectTypeApiName: tag.apiName }), label: parameter('string') },
      modify(tag.apiName, 'label')),
    [merge.apiName]: action(merge.apiName, mergeParams, mergeRule),
    [mergeWithAudit.apiName]: action(mergeWithAudit.apiName, { item: deviceParameter, ...mergeParams, audit: parameter('string') },
      removeRule, mergeRule, { type: 'addObject', objectType: tag.apiName, propertyValues: { id: source('audit') } }),
  };
  const snapshot = (actionTypes = actions) => buildOntologySnapshot({
    id: 'scenario-merge-workerd',
    connectors: [{ id: 'devices', objectType: device.apiName }, { id: 'tags', objectType: tag.apiName }],
    objectTypes: [
      { id: device.apiName, name: 'Device', key: ['id'], attributes: { id: 'string', label: 'string', version: 'integer' } },
      { id: tag.apiName, name: 'Tag', key: ['id'], attributes: { id: 'string', label: 'string' } },
    ],
    facts: [
      { connectorId: 'devices', id: 'a', label: 'baseline', version: 1 },
      { connectorId: 'devices', id: 'b', label: 'remove', version: 2 },
      { connectorId: 'tags', id: 'p', label: 'outside' },
    ],
    actionTypes,
  });
  for (const invalid of [{ objectTypes: [] }, { objectTypes: ['Unknown'] }, { linkTypes: ['unsupported'] }]) {
    assert.throws(() => snapshot({ ...actions, [merge.apiName]: action(merge.apiName, mergeParams, { ...mergeRule, ...invalid }) }),
      { code: 'invalid-action-types' });
  }
  assert.throws(() => snapshot({ ...actions, [merge.apiName]: action(merge.apiName, { scenario: parameter('string') }, mergeRule) }),
    { code: 'invalid-action-types' });
  const car = snapshot();
  for (const [cid, bytes] of car.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const writer = 'scenario-merge-writer';
  const token = (subject: string) => new SignJWT({ scope: 'api:ontologies-read api:ontologies-write', client_id: subject })
    .setProtectedHeader({ alg: 'ES256', kid: 'scenario-merge', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const bindings = {
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'scenario-merge' }] }),
    FOUNDRY_SNAPSHOT_CID: car.basisCid,
    FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_MAIN_WRITER_CLIENT_ID: writer,
    FOUNDRY_MAIN_WRITE_KEY: randomBytes(32).toString('base64url'),
  };
  running = await start(bindings, b2, root);
  const fetcher = (input, init) => running.mf.dispatchFetch(input, init);
  const mainToken = await token(writer);
  const outsiderToken = await token('another-owner');
  const main = createClient('https://yataverse.com', ontology, async () => mainToken, undefined, fetcher);
  const outsider = createClient('https://yataverse.com', ontology, async () => outsiderToken, undefined, fetcher);
  const response = await fetcher(`https://yataverse.com/api/v2/ontologies/${ontology}/actionTypes/${merge.apiName}`,
    { headers: { authorization: `Bearer ${mainToken}` } });
  assert.equal(response.status, 200);
  const metadata = await response.json();
  assert.equal(metadata.parameters.scenario.dataType.type, 'scenarioReference');
  assert.deepEqual(metadata.operations, [{ type: 'applyScenario', scenarioParameter: 'scenario', objectTypeApiNames: ['Device'], linkTypes: [] }]);

  const expires = Date.now() + 2000;
  const shortLived = await createScenario(main, { expireAfter: new Date(expires) });
  const outsiderScenario = await createScenario(outsider);
  const target = await createScenario(main);
  await main(version).applyAction({ item: 'a', version: 9 });
  const draft = await createScenario(main);
  const conflict = await createScenario(main);
  await draft(rename).applyAction({ item: 'a', label: 'merged' });
  await draft(remove).applyAction({ item: 'b' });
  await draft(add).applyAction({ id: 'c', label: 'created' });
  await draft(renameTag).applyAction({ item: 'p', label: 'inside only' });
  await draft(add).applyAction({ id: 'net-zero', label: 'temporary' });
  await draft(remove).applyAction({ item: 'net-zero' });
  await conflict(rename).applyAction({ item: 'a', label: 'overlap' });
  await main(version).applyAction({ item: 'a', version: 10 });
  await main(add).applyAction({ id: 'net-zero', label: 'main only' });
  const namespace = await running.mf.getDurableObjectNamespace('FOUNDRY_SCENARIO_REVISIONS');
  const coordinator = namespace.get(namespace.idFromName(`main:${ontology}`));
  const baseline = await readRevision(coordinator);

  await assert.rejects(main(merge).applyAction({ scenario: outsiderScenario }), { statusCode: 404, errorName: 'OntologyScenarioNotFound' });
  await assert.rejects(withScenario(main, outsiderScenario.getScenarioReference())(merge).applyAction({ scenario: draft }),
    { statusCode: 404, errorName: 'OntologyScenarioNotFound' });
  await assert.rejects(draft(merge).applyAction({ scenario: draft }), { statusCode: 400, errorName: 'InvalidOntologyScenarioMerge' });
  await delay(Math.max(0, expires - Date.now() + 25));
  await assert.rejects(main(merge).applyAction({ scenario: shortLived }, { $validateOnly: true }),
    { statusCode: 404, errorName: 'OntologyScenarioNotFound' });
  const preview = await main(mergeWithAudit).applyAction({ item: 'b', scenario: draft, audit: 'audit' }, { $validateOnly: true });
  assert.equal(preview.result, 'VALID');
  assert.deepEqual(await readRevision(coordinator), baseline);

  await target(merge).applyAction({ scenario: draft });
  assert.equal((await target(device).fetchOne('a')).label, 'merged');
  assert.equal((await target(device).fetchOne('a')).version, 1);
  assert.equal((await target(tag).fetchOne('p')).label, 'outside');
  assert.equal((await main(device).fetchOne('a')).label, 'baseline');
  await assert.rejects(main(merge).applyAction([{ scenario: draft }, { scenario: conflict }]),
    { statusCode: 409, errorName: 'OntologyScenarioMergeConflict' });
  await assert.rejects(main(mergeWithAudit).applyAction({ item: 'b', scenario: draft, audit: 'p' }),
    { statusCode: 409, errorName: 'ObjectAlreadyExists' });
  assert.deepEqual(await readRevision(coordinator), baseline);
  assert.equal((await main(device).fetchOne('b')).label, 'remove');
  assert.deepEqual((await main(device).where({ id: 'c' }).fetchPage()).data, []);

  const committed = await main(mergeWithAudit).applyAction({ item: 'b', scenario: draft, audit: 'audit' }, { $returnEdits: true });
  assert.equal(committed.type, 'edits');
  assert.equal(committed.deletedObjectsCount, 1);
  const merged = await readRevision(coordinator);
  assert.notEqual(merged.revision, baseline.revision);
  await main(merge).applyAction({ scenario: draft });
  await assert.rejects(main(merge).applyAction({ scenario: conflict }, { $validateOnly: true }),
    { statusCode: 409, errorName: 'OntologyScenarioMergeConflict' });
  assert.deepEqual(await readRevision(coordinator), merged);
  await running.mf.dispose();
  running = await start(bindings, b2, root);
  const live = await main(device).fetchOne('a');
  assert.deepEqual([live.label, live.version], ['merged', 10]);
  assert.deepEqual((await main(device).where({ id: 'b' }).fetchPage()).data, []);
  assert.equal((await main(device).fetchOne('c')).label, 'created');
  assert.equal((await main(device).fetchOne('net-zero')).label, 'main only');
  assert.equal((await main(tag).fetchOne('p')).label, 'outside');
  assert.equal((await main(tag).fetchOne('audit')).$primaryKey, 'audit');
  assert.equal((await target(device).fetchOne('c')).label, 'created');
  assert.equal((await draft(tag).fetchOne('p')).label, 'inside only');
});

test('official SDK receives committed Worker link changes in both directions', { timeout: 18000 }, async (t) => {
  const ontology = 'ri.ontology.main.ontology.2d9cbc35-3d13-4e8c-9253-cb2c859ac7e8';
  const parent = { type: 'object', apiName: 'Parent' } as const;
  const child = { type: 'object', apiName: 'Child' } as const;
  const add = { type: 'action', apiName: 'add-assignment' } as const;
  const move = { type: 'action', apiName: 'move-assignment' } as const;
  const edit = { type: 'action', apiName: 'edit-assignment' } as const;
  const drop = { type: 'action', apiName: 'drop-assignment' } as const;
  const dropChild = { type: 'action', apiName: 'drop-child' } as const;
  const parameter = (type: string, fields = {}) => ({ dataType: { type, ...fields }, required: true });
  const source = (parameterId: string) => ({ type: 'parameterId', parameterId });
  const objectParam = (type: string) => ({ object: parameter('object', { objectTypeApiName: type }) });
  const action = (apiName: string, parameters, rule) => ({
    apiName, displayName: apiName, parameters, parameterOrdering: Object.keys(parameters), rules: [rule], criteria: [],
  });
  const change = (property: string) => ({
    type: 'modifyObject', objectType: 'Assignment', objectParameter: 'object', propertyValues: { [property]: source(property) },
  });
  const remove = (objectType: string) => ({ type: 'deleteObject', objectType, objectParameter: 'object', propertyValues: {} });
  const car = buildOntologySnapshot({
    id: 'worker-link-subscriptions',
    objectTypes: [
      { id: 'Parent', name: 'Parent', key: ['id'], attributes: { id: 'integer' } },
      { id: 'Child', name: 'Child', key: ['id'], attributes: { id: 'string' } },
      { id: 'Assignment', name: 'Assignment', key: ['id'], attributes: { id: 'string', parentId: 'integer', childId: 'string', note: 'string' } },
    ],
    connectors: [
      { id: 'parents', objectType: 'Parent' }, { id: 'children', objectType: 'Child' },
      { id: 'assignments', objectType: 'Assignment' },
    ],
    facts: [
      { connectorId: 'parents', id: 1 }, { connectorId: 'parents', id: 2 },
      { connectorId: 'children', id: 'c1' }, { connectorId: 'children', id: 'c2' },
    ],
    relations: [{
      sourceObjectType: 'Parent', targetObjectType: 'Child', sourceRelationApiName: 'children', targetRelationApiName: 'parents',
      backingObjectType: 'Assignment', sourceKeyColumn: 'parentId', targetKeyColumn: 'childId',
    }],
    actionTypes: {
      [add.apiName]: action(add.apiName, { id: parameter('string'), parentId: parameter('integer'), childId: parameter('string'), note: parameter('string') },
        { type: 'addObject', objectType: 'Assignment', propertyValues: { id: source('id'), parentId: source('parentId'), childId: source('childId'), note: source('note') } }),
      [move.apiName]: action(move.apiName, { ...objectParam('Assignment'), parentId: parameter('integer') }, change('parentId')),
      [edit.apiName]: action(edit.apiName, { ...objectParam('Assignment'), note: parameter('string') }, change('note')),
      [drop.apiName]: action(drop.apiName, objectParam('Assignment'), remove('Assignment')),
      [dropChild.apiName]: action(dropChild.apiName, objectParam('Child'), remove('Child')),
    },
  });
  const b2 = fakeB2();
  for (const [cid, bytes] of car.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const writer = 'link-test-writer';
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = (subject: string, scope: string) => new SignJWT({ scope, client_id: subject })
    .setProtectedHeader({ alg: 'ES256', kid: 'link-test', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const write = await token(writer, 'api:ontologies-read api:ontologies-write');
  const read = await token('reader', 'api:ontologies-read');
  const unscoped = await token('reader', '');
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'link-test' }] }),
    FOUNDRY_SNAPSHOT_CID: car.basisCid,
    FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_MAIN_WRITER_CLIENT_ID: writer,
    FOUNDRY_MAIN_WRITE_KEY: randomBytes(32).toString('base64url'),
  }, b2);
  t.after(() => mf.dispose());
  const host = (await mf.ready).origin;
  const fetcher = (input, init) => mf.dispatchFetch(input, init);
  const main = createClient('https://yataverse.com', ontology, async () => write, undefined, fetcher);
  const platform = createPlatformClient('https://yataverse.com', async () => read, undefined, fetcher);
  const bulk = { primaryKeys: [1, 2], links: ['children'] };
  const sources = async () => (await loadLinksByType(platform, ontology, 'Parent', bulk, { preview: true }))
    .data.map(group => group.sourceObject?.__primaryKey);

  const conjureRequests: Request[] = [];
  const conjureClient = createClient('https://yataverse.com', ontology, async () => read, undefined, async (input, init) => {
    const req = new Request(input, init);
    if (req.method === 'PUT') conjureRequests.push(req.clone());
    return fetcher(input, init);
  });
  const conjure = conjureClient(getBulkLinks).getBulkLinks;
  async function directed(origin, key: number | string, link: string) {
    const found = [];
    const object = await conjureClient(origin).fetchOne(key);
    for await (const entry of conjure([object], [link])) found.push(entry.otherObjectPk);
    return found;
  }
  const scenario = await createScenario(main);
  const scopedUrl = `${host.replace(/^http/, 'ws')}/api/v2/ontologySubscriptions/ontologies/${ontology}/linkTypeSubscriptions?scenarioRid=${scenario.getScenarioReference()}`;
  async function deniedUpgrade(credential: string, origin?: string) {
    const ws = new WebSocket(scopedUrl, [`Bearer-${credential}`], { origin });
    return new Promise<number | undefined>((resolve, reject) => {
      ws.once('unexpected-response', (_request, response) => { response.resume(); resolve(response.statusCode); });
      ws.once('error', reject);
      ws.once('open', () => { ws.terminate(); reject(new Error('Unexpected link subscription upgrade')); });
    });
  }
  assert.equal(await deniedUpgrade('invalid'), 401);
  assert.equal(await deniedUpgrade(unscoped), 403);
  assert.equal(await deniedUpgrade(write, 'https://denied.example'), 403);

  const raw = new WebSocket(scopedUrl, [`Bearer-${write}`]);
  const foreign = new WebSocket(scopedUrl, [`Bearer-${read}`]);
  const raws = on(raw, 'message', { close: ['close'] });
  const foreignMessages = on(foreign, 'message', { close: ['close'] });
  t.after(() => { raw.terminate(); foreign.terminate(); });
  const recv = async messages => JSON.parse(String((await messages.next()).value[0]));
  const send = (ws, id: string, requests) => ws.send(JSON.stringify({ id, requests }));
  const request = { selectedObjects: [{ objectType: 'Parent', primaryKey: { id: 1 } }, { objectType: 'Parent', primaryKey: { id: 2 } }],
    linkTypes: ['children'] };
  await Promise.all([once(raw, 'open'), once(foreign, 'open')]);
  send(foreign, 'foreign', [request]);
  assert.deepEqual((await recv(foreignMessages)).responses[0], {
    type: 'error', errors: [{ error: 'OntologyScenarioNotFound', args: [] }],
  });
  send(raw, 'first', [request, { ...request, scenarioRid: null }, { ...request, linkTypes: ['unknown'] }, {
    selectedObjects: [{ objectType: 'Parent', primaryKey: { id: 1, extra: 2 } }], linkTypes: ['children'],
  }, {
    selectedObjects: Array.from({ length: 101 }, (_, id) => ({ objectType: 'Parent', primaryKey: { id } })),
    linkTypes: Array.from({ length: 100 }, (_, id) => `link-${id}`),
  }]);
  const ack = await recv(raws);
  const linkId = ack.responses[0].id;
  assert.ok(linkId);
  assert.deepEqual(ack.responses.slice(1).map(row => row.errors[0].error), [
    'InvalidScenarioSubscription', 'LinkTypeNotFound', 'InvalidLinkSubscription', 'SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED',
  ]);

  const listenerClient = createClient(host, ontology, async () => read, undefined, fetcher);
  const { subscribeToLinks } = listenerClient(__EXPERIMENTAL__NOT_SUPPORTED_YET__linkSubscriptions);
  const bothReady = Promise.withResolvers<void>();
  const events: any[] = [];
  let wake: (() => void) | undefined;
  let failure: unknown;
  let ready = 0;
  const listener = {
    onSuccessfulSubscription() { if (++ready === 2) bothReady.resolve(); },
    onChange(event) { events.push(event); wake?.(); },
    onError(error) { failure = error.error; bothReady.reject(failure); wake?.(); },
  };
  const watches = [
    subscribeToLinks(parent, { links: ['children'], objects: [1, 2], listener }),
    subscribeToLinks(child, { links: ['parents'], objects: ['c1'], listener }),
  ];
  t.after(async () => { for (const watch of watches) await watch.unsubscribe(); });
  async function awaitEvents(count: number) {
    while (events.length < count && failure === undefined) await new Promise<void>(resolve => { wake = resolve; });
    if (failure !== undefined) throw failure;
  }
  function rows() {
    return events.map(event => [event.linkType, event.state, event.source.$primaryKey, event.target.$primaryKey]);
  }
  const forward = (state: string, id: number) => ({
    selectedSide: { objectType: 'Parent', primaryKey: { id } }, linkedSide: { objectType: 'Child', primaryKey: { id: 'c1' } },
    linkType: 'children', state,
  });
  await bothReady.promise;
  await main(add).applyAction({ id: 'edge', parentId: 1, childId: 'c1', note: 'first' });
  assert.deepEqual(await sources(), [1]);
  assert.deepEqual(await directed(parent, 1, 'children'), ['c1']);
  assert.deepEqual(await directed(child, 'c1', 'parents'), [1]);
  const wire = await conjureRequests[0].json();
  const replay = (auth: string, payload = wire) => fetcher(conjureRequests[0].url, {
    method: 'PUT', headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  assert.equal((await replay(unscoped)).status, 403);
  const cors = await fetcher(conjureRequests[0].url, { method: 'OPTIONS', headers: {
    origin: 'http://localhost:5555', 'access-control-request-method': 'PUT',
    'access-control-request-headers': 'authorization,content-type',
  } });
  assert.equal(cors.status, 204);
  assert.equal(cors.headers.get('access-control-allow-methods'), 'PUT');
  const unsupported = structuredClone(wire);
  unsupported.objectSetContext.workstateRid = 'ri.workstate.main.workstate.foreign';
  assert.equal((await replay(read, unsupported)).status, 400);
  const noScope = createPlatformClient('https://yataverse.com', async () => unscoped, undefined, fetcher);
  await assert.rejects(loadLinksByType(noScope, ontology, 'Parent', bulk, { preview: true }),
    { statusCode: 403, errorName: 'PermissionDenied' });
  const REST = await fetcher(`https://yataverse.com/api/v2/ontologies/${ontology}/objects/Parent/1/links/children`, {
    headers: { authorization: `Bearer ${read}` },
  });
  assert.equal(REST.status, 200);
  assert.deepEqual((await REST.json()).data.map(row => row.__primaryKey), ['c1']);
  await awaitEvents(2);
  send(raw, 'retained', [request]);
  assert.deepEqual(await recv(raws), { type: 'subscribeResponses', id: 'retained', responses: [{ type: 'success', id: linkId }] });
  await scenario.EXPERIMENTAL_DO_NOT_USE_rebase();
  assert.deepEqual(await recv(raws), { type: 'updates', id: linkId, updates: [forward('ADDED', 1)] });

  await main(edit).applyAction({ object: 'edge', note: 'no change to links' });
  await assert.rejects(main(add).applyAction([
    { id: 'rolled-back', childId: 'c2', parentId: 1, note: 'temporary' },
    { id: 'edge', childId: 'c2', parentId: 2, note: 'duplicate' },
  ]), { statusCode: 409, errorName: 'ObjectAlreadyExists' });
  await main(move).applyAction({ object: 'edge', parentId: 2 });
  await awaitEvents(6);
  await scenario(drop).applyAction({ object: 'edge' });
  assert.deepEqual(await sources(), [2]);
  assert.deepEqual(await directed(parent, 1, 'children'), []);
  assert.deepEqual(await directed(child, 'c1', 'parents'), [2]);
  const scoped = await fetcher(`https://yataverse.com/api/v2/ontologies/${ontology}/objects/Parent/loadLinks?scenarioRid=${scenario.getScenarioReference()}`, {
    method: 'POST', headers: { authorization: `Bearer ${write}`, 'content-type': 'application/json' }, body: JSON.stringify(bulk),
  });
  assert.equal(scoped.status, 200);
  assert.deepEqual(await scoped.json(), { data: [] });
  assert.deepEqual(await recv(raws), { type: 'updates', id: linkId, updates: [forward('REMOVED', 1)] });
  send(raw, 'finish', []);
  assert.deepEqual(await recv(raws), { type: 'subscribeResponses', id: 'finish', responses: [] });
  assert.deepEqual(await recv(raws), { type: 'subscriptionClosed', id: linkId, cause: { type: 'reason', reason: 'USER_CLOSED' } });

  await main(dropChild).applyAction({ object: 'c1' });
  await awaitEvents(8);
  assert.deepEqual(rows().filter(row => row[0] === 'children'), [
    ['children', 'ADDED', 1, 'c1'], ['children', 'REMOVED', 1, 'c1'],
    ['children', 'ADDED', 2, 'c1'], ['children', 'REMOVED', 2, 'c1'],
  ]);
  assert.deepEqual(rows().filter(row => row[0] === 'parents'), [
    ['parents', 'ADDED', 'c1', 1], ['parents', 'REMOVED', 'c1', 1],
    ['parents', 'ADDED', 'c1', 2], ['parents', 'REMOVED', 'c1', 2],
  ]);

  const expiring = await createScenario(main, { expireAfter: new Date(Date.now() + 2000) });
  const expirationURL = new URL(scopedUrl);
  expirationURL.searchParams.set('scenarioRid', expiring.getScenarioReference());
  const expiringSocket = new WebSocket(expirationURL, [`Bearer-${write}`]);
  t.after(() => expiringSocket.terminate());
  const expiringMessages = on(expiringSocket, 'message', { close: ['close'] });
  const closed = once(expiringSocket, 'close');
  await once(expiringSocket, 'open');
  send(expiringSocket, 'expiring', [request]);
  assert.equal((await recv(expiringMessages)).responses[0].type, 'success');
  await expiring(edit).applyAction({ object: 'edge', note: 'creates a durable revision with an expiry alarm' });
  const [closeCode, closeReason] = await closed;
  assert.equal(closeCode, 1013);
  assert.equal(String(closeReason), 'Revision feed closed');
});

test('official SDK persists Worker link Actions and merges an explicit Scenario link scope', { timeout: 18000 }, async t => {
  const output = fileURLToPath(new URL('../../.agent-output/', import.meta.url));
  await mkdir(output, { recursive: true });
  const dir = await mkdtemp(join(output, 'direct-link-actions-workerd-'));
  const ontology = 'ri.ontology.main.ontology.22756527-0ce5-4c7e-986c-0761d3ea2c49';
  const relationRid = 'ri.ontology.main.relation.explicit-children';
  const writer = 'explicit-link-writer';
  const add = { type: 'action', apiName: 'add-link' } as const;
  const drop = { type: 'action', apiName: 'drop-link' } as const;
  const merge = { type: 'action', apiName: 'merge-links' } as const;
  const both = { type: 'action', apiName: 'create-and-link' } as const;
  const object = (objectTypeApiName: string) => ({ dataType: { type: 'object', objectTypeApiName }, required: true });
  const params = { parent: object('Parent'), child: object('Child') };
  const linkRule = { type: 'addLink', relationRid, sourceParameter: 'parent', targetParameter: 'child' };
  const action = (apiName: string, parameters, ...rules) => ({
    apiName, displayName: apiName, parameters, parameterOrdering: Object.keys(parameters), rules, criteria: [],
  });
  const actionTypes = {
    [add.apiName]: action(add.apiName, params, linkRule),
    [drop.apiName]: action(drop.apiName, params, { ...linkRule, type: 'deleteLink' }),
    [merge.apiName]: action(merge.apiName, { scenario: { dataType: { type: 'scenarioReference' }, required: true } },
      { type: 'applyScenario', scenarioParameter: 'scenario', objectTypes: [], linkTypes: [relationRid] }),
    [both.apiName]: action(both.apiName, { parent: params.parent, childId: { dataType: { type: 'string' }, required: true } }, {
      type: 'addObject', objectType: 'Child', propertyValues: { id: { type: 'parameterId', parameterId: 'childId' } },
    }, { ...linkRule, targetParameter: 'childId' }),
  };
  const snapshot = (links: Array<{ source: number; target: string }> = [], definitions = actionTypes) => buildOntologySnapshot({
    id: 'direct-link-actions-workerd',
    objectTypes: [
      { id: 'Parent', name: 'Parent', key: ['id'], attributes: { id: 'integer' } },
      { id: 'Child', name: 'Child', key: ['id'], attributes: { id: 'string' } },
    ],
    connectors: [{ id: 'parents', objectType: 'Parent' }, { id: 'children', objectType: 'Child' }],
    facts: [
      { connectorId: 'parents', id: 1 }, { connectorId: 'parents', id: 2 },
      { connectorId: 'children', id: 'c1' }, { connectorId: 'children', id: 'c2' },
    ],
    relations: [{ rid: relationRid, apiName: 'explicitChildren', sourceObjectType: 'Parent', targetObjectType: 'Child',
      sourceRelationApiName: 'children', targetRelationApiName: 'parents', links }],
    actionTypes: definitions,
  });
  assert.throws(() => snapshot([], {
    ...actionTypes, [add.apiName]: action(add.apiName, params, { ...linkRule, targetParameter: 'parent' }),
  }), { code: 'invalid-action-types' });
  const initial = snapshot();
  const published = snapshot([{ source: 1, target: 'c1' }]);
  const b2 = fakeB2();
  for (const car of [initial, published]) {
    for (const [cid, bytes] of car.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  }
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const auth = await new SignJWT({ scope: 'api:ontologies-read api:ontologies-write api:sql-queries-execute', client_id: writer })
    .setProtectedHeader({ alg: 'ES256', kid: 'direct-link', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(writer).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const config = {
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'direct-link' }] }),
    FOUNDRY_SNAPSHOT_CID: initial.basisCid,
    FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_MAIN_WRITER_CLIENT_ID: writer,
    FOUNDRY_MAIN_WRITE_KEY: randomBytes(32).toString('base64url'),
  };
  let { mf } = await start(config, b2, dir);
  t.after(async () => { await mf.dispose(); await rm(dir, { recursive: true, force: true }); });
  const fetcher = (input, init) => mf.dispatchFetch(input, init);
  const main = createClient('https://yataverse.com', ontology, async () => auth, undefined, fetcher);
  const platform = createPlatformClient('https://yataverse.com', async () => auth, undefined, fetcher);
  const headers = { authorization: `Bearer ${auth}` };
  const endpoint = `https://yataverse.com/api/v2/ontologies/${ontology}`;
  async function linked(path: string, rid?: string) {
    const response = await fetcher(`${endpoint}/objects/${path}${rid ? `?scenarioRid=${rid}` : ''}`, { headers });
    assert.equal(response.status, 200);
    return (await response.json()).data.map(row => row.__primaryKey);
  }
  const metadata = await fetcher(`${endpoint}/actionTypes/add-link`, { headers }).then(r => r.json());
  assert.deepEqual(metadata.operations, [{ type: 'createLink', linkTypeApiNameAtoB: 'children', linkTypeApiNameBtoA: 'parents',
    aSideObjectTypeApiName: 'Parent', bSideObjectTypeApiName: 'Child' }]);
  assert.equal((await main(add).applyAction({ parent: 1, child: 'c1' }, { $validateOnly: true })).result, 'VALID');
  assert.deepEqual(await linked('Parent/1/links/children'), []);
  await assert.rejects(main(add).applyAction([{ parent: 1, child: 'c1' }, { parent: 2, child: 'not-present' }]),
    { statusCode: 400, errorName: 'ActionValidationFailed' });
  await assert.rejects(main(both).applyAction([{ parent: 1, childId: 'rolled-back' }, { parent: 2, childId: 'c1' }]),
    { statusCode: 409, errorName: 'ObjectAlreadyExists' });
  assert.deepEqual(await linked('Parent/1/links/children'), []);
  const source = await createScenario(main);
  const target = await createScenario(main);
  await source(add).applyAction({ parent: 1, child: 'c1' });
  const parent = { type: 'object', apiName: 'Parent' } as const;
  const child = { type: 'object', apiName: 'Child' } as const;
  const definition = { childCount: base => base.pivotTo('children').aggregate('$count') };
  const scopedCount = await source(parent).withProperties(definition).where({ childCount: { $gt: 0 } })
    .fetchPage({ $select: ['childCount'] });
  assert.deepEqual(scopedCount.data.map(row => [row.$primaryKey, row.childCount]), [[1, 1]]);
  const mainCount = await main(parent).withProperties(definition).fetchOne(1, { $select: ['childCount'] });
  assert.equal(mainCount.childCount, 0);
  const parentLocator = { $apiName: 'Parent', $primaryKey: 1 };
  const firstLink = { source: parentLocator, target: { $apiName: 'Child', $primaryKey: 'c1' }, linkType: 'children' };
  assert.deepEqual((await source.getEditedLinks(parent, 'children')).data, [firstLink]);
  assert.deepEqual((await source.getEditedLinks(child, 'parents')).data,
    [{ source: firstLink.target, target: parentLocator, linkType: 'parents' }]);
  assert.deepEqual(await OntologyScenarios.listScenarioEditedLinkTypes(platform, ontology, source.getScenarioReference(), 'Child', { preview: true }),
    { data: ['parents'] });
  const grouped = await createScenario(main);
  await grouped(add).applyAction([{ parent: 1, child: 'c1' }, { parent: 1, child: 'c2' }]);
  const firstLinkPage = await grouped.getEditedLinks(parent, 'children', { pageSize: 1 });
  assert.deepEqual(firstLinkPage.data, [firstLink]);
  assert.ok(firstLinkPage.nextPageToken);
  assert.deepEqual((await grouped.getEditedLinks(parent, 'children', { pageSize: 1, pageToken: firstLinkPage.nextPageToken })).data,
    [{ ...firstLink, target: { $apiName: 'Child', $primaryKey: 'c2' } }]);
  const wireLinks = await OntologyScenarios.listScenarioEditedLinks(platform, ontology, grouped.getScenarioReference(), 'Parent', 'children');
  assert.deepEqual(wireLinks.data, [{
    sourceObject: { __apiName: 'Parent', __primaryKey: 1 },
    linkedObjects: ['c1', 'c2'].map(id => ({ targetObject: { __apiName: 'Child', __primaryKey: id }, linkType: 'children' })),
  }]);
  await grouped(drop).applyAction({ parent: 1, child: 'c2' });
  assert.deepEqual((await grouped.getEditedLinks(parent, 'children')).data, [firstLink]);
  assert.deepEqual(await source.getEditedEntityTypes(), {
    objectTypes: [], linkTypes: [{ objectTypeApiName: 'Parent', linkTypes: ['children'] }],
  });
  assert.deepEqual(await linked('Child/c1/links/parents', source.getScenarioReference()), [1]);
  await target(merge).applyAction({ scenario: source });
  assert.deepEqual(await linked('Parent/1/links/children', target.getScenarioReference()), ['c1']);
  assert.deepEqual(await linked('Parent/1/links/children'), []);

  const socket = new WebSocket(`${(await mf.ready).origin.replace(/^http/, 'ws')}/api/v2/ontologySubscriptions/ontologies/${ontology}/linkTypeSubscriptions`,
    [`Bearer-${auth}`]);
  t.after(() => socket.terminate());
  const messages = on(socket, 'message', { close: ['close'] });
  const next = async () => JSON.parse(String((await messages.next()).value[0]));
  await once(socket, 'open');
  socket.send(JSON.stringify({ id: 'open', requests: [{ selectedObjects: [{ objectType: 'Parent', primaryKey: { id: 1 } }], linkTypes: ['children'] }] }));
  const subId = (await next()).responses[0].id;
  assert.ok(subId);
  const change = {
    linkTypeApiNameAtoB: 'children', linkTypeApiNameBtoA: 'parents',
    aSideObject: { objectType: 'Parent', primaryKey: 1 }, bSideObject: { objectType: 'Child', primaryKey: 'c1' },
  };
  const applied = await main(merge).applyAction({ scenario: source }, { $returnEdits: true });
  assert.deepEqual(applied.addedLinks, [change]);
  const subscriptions = await next();
  assert.equal(subscriptions.id, subId);
  assert.deepEqual(subscriptions.updates.map(row => [row.state, row.linkedSide.primaryKey.id]), [['ADDED', 'c1']]);
  const sql = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: ontology, query: 'SELECT Child_parents, Parent_children FROM explicitChildren',
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await sql.arrayBuffer())).rows, [{ Child_parents: 1, Parent_children: 'c1' }]);
  const remove = await createScenario(main);
  await remove(drop).applyAction({ parent: 1, child: 'c1' });
  assert.deepEqual((await remove.getEditedLinks(parent, 'children')).data, [firstLink]);
  const deleted = await main(merge).applyAction({ scenario: remove }, { $returnEdits: true });
  assert.equal(deleted.deletedLinksCount, 1);
  assert.deepEqual(deleted.deletedLinks, [change]);
  assert.deepEqual((await next()).updates.map(row => [row.state, row.linkedSide.primaryKey.id]), [['REMOVED', 'c1']]);
  await source.EXPERIMENTAL_DO_NOT_USE_rebase();
  assert.deepEqual(await linked('Parent/1/links/children', source.getScenarioReference()), ['c1']);
  await main(both).applyAction({ parent: 2, childId: 'created' });
  assert.deepEqual(await linked('Child/created/links/parents'), [2]);

  socket.terminate();
  await mf.dispose();
  ({ mf } = await start({
    ...config, FOUNDRY_SNAPSHOT_CID: published.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: initial.basisCid,
  }, b2, dir));
  assert.deepEqual(await linked('Parent/1/links/children'), []);
  assert.deepEqual(await linked('Parent/1/links/children', target.getScenarioReference()), ['c1']);
  assert.deepEqual(await linked('Child/created/links/parents'), [2]);
});

test('authorized CAR publication updates live SDK object and link subscriptions without an Action', { timeout: 18000 }, async (t) => {
  const output = fileURLToPath(new URL('../../.agent-output/', import.meta.url));
  await mkdir(output, { recursive: true });
  const dir = await mkdtemp(join(output, 'main-publication-workerd-'));
  const ontology = 'ri.ontology.main.ontology.2409efb4-57fd-458e-84ed-b570a4173236';
  const child = { type: 'object', apiName: 'Child' } as const;
  const parent = { type: 'object', apiName: 'Parent' } as const;
  const edit = { type: 'action', apiName: 'rename-child' } as const;
  const publisherId = 'publication-service';
  const writerId = 'ontology-action-writer';
  const endpoint = `https://yataverse.com/api/v2/ontologies/${ontology}/publications/main`;
  const snapshot = (id: string, parentBasisCid?: string) => buildOntologySnapshot({
    id: 'publication-workerd', basisCid: parentBasisCid,
    objectTypes: [
      { id: 'Parent', name: 'Parent', key: ['id'], attributes: { id: 'string' } },
      { id: 'Child', name: 'Child', key: ['id'], attributes: { id: 'string', label: 'string' } },
    ],
    connectors: [{ id: 'parents', objectType: 'Parent' }, { id: 'children', objectType: 'Child' }],
    facts: [
      { connectorId: 'parents', id: 'p' },
      { connectorId: 'parents', id: 'stable' },
      ...(!parentBasisCid ? [{ connectorId: 'parents', id: 'archived' }] : []),
      { connectorId: 'children', id: 'common', label: 'unchanged' },
      { connectorId: 'children', id, label: id },
    ],
    relations: [{
      sourceObjectType: 'Parent', targetObjectType: 'Child', sourceRelationApiName: 'children', targetRelationApiName: 'parent',
      links: [
        { source: 'p', target: id },
        { source: 'stable', target: id }, { source: 'stable', target: 'common' },
        ...(!parentBasisCid ? [{ source: 'archived', target: id }, { source: 'archived', target: 'common' }] : []),
      ],
    }],
    actionTypes: { [edit.apiName]: {
      apiName: edit.apiName, displayName: 'Rename child', parameterOrdering: ['object', 'label'], criteria: [],
      parameters: {
        object: { dataType: { type: 'object', objectTypeApiName: 'Child' }, required: true },
        label: { dataType: { type: 'string' }, required: true },
      },
      rules: [{ type: 'modifyObject', objectType: 'Child', objectParameter: 'object',
        propertyValues: { label: { type: 'parameterId', parameterId: 'label' } } }],
    } },
  });
  const initial = snapshot('old');
  const replacement = snapshot('new', initial.basisCid);
  const denied = snapshot('denied');
  const unapproved = snapshot('unapproved');
  const incomplete = snapshot('incomplete');
  const incompatible = buildOntologySnapshot({
    id: 'publication-workerd-incompatible',
    connectors: [{ id: 'parents', objectType: 'Parent' }],
    objectTypes: [{ id: 'Parent', name: 'Parent', key: ['id'], attributes: { id: 'string' } }],
    facts: [{ connectorId: 'parents', id: 'p' }],
  });
  const b2 = fakeB2();
  for (const car of [initial, replacement, denied, unapproved, incompatible]) {
    for (const [cid, bytes] of car.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  }
  b2.objects.set('/bucket/ipld/' + incomplete.basisCid, incomplete.blocks.get(incomplete.basisCid));
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (subject, clientId, scope) => new SignJWT({ scope, client_id: clientId })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'publication' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const readScope = 'api:ontologies-read api:sql-queries-execute';
  const writeScope = `${readScope} api:ontologies-write`;
  const read = await issue('reader', 'reader', readScope);
  const write = await issue(writerId, writerId, writeScope);
  const publish = await issue(publisherId, publisherId, writeScope);
  const delegated = await issue('delegated-user', publisherId, writeScope);
  const config = {
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'publication' }] }),
    FOUNDRY_PUBLICATIONS_ENABLED: 'true',
    FOUNDRY_PUBLICATION_CLIENT_ID: publisherId,
    FOUNDRY_MAIN_WRITER_CLIENT_ID: writerId,
    FOUNDRY_MAIN_WRITE_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_SNAPSHOT_CID: initial.basisCid,
    FOUNDRY_TEMPORARY_OBJECT_SET_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS: [replacement, denied, incomplete, incompatible].map(car => car.basisCid).join(','),
    READ_DENY_CIDS: denied.blockCids.facts,
  };
  let { mf } = await start(config, b2, dir);
  t.after(async () => { await mf.dispose(); await rm(dir, { recursive: true, force: true }); });
  const fetcher = (input, init) => mf.dispatchFetch(input, init);
  const sdk = (token: string, base = 'https://yataverse.com') => createClient(base, ontology, async () => token, undefined, fetcher);
  const put = (basisCid: string, expectedRevision: string | null, token = publish, origin?: string) => fetcher(endpoint, {
    method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(origin ? { origin } : {}) },
    body: JSON.stringify({ basisCid, expectedRevision }),
  });
  const active = () => fetcher(endpoint, { headers: { authorization: `Bearer ${read}` } }).then(r => r.json());
  assert.deepEqual(await active(), { basisCid: initial.basisCid, revision: null });
  for (const credential of [read, write, delegated]) assert.equal((await put(replacement.basisCid, null, credential)).status, 403);
  assert.equal((await put(replacement.basisCid, null, publish, 'http://localhost:3000')).status, 403);
  assert.equal((await put(unapproved.basisCid, null)).status, 404);
  assert.equal((await put(denied.basisCid, null)).status, 451);
  assert.equal((await put(incomplete.basisCid, null)).status, 503);
  assert.deepEqual(await active(), { basisCid: initial.basisCid, revision: null });

  const scenario = await createScenario(sdk(write));
  const oldPage = await sdk(read)(child).fetchPage({ $pageSize: 1, $orderBy: { id: 'asc' } });
  assert.ok(oldPage.nextPageToken);
  const snapshotOptions = { $snapshot: true, $pageSize: 1, $orderBy: { id: 'asc' } } as const;
  const pinned = await sdk(read)(child).fetchPage(snapshotOptions);
  assert.deepEqual(pinned.data.map(row => row.$primaryKey), ['common']);
  const cursor = pinned.nextPageToken!;
  assert.match(cursor, /^ys1\./);
  const storedPage = [...b2.objects.entries()].find(([key]) => key.includes('/foundry-temporary-object-sets/pages/'));
  assert.ok(storedPage);
  assert.match(new TextDecoder().decode(storedPage[1]), /^[\w-]+\.\.[\w-]+\.[\w-]+\.[\w-]+$/);
  const next = { ...snapshotOptions, $nextPageToken: cursor };
  await assert.rejects(sdk(delegated)(child).fetchPage(next), { errorName: 'InvalidPageToken' });
  await assert.rejects(sdk(read)(child).fetchPage({ ...next, $select: ['label'] }), { errorName: 'InvalidPageToken' });
  const tamperedCursor = cursor.slice(0, -1) + (cursor.endsWith('a') ? 'b' : 'a');
  await assert.rejects(sdk(read)(child).fetchPage({ ...next, $nextPageToken: tamperedCursor }), { errorName: 'InvalidPageToken' });
  const platform = createPlatformClient('https://yataverse.com', async () => read, undefined, fetcher);
  const countOptions = { aggregation: [{ type: 'count' as const, name: 'matched' }], groupBy: [] };
  const countLabel = (label: string) => aggregateObjects(platform, ontology, 'Child', {
    ...countOptions, where: { type: 'eq', field: 'label', value: label },
  });
  assert.deepEqual((await countLabel('old')).data[0].metrics, [{ name: 'matched', value: 1 }]);
  const scenarioAggregate = (credential: string) => fetcher(
    `https://yataverse.com/api/v2/ontologies/${ontology}/objects/Child/aggregate?scenarioRid=${scenario.getScenarioReference()}`, {
      method: 'POST', headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...countOptions, where: { type: 'eq', field: 'label', value: 'scenario edit' } }),
    });
  assert.deepEqual((await (await scenarioAggregate(write)).json()).data[0].metrics, [{ name: 'matched', value: 0 }]);
  const getOptions = { pageSize: 1, orderBy: 'properties.id:asc', select: ['label'], excludeRid: true, snapshot: true };
  const getObjects = (query, client = platform) => listObjects(client, ontology, 'Child', query);
  const getLinks = (query, client = platform) => listLinkedObjects(client, ontology, 'Parent', 'archived', 'children', query);
  const [getFirst, linkFirst] = await Promise.all([getObjects(getOptions), getLinks(getOptions)]);
  for (const page of [getFirst, linkFirst]) {
    assert.deepEqual(page.data.map(row => [row.__primaryKey, row.label, row.id, row.__rid]), [['common', 'unchanged', 'common', undefined]]);
    assert.equal(page.totalCount, '2');
    assert.match(page.nextPageToken!, /^ys1\./);
  }
  const getNext = { ...getOptions, pageToken: getFirst.nextPageToken };
  const linkNext = { ...getOptions, pageToken: linkFirst.nextPageToken };
  const delegatedPlatform = createPlatformClient('https://yataverse.com', async () => delegated, undefined, fetcher);
  await assert.rejects(getObjects(getNext, delegatedPlatform), { errorName: 'InvalidPageToken' });
  await assert.rejects(getLinks({ ...linkNext, select: ['id'] }), { errorName: 'InvalidPageToken' });
  const liveOptions = { ...getOptions, snapshot: false };
  const getStableLinks = (query, client = platform) => listLinkedObjects(client, ontology, 'Parent', 'stable', 'children', query);
  const [liveFirst, liveLinkFirst, deletedSourceFirst] = await Promise.all([
    getObjects(liveOptions), getStableLinks({ ...liveOptions, snapshot: undefined }), getLinks(liveOptions),
  ]);
  for (const response of [liveFirst, liveLinkFirst, deletedSourceFirst]) {
    assert.deepEqual(response.data.map(row => row.label), ['unchanged']);
    assert.equal(response.totalCount, '2');
    assert.match(response.nextPageToken!, /^y1\./);
  }
  const nextLive = { ...liveOptions, pageToken: liveFirst.nextPageToken };
  const nextLiveLink = { ...liveOptions, snapshot: undefined, pageToken: liveLinkFirst.nextPageToken };
  const otherClientToken = await issue('reader', 'other-client', readScope);
  const otherClient = createPlatformClient('https://yataverse.com', async () => otherClientToken, undefined, fetcher);
  const setOptions = {
    objectSet: { type: 'base' as const, objectType: child.apiName }, select: ['label'], selectV2: [],
    orderBy: { fields: [{ field: 'id', direction: 'asc' }] }, pageSize: 1, excludeRid: true,
  };
  const load = [
    (body, client = platform) => OntologyObjectSets.load(client, ontology, body),
    (body, client = platform) => OntologyObjectSets.loadMultipleObjectTypes(client, ontology, body, { preview: true }),
    (body, client = platform) => OntologyObjectSets.loadObjectsOrInterfaces(client, ontology, body, { preview: true }),
  ];
  const liveSetPages = await Promise.all(load.map(loadPage => loadPage({ ...setOptions, snapshot: false })));
  const pinnedSetPages = await Promise.all(load.map(loadPage => loadPage({ ...setOptions, snapshot: true })));
  const liveSetOptions = liveSetPages.map(response => ({ ...setOptions, pageToken: response.nextPageToken }));
  const pinnedSetOptions = pinnedSetPages.map(response => ({ ...setOptions, snapshot: true, pageToken: response.nextPageToken }));
  for (const response of [...liveSetPages, ...pinnedSetPages]) {
    assert.deepEqual(response.data.map(row => row.label), ['unchanged']);
    assert.equal(response.totalCount, '2');
    assert.ok(response.nextPageToken);
  }
  await assert.rejects(load[0](liveSetOptions[0], otherClient), { errorName: 'InvalidPageToken' });
  await assert.rejects(load[1](liveSetOptions[0]), { errorName: 'InvalidPageToken' });
  await assert.rejects(load[2]({ ...liveSetOptions[2], select: ['id'] }), { errorName: 'InvalidPageToken' });
  const legacyPath = JSON.stringify([`/api/v2/ontologies/${ontology}/objectSets/loadObjects`, null, initial.basisCid, undefined, undefined]);
  const legacySetContext = [legacyPath, setOptions.objectSet, setOptions.orderBy, setOptions.select, setOptions.pageSize, 'yataverse'];
  const legacySetToken = page(['common', 'old'], 1, undefined, legacySetContext).nextPageToken;
  assert.ok(legacySetToken);
  assert.deepEqual((await load[0]({ ...setOptions, pageToken: legacySetToken })).data.map(row => row.label), ['old']);
  await assert.rejects(getObjects(nextLive, delegatedPlatform), { errorName: 'InvalidPageToken' });
  await assert.rejects(getStableLinks(nextLiveLink, otherClient), { errorName: 'InvalidPageToken' });
  await assert.rejects(getObjects({ ...nextLive, excludeRid: false }), { errorName: 'InvalidPageToken' });
  await assert.rejects(getStableLinks({ ...nextLiveLink, pageSize: 2 }), { errorName: 'InvalidPageToken' });
  const legacyContext = [`/api/v2/ontologies/${ontology}/objects/Parent/stable/links/children`,
    initial.basisCid, undefined, null, undefined, ['label'], { fields: [{ field: 'id', direction: 'asc' }] }, true, '1'];
  const legacyToken = page(['common', 'old'], 1, undefined, legacyContext).nextPageToken;
  assert.ok(legacyToken);
  assert.deepEqual((await getStableLinks({ ...liveOptions, pageToken: legacyToken })).data.map(row => row.label), ['old']);
  const runSearch = (body: Parameters<typeof searchObjects>[3], client = platform) =>
    searchObjects(client, ontology, 'Child', body, { executeInMemoryOnly: true });
  const searchOptions: Parameters<typeof searchObjects>[3] = {
    where: { type: 'not', value: { type: 'eq', field: 'label', value: 'excluded' } },
    orderBy: { orderType: 'fields', fields: [{ field: 'id', direction: 'ASC' }] },
    select: [], selectV2: [{ type: 'property', apiName: 'label' }],
    excludeRid: true, pageSize: 1, snapshot: true,
  };
  const [searchFirst, liveSearchFirst] = await Promise.all([
    runSearch(searchOptions), runSearch({ ...searchOptions, snapshot: false }),
  ]);
  for (const page of [searchFirst, liveSearchFirst]) {
    assert.deepEqual(page.data.map(row => [row.__primaryKey, row.label, row.__rid]), [['common', 'unchanged', undefined]]);
    assert.equal(page.totalCount, '2');
    assert.ok(page.nextPageToken);
  }
  assert.match(searchFirst.nextPageToken!, /^ys1\./);
  const nextSearch = { ...searchOptions, pageToken: searchFirst.nextPageToken };
  const nextLiveSearch = { ...searchOptions, snapshot: false, pageToken: liveSearchFirst.nextPageToken };
  await assert.rejects(runSearch(nextSearch, delegatedPlatform), { errorName: 'InvalidPageToken' });
  await assert.rejects(runSearch({ ...nextSearch, excludeRid: false }), { errorName: 'InvalidPageToken' });
  const scenarioOptions = { $snapshot: true, $pageSize: 1, $orderBy: { id: 'desc' } } as const;
  const scenarioFirst = await scenario(child).fetchPage(scenarioOptions);
  assert.equal(scenarioFirst.data[0].label, 'old');
  const scenarioLink = new URL(`https://yataverse.com/api/v2/ontologies/${ontology}/objects/Parent/stable/links/children`);
  scenarioLink.search = new URLSearchParams({
    scenarioRid: scenario.getScenarioReference(), orderBy: 'id:desc', pageSize: '1',
  }).toString();
  const getLiveScenario = async () => {
    const response = await fetcher(scenarioLink, { headers: { authorization: `Bearer ${write}` } });
    assert.equal(response.status, 200);
    return response.json();
  };
  const scenarioLiveFirst = await getLiveScenario();
  assert.equal(scenarioLiveFirst.data[0].label, 'old');
  assert.match(scenarioLiveFirst.nextPageToken, /^y1\./);
  await scenario(edit).applyAction({ object: 'common', label: 'scenario edit' });
  assert.deepEqual((await (await scenarioAggregate(write)).json()).data[0].metrics, [{ name: 'matched', value: 1 }]);
  assert.equal((await scenarioAggregate(read)).status, 404);
  scenarioLink.searchParams.set('pageToken', scenarioLiveFirst.nextPageToken);
  assert.equal((await getLiveScenario()).data[0].label, 'scenario edit');
  const scenarioNext = { ...scenarioOptions, $nextPageToken: scenarioFirst.nextPageToken! };
  assert.equal((await scenario(child).fetchPage(scenarioNext)).data[0].label, 'unchanged');
  assert.equal((await scenario(child).fetchOne('common')).label, 'scenario edit');
  await assert.rejects(sdk(write)(child).fetchPage(scenarioNext), { errorName: 'InvalidPageToken' });
  const listeners = sdk(read, (await mf.ready).origin);
  const objectReady = Promise.withResolvers<void>();
  const linkReady = Promise.withResolvers<void>();
  const objectChanged = Promise.withResolvers<void>();
  const linkChanged = Promise.withResolvers<void>();
  const objects: Array<[string, unknown]> = [];
  const links: Array<[string, unknown]> = [];
  let objectOpen = false;
  let linkOpen = false;
  const objectWatch = listeners(child).subscribe({
    onSuccessfulSubscription() { objectOpen = true; objectReady.resolve(); },
    onChange(event) { if (objects.push([event.state, event.object.$primaryKey]) === 2) objectChanged.resolve(); },
    onError(error) { (objectOpen ? objectChanged : objectReady).reject(error); },
  });
  const linkWatch = listeners(__EXPERIMENTAL__NOT_SUPPORTED_YET__linkSubscriptions).subscribeToLinks(parent, {
    links: ['children'], objects: ['p'], listener: {
      onSuccessfulSubscription() { linkOpen = true; linkReady.resolve(); },
      onChange(event) { if (links.push([event.state, event.target.$primaryKey]) === 2) linkChanged.resolve(); },
      onError({ error }) { (linkOpen ? linkChanged : linkReady).reject(error); },
    },
  });
  let publication;
  try {
    await Promise.all([objectReady.promise, linkReady.promise]);
    const attempts = await Promise.all([put(replacement.basisCid, null), put(replacement.basisCid, null)]);
    assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
    publication = await attempts.find(r => r.ok)!.json();
    await Promise.all([objectChanged.promise, linkChanged.promise]);
    assert.deepEqual(objects, [['REMOVED', 'old'], ['ADDED_OR_UPDATED', 'new']]);
    assert.deepEqual(links, [['REMOVED', 'old'], ['ADDED', 'new']]);
    assert.deepEqual(await put(replacement.basisCid, publication.revision).then(r => r.json()), publication);
    assert.equal(publication.basisCid, replacement.basisCid);
    assert.equal(objects.length, 2);
    assert.equal(links.length, 2);
  } finally {
    await objectWatch.unsubscribe();
    await linkWatch.unsubscribe();
  }
  assert.equal((await sdk(read)(child).fetchOne('new')).label, 'new');
  assert.deepEqual((await countLabel('old')).data[0].metrics, [{ name: 'matched', value: 0 }]);
  assert.deepEqual((await countLabel('new')).data[0].metrics, [{ name: 'matched', value: 1 }]);
  for (const page of await Promise.all([getObjects(getNext), getLinks(linkNext)])) {
    assert.deepEqual(page.data.map(row => [row.__primaryKey, row.label, row.id, row.__rid]), [['old', 'old', 'old', undefined]]);
    assert.equal(page.totalCount, '2');
    assert.equal(page.nextPageToken, undefined);
  }
  assert.deepEqual((await getObjects({ ...getOptions, snapshot: false, pageSize: 2 })).data.map(row => row.label), ['unchanged', 'new']);
  for (const response of await Promise.all([getObjects(nextLive), getStableLinks(nextLiveLink)])) {
    assert.deepEqual(response.data.map(row => row.label), ['new']);
    assert.equal(response.nextPageToken, undefined);
  }
  await assert.rejects(getLinks({ ...liveOptions, pageToken: deletedSourceFirst.nextPageToken }),
    { statusCode: 404, errorName: 'ObjectNotFound' });
  await assert.rejects(getStableLinks({ ...liveOptions, pageToken: legacyToken }), { errorName: 'InvalidPageToken' });
  const [searchNext, liveSearchNext] = await Promise.all([runSearch(nextSearch), runSearch(nextLiveSearch)]);
  assert.deepEqual(searchNext.data.map(row => row.label), ['old']);
  assert.deepEqual(liveSearchNext.data.map(row => row.label), ['new']);
  assert.equal(searchNext.nextPageToken, undefined);
  assert.equal(liveSearchNext.nextPageToken, undefined);
  const revisions = await mf.getDurableObjectNamespace('FOUNDRY_SCENARIO_REVISIONS');
  const coordinator = revisions.get(revisions.idFromName(`main:${ontology}`));
  const mainState = await coordinator.getMainState();
  assert.equal(mainState.revision, null);
  assert.equal(await coordinator.compareAndSet(null, { revision: randomUUID(), envelope: 'stale', expiresAt: null }), 'conflict');
  assert.deepEqual((await sdk(read)(child).fetchPage({
    $pageSize: 1, $orderBy: { id: 'asc' }, $nextPageToken: oldPage.nextPageToken,
  })).data.map(row => row.label), ['new']);
  for (const [i, loadPage] of load.entries()) {
    assert.deepEqual((await loadPage(liveSetOptions[i])).data.map(row => row.label), ['new']);
    assert.deepEqual((await loadPage(pinnedSetOptions[i])).data.map(row => row.label), ['old']);
  }
  await assert.rejects(load[0]({ ...setOptions, pageToken: legacySetToken }), { errorName: 'InvalidPageToken' });
  assert.deepEqual((await sdk(read)(child).fetchPage(next)).data.map(row => row.label), ['old']);
  const deniesOld = await start({ ...config, FOUNDRY_SNAPSHOT_CID: replacement.basisCid,
    FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS: initial.basisCid, READ_DENY_CIDS: initial.blockCids.facts }, b2);
  t.after(() => deniesOld.mf.dispose());
  const blockedSdk = createClient('https://yataverse.com', ontology, async () => read, undefined,
    (input, init) => deniesOld.mf.dispatchFetch(input, init));
  assert.equal((await blockedSdk(child).fetchOne('new')).label, 'new');
  await assert.rejects(blockedSdk(child).fetchPage(next), error => error.statusCode === 451);
  const blockedPlatform = createPlatformClient('https://yataverse.com', async () => read, undefined,
    (input, init) => deniesOld.mf.dispatchFetch(input, init));
  await assert.rejects(getLinks(linkNext, blockedPlatform), { statusCode: 451 });
  assert.deepEqual((await getStableLinks(nextLiveLink, blockedPlatform)).data.map(row => row.label), ['new']);
  assert.deepEqual((await load[1](liveSetOptions[1], blockedPlatform)).data.map(row => row.label), ['new']);
  await assert.rejects(load[1](pinnedSetOptions[1], blockedPlatform), { statusCode: 451 });
  await assert.rejects(runSearch(nextSearch, blockedPlatform), { statusCode: 451 });
  assert.deepEqual((await runSearch(nextLiveSearch, blockedPlatform)).data.map(row => row.label), ['new']);
  assert.equal((await scenario(child).fetchOne('old')).label, 'old');
  await scenario.EXPERIMENTAL_DO_NOT_USE_rebase();
  assert.equal((await scenario(child).fetchOne('new')).label, 'new');
  const sql = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: ontology, query: "SELECT label FROM Child WHERE id = 'new'",
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await sql.arrayBuffer())).rows, [{ label: 'new' }]);
  const ancestry = await fetcher(`https://yataverse.com/api/v2/ontologies/${ontology}/objects/OntologySnapshot/${replacement.basisCid}/links/parentSnapshot`,
    { headers: { authorization: `Bearer ${read}` } });
  assert.equal(ancestry.status, 200);
  assert.deepEqual((await ancestry.json()).data.map(row => row.basisCid), [initial.basisCid]);
  await sdk(write)(edit).applyAction({ object: 'common', label: 'retained' });
  assert.equal(await coordinator.compareAndSetPublication(publication.revision, null, {
    basisCid: initial.basisCid, revision: randomUUID(),
  }), 'conflict');
  assert.equal((await put(incompatible.basisCid, publication.revision)).status, 409);
  assert.deepEqual(await active(), publication);

  await mf.dispose();
  ({ mf } = await start(config, b2, dir));
  assert.deepEqual(await active(), publication);
  assert.equal((await sdk(read)(child).fetchOne('common')).label, 'retained');
  assert.deepEqual((await sdk(read)(child).fetchPage(next)).data.map(row => row.label), ['old']);
  assert.equal((await getLinks(linkNext)).data[0].label, 'old');
  assert.equal((await getStableLinks(nextLiveLink)).data[0].label, 'new');
  assert.equal((await load[2](liveSetOptions[2])).data[0].label, 'new');
  assert.equal((await runSearch(nextSearch)).data[0].label, 'old');
  b2.objects.delete(storedPage[0]);
  await assert.rejects(sdk(read)(child).fetchPage(next), { errorName: 'ConsistentSnapshotError' });

  await mf.dispose();
  ({ mf } = await start({ ...config, FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS: '' }, b2, dir));
  const revoked = await fetcher(endpoint, { headers: { authorization: `Bearer ${read}` } });
  assert.equal(revoked.status, 503);
  assert.equal((await revoked.json()).errorName, 'OntologyPublicationUnavailable');
  const recovery = await put(initial.basisCid, publication.revision);
  assert.equal(recovery.status, 200);
  assert.equal((await recovery.json()).basisCid, initial.basisCid);
  assert.equal((await sdk(read)(child).fetchOne('old')).label, 'old');
  assert.equal((await sdk(read)(child).fetchOne('common')).label, 'retained');
});

test('official SDK uploads private attachments through Worker Actions and reopens them after restart', async (t) => {
  const output = fileURLToPath(new URL('../../.agent-output/', import.meta.url));
  await mkdir(output, { recursive: true });
  const directory = await mkdtemp(join(output, 'attachment-upload-workerd-'));
  const ontology = 'ri.ontology.main.ontology.8f6154b4-9b65-42d7-a0f0-ef0402f63960';
  const item = { type: 'object', apiName: 'Report' } as const;
  const add = { type: 'action', apiName: 'add-report' } as const;
  const merge = { type: 'action', apiName: 'merge-reports' } as const;
  const snapshot = buildOntologySnapshot({
    id: 'attachment-upload',
    objectTypes: [{
      id: item.apiName, key: ['id'], attributes: { id: 'string', document: 'attachment', files: 'array<attachment>' },
    }],
    connectors: [{ id: 'reports', objectType: item.apiName }],
    facts: [{ connectorId: 'reports', id: 'baseline', document: null, files: [] }],
    actionTypes: {
      [add.apiName]: {
        apiName: add.apiName, displayName: 'Add report', criteria: [], parameterOrdering: ['id', 'document', 'files'],
        parameters: {
          id: { dataType: { type: 'string' }, required: true },
          document: { dataType: { type: 'attachment' }, required: true },
          files: { dataType: { type: 'array', subType: { type: 'attachment' } }, required: false },
        },
        rules: [{ type: 'addObject', objectType: item.apiName, propertyValues: {
          id: { type: 'parameterId', parameterId: 'id' }, document: { type: 'parameterId', parameterId: 'document' },
          files: { type: 'parameterId', parameterId: 'files' },
        } }],
      },
      [merge.apiName]: {
        apiName: merge.apiName, displayName: 'Merge reports', criteria: [], parameterOrdering: ['scenario'],
        parameters: { scenario: { dataType: { type: 'scenarioReference' }, required: true } },
        rules: [{ type: 'applyScenario', scenarioParameter: 'scenario', objectTypes: [item.apiName] }],
      },
    },
  });
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (subject, clientId, scope) => new SignJWT({ scope, client_id: clientId })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'private-attachment' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com').setSubject(subject)
    .setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const readScope = 'api:ontologies-read';
  const writeScope = 'api:ontologies-write';
  const reader = await issue('reader', 'reader', readScope);
  const writer = await issue('writer', 'writer', `${readScope} ${writeScope}`);
  const writerUpload = await issue('writer', 'writer', writeScope);
  const scenarioWriter = await issue('writer', 'scenario-client', `${readScope} ${writeScope}`);
  const config = {
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'private-attachment' }] }),
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_MAIN_WRITER_CLIENT_ID: 'writer',
    FOUNDRY_MAIN_WRITE_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_ATTACHMENT_KEY: randomBytes(32).toString('base64url'),
  };
  let { mf } = await start(config, b2, directory);
  t.after(async () => { await mf.dispose(); await rm(directory, { recursive: true, force: true }); });
  const base = 'https://yataverse.com';
  const attachments = '/api/v2/ontologies/attachments/';
  const action = `/api/v2/ontologies/${ontology}/actions/${add.apiName}`;
  const raw = (path, credential, init = {}) => mf.dispatchFetch(base + path, {
    ...init, headers: { authorization: `Bearer ${credential}`, ...init.headers },
  });
  const upload = (credential, filename, bytes, headers = {}) => raw(attachments + 'upload?filename=' + encodeURIComponent(filename),
    credential, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...headers }, body: bytes });
  const bytes = Uint8Array.of(0, 128, 255);
  assert.equal((await upload(reader, 'denied.bin', bytes)).status, 403);
  assert.equal((await upload(writerUpload, 'forbidden.bin', bytes, { origin: 'http://localhost:3000' })).status, 403);
  assert.equal((await upload(writerUpload, '../bad.bin', bytes)).status, 400);
  const pending = await upload(writerUpload, 'pending.bin', bytes);
  assert.equal(pending.status, 200);
  const pendingRid = (await pending.json()).rid;
  assert.equal((await raw(attachments + pendingRid, reader)).status, 404);
  assert.equal((await raw(attachments + pendingRid, scenarioWriter)).status, 404);
  assert.deepEqual(new Uint8Array(await (await raw(attachments + pendingRid + '/content', writer)).arrayBuffer()), bytes);

  const requests: string[] = [];
  const sdk = (credential: string) => createClient(base, ontology, async () => credential, undefined, (input, init) => {
    requests.push(new URL(input instanceof Request ? input.url : input).pathname);
    return mf.dispatchFetch(input, init);
  });
  const large = new Uint8Array(8 * 1024 * 1024 + 33);
  large.set(bytes);
  large.set(bytes, large.length - bytes.length);
  await sdk(writer)(add).applyAction({
    id: 'uploaded', document: createAttachmentUpload(new Blob([large], { type: 'application/pdf' }), '報告.pdf'),
    files: [createAttachmentUpload(new Blob([]), 'empty.bin')],
  });
  assert.deepEqual(requests.filter(path => path === attachments + 'upload' || path === action + '/apply').sort(),
    [attachments + 'upload', attachments + 'upload', action + '/apply'].sort());
  const report = await sdk(reader)(item).fetchOne('uploaded');
  assert.equal((await report.document.fetchMetadata()).filename, '報告.pdf');
  const largeResponse = await report.document.fetchContents();
  assert.deepEqual(new Uint8Array(await largeResponse.arrayBuffer()), large);
  assert.equal((await (await report.files[0].fetchContents()).arrayBuffer()).byteLength, 0);
  assert.ok([...b2.objects.keys()].some(key => key.endsWith('/1') && key.includes('foundry-private-attachments')));
  for (const [key, stored] of b2.objects) {
    if (key.includes('foundry-private-attachments')) assert.ok(!Buffer.from(stored).includes(Buffer.from('報告.pdf')));
  }

  const rawAction = (path, body, credential = writer) => raw(path, credential, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const missing = 'ri.attachments.main.attachment.upload-' + randomUUID();
  const rejected = await rawAction(action + '/applyBatch', { requests: [
    { parameters: { id: 'aborted', document: pendingRid } }, { parameters: { id: 'missing', document: missing } },
  ] });
  assert.equal(rejected.status, 400);
  assert.deepEqual((await sdk(reader)(item).where({ id: 'aborted' }).fetchPage()).data, []);
  const wrongClient = await rawAction(action + '/apply?scenarioRid=' + (await createScenario(sdk(scenarioWriter))).getScenarioReference(),
    { parameters: { id: 'forbidden', document: pendingRid } }, scenarioWriter);
  assert.equal((await wrongClient.json()).validation.result, 'INVALID');

  const scenario = await createScenario(sdk(scenarioWriter));
  await scenario(add).applyAction({ id: 'scenario-only', document: createAttachmentUpload(new Blob([bytes]), 'scenario.bin') });
  const scenarioItem = await scenario(item).fetchOne('scenario-only');
  const scenarioAttachment = (await scenarioItem.document.fetchMetadata()).rid;
  assert.equal((await raw(attachments + scenarioAttachment, reader)).status, 404);
  await assert.rejects(withScenario(sdk(reader), scenario.getScenarioReference())(item).fetchOne('scenario-only'), { statusCode: 404 });
  await sdk(writer)(merge).applyAction({ scenario: scenario.getScenarioReference() });
  assert.deepEqual(new Uint8Array(await (await raw(attachments + scenarioAttachment + '/content', reader)).arrayBuffer()), bytes);

  await mf.dispose();
  ({ mf } = await start(config, b2, directory));
  const persisted = await sdk(reader)(item).fetchOne('uploaded');
  assert.equal((await persisted.document.fetchMetadata()).filename, '報告.pdf');
  assert.deepEqual(new Uint8Array(await (await persisted.document.fetchContents()).arrayBuffer()), large);
  assert.equal((await raw(attachments + scenarioAttachment, reader)).status, 200);
});

test('official SDK reads single and multiple CAR attachments through the Worker', async (t) => {
  const ontology = 'ri.ontology.main.ontology.4355861a-8d09-4878-9292-8c32fdb4f552';
  const item = { type: 'object', apiName: 'Report' } as const;
  const rid = (name: string) => 'ri.attachments.main.attachment.' + name;
  const refs = ['primary', 'supplement', 'unreferenced'].map(name => ({ rid: rid(name) }));
  const [primary, supplement, unreferenced] = refs;
  const records = refs.map(({ rid }, i) => ({
    rid, filename: ['報告.bin', 'supplement.bin', 'unreferenced.bin'][i],
    mediaType: 'application/octet-stream', bytes: i === 1 ? new Uint8Array() : Uint8Array.of(0, 255, i),
  }));
  const key = 'report/2026';
  const input = {
    id: 'attachment-workerd',
    objectTypes: [{
      id: item.apiName, key: ['id'],
      attributes: { id: 'string', label: 'string', document: 'attachment', appendices: 'array<attachment>' },
    }],
    connectors: [{ id: 'reports', objectType: item.apiName }],
    facts: [
      { connectorId: 'reports', id: key, label: 'Main', document: primary, appendices: [supplement, primary] },
      { connectorId: 'reports', id: 'other', label: 'Other', document: null, appendices: [] },
    ],
    branches: { lab: { modifies: [{ objectType: item.apiName, primaryKey: key, properties: { document: supplement } }] } },
    attachments: records,
  };
  const snapshot = buildOntologySnapshot(input);
  assert.deepEqual(verifyOntologySnapshot(snapshot.carBytes).attachments?.get(primary.rid), records[0]);
  assert.equal(buildOntologySnapshot({ ...input, attachments: [...records].reverse() }).basisCid, snapshot.basisCid);
  assert.equal(buildOntologySnapshot({ ...input, attachments: records.map(({ bytes, ...record }) => ({
    ...record, contentBase64: Buffer.from(bytes).toString('base64'),
  })) }).basisCid, snapshot.basisCid);
  assert.throws(() => buildOntologySnapshot({ ...input, attachments: [{ ...records[0], bytes: undefined, contentBase64: 'not base64' }] }),
    { code: 'invalid-attachment-content' });
  assert.throws(() => buildOntologySnapshot({ ...input, attachments: records.slice(1) }), { code: 'invalid-attachment-reference' });
  assert.throws(() => buildOntologySnapshot({ ...input, attachments: [...records, records[0]] }), { code: 'invalid-attachment' });
  assert.throws(() => buildOntologySnapshot({ ...input, attachments: [{ ...records[0], rid: { toString: null } }] }),
    { code: 'invalid-attachment' });
  const noAttachmentBlock = new Map(snapshot.blocks);
  noAttachmentBlock.delete(snapshot.blockCids.attachments);
  assert.throws(() => verifyOntologySnapshot(noAttachmentBlock, { rootCid: snapshot.basisCid }), { code: 'closure-incomplete' });

  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (scope: string, subject: string) => new SignJWT({ scope })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'attachments' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const read = await issue('api:ontologies-read', 'owner');
  const write = await issue('api:ontologies-read api:ontologies-write', 'owner');
  const other = await issue('api:ontologies-read', 'other');
  const noRead = await issue('api:ontologies-write', 'owner');
  const config = {
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'attachments' }] }),
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
  };
  const { mf } = await start(config, b2);
  t.after(() => mf.dispose());
  const host = 'https://yataverse.com';
  const dispatch = (input, init) => mf.dispatchFetch(input, init);
  const sdk = (token: string, branch?: string) => createClient(host, ontology, async () => token,
    { UNSTABLE_DO_NOT_USE_BRANCH: branch }, dispatch);
  const doc = await sdk(read)(item).fetchOne(key);
  assert.equal(doc.label, 'Main');
  assert.equal(doc.document.rid, primary.rid);
  assert.deepEqual(await doc.document.fetchMetadata(), {
    rid: primary.rid, filename: records[0].filename, mediaType: records[0].mediaType, sizeBytes: 3,
  });
  const content = await doc.document.fetchContents();
  assert.equal(content.headers.get('content-type'), records[0].mediaType);
  assert.equal(content.headers.get('content-disposition'), 'attachment');
  assert.deepEqual(new Uint8Array(await content.arrayBuffer()), records[0].bytes);
  const page = await sdk(read)(item).fetchPage({ $select: ['appendices'] });
  const appendices = page.data.find(entry => entry.$primaryKey === key).appendices;
  assert.deepEqual(appendices.map(entry => entry.rid), [supplement.rid, primary.rid]);
  assert.equal((await appendices[0].fetchMetadata()).sizeBytes, 0);
  assert.equal((await (await appendices[0].fetchContents()).arrayBuffer()).byteLength, 0);

  const api = host + '/api/v2/ontologies/';
  const property = (id: string, name: string) => api + ontology + '/objects/Report/' + encodeURIComponent(id) + '/attachments/' + name;
  const get = (url: string, token = read) => dispatch(url, { headers: { authorization: 'Bearer ' + token } });
  assert.deepEqual(await (await get(property(key, 'appendices'))).json(), {
    type: 'multiple',
    data: [records[1], records[0]].map(({ bytes, ...value }) => ({ ...value, sizeBytes: String(bytes.length) })),
  });
  const one = await get(property(key, 'document'));
  assert.equal((await one.json()).sizeBytes, '3');
  assert.deepEqual(new Uint8Array(await get(property(key, 'document') + '/content').then(r => r.arrayBuffer())), records[0].bytes);
  assert.equal((await get(property(key, 'document') + '?branch=lab').then(r => r.json())).rid, supplement.rid);
  assert.deepEqual(new Uint8Array(await get(property(key, 'appendices') + '/' + primary.rid + '/content').then(r => r.arrayBuffer())), records[0].bytes);
  assert.equal((await get(property(key, 'document') + '/' + supplement.rid + '/content')).status, 404);
  assert.equal((await get(property('missing', 'document'))).status, 404);
  assert.equal((await get(property('other', 'document'))).status, 404);
  assert.equal((await get(api + 'attachments/' + unreferenced.rid)).status, 404);
  assert.equal((await get(api + 'attachments/' + primary.rid, noRead)).status, 403);
  assert.equal((await dispatch(api + 'attachments/' + primary.rid)).status, 401);
  const scenario = await createScenario(sdk(write, 'lab'));
  const scenarioProperty = property(key, 'document') + '?scenarioRid=' + scenario.getScenarioReference();
  assert.equal((await get(scenarioProperty).then(r => r.json())).rid, supplement.rid);
  assert.equal((await get(scenarioProperty, other)).status, 404);

  const denied = await start({ ...config, READ_DENY_CIDS: snapshot.blockCids.attachments }, b2);
  t.after(() => denied.mf.dispose());
  const deniedContent = await denied.mf.dispatchFetch(api + 'attachments/' + primary.rid + '/content', {
    headers: { authorization: 'Bearer ' + read },
  });
  assert.equal(deniedContent.status, 451);
});

test('official SDK reads media references from verified Worker CARs', async (t) => {
  const ontology = 'ri.ontology.main.ontology.4355861a-8d09-4878-9292-8c32fdb4f552';
  const type = { type: 'object', apiName: 'Report' } as const;
  const mediaSetRid = 'ri.mio.main.media-set.reports';
  const mediaSetViewRid = 'ri.mio.main.view.public';
  const key = 'report/2026';
  const items = ['main', 'lab'].map((name, i) => ({
    mediaSetRid, mediaSetViewRids: [mediaSetViewRid], mediaItemRid: 'ri.mio.main.media-item.' + name,
    ...(name === 'lab' ? {
      mediaType: 'image/gif', path: 'lab.gif',
      metadata: { type: 'imagery', format: 'GIF', dimensions: { width: 1, height: 1 } },
      bytes: Uint8Array.from(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')),
    } : { mediaType: 'application/octet-stream', path: name + '.bin', bytes: Uint8Array.of(0, 255, i) }),
  }));
  const [main, lab] = items;
  const reference = ({ mediaItemRid, mediaType }: typeof main) => ({
    mimeType: mediaType, reference: {
      type: 'mediaSetViewItem', mediaSetViewItem: { mediaSetRid, mediaSetViewRid, mediaItemRid },
    },
  });
  const input = {
    id: 'media-workerd',
    objectTypes: [{ id: type.apiName, key: ['id'], attributes: { id: 'string', label: 'string', media: 'mediaReference' } }],
    connectors: [{ id: 'reports', objectType: type.apiName }],
    facts: [{ connectorId: 'reports', id: key, label: 'Report', media: reference(main) },
      { connectorId: 'reports', id: 'other', label: 'Other', media: null }],
    branches: { lab: { modifies: [{ objectType: type.apiName, primaryKey: key, properties: { media: reference(lab) } }] } },
    mediaItems: items,
  };
  const snapshot = buildOntologySnapshot(input);
  assert.deepEqual([...verifyOntologySnapshot(snapshot.carBytes).mediaItems.values()], [lab, main]);
  assert.equal(buildOntologySnapshot({ ...input, mediaItems: items.map(({ bytes, ...item }) => ({
    ...item, contentBase64: Buffer.from(bytes).toString('base64'),
  })) }).basisCid, snapshot.basisCid);
  const blocks = new Map(snapshot.blocks);
  blocks.delete(snapshot.blockCids.mediaItems);
  assert.throws(() => verifyOntologySnapshot(blocks, { rootCid: snapshot.basisCid }), { code: 'closure-incomplete' });
  assert.throws(() => buildOntologySnapshot({
    ...input, mediaItems: [{ ...main, mediaSetViewRids: ['ri.mio.main.view.elsewhere'] }, lab],
  }), { code: 'invalid-media-reference' });
  const tokenReference = reference(main);
  Object.assign(tokenReference.reference.mediaSetViewItem, { token: 'example-token' });
  assert.throws(() => buildOntologySnapshot({ ...input, facts: [{ ...input.facts[0], media: tokenReference }] }),
    { code: 'invalid-media-reference' });

  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (scope: string, subject = 'owner') => new SignJWT({ scope })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'media' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const [read, sets, both, write, outsider] = await Promise.all([
    issue('api:ontologies-read'), issue('api:mediasets-read'), issue('api:ontologies-read api:mediasets-read'),
    issue('api:ontologies-read api:ontologies-write'), issue('api:ontologies-read', 'outsider'),
  ]);
  const config = {
    FOUNDRY_ONTOLOGY_RID: ontology, FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'media' }] }),
    FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
  };
  const { mf } = await start(config, b2);
  t.after(() => mf.dispose());
  const host = 'https://yataverse.com';
  const dispatch = (url, init) => mf.dispatchFetch(url, init);
  const sdk = (token: string, branch?: string) => createClient(host, ontology, async () => token,
    { UNSTABLE_DO_NOT_USE_BRANCH: branch }, dispatch);
  const get = (path: string, token: string, headers = {}) => dispatch(host + path, {
    headers: { authorization: 'Bearer ' + token, ...headers },
  });
  const report = await sdk(both)(type).fetchOne(key);
  assert.deepEqual(report.media.getMediaReference(), reference(main));
  assert.deepEqual(await report.media.fetchMetadata(), { path: main.path, mediaType: main.mediaType, sizeBytes: 3 });
  const response = await report.media.fetchContents();
  assert.equal(response.headers.get('content-type'), main.mediaType);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), main.bytes);
  const full = { type: 'untyped', sizeBytes: 3, sizeBytesLong: '3' };
  assert.deepEqual(await report.media.fetchFullMetadata(), { itemMetadata: full });
  const page = await sdk(read)(type).fetchPage({ $select: ['media'] });
  assert.deepEqual(page.data.find(entry => entry.$primaryKey === key).media.getMediaReference(), reference(main));
  const labReport = await sdk(both, 'lab')(type).fetchOne(key);
  assert.equal((await labReport.media.fetchMetadata()).path, lab.path);
  assert.deepEqual(new Uint8Array(await labReport.media.fetchContents().then(r => r.arrayBuffer())), lab.bytes);
  assert.deepEqual(await labReport.media.fetchFullMetadata(), { itemMetadata: {
    ...lab.metadata, sizeBytes: lab.bytes.length, sizeBytesLong: String(lab.bytes.length),
  } });

  const property = (id = key, name = 'media') => `/api/v2/ontologies/${ontology}/objects/Report/${encodeURIComponent(id)}/media/${name}`;
  const propertyContent = property() + '/content?preview=true';
  const item = `/api/v2/mediasets/${mediaSetRid}/items/${main.mediaItemRid}`;
  assert.deepEqual(await get(item + '/metadata', sets).then(r => r.json()), full);
  assert.deepEqual(new Uint8Array(await get(item + '/content', sets).then(r => r.arrayBuffer())), main.bytes);
  assert.equal((await get(item + '/metadata', read)).status, 403);
  assert.equal((await get(item.replace(mediaSetRid, 'ri.mio.main.media-set.unknown') + '/metadata', sets)).status, 404);
  assert.equal((await dispatch(host + item + '/metadata')).status, 401);
  assert.equal((await get(propertyContent, sets)).status, 403);
  assert.equal((await get(property() + '/content', read)).status, 400);
  assert.equal((await get(property('other') + '/metadata?preview=true', read)).status, 404);
  assert.equal((await get(property(key, 'label') + '/metadata?preview=true', read)).status, 404);
  const preflight = await dispatch(host + propertyContent, { method: 'OPTIONS', headers: {
    origin: 'http://localhost:5173',
    'access-control-request-method': 'GET',
    'access-control-request-headers': 'authorization,range',
  } });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get('access-control-allow-headers'), /\brange\b/);
  const partial = await get(propertyContent, read, { range: 'bytes=1-2', origin: 'http://localhost:5173' });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), 'bytes 1-2/3');
  assert.match(partial.headers.get('access-control-expose-headers'), /Content-Range/);
  assert.deepEqual(new Uint8Array(await partial.arrayBuffer()), main.bytes.subarray(1));
  const unsatisfiable = await get(propertyContent, read, { range: 'bytes=3-' });
  assert.equal(unsatisfiable.status, 416);
  assert.equal(unsatisfiable.headers.get('content-range'), 'bytes */3');
  assert.equal((await get(propertyContent, read, { range: 'bytes=invalid' })).status, 200);

  const scenario = await createScenario(sdk(write, 'lab'));
  const scenarioMetadata = property() + '/metadata?preview=true&scenarioRid=' + scenario.getScenarioReference();
  assert.equal((await get(scenarioMetadata, read).then(r => r.json())).path, lab.path);
  assert.equal((await get(scenarioMetadata, outsider)).status, 404);

  const denied = await start({ ...config, READ_DENY_CIDS: snapshot.blockCids.mediaItems }, b2);
  t.after(() => denied.mf.dispose());
  for (const [path, token] of [[propertyContent, read], [item + '/metadata', sets]]) {
    const deniedRead = await denied.mf.dispatchFetch(host + path, { headers: { authorization: 'Bearer ' + token } });
    assert.equal(deniedRead.status, 451);
  }
  const withoutMedia = buildOntologySnapshot({ ...input, facts: input.facts.map(fact => ({ ...fact, media: null })),
    branches: {}, mediaItems: [] });
  for (const [cid, bytes] of withoutMedia.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const inactive = await start({ ...config, FOUNDRY_SNAPSHOT_CID: withoutMedia.basisCid }, b2);
  t.after(() => inactive.mf.dispose());
  const inactiveRead = await inactive.mf.dispatchFetch(host + item + '/metadata', {
    headers: { authorization: 'Bearer ' + sets },
  });
  assert.equal(inactiveRead.status, 404);
});

test('official SDK reads and streams time series across approved Worker CAR publications', async (t) => {
  const ontology = 'ri.ontology.main.ontology.4355861a-8d09-4878-9292-8c32fdb4f552';
  const type = { type: 'object', apiName: 'Instrument' } as const;
  const id = 'station/42';
  const day = 86_400_000;
  const stamp = (offset: number) => new Date(now + offset).toISOString();
  const points = [
    { time: stamp(-2 * day), value: 10 },
    { time: stamp(-day / 2), value: 20 },
    { time: stamp(-day / 2).replace('Z', '000001Z'), value: 21 },
    { time: stamp(3 * day), value: 30 },
  ];
  const categories = Array.from({ length: 67 }, (_, i) => ({
    time: stamp(-3 * day + i), value: i === 0 ? '欠測 {再試行' : 'ok }',
  }));
  const positions = [{ time: stamp(-day / 2), value: { type: 'Point', coordinates: [139.7, 35.6] } }];
  const integrationRid = 'ri.geotime.main.integration.stations';
  const track = { geotimeSeriesId: 'track', geotimeSeriesIntegrationRid: integrationRid };
  const samples = [{ time: points[0].time, value: 42 }, { time: points[1].time, value: 'offline' }];
  const records = [
    { id: 'main', kind: 'numeric', points: [...points].reverse() },
    { id: 'lab', kind: 'numeric', points: [{ time: stamp(day), value: 100 }] },
    { id: 'categories', kind: 'string', points: categories },
    { id: 'empty', kind: 'numeric', points: [] },
    { id: 'track', kind: 'geo', integrationRid, points: positions },
    { id: 'inactive-track', kind: 'geo', integrationRid, points: [] },
    { id: 'mixed', kind: 'sensor', points: samples },
  ];
  const input = {
    id: 'time-series-workerd',
    objectTypes: [{ id: type.apiName, key: ['id'], attributes: {
      id: 'string', temperature: 'numericTimeseries', status: 'stringTimeseries', sensor: 'sensorTimeseries',
      track: 'geotimeSeriesReference', idleTrack: 'geotimeSeriesReference', mixed: 'sensorTimeseries',
    } }],
    connectors: [{ id: 'stations', objectType: type.apiName }],
    facts: [{ connectorId: 'stations', id, temperature: 'main', status: 'categories', sensor: 'empty',
      track, idleTrack: { ...track, geotimeSeriesId: 'inactive-track' }, mixed: 'mixed' }],
    branches: { lab: { modifies: [{ objectType: type.apiName, primaryKey: id, properties: {
      temperature: 'lab', track: { ...track, geotimeSeriesId: 'inactive-track' },
    } }] } },
    timeSeries: records,
  };
  const snapshot = buildOntologySnapshot(input);
  assert.deepEqual(verifyOntologySnapshot(snapshot.carBytes).timeSeries.get('main').points, points);
  assert.equal(buildOntologySnapshot({ ...input, timeSeries: [...records].reverse().map(series => ({
    ...series, points: [...series.points].reverse(),
  })) }).basisCid, snapshot.basisCid);
  const incomplete = new Map(snapshot.blocks);
  incomplete.delete(snapshot.blockCids.timeSeries);
  assert.throws(() => verifyOntologySnapshot(incomplete, { rootCid: snapshot.basisCid }), { code: 'closure-incomplete' });
  assert.throws(() => buildOntologySnapshot({ ...input, timeSeries: records.filter(record => record.id !== 'lab') }),
    { code: 'invalid-time-series-reference' });
  assert.throws(() => buildOntologySnapshot({ ...input, timeSeries: [{ ...records[0], points: [points[0], points[0]] }] }),
    { code: 'duplicate-time-series-point' });
  assert.throws(() => buildOntologySnapshot({ ...input, timeSeries: [{ ...records[0], points: [{ time: '2026-02-30T12:00:00Z', value: 1 }] }] }),
    { code: 'invalid-time-series-point' });

  const updated = { time: points[0].time, value: 777 };
  const revision = (value: number) => buildOntologySnapshot({ ...input, basisCid: snapshot.basisCid, timeSeries: [
    { ...records[0], points: [{ ...updated, value }] }, ...records.slice(1),
  ] });
  const replacement = revision(updated.value);
  const unapproved = revision(999);
  const b2 = fakeB2();
  for (const car of [snapshot, replacement, unapproved]) {
    for (const [cid, bytes] of car.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  }
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const publisher = 'series-publisher';
  const issue = (scope: string, subject = 'reader') => new SignJWT({ scope, client_id: subject })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'series' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const [read, noRead, publish] = await Promise.all([
    issue('api:ontologies-read'), issue('api:ontologies-write'), issue('api:ontologies-read api:ontologies-write', publisher),
  ]);
  const config = {
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'series' }] }),
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: replacement.basisCid,
    FOUNDRY_PUBLICATIONS_ENABLED: 'true', FOUNDRY_PUBLICATION_CLIENT_ID: publisher,
  };
  const { mf } = await start(config, b2);
  t.after(() => mf.dispose());
  const host = 'https://yataverse.com';
  const fetcher = (url, init) => mf.dispatchFetch(url, init);
  const sdk = (branch?: string) => createClient(host, ontology, async () => read,
    { UNSTABLE_DO_NOT_USE_BRANCH: branch }, fetcher);
  const station = await sdk()(type).fetchOne(id);
  assert.deepEqual(await station.temperature.getFirstPoint(), points[0]);
  assert.deepEqual(await station.temperature.getLastPoint(), points.at(-1));
  assert.deepEqual(await station.temperature.getAllPoints(), points);
  assert.deepEqual(await station.temperature.getAllPoints({ $startTime: points[1].time, $endTime: points[2].time }), [points[1]]);
  assert.deepEqual(await station.temperature.getAllPoints({ $before: 1, $unit: 'day' }), points.slice(1));
  assert.deepEqual(await station.temperature.getAllPoints({ $after: 1, $unit: 'day' }), points.slice(0, 3));
  assert.deepEqual(await station.status.getAllPoints(), categories);
  assert.deepEqual(await station.mixed.getAllPoints(), samples);
  assert.deepEqual(await station.sensor.getAllPoints(), []);
  assert.equal(await station.sensor.getFirstPoint(), undefined);
  assert.equal(await station.sensor.getLastPoint(), undefined);
  assert.deepEqual(await station.track.getAllValues(), positions);
  assert.deepEqual(await station.track.getLatestValue(), positions[0]);
  assert.equal(await station.idleTrack.getLatestValue(), undefined);
  const branch = await sdk('lab')(type).fetchOne(id);
  assert.deepEqual(await branch.track.getAllValues(), []);

  const root = `${host}/api/v2/ontologies/${ontology}`;
  const path = (property: string, method: string) => `${root}/objects/Instrument/${encodeURIComponent(id)}/timeseries/${property}/${method}`;
  const call = (url: string, payload?: object, token = read, method = payload ? 'POST' : 'GET') => fetcher(url, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });
  const at = path('temperature', 'lastPoint');
  assert.deepEqual(await call(at + '?branch=lab').then(r => r.json()), records[1].points[0]);
  assert.equal((await call(at, undefined, noRead)).status, 403);
  assert.equal((await fetcher(at)).status, 401);
  assert.equal((await call(path('id', 'lastPoint'))).status, 404);
  assert.equal((await call(path('track', 'lastPoint'))).status, 404);
  assert.equal((await call(path('temperature', 'streamPoints'))).status, 405);
  const invalidRange = await call(path('temperature', 'streamPoints'), { range: {
    type: 'absolute', startTime: points[3].time, endTime: points[0].time,
  } });
  assert.equal(invalidRange.status, 400);
  assert.equal((await invalidRange.json()).errorName, 'InvalidRangeQuery');

  const denied = await start({ ...config, READ_DENY_CIDS: snapshot.blockCids.timeSeries }, b2);
  t.after(() => denied.mf.dispose());
  assert.equal((await denied.mf.dispatchFetch(at, { headers: { authorization: `Bearer ${read}` } })).status, 451);
  const publishSnapshot = (basisCid: string) => call(root + '/publications/main', { basisCid, expectedRevision: null }, publish, 'PUT');
  assert.equal((await publishSnapshot(unapproved.basisCid)).status, 404);
  assert.equal((await publishSnapshot(replacement.basisCid)).status, 200);
  assert.deepEqual(await station.temperature.getAllPoints(), [updated]);
});

test('official Platform SDK aggregates approved Worker time series', async (t) => {
  const ontology = 'ri.ontology.main.ontology.4355861a-8d09-4878-9292-8c32fdb4f552';
  const id = 'station/42';
  const second = '1970-01-01T00:00:00';
  const time = (nanoseconds: number) => second + (nanoseconds === 0 ? '.000Z' : '.' + String(nanoseconds).padStart(9, '0') + 'Z');
  const beforeEpoch = '1969-12-31T23:59:59.999999999Z';
  const points = [
    { time: beforeEpoch, value: 1 }, { time: time(0), value: 2 }, { time: time(2), value: 4 },
    { time: time(3), value: 8 }, { time: time(4), value: 16 }, { time: time(11), value: 32 },
  ];
  const snapshot = buildOntologySnapshot({
    id: 'time-series-aggregate-workerd',
    objectTypes: [{ id: 'Station', key: ['id'], attributes: {
      id: 'string', reading: 'numericTimeseries', state: 'stringTimeseries', zero: 'numericTimeseries', empty: 'numericTimeseries',
    } }],
    connectors: [{ id: 'stations', objectType: 'Station' }],
    facts: [{ connectorId: 'stations', id, reading: 'reading', state: 'state', zero: 'zero', empty: 'empty' }],
    branches: { alternate: { modifies: [{ objectType: 'Station', primaryKey: id, properties: { reading: 'zero' } }] } },
    timeSeries: [
      { id: 'reading', kind: 'numeric', points },
      { id: 'zero', kind: 'numeric', points: [{ ...points[0], value: 0 }, points[1]] },
      { id: 'state', kind: 'string', points: [{ time: time(0), value: 'inactive' }] },
      { id: 'empty', kind: 'numeric', points: [] },
    ],
  });
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = (scope: string) => new SignJWT({ scope })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'aggregate' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject('reader').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const read = await token('api:ontologies-read');
  const writeOnly = await token('api:ontologies-write');
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: ontology, FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'aggregate' }] }),
  }, b2);
  t.after(() => mf.dispose());
  const host = 'https://yataverse.com';
  const platform = (bearer = read) => createPlatformClient(host, async () => bearer, undefined,
    (url, init) => mf.dispatchFetch(url, init));
  const api = platform();
  type RequestBody = Parameters<typeof streamPoints>[5];
  type Aggregate = NonNullable<RequestBody['aggregate']>;
  const cumulative = { type: 'cumulative' } as const;
  const count = { type: 'rolling', windowSize: { type: 'pointsCount', count: 2 } } as const;
  const duration = { unit: 'NANOSECONDS', value: 3 } as const;
  const stream = (aggregate: Aggregate, range?: RequestBody['range'], property = 'reading', client = api) =>
    streamPoints(client, ontology, 'Station', id, property, { aggregate, range }, { format: 'JSON' })
      .then(r => r.json());

  const sums = await stream({ method: 'SUM', strategy: cumulative });
  assert.deepEqual(sums.data.map(point => point.value), [1, 3, 7, 15, 31, 63]);
  const clipped = await stream({ method: 'SUM', strategy: cumulative }, { type: 'absolute', startTime: time(0), endTime: time(3) });
  assert.deepEqual(clipped.data, [{ time: time(0), value: 3 }, { time: time(2), value: 7 }]);
  const rolling = await stream({ method: 'DIFFERENCE', strategy: { type: 'rolling', windowSize: { type: 'duration', ...duration } } });
  assert.deepEqual(rolling.data.map(point => point.value), [0, 1, 2, 4, 12, 0]);
  const measures = { COUNT: 2, FIRST: 16, LAST: 32, MIN: 16, MAX: 32, MEAN: 24, STANDARD_DEVIATION: 8, PRODUCT: 512, PERCENT_CHANGE: 1 } as const;
  for (const [method, value] of Object.entries(measures)) {
    const response = await stream({ method: method as Aggregate['method'], strategy: count });
    assert.deepEqual(response.data.at(-1), { time: time(11), value }, method);
  }
  const fromStart = await stream({ method: 'SUM', strategy: { type: 'periodic', windowSize: duration, windowType: 'START' } });
  assert.deepEqual(fromStart.data, [
    { time: '1969-12-31T23:59:59.999999997Z', value: 1 }, { time: time(0), value: 6 },
    { time: time(3), value: 24 }, { time: time(9), value: 32 },
  ]);
  const fromEnd = await stream({ method: 'SUM', strategy: { type: 'periodic', windowSize: duration, windowType: 'END' } });
  assert.deepEqual(fromEnd.data, [
    { time: time(0), value: 3 }, { time: time(3), value: 12 }, { time: time(6), value: 16 }, { time: time(12), value: 32 },
  ]);
  const aligned = await stream({ method: 'SUM', strategy: {
    type: 'periodic', windowSize: duration, windowType: 'START', alignmentTimestamp: time(1),
  } }, { type: 'absolute', startTime: time(1), endTime: time(10) });
  assert.deepEqual(aligned.data, [{ time: time(1), value: 12 }, { time: time(4), value: 16 }]);
  assert.deepEqual(await stream({ method: 'COUNT', strategy: cumulative }, undefined, 'empty'), { data: [] });
  await assert.rejects(stream({ method: 'SUM', strategy: cumulative }, undefined, 'state'), { errorName: 'InvalidPropertyType' });
  await assert.rejects(stream({ method: 'PERCENT_CHANGE', strategy: cumulative }, undefined, 'zero'),
    { errorName: 'InvalidTimeSeriesAggregationResult' });
  await assert.rejects(stream({ method: 'MAX', strategy: { type: 'rolling', windowSize: { type: 'pointsCount', count: 0 } } }),
    { errorName: 'InvalidTimeSeriesAggregation' });
  await assert.rejects(stream({ method: 'SUM', strategy: cumulative }, undefined, 'reading', platform(writeOnly)),
    { errorName: 'PermissionDenied' });
  const branch = await mf.dispatchFetch(`${host}/api/v2/ontologies/${ontology}/objects/Station/${encodeURIComponent(id)}/timeseries/reading/streamPoints?branch=alternate`, {
    method: 'POST',
    headers: { authorization: `Bearer ${read}`, 'content-type': 'application/json' },
    body: JSON.stringify({ aggregate: { method: 'COUNT', strategy: cumulative } }),
  });
  assert.deepEqual((await branch.json()).data.map(point => point.value), [1, 2]);
});

test('concurrent nonce issuance: every nonce distinct, the service-wide cap exact', async () => {
  const w = await start();
  try {
    const limits = { ...DEFAULT_LIMITS, nonceAll: 120 };
    const before = (await w.get('/bench/usage')).rowsWritten;   // the table is created on first use
    const r = await many(300, () => w.post('/bench/issue', { nowMs: now, limits }));
    const ok = r.filter((x) => x.nonce);
    assert.equal(ok.length, 120);
    assert.equal(new Set(ok.map((x) => x.nonce)).size, 120);
    assert.ok(r.filter((x) => x.error).every((x) => x.error === 'nonce-quota-exhausted'));
    assert.equal((await w.get('/bench/usage')).rowsWritten - before, 240);   // nonce row + counter, refusals write nothing
  } finally { await w.mf.dispose(); }
});

test('concurrent consumption of one nonce: exactly one succeeds', async () => {
  const w = await start();
  try {
    const { nonce } = await w.post('/bench/issue', { nowMs: now, limits: DEFAULT_LIMITS });
    const r = await many(200, () => w.post('/bench/consume', { nonce, nowMs: now }));
    assert.equal(r.filter((x) => x === true).length, 1);
  } finally { await w.mf.dispose(); }
});

test('network cap under concurrency: many IDs from one network stop exactly at the cap', async () => {
  const w = await start();
  try {
    const limits = { ...DEFAULT_LIMITS, netWrites: 40 };
    const r = await many(400, (i) => w.post('/bench/charge', { requesterHex: `id${i}`, netHex: 'net-a', bytes: 100, nowMs: now, limits }));
    assert.equal(r.filter((x) => x.ok).length, 40);
    assert.ok(r.filter((x) => !x.ok).every((x) => x.reason === 'free-quota-exhausted-net'));
  } finally { await w.mf.dispose(); }
});

test('global cap under concurrency: many IDs and networks stop exactly at the cap, by writes and by bytes', async () => {
  const w = await start();
  try {
    const byWrites = { ...DEFAULT_LIMITS, allWrites: 75 };
    const r = await many(600, (i) => w.post('/bench/charge', { requesterHex: `id${i}`, netHex: `net${i}`, bytes: 100, nowMs: now, limits: byWrites }));
    assert.equal(r.filter((x) => x.ok).length, 75);
    const byBytes = { ...DEFAULT_LIMITS, allBytes: 75 * 100 + 50 };
    const w2 = await start();
    try {
      const r2 = await many(600, (i) => w2.post('/bench/charge', { requesterHex: `id${i}`, netHex: `net${i}`, bytes: 100, nowMs: now, limits: byBytes }));
      assert.equal(r2.filter((x) => x.ok).length, 75);
    } finally { await w2.mf.dispose(); }
    const m = await w.get('/bench/metrics');
    assert.equal(m.today.writes, 75); assert.equal(m.today.capReached, true);
  } finally { await w.mf.dispose(); }
});

test('nonce sweep (Dev 6224993701 item 3): rows read per alarm are the nonces it deletes plus a fixed few, whatever else is stored', async () => {
  const w = await start();
  try {
    const DAY = 86_400_000; const day0 = Math.floor(now / DAY) * DAY + DAY;
    const limits = { ...DEFAULT_LIMITS, nonceAll: 1e9, allWrites: 1e9, allBytes: 1e15, netWrites: 1e9, netBytes: 1e15 };
    await w.post('/bench/charge-many', { list: Array.from({ length: 2000 }, (_, i) => ({ requesterHex: `i${i}`, netHex: `n${i}`, bytes: 1, nowMs: day0 + i, limits })) });
    await w.post('/bench/issue-many', { times: Array.from({ length: 300 }, (_, i) => day0 + 60_000 + i * 7_000), limits });
    let at = (await w.get('/bench/alarm-at')).at; let deleted = 0; let worst = 0; let sweeps = 0;
    while (at !== null && at < day0 + DAY) {
      const u0 = await w.get('/bench/usage');
      ({ next: at } = await w.post('/bench/alarm', { nowMs: at }));
      const u1 = await w.get('/bench/usage');
      deleted += u1.rowsWritten - u0.rowsWritten; worst = Math.max(worst, u1.rowsRead - u0.rowsRead - (u1.rowsWritten - u0.rowsWritten)); sweeps++;
    }
    assert.equal(deleted, 300);
    assert.ok(worst <= 16, `fixed rows read per sweep: ${worst}`);
    assert.ok(sweeps <= Math.ceil((300 * 7_000) / 60_000) + 2, `sweeps: ${sweeps}`);
    assert.equal(await w.post('/bench/rows', { prefix: 'd:' }), 2 * 2000 + 2);   // ID, network, service and nonce counters untouched until the day close
  } finally { await w.mf.dispose(); }
});
