// AWAI-4650: read-only public domain catalog + Wikipedia-style Object Wiki routes.
// Minimal dispatch hook imported by worker/src/ontology.mts. JSON API under
// /ontology/v1/{catalog,domains,wiki/*}; React shell at /wiki and /objects/*
// with a zero-JS ?format=html fallback for crawlers and curl.
import { DOMAIN_CATALOG, CROSS_DOMAIN_BRIDGES, domainCatalogSummary, getDomainEntry, isValidDomainSlug, wikiDesignDecision } from '../../ontology/catalog/domain-catalog.mts';
import { resolveWikiObject, searchWikiObjects } from '../../ontology/wiki/object-wiki.mts';
import { WIKI_CSS, WIKI_HTML, WIKI_JS } from '../../web/generated/wiki-assets.generated.mts';

export const WIKI_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://yataverse.com;";
export const WIKI_HTML_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;";

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;

function jsonRes(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=300' } });
}
function failRes(status: number, error: string, detail?: string): Response {
  return jsonRes(status, { ok: false, error, ...(detail ? { detail } : {}) });
}
function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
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
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Yataverse Wiki - Public Domain Ontology Catalog</title><style>body{margin:0;font-family:system-ui,sans-serif;background:#040712;color:#e2e8f0}main{max-width:1080px;margin:0 auto;padding:1rem}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #1e293b;padding:.5rem;text-align:left}code{color:#a5f3fc}a{color:#7dd3fc}</style></head><body><main><h1>Yataverse Wiki</h1><p>Unified public domain ontology catalog. Private and encrypted packs are excluded (privatePacksExcluded=true). Counts are published only where a verified manifest was inspected.</p><table><thead><tr><th>Domain</th><th>Entities</th><th>Queryability</th><th>Reason</th></tr></thead><tbody>' + rows + '</tbody></table><h2>Cross-domain bridges</h2><ul>' + bridges + '</ul><p><a href="/">Home</a> | <a href="/ontology/viewer">ATG 3D Orbit</a> | <a href="/ontology/position-map">Position Map</a> | <a href="/ontology/workbench">Workbench</a></p></main></body></html>';
}

function renderObjectHtml(card: Awaited<ReturnType<typeof resolveWikiObject>> extends { card: infer C } ? C : never): string {
  const c = card as unknown as {
    title: string; summary: string; status: string; rid: string; domainId: string; objectType: string; primaryKey: string;
    properties: { name: string; value: string }[];
    provenance: { basisCid: string | null; sourceRepo: string; sourceRef: string; license: string; observedAt: string; executionPlane: string };
    outboundLinks: { targetTitle: string; targetHref: string; linkType: string; crossDomain: boolean }[];
    inboundLinks: { targetTitle: string; targetHref: string; linkType: string }[];
    sqlQuery: string; orbitHref: string; queryability: string; queryabilityReason: string;
  };
  const props = c.properties.map((p) => '<tr><th>' + esc(p.name) + '</th><td>' + esc(p.value) + '</td></tr>').join('');
  const out = c.outboundLinks.map((l) => '<li><a href="' + esc(l.targetHref) + '">[[' + esc(l.targetTitle) + ']]</a> <code>' + esc(l.linkType) + '</code>' + (l.crossDomain ? ' cross-domain' : '') + '</li>').join('');
  const inn = c.inboundLinks.map((l) => '<li><a href="' + esc(l.targetHref) + '">[[' + esc(l.targetTitle) + ']]</a> <code>' + esc(l.linkType) + '</code></li>').join('');
  const basis = c.provenance.basisCid ? '<tr><th>basisCid</th><td><code>' + esc(c.provenance.basisCid) + '</code></td></tr>' : '';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + esc(c.title) + ' - Yataverse Wiki</title><style>body{margin:0;font-family:system-ui,sans-serif;background:#040712;color:#e2e8f0}main{max-width:1080px;margin:0 auto;padding:1rem}code{color:#a5f3fc}a{color:#7dd3fc}table{border-collapse:collapse}td,th{border:1px solid #1e293b;padding:.4rem;text-align:left}</style></head><body><main><p><a href="/wiki">Yataverse Wiki</a> &rsaquo; ' + esc(c.domainId) + ' &rsaquo; ' + esc(c.objectType) + ' &rsaquo; ' + esc(c.title) + '</p><h1>' + esc(c.title) + '</h1><p>Status: ' + esc(c.status) + ' | Queryability: ' + esc(c.queryability) + '</p><p>' + esc(c.summary) + '</p><p>rid: <code>' + esc(c.rid) + '</code></p><h2>Infobox</h2><table>' + props + basis + '<tr><th>source</th><td>' + esc(c.provenance.sourceRepo) + ':' + esc(c.provenance.sourceRef) + '</td></tr><tr><th>license</th><td>' + esc(c.provenance.license) + '</td></tr><tr><th>observedAt</th><td>' + esc(c.provenance.observedAt) + '</td></tr><tr><th>storagePlane</th><td>' + esc(c.provenance.executionPlane) + '</td></tr></table><p>' + esc(c.queryabilityReason) + '</p><p><a href="' + esc(c.orbitHref) + '">Inspect in ATG 3D Orbit</a> | <a href="/ontology/workbench">Open in Workbench</a></p><p>Client SQL: <code>' + esc(c.sqlQuery) + '</code></p><h2>Outbound links</h2><ul>' + out + '</ul><h2>What links here</h2><ul>' + inn + '</ul></main></body></html>';
}

export async function handleCatalogWiki(request: Request, url: URL): Promise<Response | null> {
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
    const result = searchWikiObjects({ query, domain: domainParam, objectType: objectTypeParam, limit });
    if (!result.ok) return failRes(result.status, result.error, result.detail);
    return jsonRes(200, { ok: true, schema: 'yataverse.ontology.object-wiki-search/v1', query, hits: result.hits, total: result.total, proposalOnly: true, grantsAuthority: false });
  }

  const apiObjectMatch = /^\/ontology\/v1\/wiki\/objects\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(pathname);
  if (apiObjectMatch) {
    let domain = apiObjectMatch[1]!; let objectType = apiObjectMatch[2]!; let pk = apiObjectMatch[3]!;
    try { domain = decodeURIComponent(domain); objectType = decodeURIComponent(objectType); pk = decodeURIComponent(pk); } catch { return failRes(400, 'invalid-object-segment', 'malformed encoding'); }
    const result = resolveWikiObject(domain, objectType, pk);
    if (!result.ok) return failRes(result.status, result.error, result.detail);
    return jsonRes(200, { ok: true, proposalOnly: true, grantsAuthority: false, privatePacksExcluded: true, card: result.card });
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
      const result = resolveWikiObject(domain, objectType, pk);
      if (!result.ok) return failRes(result.status, result.error, result.detail);
      return new Response(head ? null : renderObjectHtml(result.card), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': WIKI_HTML_CSP, 'cache-control': 'public, max-age=300' } });
    }
    if (acceptHtml) {
      return new Response(head ? null : WIKI_HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': WIKI_CSP, 'cache-control': 'public, max-age=300' } });
    }
    const result = resolveWikiObject(domain, objectType, pk);
    if (!result.ok) return failRes(result.status, result.error, result.detail);
    return jsonRes(200, { ok: true, proposalOnly: true, grantsAuthority: false, card: result.card });
  }

  if (pathname.startsWith('/wiki/')) {
    return new Response(head ? null : WIKI_HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'content-security-policy': WIKI_CSP, 'cache-control': 'public, max-age=300' } });
  }
  return failRes(404, 'not-found');
}
