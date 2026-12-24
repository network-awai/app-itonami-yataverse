import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base64url, CompactEncrypt, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { generateYataverseSdk } from '../ontology/generate-sdk.mts';
import { encodeCarV1 } from '../src/car.mts';
import { rawCid } from '../src/cid.mts';
import { blockSetDigest, envelopeFromDagCbor, envelopeToDagCbor, KIND, rootsCommitment, verifyReceipt } from '../src/receipt.mts';
import { buildOntologySnapshot } from '../src/ontology.mts';
import { ENV, NOW, RECEIPT_KEY, fakeStore } from './worker-fixtures.mts';
import { createClient, createPlatformClient, createScenario, withScenario } from '@osdk/client';
import { __EXPERIMENTAL__NOT_SUPPORTED_YET__getBulkLinks as getBulkLinks } from '@osdk/api/unstable';
import { createAndFetchTempObjectSetRid, hydrateObjectSetFromRid } from '@osdk/client/internal';
import { ObjectTypesV2 as ObjectTypes293 } from 'osdk-ontologies-293';
import { Actions, OntologyTransactions, type PostTransactionEditsRequest, OntologiesV2, OntologyObjectSets, OntologyScenarios, ObjectTypesV2 } from '@osdk/foundry.ontologies';
import * as LinkedObjectV2 from '@osdk/foundry.ontologies/v2/LinkedObjectV2';
import { aggregate as aggregateObjects, count as countObjects, get as getObject, loadLinks as loadLinksByType, search as searchObjects } from '@osdk/foundry.ontologies/OntologyObjectV2';
import * as OntologyInterface from '@osdk/foundry.ontologies/OntologyInterface';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { assertSavedSqlFormats } from './foundry/saved-sql-fixture.mts';
import { adminDirectoryFixture, adminReader, alternateAdminReader, assertAdminUsers } from './foundry/admin-users-fixture.mts';
import { adminMarkingFixture, assertAdminMarkings } from './foundry/admin-markings-fixture.mts';
import { assertLmsProtocol, lmsBackend, lmsConfiguration, lmsOrigin, lmsPath, lmsPrincipal, lmsScope, publicModel } from './foundry/chat-completions-fixture.mts';
import { decodeArrowIpcStream } from '../src/ontology-flight-sql.mts';
import { handle } from '../worker/src/index.mts';
import type { WorkerStagedActionContext } from '../worker/src/foundry-staged-actions.mts';
import { child as stagedChild, hostedStagedActions, setLabel, staged, stagedSnapshot, sqlFunctions as stagedSqlFunctions } from './foundry/worker-staged-fixture.mts';
import { assertPrivateCarRoutes, carReader, privateCarFixture } from './foundry/private-ontology-car-fixture.mts';
import { accessScopes, assertPrivateAccessView, privateAccessFixture, restrictedReader } from './foundry/private-access-view-fixture.mts';
import { assertPrivateMarkings, privateMarkingsFixture } from './foundry/private-property-markings-fixture.mts';
import { assertPrivateBranches, branchRid as privateBranchRid, branchScopes, privateBranchesFixture } from './foundry/private-branch-fixture.mts';
import { assertPrivateScenario, createScenarioRevisionFixture, editScenarioFixture, privateScenarioFixture, scenarioOtherClient, scenarioOtherSubject, scenarioScopes } from './foundry/private-scenario-fixture.mts';
import type { ScenarioRevision } from '../worker/src/foundry-scenarios.mts';
import { sealPrivateOntologyCar } from '../src/osdk/private-ontology-car.mts';

const base = 'https://yataverse.com/api/v2/ontologies';
const browserOrigin = 'https://example.com';
const rid = 'ri.ontology.main.ontology.4e27b225-e842-4ae0-bf16-7661adca2713';
const { privateKey, publicKey } = await generateKeyPair('ES256');
const env = {
  FOUNDRY_ONTOLOGY_RID: rid,
  FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'test' }] }),
};

async function token({
  scope = 'api:ontologies-read',
  audience = 'https://yataverse.com',
  issuer = 'https://auth.awai.network',
  typ = 'at+jwt',
  expiry = '5m',
  key = privateKey,
  clientId = 'test-user',
  subject = 'test-user',
  clientMode = undefined as string | undefined,
} = {}) {
  return new SignJWT({ scope, client_id: clientId, ...(clientMode ? { client_mode: clientMode } : {}) })
    .setProtectedHeader({ alg: 'ES256', kid: 'test', typ })
    .setIssuer(issuer).setAudience(audience).setSubject(subject)
    .setIssuedAt().setExpirationTime(expiry).sign(key);
}

function get(path = '', bearer, bindings = env) {
  const headers = bearer ? { authorization: `Bearer ${bearer}` } : {};
  return handle(new Request(base + path, { headers }), bindings);
}

test('restricted application scopes require an exact public operation and preserve data authorization', async () => {
  const current = '/api/v2/admin/users/getCurrent';
  const list = '/api/v2/admin/users';
  const ontology = '/api/v2/ontologies/' + rid;
  const internal = '/ontology-metadata/api/ontology/ontology/ontologies/load/all';
  const bulkLinks = '/object-set-service/api/bulk-links';
  const sql = '/api/v2/sqlQueries/executeOntology';
  const exact = [
    { method: 'GET', path: current }, { method: 'GET', path: ontology },
    { method: 'POST', path: sql },
  ];
  const clientId = adminReader.clientId;
  const principal = { ...adminReader, subject: clientId };
  const allowed = (operations: typeof exact) => JSON.stringify([{ clientId, operations }]);
  const directory = adminDirectoryFixture();
  directory.readers[0].subject = clientId;
  const bindings = { ...env, FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(directory), FOUNDRY_RESTRICTED_CLIENT_OPERATIONS: allowed(exact) };
  const issue = (scope: string, mode?: string) => token({ ...principal, scope, clientMode: mode });
  const request = (path: string, bearer: string, method = 'GET', runtime = bindings) =>
    handle(new Request('https://yataverse.com' + path, { method, headers: { authorization: 'Bearer ' + bearer } }), runtime);
  const deny = async (response: Response) => {
    assert.equal(response.status, 403);
    assert.equal((await response.json()).errorName, 'ApiUsageDenied');
  };
  const adminScope = 'api:use-admin-read';
  const readScope = 'api:use-ontologies-read';
  const access = await issue(adminScope + ' ' + readScope, 'restricted');
  assert.equal((await (await request(current, access)).json()).id, 'user-a');
  assert.equal((await request(ontology, access)).status, 200);

  for (const [path, method] of [[list, 'GET'], [internal, 'POST'], [bulkLinks, 'PUT'], [sql, 'POST'],
    [ontology + '/objects/OntologySnapshot', 'GET']]) {
    await deny(await request(path, access, method));
  }
  await deny(await request(current, await issue(readScope, 'restricted')));
  await deny(await request(current, await issue(adminScope)));
  await deny(await request(current, await issue('api:admin-read', 'restricted')));
  await deny(await request(current, await token({ ...principal, scope: adminScope, clientMode: 'restricted', subject: 'other' })));
  for (const policy of ['{', '[]', allowed([{ method: 'POST', path: current }]),
    allowed([{ method: 'GET', path: '/api/v2/admin/users/*' }]), allowed([...exact, { method: 'POST', path: internal }]),
    JSON.stringify([{ clientId: 'different-client', operations: exact }])]) {
    await deny(await request(current, access, 'GET', { ...bindings, FOUNDRY_RESTRICTED_CLIENT_OPERATIONS: policy }));
  }
  assert.equal((await request(current, await issue('api:admin-read'))).status, 200);
  assert.equal((await request(current, access, 'GET', { ...bindings, FOUNDRY_ADMIN_USER_DIRECTORY: undefined })).status, 503);
});

test('Foundry Admin Users verifies scopes and serves only the authorized directory view', async () => {
  const directory = adminDirectoryFixture();
  const bindings = { FOUNDRY_OAUTH_JWKS: env.FOUNDRY_OAUTH_JWKS, FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(directory) };
  const scope = 'api:admin-read';
  const access = await token({ ...adminReader, scope });
  const alternate = await token({ ...alternateAdminReader, scope });
  const ontologyOnly = await token({ ...adminReader, scope: 'api:ontologies-read' });
  const noGrant = await token({ ...adminReader, subject: 'another-subject', scope });
  const fetcher: typeof fetch = (input, init) => handle(new Request(input, init), bindings);
  await assertAdminUsers(fetcher, access, alternate, ontologyOnly);

  const url = 'https://yataverse.com/api/v2/admin/users/getCurrent';
  const headers = { authorization: `Bearer ${access}`, origin: 'http://localhost:5173' };
  const ok = await fetcher(url, { headers });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('access-control-allow-origin'), headers.origin);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  const preflight = await fetcher(url, { method: 'OPTIONS', headers: {
    origin: headers.origin, 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization',
  } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET');
  const wrongVerb = await fetcher(url, { method: 'POST', headers });
  assert.equal(wrongVerb.status, 405);
  assert.equal(wrongVerb.headers.get('allow'), 'GET');
  assert.equal((await fetcher(url, { headers: { ...headers, origin: 'https://example.invalid' } })).status, 403);
  assert.equal((await fetcher(url)).status, 401);
  assert.equal((await fetcher(url, { headers: { authorization: `Bearer ${noGrant}` } })).status, 403);
  const badProjection = { ...directory, readers: [...directory.readers, directory.readers[0]] };
  for (const data of [undefined, '{', JSON.stringify(badProjection)]) {
    const response = await handle(new Request(url, { headers }), { ...bindings, FOUNDRY_ADMIN_USER_DIRECTORY: data });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).errorName, 'AdminApiUnavailable');
  }
  const listUrl = 'https://yataverse.com/api/v2/admin/users';
  const firstPage = await (await fetcher(listUrl + '?pageSize=1', { headers })).json();
  const updated = adminDirectoryFixture();
  updated.readers[0].users = ['user-a', 'user-c'];
  const stale = await handle(new Request(listUrl + '?pageSize=1&pageToken=' + firstPage.nextPageToken, { headers }), {
    ...bindings, FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(updated),
  });
  assert.equal(stale.status, 400);
  assert.equal((await stale.json()).errorName, 'InvalidPageToken');
});

test('Foundry Admin markings enforce category visibility and evaluate configured CBAC', async () => {
  const directory = adminMarkingFixture();
  const bindings = { FOUNDRY_OAUTH_JWKS: env.FOUNDRY_OAUTH_JWKS, FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(directory) };
  const scope = 'api:admin-read';
  const [bearer, alternate, ontologyOnly] = await Promise.all([
    token({ ...adminReader, scope }), token({ ...alternateAdminReader, scope }),
    token({ ...adminReader, scope: 'api:ontologies-read' }),
  ]);
  const fetcher: typeof fetch = (input, init) => handle(new Request(input, init), bindings);
  await assertAdminMarkings(fetcher, bearer, alternate, ontologyOnly);

  const path = 'https://yataverse.com/api/v2/admin/cbacBanner?markingIds=high&markingIds=release-a';
  const headers = { authorization: `Bearer ${bearer}`, origin: 'http://localhost:5173' };
  const banner = await fetcher(path, { headers });
  assert.equal(banner.status, 200);
  assert.equal(banner.headers.get('access-control-allow-origin'), headers.origin);
  assert.equal(banner.headers.get('cache-control'), 'no-store');
  assert.equal((await banner.json()).classificationString, 'H//A');

  const { cbac, ...withoutCbac } = directory.markingDirectory;
  const unconfigured = await handle(new Request(path, { headers }), {
    ...bindings, FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify({ ...directory, markingDirectory: withoutCbac }),
  });
  assert.equal(unconfigured.status, 400);
  assert.equal((await unconfigured.json()).errorName, 'CbacUnavailable');

  const broken = { ...withoutCbac, markings: [] };
  const inconsistent = await handle(new Request(path, { headers }), {
    ...bindings, FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify({ ...directory, markingDirectory: broken }),
  });
  assert.equal(inconsistent.status, 503);
  assert.equal((await inconsistent.json()).errorName, 'AdminApiUnavailable');

  const usersOnly = await handle(new Request(path, { headers }), {
    ...bindings, FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(adminDirectoryFixture()),
  });
  assert.equal(usersOnly.status, 403);
  assert.equal((await usersOnly.json()).errorName, 'GetCbacBannerPermissionDenied');
});

test('Foundry Chat Completions scopes models and forwards JSON and event streams', async () => {
  const backend = lmsBackend();
  const bindings = {
    FOUNDRY_OAUTH_JWKS: env.FOUNDRY_OAUTH_JWKS, FOUNDRY_LMS_ROUTES: lmsConfiguration,
    FOUNDRY_LMS_UPSTREAM: { fetch: (input: string, init: RequestInit) => backend.fetch(new Request(input, init)) },
    FOUNDRY_LMS_UPSTREAM_BEARER: 'fixture-upstream-service-secret',
  };
  const identity = { subject: lmsPrincipal.subject, clientId: lmsPrincipal.clientId, issuer: lmsPrincipal.issuer };
  const [bearer, reader, unlisted, multipass] = await Promise.all([
    token({ ...identity, scope: lmsScope }),
    token(identity),
    token({ ...identity, clientId: 'unlisted', scope: lmsScope }),
    token({ ...identity, issuer: lmsOrigin + '/multipass', scope: lmsScope }),
  ]);
  await assertLmsProtocol((input, init) => handle(new Request(input, init), bindings), bearer, reader, unlisted, backend);

  const url = lmsOrigin + lmsPath;
  const preflight = await handle(new Request(url, { method: 'OPTIONS', headers: {
    origin: 'http://localhost:5173', 'access-control-request-method': 'POST',
    'access-control-request-headers': 'authorization,content-type,attribution,x-palantir-session-id',
  } }), bindings);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'POST');
  const inbound = { model: publicModel, messages: [{ role: 'user', content: 'fixture' }], stream: true };
  const send = (credential = bearer, signal?: AbortSignal) => new Request(url, {
    method: 'POST', headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
    body: JSON.stringify(inbound), signal,
  });
  assert.equal((await handle(send(multipass), bindings)).status, 401);
  assert.equal((await handle(send(), { ...bindings, FOUNDRY_LMS_UPSTREAM: undefined })).status, 503);

  const controller = new AbortController();
  let cancelled = false;
  let forwarded: AbortSignal | undefined;
  const stream = new ReadableStream({
    start(out) { out.enqueue(new TextEncoder().encode('data: {"partial":true}\n\n')); },
    cancel() { cancelled = true; },
  });
  const reply = await handle(send(bearer, controller.signal), {
    ...bindings,
    FOUNDRY_LMS_UPSTREAM: {
      async fetch(_url: string, init: RequestInit) {
        forwarded = init.signal ?? undefined;
        return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
      },
    },
  });
  const received = reply.body!.getReader();
  assert.match(new TextDecoder().decode((await received.read()).value), /partial/);
  controller.abort();
  assert.equal(forwarded?.aborted, true);
  await received.cancel();
  assert.equal(cancelled, true);
});

async function stagedWorker(stages: ReturnType<typeof hostedStagedActions>, { legacy = false, withLinkAction = false } = {}) {
  const snapshot = stagedSnapshot({ withLinkAction });
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const writer = 'staged-writer';
  const bearer = await token({ clientId: writer, subject: writer, scope: 'api:ontologies-read api:ontologies-write' });
  const key = randomBytes(32);
  let persisted: ScenarioRevision | undefined;
  if (legacy) {
    const revision = crypto.randomUUID();
    const main = { version: 1, ontology: rid, revision, edits: [{
      type: 'addObject', objectType: 'Child', primaryKey: 'fresh', lastRevision: revision,
      row: { id: 'fresh', label: 'original' },
    }] };
    const envelope = await new CompactEncrypt(new TextEncoder().encode(JSON.stringify(main)))
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: 'yataverse+foundry-main-writeback' }).encrypt(key);
    persisted = { revision, envelope, expiresAt: null };
  }
  const bindings = {
    ...ENV, ...env, MAX_BLOCK_BYTES: '16777216',
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid, FOUNDRY_MAIN_WRITER_CLIENT_ID: writer,
    FOUNDRY_MAIN_WRITE_KEY: key.toString('base64url'), FOUNDRY_SQL_FUNCTIONS: stagedSqlFunctions,
    FOUNDRY_SCENARIO_REVISIONS: { getByName: () => ({
      getRevision: async () => persisted ?? null,
      async compareAndSet(expected, next) {
        if (expected !== (persisted?.revision ?? null)) return 'conflict';
        persisted = next;
        return 'committed';
      },
    }) },
  };
  const deps = { fetchImpl: store.fetchImpl, now: NOW, stagedActions: stages };
  const fetcher: typeof fetch = (input, init) => handle(new Request(input, init), bindings, deps);
  const client = createClient('https://yataverse.com', rid, async () => bearer, undefined, fetcher);
  return { client, bearer, fetcher, revision: () => persisted };
}

test('Worker reports both required scopes for main and scenario Actions before writing', async () => {
  const { fetcher, revision } = await stagedWorker(hostedStagedActions(async () => assert.fail('unexpected execution')));
  const scenario = '?scenarioRid=ri.actions..scenario.' + crypto.randomUUID();
  const writer = 'staged-writer';
  for (const scope of ['api:ontologies-read', 'api:ontologies-write']) {
    const access = await token({ clientId: writer, subject: writer, scope });
    for (const suffix of ['', scenario]) {
      for (const operation of ['apply', 'applyBatch']) {
        const parameters = { id: 'old', label: 'denied' };
        const response = await fetcher(`${base}/yataverse/actions/${setLabel.apiName}/${operation}${suffix}`, {
          method: 'POST', headers: { authorization: 'Bearer ' + access, 'content-type': 'application/json' },
          body: JSON.stringify(operation === 'apply' ? { parameters } : { requests: [{ parameters }] }),
        });
        assert.equal(response.status, 403);
        assert.equal((await response.json()).errorName, 'PermissionDenied');
        assert.equal(response.headers.get('www-authenticate'),
          'Bearer error="insufficient_scope", scope="api:ontologies-read api:ontologies-write"');
        assert.equal(revision(), undefined);
      }
    }
  }
});

test('Worker staged Action keeps edits private and detects changes since the object was read', { timeout: 15_000 }, async t => {
  for (const conflict of [false, true]) {
    await t.test(conflict ? 'a concurrent change and revert still conflicts' : 'an unrelated latest commit survives', async t => {
      const stagedAt = Promise.withResolvers<WorkerStagedActionContext>();
      const resume = Promise.withResolvers<void>();
      t.after(() => resume.resolve());
      const stages = hostedStagedActions(async context => {
        stagedAt.resolve(context);
        await resume.promise;
      });
      const { client, bearer, fetcher, revision } = await stagedWorker(stages);
      const body = { mode: conflict ? 'wait-before-edit' : 'wait-after-edit' };
      const run = client(staged).applyAction(body);
      const outcome = run.then(() => undefined, failure => failure);
      const context = await Promise.race([stagedAt.promise, run.then(() => assert.fail('Action finished before the concurrency check'))]);
      const privateUrl = base + '/yataverse/objects/Child/new?transactionId=' + context.transactionId;
      const headers = { authorization: 'Bearer ' + bearer };
      const fromOutside = await fetcher(privateUrl, { headers });
      assert.equal((await fromOutside.json()).errorName, 'OntologyTransactionNotFound');
      const privateEdit = await fetcher(base + '/yataverse/transactions/' + context.transactionId + '/edits', {
        method: 'POST', headers: { authorization: 'Bearer ' + context.token },
      });
      assert.equal((await privateEdit.json()).errorName, 'OntologyTransactionNotFound');
      assert.equal((await client(stagedChild).where({ id: 'new' }).fetchPage()).data.length, 0);
      assert.equal((await client(stagedChild).fetchOne('old')).label, 'before');
      if (conflict) {
        await client(setLabel).applyAction({ id: 'old', label: 'concurrent' });
        await client(setLabel).applyAction({ id: 'old', label: 'before' });
      } else {
        await client(setLabel).applyAction({ id: 'other', label: 'concurrent' });
      }
      const afterOutside = revision();
      resume.resolve();
      if (conflict) {
        assert.equal((await outcome).errorName, 'OntologyTransactionConflict');
        assert.equal(revision(), afterOutside);
        assert.equal((await client(stagedChild).where({ id: 'new' }).fetchPage()).data.length, 0);
        assert.equal((await client(stagedChild).fetchOne('old')).label, 'before');
      } else {
        assert.equal(await outcome, undefined);
        assert.notEqual(revision(), afterOutside);
        assert.equal((await client(stagedChild).fetchOne('new')).label, 'staged');
        assert.equal((await client(stagedChild).fetchOne('other')).label, 'concurrent');
      }
      const closed = await context.fetch(privateUrl, { headers: { authorization: 'Bearer ' + context.token } });
      assert.equal((await closed.json()).errorName, 'OntologyTransactionNotFound');
    });
  }
});

test('Worker staged nested Actions respect invocation and edit grants', async t => {
  for (const mode of ['invoke-denied', 'batch', 'object-denied', 'override-denied', 'object', 'validate',
    'link-denied', 'link-reverse', 'link-validate-denied', 'link-validate', 'link']) {
    await t.test(mode, async () => {
      const stages = hostedStagedActions();
      const link = mode.startsWith('link');
      const name = link ? 'attach-child' : setLabel.apiName;
      const validate = mode.includes('validate');
      const callDenied = mode === 'invoke-denied' || mode === 'batch';
      const denied = callDenied || mode.endsWith('denied') || mode === 'link-reverse';
      const direction = { objectType: 'Parent', linkType: 'children' };
      stages[0].invokeActions = mode === 'invoke-denied' ? [] : [name];
      stages[0].editObjectTypes = mode === 'object' || callDenied ? ['Child'] : [];
      stages[0].editLinks = mode === 'link-reverse' ? [{ objectType: 'Child', linkType: 'parents' }]
        : link && !denied ? [direction] : [];
      let failure: { statusCode: number; errorName: string; parameters: unknown } | undefined;
      let result: string | undefined;
      stages[0].execute = async context => {
        const sdk = createClient(context.baseUrl, context.ontologyRid, async () => context.token, undefined, context.fetch);
        const parameters: Record<string, string> = link ? { parent: 'p', child: 'other' } : { id: 'other', label: 'nested' };
        const request = { parameters, options: { mode: validate ? 'VALIDATE_ONLY' as const : 'VALIDATE_AND_EXECUTE' as const } };
        try {
          if (mode === 'batch') return await Actions.applyBatch(sdk, rid, name, { requests: [{ parameters }] });
          const response = mode === 'override-denied'
            ? await Actions.applyWithOverrides(sdk, rid, name, {
              request, overrides: { uniqueIdentifierLinkIdValues: {}, actionExecutionTime: '2026-01-01T00:00:00.000Z' },
            }, { preview: true })
            : await Actions.apply(sdk, rid, name, request);
          result = response.validation?.result;
        } catch (error) {
          failure = error as typeof failure;
        }
      };
      const { client, revision } = await stagedWorker(stages, { withLinkAction: true });
      await Actions.apply(client, rid, staged.apiName, { parameters: { mode } });
      const wrote = !denied && !validate;
      const row = await getObject(client, rid, 'Child', 'other', { select: ['label'] });
      const parents = await LinkedObjectV2.listLinkedObjects(client, rid, 'Child', 'other', 'parents', { select: [] });
      assert.equal(row.label, wrote && !link ? 'nested' : 'unrelated');
      assert.deepEqual(parents.data.map(row => row.__primaryKey), wrote && link ? ['p'] : []);
      assert.equal(Boolean(revision()), wrote);
      if (denied) {
        assert.equal(failure?.statusCode, 403);
        assert.equal(failure?.errorName, callDenied ? 'TransactionActionNotPermitted' : 'TransactionEditNotPermitted');
        assert.deepEqual(failure?.parameters, callDenied ? { actionType: name } : link ? direction : { objectType: 'Child' });
      } else {
        assert.equal(failure, undefined);
        assert.equal(result, 'VALID');
      }
    });
  }
});

test('Worker staged links distinguish read-only labels from endpoint replacement', { timeout: 30_000 }, async t => {
  for (const mode of ['label', 'created-label', 'legacy-label', 'replace', 'created-replace', 'legacy-replace',
    'remove', 'same-edge', 'other-edge',
    'read-absent', 'new-incident', 'missing', 'missing-reverse', 'denied']) {
    await t.test(mode, async t => {
      const stagedAt = Promise.withResolvers<void>();
      const resume = Promise.withResolvers<void>();
      t.after(() => resume.resolve());
      const stages = hostedStagedActions();
      const link = { objectType: 'Parent', linkType: 'children' };
      const reverse = { objectType: 'Child', linkType: 'parents' };
      const legacy = mode.startsWith('legacy-');
      const id = mode.startsWith('created-') || legacy ? 'fresh' : 'other';
      const edge = { type: 'addLink' as const, ...link, primaryKey: 'p', linkedObjectPrimaryKey: id };
      const remove = { type: 'deleteObject' as const, objectType: 'Child', primaryKey: id };
      const create = { type: 'addObject' as const, objectType: 'Child', properties: { id, label: 'original' } };
      let failure: { statusCode: number; errorName: string; parameters: unknown } | undefined;
      stages[0].editLinks = mode === 'denied' ? [link] : [link, reverse];
      stages[0].execute = async (context, { mode: operation }) => {
        const sdk = createClient(context.baseUrl, context.ontologyRid, async () => context.token, undefined, context.fetch);
        const post = (edits: PostTransactionEditsRequest['edits']) =>
          OntologyTransactions.postEdits(sdk, context.ontologyRid, context.transactionId, { edits }, { preview: true });
        if (operation === 'create') return post([create]);
        if (operation === 'replace') return post([remove, create]);
        if (operation === 'remove') return post([remove]);
        if (operation === 'link') return post([edge]);
        if (operation === 'unlink') return post([{ ...edge, type: 'removeLink' }]);
        if (operation === 'other-edge') return post([{ ...edge, type: 'removeLink', linkedObjectPrimaryKey: 'old' }]);
        if (mode.startsWith('missing') || mode === 'denied') {
          try {
            await post([edge, mode === 'missing' ? { ...edge, linkedObjectPrimaryKey: 'missing' }
              : { type: 'addLink', ...reverse, primaryKey: 'missing', linkedObjectPrimaryKey: 'p' }]);
          } catch (error) {
            failure = error as typeof failure;
          }
          return;
        }
        if (mode === 'read-absent') {
          const empty = await LinkedObjectV2.listLinkedObjects(sdk, rid, 'Child', id, 'parents', { select: [] });
          assert.deepEqual(empty.data, []);
        } else {
          await post([mode === 'new-incident' ? remove : edge]);
        }
        stagedAt.resolve();
        await resume.promise;
        if (mode === 'read-absent') await post([{ ...edge, type: 'removeLink' }]);
      };
      const { client, revision } = await stagedWorker(stages, { legacy });
      const run = (mode: string) => Actions.apply(client, rid, staged.apiName, { parameters: { mode } });
      const parents = async () => (await LinkedObjectV2.listLinkedObjects(client, rid, 'Child', id, 'parents', { select: [] }))
        .data.map(row => row.__primaryKey);
      if (mode.startsWith('created-')) await run('create');
      if (mode.startsWith('missing') || mode === 'denied') {
        await run('pending');
        assert.equal(failure?.statusCode, mode === 'denied' ? 403 : 404);
        assert.equal(failure?.errorName, mode === 'denied' ? 'TransactionEditNotPermitted' : 'LinkedObjectNotFound');
        assert.deepEqual(failure?.parameters, mode === 'missing' ? link : reverse);
        assert.deepEqual(await parents(), []);
        assert.equal(revision(), undefined);
        return;
      }
      const pending = run('pending');
      await Promise.race([stagedAt.promise, pending.then(() => assert.fail('early commit'))]);
      assert.deepEqual(await parents(), []);
      if (mode.endsWith('label')) await Actions.apply(client, rid, setLabel.apiName, { parameters: { id, label: 'concurrent' } });
      else if (mode.endsWith('replace')) await run('replace');
      else if (mode === 'remove' || mode === 'other-edge') await run(mode);
      else {
        await run('link');
        if (mode === 'same-edge') await run('unlink');
      }
      const outside = revision();
      resume.resolve();
      if (mode.endsWith('label') || mode === 'other-edge') {
        await pending;
        assert.deepEqual(await parents(), ['p']);
        if (mode.endsWith('label')) assert.equal((await getObject(client, rid, 'Child', id, { select: ['label'] })).label, 'concurrent');
      } else {
        await assert.rejects(pending, { statusCode: 409, errorName: 'OntologyTransactionConflict' });
        assert.equal(revision(), outside);
      }
    });
  }
});

test('Worker attachment upload enforces staging expiry, size, budget and encrypted storage', async () => {
  const snapshot = buildOntologySnapshot({
    id: 'private-attachment-expiry',
    objectTypes: [{ id: 'Doc', key: ['id'], attributes: { id: 'string' } }],
    connectors: [{ id: 'docs', objectType: 'Doc' }], facts: [{ connectorId: 'docs', id: 'a' }],
  });
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const bindings = { ...ENV, ...env, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_ATTACHMENT_KEY: randomBytes(32).toString('base64url') };
  const owner = await token({ scope: 'api:ontologies-read api:ontologies-write' });
  const other = await token({ subject: 'another-user' });
  let elapsed = 0;
  const dispatch = (path, bearer = owner, init = {}, configuration = bindings) =>
    handle(new Request(base + '/attachments/' + path, {
      ...init, headers: { authorization: `Bearer ${bearer}`, ...init.headers },
    }), configuration, { fetchImpl: store.fetchImpl, now: () => new Date(NOW().getTime() + elapsed) });
  const upload = (headers = {}, configuration = bindings) => dispatch('upload?filename=expiring.bin', owner,
    { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...headers }, body: 'files' }, configuration);
  assert.equal((await upload({ 'content-length': '200000001' })).status, 413);
  assert.equal((await upload({}, { ...bindings, WRITE_MIB_LIMITER: { limit: async () => ({ success: false }) } })).status, 429);
  assert.equal((await upload({}, { ...bindings, FOUNDRY_ATTACHMENT_KEY: 'invalid' })).status, 503);
  assert.ok([...store.objects.keys()].every(key => !key.includes('foundry-private-attachments/')));
  const response = await upload();
  assert.equal(response.status, 200);
  const { rid: attachment } = await response.json();
  assert.equal((await dispatch(attachment, other)).status, 404);
  assert.equal(await (await dispatch(attachment + '/content')).text(), 'files');
  assert.equal((await dispatch(attachment, owner, {}, { ...bindings, READ_DENY_CIDS: snapshot.blockCids.facts })).status, 451);
  const key = [...store.objects.keys()].find(key => key.endsWith('/manifest'))!;
  const original = store.objects.get(key);
  const corrupted = Buffer.from(original);
  corrupted[corrupted.length - 1] ^= 0x80;
  store.objects.set(key, corrupted);
  assert.equal((await dispatch(attachment)).status, 503);
  store.objects.set(key, original);
  const chunkKey = key.replace(/\/manifest$/, '/0');
  const chunk = store.objects.get(chunkKey);
  const altered = Buffer.from(chunk);
  altered[altered.length - 1] ^= 0x80;
  store.objects.set(chunkKey, altered);
  const unreadable = await dispatch(attachment + '/content');
  await assert.rejects(unreadable.arrayBuffer());
  store.objects.set(chunkKey, chunk);
  elapsed = 3_599_999;
  assert.equal((await dispatch(attachment)).status, 200);
  elapsed++;
  assert.equal((await dispatch(attachment)).status, 404);
  assert.equal((await dispatch(attachment + '/content')).status, 404);

  const supplied = 'ri.attachments.main.attachment.aac258aa-b95c-43a0-a5fc-fd7036162364';
  let committed: string | null = null;
  const indexed = { ...bindings, FOUNDRY_SCENARIO_REVISIONS: { getByName: (name: string) => {
    if (name.startsWith('main:')) return { getRevision: async () => null };
    assert.match(name, /^attachment:[A-Za-z0-9_-]{43}$/);
    return {
      attachmentStorageId: async () => committed,
      publishAttachment: async (id: string) => { if (committed !== null) return false; committed = id; return true; },
    };
  } } };
  const assign = (options = indexed) => dispatch('upload/' + supplied + '?filename=assigned.bin', owner,
    { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: 'assigned' }, options);
  assert.equal((await dispatch('upload/' + supplied + '?filename=offline.bin', owner, { method: 'POST', body: 'zero' })).status, 503);
  assert.equal((await assign({ ...indexed, WRITE_MIB_LIMITER: { limit: async () => ({ success: false }) } })).status, 429);
  assert.equal(committed, null);
  assert.equal((await assign()).status, 200);
  assert.equal((await dispatch(supplied, other, {}, indexed)).status, 404);
  assert.equal(await (await dispatch(supplied + '/content', owner, {}, indexed)).text(), 'assigned');
  elapsed += 3_600_000;
  assert.equal((await dispatch(supplied, owner, {}, indexed)).status, 404);
  assert.equal((await (await assign()).json()).errorName, 'AttachmentRidAlreadyExists');

  const existing = new Set(store.objects.keys());
  let allowedMiB = 8;
  const partial = await dispatch('upload?filename=partial.bin', owner, {
    method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(8 * 1024 * 1024 + 1),
  }, { ...bindings, WRITE_MIB_LIMITER: { limit: async () => ({ success: allowedMiB-- > 0 }) } });
  assert.equal(partial.status, 429);
  const abandoned = [...store.objects.keys()].filter(key => !existing.has(key));
  assert.equal(abandoned.length, 1);
  assert.match(abandoned[0], /\/upload-[a-f0-9-]+\/0$/);
  const abandonedRid = 'ri.attachments.main.attachment.' + abandoned[0].split('/').at(-2);
  assert.equal((await dispatch(abandonedRid)).status, 404);
});

test('Worker refuses scenario-scoped catalog, Function and Action requests without executing against main', async () => {
  const rid = 'ri.actions..scenario.29b5a48c-209f-453f-adee-54ef00ba8c17';
  const writer = await token({ scope: 'api:ontologies-read api:ontologies-write api:sql-queries-execute' });
  const headers = { authorization: `Bearer ${writer}`, 'content-type': 'application/json' };
  for (const [path, method] of [
    ['/api/v2/ontologies/yataverse/objects/OntologySnapshot', 'GET'],
    ['/api/v2/ontologies/yataverse/queries/listAwaiPublicResources/execute', 'POST'],
    ['/api/v2/ontologies/yataverse/actions/importCar/apply', 'POST'],
  ]) {
    const response = await handle(new Request(`https://yataverse.com${path}?scenarioRid=${rid}`, {
      method, headers, ...(method === 'POST' && { body: '{}' }),
    }), env);
    assert.equal(response.status, 400, path);
    assert.deepEqual((await response.json()).parameters, { parameter: 'scenarioRid' });
  }
  const publicRead = await handle(new Request(`${base}/device-app-v0.1-initial/objects/device?scenarioRid=${rid}`), env);
  assert.equal(publicRead.status, 400);
  const sql = await handle(new Request('https://yataverse.com/api/v2/sqlQueries/executeOntology?preview=true', {
    method: 'POST', headers, body: JSON.stringify({ query: 'SELECT * FROM snapshots', scenarioRid: rid }),
  }), env);
  assert.equal(sql.status, 503);
  assert.equal((await sql.json()).errorName, 'OntologyScenariosUnavailable');
});

test('Worker private Ontology CARs require a matching grant and an authenticated complete envelope', async () => {
  const fixture = await privateCarFixture(rid);
  const store = fakeStore();
  const key = 'ipld/' + fixture.storeKey;
  store.objects.set(key, fixture.encrypted);
  const bindings = { ...ENV, ...env, ...fixture.configuration, MAX_BLOCK_BYTES: '16777216' };
  const scope = 'api:ontologies-read api:sql-queries-execute api:sql-queries-read';
  const reader = await token({ ...carReader, scope });
  const sibling = await token({ ...carReader, clientId: 'other-app', scope });
  const other = await token({ ...carReader, subject: 'other-user', scope });
  const fetcher = (overrides = {}): typeof fetch => (input, init) =>
    handle(new Request(input, init), { ...bindings, ...overrides }, { fetchImpl: store.fetchImpl, now: NOW });

  await assertPrivateCarRoutes(fetcher(), fixture, reader, sibling);
  const getRow = (bearer = reader, overrides = {}) => fetcher(overrides)(base + `/${rid}/objects/Child/old`, {
    headers: { authorization: `Bearer ${bearer}` },
  });
  assert.equal((await getRow(other)).status, 403);
  assert.equal((await getRow(reader, { READ_DENY_CIDS: fixture.snapshot.blockCids.facts })).status, 451);
  assert.equal((await getRow(reader, { FOUNDRY_PRIVATE_SNAPSHOTS: 'invalid' })).status, 503);
  assert.equal((await getRow(reader, { FOUNDRY_PRIVATE_SNAPSHOT_KEY: 'invalid' })).status, 503);
  assert.equal((await getRow(reader, { FOUNDRY_PRIVATE_SNAPSHOTS: undefined })).status, 503);

  const noReaders = { FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({ [fixture.snapshot.basisCid]: [] }) };
  const tokenHeader = { authorization: `Bearer ${reader}` };
  const sql = await fetcher()('https://yataverse.com/api/v2/sqlQueries/execute', {
    method: 'POST', headers: { ...tokenHeader, 'content-type': 'application/json' },
    body: JSON.stringify({ query: 'SELECT label FROM Child' }),
  });
  assert.equal(sql.status, 200);
  const { queryId } = await sql.json();
  const revoked = await fetcher(noReaders)(`https://yataverse.com/api/v2/sqlQueries/${queryId}/getResults`, { headers: tokenHeader });
  assert.equal(revoked.status, 403);
  assert.equal((await revoked.json()).errorName, 'SnapshotPermissionDenied');

  const publications = {
    FOUNDRY_PUBLICATIONS_ENABLED: 'true',
    FOUNDRY_SCENARIO_REVISIONS: { getByName: () => ({ getMainState: async () => ({ publication: null, revision: null }) }) },
  };
  const publicationUrl = base + `/${rid}/publications/main`;
  assert.equal((await fetcher(publications)(publicationUrl, { headers: tokenHeader })).status, 200);
  assert.equal((await fetcher(publications)(publicationUrl, { headers: { authorization: `Bearer ${sibling}` } })).status, 403);

  // A private basis never uses the public store, even when the same blocks are present there.
  for (const [cid, bytes] of fixture.snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  store.objects.delete(key);
  assert.equal((await getRow()).status, 503);
  store.objects.set(key, new TextEncoder().encode(new TextDecoder().decode(fixture.encrypted).replace(/.$/, '.')));
  assert.equal((await getRow()).status, 503);

  const elsewhere = await sealPrivateOntologyCar(fixture.car, 'ri.ontology.main.ontology.other', fixture.key);
  store.objects.set(key, new TextEncoder().encode(elsewhere.envelope));
  assert.equal((await getRow()).status, 503);

  const { basisCid, blockCids, blocks } = fixture.snapshot;
  const incomplete = encodeCarV1([basisCid], [...blocks].filter(([cid]) => cid !== blockCids.facts)
    .map(([cid, bytes]) => ({ cid, bytes })));
  const sealedIncomplete = await new CompactEncrypt(incomplete).setProtectedHeader({
    alg: 'dir', enc: 'A256GCM', typ: 'yataverse-foundry-ontology-car+jwe', ontologyRid: rid, basisCid,
  }).encrypt(base64url.decode(fixture.key));
  store.objects.set(key, new TextEncoder().encode(sealedIncomplete));
  assert.equal((await getRow()).status, 503);

  store.objects.set(key, fixture.encrypted);
  assert.equal((await getRow()).status, 200);
  assert.equal((await getRow(reader, noReaders)).status, 403);
});

test('Worker projects private CAR grants before reads and rejects old results when the grant changes', async () => {
  const fixture = await privateAccessFixture(rid);
  const store = fakeStore();
  store.objects.set('ipld/' + fixture.storeKey, fixture.encrypted);
  const bindings = { ...ENV, ...env, ...fixture.configuration, MAX_BLOCK_BYTES: '16777216' };
  const full = await token({ ...carReader, scope: accessScopes });
  const restricted = await token({ ...restrictedReader, scope: accessScopes });
  const fetcher = (overrides = {}): typeof fetch => (input, init) =>
    handle(new Request(input, init), { ...bindings, ...overrides }, { fetchImpl: store.fetchImpl, now: NOW });
  const queryId = await assertPrivateAccessView(fetcher(), rid, restricted, full);
  const url = new URL(base + '/' + rid + '/objects/Child');
  url.searchParams.set('snapshot', 'true');
  url.searchParams.set('pageSize', '1');
  const headers = { authorization: 'Bearer ' + restricted };
  const first = await fetcher()(url, { headers });
  assert.equal(first.status, 200);
  const firstPage = await first.json();
  assert.ok(firstPage.nextPageToken);
  url.searchParams.set('pageToken', firstPage.nextPageToken);
  const next = await fetcher()(url, { headers });
  assert.equal(next.status, 200);
  assert.equal((await next.json()).data.length, 1);

  const revised = fetcher({ FOUNDRY_PRIVATE_SNAPSHOTS: fixture.access(fixture.rows.slice(0, -1)) });
  const platform = createPlatformClient('https://yataverse.com', async () => restricted, undefined, revised);
  await assert.rejects(SqlQueries.getResults(platform, queryId), { errorName: 'ReadQueryInputsPermissionDenied' });
  const expiredPage = await revised(url, { headers });
  assert.ok(expiredPage.status >= 400 && expiredPage.status < 500);
  const invalid = fetcher({ FOUNDRY_PRIVATE_SNAPSHOTS: fixture.access([
    { objectType: 'Child', primaryKey: 'old', properties: ['typo'] },
  ]) });
  const invalidResponse = await invalid(base + '/' + rid + '/objects/Child/old', { headers });
  assert.equal(invalidResponse.status, 503);
});

test('Worker emits only the authorized property markings from each page of a private CAR', async () => {
  const fixture = await privateMarkingsFixture(rid);
  const store = fakeStore();
  store.objects.set('ipld/' + fixture.storeKey, fixture.encrypted);
  const bindings = { ...ENV, ...env, ...fixture.configuration, MAX_BLOCK_BYTES: '16777216' };
  const restricted = await token(restrictedReader);
  const full = await token(carReader);
  const fetcher = (overrides = {}): typeof fetch => (input, init) =>
    handle(new Request(input, init), { ...bindings, ...overrides }, { fetchImpl: store.fetchImpl, now: NOW });

  const { body, materializedCursor } = await assertPrivateMarkings(fetcher(), rid, restricted, full);
  assert.ok(materializedCursor);
  const revised = fetcher({ FOUNDRY_PRIVATE_SNAPSHOTS: fixture.config(fixture.rows.slice(0, 1)) });
  const platform = createPlatformClient('https://yataverse.com', async () => restricted, undefined, revised);
  await assert.rejects(OntologyObjectSets.load(platform, rid, { ...body, snapshot: true, pageToken: materializedCursor }),
    { errorName: 'InvalidPageToken' });

  const headers = { authorization: 'Bearer ' + restricted };
  const first = base + '/' + rid + '/objects/Child/first';
  for (const markings of [
    { label: { disjunction: [{ conjunctive: ['not-readable'] }] } },
    { tags: { elements: [] } },
    { tags: { disjunction: [{ containerDisjunctive: [[]] }] } },
  ]) {
    const invalid = fetcher({ FOUNDRY_PRIVATE_SNAPSHOTS: fixture.config([{ ...fixture.rows[0], markings }]) });
    const response = await invalid(first, { headers });
    assert.equal(response.status, 503);
    await response.body?.cancel();
  }
});

test('Worker authenticates each private CAR branch and reauthorizes stored branch results', async () => {
  const fixture = await privateBranchesFixture(rid);
  const store = fakeStore();
  store.objects.set('ipld/' + fixture.storeKey, fixture.encrypted);
  const bindings = { ...ENV, ...env, ...fixture.configuration, MAX_BLOCK_BYTES: '16777216' };
  const restricted = await token({ ...restrictedReader, scope: branchScopes });
  const full = await token({ ...carReader, scope: branchScopes });
  const fetcher = (overrides = {}): typeof fetch => (input, init) =>
    handle(new Request(input, init), { ...bindings, ...overrides }, { fetchImpl: store.fetchImpl, now: NOW });
  const { queryId, body, pageToken } = await assertPrivateBranches(fetcher(), rid, restricted, full);
  const changed = fetcher({ FOUNDRY_PRIVATE_SNAPSHOTS: fixture.config({}) });
  const platform = createPlatformClient('https://yataverse.com', async () => restricted, undefined, changed);
  await assert.rejects(SqlQueries.getResults(platform, queryId), { errorName: 'ReadQueryInputsPermissionDenied' });
  await assert.rejects(SqlQueries.getStatus(platform, queryId), { errorName: 'ReadQueryInputsPermissionDenied' });
  await assert.rejects(OntologyObjectSets.load(platform, rid, { ...body, pageToken }, { branch: privateBranchRid }),
    { errorName: 'InvalidPageToken' });
  await assert.rejects(OntologyObjectSets.load(platform, rid, body, { branch: privateBranchRid }),
    { errorName: 'RestrictedOntologySnapshot' });
});

test('Worker binds private Scenario reads to the authenticated stored revision', async () => {
  const fixture = await privateScenarioFixture(rid);
  const store = fakeStore();
  store.objects.set('ipld/' + fixture.storeKey, fixture.encrypted);
  const revisions = new Map<string, ScenarioRevision>();
  let bindings = {
    ...ENV, ...env, ...fixture.configuration, MAX_BLOCK_BYTES: '16777216',
    FOUNDRY_SCENARIO_REVISIONS: {
      getByName: (name: string) => ({
        getRevision: async () => revisions.get(name) ?? null,
        compareAndSet: async (expected: string | null, next: ScenarioRevision) => {
          if (expected !== (revisions.get(name)?.revision ?? null)) return 'conflict';
          revisions.set(name, next);
          return 'committed';
        },
      }),
    },
  };
  let beforePageRead: (() => Promise<void>) | undefined;
  const fetcher: typeof fetch = (input, init) => handle(new Request(input, init), bindings, {
    now: NOW,
    fetchImpl: async (url, options) => {
      if (beforePageRead && options.method === 'GET' && new URL(url).pathname.includes('/foundry-temporary-object-sets/pages/')) {
        const edit = beforePageRead;
        beforePageRead = undefined;
        await edit();
      }
      return store.fetchImpl(url, options);
    },
  });
  const full = await token({ ...carReader, scope: scenarioScopes });
  const restricted = await token({ ...restrictedReader, scope: scenarioScopes });
  const otherClient = await token({ ...scenarioOtherClient, scope: scenarioScopes });
  const otherSubject = await token({ ...scenarioOtherSubject, scope: scenarioScopes });
  const scenarioRid = await createScenarioRevisionFixture(fetcher, rid, full);
  const original = revisions.get(scenarioRid)!.revision;
  bindings = { ...bindings, FOUNDRY_PRIVATE_SNAPSHOTS: fixture.config(scenarioRid, original) };
  const { body, pageToken } = await assertPrivateScenario(fetcher, rid, scenarioRid, { full, restricted, otherClient, otherSubject });

  const platform = createPlatformClient('https://yataverse.com', async () => restricted, undefined, fetcher);
  beforePageRead = () => editScenarioFixture(fetcher, rid, full, scenarioRid);
  await assert.rejects(OntologyObjectSets.load(platform, rid, { ...body, pageToken }, { scenarioRid }),
    { errorName: 'RestrictedOntologySnapshot' });
  assert.equal(beforePageRead, undefined);
  const revised = revisions.get(scenarioRid)!.revision;
  assert.notEqual(revised, original);
  bindings = { ...bindings, FOUNDRY_PRIVATE_SNAPSHOTS: fixture.config(scenarioRid, revised) };
  await assert.rejects(OntologyObjectSets.load(platform, rid, { ...body, pageToken }, { scenarioRid }),
    { errorName: 'InvalidPageToken' });
  const latest = await OntologyObjectSets.load(platform, rid, body, { scenarioRid });
  assert.equal(latest.data[0].label, 'revised');
});

test('stored Worker SQL results require the original OAuth client and a currently readable CAR', async () => {
  const first = stagedSnapshot();
  const replacement = buildOntologySnapshot({
    id: 'replacement-sql-car',
    objectTypes: [{ id: 'Child', key: ['id'], attributes: { id: 'string', label: 'string' } }],
    connectors: [{ id: 'children', objectType: 'Child' }],
    facts: [{ connectorId: 'children', id: 'old', label: 'replacement' }],
  });
  const store = fakeStore();
  for (const snapshot of [first, replacement]) {
    for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  }
  const bindings = { ...ENV, ...env, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: first.basisCid };
  const both = 'api:sql-queries-execute api:sql-queries-read';
  const reader = { subject: 'sql-reader', clientId: 'client-a' };
  const owner = await token({ ...reader, scope: both });
  const executeOnly = await token({ ...reader, scope: 'api:sql-queries-execute' });
  const readOnly = await token({ ...reader, scope: 'api:sql-queries-read' });
  const ontologyOnly = await token(reader);
  const otherClient = await token({ ...reader, clientId: 'client-b', scope: both });
  const otherSubject = await token({ ...reader, subject: 'another-reader', scope: both });
  const sdk = (bearer: string) => createPlatformClient('https://yataverse.com', async () => bearer, undefined,
    (input, init) => handle(new Request(input, init), bindings, { fetchImpl: store.fetchImpl, now: NOW }));
  await assertSavedSqlFormats(sdk(executeOnly), sdk(readOnly), "FROM Child WHERE id = 'old'", (id, accept) =>
    handle(new Request(`https://yataverse.com/api/v2/sqlQueries/${id}/getResults`, {
      headers: { authorization: `Bearer ${readOnly}`, accept },
    }), bindings, { fetchImpl: store.fetchImpl, now: NOW }));
  const endpoint = 'https://yataverse.com/api/v2/sqlQueries';
  const dispatch = (path, bearer = owner, options: RequestInit = {}, active = bindings) =>
    handle(new Request(endpoint + path, {
      ...options, headers: { authorization: `Bearer ${bearer}`, ...options.headers },
    }), active, { fetchImpl: store.fetchImpl, now: NOW });
  const query = "SELECT id, label FROM Child WHERE id = 'old'";
  for (const bearer of [readOnly, ontologyOnly]) {
    await assert.rejects(SqlQueries.execute(sdk(bearer), { query }), { errorName: 'ExecuteSqlQueryPermissionDenied' });
  }
  const execution = await dispatch('/execute', owner, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  assert.equal(execution.status, 200);
  const { queryId } = await execution.json();
  await assert.rejects(SqlQueries.getStatus(sdk(executeOnly), queryId), { errorName: 'GetStatusSqlQueryPermissionDenied' });
  await assert.rejects(SqlQueries.getResults(sdk(executeOnly), queryId), { errorName: 'GetResultsSqlQueryPermissionDenied' });
  await assert.rejects(SqlQueries.cancel(sdk(readOnly), queryId), { errorName: 'CancelSqlQueryPermissionDenied' });
  const operations = [
    ['getStatus', 'GET'], ['getResults', 'GET'], ['cancel', 'POST'],
  ] as const;
  const access = async (bearer, expectedStatus, expectedError, active = bindings) => {
    for (const [operation, method] of operations) {
      const response = await dispatch(`/${queryId}/${operation}`, bearer, { method }, active);
      assert.equal(response.status, expectedStatus, operation);
      assert.equal((await response.json()).errorName, expectedError, operation);
    }
  };
  await access(otherClient, 404, 'SqlQueryNotFound');
  await access(otherSubject, 404, 'SqlQueryNotFound');
  await access(owner, 404, 'SqlQueryNotFound', {
    ...bindings, FOUNDRY_ONTOLOGY_RID: 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222',
  });
  await access(owner, 403, 'ReadQueryInputsPermissionDenied', { ...bindings, FOUNDRY_SNAPSHOT_CID: replacement.basisCid });
  await access(owner, 451, 'SnapshotUnavailable', { ...bindings, READ_DENY_CIDS: first.blockCids.facts });
  await access(owner, 503, 'SnapshotUnavailable', { ...bindings, B2_PREFIX: 'independent-source/' });
  const oldStillApproved = {
    ...bindings, FOUNDRY_SNAPSHOT_CID: replacement.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: first.basisCid,
  };
  const result = await dispatch(`/${queryId}/getResults?format=json`, owner, {}, oldStillApproved);
  assert.equal(result.status, 200);
  assert.deepEqual((await result.json()).rows, [{ id: 'old', label: 'before' }]);
  const arrow = await dispatch(`/${queryId}/getResults?format=arrow`, owner);
  assert.equal(arrow.status, 200);
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await arrow.arrayBuffer())).rows, [{ id: 'old', label: 'before' }]);
  const canceled = await dispatch(`/${queryId}/cancel`, owner, { method: 'POST' });
  assert.equal(canceled.status, 204);
  assert.equal(await canceled.text(), '');
  const afterCancel = await dispatch(`/${queryId}/getResults`, owner);
  assert.equal(afterCancel.status, 200);
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await afterCancel.arrayBuffer())).rows, [{ id: 'old', label: 'before' }]);
});

test('Foundry v2 lists and resolves the configured ontology by name and RID', async () => {
  const bearer = await token();
  const listed = await get('?pageSize=1', bearer);
  assert.equal(listed.status, 200);
  assert.equal(listed.headers.get('cache-control'), 'no-store');
  const { data } = await listed.json();
  assert.equal(data.length, 1);
  assert.equal(data[0].rid, rid);
  for (const selector of ['yataverse', rid]) {
    const response = await get('/' + selector, bearer);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), data[0]);
  }
  assert.equal((await get('/unknown', bearer)).status, 404);
  assert.equal((await get('?pageToken=unrecognized', bearer)).status, 400);
});

test('Foundry metadata reflects the approved schema and returns structured missing-object errors', async () => {
  const snapshot = stagedSnapshot();
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const bindings = { ...ENV, ...env, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid };
  const bearer = await token();
  async function read(path: string, status = 200) {
    const response = await handle(new Request(base + path, { headers: { authorization: 'Bearer ' + bearer } }), bindings,
      { fetchImpl: store.fetchImpl, now: NOW });
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return body;
  }

  const { data: [ontology] } = await read('');
  assert.match(ontology.defaultBranchOntologyVersion, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(await read('/' + rid), ontology);
  const root = '/' + rid;
  const metadata = await read(root + '/fullMetadata');
  assert.deepEqual(metadata.ontology, ontology);
  assert.deepEqual(metadata.actionTypesFullMetadata, {});
  assert.equal(metadata.actionTypes[setLabel.apiName].parameters.label.displayName, 'label');
  assert.match(metadata.objectTypes.OntologySnapshot.objectType.properties.basisCid.rid, /\.property\.basisCid$/);
  const branch = await read(root + '/fullMetadata?branch=lab&includeActionTypeFullMetadata=true&includeDatasources=true');
  assert.deepEqual(branch.ontology, ontology);
  assert.deepEqual(branch.objectTypes.Child.objectType.datasources, []);
  assert.deepEqual(branch.actionTypesFullMetadata[setLabel.apiName].fullLogicRules, [{
    type: 'modifyObject', objectToModify: 'id',
    propertyArguments: { label: { type: 'parameterId', parameterId: 'label' } }, structPropertyArguments: {},
  }]);
  assert.equal(branch.actionTypesFullMetadata[staged.apiName], undefined);
  const invalid = await read(root + '/fullMetadata?includeDatasources=true&includeDatasources=false', 400);
  assert.equal(invalid.errorCode, 'INVALID_ARGUMENT');
  const first = await read(root + '/objectTypes?pageSize=1');
  assert.equal(first.data.length, 1);
  assert.ok(first.nextPageToken);
  const next = await read(root + '/objectTypes?pageSize=1&pageToken=' + encodeURIComponent(first.nextPageToken));
  assert.notEqual(first.data[0].apiName, next.data[0].apiName);
  assert.deepEqual(await read(root + '/objectTypes/Child'), metadata.objectTypes.Child.objectType);
  assert.equal((await read(root + '/objectTypes/missing', 404)).errorName, 'ObjectTypeNotFound');
  const missing = await read(root + '/objects/Child/no%2Fsuch%2Fkey', 404);
  assert.equal(missing.errorName, 'ObjectNotFound');
  assert.deepEqual(missing.parameters, { objectType: 'Child', primaryKey: { id: 'no/such/key' } });
});

test('Worker selects Ontology metadata and expands only modeled Action rules with read permission', async () => {
  const snapshot = stagedSnapshot();
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const functions = ['1.0.0', '2.0.0'].map(version => ({ apiName: 'childLabels', version, sql: 'SELECT label FROM Child' }));
  const bindings = { ...ENV, ...env, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_SQL_FUNCTIONS: JSON.stringify(functions) };
  const bearer = await token();
  const selected = {
    objectTypes: ['Child', 'missing'], linkTypes: ['children'], actionTypes: [setLabel.apiName, staged.apiName, 'missing'],
    queryTypes: ['childLabels', 'childLabels:1.0.0', 'childLabels:9.0.0', 'unknown'], interfaceTypes: [],
    includeActionTypeFullMetadata: true,
  };
  function send(path: string, auth: string, body?: unknown) {
    return handle(new Request(base + '/' + rid + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + auth, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), bindings, { fetchImpl: store.fetchImpl, now: NOW });
  }
  const response = await send('/metadata?branch=lab', bearer, selected);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(Object.keys(body.objectTypes).sort(), ['Child', 'Parent']);
  assert.deepEqual(body.objectTypes.Parent.linkTypes.map(link => link.apiName), ['children']);
  assert.deepEqual(Object.keys(body.actionTypes).sort(), [setLabel.apiName, staged.apiName].sort());
  assert.deepEqual(Object.keys(body.actionTypesFullMetadata), [setLabel.apiName]);
  assert.deepEqual(Object.fromEntries(Object.entries(body.queryTypes).map(([name, query]: [string, any]) => [name, query.version])),
    { childLabels: '2.0.0', 'childLabels:1.0.0': '1.0.0' });

  const full = await send('/actionTypes/' + setLabel.apiName + '/fullMetadata?branch=lab', bearer);
  assert.equal(full.status, 200);
  assert.deepEqual(await full.json(), body.actionTypesFullMetadata[setLabel.apiName]);
  assert.equal((await send('/actionTypes/' + staged.apiName + '/fullMetadata', bearer)).status, 404);
  const actionRid = body.actionTypes[setLabel.apiName].rid;
  const byRid = await send('/actionTypes/byRid/' + actionRid + '?branch=lab', bearer);
  assert.equal(byRid.status, 200);
  assert.deepEqual(await byRid.json(), body.actionTypes[setLabel.apiName]);
  const byRidBatch = await send('/actionTypes/getByRidBatch?branch=lab', bearer, {
    requests: [{ actionTypeRid: 'ri.actions.main.action-type.missing' }, { actionTypeRid: actionRid }],
  });
  assert.equal(byRidBatch.status, 200);
  assert.deepEqual(await byRidBatch.json(), { data: [body.actionTypes[setLabel.apiName]] });
  const fullRequests = { requests: [
    { actionType: staged.apiName }, { actionType: setLabel.apiName }, { actionType: 'unknown' },
  ] };
  const fullBatch = await send('/actionTypes/getFullMetadataBatch?branch=lab', bearer, fullRequests);
  assert.equal(fullBatch.status, 200);
  assert.deepEqual(await fullBatch.json(), { data: [body.actionTypesFullMetadata[setLabel.apiName]] });
  const fullList = await send('/actionTypesFullMetadata?branch=lab&objectTypeApiNames=Child&pageSize=1', bearer);
  assert.equal(fullList.status, 200);
  assert.deepEqual(await fullList.json(), { data: [body.actionTypesFullMetadata[setLabel.apiName]] });
  assert.equal((await send('/actionTypes/getFullMetadataBatch', await token({ scope: 'other' }), fullRequests)).status, 403);
  for (const requests of [[], [{ actionType: 1 }], Array.from({ length: 101 }, () => ({ actionType: setLabel.apiName }))]) {
    const invalidBatch = await send('/actionTypes/getFullMetadataBatch', bearer, { requests });
    assert.equal(invalidBatch.status, 400);
    assert.equal((await invalidBatch.json()).errorName, 'InvalidBatchRequest');
  }
  const pageUrl = '/actionTypes?branch=lab&pageSize=1';
  const first = await (await send(pageUrl, bearer)).json();
  assert.equal(first.data.length, 1);
  assert.ok(first.nextPageToken);
  const tail = await (await send(pageUrl + '&pageToken=' + encodeURIComponent(first.nextPageToken), bearer)).json();
  assert.notEqual(first.data[0].apiName, tail.data[0].apiName);
  const wrongBranch = await send('/actionTypes?pageSize=1&pageToken=' + encodeURIComponent(first.nextPageToken), bearer);
  assert.equal(wrongBranch.status, 400);
  assert.equal((await wrongBranch.json()).errorName, 'InvalidPageToken');
  assert.equal((await send('/metadata', await token({ scope: 'other' }), selected)).status, 403);
  assert.equal((await send('/metadata?branch=unknown', bearer, selected)).status, 404);
  const invalid = await send('/metadata', bearer, { ...selected, actionTypes: [null] });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).parameters.parameter, 'actionTypes');
});

test('Foundry v2 challenges unauthenticated clients and rejects invalid OAuth access tokens', async () => {
  const response = await get('/yataverse');
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('www-authenticate'), 'Bearer');
  const body = await response.json();
  assert.equal(body.errorCode, 'UNAUTHORIZED');
  assert.equal(body.errorName, 'MissingCredentials');
  assert.ok(body.errorInstanceId);
  const malformed = await get('', 'not-a-jwt');
  assert.equal(malformed.status, 401);
  assert.equal(malformed.headers.get('www-authenticate'), 'Bearer');
  assert.equal((await malformed.json()).errorName, 'Default:Unauthorized');
  const { privateKey: untrustedKey } = await generateKeyPair('ES256');
  for (const invalid of [
    { audience: 'https://other.example' }, { issuer: 'https://other.example' },
    { typ: 'JWT' }, { expiry: '0s' }, { key: untrustedKey },
  ]) {
    const rejected = await get('', await token(invalid));
    assert.equal(rejected.status, 401);
    assert.equal(rejected.headers.get('www-authenticate'), 'Bearer error="invalid_token"');
    const error = await rejected.json();
    assert.equal(error.errorName, 'Default:Unauthorized');
    assert.deepEqual(error.parameters, {});
  }
  assert.equal((await get('', await token({ scope: 'other' }))).status, 403);
  assert.equal((await get('', await token(), {})).status, 503);
});


test('Foundry v2 routes by credentials and ontology selector between OAuth and public reads', async () => {
  const publicName = 'device-app-v0.1-initial';
  const anonymous = await get();
  assert.equal(anonymous.status, 200);
  const { data } = await anonymous.json();
  assert.ok(data.some(({ apiName }) => apiName === publicName));
  assert.ok(!data.some(({ rid: listed }) => listed === rid));
  assert.equal((await get('/' + publicName)).status, 200);
  assert.equal((await get('/' + rid)).status, 401);
  // A token always selects the OAuth API: never downgraded to an anonymous read.
  assert.equal((await get('/' + publicName, await token())).status, 404);
  assert.equal((await get('/' + publicName, 'not-a-jwt')).status, 401);
  assert.equal((await get('', 'not-a-jwt')).status, 401);
  // Browser requests stay under the OAuth handler's origin policy.
  const browser = await handle(new Request(`${base}/${publicName}`, { headers: { origin: browserOrigin } }), env);
  assert.equal(browser.status, 403);
});


test('Palantir Platform SDK reads ontology discovery through the Worker', async () => {
  const bearer = await token();
  const requests = [];
  const client = createPlatformClient('https://yataverse.com', async () => bearer, undefined,
    async (input, init) => {
      const request = new Request(input, init);
      requests.push(new URL(request.url).pathname);
      return handle(request, env);
    });
  const listed = await OntologiesV2.list(client);
  assert.equal(listed.data?.length, 1);
  const ontology = await OntologiesV2.get(client, rid);
  assert.equal(ontology.rid, rid);
  assert.deepEqual(ontology, listed.data?.[0]);
  assert.deepEqual(requests, ['/api/v2/ontologies', '/api/v2/ontologies/' + rid]);
});


test('generated OSDK reads verified snapshots and imports a CAR with write authorization', async (t) => {
  const readExample = async name => buildOntologySnapshot(JSON.parse(
    await readFile(new URL('../examples/twin-schema/' + name, import.meta.url), 'utf8')));
  const [parent, snapshot] = await Promise.all(['spec.json', 'spec-v2.json'].map(readExample));
  const store = fakeStore();
  for (const [cid, bytes] of [...parent.blocks, ...snapshot.blocks]) store.objects.set('ipld/' + cid, bytes);
  const bindings = {
    ...ENV, ...env, MAX_BLOCK_BYTES: '16777216',
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid, FOUNDRY_PARENT_SNAPSHOT_CID: parent.basisCid,
    FOUNDRY_BROWSER_ORIGIN: browserOrigin,
  };
  const vmResource = { path: '/network/os/vm/', kind: 'page', lang: 'ja' };
  const deps = { now: NOW, fetchImpl: (url, init) => {
    if (url === 'https://awai.network/network/public-resources.json') {
      assert.equal(init.redirect, 'error');
      return Response.json({
        schema: 'awai.public.site.manifest.v1', origin: 'https://awai.network',
        resources: [vmResource, { path: '/network/os/', kind: 'page' }],
      });
    }
    return store.fetchImpl(url, init);
  } };
  const publicGraph = await handle(new Request('https://yataverse.com/ontology/graph?cid=' + snapshot.basisCid), bindings, deps);
  assert.equal(publicGraph.status, 200);
  assert.equal((await publicGraph.json()).basisCid, snapshot.basisCid);
  const bearer = await token();
  const output = join(import.meta.dirname, '..', '.agent-output');
  await mkdir(output, { recursive: true });
  const generated = await mkdtemp(join(output, 'yataverse-osdk-'));
  t.after(() => rm(generated, { recursive: true, force: true }));
  await generateYataverseSdk(generated, rid);
  const bundle = join(generated, 'snapshot.mjs');
  await build({
    entryPoints: [join(generated, 'index.ts')],
    outfile: bundle,
    format: 'esm',
    platform: 'node',
    bundle: true,
  });
  const { OntologySnapshot, countSnapshotQuads, forecastAwaiVm, getAwaiVmUiPolicy, importCar, listAwaiPublicResources } = await import(pathToFileURL(bundle).href);
  const client = createClient('https://yataverse.com', rid, async () => bearer, undefined,
    async (input, init) => {
      const request = new Request(input, init);
      const preflight = await handle(new Request(request.url, { method: 'OPTIONS', headers: {
        origin: browserOrigin,
        'access-control-request-method': request.method,
        'access-control-request-headers': [...request.headers.keys()].join(','),
      } }), bindings, deps);
      assert.equal(preflight.status, 204, [...request.headers.keys()].join(','));
      assert.equal(preflight.headers.get('access-control-allow-origin'), browserOrigin);
      request.headers.set('origin', browserOrigin);
      const response = await handle(request, bindings, deps);
      assert.equal(response.headers.get('access-control-allow-origin'), browserOrigin);
      assert.equal(response.headers.get('access-control-allow-credentials'), null);
      return response;
    });
  const page = await client(OntologySnapshot).fetchPage({ $pageSize: 1 });
  assert.equal(page.data.length, 1);
  assert.equal(page.data[0].basisCid, snapshot.basisCid);
  assert.equal(page.data[0].factCount, snapshot.stats.facts);
  const emptySet = await client(OntologySnapshot).where({ basisCid: { $in: [] } }).fetchPage();
  assert.deepEqual(emptySet.data.map(row => row.basisCid), [snapshot.basisCid]);
  const child = await client(OntologySnapshot).fetchOne(snapshot.basisCid);
  assert.equal(child.basisCid, snapshot.basisCid);
  const linked = await child.$link.parentSnapshot.fetchOne();
  assert.equal(linked.basisCid, parent.basisCid);
  assert.equal(linked.factCount, parent.stats.facts);
  const augmented = await client(OntologySnapshot).withProperties({
    parentBasis: base => base.pivotTo('parentSnapshot').selectProperty('basisCid'),
    parentFacts: base => base.pivotTo('parentSnapshot').selectProperty('factCount'),
  }).fetchOne(snapshot.basisCid, { $select: ['parentBasis', 'parentFacts'] });
  assert.deepEqual([augmented.parentBasis, augmented.parentFacts], [parent.basisCid, parent.stats.facts]);
  const snapshotLinks = [];
  for await (const link of client(OntologySnapshot).experimental_asyncIterLinks(['parentSnapshot'])) snapshotLinks.push(link);
  assert.deepEqual(snapshotLinks, [{
    linkType: 'parentSnapshot',
    source: { $apiName: 'OntologySnapshot', $primaryKey: snapshot.basisCid },
    target: { $apiName: 'OntologySnapshot', $primaryKey: parent.basisCid },
  }]);
  let conjureBulkRequest: Request | undefined;
  const conjureClient = createClient('https://yataverse.com', rid, async () => bearer, undefined, (input, init) => {
    const request = new Request(input, init);
    if (request.method === 'PUT') conjureBulkRequest = request.clone();
    return handle(request, bindings, deps);
  });
  const conjureTargets = [];
  const source = await conjureClient(OntologySnapshot).fetchOne(snapshot.basisCid);
  for await (const link of conjureClient(getBulkLinks).getBulkLinks([source], ['parentSnapshot'])) {
    conjureTargets.push(link.otherObjectPk);
  }
  assert.deepEqual(conjureTargets, [parent.basisCid]);
  assert.ok(conjureBulkRequest);
  assert.equal((await handle(conjureBulkRequest, { ...bindings, READ_DENY_CIDS: parent.blockCids.facts }, deps)).status, 451);
  const snapshotBulk = (settings = bindings) => loadLinksByType(createPlatformClient('https://yataverse.com', async () =>
    bearer, undefined, (input, init) => handle(new Request(input, init), settings, deps)), rid, 'OntologySnapshot', {
    primaryKeys: [snapshot.basisCid, parent.basisCid], links: ['parentSnapshot'],
  });
  assert.deepEqual(await snapshotBulk(), { data: [{
    sourceObject: { __apiName: 'OntologySnapshot', __primaryKey: snapshot.basisCid },
    linkedObjects: [{ linkType: 'parentSnapshot', targetObject: { __apiName: 'OntologySnapshot', __primaryKey: parent.basisCid } }],
  }] });
  await assert.rejects(snapshotBulk({ ...bindings, READ_DENY_CIDS: parent.blockCids.facts }), { statusCode: 451 });
  const snapshotObjectSetRequest = (operation, body) => new Request(base + '/yataverse/objectSets/' + operation, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const baseObjectSet = { type: 'base', objectType: 'OntologySnapshot' };
  const parentSet = { type: 'searchAround', objectSet: baseObjectSet, link: 'parentSnapshot' };
  const linksBody = { objectSet: baseObjectSet, links: ['parentSnapshot'] };
  const deniedCatalogLink = await handle(snapshotObjectSetRequest('loadLinks', linksBody),
    { ...bindings, READ_DENY_CIDS: parent.blockCids.facts }, deps);
  assert.equal(deniedCatalogLink.status, 451);
  const deniedRoot = await handle(snapshotObjectSetRequest('aggregate', { objectSet: baseObjectSet, aggregation: [{ type: 'count' }] }),
    { ...bindings, READ_DENY_CIDS: snapshot.blockCids.facts }, deps);
  assert.equal(deniedRoot.status, 451);
  // Loading the parent for traversal must not make it a published root in the same request.
  const parentOnly = await handle(snapshotObjectSetRequest('loadObjects', {
    objectSet: { type: 'subtract', objectSets: [parentSet, baseObjectSet] },
  }), bindings, deps);
  assert.equal(parentOnly.status, 200);
  assert.deepEqual((await parentOnly.json()).data.map(row => row.basisCid), [parent.basisCid]);
  const rootOnly = await handle(snapshotObjectSetRequest('loadObjects', {
    objectSet: { type: 'subtract', objectSets: [baseObjectSet, parentSet] },
  }), bindings, deps);
  assert.equal(rootOnly.status, 200);
  assert.deepEqual((await rootOnly.json()).data.map(row => row.basisCid), [snapshot.basisCid]);
  const directParent = await handle(snapshotObjectSetRequest('loadObjects', {
    objectSet: { type: 'filter', objectSet: baseObjectSet, where: { type: 'eq', field: 'basisCid', value: parent.basisCid } },
  }), bindings, deps);
  assert.equal(directParent.status, 200);
  assert.deepEqual((await directParent.json()).data, []);


  assert.equal(await client(countSnapshotQuads).executeFunction({ basisCid: child.basisCid }), snapshot.stats.quads);
  const scenarioJson = await readFile(new URL('../examples/awai-vm-forecast.json', import.meta.url), 'utf8');
  const estimate = JSON.parse(await client(forecastAwaiVm).executeFunction({ scenarioJson }));
  assert.equal(estimate.currency, 'JPY');
  assert.equal(estimate.periods['1month'].hours, 720);
  assert.equal(estimate.periods['1month'].net.toFixed(2), '683.47');
  await assert.rejects(client(forecastAwaiVm).executeFunction({ scenarioJson: '{}' }));
  const registry = JSON.parse(await client(listAwaiPublicResources).executeFunction({ pathPrefix: '/network/os/vm/' }));
  assert.deepEqual(registry.resources, [vmResource]);
  await assert.rejects(client(listAwaiPublicResources).executeFunction({ pathPrefix: 'https://example.net/' }));
  const ui = JSON.parse(await client(getAwaiVmUiPolicy).executeFunction({}));
  assert.equal(ui.headroom.criticalAtPercent, 95);
  assert.equal(ui.earnings.loss.label, '赤字');
  const executeCount = (basisCid, configuration = bindings) => handle(new Request(base + '/yataverse/queries/countSnapshotQuads/execute', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' },
    body: JSON.stringify({ parameters: { basisCid } }),
  }), configuration, deps);
  assert.equal((await executeCount(parent.basisCid)).status, 404);
  assert.equal((await executeCount(child.basisCid, { ...bindings, READ_DENY_CIDS: snapshot.blockCids.quads })).status, 451);

  const linkRequest = () => new Request(base + '/yataverse/objects/OntologySnapshot/' + child.basisCid + '/links/parentSnapshot', {
    headers: { authorization: 'Bearer ' + bearer },
  });
  const link = await handle(linkRequest(), bindings, deps);
  assert.equal(link.status, 200);
  assert.equal((await link.json()).data[0].basisCid, parent.basisCid);
  const hidden = await handle(linkRequest(), { ...bindings, FOUNDRY_PARENT_SNAPSHOT_CID: snapshot.basisCid }, deps);
  assert.deepEqual(await hidden.json(), { data: [], totalCount: '0' });
  const parentDenied = await handle(linkRequest(), { ...bindings, READ_DENY_CIDS: parent.blockCids.facts }, deps);
  assert.equal(parentDenied.status, 451);

  const blocked = await handle(new Request(base + '/yataverse/objects/OntologySnapshot', {
    headers: { authorization: 'Bearer ' + bearer },
  }), { ...bindings, READ_DENY_CIDS: snapshot.blockCids.facts }, deps);
  assert.equal(blocked.status, 451);

  const bytes = new TextEncoder().encode('generated OSDK action CAR');
  const carRoot = rawCid(bytes);
  const carBase64 = Buffer.from(encodeCarV1([carRoot], [{ cid: carRoot, bytes }])).toString('base64');
  const writable = { ...bindings, FOUNDRY_CAR_WRITER_CLIENT_ID: 'test-user' };
  const writeToken = await token({ scope: 'api:ontologies-read api:ontologies-write' });
  const actionRequest = (accessToken) => new Request(base + '/yataverse/actions/importCar/apply', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + accessToken, 'content-type': 'application/json' },
    body: JSON.stringify({ parameters: { carBase64 } }),
  });
  assert.equal((await handle(actionRequest(bearer), writable, deps)).status, 403);
  assert.equal((await handle(actionRequest(writeToken), bindings, deps)).status, 403);
  const browserWrite = actionRequest(writeToken);
  browserWrite.headers.set('origin', browserOrigin);
  assert.equal((await handle(browserWrite, writable, deps)).status, 403);

  let receiptCid;
  const writer = createClient('https://yataverse.com', rid, async () => writeToken, undefined,
    async (input, init) => {
      const response = await handle(new Request(input, init), writable, { ...deps, log() {} });
      receiptCid = response.headers.get('yataverse-receipt-cid');
      return response;
    });
  assert.equal((await writer(importCar).applyAction({ carBase64 }, { $validateOnly: true })).result, 'VALID');
  assert.equal(store.objects.has('ipld/' + carRoot), false);
  await writer(importCar).applyAction({ carBase64 });
  assert.deepEqual(store.objects.get('ipld/' + carRoot), Buffer.from(bytes));
  const digest = blockSetDigest([carRoot]);
  const receipt = envelopeFromDagCbor(store.objects.get('ipld/receipts/by-request/' + Buffer.from(digest).toString('hex')));
  assert.equal(envelopeToDagCbor(receipt).cid, receiptCid);
  await verifyReceipt(receipt, RECEIPT_KEY.keys, { kind: KIND.car, subject: rootsCommitment([carRoot]), contentDigest: digest });
  const firstReceiptCid = receiptCid;
  await writer(importCar).applyAction({ carBase64 });
  assert.equal(receiptCid, firstReceiptCid);
});


test('Foundry browser preflight fails closed for unknown origins, headers and Actions', async () => {
  const bindings = { ...env, FOUNDRY_BROWSER_ORIGIN: browserOrigin };
  const check = (origin, names, path = '') => handle(new Request(base + path, { method: 'OPTIONS', headers: {
    origin, 'access-control-request-method': 'POST', 'access-control-request-headers': names,
  } }), bindings);
  assert.equal((await check('https://unrelated.example', 'authorization')).headers.get('access-control-allow-origin'), null);
  assert.equal((await check(browserOrigin, 'authorization, x-unrecognized')).status, 403);
  assert.equal((await check(browserOrigin, 'authorization', '/yataverse/actions/importCar/apply')).status, 403);
  const denied = await handle(new Request(base, { headers: { origin: browserOrigin } }), env);
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
});

test('approved catalogs are readable by exact CID without changing the primary Foundry snapshot', async () => {
  const { verifiedCatalog } = await import('../examples/android-os/build.mts');
  const { buildCatalogSnapshot } = await import('../examples/yataverse-architecture/snapshot.mts');
  const snapshot = verifiedCatalog();
  const architecture = buildCatalogSnapshot();
  const primary = buildOntologySnapshot(JSON.parse(
    await readFile(new URL('../examples/twin-schema/spec.json', import.meta.url), 'utf8')));
  const store = fakeStore();
  for (const [cid, bytes] of [...primary.blocks, ...snapshot.blocks, ...architecture.blocks]) store.objects.set('ipld/' + cid, bytes);
  const bindings = {
    ...ENV, ...env, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: primary.basisCid,
    FOUNDRY_ADDITIONAL_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS: ` , ${architecture.basisCid} ,`,
  };
  const deps = { fetchImpl: store.fetchImpl, now: NOW };
  const bearer = await token();
  const objectRequest = (cid = '') => new Request(base + '/yataverse/objects/OntologySnapshot' + (cid ? '/' + cid : ''), {
    headers: { authorization: 'Bearer ' + bearer },
  });
  const listed = await handle(objectRequest(), bindings, deps);
  assert.equal(listed.status, 200);
  assert.deepEqual((await listed.json()).data.map(row => row.basisCid), [primary.basisCid]);
  const design = await handle(objectRequest(architecture.basisCid), bindings, deps);
  assert.equal(design.status, 200);
  assert.deepEqual(await design.json(), {
    __apiName: 'OntologySnapshot', __primaryKey: architecture.basisCid,
    basisCid: architecture.basisCid, factCount: 58,
  });
  assert.equal((await handle(objectRequest(architecture.basisCid), {
    ...bindings, FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS: undefined,
  }, deps)).status, 404);
  const registered = await handle(objectRequest(snapshot.basisCid), bindings, deps);
  assert.equal(registered.status, 200);
  assert.equal((await registered.json()).basisCid, snapshot.basisCid);
  assert.equal((await handle(objectRequest(snapshot.basisCid), {
    ...bindings, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: undefined,
  }, deps)).status, 404);
  assert.equal((await handle(objectRequest(snapshot.basisCid), {
    ...bindings, READ_DENY_CIDS: snapshot.blockCids.quads,
  }, deps)).status, 451);
  const count = await handle(new Request(base + '/yataverse/queries/countSnapshotQuads/execute', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' },
    body: JSON.stringify({ parameters: { basisCid: snapshot.basisCid } }),
  }), bindings, deps);
  assert.equal(count.status, 200);
  assert.equal((await count.json()).value, snapshot.stats.quads);
  const filtered = await handle(new Request(base + '/yataverse/objectSets/loadObjects', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' },
    body: JSON.stringify({ objectSet: { type: 'filter',
      objectSet: { type: 'base', objectType: 'OntologySnapshot' },
      where: { type: 'eq', field: 'basisCid', value: snapshot.basisCid },
    } }),
  }), bindings, deps);
  assert.equal(filtered.status, 200);
  assert.deepEqual((await filtered.json()).data.map(row => row.basisCid), [snapshot.basisCid]);
  const client = createClient('https://yataverse.com', rid, async () => bearer, undefined,
    (input, init) => handle(new Request(input, init), bindings, deps));
  const snapshotType = { type: 'object', apiName: 'OntologySnapshot' } as any;
  const keys = [primary.basisCid, snapshot.basisCid, architecture.basisCid].sort();
  const unpublished = rawCid(new TextEncoder().encode('not approved for the Foundry catalog'));
  const selected = client(snapshotType).where({ basisCid: { $in: [...keys, unpublished] } });
  const projection = { $select: ['basisCid'] as const, $orderBy: { basisCid: 'asc' as const }, $pageSize: 2 as const };
  const page1 = await selected.fetchPage(projection);
  assert.ok(page1.nextPageToken);
  const page2 = await selected.fetchPage({ ...projection, $nextPageToken: page1.nextPageToken });
  assert.equal(page2.nextPageToken, undefined);
  assert.deepEqual([...page1.data, ...page2.data].map(row => row.basisCid), keys);
  assert.equal(page1.data[0].factCount, undefined);
  assert.equal((await selected.aggregate({ $select: { $count: 'unordered' } })).$count, keys.length);
  assert.deepEqual((await client(snapshotType).fetchPage()).data.map(row => row.basisCid), [primary.basisCid]);
  const tempBindings = { ...bindings, FOUNDRY_TEMPORARY_OBJECT_SET_KEY: randomBytes(32).toString('base64url') };
  const writer = await token({ scope: 'api:ontologies-read api:ontologies-write' });
  const temporaryClient = (nextBearer: string, overrides = {}) => createClient(
    'https://yataverse.com', rid, async () => nextBearer, undefined,
    (input, init) => handle(new Request(input, init), { ...tempBindings, ...overrides }, deps),
  );
  const writing = temporaryClient(writer);
  const setRid = await createAndFetchTempObjectSetRid(writing,
    writing(snapshotType).where({ basisCid: snapshot.basisCid }));
  const reading = temporaryClient(bearer);
  const hydrated = hydrateObjectSetFromRid(reading, snapshotType, setRid);
  assert.deepEqual((await hydrated.fetchPage()).data.map(row => row.basisCid), [snapshot.basisCid]);
  const denied = temporaryClient(bearer, { READ_DENY_CIDS: snapshot.blockCids.quads });
  await assert.rejects(hydrateObjectSetFromRid(denied, snapshotType, setRid).fetchPage(),
    error => error.statusCode === 451);
  // Revoking publication prevents reuse of the saved selector.
  const unpublishedClient = temporaryClient(bearer, { FOUNDRY_ADDITIONAL_SNAPSHOT_CID: undefined });
  assert.deepEqual((await hydrateObjectSetFromRid(unpublishedClient, snapshotType, setRid).fetchPage()).data, []);
  const sqlToken = await token({ scope: 'api:ontologies-read api:sql-queries-execute' });
  const execute = (overrides = {}, jwt = sqlToken, query = 'SELECT basisCid, factCount FROM saved') => {
    const platform = createPlatformClient('https://yataverse.com', async () => jwt, undefined,
      (input, init) => handle(new Request(input, init), { ...tempBindings, ...overrides }, deps));
    return SqlQueries.executeOntology(platform, {
      ontologyIdentifier: 'yataverse',
      query,
      tableProviders: { saved: { type: 'reference', reference: setRid } },
    }, { preview: true });
  };
  const arrow = await execute();
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await arrow.arrayBuffer())).rows, [{
    basisCid: snapshot.basisCid, factCount: snapshot.stats.facts,
  }]);
  const unicodeQuery = `SELECT LENGTH(CONCAT('💡', basisCid)) AS n,
    SUBSTRING(CONCAT('💡', basisCid), 1, 1) AS firstChar,
    CONCAT('💡', basisCid) LIKE '_b%' AS matches FROM saved`;
  const unicode = await execute({}, sqlToken, unicodeQuery);
  const unicodeResult = decodeArrowIpcStream(new Uint8Array(await unicode.arrayBuffer()));
  assert.deepEqual(unicodeResult.schema.map(field => field.type), ['Int32', 'Utf8', 'Bool']);
  assert.deepEqual(unicodeResult.rows, [{ n: snapshot.basisCid.length + 1, firstChar: '💡', matches: true }]);
  await assert.rejects(execute({ READ_DENY_CIDS: snapshot.blockCids.quads }), error => error.statusCode === 451);
  const anotherSubject = await token({ subject: 'unrelated', scope: 'api:ontologies-read api:sql-queries-execute' });
  await assert.rejects(execute({}, anotherSubject), error => error.statusCode === 404);
  const unavailableSnapshot = await execute({ FOUNDRY_ADDITIONAL_SNAPSHOT_CID: undefined });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await unavailableSnapshot.arrayBuffer())).rows, []);


  const sql = await handle(new Request('https://yataverse.com/ontology/sql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      basisCid: snapshot.basisCid,
      query: "SELECT star_count FROM android_repository_observation WHERE repository_id = 'lineage-virtio-arm64'",
    }),
  }), bindings, deps);
  const result = await sql.json();
  assert.equal(sql.status, 200, JSON.stringify(result));
  assert.deepEqual(result.result.rows, [{ star_count: 0 }]);
});

test('generated OSDK reads the merged Android module QA catalog through the OAuth Worker', async () => {
  const { androidModuleRid, verifyAndroidModuleRead } = await import('./osdk/android-module-production-read.mts');
  const path = '/' + androidModuleRid;
  const bearer = await token();
  assert.equal((await get(path + '/fullMetadata')).status, 401);
  assert.equal((await get(path + '/fullMetadata', await token({ scope: 'other' }))).status, 403);
  assert.equal((await get(path + '/actions/request-module-validation', bearer)).status, 404);
  const result = await verifyAndroidModuleRead(join(import.meta.dirname, '..', '.agent-output'),
    async () => bearer, async (input, init) => {
      const request = new Request(input, init);
      const response = await handle(request, env);
      assert.equal(response.status, 200, request.method + ' ' + new URL(request.url).pathname);
      return response;
    });
  assert.equal(result.product, 'Itonami');
  assert.equal(result.qaIds.length, 4);
  assert.equal(result.evidenceIds.length, 11);
  assert.equal(result.demoCounts.AndroidDemoCase, 15);
  assert.equal(result.demoCounts.AndroidDemoCaseEvidence, 25);
  assert.equal(result.demoCounts.AndroidEmulatorSbom, 3);
  assert.equal(result.demoCounts.AndroidDemoPerformance, 13);
});

test('official SDK Worker Object Set reads paginate, project, aggregate, and traverse authorized catalog data', async () => {
  const ontology = 'ri.ontology.yataverse.ontology.awai-7735hs-distribution';
  const authorization = await token();
  const fetcher: typeof fetch = (input, init) => handle(new Request(input, init), env);
  const client = createClient('https://yataverse.com', ontology, async () => authorization, undefined, fetcher);
  const stages = { type: 'object', apiName: 'AndroidReleaseStage' } as any;
  const all = await client(stages).fetchPage();
  assert.ok(all.data.length >= 2);
  const stageMetadata = await get(`/${ontology}/objectTypes/AndroidReleaseStage/fullMetadata?preview=true`, authorization);
  assert.equal(stageMetadata.status, 200);
  const stageRid = (await stageMetadata.json()).objectType.rid;
  const sqlBearer = await token({ scope: 'api:ontologies-read api:sql-queries-execute' });
  const sqlPlatform = createPlatformClient('https://yataverse.com', async () => sqlBearer, undefined, fetcher);
  const catalogSql = await SqlQueries.executeOntology(sqlPlatform, {
    ontologyIdentifier: ontology, query: `SELECT stageId FROM ${stageRid} ORDER BY stageId`, rowLimit: 1,
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await catalogSql.arrayBuffer())).rows,
    [{ stageId: all.data.map(row => row.stageId).sort()[0] }]);
  const objectSet = client(stages).where({ stageId: { $in: all.data.map(row => row.$primaryKey) } });
  const sort = { $orderBy: { stageId: 'desc' as const }, $select: ['stageId'] as const, $pageSize: 1 as const };
  const first = await objectSet.fetchPage(sort);
  assert.ok(first.nextPageToken);
  const next = await objectSet.fetchPage({ ...sort, $nextPageToken: first.nextPageToken });
  const expected = all.data.map(row => row.stageId).sort().reverse();
  assert.deepEqual([first.data[0].stageId, next.data[0].stageId], expected.slice(0, 2));
  const store = fakeStore();
  const bindings = { ...ENV, ...env, FOUNDRY_TEMPORARY_OBJECT_SET_KEY: randomBytes(32).toString('base64url') };
  const list = async (pageToken?: string) => {
    const url = new URL(`${base}/${ontology}/objects/AndroidReleaseStage`);
    url.search = new URLSearchParams({ snapshot: 'true', pageSize: '1', orderBy: 'stageId:desc',
      excludeRid: 'true', select: 'stageId', ...(pageToken ? { pageToken } : {}) }).toString();
    const response = await handle(new Request(url, { headers: { authorization: `Bearer ${authorization}` } }),
      bindings, { now: NOW, fetchImpl: store.fetchImpl });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };
  const snapshotFirst = await list();
  assert.match(snapshotFirst.nextPageToken, /^ys1\./);
  const snapshotNext = await list(snapshotFirst.nextPageToken);
  assert.deepEqual([snapshotFirst.data[0].stageId, snapshotNext.data[0].stageId], expected.slice(0, 2));
  assert.equal(snapshotFirst.data[0].__rid, undefined);
  const searchPlatform = createPlatformClient('https://yataverse.com', async () => authorization, undefined, fetcher);
  const match = await searchObjects(searchPlatform, ontology, stages.apiName, {
    select: ['stageId'], selectV2: [], where: { type: 'eq', field: 'stageId', value: 'transfer' },
  });
  assert.deepEqual(match.data.map(row => row.stageId), ['transfer']);
  assert.ok(Object.keys(all.data[0]).some(key => !key.startsWith('$') && key !== 'stageId'));
  assert.deepEqual(Object.keys(first.data[0]).filter(key => !key.startsWith('$')), ['stageId']);
  const count = await objectSet.aggregate({ $select: { $count: 'unordered' } });
  assert.equal(count.$count, all.data.length);

  const transfer = client(stages).where({ stageId: 'transfer' });
  const links = [];
  for await (const link of transfer.experimental_asyncIterLinks(['attempts'])) links.push(link);
  assert.deepEqual(links, [{
    source: { $apiName: 'AndroidReleaseStage', $primaryKey: 'transfer' },
    target: { $apiName: 'AndroidReleaseAttempt', $primaryKey: 'transfer-readback-01' },
    linkType: 'attempts',
  }]);

  const platform = createPlatformClient('https://yataverse.com', async () => authorization, undefined, fetcher);
  const mixed = await OntologyObjectSets.loadMultipleObjectTypes(platform, ontology, {
    objectSet: {
      type: 'union',
      objectSets: [
        { type: 'base', objectType: 'AndroidReleaseStage' },
        { type: 'base', objectType: 'AndroidReleaseAttempt' },
      ],
    },
    select: [], selectV2: [], excludeRid: true,
  }, { preview: true });
  assert.deepEqual(new Set(mixed.data.map(row => row.$apiName)), new Set(['AndroidReleaseStage', 'AndroidReleaseAttempt']));
  assert.ok(mixed.data.every(row => typeof row.$primaryKey === 'string' && !('__apiName' in row) && !('$rid' in row)));
  assert.deepEqual(mixed.interfaceToObjectTypeMappingsV2, {});
  assert.deepEqual(mixed.propertySecurities, []);
  const sqlToken = await token({ scope: 'api:ontologies-read api:sql-queries-execute' });
  const sql = createPlatformClient('https://yataverse.com', async () => sqlToken, undefined, fetcher);
  const sqlResponse = await SqlQueries.executeOntology(sql, {
    ontologyIdentifier: ontology,
    query: 'SELECT selected.stageId, stage.stageId AS original FROM selected JOIN AndroidReleaseStage stage ON selected.stageId = stage.stageId',
    tableProviders: { selected: { type: 'filter', objectSet: { type: 'base', objectType: 'AndroidReleaseStage' },
      where: { type: 'eq', field: 'stageId', value: 'transfer' } } },
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await sqlResponse.arrayBuffer())).rows,
    [{ stageId: 'transfer', original: 'transfer' }]);

  const post = (operation: string, body: object, bearer = authorization) => handle(new Request(
    `${base}/${ontology}/objectSets/${operation}`,
    { method: 'POST', headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' }, body: JSON.stringify(body) },
  ), env);
  assert.equal((await post('aggregate', {}, await token({ scope: 'other' }))).status, 403);
  const baseSet = { type: 'base', objectType: 'AndroidReleaseStage' };
  for (const body of [
    { objectSet: { type: 'filter', objectSet: baseSet, where: { type: 'regex', field: 'stageId', value: '[' } } },
    { objectSet: baseSet, snapshot: 'true' },
    { objectSet: baseSet, selectV2: [null] },
    { objectSet: baseSet, pageSize: '1' },
  ]) assert.equal((await post('loadObjects', body)).status, 400, JSON.stringify(body));
  const snapshot = await post('loadObjects', { objectSet: baseSet, snapshot: true });
  assert.equal(snapshot.status, 200);
  assert.ok((await snapshot.json()).data.length);
  assert.equal((await post('loadObjects', { objectSet: { type: 'base', objectType: 'constructor' } })).status, 404);
  const mismatchedPage = await post('loadObjects', { objectSet: baseSet, pageToken: first.nextPageToken, pageSize: 1 });
  assert.equal(mismatchedPage.status, 400);
  assert.equal((await mismatchedPage.json()).errorName, 'InvalidPageToken');
});

test('authenticated Foundry worker exposes 7735HS release evidence and typed measurements', async () => {
  const shipment = '/awai-7735hs-distribution';
  const bearer = await token();
  const stage = shipment + '/objects/AndroidReleaseStage/transfer';
  assert.equal((await get(stage)).status, 401);
  assert.equal((await get(stage, await token({ scope: 'other' }))).status, 403);
  const metadata = await get(shipment + '/fullMetadata', bearer);
  assert.equal(metadata.status, 200);
  const definition = await metadata.json();
  assert.deepEqual(definition.actionTypes, {});
  assert.equal(definition.objectTypes.AndroidReleaseMeasurement.objectType.properties.value.dataType.type, 'integer');
  const attempts = await get(stage + '/links/attempts?pageSize=10', bearer);
  assert.equal(attempts.status, 200);
  assert.deepEqual((await attempts.json()).data.map(row => row.attemptId), ['transfer-readback-01']);
  const attempt = shipment + '/objects/AndroidReleaseAttempt/transfer-readback-01';
  const durations = await get(attempt + '/links/measurements?pageSize=10', bearer);
  assert.equal(durations.status, 200);
  assert.deepEqual((await durations.json()).data.map(row => [row.metric, row.value, row.unit]), [['run-duration', 9924, 'ms']]);
  const evidence = await get(attempt + '/links/evidence/awai-release-timing', bearer);
  assert.equal(evidence.status, 200);
  assert.match((await evidence.json()).url, /AWAI-4259$/);
  const plan = shipment + '/objects/AndroidReleaseOptimizationPlan/apex-scratch-layout';
  assert.equal((await get(plan)).status, 401);
  const planResult = await get(plan, bearer);
  assert.equal(planResult.status, 200);
  assert.equal((await planResult.json()).status, 'proposed');
  const observations = await get(plan + '/links/observations?pageSize=10', bearer);
  assert.equal(observations.status, 200);
  assert.deepEqual((await observations.json()).data.map(row => row.attemptId),
    ['apex-extraction-observed', 'apex-rebuild-observed']);

});

test('loopback and Tauri WebView origins may read through the Worker; others get no ACAO (item 538)', async () => {
  const preflight = (origin, method = 'GET', names = 'authorization, content-type, fetch-user-agent, x-osdk-request-context', path = '') =>
    handle(new Request(base + path, { method: 'OPTIONS', headers: {
      origin, 'access-control-request-method': method, 'access-control-request-headers': names,
    } }), env);
  const bearer = await token();
  for (const origin of ['http://127.0.0.1:5173', 'http://localhost:1420', 'http://localhost', 'tauri://localhost', 'http://tauri.localhost']) {
    const answered = await preflight(origin);
    assert.equal(answered.status, 204, origin);
    assert.equal(answered.headers.get('access-control-allow-origin'), origin);
    assert.match(answered.headers.get('vary'), /\bOrigin\b/);
    assert.equal(answered.headers.get('access-control-allow-methods'), 'GET, POST');
    assert.match(answered.headers.get('access-control-allow-headers'), /authorization/);
    assert.match(answered.headers.get('access-control-allow-headers'), /content-type/);
    assert.match(answered.headers.get('access-control-allow-headers'), /fetch-user-agent/);
    assert.match(answered.headers.get('access-control-allow-headers'), /x-osdk-request-context/);
    const read = await handle(new Request(base, { headers: { origin, authorization: 'Bearer ' + bearer } }), env);
    assert.equal(read.status, 200, origin);
    assert.equal(read.headers.get('access-control-allow-origin'), origin);
    // The OAuth bearer is still required; the browser can read the 401.
    const anonymous = await handle(new Request(base, { headers: { origin } }), env);
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.headers.get('access-control-allow-origin'), origin);
    // Actions stay closed to browser pages on the public Worker.
    assert.equal((await preflight(origin, 'POST', 'authorization', '/yataverse/actions/importCar/apply')).status, 403);
  }
  for (const origin of ['https://localhost:5173', 'http://localhost.evil.example', 'http://127.0.0.1.evil.example', 'http://evil.example',
    'null', 'tauri://evil', 'http://tauri.localhost:8080', 'https://tauri.localhost', 'http://localhost:5173/']) {
    const refused = await preflight(origin);
    assert.equal(refused.status, 403, origin);
    assert.equal(refused.headers.get('access-control-allow-origin'), null, origin);
    const read = await handle(new Request(base, { headers: { origin, authorization: 'Bearer ' + bearer } }), env);
    assert.equal(read.status, 403, origin);
    assert.equal(read.headers.get('access-control-allow-origin'), null, origin);
  }
});

test('official OSDK searches a vector property within the authorized CAR branch', async () => {
  const embedding = { type: 'object', apiName: 'Embedding' } as const;
  const branch = 'ri.branch..branch.vectors';
  const snapshot = buildOntologySnapshot({
    id: 'worker-vector-test',
    objectTypes: [{
      id: embedding.apiName, name: 'Embedding', key: ['id'],
      attributes: { id: 'string', vector: 'vector<2,DOT_PRODUCT>', category: 'string' },
    }],
    connectors: [{ id: 'vectors', objectType: embedding.apiName }],
    facts: [
      { connectorId: 'vectors', id: 'a', category: 'selected', vector: [1, 0] },
      { connectorId: 'vectors', id: 'b', category: 'selected', vector: [2, 0] },
      { connectorId: 'vectors', id: 'c', category: 'excluded', vector: [3, 0] },
    ],
    branches: { vectors: { rid: branch, modifies: [
      { objectType: embedding.apiName, primaryKey: 'a', properties: { vector: [4, 0] } },
    ] } },
  });
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const bindings = { ...ENV, ...env, FOUNDRY_SNAPSHOT_CID: snapshot.basisCid, MAX_BLOCK_BYTES: '16777216' };
  const fetcher: typeof fetch = (input, init) => handle(new Request(input, init), bindings, { now: NOW, fetchImpl: store.fetchImpl });
  const bearer = await token();
  const origin = 'https://yataverse.com';
  const makeClient = (branch?: string) => createClient(origin, rid, async () => bearer,
    branch ? { UNSTABLE_DO_NOT_USE_BRANCH: branch } : undefined, fetcher);
  const nearest = (of: ReturnType<typeof makeClient>) => of(embedding).where({ category: 'selected' })
    .nearestNeighbors([1, 0], 2, 'vector');
  const first = await nearest(makeClient()).fetchPage({ $pageSize: 1, $orderBy: 'relevance' });
  assert.deepEqual(first.data.map(row => [row.$primaryKey, row.$score, row.vector]), [['b', 3, undefined]]);
  assert.ok(first.nextPageToken);
  const second = await nearest(makeClient()).fetchPage({ $pageSize: 1, $orderBy: 'relevance', $nextPageToken: first.nextPageToken });
  assert.deepEqual(second.data.map(row => row.$primaryKey), ['a']);
  const selected = await nearest(makeClient(branch)).fetchPage({ $orderBy: 'relevance', $select: ['vector'] });
  assert.deepEqual(selected.data.map(row => [row.$primaryKey, row.vector, row.$score]), [['a', [4, 0], 5], ['b', [2, 0], 3]]);
  assert.equal((await makeClient()(embedding).fetchOne('a')).vector, undefined);
  assert.deepEqual((await makeClient()(embedding).fetchOne('a', { $select: ['vector'] })).vector, [1, 0]);

  const noRead = await token({ scope: 'api:ontologies-write' });
  const unauthorized = createClient(origin, rid, async () => noRead, undefined, fetcher);
  await assert.rejects(nearest(unauthorized).fetchPage({ $orderBy: 'relevance' }), { statusCode: 403 });
  const denied = createClient(origin, rid, async () => bearer, undefined,
    (input, init) => handle(new Request(input, init), { ...bindings, READ_DENY_CIDS: snapshot.blockCids.facts },
      { now: NOW, fetchImpl: store.fetchImpl }));
  await assert.rejects(nearest(denied).fetchPage(), { statusCode: 451 });
});

test('official OSDK and Platform Search filter geography in the authorized Worker branch', async () => {
  const asset = { type: 'object', apiName: 'GeographicAsset' } as const;
  const branch = 'ri.branch..branch.spatial';
  const box = (west: number, south: number, east: number, north: number) => ({ type: 'Polygon',
    coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] });
  const snapshot = buildOntologySnapshot({
    id: 'worker-spatial-test',
    objectTypes: [{
      id: asset.apiName, name: 'Geographic Asset', key: ['id'],
      attributes: { id: 'string', point: 'geopoint', area: 'geoshape' },
    }],
    connectors: [{ id: 'assets', objectType: asset.apiName }],
    facts: [
      { connectorId: 'assets', id: 'a', point: '0,179', area: box(176, -2, 179.9, 2) },
      { connectorId: 'assets', id: 'b', point: { type: 'Point', coordinates: [-179, 0] }, area: box(-179.9, -2, -176, 2) },
      { connectorId: 'assets', id: 'c', point: '0,0',
        area: '{"type":"LineString","coordinates":[[-2,0],[2,0]]}' },
    ],
    branches: { spatial: { rid: branch, modifies: [
      { objectType: asset.apiName, primaryKey: 'c', properties: { point: '0,178' } },
    ] } },
  });
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const bindings = { ...ENV, ...env, FOUNDRY_SNAPSHOT_CID: snapshot.basisCid, MAX_BLOCK_BYTES: '16777216' };
  const fetcher: typeof fetch = (input, init) => handle(new Request(input, init), bindings, { now: NOW, fetchImpl: store.fetchImpl });
  const bearer = await token();
  const origin = 'https://yataverse.com';
  const makeClient = (branch?: string) => createClient(origin, rid, async () => bearer,
    branch ? { UNSTABLE_DO_NOT_USE_BRANCH: branch } : undefined, fetcher);
  const onDateLine = (of: ReturnType<typeof makeClient>) => of(asset).where({ point: { $within: [170, -10, -170, 10] } });
  const first = await onDateLine(makeClient()).fetchPage({ $pageSize: 1 });
  assert.deepEqual(first.data.map(row => [row.$primaryKey, row.point]), [['a', { type: 'Point', coordinates: [179, 0] }]]);
  assert.ok(first.nextPageToken);
  const next = await onDateLine(makeClient()).fetchPage({ $nextPageToken: first.nextPageToken, $pageSize: 1 });
  assert.deepEqual(next.data.map(row => row.$primaryKey), ['b']);
  assert.deepEqual((await onDateLine(makeClient(branch)).fetchPage()).data.map(row => row.$primaryKey), ['a', 'b', 'c']);
  assert.deepEqual((await makeClient()(asset).where({ area: { $intersects: [-0.5, -0.5, 0.5, 0.5] } }).fetchPage()).data
    .map(row => row.$primaryKey), ['c']);
  const platform = createPlatformClient(origin, async () => bearer, undefined, fetcher);
  const raw = await searchObjects(platform, rid, asset.apiName, {
    where: { type: 'geoShapeV2', field: 'area', spatialFilterMode: 'DISJOINT',
      geometry: { type: 'geoJson', geoJson: JSON.stringify(box(-0.5, -0.5, 0.5, 0.5)) } },
    selectV2: [{ type: 'primaryKeyProperty' }],
  });
  assert.deepEqual(raw.data.map(row => row.__primaryKey), ['a', 'b']);
  await assert.rejects(searchObjects(platform, rid, asset.apiName, {
    where: { type: 'withinDistanceOf', field: 'point',
      value: { center: { type: 'Point', coordinates: [0, 0] }, distance: { value: -1, unit: 'METERS' } } },
    selectV2: [{ type: 'primaryKeyProperty' }],
  }), { statusCode: 400, errorName: 'UnsupportedSearchFilter' });
  const deniedClient = createClient(origin, rid, async () => bearer, undefined,
    (input, init) => handle(new Request(input, init), { ...bindings, READ_DENY_CIDS: snapshot.blockCids.facts },
      { now: NOW, fetchImpl: store.fetchImpl }));
  await assert.rejects(onDateLine(deniedClient).fetchPage(), { statusCode: 451 });
});

test('official OSDK reads and aggregates Interface Object Sets from the approved Worker CAR', async () => {
  const namedPart = { type: 'interface', apiName: 'NamedPart' } as const;
  const definition = { type: 'interfaceBase', interfaceType: namedPart.apiName } as const;
  const input = {
    id: 'interface-worker-test',
    interfaces: [
      { id: namedPart.apiName, properties: { identifier: 'string', label: 'string', score: 'integer' } },
      { id: 'UnusedInterface', properties: { identifier: 'string' } },
    ],
    objectTypes: [
      {
        id: 'Device', name: 'Device', key: ['serial'],
        attributes: { serial: 'string', display: 'string', detail: 'string', rating: 'integer' },
        implements: [namedPart.apiName], propertyMapping: { NamedPart: { identifier: 'serial', label: 'display', score: 'rating' } },
      },
      {
        id: 'Component', name: 'Component', key: ['part'], attributes: { part: 'string', label: 'string', rank: 'integer' },
        implements: [namedPart.apiName], propertyMapping: { NamedPart: { identifier: 'part', score: 'rank' } },
      },
    ],
    connectors: [{ id: 'devices', objectType: 'Device' }, { id: 'components', objectType: 'Component' }],
    facts: [
      { connectorId: 'devices', serial: 'a', display: 'Alpha', detail: 'Device-only property', rating: 2 },
      { connectorId: 'components', part: 'b', label: 'Beta', rank: 8 },
    ],
  };
  const snapshot = buildOntologySnapshot(input);
  const replacement = buildOntologySnapshot({ ...input,
    facts: input.facts.map(row => row.serial === 'a' ? { ...row, display: 'Aardvark' } : row) });
  const store = fakeStore();
  for (const [cid, bytes] of [...snapshot.blocks, ...replacement.blocks]) store.objects.set('ipld/' + cid, bytes);
  const bindings = {
    ...ENV, ...env, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_TEMPORARY_OBJECT_SET_KEY: randomBytes(32).toString('base64url'),
  };
  const bearer = await token();
  const fetcher = (nextBindings = bindings) => (input: RequestInfo | URL, init?: RequestInit) =>
    handle(new Request(input, init), nextBindings, { fetchImpl: store.fetchImpl, now: NOW });
  const connection = (nextBindings = bindings) =>
    createClient('https://yataverse.com', rid, async () => bearer, undefined, fetcher(nextBindings));
  const platform = (credential = bearer) => createPlatformClient('https://yataverse.com', async () => credential, undefined, fetcher());

  const direct = { preview: true, select: ['label'], orderBy: 'p.label:asc' };
  const listDirect = await OntologyInterface.listObjectsForInterface(platform(), rid, 'NamedPart', direct);
  assert.equal(listDirect.totalCount, '2');
  assert.deepEqual(listDirect.data.map(row => [row.__apiName, row.label ?? row.display, row.detail, row.rating, row.rank]),
    [['Device', 'Alpha', undefined, undefined, undefined], ['Component', 'Beta', undefined, undefined, undefined]]);
  const requested = {
    selectedInterfacePropertyTypes: ['label'], selectedSharedPropertyTypes: [], selectedObjectTypes: [],
    otherInterfaceTypes: [], augmentedProperties: { Device: ['detail'] },
    augmentedSharedPropertyTypes: {}, augmentedInterfacePropertyTypes: {},
  };
  const matchDirect = await OntologyInterface.search(platform(), rid, 'NamedPart',
    { ...requested, where: { type: 'lt', field: 'score', value: 5 } }, { preview: true });
  assert.equal(matchDirect.totalCount, '1');
  assert.deepEqual(matchDirect.data.map(row => [row.__primaryKey, row.display, row.detail, row.rating]),
    [['a', 'Alpha', 'Device-only property', undefined]]);
  const sumDirect = await OntologyInterface.aggregate(platform(), rid, 'NamedPart',
    { aggregation: [{ type: 'sum', field: 'score', name: 'total' }], groupBy: [] }, { preview: true });
  assert.equal(Number(sumDirect.data[0].metrics[0].value), 10);
  await assert.rejects(OntologyInterface.search(platform(), rid, 'NamedPart', {
    ...requested, where: { type: 'eq', field: 'detail', value: 'Device-only property' },
  }, { preview: true }), { statusCode: 400 });
  await assert.rejects(OntologyInterface.listObjectsForInterface(platform(await token({ scope: 'api:functions-read' })),
    rid, 'NamedPart', direct), { statusCode: 403 });
  await assert.rejects(OntologyInterface.listObjectsForInterface(platform(), rid, 'NamedPart', { ...direct, branch: 'missing' }),
    { statusCode: 404, errorName: 'OntologyBranchNotFound' });
  const anonymous = await fetcher()('https://yataverse.com/api/v2/ontologies/' + rid + '/interfaces/NamedPart');
  assert.equal(anonymous.status, 401);
  const metadata = await OntologyInterface.get(platform(), rid, namedPart.apiName, { preview: true, sdkVersion: '1.0.0' });
  assert.deepEqual(metadata.implementedByObjectTypes.sort(), ['Component', 'Device']);
  assert.deepEqual(Object.keys(metadata.allPropertiesV2).sort(), ['identifier', 'label', 'score']);
  const list = await OntologyInterface.list(platform(), rid, { preview: true, pageSize: 1 });
  assert.ok(list.nextPageToken);
  const nextType = await OntologyInterface.list(platform(), rid, { preview: true, pageSize: 1, pageToken: list.nextPageToken });
  assert.deepEqual([...list.data, ...nextType.data].map(type => type.apiName), ['NamedPart', 'UnusedInterface']);
  await assert.rejects(OntologyInterface.get(platform(), rid, 'Missing', { preview: true }),
    error => error.errorName === 'InterfaceTypeNotFound');

  const parts = connection()(namedPart);
  const narrowed = await parts.where({ label: { $startsWith: 'A' } }).fetchPage({ $select: ['identifier', 'label'] });
  assert.deepEqual(narrowed.data.map(row => [row.identifier, row.label, row.$primaryKey, row.detail]),
    [['a', 'Alpha', 'a', undefined]]);
  const opts = { $pageSize: 1, $orderBy: { label: 'desc' } } as const;
  const first = await parts.fetchPage(opts);
  assert.ok(first.nextPageToken);
  const continuation = { ...opts, $nextPageToken: first.nextPageToken };
  const second = await parts.fetchPage(continuation);
  assert.deepEqual([...first.data, ...second.data].map(row => row.label), ['Beta', 'Alpha']);
  const replacementBindings = { ...bindings, FOUNDRY_SNAPSHOT_CID: replacement.basisCid };
  assert.deepEqual((await connection(replacementBindings)(namedPart).fetchPage(continuation)).data.map(row => row.label), ['Aardvark']);

  const multiple = await OntologyObjectSets.loadMultipleObjectTypes(platform(), rid, {
    objectSet: definition, select: ['label'], selectV2: [],
  }, { preview: true });
  assert.deepEqual(multiple.data.map(row => [row.$apiName, row.label ?? row.display]),
    [['Component', 'Beta'], ['Device', 'Alpha']]);
  assert.deepEqual(multiple.interfaceToObjectTypeMappingsV2?.NamedPart?.Device?.label,
    { type: 'localPropertyImplementation', propertyApiName: 'display' });
  const concrete = await OntologyObjectSets.loadMultipleObjectTypes(platform(), rid, {
    objectSet: { type: 'asType', entityType: 'Device', objectSet: definition }, select: ['detail'], selectV2: [],
  }, { preview: true });
  assert.deepEqual(concrete.data.map(row => [row.$apiName, row.detail]), [['Device', 'Device-only property']]);

  const select = { $count: 'unordered', 'score:sum': 'unordered', 'score:avg': 'unordered' } as const;
  assert.deepEqual(await parts.aggregate({ $select: select }), { $count: 2, score: { sum: 10, avg: 5 } });
  assert.deepEqual(await parts.where({ label: { $eq: 'Beta' } }).aggregate({ $select: select }),
    { $count: 1, score: { sum: 8, avg: 8 } });
  assert.deepEqual(await parts.where({ label: { $eq: 'Missing' } }).aggregate({ $select: select }),
    { $count: 0, score: { sum: undefined, avg: undefined } });
  assert.deepEqual(await parts.aggregate({ $select: { $count: 'unordered', 'score:max': 'desc' }, $groupBy: { label: 'exact' } }), [
    { $group: { label: 'Beta' }, $count: 1, score: { max: 8 } },
    { $group: { label: 'Alpha' }, $count: 1, score: { max: 2 } },
  ]);
  const limitedAggregation = {
    objectSet: definition, aggregation: [{ type: 'count', name: 'matched' }],
    groupBy: [{ type: 'exact', propertyIdentifier: { type: 'property', apiName: 'label' }, maxGroupCount: 1 }],
  } as const;
  const truncated = await OntologyObjectSets.aggregate(platform(), rid, { ...limitedAggregation, accuracy: 'ALLOW_APPROXIMATE' });
  assert.equal(truncated.accuracy, 'APPROXIMATE');
  assert.equal(truncated.data?.length, 1);
  await assert.rejects(OntologyObjectSets.aggregate(platform(), rid, { ...limitedAggregation, accuracy: 'REQUIRE_ACCURATE' }),
    error => error.errorName === 'AggregationAccuracyNotSupported');

  assert.ok(store.log.every(entry => entry.method !== 'PUT'));
  const snap = { ...direct, pageSize: 1, snapshot: true, orderBy: 'p.label:desc' };
  const startDirect = await OntologyInterface.listObjectsForInterface(platform(), rid, 'NamedPart', snap);
  assert.ok(startDirect.nextPageToken?.startsWith('ys1.'));
  const revoked = createPlatformClient('https://yataverse.com', async () => bearer, undefined, fetcher(replacementBindings));
  await assert.rejects(OntologyInterface.listObjectsForInterface(revoked, rid, 'NamedPart',
    { ...snap, pageToken: startDirect.nextPageToken }), { statusCode: 409, errorName: 'ConsistentSnapshotError' });
  const changed = createPlatformClient('https://yataverse.com', async () => bearer, undefined,
    fetcher({ ...replacementBindings, FOUNDRY_PARENT_SNAPSHOT_CID: snapshot.basisCid }));
  const endDirect = await OntologyInterface.listObjectsForInterface(changed, rid, 'NamedPart',
    { ...snap, pageToken: startDirect.nextPageToken });
  assert.equal(endDirect.data[0].display, 'Alpha');
  await assert.rejects(OntologyInterface.listObjectsForInterface(changed, rid, 'NamedPart',
    { ...snap, pageToken: startDirect.nextPageToken, excludeRid: true }), { statusCode: 400, errorName: 'InvalidPageToken' });
  const writer = platform(await token({ scope: 'api:ontologies-read api:ontologies-write' }));
  const { objectSetRid } = await OntologyObjectSets.createTemporary(writer, rid, { objectSet: definition }, { preview: true });
  const saved = await OntologyObjectSets.loadObjectsOrInterfaces(platform(), rid, {
    objectSet: { type: 'reference', reference: objectSetRid }, select: ['label'], selectV2: [],
  }, { preview: true });
  assert.deepEqual(saved.data.map(row => row.label), ['Beta', 'Alpha']);
  const savedOptions = {
    objectSet: { type: 'reference' as const, reference: objectSetRid },
    select: ['label'], selectV2: [], pageSize: 1, orderBy: { fields: [{ field: 'label', direction: 'desc' }] },
  };
  const savedFirst = await OntologyObjectSets.loadObjectsOrInterfaces(platform(), rid, savedOptions, { preview: true });
  assert.equal(savedFirst.data[0].label, 'Beta');
  assert.ok(savedFirst.nextPageToken);
  const savedNext = { ...savedOptions, pageToken: savedFirst.nextPageToken };
  const updatedPlatform = createPlatformClient('https://yataverse.com', async () => bearer, undefined, fetcher(replacementBindings));
  assert.deepEqual((await OntologyObjectSets.loadObjectsOrInterfaces(updatedPlatform, rid, savedNext, { preview: true }))
    .data.map(row => row.label), ['Aardvark']);
  await assert.rejects(OntologyObjectSets.loadObjectsOrInterfaces(updatedPlatform, rid, { ...savedNext, objectSet: definition }, { preview: true }),
    { errorName: 'InvalidPageToken' });
  const deniedPlatform = createPlatformClient('https://yataverse.com', async () => bearer, undefined,
    fetcher({ ...replacementBindings, READ_DENY_CIDS: replacement.blockCids.registry }));
  await assert.rejects(OntologyObjectSets.loadObjectsOrInterfaces(deniedPlatform, rid, savedNext, { preview: true }), { statusCode: 451 });
  const savedMetrics = await OntologyObjectSets.aggregate(platform(), rid, {
    objectSet: { type: 'reference', reference: objectSetRid },
    aggregation: [{ type: 'avg', propertyIdentifier: { type: 'property', apiName: 'score' }, name: 'mean' }],
  });
  assert.deepEqual(savedMetrics.data?.[0].metrics, [{ name: 'mean', value: 5 }]);
  await assert.rejects(OntologyObjectSets.loadMultipleObjectTypes(platform(), rid, {
    objectSet: { type: 'intersect', objectSets: [
      { type: 'base', objectType: 'OntologySnapshot' }, { type: 'reference', reference: objectSetRid },
    ] }, select: [], selectV2: [],
  }, { preview: true }), error => error.errorName === 'UnsupportedMixedObjectSetScopes');

  const request = (key = bearer) => new Request(base + '/yataverse/interfaceTypes/NamedPart?preview=true',
    { headers: { authorization: 'Bearer ' + key } });
  assert.equal((await fetcher()(request(await token({ scope: 'api:sql-queries-execute' })))).status, 403);
  assert.equal((await fetcher({ ...bindings, FOUNDRY_SNAPSHOT_CID: undefined })(request())).status, 503);
  const denied = fetcher({ ...bindings, READ_DENY_CIDS: snapshot.blockCids.registry });
  assert.equal((await denied(request())).status, 451);
  const deniedObjects = await denied(new Request(base + '/yataverse/objectSets/loadObjectsOrInterfaces?preview=true', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' },
    body: JSON.stringify({ objectSet: definition }),
  }));
  assert.equal(deniedObjects.status, 451);
  const aggregateRequest = (key: string) => new Request(base + '/yataverse/objectSets/aggregate', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ objectSet: definition, aggregation: [{ type: 'count' }] }),
  });
  assert.equal((await denied(aggregateRequest(bearer))).status, 451);
  assert.equal((await fetcher()(aggregateRequest(await token({ scope: 'api:sql-queries-execute' })))).status, 403);
});

test('official OSDK follows CAR Interface link mappings in the Worker', async () => {
  const placed = { type: 'interface', apiName: 'Placed' } as const;
  const area = { type: 'interfaceTypeApiName', apiName: 'Area' } as const;
  const region = { type: 'objectTypeApiName', apiName: 'Region' } as const;
  const input = {
    id: 'worker-interface-links',
    interfaces: [{
      id: placed.apiName, properties: { name: 'string' },
      links: {
        areas: { linkedEntityApiName: area, cardinality: 'MANY' },
        region: { linkedEntityApiName: region, cardinality: 'ONE', required: true },
      },
    }, { id: area.apiName, properties: { title: 'string' } }],
    objectTypes: [{
      id: 'Device', name: 'Device', key: ['id'], attributes: { id: 'string', name: 'string' },
      implements: [placed.apiName], linkMapping: { Placed: { areas: ['location'], region: ['location'] } },
    }, {
      id: 'Component', name: 'Component', key: ['id'], attributes: { id: 'string', name: 'string' },
      implements: [placed.apiName], linkMapping: { Placed: { areas: ['warehouses'], region: ['warehouses'] } },
    }, {
      id: region.apiName, name: 'Region', key: ['id'], attributes: { id: 'string', name: 'string' },
      implements: [area.apiName], propertyMapping: { Area: { title: 'name' } },
    }],
    connectors: [
      { id: 'devices', objectType: 'Device' }, { id: 'parts', objectType: 'Component' }, { id: 'regions', objectType: 'Region' },
    ],
    relations: [{
      sourceObjectType: 'Device', sourceRelationApiName: 'location',
      targetObjectType: 'Region', targetRelationApiName: 'devices',
      links: [{ source: 'd', target: 'n' }],
    }, {
      sourceObjectType: 'Component', sourceRelationApiName: 'warehouses',
      targetObjectType: 'Region', targetRelationApiName: 'components',
      links: [{ source: 'c', target: 'n' }, { source: 'c', target: 's' }],
    }],
    facts: [
      { connectorId: 'devices', id: 'd', name: 'Device' },
      { connectorId: 'parts', id: 'c', name: 'Component' },
      { connectorId: 'regions', id: 'n', name: 'North' },
      { connectorId: 'regions', id: 's', name: 'South' },
    ],
  } as const;
  const [deviceType, ...otherTypes] = input.objectTypes;
  assert.throws(() => buildOntologySnapshot({ ...input, objectTypes: [
    { ...deviceType, linkMapping: { Placed: { region: ['warehouses'] } } }, ...otherTypes,
  ] }), error => error.code === 'invalid-interface-link-mapping');
  assert.throws(() => buildOntologySnapshot({ ...input, objectTypes: [
    { ...deviceType, linkMapping: { Placed: { areas: ['location'] } } }, ...otherTypes,
  ] }), error => error.code === 'missing-required-interface-link-mapping');
  const snapshot = buildOntologySnapshot(input);
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const bindings = { ...ENV, ...env, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid };
  const fetcher = (input: RequestInfo | URL, init?: RequestInit) =>
    handle(new Request(input, init), bindings, { now: NOW, fetchImpl: store.fetchImpl });
  const bearer = await token();
  const client = createClient('https://yataverse.com', rid, async () => bearer, undefined, fetcher);
  const platform = createPlatformClient('https://yataverse.com', async () => bearer, undefined, fetcher);
  const sdkSql = createPlatformClient('https://yataverse.com', async () => token({
    scope: 'api:ontologies-read api:sql-queries-execute',
  }), undefined, fetcher);
  const links = await OntologyInterface.listOutgoingInterfaceLinkTypes(platform, rid, placed.apiName, { preview: true });
  assert.deepEqual(links.data.map(link => [link.apiName, link.linkedEntityApiName]), [['areas', area], ['region', region]]);

  const sources = client(placed);
  const reached = await sources.pivotTo('areas').fetchPage({ $select: ['title'], $orderBy: { title: 'asc' } });
  assert.deepEqual(reached.data.map(row => row.title), ['North', 'South']);
  const device = sources.where({ name: { $eq: 'Device' } });
  assert.deepEqual((await device.pivotTo('region').fetchPage()).data.map(row => row.name), ['North']);
  assert.deepEqual((await device.pivotTo('region').pivotTo('devices').fetchPage()).data.map(row => row.$primaryKey), ['d']);
  assert.deepEqual((await sources.where({ name: { $eq: 'Unknown' } }).pivotTo('areas').fetchPage()).data, []);
  await assert.rejects(sources.pivotTo('region').fetchPage(), error => error.errorName === 'UnsupportedObjectSet');

  const objectSet = {
    type: 'interfaceLinkSearchAround', interfaceLink: 'areas', objectSet: { type: 'interfaceBase', interfaceType: placed.apiName },
  } as const;
  const arrow = await SqlQueries.executeOntology(sdkSql, {
    ontologyIdentifier: rid, query: 'SELECT title FROM areas ORDER BY title', tableProviders: { areas: objectSet },
  }, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await arrow.arrayBuffer())).rows, [{ title: 'North' }, { title: 'South' }]);
  const request = (key: string) => new Request(base + '/yataverse/objectSets/loadObjectsOrInterfaces?preview=true', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ objectSet }),
  });
  const deps = { now: NOW, fetchImpl: store.fetchImpl };
  assert.equal((await handle(request(bearer), { ...bindings, READ_DENY_CIDS: snapshot.blockCids.registry }, deps)).status, 451);
  assert.equal((await handle(request(await token({ scope: 'api:sql-queries-execute' })), bindings, deps)).status, 403);
  assert.ok(store.log.every(entry => entry.method === 'GET'));
});

test('Worker preserves the SDK type intersection across saved CAR and snapshot sets in REST and SQL', async () => {
  const fixture = await privateCarFixture(rid);
  const store = fakeStore();
  store.objects.set('ipld/' + fixture.storeKey, fixture.encrypted);
  const bindings = { ...ENV, ...env, ...fixture.configuration,
    FOUNDRY_TEMPORARY_OBJECT_SET_KEY: randomBytes(32).toString('base64url') };
  const fetcher: typeof fetch = (input, init) =>
    handle(new Request(input, init), bindings, { fetchImpl: store.fetchImpl, now: NOW });
  const scope = 'api:ontologies-read api:ontologies-write api:sql-queries-execute';
  const access = await token({ ...carReader, scope });
  const origin = 'https://yataverse.com';
  const client = createClient(origin, rid, async () => access, undefined, fetcher);
  const platform = createPlatformClient(origin, async () => access, undefined, fetcher);
  const snapshot = { type: 'object', apiName: 'OntologySnapshot' } as any;
  const children = await createAndFetchTempObjectSetRid(client, client(stagedChild).where({ label: 'before' }));
  const snapshots = await createAndFetchTempObjectSetRid(client, client(snapshot));
  for (const [target, reference, column] of [
    [snapshot, children, 'basisCid'], [stagedChild, snapshots, 'label'],
  ] as const) {
    const restored = hydrateObjectSetFromRid(client, target, reference);
    assert.deepEqual((await restored.fetchPage()).data, []);
    assert.equal((await restored.aggregate({ $select: { $count: 'unordered' } })).$count, 0);
    const arrow = await SqlQueries.executeOntology(platform, {
      ontologyIdentifier: rid,
      query: 'SELECT ' + column + ' FROM saved',
      tableProviders: { saved: { type: 'intersect', objectSets: [
        { type: 'base', objectType: target.apiName }, { type: 'reference', reference },
      ] } },
    }, { preview: true });
    const result = decodeArrowIpcStream(new Uint8Array(await arrow.arrayBuffer()));
    assert.deepEqual(result.schema.map(field => field.name), [column]);
    assert.deepEqual(result.rows, []);
  }
  const same = hydrateObjectSetFromRid(client, stagedChild, children);
  assert.deepEqual((await same.fetchPage()).data.map(row => row.$primaryKey), ['old']);
  const linked = client(stagedChild).withProperties({
    parentCount: base => base.pivotTo('parents').aggregate('$count'),
  }).where({ parentCount: { $gt: 0 } });
  const linkedRid = await createAndFetchTempObjectSetRid(client, linked);
  const restored = hydrateObjectSetFromRid(client, stagedChild, linkedRid);
  assert.deepEqual((await restored.fetchPage()).data.map(row => [row.$primaryKey, 'parentCount' in row]), [['old', false]]);
  assert.equal((await restored.aggregate({ $select: { $count: 'unordered' } })).$count, 1);
  const base = { type: 'base', objectType: 'Child' } as const;
  const reference = { type: 'reference', reference: linkedRid } as const;
  for (const objectSet of [
    { type: 'union', objectSets: [base, reference] },
    { type: 'intersect', objectSets: [reference, base] },
  ] as const) {
    await assert.rejects(OntologyObjectSets.load(platform, rid, {
      objectSet: { type: objectSet.type, objectSets: [...objectSet.objectSets] }, select: [], selectV2: [],
    }), { errorName: 'UnsupportedDerivedPropertySetOperation' });
  }
  const other = await token({ ...carReader, subject: 'other-user', scope });
  const outsider = createClient(origin, rid, async () => other, undefined, fetcher);
  await assert.rejects(hydrateObjectSetFromRid(outsider, snapshot, children).fetchPage(),
    { statusCode: 404, errorName: 'ObjectSetNotFound' });
});

test('restricted temporary sets require both use scopes, the exact create grant and independent read grants', async () => {
  const ontology = 'awai-7735hs-distribution';
  const prefix = '/api/v2/ontologies/' + ontology + '/objectSets/';
  const create = { method: 'POST', path: prefix + 'createTemporary' };
  const getDefinition = { method: 'GET', path: prefix + '{objectSetRid}' };
  const load = { method: 'POST', path: prefix + 'loadObjects' };
  const store = fakeStore();
  const bindings = { ...ENV, ...env, FOUNDRY_TEMPORARY_OBJECT_SET_KEY: randomBytes(32).toString('base64url') };
  const read = 'api:use-ontologies-read';
  const write = 'api:use-ontologies-write';
  const both = read + ' ' + write;
  const sdk = (scope: string, operations: typeof create[], clientId = 'restricted-sets', subject = clientId) => {
    const credential = token({ clientId, subject, scope, clientMode: 'restricted' });
    const policy = JSON.stringify([{ clientId, operations }]);
    return createPlatformClient('https://yataverse.com', () => credential, undefined, (input, init) =>
      handle(new Request(input, init), { ...bindings, FOUNDRY_RESTRICTED_CLIENT_OPERATIONS: policy },
        { fetchImpl: store.fetchImpl, now: NOW }));
  };
  const preview = { preview: true } as const;
  const objectSet = { type: 'base', objectType: 'AndroidReleaseStage' } as const;
  const denied = { statusCode: 403, errorName: 'ApiUsageDenied' };
  for (const client of [
    sdk(read, [create]), sdk(write, [create]), sdk(both, []), sdk(both, [getDefinition, load]),
    sdk(both, [{ ...create, method: 'GET' }]), sdk(both, [{ ...create, path: create.path.replace(ontology, rid) }]),
    sdk(both, [create], 'restricted-sets', 'other-subject'),
    sdk('api:ontologies-read api:ontologies-write', [create]),
  ]) {
    await assert.rejects(OntologyObjectSets.createTemporary(client, ontology, { objectSet }, preview), denied);
  }
  assert.equal(store.log.filter(entry => entry.method === 'PUT').length, 0);

  const writer = sdk(both, [create]);
  const { objectSetRid } = await OntologyObjectSets.createTemporary(writer, ontology, { objectSet }, preview);
  assert.equal(store.log.filter(entry => entry.method === 'PUT').length, 1);
  await assert.rejects(OntologyObjectSets.get(writer, ontology, objectSetRid, preview), denied);
  const reader = sdk(read, [getDefinition, load]);
  assert.deepEqual(await OntologyObjectSets.get(reader, ontology, objectSetRid, preview), objectSet);
  const body = { objectSet: { type: 'reference' as const, reference: objectSetRid }, select: [], selectV2: [] };
  await assert.rejects(OntologyObjectSets.load(writer, ontology, body), denied);
  const rows = await OntologyObjectSets.load(reader, ontology, body);
  assert.ok(rows.data.some(row => row.__primaryKey === 'transfer'));
  const other = sdk(read, [getDefinition, load], 'different-sets');
  await assert.rejects(OntologyObjectSets.get(other, ontology, objectSetRid, preview), { statusCode: 404 });
  await assert.rejects(OntologyObjectSets.load(other, ontology, body), { statusCode: 404 });
});

test('Worker creates encrypted temporary sets and resolves them for the same OAuth subject before expiry', async () => {
  const ontology = 'ri.ontology.yataverse.ontology.awai-7735hs-distribution';
  const alias = 'awai-7735hs-distribution';
  const readToken = await token();
  const writeToken = await token({ scope: 'api:ontologies-read api:ontologies-write' });
  const otherToken = await token({ subject: 'other-user', scope: 'api:ontologies-read api:ontologies-write' });
  const store = fakeStore();
  const bindings = { ...ENV, ...env, FOUNDRY_TEMPORARY_OBJECT_SET_KEY: randomBytes(32).toString('base64url') };
  let elapsed = 0;
  const dependencies = () => ({ fetchImpl: store.fetchImpl, now: () => new Date(NOW().getTime() + elapsed) });
  const dispatch = (request: Request, nextBindings = bindings) => handle(request, nextBindings, dependencies());
  const fetcher: typeof fetch = (input, init) => dispatch(new Request(input, init));
  const request = (operation: string, authorization: string, objectSet?: object, target = alias) => new Request(
    `${base}/${target}/objectSets/${operation}`,
    { method: objectSet ? 'POST' : 'GET', headers: { authorization: `Bearer ${authorization}`, 'content-type': 'application/json' },
      ...(objectSet && { body: JSON.stringify({ objectSet }) }) },
  );
  const type = { type: 'object', apiName: 'AndroidReleaseStage' } as const;
  const baseSet = { type: 'base', objectType: type.apiName };
  const endpoint = 'https://yataverse.com';
  const writeOnly = await token({ scope: 'api:ontologies-write' });
  for (const credential of [readToken, writeOnly]) {
    const response = await dispatch(request('createTemporary?preview=true', credential, baseSet));
    assert.equal(response.status, 403);
    assert.equal((await response.json()).errorName, 'PermissionDenied');
    assert.equal(response.headers.get('www-authenticate'),
      'Bearer error="insufficient_scope", scope="api:ontologies-read api:ontologies-write"');
  }
  assert.equal(store.log.filter(entry => entry.method === 'PUT').length, 0);
  assert.equal((await dispatch(request('createTemporary?preview=false', writeToken, baseSet))).status, 400);
  assert.equal((await dispatch(request('createTemporary', writeToken, baseSet), {
    ...bindings, FOUNDRY_TEMPORARY_OBJECT_SET_KEY: '',
  })).status, 503);
  assert.equal(store.objects.size, 0);

  const writer = createClient(endpoint, ontology, async () => writeToken, undefined, fetcher);
  const setRid = await createAndFetchTempObjectSetRid(writer, writer(type).where({ stageId: 'transfer' }));
  assert.match(setRid, /^ri\.object-set\.main\.temporary-object-set\.[0-9a-f-]{36}$/);
  const key = 'ipld/foundry-temporary-object-sets/' + setRid.split('.').at(-1);
  const encrypted = store.objects.get(key);
  assert.ok(encrypted);
  assert.equal(encrypted.toString('utf8').split('.').length, 5);
  assert.doesNotMatch(encrypted.toString('utf8'), /transfer|test-user/);

  const platform = createPlatformClient(endpoint, async () => readToken, undefined, fetcher);
  const definition = await OntologyObjectSets.get(platform, alias, setRid, { preview: true });
  assert.equal(definition.type, 'filter');
  const reader = createClient(endpoint, ontology, async () => readToken, undefined, fetcher);
  const hydrated = hydrateObjectSetFromRid(reader, type, setRid);
  assert.deepEqual((await hydrated.fetchPage()).data.map(row => row.$primaryKey), ['transfer']);
  assert.equal((await hydrated.aggregate({ $select: { $count: 'unordered' } })).$count, 1);
  const links = [];
  for await (const link of hydrated.experimental_asyncIterLinks(['attempts'])) links.push(link.target.$primaryKey);
  assert.deepEqual(links, ['transfer-readback-01']);

  const reference = { type: 'reference', reference: setRid };
  assert.equal((await dispatch(request(setRid, otherToken))).status, 404);
  assert.equal((await dispatch(request('loadObjects', otherToken, reference))).status, 404);
  assert.equal((await dispatch(request(setRid, readToken, undefined, rid))).status, 404);
  assert.equal((await dispatch(request('loadObjects', readToken, reference, rid))).status, 404);
  const nested = await dispatch(request('loadObjects', readToken, { type: 'union', objectSets: [reference, reference] }));
  assert.deepEqual((await nested.json()).data.map(row => row.__primaryKey), ['transfer']);
  elapsed = 3_599_999;
  assert.equal((await dispatch(request(setRid, readToken))).status, 200);
  const combined = await dispatch(request('createTemporary', writeToken, reference));
  assert.equal(combined.status, 200);
  const combinedRid = (await combined.json()).objectSetRid;
  elapsed++;
  assert.equal((await dispatch(request(setRid, readToken))).status, 404);
  const expired = await dispatch(request('loadObjects', readToken, { type: 'reference', reference: combinedRid }));
  assert.equal(expired.status, 404);
  assert.equal((await expired.json()).parameters.objectSetRid, setRid);
  elapsed = 0;
  const corrupted = Buffer.from(encrypted);
  corrupted[corrupted.length - 4] = corrupted[corrupted.length - 4] === 65 ? 66 : 65;
  store.objects.set(key, corrupted);
  assert.equal((await dispatch(request(setRid, readToken))).status, 503);
});

test('Platform SDK aggregates concrete CAR objects, including date and timestamp buckets', async () => {
  const branch = 'ri.branch..branch.lab';
  const snapshot = buildOntologySnapshot({
    id: 'aggregate-objects',
    objectTypes: [{
      id: 'Report', key: ['id'], attributes: { id: 'string', score: 'integer', day: 'date', instant: 'timestamp' },
    }],
    connectors: [{ id: 'reports', objectType: 'Report' }],
    facts: [
      { connectorId: 'reports', id: 'a', score: 1, day: '2022-10-01', instant: '2022-10-01T00:00:00Z' },
      { connectorId: 'reports', id: 'b', score: 2, day: '2022-10-02', instant: '2022-10-01T01:59:59Z' },
      { connectorId: 'reports', id: 'c', score: 3, day: '2022-10-03', instant: '2022-10-01T02:00:00Z' },
      { connectorId: 'reports', id: 'aggregate', score: 0, day: null, instant: null },
    ],
    branches: { lab: {
      rid: branch, deletes: [{ objectType: 'Report', primaryKey: 'c' }],
      modifies: [{ objectType: 'Report', primaryKey: 'b', properties: { score: 8 } }],
    } },
  });
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const bindings = { ...ENV, ...env, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid };
  const auth = await token();
  const fetcher = (next = bindings) => (input, init) => handle(new Request(input, init), next, { fetchImpl: store.fetchImpl, now: NOW });
  const client = (credentials = auth, next = bindings) =>
    createPlatformClient('https://yataverse.com', async () => credentials, undefined, fetcher(next));
  const platform = client();
  const count = { type: 'count', name: 'count' } as const;
  const filter = { type: 'gte', field: 'score', value: 1 } as const;
  const options: Parameters<typeof aggregateObjects>[3] = {
    where: filter, aggregation: [count, { type: 'sum', field: 'score', name: 'sum' }],
    groupBy: [{ type: 'duration', propertyIdentifier: { type: 'property', apiName: 'day' }, value: 2, unit: 'DAYS' }],
    accuracy: 'REQUIRE_ACCURATE',
  };
  const bucket = (group, count, sum) => ({ group, metrics: [{ name: 'count', value: count }, { name: 'sum', value: sum }] });
  assert.deepEqual(await aggregateObjects(platform, rid, 'Report', options), {
    accuracy: 'ACCURATE', data: [bucket({ day: '2022-10-01' }, 2, 3), bucket({ day: '2022-10-03' }, 1, 3)],
  });
  const osdk = createClient('https://yataverse.com', rid, async () => auth, undefined, fetcher());
  const report = { type: 'object', apiName: 'Report' } as const;
  assert.deepEqual((await osdk(report).where({ score: { $gte: 1 } }).aggregate({
    $select: { $count: 'unordered' }, $groupBy: { day: { $duration: [2, 'days'] } },
  })).map(row => [row.$group.day, row.$count]), [['2022-10-01', 2], ['2022-10-03', 1]]);
  assert.deepEqual((await aggregateObjects(platform, rid, 'Report', options, { branch })).data, [bucket({ day: '2022-10-01' }, 2, 9)]);
  const hourly = await aggregateObjects(platform, rid, 'Report', {
    ...options, groupBy: [{ type: 'duration', field: 'instant', value: 2, unit: 'HOURS' }],
  });
  assert.deepEqual(hourly.data, [bucket({ instant: '2022-10-01T00:00:00.000Z' }, 2, 3), bucket({ instant: '2022-10-01T02:00:00.000Z' }, 1, 3)]);
  const weekly = await aggregateObjects(platform, rid, 'Report', {
    ...options, groupBy: [{ type: 'duration', field: 'day', value: 1, unit: 'WEEKS' }],
  });
  assert.deepEqual(weekly.data, [bucket({ day: '2022-09-26' }, 2, 3), bucket({ day: '2022-10-03' }, 1, 3)]);
  const exact = await aggregateObjects(platform, rid, 'Report', {
    ...options, where: { type: 'lt', field: 'score', value: 2 }, groupBy: [{ type: 'exact', field: 'day', includeNullValues: true }],
  });
  assert.deepEqual(exact.data, [bucket({ day: '2022-10-01' }, 1, 1), bucket({ day: null }, 1, 0)]);
  const fixed = await aggregateObjects(platform, rid, 'Report', {
    ...options, groupBy: [{ type: 'fixedWidth', field: 'score', fixedWidth: 2 }],
  });
  assert.deepEqual(fixed.data, [bucket({ score: 0 }, 1, 1), bucket({ score: 2 }, 2, 5)]);
  const ranges = await aggregateObjects(platform, rid, 'Report', {
    ...options, groupBy: [{ type: 'ranges', field: 'score', ranges: [{ startValue: 1, endValue: 3 }, { startValue: 3, endValue: 4 }] }],
  });
  assert.deepEqual(ranges.data, [bucket({ score: { startValue: 1, endValue: 3 } }, 2, 3), bucket({ score: { startValue: 3, endValue: 4 } }, 1, 3)]);
  const metrics = await aggregateObjects(platform, rid, 'Report', {
    ...options, groupBy: [], aggregation: [
      ...options.aggregation,
      ...(['min', 'max', 'avg', 'exactDistinct', 'approximateDistinct'] as const).map(type => ({ type, name: type, field: 'score' })),
      { type: 'approximatePercentile', field: 'score', name: 'median', approximatePercentile: 0.5 },
    ],
  });
  assert.deepEqual(Object.fromEntries(metrics.data[0].metrics.map(metric => [metric.name, metric.value])),
    { count: 3, sum: 6, min: 1, max: 3, avg: 2, exactDistinct: 3, approximateDistinct: 3, median: 2 });
  const capped: Parameters<typeof aggregateObjects>[3] = {
    ...options, groupBy: [{ type: 'exact', field: 'score', maxGroupCount: 1 }],
  };
  await assert.rejects(aggregateObjects(platform, rid, 'Report', capped), { errorName: 'AggregationAccuracyNotSupported' });
  assert.equal((await aggregateObjects(platform, rid, 'Report', { ...capped, accuracy: 'ALLOW_APPROXIMATE' })).accuracy, 'APPROXIMATE');
  const empty = { type: 'eq', field: 'id', value: 'missing' } as const;
  assert.deepEqual((await aggregateObjects(platform, rid, 'Report', { ...options, where: empty })).data, []);
  await assert.rejects(aggregateObjects(platform, rid, 'Report', {
    ...options, where: empty, aggregation: [{ type: 'sum', field: 'unknown' }],
  }), { statusCode: 400, errorName: 'PropertyNotFound' });
  await assert.rejects(aggregateObjects(platform, rid, 'Report', {
    ...options, groupBy: [{ type: 'duration', field: 'day', value: 1, unit: 'HOURS' }],
  }), { statusCode: 400, errorName: 'InvalidAggregationProperty' });
  await assert.rejects(aggregateObjects(platform, rid, 'Report', {
    ...options, groupBy: [{ type: 'duration', field: 'day', value: 2, unit: 'MONTHS' }],
  }), { statusCode: 400, errorName: 'UnsupportedAggregation' });
  assert.equal((await getObject(platform, rid, 'Report', 'aggregate', { select: [] })).score, 0);
  assert.deepEqual(await countObjects(platform, rid, 'Report', { preview: true }), { count: 4 });
  assert.deepEqual(await countObjects(platform, rid, 'Report', { branch, preview: true }), { count: 3 });
  await assert.rejects(aggregateObjects(client(await token({ scope: 'api:sql-queries-execute' })), rid, 'Report', options), { statusCode: 403 });
  await assert.rejects(aggregateObjects(client(auth, { ...bindings, READ_DENY_CIDS: snapshot.blockCids.facts }),
    rid, 'Report', options, { branch }), { statusCode: 451 });
  await assert.rejects(countObjects(client(auth, { ...bindings, READ_DENY_CIDS: snapshot.blockCids.facts }),
    rid, 'Report', { branch, preview: true }), { statusCode: 451 });
});

test('official OSDK applies fuzzy term matching and validates text analyzer selection on the Worker', async (t) => {
  const type = { type: 'object', apiName: 'FuzzyTermReport' } as any;
  const labels = [
    'engineer senior', 'engineer principal', 'designer senior', 'senior enginer', 'Michael Smith',
    'Mihail Smitt', 'Miguel', 'bat', 'be', 'John', 'bee', 'form', '',
  ];
  const snapshot = buildOntologySnapshot({
    id: 'worker-fuzzy-term-filters',
    objectTypes: [{
      id: type.apiName, key: ['id'],
      attributes: { id: 'string', label: 'string', aliases: 'array<string>', count: 'integer' },
    }],
    connectors: [{ id: 'reports', objectType: type.apiName }],
    facts: labels.map((label, index) => ({
      connectorId: 'reports', id: String(index).padStart(2, '0'), label, count: index,
      aliases: index === 0 ? ['engineer senior'] : index === 1 ? ['engineer', 'senior'] : [],
    })),
  });
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const bindings = { ...env, ...ENV, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid };
  const origin = 'https://yataverse.com';
  const authorization = await token();
  const wire: { objectSet: { where: unknown } }[] = [];
  const fetcher: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname.endsWith('/objectSets/loadObjects')) wire.push(JSON.parse(String(init?.body)));
    return handle(request, bindings, { now: NOW, fetchImpl: store.fetchImpl });
  };
  const client = createClient(origin, rid, async () => authorization, undefined, fetcher);
  const platform = createPlatformClient(origin, async () => authorization, undefined, fetcher);
  const keys = async (where: any) => (await client(type).where(where)
    .fetchPage({ $select: ['id'], $orderBy: { id: 'asc' } })).data.map(row => row.$primaryKey);
  const any = (term: string, fuzzySearch = true) => ({ $containsAnyTerm: { term, fuzzySearch } });
  const all = (term: string) => ({ $containsAllTerms: { term, fuzzySearch: true } });

  await t.test('fuzzy any and all count edits per term', async () => {
    assert.deepEqual(await keys({ label: any('enginer') }), ['00', '01', '03']);
    assert.deepEqual(wire.at(-1)?.objectSet.where, { type: 'containsAnyTerm', field: 'label', value: 'enginer', fuzzy: true });
    assert.deepEqual(await keys({ label: any('enginer', false) }), ['03']);
    assert.deepEqual(await keys({ label: all('enginer senor') }), ['00', '03']);
    assert.deepEqual(await keys({ aliases: { $contains: all('enginer senor') } }), ['00']);
    assert.deepEqual(await keys({ label: any('Michael') }), ['04', '05']);
    assert.deepEqual(await keys({ label: any('cat') }), ['07']);
    assert.deepEqual(await keys({ label: any('be') }), ['08']);
    assert.deepEqual(await keys({ label: any('from') }), ['11']);
    assert.equal((await client(type).where({ label: all('enginer senor') }).aggregate({
      $select: { $count: 'unordered' },
    })).$count, 2);
    const direct = await searchObjects(platform, rid, type.apiName, { select: ['id'], selectV2: [],
      where: { type: 'containsAllTerms', field: 'label', value: 'enginer senor', fuzzy: true, analyzerSelection: 'BASE_ANALYZER' },
    });
    assert.deepEqual(direct.data.map(row => row.__primaryKey).sort(), ['00', '03']);
  });

  await t.test('the Worker refuses a phonetic analyzer on a catalog without a phonetic index', async () => {
    const request = keys({ label: { $containsAnyTerm: { term: 'Jon', phoneticSearch: true } } });
    await assert.rejects(request, { statusCode: 400, errorName: 'UnsupportedSearchAnalyzer' });
    assert.deepEqual(wire.at(-1)?.objectSet.where, { type: 'containsAnyTerm', field: 'label', value: 'Jon',
      fuzzy: false, analyzerSelection: 'PHONETIC_ANALYZER' });
    await assert.rejects(keys({ label: { $startsWith: { term: 'Jon', phoneticSearch: true } } }),
      { statusCode: 400, errorName: 'UnsupportedSearchAnalyzer' });
    await assert.rejects(keys({ count: any('1') }), { statusCode: 400, errorName: 'InvalidFuzzySearchProperty' });
    const malformed: Parameters<typeof searchObjects>[3] = { select: ['id'], selectV2: [], where: {
      type: 'containsAnyTerm', field: 'label', value: 'Jon', fuzzy: true, analyzerSelection: 'PHONETIC_ANALYZER',
    } };
    await assert.rejects(searchObjects(platform, rid, type.apiName, malformed),
      { statusCode: 400, errorName: 'UnsupportedSearchFilter' });
  });
});

test('official OSDK applies typed scalar filters to individual array elements on the Worker', async (t) => {
  const type = { type: 'object', apiName: 'ArrayFilterReport' } as any;
  const instant = '2026-11-30T15:00:00.000001Z';
  const attributes = {
    id: 'string', scores: 'array<integer>', timestamps: 'array<timestamp>', weights: 'array<long>', labels: 'array<string>',
  };
  const facts = [
    { id: 'a', scores: [2, 10], timestamps: [instant], weights: ['9007199254740992'], labels: ['senior staff engineering', 'red'] },
    { id: 'b', scores: [5, 6], timestamps: ['2026-11-30T15:00:00.000002Z'], weights: ['9007199254740993'], labels: ['staff', 'engineering'] },
    { id: 'c', scores: [], timestamps: [], weights: [], labels: [] },
    { id: 'd', scores: null, timestamps: null, weights: null, labels: null },
    { id: 'e', scores: [null], timestamps: [null], weights: [null], labels: ['intern'] },
    { id: 'f', scores: [100], timestamps: [], weights: [], labels: ['consultant'] },
  ];
  const snapshot = buildOntologySnapshot({
    id: 'worker-array-content-filters',
    objectTypes: [{ id: type.apiName, key: ['id'], attributes }],
    connectors: [{ id: 'reports', objectType: type.apiName }],
    facts: facts.map(row => ({ connectorId: 'reports', ...row })),
  });
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const bindings = { ...env, ...ENV, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid };
  const origin = 'https://yataverse.com';
  const authorization = await token();
  const wire: { objectSet: { where: unknown } }[] = [];
  const fetcher: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname.endsWith('/objectSets/loadObjects')) wire.push(JSON.parse(String(init?.body)));
    return handle(request, bindings, { now: NOW, fetchImpl: store.fetchImpl });
  };
  const client = createClient(origin, rid, async () => authorization, undefined, fetcher);
  const platform = createPlatformClient(origin, async () => authorization, undefined, fetcher);
  const keys = async (where: any) => (await client(type).where(where)
    .fetchPage({ $select: ['id'], $orderBy: { id: 'asc' } })).data.map(row => row.$primaryKey);

  await t.test('numeric and timestamp comparisons use the element type', async () => {
    const high = { scores: { $contains: { $gte: 10 } } };
    assert.deepEqual(await keys(high), ['a', 'f']);
    assert.deepEqual(wire.at(-1)?.objectSet.where, { type: 'gte', field: 'scores', value: 10 });
    assert.deepEqual(await keys({ scores: { $contains: { $eq: 10 } } }), ['a']);
    assert.deepEqual(await keys({ scores: { $contains: 10 } }), ['a']);
    assert.deepEqual(await keys({ scores: { $contains: { $lt: 0 } } }), []);
    assert.deepEqual(await keys({ weights: { $contains: { $gt: '9007199254740992' } } }), ['b']);
    assert.deepEqual(await keys({ timestamps: { $contains: { $gt: '2026-12-01T00:00:00.000001+09:00' } } }), ['b']);
    assert.equal((await client(type).where(high).aggregate({ $select: { $count: 'unordered' } })).$count, 2);
    const direct = await searchObjects(platform, rid, type.apiName, { select: ['id'], selectV2: [],
      where: { type: 'gte', field: 'scores', value: 10 },
    });
    assert.deepEqual(direct.data.map(row => row.__primaryKey).sort(), ['a', 'f']);
  });

  await t.test('set and text rules apply to one concrete array member', async () => {
    assert.deepEqual(await keys({ scores: { $contains: { $in: [5, 10] } } }), ['a', 'b']);
    assert.deepEqual(await keys({ scores: { $contains: { $in: [] } } }), ['a', 'b', 'f']);
    assert.deepEqual(await keys({ labels: { $contains: { $startsWith: 'staff eng' } } }), ['a']);
    assert.deepEqual(await keys({ labels: { $contains: { $interval: { $match: 'staff eng', $prefixOnLastTerm: true } } } }), ['a']);
    assert.deepEqual(await keys({ labels: { $contains: { $matchesRegex: 'intern|consultant' } } }), ['e', 'f']);
    assert.deepEqual(await keys({ $not: { scores: { $contains: { $eq: 10 } } } }), ['b', 'c', 'd', 'e', 'f']);
    assert.deepEqual(await keys({ scores: { $isNull: true } }), ['d']);
  });

  await t.test('the installed SDK collapses the distinct array null and negation forms on the wire', async () => {
    await keys({ scores: { $isNull: true } });
    const propertyNull = wire.at(-1)?.objectSet.where;
    await keys({ scores: { $contains: { $isNull: true } } });
    assert.deepEqual(wire.at(-1)?.objectSet.where, propertyNull);
    await keys({ $not: { scores: { $contains: { $eq: 10 } } } });
    const complement = wire.at(-1)?.objectSet.where;
    await keys({ scores: { $contains: { $ne: 10 } } });
    assert.deepEqual(wire.at(-1)?.objectSet.where, complement);
  });
});

test('official OSDK applies documented basic filter semantics on CAR-backed objects', async (t) => {
  const type = { type: 'object', apiName: 'BasicFilterReport' } as any;
  const utc = '2026-11-30T15:00:00.000001Z';
  const offset = '2026-12-01T00:00:00.000001+09:00';
  const types = { id: 'string', label: 'string', instant: 'timestamp' };
  const repeated = 'a '.repeat(160) + 'bonus';
  const labels = ['Ada Lovelace', 'Countess Ada Lovelace', 'Canada Lovelace', 'Ada brilliant Lovelace', 'Ada Loving', utc, offset, null, repeated];
  const snapshot = buildOntologySnapshot({
    id: 'worker-basic-filters',
    objectTypes: [{ id: type.apiName, key: ['id'], attributes: types }],
    connectors: [{ id: 'reports', objectType: type.apiName }],
    facts: labels.map((label, index) => ({
      connectorId: 'reports', id: index === 5 ? utc : String(index), label,
      instant: index === 5 ? utc : index === 6 ? offset : null,
    })),
  });
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const bindings = { ...env, ...ENV, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid };
  const origin = 'https://yataverse.com';
  const authorization = await token();
  const fetcher: typeof fetch = (input, init) => handle(new Request(input, init), bindings, { now: NOW, fetchImpl: store.fetchImpl });
  const client = createClient(origin, rid, async () => authorization, undefined, fetcher);
  const platform = createPlatformClient(origin, async () => authorization, undefined, fetcher);
  const rows = (where: any) => client(type).where(where).fetchPage({ $select: ['label'], $orderBy: { id: 'asc' } });
  const keys = async (where: any) => (await rows(where)).data.map(row => row.$primaryKey);

  await t.test('startsWith matches an adjacent phrase anywhere and only prefixes the final term', async () => {
    assert.deepEqual(await keys({ label: { $startsWith: 'ada lov' } }), ['0', '1', '4']);
    assert.deepEqual(await keys({ label: { $startsWith: 'a '.repeat(130) + 'bon' } }), ['8']);
    const result = await searchObjects(platform, rid, type.apiName, { select: ['id'], selectV2: [],
      where: { type: 'startsWith', field: 'label', value: 'ada lov' },
    });
    assert.deepEqual(result.data.map(row => row.__primaryKey).sort(), ['0', '1', '4']);
  });
  await t.test('an empty in filter preserves the base set even when the property is absent', async () => {
    assert.deepEqual(await keys({ label: { $in: [] } }), ['0', '1', '2', utc, '3', '4', '6', '7', '8']);
    assert.deepEqual(await keys({ $not: { label: { $in: [] } } }), []);
    assert.deepEqual(await keys({ $and: [{ label: { $in: [] } }, { id: '7' }] }), ['7']);
    assert.deepEqual(await keys({ label: { $in: ['Ada Loving'] } }), ['4']);
  });
  await t.test('timestamp properties compare instants while string properties and keys compare literal text', async () => {
    assert.deepEqual(await keys({ label: { $eq: offset } }), ['6']);
    assert.deepEqual(await keys({ id: { $eq: offset } }), []);
    assert.deepEqual(await keys({ instant: { $eq: offset } }), [utc, '6']);
    const dates = { id: { $in: [utc, '6'] } };
    assert.deepEqual(await keys({ $and: [dates, { label: { $lt: offset } }] }), [utc]);
    assert.deepEqual(await keys({ $and: [dates, { instant: { $lt: offset } }] }), []);
    assert.deepEqual((await client(type).where(dates).fetchPage({ $orderBy: { label: 'asc' } })).data.map(row => row.$primaryKey), [utc, '6']);
  });
});

test('official TypeScript OSDK applies positional and fuzzy interval filters on the Worker', async () => {
  const type = { type: 'object', apiName: 'IntervalReport' } as any;
  const labels = [
    'principal engineer', 'senior principal systems engineer',
    'engineer principal', 'senior staff engineering', 'staff product engineering',
    'receive', 'red red blue', 'red blue',
    'principal systems engineer staff', 'principal systems engineer and staff',
    'welcome hot water now', 'red x red blue', 'red blue red',
  ];
  const snapshot = buildOntologySnapshot({
    id: 'worker-interval-search',
    objectTypes: [{ id: type.apiName, key: ['id'], attributes: { id: 'string', title: 'string' } }],
    connectors: [{ id: 'reports', objectType: type.apiName }],
    facts: labels.map((title, index) => ({ connectorId: 'reports', id: String(index), title })),
  });
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const bindings = { ...env, ...ENV, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid };
  const origin = 'https://yataverse.com';
  const authorization = await token();
  const sent: { objectSet: { where: unknown } }[] = [];
  const fetcher: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname.endsWith('/objectSets/loadObjects')) sent.push(JSON.parse(String(init?.body)));
    return handle(request, bindings, { now: NOW, fetchImpl: store.fetchImpl });
  };
  const client = createClient(origin, rid, async () => authorization, undefined, fetcher);
  const select = (rule: any) => client(type).where({ title: { $interval: rule } });
  const ids = async (rule: any) => (await select(rule).fetchPage({ $orderBy: { id: 'asc' } })).data.map(row => row.$primaryKey);
  assert.deepEqual(await ids({ $match: 'principal engineer', $ordered: true, $maxGaps: 0 }), ['0']);
  assert.deepEqual(sent[0].objectSet.where, { type: 'interval', field: 'title',
    rule: { type: 'match', query: 'principal engineer', ordered: true, maxGaps: 0 } });
  assert.deepEqual(await ids({ $match: 'principal engineer', $ordered: true, $maxGaps: 1 }), ['0', '1', '8', '9']);
  assert.deepEqual(await ids({ $match: 'principal engineer', $ordered: false, $maxGaps: 0 }), ['0', '2']);
  assert.deepEqual(await ids({ $match: 'staff eng', $prefixOnLastTerm: true }), ['3']);
  assert.deepEqual(await ids({ $match: 'red red', $ordered: false }), ['11', '12', '6']);
  assert.deepEqual(await ids({ $match: 'red red blue', $ordered: false, $maxGaps: 0 }), ['12', '6']);
  assert.deepEqual(await ids({ $fuzzy: 'recieve', $fuzziness: 1 }), ['5']);
  assert.deepEqual(await ids({ $fuzzy: 'recieve', $fuzziness: 0 }), []);
  const nested = { $and: [
    { $match: 'principal engineer', $ordered: true, $maxGaps: 1 },
    { $or: [{ $match: 'staff', $ordered: true }, { $match: 'architect', $ordered: true }] },
  ], $ordered: true, $maxGaps: 0 };
  assert.deepEqual(await ids(nested), ['8']);
  assert.deepEqual(await ids({ $and: [
    { $match: 'welcome', $ordered: true },
    { $or: [{ $match: 'hot', $ordered: true }, { $match: 'hot water', $ordered: true, $maxGaps: 0 }] },
    { $match: 'now', $ordered: true },
  ], $ordered: true, $maxGaps: 0 }), ['10']);
  assert.equal((await select(nested).aggregate({ $select: { $count: 'unordered' } })).$count, 1);
  await assert.rejects(ids({ $fuzzy: 'recieve', $fuzziness: 3 }), { statusCode: 400, errorName: 'UnsupportedObjectSet' });
  await assert.rejects(ids({ $and: [], $ordered: true }), { statusCode: 400, errorName: 'UnsupportedObjectSet' });
  const alternatives = Array.from({ length: 8 }, () => ({
    $or: [{ $match: 'one', $ordered: true }, { $match: 'two', $ordered: true }],
  }));
  await assert.rejects(ids({ $and: alternatives, $ordered: true }), { statusCode: 400, errorName: 'UnsupportedObjectSet' });
  const platform = createPlatformClient(origin, async () => authorization, undefined, fetcher);
  const direct = await searchObjects(platform, rid, type.apiName, { select: ['id'], selectV2: [],
    where: { type: 'interval', field: 'title', rule: { type: 'prefixOnLastToken', query: 'staff eng' } },
  });
  assert.deepEqual(direct.data.map(row => row.__primaryKey), ['3']);
});

test('official TypeScript OSDK filters Struct and Struct-array fields on CAR-backed objects', async () => {
  const report = { type: 'object', apiName: 'StructReport' } as any;
  const attributes = {
    id: 'string', event: 'struct<status:string, recordTime:timestamp>',
    people: 'array<struct<firstName:string, lastName:string>>',
  };
  const snapshot = buildOntologySnapshot({
    id: 'worker-struct-search',
    objectTypes: [{ id: report.apiName, key: ['id'], attributes }],
    connectors: [{ id: 'reports', objectType: report.apiName }],
    facts: [
      { connectorId: 'reports', id: 'a', event: { status: 'ready', recordTime: '2026-11-30T15:00:00.000001Z' },
        people: [{ firstName: 'Ada', lastName: 'Chen' }, { firstName: 'Blake', lastName: 'Moreau' }] },
      { connectorId: 'reports', id: 'b', event: { status: 'other', recordTime: '2026-11-30T15:00:00.000002Z' },
        people: [{ firstName: 'Ada', lastName: null }] },
      { connectorId: 'reports', id: 'c', event: { status: null, recordTime: null }, people: [] },
      { connectorId: 'reports', id: 'd', event: null, people: null },
    ],
  });
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const bindings = { ...env, ...ENV, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid };
  const authorization = await token();
  const origin = 'https://yataverse.com';
  const requests: { objectSet: { where: unknown } }[] = [];
  const fetcher: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname.endsWith('/objectSets/loadObjects')) requests.push(JSON.parse(String(init?.body)));
    return handle(request, bindings, { now: NOW, fetchImpl: store.fetchImpl });
  };
  const client = createClient(origin, rid, async () => authorization, undefined, fetcher);
  const keys = async (where: object) => (await client(report).where(where).fetchPage({ $orderBy: { id: 'asc' } })).data.map(row => row.$primaryKey);
  const after = { event: { recordTime: { $gte: '2026-12-01T00:00:00.000002+09:00' } } };
  assert.deepEqual(await keys(after), ['b']);
  assert.deepEqual(requests[0].objectSet.where, { type: 'gte', value: '2026-12-01T00:00:00.000002+09:00',
    propertyIdentifier: { type: 'structField', propertyApiName: 'event', structFieldApiName: 'recordTime' } });
  assert.deepEqual(await keys({ event: { status: 'ready' } }), ['a']);
  assert.deepEqual(await keys({ event: { status: { $isNull: true } } }), ['c', 'd']);
  assert.deepEqual(await keys({ people: { $contains: { lastName: { $isNull: true } } } }), ['b', 'c', 'd']);
  const across = { $and: [
    { people: { $contains: { firstName: 'Ada' } } },
    { people: { $contains: { lastName: 'Moreau' } } },
  ] };
  assert.deepEqual(await keys(across), ['a']);
  assert.deepEqual(await keys({ $not: { people: { $contains: { lastName: 'Moreau' } } } }), ['b', 'c', 'd']);
  assert.equal((await client(report).where(across).aggregate({ $select: { $count: 'unordered' } })).$count, 1);
  await assert.rejects(keys({ event: { nonexistent: 'invalid' } }), { statusCode: 400, errorName: 'StructFieldNotFound' });
  await assert.rejects(keys({ id: { nonexistent: 'invalid' } }), { statusCode: 400, errorName: 'InvalidStructProperty' });
  const platform = createPlatformClient(origin, async () => authorization, undefined, fetcher);
  const direct = await searchObjects(platform, rid, report.apiName, {
    where: { type: 'eq', value: 'Moreau', propertyIdentifier: {
      type: 'structField', propertyApiName: 'people', structFieldApiName: 'lastName',
    } }, select: ['id'], selectV2: [],
  });
  assert.deepEqual(direct.data.map(row => row.__primaryKey), ['a']);
});

test('official TypeScript OSDK filters string properties with Foundry regex syntax on the Worker', async () => {
  const report = { type: 'object', apiName: 'RegexReport' } as any;
  const labels = ['cat', 'concatenate', 'Cat', 'v2.0', 'v2X0', 'dog', '555-1234', '灰💡', '^caret$', 'cat\n', ''];
  const snapshot = buildOntologySnapshot({
    id: 'worker-regex-search',
    objectTypes: [{ id: report.apiName, key: ['id'], attributes: { id: 'string', label: 'string', amount: 'integer' } }],
    connectors: [{ id: 'reports', objectType: report.apiName }],
    facts: labels.map((label, index) => ({ connectorId: 'reports', id: String(index).padStart(2, '0'), label, amount: index })),
  });
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const bindings = { ...env, ...ENV, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid };
  const authorization = await token();
  const origin = 'https://yataverse.com';
  const fetcher: typeof fetch = (input, init) => handle(new Request(input, init), bindings, { now: NOW, fetchImpl: store.fetchImpl });
  const client = createClient(origin, rid, async () => authorization, undefined, fetcher);
  const select = (pattern: string) => client(report).where({ label: { $matchesRegex: pattern } });
  const matching = async (pattern: string) => (await select(pattern).fetchPage({ $select: ['label'], $orderBy: { id: 'asc' } })).data.map(row => row.label);
  assert.deepEqual(await matching('cat'), ['cat']);
  assert.deepEqual(await matching('.*cat.*'), ['cat', 'concatenate', 'cat\n']);
  assert.deepEqual(await matching('cat|dog'), ['cat', 'dog']);
  assert.deepEqual(await matching('"v2.0"'), ['v2.0']);
  assert.deepEqual(await matching('v2.0'), ['v2.0', 'v2X0']);
  assert.deepEqual(await matching(String.raw`\d{3}-[0-9]{4}`), ['555-1234']);
  assert.deepEqual(await matching('灰.'), ['灰💡']);
  assert.deepEqual(await matching('^caret$'), ['^caret$']);
  assert.deepEqual(await matching(''), ['']);
  assert.equal((await select('cat|dog').aggregate({ $select: { $count: 'unordered' } })).$count, 2);
  await assert.rejects(select('[').fetchPage(), { statusCode: 400, errorName: 'UnsupportedObjectSet' });
  await assert.rejects(client(report).where({ amount: { $matchesRegex: '.*' } }).fetchPage(),
    { statusCode: 400, errorName: 'InvalidRegexProperty' });
  const platform = createPlatformClient(origin, async () => authorization, undefined, fetcher);
  const wire = await searchObjects(platform, rid, report.apiName, {
    where: { type: 'regex', field: 'label', value: '(cat|dog)' }, select: ['label'], selectV2: [],
  });
  assert.deepEqual(wire.data.map(row => row.label).sort(), ['cat', 'dog']);
});

test('official Platform SDK reads outgoing link type metadata on Worker catalogs and branches', async () => {
  const sourceType = 'Source';
  const targetType = 'Target';
  const branch = 'ri.branch..branch.link-metadata';
  const snapshot = buildOntologySnapshot({
    id: 'worker-outgoing-links',
    objectTypes: [sourceType, targetType].map(id => ({ id, key: ['id'], attributes: { id: 'string' } })),
    connectors: [{ id: 'sources', objectType: sourceType }, { id: 'targets', objectType: targetType }],
    facts: [{ connectorId: 'sources', id: 's' }, { connectorId: 'targets', id: 't' }],
    relations: ['second', 'first'].map(name => ({
      sourceObjectType: sourceType, sourceRelationApiName: name,
      targetObjectType: targetType, targetRelationApiName: name + 'Sources', links: [{ source: 's', target: 't' }],
    })),
    branches: { lab: { rid: branch } },
  });
  const store = fakeStore();
  for (const [cid, bytes] of snapshot.blocks) store.objects.set('ipld/' + cid, bytes);
  const bindings = { ...env, ...ENV, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid };
  const authorization = await token();
  const origin = 'https://yataverse.com';
  const fetcher: typeof fetch = (input, init) => handle(new Request(input, init), bindings, { now: NOW, fetchImpl: store.fetchImpl });
  const platform = createPlatformClient(origin, async () => authorization, undefined, fetcher);
  const first = await ObjectTypesV2.listOutgoingLinkTypes(platform, rid, sourceType, { pageSize: 1, branch });
  assert.deepEqual(first.data.map(link => link.apiName), ['first']);
  assert.ok(first.nextPageToken);
  const continuation = { pageSize: 1, pageToken: first.nextPageToken };
  const second = await ObjectTypesV2.listOutgoingLinkTypes(platform, rid, sourceType, { ...continuation, branch });
  assert.deepEqual(second.data.map(link => link.apiName), ['second']);
  assert.equal(second.nextPageToken, undefined);
  const detail = await ObjectTypesV2.getOutgoingLinkType(platform, rid, sourceType, 'first', { branch });
  assert.deepEqual(detail, first.data[0]);
  assert.equal(detail.objectTypeApiName, targetType);
  assert.equal(detail.forward, true);
  const reverseSide = await ObjectTypesV2.getOutgoingLinkType(platform, rid, targetType, 'firstSources', { branch });
  assert.equal(reverseSide.forward, false);
  assert.equal(reverseSide.linkTypeRid, detail.linkTypeRid);
  const typeRid = (await ObjectTypesV2.get(platform, rid, sourceType, { branch })).rid;
  const batchPath = origin + '/api/v2/ontologies/' + rid + '/outgoingLinkTypes/getByRidBatch?branch=' + branch;
  const rawBatch = { requests: [{ objectTypeRid: typeRid }] };
  assert.equal((await fetcher(batchPath, { method: 'POST', body: JSON.stringify(rawBatch) })).status, 401);
  const result = await ObjectTypesV2.getOutgoingLinkTypesByObjectTypeRidBatch(platform, rid,
    { ...rawBatch, filterLinkTypeRids: [detail.linkTypeRid] }, { branch, preview: true });
  assert.deepEqual(result.data[typeRid], [detail]);
  await assert.rejects(ObjectTypesV2.listOutgoingLinkTypes(platform, rid, sourceType, continuation),
    { statusCode: 400, errorName: 'InvalidPageToken' });
  await assert.rejects(ObjectTypesV2.getOutgoingLinkType(platform, rid, sourceType, 'missing', { branch }),
    { statusCode: 404, errorName: 'LinkTypeNotFound' });
  await assert.rejects(ObjectTypesV2.listOutgoingLinkTypes(platform, rid, 'Missing', {}),
    { statusCode: 404, errorName: 'ObjectTypeNotFound' });
  await assert.rejects(ObjectTypesV2.getOutgoingLinkType(platform, rid, sourceType, 'first', { branch: 'missing' }),
    { statusCode: 404, errorName: 'OntologyBranchNotFound' });

  const snapshotLinks = await ObjectTypesV2.listOutgoingLinkTypes(platform, 'yataverse', 'OntologySnapshot', {});
  assert.equal(snapshotLinks.data.length, 1);
  assert.equal(snapshotLinks.data[0].forward, false);
  const snapshotType = await ObjectTypesV2.get(platform, rid, 'OntologySnapshot', {});
  const objectBatch = await ObjectTypes293.getByRidBatch(platform, rid,
    { requests: [...rawBatch.requests, { objectTypeRid: snapshotType.rid }] }, { branch, preview: true });
  assert.deepEqual(objectBatch.data.map(item => item.rid), [typeRid, snapshotType.rid]);
  assert.deepEqual(objectBatch.data[1], snapshotType);
  const fullBatch = await ObjectTypes293.getFullMetadataBatch(platform, rid, {
    requests: [{ objectType: snapshotType.apiName }, { objectType: sourceType }], includeLinkTypes: true,
  }, { branch, preview: true, includeDatasources: true });
  assert.deepEqual(fullBatch.data[0].linkTypes, snapshotLinks.data);
  assert.deepEqual(fullBatch.data[1].linkTypes, [...first.data, ...second.data]);
  assert.deepEqual(fullBatch.data[1].objectType, objectBatch.data[0]);
  await assert.rejects(ObjectTypes293.getByRidBatch(platform, rid, rawBatch, { branch: 'missing' }),
    { statusCode: 404, errorName: 'OntologyBranchNotFound' });
  for (const route of ['getByRidBatch', 'getFullMetadataBatch']) {
    assert.equal((await fetcher(origin + '/api/v2/ontologies/' + rid + '/objectTypes/' + route,
      { method: 'POST', body: '{}' })).status, 401);
  }
  const snapshotBatch = await ObjectTypesV2.getOutgoingLinkTypesByObjectTypeRidBatch(platform, rid,
    { requests: [{ objectTypeRid: snapshotType.rid }], filterLinkTypeRids: [] }, { preview: true });
  assert.deepEqual(snapshotBatch.data[snapshotType.rid], snapshotLinks.data);
  assert.equal(snapshotLinks.data[0].foreignKeyPropertyApiName, undefined);
  assert.deepEqual(await ObjectTypesV2.getOutgoingLinkType(platform, rid, 'OntologySnapshot', 'parentSnapshot', {}),
    snapshotLinks.data[0]);

  await assert.rejects(ObjectTypesV2.listOutgoingLinkTypes(platform, rid, 'OntologySnapshot', { pageToken: 'invalid' }),
    { statusCode: 400, errorName: 'InvalidPageToken' });

  const android = 'ri.ontology.yataverse.ontology.awai-7735hs-distribution';
  const catalogTypes = await ObjectTypesV2.list(platform, android, {});
  const types = await Promise.all(catalogTypes.data.map(type => ObjectTypesV2.getFullMetadata(platform, android, type.apiName, { preview: true })));
  const type = types.find(type => type.linkTypes.length > 0);
  assert.ok(type);
  const catalogLinks = await ObjectTypesV2.listOutgoingLinkTypes(platform, android, type.objectType.apiName, {});
  const catalogBatch = await ObjectTypesV2.getOutgoingLinkTypesByObjectTypeRidBatch(platform, android,
    { requests: [{ objectTypeRid: type.objectType.rid }], filterLinkTypeRids: [] }, { preview: true });
  assert.deepEqual(catalogBatch.data[type.objectType.rid], type.linkTypes);
  assert.deepEqual((await ObjectTypes293.getByRidBatch(platform, android,
    { requests: [{ objectTypeRid: type.objectType.rid }] }, { preview: true })).data, [type.objectType]);
  const catalogFull = await ObjectTypes293.getFullMetadataBatch(platform, android,
    { requests: [{ objectType: type.objectType.apiName }], includeLinkTypes: true }, { preview: true });
  assert.deepEqual(catalogFull.data[0].linkTypes, catalogLinks.data);
  assert.deepEqual(catalogLinks.data, type.linkTypes.toSorted((a, b) => a.apiName.localeCompare(b.apiName)));
  assert.deepEqual(await ObjectTypesV2.getOutgoingLinkType(platform, android, type.objectType.apiName,
    catalogLinks.data[0].apiName, {}), catalogLinks.data[0]);

  const path = origin + '/api/v2/ontologies/' + rid + '/objectTypes/Source/outgoingLinkTypes';
  const anonymous = await fetcher(path);
  assert.equal(anonymous.status, 401);
  const denied = await fetcher(path, { headers: { authorization: 'Bearer ' + await token({ scope: 'other' }) } });
  assert.equal(denied.status, 403);
});

test('official SDKs read CAR links through Object Sets, link pages and a pinned Worker Scenario', async () => {
  const device = { type: 'object', apiName: 'Device' } as const;
  const source = 'a/source';
  const branch = 'ri.branch..branch.lab';
  const input = {
    id: 'worker-concrete-links',
    objectTypes: [
      { id: device.apiName, name: 'Device', key: ['id'], attributes: { id: 'string', label: 'string' } },
      { id: 'Room', name: 'Room', key: ['id'], attributes: { id: 'string', label: 'string', number: 'integer' },
        derivedProperties: { upperLabel: 'UPPER(label)' } },
    ],
    connectors: [{ id: 'devices', objectType: device.apiName }, { id: 'rooms', objectType: 'Room' }],
    facts: [
      { connectorId: 'devices', id: source, label: 'Source' }, { connectorId: 'devices', id: 'b', label: 'Unlinked' },
      { connectorId: 'devices', id: 'loadLinks', label: 'Lookup sentinel' },
      { connectorId: 'rooms', id: 'one', label: 'Floor 1', number: 1 },
      { connectorId: 'rooms', id: 'floor/2', label: 'Floor 2', number: 2 },
      { connectorId: 'rooms', id: 'three', label: 'Floor 3', number: 3 },
      { connectorId: 'rooms', id: 'search', label: 'Lookup sentinel', number: 0 },
    ],
    relations: [{
      sourceObjectType: device.apiName, sourceRelationApiName: 'rooms',
      targetObjectType: 'Room', targetRelationApiName: 'devices',
      links: ['one', 'floor/2', 'three', 'floor/2'].map(target => ({ source, target })),
    }],
    branches: { lab: {
      rid: branch, deletes: [{ objectType: 'Room', primaryKey: 'three' }],
      modifies: [{ objectType: 'Room', primaryKey: 'floor/2', properties: { label: 'Lab floor' } }],
    } },
  };
  const snapshot = buildOntologySnapshot(input);
  const replacement = buildOntologySnapshot({ ...input, facts: input.facts.map(row => row.id === 'one' ? { ...row, label: 'New floor' } : row) });
  const store = fakeStore();
  for (const [cid, bytes] of [...snapshot.blocks, ...replacement.blocks]) store.objects.set('ipld/' + cid, bytes);
  const initial = {
    ...ENV, ...env, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_TEMPORARY_OBJECT_SET_KEY: randomBytes(32).toString('base64url'),
  };
  let bindings = initial;
  const fetcher: typeof fetch = (input, init) => handle(new Request(input, init), bindings, { now: NOW, fetchImpl: store.fetchImpl });
  const readerToken = await token();
  const bearer = await token({ scope: 'api:ontologies-read api:ontologies-write' });
  const other = await token({ subject: 'another-person' });
  const origin = 'https://yataverse.com';
  const client = createClient(origin, rid, async () => readerToken, undefined, fetcher);
  const branchClient = createClient(origin, rid, async () => bearer, { UNSTABLE_DO_NOT_USE_BRANCH: branch }, fetcher);
  const platform = createPlatformClient(origin, async () => readerToken, undefined, fetcher);
  const scenario = await createScenario(branchClient);
  const scenarioRid = scenario.getScenarioReference();
  const withRoomTotals = client(device).withProperties({
    roomCount: base => base.pivotTo('rooms').aggregate('$count'),
    totalNumber: base => base.pivotTo('rooms').aggregate('number:sum'),
  });
  const firstTotal = await withRoomTotals.where({ roomCount: { $gt: 0 } }).fetchPage({
    $select: ['roomCount', 'totalNumber'], $orderBy: { roomCount: 'desc' },
  });
  assert.deepEqual(firstTotal.data.map(row => [row.$primaryKey, row.roomCount, row.totalNumber]), [[source, 3, 6]]);
  const branched = await branchClient(device).withProperties({ roomCount: base => base.pivotTo('rooms').aggregate('$count') })
    .fetchOne(source, { $select: ['roomCount'] });
  assert.equal(branched.roomCount, 2);
  assert.equal((await withRoomTotals.aggregate({ $select: { 'roomCount:sum': 'unordered' } })).roomCount.sum, 3);
  const searchBase = { select: [], selectV2: [] };
  const filter: Parameters<typeof searchObjects>[3] = {
    ...searchBase,
    where: { type: 'and', value: [
      { type: 'gte', field: 'number', value: 1 },
      { type: 'containsAllTermsInOrderPrefixLastTerm', field: 'label', value: 'lab fl' },
    ] },
    selectV2: [{ type: 'property', apiName: 'label' }, { type: 'primaryKeyProperty' }],
    defaultLoadLevel: { type: 'noLoadLevel' }, excludeRid: true, snapshot: true,
  };
  const found = await searchObjects(platform, rid, 'Room', filter, { branch, executeInMemoryOnly: true });
  assert.deepEqual(found, { data: [{ __apiName: 'Room', __primaryKey: 'floor/2', __title: 'floor/2', id: 'floor/2', label: 'Lab floor' }], totalCount: '1' });
  const one = { ...searchBase, where: { type: 'eq', field: 'id', value: 'one' } } as const;
  assert.equal((await searchObjects(platform, rid, 'Room', { ...one })).data[0].upperLabel, undefined);
  assert.equal((await searchObjects(platform, rid, 'Room', { ...one, loadOntologyDefinedDerivedProperties: true })).data[0].upperLabel, 'FLOOR 1');
  assert.equal((await searchObjects(platform, rid, 'Room', { ...one, select: ['upperLabel'] })).data[0].upperLabel, 'FLOOR 1');
  await assert.rejects(searchObjects(platform, rid, 'Missing', searchBase), { statusCode: 404, errorName: 'ObjectTypeNotFound' });
  await assert.rejects(searchObjects(platform, rid, 'Room', { ...searchBase, select: ['label'], selectV2: filter.selectV2 }),
    { statusCode: 400, errorName: 'InvalidSearchProjection' });
  await assert.rejects(searchObjects(platform, rid, 'Room', { ...searchBase, orderBy: { orderType: 'relevance', fields: [] } }),
    { statusCode: 400, errorName: 'UnsupportedSearchOrdering' });
  await assert.rejects(searchObjects(platform, rid, 'Room', { ...searchBase, where: { type: 'and', value: [
    { type: 'eq', field: 'id', value: 'missing' },
    { type: 'eq', field: 'unknown', value: 'value' },
  ] } }), { statusCode: 400, errorName: 'PropertyNotFound' });
  const deep = { type: 'not', value: { type: 'not', value: { type: 'not', value: one.where } } } as const;
  await assert.rejects(searchObjects(platform, rid, 'Room', { ...searchBase, where: deep }),
    { statusCode: 400, errorName: 'UnsupportedSearchFilter' });
  const detail = await fetcher(`${base}/${rid}/objects/Room/search`, { headers: { authorization: `Bearer ${readerToken}` } });
  assert.equal((await detail.json()).__primaryKey, 'search');
  const metadata = await searchObjects(platform, rid, 'OntologySnapshot', {
    ...searchBase, where: { type: 'gte', field: 'factCount', value: 1 },
  });
  assert.deepEqual(metadata.data.map(row => row.basisCid), [snapshot.basisCid]);
  const scenarioSearch = (credential = readerToken) => fetcher(`${base}/${rid}/objects/Room/search?scenarioRid=${scenarioRid}`, {
    method: 'POST', headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...searchBase, select: ['label'], where: { type: 'eq', field: 'id', value: 'floor/2' } }),
  });
  assert.equal((await (await scenarioSearch()).json()).data[0].label, 'Lab floor');
  assert.equal((await (await scenarioSearch(other)).json()).errorName, 'OntologyScenarioNotFound');
  const selected = { $select: ['label'], $orderBy: { label: 'asc' } } as const;
  assert.deepEqual((await client(device).pivotTo('rooms').fetchPage(selected)).data.map(room => room.label),
    ['Floor 1', 'Floor 2', 'Floor 3']);
  assert.deepEqual((await branchClient(device).pivotTo('rooms').fetchPage(selected)).data.map(room => room.label),
    ['Floor 1', 'Lab floor']);
  const item = await scenario(device).fetchOne(source);
  assert.deepEqual((await item.$link.rooms.fetchPage(selected)).data.map(room => room.label), ['Floor 1', 'Lab floor']);
  const loaded = [];
  for await (const entry of branchClient(device).experimental_asyncIterLinks(['rooms'])) loaded.push(entry.target.$primaryKey);
  assert.deepEqual(loaded.sort(), ['floor/2', 'one']);

  const bulk = { primaryKeys: [source, 'b', 'absent', source], links: ['rooms'], pageSize: 1 };
  const locator = (type, key) => ({ __apiName: type, __primaryKey: key });
  const group = (target) => ({
    sourceObject: locator('Device', source),
    linkedObjects: [{ linkType: 'rooms', targetObject: locator('Room', target) }],
  });
  const bulkFirst = await loadLinksByType(platform, rid, 'Device', bulk, { branch, preview: true, executeInMemoryOnly: true });
  assert.equal(bulkFirst.data.length, 1);
  const targets = bulkFirst.data[0].linkedObjects.map(entry => entry.targetObject?.__primaryKey);
  assert.deepEqual(bulkFirst.data, [group(targets[0])]);
  assert.ok(bulkFirst.nextPageToken);
  const bulkNext = { ...bulk, pageToken: bulkFirst.nextPageToken };
  const bulkSecond = await loadLinksByType(platform, rid, 'Device', bulkNext, { branch, preview: true });
  assert.equal(bulkSecond.nextPageToken, undefined);
  targets.push(...bulkSecond.data[0].linkedObjects.map(entry => entry.targetObject?.__primaryKey));
  assert.deepEqual(bulkSecond.data, [group(targets[1])]);
  assert.deepEqual(targets.sort(), ['floor/2', 'one']);
  assert.equal((await loadLinksByType(platform, rid, 'Device', { ...bulk, pageSize: 5 })).data[0].linkedObjects.length, 3);
  assert.deepEqual((await loadLinksByType(platform, rid, 'Device', { primaryKeys: ['b', 'absent'], links: ['rooms'] })).data, []);
  await assert.rejects(loadLinksByType(platform, rid, 'Device', { primaryKeys: ['absent'], links: ['unknown'] }),
    { statusCode: 404, errorName: 'LinkTypeNotFound' });
  await assert.rejects(loadLinksByType(platform, rid, 'Device', { ...bulk, primaryKeys: [] }),
    { statusCode: 400, errorName: 'InvalidPrimaryKeys' });
  await assert.rejects(loadLinksByType(platform, rid, 'Device', bulkNext, { preview: true }),
    { statusCode: 400, errorName: 'InvalidPageToken' });
  await assert.rejects(loadLinksByType(platform, rid, 'Device', { ...bulkNext, primaryKeys: [source] }, { branch, preview: true }),
    { statusCode: 400, errorName: 'InvalidPageToken' });
  const otherPlatform = createPlatformClient(origin, async () => other, undefined, fetcher);
  await assert.rejects(loadLinksByType(otherPlatform, rid, 'Device', bulkNext, { branch, preview: true }),
    { statusCode: 400, errorName: 'InvalidPageToken' });
  const setLinks = { objectSet: { type: 'base' as const, objectType: 'Device' }, links: ['rooms'], pageSize: 1 };
  const setFirst = await OntologyObjectSets.loadLinks(platform, rid, setLinks, { branch, preview: true });
  assert.ok(setFirst.nextPageToken);
  const setNext = { ...setLinks, pageToken: setFirst.nextPageToken };
  const setLast = await OntologyObjectSets.loadLinks(platform, rid, setNext, { branch, preview: true });
  assert.notEqual(setLast.data[0].sourceObject.__primaryKey, setFirst.data[0].sourceObject.__primaryKey);
  for (const [reader, query] of [[otherPlatform, { branch, preview: true }], [platform, { preview: true }]] as const) {
    await assert.rejects(OntologyObjectSets.loadLinks(reader, rid, setNext, query),
      { statusCode: 400, errorName: 'InvalidPageToken' });
  }
  assert.equal((await getObject(platform, rid, 'Device', 'loadLinks', {})).__primaryKey, 'loadLinks');

  const scopedBulk = (credential = readerToken) => fetcher(`${base}/yataverse/objects/Device/loadLinks?preview=true&scenarioRid=${scenarioRid}`, {
    method: 'POST', headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...bulk, pageSize: 5 }),
  });
  assert.equal((await (await scopedBulk()).json()).data[0].linkedObjects.length, 2);
  assert.equal((await (await scopedBulk(other)).json()).errorName, 'OntologyScenarioNotFound');

  const listOptions = { branch, select: ['label'], orderBy: 'number:desc', pageSize: 1, excludeRid: true, snapshot: true };
  const first = await LinkedObjectV2.listLinkedObjects(platform, rid, 'Device', source, 'rooms', listOptions);
  assert.deepEqual(first.data.map(row => [row.__primaryKey, row.label, row.number, row.__rid]), [['floor/2', 'Lab floor', undefined, undefined]]);
  assert.ok(first.nextPageToken);
  const second = await LinkedObjectV2.listLinkedObjects(platform, rid, 'Device', source, 'rooms',
    { ...listOptions, pageToken: first.nextPageToken });
  assert.deepEqual(second.data.map(row => row.label), ['Floor 1']);
  assert.equal(second.nextPageToken, undefined);
  const liveOptions = { ...listOptions, snapshot: false };
  const liveFirst = await LinkedObjectV2.listLinkedObjects(platform, rid, 'Device', source, 'rooms', liveOptions);
  assert.deepEqual(liveFirst.data.map(row => row.label), ['Lab floor']);
  assert.match(liveFirst.nextPageToken!, /^y1\./);
  const liveNext = { ...liveOptions, pageToken: liveFirst.nextPageToken };
  await assert.rejects(LinkedObjectV2.listLinkedObjects(platform, rid, 'Device', source, 'rooms', { ...liveNext, branch: undefined }),
    { statusCode: 400, errorName: 'InvalidPageToken' });
  const branchSetOptions = {
    objectSet: { type: 'base' as const, objectType: 'Room' }, select: ['label'], selectV2: [], pageSize: 1,
    orderBy: { fields: [{ field: 'number', direction: 'desc' }] },
  };
  const branchSetPage = await OntologyObjectSets.loadObjectsOrInterfaces(platform, rid, branchSetOptions, { preview: true, branch });
  assert.deepEqual(branchSetPage.data.map(row => row.label), ['Lab floor']);
  assert.ok(branchSetPage.nextPageToken);
  const branchSetNext = { ...branchSetOptions, pageToken: branchSetPage.nextPageToken };
  await assert.rejects(OntologyObjectSets.loadObjectsOrInterfaces(platform, rid, branchSetNext, { preview: true }),
    { statusCode: 400, errorName: 'InvalidPageToken' });
  const annex = await LinkedObjectV2.getLinkedObject(platform, rid, 'Device', source, 'rooms', 'floor/2', { branch, select: ['number'], excludeRid: true });
  assert.equal(annex.number, 2);
  assert.equal(annex.label, undefined);
  assert.equal(annex.__rid, undefined);
  await assert.rejects(LinkedObjectV2.getLinkedObject(platform, rid, 'Device', source, 'rooms', 'three', { branch, select: [] }),
    { statusCode: 404, errorName: 'LinkedObjectNotFound' });
  assert.deepEqual((await LinkedObjectV2.listLinkedObjects(platform, rid, 'Device', 'b', 'rooms', { select: [] })).data, []);
  await assert.rejects(LinkedObjectV2.listLinkedObjects(platform, rid, 'Device', source, 'unknown', { select: [] }),
    { statusCode: 404, errorName: 'LinkTypeNotFound' });

  const url = new URL(`${base}/yataverse/objects/Device/${encodeURIComponent(source)}/links/rooms`);
  url.searchParams.set('scenarioRid', scenarioRid);
  url.searchParams.set('pageSize', '1');
  url.searchParams.set('orderBy', 'number:asc');
  const getLink = (value = readerToken, target = url) => fetcher(target, { headers: { authorization: `Bearer ${value}` } });
  const scopePage = await (await getLink()).json();
  assert.equal(scopePage.data[0].label, 'Floor 1');
  assert.ok(scopePage.nextPageToken);
  url.searchParams.set('pageToken', scopePage.nextPageToken);
  const unscoped = new URL(url);
  unscoped.searchParams.delete('scenarioRid');
  unscoped.searchParams.set('branch', branch);
  assert.equal((await (await getLink(readerToken, unscoped)).json()).errorName, 'InvalidPageToken');
  assert.equal((await (await getLink(other)).json()).errorName, 'OntologyScenarioNotFound');
  const scopedLinks = await fetcher(`${base}/yataverse/objectSets/loadLinks?preview=true&scenarioRid=${scenarioRid}`, {
    method: 'POST', headers: { authorization: `Bearer ${readerToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ objectSet: { type: 'base', objectType: device.apiName }, links: ['rooms'], pageSize: 1 }),
  });
  assert.equal(scopedLinks.status, 200);
  assert.deepEqual((await scopedLinks.json()).data[0].linkedObjects.map(entry => entry.targetObject.__primaryKey).sort(), ['floor/2', 'one']);

  bindings = { ...initial, FOUNDRY_SNAPSHOT_CID: replacement.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: snapshot.basisCid };
  assert.equal((await (await getLink()).json()).data[0].label, 'Lab floor');
  await assert.rejects(loadLinksByType(platform, rid, 'Device', bulkNext, { branch, preview: true }),
    { statusCode: 400, errorName: 'InvalidPageToken' });
  assert.deepEqual((await LinkedObjectV2.listLinkedObjects(platform, rid, 'Device', source, 'rooms', liveNext)).data.map(row => row.label),
    ['New floor']);
  assert.deepEqual((await OntologyObjectSets.loadObjectsOrInterfaces(platform, rid, branchSetNext, { preview: true, branch }))
    .data.map(row => row.label), ['New floor']);
  bindings = { ...bindings, READ_DENY_CIDS: replacement.blockCids.registry };
  await assert.rejects(LinkedObjectV2.listLinkedObjects(platform, rid, 'Device', source, 'rooms', liveNext), { statusCode: 451 });
  bindings = { ...bindings, READ_DENY_CIDS: snapshot.blockCids.registry };
  assert.equal((await getLink()).status, 451);
  assert.equal((await scopedBulk()).status, 451);
  bindings = { ...initial, FOUNDRY_SNAPSHOT_CID: replacement.basisCid };
  assert.equal((await (await getLink()).json()).errorName, 'OntologyScenarioNotFound');
});

test('official SDK creates encrypted Worker Scenarios and reads a pinned CAR branch through OSDK and SQL', async () => {
  const device = { type: 'object', apiName: 'Device' } as const;
  const named = { type: 'interface', apiName: 'NamedScenarioDevice' } as const;
  const branchRid = 'ri.branch..branch.lab';
  const input = {
    id: 'worker-scenario-snapshot',
    objectTypes: [{
      id: device.apiName, name: 'Device', key: ['id'],
      attributes: { id: 'string', label: 'string', value: 'integer' },
      implements: [named.apiName],
    }, { id: 'Room', name: 'Room', key: ['id'], attributes: { id: 'string', label: 'string' } }],
    interfaces: [{ id: named.apiName, properties: { label: 'string' } }],
    connectors: [{ id: 'devices', objectType: device.apiName }, { id: 'rooms', objectType: 'Room' }],
    facts: [
      { connectorId: 'devices', id: 'a', label: 'main one', value: 3 },
      { connectorId: 'devices', id: 'b', label: 'main two', value: 5 },
      { connectorId: 'rooms', id: 'r', label: 'Lab room' },
    ],
    relations: [{
      sourceObjectType: 'Device', sourceRelationApiName: 'rooms',
      targetObjectType: 'Room', targetRelationApiName: 'devices', links: [{ source: 'a', target: 'r' }],
    }],
    branches: { lab: { rid: branchRid, modifies: [
      { objectType: device.apiName, primaryKey: 'a', properties: { label: 'lab one', value: 13 } },
    ] } },
  };
  const snapshot = buildOntologySnapshot(input);
  const replacement = buildOntologySnapshot({ ...input, facts: input.facts.map(fact =>
    fact.id === 'a' ? { ...fact, label: 'replacement one', value: 31 } : fact) });
  const store = fakeStore();
  for (const [cid, bytes] of [...snapshot.blocks, ...replacement.blocks]) store.objects.set('ipld/' + cid, bytes);
  const initial = {
    ...ENV, ...env, MAX_BLOCK_BYTES: '16777216', FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_TEMPORARY_OBJECT_SET_KEY: randomBytes(32).toString('base64url'),
  };
  let bindings = initial;
  let elapsed = 0;
  let failScenarioWrite = false;
  const fetcher: typeof fetch = (resource, options) => handle(new Request(resource, options), bindings, {
    fetchImpl: (url, init) => failScenarioWrite && init?.method === 'PUT' && new URL(url).pathname.includes('/foundry-scenarios/')
      ? Promise.resolve(new Response(null, { status: 503 })) : store.fetchImpl(url, init),
    now: () => new Date(NOW().getTime() + elapsed),
  });
  const readToken = await token();
  const writerToken = await token({ scope: 'api:ontologies-read api:ontologies-write api:sql-queries-execute' });
  const otherToken = await token({ scope: 'api:ontologies-read api:ontologies-write api:sql-queries-execute', subject: 'another-person' });
  const endpoint = 'https://yataverse.com';
  const reader = (value = readToken) => createClient(endpoint, rid, async () => value, undefined, fetcher);
  const platform = (value = writerToken) => createPlatformClient(endpoint, async () => value, undefined, fetcher);
  const expireAfter = new Date(NOW().getTime() + 30_000);
  const existingWrites = () => store.log.filter(entry => entry.method === 'PUT').length;
  const createRequest = () => fetcher(`${base}/yataverse/scenarios/create?preview=true`, {
    method: 'POST', headers: { authorization: `Bearer ${writerToken}`, 'content-type': 'application/json' }, body: '{}',
  });

  const writeOnly = await token({ scope: 'api:ontologies-write' });
  const expectScopeChallenge = async (operation: string) => {
    const before = existingWrites();
    for (const bearer of [readToken, writeOnly]) {
      const response = await fetcher(`${base}/yataverse/scenarios/${operation}?preview=true`, {
        method: 'POST', headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
        ...(operation === 'create' ? { body: '{}' } : {}),
      });
      assert.equal(response.status, 403);
      assert.equal((await response.json()).errorName, 'PermissionDenied');
      assert.equal(response.headers.get('www-authenticate'),
        'Bearer error="insufficient_scope", scope="api:ontologies-read api:ontologies-write"');
    }
    assert.equal(existingWrites(), before);
  };
  await expectScopeChallenge('create');
  await assert.rejects(createScenario(reader()), { statusCode: 403, errorName: 'PermissionDenied' });
  await assert.rejects(OntologyScenarios.createScenario(platform(), 'yataverse', {
    base: { type: 'branch', branch: 'missing' },
  }), { statusCode: 404, errorName: 'OntologyBranchNotFound' });
  await assert.rejects(createScenario(reader(writerToken), { expireAfter: new Date(NOW().getTime() - 1) }),
    { statusCode: 400, errorName: 'InvalidOntologyScenarioExpiration' });
  bindings = { ...initial, FOUNDRY_SCENARIO_KEY: '' };
  await expectScopeChallenge('create');
  const unavailable = await createRequest();
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).errorName, 'OntologyScenariosUnavailable');
  bindings = { ...initial, WRITE_REQUEST_LIMITER: { limit: async () => ({ success: false }) } };
  const limited = await createRequest();
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).errorName, 'OntologyScenarioWriteLimited');
  assert.equal(existingWrites(), 0);
  bindings = initial;
  failScenarioWrite = true;
  const failedWrite = await createRequest();
  assert.equal(failedWrite.status, 503);
  assert.equal((await failedWrite.json()).errorName, 'OntologyScenariosUnavailable');
  assert.equal(existingWrites(), 0);
  failScenarioWrite = false;

  const main = await createScenario(reader(writerToken), { expireAfter });
  const branchClient = createClient(endpoint, rid, async () => writerToken, {
    UNSTABLE_DO_NOT_USE_BRANCH: branchRid,
  }, fetcher);
  const branchScenario = await createScenario(branchClient, { expireAfter });
  const scenarioRid = branchScenario.getScenarioReference();
  assert.equal(existingWrites(), 2);
  await expectScopeChallenge(scenarioRid + '/rebase');
  const key = 'ipld/foundry-scenarios/' + scenarioRid.split('.').at(-1);
  const ciphertext = store.objects.get(key);
  assert.ok(ciphertext);
  assert.equal(ciphertext.toString('utf8').split('.').length, 5);
  assert.doesNotMatch(ciphertext.toString('utf8'), /test-user|lab one|basisCid/);
  await assert.rejects(withScenario(reader(otherToken), scenarioRid).getEditedEntityTypes(), {
    statusCode: 404, errorName: 'OntologyScenarioNotFound',
  });
  await assert.rejects(OntologyScenarios.listScenarioEditedEntityTypes(platform(), 'awai-7735hs-distribution', scenarioRid, {
    preview: true,
  }), { statusCode: 404, errorName: 'OntologyScenarioNotFound' });

  const scoped = withScenario(reader(), scenarioRid);
  assert.deepEqual(await scoped.getEditedEntityTypes(), { objectTypes: [], linkTypes: [] });
  const writerScenario = withScenario(reader(writerToken), scenarioRid);
  await assert.rejects(writerScenario.EXPERIMENTAL_DO_NOT_USE_rebase(),
    { statusCode: 503, errorName: 'OntologyScenariosUnavailable' });
  bindings = {
    ...initial, FOUNDRY_SNAPSHOT_CID: replacement.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_SCENARIO_REVISIONS: { getByName: () => ({
      getRevision: async () => null,
      compareAndSet: async () => 'conflict',
    }) },
  };
  await assert.rejects(writerScenario.EXPERIMENTAL_DO_NOT_USE_rebase(),
    { statusCode: 409, errorName: 'OntologyScenarioRevisionConflict' });
  assert.equal((await scoped(device).fetchOne('a')).label, 'lab one');
  bindings = { ...initial, FOUNDRY_SCENARIO_REVISIONS: { getByName: () => ({
    getRevision: async () => { throw new Error('coordination unavailable'); },
  }) } };
  await assert.rejects(scoped(device).fetchOne('a'), { statusCode: 503, errorName: 'OntologyScenariosUnavailable' });
  bindings = initial;
  const scopedOptions = { $pageSize: 1, $orderBy: { label: 'asc' } } as const;
  const first = await scoped(device).fetchPage(scopedOptions);
  assert.deepEqual(first.data.map(row => row.label), ['lab one']);
  assert.ok(first.nextPageToken);
  const next = { ...scopedOptions, $nextPageToken: first.nextPageToken };
  assert.deepEqual((await scoped(device).fetchPage(next)).data.map(row => row.label), ['main two']);
  await assert.rejects(main(device).fetchPage(next), { errorName: 'InvalidPageToken' });
  const one = await scoped(device).fetchOne('a', { $select: ['label', 'value'] });
  assert.equal(one.label, 'lab one');
  assert.equal(one.value, 13);
  assert.equal((await main(device).fetchOne('a')).label, 'main one');
  const room = { type: 'object', apiName: 'Room' } as const;
  assert.equal((await scoped(room).fetchOne('r')).label, 'Lab room');
  const direct = new URL(`${base}/yataverse/objects/Device/a`);
  direct.searchParams.set('scenarioRid', scenarioRid);
  direct.searchParams.set('select', 'label');
  const selected = await fetcher(direct, { headers: { authorization: `Bearer ${readToken}` } });
  assert.equal(selected.status, 200);
  const selectedBody = await selected.json();
  assert.equal(selectedBody.__primaryKey, 'a');
  assert.equal(selectedBody.label, 'lab one');
  assert.equal(selectedBody.value, undefined);
  direct.pathname = direct.pathname.replace(/a$/, 'missing');
  const missing = await fetcher(direct, { headers: { authorization: `Bearer ${readToken}` } });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).errorName, 'ObjectNotFound');


  assert.deepEqual((await scoped(named).fetchPage({ $select: ['label'] })).data.map(row => row.label),
    ['lab one', 'main two']);
  const linked = await OntologyObjectSets.loadMultipleObjectTypes(platform(), rid, {
    objectSet: { type: 'searchAround', link: 'rooms', objectSet: { type: 'base', objectType: device.apiName } },
    select: ['label'], selectV2: [],
  }, { preview: true, scenarioRid });
  assert.deepEqual(linked.data.map(room => room.label), ['Lab room']);

  const { objectSetRid: savedSet } = await OntologyObjectSets.createTemporary(platform(), rid, {
    objectSet: {
      type: 'filter', where: { type: 'eq', field: 'label', value: 'lab one' },
      objectSet: { type: 'asType', entityType: device.apiName, objectSet: { type: 'interfaceBase', interfaceType: named.apiName } },
    },
  }, { preview: true });
  assert.deepEqual((await hydrateObjectSetFromRid(scoped, device, savedSet).fetchPage()).data.map(row => row.label), ['lab one']);
  assert.deepEqual((await hydrateObjectSetFromRid(main, device, savedSet).fetchPage()).data, []);
  assert.equal((await branchScenario(device).fetchOne('a')).label, 'lab one');

  const sql = async (scenario = scenarioRid, extra = {}) => {
    const response = await SqlQueries.executeOntology(platform(), {
      ontologyIdentifier: rid, query: 'SELECT label, value FROM Device ORDER BY label', scenarioRid: scenario, ...extra,
    }, { preview: true });
    return decodeArrowIpcStream(new Uint8Array(await response.arrayBuffer())).rows;
  };
  assert.deepEqual(await sql(scenarioRid, { branch: 'lab' }), [{ label: 'lab one', value: 13 }, { label: 'main two', value: 5 }]);
  assert.deepEqual(await sql(scenarioRid, {
    query: 'SELECT label FROM chosen',
    tableProviders: { chosen: { type: 'reference', reference: savedSet } },
  }), [{ label: 'lab one' }]);
  await assert.rejects(sql(scenarioRid, { branch: 'main' }), { errorName: 'ScenarioBranchMismatch' });
  await assert.rejects(sql(scenarioRid, { ontologyIdentifier: 'awai-7735hs-distribution' }), { errorName: 'OntologyScenarioNotFound' });

  bindings = { ...initial, FOUNDRY_SNAPSHOT_CID: replacement.basisCid, FOUNDRY_ADDITIONAL_SNAPSHOT_CID: snapshot.basisCid };
  assert.equal((await withScenario(reader(), scenarioRid)(device).fetchOne('a')).label, 'lab one');
  assert.deepEqual((await sql(main.getScenarioReference()))[0], { label: 'main one', value: 3 });
  assert.equal((await sql(undefined, { scenarioRid: undefined }))[1].label, 'replacement one');

  bindings = { ...bindings, READ_DENY_CIDS: snapshot.blockCids.registry };
  await assert.rejects(sql(), { statusCode: 451, errorName: 'SnapshotUnavailable' });
  await assert.rejects(withScenario(reader(), scenarioRid)(device).fetchOne('a'), { statusCode: 451 });
  await assert.rejects(scoped.getEditedObjects(device), { statusCode: 451, errorName: 'SnapshotUnavailable' });
  bindings = { ...initial, FOUNDRY_SNAPSHOT_CID: replacement.basisCid };
  await assert.rejects(sql(), { statusCode: 404, errorName: 'OntologyScenarioNotFound' });
  await assert.rejects(scoped.getEditedObjects(device), { statusCode: 404, errorName: 'OntologyScenarioNotFound' });

  bindings = initial;
  const corrupted = Buffer.from(ciphertext);
  corrupted[0] = 46;
  store.objects.set(key, corrupted);
  const corruptRead = await fetcher(`${endpoint}/api/v2/sqlQueries/executeOntology?preview=true`, {
    method: 'POST', headers: { authorization: `Bearer ${writerToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ontologyIdentifier: rid, query: 'SELECT label FROM Device', scenarioRid }),
  });
  assert.equal(corruptRead.status, 503);
  assert.equal((await corruptRead.json()).errorName, 'OntologyScenariosUnavailable');
  store.objects.set(key, ciphertext);
  elapsed = 30_000;
  await assert.rejects(sql(), { statusCode: 404, errorName: 'OntologyScenarioNotFound' });
  await assert.rejects(scoped.getEditedEntityTypes(), { statusCode: 404, errorName: 'OntologyScenarioNotFound' });
  await assert.rejects(scoped.getEditedObjects(device), { statusCode: 404, errorName: 'OntologyScenarioNotFound' });
});

test('the Multipass browser issuer rejects writes and requires a tracked grant for SQL', async () => {
  const issuer = 'https://yataverse.com/multipass';
  const read = await get('', await token({ issuer }));
  assert.equal(read.status, 200);
  const broad = await get('', await token({ issuer, scope: 'api:ontologies-read api:ontologies-write' }));
  assert.equal(broad.status, 401);
  const untracked = await get('', await token({ issuer, scope: 'api:ontologies-read api:sql-queries-execute' }));
  assert.equal(untracked.status, 401);
  const foreign = await get('', await token({ issuer: issuer + '/unknown' }));
  assert.equal(foreign.status, 401);
});
