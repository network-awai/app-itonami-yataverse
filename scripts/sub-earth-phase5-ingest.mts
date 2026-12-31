#!/usr/bin/env node
// AWAI-5044: Deterministic Phase 5A builder, validator, e-Gov Law API verifier,
// live JMA Tokyo weather prober, and CACAO pinning CLI for:
//   - 4 intermediate bridge /ipfs/<cid> tiles (L0.5, L-0.5, L-1.5, L-2.5, each < 25 KiB gz)
//   - 1 dynamic urban & mobility snapshot (tokyo-dynamic-mobility-snapshot, < 30 KiB gz)
// Follows OSDK VALIDATE_ONLY (default) -> VALIDATE_AND_EXECUTE (--execute).
// Zero .sh/.mjs, zero secrets logged (ADR-0093), commercial-ok-body, B2-backed only, r2Used=false.
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { gzipSync as fflateGzipSync } from 'fflate';
import { loadKey } from '../src/admin.mts';
import { makeAuthorizer } from '../src/auth.mts';
import { rawCid } from '../src/cid.mts';
import { makeClient } from '../src/client.mts';
import { loadConfig } from '../src/config.mts';
import { isValidNtaCorporateNumber, type SubEarthBbox } from '../ontology/sub-earth/tokyo-station-ontology.mts';
import {
  CENTRAL_TOKYO_WARD_BBOX,
  DYNAMIC_URBAN_SNAPSHOT_SCHEMA,
  GLOBAL_ORBITAL_BBOX,
  HUMAN_FLOW_K_ANONYMITY_MIN,
  JAPAN_ARCHIPELAGO_BBOX,
  JMA_AMEDAS_LATEST_TIME_URL,
  JMA_AMEDAS_TOKYO_STATION_ID,
  JMA_TOKYO_FORECAST_URL,
  JMA_TOKYO_WARNING_URL,
  MAX_BRIDGE_TILE_GZIP_BYTES,
  MAX_DYNAMIC_SNAPSHOT_GZIP_BYTES,
  PHASE5_MURAKUMO_HYPOTHESIS_PROMPT_SHA256,
  TOKYO_BLOCK_UNDERGROUND_BBOX,
  assertAllowlistedJmaUrl,
  buildJmaAmedasPointUrl,
  normalizeJmaTokyoWeather,
  traverseUnifiedSubEarthOntology,
  validateDynamicMobilityGraphNode,
  validateDynamicVehicleRecord,
  validateHumanFlowCollection,
  type BridgeScaleId,
  type BridgeTileId,
  type DynamicMobilityGraphEdge,
  type DynamicMobilityGraphNode,
  type DynamicUrbanSnapshotPayload,
  type DynamicVehicleRecord,
  type HumanFlowMeshCell,
  type JmaTokyoWeatherObservation,
  type RoadLinkTelemetry,
  type StationRidershipFlow,
  type UndergroundPassageRecord,
  type UrbanEventRecord,
  type VehicleModelRecord,
  type VehiclePartComponentRecord,
  type VehicleRecallNoticeRecord,
} from '../ontology/sub-earth/seamless-mobility-ontology.mts';

export interface BuiltBridgeTile {
  readonly id: BridgeTileId;
  readonly scaleId: BridgeScaleId;
  readonly tileKind: 'geometry-3d';
  readonly h3Resolution: number;
  readonly h3Index: string;
  readonly bbox: SubEarthBbox;
  readonly piiGateStatus: 'not-applicable-cadastre' | 'redacted-verified';
  readonly license: string;
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly sourceProvenance: string;
  readonly featureCount: number;
  readonly linkCount: number;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly gzipBytes: Uint8Array;
  readonly compressedBytes: number;
  readonly compressedSha256: string;
  readonly cid: string;
  readonly url: string;
  readonly payload: Record<string, unknown>;
}

export interface BuiltDynamicSnapshot {
  readonly id: 'tokyo-dynamic-mobility-snapshot';
  readonly schema: typeof DYNAMIC_URBAN_SNAPSHOT_SCHEMA;
  readonly observedAt: string;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly gzipBytes: Uint8Array;
  readonly compressedBytes: number;
  readonly compressedSha256: string;
  readonly cid: string;
  readonly url: string;
  readonly entityCount: number;
  readonly linkCount: number;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly license: string;
  readonly sourceProvenance: string;
  readonly payload: DynamicUrbanSnapshotPayload;
}

const DEFAULT_BASE_URL = 'https://yataverse.com';
const RID_PREFIX = 'ri.ontology.yataverse.sub-earth.';
const rid = (slug: string) => RID_PREFIX + slug;

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function round(value: number, digits: number): number {
  const f = Math.pow(10, digits);
  return Math.round(value * f) / f;
}

export function deterministicGzipAndCid(rawBytes: Uint8Array): {
  gzipBytes: Uint8Array;
  compressedBytes: number;
  compressedSha256: string;
  rawBytes: number;
  rawSha256: string;
  cid: string;
  url: string;
} {
  const buf = Buffer.from(fflateGzipSync(rawBytes, { level: 9, mtime: 0 }));
  if (buf.length >= 10) {
    buf[4] = 0;
    buf[5] = 0;
    buf[6] = 0;
    buf[7] = 0;
    buf[9] = 3;
  }
  const gzipBytes = new Uint8Array(buf);
  const cid = rawCid(gzipBytes);
  return {
    gzipBytes,
    compressedBytes: gzipBytes.byteLength,
    compressedSha256: sha256Hex(gzipBytes),
    rawBytes: rawBytes.byteLength,
    rawSha256: sha256Hex(rawBytes),
    cid,
    url: '/ipfs/' + cid,
  };
}

function squarePolygon(lon: number, lat: number, sizeMeters = 250): readonly (readonly [number, number])[] {
  const dLat = (sizeMeters / 2) / 110_950;
  const dLon = (sizeMeters / 2) / (111_320 * Math.cos((lat * Math.PI) / 180));
  return [
    [round(lon - dLon, 5), round(lat - dLat, 5)],
    [round(lon + dLon, 5), round(lat - dLat, 5)],
    [round(lon + dLon, 5), round(lat + dLat, 5)],
    [round(lon - dLon, 5), round(lat + dLat, 5)],
    [round(lon - dLon, 5), round(lat - dLat, 5)],
  ] as const;
}

// Murakumo Qwen4-35B-A3B drafted event summary (PROMPT_SHA256 = 814370b2f66530692b0d5e3441b86d4184f72ab1ec49d4d50fc3d448bc0070ee)
const UNDERGROUND_WEATHER_SHIFT_NOTE =
  'Pedestrian traffic shifts into underground passages such as Yaechika and Marunouchi during Tokyo rain or heat events because these connected subterranean walkways provide climate-controlled shelter from extreme weather while maintaining direct access to Tokyo Station and surrounding commercial districts.';

// ── Shared k>=15 Anonymized Human Flow Meshes (10 Central Tokyo 250m cells) ──

function buildHumanFlowMeshes(): HumanFlowMeshCell[] {
  const specs: ReadonlyArray<readonly [slug: string, ja: string, en: string, ward: string, lat: number, lon: number, count: number, density: number, ugPct: number]> = [
    ['marunouchi', '丸の内', 'Marunouchi', '千代田区', 35.6812, 139.7638, 18420, 0.295, 58],
    ['otemachi', '大手町', 'Otemachi', '千代田区', 35.6865, 139.7645, 15210, 0.243, 62],
    ['yaesu', '八重洲', 'Yaesu', '中央区', 35.6805, 139.7702, 16890, 0.27, 64],
    ['nihonbashi', '日本橋', 'Nihonbashi', '中央区', 35.6825, 139.7745, 11340, 0.181, 44],
    ['ginza', '銀座', 'Ginza', '中央区', 35.6719, 139.765, 19650, 0.314, 48],
    ['hibiya', '日比谷', 'Hibiya', '千代田区', 35.6746, 139.7592, 9240, 0.148, 41],
    ['kanda', '神田', 'Kanda', '千代田区', 35.6917, 139.7709, 8920, 0.143, 27],
    ['yurakucho', '有楽町', 'Yurakucho', '千代田区', 35.6751, 139.7632, 14380, 0.23, 52],
    ['kasumigaseki', '霞が関', 'Kasumigaseki', '千代田区', 35.6736, 139.7518, 7610, 0.122, 46],
    ['shimbashi', '新橋', 'Shimbashi', '港区', 35.6662, 139.7583, 15770, 0.252, 39],
  ];
  const cells: HumanFlowMeshCell[] = specs.map(([slug, ja, en, ward, lat, lon, count, density, ugPct]) => ({
    rid: rid('flow-mesh-' + slug),
    kotobaType: ':flow/PedestrianMeshDensity',
    districtJa: ja,
    districtEn: en,
    ward,
    meshSizeMeters: 250,
    lat,
    lon,
    polygon: squarePolygon(lon, lat, 250),
    aggregateCount: count,
    densityPerSqM: density,
    kAnonymityMin: HUMAN_FLOW_K_ANONYMITY_MIN,
    individualTrackingForbidden: true,
    undergroundSharePct: ugPct,
    dataOrigin: 'mlit-stat-baseline',
    piiExcluded: true,
    epistemicStatus: 'observed',
  }));
  validateHumanFlowCollection(cells);
  return cells;
}

function buildUndergroundPassages(): UndergroundPassageRecord[] {
  return [
    {
      rid: rid('ug-yaechika'),
      kotobaType: ':geo/UndergroundPassage',
      labelJa: '八重洲地下街（ヤエチカ）',
      labelEn: 'Yaesu Shopping Mall (Yaechika)',
      depthMeters: -8.5,
      connectedStationArea: '東京駅八重洲口・京橋・日本橋',
      weatherShelterCapable: true,
      coords: [[139.7681, 35.6815], [139.7698, 35.6808], [139.7718, 35.6798], [139.7705, 35.6788]],
      linkedMeshRids: [rid('flow-mesh-yaesu'), rid('flow-mesh-nihonbashi')],
      epistemicStatus: 'observed',
      piiExcluded: true,
    },
    {
      rid: rid('ug-marunouchi-central'),
      kotobaType: ':geo/UndergroundPassage',
      labelJa: '丸の内地下中央通路',
      labelEn: 'Marunouchi Central Underground Passage',
      depthMeters: -9.0,
      connectedStationArea: '東京駅丸の内中央口・丸ビル・新丸ビル',
      weatherShelterCapable: true,
      coords: [[139.7654, 35.6813], [139.7641, 35.6816], [139.7629, 35.6818]],
      linkedMeshRids: [rid('flow-mesh-marunouchi')],
      epistemicStatus: 'observed',
      piiExcluded: true,
    },
    {
      rid: rid('ug-gyoko-gallery'),
      kotobaType: ':geo/UndergroundPassage',
      labelJa: '行幸地下ギャラリー',
      labelEn: 'Gyoko Underground Gallery',
      depthMeters: -10.2,
      connectedStationArea: '丸の内駅前広場・二重橋前・日比谷方面',
      weatherShelterCapable: true,
      coords: [[139.7643, 35.6814], [139.7622, 35.6818], [139.7601, 35.6822]],
      linkedMeshRids: [rid('flow-mesh-marunouchi'), rid('flow-mesh-hibiya')],
      epistemicStatus: 'observed',
      piiExcluded: true,
    },
    {
      rid: rid('ug-otemachi-connector'),
      kotobaType: ':geo/UndergroundPassage',
      labelJa: '大手町地下連絡通路',
      labelEn: 'Otemachi Underground Connector',
      depthMeters: -11.5,
      connectedStationArea: '東京駅丸の内北口・大手町駅・丸の内オアゾ',
      weatherShelterCapable: true,
      coords: [[139.7656, 35.6829], [139.7652, 35.6848], [139.7647, 35.6865]],
      linkedMeshRids: [rid('flow-mesh-otemachi'), rid('flow-mesh-marunouchi')],
      epistemicStatus: 'observed',
      piiExcluded: true,
    },
    {
      rid: rid('ug-gransta-tokyo'),
      kotobaType: ':geo/UndergroundPassage',
      labelJa: 'グランスタ東京（改札内地下コンコース）',
      labelEn: 'Gransta Tokyo Underground Concourse',
      depthMeters: -8.0,
      connectedStationArea: '東京駅丸の内・八重洲南北連絡',
      weatherShelterCapable: true,
      coords: [[139.7657, 35.6801], [139.7666, 35.6813], [139.7676, 35.6824]],
      linkedMeshRids: [rid('flow-mesh-marunouchi'), rid('flow-mesh-yaesu')],
      epistemicStatus: 'observed',
      piiExcluded: true,
    },
  ];
}

// ── Bridge Tile 1: L0.5 Orbital Atmosphere & Synoptic Weather Corridors ──

function buildL05OrbitalAtmosphere(): { payload: Record<string, unknown>; featureCount: number; linkCount: number } {
  const orbitalShells = [
    {
      rid: rid('orbit-leo-iss'),
      nameJa: 'LEO 低軌道シェル（ISS 417km）',
      nameEn: 'LEO Shell (ISS ~417 km)',
      band: 'LEO',
      altitudeKm: 417,
      inclinationDeg: 51.64,
      noradRef: '25544',
    },
    {
      rid: rid('orbit-qzss-michibiki'),
      nameJa: 'QZSS 準天頂衛星（みちびき 8の字軌道）',
      nameEn: 'QZSS Quasi-Zenith Orbit (Michibiki)',
      band: 'MEO-IGSO',
      altitudeKm: 35786,
      inclinationDeg: 40.9,
      centralLonDeg: 135,
    },
    {
      rid: rid('orbit-geo-himawari9'),
      nameJa: 'GEO 静止軌道シェル（ひまわり9号 140.7E）',
      nameEn: 'GEO Shell (Himawari-9, 140.7E)',
      band: 'GEO',
      altitudeKm: 35786,
      inclinationDeg: 0.04,
      subLonDeg: 140.7,
    },
  ];

  const synopticFrontZones = [
    {
      rid: rid('synoptic-baiu-axis'),
      nameJa: '日本列島・停滞前線アンカー帯',
      nameEn: 'Japan Synoptic Front Anchor Zone',
      season: 'early-summer-autumn',
      coords: [[124.0, 29.0], [131.5, 32.5], [139.7, 35.5], [148.0, 39.2]],
    },
    {
      rid: rid('synoptic-winter-jpc'),
      nameJa: '冬季西高東低・日本海寒気流コリドー',
      nameEn: 'Winter Monsoon Cold-Air Corridor',
      season: 'winter',
      coords: [[128.5, 42.5], [135.0, 38.0], [139.8, 35.7], [144.0, 33.0]],
    },
  ];

  const typhoonCorridors = [
    {
      rid: rid('typhoon-pacific-classic'),
      nameJa: '太平洋台風転向標準コリドー',
      nameEn: 'Western Pacific Typhoon Recurvature Corridor',
      coords: [[138.0, 18.0], [133.0, 24.5], [134.5, 30.8], [139.8, 35.7], [145.5, 41.0]],
    },
    {
      rid: rid('typhoon-east-sea-track'),
      nameJa: '関東南海上通過コリドー',
      nameEn: 'South Kanto Offshore Passage Corridor',
      coords: [[141.0, 20.0], [139.2, 27.0], [140.2, 33.5], [144.2, 38.5]],
    },
  ];

  const featureCount = orbitalShells.length + synopticFrontZones.length + typhoonCorridors.length;
  return {
    featureCount,
    linkCount: 2,
    payload: {
      schema: 'yataverse.sub-earth-bridge.l05-orbital-atmosphere/v1',
      tileId: 'bridge-l05-orbital-atmosphere',
      scaleId: 'L0.5',
      tileKind: 'geometry-3d',
      bbox: GLOBAL_ORBITAL_BBOX,
      h3Resolution: 1,
      h3Index: '812f5ffffffffff',
      piiGateStatus: 'not-applicable-cadastre',
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      orbitalShells,
      synopticFrontZones,
      typhoonCorridors,
    },
  };
}

// ── Bridge Tile 2: L-0.5 Japan Archipelago Trunk Lines & Regional Anchors ──

function buildL05JapanArchipelago(): { payload: Record<string, unknown>; featureCount: number; linkCount: number } {
  const regionalAnchors = [
    { rid: rid('jp-anchor-tokyo'), nameJa: '東京', nameEn: 'Tokyo', region: '関東', lat: 35.6812, lon: 139.7671, isHub: true },
    { rid: rid('jp-anchor-yokohama'), nameJa: '横浜', nameEn: 'Yokohama', region: '関東', lat: 35.4658, lon: 139.6223, isHub: false },
    { rid: rid('jp-anchor-nagoya'), nameJa: '名古屋', nameEn: 'Nagoya', region: '中部', lat: 35.1709, lon: 136.8815, isHub: false },
    { rid: rid('jp-anchor-osaka'), nameJa: '大阪', nameEn: 'Osaka', region: '関西', lat: 34.7335, lon: 135.5003, isHub: false },
    { rid: rid('jp-anchor-sendai'), nameJa: '仙台', nameEn: 'Sendai', region: '東北', lat: 38.2601, lon: 140.8824, isHub: false },
    { rid: rid('jp-anchor-sapporo'), nameJa: '札幌', nameEn: 'Sapporo', region: '北海道', lat: 43.0687, lon: 141.3508, isHub: false },
    { rid: rid('jp-anchor-fukuoka'), nameJa: '福岡（博多）', nameEn: 'Fukuoka', region: '九州', lat: 33.5897, lon: 130.4207, isHub: false },
  ];

  const shinkansenTrunks = [
    {
      rid: rid('trunk-tokaido-shinkansen'),
      nameJa: '東海道新幹線',
      nameEn: 'Tokaido Shinkansen',
      operatorRid: rid('corp-jr-central'),
      coords: [[139.7671, 35.6812], [139.6176, 35.5074], [138.3891, 34.9717], [136.8815, 35.1709], [135.7588, 34.9858], [135.5003, 34.7335]],
    },
    {
      rid: rid('trunk-tohoku-shinkansen'),
      nameJa: '東北新幹線',
      nameEn: 'Tohoku Shinkansen',
      operatorRid: rid('corp-jr-east'),
      coords: [[139.7671, 35.6812], [139.6238, 35.9063], [139.8984, 36.559], [140.3822, 37.3982], [140.8824, 38.2601], [141.1362, 39.7016], [140.6934, 40.8275]],
    },
    {
      rid: rid('trunk-joetsu-shinkansen'),
      nameJa: '上越新幹線',
      nameEn: 'Joetsu Shinkansen',
      operatorRid: rid('corp-jr-east'),
      coords: [[139.7671, 35.6812], [139.6238, 35.9063], [139.0124, 36.3223], [138.853, 37.4478], [139.0616, 37.912]],
    },
    {
      rid: rid('trunk-hokuriku-shinkansen'),
      nameJa: '北陸新幹線',
      nameEn: 'Hokuriku Shinkansen',
      operatorRid: rid('corp-jr-east'),
      coords: [[139.7671, 35.6812], [139.0124, 36.3223], [138.1886, 36.6431], [137.2133, 36.7013], [136.6478, 36.5781], [136.0695, 35.6442]],
    },
  ];

  const expressways = [
    {
      rid: rid('hwy-tomei'),
      nameJa: '東名高速道路',
      nameEn: 'Tomei Expressway',
      coords: [[139.627, 35.616], [139.462, 35.51], [138.94, 35.14], [138.39, 34.98], [137.72, 34.77], [136.98, 35.17]],
    },
    {
      rid: rid('hwy-tohoku'),
      nameJa: '東北自動車道',
      nameEn: 'Tohoku Expressway',
      coords: [[139.726, 35.829], [139.88, 36.56], [140.14, 37.13], [140.42, 37.75], [140.82, 38.23], [141.1, 39.7], [140.72, 40.81]],
    },
    {
      rid: rid('hwy-chuo'),
      nameJa: '中央自動車道',
      nameEn: 'Chuo Expressway',
      coords: [[139.607, 35.676], [139.12, 35.62], [138.57, 35.63], [137.98, 36.03], [137.65, 35.5], [136.99, 35.29]],
    },
  ];

  const regionCorridors = [
    { rid: rid('corridor-kanto'), nameJa: '関東広域圏', nameEn: 'Kanto Corridor', bbox: [138.7, 34.9, 140.9, 36.8] },
    { rid: rid('corridor-chubu'), nameJa: '中部・東海広域圏', nameEn: 'Chubu Corridor', bbox: [136.2, 34.5, 139.0, 37.2] },
    { rid: rid('corridor-kansai'), nameJa: '関西広域圏', nameEn: 'Kansai Corridor', bbox: [134.8, 34.1, 136.4, 35.6] },
  ];

  const featureCount = regionalAnchors.length + shinkansenTrunks.length + expressways.length + regionCorridors.length;
  return {
    featureCount,
    linkCount: shinkansenTrunks.length,
    payload: {
      schema: 'yataverse.sub-earth-bridge.l-05-japan-archipelago/v1',
      tileId: 'bridge-l-05-japan-archipelago',
      scaleId: 'L-0.5',
      tileKind: 'geometry-3d',
      bbox: JAPAN_ARCHIPELAGO_BBOX,
      h3Resolution: 3,
      h3Index: '832f5afffffffff',
      piiGateStatus: 'not-applicable-cadastre',
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      regionalAnchors,
      shinkansenTrunks,
      expressways,
      regionCorridors,
    },
  };
}

// ── Bridge Tile 3: L-1.5 Central Tokyo Wards, k>=15 Flow Meshes & Venues ──

function buildL15CentralTokyoWard(): { payload: Record<string, unknown>; featureCount: number; linkCount: number } {
  const wards = [
    { rid: rid('ward-chiyoda'), code: '13101', nameJa: '千代田区', nameEn: 'Chiyoda', center: [139.7536, 35.694] },
    { rid: rid('ward-chuo'), code: '13102', nameJa: '中央区', nameEn: 'Chuo', center: [139.7719, 35.6706] },
    { rid: rid('ward-minato'), code: '13103', nameJa: '港区', nameEn: 'Minato', center: [139.7515, 35.6581] },
    { rid: rid('ward-bunkyo'), code: '13105', nameJa: '文京区', nameEn: 'Bunkyo', center: [139.7521, 35.7081] },
    { rid: rid('ward-taito'), code: '13106', nameJa: '台東区', nameEn: 'Taito', center: [139.78, 35.7126] },
  ];

  const humanFlowMeshes = buildHumanFlowMeshes();

  const eventVenues = [
    { rid: rid('venue-tokyo-intl-forum'), nameJa: '東京国際フォーラム', nameEn: 'Tokyo International Forum', lat: 35.6769, lon: 139.7638, capacity: 5000, ward: '千代田区' },
    { rid: rid('venue-marunouchi-plaza'), nameJa: '東京駅丸の内駅前広場', nameEn: 'Tokyo Station Marunouchi Plaza', lat: 35.6812, lon: 139.7643, capacity: 8000, ward: '千代田区' },
    { rid: rid('venue-otemachi-place'), nameJa: '大手町プレイス', nameEn: 'Otemachi Place', lat: 35.6869, lon: 139.7669, capacity: 2500, ward: '千代田区' },
    { rid: rid('venue-hibiya-park'), nameJa: '日比谷公園', nameEn: 'Hibiya Park', lat: 35.6736, lon: 139.7565, capacity: 12000, ward: '千代田区' },
    { rid: rid('venue-nippon-budokan'), nameJa: '日本武道館', nameEn: 'Nippon Budokan', lat: 35.6933, lon: 139.7499, capacity: 14500, ward: '千代田区' },
    { rid: rid('venue-tokyo-dome'), nameJa: '東京ドーム', nameEn: 'Tokyo Dome', lat: 35.7056, lon: 139.7519, capacity: 55000, ward: '文京区' },
  ];

  const districtMassingEnvelopes = [
    { rid: rid('mass-marunouchi-core'), nameJa: '丸の内超高層業務核', maxHeightM: 205, avgHeightM: 145, polygon: squarePolygon(139.7635, 35.681, 600) },
    { rid: rid('mass-otemachi-fin'), nameJa: '大手町金融街区', maxHeightM: 200, avgHeightM: 150, polygon: squarePolygon(139.7652, 35.6868, 550) },
    { rid: rid('mass-yaesu-redev'), nameJa: '八重洲再開発街区', maxHeightM: 240, avgHeightM: 165, polygon: squarePolygon(139.7701, 35.6798, 450) },
  ];

  const featureCount = wards.length + humanFlowMeshes.length + eventVenues.length + districtMassingEnvelopes.length;
  return {
    featureCount,
    linkCount: eventVenues.length,
    payload: {
      schema: 'yataverse.sub-earth-bridge.l-15-central-tokyo-ward/v1',
      tileId: 'bridge-l-15-central-tokyo-ward',
      scaleId: 'L-1.5',
      tileKind: 'geometry-3d',
      bbox: CENTRAL_TOKYO_WARD_BBOX,
      h3Resolution: 8,
      h3Index: '882f5a3249fffff',
      piiGateStatus: 'not-applicable-cadastre',
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      kAnonymityMin: HUMAN_FLOW_K_ANONYMITY_MIN,
      individualTrackingForbidden: true,
      wards,
      humanFlowMeshes,
      eventVenues,
      districtMassingEnvelopes,
    },
  };
}

// ── Bridge Tile 4: L-2.5 Tokyo Block Underground Passages, Intersections & Equipment ──

function buildL25TokyoBlockUnderground(): { payload: Record<string, unknown>; featureCount: number; linkCount: number } {
  const undergroundPassages = buildUndergroundPassages();

  const intersections = [
    { rid: rid('int-marunouchi-central'), nameJa: '丸の内中央口交差点', lat: 35.68128, lon: 139.76412, polygon: squarePolygon(139.76412, 35.68128, 36) },
    { rid: rid('int-gofukubashi'), nameJa: '呉服橋交差点', lat: 35.68445, lon: 139.77035, polygon: squarePolygon(139.77035, 35.68445, 42) },
    { rid: rid('int-yaesu-central'), nameJa: '八重洲中央口交差点', lat: 35.68065, lon: 139.76882, polygon: squarePolygon(139.76882, 35.68065, 38) },
    { rid: rid('int-kajibashi'), nameJa: '鍛冶橋交差点', lat: 35.67682, lon: 139.76795, polygon: squarePolygon(139.76795, 35.67682, 40) },
  ];

  const busStops = [
    { rid: rid('stop-toei-to05'), nameJa: '都営バス 都05・東京駅丸の内南口', routes: ['都05-1', '都05-2'], lat: 35.67985, lon: 139.76395 },
    { rid: rid('stop-toei-higashi43'), nameJa: '都営バス 東43・東京駅丸の内北口', routes: ['東43'], lat: 35.6831, lon: 139.7647 },
    { rid: rid('stop-marunouchi-shuttle'), nameJa: '丸の内シャトル・丸ビル前', routes: ['丸の内シャトル'], lat: 35.6812, lon: 139.7629 },
    { rid: rid('stop-bt-yaesu'), nameJa: 'バスターミナル東京八重洲', routes: ['高速・空港連絡'], lat: 35.67975, lon: 139.76985 },
  ];

  const loadingAndParkingBays = [
    { rid: rid('bay-midtown-yaesu-load'), nameJa: '東京ミッドタウン八重洲 地下荷捌場', kind: 'loading-bay', lat: 35.6798, lon: 139.7701 },
    { rid: rid('bay-yaechika-parking'), nameJa: '八重洲地下駐車場入口', kind: 'underground-parking', lat: 35.6803, lon: 139.7707 },
    { rid: rid('bay-marubiru-load'), nameJa: '丸ビル 搬入車両待機所', kind: 'loading-bay', lat: 35.6814, lon: 139.7631 },
  ];

  const buildingEquipmentPins = [
    { rid: rid('eq-yaechika-ev-01'), nameJa: 'ヤエチカ地下 EV 充電器 #1', equipmentKind: 'ev-charger', lat: 35.6802, lon: 139.7704 },
    { rid: rid('eq-marubiru-gen-01'), nameJa: '丸ビル 非常用発電設備', equipmentKind: 'emergency-generator', lat: 35.6811, lon: 139.7635 },
    { rid: rid('eq-tokyo-substation-01'), nameJa: '東京駅丸の内 地下変電設備', equipmentKind: 'substation', lat: 35.6816, lon: 139.7651 },
    { rid: rid('eq-kitte-elev-01'), nameJa: 'JPタワー バリアフリー EV', equipmentKind: 'elevator', lat: 35.6797, lon: 139.7646 },
    { rid: rid('eq-yaesu-fire-01'), nameJa: '八重洲地下街 消防用設備制御盤', equipmentKind: 'fire-safety', lat: 35.6808, lon: 139.7699 },
  ];

  const featureCount =
    undergroundPassages.length
    + intersections.length
    + busStops.length
    + loadingAndParkingBays.length
    + buildingEquipmentPins.length;

  return {
    featureCount,
    linkCount: undergroundPassages.reduce((acc, p) => acc + p.linkedMeshRids.length, 0),
    payload: {
      schema: 'yataverse.sub-earth-bridge.l-25-tokyo-block-underground/v1',
      tileId: 'bridge-l-25-tokyo-block-underground',
      scaleId: 'L-2.5',
      tileKind: 'geometry-3d',
      bbox: TOKYO_BLOCK_UNDERGROUND_BBOX,
      h3Resolution: 10,
      h3Index: '8a2f5a324877fff',
      piiGateStatus: 'not-applicable-cadastre',
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      weatherShiftNote: UNDERGROUND_WEATHER_SHIFT_NOTE,
      undergroundPassages,
      intersections,
      busStops,
      loadingAndParkingBays,
      buildingEquipmentPins,
    },
  };
}

export function computeDeterministicPhase5BridgeTiles(): BuiltBridgeTile[] {
  const specs: Array<{
    id: BridgeTileId;
    scaleId: BridgeScaleId;
    h3Resolution: number;
    h3Index: string;
    bbox: SubEarthBbox;
    license: string;
    sourceProvenance: string;
    built: { payload: Record<string, unknown>; featureCount: number; linkCount: number };
  }> = [
    {
      id: 'bridge-l05-orbital-atmosphere',
      scaleId: 'L0.5',
      h3Resolution: 1,
      h3Index: '812f5ffffffffff',
      bbox: GLOBAL_ORBITAL_BBOX,
      license: 'Public Official Reference / Open Orbital Shell & JMA Synoptic Geometry (commercialOk)',
      sourceProvenance: 'LEO ISS / QZSS / Himawari-9 GEO orbital shell rings and Japan synoptic weather/typhoon corridor geometry',
      built: buildL05OrbitalAtmosphere(),
    },
    {
      id: 'bridge-l-05-japan-archipelago',
      scaleId: 'L-0.5',
      h3Resolution: 3,
      h3Index: '832f5afffffffff',
      bbox: JAPAN_ARCHIPELAGO_BBOX,
      license: 'Public Official Reference / Open National Rail & Expressway Corridors (commercialOk)',
      sourceProvenance: 'Japan 7 regional hub anchors, 4 Shinkansen trunks, 3 expressways, and Kanto-Chubu-Kansai corridors',
      built: buildL05JapanArchipelago(),
    },
    {
      id: 'bridge-l-15-central-tokyo-ward',
      scaleId: 'L-1.5',
      h3Resolution: 8,
      h3Index: '882f5a3249fffff',
      bbox: CENTRAL_TOKYO_WARD_BBOX,
      license: 'Open Metadata / MLIT Stat Baseline k>=15 Anonymized Human Flow (commercialOk, piiExcluded=true)',
      sourceProvenance: 'Central Tokyo 5 wards, 10 k>=15 250m anonymized human-flow meshes, 6 event venues, district massing envelopes',
      built: buildL15CentralTokyoWard(),
    },
    {
      id: 'bridge-l-25-tokyo-block-underground',
      scaleId: 'L-2.5',
      h3Resolution: 10,
      h3Index: '8a2f5a324877fff',
      bbox: TOKYO_BLOCK_UNDERGROUND_BBOX,
      license: 'Open Metadata / Tokyo Station Underground & Street Equipment Descriptors (commercialOk, piiExcluded=true)',
      sourceProvenance: '5 underground passages (Yaechika / Marunouchi / Gyoko / Otemachi / Gransta), 4 intersections, 4 bus stops, loading bays, equipment pins',
      built: buildL25TokyoBlockUnderground(),
    },
  ];

  return specs.map((spec) => {
    const raw = new TextEncoder().encode(JSON.stringify(spec.built.payload));
    const gz = deterministicGzipAndCid(raw);
    if (gz.compressedBytes >= MAX_BRIDGE_TILE_GZIP_BYTES) {
      throw new Error(`bridge-tile-too-large: ${spec.id} compressedBytes=${gz.compressedBytes} >= ${MAX_BRIDGE_TILE_GZIP_BYTES}`);
    }
    return {
      id: spec.id,
      scaleId: spec.scaleId,
      tileKind: 'geometry-3d',
      h3Resolution: spec.h3Resolution,
      h3Index: spec.h3Index,
      bbox: spec.bbox,
      piiGateStatus: 'not-applicable-cadastre',
      license: spec.license,
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      payloadRetentionMode: 'commercial-ok-body',
      sourceProvenance: spec.sourceProvenance,
      featureCount: spec.built.featureCount,
      linkCount: spec.built.linkCount,
      rawBytes: gz.rawBytes,
      rawSha256: gz.rawSha256,
      gzipBytes: gz.gzipBytes,
      compressedBytes: gz.compressedBytes,
      compressedSha256: gz.compressedSha256,
      cid: gz.cid,
      url: gz.url,
      payload: spec.built.payload,
    };
  });
}

// ── Dynamic Urban & Mobility Snapshot (5th pinned block) ──

export const DEFAULT_OFFLINE_JMA_WEATHER: JmaTokyoWeatherObservation = Object.freeze({
  rid: rid('weather-jma-tokyo-44132'),
  kotobaType: ':weather/JmaObservation',
  stationId: JMA_AMEDAS_TOKYO_STATION_ID,
  stationNameJa: '東京（千代田区北の丸公園）',
  publishingOffice: '気象庁',
  observedAt: '2026-12-31T14:10:00.000Z',
  forecastReportedAt: '2026-12-31T08:00:00.000Z',
  tempC: 4.5,
  humidityPct: 91,
  pressureHpa: 1000,
  precipitationMmH: 0,
  precipitation10mMm: 0,
  windSpeedMs: 1.6,
  windDirection16: 15,
  gustMs: 5.6,
  weatherCode: '214',
  weatherText: 'くもり 夜 雨',
  windForecastText: '北の風',
  forecastMinMaxTempC: Object.freeze(['4', '15']),
  warningLevel: 'none',
  warningTexts: Object.freeze([]),
  rainShiftToUndergroundRecommended: false,
  epistemicStatus: 'observed',
  dataOrigin: 'jma-public-bosai-json',
  piiExcluded: true,
  commercialOk: true,
  licenseVerified: true,
  sourceUrl: JMA_TOKYO_FORECAST_URL,
});

export function buildDynamicMobilitySnapshot(
  weather: JmaTokyoWeatherObservation = DEFAULT_OFFLINE_JMA_WEATHER,
  observedAt: string = weather.observedAt,
): BuiltDynamicSnapshot {
  const humanFlowMeshes = buildHumanFlowMeshes();
  const undergroundPassages = buildUndergroundPassages();

  const stationRidershipFlows: StationRidershipFlow[] = [
    {
      rid: rid('ridership-jr-tokyo'),
      kotobaType: ':flow/StationRidershipFlow',
      stationNameJa: 'JR東京駅（在来線）',
      operatorRid: rid('corp-jr-east'),
      dailyPassengersEstimate: 418000,
      peakHourSharePct: 16.5,
      kAnonymityMin: HUMAN_FLOW_K_ANONYMITY_MIN,
      individualTrackingForbidden: true,
      dataOrigin: 'mlit-stat-baseline',
      piiExcluded: true,
      epistemicStatus: 'observed',
    },
    {
      rid: rid('ridership-shinkansen-tokyo'),
      kotobaType: ':flow/StationRidershipFlow',
      stationNameJa: '東海道新幹線 東京駅',
      operatorRid: rid('corp-jr-central'),
      dailyPassengersEstimate: 102000,
      peakHourSharePct: 11.2,
      kAnonymityMin: HUMAN_FLOW_K_ANONYMITY_MIN,
      individualTrackingForbidden: true,
      dataOrigin: 'mlit-stat-baseline',
      piiExcluded: true,
      epistemicStatus: 'observed',
    },
    {
      rid: rid('ridership-metro-tokyo'),
      kotobaType: ':flow/StationRidershipFlow',
      stationNameJa: '東京メトロ丸ノ内線 東京駅',
      operatorRid: rid('corp-jr-east'),
      dailyPassengersEstimate: 165000,
      peakHourSharePct: 18.0,
      kAnonymityMin: HUMAN_FLOW_K_ANONYMITY_MIN,
      individualTrackingForbidden: true,
      dataOrigin: 'mlit-stat-baseline',
      piiExcluded: true,
      epistemicStatus: 'observed',
    },
  ];

  const trafficLinks: RoadLinkTelemetry[] = [
    { rid: rid('traffic-sotobori-nb'), kotobaType: ':traffic/RoadLinkTelemetry', labelJa: '外堀通り（北行・八重洲口前）', roadRid: rid('road-sotobori-dori'), direction: 'NB', lat: 35.6806, lon: 139.7689, volumeVehPerHour: 1620, avgSpeedKmH: 22.4, heavyVehicleRatioPct: 11.8, congestionIndex: 0.62, weightLimitTons: 20, laneClosureActive: true, linkedStatuteRids: [rid('statute-rta-art77'), rid('statute-vcl-art3')], dataOrigin: 'mlit-stat-baseline', epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('traffic-sotobori-sb'), kotobaType: ':traffic/RoadLinkTelemetry', labelJa: '外堀通り（南行・八重洲二丁目）', roadRid: rid('road-sotobori-dori'), direction: 'SB', lat: 35.6791, lon: 139.7682, volumeVehPerHour: 1510, avgSpeedKmH: 24.1, heavyVehicleRatioPct: 12.6, congestionIndex: 0.58, weightLimitTons: 20, laneClosureActive: true, linkedStatuteRids: [rid('statute-rta-art77'), rid('statute-vcl-art3')], dataOrigin: 'mlit-stat-baseline', epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('traffic-gyoko'), kotobaType: ':traffic/RoadLinkTelemetry', labelJa: '行幸通り（丸の内中央口側）', roadRid: rid('road-gyoko-dori'), direction: 'EW', lat: 35.6815, lon: 139.7625, volumeVehPerHour: 480, avgSpeedKmH: 29.0, heavyVehicleRatioPct: 3.2, congestionIndex: 0.24, weightLimitTons: 20, laneClosureActive: false, linkedStatuteRids: [rid('statute-rta-art4')], dataOrigin: 'mlit-stat-baseline', epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('traffic-eitai'), kotobaType: ':traffic/RoadLinkTelemetry', labelJa: '永代通り（大手町〜呉服橋）', roadRid: rid('road-eitai-dori'), direction: 'EW', lat: 35.6842, lon: 139.7664, volumeVehPerHour: 1890, avgSpeedKmH: 26.5, heavyVehicleRatioPct: 9.4, congestionIndex: 0.55, weightLimitTons: 25, laneClosureActive: false, linkedStatuteRids: [rid('statute-vcl-art3'), rid('statute-road-act-art32')], dataOrigin: 'mlit-stat-baseline', epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('traffic-yaesu'), kotobaType: ':traffic/RoadLinkTelemetry', labelJa: '八重洲通り（中央区間）', roadRid: rid('road-yaesu-dori'), direction: 'EW', lat: 35.68, lon: 139.7706, volumeVehPerHour: 1340, avgSpeedKmH: 20.8, heavyVehicleRatioPct: 10.5, congestionIndex: 0.64, weightLimitTons: 20, laneClosureActive: false, linkedStatuteRids: [rid('statute-rta-art44-45'), rid('statute-vcl-art3')], dataOrigin: 'mlit-stat-baseline', epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('traffic-naka-dori'), kotobaType: ':traffic/RoadLinkTelemetry', labelJa: '丸の内仲通り（歩行者時間規制区間）', roadRid: rid('road-marunouchi-naka-dori'), direction: 'NS', lat: 35.6805, lon: 139.7626, volumeVehPerHour: 110, avgSpeedKmH: 14.2, heavyVehicleRatioPct: 1.5, congestionIndex: 0.18, weightLimitTons: 12, laneClosureActive: false, linkedStatuteRids: [rid('statute-rta-art4'), rid('statute-rta-art44-45')], dataOrigin: 'mlit-stat-baseline', epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('traffic-uchibori'), kotobaType: ':traffic/RoadLinkTelemetry', labelJa: '内堀通り（皇居前）', roadRid: rid('road-uchibori-dori'), direction: 'NS', lat: 35.6812, lon: 139.7592, volumeVehPerHour: 2140, avgSpeedKmH: 34.8, heavyVehicleRatioPct: 6.1, congestionIndex: 0.42, weightLimitTons: 25, laneClosureActive: false, linkedStatuteRids: [rid('statute-rta-art4')], dataOrigin: 'mlit-stat-baseline', epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('traffic-harumi'), kotobaType: ':traffic/RoadLinkTelemetry', labelJa: '晴海通り（有楽町〜銀座）', roadRid: rid('road-harumi-dori'), direction: 'EW', lat: 35.6746, lon: 139.7642, volumeVehPerHour: 1760, avgSpeedKmH: 21.5, heavyVehicleRatioPct: 7.3, congestionIndex: 0.67, weightLimitTons: 20, laneClosureActive: false, linkedStatuteRids: [rid('statute-rta-art44-45')], dataOrigin: 'mlit-stat-baseline', epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('traffic-chuo'), kotobaType: ':traffic/RoadLinkTelemetry', labelJa: '中央通り（日本橋〜京橋）', roadRid: rid('road-sotobori-dori'), direction: 'NS', lat: 35.6798, lon: 139.7728, volumeVehPerHour: 1420, avgSpeedKmH: 23.0, heavyVehicleRatioPct: 6.8, congestionIndex: 0.51, weightLimitTons: 20, laneClosureActive: false, linkedStatuteRids: [rid('statute-rta-art4')], dataOrigin: 'mlit-stat-baseline', epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('traffic-kajibashi'), kotobaType: ':traffic/RoadLinkTelemetry', labelJa: '鍛冶橋通り（東京国際フォーラム前）', roadRid: rid('road-sotobori-dori'), direction: 'EW', lat: 35.6768, lon: 139.7675, volumeVehPerHour: 1180, avgSpeedKmH: 25.2, heavyVehicleRatioPct: 8.2, congestionIndex: 0.45, weightLimitTons: 20, laneClosureActive: false, linkedStatuteRids: [rid('statute-vcl-art3')], dataOrigin: 'mlit-stat-baseline', epistemicStatus: 'observed', piiExcluded: true },
  ];

  const events: UrbanEventRecord[] = [
    {
      rid: rid('event-naka-dori-urban-terrace'),
      kotobaType: ':event/StreetRegulation',
      labelJa: '丸の内仲通りアーバンテラス歩行者専用時間規制',
      labelEn: 'Marunouchi Naka-dori Urban Terrace Pedestrian Zone',
      venueJa: '丸の内仲通り',
      lat: 35.6805,
      lon: 139.7626,
      validFrom: '2026-01-01T02:00:00.000Z',
      validTo: '2027-12-31T06:00:00.000Z',
      scheduleRule: 'DAILY 11:00-15:00 JST (pedestrian priority)',
      expectedAttendance: 3200,
      linkedMeshRids: [rid('flow-mesh-marunouchi')],
      linkedRoadLinkRids: [rid('traffic-naka-dori')],
      linkedStatuteRids: [rid('statute-rta-art4'), rid('statute-rta-art44-45')],
      epistemicStatus: 'observed',
      piiExcluded: true,
    },
    {
      rid: rid('event-tokyo-intl-forum-expo'),
      kotobaType: ':event/PublicEvent',
      labelJa: '東京国際フォーラム 大規模展示会・催事',
      labelEn: 'Tokyo International Forum Major Exhibition',
      venueJa: '東京国際フォーラム',
      lat: 35.6769,
      lon: 139.7638,
      validFrom: '2026-12-30T00:00:00.000Z',
      validTo: '2027-01-03T12:00:00.000Z',
      scheduleRule: 'Event hall peak ingress/egress',
      expectedAttendance: 4800,
      linkedMeshRids: [rid('flow-mesh-yurakucho'), rid('flow-mesh-marunouchi')],
      linkedRoadLinkRids: [rid('traffic-kajibashi'), rid('traffic-harumi')],
      linkedStatuteRids: [rid('statute-fire-art17'), rid('statute-rta-art77')],
      epistemicStatus: 'observed',
      piiExcluded: true,
    },
    {
      rid: rid('event-yaesu-night-delivery'),
      kotobaType: ':event/StreetRegulation',
      labelJa: '八重洲二丁目工事 夜間搬入規制',
      labelEn: 'Yaesu 2-Chome Redevelopment Night Delivery Regulation',
      venueJa: '八重洲二丁目中地区再開発前面',
      lat: 35.6789,
      lon: 139.7695,
      validFrom: '2026-04-01T13:00:00.000Z',
      validTo: '2027-03-31T20:00:00.000Z',
      scheduleRule: 'NIGHT 22:00-05:00 JST heavy haulage gate',
      expectedAttendance: 65,
      linkedMeshRids: [rid('flow-mesh-yaesu')],
      linkedRoadLinkRids: [rid('traffic-sotobori-nb'), rid('traffic-sotobori-sb')],
      linkedStatuteRids: [rid('statute-rta-art77'), rid('statute-vcl-art3')],
      epistemicStatus: 'observed',
      piiExcluded: true,
    },
    {
      rid: rid('event-tokyo-station-rush-peak'),
      kotobaType: ':event/PublicEvent',
      labelJa: '東京駅 新幹線・山手線ラッシュ時間帯ピーク',
      labelEn: 'Tokyo Station Rail & Shinkansen Peak Commute',
      venueJa: '東京駅丸の内・八重洲コンコース',
      lat: 35.6812,
      lon: 139.7671,
      validFrom: '2026-01-01T00:00:00.000Z',
      validTo: '2027-12-31T23:59:59.000Z',
      scheduleRule: 'WEEKDAY 08:00-09:30 & 18:00-19:30 JST',
      expectedAttendance: 68500,
      linkedMeshRids: [rid('flow-mesh-marunouchi'), rid('flow-mesh-yaesu'), rid('flow-mesh-otemachi')],
      linkedRoadLinkRids: [rid('traffic-gyoko'), rid('traffic-sotobori-nb')],
      linkedStatuteRids: [rid('statute-fire-art17')],
      epistemicStatus: 'observed',
      piiExcluded: true,
    },
  ];

  // 4 UNSPSC v26 Part Components
  const parts: VehiclePartComponentRecord[] = [
    { rid: rid('part-unspsc-25172500'), kotobaType: ':vehicle/PartComponent', unspscCode: '25172500', unspscHierarchy: '25 > 2517 > 251725 > 25172500', labelJa: '商業車・大型車両用タイヤ', labelEn: 'Commercial Vehicle Tires (UNSPSC 25172500)', supplierCorporateRid: rid('corp-bridgestone'), epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('part-unspsc-26111700'), kotobaType: ':vehicle/PartComponent', unspscCode: '26111700', unspscHierarchy: '26 > 2611 > 261117 > 26111700', labelJa: 'リチウムイオン駆動電池パック', labelEn: 'EV/HEV Traction Battery Pack (UNSPSC 26111700)', supplierCorporateRid: rid('corp-denso'), epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('part-unspsc-25171700'), kotobaType: ':vehicle/PartComponent', unspscCode: '25171700', unspscHierarchy: '25 > 2517 > 251717 > 25171700', labelJa: '空圧・回生ブレーキシステム', labelEn: 'Brake System Assembly (UNSPSC 25171700)', supplierCorporateRid: rid('corp-denso'), epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('part-unspsc-32151700'), kotobaType: ':vehicle/PartComponent', unspscCode: '32151700', unspscHierarchy: '32 > 3215 > 321517 > 32151700', labelJa: '車両制御 ECU / インバータ装置', labelEn: 'Vehicle Control ECU / Inverter (UNSPSC 32151700)', supplierCorporateRid: rid('corp-hitachi'), epistemicStatus: 'observed', piiExcluded: true },
  ];

  // 7 Real Vehicle Models
  const vehicleModels: VehicleModelRecord[] = [
    { rid: rid('model-hino-blueribbon-hev'), kotobaType: ':vehicle/VehicleModel', labelJa: '日野ブルーリボンハイブリッド（2SG-HL2ANBP）', labelEn: 'Hino Blue Ribbon Hybrid (2SG-HL2ANBP)', modelCode: '2SG-HL2ANBP', oemCorporateRid: rid('corp-hino'), powertrain: 'HEV', lengthM: 10.52, widthM: 2.48, heightM: 3.19, gvwTons: 14.3, co2GPerKm: 520, exceedsGeneralHeightLimit: false, partRids: [rid('part-unspsc-25172500'), rid('part-unspsc-26111700'), rid('part-unspsc-25171700'), rid('part-unspsc-32151700')], recallRids: [rid('recall-hino-brake-ref')], statuteRids: [rid('statute-rvva-art63-2'), rid('statute-vcl-art3'), rid('statute-air-art18')], epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('model-jr-e235'), kotobaType: ':vehicle/VehicleModel', labelJa: 'JR東日本 E235系（山手線電車）', labelEn: 'JR East E235 Series EMU', modelCode: 'E235-0', oemCorporateRid: rid('corp-jr-east'), powertrain: 'EMU', lengthM: 20.0, widthM: 2.95, heightM: 3.98, gvwTons: 31.2, co2GPerKm: 0, exceedsGeneralHeightLimit: false, partRids: [rid('part-unspsc-32151700'), rid('part-unspsc-25171700')], recallRids: [], statuteRids: [rid('statute-fire-art17')], epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('model-n700s'), kotobaType: ':vehicle/VehicleModel', labelJa: '東海道新幹線 N700S（16両編成）', labelEn: 'Tokaido Shinkansen N700S', modelCode: 'N700S', oemCorporateRid: rid('corp-jr-central'), powertrain: 'EMU', lengthM: 25.0, widthM: 3.36, heightM: 3.6, gvwTons: 44.5, co2GPerKm: 0, exceedsGeneralHeightLimit: false, partRids: [rid('part-unspsc-32151700'), rid('part-unspsc-25171700'), rid('part-unspsc-26111700')], recallRids: [], statuteRids: [rid('statute-fire-art17')], epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('model-toyota-dyna-ev'), kotobaType: ':vehicle/VehicleModel', labelJa: 'トヨタ・ダイナ/プロエース EV 配送トラック', labelEn: 'Toyota Dyna / Proace EV Delivery Reference', modelCode: 'DYNA-EV-REF', oemCorporateRid: rid('corp-toyota'), powertrain: 'BEV', lengthM: 4.99, widthM: 1.88, heightM: 2.18, gvwTons: 3.5, co2GPerKm: 0, exceedsGeneralHeightLimit: false, partRids: [rid('part-unspsc-26111700'), rid('part-unspsc-25172500'), rid('part-unspsc-32151700')], recallRids: [rid('recall-toyota-ecu-ref')], statuteRids: [rid('statute-rvva-art63-2'), rid('statute-vcl-art3'), rid('statute-air-art18')], epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('model-isuzu-giga-dump'), kotobaType: ':vehicle/VehicleModel', labelJa: 'いすゞ ギガ 大型ダンプ（2PG-CXZ77CT）', labelEn: 'Isuzu Giga Heavy Dump Truck (2PG-CXZ77CT)', modelCode: '2PG-CXZ77CT', oemCorporateRid: rid('corp-isuzu'), powertrain: 'ICE', lengthM: 7.76, widthM: 2.49, heightM: 3.28, gvwTons: 22.0, co2GPerKm: 980, exceedsGeneralHeightLimit: false, partRids: [rid('part-unspsc-25172500'), rid('part-unspsc-25171700'), rid('part-unspsc-32151700')], recallRids: [rid('recall-isuzu-tire-brake-ref')], statuteRids: [rid('statute-rvva-art63-2'), rid('statute-vcl-art3'), rid('statute-air-art18')], epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('model-fuso-ecanter'), kotobaType: ':vehicle/VehicleModel', labelJa: '三菱ふそう eCanter 電気小型トラック', labelEn: 'Mitsubishi Fuso eCanter EV Truck', modelCode: 'ZAB-FEAV20', oemCorporateRid: rid('corp-mitsubishi-fuso'), powertrain: 'BEV', lengthM: 5.99, widthM: 2.13, heightM: 2.86, gvwTons: 7.5, co2GPerKm: 0, exceedsGeneralHeightLimit: false, partRids: [rid('part-unspsc-26111700'), rid('part-unspsc-25172500'), rid('part-unspsc-25171700'), rid('part-unspsc-32151700')], recallRids: [rid('recall-fuso-battery-ref')], statuteRids: [rid('statute-rvva-art63-2'), rid('statute-vcl-art3'), rid('statute-air-art18')], epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('model-byd-k8'), kotobaType: ':vehicle/VehicleModel', labelJa: 'BYD K8 電気大型バス（丸の内シャトル仕様）', labelEn: 'BYD K8 Electric Shuttle Bus', modelCode: 'BYD-K8-EV', oemCorporateRid: rid('corp-hinomaru'), powertrain: 'BEV', lengthM: 10.5, widthM: 2.5, heightM: 3.3, gvwTons: 15.8, co2GPerKm: 0, exceedsGeneralHeightLimit: false, partRids: [rid('part-unspsc-26111700'), rid('part-unspsc-25172500'), rid('part-unspsc-32151700')], recallRids: [], statuteRids: [rid('statute-rvva-art63-2'), rid('statute-vcl-art3')], epistemicStatus: 'observed', piiExcluded: true },
  ];

  // 4 MLIT Public Recall Reference Records
  const recalls: VehicleRecallNoticeRecord[] = [
    { rid: rid('recall-hino-brake-ref'), kotobaType: ':vehicle/RecallNotice', recallRef: 'MLIT-RECALL-REF-HINO-HL2', labelJa: '日野ブルーリボン系 ブレーキ・ECU 点検参照（国交省届出制度）', modelRid: rid('model-hino-blueribbon-hev'), oemCorporateRid: rid('corp-hino'), partRid: rid('part-unspsc-25171700'), issuedDate: '2025-11-18', severity: 'remedy-required', summaryJa: '道路運送車両法第63条の2に基づく公開リコール届出制度のメタデータ参照。', statuteRid: rid('statute-rvva-art63-2'), dataOrigin: 'mlit-recall-public-ref', epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('recall-isuzu-tire-brake-ref'), kotobaType: ':vehicle/RecallNotice', recallRef: 'MLIT-RECALL-REF-ISUZU-CXZ', labelJa: 'いすゞ ギガ系 制動装置・タイヤ周辺点検参照', modelRid: rid('model-isuzu-giga-dump'), oemCorporateRid: rid('corp-isuzu'), partRid: rid('part-unspsc-25172500'), issuedDate: '2026-02-12', severity: 'remedy-required', summaryJa: '大型ダンプ車両の制動系および保安基準適合確認の公開リコール参照。', statuteRid: rid('statute-rvva-art63-2'), dataOrigin: 'mlit-recall-public-ref', epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('recall-fuso-battery-ref'), kotobaType: ':vehicle/RecallNotice', recallRef: 'MLIT-RECALL-REF-FUSO-ECNT', labelJa: '三菱ふそう eCanter 駆動電池 ECU 更新参照', modelRid: rid('model-fuso-ecanter'), oemCorporateRid: rid('corp-mitsubishi-fuso'), partRid: rid('part-unspsc-26111700'), issuedDate: '2026-06-04', severity: 'advisory', summaryJa: 'EV トラック駆動電池制御ソフトウェア点検の公開改善対策参照。', statuteRid: rid('statute-rvva-art63-2'), dataOrigin: 'mlit-recall-public-ref', epistemicStatus: 'observed', piiExcluded: true },
    { rid: rid('recall-toyota-ecu-ref'), kotobaType: ':vehicle/RecallNotice', recallRef: 'MLIT-RECALL-REF-TYT-EVECU', labelJa: 'トヨタ商用 EV 制御 ECU 保安点検参照', modelRid: rid('model-toyota-dyna-ev'), oemCorporateRid: rid('corp-toyota'), partRid: rid('part-unspsc-32151700'), issuedDate: '2026-03-21', severity: 'advisory', summaryJa: '車両制御 ECU に関する公開リコール・サービスキャンペーン制度参照。', statuteRid: rid('statute-rvva-art63-2'), dataOrigin: 'mlit-recall-public-ref', epistemicStatus: 'observed', piiExcluded: true },
  ];

  // 4 Transit Vehicles + 2 PII-redacted CV Vehicle Hypotheses (Murakumo Qwen4 falsifiers)
  const vehicles: DynamicVehicleRecord[] = [
    { rid: rid('vehicle-toei-bus-to05'), kotobaType: ':mobility/TransitVehicle', labelJa: '都営バス 都05-1 系統（日野ブルーリボンハイブリッド）', labelEn: 'Toei Bus To05-1 (Hino Blue Ribbon Hybrid)', vehicleClass: 'bus', modelRid: rid('model-hino-blueribbon-hev'), operatorRid: rid('corp-hino'), roadLinkRid: rid('traffic-harumi'), lat: 35.67985, lon: 139.76395, headingDeg: 185, speedKmH: 18.0, piiPlateRedacted: true, containsPrivatePlatePii: false, epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'tokyo-public-transit-baseline' },
    { rid: rid('vehicle-jr-yamanote-e235'), kotobaType: ':mobility/TransitVehicle', labelJa: 'JR 山手線 E235系 編成', labelEn: 'JR Yamanote Line E235 Series', vehicleClass: 'rail', modelRid: rid('model-jr-e235'), operatorRid: rid('corp-jr-east'), roadLinkRid: null, lat: 35.6812, lon: 139.7666, headingDeg: 17, speedKmH: 48.0, piiPlateRedacted: true, containsPrivatePlatePii: false, epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'jr-east-timetable-baseline' },
    { rid: rid('vehicle-tokaido-n700s'), kotobaType: ':mobility/TransitVehicle', labelJa: '東海道新幹線 N700S 編成', labelEn: 'Tokaido Shinkansen N700S', vehicleClass: 'shinkansen', modelRid: rid('model-n700s'), operatorRid: rid('corp-jr-central'), roadLinkRid: null, lat: 35.6811, lon: 139.7673, headingDeg: 197, speedKmH: 65.0, piiPlateRedacted: true, containsPrivatePlatePii: false, epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'jr-central-timetable-baseline' },
    { rid: rid('vehicle-marunouchi-shuttle-k8'), kotobaType: ':mobility/TransitVehicle', labelJa: '丸の内シャトル 電気バス（BYD K8）', labelEn: 'Marunouchi Shuttle Electric Bus (BYD K8)', vehicleClass: 'ev-shuttle', modelRid: rid('model-byd-k8'), operatorRid: rid('corp-hinomaru'), roadLinkRid: rid('traffic-naka-dori'), lat: 35.6812, lon: 139.7629, headingDeg: 17, speedKmH: 14.0, piiPlateRedacted: true, containsPrivatePlatePii: false, epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'hinomaru-shuttle-baseline' },
    {
      rid: rid('vehicle-hyp-yaesu-dump'),
      kotobaType: ':keshiki/DetectedVehicleHypothesis',
      labelJa: '八重洲現場 大型ダンプ車両 [hypothesis]',
      labelEn: 'Yaesu Redevelopment Large Dump Truck [hypothesis]',
      vehicleClass: 'dump-truck',
      modelRid: rid('model-isuzu-giga-dump'),
      operatorRid: rid('corp-isuzu'),
      roadLinkRid: rid('traffic-sotobori-nb'),
      lat: 35.67905,
      lon: 139.76895,
      headingDeg: 18,
      speedKmH: 16.5,
      piiPlateRedacted: true,
      containsPrivatePlatePii: false,
      detectedByCv: true,
      epistemicStatus: 'hypothesis',
      observedPromotionForbidden: true,
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      verdictProhibited: true,
      promptSha256: PHASE5_MURAKUMO_HYPOTHESIS_PROMPT_SHA256,
      summary: 'Hypothesis: A large dump truck of the Isuzu Giga class is observed operating in the Yaesu 2-chome area, consistent with heavy haulage activity associated with the Yaesu 2-chome redevelopment site.',
      falsifiers: [
        'The vehicle is visibly smaller than a heavy-duty dump truck chassis (e.g., a medium-duty box truck or light commercial van) or lacks a visible hydraulic tipping bed.',
        'The vehicle is observed traveling through Yaesu 2-chome streets without any visible construction-site signage, haulage permit placard, or proximity to active redevelopment fencing or earth-moving equipment.',
      ],
      piiExcluded: true,
      sourceRef: 'keshiki:vehicle-cv-hypothesis/murakumo-qwen4',
    },
    {
      rid: rid('vehicle-hyp-sotobori-ev-truck'),
      kotobaType: ':keshiki/DetectedVehicleHypothesis',
      labelJa: '外堀通り 配送 EV トラック [hypothesis]',
      labelEn: 'Sotobori-dori Delivery EV Truck [hypothesis]',
      vehicleClass: 'ev-delivery-truck',
      modelRid: rid('model-fuso-ecanter'),
      operatorRid: rid('corp-mitsubishi-fuso'),
      roadLinkRid: rid('traffic-sotobori-sb'),
      lat: 35.6801,
      lon: 139.7685,
      headingDeg: 198,
      speedKmH: 20.0,
      piiPlateRedacted: true,
      containsPrivatePlatePii: false,
      detectedByCv: true,
      epistemicStatus: 'hypothesis',
      observedPromotionForbidden: true,
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      verdictProhibited: true,
      promptSha256: PHASE5_MURAKUMO_HYPOTHESIS_PROMPT_SHA256,
      summary: 'Hypothesis: A delivery EV truck of the Mitsubishi Fuso eCanter class is observed on Sotobori-dori, consistent with urban last-mile logistics curb delivery operations.',
      falsifiers: [
        'The vehicle has a visible internal-combustion engine exhaust pipe or fuel-filler cap, contradicting its classification as a battery-electric vehicle.',
        'The vehicle is observed parked or idling on the main Sotobori-dori travel lanes rather than at a designated curb-side loading bay or delivery stop zone.',
      ],
      piiExcluded: true,
      sourceRef: 'keshiki:vehicle-cv-hypothesis/murakumo-qwen4',
    },
  ];
  for (const v of vehicles) {
    validateDynamicVehicleRecord(v);
  }

  // 10 Verified 13-digit NTA Corporate Numbers (Wikidata P3225 + check-digit verified)
  const corporates: DynamicMobilityGraphNode[] = [
    { rid: rid('corp-hino'), domain: 'corporate', kotobaType: ':corp/CorporateEntity', labelJa: '日野自動車株式会社', labelEn: 'Hino Motors, Ltd.', summary: '大型バス・トラック OEM（ブルーリボンハイブリッド等）', corporateNumber: '8013401000626', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'nta-jcn+wikidata:Q867667', license: 'Public Official Corporate Number (NTA)' },
    { rid: rid('corp-isuzu'), domain: 'corporate', kotobaType: ':corp/CorporateEntity', labelJa: 'いすゞ自動車株式会社', labelEn: 'Isuzu Motors Limited', summary: '大型ダンプ・商用トラック OEM（ギガ等）', corporateNumber: '5010701000904', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'nta-jcn+wikidata:Q29803', license: 'Public Official Corporate Number (NTA)' },
    { rid: rid('corp-mitsubishi-fuso'), domain: 'corporate', kotobaType: ':corp/CorporateEntity', labelJa: '三菱ふそうトラック・バス株式会社', labelEn: 'Mitsubishi Fuso Truck and Bus Corp.', summary: 'EV 小型トラック OEM（eCanter 等）', corporateNumber: '7020001078696', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'nta-jcn+wikidata:Q1190247', license: 'Public Official Corporate Number (NTA)' },
    { rid: rid('corp-toyota'), domain: 'corporate', kotobaType: ':corp/CorporateEntity', labelJa: 'トヨタ自動車株式会社', labelEn: 'Toyota Motor Corporation', summary: '乗用・商用自動車 OEM', corporateNumber: '1180301018771', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'nta-jcn+wikidata:Q53268', license: 'Public Official Corporate Number (NTA)' },
    { rid: rid('corp-denso'), domain: 'corporate', kotobaType: ':corp/CorporateEntity', labelJa: '株式会社デンソー', labelEn: 'DENSO Corporation', summary: 'Tier1 電動化・制動・制御部品サプライヤー', corporateNumber: '9180301014251', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'nta-jcn+wikidata:Q176508', license: 'Public Official Corporate Number (NTA)' },
    { rid: rid('corp-bridgestone'), domain: 'corporate', kotobaType: ':corp/CorporateEntity', labelJa: '株式会社ブリヂストン', labelEn: 'Bridgestone Corporation', summary: '商業車・大型車両タイヤサプライヤー', corporateNumber: '3010001034943', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'nta-jcn+wikidata:Q179433', license: 'Public Official Corporate Number (NTA)' },
    { rid: rid('corp-hitachi'), domain: 'corporate', kotobaType: ':corp/CorporateEntity', labelJa: '株式会社日立製作所', labelEn: 'Hitachi, Ltd.', summary: '車両制御 ECU・鉄道電機・インフラ制御法人', corporateNumber: '7010001008844', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'nta-jcn+wikidata:Q53238', license: 'Public Official Corporate Number (NTA)' },
    { rid: rid('corp-jr-central'), domain: 'corporate', kotobaType: ':corp/CorporateEntity', labelJa: '東海旅客鉄道株式会社', labelEn: 'Central Japan Railway Company', summary: '東海道新幹線運行・保有法人', corporateNumber: '3180001031569', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'nta-jcn+wikidata:Q513679', license: 'Public Official Corporate Number (NTA)' },
    { rid: rid('corp-hinomaru'), domain: 'corporate', kotobaType: ':corp/CorporateEntity', labelJa: '日の丸自動車興業株式会社', labelEn: 'Hinomaru Jidosha Kogyo Co., Ltd.', summary: '丸の内シャトル電気バス運行事業者', corporateNumber: '3010001027096', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'nta-jcn+wikidata:Q11504641', license: 'Public Official Corporate Number (NTA)' },
    { rid: rid('corp-jr-east'), domain: 'corporate', kotobaType: ':corp/CorporateEntity', labelJa: '東日本旅客鉄道株式会社', labelEn: 'East Japan Railway Company', summary: '東京駅丸の内駅舎・JR在来線運行法人', corporateNumber: '9011001029597', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'nta-jcn', license: 'Public Official Corporate Number (NTA)' },
  ];
  for (const c of corporates) {
    if (!c.corporateNumber || !isValidNtaCorporateNumber(c.corporateNumber)) {
      throw new Error('invalid-nta-jcn: ' + c.rid);
    }
  }

  // 11 Statute Articles covering ALL 9 live e-Gov verified LawIds
  const statutes: DynamicMobilityGraphNode[] = [
    { rid: rid('statute-rvva-art63-2'), domain: 'legal-statute', kotobaType: ':legal/StatuteArticle', labelJa: '道路運送車両法 第63条の2（改善措置の届出・リコール）', labelEn: 'Road Transport Vehicle Act Art. 63-2', summary: '自動車等の保安基準不適合に伴うリコール届出および改善措置義務。', lawId: '326AC0000000185', lawNumber: '昭和二十六年法律第百八十五号', articleRef: '第63条の2', wikiPath: '/objects/tokyo-dynamic-mobility/RecallNotice/mlit-recall-rvva-art63-2', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'egov:lawlists/1', license: 'Official Public Law Metadata (e-Gov)' },
    { rid: rid('statute-vcl-art3'), domain: 'legal-statute', kotobaType: ':legal/StatuteArticle', labelJa: '車両制限令 第3条（車両の幅・重量・高さの最高限度）', labelEn: 'Vehicle Restriction Order Art. 3', summary: '一般的制限値（幅2.5m・総重量20t・高さ3.8m・長さ12m）。', lawId: '336CO0000000265', lawNumber: '昭和三十六年政令第二百六十五号', articleRef: '第3条', wikiPath: '/objects/tokyo-dynamic-mobility/StatuteArticle/vehicle-restriction-order-art3', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'egov:lawlists/1', license: 'Official Public Law Metadata (e-Gov)' },
    { rid: rid('statute-fire-art17'), domain: 'legal-statute', kotobaType: ':legal/StatuteArticle', labelJa: '消防法 第17条（消防用設備等の設置・維持）', labelEn: 'Fire Service Act Art. 17', summary: '地下街・大規模催事施設・駅舎における消防用設備の設置および点検義務。', lawId: '323AC1000000186', lawNumber: '昭和二十三年法律第百八十六号', articleRef: '第17条', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'egov:lawlists/1', license: 'Official Public Law Metadata (e-Gov)' },
    { rid: rid('statute-air-art18'), domain: 'legal-statute', kotobaType: ':legal/StatuteArticle', labelJa: '大気汚染防止法 第19条（自動車排出ガスの許容限度）', labelEn: 'Air Pollution Control Act (Vehicle Emissions)', summary: '自動車排出ガス基準・低排出ガス化およびEV転換の環境法基盤。', lawId: '343AC0000000097', lawNumber: '昭和四十三年法律第九十七号', articleRef: '第19条', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'egov:lawlists/1', license: 'Official Public Law Metadata (e-Gov)' },
    { rid: rid('statute-rta-art4'), domain: 'legal-statute', kotobaType: ':legal/StatuteArticle', labelJa: '道路交通法 第4条（信号・標識の効力）', labelEn: 'Road Traffic Act Art. 4', summary: '公安委員会による交通規制・歩行者専用時間規制の根拠条文。', lawId: '335AC0000000105', lawNumber: '昭和三十五年法律第百五号', articleRef: '第4条', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'egov:lawlists/1', license: 'Official Public Law Metadata (e-Gov)' },
    { rid: rid('statute-rta-art44-45'), domain: 'legal-statute', kotobaType: ':legal/StatuteArticle', labelJa: '道路交通法 第44条・第45条（駐停車禁止）', labelEn: 'Road Traffic Act Art. 44/45', summary: '交差点付近・荷捌規制箇所の駐停車禁止。', lawId: '335AC0000000105', lawNumber: '昭和三十五年法律第百五号', articleRef: '第44条・第45条', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'egov:lawlists/1', license: 'Official Public Law Metadata (e-Gov)' },
    { rid: rid('statute-rta-art77'), domain: 'legal-statute', kotobaType: ':legal/StatuteArticle', labelJa: '道路交通法 第77条（道路の使用の許可）', labelEn: 'Road Traffic Act Art. 77', summary: '工事・催事・夜間搬入時の警察署長道路使用許可義務。', lawId: '335AC0000000105', lawNumber: '昭和三十五年法律第百五号', articleRef: '第77条', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'egov:lawlists/1', license: 'Official Public Law Metadata (e-Gov)' },
    { rid: rid('statute-road-act-art32'), domain: 'legal-statute', kotobaType: ':legal/StatuteArticle', labelJa: '道路法 第32条（道路の占用の許可）', labelEn: 'Road Act Art. 32', summary: '道路占用・地下埋設工事に関する道路管理者許可義務。', lawId: '327AC1000000180', lawNumber: '昭和二十七年法律第百八十号', articleRef: '第32条', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'egov:lawlists/1', license: 'Official Public Law Metadata (e-Gov)' },
    { rid: rid('statute-bsa-art6'), domain: 'legal-statute', kotobaType: ':legal/StatuteArticle', labelJa: '建築基準法 第6条（建築確認）', labelEn: 'Building Standards Act Art. 6', summary: '建築物の確認申請・適合審査義務。', lawId: '325AC0000000201', lawNumber: '昭和二十五年法律第二百一号', articleRef: '第6条', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'egov:lawlists/1', license: 'Official Public Law Metadata (e-Gov)' },
    { rid: rid('statute-cba-art3'), domain: 'legal-statute', kotobaType: ':legal/StatuteArticle', labelJa: '建設業法 第3条（建設業の許可）', labelEn: 'Construction Business Act Art. 3', summary: '建設工事請負の許可要件。', lawId: '324AC0000000100', lawNumber: '昭和二十四年法律第百号', articleRef: '第3条', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'egov:lawlists/1', license: 'Official Public Law Metadata (e-Gov)' },
    { rid: rid('statute-isha-art37'), domain: 'legal-statute', kotobaType: ':legal/StatuteArticle', labelJa: '労働安全衛生法 第37条（特定機械等の製造許可）', labelEn: 'Industrial Safety and Health Act Art. 37', summary: '揚重機等の特定機械検査・許可要件。', lawId: '347AC0000000057', lawNumber: '昭和四十七年法律第五十七号', articleRef: '第37条', epistemicStatus: 'observed', piiExcluded: true, sourceRef: 'egov:lawlists/1', license: 'Official Public Law Metadata (e-Gov)' },
  ];

  // Build normalized graph nodes & edges
  const nodes: DynamicMobilityGraphNode[] = [];
  nodes.push({
    rid: weather.rid,
    domain: 'weather',
    kotobaType: weather.kotobaType,
    labelJa: `東京気象観測 AMeDAS ${weather.stationId}（気象庁）`,
    labelEn: 'JMA Tokyo Weather Observation (AMeDAS 44132)',
    summary: `${weather.weatherText ?? '気象観測'} / 気温 ${weather.tempC ?? 'unmeasured'}C / 降水量 ${weather.precipitationMmH ?? 'unmeasured'}mm/h`,
    lat: 35.6917,
    lon: 139.75,
    wikiPath: '/objects/tokyo-dynamic-mobility/JmaObservation/jma-tokyo-44132',
    epistemicStatus: 'observed',
    piiExcluded: true,
    sourceRef: weather.sourceUrl,
    license: 'Public Official Data (JMA)',
  });

  for (const ev of events) {
    nodes.push({
      rid: ev.rid,
      domain: 'urban-event',
      kotobaType: ev.kotobaType,
      labelJa: ev.labelJa,
      labelEn: ev.labelEn,
      summary: `${ev.venueJa} / ${ev.scheduleRule} / 想定 ${ev.expectedAttendance}`,
      lat: ev.lat,
      lon: ev.lon,
      validFrom: ev.validFrom,
      validTo: ev.validTo,
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: 'tokyo-dynamic-mobility-events',
      license: 'Public Official Reference (commercialOk)',
    });
  }

  for (const m of humanFlowMeshes) {
    nodes.push({
      rid: m.rid,
      domain: 'human-flow',
      kotobaType: m.kotobaType,
      labelJa: `${m.districtJa} 250m 人流メッシュ（k>=15）`,
      labelEn: `${m.districtEn} 250m Anonymized Pedestrian Mesh`,
      summary: `匿名化集計 ${m.aggregateCount} / k>=${m.kAnonymityMin} / 地下割合 ${m.undergroundSharePct}%`,
      lat: m.lat,
      lon: m.lon,
      wikiPath: m.rid.endsWith('marunouchi') ? '/objects/tokyo-dynamic-mobility/PedestrianMeshDensity/marunouchi-yaesu-mesh' : undefined,
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: 'mlit-stat-baseline',
      license: 'Aggregated k>=15 Baseline (commercialOk, piiExcluded=true)',
    });
  }

  for (const ug of undergroundPassages) {
    nodes.push({
      rid: ug.rid,
      domain: 'space-3d',
      kotobaType: ug.kotobaType,
      labelJa: ug.labelJa,
      labelEn: ug.labelEn,
      summary: `${ug.connectedStationArea}（深度 ${ug.depthMeters}m / 荒天時退避対応）`,
      lat: ug.coords[0]![1],
      lon: ug.coords[0]![0],
      wikiPath: ug.rid.endsWith('ug-yaechika') ? '/objects/tokyo-dynamic-mobility/UndergroundPassage/yaechika-underground' : undefined,
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: 'tokyo-underground-network',
      license: 'Open Spatial Reference (commercialOk)',
    });
  }

  for (const tl of trafficLinks) {
    nodes.push({
      rid: tl.rid,
      domain: 'traffic',
      kotobaType: tl.kotobaType,
      labelJa: tl.labelJa,
      labelEn: `Road Link Telemetry (${tl.direction})`,
      summary: `交通量 ${tl.volumeVehPerHour} 台/h・平均 ${tl.avgSpeedKmH}km/h・大型車 ${tl.heavyVehicleRatioPct}%`,
      lat: tl.lat,
      lon: tl.lon,
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: 'mlit-stat-baseline',
      license: 'Public Traffic Statistical Baseline (commercialOk)',
    });
  }

  for (const v of vehicles) {
    if (v.epistemicStatus === 'hypothesis') {
      nodes.push({
        rid: v.rid,
        domain: 'mobility-vehicle',
        kotobaType: v.kotobaType,
        labelJa: v.labelJa,
        labelEn: v.labelEn,
        summary: v.summary ?? 'CV detected vehicle hypothesis (plate PII redacted).',
        lat: v.lat,
        lon: v.lon,
        epistemicStatus: 'hypothesis',
        observedPromotionForbidden: true,
        proposalOnly: true,
        grantsAuthority: false,
        dataEqualsAuthority: false,
        verdictProhibited: true,
        detectedFromStreetView: true,
        falsifiers: v.falsifiers,
        promptSha256: v.promptSha256,
        piiExcluded: true,
        sourceRef: v.sourceRef,
        license: 'Derived Hypothesis Metadata (zero raw imagery, zero plate PII)',
      });
    } else {
      nodes.push({
        rid: v.rid,
        domain: 'mobility-vehicle',
        kotobaType: v.kotobaType,
        labelJa: v.labelJa,
        labelEn: v.labelEn,
        summary: `公共交通車両（プレート非保持・${v.speedKmH}km/h）`,
        lat: v.lat,
        lon: v.lon,
        wikiPath: v.rid.endsWith('vehicle-toei-bus-to05') ? '/objects/tokyo-dynamic-mobility/TransitVehicle/toei-bus-to05-hino-hev' : undefined,
        epistemicStatus: 'observed',
        piiExcluded: true,
        sourceRef: v.sourceRef,
        license: 'Public Transit Metadata (commercialOk, piiExcluded=true)',
      });
    }
  }

  for (const vm of vehicleModels) {
    nodes.push({
      rid: vm.rid,
      domain: 'vehicle-model',
      kotobaType: vm.kotobaType,
      labelJa: vm.labelJa,
      labelEn: vm.labelEn,
      summary: `${vm.modelCode} / ${vm.powertrain} / GVW ${vm.gvwTons}t / L=${vm.lengthM}m W=${vm.widthM}m H=${vm.heightM}m`,
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: 'mlit-vehicle-spec-ref',
      license: 'Public Vehicle Specification Metadata (commercialOk)',
    });
  }

  for (const rc of recalls) {
    nodes.push({
      rid: rc.rid,
      domain: 'vehicle-recall',
      kotobaType: rc.kotobaType,
      labelJa: rc.labelJa,
      labelEn: `MLIT Recall Ref (${rc.recallRef})`,
      summary: rc.summaryJa,
      wikiPath: rc.rid.endsWith('recall-hino-brake-ref') ? '/objects/tokyo-dynamic-mobility/RecallNotice/mlit-recall-rvva-art63-2' : undefined,
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: 'mlit-recall-public-ref',
      license: 'Public MLIT Recall System Reference (commercialOk)',
    });
  }

  for (const p of parts) {
    nodes.push({
      rid: p.rid,
      domain: 'commodity-unspsc',
      kotobaType: p.kotobaType,
      labelJa: p.labelJa,
      labelEn: p.labelEn,
      summary: p.unspscHierarchy,
      unspscCode: p.unspscCode,
      epistemicStatus: 'observed',
      piiExcluded: true,
      sourceRef: 'unspsc-v26-ref',
      license: 'UNSPSC v26 Reference Metadata (commercialOk)',
    });
  }

  nodes.push(...corporates, ...statutes);

  for (const n of nodes) {
    validateDynamicMobilityGraphNode(n);
  }

  let edgeSeq = 0;
  const edge = (
    fromRid: string,
    toRid: string,
    linkType: string,
    relationKind: string,
    labelJa: string,
    epistemicStatus: 'observed' | 'hypothesis' = 'observed',
  ): DynamicMobilityGraphEdge => {
    edgeSeq += 1;
    return {
      id: 'd' + String(edgeSeq).padStart(3, '0'),
      fromRid,
      toRid,
      linkType,
      relationKind,
      labelJa,
      epistemicStatus,
      ...(epistemicStatus === 'hypothesis' ? { observedPromotionForbidden: true as const } : {}),
      sourceRef: epistemicStatus === 'hypothesis'
        ? 'keshiki:vehicle-cv-hypothesis/murakumo-qwen4'
        : 'ontology/sub-earth/seamless-mobility-ontology.mts',
    };
  };

  const edges: DynamicMobilityGraphEdge[] = [];
  // Weather -> Underground shelters & top human flow meshes
  for (const ug of undergroundPassages) {
    edges.push(edge(weather.rid, ug.rid, 'weather-shifts-flow-to', 'rain-heat-shelter-route', '荒天時地下動線誘導'));
    for (const mRid of ug.linkedMeshRids) {
      edges.push(edge(ug.rid, mRid, 'underground-serves-mesh', 'weather-adaptive-corridor', '地下退避接続'));
    }
  }
  edges.push(edge(weather.rid, rid('flow-mesh-marunouchi'), 'weather-affects-mesh', 'affects-pedestrian-flow', '天候影響人流'));
  edges.push(edge(weather.rid, rid('flow-mesh-yaesu'), 'weather-affects-mesh', 'affects-pedestrian-flow', '天候影響人流'));

  // Events -> Meshes, Traffic Links, Statutes
  for (const ev of events) {
    for (const mRid of ev.linkedMeshRids) {
      edges.push(edge(ev.rid, mRid, 'event-modulates-mesh', 'modulates-flow', '人流変動要因'));
    }
    for (const tRid of ev.linkedRoadLinkRids) {
      edges.push(edge(ev.rid, tRid, 'event-regulates-traffic', 'traffic-regulation', '交通規制対象'));
    }
    for (const sRid of ev.linkedStatuteRids) {
      edges.push(edge(ev.rid, sRid, 'event-grounded-in-statute', 'governed-by-statute', '根拠法令'));
    }
  }

  // Traffic -> Statutes
  for (const tl of trafficLinks) {
    for (const sRid of tl.linkedStatuteRids) {
      edges.push(edge(tl.rid, sRid, 'traffic-link-governed-by', 'governed-by-statute', '道路・車両制限'));
    }
  }

  // Vehicles -> Model, Operator, RoadLink
  for (const v of vehicles) {
    const ep = v.epistemicStatus === 'hypothesis' ? 'hypothesis' : 'observed';
    edges.push(edge(v.rid, v.modelRid, 'vehicle-instance-of-model', 'instance-of', '車種モデル参照', ep));
    edges.push(edge(v.rid, v.operatorRid, 'vehicle-related-corporate', 'operated-or-made-by', '関連事業者', ep));
    if (v.roadLinkRid) {
      edges.push(edge(v.rid, v.roadLinkRid, 'vehicle-travels-on-link', 'travels-on', '走行道路リンク', ep));
    }
  }

  // Models -> OEM, Parts, Recalls, Statutes
  for (const vm of vehicleModels) {
    edges.push(edge(vm.rid, vm.oemCorporateRid, 'model-manufactured-by', 'manufactured-by', '製造 OEM'));
    for (const pRid of vm.partRids) {
      edges.push(edge(vm.rid, pRid, 'model-uses-part', 'uses-unspsc-part', '構成部品（UNSPSC）'));
    }
    for (const rRid of vm.recallRids) {
      edges.push(edge(vm.rid, rRid, 'model-has-recall-ref', 'recall-reference', 'リコール参照'));
    }
    for (const sRid of vm.statuteRids) {
      edges.push(edge(vm.rid, sRid, 'model-regulated-by', 'regulated-by-statute', '保安・環境基準'));
    }
  }

  // Recalls -> Part & Statute & OEM
  for (const rc of recalls) {
    edges.push(edge(rc.rid, rc.partRid, 'recall-concerns-part', 'concerns-part', '対象部品'));
    edges.push(edge(rc.rid, rc.oemCorporateRid, 'recall-filed-by-oem', 'filed-by', '届出事業者'));
    edges.push(edge(rc.rid, rc.statuteRid, 'recall-grounded-in', 'grounded-in-statute', 'リコール届出義務'));
  }

  // Parts -> Tier1 Supplier Corporates
  for (const p of parts) {
    edges.push(edge(p.rid, p.supplierCorporateRid, 'part-supplied-by', 'supplied-by', '主要サプライヤー'));
  }

  // Underground Fire Safety Link
  edges.push(edge(rid('ug-yaechika'), rid('statute-fire-art17'), 'underground-governed-by-fire', 'governed-by-statute', '地下街消防設備'));

  // Cross-domain link to Phase 4A nodes (used when merged)
  edges.push(edge(rid('ug-yaechika'), rid('bldg-tokyo-station-marunouchi'), 'underground-connects-station', 'subsurface-link', '駅舎地下連絡'));
  edges.push(edge(rid('event-yaesu-night-delivery'), rid('site-yaesu-2-mid'), 'event-serves-site', 'haulage-window', '夜間搬入対象'));

  const payload: DynamicUrbanSnapshotPayload = {
    schema: DYNAMIC_URBAN_SNAPSHOT_SCHEMA,
    region: 'tokyo-station-seamless-14band',
    observedAt,
    maxStaleSec: 1800,
    payloadRetentionMode: 'commercial-ok-body',
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    r2Used: false,
    b2BackedOnly: true,
    kAnonymityMin: HUMAN_FLOW_K_ANONYMITY_MIN,
    individualTrackingForbidden: true,
    containsPrivatePlatePii: false,
    externalBrowserHostsRequired: [],
    weather,
    events,
    humanFlowMeshes,
    stationRidershipFlows,
    trafficLinks,
    vehicles,
    vehicleModels,
    recalls,
    parts,
    corporates,
    statutes,
    undergroundPassages,
    links: edges,
    graph: { nodes, edges },
  };

  // Fail-closed 7-hop connectivity self-check for BOTH observed bus and hypothesis dump truck.
  for (const rootSlug of ['vehicle-toei-bus-to05', 'vehicle-hyp-yaesu-dump']) {
    const tr = traverseUnifiedSubEarthOntology(payload.graph, rid(rootSlug), 7);
    if (!tr) throw new Error('missing-dynamic-root: ' + rootSlug);
    for (const d of ['mobility-vehicle', 'vehicle-model', 'vehicle-recall', 'commodity-unspsc', 'corporate', 'legal-statute'] as const) {
      if (!tr.domainsReached.includes(d)) {
        throw new Error(`dynamic-connectivity-failed: ${rootSlug} missing domain ${d}`);
      }
    }
    const statRids = new Set(tr.governingStatutes.map((s) => s.rid));
    for (const must of [rid('statute-rvva-art63-2'), rid('statute-vcl-art3')]) {
      if (!statRids.has(must)) {
        throw new Error(`dynamic-statute-missing: ${rootSlug} missing ${must}`);
      }
    }
  }

  const raw = new TextEncoder().encode(JSON.stringify(payload));
  const gz = deterministicGzipAndCid(raw);
  if (gz.compressedBytes >= MAX_DYNAMIC_SNAPSHOT_GZIP_BYTES) {
    throw new Error(`dynamic-snapshot-too-large: compressedBytes=${gz.compressedBytes} >= ${MAX_DYNAMIC_SNAPSHOT_GZIP_BYTES}`);
  }

  const entityCount =
    1
    + events.length
    + humanFlowMeshes.length
    + stationRidershipFlows.length
    + trafficLinks.length
    + vehicles.length
    + vehicleModels.length
    + recalls.length
    + parts.length
    + corporates.length
    + statutes.length
    + undergroundPassages.length;

  return {
    id: 'tokyo-dynamic-mobility-snapshot',
    schema: DYNAMIC_URBAN_SNAPSHOT_SCHEMA,
    observedAt,
    rawBytes: gz.rawBytes,
    rawSha256: gz.rawSha256,
    gzipBytes: gz.gzipBytes,
    compressedBytes: gz.compressedBytes,
    compressedSha256: gz.compressedSha256,
    cid: gz.cid,
    url: gz.url,
    entityCount,
    linkCount: edges.length,
    nodeCount: nodes.length,
    edgeCount: edges.length,
    license: 'Public Official Metadata (JMA / MLIT / e-Gov Law / NTA Corporate Number / UNSPSC v26 Ref; commercialOk, piiExcluded=true)',
    sourceProvenance: 'Tokyo Station dynamic urban & mobility twin: JMA weather, 4 events, 10 k>=15 human-flow meshes, 10 road links, 6 vehicles (2 CV hypotheses), 7 models, 4 MLIT recall refs, 4 UNSPSC parts, 10 NTA-verified corporates, 11 e-Gov statute articles',
    payload,
  };
}

// ── Live External Probes (e-Gov Law API + JMA) ──

const EXPECTED_EGOV_LAWS: ReadonlyArray<readonly [lawName: string, lawId: string, lawNo: string]> = [
  ['道路運送車両法', '326AC0000000185', '昭和二十六年法律第百八十五号'],
  ['車両制限令', '336CO0000000265', '昭和三十六年政令第二百六十五号'],
  ['消防法', '323AC1000000186', '昭和二十三年法律第百八十六号'],
  ['大気汚染防止法', '343AC0000000097', '昭和四十三年法律第九十七号'],
  ['道路交通法', '335AC0000000105', '昭和三十五年法律第百五号'],
  ['道路法', '327AC1000000180', '昭和二十七年法律第百八十号'],
  ['建築基準法', '325AC0000000201', '昭和二十五年法律第二百一号'],
  ['建設業法', '324AC0000000100', '昭和二十四年法律第百号'],
  ['労働安全衛生法', '347AC0000000057', '昭和四十七年法律第五十七号'],
];

async function probeEgovStatutes() {
  const res = await fetch('https://laws.e-gov.go.jp/api/1/lawlists/1', {
    method: 'GET',
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status !== 200) {
    return { ok: false, status: res.status, matched: [] };
  }
  const xml = await res.text();
  const re = /<LawNameListInfo>\s*<LawId>([^<]+)<\/LawId>\s*<LawName>([^<]+)<\/LawName>\s*<LawNo>([^<]+)<\/LawNo>/g;
  const found = new Map<string, { lawId: string; lawNo: string }>();
  for (const m of xml.matchAll(re)) {
    found.set(m[2]!, { lawId: m[1]!, lawNo: m[3]! });
  }
  const matched = EXPECTED_EGOV_LAWS.map(([lawName, lawId, lawNo]) => {
    const entry = found.get(lawName);
    return {
      lawName,
      expectedLawId: lawId,
      actualLawId: entry?.lawId ?? null,
      actualLawNo: entry?.lawNo ?? null,
      ok: entry?.lawId === lawId && entry?.lawNo === lawNo,
    };
  });
  return { ok: matched.every((x) => x.ok), status: res.status, matched };
}

async function fetchJmaLiveWeather(): Promise<JmaTokyoWeatherObservation | null> {
  const fetchJson = async (url: string) => {
    const safe = assertAllowlistedJmaUrl(url);
    const r = await fetch(safe.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    if (r.status !== 200) throw new Error(`jma-http-${r.status}`);
    return r.json();
  };
  const fetchText = async (url: string) => {
    const safe = assertAllowlistedJmaUrl(url);
    const r = await fetch(safe.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    if (r.status !== 200) throw new Error(`jma-http-${r.status}`);
    return r.text();
  };

  const [forecastRes, latestTimeRes, warningRes] = await Promise.allSettled([
    fetchJson(JMA_TOKYO_FORECAST_URL),
    fetchText(JMA_AMEDAS_LATEST_TIME_URL),
    fetchJson(JMA_TOKYO_WARNING_URL),
  ]);
  const latestTimeText = latestTimeRes.status === 'fulfilled' ? latestTimeRes.value.trim() : null;
  let amedasPointRaw: unknown = null;
  if (latestTimeText) {
    try {
      const pointUrl = buildJmaAmedasPointUrl(latestTimeText, JMA_AMEDAS_TOKYO_STATION_ID);
      amedasPointRaw = await fetchJson(pointUrl);
    } catch {
      amedasPointRaw = null;
    }
  }
  return normalizeJmaTokyoWeather({
    forecastRaw: forecastRes.status === 'fulfilled' ? forecastRes.value : null,
    amedasPointRaw,
    warningRaw: warningRes.status === 'fulfilled' ? warningRes.value : null,
    latestTimeText,
    fallbackObservedAt: new Date().toISOString(),
  });
}

async function verifyLiveBlock(
  entry: { readonly id: string; readonly url: string; readonly compressedBytes: number; readonly compressedSha256: string; readonly rawBytes: number; readonly rawSha256: string },
  baseUrl = DEFAULT_BASE_URL,
) {
  const fullUrl = new URL(entry.url, baseUrl).toString();
  const res = await fetch(fullUrl, {
    method: 'GET',
    credentials: 'omit',
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status !== 200) {
    throw new Error(`verify-live-http-failed: ${entry.id} status=${res.status}`);
  }
  const cacheControl = res.headers.get('cache-control') ?? '';
  if (!cacheControl.includes('immutable')) {
    throw new Error(`verify-live-cache-control-missing-immutable: ${entry.id} ${cacheControl}`);
  }
  const contentLengthHeader = res.headers.get('content-length');
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.byteLength !== entry.compressedBytes) {
    throw new Error(`verify-live-length-mismatch: ${entry.id} expected=${entry.compressedBytes} got=${body.byteLength}`);
  }
  if (contentLengthHeader !== null && Number(contentLengthHeader) !== entry.compressedBytes) {
    throw new Error(`verify-live-header-length-mismatch: ${entry.id} expected=${entry.compressedBytes} got=${contentLengthHeader}`);
  }
  if (sha256Hex(body) !== entry.compressedSha256) {
    throw new Error(`verify-live-compressed-sha-mismatch: ${entry.id}`);
  }
  const gunzipped = new Uint8Array(zlib.gunzipSync(body));
  if (gunzipped.byteLength !== entry.rawBytes || sha256Hex(gunzipped) !== entry.rawSha256) {
    throw new Error(`verify-live-raw-sha-mismatch: ${entry.id}`);
  }
  return {
    id: entry.id,
    url: fullUrl,
    status: res.status,
    cacheControl,
    contentLength: contentLengthHeader !== null ? Number(contentLengthHeader) : body.byteLength,
    compressedBytes: body.byteLength,
    compressedSha256Verified: true,
    rawSha256Verified: true,
    ok: true,
  };
}

function summarizeBridge(tile: BuiltBridgeTile) {
  return {
    id: tile.id,
    scaleId: tile.scaleId,
    tileKind: tile.tileKind,
    h3Resolution: tile.h3Resolution,
    h3Index: tile.h3Index,
    bbox: tile.bbox,
    cid: tile.cid,
    url: tile.url,
    compressedBytes: tile.compressedBytes,
    compressedSha256: tile.compressedSha256,
    rawBytes: tile.rawBytes,
    rawSha256: tile.rawSha256,
    featureCount: tile.featureCount,
    linkCount: tile.linkCount,
    piiGateStatus: tile.piiGateStatus,
    payloadRetentionMode: tile.payloadRetentionMode,
    license: tile.license,
    commercialOk: tile.commercialOk,
    licenseVerified: tile.licenseVerified,
    piiExcluded: tile.piiExcluded,
    r2Used: tile.r2Used,
    b2BackedOnly: tile.b2BackedOnly,
    sourceProvenance: tile.sourceProvenance,
  };
}

function summarizeDynamic(ds: BuiltDynamicSnapshot) {
  return {
    id: ds.id,
    schema: ds.schema,
    cid: ds.cid,
    url: ds.url,
    compressedBytes: ds.compressedBytes,
    compressedSha256: ds.compressedSha256,
    rawBytes: ds.rawBytes,
    rawSha256: ds.rawSha256,
    entityCount: ds.entityCount,
    linkCount: ds.linkCount,
    nodeCount: ds.nodeCount,
    edgeCount: ds.edgeCount,
    observedAt: ds.observedAt,
    payloadRetentionMode: 'commercial-ok-body',
    license: ds.license,
    commercialOk: true,
    licenseVerified: true,
    piiExcluded: true,
    r2Used: false,
    b2BackedOnly: true,
    kAnonymityMin: HUMAN_FLOW_K_ANONYMITY_MIN,
    individualTrackingForbidden: true,
    containsPrivatePlatePii: false,
    sourceProvenance: ds.sourceProvenance,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const execute = args.includes('--execute');
  const verifyLiveOnly = args.includes('--verify-live');
  const probeEgov = args.includes('--probe-egov');
  const probeJma = args.includes('--probe-jma');

  if (verifyLiveOnly) {
    const { SEAMLESS_MOBILITY_MANIFEST } = await import('../ontology/sub-earth/seamless-mobility-manifest.mts');
    const results = [];
    for (const tile of SEAMLESS_MOBILITY_MANIFEST.bridgeTiles) {
      results.push(await verifyLiveBlock(tile, DEFAULT_BASE_URL));
    }
    results.push(await verifyLiveBlock(SEAMLESS_MOBILITY_MANIFEST.dynamicSnapshot, DEFAULT_BASE_URL));
    process.stdout.write(JSON.stringify({
      ok: true,
      mode: 'VERIFY_LIVE',
      baseUrl: DEFAULT_BASE_URL,
      verifiedCount: results.length,
      results,
    }, null, 2) + '\n');
    return;
  }

  const bridgeTiles = computeDeterministicPhase5BridgeTiles();
  const egovAudit = probeEgov ? await probeEgovStatutes() : null;
  const liveWeather = probeJma ? await fetchJmaLiveWeather() : null;
  const weatherForSnapshot = liveWeather ?? DEFAULT_OFFLINE_JMA_WEATHER;
  const dynamicSnapshot = buildDynamicMobilitySnapshot(weatherForSnapshot, weatherForSnapshot.observedAt);

  if (!execute) {
    process.stdout.write(JSON.stringify({
      ok: (egovAudit ? egovAudit.ok : true) && (probeJma ? liveWeather !== null : true),
      mode: 'VALIDATE_ONLY',
      pinned: false,
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      r2Used: false,
      b2BackedOnly: true,
      piiExcluded: true,
      ...(egovAudit ? { egovAudit } : {}),
      ...(probeJma ? { jmaLiveOk: liveWeather !== null, jmaWeather: liveWeather } : {}),
      bridgeTiles: bridgeTiles.map(summarizeBridge),
      dynamicSnapshot: summarizeDynamic(dynamicSnapshot),
    }, null, 2) + '\n');
    return;
  }

  const cfg = loadConfig(process.env);
  const cacaoKey = loadKey(process.env);
  if (!cacaoKey) {
    throw new Error('admin-key-missing: ~/.config/yataverse/admin.key is required for CACAO pinning (ADR-0093)');
  }
  const authorize = makeAuthorizer(cfg, { cacaoKey });
  const client = makeClient(cfg, { authorize });

  const pinnedBridges = [];
  for (const tile of bridgeTiles) {
    const res = await client.putBytes(tile.gzipBytes, { codec: 'raw' });
    if (res.cid !== tile.cid) {
      throw new Error(`pin-cid-mismatch: ${tile.id} expected=${tile.cid} got=${res.cid}`);
    }
    const readback = await verifyLiveBlock(tile, DEFAULT_BASE_URL);
    pinnedBridges.push({
      ...summarizeBridge(tile),
      uploaded: true,
      receiptCid: res.receiptCid ?? null,
      receiptVerified: Boolean(res.receiptVerified),
      readback,
    });
  }

  const dsRes = await client.putBytes(dynamicSnapshot.gzipBytes, { codec: 'raw' });
  if (dsRes.cid !== dynamicSnapshot.cid) {
    throw new Error(`pin-cid-mismatch: ${dynamicSnapshot.id} expected=${dynamicSnapshot.cid} got=${dsRes.cid}`);
  }
  const dsReadback = await verifyLiveBlock(dynamicSnapshot, DEFAULT_BASE_URL);
  const pinnedDynamic = {
    ...summarizeDynamic(dynamicSnapshot),
    uploaded: true,
    receiptCid: dsRes.receiptCid ?? null,
    receiptVerified: Boolean(dsRes.receiptVerified),
    readback: dsReadback,
  };

  process.stdout.write(JSON.stringify({
    ok: true,
    mode: 'VALIDATE_AND_EXECUTE',
    pinned: true,
    payloadRetentionMode: 'commercial-ok-body',
    commercialOk: true,
    licenseVerified: true,
    r2Used: false,
    b2BackedOnly: true,
    piiExcluded: true,
    ...(egovAudit ? { egovAudit } : {}),
    ...(probeJma ? { jmaLiveOk: liveWeather !== null } : {}),
    bridgeTiles: pinnedBridges,
    dynamicSnapshot: pinnedDynamic,
  }, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    process.stderr.write(JSON.stringify({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }) + '\n');
    process.exit(1);
  });
}
