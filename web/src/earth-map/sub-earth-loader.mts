// AWAI-4801: Strict scale-gated lazy browser loader for self-hosted Yataverse Sub-Earth
// Tokyo Station / Marunouchi /ipfs tiles (L-1 City, L-2 PLATEAU 3D Buildings, L-3 Street Objects)
// and separate on-demand L-4 7-hop semantic ontology graph loader.
// Zero node:* imports, zero DOM globals, zero external hosts, fail-closed 2-pin SHA-256 verification.
import { TOKYO_STATION_SUB_EARTH_MANIFEST } from '../../../ontology/sub-earth/tokyo-station-manifest.mts';
import {
  TOKYO_STATION_BBOX,
  resolveSameOriginSubEarthTileUrl,
  validateSubEarthManifest,
  validateSubEarthNodeEpistemicContract,
  verifySubEarthTileTwoPin,
  type SubEarthBbox,
  type SubEarthGraphEdge,
  type SubEarthGraphNode,
  type SubEarthSemanticGraphPayload,
  type SubEarthTileId,
  type SubEarthTileManifestEntry,
  type SubEarthTilesManifest,
} from '../../../ontology/sub-earth/tokyo-station-ontology.mts';
import {
  isSubEarthViewScale,
  subEarthViewScaleToToken,
  type UnifiedScaleId,
} from './continuous-scale-zoom.mts';

export type { SubEarthGraphEdge, SubEarthGraphNode, SubEarthSemanticGraphPayload };

export interface L1RoadArtery {
  readonly rid: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly roadClass: string;
  readonly widthMeters: number;
  readonly coords: ReadonlyArray<readonly [number, number]>;
}

export interface L1RailCorridor {
  readonly rid: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly operatorRid: string | null;
  readonly coords: ReadonlyArray<readonly [number, number]>;
}

export interface L1ZoningDistrict {
  readonly rid: string;
  readonly ward: string;
  readonly nameJa: string;
  readonly zoningCode: string;
  readonly farPct: number;
  readonly center: readonly [number, number];
}

export interface SubEarthL1CityPayload {
  readonly schema: 'yataverse.sub-earth-tile.l1-city-corridors/v1';
  readonly tileId: 'tokyo-l1-city-corridors';
  readonly scaleId: 'L-1';
  readonly tileKind: 'geometry-3d';
  readonly region: string;
  readonly center: { readonly lat: number; readonly lon: number };
  readonly bbox: SubEarthBbox;
  readonly roadArteries: readonly L1RoadArtery[];
  readonly railCorridors: readonly L1RailCorridor[];
  readonly zoningDistricts: readonly L1ZoningDistrict[];
}

export interface L2PlateauBuilding {
  readonly rid: string;
  readonly plateauGmlId: string;
  readonly nameJa: string;
  readonly nameEn: string;
  readonly lat: number;
  readonly lon: number;
  readonly footprint: ReadonlyArray<readonly [number, number]>;
  readonly heightMeters: number;
  readonly floorsAboveGround: number;
  readonly usageClass: string;
  readonly zoningCode: string;
  readonly operatorCorporateRid: string;
  readonly hasActiveConstruction: boolean;
  readonly streetFrontageRoadRid: string;
}

export interface SubEarthL2BuildingsPayload {
  readonly schema: 'yataverse.sub-earth-tile.l2-plateau-buildings/v1';
  readonly tileId: 'tokyo-l2-plateau-buildings';
  readonly scaleId: 'L-2';
  readonly tileKind: 'geometry-3d';
  readonly region: string;
  readonly buildingCount: number;
  readonly buildings: readonly L2PlateauBuilding[];
}

export interface L3StreetObject {
  readonly rid: string;
  readonly kotobaType: string;
  readonly labelJa: string;
  readonly lat: number;
  readonly lon: number;
  readonly epistemicStatus: 'observed' | 'hypothesis';
  readonly observedPromotionForbidden?: true;
  readonly proposalOnly?: true;
  readonly grantsAuthority?: false;
  readonly dataEqualsAuthority?: false;
  readonly verdictProhibited?: true;
  readonly detectedFromStreetView?: boolean;
  readonly promptSha256?: string;
  readonly falsifiers?: readonly string[];
  readonly headingDeg?: number;
  readonly pitchDeg?: number;
  readonly fovDeg?: number;
  readonly modality?: string;
  readonly facesRedacted?: boolean;
  readonly platesRedacted?: boolean;
  readonly containsPersonalOwnerPii?: boolean;
  readonly piiGateStatus?: 'redacted-verified' | 'not-applicable-cadastre';
  readonly buildingRid?: string;
  readonly roadRid?: string;
  readonly siteRid?: string;
  readonly manufacturerRid?: string;
  readonly surfaceClass?: string;
  readonly signCode?: string;
  readonly regulation?: string;
  readonly lampType?: string;
  readonly permitNumberRef?: string;
  readonly laneClosureActive?: boolean;
  readonly semanticNodeRid?: string;
  readonly unspscCode?: string;
  readonly utility?: string;
  readonly validFrom?: string;
  readonly validTo?: string;
}

export interface L3StreetViewScene extends L3StreetObject {
  readonly kotobaType: ':keshiki/StreetViewScene';
  readonly headingDeg: number;
  readonly pitchDeg: number;
  readonly fovDeg: number;
  readonly piiGateStatus: 'redacted-verified';
}

export interface SubEarthL3StreetPayload {
  readonly schema: 'yataverse.sub-earth-tile.l3-street-objects/v1';
  readonly tileId: 'tokyo-l3-street-objects';
  readonly scaleId: 'L-3';
  readonly tileKind: 'geometry-3d';
  readonly region: string;
  readonly piiGateStatus: 'redacted-verified';
  readonly objectCount: number;
  readonly streetViewSceneCount: number;
  readonly objects: readonly L3StreetObject[];
}

export interface VerifiedSubEarthTile<T> {
  readonly entry: SubEarthTileManifestEntry;
  readonly verified: true;
  readonly payload: T;
}

export interface LoadSubEarthGeometryResult {
  readonly fetched: boolean;
  readonly scale: UnifiedScaleId;
  readonly fetchedUrls: readonly string[];
  readonly fetchedTileUrls: readonly string[];
  readonly verifiedTileIds: readonly SubEarthTileId[];
  readonly allTwoPinVerified: boolean;
  readonly l1: VerifiedSubEarthTile<SubEarthL1CityPayload> | null;
  readonly l2: VerifiedSubEarthTile<SubEarthL2BuildingsPayload> | null;
  readonly l3: VerifiedSubEarthTile<SubEarthL3StreetPayload> | null;
  readonly piiGateBadgeStatus: 'redacted-verified' | 'not-applicable-cadastre' | null;
  readonly activeFeatureCount: number;
}

export interface LoadSubEarthSemanticGraphResult {
  readonly verified: true;
  readonly tile: SubEarthTileManifestEntry;
  readonly graph: SubEarthSemanticGraphPayload;
  readonly fetchedUrls: readonly string[];
  readonly tileUrl: string;
}

export interface SubEarthLoaderIoOptions {
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
  readonly decompressGzip?: (bytes: Uint8Array) => Promise<Uint8Array>;
  readonly sha256Hex?: (bytes: Uint8Array) => Promise<string>;
}

export interface LoadSubEarthGeometryOptions extends SubEarthLoaderIoOptions {
  readonly scale: UnifiedScaleId;
  readonly bbox?: SubEarthBbox;
  readonly includeL2MassingOnStreet?: boolean;
}

const tileCache = new Map<string, VerifiedSubEarthTile<unknown>>();
const manifestCache = new Map<string, SubEarthTilesManifest>();
let semanticGraphCache: { key: string; result: LoadSubEarthSemanticGraphResult } | null = null;

export function clearSubEarthLoaderCache(): void {
  tileCache.clear();
  manifestCache.clear();
  semanticGraphCache = null;
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost'
    || host.endsWith('.local')
    || host.endsWith('.internal')
    || host === '0.0.0.0'
    || host === '::1'
    || host === '[::1]'
    || host === '169.254.169.254'
  ) {
    return true;
  }
  return /^127\./.test(host)
    || /^10\./.test(host)
    || /^192\.168\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
}

export function resolveSameOriginSubEarthManifestUrl(
  scaleToken: 'L-1' | 'L-2' | 'L-3' | 'L-4',
  bbox: SubEarthBbox = TOKYO_STATION_BBOX,
  includeSemantic = false,
  baseUrl = '',
): string {
  const params = new URLSearchParams({
    scale: scaleToken,
    bbox: bbox.join(','),
  });
  if (includeSemantic) params.set('includeSemantic', '1');
  const relative = '/ontology/v1/sub-earth/tiles-manifest?' + params.toString();
  const trimmedBase = baseUrl.trim();
  if (!trimmedBase) return relative;

  let parsed: URL;
  try {
    parsed = new URL(trimmedBase);
  } catch {
    throw new Error('sub-earth-manifest-url-rejected: invalid baseUrl');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('sub-earth-manifest-url-rejected: baseUrl must use https');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('sub-earth-manifest-url-rejected: baseUrl must not include credentials, query, or hash');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error('sub-earth-manifest-url-rejected: private or loopback baseUrl forbidden');
  }
  if (host !== 'yataverse.com' && !host.endsWith('.yataverse.com')) {
    throw new Error('sub-earth-manifest-url-rejected: external host forbidden (' + host + ')');
  }
  return parsed.origin + relative;
}

async function defaultDecompressGzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('sub-earth-decompress-unsupported: DecompressionStream gzip unavailable');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

async function defaultSha256Hex(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('sub-earth-sha256-unsupported: crypto.subtle unavailable');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

function getPinnedEntryById(tileId: SubEarthTileId): SubEarthTileManifestEntry {
  const pinned = TOKYO_STATION_SUB_EARTH_MANIFEST.tiles.find((t) => t.id === tileId);
  if (!pinned) {
    throw new Error('sub-earth-tile-unpinned: ' + tileId);
  }
  return pinned;
}

async function fetchManifestForScale(
  scaleToken: 'L-1' | 'L-2' | 'L-3' | 'L-4',
  bbox: SubEarthBbox,
  opts: SubEarthLoaderIoOptions,
  useCache: boolean,
): Promise<{ manifest: SubEarthTilesManifest; url: string }> {
  const url = resolveSameOriginSubEarthManifestUrl(scaleToken, bbox, false, opts.baseUrl ?? '');
  if (useCache && manifestCache.has(url)) {
    return { manifest: manifestCache.get(url)!, url };
  }
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const res = await fetchImpl(url, { credentials: 'omit' });
  if (!res.ok) {
    throw new Error('sub-earth-manifest-fetch-failed: status=' + res.status + ' scale=' + scaleToken);
  }
  const json = await res.json() as unknown;
  const validated = validateSubEarthManifest(json);
  // Fail closed if server manifest drifts from pinned CIDs/digests.
  for (const tile of validated.tiles) {
    const pinned = getPinnedEntryById(tile.id);
    if (
      tile.cid !== pinned.cid
      || tile.compressedSha256 !== pinned.compressedSha256
      || tile.rawSha256 !== pinned.rawSha256
      || tile.compressedBytes !== pinned.compressedBytes
      || tile.rawBytes !== pinned.rawBytes
    ) {
      throw new Error('sub-earth-manifest-pin-drift: ' + tile.id);
    }
  }
  if (useCache) manifestCache.set(url, validated);
  return { manifest: validated, url };
}

async function fetchAndVerifyTile<T>(
  entry: SubEarthTileManifestEntry,
  opts: SubEarthLoaderIoOptions,
  useCache: boolean,
): Promise<{ tile: VerifiedSubEarthTile<T>; url: string }> {
  const resolvedUrl = resolveSameOriginSubEarthTileUrl(entry.url, opts.baseUrl ?? '');
  const cacheKey = resolvedUrl + '|' + entry.cid;
  if (useCache && tileCache.has(cacheKey)) {
    return { tile: tileCache.get(cacheKey)! as VerifiedSubEarthTile<T>, url: resolvedUrl };
  }

  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const decompressGzip = opts.decompressGzip ?? defaultDecompressGzip;
  const sha256Hex = opts.sha256Hex ?? defaultSha256Hex;

  const res = await fetchImpl(resolvedUrl, { credentials: 'omit' });
  if (!res.ok) {
    throw new Error('sub-earth-tile-fetch-failed: ' + entry.id + ' status=' + res.status);
  }
  const gzBytes = new Uint8Array(await res.arrayBuffer());
  const actualCompSha = await sha256Hex(gzBytes);
  if (gzBytes.byteLength !== entry.compressedBytes) {
    throw new Error(
      'sub-earth-compressed-length-mismatch: expected ' + entry.compressedBytes + ', got ' + gzBytes.byteLength,
    );
  }
  if (actualCompSha.toLowerCase() !== entry.compressedSha256) {
    throw new Error(
      'sub-earth-compressed-sha256-mismatch: expected ' + entry.compressedSha256 + ', got ' + actualCompSha,
    );
  }
  const rawBytes = await decompressGzip(gzBytes);
  const actualRawSha = await sha256Hex(rawBytes);
  verifySubEarthTileTwoPin(gzBytes, rawBytes, entry, actualCompSha, actualRawSha);

  const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as T;
  const verifiedTile: VerifiedSubEarthTile<T> = {
    entry,
    verified: true,
    payload: parsed,
  };
  if (useCache) tileCache.set(cacheKey, verifiedTile);
  return { tile: verifiedTile, url: resolvedUrl };
}

/**
 * Strict scale-gated geometry loader (Stage 1 of 2-stage split):
 * - L0..L4 perform ZERO fetches.
 * - L-1 fetches ONLY tokyo-l1-city-corridors.
 * - L-2 fetches ONLY tokyo-l2-plateau-buildings.
 * - L-3 fetches tokyo-l3-street-objects (+ optional L-2 massing), NEVER L-4.
 */
export async function loadSubEarthGeometryForScale(
  opts: LoadSubEarthGeometryOptions,
): Promise<LoadSubEarthGeometryResult> {
  if (!isSubEarthViewScale(opts.scale)) {
    return {
      fetched: false,
      scale: opts.scale,
      fetchedUrls: [],
      fetchedTileUrls: [],
      verifiedTileIds: [],
      allTwoPinVerified: false,
      l1: null,
      l2: null,
      l3: null,
      piiGateBadgeStatus: null,
      activeFeatureCount: 0,
    };
  }

  const bbox = opts.bbox ?? TOKYO_STATION_BBOX;
  const useCache = !opts.fetchImpl && !opts.decompressGzip && !opts.sha256Hex;
  const scaleToken = subEarthViewScaleToToken(opts.scale);
  const fetchedUrls: string[] = [];
  const fetchedTileUrls: string[] = [];
  const verifiedTileIds: SubEarthTileId[] = [];

  if (scaleToken === 'L-1') {
    const mRes = await fetchManifestForScale('L-1', bbox, opts, useCache);
    fetchedUrls.push(mRes.url);
    const entry = mRes.manifest.tiles.find((t) => t.id === 'tokyo-l1-city-corridors');
    if (!entry) throw new Error('sub-earth-tile-missing-in-manifest: tokyo-l1-city-corridors');
    const tRes = await fetchAndVerifyTile<SubEarthL1CityPayload>(entry, opts, useCache);
    fetchedUrls.push(tRes.url);
    fetchedTileUrls.push(tRes.url);
    verifiedTileIds.push(entry.id);
    const featureCount =
      (tRes.tile.payload.roadArteries?.length ?? 0)
      + (tRes.tile.payload.railCorridors?.length ?? 0)
      + (tRes.tile.payload.zoningDistricts?.length ?? 0);
    return {
      fetched: true,
      scale: opts.scale,
      fetchedUrls,
      fetchedTileUrls,
      verifiedTileIds,
      allTwoPinVerified: true,
      l1: tRes.tile,
      l2: null,
      l3: null,
      piiGateBadgeStatus: entry.piiGateStatus,
      activeFeatureCount: featureCount,
    };
  }

  if (scaleToken === 'L-2') {
    const mRes = await fetchManifestForScale('L-2', bbox, opts, useCache);
    fetchedUrls.push(mRes.url);
    const entry = mRes.manifest.tiles.find((t) => t.id === 'tokyo-l2-plateau-buildings');
    if (!entry) throw new Error('sub-earth-tile-missing-in-manifest: tokyo-l2-plateau-buildings');
    const tRes = await fetchAndVerifyTile<SubEarthL2BuildingsPayload>(entry, opts, useCache);
    fetchedUrls.push(tRes.url);
    fetchedTileUrls.push(tRes.url);
    verifiedTileIds.push(entry.id);
    return {
      fetched: true,
      scale: opts.scale,
      fetchedUrls,
      fetchedTileUrls,
      verifiedTileIds,
      allTwoPinVerified: true,
      l1: null,
      l2: tRes.tile,
      l3: null,
      piiGateBadgeStatus: entry.piiGateStatus,
      activeFeatureCount: tRes.tile.payload.buildings?.length ?? 0,
    };
  }

  // L-3 Street 3D / Curbside: fetch L-3 (+ optional L-2 massing), NEVER L-4 semantic graph.
  const l3Manifest = await fetchManifestForScale('L-3', bbox, opts, useCache);
  fetchedUrls.push(l3Manifest.url);
  const l3Entry = l3Manifest.manifest.tiles.find((t) => t.id === 'tokyo-l3-street-objects');
  if (!l3Entry) throw new Error('sub-earth-tile-missing-in-manifest: tokyo-l3-street-objects');
  if (l3Entry.piiGateStatus !== 'redacted-verified') {
    throw new Error('sub-earth-pii-gate-rejected: L-3 tile must be redacted-verified');
  }
  const l3Tile = await fetchAndVerifyTile<SubEarthL3StreetPayload>(l3Entry, opts, useCache);
  if (l3Tile.tile.payload.piiGateStatus !== 'redacted-verified') {
    throw new Error('sub-earth-pii-gate-rejected: L-3 payload must be redacted-verified');
  }
  fetchedUrls.push(l3Tile.url);
  fetchedTileUrls.push(l3Tile.url);
  verifiedTileIds.push(l3Entry.id);

  let l2Tile: VerifiedSubEarthTile<SubEarthL2BuildingsPayload> | null = null;
  if (opts.includeL2MassingOnStreet !== false) {
    const l2Manifest = await fetchManifestForScale('L-2', bbox, opts, useCache);
    fetchedUrls.push(l2Manifest.url);
    const l2Entry = l2Manifest.manifest.tiles.find((t) => t.id === 'tokyo-l2-plateau-buildings');
    if (l2Entry) {
      const loadedL2 = await fetchAndVerifyTile<SubEarthL2BuildingsPayload>(l2Entry, opts, useCache);
      fetchedUrls.push(loadedL2.url);
      fetchedTileUrls.push(loadedL2.url);
      verifiedTileIds.push(l2Entry.id);
      l2Tile = loadedL2.tile;
    }
  }

  return {
    fetched: true,
    scale: opts.scale,
    fetchedUrls,
    fetchedTileUrls,
    verifiedTileIds,
    allTwoPinVerified: true,
    l1: null,
    l2: l2Tile,
    l3: l3Tile.tile,
    piiGateBadgeStatus: 'redacted-verified',
    activeFeatureCount:
      (l3Tile.tile.payload.objects?.length ?? 0)
      + (l2Tile?.payload.buildings?.length ?? 0),
  };
}

/**
 * On-demand L-4 semantic graph loader (Stage 2 of 2-stage split):
 * Called ONLY when an object is clicked, ?focus=<rid> is passed, or a Sub-Earth Vertex What-if opens.
 */
export async function loadTokyoSemanticGraphOnDemand(
  opts: SubEarthLoaderIoOptions = {},
): Promise<LoadSubEarthSemanticGraphResult> {
  const useCache = !opts.fetchImpl && !opts.decompressGzip && !opts.sha256Hex;
  const cacheKey = (opts.baseUrl ?? '') + '|tokyo-l4-semantic-graph';
  if (useCache && semanticGraphCache?.key === cacheKey) {
    return semanticGraphCache.result;
  }

  const manifestRes = await fetchManifestForScale('L-4', TOKYO_STATION_BBOX, opts, useCache);
  const entry = manifestRes.manifest.tiles.find((t) => t.id === 'tokyo-l4-semantic-graph');
  if (!entry) {
    throw new Error('sub-earth-tile-missing-in-manifest: tokyo-l4-semantic-graph');
  }

  const tileRes = await fetchAndVerifyTile<SubEarthSemanticGraphPayload>(entry, opts, useCache);
  const graph = tileRes.tile.payload;
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    throw new Error('sub-earth-semantic-graph-invalid: expected nodes and edges arrays');
  }
  for (const node of graph.nodes) {
    validateSubEarthNodeEpistemicContract(node);
  }

  const result: LoadSubEarthSemanticGraphResult = {
    verified: true,
    tile: entry,
    graph,
    fetchedUrls: [manifestRes.url, tileRes.url],
    tileUrl: tileRes.url,
  };
  if (useCache) semanticGraphCache = { key: cacheKey, result };
  return result;
}
