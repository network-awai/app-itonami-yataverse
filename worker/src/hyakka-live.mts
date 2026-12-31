// AWAI-4676 / AWAI-5024 live routes for the verified public wikipedia-hyakka pack and jawiki shards.
import { executeSql, SqlError } from '../../src/ontology-sql.mts';
import { parseContentRange } from './b2-range.mts';
import { byteRange } from './byte-range.mts';
import {
  HYAKKA_JAWIKI_20261201_B2_PREFIX,
  HYAKKA_JAWIKI_20261201_COUNTS,
  HYAKKA_JAWIKI_20261201_DATASET_ID,
  HYAKKA_JAWIKI_20261201_DUMP_DATE,
  HYAKKA_JAWIKI_20261201_ENTITY_SETS,
  HYAKKA_JAWIKI_20261201_LICENSE,
  HYAKKA_JAWIKI_20261201_MANIFEST_BYTES,
  HYAKKA_JAWIKI_20261201_MANIFEST_SHA256,
  HYAKKA_JAWIKI_20261201_MAX_SHARD_BYTES,
  HYAKKA_JAWIKI_20261201_SET_COUNTS,
  HYAKKA_JAWIKI_20261201_SHARDS,
  HYAKKA_JAWIKI_20261201_SHARDS_SUBPATH,
  HYAKKA_JAWIKI_20261201_SHARD_BY_FILE,
  HYAKKA_JAWIKI_20261201_SHARD_COUNT,
  HYAKKA_JAWIKI_20261201_TOTAL_BYTES,
  type HyakkaJawikiEntitySet,
  type HyakkaJawikiShardEntry,
} from './hyakka-jawiki-shards.generated.mts';
import { readDenied } from './read-deny.mts';
import { WORKER_SNAPSHOT_V2_SQL_LIMITS, loadHyakkaPackTables, type HyakkaPackTables, type SnapshotV2Store } from './snapshot-v2.mts';

export const HYAKKA_BASIS_CID = 'bafkreihpuqsvi5gnj76tlgdo5hlo5dntujdufg3mdtqhdcnikbphtyk6yi' as const;
export const HYAKKA_MANIFEST_CID = 'bafyreifq2p7yvw5a2ijiwbll6shhxsupzea7x6vtkp5rvfzyk267cp7uhq' as const;
export const HYAKKA_DOMAIN_ID = 'wikipedia-hyakka' as const;
export const HYAKKA_MAX_LIMIT = 100;
export const HYAKKA_MAX_OFFSET = 10000;
export const HYAKKA_MAX_SQL_BYTES = 8192;
export const HYAKKA_MAX_BODY_BYTES = 32768;
const HYAKKA_SHARDS_ROUTE = '/ontology/v1/domains/wikipedia-hyakka/shards';
const HYAKKA_SHARDS_PREFIX = HYAKKA_SHARDS_ROUTE + '/';
const DATASET_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SHARD_TRAVERSAL_RE = /[\\/\0]|%2[fFeE]|%5[cC]|%00|\.\./;
const SHARD_CONTROL_RE = /[\x00-\x1f\x7f]/;

export type HyakkaPackShardManifest = {
  shardId: string;
  kind: 'snapshot-v2-pack';
  packCid: string;
  manifestCid: string;
  sites: readonly string[];
  licenseSpdxBySite: Readonly<Record<string, string>>;
  entityCount: number;
  edgeCount: number;
  status: 'verified-live';
};

export type HyakkaB2ShardManifest = {
  shardId: string;
  kind: 'b2-ndjson-gz-shards';
  dumpDate: string;
  b2Prefix: string;
  shardCount: number;
  totalShardBytesCompressed: number;
  maxShardBytesCompressed: number;
  manifestSha256: string;
  manifestBytes: number;
  sites: readonly string[];
  licenseSpdx: 'CC-BY-SA-4.0';
  licenseSpdxBySite: Readonly<Record<string, string>>;
  attribution: string;
  counts: typeof HYAKKA_JAWIKI_20261201_COUNTS;
  sets: typeof HYAKKA_JAWIKI_20261201_SET_COUNTS;
  entityCount: number;
  edgeCount: number;
  b2BackedOnly: true;
  r2Used: false;
  payloadRetentionMode: 'commercial-ok-body';
  status: 'verified-live';
};

export type HyakkaShardManifest = HyakkaPackShardManifest | HyakkaB2ShardManifest;

export const HYAKKA_SHARD_MANIFESTS: readonly HyakkaShardManifest[] = Object.freeze([
  Object.freeze({
    shardId: 'wave1-hyakka-paired-slice',
    kind: 'snapshot-v2-pack' as const,
    packCid: HYAKKA_BASIS_CID,
    manifestCid: HYAKKA_MANIFEST_CID,
    sites: Object.freeze(['jawiki', 'enwiki', 'wikidata']),
    licenseSpdxBySite: Object.freeze({ jawiki: 'CC-BY-SA-4.0', enwiki: 'CC-BY-SA-4.0', wikidata: 'CC0-1.0' }),
    entityCount: 54,
    edgeCount: 82,
    status: 'verified-live' as const,
  }),
  Object.freeze({
    shardId: HYAKKA_JAWIKI_20261201_DATASET_ID,
    kind: 'b2-ndjson-gz-shards' as const,
    dumpDate: HYAKKA_JAWIKI_20261201_DUMP_DATE,
    b2Prefix: HYAKKA_JAWIKI_20261201_B2_PREFIX,
    shardCount: HYAKKA_JAWIKI_20261201_SHARD_COUNT,
    totalShardBytesCompressed: HYAKKA_JAWIKI_20261201_TOTAL_BYTES,
    maxShardBytesCompressed: HYAKKA_JAWIKI_20261201_MAX_SHARD_BYTES,
    manifestSha256: HYAKKA_JAWIKI_20261201_MANIFEST_SHA256,
    manifestBytes: HYAKKA_JAWIKI_20261201_MANIFEST_BYTES,
    sites: Object.freeze(['jawiki', 'wikidata']),
    licenseSpdx: 'CC-BY-SA-4.0' as const,
    licenseSpdxBySite: Object.freeze({ jawiki: 'CC-BY-SA-4.0', wikidata: 'CC0-1.0' }),
    attribution: HYAKKA_JAWIKI_20261201_LICENSE.attribution,
    counts: HYAKKA_JAWIKI_20261201_COUNTS,
    sets: HYAKKA_JAWIKI_20261201_SET_COUNTS,
    entityCount: HYAKKA_JAWIKI_20261201_COUNTS.mainspaceArticles,
    edgeCount: HYAKKA_JAWIKI_20261201_COUNTS.pagelinksResolvedMainspace,
    b2BackedOnly: true as const,
    r2Used: false as const,
    payloadRetentionMode: 'commercial-ok-body' as const,
    status: 'verified-live' as const,
  }),
]);
export const HYAKKA_OBJECT_TYPES = Object.freeze(['WikipediaArticle', 'WikidataEntity', 'HyakkaClaim'] as const);
export type HyakkaObjectType = (typeof HYAKKA_OBJECT_TYPES)[number];
export const HYAKKA_SITES = Object.freeze(['jawiki', 'enwiki', 'wikidata'] as const);
export type HyakkaSite = (typeof HYAKKA_SITES)[number];
export type HyakkaRow = { objectType: HyakkaObjectType; primaryKey: string; eid: number; qid: string | null; site: HyakkaSite | null; title: string; label: string; name: string; domain: string; relPath: string; licenseSpdx: string; sourceCid: string | null };
export type HyakkaLink = { srcEid: number; relKind: string; dstEid: number; srcPrimaryKey: string | null; dstPrimaryKey: string | null; srcTitle: string | null; dstTitle: string | null };
export type HyakkaPackData = { manifestCid: string; rows: HyakkaRow[]; edges: HyakkaLink[]; facts: Array<Record<string, unknown>>; entityCount: number; edgeCount: number };
type HyakkaShardStore = { headHyakkaShard: (key: string) => Promise<Response>; getHyakkaShard: (key: string, range?: string) => Promise<Response> };
type PackRow = Record<string, unknown>;
const QID_RE = /^Q[1-9][0-9]*$/;
const FORBIDDEN_SQL_RE = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX|GRANT|REVOKE|COPY|CALL)\b/i;
const ALLOWED_TABLES = new Set(['entities', 'edges', 'requires', 'wikipediaarticle', 'wikidataentity', 'hyakkaclaim', 'hyakka_claim', 'hyakka_claims']);

export class DenyError extends Error { readonly status: number; readonly code: string; constructor(status: number, code: string) { super(code); this.status = status; this.code = code; } }

export function isHyakkaLiveRoute(pathname: string): boolean {
  return pathname === '/ontology/v1/domains/wikipedia-hyakka/objects'
    || pathname === '/ontology/v1/domains/wikipedia-hyakka/sql'
    || pathname === HYAKKA_SHARDS_ROUTE
    || pathname.startsWith(HYAKKA_SHARDS_PREFIX)
    || /^\/ontology\/v1\/domains\/wikipedia-hyakka\/objects\/[^/]+\/[^/]+$/.test(pathname);
}
export function licenseSpdxForSite(site: string | null): string { if (site === 'wikidata') return 'CC0-1.0'; return 'CC-BY-SA-4.0'; }
export function attributionForSite(site: string | null): string { if (site === 'wikidata') return 'Wikidata contributors, CC0-1.0'; if (site === 'jawiki') return 'Japanese Wikipedia contributors, CC BY-SA 4.0'; if (site === 'enwiki') return 'English Wikipedia contributors, CC BY-SA 4.0'; return 'Wikipedia and Wikidata contributors under CC BY-SA 4.0 and CC0-1.0'; }
function textValue(value: unknown): string { return typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value); }
function numberValue(value: unknown): number { if (typeof value === 'bigint') return Number(value); const n = Number(value); return Number.isFinite(n) ? n : 0; }
function siteFromRow(row: PackRow): HyakkaSite | null { const domain = textValue(row.domain); if (domain === 'jawiki' || domain === 'enwiki' || domain === 'wikidata') return domain; if (domain.startsWith('jawiki')) return 'jawiki'; if (domain.startsWith('enwiki')) return 'enwiki'; if (domain.startsWith('wikidata')) return 'wikidata'; return null; }

export function mapHyakkaPackRow(row: PackRow): HyakkaRow | null {
  const cls = textValue(row.class); if (cls === ':kiban-net/ShardRoot' || cls === ':kiban-net/GroupAnchor') return null;
  const relPath = textValue(row.rel_path); const site = siteFromRow(row); const match = /(Q[1-9][0-9]*)/.exec(relPath); const qid = match ? match[1]! : null;
  const name = textValue(row.name); const objectType: HyakkaObjectType = relPath.startsWith('article/') ? 'WikipediaArticle' : 'WikidataEntity';
  const sourceCid = textValue(row.source_cid);
  return { objectType, primaryKey: qid ?? textValue(row.eid), eid: numberValue(row.eid), qid, site, title: name, label: name, name, domain: textValue(row.domain), relPath, licenseSpdx: licenseSpdxForSite(site), sourceCid: sourceCid || null };
}

export function hyakkaPackDataFromTables(tables: HyakkaPackTables): HyakkaPackData {
  if (tables.manifestCid !== HYAKKA_MANIFEST_CID) throw new DenyError(502, 'hyakka-manifest-mismatch');
  if (tables.encryptionMode !== 'none') throw new DenyError(403, 'hyakka-private-pack-refused');
  const rows: HyakkaRow[] = []; for (const row of tables.entities) { const mapped = mapHyakkaPackRow(row); if (mapped) rows.push(mapped); }
  const byEid = new Map(rows.map((r) => [r.eid, r]));
  const edges = tables.edges.map((edge) => { const srcEid = numberValue(edge.src_eid); const dstEid = numberValue(edge.dst_eid); const src = byEid.get(srcEid); const dst = byEid.get(dstEid); return { srcEid, relKind: textValue(edge.rel_kind), dstEid, srcPrimaryKey: src ? src.primaryKey : null, dstPrimaryKey: dst ? dst.primaryKey : null, srcTitle: src ? src.title : null, dstTitle: dst ? dst.title : null }; });
  return { manifestCid: tables.manifestCid, rows, edges, facts: edges.map((e) => ({ ...e, subject: e.srcPrimaryKey, predicate: e.relKind, object: e.dstPrimaryKey })), entityCount: tables.entities.length, edgeCount: tables.edges.length };
}

function assertPackAllowed(env: Record<string, unknown>): void {
  for (const shard of HYAKKA_SHARD_MANIFESTS) {
    if (shard.kind === 'snapshot-v2-pack') {
      if (shard.packCid !== HYAKKA_BASIS_CID || shard.manifestCid !== HYAKKA_MANIFEST_CID) throw new DenyError(403, 'hyakka-pack-not-allowlisted');
      const deniedPack = readDenied(shard.packCid, env); if (deniedPack) throw new DenyError(deniedPack[0], deniedPack[1]);
      const deniedManifest = readDenied(shard.manifestCid, env); if (deniedManifest) throw new DenyError(deniedManifest[0], deniedManifest[1]);
    } else if (shard.kind === 'b2-ndjson-gz-shards') {
      if (
        shard.shardId !== HYAKKA_JAWIKI_20261201_DATASET_ID
        || shard.manifestSha256 !== HYAKKA_JAWIKI_20261201_MANIFEST_SHA256
        || shard.b2Prefix !== HYAKKA_JAWIKI_20261201_B2_PREFIX
        || shard.shardCount !== HYAKKA_JAWIKI_20261201_SHARD_COUNT
      ) {
        throw new DenyError(403, 'hyakka-pack-not-allowlisted');
      }
    } else {
      throw new DenyError(403, 'hyakka-pack-not-allowlisted');
    }
  }
}

export function validateHyakkaSql(sql: unknown): string {
  if (typeof sql !== 'string' || !sql.trim()) throw new DenyError(400, 'sql-required');
  if (Buffer.byteLength(sql, 'utf8') > HYAKKA_MAX_SQL_BYTES) throw new DenyError(400, 'sql-too-large');
  const trimmed = sql.trim().replace(/;+\s*$/, '');
  if (trimmed.includes(';')) throw new DenyError(400, 'sql-single-statement-only');
  if (FORBIDDEN_SQL_RE.test(trimmed)) throw new DenyError(400, 'sql-write-refused');
  if (!/^(SELECT|WITH)\b/i.test(trimmed)) throw new DenyError(400, 'sql-select-only');
  const tableRefs = [...trimmed.matchAll(/\b(?:FROM|JOIN)\s+([A-Za-z_][A-Za-z0-9_]*)/gi)].map((m) => m[1]!.toLowerCase());
  for (const table of tableRefs) if (!ALLOWED_TABLES.has(table)) throw new DenyError(400, 'sql-table-not-allowlisted');
  return trimmed;
}

export function filterHyakkaRows(rows: readonly HyakkaRow[], filters: { type?: string | null; site?: string | null; qid?: string | null; q?: string | null }): HyakkaRow[] {
  const type = filters.type && filters.type !== 'all' ? filters.type : null; const site = filters.site || null; const qid = filters.qid || null; const q = filters.q ? filters.q.toLowerCase() : null;
  if (type !== null && !(HYAKKA_OBJECT_TYPES as readonly string[]).includes(type)) throw new DenyError(400, 'invalid-object-type');
  if (site !== null && !(HYAKKA_SITES as readonly string[]).includes(site)) throw new DenyError(400, 'invalid-site');
  if (qid !== null && !QID_RE.test(qid)) throw new DenyError(400, 'invalid-qid');
  if (filters.q !== null && filters.q !== undefined && filters.q.length > 120) throw new DenyError(400, 'query-too-long');
  return rows.filter((row) => { if (type && row.objectType !== type) return false; if (site && row.site !== site) return false; if (qid && row.qid !== qid) return false; if (q && !(row.title + ' ' + row.primaryKey + ' ' + row.relPath + ' ' + row.domain).toLowerCase().includes(q)) return false; return true; });
}

function parseBoundedInt(raw: string | null, fallback: number, min: number, max: number, code: string): number { if (raw === null) return fallback; if (!/^\d+$/.test(raw)) throw new DenyError(400, code); const n = Number(raw); if (!Number.isInteger(n) || n < min || n > max) throw new DenyError(400, code); return n; }
function jsonRes(status: number, body: unknown, extraHeaders?: Record<string, string>): Response { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300', ...(extraHeaders ?? {}) } }); }
function failRes(status: number, error: string, detail?: string): Response { return jsonRes(status, { ok: false, error, ...(detail ? { detail } : {}), privatePacksExcluded: true, fullTextBytesHeld: 0 }); }
function rowPublic(row: HyakkaRow) { return { ...row, attribution: attributionForSite(row.site), href: '/objects/wikipedia-hyakka/' + encodeURIComponent(row.objectType) + '/' + encodeURIComponent(row.primaryKey) }; }
function bridgeHints(row: HyakkaRow) { if (row.objectType !== 'WikidataEntity') return []; return [{ domainId: 'corporate', objectType: 'CorporateEntity', relationKind: 'matches-entity', evidenceStatus: 'schema-bridge' }, { domainId: 'medical', objectType: 'MedicalConcept', relationKind: 'matches-entity', evidenceStatus: 'schema-bridge' }, { domainId: 'geospatial', objectType: 'GeoFeature', relationKind: 'matches-entity', evidenceStatus: 'schema-bridge' }]; }
async function loadData(env: Record<string, unknown>, deps: Record<string, unknown>, store: unknown): Promise<HyakkaPackData> { assertPackAllowed(env); if (!store) throw new DenyError(503, 'store-not-configured'); const tables = await loadHyakkaPackTables(store as SnapshotV2Store, env, deps, HYAKKA_BASIS_CID, HYAKKA_MANIFEST_CID); return hyakkaPackDataFromTables(tables); }

function shardListHeaders(): Record<string, string> {
  return {
    'x-hyakka-license-spdx': HYAKKA_JAWIKI_20261201_LICENSE.licenseSpdx,
    'x-hyakka-license': HYAKKA_JAWIKI_20261201_LICENSE.license,
    'x-hyakka-license-url': HYAKKA_JAWIKI_20261201_LICENSE.licenseUrl,
    'x-hyakka-attribution': HYAKKA_JAWIKI_20261201_LICENSE.attribution,
    'x-hyakka-attribution-url': HYAKKA_JAWIKI_20261201_LICENSE.attributionUrl,
  };
}

function shardResponseHeaders(entry: HyakkaJawikiShardEntry): Record<string, string> {
  const isQid = entry.entity === 'wikipedia_qid';
  return {
    'content-type': 'application/gzip',
    'accept-ranges': 'bytes',
    etag: '"' + entry.sha256 + '"',
    'cache-control': 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
    'content-disposition': 'attachment; filename="' + entry.file + '"',
    'x-yataverse-sha256': entry.sha256,
    'x-yataverse-dataset-id': HYAKKA_JAWIKI_20261201_DATASET_ID,
    'x-yataverse-shard-entity': entry.entity,
    'x-yataverse-shard-rows': String(entry.rows),
    'x-yataverse-b2-backed-only': 'true',
    'x-yataverse-r2-used': 'false',
    'x-hyakka-license-spdx': isQid ? HYAKKA_JAWIKI_20261201_LICENSE.wikidataQidsLicenseSpdx : HYAKKA_JAWIKI_20261201_LICENSE.licenseSpdx,
    'x-hyakka-license': isQid ? HYAKKA_JAWIKI_20261201_LICENSE.wikidataQidsLicenseSpdx : HYAKKA_JAWIKI_20261201_LICENSE.license,
    'x-hyakka-license-url': isQid ? HYAKKA_JAWIKI_20261201_LICENSE.wikidataQidsLicenseUrl : HYAKKA_JAWIKI_20261201_LICENSE.licenseUrl,
    'x-hyakka-attribution': HYAKKA_JAWIKI_20261201_LICENSE.attribution,
    'x-hyakka-attribution-url': HYAKKA_JAWIKI_20261201_LICENSE.attributionUrl,
  };
}

function handleHyakkaShardList(request: Request, url: URL): Response {
  const dataset = url.searchParams.get('dataset');
  if (dataset !== null) {
    if (!DATASET_SLUG_RE.test(dataset)) return failRes(400, 'invalid-dataset');
    if (dataset !== HYAKKA_JAWIKI_20261201_DATASET_ID) return failRes(404, 'unknown-dataset', dataset);
  }
  const entityRaw = url.searchParams.get('entity');
  let entity: HyakkaJawikiEntitySet | null = null;
  if (entityRaw !== null && entityRaw !== 'all') {
    if (!(HYAKKA_JAWIKI_20261201_ENTITY_SETS as readonly string[]).includes(entityRaw)) {
      return failRes(400, 'invalid-entity', entityRaw);
    }
    entity = entityRaw as HyakkaJawikiEntitySet;
  }
  const limit = parseBoundedInt(url.searchParams.get('limit'), 50, 1, HYAKKA_JAWIKI_20261201_SHARD_COUNT, 'invalid-limit');
  const offset = parseBoundedInt(url.searchParams.get('offset'), 0, 0, HYAKKA_MAX_OFFSET, 'invalid-offset');
  const headers = shardListHeaders();
  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300', ...headers } });
  }
  const filtered = entity ? HYAKKA_JAWIKI_20261201_SHARDS.filter((s) => s.entity === entity) : HYAKKA_JAWIKI_20261201_SHARDS;
  const page = filtered.slice(offset, offset + limit).map((s) => ({
    file: s.file,
    entity: s.entity,
    rows: s.rows,
    bytesCompressed: s.bytesCompressed,
    sha256: s.sha256,
    datasetId: HYAKKA_JAWIKI_20261201_DATASET_ID,
    contentType: 'application/gzip',
    licenseSpdx: s.entity === 'wikipedia_qid' ? HYAKKA_JAWIKI_20261201_LICENSE.wikidataQidsLicenseSpdx : HYAKKA_JAWIKI_20261201_LICENSE.licenseSpdx,
    href: HYAKKA_SHARDS_PREFIX + s.file,
  }));
  return jsonRes(200, {
    ok: true,
    schema: 'yataverse.ontology.hyakka-shards/v1',
    domainId: HYAKKA_DOMAIN_ID,
    datasetId: HYAKKA_JAWIKI_20261201_DATASET_ID,
    dumpDate: HYAKKA_JAWIKI_20261201_DUMP_DATE,
    manifestSha256: HYAKKA_JAWIKI_20261201_MANIFEST_SHA256,
    manifestBytes: HYAKKA_JAWIKI_20261201_MANIFEST_BYTES,
    shardCount: HYAKKA_JAWIKI_20261201_SHARD_COUNT,
    totalShardBytesCompressed: HYAKKA_JAWIKI_20261201_TOTAL_BYTES,
    maxShardBytesCompressed: HYAKKA_JAWIKI_20261201_MAX_SHARD_BYTES,
    counts: HYAKKA_JAWIKI_20261201_COUNTS,
    sets: HYAKKA_JAWIKI_20261201_SET_COUNTS,
    datasets: HYAKKA_SHARD_MANIFESTS,
    licenseSpdx: HYAKKA_JAWIKI_20261201_LICENSE.licenseSpdx,
    license: HYAKKA_JAWIKI_20261201_LICENSE.license,
    licenseUrl: HYAKKA_JAWIKI_20261201_LICENSE.licenseUrl,
    wikidataQidsLicenseSpdx: HYAKKA_JAWIKI_20261201_LICENSE.wikidataQidsLicenseSpdx,
    wikidataQidsLicenseUrl: HYAKKA_JAWIKI_20261201_LICENSE.wikidataQidsLicenseUrl,
    attribution: HYAKKA_JAWIKI_20261201_LICENSE.attribution,
    attributionUrl: HYAKKA_JAWIKI_20261201_LICENSE.attributionUrl,
    b2BackedOnly: true,
    r2Used: false,
    payloadRetentionMode: 'commercial-ok-body',
    privatePacksExcluded: true,
    proposalOnly: true,
    grantsAuthority: false,
    filter: { entity },
    total: filtered.length,
    limit,
    offset,
    shards: page,
  }, headers);
}

async function handleHyakkaShardFile(request: Request, pathname: string, store: unknown): Promise<Response> {
  const rawTail = pathname.slice(HYAKKA_SHARDS_PREFIX.length);
  if (!rawTail || SHARD_TRAVERSAL_RE.test(rawTail)) {
    return failRes(400, 'invalid-shard-filename');
  }
  let file: string;
  try { file = decodeURIComponent(rawTail); } catch { return failRes(400, 'invalid-shard-filename'); }
  if (!file || file.includes('/') || file.includes('\\') || file.includes('..') || SHARD_CONTROL_RE.test(file)) {
    return failRes(400, 'invalid-shard-filename');
  }
  const entry = HYAKKA_JAWIKI_20261201_SHARD_BY_FILE.get(file);
  if (!entry) return failRes(404, 'unknown-shard', file);
  const shardStore = store as Partial<HyakkaShardStore> | null;
  if (!shardStore || typeof shardStore.getHyakkaShard !== 'function' || typeof shardStore.headHyakkaShard !== 'function') {
    throw new DenyError(503, 'store-not-configured');
  }
  const b2Key = HYAKKA_JAWIKI_20261201_SHARDS_SUBPATH + entry.file;
  const headers = shardResponseHeaders(entry);

  if (request.method === 'HEAD') {
    const upstream = await shardStore.headHyakkaShard(b2Key);
    await upstream.body?.cancel?.().catch(() => {});
    if (upstream.status === 404) return failRes(404, 'shard-not-found');
    if (upstream.status !== 200) return failRes(502, 'hyakka-shard-head-failed');
    const upstreamLen = upstream.headers.get('content-length');
    if (upstreamLen !== null && upstreamLen.trim() !== String(entry.bytesCompressed)) {
      return failRes(502, 'hyakka-shard-size-mismatch');
    }
    return new Response(null, { status: 200, headers: { ...headers, 'content-length': String(entry.bytesCompressed) } });
  }

  const ifRange = request.headers.get('if-range');
  const range = ifRange !== null && ifRange.trim() !== '"' + entry.sha256 + '"'
    ? null
    : byteRange(request.headers.get('range'), entry.bytesCompressed);
  if (range && 'unsatisfiable' in range) {
    return new Response(null, { status: 416, headers: { ...headers, 'content-length': '0', 'content-range': 'bytes */' + entry.bytesCompressed } });
  }
  if (range) {
    const upstream = await shardStore.getHyakkaShard(b2Key, 'bytes=' + range.start + '-' + range.end);
    if (upstream.status === 404) { await upstream.body?.cancel?.().catch(() => {}); return failRes(404, 'shard-not-found'); }
    if (upstream.status !== 206) { await upstream.body?.cancel?.().catch(() => {}); return failRes(502, 'hyakka-shard-range-failed'); }
    const cr = parseContentRange(upstream.headers.get('content-range'));
    if (!cr || cr.start !== range.start || cr.end !== range.end || cr.total !== entry.bytesCompressed) {
      await upstream.body?.cancel?.().catch(() => {});
      return failRes(502, 'hyakka-shard-range-mismatch');
    }
    return new Response(upstream.body, {
      status: 206,
      headers: {
        ...headers,
        'content-length': String(range.end - range.start + 1),
        'content-range': 'bytes ' + range.start + '-' + range.end + '/' + entry.bytesCompressed,
      },
    });
  }

  const upstream = await shardStore.getHyakkaShard(b2Key);
  if (upstream.status === 404) { await upstream.body?.cancel?.().catch(() => {}); return failRes(404, 'shard-not-found'); }
  if (upstream.status !== 200) { await upstream.body?.cancel?.().catch(() => {}); return failRes(502, 'hyakka-shard-read-failed'); }
  return new Response(upstream.body, {
    status: 200,
    headers: { ...headers, 'content-length': String(entry.bytesCompressed) },
  });
}

export async function handleHyakkaLive(request: Request, url: URL, env: Record<string, unknown>, deps: Record<string, unknown>, store: unknown): Promise<Response | null> {
  const pathname = url.pathname; if (!isHyakkaLiveRoute(pathname)) return null;
  const isSql = pathname === '/ontology/v1/domains/wikipedia-hyakka/sql';
  const isShardList = pathname === HYAKKA_SHARDS_ROUTE;
  const isShardFile = pathname.startsWith(HYAKKA_SHARDS_PREFIX);
  if (isSql && request.method !== 'POST') return failRes(405, 'method-not-allowed', 'POST only');
  if (!isSql && request.method !== 'GET' && request.method !== 'HEAD') return failRes(405, 'method-not-allowed', 'GET, HEAD only');
  try {
    assertPackAllowed(env);
    if (isShardList) return handleHyakkaShardList(request, url);
    if (isShardFile) return await handleHyakkaShardFile(request, pathname, store);
    if (!store) throw new DenyError(503, 'store-not-configured');
    const listLimit = !isSql && !/^\/ontology\/v1\/domains\/wikipedia-hyakka\/objects\/[^/]+\/[^/]+$/.test(pathname) ? parseBoundedInt(url.searchParams.get('limit'), 20, 1, HYAKKA_MAX_LIMIT, 'invalid-limit') : 20;
    const listOffset = !isSql && !/^\/ontology\/v1\/domains\/wikipedia-hyakka\/objects\/[^/]+\/[^/]+$/.test(pathname) ? parseBoundedInt(url.searchParams.get('offset'), 0, 0, HYAKKA_MAX_OFFSET, 'invalid-offset') : 0;
    if (!isSql) filterHyakkaRows([], { type: url.searchParams.get('type'), site: url.searchParams.get('site'), qid: url.searchParams.get('qid'), q: url.searchParams.get('q') });
    if (isSql) {
      const rawBody = await request.text(); if (Buffer.byteLength(rawBody, 'utf8') > HYAKKA_MAX_BODY_BYTES) return failRes(413, 'body-too-large');
      let body: unknown; try { body = JSON.parse(rawBody); } catch { return failRes(400, 'body-not-json'); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return failRes(400, 'invalid-request-body');
      const record = body as Record<string, unknown>; for (const key of Object.keys(record)) if (key !== 'sql' && key !== 'params' && key !== 'limit') return failRes(400, 'unknown-field', key);
      const sql = validateHyakkaSql(record.sql); const params = record.params === undefined ? {} : record.params; if (!params || typeof params !== 'object' || Array.isArray(params)) return failRes(400, 'invalid-params');
      const limit = record.limit === undefined ? 100 : Number(record.limit); if (!Number.isInteger(limit) || limit < 1 || limit > HYAKKA_MAX_LIMIT) return failRes(400, 'invalid-limit', 'limit must be between 1 and 100');
      const tables = await loadHyakkaPackTables(store as SnapshotV2Store, env, deps, HYAKKA_BASIS_CID, HYAKKA_MANIFEST_CID, sql);
      const started = Date.now(); const result = executeSql({ basisCid: tables.manifestCid, tables: tables.sqlTables, branches: [] }, sql, { basisCid: tables.manifestCid, parameters: params, resultRowLimit: limit, hardLimits: WORKER_SNAPSHOT_V2_SQL_LIMITS });
      return jsonRes(200, { ok: true, domainId: HYAKKA_DOMAIN_ID, basisCid: HYAKKA_BASIS_CID, manifestCid: tables.manifestCid, packCid: HYAKKA_BASIS_CID, query: sql, columns: result.columns, rows: result.rows, rowCount: result.rowCount, licenseSpdx: 'CC0-1.0 / CC-BY-SA-4.0', licenseNotice: 'Wikidata rows are CC0-1.0. Wikipedia article rows are CC BY-SA 4.0. fullTextBytesHeld=0.', attribution: 'Wikipedia and Wikidata contributors', proposalOnly: true, grantsAuthority: false, privatePacksExcluded: true, fullTextBytesHeld: 0, readOnly: true, elapsedMs: Date.now() - started });
    }
    const data = await loadData(env, deps, store);
    const detailMatch = /^\/ontology\/v1\/domains\/wikipedia-hyakka\/objects\/([^/]+)\/([^/]+)$/.exec(pathname);
    if (detailMatch) {
      let type = detailMatch[1]!; let pk = detailMatch[2]!; try { type = decodeURIComponent(type); pk = decodeURIComponent(pk); } catch { return failRes(400, 'invalid-object-segment'); }
      if (!(HYAKKA_OBJECT_TYPES as readonly string[]).includes(type)) return failRes(400, 'invalid-object-type');
      const matched = data.rows.filter((r) => r.objectType === type && (r.primaryKey === pk || r.qid === pk)); if (matched.length === 0) return failRes(404, 'unknown-object', 'no verified wikipedia-hyakka row for ' + type + '/' + pk);
      const row = matched[0]!; const outboundLinks = data.edges.filter((e) => e.srcEid === row.eid); const inboundLinks = data.edges.filter((e) => e.dstEid === row.eid); const sameQid = data.rows.filter((r) => r.qid === row.qid && r.eid !== row.eid);
      return jsonRes(200, { ok: true, domainId: HYAKKA_DOMAIN_ID, basisCid: HYAKKA_BASIS_CID, manifestCid: data.manifestCid, licenseSpdx: row.licenseSpdx, attribution: attributionForSite(row.site), proposalOnly: true, grantsAuthority: false, privatePacksExcluded: true, fullTextBytesHeld: 0, object: rowPublic(row), outboundLinks, backlinks: inboundLinks, inboundLinks, sameQid: sameQid.map(rowPublic), crossDomainBridgeHints: bridgeHints(row) });
    }
    const limit = listLimit; const offset = listOffset;
    const filtered = filterHyakkaRows(data.rows, { type: url.searchParams.get('type'), site: url.searchParams.get('site'), qid: url.searchParams.get('qid'), q: url.searchParams.get('q') });
    const page = filtered.slice(offset, offset + limit); const pagePublic = page.map(rowPublic);
    return jsonRes(200, { ok: true, domainId: HYAKKA_DOMAIN_ID, basisCid: HYAKKA_BASIS_CID, manifestCid: data.manifestCid, licenseSpdx: 'CC0-1.0 / CC-BY-SA-4.0', licenseNotice: 'Per-row licenseSpdx applies. Wikidata is CC0-1.0 and Wikipedia articles are CC BY-SA 4.0.', attribution: 'Wikipedia and Wikidata contributors', proposalOnly: true, grantsAuthority: false, privatePacksExcluded: true, fullTextBytesHeld: 0, total: filtered.length, entityCount: data.entityCount, edgeCount: data.edgeCount, limit, offset, rows: pagePublic, objects: pagePublic });
  } catch (err) {
    if (err instanceof DenyError) return failRes(err.status, err.code);
    if (err instanceof SqlError) return failRes(400, err.code, err.detail ?? err.message);
    if (err && typeof err === 'object' && 'status' in err && 'code' in err) { const e = err as { status: number; code: string; detail?: string }; return failRes(Number(e.status) || 502, String(e.code), e.detail); }
    return failRes(502, 'hyakka-pack-read-failed', err instanceof Error ? err.message : String(err));
  }
}

export function hyakkaWikiSearchHits(data: HyakkaPackData, query: string, limit: number): Array<{ domainId: string; objectType: string; primaryKey: string; title: string; kind: 'object'; href: string }> { const filtered = filterHyakkaRows(data.rows, { q: query }); return filtered.slice(0, limit).map((row) => ({ domainId: HYAKKA_DOMAIN_ID, objectType: row.objectType, primaryKey: row.primaryKey, title: row.title, kind: 'object' as const, href: '/objects/wikipedia-hyakka/' + encodeURIComponent(row.objectType) + '/' + encodeURIComponent(row.primaryKey) })); }
export async function loadHyakkaDataForWiki(env: Record<string, unknown>, deps: Record<string, unknown>, store: unknown): Promise<HyakkaPackData | null> { try { return await loadData(env, deps, store); } catch { return null; } }

