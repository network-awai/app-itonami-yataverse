// `yataverse.ontology.snapshot/v2` Cloudflare Worker delivery routes over Backblaze B2 HTTP Range
// (`AWAI-4435`).
//
// Routes:
//   PUT  /ontology/v2/packs/<packCid>          Authenticated ingest of public CARv2 0x0401 pack
//   PUT  /ontology/v2/private-packs/<packCid>  Authenticated ingest of Per-Page AEAD CARv2 pack
//   GET|HEAD /ontology/v2/manifest/<packCid>   Lazy B2 Range read of header + index + manifest
//   POST /ontology/v2/query/<packCid>          Lazy B2 Range public query (pointLookup|rangeScan|projectColumns|traverse2Hop)
//   POST /ontology/v2/private-query/<packCid>  Authenticated Per-Page AEAD lazy B2 Range query
//   POST /ontology/v2/sql/<packCid>            Lazy B2 Range SQL via openSnapshotV2SqlTables + executeSql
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
import { executeSql, SqlError } from '../../src/ontology-sql.mts';
import { int64ToJson, parseInt64 } from '../../src/ontology-sql-int64.mts';
import {
  AsyncCarV2Reader,
  CARV2_DATA_OFFSET,
  CarV2Reader,
  CidLink,
  DEFAULT_ORDERED_MAP_PROFILE,
  ExactF64,
  PRIVATE_PAGE_DIRECTORY_SCHEMA,
  REL_KIND_TO_CODE,
  SnapshotV2Error,
  assertOrderedRangeAllowed,
  cborValToDatom,
  compareLexUtf8,
  decodeCanonicalDagCbor,
  encodeEidKey,
  encodeI64Key,
  escapeLexStr,
  openPrivateSnapshotServerView,
  openPrivateSnapshotV2,
  openSnapshotV2,
  openSnapshotV2SqlTables,
  unpackBoolColumn,
  unpackCidColumn,
  unpackCsrPage,
  unpackF64Column,
  unpackI64Column,
  unpackUtf8Column,
  validateSnapshotV2Manifest,
  type ByteSizeScanHit,
  type EntityRecord,
  type ProjectedRow,
  type SnapshotV2Manifest,
} from '../../src/snapshot-v2/index.mts';
import {
  B2RangeError,
  B2RangeReader,
  openB2RangeReader,
  parseContentRange,
  telemetryHeaders,
  type B2RangeAdapter,
  type B2RangeTelemetry,
} from './b2-range.mts';
import { blockResource, carResource, claimedCarDigest, isCacao, verifyCacao } from './cacao-auth.mts';
import { FOUNDRY_OAUTH_ISSUER } from './foundry-oauth-token.mts';
import { DENY_HEADERS, DENY_INVALID_ERROR, readDenied, readDenyActive, readDenyList } from './read-deny.mts';
import { sha256, tokenDigest } from './receipts.mts';

export const SNAPSHOT_V2_PREFIX = '/ontology/v2/';
export const DEFAULT_SNAPSHOT_V2_MAX_PACK_BYTES = 32 * 1024 * 1024;
export const MAX_QUERY_BODY_BYTES = 256 * 1024;
export const MAX_QUERY_RESULT_ROWS = 50_000;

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
const ROUTE_QUERY = /^\/ontology\/v2\/query\/([A-Za-z0-9]+)$/;
const ROUTE_PRIVATE_QUERY = /^\/ontology\/v2\/private-query\/([A-Za-z0-9]+)$/;
const ROUTE_SQL = /^\/ontology\/v2\/sql\/([A-Za-z0-9]+)$/;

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
    if (err.code === ':kotobase.storage/opaque-unordered-range-refused') {
      return failRes(400, err.code, err.detail, extra);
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

// ── Async Public Snapshot v2 Reader (Lazy over B2 Range) ─────────────────────

class AsyncPublicSnapshotV2Reader {
  readonly carv2: AsyncCarV2Reader;
  readonly manifestCid: string;
  readonly manifest: SnapshotV2Manifest;
  private readonly env: Record<string, unknown>;
  private readonly blockCache = new Map<string, Uint8Array>();

  private constructor(
    carv2: AsyncCarV2Reader,
    manifestCid: string,
    manifest: SnapshotV2Manifest,
    env: Record<string, unknown>,
  ) {
    this.carv2 = carv2;
    this.manifestCid = manifestCid;
    this.manifest = manifest;
    this.env = env;
  }

  static async open(rangeReader: B2RangeReader, env: Record<string, unknown>): Promise<AsyncPublicSnapshotV2Reader> {
    const carv2 = await AsyncCarV2Reader.open(rangeReader);
    const manifestCid = carv2.roots[0];
    assertCidsNotDenied([manifestCid], env);
    const manifestBytes = await carv2.getBlock(manifestCid, { verify: true });
    const manifest = validateSnapshotV2Manifest(decodeCanonicalDagCbor(manifestBytes));
    assertCidsNotDenied(manifestReferencedCids(manifestCid, manifest), env);
    return new AsyncPublicSnapshotV2Reader(carv2, manifestCid, manifest, env);
  }

  async getBlock(cid: string): Promise<Uint8Array> {
    const cached = this.blockCache.get(cid);
    if (cached) return cached;
    assertCidsNotDenied([cid], this.env);
    const bytes = await this.carv2.getBlock(cid, { verify: true });
    this.blockCache.set(cid, bytes);
    return bytes;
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

  private async collectColumnGroups(): Promise<Array<{
    min_eid: bigint;
    max_eid: bigint;
    min_byte_size: bigint;
    max_byte_size: bigint;
    count: bigint;
    cid: CidLink;
  }>> {
    if (!this.manifest.views.columnDag) return [];
    const colRoot = await this.getCbor<Record<string, unknown>>(this.manifest.views.columnDag.root.cid);
    if (colRoot.root_mode === 'single-root') {
      return colRoot.groups as Array<{
        min_eid: bigint;
        max_eid: bigint;
        min_byte_size: bigint;
        max_byte_size: bigint;
        count: bigint;
        cid: CidLink;
      }>;
    }
    const out: Array<{
      min_eid: bigint;
      max_eid: bigint;
      min_byte_size: bigint;
      max_byte_size: bigint;
      count: bigint;
      cid: CidLink;
    }> = [];
    const shards = colRoot.shards as Record<string, CidLink>;
    for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
      const sub = await this.getCbor<{ groups: typeof out }>(shards[cname].cid);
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
): Promise<{ manifestCid: string; manifest: SnapshotV2Manifest; blockCount: number }> {
  const carv2 = new CarV2Reader(bytes);
  if (carv2.indexOffset === 0 || carv2.indexedBlockCount === 0) {
    throw new RouteHttpError(400, 'carv2-index-required', 'snapshot/v2 pack requires CARv2 0x0401 MultihashIndexSorted');
  }
  const payloadStart = carv2.dataOffset + carv2.headerFrameLength;
  const payloadLen = carv2.dataSize - carv2.headerFrameLength;
  if (payloadLen <= 0) {
    throw new RouteHttpError(400, 'carv2-empty-payload', 'CARv2 archive contains no blocks');
  }

  // Verify every block's CIDv1 encoding (rejects CIDv0 fail-closed) and SHA-256 digest sequentially.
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
    const snap = openSnapshotV2(bytes);
    if (snap.manifest.encryption.mode !== 'none') {
      throw new RouteHttpError(400, 'public-pack-must-not-be-encrypted', 'use /ontology/v2/private-packs/<packCid> for encrypted packs');
    }
    assertCidsNotDenied(manifestReferencedCids(snap.manifestCid, snap.manifest), env);
    for (const rootCid of [
      snap.manifestCid,
      snap.manifest.views.prollySelective.root.cid,
      ...(snap.manifest.views.columnDag ? [snap.manifest.views.columnDag.root.cid] : []),
      ...(snap.manifest.views.pagedCsr ? [snap.manifest.views.pagedCsr.root.cid] : []),
    ]) {
      if (!blocks.has(rootCid)) {
        throw new RouteHttpError(400, 'snapshot-v2-missing-root-block', `missing declared root block ${rootCid}`);
      }
    }
    return { manifestCid: snap.manifestCid, manifest: snap.manifest, blockCount: blocks.size };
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
  return { manifestCid: serverView.manifestCid, manifest: serverView.manifest, blockCount: blocks.size };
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
      stats: serializeValue(validated.manifest.stats),
      verified: true,
      receipt: receipt.json,
      receiptCid: receipt.cid,
    },
    helpers.paidHeaders(paid),
  );
}

async function handleManifest(
  request: Request,
  packCid: string,
  env: Record<string, unknown>,
  store: SnapshotV2Store | null,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'GET, HEAD' });
  }
  parsePackCid(packCid);
  assertCidsNotDenied([packCid], env);
  if (!store) return failRes(503, 'store-not-configured');

  let rangeReader: B2RangeReader | undefined;
  try {
    rangeReader = await openB2RangeReader(adapterFor(store, packCid, false), env);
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
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  }
  parsePackCid(packCid);
  assertCidsNotDenied([packCid], env);
  if (!store) return failRes(503, 'store-not-configured');

  const body = await readJsonObject(request, helpers);
  const op = body.op;
  if (op !== 'pointLookup' && op !== 'rangeScan' && op !== 'projectColumns' && op !== 'traverse2Hop') {
    return failRes(400, 'invalid-query-op', 'op must be pointLookup, rangeScan, projectColumns, or traverse2Hop');
  }

  let rangeReader: B2RangeReader | undefined;
  try {
    rangeReader = await openB2RangeReader(adapterFor(store, packCid, false), env);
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
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  }
  parsePackCid(packCid);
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
    rangeReader = await openB2RangeReader(adapterFor(store, packCid, true), env);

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

async function handleSqlQuery(
  request: Request,
  packCid: string,
  env: Record<string, unknown>,
  store: SnapshotV2Store | null,
  helpers: SnapshotV2WorkerHelpers,
): Promise<Response> {
  if (request.method !== 'POST') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'POST' });
  }
  parsePackCid(packCid);
  assertCidsNotDenied([packCid], env);
  if (!store) return failRes(503, 'store-not-configured');

  const body = await readJsonObject(request, helpers);
  if (typeof body.sql !== 'string' || !body.sql.trim()) {
    return failRes(400, 'missing-sql', 'sql must be a non-empty string');
  }
  if (Buffer.byteLength(body.sql, 'utf8') > WORKER_SNAPSHOT_V2_SQL_LIMITS.maxQueryBytes) {
    return failRes(400, 'sql-too-large', `sql exceeds ${WORKER_SNAPSHOT_V2_SQL_LIMITS.maxQueryBytes} bytes`);
  }

  let params: Record<string, unknown> | undefined;
  if (body.params !== undefined) {
    if (!body.params || typeof body.params !== 'object' || Array.isArray(body.params)) {
      return failRes(400, 'invalid-params', 'params must be a JSON object');
    }
    params = body.params as Record<string, unknown>;
  }

  let limit: number | undefined;
  if (body.limit !== undefined) {
    const n = Number(body.limit);
    if (!Number.isInteger(n) || n < 1 || n > WORKER_SNAPSHOT_V2_SQL_LIMITS.maxResultRows) {
      return failRes(400, 'invalid-limit', `limit must be an integer between 1 and ${WORKER_SNAPSHOT_V2_SQL_LIMITS.maxResultRows}`);
    }
    limit = n;
  }

  const byteSizeRange = parseOptionalRange(body.byteSizeRange, 'byteSizeRange');
  const eidRange = parseOptionalRange(body.eidRange, 'eidRange');
  let columns: string[] | undefined;
  if (body.columns !== undefined) {
    if (!Array.isArray(body.columns) || body.columns.some((c) => typeof c !== 'string' || !c)) {
      return failRes(400, 'invalid-columns', 'columns must be an array of non-empty strings');
    }
    columns = body.columns as string[];
  }

  const includeCsrLinkTables = typeof body.includeCsrLinkTables === 'boolean'
    ? body.includeCsrLinkTables
    : /\b(edges|requires|declares_ref|references_authority)\b/i.test(body.sql);

  let rangeReader: B2RangeReader | undefined;
  try {
    rangeReader = await openB2RangeReader(adapterFor(store, packCid, false), env);
    // Validate manifest & READ_DENY_CIDS before materializing SQL tables (subsequent reads hit B2RangeReader cache).
    const preflight = await AsyncPublicSnapshotV2Reader.open(rangeReader, env);
    if (preflight.manifest.encryption.mode !== 'none') {
      throw new RouteHttpError(400, 'encrypted-pack-requires-private-route');
    }

    const sqlHandle = await openSnapshotV2SqlTables(rangeReader, {
      byteSizeRange,
      eidRange,
      columns,
      includeCsrLinkTables,
    });

    const sqlResult = executeSql(sqlHandle, body.sql, {
      basisCid: sqlHandle.basisCid,
      parameters: params,
      ...(limit !== undefined ? { resultRowLimit: limit } : {}),
      hardLimits: WORKER_SNAPSHOT_V2_SQL_LIMITS,
    });

    const telemetry = rangeReader.telemetry();
    return jsonRes(
      200,
      {
        ok: true,
        packCid,
        manifestCid: sqlHandle.basisCid,
        ...sqlResult,
        sqlStats: sqlHandle.readStats(),
        telemetry,
      },
      telemetryHeaders(telemetry),
    );
  } catch (err) {
    return errorToResponse(err, 'read', rangeReader?.telemetry());
  }
}

// ── Top-Level Dispatcher ─────────────────────────────────────────────────────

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
  try {
    const pubPack = ROUTE_PACK.exec(pathname);
    if (pubPack) return await handlePutPack(request, pubPack[1], false, env, deps, store, helpers);

    const privPack = ROUTE_PRIVATE_PACK.exec(pathname);
    if (privPack) return await handlePutPack(request, privPack[1], true, env, deps, store, helpers);

    const manifest = ROUTE_MANIFEST.exec(pathname);
    if (manifest) return await handleManifest(request, manifest[1], env, store);

    const query = ROUTE_QUERY.exec(pathname);
    if (query) return await handlePublicQuery(request, query[1], env, store, helpers);

    const privQuery = ROUTE_PRIVATE_QUERY.exec(pathname);
    if (privQuery) return await handlePrivateQuery(request, privQuery[1], env, store, helpers);

    const sql = ROUTE_SQL.exec(pathname);
    if (sql) return await handleSqlQuery(request, sql[1], env, store, helpers);

    return failRes(404, 'not-found');
  } catch (err) {
    return errorToResponse(err, request.method === 'PUT' ? 'write' : 'read');
  }
}
