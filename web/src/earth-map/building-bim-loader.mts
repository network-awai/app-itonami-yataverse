// AWAI-5109: Strict single-building scale-gated lazy browser loader & pure 3D slice geometry
// helpers for Tokyo Station 3-building public-photo BIM & 9-domain lifecycle packs.
// - L4..L-1.5: ZERO fetches to buildings-index, building-bim/*, building-lifecycle/*, or BIM /ipfs CIDs.
// - L-2: ONLY lightweight 1.2 KiB /ontology/v1/sub-earth/buildings-index (0 building packs!).
// - L-2.5..L-3: ONLY the 1 currently selected building /ipfs/<cid> pack (2-pin SHA-256 verified, cached).
// Zero node:* imports, zero DOM globals, zero external hosts, Node 22/24/26 strip-types compatible.
import { BUILDING_BIM_LIFECYCLE_MANIFEST } from '../../../ontology/sub-earth/building-bim-lifecycle-manifest.mts';
import {
  isValidPilotBuildingId,
  planSingleBuildingLazyBimLoad,
  validateBuildingBimPack,
  verifyBuildingBimBlockTwoPin,
  type BuildingBimManifestBlockEntry,
  type BuildingEquipmentAsset,
  type BuildingStoreySlice,
  type BuildingsIndexPayload,
  type PilotBuildingId,
  type SingleBuildingBimPackPayload,
  type SingleBuildingLazyBimPlan,
} from '../../../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import { resolveSameOriginSubEarthTileUrl } from '../../../ontology/sub-earth/tokyo-station-ontology.mts';
import { parseSubEarthFocusParam } from './continuous-scale-zoom.mts';
import type { SeamlessScaleBandId } from './seamless-scale-controller.mts';
import type { SubEarthLoaderIoOptions } from './sub-earth-loader.mts';

// Murakumo Qwen4-35B-A3B bilingual BIM tooltip offload (zebulun node, 4.9s, $0 marginal)
export const PHASE6B_MURAKUMO_UI_PROMPT_SHA256 =
  'ff0f28ab5ce879596f90d71154261d38140b4e7d4a0751338dd545c17b31e7e1' as const;

export const BIM_STOREY_FILTER_IDS = Object.freeze([
  'all',
  'underground',
  'podium-retail',
  'mechanical-transfer',
  'office-tower',
  'rooftop-mech',
] as const);
export type BimStoreyFilterId = (typeof BIM_STOREY_FILTER_IDS)[number];

export const BIM_STOREY_FILTER_LABELS: Readonly<Record<BimStoreyFilterId, string>> = Object.freeze({
  all: '全階',
  underground: '地下 B4–B1',
  'podium-retail': '低層 1–6F',
  'mechanical-transfer': '設備階',
  'office-tower': '高層オフィス',
  'rooftop-mech': '屋上設備',
});

export const BIM_TIER_BILINGUAL_TOOLTIPS: Readonly<Record<
  BuildingStoreySlice['tierKind'] | 'e2ee',
  { readonly ja: string; readonly en: string }
>> = Object.freeze({
  underground: Object.freeze({ ja: '地下B4-B1 設備・変電所', en: 'B4-B1 Basement MEP & Substation' }),
  'podium-retail': Object.freeze({ ja: '低層 商業ポディウム', en: 'Low-Rise Retail Podium' }),
  'mechanical-transfer': Object.freeze({ ja: '転換・機械フロア', en: 'Transfer Mechanical Floor' }),
  'office-tower': Object.freeze({ ja: '高層オフィスタワー', en: 'High-Rise Office Tower' }),
  'rooftop-mech': Object.freeze({ ja: '屋上チラー・ヘリパッド', en: 'Rooftop Chiller & Helipad' }),
  e2ee: Object.freeze({ ja: 'Tier3 E2EE金庫・メタデータのみ', en: 'Tier 3 E2EE Vault, Metadata Only' }),
});

export const PILOT_BUILDING_SHORT_LABELS: Readonly<Record<PilotBuildingId, string>> = Object.freeze({
  'marunouchi-building': '丸ビル 179m',
  'jp-tower-kitte': 'JPタワー 200m',
  'grantokyo-north-tower': 'グラントウキョウN 205m',
});

export const PHASE4_RID_TO_BIM_BUILDING_ID: Readonly<Record<string, PilotBuildingId>> = Object.freeze({
  'marunouchi-building': 'marunouchi-building',
  'marunouchi-building-bim': 'marunouchi-building',
  'ri.ontology.yataverse.sub-earth.bldg-marubiru': 'marunouchi-building',
  'ri.ontology.yataverse.sub-earth.bim-bldg-marunouchi-building': 'marunouchi-building',
  'jp-tower-kitte': 'jp-tower-kitte',
  'jp-tower-kitte-bim': 'jp-tower-kitte',
  'ri.ontology.yataverse.sub-earth.bldg-jp-tower-kitte': 'jp-tower-kitte',
  'ri.ontology.yataverse.sub-earth.bim-bldg-jp-tower-kitte': 'jp-tower-kitte',
  'grantokyo-north-tower': 'grantokyo-north-tower',
  'grantokyo-north-tower-bim': 'grantokyo-north-tower',
  'ri.ontology.yataverse.sub-earth.bldg-grantokyo-north': 'grantokyo-north-tower',
  'ri.ontology.yataverse.sub-earth.bim-bldg-grantokyo-north-tower': 'grantokyo-north-tower',
});

export const BIM_MEP_CATEGORY_META: Readonly<Record<
  BuildingEquipmentAsset['category'],
  { readonly shortJa: string; readonly color: readonly [number, number, number]; readonly hex: string }
>> = Object.freeze({
  elevator: Object.freeze({ shortJa: 'EV 昇降機', color: Object.freeze([29, 78, 216] as const), hex: '#1d4ed8' }),
  'dhc-heat': Object.freeze({ shortJa: 'DHC 熱交換', color: Object.freeze([14, 116, 144] as const), hex: '#0e7490' }),
  'hvac-chiller': Object.freeze({ shortJa: '空調チラー', color: Object.freeze([2, 132, 199] as const), hex: '#0284c7' }),
  'cubicle-power': Object.freeze({ shortJa: '受変電盤', color: Object.freeze([217, 119, 6] as const), hex: '#d97706' }),
  'backup-generator': Object.freeze({ shortJa: '非常用発電', color: Object.freeze([194, 65, 12] as const), hex: '#c2410c' }),
  'fire-suppression': Object.freeze({ shortJa: '消火設備', color: Object.freeze([185, 28, 28] as const), hex: '#b91c1c' }),
  'water-pump': Object.freeze({ shortJa: '給排水ポンプ', color: Object.freeze([15, 118, 110] as const), hex: '#0f766e' }),
  'telecom-mdf': Object.freeze({ shortJa: 'MDF 通信盤', color: Object.freeze([109, 40, 217] as const), hex: '#6d28d9' }),
});

export interface BuildingsIndexApiResponse extends BuildingsIndexPayload {
  readonly ok?: true;
  readonly basisCid?: string;
  readonly basisUrl?: string;
  readonly buildingCount?: number;
}

export interface LoadBuildingsIndexResult {
  readonly fetched: boolean;
  readonly fromCache: boolean;
  readonly index: BuildingsIndexPayload | null;
  readonly url: string | null;
  readonly verified: boolean;
}

export interface LoadSingleBuildingBimResult {
  readonly fetched: boolean;
  readonly fromCache: boolean;
  readonly plan: SingleBuildingLazyBimPlan;
  readonly pack: SingleBuildingBimPackPayload | null;
  readonly entry: BuildingBimManifestBlockEntry | null;
  readonly url: string | null;
  readonly verified: boolean;
}

export interface BimMepPlacement {
  readonly asset: BuildingEquipmentAsset;
  readonly lon: number;
  readonly lat: number;
  readonly zBaseM: number;
  readonly heightM: number;
  readonly radiusM: number;
  readonly color: readonly [number, number, number];
  readonly hex: string;
  readonly shortLabelJa: string;
  readonly isUnderground: boolean;
  readonly tierKind: BuildingStoreySlice['tierKind'];
}

let cachedBuildingsIndex: { readonly url: string; readonly index: BuildingsIndexPayload } | null = null;
const cachedBuildingPacks = new Map<string, { readonly entry: BuildingBimManifestBlockEntry; readonly pack: SingleBuildingBimPackPayload; readonly url: string }>();

export function clearBuildingBimLoaderCache(): void {
  cachedBuildingsIndex = null;
  cachedBuildingPacks.clear();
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

function resolveSameOriginBimEndpoint(relativePath: string, baseUrl = ''): string {
  const trimmedBase = baseUrl.trim();
  if (!trimmedBase) return relativePath;
  let parsed: URL;
  try {
    parsed = new URL(trimmedBase);
  } catch {
    throw new Error('building-bim-url-rejected: invalid baseUrl');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('building-bim-url-rejected: baseUrl must use https');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('building-bim-url-rejected: baseUrl must not include credentials, query, or hash');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error('building-bim-url-rejected: private or loopback baseUrl forbidden');
  }
  if (host !== 'yataverse.com' && !host.endsWith('.yataverse.com')) {
    throw new Error('building-bim-url-rejected: external host forbidden (' + host + ')');
  }
  return parsed.origin + relativePath;
}

export function resolveSameOriginBuildingsIndexUrl(baseUrl = ''): string {
  return resolveSameOriginBimEndpoint('/ontology/v1/sub-earth/buildings-index', baseUrl);
}

export function resolveSameOriginBuildingBimApiUrl(buildingId: PilotBuildingId, baseUrl = ''): string {
  return resolveSameOriginBimEndpoint('/ontology/v1/sub-earth/building-bim/' + encodeURIComponent(buildingId), baseUrl);
}

export function resolveSameOriginBuildingLifecycleApiUrl(buildingId: PilotBuildingId, baseUrl = ''): string {
  return resolveSameOriginBimEndpoint('/ontology/v1/sub-earth/building-lifecycle/' + encodeURIComponent(buildingId), baseUrl);
}

function extractQueryString(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const qIdx = trimmed.indexOf('?');
  if (qIdx >= 0) {
    const afterQ = trimmed.slice(qIdx + 1);
    const hIdx = afterQ.indexOf('#');
    return hIdx >= 0 ? afterQ.slice(0, hIdx) : afterQ;
  }
  if (trimmed.includes('=')) {
    const hIdx = trimmed.indexOf('#');
    return hIdx >= 0 ? trimmed.slice(0, hIdx) : trimmed;
  }
  return '';
}

export function resolvePilotBuildingIdFromFocus(raw: string | null | undefined): PilotBuildingId | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return PHASE4_RID_TO_BIM_BUILDING_ID[trimmed] ?? PHASE4_RID_TO_BIM_BUILDING_ID[trimmed.toLowerCase()] ?? null;
}

export function parseBuildingParam(searchOrUrl = '', hash = ''): PilotBuildingId | null {
  const fromSearch = resolvePilotBuildingIdFromFocus(
    new URLSearchParams(extractQueryString(searchOrUrl)).get('building'),
  );
  if (fromSearch) return fromSearch;
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const fromHash = resolvePilotBuildingIdFromFocus(
        new URLSearchParams(hash.slice(qIdx + 1)).get('building'),
      );
      if (fromHash) return fromHash;
    }
  }
  const focusRid = parseSubEarthFocusParam(searchOrUrl, hash);
  return resolvePilotBuildingIdFromFocus(focusRid);
}

export function resolveWikiBuildingDeepLink(primaryKey: string): string {
  const pk = primaryKey.trim().toLowerCase();
  const matched = PHASE4_RID_TO_BIM_BUILDING_ID[pk];
  const buildingId: PilotBuildingId = matched ?? 'marunouchi-building';
  return '/ontology/map?scale=L-2.5&building=' + encodeURIComponent(buildingId);
}

export function shouldFetchBuildingsIndexForBand(band: SeamlessScaleBandId): boolean {
  return band === 'L-2' || band === 'L-2.5' || band === 'L-3' || band === 'L-4';
}

export function getPinnedBuildingPackEntry(buildingId: PilotBuildingId): BuildingBimManifestBlockEntry {
  const entry = BUILDING_BIM_LIFECYCLE_MANIFEST.buildingPacks.find((p) => p.buildingId === buildingId);
  if (!entry) throw new Error('building-bim-unpinned: ' + buildingId);
  return entry;
}

export function planBimLoadForBand(
  band: SeamlessScaleBandId,
  buildingId: PilotBuildingId | null,
): SingleBuildingLazyBimPlan {
  const bytes = buildingId ? getPinnedBuildingPackEntry(buildingId).compressedBytes : 0;
  return planSingleBuildingLazyBimLoad(band, buildingId, bytes);
}

async function defaultDecompressGzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('building-bim-decompress-unsupported: DecompressionStream gzip unavailable');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

async function defaultSha256Hex(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('building-bim-sha256-unsupported: crypto.subtle unavailable');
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

function validateBuildingsIndexResponse(raw: unknown): BuildingsIndexPayload {
  if (!raw || typeof raw !== 'object') throw new Error('buildings-index-invalid: expected object');
  const obj = raw as Record<string, unknown>;
  if (
    obj.embedsFullBim !== false
    || obj.containsNaturalPersonPii !== false
    || obj.containsRawContractText !== false
    || obj.r2Used !== false
    || obj.b2BackedOnly !== true
  ) {
    throw new Error('buildings-index-policy-violation: privacy/storage invariants failed');
  }
  if (obj.basisCid !== undefined && obj.basisCid !== BUILDING_BIM_LIFECYCLE_MANIFEST.indexBlock.cid) {
    throw new Error('buildings-index-pin-drift: basisCid mismatch');
  }
  if (!Array.isArray(obj.buildings) || obj.buildings.length !== 3) {
    throw new Error('buildings-index-invalid: expected exactly 3 buildings');
  }
  for (const b of obj.buildings as Array<Record<string, unknown>>) {
    if (!isValidPilotBuildingId(b.buildingId)) {
      throw new Error('buildings-index-invalid: unknown buildingId ' + String(b.buildingId));
    }
    const pinned = getPinnedBuildingPackEntry(b.buildingId);
    if (b.packCid !== pinned.cid) {
      throw new Error('buildings-index-pin-drift: packCid mismatch for ' + b.buildingId);
    }
    if ('bimElements' in b || 'bimStoreys' in b || 'equipmentAssets' in b || 'contracts' in b) {
      throw new Error('buildings-index-policy-violation: index must not embed full BIM');
    }
  }
  return raw as BuildingsIndexPayload;
}

/**
 * Load lightweight 1.2 KiB /ontology/v1/sub-earth/buildings-index strictly at L-2..L-4.
 * L4..L-1.5 perform ZERO fetches.
 */
export async function loadBuildingsIndexForScale(
  opts: SubEarthLoaderIoOptions & { readonly band: SeamlessScaleBandId },
): Promise<LoadBuildingsIndexResult> {
  if (!shouldFetchBuildingsIndexForBand(opts.band)) {
    return { fetched: false, fromCache: false, index: null, url: null, verified: false };
  }
  const url = resolveSameOriginBuildingsIndexUrl(opts.baseUrl ?? '');
  const useCache = !opts.fetchImpl;
  if (useCache && cachedBuildingsIndex?.url === url) {
    return {
      fetched: false,
      fromCache: true,
      index: cachedBuildingsIndex.index,
      url,
      verified: true,
    };
  }
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const res = await fetchImpl(url, { credentials: 'omit' });
  if (!res.ok) {
    throw new Error('buildings-index-fetch-failed: status=' + res.status);
  }
  const validated = validateBuildingsIndexResponse(await res.json());
  if (useCache) cachedBuildingsIndex = { url, index: validated };
  return { fetched: true, fromCache: false, index: validated, url, verified: true };
}

/**
 * Strict single-building lazy loader:
 * - L4..L-2 or buildingId=null -> 0 fetches.
 * - L-2.5..L-4 with selected buildingId -> fetches ONLY that 1 building's /ipfs/<cid> pack,
 *   verifies 2-pin compressed + raw SHA-256 against BUILDING_BIM_LIFECYCLE_MANIFEST,
 *   validates full 9-domain invariants, and caches in memory (0 duplicate fetches).
 */
export async function loadSingleBuildingBimPack(
  opts: SubEarthLoaderIoOptions & {
    readonly band: SeamlessScaleBandId;
    readonly buildingId: PilotBuildingId | null;
  },
): Promise<LoadSingleBuildingBimResult> {
  const plan = planBimLoadForBand(opts.band, opts.buildingId);
  if (!plan.shouldFetchBimBlock || !opts.buildingId) {
    return {
      fetched: false,
      fromCache: false,
      plan,
      pack: null,
      entry: null,
      url: null,
      verified: false,
    };
  }
  const entry = getPinnedBuildingPackEntry(opts.buildingId);
  const resolvedUrl = resolveSameOriginSubEarthTileUrl(entry.url, opts.baseUrl ?? '');
  const cacheKey = resolvedUrl + '|' + entry.cid;
  const useCache = !opts.fetchImpl && !opts.decompressGzip && !opts.sha256Hex;
  if (useCache && cachedBuildingPacks.has(cacheKey)) {
    const hit = cachedBuildingPacks.get(cacheKey)!;
    return {
      fetched: false,
      fromCache: true,
      plan,
      pack: hit.pack,
      entry: hit.entry,
      url: hit.url,
      verified: true,
    };
  }

  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const decompressGzip = opts.decompressGzip ?? defaultDecompressGzip;
  const sha256Hex = opts.sha256Hex ?? defaultSha256Hex;

  const res = await fetchImpl(resolvedUrl, { credentials: 'omit' });
  if (!res.ok) {
    throw new Error('building-bim-pack-fetch-failed: ' + opts.buildingId + ' status=' + res.status);
  }
  const gzBytes = new Uint8Array(await res.arrayBuffer());
  const compSha = await sha256Hex(gzBytes);
  if (gzBytes.byteLength !== entry.compressedBytes) {
    throw new Error(`bim-compressed-length-mismatch: expected ${entry.compressedBytes}, got ${gzBytes.byteLength}`);
  }
  if (compSha.toLowerCase() !== entry.compressedSha256) {
    throw new Error(`bim-compressed-sha256-mismatch: expected ${entry.compressedSha256}, got ${compSha}`);
  }
  const rawBytes = await decompressGzip(gzBytes);
  const rawSha = await sha256Hex(rawBytes);
  verifyBuildingBimBlockTwoPin(gzBytes, rawBytes, entry, compSha, rawSha);

  const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as SingleBuildingBimPackPayload;
  if (parsed.buildingId !== opts.buildingId) {
    throw new Error('building-bim-pack-id-mismatch: expected ' + opts.buildingId);
  }
  validateBuildingBimPack(parsed);

  if (useCache) {
    cachedBuildingPacks.set(cacheKey, { entry, pack: parsed, url: resolvedUrl });
  }
  return {
    fetched: true,
    fromCache: false,
    plan,
    pack: parsed,
    entry,
    url: resolvedUrl,
    verified: true,
  };
}

export async function loadBuildingBimApi(
  buildingId: PilotBuildingId,
  opts: { readonly baseUrl?: string; readonly fetchImpl?: typeof fetch } = {},
): Promise<Record<string, unknown>> {
  const entry = getPinnedBuildingPackEntry(buildingId);
  const url = resolveSameOriginBuildingBimApiUrl(buildingId, opts.baseUrl ?? '');
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const res = await fetchImpl(url, { credentials: 'omit' });
  if (!res.ok) throw new Error('building-bim-api-failed: status=' + res.status);
  const json = (await res.json()) as Record<string, unknown>;
  if (json.basisCid !== undefined && json.basisCid !== entry.cid) {
    throw new Error('building-bim-api-pin-drift: basisCid mismatch');
  }
  if (json.containsRawContractText !== false) {
    throw new Error('building-bim-api-policy-violation: raw contract text forbidden');
  }
  return json;
}

export async function loadBuildingLifecycleApi(
  buildingId: PilotBuildingId,
  opts: { readonly baseUrl?: string; readonly fetchImpl?: typeof fetch } = {},
): Promise<Record<string, unknown>> {
  const entry = getPinnedBuildingPackEntry(buildingId);
  const url = resolveSameOriginBuildingLifecycleApiUrl(buildingId, opts.baseUrl ?? '');
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const res = await fetchImpl(url, { credentials: 'omit' });
  if (!res.ok) throw new Error('building-lifecycle-api-failed: status=' + res.status);
  const json = (await res.json()) as Record<string, unknown>;
  if (json.basisCid !== undefined && json.basisCid !== entry.cid) {
    throw new Error('building-lifecycle-api-pin-drift: basisCid mismatch');
  }
  if (json.containsRawContractText !== false) {
    throw new Error('building-lifecycle-api-policy-violation: raw contract text forbidden');
  }
  return json;
}

// ── Pure 3D Storey Slice & MEP Placement Helpers ─────────────────────────────

export function filterBimStoreysBySlice(
  storeys: readonly BuildingStoreySlice[],
  filter: BimStoreyFilterId,
): readonly BuildingStoreySlice[] {
  if (filter === 'all') return storeys;
  return storeys.filter((s) => s.tierKind === filter);
}

export function isMepAssetVisibleInStoreyFilter(
  asset: BuildingEquipmentAsset,
  filter: BimStoreyFilterId,
): boolean {
  if (filter === 'all') return true;
  const loc = asset.floorLocation.toUpperCase();
  if (loc.includes('ALL FLOORS') || loc.includes('CORE')) {
    return filter === 'podium-retail'
      || filter === 'mechanical-transfer'
      || filter === 'office-tower'
      || filter === 'underground';
  }
  if (loc.includes('RF')) return filter === 'rooftop-mech';
  if (loc.includes('B1') || loc.includes('B2') || loc.includes('B3') || loc.includes('B4')) {
    return filter === 'underground';
  }
  return true;
}

export function scaleFootprintAroundCenter(
  footprint: readonly (readonly [number, number])[],
  centerLon: number,
  centerLat: number,
  scaleFactor: number,
): Array<[number, number]> {
  return footprint.map(([lon, lat]) => [
    centerLon + (lon - centerLon) * scaleFactor,
    centerLat + (lat - centerLat) * scaleFactor,
  ]);
}

function localOffsetToLngLat(
  centerLon: number,
  centerLat: number,
  dxMeters: number,
  dyMeters: number,
  bearingDeg = 17,
): readonly [number, number] {
  const mPerDegLat = 110_950;
  const mPerDegLon = 111_320 * Math.cos((centerLat * Math.PI) / 180);
  const rad = (bearingDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = dxMeters * cos - dyMeters * sin;
  const ry = dxMeters * sin + dyMeters * cos;
  return [centerLon + rx / mPerDegLon, centerLat + ry / mPerDegLat] as const;
}

export function computeBimMepPlacements(
  pack: SingleBuildingBimPackPayload,
  filter: BimStoreyFilterId,
): readonly BimMepPlacement[] {
  const undergroundSlice = pack.bimStoreys.find((s) => s.tierKind === 'underground');
  const rooftopSlice = pack.bimStoreys.find((s) => s.tierKind === 'rooftop-mech');
  const baseUnderZ = undergroundSlice?.elevationMinM ?? -22;
  const roofBaseZ = rooftopSlice?.elevationMinM ?? (pack.heightMeters - 12);
  const roofTopZ = rooftopSlice?.elevationMaxM ?? pack.heightMeters;

  const out: BimMepPlacement[] = [];
  for (const asset of pack.equipmentAssets) {
    if (!isMepAssetVisibleInStoreyFilter(asset, filter)) continue;
    const meta = BIM_MEP_CATEGORY_META[asset.category];
    let dx = 0;
    let dy = 0;
    let zBaseM = 0;
    let heightM = 12;
    let radiusM = 4.2;
    let isUnderground = false;
    let tierKind: BuildingStoreySlice['tierKind'] = 'mechanical-transfer';

    switch (asset.category) {
      case 'elevator':
        dx = 0;
        dy = 0;
        zBaseM = filter === 'underground' ? baseUnderZ + 2 : 0;
        heightM = filter === 'underground'
          ? Math.abs(baseUnderZ) - 2
          : Math.max(24, roofBaseZ - 2);
        radiusM = 5.6;
        isUnderground = filter === 'underground';
        tierKind = 'office-tower';
        break;
      case 'fire-suppression':
        dx = 9.5;
        dy = -9.5;
        zBaseM = filter === 'underground' ? baseUnderZ + 4 : 0;
        heightM = filter === 'underground'
          ? Math.abs(baseUnderZ) - 4
          : Math.max(24, roofBaseZ - 8);
        radiusM = 2.8;
        isUnderground = filter === 'underground';
        tierKind = 'podium-retail';
        break;
      case 'hvac-chiller':
        dx = -6.5;
        dy = 10.5;
        zBaseM = roofBaseZ;
        heightM = Math.max(10, roofTopZ - roofBaseZ + 4);
        radiusM = 5.2;
        isUnderground = false;
        tierKind = 'rooftop-mech';
        break;
      case 'dhc-heat':
        dx = -12.5;
        dy = -10.5;
        zBaseM = baseUnderZ + 6;
        heightM = 8;
        radiusM = 4.4;
        isUnderground = true;
        tierKind = 'underground';
        break;
      case 'cubicle-power':
        dx = 12.5;
        dy = 11.5;
        zBaseM = baseUnderZ;
        heightM = 9;
        radiusM = 4.8;
        isUnderground = true;
        tierKind = 'underground';
        break;
      case 'backup-generator':
        dx = -12.5;
        dy = 11.5;
        zBaseM = baseUnderZ + 4;
        heightM = 9;
        radiusM = 4.6;
        isUnderground = true;
        tierKind = 'underground';
        break;
      case 'water-pump':
        dx = 13.5;
        dy = -14.5;
        zBaseM = baseUnderZ;
        heightM = 7.5;
        radiusM = 3.9;
        isUnderground = true;
        tierKind = 'underground';
        break;
      case 'telecom-mdf':
        dx = 0;
        dy = 18.5;
        zBaseM = baseUnderZ + 11;
        heightM = 7;
        radiusM = 3.6;
        isUnderground = true;
        tierKind = 'underground';
        break;
    }

    const [lon, lat] = localOffsetToLngLat(pack.lon, pack.lat, dx, dy, 17);
    out.push({
      asset,
      lon,
      lat,
      zBaseM,
      heightM,
      radiusM,
      color: meta.color,
      hex: meta.hex,
      shortLabelJa: asset.inspectionOverdue ? `${meta.shortJa} [要12条点検]` : meta.shortJa,
      isUnderground,
      tierKind,
    });
  }
  return out;
}
