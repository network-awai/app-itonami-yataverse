// `yataverse.ontology.snapshot/v2` Cloudflare Worker delivery routes over Backblaze B2 HTTP Range
// (`AWAI-4435`).
//
// Routes:
//   PUT  /ontology/v2/packs/<packCid>          Authenticated ingest of public CARv2 0x0401 pack
//   PUT  /ontology/v2/private-packs/<packCid>  Authenticated ingest of Per-Page AEAD CARv2 pack
//   GET|HEAD /ontology/v2/manifest/<packCid>   Lazy B2 Range read of header + index + manifest
//   GET|HEAD /ontology/v2/shard-summary/<packCid> Fast shard stats/classes/domains metadata summary
//   POST /ontology/v2/query/<packCid>          Lazy B2 Range public query (pointLookup|rangeScan|projectColumns|traverse2Hop)
//   POST /ontology/v2/private-query/<packCid>  Authenticated Per-Page AEAD lazy B2 Range query
//   POST /ontology/v2/sql/<packCid>            Lazy B2 Range SQL with auto column/zone-map/bloom pushdown
//   POST /ontology/v2/sql                      Multi-shard federated SQL over up to 16 CARv2 shards
//   POST /ontology/v2/private-sql/<packCid>    Authenticated Per-Page AEAD lazy-decrypt SQL
//   POST /ontology/v2/object-sets/<packCid>    Lazy B2 Range Foundry ObjectSet v2 dispatch (`openCarObjectSetV2`)
//   POST /ontology/v2/index-lookup/<packCid>   Lazy <=2-Range Zstd B2 inverted index key/prefix lookup
//                                              (a partitioned root pack reads only the partitions it needs, AWAI-4502)
//   POST /ontology/v2/index-lookup             Multi-partition (1..8) inverted index fan-out over B2 Range
//   POST /ontology/v2/compaction/evaluate      VALIDATE_ONLY AsshukuHoshin compaction plan (zero B2 mutation)
//   POST /ontology/v2/compaction/execute       Authenticated VALIDATE_AND_EXECUTE HeadCAS compaction into B2
//   POST /ontology/v2/compaction/publish-delta Authenticated O(Δ) delta pack publish that advances the B2 branch head
//   POST /ontology/v2/compaction/head          Public read of the verified B2 branch head descriptor
//
// Security & operational invariants:
// - Strict CIDv1 `raw` sha2-256 `<packCid>` verification and full CARv2 0x0401 block-level SHA-256
//   verification before storing in B2.
// - `READ_DENY_CIDS` enforced fail-closed (451 / 503) before B2 access and across pack/manifest/block CIDs.
// - Server-side `rangeScan` on `:opaque-unordered` encrypted packs ALWAYS fails closed with HTTP 400
//   `:kotobase.storage/opaque-unordered-range-refused`.
// - Private queries authenticate reader grants from `FOUNDRY_PRIVATE_SNAPSHOT_V2` and keys from
//   `FOUNDRY_PRIVATE_SNAPSHOT_V2_KEYS`, lazily decrypting ONLY touched pages via B2 Range.

import crypto from 'node:crypto';
import { createLocalJWKSet, jwtVerify } from 'jose';
import { CODEC_RAW, SHA2_256, cidToBytes, parseCid, rawCid } from '../../src/cid.mts';
import { CAR_CONTENT_TYPE } from '../../src/car.mts';
import { KIND } from '../../src/receipt.mts';
import { executeSql, parseSql, SqlError } from '../../src/ontology-sql.mts';
import type { SqlArrowType } from '../../src/ontology-sql-types.mts';
import type { SqlTable } from '../../src/osdk/sql-object-set-tables.mts';
import { fitsInt64, int64ToJson, parseInt64 } from '../../src/ontology-sql-int64.mts';
import {
  AsyncCarV2Reader,
  CARV2_DATA_OFFSET,
  CODE_TO_REL_KIND,
  CarV2Reader,
  CidLink,
  DEFAULT_INVERTED_INDEX_LIMIT,
  DEFAULT_MAX_DECOMPRESSED_BYTES,
  DEFAULT_ORDERED_MAP_PROFILE,
  DOMAIN_ATTRIBUTE_ARROW_TYPES,
  DOMAIN_ATTRIBUTE_COLUMNS,
  DOMAIN_ATTRIBUTE_COL_SET,
  ExactF64,
  INVERTED_INDEX_PARTITIONED_SCHEMA,
  INVERTED_INDEX_SCHEMA,
  MAX_INVERTED_INDEX_LIMIT,
  MAX_INVERTED_INDEX_LOOKUP_KEYS,
  PRIVATE_PAGE_DIRECTORY_SCHEMA,
  REL_KIND_TO_CODE,
  SnapshotV2Error,
  assertOrderedRangeAllowed,
  cborValToDatom,
  classMatchesSqlTableName,
  classToSnakeCaseTableName,
  classToSqlTableName,
  compareLexUtf8,
  decodeCanonicalDagCbor,
  encodeEidKey,
  encodeI64Key,
  encodeUtf8,
  escapeLexStr,
  extractLikeLiteralSubstrings,
  getBucketLocator,
  lookupInvertedIndexOverRangeReader,
  maybeDecompressPageBlock,
  openPrivateSnapshotServerView,
  openPrivateSnapshotV2,
  openPrivateSnapshotV2SqlTables,
  openSnapshotV2,
  projectDomainAttributes,
  shouldPruneColumnGroup,
  unpackBoolColumn,
  unpackCidColumn,
  unpackCsrPage,
  unpackF64Column,
  unpackI64Column,
  unpackNullableI64Column,
  unpackNullableUtf8Column,
  unpackUtf8Column,
  isPartitionedInvertedIndexRoot,
  validateInvertedIndexRoot,
  validatePartitionedInvertedIndexRoot,
  validateSnapshotV2Manifest,
  zstdDecompress,
  type ByteSizeScanHit,
  type CarV2ReadOptions,
  type ColumnGroupEntry,
  type DomainAttributeColumnName,
  type EntityRecord,
  type PageCompressionOptions,
  type ProjectedRow,
  type RowGroupPruningFilter,
  type SnapshotV2Manifest,
  type SnapshotV2SqlReadStats,
} from '../../src/snapshot-v2/index.mts';
import {
  createB2HeadCas,
  createB2IpldBlockStore,
  type B2S3ObjectStore,
} from '../../src/ayatori-foundry/ipld-commits.mts';
import {
  B2EdgeCompactionCoordinator,
  type B2BranchHeadDescriptor,
  type B2ImmutablePackStore,
} from '../../src/snapshot-v2/b2-edge-compactor.mts';
import { encodeSchemaDescriptorBlock, schemaDescriptorFromOntologyModel } from '../../src/snapshot-v2/commit-dag.mts';
import { decodeAndVerifyDeltaPackCarV2 } from '../../src/snapshot-v2/write-engine.mts';
import { projectOacToSnapshotV2 } from '../../src/snapshot-v2/oac-projection.mts';
import {
  evaluateCompactionPlan,
  executeOsdkCompaction,
  validateAsshukuHoshin,
  type OsdkCompactionReason,
} from '../../src/snapshot-v2/osdk-compaction-controller.mts';
import type { ZstdCompressFn } from '../../src/snapshot-v2/page-compression.mts';
import type { OntologyModel } from '../../src/osdk/model.mts';
import {
  B2RangeError,
  B2RangeReader,
  createCloudflareEdgeSegmentCache,
  openB2RangeReader,
  parseB2RangeOptions,
  parseContentRange,
  telemetryHeaders,
  type B2RangeAdapter,
  type B2RangeTelemetry,
  type EdgeSegmentCache,
} from './b2-range.mts';
import { blockResource, carResource, claimedCarDigest, isCacao, verifyCacao } from './cacao-auth.mts';
import { FOUNDRY_OAUTH_ISSUER } from './foundry-oauth-token.mts';
import { DENY_HEADERS, DENY_INVALID_ERROR, readDenied, readDenyActive, readDenyList } from './read-deny.mts';
import { sha256, tokenDigest } from './receipts.mts';
import { StoreError } from '../../src/osdk/store.mts';
import {
  openCarObjectSetV2,
  querySnapshotV2ObjectSetView,
  type SnapshotV2ObjectSetRequest,
} from './foundry-object-sets.mts';
import {
  applyReadOnlyCorsHeaders,
  handleReadOnlyCorsPreflight,
  isAllowedBrowserOrigin,
} from '../../src/osdk/cors.mts';

export const SNAPSHOT_V2_PREFIX = '/ontology/v2/';
export const DEFAULT_SNAPSHOT_V2_MAX_PACK_BYTES = 32 * 1024 * 1024;
export const MAX_QUERY_BODY_BYTES = 256 * 1024;
export const MAX_QUERY_RESULT_ROWS = 50_000;
export const MAX_MULTI_SQL_SHARDS = 16;

export const WORKER_SNAPSHOT_V2_SQL_LIMITS = Object.freeze({
  maxQueryBytes: 32 * 1024,
  maxScanRows: 100_000,
  maxResultRows: 10_000,
  maxOutputBytes: 4 * 1024 * 1024,
  timeoutMs: 10_000,
});

const SNAPSHOT_V2_PACK_OFFER = 'Store one verified snapshot/v2 CARv2 pack on yataverse.com (edge gateway; no retention promise).';
const OAUTH_ISSUER = 'https://auth.awai.network';
const OAUTH_ALGORITHMS = ['RS256', 'ES256', 'EdDSA'];
const OAUTH_WRITE_SCOPE = 'api:ontologies-write';
const OAUTH_READ_SCOPE = 'api:ontologies-read';

const JSON_BASE_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
};

const ROUTE_PACK = /^\/ontology\/v2\/packs\/([A-Za-z0-9]+)$/;
const ROUTE_PRIVATE_PACK = /^\/ontology\/v2\/private-packs\/([A-Za-z0-9]+)$/;
const ROUTE_MANIFEST = /^\/ontology\/v2\/manifest\/([A-Za-z0-9]+)$/;
const ROUTE_SHARD_SUMMARY = /^\/ontology\/v2\/shard-summary\/([A-Za-z0-9]+)$/;
const ROUTE_QUERY = /^\/ontology\/v2\/query\/([A-Za-z0-9]+)$/;
const ROUTE_PRIVATE_QUERY = /^\/ontology\/v2\/private-query\/([A-Za-z0-9]+)$/;
const ROUTE_MULTI_SQL = /^\/ontology\/v2\/sql$/;
const ROUTE_SQL = /^\/ontology\/v2\/sql\/([A-Za-z0-9]+)$/;
const ROUTE_PRIVATE_SQL = /^\/ontology\/v2\/private-sql\/([A-Za-z0-9]+)$/;
const ROUTE_OBJECT_SETS = /^\/ontology\/v2\/object-sets\/([A-Za-z0-9]+)$/;
const ROUTE_INDEX_LOOKUP = /^\/ontology\/v2\/index-lookup\/([A-Za-z0-9]+)$/;
const ROUTE_INDEX_LOOKUP_MULTI = /^\/ontology\/v2\/index-lookup$/;
const ROUTE_COMPACTION_EVALUATE = /^\/ontology\/v2\/compaction\/evaluate$/;
const ROUTE_COMPACTION_EXECUTE = /^\/ontology\/v2\/compaction\/execute$/;
const ROUTE_COMPACTION_PUBLISH_DELTA = /^\/ontology\/v2\/compaction\/publish-delta$/;
const ROUTE_COMPACTION_HEAD = /^\/ontology\/v2\/compaction\/head$/;
/** Delta packs published through the Worker (base64 in JSON): bounded well below MAX_BLOCK_BYTES. */
export const MAX_COMPACTION_DELTA_PACK_BYTES = 4 * 1024 * 1024;
export const MAX_INDEX_LOOKUP_PARTITIONS = 8;

export function isSnapshotV2Route(pathname: string): boolean {
  return pathname.startsWith(SNAPSHOT_V2_PREFIX);
}

class RouteHttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail?: string;
  readonly headers: Record<string, string>;

  constructor(status: number, code: string, detail?: string, headers: Record<string, string> = {}) {
    super(detail ? `${code}: ${detail}` : code);
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.headers = headers;
  }
}

const jsonRes = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...JSON_BASE_HEADERS, ...extra } });

const failRes = (status: number, error: string, detail?: string, extra: Record<string, string> = {}) =>
  jsonRes(status, { ok: false, error, ...(detail ? { detail } : {}) }, extra);

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

const contentType = (request: Request) =>
  (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();

function maxPackBytes(env: Record<string, unknown>): number {
  const n = Number(env?.SNAPSHOT_V2_MAX_PACK_BYTES);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_SNAPSHOT_V2_MAX_PACK_BYTES;
}

function parsePackCid(packCid: string) {
  const parsed = parseCid(packCid);
  if (!parsed || parsed.version !== 1 || parsed.codec !== CODEC_RAW || parsed.hashCode !== SHA2_256) {
    throw new RouteHttpError(400, 'bad-pack-cid', 'packCid must be a canonical CIDv1 raw sha2-256');
  }
  return parsed;
}

function assertCidsNotDenied(cids: Iterable<string>, env: Record<string, unknown>): void {
  if (readDenyList(env).invalid) {
    throw new RouteHttpError(503, DENY_INVALID_ERROR, undefined, DENY_HEADERS);
  }
  if (!readDenyActive(env)) return;
  for (const cid of cids) {
    const denied = readDenied(cid, env);
    if (denied) {
      throw new RouteHttpError(denied[0], denied[1], undefined, DENY_HEADERS);
    }
  }
}

function manifestReferencedCids(manifestCid: string, manifest: SnapshotV2Manifest): string[] {
  const cids = [manifestCid, manifest.oacSchemaCid.cid, manifest.views.prollySelective.root.cid];
  if (manifest.views.columnDag) cids.push(manifest.views.columnDag.root.cid);
  if (manifest.views.pagedCsr) cids.push(manifest.views.pagedCsr.root.cid);
  const pdir = (manifest as { privateDirectory?: { root?: CidLink } }).privateDirectory;
  if (pdir?.root instanceof CidLink) cids.push(pdir.root.cid);
  return cids;
}

function serializeValue(v: unknown): unknown {
  if (typeof v === 'bigint') return int64ToJson(v);
  if (v instanceof CidLink) return v.cid;
  if (v instanceof ExactF64) return v.toNumber();
  if (v instanceof Uint8Array) return Buffer.from(v).toString('base64url');
  if (Array.isArray(v)) return v.map(serializeValue);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (val !== undefined) out[k] = serializeValue(val);
    }
    return out;
  }
  return v;
}

function serializeEntity(entity: EntityRecord): Record<string, unknown> {
  return {
    eid: int64ToJson(entity.eid),
    entityClass: entity.entityClass,
    name: entity.name,
    domain: entity.domain,
    relPath: entity.relPath,
    byteSize: int64ToJson(entity.byteSize),
    lineCount: int64ToJson(entity.lineCount),
    symbolCount: int64ToJson(entity.symbolCount),
    exportCount: int64ToJson(entity.exportCount),
    commentRatio: entity.commentRatio.toNumber(),
    isPureForm: entity.isPureForm,
    hasExports: entity.hasExports,
    sourceCid: entity.sourceCid.cid,
    txEpoch: int64ToJson(entity.txEpoch),
  };
}

function serializeProjectedRow(row: ProjectedRow): Record<string, unknown> {
  return {
    eid: int64ToJson(row.eid),
    name: row.name,
    byteSize: int64ToJson(row.byteSize),
    commentRatio: row.commentRatio.toNumber(),
    isPureForm: row.isPureForm,
    sourceCid: row.sourceCid,
  };
}

function serializeByteSizeHit(hit: ByteSizeScanHit): Record<string, unknown> {
  return {
    byteSize: int64ToJson(hit.byteSize),
    eid: int64ToJson(hit.eid),
  };
}

function parseRequiredInt64(raw: unknown, field: string): bigint {
  const parsed = parseInt64(raw);
  if (parsed === undefined) {
    throw new RouteHttpError(400, `invalid-${field}`, `${field} must be a valid int64`);
  }
  return parsed;
}

function parseOptionalRange(raw: unknown, field: string): { lo: bigint; hi: bigint } | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RouteHttpError(400, `invalid-${field}`, `${field} must be { lo, hi }`);
  }
  const obj = raw as Record<string, unknown>;
  const lo = parseRequiredInt64(obj.lo, `${field}.lo`);
  const hi = parseRequiredInt64(obj.hi, `${field}.hi`);
  if (lo > hi) {
    throw new RouteHttpError(400, `invalid-${field}`, `${field}.lo must be <= ${field}.hi`);
  }
  return { lo, hi };
}

function errorToResponse(err: unknown, mode: 'write' | 'read', telemetry?: B2RangeTelemetry): Response {
  const extra = telemetry ? telemetryHeaders(telemetry) : {};
  if (err instanceof RouteHttpError) {
    return failRes(err.status, err.code, err.detail, { ...extra, ...err.headers });
  }
  if (err instanceof B2RangeError) {
    return failRes(err.status, err.code, err.detail, extra);
  }
  if (err instanceof StoreError) {
    const detail = typeof err.parameters?.message === 'string' ? err.parameters.message : err.message;
    return failRes(err.status, err.errorName, detail, extra);
  }
  if (err instanceof SqlError) {
    const status = (
      err.code === 'scan-limit-exceeded' ||
      err.code === 'result-limit-exceeded' ||
      err.code === 'output-size-exceeded' ||
      err.code === 'sql-timeout'
    ) ? 422 : 400;
    return failRes(status, err.code, err.detail ?? err.message, extra);
  }
  if (err instanceof SnapshotV2Error) {
    if (
      err.code === ':kotobase.storage/opaque-unordered-range-refused' ||
      err.code === ':inverted-index/invalid-root' ||
      err.code === ':inverted-index/invalid-bucket' ||
      err.code === ':inverted-index/invalid-bucket-index' ||
      err.code === ':inverted-index/invalid-bucket-count' ||
      err.code === ':inverted-index/too-many-keys' ||
      err.code === ':inverted-index/invalid-key' ||
      err.code === ':inverted-index/invalid-posting'
    ) {
      return failRes(400, err.code, err.detail, extra);
    }
    if (err.code === ':snapshot-v2/scan-limit-exceeded') {
      return failRes(422, 'scan-limit-exceeded', err.detail, extra);
    }
    const status = mode === 'write' ? 400 : 502;
    return failRes(status, err.code, err.detail, extra);
  }
  throw err;
}

// ── OAuth JWT helper (shared with private reader grants & write auth) ────────

async function verifyFoundryOAuthBearer(
  authorization: string | null,
  env: Record<string, unknown>,
  requiredScope: string,
): Promise<{ subject: string; clientId: string } | null> {
  if (!authorization || !authorization.startsWith('Bearer ') || !env.FOUNDRY_OAUTH_JWKS) return null;
  const token = authorization.slice(7).trim();
  if (token.split('.').length !== 3) return null;
  let jwks: unknown;
  try {
    jwks = typeof env.FOUNDRY_OAUTH_JWKS === 'string' ? JSON.parse(env.FOUNDRY_OAUTH_JWKS) : env.FOUNDRY_OAUTH_JWKS;
  } catch {
    throw new RouteHttpError(503, 'oauth-config-invalid', 'FOUNDRY_OAUTH_JWKS is malformed');
  }
  const keySet = createLocalJWKSet(jwks as Parameters<typeof createLocalJWKSet>[0]);
  const audience = typeof env.FOUNDRY_OAUTH_AUDIENCE === 'string' && env.FOUNDRY_OAUTH_AUDIENCE
    ? env.FOUNDRY_OAUTH_AUDIENCE
    : 'https://yataverse.com';
  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(token, keySet, {
      issuer: [OAUTH_ISSUER, FOUNDRY_OAUTH_ISSUER],
      audience,
      algorithms: OAUTH_ALGORITHMS,
      typ: 'at+jwt',
      requiredClaims: ['exp', 'iat', 'sub'],
    });
    payload = verified.payload as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof payload.sub !== 'string' || !payload.sub) return null;
  const scopes = typeof payload.scope === 'string' ? payload.scope.split(' ') : [];
  if (!scopes.includes(requiredScope)) return null;
  const clientId = typeof payload.client_id === 'string'
    ? payload.client_id
    : typeof payload.azp === 'string'
      ? payload.azp
      : '';
  return { subject: payload.sub, clientId };
}

// ── Private Snapshot v2 Reader Grant & Key Resolution ────────────────────────

interface PrivateV2ReaderGrant {
  readonly subject?: string;
  readonly clientId?: string;
  readonly tokenSha256?: string;
  readonly keyId?: string;
}

interface PrivateV2PackPolicy {
  readonly keyId?: string;
  readonly readers: readonly PrivateV2ReaderGrant[];
}

function parsePrivateV2Policy(env: Record<string, unknown>): ReadonlyMap<string, PrivateV2PackPolicy> {
  const raw = env.FOUNDRY_PRIVATE_SNAPSHOT_V2;
  if (raw === undefined || raw === null || raw === '') {
    throw new RouteHttpError(503, 'private-snapshot-v2-not-configured');
  }
  let parsed: unknown;
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    throw new RouteHttpError(503, 'private-snapshot-v2-config-invalid');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RouteHttpError(503, 'private-snapshot-v2-config-invalid');
  }
  const map = new Map<string, PrivateV2PackPolicy>();
  for (const [cid, entry] of Object.entries(parsed as Record<string, unknown>)) {
    const p = parseCid(cid);
    if (!p || p.version !== 1 || p.codec !== CODEC_RAW || p.hashCode !== SHA2_256) {
      throw new RouteHttpError(503, 'private-snapshot-v2-config-invalid');
    }
    let readersRaw: unknown;
    let packKeyId: string | undefined;
    if (Array.isArray(entry)) {
      readersRaw = entry;
    } else if (entry && typeof entry === 'object' && Array.isArray((entry as Record<string, unknown>).readers)) {
      const obj = entry as Record<string, unknown>;
      readersRaw = obj.readers;
      if (obj.keyId !== undefined) {
        if (typeof obj.keyId !== 'string' || !obj.keyId) {
          throw new RouteHttpError(503, 'private-snapshot-v2-config-invalid');
        }
        packKeyId = obj.keyId;
      }
    } else {
      throw new RouteHttpError(503, 'private-snapshot-v2-config-invalid');
    }
    const readers: PrivateV2ReaderGrant[] = [];
    for (const r of readersRaw as unknown[]) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) {
        throw new RouteHttpError(503, 'private-snapshot-v2-config-invalid');
      }
      const ro = r as Record<string, unknown>;
      const tokenSha256 = ro.tokenSha256 !== undefined ? String(ro.tokenSha256).toLowerCase() : undefined;
      if (tokenSha256 !== undefined && !/^[0-9a-f]{64}$/.test(tokenSha256)) {
        throw new RouteHttpError(503, 'private-snapshot-v2-config-invalid');
      }
      const subject = ro.subject !== undefined ? String(ro.subject) : undefined;
      const clientId = ro.clientId !== undefined ? String(ro.clientId) : undefined;
      const keyId = ro.keyId !== undefined ? String(ro.keyId) : undefined;
      if (!tokenSha256 && !(subject && clientId)) {
        throw new RouteHttpError(503, 'private-snapshot-v2-config-invalid');
      }
      readers.push({ subject, clientId, tokenSha256, keyId });
    }
    map.set(cid, { keyId: packKeyId, readers });
  }
  return map;
}

function decodeKey32(encoded: string): Uint8Array | null {
  const trimmed = encoded.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return new Uint8Array(Buffer.from(trimmed, 'hex'));
  }
  if (/^[A-Za-z0-9_-]{43}=?$/.test(trimmed)) {
    const b = new Uint8Array(Buffer.from(trimmed, 'base64url'));
    return b.length === 32 ? b : null;
  }
  if (/^[A-Za-z0-9+/]{43,44}={0,2}$/.test(trimmed)) {
    const b = new Uint8Array(Buffer.from(trimmed, 'base64'));
    return b.length === 32 ? b : null;
  }
  return null;
}

function resolvePrivateV2Key(env: Record<string, unknown>, keyRef: string): Uint8Array {
  const raw = env.FOUNDRY_PRIVATE_SNAPSHOT_V2_KEYS;
  if (raw === undefined || raw === null || raw === '') {
    throw new RouteHttpError(503, 'private-snapshot-v2-keys-not-configured');
  }
  let parsed: unknown;
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    throw new RouteHttpError(503, 'private-snapshot-v2-keys-invalid');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RouteHttpError(503, 'private-snapshot-v2-keys-invalid');
  }
  const encoded = (parsed as Record<string, unknown>)[keyRef];
  if (typeof encoded !== 'string') {
    throw new RouteHttpError(503, 'private-snapshot-v2-key-unavailable');
  }
  const key = decodeKey32(encoded);
  if (!key) {
    throw new RouteHttpError(503, 'private-snapshot-v2-key-invalid');
  }
  return key;
}

async function authenticatePrivateV2Reader(
  request: Request,
  packCid: string,
  env: Record<string, unknown>,
): Promise<{ keyBytes32: Uint8Array; grant: PrivateV2ReaderGrant }> {
  const authorization = request.headers.get('authorization');
  const m = /^Bearer ([\x21-\x7e]{16,4096})$/.exec(authorization ?? '');
  if (!m) {
    throw new RouteHttpError(401, 'unauthorized', 'Bearer credential required', { 'www-authenticate': 'Bearer' });
  }
  const policy = parsePrivateV2Policy(env).get(packCid);
  if (!policy) {
    throw new RouteHttpError(403, 'private-snapshot-v2-forbidden');
  }

  const presentedDigest = crypto.createHash('sha256').update(m[1]).digest();
  let matched: PrivateV2ReaderGrant | null = null;
  for (const grant of policy.readers) {
    if (grant.tokenSha256) {
      const expected = Buffer.from(grant.tokenSha256, 'hex');
      if (crypto.timingSafeEqual(presentedDigest, expected)) {
        matched = grant;
      }
    }
  }

  if (!matched && env.FOUNDRY_OAUTH_JWKS) {
    const oauth = await verifyFoundryOAuthBearer(authorization, env, OAUTH_READ_SCOPE);
    if (oauth) {
      matched = policy.readers.find(
        (g) => g.subject === oauth.subject && g.clientId === oauth.clientId,
      ) ?? null;
    }
  }

  if (!matched) {
    throw new RouteHttpError(403, 'private-snapshot-v2-reader-forbidden');
  }

  const keyRef = matched.keyId ?? policy.keyId ?? packCid;
  const keyBytes32 = resolvePrivateV2Key(env, keyRef);
  return { keyBytes32, grant: matched };
}

function parseAllowBlake3(env: Record<string, unknown>): boolean {
  const raw = env?.SNAPSHOT_V2_ALLOW_BLAKE3;
  return raw === true || raw === '1' || raw === 'true';
}

function parseMaxDecompressedBytes(env: Record<string, unknown>): number {
  const raw = env?.SNAPSHOT_V2_MAX_DECOMPRESSED_BYTES;
  if (raw === undefined || raw === null || raw === '') {
    return DEFAULT_MAX_DECOMPRESSED_BYTES;
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_MAX_DECOMPRESSED_BYTES;
  return Math.max(1024, Math.min(DEFAULT_MAX_DECOMPRESSED_BYTES, Math.floor(n)));
}

function workerCarReadOptions(env: Record<string, unknown>): CarV2ReadOptions {
  return parseAllowBlake3(env) ? { allowBlake3: true } : {};
}

function workerCompressionOptions(env: Record<string, unknown>): PageCompressionOptions {
  const allowBlake3 = parseAllowBlake3(env);
  return {
    decompress: zstdDecompress,
    maxDecompressedBytes: parseMaxDecompressedBytes(env),
    ...(allowBlake3 ? { multihash: { allowBlake3: true } } : {}),
  };
}

function resolveEdgeCache(
  deps: Record<string, unknown> | undefined,
  env: Record<string, unknown>,
): EdgeSegmentCache | undefined {
  const disabled = env?.SNAPSHOT_V2_DISABLE_EDGE_CACHE;
  if (disabled === true || disabled === '1' || disabled === 'true') {
    return undefined;
  }
  if (deps && 'edgeCache' in deps) {
    const candidate = deps.edgeCache;
    if (candidate === null || candidate === false) return undefined;
    if (
      candidate &&
      typeof (candidate as EdgeSegmentCache).match === 'function' &&
      typeof (candidate as EdgeSegmentCache).put === 'function'
    ) {
      return candidate as EdgeSegmentCache;
    }
  }
  return createCloudflareEdgeSegmentCache() ?? undefined;
}

// ── Async Public Snapshot v2 Reader (Lazy over B2 Range) ─────────────────────

class AsyncPublicSnapshotV2Reader {
  readonly carv2: AsyncCarV2Reader;
  readonly manifestCid: string;
  readonly manifest: SnapshotV2Manifest;
  private readonly env: Record<string, unknown>;
  private readonly compressionOpts: PageCompressionOptions;
  private readonly blockCache = new Map<string, Uint8Array>();

  private constructor(
    carv2: AsyncCarV2Reader,
    manifestCid: string,
    manifest: SnapshotV2Manifest,
    env: Record<string, unknown>,
    compressionOpts: PageCompressionOptions,
  ) {
    this.carv2 = carv2;
    this.manifestCid = manifestCid;
    this.manifest = manifest;
    this.env = env;
    this.compressionOpts = compressionOpts;
  }

  static async open(rangeReader: B2RangeReader, env: Record<string, unknown>): Promise<AsyncPublicSnapshotV2Reader> {
    const carOpts = workerCarReadOptions(env);
    const compressionOpts = workerCompressionOptions(env);
    const carv2 = await AsyncCarV2Reader.open(rangeReader, carOpts);
    const manifestCid = carv2.roots[0];
    assertCidsNotDenied([manifestCid], env);
    const manifestRaw = await carv2.getBlock(manifestCid, { verify: true });
    const manifestUnwrapped = maybeDecompressPageBlock(manifestCid, manifestRaw, compressionOpts);
    if (manifestUnwrapped.wasCompressed && manifestUnwrapped.plaintextCid !== manifestCid) {
      assertCidsNotDenied([manifestUnwrapped.plaintextCid], env);
    }
    const manifest = validateSnapshotV2Manifest(decodeCanonicalDagCbor(manifestUnwrapped.bytes));
    assertCidsNotDenied(manifestReferencedCids(manifestCid, manifest), env);
    return new AsyncPublicSnapshotV2Reader(carv2, manifestCid, manifest, env, compressionOpts);
  }

  async getBlock(cid: string): Promise<Uint8Array> {
    const cached = this.blockCache.get(cid);
    if (cached) return cached;
    assertCidsNotDenied([cid], this.env);
    const raw = await this.carv2.getBlock(cid, { verify: true });
    const unwrapped = maybeDecompressPageBlock(cid, raw, this.compressionOpts);
    if (unwrapped.wasCompressed && unwrapped.plaintextCid !== cid) {
      assertCidsNotDenied([unwrapped.plaintextCid], this.env);
    }
    this.blockCache.set(cid, unwrapped.bytes);
    return unwrapped.bytes;
  }

  async getCbor<T = Record<string, unknown>>(cid: string): Promise<T> {
    return decodeCanonicalDagCbor<T>(await this.getBlock(cid));
  }

  private async indexRootsFor(indexName: string, targetEid: bigint | null): Promise<string[]> {
    const idxManifest = await this.getCbor<Record<string, unknown>>(this.manifest.views.prollySelective.root.cid);
    if (idxManifest.root_mode === 'single-root') {
      const indexes = idxManifest.indexes as Record<string, CidLink | undefined>;
      const link = indexes[indexName];
      return link ? [link.cid] : [];
    }
    const out: string[] = [];
    const shards = idxManifest.shards as Record<string, CidLink>;
    const bounds = idxManifest.shard_bounds as Record<string, [bigint, bigint]>;
    for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
      const [lo, hi] = bounds[cname];
      if (targetEid !== null && (targetEid < lo || targetEid > hi)) continue;
      const sub = await this.getCbor<{ indexes: Record<string, CidLink | undefined> }>(shards[cname].cid);
      const link = sub.indexes[indexName];
      if (link) out.push(link.cid);
    }
    return out;
  }

  private async scanTreeRange(rootCid: string, lo: string, hi: string): Promise<Array<[string, unknown]>> {
    if (compareLexUtf8(lo, hi) >= 0) return [];
    const out: Array<[string, unknown]> = [];
    const walk = async (cid: string): Promise<void> => {
      const node = await this.getCbor<{
        kind: string;
        entries?: Array<[string, unknown]>;
        children?: Array<[string, CidLink]>;
      }>(cid);
      if (node.kind === 'leaf') {
        const entries = node.entries!;
        let l = 0;
        let r = entries.length;
        while (l < r) {
          const m = (l + r) >>> 1;
          if (compareLexUtf8(entries[m][0], lo) < 0) l = m + 1;
          else r = m;
        }
        for (let i = l; i < entries.length; i++) {
          const [k, v] = entries[i];
          if (compareLexUtf8(k, hi) >= 0) break;
          out.push([k, v]);
        }
      } else {
        const children = node.children!;
        let prevMax = '';
        for (let i = 0; i < children.length; i++) {
          const [maxK, link] = children[i];
          if (i > 0 && compareLexUtf8(prevMax, hi) >= 0) break;
          if (compareLexUtf8(maxK, lo) >= 0) await walk(link.cid);
          prevMax = maxK;
        }
      }
    };
    await walk(rootCid);
    return out;
  }

  private async collectColumnGroups(): Promise<ColumnGroupEntry[]> {
    if (!this.manifest.views.columnDag) return [];
    const colRoot = await this.getCbor<Record<string, unknown>>(this.manifest.views.columnDag.root.cid);
    if (colRoot.root_mode === 'single-root') {
      return colRoot.groups as ColumnGroupEntry[];
    }
    const out: ColumnGroupEntry[] = [];
    const shards = colRoot.shards as Record<string, CidLink>;
    for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
      const sub = await this.getCbor<{ groups: ColumnGroupEntry[] }>(shards[cname].cid);
      out.push(...sub.groups);
    }
    return out;
  }

  async pointLookup(eid: bigint): Promise<{ entity: EntityRecord; outEdges: Array<[string, bigint]> } | null> {
    const ek = encodeEidKey(eid);
    const lo = `${ek}|`;
    const hi = `${ek}}`;
    const fields: Record<string, unknown> = {};
    const outEdges: Array<[string, bigint]> = [];
    let txEpoch = 1n;
    for (const root of await this.indexRootsFor('EAVT', eid)) {
      for (const [, val] of await this.scanTreeRange(root, lo, hi)) {
        const d = cborValToDatom(val as unknown[]);
        if (d.e !== eid) continue;
        if (d.vType === 'Ref') {
          outEdges.push([d.a, d.v as bigint]);
        } else {
          fields[d.a] = d.v;
          txEpoch = d.tx;
        }
      }
    }
    if (Object.keys(fields).length === 0) return null;
    outEdges.sort((a, b) => {
      const c = compareLexUtf8(a[0], b[0]);
      if (c !== 0) return c;
      return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
    });
    const entity: EntityRecord = {
      eid,
      entityClass: fields[':kotoba/entity-class'] as string,
      name: fields[':kotoba/name'] as string,
      domain: fields[':kotoba/domain'] as string,
      relPath: fields[':kotoba/rel-path'] as string,
      byteSize: fields[':kotoba/byte-size'] as bigint,
      lineCount: fields[':kotoba/line-count'] as bigint,
      symbolCount: fields[':kotoba/symbol-count'] as bigint,
      exportCount: fields[':kotoba/export-count'] as bigint,
      commentRatio: fields[':kotoba/comment-ratio'] as ExactF64,
      isPureForm: fields[':kotoba/is-pure-form'] as boolean,
      hasExports: fields[':kotoba/has-exports'] as boolean,
      sourceCid: fields[':kotoba/source-cid'] as CidLink,
      txEpoch,
    };
    return { entity, outEdges };
  }

  async rangeScanByteSize(
    lo: bigint,
    hi: bigint,
    options: { preferColumnZoneMap?: boolean } = {},
  ): Promise<ByteSizeScanHit[]> {
    assertOrderedRangeAllowed({
      ...DEFAULT_ORDERED_MAP_PROFILE,
      comparator: this.manifest.views.prollySelective.comparator ?? ':lexicographic-utf8',
    });
    if (options.preferColumnZoneMap && this.manifest.views.columnDag) {
      const groups = await this.collectColumnGroups();
      const hits: ByteSizeScanHit[] = [];
      for (const g of groups) {
        if (g.max_byte_size < lo || g.min_byte_size >= hi) continue;
        const rg = await this.getCbor<{ cols: Record<string, CidLink> }>(g.cid.cid);
        const eids = unpackI64Column(await this.getBlock(rg.cols.eid.cid));
        const sizes = unpackI64Column(await this.getBlock(rg.cols.byte_size.cid));
        for (let i = 0; i < eids.length; i++) {
          if (sizes[i] >= lo && sizes[i] < hi) {
            hits.push({ byteSize: sizes[i], eid: eids[i] });
            if (hits.length > MAX_QUERY_RESULT_ROWS) {
              throw new RouteHttpError(422, 'result-limit-exceeded', `exceeded max rows ${MAX_QUERY_RESULT_ROWS}`);
            }
          }
        }
      }
      hits.sort((a, b) => (a.byteSize !== b.byteSize ? (a.byteSize < b.byteSize ? -1 : 1) : (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0)));
      return hits;
    }

    const ak = escapeLexStr(':kotoba/byte-size');
    const kLo = `${ak}|${encodeI64Key(lo)}|`;
    const kHi = `${ak}|${encodeI64Key(hi)}|`;
    const out: ByteSizeScanHit[] = [];
    for (const root of await this.indexRootsFor('AVET', null)) {
      for (const [, val] of await this.scanTreeRange(root, kLo, kHi)) {
        const d = cborValToDatom(val as unknown[]);
        out.push({ byteSize: d.v as bigint, eid: d.e });
        if (out.length > MAX_QUERY_RESULT_ROWS) {
          throw new RouteHttpError(422, 'result-limit-exceeded', `exceeded max rows ${MAX_QUERY_RESULT_ROWS}`);
        }
      }
    }
    out.sort((a, b) => (a.byteSize !== b.byteSize ? (a.byteSize < b.byteSize ? -1 : 1) : (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0)));
    return out;
  }

  async projectColumns(): Promise<ProjectedRow[]> {
    if (this.manifest.views.columnDag) {
      const groups = await this.collectColumnGroups();
      const out: ProjectedRow[] = [];
      for (const g of groups) {
        const rg = await this.getCbor<{ cols: Record<string, CidLink> }>(g.cid.cid);
        const eids = unpackI64Column(await this.getBlock(rg.cols.eid.cid));
        const names = unpackUtf8Column(await this.getBlock(rg.cols.name.cid));
        const sizes = unpackI64Column(await this.getBlock(rg.cols.byte_size.cid));
        const ratios = unpackF64Column(await this.getBlock(rg.cols.comment_ratio.cid));
        const pures = unpackBoolColumn(await this.getBlock(rg.cols.is_pure_form.cid));
        const cids = unpackCidColumn(await this.getBlock(rg.cols.source_cid.cid));
        for (let i = 0; i < eids.length; i++) {
          out.push({
            eid: eids[i],
            name: names[i],
            byteSize: sizes[i],
            commentRatio: ratios[i],
            isPureForm: pures[i],
            sourceCid: cids[i].cid,
          });
          if (out.length > MAX_QUERY_RESULT_ROWS) {
            throw new RouteHttpError(422, 'result-limit-exceeded', `exceeded max rows ${MAX_QUERY_RESULT_ROWS}`);
          }
        }
      }
      out.sort((a, b) => (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0));
      return out;
    }

    const wanted = new Set([':kotoba/name', ':kotoba/byte-size', ':kotoba/comment-ratio', ':kotoba/is-pure-form', ':kotoba/source-cid']);
    const byEid = new Map<bigint, Record<string, unknown>>();
    for (const root of await this.indexRootsFor('EAVT', null)) {
      for (const [, val] of await this.scanTreeRange(root, '', '\uffff')) {
        const d = cborValToDatom(val as unknown[]);
        if (!wanted.has(d.a)) continue;
        let rec = byEid.get(d.e);
        if (!rec) { rec = {}; byEid.set(d.e, rec); }
        rec[d.a] = d.v;
      }
    }
    return [...byEid.keys()]
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((eid) => {
        const f = byEid.get(eid)!;
        return {
          eid,
          name: f[':kotoba/name'] as string,
          byteSize: f[':kotoba/byte-size'] as bigint,
          commentRatio: f[':kotoba/comment-ratio'] as ExactF64,
          isPureForm: f[':kotoba/is-pure-form'] as boolean,
          sourceCid: (f[':kotoba/source-cid'] as CidLink).cid,
        };
      });
  }

  async traverse2Hop(startEid: bigint, relKind = ':kotoba/requires'): Promise<bigint[]> {
    if (this.manifest.views.pagedCsr) {
      const relCode = REL_KIND_TO_CODE[relKind];
      if (relCode === undefined) return [];
      const csrRoot = await this.getCbor<Record<string, unknown>>(this.manifest.views.pagedCsr.root.cid);
      const fwdPages: Array<{ min_eid: bigint; max_eid: bigint; cid: CidLink }> = [];
      if (csrRoot.root_mode === 'single-root') {
        fwdPages.push(...(csrRoot.fwd_pages as typeof fwdPages));
      } else {
        const shards = csrRoot.shards as Record<string, CidLink>;
        for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
          const sub = await this.getCbor<{ fwd_pages: typeof fwdPages }>(shards[cname].cid);
          fwdPages.push(...sub.fwd_pages);
        }
      }
      const neighbors = async (eid: bigint): Promise<bigint[]> => {
        for (const p of fwdPages) {
          if (p.min_eid <= eid && eid <= p.max_eid) {
            const csr = unpackCsrPage(await this.getBlock(p.cid.cid));
            const found = csr.outNeighbors(eid, relCode);
            if (found !== null) return found;
          }
        }
        return [];
      };
      const hop1 = await neighbors(startEid);
      const reached = new Set<bigint>(hop1);
      for (const mid of hop1) {
        for (const dst of await neighbors(mid)) {
          if (dst !== startEid) reached.add(dst);
        }
      }
      return [...reached].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    }

    const ak = escapeLexStr(relKind);
    const outEdges = async (eid: bigint): Promise<bigint[]> => {
      const ek = encodeEidKey(eid);
      const lo = `${ek}|${ak}|`;
      const hi = `${ek}|${ak}}`;
      const targets: bigint[] = [];
      for (const root of await this.indexRootsFor('EAVT', eid)) {
        for (const [, val] of await this.scanTreeRange(root, lo, hi)) {
          const d = cborValToDatom(val as unknown[]);
          targets.push(d.v as bigint);
        }
      }
      return targets;
    };
    const hop1 = await outEdges(startEid);
    const reached = new Set<bigint>(hop1);
    for (const mid of hop1) {
      for (const dst of await outEdges(mid)) {
        if (dst !== startEid) reached.add(dst);
      }
    }
    return [...reached].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  async collectSummaryMetadata(): Promise<{
    minEid: bigint | null;
    maxEid: bigint | null;
    minByteSize: bigint | null;
    maxByteSize: bigint | null;
    entityClasses: string[];
    entityDomainsCount: number;
    entityDomains?: string[];
    entityDomainsTruncated: boolean;
  }> {
    const classSet = new Set<string>();
    const domainSet = new Set<string>();
    let minEid: bigint | null = null;
    let maxEid: bigint | null = null;
    let minByteSize: bigint | null = null;
    let maxByteSize: bigint | null = null;

    if (this.manifest.views.columnDag) {
      const colRoot = await this.getCbor<Record<string, unknown>>(this.manifest.views.columnDag.root.cid);
      const isSharded = colRoot.root_mode !== 'single-root';
      const groups: ColumnGroupEntry[] = [];
      if (!isSharded) {
        groups.push(...(colRoot.groups as ColumnGroupEntry[]));
      } else {
        const shards = colRoot.shards as Record<string, CidLink>;
        for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
          classSet.add(cname);
          const sub = await this.getCbor<{ groups: ColumnGroupEntry[] }>(shards[cname].cid);
          groups.push(...sub.groups);
        }
      }

      for (const g of groups) {
        if (minEid === null || g.min_eid < minEid) minEid = g.min_eid;
        if (maxEid === null || g.max_eid > maxEid) maxEid = g.max_eid;
        if (minByteSize === null || g.min_byte_size < minByteSize) minByteSize = g.min_byte_size;
        if (maxByteSize === null || g.max_byte_size > maxByteSize) maxByteSize = g.max_byte_size;

        let needClassCol = false;
        let needDomainCol = false;
        if (Array.isArray(g.classSet)) {
          for (const cls of g.classSet) classSet.add(cls);
        } else if (!isSharded) {
          needClassCol = true;
        }
        if (Array.isArray(g.domainSet)) {
          for (const dom of g.domainSet) domainSet.add(dom);
        } else {
          needDomainCol = true;
        }

        if (needClassCol || needDomainCol) {
          const rg = await this.getCbor<{ cols: Record<string, CidLink> }>(g.cid.cid);
          if (needClassCol && rg.cols.class) {
            for (const cls of unpackUtf8Column(await this.getBlock(rg.cols.class.cid))) {
              classSet.add(cls);
            }
          }
          if (needDomainCol && rg.cols.domain) {
            for (const dom of unpackUtf8Column(await this.getBlock(rg.cols.domain.cid))) {
              domainSet.add(dom);
            }
          }
        }
      }
    } else {
      for (const root of await this.indexRootsFor('EAVT', null)) {
        for (const [, val] of await this.scanTreeRange(root, '', '\uffff')) {
          const d = cborValToDatom(val as unknown[]);
          if (d.vType === 'Ref') continue;
          if (minEid === null || d.e < minEid) minEid = d.e;
          if (maxEid === null || d.e > maxEid) maxEid = d.e;
          if (d.a === ':kotoba/entity-class' && typeof d.v === 'string') {
            classSet.add(d.v);
          } else if (d.a === ':kotoba/domain' && typeof d.v === 'string') {
            domainSet.add(d.v);
          } else if (d.a === ':kotoba/byte-size' && typeof d.v === 'bigint') {
            if (minByteSize === null || d.v < minByteSize) minByteSize = d.v;
            if (maxByteSize === null || d.v > maxByteSize) maxByteSize = d.v;
          }
        }
      }
    }

    const entityClasses = [...classSet].sort(compareLexUtf8);
    const entityDomainsCount = domainSet.size;
    const entityDomainsTruncated = entityDomainsCount > 200;
    return {
      minEid,
      maxEid,
      minByteSize,
      maxByteSize,
      entityClasses,
      entityDomainsCount,
      ...(entityDomainsTruncated ? {} : { entityDomains: [...domainSet].sort(compareLexUtf8) }),
      entityDomainsTruncated,
    };
  }
}

// ── Store Adapter Helpers ────────────────────────────────────────────────────

export interface SnapshotV2Store {
  headSnapshotV2Pack(packCid: string): Promise<Response>;
  getSnapshotV2PackRange(packCid: string, start: number, end: number): Promise<Response>;
  putSnapshotV2Pack(packCid: string, bytes: Uint8Array, digestHex: string): Promise<Response>;
  headPrivateSnapshotV2Pack(packCid: string): Promise<Response>;
  getPrivateSnapshotV2PackRange(packCid: string, start: number, end: number): Promise<Response>;
  putPrivateSnapshotV2Pack(packCid: string, bytes: Uint8Array, digestHex: string): Promise<Response>;
}

export interface SnapshotV2WorkerHelpers {
  readCapped(source: Request | Response, cap: number): Promise<Buffer | null>;
  admitWriteRequest(request: Request, env: Record<string, unknown>): Promise<[number, string, Record<string, string>?] | null>;
  admitWriteBytes(request: Request, env: Record<string, unknown>, bytes: number): Promise<[number, string, Record<string, string>?] | null>;
  receipts: {
    begin(claim: Record<string, unknown>): Promise<Record<string, unknown>>;
    finish(begun: Record<string, unknown>, claim: Record<string, unknown>): Promise<Record<string, unknown>>;
  } | null;
  requestIdOf(request: Request, contentDigest: Uint8Array): { requestId?: Uint8Array; error?: [number, string] };
  tokenAllowed(authorization: string | null, configured: unknown): boolean;
  writeAuthFailure(request: Request, env: Record<string, unknown>): Response | null;
  x402For(request: Request, env: Record<string, unknown>): Record<string, unknown> | null;
  x402Offer(x402: Record<string, unknown>, request: Request, cap: number, description: string): { response?: Response; payment?: unknown };
  x402Charge(
    x402: Record<string, unknown>,
    payment: unknown,
    request: Request,
    size: number,
    description: string,
    claimFor: (requester: Uint8Array) => Record<string, unknown>,
    ops: NonNullable<SnapshotV2WorkerHelpers['receipts']>,
    deps: Record<string, unknown>,
  ): Promise<{ response?: Response; claim?: Record<string, unknown>; begun?: Record<string, unknown>; paid?: string | null }>;
  paidHeaders(paid: string | null | undefined): Record<string, string>;
  withHeaders(res: Response, extra: Record<string, string>): Response;
  storeFailure(err: unknown): Response;
  logWrite(deps: Record<string, unknown>, scheme: string, kind: string, bytes: number): void;
}

function adapterFor(store: SnapshotV2Store, packCid: string, isPrivate: boolean): B2RangeAdapter {
  return isPrivate
    ? {
        head: () => store.headPrivateSnapshotV2Pack(packCid),
        getRange: (start, end) => store.getPrivateSnapshotV2PackRange(packCid, start, end),
      }
    : {
        head: () => store.headSnapshotV2Pack(packCid),
        getRange: (start, end) => store.getSnapshotV2PackRange(packCid, start, end),
      };
}

// ── PUT Pack Validation & Durability Confirmation ────────────────────────────

async function validateFullPackBeforeStore(
  bytes: Uint8Array,
  isPrivate: boolean,
  env: Record<string, unknown>,
): Promise<{
  manifestCid: string;
  manifest: SnapshotV2Manifest | null;
  blockCount: number;
  compressedBlocks: number;
  statsOverride?: Record<string, unknown>;
}> {
  const carOpts = workerCarReadOptions(env);
  const compressionOpts = workerCompressionOptions(env);
  const carv2 = new CarV2Reader(bytes, carOpts);
  if (carv2.indexOffset === 0 || carv2.indexedBlockCount === 0) {
    throw new RouteHttpError(400, 'carv2-index-required', 'snapshot/v2 pack requires CARv2 0x0401 MultihashIndexSorted');
  }
  const payloadStart = carv2.dataOffset + carv2.headerFrameLength;
  const payloadLen = carv2.dataSize - carv2.headerFrameLength;
  if (payloadLen <= 0) {
    throw new RouteHttpError(400, 'carv2-empty-payload', 'CARv2 archive contains no blocks');
  }

  // Verify every block's CIDv1 encoding (rejects CIDv0 fail-closed) and multihash digest sequentially.
  const blocks = carv2.readContiguousRange(payloadStart, payloadLen, { verify: true });
  if (blocks.size !== carv2.indexedBlockCount) {
    throw new RouteHttpError(400, 'carv2-index-count-mismatch', `blocks=${blocks.size} != indexed=${carv2.indexedBlockCount}`);
  }
  for (const cid of blocks.keys()) {
    if (!carv2.hasBlock(cid)) {
      throw new RouteHttpError(400, 'carv2-index-missing-block', `block ${cid} absent from 0x0401 index`);
    }
  }
  // Enforce READ_DENY_CIDS across EVERY block inside the pack before storing.
  assertCidsNotDenied(blocks.keys(), env);

  if (!isPrivate) {
    // Validate and transparently decompress every `yataverse.snapshot-v2.compressed-page/v1` block
    // fail-closed (enforcing maxDecompressedBytes, RFC 8878 checksums, and plaintext_cid digest)
    // and check READ_DENY_CIDS against unwrapped plaintext CIDs before persisting to B2.
    let compressedBlocks = 0;
    const unwrappedPlaintextCids: string[] = [];
    for (const [cid, rawBlock] of blocks.entries()) {
      const dec = maybeDecompressPageBlock(cid, rawBlock, compressionOpts);
      if (dec.wasCompressed) {
        compressedBlocks += 1;
        if (dec.plaintextCid !== cid) {
          unwrappedPlaintextCids.push(dec.plaintextCid);
        }
      }
    }
    if (unwrappedPlaintextCids.length > 0) {
      assertCidsNotDenied(unwrappedPlaintextCids, env);
    }

    const rootCid = carv2.roots[0];
    const rootRawBlock = blocks.get(rootCid);
    if (!rootRawBlock) {
      throw new RouteHttpError(400, 'snapshot-v2-missing-root-block', `missing declared root block ${rootCid}`);
    }
    const unwrappedRoot = maybeDecompressPageBlock(rootCid, rootRawBlock, compressionOpts);
    const decodedRoot = decodeCanonicalDagCbor<Record<string, unknown>>(unwrappedRoot.bytes);
    if (isPartitionedInvertedIndexRoot(decodedRoot)) {
      // AWAI-4502 partitioned root: one block listing v1 partition packs (each PUT on its own).
      const pRoot = validatePartitionedInvertedIndexRoot(decodedRoot);
      if (blocks.size !== 1) {
        throw new RouteHttpError(400, 'inverted-index-partitioned-root-extra-blocks', 'partitioned root pack must hold exactly one block');
      }
      for (const cid of pRoot.partitionPackCids) parsePackCid(cid);
      assertCidsNotDenied(pRoot.partitionPackCids, env);
      return {
        manifestCid: rootCid,
        manifest: null,
        blockCount: blocks.size,
        compressedBlocks,
        statsOverride: {
          schema: pRoot.schema,
          partitionBits: pRoot.partitionBits,
          partitionCount: BigInt(pRoot.partitionPackCids.length),
          keyCount: pRoot.keyCount,
          entryCount: pRoot.entryCount,
          fullTextBytesHeld: pRoot.fullTextBytesHeld,
          piiExcluded: pRoot.piiExcluded,
          r2Used: pRoot.r2Used,
        },
      };
    }
    if (decodedRoot && typeof decodedRoot === 'object' && !Array.isArray(decodedRoot) && decodedRoot.schema === INVERTED_INDEX_SCHEMA) {
      const idxRoot = validateInvertedIndexRoot(decodedRoot);
      const bCount = Number(idxRoot.bucketCount);
      for (let b = 0; b < bCount; b++) {
        const loc = getBucketLocator(idxRoot, b);
        if (!loc) continue;
        if (!blocks.has(loc.cid)) {
          throw new RouteHttpError(400, 'inverted-index-missing-bucket-block', `missing inverted-index bucket block ${loc.cid}`);
        }
        assertCidsNotDenied([loc.cid], env);
      }
      return {
        manifestCid: rootCid,
        manifest: null,
        blockCount: blocks.size,
        compressedBlocks,
        statsOverride: {
          schema: idxRoot.schema,
          bucketCount: idxRoot.bucketCount,
          keyCount: idxRoot.keyCount,
          entryCount: idxRoot.entryCount,
          compression: idxRoot.compression,
          fullTextBytesHeld: idxRoot.fullTextBytesHeld,
          piiExcluded: idxRoot.piiExcluded,
          r2Used: idxRoot.r2Used,
        },
      };
    }

    const snap = openSnapshotV2(bytes, { ...carOpts, compression: compressionOpts });
    if (snap.manifest.encryption.mode !== 'none') {
      throw new RouteHttpError(400, 'public-pack-must-not-be-encrypted', 'use /ontology/v2/private-packs/<packCid> for encrypted packs');
    }
    assertCidsNotDenied(manifestReferencedCids(snap.manifestCid, snap.manifest), env);
    for (const declaredRootCid of [
      snap.manifestCid,
      snap.manifest.views.prollySelective.root.cid,
      ...(snap.manifest.views.columnDag ? [snap.manifest.views.columnDag.root.cid] : []),
      ...(snap.manifest.views.pagedCsr ? [snap.manifest.views.pagedCsr.root.cid] : []),
    ]) {
      if (!blocks.has(declaredRootCid)) {
        throw new RouteHttpError(400, 'snapshot-v2-missing-root-block', `missing declared root block ${declaredRootCid}`);
      }
    }
    return { manifestCid: snap.manifestCid, manifest: snap.manifest, blockCount: blocks.size, compressedBlocks };
  }

  const serverView = await openPrivateSnapshotServerView(bytes);
  assertCidsNotDenied(manifestReferencedCids(serverView.manifestCid, serverView.manifest), env);
  const dirCid = serverView.manifest.privateDirectory.root.cid;
  const dirBytes = blocks.get(dirCid);
  if (!dirBytes) {
    throw new RouteHttpError(400, 'private-directory-missing', `missing privateDirectory block ${dirCid}`);
  }
  const rawDir = decodeCanonicalDagCbor<{
    schema?: unknown;
    snapshot_epoch?: unknown;
    entries?: unknown[];
  }>(dirBytes);
  if (
    !rawDir ||
    rawDir.schema !== PRIVATE_PAGE_DIRECTORY_SCHEMA ||
    rawDir.snapshot_epoch !== serverView.manifest.privateDirectory.snapshotEpoch ||
    !Array.isArray(rawDir.entries)
  ) {
    throw new RouteHttpError(400, 'private-directory-invalid', 'malformed private directory block');
  }
  const dirCidsToCheck: string[] = [];
  for (const item of rawDir.entries) {
    if (!Array.isArray(item) || item.length !== 4) {
      throw new RouteHttpError(400, 'private-directory-invalid', 'malformed private directory entry');
    }
    const [pLink, cLink, viewKind, pageIndex] = item;
    if (
      !(pLink instanceof CidLink) ||
      !(cLink instanceof CidLink) ||
      (viewKind !== 'prolly-selective' && viewKind !== 'column-dag' && viewKind !== 'paged-csr') ||
      typeof pageIndex !== 'bigint'
    ) {
      throw new RouteHttpError(400, 'private-directory-invalid', 'invalid private directory entry fields');
    }
    if (!blocks.has(cLink.cid)) {
      throw new RouteHttpError(400, 'private-cipher-block-missing', `cipher block ${cLink.cid} missing from pack`);
    }
    dirCidsToCheck.push(pLink.cid, cLink.cid);
  }
  assertCidsNotDenied(dirCidsToCheck, env);
  return { manifestCid: serverView.manifestCid, manifest: serverView.manifest, blockCount: blocks.size, compressedBlocks: 0 };
}

async function storeAndConfirmPack(
  store: SnapshotV2Store,
  packCid: string,
  bytes: Uint8Array,
  digestHex: string,
  isPrivate: boolean,
): Promise<[number, string] | null> {
  const putRes = isPrivate
    ? await store.putPrivateSnapshotV2Pack(packCid, bytes, digestHex)
    : await store.putSnapshotV2Pack(packCid, bytes, digestHex);
  if (putRes.status !== 200) {
    return [502, `store-write-failed-${putRes.status}`];
  }

  const adapter = adapterFor(store, packCid, isPrivate);
  const headRes = await adapter.head();
  if (headRes.status !== 200) {
    return [502, `readback-head-failed-${headRes.status}`];
  }
  const headLen = headRes.headers.get('content-length');
  if (headLen !== null && headLen.trim() !== String(bytes.length)) {
    return [502, 'readback-head-size-mismatch'];
  }

  const probeEnd = Math.min(bytes.length - 1, CARV2_DATA_OFFSET - 1);
  const rangeRes = await adapter.getRange(0, probeEnd);
  if (rangeRes.status !== 206) {
    await rangeRes.body?.cancel();
    return [502, `readback-range-failed-${rangeRes.status}`];
  }
  const cr = parseContentRange(rangeRes.headers.get('content-range'));
  if (!cr || cr.start !== 0 || cr.end !== probeEnd || cr.total !== bytes.length) {
    await rangeRes.body?.cancel();
    return [502, 'readback-content-range-mismatch'];
  }
  const probeBuf = new Uint8Array(await rangeRes.arrayBuffer());
  const expected = bytes.subarray(0, probeEnd + 1);
  if (probeBuf.length !== expected.length) {
    return [502, 'readback-range-length-mismatch'];
  }
  for (let i = 0; i < expected.length; i++) {
    if (probeBuf[i] !== expected[i]) {
      return [502, 'readback-header-mismatch'];
    }
  }
  return null;
}

// ── Route Handlers ───────────────────────────────────────────────────────────

async function handlePutPack(
  request: Request,
  packCid: string,
  isPrivate: boolean,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'PUT') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'PUT' });
  }
  if (!store || !helpers.receipts) return failRes(503, 'store-not-configured');
  const parsed = parsePackCid(packCid);
  assertCidsNotDenied([packCid], env);
  if (contentType(request) !== CAR_CONTENT_TYPE) {
    return failRes(415, 'content-type-must-be-ipld-car');
  }

  // Write authentication: x402 | CACAO | OAuth | Write Token
  const authorization = request.headers.get('authorization');
  const x402 = helpers.x402For(request, env);
  if (x402?.error) {
    const [st, code] = x402.error as [number, string];
    return failRes(st, code);
  }
  const viaCacao = !x402 && isCacao(authorization);
  let cacaoDid: string | null = null;
  let cacaoCarDigest: string | null = null;
  let oauthSubject: string | null = null;

  if (x402) {
    // Verified & settled after body validation.
  } else if (viaCacao) {
    cacaoCarDigest = claimedCarDigest(authorization);
    const resource = cacaoCarDigest ? carResource(cacaoCarDigest) : blockResource(packCid);
    const v = verifyCacao(authorization, resource, env, deps);
    if (v.error) {
      return failRes(v.error[0], v.error[1], undefined, v.error[0] === 401 ? { 'www-authenticate': 'CACAO' } : {});
    }
    cacaoDid = v.did;
  } else if (helpers.tokenAllowed(authorization, env.WRITE_TOKEN_SHA256)) {
    // Write token accepted.
  } else {
    const oauth = await verifyFoundryOAuthBearer(authorization, env, OAUTH_WRITE_SCOPE);
    if (oauth) {
      oauthSubject = oauth.subject;
    } else {
      const denied = helpers.writeAuthFailure(request, env);
      if (denied) return denied;
    }
  }

  const limited = await helpers.admitWriteRequest(request, env);
  if (limited) return failRes(limited[0], limited[1], undefined, limited[2]);

  const cap = maxPackBytes(env);
  let payment: unknown = null;
  if (x402) {
    const offer = helpers.x402Offer(x402, request, cap, SNAPSHOT_V2_PACK_OFFER);
    if (offer.response) return offer.response;
    payment = offer.payment;
  }

  const rawBuf = await helpers.readCapped(request, cap);
  if (!rawBuf) return failRes(413, 'pack-too-large');
  const bytes = new Uint8Array(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength);

  if (viaCacao && cacaoCarDigest && hex(sha256(bytes)) !== cacaoCarDigest) {
    return failRes(403, 'cacao-resource-does-not-match-this-write');
  }
  const overBytes = await helpers.admitWriteBytes(request, env, bytes.length);
  if (overBytes) return failRes(overBytes[0], overBytes[1], undefined, overBytes[2]);

  if (rawCid(bytes) !== packCid) {
    return failRes(400, 'pack-does-not-hash-to-cid');
  }

  const validated = await validateFullPackBeforeStore(bytes, isPrivate, env);
  const contentDigest = new Uint8Array(parsed.digest);
  const digestHex = hex(contentDigest);
  const rid = helpers.requestIdOf(request, contentDigest);
  if (rid.error) return failRes(rid.error[0], rid.error[1]);

  const claimFor = (requester: Uint8Array) => ({
    kind: KIND.car,
    subject: cidToBytes(packCid),
    size: bytes.length,
    contentDigest,
    requestId: rid.requestId!,
    requester,
  });

  let claim: Record<string, unknown>;
  let begun: Record<string, unknown>;
  let paid: string | null = null;
  let scheme: string;

  if (x402) {
    const c = await helpers.x402Charge(
      x402,
      payment,
      request,
      bytes.length,
      SNAPSHOT_V2_PACK_OFFER,
      claimFor,
      helpers.receipts,
      deps,
    );
    if (c.response) return c.response;
    claim = c.claim!;
    begun = c.begun!;
    paid = c.paid ?? null;
    scheme = 'x402';
  } else {
    const requester = cacaoDid
      ? sha256(cacaoDid)
      : oauthSubject
        ? sha256(`oauth:${OAUTH_ISSUER}:${oauthSubject}`)
        : tokenDigest(authorization);
    scheme = cacaoDid ? 'cacao' : oauthSubject ? 'oauth' : 'token';
    claim = claimFor(requester);
    begun = await helpers.receipts.begin(claim);
    if (begun.error) {
      const [st, code] = begun.error as [number, string];
      return failRes(st, code);
    }
  }

  let receipt: Record<string, unknown>;
  try {
    const err = await storeAndConfirmPack(store, packCid, bytes, digestHex, isPrivate);
    if (err) return failRes(err[0], err[1], undefined, helpers.paidHeaders(paid));
    receipt = await helpers.receipts.finish(begun, claim);
  } catch (e) {
    if (!paid) throw e;
    return helpers.withHeaders(helpers.storeFailure(e), helpers.paidHeaders(paid));
  }
  if (receipt.error) {
    const [st, code] = receipt.error as [number, string];
    return failRes(st, code, undefined, helpers.paidHeaders(paid));
  }

  helpers.logWrite(deps, scheme, isPrivate ? 'snapshot-v2-private-pack' : 'snapshot-v2-pack', bytes.length);
  return jsonRes(
    201,
    {
      ok: true,
      packCid,
      manifestCid: validated.manifestCid,
      private: isPrivate,
      bytes: bytes.length,
      blocks: validated.blockCount,
      compressedBlocks: validated.compressedBlocks,
      stats: serializeValue(validated.manifest ? validated.manifest.stats : validated.statsOverride),
      verified: true,
      receipt: receipt.json,
      receiptCid: receipt.cid,
      ...(begun.pending ? { reservation: 'pending' } : {}),
    },
    helpers.paidHeaders(paid),
  );
}

async function handleManifest(
  request: Request,
  packCid: string,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'GET, HEAD' });
  }
  parsePackCid(packCid);
  // Fail-closed security invariant: check READ_DENY_CIDS BEFORE consulting EdgeSegmentCache or B2.
  assertCidsNotDenied([packCid], env);
  if (!store) return failRes(503, 'store-not-configured');

  let rangeReader: B2RangeReader | undefined;
  try {
    const edgeCache = resolveEdgeCache(deps, env);
    rangeReader = await openB2RangeReader(adapterFor(store, packCid, false), env, {
      edgeCache,
      packCid,
    });
    const reader = await AsyncPublicSnapshotV2Reader.open(rangeReader, env);
    const telemetry = rangeReader.telemetry();
    const payload = JSON.stringify({
      ok: true,
      packCid,
      manifestCid: reader.manifestCid,
      manifest: serializeValue(reader.manifest),
      telemetry,
    });
    return new Response(request.method === 'HEAD' ? null : payload, {
      status: 200,
      headers: {
        ...JSON_BASE_HEADERS,
        'cache-control': 'public, max-age=31536000, immutable',
        etag: `"${packCid}.manifest"`,
        ...telemetryHeaders(telemetry),
      },
    });
  } catch (err) {
    return errorToResponse(err, 'read', rangeReader?.telemetry());
  }
}

async function readJsonObject(
  request: Request,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Record<string, unknown>> {
  const raw = await helpers.readCapped(request, MAX_QUERY_BODY_BYTES);
  if (!raw) throw new RouteHttpError(413, 'body-too-large');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new RouteHttpError(400, 'body-not-json');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RouteHttpError(400, 'invalid-request-body', 'body must be a JSON object');
  }
  return parsed as Record<string, unknown>;
}

async function handlePublicQuery(
  request: Request,
  packCid: string,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  }
  parsePackCid(packCid);
  // Fail-closed security invariant: check READ_DENY_CIDS BEFORE consulting EdgeSegmentCache or B2.
  assertCidsNotDenied([packCid], env);
  if (!store) return failRes(503, 'store-not-configured');

  const body = await readJsonObject(request, helpers);
  const op = body.op;
  if (op !== 'pointLookup' && op !== 'rangeScan' && op !== 'projectColumns' && op !== 'traverse2Hop') {
    return failRes(400, 'invalid-query-op', 'op must be pointLookup, rangeScan, projectColumns, or traverse2Hop');
  }

  let rangeReader: B2RangeReader | undefined;
  try {
    const edgeCache = resolveEdgeCache(deps, env);
    rangeReader = await openB2RangeReader(adapterFor(store, packCid, false), env, {
      edgeCache,
      packCid,
    });
    const reader = await AsyncPublicSnapshotV2Reader.open(rangeReader, env);

    let result: unknown;
    if (op === 'pointLookup') {
      const eid = parseRequiredInt64(body.eid, 'eid');
      const hit = await reader.pointLookup(eid);
      result = hit
        ? {
            found: true,
            entity: serializeEntity(hit.entity),
            outEdges: hit.outEdges.map(([rel, dst]) => [rel, int64ToJson(dst)]),
          }
        : { found: false, entity: null, outEdges: [] };
    } else if (op === 'rangeScan') {
      const lo = parseRequiredInt64(body.lo, 'lo');
      const hi = parseRequiredInt64(body.hi, 'hi');
      const preferColumnZoneMap = body.preferColumnZoneMap === true;
      const hits = await reader.rangeScanByteSize(lo, hi, { preferColumnZoneMap });
      result = { count: hits.length, hits: hits.map(serializeByteSizeHit) };
    } else if (op === 'projectColumns') {
      const offset = body.offset === undefined ? 0 : Number(body.offset);
      const limit = body.limit === undefined ? MAX_QUERY_RESULT_ROWS : Number(body.limit);
      if (!Number.isInteger(offset) || offset < 0) {
        throw new RouteHttpError(400, 'invalid-offset', 'offset must be a non-negative integer');
      }
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_QUERY_RESULT_ROWS) {
        throw new RouteHttpError(400, 'invalid-limit', `limit must be between 1 and ${MAX_QUERY_RESULT_ROWS}`);
      }
      const all = await reader.projectColumns();
      const slice = all.slice(offset, offset + limit);
      result = { totalRows: all.length, rowCount: slice.length, rows: slice.map(serializeProjectedRow) };
    } else {
      const startEid = parseRequiredInt64(body.startEid, 'startEid');
      const relKind = typeof body.relKind === 'string' && body.relKind ? body.relKind : ':kotoba/requires';
      const reached = await reader.traverse2Hop(startEid, relKind);
      result = { startEid: int64ToJson(startEid), relKind, reached: reached.map(int64ToJson) };
    }

    const telemetry = rangeReader.telemetry();
    return jsonRes(
      200,
      {
        ok: true,
        packCid,
        manifestCid: reader.manifestCid,
        op,
        result,
        telemetry,
      },
      telemetryHeaders(telemetry),
    );
  } catch (err) {
    return errorToResponse(err, 'read', rangeReader?.telemetry());
  }
}

async function handlePrivateQuery(
  request: Request,
  packCid: string,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  }
  parsePackCid(packCid);
  // Fail-closed security invariant: check READ_DENY_CIDS BEFORE auth/EdgeSegmentCache/B2.
  assertCidsNotDenied([packCid], env);
  if (!store) return failRes(503, 'store-not-configured');

  const { keyBytes32 } = await authenticatePrivateV2Reader(request, packCid, env);
  const body = await readJsonObject(request, helpers);
  const op = body.op;
  if (op !== 'pointLookup' && op !== 'rangeScan' && op !== 'projectColumns' && op !== 'traverse2Hop') {
    return failRes(400, 'invalid-query-op', 'op must be pointLookup, rangeScan, projectColumns, or traverse2Hop');
  }

  let rangeReader: B2RangeReader | undefined;
  try {
    const edgeCache = resolveEdgeCache(deps, env);
    rangeReader = await openB2RangeReader(adapterFor(store, packCid, true), env, {
      edgeCache,
      packCid,
    });

    // Server-side `rangeScan` on an encrypted `:opaque-unordered` pack MUST fail closed with HTTP 400
    // `:kotobase.storage/opaque-unordered-range-refused` without decrypting any pages.
    if (op === 'rangeScan') {
      const lo = parseRequiredInt64(body.lo, 'lo');
      const hi = parseRequiredInt64(body.hi, 'hi');
      const serverView = await openPrivateSnapshotServerView(rangeReader);
      assertCidsNotDenied(manifestReferencedCids(serverView.manifestCid, serverView.manifest), env);
      serverView.rangeScanByteSize(lo, hi);
    }

    const reader = await openPrivateSnapshotV2(rangeReader, keyBytes32, { cacheDecryptedPages: true });
    assertCidsNotDenied(manifestReferencedCids(reader.manifestCid, reader.manifest), env);
    reader.resetReadStats();

    let result: unknown;
    if (op === 'pointLookup') {
      const eid = parseRequiredInt64(body.eid, 'eid');
      const hit = await reader.pointLookup(eid);
      result = hit
        ? {
            found: true,
            entity: serializeEntity(hit.entity),
            outEdges: hit.outEdges.map(([rel, dst]) => [rel, int64ToJson(dst)]),
          }
        : { found: false, entity: null, outEdges: [] };
    } else if (op === 'projectColumns') {
      const offset = body.offset === undefined ? 0 : Number(body.offset);
      const limit = body.limit === undefined ? MAX_QUERY_RESULT_ROWS : Number(body.limit);
      if (!Number.isInteger(offset) || offset < 0) {
        throw new RouteHttpError(400, 'invalid-offset', 'offset must be a non-negative integer');
      }
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_QUERY_RESULT_ROWS) {
        throw new RouteHttpError(400, 'invalid-limit', `limit must be between 1 and ${MAX_QUERY_RESULT_ROWS}`);
      }
      const all = await reader.projectColumns();
      const slice = all.slice(offset, offset + limit);
      result = { totalRows: all.length, rowCount: slice.length, rows: slice.map(serializeProjectedRow) };
    } else {
      const startEid = parseRequiredInt64(body.startEid, 'startEid');
      const relKind = typeof body.relKind === 'string' && body.relKind ? body.relKind : ':kotoba/requires';
      const reached = await reader.traverse2Hop(startEid, relKind);
      result = { startEid: int64ToJson(startEid), relKind, reached: reached.map(int64ToJson) };
    }

    const privateStats = reader.readStats();
    const telemetry = rangeReader.telemetry();
    return jsonRes(
      200,
      {
        ok: true,
        packCid,
        manifestCid: reader.manifestCid,
        op,
        result,
        privateStats,
        telemetry,
      },
      telemetryHeaders(telemetry),
    );
  } catch (err) {
    return errorToResponse(err, 'read', rangeReader?.telemetry());
  }
}

// ── Worker SQL Materializer (Transparent Zstd + Multi-Hash + READ_DENY_CIDS) ─

const WORKER_SQL_STANDARD_COLUMNS = [
  'eid',
  'class',
  'name',
  'domain',
  'rel_path',
  'byte_size',
  'line_count',
  'symbol_count',
  'export_count',
  'comment_ratio',
  'is_pure_form',
  'has_exports',
  'source_cid',
  'tx_epoch',
] as const;

type WorkerSqlColumnName = (typeof WORKER_SQL_STANDARD_COLUMNS)[number];

const WORKER_SQL_ARROW_TYPES: Readonly<Record<WorkerSqlColumnName, SqlArrowType>> = Object.freeze({
  eid: 'Int64',
  class: 'Utf8',
  name: 'Utf8',
  domain: 'Utf8',
  rel_path: 'Utf8',
  byte_size: 'Int64',
  line_count: 'Int64',
  symbol_count: 'Int64',
  export_count: 'Int64',
  comment_ratio: 'Float64',
  is_pure_form: 'Bool',
  has_exports: 'Bool',
  source_cid: 'Utf8',
  tx_epoch: 'Int64',
});

function buildWorkerSqlTable(
  name: string,
  rows: Record<string, unknown>[],
  columnNames: readonly string[],
  columnTypeMap: ReadonlyMap<string, SqlArrowType>,
  options: { pkColumn: string | null; ontologyKind: 'objectType' | 'relation' },
): SqlTable {
  const columnMap = new Map<string, string>();
  const columnTypes = new Map<string, SqlArrowType>();
  for (const col of columnNames) {
    columnMap.set(col.toLowerCase(), col);
    const t = columnTypeMap.get(col);
    if (t) columnTypes.set(col, t);
  }
  const pkIndex = options.pkColumn
    ? new Map(rows.map((r) => [String(r[options.pkColumn!]), r]))
    : null;
  return {
    name,
    rows,
    columnMap,
    columnTypes,
    tableKind: 'ontology',
    ontologyKind: options.ontologyKind,
    pkColumn: options.pkColumn,
    pkIndex,
    palantirDeclaredCols: new Set(columnNames),
  };
}

const INT64_MIN = -(1n << 63n);
const INT64_EXCLUSIVE_MAX = 1n << 63n;
const KNOWN_CSR_LINK_TABLES = new Set(['edges', 'requires', 'declares_ref', 'references_authority']);
const CSR_LINK_COLUMNS = new Set(['src_eid', 'dst_eid', 'rel_kind']);
const WORKER_STANDARD_COL_SET: ReadonlySet<string> = new Set(WORKER_SQL_STANDARD_COLUMNS);

export interface Int64HalfOpenRange {
  readonly lo: bigint;
  readonly hi: bigint;
}

export interface WorkerSqlPushdownHints {
  readonly inferredColumns: WorkerSqlColumnName[];
  readonly inferredDomainColumns: DomainAttributeColumnName[];
  readonly inferredEidRange: Int64HalfOpenRange | null;
  readonly inferredByteSizeRange: Int64HalfOpenRange | null;
  readonly inferredClassValues: string[] | null;
  readonly inferredDomainValues: string[] | null;
  readonly inferredNameTrigramSubstrings: string[];
  readonly inferredExternalIdGroups: string[][];
  readonly inferredIncludeCsrLinkTables: boolean;
  readonly fallbackReason: string | null;
  readonly soleTargetClassTable: string | null;
}

export interface AppliedWorkerSqlPushdown extends WorkerSqlPushdownHints {
  readonly appliedColumns: WorkerSqlColumnName[];
  readonly appliedDomainColumns: DomainAttributeColumnName[];
  readonly appliedEidRange: Int64HalfOpenRange | null;
  readonly appliedByteSizeRange: Int64HalfOpenRange | null;
}

function isCsrLinkTableName(tableName: string): boolean {
  const lower = tableName.toLowerCase();
  return KNOWN_CSR_LINK_TABLES.has(lower) || /^rel_\d+$/.test(lower);
}

function intersectHalfOpenRanges(
  a: Int64HalfOpenRange | null | undefined,
  b: Int64HalfOpenRange | null | undefined,
): Int64HalfOpenRange | null {
  if (!a && !b) return null;
  if (!a) return b!;
  if (!b) return a;
  const lo = a.lo >= b.lo ? a.lo : b.lo;
  const hi = a.hi <= b.hi ? a.hi : b.hi;
  return lo <= hi ? { lo, hi } : { lo, hi: lo };
}

function serializeOptionalRange(range: Int64HalfOpenRange | null): { lo: number | string; hi: number | string } | null {
  if (!range) return null;
  return { lo: int64ToJson(range.lo), hi: int64ToJson(range.hi) };
}

function serializeAutoPushdown(applied: AppliedWorkerSqlPushdown): Record<string, unknown> {
  return {
    inferredColumns: applied.inferredColumns,
    inferredDomainColumns: applied.inferredDomainColumns,
    inferredEidRange: serializeOptionalRange(applied.inferredEidRange),
    inferredByteSizeRange: serializeOptionalRange(applied.inferredByteSizeRange),
    inferredClassValues: applied.inferredClassValues,
    inferredDomainValues: applied.inferredDomainValues,
    inferredNameTrigramSubstrings: applied.inferredNameTrigramSubstrings,
    inferredExternalIdGroups: applied.inferredExternalIdGroups,
    appliedColumns: applied.appliedColumns,
    appliedDomainColumns: applied.appliedDomainColumns,
    appliedEidRange: serializeOptionalRange(applied.appliedEidRange),
    appliedByteSizeRange: serializeOptionalRange(applied.appliedByteSizeRange),
    inferredIncludeCsrLinkTables: applied.inferredIncludeCsrLinkTables,
    fallbackReason: applied.fallbackReason,
  };
}

function flattenAndConjuncts(expr: Record<string, unknown> | null | undefined, out: Record<string, unknown>[]): void {
  if (!expr) return;
  if (expr.kind === 'binary' && expr.op === 'AND') {
    flattenAndConjuncts(expr.left as Record<string, unknown> | undefined, out);
    flattenAndConjuncts(expr.right as Record<string, unknown> | undefined, out);
    return;
  }
  out.push(expr);
}

function resolveSqlInt64Constant(
  expr: Record<string, unknown> | null | undefined,
  paramMap: ReadonlyMap<string, unknown>,
): bigint | null {
  if (!expr) return null;
  if (expr.kind === 'literal') {
    const val = expr.value;
    if (typeof val === 'bigint') return fitsInt64(val) ? val : null;
    if (typeof val === 'number' && Number.isSafeInteger(val)) {
      const b = BigInt(val);
      return fitsInt64(b) ? b : null;
    }
    return null;
  }
  if (expr.kind === 'unary' && expr.op === '-') {
    const inner = resolveSqlInt64Constant(expr.expr as Record<string, unknown> | undefined, paramMap);
    if (inner === null) return null;
    const neg = -inner;
    return fitsInt64(neg) ? neg : null;
  }
  if (expr.kind === 'var' && expr.marker !== 'positional' && typeof expr.name === 'string') {
    const raw = paramMap.get(expr.name.toLowerCase());
    if (raw === undefined || raw === null) return null;
    return parseInt64(raw) ?? null;
  }
  return null;
}

function resolveSqlStringConstant(
  expr: Record<string, unknown> | null | undefined,
  paramMap: ReadonlyMap<string, unknown>,
): string | null {
  if (!expr) return null;
  if (expr.kind === 'literal' && typeof expr.value === 'string') {
    return expr.value;
  }
  if (expr.kind === 'var' && expr.marker !== 'positional' && typeof expr.name === 'string') {
    const raw = paramMap.get(expr.name.toLowerCase());
    return typeof raw === 'string' ? raw : null;
  }
  return null;
}

type PushdownTextColumn = 'class' | 'domain' | 'name' | 'rel_path' | 'external_id' | 'entity_key';
const PUSHDOWN_TEXT_COLUMNS: ReadonlySet<string> = new Set([
  'class',
  'domain',
  'name',
  'rel_path',
  'external_id',
  'entity_key',
]);

function matchTargetPushdownTextColumn(
  expr: Record<string, unknown> | null | undefined,
  fromAliases: ReadonlySet<string>,
): PushdownTextColumn | null {
  let cur = expr;
  for (let depth = 0; depth < 3 && cur; depth++) {
    if (cur.kind === 'column' && typeof cur.column === 'string') {
      if (typeof cur.table === 'string' && !fromAliases.has(cur.table.toLowerCase())) return null;
      const col = cur.column.toLowerCase();
      return PUSHDOWN_TEXT_COLUMNS.has(col) ? (col as PushdownTextColumn) : null;
    }
    if (
      cur.kind === 'call' &&
      typeof cur.fn === 'string' &&
      (cur.fn === 'LOWER' || cur.fn === 'UPPER' || cur.fn === 'TRIM') &&
      Array.isArray(cur.args) &&
      cur.args.length === 1
    ) {
      cur = cur.args[0] as Record<string, unknown> | undefined;
      continue;
    }
    return null;
  }
  return null;
}

function intersectStringValues(
  current: string[] | null,
  incoming: readonly string[],
): string[] {
  const dedup: string[] = [];
  const seen = new Set<string>();
  for (const s of incoming) {
    const norm = s.trim();
    const key = norm.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      dedup.push(norm);
    }
  }
  if (current === null) return dedup;
  const incomingLower = new Set(dedup.map((s) => s.toLowerCase()));
  return current.filter((s) => incomingLower.has(s.toLowerCase()));
}

function matchTargetPushdownColumn(
  expr: Record<string, unknown> | null | undefined,
  fromAliases: ReadonlySet<string>,
): 'eid' | 'byte_size' | null {
  if (!expr || expr.kind !== 'column' || typeof expr.column !== 'string') return null;
  if (typeof expr.table === 'string' && !fromAliases.has(expr.table.toLowerCase())) return null;
  const col = expr.column.toLowerCase();
  return col === 'eid' || col === 'byte_size' ? col : null;
}

function flipComparisonOp(op: string): string | null {
  switch (op) {
    case '=': return '=';
    case '>=': return '<=';
    case '>': return '<';
    case '<=': return '>=';
    case '<': return '>';
    default: return null;
  }
}

function rangeFromComparison(op: string, value: bigint): Int64HalfOpenRange | null {
  switch (op) {
    case '=':
      return { lo: value, hi: value + 1n };
    case '>=':
      return { lo: value, hi: INT64_EXCLUSIVE_MAX };
    case '>':
      return { lo: value + 1n, hi: INT64_EXCLUSIVE_MAX };
    case '<=':
      return { lo: INT64_MIN, hi: value + 1n };
    case '<':
      return { lo: INT64_MIN, hi: value };
    default:
      return null;
  }
}

function joinMatchesFromEidToJoinSrcEid(
  onExpr: Record<string, unknown> | null | undefined,
  fromAliases: ReadonlySet<string>,
  joinAliases: ReadonlySet<string>,
): boolean {
  if (!onExpr) return false;
  const conjuncts: Record<string, unknown>[] = [];
  flattenAndConjuncts(onExpr, conjuncts);
  for (const c of conjuncts) {
    if (c.kind !== 'binary' || c.op !== '=') continue;
    const left = c.left as Record<string, unknown> | undefined;
    const right = c.right as Record<string, unknown> | undefined;
    if (!left || !right || left.kind !== 'column' || right.kind !== 'column') continue;
    const lCol = String(left.column ?? '').toLowerCase();
    const rCol = String(right.column ?? '').toLowerCase();
    const lTbl = typeof left.table === 'string' ? left.table.toLowerCase() : null;
    const rTbl = typeof right.table === 'string' ? right.table.toLowerCase() : null;
    const leftIsFromEid = lCol === 'eid' && (lTbl === null || fromAliases.has(lTbl));
    const rightIsJoinSrc = rCol === 'src_eid' && (rTbl === null || joinAliases.has(rTbl));
    const rightIsFromEid = rCol === 'eid' && (rTbl === null || fromAliases.has(rTbl));
    const leftIsJoinSrc = lCol === 'src_eid' && (lTbl === null || joinAliases.has(lTbl));
    if ((leftIsFromEid && rightIsJoinSrc) || (rightIsFromEid && leftIsJoinSrc)) {
      return true;
    }
  }
  return false;
}

/**
 * Deterministic, fail-safe SQL AST hint extractor for column projection, half-open int64
 * zone-map/EID pushdown, and Paged CSR link table demand inference.
 */
export function extractWorkerSqlPushdownHints(
  sql: string,
  params?: Record<string, unknown>,
  options: { allowRangePushdown?: boolean } = {},
): WorkerSqlPushdownHints {
  let ast: Record<string, unknown>;
  try {
    ast = parseSql(sql, { maxQueryBytes: WORKER_SNAPSHOT_V2_SQL_LIMITS.maxQueryBytes }) as Record<string, unknown>;
  } catch {
    return {
      inferredColumns: [...WORKER_SQL_STANDARD_COLUMNS],
      inferredDomainColumns: [],
      inferredEidRange: null,
      inferredByteSizeRange: null,
      inferredClassValues: null,
      inferredDomainValues: null,
      inferredNameTrigramSubstrings: [],
      inferredExternalIdGroups: [],
      inferredIncludeCsrLinkTables: false,
      fallbackReason: 'parse-error',
      soleTargetClassTable: null,
    };
  }

  const referencedColumns = new Set<WorkerSqlColumnName>(['eid', 'class']);
  const referencedDomainColumns = new Set<DomainAttributeColumnName>();
  let inferredIncludeCsrLinkTables = false;
  let fallbackReason: string | null = null;
  let hasSubqueryAnywhere = false;

  const setFallback = (reason: string): void => {
    if (fallbackReason === null) fallbackReason = reason;
  };

  const paramMap = new Map<string, unknown>();
  if (Array.isArray(ast.declares)) {
    for (const decl of ast.declares as Array<Record<string, unknown>>) {
      if (decl.kind === 'objectSet') {
        setFallback('declare-object-set');
      } else if (decl.kind === 'scalar' && typeof decl.name === 'string' && decl.defaultExpr) {
        const defInt = resolveSqlInt64Constant(decl.defaultExpr as Record<string, unknown>, paramMap);
        if (defInt !== null) {
          paramMap.set(decl.name.toLowerCase(), defInt);
        } else {
          const defStr = resolveSqlStringConstant(decl.defaultExpr as Record<string, unknown>, paramMap);
          if (defStr !== null) paramMap.set(decl.name.toLowerCase(), defStr);
        }
      }
    }
  }
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      const clean = k.startsWith('@') ? k.slice(1) : k;
      paramMap.set(clean.toLowerCase(), v);
    }
  }

  const walkExpr = (expr: unknown, cteNames: ReadonlySet<string>): void => {
    if (!expr || typeof expr !== 'object') return;
    const node = expr as Record<string, unknown>;
    switch (node.kind) {
      case 'literal':
      case 'var':
        return;
      case 'star':
        setFallback('select-star');
        return;
      case 'column': {
        if (typeof node.column === 'string') {
          const col = node.column.toLowerCase();
          if (WORKER_STANDARD_COL_SET.has(col)) {
            referencedColumns.add(col as WorkerSqlColumnName);
          } else if (DOMAIN_ATTRIBUTE_COL_SET.has(col)) {
            referencedDomainColumns.add(col as DomainAttributeColumnName);
            referencedColumns.add('name');
            referencedColumns.add('domain');
            referencedColumns.add('rel_path');
          } else if (CSR_LINK_COLUMNS.has(col)) {
            inferredIncludeCsrLinkTables = true;
          }
        }
        return;
      }
      case 'unary':
      case 'not':
      case 'is_null':
      case 'cast':
      case 'extract':
      case 'explode':
      case 'field_access':
      case 'pagination':
        walkExpr(node.expr ?? node.arg, cteNames);
        return;
      case 'index_access':
        walkExpr(node.expr, cteNames);
        walkExpr(node.index, cteNames);
        return;
      case 'binary':
        walkExpr(node.left, cteNames);
        walkExpr(node.right, cteNames);
        return;
      case 'between':
        walkExpr(node.expr, cteNames);
        walkExpr(node.low, cteNames);
        walkExpr(node.high, cteNames);
        return;
      case 'in':
        walkExpr(node.expr, cteNames);
        if (Array.isArray(node.items)) {
          for (const item of node.items) walkExpr(item, cteNames);
        }
        return;
      case 'like':
      case 'rlike':
        walkExpr(node.expr, cteNames);
        walkExpr(node.pattern, cteNames);
        if (node.escape) walkExpr(node.escape, cteNames);
        return;
      case 'case':
        if (node.subject) walkExpr(node.subject, cteNames);
        if (Array.isArray(node.branches)) {
          for (const br of node.branches as Array<Record<string, unknown>>) {
            walkExpr(br.when, cteNames);
            walkExpr(br.then, cteNames);
          }
        }
        if (node.elseExpr) walkExpr(node.elseExpr, cteNames);
        return;
      case 'call':
        if (Array.isArray(node.args)) {
          for (const a of node.args) walkExpr(a, cteNames);
        }
        return;
      case 'agg': {
        const arg = node.arg as Record<string, unknown> | undefined;
        if (!(node.fn === 'COUNT' && arg?.kind === 'star')) {
          walkExpr(arg, cteNames);
        }
        if (Array.isArray(node.extraArgs)) {
          for (const a of node.extraArgs) walkExpr(a, cteNames);
        }
        return;
      }
      case 'window': {
        if (Array.isArray(node.args)) {
          node.args.forEach((a, idx) => {
            if (idx === 0 && node.fn === 'COUNT' && (a as Record<string, unknown> | undefined)?.kind === 'star') {
              return;
            }
            walkExpr(a, cteNames);
          });
        }
        if (Array.isArray(node.partitionBy)) {
          for (const p of node.partitionBy) walkExpr(p, cteNames);
        }
        if (Array.isArray(node.orderBy)) {
          for (const o of node.orderBy as Array<Record<string, unknown>>) walkExpr(o.expr, cteNames);
        }
        return;
      }
      case 'subquery_scalar':
      case 'exists':
        hasSubqueryAnywhere = true;
        walkQuery(node.query, cteNames, false);
        return;
      case 'in_subquery':
        hasSubqueryAnywhere = true;
        walkExpr(node.expr, cteNames);
        walkQuery(node.query, cteNames, false);
        return;
      default:
        setFallback(`unknown-ast-kind:${String(node.kind)}`);
        return;
    }
  };

  const inspectTableSource = (src: Record<string, unknown> | null | undefined, cteNames: ReadonlySet<string>, isDerivedContext: boolean): void => {
    if (!src) return;
    if (src.subquery) {
      hasSubqueryAnywhere = true;
      walkQuery(src.subquery, cteNames, true);
      return;
    }
    if (typeof src.table === 'string') {
      const tbl = src.table.toLowerCase();
      if (tbl !== '__dual' && !cteNames.has(tbl) && isCsrLinkTableName(tbl)) {
        inferredIncludeCsrLinkTables = true;
      }
      if (isDerivedContext && !cteNames.has(tbl)) {
        // Derived queries referencing tables still inspect columns above.
      }
    }
  };

  const walkQuery = (qUnknown: unknown, outerCteNames: ReadonlySet<string>, isDerivedOrCte: boolean): void => {
    if (!qUnknown || typeof qUnknown !== 'object') return;
    const q = qUnknown as Record<string, unknown>;
    const cteNames = new Set(outerCteNames);

    if (Array.isArray(q.ctes)) {
      for (const cte of q.ctes as Array<Record<string, unknown>>) {
        if (Array.isArray(cte.columns) && cte.columns.length > 0) {
          setFallback('cte-column-aliasing');
        }
        walkQuery(cte.query, cteNames, true);
        if (typeof cte.name === 'string') {
          cteNames.add(cte.name.toLowerCase());
        }
      }
    }

    if (q.kind === 'values') {
      if (isDerivedOrCte) setFallback('derived-table-aliasing');
      if (Array.isArray(q.rows)) {
        for (const row of q.rows as unknown[][]) {
          for (const cell of row) walkExpr(cell, cteNames);
        }
      }
      return;
    }

    if (q.kind === 'set_op') {
      if (isDerivedOrCte) setFallback('derived-table-aliasing');
      walkQuery(q.left, cteNames, false);
      walkQuery(q.right, cteNames, false);
      if (Array.isArray(q.orderBy)) {
        for (const o of q.orderBy as Array<Record<string, unknown>>) walkExpr(o.expr, cteNames);
      }
      return;
    }

    if (q.kind !== 'select') {
      setFallback(`unknown-ast-kind:${String(q.kind)}`);
      return;
    }

    inspectTableSource(q.from as Record<string, unknown> | undefined, cteNames, isDerivedOrCte);
    if (Array.isArray(q.joins)) {
      for (const j of q.joins as Array<Record<string, unknown>>) {
        inspectTableSource(j, cteNames, isDerivedOrCte);
        if (j.on) walkExpr(j.on, cteNames);
      }
    }
    if (Array.isArray(q.select)) {
      for (const item of q.select as Array<Record<string, unknown>>) {
        if (isDerivedOrCte && item.alias !== null && item.alias !== undefined) {
          setFallback('derived-table-aliasing');
        }
        walkExpr(item.expr, cteNames);
      }
    }
    if (q.where) walkExpr(q.where, cteNames);
    if (Array.isArray(q.groupBy)) {
      for (const g of q.groupBy) walkExpr(g, cteNames);
    }
    if (q.having) walkExpr(q.having, cteNames);
    if (Array.isArray(q.orderBy)) {
      for (const o of q.orderBy as Array<Record<string, unknown>>) walkExpr(o.expr, cteNames);
    }
  };

  walkQuery(ast, new Set<string>(), false);

  let inferredEidRange: Int64HalfOpenRange | null = null;
  let inferredByteSizeRange: Int64HalfOpenRange | null = null;
  let inferredClassValues: string[] | null = null;
  let inferredDomainValues: string[] | null = null;
  const inferredNameTrigramSubstrings: string[] = [];
  const seenTrigramSubstrings = new Set<string>();
  const inferredExternalIdGroups: string[][] = [];
  let soleTargetClassTable: string | null = null;

  const addTrigramSubstrings = (subs: readonly string[]): void => {
    for (const sub of subs) {
      if (sub.length < 3 || encodeUtf8(sub).length < 3 || seenTrigramSubstrings.has(sub)) continue;
      seenTrigramSubstrings.add(sub);
      inferredNameTrigramSubstrings.push(sub);
    }
  };

  const hasCtes = Array.isArray(ast.ctes) && ast.ctes.length > 0;
  const hasObjectSetDeclare =
    Array.isArray(ast.declares) &&
    (ast.declares as Array<Record<string, unknown>>).some((d) => d.kind === 'objectSet');

  if (ast.kind === 'select' && !hasCtes && !hasObjectSetDeclare && !hasSubqueryAnywhere) {
    const from = ast.from as Record<string, unknown> | undefined;
    const joins = Array.isArray(ast.joins) ? (ast.joins as Array<Record<string, unknown>>) : [];
    const fromTable = typeof from?.table === 'string' ? from.table : null;
    const fromIsEntityTable =
      fromTable !== null && !from?.subquery && fromTable !== '__dual' && !isCsrLinkTableName(fromTable);

    if (fromIsEntityTable && joins.length === 0 && fromTable.toLowerCase() !== 'entities') {
      soleTargetClassTable = fromTable.toLowerCase();
    }

    if (options.allowRangePushdown !== false && fromIsEntityTable && ast.where) {
      const fromAliases = new Set<string>([fromTable.toLowerCase()]);
      if (typeof from?.alias === 'string' && from.alias) {
        fromAliases.add(from.alias.toLowerCase());
      }

      let canPushByteSize = false;
      let canPushEid = false;

      if (joins.length === 0) {
        canPushByteSize = true;
        canPushEid = true;
      } else {
        const allSafeCsrJoins = joins.every(
          (j) =>
            !j.subquery &&
            typeof j.table === 'string' &&
            isCsrLinkTableName(j.table) &&
            j.kind !== 'right' &&
            j.kind !== 'full',
        );
        if (allSafeCsrJoins) {
          canPushByteSize = true;
          canPushEid = joins.every((j) => {
            const joinAliases = new Set<string>([String(j.table).toLowerCase()]);
            if (typeof j.alias === 'string' && j.alias) joinAliases.add(j.alias.toLowerCase());
            return joinMatchesFromEidToJoinSrcEid(
              j.on as Record<string, unknown> | undefined,
              fromAliases,
              joinAliases,
            );
          });
        }
      }

      if (canPushByteSize || canPushEid) {
        const conjuncts: Record<string, unknown>[] = [];
        flattenAndConjuncts(ast.where as Record<string, unknown>, conjuncts);

        const recordRange = (col: 'eid' | 'byte_size', range: Int64HalfOpenRange | null): void => {
          if (!range) return;
          if (col === 'eid' && canPushEid) {
            inferredEidRange = intersectHalfOpenRanges(inferredEidRange, range);
          } else if (col === 'byte_size' && canPushByteSize) {
            inferredByteSizeRange = intersectHalfOpenRanges(inferredByteSizeRange, range);
          }
        };

        const recordTextValues = (col: PushdownTextColumn, values: readonly string[]): void => {
          if (col === 'class') {
            inferredClassValues = intersectStringValues(inferredClassValues, values);
          } else if (col === 'domain') {
            inferredDomainValues = intersectStringValues(inferredDomainValues, values);
          } else if (col === 'external_id' || col === 'entity_key') {
            const norm = values.map((v) => v.trim().toLowerCase()).filter((v) => v.length > 0);
            if (norm.length > 0) inferredExternalIdGroups.push(norm);
          } else if ((col === 'name' || col === 'rel_path') && values.length === 1) {
            const lower = values[0].toLowerCase();
            if (lower.length >= 3) addTrigramSubstrings([lower]);
          }
        };

        for (const cond of conjuncts) {
          if (cond.kind === 'binary' && typeof cond.op === 'string') {
            const leftCol = matchTargetPushdownColumn(cond.left as Record<string, unknown> | undefined, fromAliases);
            const rightCol = matchTargetPushdownColumn(cond.right as Record<string, unknown> | undefined, fromAliases);
            if (leftCol && !rightCol) {
              const val = resolveSqlInt64Constant(cond.right as Record<string, unknown> | undefined, paramMap);
              if (val !== null) recordRange(leftCol, rangeFromComparison(cond.op, val));
            } else if (rightCol && !leftCol) {
              const flipped = flipComparisonOp(cond.op);
              const val = resolveSqlInt64Constant(cond.left as Record<string, unknown> | undefined, paramMap);
              if (flipped && val !== null) recordRange(rightCol, rangeFromComparison(flipped, val));
            } else if (canPushByteSize && cond.op === '=') {
              const leftText = matchTargetPushdownTextColumn(cond.left as Record<string, unknown> | undefined, fromAliases);
              const rightText = matchTargetPushdownTextColumn(cond.right as Record<string, unknown> | undefined, fromAliases);
              if (leftText && !rightText) {
                const s = resolveSqlStringConstant(cond.right as Record<string, unknown> | undefined, paramMap);
                if (s !== null) recordTextValues(leftText, [s]);
              } else if (rightText && !leftText) {
                const s = resolveSqlStringConstant(cond.left as Record<string, unknown> | undefined, paramMap);
                if (s !== null) recordTextValues(rightText, [s]);
              }
            }
          } else if (cond.kind === 'between' && cond.negated !== true) {
            const col = matchTargetPushdownColumn(cond.expr as Record<string, unknown> | undefined, fromAliases);
            if (col) {
              const low = resolveSqlInt64Constant(cond.low as Record<string, unknown> | undefined, paramMap);
              const high = resolveSqlInt64Constant(cond.high as Record<string, unknown> | undefined, paramMap);
              if (low !== null && high !== null) {
                recordRange(col, low <= high ? { lo: low, hi: high + 1n } : { lo: low, hi: low });
              }
            }
          } else if (cond.kind === 'in' && cond.negated !== true && Array.isArray(cond.items)) {
            const col = matchTargetPushdownColumn(cond.expr as Record<string, unknown> | undefined, fromAliases);
            if (col && cond.items.length === 1) {
              const val = resolveSqlInt64Constant(cond.items[0] as Record<string, unknown> | undefined, paramMap);
              if (val !== null) recordRange(col, { lo: val, hi: val + 1n });
            } else if (canPushByteSize && cond.items.length > 0) {
              const textCol = matchTargetPushdownTextColumn(cond.expr as Record<string, unknown> | undefined, fromAliases);
              if (textCol) {
                const resolved: string[] = [];
                let allStrings = true;
                for (const item of cond.items) {
                  const s = resolveSqlStringConstant(item as Record<string, unknown> | undefined, paramMap);
                  if (s === null) {
                    allStrings = false;
                    break;
                  }
                  resolved.push(s);
                }
                if (allStrings && resolved.length > 0) {
                  recordTextValues(textCol, resolved);
                }
              }
            }
          } else if (canPushByteSize && cond.kind === 'like' && cond.negated !== true) {
            const textCol = matchTargetPushdownTextColumn(cond.expr as Record<string, unknown> | undefined, fromAliases);
            if (textCol === 'name' || textCol === 'rel_path') {
              const pat = resolveSqlStringConstant(cond.pattern as Record<string, unknown> | undefined, paramMap);
              let esc: string | null = null;
              let escValid = true;
              if (cond.escape) {
                esc = resolveSqlStringConstant(cond.escape as Record<string, unknown> | undefined, paramMap);
                if (esc === null) escValid = false;
              }
              if (pat !== null && escValid) {
                addTrigramSubstrings(extractLikeLiteralSubstrings(pat, esc));
              }
            }
          }
        }
      }
    }
  }

  if (inferredByteSizeRange !== null) {
    referencedColumns.add('byte_size');
  }

  const inferredColumns = fallbackReason !== null
    ? [...WORKER_SQL_STANDARD_COLUMNS]
    : WORKER_SQL_STANDARD_COLUMNS.filter((c) => referencedColumns.has(c));
  const inferredDomainColumns = fallbackReason === 'select-star'
    ? [...DOMAIN_ATTRIBUTE_COLUMNS]
    : DOMAIN_ATTRIBUTE_COLUMNS.filter((c) => referencedDomainColumns.has(c));

  return {
    inferredColumns,
    inferredDomainColumns,
    inferredEidRange,
    inferredByteSizeRange,
    inferredClassValues,
    inferredDomainValues,
    inferredNameTrigramSubstrings,
    inferredExternalIdGroups,
    inferredIncludeCsrLinkTables,
    fallbackReason,
    soleTargetClassTable,
  };
}

function applyWorkerSqlPushdown(
  hints: WorkerSqlPushdownHints,
  caller: {
    columns?: string[];
    eidRange?: Int64HalfOpenRange;
    byteSizeRange?: Int64HalfOpenRange;
  },
  options: { allowRangePushdown: boolean },
): AppliedWorkerSqlPushdown {
  const hasExplicitColumns = Boolean(caller.columns && caller.columns.length > 0);
  const callerLowerCols = hasExplicitColumns
    ? new Set(caller.columns!.map((c) => c.toLowerCase()))
    : null;
  const callerCols = callerLowerCols
    ? new Set([...callerLowerCols].filter((c) => WORKER_STANDARD_COL_SET.has(c)))
    : null;
  if (callerCols) {
    callerCols.add('eid');
    callerCols.add('class');
  }

  const appliedEidRange = options.allowRangePushdown
    ? intersectHalfOpenRanges(caller.eidRange, hints.inferredEidRange)
    : (caller.eidRange ?? null);
  const allowInferredByteSizeRange = !callerCols || callerCols.has('byte_size');
  const appliedByteSizeRange = options.allowRangePushdown
    ? intersectHalfOpenRanges(
        caller.byteSizeRange,
        allowInferredByteSizeRange ? hints.inferredByteSizeRange : null,
      )
    : null;

  let appliedColumns: WorkerSqlColumnName[];
  let appliedDomainColumns: DomainAttributeColumnName[];
  if (callerCols && callerLowerCols) {
    const inferredSet = new Set<string>(hints.inferredColumns);
    const merged = new Set<WorkerSqlColumnName>(['eid', 'class']);
    for (const c of WORKER_SQL_STANDARD_COLUMNS) {
      if (callerCols.has(c) && inferredSet.has(c)) merged.add(c);
    }
    if (appliedByteSizeRange !== null && caller.byteSizeRange !== undefined) {
      merged.add('byte_size');
    }
    appliedColumns = WORKER_SQL_STANDARD_COLUMNS.filter((c) => merged.has(c));

    const inferredDomainSet = new Set<string>(hints.inferredDomainColumns);
    appliedDomainColumns = DOMAIN_ATTRIBUTE_COLUMNS.filter(
      (c) => callerLowerCols.has(c) && (inferredDomainSet.has(c) || hints.fallbackReason === 'select-star'),
    );
  } else {
    const inferredSet = new Set<WorkerSqlColumnName>(hints.inferredColumns);
    if (appliedByteSizeRange !== null) inferredSet.add('byte_size');
    appliedColumns = WORKER_SQL_STANDARD_COLUMNS.filter((c) => inferredSet.has(c));
    appliedDomainColumns = [...hints.inferredDomainColumns];
  }

  return {
    ...hints,
    ...(options.allowRangePushdown
      ? {}
      : {
          inferredClassValues: null,
          inferredDomainValues: null,
          inferredNameTrigramSubstrings: [],
          inferredExternalIdGroups: [],
        }),
    appliedColumns,
    appliedDomainColumns,
    appliedEidRange,
    appliedByteSizeRange,
  };
}

interface ParsedSqlRequestFields {
  readonly sql: string;
  readonly params?: Record<string, unknown>;
  readonly limit?: number;
  readonly byteSizeRange?: Int64HalfOpenRange;
  readonly eidRange?: Int64HalfOpenRange;
  readonly columns?: string[];
  readonly explicitIncludeCsrLinkTables?: boolean;
}

function parseSqlRequestFields(body: Record<string, unknown>): ParsedSqlRequestFields {
  if (typeof body.sql !== 'string' || !body.sql.trim()) {
    throw new RouteHttpError(400, 'missing-sql', 'sql must be a non-empty string');
  }
  if (Buffer.byteLength(body.sql, 'utf8') > WORKER_SNAPSHOT_V2_SQL_LIMITS.maxQueryBytes) {
    throw new RouteHttpError(400, 'sql-too-large', `sql exceeds ${WORKER_SNAPSHOT_V2_SQL_LIMITS.maxQueryBytes} bytes`);
  }

  let params: Record<string, unknown> | undefined;
  if (body.params !== undefined) {
    if (!body.params || typeof body.params !== 'object' || Array.isArray(body.params)) {
      throw new RouteHttpError(400, 'invalid-params', 'params must be a JSON object');
    }
    params = body.params as Record<string, unknown>;
  }

  let limit: number | undefined;
  if (body.limit !== undefined) {
    const n = Number(body.limit);
    if (!Number.isInteger(n) || n < 1 || n > WORKER_SNAPSHOT_V2_SQL_LIMITS.maxResultRows) {
      throw new RouteHttpError(400, 'invalid-limit', `limit must be an integer between 1 and ${WORKER_SNAPSHOT_V2_SQL_LIMITS.maxResultRows}`);
    }
    limit = n;
  }

  const byteSizeRange = parseOptionalRange(body.byteSizeRange, 'byteSizeRange');
  const eidRange = parseOptionalRange(body.eidRange, 'eidRange');
  let columns: string[] | undefined;
  if (body.columns !== undefined) {
    if (!Array.isArray(body.columns) || body.columns.some((c) => typeof c !== 'string' || !c)) {
      throw new RouteHttpError(400, 'invalid-columns', 'columns must be an array of non-empty strings');
    }
    columns = body.columns as string[];
  }

  let explicitIncludeCsrLinkTables: boolean | undefined;
  if (body.includeCsrLinkTables !== undefined) {
    if (typeof body.includeCsrLinkTables !== 'boolean') {
      throw new RouteHttpError(400, 'invalid-include-csr-link-tables', 'includeCsrLinkTables must be a boolean');
    }
    explicitIncludeCsrLinkTables = body.includeCsrLinkTables;
  }

  return {
    sql: body.sql,
    params,
    limit,
    byteSizeRange,
    eidRange,
    columns,
    explicitIncludeCsrLinkTables,
  };
}

interface WorkerShardMaterializedData {
  readonly manifestCid: string;
  readonly activeCols: WorkerSqlColumnName[];
  readonly activeDomainCols: DomainAttributeColumnName[];
  readonly allRows: Record<string, unknown>[];
  readonly rowsByClass: Map<string, Record<string, unknown>[]>;
  readonly declaredClasses: readonly string[];
  readonly edgeRows: Record<string, unknown>[];
  readonly edgesByRel: Map<string, Record<string, unknown>[]>;
  readonly hasPagedCsr: boolean;
  readonly stats: SnapshotV2SqlReadStats;
}

async function materializeWorkerShardData(
  reader: AsyncPublicSnapshotV2Reader,
  rangeReader: B2RangeReader,
  options: {
    byteSizeRange?: Int64HalfOpenRange;
    eidRange?: Int64HalfOpenRange;
    columns?: string[];
    domainColumns?: readonly DomainAttributeColumnName[];
    classValues?: readonly string[] | null;
    classTableName?: string | null;
    domainValues?: readonly string[] | null;
    nameTrigramSubstrings?: readonly string[];
    externalIdGroups?: readonly (readonly string[])[];
    includeCsrLinkTables: boolean;
    maxEntityRows?: number;
    maxEdgeRows?: number;
  },
): Promise<WorkerShardMaterializedData> {
  const wantedColsSet = new Set<WorkerSqlColumnName>(
    options.columns && options.columns.length > 0
      ? options.columns
          .map((c) => c.toLowerCase() as WorkerSqlColumnName)
          .filter((c): c is WorkerSqlColumnName => (WORKER_SQL_STANDARD_COLUMNS as readonly string[]).includes(c))
      : WORKER_SQL_STANDARD_COLUMNS,
  );
  wantedColsSet.add('eid');
  wantedColsSet.add('class');
  if (options.byteSizeRange) wantedColsSet.add('byte_size');
  const activeCols = WORKER_SQL_STANDARD_COLUMNS.filter((c) => wantedColsSet.has(c));

  const wantedDomainColsSet = new Set<DomainAttributeColumnName>(
    options.domainColumns
      ? options.domainColumns
      : options.columns && options.columns.length > 0
        ? options.columns
            .map((c) => c.toLowerCase() as DomainAttributeColumnName)
            .filter((c): c is DomainAttributeColumnName => DOMAIN_ATTRIBUTE_COL_SET.has(c))
        : [],
  );
  const activeDomainCols = DOMAIN_ATTRIBUTE_COLUMNS.filter((c) => wantedDomainColsSet.has(c));

  let groupsTotal = 0;
  let groupsPruned = 0;
  let columnsFetched = 0;
  let csrPagesFetched = 0;

  const allRows: Record<string, unknown>[] = [];
  const rowsByClass = new Map<string, Record<string, unknown>[]>();
  const declaredClasses = new Set<string>();
  const pushRow = (row: Record<string, unknown>): void => {
    allRows.push(row);
    if (options.maxEntityRows !== undefined && allRows.length > options.maxEntityRows) {
      throw new SnapshotV2Error(
        ':snapshot-v2/scan-limit-exceeded',
        `exceeded maxScanRows=${WORKER_SNAPSHOT_V2_SQL_LIMITS.maxScanRows}`,
      );
    }
    const cls = String(row.class ?? ':kotoba/Resource');
    let list = rowsByClass.get(cls);
    if (!list) {
      list = [];
      rowsByClass.set(cls, list);
    }
    list.push(row);
  };

  if (reader.manifest.views.columnDag) {
    const colRoot = await reader.getCbor<Record<string, unknown>>(reader.manifest.views.columnDag.root.cid);
    const groups: ColumnGroupEntry[] = [];
    if (colRoot.root_mode === 'single-root') {
      groups.push(...(colRoot.groups as ColumnGroupEntry[]));
    } else {
      const shards = colRoot.shards as Record<string, CidLink>;
      const bounds = colRoot.shard_bounds as Record<string, [bigint, bigint]>;
      for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
        declaredClasses.add(cname);
        const [lo, hi] = bounds[cname];
        if (options.eidRange && (options.eidRange.lo >= options.eidRange.hi || hi < options.eidRange.lo || lo >= options.eidRange.hi)) {
          continue;
        }
        if (
          options.classValues &&
          options.classValues.length > 0 &&
          !options.classValues.some((v) => v.trim().toLowerCase() === cname.trim().toLowerCase())
        ) {
          continue;
        }
        if (options.classTableName && !classMatchesSqlTableName(cname, options.classTableName)) {
          continue;
        }
        const sub = await reader.getCbor<{ groups: ColumnGroupEntry[] }>(shards[cname].cid);
        groups.push(...sub.groups);
      }
    }

    groupsTotal = groups.length;
    const pruningFilter: RowGroupPruningFilter = {
      byteSizeRange: options.byteSizeRange ?? null,
      eidRange: options.eidRange ?? null,
      classValues: options.classValues ?? null,
      classTableName: options.classTableName ?? null,
      domainValues: options.domainValues ?? null,
      nameTrigramSubstrings: options.nameTrigramSubstrings,
      externalIdGroups: options.externalIdGroups,
    };

    for (const g of groups) {
      if (Array.isArray(g.classSet)) {
        for (const cls of g.classSet) declaredClasses.add(cls);
      }
      if (shouldPruneColumnGroup(g, pruningFilter)) {
        groupsPruned += 1;
        continue;
      }
      const rg = await reader.getCbor<{ cols: Record<string, CidLink> }>(g.cid.cid);
      const cols = rg.cols;
      const decodedCols: Partial<Record<WorkerSqlColumnName | DomainAttributeColumnName, unknown[]>> = {};
      const fetchCol = async (colName: string): Promise<Uint8Array> => {
        columnsFetched += 1;
        return reader.getBlock(cols[colName].cid);
      };

      const eids = unpackI64Column(await fetchCol('eid'));
      decodedCols.eid = Array.from(eids);

      let byteSizes: BigInt64Array | null = null;
      if (wantedColsSet.has('byte_size')) {
        byteSizes = unpackI64Column(await fetchCol('byte_size'));
        decodedCols.byte_size = Array.from(byteSizes);
      }

      const keepIndices: number[] = [];
      for (let i = 0; i < eids.length; i++) {
        if (options.eidRange && (eids[i] < options.eidRange.lo || eids[i] >= options.eidRange.hi)) continue;
        if (options.byteSizeRange && byteSizes && (byteSizes[i] < options.byteSizeRange.lo || byteSizes[i] >= options.byteSizeRange.hi)) {
          continue;
        }
        keepIndices.push(i);
      }
      if (keepIndices.length === 0) continue;

      const missingDomainCols = activeDomainCols.filter((dc) => cols[dc] === undefined);
      const colsToFetch = new Set<WorkerSqlColumnName>(activeCols);
      if (missingDomainCols.length > 0) {
        colsToFetch.add('class');
        colsToFetch.add('name');
        colsToFetch.add('domain');
        colsToFetch.add('rel_path');
      }

      for (const colName of colsToFetch) {
        if (colName === 'eid' || colName === 'byte_size') continue;
        const raw = await fetchCol(colName);
        switch (colName) {
          case 'class':
          case 'name':
          case 'domain':
          case 'rel_path':
            decodedCols[colName] = unpackUtf8Column(raw);
            break;
          case 'line_count':
          case 'symbol_count':
          case 'export_count':
          case 'tx_epoch':
            decodedCols[colName] = Array.from(unpackI64Column(raw));
            break;
          case 'comment_ratio':
            decodedCols[colName] = unpackF64Column(raw).map((f) => f.toNumber());
            break;
          case 'is_pure_form':
          case 'has_exports':
            decodedCols[colName] = unpackBoolColumn(raw);
            break;
          case 'source_cid':
            decodedCols[colName] = unpackCidColumn(raw).map((c) => c.cid);
            break;
        }
      }

      for (const domCol of activeDomainCols) {
        if (cols[domCol]) {
          const raw = await fetchCol(domCol);
          decodedCols[domCol] =
            domCol === 'numeric_value'
              ? unpackNullableI64Column(raw)
              : unpackNullableUtf8Column(raw);
        }
      }

      for (const idx of keepIndices) {
        const row: Record<string, unknown> = {};
        for (const colName of activeCols) {
          row[colName] = decodedCols[colName]![idx];
        }
        if (activeDomainCols.length > 0) {
          const projected =
            missingDomainCols.length > 0
              ? projectDomainAttributes({
                  entityClass: decodedCols.class?.[idx] as string | undefined,
                  name: decodedCols.name?.[idx] as string | undefined,
                  domain: decodedCols.domain?.[idx] as string | undefined,
                  relPath: decodedCols.rel_path?.[idx] as string | undefined,
                })
              : null;
          for (const domCol of activeDomainCols) {
            row[domCol] = decodedCols[domCol]
              ? decodedCols[domCol]![idx]
              : projected![domCol];
          }
        }
        pushRow(row);
      }
    }
  } else {
    const prollyRoot = await reader.getCbor<Record<string, unknown>>(reader.manifest.views.prollySelective.root.cid);
    const eavtRoots: string[] = [];
    if (prollyRoot.root_mode === 'single-root') {
      const idx = prollyRoot.indexes as Record<string, CidLink | undefined>;
      if (idx.EAVT) eavtRoots.push(idx.EAVT.cid);
    } else {
      const shards = prollyRoot.shards as Record<string, CidLink>;
      for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
        declaredClasses.add(cname);
        const sub = await reader.getCbor<{ indexes: Record<string, CidLink | undefined> }>(shards[cname].cid);
        if (sub.indexes.EAVT) eavtRoots.push(sub.indexes.EAVT.cid);
      }
    }
    const byEid = new Map<bigint, Record<string, unknown>>();
    const attrToCol: Record<string, WorkerSqlColumnName | DomainAttributeColumnName> = {
      ':kotoba/entity-class': 'class',
      ':kotoba/name': 'name',
      ':kotoba/domain': 'domain',
      ':kotoba/rel-path': 'rel_path',
      ':kotoba/byte-size': 'byte_size',
      ':kotoba/line-count': 'line_count',
      ':kotoba/symbol-count': 'symbol_count',
      ':kotoba/export-count': 'export_count',
      ':kotoba/comment-ratio': 'comment_ratio',
      ':kotoba/is-pure-form': 'is_pure_form',
      ':kotoba/has-exports': 'has_exports',
      ':kotoba/source-cid': 'source_cid',
      ':kotoba/entity-key': 'entity_key',
      ':kotoba/country-iso2': 'country_iso2',
      ':kotoba/external-id': 'external_id',
      ':kotoba/parent-key': 'parent_key',
      ':kotoba/cofog-code': 'cofog_code',
      ':kotoba/numeric-value': 'numeric_value',
    };
    const walk = async (cid: string): Promise<void> => {
      const node = await reader.getCbor<{
        kind: string;
        entries?: Array<[string, unknown]>;
        children?: Array<[string, CidLink]>;
      }>(cid);
      if (node.kind === 'leaf') {
        for (const [, val] of node.entries ?? []) {
          const d = cborValToDatom(val as unknown[]);
          if (d.vType === 'Ref') continue;
          let rec = byEid.get(d.e);
          if (!rec) {
            rec = { eid: d.e, tx_epoch: d.tx };
            byEid.set(d.e, rec);
          }
          const col = attrToCol[d.a];
          if (col) {
            rec[col] = d.v instanceof ExactF64 ? d.v.toNumber() : d.v instanceof CidLink ? d.v.cid : d.v;
          }
        }
      } else {
        for (const [, link] of node.children ?? []) {
          await walk(link.cid);
        }
      }
    };
    for (const root of eavtRoots) await walk(root);
    for (const eid of [...byEid.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      const row = byEid.get(eid)!;
      if (options.eidRange && (eid < options.eidRange.lo || eid >= options.eidRange.hi)) continue;
      if (options.byteSizeRange) {
        const bs = row.byte_size as bigint | undefined;
        if (bs === undefined || bs < options.byteSizeRange.lo || bs >= options.byteSizeRange.hi) continue;
      }
      if (activeDomainCols.length > 0) {
        const projected = projectDomainAttributes({
          entityClass: row.class as string | undefined,
          name: row.name as string | undefined,
          domain: row.domain as string | undefined,
          relPath: row.rel_path as string | undefined,
          entityKey: row.entity_key as string | null | undefined,
          countryIso2: row.country_iso2 as string | null | undefined,
          externalId: row.external_id as string | null | undefined,
          parentKey: row.parent_key as string | null | undefined,
          cofogCode: row.cofog_code as string | null | undefined,
          numericValue: row.numeric_value as bigint | null | undefined,
        });
        for (const domCol of activeDomainCols) {
          row[domCol] = projected[domCol];
        }
      }
      pushRow(row);
    }
  }

  const edgeRows: Record<string, unknown>[] = [];
  const edgesByRel = new Map<string, Record<string, unknown>[]>();
  if (options.includeCsrLinkTables && reader.manifest.views.pagedCsr) {
    const csrRoot = await reader.getCbor<Record<string, unknown>>(reader.manifest.views.pagedCsr.root.cid);
    const fwdPages: Array<{ min_eid: bigint; max_eid: bigint; count: bigint; cid: CidLink }> = [];
    if (csrRoot.root_mode === 'single-root') {
      fwdPages.push(...(csrRoot.fwd_pages as typeof fwdPages));
    } else {
      const shards = csrRoot.shards as Record<string, CidLink>;
      for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
        const sub = await reader.getCbor<{ fwd_pages: typeof fwdPages }>(shards[cname].cid);
        fwdPages.push(...sub.fwd_pages);
      }
    }
    for (const p of fwdPages) {
      if (
        options.eidRange &&
        (options.eidRange.lo >= options.eidRange.hi || p.max_eid < options.eidRange.lo || p.min_eid >= options.eidRange.hi)
      ) {
        continue;
      }
      csrPagesFetched += 1;
      const csr = unpackCsrPage(await reader.getBlock(p.cid.cid));
      for (let i = 0; i < csr.eids.length; i++) {
        const srcEid = csr.eids[i];
        if (options.eidRange && (srcEid < options.eidRange.lo || srcEid >= options.eidRange.hi)) continue;
        const start = csr.indptr[i];
        const end = csr.indptr[i + 1];
        for (let eIdx = start; eIdx < end; eIdx++) {
          const dstEid = BigInt(csr.targets[eIdx]);
          const relKind = CODE_TO_REL_KIND[csr.relCodes[eIdx]] ?? `:kotoba/rel-${csr.relCodes[eIdx]}`;
          const row = { src_eid: srcEid, rel_kind: relKind, dst_eid: dstEid };
          edgeRows.push(row);
          if (options.maxEdgeRows !== undefined && edgeRows.length > options.maxEdgeRows) {
            throw new SnapshotV2Error(
              ':snapshot-v2/scan-limit-exceeded',
              `exceeded maxScanRows=${WORKER_SNAPSHOT_V2_SQL_LIMITS.maxScanRows}`,
            );
          }
          const relShort = classToSqlTableName(relKind);
          let relList = edgesByRel.get(relShort);
          if (!relList) {
            relList = [];
            edgesByRel.set(relShort, relList);
          }
          relList.push(row);
        }
      }
    }
  }

  const t = rangeReader.telemetry();
  return {
    manifestCid: reader.manifestCid,
    activeCols,
    activeDomainCols,
    allRows,
    rowsByClass,
    declaredClasses: [...declaredClasses],
    edgeRows,
    edgesByRel,
    hasPagedCsr: Boolean(reader.manifest.views.pagedCsr),
    stats: {
      carReadCalls: reader.carv2.readCalls,
      carBytesRead: reader.carv2.bytesRead,
      archiveBytesTotal: t.totalPackBytes,
      groupsTotal,
      groupsPruned,
      columnsFetched,
      csrPagesFetched,
    },
  };
}

function assembleWorkerSqlTables(input: {
  activeCols: readonly WorkerSqlColumnName[];
  activeDomainCols?: readonly DomainAttributeColumnName[];
  allRows: Record<string, unknown>[];
  rowsByTable: ReadonlyMap<string, { name: string; sourceClass?: string; rows: Record<string, unknown>[] }>;
  declaredClasses?: Iterable<string>;
  edgeRows: Record<string, unknown>[];
  edgesByRel: ReadonlyMap<string, { name: string; rows: Record<string, unknown>[] }>;
  includeCsrLinkTables: boolean;
  seedCsrTables: boolean;
}): Map<string, SqlTable> {
  const domainCols = input.activeDomainCols ?? [];
  const allCols: string[] = [...input.activeCols, ...domainCols];
  const colTypeMap = new Map<string, SqlArrowType>([
    ...input.activeCols.map((c): [string, SqlArrowType] => [c, WORKER_SQL_ARROW_TYPES[c]]),
    ...domainCols.map((c): [string, SqlArrowType] => [c, DOMAIN_ATTRIBUTE_ARROW_TYPES[c]]),
  ]);
  const tables = new Map<string, SqlTable>();
  const reservedTableKeys = new Set(['entities', 'edges', 'requires', 'declares_ref', 'references_authority']);

  for (const [tblKey, entry] of input.rowsByTable.entries()) {
    if (reservedTableKeys.has(tblKey)) continue;
    tables.set(
      tblKey,
      buildWorkerSqlTable(entry.name, entry.rows, allCols, colTypeMap, {
        pkColumn: 'eid',
        ontologyKind: 'objectType',
      }),
    );
  }
  if (input.declaredClasses) {
    for (const cls of input.declaredClasses) {
      const tblName = classToSqlTableName(cls);
      const tblKey = tblName.toLowerCase();
      if (!reservedTableKeys.has(tblKey) && !tables.has(tblKey)) {
        tables.set(
          tblKey,
          buildWorkerSqlTable(tblName, [], allCols, colTypeMap, {
            pkColumn: 'eid',
            ontologyKind: 'objectType',
          }),
        );
      }
    }
  }
  if (!tables.has('entities')) {
    tables.set(
      'entities',
      buildWorkerSqlTable('entities', input.allRows, allCols, colTypeMap, {
        pkColumn: 'eid',
        ontologyKind: 'objectType',
      }),
    );
  }

  // Register v1-compatible lowercase snake_case class table aliases (collision-safe).
  for (const [, entry] of input.rowsByTable.entries()) {
    const snakeAlias = classToSnakeCaseTableName(entry.sourceClass ?? entry.name);
    if (snakeAlias && !reservedTableKeys.has(snakeAlias) && !tables.has(snakeAlias)) {
      tables.set(
        snakeAlias,
        buildWorkerSqlTable(snakeAlias, entry.rows, allCols, colTypeMap, {
          pkColumn: 'eid',
          ontologyKind: 'objectType',
        }),
      );
    }
  }
  if (input.declaredClasses) {
    for (const cls of input.declaredClasses) {
      const snakeAlias = classToSnakeCaseTableName(cls);
      if (snakeAlias && !reservedTableKeys.has(snakeAlias) && !tables.has(snakeAlias)) {
        tables.set(
          snakeAlias,
          buildWorkerSqlTable(snakeAlias, [], allCols, colTypeMap, {
            pkColumn: 'eid',
            ontologyKind: 'objectType',
          }),
        );
      }
    }
  }

  if (input.includeCsrLinkTables && input.seedCsrTables) {
    const edgeColTypes = new Map<string, SqlArrowType>([
      ['src_eid', 'Int64'],
      ['rel_kind', 'Utf8'],
      ['dst_eid', 'Int64'],
    ]);
    const edgeCols = ['src_eid', 'rel_kind', 'dst_eid'];
    tables.set(
      'edges',
      buildWorkerSqlTable('edges', input.edgeRows, edgeCols, edgeColTypes, {
        pkColumn: null,
        ontologyKind: 'relation',
      }),
    );
    for (const [relKey, entry] of input.edgesByRel.entries()) {
      if (!tables.has(relKey)) {
        tables.set(
          relKey,
          buildWorkerSqlTable(entry.name, entry.rows, edgeCols, edgeColTypes, {
            pkColumn: null,
            ontologyKind: 'relation',
          }),
        );
      }
    }
    for (const knownRel of ['requires', 'declares_ref', 'references_authority']) {
      if (!tables.has(knownRel)) {
        tables.set(
          knownRel,
          buildWorkerSqlTable(knownRel, [], edgeCols, edgeColTypes, {
            pkColumn: null,
            ontologyKind: 'relation',
          }),
        );
      }
    }
  }
  return tables;
}

export type HyakkaPackTables = {
  readonly manifestCid: string;
  readonly encryptionMode: string;
  readonly entities: Record<string, unknown>[];
  readonly edges: Record<string, unknown>[];
  readonly sqlTables: Map<string, SqlTable>;
};

export async function loadHyakkaPackTables(
  store: SnapshotV2Store,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  packCid: string,
  expectedManifestCid: string,
  sql?: string,
): Promise<HyakkaPackTables> {
  parsePackCid(packCid);
  assertCidsNotDenied([packCid, expectedManifestCid], env);
  const edgeCache = resolveEdgeCache(deps, env);
  const rangeReader = await openB2RangeReader(adapterFor(store, packCid, false), env, { edgeCache, packCid });
  const reader = await AsyncPublicSnapshotV2Reader.open(rangeReader, env);
  if (reader.manifestCid !== expectedManifestCid) throw new RouteHttpError(502, 'hyakka-manifest-mismatch');
  if (reader.manifest.encryption.mode !== 'none') throw new RouteHttpError(403, 'hyakka-private-pack-refused');
  const hints = sql ? extractWorkerSqlPushdownHints(sql, {}, { allowRangePushdown: true }) : null;
  const applied = hints ? applyWorkerSqlPushdown(hints, { sql: sql ?? '' }, { allowRangePushdown: true }) : null;
  const includeCsrLinkTables = applied ? (applied.inferredIncludeCsrLinkTables || /edges|requires/i.test(sql ?? '')) : true;
  const shard = await materializeWorkerShardData(reader, rangeReader, {
    columns: applied?.appliedColumns,
    domainColumns: applied?.appliedDomainColumns,
    includeCsrLinkTables,
    maxEntityRows: WORKER_SNAPSHOT_V2_SQL_LIMITS.maxScanRows,
    maxEdgeRows: WORKER_SNAPSHOT_V2_SQL_LIMITS.maxScanRows,
  });
  const rowsByTable = new Map<string, { name: string; sourceClass?: string; rows: Record<string, unknown>[] }>();
  for (const [cls, rows] of shard.rowsByClass.entries()) {
    const name = classToSqlTableName(cls);
    rowsByTable.set(name.toLowerCase(), { name, sourceClass: cls, rows });
  }
  const edgesByRel = new Map<string, { name: string; rows: Record<string, unknown>[] }>();
  for (const [relName, rows] of shard.edgesByRel.entries()) edgesByRel.set(relName.toLowerCase(), { name: relName, rows });
  const tables = assembleWorkerSqlTables({ activeCols: shard.activeCols, activeDomainCols: shard.activeDomainCols, allRows: shard.allRows, rowsByTable, declaredClasses: shard.declaredClasses, edgeRows: shard.edgeRows, edgesByRel, includeCsrLinkTables, seedCsrTables: shard.hasPagedCsr });
  return { manifestCid: reader.manifestCid, encryptionMode: reader.manifest.encryption.mode, entities: shard.allRows, edges: shard.edgeRows, sqlTables: tables };
}

async function handleSqlQuery(
  request: Request,
  packCid: string,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  }
  parsePackCid(packCid);
  // Fail-closed security invariant: check READ_DENY_CIDS BEFORE consulting EdgeSegmentCache or B2.
  assertCidsNotDenied([packCid], env);
  if (!store) return failRes(503, 'store-not-configured');

  const body = await readJsonObject(request, helpers);
  const fields = parseSqlRequestFields(body);
  const hints = extractWorkerSqlPushdownHints(fields.sql, fields.params, { allowRangePushdown: true });
  const applied = applyWorkerSqlPushdown(hints, fields, { allowRangePushdown: true });
  const includeCsrLinkTables = fields.explicitIncludeCsrLinkTables ?? hints.inferredIncludeCsrLinkTables;

  let rangeReader: B2RangeReader | undefined;
  try {
    const edgeCache = resolveEdgeCache(deps, env);
    rangeReader = await openB2RangeReader(adapterFor(store, packCid, false), env, {
      edgeCache,
      packCid,
    });
    // Validate manifest & READ_DENY_CIDS before materializing SQL tables (subsequent reads hit B2RangeReader cache).
    const preflight = await AsyncPublicSnapshotV2Reader.open(rangeReader, env);
    if (preflight.manifest.encryption.mode !== 'none') {
      throw new RouteHttpError(400, 'encrypted-pack-requires-private-route');
    }

    const shard = await materializeWorkerShardData(preflight, rangeReader, {
      byteSizeRange: applied.appliedByteSizeRange ?? undefined,
      eidRange: applied.appliedEidRange ?? undefined,
      columns: applied.appliedColumns,
      domainColumns: applied.appliedDomainColumns,
      classValues: applied.inferredClassValues,
      classTableName: applied.soleTargetClassTable,
      domainValues: applied.inferredDomainValues,
      nameTrigramSubstrings: applied.inferredNameTrigramSubstrings,
      externalIdGroups: applied.inferredExternalIdGroups,
      includeCsrLinkTables,
      maxEntityRows: WORKER_SNAPSHOT_V2_SQL_LIMITS.maxScanRows,
      maxEdgeRows: WORKER_SNAPSHOT_V2_SQL_LIMITS.maxScanRows,
    });

    const rowsByTable = new Map<string, { name: string; sourceClass?: string; rows: Record<string, unknown>[] }>();
    for (const [cls, rows] of shard.rowsByClass.entries()) {
      const name = classToSqlTableName(cls);
      rowsByTable.set(name.toLowerCase(), { name, sourceClass: cls, rows });
    }
    const edgesByRel = new Map<string, { name: string; rows: Record<string, unknown>[] }>();
    for (const [relName, rows] of shard.edgesByRel.entries()) {
      edgesByRel.set(relName.toLowerCase(), { name: relName, rows });
    }
    const tables = assembleWorkerSqlTables({
      activeCols: shard.activeCols,
      activeDomainCols: shard.activeDomainCols,
      allRows: shard.allRows,
      rowsByTable,
      declaredClasses: shard.declaredClasses,
      edgeRows: shard.edgeRows,
      edgesByRel,
      includeCsrLinkTables,
      seedCsrTables: shard.hasPagedCsr,
    });

    const sqlHandle = { basisCid: shard.manifestCid, tables, branches: [] };
    const sqlResult = executeSql(sqlHandle, fields.sql, {
      basisCid: shard.manifestCid,
      parameters: fields.params,
      ...(fields.limit !== undefined ? { resultRowLimit: fields.limit } : {}),
      hardLimits: WORKER_SNAPSHOT_V2_SQL_LIMITS,
    });

    const telemetry = rangeReader.telemetry();
    return jsonRes(
      200,
      {
        ok: true,
        packCid,
        manifestCid: shard.manifestCid,
        autoPushdown: serializeAutoPushdown(applied),
        ...sqlResult,
        sqlStats: shard.stats,
        telemetry,
      },
      telemetryHeaders(telemetry),
    );
  } catch (err) {
    return errorToResponse(err, 'read', rangeReader?.telemetry());
  }
}

interface ParsedShardHint {
  readonly packCid: string;
  readonly minEid?: bigint;
  readonly maxEid?: bigint;
  readonly minByteSize?: bigint;
  readonly maxByteSize?: bigint;
  readonly entityClasses?: readonly string[];
}

function parseOptionalHintInt64(raw: unknown, field: string): bigint | undefined {
  if (raw === undefined) return undefined;
  return parseRequiredInt64(raw, field);
}

function parseShardHints(raw: unknown): Map<string, ParsedShardHint> {
  const out = new Map<string, ParsedShardHint>();
  if (raw === undefined) return out;
  if (!Array.isArray(raw)) {
    throw new RouteHttpError(400, 'invalid-shard-hints', 'shardHints must be an array');
  }
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new RouteHttpError(400, 'invalid-shard-hints', `shardHints[${i}] must be an object`);
    }
    const obj = item as Record<string, unknown>;
    if (typeof obj.packCid !== 'string' || !obj.packCid) {
      throw new RouteHttpError(400, 'invalid-shard-hints', `shardHints[${i}].packCid is required`);
    }
    parsePackCid(obj.packCid);
    const minEid = parseOptionalHintInt64(obj.minEid, `shardHints[${i}].minEid`);
    const maxEid = parseOptionalHintInt64(obj.maxEid, `shardHints[${i}].maxEid`);
    if (minEid !== undefined && maxEid !== undefined && minEid > maxEid) {
      throw new RouteHttpError(400, 'invalid-shard-hints', `shardHints[${i}].minEid must be <= maxEid`);
    }
    const minByteSize = parseOptionalHintInt64(obj.minByteSize, `shardHints[${i}].minByteSize`);
    const maxByteSize = parseOptionalHintInt64(obj.maxByteSize, `shardHints[${i}].maxByteSize`);
    if (minByteSize !== undefined && maxByteSize !== undefined && minByteSize > maxByteSize) {
      throw new RouteHttpError(400, 'invalid-shard-hints', `shardHints[${i}].minByteSize must be <= maxByteSize`);
    }
    let entityClasses: string[] | undefined;
    if (obj.entityClasses !== undefined) {
      if (!Array.isArray(obj.entityClasses) || obj.entityClasses.some((c) => typeof c !== 'string' || !c)) {
        throw new RouteHttpError(400, 'invalid-shard-hints', `shardHints[${i}].entityClasses must be an array of non-empty strings`);
      }
      entityClasses = obj.entityClasses as string[];
    }
    out.set(obj.packCid, {
      packCid: obj.packCid,
      minEid,
      maxEid,
      minByteSize,
      maxByteSize,
      entityClasses,
    });
  }
  return out;
}

function shouldPruneShardByHint(
  hint: ParsedShardHint | undefined,
  applied: AppliedWorkerSqlPushdown,
): boolean {
  if (applied.appliedEidRange && applied.appliedEidRange.lo >= applied.appliedEidRange.hi) {
    return true;
  }
  if (applied.appliedByteSizeRange && applied.appliedByteSizeRange.lo >= applied.appliedByteSizeRange.hi) {
    return true;
  }
  if (!hint) return false;
  if (applied.appliedEidRange) {
    const { lo, hi } = applied.appliedEidRange;
    if (hint.maxEid !== undefined && hint.maxEid < lo) return true;
    if (hint.minEid !== undefined && hint.minEid >= hi) return true;
  }
  if (applied.appliedByteSizeRange) {
    const { lo, hi } = applied.appliedByteSizeRange;
    if (hint.maxByteSize !== undefined && hint.maxByteSize < lo) return true;
    if (hint.minByteSize !== undefined && hint.minByteSize >= hi) return true;
  }
  if (applied.soleTargetClassTable && hint.entityClasses && hint.entityClasses.length > 0) {
    const hasMatch = hint.entityClasses.some(
      (cls) => classMatchesSqlTableName(cls, applied.soleTargetClassTable!),
    );
    if (!hasMatch) return true;
  }
  return false;
}

async function handleMultiSqlQuery(
  request: Request,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  }
  const body = await readJsonObject(request, helpers);

  if (!Array.isArray(body.packCids) || body.packCids.length === 0 || body.packCids.some((c) => typeof c !== 'string' || !c)) {
    return failRes(400, 'invalid-pack-cids', 'packCids must be a non-empty array of pack CIDs');
  }
  if (body.packCids.length > MAX_MULTI_SQL_SHARDS) {
    return failRes(400, 'too-many-shards', `packCids exceeds max shards (${MAX_MULTI_SQL_SHARDS})`);
  }

  const uniquePackCids: string[] = [];
  const seenCids = new Set<string>();
  for (const cid of body.packCids as string[]) {
    parsePackCid(cid);
    if (!seenCids.has(cid)) {
      seenCids.add(cid);
      uniquePackCids.push(cid);
    }
  }

  // Fail-closed security invariant: check READ_DENY_CIDS BEFORE EdgeSegmentCache, pruning, or B2.
  assertCidsNotDenied(uniquePackCids, env);
  if (!store) return failRes(503, 'store-not-configured');

  const fields = parseSqlRequestFields(body);
  const shardHintsByCid = parseShardHints(body.shardHints);
  const hints = extractWorkerSqlPushdownHints(fields.sql, fields.params, { allowRangePushdown: true });
  const applied = applyWorkerSqlPushdown(hints, fields, { allowRangePushdown: true });
  const includeCsrLinkTables = fields.explicitIncludeCsrLinkTables ?? hints.inferredIncludeCsrLinkTables;

  const survivingPackCids: string[] = [];
  let shardsPruned = 0;
  for (const cid of uniquePackCids) {
    if (shouldPruneShardByHint(shardHintsByCid.get(cid), applied)) {
      shardsPruned += 1;
    } else {
      survivingPackCids.push(cid);
    }
  }

  const b2BaseOpts = parseB2RangeOptions(env);
  let totalRangeRequests = 0;
  let totalBytesRead = 0;
  let totalPackBytes = 0;
  let totalCacheHits = 0;
  let totalEdgeCacheHits = 0;
  let totalEdgeCacheMisses = 0;

  let totalCarReadCalls = 0;
  let totalCarBytesRead = 0;
  let totalGroupsTotal = 0;
  let totalGroupsPruned = 0;
  let totalColumnsFetched = 0;
  let totalCsrPagesFetched = 0;

  const buildTelemetrySnapshot = (activeReader?: B2RangeReader): B2RangeTelemetry => {
    const active = activeReader?.telemetry();
    return {
      rangeRequests: totalRangeRequests + (active?.rangeRequests ?? 0),
      bytesRead: totalBytesRead + (active?.bytesRead ?? 0),
      totalPackBytes: totalPackBytes + (active?.totalPackBytes ?? 0),
      cacheHits: totalCacheHits + (active?.cacheHits ?? 0),
      edgeCacheHits: totalEdgeCacheHits + (active?.edgeCacheHits ?? 0),
      edgeCacheMisses: totalEdgeCacheMisses + (active?.edgeCacheMisses ?? 0),
      prefetchWindowBytes: b2BaseOpts.prefetchWindowBytes,
      alignedSegmentBytes: b2BaseOpts.alignedSegmentBytes,
      maxSubrequests: b2BaseOpts.maxSubrequests,
      maxBytesRead: b2BaseOpts.maxBytesRead,
    };
  };

  let activeReader: B2RangeReader | undefined;
  try {
    const edgeCache = resolveEdgeCache(deps, env);
    const mergedAllRows: Record<string, unknown>[] = [];
    const mergedRowsByTable = new Map<string, { name: string; sourceClass?: string; rows: Record<string, unknown>[] }>();
    const mergedDeclaredClasses = new Set<string>();
    for (const h of shardHintsByCid.values()) {
      for (const cls of h.entityClasses ?? []) mergedDeclaredClasses.add(cls);
    }
    const mergedEdgeRows: Record<string, unknown>[] = [];
    const mergedEdgesByRel = new Map<string, { name: string; rows: Record<string, unknown>[] }>();
    const survivingManifestCids: string[] = [];
    let anyPagedCsr = false;

    for (const shardCid of survivingPackCids) {
      const remainingSubrequests = b2BaseOpts.maxSubrequests - totalRangeRequests;
      if (remainingSubrequests <= 0) {
        throw new B2RangeError(
          422,
          'b2-range-subrequest-limit-exceeded',
          `federated query exceeded maxSubrequests=${b2BaseOpts.maxSubrequests}`,
        );
      }
      const remainingBytes = b2BaseOpts.maxBytesRead - totalBytesRead;
      if (remainingBytes <= 0) {
        throw new B2RangeError(
          422,
          'b2-range-bytes-limit-exceeded',
          `federated query exceeded maxBytesRead=${b2BaseOpts.maxBytesRead}`,
        );
      }

      activeReader = await openB2RangeReader(adapterFor(store, shardCid, false), env, {
        edgeCache,
        packCid: shardCid,
        maxSubrequests: remainingSubrequests,
        maxBytesRead: remainingBytes,
      });

      const preflight = await AsyncPublicSnapshotV2Reader.open(activeReader, env);
      if (preflight.manifest.encryption.mode !== 'none') {
        throw new RouteHttpError(400, 'encrypted-pack-requires-private-route');
      }

      const shard = await materializeWorkerShardData(preflight, activeReader, {
        byteSizeRange: applied.appliedByteSizeRange ?? undefined,
        eidRange: applied.appliedEidRange ?? undefined,
        columns: applied.appliedColumns,
        domainColumns: applied.appliedDomainColumns,
        classValues: applied.inferredClassValues,
        classTableName: applied.soleTargetClassTable,
        domainValues: applied.inferredDomainValues,
        nameTrigramSubstrings: applied.inferredNameTrigramSubstrings,
        externalIdGroups: applied.inferredExternalIdGroups,
        includeCsrLinkTables,
        maxEntityRows: WORKER_SNAPSHOT_V2_SQL_LIMITS.maxScanRows - mergedAllRows.length,
        maxEdgeRows: WORKER_SNAPSHOT_V2_SQL_LIMITS.maxScanRows - mergedEdgeRows.length,
      });

      const t = activeReader.telemetry();
      totalRangeRequests += t.rangeRequests;
      totalBytesRead += t.bytesRead;
      totalPackBytes += t.totalPackBytes;
      totalCacheHits += t.cacheHits;
      totalEdgeCacheHits += t.edgeCacheHits;
      totalEdgeCacheMisses += t.edgeCacheMisses;
      activeReader = undefined;

      totalCarReadCalls += shard.stats.carReadCalls;
      totalCarBytesRead += shard.stats.carBytesRead;
      totalGroupsTotal += shard.stats.groupsTotal;
      totalGroupsPruned += shard.stats.groupsPruned;
      totalColumnsFetched += shard.stats.columnsFetched;
      totalCsrPagesFetched += shard.stats.csrPagesFetched;

      survivingManifestCids.push(shard.manifestCid);
      if (shard.hasPagedCsr) anyPagedCsr = true;
      for (const cls of shard.declaredClasses) mergedDeclaredClasses.add(cls);
      mergedAllRows.push(...shard.allRows);

      for (const [cls, rows] of shard.rowsByClass.entries()) {
        const tblName = classToSqlTableName(cls);
        const tblKey = tblName.toLowerCase();
        let entry = mergedRowsByTable.get(tblKey);
        if (!entry) {
          entry = { name: tblName, sourceClass: cls, rows: [] };
          mergedRowsByTable.set(tblKey, entry);
        }
        entry.rows.push(...rows);
      }

      mergedEdgeRows.push(...shard.edgeRows);
      for (const [relName, rows] of shard.edgesByRel.entries()) {
        const relKey = relName.toLowerCase();
        let entry = mergedEdgesByRel.get(relKey);
        if (!entry) {
          entry = { name: relName, rows: [] };
          mergedEdgesByRel.set(relKey, entry);
        }
        entry.rows.push(...rows);
      }
    }

    const basisCid =
      survivingManifestCids.length === 1
        ? survivingManifestCids[0]
        : rawCid(
            Buffer.from(
              JSON.stringify({
                schema: 'yataverse.snapshot-v2.federated-basis/v1',
                packCids: uniquePackCids,
                manifestCids: survivingManifestCids,
              }),
            ),
          );

    const tables = assembleWorkerSqlTables({
      activeCols: applied.appliedColumns,
      activeDomainCols: applied.appliedDomainColumns,
      allRows: mergedAllRows,
      rowsByTable: mergedRowsByTable,
      declaredClasses: mergedDeclaredClasses,
      edgeRows: mergedEdgeRows,
      edgesByRel: mergedEdgesByRel,
      includeCsrLinkTables,
      seedCsrTables: anyPagedCsr || shardsPruned > 0,
    });

    const sqlHandle = { basisCid, tables, branches: [] };
    const sqlResult = executeSql(sqlHandle, fields.sql, {
      basisCid,
      parameters: fields.params,
      ...(fields.limit !== undefined ? { resultRowLimit: fields.limit } : {}),
      hardLimits: WORKER_SNAPSHOT_V2_SQL_LIMITS,
    });

    const sqlStats: SnapshotV2SqlReadStats = {
      carReadCalls: totalCarReadCalls,
      carBytesRead: totalCarBytesRead,
      archiveBytesTotal: totalPackBytes,
      groupsTotal: totalGroupsTotal,
      groupsPruned: totalGroupsPruned,
      columnsFetched: totalColumnsFetched,
      csrPagesFetched: totalCsrPagesFetched,
    };
    const telemetry = buildTelemetrySnapshot();
    return jsonRes(
      200,
      {
        ok: true,
        packCids: uniquePackCids,
        manifestCids: survivingManifestCids,
        shardsTotal: uniquePackCids.length,
        shardsPruned,
        shardsScanned: survivingPackCids.length,
        autoPushdown: serializeAutoPushdown(applied),
        ...sqlResult,
        sqlStats,
        telemetry,
      },
      telemetryHeaders(telemetry),
    );
  } catch (err) {
    return errorToResponse(err, 'read', buildTelemetrySnapshot(activeReader));
  }
}

async function handlePrivateSqlQuery(
  request: Request,
  packCid: string,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  }
  parsePackCid(packCid);
  // Fail-closed security invariant: check READ_DENY_CIDS BEFORE auth, EdgeSegmentCache, or B2.
  assertCidsNotDenied([packCid], env);
  if (!store) return failRes(503, 'store-not-configured');

  const { keyBytes32 } = await authenticatePrivateV2Reader(request, packCid, env);
  const body = await readJsonObject(request, helpers);
  const fields = parseSqlRequestFields(body);
  // NEVER infer/push down byteSizeRange or eidRange onto `:opaque-unordered` encrypted storage.
  const hints = extractWorkerSqlPushdownHints(fields.sql, fields.params, { allowRangePushdown: false });
  const applied = applyWorkerSqlPushdown(hints, fields, { allowRangePushdown: false });
  const includeCsrLinkTables = fields.explicitIncludeCsrLinkTables ?? hints.inferredIncludeCsrLinkTables;

  let rangeReader: B2RangeReader | undefined;
  try {
    const edgeCache = resolveEdgeCache(deps, env);
    rangeReader = await openB2RangeReader(adapterFor(store, packCid, true), env, {
      edgeCache,
      packCid,
    });

    const sqlHandle = await openPrivateSnapshotV2SqlTables(rangeReader, keyBytes32, {
      columns:
        applied.appliedDomainColumns.length > 0
          ? [...applied.appliedColumns, ...applied.appliedDomainColumns]
          : applied.appliedColumns,
      eidRange: applied.appliedEidRange ?? undefined,
      byteSizeRange: fields.byteSizeRange,
      includeCsrLinkTables,
      maxScanRows: WORKER_SNAPSHOT_V2_SQL_LIMITS.maxScanRows,
      onManifest: (manifestCid, manifest) => {
        assertCidsNotDenied(manifestReferencedCids(manifestCid, manifest), env);
      },
    });

    const sqlResult = executeSql(sqlHandle, fields.sql, {
      basisCid: sqlHandle.basisCid,
      parameters: fields.params,
      ...(fields.limit !== undefined ? { resultRowLimit: fields.limit } : {}),
      hardLimits: WORKER_SNAPSHOT_V2_SQL_LIMITS,
    });

    const telemetry = rangeReader.telemetry();
    return jsonRes(
      200,
      {
        ok: true,
        packCid,
        manifestCid: sqlHandle.basisCid,
        autoPushdown: serializeAutoPushdown(applied),
        ...sqlResult,
        privateStats: sqlHandle.privateReadStats(),
        sqlStats: sqlHandle.readStats(),
        telemetry,
      },
      telemetryHeaders(telemetry),
    );
  } catch (err) {
    return errorToResponse(err, 'read', rangeReader?.telemetry());
  }
}

// ── Route: POST /ontology/v2/object-sets/<packCid> ───────────────────────────

async function handleObjectSetQuery(
  request: Request,
  packCid: string,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  }
  parsePackCid(packCid);
  // Fail-closed security invariant: check READ_DENY_CIDS BEFORE consulting EdgeSegmentCache or B2.
  assertCidsNotDenied([packCid], env);
  if (!store) return failRes(503, 'store-not-configured');

  const body = await readJsonObject(request, helpers);
  const eidRange = parseOptionalRange(body.eidRange, 'eidRange');
  const byteSizeRange = parseOptionalRange(body.byteSizeRange, 'byteSizeRange');
  let columns: string[] | undefined;
  if (body.columns !== undefined) {
    if (!Array.isArray(body.columns) || !body.columns.every((c) => typeof c === 'string' && c.trim().length > 0)) {
      throw new RouteHttpError(400, 'invalid-columns', 'columns must be an array of non-empty strings');
    }
    columns = body.columns.map((c) => c.trim());
  }
  if (body.includeCsrLinkTables !== undefined && typeof body.includeCsrLinkTables !== 'boolean') {
    throw new RouteHttpError(400, 'invalid-includeCsrLinkTables', 'includeCsrLinkTables must be a boolean');
  }
  let maxRows = WORKER_SNAPSHOT_V2_SQL_LIMITS.maxScanRows;
  if (body.maxRows !== undefined) {
    const parsedMax = Number(body.maxRows);
    if (!Number.isInteger(parsedMax) || parsedMax < 1) {
      throw new RouteHttpError(400, 'invalid-maxRows', 'maxRows must be a positive integer');
    }
    maxRows = Math.min(parsedMax, WORKER_SNAPSHOT_V2_SQL_LIMITS.maxScanRows);
  }

  let rangeReader: B2RangeReader | undefined;
  try {
    const edgeCache = resolveEdgeCache(deps, env);
    rangeReader = await openB2RangeReader(adapterFor(store, packCid, false), env, {
      edgeCache,
      packCid,
    });
    // Validate manifest & READ_DENY_CIDS before hydrating ObjectSet tables (subsequent reads hit B2RangeReader cache).
    const preflight = await AsyncPublicSnapshotV2Reader.open(rangeReader, env);
    if (preflight.manifest.encryption.mode !== 'none') {
      throw new RouteHttpError(400, 'encrypted-pack-requires-private-route');
    }

    const view = await openCarObjectSetV2(rangeReader, {
      ...(columns ? { columns } : {}),
      ...(eidRange ? { eidRange } : {}),
      ...(byteSizeRange ? { byteSizeRange } : {}),
      includeCsrLinkTables: body.includeCsrLinkTables !== false,
      maxRows,
    });
    const result = await querySnapshotV2ObjectSetView(view, body as unknown as SnapshotV2ObjectSetRequest);
    const telemetry = rangeReader.telemetry();
    return jsonRes(
      200,
      {
        ok: true,
        format: view.format,
        packCid,
        manifestCid: view.basisCid,
        ...result,
        scannedRows: view.scannedRows(),
        readStats: view.readStats(),
        telemetry,
      },
      telemetryHeaders(telemetry),
    );
  } catch (err) {
    return errorToResponse(err, 'read', rangeReader?.telemetry());
  }
}

// ── Route: GET|HEAD /ontology/v2/shard-summary/<packCid> ─────────────────────

async function handleShardSummary(
  request: Request,
  packCid: string,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'GET, HEAD' });
  }
  parsePackCid(packCid);
  // Fail-closed security invariant: check READ_DENY_CIDS BEFORE consulting EdgeSegmentCache or B2.
  assertCidsNotDenied([packCid], env);
  if (!store) return failRes(503, 'store-not-configured');

  let rangeReader: B2RangeReader | undefined;
  try {
    const edgeCache = resolveEdgeCache(deps, env);
    rangeReader = await openB2RangeReader(adapterFor(store, packCid, false), env, {
      edgeCache,
      packCid,
    });
    const reader = await AsyncPublicSnapshotV2Reader.open(rangeReader, env);
    if (reader.manifest.encryption.mode !== 'none') {
      throw new RouteHttpError(400, 'encrypted-pack-requires-private-route');
    }
    const summary = await reader.collectSummaryMetadata();
    const telemetry = rangeReader.telemetry();
    const payload = JSON.stringify({
      ok: true,
      packCid,
      manifestCid: reader.manifestCid,
      entityCount: int64ToJson(reader.manifest.stats.entityCount),
      edgeCount: int64ToJson(reader.manifest.stats.edgeCount),
      minEid: summary.minEid !== null ? int64ToJson(summary.minEid) : null,
      maxEid: summary.maxEid !== null ? int64ToJson(summary.maxEid) : null,
      minByteSize: summary.minByteSize !== null ? int64ToJson(summary.minByteSize) : null,
      maxByteSize: summary.maxByteSize !== null ? int64ToJson(summary.maxByteSize) : null,
      entityClasses: summary.entityClasses,
      entityDomainsCount: summary.entityDomainsCount,
      ...(summary.entityDomains !== undefined ? { entityDomains: summary.entityDomains } : {}),
      entityDomainsTruncated: summary.entityDomainsTruncated,
      telemetry,
    });
    return new Response(request.method === 'HEAD' ? null : payload, {
      status: 200,
      headers: {
        ...JSON_BASE_HEADERS,
        'cache-control': 'public, max-age=31536000, immutable',
        etag: `"${packCid}.shard-summary"`,
        ...telemetryHeaders(telemetry),
      },
    });
  } catch (err) {
    return errorToResponse(err, 'read', rangeReader?.telemetry());
  }
}

// ── Route: POST /ontology/v2/index-lookup/<indexPackCid> ─────────────────────

async function handleIndexLookup(
  request: Request,
  indexPackCid: string,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  }
  parsePackCid(indexPackCid);
  // Fail-closed security invariant: check READ_DENY_CIDS BEFORE consulting EdgeSegmentCache or B2.
  assertCidsNotDenied([indexPackCid], env);
  if (!store) return failRes(503, 'store-not-configured');

  const body = await readJsonObject(request, helpers);
  let keys: string[] | undefined;
  if (body.keys !== undefined) {
    if (
      !Array.isArray(body.keys) ||
      body.keys.length === 0 ||
      body.keys.length > MAX_INVERTED_INDEX_LOOKUP_KEYS ||
      body.keys.some((k) => typeof k !== 'string' || !k.trim())
    ) {
      throw new RouteHttpError(
        400,
        'invalid-lookup-keys',
        `keys must be a non-empty array of 1..${MAX_INVERTED_INDEX_LOOKUP_KEYS} non-empty strings`,
      );
    }
    keys = body.keys as string[];
  }
  let prefix: string | undefined;
  if (body.prefix !== undefined) {
    if (typeof body.prefix !== 'string' || !body.prefix.trim()) {
      throw new RouteHttpError(400, 'invalid-lookup-prefix', 'prefix must be a non-empty string');
    }
    prefix = body.prefix;
  }
  if (!keys && !prefix) {
    throw new RouteHttpError(400, 'missing-lookup-keys', 'provide non-empty keys array or prefix');
  }
  if (keys && prefix) {
    throw new RouteHttpError(400, 'invalid-lookup-request', 'provide either keys or prefix, not both');
  }

  let limit = DEFAULT_INVERTED_INDEX_LIMIT;
  if (body.limit !== undefined) {
    const parsedLimit = Number(body.limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > MAX_INVERTED_INDEX_LIMIT) {
      throw new RouteHttpError(
        400,
        'invalid-limit',
        `limit must be an integer between 1 and ${MAX_INVERTED_INDEX_LIMIT}`,
      );
    }
    limit = parsedLimit;
  }

  const startedAt = Date.now();
  let rangeReader: B2RangeReader | undefined;
  const partitionReaders = new Map<string, B2RangeReader>();
  const lookupTelemetry = (): B2RangeTelemetry | undefined =>
    rangeReader ? sumRangeTelemetry([rangeReader, ...partitionReaders.values()]) : undefined;
  try {
    const edgeCache = resolveEdgeCache(deps, env);
    rangeReader = await openB2RangeReader(adapterFor(store, indexPackCid, false), env, {
      edgeCache,
      packCid: indexPackCid,
    });
    const res = await lookupInvertedIndexOverRangeReader(
      rangeReader,
      { keys, prefix, limit },
      {
        compression: workerCompressionOptions(env),
        multihash: workerCarReadOptions(env),
        onCidBeforeRead: (cid) => assertCidsNotDenied([cid], env),
        // Partitioned root (AWAI-4502): open only the partition packs the request needs.
        openPartition: async (partitionCid) => {
          parsePackCid(partitionCid);
          assertCidsNotDenied([partitionCid], env);
          const reader = await openB2RangeReader(adapterFor(store, partitionCid, false), env, {
            edgeCache,
            packCid: partitionCid,
          });
          partitionReaders.set(partitionCid, reader);
          return reader;
        },
      },
    );
    const matchesByKey: Record<string, Array<{
      packCid: string;
      eid: number | string;
      class: string;
      domain: string;
      kind: string;
    }>> = {};
    for (const [k, postings] of Object.entries(res.matchesByKey)) {
      matchesByKey[k] = postings.map((p) => ({
        packCid: p.packCid,
        eid: int64ToJson(p.eid),
        class: p.class,
        domain: p.domain,
        kind: p.kind,
      }));
    }
    const baseTelemetry = lookupTelemetry()!;
    const elapsedMs = Math.max(0, Date.now() - startedAt);
    const partitionFields = res.partitions
      ? {
          partitioned: true,
          rootSchema: INVERTED_INDEX_PARTITIONED_SCHEMA,
          partitionCount: 'partitionPackCids' in res.root ? res.root.partitionPackCids.length : 0,
          partitionsQueried: res.partitions.length,
          partitions: res.partitions.map((p) => ({
            partition: p.partition,
            indexPackCid: p.indexPackCid,
            rootCid: p.rootCid,
            rangeRequests: partitionReaders.get(p.indexPackCid)?.telemetry().rangeRequests ?? 0,
            totalMatches: p.totalMatches,
            truncated: p.truncated,
          })),
        }
      : {};
    return jsonRes(
      200,
      {
        ok: true,
        indexPackCid,
        rootCid: res.rootCid,
        schema: INVERTED_INDEX_SCHEMA,
        ...partitionFields,
        matchesByKey,
        totalMatches: res.totalMatches,
        truncated: res.truncated,
        telemetry: {
          ...baseTelemetry,
          elapsedMs,
        },
      },
      telemetryHeaders(baseTelemetry),
    );
  } catch (err) {
    return errorToResponse(err, 'read', lookupTelemetry());
  }
}

/** Sum B2 Range telemetry over the root reader and every partition reader. */
function sumRangeTelemetry(readers: readonly B2RangeReader[]): B2RangeTelemetry {
  const t = readers.map((r) => r.telemetry());
  if (t.length === 1) return t[0];
  return {
    ...t[0],
    rangeRequests: t.reduce((s, x) => s + x.rangeRequests, 0),
    bytesRead: t.reduce((s, x) => s + x.bytesRead, 0),
    totalPackBytes: t.reduce((s, x) => s + x.totalPackBytes, 0),
    cacheHits: t.reduce((s, x) => s + x.cacheHits, 0),
    edgeCacheHits: t.reduce((s, x) => s + x.edgeCacheHits, 0),
    edgeCacheMisses: t.reduce((s, x) => s + x.edgeCacheMisses, 0),
  };
}

// ── Multi-partition inverted index fan-out (AWAI-4499) ───────────────────────

interface FanOutPosting {
  packCid: string;
  eid: number | string;
  class: string;
  domain: string;
  kind: string;
}

async function handleMultiIndexLookup(
  request: Request,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  }
  const body = await readJsonObject(request, helpers);
  const cids = body.indexPackCids;
  if (
    !Array.isArray(cids)
    || cids.length < 1
    || cids.length > MAX_INDEX_LOOKUP_PARTITIONS
    || cids.some((c) => typeof c !== 'string')
    || new Set(cids).size !== cids.length
  ) {
    throw new RouteHttpError(
      400,
      'invalid-index-pack-cids',
      `indexPackCids must be 1..${MAX_INDEX_LOOKUP_PARTITIONS} distinct pack CIDs`,
    );
  }
  const indexPackCids = cids as string[];
  for (const cid of indexPackCids) parsePackCid(cid);
  // Fail-closed: READ_DENY_CIDS for every partition BEFORE any edge cache or B2 access.
  assertCidsNotDenied(indexPackCids, env);
  if (
    !Array.isArray(body.keys)
    || body.keys.length === 0
    || body.keys.length > MAX_INVERTED_INDEX_LOOKUP_KEYS
    || body.keys.some((k) => typeof k !== 'string' || !k.trim())
  ) {
    throw new RouteHttpError(
      400,
      'invalid-lookup-keys',
      `keys must be a non-empty array of 1..${MAX_INVERTED_INDEX_LOOKUP_KEYS} non-empty strings`,
    );
  }
  if (body.prefix !== undefined) {
    throw new RouteHttpError(400, 'invalid-lookup-request', 'multi-partition lookup takes keys only; use /ontology/v2/index-lookup/<packCid> for prefix scans');
  }
  const keys = body.keys as string[];
  let limit = DEFAULT_INVERTED_INDEX_LIMIT;
  if (body.limit !== undefined) {
    const parsedLimit = Number(body.limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > MAX_INVERTED_INDEX_LIMIT) {
      throw new RouteHttpError(400, 'invalid-limit', `limit must be an integer between 1 and ${MAX_INVERTED_INDEX_LIMIT}`);
    }
    limit = parsedLimit;
  }
  if (!store) return failRes(503, 'store-not-configured');

  const startedAt = Date.now();
  const edgeCache = resolveEdgeCache(deps, env);
  const readers: B2RangeReader[] = [];
  const totalTelemetry = (): B2RangeTelemetry | undefined => {
    if (readers.length === 0) return undefined;
    const t = readers.map((r) => r.telemetry());
    return {
      ...t[0],
      rangeRequests: t.reduce((s, x) => s + x.rangeRequests, 0),
      bytesRead: t.reduce((s, x) => s + x.bytesRead, 0),
      totalPackBytes: t.reduce((s, x) => s + x.totalPackBytes, 0),
      cacheHits: t.reduce((s, x) => s + x.cacheHits, 0),
      edgeCacheHits: t.reduce((s, x) => s + x.edgeCacheHits, 0),
      edgeCacheMisses: t.reduce((s, x) => s + x.edgeCacheMisses, 0),
    };
  };
  try {
    const results = await Promise.all(indexPackCids.map(async (indexPackCid) => {
      const reader = await openB2RangeReader(adapterFor(store, indexPackCid, false), env, {
        edgeCache,
        packCid: indexPackCid,
      });
      readers.push(reader);
      const res = await lookupInvertedIndexOverRangeReader(
        reader,
        { keys, limit },
        {
          compression: workerCompressionOptions(env),
          multihash: workerCarReadOptions(env),
          onCidBeforeRead: (cid) => assertCidsNotDenied([cid], env),
        },
      );
      return { indexPackCid, reader, res };
    }));

    // Merge in request order, deduplicated per key, bounded by `limit` overall.
    const matchesByKey: Record<string, FanOutPosting[]> = {};
    const seen = new Set<string>();
    let totalMatches = 0;
    let truncated = false;
    for (const { res } of results) {
      if (res.truncated) truncated = true;
      for (const [k, postings] of Object.entries(res.matchesByKey)) {
        for (const p of postings) {
          const eid = int64ToJson(p.eid);
          const dedupKey = `${k}\u0000${p.packCid}\u0000${String(eid)}\u0000${p.class}\u0000${p.domain}\u0000${p.kind}`;
          if (seen.has(dedupKey)) continue;
          if (totalMatches >= limit) {
            truncated = true;
            continue;
          }
          seen.add(dedupKey);
          (matchesByKey[k] ??= []).push({ packCid: p.packCid, eid, class: p.class, domain: p.domain, kind: p.kind });
          totalMatches += 1;
        }
      }
    }
    const telemetry = totalTelemetry()!;
    return jsonRes(
      200,
      {
        ok: true,
        schema: INVERTED_INDEX_SCHEMA,
        partitionsQueried: results.length,
        partitions: results.map(({ indexPackCid, reader, res }) => ({
          indexPackCid,
          rootCid: res.rootCid,
          rangeRequests: reader.telemetry().rangeRequests,
          totalMatches: res.totalMatches,
          truncated: res.truncated,
        })),
        matchesByKey,
        totalMatches,
        truncated,
        b2BackedOnly: true,
        r2Used: false,
        telemetry: { ...telemetry, elapsedMs: Math.max(0, Date.now() - startedAt) },
      },
      telemetryHeaders(telemetry),
    );
  } catch (err) {
    return errorToResponse(err, 'read', totalTelemetry());
  }
}

// ── OSDK auto-pack / tiered compaction (AWAI-4499) ───────────────────────────

const COMPACTION_HEAD_PREFIX = 'snapshot-v2-heads/';
const COMPACTION_BLOCK_PREFIX = 'snapshot-v2-ipld/';

function isB2S3ObjectStore(v: unknown): v is B2S3ObjectStore {
  return !!v
    && typeof (v as B2S3ObjectStore).getObject === 'function'
    && typeof (v as B2S3ObjectStore).headObject === 'function'
    && typeof (v as B2S3ObjectStore).putObject === 'function';
}

interface WorkerAyatoriObjectStore {
  getAyatoriObject(key: string): Promise<Response>;
  headAyatoriObject?(key: string): Promise<Response>;
  putAyatoriObject(key: string, bytes: Uint8Array, options?: { ifNoneMatch?: string; ifMatch?: string }): Promise<Response>;
}

async function drainBody(res: Response): Promise<void> {
  try {
    if (res.body) await res.body.cancel();
  } catch {
    // Already consumed.
  }
}

/** Mutable HeadCAS + IPLD block objects on Backblaze B2 (ETag conditional writes; 0 DO, 0 R2). */
function compactionObjectStore(env: Record<string, unknown>, store: SnapshotV2Store | null): B2S3ObjectStore | null {
  if (isB2S3ObjectStore(env.AYATORI_B2_STORE)) return env.AYATORI_B2_STORE;
  const s = store as unknown as Partial<WorkerAyatoriObjectStore> | null;
  if (!s || typeof s.getAyatoriObject !== 'function' || typeof s.putAyatoriObject !== 'function') return null;
  const ws = s as WorkerAyatoriObjectStore;
  return {
    async getObject(key) {
      const res = await ws.getAyatoriObject(key);
      const etag = res.headers.get('etag');
      if (res.status >= 200 && res.status < 300) return { status: res.status, etag, bytes: new Uint8Array(await res.arrayBuffer()) };
      await drainBody(res);
      return { status: res.status, etag, bytes: new Uint8Array(0) };
    },
    async headObject(key) {
      const res = ws.headAyatoriObject ? await ws.headAyatoriObject(key) : await ws.getAyatoriObject(key);
      const etag = res.headers.get('etag');
      await drainBody(res);
      return { status: res.status, etag };
    },
    async putObject(key, body, options) {
      const res = await ws.putAyatoriObject(key, body, options);
      const etag = res.headers.get('etag');
      await drainBody(res);
      return { status: res.status, etag };
    },
  };
}

/** Immutable snapshot/v2 packs on the Worker's B2 store (`snapshot-v2-packs/<packCid>`). */
export function createSnapshotV2B2PackStore(
  store: SnapshotV2Store,
  env: Record<string, unknown> = {},
): B2ImmutablePackStore {
  return {
    async putPack(packCid, bytes) {
      const parsed = parsePackCid(packCid);
      if (rawCid(bytes) !== packCid) throw new SnapshotV2Error(':block/cid-mismatch', `pack does not hash to ${packCid}`);
      const err = await storeAndConfirmPack(store, packCid, bytes, hex(new Uint8Array(parsed.digest)), false);
      if (err) throw new RouteHttpError(err[0], err[1]);
    },
    async getPackBytes(packCid) {
      parsePackCid(packCid);
      assertCidsNotDenied([packCid], env);
      const reader = await openB2RangeReader(adapterFor(store, packCid, false), env, { packCid });
      const total = reader.telemetry().totalPackBytes;
      if (total > maxPackBytes(env)) throw new RouteHttpError(413, 'pack-too-large', `pack ${packCid} exceeds ${maxPackBytes(env)} bytes`);
      const res = await store.getSnapshotV2PackRange(packCid, 0, total - 1);
      if (res.status !== 206 && res.status !== 200) {
        await drainBody(res);
        throw new RouteHttpError(502, `pack-read-failed-${res.status}`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length !== total || rawCid(bytes) !== packCid) {
        throw new SnapshotV2Error(':block/cid-mismatch', `pack ${packCid} failed read-back verification`);
      }
      return bytes;
    },
    async getPackRangeReader(packCid) {
      parsePackCid(packCid);
      assertCidsNotDenied([packCid], env);
      return openB2RangeReader(adapterFor(store, packCid, false), env, { packCid });
    },
  };
}

/**
 * Build the B2-only compaction coordinator the Worker uses: packs on `snapshot-v2-packs/`, branch
 * heads on `snapshot-v2-heads/` via `b2-conditional-cas`, descriptor blocks on `snapshot-v2-ipld/`.
 */
export function createSnapshotV2CompactionCoordinator(options: {
  readonly store: SnapshotV2Store;
  readonly env?: Record<string, unknown>;
  readonly model: OntologyModel;
  readonly maxDeltaChain?: number;
  readonly compression?: PageCompressionOptions;
  readonly now?: () => number;
}): B2EdgeCompactionCoordinator {
  const env = options.env ?? {};
  const objects = compactionObjectStore(env, options.store);
  if (!objects) throw new RouteHttpError(503, 'compaction-head-cas-not-configured');
  return new B2EdgeCompactionCoordinator({
    packStore: createSnapshotV2B2PackStore(options.store, env),
    headCas: createB2HeadCas(objects, { keyPrefix: COMPACTION_HEAD_PREFIX }),
    blockStore: createB2IpldBlockStore(objects, { keyPrefix: COMPACTION_BLOCK_PREFIX }),
    model: options.model,
    maxDeltaChain: options.maxDeltaChain,
    compression: options.compression,
    now: options.now,
  });
}

async function handleCompactionEvaluate(request: Request, helpers: SnapshotV2WorkerHelpers): Promise<Response> {
  if (request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  }
  const body = await readJsonObject(request, helpers);
  const plan = evaluateCompactionPlan(body.policy, body.branchHead);
  const rejected = plan.reason === 'invalid-policy' || plan.reason === 'invalid-branch-head';
  return jsonRes(rejected ? 422 : 200, {
    ok: !rejected,
    mode: 'VALIDATE_ONLY',
    ...plan,
    b2Mutations: 0,
    b2BackedOnly: true,
    r2Used: false,
  });
}

const COMPACTION_STATUS: Record<OsdkCompactionReason, number> = {
  'compacted': 200,
  'already-compacted': 200,
  'pack-too-large': 200,
  ':store/head-cas-conflict': 409,
  'schema-mismatch': 409,
  'policy-not-active': 409,
  'branch-not-found': 404,
  'invalid-policy': 400,
  'zstd-compressor-unavailable': 503,
};

async function handleCompactionExecute(
  request: Request,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  }
  if (!store) return failRes(503, 'store-not-configured');

  // Write authentication, same gates as PUT /ontology/v2/packs (CACAO | write token | OAuth); no x402.
  const authorization = request.headers.get('authorization');
  const raw = await helpers.readCapped(request, MAX_QUERY_BODY_BYTES);
  if (!raw) return failRes(413, 'body-too-large');
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not-object');
    body = parsed as Record<string, unknown>;
  } catch {
    return failRes(400, 'body-not-json');
  }
  const expectedHeadCid = body.expectedHeadCid;
  if (typeof expectedHeadCid !== 'string' || !expectedHeadCid.trim()) {
    return failRes(400, 'missing-expected-head-cid', 'expectedHeadCid is required (HeadCAS precondition)');
  }
  if (isCacao(authorization)) {
    const v = verifyCacao(authorization, blockResource(expectedHeadCid), env, deps);
    if (v.error) {
      return failRes(v.error[0], v.error[1], undefined, v.error[0] === 401 ? { 'www-authenticate': 'CACAO' } : {});
    }
  } else if (!helpers.tokenAllowed(authorization, env.WRITE_TOKEN_SHA256)) {
    const oauth = await verifyFoundryOAuthBearer(authorization, env, OAUTH_WRITE_SCOPE);
    if (!oauth) {
      const denied = helpers.writeAuthFailure(request, env);
      if (denied) return denied;
      return failRes(401, 'unauthorized', undefined, { 'www-authenticate': 'Bearer' });
    }
  }
  const limited = await helpers.admitWriteRequest(request, env);
  if (limited) return failRes(limited[0], limited[1], undefined, limited[2]);

  const validation = validateAsshukuHoshin(body.policy);
  if (!validation.valid) {
    return jsonRes(400, { ok: false, error: 'invalid-policy', policyErrors: validation.errors });
  }
  for (const field of ['ontologyId', 'branch', 'oacModule'] as const) {
    if (typeof body[field] !== 'string' || !(body[field] as string).trim()) {
      return failRes(400, `missing-${field}`, `${field} must be a non-empty string`);
    }
  }
  for (const field of ['danmenId', 'jikkoId'] as const) {
    if (body[field] !== undefined && (typeof body[field] !== 'string' || !(body[field] as string).trim())) {
      return failRes(400, `invalid-${field}`, `${field} must be a non-empty string`);
    }
  }
  assertCidsNotDenied([expectedHeadCid], env);

  // The caller's OaC module supplies the model; its schema CID must match the branch head's.
  let model: OntologyModel;
  try {
    model = projectOacToSnapshotV2(body.oacModule as string).ontologyModel;
  } catch (err) {
    return failRes(400, 'invalid-oac-module', err instanceof Error ? err.message : String(err));
  }
  const expectedSchemaCid = encodeSchemaDescriptorBlock(schemaDescriptorFromOntologyModel(model)).cid;

  const compress = typeof deps.zstdCompress === 'function' ? deps.zstdCompress as ZstdCompressFn : undefined;
  const compression: PageCompressionOptions = { ...workerCompressionOptions(env), ...(compress ? { compress } : {}) };
  const now = typeof deps.now === 'function' ? () => (deps.now as () => Date)().getTime() : undefined;
  const coordinator = createSnapshotV2CompactionCoordinator({
    store,
    env,
    model,
    // Read heads with the global K <= 16 ceiling; the policy's own K only drives evaluation.
    compression,
    now,
  });
  // Pass the raw input so executeOsdkCompaction re-validates every invariant itself.
  const result = await executeOsdkCompaction(body.policy, coordinator, {
    ontologyId: body.ontologyId as string,
    branch: body.branch as string,
    expectedHeadCid,
    danmenId: body.danmenId as string | undefined,
    jikkoId: body.jikkoId as string | undefined,
    compression,
    expectedSchemaCid,
    now,
  });
  const status = COMPACTION_STATUS[result.reason] ?? 500;
  return jsonRes(status, {
    ok: status === 200,
    mode: 'VALIDATE_AND_EXECUTE',
    reason: result.reason,
    jikko: result.jikko,
    confirmation: result.confirmation,
    headCasBackend: 'b2-conditional-cas',
    b2BackedOnly: true,
    r2Used: false,
  });
}

/** Branch head descriptor as served by the compaction routes (CIDs, counts and the CAS version). */
function branchHeadBody(head: { descriptor: B2BranchHeadDescriptor; descriptorBlockCid: string; casRecord: { version: number } }) {
  const d = head.descriptor;
  return {
    descriptorBlockCid: head.descriptorBlockCid,
    headCasVersion: head.casRecord.version,
    ontologyId: d.ontologyId,
    branch: d.branch,
    headCommitCid: d.headCommitCid,
    basePackCid: d.basePackCid,
    baseManifestCid: d.baseManifestCid,
    deltaPackCids: d.deltaPackCids,
    schemaCid: d.schemaCid,
    seq: d.seq,
    updatedAtMs: d.updatedAtMs,
  };
}

/** Parses { ontologyId, branch, oacModule } and builds the B2 compaction coordinator for it. */
function compactionTarget(
  body: Record<string, unknown>,
  store: SnapshotV2Store,
  env: Record<string, unknown>,
): { ontologyId: string; branch: string; model: OntologyModel; coordinator: B2EdgeCompactionCoordinator } | Response {
  for (const field of ['ontologyId', 'branch', 'oacModule'] as const) {
    if (typeof body[field] !== 'string' || !(body[field] as string).trim()) {
      return failRes(400, `missing-${field}`, `${field} must be a non-empty string`);
    }
  }
  let model: OntologyModel;
  try {
    model = projectOacToSnapshotV2(body.oacModule as string).ontologyModel;
  } catch (err) {
    return failRes(400, 'invalid-oac-module', err instanceof Error ? err.message : String(err));
  }
  if (model.id !== body.ontologyId) {
    return failRes(400, 'ontology-id-mismatch', `oacModule declares ${model.id}`);
  }
  const coordinator = createSnapshotV2CompactionCoordinator({ store, env, model });
  return { ontologyId: body.ontologyId as string, branch: body.branch as string, model, coordinator };
}

function compactionStoreErrorResponse(err: unknown): Response {
  if (err instanceof SnapshotV2Error) {
    if (err.code === ':store/head-cas-conflict') return failRes(409, err.code, err.detail);
    if (err.code === ':compaction/delta-chain-limit-exceeded') return failRes(409, err.code, err.detail);
    if (err.code === ':ayatori.foundry/head-cas-unsupported' || err.code === ':ayatori.foundry/b2-store-error') {
      return failRes(502, err.code, err.detail);
    }
    return failRes(400, err.code, err.detail);
  }
  throw err;
}

/**
 * POST /ontology/v2/compaction/publish-delta: one O(Δ) delta CARv2 pack (base64) is verified,
 * stored on B2 and appended to the branch head through b2-conditional-cas. The caller names the
 * head it expects (`expectedHeadCommitCid`, null for a new branch); anything else is a 409.
 * Compaction is not triggered here; that is POST /ontology/v2/compaction/execute.
 */
async function handleCompactionPublishDelta(
  request: Request,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'POST') return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  if (!store) return failRes(503, 'store-not-configured');
  const raw = await helpers.readCapped(request, Math.ceil((MAX_COMPACTION_DELTA_PACK_BYTES * 4) / 3) + 64 * 1024);
  if (!raw) return failRes(413, 'body-too-large');
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not-object');
    body = parsed as Record<string, unknown>;
  } catch {
    return failRes(400, 'body-not-json');
  }
  if (typeof body.deltaPackBase64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.deltaPackBase64)) {
    return failRes(400, 'invalid-deltaPackBase64');
  }
  const deltaPackBytes = new Uint8Array(Buffer.from(body.deltaPackBase64, 'base64'));
  if (deltaPackBytes.length === 0) return failRes(400, 'invalid-deltaPackBase64');
  if (deltaPackBytes.length > MAX_COMPACTION_DELTA_PACK_BYTES) return failRes(413, 'delta-pack-too-large');
  const packCid = rawCid(deltaPackBytes);

  // Write authentication, same gates as /compaction/execute; a CACAO must name this delta pack.
  const authorization = request.headers.get('authorization');
  if (isCacao(authorization)) {
    const v = verifyCacao(authorization, blockResource(packCid), env, deps);
    if (v.error) {
      return failRes(v.error[0], v.error[1], undefined, v.error[0] === 401 ? { 'www-authenticate': 'CACAO' } : {});
    }
  } else if (!helpers.tokenAllowed(authorization, env.WRITE_TOKEN_SHA256)) {
    const oauth = await verifyFoundryOAuthBearer(authorization, env, OAUTH_WRITE_SCOPE);
    if (!oauth) {
      const denied = helpers.writeAuthFailure(request, env);
      if (denied) return denied;
      return failRes(401, 'unauthorized', undefined, { 'www-authenticate': 'Bearer' });
    }
  }
  const limited = await helpers.admitWriteRequest(request, env);
  if (limited) return failRes(limited[0], limited[1], undefined, limited[2]);

  if (!('expectedHeadCommitCid' in body)
    || (body.expectedHeadCommitCid !== null && (typeof body.expectedHeadCommitCid !== 'string' || !body.expectedHeadCommitCid.trim()))) {
    return failRes(400, 'missing-expected-head-commit-cid', 'expectedHeadCommitCid is required: a CID, or null for a new branch');
  }
  const target = compactionTarget(body, store, env);
  if (target instanceof Response) return target;
  assertCidsNotDenied([packCid], env);

  let result: Awaited<ReturnType<B2EdgeCompactionCoordinator['publishDeltaPack']>>;
  try {
    // Verify the pack and require the caller's OaC schema before anything is written to B2.
    const manifest = decodeAndVerifyDeltaPackCarV2(deltaPackBytes, packCid).manifest;
    const expectedSchemaCid = encodeSchemaDescriptorBlock(schemaDescriptorFromOntologyModel(target.model)).cid;
    if (manifest.schemaCid !== expectedSchemaCid) return failRes(409, 'schema-mismatch');
    if (manifest.branch !== target.branch) return failRes(409, 'branch-mismatch');
    result = await target.coordinator.publishDeltaPack({
      ontologyId: target.ontologyId,
      branch: target.branch,
      deltaPackBytes,
      expectedHeadCommitCid: body.expectedHeadCommitCid as string | null,
      autoCompact: false,
    });
  } catch (err) {
    return compactionStoreErrorResponse(err);
  }
  return jsonRes(201, {
    ok: true,
    deltaPackCid: result.deltaPackCid,
    deltaChainDepth: result.deltaChainDepth,
    head: branchHeadBody(result.head),
    headCasBackend: 'b2-conditional-cas',
    b2BackedOnly: true,
    r2Used: false,
  }, { 'cache-control': 'no-store' });
}

/** POST /ontology/v2/compaction/head: the verified branch head descriptor read back from B2. */
async function handleCompactionHead(
  request: Request,
  env: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'POST') return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  if (!store) return failRes(503, 'store-not-configured');
  const body = await readJsonObject(request, helpers);
  const target = compactionTarget(body, store, env);
  if (target instanceof Response) return target;
  let head;
  try {
    head = await target.coordinator.readBranchHead(target.ontologyId, target.branch);
  } catch (err) {
    return compactionStoreErrorResponse(err);
  }
  if (!head) return failRes(404, 'branch-not-found');
  return jsonRes(200, {
    ok: true,
    head: branchHeadBody(head),
    headCasBackend: 'b2-conditional-cas',
    b2BackedOnly: true,
    r2Used: false,
  }, { 'cache-control': 'no-store' });
}

// ── Top-Level Dispatcher ─────────────────────────────────────────────────────

function snapshotV2ReadOnlyCorsMethods(pathname: string): string | null {
  if (
    ROUTE_MULTI_SQL.test(pathname)
    || ROUTE_SQL.test(pathname)
    || ROUTE_QUERY.test(pathname)
    || ROUTE_PRIVATE_SQL.test(pathname)
    || ROUTE_PRIVATE_QUERY.test(pathname)
    || ROUTE_OBJECT_SETS.test(pathname)
    || ROUTE_INDEX_LOOKUP.test(pathname)
    || ROUTE_INDEX_LOOKUP_MULTI.test(pathname)
    || ROUTE_COMPACTION_EVALUATE.test(pathname)
    || ROUTE_COMPACTION_HEAD.test(pathname)
  ) {
    return 'POST';
  }
  if (ROUTE_MANIFEST.test(pathname) || ROUTE_SHARD_SUMMARY.test(pathname)) {
    return 'GET, HEAD';
  }
  return null;
}

async function dispatchSnapshotV2Route(
  pathname: string,
  request: Request,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  const pubPack = ROUTE_PACK.exec(pathname);
  if (pubPack) return await handlePutPack(request, pubPack[1], false, env, deps, store, helpers);

  const privPack = ROUTE_PRIVATE_PACK.exec(pathname);
  if (privPack) return await handlePutPack(request, privPack[1], true, env, deps, store, helpers);

  const manifest = ROUTE_MANIFEST.exec(pathname);
  if (manifest) return await handleManifest(request, manifest[1], env, deps, store);

  const shardSummary = ROUTE_SHARD_SUMMARY.exec(pathname);
  if (shardSummary) return await handleShardSummary(request, shardSummary[1], env, deps, store);

  const query = ROUTE_QUERY.exec(pathname);
  if (query) return await handlePublicQuery(request, query[1], env, deps, store, helpers);

  const privQuery = ROUTE_PRIVATE_QUERY.exec(pathname);
  if (privQuery) return await handlePrivateQuery(request, privQuery[1], env, deps, store, helpers);

  if (ROUTE_MULTI_SQL.test(pathname)) return await handleMultiSqlQuery(request, env, deps, store, helpers);

  const sql = ROUTE_SQL.exec(pathname);
  if (sql) return await handleSqlQuery(request, sql[1], env, deps, store, helpers);

  const privSql = ROUTE_PRIVATE_SQL.exec(pathname);
  if (privSql) return await handlePrivateSqlQuery(request, privSql[1], env, deps, store, helpers);

  const objSets = ROUTE_OBJECT_SETS.exec(pathname);
  if (objSets) return await handleObjectSetQuery(request, objSets[1], env, deps, store, helpers);

  const indexLookup = ROUTE_INDEX_LOOKUP.exec(pathname);
  if (indexLookup) return await handleIndexLookup(request, indexLookup[1], env, deps, store, helpers);

  if (ROUTE_INDEX_LOOKUP_MULTI.test(pathname)) return await handleMultiIndexLookup(request, env, deps, store, helpers);
  if (ROUTE_COMPACTION_EVALUATE.test(pathname)) return await handleCompactionEvaluate(request, helpers);
  if (ROUTE_COMPACTION_EXECUTE.test(pathname)) return await handleCompactionExecute(request, env, deps, store, helpers);
  if (ROUTE_COMPACTION_PUBLISH_DELTA.test(pathname)) return await handleCompactionPublishDelta(request, env, deps, store, helpers);
  if (ROUTE_COMPACTION_HEAD.test(pathname)) return await handleCompactionHead(request, env, store, helpers);

  return failRes(404, 'not-found');
}

export async function handleSnapshotV2(
  request: Request,
  url: URL,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (readDenyList(env).invalid) {
    return failRes(503, DENY_INVALID_ERROR, undefined, DENY_HEADERS);
  }

  const pathname = url.pathname;
  const corsMethods = snapshotV2ReadOnlyCorsMethods(pathname);
  const configuredOrigin = typeof env.FOUNDRY_BROWSER_ORIGIN === 'string' ? env.FOUNDRY_BROWSER_ORIGIN : undefined;
  const origin = request.headers.get('origin');
  if (corsMethods !== null) {
    if (request.method === 'OPTIONS') {
      return handleReadOnlyCorsPreflight(request, corsMethods, configuredOrigin);
    }
    if (origin !== null && !isAllowedBrowserOrigin(origin, configuredOrigin)) {
      return failRes(403, 'origin-not-allowed', 'Origin is not in the Yataverse CORS allowlist', { vary: 'Origin' });
    }
  }

  let response: Response;
  try {
    response = await dispatchSnapshotV2Route(pathname, request, env, deps, store, helpers);
  } catch (err) {
    response = errorToResponse(err, request.method === 'PUT' ? 'write' : 'read');
  }

  return (corsMethods !== null && origin !== null)
    ? applyReadOnlyCorsHeaders(response, origin)
    : response;
}
