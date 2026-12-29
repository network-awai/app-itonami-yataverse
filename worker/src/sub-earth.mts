// AWAI-4800: Read-only Worker API for Sub-Earth Tokyo Station / Marunouchi
// spatial tiles manifest (strict scale-gated frustum LOD: L0..L4 -> 0 tiles)
// and on-demand 7-hop cross-domain semantic ontology graph traversal.
// Zero Durable Object migrations (ADR-0031), stateless B2 block read + bounded LRU cache.
import crypto from 'node:crypto';
import { gunzipSync as fflateGunzipSync } from 'fflate';
import { TOKYO_STATION_SUB_EARTH_MANIFEST } from '../../ontology/sub-earth/tokyo-station-manifest.mts';
import {
  SUB_EARTH_OBJECT_GRAPH_SCHEMA,
  normalizeSubEarthScaleToken,
  parseBboxParam,
  selectSubEarthTilesForFrustum,
  traverseTokyoStationOntology,
  verifySubEarthTileTwoPin,
  type SubEarthBbox,
  type SubEarthSemanticGraphPayload,
} from '../../ontology/sub-earth/tokyo-station-ontology.mts';
import { DENY_INVALID_ERROR } from './read-deny.mts';

export const SUB_EARTH_TILES_MANIFEST_PATH = '/ontology/v1/sub-earth/tiles-manifest' as const;
export const SUB_EARTH_OBJECT_PATH = '/ontology/v1/sub-earth/object' as const;
export const SUB_EARTH_OBJECT_PREFIX = '/ontology/v1/sub-earth/object/' as const;
export const SUB_EARTH_CACHE_CONTROL = 'public, max-age=300' as const;

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
} as const;

const RID_SEGMENT_RE = /^ri\.ontology\.yataverse\.sub-earth\.[a-z0-9][a-z0-9-]{0,95}$/;
const GRAPH_CACHE_MAX_ENTRIES = 4;

export interface SubEarthStoreCtx {
  readonly hasStore?: boolean;
  readonly storeScope?: string;
  readonly readDenyInvalid?: boolean;
  readonly readDenied?: (cid: string) => [number, string] | null;
  readonly denyHeaders?: Record<string, string>;
  readonly readPublicBlock?: (cid: string) => Promise<{
    readonly bytes?: Uint8Array;
    readonly absent?: boolean;
    readonly denied?: boolean;
    readonly error?: [number, string];
  }>;
}

const graphCache = new Map<string, SubEarthSemanticGraphPayload>();

export function clearSubEarthGraphCache(): void {
  graphCache.clear();
}

export function isSubEarthRoute(pathname: string): boolean {
  return pathname === SUB_EARTH_TILES_MANIFEST_PATH
    || pathname === SUB_EARTH_OBJECT_PATH
    || pathname.startsWith(SUB_EARTH_OBJECT_PREFIX);
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function jsonRes(status: number, body: unknown, cacheControl: string = SUB_EARTH_CACHE_CONTROL, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, 'cache-control': cacheControl, ...extra },
  });
}

function failRes(status: number, error: string, detail?: string, extra: Record<string, string> = {}): Response {
  return jsonRes(status, { ok: false, error, ...(detail ? { detail } : {}) }, 'no-store', extra);
}

function checkReadDeny(cids: readonly string[], storeCtx?: SubEarthStoreCtx): Response | null {
  if (storeCtx?.readDenyInvalid) {
    return failRes(503, DENY_INVALID_ERROR, undefined, storeCtx.denyHeaders ?? {});
  }
  if (typeof storeCtx?.readDenied === 'function') {
    for (const cid of cids) {
      const denied = storeCtx.readDenied(cid);
      if (denied) {
        return failRes(denied[0], denied[1], cid, storeCtx.denyHeaders ?? {});
      }
    }
  }
  return null;
}

function parseIncludeSemantic(raw: string | null): boolean | null | 'invalid' {
  if (raw === null || raw.trim() === '') return null;
  const v = raw.trim().toLowerCase();
  if (v === '1' || v === 'true') return true;
  if (v === '0' || v === 'false') return false;
  return 'invalid';
}

function parseMaxHops(raw: string | null): number | 'invalid' {
  if (raw === null || raw.trim() === '') return 7;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 'invalid';
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > 7) return 'invalid';
  return n;
}

async function loadVerifiedSemanticGraph(
  storeCtx?: SubEarthStoreCtx,
): Promise<{ readonly ok: true; readonly graph: SubEarthSemanticGraphPayload; readonly cid: string; readonly url: string } | { readonly ok: false; readonly response: Response }> {
  const graphTile = TOKYO_STATION_SUB_EARTH_MANIFEST.tiles.find((t) => t.id === 'tokyo-l4-semantic-graph');
  if (!graphTile) {
    return { ok: false, response: failRes(503, 'semantic-graph-tile-unconfigured') };
  }
  const denyRes = checkReadDeny([graphTile.cid], storeCtx);
  if (denyRes) return { ok: false, response: denyRes };

  if (!storeCtx?.hasStore || typeof storeCtx.readPublicBlock !== 'function') {
    return { ok: false, response: failRes(503, 'store-not-configured') };
  }

  const cacheKey = `${storeCtx.storeScope ?? 'default'}|${graphTile.cid}`;
  const cached = graphCache.get(cacheKey);
  if (cached) {
    graphCache.delete(cacheKey);
    graphCache.set(cacheKey, cached);
    return { ok: true, graph: cached, cid: graphTile.cid, url: graphTile.url };
  }

  const blockRes = await storeCtx.readPublicBlock(graphTile.cid);
  if (blockRes.denied && blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], graphTile.cid, storeCtx.denyHeaders ?? {}) };
  }
  if (blockRes.error) {
    return { ok: false, response: failRes(blockRes.error[0], blockRes.error[1], graphTile.cid) };
  }
  if (blockRes.absent || !blockRes.bytes) {
    return { ok: false, response: failRes(502, 'semantic-graph-block-missing', graphTile.cid) };
  }

  let graph: SubEarthSemanticGraphPayload;
  try {
    const compressedBytes = blockRes.bytes;
    const rawBytes = new Uint8Array(fflateGunzipSync(compressedBytes));
    verifySubEarthTileTwoPin(
      compressedBytes,
      rawBytes,
      graphTile,
      sha256Hex(compressedBytes),
      sha256Hex(rawBytes),
    );
    const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as SubEarthSemanticGraphPayload;
    if (!parsed || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
      throw new Error('semantic-graph-shape-invalid');
    }
    graph = parsed;
  } catch (err) {
    return {
      ok: false,
      response: failRes(502, 'semantic-graph-verification-failed', err instanceof Error ? err.message : String(err)),
    };
  }

  while (graphCache.size >= GRAPH_CACHE_MAX_ENTRIES) {
    const oldestKey = graphCache.keys().next().value;
    if (oldestKey === undefined) break;
    graphCache.delete(oldestKey);
  }
  graphCache.set(cacheKey, graph);
  return { ok: true, graph, cid: graphTile.cid, url: graphTile.url };
}

export async function handleSubEarth(
  request: Request,
  url: URL,
  storeCtx?: SubEarthStoreCtx,
): Promise<Response | null> {
  const pathname = url.pathname;
  if (!isSubEarthRoute(pathname)) return null;

  const head = request.method === 'HEAD';
  if (request.method !== 'GET' && !head) {
    return failRes(405, 'method-not-allowed', 'GET, HEAD only', { allow: 'GET, HEAD' });
  }

  if (pathname === SUB_EARTH_TILES_MANIFEST_PATH) {
    const denyRes = checkReadDeny(TOKYO_STATION_SUB_EARTH_MANIFEST.tiles.map((t) => t.cid), storeCtx);
    if (denyRes) return denyRes;

    const rawScale = url.searchParams.get('scale');
    let activeScale: string | null = null;
    if (rawScale !== null && rawScale.trim() !== '') {
      const normalized = normalizeSubEarthScaleToken(rawScale);
      if (!normalized) {
        return failRes(400, 'invalid-sub-earth-scale', 'scale must be L-1..L-4 or L0..L4');
      }
      activeScale = normalized.scale;
    }

    const rawBbox = url.searchParams.get('bbox');
    let bbox: SubEarthBbox | null = null;
    if (rawBbox !== null && rawBbox.trim() !== '') {
      bbox = parseBboxParam(rawBbox);
      if (!bbox) {
        return failRes(400, 'invalid-bbox', 'bbox must be minLon,minLat,maxLon,maxLat with valid non-inverted WGS84 coordinates');
      }
    }

    const includeSemantic = parseIncludeSemantic(url.searchParams.get('includeSemantic'));
    if (includeSemantic === 'invalid') {
      return failRes(400, 'invalid-include-semantic', 'includeSemantic must be 0, 1, true, or false');
    }

    const selectedTiles = selectSubEarthTilesForFrustum(TOKYO_STATION_SUB_EARTH_MANIFEST, {
      scale: activeScale,
      bbox,
      includeSemantic: includeSemantic ?? undefined,
    });

    const body = JSON.stringify({
      ok: true,
      ...TOKYO_STATION_SUB_EARTH_MANIFEST,
      activeScale,
      requestedBbox: bbox,
      includeSemantic,
      tiles: selectedTiles,
    });
    return new Response(head ? null : body, {
      status: 200,
      headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
    });
  }

  // GET|HEAD /ontology/v1/sub-earth/object/:rid or ?rid=...&maxHops=7
  let rawRid: string | null = null;
  if (pathname === SUB_EARTH_OBJECT_PATH) {
    rawRid = url.searchParams.get('rid');
  } else if (pathname.startsWith(SUB_EARTH_OBJECT_PREFIX)) {
    const encoded = pathname.slice(SUB_EARTH_OBJECT_PREFIX.length);
    if (!encoded || encoded.includes('/')) {
      return failRes(400, 'invalid-sub-earth-rid', 'rid segment is required and must not contain slashes');
    }
    try {
      rawRid = decodeURIComponent(encoded);
    } catch {
      return failRes(400, 'invalid-sub-earth-rid', 'malformed rid encoding');
    }
  }

  if (!rawRid || !RID_SEGMENT_RE.test(rawRid)) {
    return failRes(400, 'invalid-sub-earth-rid', 'rid must match ri.ontology.yataverse.sub-earth.<slug>');
  }

  const maxHops = parseMaxHops(url.searchParams.get('maxHops'));
  if (maxHops === 'invalid') {
    return failRes(400, 'invalid-max-hops', 'maxHops must be an integer between 1 and 7');
  }

  const loaded = await loadVerifiedSemanticGraph(storeCtx);
  if (!loaded.ok) return loaded.response;

  const traversal = traverseTokyoStationOntology(loaded.graph, rawRid, maxHops);
  if (!traversal) {
    return failRes(404, 'unknown-sub-earth-object', 'no object found for rid: ' + rawRid);
  }

  const body = JSON.stringify({
    ok: true,
    schema: SUB_EARTH_OBJECT_GRAPH_SCHEMA,
    basisCid: loaded.cid,
    basisUrl: loaded.url,
    proposalOnly: true,
    grantsAuthority: false,
    ...traversal,
  });
  return new Response(head ? null : body, {
    status: 200,
    headers: { ...JSON_HEADERS, 'cache-control': SUB_EARTH_CACHE_CONTROL },
  });
}
