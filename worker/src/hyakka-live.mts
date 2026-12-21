// AWAI-4676 live routes for the verified public wikipedia-hyakka pack.
import { executeSql, SqlError } from '../../src/ontology-sql.mts';
import { readDenied } from './read-deny.mts';
import { WORKER_SNAPSHOT_V2_SQL_LIMITS, loadHyakkaPackTables, type HyakkaPackTables, type SnapshotV2Store } from './snapshot-v2.mts';

export const HYAKKA_BASIS_CID = 'bafkreihpuqsvi5gnj76tlgdo5hlo5dntujdufg3mdtqhdcnikbphtyk6yi' as const;
export const HYAKKA_MANIFEST_CID = 'bafyreifq2p7yvw5a2ijiwbll6shhxsupzea7x6vtkp5rvfzyk267cp7uhq' as const;
export const HYAKKA_DOMAIN_ID = 'wikipedia-hyakka' as const;
export const HYAKKA_MAX_LIMIT = 100;
export const HYAKKA_MAX_OFFSET = 10000;
export const HYAKKA_MAX_SQL_BYTES = 8192;
export const HYAKKA_MAX_BODY_BYTES = 32768;

export type HyakkaShardManifest = { shardId: string; packCid: string; manifestCid: string; sites: readonly string[]; licenseSpdxBySite: Readonly<Record<string, string>>; entityCount: number; edgeCount: number; status: 'verified-live' };
export const HYAKKA_SHARD_MANIFESTS: readonly HyakkaShardManifest[] = Object.freeze([Object.freeze({ shardId: 'wave1-hyakka-paired-slice', packCid: HYAKKA_BASIS_CID, manifestCid: HYAKKA_MANIFEST_CID, sites: Object.freeze(['jawiki', 'enwiki', 'wikidata']), licenseSpdxBySite: Object.freeze({ jawiki: 'CC-BY-SA-4.0', enwiki: 'CC-BY-SA-4.0', wikidata: 'CC0-1.0' }), entityCount: 54, edgeCount: 82, status: 'verified-live' as const })]);
export const HYAKKA_OBJECT_TYPES = Object.freeze(['WikipediaArticle', 'WikidataEntity', 'HyakkaClaim'] as const);
export type HyakkaObjectType = (typeof HYAKKA_OBJECT_TYPES)[number];
export const HYAKKA_SITES = Object.freeze(['jawiki', 'enwiki', 'wikidata'] as const);
export type HyakkaSite = (typeof HYAKKA_SITES)[number];
export type HyakkaRow = { objectType: HyakkaObjectType; primaryKey: string; eid: number; qid: string | null; site: HyakkaSite | null; title: string; label: string; name: string; domain: string; relPath: string; licenseSpdx: string; sourceCid: string | null };
export type HyakkaLink = { srcEid: number; relKind: string; dstEid: number; srcPrimaryKey: string | null; dstPrimaryKey: string | null; srcTitle: string | null; dstTitle: string | null };
export type HyakkaPackData = { manifestCid: string; rows: HyakkaRow[]; edges: HyakkaLink[]; facts: Array<Record<string, unknown>>; entityCount: number; edgeCount: number };
type PackRow = Record<string, unknown>;
const QID_RE = /^Q[1-9][0-9]*$/;
const FORBIDDEN_SQL_RE = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX|GRANT|REVOKE|COPY|CALL)\b/i;
const ALLOWED_TABLES = new Set(['entities', 'edges', 'requires', 'wikipediaarticle', 'wikidataentity', 'hyakkaclaim', 'hyakka_claim', 'hyakka_claims']);

export class DenyError extends Error { readonly status: number; readonly code: string; constructor(status: number, code: string) { super(code); this.status = status; this.code = code; } }

export function isHyakkaLiveRoute(pathname: string): boolean { return pathname === '/ontology/v1/domains/wikipedia-hyakka/objects' || pathname === '/ontology/v1/domains/wikipedia-hyakka/sql' || /^\/ontology\/v1\/domains\/wikipedia-hyakka\/objects\/[^/]+\/[^/]+$/.test(pathname); }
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

function assertPackAllowed(env: Record<string, unknown>): void { for (const shard of HYAKKA_SHARD_MANIFESTS) { if (shard.packCid !== HYAKKA_BASIS_CID || shard.manifestCid !== HYAKKA_MANIFEST_CID) throw new DenyError(403, 'hyakka-pack-not-allowlisted'); const deniedPack = readDenied(shard.packCid, env); if (deniedPack) throw new DenyError(deniedPack[0], deniedPack[1]); const deniedManifest = readDenied(shard.manifestCid, env); if (deniedManifest) throw new DenyError(deniedManifest[0], deniedManifest[1]); } }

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

function parseBoundedInt(raw: string | null, fallback: number, min: number, max: number, code: string): number { if (raw === null) return fallback; const n = Number(raw); if (!Number.isInteger(n) || n < min || n > max) throw new DenyError(400, code); return n; }
function jsonRes(status: number, body: unknown): Response { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' } }); }
function failRes(status: number, error: string, detail?: string): Response { return jsonRes(status, { ok: false, error, ...(detail ? { detail } : {}), privatePacksExcluded: true, fullTextBytesHeld: 0 }); }
function rowPublic(row: HyakkaRow) { return { ...row, attribution: attributionForSite(row.site), href: '/objects/wikipedia-hyakka/' + encodeURIComponent(row.objectType) + '/' + encodeURIComponent(row.primaryKey) }; }
function bridgeHints(row: HyakkaRow) { if (row.objectType !== 'WikidataEntity') return []; return [{ domainId: 'corporate', objectType: 'CorporateEntity', relationKind: 'matches-entity', evidenceStatus: 'schema-bridge' }, { domainId: 'medical', objectType: 'MedicalConcept', relationKind: 'matches-entity', evidenceStatus: 'schema-bridge' }, { domainId: 'geospatial', objectType: 'GeoFeature', relationKind: 'matches-entity', evidenceStatus: 'schema-bridge' }]; }
async function loadData(env: Record<string, unknown>, deps: Record<string, unknown>, store: unknown): Promise<HyakkaPackData> { assertPackAllowed(env); if (!store) throw new DenyError(503, 'store-not-configured'); const tables = await loadHyakkaPackTables(store as SnapshotV2Store, env, deps, HYAKKA_BASIS_CID, HYAKKA_MANIFEST_CID); return hyakkaPackDataFromTables(tables); }

export async function handleHyakkaLive(request: Request, url: URL, env: Record<string, unknown>, deps: Record<string, unknown>, store: unknown): Promise<Response | null> {
  const pathname = url.pathname; if (!isHyakkaLiveRoute(pathname)) return null;
  const isSql = pathname === '/ontology/v1/domains/wikipedia-hyakka/sql';
  if (isSql && request.method !== 'POST') return failRes(405, 'method-not-allowed', 'POST only');
  if (!isSql && request.method !== 'GET' && request.method !== 'HEAD') return failRes(405, 'method-not-allowed', 'GET, HEAD only');
  try {
    assertPackAllowed(env); if (!store) throw new DenyError(503, 'store-not-configured');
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

