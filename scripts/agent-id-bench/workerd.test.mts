// item 876: regression tests of the ledger Durable Object in local workerd (miniflare).
//   pnpm --dir scripts/agent-id-bench install --ignore-workspace --frozen-lockfile
//   node --test scripts/agent-id-bench/workerd.test.mts
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { on, once } from 'node:events';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createClient, createPlatformClient, createScenario, withScenario } from '@osdk/client';
import WebSocket from 'ws';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { buildOntologySnapshot } from '../../src/ontology.mts';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { fakeB2, start } from './harness.mts';
import { DEFAULT_LIMITS } from '../../worker/src/agent-identity.mts';

const now = Date.now();
const many = (n, f) => Promise.all(Array.from({ length: n }, (_, i) => f(i)));

async function readRevision(coordinator) {
  const value = await coordinator.getRevision();
  return value && { revision: value.revision, envelope: value.envelope, expiresAt: value.expiresAt };
}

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
        id: item.apiName, name: 'Device', key: ['id'], attributes: { id: 'string', label: 'string', version: 'integer' },
        implements: ['VersionedDevice'], propertyMapping: { VersionedDevice: { revisionNumber: 'version' } },
      }],
      interfaces: [{ id: 'VersionedDevice', properties: { revisionNumber: 'integer' } }],
      facts: [
        ...(includeFirst ? [{ connectorId: 'devices', id: 'a', label, version: 0 }] : []),
        { connectorId: 'devices', id: 'b', label: 'second', version: 0 },
        ...(overlappingCreate ? [{ connectorId: 'devices', id: 'c', label: 'already present', version: 0 }] : []),
      ],
      branches: withBranch ? { lab: { rid: branch, modifies: [{ objectType: 'Device', primaryKey: 'a', properties: { version: 7 } }] } } : {},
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
    for (const car of [original, latest, unbranched, conflict]) {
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
    await assert.rejects(scoped(read)(item).fetchPage({ ...options, $nextPageToken: page.nextPageToken }), { errorName: 'InvalidPageToken' });
    assert.deepEqual((await scoped(read)(item).where({ id: 'rolled-back' }).fetchPage()).data, []);
    await scoped(write)(addDevice).applyAction([{ id: 'c', label: 'Created' }, { id: 'd', label: 'Deleted' }], { $returnEdits: true });
    await scoped(write)(removeDevice).applyAction({ device: 'd' });
    assert.deepEqual((await scoped(read)(item).where({ id: 'd' }).fetchPage()).data, []);
    assert.deepEqual((await client(read)(item).where({ id: 'c' }).fetchPage()).data, []);

    await use({ ...initial, FOUNDRY_SNAPSHOT_CID: unbranched.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: original.basisCid });
    await assert.rejects(scoped(write).EXPERIMENTAL_DO_NOT_USE_rebase(), { statusCode: 404, errorName: 'OntologyBranchNotFound' });
    await use({ ...initial, FOUNDRY_SNAPSHOT_CID: latest.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: original.basisCid,
      READ_DENY_CIDS: latest.blockCids.facts });
    await assert.rejects(scoped(write).EXPERIMENTAL_DO_NOT_USE_rebase(), { statusCode: 451 });
    const unchanged = await fetcher(`https://yataverse.com/api/v2/ontologies/${identifier}/objects/Device/a?scenarioRid=${rid}`,
      { headers: { authorization: `Bearer ${read}` } });
    assert.equal(unchanged.status, 200);
    assert.equal((await unchanged.json()).label, 'old');
    await use({ ...initial, FOUNDRY_SNAPSHOT_CID: conflict.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: original.basisCid });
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
    const changed = await scoped(read)(item).fetchOne('a');
    assert.equal(changed.label, 'new');
    assert.equal(changed.version, 17);
    assert.equal((await scoped(read)(item).fetchOne('c')).label, 'Created');
    assert.equal((await client(read)(item).fetchOne('a')).version, 0);
    await assert.rejects(scoped(read)(item).fetchPage({ ...options, $nextPageToken: page.nextPageToken }), { errorName: 'InvalidPageToken' });
    const namespace = await running.mf.getDurableObjectNamespace('FOUNDRY_SCENARIO_REVISIONS');
    const record = await readRevision(namespace.get(namespace.idFromName(rid)));
    assert.equal(record.expiresAt, expiresAt.getTime());
    assert.match(record.envelope, /^[A-Za-z0-9_-]+\.\.[A-Za-z0-9_-]+\./);
    assert.equal(record.envelope.includes(latest.basisCid), false);

    await use(published);
    assert.equal((await scoped(read)(item).fetchOne('a')).label, 'new');
    assert.deepEqual(await scoped(read).getEditedEntityTypes(), { objectTypes: ['Device'], linkTypes: [] });
    const platform = createPlatformClient('https://yataverse.com', async () => write, undefined, fetcher);
    const result = await SqlQueries.executeOntology(platform, {
      ontologyIdentifier: identifier, scenarioRid: rid, query: "SELECT label, version FROM Device WHERE id = 'a'",
    }, { preview: true });
    assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await result.arrayBuffer())).rows, [{ label: 'new', version: 17 }]);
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
      await assert.rejects(readers(item).fetchPage({ ...options, $nextPageToken: previousPage.nextPageToken }),
        { errorName: 'InvalidPageToken' });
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
      assert.equal((await preEdit(item).fetchOne('a')).version, 0);
      assert.equal((await preEdit(item).fetchOne('b')).label, 'second');
      assert.equal((await client(read, branch)(item).fetchOne('a')).version, 7);
      const afterEdit = await createScenario(client(write), { expireAfter: expiresAt });
      assert.equal((await afterEdit(item).fetchOne('a')).version, 20);
      assert.deepEqual(await afterEdit.getEditedEntityTypes(), { objectTypes: [], linkTypes: [] });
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
