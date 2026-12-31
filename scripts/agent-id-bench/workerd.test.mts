// item 876: regression tests of the ledger Durable Object in local workerd (miniflare).
//   pnpm --dir scripts/agent-id-bench install --ignore-workspace --frozen-lockfile
//   node --test scripts/agent-id-bench/workerd.test.mts
import test from 'node:test';
import { directClients, MediaSets, readOriginal } from '../../test/foundry/direct-client-versions.mts';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { on, once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { request as requestHttp } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream, degrees, rgb } from 'pdf-lib';
import { decode as decodePng, encode as encodePng } from 'fast-png';
import { __EXPERIMENTAL__NOT_SUPPORTED_YET__getBulkLinks as getBulkLinks,
  __EXPERIMENTAL__NOT_SUPPORTED_YET__linkSubscriptions } from '@osdk/api/unstable';
import type { Attachment, AttachmentUpload, CipherText, GeotimeSeriesProperty, InterfaceDefinition, Media, MediaUpload, ObjectTypeDefinition, QueryDefinition, TimeSeriesProperty } from '@osdk/api';
import { assertSubscriptionReplay } from '../../test/foundry/subscription-replay.mts';
import { assertRidSubscription } from '../../test/foundry/rid-subscription.mts';
import { assertBatchReads, assertRidReads, batchRows, batchType, ridRows, ridTypes } from '../../test/foundry/static-rid.mts';
import { assertLinkRefresh, childIds, largeParent } from '../../test/foundry/link-refresh.mts';
import { createObjectClient } from '../../src/osdk/object-client.mts';
import { watchItem } from '../../test/foundry/object-client.mts';
import { assertObjectRefresh, objectIds } from '../../test/foundry/object-refresh.mts';
import { assertUnsupportedSubscription } from '../../test/foundry/subscription-traversal.mts';
import { watchLinks } from '../../test/foundry/watch-links.mts';
import { branchClientArgs } from '../../src/osdk/branch-transport.mts';
import { checkCipherEncryption, defaultChannel, encryptionCalls, plaintext as cipherInput } from '../../test/foundry/cipher-encryption.mts';
import { getEditsHistory as readObjectEditHistory } from 'osdk-ontologies-293/v2/ObjectTypeV2';
import { checkGeotemporal, observations } from '../../test/foundry/geotemporal.mts';
import { loadGeotemporalSeriesEntries } from 'osdk-ontologies-293/v2/GeotemporalSeriesProperty';
import { assignFile, checkAssignedFile, checkAssignedUploads } from '../../test/foundry/attachment-rid.mts';
import { createAttachmentUpload, createClient, createPlatformClient, createScenario, withScenario } from '@osdk/client';
import { createAndFetchTempObjectSetRid, createMediaFromReference, hydrateObjectSetFromRid } from '@osdk/client/internal';
import { Actions as KeyedActions } from 'osdk-ontologies-293';
import { Actions, OntologiesV2, OntologyObjectSets, OntologyScenarios } from '@osdk/foundry.ontologies';
import { execute as executeOntologyQuery } from '@osdk/foundry.ontologies/Query';
import { get as getOntologyQueryType, getByRidBatch as getOntologyQueryTypeBatch, list as listOntologyQueryTypes } from '@osdk/foundry.ontologies/QueryType';
import { aggregate as aggregateObjects, list as listObjects, loadLinks as loadLinksByType, search as searchObjects } from '@osdk/foundry.ontologies/OntologyObjectV2';
import { listLinkedObjects } from '@osdk/foundry.ontologies/LinkedObjectV2';
import { get as getActionMetadata, search as searchActionTypes } from '@osdk/foundry.ontologies/ActionTypeV2';
import { search as searchActionDetails } from '@osdk/foundry.ontologies/ActionTypeFullMetadata';
import { streamPoints } from '@osdk/foundry.ontologies/TimeSeriesPropertyV2';
import { tableFromIPC } from 'apache-arrow';
import WebSocket from 'ws';
import { __EXPERIMENTAL__NOT_SUPPORTED_YET__executeStreamingFunction as streamingFunction, transformAndWait, type MediaTransformation } from '@osdk/api/unstable';
import { SqlQueries, type ExecuteOntologySqlQueryRequest } from '@osdk/foundry.sqlqueries';
import { Branches, Datasets, Files, Transactions, Views } from '@osdk/foundry.datasets';
import { assertDatasetsCoreClients } from '../../test/foundry/datasets-core.mts';
import { assertDatasetsViewsClients } from '../../test/foundry/datasets-views.mts';
import { assertDatasetsSchemaReadsClients } from '../../test/foundry/datasets-schema-reads.mts';
import { assertDatasetsOpsHealthClients } from '../../test/foundry/datasets-ops-health.mts';
import {
  ADMIN_ORG_ALPHA,
  ADMIN_ORG_BETA,
  assertAdminUsersGroupsClients,
  createAdminUsersGroupsFixture,
  GROUP_ENG_ID,
  GROUP_PLATFORM_ID,
  GROUP_SECURITY_ID,
  USER_ALICE_ID,
  USER_BADPIC_ID,
  USER_BOB_ID,
  USER_CAROL_ID,
  USER_DELETED_ID,
} from '../../test/foundry/admin-users-groups.mts';
import {
  assertAdminMarkingsClients,
  CAT_AUDIENCE_ID,
  CAT_LEVEL_ID,
  CAT_MANDATORY_ID,
  CAT_ORG_ID,
  CAT_RETIRED_ID,
  createAdminMarkingsFixture,
  MARKING_HIGH_ID,
  MARKING_INTERNAL_ID,
  MARKING_RELEASE_A_ID,
} from '../../test/foundry/admin-markings.mts';
import {
  ADMIN_ENROLLMENT_RID,
  assertAdminOrganizationsClients,
  createAdminOrganizationsFixture,
  ROLE_ENROLLMENT_ADMIN_ID,
  ROLE_ORG_ADMIN_ID,
  ROLE_ORG_EDITOR_ID,
  ROLE_ORG_VIEWER_ID,
} from '../../test/foundry/admin-organizations.mts';
import {
  ADMIN_ENROLLMENT_SECONDARY_RID,
  assertAdminEnrollmentAuthClients,
  AUTH_PROVIDER_OIDC_RID,
  AUTH_PROVIDER_SAML_RID,
  createAdminEnrollmentAuthFixture,
  GROUP_PROTECTED_ID,
  RESOURCE_DOC_HIGH_RID,
  RESOURCE_DOC_RELEASE_A_RID,
  ROLE_ENROLLMENT_VIEWER_ID,
  USER_PROTECTED_ID,
} from '../../test/foundry/admin-enrollment-auth.mts';
import {
  ANTHROPIC_MODEL,
  APP_RID,
  assertThirdPartyAppsLmWidgetsClients,
  ATTRIBUTION_RID,
  KNOWN_WIDGET_ID,
  MISSING_APP_RID,
  MISSING_REPO_RID,
  MISSING_WIDGET_SET_RID,
  OPENAI_MODEL,
  PLATFORM_DOMAINS_CATALOG,
  PLATFORM_DOMAINS_MODELS,
  REPO_RID,
  STANDALONE_REPO_RID,
  WIDGET_SET_NO_REPO_RID,
  WIDGET_SET_RID,
} from '../../test/foundry/third-party-apps-lm-widgets.mts';
import {
  assertMediaTransformsLlmProxyClients,
  buildLlmProxyRoutesForSubjects,
  buildMediaTransformFixtureItems,
  mediaReferenceFor,
  PARITY_MEDIA_SET_RID,
  PARITY_ONTOLOGY_RID,
  PARITY_PNG_ITEM_RID,
  PROXY_ATTRIBUTION_RID,
  PROXY_CHAT_MODEL,
  PROXY_CLIENT_ID,
  PROXY_EMBEDDING_MODEL,
  PROXY_ISSUER,
  PROXY_UPSTREAM_BEARER,
} from '../../test/foundry/media-transforms-llm-proxy.mts';
import {
  CHAT_COMPLETIONS_PATH,
  EMBEDDINGS_PATH,
  LMS_EXECUTE_SCOPE,
  createDeterministicOpenAiProxyBackend,
} from '../../src/osdk/llm-openai-proxy.mts';
import {
  AIP_AGENTS_ROOT,
  STUDIO_READ_SCOPE,
  STUDIO_WRITE_SCOPE,
} from '../../src/osdk/aip-agents.mts';
import {
  AIP_AGENTS_CLIENT_ID,
  AIP_AGENTS_ISSUER,
  AIP_PRIMARY_AGENT_RID,
  AIP_READONLY_AGENT_RID,
  AIP_SECONDARY_AGENT_RID,
  assertAipAgentsCatalogSessionsClients,
  buildAipAgentsCatalogFixture,
} from '../../test/foundry/aip-agents-catalog-sessions.mts';
import {
  AIP_EXEC_AGENT_RID,
  AIP_EXEC_CLIENT_ID,
  AIP_EXEC_INITIAL_ROWS,
  AIP_EXEC_ISSUER,
  AIP_EXEC_MISSING_SESSION_RID,
  AIP_EXEC_MISSING_TRACE_ID,
  AIP_EXEC_ONTOLOGY_RID,
  AIP_EXEC_SUBJECT,
  AIP_EXEC_UPSTREAM_BEARER,
  assertAipAgentsExecutionTracesClients,
  buildAipExecutionCatalogFixture,
  buildAipExecutionLlmRoutes,
  createAipExecutionOfflineLlmBackend,
} from '../../test/foundry/aip-agents-execution-traces.mts';
import {
  ASYNC_SQL_LAB_BRANCH,
  ASYNC_SQL_MEASUREMENT_ROWS,
  assertAsyncSqlClients,
  assertAsyncSqlLifecycleClients,
  assertOntologySqlClients,
  type AsyncSqlGate,
} from '../../test/foundry/ontology-sql-clients.mts';
import { assertOntologySqlMediaNegotiation } from '../../test/foundry/ontology-sql-parameter-fixture.mts';
import { assertSavedSqlFormats } from '../../test/foundry/saved-sql-fixture.mts';
import { adminDirectoryFixture, adminReader, alternateAdminReader, assertAdminUsers } from '../../test/foundry/admin-users-fixture.mts';
import { adminMarkingFixture, assertAdminMarkings } from '../../test/foundry/admin-markings-fixture.mts';
import { assertLmsProtocol, lmsBackend, lmsConfiguration, lmsOrigin, lmsPrincipal, lmsScope } from '../../test/foundry/chat-completions-fixture.mts';
import { startFunctionExecutionCoordinator } from '../../src/osdk/function-execution-coordinator.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../../src/ontology.mts';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { page } from '../../src/osdk/query.mts';
import { assertAsyncFunctionsV2, assertFunctionsV2, assertGeneratedQuerySdk, assertOntologyQueryCatalog, assertOntologyQueryVersions, branchRid, deferredName, Execution, executeAsyncV2, globalName, globalRid, preview, Query, sqlName, sqlPriceFunction } from '../../test/foundry/functions-query-fixture.mts';
import { OntologyValueTypes } from 'osdk-ontologies-293';
import { assertFunctionValueTypes, assertOntologyValueTypes, ValueType, VersionId } from '../../test/foundry/function-value-types-fixture.mts';
import { previousValueType, valueTypeCatalog, valueTypeRid } from '../../test/foundry/function-value-types-model.mts';
import { assertGroupedItems, groupedItems } from '../../test/foundry/grouped-items.mts';
import { fakeB2, start } from './harness.mts';
import { assertPrivateCarRoutes, carReader, privateCarFixture } from '../../test/foundry/private-ontology-car-fixture.mts';
import { accessScopes, assertPrivateAccessView, privateAccessFixture, restrictedReader } from '../../test/foundry/private-access-view-fixture.mts';
import { assertPrivateMarkings, privateMarkingsFixture } from '../../test/foundry/private-property-markings-fixture.mts';
import { assertPrivateBranches, branchScopes, privateBranchesFixture } from '../../test/foundry/private-branch-fixture.mts';
import { assertPrivateScenario, createScenarioRevisionFixture, editScenarioFixture, privateScenarioFixture, scenarioOtherClient, scenarioOtherSubject, scenarioScopes } from '../../test/foundry/private-scenario-fixture.mts';
import { DEFAULT_LIMITS } from '../../worker/src/agent-identity.mts';
import {
  resolveFoundryCoordinators,
  type AyatoriScenarioRevisions,
  type AyatoriWorkerDatasetRevisions,
} from '../../worker/src/ayatori-foundry-revisions.mts';
import { child as stagedChild, functionBranchRid, setLabel as stagedSetLabel, staged, stagedSnapshot, sqlFunctions as stagedSqlFunctions } from '../../test/foundry/worker-staged-fixture.mts';

const many = (n, f) => Promise.all(Array.from({ length: n }, (_, i) => f(i)));

const WORKERD_B2_AYATORI_ENV = {
  B2_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
  B2_BUCKET: 'bucket',
  B2_KEY_ID: 'kid',
  B2_APP_KEY: 'secret',
  B2_PREFIX: 'ipld/',
  FOUNDRY_AYATORI_ZERO_DO: 'true',
} as const;

type WorkerdB2Target = Pick<ReturnType<typeof fakeB2>, 'outbound'>;

function b2FetchFor(b2: WorkerdB2Target): typeof fetch {
  return (input, init) => b2.outbound(new Request(input, init));
}

async function ayatoriScenarioRevisions(b2: WorkerdB2Target): Promise<AyatoriScenarioRevisions> {
  return resolveFoundryCoordinators(WORKERD_B2_AYATORI_ENV, { fetchImpl: b2FetchFor(b2) })
    .scenarioRevisions as AyatoriScenarioRevisions;
}

async function ayatoriDatasetRevisions(b2: WorkerdB2Target): Promise<AyatoriWorkerDatasetRevisions> {
  return resolveFoundryCoordinators(WORKERD_B2_AYATORI_ENV, { fetchImpl: b2FetchFor(b2) })
    .datasetRevisions as AyatoriWorkerDatasetRevisions;
}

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

// A clean checkout has no scratch directory before the first isolated store.
await mkdir(join(process.cwd(), '.agent-output'), { recursive: true });

test('Foundry Chat Completions serves authorized JSON and live SSE in Workerd', async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (scope: string, clientId = lmsPrincipal.clientId) => new SignJWT({ scope, client_id: clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'lms-chat', typ: 'at+jwt' })
    .setIssuer(lmsPrincipal.issuer).setAudience(lmsOrigin).setSubject(lmsPrincipal.subject)
    .setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const backend = lmsBackend();
  const { mf } = await start({
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'lms-chat' }] }),
    FOUNDRY_LMS_ROUTES: lmsConfiguration, FOUNDRY_LMS_UPSTREAM_BEARER: 'fixture-upstream-service-secret',
  }, undefined, undefined, false, undefined, { FOUNDRY_LMS_UPSTREAM: backend.fetch });
  t.after(() => mf.dispose());
  const [bearer, reader, unlisted] = await Promise.all([issue(lmsScope), issue('api:ontologies-read'), issue(lmsScope, 'unlisted')]);
  await assertLmsProtocol((input, init) => mf.dispatchFetch(input, init), bearer, reader, unlisted, backend);
});

test('official Platform Admin SDK reads Users and CBAC directories in Workerd', async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (principal: typeof adminReader, scope: string) => new SignJWT({ scope, client_id: principal.clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'admin-directory', typ: 'at+jwt' })
    .setIssuer(principal.issuer).setAudience('https://yataverse.com').setSubject(principal.subject)
    .setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const { mf } = await start({
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'admin-directory' }] }),
    FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(adminDirectoryFixture()),
  });
  t.after(() => mf.dispose());
  const [bearer, alternate, ontologyOnly] = await Promise.all([
    issue(adminReader, 'api:admin-read'),
    issue(alternateAdminReader, 'api:admin-read'),
    issue(adminReader, 'api:ontologies-read'),
  ]);
  await assertAdminUsers((input, init) => mf.dispatchFetch(input, init), bearer, alternate, ontologyOnly);
  const { mf: markings } = await start({
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'admin-directory' }] }),
    FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(adminMarkingFixture()),
  });
  t.after(() => markings.dispose());
  await assertAdminMarkings((input, init) => markings.dispatchFetch(input, init), bearer, alternate, ontologyOnly);
});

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
  const reader = await issue(carReader.clientId);
  await assertPrivateCarRoutes(fetcher, fixture, reader, await issue('other-app'));

  const origin = 'https://yataverse.com';
  const platform = createPlatformClient(origin, async () => reader, undefined, fetcher);
  const query = async () => {
    const stream = await SqlQueries.executeOntology(platform, {
      ontologyIdentifier: fixture.ontologyRid, query: 'SELECT COUNT(*) AS total FROM ontology_quads',
    }, { preview: true });
    return Number(decodeArrowIpcStream(new Uint8Array(await stream.arrayBuffer())).rows[0].total);
  };
  assert.equal(await query(), fixture.snapshot.stats.quads);
  const unavailable = async () => {
    // Observe a single failed read without SDK retries.
    const response = await fetcher(origin + '/api/v2/sqlQueries/executeOntology?preview=true', {
      method: 'POST', headers: { authorization: 'Bearer ' + reader, 'content-type': 'application/json' },
      body: JSON.stringify({ ontologyIdentifier: fixture.ontologyRid, query: 'SELECT COUNT(*) AS total FROM ontology_quads' }),
    });
    assert.equal(response.status, 503);
    assert.partialDeepStrictEqual(await response.json(), { errorName: 'SnapshotUnavailable' });
  };
  const key = '/bucket/ipld/' + fixture.storeKey;
  b2.objects.delete(key);
  await unavailable();
  const damaged = Uint8Array.from(fixture.encrypted);
  damaged[damaged.length - 8] ^= 1;
  b2.objects.set(key, damaged);
  await unavailable();
  b2.objects.set(key, fixture.encrypted);
  assert.equal(await query(), fixture.snapshot.stats.quads);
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

for (const packed of [false, true]) test(
  'official SDK reauthorizes the selected private Scenario revision through workerd' + (packed ? ' with packed facts and RDF' : ''),
  { timeout: 18000 }, async t => {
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
  const fixture = await privateScenarioFixture('ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222', packed);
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
  const namespace = await ayatoriScenarioRevisions(running.b2);
  const stored = await readRevision(namespace.getByName(scenarioRid));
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
      // The SDK may still be processing an unsubscribe when the revision changes.
      // Hold every subscriber read so a different socket cannot take the barrier.
      if (path.endsWith(stale.storeKey) && ++staleReads >= 2) {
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
  await assertSavedSqlFormats(sdk(executeOnly), sdk(readOnly), "FROM Child WHERE id = 'old'", (id, accept) =>
    mf.dispatchFetch(`https://yataverse.com/api/v2/sqlQueries/${id}/getResults`, {
      headers: { authorization: `Bearer ${readOnly}`, accept },
    }));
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


test('Async SQL Queries v2 (ID 51-54) contract matches across three official TypeScript clients on workerd', { timeout: 25000 }, async t => {
  const snapshot = buildOntologySnapshot({
    id: 'async-sql-parity-car',
    objectTypes: [{
      id: 'Measurement',
      key: ['id'],
      attributes: { id: 'string', reading: 'long', amount: 'decimal(22,3)', observed: 'timestamp' },
    }],
    connectors: [{ id: 'readings', objectType: 'Measurement' }],
    facts: ASYNC_SQL_MEASUREMENT_ROWS.map(row => ({ connectorId: 'readings', ...row })),
    branches: { lab: ASYNC_SQL_LAB_BRANCH },
  });
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const ontology = 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222';
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const bearer = await new SignJWT({ scope: 'api:ontologies-read api:sql-queries-execute api:sql-queries-read', client_id: 'async-sql-parity' })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'async-sql-parity' })
    .setIssuer('https://auth.awai.network')
    .setAudience('https://yataverse.com')
    .setSubject('async-sql-parity-user')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
  const { mf } = await start({
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'async-sql-parity' }] }),
  }, b2);
  t.after(() => mf.dispose());
  await assertAsyncSqlClients(t, 'https://yataverse.com', ontology, bearer,
    (input, init) => mf.dispatchFetch(input, init));
});


test('Async SQL Queries v2 (ID 51-54) running, cancel and failure lifecycle matches across three official clients on workerd', { timeout: 30000 }, async t => {
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'async-sql-lifecycle-'));
  const key = randomBytes(32).toString('base64url');
  const coordinator = await startFunctionExecutionCoordinator({ directory, key });
  const releases: Array<() => void> = [];
  let mf: Awaited<ReturnType<typeof start>>['mf'] | undefined;
  t.after(async () => {
    for (const release of releases) release();
    await mf?.dispose();
    await coordinator.close();
    await rm(directory, { recursive: true, force: true });
  });

  const snapshot = buildOntologySnapshot({
    id: 'async-sql-lifecycle-car',
    objectTypes: [{
      id: 'Measurement',
      key: ['id'],
      attributes: { id: 'string', reading: 'long', amount: 'decimal(22,3)', observed: 'timestamp' },
    }],
    connectors: [{ id: 'readings', objectType: 'Measurement' }],
    facts: ASYNC_SQL_MEASUREMENT_ROWS.map(row => ({ connectorId: 'readings', ...row })),
    branches: { lab: ASYNC_SQL_LAB_BRANCH },
  });
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const host = 'async-sql-lifecycle.yataverse.test';
  let pendingGate: { entering: () => void; resume: Promise<void> } | undefined;
  const gate: AsyncSqlGate = {
    blockNext() {
      const entering = Promise.withResolvers<void>();
      const resume = Promise.withResolvers<void>();
      pendingGate = { entering: entering.resolve, resume: resume.promise };
      releases.push(resume.resolve);
      return { entered: entering.promise, release: resume.resolve };
    },
  };
  const egress = {
    ...b2,
    outbound: async (request: Request) => {
      const url = new URL(request.url);
      if (url.hostname === host) {
        const body = await request.arrayBuffer();
        return fetch(new URL(url.pathname, coordinator.url), { method: 'POST', headers: request.headers, body });
      }
      if (pendingGate && request.method === 'PUT' && url.pathname.includes('/foundry-sql-results/')) {
        const active = pendingGate;
        pendingGate = undefined;
        active.entering();
        await active.resume;
      }
      return b2.outbound(request);
    },
  };
  const ontology = 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222';
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const bearer = await new SignJWT({ scope: 'api:ontologies-read api:sql-queries-execute api:sql-queries-read', client_id: 'async-sql-lifecycle' })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'async-sql-lifecycle' })
    .setIssuer('https://auth.awai.network')
    .setAudience('https://yataverse.com')
    .setSubject('async-sql-lifecycle-user')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
  mf = (await start({
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'async-sql-lifecycle' }] }),
    FOUNDRY_SQL_RESULT_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_SQL_ASYNC_ENABLED: 'true',
    FOUNDRY_SQL_RESULT_WAIT_MS: '400',
    FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://' + host,
    FOUNDRY_EXECUTION_COORDINATOR_KEY: key,
  }, egress)).mf;

  await assertAsyncSqlLifecycleClients(t, 'https://yataverse.com', bearer,
    (input, init) => mf!.dispatchFetch(input, init), gate);
});


test('Datasets v2 core (15 ops) contract matches across three official TypeScript clients on workerd', { timeout: 30000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222';
  const b2 = fakeB2();
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = await new SignJWT({ scope: 'api:datasets-read api:datasets-write', client_id: 'datasets-core-parity' })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'datasets-core-parity' })
    .setIssuer('https://auth.awai.network')
    .setAudience('https://yataverse.com')
    .setSubject('datasets-core-parity-user')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_DATASET_TRANSACTION_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'datasets-core-parity' }] }),
  }, b2);
  t.after(() => mf.dispose());
  await assertDatasetsCoreClients(t, 'https://yataverse.com', token,
    (input, init) => mf.dispatchFetch(input, init));
});

test('Datasets v2 Views (6 ops) contract matches across three official TypeScript clients on workerd', { timeout: 30000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.77776666-5555-4444-3333-222211110000';
  const b2 = fakeB2();
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = await new SignJWT({ scope: 'api:datasets-read api:datasets-write', client_id: 'datasets-views-parity' })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'datasets-views-parity' })
    .setIssuer('https://auth.awai.network')
    .setAudience('https://yataverse.com')
    .setSubject('datasets-views-parity-user')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_DATASET_TRANSACTION_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'datasets-views-parity' }] }),
  }, b2);
  t.after(() => mf.dispose());
  await assertDatasetsViewsClients(t, 'https://yataverse.com', token,
    (input, init) => mf.dispatchFetch(input, init));
});

test('Datasets v2 Schema/Table/History (6 ops) contract matches across three official TypeScript clients on workerd', { timeout: 30000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.66665555-4444-3333-2222-111100009999';
  const b2 = fakeB2();
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = await new SignJWT({ scope: 'api:datasets-read api:datasets-write', client_id: 'datasets-schema-reads-parity' })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'datasets-schema-reads-parity' })
    .setIssuer('https://auth.awai.network')
    .setAudience('https://yataverse.com')
    .setSubject('datasets-schema-reads-parity-user')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_DATASET_TRANSACTION_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'datasets-schema-reads-parity' }] }),
  }, b2);
  t.after(() => mf.dispose());
  await assertDatasetsSchemaReadsClients(t, 'https://yataverse.com', token,
    (input, init) => mf.dispatchFetch(input, init));
});

test('Datasets v2 Ops/Health (6 ops) contract matches across three official TypeScript clients on workerd', { timeout: 30000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.44443333-2222-1111-0000-999988887777';
  const b2 = fakeB2();
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = await new SignJWT({
    scope: 'api:datasets-read api:datasets-write api:orchestration-read api:data-health-read',
    client_id: 'datasets-ops-health-parity',
  })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'datasets-ops-health-parity' })
    .setIssuer('https://auth.awai.network')
    .setAudience('https://yataverse.com')
    .setSubject('datasets-ops-health-parity-user')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_DATASET_TRANSACTION_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'datasets-ops-health-parity' }] }),
  }, b2);
  t.after(() => mf.dispose());
  await assertDatasetsOpsHealthClients(
    t,
    'https://yataverse.com',
    token,
    (input, init) => mf.dispatchFetch(input, init),
    async (datasetRid, ops) => {
      const ns = await ayatoriDatasetRevisions(b2);
      await ns.getByName(JSON.stringify([ontology, datasetRid])).putOpsMetadata(ops);
    },
  );
});

test('Datasets v2 Ops/Health enforce OAuth scopes, browser CORS, isolation and restart persistence on workerd', { timeout: 30000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.33332222-1111-0000-9999-888877776666';
  const folder = 'ri.compass.main.folder.cccccccc-dddd-eeee-ffff-000000000001';
  const b2 = fakeB2();
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (subject: string, scope: string, clientId = 'ops-health-cli') =>
    new SignJWT({ scope, client_id: clientId })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'ops-health-sec' })
      .setIssuer('https://auth.awai.network')
      .setAudience('https://yataverse.com')
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
  const bindings = {
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_DATASET_TRANSACTION_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'ops-health-sec' }] }),
  };
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'datasets-ops-restart-'));
  let running: Awaited<ReturnType<typeof start>> | undefined;
  t.after(async () => {
    await running?.mf.dispose();
    await rm(directory, { recursive: true, force: true });
  });
  running = await start(bindings, b2, directory);
  const client = (jwt: string) => createPlatformClient('https://yataverse.com', async () => jwt, undefined,
    (input, init) => running!.mf.dispatchFetch(input, init));

  const fullScope = 'api:datasets-read api:datasets-write api:orchestration-read api:data-health-read';
  const ownerToken = await issue('ops-owner-a', fullScope);
  const datasetsOnlyToken = await issue('ops-owner-a', 'api:datasets-read');
  const orchestrationOnlyToken = await issue('ops-owner-a', 'api:orchestration-read');
  const ontologyOnlyToken = await issue('ops-owner-a', 'api:ontologies-read');
  const otherUserToken = await issue('ops-owner-b', fullScope);

  const ownerSdk = client(ownerToken);
  const datasetsOnlySdk = client(datasetsOnlyToken);
  const orchestrationOnlySdk = client(orchestrationOnlyToken);
  const ontologyOnlySdk = client(ontologyOnlyToken);
  const otherUserSdk = client(otherUserToken);

  const ds = await Datasets.create(ownerSdk, { name: 'persisted-ops-ds', parentFolderRid: folder });
  const txOpen = await Transactions.create(ownerSdk, ds.rid, { transactionType: 'SNAPSHOT' });
  const tx = await Transactions.commit(ownerSdk, ds.rid, txOpen.rid);

  const schedRid = 'ri.scheduler.main.schedule.11111111-1111-1111-1111-111111111111';
  const buildRid = 'ri.foundry.main.build.11111111-1111-1111-1111-111111111111';
  const jobRid = 'ri.foundry.main.job.11111111-1111-1111-1111-111111111111';
  const check = {
    rid: 'ri.data-health.main.check.11111111-1111-1111-1111-111111111111',
    groups: [] as string[],
    config: {
      type: 'buildStatus' as const,
      subject: { datasetRid: ds.rid, branchId: 'master' },
      statusCheckConfig: { severity: 'CRITICAL' as const },
    },
  };
  const report = {
    rid: 'ri.data-health.main.check-report.11111111-1111-1111-1111-111111111111',
    check,
    result: { status: 'PASSED' as const, message: 'OK' },
    createdTime: '2026-12-10T00:00:00Z',
  };

  const ns = await ayatoriDatasetRevisions(running.b2);
  await ns.getByName(JSON.stringify([ontology, ds.rid])).putOpsMetadata({
    schedules: [{ scheduleRid: schedRid, branchName: 'master' }],
    jobs: [{
      jobRid,
      buildRid,
      branchName: 'master',
      transactionRid: tx.rid,
      submittedTime: '2026-12-10T00:00:00Z',
      startedTime: '2026-12-10T00:00:05Z',
      finishedTime: '2026-12-10T00:01:00Z',
    }],
    healthChecks: [{ check, branchName: 'master', latestReport: report }],
  });

  // OAuth scope enforcement across all 6 endpoints
  await assert.rejects(
    Datasets.getSchedules(datasetsOnlySdk, ds.rid),
    { statusCode: 403, errorName: 'GetDatasetSchedulesPermissionDenied', parameters: { datasetRid: ds.rid } },
  );
  await assert.rejects(
    Datasets.getSchedules(orchestrationOnlySdk, ds.rid),
    { statusCode: 403, errorName: 'GetDatasetSchedulesPermissionDenied', parameters: { datasetRid: ds.rid } },
  );
  await assert.rejects(
    Transactions.build(datasetsOnlySdk, ds.rid, tx.rid, { preview: true }),
    { statusCode: 403, errorName: 'BuildTransactionPermissionDenied', parameters: { datasetRid: ds.rid, transactionRid: tx.rid } },
  );
  await assert.rejects(
    Datasets.jobs(ontologyOnlySdk, ds.rid, { orderBy: [] }, { preview: true }),
    { statusCode: 403, errorName: 'GetDatasetJobsPermissionDenied', parameters: { datasetRid: ds.rid } },
  );
  await assert.rejects(
    Transactions.job(ontologyOnlySdk, ds.rid, tx.rid, { preview: true }),
    { statusCode: 403, errorName: 'JobTransactionPermissionDenied', parameters: { datasetRid: ds.rid, transactionRid: tx.rid } },
  );
  await assert.rejects(
    Datasets.getHealthChecks(datasetsOnlySdk, ds.rid, { preview: true }),
    { statusCode: 403, errorName: 'GetDatasetHealthChecksPermissionDenied', parameters: { datasetRid: ds.rid } },
  );
  await assert.rejects(
    Datasets.getHealthCheckReports(datasetsOnlySdk, ds.rid, { preview: true }),
    { statusCode: 403, errorName: 'GetDatasetHealthCheckReportsPermissionDenied', parameters: { datasetRid: ds.rid } },
  );

  // Verify WWW-Authenticate scope challenge on dual-scope endpoints
  const schedDenied = await running.mf.dispatchFetch(`https://yataverse.com/api/v2/datasets/${ds.rid}/getSchedules`, {
    headers: { authorization: 'Bearer ' + datasetsOnlyToken },
  });
  assert.equal(schedDenied.status, 403);
  assert.match(schedDenied.headers.get('www-authenticate') ?? '', /scope="api:orchestration-read api:datasets-read"/);

  const healthDenied = await running.mf.dispatchFetch(`https://yataverse.com/api/v2/datasets/${ds.rid}/getHealthChecks?preview=true`, {
    headers: { authorization: 'Bearer ' + datasetsOnlyToken },
  });
  assert.equal(healthDenied.status, 403);
  assert.match(healthDenied.headers.get('www-authenticate') ?? '', /scope="api:data-health-read api:datasets-read"/);

  // Browser origin checks: disallowed origin rejected, allowed origin succeeds on read/query POST /jobs
  const evilOrigin = await running.mf.dispatchFetch(`https://yataverse.com/api/v2/datasets/${ds.rid}/getSchedules`, {
    headers: { origin: 'https://evil.example', authorization: 'Bearer ' + ownerToken },
  });
  assert.equal(evilOrigin.status, 403);
  assert.equal((await evilOrigin.json()).errorName, 'BrowserOriginNotAllowed');

  const allowedBrowserJobs = await running.mf.dispatchFetch(`https://yataverse.com/api/v2/datasets/${ds.rid}/jobs?preview=true`, {
    method: 'POST',
    headers: { origin: 'http://localhost:5173', authorization: 'Bearer ' + ownerToken, 'content-type': 'application/json' },
    body: JSON.stringify({ orderBy: [] }),
  });
  assert.equal(allowedBrowserJobs.status, 200);
  assert.equal(allowedBrowserJobs.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.deepEqual(await allowedBrowserJobs.json(), { data: [{ jobRid }] });

  // Cross-user isolation: another user with full scopes cannot read owner's dataset ops/health (404)
  await assert.rejects(Datasets.getSchedules(otherUserSdk, ds.rid), { statusCode: 404, errorName: 'DatasetNotFound' });
  await assert.rejects(Datasets.jobs(otherUserSdk, ds.rid, { orderBy: [] }, { preview: true }), { statusCode: 404, errorName: 'DatasetNotFound' });
  await assert.rejects(Transactions.build(otherUserSdk, ds.rid, tx.rid, { preview: true }), { statusCode: 404, errorName: 'DatasetNotFound' });
  await assert.rejects(Transactions.job(otherUserSdk, ds.rid, tx.rid, { preview: true }), { statusCode: 404, errorName: 'DatasetNotFound' });
  await assert.rejects(Datasets.getHealthChecks(otherUserSdk, ds.rid, { preview: true }), { statusCode: 404, errorName: 'DatasetNotFound' });
  await assert.rejects(Datasets.getHealthCheckReports(otherUserSdk, ds.rid, { preview: true }), { statusCode: 404, errorName: 'DatasetNotFound' });

  // Restart Miniflare and verify DO persistence across cold restart
  await running.mf.dispose();
  running = undefined;
  running = await start(bindings, b2, directory);

  assert.deepEqual(await Datasets.getSchedules(ownerSdk, ds.rid), { data: [schedRid] });
  assert.deepEqual(await Datasets.jobs(ownerSdk, ds.rid, { orderBy: [] }, { preview: true }), { data: [{ jobRid }] });
  assert.equal(await Transactions.build(ownerSdk, ds.rid, tx.rid, { preview: true }), buildRid);
  assert.equal(await Transactions.job(ownerSdk, ds.rid, tx.rid, { preview: true }), jobRid);
  assert.deepEqual(await Datasets.getHealthChecks(ownerSdk, ds.rid, { preview: true }), { data: [check.rid] });
  assert.deepEqual(await Datasets.getHealthCheckReports(ownerSdk, ds.rid, { preview: true }), { data: { [check.rid]: report } });
});

test('ThirdPartyApps + LanguageModels + Widgets (9 ops) contract matches across three official TypeScript clients on workerd', { timeout: 30000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const clientId = 'platform-domains-parity';
  const scope = 'third-party-application:deploy-application-website api:language-models-execute api:widgets-read api:widgets-write';
  const subjects = ['2.96.0', '2.95.0', '2.105.0'].map(v => `platform-parity-${v}`);
  const readers = subjects.map(subject => ({
    issuer,
    subject,
    clientId,
    applicationRids: [APP_RID, MISSING_APP_RID],
    widgetSetRids: [WIDGET_SET_RID, WIDGET_SET_NO_REPO_RID, MISSING_WIDGET_SET_RID],
    repositoryRids: [REPO_RID, STANDALONE_REPO_RID, MISSING_REPO_RID],
  }));
  const writers = subjects.map(subject => ({
    issuer,
    subject,
    clientId,
    widgetSetRids: [WIDGET_SET_RID, WIDGET_SET_NO_REPO_RID, MISSING_WIDGET_SET_RID],
  }));
  const b2 = fakeB2();
  let outboundCalls = 0;
  const { mf } = await start({
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'platform-domains-parity' }] }),
    FOUNDRY_DEVELOPER_RELEASES: JSON.stringify({ ...PLATFORM_DOMAINS_CATALOG, readers, writers }),
    FOUNDRY_LANGUAGE_MODELS: JSON.stringify(PLATFORM_DOMAINS_MODELS),
  }, {
    ...b2,
    outbound: async req => {
      outboundCalls++;
      throw new Error('Unexpected outbound egress during offline platform domains test: ' + req.url);
    },
  });
  t.after(() => mf.dispose());

  await assertThirdPartyAppsLmWidgetsClients(t, async version => {
    const token = await new SignJWT({ scope, client_id: clientId })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'platform-domains-parity' })
      .setIssuer(issuer)
      .setAudience(base)
      .setSubject(`platform-parity-${version}`)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
    return {
      base,
      token,
      transport: (input, init) => mf.dispatchFetch(input, init),
    };
  });
  assert.equal(outboundCalls, 0);
});

test('ThirdPartyApps + LanguageModels + Widgets (9 ops) enforce OAuth scopes, ACLs, isolation, CORS and zero egress on workerd', { timeout: 30000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const clientId = 'platform-domains-sec';
  const issue = (subject: string, scope: string, cid = clientId) =>
    new SignJWT({ scope, client_id: cid })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'platform-domains-sec' })
      .setIssuer(issuer)
      .setAudience(base)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

  const readers = [
    {
      issuer, subject: 'owner-a', clientId,
      applicationRids: [APP_RID],
      widgetSetRids: [WIDGET_SET_RID],
      repositoryRids: [REPO_RID, STANDALONE_REPO_RID],
    },
    {
      issuer, subject: 'owner-b', clientId,
      applicationRids: [],
      widgetSetRids: [WIDGET_SET_NO_REPO_RID],
      repositoryRids: [],
    },
  ];
  const writers = [
    { issuer, subject: 'owner-a', clientId, widgetSetRids: [WIDGET_SET_RID] },
    { issuer, subject: 'owner-b', clientId, widgetSetRids: [WIDGET_SET_NO_REPO_RID] },
  ];
  const modelsWithGrants = {
    models: PLATFORM_DOMAINS_MODELS.models.map(m => ({
      ...m,
      grants: [{ issuer, subject: 'owner-a', clientId, attribution: [ATTRIBUTION_RID] }],
    })),
  };
  let outboundCalls = 0;
  const b2 = fakeB2();
  const { mf } = await start({
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'platform-domains-sec' }] }),
    FOUNDRY_DEVELOPER_RELEASES: JSON.stringify({ ...PLATFORM_DOMAINS_CATALOG, readers, writers }),
    FOUNDRY_LANGUAGE_MODELS: JSON.stringify(modelsWithGrants),
  }, {
    ...b2,
    outbound: async req => {
      outboundCalls++;
      throw new Error('Unexpected outbound egress: ' + req.url);
    },
  });
  t.after(() => mf.dispose());

  const fullScope = 'third-party-application:deploy-application-website api:language-models-execute api:widgets-read api:widgets-write';
  const ownerAToken = await issue('owner-a', fullScope);
  const ownerBToken = await issue('owner-b', fullScope);
  const readOnlyWidgets = await issue('owner-a', 'api:widgets-read');
  const wrongScope = await issue('owner-a', 'api:ontologies-read');

  const call = (token: string, path: string, init: RequestInit = {}) =>
    mf.dispatchFetch(base + path, {
      ...init,
      headers: { authorization: 'Bearer ' + token, ...init.headers },
    });

  // 1. OAuth scope enforcement (403 + exact errorName + WWW-Authenticate)
  const appScopeDenied = await call(wrongScope, `/api/v2/thirdPartyApplications/${APP_RID}?preview=true`);
  assert.equal(appScopeDenied.status, 403);
  assert.equal((await appScopeDenied.json()).errorName, 'DeveloperReleasePermissionDenied');
  assert.match(appScopeDenied.headers.get('www-authenticate') ?? '', /scope="third-party-application:deploy-application-website"/);

  const anthropicScopeDenied = await call(wrongScope, `/api/v2/languageModels/anthropic/${ANTHROPIC_MODEL}/messages?preview=true`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'USER', content: [{ type: 'text', text: 'hi' }] }], maxTokens: 16 }),
  });
  assert.equal(anthropicScopeDenied.status, 403);
  assert.deepEqual((await anthropicScopeDenied.json()).parameters, { anthropicModelModelId: ANTHROPIC_MODEL });
  assert.match(anthropicScopeDenied.headers.get('www-authenticate') ?? '', /scope="api:language-models-execute"/);

  const openAiScopeDenied = await call(wrongScope, `/api/v2/languageModels/openAi/${OPENAI_MODEL}/embeddings?preview=true`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ input: ['hi'] }),
  });
  assert.equal(openAiScopeDenied.status, 403);
  const openAiScopeBody = await openAiScopeDenied.json();
  assert.equal(openAiScopeBody.errorName, 'OpenAiEmbeddingsPermissionDenied');
  assert.deepEqual(openAiScopeBody.parameters, { openAiModelModelId: OPENAI_MODEL });
  assert.match(openAiScopeDenied.headers.get('www-authenticate') ?? '', /scope="api:language-models-execute"/);

  for (const [path, expectedError] of [
    ['/api/v2/widgets/devModeSettings/enable?preview=true', 'EnableDevModeSettingsPermissionDenied'],
    ['/api/v2/widgets/devModeSettings/setWidgetSetById?preview=true', 'SetWidgetSetDevModeSettingsByIdPermissionDenied'],
    ['/api/v2/widgets/devModeSettingsV2/enable?preview=true', 'EnableDevModeSettingsV2PermissionDenied'],
    ['/api/v2/widgets/devModeSettingsV2/setWidgetSetManifest?preview=true', 'SetWidgetSetManifestDevModeSettingsV2PermissionDenied'],
  ] as const) {
    const res = await call(readOnlyWidgets, path, { method: 'POST' });
    assert.equal(res.status, 403, path);
    assert.equal((await res.json()).errorName, expectedError);
    assert.match(res.headers.get('www-authenticate') ?? '', /scope="api:widgets-write"/);
  }

  // 2. Principal & attribution ACL enforcement on Language Models
  const lmDeniedUser = await call(ownerBToken, `/api/v2/languageModels/anthropic/${ANTHROPIC_MODEL}/messages?preview=true`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'USER', content: [{ type: 'text', text: 'hi' }] }], maxTokens: 16 }),
  });
  assert.equal(lmDeniedUser.status, 403);
  assert.equal((await lmDeniedUser.json()).errorName, 'LanguageModelPermissionDenied');

  const lmBadAttribution = await call(ownerAToken, `/api/v2/languageModels/openAi/${OPENAI_MODEL}/embeddings?preview=true`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', attribution: 'ri.compass.main.project.forbidden' },
    body: JSON.stringify({ input: ['hi'] }),
  });
  assert.equal(lmBadAttribution.status, 403);
  assert.equal((await lmBadAttribution.json()).errorName, 'LanguageModelPermissionDenied');

  const lmOkAttribution = await call(ownerAToken, `/api/v2/languageModels/openAi/${OPENAI_MODEL}/embeddings?preview=true`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', attribution: ATTRIBUTION_RID },
    body: JSON.stringify({ input: ['ok'] }),
  });
  assert.equal(lmOkAttribution.status, 200);

  // 3. Per-principal isolation on DevModeSettings v1 & v2 and ACL on widgetSets/repositories
  assert.equal((await call(ownerBToken, `/api/v2/thirdPartyApplications/${APP_RID}?preview=true`)).status, 403);
  assert.equal((await call(ownerBToken, `/api/v2/widgets/widgetSets/${WIDGET_SET_RID}?preview=true`)).status, 403);
  assert.equal((await call(ownerBToken, `/api/v2/widgets/repositories/${REPO_RID}?preview=true`)).status, 403);

  const ownerASet = await call(ownerAToken, '/api/v2/widgets/devModeSettings/setWidgetSetById?preview=true', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      widgetSetRid: WIDGET_SET_RID,
      settings: {
        baseHref: 'http://localhost:5173',
        widgetSettings: {
          [KNOWN_WIDGET_ID]: {
            scriptEntrypoints: [{ filePath: 'http://localhost:5173/a.js', scriptType: 'MODULE' }],
            stylesheetEntrypoints: [],
          },
        },
      },
    }),
  });
  assert.equal(ownerASet.status, 200);

  // owner-b cannot mutate owner-a's widgetSet
  const ownerBForbiddenSet = await call(ownerBToken, '/api/v2/widgets/devModeSettings/setWidgetSetById?preview=true', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      widgetSetRid: WIDGET_SET_RID,
      settings: { baseHref: 'http://localhost:5173', widgetSettings: {} },
    }),
  });
  assert.equal(ownerBForbiddenSet.status, 403);
  assert.equal((await ownerBForbiddenSet.json()).errorName, 'SetWidgetSetDevModeSettingsByIdPermissionDenied');

  // owner-b's own devModeSettings stay completely isolated from owner-a
  const ownerBEnable = await call(ownerBToken, '/api/v2/widgets/devModeSettings/enable?preview=true', { method: 'POST' });
  assert.equal(ownerBEnable.status, 200);
  assert.deepEqual(await ownerBEnable.json(), { status: 'ENABLED', widgetSetSettings: {} });

  // 4. CORS preflight checks (attribution allowed on languageModels; disallowed origin rejected)
  const lmPreflight = await mf.dispatchFetch(base + `/api/v2/languageModels/anthropic/${ANTHROPIC_MODEL}/messages?preview=true`, {
    method: 'OPTIONS',
    headers: {
      origin: 'http://localhost:5173',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization, content-type, attribution',
    },
  });
  assert.equal(lmPreflight.status, 204);
  assert.equal(lmPreflight.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.equal(lmPreflight.headers.get('access-control-allow-methods'), 'POST');
  assert.match(lmPreflight.headers.get('access-control-allow-headers') ?? '', /attribution/);

  const evilOrigin = await call(ownerAToken, `/api/v2/thirdPartyApplications/${APP_RID}?preview=true`, {
    headers: { origin: 'https://evil.example' },
  });
  assert.equal(evilOrigin.status, 403);
  assert.equal((await evilOrigin.json()).errorName, 'BrowserOriginNotAllowed');

  assert.equal(outboundCalls, 0);
});

test('Admin v2 Users/Groups/GroupMembers/GroupMemberships (21 ops) contract matches across three official TypeScript clients on workerd', { timeout: 30000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const clientId = 'admin-users-groups-parity';
  const scope = 'api:admin-read api:admin-write';
  const jwks = JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'admin-ug-parity' }] });
  let outboundCalls = 0;

  await assertAdminUsersGroupsClients(t, async version => {
    const subject = `admin-ug-parity-${version}`;
    const baseFixture = createAdminUsersGroupsFixture();
    const directory = {
      ...baseFixture,
      readers: [
        {
          issuer,
          subject,
          clientId,
          currentUserId: USER_ALICE_ID,
          users: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID, USER_DELETED_ID, USER_BADPIC_ID],
          markingUsers: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID, USER_DELETED_ID, USER_BADPIC_ID],
          groups: [GROUP_ENG_ID, GROUP_PLATFORM_ID, GROUP_SECURITY_ID],
          allGroups: true,
          manageUsers: true,
          manageGroups: true,
        },
      ],
    };
    const b2 = fakeB2();
    const { mf } = await start({
      FOUNDRY_OAUTH_JWKS: jwks,
      FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(directory),
    }, {
      ...b2,
      outbound: async req => {
        outboundCalls++;
        throw new Error('Unexpected outbound egress during offline Admin 1/4 test: ' + req.url);
      },
    });
    const token = await new SignJWT({ scope, client_id: clientId })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'admin-ug-parity' })
      .setIssuer(issuer)
      .setAudience(base)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
    return {
      base,
      token,
      transport: (input, init) => mf.dispatchFetch(input, init),
      close: () => mf.dispose(),
    };
  });
  assert.equal(outboundCalls, 0);
});

test('Admin v2 Users/Groups/GroupMembers/GroupMemberships enforce OAuth scopes, ACLs, listCurrent zero-scope contract, CORS and zero egress on workerd', { timeout: 30000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const clientId = 'admin-ug-sec';
  const issue = (subject: string, scope: string, cid = clientId) =>
    new SignJWT({ scope, client_id: cid })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'admin-ug-sec' })
      .setIssuer(issuer)
      .setAudience(base)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

  const fixture = createAdminUsersGroupsFixture();
  const directory = {
    ...fixture,
    readers: [
      {
        issuer,
        subject: 'admin-full',
        clientId,
        currentUserId: USER_ALICE_ID,
        users: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID, USER_DELETED_ID, USER_BADPIC_ID],
        markingUsers: [USER_ALICE_ID, USER_BOB_ID],
        groups: [GROUP_ENG_ID, GROUP_PLATFORM_ID, GROUP_SECURITY_ID],
        allGroups: true,
        manageUsers: true,
        manageGroups: true,
      },
      {
        issuer,
        subject: 'reader-limited',
        clientId,
        currentUserId: USER_ALICE_ID,
        users: [USER_ALICE_ID, USER_BOB_ID],
        markingUsers: [USER_ALICE_ID],
        groups: [GROUP_ENG_ID],
        allGroups: false,
        manageUsers: false,
        manageGroups: false,
        profilePictureDeniedUsers: [USER_ALICE_ID],
        groupMembersDenied: [GROUP_ENG_ID],
      },
    ],
  };

  let outboundCalls = 0;
  const b2 = fakeB2();
  const { mf } = await start({
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'admin-ug-sec' }] }),
    FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(directory),
  }, {
    ...b2,
    outbound: async req => {
      outboundCalls++;
      throw new Error('Unexpected outbound egress: ' + req.url);
    },
  });
  t.after(() => mf.dispose());

  const adminReadOnly = await issue('admin-full', 'api:admin-read');
  const adminWriteOnly = await issue('admin-full', 'api:admin-write');
  const noAdminScope = await issue('admin-full', 'api:ontologies-read');
  const limitedFullScope = await issue('reader-limited', 'api:admin-read api:admin-write');
  const unknownSubject = await issue('stranger', 'api:admin-read api:admin-write');

  const call = (token: string, path: string, init: RequestInit = {}) =>
    mf.dispatchFetch(base + path, {
      ...init,
      headers: { authorization: 'Bearer ' + token, ...init.headers },
    });

  // 1. Group.listCurrent requires NO special OAuth scopes (only valid authenticated JWT + preview=true)
  const listCurrentNoScope = await call(noAdminScope, '/api/v2/admin/groups/listCurrent?preview=true');
  assert.equal(listCurrentNoScope.status, 200);
  const listCurrentBody = await listCurrentNoScope.json();
  assert.deepEqual(listCurrentBody.data.map((g: { id: string }) => g.id), [GROUP_ENG_ID, GROUP_PLATFORM_ID]);

  // Unknown principal still denied on listCurrent
  const listCurrentStranger = await call(unknownSubject, '/api/v2/admin/groups/listCurrent?preview=true');
  assert.equal(listCurrentStranger.status, 403);
  assert.equal((await listCurrentStranger.json()).errorName, 'ListCurrentGroupsPermissionDenied');

  // 2. OAuth scope enforcement: write operations require api:admin-write (not api:admin-read)
  for (const [method, path, expectedError, expectedParams, body] of [
    ['DELETE', `/api/v2/admin/users/${USER_BOB_ID}`, 'DeleteUserPermissionDenied', { userId: USER_BOB_ID }, undefined],
    ['POST', `/api/v2/admin/users/${USER_BOB_ID}/revokeAllTokens`, 'RevokeAllTokensUserPermissionDenied', { userId: USER_BOB_ID }, undefined],
    ['POST', '/api/v2/admin/groups', 'CreateGroupPermissionDenied', {}, JSON.stringify({ name: 'X', organizations: [ADMIN_ORG_ALPHA], attributes: {} })],
    ['PUT', `/api/v2/admin/groups/${GROUP_ENG_ID}`, 'ReplaceGroupPermissionDenied', { groupId: GROUP_ENG_ID }, JSON.stringify({ name: 'X', organizations: [ADMIN_ORG_ALPHA], attributes: {} })],
    ['DELETE', `/api/v2/admin/groups/${GROUP_ENG_ID}`, 'DeleteGroupPermissionDenied', { groupId: GROUP_ENG_ID }, undefined],
    ['POST', `/api/v2/admin/groups/${GROUP_ENG_ID}/groupMembers/add`, 'AddGroupMembersPermissionDenied', { groupId: GROUP_ENG_ID }, JSON.stringify({ principalIds: [USER_ALICE_ID] })],
    ['POST', `/api/v2/admin/groups/${GROUP_ENG_ID}/groupMembers/remove`, 'RemoveGroupMembersPermissionDenied', { groupId: GROUP_ENG_ID }, JSON.stringify({ principalIds: [USER_CAROL_ID] })],
  ] as const) {
    const res = await call(adminReadOnly, path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body,
    });
    assert.equal(res.status, 403, `${method} ${path}`);
    const payload = await res.json();
    assert.equal(payload.errorName, expectedError);
    assert.deepEqual(payload.parameters, expectedParams);
    assert.match(res.headers.get('www-authenticate') ?? '', /scope="api:admin-write"/);
  }

  // 3. OAuth scope enforcement: read operations require api:admin-read (not api:admin-write)
  for (const [method, path, expectedError, body] of [
    ['POST', '/api/v2/admin/users/search', 'SearchUsersPermissionDenied', JSON.stringify({ where: { type: 'queryString', value: 'a' } })],
    ['GET', `/api/v2/admin/users/${USER_ALICE_ID}/profilePicture`, 'GetProfilePictureOfUserPermissionDenied', undefined],
    ['POST', '/api/v2/admin/groups/search', 'SearchGroupsPermissionDenied', JSON.stringify({ where: { type: 'queryString', value: 'e' } })],
    ['GET', `/api/v2/admin/groups/${GROUP_ENG_ID}/groupMembers`, 'ListGroupMembersPermissionDenied', undefined],
  ] as const) {
    const res = await call(adminWriteOnly, path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body,
    });
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.equal((await res.json()).errorName, expectedError);
    assert.match(res.headers.get('www-authenticate') ?? '', /scope="api:admin-read"/);
  }

  // 4. Principal ACL enforcement (even when token has api:admin-read + api:admin-write)
  const limitedPic = await call(limitedFullScope, `/api/v2/admin/users/${USER_ALICE_ID}/profilePicture`);
  assert.equal(limitedPic.status, 403);
  assert.equal((await limitedPic.json()).errorName, 'GetProfilePictureOfUserPermissionDenied');

  const limitedMembers = await call(limitedFullScope, `/api/v2/admin/groups/${GROUP_ENG_ID}/groupMembers`);
  assert.equal(limitedMembers.status, 403);
  assert.equal((await limitedMembers.json()).errorName, 'ListGroupMembersPermissionDenied');

  const limitedDeleteUser = await call(limitedFullScope, `/api/v2/admin/users/${USER_BOB_ID}`, { method: 'DELETE' });
  assert.equal(limitedDeleteUser.status, 403);
  assert.equal((await limitedDeleteUser.json()).errorName, 'DeleteUserPermissionDenied');

  const limitedCreateGroup = await call(limitedFullScope, '/api/v2/admin/groups', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Unauthorized', organizations: [ADMIN_ORG_ALPHA], attributes: {} }),
  });
  assert.equal(limitedCreateGroup.status, 403);
  assert.equal((await limitedCreateGroup.json()).errorName, 'CreateGroupPermissionDenied');

  // Invisible group returns 404 (no existence leak)
  const limitedHiddenGroup = await call(limitedFullScope, `/api/v2/admin/groups/${GROUP_SECURITY_ID}`);
  assert.equal(limitedHiddenGroup.status, 404);
  assert.equal((await limitedHiddenGroup.json()).errorName, 'GroupNotFound');

  // 5. CORS preflight exposes exact per-path methods
  const groupsPreflight = await mf.dispatchFetch(base + '/api/v2/admin/groups', {
    method: 'OPTIONS',
    headers: {
      origin: 'http://localhost:5173',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization, content-type',
    },
  });
  assert.equal(groupsPreflight.status, 204);
  assert.equal(groupsPreflight.headers.get('access-control-allow-methods'), 'GET, POST');

  const groupItemPreflight = await mf.dispatchFetch(base + `/api/v2/admin/groups/${GROUP_ENG_ID}`, {
    method: 'OPTIONS',
    headers: {
      origin: 'http://localhost:5173',
      'access-control-request-method': 'PUT',
      'access-control-request-headers': 'authorization, content-type',
    },
  });
  assert.equal(groupItemPreflight.status, 204);
  assert.equal(groupItemPreflight.headers.get('access-control-allow-methods'), 'GET, PUT, DELETE');

  assert.equal(outboundCalls, 0);
});

test('Admin v2 Markings/MarkingCategories/MarkingMembers/MarkingRoleAssignments (18 ops) parity across 3 official OSDK versions on workerd with zero egress', { timeout: 45000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const clientId = 'admin-markings-parity';
  const scope = 'api:admin-read api:admin-write';
  const jwks = JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'admin-markings-parity' }] });
  let outboundCalls = 0;

  await assertAdminMarkingsClients(t, async version => {
    const subject = `admin-markings-parity-${version}`;
    const baseFixture = createAdminMarkingsFixture();
    const directory = {
      ...baseFixture,
      readers: [
        {
          issuer,
          subject,
          clientId,
          currentUserId: USER_ALICE_ID,
          users: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID, USER_DELETED_ID],
          markingUsers: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID, USER_DELETED_ID],
          markingCategories: [CAT_LEVEL_ID, CAT_AUDIENCE_ID, CAT_MANDATORY_ID, CAT_ORG_ID, CAT_RETIRED_ID],
          cbac: true,
          groups: [GROUP_ENG_ID, GROUP_PLATFORM_ID, GROUP_SECURITY_ID],
          allGroups: true,
          manageUsers: true,
          manageGroups: true,
          manageMarkingCategories: true,
          manageMarkings: true,
        },
      ],
    };
    const b2 = fakeB2();
    const { mf } = await start({
      FOUNDRY_OAUTH_JWKS: jwks,
      FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(directory),
    }, {
      ...b2,
      outbound: async req => {
        outboundCalls++;
        throw new Error('Unexpected outbound egress during offline Admin 2/4 test: ' + req.url);
      },
    });
    const token = await new SignJWT({ scope, client_id: clientId })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'admin-markings-parity' })
      .setIssuer(issuer)
      .setAudience(base)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
    return {
      base,
      token,
      transport: (input, init) => mf.dispatchFetch(input, init),
      close: () => mf.dispose(),
    };
  });
  assert.equal(outboundCalls, 0);
});

test('Admin v2 Markings/MarkingCategories/MarkingMembers/MarkingRoleAssignments enforce OAuth scopes, ACLs, CORS and zero egress on workerd', { timeout: 30000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const clientId = 'admin-markings-sec';
  const issue = (subject: string, scope: string, cid = clientId) =>
    new SignJWT({ scope, client_id: cid })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'admin-markings-sec' })
      .setIssuer(issuer)
      .setAudience(base)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

  const fixture = createAdminMarkingsFixture();
  const directory = {
    ...fixture,
    readers: [
      {
        issuer,
        subject: 'admin-full',
        clientId,
        currentUserId: USER_ALICE_ID,
        users: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID, USER_DELETED_ID],
        markingUsers: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID],
        markingCategories: [CAT_LEVEL_ID, CAT_AUDIENCE_ID, CAT_MANDATORY_ID, CAT_ORG_ID, CAT_RETIRED_ID],
        cbac: true,
        groups: [GROUP_ENG_ID, GROUP_PLATFORM_ID, GROUP_SECURITY_ID],
        allGroups: true,
        manageMarkingCategories: true,
        manageMarkings: true,
      },
      {
        issuer,
        subject: 'reader-limited',
        clientId,
        currentUserId: USER_ALICE_ID,
        users: [USER_ALICE_ID, USER_BOB_ID],
        markingUsers: [USER_ALICE_ID],
        markingCategories: [CAT_LEVEL_ID],
        cbac: false,
        groups: [GROUP_ENG_ID],
        allGroups: false,
        manageMarkingCategories: false,
        manageMarkings: false,
        markingRoleAssignmentsDenied: [MARKING_HIGH_ID],
      },
    ],
  };

  let outboundCalls = 0;
  const b2 = fakeB2();
  const { mf } = await start({
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'admin-markings-sec' }] }),
    FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(directory),
  }, {
    ...b2,
    outbound: async req => {
      outboundCalls++;
      throw new Error('Unexpected outbound egress: ' + req.url);
    },
  });
  t.after(() => mf.dispose());

  const adminReadOnly = await issue('admin-full', 'api:admin-read');
  const adminWriteOnly = await issue('admin-full', 'api:admin-write');
  const limitedFullScope = await issue('reader-limited', 'api:admin-read api:admin-write');

  const call = (token: string, path: string, init: RequestInit = {}) =>
    mf.dispatchFetch(base + path, {
      ...init,
      headers: { authorization: 'Bearer ' + token, ...init.headers },
    });

  // 1. OAuth write-scope enforcement (including MarkingMembers.list which requires api:admin-write!)
  for (const [method, path, expectedError, expectedParams, body] of [
    ['POST', '/api/v2/admin/markingCategories?preview=true', 'CreateMarkingCategoryPermissionDenied', {}, JSON.stringify({
      name: 'Blocked', description: '', initialPermissions: { organizationRids: [ADMIN_ORG_ALPHA], roles: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }], isPublic: false },
    })],
    ['PUT', `/api/v2/admin/markingCategories/${CAT_MANDATORY_ID}?preview=true`, 'ReplaceMarkingCategoryPermissionDenied', { markingCategoryId: CAT_MANDATORY_ID }, JSON.stringify({ name: 'X', description: '' })],
    ['POST', '/api/v2/admin/markings', 'CreateMarkingPermissionDenied', {}, JSON.stringify({
      categoryId: CAT_MANDATORY_ID, name: 'Blocked', initialMembers: [], initialRoleAssignments: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }],
    })],
    ['PUT', `/api/v2/admin/markings/${MARKING_INTERNAL_ID}`, 'ReplaceMarkingPermissionDenied', { markingId: MARKING_INTERNAL_ID }, JSON.stringify({ name: 'X' })],
    ['GET', `/api/v2/admin/markings/${MARKING_INTERNAL_ID}/markingMembers`, 'ListMarkingMembersPermissionDenied', { markingId: MARKING_INTERNAL_ID }, undefined],
    ['POST', `/api/v2/admin/markings/${MARKING_INTERNAL_ID}/markingMembers/add`, 'AddMarkingMembersPermissionDenied', { markingId: MARKING_INTERNAL_ID }, JSON.stringify({ principalIds: [USER_BOB_ID] })],
    ['POST', `/api/v2/admin/markings/${MARKING_INTERNAL_ID}/markingMembers/remove`, 'RemoveMarkingMembersPermissionDenied', { markingId: MARKING_INTERNAL_ID }, JSON.stringify({ principalIds: [USER_ALICE_ID] })],
    ['POST', `/api/v2/admin/markings/${MARKING_INTERNAL_ID}/roleAssignments/add`, 'AddMarkingRoleAssignmentsPermissionDenied', { markingId: MARKING_INTERNAL_ID }, JSON.stringify({ roleAssignments: [{ role: 'USE', principalId: USER_BOB_ID }] })],
    ['POST', `/api/v2/admin/markings/${MARKING_INTERNAL_ID}/roleAssignments/remove`, 'RemoveMarkingRoleAssignmentsPermissionDenied', { markingId: MARKING_INTERNAL_ID }, JSON.stringify({ roleAssignments: [{ role: 'USE', principalId: USER_BOB_ID }] })],
  ] as const) {
    const res = await call(adminReadOnly, path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body,
    });
    assert.equal(res.status, 403, `${method} ${path}`);
    const payload = await res.json();
    assert.equal(payload.errorName, expectedError);
    assert.deepEqual(payload.parameters, expectedParams);
    assert.match(res.headers.get('www-authenticate') ?? '', /scope="api:admin-write"/);
  }

  // MarkingMembers.list succeeds with api:admin-write alone
  const membersWithWrite = await call(adminWriteOnly, `/api/v2/admin/markings/${MARKING_INTERNAL_ID}/markingMembers`);
  assert.equal(membersWithWrite.status, 200);
  assert.deepEqual((await membersWithWrite.json()).data, [{ principalType: 'USER', principalId: USER_ALICE_ID }]);

  // 2. OAuth read-scope enforcement
  for (const [method, path, expectedError, body] of [
    ['GET', `/api/v2/admin/markingCategories/${CAT_LEVEL_ID}`, 'GetMarkingCategoryPermissionDenied', undefined],
    ['GET', `/api/v2/admin/markings/${MARKING_HIGH_ID}`, 'GetMarkingPermissionDenied', undefined],
    ['POST', '/api/v2/admin/markings/canonicalize?preview=true', 'CanonicalizeMarkingsPermissionDenied', JSON.stringify({ markingIds: [MARKING_HIGH_ID] })],
    ['POST', '/api/v2/admin/markings/flatten?preview=true', 'FlattenMarkingExpressionsPermissionDenied', JSON.stringify({ markingExpressions: [] })],
    ['POST', '/api/v2/admin/markings/parseClassifications', 'ParseClassificationsPermissionDenied', JSON.stringify({ classificationStrings: ['H'] })],
    ['GET', `/api/v2/admin/markings/${MARKING_INTERNAL_ID}/roleAssignments`, 'ListMarkingRoleAssignmentsPermissionDenied', undefined],
  ] as const) {
    const res = await call(adminWriteOnly, path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body,
    });
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.equal((await res.json()).errorName, expectedError);
    assert.match(res.headers.get('www-authenticate') ?? '', /scope="api:admin-read"/);
  }

  // 3. Principal ACL enforcement (even with api:admin-read + api:admin-write)
  const hiddenCategory = await call(limitedFullScope, `/api/v2/admin/markingCategories/${CAT_AUDIENCE_ID}`);
  assert.equal(hiddenCategory.status, 403);
  assert.equal((await hiddenCategory.json()).errorName, 'GetMarkingCategoryPermissionDenied');

  const hiddenMarking = await call(limitedFullScope, `/api/v2/admin/markings/${MARKING_RELEASE_A_ID}`);
  assert.equal(hiddenMarking.status, 403);
  assert.equal((await hiddenMarking.json()).errorName, 'GetMarkingPermissionDenied');

  const deniedFlatten = await call(limitedFullScope, '/api/v2/admin/markings/flatten?preview=true', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ markingExpressions: [{ and: [{ or: [MARKING_RELEASE_A_ID] }] }] }),
  });
  assert.equal(deniedFlatten.status, 403);
  assert.equal((await deniedFlatten.json()).errorName, 'FlattenMarkingExpressionsPermissionDenied');

  const deniedCanonicalize = await call(limitedFullScope, '/api/v2/admin/markings/canonicalize?preview=true', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ markingIds: [MARKING_HIGH_ID] }),
  });
  assert.equal(deniedCanonicalize.status, 403);
  assert.equal((await deniedCanonicalize.json()).errorName, 'CanonicalizeMarkingsPermissionDenied');

  const deniedParse = await call(limitedFullScope, '/api/v2/admin/markings/parseClassifications', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ classificationStrings: ['H'] }),
  });
  assert.equal(deniedParse.status, 403);
  assert.equal((await deniedParse.json()).errorName, 'ParseClassificationsPermissionDenied');

  const deniedRoles = await call(limitedFullScope, `/api/v2/admin/markings/${MARKING_HIGH_ID}/roleAssignments`);
  assert.equal(deniedRoles.status, 403);
  assert.equal((await deniedRoles.json()).errorName, 'ListMarkingRoleAssignmentsPermissionDenied');

  const deniedCreateCat = await call(limitedFullScope, '/api/v2/admin/markingCategories?preview=true', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Unauthorized', description: '',
      initialPermissions: { organizationRids: [ADMIN_ORG_ALPHA], roles: [{ role: 'ADMINISTER', principalId: USER_ALICE_ID }], isPublic: false },
    }),
  });
  assert.equal(deniedCreateCat.status, 403);
  assert.equal((await deniedCreateCat.json()).errorName, 'CreateMarkingCategoryPermissionDenied');

  // 4. CORS preflight exposes exact per-path methods
  for (const [path, reqMethod, expectedAllow] of [
    ['/api/v2/admin/markings', 'POST', 'GET, POST'],
    [`/api/v2/admin/markings/${MARKING_HIGH_ID}`, 'PUT', 'GET, PUT'],
    ['/api/v2/admin/markings/canonicalize', 'POST', 'POST'],
    ['/api/v2/admin/markingCategories', 'POST', 'GET, POST'],
    [`/api/v2/admin/markingCategories/${CAT_LEVEL_ID}`, 'PUT', 'GET, PUT'],
  ] as const) {
    const preflight = await mf.dispatchFetch(base + path, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': reqMethod,
        'access-control-request-headers': 'authorization, content-type',
      },
    });
    assert.equal(preflight.status, 204, `OPTIONS ${path}`);
    assert.equal(preflight.headers.get('access-control-allow-methods'), expectedAllow);
  }

  assert.equal(outboundCalls, 0);
});

test('Admin v2 Organizations/OrganizationGuestMembers/OrganizationRoleAssignments/Roles (12 ops) parity across 3 official OSDK versions on workerd with zero egress', { timeout: 45000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const clientId = 'admin-organizations-parity';
  const scope = 'api:admin-read api:admin-write';
  const jwks = JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'admin-organizations-parity' }] });
  let outboundCalls = 0;

  await assertAdminOrganizationsClients(t, async version => {
    const subject = `admin-organizations-parity-${version}`;
    const baseFixture = createAdminOrganizationsFixture();
    const directory = {
      ...baseFixture,
      readers: [
        {
          issuer,
          subject,
          clientId,
          currentUserId: USER_ALICE_ID,
          users: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID, USER_DELETED_ID],
          markingUsers: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID, USER_DELETED_ID],
          markingCategories: [CAT_ORG_ID],
          groups: [GROUP_ENG_ID, GROUP_PLATFORM_ID, GROUP_SECURITY_ID],
          allGroups: true,
          manageUsers: true,
          manageGroups: true,
          organizations: [ADMIN_ORG_ALPHA, ADMIN_ORG_BETA],
          allOrganizations: true,
          manageOrganizations: true,
          roles: [ROLE_ORG_ADMIN_ID, ROLE_ORG_EDITOR_ID, ROLE_ORG_VIEWER_ID, ROLE_ENROLLMENT_ADMIN_ID],
          allRoles: true,
        },
      ],
    };
    const b2 = fakeB2();
    const { mf } = await start({
      FOUNDRY_OAUTH_JWKS: jwks,
      FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(directory),
    }, {
      ...b2,
      outbound: async req => {
        outboundCalls++;
        throw new Error('Unexpected outbound egress during offline Admin 3/4 test: ' + req.url);
      },
    });
    const token = await new SignJWT({ scope, client_id: clientId })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'admin-organizations-parity' })
      .setIssuer(issuer)
      .setAudience(base)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
    return {
      base,
      token,
      transport: (input, init) => mf.dispatchFetch(input, init),
      close: () => mf.dispose(),
    };
  });
  assert.equal(outboundCalls, 0);
});

test('Admin v2 Organizations/OrganizationGuestMembers/OrganizationRoleAssignments/Roles enforce OAuth scopes, ACLs, CORS and zero egress on workerd', { timeout: 30000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const clientId = 'admin-organizations-sec';
  const issue = (subject: string, scope: string, cid = clientId) =>
    new SignJWT({ scope, client_id: cid })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'admin-organizations-sec' })
      .setIssuer(issuer)
      .setAudience(base)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

  const fixture = createAdminOrganizationsFixture();
  const directory = {
    ...fixture,
    readers: [
      {
        issuer,
        subject: 'admin-org-full',
        clientId,
        currentUserId: USER_ALICE_ID,
        users: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID, USER_DELETED_ID],
        markingUsers: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID],
        markingCategories: [CAT_ORG_ID],
        groups: [GROUP_ENG_ID, GROUP_PLATFORM_ID, GROUP_SECURITY_ID],
        allGroups: true,
        manageUsers: true,
        manageGroups: true,
        organizations: [ADMIN_ORG_ALPHA, ADMIN_ORG_BETA],
        allOrganizations: true,
        manageOrganizations: true,
        roles: [ROLE_ORG_ADMIN_ID, ROLE_ORG_EDITOR_ID, ROLE_ORG_VIEWER_ID, ROLE_ENROLLMENT_ADMIN_ID],
        allRoles: true,
      },
      {
        issuer,
        subject: 'admin-org-limited',
        clientId,
        currentUserId: USER_BOB_ID,
        users: [USER_ALICE_ID, USER_BOB_ID],
        markingUsers: [USER_BOB_ID],
        markingCategories: [CAT_ORG_ID],
        groups: [GROUP_ENG_ID],
        organizations: [ADMIN_ORG_ALPHA],
        allOrganizations: false,
        manageOrganizations: false,
        writableOrganizations: [],
        availableRolesDeniedOrganizations: [ADMIN_ORG_ALPHA],
        guestMembersDeniedOrganizations: [ADMIN_ORG_ALPHA],
        roleAssignmentsDeniedOrganizations: [ADMIN_ORG_ALPHA],
        roles: [ROLE_ORG_VIEWER_ID],
        allRoles: false,
      },
    ],
  };

  let outboundCalls = 0;
  const { mf } = await start({
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'admin-organizations-sec' }] }),
    FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(directory),
  }, {
    ...fakeB2(),
    outbound: async req => {
      outboundCalls++;
      throw new Error('Unexpected outbound egress: ' + req.url);
    },
  });
  t.after(() => mf.dispose());

  const readOnlyToken = await issue('admin-org-full', 'api:admin-read');
  const writeOnlyToken = await issue('admin-org-full', 'api:admin-write');
  const limitedFullScope = await issue('admin-org-limited', 'api:admin-read api:admin-write');

  const call = (token: string, path: string, init: RequestInit = {}) =>
    mf.dispatchFetch(base + path, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.headers as Record<string, string> | undefined),
      },
    });

  const encAlpha = encodeURIComponent(ADMIN_ORG_ALPHA);
  const encBeta = encodeURIComponent(ADMIN_ORG_BETA);
  const encAdminRole = encodeURIComponent(ROLE_ORG_ADMIN_ID);
  const encViewerRole = encodeURIComponent(ROLE_ORG_VIEWER_ID);

  // 1. Read-only OAuth scope rejected on every Admin 3/4 write endpoint with exact errorName
  for (const [method, path, expectedError, expectedParams, body] of [
    [
      'POST',
      '/api/v2/admin/organizations?preview=true',
      'CreateOrganizationPermissionDenied',
      {},
      JSON.stringify({ name: 'Blocked Org', enrollmentRid: ADMIN_ENROLLMENT_RID, administrators: [USER_ALICE_ID] }),
    ],
    [
      'PUT',
      `/api/v2/admin/organizations/${encAlpha}`,
      'ReplaceOrganizationPermissionDenied',
      { organizationRid: ADMIN_ORG_ALPHA },
      JSON.stringify({ name: 'Blocked Replace' }),
    ],
    [
      'POST',
      `/api/v2/admin/organizations/${encAlpha}/guestMembers/add?preview=true`,
      'AddOrganizationGuestMembersPermissionDenied',
      { organizationRid: ADMIN_ORG_ALPHA },
      JSON.stringify({ principalIds: [GROUP_SECURITY_ID] }),
    ],
    [
      'POST',
      `/api/v2/admin/organizations/${encAlpha}/guestMembers/remove?preview=true`,
      'RemoveOrganizationGuestMembersPermissionDenied',
      { organizationRid: ADMIN_ORG_ALPHA },
      JSON.stringify({ principalIds: [USER_CAROL_ID] }),
    ],
    [
      'POST',
      `/api/v2/admin/organizations/${encAlpha}/roleAssignments/add`,
      'AddOrganizationRoleAssignmentsPermissionDenied',
      { organizationRid: ADMIN_ORG_ALPHA },
      JSON.stringify({ roleAssignments: [{ roleId: ROLE_ORG_VIEWER_ID, principalId: USER_BOB_ID }] }),
    ],
    [
      'POST',
      `/api/v2/admin/organizations/${encAlpha}/roleAssignments/remove`,
      'RemoveOrganizationRoleAssignmentsPermissionDenied',
      { organizationRid: ADMIN_ORG_ALPHA },
      JSON.stringify({ roleAssignments: [{ roleId: ROLE_ORG_VIEWER_ID, principalId: GROUP_ENG_ID }] }),
    ],
  ] as const) {
    const res = await call(readOnlyToken, path, {
      method,
      headers: { 'content-type': 'application/json' },
      body,
    });
    assert.equal(res.status, 403, `read-only ${method} ${path}`);
    assert.ok(res.headers.get('www-authenticate')?.includes('api:admin-write'));
    const payload = await res.json();
    assert.equal(payload.errorName, expectedError);
    assert.deepEqual(payload.parameters, expectedParams);
  }

  // 2. Write-only OAuth scope rejected on read endpoints
  for (const [method, path, expectedError, expectedParams, body] of [
    ['GET', `/api/v2/admin/organizations/${encAlpha}`, 'PermissionDenied', {}, undefined],
    ['GET', `/api/v2/admin/organizations/${encAlpha}/listAvailableRoles`, 'ListAvailableRolesOrganizationPermissionDenied', { organizationRid: ADMIN_ORG_ALPHA }, undefined],
    ['GET', `/api/v2/admin/organizations/${encAlpha}/guestMembers?preview=true`, 'ListOrganizationGuestMembersPermissionDenied', { organizationRid: ADMIN_ORG_ALPHA }, undefined],
    ['GET', `/api/v2/admin/organizations/${encAlpha}/roleAssignments`, 'ListOrganizationRoleAssignmentsPermissionDenied', { organizationRid: ADMIN_ORG_ALPHA }, undefined],
    ['GET', `/api/v2/admin/roles/${encAdminRole}?preview=true`, 'PermissionDenied', {}, undefined],
    ['POST', '/api/v2/admin/roles/getBatch?preview=true', 'PermissionDenied', {}, JSON.stringify([{ roleId: ROLE_ORG_ADMIN_ID }])],
  ] as const) {
    const res = await call(writeOnlyToken, path, {
      method,
      ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body } : {}),
    });
    assert.equal(res.status, 403, `write-only ${method} ${path}`);
    assert.ok(res.headers.get('www-authenticate')?.includes('api:admin-read'));
    const payload = await res.json();
    assert.equal(payload.errorName, expectedError);
    assert.deepEqual(payload.parameters, expectedParams);
  }

  // 3. Limited reader ACL enforcement (visibility isolation + explicit denies)
  const visibleAlpha = await call(limitedFullScope, `/api/v2/admin/organizations/${encAlpha}`);
  assert.equal(visibleAlpha.status, 200);
  const hiddenBeta = await call(limitedFullScope, `/api/v2/admin/organizations/${encBeta}`);
  assert.equal(hiddenBeta.status, 404);
  assert.equal((await hiddenBeta.json()).errorName, 'OrganizationNotFound');

  const deniedAvailRoles = await call(limitedFullScope, `/api/v2/admin/organizations/${encAlpha}/listAvailableRoles`);
  assert.equal(deniedAvailRoles.status, 403);
  assert.equal((await deniedAvailRoles.json()).errorName, 'ListAvailableRolesOrganizationPermissionDenied');

  const deniedGuests = await call(limitedFullScope, `/api/v2/admin/organizations/${encAlpha}/guestMembers?preview=true`);
  assert.equal(deniedGuests.status, 403);
  assert.equal((await deniedGuests.json()).errorName, 'ListOrganizationGuestMembersPermissionDenied');

  const deniedRoleAssign = await call(limitedFullScope, `/api/v2/admin/organizations/${encAlpha}/roleAssignments`);
  assert.equal(deniedRoleAssign.status, 403);
  assert.equal((await deniedRoleAssign.json()).errorName, 'ListOrganizationRoleAssignmentsPermissionDenied');

  const deniedCreateOrg = await call(limitedFullScope, '/api/v2/admin/organizations?preview=true', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Unauthorized Org', enrollmentRid: ADMIN_ENROLLMENT_RID, administrators: [USER_ALICE_ID] }),
  });
  assert.equal(deniedCreateOrg.status, 403);
  assert.equal((await deniedCreateOrg.json()).errorName, 'CreateOrganizationPermissionDenied');

  const deniedReplaceOrg = await call(limitedFullScope, `/api/v2/admin/organizations/${encAlpha}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Unauthorized Replace' }),
  });
  assert.equal(deniedReplaceOrg.status, 403);
  assert.equal((await deniedReplaceOrg.json()).errorName, 'ReplaceOrganizationPermissionDenied');

  const visibleRole = await call(limitedFullScope, `/api/v2/admin/roles/${encViewerRole}?preview=true`);
  assert.equal(visibleRole.status, 200);
  const hiddenRole = await call(limitedFullScope, `/api/v2/admin/roles/${encAdminRole}?preview=true`);
  assert.equal(hiddenRole.status, 404);
  assert.equal((await hiddenRole.json()).errorName, 'RoleNotFound');

  const filteredBatch = await call(limitedFullScope, '/api/v2/admin/roles/getBatch?preview=true', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify([{ roleId: ROLE_ORG_VIEWER_ID }, { roleId: ROLE_ORG_ADMIN_ID }]),
  });
  assert.equal(filteredBatch.status, 200);
  assert.deepEqual(Object.keys((await filteredBatch.json()).data), [ROLE_ORG_VIEWER_ID]);

  // 4. CORS preflight exposes exact per-path methods
  for (const [path, reqMethod, expectedAllow] of [
    ['/api/v2/admin/organizations', 'POST', 'POST'],
    [`/api/v2/admin/organizations/${encAlpha}`, 'PUT', 'GET, PUT'],
    [`/api/v2/admin/organizations/${encAlpha}/listAvailableRoles`, 'GET', 'GET'],
    [`/api/v2/admin/organizations/${encAlpha}/guestMembers`, 'GET', 'GET'],
    [`/api/v2/admin/organizations/${encAlpha}/guestMembers/add`, 'POST', 'POST'],
    [`/api/v2/admin/organizations/${encAlpha}/guestMembers/remove`, 'POST', 'POST'],
    [`/api/v2/admin/organizations/${encAlpha}/roleAssignments`, 'GET', 'GET'],
    [`/api/v2/admin/organizations/${encAlpha}/roleAssignments/add`, 'POST', 'POST'],
    [`/api/v2/admin/organizations/${encAlpha}/roleAssignments/remove`, 'POST', 'POST'],
    [`/api/v2/admin/roles/${encAdminRole}`, 'GET', 'GET'],
    ['/api/v2/admin/roles/getBatch', 'POST', 'POST'],
  ] as const) {
    const preflight = await mf.dispatchFetch(base + path, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': reqMethod,
        'access-control-request-headers': 'authorization, content-type',
      },
    });
    assert.equal(preflight.status, 204, `OPTIONS ${path}`);
    assert.equal(preflight.headers.get('access-control-allow-methods'), expectedAllow);
  }

  assert.equal(outboundCalls, 0);
});

test('Admin v2 Enrollments/AuthenticationProviders/EnrollmentRoleAssignments/Hosts/ExpirationPolicy/ProviderInfos/CbacBanner.getForResources (17 ops) parity across 3 official OSDK versions on workerd with zero egress', { timeout: 45000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const clientId = 'admin-enrollment-auth-parity';
  const scope = 'api:admin-read api:admin-write';
  const jwks = JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'admin-enrollment-auth-parity' }] });
  let outboundCalls = 0;

  await assertAdminEnrollmentAuthClients(t, async version => {
    const subject = `admin-enrollment-auth-parity-${version}`;
    const baseFixture = createAdminEnrollmentAuthFixture();
    const directory = {
      ...baseFixture,
      readers: [
        {
          issuer,
          subject,
          clientId,
          currentUserId: USER_ALICE_ID,
          users: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID, USER_PROTECTED_ID, USER_DELETED_ID],
          markingUsers: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID, USER_PROTECTED_ID, USER_DELETED_ID],
          markingCategories: [CAT_LEVEL_ID, CAT_AUDIENCE_ID, CAT_ORG_ID],
          cbac: true,
          groups: [GROUP_ENG_ID, GROUP_PLATFORM_ID, GROUP_SECURITY_ID, GROUP_PROTECTED_ID],
          allGroups: true,
          manageUsers: true,
          manageGroups: true,
          organizations: [ADMIN_ORG_ALPHA, ADMIN_ORG_BETA],
          allOrganizations: true,
          manageOrganizations: true,
          roles: [ROLE_ORG_ADMIN_ID, ROLE_ORG_EDITOR_ID, ROLE_ORG_VIEWER_ID, ROLE_ENROLLMENT_ADMIN_ID, ROLE_ENROLLMENT_VIEWER_ID],
          allRoles: true,
          enrollments: [ADMIN_ENROLLMENT_RID, ADMIN_ENROLLMENT_SECONDARY_RID],
          allEnrollments: true,
          manageEnrollments: true,
          authProviders: [AUTH_PROVIDER_OIDC_RID, AUTH_PROVIDER_SAML_RID],
          allAuthProviders: true,
        },
      ],
    };
    const b2 = fakeB2();
    const { mf } = await start({
      FOUNDRY_OAUTH_JWKS: jwks,
      FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(directory),
    }, {
      ...b2,
      outbound: async req => {
        outboundCalls++;
        throw new Error('Unexpected outbound egress during offline Admin 4/4 test: ' + req.url);
      },
    });
    const token = await new SignJWT({ scope, client_id: clientId })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'admin-enrollment-auth-parity' })
      .setIssuer(issuer)
      .setAudience(base)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
    return {
      base,
      token,
      transport: (input, init) => mf.dispatchFetch(input, init),
      close: () => mf.dispose(),
    };
  });
  assert.equal(outboundCalls, 0);
});

test('Admin v2 Enrollments/AuthProviders/RoleAssignments/Hosts/ExpirationPolicy/ProviderInfos/CbacBanner enforce OAuth scopes, ACLs, CORS and zero egress on workerd', { timeout: 30000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const clientId = 'admin-enrollment-auth-sec';
  const issue = (subject: string, scope: string, cid = clientId) =>
    new SignJWT({ scope, client_id: cid })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'admin-enrollment-auth-sec' })
      .setIssuer(issuer)
      .setAudience(base)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

  const fixture = createAdminEnrollmentAuthFixture();
  const directory = {
    ...fixture,
    readers: [
      {
        issuer,
        subject: 'full-admin',
        clientId,
        currentUserId: USER_ALICE_ID,
        users: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID, USER_PROTECTED_ID, USER_DELETED_ID],
        markingUsers: [USER_ALICE_ID, USER_BOB_ID, USER_CAROL_ID, USER_PROTECTED_ID, USER_DELETED_ID],
        markingCategories: [CAT_LEVEL_ID, CAT_AUDIENCE_ID, CAT_ORG_ID],
        cbac: true,
        groups: [GROUP_ENG_ID, GROUP_PLATFORM_ID, GROUP_SECURITY_ID, GROUP_PROTECTED_ID],
        allGroups: true,
        manageUsers: true,
        manageGroups: true,
        organizations: [ADMIN_ORG_ALPHA, ADMIN_ORG_BETA],
        allOrganizations: true,
        manageOrganizations: true,
        roles: [ROLE_ORG_ADMIN_ID, ROLE_ORG_EDITOR_ID, ROLE_ORG_VIEWER_ID, ROLE_ENROLLMENT_ADMIN_ID, ROLE_ENROLLMENT_VIEWER_ID],
        allRoles: true,
        enrollments: [ADMIN_ENROLLMENT_RID, ADMIN_ENROLLMENT_SECONDARY_RID],
        allEnrollments: true,
        manageEnrollments: true,
        authProviders: [AUTH_PROVIDER_OIDC_RID, AUTH_PROVIDER_SAML_RID],
        allAuthProviders: true,
      },
      {
        issuer,
        subject: 'limited-reader',
        clientId,
        currentUserId: USER_ALICE_ID,
        users: [USER_ALICE_ID],
        markingUsers: [USER_ALICE_ID],
        markingCategories: [CAT_LEVEL_ID],
        cbac: true,
        groups: [GROUP_ENG_ID],
        organizations: [ADMIN_ORG_ALPHA],
        enrollments: [ADMIN_ENROLLMENT_RID],
        authProviders: [AUTH_PROVIDER_OIDC_RID],
        getCurrentEnrollmentDenied: true,
        roleAssignmentsDeniedEnrollments: [ADMIN_ENROLLMENT_RID],
        hostsDeniedEnrollments: [ADMIN_ENROLLMENT_RID],
        providerInfoDeniedUsers: [USER_ALICE_ID],
        providerInfoDeniedGroups: [GROUP_ENG_ID],
        cbacDeniedResources: [RESOURCE_DOC_HIGH_RID],
      },
    ],
  };

  let outboundCalls = 0;
  const b2 = fakeB2();
  const { mf } = await start({
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'admin-enrollment-auth-sec' }] }),
    FOUNDRY_ADMIN_USER_DIRECTORY: JSON.stringify(directory),
  }, {
    ...b2,
    outbound: async req => {
      outboundCalls++;
      throw new Error('Unexpected outbound egress: ' + req.url);
    },
  });
  t.after(() => mf.dispose());

  const readOnly = await issue('full-admin', 'api:admin-read');
  const writeOnly = await issue('full-admin', 'api:admin-write');
  const limitedFullScope = await issue('limited-reader', 'api:admin-read api:admin-write');
  const call = (token: string, path: string, init?: RequestInit) =>
    mf.dispatchFetch(base + path, {
      ...init,
      headers: { ...init?.headers, authorization: `Bearer ${token}` },
    });

  const encEnroll = encodeURIComponent(ADMIN_ENROLLMENT_RID);
  const encSecondary = encodeURIComponent(ADMIN_ENROLLMENT_SECONDARY_RID);
  const encOidc = encodeURIComponent(AUTH_PROVIDER_OIDC_RID);
  const encSaml = encodeURIComponent(AUTH_PROVIDER_SAML_RID);
  const encGroup = encodeURIComponent(GROUP_ENG_ID);
  const encUser = encodeURIComponent(USER_ALICE_ID);

  // 1. Write routes reject read-only tokens with exact SDK error names + insufficient_scope
  for (const [method, path, body, expectedError, expectedParams] of [
    [
      'POST',
      `/api/v2/admin/enrollments/${encEnroll}/authenticationProviders/${encOidc}/preregisterUser?preview=true`,
      { username: 'blocked.user', organization: ADMIN_ORG_ALPHA },
      'PreregisterUserPermissionDenied',
      { enrollmentRid: ADMIN_ENROLLMENT_RID, authenticationProviderRid: AUTH_PROVIDER_OIDC_RID },
    ],
    [
      'POST',
      `/api/v2/admin/enrollments/${encEnroll}/authenticationProviders/${encOidc}/preregisterGroup?preview=true`,
      { name: 'Blocked Group', organizations: [ADMIN_ORG_ALPHA] },
      'PreregisterGroupPermissionDenied',
      { enrollmentRid: ADMIN_ENROLLMENT_RID, authenticationProviderRid: AUTH_PROVIDER_OIDC_RID },
    ],
    [
      'POST',
      `/api/v2/admin/enrollments/${encEnroll}/roleAssignments/add?preview=true`,
      { roleAssignments: [{ roleId: ROLE_ENROLLMENT_VIEWER_ID, principalId: USER_BOB_ID }] },
      'AddEnrollmentRoleAssignmentsPermissionDenied',
      { enrollmentRid: ADMIN_ENROLLMENT_RID },
    ],
    [
      'POST',
      `/api/v2/admin/enrollments/${encEnroll}/roleAssignments/remove?preview=true`,
      { roleAssignments: [{ roleId: ROLE_ENROLLMENT_VIEWER_ID, principalId: GROUP_ENG_ID }] },
      'RemoveEnrollmentRoleAssignmentsPermissionDenied',
      { enrollmentRid: ADMIN_ENROLLMENT_RID },
    ],
    [
      'PUT',
      `/api/v2/admin/groups/${encGroup}/membershipExpirationPolicy?preview=true`,
      { maximumDuration: 3600 },
      'ReplaceGroupMembershipExpirationPolicyPermissionDenied',
      { groupId: GROUP_ENG_ID },
    ],
    [
      'PUT',
      `/api/v2/admin/groups/${encGroup}/providerInfo`,
      { providerId: 'blocked-group-provider' },
      'ReplaceGroupProviderInfoPermissionDenied',
      { groupId: GROUP_ENG_ID },
    ],
    [
      'PUT',
      `/api/v2/admin/users/${encUser}/providerInfo`,
      { providerId: 'blocked-user-provider' },
      'ReplaceUserProviderInfoPermissionDenied',
      { userId: USER_ALICE_ID },
    ],
  ] as const) {
    const res = await call(readOnly, path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 403, `read-only ${method} ${path}`);
    assert.ok(res.headers.get('www-authenticate')?.includes('api:admin-write'));
    const payload = await res.json();
    assert.equal(payload.errorName, expectedError);
    assert.deepEqual(payload.parameters, expectedParams);
  }

  // 2. Read routes reject write-only tokens with api:admin-read challenge
  for (const [method, path, body, expectedError, expectedParams] of [
    ['GET', '/api/v2/admin/enrollments/getCurrent?preview=true', undefined, 'GetCurrentEnrollmentPermissionDenied', {}],
    ['GET', `/api/v2/admin/enrollments/${encEnroll}?preview=true`, undefined, 'PermissionDenied', {}],
    ['GET', `/api/v2/admin/enrollments/${encEnroll}/authenticationProviders?preview=true`, undefined, 'PermissionDenied', {}],
    ['GET', `/api/v2/admin/enrollments/${encEnroll}/authenticationProviders/${encOidc}?preview=true`, undefined, 'PermissionDenied', {}],
    ['GET', `/api/v2/admin/enrollments/${encEnroll}/roleAssignments?preview=true`, undefined, 'ListEnrollmentRoleAssignmentsPermissionDenied', { enrollmentRid: ADMIN_ENROLLMENT_RID }],
    ['GET', `/api/v2/admin/enrollments/${encEnroll}/hosts?preview=true`, undefined, 'ListHostsPermissionDenied', { enrollmentRid: ADMIN_ENROLLMENT_RID }],
    ['GET', `/api/v2/admin/groups/${encGroup}/membershipExpirationPolicy?preview=true`, undefined, 'PermissionDenied', {}],
    ['GET', `/api/v2/admin/groups/${encGroup}/providerInfo`, undefined, 'GetGroupProviderInfoPermissionDenied', { groupId: GROUP_ENG_ID }],
    ['GET', `/api/v2/admin/users/${encUser}/providerInfo`, undefined, 'GetUserProviderInfoPermissionDenied', { userId: USER_ALICE_ID }],
    ['POST', '/api/v2/admin/cbacBanner/getForResources?preview=true', { resourceRids: [RESOURCE_DOC_HIGH_RID] }, 'GetForResourcesPermissionDenied', {}],
  ] as const) {
    const res = await call(writeOnly, path, {
      method,
      ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    assert.equal(res.status, 403, `write-only ${method} ${path}`);
    assert.ok(res.headers.get('www-authenticate')?.includes('api:admin-read'));
    const payload = await res.json();
    assert.equal(payload.errorName, expectedError);
    assert.deepEqual(payload.parameters, expectedParams);
  }

  // 3. Limited reader ACL enforcement (visibility isolation + explicit denies)
  assert.equal((await call(limitedFullScope, `/api/v2/admin/enrollments/${encEnroll}?preview=true`)).status, 200);
  const hiddenEnroll = await call(limitedFullScope, `/api/v2/admin/enrollments/${encSecondary}?preview=true`);
  assert.equal(hiddenEnroll.status, 404);
  assert.equal((await hiddenEnroll.json()).errorName, 'EnrollmentNotFound');

  const deniedCurrent = await call(limitedFullScope, '/api/v2/admin/enrollments/getCurrent?preview=true');
  assert.equal(deniedCurrent.status, 403);
  assert.equal((await deniedCurrent.json()).errorName, 'GetCurrentEnrollmentPermissionDenied');

  const filteredProviders = await call(limitedFullScope, `/api/v2/admin/enrollments/${encEnroll}/authenticationProviders?preview=true`);
  assert.equal(filteredProviders.status, 200);
  assert.deepEqual((await filteredProviders.json()).data.map((p: { rid: string }) => p.rid), [AUTH_PROVIDER_OIDC_RID]);

  const hiddenSaml = await call(limitedFullScope, `/api/v2/admin/enrollments/${encEnroll}/authenticationProviders/${encSaml}?preview=true`);
  assert.equal(hiddenSaml.status, 404);
  assert.equal((await hiddenSaml.json()).errorName, 'AuthenticationProviderNotFound');

  const deniedPreregUser = await call(limitedFullScope, `/api/v2/admin/enrollments/${encEnroll}/authenticationProviders/${encOidc}/preregisterUser?preview=true`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'unauth.user', organization: ADMIN_ORG_ALPHA }),
  });
  assert.equal(deniedPreregUser.status, 403);
  assert.equal((await deniedPreregUser.json()).errorName, 'PreregisterUserPermissionDenied');

  const deniedPreregGroup = await call(limitedFullScope, `/api/v2/admin/enrollments/${encEnroll}/authenticationProviders/${encOidc}/preregisterGroup?preview=true`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Unauth Group', organizations: [ADMIN_ORG_ALPHA] }),
  });
  assert.equal(deniedPreregGroup.status, 403);
  assert.equal((await deniedPreregGroup.json()).errorName, 'PreregisterGroupPermissionDenied');

  const deniedEnrollRoles = await call(limitedFullScope, `/api/v2/admin/enrollments/${encEnroll}/roleAssignments?preview=true`);
  assert.equal(deniedEnrollRoles.status, 403);
  assert.equal((await deniedEnrollRoles.json()).errorName, 'ListEnrollmentRoleAssignmentsPermissionDenied');

  const deniedHosts = await call(limitedFullScope, `/api/v2/admin/enrollments/${encEnroll}/hosts?preview=true`);
  assert.equal(deniedHosts.status, 403);
  assert.equal((await deniedHosts.json()).errorName, 'ListHostsPermissionDenied');

  const deniedUserProvGet = await call(limitedFullScope, `/api/v2/admin/users/${encUser}/providerInfo`);
  assert.equal(deniedUserProvGet.status, 403);
  assert.equal((await deniedUserProvGet.json()).errorName, 'GetUserProviderInfoPermissionDenied');

  const deniedGroupProvGet = await call(limitedFullScope, `/api/v2/admin/groups/${encGroup}/providerInfo`);
  assert.equal(deniedGroupProvGet.status, 403);
  assert.equal((await deniedGroupProvGet.json()).errorName, 'GetGroupProviderInfoPermissionDenied');

  const deniedPolicyPut = await call(limitedFullScope, `/api/v2/admin/groups/${encGroup}/membershipExpirationPolicy?preview=true`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ maximumDuration: 60 }),
  });
  assert.equal(deniedPolicyPut.status, 403);
  assert.equal((await deniedPolicyPut.json()).errorName, 'ReplaceGroupMembershipExpirationPolicyPermissionDenied');

  // CBAC resource deny & hidden category deny both return GetForResourcesPermissionDenied
  const deniedCbacRes = await call(limitedFullScope, '/api/v2/admin/cbacBanner/getForResources?preview=true', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ resourceRids: [RESOURCE_DOC_HIGH_RID] }),
  });
  assert.equal(deniedCbacRes.status, 403);
  assert.equal((await deniedCbacRes.json()).errorName, 'GetForResourcesPermissionDenied');

  const hiddenCategoryCbac = await call(limitedFullScope, '/api/v2/admin/cbacBanner/getForResources?preview=true', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ resourceRids: [RESOURCE_DOC_RELEASE_A_RID] }),
  });
  assert.equal(hiddenCategoryCbac.status, 403);
  assert.equal((await hiddenCategoryCbac.json()).errorName, 'GetForResourcesPermissionDenied');

  // 4. CORS preflight exposes exact per-path methods across all 14 paths (17 ops)
  for (const [path, reqMethod, expectedAllow] of [
    ['/api/v2/admin/enrollments/getCurrent', 'GET', 'GET'],
    [`/api/v2/admin/enrollments/${encEnroll}`, 'GET', 'GET'],
    [`/api/v2/admin/enrollments/${encEnroll}/authenticationProviders`, 'GET', 'GET'],
    [`/api/v2/admin/enrollments/${encEnroll}/authenticationProviders/${encOidc}`, 'GET', 'GET'],
    [`/api/v2/admin/enrollments/${encEnroll}/authenticationProviders/${encOidc}/preregisterUser`, 'POST', 'POST'],
    [`/api/v2/admin/enrollments/${encEnroll}/authenticationProviders/${encOidc}/preregisterGroup`, 'POST', 'POST'],
    [`/api/v2/admin/enrollments/${encEnroll}/roleAssignments`, 'GET', 'GET'],
    [`/api/v2/admin/enrollments/${encEnroll}/roleAssignments/add`, 'POST', 'POST'],
    [`/api/v2/admin/enrollments/${encEnroll}/roleAssignments/remove`, 'POST', 'POST'],
    [`/api/v2/admin/enrollments/${encEnroll}/hosts`, 'GET', 'GET'],
    [`/api/v2/admin/groups/${encGroup}/membershipExpirationPolicy`, 'PUT', 'GET, PUT'],
    [`/api/v2/admin/groups/${encGroup}/providerInfo`, 'PUT', 'GET, PUT'],
    [`/api/v2/admin/users/${encUser}/providerInfo`, 'PUT', 'GET, PUT'],
    ['/api/v2/admin/cbacBanner/getForResources', 'POST', 'POST'],
  ] as const) {
    const preflight = await mf.dispatchFetch(base + path, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': reqMethod,
        'access-control-request-headers': 'authorization, content-type',
      },
    });
    assert.equal(preflight.status, 204, `OPTIONS ${path}`);
    assert.equal(preflight.headers.get('access-control-allow-methods'), expectedAllow);
  }

  assert.equal(outboundCalls, 0);
});

test('Media Transforms (3) + LLM OpenAI Proxy (2) parity across 3 official OSDK versions on workerd with zero egress', { timeout: 60000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const base = 'https://yataverse.com';
  const scope = `api:mediasets-read api:mediasets-transform api:ontologies-read ${LMS_EXECUTE_SCOPE}`;
  const jwks = JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'media-llm-proxy-parity' }] });
  const items = await buildMediaTransformFixtureItems();
  const snapshot = buildOntologySnapshot({
    id: 'media-llm-parity',
    objectTypes: [{ id: 'Asset', key: ['id'], attributes: { id: 'string', media: 'mediaReference' } }],
    connectors: [{ id: 'assets', objectType: 'Asset' }],
    facts: items.map((item, idx) => ({
      connectorId: 'assets',
      id: `asset-${idx}`,
      media: mediaReferenceFor(item.mediaItemRid, item.mediaType),
    })),
    mediaItems: items,
  });
  let unexpectedOutbound = 0;

  await assertMediaTransformsLlmProxyClients(t, async version => {
    const subject = `media-llm-parity-${version}`;
    const { chatRoutes, embeddingRoutes } = buildLlmProxyRoutesForSubjects([subject]);
    const backend = createDeterministicOpenAiProxyBackend();
    const b2 = fakeB2();
    for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
    const baseOutbound = b2.outbound;
    const { mf } = await start(
      {
        FOUNDRY_ONTOLOGY_RID: PARITY_ONTOLOGY_RID,
        FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
        FOUNDRY_MEDIA_TRANSFORM_KEY: randomBytes(32).toString('base64url'),
        FOUNDRY_OAUTH_JWKS: jwks,
        FOUNDRY_LMS_ROUTES: JSON.stringify(chatRoutes),
        FOUNDRY_LMS_UPSTREAM_BEARER: PROXY_UPSTREAM_BEARER,
        FOUNDRY_LMS_EMBEDDING_ROUTES: JSON.stringify(embeddingRoutes),
        FOUNDRY_LMS_EMBEDDING_UPSTREAM_BEARER: PROXY_UPSTREAM_BEARER,
      },
      {
        ...b2,
        outbound: async req => {
          const host = new URL(req.url).host;
          if (host !== 's3.us-west-004.backblazeb2.com') {
            unexpectedOutbound++;
            throw new Error('Unexpected external egress during offline Media Transforms + LLM Proxy test: ' + req.url);
          }
          return baseOutbound(req);
        },
      },
      undefined,
      false,
      undefined,
      {
        FOUNDRY_LMS_UPSTREAM: async req =>
          backend.chat.fetch(req.url, { method: req.method, headers: req.headers, body: await req.text() }),
        FOUNDRY_LMS_EMBEDDING_UPSTREAM: async req =>
          backend.embeddings.fetch(req.url, { method: req.method, headers: req.headers, body: await req.text() }),
      },
    );
    const token = await new SignJWT({ scope, client_id: PROXY_CLIENT_ID })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'media-llm-proxy-parity' })
      .setIssuer(PROXY_ISSUER)
      .setAudience(base)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
    return {
      base,
      token,
      ontologyRid: PARITY_ONTOLOGY_RID,
      transport: async (input, init) => {
        const request = new Request(input, init);
        const body = request.method === 'GET' || request.method === 'HEAD'
          ? undefined
          : new Uint8Array(await request.arrayBuffer());
        const res = await mf.dispatchFetch(request.url, {
          method: request.method,
          headers: Object.fromEntries(request.headers),
          ...(body !== undefined ? { body } : {}),
        });
        return new Response(res.status === 204 ? null : await res.arrayBuffer(), {
          status: res.status,
          headers: Object.fromEntries(res.headers),
        });
      },
      close: () => mf.dispose(),
    };
  });
  assert.equal(unexpectedOutbound, 0);
});

test('Media Transforms (3) + LLM OpenAI Proxy (2) enforce OAuth scopes, ACLs, isolation, CORS and zero egress on workerd', { timeout: 30000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const base = 'https://yataverse.com';
  const issue = (subject: string, scope: string, clientId = PROXY_CLIENT_ID) =>
    new SignJWT({ scope, client_id: clientId })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'media-llm-sec' })
      .setIssuer(PROXY_ISSUER)
      .setAudience(base)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

  const items = await buildMediaTransformFixtureItems();
  const snapshot = buildOntologySnapshot({
    id: 'media-llm-sec',
    objectTypes: [{ id: 'Asset', key: ['id'], attributes: { id: 'string', media: 'mediaReference' } }],
    connectors: [{ id: 'assets', objectType: 'Asset' }],
    facts: [{ connectorId: 'assets', id: 'png', media: mediaReferenceFor(PARITY_PNG_ITEM_RID, 'image/png') }],
    mediaItems: [items[0]],
  });
  const { chatRoutes, embeddingRoutes } = buildLlmProxyRoutesForSubjects(['owner-a']);
  const backend = createDeterministicOpenAiProxyBackend();
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const baseOutbound = b2.outbound;
  let unexpectedOutbound = 0;

  const { mf } = await start(
    {
      FOUNDRY_ONTOLOGY_RID: PARITY_ONTOLOGY_RID,
      FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
      FOUNDRY_MEDIA_TRANSFORM_KEY: randomBytes(32).toString('base64url'),
      FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'media-llm-sec' }] }),
      FOUNDRY_LMS_ROUTES: JSON.stringify(chatRoutes),
      FOUNDRY_LMS_UPSTREAM_BEARER: PROXY_UPSTREAM_BEARER,
      FOUNDRY_LMS_EMBEDDING_ROUTES: JSON.stringify(embeddingRoutes),
      FOUNDRY_LMS_EMBEDDING_UPSTREAM_BEARER: PROXY_UPSTREAM_BEARER,
    },
    {
      ...b2,
      outbound: async req => {
        if (new URL(req.url).host !== 's3.us-west-004.backblazeb2.com') {
          unexpectedOutbound++;
          throw new Error('Unexpected external egress: ' + req.url);
        }
        return baseOutbound(req);
      },
    },
    undefined,
    false,
    undefined,
    {
      FOUNDRY_LMS_UPSTREAM: async req =>
        backend.chat.fetch(req.url, { method: req.method, headers: req.headers, body: await req.text() }),
      FOUNDRY_LMS_EMBEDDING_UPSTREAM: async req =>
        backend.embeddings.fetch(req.url, { method: req.method, headers: req.headers, body: await req.text() }),
    },
  );
  t.after(() => mf.dispose());

  const ownerFull = await issue('owner-a', `api:mediasets-read api:mediasets-transform ${LMS_EXECUTE_SCOPE}`);
  const ownerB = await issue('owner-b', `api:mediasets-read api:mediasets-transform ${LMS_EXECUTE_SCOPE}`);
  const mediaReadOnly = await issue('owner-a', 'api:mediasets-read');
  const mediaTransformOnly = await issue('owner-a', 'api:mediasets-transform');
  const ontologyOnly = await issue('owner-a', 'api:ontologies-read');

  const transformPath = `/api/v2/mediasets/${PARITY_MEDIA_SET_RID}/items/${PARITY_PNG_ITEM_RID}/transform?preview=true`;
  const transformPayload = JSON.stringify({
    transformation: { type: 'image', encoding: { type: 'png' }, operations: [{ type: 'grayscale' }] },
  });

  // 1. OAuth scope enforcement for Media Transforms (3 ops)
  for (const bearer of [mediaReadOnly, mediaTransformOnly]) {
    const denied = await mf.dispatchFetch(base + transformPath, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' },
      body: transformPayload,
    });
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).errorName, 'TransformMediaItemPermissionDenied');
  }

  const started = await mf.dispatchFetch(base + transformPath, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + ownerFull, 'content-type': 'application/json' },
    body: transformPayload,
  });
  assert.equal(started.status, 200);
  const { jobId } = await started.json() as { jobId: string; status: string };

  const statusPath = `/api/v2/mediasets/${PARITY_MEDIA_SET_RID}/items/${PARITY_PNG_ITEM_RID}/transformationJobs/${jobId}?preview=true`;
  const resultPath = `/api/v2/mediasets/${PARITY_MEDIA_SET_RID}/items/${PARITY_PNG_ITEM_RID}/transformationJobs/${jobId}/result?preview=true`;

  const statusDenied = await mf.dispatchFetch(base + statusPath, {
    headers: { authorization: 'Bearer ' + mediaReadOnly },
  });
  assert.equal(statusDenied.status, 403);
  assert.equal((await statusDenied.json()).errorName, 'GetTransformationJobStatusPermissionDenied');

  const resultDenied = await mf.dispatchFetch(base + resultPath, {
    headers: { authorization: 'Bearer ' + mediaReadOnly },
  });
  assert.equal(resultDenied.status, 403);
  assert.equal((await resultDenied.json()).errorName, 'GetTransformationJobResultPermissionDenied');

  // Existing job readable with transform-only scope for same owner
  const transformOnlyStatus = await mf.dispatchFetch(base + statusPath, {
    headers: { authorization: 'Bearer ' + mediaTransformOnly },
  });
  assert.equal(transformOnlyStatus.status, 200);

  // 2. Cross-principal isolation: owner-b cannot inspect or download owner-a's job
  for (const path of [statusPath, resultPath]) {
    const isolated = await mf.dispatchFetch(base + path, {
      headers: { authorization: 'Bearer ' + ownerB },
    });
    assert.equal(isolated.status, 404);
    assert.equal((await isolated.json()).errorName, 'TransformationJobNotFound');
  }

  // 3. OAuth scope & ACL enforcement for LLM OpenAI Proxy (2 ops)
  const chatNoScope = await mf.dispatchFetch(base + CHAT_COMPLETIONS_PATH, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + ontologyOnly, 'content-type': 'application/json' },
    body: JSON.stringify({ model: PROXY_CHAT_MODEL, messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(chatNoScope.status, 403);
  assert.equal((await chatNoScope.json()).errorName, 'ChatCompletionPermissionDenied');
  assert.match(chatNoScope.headers.get('www-authenticate') ?? '', /api:use-language-models-execute/);

  const embedNoScope = await mf.dispatchFetch(base + EMBEDDINGS_PATH, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + ontologyOnly, 'content-type': 'application/json' },
    body: JSON.stringify({ model: PROXY_EMBEDDING_MODEL, input: 'hi' }),
  });
  assert.equal(embedNoScope.status, 403);
  assert.equal((await embedNoScope.json()).errorName, 'PermissionDenied');
  assert.match(embedNoScope.headers.get('www-authenticate') ?? '', /api:use-language-models-execute/);

  // Unlisted principal owner-b gets 404 LanguageModelNotFound on both proxy endpoints
  const chatOther = await mf.dispatchFetch(base + CHAT_COMPLETIONS_PATH, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + ownerB, 'content-type': 'application/json' },
    body: JSON.stringify({ model: PROXY_CHAT_MODEL, messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(chatOther.status, 404);
  assert.equal((await chatOther.json()).errorName, 'LanguageModelNotFound');

  const embedOther = await mf.dispatchFetch(base + EMBEDDINGS_PATH, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + ownerB, 'content-type': 'application/json' },
    body: JSON.stringify({ model: PROXY_EMBEDDING_MODEL, input: 'hi' }),
  });
  assert.equal(embedOther.status, 404);
  assert.equal((await embedOther.json()).errorName, 'LanguageModelNotFound');

  // 4. CORS preflight across all 5 paths
  for (const [path, reqMethod, reqHeaders, expectedAllow] of [
    [`/api/v2/mediasets/${PARITY_MEDIA_SET_RID}/items/${PARITY_PNG_ITEM_RID}/transform`, 'POST', 'authorization, content-type, token', 'GET, POST'],
    [`/api/v2/mediasets/${PARITY_MEDIA_SET_RID}/items/${PARITY_PNG_ITEM_RID}/transformationJobs/${jobId}`, 'GET', 'authorization, token', 'GET, POST'],
    [`/api/v2/mediasets/${PARITY_MEDIA_SET_RID}/items/${PARITY_PNG_ITEM_RID}/transformationJobs/${jobId}/result`, 'GET', 'authorization, token', 'GET, POST'],
    [CHAT_COMPLETIONS_PATH, 'POST', 'authorization, content-type, attribution, traceparent, tracestate, x-palantir-session-id', 'POST'],
    [EMBEDDINGS_PATH, 'POST', 'authorization, content-type, attribution, traceparent, tracestate, x-palantir-session-id', 'POST'],
  ] as const) {
    const preflight = await mf.dispatchFetch(base + path, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': reqMethod,
        'access-control-request-headers': reqHeaders,
      },
    });
    assert.equal(preflight.status, 204, `OPTIONS ${path}`);
    assert.equal(preflight.headers.get('access-control-allow-methods'), expectedAllow);
  }

  // Verify authorized attribution works on embeddings
  const embedWithAttribution = await mf.dispatchFetch(base + EMBEDDINGS_PATH, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + ownerFull,
      'content-type': 'application/json',
      attribution: PROXY_ATTRIBUTION_RID,
    },
    body: JSON.stringify({ model: PROXY_EMBEDDING_MODEL, input: 'authorized' }),
  });
  assert.equal(embedWithAttribution.status, 200);
  assert.equal(unexpectedOutbound, 0);
});

test('AIP Agents 1/2 (8 ops: catalog, versions, session CRUD & listing) contract matches across three official TypeScript clients on workerd', { timeout: 45000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const base = 'https://yataverse.com';
  const jwks = JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'aip-agents-parity' }] });
  const scope = `${STUDIO_READ_SCOPE} ${STUDIO_WRITE_SCOPE}`;
  let unexpectedOutbound = 0;

  await assertAipAgentsCatalogSessionsClients(t, async version => {
    const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'aip-agents-workerd-'));
    const coordKey = randomBytes(32).toString('base64url');
    const sessionKey = randomBytes(32).toString('base64url');
    const coordinator = await startFunctionExecutionCoordinator({ directory, key: coordKey });
    const subject = `aip-agents-parity-${version}`;
    const b2 = fakeB2();
    const { mf } = await start(
      {
        FOUNDRY_OAUTH_JWKS: jwks,
        FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://aip-studio-node.yataverse.test',
        FOUNDRY_EXECUTION_COORDINATOR_KEY: coordKey,
        FOUNDRY_AIP_STUDIO_SESSION_KEY: sessionKey,
        FOUNDRY_AIP_STUDIO_AGENTS: JSON.stringify(buildAipAgentsCatalogFixture([subject])),
      },
      {
        ...b2,
        outbound: async req => {
          const url = new URL(req.url);
          if (url.hostname === 'aip-studio-node.yataverse.test') {
            return fetch(new URL(url.pathname, coordinator.url), {
              method: req.method,
              headers: req.headers,
              body: await req.arrayBuffer(),
            });
          }
          unexpectedOutbound++;
          throw new Error('Unexpected external egress during offline AIP Agents 1/2 test: ' + req.url);
        },
      },
    );
    const token = await new SignJWT({ scope, client_id: AIP_AGENTS_CLIENT_ID })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'aip-agents-parity' })
      .setIssuer(AIP_AGENTS_ISSUER)
      .setAudience(base)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
    return {
      base,
      token,
      transport: async (input, init) => {
        const request = new Request(input, init);
        const body = request.method === 'GET' || request.method === 'HEAD'
          ? undefined
          : new Uint8Array(await request.arrayBuffer());
        const res = await mf.dispatchFetch(request.url, {
          method: request.method,
          headers: Object.fromEntries(request.headers),
          ...(body !== undefined ? { body } : {}),
        });
        return new Response(res.status === 204 ? null : await res.arrayBuffer(), {
          status: res.status,
          headers: Object.fromEntries(res.headers),
        });
      },
      close: async () => {
        await mf.dispose();
        await coordinator.close();
        await rm(directory, { recursive: true, force: true });
      },
    };
  });
  assert.equal(unexpectedOutbound, 0);
});

test('AIP Agents 1/2 (8 ops) enforce OAuth scopes, restricted client grants, cross-principal isolation, CORS and zero egress on workerd', { timeout: 30000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const base = 'https://yataverse.com';
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'aip-agents-sec-'));
  const coordKey = randomBytes(32).toString('base64url');
  const sessionKey = randomBytes(32).toString('base64url');
  const coordinator = await startFunctionExecutionCoordinator({ directory, key: coordKey });
  let unexpectedOutbound = 0;

  const issue = (subject: string, scope: string, extra: Record<string, unknown> = {}, clientId = AIP_AGENTS_CLIENT_ID) =>
    new SignJWT({ scope, client_id: clientId, ...extra })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'aip-agents-sec' })
      .setIssuer(AIP_AGENTS_ISSUER)
      .setAudience(base)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

  const restrictedClient = 'restricted-aip-app';
  const catalog = buildAipAgentsCatalogFixture(['owner-a', 'owner-b']).map(entry => ({
    ...entry,
    readers: [...entry.readers, { issuer: AIP_AGENTS_ISSUER, subject: restrictedClient, clientId: restrictedClient }],
    writers: entry.rid === AIP_READONLY_AGENT_RID
      ? entry.writers
      : [...entry.writers, { issuer: AIP_AGENTS_ISSUER, subject: restrictedClient, clientId: restrictedClient }],
  }));

  const b2 = fakeB2();
  const { mf } = await start(
    {
      FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'aip-agents-sec' }] }),
      FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://aip-studio-sec.yataverse.test',
      FOUNDRY_EXECUTION_COORDINATOR_KEY: coordKey,
      FOUNDRY_AIP_STUDIO_SESSION_KEY: sessionKey,
      FOUNDRY_AIP_STUDIO_AGENTS: JSON.stringify(catalog),
      FOUNDRY_RESTRICTED_CLIENT_OPERATIONS: JSON.stringify([
        {
          clientId: restrictedClient,
          operations: [
            { method: 'GET', path: `${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}` },
            { method: 'GET', path: `${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/agentVersions` },
            { method: 'GET', path: `${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/agentVersions/{agentVersionString}` },
            { method: 'POST', path: `${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions` },
            { method: 'GET', path: `${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions/{sessionRid}` },
          ],
        },
      ]),
    },
    {
      ...b2,
      outbound: async req => {
        const url = new URL(req.url);
        if (url.hostname === 'aip-studio-sec.yataverse.test') {
          return fetch(new URL(url.pathname, coordinator.url), {
            method: req.method,
            headers: req.headers,
            body: await req.arrayBuffer(),
          });
        }
        unexpectedOutbound++;
        throw new Error('Unexpected external egress during AIP Agents security test: ' + req.url);
      },
    },
  );
  t.after(async () => {
    await mf.dispose();
    await coordinator.close();
    await rm(directory, { recursive: true, force: true });
  });

  const [ownerA, ownerB, readOnlyScope, writeOnlyScope, restrictedToken] = await Promise.all([
    issue('owner-a', `${STUDIO_READ_SCOPE} ${STUDIO_WRITE_SCOPE}`),
    issue('owner-b', `${STUDIO_READ_SCOPE} ${STUDIO_WRITE_SCOPE}`),
    issue('owner-a', STUDIO_READ_SCOPE),
    issue('owner-a', STUDIO_WRITE_SCOPE),
    issue(restrictedClient, 'api:use-aip-agents-read api:use-aip-agents-write', { client_mode: 'restricted' }, restrictedClient),
  ]);

  // 1. OAuth scope checks
  const readAllDenied = await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/allSessions?preview=true`, {
    headers: { authorization: 'Bearer ' + readOnlyScope },
  });
  assert.equal(readAllDenied.status, 403);
  assert.match(readAllDenied.headers.get('www-authenticate') ?? '', /scope="api:aip-agents-write"/);

  const createDenied = await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions?preview=true`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + readOnlyScope, 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(createDenied.status, 403);
  assert.match(createDenied.headers.get('www-authenticate') ?? '', /scope="api:aip-agents-write"/);

  const getDenied = await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}?preview=true`, {
    headers: { authorization: 'Bearer ' + writeOnlyScope },
  });
  assert.equal(getDenied.status, 403);
  assert.match(getDenied.headers.get('www-authenticate') ?? '', /scope="api:aip-agents-read"/);

  // 2. Cross-principal isolation (sessions + pageTokens)
  const created = await (await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions?preview=true`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + ownerA, 'content-type': 'application/json' },
    body: '{}',
  })).json();
  await new Promise(resolve => setTimeout(resolve, 5));
  await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions?preview=true`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + ownerA, 'content-type': 'application/json' },
    body: '{}',
  });
  const pageA = await (await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions?preview=true&pageSize=1`, {
    headers: { authorization: 'Bearer ' + ownerA },
  })).json();
  assert.ok(pageA.nextPageToken);

  assert.equal((await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions/${created.rid}?preview=true`, {
    headers: { authorization: 'Bearer ' + ownerB },
  })).status, 404);
  const crossPage = await mf.dispatchFetch(
    `${base}${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions?preview=true&pageToken=${encodeURIComponent(pageA.nextPageToken)}`,
    { headers: { authorization: 'Bearer ' + ownerB } },
  );
  assert.equal(crossPage.status, 400);
  assert.equal((await crossPage.json()).errorName, 'InvalidPageToken');

  // 3. Restricted client operation grants (allowed ops succeed; ungranted ops denied 403 ApiUsageDenied)
  assert.equal((await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}?preview=true`, {
    headers: { authorization: 'Bearer ' + restrictedToken },
  })).status, 200);
  assert.equal((await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/agentVersions/2.0?preview=true`, {
    headers: { authorization: 'Bearer ' + restrictedToken },
  })).status, 200);
  const restrictedSession = await (await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions?preview=true`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + restrictedToken, 'content-type': 'application/json' },
    body: '{}',
  })).json();
  assert.equal((await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions/${restrictedSession.rid}?preview=true`, {
    headers: { authorization: 'Bearer ' + restrictedToken },
  })).status, 200);
  // DELETE and allSessions and secondary agent were NOT granted to restrictedClient
  const restrictedDelete = await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions/${restrictedSession.rid}?preview=true`, {
    method: 'DELETE',
    headers: { authorization: 'Bearer ' + restrictedToken },
  });
  assert.equal(restrictedDelete.status, 403);
  assert.equal((await restrictedDelete.json()).errorName, 'ApiUsageDenied');
  const restrictedSecondary = await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_SECONDARY_AGENT_RID}?preview=true`, {
    headers: { authorization: 'Bearer ' + restrictedToken },
  });
  assert.equal(restrictedSecondary.status, 403);
  assert.equal((await restrictedSecondary.json()).errorName, 'ApiUsageDenied');

  // 4. CORS preflight exact methods
  for (const [path, reqMethod, expectedAllow] of [
    [`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}`, 'GET', 'GET'],
    [`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/agentVersions`, 'GET', 'GET'],
    [`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/agentVersions/2.0`, 'GET', 'GET'],
    [`${AIP_AGENTS_ROOT}/allSessions`, 'GET', 'GET'],
    [`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions`, 'POST', 'GET, POST'],
    [`${AIP_AGENTS_ROOT}/${AIP_PRIMARY_AGENT_RID}/sessions/${created.rid}`, 'DELETE', 'GET, DELETE'],
  ] as const) {
    const preflight = await mf.dispatchFetch(base + path, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': reqMethod,
        'access-control-request-headers': 'authorization, content-type',
      },
    });
    assert.equal(preflight.status, 204, `OPTIONS ${path}`);
    assert.equal(preflight.headers.get('access-control-allow-methods'), expectedAllow);
  }

  assert.equal(unexpectedOutbound, 0);
});

test('AIP Agents 2/2 (7 ops: content, updateTitle, ragContext, blockingContinue, streamingContinue, cancel, sessionTraces) contract matches across three official TypeScript clients on workerd', { timeout: 60000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const base = 'https://yataverse.com';
  const jwks = JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'aip-exec-parity' }] });
  const scope = `${STUDIO_READ_SCOPE} ${STUDIO_WRITE_SCOPE} api:ontologies-read api:functions-execute`;
  const snapshot = buildOntologySnapshot({
    id: 'yataverse',
    objectTypes: [{ id: 'OrderItem', key: ['id'], attributes: { id: 'string', label: 'string', amount: 'integer' } }],
    connectors: [{ id: 'orders', objectType: 'OrderItem' }],
    facts: AIP_EXEC_INITIAL_ROWS.OrderItem.map(row => ({ connectorId: 'orders', ...row })),
  });
  let unexpectedOutbound = 0;

  await assertAipAgentsExecutionTracesClients(t, async () => {
    const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'aip-exec-workerd-'));
    const coordKey = randomBytes(32).toString('base64url');
    const sessionKey = randomBytes(32).toString('base64url');
    const tempSetKey = randomBytes(32).toString('base64url');
    const coordinator = await startFunctionExecutionCoordinator({ directory, key: coordKey });
    const llm = createAipExecutionOfflineLlmBackend();
    const b2 = fakeB2();
    for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
    const baseOutbound = b2.outbound;
    const { mf } = await start(
      {
        FOUNDRY_ONTOLOGY_RID: AIP_EXEC_ONTOLOGY_RID,
        FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
        FOUNDRY_TEMPORARY_OBJECT_SET_KEY: tempSetKey,
        FOUNDRY_OAUTH_JWKS: jwks,
        FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://aip-exec-node.yataverse.test',
        FOUNDRY_EXECUTION_COORDINATOR_KEY: coordKey,
        FOUNDRY_AIP_STUDIO_SESSION_KEY: sessionKey,
        FOUNDRY_AIP_STUDIO_AGENTS: JSON.stringify(buildAipExecutionCatalogFixture([AIP_EXEC_SUBJECT])),
        FOUNDRY_LMS_ROUTES: JSON.stringify(buildAipExecutionLlmRoutes([AIP_EXEC_SUBJECT])),
        FOUNDRY_LMS_UPSTREAM_BEARER: AIP_EXEC_UPSTREAM_BEARER,
      },
      {
        ...b2,
        outbound: async req => {
          const url = new URL(req.url);
          if (url.hostname === 'aip-exec-node.yataverse.test') {
            return fetch(new URL(url.pathname, coordinator.url), {
              method: req.method,
              headers: req.headers,
              body: await req.arrayBuffer(),
            });
          }
          if (url.host === 's3.us-west-004.backblazeb2.com') {
            return baseOutbound(req);
          }
          unexpectedOutbound++;
          throw new Error('Unexpected external egress during offline AIP Agents 2/2 test: ' + req.url);
        },
      },
      undefined,
      false,
      undefined,
      {
        FOUNDRY_LMS_UPSTREAM: async req =>
          llm.upstream.fetch(req.url, { method: req.method, headers: req.headers, body: await req.text(), signal: req.signal }),
      },
    );
    const token = await new SignJWT({ scope, client_id: AIP_EXEC_CLIENT_ID })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'aip-exec-parity' })
      .setIssuer(AIP_EXEC_ISSUER)
      .setAudience(base)
      .setSubject(AIP_EXEC_SUBJECT)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
    return {
      base,
      token,
      llm,
      transport: async (input, init) => {
        const request = new Request(input, init);
        const body = request.method === 'GET' || request.method === 'HEAD'
          ? undefined
          : new Uint8Array(await request.arrayBuffer());
        const res = await mf.dispatchFetch(request.url, {
          method: request.method,
          headers: Object.fromEntries(request.headers),
          ...(body !== undefined ? { body } : {}),
        });
        const contentType = res.headers.get('content-type') ?? '';
        if (res.status === 200 && contentType.startsWith('application/octet-stream') && res.body) {
          return new Response(res.body as unknown as ReadableStream<Uint8Array>, {
            status: res.status,
            headers: Object.fromEntries(res.headers),
          });
        }
        return new Response(res.status === 204 ? null : await res.arrayBuffer(), {
          status: res.status,
          headers: Object.fromEntries(res.headers),
        });
      },
      close: async () => {
        llm.releaseGate();
        await mf.dispose();
        await coordinator.close();
        await rm(directory, { recursive: true, force: true });
      },
    };
  });
  assert.equal(unexpectedOutbound, 0);
});

test('AIP Agents 2/2 (7 ops) enforce OAuth scopes, restricted client grants, CORS and zero egress on workerd', { timeout: 30000 }, async t => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const base = 'https://yataverse.com';
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'aip-exec-sec-'));
  const coordKey = randomBytes(32).toString('base64url');
  const sessionKey = randomBytes(32).toString('base64url');
  const coordinator = await startFunctionExecutionCoordinator({ directory, key: coordKey });
  const llm = createAipExecutionOfflineLlmBackend();
  let unexpectedOutbound = 0;

  const issue = (subject: string, scope: string, extra: Record<string, unknown> = {}, clientId = AIP_EXEC_CLIENT_ID) =>
    new SignJWT({ scope, client_id: clientId, ...extra })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'aip-exec-sec' })
      .setIssuer(AIP_EXEC_ISSUER)
      .setAudience(base)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

  const restrictedClient = 'restricted-aip-exec-app';
  const catalog = buildAipExecutionCatalogFixture([AIP_EXEC_SUBJECT]).map(entry => ({
    ...entry,
    readers: [...entry.readers, { issuer: AIP_EXEC_ISSUER, subject: restrictedClient, clientId: restrictedClient }],
    writers: entry.rid === AIP_EXEC_AGENT_RID
      ? [...entry.writers, { issuer: AIP_EXEC_ISSUER, subject: restrictedClient, clientId: restrictedClient }]
      : entry.writers,
  }));
  const llmRoutes = buildAipExecutionLlmRoutes([AIP_EXEC_SUBJECT]).map(route => ({
    ...route,
    grants: [
      ...route.grants,
      { issuer: AIP_EXEC_ISSUER, subject: restrictedClient, clientId: restrictedClient, attribution: [] },
    ],
  }));

  const b2 = fakeB2();
  const { mf } = await start(
    {
      FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'aip-exec-sec' }] }),
      FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://aip-exec-sec.yataverse.test',
      FOUNDRY_EXECUTION_COORDINATOR_KEY: coordKey,
      FOUNDRY_AIP_STUDIO_SESSION_KEY: sessionKey,
      FOUNDRY_AIP_STUDIO_AGENTS: JSON.stringify(catalog),
      FOUNDRY_LMS_ROUTES: JSON.stringify(llmRoutes),
      FOUNDRY_LMS_UPSTREAM_BEARER: AIP_EXEC_UPSTREAM_BEARER,
      FOUNDRY_RESTRICTED_CLIENT_OPERATIONS: JSON.stringify([
        {
          clientId: restrictedClient,
          operations: [
            { method: 'POST', path: `${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions` },
            { method: 'GET', path: `${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/{sessionRid}/content` },
            { method: 'PUT', path: `${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/{sessionRid}/updateTitle` },
          ],
        },
      ]),
    },
    {
      ...b2,
      outbound: async req => {
        const url = new URL(req.url);
        if (url.hostname === 'aip-exec-sec.yataverse.test') {
          return fetch(new URL(url.pathname, coordinator.url), {
            method: req.method,
            headers: req.headers,
            body: await req.arrayBuffer(),
          });
        }
        unexpectedOutbound++;
        throw new Error('Unexpected external egress during AIP Agents 2/2 security test: ' + req.url);
      },
    },
    undefined,
    false,
    undefined,
    {
      FOUNDRY_LMS_UPSTREAM: async req =>
        llm.upstream.fetch(req.url, { method: req.method, headers: req.headers, body: await req.text(), signal: req.signal }),
    },
  );
  t.after(async () => {
    llm.releaseGate();
    await mf.dispose();
    await coordinator.close();
    await rm(directory, { recursive: true, force: true });
  });

  const [readOnlyScope, writeOnlyScope, restrictedToken] = await Promise.all([
    issue(AIP_EXEC_SUBJECT, STUDIO_READ_SCOPE),
    issue(AIP_EXEC_SUBJECT, STUDIO_WRITE_SCOPE),
    issue(restrictedClient, 'api:use-aip-agents-read api:use-aip-agents-write', { client_mode: 'restricted' }, restrictedClient),
  ]);

  const sessionBase = `${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${AIP_EXEC_MISSING_SESSION_RID}`;

  // 1. OAuth scope checks across all 7 AIP Agents 2/2 operations
  for (const [method, suffix, body] of [
    ['PUT', 'updateTitle', { title: 'denied' }],
    ['PUT', 'ragContext', { userInput: { text: 'denied' } }],
    ['POST', 'blockingContinue', { userInput: { text: 'denied' } }],
    ['POST', 'streamingContinue', { userInput: { text: 'denied' } }],
    ['POST', 'cancel', { messageId: '22222222-2222-4222-8222-222222222201' }],
  ] as const) {
    const res = await mf.dispatchFetch(`${base}${sessionBase}/${suffix}?preview=true`, {
      method,
      headers: { authorization: 'Bearer ' + readOnlyScope, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 403, `readOnly ${method} ${suffix}`);
    assert.match(res.headers.get('www-authenticate') ?? '', /scope="api:aip-agents-write"/);
  }

  for (const suffix of ['content', `sessionTraces/${AIP_EXEC_MISSING_TRACE_ID}`]) {
    const res = await mf.dispatchFetch(`${base}${sessionBase}/${suffix}?preview=true`, {
      headers: { authorization: 'Bearer ' + writeOnlyScope },
    });
    assert.equal(res.status, 403, `writeOnly GET ${suffix}`);
    assert.match(res.headers.get('www-authenticate') ?? '', /scope="api:aip-agents-read"/);
  }

  // 2. Restricted client operation grants: granted ops succeed; ungranted ops fail with 403 ApiUsageDenied
  const created = await (await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions?preview=true`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + restrictedToken, 'content-type': 'application/json' },
    body: '{}',
  })).json();
  assert.equal((await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${created.rid}/content?preview=true`, {
    headers: { authorization: 'Bearer ' + restrictedToken },
  })).status, 200);
  assert.equal((await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${created.rid}/updateTitle?preview=true`, {
    method: 'PUT',
    headers: { authorization: 'Bearer ' + restrictedToken, 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Restricted OK' }),
  })).status, 204);

  for (const [method, suffix, body] of [
    ['PUT', 'ragContext', { userInput: { text: 'denied' } }],
    ['POST', 'blockingContinue', { userInput: { text: 'denied' } }],
    ['POST', 'streamingContinue', { userInput: { text: 'denied' } }],
    ['POST', 'cancel', { messageId: '22222222-2222-4222-8222-222222222201' }],
    ['GET', `sessionTraces/${AIP_EXEC_MISSING_TRACE_ID}`, undefined],
  ] as const) {
    const res = await mf.dispatchFetch(`${base}${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${created.rid}/${suffix}?preview=true`, {
      method,
      headers: {
        authorization: 'Bearer ' + restrictedToken,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal(res.status, 403, `restricted denied ${method} ${suffix}`);
    assert.equal((await res.json()).errorName, 'ApiUsageDenied');
  }

  // 3. CORS preflight exact methods across all 7 paths
  for (const [path, reqMethod, expectedAllow] of [
    [`${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${created.rid}/content`, 'GET', 'GET'],
    [`${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${created.rid}/updateTitle`, 'PUT', 'PUT'],
    [`${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${created.rid}/ragContext`, 'PUT', 'PUT'],
    [`${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${created.rid}/blockingContinue`, 'POST', 'POST'],
    [`${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${created.rid}/streamingContinue`, 'POST', 'POST'],
    [`${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${created.rid}/cancel`, 'POST', 'POST'],
    [`${AIP_AGENTS_ROOT}/${AIP_EXEC_AGENT_RID}/sessions/${created.rid}/sessionTraces/${AIP_EXEC_MISSING_TRACE_ID}`, 'GET', 'GET'],
  ] as const) {
    const preflight = await mf.dispatchFetch(base + path, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': reqMethod,
        'access-control-request-headers': 'authorization, content-type',
      },
    });
    assert.equal(preflight.status, 204, `OPTIONS ${path}`);
    assert.equal(preflight.headers.get('access-control-allow-methods'), expectedAllow);
  }

  assert.equal(unexpectedOutbound, 0);
});

test('Datasets v2 Views enforce OAuth scopes, browser block, isolation and restart persistence on workerd', { timeout: 30000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.55554444-3333-2222-1111-000099998888';
  const folder = 'ri.compass.main.folder.bbbbbbbb-cccc-dddd-eeee-ffffffffffff';
  const b2 = fakeB2();
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (subject: string, scope: string, clientId = 'views-cli') =>
    new SignJWT({ scope, client_id: clientId })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'views-sec' })
      .setIssuer('https://auth.awai.network')
      .setAudience('https://yataverse.com')
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
  const bindings = {
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_DATASET_TRANSACTION_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'views-sec' }] }),
  };
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'datasets-views-restart-'));
  let running: Awaited<ReturnType<typeof start>> | undefined;
  t.after(async () => {
    await running?.mf.dispose();
    await rm(directory, { recursive: true, force: true });
  });
  running = await start(bindings, b2, directory);
  const client = (jwt: string) => createPlatformClient('https://yataverse.com', async () => jwt, undefined,
    (input, init) => running!.mf.dispatchFetch(input, init));

  const ownerToken = await issue('view-owner-a', 'api:datasets-read api:datasets-write');
  const readOnlyToken = await issue('view-owner-a', 'api:datasets-read');
  const otherUserToken = await issue('view-owner-b', 'api:datasets-read api:datasets-write');
  const ownerSdk = client(ownerToken);
  const readOnlySdk = client(readOnlyToken);
  const otherUserSdk = client(otherUserToken);

  const backing = await Datasets.create(ownerSdk, { name: 'backing-sec', parentFolderRid: folder });

  // Missing api:datasets-write scope -> exact View permission denied error names
  await assert.rejects(
    Views.create(readOnlySdk, { parentFolderRid: folder, viewName: 'denied', backingDatasets: [] }),
    { statusCode: 403, errorName: 'CreateViewPermissionDenied' },
  );

  // Browser origin blocked on View write routes
  const browserCreate = await running.mf.dispatchFetch('https://yataverse.com/api/v2/datasets/views', {
    method: 'POST',
    headers: { origin: 'http://localhost:5173', authorization: 'Bearer ' + ownerToken, 'content-type': 'application/json' },
    body: JSON.stringify({ parentFolderRid: folder, viewName: 'browser-view', backingDatasets: [] }),
  });
  assert.equal(browserCreate.status, 403);
  assert.equal((await browserCreate.json()).errorName, 'BrowserDatasetWriteNotAllowed');

  const view = await Views.create(ownerSdk, {
    parentFolderRid: folder,
    viewName: 'persisted-view',
    backingDatasets: [{ datasetRid: backing.rid, stopPropagatingMarkingIds: ['m1'] }],
  });
  const withPk = await Views.addPrimaryKey(ownerSdk, view.datasetRid, {
    primaryKey: { columns: ['id'], resolution: { type: 'unique' } },
  });

  // Read-only scope denied on all 4 view mutation endpoints with exact errorName + parameters
  await assert.rejects(
    Views.addBackingDatasets(readOnlySdk, view.datasetRid, { backingDatasets: [] }),
    { statusCode: 403, errorName: 'AddBackingDatasetsPermissionDenied', parameters: { viewDatasetRid: view.datasetRid } },
  );
  await assert.rejects(
    Views.replaceBackingDatasets(readOnlySdk, view.datasetRid, { backingDatasets: [] }),
    { statusCode: 403, errorName: 'ReplaceBackingDatasetsPermissionDenied', parameters: { viewDatasetRid: view.datasetRid } },
  );
  await assert.rejects(
    Views.removeBackingDatasets(readOnlySdk, view.datasetRid, { backingDatasets: [] }),
    { statusCode: 403, errorName: 'RemoveBackingDatasetsPermissionDenied', parameters: { viewDatasetRid: view.datasetRid } },
  );
  await assert.rejects(
    Views.addPrimaryKey(readOnlySdk, view.datasetRid, { primaryKey: { columns: ['id'], resolution: { type: 'unique' } } }),
    { statusCode: 403, errorName: 'AddPrimaryKeyPermissionDenied', parameters: { viewDatasetRid: view.datasetRid } },
  );

  // Browser origin blocked on PUT replaceBackingDatasets
  const browserReplace = await running.mf.dispatchFetch(`https://yataverse.com/api/v2/datasets/views/${view.datasetRid}/replaceBackingDatasets`, {
    method: 'PUT',
    headers: { origin: 'http://localhost:5173', authorization: 'Bearer ' + ownerToken, 'content-type': 'application/json' },
    body: JSON.stringify({ backingDatasets: [] }),
  });
  assert.equal(browserReplace.status, 403);
  assert.equal((await browserReplace.json()).errorName, 'BrowserDatasetWriteNotAllowed');

  // Other user cannot see or mutate owner's view (404 ViewNotFound)
  await assert.rejects(
    Views.get(otherUserSdk, view.datasetRid),
    { statusCode: 404, errorName: 'ViewNotFound', parameters: { viewDatasetRid: view.datasetRid, branch: 'master' } },
  );
  await assert.rejects(
    Views.addBackingDatasets(otherUserSdk, view.datasetRid, { backingDatasets: [] }),
    { statusCode: 404, errorName: 'ViewNotFound', parameters: { viewDatasetRid: view.datasetRid, branch: 'master' } },
  );

  // Restart Miniflare and verify persistence
  await running.mf.dispose();
  running = undefined;
  running = await start(bindings, b2, directory);
  assert.deepEqual(await Views.get(ownerSdk, view.datasetRid), withPk);
});


test('Datasets v2 createDataset, createBranch and deleteBranch enforce OAuth scopes, browser block, isolation and restart persistence on workerd', { timeout: 30000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.88887777-6666-5555-4444-333322221111';
  const folder = 'ri.compass.main.folder.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const b2 = fakeB2();
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (subject: string, scope: string, clientId = 'datasets-cli') =>
    new SignJWT({ scope, client_id: clientId })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'datasets-sec' })
      .setIssuer('https://auth.awai.network')
      .setAudience('https://yataverse.com')
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
  const bindings = {
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_DATASET_TRANSACTION_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'datasets-sec' }] }),
  };
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'datasets-core-restart-'));
  let running: Awaited<ReturnType<typeof start>> | undefined;
  t.after(async () => {
    await running?.mf.dispose();
    await rm(directory, { recursive: true, force: true });
  });
  running = await start(bindings, b2, directory);
  const client = (jwt: string) => createPlatformClient('https://yataverse.com', async () => jwt, undefined,
    (input, init) => running!.mf.dispatchFetch(input, init));

  const ownerToken = await issue('owner-a', 'api:datasets-read api:datasets-write');
  const readOnlyToken = await issue('owner-a', 'api:datasets-read');
  const otherUserToken = await issue('owner-b', 'api:datasets-read api:datasets-write');
  const ownerSdk = client(ownerToken);
  const readOnlySdk = client(readOnlyToken);
  const otherUserSdk = client(otherUserToken);

  // Missing api:datasets-write scope on Dataset.create -> 403 CreateDatasetPermissionDenied
  await assert.rejects(
    Datasets.create(readOnlySdk, { name: 'denied', parentFolderRid: folder }),
    { statusCode: 403, errorName: 'CreateDatasetPermissionDenied' },
  );

  // Browser origin blocked on Dataset.create -> 403 BrowserDatasetWriteNotAllowed
  const browserCreate = await running.mf.dispatchFetch('https://yataverse.com/api/v2/datasets', {
    method: 'POST',
    headers: { origin: 'http://localhost:5173', authorization: 'Bearer ' + ownerToken, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'browser-ds', parentFolderRid: folder }),
  });
  assert.equal(browserCreate.status, 403);
  assert.equal((await browserCreate.json()).errorName, 'BrowserDatasetWriteNotAllowed');

  const ds = await Datasets.create(ownerSdk, { name: 'persisted-orders', parentFolderRid: folder });
  const uploaded = await Files.upload(ownerSdk, ds.rid, 'hello.txt', new Blob(['persisted'], { type: 'application/octet-stream' }));
  const branch = await Branches.create(ownerSdk, ds.rid, { name: 'staging', transactionRid: uploaded.transactionRid });
  assert.deepEqual(branch, { name: 'staging', transactionRid: uploaded.transactionRid });

  // Missing write scope on Branch.create and Branch.deleteBranch
  await assert.rejects(
    Branches.create(readOnlySdk, ds.rid, { name: 'blocked' }),
    { statusCode: 403, errorName: 'CreateBranchPermissionDenied', parameters: { datasetRid: ds.rid } },
  );
  await assert.rejects(
    Branches.deleteBranch(readOnlySdk, ds.rid, 'staging'),
    { statusCode: 403, errorName: 'DeleteBranchPermissionDenied', parameters: { datasetRid: ds.rid, branchName: 'staging' } },
  );

  // Browser origin blocked on Branch.create and Branch.deleteBranch
  const browserBranchCreate = await running.mf.dispatchFetch(`https://yataverse.com/api/v2/datasets/${ds.rid}/branches`, {
    method: 'POST',
    headers: { origin: 'http://localhost:5173', authorization: 'Bearer ' + ownerToken, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'browser-branch' }),
  });
  assert.equal(browserBranchCreate.status, 403);
  assert.equal((await browserBranchCreate.json()).errorName, 'BrowserDatasetWriteNotAllowed');
  const browserBranchDelete = await running.mf.dispatchFetch(`https://yataverse.com/api/v2/datasets/${ds.rid}/branches/staging`, {
    method: 'DELETE',
    headers: { origin: 'http://localhost:5173', authorization: 'Bearer ' + ownerToken },
  });
  assert.equal(browserBranchDelete.status, 403);
  assert.equal((await browserBranchDelete.json()).errorName, 'BrowserDatasetWriteNotAllowed');

  // Another principal cannot read or mutate owner-a's dynamically created dataset
  await assert.rejects(Datasets.get(otherUserSdk, ds.rid), { statusCode: 404, errorName: 'DatasetNotFound' });
  await assert.rejects(Branches.create(otherUserSdk, ds.rid, { name: 'intruder' }), { statusCode: 404, errorName: 'DatasetNotFound' });
  await assert.rejects(Branches.deleteBranch(otherUserSdk, ds.rid, 'staging'), { statusCode: 404, errorName: 'DatasetNotFound' });

  // Restart Miniflare / Durable Object and verify Dataset, Branch, and File survive
  await running.mf.dispose();
  running = undefined;
  running = await start(bindings, b2, directory);
  assert.deepEqual(await Datasets.get(ownerSdk, ds.rid), ds);
  assert.deepEqual(await Branches.list(ownerSdk, ds.rid), {
    data: [
      { name: 'master', transactionRid: uploaded.transactionRid },
      { name: 'staging', transactionRid: uploaded.transactionRid },
    ],
  });
  assert.equal(await (await Files.content(ownerSdk, ds.rid, 'hello.txt', { branchName: 'staging' })).text(), 'persisted');
  assert.equal(await Branches.deleteBranch(ownerSdk, ds.rid, 'staging'), undefined);

  // Restart again and verify branch deletion persisted
  await running.mf.dispose();
  running = undefined;
  running = await start(bindings, b2, directory);
  assert.deepEqual(await Branches.list(ownerSdk, ds.rid), {
    data: [{ name: 'master', transactionRid: uploaded.transactionRid }],
  });

  await t.test('supports Branch.create and Branch.deleteBranch on static FOUNDRY_SQL_DATASETS catalog entries', async () => {
    const staticRid = 'ri.foundry.main.dataset.77776666-5555-4444-3333-222211110000';
    const staticHead = 'ri.foundry.main.transaction.77776666-5555-4444-3333-222211110001';
    const staticKey = randomBytes(32).toString('base64url');
    const staticFixture = await privateCarFixture(ontology, buildOntologySnapshot({
      id: 'static-branch-base',
      datasetFileChanges: {
        files: [{
          path: 'seed.txt',
          bytes: new TextEncoder().encode('from-catalog'),
          updatedTime: '2026-01-01T00:00:00Z',
        }],
      },
    }), staticKey);
    b2.objects.set('/bucket/ipld/' + staticFixture.storeKey, staticFixture.encrypted);
    const catalogOwner = { subject: 'owner-a', clientId: 'datasets-cli' };
    const snap = {
      basisCid: staticFixture.snapshot.basisCid,
      table: 'files',
      parentTransactionRid: null,
      transactionMetadata: { transactionType: 'SNAPSHOT', createdTime: '2026-01-01T00:00:00Z' },
    };
    const staticBindings = {
      ...bindings,
      ...staticFixture.configuration,
      FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({ [staticFixture.snapshot.basisCid]: [catalogOwner] }),
      FOUNDRY_SQL_DATASETS: JSON.stringify([{
        rid: staticRid,
        path: '/Catalog/Static',
        readers: [catalogOwner],
        writers: [catalogOwner],
        branches: {
          master: { ...snap, transactionRid: staticHead },
          legacy: snap,
        },
      }]),
    };
    await running!.mf.dispose();
    running = undefined;
    running = await start(staticBindings, b2, directory);

    const forked = await Branches.create(ownerSdk, staticRid, { name: 'forked', transactionRid: staticHead });
    assert.deepEqual(forked, { name: 'forked', transactionRid: staticHead });
    assert.equal(await (await Files.content(ownerSdk, staticRid, 'seed.txt', { branchName: 'forked' })).text(), 'from-catalog');
    const added = await Files.upload(ownerSdk, staticRid, 'fork.txt', new Blob(['on-fork'], { type: 'application/octet-stream' }), { branchName: 'forked' });
    assert.equal(await (await Files.content(ownerSdk, staticRid, 'fork.txt', { branchName: 'forked' })).text(), 'on-fork');
    assert.deepEqual((await Files.list(ownerSdk, staticRid, { branchName: 'master' })).data.map(f => f.path), ['seed.txt']);
    assert.deepEqual((await Files.list(ownerSdk, staticRid, { branchName: 'forked' })).data.map(f => f.path), ['fork.txt', 'seed.txt']);

    // Delete static non-default branch 'legacy' and verify tombstone survives restart
    assert.equal(await Branches.deleteBranch(ownerSdk, staticRid, 'legacy'), undefined);
    await running!.mf.dispose();
    running = undefined;
    running = await start(staticBindings, b2, directory);
    assert.deepEqual(await Branches.list(ownerSdk, staticRid), {
      data: [
        { name: 'forked', transactionRid: added.transactionRid },
        { name: 'master', transactionRid: staticHead },
      ],
    });
    await assert.rejects(Branches.get(ownerSdk, staticRid, 'legacy'), { statusCode: 404, errorName: 'BranchNotFound' });
    // Recreate 'legacy' as empty branch after deletion
    assert.deepEqual(await Branches.create(ownerSdk, staticRid, { name: 'legacy' }), { name: 'legacy' });
    assert.deepEqual(await Files.list(ownerSdk, staticRid, { branchName: 'legacy' }), { data: [] });
  });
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
  const coord = (await ayatoriDatasetRevisions(running.b2)).getByName(JSON.stringify([ontology, dataset]));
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
  assert.equal((await anonymous.json()).errorName, 'MissingCredentials');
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
  await assert.rejects(executeAsyncV2(reader, { query: { type: 'rid', rid: globalRid }, parameters: { price: 5 } }, preview),
    { statusCode: 403, errorName: 'ExecuteAsyncQueryPermissionDenied' });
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
  await assertOntologyValueTypes(ontologyReader, ontology, full.valueTypes);
  await assert.rejects(OntologyValueTypes.list(reader, ontology, preview), { statusCode: 403 });
  await assert.rejects(ValueType.get(ontologyReader, valueTypeRid, preview), { statusCode: 403 });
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
  for (const run of [Query.streamingExecute, Query.streamingExecuteEvents]) {
    const failedEvents = await run(platform, query.apiName, { ontology, parameters: { mode: 'error' } }, preview);
    assert.deepEqual(await failedEvents.next(), { done: false, value: { type: 'data', value: ['first'] } });
    const failedSingle = await run(platform, deferredName, { parameters: { price: -1 } }, preview);
    for (const source of [failedEvents, failedSingle]) {
      await assert.rejects(source.next(), error => {
        assert.ok(error && typeof error === 'object' && 'errorInstanceId' in error);
        assert.ok('statusCode' in error && 'errorCode' in error && 'errorName' in error && 'parameters' in error);
        assert.equal(error.statusCode, 200);
        assert.equal(error.errorName, 'QueryRuntimeError');
        assert.equal(error.errorCode, 'INVALID_ARGUMENT');
        assert.deepEqual(error.parameters, {});
        assert.match(String(error.errorInstanceId), /^[a-f0-9-]{36}$/);
        assert.doesNotMatch(JSON.stringify(error), /private producer diagnostic|private function error/);
        return true;
      });
      assert.equal((await source.next()).done, true);
    }
  }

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

test('official SDK groups Object Sets and reports exclusions across Workerd CAR reads', async t => {
  const snapshot = buildOntologySnapshot({
    id: 'grouped-probes',
    objectTypes: [{ id: 'ProbeItem', key: ['itemId'],
      attributes: { itemId: 'string', parentId: 'string', label: 'string', weight: 'integer', units: 'long' } }],
    connectors: [{ id: 'items', objectType: 'ProbeItem' }],
    facts: groupedItems.map(row => ({ connectorId: 'items', ...row })),
  });
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const ontology = 'ri.ontology.main.ontology.58f7f206-d0f6-41df-9606-5e649bde00f7';
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const bearer = await new SignJWT({ scope: 'api:ontologies-read' })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'grouped-items' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject('group-reader').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const { mf } = await start({
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid, FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'grouped-items' }] }),
  }, b2);
  t.after(() => mf.dispose());
  const platform = createPlatformClient('https://yataverse.com', async () => bearer, undefined, async (input, init) => {
    const res = await mf.dispatchFetch(input, init);
    return new Response(await res.arrayBuffer(), { status: res.status, headers: Object.fromEntries(res.headers) });
  });
  await assertGroupedItems(platform, ontology);
});

test('official Ontology SQL SDK enforces final pagination without truncating input rows', async t => {
  const sideRows = 101;
  const inputRows = sideRows * sideRows;
  const snapshot = buildOntologySnapshot({
    id: 'sql-pagination-car',
    objectTypes: [{ id: 'SampleRow', key: ['sequence'], attributes: { sequence: 'int' } }],
    connectors: [{ id: 'rows', objectType: 'SampleRow' }],
    facts: Array.from({ length: sideRows }, (_, sequence) => ({ connectorId: 'rows', sequence })),
  });
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const ontology = 'ri.ontology.main.ontology.58f7f206-d0f6-41df-9606-5e649bde00f7';
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const bearer = await new SignJWT({ scope: 'api:ontologies-read api:sql-queries-execute' })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'sql-pagination' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject('sql-reader').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const { mf } = await start({
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid, FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'sql-pagination' }] }),
  }, b2);
  t.after(() => mf.dispose());

  const platform = createPlatformClient('https://yataverse.com', async () => bearer, undefined,
    (input, init) => mf.dispatchFetch(input, init));
  const call = (body: ExecuteOntologySqlQueryRequest) =>
    SqlQueries.executeOntology(platform, { ontologyIdentifier: ontology, ...body }, { preview: true });
  const read = async (query: string, rowLimit?: number) =>
    decodeArrowIpcStream(new Uint8Array(await (await call({ query, rowLimit })).arrayBuffer()), { strictTypes: true });

  const joined = `SELECT CAST(a.sequence * ${sideRows} + b.sequence AS INT) AS sequence
    FROM SampleRow a CROSS JOIN SampleRow b`;
  const query = joined + ' ORDER BY a.sequence, b.sequence';
  for (const limit of [undefined, 20_000]) {
    const result = await read(query, limit);
    assert.deepEqual(result.schema.map(field => field.type), ['Int32']);
    assert.equal(result.rows.length, 10_000);
    assert.deepEqual(result.rows.at(-1), { sequence: 9_999 });
  }
  const empty = await read(query, 0);
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(empty.schema.map(field => field.type), ['Int32']);

  const page = await read(query + ' OFFSET 9998 LIMIT 2');
  assert.deepEqual(page.rows, [{ sequence: 9_998 }, { sequence: 9_999 }]);
  assert.deepEqual((await read(query + ' OFFSET 9998 LIMIT 2', 1)).rows, [{ sequence: 9_998 }]);
  assert.deepEqual((await read(query + ' OFFSET 10000')).rows, []);
  assert.deepEqual((await read(
    `WITH base AS (${joined}) SELECT COUNT(*) AS total FROM base`, 1,
  )).rows, [{ total: inputRows }]);
  assert.deepEqual((await read(
    `SELECT COUNT(*) AS total FROM (${joined}) AS base`, 1,
  )).rows, [{ total: inputRows }]);

  const counts = await read('SELECT COUNT() AS n, COUNT(DISTINCT a.sequence) AS unique_count ' +
    'FROM SampleRow a CROSS JOIN SampleRow b', 1);
  assert.deepEqual(counts.schema.map(field => field.type), ['Int64', 'Int64']);
  assert.deepEqual(counts.rows, [{ n: inputRows, unique_count: sideRows }]);
  for (const dryRun of [true, false]) {
    await assert.rejects(call({ query: 'SELECT COUNT(DISTINCT *) FROM SampleRow', dryRun }),
      { statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'QueryParseError' });
  }

  const stats = await read('SELECT STDDEV(sequence) AS s, STDDEV_SAMP(sequence) AS sample, ' +
    'STDDEV_POP(sequence) AS pop FROM SampleRow WHERE sequence = 0');
  assert.deepEqual(stats.schema.map(field => field.type), ['Float64', 'Float64', 'Float64']);
  assert.deepEqual(stats.rows, [{ s: null, sample: null, pop: 0 }]);
  for (const dryRun of [true, false]) {
    await assert.rejects(call({ query: 'SELECT SUM(sequence, 1) FROM SampleRow', dryRun }),
      { statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'QueryParseError' });
  }

  const invalidPages: ExecuteOntologySqlQueryRequest[] = [
    { query: query + ' OFFSET 9000 LIMIT 2000' },
    { query: 'SELECT sequence FROM SampleRow UNION ALL SELECT sequence FROM SampleRow OFFSET 9000 LIMIT 2000' },
    { query: query + ' OFFSET ? LIMIT ?', parameters: { type: 'unnamedParameterValues', values: [
      { type: 'integer', value: 9_000 }, { type: 'integer', value: 2_000 },
    ] } },
  ];
  for (const dryRun of [true, false]) {
    for (const body of invalidPages) {
      await assert.rejects(call({ ...body, rowLimit: 1, dryRun }), {
        statusCode: 400, errorCode: 'INVALID_ARGUMENT', errorName: 'QueryParseError',
        parameters: { errorMessage: 'result-limit-exceeded: OFFSET (9000) + LIMIT (2000) exceeds Palantir maximum of 10000' },
      });
    }
  }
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

  for (const [kind, expected] of [['SEMI', [{ id: 'high', reading: high }]], ['ANTI', [
    { id: 'low', reading: low }, { id: 'same-ms', reading: 0 },
  ]]] as const) {
    const joined = await SqlQueries.executeOntology(platform, {
      ontologyIdentifier: ontology,
      query: 'SELECT id, reading FROM Measurement m LEFT ' + kind +
        " JOIN (SELECT reading FROM Measurement WHERE id = 'high') r ON m.reading = r.reading ORDER BY id",
    }, { preview: true });
    const decoded = decodeArrowIpcStream(new Uint8Array(await joined.arrayBuffer()));
    assert.deepEqual(decoded.schema.map(field => field.type), ['Utf8', 'Int64']);
    assert.deepEqual(decoded.rows, expected);
  }

  const inline = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: ontology,
    query: "SELECT ALL tags.label, m.reading FROM (VALUES (:low, 'low'), (9223372036854775807L, 'high'), (NULL, 'skip')) " +
      "AS tags(reading, label) CROSS JOIN Measurement m ON tags.reading = m.reading ORDER BY tags.label",
    parameters: { type: 'namedParameterMapping', mapping: { low: { type: 'long', value: low } } },
  }, { preview: true });
  const lookup = decodeArrowIpcStream(new Uint8Array(await inline.arrayBuffer()));
  assert.deepEqual(lookup.schema.map(field => field.type), ['Utf8', 'Int64']);
  assert.deepEqual(lookup.rows, [{ label: 'high', reading: high }, { label: 'low', reading: low }]);

  const renamed = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: ontology,
    query: `WITH readings(key, reading) AS (
      WITH source AS (SELECT id, reading FROM Measurement)
      SELECT id AS repeated, reading AS repeated FROM source
    ) SELECT key, reading FROM readings WHERE reading = :low`,
    parameters: { type: 'namedParameterMapping', mapping: { low: { type: 'long', value: low } } },
  }, { preview: true });
  const renamedReading = decodeArrowIpcStream(new Uint8Array(await renamed.arrayBuffer()), { strictTypes: true });
  assert.deepEqual(renamedReading.schema.map(({ name, type }) => [name, type]), [['key', 'Utf8'], ['reading', 'Int64']]);
  assert.deepEqual(renamedReading.rows, [{ key: 'low', reading: low }]);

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
  await assertOntologySqlClients(t, 'https://yataverse.com', ontology, bearer,
    (input, init) => mf.dispatchFetch(input, init));
  await assertOntologySqlMediaNegotiation((accept, query) =>
    mf.dispatchFetch('https://yataverse.com/api/v2/sqlQueries/executeOntology?preview=true', {
      method: 'POST',
      headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json',
        ...(accept === undefined ? {} : { accept }) },
      body: JSON.stringify({ query, ontologyIdentifier: ontology }),
    }));
});

test('official applyAsync uses authorized main writes and durable single-use Action receipts', { timeout: 30000 }, async t => {
  const snapshot = stagedSnapshot();
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const ontology = 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222';
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const writer = 'async-writer';
  const jwt = (subject: string, scope = 'api:ontologies-read api:ontologies-write') => new SignJWT({ scope, client_id: writer })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'async' }).setIssuer('https://auth.awai.network')
    .setAudience('https://yataverse.com').setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const bearer = await jwt(writer);
  const env = {
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid, FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'async' }] }),
    FOUNDRY_MAIN_WRITER_CLIENT_ID: writer, FOUNDRY_MAIN_WRITE_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_SQL_FUNCTIONS: stagedSqlFunctions,
  };
  const output = fileURLToPath(new URL('../../.agent-output/', import.meta.url));
  await mkdir(output, { recursive: true });
  const root = await mkdtemp(join(output, 'async-worker-'));
  let running = await start(env, b2, root);
  t.after(async () => { await running.mf.dispose(); await rm(root, { recursive: true, force: true }); });
  const fetcher: typeof fetch = (input, init) => running.mf.dispatchFetch(input, init);
  const base = 'https://yataverse.com';
  const sdk = (token = bearer) => createPlatformClient(base, async () => token, undefined, fetcher);
  const main = createClient(base, ontology, async () => bearer, undefined, fetcher);
  const coordinator = async () => (await ayatoriScenarioRevisions(running.b2)).getByName('main:' + ontology);
  const saved = await coordinator();
  const submit = (action, parameters, token = bearer) =>
    Actions.applyAsync(sdk(token), ontology, action, { parameters }, { preview: true, branch: 'main' });
  const wait = async (id: string) => {
    for (let i = 0; i < 200; i++) {
      const status = await saved.actionStatus(id);
      if (status !== 'running') return status;
      await delay(25);
    }
    assert.fail('Action did not finish');
  };
  const update = { id: 'other', label: 'updated' };
  for (const token of [await jwt(writer, 'api:ontologies-read'), await jwt('delegated'), await jwt(writer, 'api:ontologies-write')]) {
    await assert.rejects(submit(stagedSetLabel.apiName, update, token), { statusCode: 403 });
  }
  const endpoint = base + '/api/v2/ontologies/' + ontology + '/actions/set-child-label/applyAsync';
  const post = (suffix, body, headers = {}) => fetcher(endpoint + suffix, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bearer, ...headers },
    body: JSON.stringify(body),
  });
  const browser = await post('', { parameters: update }, { origin: 'http://localhost:3000' });
  assert.equal(browser.status, 403);
  assert.equal((await browser.json()).errorName, 'BrowserActionNotAllowed');
  assert.equal((await post('?branch=lab', { parameters: update })).status, 400);
  assert.equal((await post('', { parameters: update, overrides: {} })).status, 400);
  await assert.rejects(submit('unknown-action', {}), { statusCode: 404 });
  assert.equal(await readRevision(saved), null);
  const invalid = await submit(stagedSetLabel.apiName, {});
  assert.equal(await wait(invalid.operationId), 'failed');
  const failed = await submit(staged.apiName, { mode: 'fail' });
  assert.equal(await wait(failed.operationId), 'failed');
  assert.equal(await readRevision(saved), null);
  assert.equal((await main(stagedChild).fetchOne('old')).label, 'before');
  const first = await submit(stagedSetLabel.apiName, update);
  assert.deepEqual(Object.keys(first), ['operationId']);
  assert.equal(await wait(first.operationId), 'succeeded');
  assert.equal((await main(stagedChild).fetchOne('other')).label, 'updated');
  const revision = await readRevision(saved);
  assert.equal(await saved.finishAction(first.operationId, 'failed'), false);
  assert.equal(await saved.compareAndSet(revision.revision,
    { revision: randomUUID(), envelope: 'duplicate', expiresAt: null }, null, first.operationId), 'expired');
  assert.equal((await readRevision(saved)).revision, revision.revision);
  const second = await submit(staged.apiName, { mode: 'commit' });
  assert.equal(await wait(second.operationId), 'succeeded');
  assert.equal((await main(stagedChild).fetchOne('new')).label, 'staged');

  const key = randomUUID();
  const keyed = (label: string, auth = bearer, mode = 'VALIDATE_AND_EXECUTE', value = key) =>
    fetcher(endpoint.replace('applyAsync', 'applyWithOverrides') + '?idempotencyKey=' + value, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth },
      body: JSON.stringify({ request: { parameters: { id: 'other', label }, options: { mode } },
        overrides: { uniqueIdentifierLinkIdValues: {} } }),
    });
  assert.equal((await keyed('test', bearer, undefined, 'malformed')).status, 400);
  assert.equal((await keyed('test', bearer, 'VALIDATE_ONLY')).status, 200);
  assert.equal((await main(stagedChild).fetchOne('other')).label, 'updated');
  const pair = await Promise.all([keyed('first'), keyed('second')]);
  assert.deepEqual(pair.map(r => r.status).sort(), [200, 409]);
  const winner = pair[0].status === 200 ? 'first' : 'second';
  const duplicate = await pair.find(r => r.status === 409)!.json();
  assert.equal(duplicate.errorCode, 'CONFLICT');
  assert.match(duplicate.errorName, /^ApplyActionAlready(Started|Completed)$/);
  assert.equal(duplicate.parameters.idempotencyKey, key);
  const applied = await pair.find(r => r.status === 200)!.json();
  assert.equal(applied.operationId, duplicate.parameters.actionRid);
  assert.match(duplicate.parameters.actionRid, /^[a-f0-9-]{36}$/);
  assert.equal((await main(stagedChild).fetchOne('other')).label, winner);
  assert.equal((await keyed('blocked', await jwt('delegated'))).status, 403);
  assert.equal((await keyed('blocked', await jwt(writer, 'api:ontologies-read'))).status, 403);
  const keyedRevision = (await readRevision(saved)).revision;
  await running.mf.dispose();
  running = await start(env, b2, root);
  const restored = await coordinator();
  const history = (id: string, token = bearer) => readObjectEditHistory(sdk(token), ontology, stagedChild.apiName,
    { filters: { type: 'operationIdsFilter', operationIds: [id] } });
  const savedEdit = await history(applied.operationId);
  assert.equal(savedEdit.totalCount, 1);
  assert.equal(savedEdit.data[0].userId, writer);
  assert.deepEqual(savedEdit.data[0].edit, { type: 'modifyEdit', includesAllPreviousValues: false,
    previousProperties: { label: 'updated' }, properties: { label: winner } });
  assert.equal((await history(first.operationId)).data.length, 1);
  assert.ok((await history(second.operationId)).data.some(item => item.edit.type === 'createEdit'));
  assert.deepEqual((await history(failed.operationId)).data, []);
  assert.deepEqual((await history(applied.operationId, await jwt('delegated'))).data, []);
  await assert.rejects(history(applied.operationId, await jwt(writer, 'api:ontologies-write')), { statusCode: 403 });
  const recent = await readObjectEditHistory(sdk(), ontology, stagedChild.apiName, { pageSize: 1 });
  assert.equal(recent.data[0].operationId, applied.operationId);
  assert.ok(recent.nextPageToken);
  const earlier = await readObjectEditHistory(sdk(), ontology, stagedChild.apiName,
    { pageSize: 1, pageToken: recent.nextPageToken });
  assert.equal(earlier.data[0].operationId, second.operationId);
  const retry = await keyed('never');
  assert.equal(retry.status, 409);
  const conflict = await retry.json();
  assert.equal(conflict.errorName, 'ApplyActionAlreadyCompleted');
  assert.deepEqual(conflict.parameters, duplicate.parameters);
  assert.match(conflict.errorDescription, /operationId/);
  await assert.rejects(KeyedActions.applyWithOverrides(sdk(), ontology, stagedSetLabel.apiName, {
    request: { parameters: { id: 'other', label: 'blocked' } }, overrides: { uniqueIdentifierLinkIdValues: {} },
  }, { idempotencyKey: key, preview: true }), { statusCode: 409, errorName: 'ApplyActionAlreadyCompleted' });
  assert.equal((await readRevision(restored)).revision, keyedRevision);
  assert.equal(await restored.actionStatus(first.operationId), 'succeeded');
  assert.equal(await restored.actionStatus(second.operationId), 'succeeded');
  assert.equal(await restored.actionStatus(failed.operationId), 'failed');
  assert.equal((await main(stagedChild).fetchOne('new')).label, 'staged');
  assert.equal((await main(stagedChild).fetchOne('other')).label, winner);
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
  type ReadChildren = (input: Record<string, never>) => Promise<Array<{ id: string; label: string }>>;
  const query: QueryDefinition<ReadChildren> = { type: 'query', apiName: 'readStagedChildren' };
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
  // Separate denial of the metadata request from denial after the definition has been cached.
  const queryDenied = { statusCode: 403, errorName: 'PermissionDenied' };
  await assert.rejects(client(functionOnly).fetchMetadata(query), queryDenied);
  let queryToken = readOnly;
  const deniedPaths: string[] = [];
  const scopedQuery = createClient('https://yataverse.com', ontology, async () => queryToken, undefined, async (input, init) => {
    const response = await fetcher(input, init);
    if (response.status === 403) deniedPaths.push(new URL(input instanceof Request ? input.url : String(input)).pathname);
    return response;
  });
  await scopedQuery.fetchMetadata(query);
  const streamAttempt = scopedQuery(streamingFunction).executeStreamingFunction(query, {});
  await assert.rejects(streamAttempt[Symbol.asyncIterator]().next(),
    { statusCode: 403, errorName: 'StreamingExecuteQueryPermissionDenied', parameters: { queryApiName: query.apiName } });
  queryToken = functionOnly;
  await assert.rejects(scopedQuery(query).executeFunction({}), queryDenied);
  assert.deepEqual(deniedPaths, [
    new URL(streamUrl).pathname,
    `/api/v2/ontologies/${ontology}/queries/${query.apiName}/execute`,
  ]);
  queryToken = readOnly;
  assert.deepEqual(await scopedQuery(query).executeFunction({}), [{ id: 'old', label: 'before' }, { id: 'other', label: 'unrelated' }]);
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
  assert.deepEqual(await branch(query).executeFunction({}), expectedBranch);
  assert.deepEqual(await Array.fromAsync(branch(streamingFunction).executeStreamingFunction(query, {})), expectedBranch);
  await assert.rejects(client(delegated)(staged).applyAction({ mode: 'commit' }), { statusCode: 403 });
  const browser = await fetcher('https://yataverse.com/api/v2/ontologies/yataverse/actions/stage-children/apply', {
    method: 'POST', headers: { origin: 'http://localhost:3000', authorization: 'Bearer ' + bearer },
  });
  assert.equal((await browser.json()).errorName, 'BrowserActionNotAllowed');
  const revisions = await ayatoriScenarioRevisions(b2);
  const saved = revisions.getByName('main:' + ontology);
  const denied = await fetcher('https://yataverse.com/api/v2/ontologies/yataverse/actions/stage-children/apply', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bearer },
    body: JSON.stringify({ parameters: { mode: 'nested-denied' } }),
  });
  assert.equal(denied.status, 200);
  assert.deepEqual((await denied.json()).returnValue, {
    statusCode: 403, errorName: 'TransactionActionNotPermitted', parameters: { actionType: stagedSetLabel.apiName },
  });
  assert.equal(await readRevision(saved), null, 'nested denial must leave no revision');
  const missing = await fetcher('https://yataverse.com/api/v2/ontologies/yataverse/actions/stage-children/apply', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bearer },
    body: JSON.stringify({ parameters: { mode: 'missing-endpoint' } }),
  });
  assert.equal(missing.status, 200);
  assert.deepEqual((await missing.json()).returnValue, {
    statusCode: 404, errorName: 'LinkedObjectNotFound', parameters: { objectType: 'Parent', linkType: 'children' },
  });
  assert.equal(await readRevision(saved), null, 'the failed link batch must have no committed effects');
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
  let running = await start();
  t.after(() => running.mf.dispose());
  const { b2 } = running;
  // Confirm zero Cloudflare R2 HeadCAS bucket binding is provisioned in workerd.
  await assert.rejects(() => running.mf.getR2Bucket('AYATORI_HEAD_CAS_BUCKET'));
  const namespace = await ayatoriScenarioRevisions(b2);
  const coordinator = namespace.getByName('scenario-test');
  const separate = namespace.getByName('different-scenario');
  assert.equal(await coordinator.getRevision(), null);
  const expiresAt = Date.now() + 4000;
  const results = await many(12, async i => {
    const revision = { revision: randomUUID(), envelope: `ciphertext-${i}`, expiresAt };
    return { revision, result: await coordinator.compareAndSet(null, revision) };
  });
  const committed = results.filter(entry => entry.result === 'committed');
  assert.equal(committed.length, 1);
  assert.equal(results.filter(entry => entry.result === 'conflict').length, 11);
  // 12 concurrent If-None-Match: "*" writes -> 1 winner + 11 HTTP 412 Precondition Failed, 0 egress.
  assert.equal(b2.casStats.conditionalPuts, 12);
  assert.equal(b2.casStats.preconditionFailures, 11);
  assert.equal(b2.casStats.blockedEgress, 0);
  assert.deepEqual(await readRevision(coordinator), committed[0].revision);
  assert.equal(await separate.getRevision(), null);
  const next = { ...committed[0].revision, revision: randomUUID(), envelope: 'second-ciphertext' };
  assert.equal(await coordinator.compareAndSet(committed[0].revision.revision, next), 'committed');
  assert.equal(await coordinator.compareAndSet(committed[0].revision.revision, next), 'conflict');
  assert.deepEqual(await readRevision(coordinator), next);
  // Restart workerd over the same Backblaze B2 store and verify persisted revision survives.
  await running.mf.dispose();
  running = await start({}, b2);
  const restarted = await ayatoriScenarioRevisions(running.b2);
  assert.deepEqual(await readRevision(restarted.getByName('scenario-test')), next);
  const deadline = expiresAt + 4000;
  while ((await restarted.getByName('scenario-test').getRevision()) !== null && Date.now() < deadline) await delay(50);
  assert.equal(await restarted.getByName('scenario-test').getRevision(), null);
  assert.equal(await restarted.getByName('scenario-test').compareAndSet(null, next), 'expired');
  assert.equal(b2.casStats.blockedEgress, 0);
});

test('official Platform SDK applies generated value overrides only to authorized Worker scenario items', async t => {
  const b2 = fakeB2();
  const identifier = 'ri.ontology.main.ontology.4e27b225-e842-4ae0-bf16-7661adca2713';
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = scope => new SignJWT({ scope })
    .setProtectedHeader({ alg: 'ES256', kid: 'override-test', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject('owner').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const write = await issue('api:ontologies-read api:ontologies-write');
  const read = await issue('api:ontologies-read');
  const name = 'add-entry';
  const uid = { type: 'uniqueIdentifier', linkId: 'new-key' };
  const snapshot = buildOntologySnapshot({
    id: 'generated-action', connectors: [{ id: 'events', objectType: 'Entry' }],
    objectTypes: [{ id: 'Entry', name: 'Entry', key: ['id'],
      attributes: { id: 'string', copyId: 'string', label: 'string', created: 'timestamp' } }],
    facts: [{ connectorId: 'events', id: 'base', label: 'seed', copyId: 'base', created: '2025-01-01T00:00:00Z' }],
    actionTypes: { [name]: { apiName: name, displayName: 'Add', criteria: [],
      parameters: {
        label: { dataType: { type: 'string' }, required: true },
        earliest: { dataType: { type: 'timestamp' }, required: false,
          constraint: { type: 'datetime', kind: 'timestamp', bounds: { lte: { type: 'now' } } } },
      }, parameterOrdering: ['label', 'earliest'],
      rules: [{ type: 'addObject', objectType: 'Entry', propertyValues: {
        id: uid, copyId: uid, created: { type: 'currentTime' }, label: { type: 'parameterId', parameterId: 'label' },
      } }],
    }, 'update-entry': { apiName: 'update-entry', displayName: 'Update', criteria: [],
      parameters: {
        target: { dataType: { type: 'object', objectTypeApiName: 'Entry' }, required: true },
        copy: { dataType: { type: 'string' }, required: false, constraint: { type: 'text', regex: '[A-Z]+' } },
        quantity: { dataType: { type: 'integer' }, required: false,
          constraint: { type: 'range', minimum: { inclusive: true, value: 1 } } },
        tags: { dataType: { type: 'array', subType: { type: 'string' } }, required: false, arraySize: { lte: 2 } },
      }, parameterOrdering: ['target', 'copy', 'quantity', 'tags'],
      rules: [{ type: 'modifyObject', objectType: 'Entry', objectParameter: 'target',
        propertyValues: { copyId: { type: 'parameterId', parameterId: 'copy' } } }],
    } },
  });
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: identifier, FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'override-test' }] }),
    FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
  }, b2);
  t.after(() => mf.dispose());
  const fetcher = (input, init) => mf.dispatchFetch(input, init);
  const base = 'https://yataverse.com';
  const client = createClient(base, identifier, async () => write, undefined, fetcher);
  const sdk = createPlatformClient(base, async () => write, undefined, fetcher);
  const scenario = await createScenario(client, { expireAfter: new Date(Date.now() + 120_000) });
  const scenarioRid = scenario.getScenarioReference();
  const entries = withScenario(client, scenarioRid)({ type: 'object', apiName: 'Entry' } as const);
  const query = { scenarioRid, preview: true };
  const parameters = { label: 'event' };
  const actionExecutionTime = '2025-10-25T13:00:00Z';
  const overrides = (id: string) => ({ uniqueIdentifierLinkIdValues: { 'new-key': id }, actionExecutionTime });
  for (const operation of ['applyWithOverrides', 'applyBatchWithOverrides']) {
    const url = base + '/api/v2/ontologies/' + identifier + '/actions/' + name + '/' + operation + '?preview=true&scenarioRid=' + scenarioRid;
    const post = headers => mf.dispatchFetch(url, { method: 'POST', headers, body: '{}' });
    const browser = await post({ origin: 'http://localhost:3000', authorization: 'Bearer ' + write });
    assert.equal(browser.status, 403);
    assert.equal((await browser.json()).errorName, 'BrowserActionNotAllowed');
    assert.equal((await post({ authorization: 'Bearer ' + read })).status, 403);
  }
  await Actions.applyWithOverrides(sdk, identifier, name, {
    request: { parameters, options: { mode: 'VALIDATE_ONLY' } }, overrides: overrides('custom'),
  }, query);
  assert.equal((await entries.fetchPage()).data.length, 1);
  const future = await Actions.applyWithOverrides(sdk, identifier, name, {
    request: { parameters: { ...parameters, earliest: '2025-10-25T13:00:00.000001Z' } }, overrides: overrides('custom'),
  }, query);
  assert.deepEqual(future.validation?.parameters.earliest.evaluatedConstraints,
    [{ type: 'range', lte: '2025-10-25T13:00:00.000Z' }]);
  assert.equal((await entries.fetchPage()).data.length, 1);
  await Actions.applyWithOverrides(sdk, identifier, name, {
    request: { parameters: { ...parameters, earliest: actionExecutionTime } }, overrides: overrides('custom'),
  }, query);
  const saved = await entries.fetchOne('custom');
  assert.equal(saved.copyId, 'custom');
  assert.equal(Date.parse(saved.created), Date.parse(actionExecutionTime));
  const first = { parameters, overrides: overrides('second') };
  await assert.rejects(Actions.applyBatchWithOverrides(sdk, identifier, name, {
    requests: [first, { parameters, overrides: overrides('custom') }],
  }, query));
  assert.equal((await entries.fetchPage()).data.length, 2);
  await Actions.applyBatchWithOverrides(sdk, identifier, name, { requests: [first, { parameters }] }, query);
  assert.equal((await entries.fetchOne('second')).copyId, 'second');
  const meta = await getActionMetadata(sdk, identifier, 'update-entry');
  assert.deepEqual(meta.parameters.copy.typeClasses, []);
  assert.deepEqual(meta.parameters.copy.validation?.defaultValidation.allowedValues, { type: 'text', regex: '[A-Z]+' });
  assert.deepEqual(meta.parameters.quantity.validation?.defaultValidation.allowedValues,
    { type: 'range', gte: { type: 'static', value: 1 } });
  assert.deepEqual(meta.parameters.tags.validation?.defaultValidation, { arraySize: { lte: 2 } });
  const invalidCopy = await Actions.apply(sdk, identifier, 'update-entry', {
    parameters: { target: 'second', copy: 'bad', quantity: 0, tags: ['a', 'b', 'c'] }, options: { mode: 'VALIDATE_ONLY' },
  }, { scenarioRid });
  assert.equal(invalidCopy.validation?.result, 'INVALID');
  assert.deepEqual(invalidCopy.validation?.parameters.tags.evaluatedConstraints, [{ type: 'arraySize', lte: 2 }]);
  assert.deepEqual(invalidCopy.validation?.parameters.copy.evaluatedConstraints, [{ type: 'stringRegexMatch', regex: '[A-Z]+' }]);
  assert.deepEqual(invalidCopy.validation?.parameters.quantity.evaluatedConstraints, [{ type: 'range', gte: 1 }]);
  assert.equal((await entries.fetchOne('second')).copyId, 'second');
  await Actions.apply(sdk, identifier, 'update-entry', { parameters: { target: 'second' } }, { scenarioRid });
  const updated = await entries.fetchOne('second');
  assert.equal(updated.copyId, undefined);
  assert.equal(updated.label, 'event');
  assert.equal((await entries.fetchPage()).data.length, 4);

  const key = randomUUID();
  const keyed = (id: string, token = write) => mf.dispatchFetch(base + '/api/v2/ontologies/' + identifier
    + '/actions/' + name + '/applyWithOverrides?scenarioRid=' + scenarioRid + '&idempotencyKey=' + key, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({ request: { parameters }, overrides: overrides(id) }),
  });
  const keyedResult = await KeyedActions.applyWithOverrides(sdk, identifier, name, {
    request: { parameters }, overrides: overrides('created-once'),
  }, { ...query, idempotencyKey: key });
  assert.match(keyedResult.operationId!, /^[a-f0-9-]{36}$/);
  const again = await keyed('must-not-exist');
  assert.equal(again.status, 409);
  const repeated = await again.json();
  assert.equal(repeated.errorName, 'ApplyActionAlreadyCompleted');
  assert.equal(repeated.parameters.actionRid, keyedResult.operationId);
  const scenarioHistory = await readObjectEditHistory(sdk, identifier, 'Entry',
    { filters: { type: 'operationIdsFilter', operationIds: [keyedResult.operationId!] } }, { scenarioRid });
  assert.equal(scenarioHistory.data.length, 1);
  assert.equal(scenarioHistory.data[0].edit.type, 'createEdit');
  assert.deepEqual((await readObjectEditHistory(sdk, identifier, 'Entry', {})).data, []);
  assert.equal((await keyed('forbidden', read)).status, 403);
  assert.equal((await entries.fetchPage()).data.length, 5);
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
        implements: ['VersionedDevice', 'ops.test.Revision'],
        propertyMapping: {
          VersionedDevice: { revisionNumber: 'version' },
          'ops.test.Revision': { 'ops.test.number': 'version', 'ops.test.child.number': 'id', label: 'label' },
        },
      }],
      interfaces: [
        { id: 'VersionedDevice', properties: { revisionNumber: 'integer' } },
        { id: 'ops.test.Revision', properties: { 'ops.test.number': 'integer', 'ops.test.child.number': 'string', label: 'string' } },
      ],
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
    const client = (token: string | (() => string), branchOption?: string) => createClient(
      'https://yataverse.com', identifier, async () => typeof token === 'string' ? token : token(),
      { UNSTABLE_DO_NOT_USE_BRANCH: branchOption }, fetcher,
    );
    await use(initial);
    const expiresAt = new Date(Date.now() + 120_000);
    const noRead = await issue('owner', 'api:ontologies-write');
    const denied = { statusCode: 403, errorName: 'PermissionDenied' };
    const versioned = { type: 'interface', apiName: 'VersionedDevice' } as const;
    await assert.rejects(client(noRead).fetchMetadata(setVersion), denied);
    await assert.rejects(client(noRead).fetchMetadata(versioned), denied);
    await assert.rejects(client(read).fetchMetadata({ ...setVersion, apiName: 'missing-action' }),
      { statusCode: 404, errorName: 'ActionTypeNotFound', parameters: { actionType: 'missing-action' } });
    await assert.rejects(client(read).fetchMetadata({ ...versioned, apiName: 'MissingInterface' }),
      { statusCode: 404, errorName: 'InterfaceTypeNotFound', parameters: { interfaceType: 'MissingInterface' } });
    assert.equal((await client(read).fetchMetadata(setVersion)).apiName, setVersion.apiName);
    assert.equal((await client(read).fetchMetadata(versioned)).apiName, versioned.apiName);
    const revisionType: InterfaceDefinition = { type: 'interface', apiName: 'ops.test.Revision' };
    const revisionMeta = await client(read, branch).fetchMetadata(revisionType);
    assert.deepEqual(Object.keys(revisionMeta.properties).sort(), ['child.number', 'label', 'number', 'ops.test.child.number', 'ops.test.number']);
    const revisions = client(read, branch)(revisionType);
    const nested = await revisions.where({ 'child.number': 'a' }).fetchPage({ $select: ['child.number', 'number'] });
    assert.deepEqual(nested.data.map(row => [Reflect.get(row, 'child.number'), Reflect.get(row, 'number')]), [['a', 7]]);
    const labels = await revisions.fetchPage({ $select: ['label'], $orderBy: { label: 'desc' } });
    assert.deepEqual(labels.data.map(row => [Reflect.get(row, 'label'), Reflect.get(row, 'number')]),
      [['second', undefined], ['old', undefined]]);
    await assert.rejects(revisions.where({ 'other.label': 'old' }).fetchPage(), { errorName: 'PropertyNotFound' });
    const ordered = await revisions.fetchPage({ $orderBy: { number: 'asc' } });
    assert.deepEqual(ordered.data.map(row => Reflect.get(row, 'number')), [0, 7]);
    assert.ok('aggregate' in revisions && typeof revisions.aggregate === 'function');
    assert.deepEqual(await revisions.aggregate({ $select: { 'number:avg': 'unordered' } }), { number: { avg: 3.5 } });
    assert.deepEqual(await revisions.aggregate({ $select: { $count: 'unordered' }, $groupBy: { number: 'exact' } }),
      [0, 7].map(number => ({ $group: { number }, $count: 1 })));
    for (const token of [read, noRead]) {
      await assert.rejects(createScenario(client(token, branch), { expireAfter: expiresAt }), denied);
    }
    for (const expireAfter of [new Date(0), new Date(Date.now() + 32 * 86_400_000)]) {
      await assert.rejects(createScenario(client(write, branch), { expireAfter }),
        { statusCode: 400, errorName: 'InvalidOntologyScenarioExpiration' });
    }
    // Keep the legacy preview form working alongside the current SDK request below.
    const previewResponse = await fetcher(`https://yataverse.com/api/v2/ontologies/${identifier}/scenarios/create?preview=true`, {
      method: 'POST', headers: { authorization: `Bearer ${write}`, 'content-type': 'application/json' },
      body: JSON.stringify({ expireAfter: expiresAt.toISOString() }),
    });
    assert.equal(previewResponse.status, 200);
    const previewScenario = await previewResponse.json() as { scenarioRid: string };
    assert.match(previewScenario.scenarioRid, /^ri\.actions\.\.scenario\./);
    assert.deepEqual(await withScenario(client(read), previewScenario.scenarioRid).getEditedEntityTypes(),
      { objectTypes: [], linkTypes: [] });
    const created = await createScenario(client(write, branch), { expireAfter: expiresAt });
    const rid = created.getScenarioReference();
    const scoped = token => withScenario(client(token), rid);
    const writeOnly = scoped(noRead);
    await assert.rejects(writeOnly.getEditedEntityTypes(), denied);
    await assert.rejects(writeOnly.getEditedObjects(item), denied);
    await assert.rejects(writeOnly.EXPERIMENTAL_DO_NOT_USE_getConflictingObjects(item), denied);
    await assert.rejects(writeOnly.EXPERIMENTAL_DO_NOT_USE_rebase(), denied);
    assert.deepEqual(await scoped(read).getEditedEntityTypes(), { objectTypes: [], linkTypes: [] });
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
    // Cache the interface and action metadata before switching to a write-only token.
    let grant = read;
    const changing = withScenario(client(() => grant), rid);
    await changing.fetchMetadata(versioned);
    await changing.fetchMetadata(addDevice);
    const action = changing(addDevice) as { applyAction(parameters: { id: string; label: string }[]): Promise<unknown> };
    const batch = () => action.applyAction([{ id: 'forbidden', label: 'Denied' }]);
    await assert.rejects(batch(), denied);
    grant = noRead;
    await assert.rejects(batch(), denied);
    await assert.rejects(changing(versioned).fetchPage(), denied);
    assert.deepEqual(await scoped(read).getEditedEntityTypes(), { objectTypes: [], linkTypes: [] });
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
      const revision = { ...iface, objectSet: { type: 'interfaceBase', interfaceType: 'ops.test.Revision' }, propertySet: ['number'] };
      const empty = { ...revision, propertySet: [], referenceSet: [] };
      const defaults = { ...revision, propertySet: undefined };
      subscribe(raw, 'first', [request, iface, revision, { ...revision, propertySet: ['other.number'] },
        empty, defaults, { ...revision, propertySet: null }]);
      const first = await next(incoming);
      assert.equal(first.responses[0].type, 'success');
      const subId = first.responses[0].id;
      assert.equal(first.responses[1].type, 'success');
      const interfaceId = first.responses[1].id;
      assert.equal(first.responses[2].type, 'success');
      const revisionId = first.responses[2].id;
      assert.deepEqual(first.responses[3], { type: 'error', errors: [{ error: 'PropertiesNotFound', args: [] }] });
      const emptyId = first.responses[4].id;
      const defaultId = first.responses[5].id;
      assert.notEqual(emptyId, defaultId);
      assert.deepEqual(first.responses[6], { type: 'error', errors: [{ error: 'InvalidPropertySet', args: [] }] });
      subscribe(raw, 'retained', [request, iface, revision, empty, defaults]);
      assert.deepEqual((await next(incoming)).responses,
        [subId, interfaceId, revisionId, emptyId, defaultId].map(id => ({ type: 'success', id })));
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
      const revisionUpdate = await next(incoming);
      assert.equal(revisionUpdate.id, revisionId);
      assert.deepEqual(revisionUpdate.updates.map(({ object }: { object: Record<string, unknown> }) => [object.version, object.label]), [[17, undefined]]);
      const emptyUpdate = await next(incoming);
      assert.equal(emptyUpdate.id, emptyId);
      const identity = emptyUpdate.updates[0].object;
      assert.equal(typeof identity.__rid, 'string');
      assert.deepEqual(identity, { __apiName: 'Device', __primaryKey: 'a', id: 'a', __rid: identity.__rid });
      const allUpdate = await next(incoming);
      assert.equal(allUpdate.id, defaultId);
      assert.equal(allUpdate.updates[0].object.label, 'old');
      assert.equal(allUpdate.updates[0].object.version, 17);
      subscribe(unauthorized, 'still-empty', []);
      assert.deepEqual(await next(incomingOther), { type: 'subscribeResponses', id: 'still-empty', responses: [] });
      subscribe(raw, 'empty', []);
      assert.deepEqual((await next(incoming)).responses, []);
      assert.deepEqual(await next(incoming), { type: 'subscriptionClosed', id: subId, cause: { type: 'reason', reason: 'USER_CLOSED' } });
      assert.deepEqual(await next(incoming), { type: 'subscriptionClosed', id: interfaceId, cause: { type: 'reason', reason: 'USER_CLOSED' } });
      for (const id of [revisionId, emptyId, defaultId]) {
        assert.deepEqual(await next(incoming), { type: 'subscriptionClosed', id, cause: { type: 'reason', reason: 'USER_CLOSED' } });
      }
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
    const scenarioObjectsBefore = [...b2.objects.keys()].filter(k => k.includes('/foundry-scenarios/')).sort();
    const casPutsBefore = b2.casStats.conditionalPuts;
    await scoped(write).EXPERIMENTAL_DO_NOT_USE_rebase();
    assert.deepEqual([...b2.objects.keys()].filter(k => k.includes('/foundry-scenarios/')).sort(), scenarioObjectsBefore);
    assert.ok(b2.casStats.conditionalPuts > casPutsBefore);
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
    const namespace = await ayatoriScenarioRevisions(running.b2);
    const record = await readRevision(namespace.getByName(rid));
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
    const restarted = await ayatoriScenarioRevisions(running.b2);
    assert.deepEqual(await readRevision(restarted.getByName(rid)), record);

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
      const mainNamespace = await ayatoriScenarioRevisions(running.b2);
      const mainCoordinator = mainNamespace.getByName(`main:${identifier}`);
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
      const undone = await createScenario(client(write));
      for (const version of [27, 20]) {
        await Actions.apply(platform, identifier, setVersion.apiName, { parameters: { device: 'a', version } },
          { scenarioRid: undone.getScenarioReference() });
      }
      assert.deepEqual((await undone.getEditedObjects(item)).data, []);
      assert.deepEqual(await undone.getEditedEntityTypes(), { objectTypes: [], linkTypes: [] });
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
      // One plain request: the official SDK repeats a 503 with growing random pauses (6 to 8 s here).
      const unavailable = await fetcher(`https://yataverse.com/api/v2/ontologies/${identifier}/objects/Device/a`,
        { headers: { authorization: `Bearer ${read}` } });
      assert.equal(unavailable.status, 503);
      assert.equal((await unavailable.json()).errorName, 'OntologyWritebackUnavailable');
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
  const namespace = await ayatoriScenarioRevisions(running.b2);
  const coordinator = namespace.getByName(`main:${ontology}`);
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
  const issue = (scope: string) => new SignJWT({ scope, client_id: writer })
    .setProtectedHeader({ alg: 'ES256', kid: 'direct-link', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(writer).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const auth = await issue('api:ontologies-read api:ontologies-write api:sql-queries-execute');
  const writeOnly = await issue('api:ontologies-write');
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
  const client = (credential: string) => createClient('https://yataverse.com', ontology, async () => credential, undefined, fetcher);
  const main = client(auth);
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
  const parent: ObjectTypeDefinition = { type: 'object', apiName: 'Parent' };
  const child: ObjectTypeDefinition = { type: 'object', apiName: 'Child' };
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
  const cancelled = await createScenario(main);
  const cancelledRid = cancelled.getScenarioReference();
  const requests = [1, 2].map(parent => ({ parameters: { parent, child: 'c1' } }));
  const readLinks = (pageToken?: string) => OntologyScenarios.listScenarioEditedLinks(platform, ontology,
    cancelledRid, 'Parent', 'children', { pageSize: 1, pageToken });
  await Actions.applyBatch(platform, ontology, add.apiName, { requests }, { scenarioRid: cancelledRid });
  const tokenPage = await readLinks();
  assert.ok(tokenPage.nextPageToken);
  const reverse = await OntologyScenarios.listScenarioEditedLinks(platform, ontology, cancelledRid, 'Child', 'parents');
  assert.deepEqual(reverse.data[0].linkedObjects.map(link => link.targetObject.__primaryKey), [1, 2]);
  await Actions.applyBatch(platform, ontology, drop.apiName, { requests }, { scenarioRid: cancelledRid });
  await assert.rejects(readLinks(tokenPage.nextPageToken), { statusCode: 400, errorName: 'InvalidPageToken' });
  assert.deepEqual((await readLinks()).data, []);
  assert.deepEqual(await cancelled.getEditedEntityTypes(), { objectTypes: [], linkTypes: [] });
  const firstLinkPage = await grouped.getEditedLinks(parent, 'children', { pageSize: 1 });
  assert.deepEqual(firstLinkPage.data, [firstLink]);
  assert.ok(firstLinkPage.nextPageToken);
  const deniedView = withScenario(client(writeOnly), grouped.getScenarioReference());
  await assert.rejects(deniedView.getEditedLinks(parent, 'children', { pageSize: 1, pageToken: firstLinkPage.nextPageToken }),
    { statusCode: 403, errorName: 'PermissionDenied' });
  await assert.rejects(source.getEditedLinks(parent, 'children', { pageSize: 1, pageToken: firstLinkPage.nextPageToken }),
    { statusCode: 400, errorName: 'InvalidPageToken' });
  assert.deepEqual((await grouped.getEditedLinks(parent, 'children', { pageSize: 1, pageToken: firstLinkPage.nextPageToken })).data,
    [{ ...firstLink, target: { $apiName: 'Child', $primaryKey: 'c2' } }]);
  const wireLinks = await OntologyScenarios.listScenarioEditedLinks(platform, ontology, grouped.getScenarioReference(), 'Parent', 'children');
  assert.deepEqual(wireLinks.data, [{
    sourceObject: { __apiName: 'Parent', __primaryKey: 1 },
    linkedObjects: ['c1', 'c2'].map(id => ({ targetObject: { __apiName: 'Child', __primaryKey: id }, linkType: 'children' })),
  }]);
  await grouped(drop).applyAction({ parent: 1, child: 'c2' });
  await assert.rejects(grouped.getEditedLinks(parent, 'children', { pageSize: 1, pageToken: firstLinkPage.nextPageToken }),
    { statusCode: 400, errorName: 'InvalidPageToken' });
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

test('large link delta across published CARs keeps the other subscription live', { timeout: 30000 },
  t => publicationRefresh(t, 'link'));

test('large object delta across published CARs keeps the other subscription live', { timeout: 30000 },
  t => publicationRefresh(t, 'object'));

type PublicationSnapshot = ReturnType<typeof buildOntologySnapshot>;

async function publicationFixture(t: import('node:test').TestContext, ontology: string,
  initial: PublicationSnapshot, replacement: PublicationSnapshot, removal: PublicationSnapshot) {
  const b2 = fakeB2();
  for (const car of [initial, replacement, removal]) {
    for (const [cid, bytes] of car.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  }
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (client: string, scope: string) => new SignJWT({ scope, client_id: client })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'refresh' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(client).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const read = await issue('reader', 'api:ontologies-read');
  const publish = await issue('publisher', 'api:ontologies-read api:ontologies-write');
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: ontology, FOUNDRY_SNAPSHOT_CID: initial.basisCid,
    FOUNDRY_ADDITIONAL_SNAPSHOT_CIDS: [replacement.basisCid, removal.basisCid].join(','),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'refresh' }] }),
    FOUNDRY_PUBLICATIONS_ENABLED: 'true', FOUNDRY_PUBLICATION_CLIENT_ID: 'publisher',
    FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
  }, b2);
  t.after(() => mf.dispose());
  let expectedRevision: string | null = null;
  const put = async (basisCid: string) => {
    const response = await mf.dispatchFetch('https://yataverse.com/api/v2/ontologies/' + ontology + '/publications/main', {
      method: 'PUT', headers: { authorization: 'Bearer ' + publish, 'content-type': 'application/json' },
      body: JSON.stringify({ basisCid, expectedRevision }),
    });
    assert.equal(response.status, 200);
    expectedRevision = (await response.json() as { revision: string }).revision;
  };
  const origin = (await mf.ready).origin;
  return { origin, read, put };
}

for (const format of ['esm', 'cjs']) {
  test('native ' + format + ' SDK starts object and link subscriptions together across CAR changes', { timeout: 20000 }, async t => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const output = join(root, '.agent-output');
    await mkdir(output, { recursive: true });
    const dir = await mkdtemp(join(output, 'native-subscriptions-'));
    t.after(() => rm(dir, { force: true, recursive: true }));
    const entry = join(dir, format === 'esm' ? 'client.js' : 'client.cjs');
    const { stdout } = await promisify(execFile)(process.execPath,
      ['scripts/osdk/build-native-subscriptions.mts', format], { cwd: root, maxBuffer: 4 * 1024 * 1024 });
    await writeFile(entry, stdout);
    const sdk: Pick<typeof import('@osdk/client'), 'createClient'> = await import(pathToFileURL(entry).href);
    const ontology = 'ri.ontology.main.ontology.6d7d579f-17d2-4dbb-b00b-856adc9d0be3';
    const snapshot = (prefix: string, basisCid?: string) => buildOntologySnapshot({
      id: 'native-subscriptions', basisCid,
      objectTypes: [
        { id: 'ProbeParent', key: ['parentId'], attributes: { parentId: 'string' } },
        { id: 'ProbeItem', key: ['itemId'], attributes: { itemId: 'string' } },
      ],
      connectors: [{ id: 'parents', objectType: 'ProbeParent' }, { id: 'items', objectType: 'ProbeItem' }],
      facts: ['p', 'q'].flatMap(id => [
        { connectorId: 'parents', parentId: id }, { connectorId: 'items', itemId: prefix + id },
      ]),
      relations: [{
        sourceObjectType: 'ProbeParent', targetObjectType: 'ProbeItem',
        sourceRelationApiName: 'items', targetRelationApiName: 'parent',
        links: ['p', 'q'].map(source => ({ source, target: prefix + source })),
      }],
    });
    const a = snapshot('a');
    const b = snapshot('b', a.basisCid);
    const c = snapshot('c', b.basisCid);
    const { origin, read, put } = await publicationFixture(t, ontology, a, b, c);
    const client = sdk.createClient(origin, ontology, async () => read);
    const parent = { type: 'object', apiName: 'ProbeParent' } as const;
    // Register all four before waiting for any acknowledgements.
    const p = watchItem(t, client, 'bp');
    const q = watchItem(t, client, 'bq');
    const left = watchLinks(client, parent, ['p'], 'items', 'ADDED', 'bp');
    const right = watchLinks(client, parent, ['q'], 'items', 'ADDED', 'cq');
    try {
      await Promise.all([p.wait(1), q.wait(1), left.ready, right.ready]);
      await put(b.basisCid);
      await Promise.all([p.wait(2), q.wait(2), left.done]);
      await Promise.all([p.subscription.unsubscribe(), left.subscription.unsubscribe()]);
      await put(c.basisCid);
      await Promise.all([q.wait(3), right.done]);
      assert.deepEqual(p.log, [['ready'], ['ADDED_OR_UPDATED', 'bp']]);
      assert.deepEqual(q.log, [['ready'], ['ADDED_OR_UPDATED', 'bq'], ['REMOVED', 'bq']]);
      assert.deepEqual(left.events, [['REMOVED', 'p', 'ap'], ['ADDED', 'p', 'bp']]);
      assert.deepEqual(right.events, [
        ['REMOVED', 'q', 'aq'], ['ADDED', 'q', 'bq'], ['REMOVED', 'q', 'bq'], ['ADDED', 'q', 'cq'],
      ]);
    } finally {
      // Release object watches before the Worker shuts down, so the SDK
      // does not reconnect to a disposed server during test cleanup.
      await Promise.all([p, q, left, right].map(watch => watch.subscription.unsubscribe()));
    }
  });
}

async function publicationRefresh(t: import('node:test').TestContext, kind: 'link' | 'object') {
  const ontology = 'ri.ontology.main.ontology.2409efb4-57fd-458e-84ed-b570a4173236';
  const snapshot = (phase: 'initial' | 'replace' | 'remove', basisCid?: string) => {
    const makeIds = kind === 'object' ? objectIds : childIds;
    const ids = phase === 'initial' ? makeIds('old') : makeIds('new').slice(phase === 'remove' ? 1 : 0);
    const parents = kind === 'link' ? [largeParent, 'q'] : phase === 'initial' ? ['p'] : ['p', 'q'];
    const items = kind === 'link' ? [...ids, 'peer'] : ids;
    const peer = phase === 'initial' ? [] : [{ source: 'q', target: 'peer' }];
    return buildOntologySnapshot({
      id: kind + '-refresh', basisCid,
      objectTypes: [
        { id: 'ProbeParent', name: 'ProbeParent', key: ['parentId'], attributes: { parentId: 'string' } },
        { id: 'ProbeItem', name: 'ProbeItem', key: ['itemId'], attributes: { itemId: 'string' } },
      ],
      connectors: [{ id: 'parents', objectType: 'ProbeParent' }, { id: 'items', objectType: 'ProbeItem' }],
      facts: [
        ...parents.map(parentId => ({ connectorId: 'parents', parentId })),
        ...items.map(itemId => ({ connectorId: 'items', itemId })),
      ],
      relations: kind === 'object' ? [] : [{
        sourceObjectType: 'ProbeParent', targetObjectType: 'ProbeItem',
        sourceRelationApiName: 'items', targetRelationApiName: 'parent',
        links: [...ids.map(target => ({ source: largeParent, target })), ...peer],
      }],
    });
  };
  const initial = snapshot('initial');
  const replacement = snapshot('replace', initial.basisCid);
  const removal = snapshot('remove', replacement.basisCid);
  const { origin, read, put } = await publicationFixture(t, ontology, initial, replacement, removal);
  const endpoint = kind === 'object' ? 'streamSubscriptions' : 'linkTypeSubscriptions';
  const verify = kind === 'object' ? assertObjectRefresh : assertLinkRefresh;
  const socket = new WebSocket(origin.replace(/^http/, 'ws') +
    '/api/v2/ontologySubscriptions/ontologies/' + ontology + '/' + endpoint, ['Bearer-' + read]);
  t.after(() => socket.terminate());
  const client = createClient(origin, ontology, async () => read);
  if (kind === 'link') {
    await verify(client, socket, () => put(replacement.basisCid), () => put(removal.basisCid));
    return;
  }
  const concurrent = createObjectClient(origin, ontology, async () => read);
  const oldKey = objectIds('old')[0];
  const newKey = objectIds('new')[0];
  const oldItem = watchItem(t, concurrent, oldKey);
  const newItem = watchItem(t, concurrent, newKey);
  const ready = Promise.all([oldItem.wait(1), newItem.wait(1)]);
  await verify(client, socket, async () => {
    assert.deepEqual(await ready, [[['ready']], [['ready']]]);
    await put(replacement.basisCid);
  }, async () => {
    assert.deepEqual(await oldItem.wait(2), [['ready'], ['REMOVED', oldKey]]);
    assert.deepEqual(await newItem.wait(2), [['ready'], ['ADDED_OR_UPDATED', newKey]]);
    await put(removal.basisCid);
  });
  assert.deepEqual(await newItem.wait(3), [['ready'], ['ADDED_OR_UPDATED', newKey], ['REMOVED', newKey]]);
  assert.equal(oldItem.log.length, 2);
}

test('64 distinct object and link subscriptions preserve IDs across reordering and slot reuse', { timeout: 15000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.12f62109-7717-4a30-80b1-13a7bc0ff66f';
  const snapshot = buildOntologySnapshot({
    id: 'subscription-capacity',
    objectTypes: [
      { id: 'Parent', key: ['id'], attributes: { id: 'string' } },
      { id: 'Child', key: ['id'], attributes: { id: 'string', label: 'string' } },
    ],
    connectors: [{ id: 'parents', objectType: 'Parent' }, { id: 'children', objectType: 'Child' }],
    facts: [{ connectorId: 'parents', id: 'a' }, { connectorId: 'parents', id: 'b' },
      { connectorId: 'children', id: 'c', label: 'test' }],
    relations: [{ sourceObjectType: 'Parent', targetObjectType: 'Child', sourceRelationApiName: 'children',
      targetRelationApiName: 'parents', links: [{ source: 'a', target: 'c' }] }],
  });
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = await new SignJWT({ scope: 'api:ontologies-read' })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'capacity' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject('capacity-reader').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const { mf } = await start({
    FOUNDRY_SNAPSHOT_CID: snapshot.basisCid, FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'capacity' }] }),
  }, b2);
  t.after(() => mf.dispose());
  for (const stream of ['streamSubscriptions', 'linkTypeSubscriptions']) {
    const wire = await watchWire((await mf.ready).origin, ontology, token, stream);
    const request = (id: string) => stream === 'streamSubscriptions'
      ? { objectSet: { type: 'filter', objectSet: { type: 'base', objectType: 'Child' },
        where: { type: 'eq', field: 'id', value: id } }, propertySet: ['label'] }
      : { selectedObjects: [{ objectType: 'Parent', primaryKey: { id } }], linkTypes: ['children'] };
    const full = Array.from({ length: 16 }, (_, i) => request('a' + i));
    const more = Array.from({ length: 16 }, (_, i) => request('b' + i));
    try {
      // Official Object subscriptions grow by one entry per send. Link
      // subscriptions can send the final list repeatedly within one turn.
      wire.send('first', full.slice(0, 1));
      const first = await wire.next();
      for (let i = 2; i <= 32; i++) {
        const length = stream === 'streamSubscriptions' ? i : 32;
        wire.send('burst-' + i, [...full, ...more].slice(0, length));
      }
      let prior = first.responses;
      for (let i = 2; i <= 32; i++) {
        const ack = await wire.next();
        assert.equal(ack.type, 'subscribeResponses');
        assert.equal(ack.id, 'burst-' + i);
        assert.deepEqual(ack.responses.slice(0, prior.length), prior);
        assert.equal(ack.responses.length, stream === 'streamSubscriptions' ? i : 32);
        assert.ok(ack.responses.every((r: any) => r.type === 'success'));
        prior = ack.responses;
      }
      assert.equal(new Set(prior.map((r: any) => r.id)).size, 32);
      // Remove one listener per frame, from the end or the middle.
      // Each acknowledgement precedes its own closure notification.
      const pending = [...full, ...more];
      const responses = prior.slice();
      const removed: string[] = [];
      for (let i = 0; i < 16; i++) {
        const position = stream === 'streamSubscriptions' ? pending.length - 1 : 16;
        pending.splice(position, 1);
        wire.send('release-' + i, pending);
        removed.push(responses.splice(position, 1)[0].id);
      }
      let active = prior.slice();
      for (const [i, id] of removed.entries()) {
        active = active.filter((r: any) => r.id !== id);
        assert.deepEqual(await wire.next(), {
          type: 'subscribeResponses', id: 'release-' + i, responses: active,
        });
        assert.deepEqual(await wire.next(), {
          type: 'subscriptionClosed', id, cause: { type: 'reason', reason: 'USER_CLOSED' },
        });
      }
      assert.deepEqual(responses, prior.slice(0, 16));
      assert.equal(responses.length, 16);
      assert.ok(responses.every((r: any) => r.type === 'success'));
      assert.equal(new Set(responses.map((r: any) => r.id)).size, 16);
      // Every query has two listeners, each addressed by a separate wire
      // ID. Releasing the duplicates keeps the first set of IDs active.
      wire.send('aliases', [...full, ...full]);
      const { responses: aliases } = await wire.next();
      assert.deepEqual(aliases.slice(0, 16), responses);
      assert.ok(aliases.every((r: any) => r.type === 'success'));
      assert.equal(new Set(aliases.map((r: any) => r.id)).size, 32);
      wire.send('prepend', [...more, ...full]);
      const { responses: distinct } = await wire.next();
      assert.deepEqual(distinct.slice(16), responses);
      assert.ok(distinct.every((r: any) => r.type === 'success'));
      assert.equal(new Set(distinct.map((r: any) => r.id)).size, 32);
      wire.send('replace', [more[0], ...full.slice(1), ...more.slice(1)]);
      const { responses: replaced } = await wire.next();
      assert.deepEqual(replaced, [distinct[0], ...responses.slice(1), ...distinct.slice(1, 16)]);
      assert.deepEqual(await wire.next(), {
        type: 'subscriptionClosed', id: responses[0].id, cause: { type: 'reason', reason: 'USER_CLOSED' },
      });
      wire.send('replay', [...full.slice(1), ...more, full[0]]);
      const { responses: replay } = await wire.next();
      assert.deepEqual(replay.slice(0, 31), [...responses.slice(1), ...distinct.slice(0, 16)]);
      assert.equal(replay[31].type, 'success');
      assert.ok(distinct.every((r: any) => r.id !== replay[31].id));
      const excess = { type: 'error', errors: [{ error: 'SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED', args: [] }] };
      const current = [...full.slice(1), ...more, full[0], ...Array.from({ length: 32 }, (_, i) => request('c' + i))];
      wire.send('extend', current);
      const { responses: extended } = await wire.next();
      assert.deepEqual(extended.slice(0, 32), replay);
      assert.ok(extended.every((r: any) => r.type === 'success'));
      assert.equal(new Set(extended.map((r: any) => r.id)).size, 64);
      wire.send('overflow', [request('b'), ...current, full[0]]);
      assert.deepEqual(await wire.next(), {
        type: 'subscribeResponses', id: 'overflow', responses: [excess, ...extended, excess],
      });
      // Release exactly one ID. The first new entry gets its slot, even
      // though the second one aliases an existing watch.
      wire.send('reuse', [request('b'), ...current.slice(1), full[0]]);
      const { responses: reuse } = await wire.next();
      assert.equal(reuse[0].type, 'success');
      assert.ok(extended.every((r: any) => r.id !== reuse[0].id));
      assert.deepEqual(reuse.slice(1), [...extended.slice(1), excess]);
      assert.deepEqual(await wire.next(), {
        type: 'subscriptionClosed', id: extended[0].id, cause: { type: 'reason', reason: 'USER_CLOSED' },
      });
      wire.send('retry', [request('b'), ...current.slice(1)]);
      assert.deepEqual(await wire.next(), {
        type: 'subscribeResponses', id: 'retry', responses: reuse.slice(0, 64),
      });
      const closed = once(wire.socket, 'close');
      wire.send('oversized', [request('x'.repeat(32 * 1024))]);
      assert.equal((await closed)[0], 1009);
    } finally {
      wire.socket.close();
    }
  }
});

test('authorized CAR publication updates live SDK subscriptions and preserves delivery after recovery', { timeout: 18000 }, async (t) => {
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
    branches: { lab: { rid: 'ri.branch..branch.lab',
      ...(parentBasisCid
        ? { modifies: [{ objectType: 'Child', primaryKey: id, properties: { label: 'changed on lab' } }] }
        : { deletes: [{ objectType: 'Child', primaryKey: id }] }),
    } },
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
  const sdk = (token: string, base = 'https://yataverse.com', branch?: string) =>
    createClient(base, ontology, async () => token, { UNSTABLE_DO_NOT_USE_BRANCH: branch }, fetcher);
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
  for (const readPage of [getObjects, getLinks]) {
    await assert.rejects(readPage({ ...getOptions, pageToken: '' }), { statusCode: 400, errorName: 'InvalidPageToken' });
    await assert.rejects(readPage({ ...getOptions, pageSize: '1e0' }), { statusCode: 400, errorName: 'InvalidPageSize' });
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
  for (const options of [liveSetOptions[0], pinnedSetOptions[0]]) {
    for (const pageToken of ['', null, [options.pageToken], options.pageToken!.replace('y1.1.', 'y1.01.')]) {
      await assert.rejects(load[0]({ ...options, pageToken }), { statusCode: 400, errorName: 'InvalidPageToken' });
    }
    for (const pageSize of ['1', true, [1], null]) {
      await assert.rejects(load[0]({ ...options, pageSize }), { statusCode: 400, errorName: 'InvalidPageSize' });
    }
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
  function watchChild() {
    const ready = Promise.withResolvers<void>();
    const changed = Promise.withResolvers<void>();
    const events: Array<[string, unknown]> = [];
    let open = false;
    const subscription = listeners(child).subscribe({
      onSuccessfulSubscription() { open = true; ready.resolve(); },
      onChange(event) { if (events.push([event.state, event.object.$primaryKey]) === 2) changed.resolve(); },
      onError(error) { (open ? changed : ready).reject(error); },
    });
    return { subscription, events, ready: ready.promise, changed: changed.promise };
  }
  const firstChild = watchChild();
  const objects = firstChild.events;
  const linkReady = Promise.withResolvers<void>();
  const linkChanged = Promise.withResolvers<void>();
  const links: Array<[string, unknown]> = [];
  let linkOpen = false;
  const linkWatch = listeners(__EXPERIMENTAL__NOT_SUPPORTED_YET__linkSubscriptions).subscribeToLinks(parent, {
    links: ['children'], objects: ['p'], listener: {
      onSuccessfulSubscription() { linkOpen = true; linkReady.resolve(); },
      onChange(event) { if (links.push([event.state, event.target.$primaryKey]) === 2) linkChanged.resolve(); },
      onError({ error }) { (linkOpen ? linkChanged : linkReady).reject(error); },
    },
  });
  // The SDK supplies branch on object requests. Link requests need an explicit wire selector.
  const branch = 'ri.branch..branch.lab';
  const branchClient = sdk(read, (await mf.ready).origin, branch);
  const branchReady = Promise.withResolvers<void>();
  const branchChanged = Promise.withResolvers<void>();
  const branchEvents: unknown[] = [];
  let branchOpen = false;
  const branchWatch = branchClient(child).subscribe({
    onSuccessfulSubscription() { branchOpen = true; branchReady.resolve(); },
    onChange(event) {
      branchEvents.push([event.state, event.object.$primaryKey, Reflect.get(event.object, 'label')]);
      branchChanged.resolve();
    },
    onError(error) { (branchOpen ? branchChanged : branchReady).reject(error); },
  });
  const adapted = createClient(...branchClientArgs((await mf.ready).origin, ontology, async () => read,
    { UNSTABLE_DO_NOT_USE_BRANCH: branch }, fetcher as unknown as typeof fetch));
  const labWatch = watchLinks(adapted, parent, ['p'], 'children', 'ADDED', 'new');
  const branchLinks = await watchWire((await mf.ready).origin, ontology, read, 'linkTypeSubscriptions', { branch });
  let publication;
  let alias: typeof firstChild | undefined;
  try {
    branchLinks.send('conflict', [{ branch: 'main', linkTypes: ['children'], selectedObjects: [{ objectType: 'Parent', primaryKey: { id: 'p' } }] }]);
    assert.deepEqual((await branchLinks.next()).responses[0].errors, [{ error: 'InvalidScenarioSubscription', args: [] }]);
    const linkRequest = { linkTypes: ['children'], selectedObjects: [{ objectType: 'Parent', primaryKey: { id: 'p' } }] };
    branchLinks.send('lab', [linkRequest, linkRequest]);
    const [ack, other] = (await branchLinks.next()).responses;
    assert.equal(ack.type, 'success');
    assert.equal(other.type, 'success');
    assert.notEqual(other.id, ack.id);
    await Promise.all([firstChild.ready, linkReady.promise, branchReady.promise, labWatch.ready]);
    alias = watchChild();
    await alias.ready;
    // Unsupported registrations must leave both ordinary listeners and
    // the separate link stream live during the following publication.
    const source: ObjectTypeDefinition = parent;
    const pivot = listeners(source).pivotTo('children');
    await assertUnsupportedSubscription(pivot);
    await assertUnsupportedSubscription(listeners(child).intersect(pivot.where({ label: 'old' })));
    const children = (await listeners(source).fetchOne('p')).$link.children;
    assert.ok('subscribe' in children);
    await assertUnsupportedSubscription(children);
    const creator = sdk(write, (await mf.ready).origin);
    const rid = await createAndFetchTempObjectSetRid(creator, creator(source).pivotTo('children'));
    const restored = hydrateObjectSetFromRid(creator, child, rid);
    assert.deepEqual((await restored.fetchPage()).data.map(row => row.$primaryKey).sort(), ['common', 'old']);
    await assertUnsupportedSubscription(restored);
    const attempts = await Promise.all([put(replacement.basisCid, null), put(replacement.basisCid, null)]);
    assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
    publication = await attempts.find(r => r.ok)!.json();
    await Promise.all([firstChild.changed, alias.changed, linkChanged.promise]);
    await Promise.all([branchChanged.promise, labWatch.done]);
    assert.deepEqual(labWatch.events, [['ADDED', 'p', 'new']]);
    const update = await branchLinks.next();
    assert.equal(update.id, ack.id);
    assert.deepEqual(await branchLinks.next(), { ...update, id: other.id });
    assert.deepEqual(update.updates.map(edge => [edge.state, edge.linkedSide.primaryKey.id]), [['ADDED', 'new']]);
    assert.deepEqual(branchEvents, [['ADDED_OR_UPDATED', 'new', 'changed on lab']]);
    assert.deepEqual(objects, [['REMOVED', 'old'], ['ADDED_OR_UPDATED', 'new']]);
    assert.deepEqual(links, [['REMOVED', 'old'], ['ADDED', 'new']]);
    assert.deepEqual(await put(replacement.basisCid, publication.revision).then(r => r.json()), publication);
    assert.equal(publication.basisCid, replacement.basisCid);
    assert.equal(objects.length, 2);
    assert.deepEqual(alias.events, objects);
    assert.equal(links.length, 2);
  } finally {
    branchLinks.socket.terminate();
    await alias?.subscription.unsubscribe();
    await labWatch.subscription.unsubscribe();
    await branchWatch.unsubscribe();
    await firstChild.subscription.unsubscribe();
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
  const revisions = await ayatoriScenarioRevisions(b2);
  const coordinator = revisions.getByName(`main:${ontology}`);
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
  const originAfterRecovery = (await mf.ready).origin;
  const writer = createPlatformClient(originAfterRecovery, async () => write);
  await assertSubscriptionReplay(sdk(read, originAfterRecovery), child, 'id', async (object, ...labels) => {
    await Actions.applyBatch(writer, ontology, edit.apiName, {
      requests: labels.map(label => ({ parameters: { object, label } })),
    });
  });
  await assertRidSubscription(sdk(write, originAfterRecovery), originAfterRecovery, ontology, write, child, async label => {
    await Actions.applyBatch(writer, ontology, edit.apiName, { requests: [{ parameters: { object: 'common', label } }] });
  });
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
  const sdk = (credential: string | (() => string)) => createClient(base, ontology,
    async () => typeof credential === 'string' ? credential : credential(), undefined, (input, init) => {
      requests.push(new URL(input instanceof Request ? input.url : input).pathname);
      return mf.dispatchFetch(input, init);
    });
  const denied = { statusCode: 403, errorName: 'PermissionDenied' };
  const puts = b2.calls.put;
  const uploadAction = sdk(reader)(add) as { applyAction(args: { id: string; document: AttachmentUpload }): Promise<unknown> };
  await assert.rejects(uploadAction.applyAction({
    id: 'blocked', document: createAttachmentUpload(new Blob([bytes]), 'blocked.bin'),
  }), denied);
  assert.ok(requests.includes(attachments + 'upload'));
  assert.ok(!requests.includes(action + '/apply'));
  assert.equal(b2.calls.put, puts);
  requests.length = 0;

  const large = new Uint8Array(8 * 1024 * 1024 + 33);
  large.set(bytes);
  large.set(bytes, large.length - bytes.length);
  await sdk(writer)(add).applyAction({
    id: 'uploaded', document: createAttachmentUpload(new Blob([large], { type: 'application/pdf' }), '報告.pdf'),
    files: [createAttachmentUpload(new Blob([]), 'empty.bin')],
  });
  assert.deepEqual(requests.filter(path => path === attachments + 'upload' || path === action + '/apply').sort(),
    [attachments + 'upload', attachments + 'upload', action + '/apply'].sort());
  let grant = writer;
  const { document: attachment } = await sdk(() => grant)(item).fetchOne('uploaded') as unknown as { document: Attachment };
  grant = writerUpload;
  await assert.rejects(attachment.fetchMetadata(), denied);
  await assert.rejects(attachment.fetchContents(), denied);
  grant = writer;
  assert.equal((await attachment.fetchMetadata()).filename, '報告.pdf');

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
  const assignedClient = (credential: string) => createPlatformClient(base, async () => credential, undefined,
    (input, init) => mf.dispatchFetch(input, init));
  const assigned = await checkAssignedUploads(assignedClient(writer));
  const assignedPath = attachments + 'upload/' + assigned.rid + '?filename=attempt.bin';
  await assert.rejects(assignFile(assignedClient(reader), assigned.rid, bytes, 'denied.bin'), { statusCode: 403 });
  await assert.rejects(assignFile(assignedClient(writer), pendingRid, bytes, 'duplicate.bin'),
    { statusCode: 404, errorName: 'AttachmentRidAlreadyExists' });
  for (const method of ['POST', 'OPTIONS']) {
    assert.equal((await raw(assignedPath, writer, {
      method, headers: { origin: 'http://localhost:3000', 'access-control-request-method': 'POST' },
    })).status, 403);
  }
  assert.equal((await raw(attachments + assigned.rid, reader)).status, 404);
  assert.equal((await raw(attachments + assigned.rid, scenarioWriter)).status, 404);
  const invalidGrant = await rawAction(action + '/apply?scenarioRid=' + (await createScenario(sdk(scenarioWriter))).getScenarioReference(),
    { parameters: { id: 'foreign-assigned', document: assigned.rid } }, scenarioWriter);
  assert.equal((await invalidGrant.json()).validation.result, 'INVALID');
  const attach = await rawAction(action + '/apply', { parameters: { id: 'assigned', document: assigned.rid } });
  assert.equal(attach.status, 200);
  await checkAssignedFile(assignedClient(reader), assigned.rid, assigned.bytes, assigned.filename);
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
  await checkAssignedFile(assignedClient(reader), assigned.rid, assigned.bytes, assigned.filename);
  await assert.rejects(assignFile(assignedClient(writer), assigned.rid, bytes, 'after-restart.bin'),
    { statusCode: 404, errorName: 'AttachmentRidAlreadyExists' });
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
  for (const record of [primary, unreferenced]) {
    await assert.rejects(assignFile(createPlatformClient(host, async () => write, undefined, dispatch),
      record.rid, Uint8Array.of(0), 'overwrite.bin'), { statusCode: 404, errorName: 'AttachmentRidAlreadyExists' });
  }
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
    } : {
      mediaType: 'application/octet-stream', path: name + '.bin', bytes: Uint8Array.of(0, 255, i),
      mediaSetViewRids: ['ri.mio.main.view.alias', mediaSetViewRid], viewRid: mediaSetViewRid,
      logicalTimestamp: '9007199254740993', originallyUploadedFileMimeType: 'image/png',
      attribution: { creatorId: 'fixture-uploader', creationTimestamp: '2026-12-10T00:00:00Z' },
    }),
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
    ...input, mediaItems: [{
      ...main, viewRid: 'ri.mio.main.view.elsewhere', mediaSetViewRids: ['ri.mio.main.view.elsewhere'],
    }, lab],
  }), { code: 'invalid-media-reference' });
  assert.throws(() => buildOntologySnapshot({
    ...input, mediaItems: [{ ...main, viewRid: 'ri.mio.main.view.elsewhere' }, lab],
  }), { code: 'invalid-media-view' });
  assert.throws(() => buildOntologySnapshot({
    ...input, mediaItems: [{ ...main, logicalTimestamp: -1 }, lab],
  }), { code: 'invalid-media-logical-timestamp' });
  assert.throws(() => buildOntologySnapshot({
    ...input, mediaItems: [{ ...main, logicalTimestamp: '9223372036854775808' }, lab],
  }), { code: 'invalid-media-logical-timestamp' });
  assert.throws(() => buildOntologySnapshot({
    ...input, mediaItems: [{ ...main, originallyUploadedFileMimeType: 'not-a-mime-type' }, lab],
  }), { code: 'invalid-media-original-type' });
  assert.throws(() => buildOntologySnapshot({
    ...input, mediaItems: [{ ...main, attribution: { creatorId: 'fixture-uploader' } }, lab],
  }), { code: 'invalid-media-attribution' });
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
  const sdk = (token: string | (() => string), branch?: string) => createClient(host, ontology,
    async () => typeof token === 'string' ? token : token(), { UNSTABLE_DO_NOT_USE_BRANCH: branch }, dispatch);
  const get = (path: string, token: string, headers = {}) => dispatch(host + path, {
    headers: { authorization: 'Bearer ' + token, ...headers },
  });
  // A property and its underlying Media Set item use different read scopes.
  let grant = both;
  const rotating = sdk(() => grant);
  const { media } = await rotating(type).fetchOne(key) as unknown as { media: Media };
  const byReference = createMediaFromReference(rotating, media.getMediaReference());
  const forbidden = { statusCode: 403, errorName: 'PermissionDenied' };
  grant = read;
  await assert.rejects(byReference.fetchMetadata(), forbidden);
  await assert.rejects(byReference.fetchContents(), forbidden);
  assert.ok(media.fetchFullMetadata);
  await assert.rejects(media.fetchFullMetadata(), forbidden);
  assert.equal((await media.fetchMetadata()).path, main.path);
  grant = sets;
  await assert.rejects(media.fetchContents(), forbidden);
  await assert.rejects(media.fetchMetadata(), forbidden);
  assert.deepEqual(new Uint8Array(await (await byReference.fetchContents()).arrayBuffer()), main.bytes);
  grant = both;
  assert.deepEqual(new Uint8Array(await (await media.fetchContents()).arrayBuffer()), main.bytes);

  const report = await sdk(both)(type).fetchOne(key);
  assert.deepEqual(report.media.getMediaReference(), reference(main));
  const directMedia = createMediaFromReference(sdk(sets), report.media.getMediaReference());
  assert.deepEqual(await directMedia.fetchMetadata(), { path: main.path, mediaType: main.mediaType, sizeBytes: 3 });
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
  assert.deepEqual(await get(item, sets).then(r => r.json()), {
    viewRid: mediaSetViewRid, path: main.path, logicalTimestamp: main.logicalTimestamp,
    attribution: main.attribution, originallyUploadedFileMimeType: main.originallyUploadedFileMimeType,
    mimeType: main.mediaType, sizeBytes: main.bytes.length, sizeBytesLong: String(main.bytes.length),
  });
  assert.equal((await get(item + '/original', sets)).status, 404);
  const old = await get(item.replace(main.mediaItemRid, lab.mediaItemRid), sets);
  assert.equal(old.status, 200);
  assert.deepEqual(await old.json(), {
    viewRid: mediaSetViewRid, path: lab.path, mimeType: lab.mediaType,
    sizeBytes: lab.bytes.length, sizeBytesLong: String(lab.bytes.length),
  });
  assert.equal((await get(item, read)).status, 403);
  assert.equal((await dispatch(host + item)).status, 401);
  assert.equal((await get(item.replace(mediaSetRid, 'ri.mio.main.media-set.unknown'), sets)).status, 404);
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
  for (const [path, token] of [[propertyContent, read], [item + '/metadata', sets], [item, sets]]) {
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

test('official SDK reads and streams time series across approved Worker CAR publications', { timeout: 20000 }, async (t) => {
  const ontology = 'ri.ontology.main.ontology.4355861a-8d09-4878-9292-8c32fdb4f552';
  const type = { type: 'object', apiName: 'Instrument' } as const;
  const id = 'station/42';
  const day = 86_400_000;
  const baseNow = Date.now();
  const stamp = (offset: number) => new Date(baseNow + offset).toISOString();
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
    { id: 'history', kind: 'geo', integrationRid, points: observations },
    { id: 'mixed', kind: 'sensor', points: samples },
  ];
  const input = {
    id: 'time-series-workerd',
    objectTypes: [{ id: type.apiName, key: ['id'], attributes: {
      id: 'string', temperature: 'numericTimeseries', status: 'stringTimeseries', sensor: 'sensorTimeseries',
      history: 'geotimeSeriesReference', track: 'geotimeSeriesReference', idleTrack: 'geotimeSeriesReference', mixed: 'sensorTimeseries',
    } }],
    connectors: [{ id: 'stations', objectType: type.apiName }],
    facts: [{ connectorId: 'stations', id, temperature: 'main', status: 'categories', sensor: 'empty',
      history: { ...track, geotimeSeriesId: 'history' }, track, idleTrack: { ...track, geotimeSeriesId: 'inactive-track' }, mixed: 'mixed' }],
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

  const latest = { time: stamp(day).replace('Z', '123456Z'), value: { type: 'Point', coordinates: [139.8, 35.7, 23] } };
  const updated = { time: points[0].time, value: 777 };
  const revision = (value: number) => buildOntologySnapshot({ ...input, basisCid: snapshot.basisCid, timeSeries: [
    { ...records[0], points: [{ ...updated, value }] },
    ...records.slice(1).map(series => series.id === 'track' ? { ...series, points: [...positions, latest] } : series),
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
  const sdk = (branch?: string, base = host) => createClient(base, ontology, async () => read,
    { UNSTABLE_DO_NOT_USE_BRANCH: branch }, fetcher);
  type Station = {
    temperature: TimeSeriesProperty<number>; status: TimeSeriesProperty<string>;
    sensor: TimeSeriesProperty<string | number>; mixed: TimeSeriesProperty<string | number>;
    track: GeotimeSeriesProperty<{ type: 'Point'; coordinates: number[] }>;
    idleTrack: GeotimeSeriesProperty<{ type: 'Point'; coordinates: number[] }>;
  };
  const geoClient = (credential: string) => createPlatformClient(host, async () => credential, undefined, fetcher);
  const geoNext = await checkGeotemporal(geoClient(read), ontology);
  const loadGeo = (credential: string) => loadGeotemporalSeriesEntries(geoClient(credential), ontology, type.apiName,
    id, 'history', geoNext, { preview: true });
  await assert.rejects(loadGeo(noRead), { statusCode: 403 });
  await assert.rejects(loadGeo(await issue('api:ontologies-read', 'another-reader')),
    { statusCode: 400, errorName: 'InvalidPageToken' });
  const station = await sdk()(type).fetchOne(id) as unknown as Station;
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
  const branch = await sdk('lab')(type).fetchOne(id) as unknown as Station;
  assert.deepEqual(await branch.track.getAllValues(), []);
  let seriesToken = read;
  const lab = createClient(...branchClientArgs(host, ontology, async () => seriesToken,
    { UNSTABLE_DO_NOT_USE_BRANCH: 'lab' }, fetcher as unknown as typeof fetch));
  const labStation = await lab(type).fetchOne(id) as unknown as Station;
  assert.deepEqual(await Promise.all([
    station.temperature.getLastPoint(), labStation.temperature.getFirstPoint(),
    labStation.temperature.getLastPoint(), labStation.temperature.getAllPoints(),
    station.temperature.getAllPoints(), labStation.track.getAllValues(),
  ]), [points.at(-1), records[1].points[0], records[1].points[0], records[1].points, points, []]);
  seriesToken = noRead;
  const scopeDenied = { statusCode: 403, errorName: 'PermissionDenied' };
  await assert.rejects(labStation.temperature.getFirstPoint(), scopeDenied);
  await assert.rejects(labStation.temperature.getLastPoint(), scopeDenied);
  await assert.rejects(labStation.track.getLatestValue(), scopeDenied);
  await assert.rejects(labStation.temperature.getAllPoints(), scopeDenied);
  await assert.rejects(labStation.track.getAllValues(), scopeDenied);
  seriesToken = read;
  assert.deepEqual(await labStation.temperature.getFirstPoint(), records[1].points[0]);
  assert.equal(await labStation.track.getLatestValue(), undefined);
  assert.deepEqual(await labStation.temperature.getAllPoints(), records[1].points);
  assert.deepEqual(await labStation.track.getAllValues(), []);
  assert.deepEqual(await labStation.temperature.getLastPoint(), records[1].points[0]);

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
  const platform = sdk();
  const arrow = async (property: string) => {
    const result = await streamPoints(platform, ontology, type.apiName, id, property, {}, { format: 'ARROW' });
    assert.equal(result.headers.get('content-type'), 'application/vnd.apache.arrow.stream');
    return tableFromIPC(new Uint8Array(await result.arrayBuffer()));
  };
  const strings = await arrow('status');
  assert.deepEqual(Array.from(strings.getChild('value')!), categories.map(point => point.value));
  assert.ok(strings.batches.length > 1);
  const mixed = await arrow('mixed');
  assert.deepEqual(Array.from(mixed.getChild('value')!), [42, 'offline']);
  assert.equal((await arrow('sensor')).numRows, 0);
  assert.equal((await call(path('track', 'streamPoints') + '?format=ARROW', {})).status, 404);
  assert.equal((await call(path('track', 'streamValues') + '?format=ARROW', {})).status, 400);
  assert.equal((await call(path('temperature', 'streamPoints') + '?format=ARROW', {}, noRead)).status, 403);
  assert.equal((await call(path('temperature', 'streamPoints') + '?format=CSV', {})).status, 400);
  assert.equal((await call(path('temperature', 'streamPoints') + '?format=ARROW&format=JSON', {})).status, 400);
  const invalidRange = await call(path('temperature', 'streamPoints'), { range: {
    type: 'absolute', startTime: points[3].time, endTime: points[0].time,
  } });
  assert.equal(invalidRange.status, 400);
  assert.equal((await invalidRange.json()).errorName, 'InvalidRangeQuery');

  const denied = await start({ ...config, READ_DENY_CIDS: snapshot.blockCids.timeSeries }, b2);
  t.after(() => denied.mf.dispose());
  assert.equal((await denied.mf.dispatchFetch(at, { headers: { authorization: `Bearer ${read}` } })).status, 451);
  const blockedGeo = createPlatformClient(host, async () => read, undefined, (input, init) => denied.mf.dispatchFetch(input, init));
  await assert.rejects(loadGeotemporalSeriesEntries(blockedGeo, ontology, type.apiName, id, 'history', geoNext,
    { preview: true }), { statusCode: 451 });
  const publishSnapshot = (basisCid: string) => call(root + '/publications/main', { basisCid, expectedRevision: null }, publish, 'PUT');
  const wire = await watchWire((await mf.ready).origin, ontology, read, 'streamSubscriptions');
  const blocked = await watchWire((await denied.mf.ready).origin, ontology, read, 'streamSubscriptions');
  const request = { objectSet: { type: 'base', objectType: type.apiName }, propertySet: [], referenceSet: ['track'] };
  const ready = Promise.withResolvers<void>();
  const changed = Promise.withResolvers<void>();
  const events: unknown[] = [];
  let active = false;
  const watch = sdk(undefined, (await mf.ready).origin)(type).subscribe({
    onSuccessfulSubscription() { active = true; ready.resolve(); },
    onChange({ state, object }) {
      events.push([state, object.$primaryKey, Reflect.get(object, 'track')?.lastFetchedValue, Reflect.get(object, 'temperature')]);
      changed.resolve();
    },
    onError(error) { (active ? changed : ready).reject(error); },
  });
  try {
    blocked.send('blocked', [request]);
    assert.equal((await blocked.next()).responses[0].type, 'error');
    wire.send('start', [request, { ...request, referenceSet: ['temperature'] }, { ...request, branch: 'lab' }]);
    const [main, invalid, lab] = (await wire.next()).responses;
    assert.equal(main.type, 'success');
    assert.equal(lab.type, 'success');
    assert.notEqual(main.id, lab.id);
    assert.equal(invalid.errors[0].error, 'UnsupportedReferenceSet');
    await ready.promise;
    assert.equal((await publishSnapshot(unapproved.basisCid)).status, 404);
    assert.equal((await publishSnapshot(replacement.basisCid)).status, 200);
    await changed.promise;
    await assert.rejects(loadGeo(read), { statusCode: 400, errorName: 'InvalidPageToken' });
    assert.deepEqual(events, [['ADDED_OR_UPDATED', id, latest, undefined]]);
    assert.deepEqual(await wire.next(), { type: 'objectSetChanged', id: main.id, updates: [{
      type: 'reference', objectType: type.apiName, primaryKey: { id }, property: 'track',
      value: { type: 'geotimeSeriesValue', position: latest.value.coordinates, timestamp: latest.time },
    }] });
    wire.send('again', [{ ...request, branch: 'lab' }, request]);
    assert.deepEqual((await wire.next()).responses, [lab, main]);
    assert.deepEqual(await Reflect.get(station, 'track').getLatestValue(), latest);
    assert.equal(await Reflect.get(branch, 'track').getLatestValue(), undefined);
  } finally {
    wire.socket.terminate();
    blocked.socket.terminate();
    await watch.unsubscribe();
  }
  assert.deepEqual(await station.temperature.getAllPoints(), [updated]);
  assert.deepEqual(Array.from((await arrow('temperature')).getChild('value')!), [updated.value]);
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
  const outside = [
    '1677-09-21T00:12:43.145224191Z', '1677-09-21T00:12:43.145224192Z',
    '2262-04-11T23:47:16.854775807Z', '2262-04-11T23:47:16.854775808Z',
  ];
  const snapshot = buildOntologySnapshot({
    id: 'time-series-aggregate-workerd',
    objectTypes: [{ id: 'Station', key: ['id'], attributes: {
      id: 'string', reading: 'numericTimeseries', state: 'stringTimeseries', zero: 'numericTimeseries', empty: 'numericTimeseries',
      edges: 'numericTimeseries',
    } }],
    connectors: [{ id: 'stations', objectType: 'Station' }],
    facts: [{ connectorId: 'stations', id, reading: 'reading', state: 'state', zero: 'zero', empty: 'empty', edges: 'edges' }],
    branches: { alternate: { modifies: [{ objectType: 'Station', primaryKey: id, properties: { reading: 'zero' } }] } },
    timeSeries: [
      { id: 'reading', kind: 'numeric', points },
      { id: 'edges', kind: 'numeric', points: outside.map((time, value) => ({ time, value })) },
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
  const arrow = async (body: RequestBody, property = 'reading') => {
    const response = await streamPoints(api, ontology, 'Station', id, property, body, { format: 'ARROW' });
    const table = tableFromIPC(new Uint8Array(await response.arrayBuffer()));
    assert.deepEqual(table.schema.fields.map(field => field.name), ['time', 'value']);
    assert.equal(table.schema.fields[0].type.unit, 3);
    assert.equal(table.schema.fields[0].type.timezone, 'UTC');
    // The convenience accessor returns milliseconds. Inspect raw nanoseconds instead.
    const times = table.getChild('time')!.data.flatMap(chunk => Array.from(chunk.values as BigInt64Array).slice(0, chunk.length));
    return { times, values: Array.from(table.getChild('value')!) };
  };
  assert.deepEqual(await arrow({}), { times: [-1n, 0n, 2n, 3n, 4n, 11n], values: [1, 2, 4, 8, 16, 32] });
  assert.deepEqual(await arrow({ aggregate: { method: 'SUM', strategy: cumulative },
    range: { type: 'absolute', startTime: time(0), endTime: time(3) } }), { times: [0n, 2n], values: [3, 7] });
  assert.deepEqual(await arrow({ range: { type: 'absolute', startTime: time(2), endTime: time(2) } }),
    { times: [], values: [] });
  assert.deepEqual(await arrow({}, 'empty'), { times: [], values: [] });
  assert.deepEqual(await arrow({ range: { type: 'absolute', startTime: outside[1], endTime: outside[3] } }, 'edges'),
    { times: [-(1n << 63n), (1n << 63n) - 1n], values: [1, 2] });
  for (const range of [{ endTime: outside[1] }, { startTime: outside[3] }]) {
    await assert.rejects(arrow({ range: { type: 'absolute', ...range } }, 'edges'),
      { statusCode: 400, errorName: 'TimeSeriesTimestampOutOfRange' });
  }
  const json = await streamPoints(api, ontology, 'Station', id, 'edges', {}, { format: 'JSON' });
  assert.deepEqual((await json.json()).data.map(point => point.time), outside);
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
    // Capture wall-clock time inside the test rather than at module load so
    // nonces never arm an already-expired workerd SQLite alarm (NONCE_TTL_S = 180s)
    // on slow CI runners that run earlier tests for >3 minutes.
    const issuedAt = Date.now();
    const limits = { ...DEFAULT_LIMITS, nonceAll: 120 };
    const before = (await w.get('/bench/usage')).rowsWritten;   // the table is created on first use
    const r = await many(300, () => w.post('/bench/issue', { nowMs: issuedAt, limits }));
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
    // Fresh timestamp avoids overdue alarm deletion before concurrent consume.
    const issuedAt = Date.now();
    const { nonce } = await w.post('/bench/issue', { nowMs: issuedAt, limits: DEFAULT_LIMITS });
    const r = await many(200, () => w.post('/bench/consume', { nonce, nowMs: issuedAt }));
    assert.equal(r.filter((x) => x === true).length, 1);
  } finally { await w.mf.dispose(); }
});

test('network cap under concurrency: many IDs from one network stop exactly at the cap', async () => {
  const w = await start();
  try {
    const chargedAt = Date.now();
    const limits = { ...DEFAULT_LIMITS, netWrites: 40 };
    const r = await many(400, (i) => w.post('/bench/charge', { requesterHex: `id${i}`, netHex: 'net-a', bytes: 100, nowMs: chargedAt, limits }));
    assert.equal(r.filter((x) => x.ok).length, 40);
    assert.ok(r.filter((x) => !x.ok).every((x) => x.reason === 'free-quota-exhausted-net'));
  } finally { await w.mf.dispose(); }
});

test('global cap under concurrency: many IDs and networks stop exactly at the cap, by writes and by bytes', async () => {
  const w = await start();
  const chargedAt = Date.now();
  try {
    const byWrites = { ...DEFAULT_LIMITS, allWrites: 75 };
    const r = await many(600, (i) => w.post('/bench/charge', { requesterHex: `id${i}`, netHex: `net${i}`, bytes: 100, nowMs: chargedAt, limits: byWrites }));
    assert.equal(r.filter((x) => x.ok).length, 75);
    const byBytes = { ...DEFAULT_LIMITS, allBytes: 75 * 100 + 50 };
    const w2 = await start();
    try {
      const r2 = await many(600, (i) => w2.post('/bench/charge', { requesterHex: `id${i}`, netHex: `net${i}`, bytes: 100, nowMs: chargedAt, limits: byBytes }));
      assert.equal(r2.filter((x) => x.ok).length, 75);
    } finally { await w2.mf.dispose(); }
    // Use the charge timestamp even if the test crosses midnight UTC.
    const m = await w.post('/bench/metrics', { nowMs: chargedAt });
    assert.equal(m.today.writes, 75); assert.equal(m.today.capReached, true);
  } finally { await w.mf.dispose(); }
});

test('nonce sweep (Dev 6224993701 item 3): rows read per alarm are the nonces it deletes plus a fixed few, whatever else is stored', async () => {
  const w = await start();
  try {
    const DAY = 86_400_000; const day0 = Math.floor(Date.now() / DAY) * DAY + DAY;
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

test('official OSDK loads a published Agent version with subject and client isolation', { timeout: 15000 }, async t => {
  const origin = 'https://yataverse.com';
  const ontology = 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222';
  const agent = { type: 'agent' as const, apiName: 'supportAgent', version: '1.2.3-rc.1' };
  const fields = [{ name: 'customer', dataType: { type: 'string' }, requirement: { type: 'required' } }];
  const version = {
    version: agent.version, createdTime: '2026-12-12T00:00:00Z', createdBy: 'fixture-author',
    argumentDefinitions: fields, agentStateType: { type: 'struct', fields },
    eventDefinitions: [{ eventType: 'message', payloadType: { type: 'string' } }],
    contextItemDefinitions: [{ contextItemType: 'note', dataType: { type: 'string' } }],
  };
  const path = '/api/v2/agents/agentDefinitions/' + agent.apiName + '/versions/' + version.version;
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (subject = carReader.subject, clientId = carReader.clientId, scope = 'api:agents-read') =>
    new SignJWT({ scope, client_id: clientId }).setProtectedHeader({ alg: 'ES256', kid: 'agent-catalog', typ: 'at+jwt' })
      .setIssuer('https://auth.awai.network').setAudience(origin).setSubject(subject)
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const b2 = fakeB2();
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'agent-catalog' }] }),
    FOUNDRY_AGENT_DEFINITIONS: JSON.stringify([
      { ontology, apiName: agent.apiName, readers: [carReader], versions: [{ ...version, internal: 'private-config-field' }] },
    ]),
  }, b2);
  t.after(() => mf.dispose());
  const token = await issue();
  const fetchVersion = (suffix: string, authorization?: string, method = 'GET', versionPath = path) =>
    mf.dispatchFetch(origin + versionPath + suffix, {
      method, headers: authorization ? { authorization: 'Bearer ' + authorization } : {},
    });
  const query = '?preview=true&ontology=' + ontology;
  for (const [response, status, errorName] of [
    [await fetchVersion(query), 401, 'MissingCredentials'],
    [await fetchVersion(query, await issue(undefined, undefined, 'api:ontologies-read')), 403, 'GetAgentDefinitionVersionPermissionDenied'],
    [await fetchVersion(query, await issue('other-subject')), 404, 'AgentDefinitionNotFound'],
    [await fetchVersion(query, await issue(undefined, 'other-client')), 404, 'AgentDefinitionNotFound'],
    [await fetchVersion('?ontology=' + ontology, token), 400, 'PreviewModeRequired'],
    [await fetchVersion('?preview=true&ontology=other', token), 404, 'OntologyNotFound'],
    [await fetchVersion(query, token, 'GET', path.replace(agent.version, '9.0.0')), 404, 'AgentDefinitionVersionNotFound'],
    [await fetchVersion(query, token, 'POST'), 405, 'MethodNotAllowed'],
  ] as const) {
    assert.equal(response.status, status, errorName);
    assert.equal((await response.json()).errorName, errorName);
  }
  const byName = await fetchVersion('?preview=true&ontology=yataverse', token);
  assert.equal(byName.status, 200);
  assert.deepEqual(await byName.json(), version);
  assert.match(byName.headers.get('cache-control') ?? '', /no-store/);

  const wire: { path: string; status?: number; payload?: unknown }[] = [];
  const sdk = createClient(origin, ontology, async () => token, undefined, async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname === '/api/v2/agents/agentSessions') {
      wire.push({ path: url.pathname, payload: await request.json() });
      throw new Error('Stop after the SDK prepares the session request');
    }
    const response = await mf.dispatchFetch(url, { headers: Object.fromEntries(request.headers) });
    wire.push({ path: url.pathname, status: response.status });
    return response;
  });
  await assert.rejects(sdk(agent).experimental_createSession({ customer: 'Ada' }), /Stop after the SDK prepares the session request/);
  assert.deepEqual(wire, [
    { path, status: 200 },
    { path: '/api/v2/agents/agentSessions', payload: {
      agent: { type: 'agentApiName', ontology, agentApiName: agent.apiName },
      agentVersion: agent.version, arguments: { customer: 'Ada' },
    } },
  ]);
  assert.deepEqual(b2.calls, { get: 0, put: 0, head: 0 });
});

test('official OSDK creates and resumes persisted Agent sessions and sends events', { timeout: 20000 }, async t => {
  const origin = 'https://yataverse.com';
  const ontology = 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222';
  const agent = { type: 'agent' as const, apiName: 'counterAgent', version: '1.0.0' };
  const string = { type: 'string' };
  const integer = { type: 'integer' };
  const name = { name: 'name', dataType: string, requirement: { type: 'required' } };
  const version = {
    version: agent.version, createdTime: '2026-12-12T00:00:00Z', createdBy: 'fixture-author',
    argumentDefinitions: [name, {
      name: 'snapshot', requirement: { type: 'optional' },
      dataType: { type: 'object', ontologyApiName: 'yataverse', objectTypeApiName: 'OntologySnapshot' },
    }],
    agentStateType: { type: 'struct', fields: [name, { name: 'count', dataType: integer }] },
    eventDefinitions: [{ eventType: 'add', payloadType: integer }, { eventType: 'complete', payloadType: { type: 'nullable', wrappedType: integer } }],
    contextItemDefinitions: [{ contextItemType: 'increment', dataType: integer }],
  };
  const readonly = { ...carReader, clientId: 'readonly-agent' };
  const catalog = (writers = [carReader]) => JSON.stringify([
    { ontology, apiName: agent.apiName, readers: [carReader, readonly], writers, versions: [version] },
    { ontology, apiName: 'queuedCounter', readers: [carReader], writers, versions: [version] },
  ]);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (identity = carReader, scope = 'api:agents-read api:agents-write') =>
    new SignJWT({ scope, client_id: identity.clientId })
      .setProtectedHeader({ alg: 'ES256', kid: 'agent-session', typ: 'at+jwt' }).setIssuer('https://auth.awai.network')
      .setAudience(origin).setSubject(identity.subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const token = await issue();
  const other = await issue({ ...carReader, clientId: 'cross-client' });
  const readScope = await issue(carReader, 'api:agents-read');
  const readerToken = await issue(readonly);
  const store = await mkdtemp(join(process.cwd(), '.agent-output', 'agent-session-store-'));
  t.after(() => rm(store, { recursive: true, force: true }));
  const key = randomBytes(32).toString('base64url');
  const bindings = {
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'agent-session' }] }),
    FOUNDRY_AGENT_DEFINITIONS: catalog(),
    FOUNDRY_AGENT_SESSION_KEY: key,
  };
  const b2 = fakeB2();
  let { mf } = await start(bindings, b2, undefined, false, store);
  t.after(() => mf.dispose());
  const fetcher: typeof fetch = (input, init) => mf.dispatchFetch(input, init);
  const sdk = (accessToken: string) => createClient(origin, ontology, async () => accessToken, undefined, fetcher)(agent);
  const raw = (path: string, bearer: string, body?: unknown, query = '?preview=true') =>
    mf.dispatchFetch(origin + '/api/v2/agents/agentSessions' + path + query, {
      headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    });
  const create = { agent: { type: 'agentApiName', ontology, agentApiName: agent.apiName }, agentVersion: agent.version, arguments: { name: 'Ada' } };
  for (const bearer of [readScope, readerToken]) {
    const denied = await raw('', bearer, create);
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).errorName, 'CreateAgentSessionPermissionDenied');
  }

  const badStart = await raw('', token, { ...create, arguments: { name: 1 } });
  assert.equal(badStart.status, 500);
  const startError = await badStart.json() as { errorName: string; parameters: unknown };
  assert.equal(startError.errorName, 'CreateAgentSessionFailed');
  assert.deepEqual(startError.parameters, { ontology, agentApiName: agent.apiName, agentVersion: agent.version });

  const writeOnly = await issue(carReader, 'api:agents-write');
  const denied = (errorName: string) => ({ statusCode: 403, errorName });
  await assert.rejects(sdk(writeOnly).experimental_createSession({ name: 'blocked' }),
    denied('GetAgentDefinitionVersionPermissionDenied'));
  await assert.rejects(sdk(readScope).experimental_createSession({ name: 'blocked' }),
    denied('CreateAgentSessionPermissionDenied'));

  for (const { name, createClient } of directClients) {
    await t.test(name + ' Worker resumes queued Agent events with their accepted key', async () => {
      const queued = { ...agent, apiName: 'queuedCounter' };
      const calls: string[] = [];
      const client = createClient(origin, ontology, async () => token, undefined, async (input, init) => {
        const response = await fetcher(input, init);
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (url.pathname.endsWith('/getSessionState')) calls.push(url.searchParams.get('consistencyKey') ?? '');
        return response;
      })(queued);
      const session = await client.experimental_createSession({ name });
      const opts = { $pollIntervalMs: 25, $timeoutMs: 4000 };
      await session.experimental_sendEvent({ add: 7 }, opts);
      const read = await session.experimental_getState(opts);
      assert.deepEqual(read.agentState.data, { name, count: 7 });
      assert.match(calls[0], /^cK_v1_/);
      assert.equal(new Set(calls).size, 1);
      const reopened = await client.experimental_getSession(session.id);
      assert.deepEqual((await reopened.experimental_getState(opts)).agentState.data, read.agentState.data);
    });
  }

  const created = await sdk(token).experimental_createSession({ name: 'private test name' });
  assert.match(created.id, /^[a-f0-9-]{36}$/);
  const stateOptions = { $pollIntervalMs: 5, $timeoutMs: 1500 };
  const first = await created.experimental_getState(stateOptions);
  assert.deepEqual(first.agentState.data, { name: 'private test name', count: 0 });
  await created.experimental_sendEvent({ add: 2 }, stateOptions);
  await assert.rejects(sdk(writeOnly).experimental_getSession(created.id), denied('GetSessionPermissionDenied'));
  await assert.rejects(sdk(other).experimental_getSession(created.id),
    { statusCode: 404, errorName: 'AgentSessionNotFound' });
  let access = readScope;
  const handle = await createClient(origin, ontology, async () => access, undefined, fetcher)(agent)
    .experimental_getSession(created.id);
  await assert.rejects(handle.experimental_sendEvent({ add: 100 }, stateOptions), denied('SendEventPermissionDenied'));
  // A session handle must use the current grant on every request.
  access = writeOnly;
  await assert.rejects(handle.experimental_getState(stateOptions), denied('GetSessionStatePermissionDenied'));
  access = readScope;
  assert.deepEqual((await handle.experimental_getState(stateOptions)).agentState.data, { name: 'private test name', count: 2 });
  const second = await created.experimental_getState(stateOptions);
  assert.deepEqual(second.agentState.data, { name: 'private test name', count: 2 });
  assert.deepEqual(second.contextItems, { last: { type: 'increment', data: 2 } });
  assert.deepEqual(second.contextItemOrder, ['last']);

  for (const { name, createClient } of directClients) {
    await t.test(name + ' Worker Agent sessions', async () => {
      const client = createClient(origin, ontology, async () => token, undefined, fetcher)(agent);
      const probe = await client.experimental_createSession({ name });
      await probe.experimental_sendEvent({ add: 4 }, stateOptions);
      const back = await client.experimental_getSession(probe.id);
      assert.deepEqual((await back.experimental_getState(stateOptions)).agentState.data, { name, count: 4 });
    });
  }

  const path = '/' + created.id;
  const eventPath = path + '/sendEvent';
  const statePath = path + '/getSessionState';
  const malformed = await raw(statePath, token, undefined, '?preview=true&consistencyKey=malformed');
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).errorName, 'InvalidConsistencyKey');
  const ahead = Buffer.from(JSON.stringify({ sequenceNumber: 42 })).toString('base64url');
  const unavailable = await raw(statePath, token, undefined, '?preview=true&consistencyKey=cK_v1_' + ahead);
  assert.deepEqual(await unavailable.json(), { type: 'behind' });
  for (const hiddenPath of [path, statePath, eventPath]) {
    const hidden = await raw(hiddenPath, other, hiddenPath === eventPath ? { event: { id: 'x', eventType: 'add', payload: 3 } } : undefined);
    assert.equal(hidden.status, 404);
    assert.equal((await hidden.json()).errorName, 'AgentSessionNotFound');
  }
  const writeDenied = await raw(eventPath, readScope, { event: { id: 'read-only', eventType: 'add', payload: 1 } });
  assert.equal(writeDenied.status, 403);
  assert.equal((await writeDenied.json()).errorName, 'SendEventPermissionDenied');

  const event = (id: string, payload: number) => ({ event: { id, eventType: 'add', payload } });
  const failure = await raw(eventPath, token, { event: { id: 'repeat', eventType: 'add', payload: 'invalid' } });
  assert.equal(failure.status, 500);
  assert.equal((await failure.json()).errorName, 'SendEventFailed');
  assert.equal((await created.experimental_getState(stateOptions)).agentState.data.count, 2);
  const accept = async (id: string, payload: number) => {
    const response = await raw(eventPath, token, event(id, payload));
    assert.equal(response.status, 200);
    const value = await response.json() as { result: { type: string; consistencyKey: string } };
    assert.equal(value.result.type, 'accepted');
    assert.match(value.result.consistencyKey, /^cK_v1_/);
    return value;
  };
  const [once, duplicate] = await Promise.all([accept('repeat', 5), accept('repeat', 5)]);
  assert.deepEqual(duplicate, once);
  assert.deepEqual(await accept('repeat', 99), once);
  const simultaneous = await Promise.all([accept('left', 1), accept('right', 1)]);
  const keys = [once, ...simultaneous].map(value => value.result.consistencyKey);
  assert.equal(new Set(keys).size, 3);
  for (const key of keys) {
    const response = await raw(statePath, token, undefined, '?preview=true&consistencyKey=' + key);
    const beforeRestart = await response.json() as { type: string; agentState: { data: { count: number } } };
    assert.equal(beforeRestart.type, 'available');
    assert.equal(beforeRestart.agentState.data.count, 9);
  }
  const bucket = await mf.getR2Bucket('FOUNDRY_AGENT_SESSIONS');
  const record = await bucket.get('agents/sessions/' + created.id);
  assert.ok(record);
  const ciphertext = await record.text();
  assert.equal(ciphertext.split('.').length, 5);
  assert.doesNotMatch(ciphertext, /private test name|cross-client|car-reader/);
  await mf.dispose();

  ({ mf } = await start(bindings, b2, undefined, false, store));
  const reopened = await sdk(readScope).experimental_getSession(created.id);
  assert.equal((await reopened.experimental_getState(stateOptions)).agentState.data.count, 9);
  assert.deepEqual(await (await raw(eventPath, token, event('repeat', 5))).json(), once);
  assert.deepEqual(b2.calls, { get: 0, put: 0, head: 0 });
  await mf.dispose();

  ({ mf } = await start({ ...bindings, FOUNDRY_AGENT_DEFINITIONS: catalog([]) }, b2, undefined, false, store));
  assert.equal((await raw(path, token)).status, 200);
  for (const id of ['revoked', 'repeat']) {
    const denied = await raw(eventPath, token, event(id, 1));
    assert.equal(denied.status, 403);
    const error = await denied.json() as { errorName: string; parameters: unknown };
    assert.equal(error.errorName, 'SendEventPermissionDenied');
    assert.deepEqual(error.parameters, { agentSessionId: created.id });
  }
  await mf.dispose();

  ({ mf } = await start(bindings, b2, undefined, false, store));
  const resumed = await sdk(token).experimental_getSession(created.id);
  const nullable = await sdk(token).experimental_createSession({ name: 'nullable' });
  await nullable.experimental_sendEvent({ complete: undefined }, stateOptions);
  assert.equal((await nullable.experimental_getState(stateOptions)).status, 'completed');
  await resumed.experimental_sendEvent({ complete: null }, stateOptions);
  assert.equal((await resumed.experimental_getState(stateOptions)).status, 'completed');
  const rejected = await raw(eventPath, token, event('after-completion', 1));
  assert.equal(rejected.status, 409);
  assert.equal((await rejected.json()).errorName, 'AgentSessionNotLive');

  await t.test('typed Agent arguments resolve ontology metadata only with read access', async t => {
    const snapshot = buildOntologySnapshot({
      id: 'agent-object-argument',
      objectTypes: [{ id: 'Item', key: ['id'], attributes: { id: 'string' } }],
      connectors: [{ id: 'items', objectType: 'Item' }],
      facts: [{ connectorId: 'items', id: 'sample' }],
    });
    const storage = fakeB2();
    for (const [cid, bytes] of snapshot.blocks) storage.objects.set('/bucket/ipld/' + cid, bytes);
    const worker = await start({ ...bindings, FOUNDRY_SNAPSHOT_CID: snapshot.basisCid }, storage);
    t.after(() => worker.mf.dispose());
    // The SDK resolves the ontology and primary key before creating a session
    // with an object argument. Agent permissions alone must not grant that read.
    const args = { name: 'linked', snapshot: snapshot.basisCid };
    const references: unknown[] = [];
    const dispatch = worker.mf.dispatchFetch.bind(worker.mf) as unknown as typeof fetch;
    const withReference = (access: string) => createClient(origin, ontology, async () => access, undefined, async (input, init) => {
      const request = new Request(input, init);
      if (request.method === 'POST' && new URL(request.url).pathname === '/api/v2/agents/agentSessions') {
        const body = await request.clone().json() as { arguments: { snapshot: unknown } };
        references.push(body.arguments.snapshot);
      }
      return dispatch(input, init);
    })(agent);
    await assert.rejects(withReference(token).experimental_createSession(args), { statusCode: 403 });
    assert.equal(references.length, 0);
    const combined = await issue(carReader, 'api:agents-read api:agents-write api:ontologies-read');
    const linked = await withReference(combined).experimental_createSession(args);
    assert.match(linked.id, /^[a-f0-9-]{36}$/);
    assert.deepEqual(references, [{
      ontologyRid: ontology, objectTypeApiName: 'OntologySnapshot', primaryKey: { basisCid: args.snapshot },
    }]);
  });
});

test('official OSDK renders PDF and handles multilingual OCR and text extraction', { timeout: 20000 }, async t => {
  const origin = 'https://yataverse.com';
  const ontology = 'ri.ontology.main.ontology.22223333-4444-5555-6666-777788889999';
  const mediaSetRid = 'ri.mio.main.media-set.pdf-slice';
  const mediaSetViewRid = 'ri.mio.main.view.pdf-slice';
  const mediaItemRid = 'ri.mio.main.media-item.pdf-slice';
  const reference = {
    mimeType: 'application/pdf',
    reference: { type: 'mediaSetViewItem' as const, mediaSetViewItem: { mediaSetRid, mediaSetViewRid, mediaItemRid } },
  };
  const source = await PDFDocument.create();
  const colors = [rgb(1, 0, 0), rgb(0, 0, 1), rgb(0, 1, 0), rgb(1, 0, 1)];
  for (const [index, color] of colors.entries()) {
    const page = source.addPage([300 + index, 400]);
    page.drawRectangle({ x: 0, y: 0, width: 100, height: 100, color });
    page.drawText('Page ' + index, { x: 30, y: 50 });
  }
  source.getPage(1).drawText('Café — "façade"', { x: 30, y: 20 });
  // Use a ToUnicode map for portable CJK and non-BMP text without a system font dependency.
  const mappedFont = await source.embedFont(StandardFonts.Helvetica);
  source.getPage(2).drawText('AB', { x: 30, y: 20, font: mappedFont });
  await mappedFont.embed();
  const unicode = source.context.flateStream(
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n' +
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n' +
    '/CMapName /FixtureUnicode def /CMapType 2 def\n' +
    '1 begincodespacerange <00> <FF> endcodespacerange\n' +
    '2 beginbfchar <41> <65E5> <42> <D83DDE00> endbfchar\n' +
    'endcmap CMapName currentdict /CMap defineresource pop end end\n',
  );
  source.context.lookup(mappedFont.ref, PDFDict).set(PDFName.of('ToUnicode'), source.context.register(unicode));
  const graphicsOnly = source.addPage([80, 120]);
  graphicsOnly.setRotation(degrees(90));
  graphicsOnly.drawRectangle({ x: 10, y: 10, width: 20, height: 20, color: rgb(0, 0, 0) });
  const original = await source.save();
  const rasterLabel = 'HELLO WORLD';
  const glyphs: Record<string, string[]> = {
    H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
    E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
    L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
    O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
    W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
    R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
    D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  };
  const pixel = 7;
  const margin = 21;
  const ocrWidth = rasterLabel.length * 6 * pixel + margin * 2;
  const ocrHeight = 7 * pixel + margin * 2;
  const rasterizeLabel = (label: string) => {
    const gray = new Uint8Array(ocrWidth * ocrHeight).fill(255);
    [...label].forEach((letter, at) => {
      glyphs[letter]?.forEach((line, y) => {
        [...line].forEach((pixelValue, x) => {
          if (pixelValue !== '1') return;
          const left = at * 6 * pixel + x * pixel + margin;
          for (let row = 0; row < pixel; row++) {
            const offset = (y * pixel + row + margin) * ocrWidth + left;
            gray.fill(0, offset, offset + pixel);
          }
        });
      });
    });
    return Uint8Array.from(encodePng({ width: ocrWidth, height: ocrHeight, channels: 1, data: gray }));
  };
  const addScanPage = async (document: PDFDocument, pixels: Uint8Array<ArrayBuffer>) => {
    // Match the document OCR raster scale so the image can be compared pixel-for-pixel.
    const page = document.addPage([ocrWidth / 2.5, ocrHeight / 2.5]);
    page.drawImage(await document.embedPng(pixels), { width: page.getWidth(), height: page.getHeight() });
  };
  const rasterPng = rasterizeLabel(rasterLabel);
  const scan = await PDFDocument.create();
  await addScanPage(scan, rasterPng);
  const scannedPdf = await scan.save();

  const secondRasterLabel = 'HELLO HELLO';
  const mixed = await PDFDocument.create();
  await addScanPage(mixed, rasterPng);
  const [electronicPage] = await mixed.copyPages(source, [2]);
  mixed.addPage(electronicPage).drawText('READABLE TEXT', { x: 24, y: 280, size: 27 });
  await addScanPage(mixed, rasterizeLabel(secondRasterLabel));
  const mixedPdf = await mixed.save();

  const bilingualPng = Uint8Array.from(await readFile(new URL('../../test/fixtures/foundry-ocr-ja.png', import.meta.url)));
  const bilingualRaster = decodePng(bilingualPng);
  const japaneseHeight = 90;
  const japanesePng = Uint8Array.from(encodePng({
    width: bilingualRaster.width, height: japaneseHeight, channels: 1,
    data: bilingualRaster.data.subarray(0, bilingualRaster.width * japaneseHeight),
  }));
  const bilingual = await PDFDocument.create();
  const bilingualPage = bilingual.addPage([bilingualRaster.width / 2.5, bilingualRaster.height / 2.5]);
  bilingualPage.drawImage(await bilingual.embedPng(bilingualPng), {
    width: bilingualPage.getWidth(), height: bilingualPage.getHeight(),
  });
  const bilingualPdf = await bilingual.save();
  const brokenRid = 'ri.mio.main.media-item.corrupt-pdf';
  const scanRid = 'ri.mio.main.media-item.ocr-scan';
  const mixedRid = 'ri.mio.main.media-item.ocr-mixed';
  const imageRid = 'ri.mio.main.media-item.ocr-image';
  const japaneseRid = 'ri.mio.main.media-item.ocr-japanese-image';
  const bilingualRid = 'ri.mio.main.media-item.ocr-bilingual-pdf';
  const ocrReference = (rid: string, mimeType: string) => ({
    mimeType, reference: { type: 'mediaSetViewItem' as const, mediaSetViewItem: { mediaSetRid, mediaSetViewRid, mediaItemRid: rid } },
  });
  const snapshot = buildOntologySnapshot({
    id: 'pdf-slice',
    objectTypes: [{ id: 'Document', key: ['id'], attributes: { id: 'string', media: 'mediaReference' } }],
    connectors: [{ id: 'documents', objectType: 'Document' }],
    facts: [
      { connectorId: 'documents', id: 'document', media: reference },
      { connectorId: 'documents', id: 'ocr-document', media: ocrReference(scanRid, 'application/pdf') },
      { connectorId: 'documents', id: 'ocr-mixed', media: ocrReference(mixedRid, 'application/pdf') },
      { connectorId: 'documents', id: 'ocr-image', media: ocrReference(imageRid, 'image/png') },
      { connectorId: 'documents', id: 'ocr-japanese', media: ocrReference(japaneseRid, 'image/png') },
      { connectorId: 'documents', id: 'ocr-bilingual', media: ocrReference(bilingualRid, 'application/pdf') },
      { connectorId: 'documents', id: 'corrupt', media: {
        ...reference, reference: { type: 'mediaSetViewItem', mediaSetViewItem: { mediaSetRid, mediaSetViewRid, mediaItemRid: brokenRid } },
      } },
    ],
    mediaItems: [
      { mediaSetRid, mediaItemRid, mediaSetViewRids: [mediaSetViewRid], mediaType: 'application/pdf', bytes: original },
      { mediaSetRid, mediaItemRid: scanRid, mediaSetViewRids: [mediaSetViewRid], mediaType: 'application/pdf', bytes: scannedPdf },
      { mediaSetRid, mediaItemRid: mixedRid, mediaSetViewRids: [mediaSetViewRid], mediaType: 'application/pdf', bytes: mixedPdf },
      { mediaSetRid, mediaItemRid: imageRid, mediaSetViewRids: [mediaSetViewRid], mediaType: 'image/png', bytes: rasterPng },
      { mediaSetRid, mediaItemRid: japaneseRid, mediaSetViewRids: [mediaSetViewRid], mediaType: 'image/png', bytes: japanesePng },
      { mediaSetRid, mediaItemRid: bilingualRid, mediaSetViewRids: [mediaSetViewRid], mediaType: 'application/pdf', bytes: bilingualPdf },
      { mediaSetRid, mediaItemRid: brokenRid, mediaSetViewRids: [mediaSetViewRid], mediaType: 'application/pdf', bytes: Uint8Array.of(1, 2, 3) },
    ],
  });
  const fixture = await privateCarFixture(ontology, snapshot);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = await new SignJWT({ scope: 'api:mediasets-read api:mediasets-transform', client_id: carReader.clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'pdf-slice', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience(origin).setSubject(carReader.subject)
    .setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const b2 = fakeB2();
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const { mf } = await start({
    ...fixture.configuration,
    FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({ [snapshot.basisCid]: [carReader] }),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'pdf-slice' }] }),
    FOUNDRY_MEDIA_TRANSFORM_KEY: randomBytes(32).toString('base64url'),
  }, b2);
  t.after(() => mf.dispose());
  const client = createClient(origin, ontology, async () => token, undefined, async (input, init) => {
    const req = new Request(input, init);
    return mf.dispatchFetch(req.url, {
      method: req.method, headers: Object.fromEntries(req.headers), body: await req.text() || undefined,
    });
  });
  const media = createMediaFromReference(client, reference);
  const run = (start: number, end: number, strict?: boolean) => client(transformAndWait).transformAndWait({
    media, transformation: { $documentToDocument: { $encoding: 'pdf', $operation: {
      $slicePdfRange: { $startPageInclusive: start, $endPageExclusive: end, $strictlyEnforceEndPage: strict },
    } } },
  });
  const content = ({ node }: ReturnType<PDFDocument['getPage']>) => {
    const streams = node.Contents();
    if (streams === undefined) return [];
    assert.ok(streams instanceof PDFArray);
    return Array.from({ length: streams.size() }, (_, index) =>
      decodePDFRawStream(streams.lookup(index, PDFRawStream)).decode());
  };
  const expected = (await PDFDocument.load(original)).getPages();
  for (const [start, end, strict, pageNumbers] of [
    [1, 3, true, [1, 2]],
    [0, 1, true, [0]],
    [2, 10, false, [2, 3, 4]],
    [3, 4, undefined, [3]],
  ] as const) {
    const output = await run(start, end, strict);
    assert.equal(output.status, 200);
    assert.equal(output.headers.get('content-type'), 'application/pdf');
    assert.equal(output.headers.get('content-disposition'), 'attachment');
    assert.match(output.headers.get('cache-control') ?? '', /no-store/);
    const pages = (await PDFDocument.load(await output.arrayBuffer())).getPages();
    assert.deepEqual(pages.map(page => page.getSize()), pageNumbers.map(index => expected[index].getSize()));
    assert.deepEqual(pages.map(content), pageNumbers.map(index => content(expected[index])));
  }

  for (const [operation, width, height, color] of [
    [{ $renderPage: {} }, 300, 400, [255, 0, 0, 255]],
    [{ $renderPage: { $width: 150, $pageNumber: 0 } }, 150, 200, [255, 0, 0, 255]],
    [{ $renderPage: { $height: 200, $pageNumber: 2 } }, 151, 200, [0, 255, 0, 255]],
    [{ $renderPage: { $width: 100, $height: 80, $pageNumber: 1 } }, 100, 80, [0, 0, 255, 255]],
    [{ $renderPageToFitBoundingBox: { $width: 160, $height: 120, $pageNumber: 1 } }, 90, 120, [0, 0, 255, 255]],
  ] as const) {
    const output = await client(transformAndWait).transformAndWait({
      media, transformation: { $documentToImage: { $encoding: 'png', $operation: operation } },
    });
    assert.equal(output.status, 200);
    assert.equal(output.headers.get('content-type'), 'image/png');
    const png = decodePng(await output.arrayBuffer(), { checkCrc: true });
    assert.deepEqual([png.width, png.height, png.channels], [width, height, 4]);
    const painted = ((height - 8) * width + 4) * 4;
    assert.deepEqual([...png.data.subarray(painted, painted + 4)], color);
    assert.deepEqual([...png.data.subarray(0, 4)], [255, 255, 255, 255]);
  }

  for (const [encoding, mimeType] of [['jpg', 'image/jpeg'], ['webp', 'image/webp']] as const) {
    const output = await client(transformAndWait).transformAndWait({
      media, transformation: { $documentToImage: { $encoding: encoding, $operation: { $renderPage: { $width: 40 } } } },
    });
    assert.equal(output.status, 200);
    assert.equal(output.headers.get('content-type'), mimeType);
    const bytes = Buffer.from(await output.arrayBuffer());
    if (encoding === 'jpg') assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    else assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
  }

  const extract = async (range?: { $startPageInclusive?: number; $endPageExclusive?: number }, format?: 'TEXT') => {
    const output = await client(transformAndWait).transformAndWait({
      media, transformation: { $documentToText: { $operation: { $extractTextV2: {
        $pageRange: range, $config: { $mode: 'ELECTRONIC', $format: format, $languages: [] },
      } } } },
    });
    assert.equal(output.status, 200);
    assert.equal(output.headers.get('content-type'), 'application/json');
    assert.match(output.headers.get('cache-control') ?? '', /no-store/);
    return output.json();
  };
  const texts = ['Page 0', 'Page 1\nCafé — "façade"', 'Page 2\n日😀', 'Page 3', ''];
  assert.deepEqual(await extract(undefined, 'TEXT'), texts);
  assert.deepEqual(await extract({ $startPageInclusive: 1, $endPageExclusive: 3 }, 'TEXT'), texts.slice(1, 3));
  assert.deepEqual(await extract({ $startPageInclusive: 3 }), texts.slice(3));
  assert.deepEqual(await extract({ $endPageExclusive: 1 }), texts.slice(0, 1));
  assert.deepEqual(await extract({ $startPageInclusive: 5, $endPageExclusive: 5 }), []);

  const dimensions = await client(transformAndWait).transformAndWait({
    media, transformation: { $documentToText: { $operation: { $getPdfPageDimensions: {} } } },
  });
  assert.equal(dimensions.status, 200);
  assert.equal(dimensions.headers.get('content-type'), 'application/json');
  assert.deepEqual(await dimensions.json(), [
    { width: 300, height: 400 }, { width: 301, height: 400 }, { width: 302, height: 400 },
    { width: 303, height: 400 }, { width: 120, height: 80 },
  ]);

  const scanMedia = createMediaFromReference(client, ocrReference(scanRid, 'application/pdf'));
  const imageMedia = createMediaFromReference(client, ocrReference(imageRid, 'image/png'));
  const scanText = await client(transformAndWait).transformAndWait({
    media: scanMedia, transformation: { $documentToText: { $operation: { $extractTextV2: {
      $config: { $mode: 'ELECTRONIC', $format: 'TEXT', $languages: [] },
    } } } },
  });
  assert.deepEqual(await scanText.json(), ['']);

  const mixedMedia = createMediaFromReference(client, ocrReference(mixedRid, 'application/pdf'));
  const extractMode = async (mode: 'ELECTRONIC' | 'AUTO' | 'SCAN' | undefined,
                             range?: { $startPageInclusive?: number; $endPageExclusive?: number }) => {
    const output = await client(transformAndWait).transformAndWait({
      media: mixedMedia, transformation: { $documentToText: { $operation: { $extractTextV2: {
        $pageRange: range, $config: { $mode: mode, $format: 'TEXT', $languages: [{ $language: 'ENG' }] },
      } } } },
    });
    assert.equal(output.headers.get('content-type'), 'application/json');
    const pages: string[] = await output.json();
    return pages.map(page => page.trim());
  };
  const embedded = 'Page 2\n日😀\nREADABLE TEXT';
  assert.deepEqual(await extractMode('ELECTRONIC'), ['', embedded, '']);
  assert.deepEqual(await extractMode('AUTO'), [rasterLabel, embedded, secondRasterLabel]);
  assert.deepEqual(await extractMode(undefined), [rasterLabel, embedded, secondRasterLabel]);
  assert.deepEqual(await extractMode('AUTO', { $startPageInclusive: 1, $endPageExclusive: 3 }), [embedded, secondRasterLabel]);
  assert.deepEqual(await Promise.all([
    extractMode('SCAN', { $endPageExclusive: 1 }),
    extractMode('SCAN', { $startPageInclusive: 2 }),
  ]), [[rasterLabel], [secondRasterLabel]]);
  assert.deepEqual(await extractMode('SCAN', { $startPageInclusive: 2, $endPageExclusive: 2 }), []);
  const scanned = await extractMode('SCAN');
  assert.equal(scanned.length, 3);
  assert.equal(scanned[0], rasterLabel);
  assert.equal(scanned[2], secondRasterLabel);
  assert.match(scanned[1], /READABLE TEXT/i);
  assert.doesNotMatch(scanned[1], /日|😀/u);


  for (const format of ['text', 'hocr'] as const) {
    const parameters = { $outputFormat: format === 'text' ? { $text: {} } : { $hocr: {} }, $languages: [{ $language: 'ENG' as const }] };
    const transforms = [
      () => client(transformAndWait).transformAndWait({
        media: scanMedia, transformation: { $documentToText: {
          $operation: { $ocrOnPage: { $pageNumber: 0, $parameters: parameters } },
        } },
      }),
      () => client(transformAndWait).transformAndWait({
        media: imageMedia, transformation: { $imageToText: { $operation: { $ocr: { $parameters: parameters } } } },
      }),
    ];
    // Consume each response before dispatching the next transform through Miniflare.
    for (const transform of transforms) {
      const output = await transform();
      assert.equal(output.bodyUsed, false);
      assert.equal(output.status, 200);
      assert.match(output.headers.get('cache-control') ?? '', /no-store/);
      const body = await output.text();
      if (format === 'text') {
        assert.equal(output.headers.get('content-type'), 'text/plain; charset=utf-8');
        assert.equal(body.trim(), rasterLabel);
      } else {
        assert.equal(output.headers.get('content-type'), 'text/html; charset=utf-8');
        assert.equal(output.headers.get('content-security-policy'), 'sandbox');
        assert.match(body, /class='ocr_page'/);
        const words = [...body.matchAll(/class='ocrx_word'[^>]+bbox (\d+) (\d+) (\d+) (\d+)[^>]*>([^<]+)<\/span>/g)];
        assert.deepEqual(words.map(word => word[5]), ['HELLO', 'WORLD']);
        for (const [, x1, y1, x2, y2] of words) {
          assert.ok(Number(x1) < Number(x2) && Number(x2) <= ocrWidth);
          assert.ok(Number(y1) < Number(y2) && Number(y2) <= ocrHeight);
        }
      }
    }
  }

  const japaneseMedia = createMediaFromReference(client, ocrReference(japaneseRid, 'image/png'));
  const bilingualMedia = createMediaFromReference(client, ocrReference(bilingualRid, 'application/pdf'));
  const japanese = { $language: 'JPN' as const };
  const english = { $language: 'ENG' as const };
  const combinedExpected = '日本語の読み取りHELLOWORLD';
  const compactText = (value: string) => value.replace(/\s+/gu, '');
  const japaneseOutput = await client(transformAndWait).transformAndWait({
    media: japaneseMedia, transformation: { $imageToText: { $operation: {
      $ocr: { $parameters: { $languages: [japanese], $outputFormat: { $text: {} } } },
    } } },
  });
  assert.equal(japaneseOutput.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(compactText(await japaneseOutput.text()), '日本語の読み取り');

  for (const languages of [[japanese, english], [english, japanese, english]]) {
    const output = await client(transformAndWait).transformAndWait({
      media: bilingualMedia, transformation: { $documentToText: { $operation: {
        $ocrOnPage: { $pageNumber: 0, $parameters: { $languages: languages, $outputFormat: { $hocr: {} } } },
      } } },
    });
    assert.equal(output.headers.get('content-type'), 'text/html; charset=utf-8');
    const body = await output.text();
    const words = [...body.matchAll(/class='ocrx_word'[^>]+bbox (\d+) (\d+) (\d+) (\d+)[^>]*>([^<]+)<\/span>/g)];
    assert.equal(compactText(words.map(word => word[5]).join('')), combinedExpected);
    for (const [, x1, y1, x2, y2] of words) {
      assert.ok(Number(x1) < Number(x2) && Number(x2) <= bilingualRaster.width);
      assert.ok(Number(y1) < Number(y2) && Number(y2) <= bilingualRaster.height);
    }
  }

  for (const mode of ['SCAN', 'AUTO'] as const) {
    const output = await client(transformAndWait).transformAndWait({
      media: bilingualMedia, transformation: { $documentToText: { $operation: {
        $extractTextV2: { $config: { $mode: mode, $format: 'TEXT', $languages: [japanese, english] } },
      } } },
    });
    assert.equal(output.headers.get('content-type'), 'application/json');
    const pages: string[] = await output.json();
    assert.deepEqual(pages.map(compactText), [combinedExpected]);
  }

  const item = (rid: string) => origin + '/api/v2/mediasets/' + mediaSetRid + '/items/' + rid;
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  for (const [rid, type, operation, status, state] of [
    [scanRid, 'documentToText', { type: 'ocrOnPage', pageNumber: 1, parameters: { outputFormat: { type: 'text' }, languages: [] } }, 200, 'FAILED'],
    [scanRid, 'documentToText', { type: 'ocrOnPage', pageNumber: 0, parameters: { outputFormat: { type: 'text' }, languages: [{ type: 'language', language: 'KOR' }] } }, 400, 'UnsupportedMediaTransformation'],
    [scanRid, 'imageToText', { type: 'ocr', parameters: { outputFormat: { type: 'text' }, languages: [] } }, 400, 'UnsupportedMediaTransformation'],
  ] as const) {
    const output = await mf.dispatchFetch(item(rid) + '/transform?preview=true', {
      method: 'POST', headers, body: JSON.stringify({ transformation: { type, operation } }),
    });
    assert.equal(output.status, status);
    const info = await output.json();
    assert.equal(info.status ?? info.errorName, state);
  }

  for (const [rid, operation, expectedStatus, jobState] of [
    [mediaItemRid, { type: 'renderPage', pageNumber: 5 }, 200, 'FAILED'],
    [brokenRid, { type: 'renderPage' }, 200, 'FAILED'],
    [mediaItemRid, { type: 'renderPage', width: 4096, height: 4096 }, 200, 'FAILED'],
    [mediaItemRid, { type: 'renderPage', pageNumber: -1 }, 400, 'InvalidArgument'],
    [mediaItemRid, { type: 'renderPageToFitBoundingBox', width: 50 }, 400, 'InvalidArgument'],
  ] as const) {
    const output = await mf.dispatchFetch(item(rid) + '/transform?preview=true', {
      method: 'POST', headers, body: JSON.stringify({ transformation: { type: 'documentToImage', encoding: { type: 'png' }, operation } }),
    });
    assert.equal(output.status, expectedStatus);
    const info = await output.json();
    assert.equal(info.status ?? info.errorName, jobState);
  }
  for (const [rid, range, config, status, state] of [
    [mediaItemRid, { startPageInclusive: 0, endPageExclusive: 6 }, { mode: 'ELECTRONIC', languages: [] }, 200, 'FAILED'],
    [brokenRid, undefined, { mode: 'ELECTRONIC', languages: [] }, 200, 'FAILED'],
    [mediaItemRid, { startPageInclusive: 3, endPageExclusive: 1 }, { mode: 'ELECTRONIC', languages: [] }, 400, 'InvalidArgument'],
    [mediaItemRid, { startPageInclusive: -1 }, { mode: 'ELECTRONIC', languages: [] }, 400, 'InvalidArgument'],
    [mediaItemRid, undefined, { mode: 'SCAN', format: 'TEXT', languages: [{ type: 'language', language: 'KOR' }] }, 400, 'UnsupportedMediaTransformation'],
    [mediaItemRid, undefined, { mode: 'ELECTRONIC', format: 'MARKDOWN', languages: [] }, 400, 'UnsupportedMediaTransformation'],
  ] as const) {
    const output = await mf.dispatchFetch(item(rid) + '/transform?preview=true', {
      method: 'POST', headers, body: JSON.stringify({ transformation: {
        type: 'documentToText', operation: { type: 'extractTextV2', pageRange: range, config },
      } }),
    });
    assert.equal(output.status, status);
    const info = await output.json();
    assert.equal(info.status ?? info.errorName, state);
  }

  const raw = (rid: string, startPageInclusive: number, endPageExclusive: number, strictlyEnforceEndPage: unknown) =>
    mf.dispatchFetch(item(rid) + '/transform?preview=true', {
      method: 'POST', headers, body: JSON.stringify({ transformation: {
        type: 'documentToDocument', encoding: { type: 'pdf' },
        operation: { type: 'slicePdfRange', startPageInclusive, endPageExclusive, strictlyEnforceEndPage },
      } }),
    });
  for (const [start, end, strict] of [[-1, 2, false], [1, 1, false], [1, 2.5, false], [1, 2, 'true']] as const) {
    const output = await raw(mediaItemRid, start, end, strict);
    assert.equal(output.status, 400);
    assert.equal((await output.json()).errorName, 'InvalidArgument');
  }
  for (const [rid, start, end, strict] of [[mediaItemRid, 1, 6, true], [mediaItemRid, 5, 6, false], [brokenRid, 0, 1, true]] as const) {
    const output = await raw(rid, start, end, strict);
    assert.equal(output.status, 200);
    const job = await output.json();
    assert.equal(job.status, 'FAILED');
    const result = await mf.dispatchFetch(item(rid) + '/transformationJobs/' + job.jobId + '/result?preview=true', { headers });
    assert.equal(result.status, 400);
    assert.equal((await result.json()).errorName, 'TransformationJobNotSuccessful');
  }
});

test('official OSDK transforms authorized Media Set images and reopens results after restart', { timeout: 20000 }, async t => {
  const origin = 'https://yataverse.com';
  const ontology = 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222';
  const mediaSetRid = 'ri.mio.main.media-set.transform-fixture';
  const mediaSetViewRid = 'ri.mio.main.view.transform-fixture';
  const pixels = [
    [255, 0, 0, 255], [0, 255, 0, 128], [0, 0, 255, 255], [255, 255, 0, 255],
    [0, 255, 255, 255], [255, 0, 255, 255], [65, 75, 85, 255], [15, 20, 25, 255],
  ];
  const png = Uint8Array.from(encodePng({ width: 4, height: 2, data: Uint8Array.from(pixels.flat()), channels: 4 }));
  const itemRid = (name: string) => 'ri.mio.main.media-item.' + name;
  const reference = (name: string) => ({
    mimeType: 'image/png', reference: { type: 'mediaSetViewItem' as const,
      mediaSetViewItem: { mediaSetRid, mediaSetViewRid, mediaItemRid: itemRid(name) } },
  });
  const snapshot = buildOntologySnapshot({
    id: 'transform-media',
    objectTypes: [{ id: 'Picture', key: ['id'], attributes: { id: 'string', media: 'mediaReference' } }],
    connectors: [{ id: 'images', objectType: 'Picture' }],
    facts: ['source', 'corrupt'].map(id => ({ connectorId: 'images', id, media: reference(id) })),
    mediaItems: ['source', 'corrupt'].map(name => ({
      mediaSetRid, mediaItemRid: itemRid(name), mediaSetViewRids: [mediaSetViewRid],
      mediaType: 'image/png', bytes: name === 'source' ? png : Uint8Array.of(1, 2, 3),
    })),
  });
  const second = { ...carReader, clientId: 'transform-other' };
  const restricted = { ...carReader, clientId: 'transform-restricted' };
  const noSource = { view: { rows: [{ objectType: 'Picture', primaryKey: 'corrupt', properties: ['media'] }] } };
  const fixture = await privateCarFixture(ontology, snapshot);
  const acl = (reader = carReader) => JSON.stringify({
    [snapshot.basisCid]: [reader, second, { ...restricted, ...noSource }],
  });
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (identity = carReader, scope = 'api:mediasets-read api:mediasets-transform') =>
    new SignJWT({ scope, client_id: identity.clientId }).setProtectedHeader({ alg: 'ES256', kid: 'media-transform', typ: 'at+jwt' })
      .setIssuer('https://auth.awai.network').setAudience(origin).setSubject(identity.subject)
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const token = await issue();
  const otherToken = await issue(second);
  const restrictedToken = await issue(restricted);
  const readOnly = await issue(carReader, 'api:mediasets-read');
  const transformOnly = await issue(carReader, 'api:mediasets-transform');
  const b2 = fakeB2();
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const jobPrefix = '/bucket/ipld/foundry-media-transformations/';
  const signedWrites: { path: string; size: number }[] = [];
  const outbound = b2.outbound;
  let corruptReadback = false;
  b2.outbound = async request => {
    const path = new URL(request.url).pathname;
    if (!path.startsWith(jobPrefix)) return outbound(request);
    if (request.method === 'PUT') {
      assert.equal(request.headers.get('content-type'), 'application/jose');
      assert.equal(request.headers.get('cache-control'), 'no-store');
      assert.match(request.headers.get('authorization') ?? '', /^AWS4-HMAC-SHA256 /);
      const encrypted = Buffer.from(await request.clone().arrayBuffer());
      assert.equal(request.headers.get('x-amz-content-sha256'), createHash('sha256').update(encrypted).digest('hex'));
      signedWrites.push({ path, size: encrypted.length });
    }
    if (request.method === 'GET' && corruptReadback) return new Response('corrupted fixture');
    return outbound(request);
  };
  const bindings = {
    ...fixture.configuration, FOUNDRY_PRIVATE_SNAPSHOTS: acl(),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'media-transform' }] }),
    FOUNDRY_MEDIA_TRANSFORM_KEY: randomBytes(32).toString('base64url'),
  };
  let { mf } = await start(bindings, b2);
  t.after(() => mf.dispose());
  const item = (name: string) => '/api/v2/mediasets/' + mediaSetRid + '/items/' + itemRid(name);
  const calls: { path: string; json?: { jobId: string; status: string } }[] = [];
  let grant = token;
  let revokeAfterStart = false;
  const sdk = createClient(origin, ontology, async () => grant, undefined, async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const response = await mf.dispatchFetch(url, {
      method: request.method, headers: Object.fromEntries(request.headers),
      ...(request.method === 'POST' ? { body: await request.text() } : {}),
    });
    if (revokeAfterStart && response.ok && url.pathname.endsWith('/transform')) grant = readOnly;
    calls.push({
      path: url.pathname, ...(url.pathname.endsWith('/transform') ? { json: await response.clone().json() } : {}),
    });
    return response;
  });
  const raw = (path: string, bearer: string, body?: unknown, preview = true) =>
    mf.dispatchFetch(origin + path + (preview ? '?preview=true' : ''), {
      headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    });
  const startPath = item('source') + '/transform';
  const image = { transformation: { type: 'image', encoding: { type: 'png' }, operations: [{ type: 'resize', width: 2, height: 3 }] } };
  for (const bearer of [readOnly, transformOnly]) {
    assert.equal((await raw(startPath, bearer, image)).status, 403);
  }
  assert.equal((await raw(startPath, restrictedToken, image)).status, 404);
  assert.equal((await raw(startPath, token, image, false)).status, 400);
  const unsupported = await raw(startPath, token, { transformation: { type: 'audioToText', operation: { type: 'transcribe' } } });
  assert.equal(unsupported.status, 400);
  assert.equal((await unsupported.json()).errorName, 'UnsupportedMediaTransformation');

  const transform = (name: string) => sdk(transformAndWait).transformAndWait({
    media: createMediaFromReference(sdk, reference(name)),
    transformation: { $image: { $encoding: 'png', $operations: [{ $resize: { $width: 2, $height: 3 } }] } },
  });
  for (const limited of [readOnly, transformOnly]) {
    grant = limited;
    await assert.rejects(transform('source'), { statusCode: 403, errorName: 'TransformMediaItemPermissionDenied' });
    assert.deepEqual(calls.splice(0).map(call => call.path), [startPath]);
    assert.equal(signedWrites.length, 0);
  }
  grant = token;
  const result = await transform('source');
  assert.equal(result.headers.get('content-type'), 'image/png');
  assert.match(result.headers.get('cache-control') ?? '', /no-store/);
  const bytes = Buffer.from(await result.arrayBuffer());
  assert.deepEqual(bytes.subarray(0, 8), Buffer.from(png).subarray(0, 8));
  assert.equal(bytes.readUInt32BE(16), 2);
  assert.equal(bytes.readUInt32BE(20), 3);
  assert.notDeepEqual(bytes, Buffer.from(png));
  const started = calls[0].json!;
  assert.equal(started.status, 'SUCCESSFUL');
  const statusPath = item('source') + '/transformationJobs/' + started.jobId;
  assert.deepEqual(calls.map(call => call.path), [startPath, statusPath + '/result']);
  assert.deepEqual(await (await raw(statusPath, transformOnly)).json(), started);
  assert.equal((await raw(statusPath + '/result', readOnly)).status, 403);
  assert.equal((await raw(statusPath, otherToken)).status, 404);
  assert.equal((await raw(statusPath + '/result', restrictedToken)).status, 404);
  assert.equal((await raw(statusPath.replace(itemRid('source'), itemRid('corrupt')) + '/result', token)).status, 404);

  // A completed job goes straight to /result. The failed image triggers a status read.
  revokeAfterStart = true;
  for (const [name, status, suffix, errorName] of [
    ['source', 'SUCCESSFUL', '/result', 'GetTransformationJobResultPermissionDenied'],
    ['corrupt', 'FAILED', '', 'GetTransformationJobStatusPermissionDenied'],
  ] as const) {
    grant = token;
    const before = calls.length;
    await assert.rejects(transform(name), { statusCode: 403, errorName });
    const job = calls[before].json!;
    assert.equal(job.status, status);
    const jobPath = item(name) + '/transformationJobs/' + job.jobId;
    assert.deepEqual(calls.slice(before).map(call => call.path), [item(name) + '/transform', jobPath + suffix]);
    assert.deepEqual(await (await raw(jobPath, transformOnly)).json(), job);
  }
  revokeAfterStart = false;
  grant = token;

  const failure = await (await raw(item('corrupt') + '/transform', token, image)).json();
  assert.equal(failure.status, 'FAILED');
  const failurePath = item('corrupt') + '/transformationJobs/' + failure.jobId;
  assert.deepEqual(await (await raw(failurePath, token)).json(), failure);
  assert.equal((await raw(failurePath + '/result', token)).status, 400);

  const rotateResult = await sdk(transformAndWait).transformAndWait({
    media: createMediaFromReference(sdk, reference('source')),
    transformation: { $image: { $encoding: 'png', $operations: [{ $rotate: { $angle: 'DEGREE_90' } }] } },
  });
  const rotated = Buffer.from(await rotateResult.arrayBuffer());
  assert.equal(rotated.readUInt32BE(16), 2);
  assert.equal(rotated.readUInt32BE(20), 4);

  const crop = { $crop: { $xOffset: 1, $yOffset: 0, $width: 2, $height: 2 } };
  const rotate = { $rotate: { $angle: 'DEGREE_90' as const } };
  for (const [operations, expected, size] of [
    [[crop], [1, 2, 5, 6], [2, 2]],
    [[crop, rotate], [5, 1, 6, 2], [2, 2]],
    [[rotate, { $crop: { $xOffset: 0, $yOffset: 1, $width: 1, $height: 2 } }], [5, 6], [1, 2]],
    [[crop, { $crop: { $xOffset: 1, $yOffset: 1, $width: 1, $height: 1 } }], [6], [1, 1]],
  ] as const) {
    const output = await sdk(transformAndWait).transformAndWait({
      media: createMediaFromReference(sdk, reference('source')),
      transformation: { $image: { $encoding: 'png', $operations: [...operations] } },
    });
    assert.equal(output.status, 200);
    const decoded = decodePng(await output.arrayBuffer(), { checkCrc: true });
    assert.deepEqual([decoded.width, decoded.height], size);
    assert.deepEqual([...decoded.data], expected.flatMap(index => pixels[index]));
  }
  const croppedWebp = await sdk(transformAndWait).transformAndWait({
    media: createMediaFromReference(sdk, reference('source')),
    transformation: { $image: { $encoding: 'webp', $operations: [crop] } },
  });
  assert.equal(croppedWebp.headers.get('content-type'), 'image/webp');
  assert.equal(Buffer.from(await croppedWebp.arrayBuffer()).toString('ascii', 8, 12), 'WEBP');

  const cropRequest = (xOffset: number, width: number) => ({
    transformation: { type: 'image', encoding: { type: 'png' }, operations: [
      { type: 'crop', xOffset, yOffset: 0, width, height: 2 },
    ] },
  });
  for (const xOffset of [-1, 0.5, 2 ** 31]) {
    const response = await raw(startPath, token, cropRequest(xOffset, 2));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).errorName, 'InvalidArgument');
  }
  const outside = await raw(startPath, token, cropRequest(3, 2));
  assert.equal(outside.status, 200);
  const outsideJob = await outside.json();
  assert.equal(outsideJob.status, 'FAILED');
  assert.equal((await raw(item('source') + '/transformationJobs/' + outsideJob.jobId + '/result', token)).status, 400);

  const compound = await sdk(transformAndWait).transformAndWait({
    media: createMediaFromReference(sdk, reference('source')),
    transformation: { $image: { $encoding: 'png', $operations: [
      { $resize: { $width: 2, $height: 3 } },
      { $resizeToFitBoundingBox: { $width: 4, $height: 3 } },
    ] } },
  });
  const ordered = Buffer.from(await compound.arrayBuffer());
  assert.equal(ordered.readUInt32BE(16), 2);
  assert.equal(ordered.readUInt32BE(20), 3);
  for (const [encoding, mime] of [['jpg', 'image/jpeg'], ['webp', 'image/webp']] as const) {
    const encoded = await sdk(transformAndWait).transformAndWait({
      media: createMediaFromReference(sdk, reference('source')),
      transformation: { $image: { $encoding: encoding, $operations: [] } },
    });
    assert.equal(encoded.headers.get('content-type'), mime);
    const output = Buffer.from(await encoded.arrayBuffer());
    if (encoding === 'jpg') assert.deepEqual([...output.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    else assert.equal(output.toString('ascii', 8, 12), 'WEBP');
  }

  const { decode: decodeToneTiff } = await import('tiff');
  const grayPixels = [76, 150, 29, 226, 179, 105, 73, 19];
  const alpha = pixels.map(pixel => pixel[3]);
  const pixelPairs = (samples: number[]) => samples.flatMap((sample, index) => [sample, alpha[index]]);
  const gray = { $grayscale: {} } as const;
  const binary = { $contrast: { $contrastType: { $binarize: { $threshold: 150 } } } } as const;
  const equalize = { $contrast: { $contrastType: { $equalize: {} } } } as const;
  const rayleigh = { $contrast: { $contrastType: { $rayleigh: { $sigma: 0.5 } } } } as const;
  const tones = async ($operations: (typeof gray | typeof binary | typeof equalize | typeof rayleigh)[],
    $encoding: 'png' | 'tiff' = 'png') => sdk(transformAndWait).transformAndWait({
      media: createMediaFromReference(sdk, reference('source')),
      transformation: { $image: { $encoding, $operations } },
    });
  const grayResult = decodePng(await (await tones([gray])).arrayBuffer());
  assert.deepEqual([grayResult.width, grayResult.height, grayResult.channels], [4, 2, 2]);
  assert.deepEqual([...grayResult.data], pixelPairs(grayPixels));
  const binaryResult = decodePng(await (await tones([gray, binary])).arrayBuffer());
  assert.deepEqual([...binaryResult.data], pixelPairs([0, 255, 0, 255, 255, 0, 0, 0]));
  const equalized = decodePng(await (await tones([equalize])).arrayBuffer());
  assert.deepEqual([...equalized.data], pixelPairs([109, 182, 36, 255, 219, 146, 73, 0]));
  const rayleighResult = decodePng(await (await tones([rayleigh])).arrayBuffer());
  assert.deepEqual([...rayleighResult.data], pixelPairs([135, 202, 71, 255, 252, 166, 105, 0]));

  const tiffReply = await tones([gray], 'tiff');
  assert.equal(tiffReply.headers.get('content-type'), 'image/tiff');
  const [grayTiff] = decodeToneTiff(await tiffReply.arrayBuffer());
  assert.deepEqual([grayTiff.width, grayTiff.height, grayTiff.samplesPerPixel, grayTiff.alpha], [4, 2, 2, true]);
  assert.deepEqual([...grayTiff.data], pixelPairs(grayPixels));

  const invalidTone = (contrastType: unknown) => raw(startPath, token, {
    transformation: { type: 'image', encoding: { type: 'png' }, operations: [{ type: 'contrast', contrastType }] },
  });
  for (const value of [
    { type: 'binarize', threshold: -1 }, { type: 'binarize', threshold: 256 }, { type: 'binarize', threshold: 1.5 },
    { type: 'rayleigh', sigma: 0 }, { type: 'rayleigh', sigma: 1.01 },
  ]) {
    const response = await invalidTone(value);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).errorName, 'InvalidArgument');
  }

  const storedKey = jobPrefix + started.jobId;
  const stored = b2.objects.get(storedKey);
  assert.ok(stored);
  const envelope = Buffer.from(stored).toString('utf8');
  assert.equal(envelope.split('.').length, 5);
  assert.doesNotMatch(envelope, /transform-fixture|car-reader|image\/png/);
  assert.deepEqual(signedWrites[0], { path: storedKey, size: stored.byteLength });

  const parallel = await Promise.all([raw(startPath, token, image), raw(startPath, token, image)]);
  const completed = await Promise.all(parallel.map(response => response.json()));
  assert.ok(completed.every(job => job.status === 'SUCCESSFUL'));
  assert.equal(new Set([started.jobId, ...completed.map(job => job.jobId)]).size, 3);

  corruptReadback = true;
  const corrupted = await raw(startPath, token, image);
  assert.equal(corrupted.status, 503);
  assert.equal((await corrupted.json()).errorName, 'MediaTransformationStorageUnavailable');
  corruptReadback = false;
  assert.equal((await (await raw(startPath, token, image)).json()).status, 'SUCCESSFUL');

  // A ciphertext copied to another job key must not be opened as that job.
  const otherKey = jobPrefix + completed[0].jobId;
  const other = b2.objects.get(otherKey);
  assert.ok(other);
  b2.objects.set(otherKey, stored);
  const substituted = await raw(item('source') + '/transformationJobs/' + completed[0].jobId, token);
  assert.equal(substituted.status, 503);
  assert.equal((await substituted.json()).errorName, 'MediaTransformationStorageUnavailable');
  b2.objects.set(otherKey, other);
  assert.ok(!b2.objects.has('/bucket/ipld/' + started.jobId));
  await mf.dispose();

  ({ mf } = await start(bindings, b2));
  assert.deepEqual(Buffer.from(await (await raw(statusPath + '/result', transformOnly)).arrayBuffer()), bytes);
  await mf.dispose();

  ({ mf } = await start({ ...bindings, FOUNDRY_PRIVATE_SNAPSHOTS: acl({ ...carReader, ...noSource }) }, b2));
  assert.equal((await raw(statusPath, token)).status, 404);
  assert.equal((await raw(statusPath + '/result', token)).status, 404);
});

test('official OSDK extracts EML bodies and MIME attachments by the full metadata index', { timeout: 20000 }, async t => {
  const origin = 'https://yataverse.com';
  const ontology = 'ri.ontology.main.ontology.abcd7777-8888-4444-aaaa-bbbbccccdddd';
  const mediaSetRid = 'ri.mio.main.media-set.email-fixture';
  const mediaSetViewRid = 'ri.mio.main.view.email-fixture';
  const mediaItemRid = (name: string) => 'ri.mio.main.media-item.email-' + name;
  const reference = (name: string) => ({
    mimeType: 'message/rfc822', reference: {
      type: 'mediaSetViewItem' as const, mediaSetViewItem: { mediaSetRid, mediaSetViewRid, mediaItemRid: mediaItemRid(name) },
    },
  });
  const enc = new TextEncoder();
  const attachment = Uint8Array.of(0, 2, 127, 128, 250, 255, 10);
  const forwarded = 'From: nested@example.invalid\r\nSubject: Nested\r\n\r\nThis is the attached email.\r\n';
  const eml = [
    'From: =?UTF-8?Q?Jos=C3=A9_Example?= <sender@example.invalid>',
    'To: Team: Alice <alice@example.invalid>, bob@example.invalid;',
    'Cc: Carol <carol@example.invalid>',
    'Date: Sat, 12 Dec 2026 10:25:00 +0900',
    'Subject: =?UTF-8?Q?Caf=C3=A9_mail?=',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary=outer',
    '',
    '--outer',
    'Content-Type: multipart/alternative; boundary=alternative',
    '',
    '--alternative',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Plain caf=C3=A9.',
    '--alternative',
    'Content-Type: text/html; charset=UTF-8',
    '',
    '<p>HTML <b>日本語</b></p>',
    '--alternative--',
    '--outer',
    'Content-Type: application/octet-stream',
    "Content-Disposition: attachment; filename*=UTF-8''%E8%B3%87%E6%96%99.bin",
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(attachment).toString('base64'),
    '--outer',
    'Content-Type: text/plain',
    'Content-Disposition: attachment; filename=small.txt',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from('second part').toString('base64'),
    '--outer',
    'Content-Type: message/rfc822',
    'Content-Disposition: attachment; filename=forwarded.eml',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(forwarded).toString('base64'),
    '--outer--',
    '',
  ].join('\r\n');
  const files = {
    main: enc.encode(eml),
    html: enc.encode('From: sender@example.invalid\r\nContent-Type: text/html\r\n\r\n<p>HTML <b>only</b></p>\r\n'),
    plain: enc.encode('From: sender@example.invalid\r\nContent-Type: text/plain\r\n\r\n1 < 2 & 3 > 2\r\n'),
    invalid: enc.encode('This is not an EML document.'),
  };
  const snapshot = buildOntologySnapshot({
    id: 'email-fixture',
    objectTypes: [{ id: 'Email', key: ['id'], attributes: { id: 'string', media: 'mediaReference' } }],
    connectors: [{ id: 'mail', objectType: 'Email' }],
    facts: Object.keys(files).map(id => ({ connectorId: 'mail', id, media: reference(id) })),
    mediaItems: Object.entries(files).map(([name, bytes]) => ({
      mediaSetRid, mediaItemRid: mediaItemRid(name), mediaSetViewRids: [mediaSetViewRid], mediaType: 'message/rfc822', bytes,
    })),
  });
  const fixture = await privateCarFixture(ontology, snapshot);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = await new SignJWT({ scope: 'api:mediasets-read api:mediasets-transform', client_id: carReader.clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'email-fixture', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience(origin).setSubject(carReader.subject)
    .setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const b2 = fakeB2();
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const { mf } = await start({
    ...fixture.configuration,
    FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({ [snapshot.basisCid]: [carReader] }),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'email-fixture' }] }),
    FOUNDRY_MEDIA_TRANSFORM_KEY: randomBytes(32).toString('base64url'),
  }, b2);
  t.after(() => mf.dispose());
  const client = createClient(origin, ontology, async () => token, undefined, async (input, init) => {
    const req = new Request(input, init);
    return mf.dispatchFetch(req.url, {
      method: req.method, headers: Object.fromEntries(req.headers), body: await req.text() || undefined,
    });
  });

  const media = createMediaFromReference(client, reference('main'));
  const { itemMetadata } = await media.fetchFullMetadata!();
  assert.equal(itemMetadata.type, 'email');
  assert.equal(itemMetadata.format, 'EML');
  assert.equal(itemMetadata.date, '2026-12-12T01:25:00.000Z');
  assert.equal(itemMetadata.subject, 'Café mail');
  assert.deepEqual(itemMetadata.sender, [{ emailAddress: 'sender@example.invalid', displayName: 'José Example' }]);
  assert.deepEqual(itemMetadata.to, [{
    type: 'group', group: { groupName: 'Team', mailboxes: [
      { emailAddress: 'alice@example.invalid', displayName: 'Alice' }, { emailAddress: 'bob@example.invalid' },
    ] },
  }]);
  assert.equal(itemMetadata.attachmentCount, 3);
  assert.deepEqual(itemMetadata.attachments, [
    { attachmentIndex: 0, mimeType: 'application/octet-stream', fileName: '資料.bin' },
    { attachmentIndex: 1, mimeType: 'text/plain', fileName: 'small.txt' },
    { attachmentIndex: 2, mimeType: 'message/rfc822', fileName: 'forwarded.eml' },
  ]);

  for (const [name, format, expected] of [
    ['main', 'TEXT', 'Plain café.'],
    ['main', 'HTML', '<p>HTML <b>日本語</b></p>'],
    ['html', 'TEXT', 'HTML only'],
    ['plain', 'HTML', '<pre>1 &lt; 2 &amp; 3 &gt; 2\n</pre>'],
  ] as const) {
    const output = await client(transformAndWait).transformAndWait({
      media: createMediaFromReference(client, reference(name)),
      transformation: { $emailToText: { $operation: { $getEmailBody: { $outputFormat: format } } } },
    });
    assert.equal(output.headers.get('content-type'), format === 'HTML' ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8');
    assert.equal(output.headers.get('content-security-policy'), 'sandbox');
    const body = (await output.text()).trimEnd();
    assert.equal(body, expected);
    assert.doesNotMatch(body, /attached email|second part/);
  }

  for (const [part, expected] of [
    [itemMetadata.attachments[0], attachment],
    [itemMetadata.attachments[1], enc.encode('second part')],
    [itemMetadata.attachments[2], enc.encode(forwarded)],
  ] as const) {
    const output = await client(transformAndWait).transformAndWait({
      media, transformation: { $emailToAttachment: { $operation: { $getEmailAttachment: {
        $attachmentIndex: part.attachmentIndex, $mimeType: part.mimeType.toUpperCase(),
      } } } },
    });
    assert.equal(output.headers.get('content-type'), part.mimeType);
    assert.equal(output.headers.get('content-disposition'), 'attachment');
    assert.deepEqual(new Uint8Array(await output.arrayBuffer()), expected);
  }

  for (const [index, mimeType, status, state] of [
    [-1, 'application/octet-stream', 400, 'InvalidArgument'],
    [0, 'text/plain', 200, 'FAILED'],
    [3, 'text/plain', 200, 'FAILED'],
  ] as const) {
    const output = await mf.dispatchFetch(origin + '/api/v2/mediasets/' + mediaSetRid + '/items/' + mediaItemRid('main') + '/transform?preview=true', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ transformation: { type: 'emailToAttachment', operation: { type: 'getEmailAttachment', attachmentIndex: index, mimeType } } }),
    });
    assert.equal(output.status, status);
    const result = await output.json();
    assert.equal(result.status ?? result.errorName, state);
  }
  const invalid = await createMediaFromReference(client, reference('invalid')).fetchFullMetadata!();
  assert.equal(invalid.itemMetadata.type, 'untyped');
});

test('official OSDK converts a named spreadsheet sheet to JSON', { timeout: 20000 }, async t => {
  const origin = 'https://yataverse.com';
  const ontology = 'ri.ontology.main.ontology.9548de38-836d-4082-b872-4e4acd5da78f';
  const mediaSetRid = 'ri.mio.main.media-set.sheet-json-fixture';
  const mediaSetViewRid = 'ri.mio.main.view.sheet-json-fixture';
  const workbookMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const mediaItemRid = (name: string) => 'ri.mio.main.media-item.sheet-json-' + name;
  const reference = (name: string, mimeType = workbookMime) => ({
    mimeType, reference: {
      type: 'mediaSetViewItem' as const, mediaSetViewItem: { mediaSetRid, mediaSetViewRid, mediaItemRid: mediaItemRid(name) },
    },
  });
  const { utils, write } = await import('xlsx-republish');
  const book = utils.book_new();
  book.Props = { Title: 'Published sheet', Author: 'Fixture author' };
  const sheetName = '売上 明細';
  const date = new Date('2026-11-10T00:00:00Z');
  const sheet = utils.aoa_to_sheet([
    [null, '項目', '値'],
    [null, '0012', true, 42.25],
    [],
    [null, 0, false, date],
    [null, '結合ヘッダー'],
  ], { cellDates: true });
  sheet.E4 = { t: 'n', f: '2+3', v: 5 };
  sheet['!ref'] = 'B1:E5';
  sheet['!merges'] = [utils.decode_range('B5:D5')];
  utils.book_append_sheet(book, sheet, sheetName);
  utils.book_append_sheet(book, utils.aoa_to_sheet([['decoy']]), 'Other');
  const workbook = new Uint8Array(write(book, { type: 'array', bookType: 'xlsx', compression: true, cellDates: true }));
  const csv = new TextEncoder().encode('Label,ID,Note\r\n"comma,field",0012,"first\r\nsecond"\r\nShort\r\n');
  const snapshot = buildOntologySnapshot({
    id: 'sheet-json-fixture',
    objectTypes: [{ id: 'Spreadsheet', key: ['id'], attributes: { id: 'string', media: 'mediaReference' } }],
    connectors: [{ id: 'sheets', objectType: 'Spreadsheet' }],
    facts: [
      { connectorId: 'sheets', id: 'workbook', media: reference('workbook') },
      { connectorId: 'sheets', id: 'csv', media: reference('csv', 'text/csv') },
    ],
    mediaItems: [
      { mediaSetRid, mediaItemRid: mediaItemRid('workbook'), mediaSetViewRids: [mediaSetViewRid], mediaType: workbookMime, bytes: workbook },
      { mediaSetRid, mediaItemRid: mediaItemRid('csv'), mediaSetViewRids: [mediaSetViewRid], mediaType: 'text/csv', bytes: csv },
    ],
  });
  const fixture = await privateCarFixture(ontology, snapshot);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = await new SignJWT({ scope: 'api:mediasets-read api:mediasets-transform', client_id: carReader.clientId })
    .setProtectedHeader({ alg: 'ES256', kid: 'sheets', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience(origin).setSubject(carReader.subject)
    .setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const b2 = fakeB2();
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const { mf } = await start({
    ...fixture.configuration,
    FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({ [snapshot.basisCid]: [carReader] }),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'sheets' }] }),
    FOUNDRY_MEDIA_TRANSFORM_KEY: randomBytes(32).toString('base64url'),
  }, b2);
  t.after(() => mf.dispose());
  const client = createClient(origin, ontology, async () => token, undefined, async (input, init) => {
    const req = new Request(input, init);
    return mf.dispatchFetch(req.url, {
      method: req.method, headers: Object.fromEntries(req.headers), body: await req.text() || undefined,
    });
  });
  const excelMedia = createMediaFromReference(client, reference('workbook'));
  const csvMedia = createMediaFromReference(client, reference('csv', 'text/csv'));
  const { itemMetadata: xlsxMetadata } = await excelMedia.fetchFullMetadata!();
  assert.equal(xlsxMetadata.type, 'spreadsheet');
  assert.equal(xlsxMetadata.format, 'XLSX');
  assert.deepEqual(xlsxMetadata.sheetNames, [sheetName, 'Other']);
  assert.equal(xlsxMetadata.title, 'Published sheet');
  const { itemMetadata: csvMetadata } = await csvMedia.fetchFullMetadata!();
  assert.equal(csvMetadata.type, 'spreadsheet');
  assert.equal(csvMetadata.format, 'CSV');
  assert.deepEqual(csvMetadata.sheetNames, ['Sheet1']);

  const convert = async (media: typeof excelMedia, name: string) => {
    const output = await client(transformAndWait).transformAndWait({
      media, transformation: { $spreadsheetToText: { $operation: { $convertSheetToJson: { $sheetName: name } } } },
    });
    assert.equal(output.headers.get('content-type'), 'application/json');
    assert.match(output.headers.get('cache-control') ?? '', /no-store/);
    return await output.json();
  };
  assert.deepEqual(await convert(excelMedia, sheetName), {
    table: [
      [null, '項目', '値', null, null],
      [null, '0012', true, 42.25, null],
      [null, null, null, null, null],
      [null, 0, false, date.toISOString(), 5],
      [null, '結合ヘッダー', null, null, null],
    ],
    merged_cells: ['B5:D5'],
  });
  assert.deepEqual(await convert(excelMedia, 'Other'), { table: [['decoy']], merged_cells: [] });
  assert.deepEqual(await convert(csvMedia, 'Sheet1'), {
    table: [['Label', 'ID', 'Note'], ['comma,field', '0012', 'first\r\nsecond'], ['Short', null, null]],
    merged_cells: [],
  });

  for (const [name, status, state] of [['', 400, 'InvalidArgument'], ['missing', 200, 'FAILED']] as const) {
    const output = await mf.dispatchFetch(origin + '/api/v2/mediasets/' + mediaSetRid + '/items/' + mediaItemRid('workbook') + '/transform?preview=true', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ transformation: {
        type: 'spreadsheetToText', operation: { type: 'convertSheetToJson', sheetName: name },
      } }),
    });
    assert.equal(output.status, status);
    const result = await output.json();
    assert.equal(result.status ?? result.errorName, state);
  }
});

test('official OSDK uploads Media Set bytes through Actions and keeps committed references after expiry', { timeout: 25000 }, async t => {
  const origin = 'https://yataverse.com';
  const ontology = 'ri.ontology.main.ontology.8f6154b4-9b65-42d7-a0f0-ef0402f63960';
  const type = { type: 'object', apiName: 'Picture' } as const;
  const add = { type: 'action', apiName: 'add-picture' } as const;
  const merge = { type: 'action', apiName: 'merge-pictures' } as const;
  const snapshot = buildOntologySnapshot({
    id: 'upload-media',
    objectTypes: [{ id: type.apiName, key: ['id'], attributes: { id: 'string', media: 'mediaReference' } }],
    connectors: [{ id: 'images', objectType: type.apiName }],
    facts: [{ connectorId: 'images', id: 'baseline', media: null }],
    actionTypes: {
      [add.apiName]: {
        apiName: add.apiName, displayName: 'Add picture', criteria: [], parameterOrdering: ['id', 'media'],
        parameters: { id: { dataType: { type: 'string' }, required: true }, media: { dataType: { type: 'mediaReference' }, required: true } },
        rules: [{ type: 'addObject', objectType: type.apiName, propertyValues: {
          id: { type: 'parameterId', parameterId: 'id' }, media: { type: 'parameterId', parameterId: 'media' },
        } }],
      },
      [merge.apiName]: {
        apiName: merge.apiName, displayName: 'Merge pictures', criteria: [], parameterOrdering: ['scenario'],
        parameters: { scenario: { dataType: { type: 'scenarioReference' }, required: true } },
        rules: [{ type: 'applyScenario', scenarioParameter: 'scenario', objectTypes: [type.apiName] }],
      },
    },
  });
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (subject: string, clientId: string, scope: string) => new SignJWT({ scope, client_id: clientId })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'media-upload' })
    .setIssuer('https://auth.awai.network').setAudience(origin).setSubject(subject)
    .setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const read = 'api:ontologies-read api:mediasets-read';
  const writer = await issue('writer', 'writer', read + ' api:ontologies-write');
  const alternate = await issue('writer', 'alternate', read + ' api:ontologies-write');
  const reader = await issue('reader', 'reader', read + ' api:mediasets-transform');
  const uploadKey = randomBytes(32).toString('base64url');
  const config = {
    FOUNDRY_ONTOLOGY_RID: ontology, FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'media-upload' }] }),
    FOUNDRY_MAIN_WRITER_CLIENT_ID: 'writer', FOUNDRY_MAIN_WRITE_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'), FOUNDRY_MEDIA_UPLOAD_KEY: uploadKey,
    FOUNDRY_MEDIA_SET_CATALOG: JSON.stringify([{
      rid: 'ri.mio.main.media-set.external', mediaSchema: 'IMAGERY', pathsRequired: true, writable: true,
      federation: { prefix: 'remote', grants: [{ ontologyRid: ontology, subject: 'writer', clientId: 'media-app' }] },
      transactionPolicy: { type: 'batchTransactions' }, defaultBranchName: 'main',
      branches: [{ name: 'main', rid: 'ri.mio.main.branch.external', viewRid: 'ri.mio.main.view.external' }],
    }, {
      rid: 'ri.mio.main.media-set.batch', mediaSchema: 'IMAGERY', pathsRequired: true, writable: true,
      transactionPolicy: { type: 'batchTransactions' }, defaultBranchName: 'main',
      branches: [{ name: 'main', rid: 'ri.mio.main.branch.batch', viewRid: 'ri.mio.main.view.batch' }],
    }, {
      rid: 'ri.mio.main.media-set.pictures', mediaSchema: 'IMAGERY', pathsRequired: true,
      transactionPolicy: { type: 'noTransactions' }, defaultBranchName: 'main',
      branches: [{ name: 'main', rid: 'ri.mio.main.branch.pictures', viewRid: 'ri.mio.main.view.pictures' }],
    }]),
    FOUNDRY_MEDIA_PROPERTY_BACKINGS: JSON.stringify([{
      objectType: 'Picture', property: 'media', branch: 'main', requirePath: true,
      mediaSetRid: 'ri.mio.main.media-set.pictures', mediaSetViewRid: 'ri.mio.main.view.pictures',
    }]),
    FOUNDRY_MEDIA_TRANSFORM_KEY: randomBytes(32).toString('base64url'),
  };
  const dir = await mkdtemp(join(process.cwd(), '.agent-output', 'media-upload-store-'));
  let { mf } = await start(config, b2, dir, false, dir);
  t.after(async () => { await mf.dispose(); await rm(dir, { recursive: true, force: true }); });

  const uploadPath = '/api/v2/mediasets/media/upload';
  const bytes = Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAE0lEQVR4nGP4z8AARGAChv6DAQB1pAv148sEswAAAABJRU5ErkJggg==', 'base64'));
  const raw = (path: string, bearer: string, init: RequestInit = {}) =>
    mf.dispatchFetch(origin + path, { ...init, headers: { authorization: 'Bearer ' + bearer, ...init.headers } });
  const upload = (bearer: string, filename: string, rid?: string, headers = {}) =>
    raw(uploadPath + '?' + new URLSearchParams({ filename, ...(rid ? { mediaItemRid: rid } : {}) }), bearer,
      { method: 'PUT', headers: { 'content-type': 'application/octet-stream', ...headers }, body: bytes });
  const paths: string[] = [];
  const sdk = (bearer: string) => createClient(origin, ontology, async () => bearer, undefined, (input, init) => {
    paths.push(new URL(input instanceof Request ? input.url : String(input)).pathname);
    return mf.dispatchFetch(input, init);
  });
  const parts = (reference: { reference: { mediaSetViewItem: { mediaSetRid: string; mediaItemRid: string } } }) => reference.reference.mediaSetViewItem;
  const contents = (reference: Parameters<typeof parts>[0]) => {
    const { mediaSetRid, mediaItemRid } = parts(reference);
    return '/api/v2/mediasets/' + mediaSetRid + '/items/' + mediaItemRid + '/content';
  };
  const bucket = await mf.getR2Bucket('FOUNDRY_MEDIA_UPLOADS');
  const uploadAction = sdk(reader)(add) as { applyAction(args: { id: string; media: MediaUpload }): Promise<unknown> };
  const uploads = bucket as unknown as { list(): Promise<{ objects: { key: string }[] }> };
  assert.deepEqual((await uploads.list()).objects, []);
  await assert.rejects(uploadAction.applyAction({
    id: 'denied-upload', media: { fileName: 'denied.png', data: new Blob([bytes]) },
  }), { statusCode: 403, errorName: 'UploadMediaPermissionDenied' });
  assert.ok(paths.includes(uploadPath));
  assert.ok(!paths.some(path => path.endsWith('/actions/add-picture/apply')));
  assert.deepEqual((await uploads.list()).objects, []);

  await t.test('official MediaReferenceProperties.upload writes the Worker backing set and enforces its scope', async () => {
    const { MediaReferenceProperties } = await import('osdk-ontologies-293');
    const route = '/api/v2/ontologies/' + ontology + '/objectTypes/Picture/media/media/upload';
    const query = '?preview=true&mediaItemPath=photos%2Fsource.png';
    const post = (path = route + query, headers = {}) => raw(path, writer, {
      method: 'POST', headers: { 'content-type': 'application/octet-stream', ...headers }, body: bytes,
    });
    const write = (bearer: string, property = 'media') =>
      MediaReferenceProperties.upload(sdk(bearer), ontology, 'Picture', property,
        new Blob([bytes]), { mediaItemPath: 'photos/source.png', preview: true });
    await assert.rejects(write(reader), { statusCode: 403 });
    await assert.rejects(write(writer, 'id'), { statusCode: 404 });
    assert.equal((await post(route + query, { origin: 'http://localhost:5173' })).status, 403);
    assert.equal((await post(route + query, { ReadToken: 'wrong' })).status, 403);
    assert.equal((await post(route + query, { 'content-type': 'image/png' })).status, 415);
    assert.equal((await post(route + query + '&branch=other')).status, 400);
    assert.equal((await post(route + query + '&mediaItemPath=duplicate')).status, 400);
    assert.equal((await post(route + '?preview=true')).status, 400);
    assert.equal((await post(route.replace(ontology, 'other') + query)).status, 404);
    assert.equal((await raw(route + query, writer)).status, 405);
    assert.deepEqual((await uploads.list()).objects, []);
    const media = await write(writer);
    assert.equal(parts(media).mediaSetRid, 'ri.mio.main.media-set.pictures');
    assert.equal(media.reference.mediaSetViewItem.mediaSetViewRid, 'ri.mio.main.view.pictures');
    assert.ok(paths.includes(route));
    assert.equal((await raw(contents(media), alternate)).status, 404);
    const objects = (await uploads.list()).objects;
    assert.equal(objects.length, 2);
    assert.ok(objects.some(file => file.key.includes('media/properties/')));
    assert.ok(objects.some(file => file.key.includes('media/paths/')));
    assert.ok(objects.every(file => !file.key.includes('source.png')));
    const stored = parts(media);
    const path = { preview: true, mediaItemPath: 'photos/source.png' };
    assert.deepEqual(await MediaSets.getRidByPath(sdk(alternate), stored.mediaSetRid, path), {});
    assert.deepEqual(await MediaSets.getRidByPath(sdk(writer), stored.mediaSetRid, path), { mediaItemRid: stored.mediaItemRid });
    assert.deepEqual(new Uint8Array(await (await raw(contents(media), writer)).arrayBuffer()), bytes);
    await sdk(writer)(add).applyAction({ id: 'property-upload', media });
    const linked = (await sdk(reader)(type).fetchOne('property-upload')).media;
    assert.equal((await linked.fetchMetadata()).path, 'photos/source.png');
    assert.deepEqual(new Uint8Array(await (await linked.fetchContents()).arrayBuffer()), bytes);
  });

  assert.equal((await upload(reader, 'denied.png')).status, 403);
  assert.equal((await upload(writer, 'browser.png', undefined, { origin: 'http://localhost:5173' })).status, 403);
  assert.equal((await upload(writer, '../bad.png')).status, 400);
  assert.equal((await upload(writer, 'bad.png', 'ri.mio.elsewhere.media-item.' + randomUUID())).status, 400);
  assert.equal((await upload(writer, 'bad.png', undefined, { 'content-type': 'image/png' })).status, 415);
  const supplied = 'ri.mio.main.media-item.' + randomUUID();
  const parallel = await Promise.all([upload(writer, 'same.png', supplied), upload(writer, 'same.png', supplied)]);
  assert.deepEqual(parallel.map(response => response.status).sort(), [200, 409]);
  const pending = await parallel.find(response => response.ok)!.json();
  assert.equal(parts(pending).mediaItemRid, supplied);
  assert.deepEqual(new Uint8Array(await (await raw(contents(pending), writer)).arrayBuffer()), bytes);
  for (const bearer of [reader, alternate]) assert.equal((await raw(contents(pending), bearer)).status, 404);
  const otherScenario = await createScenario(sdk(alternate));
  await assert.rejects(otherScenario(add).applyAction({
    id: 'blocked', media: pending,
  }), { statusCode: 404, errorName: 'MediaItemNotFound' });

  const before = paths.length;
  await sdk(writer)(add).applyAction({ id: 'committed', media: { fileName: 'photos/表紙.png', data: new Blob([bytes]) } });
  assert.ok(paths.slice(before).includes(uploadPath));
  assert.ok(paths.slice(before).some(path => path.endsWith('/actions/add-picture/apply')));
  const picture = await sdk(reader)(type).fetchOne('committed');
  const committed = picture.media.getMediaReference();
  assert.equal(committed.mimeType, 'image/png');
  assert.equal((await picture.media.fetchMetadata()).path, 'photos/表紙.png');
  assert.deepEqual(new Uint8Array(await (await picture.media.fetchContents()).arrayBuffer()), bytes);

  const { sealedR2 } = await import('../../worker/src/foundry-r2-envelope.mts');
  const scope = ontology.split('.').at(-1);
  const records = sealedR2<Record<string, unknown>>(bucket, uploadKey, {
    prefix: 'media/uploads/' + scope + '/', type: 'yataverse-media-upload-v1', limit: 12 * 1024 * 1024,
    unavailable: 'MediaUploadStorageUnavailable', tooLarge: 'MediaUploadTooLarge',
  });
  const expire = async (reference: Parameters<typeof parts>[0]) => {
    const id = parts(reference).mediaItemRid;
    const entry = await records.get(id);
    assert.ok(entry);
    assert.ok(await records.save(id, { ...entry.value, pendingUntil: 0 }, entry.etag));
  };
  await t.test('official MediaSets.readOriginal reads authorized Worker uploads and rejects cross-client access', async () => {
    const readFile = (bearer: string, reference: Parameters<typeof parts>[0]) => {
      const { mediaSetRid, mediaItemRid } = parts(reference);
      return readOriginal(sdk(bearer), mediaSetRid, mediaItemRid);
    };
    assert.deepEqual(new Uint8Array(await (await readFile(writer, pending)).arrayBuffer()), bytes);
    await assert.rejects(readFile(alternate, pending), { statusCode: 404 });
    assert.deepEqual(new Uint8Array(await (await readFile(reader, committed)).arrayBuffer()), bytes);
    const denied = await issue('reader', 'reader', 'api:ontologies-read');
    await assert.rejects(readFile(denied, committed), { statusCode: 403 });
  });
  await t.test('media retention erases only uncommitted R2 uploads and leaves old records intact', async () => {
    const { sweepMediaUploads } = await import('../../worker/src/foundry-media-expiry.mts');
    const legacy = await (await upload(writer, 'legacy.png')).json();
    const oldId = parts(legacy).mediaItemRid;
    const original = await records.get(oldId);
    assert.ok(original);
    const { retention, ...old } = original.value;
    assert.equal(retention, 'temporary');
    assert.ok(await records.save(oldId, old, original.etag));
    const due = Number(original.value.pendingUntil) + 1000;
    const source = { FOUNDRY_ONTOLOGY_RID: ontology, FOUNDRY_MEDIA_UPLOADS: bucket, FOUNDRY_MEDIA_UPLOAD_KEY: uploadKey };
    await sweepMediaUploads(source, () => new Date(due));
    assert.deepEqual((await records.get(oldId))?.value, old);
    assert.deepEqual((await records.get(supplied))?.value, { expired: true });
    assert.equal((await records.get(parts(committed).mediaItemRid))?.value.retention, 'protected');
    assert.equal((await upload(writer, 'reuse.png', supplied)).status, 409);
    await sweepMediaUploads(source, () => new Date(due));
    assert.deepEqual((await records.get(supplied))?.value, { expired: true });
  });
  await t.test('media reservations release rejected R2 writes and preserve uncertain commits', async () => {
    const { workerMediaUploads } = await import('../../worker/src/foundry-media-uploads.mts');
    const { sweepMediaUploads, mediaExpiryIndex } = await import('../../worker/src/foundry-media-expiry.mts');
    const index = mediaExpiryIndex(bucket, ontology)!;
    const reader = { ontologyRid: ontology, subject: 'writer', clientId: 'writer' };
    const mediaStore = workerMediaUploads(bucket, uploadKey, reader, () => new Date());
    const view = { type: () => ({ properties: { media: { dataType: { type: 'mediaReference' } } } }) } as Parameters<typeof mediaStore.guardRevision>[0];
    const source = { FOUNDRY_ONTOLOGY_RID: ontology, FOUNDRY_MEDIA_UPLOADS: bucket, FOUNDRY_MEDIA_UPLOAD_KEY: uploadKey };
    for (const outcome of ['conflict', 'expired', 'unknown'] as const) {
      const media = await (await upload(writer, outcome + '.png')).json();
      const id = parts(media).mediaItemRid;
      const record = await records.get(id);
      assert.ok(record);
      const due = Number(record.value.pendingUntil);
      const guard = mediaStore.guardRevision(view, [{ objectType: 'Picture', primaryKey: outcome, before: undefined, after: { media } }]);
      const result = guard(async () => {
        await sweepMediaUploads(source, () => new Date(due));
        assert.equal((await records.get(id))?.value.retention, 'reserved');
        assert.ok(!(await index.due(due)).some(entry => entry.id === id));
        assert.ok((await index.due(due + 60000)).some(entry => entry.id === id));
        if (outcome === 'unknown') throw new Error('lost reply');
        return outcome;
      });
      if (outcome === 'unknown') await assert.rejects(result, /lost reply/);
      else assert.equal(await result, outcome);
      const value = (await records.get(id))?.value;
      assert.equal(value?.retention, outcome === 'unknown' ? 'protected' : 'temporary');
      assert.equal(value?.reservations, undefined);
      await sweepMediaUploads(source, () => new Date(due + 60000));
      assert.ok(!(await index.due(due + 60000)).some(entry => entry.id === id));
      if (outcome === 'unknown') assert.equal((await records.get(id))?.value.data, record.value.data);
      else assert.deepEqual((await records.get(id))?.value, { expired: true });
    }
  });
  await expire(committed);
  assert.equal((await raw(contents(pending), writer)).status, 404);
  assert.deepEqual(new Uint8Array(await (await raw(contents(committed), reader)).arrayBuffer()), bytes);
  const readerSdk = sdk(reader);
  const transformed = await readerSdk(transformAndWait).transformAndWait({
    media: createMediaFromReference(readerSdk, committed),
    transformation: { $image: { $encoding: 'png', $operations: [{ $resize: { $width: 2 } }] } },
  });
  assert.equal(Buffer.from(await transformed.arrayBuffer()).readUInt32BE(16), 2);

  for (const { name, createClient, createMediaFromReference, transformAndWait } of directClients) {
    await t.test(name + ' Worker Media lifecycle', async () => {
      const make = (bearer: string) => createClient(origin, ontology, async () => bearer, undefined,
        (input, init) => mf.dispatchFetch(input, init));
      const id = 'probe-' + randomUUID();
      await make(writer)(add).applyAction({ id, media: { fileName: 'probe.png', data: new Blob([bytes]) } });
      const client = make(reader);
      const reference = (await client(type).fetchOne(id)).media.getMediaReference();
      const result = await client(transformAndWait).transformAndWait({
        media: createMediaFromReference(client, reference),
        transformation: { $image: { $encoding: 'png', $operations: [{ $resize: { $width: 2 } }] } },
      });
      assert.equal(Buffer.from(await result.arrayBuffer()).readUInt32BE(16), 2);
    });
  }

  const emailBytes = new TextEncoder().encode('From: test@example.invalid\r\nSubject: Uploaded EML\r\n\r\nUploaded email body.\r\n');
  await sdk(writer)(add).applyAction({ id: 'email', media: { fileName: 'mail/source.EML', data: new Blob([emailBytes]) } });
  const email = (await readerSdk(type).fetchOne('email')).media;
  assert.equal(email.getMediaReference().mimeType, 'message/rfc822');
  const metadata = (await email.fetchFullMetadata()).itemMetadata;
  assert.equal(metadata.type, 'email');
  assert.equal(metadata.subject, 'Uploaded EML');
  const emailResult = await readerSdk(transformAndWait).transformAndWait({
    media: email, transformation: { $emailToText: { $operation: { $getEmailBody: { $outputFormat: 'TEXT' } } } },
  });
  assert.equal((await emailResult.text()).trim(), 'Uploaded email body.');
  await sdk(writer)(add).applyAction({ id: 'non-email', media: { fileName: 'mail/not-an-email.eml', data: new Blob(['no headers']) } });
  const nonEmail = (await readerSdk(type).fetchOne('non-email')).media;
  assert.equal(nonEmail.getMediaReference().mimeType, 'application/octet-stream');

  const csvUpload = new Blob(['Header,値\r\n001,2\r\n']);
  await sdk(writer)(add).applyAction({ id: 'csv', media: { fileName: 'uploads/Sheet.CSV', data: csvUpload } });
  const sheet = (await readerSdk(type).fetchOne('csv')).media;
  assert.equal(sheet.getMediaReference().mimeType, 'text/csv');
  const sheetOutput = await readerSdk(transformAndWait).transformAndWait({
    media: sheet, transformation: { $spreadsheetToText: { $operation: { $convertSheetToJson: { $sheetName: 'Sheet1' } } } },
  });
  assert.deepEqual(await sheetOutput.json(), { table: [['Header', '値'], ['001', '2']], merged_cells: [] });

  const { utils: xlsxUtils, write: writeWorkbook } = await import('xlsx-republish');
  const uploadBook = xlsxUtils.book_new();
  xlsxUtils.book_append_sheet(uploadBook, xlsxUtils.aoa_to_sheet([['セル', true, 3.5]]), '公開');
  const xlsxUpload = new Uint8Array(writeWorkbook(uploadBook, { type: 'array', bookType: 'xlsx', compression: true }));
  await sdk(writer)(add).applyAction({ id: 'xlsx', media: { fileName: 'uploads/Sheet.XLSX', data: new Blob([xlsxUpload]) } });
  const xlsxMedia = (await readerSdk(type).fetchOne('xlsx')).media;
  assert.equal(xlsxMedia.getMediaReference().mimeType, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const xlsxOutput = await readerSdk(transformAndWait).transformAndWait({
    media: xlsxMedia, transformation: { $spreadsheetToText: { $operation: { $convertSheetToJson: { $sheetName: '公開' } } } },
  });
  assert.deepEqual(await xlsxOutput.json(), { table: [['セル', true, 3.5]], merged_cells: [] });

  const createPdf = (media: typeof picture.media) =>
    readerSdk(transformAndWait).transformAndWait({
      media, transformation: { $imageToDocument: { $operation: { $createPdf: {} } } },
    });
  const pdfResponse = await createPdf(picture.media);
  assert.equal(pdfResponse.headers.get('content-type'), 'application/pdf');
  const pdf = await PDFDocument.load(await pdfResponse.arrayBuffer());
  assert.deepEqual(pdf.getPages().map(page => page.getSize()), [{ width: 4, height: 2 }]);
  for (const [encoding, mimeType] of [['jpg', 'image/jpeg'], ['webp', 'image/webp']] as const) {
    const image = await readerSdk(transformAndWait).transformAndWait({
      media: picture.media, transformation: { $image: { $encoding: encoding, $operations: [] } },
    });
    await sdk(writer)(add).applyAction({
      id: encoding, media: { fileName: 'scans/page.' + encoding, data: new Blob([await image.arrayBuffer()]) },
    });
    const media = (await readerSdk(type).fetchOne(encoding)).media;
    assert.equal(media.getMediaReference().mimeType, mimeType);
    const output = await createPdf(media);
    assert.equal(output.headers.get('content-type'), 'application/pdf');
    const document = await PDFDocument.load(await output.arrayBuffer());
    assert.deepEqual(document.getPages().map(page => page.getSize()), [{ width: 4, height: 2 }]);
  }

  const tiffBytes = await readFile(new URL('../../test/fixtures/foundry-multipage-tiff.tif', import.meta.url));
  await sdk(writer)(add).applyAction({ id: 'tiff', media: { fileName: 'scans/2-pages.tiff', data: new Blob([tiffBytes]) } });
  const tiffMedia = (await readerSdk(type).fetchOne('tiff')).media;
  assert.equal(tiffMedia.getMediaReference().mimeType, 'image/tiff');
  const result = await createPdf(tiffMedia);
  assert.equal(result.headers.get('content-type'), 'application/pdf');
  const tiffPdf = await result.arrayBuffer();
  assert.deepEqual((await PDFDocument.load(tiffPdf)).getPages().map(page => page.getSize()),
    [{ width: 12, height: 8 }, { width: 8, height: 12 }]);
  await sdk(writer)(add).applyAction({ id: 'tiff-pdf', media: { fileName: 'scans/render.pdf', data: new Blob([tiffPdf]) } });
  const converted = (await readerSdk(type).fetchOne('tiff-pdf')).media;
  for (const [pageNumber, width, height, first, center] of [
    [0, 24, 16, [255, 0, 0], [255, 0, 0]],
    [1, 16, 24, [0, 0, 0], [255, 255, 255]],
  ] as const) {
    const rendered = await readerSdk(transformAndWait).transformAndWait({
      media: converted, transformation: { $documentToImage: {
        $encoding: 'png', $operation: { $renderPage: { $pageNumber: pageNumber, $width: width, $height: height } },
      } },
    });
    const image = decodePng(new Uint8Array(await rendered.arrayBuffer()));
    assert.deepEqual([image.width, image.height], [width, height]);
    assert.deepEqual([...image.data.subarray(0, 3)], first);
    const middle = (width * Math.floor(height / 2) + Math.floor(width / 2) + 1) * image.channels;
    assert.deepEqual([...image.data.subarray(middle, middle + 3)], center);
  }

  const badTiff = Buffer.from(tiffBytes);
  const firstDirectory = badTiff.readUInt32LE(4);
  const nextDirectory = firstDirectory + 2 + badTiff.readUInt16LE(firstDirectory) * 12;
  badTiff.writeUInt32LE(firstDirectory, nextDirectory);
  await sdk(writer)(add).applyAction({ id: 'tiff-cycle', media: { fileName: 'scans/cycle.tiff', data: new Blob([badTiff]) } });
  const cyclic = (await readerSdk(type).fetchOne('tiff-cycle')).media.getMediaReference();
  const brokenPath = contents(cyclic).replace(/\/content$/, '');
  const failed = await raw(brokenPath + '/transform?preview=true', reader, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ transformation: { type: 'imageToDocument', operation: { type: 'createPdf' } } }),
  });
  assert.equal(failed.status, 200);
  const badJob = await failed.json();
  assert.equal(badJob.status, 'FAILED');
  const missingOutput = await raw(brokenPath + '/transformationJobs/' + badJob.jobId + '/result?preview=true', reader);
  assert.equal(missingOutput.status, 400);
  assert.equal((await missingOutput.json()).errorName, 'TransformationJobNotSuccessful');

  const sampleRate = 8000;
  const blockFrames = 2000;
  const samples = [[0, 8192], [-16384, 4096], [24576, 0], [32767, -32768], [8192, -4096]] as const;
  const wav = Buffer.alloc(44 + samples.length * blockFrames * 4);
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
  for (const [i, [left, right]] of samples.entries()) {
    for (let frame = i * blockFrames; frame < (i + 1) * blockFrames; frame++) {
      wav.writeInt16LE(left, 44 + frame * 4);
      wav.writeInt16LE(right, 46 + frame * 4);
    }
  }

  await sdk(writer)(add).applyAction({ id: 'wav', media: { fileName: 'sounds/stereo.wav', data: new Blob([wav]) } });
  const audio = (await readerSdk(type).fetchOne('wav')).media;
  assert.equal(audio.getMediaReference().mimeType, 'audio/wav');
  const fullAudio = (await audio.fetchFullMetadata()).itemMetadata;
  assert.equal(fullAudio.type, 'audio');
  assert.equal(fullAudio.format, 'WAV');
  assert.equal(fullAudio.sizeBytes, wav.length);
  assert.deepEqual(fullAudio.specification, { bitRate: 256000, durationSeconds: 1.25, numberOfChannels: 2 });
  const transformAudio = (transformation: MediaTransformation) =>
    readerSdk(transformAndWait).transformAndWait({ media: audio, transformation });
  const waveform = await transformAudio({ $audioToText: { $operation: { $waveform: { $peaksPerSecond: 4 } } } });
  assert.equal(waveform.headers.get('content-type'), 'application/json');
  assert.deepEqual(await waveform.json(), { peaks: [0.25, 0.5, 0.75, 1, 0.25] });

  const readWav = async (response: Response, channels: number, rate: number, frames: number) => {
    assert.equal(response.headers.get('content-type'), 'audio/wav');
    const data = Buffer.from(await response.arrayBuffer());
    assert.equal(data.toString('ascii', 0, 4), 'RIFF');
    assert.equal(data.toString('ascii', 8, 16), 'WAVEfmt ');
    assert.equal(data.readUInt32LE(4), data.length - 8);
    assert.equal(data.readUInt16LE(20), 1);
    assert.equal(data.readUInt16LE(22), channels);
    assert.equal(data.readUInt32LE(24), rate);
    assert.equal(data.readUInt16LE(34), 16);
    assert.equal(data.readUInt32LE(40), channels * frames * 2);
    assert.equal(data.length, 44 + channels * frames * 2);
    return data;
  };
  const encoding = { $wav: { $sampleRate: sampleRate } };
  const channel = await readWav(await transformAudio({ $audio: { $operation: { $channel: {
    $encodeFormat: encoding, $channel: 1,
  } } } }), 1, sampleRate, 10000);
  for (let frame = 0; frame < 10000; frame++) {
    assert.equal(channel.readInt16LE(44 + 2 * frame), samples[Math.floor(frame / blockFrames)][1]);
  }
  const chunk = await readWav(await transformAudio({ $audio: { $operation: { $chunk: {
    $encodeFormat: encoding, $chunkDurationMilliseconds: 500, $chunkIndex: 2,
  } } } }), 2, sampleRate, 2000);
  assert.deepEqual(chunk.subarray(44), wav.subarray(44 + 8000 * 4));
  const mixed = await readWav(await transformAudio({ $audio: { $operation: { $convert: {
    $encodeFormat: { $wav: { $sampleRate: 4000, $audioChannelLayout: { $numberOfChannels: 1 } } },
  } } } }), 1, 4000, 5000);
  for (let frame = 0; frame < 5000; frame++) {
    assert.equal(mixed.readInt16LE(44 + 2 * frame), [4096, -6144, 12288, 0, 2048][Math.floor(frame / 1000)]);
  }
  await readWav(await transformAudio({ $audio: { $operation: { $convert: { $encodeFormat: { $wav: {} } } } } }),
    2, 44100, 55125);

  const tones = Buffer.from(wav);
  for (let frame = 0; frame < 10000; frame++) {
    tones.writeInt16LE(Math.round(16384 * Math.sin(2 * Math.PI * 440 * frame / sampleRate)), 44 + frame * 4);
    tones.writeInt16LE(Math.round(8192 * Math.sin(2 * Math.PI * 880 * frame / sampleRate)), 46 + frame * 4);
  }
  await sdk(writer)(add).applyAction({ id: 'tones', media: { fileName: 'sounds/stereo-tones.wav', data: new Blob([tones]) } });
  const toneMedia = (await readerSdk(type).fetchOne('tones')).media;
  const toMp3 = await readerSdk(transformAndWait).transformAndWait({
    media: toneMedia, transformation: { $audio: { $operation: { $channel: { $encodeFormat: 'mp3', $channel: 1 } } } },
  });
  assert.equal(toMp3.headers.get('content-type'), 'audio/mpeg');
  const mp3Bytes = new Uint8Array(await toMp3.arrayBuffer());
  assert.equal(mp3Bytes[0], 0xff);
  assert.ok(mp3Bytes.byteLength > 1000 && mp3Bytes.byteLength < tones.length);
  await sdk(writer)(add).applyAction({ id: 'mp3', media: { fileName: 'sounds/right.mp3', data: new Blob([mp3Bytes]) } });
  const mp3Media = (await readerSdk(type).fetchOne('mp3')).media;
  assert.equal(mp3Media.getMediaReference().mimeType, 'audio/mpeg');
  const mp3Info = (await mp3Media.fetchFullMetadata()).itemMetadata;
  assert.equal(mp3Info.type, 'audio');
  assert.equal(mp3Info.format, 'MP3');
  assert.equal(mp3Info.specification.numberOfChannels, 1);
  assert.ok(Math.abs(mp3Info.specification.durationSeconds - 1.25) < 0.1);

  const mp3Waveform = await readerSdk(transformAndWait).transformAndWait({
    media: mp3Media, transformation: { $audioToText: { $operation: { $waveform: { $peaksPerSecond: 4 } } } },
  });
  const { peaks } = await mp3Waveform.json();
  assert.ok(peaks.length >= 5);
  assert.ok(peaks.slice(0, 5).every(peak => peak > 0.15 && peak < 0.4));

  const toWave = await readerSdk(transformAndWait).transformAndWait({
    media: mp3Media, transformation: { $audio: { $operation: { $convert: { $encodeFormat: { $wav: { $sampleRate: 8000 } } } } } },
  });
  assert.equal(toWave.headers.get('content-type'), 'audio/wav');
  const decoded = Buffer.from(await toWave.arrayBuffer());
  assert.equal(decoded.readUInt16LE(22), 1);
  assert.equal(decoded.readUInt32LE(24), 8000);
  let positiveCrossings = 0;
  for (let i = 2000; i < 6000; i++) {
    if (decoded.readInt16LE(44 + (i - 1) * 2) < 0 && decoded.readInt16LE(44 + i * 2) >= 0) positiveCrossings++;
  }
  assert.ok(Math.abs(positiveCrossings - 440) < 4, String(positiveCrossings)); // 880 Hz over 500 ms.

  const { BufferSource, EncodedPacketSink, Input, MPEG_TS } = await import('mediabunny');
  const readTransportAudio = async (response: Response, codec: 'mp3' | 'aac', duration: number) => {
    assert.equal(response.headers.get('content-type'), 'video/mp2t');
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal(bytes.length % 188, 0);
    for (let offset = 0; offset < bytes.length; offset += 188) assert.equal(bytes[offset], 0x47);
    const ts = new Input({ formats: [MPEG_TS], source: new BufferSource(bytes) });
    try {
      assert.equal((await ts.getVideoTracks()).length, 0);
      const tracks = await ts.getAudioTracks();
      assert.equal(tracks.length, 1);
      assert.equal(await tracks[0].getCodec(), codec);
      assert.ok(Math.abs(await ts.computeDuration() - duration) < 0.15);
      const packet = await new EncodedPacketSink(tracks[0]).getFirstPacket();
      assert.ok(packet?.data.byteLength);
      assert.equal(packet.timestamp, 0);
    } finally {
      ts.dispose();
    }
    return bytes;
  };
  const chunkedTransport = await readerSdk(transformAndWait).transformAndWait({
    media: toneMedia, transformation: { $audio: { $operation: { $chunk: {
      $encodeFormat: 'ts', $chunkDurationMilliseconds: 500, $chunkIndex: 1,
    } } } },
  });
  await readTransportAudio(chunkedTransport, 'mp3', 0.5);

  for (const [codec, ext, mimeType] of [['mp3', 'mkv', 'video/x-matroska'], ['aac', 'mp4', 'video/mp4']] as const) {
    const video = await readFile(new URL('../../test/fixtures/foundry-audio-' + codec + '-video.' + ext, import.meta.url));
    const id = 'video-' + codec;
    await sdk(writer)(add).applyAction({ id, media: { fileName: 'video/' + id + '.' + ext, data: new Blob([video]) } });
    const media = (await readerSdk(type).fetchOne(id)).media;
    assert.equal(media.getMediaReference().mimeType, mimeType);
    const extract = (encoding: 'ts' | 'mp3' | { $wav: { $sampleRate: number } }) =>
      readerSdk(transformAndWait).transformAndWait({
        media, transformation: { $videoToAudio: { $encoding: encoding, $operation: { $extractAudio: {} } } },
      });
    await readTransportAudio(await extract('ts'), codec, 1.2);

    if (codec === 'aac') {
      const { MP4, QTFF, MATROSKA } = await import('mediabunny');
      const convert = ($encoding: 'mp4' | 'mov' | 'mkv' | 'ts', chunkIndex?: number) =>
        readerSdk(transformAndWait).transformAndWait({
          media, transformation: { $video: { $encoding, $operation: chunkIndex === undefined
            ? { $transcode: {} }
            : { $chunk: { $chunkDurationMilliseconds: 500, $chunkIndex: chunkIndex } },
          } },
        });
      for (const [encoding, contentType, format] of [
        ['mp4', 'video/mp4', MP4], ['mov', 'video/quicktime', QTFF],
        ['mkv', 'video/x-matroska', MATROSKA], ['ts', 'video/mp2t', MPEG_TS],
      ] as const) {
        const response = await convert(encoding);
        assert.equal(response.headers.get('content-type'), contentType);
        const parsed = new Input({ formats: [format], source: new BufferSource(await response.arrayBuffer()) });
        try {
          assert.equal(await (await parsed.getPrimaryVideoTrack())?.getCodec(), 'avc');
          assert.equal(await (await parsed.getPrimaryAudioTrack())?.getCodec(), 'aac');
        } finally {
          parsed.dispose();
        }
      }
      for (const [index, duration] of [[1, 0.5], [2, 0.2]] as const) {
        const response = await convert('mkv', index);
        const parsed = new Input({ formats: [MATROSKA], source: new BufferSource(await response.arrayBuffer()) });
        try {
          const [videoTrack, audioTrack] = await Promise.all([parsed.getPrimaryVideoTrack(), parsed.getPrimaryAudioTrack()]);
          assert.ok(videoTrack && audioTrack);
          assert.equal(await videoTrack.getCodec(), 'vp8');
          assert.equal(await audioTrack.getCodec(), 'aac');
          assert.equal((await new EncodedPacketSink(videoTrack).getFirstPacket())?.type, 'key');
          assert.ok(Math.abs(await videoTrack.computeDuration() - duration) < 0.021);
        } finally {
          parsed.dispose();
        }
      }
      await assert.rejects(convert('mkv', 5), { name: 'MediaTransformationFailedError' });
    }

    const extractedMp3 = await extract('mp3');
    assert.equal(extractedMp3.headers.get('content-type'), 'audio/mpeg');
    const encoded = new Uint8Array(await extractedMp3.arrayBuffer());
    assert.equal(encoded[0], 0xff);
    assert.equal(encoded[1] & 0xe0, 0xe0);

    const extractedWave = await extract({ $wav: { $sampleRate: 8000 } });
    assert.equal(extractedWave.headers.get('content-type'), 'audio/wav');
    const output = Buffer.from(await extractedWave.arrayBuffer());
    assert.equal(output.readUInt16LE(22), 1);
    assert.equal(output.readUInt32LE(24), 8000);
    const expected = codec === 'mp3' ? 220 : 330;
    let crossings = 0;
    for (let i = 2000; i < 6000; i++) {
      if (output.readInt16LE(44 + (i - 1) * 2) < 0 && output.readInt16LE(44 + i * 2) >= 0) crossings++;
    }
    assert.ok(Math.abs(crossings - expected) < 4, String(crossings));
    if (codec === 'aac') assert.equal(output.readUInt32LE(40), 9600 * 2); // 1.2 s after AAC preroll and tail trim.
  }

  const m4aBytes = await readFile(new URL('../../test/fixtures/foundry-audio-aac.m4a', import.meta.url));
  await sdk(writer)(add).applyAction({ id: 'm4a', media: { fileName: 'sounds/tone.m4a', data: new Blob([m4aBytes]) } });
  const m4a = (await readerSdk(type).fetchOne('m4a')).media;
  assert.equal(m4a.getMediaReference().mimeType, 'audio/mp4');
  const m4aInfo = (await m4a.fetchFullMetadata()).itemMetadata;
  assert.equal(m4aInfo.type, 'audio');
  assert.equal(m4aInfo.format, 'MP4');
  assert.equal(m4aInfo.specification.numberOfChannels, 1);
  assert.equal(m4aInfo.specification.durationSeconds, 1.2);
  const aacWaveform = await readerSdk(transformAndWait).transformAndWait({
    media: m4a, transformation: { $audioToText: { $operation: { $waveform: { $peaksPerSecond: 5 } } } },
  });
  const aacPeaks = (await aacWaveform.json()).peaks;
  assert.equal(aacPeaks.length, 6);
  assert.ok(aacPeaks.every(peak => peak > 0.08 && peak < 0.25));
  const aacChunk = await readerSdk(transformAndWait).transformAndWait({
    media: m4a, transformation: { $audio: { $operation: { $chunk: {
      $encodeFormat: { $wav: { $sampleRate: 8000 } }, $chunkDurationMilliseconds: 500, $chunkIndex: 2,
    } } } },
  });
  await readWav(aacChunk, 1, 8000, 1600);

  const { decode: decodeTiffFrame } = await import('tiff');
  for (const [codec, extension, mimeType] of [['avc', 'mp4', 'video/mp4'], ['vp8', 'webm', 'video/webm']] as const) {
    const source = await readFile(new URL('../../test/fixtures/foundry-frame-colors-' + codec + '.' + extension, import.meta.url));
    const id = 'frame-video-' + codec;
    await sdk(writer)(add).applyAction({ id, media: { fileName: 'video/' + id + '.' + extension, data: new Blob([source]) } });
    const media = (await readerSdk(type).fetchOne(id)).media;
    assert.equal(media.getMediaReference().mimeType, mimeType);

    const first = await readerSdk(transformAndWait).transformAndWait({
      media, transformation: { $videoToImage: { $encoding: 'png', $operation: { $extractFirstFrame: {} } } },
    });
    assert.equal(first.headers.get('content-type'), 'image/png');
    const red = decodePng(new Uint8Array(await first.arrayBuffer()));
    assert.deepEqual([red.width, red.height], [80, 48]);
    assert.ok(red.data[0] > 245 && red.data[1] < 5 && red.data[2] < 5);

    const extract = (timestamp: number, encoding: 'png' | 'jpg' | 'webp' | 'tiff', width?: number, height?: number) =>
      readerSdk(transformAndWait).transformAndWait({
        media, transformation: { $videoToImage: { $encoding: encoding,
          $operation: { $extractFramesAtTimestamps: { $timestamp: timestamp, $width: width, $height: height } },
        } },
      });
    const resized = await extract(0.75, 'tiff', 40);
    assert.equal(resized.headers.get('content-type'), 'image/tiff');
    const [green] = decodeTiffFrame(new Uint8Array(await resized.arrayBuffer()));
    assert.deepEqual([green.width, green.height], [40, 24]);
    assert.ok(green.data[0] < 5 && green.data[1] > 245 && green.data[2] < 5);
    const blue = decodePng(new Uint8Array(await (await extract(1.25, 'png', undefined, 36)).arrayBuffer()));
    assert.deepEqual([blue.width, blue.height], [60, 36]);
    assert.ok(blue.data[0] < 5 && blue.data[1] < 5 && blue.data[2] > 245);
    await assert.rejects(extract(4, 'png'), { name: 'MediaTransformationFailedError' });

    if (codec === 'vp8') {
      const { MATROSKA } = await import('mediabunny');
      const response = await readerSdk(transformAndWait).transformAndWait({
        media, transformation: { $video: { $encoding: 'mkv',
          $operation: { $chunk: { $chunkDurationMilliseconds: 500, $chunkIndex: 1 } },
        } },
      });
      const parsed = new Input({ formats: [MATROSKA], source: new BufferSource(await response.arrayBuffer()) });
      try {
        const track = await parsed.getPrimaryVideoTrack();
        assert.ok(track);
        assert.equal(await track.getCodec(), 'vp8');
        const packet = await new EncodedPacketSink(track).getFirstPacket();
        assert.equal(packet?.timestamp, 0);
        assert.equal(packet?.type, 'key');
        assert.equal(await track.computeDuration(), 0.5);
      } finally {
        parsed.dispose();
      }
    }

    const sceneTimes = await readerSdk(transformAndWait).transformAndWait({
      media, transformation: { $videoToText: { $operation: { $getTimestampsForSceneFrames: {} } } },
    });
    assert.equal(sceneTimes.headers.get('content-type'), 'application/json');
    const { frames } = await sceneTimes.json() as { frames: { timestamp: number; sceneScore: number }[] };
    assert.deepEqual(frames.map(({ timestamp }) => timestamp), [0.5, 1]);
    assert.ok(frames.every(({ sceneScore }) => sceneScore > 0.6 && sceneScore < 0.7));

    const sceneArchive = await readerSdk(transformAndWait).transformAndWait({
      media, transformation: { $videoToArchive: { $encoding: 'tar', $operation: {
        $extractSceneFrames: { $encoding: codec === 'avc' ? 'png' : 'tiff', $sceneScore: 'LESS_SENSITIVE' },
      } } },
    });
    assert.equal(sceneArchive.headers.get('content-type'), 'application/x-tar');
    const tar = Buffer.from(await sceneArchive.arrayBuffer());
    let offset = 0;
    for (const [index, timestamp] of [0.5, 1].entries()) {
      const ext = codec === 'avc' ? 'png' : 'tiff';
      const name = 'scene-000' + (index + 1) + '-' + timestamp.toFixed(6) + '.' + ext;
      assert.equal(tar.toString('ascii', offset, offset + name.length), name);
      const size = Number.parseInt(tar.toString('ascii', offset + 124, offset + 135), 8);
      const encoded = tar.subarray(offset + 512, offset + 512 + size);
      const image = codec === 'avc' ? decodePng(encoded) : decodeTiffFrame(new Uint8Array(encoded))[0];
      assert.deepEqual([image.width, image.height], [80, 48]);
      assert.ok(image.data[0] < 5 && image.data[index + 1] > 245);
      offset += 512 * (1 + Math.ceil(size / 512));
    }
    assert.equal(tar.length - offset, 1024);
    assert.ok(tar.subarray(offset).every(byte => byte === 0));

    if (codec === 'avc') {
      const jpeg = await extract(0.75, 'jpg', 30, 30);
      assert.equal(jpeg.headers.get('content-type'), 'image/jpeg');
      assert.deepEqual([...new Uint8Array(await jpeg.arrayBuffer()).subarray(0, 3)], [0xff, 0xd8, 0xff]);
      const webp = await extract(1.25, 'webp', 30, 30);
      assert.equal(webp.headers.get('content-type'), 'image/webp');
      assert.equal(Buffer.from(await webp.arrayBuffer()).toString('ascii', 8, 12), 'WEBP');
    }
  }

  const dicomMiddle = [0, 63, 128, 191, 255, 160, 96, 127];
  for (const name of ['deflated','rle','jpeg']) {
    const bytes = await readFile(new URL('../../test/fixtures/foundry-dicom-' + name + '.dcm', import.meta.url));
    const id = 'dicom-' + name;
    await sdk(writer)(add).applyAction({ id, media: { fileName: 'scans/' + id + '.dcm', data: new Blob([bytes]) } });
    const media = (await readerSdk(type).fetchOne(id)).media;
    assert.equal(media.getMediaReference().mimeType, 'application/dicom');
    const render = (encoding: 'png' | 'tiff' | 'jpg' | 'webp', layerNumber?: number, width?: number) =>
      readerSdk(transformAndWait).transformAndWait({
        media, transformation: { $dicomToImage: { $encoding: encoding,
          $operation: { $renderImageLayer: { $layerNumber: layerNumber, $width: width } },
        } },
      });
    const response = await render('png');
    assert.equal(response.headers.get('content-type'), 'image/png');
    const image = decodePng(new Uint8Array(await response.arrayBuffer()));
    if (name === 'jpeg') {
      assert.deepEqual([image.width, image.height, image.channels], [16, 8, 3]);
      assert.ok(image.data[0] < 5 && image.data[1] < 5 && image.data[2] > 245);
      const resized = await render('tiff', 0, 8);
      assert.equal(resized.headers.get('content-type'), 'image/tiff');
      const [tiff] = decodeTiffFrame(new Uint8Array(await resized.arrayBuffer()));
      assert.deepEqual([tiff.width, tiff.height], [8, 4]);
      assert.ok(tiff.data[0] < 5 && tiff.data[1] > 245 && tiff.data[2] < 5);
      const jpg = await render('jpg', 1);
      assert.equal(jpg.headers.get('content-type'), 'image/jpeg');
      assert.deepEqual([...new Uint8Array(await jpg.arrayBuffer()).subarray(0, 3)], [0xff, 0xd8, 0xff]);
      const webp = await render('webp', 1);
      assert.equal(webp.headers.get('content-type'), 'image/webp');
      assert.equal(Buffer.from(await webp.arrayBuffer()).toString('ascii', 8, 12), 'WEBP');
      continue;
    }

    assert.deepEqual([image.width, image.height, image.channels], [4, 2, 1]);
    assert.deepEqual([...image.data], name === 'rle' ? dicomMiddle.map(value => 255 - value) : dicomMiddle);
    const first = decodePng(new Uint8Array(await (await render('png', 0)).arrayBuffer()));
    assert.deepEqual([...first.data], (name === 'rle' ? [255, 255, 255, 255, 227, 177, 127, 77] : [0, 0, 0, 0, 28, 78, 128, 178]));
    await assert.rejects(render('png', 3), { name: 'MediaTransformationFailedError' });
  }

  const transformPath = contents(audio.getMediaReference()).replace(/\/content$/, '') + '/transform?preview=true';
  for (const peaksPerSecond of [0, 1.5, 1001]) {
    const invalid = await raw(transformPath, reader, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ transformation: { type: 'audioToText', operation: { type: 'waveform', peaksPerSecond } } }),
    });
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).errorName, 'InvalidArgument');
  }
  const missing = await raw(transformPath, reader, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ transformation: { type: 'audio', operation: { type: 'channel', encodeFormat: { type: 'wav' }, channel: 2 } } }),
  });
  assert.equal(missing.status, 200);
  assert.equal((await missing.json()).status, 'FAILED');
  await sdk(writer)(add).applyAction({ id: 'truncated-wav', media: { fileName: 'sounds/truncated.wav', data: new Blob([wav.subarray(0, 45)]) } });
  const brokenAudio = (await readerSdk(type).fetchOne('truncated-wav')).media;
  assert.equal((await brokenAudio.fetchFullMetadata()).itemMetadata.type, 'untyped');
  await assert.rejects(readerSdk(transformAndWait).transformAndWait({
    media: brokenAudio, transformation: { $audioToText: { $operation: { $waveform: { $peaksPerSecond: 4 } } } },
  }));

  const scenario = await createScenario(sdk(writer));
  const scenarioSdk = scenario;
  const scenarioRid = scenario.getScenarioReference();
  await scenarioSdk(add).applyAction({ id: 'scenario', media: { fileName: 'scenario.png', data: new Blob([bytes]) } });
  const draft = await scenarioSdk(type).fetchOne('scenario');
  const draftRef = draft.media.getMediaReference();
  await expire(draftRef);
  assert.equal((await raw(contents(draftRef), reader)).status, 404);
  // A branch-aware property request can still read a committed Scenario reference.
  const draftPath = '/api/v2/ontologies/' + ontology + '/objects/Picture/scenario/media/media/content?preview=true&scenarioRid=' + scenarioRid;
  assert.deepEqual(new Uint8Array(await (await raw(draftPath, writer)).arrayBuffer()), bytes);
  await sdk(writer)(merge).applyAction({ scenario: scenarioRid });
  assert.deepEqual(new Uint8Array(await (await raw(contents(draftRef), reader)).arrayBuffer()), bytes);

  const batchSet = 'ri.mio.main.media-set.batch';
  const permission = 'api:mediasets-write api:mediasets-read';
  const batchToken = await issue('writer', 'media-app', permission);
  const batchClient = () => sdk(batchToken);
  const batchPreview = { preview: true };
  const pendingPath = { preview: true, mediaItemPath: 'private/transaction.png' };
  const pendingTx = await MediaSets.create(batchClient(), batchSet, batchPreview);
  const pendingFile = await MediaSets.upload(batchClient(), batchSet, new Blob([bytes]), { ...pendingPath, transactionId: pendingTx });
  assert.deepEqual(await MediaSets.getRidByPath(batchClient(), batchSet, pendingPath), {});
  await mf.dispose();
  ({ mf } = await start(config, b2, dir, false, dir));
  await t.test('official MediaSets Worker transactions commit after restart and erase aborted uploads', async () => {
    const foreign = sdk(await issue('writer', 'other-app', permission));
    const path = '/api/v2/mediasets/' + batchSet;
    const find = () => MediaSets.getRidByPath(batchClient(), batchSet, pendingPath);
    const missing = (id: string) => assert.rejects(readOriginal(batchClient(), batchSet, id), { statusCode: 404 });
    await assert.rejects(MediaSets.create(sdk(writer), batchSet, batchPreview), { statusCode: 403 });
    assert.equal((await raw(path + '/transactions?preview=true', batchToken, {
      method: 'POST', headers: { origin: 'http://localhost:5173' },
    })).status, 403);
    await assert.rejects(MediaSets.create(batchClient(), batchSet, batchPreview), { statusCode: 409 });
    await assert.rejects(MediaSets.abort(foreign, batchSet, pendingTx, batchPreview), { statusCode: 404 });
    await assert.rejects(MediaSets.commit(foreign, batchSet, pendingTx, batchPreview), { statusCode: 404 });
    await missing(pendingFile.mediaItemRid);
    const more = await MediaSets.upload(batchClient(), batchSet, new Blob([bytes]), {
      ...batchPreview, transactionId: pendingTx, mediaItemPath: 'private/more.png',
    });
    assert.deepEqual(await find(), {});
    await MediaSets.commit(batchClient(), batchSet, pendingTx, batchPreview);
    assert.deepEqual(await find(), { mediaItemRid: pendingFile.mediaItemRid });
    for (const item of [pendingFile, more]) {
      const data = await readOriginal(batchClient(), batchSet, item.mediaItemRid);
      assert.deepEqual(new Uint8Array(await data.arrayBuffer()), bytes);
    }
    assert.deepEqual(await MediaSets.getRidByPath(foreign, batchSet, pendingPath), {});
    const tx = await MediaSets.create(batchClient(), batchSet, batchPreview);
    const discarded = await MediaSets.upload(batchClient(), batchSet, new Blob([bytes]), { ...pendingPath, transactionId: tx });
    assert.deepEqual(await find(), { mediaItemRid: pendingFile.mediaItemRid });
    await MediaSets.abort(batchClient(), batchSet, tx, batchPreview);
    await assert.rejects(MediaSets.commit(batchClient(), batchSet, tx, batchPreview), { statusCode: 404 });
    await missing(discarded.mediaItemRid);
    assert.deepEqual(await find(), { mediaItemRid: pendingFile.mediaItemRid });
  });
  await t.test('official MediaSets.clear masks prior Worker versions at commit and keeps other paths', async () => {
    const clear = (transactionId: string, client = batchClient()) =>
      MediaSets.clear(client, batchSet, { ...pendingPath, transactionId });
    const find = (options = {}) => MediaSets.getRidByPath(batchClient(), batchSet, { ...pendingPath, ...options });
    const create = () => MediaSets.create(batchClient(), batchSet, batchPreview);
    const commit = (tx: string) => MediaSets.commit(batchClient(), batchSet, tx, batchPreview);
    const read = (id: string) => readOriginal(batchClient(), batchSet, id);
    const tx = await create();
    await assert.rejects(clear(tx, sdk(reader)), { statusCode: 403 });
    await assert.rejects(clear(tx, sdk(await issue('writer', 'other-app', permission))), { statusCode: 404 });
    await clear(tx);
    assert.deepEqual(await find(), { mediaItemRid: pendingFile.mediaItemRid });
    await MediaSets.abort(batchClient(), batchSet, tx, batchPreview);
    assert.equal((await read(pendingFile.mediaItemRid)).status, 200);
    const next = await create();
    const old = await MediaSets.upload(batchClient(), batchSet, new Blob([bytes]), { ...pendingPath, transactionId: next });
    await clear(next);
    await commit(next);
    assert.deepEqual(await find(), {});
    for (const id of [pendingFile.mediaItemRid, old.mediaItemRid]) {
      await assert.rejects(read(id), { statusCode: 404 });
      await assert.rejects(MediaSets.reference(batchClient(), batchSet, id, batchPreview), { statusCode: 404 });
    }
    const replacement = await create();
    await clear(replacement);
    const newFile = await MediaSets.upload(batchClient(), batchSet, new Blob([bytes]), {
      ...pendingPath, transactionId: replacement,
    });
    await commit(replacement);
    assert.deepEqual(await find(), { mediaItemRid: newFile.mediaItemRid });
    assert.deepEqual(new Uint8Array(await (await read(newFile.mediaItemRid)).arrayBuffer()), bytes);
    await assert.rejects(read(pendingFile.mediaItemRid), { statusCode: 404 });
    assert.ok((await find({ mediaItemPath: 'private/more.png' })).mediaItemRid);
  });
  await t.test('official MediaSets.register on Worker keeps only an authorized reference through commit and abort', async () => {
    const external = 'ri.mio.main.media-set.external';
    const store = await mf.getR2Bucket('FOUNDRY_FEDERATED_MEDIA');
    const body = { physicalItemName: 'private/source.png', mediaItemPath: 'photos/example.png' };
    const path = { mediaItemPath: body.mediaItemPath, ...batchPreview };
    const key = 'remote/' + body.physicalItemName;
    await store.put(key, bytes);
    const lookup = () => MediaSets.getRidByPath(batchClient(), external, path);
    const create = () => MediaSets.create(batchClient(), external, batchPreview);
    const register = (transactionId: string, client = batchClient()) =>
      MediaSets.register(client, external, body, { ...batchPreview, transactionId });
    await assert.rejects(MediaSets.register(batchClient(), batchSet, body, batchPreview), { statusCode: 400 });
    await assert.rejects(MediaSets.register(batchClient(), external, body, batchPreview), { statusCode: 400 });
    const discard = await create();
    const cancelled = await register(discard);
    await MediaSets.abort(batchClient(), external, discard, batchPreview);
    await assert.rejects(readOriginal(batchClient(), external, cancelled.mediaItemRid), { statusCode: 404 });
    assert.deepEqual(await lookup(), {});
    assert.ok(await store.head(key));
    const tx = await create();
    const foreign = sdk(await issue('writer', 'other-app', permission));
    await assert.rejects(register(tx, foreign), { statusCode: 403 });
    await assert.rejects(register(tx, sdk(reader)), { statusCode: 403 });
    const registered = await register(tx);
    const id = registered.mediaItemRid;
    assert.deepEqual(registered, { mediaItemRid: id, mediaType: 'image/png' });
    await assert.rejects(readOriginal(batchClient(), external, id), { statusCode: 404 });
    assert.deepEqual(await lookup(), {});
    await MediaSets.commit(batchClient(), external, tx, batchPreview);
    assert.deepEqual(await lookup(), { mediaItemRid: id });
    await assert.rejects(readOriginal(foreign, external, id), { statusCode: 404 });
    const read = () => readOriginal(batchClient(), external, id);
    assert.deepEqual(new Uint8Array(await (await read()).arrayBuffer()), bytes);
    assert.deepEqual((await MediaSets.metadata(batchClient(), external, id)).dimensions, { width: 4, height: 2 });
    const changedTx = await create();
    const secondary = { ...body, physicalItemName: 'private/replacement.png' };
    const sourceKey = 'remote/' + secondary.physicalItemName;
    await store.put(sourceKey, bytes);
    const replacement = await MediaSets.register(batchClient(), external, secondary,
      { ...batchPreview, transactionId: changedTx });
    await store.put(sourceKey, bytes.map((v, i) => i === 40 ? v ^ 1 : v));
    await assert.rejects(MediaSets.commit(batchClient(), external, changedTx, batchPreview), { statusCode: 404 });
    assert.deepEqual(await lookup(), { mediaItemRid: id });
    await assert.rejects(readOriginal(batchClient(), external, replacement.mediaItemRid), { statusCode: 404 });
    await MediaSets.abort(batchClient(), external, changedTx, batchPreview);
    assert.ok(await store.head(sourceKey));
    await store.put(key, bytes.map((v, i) => i === 30 ? v ^ 1 : v));
    await assert.rejects(read(), { statusCode: 404 });
    await store.put(key, bytes);
    const clear = await create();
    await MediaSets.clear(batchClient(), external, { ...path, transactionId: clear });
    await MediaSets.commit(batchClient(), external, clear, batchPreview);
    await assert.rejects(read(), { statusCode: 404 });
    assert.deepEqual(new Uint8Array(await (await store.get(key))!.arrayBuffer()), bytes);
  });
  await t.test('official MediaSets tile and tileJson resolve Worker GeoTIFF cells only after commit', async () => {
    const { mapImage, checkMapImage } = await import('../../test/foundry/map-image.mts');
    const path = { ...batchPreview, mediaItemPath: 'private/source.tiff' };
    const transactionId = await MediaSets.create(batchClient(), batchSet, batchPreview);
    const { mediaItemRid: id } = await MediaSets.upload(batchClient(), batchSet, new Blob([mapImage()]), { ...path, transactionId });
    const manifest = () => MediaSets.tileJson(batchClient(), batchSet, id, batchPreview);
    await assert.rejects(manifest(), { statusCode: 404 });
    await MediaSets.commit(batchClient(), batchSet, transactionId, batchPreview);
    await checkMapImage(batchClient(), batchSet, id);
    const blank = await raw('/api/v2/mediasets/' + batchSet + '/items/' + id + '/tiles/1/1/0?preview=true', batchToken);
    assert.equal(blank.status, 204);
    assert.equal(await blank.text(), '');
    const tx = await MediaSets.create(batchClient(), batchSet, batchPreview);
    await MediaSets.clear(batchClient(), batchSet, { ...path, transactionId: tx });
    await MediaSets.commit(batchClient(), batchSet, tx, batchPreview);
    await assert.rejects(manifest(), { statusCode: 404 });
  });
  await t.test('official MediaSets thumbnails return WebP only while the Worker source is visible', async () => {
    const path = { ...batchPreview, mediaItemPath: 'private/thumb.png' };
    const transactionId = await MediaSets.create(batchClient(), batchSet, batchPreview);
    const { mediaItemRid: id } = await MediaSets.upload(batchClient(), batchSet, new Blob([bytes]), { ...path, transactionId });
    await MediaSets.commit(batchClient(), batchSet, transactionId, batchPreview);
    const retrieve = () => MediaSets.retrieve(batchClient(), batchSet, id, batchPreview);
    await assert.rejects(retrieve(), { statusCode: 404 });
    await assert.rejects(MediaSets.calculate(batchClient(), batchSet, id, { preview: false }), { statusCode: 400 });
    assert.deepEqual(await MediaSets.calculate(batchClient(), batchSet, id, batchPreview), { type: 'successful' });
    const result = await retrieve();
    assert.equal(result.headers.get('content-type'), 'image/webp');
    const data = Buffer.from(await result.arrayBuffer());
    assert.equal(data.toString('ascii', 8, 16), 'WEBPVP8 ');
    assert.equal(data.readUInt16LE(26) & 0x3fff, 200);
    assert.equal(data.readUInt16LE(28) & 0x3fff, 100);
    const foreign = sdk(await issue('writer', 'other-app', permission));
    await assert.rejects(MediaSets.retrieve(foreign, batchSet, id, batchPreview), { statusCode: 404 });
    const tx = await MediaSets.create(batchClient(), batchSet, batchPreview);
    await MediaSets.clear(batchClient(), batchSet, { ...path, transactionId: tx });
    assert.deepEqual(Buffer.from(await (await retrieve()).arrayBuffer()), data);
    await MediaSets.commit(batchClient(), batchSet, tx, batchPreview);
    await assert.rejects(retrieve(), { statusCode: 404 });
  });
  await t.test('official MediaSets catalog reads recover authorized Worker paths and references after restart', async () => {
    const set = 'ri.mio.main.media-set.pictures';
    const file = (await sdk(reader)(type).fetchOne('property-upload')).media.getMediaReference();
    const id = parts(file).mediaItemRid;
    const path = { preview: true, mediaItemPath: 'photos/source.png' };
    assert.deepEqual(await MediaSets.get(sdk(reader), set, { preview: true }), {
      rid: set, defaultBranchName: 'main', mediaSchema: 'IMAGERY', pathsRequired: true,
      transactionPolicy: { type: 'noTransactions' },
    });
    assert.deepEqual(await MediaSets.reference(sdk(reader), set, id, { preview: true }), file);
    assert.deepEqual(await MediaSets.getRidByPath(sdk(reader), set, path), { mediaItemRid: id });
    assert.deepEqual(await MediaSets.getRidByPath(sdk(reader), set, { ...path, branchRid: 'ri.mio.main.branch.pictures' }), { mediaItemRid: id });
    await assert.rejects(MediaSets.getRidByPath(sdk(reader), set, { ...path, branchName: 'main', viewRid: 'ri.mio.main.view.pictures' }), { statusCode: 400 });
    await assert.rejects(MediaSets.reference(sdk(reader), set, id), { statusCode: 400 });
    await assert.rejects(MediaSets.get(sdk(reader), set), { statusCode: 400 });
    const denied = await issue('denied', 'denied', 'api:ontologies-read');
    await assert.rejects(MediaSets.get(sdk(denied), set, { preview: true }), { statusCode: 403 });
    await assert.rejects(MediaSets.getRidByPath(sdk(denied), set, path), { statusCode: 403 });
  });
  const persisted = (await sdk(reader)(type).fetchOne('property-upload')).media;
  assert.deepEqual(new Uint8Array(await (await persisted.fetchContents()).arrayBuffer()), bytes);
  const reopened = await sdk(reader)(type).fetchOne('committed');
  assert.deepEqual(new Uint8Array(await (await reopened.media.fetchContents()).arrayBuffer()), bytes);
});

test('official OSDK decrypts CipherText through the licensed key holder and respects row visibility', { timeout: 15000 }, async t => {
  const { CompactEncrypt, compactDecrypt } = await import('jose');
  const origin = 'https://yataverse.com';
  const ontology = 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222';
  const object = { type: 'object', apiName: 'ProtectedPerson' } as const;
  const channelRid = 'ri.bellaso.main.cipher-channel.test-channel';
  const unlicensedChannel = 'ri.bellaso.main.cipher-channel.other-channel';
  const key = randomBytes(32);
  const encode = new TextEncoder();
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  const encrypt = async (plaintext: string, id: string, branch: string, channel = channelRid) => {
    const sealed = await new CompactEncrypt(encode.encode(plaintext)).setProtectedHeader({
      alg: 'dir', enc: 'A256GCM', typ: 'authoritative-cipher-fixture', id, branch, channel,
    }).encrypt(key);
    return 'CIPHER::' + channel + '::' + sealed + '::CIPHER';
  };
  const main = await encrypt('main secret 復号', 'é/read', 'main');
  const lab = await encrypt('branch secret', 'é/read', 'lab');
  const input = {
    id: 'ciphertext-fixture',
    objectTypes: [{ id: object.apiName, key: ['id'], attributes: { id: 'string', label: 'string', secure: 'cipherText' },
      defaultCipherChannelRids: { secure: defaultChannel } }],
    connectors: [{ id: 'rows', objectType: object.apiName }],
    facts: [
      { connectorId: 'rows', id: 'é/read', label: 'ordinary text', secure: main },
      { connectorId: 'rows', id: 'copied', label: 'same wire value elsewhere', secure: main },
      { connectorId: 'rows', id: 'other-channel', label: 'other channel', secure: await encrypt('another secret', 'other-channel', 'main', unlicensedChannel) },
      { connectorId: 'rows', id: 'empty', label: 'no value', secure: null },
    ],
    branches: { lab: { modifies: [{ objectType: object.apiName, primaryKey: 'é/read', properties: { secure: lab } }] } },
  };
  assert.throws(() => buildOntologySnapshot({
    ...input, facts: [{ ...input.facts[0], secure: 'plaintext must not be stored as ciphertext' }],
  }), { code: 'invalid-ciphertext' });
  const snapshot = buildOntologySnapshot(input);
  assert.deepEqual(verifyOntologySnapshot(snapshot.carBytes).facts.find(fact => fact.id === 'é/read').secure, main);

  const noLicense = { ...carReader, clientId: 'unlicensed-cipher-app' };
  const hidden = { ...carReader, clientId: 'cipher-cell-hidden', view: {
    rows: [{ objectType: object.apiName, primaryKey: 'é/read', properties: ['label'] }],
  } };
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (reader: typeof carReader, scope = 'api:ontologies-read') => new SignJWT({ scope, client_id: reader.clientId })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'cipher-read' }).setIssuer('https://auth.awai.network')
    .setAudience(origin).setSubject(reader.subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const fixture = await privateCarFixture(ontology, snapshot);
  const b2 = fakeB2();
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const bindings = {
    ...fixture.configuration, FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({ [snapshot.basisCid]: [carReader, noLicense, hidden] }),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'cipher-read' }] }),
  };
  const calls: { channel: string; subject: string; clientId: string; branch: string }[] = [];
  let revoked = false;
  let malformedResponse = false;
  let redirectResponse = false;
  const { mf } = await start(bindings, b2, undefined, false, undefined, {
    FOUNDRY_CIPHER_AUTHORITY: async request => {
      if (request.url === 'https://cipher-authority.invalid/v1/encrypt') {
        assert.equal(request.headers.get('authorization'), null);
        const body = await request.json();
        if (body.subject !== carReader.subject || body.clientId !== carReader.clientId || body.ontologyRid !== ontology
            || body.objectType !== object.apiName || body.property !== 'secure' || body.issuer !== 'https://auth.awai.network'
            || ![channelRid, defaultChannel].includes(body.channelRid)) return Response.json({ internal: 'denied' }, { status: 403 });
        return Response.json({ ciphertext: await encrypt(body.plaintext, body.primaryKey ?? 'default', body.branch, body.channelRid),
          internal: 'holder metadata' });
      }
      assert.equal(request.url, 'https://cipher-authority.invalid/v1/decrypt');
      assert.equal(request.method, 'POST');
      assert.equal(request.headers.get('authorization'), null);
      const body = await request.json();
      calls.push({ channel: body.channelRid, subject: body.subject, clientId: body.clientId, branch: body.branch });
      if (revoked || body.issuer !== 'https://auth.awai.network' || body.subject !== carReader.subject
          || body.clientId !== carReader.clientId || body.channelRid !== channelRid) {
        return Response.json({ internal: 'private license diagnostic' }, { status: 403 });
      }
      if (malformedResponse) return Response.json({ internal: 'private diagnostic' });
      if (redirectResponse) return Response.redirect('https://other.invalid/decrypt');
      const sealed = body.ciphertext.split('::')[2];
      const { protectedHeader, plaintext } = await compactDecrypt(sealed, key);
      if (body.ontologyRid !== ontology || body.objectType !== object.apiName || body.property !== 'secure'
          || protectedHeader.id !== body.primaryKey || protectedHeader.branch !== body.branch
          || protectedHeader.channel !== body.channelRid) return new Response(null, { status: 403 });
      return Response.json({ plaintext: utf8.decode(plaintext), internal: 'private holder metadata' });
    },
  });
  t.after(() => mf.dispose());
  const [token, denied, masked, missingScope] = await Promise.all([
    issue(carReader), issue(noLicense), issue(hidden), issue(carReader, 'api:mediasets-read'),
  ]);
  const sdk = (bearer: string | (() => string), branch?: string) => createClient(origin, ontology,
    async () => typeof bearer === 'string' ? bearer : bearer(),
    { UNSTABLE_DO_NOT_USE_BRANCH: branch }, (input, init) => mf.dispatchFetch(input, init));
  const raw = (credential?: string, id = 'é/read', property = 'secure', query = '') => mf.dispatchFetch(
    origin + '/api/v2/ontologies/' + ontology + '/objects/' + object.apiName + '/' + encodeURIComponent(id)
      + '/ciphertexts/' + property + '/decrypt' + query,
    { headers: credential ? { authorization: 'Bearer ' + credential } : {} },
  );

  assert.equal((await raw()).status, 401);
  assert.equal((await raw(missingScope)).status, 403);
  assert.equal((await raw(token, 'é/read', 'label')).status, 404);
  assert.equal((await raw(token, 'empty')).status, 404);
  assert.equal((await raw(masked)).status, 404);
  assert.equal((await raw(masked, 'copied')).status, 404);
  assert.equal(calls.length, 0);

  let grant = token;
  const { secure } = await sdk(() => grant)(object).fetchOne('é/read') as unknown as { secure: CipherText };
  grant = missingScope;
  await assert.rejects(secure.decrypt(), { statusCode: 403, errorName: 'PermissionDenied' });
  assert.equal(calls.length, 0);

  const row = await sdk(token)(object).fetchOne('é/read');
  assert.equal(row.secure.getValue(), main);
  assert.equal(await row.secure.decrypt(), 'main secret 復号');
  const branch = await sdk(token, 'lab')(object).fetchOne('é/read');
  assert.equal(branch.secure.getValue(), lab);
  assert.equal(await branch.secure.decrypt(), 'branch secret');
  assert.deepEqual(calls.map(entry => entry.branch), ['main', 'lab']);
  const result = await raw(token, 'é/read', 'secure', '?sdkPackageRid=ri.sdk.main.package.example&sdkVersion=1.0.0');
  assert.equal(result.status, 200);
  assert.match(result.headers.get('cache-control') ?? '', /no-store/);
  assert.deepEqual(await result.json(), { plaintext: 'main secret 復号' });

  const unlicensed = await sdk(denied)(object).fetchOne('é/read');
  assert.equal(unlicensed.secure.getValue(), main);
  await assert.rejects(unlicensed.secure.decrypt(), { statusCode: 403, errorName: 'DecryptCipherTextPermissionDenied' });
  assert.equal((await raw(token, 'other-channel')).status, 403);
  assert.equal((await raw(token, 'copied')).status, 403);
  revoked = true;
  const refused = await raw(token);
  assert.equal(refused.status, 403);
  assert.doesNotMatch(await refused.text(), /private license diagnostic/);
  revoked = false;
  malformedResponse = true;
  const malformed = await raw(token);
  assert.equal(malformed.status, 503);
  assert.doesNotMatch(await malformed.text(), /private diagnostic/);
  malformedResponse = false;
  redirectResponse = true;
  const callsBeforeRedirect = calls.length;
  assert.equal((await raw(token)).status, 503);
  assert.equal(calls.length, callsBeforeRedirect + 1);
  redirectResponse = false;
  const platformCipher = (bearer: string) => createPlatformClient(origin, async () => bearer, undefined,
    (input, init) => mf.dispatchFetch(input, init));
  const firstCipher = await checkCipherEncryption(platformCipher(token), ontology, object.apiName, channelRid);
  const opened = await compactDecrypt(firstCipher.split('::')[2], key);
  assert.equal(utf8.decode(opened.plaintext), cipherInput);
  assert.equal(opened.protectedHeader.id, 'é/read');
  const cipherFor = (bearer: string) => encryptionCalls(platformCipher(bearer), ontology, object.apiName);
  const labResult = await cipherFor(token).value('é/read', 'PREFER_DEFAULT', 'lab');
  assert.equal((await compactDecrypt(labResult.ciphertext.split('::')[2], key)).protectedHeader.branch, 'lab');
  await assert.rejects(cipherFor(denied).byType(), { statusCode: 403, errorName: 'UnauthorizedCipherOperation' });
  await assert.rejects(cipherFor(masked).value(), { statusCode: 404 });
  await assert.rejects(cipherFor(missingScope).value(), { statusCode: 403 });
  await assert.rejects(cipherFor(token).value('other-channel'), { statusCode: 403, errorName: 'UnauthorizedCipherOperation' });
  assert.equal(await row.secure.decrypt(), 'main secret 復号');
  const unbound = await start(bindings, b2);
  try {
    const response = await unbound.mf.dispatchFetch(origin + '/api/v2/ontologies/' + ontology + '/objects/'
      + object.apiName + '/' + encodeURIComponent('é/read') + '/ciphertexts/secure/decrypt', {
        headers: { authorization: 'Bearer ' + token },
      });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).errorName, 'CipherAuthorityUnavailable');
  } finally {
    await unbound.mf.dispose();
  }
});

test('official OSDK redeems media read tokens for only the authorized principal and cell', { timeout: 20000 }, async t => {
  const { base64url, CompactEncrypt, compactDecrypt } = await import('jose');
  const host = 'https://yataverse.com';
  const ontology = 'ri.ontology.main.ontology.99998888-7777-6666-5555-444433332222';
  const picture = { type: 'object', apiName: 'Picture' } as const;
  const add = { type: 'action', apiName: 'add-picture-reference' } as const;
  const set = 'ri.mio.main.media-set.read-token';
  const view = 'ri.mio.main.view.read-token';
  const item = (name: string) => 'ri.mio.main.media-item.' + name;
  const rawReference = (name: string) => ({
    mimeType: 'image/png', reference: { type: 'mediaSetViewItem' as const,
      mediaSetViewItem: { mediaSetRid: set, mediaSetViewRid: view, mediaItemRid: item(name) } },
  });
  const png = Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAE0lEQVR4nGP4z8AARGAChv6DAQB1pAv148sEswAAAABJRU5ErkJggg==', 'base64'));
  const snapshot = buildOntologySnapshot({
    id: 'media-read-token',
    objectTypes: [{ id: picture.apiName, key: ['id'], attributes: { id: 'string', media: 'mediaReference' } }],
    connectors: [{ id: 'images', objectType: picture.apiName }],
    facts: ['source', 'z-other'].map(id => ({ connectorId: 'images', id, media: rawReference('main') })),
    branches: { lab: { modifies: [{ objectType: picture.apiName, primaryKey: 'source', properties: { media: rawReference('lab') } }] } },
    mediaItems: ['main', 'lab'].map(name => ({
      mediaSetRid: set, mediaItemRid: item(name), mediaSetViewRids: [view], mediaType: 'image/png', path: name + '.png', bytes: png,
    })),
    actionTypes: { [add.apiName]: {
      apiName: add.apiName, displayName: 'Add picture reference', criteria: [], parameterOrdering: ['id', 'media'],
      parameters: { id: { dataType: { type: 'string' }, required: true }, media: { dataType: { type: 'mediaReference' }, required: true } },
      rules: [{ type: 'addObject', objectType: picture.apiName, propertyValues: {
        id: { type: 'parameterId', parameterId: 'id' }, media: { type: 'parameterId', parameterId: 'media' },
      } }],
    } },
  });
  const other = { ...carReader, clientId: 'other-media-app' };
  const revoked = { ...carReader, view: { rows: [{ objectType: picture.apiName, primaryKey: 'source', properties: [] }] } };
  const fixture = await privateCarFixture(ontology, snapshot);
  const b2 = fakeB2();
  b2.objects.set('/bucket/ipld/' + fixture.storeKey, fixture.encrypted);
  const acl = (owner = carReader) => JSON.stringify({ [snapshot.basisCid]: [owner, other] });
  const encodedKey = randomBytes(32).toString('base64url');
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (identity = carReader, scope = 'api:ontologies-read api:mediasets-transform api:ontologies-write') =>
    new SignJWT({ scope, client_id: identity.clientId }).setProtectedHeader({ alg: 'ES256', kid: 'media-read-token', typ: 'at+jwt' })
      .setIssuer('https://auth.awai.network').setAudience(host).setSubject(identity.subject)
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const [token, otherToken, noReadScope] = await Promise.all([issue(), issue(other), issue(carReader, 'api:mediasets-transform')]);
  const config = {
    ...fixture.configuration, FOUNDRY_PRIVATE_SNAPSHOTS: acl(), FOUNDRY_MEDIA_READ_TOKEN_KEY: encodedKey,
    FOUNDRY_MEDIA_TRANSFORM_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_TEMPORARY_OBJECT_SET_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'media-read-token' }] }),
  };
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'read-token-workerd-'));
  let { mf } = await start(config, b2, directory, false, directory);
  t.after(async () => { await mf.dispose(); await rm(directory, { recursive: true, force: true }); });
  const wire: { path: string; capability?: string; jobId?: string }[] = [];
  const sdk = (bearer: string, branch?: string) => createClient(host, ontology, async () => bearer,
    { UNSTABLE_DO_NOT_USE_BRANCH: branch }, async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const response = await mf.dispatchFetch(url, {
        method: request.method, headers: Object.fromEntries(request.headers),
        ...(request.method === 'POST' ? { body: await request.text() } : {}),
      });
      const capability = request.headers.get('ReadToken') ?? request.headers.get('Token') ?? undefined;
      const jobId = url.pathname.endsWith('/transform') && response.ok ? (await response.clone().json()).jobId : undefined;
      wire.push({ path: url.pathname, capability, jobId });
      return response;
    });
  const path = (name: string) => '/api/v2/mediasets/' + set + '/items/' + item(name);
  const raw = (mediaPath: string, bearer?: string, capability?: string, header = 'ReadToken') => mf.dispatchFetch(host + mediaPath, {
    headers: { ...(bearer ? { authorization: 'Bearer ' + bearer } : {}), ...(capability ? { [header]: capability } : {}) },
  });

  const client = sdk(token);
  const selected = await client(picture).fetchOne('source');
  const ref = selected.media.getMediaReference();
  const readToken = ref.reference.mediaSetViewItem.token;
  assert.equal(typeof readToken, 'string');
  assert.equal(readToken.split('.').length, 5);
  for (const [mediaPath, method, header] of [
    [path('main') + '/content', 'GET', 'readtoken'], [path('main') + '/transform', 'POST', 'token'],
  ]) {
    const preflight = await mf.dispatchFetch(host + mediaPath, { method: 'OPTIONS', headers: {
      origin: 'http://localhost:5173', 'access-control-request-method': method,
      'access-control-request-headers': 'authorization,' + header,
    } });
    assert.equal(preflight.status, 204);
    assert.ok(preflight.headers.get('access-control-allow-headers')?.split(', ').includes(header));
  }

  assert.equal((await raw(path('main') + '/content', token)).status, 403);
  const media = createMediaFromReference(client, ref);
  assert.deepEqual(new Uint8Array(await (await media.fetchContents()).arrayBuffer()), png);
  assert.equal((await media.fetchMetadata()).path, 'main.png');
  const search = (requested: unknown) => mf.dispatchFetch(host + '/api/v2/ontologies/' + ontology + '/objects/Picture/search', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ referenceSigningOptions: { signMediaReferences: requested } }),
  });
  const explicitlySigned = await (await search(true)).json();
  assert.equal(typeof explicitlySigned.data[0].media.reference.mediaSetViewItem.token, 'string');
  const unsigned = await (await search(false)).json();
  assert.deepEqual(unsigned.data[0].media, rawReference('main'));
  assert.equal((await search('true')).status, 400);
  const snapshotOptions = { $snapshot: true, $pageSize: 1, $orderBy: { id: 'asc' } } as const;
  const first = await client(picture).fetchPage(snapshotOptions);
  assert.equal(first.data[0].$primaryKey, 'source');
  assert.ok(first.data[0].media.getMediaReference().reference.mediaSetViewItem.token);
  const second = await client(picture).fetchPage({ ...snapshotOptions, $nextPageToken: first.nextPageToken });
  assert.equal(second.data[0].$primaryKey, 'z-other');
  assert.equal((await createMediaFromReference(client, second.data[0].media.getMediaReference()).fetchMetadata()).path, 'main.png');
  assert.equal((await selected.media.fetchFullMetadata()).itemMetadata.type, 'untyped');
  assert.equal((await raw(path('main') + '/content', undefined, readToken)).status, 401);
  for (const [name, bearer, capability] of [
    ['lab', token, readToken], ['main', otherToken, readToken], ['main', noReadScope, readToken],
    ['main', token, readToken + '.bad'],
  ]) assert.equal((await raw(path(name) + '/content', bearer, capability)).status, 403);

  const key = base64url.decode(encodedKey);
  const { plaintext, protectedHeader } = await compactDecrypt(readToken, key);
  const claims = JSON.parse(new TextDecoder().decode(plaintext));
  const expired = await new CompactEncrypt(new TextEncoder().encode(JSON.stringify({ ...claims, expires: 0 })))
    .setProtectedHeader(protectedHeader).encrypt(key);
  assert.equal((await raw(path('main'), token, expired)).status, 403);

  const lab = sdk(token, 'lab');
  const branch = await lab(picture).fetchOne('source');
  const branchMedia = createMediaFromReference(lab, branch.media.getMediaReference());
  assert.equal((await branchMedia.fetchMetadata()).path, 'lab.png');

  const transformed = await client(transformAndWait).transformAndWait({
    media, transformation: { $image: { $encoding: 'png', $operations: [{ $resize: { $width: 2 } }] } },
  });
  assert.equal(Buffer.from(await transformed.arrayBuffer()).readUInt32BE(16), 2);
  const startCall = wire.find(call => call.path === path('main') + '/transform')!;
  assert.equal(startCall.capability, readToken);
  const result = path('main') + '/transformationJobs/' + startCall.jobId + '/result?preview=true';
  assert.equal((await raw(result, token)).status, 404);
  assert.equal((await raw(result, token, readToken, 'Token')).status, 200);

  const scenario = await createScenario(client);
  await scenario(add).applyAction({ id: 'copy', media: ref });
  const copy = await scenario(picture).fetchOne('copy');
  const copyToken = copy.media.getMediaReference().reference.mediaSetViewItem.token;
  assert.ok(copyToken && copyToken !== readToken);
  const copyClaims = JSON.parse(new TextDecoder().decode((await compactDecrypt(copyToken, key)).plaintext));
  assert.equal(copyClaims.key, 'copy');
  assert.deepEqual(copyClaims.reference, rawReference('main'));
  assert.equal((await raw(path('main'), token, copyToken)).status, 200);

  await mf.dispose();
  ({ mf } = await start({ ...config, FOUNDRY_PRIVATE_SNAPSHOTS: acl(revoked) }, b2, directory, false, directory));
  assert.equal((await raw(path('main') + '/content', token, readToken)).status, 403);
  assert.equal((await raw(result, token, readToken, 'Token')).status, 403);
  await mf.dispose();
  const { FOUNDRY_MEDIA_READ_TOKEN_KEY: _unusedKey, ...withoutSigning } = config;
  ({ mf } = await start(withoutSigning, b2, directory, false, directory));
  const unavailable = await search(true);
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).errorName, 'MediaReferenceSigningUnavailable');
});

test('official Object Set projections and modifiers preserve typed identities and pagination', { timeout: 30000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.4355861a-8d09-4878-9292-8c32fdb4f552';
  const parent = { type: 'base', objectType: 'Parent' } as const;
  const child = { type: 'base', objectType: 'Child' } as const;
  const union = { type: 'union' as const, objectSets: [parent, child, parent] };
  const car = buildOntologySnapshot({
    branches: { lab: { deletes: [{ objectType: 'Parent', primaryKey: '999' }] } },
    id: 'worker-set-projections',
    objectTypes: [
      { id: 'Parent', key: ['id'], attributes: { id: 'string', name: 'string', note: 'string',
        scores: 'array<long>', ranked: 'array<struct<rank:integer,label:string>>', entry: 'struct<rank:integer,label:string>' },
        propertyModifiers: {
          scores: { reducers: [{ direction: 'ASCENDING_NULLS_LAST' }] },
          ranked: { reducers: [{ field: 'rank', direction: 'DESCENDING_NULLS_LAST' }], mainValue: { fields: ['label'] } },
          entry: { mainValue: { fields: ['label'] } },
        } },
      { id: 'Child', key: ['code'], attributes: { code: 'string', note: 'string' } },
      { id: 'Assignment', key: ['id'], attributes: { id: 'string', parentId: 'string', childId: 'string' } },
    ],
    connectors: [
      { id: 'parents', objectType: 'Parent' }, { id: 'children', objectType: 'Child' },
      { id: 'assignments', objectType: 'Assignment' },
    ],
    facts: [
      ...Array.from({ length: 1001 }, (_, i) => ({ connectorId: 'parents', id: String(i), name: 'P' + i, note: 'parent only',
        ...(i ? { scores: [], ranked: [], entry: { rank: 0, label: 'other' } } : { scores: ['9007199254740993', '9007199254740992'], entry: { rank: 2, label: 'single' },
          ranked: [{ rank: null, label: 'missing' }, { rank: 1, label: 'one' }, { rank: 3, label: 'three' }] }) })),
      { connectorId: 'children', code: '0', note: 'child only' },
      { connectorId: 'assignments', id: 'a', parentId: '0', childId: '0' },
      { connectorId: 'assignments', id: 'b', parentId: '999', childId: '0' },
    ],
    relations: [{
      sourceObjectType: 'Parent', targetObjectType: 'Child', sourceRelationApiName: 'children', targetRelationApiName: 'parents',
      backingObjectType: 'Assignment', sourceKeyColumn: 'parentId', targetKeyColumn: 'childId',
    }],
  });
  const b2 = fakeB2();
  for (const [cid, bytes] of car.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issue = (scope: string, client = 'sets', subject = 'reader') => new SignJWT({ scope, client_id: client })
    .setProtectedHeader({ alg: 'ES256', kid: 'sets', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const read = await issue('api:ontologies-read');
  const write = await issue('api:ontologies-read api:ontologies-write');
  const other = await issue('api:ontologies-read', 'other');
  const { mf } = await start({
    MAX_BLOCK_BYTES: '16777216', FOUNDRY_ONTOLOGY_RID: ontology, FOUNDRY_SNAPSHOT_CID: car.basisCid,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'sets' }] }),
    FOUNDRY_TEMPORARY_OBJECT_SET_KEY: randomBytes(32).toString('base64url'),
  }, b2);
  const host = 'https://yataverse.com';
  const preview = { preview: true } as const;

  t.after(() => mf.dispose());
  const fetcher = ((url, init) => mf.dispatchFetch(url, init)) as unknown as typeof fetch;
  const platform = (token: string) => createPlatformClient(host, async () => token, undefined, fetcher);
  const sets = OntologyObjectSets;
  const ref = await sets.createTemporary(platform(write), ontology, { objectSet: union }, preview);
  const query = { objectSet: { type: 'reference' as const, reference: ref.objectSetRid }, select: [], selectV2: [], pageSize: 333 };
  await assert.rejects(sets.createTemporary(platform(read), ontology, { objectSet: parent }, preview), { statusCode: 403 });
  assert.equal((await sets.loadMultipleObjectTypes(platform(other), ontology, query, preview)).data.length, 333);
  const stranger = await issue('api:ontologies-read', 'sets', 'another-reader');
  await assert.rejects(sets.loadMultipleObjectTypes(platform(stranger), ontology, query, preview), { statusCode: 404 });
  for (const selector of [{ type: 'titleProperty' }, { type: 'primaryKeyProperty' }] as const) {
    let pageToken: string | undefined;
    const seen = new Set<string>();
    const sizes = [];
    do {
      const result = await sets.loadMultipleObjectTypes(platform(read), ontology, {
        ...query, pageToken, selectV2: [selector], snapshot: selector.type === 'primaryKeyProperty',
      }, preview);
      sizes.push(result.data.length);
      assert.equal(result.totalCount, '1002');
      assert.ok(sizes.length <= 4);
      for (const row of result.data) {
        seen.add(row.$apiName + ':' + row.$primaryKey);
        const keys = row.$apiName === 'Child' ? ['code'] : selector.type === 'titleProperty' ? ['id', 'name'] : ['id'];
        assert.deepEqual(Object.keys(row).filter(key => !key.startsWith('$')).sort(), keys);
        if (keys.includes('name')) assert.equal(row.name, 'P' + row.$primaryKey);
      }
      pageToken = result.nextPageToken;
    } while (pageToken);
    assert.deepEqual(sizes, [333, 333, 333, 3]);
    assert.equal(seen.size, 1002);
    assert.ok(seen.has('Parent:0') && seen.has('Child:0'));
  }
  const lab = { ...preview, branch: 'lab' };
  const branchRef = await sets.createTemporary(platform(write), ontology, { objectSet: parent }, lab);
  const selection = { type: 'reference' as const, reference: branchRef.objectSetRid };
  const branchLinks = await sets.loadLinks(platform(read), ontology, { objectSet: selection, links: ['children'] }, lab);
  assert.equal(branchLinks.data.length, 1000);
  assert.equal(branchLinks.nextPageToken, undefined);
  assert.deepEqual(branchLinks.data.filter(row => row.linkedObjects.length).map(row => row.sourceObject.__primaryKey), ['0']);
  const links = (pageToken?: string) => sets.loadLinks(platform(read), ontology, { objectSet: parent, links: ['children'], pageToken }, preview);
  const first = await links();
  assert.ok(first.nextPageToken);
  const next = { objectSet: parent, links: ['children'], pageToken: first.nextPageToken };
  const invalid = { statusCode: 400, errorName: 'InvalidPageToken' };
  await assert.rejects(sets.loadLinks(platform(other), ontology, next, preview), invalid);
  await assert.rejects(sets.loadLinks(platform(stranger), ontology, next, preview), invalid);
  await assert.rejects(sets.loadLinks(platform(read), ontology, next, lab), invalid);
  await assert.rejects(sets.loadLinks(platform(read), ontology, { ...next, objectSet: selection }, preview), invalid);
  const last = await links(first.nextPageToken);
  assert.deepEqual([first.data.length, last.data.length, last.nextPageToken], [1000, 1, undefined]);
  // Exercise the typed SDK iterator as well as the lower-level pages. It
  // must continue past empty rows and flatten locators across both pages.
  let pages = 0;
  const client = createClient(host, ontology, async () => read, undefined, (input, init) => {
    if (new URL(input instanceof Request ? input.url : String(input)).pathname.endsWith('/objectSets/loadLinks')) pages++;
    return fetcher(input, init);
  });
  const parentType: ObjectTypeDefinition = { type: 'object', apiName: 'Parent' };
  // Use the very same set throughout. A rejected creation must never persist its definition.
  const writeOnly = await issue('api:ontologies-write');
  let credential = read;
  const scoped = createClient(host, ontology, async () => credential, undefined, fetcher);
  const parents = scoped(parentType);
  const count = () => parents.aggregate({ $select: { $count: 'unordered' } });
  const temporary = () => createAndFetchTempObjectSetRid(scoped, parents);
  const denied = { statusCode: 403, errorName: 'PermissionDenied' };
  assert.equal((await count()).$count, 1001);
  const before = b2.calls.put;
  await assert.rejects(temporary(), denied);
  credential = writeOnly;
  await assert.rejects(temporary(), denied);
  await assert.rejects(count(), denied);
  await assert.rejects(parents.fetchPage(), denied);
  const linksAttempt = parents.experimental_asyncIterLinks(['children']);
  await assert.rejects(linksAttempt[Symbol.asyncIterator]().next(), denied);
  assert.equal(b2.calls.put, before);
  credential = write;
  const savedRid = await temporary();
  assert.equal(b2.calls.put, before + 1);
  credential = read;
  assert.deepEqual(await sets.get(platform(read), ontology, savedRid, preview), parent);
  assert.equal((await count()).$count, 1001);
  const edges = [];
  for await (const edge of client(parentType).experimental_asyncIterLinks(['children'])) edges.push(edge);
  assert.equal(pages, 2);
  assert.deepEqual(edges, ['0', '999'].map(id => ({
    source: { $apiName: 'Parent', $primaryKey: id },
    target: { $apiName: 'Child', $primaryKey: '0' },
    linkType: 'children',
  })));
  const sources = [...first.data, ...last.data];
  assert.equal(new Set(sources.map(row => row.sourceObject.__primaryKey)).size, 1001);
  assert.deepEqual(sources.filter(row => row.linkedObjects.length).map(row => row.sourceObject.__primaryKey).sort(), ['0', '999']);
  const load = (body: object) => sets.load(platform(read), ontology, { objectSet: parent, select: [], selectV2: [], pageSize: 1, ...body });
  const level = (apiName: string, type: string) => ({
    type: 'propertyWithLoadLevel', propertyIdentifier: { type: 'property', apiName }, loadLevel: { type },
  });
  const modified = await load({ defaultLoadLevel: { type: 'applyReducersAndExtractMainValue' },
    selectV2: [level('scores', 'applyReducers'), level('entry', 'extractMainValue'), { type: 'property', apiName: 'ranked' }] });
  assert.equal(modified.data[0].scores, '9007199254740992');
  assert.equal(modified.data[0].entry, 'single');
  assert.equal(modified.data[0].ranked, 'three');
  const original = await load({ defaultLoadLevel: { type: 'applyReducers' }, selectV2: [level('ranked', 'noLoadLevel')] });
  assert.deepEqual(original.data[0].ranked, [{ rank: null, label: 'missing' }, { rank: 1, label: 'one' }, { rank: 3, label: 'three' }]);
  await assert.rejects(load({ selectV2: [level('ranked', 'unknown')] }), { statusCode: 400 });
  await assert.rejects(load({ selectV2: [{ type: 'propertyWithLoadLevel', loadLevel: { type: 'applyReducers' } }] }), { statusCode: 400 });
  await assert.rejects(load({ defaultLoadLevel: { type: 'unknown' } }), { statusCode: 400 });
  await assert.rejects(load({ pageToken: modified.nextPageToken, select: ['name'] }), { statusCode: 400 });
});

// Distinct subjects exercise the source and packed RDF budgets together.
for (const [count, shape] of [
  [10_001, 'base'], [20_001, 'base'], [60_000, 'base'], [60_000, 'long IRI'], [60_000, 'wide labels'], [80_000, 'labelled'],
  [80_001, 'labelled'], [100_000, 'with JSON-LD'], [100_001, 'labelled'], [170_000, 'labelled'], [210_000, 'labelled'],
] as const) test(`authenticated object iteration reads ${count} ${shape} facts without widening public or Dataset limits`, {
  // The largest cases cover both stores and CLI sealing under a single five-minute test token.
  timeout: count === 210_000 || shape === 'wide labels' ? 240_000 : count >= 80_000 ? 120_000 : 60_000,
}, async t => {
  const long = shape === 'long IRI';
  const wide = shape === 'wide labels';
  const labelFor = (id: string) => wide ? id + '語'.repeat(182) + id : 'standard';
  const labelled = wide || shape === 'labelled';
  const extra = shape === 'with JSON-LD';
  const { FOUNDRY_SNAPSHOT_LIMITS: limits } = await import('../../worker/src/ontology.mts');
  const ontology = 'ri.ontology.main.ontology.4e27b225-e842-4ae0-bf16-7661adca2713';
  const origin = 'https://yataverse.com';
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = await new SignJWT({ client_id: carReader.clientId, scope: 'api:ontologies-read api:sql-queries-execute' })
    .setProtectedHeader({ alg: 'ES256', kid: 'pages', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience(origin)
    .setSubject(carReader.subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const ids = Array.from({ length: count }, (_, i) => String(i + 1).padStart(Math.max(5, String(count).length), '0'));
  const prefix = long ? 'https://ontology.example.org/business/snapshots/2026/12/13/digital/objects/distribution/unique/items/supplier/warehouse/line/' : 'urn:';
  const snapshot = buildOntologySnapshot({
    id: 'pages', ...(count > 20_000 ? { baseIri: 'urn:p:' } : {}),
    ...(extra ? { jsonLd: { '@id': 'urn:jsonld', 'urn:score': 13.42 } } : {}),
    connectors: [{ id: 's', objectType: 'Screen' }],
    objectTypes: [{ id: 'Screen', key: ['id'], attributes: count > 20_000 && !labelled ? { id: 'string' } : { id: 'string', label: 'string' } }],
    facts: ids.map(id => ({
      connectorId: 's', id,
      ...(count > 20_000 ? { iri: prefix + id } : { label: 'item' }),
      ...(labelled ? { label: labelFor(id) } : {}),
    })),
  }, { limits });
  assert.ok(snapshot.stats.quads > 50_000);
  if (count > 100_000) {
    const { verifyOntologySnapshot } = await import('../../src/ontology.mts');
    assert.throws(() => verifyOntologySnapshot(snapshot.carBytes, {
      limits: { ...limits, objectPayload: { ...limits.objectPayload, maxOntologyFacts: 100_000 } },
    }), /maxFacts/);
  }
  if (count > 50_000) {
    assert.equal(snapshot.stats.quads, count * (labelled ? 5 : 4) + Number(extra));
    assert.ok(snapshot.packedRdf && snapshot.packedRdf.size > limits.objectPayload.maxSectionBytes);
    if (long) assert.ok(snapshot.packedRdf.size > 64 * 1024 * 1024);
    // This valid tail fails with workerd's exact-size zlib output limit.
    if (count === 80_000) assert.equal(snapshot.packedRdf.size % (1024 * 1024), 339_769);
    assert.ok(snapshot.carBytes.length < limits.objectPayload.maxBytes);
    if (wide) {
      assert.ok(snapshot.packedFacts && snapshot.packedFacts.size > 32 * 1024 * 1024);
      const { verifyOntologySnapshot } = await import('../../src/ontology.mts');
      assert.throws(() => verifyOntologySnapshot(snapshot.carBytes, { limits: {
        ...limits, objectPayload: { ...limits.objectPayload, factFrames: {
          ...limits.objectPayload.factFrames, maxBytes: 32 * 1024 * 1024,
        } },
      } }), /expanded facts bytes/);
    }
    if (count === 210_000) {
      assert.ok(snapshot.packedFacts && snapshot.packedFacts.size > limits.objectPayload.maxSectionBytes);
      assert.ok(snapshot.blocks.get(snapshot.blockCids.facts).length <= limits.objectPayload.maxSectionBytes);
    }
    if (count === 170_000) {
      const sizes = [...snapshot.blocks.values()].map(block => block.length);
      assert.ok(sizes.every(n => n <= limits.objectPayload.maxSectionBytes));
      assert.ok(sizes.reduce((sum, n) => sum + n, 0) > limits.objectPayload.maxSectionBytes);
    }
  } else {
    assert.ok(snapshot.carBytes.length > 8 * 1024 * 1024);
  }
  const settings = {
    MAX_BLOCK_BYTES: String(16 * 1024 * 1024), FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'pages' }] }),
    FOUNDRY_TEMPORARY_OBJECT_SET_KEY: randomBytes(32).toString('base64url'),
  };
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const { mf } = await start({ ...settings, FOUNDRY_SNAPSHOT_CID: snapshot.basisCid }, b2);
  t.after(() => mf.dispose());
  const metadata = origin + '/api/v2/ontologies/' + ontology + '/fullMetadata';
  assert.equal((await mf.dispatchFetch(metadata)).status, 401);
  const url = (await mf.ready).origin;
  // Slow initial CAR reads can leave the metadata connection idle for
  // several seconds. Isolate each SDK request on loopback without retries.
  const freshFetch: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    request.headers.set('connection', 'close');
    return fetch(request);
  };
  const client = createClient(url, ontology, async () => token, undefined, freshFetch);
  const type: ObjectTypeDefinition = { type: 'object', apiName: 'Screen' };
  const screens = client(type);
  const actual = [];
  for await (const screen of screens.asyncIter({ $orderBy: { id: 'asc' } })) {
    if (wide) assert.equal(Reflect.get(screen, 'label'), labelFor(ids[actual.length]));
    actual.push(screen.$primaryKey);
  }
  assert.deepEqual(actual, ids);
  const platform = createPlatformClient(url, async () => token, undefined, freshFetch);
  const sql = await SqlQueries.executeOntology(platform, {
    ontologyIdentifier: ontology, query: 'SELECT COUNT(*) AS total FROM Screen',
  }, { preview: true });
  const result = decodeArrowIpcStream(new Uint8Array(await sql.arrayBuffer()));
  assert.equal(Number(result.rows[0].total), ids.length);

  // The wide case exceeds the cache budget. Verify public denial on both paths.
  const reads = b2.calls.get;
  const publicRead = await mf.dispatchFetch(origin + '/ontology/v1/inspect/' + snapshot.basisCid);
  if (wide) {
    // A cold public reader rejects the oversized packed snapshot during verification.
    assert.ok(b2.calls.get > reads);
    assert.equal(publicRead.status, 422);
    assert.partialDeepStrictEqual(await publicRead.json(), { error: 'limit-exceeded' });
  } else {
    assert.equal(publicRead.status, 422);
    assert.partialDeepStrictEqual(await publicRead.json(), { error: 'limit-exceeded' });
    assert.equal(b2.calls.get, reads);
  }
  const headers = { authorization: 'Bearer ' + token };
  assert.equal((await mf.dispatchFetch(metadata, { headers })).status, 200);

  // Use the shipped sealer so the CLI cannot silently retain stricter public limits.
  await mkdir(join(process.cwd(), '.agent-output'), { recursive: true });
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'large-private-car-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const key = randomBytes(32).toString('base64url');
  const input = join(directory, 'source.car');
  const output = join(directory, 'sealed.jwe');
  await writeFile(input, snapshot.carBytes);
  const sealer = fileURLToPath(new URL('../osdk/seal-private-ontology-car.mts', import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, [sealer, ontology, input, output], {
    env: { ...process.env, FOUNDRY_PRIVATE_SNAPSHOT_KEY: key },
  });
  const sealed = JSON.parse(stdout);
  assert.equal(sealed.basisCid, snapshot.basisCid);
  const privateB2 = fakeB2();
  privateB2.objects.set('/bucket/ipld/' + sealed.storeKey, await readFile(output));
  const { mf: encrypted } = await start({
    ...settings, FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({ [snapshot.basisCid]: [carReader] }),
    FOUNDRY_PRIVATE_SNAPSHOT_KEY: key,
  }, privateB2);
  try {
    const privateClient = createClient((await encrypted.ready).origin, ontology, async () => token, undefined, freshFetch);
    const keys = [];
    for await (const screen of privateClient(type).asyncIter({ $orderBy: { id: 'asc' } })) {
      if (wide) assert.equal(Reflect.get(screen, 'label'), labelFor(ids[keys.length]));
      keys.push(screen.$primaryKey);
    }
    assert.deepEqual(keys, ids);
  } finally {
    await encrypted.dispose();
  }

  if (count !== 10_001) return;
  for (const fields of [
    { datasetTables: { data: { columns: [{ name: 'id', type: 'string' }], rows: ids.map(id => ({ id })) } } },
    { datasetFileChanges: { data: ids.map(path => ({ path, deleted: true })) } },
  ]) {
    const large = buildOntologySnapshot({ id: 'dataset', ...fields });
    const store = fakeB2();
    for (const [cid, bytes] of large.blocks) store.objects.set('/bucket/ipld/' + cid, bytes);
    const { mf: dataset } = await start({ ...settings, FOUNDRY_SNAPSHOT_CID: large.basisCid }, store);
    try {
      const response = await dataset.dispatchFetch(metadata, { headers });
      assert.equal(response.status, 503);
      assert.partialDeepStrictEqual(await response.json(), { errorName: 'SnapshotUnavailable' });
    } finally {
      await dataset.dispose();
    }
  }
});

test('official SDK resumes byte-limited pages across split UTF-8 objects in workerd', { timeout: 90_000 }, async t => {
  const { FOUNDRY_SNAPSHOT_LIMITS: limits } = await import('../../worker/src/ontology.mts');
  const ontology = 'ri.ontology.main.ontology.4e27b225-e842-4ae0-bf16-7661adca2713';
  const origin = 'https://yataverse.com';
  const ids = Array.from({ length: 10 }, (_, i) => String(i + 1).padStart(5, '0'));
  const label = (id: string) => id + '語'.repeat(1_600_000);
  const snapshot = buildOntologySnapshot({
    id: 'wide-page', baseIri: 'urn:p:', connectors: [{ id: 's', objectType: 'Screen' }],
    objectTypes: [{ id: 'Screen', key: ['id'], attributes: { id: 'string', label: 'string' } }],
    facts: ids.map(id => ({ id, label: label(id), iri: 'urn:' + id, connectorId: 's' })),
  }, { limits });
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = await new SignJWT({ client_id: 'wide-reader', scope: 'api:ontologies-read' })
    .setProtectedHeader({ alg: 'ES256', kid: 'page', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience(origin)
    .setSubject('wide-reader').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: ontology, FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'page' }] }),
    FOUNDRY_TEMPORARY_OBJECT_SET_KEY: randomBytes(32).toString('base64url'),
  }, b2);
  t.after(() => mf.dispose());
  const client = createClient((await mf.ready).origin, ontology, async () => token);
  const type: ObjectTypeDefinition = { type: 'object', apiName: 'Screen' };
  for (const snapshotMode of [false, true]) {
    const seen = [];
    const counts = [];
    let next: string | undefined;
    do {
      const page = await client(type).fetchPage({
        $snapshot: snapshotMode, $pageSize: 100, $orderBy: { id: 'asc' }, $nextPageToken: next,
      });
      counts.push(page.data.length);
      for (const row of page.data) {
        assert.ok(Reflect.get(row, 'label') === label(ids[seen.length]));
        seen.push(row.$primaryKey);
      }
      next = page.nextPageToken;
      assert.ok(seen.length <= ids.length && page.data.length > 0);
    } while (next);
    assert.deepEqual(counts, [6, 4]);
    assert.deepEqual(seen, ids);
  }
});

test('static RID reads retain fully qualified CAR types and distinct objects across pages', { timeout: 15000 }, async t => {
  const ontology = 'ri.ontology.main.ontology.3d52d69a-f7f3-49a9-a777-cbabf37c0cfe';
  const names = [...ridTypes, batchType.apiName];
  const snapshot = buildOntologySnapshot({
    id: 'static-rid',
    objectTypes: names.map(id => ({ id, key: ['itemId'], attributes: { itemId: 'string', label: 'string' } })),
    connectors: names.map((objectType, i) => ({ id: 'items' + i, objectType })),
    facts: names.flatMap((name, i) => (name === batchType.apiName ? batchRows : ridRows(name)).map(row => ({ connectorId: 'items' + i, ...row }))),
  });
  const b2 = fakeB2();
  for (const [cid, bytes] of snapshot.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = await new SignJWT({ scope: 'api:ontologies-read', client_id: 'rid-reader' })
    .setProtectedHeader({ alg: 'ES256', kid: 'rid', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject('rid-reader').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: ontology, FOUNDRY_SNAPSHOT_CID: snapshot.basisCid,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'rid' }] }),
  }, b2);
  t.after(() => mf.dispose());
  const origin = (await mf.ready).origin;
  const client = createClient(origin, ontology, async () => token);
  await assertRidReads(client);
  const ids = await assertBatchReads(client);
  const post = async (objectSet: unknown, extra = {}) => {
    const response = await mf.dispatchFetch(origin + '/api/v2/ontologies/' + ontology + '/objectSets/loadObjects', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ objectSet, select: [], selectV2: [], ...extra }),
    });
    await response.arrayBuffer();
    return response.status;
  };
  const large = { type: 'static', objects: ids.slice(0, 129) };
  assert.equal(await post({ type: 'static', objects: [...large.objects, null] }), 400);
  assert.equal(await post({ type: 'union', objectSets: [large] }), 400);
  assert.equal(await post({ type: 'static', objects: ['x'.repeat(1024 * 1024)] }), 413);
  const repeated = (rid: string, count: number) => ({ type: 'static', objects: Array(count).fill(rid) });
  assert.equal(await post(repeated(ids[0], 10_000)), 200);
  assert.equal(await post(repeated(ids[0], 10_001)), 413);
  const catalog = await client({ type: 'object', apiName: 'OntologySnapshot' } as const).fetchPage({ $includeRid: true });
  const catalogId = catalog.data[0]?.$rid;
  assert.ok(catalogId);
  assert.equal(await post(repeated(catalogId, 129)), 400);
  const padding = { padding: 'x'.repeat(32 * 1024) };
  assert.equal(await post({ type: 'base', objectType: batchType.apiName }, padding), 413);
  assert.equal(await post(large, padding), 413);
});

test('generated SDK casts and Action references keep Worker types with the same key distinct', async t => {
  const { assertInterfaceCasts, branches, component, mappings, itemRow, parentRow } =
    await import('../../test/foundry/interface-casts.mts');
  const { itemOnly, recordComponent } = await import('../../test/foundry/interface-actions.mts');
  const { inheritedModel, captioned, tagged, detailed, inheritedItem, captionParent } =
    await import('../../test/foundry/inheritance.mts');
  const { creatable, createMappings, lifecycleModel } = await import('../../test/foundry/interface-lifecycle.mts');
  const { editable, editMappings, renameActions } = await import('../../test/foundry/modify-interface.mts');
  const rid = 'ri.ontology.main.ontology.4e27b225-e842-4ae0-bf16-7661adca2713';
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = await new SignJWT({ client_id: 'owner', scope: 'api:ontologies-read api:ontologies-write api:sql-queries-execute' })
    .setProtectedHeader({ alg: 'ES256', kid: 'cast', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject('owner').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const car = buildOntologySnapshot({
    id: 'casts', branches, interfaces: [component, itemOnly, editable, creatable, captioned, tagged, detailed],
    sharedPropertyTypes: { caption: { type: 'string', displayName: 'Caption' } },
    actionTypes: { [recordComponent.apiName]: recordComponent, ...(await inheritedModel()).actionTypes, ...await renameActions(), ...(await lifecycleModel()).actionTypes },
    connectors: Object.keys(mappings).map(id => ({ id, objectType: id })),
    objectTypes: [{
      id: 'ProbeItem', name: 'Item', key: ['itemId'],
      attributes: { itemId: 'string', label: 'string', weight: 'integer', parentId: 'string' },
      implements: [component.id, itemOnly.id, editable.id, creatable.id, detailed.id],
      sharedPropertyTypeMapping: { caption: 'label' },
      propertyMapping: { [component.id]: mappings.ProbeItem, [editable.id]: editMappings.ProbeItem, [creatable.id]: createMappings.ProbeItem, [detailed.id]: inheritedItem },
    }, {
      id: 'ProbeParent', name: 'Parent', key: ['parentId'],
      attributes: { parentId: 'string', label: 'string', aux: 'string', extra: 'string' },
      implements: [component.id, editable.id, creatable.id, captioned.id],
      propertyMapping: { [component.id]: mappings.ProbeParent, [editable.id]: editMappings.ProbeParent, [creatable.id]: createMappings.ProbeParent, [captioned.id]: captionParent },
    }],
    facts: [{ connectorId: 'ProbeItem', ...itemRow }, { connectorId: 'ProbeParent', ...parentRow }],
  });
  const b2 = fakeB2();
  for (const [cid, bytes] of car.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: rid, FOUNDRY_SNAPSHOT_CID: car.basisCid,
    FOUNDRY_MAIN_WRITER_CLIENT_ID: 'owner', FOUNDRY_MAIN_WRITE_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'cast' }] }),
  }, b2);
  t.after(() => mf.dispose());
  await assertInterfaceCasts('https://yataverse.com', rid, token, async (input, init) => {
    const request = new Request(input, init);
    const result = await mf.dispatchFetch(request.url, {
      method: request.method, headers: Object.fromEntries(request.headers),
      body: request.body ? await request.text() : undefined,
    });
    return new Response(await result.arrayBuffer(), {
      status: result.status, headers: Object.fromEntries(result.headers),
    });
  });
});

test('generated SDK pivots both ways using Maker IR bindings in a Worker snapshot', t => workerLinkTest(t, false));
test('generated interface link Actions edit CAR edges atomically in workerd', t => workerLinkTest(t, true));

test('generated interface link Actions update an explicit CAR foreign key in workerd', t => workerLinkTest(t, true, true));

test('old CAR link revisions reconcile in SQL, scenarios and main without rewriting on validation', t =>
  workerLinkTest(t, true, true, true));

test('generated interface Actions retain decimal long keys in workerd', t =>
  workerLinkTest(t, true, true, false, 'long'));

async function workerLinkTest(
  t: import('node:test').TestContext, edit: boolean, backed = false, legacy = false, keyType = 'string',
) {
  const { assertLinkPivots, assertLinkActions, compileLinkActions, employee, task, linkModel, rows: stringRows, longRows } = await import('../../test/foundry/maker-links.mts');
  const rows = keyType === 'long' ? longRows : stringRows;
  const model = linkModel(edit ? compileLinkActions() : undefined);
  const rid = 'ri.ontology.main.ontology.4e27b225-e842-4ae0-bf16-7661adca2713';
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const token = await new SignJWT({ client_id: 'owner', scope: edit ? 'api:ontologies-read api:ontologies-write api:sql-queries-execute' : 'api:ontologies-read' })
    .setProtectedHeader({ alg: 'ES256', kid: 'links', typ: 'at+jwt' })
    .setIssuer('https://auth.awai.network').setAudience('https://yataverse.com')
    .setSubject('owner').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  const types = [employee, task] as const;
  const car = buildOntologySnapshot({
    id: model.id, actionTypes: model.actionTypes, connectors: types.map(id => ({ id, objectType: id })),
    interfaces: model.interfaces!.map(({ id, name, links }) => ({ id, name, properties: { title: 'string' }, links })),
    objectTypes: types.map(id => {
      const iface = model.interfaces!.find(item => item.implementingTypes!.includes(id))!;
      return {
        id, name: id.split('.').at(-1)!, key: ['id'], titleProperty: model.objectTypes[id].titleProperty,
        attributes: Object.fromEntries(Object.keys(rows[id][0]).map(key => [key, key === 'label' ? 'string' : keyType])),
        implements: [iface.id], propertyMapping: { [iface.id]: iface.propertyMapping![id] },
        linkMapping: { [iface.id]: iface.linkMapping![id] },
      };
    }),
    relations: [{
      sourceObjectType: employee, sourceRelationApiName: 'tasks', targetObjectType: task, targetRelationApiName: 'assignee',
      ...(backed ? { backingObjectType: task, sourceKeyColumn: 'employeeId', targetKeyColumn: 'id' }
        : { links: rows[task].map(row => ({ source: row.employeeId, target: row.id })) }),
    }],
    facts: types.flatMap(id => rows[id].map(row => ({ connectorId: id, ...row }))),
  });
  const b2 = fakeB2();
  for (const [cid, bytes] of car.blocks) b2.objects.set('/bucket/ipld/' + cid, bytes);
  const key = randomBytes(32).toString('base64url');
  const { mf } = await start({
    ...(edit ? { FOUNDRY_MAIN_WRITER_CLIENT_ID: 'owner', FOUNDRY_MAIN_WRITE_KEY: key,
      FOUNDRY_SCENARIO_KEY: randomBytes(32).toString('base64url') } : {}),
    FOUNDRY_SNAPSHOT_CID: car.basisCid, FOUNDRY_ONTOLOGY_RID: rid,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'links' }] }),
  }, b2);
  t.after(() => mf.dispose());
  const fetcher: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const result = await mf.dispatchFetch(request.url, {
      method: request.method, headers: Object.fromEntries(request.headers),
      body: request.body ? await request.text() : undefined,
    });
    return new Response(await result.arrayBuffer(), { status: result.status, headers: Object.fromEntries(result.headers) });
  };
  if (legacy) {
    const { workerMainWriteback } = await import('../../worker/src/foundry-main-writeback.mts');
    const revisions = await ayatoriScenarioRevisions(b2);
    const writer = workerMainWriteback(rid, key, revisions, true);
    const relationRid = car.registry.relations[0].rid;
    const move = [
      { type: 'deleteLink' as const, relationRid, sourceKey: 'e2', targetKey: 't3' },
      { type: 'addLink' as const, relationRid, sourceKey: 'e1', targetKey: 't3' },
    ];
    await writer.commit(await writer.load(), [], [], move);
    const before = await writer.load();
    const url = 'https://yataverse.com';
    const sdk = createPlatformClient(url, async () => token, undefined, fetcher);
    const client = createClient(url, rid, async () => token, undefined, fetcher);
    const scenario = await createScenario(client, { expireAfter: new Date(Date.now() + 120000) });
    const branch = scenario.getScenarioReference();
    async function checkOwner(id: string, scenarioRid?: string) {
      const arrow = await SqlQueries.executeOntology(sdk, {
        ontologyIdentifier: rid, scenarioRid, query: "SELECT employeeId FROM selected WHERE id = 't3'",
        tableProviders: { selected: { type: 'base', objectType: task } },
      }, { preview: true });
      assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await arrow.arrayBuffer())).rows, [{ employeeId: id }]);
      const query = { select: ['id'], scenarioRid };
      const page = await listLinkedObjects(sdk, rid, task, 't3', 'assignee', query);
      assert.deepEqual(page.data.map(row => row.__primaryKey), [id]);
    }
    const parameters = { source: { objectTypeApiName: task, primaryKeyValue: 't3' },
      target: { objectTypeApiName: employee, primaryKeyValue: 'e2' } };
    const name = 'team.people.new-owner';
    await checkOwner('e1');
    await checkOwner('e1', branch);
    await Actions.apply(sdk, rid, name, { parameters }, { scenarioRid: branch });
    await checkOwner('e2', branch);
    await checkOwner('e1');
    await Actions.apply(sdk, rid, name, { parameters, options: { mode: 'VALIDATE_ONLY' } });
    assert.deepEqual(await writer.load(), before);
    await Actions.apply(sdk, rid, name, { parameters });
    await checkOwner('e2');
    const saved = await writer.load();
    assert.equal(saved.edits.length, 1);
    assert.deepEqual(saved.linkEdits ?? [], []);
    await writer.commit(saved, [], [], [move[1], { ...move[0], type: 'addLink' }]);
    await assert.rejects(checkOwner('e1'), { statusCode: 409, errorName: 'OntologyLinkAssignmentConflict' });
    return;
  }
  const check = edit ? (url: string, rid: string, token: string, fetcher: typeof fetch) =>
    assertLinkActions(url, rid, token, fetcher, backed, rows) : assertLinkPivots;
  await check('https://yataverse.com', rid, token, fetcher);
}

test('standalone SDK package and repository reads have independent identity grants', async t => {
  const { checkPublication, packagePath, publication, repositoryRid, sdkRid, versionPath } =
    await import('../../test/foundry/sdk-package-fixture.mts');
  const { ontologySnapshot } = await import('../../ontology/yataverse.mts');
  const ontology = 'ri.ontology.main.ontology.' + randomUUID();
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const identity = { issuer, clientId: 'build-app' };
  const readers = [
    { ...identity, subject: 'generator', packageRids: [sdkRid], repositoryRids: [repositoryRid] },
    { ...identity, subject: 'packages', packageRids: [sdkRid] },
    { ...identity, subject: 'versions', repositoryRids: [repositoryRid] },
  ];
  const { mf } = await start({
    FOUNDRY_ONTOLOGY_RID: ontology,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'sdk' }] }),
    FOUNDRY_SDK_PACKAGES: JSON.stringify({ packages: [publication(ontology, ontologySnapshot.rid)], readers }),
  }, fakeB2());
  t.after(() => mf.dispose());
  const client = async (subject: string, clientId = identity.clientId, scope = 'api:ontologies-read') => {
    const token = await new SignJWT({ client_id: clientId, scope }).setProtectedHeader({ alg: 'ES256', kid: 'sdk', typ: 'at+jwt' })
      .setIssuer(issuer).setAudience(base).setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
    return (path: string, method = 'GET') => mf.dispatchFetch(base + path, { method, headers: { authorization: 'Bearer ' + token } });
  };
  await checkPublication(await client('generator'), ontology, ontologySnapshot.rid);
  const packages = await client('packages');
  const versions = await client('versions');
  assert.equal((await packages(packagePath)).status, 200);
  assert.equal((await versions(versionPath)).status, 200);
  assert.equal((await packages(versionPath)).status, 403);
  assert.equal((await versions(packagePath)).status, 403);
  for (const path of [packagePath, versionPath]) {
    assert.equal((await mf.dispatchFetch(base + path)).status, 401);
    for (const denied of [await client('other'), await client('generator', 'other'),
      await client('generator', identity.clientId, 'api:datasets-read'),
      await client('generator', identity.clientId, 'api:use-ontologies-read')]) {
      assert.equal((await denied(path)).status, 403);
    }
  }
});

test('developer releases require separate website and widget scopes plus identity grants', async t => {
  const { app, missing, widget, website, releases, checkReleases, catalog } =
    await import('../../test/foundry/developer-releases-fixture.mts');
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const identity = { issuer, clientId: 'cli' };
  const readers = [
    { ...identity, subject: 'all', applicationRids: [app, missing], widgetSetRids: [widget] },
    { ...identity, subject: 'website', applicationRids: [app] },
    { ...identity, subject: 'widget', widgetSetRids: [widget] },
  ];
  const { mf } = await start({
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'cli' }] }),
    FOUNDRY_DEVELOPER_RELEASES: JSON.stringify({ ...catalog, readers }),
  }, fakeB2());
  t.after(() => mf.dispose());
  const sites = 'third-party-application:deploy-application-website';
  const widgets = 'api:widgets-read';
  const both = sites + ' ' + widgets;
  const client = async (subject: string, scope = both, clientId = identity.clientId) => {
    const token = await new SignJWT({ client_id: clientId, scope }).setProtectedHeader({ alg: 'ES256', kid: 'cli', typ: 'at+jwt' })
      .setIssuer(issuer).setAudience(base).setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
    return (path: string, method = 'GET') => mf.dispatchFetch(base + path, { method, headers: { authorization: 'Bearer ' + token } });
  };
  const all = await client('all');
  await checkReleases(all);
  const websiteOnly = await client('website');
  const widgetOnly = await client('widget');
  assert.equal((await websiteOnly(website)).status, 200);
  assert.equal((await widgetOnly(releases)).status, 200);
  assert.equal((await websiteOnly(releases)).status, 403);
  assert.equal((await widgetOnly(website)).status, 403);
  const missingRead = await (await client('all', 'api:widgets-write'))(releases);
  assert.equal(missingRead.status, 403);
  assert.match(missingRead.headers.get('www-authenticate') ?? '', /scope="api:widgets-read"/);
  assert.equal((await (await client('all', 'yataverse:widget-releases-read'))(releases)).status, 200);
  assert.equal((await (await client('all', sites))(releases)).status, 403);
  assert.equal((await (await client('all', widgets))(website)).status, 403);
  const page = await (await all(releases + '?pageSize=1')).json();
  assert.equal((await widgetOnly(releases + '?pageToken=' + page.nextPageToken)).status, 400);
  for (const path of [website, releases]) {
    assert.equal((await mf.dispatchFetch(base + path)).status, 401);
    for (const read of [await client('all', both, 'another'), await client('unknown'),
      await client('all', 'api:ontologies-read'), await client('all', 'api:use-ontologies-read ' + both)]) {
      assert.equal((await read(path)).status, 403);
    }
  }
});

test('website versions survive coordinator and workerd restarts without granting readers write access', async t => {
  const { app, website } = await import('../../test/foundry/developer-releases-fixture.mts');
  const { afterRestart, exerciseWebsite, managed, upload, zip, versions } =
    await import('../../test/foundry/website-versions-fixture.mts');
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'website-'));
  const key = randomBytes(32).toString('base64url');
  const archiveKey = randomBytes(32).toString('base64url');
  let coordinator = await startFunctionExecutionCoordinator({ directory, key });
  const workers = [];
  const close = async () => {
    for (const worker of workers.splice(0)) await worker.dispose();
    await coordinator.close();
  };
  t.after(async () => { await close(); await rm(directory, { recursive: true, force: true }); });
  const b2 = fakeB2();
  let failSave = false;
  const egress = { ...b2, outbound: async request => {
    const url = new URL(request.url);
    if (url.hostname !== 'website-node.yataverse.test') return b2.outbound(request);
    if (failSave && url.pathname.endsWith('/save')) return new Response(null, { status: 503 });
    const payload = await request.text();
    assert.ok(!payload.includes('1.0.0') && !payload.includes(app));
    return fetch(new URL(url.pathname, coordinator.url), {
      method: request.method, headers: request.headers, body: payload,
    });
  } };
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const grant = { issuer, clientId: 'cli', applicationRids: [app] };
  const readers = ['readonly', 'writer'].map(subject => ({ ...grant, subject }));
  const bindings = {
    FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://website-node.yataverse.test',
    FOUNDRY_EXECUTION_COORDINATOR_KEY: key, FOUNDRY_WEBSITE_KEY: archiveKey,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'cli' }] }),
    FOUNDRY_DEVELOPER_RELEASES: JSON.stringify({ websites: [managed], readers, writers: [readers[1]] }),
  };
  const launch = async (extra = {}) => {
    const { mf } = await start({ ...bindings, ...extra }, egress);
    workers.push(mf);
    return mf;
  };
  const client = async (mf, sub = 'writer', scope = 'third-party-application:deploy-application-website') => {
    const token = await new SignJWT({ client_id: 'cli', scope }).setProtectedHeader({ alg: 'ES256', kid: 'cli', typ: 'at+jwt' })
      .setIssuer(issuer).setAudience(base).setSubject(sub).setIssuedAt().setExpirationTime('5m').sign(privateKey);
    return (path: string, init?: RequestInit) => mf.dispatchFetch(base + path, {
      ...init, headers: { ...init?.headers, authorization: 'Bearer ' + token },
    });
  };
  const first = await launch();
  const writer = await client(first);
  const reader = await client(first, 'readonly');
  const noScope = await client(first, 'writer', 'api:ontologies-read');
  for (const read of [reader, noScope]) {
    const denied = await read(upload('1.0.0'), zip());
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).errorName, 'UploadVersionPermissionDenied');
  }
  assert.equal((await reader(website)).status, 200);
  for (const id of ['UploadSnapshotVersion', 'DeployWebsite', 'UndeployWebsite', 'DeleteVersion']) {
    const path = id === 'DeleteVersion' ? versions + '/1.0.0'
      : id === 'UploadSnapshotVersion' ? versions + '/uploadSnapshot?version=1.0.0'
      : website + (id === 'DeployWebsite' ? '/deploy' : '/undeploy');
    const response = await reader(path, { method: id === 'DeleteVersion' ? 'DELETE' : 'POST' });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).errorName, id + 'PermissionDenied');
  }
  await exerciseWebsite(writer, await client(await launch()));
  await workers.pop().dispose();
  failSave = true;
  assert.equal((await writer(website + '/undeploy', { method: 'POST' })).status, 503);
  failSave = false;
  assert.equal((await (await reader(website)).json()).deployedVersion, '1.0.0');
  await workers.pop().dispose();
  const wrong = await client(await launch({ FOUNDRY_WEBSITE_KEY: randomBytes(32).toString('base64url') }));
  assert.equal((await wrong(versions)).status, 503);
  await close();
  coordinator = await startFunctionExecutionCoordinator({ directory, key });
  await afterRestart(await client(await launch()));
});

test('widget releases require independent set and repository grants across workerd instances', async t => {
  const { widget, releases } = await import('../../test/foundry/developer-releases-fixture.mts');
  const { exerciseWidgets, registration, widgetRestart, repository, publish, upload } =
    await import('../../test/foundry/widget-releases-fixture.mts');
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'widget-'));
  const key = randomBytes(32).toString('base64url');
  const archiveKey = randomBytes(32).toString('base64url');
  let coordinator = await startFunctionExecutionCoordinator({ directory, key });
  const workers = [];
  const close = async () => {
    for (const worker of workers.splice(0)) await worker.dispose();
    await coordinator.close();
  };
  t.after(async () => { await close(); await rm(directory, { recursive: true, force: true }); });
  const b2 = fakeB2();
  const egress = { ...b2, outbound: async request => {
    const url = new URL(request.url);
    if (url.hostname !== 'widget-node.yataverse.test') return b2.outbound(request);
    const payload = await request.text();
    assert.ok(!payload.includes('1.0.0') && !payload.includes(widget));
    return fetch(new URL(url.pathname, coordinator.url), {
      method: request.method, headers: request.headers, body: payload,
    });
  } };
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const identity = { issuer, clientId: 'cli' };
  const secondSet = widget + '-second';
  const readers = ['reader', 'direct', 'publisher', 'repository', 'split']
    .map(subject => ({ ...identity, subject, widgetSetRids: [widget, secondSet] }));
  const writers = [
    { ...identity, subject: 'direct', widgetSetRids: [widget] },
    { ...identity, subject: 'repository', repositoryRids: [repository] },
    { ...identity, subject: 'split', widgetSetRids: [widget] },
    { ...identity, subject: 'split', widgetSetRids: [secondSet], repositoryRids: [repository] },
    { ...identity, subject: 'publisher', widgetSetRids: [widget], repositoryRids: [repository] },
  ];
  const bindings = {
    FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://widget-node.yataverse.test',
    FOUNDRY_EXECUTION_COORDINATOR_KEY: key, FOUNDRY_WIDGET_RELEASE_KEY: archiveKey,
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'cli' }] }),
    FOUNDRY_DEVELOPER_RELEASES: JSON.stringify({
      widgetSets: [registration, { ...registration, widgetSetRid: secondSet }], readers, writers,
    }),
  };
  const launch = async () => {
    const { mf } = await start(bindings, egress);
    workers.push(mf);
    return mf;
  };
  const client = async (mf, sub = 'publisher', scope = 'api:widgets-read api:widgets-write') => {
    const token = await new SignJWT({ client_id: 'cli', scope }).setProtectedHeader({ alg: 'ES256', kid: 'cli', typ: 'at+jwt' })
      .setIssuer(issuer).setAudience(base).setSubject(sub).setIssuedAt().setExpirationTime('5m').sign(privateKey);
    return (path: string, init?: RequestInit) => mf.dispatchFetch(base + path, {
      ...init, headers: { ...init?.headers, authorization: 'Bearer ' + token },
    });
  };
  const first = await launch();
  const missingWrite = await (await client(first, 'publisher', 'api:widgets-read'))(publish(widget), upload());
  assert.equal(missingWrite.status, 403);
  const noPublish = await missingWrite.json();
  assert.equal(noPublish.errorName, 'PublishReleasePermissionDenied');
  assert.deepEqual(noPublish.parameters, { repositoryRid: widget });
  assert.match(missingWrite.headers.get('www-authenticate') ?? '', /scope="api:widgets-write"/);
  for (const scope of ['api:widgets-write', 'yataverse:widget-releases-write']) {
    const writer = await client(first, 'publisher', scope);
    assert.equal((await writer(releases)).status, 403);
    assert.equal((await writer(releases + '/9.9.9', { method: 'DELETE' })).status, 404);
  }
  for (const denied of [await client(first, 'reader'), await client(first, 'publisher', 'yataverse:widget-releases-read'),
    await client(first, 'repository')]) {
    assert.equal((await denied(publish(widget), upload())).status, 403);
    assert.equal((await denied(publish(repository), upload())).status, 403);
    const noDelete = await denied(releases + '/1.0.0%2Bbuild', { method: 'DELETE' });
    assert.equal(noDelete.status, 403);
    const deniedBody = await noDelete.json();
    assert.equal(deniedBody.errorName, 'DeleteReleasePermissionDenied');
    assert.deepEqual(deniedBody.parameters, { widgetSetRid: widget, releaseVersion: '1.0.0+build' });
  }
  const direct = await client(first, 'direct');
  assert.equal((await direct(publish(repository), upload())).status, 403);
  // The repository is allowed on a different set. No union of independent grants.
  const split = await client(first, 'split');
  assert.equal((await split(publish(repository), upload())).status, 403);
  assert.equal((await (await client(first))(publish(repository), upload(secondSet))).status, 403);
  await exerciseWidgets(await client(first), await client(await launch()));
  await close();
  coordinator = await startFunctionExecutionCoordinator({ directory, key });
  await widgetRestart(await client(await launch()));
});

test('hosted Website delivers the selected ZIP and isolates previews from viewers and API routes', async t => {
  const { app } = await import('../../test/foundry/developer-releases-fixture.mts');
  const { managed } = await import('../../test/foundry/website-versions-fixture.mts');
  const { checkHosting } = await import('../../test/foundry/hosted-website-fixture.mts');
  const directory = await mkdtemp(join(process.cwd(), '.agent-output', 'hosting-'));
  const key = randomBytes(32).toString('base64url');
  const coordinator = await startFunctionExecutionCoordinator({ directory, key });
  t.after(async () => { await coordinator.close(); await rm(directory, { recursive: true, force: true }); });
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const issuer = 'https://auth.awai.network';
  const base = 'https://yataverse.com';
  const writer = { issuer, clientId: 'cli', applicationRids: [app], subject: 'writer' };
  const viewer = { ...writer, subject: 'viewer' };
  const config = { websites: [managed], readers: [writer], writers: [writer], websiteViewers: [writer, viewer], websitePreviewers: [writer] };
  const b2 = fakeB2();
  const { mf } = await start({
    FOUNDRY_WEBSITE_HOSTS: 'site.example.com',
    FOUNDRY_EXECUTION_COORDINATOR_URL: 'https://website-node.yataverse.test',
    FOUNDRY_EXECUTION_COORDINATOR_KEY: key, FOUNDRY_WEBSITE_KEY: randomBytes(32).toString('base64url'),
    FOUNDRY_OAUTH_JWKS: JSON.stringify({ keys: [{ ...await exportJWK(publicKey), kid: 'cli' }] }),
    FOUNDRY_DEVELOPER_RELEASES: JSON.stringify(config),
  }, { ...b2, outbound: async request => {
    const url = new URL(request.url);
    assert.equal(url.hostname, 'website-node.yataverse.test');
    return fetch(new URL(url.pathname, coordinator.url), {
      method: request.method, headers: request.headers, body: await request.arrayBuffer(),
    });
  } });
  try {
    const client = async (subject, scope) => {
      const token = await new SignJWT({ client_id: 'cli', scope }).setProtectedHeader({ alg: 'ES256', kid: 'cli', typ: 'at+jwt' })
        .setIssuer(issuer).setAudience(base).setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);
      return (path, init?: RequestInit) => mf.dispatchFetch(new URL(path, base), {
        ...init, redirect: 'manual', headers: { ...init?.headers, authorization: 'Bearer ' + token },
      });
    };
    await checkHosting(client, path => mf.dispatchFetch(path, { redirect: 'manual' }));
  } finally { await mf.dispose(); }
});
