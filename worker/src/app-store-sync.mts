// AWAI-3758 / AWAI-4412 / codex:app-store-sync: read-only single source of truth
// linking https://itonami.cloud and https://store.itonami.app over Yataverse Ontology SQL.
//
// Routes:
//   GET|HEAD|OPTIONS /api/v1/app-store-sync
//   PUT              /api/v1/app-store-sync/latest   (auth required; B2 latest pointer)
//   GET|HEAD|OPTIONS /ontology/v1/domains/app-store-sync/objects
//   GET|HEAD|OPTIONS /ontology/v1/domains/app-store-sync/objects/:type/:pk
//   POST|OPTIONS     /ontology/v1/domains/app-store-sync/sql
//
// Zero Durable Objects, zero R2 (r2Used=false), zero secrets (ADR-0093),
// fail-closed `unmeasured` semantics when B2 pointer/block is missing or corrupt.
import {
  APP_STORE_SYNC_DOMAIN_ID,
  APP_STORE_SYNC_OBJECT_TYPES,
  APP_STORE_SYNC_RELATION_TYPES,
  APP_STORE_SYNC_SCHEMA,
  buildUnmeasuredSnapshot,
  executeAppStoreSyncSql,
  validateAppStoreSyncSnapshot,
  type AppCorrespondenceRelationType,
  type AppStoreSyncSnapshot,
} from '../../ontology/app-store-sync/app-store-sync.mts';
import {
  SEEDED_APP_STORE_SYNC_BASIS_CID,
  SEEDED_APP_STORE_SYNC_SNAPSHOT,
} from '../../ontology/app-store-sync/latest-snapshot.generated.mts';
import { SqlError } from '../../src/ontology-sql.mts';
import { isAllowedBrowserOrigin } from '../../src/osdk/cors.mts';
import { isCacao, verifyCacao } from './cacao-auth.mts';

export const APP_STORE_SYNC_API_PATH = '/api/v1/app-store-sync';
export const APP_STORE_SYNC_LATEST_PATH = '/api/v1/app-store-sync/latest';
export const APP_STORE_SYNC_LATEST_SCHEMA = 'awai.app-store-sync-latest/v1';
export const APP_STORE_SYNC_LATEST_OBJECT_KEY = 'app-store-sync-latest/v1.json';
export const APP_STORE_SYNC_MAX_LIMIT = 250;
export const APP_STORE_SYNC_MAX_OFFSET = 10_000;
export const APP_STORE_SYNC_MAX_BODY_BYTES = 32_768;
const MAX_POINTER_BYTES = 4096;
const MAX_SNAPSHOT_JSON_BYTES = 4 * 1024 * 1024;
const RAW_CID_RE = /^bafkrei[a-z2-7]{52}$/;
const DAG_CBOR_CID_RE = /^bafyrei[a-z2-7]{52}$/;
const HEX_64_RE = /^[0-9a-f]{64}$/;
const ISO_INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const STORE_ORIGIN = 'https://store.itonami.app';

export const appStoreSyncLatestResource = (snapshotCid: string): string =>
  `yataverse:app-store-sync:latest:${snapshotCid}`;

const LATEST_KEYS = [
  'schemaVersion',
  'snapshotCid',
  'basisCid',
  'snapshotSha256',
  'syncStatus',
  'publishedAt',
  'storageBackend',
  'r2Used',
] as const;

export interface AppStoreSyncLatestPointer {
  readonly schemaVersion: typeof APP_STORE_SYNC_LATEST_SCHEMA;
  readonly snapshotCid: string;
  readonly basisCid: string;
  readonly snapshotSha256: string;
  readonly syncStatus: 'in-sync' | 'drift-detected' | 'unmeasured';
  readonly publishedAt: string;
  readonly storageBackend: 'backblaze-b2';
  readonly r2Used: false;
}

export interface AppStoreSyncStore {
  getAyatoriObject(key: string): Promise<Response>;
  putAyatoriObject(
    key: string,
    bytes: Uint8Array,
    options?: { contentType?: string; ifNoneMatch?: string; ifMatch?: string },
  ): Promise<Response>;
}

export interface AppStoreSyncHelpers {
  readCapped?(source: Request | Response, cap: number): Promise<Uint8Array | null>;
  admitWriteRequest?(request: Request, env: Record<string, unknown>): Promise<[number, string, Record<string, string>?] | null>;
  writeAuthFailure?(request: Request, env: Record<string, unknown>): Response | null;
  readStoredBlock?(cid: string): Promise<{ bytes?: Uint8Array; absent?: boolean; error?: [number, string]; source?: string }>;
}

const VALID_OBJECT_TYPE_IDS = new Set<string>(APP_STORE_SYNC_OBJECT_TYPES.map((t) => t.id));
const VALID_RELATIONS = new Set<string>(APP_STORE_SYNC_RELATION_TYPES);
const VALID_FACES = new Set(['all', 'sites', 'marketplace', 'open-business', 'bot-profiles']);

const JSON_BASE_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
} as const;

export function isAppStoreSyncRoute(pathname: string): boolean {
  return pathname === APP_STORE_SYNC_API_PATH
    || pathname === APP_STORE_SYNC_LATEST_PATH
    || pathname === '/ontology/v1/domains/app-store-sync/objects'
    || pathname === '/ontology/v1/domains/app-store-sync/sql'
    || /^\/ontology\/v1\/domains\/app-store-sync\/objects\/[^/]+\/[^/]+$/.test(pathname);
}

/**
 * Exact-origin read-only CORS check allowing existing 14 PRODUCTION_WEB_ORIGINS
 * (including https://itonami.cloud) plus https://store.itonami.app, never wildcard
 * or credentials, without modifying src/osdk/cors.mts's pinned 14-origin array.
 */
export function isAppStoreSyncAllowedOrigin(origin: string, configuredOrigin?: string): boolean {
  return origin === STORE_ORIGIN || isAllowedBrowserOrigin(origin, configuredOrigin);
}

function corsHeadersFor(origin: string | null, methods: string): Record<string, string> {
  const base: Record<string, string> = { vary: 'Origin' };
  if (!origin) return base;
  return {
    ...base,
    'access-control-allow-origin': origin,
    'access-control-allow-methods': methods,
    'access-control-allow-headers': 'Accept, Content-Type',
    'access-control-max-age': '600',
  };
}

function jsonRes(
  status: number,
  body: unknown,
  extra: Record<string, string> = {},
  head = false,
): Response {
  return new Response(head ? null : JSON.stringify(body), {
    status,
    headers: { ...JSON_BASE_HEADERS, 'cache-control': 'public, max-age=120', ...extra },
  });
}

function failRes(
  status: number,
  error: string,
  detail?: string,
  extra: Record<string, string> = {},
): Response {
  return new Response(
    JSON.stringify({
      ok: false,
      error,
      ...(detail ? { detail } : {}),
      r2Used: false,
      fullTextBytesHeld: 0,
      piiExcluded: true,
    }),
    { status, headers: { ...JSON_BASE_HEADERS, 'cache-control': 'no-store', ...extra } },
  );
}

async function drain(res: Response): Promise<void> {
  try {
    if (res.body) await res.body.cancel();
  } catch {
    // Already consumed.
  }
}

export function validateAppStoreSyncLatestPointer(value: unknown): AppStoreSyncLatestPointer | string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'pointer-not-object';
  const v = value as Record<string, unknown>;
  for (const k of Object.keys(v)) {
    if (!(LATEST_KEYS as readonly string[]).includes(k)) return `unknown-field-${k}`;
  }
  for (const k of LATEST_KEYS) {
    if (!(k in v)) return `missing-${k}`;
  }
  if (v.schemaVersion !== APP_STORE_SYNC_LATEST_SCHEMA) return 'invalid-schemaVersion';
  if (typeof v.snapshotCid !== 'string' || !RAW_CID_RE.test(v.snapshotCid)) return 'invalid-snapshotCid';
  if (typeof v.basisCid !== 'string' || !DAG_CBOR_CID_RE.test(v.basisCid)) return 'invalid-basisCid';
  if (typeof v.snapshotSha256 !== 'string' || !HEX_64_RE.test(v.snapshotSha256)) return 'invalid-snapshotSha256';
  if (v.syncStatus !== 'in-sync' && v.syncStatus !== 'drift-detected' && v.syncStatus !== 'unmeasured') {
    return 'invalid-syncStatus';
  }
  if (typeof v.publishedAt !== 'string' || !ISO_INSTANT_RE.test(v.publishedAt) || Number.isNaN(Date.parse(v.publishedAt))) {
    return 'invalid-publishedAt';
  }
  if (v.storageBackend !== 'backblaze-b2') return 'storageBackend-must-be-backblaze-b2';
  if (v.r2Used !== false) return 'r2Used-must-be-false';
  return v as unknown as AppStoreSyncLatestPointer;
}

async function readLatestPointer(
  store: AppStoreSyncStore,
): Promise<{ pointer: AppStoreSyncLatestPointer | null; etag: string | null; error?: string }> {
  const res = await store.getAyatoriObject(APP_STORE_SYNC_LATEST_OBJECT_KEY);
  if (res.status === 404) {
    await drain(res);
    return { pointer: null, etag: null };
  }
  if (res.status !== 200) {
    await drain(res);
    return { pointer: null, etag: null, error: `store-read-failed-${res.status}` };
  }
  const etag = res.headers.get('etag');
  const raw = new Uint8Array(await res.arrayBuffer());
  if (raw.byteLength > MAX_POINTER_BYTES) {
    return { pointer: null, etag, error: 'stored-pointer-too-large' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    return { pointer: null, etag, error: 'stored-pointer-not-json' };
  }
  const validated = validateAppStoreSyncLatestPointer(parsed);
  if (typeof validated === 'string') {
    return { pointer: null, etag, error: `stored-pointer-invalid:${validated}` };
  }
  return { pointer: validated, etag };
}

async function resolveSnapshot(
  sourceParam: string,
  store: AppStoreSyncStore | null,
  helpers: AppStoreSyncHelpers,
  nowIso: string,
): Promise<{
  snapshot: AppStoreSyncSnapshot;
  basisCid: string | null;
  snapshotSource: 'b2-latest' | 'seeded-verified' | 'unmeasured';
}> {
  if (sourceParam === 'seeded') {
    return {
      snapshot: SEEDED_APP_STORE_SYNC_SNAPSHOT,
      basisCid: SEEDED_APP_STORE_SYNC_BASIS_CID,
      snapshotSource: 'seeded-verified',
    };
  }

  if (store) {
    try {
      const current = await readLatestPointer(store);
      if (current.error) {
        return {
          snapshot: buildUnmeasuredSnapshot(current.error, nowIso),
          basisCid: null,
          snapshotSource: 'unmeasured',
        };
      }
      if (current.pointer && helpers.readStoredBlock) {
        const block = await helpers.readStoredBlock(current.pointer.snapshotCid);
        if (block.error || block.absent || !block.bytes || block.bytes.byteLength > MAX_SNAPSHOT_JSON_BYTES) {
          return {
            snapshot: buildUnmeasuredSnapshot(
              block.error ? `b2-block-error:${block.error[1]}` : 'b2-snapshot-block-missing',
              nowIso,
            ),
            basisCid: null,
            snapshotSource: 'unmeasured',
          };
        }
        const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(block.bytes)) as AppStoreSyncSnapshot;
        const errs = validateAppStoreSyncSnapshot(parsed);
        if (errs.length > 0) {
          return {
            snapshot: buildUnmeasuredSnapshot(`b2-snapshot-invalid:${errs[0]}`, nowIso),
            basisCid: null,
            snapshotSource: 'unmeasured',
          };
        }
        return {
          snapshot: parsed,
          basisCid: current.pointer.basisCid,
          snapshotSource: 'b2-latest',
        };
      }
    } catch (err) {
      return {
        snapshot: buildUnmeasuredSnapshot(
          `b2-read-exception:${err instanceof Error ? err.message : String(err)}`,
          nowIso,
        ),
        basisCid: null,
        snapshotSource: 'unmeasured',
      };
    }
  }

  if (sourceParam === 'b2') {
    return {
      snapshot: buildUnmeasuredSnapshot(store ? 'no-b2-snapshot-published' : 'store-not-configured', nowIso),
      basisCid: null,
      snapshotSource: 'unmeasured',
    };
  }

  return {
    snapshot: SEEDED_APP_STORE_SYNC_SNAPSHOT,
    basisCid: SEEDED_APP_STORE_SYNC_BASIS_CID,
    snapshotSource: 'seeded-verified',
  };
}

function parseBoundedInt(raw: string | null, fallback: number, min: number, max: number, code: string): number {
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new SqlError(code, `${code} must be between ${min} and ${max}`);
  }
  return n;
}

async function handlePutLatest(
  request: Request,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: AppStoreSyncStore | null,
  helpers: AppStoreSyncHelpers,
): Promise<Response> {
  if (!store || !helpers.readCapped || !helpers.admitWriteRequest || !helpers.writeAuthFailure || !helpers.readStoredBlock) {
    return failRes(503, 'store-not-configured');
  }
  const ct = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (ct !== 'application/json') return failRes(415, 'content-type-must-be-json');
  const raw = await helpers.readCapped(request, MAX_POINTER_BYTES);
  if (!raw) return failRes(413, 'body-too-large');
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    return failRes(400, 'body-not-json');
  }
  const claimedCid = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>).snapshotCid : undefined;
  if (typeof claimedCid !== 'string' || !RAW_CID_RE.test(claimedCid)) {
    return failRes(400, 'invalid-snapshotCid');
  }

  const authorization = request.headers.get('authorization');
  if (isCacao(authorization)) {
    const v = verifyCacao(authorization, appStoreSyncLatestResource(claimedCid), env, deps) as { error?: [number, string] };
    if (v.error) {
      return failRes(v.error[0], v.error[1], undefined, v.error[0] === 401 ? { 'www-authenticate': 'CACAO' } : {});
    }
  } else {
    const denied = helpers.writeAuthFailure(request, env);
    if (denied) return denied;
  }
  const limited = await helpers.admitWriteRequest(request, env);
  if (limited) return failRes(limited[0], limited[1], undefined, limited[2] ?? {});

  const pointer = validateAppStoreSyncLatestPointer(parsed);
  if (typeof pointer === 'string') return failRes(400, 'invalid-pointer', pointer);

  const block = await helpers.readStoredBlock(pointer.snapshotCid);
  if (block.error) return failRes(block.error[0], `snapshot-${block.error[1]}`);
  if (block.absent || !block.bytes || block.source !== 'store') {
    return failRes(409, 'snapshot-block-not-on-b2', pointer.snapshotCid);
  }
  if (block.bytes.byteLength > MAX_SNAPSHOT_JSON_BYTES) {
    return failRes(413, 'snapshot-block-too-large');
  }
  let snapJson: unknown;
  try {
    snapJson = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(block.bytes));
  } catch {
    return failRes(422, 'snapshot-block-not-json');
  }
  const errs = validateAppStoreSyncSnapshot(snapJson);
  if (errs.length > 0) return failRes(422, 'snapshot-block-invalid', errs[0]);

  const orderedBytes = new TextEncoder().encode(`${JSON.stringify(Object.fromEntries(LATEST_KEYS.map((k) => [k, pointer[k]])))}\n`);
  const current = await readLatestPointer(store);
  if (current.error) return failRes(502, current.error);
  if (current.pointer && Date.parse(pointer.publishedAt) < Date.parse(current.pointer.publishedAt)) {
    return failRes(409, 'stale-publishedAt', current.pointer.publishedAt);
  }

  let put = await store.putAyatoriObject(APP_STORE_SYNC_LATEST_OBJECT_KEY, orderedBytes, {
    contentType: 'application/json',
    ...(current.pointer && current.etag ? { ifMatch: current.etag } : !current.pointer ? { ifNoneMatch: '*' } : {}),
  });
  await drain(put);
  if (put.status === 501) {
    put = await store.putAyatoriObject(APP_STORE_SYNC_LATEST_OBJECT_KEY, orderedBytes, { contentType: 'application/json' });
    await drain(put);
  }
  if (put.status === 412) return failRes(409, 'pointer-cas-conflict');
  if (put.status < 200 || put.status >= 300) return failRes(502, `store-write-failed-${put.status}`);

  return jsonRes(current.pointer ? 200 : 201, {
    ok: true,
    ...pointer,
    b2BackedOnly: true,
  }, { 'cache-control': 'no-store' });
}

function rowsForType(snapshot: AppStoreSyncSnapshot, objectType: string): Array<Record<string, unknown>> {
  if (objectType === 'CloudSiteApp') return snapshot.cloudSiteApps as unknown as Array<Record<string, unknown>>;
  if (objectType === 'StoreCatalogApp') return snapshot.storeCatalogApps as unknown as Array<Record<string, unknown>>;
  if (objectType === 'AppCorrespondence') return snapshot.correspondences as unknown as Array<Record<string, unknown>>;
  if (objectType === 'AppSyncDrift') return [snapshot.driftView as unknown as Record<string, unknown>];
  return [];
}

function enrichCorrespondenceForConsumer(
  c: AppStoreSyncSnapshot['correspondences'][number],
  storeById: ReadonlyMap<string, AppStoreSyncSnapshot['storeCatalogApps'][number]>,
  cloudByKey: ReadonlyMap<string, AppStoreSyncSnapshot['cloudSiteApps'][number]>,
): Record<string, unknown> {
  const storeApp = c.package_id ? storeById.get(c.package_id) : undefined;
  const cloudApp = c.site_key ? cloudByKey.get(c.site_key) : undefined;
  let cloudOrg: string | null = null;
  let cloudRepo: string | null = null;
  if (c.site_key !== null) {
    if (cloudApp) {
      cloudOrg = cloudApp.org;
      cloudRepo = cloudApp.repo;
    } else {
      const slash = c.site_key.indexOf('/');
      if (slash > 0 && slash < c.site_key.length - 1) {
        cloudOrg = c.site_key.slice(0, slash);
        cloudRepo = c.site_key.slice(slash + 1);
      }
    }
  }
  const classificationCode = c.classification_code
    ? (cloudApp?.classification_family
      ? `${cloudApp.classification_family.toUpperCase()}-${c.classification_code}`
      : c.classification_code)
    : null;
  return {
    ...c,
    id: c.mapping_id,
    matchKind: c.relation_type,
    packageId: c.package_id,
    storeName: storeApp?.display_name ?? null,
    cloudOrg,
    cloudRepo,
    handoverTargetPackageId: storeApp?.handover_target_id ?? null,
    classificationCode,
    note: c.evidence_ref,
  };
}

function enrichCorrespondences(
  snapshot: AppStoreSyncSnapshot,
  items: readonly AppStoreSyncSnapshot['correspondences'][number][],
): Array<Record<string, unknown>> {
  const storeById = new Map(snapshot.storeCatalogApps.map((a) => [a.package_id, a]));
  const cloudByKey = new Map(snapshot.cloudSiteApps.map((s) => [s.site_key, s]));
  return items.map((c) => enrichCorrespondenceForConsumer(c, storeById, cloudByKey));
}

function pkFieldFor(objectType: string): string {
  const def = APP_STORE_SYNC_OBJECT_TYPES.find((t) => t.id === objectType);
  return def ? def.primaryKey : 'id';
}

function faceMatches(sourceFace: string, face: string): boolean {
  if (face === 'all') return true;
  if (face === 'sites') return sourceFace.includes('itonami.cloud/sites');
  if (face === 'marketplace') return sourceFace.includes('marketplace.json');
  if (face === 'open-business') return sourceFace.includes('open-business.json');
  if (face === 'bot-profiles') return sourceFace.includes('public-bot-app-profiles');
  return false;
}

export async function handleAppStoreSync(
  request: Request,
  url: URL,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: AppStoreSyncStore | null,
  helpers: AppStoreSyncHelpers = {},
): Promise<Response | null> {
  const pathname = url.pathname;
  if (!isAppStoreSyncRoute(pathname)) return null;

  const isLatest = pathname === APP_STORE_SYNC_LATEST_PATH;
  const isSql = pathname === '/ontology/v1/domains/app-store-sync/sql';
  const configuredOrigin = typeof env.FOUNDRY_BROWSER_ORIGIN === 'string' ? env.FOUNDRY_BROWSER_ORIGIN : undefined;
  const origin = request.headers.get('origin');
  const allowMethods = isLatest ? 'PUT' : isSql ? 'POST' : 'GET, HEAD';

  if (request.method === 'OPTIONS') {
    if (isLatest) {
      return failRes(403, 'cors-not-allowed', 'PUT latest pointer is non-browser only', { vary: 'Origin' });
    }
    if (!origin || !isAppStoreSyncAllowedOrigin(origin, configuredOrigin)) {
      return failRes(403, 'origin-not-allowed', 'Origin is not in the app-store-sync CORS allowlist', { vary: 'Origin' });
    }
    const reqMethod = (request.headers.get('access-control-request-method') ?? '').trim().toUpperCase();
    const allowedList = allowMethods.split(',').map((m) => m.trim());
    if (!reqMethod || !allowedList.includes(reqMethod)) {
      return failRes(403, 'preflight-not-allowed', undefined, { vary: 'Origin' });
    }
    return new Response(null, {
      status: 204,
      headers: {
        ...corsHeadersFor(origin, allowMethods),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  }

  if (isLatest) {
    if (request.method !== 'PUT') {
      return failRes(405, 'method-not-allowed', 'PUT only', { allow: 'PUT' });
    }
    if (origin !== null) {
      return failRes(403, 'origin-not-allowed', 'PUT latest pointer is non-browser only', { vary: 'Origin' });
    }
    return handlePutLatest(request, env, deps, store, helpers);
  }

  if (origin !== null && !isAppStoreSyncAllowedOrigin(origin, configuredOrigin)) {
    return failRes(403, 'origin-not-allowed', 'Origin is not in the app-store-sync CORS allowlist', { vary: 'Origin' });
  }
  const cors = corsHeadersFor(origin, allowMethods);

  if (isSql && request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', 'POST only', { allow: 'POST', ...cors });
  }
  const head = request.method === 'HEAD';
  if (!isSql && request.method !== 'GET' && !head) {
    return failRes(405, 'method-not-allowed', 'GET, HEAD only', { allow: 'GET, HEAD', ...cors });
  }

  const sourceParam = url.searchParams.get('source') ?? 'auto';
  if (sourceParam !== 'auto' && sourceParam !== 'b2' && sourceParam !== 'seeded') {
    return failRes(400, 'invalid-source', 'source must be auto, b2, or seeded', cors);
  }
  const nowIso = typeof deps.now === 'function' ? (deps.now as () => Date)().toISOString() : new Date().toISOString();
  const { snapshot, basisCid, snapshotSource } = await resolveSnapshot(sourceParam, store, helpers, nowIso);

  try {
    if (pathname === APP_STORE_SYNC_API_PATH) {
      const relationFilter = url.searchParams.get('relationType');
      const faceFilter = url.searchParams.get('face') ?? 'all';
      if (relationFilter !== null && !VALID_RELATIONS.has(relationFilter)) {
        return failRes(400, 'invalid-relation-type', undefined, cors);
      }
      if (!VALID_FACES.has(faceFilter)) {
        return failRes(400, 'invalid-face', undefined, cors);
      }
      const correspondences = enrichCorrespondences(
        snapshot,
        relationFilter
          ? snapshot.correspondences.filter((c) => c.relation_type === (relationFilter as AppCorrespondenceRelationType))
          : snapshot.correspondences,
      );
      const cloudSiteApps = faceFilter !== 'all'
        ? snapshot.cloudSiteApps.filter((s) => faceMatches(s.source_face, faceFilter))
        : snapshot.cloudSiteApps;
      return jsonRes(
        200,
        {
          ok: true,
          ...snapshot,
          basisCid,
          snapshotSource,
          correspondences,
          cloudSiteApps,
        },
        cors,
        head,
      );
    }

    if (isSql) {
      const rawBody = await request.text();
      if (new TextEncoder().encode(rawBody).byteLength > APP_STORE_SYNC_MAX_BODY_BYTES) {
        return failRes(413, 'body-too-large', undefined, cors);
      }
      let body: unknown;
      try {
        body = JSON.parse(rawBody);
      } catch {
        return failRes(400, 'body-not-json', undefined, cors);
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return failRes(400, 'invalid-request-body', undefined, cors);
      }
      const record = body as Record<string, unknown>;
      for (const k of Object.keys(record)) {
        if (k !== 'sql' && k !== 'params' && k !== 'limit') {
          return failRes(400, 'unknown-field', k, cors);
        }
      }
      const params = record.params === undefined ? {} : record.params;
      if (!params || typeof params !== 'object' || Array.isArray(params)) {
        return failRes(400, 'invalid-params', undefined, cors);
      }
      const limit = record.limit === undefined ? 100 : Number(record.limit);
      const sqlResult = executeAppStoreSyncSql(snapshot, String(record.sql ?? ''), params as Record<string, unknown>, limit);
      return jsonRes(
        200,
        {
          ok: true,
          domainId: APP_STORE_SYNC_DOMAIN_ID,
          schema: APP_STORE_SYNC_SCHEMA,
          syncStatus: snapshot.syncStatus,
          snapshotSource,
          basisCid: basisCid ?? sqlResult.basisCid,
          ...sqlResult,
          proposalOnly: true,
          grantsAuthority: false,
          r2Used: false,
          fullTextBytesHeld: 0,
          piiExcluded: true,
        },
        cors,
        false,
      );
    }

    const detailMatch = /^\/ontology\/v1\/domains\/app-store-sync\/objects\/([^/]+)\/([^/]+)$/.exec(pathname);
    if (detailMatch) {
      let type = detailMatch[1]!;
      let pk = detailMatch[2]!;
      try {
        type = decodeURIComponent(type);
        pk = decodeURIComponent(pk);
      } catch {
        return failRes(400, 'invalid-object-segment', undefined, cors);
      }
      if (!VALID_OBJECT_TYPE_IDS.has(type)) {
        return failRes(400, 'invalid-object-type', undefined, cors);
      }
      const pkField = pkFieldFor(type);
      const row = rowsForType(snapshot, type).find((r) => String(r[pkField] ?? '') === pk);
      if (!row) {
        return failRes(404, 'unknown-object', `no app-store-sync row for ${type}/${pk}`, cors);
      }
      const outboundLinks =
        type === 'StoreCatalogApp'
          ? snapshot.correspondences.filter((c) => c.package_id === pk)
          : type === 'CloudSiteApp'
            ? snapshot.correspondences.filter((c) => c.site_key === pk)
            : [];
      return jsonRes(
        200,
        {
          ok: true,
          domainId: APP_STORE_SYNC_DOMAIN_ID,
          schema: APP_STORE_SYNC_SCHEMA,
          syncStatus: snapshot.syncStatus,
          snapshotSource,
          basisCid,
          objectType: type,
          primaryKey: pk,
          object: row,
          outboundLinks,
          proposalOnly: true,
          grantsAuthority: false,
          r2Used: false,
          fullTextBytesHeld: 0,
          piiExcluded: true,
        },
        cors,
        head,
      );
    }

    const explicitType = url.searchParams.get('type');
    const typeFilter = explicitType ?? 'AppCorrespondence';
    if (!VALID_OBJECT_TYPE_IDS.has(typeFilter)) {
      return failRes(400, 'invalid-object-type', undefined, cors);
    }
    const relationFilter = url.searchParams.get('relationType');
    if (relationFilter !== null && !VALID_RELATIONS.has(relationFilter)) {
      return failRes(400, 'invalid-relation-type', undefined, cors);
    }
    const q = url.searchParams.get('q');
    if (q !== null && q.length > 120) {
      return failRes(400, 'query-too-long', undefined, cors);
    }
    const defaultLimit = explicitType === null ? APP_STORE_SYNC_MAX_LIMIT : 20;
    const limit = parseBoundedInt(url.searchParams.get('limit'), defaultLimit, 1, APP_STORE_SYNC_MAX_LIMIT, 'invalid-limit');
    const offset = parseBoundedInt(url.searchParams.get('offset'), 0, 0, APP_STORE_SYNC_MAX_OFFSET, 'invalid-offset');

    let rows = typeFilter === 'AppCorrespondence'
      ? enrichCorrespondences(snapshot, snapshot.correspondences)
      : rowsForType(snapshot, typeFilter);
    if (typeFilter === 'AppCorrespondence' && relationFilter) {
      rows = rows.filter((r) => r.relation_type === relationFilter);
    }
    if (q && q.trim()) {
      const needle = q.trim().toLowerCase();
      rows = rows.filter((r) => JSON.stringify(r).toLowerCase().includes(needle));
    }
    const page = rows.slice(offset, offset + limit);
    return jsonRes(
      200,
      {
        ok: true,
        domainId: APP_STORE_SYNC_DOMAIN_ID,
        schema: APP_STORE_SYNC_SCHEMA,
        syncStatus: snapshot.syncStatus,
        snapshotSource,
        basisCid,
        objectType: typeFilter,
        total: rows.length,
        limit,
        offset,
        rows: page,
        objects: page,
        ...(typeFilter === 'AppCorrespondence'
          ? {
              correspondences: page,
              storePointer: snapshot.storePointer,
              summary: snapshot.summary,
              driftView: snapshot.driftView,
              sqlQueries: snapshot.sqlQueries,
            }
          : {}),
        proposalOnly: true,
        grantsAuthority: false,
        r2Used: false,
        fullTextBytesHeld: 0,
        piiExcluded: true,
      },
      cors,
      head,
    );
  } catch (err) {
    if (err instanceof SqlError) {
      return failRes(400, err.code, err.detail ?? err.message, cors);
    }
    return failRes(502, 'app-store-sync-error', err instanceof Error ? err.message : String(err), cors);
  }
}
