// AWAI-4650: read-only public domain catalog + Wikipedia-style Object Wiki routes.
// AWAI-5028: per-row live snapshot resolution and search for jinbutsu-chishiki & intellectual-lineage.
// Minimal dispatch hook imported by worker/src/ontology.mts. JSON API under
// /ontology/v1/{catalog,domains,wiki/*}; React shell at /wiki and /objects/*
// with a zero-JS ?format=html fallback for crawlers and curl.
import { DOMAIN_CATALOG, CROSS_DOMAIN_BRIDGES, domainCatalogSummary, getDomainEntry, isValidDomainSlug, wikiDesignDecision } from '../../ontology/catalog/domain-catalog.mts';
import {
  SEGMENT_RE,
  WIKI_SEARCH_MAX_LIMIT,
  resolveWikiObject,
  searchWikiObjects,
  type WikiObjectCard,
  type WikiResolveResult,
  type WikiSearchHit,
} from '../../ontology/wiki/object-wiki.mts';
import {
  isLiveKotobaWikiDomain,
  resolveKotobaDomainWikiObject,
  searchKotobaDomainWiki,
  type KotobaWikiSnapshots,
  type LiveKotobaWikiDomainId,
  type SnapshotTablesLike,
} from '../../ontology/wiki/kotoba-domain-wiki.mts';
import { hyakkaWikiSearchHits, loadHyakkaDataForWiki, type HyakkaPackData } from './hyakka-live.mts';
import { DENY_HEADERS, DENY_INVALID_ERROR } from './read-deny.mts';
import { WIKI_CSS, WIKI_HTML, WIKI_JS } from '../../web/generated/wiki-assets.generated.mts';

export const WIKI_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://yataverse.com;";
export const WIKI_HTML_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;";

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;

export type CatalogWikiContext = {
  env?: Record<string, unknown>;
  deps?: Record<string, unknown>;
  store?: unknown;
  data?: HyakkaPackData | null;
  loadOntologySnapshot?: (cid: string) => Promise<{ tables?: SnapshotTablesLike } | null>;
  kotobaSnapshots?: KotobaWikiSnapshots;
};

function jsonRes(status: number, body: unknown, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=300', ...(extraHeaders ?? {}) } });
}
function failRes(status: number, error: string, detail?: string, extraHeaders?: Record<string, string>): Response {
  return jsonRes(status, { ok: false, error, ...(detail ? { detail } : {}) }, extraHeaders);
}
function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function safeExternalUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return raw;
    return null;
  } catch {
    return null;
  }
}

function isFailClosedDenyError(err: unknown): { status: number; code: string; headers: Record<string, string> } | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { status?: unknown; code?: unknown; headers?: unknown };
  const status = Number(e.status);
  const code = typeof e.code === 'string' ? e.code : '';
  if (status === 451 || (status === 503 && code === DENY_INVALID_ERROR)) {
    return {
      status,
      code: code || (status === 451 ? 'unavailable-for-legal-reasons' : DENY_INVALID_ERROR),
      headers: e.headers && typeof e.headers === 'object' ? { ...DENY_HEADERS, ...(e.headers as Record<string, string>) } : { ...DENY_HEADERS },
    };
  }
  return null;
}

function basisCidForKotobaDomain(domain: LiveKotobaWikiDomainId, context?: CatalogWikiContext): string | null {
  const overrides = context?.deps?.wikiDomainBasisCids;
  if (overrides && typeof overrides === 'object' && !Array.isArray(overrides)) {
    const candidate = (overrides as Record<string, unknown>)[domain];
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return getDomainEntry(domain)?.basisCid ?? null;
}

async function loadKotobaSnapshot(
  domain: LiveKotobaWikiDomainId,
  context?: CatalogWikiContext,
  isSibling = false,
): Promise<{ tables: SnapshotTablesLike | null; basisCid: string | null }> {
  const basisCid = basisCidForKotobaDomain(domain, context);
  const injected = context?.kotobaSnapshots?.[domain === 'jinbutsu-chishiki' ? 'jinbutsu' : 'lineage'];
  if (injected) return { tables: injected, basisCid };
  if (!basisCid || !context?.loadOntologySnapshot) return { tables: null, basisCid };
  try {
    const snap = await context.loadOntologySnapshot(basisCid);
    return { tables: snap?.tables ?? null, basisCid };
  } catch (err) {
    const deny = isFailClosedDenyError(err);
    if (deny) {
      if (!isSibling) throw err;
      return { tables: null, basisCid };
    }
    return { tables: null, basisCid };
  }
}

export function isCatalogWikiRoute(pathname: string): boolean {
  return pathname === '/wiki'
    || pathname === '/wiki/'
    || pathname.startsWith('/wiki/')
    || pathname === '/wiki/app.js'
    || pathname === '/wiki/app.css'
    || pathname.startsWith('/objects/')
    || pathname === '/ontology/v1/catalog'
    || pathname.startsWith('/ontology/v1/domains/')
    || pathname.startsWith('/ontology/v1/wiki/');
}

function catalogBody(): unknown {
  return {
    ok: true,
    schema: 'yataverse.ontology.domain-catalog/v1',
    proposalOnly: true,
    grantsAuthority: false,
    privatePacksExcluded: true,
    summary: domainCatalogSummary(),
    domains: DOMAIN_CATALOG,
    crossDomainBridges: CROSS_DOMAIN_BRIDGES,
    designDecision: wikiDesignDecision,
  };
}

function renderWikiHomeHtml(): string {
  const rows = DOMAIN_CATALOG.map((d) => {
    const first = d.objectTypes[0]!;
    const href = '/objects/' + encodeURIComponent(d.domainId) + '/' + encodeURIComponent(first.apiName) + '/' + encodeURIComponent(first.apiName.toLowerCase() + '-root');
    const count = d.entityCount === null ? 'count not published' : String(d.entityCount);
    return '<tr><td><a href="' + esc(href) + '">' + esc(d.displayName) + '</a> <code>' + esc(d.domainId) + '</code></td><td>' + esc(count) + '</td><td>' + esc(d.queryability) + '</td><td>' + esc(d.queryabilityReason) + '</td></tr>';
  }).join('');
  const bridges = CROSS_DOMAIN_BRIDGES.map((b) => '<li><code>' + esc(b.apiName) + '</code> ' + esc(b.fromDomain) + '/' + esc(b.fromType) + ' -&gt; ' + esc(b.toDomain) + '/' + esc(b.toType) + ' (' + esc(b.evidenceStatus) + ')</li>').join('');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Yataverse Wiki - Public Domain Ontology Catalog</title><style>body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#f7f5f0;color:#161614;line-height:1.55}main{max-width:1080px;margin:0 auto;padding:1.5rem 1.25rem}h1,h2{font-family:Georgia,serif;font-weight:400;border-bottom:1px solid #161614;padding-bottom:.3rem}table{width:100%;border-collapse:collapse;font-size:.88rem}td,th{border-bottom:1px solid #d9d4c7;padding:.5rem;text-align:left;vertical-align:top}th{background:#efece4}code{font-family:ui-monospace,Menlo,monospace;color:#161614;background:#efece4;padding:.08rem .3rem;border-radius:2px}a{color:#b93815;text-decoration:none}a:hover{text-decoration:underline}</style></head><body><main><h1>Yataverse Wiki</h1><p>Unified public domain ontology catalog. Private and encrypted packs are excluded (privatePacksExcluded=true). Counts are published only where a verified manifest was inspected.</p><table><thead><tr><th>Domain</th><th>Entities</th><th>Queryability</th><th>Reason</th></tr></thead><tbody>' + rows + '</tbody></table><h2>Cross-domain bridges</h2><ul>' + bridges + '</ul><p><a href="/">Home</a> | <a href="/ontology/map">Earth Map</a> | <a href="/ontology/viewer?preset=catalog-bridges">ATG 3D Orbit</a> | <a href="/ontology/keishicho">Keishicho Twin</a> | <a href="/ontology/private-twin">Private Twin</a> | <a href="/ontology/position-map">Position Map</a> | <a href="/ontology/workbench">Workbench</a></p></main></body></html>';
}

function renderObjectHtml(c: WikiObjectCard): string {
  const props = c.properties.map((p) => '<tr><th>' + esc(p.name) + '</th><td>' + esc(p.value) + '</td></tr>').join('');
  const out = c.outboundLinks.map((l) => '<li><a href="' + esc(l.targetHref) + '">[[' + esc(l.targetTitle) + ']]</a> <code>' + esc(l.linkType) + '</code>' + (l.crossDomain ? ' cross-domain' : '') + '</li>').join('');
  const inn = c.inboundLinks.map((l) => '<li><a href="' + esc(l.targetHref) + '">[[' + esc(l.targetTitle) + ']]</a> <code>' + esc(l.linkType) + '</code></li>').join('');
  const basis = c.provenance.basisCid ? '<tr><th>basisCid</th><td><code>' + esc(c.provenance.basisCid) + '</code></td></tr>' : '';
  const guardLine = c.guards
    ? '<p>Guardrails: proposalOnly=' + esc(String(c.guards.proposalOnly))
      + ' | grantsAuthority=' + esc(String(c.guards.grantsAuthority))
      + ' | Data != Authority'
      + ' | piiExcluded=' + esc(String(c.guards.piiExcluded))
      + ' | fullTextBytesHeld=' + esc(String(c.guards.fullTextBytesHeld))
      + '</p>'
    : '';
  const sectionsHtml = (c.sections ?? []).map((sec) => {
    const items = sec.items.map((item) => {
      const labelHtml = item.href && item.href.startsWith('/objects/')
        ? '<a href="' + esc(item.href) + '">' + esc(item.label) + '</a>'
        : '<strong>' + esc(item.label) + '</strong>';
      const metaHtml = item.meta ? ' <code>' + esc(item.meta) + '</code>' : '';
      const extUrl = item.sourceUrl ? safeExternalUrl(item.sourceUrl) : null;
      const srcHtml = extUrl ? ' [<a href="' + esc(extUrl) + '" rel="noopener noreferrer">source</a>]' : '';
      return '<li>' + labelHtml + metaHtml + ' &mdash; ' + esc(item.detail) + srcHtml + '</li>';
    }).join('');
    return '<section><h2>' + esc(sec.heading) + '</h2><ul>' + items + '</ul></section>';
  }).join('');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + esc(c.title) + ' - Yataverse Wiki</title><style>body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#f7f5f0;color:#161614;line-height:1.55}main{max-width:1080px;margin:0 auto;padding:1.5rem 1.25rem}h1,h2{font-family:Georgia,serif;font-weight:400;border-bottom:1px solid #d9d4c7;padding-bottom:.25rem}h1{border-bottom-color:#161614}code{font-family:ui-monospace,Menlo,monospace;color:#161614;background:#efece4;padding:.08rem .3rem;border-radius:2px}a{color:#b93815;text-decoration:none}a:hover{text-decoration:underline}table{border-collapse:collapse;background:#efece4;border:1px solid #d9d4c7}td,th{border-bottom:1px solid #d9d4c7;padding:.4rem .55rem;text-align:left;vertical-align:top}th{white-space:nowrap;color:#57534e}</style></head><body><main><p><a href="/wiki">Yataverse Wiki</a> &rsaquo; ' + esc(c.domainId) + ' &rsaquo; ' + esc(c.objectType) + ' &rsaquo; ' + esc(c.title) + '</p><h1>' + esc(c.title) + '</h1><p>Status: ' + esc(c.status) + ' | Queryability: ' + esc(c.queryability) + '</p>' + guardLine + '<p>' + esc(c.summary) + '</p><p>rid: <code>' + esc(c.rid) + '</code></p><h2>Infobox</h2><table>' + props + basis + '<tr><th>source</th><td>' + esc(c.provenance.sourceRepo) + ':' + esc(c.provenance.sourceRef) + '</td></tr><tr><th>license</th><td>' + esc(c.provenance.license) + '</td></tr><tr><th>observedAt</th><td>' + esc(c.provenance.observedAt) + '</td></tr><tr><th>storagePlane</th><td>' + esc(c.provenance.executionPlane) + '</td></tr></table><p>' + esc(c.queryabilityReason) + '</p><p><a href="' + esc(c.orbitHref) + '">Inspect in ATG 3D Orbit</a> | <a href="/ontology/workbench">Open in Workbench</a></p><p>Client SQL: <code>' + esc(c.sqlQuery) + '</code></p>' + sectionsHtml + '<h2>Outbound links</h2><ul>' + out + '</ul><h2>What links here</h2><ul>' + inn + '</ul></main></body></html>';
}

function resolveHyakkaCard(data: HyakkaPackData, objectType: string, pk: string): WikiObjectCard | null {
  const row = data.rows.find((r) => r.objectType === objectType && (r.primaryKey === pk || r.qid === pk));
  if (!row) return null;
  const entry = getDomainEntry('wikipedia-hyakka')!;
  const outbound = data.edges.filter((e) => e.srcEid === row.eid).map((e) => {
    const dst = data.rows.find((r) => r.eid === e.dstEid);
    const targetType = dst?.objectType ?? 'WikidataEntity';
    const targetPk = e.dstPrimaryKey ?? String(e.dstEid);
    return {
      linkType: e.relKind,
      relationKind: e.relKind,
      targetDomain: 'wikipedia-hyakka',
      targetType,
      targetPk,
      targetTitle: e.dstTitle ?? String(e.dstEid),
      targetHref: '/objects/wikipedia-hyakka/' + encodeURIComponent(targetType) + '/' + encodeURIComponent(targetPk),
      crossDomain: false,
      evidenceStatus: 'observed' as const,
    };
  });
  const inbound = data.edges.filter((e) => e.dstEid === row.eid).map((e) => {
    const src = data.rows.find((r) => r.eid === e.srcEid);
    const targetType = src?.objectType ?? 'WikipediaArticle';
    const targetPk = e.srcPrimaryKey ?? String(e.srcEid);
    return {
      linkType: e.relKind,
      relationKind: e.relKind,
      targetDomain: 'wikipedia-hyakka',
      targetType,
      targetPk,
      targetTitle: e.srcTitle ?? String(e.srcEid),
      targetHref: '/objects/wikipedia-hyakka/' + encodeURIComponent(targetType) + '/' + encodeURIComponent(targetPk),
      crossDomain: false,
      evidenceStatus: 'observed' as const,
    };
  });
  const schemaLinks = row.objectType === 'WikidataEntity'
    ? [
        { linkType: 'wikidata-entity-matches-corporate', relationKind: 'matches-entity', targetDomain: 'corporate', targetType: 'CorporateEntity', targetPk: 'corporateentity-root', targetTitle: 'CorporateEntity (schema)', targetHref: '/objects/corporate/CorporateEntity/corporateentity-root', crossDomain: true, evidenceStatus: 'schema-bridge' as const },
        { linkType: 'wikidata-entity-matches-medical', relationKind: 'matches-entity', targetDomain: 'medical', targetType: 'MedicalConcept', targetPk: 'medicalconcept-root', targetTitle: 'MedicalConcept (schema)', targetHref: '/objects/medical/MedicalConcept/medicalconcept-root', crossDomain: true, evidenceStatus: 'schema-bridge' as const },
        { linkType: 'wikidata-entity-matches-geospatial', relationKind: 'matches-entity', targetDomain: 'geospatial', targetType: 'GeoFeature', targetPk: 'geofeature-root', targetTitle: 'GeoFeature (schema)', targetHref: '/objects/geospatial/GeoFeature/geofeature-root', crossDomain: true, evidenceStatus: 'schema-bridge' as const },
      ]
    : [];
  return {
    schema: 'yataverse.ontology.object-wiki/v1',
    rid: 'ri.ontology.yataverse.wiki-wikipedia-hyakka.' + row.objectType.toLowerCase() + '-' + row.primaryKey.toLowerCase(),
    domainId: 'wikipedia-hyakka',
    objectType: row.objectType,
    primaryKey: row.primaryKey,
    title: row.title,
    summary: row.site === 'wikidata' ? 'Wikidata entity ' + row.primaryKey + ' live from the verified hyakka pack.' : 'Wikipedia article ' + row.title + ' (' + row.primaryKey + ') live from the verified hyakka pack.',
    status: 'observed',
    properties: [
      { name: 'qid', value: row.qid ?? row.primaryKey },
      { name: 'site', value: row.site ?? '' },
      { name: 'title', value: row.title },
      { name: 'relPath', value: row.relPath },
      { name: 'licenseSpdx', value: row.licenseSpdx },
    ],
    provenance: {
      basisCid: entry.basisCid,
      sourceRepo: entry.sourceRepo,
      sourceRef: entry.sourceRef,
      license: entry.license,
      observedAt: entry.observedAt,
      executionPlane: entry.storagePlane,
    },
    outboundLinks: [...outbound, ...schemaLinks],
    inboundLinks: inbound,
    searchAroundLinks: [{ linkType: 'search-around', href: '/ontology/v1/domains/wikipedia-hyakka/objects/' + encodeURIComponent(row.objectType) + '/' + encodeURIComponent(row.primaryKey) }],
    sqlQuery: 'SELECT COUNT(*) AS n FROM entities',
    orbitHref: '/ontology/viewer?cid=' + encodeURIComponent(entry.basisCid ?? ''),
    queryability: entry.queryability,
    queryabilityReason: entry.queryabilityReason,
  };
}

async function resolveWikiObjectLive(
  domain: string,
  objectType: string,
  pk: string,
  context?: CatalogWikiContext,
): Promise<WikiResolveResult> {
  if (!isValidDomainSlug(domain)) {
    return { ok: false, status: 400, error: 'invalid-domain', detail: 'domain segment must be a lowercase slug' };
  }
  const entry = getDomainEntry(domain);
  if (!entry) {
    return { ok: false, status: 404, error: 'unknown-domain', detail: 'unknown domain: ' + domain };
  }
  if (domain === 'wikipedia-hyakka' && pk !== objectType.toLowerCase() + '-root') {
    const data = context?.data ?? (context?.store && context?.env ? await loadHyakkaDataForWiki(context.env, context.deps ?? {}, context.store) : null);
    if (data) {
      const card = resolveHyakkaCard(data, objectType, pk);
      if (card) return { ok: true, card };
    }
  }
  if (isLiveKotobaWikiDomain(domain)) {
    if (!SEGMENT_RE.test(objectType) || !SEGMENT_RE.test(pk)) {
      return { ok: false, status: 400, error: 'invalid-object-segment', detail: 'objectType and primary key segments are invalid' };
    }
    if (pk !== objectType.toLowerCase() + '-root') {
      const typeDef = entry.objectTypes.find((t) => t.apiName === objectType);
      if (!typeDef) {
        return { ok: false, status: 404, error: 'unknown-object-type', detail: 'unknown objectType for domain ' + domain + ': ' + objectType };
      }
      const primaryLoaded = await loadKotobaSnapshot(domain, context, false);
      if (primaryLoaded.tables) {
        const siblingDomain: LiveKotobaWikiDomainId = domain === 'jinbutsu-chishiki' ? 'intellectual-lineage' : 'jinbutsu-chishiki';
        const siblingLoaded = await loadKotobaSnapshot(siblingDomain, context, true);
        const snapshots: KotobaWikiSnapshots = domain === 'jinbutsu-chishiki'
          ? { jinbutsu: primaryLoaded.tables, lineage: siblingLoaded.tables }
          : { jinbutsu: siblingLoaded.tables, lineage: primaryLoaded.tables };
        return resolveKotobaDomainWikiObject(domain, objectType, pk, snapshots, { basisCidOverride: primaryLoaded.basisCid });
      }
    }
  }
  return resolveWikiObject(domain, objectType, pk);
}

export async function handleCatalogWiki(request: Request, url: URL, hyakkaContext?: CatalogWikiContext): Promise<Response | null> {
  const pathname = url.pathname;
  if (!isCatalogWikiRoute(pathname)) return null;
  const head = request.method === 'HEAD';
  const methodOk = request.method === 'GET' || head;
  if (!methodOk) return failRes(405, 'method-not-allowed', 'GET, HEAD only');

  if (pathname === '/ontology/v1/catalog') {
    return head ? new Response(null, { status: 200, headers: JSON_HEADERS }) : jsonRes(200, catalogBody());
  }

  const domainMatch = /^\/ontology\/v1\/domains\/([^/]+)$/.exec(pathname);
  if (domainMatch) {
    let domain = domainMatch[1]!;
    try { domain = decodeURIComponent(domain); } catch { return failRes(400, 'invalid-domain', 'malformed domain encoding'); }
    if (!isValidDomainSlug(domain)) return failRes(400, 'invalid-domain', 'domain must be a lowercase slug');
    const entry = getDomainEntry(domain);
    if (!entry) return failRes(404, 'unknown-domain', 'unknown domain: ' + domain);
    return jsonRes(200, { ok: true, schema: 'yataverse.ontology.domain-catalog/v1', proposalOnly: true, grantsAuthority: false, privatePacksExcluded: true, domain: entry });
  }

  if (pathname === '/ontology/v1/wiki/search') {
    const query = url.searchParams.get('q') ?? '';
    const domainParam = url.searchParams.get('domain') ?? undefined;
    const objectTypeParam = url.searchParams.get('objectType') ?? undefined;
    const limitRaw = url.searchParams.get('limit');
    const limit = limitRaw === null ? undefined : Number(limitRaw);
    const validated = searchWikiObjects({ query, domain: domainParam, objectType: objectTypeParam, limit });
    if (!validated.ok) return failRes(validated.status, validated.error, validated.detail);
    const liveLimit = limit === undefined ? 20 : limit;
    const wideSeeded = searchWikiObjects({ query, domain: domainParam, objectType: objectTypeParam, limit: WIKI_SEARCH_MAX_LIMIT });
    const seededHits = wideSeeded.ok ? wideSeeded.hits : validated.hits;

    const wantHyakka = !domainParam || domainParam === 'wikipedia-hyakka';
    const wantJinbutsu = !domainParam || domainParam === 'jinbutsu-chishiki';
    const wantLineage = !domainParam || domainParam === 'intellectual-lineage';

    try {
      const [hyakkaData, jinbutsuLoaded, lineageLoaded] = await Promise.all([
        wantHyakka && query.trim()
          ? (hyakkaContext?.data ?? (hyakkaContext?.store && hyakkaContext?.env ? loadHyakkaDataForWiki(hyakkaContext.env, hyakkaContext.deps ?? {}, hyakkaContext.store) : Promise.resolve(null)))
          : Promise.resolve(null),
        wantJinbutsu && query.trim()
          ? loadKotobaSnapshot('jinbutsu-chishiki', hyakkaContext, false)
          : Promise.resolve({ tables: null, basisCid: null }),
        wantLineage && query.trim()
          ? loadKotobaSnapshot('intellectual-lineage', hyakkaContext, false)
          : Promise.resolve({ tables: null, basisCid: null }),
      ]);

      const kotobaHits: WikiSearchHit[] = (jinbutsuLoaded.tables || lineageLoaded.tables)
        ? searchKotobaDomainWiki(
            { jinbutsu: jinbutsuLoaded.tables, lineage: lineageLoaded.tables },
            { query, domain: domainParam, objectType: objectTypeParam, limit: WIKI_SEARCH_MAX_LIMIT },
          )
        : [];
      const hyakkaHits: WikiSearchHit[] = hyakkaData
        ? hyakkaWikiSearchHits(hyakkaData, query, WIKI_SEARCH_MAX_LIMIT).filter((h) => !objectTypeParam || h.objectType === objectTypeParam)
        : [];
      const seededObjectHits = seededHits.filter((h) => h.kind === 'object');
      const seededSchemaHits = seededHits.filter((h) => h.kind !== 'object');

      const merged: WikiSearchHit[] = [];
      const seen = new Set<string>();
      for (const hit of [...kotobaHits, ...hyakkaHits, ...seededObjectHits, ...seededSchemaHits]) {
        if (seen.has(hit.href)) continue;
        seen.add(hit.href);
        merged.push(hit);
      }
      const total = merged.length;
      const hits = merged.slice(0, liveLimit);
      return jsonRes(200, {
        ok: true,
        schema: 'yataverse.ontology.object-wiki-search/v1',
        query,
        hits,
        total,
        proposalOnly: true,
        grantsAuthority: false,
        dataEqualsAuthority: false,
        piiExcluded: true,
        fullTextBytesHeld: 0,
        privatePacksExcluded: true,
      });
    } catch (err) {
      const deny = isFailClosedDenyError(err);
      if (deny) return failRes(deny.status, deny.code, undefined, deny.headers);
      throw err;
    }
  }

  const apiObjectMatch = /^\/ontology\/v1\/wiki\/objects\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(pathname);
  if (apiObjectMatch) {
    let domain = apiObjectMatch[1]!; let objectType = apiObjectMatch[2]!; let pk = apiObjectMatch[3]!;
    try { domain = decodeURIComponent(domain); objectType = decodeURIComponent(objectType); pk = decodeURIComponent(pk); } catch { return failRes(400, 'invalid-object-segment', 'malformed encoding'); }
    try {
      const result = await resolveWikiObjectLive(domain, objectType, pk, hyakkaContext);
      if (!result.ok) return failRes(result.status, result.error, result.detail);
      return jsonRes(200, { ok: true, proposalOnly: true, grantsAuthority: false, privatePacksExcluded: true, card: result.card });
    } catch (err) {
      const deny = isFailClosedDenyError(err);
      if (deny) return failRes(deny.status, deny.code, undefined, deny.headers);
      throw err;
    }
  }

  if (pathname === '/wiki/app.js') {
    return new Response(head ? null : WIKI_JS, { status: 200, headers: { 'content-type': 'application/javascript; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=300' } });
  }
  if (pathname === '/wiki/app.css') {
    return new Response(head ? null : WIKI_CSS, { status: 200, headers: { 'content-type': 'text/css; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=300' } });
  }

  const shellObjectMatch = /^\/(?:objects|wiki\/objects)\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(pathname);
  const formatHtml = url.searchParams.get('format') === 'html';
  const acceptHtml = (request.headers.get('accept') ?? '').toLowerCase().includes('text/html');

  if (pathname === '/wiki' || pathname === '/wiki/') {
    if (formatHtml) {
      return new Response(head ? null : renderWikiHomeHtml(), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': WIKI_HTML_CSP, 'cache-control': 'public, max-age=300' } });
    }
    if (acceptHtml) {
      return new Response(head ? null : WIKI_HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': WIKI_CSP, 'cache-control': 'public, max-age=300' } });
    }
    return jsonRes(200, catalogBody());
  }

  if (shellObjectMatch) {
    let domain = shellObjectMatch[1]!; let objectType = shellObjectMatch[2]!; let pk = shellObjectMatch[3]!;
    try { domain = decodeURIComponent(domain); objectType = decodeURIComponent(objectType); pk = decodeURIComponent(pk); } catch { return failRes(400, 'invalid-object-segment', 'malformed encoding'); }
    if (formatHtml) {
      try {
        const result = await resolveWikiObjectLive(domain, objectType, pk, hyakkaContext);
        if (!result.ok) return failRes(result.status, result.error, result.detail);
        return new Response(head ? null : renderObjectHtml(result.card), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': WIKI_HTML_CSP, 'cache-control': 'public, max-age=300' } });
      } catch (err) {
        const deny = isFailClosedDenyError(err);
        if (deny) return failRes(deny.status, deny.code, undefined, deny.headers);
        throw err;
      }
    }
    if (acceptHtml) {
      return new Response(head ? null : WIKI_HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': WIKI_CSP, 'cache-control': 'public, max-age=300' } });
    }
    try {
      const result = await resolveWikiObjectLive(domain, objectType, pk, hyakkaContext);
      if (!result.ok) return failRes(result.status, result.error, result.detail);
      return jsonRes(200, { ok: true, proposalOnly: true, grantsAuthority: false, card: result.card });
    } catch (err) {
      const deny = isFailClosedDenyError(err);
      if (deny) return failRes(deny.status, deny.code, undefined, deny.headers);
      throw err;
    }
  }

  if (pathname.startsWith('/wiki/')) {
    return new Response(head ? null : WIKI_HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': WIKI_CSP, 'cache-control': 'public, max-age=300' } });
  }
  return failRes(404, 'not-found');
}
