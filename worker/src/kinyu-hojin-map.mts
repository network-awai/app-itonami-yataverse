// AWAI-4715: Yataverse Worker route for /ontology/kinyu-hojin-map & /ontology/v1/kinyu-hojin-map.
// ADR 0031 D1: Zero Durable Objects, Backblaze B2 provenance only (r2Used=false, b2BackedOnly=true).
// Enforces READ_DENY_CIDS fail-closed BEFORE L0 edge cache lookup or response.
import { KINYU_HOJIN_MAP_DATA } from '../../web/src/kinyu-hojin-map/map-data.mts';
import { renderKinyuHojinMapSvg } from '../../web/src/kinyu-hojin-map/map-logic.mts';
import {
  KINYU_HOJIN_MAP_CSS,
  KINYU_HOJIN_MAP_HTML,
  KINYU_HOJIN_MAP_JS,
} from '../../web/generated/kinyu-hojin-map-assets.generated.mts';
import { DENY_INVALID_ERROR } from './read-deny.mts';
import { createCloudflareEdgeSegmentCache, type EdgeSegmentCache } from './b2-range.mts';

export const KINYU_HOJIN_MAP_PATH = '/ontology/kinyu-hojin-map' as const;
export const KINYU_HOJIN_MAP_DATA_PATH = '/ontology/v1/kinyu-hojin-map' as const;
export const KINYU_HOJIN_MAP_JSON_ALIAS = '/ontology/kinyu-hojin-map/data.json' as const;
export const KINYU_HOJIN_MAP_CACHE_HEADER = 'yataverse-kinyu-map-cache' as const;

export const KINYU_HOJIN_MAP_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://yataverse.com;";
export const KINYU_HOJIN_MAP_STATIC_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; style-src 'unsafe-inline'; img-src 'self' data:; script-src 'none';";
export const KINYU_HOJIN_MAP_SVG_CSP =
  "default-src 'none'; base-uri 'none'; frame-ancestors 'none';";

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isEdgeCacheLike(candidate: unknown): candidate is EdgeSegmentCache {
  return Boolean(
    candidate
    && typeof (candidate as EdgeSegmentCache).match === 'function'
    && typeof (candidate as EdgeSegmentCache).put === 'function',
  );
}

interface MapStoreCtx {
  readonly env?: Record<string, unknown>;
  readonly deps?: { readonly edgeCache?: EdgeSegmentCache | null | false };
  readonly edgeCache?: EdgeSegmentCache | null | false;
  readonly readDenyInvalid?: boolean;
  readonly readDenied?: (cid: string) => [number, string] | null;
  readonly denyHeaders?: Record<string, string>;
}

function resolveMapEdgeCache(storeCtx?: MapStoreCtx): EdgeSegmentCache | null {
  const disabled = storeCtx?.env?.ONTOLOGY_DISABLE_EDGE_CACHE;
  if (disabled === true || disabled === '1' || disabled === 'true') return null;
  if (storeCtx && 'edgeCache' in storeCtx) {
    if (storeCtx.edgeCache === null || storeCtx.edgeCache === false) return null;
    if (isEdgeCacheLike(storeCtx.edgeCache)) return storeCtx.edgeCache;
  }
  if (storeCtx?.deps && 'edgeCache' in storeCtx.deps) {
    if (storeCtx.deps.edgeCache === null || storeCtx.deps.edgeCache === false) return null;
    if (isEdgeCacheLike(storeCtx.deps.edgeCache)) return storeCtx.deps.edgeCache;
  }
  try {
    return createCloudflareEdgeSegmentCache();
  } catch {
    return null;
  }
}

function collectReferencedCids(): string[] {
  const set = new Set<string>();
  const p = KINYU_HOJIN_MAP_DATA.provenance;
  if (p.baseMapBlockCid) set.add(p.baseMapBlockCid);
  if (p.kinyuKessaiOntologyCid) set.add(p.kinyuKessaiOntologyCid);
  if (p.hojinChishikiOntologyCid) set.add(p.hojinChishikiOntologyCid);
  if (p.track1Wave2?.ontologyCid) set.add(p.track1Wave2.ontologyCid);
  if (p.track1Wave2?.v1RootCid) set.add(p.track1Wave2.v1RootCid);
  if (p.track2Wave3?.ontologyCid) set.add(p.track2Wave3.ontologyCid);
  if (p.track2Wave3?.snapshotV1RootCid) set.add(p.track2Wave3.snapshotV1RootCid);
  if (p.hojinWave4?.b2OntologyCid) set.add(p.hojinWave4.b2OntologyCid);
  if (p.shijoWave2?.b2OntologyCid) set.add(p.shijoWave2.b2OntologyCid);
  if (p.shijoWave2?.b2V1RootCid) set.add(p.shijoWave2.b2V1RootCid);
  for (const s of p.sources) if (s.packCid) set.add(s.packCid);
  for (const pt of KINYU_HOJIN_MAP_DATA.points) if (pt.packCid) set.add(pt.packCid);
  for (const arc of KINYU_HOJIN_MAP_DATA.arcs) if (arc.packCid) set.add(arc.packCid);
  return [...set];
}

function checkReadDeny(storeCtx?: MapStoreCtx): Response | null {
  if (storeCtx?.readDenyInvalid) {
    return new Response(JSON.stringify({ ok: false, error: DENY_INVALID_ERROR }), {
      status: 503,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
        ...(storeCtx.denyHeaders ?? {}),
      },
    });
  }
  if (typeof storeCtx?.readDenied === 'function') {
    for (const cid of collectReferencedCids()) {
      const denied = storeCtx.readDenied(cid);
      if (denied) {
        return new Response(JSON.stringify({ ok: false, error: denied[1], cid }), {
          status: denied[0],
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'x-content-type-options': 'nosniff',
            'cache-control': 'no-store',
            ...(storeCtx.denyHeaders ?? {}),
          },
        });
      }
    }
  }
  return null;
}

export function isKinyuHojinMapRoute(pathname: string): boolean {
  return pathname === KINYU_HOJIN_MAP_PATH
    || pathname === KINYU_HOJIN_MAP_PATH + '/'
    || pathname === KINYU_HOJIN_MAP_PATH + '/app.js'
    || pathname === KINYU_HOJIN_MAP_PATH + '/app.css'
    || pathname === KINYU_HOJIN_MAP_JSON_ALIAS
    || pathname === KINYU_HOJIN_MAP_DATA_PATH;
}

function renderStaticMonographHtml(): string {
  const d = KINYU_HOJIN_MAP_DATA;
  const svg = renderKinyuHojinMapSvg(d);
  const unmappedRows = d.unmapped
    .map(
      (u) =>
        `<tr><td>${esc(u.name)}</td><td><code>${esc(u.layer)}</code></td><td>${esc(u.entityCount ?? '—')}</td><td><code>${esc(u.epistemicStatus)}</code></td><td>${esc(u.reason)}</td></tr>`,
    )
    .join('');
  const hypRows = d.hypotheses
    .slice(0, 16)
    .map(
      (h) =>
        `<li><strong>[${esc(h.subjectId)}]</strong> ${esc(h.hypothesis)} <code>(${esc(h.model)}, promptSha256:${esc(h.promptSha256.slice(0, 12))}…)</code>${h.manualReviewNote ? `<div class="note"><strong>MANUAL AUDIT NOTE (raw model text unmodified):</strong> ${esc(h.manualReviewNote)}</div>` : ''}</li>`,
    )
    .join('');
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>金融・法人・決済 世界オントロジー地図 (AWAI-5212)</title><style>body{margin:0;background:#f7f5f0;color:#161614;font-family:system-ui,-apple-system,sans-serif;line-height:1.55}main{max-width:1160px;margin:0 auto;padding:1.5rem 1.25rem}h1,h2{font-family:Georgia,serif;font-weight:400;border-bottom:1px solid #161614;padding-bottom:.3rem}.note{background:#efece4;border:1px solid #d9d4c7;border-left:3px solid #b93815;padding:.6rem .85rem;font-size:.86rem;margin:.8rem 0}svg{width:100%;height:auto;border:1px solid #161614;display:block;margin:1rem 0}table{width:100%;border-collapse:collapse;font-size:.82rem;margin:.75rem 0}th,td{border-bottom:1px solid #d9d4c7;padding:.42rem .5rem;text-align:left;vertical-align:top}th{background:#efece4;font-family:ui-monospace,Menlo,monospace;font-size:.73rem}code{font-family:ui-monospace,Menlo,monospace;background:#efece4;padding:.06rem .26rem;border-radius:2px;font-size:.8em}a{color:#b93815;text-decoration:none}a:hover{text-decoration:underline}</style></head><body><main><p><a href="/">Yataverse</a> &rsaquo; <a href="/ontology/kinyu-hojin-map">Interactive 3D Globe (_GlobeView)</a> (<code>codex:AWAI-5212</code>)</p><h1>金融・法人・決済 世界オントロジー地図</h1><p><code>defaultProjection=globe-3d</code> · <code>commercialOkOnly=true</code> · <code>b2BackedOnly=true</code> · <code>r2Used=false</code> · <code>zeroDurableObjects=true</code> · <code>externalMapApiUsed=false</code> · <code>baseMapBlockCid=${esc(d.provenance.baseMapBlockCid)}</code> · <code>datasetSha256=${esc(d.datasetSha256)}</code></p><div class="note"><strong>Data != Authority:</strong> <code>Mir</code> は <code>sanctioned-blocked</code>（参照専用・<code>requiresOwner=true</code>）として遮断表示。未確定座標は捏造せず下記の未確定一覧に計上。</div>${svg}<h2>KPIs &amp; 2026-12-29 Overlays</h2><table><tbody><tr><th>Hojin Wave 4</th><td>${esc(d.provenance.hojinWave4?.totalPoints ?? '—')} pts / ${esc(d.provenance.hojinWave4?.arcsCount ?? '—')} arcs (ESMA FIRDS ${esc(d.provenance.hojinWave4?.esmaFirdsPacked ?? '—')}, CRA ${esc(d.provenance.hojinWave4?.craCollected ?? '—')}/${esc(d.provenance.hojinWave4?.craDenominator ?? '—')}, ACNC ${esc(d.provenance.hojinWave4?.acncCollected ?? '—')}, GeoNames ${esc(d.provenance.hojinWave4?.geonamesSampleSize ?? '—')} @ ${esc(d.provenance.hojinWave4 ? (d.provenance.hojinWave4.geonamesFullMatchRate * 100).toFixed(2) + '%' : '—')}, MultiHop ${esc(d.provenance.hojinWave4?.multiHopNodesPacked ?? '—')}/${esc(d.provenance.hojinWave4?.multiHopEdgesPacked ?? '—')})</td><th>Shijo Wave 2</th><td>${esc(d.provenance.shijoWave2?.venuesCount ?? '—')} venues / ${esc(d.provenance.shijoWave2?.countriesMapped ?? '—')} countries (WSS ${esc(d.provenance.shijoWave2?.wssTicksTotal ?? '—')} ticks / ${esc(d.provenance.shijoWave2?.wssValidIntervals ?? '—')} valid-intervals, Market Graph ${esc(d.provenance.shijoWave2?.marketGraphNodes ?? '—')}/${esc(d.provenance.shijoWave2?.marketGraphEdges ?? '—')})</td></tr><tr><th>Core Mapped Points</th><td>${esc(d.kpis.mappedPointsTotal)}</td><th>Payment Rails</th><td>${esc(d.kpis.paymentRailsCount)} (${esc(d.provenance.track1Wave2?.paymentOrgsObservedPrimary ?? '—')} obs / ${esc(d.provenance.track1Wave2?.paymentOrgsHypothesis ?? '—')} hyp / ${esc(d.provenance.track1Wave2?.paymentOrgsUnverified ?? '—')} unv / ${esc(d.kpis.paymentRailsSanctionedCount)} Mir blocked)</td></tr><tr><th>Multi-hop Corridors</th><td>${esc(d.kpis.arcsTotal)} (${esc(d.kpis.arcsResolved)} resolved / ${esc(d.kpis.arcsBlocked)} blocked)</td><th>座標未確定 / Unmapped</th><td>${esc(d.kpis.unmappedRecordsTotal)} groups (${esc(d.kpis.unmappedEntityCountSum.toLocaleString('en-US'))} entities)</td></tr></tbody></table><h2>座標未確定 / Unmapped Entities</h2><table><thead><tr><th>Name</th><th>Layer</th><th>Count</th><th>Status</th><th>Reason</th></tr></thead><tbody>${unmappedRows}</tbody></table><h2>Murakumo qwen4-35b-a3b Hypotheses (non-binding)</h2><ul>${hypRows}</ul><p><a href="/ontology/kinyu-hojin-map">Interactive 3D Globe</a> | <a href="/ontology/kinyu-hojin-map?format=svg">SVG</a> | <a href="/ontology/v1/kinyu-hojin-map">JSON Data</a> | <a href="/ontology/viewer">Observatory</a> | <a href="/ontology/position-map">Position Map</a></p></main></body></html>`;
}

async function serveDatasetJsonWithEdgeCache(head: boolean, storeCtx?: MapStoreCtx): Promise<Response> {
  const sha = KINYU_HOJIN_MAP_DATA.datasetSha256;
  const etag = `"${sha}"`;
  const keyUrl = `https://ontology-cache.yataverse.internal/v1/kinyu-hojin-map/${sha}`;
  const edgeCache = resolveMapEdgeCache(storeCtx);

  if (edgeCache) {
    try {
      const cached = await edgeCache.match(keyUrl);
      if (cached && cached.status === 200) {
        const taggedSha = cached.headers.get('x-yataverse-dataset-sha256');
        if (taggedSha === null || taggedSha === sha) {
          const text = head ? null : await cached.text();
          if (head) await cached.body?.cancel?.().catch(() => {});
          return new Response(text, {
            status: 200,
            headers: {
              'content-type': 'application/json; charset=utf-8',
              'x-content-type-options': 'nosniff',
              'cache-control': 'public, max-age=300',
              etag,
              'x-yataverse-dataset-sha256': sha,
              [KINYU_HOJIN_MAP_CACHE_HEADER]: 'hit',
            },
          });
        }
        await cached.body?.cancel?.().catch(() => {});
      }
    } catch {
      // Degrade cleanly on cache errors.
    }
  }

  const body = JSON.stringify(KINYU_HOJIN_MAP_DATA);
  if (edgeCache) {
    const cacheResp = new Response(body, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=31536000, immutable',
        etag,
        'x-yataverse-dataset-sha256': sha,
      },
    });
    try {
      await edgeCache.put(keyUrl, cacheResp);
    } catch {
      // Best-effort cache population.
    }
  }

  return new Response(head ? null : body, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'cache-control': 'public, max-age=300',
      etag,
      'x-yataverse-dataset-sha256': sha,
      [KINYU_HOJIN_MAP_CACHE_HEADER]: 'miss',
    },
  });
}

export async function handleKinyuHojinMap(
  request: Request,
  url: URL,
  storeCtx?: MapStoreCtx,
): Promise<Response | null> {
  const pathname = url.pathname;
  if (!isKinyuHojinMapRoute(pathname)) return null;

  // Fail-closed READ_DENY_CIDS check strictly BEFORE any cache lookup or response.
  const deniedRes = checkReadDeny(storeCtx);
  if (deniedRes) return deniedRes;

  const head = request.method === 'HEAD';
  if (request.method !== 'GET' && !head) {
    return new Response(JSON.stringify({ ok: false, error: 'method-not-allowed' }), {
      status: 405,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
        allow: 'GET, HEAD',
      },
    });
  }

  if (pathname === KINYU_HOJIN_MAP_DATA_PATH || pathname === KINYU_HOJIN_MAP_JSON_ALIAS) {
    return serveDatasetJsonWithEdgeCache(head, storeCtx);
  }
  if (pathname === KINYU_HOJIN_MAP_PATH + '/app.js') {
    return new Response(head ? null : KINYU_HOJIN_MAP_JS, {
      status: 200,
      headers: {
        'content-type': 'application/javascript; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'public, max-age=300',
      },
    });
  }
  if (pathname === KINYU_HOJIN_MAP_PATH + '/app.css') {
    return new Response(head ? null : KINYU_HOJIN_MAP_CSS, {
      status: 200,
      headers: {
        'content-type': 'text/css; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'public, max-age=300',
      },
    });
  }

  const format = url.searchParams.get('format');
  const accept = (request.headers.get('accept') ?? '').toLowerCase();
  if (format === 'json' || (!format && accept.includes('application/json') && !accept.includes('text/html'))) {
    return serveDatasetJsonWithEdgeCache(head, storeCtx);
  }
  if (format === 'svg' || (!format && accept.includes('image/svg+xml'))) {
    const svg = renderKinyuHojinMapSvg(KINYU_HOJIN_MAP_DATA);
    return new Response(head ? null : svg, {
      status: 200,
      headers: {
        'content-type': 'image/svg+xml; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'content-security-policy': KINYU_HOJIN_MAP_SVG_CSP,
        'cache-control': 'public, max-age=300',
      },
    });
  }
  if (format === 'html') {
    return new Response(head ? null : renderStaticMonographHtml(), {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'content-security-policy': KINYU_HOJIN_MAP_STATIC_CSP,
        'cache-control': 'public, max-age=300',
      },
    });
  }
  return new Response(head ? null : KINYU_HOJIN_MAP_HTML, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'content-security-policy': KINYU_HOJIN_MAP_CSP,
      'cache-control': 'public, max-age=300',
    },
  });
}
