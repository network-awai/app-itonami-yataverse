import { CIPHER_TEXT_ROUTE, decryptCipherText } from './cipher-decryption.mts';
import { encryptCipherText, matchCipherEncryption, type CipherAuthority, type CipherPrincipal } from './cipher-encryption.mts';
import { wirePrimaryKey } from './wire-values.mts';
import { groupedEdges, pairSides, pairTable, wirePair, type GraphEdit, type GraphPlan, type LinkPair, type PairEdit } from './link-pairs.mts';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  asyncQueryNeedsStreaming, executeQueryFunction, hostedOntologyQueryType, hostedQueryEvents, isAsyncQuery, registerHostedQueries, requireQueryParameters,
  type AsyncQuery, type QueryFunction,
} from './async-query.mts';
import {
  createFunctionExecutions, functionExecutionRoute, parseFunctionResultTimeout, requireFunctionExecutionPreview,
} from './function-executions.mts';
import {
  functionValueTypeRoute, ontologyValueTypes, readFunctionValueType, readOntologyValueType, registerFunctionValueTypes, type FunctionValueType,
} from './function-value-types.mts';
import { remoteFunctionExecutions } from './remote-function-executions.mts';
import { functionsQueryRoute, functionVersionsByRid, parseAsyncFunction, readFunctionsQueryMetadata, requireFunctionsQueryPreview } from './functions-query.mts';
// Loopback Foundry Ontology API v2 server for the official @osdk/client.
//
// Binds 127.0.0.1 only, checks the Host header (DNS-rebinding guard) and a
// bearer token on every request and WebSocket upgrade. The token lives in
// memory only; it is never logged or written.
//
// Browser access (React / Tauri WebView UIs built on @osdk/react): only the
// origins in isAllowedOrigin() (./cors.mts) get CORS headers. A preflight (OPTIONS) is
// answered without the bearer token, but still behind the Host check. A
// request or WebSocket upgrade that carries any other Origin is refused, so a
// token that leaked into a page on another origin cannot be used from it.
import { declaredColumnTypes, ontologyTypeName, type SqlArrowType } from '../ontology-sql-types.mts';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { interfaceReadRoute, interfaceRequest, readInterfaceObjects } from './interface-reads.mts';
import { interfaceMetadata, runtimeInterfaceMetadata, interfaceScopes, requireInterface, requireInterfaceLink, type InterfaceDeclaration, type InterfaceScope } from './interface-sets.mts';
import { computeCrossOntologyCoverage, projectResident, resolveObjectType, type ActionTypeModel, type LinkModel, type ObjectTypeModel, type OntologyModel, type ResidentActionMode } from './model.mts';
import { OntologyStore, StoreError, pkKey, type Change, type PrimaryKey, type Row, type Rows } from './store.mts';
import { validateAggregateOptions } from './aggregation-validation.mts';
import { aggregate, evaluateObjectSet, findLink, linksFrom, objectRid, order, page, parseObjectRid, traverse, type EvalContext, type Hit } from './query.mts';
import { actionConflictDescription, actionKeyFor, type ActionClaim } from './action-idempotency.mts';
import { ACTION_RUN_MS } from './action-receipts.mts';
import { mediaSetWriteRoute } from './media-catalog.mts';
import { MEDIA_ITEM_ROUTE, MEDIA_PROPERTY_UPLOAD_ROUTE, MEDIA_PROPERTY_ROUTE, mediaItemResponse, readMediaProperty, requireMediaItem, type MediaRecords } from './media-read.mts';
import { agentDefinitionVersionRoute } from './foundry-agent-definitions.mts';
import { agentSessionRoute } from './foundry-agent-sessions.mts';
import type { LocalMedia } from './local-media.mts';
import { localAgents, type LocalAgents } from './local-agents.mts';
import { HISTORY_ROUTE, localHistory, readEditHistory } from './edit-history.mts';
import { actionEdits, actionRequest, actionTypeRid, editsResponse, linkTypeMappings, validateAction, type ActionArguments } from './actions.mts';
import { actionMetadataQuery, actionMetadataRoute, readActionMetadata } from './action-metadata.mts';
import {
  queryTypeBatchRequest, queryTypeCatalogRoute, queryTypeEntries, queryTypeLookup, queryTypeMetadataEntries, readQueryTypeCatalog, validateQueryTypeCatalogQuery,
} from './ontology-query-catalog.mts';
import { syntheticRows } from './seed.mts';
import { localWebsites } from './website-storage.mts';
import { websiteMethod } from './website-versions.mts';
import { developerCatalog, developerRoute, type DeveloperReleases } from './developer-releases.mts';
import { createMemoryWebsiteStore, type DevModeState } from './widget-dev-mode.mts';
import {
  handleLanguageModelRequest, LANGUAGE_MODELS_REQUEST_HEADERS, languageModelRoute, normalizeLanguageModelsConfig,
  type LanguageModelsConfig,
} from './language-models.mts';
import {
  aipStudioAllowedMethods,
  aipStudioRoute,
  aipStudioScope,
  createMemoryAipAgentsSessionStore,
  readCappedWebBody,
  serveAipAgentsRequest,
  type AipAgentsConfig,
} from './aip-agents.mts';
import {
  resolveStudioFunction,
  type DocumentAccess,
  type FunctionLocator,
  type ObjectQueryOperation,
  type OpenFunctionTool,
  type OpenObjectAccess,
  type StudioObjectQueryAccess,
} from './aip-agents-runtime.mts';
import { requestEmbeddingTexts, requestEmbeddings } from './text-nearest-neighbors.mts';
import {
  EMBEDDINGS_PATH,
  isLmsPath,
  LMS_REQUEST_HEADERS,
  llmProxyAllowedMethods,
  serveChatCompletion,
  serveEmbeddings,
  type LlmProxyConfig,
} from './llm-openai-proxy.mts';
import {
  mediaTransformAllowedMethods,
  mediaTransformPermissionErrorName,
  mediaTransformRoute,
} from './media-transforms.mts';
import {
  adminUsersGroupsAllowedMethods,
  adminUsersGroupsRoute,
  createAdminUsersGroupsStore,
  handleAdminUsersGroupsRequest,
  type AdminDirectoryConfig,
} from './admin-users-groups.mts';
import {
  adminMarkingRoute,
  adminMarkingsAllowedMethods,
  handleAdminMarkingsRequest,
} from './admin-markings.mts';
import {
  adminOrganizationRoute,
  adminOrganizationsAllowedMethods,
  handleAdminOrganizationsRequest,
} from './admin-organizations.mts';
import {
  adminEnrollmentAuthAllowedMethods,
  adminEnrollmentAuthRoute,
  handleAdminEnrollmentAuthRequest,
} from './admin-enrollment-auth.mts';
import { sdkCatalog, sdkLookup, type StandaloneSdkPackage } from './sdk-packages.mts';
import { conjureLinksMethod, conjureLinksRoute, serveConjureLinks, type ConjureOntology } from './conjure-links.mts';
import {
  FUNCTION_EVENT_STREAM, STREAMING_QUERY_ROUTE, functionDataEvent, functionErrorEvent,
  ontologyQueryExecution, parseStreamingQueryRequest, queryNotFound, requireStreamingQueryPreview,
  selectOntologyQueryVersion, selectStreamingQuery, type OntologyQuerySelection,
} from './streaming-query.mts';
import { isInterfaceLinkRule } from './interface-link-actions.mts';
import { StagedOntologyTransaction, planDirectedLink, type LinkEdit } from './staged-transaction.mts';
import { CORS_ALLOW_HEADERS, CORS_ALLOW_METHODS, isAllowedOrigin } from './cors.mts';
import { metadataOptions, metadataSelection, objectBatchRoute, objectMetadataBatch, outgoingLinkBatch, ontologyFullMetadata, selectedQueryMetadata } from './ontology-metadata.mts';
import { fullMetadata, linkTypeSide, objectNotFoundParameters, objectTypeV2, ontologyV2, wireObject } from './object-wire.mts';
import { selection, loadObjectsPage, loadBulkObjectLinks, loadObjectLinksPage, objectListingQuery, parseBulkObjectLinks, validatePageOptions } from './object-set-reads.mts';
import { localSnapshotPages, projectSnapshotRows, readSnapshotPage, wantsSnapshotPage } from './object-set-snapshot.mts';
import { createLinkSubscription, type LinkSubscription } from './link-subscriptions.mts';
import { matchSeriesRoute, readTimeSeries } from './time-series-reads.mts';
import type { PublishedSeries } from './time-series.mts';
import { subscriptionUrl } from './branch-route.mts';
import { captureObjectMembership, diffObjectMembership, groupSubscriptions, subscriptionError, subscriptionFields, subscriptionFrames, subscriptionKey } from './subscription-wire.mts';
import { OntologyScenarios, scenarioChanges, scenarioLinkChanges, scenarioMergeEdits } from './scenarios.mts';
import { scenarioQueryParameters } from './scenario-wire.mts';
import { attachmentCardinality, attachmentReferences, rowAttachmentRids } from './attachment-values.mts';
import { ATTACHMENT_UPLOAD_LIMIT, LocalAttachments, attachmentMissing, inactiveAttachmentReferences, localAttachmentMetadata } from './local-attachments.mts';
import { applyOverlayToTables, findOntologyBranch } from '../ontology.mts';
import { addSqlProviderTables, sqlInterfaceTable, sqlObjectSetTable, sqlObjectSetView, type MaterializeSqlProviders } from './sql-object-set-tables.mts';
import {
  isTemporaryObjectSetRid, objectSetNotFound, TEMPORARY_OBJECT_SET_RID_PREFIX,
  TEMPORARY_OBJECT_SET_TTL_MS, validateTemporaryObjectSetQuery,
} from './temporary-object-set.mts';
import { DEFAULT_SQL_LIMITS, executeSql, executeOntologySqlFunction, defineOntologySqlFunction, ontologySqlFunctionMetadata, sqlJsonRows, SqlError } from '../ontology-sql.mts';
import {
  savedSqlCanceledResultsError, savedSqlFailedResultsError, savedSqlFormat, savedSqlRunningResultsError,
  savedSqlStatusBody, serializeSavedSql, validateSavedSqlFallbackBranches, validateSavedSqlFormat,
  validateSavedSqlQueryParams, type SavedSqlFormat, type SavedSqlState,
} from '../foundry-saved-sql.mts';
import { foundrySqlContentType } from '../foundry-sql-media.mts';
import {
  executeFoundryOntologySql, ONTOLOGY_SQL_CONTENT_TYPE, parseOntologySqlRequest, requireOntologySqlPreview,
} from '../foundry-ontology-sql.mts';
import { LocalFoundryDatasets, localDatasetJsonBodyLimit, matchLocalDatasetRoute } from '../foundry-datasets.mts';
import { nodeDatasetFileDecoders } from './dataset-file-decoders.mts';
import { SnapshotV2Error } from '../snapshot-v2/codec.mts';
import { createSnapshotV2OsdkPersistence, type SnapshotV2OsdkStoreAdapter } from '../snapshot-v2/osdk-server-adapter.mts';
import type { SnapshotV2OntologyStoreOptions, StoreEdit } from '../snapshot-v2/store-persistence.mts';

type Json = Record<string, any>;

export interface OsdkServerOptions {
  /** Explicit owner of the full server's single bearer. Enables retention of historical row values. */
  editHistoryUserId?: string;
  /** Explicit grant for the single loopback bearer, never a resident or staged credential. */
  agents?: LocalAgents;
  /** The single full-server bearer represents this principal at the private key holder. */
  cipherEncryption?: { authority: CipherAuthority; principal: CipherPrincipal };
  /** Decryption requires its own explicit grant, even when encryption is enabled. */
  cipherDecryption?: { authority: CipherAuthority; principal: CipherPrincipal };
  /** Opt in to Yataverse SQL function extensions on executeOntology. */
  ontologySqlExtensions?: boolean;
  /** Optional asynchronous execution settings for /api/v2/sqlQueries/execute (testing/parity). */
  asyncSql?: { defer?: (queryId: string) => Promise<void>; resultWaitMs?: number };
  /** Set managed on an empty Website or Widget Set registration to enable persistent writes with dataDir. */
  developerReleases?: DeveloperReleases;
  /** Optional offline deterministic Language Models v2 catalog override. */
  languageModels?: LanguageModelsConfig;
  /** Optional Foundry LLM OpenAI Proxy (/api/v2/llm/proxy/openai/v1/{chat/completions,embeddings}) configuration. */
  llmProxy?: LlmProxyConfig;
  /** Optional AIP Agents v2 catalog & sessions (/api/v2/aipAgents/agents/...) configuration. Ignored in resident mode. */
  aipAgents?: AipAgentsConfig;
  /** Optional offline Admin v2 Users/Groups directory for local parity. Ignored in resident mode. */
  adminDirectory?: AdminDirectoryConfig;
  /** Explicitly published SDKs visible to the full server's bearer. Ignored in resident mode. */
  sdkPackages?: readonly StandaloneSdkPackage[];
  models: OntologyModel[];
  token: string;
  dataDir?: string;
  port?: number;
  /** Seed an ontology with synthetic rows when its data directory has no snapshot. */
  seed?: boolean;
  /**
   * `resident` (the launchd service on 8788, one shared bearer token) serves
   * each model that carries a resident profile only as far as that profile
   * allows: unlisted object types and actions are 404, a `validate-only`
   * action refuses every apply except VALIDATE_ONLY, and applyBatch is
   * refused. Models without a profile are served in full, as before.
   * `full` (default; stage and test servers on synthetic data) ignores profiles.
   */
  profile?: 'resident' | 'full';
  /** Optional reusable Palantir Ontology SQL Functions served via /api/v2/ontologies/:ont/queries/:fn/execute. */
  sqlFunctions?: Json[];
  /** Trusted host functions backing explicitly registered loopback Action types. */
  stagedActions?: StagedAction[];
  /** Trusted TypeScript Functions that produce results as an AsyncIterable. */
  streamingFunctions?: readonly AsyncQuery[];
  /** Trusted Functions that return a single result. */
  functions?: readonly QueryFunction[];
  /** Published Value Type metadata for the spaces served by this loopback server. */
  valueTypes?: readonly FunctionValueType[];
  /** Trusted HTTPS node endpoint used to share asynchronous Function state. */
  executionCoordinator?: { url: string; key: string };
  /** Optional M:N relations projected into /api/v2/sqlQueries. */
  relations?: Json[];
  /** Optional interfaces projected into /api/v2/sqlQueries. */
  interfaces?: InterfaceDeclaration[];
  /** Optional named overlays for SQL, object reads and subscriptions. */
  branches?: Record<string, Json>;
  /** Isolated in-memory graph, installed before listening and never merged with a data directory. */
  initialGraph?: { modelId: string; rows: Rows; links: LinkPair[] };
  /** Verified series catalogs keyed by model ID, scoped to the rows served by this instance. */
  mediaItems?: MediaRecords;
  /** The configured principal is bound to one full server with one mounted ontology. */
  media?: LocalMedia;
  /** Separate, explicit grant for set-wide access to the single mounted public CAR. */
  directMediaSetRids?: ReadonlySet<string>;
  timeSeriesByModel?: ReadonlyMap<string, ReadonlyMap<string, PublishedSeries>>;
  /**
   * Opt-in persistence engine (`'legacy'` default; `'snapshot-v2'` mirrors committed
   * OntologyStore state into immutable CARv2 0x0401 snapshots via `SnapshotV2OsdkStoreAdapter`
   * and exposes `/api/v2/ontologies/:ont/snapshotV2/*` routes). Ignored in resident mode.
   */
  persistence?: 'legacy' | 'snapshot-v2';
  /** Optional `SnapshotV2OntologyStoreOptions` when `persistence: 'snapshot-v2'` is enabled. */
  snapshotV2Options?: SnapshotV2OntologyStoreOptions;
  log?: (entry: Json) => void;
}

export interface StagedActionContext {
  baseUrl: string;
  ontologyRid: string;
  transactionId: string;
  token: string;
}

export interface StagedAction {
  ontology: string;
  actionType: string;
  editObjectTypes?: readonly string[];
  editLinks?: readonly { objectType: string; linkType: string }[];
  invokeActions?: readonly string[];
  /** Resolve after the hosted function and its pending SDK edits have finished. */
  execute(context: StagedActionContext, parameters: Record<string, unknown>): unknown | Promise<unknown>;
}

export interface OsdkServer {
  url: string;
  port: number;
  stores: Map<string, OntologyStore>;
  snapshotV2Stores?: Map<string, SnapshotV2OsdkStoreAdapter>;
  datasets?: LocalFoundryDatasets;
  close(): Promise<void>;
}

const MAX_BODY_BYTES = 1024 * 1024;
// Local snapshot budget, separate from the wire limit. A snapshot can hold
// both the original row and its projection even for a refreshable delta.
const SUBSCRIPTION_LIMITS = { maxMembers: 10_000, maxBytes: 2 * MAX_BODY_BYTES };
const LOOPBACK = '127.0.0.1';
const API = '/api/v2/';

class HttpError extends StoreError {}

const digest = (value: string) => createHash('sha256').update(value).digest();

function tokenMatches(expected: Buffer, presented: string | undefined): boolean {
  if (!presented) return false;
  return timingSafeEqual(expected, digest(presented));
}

function bearer(request: IncomingMessage): string | undefined {
  const header = request.headers.authorization;
  const match = typeof header === 'string' ? /^Bearer (\S+)$/.exec(header) : null;
  return match?.[1];
}

function corsHeaders(origin: string | undefined): Record<string, string> {
  const headers: Record<string, string> = { vary: 'Origin' };
  if (origin !== undefined && isAllowedOrigin(origin)) headers['access-control-allow-origin'] = origin;
  return headers;
}

function hostAllowed(request: IncomingMessage, port: number): boolean {
  const host = request.headers.host;
  return host === `${LOOPBACK}:${port}` || host === `localhost:${port}`;
}

async function readJson(request: IncomingMessage, allowArray = false, requiredJsonLimit?: number): Promise<Json> {
  if (requiredJsonLimit && request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (requiredJsonLimit && size > requiredJsonLimit) throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
    chunks.push(chunk as Buffer);
  }
  if (!size && !requiredJsonLimit) return {};
  try {
    const bytes = Buffer.concat(chunks);
    const value = JSON.parse(requiredJsonLimit ? new TextDecoder('utf-8', { fatal: true }).decode(bytes) : bytes.toString('utf8'));
    if (!value || typeof value !== 'object' || (!allowArray && Array.isArray(value))) throw new Error('not an object');
    return value;
  } catch {
    throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
}

// ---------------------------------------------------------------- wire shapes

function queryList(url: URL, name: string): string[] {
  return url.searchParams.getAll(name).flatMap((value) => value.split(',')).filter(Boolean);
}


// ---------------------------------------------------------------- server

export async function startOsdkServer(options: OsdkServerOptions): Promise<OsdkServer> {
  if (!options.token || options.token.length < 32) throw new Error('a bearer token of at least 32 characters is required');
  if (options.initialGraph && (options.dataDir !== undefined || options.seed || options.models.length !== 1
      || options.models[0].id !== options.initialGraph.modelId)) {
    throw new Error('initial graph requires a matching isolated model');
  }
  const scenarios = new OntologyScenarios(options.dataDir, options.profile);
  try {
    return await listenOsdkServer(options, scenarios);
  } catch (error) {
    scenarios.close();
    throw error;
  }
}

async function listenOsdkServer(options: OsdkServerOptions, scenarios: OntologyScenarios): Promise<OsdkServer> {
  const releases = options.profile !== 'resident' && options.developerReleases
    ? developerCatalog(options.developerReleases) : undefined;
  if (options.profile !== 'resident' && options.languageModels) {
    normalizeLanguageModelsConfig(options.languageModels);
  }
  const adminUsersGroupsStore = options.profile !== 'resident' && options.adminDirectory
    ? createAdminUsersGroupsStore(options.adminDirectory) : undefined;
  const aipAgentsNow = options.aipAgents?.now ?? (() => new Date());
  const aipAgentsStore = options.profile !== 'resident'
    ? (options.aipAgents?.store ?? createMemoryAipAgentsSessionStore(aipAgentsNow)) : undefined;
  const devModeMemoryStore = createMemoryWebsiteStore<DevModeState>();
  const sdk = options.profile !== 'resident' && options.sdkPackages
    ? sdkCatalog(options.sdkPackages, new Set(options.models.map(model => model.rid))) : undefined;
  const agents = options.agents && options.profile !== 'resident' ? localAgents(options.agents, options.models) : undefined;
  const datasets = options.profile !== 'resident' ? new LocalFoundryDatasets(nodeDatasetFileDecoders) : undefined;
  const expected = digest(options.token);
  const attachmentOwner = expected.toString('hex');
  const attachments = new LocalAttachments(options.dataDir);
  const log = options.log ?? (() => {});
  const stores = new Map<string, OntologyStore>();
  for (const model of options.models) {
    const store = new OntologyStore(model, options.dataDir);
    if (options.initialGraph) store.replaceAll(options.initialGraph.rows, options.initialGraph.links);
    else if (!store.load()) {
      if (options.seed !== false) store.replaceAll(syntheticRows(model));
      else store.snapshot(); // an empty store still gets objects.json, so it can be backed up
    }
    stores.set(model.id, store);
  }
  const snapshotV2Stores = options.persistence === 'snapshot-v2' && options.profile !== 'resident'
    ? createSnapshotV2OsdkPersistence(options.models, options.snapshotV2Options)
    : undefined;
  if (snapshotV2Stores) {
    for (const [id, store] of stores.entries()) {
      const adapter = snapshotV2Stores.get(id);
      if (!adapter) continue;
      const rowsByType = store.snapshotData();
      if (Object.values(rowsByType).some((rows) => rows.length > 0)) {
        try {
          adapter.importLegacySnapshot(
            { ontology: id, source: store.model.source?.sha256 ?? null, seq: store.version, objects: rowsByType },
            { message: 'initial osdk server snapshot' },
          );
        } catch (err) {
          log({
            level: 'error',
            message: 'snapshot-v2 initial import failed',
            ontology: id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
  }
  if (options.media && (options.profile === 'resident' || stores.size !== 1)) throw new Error('Media needs one full ontology');
  const media = options.media && (await import('./local-media.mts')).localMedia(options.media,
    stores.values().next().value!, options.mediaItems, options.directMediaSetRids, (branch, rid) => {
      const owner = stores.values().next().value!;
      if (!rid) return ctxFor(owner, branch).store;
      const scenario = scenarios.get(rid, owner);
      checkScenarioBranch(scenario, branch);
      return ctxFor(scenario.store).store;
    });
  const temporary = new Map<string, { store: OntologyStore | StagedOntologyTransaction; definition: Json; expiresAt: number }>();
  const snapshotPages = localSnapshotPages();
  const sqlFunctionsMap = new Map<string, Json>();
  const sqlFunctionVersions = new Map<string, ReturnType<typeof defineOntologySqlFunction> & { publishedAt?: string }>();
  for (const fnDef of options.sqlFunctions ?? []) {
    const validated = defineOntologySqlFunction(fnDef);
    sqlFunctionsMap.set(validated.apiName, validated);
    sqlFunctionVersions.set(JSON.stringify([validated.apiName, validated.version]),
      { ...validated, publishedAt: fnDef.publishedAt });
  }
  function sqlFunction(apiName: string, selection: string | OntologyQuerySelection | undefined) {
    const version = typeof selection === 'string' ? selection : selection?.version;
    return selectOntologyQueryVersion(sqlFunctionVersions.values(), apiName, selection)
      ?? (version === undefined ? sqlFunctionsMap.get(apiName) : undefined);
  }
  for (const apiName of sqlFunctionsMap.keys()) sqlFunctionsMap.set(apiName, sqlFunction(apiName, undefined)!);
  interface SqlQueryEntry {
    queryId: string;
    status: SavedSqlState;
    columns: string[];
    columnTypes?: Map<string, SqlArrowType>;
    serializationFormat: SavedSqlFormat;
    rows: Json[];
    rowCount: number;
    basisCid: string;
    errorMessage: string | null;
    settled?: PromiseWithResolvers<void>;
  }
  const sqlQueries = new Map<string, SqlQueryEntry>();
  const pendingSqlQueries = new Set<Promise<void>>();
  const MAX_SQL_QUERIES = 128;
  const saveSqlQuery = (entry: SqlQueryEntry) => {
    while (sqlQueries.size >= MAX_SQL_QUERIES) {
      const oldest = sqlQueries.keys().next().value;
      if (oldest === undefined) break;
      sqlQueries.delete(oldest);
    }
    sqlQueries.set(entry.queryId, entry);
  };

  // What each store serves. The store itself keeps the full model, so rows of
  // object types a profile hides stay on disk untouched.
  interface View {
    model: OntologyModel;
    interfaces: InterfaceScope[];
    modes?: Record<string, ResidentActionMode>;
    scenarioRid?: string;
    transaction?: StagedOntologyTransaction;
  }
  const views = new WeakMap<OntologyStore, View>();
  for (const store of stores.values()) {
    const profile = options.profile === 'resident' ? store.model.resident : undefined;
    const model = profile ? projectResident(store.model, profile) : store.model;
    const declarations = options.interfaces?.filter(item => item.ontology
      ? item.ontology === model.apiName || item.ontology === model.rid || item.ontology === model.id
      : stores.size === 1 || item.implementingTypes?.some(type => Object.hasOwn(model.objectTypes, type))) ?? model.interfaces ?? [];
    views.set(store, { model, interfaces: interfaceScopes(model, declarations), modes: profile?.actions });
  }
  const viewOf = (store: OntologyStore) => views.get(store)!;
  function registerScenario(scenario: ReturnType<OntologyScenarios['get']>): void {
    views.set(scenario.store, { ...viewOf(scenario.owner), scenarioRid: scenario.rid });
    scenario.store.onChange(changes => notifyChanges(scenario.store, changes));
  }
  for (const scenario of scenarios.restore(stores, owner => viewOf(owner).model)) registerScenario(scenario);
  const typeIn = (view: View, store: OntologyStore, name: string) => {
    if (!view.model.objectTypes[name]) throw new HttpError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: name });
    return store.type(name);
  };

  function* attachmentRids(visibleOnly: boolean) {
    for (const store of [...stores.values(), ...scenarios.activeStores()]) {
      const model = visibleOnly ? viewOf(store).model : store.model;
      for (const type of Object.values(model.objectTypes)) {
        if (Object.values(type.properties).some(property => attachmentCardinality(property.dataType))) {
          for (const row of store.all(type.apiName)) yield* rowAttachmentRids(type, row);
        }
      }
    }
  }

  function canReadAttachment(rid: string): boolean {
    const file = attachments.get(rid);
    if (!file) return false;
    for (const reference of attachmentRids(true)) if (reference === rid) return true;
    if (!attachments.pending(file, attachmentOwner, Date.now())) return false;
    for (const reference of attachmentRids(false)) if (reference === rid) return false;
    return true;
  }

  function rememberFiles(rids: Iterable<string>): void {
    try { attachments.markLinked(rids); }
    catch { log({ level: 'error', message: 'OSDK attachment metadata update failed' }); }
  }

  function mirrorSnapshotV2Changes(store: OntologyStore, changes: Change[]): void {
    if (!snapshotV2Stores || !changes.length || stores.get(store.model.id) !== store) return;
    const adapter = snapshotV2Stores.get(store.model.id);
    if (!adapter) return;
    const edits: StoreEdit[] = [];
    for (const change of changes) {
      if (!change.before && change.after) {
        edits.push({ type: 'addObject', objectType: change.objectType, row: change.after });
      } else if (change.before && !change.after) {
        edits.push({ type: 'deleteObject', objectType: change.objectType, primaryKey: change.primaryKey });
      } else if (change.before && change.after) {
        const values: Record<string, unknown> = { ...change.after };
        for (const key of Object.keys(change.before)) {
          if (!(key in change.after)) values[key] = null;
        }
        edits.push({ type: 'modifyObject', objectType: change.objectType, primaryKey: change.primaryKey, values });
      }
    }
    if (!edits.length) return;
    try {
      adapter.commit(edits, { message: 'osdk server commit mirror' });
    } catch (err) {
      log({
        level: 'error',
        message: 'snapshot-v2 commit mirror failed',
        ontology: store.model.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function notifyChanges(store: OntologyStore, changes: Change[]): void {
    mirrorSnapshotV2Changes(store, changes);
    if (attachments.size) {
      rememberFiles(changes.flatMap(({ objectType, primaryKey }) => {
        const committed = store.get(objectType, primaryKey);
        return committed ? rowAttachmentRids(store.type(objectType), committed) : [];
      }));
    }
    broadcastChanges(store, changes);
  }

  let lastAttachmentSweep = -Infinity;
  function sweepAttachments(): void {
    const now = Date.now();
    if (!attachments.size || now - lastAttachmentSweep < 60_000) return;
    const references = new Set(attachmentRids(false));
    if (options.dataDir) {
      for (const rid of inactiveAttachmentReferences(options.dataDir, new Set(stores.keys()), now)) references.add(rid);
    }
    attachments.sweep(references, now);
    lastAttachmentSweep = now;
  }
  sweepAttachments();

  function attachmentOutput(rid: string, content: boolean, propertyProof = false): [number, Json] {
    const file = attachments.get(rid);
    if (!file || (!propertyProof && !canReadAttachment(rid))) throw attachmentMissing(rid);
    return [200, content ? {
      __rawBody: attachments.bytes(file), __contentType: file.mediaType, __download: true,
    } : localAttachmentMetadata(file)];
  }
  /** Refuse an object set that names an object type or link the profile hides (before evaluating it). */
  const guardObjectSet = (view: View, objectSet: unknown) => {
    if (!view.modes) return;
    const visit = (node: unknown, depth: number) => {
      if (depth > 64 || !node || typeof node !== 'object') return;
      if (Array.isArray(node)) { for (const item of node) visit(item, depth + 1); return; }
      const record = node as Json;
      if (typeof record.objectType === 'string' && !view.model.objectTypes[record.objectType]) {
        throw new HttpError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: record.objectType });
      }
      if (record.type === 'searchAround' && typeof record.link === 'string' && !view.model.links.some((link) => link.apiName === record.link)) {
        throw new HttpError(404, 'NOT_FOUND', 'LinkTypeNotFound', { linkType: record.link });
      }
      if (record.type === 'static') {
        // Static sets name objects by RID, which the resident profile does not serve.
        throw new HttpError(404, 'NOT_FOUND', 'ObjectSetNotFound', { type: record.type });
      }
      for (const value of Object.values(record)) visit(value, depth + 1);
    };
    visit(objectSet, 0);
  };
  const evaluate = (store: OntologyStore, objectSet: Json, context: EvalContext, mode: 'read' | 'subscription' = 'read') => {
    const view = viewOf(store);
    guardObjectSet(view, objectSet);
    const result = evaluateObjectSet(objectSet, mode === 'subscription' ? { ...context, forSubscription: true } : context);
    if (view.modes) {
      for (const type of result.types) typeIn(view, store, type);
    }
    return result;
  };

  const resolveStore = (name: string): OntologyStore => {
    for (const store of stores.values()) {
      if (store.model.apiName === name || store.model.rid === name) return store;
      if (store.model.aliases?.some((alias) => alias === name || `ri.ontology.yataverse.ontology.${alias}` === name)) return store;
    }
    throw new HttpError(404, 'NOT_FOUND', 'OntologyNotFound', { ontology: name });
  };

  const temporaryFor = (store: OntologyStore, rid: string, at: number): Json | undefined => {
    if (!isTemporaryObjectSetRid(rid)) return undefined;
    const saved = temporary.get(rid);
    if (!saved) return undefined;
    if (saved.expiresAt <= at) {
      temporary.delete(rid);
      return undefined;
    }
    if (saved.store !== (viewOf(store).transaction ?? store)) return undefined;
    guardObjectSet(viewOf(store), saved.definition);
    return saved.definition;
  };

  function preferredTargetOntology(model: OntologyModel, targetType: string, linkTypeId?: string): string | undefined {
    return model.crossOntologyLinks?.find((c) => c.targetType === targetType && (!linkTypeId || c.linkTypeId === linkTypeId))?.targetOntology
      ?? model.importedEntities?.objectTypes[targetType]?.sourceOntology;
  }

  function resolvePeerStore(targetType: string, preferredOntology?: string): OntologyStore | undefined {
    if (preferredOntology) {
      for (const candidate of stores.values()) {
        const m = viewOf(candidate).model;
        if ((candidate.model.apiName === preferredOntology || candidate.model.id === preferredOntology
          || candidate.model.rid === preferredOntology || candidate.model.aliases?.includes(preferredOntology))
          && Object.hasOwn(m.objectTypes, targetType)) {
          return candidate;
        }
      }
    }
    for (const candidate of stores.values()) {
      if (Object.hasOwn(viewOf(candidate).model.objectTypes, targetType)) return candidate;
    }
    return undefined;
  }

  function effectiveModelForTypes(base: OntologyModel, typeNames: Iterable<string>): OntologyModel {
    let extra: Record<string, ObjectTypeModel> | undefined;
    let typeOntologyIds: Record<string, string> | undefined;
    for (const typeName of typeNames) {
      if (Object.hasOwn(base.objectTypes, typeName)) continue;
      const peer = resolvePeerStore(typeName, preferredTargetOntology(base, typeName));
      const peerModel = peer ? viewOf(peer).model : undefined;
      const def = peerModel?.objectTypes[typeName];
      if (!def || !peerModel) continue;
      extra ??= { ...base.objectTypes };
      typeOntologyIds ??= { ...(base.typeOntologyIds ?? {}) };
      extra[typeName] = def;
      typeOntologyIds[typeName] = peerModel.id;
    }
    return extra ? { ...base, objectTypes: extra, typeOntologyIds } : base;
  }

  const ctxFor = (store: OntologyStore, branch?: string): EvalContext => {
    const at = Date.now();
    const temporary = { get: (rid: string) => temporaryFor(store, rid, at) };
    const { model, interfaces } = viewOf(store);
    const overlay = branchOverlay(branch);
    if (overlay) {
      return sqlObjectSetView(model, applyOverlayToTables(buildSqlSnapshot(store), overlay), temporary, interfaces).context;
    }
    const resolveType = (typeName: string): ObjectTypeModel => {
      if (Object.hasOwn(model.objectTypes, typeName)) return model.objectTypes[typeName];
      const peer = resolvePeerStore(typeName, preferredTargetOntology(model, typeName));
      if (peer) return viewOf(peer).model.objectTypes[typeName];
      throw new HttpError(404, 'NOT_FOUND', 'ObjectTypeNotFound', {
        objectType: typeName,
        ...(resolveObjectType(model, typeName) ? { reason: 'TargetOntologyNotMounted' } : {}),
      });
    };
    const followLink = (link: LinkModel, sourceRow: Row): Row[] => {
      if (Object.hasOwn(model.objectTypes, link.targetType)) return traverse(store, link, sourceRow);
      const targetStore = resolvePeerStore(link.targetType, preferredTargetOntology(model, link.targetType, link.linkTypeId));
      if (!targetStore) {
        throw new HttpError(404, 'NOT_FOUND', 'ObjectTypeNotFound', {
          objectType: link.targetType,
          linkType: link.apiName,
          reason: 'TargetOntologyNotMounted',
        });
      }
      return traverse(store, link, sourceRow, targetStore);
    };
    return { store, interfaces, temporary, resolveType, followLink };
  };

  const listFromHits = async (store: OntologyStore, url: URL, resolve: () => { hits: Hit[]; typeNames: string[] }) => {
    const baseView = viewOf(store).model;
    const body = objectListingQuery(url);
    const { select, orderBy, pageSize, pageToken, excludeRid } = body;
    function load(materialize: boolean) {
      const { hits, typeNames } = resolve();
      const view = effectiveModelForTypes(baseView, typeNames);
      if (select.length) selection(view, typeNames, { select });
      const sorted = order(hits, view, orderBy);
      const context = [url.pathname, select, orderBy ?? null, pageSize ?? null, store.model.id];
      if (url.searchParams.has('scenarioRid')) context.push(url.searchParams.get('scenarioRid')!);
      const branch = url.searchParams.get('branch');
      if (branch || excludeRid || body.derivedProperties !== null) {
        context.push(JSON.stringify([branch, excludeRid, body.derivedProperties]));
      }
      const transaction = viewOf(store).transaction;
      if (transaction) context.push(transaction.id);
      const result = materialize ? { data: sorted } : page(sorted, pageSize, pageToken, context);
      return {
        ...result, data: projectSnapshotRows(result.data, hit => wireObject(view, hit.type, hit.row, select, excludeRid), materialize),
        totalCount: String(sorted.length),
      };
    }
    return wantsSnapshotPage(body) ? readSnapshotPage({
      body, scope: [url.pathname, baseView.rid, url.searchParams.get('branch'), url.searchParams.get('scenarioRid'), options.profile,
        ...(viewOf(store).transaction ? [viewOf(store).transaction!.id] : [])],
      now: Date.now, store: snapshotPages, materialize: () => ({ result: load(true), cids: [] }),
    }) : load(false);
  };

  const buildSqlSnapshot = (selectedStore?: OntologyStore, schemaOnly = false): Json => {
    const targetStores = selectedStore ? [selectedStore] : [...stores.values()];
    const tables = new Map<string, Json>();
    const objectTypes: Json[] = [];
    const facts: Json[] = [];
    const interfaces: Json[] = [];
    const pairRelations: Json[] = [];

    for (const st of targetStores) {
      const { model: vModel, interfaces: scopes } = viewOf(st);
      for (const type of Object.values(vModel.objectTypes)) {
        const typeRows = schemaOnly ? [] : st.all(type.apiName);
        const pkCol = type.primaryKey;
        const pkIndex = new Map<string, Row>();
        const colMap = new Map<string, string>();
        const propNames = Object.keys(type.properties);
        for (const p of propNames) colMap.set(p.toLowerCase(), p);
        for (const r of typeRows) {
          const pkVal = r[pkCol];
          if (pkVal !== undefined && pkVal !== null) pkIndex.set(String(pkVal), r);
          for (const k of Object.keys(r)) {
            if (!colMap.has(k.toLowerCase())) colMap.set(k.toLowerCase(), k);
          }
          facts.push({
            ...r,
            id: String(r[pkCol] ?? ''),
            'ontology/type': type.apiName,
            'ontology/source': `osdk.${vModel.id}`,
          });
        }
        const rid = objectTypeV2(vModel, type).rid;
        const implemented = scopes.filter(scope => scope.mappings.has(type.apiName));
        objectTypes.push({
          id: type.apiName,
          name: type.displayName,
          rid,
          attributes: Object.fromEntries(propNames.map(p => [p, ontologyTypeName(type.properties[p].dataType)])),
          key: [pkCol],
          implements: implemented.map(scope => scope.type.apiName),
          propertyMapping: Object.fromEntries(implemented.map(scope => [scope.type.apiName, scope.mappings.get(type.apiName)])),
        });
        const entry = {
          name: type.apiName,
          rows: typeRows,
          pkColumn: pkCol,
          pkIndex,
          columnMap: colMap,
          columnTypes: declaredColumnTypes(Object.fromEntries(propNames.map(p => [p, type.properties[p].dataType]))),
          tableKind: 'ontology',
          ontologyKind: 'objectType',
          rid,
          palantirDeclaredCols: Object.freeze(new Set(propNames)),
        };
        tables.set(type.apiName.toLowerCase(), entry);
        tables.set(rid.toLowerCase(), entry);
      }

      for (const scope of scopes) {
        const hits = schemaOnly ? [] : [...scope.mappings.keys()].flatMap(type => st.all(type).map(row => ({ type, row })));
        const id = scope.type.apiName;
        const entry = { ...sqlInterfaceTable(id, scope, hits), rid: scope.rid };
        tables.set(id.toLowerCase(), entry);
        tables.set(scope.rid.toLowerCase(), entry);
        interfaces.push({ id, rid: scope.rid, properties: Object.fromEntries(
          Object.entries(scope.type.properties).map(([name, property]) => [name, ontologyTypeName(property.dataType)]),
        ) });
      }

      // Project OSDK link types as Palantir relation tables
      for (const link of vModel.links) {
        if (link.pairSide === 'B') continue;
        if (!link.pairSide && !Object.hasOwn(vModel.objectTypes, link.sourceType)
            && vModel.links.some(other => other.linkTypeId === link.linkTypeId && Object.hasOwn(vModel.objectTypes, other.sourceType))) {
          continue;
        }
        const pair = link.pairSide && pairTable(vModel, link.linkTypeId);
        const relRid = pair?.rid ?? `ri.ontology.yataverse.link-type.${vModel.id}.${link.linkTypeId}`;
        const colA = pair?.target ?? `${link.sourceType}_${link.apiName}`;
        const colB = pair?.source ?? `${link.targetType}_source`;
        const srcStore = Object.hasOwn(vModel.objectTypes, link.sourceType) ? st : resolvePeerStore(link.sourceType);
        const srcType = srcStore ? viewOf(srcStore).model.objectTypes[link.sourceType] : resolveObjectType(vModel, link.sourceType);
        const tgtStore = Object.hasOwn(vModel.objectTypes, link.targetType)
          ? st
          : resolvePeerStore(link.targetType, preferredTargetOntology(vModel, link.targetType, link.linkTypeId));
        const tgtType = tgtStore ? viewOf(tgtStore).model.objectTypes[link.targetType] : resolveObjectType(vModel, link.targetType);
        const relRows: Json[] = [];
        const srcRows = schemaOnly || !srcStore ? [] : srcStore.all(link.sourceType);
        const srcPk = srcType?.primaryKey;
        const tgtPk = tgtType?.primaryKey;
        if (srcPk && tgtPk && srcStore && tgtStore) {
          for (const sr of srcRows) {
            const targets = traverse(srcStore, link, sr, tgtStore);
            for (const tr of targets) {
              relRows.push({ [colA]: tr[tgtPk], [colB]: sr[srcPk] });
            }
          }
        }
        const relEntry = {
          name: relRid,
          rows: relRows,
          pkColumn: null,
          pkIndex: null,
          columnMap: new Map([[colA.toLowerCase(), colA], [colB.toLowerCase(), colB]]),
          columnTypes: declaredColumnTypes({
            [colA]: tgtPk && tgtType?.properties[tgtPk]?.dataType.type,
            [colB]: srcPk && srcType?.properties[srcPk]?.dataType.type,
          }),
          tableKind: 'ontology',
          ontologyKind: 'relation',
          rid: relRid,
          palantirDeclaredCols: Object.freeze(new Set([colA, colB])),
        };
        if (!tables.has(relRid.toLowerCase()) || relRows.length > 0) {
          tables.set(relRid.toLowerCase(), relEntry);
        }
        // Branch reads rebuild tables from the registry. Reuse the projected
        // rows so independently stored many-to-many links survive that rebuild.
        if (pair) {
          const { reverse } = pairSides(vModel, link.linkTypeId);
          pairRelations.push({
            rid: relRid, sourceObjectType: link.sourceType, sourceRelationApiName: link.apiName,
            targetObjectType: link.targetType, targetRelationApiName: reverse.apiName,
            links: relRows, requireVisibleLinkEndpoints: true,
          });
        }
      }
    }

    // Optional explicit relations & interfaces supplied in OsdkServerOptions
    for (const rel of options.relations ?? []) {
      const colA = `${rel.sourceObjectType}_${rel.sourceRelationApiName}`;
      const colB = `${rel.targetObjectType}_${rel.targetRelationApiName}`;
      const relRows = (schemaOnly ? [] : rel.links ?? []).map((l: Json) => ({
        [colA]: Object.hasOwn(l, colA) ? l[colA] : l.target,
        [colB]: Object.hasOwn(l, colB) ? l[colB] : l.source,
      }));
      const rid = rel.rid ?? `ri.ontology.main.relation.${rel.apiName ?? colA}`;
      const entry = {
        name: rid,
        rows: relRows,
        pkColumn: null,
        pkIndex: null,
        columnMap: new Map([[colA.toLowerCase(), colA], [colB.toLowerCase(), colB]]),
        tableKind: 'ontology',
        ontologyKind: 'relation',
        rid,
        palantirDeclaredCols: Object.freeze(new Set([colA, colB])),
      };
      tables.set(rid.toLowerCase(), entry);
      if (rel.apiName) tables.set(String(rel.apiName).toLowerCase(), entry);
    }

    const versionSig = targetStores.map((st) => {
      const scope = viewOf(st).scenarioRid;
      return scope ? `${st.model.id}:${scope}:${st.version}` : `${st.model.id}:${st.version}`;
    }).join(',');
    return {
      basisCid: `osdk-live:${versionSig}`,
      registry: {
        objectTypes,
        connectors: targetStores.flatMap((st) =>
          Object.keys(viewOf(st).model.objectTypes).map((ot) => ({ id: `osdk.${st.model.id}`, objectType: ot })),
        ),
        relations: [...pairRelations, ...(options.relations ?? [])],
        interfaces,
      },
      facts,
      quads: [],
      joinMappings: [],
      tables,
      branches: options.branches ?? {},
      sqlFunctions: [...sqlFunctionsMap.values()],
    };
  };

  function branchOverlay(branch?: string) {
    if (branch === undefined || branch === 'main' || branch === 'master') return undefined;
    const overlay = findOntologyBranch(options.branches, branch);
    if (!overlay) throw new HttpError(404, 'NOT_FOUND', 'OntologyBranchNotFound', { branch });
    return overlay;
  }

  function functionSnapshot(store: OntologyStore, branch?: string) {
    const overlay = branchOverlay(branch);
    const snapshot = buildSqlSnapshot(store);
    return overlay ? { ...snapshot, tables: applyOverlayToTables(snapshot, overlay) } : snapshot;
  }

  function readScenarioBase(owner: OntologyStore, branch: string | undefined): Record<string, Row[]> {
    const model = viewOf(owner).model;
    const names = Object.keys(model.objectTypes);
    const overlay = branchOverlay(branch);
    if (!overlay) return Object.fromEntries(names.map(name => [name, owner.all(name)]));
    const context = sqlObjectSetView(model, applyOverlayToTables(buildSqlSnapshot(owner), overlay)).context;
    return Object.fromEntries(names.map(name => [name, context.store.all(name)]));
  }

  function checkScenarioBranch(scenario: { branch?: string }, branch?: string) {
    if (branch !== undefined && branchOverlay(branch) !== branchOverlay(scenario.branch)) {
      throw new HttpError(400, 'INVALID_ARGUMENT', 'ScenarioBranchMismatch', { branch });
    }
  }

  const pendingActions = new Set<Promise<void>>();
  let draining = false;
  const localFunctionExecutions = createFunctionExecutions();
  const coordinator = options.executionCoordinator;
  const functionExecutions = coordinator ? remoteFunctionExecutions(coordinator.url, coordinator.key) : localFunctionExecutions;
  const executionOwner = 'loopback:' + attachmentOwner;
  const functionValueTypes = registerFunctionValueTypes(options.valueTypes);
  const servedOntologyRids = new Set(options.models.map(model => model.rid));
  const hostedQueries = registerHostedQueries([...(options.functions ?? []), ...(options.streamingFunctions ?? [])]);

  const stagedActions = new Map<OntologyStore, Map<string, StagedAction>>();
  for (const binding of options.stagedActions ?? []) {
    const owner = resolveStore(binding.ontology);
    const model = owner.model;
    const bindings = stagedActions.get(owner) ?? new Map<string, StagedAction>();
    const action = Object.hasOwn(model.actionTypes, binding.actionType) ? model.actionTypes[binding.actionType] : undefined;
    if (!action || action.rules.length || bindings.has(binding.actionType) || typeof binding.execute !== 'function') {
      throw new Error(`Invalid staged Action registration: ${binding.actionType}`);
    }
    for (const type of binding.editObjectTypes ?? []) owner.type(type);
    for (const { objectType, linkType } of binding.editLinks ?? []) findLink(model, objectType, linkType);
    for (const action of binding.invokeActions ?? []) {
      if (!Object.hasOwn(model.actionTypes, action)) throw new Error(`Unknown nested Action: ${action}`);
    }
    bindings.set(binding.actionType, binding);
    stagedActions.set(owner, bindings);
  }

  interface StagedExecution {
    transaction: StagedOntologyTransaction;
    binding: StagedAction;
    active: boolean;
  }
  const stagedCredentials = new Map<string, StagedExecution>();
  const activeTransactions = new Set<StagedOntologyTransaction>();
  const stagedView = (transaction: StagedOntologyTransaction) => {
    const store = transaction.view();
    views.set(store, { ...viewOf(transaction.owner), transaction });
    return store;
  };
  const allowStagedObject = (binding: StagedAction, type: string) => {
    if (!binding.editObjectTypes?.includes(type)) {
      throw new HttpError(403, 'PERMISSION_DENIED', 'TransactionEditNotPermitted', { objectType: type });
    }
  };
  const allowStagedLink = (binding: StagedAction, type: string, name: string) => {
    if (!binding.editLinks?.some(link => link.objectType === type && link.linkType === name)) {
      throw new HttpError(403, 'PERMISSION_DENIED', 'TransactionEditNotPermitted', { objectType: type, linkType: name });
    }
  };

  async function invokeStagedAction(binding: StagedAction, transaction: StagedOntologyTransaction, values: Record<string, unknown>, bounded = false) {
    transaction.assertActive();
    const token = randomUUID() + randomUUID();
    const execution = { binding, transaction, active: true };
    stagedCredentials.set(token, execution);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const task = binding.execute({
        baseUrl: `http://${LOOPBACK}:${port}/`, ontologyRid: transaction.model.rid, transactionId: transaction.id, token,
      }, values);
      const output = bounded ? await Promise.race([task, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new HttpError(504, 'TIMEOUT', 'ActionExecutionTimedOut')), ACTION_RUN_MS);
      })]) : await task;
      const wire = JSON.stringify(output);
      return wire === undefined ? undefined : JSON.parse(wire);
    } catch (failure) {
      transaction.fail();
      if (failure instanceof StoreError) throw failure;
      throw new HttpError(500, 'INTERNAL', 'StagedActionExecutionFailed');
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      execution.active = false;
      stagedCredentials.delete(token);
    }
  }

  async function route(request: IncomingMessage, url: URL, execution?: StagedExecution): Promise<[number, Json, string?]> {
    const scenarioQuery = url.searchParams.get('scenarioRid');
    const branchQuery = url.searchParams.get('branch');
    const transactionQuery = url.searchParams.get('transactionId');
    const transaction = execution?.transaction;
    const verifyExecution = () => {
      if (execution && !execution.active) throw new HttpError(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
      transaction?.assertActive();
    };
    verifyExecution();
    const datasetRoute = matchLocalDatasetRoute(url.pathname);
    if (datasetRoute) {
      if (execution) throw new HttpError(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
      if (!datasets) throw new HttpError(404, 'NOT_FOUND', 'RouteNotFound');
      const readRawBytes = async (limit: number): Promise<Uint8Array | null> => {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of request.iterator({ destroyOnReturn: false })) {
          size += (chunk as Buffer).length;
          if (size > limit) { request.resume(); return null; }
          chunks.push(chunk as Buffer);
        }
        return Buffer.concat(chunks);
      };
      const readDatasetJson = async (): Promise<unknown> => {
        const bytes = await readRawBytes(localDatasetJsonBodyLimit(datasetRoute));
        if (!bytes) throw new HttpError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
        try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
        catch { throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody'); }
      };
      const result = await datasets.handle(
        datasetRoute,
        request.method ?? 'GET',
        url,
        readDatasetJson,
        readRawBytes,
        typeof request.headers['content-type'] === 'string' ? request.headers['content-type'] : undefined,
      );
      if (result.status === 204) return [204, null as unknown as Json];
      if ('raw' in result) return [200, { __rawBody: result.raw, __contentType: result.contentType }];
      return [200, result.json as Json];
    }
    for (const name of ['branch', 'transactionId', 'scenarioRid']) {
      const values = url.searchParams.getAll(name);
      if (values.length > 1 || (values.length && !values[0])) {
        throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidQueryParameter', { parameter: name });
      }
    }
    const parts = url.pathname.slice(API.length).split('/').map((part) => {
      try { return decodeURIComponent(part); } catch { throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidPath'); }
    });
    const method = request.method ?? 'GET';
    const interfaceRead = interfaceReadRoute(url.pathname);
    const actionMetadata = parts[0] === 'ontologies' ? actionMetadataRoute(parts.slice(2), method) : undefined;
    const queryCatalog = parts[0] === 'ontologies' ? queryTypeCatalogRoute(parts.slice(2), method) : undefined;
    const bulkLinks = method === 'POST' && parts.length === 5 && parts[0] === 'ontologies'
      && parts[2] === 'objects' && parts[4] === 'loadLinks';
    const resource = media && !execution ? mediaSetWriteRoute(url.pathname)?.[2] : undefined;
    const managedUpload = (method === 'POST' && (resource === 'items' || resource === 'items/register')) || (method === 'DELETE' && resource === 'items/clearAtPath');
    if (!managedUpload && transactionQuery && transaction?.id !== transactionQuery) {
      throw new HttpError(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
    }
    const agentVersion = agentDefinitionVersionRoute(url.pathname);
    const agentSession = agentSessionRoute(url.pathname);
    if (agentVersion || agentSession) {
      if (!agents || execution) throw new HttpError(404, 'NOT_FOUND', 'RouteNotFound');
      return [200, await agents(request, url, agentVersion, agentSession) as Json];
    }
    const propertyUpload = MEDIA_PROPERTY_UPLOAD_ROUTE.exec(url.pathname);
    if (media && !execution && (parts[0] === 'mediasets' || propertyUpload)) {
      if (propertyUpload) resolveStore(propertyUpload[1]);
      const result = await media.route(request, url);
      if (result) return [result.status, result];
    }
    const mediaTransformFallback = !media && !execution && options.profile !== 'resident'
      ? mediaTransformRoute(url.pathname) : undefined;
    if (mediaTransformFallback) {
      if (request.headers.token !== undefined || request.headers.readtoken !== undefined) {
        throw new HttpError(403, 'PERMISSION_DENIED', 'PermissionDenied');
      }
      const [set] = mediaTransformFallback.item;
      if (!options.directMediaSetRids?.has(set)) {
        throw new HttpError(403, 'PERMISSION_DENIED', mediaTransformPermissionErrorName(mediaTransformFallback));
      }
      requireMediaItem(options.mediaItems, mediaTransformFallback.item);
      requireStreamingQueryPreview(url, new Set(['preview']));
      throw new HttpError(503, 'UNAVAILABLE', 'MediaTransformationStorageUnavailable');
    }
    const mediaItem = MEDIA_ITEM_ROUTE.exec(url.pathname);
    const mediaProperty = MEDIA_PROPERTY_ROUTE.exec(url.pathname);
    function mediaRequest(property: boolean) {
      if (method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      if ((!options.initialGraph && !media) || execution || options.profile === 'resident') throw new HttpError(404, 'NOT_FOUND', 'RouteNotFound');
      if (request.headers.token !== undefined || (request.headers.readtoken !== undefined && (!media || property))) {
        throw new HttpError(403, 'PERMISSION_DENIED', 'PermissionDenied');
      }
      const allowed = ['sdkPackageRid', 'sdkVersion', 'preview', ...(property ? ['branch', 'scenarioRid'] : [])];
      for (const [name, value] of url.searchParams) {
        if (!allowed.includes(name) || !value || url.searchParams.getAll(name).length !== 1
            || (name === 'preview' && value !== 'true' && value !== 'false')) {
          throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter', { parameter: name });
        }
      }
      if (property && url.searchParams.get('preview') !== 'true') throw new HttpError(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
      const headers = new Headers();
      for (const name of ['range', 'if-range']) {
        const value = request.headers[name];
        if (typeof value === 'string') headers.set(name, value);
      }
      return new Request(url, { headers });
    }
    if (mediaItem) {
      const input = mediaRequest(false);
      if ((mediaItem[3] === 'reference' || mediaItem[3]?.startsWith('transform/')) && url.searchParams.get('preview') !== 'true') {
        throw new HttpError(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
      }
      if (!media && !options.directMediaSetRids?.has(parts[1])) throw new HttpError(403, 'PERMISSION_DENIED', 'PermissionDenied');
      const item = media ? await media.direct(mediaItem.slice(1, 3), request.headers.readtoken as string | undefined) : requireMediaItem(options.mediaItems, mediaItem.slice(1, 3));
      if (mediaItem[3]?.startsWith('transform/')) {
        if (!media) throw new HttpError(503, 'UNAVAILABLE', 'MediaTransformationUnavailable');
        const response = await media.thumbnail(item, mediaItem[3]);
        return [response.status, response];
      }
      const response = await (media?.mediaItemResponse ?? mediaItemResponse)(item, mediaItem[3], input);
      return [response.status, response];
    }
    const valueType = functionValueTypeRoute(url.pathname);
    if (valueType) {
      if (method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      if (transaction) throw new HttpError(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
      return [200, readFunctionValueType(valueType, url, functionValueTypes, rid => servedOntologyRids.has(rid))];
    }
    const functionExecution = functionExecutionRoute(url.pathname);
    if (functionExecution) {
      if (method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      requireFunctionExecutionPreview(url);
      if (transaction) throw new HttpError(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
      const { id, cancel } = functionExecution;
      return [200, cancel ? await functionExecutions.cancel(id, executionOwner) : await functionExecutions.result(
        id, executionOwner, parseFunctionResultTimeout(await readJson(request)),
      )];
    }
    const functionRoute = functionsQueryRoute(url.pathname, method);
    if (functionRoute) {
      if (method !== functionRoute.method) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      requireFunctionsQueryPreview(functionRoute, url);
      if (transaction || transactionQuery) throw new HttpError(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
      if (functionRoute.kind === 'execute') {
        const input = parseStreamingQueryRequest(await readJson(request), false);
        const hosted = hostedQueries.get([undefined], functionRoute.apiName, input.branch, input);
        if (!hosted) throw queryNotFound(functionRoute.apiName);
        return [200, await executeQueryFunction(hosted, input.parameters)];
      }
      if (functionRoute.kind === 'executeAsync') {
        const { apiName, rid, input } = parseAsyncFunction(functionRoute.apiName, await readJson(request));
        // SQL functions need an unambiguous snapshot. A RID carries no ontology.
        const owner = rid ? (stores.size === 1 ? stores.values().next().value : undefined)
          : input.ontology === undefined ? undefined : resolveStore(input.ontology);
        const hosted = rid ? hostedQueries.getByRid(
          [...stores.values()].flatMap(store => [store.model.apiName, store.model.rid]), rid, input.branch, input)
          : hostedQueries.get(owner ? [owner.model.apiName, owner.model.rid] : [undefined], apiName, input.branch, input);
        if (hosted) {
          if (isAsyncQuery(hosted)) asyncQueryNeedsStreaming(hosted);
          requireQueryParameters(hosted, input.parameters);
          return [200, await functionExecutions.submit(executionOwner, { functionRid: hosted.rid, functionVersion: hosted.version },
            async signal => (await executeQueryFunction(hosted, input.parameters, signal)).value)];
        }
        const versions = rid ? functionVersionsByRid(sqlFunctionVersions.values(), rid) : [...sqlFunctionVersions.values()];
        const query = owner && selectStreamingQuery(versions, rid ? versions[0]?.apiName ?? rid : apiName, input);
        if (!owner || !query) throw queryNotFound(apiName);
        try {
          const result = executeOntologySqlFunction(functionSnapshot(owner, input.branch), query, input.parameters);
          return [200, { type: 'completed', value: result.value }];
        } catch (failure) {
          if (!(failure instanceof SqlError)) throw failure;
          throw new HttpError(400, 'INVALID_ARGUMENT', 'AsyncQueryRuntimeError', {
            functionRid: query.rid, functionVersion: query.version, message: failure.message, stacktrace: '', parameters: {},
          });
        }
      }
      const body = functionRoute.kind === 'batch' ? await readJson(request, true) : undefined;
      return [200, await readFunctionsQueryMetadata(functionRoute, url, body,
        [...hostedQueries.catalog, ...sqlFunctionVersions.values()])];
    }
    const streamingQuery = STREAMING_QUERY_ROUTE.exec(url.pathname);
    if (streamingQuery) {
      if (method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      requireStreamingQueryPreview(url);
      const input = parseStreamingQueryRequest(await readJson(request));
      verifyExecution();
      const owner = input.ontology === undefined ? undefined : resolveStore(input.ontology);
      if (transaction && (transaction.id !== transactionQuery || transaction.owner !== owner || input.branch !== undefined)) {
        throw new HttpError(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
      }
      const identities = owner ? [owner.model.apiName, owner.model.rid] : [undefined];
      const hosted = hostedQueries.get(identities, streamingQuery[1], input.branch, input);
      if (hosted) {
        if (transaction) throw new HttpError(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
        return [200, { __streamBody: hostedQueryEvents(hosted, input.parameters) }];
      }
      if (!owner) throw queryNotFound(streamingQuery[1]);
      const query = selectStreamingQuery(sqlFunctionVersions.values(), streamingQuery[1], input);
      if (!query) throw queryNotFound(streamingQuery[1]);
      const snapshot = functionSnapshot(transaction ? stagedView(transaction) : owner, input.branch);
      let event: string;
      try {
        const result = executeOntologySqlFunction(snapshot, query, input.parameters);
        event = functionDataEvent(result.value);
      } catch (error) {
        if (!(error instanceof SqlError)) throw error;
        event = functionErrorEvent('INVALID_ARGUMENT', 'QueryRuntimeError', {}, error.message);
      }
      return [200, { __rawBody: new TextEncoder().encode(event), __contentType: FUNCTION_EVENT_STREAM }];
    }
    if (transaction && (parts[0] !== 'ontologies' || !parts[1] || parts[1] === 'attachments' || scenarioQuery || branchQuery)) {
      throw new HttpError(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
    }
    const objectBatch = parts[0] === 'ontologies' && parts[2] === 'objectTypes' && parts.length === 4
      ? objectBatchRoute(method, parts[3]) : undefined;
    const historyRoute = HISTORY_ROUTE.test(url.pathname);
    const metadataOrQueryBranch = parts[0] === 'ontologies' && (historyRoute ||
      (method === 'GET' && (['queryTypes', 'objectTypes', 'interfaceTypes'].includes(parts[2]) || (parts.length === 3 && parts[2] === 'fullMetadata')))
      || objectBatch || actionMetadata?.method === method || queryCatalog?.method === method
      || (method === 'POST' && ((parts.length === 3 && parts[2] === 'metadata')
        || (parts.length === 4 && parts[2] === 'outgoingLinkTypes' && parts[3] === 'getByRidBatch')
        || (parts.length === 5 && parts[2] === 'queries' && parts[4] === 'execute'))));
    const asyncAction = method === 'POST' && parts.length === 5 && parts[0] === 'ontologies'
      && parts[2] === 'actions' && parts[4] === 'applyAsync';
    const keyedMain = method === 'POST' && parts.length === 5 && parts[0] === 'ontologies'
      && parts[2] === 'actions' && parts[4] === 'applyWithOverrides' && url.searchParams.has('idempotencyKey')
      && !transaction && !scenarioQuery && (branchQuery === 'main' || branchQuery === 'master');
    if (asyncAction) {
      for (const [key, value] of url.searchParams) {
        if (!['branch', 'preview', 'sdkPackageRid', 'sdkVersion'].includes(key) || !value
            || url.searchParams.getAll(key).length !== 1 || (key === 'preview' && value !== 'true')
            || (key === 'branch' && value !== 'main' && value !== 'master')) {
          throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: key });
        }
      }
    }
    const objectSetRead = method === 'POST' && parts.length === 4 && parts[0] === 'ontologies'
      && parts[2] === 'objectSets' && ['loadObjects', 'loadObjectsMultipleObjectTypes', 'loadObjectsOrInterfaces',
        'aggregate', 'createTemporary', 'loadLinks'].includes(parts[3]);
    const cipherDecryption = CIPHER_TEXT_ROUTE.exec(url.pathname);
    const cipherEncryption = matchCipherEncryption(url.pathname);
    const timeSeries = matchSeriesRoute(url.pathname);
    const directObjectRead = parts[0] === 'ontologies' && parts[2] === 'objects' && (
      (method === 'GET' && (parts.length === 4 || parts.length === 5
        || (parts[5] === 'links' && (parts.length === 7 || parts.length === 8))))
      || (method === 'POST' && parts.length === 5 && ['search', 'aggregate', 'count', 'loadLinks'].includes(parts[4])));
    if (branchQuery && !scenarioQuery && !cipherEncryption && !cipherDecryption && !mediaProperty && !timeSeries && !directObjectRead && !interfaceRead && !objectSetRead && !metadataOrQueryBranch && !asyncAction && !keyedMain) {
      throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'branch' });
    }

    // Foundry v2 SQL Query API: /api/v2/sqlQueries/...
    if (parts[0] === 'sqlQueries') {
      if (scenarioQuery) throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'scenarioRid' });
      if (parts.length === 2 && parts[1] === 'executeOntology') {
        if (method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
        requireOntologySqlPreview(url.searchParams);
        const sqlRequest = parseOntologySqlRequest(await readJson(request));
        const owner = sqlRequest.ontologyIdentifier ? resolveStore(sqlRequest.ontologyIdentifier) : undefined;
        const scenario = sqlRequest.scenarioRid ? scenarios.get(sqlRequest.scenarioRid, owner) : undefined;
        if (scenario) checkScenarioBranch(scenario, sqlRequest.branch);
        const store = scenario?.store ?? owner;
        const effectiveRequest = scenario ? { ...sqlRequest, scenarioRid: undefined, branch: undefined } : sqlRequest;
        const providers: MaterializeSqlProviders | undefined = store && sqlRequest.tableProviders.size
          ? (tables, schemaOnly) => {
            const visible = viewOf(store);
            const sqlView = sqlObjectSetView(visible.model, tables, ctxFor(store).temporary, visible.interfaces);
            const context = { ...sqlView.context, validateFilterSchema: schemaOnly };
            function* evaluateProviders() {
              for (const [name, definition] of sqlRequest.tableProviders) {
                guardObjectSet(visible, definition);
                yield [name, sqlObjectSetTable(name, evaluateObjectSet(definition, context), sqlView)] as const;
              }
            }
            return addSqlProviderTables(tables, evaluateProviders(), DEFAULT_SQL_LIMITS.maxScanRows);
          }
          : undefined;
        const arrow = executeFoundryOntologySql(buildSqlSnapshot(store, sqlRequest.dryRun), effectiveRequest,
          undefined, providers, undefined, options.ontologySqlExtensions === true);
        return [200, { __rawBody: arrow,
          __contentType: foundrySqlContentType(request.headers.accept, ONTOLOGY_SQL_CONTENT_TYPE), __varyAccept: true }];
      }
      if (parts.length === 2 && parts[1] === 'execute') {
        if (method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
        validateSavedSqlQueryParams(url.searchParams, false);
        const body = await readJson(request);
        if (typeof body.query !== 'string' || !body.query.trim()) {
          throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidSqlQuery');
        }
        validateSavedSqlFallbackBranches(body.fallbackBranchIds);
        const serializationFormat = savedSqlFormat(body.serializationFormat);
        if (!serializationFormat) throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidSerializationFormat');
        const selectedStore = typeof body.ontology === 'string' ? resolveStore(body.ontology) : undefined;
        const sqlSnap = buildSqlSnapshot(selectedStore);
        const dialect = body.dialect ?? 'palantir';
        const queryId = randomUUID();
        const runSql = () => {
          const res = executeSql(sqlSnap, body.query, {
            dialect,
            preserveBigInt: true,
            describeResult: dialect === 'palantir',
            parameters: body.parameters,
            objectSets: body.objectSets,
            branch: body.branch,
            fallbackBranchIds: body.fallbackBranchIds,
            scenario: body.scenario,
          });
          validateSavedSqlFormat(serializationFormat, res);
          return res;
        };
        if (options.asyncSql) {
          const settled = Promise.withResolvers<void>();
          const entry: SqlQueryEntry = {
            queryId,
            serializationFormat,
            status: 'running',
            columns: [],
            rows: [],
            rowCount: 0,
            basisCid: sqlSnap.basisCid,
            errorMessage: null,
            settled,
          };
          saveSqlQuery(entry);
          const task = (async () => {
            try {
              if (options.asyncSql!.defer) await options.asyncSql!.defer(queryId);
              else await Promise.resolve();
              if (entry.status !== 'running') return;
              const res = runSql();
              if (entry.status !== 'running') return;
              entry.columns = res.columns;
              entry.columnTypes = res.columnTypes;
              entry.rows = res.rows;
              entry.rowCount = res.rowCount;
              entry.basisCid = res.basisCid;
              entry.status = 'succeeded';
            } catch (err) {
              if (entry.status === 'running') {
                entry.status = 'failed';
                entry.errorMessage = err instanceof SqlError
                  ? err.code.slice(0, 128)
                  : 'SQL query execution failed';
              }
            } finally {
              settled.resolve();
              pendingSqlQueries.delete(task);
            }
          })();
          pendingSqlQueries.add(task);
          return [200, savedSqlStatusBody(queryId, 'running')];
        }
        try {
          const res = runSql();
          saveSqlQuery({
            queryId,
            serializationFormat,
            status: 'succeeded',
            columns: res.columns,
            columnTypes: res.columnTypes,
            rows: res.rows,
            rowCount: res.rowCount,
            basisCid: res.basisCid,
            errorMessage: null,
          });
          return [200, {
            ...savedSqlStatusBody(queryId, 'succeeded'),
            columns: res.columns,
            rowCount: res.rowCount,
            basisCid: res.basisCid,
          }];
        } catch (err) {
          if (err instanceof SqlError) {
            saveSqlQuery({
              queryId,
              serializationFormat,
              status: 'failed',
              columns: [],
              rows: [],
              rowCount: 0,
              basisCid: sqlSnap.basisCid,
              errorMessage: err.message,
            });
            return [400, {
              ...savedSqlStatusBody(queryId, 'failed', err.message),
              errorCode: 'INVALID_ARGUMENT',
              errorName: err.code,
              errorInstanceId: randomUUID(),
              parameters: {},
            }];
          }
          throw err;
        }
      }
      if (parts.length === 3 && /^[a-zA-Z0-9_-]+$/.test(parts[1]) && ['getStatus', 'cancel', 'getResults'].includes(parts[2])) {
        const queryId = parts[1];
        const sub = parts[2];
        const expectedMethod = sub === 'cancel' ? 'POST' : 'GET';
        if (method !== expectedMethod) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
        validateSavedSqlQueryParams(url.searchParams, sub === 'getResults');
        const entry = sqlQueries.get(queryId);
        if (!entry) throw new HttpError(404, 'NOT_FOUND', 'SqlQueryNotFound');
        if (sub === 'getStatus') {
          return [200, savedSqlStatusBody(queryId, entry.status, entry.errorMessage)];
        }
        if (sub === 'cancel') {
          if (entry.status === 'running') {
            entry.status = 'canceled';
            entry.settled?.resolve();
          }
          return [204, null];
        }
        if (entry.status === 'running' && entry.settled) {
          const waitMs = options.asyncSql?.resultWaitMs ?? 60_000;
          let timer: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([
            entry.settled.promise,
            new Promise<void>(resolve => {
              timer = setTimeout(resolve, waitMs);
              timer.unref?.();
            }),
          ]);
          if (timer !== undefined) clearTimeout(timer);
        }
        if (entry.status === 'running') throw savedSqlRunningResultsError();
        if (entry.status === 'canceled') throw savedSqlCanceledResultsError();
        if (entry.status === 'failed') throw savedSqlFailedResultsError(entry.errorMessage);
        if (url.searchParams.get('format') !== 'json') {
          const { bytes, contentType } = serializeSavedSql(entry.serializationFormat, entry);
          return [200, { __rawBody: bytes,
            __contentType: foundrySqlContentType(request.headers.accept, contentType), __varyAccept: true }];
        }
        const rows = sqlJsonRows(entry.rows);
        return [200, {
          queryId,
          columns: entry.columns,
          rows,
          data: rows,
          rowCount: entry.rowCount,
          basisCid: entry.basisCid,
        }];
      }
      throw new HttpError(404, 'NOT_FOUND', 'RouteNotFound');
    }

    if (parts[0] !== 'ontologies') throw new HttpError(404, 'NOT_FOUND', 'RouteNotFound');
    if (parts[1] === 'attachments') {
      const [, , rid, suffix] = parts;
      const upload = rid === 'upload' && (parts.length === 3 || parts.length === 4);
      const assigned = upload && parts.length === 4;
      const allowed = new Set(upload ? ['filename', 'sdkPackageRid', 'sdkVersion'] : ['sdkPackageRid', 'sdkVersion']);
      if (assigned && url.searchParams.get('preview') === 'true') allowed.add('preview');
      if ([...url.searchParams].some(([name, value]) => !allowed.has(name) || !value || url.searchParams.getAll(name).length !== 1)) {
        throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
      }
      if (upload && method === 'POST') {
        const filename = url.searchParams.get('filename');
        if (!filename) throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidAttachmentFilename');
        if (Number(request.headers['content-length']) > ATTACHMENT_UPLOAD_LIMIT) {
          throw new HttpError(413, 'REQUEST_ENTITY_TOO_LARGE', 'AttachmentTooLarge');
        }
        sweepAttachments();
        const file = await attachments.upload(filename, request.headers['content-type'],
          request.iterator({ destroyOnReturn: false }), attachmentOwner, Date.now, assigned ? suffix : undefined,
          assigned ? candidate => {
            for (const reference of attachmentRids(false)) if (reference === candidate) return true;
            if (options.dataDir) {
              for (const reference of inactiveAttachmentReferences(options.dataDir, new Set(stores.keys()), Date.now())) {
                if (reference === candidate) return true;
              }
            }
            return false;
          } : undefined);
        return [200, localAttachmentMetadata(file)];
      }
      if (method === 'GET' && rid && (parts.length === 3 || (parts.length === 4 && suffix === 'content'))) {
        return attachmentOutput(rid, suffix === 'content');
      }
      throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
    }
    if (parts.length === 1 || (parts.length === 2 && parts[1] === '')) {
      if (method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      if (scenarioQuery) throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'scenarioRid' });
      const models = [...stores.values()].map((store) => viewOf(store));
      return [200, {
        data: models.map(({ model, interfaces }) => ontologyV2(model, [model, interfaces.map(interfaceMetadata)])),
        ...(url.searchParams.get('includeCrossOntologyCoverage') === 'true'
          ? { crossOntologyCoverage: computeCrossOntologyCoverage(models.map((entry) => entry.model)) }
          : {}),
      }];
    }
    const owner = resolveStore(parts[1]);
    const [, , collection, a, b, c, d, e, f] = parts;
    const get = method === 'GET';
    const post = method === 'POST';
    if (collection === 'snapshotV2') {
      if (!snapshotV2Stores) throw new HttpError(404, 'NOT_FOUND', 'RouteNotFound');
      if (execution) throw new HttpError(403, 'PERMISSION_DENIED', 'ApiUsageDenied');
      if (scenarioQuery) throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'scenarioRid' });
      const adapter = snapshotV2Stores.get(owner.model.id);
      if (!adapter) throw new HttpError(404, 'NOT_FOUND', 'OntologyNotFound', { ontology: parts[1] });
      if (a === undefined) {
        if (!get) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
        return [200, adapter.persistenceDescriptor()];
      }
      if (a === 'car' && b === undefined) {
        if (!get) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
        try {
          const exported = adapter.exportCarV2();
          return [200, new Response(exported.carv2Bytes, {
            status: 200,
            headers: {
              'content-type': 'application/vnd.ipld.car',
              'x-yataverse-basis-cid': exported.manifestCid,
              'x-yataverse-commit-cid': exported.commitCid,
            },
          })];
        } catch (err) {
          if (err instanceof SnapshotV2Error && err.code === ':store/empty-branch') {
            throw new HttpError(404, 'NOT_FOUND', 'SnapshotV2EmptyBranch', { ontology: owner.model.id, branch: adapter.currentBranch });
          }
          throw err;
        }
      }
      if (a === 'sql' && b === undefined) {
        if (!post) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
        const body = await readJson(request);
        if (typeof body.query !== 'string' || !body.query.trim()) {
          throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidSqlQuery');
        }
        const sqlSnap = adapter.toSqlSnapshot();
        try {
          const res = executeSql(sqlSnap, body.query, {
            basisCid: sqlSnap.basisCid,
            ...(body.parameters && typeof body.parameters === 'object' ? { parameters: body.parameters } : {}),
            hardLimits: DEFAULT_SQL_LIMITS,
          });
          return [200, {
            persistence: 'snapshot-v2',
            ontologyId: owner.model.id,
            branch: sqlSnap.branch,
            seq: sqlSnap.seq,
            commitCid: sqlSnap.commitCid,
            ...res,
          }];
        } catch (err) {
          if (err instanceof SqlError) {
            throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidSqlQuery', { message: err.message });
          }
          throw err;
        }
      }
      throw new HttpError(404, 'NOT_FOUND', 'RouteNotFound');
    }
    if (collection === 'transactions') {
      if (!transaction || transaction.owner !== owner || transaction.id !== a || b !== 'edits' || c !== undefined) {
        throw new HttpError(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
      }
      if (!post) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      const fields = ['preview', 'sdkPackageRid', 'sdkVersion'];
      if ([...url.searchParams].some(([key, value]) => !fields.includes(key) || !value
        || url.searchParams.getAll(key).length !== 1 || (key === 'preview' && value !== 'true'))) {
        throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
      }
      const body = await readJson(request);
      verifyExecution();
      const binding = execution!.binding;
      transaction.postEdits(body, {
        allowObject: type => allowStagedObject(binding, type),
        allowLink: (type, name) => allowStagedLink(binding, type, name),
        validateProperties: (type, properties) => {
          const schema = transaction.model.objectTypes[type];
          for (const rid of rowAttachmentRids(schema, properties)) {
            if (!canReadAttachment(rid)) throw attachmentMissing(rid);
          }
        },
      });
      return [200, {}];
    }
    if (transaction && (transaction.owner !== owner
        || !['objectTypes', 'interfaceTypes', 'actionTypes', 'actionTypesFullMetadata', 'queryTypes', 'fullMetadata', 'metadata', 'objects', 'objectSets', 'queries', 'actions'].includes(collection ?? ''))) {
      throw new HttpError(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
    }
    if (execution && collection === 'actions' && (!a || !execution.binding.invokeActions?.includes(a) || (b !== 'apply' && b !== 'applyWithOverrides'))) {
      throw new HttpError(403, 'PERMISSION_DENIED', 'TransactionActionNotPermitted', { actionType: a });
    }
    const pagedList = (items: unknown[]) => {
      const size = url.searchParams.get('pageSize');
      const context = branchQuery ? [url.pathname, size, branchQuery] : [url.pathname, size];
      const result = page(items, size ?? undefined, url.searchParams.get('pageToken') ?? undefined, context);
      return [200, result] as [number, Json];
    };

    if (collection === 'scenarios') {
      const listing = get && b === 'objects' && !!c && ((e === undefined && (d === 'edited' || d === 'conflicting'))
        || (d === 'links' && !!e && f === 'edited' && parts.length === 9));
      scenarioQueryParameters(url.searchParams, listing);
      if (post && a === 'create' && b === undefined) {
        const body = await readJson(request);
        const view = viewOf(owner);
        const scenario = scenarios.create(owner, view.model, body, readScenarioBase);
        registerScenario(scenario);
        return [200, { scenarioRid: scenario.rid }];
      }
      if (a !== undefined) {
        const scenario = scenarios.get(a, owner);
        if (post && b === 'rebase' && c === undefined) {
          scenarios.rebase(scenario, readScenarioBase);
          return [204, {}];
        }
        if (get && b === 'editedEntityTypes' && c === undefined) {
          return [200, { objectTypes: [...new Set(scenarioChanges(scenario).map(edit => edit.objectType))],
            linkTypes: linkTypeMappings(scenario.store.model, scenarioLinkChanges(scenario).map(edit => edit.relationRid)) }];
        }
        if (get && b === 'objectTypes' && c === 'edited' && d === undefined) {
          return pagedList([...new Set(scenarioChanges(scenario).map(edit => edit.objectType))]);
        }
        if (get && b === 'objectTypes' && c && d === 'outgoingLinkTypes' && e === 'edited' && f === undefined) {
          scenario.store.type(c);
          const changed = new Set(scenarioLinkChanges(scenario).map(edit => edit.relationRid));
          return [200, { data: scenario.store.model.links.filter(side => side.sourceType === c && changed.has(side.linkTypeId))
            .map(side => side.apiName).sort() }];
        }
        if (listing) {
          const size = url.searchParams.get('pageSize');
          const token = url.searchParams.get('pageToken');
          const context = [url.pathname, size, scenario.revision];
          if (d === 'links') {
            const side = findLink(scenario.store.model, c, e);
            const edits = scenarioLinkChanges(scenario).filter(edit => edit.relationRid === side.linkTypeId);
            const selected = page(edits, size, token, context);
            return [200, { ...selected, data: groupedEdges(scenario.store.model, selected.data, side.pairSide === 'A', c, side.targetType, e) }];
          }
          // The conflict page size counts examined candidates, including non-conflicts.
          if (d === 'conflicting') context.push(String(owner.seq));
          const selected = page(scenarioChanges(scenario, c), size, token, context);
          const data = d === 'conflicting'
            ? scenarios.conflicts(scenario, c, selected.data, readScenarioBase).map(edit => ({
              objectTypeApiName: edit.objectType, primaryKeyValue: wirePrimaryKey(scenario.store.model, edit.objectType, edit.primaryKey),
            }))
            : selected.data.map(edit => ({ __apiName: edit.objectType, __primaryKey: wirePrimaryKey(scenario.store.model, edit.objectType, edit.primaryKey) }));
          return [200, { ...selected, data }];
        }
      }
      throw new HttpError(404, 'NOT_FOUND', 'RouteNotFound');
    }

    if (scenarioQuery && !historyRoute && !['objects', 'objectSets', 'actions', 'queries'].includes(collection ?? '')) {
      throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'scenarioRid' });
    }
    const scenario = scenarioQuery ? scenarios.get(scenarioQuery, owner) : undefined;
    if (scenario) checkScenarioBranch(scenario, branchQuery ?? undefined);
    let store = transaction ? stagedView(transaction) : scenario?.store ?? owner;
    const view = viewOf(store);
    const model = view.model;
    const scope = scenario ? `scenarioRid=${scenario.rid}` : transaction ? `transactionId=${transaction.id}` : '';
    const pagePath = scope ? `${url.pathname}?${scope}`
      : (objectSetRead || directObjectRead) && branchQuery ? JSON.stringify([url.pathname, branchQuery]) : url.pathname;
    // A fresh view after an awaited request body sees any intervening committed edits.
    const refreshScope = () => {
      if (scenario) scenarios.get(scenario.rid, owner);
      if (transaction) {
        verifyExecution();
        store = stagedView(transaction);
      }
    };
    function readContext() {
      // A scenario already includes its pinned branch.
      return ctxFor(store, scenario ? undefined : branchQuery ?? undefined);
    }
    async function signMedia(result: Json, body?: Json): Promise<Json> {
      if (!media || execution) return result;
      return await media.sign(result, branchQuery ?? undefined, scenarioQuery ?? undefined, body?.referenceSigningOptions) as Json;
    }
    function loadObjectPage(body: Json, operation: Parameters<typeof loadObjectsPage>[4], context = readContext()) {
      validatePageOptions(body);
      const load = (materialize: boolean) => {
        const evaluated = evaluate(store, body.objectSet, context);
        return loadObjectsPage(effectiveModelForTypes(model, evaluated.types), evaluated, body, pagePath, operation, materialize);
      };
      if (!wantsSnapshotPage(body)) return load(false);
      return readSnapshotPage({
        body, scope: [pagePath, branchQuery, model.rid, options.profile], now: Date.now, store: snapshotPages,
        materialize: () => ({ result: load(true), cids: [] }),
      });
    }

    function queryTypeSources(branch?: string) {
      const hosted = hostedQueries.ontologyCatalog([owner.model.apiName, owner.model.rid], branch);
      let sql = true;
      try {
        branchOverlay(branch);
      } catch (failure) {
        if (!(failure instanceof StoreError) || failure.errorName !== 'OntologyBranchNotFound' || !hosted.length) throw failure;
        sql = false;
      }
      return [
        { entries: queryTypeEntries(hosted, hostedOntologyQueryType) },
        { entries: sql ? queryTypeEntries(sqlFunctionVersions.values(), ontologySqlFunctionMetadata) : [], missingSemanticVersion: 'last' as const },
      ];
    }

    if (get && (collection === undefined || (collection === 'fullMetadata' && a === undefined))) {
      const ontology = ontologyV2(model, [model, view.interfaces.map(interfaceMetadata)]);
      if (collection === undefined) return [200, ontology];
      const queries = Object.fromEntries(queryTypeMetadataEntries(queryTypeSources(branchQuery ?? undefined)));
      const valueTypes = ontologyValueTypes(functionValueTypes, model.rid);
      return [200, ontologyFullMetadata(ontology, model, view.interfaces, metadataOptions(url), { queries, valueTypes })];
    }
    if (collection === 'outgoingLinkTypes' && a === 'getByRidBatch' && b === undefined) {
      if (!post) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      for (const [parameter, value] of url.searchParams) {
        if (!['branch', 'preview', 'sdkPackageRid', 'sdkVersion'].includes(parameter) || !value
            || url.searchParams.getAll(parameter).length !== 1 || (parameter === 'preview' && value !== 'true')) {
          throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter', { parameter });
        }
      }
      branchOverlay(branchQuery ?? undefined);
      return [200, outgoingLinkBatch(model, await readJson(request))];
    }
    if (collection === 'metadata' && post && a === undefined) {
      const sources = queryTypeSources(branchQuery ?? undefined);
      const requested = metadataSelection(await readJson(request));
      refreshScope();
      const ontology = ontologyV2(model, [model, view.interfaces.map(interfaceMetadata)]);
      const queries = selectedQueryMetadata(requested.queryTypes, queryTypeLookup(sources));
      return [200, ontologyFullMetadata(ontology, model, view.interfaces,
        { actions: requested.includeActionTypeFullMetadata, datasources: true }, { queries }, requested)];
    }
    if (objectBatch) {
      branchOverlay(branchQuery ?? undefined);
      const input = await readJson(request);
      refreshScope();
      return [200, objectMetadataBatch(model, view.interfaces, objectBatch, url, input)];
    }
    if (historyRoute && a !== undefined) {
      if (!post) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      if (execution || options.profile === 'resident') throw new HttpError(404, 'NOT_FOUND', 'RouteNotFound');
      const userId = options.editHistoryUserId;
      if (!userId) throw new HttpError(503, 'UNAVAILABLE', 'EditHistoryUnavailable');
      if ([...url.searchParams.keys()].some(k => !['branch', 'scenarioRid'].includes(k))) {
        throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
      }
      if (!scenario && branchOverlay(branchQuery ?? undefined)) throw new HttpError(400, 'INVALID_ARGUMENT', 'OntologyBranchHistoryUnsupported');
      const body = await readJson(request, false, 128 * 1024);
      refreshScope();
      const type = typeIn(view, store, a);
      return [200, await readEditHistory(type, body, localHistory(store.editHistory),
        [model.rid, scenarioQuery, branchQuery, scenario?.revision ?? store.seq], userId)];
    }
    if (collection === 'objectTypes' && get) {
      branchOverlay(branchQuery ?? undefined);
      if (a === undefined) return pagedList(Object.values(model.objectTypes).map((type) => objectTypeV2(model, type)));
      const type = typeIn(view, store, a);
      if (b === undefined) return [200, objectTypeV2(model, type)];
      if (b === 'fullMetadata' && c === undefined) return [200, fullMetadata(model, type, view.interfaces, { fetchUserAgent: request.headers['fetch-user-agent'] }), 'Fetch-User-Agent'];
      if (b === 'outgoingLinkTypes') {
        if (c === undefined) return pagedList(linksFrom(model, type.apiName).map((link) => linkTypeSide(model, link)));
        if (d === undefined) return [200, linkTypeSide(model, findLink(model, type.apiName, c))];
      }
    }
    if (actionMetadata) {
      if (actionMetadata.method !== method) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      branchOverlay(branchQuery ?? undefined);
      const types = actionMetadataQuery(url, actionMetadata);
      const body = actionMetadata.method === 'POST' ? await readJson(request) : undefined;
      refreshScope();
      const pageSize = url.searchParams.get('pageSize');
      const context = branchQuery ? [url.pathname, pageSize, branchQuery] : [url.pathname, pageSize];
      if (actionMetadata.kind === 'search') context.push(url.searchParams.get('preview'));
      return [200, readActionMetadata(actionMetadata, url, model, [], context, false, types, body)];
    }
    if (collection === 'interfaceTypes' && get) {
      branchOverlay(branchQuery ?? undefined);
      if (a === undefined) return pagedList(view.interfaces.map(interfaceMetadata));
      const scope = requireInterface(view.interfaces, a);
      if (b === undefined) return [200, runtimeInterfaceMetadata(scope, request.headers['fetch-user-agent']), 'Fetch-User-Agent'];
      if (b === 'outgoingLinkTypes' && d === undefined) {
        if (c === undefined) return pagedList([...scope.links.values()].sort((x, y) => x.apiName.localeCompare(y.apiName)));
        return [200, requireInterfaceLink(scope, c)];
      }
    }
    if (collection === 'valueTypes' && get && b === undefined) {
      return [200, readOntologyValueType(url, functionValueTypes, model.rid, a)];
    }
    if (queryCatalog) {
      if (method !== queryCatalog.method) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      validateQueryTypeCatalogQuery(queryCatalog, url);
      const requests = queryCatalog.kind === 'batch' ? queryTypeBatchRequest(await readJson(request)) : undefined;
      refreshScope();
      const branch = branchQuery ?? undefined;
      const scope = [pagePath, model.rid, options.profile, branch];
      return [200, readQueryTypeCatalog(queryTypeSources(branch), url, scope, requests)];
    }
    if (collection === 'queryTypes' && get && a !== undefined && b === undefined) {
      const lookup = queryTypeLookup(queryTypeSources(branchQuery ?? undefined));
      const metadata = lookup(a, url.searchParams.get('version') ?? undefined);
      if (!metadata) throw queryNotFound(a);
      return [200, metadata];
    }
    if (collection === 'queries' && post && a !== undefined && b === 'execute' && c === undefined) {
      const execution = ontologyQueryExecution(url.searchParams);
      const hosted = hostedQueries.get([owner.model.apiName, owner.model.rid], a, branchQuery ?? undefined, execution);
      if (hosted) {
        if (transaction || scenario) throw new HttpError(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
        const body = await readJson(request);
        const { parameters } = parseStreamingQueryRequest({ parameters: body.parameters }, false);
        return [200, await executeQueryFunction(hosted, parameters)];
      }
      const f = sqlFunction(a, execution);
      if (!f) throw queryNotFound(a);
      const body = await readJson(request);
      refreshScope();
      const sqlSnap = functionSnapshot(store, scenario ? undefined : (branchQuery ?? undefined));
      try {
        const res = executeOntologySqlFunction(sqlSnap, f, body.parameters ?? {});
        return [200, { value: res.rows, columns: res.columns, rowCount: res.rowCount, basisCid: res.basisCid }];
      } catch (err) {
        if (err instanceof SqlError) {
          throw new HttpError(400, 'INVALID_ARGUMENT', err.code, { message: err.message });
        }
        throw err;
      }
    }
    if (interfaceRead) {
      if (interfaceRead.method !== method) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      const body = interfaceRequest(interfaceRead, url, post ? await readJson(request) : undefined);
      const context = readContext();
      const scope = [pagePath, branchQuery, model.rid, options.profile];
      const load = (materialize: boolean) => readInterfaceObjects(interfaceRead, body, model, context, scope, materialize);
      if (!wantsSnapshotPage(body)) return [200, load(false)];
      return [200, await readSnapshotPage({
        body, scope, now: Date.now, store: snapshotPages,
        materialize: () => ({ result: load(true) as Json & { data: Json[] }, cids: [] }),
      })];
    }
    if (cipherDecryption && a !== undefined) {
      if (!get) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      if (execution || scenario || options.profile === 'resident') throw new HttpError(404, 'NOT_FOUND', 'RouteNotFound');
      typeIn(view, store, a);
      for (const [name, value] of url.searchParams) {
        if (!['branch', 'sdkPackageRid', 'sdkVersion'].includes(name) || !value || url.searchParams.getAll(name).length !== 1) {
          throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
        }
      }
      const binding = options.cipherDecryption;
      return [200, await decryptCipherText(readContext().store, cipherDecryption, binding?.authority,
        binding && { ...binding.principal, ontologyRid: model.rid }, branchQuery && branchQuery !== 'master' ? branchQuery : 'main')];
    }
    if (cipherEncryption && a !== undefined) {
      if (!post) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      if (execution || scenario || options.profile === 'resident') throw new HttpError(404, 'NOT_FOUND', 'RouteNotFound');
      typeIn(view, store, a);
      const body = await readJson(request, false, 128 * 1024);
      refreshScope();
      const binding = options.cipherEncryption;
      return [200, await encryptCipherText(readContext().store, cipherEncryption, url, body,
        binding?.authority, binding?.principal, model.rid, branchQuery && branchQuery !== 'master' ? branchQuery : 'main')];
    }
    if (collection === 'objects' && a !== undefined) {
      const type = typeIn(view, store, a);
      if (mediaProperty) {
        const input = mediaRequest(true);
        if (media && !media.canReadProperty) throw new HttpError(403, 'PERMISSION_DENIED', 'PermissionDenied');
        if (!media && store.model.id !== options.initialGraph?.modelId) throw new HttpError(404, 'NOT_FOUND', 'MediaItemNotFound');
        const response = await readMediaProperty(readContext().store, options.mediaItems, mediaProperty, input, media?.linked, media?.visible);
        return [response.status, response];
      }
      if (timeSeries) {
        const stream = ['streamPoints', 'streamValues', 'loadEntries'].includes(timeSeries[5]);
        if (stream ? !post : !get) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
        if (timeSeries[5] === 'loadEntries' && !url.searchParams.has('preview')) {
          throw new HttpError(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
        }
        const allowed = ['branch', 'preview', 'sdkPackageRid', 'sdkVersion', ...(timeSeries[5] === 'streamPoints' ? ['format'] : [])];
        for (const [key, value] of url.searchParams) {
          if (!allowed.includes(key) || !value || url.searchParams.getAll(key).length !== 1
              || (key === 'preview' && value !== 'true') || (key === 'format' && !['JSON', 'ARROW'].includes(value))) {
            throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
          }
        }
        const body = stream ? await readJson(request, false, 4096) : undefined;
        refreshScope();
        const result = readTimeSeries(readContext().store, options.timeSeriesByModel?.get(store.model.id),
          timeSeries, body, new Date(), url.searchParams.get('format') === 'ARROW' ? 'ARROW' : 'JSON',
          [pagePath, branchQuery, model.rid, options.profile, executionOwner]);
        return [result.status, { __streamBody: result.body, __contentType: result.headers.get('content-type') }];
      }
      if (post && c === undefined && b === 'search') {
        const body = await readJson(request);
        refreshScope();
        const objectSet = body.where ? { type: 'filter', objectSet: { type: 'base', objectType: a }, where: body.where } : { type: 'base', objectType: a };
        return [200, await signMedia(await loadObjectPage({ ...body, objectSet }, 'searchObjects'), body)];
      }
      if (post && c === undefined && b === 'aggregate') {
        const body = await readJson(request);
        validateAggregateOptions(body, true);
        refreshScope();
        const objectSet = body.where ? { type: 'filter', objectSet: { type: 'base', objectType: a }, where: body.where } : { type: 'base', objectType: a };
        return [200, aggregate(evaluate(store, objectSet, readContext()), model, body)];
      }
      if (post && c === undefined && b === 'count') return [200, { count: readContext().store.all(a).length }];
      if (bulkLinks) {
        const params = new URL(url);
        params.searchParams.delete('scenarioRid');
        params.searchParams.delete('branch');
        const body = parseBulkObjectLinks(await readJson(request), params);
        refreshScope();
        const context = readContext();
        const targetTypes = [...new Set(body.links)].flatMap((linkName) => {
          const link = model.links.find((item) => item.sourceType === a && item.apiName === linkName);
          return link ? [link.targetType] : [];
        });
        return [200, loadBulkObjectLinks(effectiveModelForTypes(model, targetTypes), context.store, a, body, [pagePath, branchQuery, options.profile, store.version], context.followLink)];
      }
      if (get && b === undefined) return [200, await signMedia(await listFromHits(store, url, () => ({
        hits: readContext().store.all(a).map(row => ({ type: a, row })), typeNames: [a],
      })))];
      if (get && b !== undefined) {
        const source = readContext().store;
        const findSource = () => {
          const key = source.primaryKey(a, b);
          const row = source.get(a, key);
          if (!row) throw new HttpError(404, 'NOT_FOUND', 'ObjectNotFound', objectNotFoundParameters(type, key));
          return row;
        };
        if (c === 'links' && d !== undefined && parts[7] === undefined) return [200, await signMedia(await listFromHits(store, url, () => {
          const row = findSource();
          const link = findLink(model, type.apiName, d);
          const ctx = readContext();
          ctx.resolveType?.(link.targetType);
          const hits = (ctx.followLink ? ctx.followLink(link, row) : traverse(source, link, row))
            .map(target => ({ type: link.targetType, row: target }));
          return { hits, typeNames: [link.targetType] };
        }))];
        const row = findSource();
        if (c === undefined) {
          const select = queryList(url, 'select');
          if (select.length) selection(model, [a], { select });
          return [200, await signMedia(wireObject(model, a, row, select, url.searchParams.get('excludeRid') === 'true'))];
        }
        if (c === 'attachments' && d !== undefined && parts.length <= 9 && (f === undefined || f === 'content')) {
          const schema = Object.hasOwn(type.properties, d) ? type.properties[d] : undefined;
          const cardinality = schema && attachmentCardinality(schema.dataType);
          if (!cardinality) throw new HttpError(404, 'NOT_FOUND', 'PropertyNotFound', { objectType: a, property: d });
          const refs = attachmentReferences(cardinality, row[d]) ?? [];
          const specificRid = e === 'content' && f === undefined ? undefined : e;
          const content = e === 'content' || f === 'content';
          if (!specificRid && cardinality === 'multiple') {
            if (content) throw new HttpError(400, 'INVALID_ARGUMENT', 'AttachmentRidRequired', { property: d });
            return [200, { type: 'multiple', data: refs.map(({ rid }) => attachmentOutput(rid, false, true)[1]) }];
          }
          const reference = specificRid ? refs.find(ref => ref.rid === specificRid) : refs[0];
          if (!reference) throw attachmentMissing(specificRid);
          const output = attachmentOutput(reference.rid, content, true);
          return content || specificRid ? output : [200, { type: 'single', ...output[1] }];
        }
        if (c === 'links' && d !== undefined) {
          const link = findLink(model, type.apiName, d);
          const ctx = readContext();
          ctx.resolveType?.(link.targetType);
          const targetStore = Object.hasOwn(model.objectTypes, link.targetType)
            ? source
            : resolvePeerStore(link.targetType, preferredTargetOntology(model, link.targetType, link.linkTypeId))!;
          const targetModel = effectiveModelForTypes(model, [link.targetType]);
          const select = selection(targetModel, [link.targetType], { select: queryList(url, 'select') });
          const targets = (ctx.followLink ? ctx.followLink(link, row) : traverse(source, link, row))
            .map((target) => ({ type: link.targetType, row: target }));
          const e = parts[7];
          const wanted = pkKey(targetStore.primaryKey(link.targetType, e));
          const pkName = targetModel.objectTypes[link.targetType].primaryKey;
          const hit = targets.find((item) => pkKey(item.row[pkName]) === wanted);
          if (!hit) throw new HttpError(404, 'NOT_FOUND', 'LinkedObjectNotFound', { linkType: d, primaryKey: e });
          return [200, await signMedia(wireObject(targetModel, hit.type, hit.row, select, url.searchParams.get('excludeRid') === 'true'))];
        }
      }
    }
    if (collection === 'objectSets' && get && a?.startsWith(TEMPORARY_OBJECT_SET_RID_PREFIX) && b === undefined) {
      const params = new URL(url);
      params.searchParams.delete('scenarioRid');
      params.searchParams.delete('branch');
      validateTemporaryObjectSetQuery(params, false);
      const definition = temporaryFor(store, a, Date.now());
      if (!definition) throw objectSetNotFound(a);
      return [200, definition];
    }
    if (collection === 'objectSets' && post && b === undefined) {
      const body = await readJson(request);
      refreshScope();
      const context = readContext();
      switch (a) {
        case 'loadObjects': case 'loadObjectsMultipleObjectTypes': case 'loadObjectsOrInterfaces':
          return [200, await signMedia(await loadObjectPage(body, a, context), body)];
        case 'aggregate': {
          validateAggregateOptions(body);
          const evaluated = evaluate(store, body.objectSet, context);
          return [200, aggregate(evaluated, effectiveModelForTypes(model, evaluated.types), body)];
        }
        case 'createTemporary': {
          const params = new URL(url);
          params.searchParams.delete('scenarioRid');
          params.searchParams.delete('branch');
          validateTemporaryObjectSetQuery(params, true);
          evaluate(store, body.objectSet, context);
          const now = Date.now();
          for (const [rid, saved] of temporary) {
            if (saved.expiresAt > now) break;
            temporary.delete(rid);
          }
          if (temporary.size >= 10_000) throw new HttpError(429, 'RESOURCE_EXHAUSTED', 'TooManyTemporaryObjectSets');
          const rid = `${TEMPORARY_OBJECT_SET_RID_PREFIX}${randomUUID()}`;
          temporary.set(rid, { store: transaction ?? store, definition: body.objectSet, expiresAt: now + TEMPORARY_OBJECT_SET_TTL_MS });
          return [200, { objectSetRid: rid }];
        }
        case 'loadLinks': {
          validatePageOptions(body);
          const result = evaluate(store, body.objectSet, context);
          if (result.scope) throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSetInterface');
          const linkNames: string[] = Array.isArray(body.links) ? body.links : [];
          const targetTypes = new Set<string>();
          for (const typeName of result.types) {
            for (const linkName of linkNames) {
              if (typeof linkName !== 'string') continue;
              const link = model.links.find((item) => item.sourceType === typeName && item.apiName === linkName);
              if (link) targetTypes.add(link.targetType);
            }
          }
          return [200, loadObjectLinksPage(effectiveModelForTypes(model, targetTypes), context.store, result.hits, body, pagePath, context.followLink)];
        }
      }
    }
    if (collection === 'actions' && post && a !== undefined && ['apply', 'applyBatch', 'applyWithOverrides', 'applyBatchWithOverrides', 'applyAsync'].includes(b ?? '') && c === undefined) {
      const action = Object.hasOwn(model.actionTypes, a) ? model.actionTypes[a] : undefined;
      if (!action) throw new HttpError(404, 'NOT_FOUND', 'ActionTypeNotFound', { actionType: a });
      const { body, batch } = actionRequest(b!, await readJson(request));
      refreshScope();
      const mode = view.modes?.[a];
      if (mode === 'validate-only' && (batch || body.options?.mode !== 'VALIDATE_ONLY')) {
        // Refused before validation, so nothing is planned or written.
        throw new HttpError(400, 'INVALID_ARGUMENT', 'ActionNotPermitted', {
          actionType: a,
          profile: 'resident',
          allowed: 'VALIDATE_ONLY',
          reason: batch ? 'applyBatch is not served by the resident profile' : 'this action is validate-only on the resident server',
        });
      }
      const staged = stagedActions.get(owner)?.get(a);
      const actor = options.editHistoryUserId && options.profile !== 'resident'
        ? { userId: options.editHistoryUserId, actionTypeRid: actionTypeRid(model, a) } : undefined;
      if (staged && (scenario || batch)) {
        throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedStagedActionScope');
      }
      // The loopback server has one authenticated owner per profile. Do not
      // persist its bearer token, even indirectly, as part of the key.
      const key = url.searchParams.has('idempotencyKey') ? await actionKeyFor(url, b!, body.options?.mode === 'VALIDATE_ONLY',
        [model.rid, options.profile ?? 'full', a, scenarioQuery, transactionQuery]) : undefined;
      if (key) refreshScope();
      let claim: ActionClaim | undefined;
      const linkChanges: PairEdit[] = [];
      const foreignLinks: LinkEdit[] = [];
      const returnedLinks = () => [...linkChanges.map(edit => wirePair(model, edit)), ...foreignLinks];
      const executeActions = async (requests: ActionArguments[], validateOnly = false, operationId?: string) => {
        let checkingMedia = !!media;
        let checkMedia: ((name: string, properties: Row) => void) | undefined;
        const plan: GraphPlan = function* (read) {
          const existingRids = new Set<string>();
          for (const args of requests) {
            const edits = actionEdits<GraphEdit>(action, args, function* (rule, rid) {
              const source = scenarios.get(rid, owner);
              const relations = new Set(rule.linkTypes);
              if ((!rule.objectTypes.length && !relations.size) || rule.objectTypes.some(type => !Object.hasOwn(model.objectTypes, type))
                || [...relations].some(id => !model.links.some(side => side.pairSide && side.linkTypeId === id))) {
                throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidOntologyScenarioMergeScope', { actionType: a });
              }
              yield* scenarioMergeEdits(source, rule.objectTypes, read);
              if (relations.size) yield* scenarioLinkChanges(source).filter(edit => relations.has(edit.relationRid));
            }, (rule, values) => ({
              type: rule.type, relationRid: rule.relationRid,
              sourceKey: values[rule.sourceParameter] as PrimaryKey, targetKey: values[rule.targetParameter] as PrimaryKey,
            }), ({ link, sourceKey, targetKey, type }) => {
              if (execution) allowStagedLink(execution.binding, link.sourceType, link.apiName);
              return planDirectedLink(store, read, link, sourceKey, targetKey, type === 'addLink', foreignLinks);
            });
            for (const edit of edits) {
              if ('relationRid' in edit) {
                if (execution) {
                  const { forward } = pairSides(model, edit.relationRid);
                  allowStagedLink(execution.binding, forward.sourceType, forward.apiName);
                }
                yield edit;
                continue;
              }
              if (execution) allowStagedObject(execution.binding, edit.objectType);
              const type = store.type(edit.objectType);
              const properties = edit.type === 'addObject' ? edit.row : edit.type === 'modifyObject' ? edit.values : {};
              checkMedia?.(edit.objectType, properties);
              for (const rid of rowAttachmentRids(type, properties)) {
                if (!canReadAttachment(rid)) throw attachmentMissing(rid);
              }
              if (!checkingMedia && !execution && !validateOnly && attachments.size && edit.type !== 'addObject') {
                const before = store.get(edit.objectType, edit.primaryKey);
                if (before) for (const rid of rowAttachmentRids(type, before)) existingRids.add(rid);
              }
              yield edit;
            }
          }
          // Remember only files bound by an earlier transaction. If this commit
          // fails, their existing object references still govern access.
          if (existingRids.size) attachments.markLinked(existingRids);
        };
        const current = store, version = store.version;
        const apply = (beforePersist?: () => void) => {
          if (media) {
            refreshScope();
            if (current !== store || current.version !== version || (scenario && scenario.store !== current)) {
              throw new HttpError(409, 'CONFLICT', 'OntologyTransactionConflict');
            }
            checkingMedia = false;
          }
          if (transaction && !validateOnly) return transaction.stage(plan, linkChanges);
          return scenario && !validateOnly ? scenarios.commit(scenario, plan, linkChanges, claim, actor, beforePersist)
            : store.commit(plan, { validateOnly, operationId, claim, linkChanges, actor, beforePersist });
        };
        if (!media) return apply();
        const preview = store.commit(plan, { validateOnly: true });
        foreignLinks.length = 0;
        checkMedia = await media.authorize(current, preview);
        // Intermediate staged edits never own retention. Recheck the complete
        // journal (including posted edits) at the outer transaction boundary.
        if (transaction || validateOnly) return apply();
        return media.protectChanges(current, preview, apply);
      };
      const applyOne = async (operationId?: string): Promise<[number, Json]> => {
        const checked = validateAction(store, action, body.parameters ?? {}, canReadAttachment, body.overrides, view.interfaces);
        const { validation, values } = checked;
        // A value outside a closed oneOf set is refused with 400 when the
        // caller asked to execute (Spec Gap #3); VALIDATE_ONLY still answers
        // 200 INVALID so ActionForm can show the issue. Nothing is written.
        if (body.options?.mode !== 'VALIDATE_ONLY' && Object.values(validation.parameters).some((p) => p.evaluatedConstraints.some((c) => c.type === 'oneOf'))) {
          throw new HttpError(400, 'INVALID_ARGUMENT', 'ActionValidationFailed', { actionType: a, validation });
        }
        if (validation.result === 'INVALID') return [200, { validation }];
        if (body.options?.mode === 'VALIDATE_ONLY') {
          if (media || action.rules.some(rule => isInterfaceLinkRule(rule) || rule.type === 'applyScenario' || rule.type === 'addLink' || rule.type === 'deleteLink')) await executeActions([checked], true);
          return [200, { validation }];
        }
        if (staged) {
          if (transaction) {
            const returnValue = await invokeStagedAction(staged, transaction, values);
            return [200, { validation, returnValue }];
          }
          const run = new StagedOntologyTransaction(owner, model);
          activeTransactions.add(run);
          try {
            const returnValue = await invokeStagedAction(staged, run, values, operationId !== undefined || !!claim);
            let changes: Change[];
            if (media) {
              const preview = run.preview();
              const check = await media.authorize(owner, preview.changes);
              changes = await media.protectChanges(owner, preview.changes, beforePersist => {
                preview.verify();
                for (const change of preview.changes) if (change.after) check(change.objectType, change.after);
                return run.commit(operationId, claim, actor, beforePersist);
              });
            } else changes = run.commit(operationId, claim, actor);
            const edits = editsResponse(model, changes, body.options?.returnEdits, run.linkEdits);
            return [200, { validation, returnValue, ...(edits ? { edits } : {}) }];
          } finally {
            run.close();
            activeTransactions.delete(run);
            for (const [rid, entry] of temporary) if (entry.store === run) temporary.delete(rid);
          }
        }
        const changes = await executeActions([checked], false, operationId);
        const edits = editsResponse(model, changes, body.options?.returnEdits, returnedLinks());
        return [200, { validation, ...(edits ? { edits } : {}) }];
      };
      if (asyncAction) {
        if (draining) throw new HttpError(503, 'UNAVAILABLE', 'ActionExecutionUnavailable');
        const operationId = owner.beginAction();
        // Cross an event-loop boundary before running user code. Do not retain its return value.
        const task = new Promise<void>(resolve => setImmediate(resolve)).then(async () => {
          try {
            const [, output] = await applyOne(operationId);
            if (output.validation?.result !== 'VALID') owner.failAction(operationId);
          } catch {
            owner.failAction(operationId);
          }
        }).catch(() => log({ level: 'error', message: 'Failed to record Action failure' }));
        pendingActions.add(task);
        void task.finally(() => pendingActions.delete(task));
        return [200, { operationId }];
      }
      if (key) {
        const keys = (transaction ?? store).actionKeys;
        claim = keys.reserve(key);
        try {
          const result = await applyOne();
          // Nested actions have no durable writes until their parent commits.
          if (result[1].validation?.result === 'VALID') {
            if (transaction) keys.complete(claim);
            result[1].operationId = claim.id;
          }
          return result;
        } finally {
          keys.release(claim);
        }
      }
      if (!batch) return applyOne();
      const requests: Json[] = Array.isArray(body.requests) ? body.requests : [];
      if (!requests.length || requests.length > 20) throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidBatchSize');
      const validated = requests.map((item, index) => {
        const checked = validateAction(store, action, item.parameters ?? {}, canReadAttachment, item.overrides, view.interfaces);
        const { validation } = checked;
        if (validation.result === 'INVALID') throw new HttpError(400, 'INVALID_ARGUMENT', 'ActionValidationFailed', { actionType: a, requestIndex: index, validation });
        return checked;
      });
      const changes = await executeActions(validated);
      const edits = editsResponse(model, changes, body.options?.returnEdits, returnedLinks());
      return [200, edits ? { edits } : {}];
    }
    throw new HttpError(get || post ? 404 : 405, get || post ? 'NOT_FOUND' : 'METHOD_NOT_ALLOWED', get || post ? 'RouteNotFound' : 'MethodNotAllowed');
  }

  const conjureOntologies: ConjureOntology[] = [...stores.values()].map(owner => {
    const { model } = viewOf(owner);
    return {
      identity: model,
      open: (_type, branch) => {
        const overlay = branchOverlay(branch);
        const store = overlay ? sqlObjectSetView(model, applyOverlayToTables(buildSqlSnapshot(owner), overlay)).context.store : owner;
        return { model, store, revision: owner.version };
      },
    };
  });

  let port = 0;
  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const started = Date.now();
    let status = 500;
    let pathname = '';
    const origin = typeof request.headers.origin === 'string' ? request.headers.origin : undefined;
    const cors = corsHeaders(origin);
    const send = (code: number, body: Json) => {
      status = code;
      const text = JSON.stringify(body);
      response.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...cors });
      response.end(text);
    };
    try {
      const url = new URL(request.url ?? '/', `http://${LOOPBACK}:${port}`);
      pathname = url.pathname;
      const conjure = conjureLinksRoute(pathname);
      const lookup = sdkLookup(pathname);
      const developer = developerRoute(pathname, request.method === 'OPTIONS'
        ? String(request.headers['access-control-request-method'] ?? 'GET') : request.method);
      const languageModel = options.profile !== 'resident' ? languageModelRoute(pathname) : undefined;
      const lms = options.profile !== 'resident' && isLmsPath(pathname);
      const aipAgents = options.profile !== 'resident'
        ? aipStudioRoute(pathname, request.method === 'OPTIONS'
          ? String(request.headers['access-control-request-method'] ?? 'GET') : (request.method ?? 'GET'))
        : undefined;
      const mediaTransform = options.profile !== 'resident' ? mediaTransformRoute(pathname) : undefined;
      const adminUsersGroups = options.profile !== 'resident' && adminUsersGroupsStore
        ? adminUsersGroupsRoute(pathname) : undefined;
      const adminMarkings = options.profile !== 'resident' && adminUsersGroupsStore
        ? adminMarkingRoute(pathname) : undefined;
      const adminOrganizations = options.profile !== 'resident' && adminUsersGroupsStore
        ? adminOrganizationRoute(pathname) : undefined;
      const adminEnrollmentAuth = options.profile !== 'resident' && adminUsersGroupsStore
        ? adminEnrollmentAuthRoute(pathname) : undefined;
      if (!hostAllowed(request, port)) { send(421, { errorCode: 'PERMISSION_DENIED', errorName: 'HostNotAllowed', parameters: {} }); return; }
      if (origin !== undefined && !isAllowedOrigin(origin)) { send(403, { errorCode: 'PERMISSION_DENIED', errorName: 'OriginNotAllowed', parameters: {} }); return; }
      if (request.method === 'OPTIONS') {
        // CORS preflight: no bearer token is sent or required. Only allowed
        // origins reach this point; without an Origin it is not a preflight.
        if (origin === undefined) { send(405, { errorCode: 'METHOD_NOT_ALLOWED', errorName: 'MethodNotAllowed', parameters: {} }); return; }
        status = 204;
        const headers: Record<string, string> = {
          ...cors,
          vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
          'access-control-allow-methods': media && mediaSetWriteRoute(url.pathname)?.[2] === 'items/clearAtPath' ? 'DELETE'
            : media && url.pathname === '/api/v2/mediasets/media/upload' ? 'PUT'
            : developer ? websiteMethod(developer.kind)
            : (lms || languageModel) ? 'POST'
            : aipAgents ? aipStudioAllowedMethods(aipAgents).join(', ')
            : adminUsersGroups ? adminUsersGroupsAllowedMethods(adminUsersGroups).join(', ')
            : adminMarkings ? adminMarkingsAllowedMethods(adminMarkings).join(', ')
            : adminOrganizations ? adminOrganizationsAllowedMethods(adminOrganizations).join(', ')
            : adminEnrollmentAuth ? adminEnrollmentAuthAllowedMethods(adminEnrollmentAuth).join(', ')
            : lookup ? 'GET' : conjure ? conjureLinksMethod(conjure) : CORS_ALLOW_METHODS,
          'access-control-allow-headers': media && url.pathname.startsWith('/api/v2/mediasets/')
            ? CORS_ALLOW_HEADERS + ', Range, If-Range, ReadToken, Token'
            : mediaTransform ? CORS_ALLOW_HEADERS + ', ReadToken, Token'
            : lms ? CORS_ALLOW_HEADERS + ', ' + LMS_REQUEST_HEADERS.join(', ')
            : languageModel ? CORS_ALLOW_HEADERS + ', ' + LANGUAGE_MODELS_REQUEST_HEADERS.join(', ')
            : (options.initialGraph || media) && (MEDIA_ITEM_ROUTE.test(url.pathname) || MEDIA_PROPERTY_ROUTE.test(url.pathname))
            ? CORS_ALLOW_HEADERS + ', Range, If-Range' : CORS_ALLOW_HEADERS,
          'access-control-max-age': '600',
          'cache-control': 'no-store',
        };
        // Chrome Private Network Access: the allowed origins are themselves
        // local, but answer the opt-in when a WebView asks for it.
        if (request.headers['access-control-request-private-network'] === 'true') headers['access-control-allow-private-network'] = 'true';
        response.writeHead(204, headers);
        response.end();
        return;
      }
      if (url.pathname === '/healthz' && request.method === 'GET') {
        send(200, {
          ok: true,
          ...(snapshotV2Stores ? { persistence: 'snapshot-v2' } : {}),
          ontologies: [...stores.values()].map((store) => ({ apiName: store.model.apiName, objects: store.count(), version: store.version })),
        });
        return;
      }
      const token = bearer(request);
      const execution = token ? stagedCredentials.get(token) : undefined;
      if (!tokenMatches(expected, token) && (!execution || origin !== undefined || conjure || lookup || developer || lms || languageModel || aipAgents || adminUsersGroups || adminMarkings || adminOrganizations || adminEnrollmentAuth)) {
        const publicApi = pathname.startsWith('/api/v2/');
        const errorName = publicApi && request.headers.authorization !== undefined
          ? 'Default:Unauthorized' : 'MissingCredentials';
        send(401, { errorCode: 'UNAUTHORIZED', errorName, parameters: {},
          ...(publicApi ? { errorInstanceId: randomUUID() } : {}) });
        return;
      }
      if (adminUsersGroups && adminUsersGroupsStore) {
        const allowedMethods = adminUsersGroupsAllowedMethods(adminUsersGroups);
        if (!allowedMethods.includes(request.method ?? '')) {
          status = 405;
          response.writeHead(405, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            allow: allowedMethods.join(', '),
            ...cors,
          });
          response.end(JSON.stringify({
            errorCode: 'METHOD_NOT_ALLOWED',
            errorName: 'MethodNotAllowed',
            errorDescription: actionConflictDescription('MethodNotAllowed'),
            errorInstanceId: randomUUID(),
            parameters: {},
          }));
          return;
        }
        const result = await handleAdminUsersGroupsRequest(adminUsersGroups, request.method ?? 'GET', url, {
          contentType: request.headers['content-type'],
          async body(max) {
            let size = 0;
            const chunks: Buffer[] = [];
            for await (const chunk of request.iterator({ destroyOnReturn: false })) {
              size += chunk.length;
              if (size > max) { request.resume(); return null; }
              chunks.push(chunk);
            }
            return Buffer.concat(chunks);
          },
        }, adminUsersGroupsStore);
        if (result.kind === 'empty') {
          status = 204;
          response.writeHead(204, { ...cors, 'cache-control': 'no-store' });
          response.end();
        } else if (result.kind === 'binary') {
          status = 200;
          response.writeHead(200, {
            'content-type': result.contentType,
            'content-length': String(result.bytes.byteLength),
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            ...cors,
          });
          response.end(result.bytes);
        } else {
          send(200, result.body as Json);
        }
        return;
      }
      if (adminMarkings && adminUsersGroupsStore) {
        const allowedMethods = adminMarkingsAllowedMethods(adminMarkings);
        if (!allowedMethods.includes(request.method ?? '')) {
          status = 405;
          response.writeHead(405, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            allow: allowedMethods.join(', '),
            ...cors,
          });
          response.end(JSON.stringify({
            errorCode: 'METHOD_NOT_ALLOWED',
            errorName: 'MethodNotAllowed',
            errorDescription: actionConflictDescription('MethodNotAllowed'),
            errorInstanceId: randomUUID(),
            parameters: {},
          }));
          return;
        }
        const result = await handleAdminMarkingsRequest(adminMarkings, request.method ?? 'GET', url, {
          contentType: request.headers['content-type'],
          async body(max) {
            let size = 0;
            const chunks: Buffer[] = [];
            for await (const chunk of request.iterator({ destroyOnReturn: false })) {
              size += chunk.length;
              if (size > max) { request.resume(); return null; }
              chunks.push(chunk);
            }
            return Buffer.concat(chunks);
          },
        }, adminUsersGroupsStore);
        if (result.kind === 'empty') {
          status = 204;
          response.writeHead(204, { ...cors, 'cache-control': 'no-store' });
          response.end();
        } else {
          send(200, result.body as Json);
        }
        return;
      }
      if (adminOrganizations && adminUsersGroupsStore) {
        const allowedMethods = adminOrganizationsAllowedMethods(adminOrganizations);
        if (!allowedMethods.includes(request.method ?? '')) {
          status = 405;
          response.writeHead(405, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            allow: allowedMethods.join(', '),
            ...cors,
          });
          response.end(JSON.stringify({
            errorCode: 'METHOD_NOT_ALLOWED',
            errorName: 'MethodNotAllowed',
            errorDescription: actionConflictDescription('MethodNotAllowed'),
            errorInstanceId: randomUUID(),
            parameters: {},
          }));
          return;
        }
        const result = await handleAdminOrganizationsRequest(adminOrganizations, request.method ?? 'GET', url, {
          contentType: request.headers['content-type'],
          async body(max) {
            let size = 0;
            const chunks: Buffer[] = [];
            for await (const chunk of request.iterator({ destroyOnReturn: false })) {
              size += chunk.length;
              if (size > max) { request.resume(); return null; }
              chunks.push(chunk);
            }
            return Buffer.concat(chunks);
          },
        }, adminUsersGroupsStore);
        if (result.kind === 'empty') {
          status = 204;
          response.writeHead(204, { ...cors, 'cache-control': 'no-store' });
          response.end();
        } else {
          send(200, result.body as Json);
        }
        return;
      }
      if (adminEnrollmentAuth && adminUsersGroupsStore) {
        const allowedMethods = adminEnrollmentAuthAllowedMethods(adminEnrollmentAuth);
        if (!allowedMethods.includes(request.method ?? '')) {
          status = 405;
          response.writeHead(405, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            allow: allowedMethods.join(', '),
            ...cors,
          });
          response.end(JSON.stringify({
            errorCode: 'METHOD_NOT_ALLOWED',
            errorName: 'MethodNotAllowed',
            errorDescription: actionConflictDescription('MethodNotAllowed'),
            errorInstanceId: randomUUID(),
            parameters: {},
          }));
          return;
        }
        const result = await handleAdminEnrollmentAuthRequest(adminEnrollmentAuth, request.method ?? 'GET', url, {
          contentType: request.headers['content-type'],
          async body(max) {
            let size = 0;
            const chunks: Buffer[] = [];
            for await (const chunk of request.iterator({ destroyOnReturn: false })) {
              size += chunk.length;
              if (size > max) { request.resume(); return null; }
              chunks.push(chunk);
            }
            return Buffer.concat(chunks);
          },
        }, adminUsersGroupsStore);
        if (result.kind === 'empty') {
          status = 204;
          response.writeHead(204, { ...cors, 'cache-control': 'no-store' });
          response.end();
        } else {
          send(200, result.body as Json);
        }
        return;
      }
      if (aipAgents && aipAgentsStore) {
        const allowedMethods = aipStudioAllowedMethods(aipAgents);
        if (!allowedMethods.includes(request.method ?? '')) {
          status = 405;
          response.writeHead(405, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            allow: allowedMethods.join(', '),
            ...cors,
          });
          response.end(JSON.stringify({
            errorCode: 'METHOD_NOT_ALLOWED',
            errorName: 'MethodNotAllowed',
            errorDescription: actionConflictDescription('MethodNotAllowed'),
            errorInstanceId: randomUUID(),
            parameters: {},
          }));
          return;
        }
        const requiredScope = aipStudioScope(aipAgents);
        if (options.aipAgents?.scopes && !options.aipAgents.scopes.includes(requiredScope)) {
          status = 403;
          response.writeHead(403, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            'www-authenticate': `Bearer error="insufficient_scope", scope="${requiredScope}"`,
            ...cors,
          });
          response.end(JSON.stringify({
            errorCode: 'PERMISSION_DENIED',
            errorName: 'PermissionDenied',
            errorDescription: actionConflictDescription('PermissionDenied'),
            errorInstanceId: randomUUID(),
            parameters: {},
          }));
          return;
        }
        const abortController = new AbortController();
        const onClose = () => { if (!response.writableEnded) abortController.abort(); };
        response.once('close', onClose);
        try {
          const reqHeaders = new Headers();
          for (const [key, value] of Object.entries(request.headers)) {
            if (typeof value === 'string') reqHeaders.set(key, value);
            else if (Array.isArray(value)) reqHeaders.set(key, value.join(', '));
          }
          const webRequest = new Request(url, {
            method: request.method ?? 'GET',
            headers: reqHeaders,
            signal: abortController.signal,
          });
          const readRequestBody = async (cap: number): Promise<Uint8Array | null> => {
            if (Number(request.headers['content-length']) > cap) {
              request.resume();
              return null;
            }
            let size = 0;
            const chunks: Buffer[] = [];
            for await (const chunk of request.iterator({ destroyOnReturn: false })) {
              size += chunk.length;
              if (size > cap) {
                request.resume();
                return null;
              }
              chunks.push(chunk);
            }
            return Uint8Array.from(Buffer.concat(chunks, size));
          };
          const principal = options.aipAgents?.principal ?? { issuer: '', subject: '' };
          const scopes = options.aipAgents?.scopes;
          const hasScope = (scope: string) => scopes === undefined || scopes.includes(scope);
          const llm = options.aipAgents?.llm ?? options.llmProxy?.chat;
          const embeddings = options.aipAgents?.embeddings ?? options.llmProxy?.embeddings;
          const embed = requestEmbeddings(
            webRequest,
            principal,
            readCappedWebBody,
            options.aipAgents?.vectorEmbeddingModels,
            embeddings?.upstream,
            embeddings?.routes,
            embeddings?.upstreamBearer,
          );
          const allowsFunction = options.aipAgents?.allowsFunction ?? (() => true);
          const resolveStudioOntologyStore = (): OntologyStore => {
            if (options.aipAgents?.ontology !== undefined) {
              try {
                return resolveStore(options.aipAgents.ontology);
              } catch {
                throw new StoreError(503, 'UNAVAILABLE', 'OntologyApiUnavailable');
              }
            }
            if (stores.size === 1) return stores.values().next().value!;
            throw new StoreError(503, 'UNAVAILABLE', 'OntologyApiUnavailable');
          };
          const openObjects: OpenObjectAccess = async () => {
            if (!hasScope('api:ontologies-read')) {
              throw new StoreError(403, 'PERMISSION_DENIED', 'ApiUsageDenied');
            }
            const studioStore = resolveStudioOntologyStore();
            return {
              context: ctxFor(studioStore),
              resolve: async set => set,
              embed,
            };
          };
          const saveObjects = async (objectRids: string[]) => {
            const { context } = await openObjects();
            const visible = objectRids.filter(rid => {
              const parsed = parseObjectRid(context.store.model, rid);
              return parsed && Object.hasOwn(context.store.model.objectTypes, parsed.type)
                && objectRid(context.store.model, parsed.type, parsed.pk) === rid
                && context.store.get(parsed.type, parsed.pk);
            });
            if (visible.length !== objectRids.length) {
              throw new StoreError(404, 'NOT_FOUND', 'ObjectContextNotFound');
            }
            const rid = TEMPORARY_OBJECT_SET_RID_PREFIX + randomUUID();
            temporary.set(rid, {
              store: context.store,
              definition: { type: 'static', objects: objectRids },
              expiresAt: aipAgentsNow().getTime() + TEMPORARY_OBJECT_SET_TTL_MS,
            });
            return rid;
          };
          const objectQueryAccess: StudioObjectQueryAccess = {
            allows(_operation: ObjectQueryOperation) {
              if (!hasScope('api:ontologies-read')) return false;
              try {
                resolveStudioOntologyStore();
                return true;
              } catch {
                return false;
              }
            },
            open: openObjects,
          };
          const openFunction: OpenFunctionTool = (source: FunctionLocator) => {
            if (!allowsFunction(source.functionRid)) return;
            let identities: (string | undefined)[] = [undefined];
            let scope = 'api:functions-execute';
            if (source.ontology !== undefined) {
              try {
                const studioStore = resolveStudioOntologyStore();
                if (source.ontology !== studioStore.model.rid && source.ontology !== studioStore.model.apiName) return;
                identities = [studioStore.model.rid, studioStore.model.apiName];
                scope = 'api:ontologies-read';
              } catch {
                return;
              }
            }
            if (!hasScope(scope)) return;
            try {
              return resolveStudioFunction(hostedQueries, source, identities);
            } catch (failure) {
              if (failure instanceof StoreError && failure.status === 404) return;
              throw failure;
            }
          };
          const documentAccess: DocumentAccess = {
            readBody: readCappedWebBody,
            embed: requestEmbeddingTexts(
              webRequest,
              principal,
              readCappedWebBody,
              embeddings?.upstream,
              embeddings?.routes,
              embeddings?.upstreamBearer,
            ),
            async readMedia(source, signal) {
              if (!hasScope('api:mediasets-read')) {
                throw new StoreError(403, 'PERMISSION_DENIED', 'ApiUsageDenied');
              }
              if (!media && !options.directMediaSetRids?.has(source.mediaSetRid)) {
                throw new StoreError(403, 'PERMISSION_DENIED', 'ApiUsageDenied');
              }
              try {
                const item = media
                  ? await media.direct([source.mediaSetRid, source.mediaItemRid])
                  : requireMediaItem(options.mediaItems, [source.mediaSetRid, source.mediaItemRid]);
                const mediaRes = await (media?.mediaItemResponse ?? mediaItemResponse)(
                  item,
                  'content',
                  new Request(url, { signal }),
                );
                if (!mediaRes.ok) {
                  await mediaRes.body?.cancel();
                  if (mediaRes.status === 403) throw new StoreError(403, 'PERMISSION_DENIED', 'ApiUsageDenied');
                  if (mediaRes.status === 404) throw new StoreError(404, 'NOT_FOUND', 'MediaItemNotFound');
                  throw new StoreError(503, 'UNAVAILABLE', 'DocumentContextUnavailable');
                }
                return mediaRes;
              } catch (failure) {
                if (failure instanceof StoreError) {
                  if (failure.status === 403) throw new StoreError(403, 'PERMISSION_DENIED', 'ApiUsageDenied');
                  if (failure.status === 404) throw new StoreError(404, 'NOT_FOUND', 'MediaItemNotFound');
                  throw failure;
                }
                throw new StoreError(503, 'UNAVAILABLE', 'DocumentContextUnavailable');
              }
            },
            async extractPdfText(bytes, opts, maxBytes) {
              const { extractPdfText } = await import('../../worker/src/foundry-media-pdf.mts');
              return extractPdfText(bytes, opts, maxBytes);
            },
          };
          const result = await serveAipAgentsRequest({
            route: aipAgents,
            requestUrl: url,
            signal: abortController.signal,
            readRequestBody,
            readResponseBody: readCappedWebBody,
            principal,
            catalogSource: options.aipAgents?.agents,
            store: aipAgentsStore,
            now: aipAgentsNow,
            llm,
            hostedQueries,
            allowsFunction,
            openObjects,
            saveObjects,
            documentAccess,
            openFunction,
            objectQueryAccess,
          });
          status = result.status;
          if (result.status === 204) {
            response.writeHead(204, { ...cors, 'cache-control': 'no-store' });
            response.end();
          } else {
            const resHeaders: Record<string, string> = {
              ...Object.fromEntries(result.headers),
              'cache-control': 'no-store',
              'x-content-type-options': 'nosniff',
              ...cors,
            };
            response.writeHead(result.status, resHeaders);
            const resContentType = result.headers.get('content-type') ?? '';
            if (result.body && resContentType.startsWith('application/octet-stream')) {
              response.flushHeaders();
              const reader = result.body.getReader();
              try {
                for (;;) {
                  const { value, done } = await reader.read();
                  if (done) break;
                  if (abortController.signal.aborted || response.writableEnded) {
                    await reader.cancel().catch(() => undefined);
                    break;
                  }
                  if (!response.write(value)) {
                    await once(response, 'drain');
                  }
                }
                if (!response.writableEnded) response.end();
              } catch {
                await reader.cancel().catch(() => undefined);
                if (!response.writableEnded) response.destroy();
              } finally {
                reader.releaseLock();
              }
            } else {
              response.end(new Uint8Array(await result.arrayBuffer()));
            }
          }
        } finally {
          response.off('close', onClose);
        }
        return;
      }
      if (lms) {
        const allowedMethods = llmProxyAllowedMethods();
        if (request.method !== 'POST') {
          status = 405;
          response.writeHead(405, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            allow: allowedMethods.join(', '),
            ...cors,
          });
          response.end(JSON.stringify({
            errorCode: 'METHOD_NOT_ALLOWED',
            errorName: 'MethodNotAllowed',
            errorDescription: actionConflictDescription('MethodNotAllowed'),
            errorInstanceId: randomUUID(),
            parameters: {},
          }));
          return;
        }
        const abortController = new AbortController();
        const onClose = () => { if (!response.writableEnded) abortController.abort(); };
        response.once('close', onClose);
        try {
          const reqHeaders = new Headers();
          for (const [key, value] of Object.entries(request.headers)) {
            if (typeof value === 'string') reqHeaders.set(key, value);
            else if (Array.isArray(value)) reqHeaders.set(key, value.join(', '));
          }
          const webRequest = new Request(url, {
            method: 'POST',
            headers: reqHeaders,
            signal: abortController.signal,
          });
          const readCapped = async (_req: Request, cap: number): Promise<Uint8Array | null> => {
            if (Number(request.headers['content-length']) > cap) {
              request.resume();
              return null;
            }
            let size = 0;
            const chunks: Buffer[] = [];
            for await (const chunk of request.iterator({ destroyOnReturn: false })) {
              size += chunk.length;
              if (size > cap) {
                request.resume();
                return null;
              }
              chunks.push(chunk);
            }
            return Uint8Array.from(Buffer.concat(chunks, size));
          };
          const proxy = options.llmProxy;
          const principal = proxy?.principal ?? { issuer: '', subject: '' };
          const endpoint = pathname === EMBEDDINGS_PATH ? proxy?.embeddings : proxy?.chat;
          const result = pathname === EMBEDDINGS_PATH
            ? await serveEmbeddings(webRequest, url, readCapped, principal,
              endpoint?.upstream, endpoint?.routes, endpoint?.upstreamBearer)
            : await serveChatCompletion(webRequest, url, readCapped, principal,
              endpoint?.upstream, endpoint?.routes, endpoint?.upstreamBearer);
          status = result.status;
          const resHeaders: Record<string, string> = {
            ...Object.fromEntries(result.headers),
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            ...cors,
          };
          response.writeHead(result.status, resHeaders);
          const resContentType = result.headers.get('content-type') ?? '';
          if (result.body && resContentType.startsWith('text/event-stream')) {
            try {
              await pipeline(
                Readable.fromWeb(result.body as unknown as Parameters<typeof Readable.fromWeb>[0]),
                response,
              );
            } catch (streamError) {
              if (!abortController.signal.aborted) throw streamError;
            }
          } else {
            response.end(new Uint8Array(await result.arrayBuffer()));
          }
        } finally {
          response.off('close', onClose);
        }
        return;
      }
      if (mediaTransform && !execution) {
        const allowedMethods = mediaTransformAllowedMethods(mediaTransform);
        if (!allowedMethods.includes(request.method as 'POST' | 'GET')) {
          status = 405;
          response.writeHead(405, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            allow: allowedMethods.join(', '),
            ...cors,
          });
          response.end(JSON.stringify({
            errorCode: 'METHOD_NOT_ALLOWED',
            errorName: 'MethodNotAllowed',
            errorDescription: actionConflictDescription('MethodNotAllowed'),
            errorInstanceId: randomUUID(),
            parameters: {},
          }));
          return;
        }
      }
      if (languageModel) {
        if (request.method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
        const attributionHeader = request.headers.attribution;
        const result = await handleLanguageModelRequest(languageModel, url.searchParams, {
          contentType: request.headers['content-type'],
          attribution: Array.isArray(attributionHeader) ? attributionHeader.join(',') : attributionHeader,
          async body(max) {
            let size = 0;
            const chunks: Buffer[] = [];
            for await (const chunk of request.iterator({ destroyOnReturn: false })) {
              size += chunk.length;
              if (size > max) { request.resume(); return null; }
              chunks.push(chunk);
            }
            return Buffer.concat(chunks);
          },
        }, options.languageModels);
        send(200, result);
        return;
      }
      if (developer && releases) {
        if (request.method !== websiteMethod(developer.kind)) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
        const result = await releases(developer, url.searchParams, [], {
          store: () => localWebsites(options.dataDir),
          widgets: () => localWebsites(options.dataDir),
          devMode: () => options.dataDir ? localWebsites<DevModeState>(options.dataDir) : devModeMemoryStore,
          contentType: request.headers['content-type'],
          async body(max) {
            let size = 0;
            const chunks: Buffer[] = [];
            for await (const chunk of request.iterator({ destroyOnReturn: false })) {
              size += chunk.length;
              if (size > max) { request.resume(); return null; }
              chunks.push(chunk);
            }
            return Buffer.concat(chunks);
          },
        });
        if (result === undefined) {
          status = 204;
          response.writeHead(status, { ...cors, 'cache-control': 'no-store' });
          response.end();
        } else send(200, result);
        return;
      }
      if (lookup && sdk) {
        if (request.method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
        if (url.search) throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
        send(200, sdk(lookup));
        return;
      }
      if (conjure) {
        if (request.method !== conjureLinksMethod(conjure)) throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
        if (url.search) throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
        send(200, await serveConjureLinks(conjure, await readJson(request), conjureOntologies, options.profile));
        return;
      }
      if (!url.pathname.startsWith(API)) { send(404, { errorCode: 'NOT_FOUND', errorName: 'RouteNotFound', parameters: {} }); return; }
      const [code, body, vary] = await route(request, url, execution);
      if (vary) cors.vary += ', ' + vary;
      if (code === 204) {
        status = code;
        response.writeHead(code, { 'cache-control': 'no-store', ...cors });
        response.end();
      } else if (body instanceof Response) {
        status = code;
        response.writeHead(code, { ...Object.fromEntries(body.headers), 'cache-control': 'no-store',
          'x-content-type-options': 'nosniff', ...cors });
        response.end(new Uint8Array(await body.arrayBuffer()));
      } else if (body?.__streamBody instanceof ReadableStream) {
        status = code;
        response.writeHead(code, {
          'content-type': body.__contentType ?? FUNCTION_EVENT_STREAM,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          ...cors,
        });
        await pipeline(Readable.fromWeb(body.__streamBody), response);
      } else if (body && body.__rawBody instanceof Uint8Array) {
        status = code;
        response.writeHead(code, {
          'content-type': body.__contentType ?? 'application/octet-stream',
          'content-length': String(body.__rawBody.byteLength),
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          ...(body.__download ? { 'content-disposition': 'attachment', 'content-security-policy': 'sandbox' } : {}),
          ...cors,
          ...(body.__varyAccept ? { vary: 'Origin, Accept' } : {}),
        });
        response.end(body.__rawBody);
      } else {
        send(code, body);
      }
    } catch (error) {
      if (response.destroyed || response.headersSent) {
        response.destroy();
        return;
      }
      if (error instanceof StoreError) {
        send(error.status, { errorCode: error.errorCode, errorName: error.errorName,
          errorDescription: actionConflictDescription(error.errorName), errorInstanceId: randomUUID(), parameters: error.parameters });
      } else {
        send(500, { errorCode: 'INTERNAL', errorName: 'Internal', errorInstanceId: randomUUID(), parameters: {} });
        log({ level: 'error', message: (error as Error)?.message ?? String(error) });
      }
    } finally {
      log({ method: request.method, path: pathname, status, ms: Date.now() - started });
    }
  });

  // ------------------------------------------------------------ subscriptions
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_BODY_BYTES,
    handleProtocols: (protocols) => {
      for (const protocol of protocols) if (protocol.startsWith('Bearer-')) return protocol;
      return false;
    },
  });

  interface ObjectSubscription {
    kind: 'objects';
    id: string;
    store: OntologyStore;
    objectSet: Json;
    fields: ReturnType<typeof subscriptionFields>;
    members: ReturnType<typeof captureObjectMembership>;
  }
  type Subscription = (ObjectSubscription | LinkSubscription) & { requestKey: string; branch?: string };
  const sockets = new Map<WebSocket, Map<string, Subscription>>();

  const membership = (store: OntologyStore, result: ReturnType<typeof evaluate>, fields: ReturnType<typeof subscriptionFields>) =>
    captureObjectMembership(viewOf(store).model, result, fields, options.timeSeriesByModel?.get(store.model.id), SUBSCRIPTION_LIMITS);

  function broadcastChanges(store: OntologyStore, changes: Change[]): void {
    // A branch follows the latest commit. Share its projection only within this broadcast.
    const views = new Map<string | undefined, EvalContext>();
    function current(branch?: string) {
      if (!views.has(branch)) views.set(branch, ctxFor(store, branch));
      return views.get(branch)!;
    }
    for (const [socket, subs] of sockets) {
      for (const peers of groupSubscriptions(subs.values(), sub => sub.requestKey).values()) {
        const sub = peers[0];
        if (sub.store !== store || socket.readyState !== 1) continue;
        const reason = sub.kind === 'links' ? 'Link subscription requires resynchronization' : 'Object subscription requires resynchronization';
        let change: Json | undefined;
        try {
          if (sub.kind === 'links') {
            const updates = sub.changes(changes, current(sub.branch));
            if (updates.length) change = { type: 'updates', updates };
          } else {
            const result = evaluate(store, sub.objectSet, current(sub.branch), 'subscription');
            const next = membership(store, result, sub.fields);
            change = diffObjectMembership(sub.members, next);
            for (const peer of peers) if (peer.kind === 'objects') peer.members = next;
          }
        } catch (error) {
          if (!(error instanceof StoreError) || error.errorName !== 'SUBSCRIPTION_MEMORY_LIMIT_EXCEEDED') {
            socket.close(1013, reason);
            continue;
          }
          // Duplicate listeners share a snapshot, but each has a distinct ID.
          for (const peer of peers) subs.delete(peer.id);
          change = { type: 'subscriptionClosed', cause: { type: 'error', error: error.errorName, args: [] } };
        }
        if (!change) continue;
        for (const { id } of peers) {
          const frames = subscriptionFrames({ ...change, id }, MAX_BODY_BYTES, socket.bufferedAmount);
          if (frames === undefined) {
            socket.close(1013, reason);
            break;
          }
          for (const frame of frames) socket.send(frame);
        }
      }
    }
  }

  const unsubscribeStore = [...stores.values()].map(store => store.onChange(changes => notifyChanges(store, changes)));

  server.on('upgrade', (request, socket, head) => {
    const url = subscriptionUrl(new URL(request.url ?? '/', `http://${LOOPBACK}:${port}`));
    const match = /^\/api\/v2\/ontologySubscriptions\/ontologies\/([^/]+)\/(streamSubscriptions|linkTypeSubscriptions)$/.exec(url.pathname);
    const protocols = String(request.headers['sec-websocket-protocol'] ?? '').split(',').map((item) => item.trim());
    const presented = bearer(request) ?? protocols.find((item) => item.startsWith('Bearer-'))?.slice('Bearer-'.length);
    let store: OntologyStore | undefined;
    try { store = match ? resolveStore(decodeURIComponent(match[1])) : undefined; } catch { store = undefined; }
    const reject = (code: number, reason: string) => {
      log({ method: 'WS', path: url.pathname, status: code });
      socket.end(`HTTP/1.1 ${code} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    if (!hostAllowed(request, port)) return reject(421, 'Misdirected Request');
    // Browsers send Origin on every WebSocket handshake and CORS does not apply
    // to it, so the allowlist is enforced here directly.
    const origin = request.headers.origin;
    if (origin !== undefined && !isAllowedOrigin(origin)) return reject(403, 'Forbidden');
    if (!tokenMatches(expected, presented)) return reject(401, 'Unauthorized');
    if (!store) return reject(404, 'Not Found');
    const scope = url.searchParams.get('scenarioRid');
    const urlBranch = url.searchParams.get('branch');
    if (url.searchParams.getAll('scenarioRid').length > 1 || scope === ''
        || url.searchParams.getAll('branch').length > 1 || urlBranch === '') return reject(400, 'Invalid Scenario Subscription');
    if (scope) {
      try { scenarios.get(scope, store); } catch { return reject(404, 'Scenario Not Found'); }
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      log({ method: 'WS', path: url.pathname, status: 101 });
      let subs = new Map<string, Subscription>();
      const linkStream = match?.[2] === 'linkTypeSubscriptions';
      sockets.set(ws, subs);
      ws.on('close', () => sockets.delete(ws));
      ws.on('message', (data) => {
        let message: Json;
        try { message = JSON.parse(String(data)); } catch { ws.close(1003, 'invalid json'); return; }
        if (!Array.isArray(message?.requests)) return;
        // Match repeated definitions one-for-one in previous request order.
        const existing = groupSubscriptions([...subs.values()].reverse(), sub => sub.requestKey);
        const next = new Map<string, Subscription>();
        // Reuse one membership snapshot (or stateful link watcher) within
        // this socket. The SDK still routes notifications by listener ID.
        const watches = new Map<string, Subscription>();
        function register(key: string, open: (prior?: Subscription) => Subscription) {
          const retained = existing.get(key)?.pop();
          const watch = watches.get(key) ?? open(retained);
          watches.set(key, watch);
          const id = retained?.id ?? (next.has(watch.id) ? randomUUID() : watch.id);
          next.set(id, id === watch.id ? watch : { ...watch, id });
          return { type: 'success', id };
        }
        const responses = message.requests.map((item: Json) => {
          try {
            const hasSelector = Object.hasOwn(item, 'scenarioRid');
            const selector = hasSelector ? item.scenarioRid : scope;
            if ((hasSelector && (typeof selector !== 'string' || !selector)) || (scope && selector !== scope)) {
              throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidScenarioSubscription');
            }
            const scenario = selector ? scenarios.get(selector, store) : undefined;
            const selected = Object.hasOwn(item, 'branch') ? item.branch : urlBranch ?? undefined;
            if ((selected !== undefined && (typeof selected !== 'string' || !selected))
                || (urlBranch !== null && selected !== urlBranch)) {
              throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidScenarioSubscription');
            }
            if (scenario) checkScenarioBranch(scenario, selected);
            const branch = scenario ? undefined : selected;
            const scopedStore = scenario?.store ?? store!;
            if (linkStream) {
              if (!Array.isArray(item.linkTypes) || item.linkTypes.some(name => typeof name !== 'string')) {
                throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidLinkSubscription');
              }
              const requestKey = subscriptionKey([selector, selected, item.selectedObjects, [...new Set(item.linkTypes)].sort()]);
              return register(requestKey, prior => prior ?? ({
                ...createLinkSubscription(randomUUID(), scopedStore, viewOf(scopedStore).model, item, ctxFor(scopedStore, branch), SUBSCRIPTION_LIMITS),
                requestKey, branch,
              }));
            }
            const fields = subscriptionFields(item);
            const requestKey = subscriptionKey([
              selector ?? null, selected, item.objectSet, fields, item.objectLoadingResponseOptions?.includePropertySecurities === true,
            ]);
            return register(requestKey, prior => {
              // Recheck access for retained sets on every SDK request.
              const result = evaluate(scopedStore, item.objectSet, ctxFor(scopedStore, branch), 'subscription');
              return prior ?? {
                kind: 'objects', id: randomUUID(), requestKey, branch, store: scopedStore, objectSet: item.objectSet,
                fields, members: membership(scopedStore, result, fields),
              };
            });
          } catch (error) {
            return subscriptionError(error instanceof StoreError ? error : 'InvalidSubscription', linkStream ? undefined : item);
          }
        });
        const previous = subs;
        subs = next;
        sockets.set(ws, next);
        ws.send(JSON.stringify({ type: 'subscribeResponses', id: message.id, responses }));
        const activeRequests = new Set([...next.values()].map(sub => sub.requestKey));
        for (const sub of previous.values()) {
          // Identical requests have no client-provided identity. The acknowledgement
          // accounts for duplicate slots; closing a remapped ID would confuse OSDK.
          if (!activeRequests.has(sub.requestKey)) ws.send(JSON.stringify({
            type: 'subscriptionClosed', id: sub.id, cause: { type: 'reason', reason: 'USER_CLOSED' },
          }));
        }
      });
    });
  });

  server.listen(options.port ?? 0, LOOPBACK);
  await once(server, 'listening');
  let cleaningMedia: Promise<void> | undefined;
  const cleanMedia = () => {
    if (media && !cleaningMedia) {
      cleaningMedia = media.sweep().catch(() => log({ level: 'error', message: 'OSDK media cleanup failed' }))
        .finally(() => { cleaningMedia = undefined; });
    }
  };
  cleanMedia();
  const attachmentSweep = setInterval(() => {
    cleanMedia();
    try { sweepAttachments(); }
    catch { log({ level: 'error', message: 'OSDK attachment cleanup failed' }); }
  }, 60_000).unref();
  port = (server.address() as AddressInfo).port;
  let closed: Promise<void> | undefined;
  const close = async () => {
    try {
      draining = true;
      for (const entry of sqlQueries.values()) {
        if (entry.status === 'running') {
          entry.status = 'canceled';
          entry.settled?.resolve();
        }
      }
      await Promise.allSettled([...pendingActions, ...pendingSqlQueries]);
      clearInterval(attachmentSweep);
      await cleaningMedia;
      localFunctionExecutions.close();
      for (const execution of stagedCredentials.values()) execution.active = false;
      stagedCredentials.clear();
      for (const transaction of activeTransactions) transaction.close();
      activeTransactions.clear();
      for (const unsubscribe of unsubscribeStore) unsubscribe();
      for (const ws of sockets.keys()) ws.terminate();
      wss.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      for (const store of stores.values()) if (store.dir) store.snapshot();
    } finally {
      scenarios.close();
    }
  };
  return {
    url: `http://${LOOPBACK}:${port}/`,
    port,
    stores,
    ...(snapshotV2Stores ? { snapshotV2Stores } : {}),
    datasets,
    close: () => closed ??= close(),
  };
}
