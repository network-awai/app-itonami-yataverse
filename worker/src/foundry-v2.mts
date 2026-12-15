import { MAX_INTERFACE_SCAN_ROWS, restoreSavedLinks, restoreScenarioLinks } from './foundry-saved-links.mts';
import { actionConflictDescription, actionKeyFor, ActionKeys, type ActionClaim } from '../../src/osdk/action-idempotency.mts';
import { runKeyedAction } from './foundry-keyed-action.mts';
import { actionRequest } from '../../src/osdk/actions.mts';
import { invalidMediaReadToken, mediaReadTokens } from './foundry-media-read-token.mts';
import { encryptCipherText, matchCipherEncryption } from '../../src/osdk/cipher-encryption.mts';
import { CIPHER_TEXT_ROUTE, decryptCipherText } from './foundry-cipher-text.mts';
import { isPublicMediaReference, referencedMediaItem, type PublicMediaReference } from '../../src/osdk/media-references.mts';
import { mediaExpiryIndex } from './foundry-media-expiry.mts';
import { MEDIA_CATALOG_ROUTE, mediaSetWriteRoute, readMediaCatalog, resolveMediaPath } from '../../src/osdk/media-catalog.mts';
import { MEDIA_PROPERTY_UPLOAD_ROUTE } from '../../src/osdk/media-read.mts';
import { MEDIA_UPLOAD_ROUTE, mediaNotFound, mediaReferenceKey, rowMediaReferences, validateStagedMedia, visibleMediaReference, workerMediaUploads } from './foundry-media-uploads.mts';
import { AGENTS_READ_SCOPE, agentDefinitionVersionRoute, readAgentDefinitionVersion } from './foundry-agent-definitions.mts';
import { AGENTS_WRITE_SCOPE, agentSessionMethod, agentSessionRoute, serveAgentSession, registerHostedAgents } from './foundry-agent-sessions.mts';
import {
  asyncQueryNeedsStreaming, executeQueryFunction, hostedOntologyQueryType, hostedQueryEvents, isAsyncQuery, requireQueryParameters,
  type HostedQueryRegistry,
} from '../../src/osdk/async-query.mts';
import {
  type createFunctionExecutions, functionExecutionRoute, parseFunctionResultTimeout, requireFunctionExecutionPreview,
} from '../../src/osdk/function-executions.mts';
import {
  functionValueTypeRoute, ontologyValueTypes, parseFunctionValueTypes, readFunctionValueType, readOntologyValueType, registerFunctionValueTypes,
} from '../../src/osdk/function-value-types.mts';
import { remoteFunctionExecutions } from '../../src/osdk/remote-function-executions.mts';
import { FUNCTIONS_READ_SCOPE, functionsQueryRoute, functionVersionsByRid, parseAsyncFunction, readFunctionsQueryMetadata, requireFunctionsQueryPreview } from '../../src/osdk/functions-query.mts';
import {
  FUNCTION_EVENT_STREAM, FUNCTIONS_EXECUTE_SCOPE, STREAMING_QUERY_ROUTE, functionDataEvent, functionErrorEvent,
  ontologyQueryExecution, parseStreamingQueryRequest, queryNotFound, requireStreamingQueryPreview,
  selectOntologyQueryVersion, selectStreamingQuery, type OntologyQuerySelection,
} from '../../src/osdk/streaming-query.mts';
import { remoteWebsites } from './foundry-websites.mts';
import { createMemoryWebsiteStore, type DevModeState } from '../../src/osdk/widget-dev-mode.mts';
import { widgetDenied } from '../../src/osdk/widget-releases.mts';
import { websiteDenied, websiteMethod } from '../../src/osdk/website-versions.mts';
import { developerRoute, developerScope, isSite, readDeveloperRelease } from '../../src/osdk/developer-releases.mts';
import {
  handleLanguageModelRequest, LANGUAGE_MODELS_EXECUTE_SCOPE, LANGUAGE_MODELS_REQUEST_HEADERS,
  languageModelOperationPath, languageModelPermissionError, languageModelRoute,
} from '../../src/osdk/language-models.mts';
import { readPublishedSdk, sdkLookup } from '../../src/osdk/sdk-packages.mts';
import { conjureLinksMethod, conjureLinksRoute, serveConjureLinks, type ConjureOntology, type ConjureView } from '../../src/osdk/conjure-links.mts';
import { base64url, createLocalJWKSet, jwtVerify } from 'jose';
import { browserAccessIsActive, FOUNDRY_OAUTH_ISSUER } from './foundry-oauth-token.mts';
import { restrictedOperationGrant, usesRestrictedScopes } from './foundry-restricted-apps.mts';
import type { ObjectQueryOperation } from './foundry-aip-studio-object-query.mts';
import { resolveStudioFunction, type FunctionLocator } from './foundry-aip-studio-functions.mts';
import { aipStudioAllowedMethods, aipStudioOperation, aipStudioRoute, aipStudioScope, serveAipStudio } from './foundry-aip-studio.mts';
import { ADMIN_READ_SCOPE } from './foundry-admin-view.mts';
import { CHAT_COMPLETIONS_PATH, EMBEDDINGS_PATH, isLmsPath, LMS_EXECUTE_SCOPE, LMS_PERMISSION_DENIED,
  LMS_REQUEST_HEADERS, serveChatCompletion, serveEmbeddings } from './foundry-chat-completions.mts';
import { prepareTextNeighbors, requestEmbeddings, requestEmbeddingTexts, type QueryEmbedding } from './foundry-text-nearest-neighbors.mts';
import {
  adminUsersGroupsAllowedMethods,
  adminUsersGroupsOperationPath,
  adminUsersGroupsPermissionError,
  adminUsersGroupsRequiredScopes,
  adminUsersGroupsRoute,
  handleAdminUsersGroupsRequest,
} from './foundry-admin-users.mts';
import {
  adminMarkingRoute,
  adminMarkingsAllowedMethods,
  adminMarkingsOperationPath,
  adminMarkingsPermissionError,
  adminMarkingsRequiredScopes,
  handleAdminMarkingsRequest,
} from './foundry-admin-markings.mts';
import {
  adminOrganizationRoute,
  adminOrganizationsAllowedMethods,
  adminOrganizationsOperationPath,
  adminOrganizationsPermissionError,
  adminOrganizationsRequiredScopes,
  handleAdminOrganizationsRequest,
} from './foundry-admin-organizations.mts';
import {
  adminEnrollmentAuthAllowedMethods,
  adminEnrollmentAuthOperationPath,
  adminEnrollmentAuthPermissionError,
  adminEnrollmentAuthRequiredScopes,
  adminEnrollmentAuthRoute,
  handleAdminEnrollmentAuthRequest,
} from './foundry-admin-enrollment-auth.mts';
import { androidListingQuery, androidOntologyCatalogs, androidOntologyByIdentifier, androidOntologyPath, readAndroidOntology } from './foundry-android-module.mts';
import { supportsObjectSet } from '../../src/osdk/object-set-validation.mts';
import { carObjectSetSchema } from '../../src/osdk/car-object-sets.mts';
import { mergeCarLinkEdits, projectCarLinkTables, wireCarLink } from './foundry-car-link-edits.mts';
import { interfaceReadRoute, interfaceRequest, readInterfaceObjects } from '../../src/osdk/interface-reads.mts';
import { objectSetRead, queryObjectSet, readObjectSetJson, readAggregateObjectsRequest, readBulkObjectLinksRequest, readCountObjectsRequest, readObjectSetRequest, readSearchObjectsRequest, resolveObjectSetReferences, supportsReadQuery, usesInterfaceObjectSet, validateSearchFields } from './foundry-object-sets.mts';
import { workerTemporaryObjectSets } from './foundry-temporary-object-sets.mts';
import { MAX_CAR_PAGE_RESULT_BYTES, workerSnapshotPages } from './foundry-snapshot-pages.mts';
import { requirePrivateSnapshotReader, type SnapshotBranchSelection, type SnapshotScenarioSelection } from './foundry-private-snapshots.mts';
import { accessViewRevision, matchingPrivateAccessBranch, requireUnrestrictedSnapshot } from './foundry-private-access-view.mts';
import { SCENARIO_REVISION_FEED_PATH, workerScenarios } from './foundry-scenarios.mts';
import { serveScenarioSubscriptions } from './foundry-scenario-subscriptions.mts';
import { isMainBranch, mainObjectRevisions, mainRevisionName, projectMainEdits, workerMainWriteback } from './foundry-main-writeback.mts';
import { readScenarioListing, scenarioListing } from './foundry-scenario-reads.mts';
import { resolveFoundryCoordinators } from './ayatori-foundry-revisions.mts';
import {
  approvedSnapshot, loadPublicationScope, mainPublicationPin, publicationCoordinator, publicationEnabled,
  publicationScope, publicationUnavailable,
} from './foundry-publication.mts';
import { carScenarioChanges, findCarAction, planCarScenarioAction, stageCarScenarioEdits, validateStagedAttachments } from './foundry-scenario-actions.mts';
import { requireNestedEdit, transactionEdits, transactionNotFound, WorkerStagedTransaction, type WorkerStagedAction } from './foundry-staged-actions.mts';
import { isScenarioRid, parseScenarioCreate, scenarioNotFound, scenarioQueryParameters } from '../../src/osdk/scenario-wire.mts';
import { catalogSqlTableProviders, workerSqlTableProviders } from './foundry-sql-table-providers.mts';
import { isDurableSavedSqlId, workerSavedSql } from './foundry-saved-sql-results.mts';
import { isAsyncSavedSqlId, savedSqlCoordinator, sqlExecutionUnavailable } from './foundry-saved-sql-execution.mts';
import { foundryDatasetTables } from './foundry-dataset-sql.mts';
import { datasetFilesRoute, fileContentPermissionParameters, readFoundryDatasetFiles } from './foundry-dataset-files.mts';
import {
  DATASETS_READ_SCOPE, DATASET_SCHEMA_BATCH_BODY_LIMIT, DATASET_SCHEMA_BATCH_PATH, FOUNDRY_DATASETS,
  type DatasetResolver,
  datasetHistoryPermissionParameters, datasetReadRoute, datasetTransactionRoute, decodeSegment,
  readFoundryDataset, readFoundryDatasetSchemaBatch, readFoundryDatasetTransactions,
} from './foundry-dataset-reads.mts';
import { DATASETS_WRITE_SCOPE, datasetCloseRoute, datasetTransactionWriter, datasetUploadRoute } from './foundry-dataset-transactions.mts';
import { datasetTransactionCars } from './foundry-dataset-cars.mts';
import { datasetPutSchemaRoute, datasetSchemaRegistry, type DatasetSchemaRegistry } from './foundry-dataset-schemas.mts';
import { handleFoundryDatasetViews } from './foundry-dataset-views.mts';
import { handleFoundryDatasetOps } from './foundry-dataset-ops.mts';
import {
  allowedDatasetOpsMethods, datasetOpsPermissionErrorName, datasetOpsPermissionParameters,
  datasetOpsRequiredScopes, matchDatasetOpsRoute,
} from '../../src/foundry-dataset-ops.mts';
import {
  allowedDatasetViewMethods, isDatasetViewWriteRoute, matchDatasetViewRoute,
} from '../../src/foundry-dataset-views.mts';
import { fileDatasetSource } from './foundry-dataset-file-table.mts';
import { datasetSqlReferences, isDatasetBranch } from '../../src/foundry-dataset-reference.mts';
import type { SavedSqlExecutionOutcome, SavedSqlScope } from '../../src/osdk/saved-sql-execution-state.mts';
import { isTemporaryObjectSetRid, TEMPORARY_OBJECT_SET_RID_PREFIX, validateTemporaryObjectSetQuery } from '../../src/osdk/temporary-object-set.mts';
import { pageRequestKey, projectSnapshotRows, readSnapshotPage, staleSnapshot, wantsSnapshotPage } from '../../src/osdk/object-set-snapshot.mts';
import { admitWriteBytes, admitWriteRequest } from './write-limits.mts';
import { readSnapshotObjectSet, snapshotLinkCatalog, snapshotModel } from './foundry-snapshot-object-sets.mts';
import { ATTACHMENT_PROPERTY_ROUTE, ATTACHMENT_ROUTE, attachmentUploadRoute, attachmentMetadata, hasAttachmentReference, canUseAttachment, readAttachmentByRid, readAttachmentProperty } from './foundry-attachments.mts';
import { isPrivateAttachmentRid, workerPrivateAttachments } from './foundry-private-attachments.mts';
import { isAttachmentRid, rowAttachmentRids } from '../../src/osdk/attachment-values.mts';
import { FOUNDRY_MEDIA_SETS, MEDIA_ITEM_ROUTE, MEDIA_PROPERTY_ROUTE, MEDIA_SET_READ_SCOPE, mediaItemResponse, mediaPathSegments, readMediaProperty, requireMediaItem } from './foundry-media.mts';
import { MEDIA_TRANSFORM_SCOPE, mediaTransformRoute, serveMediaThumbnail, serveMediaTransform } from './foundry-media-transforms.mts';
import { matchSeriesRoute, readTimeSeries } from '../../src/osdk/time-series-reads.mts';
import { OntologyStore, pkKey, StoreError, type PrimaryKey } from '../../src/osdk/store.mts';
import { applyOverlayToTables, buildOntologySnapshot, findOntologyBranch } from '../../src/ontology.mts';
import { sqlTableFromObjectRows } from '../../src/osdk/sql-object-set-tables.mts';
import { interfaceMetadata, runtimeInterfaceMetadata, requireInterface, requireInterfaceLink } from '../../src/osdk/interface-sets.mts';
import { actionMetadataQuery, actionMetadataRoute, readActionMetadata } from '../../src/osdk/action-metadata.mts';
import {
  queryTypeBatchRequest, queryTypeCatalogRoute, queryTypeEntries, queryTypeLookup, queryTypeMetadataEntries, readQueryTypeCatalog, validateQueryTypeCatalogQuery,
} from '../../src/osdk/ontology-query-catalog.mts';
import { loadBulkObjectLinks, loadObjectLinksPage, loadObjectsPage, objectListingQuery, selection } from '../../src/osdk/object-set-reads.mts';
import { metadataOptions, metadataSelection, objectBatchRoute, objectMetadataBatch, outgoingLinkBatch, ontologyFullMetadata, selectedQueryMetadata, type MetadataSelection } from '../../src/osdk/ontology-metadata.mts';
import { fullMetadata, linkTypeSide, objectNotFoundParameters, objectTypeRid, objectTypeV2, ontologyV2, wireObject } from '../../src/osdk/object-wire.mts';
import { aggregate, evaluateObjectSet, findLink, linksFrom, objectRid, order, page, parseObjectRid, type EvalContext } from '../../src/osdk/query.mts';
import { HISTORY_ROUTE, readEditHistory } from '../../src/osdk/edit-history.mts';
import { historyWrite, workerHistory } from './foundry-edit-history.mts';
import { editsResponse } from '../../src/osdk/actions.mts';
import { CORS_ALLOW_METHODS, isAllowedOrigin } from '../../src/osdk/cors.mts';
import { countSnapshotQuads, forecastAwaiVmQuery, getAwaiVmUiPolicy, importCarAction, listAwaiPublicResources, ontologySnapshot, parentSnapshotLink, snapshotTypeMetadata } from '../../ontology/yataverse.mts';

import uiPolicy from '../../ontology/awai-vm-ui.json' with { type: 'json' };
import { forecastAwaiVm } from '../../src/awai-vm-forecast.mts';
import { executeSql, executeOntologySqlFunction, defineOntologySqlFunction, ontologySqlFunctionMetadata, ontologySqlSchemaTables, withOntologySqlTables, parseSql, sqlJsonRows, SqlError } from '../../src/ontology-sql.mts';
import {
  savedSqlCanceledResultsError, savedSqlFailedResultsError, savedSqlFormat, savedSqlRunningResultsError,
  savedSqlStatusBody, SAVED_SQL_READ_SCOPE, serializeSavedSql, validateSavedSqlFallbackBranches,
  validateSavedSqlFormat, validateSavedSqlQueryParams,
} from '../../src/foundry-saved-sql.mts';
import { foundrySqlContentType } from '../../src/foundry-sql-media.mts';
import {
  executeFoundryOntologySql, ONTOLOGY_SQL_BODY_LIMIT, ONTOLOGY_SQL_CONTENT_TYPE,
  ONTOLOGY_SQL_EXECUTE_SCOPE, parseOntologySqlRequest, requireOntologySqlPreview,
} from '../../src/foundry-ontology-sql.mts';

export const FOUNDRY_ONTOLOGIES = '/api/v2/ontologies';
export const FOUNDRY_SUBSCRIPTIONS = '/api/v2/ontologySubscriptions';
const workerDevModeMemoryStore = createMemoryWebsiteStore<DevModeState>();
export const FOUNDRY_SQL_QUERIES = '/api/v2/sqlQueries';
const MAIN_PUBLICATION = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/publications\/main$/;
const directObjectReads = {
  search: { operation: 'searchObjects', read: readSearchObjectsRequest },
  count: { operation: 'countObjects', read: readCountObjectsRequest },
  aggregate: { operation: 'aggregateObjects', read: readAggregateObjectsRequest },
  loadLinks: { operation: 'loadLinksByType', read: readBulkObjectLinksRequest },
} as const;
const MAX_CACHED_SQL_QUERIES = 64;
const WORKER_FOUNDRY_SQL_LIMITS = Object.freeze({
  maxQueryBytes: 32 * 1024,
  maxScanRows: 50_000,
  maxResultRows: 10_000,
  maxOutputBytes: 4 * 1024 * 1024,
});
const sqlQueryCache = new Map();

function storeSqlQueryResult(entry) {
  while (sqlQueryCache.size >= MAX_CACHED_SQL_QUERIES) {
    const oldest = sqlQueryCache.keys().next().value;
    if (oldest === undefined) break;
    sqlQueryCache.delete(oldest);
  }
  sqlQueryCache.set(entry.queryId, entry);
}
const issuer = 'https://auth.awai.network';
const audience = 'https://yataverse.com';
const readScope = 'api:ontologies-read';
const elevatedBrowserScopes = new Set([
  `${readScope} ${ONTOLOGY_SQL_EXECUTE_SCOPE}`,
  `${readScope} ${ADMIN_READ_SCOPE}`,
  `${readScope} ${ONTOLOGY_SQL_EXECUTE_SCOPE} ${ADMIN_READ_SCOPE}`,
]);
const restrictedBrowserScopes = new Set([
  'api:use-ontologies-read', 'api:use-admin-read', 'api:use-datasets-read', 'api:use-sql-queries-execute',
]);
const writeScope = 'api:ontologies-write';
const maxActionCarBytes = 1024 * 1024;
const maxCarBase64 = 4 * Math.ceil(maxActionCarBytes / 3);
const algorithms = ['ES256', 'RS256', 'EdDSA'];
const browserHeaders = ['accept', 'authorization', 'content-type', 'fetch-user-agent', 'x-osdk-request-context'];

function reply(body, status = 200, headers = {}) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('cache-control', 'no-store');
  return Response.json(body, { status, headers: responseHeaders });
}

function error(status, errorCode, errorName, headers, parameters = {}) {
  return reply({ errorCode, errorName, errorDescription: actionConflictDescription(errorName),
    errorInstanceId: crypto.randomUUID(), parameters }, status, headers);
}

function configuredOntology(env) {
  const rid = env.FOUNDRY_ONTOLOGY_RID;
  if (!/^ri\.ontology\.main\.ontology\.[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(rid ?? '')) {
    throw new Error('Invalid ontology RID');
  }
  return { rid, apiName: 'yataverse', displayName: 'Yataverse', description: 'Yataverse ontology' };
}

export function configuredKeys(env) {
  const jwks = JSON.parse(env.FOUNDRY_OAUTH_JWKS ?? 'null');
  if (!Array.isArray(jwks?.keys) || !jwks.keys.length
      || jwks.keys.some(key => !key || !['RSA', 'EC', 'OKP'].includes(key.kty) || 'd' in key)) {
    throw new Error('Expected public OAuth signing keys');
  }
  return createLocalJWKSet(jwks);
}

export async function handleFoundryOntologies(request, url, env, readCapped, loadSnapshot, importCar, fetchImpl, openStore, now,
  stagedActions: readonly WorkerStagedAction[] = [],
  hostedQueries?: HostedQueryRegistry,
  executions?: ReturnType<typeof createFunctionExecutions>,
  executionContext?: { waitUntil(task: Promise<void>): void },
  hostedAgents?: ReturnType<typeof registerHostedAgents>,
) {
  const coordinators = resolveFoundryCoordinators(env, { now, fetchImpl, openStore });
  if (coordinators.mode !== 'legacy-do') {
    env = {
      ...env,
      FOUNDRY_SCENARIO_REVISIONS: coordinators.scenarioRevisions,
      FOUNDRY_DATASET_REVISIONS: coordinators.datasetRevisions,
    };
  }
  const origin = request.headers.get('origin');
  const headers = new Headers({ vary: 'Origin', 'cache-control': 'no-store' });
  const mediaRead = MEDIA_PROPERTY_ROUTE.test(url.pathname) || MEDIA_ITEM_ROUTE.test(url.pathname);
  const mediaCapability = MEDIA_ITEM_ROUTE.test(url.pathname) || Boolean(mediaTransformRoute(url.pathname));
  if (origin !== null) {
    // Explicit allowlist: the configured https production origin, plus the
    // loopback and Tauri WebView origins of local React UIs (src/osdk/cors.mts).
    const configured = URL.parse(env.FOUNDRY_BROWSER_ORIGIN ?? '');
    const configuredMatch = configured?.protocol === 'https:' && configured.origin === env.FOUNDRY_BROWSER_ORIGIN && origin === configured.origin;
    if (!configuredMatch && !isAllowedOrigin(origin)) {
      return error(403, 'PERMISSION_DENIED', 'BrowserOriginNotAllowed', headers);
    }
    // Browser pages stay read-only on the public Worker (AWAI-4238); Actions
    // from a React UI go to the loopback server, which allows them.
    if (/\/actions\/[^/]+\/apply(?:Async|(?:Batch)?(?:WithOverrides)?)$/.test(url.pathname)) {
      return error(403, 'PERMISSION_DENIED', 'BrowserActionNotAllowed', headers);
    }
    if (mediaSetWriteRoute(url.pathname) || url.pathname === MEDIA_UPLOAD_ROUTE || MEDIA_PROPERTY_UPLOAD_ROUTE.test(url.pathname)) {
      return error(403, 'PERMISSION_DENIED', 'BrowserMediaUploadNotAllowed', headers);
    }
    if (attachmentUploadRoute(url.pathname) && (request.method === 'POST' ||
        (request.method === 'OPTIONS' && request.headers.get('access-control-request-method') === 'POST'))) {
      return error(403, 'PERMISSION_DENIED', 'BrowserAttachmentUploadNotAllowed', headers);
    }
    if (request.method === 'PUT' && MAIN_PUBLICATION.test(url.pathname)) {
      return error(403, 'PERMISSION_DENIED', 'BrowserPublicationNotAllowed', headers);
    }
    const method = request.method === 'OPTIONS' ? request.headers.get('access-control-request-method') : request.method;
    const files = datasetFilesRoute.exec(url.pathname);
    const branchMatch = datasetReadRoute.exec(url.pathname);
    const viewMatch = matchDatasetViewRoute(url.pathname);
    if ((method === 'POST' && (url.pathname === FOUNDRY_DATASETS
          || (viewMatch && isDatasetViewWriteRoute(viewMatch) && allowedDatasetViewMethods(viewMatch).includes('POST'))
          || (branchMatch?.[2] === 'branches' && !branchMatch[3])
          || datasetTransactionRoute(url.pathname)?.kind === 'dataset'
          || datasetCloseRoute.test(url.pathname) || datasetUploadRoute.test(url.pathname)))
        || (method === 'DELETE' && ((files?.[2] && !files[3]) || (branchMatch?.[2] === 'branches' && Boolean(branchMatch[3]))))
        || (method === 'PUT' && (datasetPutSchemaRoute.test(url.pathname)
          || (viewMatch && isDatasetViewWriteRoute(viewMatch) && allowedDatasetViewMethods(viewMatch).includes('PUT'))))) {
      return error(403, 'PERMISSION_DENIED', 'BrowserDatasetWriteNotAllowed', headers);
    }
    headers.set('access-control-allow-origin', origin);
    if (mediaRead) headers.set('access-control-expose-headers', 'Accept-Ranges, Content-Range');
  }
  if (request.method === 'OPTIONS') {
    headers.set('vary', 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers');
    const requested = request.headers.get('access-control-request-method');
    const names = (request.headers.get('access-control-request-headers') ?? '')
      .split(',').map(name => name.trim().toLowerCase()).filter(Boolean);
    const lms = isLmsPath(url.pathname);
    const languageModel = languageModelRoute(url.pathname);
    const allowedHeaders = [...browserHeaders, ...(mediaRead ? ['range'] : []), ...(mediaCapability ? ['readtoken', 'token'] : []),
      ...(lms ? LMS_REQUEST_HEADERS : []), ...(languageModel ? LANGUAGE_MODELS_REQUEST_HEADERS : [])];
    const conjure = conjureLinksRoute(url.pathname);
    const developer = developerRoute(url.pathname, requested ?? 'GET');
    const adminUsersGroups = adminUsersGroupsRoute(url.pathname);
    const adminMarking = adminMarkingRoute(url.pathname);
    const adminOrganization = adminOrganizationRoute(url.pathname);
    const adminEnrollmentAuth = adminEnrollmentAuthRoute(url.pathname);
    const studio = aipStudioRoute(url.pathname, requested ?? 'GET');
    const methods = developer ? websiteMethod(developer.kind) : (lms || languageModel) ? 'POST'
      : studio ? aipStudioAllowedMethods(studio).join(', ')
      : adminUsersGroups ? adminUsersGroupsAllowedMethods(adminUsersGroups).join(', ')
      : adminMarking ? adminMarkingsAllowedMethods(adminMarking).join(', ')
      : adminOrganization ? adminOrganizationsAllowedMethods(adminOrganization).join(', ')
      : adminEnrollmentAuth ? adminEnrollmentAuthAllowedMethods(adminEnrollmentAuth).join(', ')
      : sdkLookup(url.pathname) ? 'GET'
      : conjure ? conjureLinksMethod(conjure) : CORS_ALLOW_METHODS;
    if (origin === null || !methods.split(', ').includes(requested) || names.some(name => !allowedHeaders.includes(name))) {
      return error(403, 'PERMISSION_DENIED', 'BrowserPreflightNotAllowed', headers);
    }
    headers.set('access-control-allow-methods', methods);
    headers.set('access-control-allow-headers', allowedHeaders.join(', '));
    headers.set('access-control-max-age', '600');
    return new Response(null, { status: 204, headers });
  }
  const response = await serveFoundryOntologies(request, url, env, readCapped, loadSnapshot, importCar, fetchImpl, openStore, now, stagedActions, hostedQueries, undefined, executions, executionContext, hostedAgents);
  if (response.status === 101) return response;
  const responseHeaders = new Headers(response.headers);
  for (const [key, value] of headers) {
    if (key === 'vary' && responseHeaders.has(key)) {
      if (responseHeaders.get(key)?.trim() !== '*') responseHeaders.append(key, value);
    } else responseHeaders.set(key, value);
  }
  return new Response(response.body, { status: response.status, headers: responseHeaders });
}

type StagedScope = Omit<Awaited<ReturnType<typeof publishedCarScope>>, 'revision'> & {
  revision: [string, string | undefined, number];
  observe(context: EvalContext): EvalContext;
  observeObject(type: string, key: PrimaryKey): void;
};

type StagedRead = {
  id: string;
  read: () => Promise<StagedScope>;
};

async function serveFoundryOntologies(request, url, env, readCapped, readSnapshot, importCar, fetchImpl, openStore, now,
  stagedActions: readonly WorkerStagedAction[], hostedQueries?: HostedQueryRegistry, staged?: StagedRead,
  executions?: ReturnType<typeof createFunctionExecutions>, executionContext?: { waitUntil(task: Promise<void>): void },
  hostedAgents?: ReturnType<typeof registerHostedAgents>,
) {
  const adminUser = adminUsersGroupsRoute(url.pathname);
  const adminMarking = adminMarkingRoute(url.pathname);
  const adminOrganization = adminOrganizationRoute(url.pathname);
  const adminEnrollmentAuth = adminEnrollmentAuthRoute(url.pathname);
  const adminRoute = adminUser || adminMarking || adminOrganization || adminEnrollmentAuth;
  const lms = isLmsPath(url.pathname);
  const languageModel = languageModelRoute(url.pathname);
  const managedMedia = mediaSetWriteRoute(url.pathname);
  const clearingMedia = managedMedia?.[2] === 'items/clearAtPath';
  const registeringMedia = managedMedia?.[2] === 'items/register';
  const managedUpload = ((managedMedia?.[2] === 'items' || registeringMedia) && request.method === 'POST')
    || (clearingMedia && request.method === 'DELETE');
  if (!lms && !languageModel && !adminRoute && !staged && ((!managedUpload && url.searchParams.has('transactionId')) || /^\/api\/v2\/ontologies\/[^/]+\/transactions(?:\/|$)/.test(url.pathname))) {
    return error(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
  }
  const streamingQuery = STREAMING_QUERY_ROUTE.exec(url.pathname);
  const functionRoute = functionsQueryRoute(url.pathname, request.method);
  const functionExecution = functionExecutionRoute(url.pathname);
  const valueType = functionValueTypeRoute(url.pathname);
  const agentVersion = agentDefinitionVersionRoute(url.pathname);
  const agentSession = agentSessionRoute(url.pathname);
  const studio = aipStudioRoute(url.pathname, request.method);
  const agentWrite = agentSession && agentSessionMethod(agentSession) === 'POST';
  const stream = /^\/api\/v2\/ontologySubscriptions\/ontologies\/([a-zA-Z0-9_.-]+)\/(streamSubscriptions|linkTypeSubscriptions)$/.exec(url.pathname);
  const publicationRoute = MAIN_PUBLICATION.exec(url.pathname);
  const conjure = conjureLinksRoute(url.pathname);
  const sdk = sdkLookup(url.pathname);
  const developer = developerRoute(url.pathname, request.method);
  const datasetCreateRoot = url.pathname === FOUNDRY_DATASETS;
  const datasetViews = matchDatasetViewRoute(url.pathname);
  const datasetOps = matchDatasetOpsRoute(url.pathname);
  const datasetViewWrite = datasetViews && isDatasetViewWriteRoute(datasetViews) ? datasetViews : undefined;
  const datasetSchemaBatch = url.pathname === DATASET_SCHEMA_BATCH_PATH;
  const datasetSchemaPut = datasetPutSchemaRoute.exec(url.pathname);
  const datasetTransactions = datasetTransactionRoute(url.pathname);
  const datasetFiles = datasetFilesRoute.exec(url.pathname);
  const datasetClose = datasetCloseRoute.exec(url.pathname);
  const datasetUpload = datasetUploadRoute.exec(url.pathname);
  const datasetDelete = request.method === 'DELETE' && datasetFiles?.[2] && !datasetFiles[3] ? datasetFiles : undefined;
  const datasetCreate = request.method === 'POST' && datasetTransactions?.kind === 'dataset' ? datasetTransactions : undefined;
  const datasetMatch = datasetCreateRoot || datasetViews || datasetOps || datasetSchemaBatch || datasetTransactions || datasetFiles ? undefined : datasetReadRoute.exec(url.pathname);
  const datasetRead = datasetMatch && (!datasetMatch[3] || datasetMatch[2] === 'branches') ? datasetMatch : undefined;
  const datasetBranchCreate = request.method === 'POST' && datasetRead?.[2] === 'branches' && !datasetRead[3] ? datasetRead : undefined;
  const datasetBranchDelete = request.method === 'DELETE' && datasetRead?.[2] === 'branches' && Boolean(datasetRead[3]) ? datasetRead : undefined;
  const datasetWriting = Boolean(datasetCreateRoot || datasetViewWrite || datasetBranchCreate || datasetBranchDelete || datasetCreate || datasetClose || datasetUpload || datasetDelete || datasetSchemaPut);
  const datasetRoute = Boolean(datasetCreateRoot || datasetViews || datasetOps || datasetRead || datasetFiles || datasetTransactions || datasetSchemaBatch || datasetClose || datasetUpload || datasetSchemaPut);
  const sqlExecute = url.pathname === `${FOUNDRY_SQL_QUERIES}/execute`;
  const sqlStatus = /^\/api\/v2\/sqlQueries\/([a-zA-Z0-9_-]+)\/getStatus$/.exec(url.pathname);
  const sqlResults = /^\/api\/v2\/sqlQueries\/([a-zA-Z0-9_-]+)\/getResults$/.exec(url.pathname);
  const sqlCancel = /^\/api\/v2\/sqlQueries\/([a-zA-Z0-9_-]+)\/cancel$/.exec(url.pathname);
  const sqlExecuteOntology = url.pathname === `${FOUNDRY_SQL_QUERIES}/executeOntology`;
  const isSqlRoute = sqlExecute || sqlExecuteOntology || Boolean(sqlStatus) || Boolean(sqlResults) || Boolean(sqlCancel);

  const scenarioRid = url.searchParams.get('scenarioRid');
  const scenarioPath = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/scenarios\/(?:create|([^/]+)\/(.+))$/.exec(url.pathname);
  const scenarioList = scenarioPath?.[3] && scenarioListing(scenarioPath[3]);
  const scenarioRoute = scenarioPath && (scenarioList || !scenarioPath[3] || scenarioPath[3] === 'rebase')
    ? scenarioPath : undefined;
  const createScenario = scenarioRoute && scenarioRoute[2] === undefined;
  const rebaseScenario = scenarioRoute?.[3] === 'rebase';
  const scenarioWrite = createScenario || rebaseScenario;
  const androidOntology = androidOntologyPath(url.pathname);
  const detail = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)$/.exec(url.pathname);
  const objects = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/OntologySnapshot(?:\/([a-z0-9]+))?$/.exec(url.pathname);
  const attachmentUpload = attachmentUploadRoute(url.pathname);
  const attachment = !attachmentUpload && ATTACHMENT_ROUTE.exec(url.pathname);
  const attachmentProperty = ATTACHMENT_PROPERTY_ROUTE.exec(url.pathname);
  const mediaProperty = MEDIA_PROPERTY_ROUTE.exec(url.pathname);
  const historyRoute = HISTORY_ROUTE.exec(url.pathname);
  const cipherEncryption = matchCipherEncryption(url.pathname);
  const cipherText = cipherEncryption ?? CIPHER_TEXT_ROUTE.exec(url.pathname);
  const mediaCatalog = MEDIA_CATALOG_ROUTE.exec(url.pathname);
  const mediaItem = mediaCatalog || clearingMedia || registeringMedia ? null : MEDIA_ITEM_ROUTE.exec(url.pathname);
  const propertyUpload = MEDIA_PROPERTY_UPLOAD_ROUTE.exec(url.pathname);
  const mediaUpload = !!managedMedia || !!propertyUpload || url.pathname === MEDIA_UPLOAD_ROUTE;
  const mediaTransform = mediaTransformRoute(url.pathname);
  const startTransform = mediaTransform && mediaTransform.jobId === undefined;
  const timeSeries = matchSeriesRoute(url.pathname);
  const streamTimeSeries = timeSeries && ['streamPoints', 'streamValues', 'loadEntries'].includes(timeSeries[5]);
  const links = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/OntologySnapshot\/([a-z0-9]+)\/links\/parentSnapshot$/.exec(url.pathname);
  const interfaceRead = interfaceReadRoute(url.pathname);
  const objectRead = request.method === 'POST'
    && /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/([^/]+)\/(search|aggregate|count|loadLinks)$/.exec(url.pathname);
  const objectSearch = objectRead?.[3] === 'search';
  const objectLinks = objectRead?.[3] === 'loadLinks';
  const carObject = !objectRead && !androidOntology && !objects && !links
    && /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objects\/([^/]+)(?:\/([^/]+)(?:\/links\/([^/]+)(?:\/([^/]+))?)?)?$/.exec(url.pathname);
  const action = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/actions\/([a-zA-Z0-9_.-]+)\/(apply(?:Async|(?:Batch)?(?:WithOverrides)?))$/.exec(url.pathname);
  const scenarioAction = action && scenarioRid !== null && action[2] !== importCarAction.apiName;
  const mainAction = action && scenarioRid === null && action[2] !== importCarAction.apiName && env.FOUNDRY_MAIN_WRITER_CLIENT_ID;
  const actionType = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/(actionTypes|actionTypesFullMetadata)(?:\/([a-zA-Z0-9_.-]+)(?:\/([a-zA-Z0-9_.-]+))?)?$/.exec(url.pathname);
  const actionMetadata = actionType && actionMetadataRoute(actionType.slice(2).filter(part => part !== undefined), request.method);
  const query = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/queries\/([a-zA-Z0-9_-]+)\/execute$/.exec(url.pathname);
  const queryType = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/(queryTypes)(?:\/([a-zA-Z0-9_-]+))?$/.exec(url.pathname);
  const queryCatalog = queryType && queryTypeCatalogRoute(queryType.slice(2).filter(part => part !== undefined), request.method);
  const load = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objectSets\/([^/]+)$/.exec(url.pathname);
  const loadOperation = objectRead ? directObjectReads[objectRead[3]].operation
    : load && objectSetRead(['objectSets', load[2]]);
  const createTemporary = load?.[2] === 'createTemporary';
  const getTemporary = load?.[2].startsWith(TEMPORARY_OBJECT_SET_RID_PREFIX);
  const objectSetRoute = loadOperation || createTemporary || getTemporary;
  const ontologyValue = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/valueTypes(?:\/([a-zA-Z0-9_.-]+))?$/.exec(url.pathname);
  const interfaceTypes = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/interfaceTypes(?:\/([a-zA-Z0-9_.-]+)(?:\/(outgoingLinkTypes)(?:\/([a-zA-Z0-9_.-]+))?)?)?$/.exec(url.pathname);
  const metadata = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objectTypes(?:\/([a-zA-Z0-9_.-]+)(?:\/(fullMetadata|outgoingLinkTypes))?)?$/.exec(url.pathname)
    ?? /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/objectTypes\/([a-zA-Z0-9_.-]+)\/(outgoingLinkTypes)\/([a-zA-Z0-9_.-]+)$/.exec(url.pathname);
  const objectBatch = metadata && !metadata[3] && objectBatchRoute(request.method, metadata[2]);
  const objectOutgoing = metadata?.[3] === 'outgoingLinkTypes';
  const fullOntology = /^\/api\/v2\/ontologies\/([a-zA-Z0-9_.-]+)\/(fullMetadata|metadata|outgoingLinkTypes\/getByRidBatch)$/.exec(url.pathname);
  const batchLinks = fullOntology?.[2] === 'outgoingLinkTypes/getByRidBatch';
  const selectiveMetadata = fullOntology?.[2] === 'metadata';
  if (url.pathname !== FOUNDRY_ONTOLOGIES && !lms && !languageModel && !adminRoute && !studio && !conjure && !sdk && !developer && !stream && !publicationRoute && !isSqlRoute && !datasetRoute && !androidOntology && !detail && !objects && !links && !objectSetRoute && !scenarioRoute && !carObject && !attachmentUpload && !attachment && !attachmentProperty && !mediaProperty && !mediaItem && !mediaCatalog && !historyRoute && !cipherText && !mediaUpload && !mediaTransform && !timeSeries && !metadata && !fullOntology && !ontologyValue && !interfaceRead && !interfaceTypes && !query && !queryType && !streamingQuery && !functionRoute && !functionExecution && !valueType && !agentVersion && !agentSession && !action && !actionMetadata) {
    return error(404, 'NOT_FOUND', 'EndpointNotFound');
  }
  const method = historyRoute || cipherEncryption || lms || languageModel || datasetSchemaBatch || selectiveMetadata || batchLinks || objectBatch || sqlExecute || sqlExecuteOntology || sqlCancel || streamTimeSeries || loadOperation || createTemporary || createScenario || rebaseScenario || attachmentUpload || startTransform || query || streamingQuery || functionExecution || action ? 'POST' : 'GET';
  const methods = developer ? [websiteMethod(developer.kind)] : studio ? [...aipStudioAllowedMethods(studio)] : mediaUpload ? [clearingMedia ? 'DELETE' : propertyUpload || managedMedia ? 'POST' : 'PUT'] : publicationRoute ? ['GET', 'PUT']
    : adminUser ? [...adminUsersGroupsAllowedMethods(adminUser)]
    : adminMarking ? [...adminMarkingsAllowedMethods(adminMarking)]
    : adminOrganization ? [...adminOrganizationsAllowedMethods(adminOrganization)]
    : adminEnrollmentAuth ? [...adminEnrollmentAuthAllowedMethods(adminEnrollmentAuth)]
    : datasetCreateRoot ? ['POST']
    : datasetViews ? [...allowedDatasetViewMethods(datasetViews)]
    : datasetOps ? [...allowedDatasetOpsMethods(datasetOps)]
    : datasetRead?.[2] === 'branches' && !datasetRead[3] ? ['GET', 'POST']
    : datasetRead?.[2] === 'branches' && Boolean(datasetRead[3]) ? ['GET', 'DELETE']
    : datasetSchemaPut ? ['PUT']
    : datasetClose || datasetUpload ? ['POST']
    : datasetFiles?.[2] && !datasetFiles[3] ? ['GET', 'DELETE']
    : datasetTransactions?.kind === 'dataset' ? ['GET', 'POST']
    : [interfaceRead?.method ?? functionRoute?.method ?? actionMetadata?.method ?? queryCatalog?.method ?? (conjure ? conjureLinksMethod(conjure) : agentSession ? agentSessionMethod(agentSession) : method)];
  if (!methods.includes(request.method)) {
    return error(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed', { allow: methods.join(', ') });
  }
  let authorization = request.headers.get('authorization') ?? '';
  let protocol;
  if (stream) {
    const offered = (request.headers.get('sec-websocket-protocol') ?? '').split(',').map(value => value.trim());
    const bearerProtocols = offered.filter(value => value.startsWith('Bearer-'));
    protocol = bearerProtocols[0];
    const wsAuthorization = protocol && `Bearer ${protocol.slice('Bearer-'.length)}`;
    if (bearerProtocols.length > 1 || (authorization && wsAuthorization && authorization !== wsAuthorization)) {
      return error(401, 'UNAUTHORIZED', 'Unauthorized', { 'www-authenticate': 'Bearer' });
    }
    authorization ||= wsAuthorization ?? '';
  }
  // Foundry v2 distinguishes a missing header from a rejected credential.
  // Keep the WebSocket handshake and non-v2 protocols on their own contract.
  const credentialError = !stream && url.pathname.startsWith('/api/v2/')
    ? (request.headers.has('authorization') ? 'Default:Unauthorized' : 'MissingCredentials')
    : 'Unauthorized';
  if (authorization.length > 8192 || !/^Bearer [A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}$/i.test(authorization)) {
    return error(401, 'UNAUTHORIZED', credentialError, { 'www-authenticate': 'Bearer' });
  }

  let keys;
  let ontology;
  try {
    keys = configuredKeys(env);
    if (!adminRoute && !lms && !languageModel && !studio && !developer) ontology = configuredOntology(env);
  } catch {
    return error(503, 'UNAVAILABLE', (lms || languageModel) ? 'LanguageModelServiceUnavailable'
      : adminRoute ? 'AdminApiUnavailable' : 'OntologyApiUnavailable');
  }

  let claims;
  try {
    ({ payload: claims } = await jwtVerify(authorization.slice(7), keys, {
      issuer: [issuer, FOUNDRY_OAUTH_ISSUER], audience, algorithms, typ: 'at+jwt',
      requiredClaims: ['exp', 'iat', 'sub'],
    }));
    if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('Missing subject');
    if (claims.iss === FOUNDRY_OAUTH_ISSUER) {
      if (claims.client_mode === 'restricted') {
        const operations = typeof claims.scope === 'string' ? claims.scope.split(' ') : [];
        if (typeof claims.sid !== 'string' || !operations.length || new Set(operations).size !== operations.length
            || operations.some(scope => !restrictedBrowserScopes.has(scope))) throw new Error('Invalid restricted browser scope');
      } else if (claims.client_mode !== undefined || (claims.scope !== readScope
          && (typeof claims.scope !== 'string' || !elevatedBrowserScopes.has(claims.scope) || typeof claims.sid !== 'string'))) {
        throw new Error('Invalid browser scope');
      }
    }
  } catch {
    return error(401, 'UNAUTHORIZED', credentialError, { 'www-authenticate': 'Bearer error="invalid_token"' });
  }
  // Multipass JWTs issued before grant tracking have their original short expiry.
  const verifyActivity = claims.iss === FOUNDRY_OAUTH_ISSUER && claims.sid !== undefined
    ? () => browserAccessIsActive(authorization.slice(7), fetchImpl) : undefined;
  if (verifyActivity) {
    try {
      if (!await verifyActivity()) return error(401, 'UNAUTHORIZED', credentialError, { 'www-authenticate': 'Bearer error="invalid_token"' });
    } catch {
      return error(503, 'UNAVAILABLE', 'OntologyApiUnavailable');
    }
  }
  const scopes = typeof claims.scope === 'string' ? claims.scope.split(' ') : [];
  const executingFunction = functionRoute?.kind === 'execute' || functionRoute?.kind === 'executeAsync';
  const functionScope = executingFunction || functionExecution || streamingQuery ? FUNCTIONS_EXECUTE_SCOPE
    : functionRoute || valueType ? FUNCTIONS_READ_SCOPE : undefined;
  const mediaToken = mediaTransform ? request.headers.get('token') : mediaItem ? request.headers.get('readtoken') : null;
  const sourceReadScope = mediaToken === null ? MEDIA_SET_READ_SCOPE : readScope;
  const savedSqlScope = sqlExecute || sqlCancel ? ONTOLOGY_SQL_EXECUTE_SCOPE
    : sqlStatus || sqlResults ? SAVED_SQL_READ_SCOPE : undefined;
  // Temporary sets persist an encrypted query definition, even when the input is read-only.
  const requiredScopes = managedMedia ? ['api:mediasets-write'] : mediaUpload || createTemporary ? [readScope, writeScope]
    : mediaTransform ? (startTransform || mediaToken !== null ? [sourceReadScope, MEDIA_TRANSFORM_SCOPE] : [MEDIA_TRANSFORM_SCOPE])
    : lms ? [LMS_EXECUTE_SCOPE]
    : languageModel ? [LANGUAGE_MODELS_EXECUTE_SCOPE]
    : developer ? [developerScope(developer, scopes)]
    : adminUser ? [...adminUsersGroupsRequiredScopes(adminUser, request.method)]
    : adminMarking ? [...adminMarkingsRequiredScopes(adminMarking, request.method)]
    : adminOrganization ? [...adminOrganizationsRequiredScopes(adminOrganization, request.method)]
    : adminEnrollmentAuth ? [...adminEnrollmentAuthRequiredScopes(adminEnrollmentAuth, request.method)]
    : studio ? [aipStudioScope(studio)]
    : agentVersion || agentSession ? [agentWrite ? AGENTS_WRITE_SCOPE : AGENTS_READ_SCOPE] : sqlExecuteOntology ? [readScope, ONTOLOGY_SQL_EXECUTE_SCOPE]
    : datasetOps ? [...datasetOpsRequiredScopes(datasetOps)]
    : [datasetWriting ? DATASETS_WRITE_SCOPE : datasetRoute ? DATASETS_READ_SCOPE : savedSqlScope ?? functionScope ?? (attachmentUpload ? writeScope : mediaCatalog ? MEDIA_SET_READ_SCOPE : mediaItem ? sourceReadScope : readScope)];
  const clientId = typeof claims.client_id === 'string' ? claims.client_id : undefined;
  const requestClient = { issuer: String(claims.iss), clientId };
  const restricted = claims.client_mode !== undefined || usesRestrictedScopes(scopes, LMS_EXECUTE_SCOPE);
  const hasOntologyWrite = scopes.includes(restricted ? 'api:use-ontologies-write' : writeScope);
  const browserSavedSql = claims.iss === FOUNDRY_OAUTH_ISSUER && savedSqlScope !== undefined;
  let grant: ReturnType<typeof restrictedOperationGrant>;
  if (restricted) {
    const ontologyRead = detail || metadata || interfaceRead || ontologyValue || interfaceTypes || fullOntology || queryType || actionMetadata
      || objects || links || carObject || objectRead || loadOperation || getTemporary || query;
    const publicDatasetRead = datasetRead && (!datasetRead[2] || datasetRead[2] === 'getSchema');
    const actionWrite = action && action[2] !== importCarAction.apiName;
    const publicReadScope = adminUser
      ? (requiredScopes.length === 1 && requiredScopes[0] === ADMIN_READ_SCOPE ? ADMIN_READ_SCOPE : undefined)
      : adminMarking
      ? (requiredScopes.length === 1 && requiredScopes[0] === ADMIN_READ_SCOPE ? ADMIN_READ_SCOPE : undefined)
      : adminOrganization
      ? (requiredScopes.length === 1 && requiredScopes[0] === ADMIN_READ_SCOPE ? ADMIN_READ_SCOPE : undefined)
      : adminEnrollmentAuth
      ? (requiredScopes.length === 1 && requiredScopes[0] === ADMIN_READ_SCOPE ? ADMIN_READ_SCOPE : undefined)
      : publicDatasetRead ? DATASETS_READ_SCOPE
      : (mediaCatalog || mediaItem) && mediaToken === null ? MEDIA_SET_READ_SCOPE : ontologyRead || actionWrite || scenarioRoute ? readScope : undefined;
    const publicScopes = createTemporary || isSqlRoute || functionScope || lms || languageModel || agentVersion || agentSession || studio
      || (adminUser && requiredScopes.length === 0) ? requiredScopes
      : publicReadScope && requiredScopes.every(scope => scope === publicReadScope)
        ? [publicReadScope] : undefined;
    const requiresOntologyWrite = actionWrite || scenarioWrite;
    const scenarioOperation = scenarioRoute && isScenarioRid(scenarioRoute[2])
      ? `${FOUNDRY_ONTOLOGIES}/${scenarioRoute[1]}/scenarios/{scenarioRid}/${scenarioRoute[3]}` : undefined;
    const sqlOperation = sqlStatus ? 'getStatus' : sqlResults ? 'getResults' : sqlCancel ? 'cancel' : undefined;
    const sqlOperationPath = sqlOperation ? `${FOUNDRY_SQL_QUERIES}/{sqlQueryId}/${sqlOperation}` : undefined;
    const temporaryOperation = getTemporary && isTemporaryObjectSetRid(load?.[2])
      ? `${FOUNDRY_ONTOLOGIES}/${load[1]}/objectSets/{objectSetRid}` : undefined;
    const executionOperation = functionExecution
      ? `/api/v2/functions/executions/{executionId}/${functionExecution.cancel ? 'cancel' : 'getResult'}` : undefined;
    const agentSessionOperation = agentSession && agentSession.kind !== 'create'
      ? '/api/v2/agents/agentSessions/{agentSessionId}' + (agentSession.kind === 'get' ? '' : '/' + agentSession.kind) : undefined;
    const appIdentity = claims.iss === issuer && claims.sub === clientId;
    const browserIdentity = claims.iss === FOUNDRY_OAUTH_ISSUER && verifyActivity !== undefined;
    if (claims.client_mode !== 'restricted' || !clientId || (!appIdentity && !browserIdentity)
        || conjure || sdk || developer || stream || browserSavedSql || !publicScopes?.every(scope => scopes.includes(
          scope === LMS_EXECUTE_SCOPE ? scope : scope.replace('api:', 'api:use-')))
        || (requiresOntologyWrite && !hasOntologyWrite)) {
      return error(403, 'PERMISSION_DENIED', 'ApiUsageDenied');
    }
    grant = restrictedOperationGrant(env.FOUNDRY_RESTRICTED_CLIENT_OPERATIONS, clientId, request.method,
      url.pathname, scenarioOperation ?? sqlOperationPath ?? executionOperation ?? agentSessionOperation ?? temporaryOperation
        ?? (adminUser ? adminUsersGroupsOperationPath(adminUser) : undefined)
        ?? (adminMarking ? adminMarkingsOperationPath(adminMarking) : undefined)
        ?? (adminOrganization ? adminOrganizationsOperationPath(adminOrganization) : undefined)
        ?? (adminEnrollmentAuth ? adminEnrollmentAuthOperationPath(adminEnrollmentAuth) : undefined)
        ?? (languageModel ? languageModelOperationPath(languageModel) : undefined)
        ?? (studio ? aipStudioOperation(studio) : undefined));
    if (!grant) return error(403, 'PERMISSION_DENIED', 'ApiUsageDenied');
  }
  const functionRids = grant?.functionRids;
  const allowedFunctions = functionRids === undefined ? undefined : new Set(functionRids);
  const allowsFunction = (rid: string) => allowedFunctions === undefined || allowedFunctions.has(rid);
  // Restricted clients already checked both use-scopes and their operation grant above.
  // Include both OAuth scopes in the challenge even if only one is missing.
  const oauthScopes = scenarioWrite || scenarioAction || mainAction ? [readScope, writeScope] : requiredScopes;
  if (!restricted && (browserSavedSql || oauthScopes.some(scope => !scopes.includes(scope)))) {
    if (developer && websiteMethod(developer.kind) !== 'GET') {
      const failure = isSite(developer) ? websiteDenied(developer) : widgetDenied(developer);
      return error(403, failure.errorCode, failure.errorName, {
        'www-authenticate': `Bearer error="insufficient_scope", scope="${oauthScopes.join(' ')}"`,
      }, failure.parameters);
    }
    if (languageModel) {
      const failure = languageModelPermissionError(languageModel);
      return error(403, 'PERMISSION_DENIED', failure.errorName, {
        'www-authenticate': `Bearer error="insufficient_scope", scope="${oauthScopes.join(' ')}"`,
      }, failure.parameters);
    }
    if (adminUser) {
      const failure = adminUsersGroupsPermissionError(adminUser, request.method);
      return error(403, 'PERMISSION_DENIED', failure.errorName, {
        'www-authenticate': `Bearer error="insufficient_scope", scope="${oauthScopes.join(' ')}"`,
      }, failure.parameters);
    }
    if (adminMarking) {
      const failure = adminMarkingsPermissionError(adminMarking, request.method);
      return error(403, 'PERMISSION_DENIED', failure.errorName, {
        'www-authenticate': `Bearer error="insufficient_scope", scope="${oauthScopes.join(' ')}"`,
      }, failure.parameters);
    }
    if (adminOrganization) {
      const failure = adminOrganizationsPermissionError(adminOrganization, request.method);
      return error(403, 'PERMISSION_DENIED', failure.errorName, {
        'www-authenticate': `Bearer error="insufficient_scope", scope="${oauthScopes.join(' ')}"`,
      }, failure.parameters);
    }
    if (adminEnrollmentAuth) {
      const failure = adminEnrollmentAuthPermissionError(adminEnrollmentAuth, request.method);
      return error(403, 'PERMISSION_DENIED', failure.errorName, {
        'www-authenticate': `Bearer error="insufficient_scope", scope="${oauthScopes.join(' ')}"`,
      }, failure.parameters);
    }
    const name = developer ? 'DeveloperReleasePermissionDenied' : sdk ? 'StandaloneSdkPermissionDenied' : mediaUpload ? 'UploadMediaPermissionDenied' : mediaTransform ? (startTransform ? 'TransformMediaItemPermissionDenied'
      : mediaTransform.result ? 'GetTransformationJobResultPermissionDenied' : 'GetTransformationJobStatusPermissionDenied')
      : url.pathname === CHAT_COMPLETIONS_PATH ? LMS_PERMISSION_DENIED
      : agentVersion ? 'GetAgentDefinitionVersionPermissionDenied'
      : agentSession ? ({
        create: 'CreateAgentSessionPermissionDenied', get: 'GetSessionPermissionDenied',
        getSessionState: 'GetSessionStatePermissionDenied', sendEvent: 'SendEventPermissionDenied',
      })[agentSession.kind]
      : sqlExecuteOntology ? 'ExecuteOntologySqlQueryPermissionDenied'
      : sqlExecute ? 'ExecuteSqlQueryPermissionDenied'
      : sqlCancel ? 'CancelSqlQueryPermissionDenied'
      : sqlStatus ? 'GetStatusSqlQueryPermissionDenied'
      : sqlResults ? 'GetResultsSqlQueryPermissionDenied'
      : datasetCreateRoot ? 'CreateDatasetPermissionDenied'
      : datasetViewWrite ? ({
        'view.create': 'CreateViewPermissionDenied',
        'view.addBackingDatasets': 'AddBackingDatasetsPermissionDenied',
        'view.replaceBackingDatasets': 'ReplaceBackingDatasetsPermissionDenied',
        'view.removeBackingDatasets': 'RemoveBackingDatasetsPermissionDenied',
        'view.addPrimaryKey': 'AddPrimaryKeyPermissionDenied',
      })[datasetViewWrite.kind]
      : datasetBranchCreate ? 'CreateBranchPermissionDenied'
      : datasetBranchDelete ? 'DeleteBranchPermissionDenied'
      : datasetSchemaPut ? 'PutDatasetSchemaPermissionDenied'
      : datasetCreate ? 'CreateTransactionPermissionDenied'
      : datasetClose ? (datasetClose[3] === 'commit' ? 'CommitTransactionPermissionDenied' : 'AbortTransactionPermissionDenied')
      : datasetUpload ? 'UploadFilePermissionDenied' : datasetDelete ? 'DeleteFilePermissionDenied'
      : datasetFiles?.[3] ? 'GetFileContentPermissionDenied'
      : datasetTransactions?.kind === 'branch' ? 'GetBranchTransactionHistoryPermissionDenied'
      : datasetRead?.[2] === 'getSchema' ? 'GetDatasetSchemaPermissionDenied'
      : datasetRead?.[2] === 'readTable' ? 'ReadTableDatasetPermissionDenied'
      : datasetOps ? datasetOpsPermissionErrorName(datasetOps)
      : streamingQuery?.[2] === 'streamingExecuteEvents' ? 'StreamingExecuteEventsQueryPermissionDenied'
      : streamingQuery ? 'StreamingExecuteQueryPermissionDenied'
      : functionRoute?.kind === 'execute' ? 'ExecuteQueryPermissionDenied'
      : functionRoute?.kind === 'executeAsync' ? 'ExecuteAsyncQueryPermissionDenied'
      : functionExecution ? (functionExecution.cancel ? 'CancelExecutionPermissionDenied' : 'GetResultExecutionPermissionDenied')
      : functionRoute?.kind === 'rid' ? 'GetByRidPermissionDenied' : 'PermissionDenied';
    let writeParameters;
    try {
      if (datasetViewWrite && datasetViewWrite.kind !== 'view.create') {
        writeParameters = { viewDatasetRid: decodeSegment(datasetViewWrite.view) };
      }
      if (datasetBranchCreate) writeParameters = { datasetRid: decodeSegment(datasetBranchCreate[1]) };
      if (datasetBranchDelete) writeParameters = { datasetRid: decodeSegment(datasetBranchDelete[1]), branchName: decodeSegment(datasetBranchDelete[3]) };
      if (datasetSchemaPut) writeParameters = { datasetRid: decodeSegment(datasetSchemaPut[1]) };
      if (datasetCreate) writeParameters = { datasetRid: decodeSegment(datasetCreate.dataset) };
      if (datasetClose) writeParameters = { datasetRid: decodeSegment(datasetClose[1]), transactionRid: decodeSegment(datasetClose[2]) };
      if (datasetUpload || datasetDelete) writeParameters = fileContentPermissionParameters(datasetUpload ?? datasetDelete!);
    } catch { /* malformed paths disclose no parameters */ }
    return error(403, 'PERMISSION_DENIED', name, {
      'www-authenticate': `Bearer error="insufficient_scope", scope="${oauthScopes.join(' ')}"`,
    }, streamingQuery ? { queryApiName: streamingQuery[1] } : executingFunction && functionRoute.apiName ? { queryApiName: functionRoute.apiName }
      : functionExecution ? { executionId: functionExecution.id } : datasetWriting ? writeParameters
      : datasetOps ? datasetOpsPermissionParameters(datasetOps)
      : datasetRead ? { datasetRid: datasetRead[1] } : datasetTransactions ? datasetHistoryPermissionParameters(datasetTransactions)
      : datasetFiles?.[3] ? fileContentPermissionParameters(datasetFiles)
      : agentSession && agentSession.kind !== 'create' ? { agentSessionId: agentSession.id } : undefined);
  }
  if (languageModel) {
    try {
      const result = await handleLanguageModelRequest(languageModel, url.searchParams, {
        contentType: request.headers.get('content-type') ?? undefined,
        attribution: request.headers.get('attribution') ?? undefined,
        body: max => readCapped(request, max),
      }, env.FOUNDRY_LANGUAGE_MODELS, {
        issuer: String(claims.iss), subject: claims.sub, clientId,
      });
      return reply(result);
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  if (developer) {
    try {
      const hasRemoteWidgetStore = Boolean(
        env.FOUNDRY_EXECUTION_COORDINATOR_URL
        && env.FOUNDRY_EXECUTION_COORDINATOR_KEY
        && env.FOUNDRY_WIDGET_RELEASE_KEY,
      );
      const result = await readDeveloperRelease(developer, url.searchParams, env.FOUNDRY_DEVELOPER_RELEASES, {
        issuer: String(claims.iss), subject: claims.sub, clientId,
      }, {
        store: () => remoteWebsites(env, fetchImpl),
        widgets: () => remoteWebsites(env, fetchImpl, true),
        devMode: () => hasRemoteWidgetStore
          ? remoteWebsites<DevModeState>(env, fetchImpl, true)
          : workerDevModeMemoryStore,
        contentType: request.headers.get('content-type') ?? undefined,
        async body(max) {
          const limited = await admitWriteRequest(request, env);
          if (limited) throw new StoreError(limited[0], limited[0] === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', 'WebsiteWriteLimited');
          const bytes = await readCapped(request, max);
          if (bytes && await admitWriteBytes(request, env, bytes.byteLength)) {
            throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'WebsiteWriteLimited');
          }
          return bytes;
        },
      });
      return result === undefined ? new Response(null, { status: 204 }) : reply(result);
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  if (sdk) {
    if (url.search) return unsupportedQuery();
    try {
      return reply(readPublishedSdk(sdk, env.FOUNDRY_SDK_PACKAGES, ontology.rid, {
        issuer: String(claims.iss), subject: claims.sub, clientId,
      }));
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  const embeddingIdentity = { issuer: String(claims.iss), subject: claims.sub, clientId };
  const embed = requestEmbeddings(request, embeddingIdentity, readCapped, env.FOUNDRY_VECTOR_EMBEDDING_MODELS,
    env.FOUNDRY_LMS_EMBEDDING_UPSTREAM, env.FOUNDRY_LMS_EMBEDDING_ROUTES, env.FOUNDRY_LMS_EMBEDDING_UPSTREAM_BEARER);
  if (studio) {
    try {
      const charge = async () => {
        const limited = await admitWriteRequest(request, env);
        if (limited) throw new StoreError(limited[0], limited[0] === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', 'AipStudioWriteLimited');
      };
      const objectScope = restricted ? 'api:use-ontologies-read' : readScope;
      const objectOperationAllowed = (operation: ObjectQueryOperation, studioOntology: ReturnType<typeof configuredOntology>) =>
        !restricted || [studioOntology.rid, studioOntology.apiName].some(selector => restrictedOperationGrant(
          env.FOUNDRY_RESTRICTED_CLIENT_OPERATIONS, clientId!, 'POST', `${FOUNDRY_ONTOLOGIES}/${selector}/objectSets/${operation}`,
        ));
      const openObjects = async (operation: ObjectQueryOperation = 'loadObjects') => {
        const denied = () => new StoreError(403, 'PERMISSION_DENIED', 'ApiUsageDenied');
        if (!scopes.includes(objectScope)) throw denied();
        let studioOntology;
        try {
          studioOntology = configuredOntology(env);
        } catch {
          throw new StoreError(503, 'UNAVAILABLE', 'OntologyApiUnavailable');
        }
        if (!objectOperationAllowed(operation, studioOntology)) throw denied();
        const reader = { ontologyRid: studioOntology.rid, subject: claims.sub, clientId };
        const scope = await publishedCarScope(env, undefined, cid => readSnapshot(cid, reader), studioOntology);
        const view = carView(studioOntology, scope);
        const sets = workerTemporaryObjectSets(openStore, env.FOUNDRY_TEMPORARY_OBJECT_SET_KEY,
          readCapped, claims.sub, studioOntology.rid, now, requestClient);
        const save = (objectRids: string[]) => {
          if (visibleSetObjects(view.context, objectRids).length !== objectRids.length) {
            throw new StoreError(404, 'NOT_FOUND', 'ObjectContextNotFound');
          }
          return sets.save({ type: 'static', objects: objectRids }, true);
        };
        return { context: view.context, resolve: set => resolveObjectSetReferences(set, sets.get), save, embed };
      };
      const objectQuery = {
        allows(operation: ObjectQueryOperation) {
          if (!scopes.includes(objectScope)) return false;
          let studioOntology;
          try {
            studioOntology = configuredOntology(env);
          } catch {
            return false;
          }
          return objectOperationAllowed(operation, studioOntology);
        },
        open: openObjects,
      };
      const openFunction = (source: FunctionLocator) => {
        if (!allowsFunction(source.functionRid)) return;
        let identities: (string | undefined)[] = [undefined];
        let paths = [`/api/v2/functions/queries/${source.apiName}/execute`];
        let scope = FUNCTIONS_EXECUTE_SCOPE;
        if (source.ontology !== undefined) {
          try {
            const { rid, apiName } = configuredOntology(env);
            if (source.ontology !== rid && source.ontology !== apiName) return;
            identities = [rid, apiName];
            paths = identities.map(selector => `${FOUNDRY_ONTOLOGIES}/${selector}/queries/${source.apiName}/execute`);
            scope = readScope;
          } catch (failure) {
            if (failure instanceof StoreError) return;
            throw failure;
          }
        }
        if (!scopes.includes(restricted ? scope.replace('api:', 'api:use-') : scope)) return;
        if (restricted && !paths.some(path => {
          const executionGrant = restrictedOperationGrant(env.FOUNDRY_RESTRICTED_CLIENT_OPERATIONS, clientId!, 'POST', path);
          return executionGrant && (executionGrant.functionRids === undefined || executionGrant.functionRids.includes(source.functionRid));
        })) return;
        try {
          return resolveStudioFunction(hostedQueries, source, identities);
        } catch (failure) {
          if (failure instanceof StoreError && failure.status === 404) return;
          throw failure;
        }
      };
      const documents = {
        readBody: readCapped,
        embed: requestEmbeddingTexts(request, embeddingIdentity, readCapped, env.FOUNDRY_LMS_EMBEDDING_UPSTREAM,
          env.FOUNDRY_LMS_EMBEDDING_ROUTES, env.FOUNDRY_LMS_EMBEDDING_UPSTREAM_BEARER),
        async readMedia(source, signal: AbortSignal) {
          const path = `${FOUNDRY_MEDIA_SETS}/${encodeURIComponent(source.mediaSetRid)}/items/${encodeURIComponent(source.mediaItemRid)}/content`;
          const target = new URL(path, url.origin);
          const get = new Request(target, { headers: { authorization }, signal });
          const result = await serveFoundryOntologies(get, target, env, readCapped, readSnapshot, importCar, fetchImpl, openStore, now,
            stagedActions, hostedQueries, staged, executions, executionContext, hostedAgents);
          if (!result.ok) {
            await result.body?.cancel();
            if (result.status === 403) throw new StoreError(403, 'PERMISSION_DENIED', 'ApiUsageDenied');
            if (result.status === 404) throw new StoreError(404, 'NOT_FOUND', 'MediaItemNotFound');
            throw new StoreError(503, 'UNAVAILABLE', 'DocumentContextUnavailable');
          }
          return result;
        },
      };
      return await serveAipStudio(studio, request, url, readCapped, { issuer: String(claims.iss), subject: claims.sub, clientId },
        env, fetchImpl, now, charge, hostedQueries, allowsFunction, openObjects,
        async objectRids => (await openObjects()).save(objectRids), documents, openFunction, objectQuery);
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  if (lms) {
    try {
      return url.pathname === EMBEDDINGS_PATH
        ? await serveEmbeddings(request, url, readCapped, embeddingIdentity,
          env.FOUNDRY_LMS_EMBEDDING_UPSTREAM, env.FOUNDRY_LMS_EMBEDDING_ROUTES, env.FOUNDRY_LMS_EMBEDDING_UPSTREAM_BEARER)
        : await serveChatCompletion(request, url, readCapped, embeddingIdentity,
          env.FOUNDRY_LMS_UPSTREAM, env.FOUNDRY_LMS_ROUTES, env.FOUNDRY_LMS_UPSTREAM_BEARER);
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  if (adminUser || adminMarking || adminOrganization || adminEnrollmentAuth) {
    try {
      const principal = { issuer: String(claims.iss), subject: claims.sub, clientId };
      const directory = env.FOUNDRY_ADMIN_USER_DIRECTORY;
      if (adminUser) {
        const result = await handleAdminUsersGroupsRequest(adminUser, request.method, url, {
          contentType: request.headers.get('content-type') ?? undefined,
          body: max => readCapped(request, max),
        }, directory, principal);
        if (result.kind === 'empty') {
          return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
        }
        if (result.kind === 'binary') {
          return new Response(result.bytes, {
            status: 200,
            headers: {
              'content-type': result.contentType,
              'cache-control': 'no-store',
              'x-content-type-options': 'nosniff',
            },
          });
        }
        return reply(result.body);
      }
      if (adminMarking) {
        const result = await handleAdminMarkingsRequest(adminMarking, request.method, url, {
          contentType: request.headers.get('content-type') ?? undefined,
          body: max => readCapped(request, max),
        }, directory, principal);
        if (result.kind === 'empty') {
          return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
        }
        return reply(result.body);
      }
      if (adminOrganization) {
        const result = await handleAdminOrganizationsRequest(adminOrganization, request.method, url, {
          contentType: request.headers.get('content-type') ?? undefined,
          body: max => readCapped(request, max),
        }, directory, principal);
        if (result.kind === 'empty') {
          return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
        }
        return reply(result.body);
      }
      const result = await handleAdminEnrollmentAuthRequest(adminEnrollmentAuth!, request.method, url, {
        contentType: request.headers.get('content-type') ?? undefined,
        body: max => readCapped(request, max),
      }, directory, principal);
      if (result.kind === 'empty') {
        return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
      }
      return reply(result.body);
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  const snapshotReader = { ontologyRid: ontology.rid, subject: claims.sub, clientId };
  const readTokens = mediaReadTokens(env.FOUNDRY_MEDIA_READ_TOKEN_KEY, { ...snapshotReader, issuer: String(claims.iss) }, now);
  const loadSnapshot = (cid: string, branch?: SnapshotBranchSelection, scenario?: SnapshotScenarioSelection) =>
    readSnapshot(cid, snapshotReader, branch, scenario);
  const agentReader = { ...snapshotReader, agentApiNames: grant?.agentApiNames };
  if (agentVersion) {
    try {
      return reply(readAgentDefinitionVersion(agentVersion, url, env.FOUNDRY_AGENT_DEFINITIONS, ontology, agentReader));
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  if (agentSession) {
    const charge = async () => {
      const limited = await admitWriteRequest(request, env);
      if (limited) throw new StoreError(limited[0], limited[0] === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', 'AgentSessionWriteLimited');
    };
    const read = async (body: Request, limit: number) => {
      const bytes = await readCapped(body, limit);
      if (bytes) {
        const limited = await admitWriteBytes(request, env, bytes.byteLength);
        if (limited) throw new StoreError(limited[0], limited[0] === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', 'AgentSessionWriteLimited');
      }
      return bytes;
    };
    try {
      return reply(await serveAgentSession(agentSession, request, url, read, env.FOUNDRY_AGENT_DEFINITIONS,
        env.FOUNDRY_AGENT_SESSIONS, env.FOUNDRY_AGENT_SESSION_KEY, ontology, agentReader, hostedAgents, charge,
        executionContext ? work => executionContext.waitUntil(work()) : undefined));
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  const mediaUploads = workerMediaUploads(env.FOUNDRY_MEDIA_UPLOADS, env.FOUNDRY_MEDIA_UPLOAD_KEY, snapshotReader, now,
    mediaExpiryIndex(env.FOUNDRY_MEDIA_UPLOADS, ontology.rid), env.FOUNDRY_MEDIA_PROPERTY_BACKINGS, env.FOUNDRY_MEDIA_SET_CATALOG,
    env.FOUNDRY_FEDERATED_MEDIA);
  if (mediaUpload) {
    if (staged) return error(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
    if (request.headers.has('token') || request.headers.has('readtoken')) return error(403, 'PERMISSION_DENIED', 'UploadMediaPermissionDenied');
    if (propertyUpload) {
      if (propertyUpload[1] !== ontology.apiName && propertyUpload[1] !== ontology.rid) return error(404, 'NOT_FOUND', 'OntologyNotFound');
    } else if (!managedMedia && !supportsReadQuery(url, ['filename', 'mediaItemRid'])) return unsupportedQuery();
    const limited = await admitWriteRequest(request, env);
    if (limited) return error(limited[0], limited[0] === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', 'MediaUploadLimited', limited[2]);
    try {
      const charge = async (size: number) => {
        const limit = await admitWriteBytes(request, env, size);
        if (limit) throw new StoreError(limit[0], limit[0] === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', 'MediaUploadLimited');
      };
      if (managedMedia) {
        const supplied = managedMedia[2] === 'items' ? url.searchParams.get('mediaItemRid')?.toLowerCase() : undefined;
        if (supplied) {
          const snapshot = await loadApprovedCar(approvedSnapshot(env), loadSnapshot);
          if (snapshot.mediaItems?.has(managedMedia[1] + '/' + supplied)) {
            throw new StoreError(409, 'CONFLICT', 'MediaItemRidAlreadyExists', { mediaItemRid: supplied });
          }
        }
        return await mediaUploads.writeSet(managedMedia, url, request, readCapped, charge);
      }
      let backing;
      if (propertyUpload) {
        const scope = await publishedCarScope(env, undefined, loadSnapshot, ontology);
        requireUnrestrictedSnapshot(scope.snapshot);
        backing = mediaUploads.propertyTarget(carView(ontology, scope).context.store, propertyUpload, url);
      }
      return reply(await mediaUploads.upload(url, request, readCapped, charge, backing));
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  const uploadedMedia = (reference: unknown) => isPublicMediaReference(reference) ? mediaUploads.fromReference(reference) : undefined;
  const canUseMedia = async (store, items, reference: PublicMediaReference) => {
    const snapshotItem = referencedMediaItem(reference, items);
    if (snapshotItem) return mediaUploads.visible(snapshotItem, reference.reference.mediaSetViewItem.mediaSetViewRid);
    const item = await mediaUploads.fromReference(reference);
    return Boolean(item && (mediaUploads.pendingForCaller(item) || visibleMediaReference(store, item)));
  };
  const publicationConfig = env;
  const uploads = workerPrivateAttachments(openStore, env.FOUNDRY_ATTACHMENT_KEY, readCapped, ontology.rid,
    { subject: claims.sub, clientId: typeof claims.client_id === 'string' ? claims.client_id : undefined }, now,
    env.FOUNDRY_SCENARIO_REVISIONS);
  if (attachmentUpload) {
    const filename = url.searchParams.get('filename');
    if (!supportsReadQuery(url, ['filename'])) return unsupportedQuery();
    if (!filename) return error(400, 'INVALID_ARGUMENT', 'InvalidAttachmentFilename');
    const limited = await admitWriteRequest(request, env);
    if (limited) return error(limited[0], limited[0] === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', 'AttachmentUploadLimited', limited[2]);
    try {
      let requestedRid: string | undefined;
      if (attachmentUpload.segment !== undefined) {
        try { requestedRid = decodeURIComponent(attachmentUpload.segment); }
        catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPath'); }
        if (!isAttachmentRid(requestedRid)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidAttachmentRid');
        const publication = await loadPublicationScope(env, mainRevisionName(ontology.rid));
        if (publication.FOUNDRY_SNAPSHOT_CID) {
          const scope = await publishedCarScope(publication, undefined, loadSnapshot, ontology);
          requireUnrestrictedSnapshot(scope.snapshot);
          if (scope.snapshot.attachments?.has(requestedRid)
              || hasAttachmentReference(carView(ontology, scope).context.store, requestedRid)) {
            throw new StoreError(404, 'NOT_FOUND', 'AttachmentRidAlreadyExists', { attachmentRid: requestedRid });
          }
        }
      }
      const file = await uploads.upload(request, filename, async size => {
        const limited = await admitWriteBytes(request, env, size);
        if (limited) throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'AttachmentUploadLimited');
      }, requestedRid);
      return reply(attachmentMetadata(file));
    } catch (failure) {
      if (failure instanceof StoreError) return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
      throw failure;
    }
  }
  const mainName = mainRevisionName(ontology.rid);
  if (publicationRoute) {
    if (!publicationEnabled(env)) return error(404, 'NOT_FOUND', 'EndpointNotFound');
    if (publicationRoute[1] !== ontology.apiName && publicationRoute[1] !== ontology.rid) {
      return error(404, 'NOT_FOUND', 'OntologyNotFound');
    }
    if (url.search) return unsupportedQuery();
    return handlePublication(request, publicationConfig, ontology, claims, scopes, readCapped, loadSnapshot, snapshotReader);
  }
  try {
    env = await loadPublicationScope(publicationConfig, mainName);
  } catch (failure) {
    if (!(failure instanceof StoreError)) throw failure;
    return error(failure.status, failure.errorCode, failure.errorName);
  }
  if (datasetRoute) {
    const cars = datasetTransactionCars(env, snapshotReader.ontologyRid, openStore, readCapped);
    const transactions = datasetTransactionWriter(env.FOUNDRY_DATASET_REVISIONS, snapshotReader, cars);
    const schemas = env.FOUNDRY_DATASET_REVISIONS
      ? datasetSchemaRegistry(snapshotReader.ontologyRid, env.FOUNDRY_DATASET_TRANSACTION_KEY, transactions) : undefined;
    const resolver = () => readableDatasetTables(env, snapshotReader, loadSnapshot, transactions, cars, schemas);
    try {
      if (datasetSchemaBatch) {
        const bytes = await readCapped(request, DATASET_SCHEMA_BATCH_BODY_LIMIT);
        if (!bytes) return error(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
        return await readFoundryDatasetSchemaBatch(url, bytes, resolver, schemas);
      }
      if (datasetWriting) {
        const limitName = datasetSchemaPut ? 'DatasetSchemaWriteLimited' : 'DatasetTransactionWriteLimited';
        const limited = await admitWriteRequest(request, env);
        if (limited) {
          return error(limited[0], limited[0] === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', limitName, limited[2]);
        }
        const charge = async (size: number) => {
          const limit = await admitWriteBytes(request, env, size);
          if (limit) throw new StoreError(limit[0], limit[0] === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', limitName);
        };
        if (datasetCreateRoot) return await transactions.createDataset(request, url, readCapped, now);
        if (datasetViewWrite) {
          return await handleFoundryDatasetViews(
            datasetViewWrite, request, url, snapshotReader, resolver(), transactions, readCapped, now, schemas,
          );
        }
        if (datasetBranchCreate) return await transactions.createBranch(datasetBranchCreate[1], request, url, resolver(), readCapped, now);
        if (datasetBranchDelete) return await transactions.deleteBranch(datasetBranchDelete[1], datasetBranchDelete[3], url, resolver());
        if (datasetSchemaPut) {
          if (!schemas) return error(503, 'UNAVAILABLE', 'DatasetSchemaUnavailable');
          return await schemas.put(datasetSchemaPut[1], request, url, resolver(), readCapped, charge);
        }
        if (datasetCreate) return await transactions.create(datasetCreate.dataset, request, url, resolver(), readCapped, now);
        if (datasetClose) return await transactions.close(datasetClose, url, resolver(), now);
        const operation = datasetUpload ?? datasetDelete!;
        return await transactions.stage({ mode: datasetUpload ? 'upload' : 'delete', dataset: operation[1], file: operation[2] },
          request, url, resolver, readCapped, now, charge);
      }
      if (datasetViews) {
        return await handleFoundryDatasetViews(
          datasetViews, request, url, snapshotReader, resolver(), transactions, readCapped, now, schemas,
        );
      }
      if (datasetOps) {
        return await handleFoundryDatasetOps(
          datasetOps, request, url, snapshotReader, resolver(), readCapped, transactions.get,
        );
      }
      if (datasetFiles) return await readFoundryDatasetFiles(datasetFiles, url, snapshotReader, resolver());
      if (datasetTransactions) return await readFoundryDatasetTransactions(datasetTransactions, url, snapshotReader, resolver(), transactions.get);
      return await readFoundryDataset(datasetRead!, url, snapshotReader, resolver(), schemas);
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  if (conjure) {
    if (url.search) return unsupportedQuery();
    const bytes = await readCapped(request, 1024 * 1024);
    if (!bytes) return error(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      return error(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    }
    try {
      const catalogs: ConjureOntology[] = androidOntologyCatalogs().map(({ model, store }) => ({
        identity: model,
        open: (_type, branch) => {
          if (!isMainBranch(branch)) throw new StoreError(404, 'NOT_FOUND', 'OntologyBranchNotFound', { branch });
          return { model, store, revision: store.version };
        },
      }));
      const carViews = new Map<string | undefined, Promise<ConjureView>>();
      catalogs.unshift({
        identity: { ...ontology, id: ontology.apiName },
        objectTypesByRid: { [ontologySnapshot.rid]: ontologySnapshot.apiName },
        open: (typeName, branch, readLinks) => {
          if (typeName === ontologySnapshot.apiName) {
            if (!isMainBranch(branch)) throw new StoreError(404, 'NOT_FOUND', 'OntologyBranchNotFound', { branch });
            const primary = approvedSnapshot(env);
            return snapshotLinkCatalog(ontology, primary, cid => approvedSnapshot(env, cid), cid => approvedParent(env, cid), loadSnapshot);
          }
          if (!carViews.has(branch)) {
            carViews.set(branch, (async () => {
              const scope = await publishedCarScope(env, branch, loadSnapshot, readLinks ? ontology : undefined);
              const { context } = carView(ontology, scope);
              return { ...context, model: context.store.model, revision: [scope.snapshot.basisCid, scope.revision] };
            })());
          }
          return carViews.get(branch)!;
        },
      });
      return reply(await serveConjureLinks(conjure, body, catalogs, [claims.sub, claims.client_id]));
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  const subjectScenarios = () => workerScenarios(openStore, env.FOUNDRY_SCENARIO_KEY, readCapped,
    claims.sub, ontology.rid, now, env.FOUNDRY_SCENARIO_REVISIONS);
  const privateAccessRevision = accessViewRevision(env.FOUNDRY_PRIVATE_SNAPSHOTS);
  const pageScope = (branch: string | undefined, scenarioScope?) => [
    claims.sub, claims.client_id, androidOntology?.catalog.model.rid ?? ontology.rid, url.pathname, branch, scenarioRid,
    url.searchParams.get('preview'), ...(staged ? [staged.id] : []), ...(privateAccessRevision ? [privateAccessRevision] : []),
    ...scenarioPageScope(scenarioScope),
  ];
  function consistentPage(body: Record<string, unknown>, branch: string | undefined,
    materialize: Parameters<typeof readSnapshotPage>[0]['materialize'], scenarioScope?,
  ) {
    const store = workerSnapshotPages(openStore, env.FOUNDRY_TEMPORARY_OBJECT_SET_KEY, readCapped, async bytes => {
      const limited = await admitWriteRequest(request, env) ?? await admitWriteBytes(request, env, bytes);
      if (limited) throw new StoreError(limited[0], limited[0] === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', 'SnapshotPaginationLimited');
    });
    return readSnapshotPage({
      body, scope: pageScope(branch, scenarioScope),
      now: () => now().getTime(), store, materialize,
      authorize: async pinnedCids => {
        const pinned = scenarioScope?.snapshot.accessViewScenario;
        if (pinned) {
          const current = await scopedScenario(pinned.rid, branch, env, subjectScenarios(), loadSnapshot);
          if (current.snapshot.accessViewScenario?.revision !== pinned.revision
              || current.snapshot.basisCid !== scenarioScope.snapshot.basisCid
              || pinnedCids.some(cid => cid !== current.snapshot.basisCid)) throw staleSnapshot();
          return;
        }
        for (const cid of pinnedCids) {
          if (!approvedSnapshot(env, cid) && approvedParent(env, approvedSnapshot(env)) !== cid) throw staleSnapshot();
          await loadApprovedCar(cid, loadSnapshot, branch);
        }
      },
    });
  }
  if (stream) {
    if (stream[1] !== ontology.apiName && stream[1] !== ontology.rid) return error(404, 'NOT_FOUND', 'OntologyNotFound');
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return error(426, 'INVALID_ARGUMENT', 'WebSocketUpgradeRequired');
    if (!supportsReadQuery(url, ['scenarioRid', 'branch'])
        || url.searchParams.getAll('scenarioRid').length > 1 || url.searchParams.getAll('branch').length > 1
        || (scenarioRid !== null && !isScenarioRid(scenarioRid))) {
      return error(400, 'INVALID_ARGUMENT', 'InvalidScenarioSubscription');
    }
    const revisions = env.FOUNDRY_SCENARIO_REVISIONS;
    if (!revisions) return error(503, 'UNAVAILABLE', 'OntologyScenariosUnavailable');
    const sets = workerTemporaryObjectSets(openStore, env.FOUNDRY_TEMPORARY_OBJECT_SET_KEY, readCapped, claims.sub, ontology.rid, now, requestClient);
    const scenarios = subjectScenarios();
    return serveScenarioSubscriptions({
      protocol, expiresAt: claims.exp * 1000, now, urlScope: scenarioRid, urlBranch: url.searchParams.get('branch'),
      verifyActivity,
      mainScope: mainName, linkStream: stream[2] === 'linkTypeSubscriptions',
      resolveObjectSet: objectSet => resolveObjectSetReferences(objectSet, sets.get),
      readView: async (rid, branch, read) => {
        const publication = await loadPublicationScope(publicationConfig, mainName);
        const scope = rid === mainName
          ? await publishedCarScope(publication, branch, loadSnapshot, ontology)
          : await scopedScenario(rid, branch, publication, scenarios, loadSnapshot);
        const result = await read(carView(ontology, scope).context, scope.snapshot.timeSeries);
        if (scope.snapshot.accessViewRevision !== undefined) {
          // An encrypted CAR or saved Object Set read can span a committed revision change.
          const pin = publication[mainPublicationPin];
          const selected = scope.snapshot.accessViewScenario;
          let stillCurrent = true;
          if (selected) {
            const current = await scenarios.get(rid);
            stillCurrent = current.revision === selected.revision && current.basisCid === scope.snapshot.basisCid;
          } else if (pin) {
            const current = (await loadPublicationScope(publicationConfig, mainName))[mainPublicationPin];
            stillCurrent = current.publication?.revision === pin.publication?.revision
              && current.revision?.revision === pin.revision?.revision;
          }
          if (!stillCurrent) throw new StoreError(409, 'CONFLICT', 'SubscriptionViewChanged');
        }
        return result;
      },
      connect: async rid => {
        const response = await revisions.getByName(rid).fetch(`https://scenario.invalid${SCENARIO_REVISION_FEED_PATH}`, {
          headers: { upgrade: 'websocket' },
        });
        if (response.status !== 101 || !response.webSocket) throw new StoreError(503, 'UNAVAILABLE', 'SubscriptionUnavailable');
        return response.webSocket;
      },
    });
  }
  if (scenarioRid !== null && (!scenarioRid || url.searchParams.getAll('scenarioRid').length !== 1
      || androidOntology || (!loadOperation && !carObject && !attachment && !attachmentProperty && !mediaProperty && !historyRoute && !scenarioAction))) {
    return error(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', {}, { parameter: 'scenarioRid' });
  }
  if (sqlExecuteOntology) {
    if (url.searchParams.has('branch')) {
      return error(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', {}, { parameter: 'branch' });
    }
    return handleExecuteOntologySql({ request, url, env, ontology, readCapped, loadSnapshot, openStore, now, subject: claims.sub, requestClient });
  }
  if (isSqlRoute) {
    try {
      return await handleFoundrySqlRoute({
        request,
        url,
        env,
        readCapped,
        loadSnapshot,
        openStore,
        now,
        snapshotReader,
        owner: JSON.stringify([ontology.rid, claims.sub, claims.client_id ?? null]),
        publicDatasetSql: restricted,
        sqlExecute,
        sqlStatus,
        sqlResults,
        sqlCancel,
        fetchImpl,
        executionContext,
      });
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  const selector = interfaceRead?.ontology ?? (historyRoute || scenarioRoute || carObject || objectRead || attachmentProperty || mediaProperty || cipherText || timeSeries || objects || links || load || metadata || fullOntology || ontologyValue || interfaceTypes || query || queryType || action || actionType || detail)?.[1];
  if (!androidOntology && selector && selector !== ontology.apiName && selector !== ontology.rid) {
    return error(404, 'NOT_FOUND', 'OntologyNotFound');
  }
  function publishedValueTypes() {
    try {
      return registerFunctionValueTypes(parseFunctionValueTypes(env.FOUNDRY_VALUE_TYPES));
    } catch {
      throw new StoreError(503, 'UNAVAILABLE', 'FunctionValueTypesUnavailable');
    }
  }
  if (ontologyValue) {
    if (staged) return error(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
    try {
      const rid = androidOntology?.catalog.model.rid ?? ontology.rid;
      return reply(readOntologyValueType(url, publishedValueTypes(), rid, ontologyValue[2]));
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  if (attachment || attachmentProperty) {
    try {
      if (androidOntology) return error(404, 'NOT_FOUND', 'AttachmentNotFound');
      const query = carReadQuery(url);
      if (!supportsReadQuery(query.url)) return unsupportedQuery();
      const branch = query.branch;
      const scope = staged ? await staged.read() : scenarioRid === null
        ? await publishedCarScope(env, branch, loadSnapshot, ontology)
        : await scopedScenario(scenarioRid, branch, env, subjectScenarios(), loadSnapshot);
      const { context: { store } } = carView(ontology, scope);
      return attachment
        ? await readAttachmentByRid(store, scope.snapshot.attachments, uploads, attachment)
        : await readAttachmentProperty(store, scope.snapshot.attachments, uploads, attachmentProperty!);
    } catch (failure) {
      if (failure instanceof StoreError) return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
      throw failure;
    }
  }
  const historyActor = { userId: claims.sub, issuer: String(claims.iss), clientId };
  if (historyRoute) {
    try {
      if (staged || androidOntology) return error(404, 'NOT_FOUND', 'EndpointNotFound');
      const query = carReadQuery(url);
      if (!supportsReadQuery(query.url)) return unsupportedQuery();
      if (scenarioRid === null && !isMainBranch(query.branch)) return error(400, 'INVALID_ARGUMENT', 'OntologyBranchHistoryUnsupported');
      const body = await readBoundedJson(request, readCapped, 128 * 1024).catch(() => null);
      const scope = scenarioRid === null
        ? await publishedCarScope(env, query.branch, loadSnapshot, ontology)
        : await scopedScenario(scenarioRid, query.branch, env, subjectScenarios(), loadSnapshot);
      requireUnrestrictedSnapshot(scope.snapshot);
      const { context: { store } } = carView(ontology, scope);
      const type = store.type(decodeObjectType(historyRoute[2]));
      const revision = scope.revision ?? null;
      const source = workerHistory(env.FOUNDRY_SCENARIO_REVISIONS,
        scenarioRid === null ? env.FOUNDRY_MAIN_WRITE_KEY : env.FOUNDRY_SCENARIO_KEY,
        ontology.rid, scenarioRid ?? mainRevisionName(ontology.rid), revision, scope.snapshot.basisCid, historyActor);
      return reply(await readEditHistory(type, body, source,
        [...pageScope(query.branch), historyActor.issuer, scope.snapshot.basisCid, revision], claims.sub));
    } catch (failure) {
      if (failure instanceof StoreError) return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
      throw failure;
    }
  }
  if (cipherText) {
    try {
      if (cipherEncryption) {
        if (androidOntology || staged || scenarioRid !== null) return error(404, 'NOT_FOUND', 'RouteNotFound');
        const query = carReadQuery(url);
        const body = await readBoundedJson(request, readCapped, 128 * 1024).catch(() => null);
        const scope = await publishedCarScope(env, query.branch, loadSnapshot, ontology);
        const { context: { store } } = carView(ontology, scope);
        return reply(await encryptCipherText(store, cipherEncryption, url, body, env.FOUNDRY_CIPHER_AUTHORITY,
          { ...snapshotReader, issuer: String(claims.iss) }, ontology.rid, scope.branchName ?? 'main',
          request.signal, scope.snapshot.accessViewRevision !== undefined));
      }
      const query = carReadQuery(url);
      if (!supportsReadQuery(query.url)) return unsupportedQuery();
      const scope = await publishedCarScope(env, query.branch, loadSnapshot, ontology);
      const { context: { store } } = carView(ontology, scope);
      return reply(await decryptCipherText(store, cipherText, env.FOUNDRY_CIPHER_AUTHORITY, {
        ...snapshotReader, issuer: String(claims.iss),
      }, scope.branchName ?? 'main', request.signal));
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  const directMedia = async (path: string[]) => {
    const [set, id] = mediaPathSegments(path);
    if (mediaToken !== null) {
      if (!readTokens) throw invalidMediaReadToken();
      const grant = await readTokens.open(mediaToken);
      const itemRef = grant.reference.reference.mediaSetViewItem;
      if (itemRef.mediaSetRid !== set || itemRef.mediaItemRid !== id) throw invalidMediaReadToken();
      try {
        const scope = grant.scenarioRid === undefined ? await publishedCarScope(env, grant.branch, loadSnapshot, ontology)
          : await scopedScenario(grant.scenarioRid, grant.branch, env, subjectScenarios(), loadSnapshot);
        const { store } = carView(ontology, scope).context;
        const reference = store.get(grant.type, grant.key)?.[grant.property];
        if (store.model.objectTypes[grant.type]?.properties[grant.property]?.dataType.type !== 'mediaReference'
            || !isPublicMediaReference(reference) || mediaReferenceKey(reference) !== mediaReferenceKey(grant.reference)) {
          throw invalidMediaReadToken();
        }
        const snapshotItem = referencedMediaItem(reference, scope.snapshot.mediaItems);
        if (snapshotItem && !await mediaUploads.visible(snapshotItem, itemRef.mediaSetViewRid)) throw invalidMediaReadToken();
        const item = snapshotItem ?? await uploadedMedia(reference);
        if (!item) throw invalidMediaReadToken();
        return { ...item, viewRid: itemRef.mediaSetViewRid };
      } catch (failure) {
        if (failure instanceof StoreError && (failure.status === 403 || failure.status === 404)) throw invalidMediaReadToken();
        throw failure;
      }
    }
    const item = await mediaUploads.get(set, id);
    if (!item && set !== mediaUploads.mediaSetRid) {
      const snapshot = await loadApprovedCar(approvedSnapshot(env), loadSnapshot);
      const stored = requireMediaItem(snapshot.mediaItems, path);
      if (!await mediaUploads.visible(stored)) throw mediaNotFound();
      return stored;
    }
    if (!item) throw mediaNotFound();
    if (!mediaUploads.pendingForCaller(item)) {
      const scope = await publishedCarScope(env, undefined, loadSnapshot, ontology);
      if (!visibleMediaReference(carView(ontology, scope).context.store, item)) throw mediaNotFound();
    }
    return item;
  };
  const chargeMedia = async (bytes?: number) => {
    const limited = bytes === undefined ? await admitWriteRequest(request, env) : await admitWriteBytes(request, env, bytes);
    if (limited) throw new StoreError(limited[0], limited[0] === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', 'MediaTransformationLimited');
  };
  if (mediaTransform) {
    if (request.headers.has('readtoken')) return error(403, 'PERMISSION_DENIED', 'PermissionDenied');
    try {
      const item = await directMedia(mediaTransform.item);
      return await serveMediaTransform(mediaTransform, request, url, item, snapshotReader, readCapped,
        openStore, env.FOUNDRY_MEDIA_TRANSFORM_KEY, env.FOUNDRY_MEDIA_IMAGES, chargeMedia,
        mediaToken !== null ? 'token' : scopes.includes(MEDIA_SET_READ_SCOPE) ? 'full' : 'existing');
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  if (mediaCatalog) {
    if (staged || request.headers.has('readtoken') || request.headers.has('token')) return error(403, 'PERMISSION_DENIED', 'PermissionDenied');
    try {
      return await readMediaCatalog(mediaCatalog, url, env.FOUNDRY_MEDIA_SET_CATALOG, (set, view, branch, path) =>
        resolveMediaPath(set, view, branch, path, mediaUploads.lookup,
          async () => (await loadApprovedCar(approvedSnapshot(env), loadSnapshot)).mediaItems, directMedia));
    } catch (failure) {
      if (failure instanceof StoreError) return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
      throw failure;
    }
  }
  if (mediaItem || mediaProperty) {
    try {
      if (androidOntology) return error(404, 'NOT_FOUND', 'MediaItemNotFound');
      if (!supportsReadQuery(url, mediaProperty ? ['branch', 'scenarioRid'] : [])) return unsupportedQuery();
      if ((mediaProperty || mediaItem?.[3] === 'reference' || mediaItem?.[3]?.startsWith('transform/')) && url.searchParams.get('preview') !== 'true') {
        return error(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
      }
      if (mediaItem?.[3]?.startsWith('transform/')) {
        return await serveMediaThumbnail(mediaItem[3], await directMedia(mediaItem.slice(1, 3)), snapshotReader,
          readCapped, env.FOUNDRY_MEDIA_UPLOADS, env.FOUNDRY_MEDIA_TRANSFORM_KEY, env.FOUNDRY_MEDIA_IMAGES, chargeMedia);
      }
      if (mediaItem) return await mediaItemResponse(await directMedia(mediaItem.slice(1, 3)), mediaItem[3], request);
      const branch = url.searchParams.get('branch') ?? undefined;
      const scope = staged ? await staged.read() : scenarioRid === null
        ? await publishedCarScope(env, branch, loadSnapshot, ontology)
        : await scopedScenario(scenarioRid, branch, env, subjectScenarios(), loadSnapshot);
      const { context: { store } } = carView(ontology, scope);
      return await readMediaProperty(store, scope.snapshot.mediaItems, mediaProperty!, request, async reference => uploadedMedia(reference), mediaUploads.visible);
    } catch (failure) {
      if (failure instanceof StoreError) return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
      throw failure;
    }
  }
  if (timeSeries) {
    try {
      if (androidOntology) return error(404, 'NOT_FOUND', 'PropertyNotFound');
      const format = url.searchParams.get('format');
      if (timeSeries[5] === 'loadEntries' && !url.searchParams.has('preview')) {
        return error(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
      }
      const allowed = timeSeries[5] === 'streamPoints' ? ['branch', 'format'] : ['branch'];
      if (!supportsReadQuery(url, allowed) || (format !== null && format !== 'JSON' && format !== 'ARROW')) return unsupportedQuery();
      let body;
      if (streamTimeSeries) {
        try { body = await readBoundedJson(request, readCapped); }
        catch { return error(400, 'INVALID_ARGUMENT', 'InvalidJsonBody'); }
        if (!body) return error(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
      }
      const scope = staged ? await staged.read() : await publishedCarScope(env, url.searchParams.get('branch') ?? undefined, loadSnapshot, ontology);
      const { context: { store } } = carView(ontology, scope);
      return readTimeSeries(store, scope.snapshot.timeSeries, timeSeries, body, now(), format ?? 'JSON',
        [...pageScope(url.searchParams.get('branch') ?? undefined), scope.snapshot.basisCid, scope.revision]);
    } catch (failure) {
      if (failure instanceof StoreError) return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
      throw failure;
    }
  }
  if (scenarioRoute || carObject) {
    try {
      if (androidOntology) throw scenarioNotFound(scenarioRoute?.[2] ?? scenarioRid);
      const scenarios = subjectScenarios();
      if (scenarioRoute) {
        scenarioQueryParameters(url.searchParams, Boolean(scenarioList && ['objects', 'links', 'conflicts'].includes(scenarioList.kind)));
        if (scenarioList) {
          const rid = scenarioRoute[2];
          const saved = await scenarios.get(rid);
          const scope = await scenarioCarScope(rid, undefined, env, saved, loadSnapshot);
          const { context } = carView(ontology, { ...scope, edits: scope.baseEdits, linkEdits: scope.baseLinkEdits });
          const cursor = [url.pathname, claims.sub, claims.client_id, ontology.rid, saved.revision,
            scope.snapshot.basisCid, saved.baseRevision, url.searchParams.get('pageSize')];
          return reply(await readScenarioListing(scenarioList, url, context, {
            ...saved, edits: scope.scenarioEdits, linkEdits: scope.scenarioLinkEdits,
          }, cursor, async () => {
            const current = await publishedCarScope(env, saved.branch, loadSnapshot, ontology);
            return { context: carView(ontology, current).context, basisCid: current.snapshot.basisCid,
              revision: current.revision, objectRevisions: current.objectRevisions };
          }));
        }
        const limited = await admitWriteRequest(request, env);
        if (limited) return scenarioWriteLimit(limited);
        if (rebaseScenario) {
          if (url.searchParams.get('preview') !== 'true') return unsupportedQuery();
          if (request.body && (await readCapped(request, 1))?.byteLength !== 0) {
            return error(400, 'INVALID_ARGUMENT', 'InvalidOntologyScenarioRebaseRequest');
          }
          await scenarios.rebase(scenarioRoute[2], async basis => {
            const scope = await publishedCarScope(env, basis.branch, loadSnapshot, ontology);
            const base = scenarioBase(scope);
            if ((basis.edits?.length || basis.linkEdits?.length)
                && (base.basisCid !== basis.basisCid || base.baseRevision !== basis.baseRevision)) {
              try {
                const { context } = carView(ontology, scope);
                const restored = restoreScenarioLinks(scope.snapshot, scope.branch, { ...basis, ...base });
                stageCarScenarioEdits(context.store, [...(restored.edits ?? []), ...(restored.linkEdits ?? [])], context);
              } catch (failure) {
                if (!(failure instanceof StoreError)) throw failure;
                throw new StoreError(409, 'CONFLICT', 'OntologyScenarioRebaseConflict', {
                  scenarioRid: scenarioRoute[2], cause: failure.errorName,
                });
              }
            }
            return base;
          });
          return new Response(null, { status: 204 });
        }
        let body;
        let bodySize = 0;
        try {
          body = await readBoundedJson(request, async (source, limit) => {
            const bytes = await readCapped(source, limit);
            bodySize = bytes?.byteLength ?? 0;
            return bytes;
          }, 4096);
        } catch {
          return error(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
        }
        if (!body || Object.keys(body).some(key => key !== 'base' && key !== 'expireAfter')) {
          return error(400, 'INVALID_ARGUMENT', 'InvalidOntologyScenarioRequest');
        }
        const bytesLimited = await admitWriteBytes(request, env, bodySize);
        if (bytesLimited) return scenarioWriteLimit(bytesLimited);
        const basis = parseScenarioCreate(body, now().getTime());
        const scope = await publishedCarScope(env, basis.branch, loadSnapshot, ontology);
        return reply({ scenarioRid: await scenarios.create({ ...basis, ...scenarioBase(scope) }) });
      }
      const query = carReadQuery(url);
      const pathParts = carObject.slice(2);
      const listing = pathParts[1] === undefined || (pathParts[2] !== undefined && pathParts[3] === undefined);
      const remaining = new URL(query.url);
      remaining.searchParams.delete('select');
      const flags = listing ? ['excludeRid', 'loadOntologyDefinedDerivedProperties', 'snapshot']
        : ['excludeRid', 'loadOntologyDefinedDerivedProperties'];
      const body = objectListingQuery(query.url);
      const allowed = listing ? [...flags, 'pageSize', 'pageToken', 'orderBy'] : flags;
      if (!supportsReadQuery(remaining, allowed) || flags.some(key => remaining.searchParams.has(key)
          && !['true', 'false'].includes(remaining.searchParams.get(key)))) return unsupportedQuery();
      if (staged && wantsSnapshotPage(body)) return unsupportedQuery();
      const scenarioScope = scenarioRid === null ? undefined
        : await scopedScenario(scenarioRid, query.branch, env, scenarios, loadSnapshot);
      const loadScope = () => staged?.read() ?? scenarioScope ?? publishedCarScope(env, query.branch, loadSnapshot, ontology);
      const principal = [claims.sub, claims.client_id, ...(staged ? [staged.id] : []), ...scenarioPageScope(scenarioScope)];
      let loadedScope;
      const result = !staged && listing && wantsSnapshotPage(body)
        ? await consistentPage(body, query.branch, async () => {
          loadedScope = await loadScope();
          return { result: readCarObject(ontology, loadedScope, query.url, pathParts, scenarioRid, body, principal, true), cids: [loadedScope.snapshot.basisCid] };
        }, scenarioScope)
        : readCarObject(ontology, loadedScope = await loadScope(), query.url, pathParts, scenarioRid, body, principal);
      return reply(readTokens && !staged && scopes.includes(readScope)
        ? await readTokens.attach(result, { branch: query.branch, scenarioRid: scenarioRid ?? undefined },
          async () => carView(ontology, loadedScope ?? await loadScope()).context.store)
        : result);
    } catch (failure) {
      if (failure instanceof StoreError) return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
      throw failure;
    }
  }
  if (interfaceRead) {
    if (staged) return error(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
    try {
      const body = interfaceRequest(interfaceRead, url,
        request.method === 'POST' ? await readObjectSetJson(request, readCapped) : undefined);
      if (androidOntology) throw new StoreError(404, 'NOT_FOUND', 'InterfaceTypeNotFound',
        { interfaceType: decodeObjectType(interfaceRead.name) });
      const { branch } = carReadQuery(url);
      const loadScope = () => publishedCarScope(env, branch, loadSnapshot, ontology);
      let loadedScope;
      const loadPage = async (materialize: boolean) => {
        const scope = loadedScope = await loadScope();
        const { context } = carView(ontology, scope);
        const key = [...pageScope(branch), scope.snapshot.basisCid, scope.revision];
        return readInterfaceObjects(interfaceRead, body, context.store.model, context, key, materialize, {
          maxBytes: MAX_CAR_PAGE_RESULT_BYTES, stream: true,
          derived: name => scope.snapshot.registry.objectTypes.find(item => item.id === name)?.derivedProperties,
        });
      };
      const result = wantsSnapshotPage(body)
        ? await consistentPage(body, branch, async () => {
          const result = await loadPage(true) as { data: Record<string, unknown>[] };
          return { result, cids: [loadedScope.snapshot.basisCid] };
        })
        : await loadPage(false);
      return reply(readTokens && interfaceRead.kind !== 'aggregate' && scopes.includes(readScope)
        ? await readTokens.attach(result, { branch, scenarioRid: undefined },
          async () => carView(ontology, loadedScope ?? await loadScope()).context.store)
        : result);
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  if (objectSetRoute) {
    const sets = workerTemporaryObjectSets(openStore, env.FOUNDRY_TEMPORARY_OBJECT_SET_KEY, readCapped,
      claims.sub, androidOntology?.catalog.model.rid ?? ontology.rid, now, requestClient);
    try {
      const query = (loadOperation || createTemporary) && !androidOntology ? carReadQuery(url) : { url, branch: undefined };
      const scope = staged ? await staged.read()
        : scenarioRid === null ? undefined : await scopedScenario(scenarioRid, query.branch, env, subjectScenarios(), loadSnapshot);
      if (getTemporary) {
        validateTemporaryObjectSetQuery(query.url, false);
        return reply(await sets.get(load[2], async definition => {
          if (definition?.type !== 'static' || !Array.isArray(definition.objects)) {
            throw new StoreError(503, 'UNAVAILABLE', 'TemporaryObjectSetsUnavailable');
          }
          const current = await publishedCarScope(env, undefined, loadSnapshot, ontology);
          return { type: 'static', objects: visibleSetObjects(carView(ontology, current).context, definition.objects) };
        }));
      }
      if (createTemporary) {
        validateTemporaryObjectSetQuery(query.url, true);
        const limited = await admitWriteRequest(request, env);
        if (limited) return error(limited[0], limited[0] === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', 'TemporaryObjectSetWriteLimited', limited[2]);
      }
      const operation = createTemporary ? 'createTemporary' : loadOperation;
      const body = objectRead
        ? await directObjectReads[objectRead[3]].read(request, query.url, decodeObjectType(objectRead[2]), readCapped)
        : await readObjectSetRequest(request, query.url, operation, async (source, limit) => {
          const bytes = await readCapped(source, limit);
          if (bytes && createTemporary) {
            const limited = await admitWriteBytes(request, env, bytes.length);
            if (limited) throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'TemporaryObjectSetWriteLimited');
          }
          return bytes;
        });
      if (!createTemporary && body.referenceSigningOptions?.signMediaReferences === true && !readTokens) {
        return error(503, 'UNAVAILABLE', 'MediaReferenceSigningUnavailable');
      }
      const metadataModel = androidOntology ? undefined : snapshotModel(ontology);
      const usesSnapshot = metadataModel && ((set: Record<string, unknown>) =>
        usesSnapshotMetadata(set, metadataModel, ontologySnapshot.apiName));
      const objectSet = objectRead ? body.objectSet
        : await resolveObjectSetReferences(body.objectSet, sets.get, usesSnapshot);
      const resolved = createTemporary ? { objectSet, pageSize: 1 } : { ...body, objectSet };
      if (staged && wantsSnapshotPage(body)) return unsupportedQuery();
      const readOperation = createTemporary ? 'loadObjectsMultipleObjectTypes' : loadOperation;
      const catalog = usesSnapshot?.(objectSet);
      // Snapshot metadata can require a separate block read per RID.
      // Preserve its fan-out bound and the Android catalog's existing limit.
      if ((catalog || androidOntology) && body.objectSet.type === 'static' && !supportsObjectSet(body.objectSet)) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSet');
      }
      if (catalog && !scope && query.branch !== undefined && query.branch !== 'main' && query.branch !== 'master') return unsupportedQuery();
      const cids = new Set<string>();
      const paginated = !createTemporary && !['aggregate', 'aggregateObjects', 'countObjects', 'loadLinks', 'loadLinksByType'].includes(readOperation);
      const snapshot = !staged && paginated && wantsSnapshotPage(body);
      // Bind live traversal to the original request, before replacing references with CID-specific selectors.
      const requestKey = paginated && !snapshot && !objectSearch ? pageRequestKey(pageScope(query.branch, scope), body) : undefined;
      const pagination = (previousPath: string) => {
        // Bind grouped link pages to both the original definition and the
        // authorized view, including the CAR revision and any staged edits.
        if (readOperation === 'loadLinks') return pageRequestKey([...pageScope(query.branch, scope), previousPath], body);
        return requestKey ? { requestKey, previousPath } : previousPath;
      };
      const searchPath = objectSearch
        ? JSON.stringify([url.pathname, claims.sub, claims.client_id, scenarioRid, query.branch, ...(staged ? [staged.id] : [])])
        : undefined;
      let resultScope;
      const evaluatePage = async (materialize: boolean) => {
        const read = materialize ? (cid: string, branch?: string) => {
          cids.add(cid);
          return loadSnapshot(cid, branch);
        } : loadSnapshot;
        if (scope && materialize) cids.add(scope.snapshot.basisCid);
        if (androidOntology) {
          const path = objectLinks ? JSON.stringify(pageScope(query.branch)) : searchPath ?? url.pathname;
          return queryObjectSet(androidOntology.catalog.store, readOperation, resolved, pagination(path), materialize);
        }
        if (catalog) {
          if (usesInterfaceObjectSet(objectSet)) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedMixedObjectSetScopes');
          if (scope) {
            if (readOperation === 'loadLinks' || objectLinks) {
              throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'scenarioRid' });
            }
            const path = searchPath ?? `${url.pathname}|${scenarioRid}|${scope.snapshot.basisCid}`;
            return readSnapshotObjectSet(ontology, readOperation, resolved, pagination(path), scope.snapshot.basisCid,
              cid => cid === scope.snapshot.basisCid ? cid : undefined, () => undefined, () => scope.snapshot, materialize);
          }
          const path = objectLinks ? JSON.stringify([...pageScope(query.branch), approvedSnapshot(env)]) : searchPath ?? url.pathname;
          return readSnapshotObjectSet(ontology, readOperation, resolved, pagination(path), approvedSnapshot(env),
            (cid) => approvedSnapshot(env, cid), (cid) => approvedParent(env, cid), read, materialize);
        }
        const carScope = scope ?? await publishedCarScope(env, query.branch, read, ontology);
        resultScope = carScope;
        const path = objectLinks
          ? JSON.stringify([...pageScope(query.branch), carScope.snapshot.basisCid, carScope.branchName, carScope.revision])
          : searchPath ?? JSON.stringify([url.pathname, scenarioRid, carScope.snapshot.basisCid, carScope.branchName, carScope.revision]);
        return readCarObjectSet(ontology, carScope, readOperation, resolved, pagination(path), materialize, embed, request.signal);
      };
      if (createTemporary) {
        await evaluatePage(false);
        return reply({ objectSetRid: await sets.save(body.objectSet) });
      }
      const result = snapshot ? await consistentPage(body, query.branch, async () => {
        const result = await evaluatePage(true);
        return { result: result as { data: Record<string, unknown>[] }, cids: [...cids] };
      }, scope) : await evaluatePage(false);
      return reply(readTokens && !staged && !androidOntology && !catalog && paginated && scopes.includes(readScope)
        && body.referenceSigningOptions?.signMediaReferences !== false
        ? await readTokens.attach(result, { branch: query.branch, scenarioRid: scenarioRid ?? undefined },
          async () => carView(ontology, resultScope ?? scope ?? await publishedCarScope(env, query.branch, loadSnapshot, ontology)).context.store)
        : result);
    } catch (failure) {
      if (failure instanceof StoreError) return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
      throw failure;
    }
  }
  const builtInQueries = [countSnapshotQuads, forecastAwaiVmQuery, listAwaiPublicResources, getAwaiVmUiPolicy];
  if (queryCatalog) {
    return readCarQueryTypeCatalog({
      route: queryCatalog, url, request, readCapped, ontology, env, loadSnapshot, hostedQueries, builtInQueries,
      android: Boolean(androidOntology), staged, allowsFunction,
      scope: [...pageScope(url.searchParams.get('branch') ?? undefined), ...(functionRids ? [functionRids] : [])],
    });
  }
  if (actionMetadata) {
    return readCarActionMetadata(ontology, approvedSnapshot(env), loadSnapshot, url,
      actionMetadata, request, readCapped, androidOntology?.catalog.model, pageScope(url.searchParams.get('branch') ?? undefined));
  }
  if (androidOntology) {
    try {
      if (objectOutgoing) {
        const [, , objectName, , linkName] = metadata;
        if (!supportsLinkMetadataQuery(url, linkName)) return unsupportedQuery();
        const branch = url.searchParams.get('branch') ?? undefined;
        if (!isMainBranch(branch)) throw new StoreError(404, 'NOT_FOUND', 'OntologyBranchNotFound', { branch });
        const { model, store } = androidOntology.catalog;
        store.type(objectName);
        return outgoingLinkMetadata(url, objectName, linkName,
          linksFrom(model, objectName).map(link => linkTypeSide(model, link)), [model.rid, branch]);
      }
      if (objectBatch) {
        const branch = url.searchParams.get('branch') ?? undefined;
        if (!isMainBranch(branch)) throw new StoreError(404, 'NOT_FOUND', 'OntologyBranchNotFound', { branch });
        return reply(objectMetadataBatch(androidOntology.catalog.model, [], objectBatch, url,
          await readBoundedJson(request, readCapped, 1024 * 1024)));
      }
      if (selectiveMetadata || batchLinks) {
        const { url: options, branch } = carReadQuery(url);
        if (!supportsReadQuery(options)) return unsupportedQuery();
        if (!isMainBranch(branch)) throw new StoreError(404, 'NOT_FOUND', 'OntologyBranchNotFound', { branch });
        const input = await readBoundedJson(request, readCapped, 1024 * 1024);
        const { model } = androidOntology.catalog;
        if (batchLinks) return reply(outgoingLinkBatch(model, input));
        const selected = metadataSelection(input);
        return reply(ontologyFullMetadata(ontologyV2(model, model), model, [],
          { actions: selected.includeActionTypeFullMetadata, datasources: true }, {}, selected));
      }
      const listing = androidListingQuery(url, androidOntology.parts);
      if (listing && wantsSnapshotPage(listing)) {
        return reply(await consistentPage(listing, undefined, async () => ({
          result: await readAndroidOntology(url, androidOntology, listing, true) as { data: Record<string, unknown>[] }, cids: [],
        })));
      }
      const valueTypes = fullOntology ? ontologyValueTypes(publishedValueTypes(), androidOntology.catalog.model.rid) : undefined;
      return reply(await readAndroidOntology(url, androidOntology, listing, false, valueTypes));
    } catch (failure) {
      if (failure instanceof StoreError) return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
      if (failure instanceof SyntaxError || failure instanceof URIError) {
        return error(400, 'INVALID_ARGUMENT', 'InvalidRequest');
      }
      throw failure;
    }
  }
  if (interfaceTypes) {
    return readCarMetadata(ontology, approvedSnapshot(env), loadSnapshot, url, {
      fetchUserAgent: request.headers.get('fetch-user-agent'),
      interfaceName: interfaceTypes[2], outgoing: Boolean(interfaceTypes[3]), linkName: interfaceTypes[4],
    });
  }
  const actionName = action?.[2];
  if (scenarioAction || mainAction) {
    if (scenarioAction && action[3] === 'applyAsync') return unsupportedQuery();
    try {
      const query = carReadQuery(url);
      if (!supportsReadQuery(query.url, action[3] === 'applyWithOverrides' ? ['idempotencyKey'] : [])) return unsupportedQuery();
      if (mainAction) {
        if (claims.client_id !== env.FOUNDRY_MAIN_WRITER_CLIENT_ID || claims.sub !== claims.client_id) {
          return error(403, 'PERMISSION_DENIED', 'PermissionDenied');
        }
        if (!isMainBranch(query.branch)) {
          return error(400, 'INVALID_ARGUMENT', 'OntologyBranchWriteUnsupported', {}, { branch: query.branch });
        }
      }
      const limited = await admitWriteRequest(request, env);
      if (limited) return scenarioWriteLimit(limited);
      const bytes = await readCapped(request, 32 * 1024);
      if (!bytes) return error(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
      let body;
      try {
        body = await readBoundedJson(request, async () => bytes, 32 * 1024);
      } catch {
        return error(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
      }
      if (!body) return error(400, 'INVALID_ARGUMENT', 'InvalidActionRequest');
      const bytesLimited = await admitWriteBytes(request, env, bytes.byteLength);
      if (bytesLimited) return scenarioWriteLimit(bytesLimited);
      const parsed = actionRequest(action[3], body);
      body = parsed.body;
      const key = await actionKeyFor(url, action[3], body.options?.mode === 'VALIDATE_ONLY',
        [claims.sub, claims.client_id, ontology.rid, actionName, scenarioRid]);
      const scenarios = subjectScenarios();
      const plan = scope => {
        const { context } = carView(ontology, scope);
        const sourceAttachments = new Set<string>();
        const sourceMedia = new Set<string>();
        return planCarScenarioAction(context, actionName, body, parsed.batch,
          async rid => {
            if (rid === scenarioRid) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidOntologyScenarioMerge', { scenarioRid: rid });
            const source = await scopedScenario(rid, undefined, env, scenarios, loadSnapshot);
            requireUnrestrictedSnapshot(source.snapshot);
            const base = carView(ontology, { ...source, edits: source.baseEdits, linkEdits: source.baseLinkEdits }).context;
            const changes = carScenarioChanges(base, source.scenarioEdits ?? [], source.scenarioLinkEdits ?? []);
            for (const change of changes.changes) {
              if (!change.after) continue;
              for (const file of rowAttachmentRids(base.store.type(change.objectType), change.after)) {
                if (!source.snapshot.attachments?.has(file) && isPrivateAttachmentRid(file) && await uploads.get(file)) sourceAttachments.add(file);
              }
              for (const reference of rowMediaReferences(base.store.type(change.objectType), change.after)) {
                if (await mediaUploads.fromReference(reference)) {
                  sourceMedia.add(mediaReferenceKey(reference));
                }
              }
            }
            return changes;
          }, async rid => sourceAttachments.has(rid) || canUseAttachment(context.store, scope.snapshot.attachments, uploads, rid),
          false, async reference => sourceMedia.has(mediaReferenceKey(reference))
            || canUseMedia(context.store, scope.snapshot.mediaItems, reference),
        );
      };
      if (mainAction) {
        const writeback = mainWriteback(env, ontology);
        const state = await writeback.load();
        const scope = await publishedCarScope(env, query.branch, loadSnapshot, ontology, state);
        requireUnrestrictedSnapshot(scope.snapshot);
        const bindings = stagedActions.filter(binding => binding.ontology === ontology.rid || binding.ontology === ontology.apiName);
        const binding = bindings.find(candidate => candidate.actionType === actionName);
        const execute = async (operationId?: string | ActionClaim) => {
          if (binding) {
            if (parsed.batch) throw new StoreError(400, 'INVALID_ARGUMENT', 'StagedActionBatchUnsupported');
            return runWorkerStagedAction({
              binding, bindings, body, historyActor, initialScope: scope, state, request, env: publicationConfig, operationId,
              ontology, readCapped, loadSnapshot, canUse: (store, rid) => canUseAttachment(store, scope.snapshot.attachments, uploads, rid),
              canUseMedia: (store, reference) => canUseMedia(store, scope.snapshot.mediaItems, reference),
              protectMedia: mediaUploads.guardRevision,
              read: (nested, nestedUrl, transaction) => serveFoundryOntologies(nested, nestedUrl, publicationConfig,
                readCapped, readSnapshot, importCar, fetchImpl, openStore, now, stagedActions, hostedQueries, transaction),
            });
          }
          const { output, edits, changes, linkEdits } = await plan(scope);
          if (edits.length || linkEdits.length) await writeback.commit(commitBasis(scope, state, edits), edits, changes, linkEdits, operationId,
            historyWrite(scope, actionName, historyActor, { id: ontology.apiName }),
            mediaUploads.guardRevision(carView(ontology, scope).context.store, changes));
          return reply(output);
        };
        if (action[3] === 'applyAsync') {
          const definition = findCarAction(carView(ontology, scope).context.store, actionName);
          if (definition.execution === 'staged' && !binding) throw new StoreError(503, 'UNAVAILABLE', 'StagedActionNotRegistered');
          return reply(await writeback.submit(executionContext, execute));
        }
        if (key) return await runKeyedAction(env.FOUNDRY_SCENARIO_REVISIONS, mainRevisionName(ontology.rid), key, execute);
        return await execute();
      }
      const updateScenario = async (claim?: ActionClaim) => reply(await scenarios.update(scenarioRid, async basis => {
        const scope = await scenarioCarScope(scenarioRid, query.branch, env, basis, loadSnapshot);
        const { output, edits, changes, linkEdits } = await plan(scope);
        if (!edits.length && !linkEdits.length) return { output };
        return {
          guard: mediaUploads.guardRevision(carView(ontology, scope).context.store, changes),
          history: { changes, actor: historyWrite(scope, actionName, historyActor, { id: ontology.apiName }) },
          output, next: {
            ...basis, edits: [...(basis.edits ?? []), ...edits],
            linkEdits: mergeCarLinkEdits(commitBasis(scope, basis, edits).linkEdits ?? [], linkEdits),
          },
        };
      }, claim));
      if (!key) return await updateScenario();
      // Check ownership, visibility and branch before disclosing any previous attempt.
      const basis = await scenarios.get(scenarioRid);
      await scenarioCarScope(scenarioRid, query.branch, env, basis, loadSnapshot);
      return await runKeyedAction(env.FOUNDRY_SCENARIO_REVISIONS, scenarioRid, key, updateScenario);
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  if (actionName) {
    if (actionName !== importCarAction.apiName || action?.[3] !== 'apply') return error(404, 'NOT_FOUND', 'ActionTypeNotFound');
    if (url.search) return unsupportedQuery();
    if (!scopes.includes(writeScope)) {
      return error(403, 'PERMISSION_DENIED', 'PermissionDenied', {
        'www-authenticate': `Bearer error="insufficient_scope", scope="${writeScope}"`,
      });
    }
    if (!env.FOUNDRY_CAR_WRITER_CLIENT_ID || claims.client_id !== env.FOUNDRY_CAR_WRITER_CLIENT_ID
        || claims.sub !== claims.client_id) return error(403, 'PERMISSION_DENIED', 'PermissionDenied');
    return applyImportCar(request, readCapped, importCar, claims.sub);
  }
  const executeBuiltInQuery = (definition, source: Request) => {
    if (definition === forecastAwaiVmQuery) return executeAwaiVmForecast(source, readCapped);
    if (definition === listAwaiPublicResources) return executePublicResourceList(source, readCapped, fetchImpl);
    if (definition === getAwaiVmUiPolicy) return reply({ value: JSON.stringify(uiPolicy) });
    return executeSnapshotCount(source, env, readCapped, loadSnapshot);
  };
  const stagedSqlSnapshot = staged && (async () => {
    const scope = await staged.read();
    const schema = carObjectSetSchema(ontology, branchRegistry(scope.snapshot, scope.branch), MAX_INTERFACE_SCAN_ROWS);
    const tables = carTables(ontology, scope, schema);
    const { store } = schema.view(tables).context;
    return {
      snapshot: { ...scope.snapshot, tables },
      visible: row => {
        const type = row.ontology_type;
        if (typeof type === 'string' && Object.hasOwn(store.model.objectTypes, type)) {
          const column = tables.get(type.toLowerCase())?.pkColumn;
          if (column && row[column] != null) scope.observeObject(type, store.primaryKey(type, row[column]));
        }
        return true;
      },
    };
  });
  const publishedSqlSnapshot = (branch: string | undefined) => async () => {
    const scope = await publishedCarScope(env, branch, loadSnapshot, ontology);
    return { snapshot: { ...scope.snapshot, registry: branchRegistry(scope.snapshot, scope.branch), tables: carTables(ontology, scope) } };
  };
  if (valueType) {
    if (staged) return error(404, 'NOT_FOUND', 'OntologyTransactionNotFound');
    try {
      return reply(readFunctionValueType(valueType, url, publishedValueTypes(), rid => rid === ontology.rid));
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  if (functionExecution || functionRoute) {
    try {
      const owner = JSON.stringify([ontology.rid, claims.sub, claims.client_id ?? null]);
      const coordinator = env.FOUNDRY_EXECUTION_COORDINATOR_URL !== undefined
        || env.FOUNDRY_EXECUTION_COORDINATOR_KEY !== undefined;
      const executionRegistry = () => coordinator
        ? remoteFunctionExecutions(env.FOUNDRY_EXECUTION_COORDINATOR_URL, env.FOUNDRY_EXECUTION_COORDINATOR_KEY, fetchImpl)
        : executions;
      if (functionExecution) {
        if (staged) throw transactionNotFound();
        requireFunctionExecutionPreview(url);
        const registry = executionRegistry();
        if (!registry) throw new StoreError(503, 'UNAVAILABLE', 'FunctionExecutionUnavailable');
        const { id, cancel } = functionExecution;
        if (cancel) return reply(await registry.cancel(id, owner, functionRids));
        const body = await readBoundedJson(request, readCapped, 1024);
        return reply(await registry.result(id, owner, parseFunctionResultTimeout(body), functionRids));
      }
      requireFunctionsQueryPreview(functionRoute, url);
      if (staged || url.searchParams.has('transactionId')) throw transactionNotFound();
      if (functionRoute.kind === 'execute') {
        const input = parseStreamingQueryRequest(await readBoundedJson(request, readCapped, 32 * 1024), false);
        const hosted = hostedQueries?.get([undefined], functionRoute.apiName, input.branch, input);
        if (!hosted || !allowsFunction(hosted.rid)) throw queryNotFound(functionRoute.apiName);
        return reply(await executeQueryFunction(hosted, input.parameters, request.signal));
      }
      if (functionRoute.kind === 'executeAsync') {
        const { apiName, rid, input } = parseAsyncFunction(functionRoute.apiName,
          await readBoundedJson(request, readCapped, 32 * 1024));
        if (rid && !allowsFunction(rid)) throw queryNotFound(rid);
        if (input.ontology !== undefined && input.ontology !== ontology.rid && input.ontology !== ontology.apiName) {
          throw new StoreError(404, 'NOT_FOUND', 'OntologyNotFound');
        }
        const identity = input.ontology === undefined ? [undefined] : [ontology.rid, ontology.apiName];
        const hosted = rid ? hostedQueries?.getByRid([ontology.rid, ontology.apiName], rid, input.branch, input)
          : hostedQueries?.get(identity, apiName, input.branch, input);
        if (hosted) {
          if (!allowsFunction(hosted.rid)) throw queryNotFound(apiName);
          if (isAsyncQuery(hosted)) asyncQueryNeedsStreaming(hosted);
          requireQueryParameters(hosted, input.parameters);
          const registry = executionRegistry();
          if (!registry || !executionContext) throw new StoreError(503, 'UNAVAILABLE', 'FunctionExecutionUnavailable');
          return reply(await registry.submit(owner, { functionRid: hosted.rid, functionVersion: hosted.version },
            async signal => (await executeQueryFunction(hosted, input.parameters, signal)).value,
            task => executionContext.waitUntil(task)));
        }
        if (!rid && input.ontology === undefined) throw queryNotFound(apiName);
        const versions = rid ? functionVersionsByRid(builtInQueries, rid) : builtInQueries;
        const definition = selectStreamingQuery(versions, rid ? versions[0]?.apiName ?? rid : apiName, input);
        if (rid && versions.length && !definition) throw queryNotFound(rid);
        let result: Response | null;
        if (definition) {
          if (!allowsFunction(definition.rid)) throw queryNotFound(apiName);
          if (!isMainBranch(input.branch)) throw new StoreError(404, 'NOT_FOUND', 'OntologyBranchNotFound', { branch: input.branch });
          const source = new Request(request.url, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ parameters: input.parameters }),
          });
          result = await executeBuiltInQuery(definition, source);
        } else {
          result = await handlePublishedSqlFunction({
            request, env, readCapped, loadSnapshot, functionName: apiName, functionRid: rid, isMetadata: false, streaming: input, allowsFunction,
            scopedSnapshot: publishedSqlSnapshot(input.branch),
          });
        }
        if (!result) throw queryNotFound(apiName);
        if (!result.ok) return result;
        return reply({ type: 'completed', value: (await result.json()).value });
      }
      const body = functionRoute.kind === 'batch' ? await readBoundedJson(request, readCapped, 32 * 1024, true) : undefined;
      const catalog = [...(hostedQueries?.catalog ?? []), ...builtInQueries].filter(definition => allowsFunction(definition.rid));
      let published: ReturnType<typeof publishedSqlFunctionScope> | undefined;
      return reply(await readFunctionsQueryMetadata(functionRoute, url, body, catalog, async matches => {
        const { allFns } = await (published ??= publishedSqlFunctionScope({ env, loadSnapshot }));
        return allFns.flatMap(item => {
          if (typeof item?.apiName !== 'string') return [];
          const apiName = item.apiName.trim();
          const rid = item.rid ?? `ri.function-registry.main.function.${apiName}`;
          return allowsFunction(rid) && matches({ apiName, rid }) ? [{ ...ontologySqlFunctionMetadata(publishedSqlDefinition(item)), publishedAt: item.publishedAt }] : [];
        });
      }));
    } catch (failure) {
      if (failure instanceof SyntaxError) return error(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  if (streamingQuery) {
    const name = streamingQuery[1];
    try {
      requireStreamingQueryPreview(url);
      let body;
      try {
        body = await readBoundedJson(request, readCapped, 32 * 1024);
      } catch {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
      }
      const input = parseStreamingQueryRequest(body);
      if (input.ontology !== undefined && input.ontology !== ontology.rid && input.ontology !== ontology.apiName) {
        throw new StoreError(404, 'NOT_FOUND', 'OntologyNotFound');
      }
      if (staged && input.branch !== undefined) throw transactionNotFound();
      const identity = input.ontology === undefined ? [undefined] : [ontology.rid, ontology.apiName];
      const hosted = hostedQueries?.get(identity, name, input.branch, input);
      if (hosted) {
        if (!allowsFunction(hosted.rid)) throw queryNotFound(name);
        if (staged) throw transactionNotFound();
        return new Response(hostedQueryEvents(hosted, input.parameters, request.signal), {
          headers: { 'content-type': FUNCTION_EVENT_STREAM, 'cache-control': 'no-store' },
        });
      }
      if (input.ontology === undefined) throw queryNotFound(name);
      let result;
      if (builtInQueries.some(item => item.apiName === name)) {
        const definition = selectStreamingQuery(builtInQueries, name, input);
        if (!definition || !allowsFunction(definition.rid)) throw queryNotFound(name);
        if (staged) throw transactionNotFound();
        if (!isMainBranch(input.branch)) {
          throw new StoreError(404, 'NOT_FOUND', 'OntologyBranchNotFound', { branch: input.branch });
        }
        const source = new Request(request.url, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ parameters: input.parameters }),
        });
        result = await executeBuiltInQuery(definition, source);
      } else {
        result = await handlePublishedSqlFunction({
          request, env, readCapped, loadSnapshot, functionName: name, isMetadata: false, streaming: input, allowsFunction,
          scopedSnapshot: stagedSqlSnapshot || publishedSqlSnapshot(input.branch),
        });
      }
      if (!result) throw queryNotFound(name);
      const payload = await result.json();
      const event = result.ok ? functionDataEvent(payload.value) : functionErrorEvent(
        payload.errorCode, 'QueryRuntimeError', payload.parameters, payload.errorMessage ?? payload.errorName,
      );
      return new Response(event, { headers: { 'content-type': FUNCTION_EVENT_STREAM, 'cache-control': 'no-store' } });
    } catch (failure) {
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  const functionName = query?.[2] ?? queryType?.[3];
  if (functionName) {
    try {
      const { url: options, branch } = carReadQuery(url);
      if (!supportsReadQuery(options, ['version'])) return unsupportedQuery();
      const selection: OntologyQuerySelection = query ? ontologyQueryExecution(options.searchParams)
        : { kind: 'ontologyQuery', version: options.searchParams.get('version') ?? undefined };
      const hosted = hostedQueries?.get([ontology.rid, ontology.apiName], functionName, branch, selection);
      if (hosted) {
        if (!allowsFunction(hosted.rid)) throw queryNotFound(functionName);
        if (queryType) return reply(hostedOntologyQueryType(hosted));
        if (staged) throw transactionNotFound();
        const body = await readBoundedJson(request, readCapped);
        if (!body) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidQueryParameters');
        const { parameters } = parseStreamingQueryRequest({ parameters: body.parameters }, false);
        return reply(await executeQueryFunction(hosted, parameters, request.signal));
      }
      const definition = builtInQueries.find(item => item.apiName === functionName);
      let metadataSnapshot;
      if (queryType && !staged && !isMainBranch(branch)) {
        const cid = approvedSnapshot(env);
        if (cid) metadataSnapshot = await loadApprovedCar(cid, loadSnapshot, branch);
        const hostedOnBranch = hostedQueries?.ontologyCatalog([ontology.rid, ontology.apiName], branch);
        const overlay = queryTypeBranchOverlay(branch, metadataSnapshot, Boolean(hostedOnBranch?.length));
        if (!overlay || definition) throw queryNotFound(functionName);
      }
      if (definition) {
        if (!allowsFunction(definition.rid) || !selectOntologyQueryVersion([definition], functionName, selection)) throw queryNotFound(functionName);
        if (!isMainBranch(branch)) throw new StoreError(404, 'NOT_FOUND', 'OntologyBranchNotFound', { branch });
        if (queryType) return reply(definition);
        return executeBuiltInQuery(definition, request);
      }
      // Check published Ontology SQL Functions on the configured snapshot or env binding.
      const sqlFnRes = await handlePublishedSqlFunction({
        request, env, readCapped, loadSnapshot, functionName, isMetadata: Boolean(queryType), version: selection, allowsFunction,
        scopedSnapshot: metadataSnapshot ? () => ({ snapshot: metadataSnapshot })
          : stagedSqlSnapshot || (branch !== undefined ? publishedSqlSnapshot(branch) : undefined),
      });
      if (sqlFnRes) return sqlFnRes;
      throw queryNotFound(functionName);
    } catch (failure) {
      if (failure instanceof SyntaxError) return error(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
      if (!(failure instanceof StoreError)) throw failure;
      return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
    }
  }
  if (fullOntology || metadata) {
    const cid = approvedSnapshot(env);
    if (metadata?.[2] === ontologySnapshot.apiName && !objectOutgoing) {
      if (!supportsReadQuery(url)) return unsupportedQuery();
      if (!cid) return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
      const definition = snapshotTypeMetadata();
      return reply(metadata[3] ? definition : definition.objectType);
    }
    let selected: MetadataSelection | undefined;
    if (selectiveMetadata || batchLinks || objectBatch) {
      try {
        const input = await readBoundedJson(request, readCapped, 1024 * 1024);
        if (batchLinks || objectBatch) {
          if (!supportsReadQuery(url, objectBatch === 'getFullMetadataBatch' ? ['branch', 'includeDatasources'] : ['branch'])) return unsupportedQuery();
          const branchName = url.searchParams.get('branch') ?? undefined;
          const snapshot = await loadApprovedCar(cid, loadSnapshot, branchName);
          const branch = scenarioBranch(snapshot, branchName);
          const { model, interfaces } = carObjectSetSchema(ontology, branchRegistry(snapshot, branch), MAX_INTERFACE_SCAN_ROWS);
          if (objectBatch) return reply(objectMetadataBatch(model, interfaces, objectBatch, url, input, snapshotTypeMetadata()));
          return reply(outgoingLinkBatch(model, input, { rid: ontologySnapshot.rid, links: [parentSnapshotLink] }));
        }
        selected = metadataSelection(input);
      } catch (failure) {
        if (failure instanceof SyntaxError || failure instanceof TypeError) return error(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
        if (!(failure instanceof StoreError)) throw failure;
        return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
      }
    }
    return readCarMetadata(ontology, cid, loadSnapshot, url, {
      fetchUserAgent: request.headers.get('fetch-user-agent'),
      objectTypes: Boolean(metadata), objectName: metadata?.[2], fullObject: metadata?.[3] === 'fullMetadata',
      outgoing: objectOutgoing, linkName: metadata?.[4], selected,
      loadQueries: fullOntology ? async (snapshot, branch, requested?: MetadataSelection['queryTypes']) => {
        const { allFns } = await publishedSqlFunctionScope({ env, loadSnapshot, scopedSnapshot: () => ({ snapshot }) });
        const { overlay, sources } = workerQueryTypeSources({ ontology, branch, snapshot, allFns, hostedQueries, builtInQueries, allowsFunction });
        const queries = requested === undefined
          ? Object.fromEntries(queryTypeMetadataEntries(sources))
          : selectedQueryMetadata(requested, queryTypeLookup(sources));
        const valueTypes = requested === undefined ? ontologyValueTypes(publishedValueTypes(), ontology.rid) : {};
        return { overlay, queries, valueTypes };
      } : undefined,
    });
  }
  if (links) {
    if (!supportsSingletonPage(url)) return unsupportedQuery();
    const cid = approvedSnapshot(env, links[2]);
    if (!cid) return error(404, 'NOT_FOUND', 'ObjectNotFound');
    return linkedParent(cid, approvedParent(env, cid), loadSnapshot);
  }
  if (objects) {
    const cid = approvedSnapshot(env, objects[2]) ?? env.FOUNDRY_SNAPSHOT_CID;
    return snapshotObjects(url, cid, objects[2], loadSnapshot);
  }
  const params = [...url.searchParams];
  // List returns the single configured ontology. Accept pageSize as an SDK convention.
  if (params.length && (detail || params.length !== 1 || params[0][0] !== 'pageSize' || !/^[1-9][0-9]{0,2}$/.test(params[0][1]))) {
    return unsupportedQuery();
  }
  try {
    const cid = approvedSnapshot(env);
    const schema = cid && (await loadApprovedCar(cid, loadSnapshot)).blockCids.registry;
    const metadata = ontologyV2(ontology, schema);
    return reply(detail ? metadata : { data: [metadata] });
  } catch (failure) {
    if (!(failure instanceof StoreError)) throw failure;
    return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
  }
}

function approvedParent(env, cid) {
  return cid === env.FOUNDRY_SNAPSHOT_CID ? env.FOUNDRY_PARENT_SNAPSHOT_CID : undefined;
}

function supportsSingletonPage(url: URL) {
  return [...url.searchParams].every(([name, value]) => url.searchParams.getAll(name).length === 1 && (
    (name === 'pageSize' && /^[1-9][0-9]{0,2}$/.test(value)) || (name === 'snapshot' && ['true', 'false'].includes(value))
  ));
}

async function snapshotObjects(url, cid, primaryKey, loadSnapshot) {
  if (!cid) return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
  if (primaryKey && primaryKey !== cid) return error(404, 'NOT_FOUND', 'ObjectNotFound');
  if (primaryKey ? url.search : !supportsSingletonPage(url)) return unsupportedQuery();

  try {
    const object = projectSnapshot(await loadSnapshot(cid));
    return reply(primaryKey ? object : { data: [object], totalCount: '1' });
  } catch (failure) {
    return snapshotError(failure);
  }
}

function projectSnapshot(snapshot) {
  return {
    __apiName: ontologySnapshot.apiName,
    __primaryKey: snapshot.basisCid,
    basisCid: snapshot.basisCid,
    factCount: snapshot.stats.facts,
  };
}

function snapshotError(failure) {
  if (failure instanceof StoreError && ['SnapshotPermissionDenied', 'RestrictedOntologySnapshot'].includes(failure.errorName)) {
    return error(failure.status, failure.errorCode, failure.errorName);
  }
  if (failure?.status === 451) return error(451, 'PERMISSION_DENIED', 'SnapshotUnavailable');
  return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
}

async function loadApprovedCar(cid, loadSnapshot, branch?: SnapshotBranchSelection, scenario?: SnapshotScenarioSelection) {
  if (!cid) throw new StoreError(503, 'UNAVAILABLE', 'SnapshotUnavailable');
  let snapshot;
  try {
    snapshot = await loadSnapshot(cid, branch, scenario);
  } catch (failure) {
    if (failure instanceof StoreError &&
        ['SnapshotPermissionDenied', 'RestrictedOntologySnapshot', 'ScenarioBranchMismatch'].includes(failure.errorName)) throw failure;
    if (failure?.status === 451) throw new StoreError(451, 'PERMISSION_DENIED', 'SnapshotUnavailable');
    throw new StoreError(503, 'UNAVAILABLE', 'SnapshotUnavailable');
  }
  if (snapshot.basisCid !== cid) throw new StoreError(503, 'UNAVAILABLE', 'SnapshotUnavailable');
  return snapshot;
}

function readableDatasetTables(env, snapshotReader, loadSnapshot,
  transactions: ReturnType<typeof datasetTransactionWriter>, cars: ReturnType<typeof datasetTransactionCars>,
  schemas?: DatasetSchemaRegistry,
) {
  const resolver: DatasetResolver = foundryDatasetTables(env.FOUNDRY_SQL_DATASETS, snapshotReader, cid => {
    if (!approvedSnapshot(env, cid)) throw new StoreError(403, 'PERMISSION_DENIED', 'ReadQueryInputsPermissionDenied');
    return loadApprovedCar(cid, loadSnapshot);
  }, env.FOUNDRY_DATASET_REVISIONS ? { published: transactions.published, load: cars.load, getDataset: transactions.getDataset } : undefined,
  schemas ? (resource, selected, range) => fileDatasetSource(resolver, schemas, resource, selected, range) : undefined);
  return resolver;
}

function scenarioWriteLimit(limited) {
  return error(limited[0], limited[0] === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', 'OntologyScenarioWriteLimited', limited[2]);
}

function carReadQuery(url) {
  const branch = url.searchParams.get('branch') ?? undefined;
  if (branch === '' || url.searchParams.getAll('branch').length > 1) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidQueryParameter', { parameter: 'branch' });
  }
  const routed = new URL(url);
  routed.searchParams.delete('scenarioRid');
  routed.searchParams.delete('branch');
  return { url: routed, branch };
}

function decodeObjectType(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPath');
  }
}

function scenarioBranch(snapshot, branch) {
  if (isMainBranch(branch) || matchingPrivateAccessBranch(snapshot, branch)) return undefined;
  requireUnrestrictedSnapshot(snapshot);
  const resolved = findOntologyBranch(snapshot.branches, branch);
  if (!resolved) throw new StoreError(404, 'NOT_FOUND', 'OntologyBranchNotFound', { branch });
  return resolved;
}

function scenarioPageScope(scope?): unknown[] {
  const selected = scope?.snapshot.accessViewScenario;
  return selected ? [[selected.rid, selected.revision, scope.snapshot.basisCid]] : [];
}

async function scopedScenario(rid, requestedBranch, env, scenarios, loadSnapshot) {
  const saved = await scenarios.get(rid);
  return scenarioCarScope(rid, requestedBranch, env, saved, loadSnapshot, { rid, requestedBranch, state: saved });
}

async function scenarioCarScope(rid, requestedBranch, env, saved, loadSnapshot, selection?: SnapshotScenarioSelection) {
  const cid = approvedSnapshot(env, saved.basisCid);
  if (!cid) throw scenarioNotFound(rid);
  const snapshot = await loadApprovedCar(cid, loadSnapshot, undefined, selection);
  if (snapshot.accessViewScenario) {
    return { snapshot, branchName: snapshot.accessViewBranch?.name, revision: snapshot.accessViewScenario.revision,
      linkEdits: snapshot.accessViewLinkEdits };
  }
  requireUnrestrictedSnapshot(snapshot);
  const branch = scenarioBranch(snapshot, saved.branch);
  if (requestedBranch !== undefined && scenarioBranch(snapshot, requestedBranch) !== branch) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'ScenarioBranchMismatch', { branch: requestedBranch });
  }
  saved = restoreScenarioLinks(snapshot, branch, saved);
  const edits = [...(saved.baseEdits ?? []), ...(saved.edits ?? [])];
  const linkEdits = [...(saved.baseLinkEdits ?? []), ...(saved.linkEdits ?? [])];
  return { snapshot, branch, branchName: branch ? saved.branch : undefined, edits,
    linkEdits, baseEdits: saved.baseEdits, scenarioEdits: saved.edits,
    baseLinkEdits: saved.baseLinkEdits, scenarioLinkEdits: saved.linkEdits, revision: saved.revision,
    retainedAfter: saved.retainedAfter };
}

function mainWriteback(env, ontology) {
  return workerMainWriteback(ontology.rid, env.FOUNDRY_MAIN_WRITE_KEY,
    env.FOUNDRY_SCENARIO_REVISIONS, Boolean(env.FOUNDRY_MAIN_WRITER_CLIENT_ID), env[mainPublicationPin]);
}

async function handlePublication(request, config, ontology, claims, scopes, readCapped, loadSnapshot, snapshotReader) {
  const write = request.method === 'PUT';
  if (write && (!scopes.includes(writeScope) || !config.FOUNDRY_PUBLICATION_CLIENT_ID
      || claims.client_id !== config.FOUNDRY_PUBLICATION_CLIENT_ID || claims.sub !== claims.client_id)) {
    return error(403, 'PERMISSION_DENIED', 'PermissionDenied');
  }
  const writeLimited = ([status, , headers]) =>
    error(status, status === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', 'OntologyPublicationWriteLimited', headers);
  try {
    let body;
    if (write) {
      const limited = await admitWriteRequest(request, config);
      if (limited) return writeLimited(limited);
      const bytes = await readCapped(request, 2048);
      if (!bytes) return error(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
      try {
        body = await readBoundedJson(request, async () => bytes, 2048);
      } catch {
        return error(400, 'INVALID_ARGUMENT', 'InvalidOntologyPublicationRequest');
      }
      if (!body || typeof body.basisCid !== 'string' || !body.basisCid
          || (body.expectedRevision !== null && (typeof body.expectedRevision !== 'string' || !body.expectedRevision))
          || Object.keys(body).some(key => key !== 'basisCid' && key !== 'expectedRevision')) {
        return error(400, 'INVALID_ARGUMENT', 'InvalidOntologyPublicationRequest');
      }
      const bytesLimited = await admitWriteBytes(request, config, bytes.byteLength);
      if (bytesLimited) return writeLimited(bytesLimited);
    }
    const name = mainRevisionName(ontology.rid);
    if (!write) {
      const currentEnv = await loadPublicationScope(config, name);
      const basisCid = currentEnv.FOUNDRY_SNAPSHOT_CID;
      if (basisCid && requirePrivateSnapshotReader(config, basisCid, snapshotReader)) await loadApprovedCar(basisCid, loadSnapshot);
      return reply({ basisCid, revision: currentEnv[mainPublicationPin].publication?.revision ?? null });
    }
    if (!approvedSnapshot(config, body.basisCid)) return error(404, 'NOT_FOUND', 'OntologyPublicationSnapshotNotFound');
    const coordinator = publicationCoordinator(config, name);
    let state;
    try {
      state = await coordinator.getMainState();
    } catch {
      throw publicationUnavailable();
    }
    // The operator can recover a publication whose formerly approved CID was revoked.
    const current = { basisCid: state.publication?.basisCid ?? config.FOUNDRY_SNAPSHOT_CID, revision: state.publication?.revision ?? null };
    if (body.expectedRevision !== current.revision) return error(409, 'CONFLICT', 'OntologyPublicationRevisionConflict');

    const snapshot = await loadApprovedCar(body.basisCid, loadSnapshot);
    requireUnrestrictedSnapshot(snapshot);
    const next = {
      basisCid: snapshot.basisCid, revision: crypto.randomUUID(),
      ...(snapshot.parentBasisCid && approvedSnapshot(config, snapshot.parentBasisCid) ? { parentBasisCid: snapshot.parentBasisCid } : {}),
    };
    const candidateEnv = publicationScope(config, { ...state, publication: next });
    try {
      const scope = await publishedCarScope(candidateEnv, undefined, async () => snapshot, ontology);
      carView(ontology, scope);
    } catch (failure) {
      if (!(failure instanceof StoreError) || failure.status >= 500) throw failure;
      return error(409, 'CONFLICT', 'OntologyPublicationIncompatible', {}, { cause: failure.errorName });
    }
    let result;
    try {
      result = await coordinator.compareAndSetPublication(
        current.revision, state.revision?.revision ?? null, next,
      );
    } catch {
      throw publicationUnavailable();
    }
    if (result === 'conflict') return error(409, 'CONFLICT', 'OntologyPublicationRevisionConflict');
    if (result === 'unchanged') return reply(current);
    if (result !== 'committed') throw publicationUnavailable();
    return reply({ basisCid: next.basisCid, revision: next.revision });
  } catch (failure) {
    if (!(failure instanceof StoreError)) throw failure;
    return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
  }
}

function scenarioBase(scope) {
  requireUnrestrictedSnapshot(scope.snapshot);
  return {
    basisCid: scope.snapshot.basisCid, baseEdits: scope.edits, baseLinkEdits: scope.linkEdits, baseRevision: scope.revision,
    baseObjectRevisions: scope.objectRevisions,
  };
}

async function publishedCarScope(env, branchName, loadSnapshot, ontology?, state?) {
  const snapshot = await loadApprovedCar(approvedSnapshot(env), loadSnapshot, branchName);
  const branch = scenarioBranch(snapshot, branchName);
  const scope = { snapshot, branch, branchName: snapshot.accessViewBranch?.name ?? (branch ? branchName : undefined),
    edits: undefined, linkEdits: undefined, revision: undefined, objectRevisions: undefined };
  if (scope.branchName || !ontology) return scope;
  const saved = state ?? await mainWriteback(env, ontology).load();
  if (saved.revision === null) return { ...scope, objectRevisions: {} };
  requireUnrestrictedSnapshot(snapshot);
  const { store } = carView(ontology, scope).context;
  const edits = projectMainEdits(store, saved);
  const restored = restoreSavedLinks(store.model, saved.linkEdits ?? [],
    () => edits.length ? carView(ontology, { ...scope, edits }).context.store : store);
  return {
    ...scope,
    edits: [...edits, ...restored.edits],
    linkEdits: restored.links,
    retainedAfter: restored.retainedAfter,
    revision: saved.revision,
    objectRevisions: mainObjectRevisions(saved),
  };
}

function commitBasis(scope, saved, edits) {
  return scope.retainedAfter ? { ...saved, linkEdits: scope.retainedAfter(edits) } : saved;
}

function branchRegistry(snapshot, branch) {
  return branch?.relations?.length
    ? { ...snapshot.registry, relations: [...snapshot.registry.relations, ...branch.relations] }
    : snapshot.registry;
}

function carTables(ontology, { snapshot, branch, edits, linkEdits }, schema?) {
  const tables = edits?.length ? applyOverlayToTables(snapshot, { ...branch, edits: [...(branch?.edits ?? []), ...edits] })
    : branch ? applyOverlayToTables(snapshot, branch) : snapshot.tables;
  if (!linkEdits?.length && !edits?.some(edit => edit.type === 'deleteObject')) return tables;
  const model = schema ?? carObjectSetSchema(ontology, branchRegistry(snapshot, branch), MAX_INTERFACE_SCAN_ROWS);
  return projectCarLinkTables(tables, model.view(tables, true), linkEdits ?? [], edits ?? []);
}

function visibleSetObjects({ store }: EvalContext, objects: string[]) {
  return objects.filter(rid => {
    const parsed = parseObjectRid(store.model, rid);
    return parsed && Object.hasOwn(store.model.objectTypes, parsed.type)
      && objectRid(store.model, parsed.type, parsed.pk) === rid && store.get(parsed.type, parsed.pk);
  });
}

function carView(ontology, scope) {
  const schema = carObjectSetSchema(ontology, branchRegistry(scope.snapshot, scope.branch), MAX_INTERFACE_SCAN_ROWS);
  const view = schema.view(carTables(ontology, scope, schema), true, scope.snapshot.stats.facts);
  return scope.observe ? { ...view, context: scope.observe(view.context) } : view;
}

async function runWorkerStagedAction({ binding, bindings, operationId, historyActor, body, initialScope, state, request, env, ontology, readCapped, loadSnapshot, canUse, canUseMedia, protectMedia, read }) {
  const transaction = new WorkerStagedTransaction();
  const baseUrl = new URL(request.url).origin;
  const basisCid = initialScope.snapshot.basisCid;
  const readCap = 32 * 1024;
  const nestedKeys = new ActionKeys();
  const actionFor = name => bindings.find(candidate => candidate.actionType === name);
  const rejectScenarioMerge = () => {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'StagedActionScopeUnsupported');
  };
  const publicationConflict = () => new StoreError(409, 'CONFLICT', 'OntologyTransactionConflict', { basisCid });

  async function loadMain() {
    transaction.assertActive();
    const current = await loadPublicationScope(env, mainRevisionName(ontology.rid));
    if (approvedSnapshot(current) !== basisCid) throw publicationConflict();
    const writeback = mainWriteback(current, ontology);
    const saved = await writeback.load();
    const scope = await publishedCarScope(current, undefined, loadSnapshot, ontology, saved);
    return { writeback, saved, scope };
  }

  async function stagedScope() {
    const { saved, scope } = await loadMain();
    const overlay = transaction.overlay(carView(ontology, scope).context.store);
    return {
      ...scope, edits: [...(scope.edits ?? []), ...overlay.edits],
      linkEdits: mergeCarLinkEdits(scope.linkEdits ?? [], overlay.linkEdits),
      revision: [transaction.id, scope.revision, transaction.revision] as StagedScope['revision'],
      observe: context => transaction.observe(context, saved),
      observeObject: transaction.observeObjects(saved),
      saved,
    };
  }

  const readStage: StagedRead = { id: transaction.id, read: stagedScope };
  const currentView = async () => {
    const scope = await stagedScope();
    return { context: carView(ontology, scope).context, saved: scope.saved };
  };
  const stageRequest = (plan, active) => transaction.stage(currentView, plan, async ({ store }, changes) => {
    await validateStagedAttachments(store, changes, rid => canUse(store, rid));
    await validateStagedMedia(store, changes, reference => canUseMedia(store, reference));
  }, active);
  const validate = (context, name, input, caller: WorkerStagedAction | 'registered') => planCarScenarioAction(
    context, name, input, false, rejectScenarioMerge, rid => canUse(context.store, rid), caller === 'registered',
    reference => canUseMedia(context.store, reference),
    caller === 'registered' ? undefined : edit => requireNestedEdit(context, caller, edit),
  );
  const runs = new Set<string>();

  async function invoke(registered: WorkerStagedAction, values) {
    transaction.assertActive();
    if (runs.has(registered.actionType) || runs.size >= 16) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidNestedStagedAction');
    }
    if (bindings.filter(candidate => candidate.actionType === registered.actionType).length !== 1) {
      throw new StoreError(503, 'UNAVAILABLE', 'StagedActionRegistrationInvalid');
    }
    const token = crypto.randomUUID();
    let active = true;
    const scopedFetch: typeof fetch = async (input, init) => {
      try {
        transaction.assertActive();
        if (!active) throw transactionNotFound();
        const source = new Request(input, init);
        const url = new URL(source.url);
        if (url.origin !== baseUrl || url.username || url.password
            || source.headers.get('authorization') !== `Bearer ${token}`) throw transactionNotFound();
        if (STREAMING_QUERY_ROUTE.test(url.pathname)) {
          const ids = url.searchParams.getAll('transactionId');
          if (ids.length !== 1 || ids[0] !== transaction.id) throw transactionNotFound();
          const headers = new Headers(source.headers);
          headers.set('authorization', request.headers.get('authorization'));
          const response = await read(new Request(source, { headers }), url, readStage);
          if (!active) throw transactionNotFound();
          return response;
        }
        const [, api, version, collection, selector, route, name, operation, ...tail] = url.pathname.split('/');
        if (api !== 'api' || version !== 'v2' || collection !== 'ontologies'
            || ![ontology.apiName, ontology.rid].includes(selector)
            || url.searchParams.has('scenarioRid') || url.searchParams.has('branch')) {
          throw transactionNotFound();
        }
        if (route === 'transactions') {
          if (name !== transaction.id || operation !== 'edits' || tail.length) throw transactionNotFound();
          if (source.method !== 'POST') return error(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed', { allow: 'POST' });
          if (!supportsReadQuery(url)) return unsupportedQuery();
          const input = await readBoundedJson(source, readCapped, readCap);
          await stageRequest(context => transactionEdits(context, registered, input), () => active);
          return reply({});
        }
        const ids = url.searchParams.getAll('transactionId');
        if (ids.length > 1 || (ids.length === 1 && ids[0] !== transaction.id)) throw transactionNotFound();
        url.searchParams.delete('transactionId');
        if (route === 'actions') {
          if (source.method !== 'POST' || tail.length) throw transactionNotFound();
          if (!supportsReadQuery(url, operation === 'applyWithOverrides' ? ['idempotencyKey'] : [])) return unsupportedQuery();
          if (!['apply', 'applyWithOverrides'].includes(operation) || !registered.invokeActions?.includes(name)
              || name === importCarAction.apiName) {
            return error(403, 'PERMISSION_DENIED', 'TransactionActionNotPermitted', {}, { actionType: name });
          }
          const { body: input } = actionRequest(operation, await readBoundedJson(source, readCapped, readCap));
          const key = await actionKeyFor(url, operation, input.options?.mode === 'VALIDATE_ONLY', [transaction.id, name]);
          const claim = key && nestedKeys.reserve(key);
          try {
            const nested = actionFor(name);
            let output;
            if (nested) {
              const { context } = await currentView();
              const checked = await validateRegistered(context, nested, input);
              output = checked.output;
              if (output.validation?.result !== 'VALID' || input.options?.mode === 'VALIDATE_ONLY') return reply(output);
              output = { ...output, returnValue: await invoke(nested, checked.values) };
            } else {
              await stageRequest(async context => {
                const plan = await validate(context, name, input, registered);
                output = plan.output;
                return [...plan.edits, ...plan.linkEdits];
              }, () => active);
            }
            if (claim && output.validation?.result === 'VALID') {
              nestedKeys.complete(claim);
              output = { ...output, operationId: claim.id };
            }
            return reply(output);
          } finally {
            if (claim) nestedKeys.release(claim);
          }
        }
        if (!['objects', 'objectSets', 'objectTypes', 'interfaceTypes', 'actionTypes', 'queries', 'queryTypes'].includes(route)
            || (route === 'objectSets' && !objectSetRead(['objectSets', name]))) throw transactionNotFound();
        const headers = new Headers(source.headers);
        headers.set('authorization', request.headers.get('authorization'));
        const response = await read(new Request(source, { headers }), url, readStage);
        if (!active) throw transactionNotFound();
        return response;
      } catch (failure) {
        if (failure instanceof StoreError) return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
        if (failure instanceof SyntaxError || failure instanceof TypeError) return error(400, 'INVALID_ARGUMENT', 'InvalidRequest');
        throw failure;
      }
    };
    runs.add(registered.actionType);
    try {
      const output = await registered.execute({
        baseUrl, ontologyRid: ontology.rid, transactionId: transaction.id, token, fetch: scopedFetch,
      }, values);
      const wire = JSON.stringify(output);
      return wire === undefined ? undefined : JSON.parse(wire);
    } catch (failure) {
      transaction.fail();
      if (failure instanceof StoreError) throw failure;
      throw new StoreError(500, 'INTERNAL', 'StagedActionExecutionFailed');
    } finally {
      active = false;
      runs.delete(registered.actionType);
    }
  }

  function validateRegistered(context, registered: WorkerStagedAction, input) {
    if (findCarAction(context.store, registered.actionType).execution !== 'staged') {
      throw new StoreError(503, 'UNAVAILABLE', 'StagedActionRegistrationInvalid');
    }
    return validate(context, registered.actionType, input, 'registered');
  }

  try {
    const initial = transaction.observe(carView(ontology, initialScope).context, state);
    const checked = await validateRegistered(initial, binding, body);
    if (checked.output.validation?.result !== 'VALID' || body.options?.mode === 'VALIDATE_ONLY') return reply(checked.output);
    const result = await invoke(binding, checked.values);
    const output = { ...checked.output, returnValue: result };
    if (!transaction.hasEdits) return reply(output);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const { writeback, saved, scope } = await loadMain();
      const { context } = carView(ontology, scope);
      const prepared = transaction.prepareCommit(context, saved);
      try {
        await writeback.commit(commitBasis(scope, saved, prepared.edits),
          prepared.edits, prepared.changes, prepared.linkEdits, operationId,
          historyWrite(scope, binding.actionType, historyActor, context.store.model), protectMedia(context.store, prepared.changes));
      } catch (failure) {
        if (failure instanceof StoreError && failure.errorName === 'OntologyWritebackRevisionConflict') continue;
        throw failure;
      }
      const edits = editsResponse(context.store.model, prepared.changes, body.options?.returnEdits,
        prepared.linkChanges.map(edit => wireCarLink(context.store.model, edit)));
      return reply(edits ? { ...output, edits } : output);
    }
    throw new StoreError(409, 'CONFLICT', 'OntologyTransactionConflict');
  } finally {
    transaction.close();
  }
}

function readCarObject(ontology, scope, url, pathParts, scenarioRid, body, principal, materialize = false) {
  let typeName, primaryKey, linkName, targetKey;
  try {
    [typeName, primaryKey, linkName, targetKey] = pathParts.map(part => part === undefined ? undefined : decodeURIComponent(part));
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPath');
  }
  const { context: { store, followLink } } = carView(ontology, scope);
  const { model } = store;
  const type = store.type(typeName);
  let row;
  if (primaryKey !== undefined) {
    const key = store.primaryKey(type.apiName, primaryKey);
    row = store.get(type.apiName, key);
    if (!row) throw new StoreError(404, 'NOT_FOUND', 'ObjectNotFound', objectNotFoundParameters(type, key));
  }
  const link = linkName === undefined ? undefined : findLink(model, typeName, linkName);
  const resultType = link?.targetType ?? typeName;
  let fields = selection(model, [resultType], body);
  if (!fields && (body.derivedProperties === 'false' || (primaryKey === undefined && body.derivedProperties === null))) {
    const derived = scope.snapshot.registry.objectTypes.find(item => item.id === resultType)?.derivedProperties ?? {};
    fields = Object.entries(model.objectTypes[resultType].properties)
      .filter(([name, property]) => !Object.hasOwn(derived, name) && property.dataType.type !== 'vector').map(([name]) => name);
  }
  const { excludeRid, orderBy, pageSize, pageToken } = body;
  const wire = value => wireObject(model, resultType, value, fields, excludeRid);
  if (!link && row) return wire(row);

  const targets = link ? followLink(link, row) : store.all(typeName);
  if (targetKey !== undefined) {
    const wanted = pkKey(store.primaryKey(resultType, targetKey));
    const pk = model.objectTypes[resultType].primaryKey;
    const target = targets.find(value => pkKey(value[pk]) === wanted);
    if (!target) throw new StoreError(404, 'NOT_FOUND', 'LinkedObjectNotFound', { linkType: linkName, primaryKey: targetKey });
    return wire(target);
  }
  const ordered = order(targets.map(row => ({ type: resultType, row })), model, orderBy);
  const pageContext = [url.pathname, ontology.rid, principal, scope.branchName, scenarioRid,
    body.select, body.derivedProperties, orderBy, excludeRid, pageSize ?? null];
  // Accept an older live cursor only while its original CAR and edit revision are current.
  const previousContext = [url.pathname, scope.snapshot.basisCid, scope.branchName, scenarioRid,
    scope.revision, fields, orderBy, excludeRid, pageSize ?? null];
  const result = materialize ? { data: ordered } : page(ordered, pageSize, pageToken, pageContext, previousContext);
  return { ...result, totalCount: String(ordered.length), data: projectSnapshotRows(result.data, hit => wire(hit.row), materialize) };
}

async function readCarObjectSet(ontology, scope, operation, body, pagination, materialize: boolean,
  embed: QueryEmbedding, signal: AbortSignal) {
  const { context, sourceTable, sqlRow, orderedBase } = carView(ontology, scope);
  const { store } = context;
  if (operation === 'loadLinksByType') {
    return loadBulkObjectLinks(store.model, store, body.objectSet.objectType, body.bulkLinks, pagination, context.followLink);
  }
  if (operation === 'searchObjects' || operation === 'aggregateObjects') validateSearchFields(store, body.objectSet);
  const markings = scope.snapshot.propertyMarkings;
  const pageFor = (result: Parameters<typeof loadObjectsPage>[1]) => loadObjectsPage(store.model, result, body, pagination, operation, materialize, markings && ((hit, property, element) => {
    const column = sourceTable(hit.type).pkColumn;
    const original = sqlRow(hit.row);
    return column && original ? markings(hit.type, original[column], property, element) : undefined;
  }), { maxBytes: MAX_CAR_PAGE_RESULT_BYTES, stream: true, verifiedFactBytes: scope.snapshot.packedFacts?.size });
  if (!scope.observe && body.objectSet.type === 'base'
      && (operation === 'loadObjects' || operation === 'loadObjectsMultipleObjectTypes' || operation === 'loadObjectsOrInterfaces')) {
    const name = body.objectSet.objectType;
    const hits = orderedBase(name, body.orderBy);
    if (hits) return pageFor({ types: new Set([name]), hits });
  }
  await prepareTextNeighbors(body.objectSet, context, embed, signal);
  const result = evaluateObjectSet(body.objectSet, context);
  if (operation === 'countObjects') return { count: result.hits.length };
  if (operation === 'aggregate' || operation === 'aggregateObjects') return aggregate(result, store.model, body);
  if (operation === 'loadLinks') {
    if (result.scope) throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedObjectSetInterface');
    return loadObjectLinksPage(store.model, store, result.hits, body, pagination, context.followLink);
  }
  if (operation === 'searchObjects' && body.loadOntologyDefinedDerivedProperties !== true
      && !body.select?.length && !body.selectV2?.length) {
    const [typeName] = result.types;
    const derived = scope.snapshot.registry.objectTypes.find(type => type.id === typeName)?.derivedProperties;
    if (derived && typeName) body = { ...body,
      select: Object.entries(store.model.objectTypes[typeName].properties)
        .filter(([name, property]) => !Object.hasOwn(derived, name) && property.dataType.type !== 'vector').map(([name]) => name) };
  }
  return pageFor(result);
}

function queryTypeBranchOverlay(branch, snapshot, hasHostedQueries) {
  if (isMainBranch(branch)) return undefined;
  const overlay = matchingPrivateAccessBranch(snapshot, branch) ?? findOntologyBranch(snapshot?.branches, branch);
  if (!overlay && !hasHostedQueries) throw new StoreError(404, 'NOT_FOUND', 'OntologyBranchNotFound', { branch });
  return overlay;
}

function workerQueryTypeSources({ ontology, branch, snapshot, allFns, hostedQueries, builtInQueries, allowsFunction }) {
  const main = isMainBranch(branch);
  const hosted = hostedQueries?.ontologyCatalog([ontology.rid, ontology.apiName], branch) ?? [];
  const overlay = queryTypeBranchOverlay(branch, snapshot, hosted.length > 0);
  const sqlVisible = main || Boolean(overlay);
  const reserved = new Set(builtInQueries.map(definition => definition.apiName));
  const sql = sqlVisible ? allFns.flatMap(definition => {
    if (typeof definition?.apiName !== 'string' || (!main && reserved.has(definition.apiName))) return [];
    return [{ ...definition, rid: definition.rid ?? `ri.function-registry.main.function.${definition.apiName}` }];
  }) : [];
  const sources = [
    { entries: queryTypeEntries(hosted.filter(definition => allowsFunction(definition.rid)), hostedOntologyQueryType) },
    { entries: main ? queryTypeEntries(builtInQueries.filter(definition => allowsFunction(definition.rid)),
      definition => ({ ...definition, typeReferences: definition.typeReferences ?? {} })) : [] },
    { entries: queryTypeEntries(sql.filter(definition => allowsFunction(definition.rid)), definition => {
      try {
        return ontologySqlFunctionMetadata(defineOntologySqlFunction(definition));
      } catch (failure) {
        if (failure instanceof SqlError) return undefined;
        throw failure;
      }
    }), missingSemanticVersion: 'first' as const },
  ];
  return { overlay, sources };
}

async function readCarQueryTypeCatalog({
  route, url, request, readCapped, ontology, env, loadSnapshot, hostedQueries, builtInQueries, android, staged, scope, allowsFunction,
}) {
  try {
    validateQueryTypeCatalogQuery(route, url);
    const branch = url.searchParams.get('branch') ?? undefined;
    if (staged && branch !== undefined) throw transactionNotFound();
    const requests = route.kind === 'batch'
      ? queryTypeBatchRequest(await readBoundedJson(request, readCapped, 128 * 1024)) : undefined;
    const main = isMainBranch(branch);
    if (android) {
      if (!main) throw new StoreError(404, 'NOT_FOUND', 'OntologyBranchNotFound', { branch });
      return reply(readQueryTypeCatalog([], url, scope, requests));
    }
    const { snapshot, allFns } = await publishedSqlFunctionScope({
      env, loadSnapshot, branch, scopedSnapshot: staged ? () => staged.read() : undefined,
    });
    const { sources } = workerQueryTypeSources({ ontology, branch, snapshot, allFns, hostedQueries, builtInQueries, allowsFunction });
    return reply(readQueryTypeCatalog(sources, url, [...scope, snapshot?.basisCid], requests));
  } catch (failure) {
    if (failure instanceof SyntaxError) return error(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    if (!(failure instanceof StoreError)) throw failure;
    return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
  }
}

async function readCarActionMetadata(ontology, cid, loadSnapshot, url, route, request, readCapped, catalogModel, pageScope) {
  try {
    const { branch } = carReadQuery(url);
    const types = actionMetadataQuery(url, route);
    let body: unknown;
    if (route.method === 'POST') {
      try {
        body = await readBoundedJson(request, readCapped, 128 * 1024);
      } catch (failure) {
        if (failure instanceof SyntaxError || failure instanceof TypeError) return error(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
        throw failure;
      }
    }
    const main = isMainBranch(branch);
    const builtIns = main && !catalogModel ? [importCarAction] : [];
    const context = route.kind === 'search' ? [...pageScope, cid] : [url.pathname, cid, branch, url.searchParams.get('pageSize')];
    let model = catalogModel;
    if (route.kind === 'get' && builtIns.some(action => action[route.field === 'actionType' ? 'apiName' : 'rid'] === route.key)) {
      return reply(readActionMetadata(route, url, undefined, builtIns, context, true, types));
    }
    if (!catalogModel && cid) {
      const snapshot = await loadApprovedCar(cid, loadSnapshot, branch);
      const overlay = scenarioBranch(snapshot, branch);
      ({ model } = carObjectSetSchema(ontology, branchRegistry(snapshot, overlay), MAX_INTERFACE_SCAN_ROWS));
    } else if (!main) {
      throw new StoreError(404, 'NOT_FOUND', 'OntologyBranchNotFound', { branch });
    }
    return reply(readActionMetadata(route, url, model, builtIns, context, true, types, body));
  } catch (failure) {
    if (!(failure instanceof StoreError)) throw failure;
    return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
  }
}

function supportsLinkMetadataQuery(url: URL, linkName?: string) {
  return supportsReadQuery(url, linkName ? ['branch'] : ['branch', 'pageSize', 'pageToken']);
}

function outgoingLinkMetadata<T extends { apiName: string }>(
  url: URL, objectType: string, linkName: string | undefined, links: T[], scope: unknown[],
) {
  if (linkName) {
    const definition = links.find(link => link.apiName === linkName);
    return definition ? reply(definition) : error(404, 'NOT_FOUND', 'LinkTypeNotFound', {}, { objectType, linkType: linkName });
  }
  const size = url.searchParams.get('pageSize');
  return reply(page(links.sort((a, b) => a.apiName.localeCompare(b.apiName)), size, url.searchParams.get('pageToken'),
    [url.pathname, size, ...scope]));
}

async function readCarMetadata(ontology, cid, loadSnapshot, url, {
  interfaceName, outgoing, linkName, objectTypes, objectName, fullObject, selected, loadQueries, fetchUserAgent,
}) {
  const paginated = !loadQueries && (outgoing ? !linkName : !interfaceName && !objectName);
  const supported = selected ? ['branch'] : loadQueries ? ['branch', 'includeActionTypeFullMetadata', 'includeDatasources']
    : paginated ? ['pageSize', 'pageToken', 'branch'] : ['branch'];
  if (!supportsReadQuery(url, supported)) return unsupportedQuery();
  try {
    const branchName = url.searchParams.get('branch') ?? undefined;
    const snapshotLinks = outgoing && objectName === ontologySnapshot.apiName;
    if (snapshotLinks && isMainBranch(branchName)) {
      if (!cid) return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
      return outgoingLinkMetadata(url, objectName, linkName, [parentSnapshotLink], [cid, branchName]);
    }
    const snapshot = await loadApprovedCar(cid, loadSnapshot, branchName);
    const queryMetadata = loadQueries && await loadQueries(snapshot, branchName, selected?.queryTypes);
    const branch = queryMetadata ? queryMetadata.overlay : scenarioBranch(snapshot, branchName);
    const { model, interfaces } = carObjectSetSchema(ontology, branchRegistry(snapshot, branch), MAX_INTERFACE_SCAN_ROWS);
    if (queryMetadata) {
      const metadata = ontologyV2(ontology, snapshot.blockCids.registry);
      const flags = selected ? { actions: selected.includeActionTypeFullMetadata, datasources: true } : metadataOptions(url);
      return reply(ontologyFullMetadata(metadata, model, interfaces, flags, {
        objects: { [ontologySnapshot.apiName]: snapshotTypeMetadata() },
        actions: !selected || isMainBranch(branchName) ? { [importCarAction.apiName]: importCarAction } : {},
        queries: queryMetadata.queries, valueTypes: queryMetadata.valueTypes,
      }, selected));
    }
    if (objectName) {
      if (snapshotLinks) {
        return outgoingLinkMetadata(url, objectName, linkName, [parentSnapshotLink], [cid, branchName]);
      }
      if (!Object.hasOwn(model.objectTypes, objectName)) {
        return error(404, 'NOT_FOUND', 'ObjectTypeNotFound', {}, { objectType: objectName });
      }
      const type = model.objectTypes[objectName];
      if (outgoing) {
        return outgoingLinkMetadata(url, objectName, linkName,
          linksFrom(model, objectName).map(link => linkTypeSide(model, link)), [cid, branchName]);
      }
      return fullObject
        ? reply(fullMetadata(model, type, interfaces, { fetchUserAgent }), 200, { vary: 'Fetch-User-Agent' })
        : reply(objectTypeV2(model, type));
    }
    const scope = interfaceName ? requireInterface(interfaces, interfaceName) : undefined;
    if (scope && !outgoing) return reply(runtimeInterfaceMetadata(scope, fetchUserAgent), 200, { vary: 'Fetch-User-Agent' });
    if (scope && linkName) return reply(requireInterfaceLink(scope, linkName));
    const size = url.searchParams.get('pageSize');
    const token = url.searchParams.get('pageToken');
    const context = [url.pathname, cid, size];
    if (url.searchParams.has('branch')) context.push(url.searchParams.get('branch'));
    if (objectTypes) {
      const types = {
        ...Object.fromEntries(Object.values(model.objectTypes).map(type => [type.apiName, objectTypeV2(model, type)])),
        [ontologySnapshot.apiName]: snapshotTypeMetadata().objectType,
      };
      return reply(page(Object.values(types).sort((a, b) => a.apiName.localeCompare(b.apiName)), size, token, context));
    }
    if (scope) {
      const links = [...scope.links.values()].sort((a, b) => a.apiName.localeCompare(b.apiName));
      return reply(page(links, size, token, context));
    }
    const scopes = [...interfaces].sort((a, b) => a.type.apiName.localeCompare(b.type.apiName));
    const result = page(scopes, size, token, context);
    return reply({ ...result, data: result.data.map(interfaceMetadata) });
  } catch (failure) {
    if (!(failure instanceof StoreError)) throw failure;
    return error(failure.status, failure.errorCode, failure.errorName, {}, failure.parameters);
  }
}

function emptyPage() {
  return reply({ data: [], totalCount: '0' });
}

async function linkedParent(cid, approvedParentCid, loadSnapshot) {
  if (!cid) return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
  try {
    const child = await loadSnapshot(cid);
    if (!approvedParentCid || child.parentBasisCid !== approvedParentCid) return emptyPage();
    const parent = projectSnapshot(await loadSnapshot(approvedParentCid));
    return reply({ data: [parent], totalCount: '1' });
  } catch (failure) {
    return snapshotError(failure);
  }
}

function unsupportedQuery() {
  return error(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
}

async function readBoundedJson(request, readCapped, cap = 4096, allowArray = false) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return null;
  const bytes = await readCapped(request, cap);
  if (!bytes) return null;
  const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  return body && typeof body === 'object' && (allowArray || !Array.isArray(body)) ? body : null;
}

async function executeAwaiVmForecast(request, readCapped) {
  try {
    const body = await readBoundedJson(request, readCapped);
    const scenario = body?.parameters?.scenarioJson;
    if (Object.keys(body).length !== 1 || Object.keys(body.parameters).length !== 1
        || typeof scenario !== 'string' || scenario.length > 4096) return unsupportedQuery();
    return reply({ value: JSON.stringify(forecastAwaiVm(JSON.parse(scenario))) });
  } catch {
    return error(400, 'INVALID_ARGUMENT', 'InvalidQueryParameters');
  }
}

async function executePublicResourceList(request, readCapped, fetchImpl) {
  let pathPrefix;
  try {
    const body = await readBoundedJson(request, readCapped);
    pathPrefix = body?.parameters?.pathPrefix;
    if (Object.keys(body).length !== 1 || Object.keys(body.parameters).length !== 1
        || typeof pathPrefix !== 'string' || !/^\/[A-Za-z0-9/._{}%-]{0,180}$/.test(pathPrefix)) {
      return unsupportedQuery();
    }
  } catch {
    return error(400, 'INVALID_ARGUMENT', 'InvalidQueryParameters');
  }

  try {
    const response = await fetchImpl('https://awai.network/network/public-resources.json', {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      throw new Error('Public resource registry unavailable');
    }
    const bytes = await readCapped(response, 262_144);
    if (!bytes) throw new Error('Public resource registry exceeds limit');
    const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (manifest.schema !== 'awai.public.site.manifest.v1' || manifest.origin !== 'https://awai.network'
        || !Array.isArray(manifest.resources) || manifest.resources.length > 1000
        || manifest.resources.some(resource => typeof resource?.path !== 'string' || !resource.path.startsWith('/'))) {
      throw new Error('Invalid public resource registry');
    }
    return reply({ value: JSON.stringify({
      schema: manifest.schema,
      origin: manifest.origin,
      resources: manifest.resources.filter(resource => resource.path.startsWith(pathPrefix)),
    }) });
  } catch {
    return error(503, 'UNAVAILABLE', 'PublicResourceRegistryUnavailable');
  }
}

async function executeSnapshotCount(request, env, readCapped, loadSnapshot) {
  let body;
  try {
    body = await readBoundedJson(request, readCapped);
  } catch {
    return error(400, 'INVALID_ARGUMENT', 'InvalidQueryParameters');
  }
  const parameters = body?.parameters;
  if (!body || Object.keys(body).length !== 1 || !parameters || typeof parameters.basisCid !== 'string'
      || Object.keys(parameters).length !== 1) return error(400, 'INVALID_ARGUMENT', 'InvalidQueryParameters');
  if (!env.FOUNDRY_SNAPSHOT_CID) return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
  const cid = approvedSnapshot(env, parameters.basisCid);
  if (!cid) return error(404, 'NOT_FOUND', 'ObjectNotFound');
  try {
    return reply({ value: (await loadSnapshot(cid)).stats.quads });
  } catch (failure) {
    return snapshotError(failure);
  }
}

async function applyImportCar(request, readCapped, importCar, subject) {
  let body;
  try {
    body = await readBoundedJson(request, readCapped, maxCarBase64 + 4096);
  } catch {
    return error(400, 'INVALID_ARGUMENT', 'InvalidActionParameters');
  }
  const encoded = body?.parameters?.carBase64;
  const options = body?.options ?? {};
  const mode = options.mode ?? 'VALIDATE_AND_EXECUTE';
  if (!body || Object.keys(body).some(key => key !== 'parameters' && key !== 'options')
      || typeof encoded !== 'string' || Object.keys(body.parameters).length !== 1
      || !encoded.length || encoded.length > maxCarBase64 || encoded.length % 4 !== 0
      || !/^[a-zA-Z0-9+/]+={0,2}$/.test(encoded)
      || typeof options !== 'object' || Array.isArray(options)
      || Object.keys(options).some(key => key !== 'mode' && key !== 'returnEdits')
      || !['VALIDATE_AND_EXECUTE', 'VALIDATE_ONLY'].includes(mode)
      || (options.returnEdits !== undefined && options.returnEdits !== 'NONE')) {
    return error(400, 'INVALID_ARGUMENT', 'InvalidActionParameters');
  }
  const car = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
  if (car.length > maxActionCarBytes) return error(413, 'INVALID_ARGUMENT', 'CarTooLarge');
  const headers = new Headers({ 'content-type': 'application/vnd.ipld.car' });
  for (const name of ['cf-connecting-ip', 'yataverse-request-id']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const carRequest = new Request(request.url, { method: 'POST', headers, body: car });
  const response = await importCar(carRequest, { subject, validateOnly: mode === 'VALIDATE_ONLY' });
  if (!response.ok) {
    const status = response.status;
    if (status === 429) return error(status, 'RATE_LIMITED', 'TooManyRequests', { 'retry-after': '60' });
    if (status >= 500) return error(status, 'UNAVAILABLE', 'CarImportUnavailable');
    if (status === 409) return error(status, 'CONFLICT', 'CarImportConflict');
    return error(status, 'INVALID_ARGUMENT', 'InvalidCar');
  }
  const validation = { result: 'VALID', submissionCriteria: [], parameters: {} };
  if (mode === 'VALIDATE_ONLY') return reply({ validation });
  const { receiptCid } = await response.json();
  return reply({ validation }, 200, { 'yataverse-receipt-cid': receiptCid });
}

function usesSnapshotMetadata(set, model, apiName) {
  switch (set.type) {
    case 'base': return set.objectType === apiName;
    case 'static': return set.objects.some(rid => parseObjectRid(model, rid)?.type === apiName);
    case 'asType': return set.entityType === apiName || usesSnapshotMetadata(set.objectSet, model, apiName);
    case 'filter': case 'searchAround': case 'interfaceLinkSearchAround': case 'asBaseObjectTypes': case 'withProperties': case 'nearestNeighbors':
      return usesSnapshotMetadata(set.objectSet, model, apiName);
    case 'union': case 'intersect': case 'subtract':
      return set.objectSets.some(child => usesSnapshotMetadata(child, model, apiName));
    default: return false;
  }
}

async function handleExecuteOntologySql({ request, url, env, ontology, readCapped, loadSnapshot, openStore, now, subject, requestClient }) {
  try {
    requireOntologySqlPreview(url.searchParams);
    let body;
    try {
      body = await readBoundedJson(request, readCapped, ONTOLOGY_SQL_BODY_LIMIT);
    } catch {
      return error(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    }
    let sqlRequest = parseOntologySqlRequest(body);
    const scenarioRid = sqlRequest.scenarioRid;
    const requestedBranch = sqlRequest.branch;
    const identifier = sqlRequest.ontologyIdentifier;
    const catalog = identifier ? androidOntologyByIdentifier(identifier) : undefined;
    if (identifier !== undefined && !catalog && identifier !== ontology.apiName && identifier !== ontology.rid) {
      return error(404, 'NOT_FOUND', 'OntologyNotFound');
    }
    if (catalog && scenarioRid !== undefined) throw scenarioNotFound(scenarioRid);
    let scope;
    if (scenarioRid !== undefined) {
      scope = await scopedScenario(scenarioRid, sqlRequest.branch, env,
        workerScenarios(openStore, env.FOUNDRY_SCENARIO_KEY, readCapped, subject, ontology.rid, now, env.FOUNDRY_SCENARIO_REVISIONS), loadSnapshot);
    } else if (!catalog && isMainBranch(sqlRequest.branch)) {
      const state = await mainWriteback(env, ontology).load();
      if (state.revision !== null) scope = await publishedCarScope(env, sqlRequest.branch, loadSnapshot, ontology, state);
    }
    if (scope) sqlRequest = { ...sqlRequest, scenarioRid: undefined, branch: undefined };
    const loadedSnapshots = new Map(scope ? [[scope.snapshot.basisCid, Promise.resolve(scope.snapshot)]] : []);
    function loadBasis(cid) {
      if (!loadedSnapshots.has(cid)) {
        if (loadedSnapshots.size >= 8) throw new StoreError(400, 'INVALID_ARGUMENT', 'TooManyOntologySnapshots');
        loadedSnapshots.set(cid, loadSnapshot(cid, requestedBranch));
      }
      return loadedSnapshots.get(cid);
    }
    let snapshot;
    if (catalog) {
      const tables = new Map<string, ReturnType<typeof sqlTableFromObjectRows>>();
      for (const type of Object.values(catalog.model.objectTypes)) {
        const table = sqlTableFromObjectRows(type.apiName, type, sqlRequest.dryRun ? [] : catalog.store.all(type.apiName));
        tables.set(type.apiName.toLowerCase(), table);
        tables.set(objectTypeRid(catalog.model, type.apiName).toLowerCase(), table);
      }
      snapshot = { basisCid: catalog.model.rid, tables };
    } else {
      const cid = scope?.snapshot.basisCid ?? approvedSnapshot(env);
      if (!cid) return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
      try {
        snapshot = await loadBasis(cid);
      } catch (failure) {
        return snapshotError(failure);
      }
      if (matchingPrivateAccessBranch(snapshot, requestedBranch)) sqlRequest = { ...sqlRequest, branch: undefined };
      else if (!isMainBranch(sqlRequest.branch)) requireUnrestrictedSnapshot(snapshot);
    }
    let providers;
    if (sqlRequest.tableProviders.size) {
      const definitions = new Map();
      const fixedTables = new Map();
      const sets = workerTemporaryObjectSets(openStore, env.FOUNDRY_TEMPORARY_OBJECT_SET_KEY, readCapped, subject,
        catalog?.model.rid ?? ontology.rid, now, requestClient);
      const cached = new Map();
      async function loadReference(rid) {
        if (!cached.has(rid)) {
          if (cached.size >= 8) throw new StoreError(400, 'INVALID_ARGUMENT', 'TooManyObjectSetReferences');
          cached.set(rid, await sets.get(rid));
        }
        return cached.get(rid);
      }
      const metadataModel = snapshotModel(ontology);
      const metadataType = metadataModel.objectTypes[ontologySnapshot.apiName];
      const usesSnapshot = catalog ? undefined : (set: Record<string, unknown>) =>
        usesSnapshotMetadata(set, metadataModel, metadataType.apiName);
      for (const [name, definition] of sqlRequest.tableProviders) {
        const resolved = await resolveObjectSetReferences(definition, loadReference, usesSnapshot);
        if (usesSnapshot?.(resolved)) {
          const metadataSchema = evaluateObjectSet(resolved, {
            store: new OntologyStore(metadataModel), temporary: new Map(), validateFilterSchema: true,
          }).derivedProperties;
          const tableType = { ...metadataType, properties: { ...metadataType.properties, ...metadataSchema } };
          if (sqlRequest.dryRun) {
            fixedTables.set(name, sqlTableFromObjectRows(name, tableType, []));
            continue;
          }
          const select = Object.keys(tableType.properties);
          const pinnedCid = scenarioRid === undefined ? undefined : scope?.snapshot.basisCid;
          const result = await readSnapshotObjectSet(ontology, 'loadObjects', { objectSet: resolved, select, excludeRid: true },
            url.pathname, pinnedCid ?? approvedSnapshot(env),
            cid => pinnedCid ? (cid === pinnedCid ? cid : undefined) : approvedSnapshot(env, cid),
            cid => pinnedCid ? undefined : approvedParent(env, cid), loadBasis);
          fixedTables.set(name, sqlTableFromObjectRows(name, tableType, result.data));
        } else {
          definitions.set(name, resolved);
        }
      }
      if (catalog) {
        providers = catalogSqlTableProviders(catalog.model, definitions, WORKER_FOUNDRY_SQL_LIMITS.maxScanRows);
      } else {
        const branch = scope?.branch ?? findOntologyBranch(snapshot.branches, sqlRequest.branch);
        const registry = branchRegistry(snapshot, branch);
        providers = workerSqlTableProviders(ontology, registry, definitions, WORKER_FOUNDRY_SQL_LIMITS.maxScanRows, fixedTables);
      }
    }
    if (scope) {
      snapshot = withOntologySqlTables(snapshot,
        sqlRequest.dryRun ? ontologySqlSchemaTables(snapshot, scope.branch) : carTables(ontology, scope));
    }
    const arrow = executeFoundryOntologySql(snapshot, sqlRequest, WORKER_FOUNDRY_SQL_LIMITS, providers,
      catalog || providers ? undefined : snapshot.stats.facts, env.YATAVERSE_SQL_EXTENSIONS === 'true');
    return new Response(arrow, {
      headers: {
        'content-type': foundrySqlContentType(request.headers.get('accept'), ONTOLOGY_SQL_CONTENT_TYPE),
        'cache-control': 'no-store', vary: 'Accept',
      },
    });
  } catch (failure) {
    if (!(failure instanceof StoreError)) throw failure;
    return reply({
      errorCode: failure.errorCode,
      errorName: failure.errorName,
      errorInstanceId: crypto.randomUUID(),
      parameters: failure.parameters,
    }, failure.status);
  }
}

async function handleFoundrySqlRoute({
  request,
  url,
  env,
  readCapped,
  loadSnapshot,
  openStore,
  now,
  snapshotReader,
  owner,
  publicDatasetSql,
  sqlExecute,
  sqlStatus,
  sqlResults,
  sqlCancel,
  fetchImpl,
  executionContext,
}) {
  validateSavedSqlQueryParams(url.searchParams, Boolean(sqlResults));
  const id = (sqlStatus ?? sqlResults ?? sqlCancel)?.[1];
  const asynchronous = sqlExecute ? env.FOUNDRY_SQL_ASYNC_ENABLED === 'true' : id && isAsyncSavedSqlId(id);
  const durable = asynchronous || (sqlExecute ? env.FOUNDRY_SQL_RESULT_KEY !== undefined : id && isDurableSavedSqlId(id));
  const storage = durable ? workerSavedSql(openStore, env.FOUNDRY_SQL_RESULT_KEY, readCapped, now) : undefined;
  const configuredWait = env.FOUNDRY_SQL_RESULT_WAIT_MS !== undefined ? Number(env.FOUNDRY_SQL_RESULT_WAIT_MS) : undefined;
  const waitMs = configuredWait !== undefined && Number.isSafeInteger(configuredWait) && configuredWait > 0 && configuredWait <= 60_000
    ? configuredWait : undefined;
  const coordinator = asynchronous
    ? savedSqlCoordinator(env.FOUNDRY_EXECUTION_COORDINATOR_URL, env.FOUNDRY_EXECUTION_COORDINATOR_KEY, fetchImpl, owner, waitMs)
    : undefined;

  async function save(entry) {
    if (!storage) return storeSqlQueryResult(entry);
    await storage.save(entry, async bytes => {
      const limited = await admitWriteBytes(request, env, bytes);
      if (limited) throw new StoreError(limited[0], 'RESOURCE_EXHAUSTED', 'SqlQueryStorageLimited');
    });
  }

  const datasetCars = datasetTransactionCars(env, snapshotReader.ontologyRid, openStore, readCapped);
  const datasetWriter = datasetTransactionWriter(env.FOUNDRY_DATASET_REVISIONS, snapshotReader, datasetCars);
  const datasetSchemas = env.FOUNDRY_DATASET_REVISIONS
    ? datasetSchemaRegistry(snapshotReader.ontologyRid, env.FOUNDRY_DATASET_TRANSACTION_KEY, datasetWriter) : undefined;
  const datasetResolver = () => readableDatasetTables(env, snapshotReader, loadSnapshot, datasetWriter, datasetCars, datasetSchemas);

  async function authorize(scope: SavedSqlScope) {
    if (scope.datasetInputs) {
      if (scope.datasetInputs.length) await datasetResolver().authorize(scope.datasetInputs);
      return;
    }
    if (publicDatasetSql) return error(403, 'PERMISSION_DENIED', 'ReadQueryInputsPermissionDenied');
    const cid = approvedSnapshot(env, scope.basisCid);
    if (!cid) return error(403, 'PERMISSION_DENIED', 'ReadQueryInputsPermissionDenied');
    try {
      const snapshot = await loadApprovedCar(cid, loadSnapshot, scope.accessViewBranch);
      if (snapshot.accessViewRevision !== scope.accessViewRevision || snapshot.accessViewBranch?.name !== scope.accessViewBranch) {
        return error(403, 'PERMISSION_DENIED', 'ReadQueryInputsPermissionDenied');
      }
    } catch (failure) {
      if (failure instanceof StoreError && failure.errorName === 'RestrictedOntologySnapshot') {
        return error(403, 'PERMISSION_DENIED', 'ReadQueryInputsPermissionDenied');
      }
      return snapshotError(failure);
    }
  }

  if (sqlExecute) {
    if (coordinator && !executionContext) throw sqlExecutionUnavailable();
    if (storage) {
      const limited = await admitWriteRequest(request, env);
      if (limited) return error(limited[0], limited[0] === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE',
        'SqlQueryStorageLimited', limited[2]);
    }
    let body;
    try {
      body = await readBoundedJson(request, readCapped, 64 * 1024);
    } catch {
      return error(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    }
    if (!body || typeof body.query !== 'string' || !body.query.trim()) {
      return error(400, 'INVALID_ARGUMENT', 'InvalidSqlQuery');
    }
    if (publicDatasetSql && Object.keys(body).some(field => !['query', 'serializationFormat', 'fallbackBranchIds'].includes(field))) {
      return error(400, 'INVALID_ARGUMENT', 'InvalidSqlQuery');
    }
    validateSavedSqlFallbackBranches(body.fallbackBranchIds);
    const serializationFormat = savedSqlFormat(body.serializationFormat);
    if (!serializationFormat) return error(400, 'INVALID_ARGUMENT', 'InvalidSerializationFormat');
    const dialect = body.dialect ?? 'palantir';
    let ast;
    if (dialect === 'palantir') {
      try { ast = parseSql(body.query, { dialect, maxQueryBytes: WORKER_FOUNDRY_SQL_LIMITS.maxQueryBytes }); }
      catch (failure) {
        // Keep the established saved-query failure response when the SQL parser rejects the input.
        if (!(failure instanceof SqlError)) throw failure;
        if (publicDatasetSql) return error(400, 'INVALID_ARGUMENT', 'QueryParseError', {}, { errorMessage: failure.message });
      }
    }
    if (publicDatasetSql && (ast.explain || ast.declares?.length)) {
      return error(400, 'INVALID_ARGUMENT', 'QueryParseError', {}, { errorMessage: 'Dataset queries require SELECT' });
    }
    const references = ast ? datasetSqlReferences(ast) : [];
    let snapshot;
    let scope: SavedSqlScope;
    if (references.length) {
      if (body.basisCid !== undefined || body.scenario !== undefined || body.branch !== undefined || body.objectSets !== undefined
          || ast.explain || ast.declares?.length) {
        return error(400, 'INVALID_ARGUMENT', 'QueryParseError', {}, { errorMessage: 'Dataset queries require SELECT with Dataset sources' });
      }
      const data = await datasetResolver().resolve(references, body.fallbackBranchIds);
      snapshot = data.snapshot;
      scope = { basisCid: snapshot.basisCid, datasetInputs: data.datasetInputs };
    } else if (publicDatasetSql) {
      // A source-free SELECT has no Dataset or Ontology view to load.
      snapshot = buildOntologySnapshot({ id: 'foundry-sql-without-inputs' });
      scope = { basisCid: snapshot.basisCid, datasetInputs: [] };
    } else {
      const cid = approvedSnapshot(env, body.basisCid ?? env.FOUNDRY_SNAPSHOT_CID);
      if (!cid) return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
      const requestedBranch = body.branch ?? (Array.isArray(body.fallbackBranchIds) ? body.fallbackBranchIds : undefined);
      try {
        snapshot = await loadApprovedCar(cid, loadSnapshot, requestedBranch);
      } catch (failure) {
        return snapshotError(failure);
      }
      scope = {
        basisCid: snapshot.basisCid, accessViewRevision: snapshot.accessViewRevision, accessViewBranch: snapshot.accessViewBranch?.name,
      };
    }
    const restricted = scope.accessViewRevision !== undefined;
    if (restricted && body.scenario) return error(403, 'PERMISSION_DENIED', 'RestrictedOntologySnapshot');
    const execute = () => {
      const res = executeSql(snapshot, body.query, {
        dialect,
        preserveBigInt: true,
        describeResult: dialect === 'palantir',
        parameters: body.parameters,
        objectSets: body.objectSets,
        branch: restricted ? undefined : body.branch,
        fallbackBranchIds: restricted || scope.datasetInputs ? undefined : body.fallbackBranchIds,
        scenario: body.scenario,
        hardLimits: WORKER_FOUNDRY_SQL_LIMITS,
      });
      validateSavedSqlFormat(serializationFormat, res);
      return {
        ...scope, basisCid: res.basisCid, owner, serializationFormat, status: 'succeeded',
        columns: res.columns, columnTypes: res.columnTypes, rows: res.rows, rowCount: res.rowCount, errorMessage: null,
      };
    };

    if (coordinator) {
      const queryId = await coordinator.submit(scope);
      const background = async () => {
        let outcome: SavedSqlExecutionOutcome;
        try {
          if ((await coordinator.status(queryId)).outcome.type !== 'running') return;
          const entry = execute();
          if ((await coordinator.status(queryId)).outcome.type !== 'running') return;
          // Persist the body before the coordinator can commit success. A cancellation that
          // wins this race never exposes this record, even if the PUT was already in flight.
          await save({ ...entry, queryId });
          outcome = { type: 'succeeded' };
        } catch (failure) {
          // Keep query text and SQL diagnostics with the Worker. The coordinator gets a status code.
          outcome = { type: 'failed', errorMessage: failure instanceof SqlError
            ? failure.code.slice(0, 128) : 'SQL query execution failed' };
        }
        try { await coordinator.finish(queryId, outcome); }
        catch { /* The coordinator provides a terminal timeout if this request cannot commit. */ }
      };
      executionContext.waitUntil(background());
      return reply(savedSqlStatusBody(queryId, 'running'));
    }

    const queryId = (storage ? 'ysq1-' : '') + crypto.randomUUID();
    try {
      const res = execute();
      await save({ ...res, queryId });
      return reply({
        ...savedSqlStatusBody(queryId, 'succeeded'),
        columns: res.columns, rowCount: res.rowCount, basisCid: res.basisCid,
      });
    } catch (err) {
      if (!(err instanceof SqlError)) throw err;
      await save({
        ...scope, queryId, owner, serializationFormat, status: 'failed',
        columns: [], rows: [], rowCount: 0, errorMessage: err.message,
      });
      return reply({
        ...savedSqlStatusBody(queryId, 'failed', err.message),
        errorCode: 'INVALID_ARGUMENT', errorName: err.code,
        errorInstanceId: crypto.randomUUID(), parameters: {},
      }, 400);
    }
  }

  if (!id) return error(404, 'NOT_FOUND', 'SqlQueryNotFound');
  if (coordinator) {
    const current = await coordinator.status(id);
    const refusal = await authorize(current.scope);
    if (refusal) return refusal;
    if (sqlStatus) {
      const { outcome } = current;
      return reply(savedSqlStatusBody(id, outcome.type, outcome.type === 'failed' ? outcome.errorMessage : undefined));
    }
    if (sqlCancel) {
      await coordinator.cancel(id);
      return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    }
    const waited = await coordinator.wait(id, current, request.signal);
    const denied = waited === current ? undefined : await authorize(waited.scope);
    if (denied) return denied;
    if (waited.outcome.type === 'running') throw savedSqlRunningResultsError();
    if (waited.outcome.type === 'canceled') throw savedSqlCanceledResultsError();
    if (waited.outcome.type === 'failed') throw savedSqlFailedResultsError(waited.outcome.errorMessage);
  }

  const entry = storage ? await storage.get(id, owner) : sqlQueryCache.get(id);
  if (!entry || entry.owner !== owner) return error(404, 'NOT_FOUND', 'SqlQueryNotFound');
  const refusal = await authorize(entry);
  if (refusal) return refusal;
  if (sqlStatus) {
    return reply(savedSqlStatusBody(id, entry.status, entry.errorMessage));
  }
  if (sqlCancel) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  if (entry.status === 'canceled') throw savedSqlCanceledResultsError();
  if (entry.status === 'failed') throw savedSqlFailedResultsError(entry.errorMessage);
  if (url.searchParams.get('format') !== 'json') {
    const { bytes, contentType } = entry.result
      ? { bytes: base64url.decode(entry.result.base64), contentType: entry.result.contentType }
      : serializeSavedSql(entry.serializationFormat, entry);
    return new Response(bytes, { headers: {
      'content-type': foundrySqlContentType(request.headers.get('accept'), contentType),
      'cache-control': 'no-store', vary: 'Accept',
    } });
  }
  const rows = sqlJsonRows(entry.rows);
  return reply({ queryId: id, columns: entry.columns, rows, data: rows, rowCount: entry.rowCount, basisCid: entry.basisCid });
}

async function publishedSqlFunctionScope({ env, loadSnapshot, branch = undefined, scopedSnapshot = undefined }) {
  const cid = env.FOUNDRY_SNAPSHOT_CID ? approvedSnapshot(env, env.FOUNDRY_SNAPSHOT_CID) : undefined;
  let configuredFns = [];
  if (typeof env.FOUNDRY_SQL_FUNCTIONS === 'string' && env.FOUNDRY_SQL_FUNCTIONS.trim()) {
    try {
      const parsed = JSON.parse(env.FOUNDRY_SQL_FUNCTIONS);
      if (Array.isArray(parsed)) configuredFns = parsed;
    } catch { /* ignore malformed env */ }
  }
  let snapshot = null;
  let visible;
  if (scopedSnapshot) {
    ({ snapshot, visible } = await scopedSnapshot());
  } else if (cid) {
    snapshot = await loadApprovedCar(cid, loadSnapshot, branch);
  }
  const publishedFns = Object.values(snapshot?.sqlFunctions ?? {});
  const publishedNames = new Set(publishedFns.map(definition => definition.apiName));
  // An approved CAR owns every version of a name it publishes. Legacy bindings
  // continue to supply names that the published snapshot does not define.
  const allFns = [...publishedFns, ...configuredFns.filter(definition =>
    !publishedNames.has(typeof definition?.apiName === 'string' ? definition.apiName.trim() : definition?.apiName))];
  return { snapshot, visible, allFns };
}

function publishedSqlDefinition(definition) {
  try {
    return defineOntologySqlFunction(definition);
  } catch (failure) {
    if (!(failure instanceof SqlError)) throw failure;
    throw new StoreError(503, 'UNAVAILABLE', 'SqlFunctionDefinitionUnavailable', { queryApiName: definition.apiName });
  }
}

function selectPublishedSqlFunction(definitions, name, requested: string | OntologyQuerySelection | undefined, selection = undefined) {
  if (selection) return selectStreamingQuery(definitions, name, selection);
  const version = typeof requested === 'string' ? requested : requested?.version;
  return selectOntologyQueryVersion(definitions, name, requested)
    ?? (version === undefined ? definitions.find(definition => definition?.apiName === name) : undefined);
}

async function handlePublishedSqlFunction({ request, env, readCapped, loadSnapshot, functionName, functionRid = undefined, isMetadata, allowsFunction,
  version = undefined, scopedSnapshot = undefined, streaming = undefined }) {
  let scope;
  try {
    scope = await publishedSqlFunctionScope({ env, loadSnapshot, scopedSnapshot });
  } catch (failure) {
    if (scopedSnapshot) throw failure;
    return snapshotError(failure);
  }
  const { allFns, snapshot, visible } = scope;
  const candidates = functionRid ? functionVersionsByRid(allFns, functionRid) : allFns;
  const rawFn = selectPublishedSqlFunction(candidates, functionRid ? candidates[0]?.apiName : functionName, version, streaming);
  if (!rawFn) return null;
  const fnDef = publishedSqlDefinition(rawFn);
  if ((functionRid && functionRid !== fnDef.rid) || !allowsFunction(fnDef.rid)) return null;
  if (isMetadata) return reply(ontologySqlFunctionMetadata(fnDef));
  if (!snapshot) return error(503, 'UNAVAILABLE', 'SnapshotUnavailable');
  let body = {};
  try {
    body = streaming ?? (await readBoundedJson(request, readCapped, 32 * 1024)) ?? {};
  } catch {
    return error(400, 'INVALID_ARGUMENT', 'InvalidQueryParameters');
  }
  try {
    const res = executeOntologySqlFunction(snapshot, fnDef, body.parameters ?? {}, {
      hardLimits: WORKER_FOUNDRY_SQL_LIMITS,
      visible,
    });
    return reply({ value: res.rows, columns: res.columns, rowCount: res.rowCount, basisCid: res.basisCid });
  } catch (err) {
    if (err instanceof SqlError) {
      return reply({
        errorCode: 'INVALID_ARGUMENT',
        errorName: err.code,
        errorMessage: err.message,
        errorInstanceId: crypto.randomUUID(),
        parameters: {},
      }, 400);
    }
    throw err;
  }
}
