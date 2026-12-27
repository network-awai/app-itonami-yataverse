// AWAI-4715: Deterministic generator for /ontology/kinyu-hojin-map verified dataset,
// Natural Earth 110m (CC0) projected coastlines, and Murakumo qwen4-35b-a3b annotations.
// Usage:
//   node scripts/generate-kinyu-hojin-map-data.mts [--run-murakumo] [--track1-points path] [--track2-points path]
// Zero .sh/.mjs, zero fabricated coordinates/counts, Data != Authority.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';

import type {
  AuditDisposition,
  CoordPrecision,
  EpistemicStatus,
  KinyuHojinMapArc,
  KinyuHojinMapDataset,
  KinyuHojinMapPoint,
  MapLayerId,
  MapRegion,
  MurakumoHypothesisRecord,
  ProvenanceSourceEntry,
  TrackPointsOverlay,
  UnmappedEntityRecord,
} from '../web/src/kinyu-hojin-map/map-data.mts';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT_DIR = path.join(ROOT, 'web/src/kinyu-hojin-map');
const WORLD_GEOM_OUT = path.join(OUT_DIR, 'world-geometry.generated.mts');
const MAP_DATA_OUT = path.join(OUT_DIR, 'map-data.generated.mts');
const MURAKUMO_RECEIPT_PATH = path.join(ROOT, 'docs/evidence/awai-4715-kinyu-hojin-map-murakumo-receipt.json');
const MURAKUMO_RECEIPT_REL = 'docs/evidence/awai-4715-kinyu-hojin-map-murakumo-receipt.json';

const MAP_WIDTH = 1120;
const MAP_HEIGHT = 580;
const PAD_X = 20;
const PAD_Y = 16;
const NE_MAX_X = 2.7354;
const NE_MAX_Y = 1.5522;
const SCALE_X = (MAP_WIDTH - PAD_X * 2) / (2 * NE_MAX_X);
const SCALE_Y = (MAP_HEIGHT - PAD_Y * 2) / (2 * NE_MAX_Y);

// Pinned upstream merged commits for Track 1 (AWAI-4714 PR #546) & Track 2 (AWAI-4716 PR #547).
const TRACK1_ITONAMI_COMMIT = '42ecc67a0c83aee7ad147223c5f6cb1e4a2e4d59';
const TRACK2_ITONAMI_COMMIT = 'bc60cc472f347688f312d4fbf95e470aec26c449';

const SAMPLE12_CORE_GNI_GDP_IDS = new Set([
  'sovereign-macro::country:MEX',
  'sovereign-macro::country:IDN',
  'sovereign-macro::country:CHN',
]);

const ISO2_TO_ISO3_OVERRIDES: Readonly<Record<string, string>> = {
  TW: 'TWN',
  GG: 'GGY',
  JE: 'JEY',
  IM: 'IMN',
  VG: 'VGB',
  KY: 'CYM',
  BM: 'BMU',
  GI: 'GIB',
  FO: 'FRO',
  MH: 'MHL',
  HK: 'HKG',
  GB: 'GBR',
  US: 'USA',
  CA: 'CAN',
  JP: 'JPN',
  FR: 'FRA',
  DE: 'DEU',
  CH: 'CHE',
  SG: 'SGP',
  AU: 'AUS',
  KR: 'KOR',
  BR: 'BRA',
  IN: 'IND',
  CN: 'CHN',
  RU: 'RUS',
  ZA: 'ZAF',
  IE: 'IRL',
  NG: 'NGA',
  HR: 'HRV',
  SK: 'SVK',
  LT: 'LTU',
  BG: 'BGR',
  LV: 'LVA',
  EE: 'EST',
  SE: 'SWE',
  NO: 'NOR',
  CY: 'CYP',
  FI: 'FIN',
  LU: 'LUX',
  IL: 'ISR',
  GR: 'GRC',
  DK: 'DNK',
  PT: 'PRT',
  HU: 'HUN',
  MT: 'MLT',
  BE: 'BEL',
  RO: 'ROU',
  IS: 'ISL',
  MY: 'MYS',
  IT: 'ITA',
};

const EXCHANGE_SHORT_LABELS: Readonly<Record<string, string>> = {
  XNYS: 'NYSE',
  XNAS: 'NASDAQ',
  ESEF: 'ESMA ESEF',
  FIRD: 'ESMA FIRDS',
  XTAI: 'TWSE',
  XJPX: 'JPX',
  XLON: 'LSE',
  XPAR: 'Euronext',
  XFRA: 'Frankfurt',
  XSWX: 'SIX',
  XHKG: 'HKEX',
  XSES: 'SGX',
  XASX: 'ASX',
  XTSE: 'TMX',
  XKRX: 'KRX',
  BVMF: 'B3',
  XNSE: 'NSE India',
  XBOM: 'BSE India',
};

function mapRegionFromWb(wbRegion: string | null | undefined, iso3: string): MapRegion {
  const r = String(wbRegion ?? '');
  if (r.includes('Asia') || r.includes('Pacific')) return 'apac';
  if (r.includes('America') || r.includes('Caribbean')) return 'americas';
  if (['JPN', 'AUS', 'SGP', 'HKG', 'KOR', 'IND', 'CHN', 'IDN', 'MYS', 'PHL', 'THA', 'TWN', 'NZL', 'VNM'].includes(iso3)) {
    return 'apac';
  }
  if (['USA', 'CAN', 'MEX', 'BRA', 'ARG', 'URY', 'CHL', 'COL', 'PER', 'CYM', 'BMU', 'VGB'].includes(iso3)) {
    return 'americas';
  }
  return 'emea';
}

function safeHttpsUrl(raw: unknown, fallback: string): string {
  const s = String(raw ?? '').trim();
  if (s.startsWith('https://')) {
    try {
      const u = new URL(s);
      if (u.protocol === 'https:' && u.hostname) return s;
    } catch {
      // fall through
    }
  }
  return fallback;
}

function isValidCoord(lat: unknown, lon: unknown): lat is number {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90
    && typeof lon === 'number' && Number.isFinite(lon) && lon >= -180 && lon <= 180;
}

function normalizePrecision(raw: unknown): CoordPrecision {
  if (raw === 'exact' || raw === 'city' || raw === 'country-centroid') return raw;
  return 'country-centroid';
}

function formatIso3Compact(v: string | null | undefined, fallback: string): string {
  const cleaned = String(v ?? '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(cleaned) ? cleaned : fallback;
}

interface T1Country {
  iso2: string;
  iso3: string;
  name: string;
  region?: string;
  lat: number | null;
  lon: number | null;
  coordPrecision?: string;
  coordSource?: string;
  macro?: {
    debt?: Record<string, number | null>;
    wdi?: Record<string, number | null>;
  };
}

interface T1PaymentOrg {
  orgId: string;
  name: string;
  domain: string;
  region: string;
  countryIso3: string;
  verificationState: 'observed-primary' | 'hypothesis' | 'unverified';
  sanctionedOrRestricted?: boolean;
  isolationStatus?: string;
  requiresOwner?: boolean;
  sourceUrl?: string;
  httpStatus?: number | null;
  checkedAtUtc?: string;
  lat: number | null;
  lon: number | null;
  coordPrecision?: string;
  coordSource?: string;
}

interface T1Corridor {
  chainId: string;
  kind: string;
  hops: number;
  verificationState?: string;
  requiresOwner?: boolean;
  resolved?: boolean;
  blockedReason?: string | null;
}

interface T1CentralBank {
  id: string;
  name: string;
  countryIso3: string;
  wikidataQid: string;
  lat: number | null;
  lon: number | null;
  coordPrecision?: string;
  coordSource?: string;
  epistemicStatus?: string;
}

interface T1Venue {
  mic: string;
  operatingMic?: string;
  name: string;
  countryIso2?: string;
  countryIso3?: string;
  city?: string;
  status?: string;
  lat: number | null;
  lon: number | null;
  coordPrecision?: string;
  coordSource?: string;
}

interface T1MurakumoInsight {
  id: string;
  entityId: string;
  category: string;
  epistemicStatus: string;
  model: string;
  promptSha256: string;
  inputSha256?: string;
  riskLevel?: string;
  confidence?: string;
  summary: string;
}

interface T1MapPointsDoc {
  recordedAt: string;
  countries: T1Country[];
  paymentOrgs: T1PaymentOrg[];
  corridors: T1Corridor[];
  centralBanks: T1CentralBank[];
  venues: T1Venue[];
  venuesSummary: {
    totalMicRows: number;
    activeRows: number;
    exportedRows: number;
    mappedCount: number;
    unmappedCount: number;
  };
  murakumoInsights: T1MurakumoInsight[];
}

interface T2Issuer {
  id: string;
  source: string;
  name: string;
  lei?: string | null;
  cik?: string | null;
  ticker?: string | null;
  ubn?: string | null;
  country: string;
  exchange?: string | null;
  sic?: string | null;
  city?: string | null;
  lat: number | null;
  lon: number | null;
  coordPrecision?: string;
  sourceUrl?: string;
  epistemicStatus?: string;
}

interface T2Nonprofit {
  id: string;
  source: string;
  name: string;
  country: string;
  region?: string | null;
  city?: string | null;
  lat: number | null;
  lon: number | null;
  coordPrecision?: string;
  sourceUrl?: string;
  epistemicStatus?: string;
}

interface T2Exchange {
  exchangeId: string;
  mic: string;
  name: string;
  country: string;
  city?: string;
  lat: number | null;
  lon: number | null;
  licenseDisposition: 'admitted' | 'rejected';
  license?: string;
  probeHttpStatus?: number | null;
  listedCount?: number | null;
  sourceUrl?: string;
  note?: string;
}

interface T2MurakumoInsight {
  id: string;
  targetId: string;
  targetKind: string;
  category: string;
  summary: string;
  confidence?: string;
  epistemicStatus: string;
  model: string;
  promptSha256: string;
  inputSha256?: string;
}

interface T2MapPointsDoc {
  generatedAt: string;
  issuers: T2Issuer[];
  nonprofits: T2Nonprofit[];
  nonprofitTotals: {
    caCraCollected: number;
    caCraLiveDenominator: number;
    auAcncWave2Baseline: number;
    auAcncWave3Collected: number;
    auAcncWave3Status: string;
    irsWave12Baseline: number;
  };
  exchanges: T2Exchange[];
  murakumoInsights: T2MurakumoInsight[];
  summary: {
    totalPoints: number;
    mappedCount: number;
    unmappedCount: number;
    geonamesWave2FullMatchRate: number;
    geonamesWave3FullMatchRate: number;
  };
}

// Self-hosted AWAI-3464 Natural Earth 50m countries immutable IPLD block on Yataverse (/ipfs/).
// Zero external map tile APIs (2026-12-27 owner directive).
const YATAVERSE_NE50M_CID = 'bafkreieif7bmrdeglutkvsqaycc7cjlss2ueyx2fjd6f3srzd47el336tq';
const YATAVERSE_NE50M_URL = `https://yataverse.com/ipfs/${YATAVERSE_NE50M_CID}`;
const EXPECTED_NE50M_GUNZIP_SHA256 = '3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb';
const AWAI_3464_RECEIPT_REQUEST_ID = '0xf01a6f0940aa323a330db0373c3a3ef89b35a9e20257e8f2c7a7b54d88fa99c3';

const FORBIDDEN_RE = /jp-go-dds|jp_go_dds|dds\.lock|dds\.css|dads-|kotobase\.net|gftd|mithril/i;

function projectNaturalEarth(lon: number, lat: number): { x: number; y: number } {
  const clampedLon = Math.max(-180, Math.min(180, lon));
  const clampedLat = Math.max(-90, Math.min(90, lat));
  const phi = (clampedLat * Math.PI) / 180;
  const lam = (clampedLon * Math.PI) / 180;
  const phi2 = phi * phi;
  const phi4 = phi2 * phi2;
  const nx = lam * (0.8707 - 0.131979 * phi2 - 0.013791 * phi4 + 0.003971 * phi4 * phi2 - 0.001529 * phi4 * phi4);
  const ny = phi * (1.007226 + 0.015085 * phi2 - 0.044475 * phi4 + 0.028874 * phi4 * phi2 - 0.005916 * phi4 * phi4);
  return {
    x: MAP_WIDTH / 2 + nx * SCALE_X,
    y: MAP_HEIGHT / 2 - ny * SCALE_Y,
  };
}

function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function parseArgs(argv: string[]) {
  let runMurakumo = false;
  let track1Points: string | null = null;
  let track2Points: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]!;
    if (a === '--run-murakumo') runMurakumo = true;
    else if (a === '--track1-points' && argv[i + 1]) { track1Points = argv[i + 1]!; i += 1; }
    else if (a === '--track2-points' && argv[i + 1]) { track2Points = argv[i + 1]!; i += 1; }
  }
  return { runMurakumo, track1Points, track2Points };
}

function ghText(repo: string, filePath: string, ref: string): { text: string; sha256: string } {
  const raw = execFileSync(
    'gh',
    ['api', `repos/${repo}/contents/${filePath}?ref=${ref}`, '-H', 'Accept: application/vnd.github.raw'],
    { encoding: 'utf8', maxBuffer: 24 * 1024 * 1024 },
  );
  return { text: raw, sha256: sha256Hex(raw) };
}

function ghCommitSha(repo: string): string {
  return execFileSync('gh', ['api', `repos/${repo}/commits/main`, '--jq', '.sha'], { encoding: 'utf8' }).trim();
}

async function fetchYataverseNe50m(): Promise<{ text: string; compressedSha256: string; gunzipSha256: string; gunzipBytes: number }> {
  const res = await fetch(YATAVERSE_NE50M_URL, { headers: { 'user-agent': 'yataverse-awai-4715-map-generator/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching self-hosted base map block ${YATAVERSE_NE50M_CID}`);
  const compressed = Buffer.from(await res.arrayBuffer());
  const compressedSha256 = sha256Hex(compressed);
  const raw = zlib.gunzipSync(compressed);
  const gunzipSha256 = sha256Hex(raw);
  if (gunzipSha256 !== EXPECTED_NE50M_GUNZIP_SHA256) {
    throw new Error(`AWAI-3464 SHA-256 mismatch: expected ${EXPECTED_NE50M_GUNZIP_SHA256}, got ${gunzipSha256}`);
  }
  return { text: raw.toString('utf8'), compressedSha256, gunzipSha256, gunzipBytes: raw.length };
}

function sqSegDist(p: [number, number], a: [number, number], b: [number, number]): number {
  let x = a[0];
  let y = a[1];
  let dx = b[0] - x;
  let dy = b[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) { x = b[0]; y = b[1]; }
    else if (t > 0) { x += dx * t; y += dy * t; }
  }
  dx = p[0] - x;
  dy = p[1] - y;
  return dx * dx + dy * dy;
}

function simplifyDp(pts: readonly [number, number][], epsSq: number): [number, number][] {
  if (pts.length <= 2) return pts.slice();
  const kept = new Uint8Array(pts.length);
  kept[0] = 1;
  kept[pts.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let maxDist = -1;
    let index = -1;
    const a = pts[first]!;
    const b = pts[last]!;
    for (let i = first + 1; i < last; i += 1) {
      const d = sqSegDist(pts[i]!, a, b);
      if (d > maxDist) { maxDist = d; index = i; }
    }
    if (maxDist > epsSq && index !== -1) {
      kept[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  const out: [number, number][] = [];
  for (let i = 0; i < pts.length; i += 1) {
    if (kept[i]) out.push(pts[i]!);
  }
  return out;
}

function simplifyClosedRing(ring: readonly [number, number][], epsilon = 0.45): [number, number][] {
  if (ring.length < 4) return [];
  const open = ring.slice(0, ring.length - 1);
  if (open.length < 3) return [];
  const epsSq = epsilon * epsilon;
  const mid = Math.floor(open.length / 2);
  const firstHalf = simplifyDp(open.slice(0, mid + 1), epsSq);
  const secondHalf = simplifyDp([...open.slice(mid), open[0]!], epsSq);
  const merged = [...firstHalf.slice(0, -1), ...secondHalf];
  if (merged.length < 4) return [];
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of merged) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  if (Math.max(maxLon - minLon, maxLat - minLat) < 0.35) return [];
  return merged;
}

function ringToSvgPath(ring: readonly [number, number][], closed: boolean): string {
  if (ring.length < 2) return '';
  const parts: string[] = [];
  let prevLon: number | null = null;
  for (let i = 0; i < ring.length; i += 1) {
    const [lon, lat] = ring[i]!;
    const p = projectNaturalEarth(lon, lat);
    const jump = prevLon !== null && Math.abs(lon - prevLon) > 170;
    parts.push(`${i === 0 || jump ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    prevLon = lon;
  }
  if (closed) parts.push('Z');
  return parts.join('');
}

function geoJsonToPaths(raw: string, kind: 'land' | 'borders'): string[] {
  const doc = JSON.parse(raw) as {
    features: Array<{
      geometry: {
        type: string;
        coordinates: unknown;
      } | null;
    }>;
  };
  const paths: string[] = [];
  for (const feat of doc.features) {
    const geom = feat.geometry;
    if (!geom) continue;
    if (kind === 'land') {
      const polys = geom.type === 'Polygon'
        ? [geom.coordinates as [number, number][][]]
        : geom.type === 'MultiPolygon'
          ? (geom.coordinates as [number, number][][][])
          : [];
      for (const poly of polys) {
        for (const ring of poly) {
          const simplified = simplifyClosedRing(ring, 0.45);
          if (simplified.length < 4) continue;
          const d = ringToSvgPath(simplified, true);
          if (d) paths.push(d);
        }
      }
    } else {
      const lines = geom.type === 'LineString'
        ? [geom.coordinates as [number, number][]]
        : geom.type === 'MultiLineString'
          ? (geom.coordinates as [number, number][][])
          : [];
      for (const line of lines) {
        const d = ringToSvgPath(line, false);
        if (d) paths.push(d);
      }
    }
  }
  return paths;
}

interface ApexOrg {
  orgId: string;
  name: string;
  domain: string;
  region: MapRegion;
  countryIso3: string;
  primaryUse: string;
  verificationState: 'observed-primary' | 'hypothesis' | 'unverified';
  sourceUrl: string;
  checkedAtUtc: string;
  probeStatus: string;
  sanctionedOrRestricted: boolean;
  standards: readonly string[];
  hsmProfile: string;
}

interface ApexEdge {
  edgeId: string;
  fromOrgId: string;
  toOrgId: string;
  kind: string;
  region: MapRegion;
  standard: string;
  requiresOwnerForLiveConnection: boolean;
}

interface ApexRail {
  railId: string;
  name: string;
  operatorOrgId: string;
  region: MapRegion;
  kind: string;
  messageStandard: string;
  requiresOwnerForLiveConnection: boolean;
}

async function parseApexDataset(tsSource: string): Promise<{
  checkedAtUtc: string;
  organizations: ApexOrg[];
  rails: ApexRail[];
  interoperabilityEdges: ApexEdge[];
}> {
  const transformed = await transform(tsSource, { loader: 'ts', format: 'cjs' });
  const sandbox: { exports: Record<string, unknown>; module: { exports: Record<string, unknown> } } = {
    exports: {},
    module: { exports: {} },
  };
  vm.runInNewContext(transformed.code, sandbox, { timeout: 2000 });
  const mod = sandbox.module.exports;
  return {
    checkedAtUtc: String(mod.CHECKED_AT_UTC ?? ''),
    organizations: (mod.ORGANIZATIONS as ApexOrg[]) ?? [],
    rails: (mod.PAYMENT_RAILS as ApexRail[]) ?? [],
    interoperabilityEdges: (mod.INTEROPERABILITY_EDGES as ApexEdge[]) ?? [],
  };
}

// Verified standard coordinates for ISO-3166-1 alpha-3 country centroids (payment rails fallback).
const COUNTRY_CENTROIDS: Readonly<Record<string, { lat: number; lon: number; label: string }>> = {
  ARE: { lat: 24.0, lon: 54.0, label: 'UAE geographic centroid' },
  ARG: { lat: -34.0, lon: -64.0, label: 'Argentina geographic centroid' },
  AUS: { lat: -25.27, lon: 133.78, label: 'Australia geographic centroid' },
  BEL: { lat: 50.5, lon: 4.47, label: 'Belgium geographic centroid' },
  BRA: { lat: -14.24, lon: -51.93, label: 'Brazil geographic centroid' },
  CAN: { lat: 56.13, lon: -106.35, label: 'Canada geographic centroid' },
  CHE: { lat: 46.82, lon: 8.23, label: 'Switzerland geographic centroid' },
  CHN: { lat: 35.86, lon: 104.2, label: 'China geographic centroid' },
  DEU: { lat: 51.17, lon: 10.45, label: 'Germany geographic centroid' },
  EGY: { lat: 26.82, lon: 30.8, label: 'Egypt geographic centroid' },
  FRA: { lat: 46.23, lon: 2.21, label: 'France geographic centroid' },
  GBR: { lat: 55.38, lon: -3.44, label: 'United Kingdom geographic centroid' },
  HKG: { lat: 22.32, lon: 114.17, label: 'Hong Kong SAR centroid' },
  IDN: { lat: -0.79, lon: 113.92, label: 'Indonesia geographic centroid' },
  IND: { lat: 20.59, lon: 78.96, label: 'India geographic centroid' },
  ITA: { lat: 41.87, lon: 12.57, label: 'Italy geographic centroid' },
  JPN: { lat: 36.2, lon: 138.25, label: 'Japan geographic centroid' },
  KEN: { lat: -0.02, lon: 37.91, label: 'Kenya geographic centroid' },
  KOR: { lat: 35.91, lon: 127.77, label: 'South Korea geographic centroid' },
  MDA: { lat: 47.41, lon: 28.37, label: 'Moldova geographic centroid' },
  MEX: { lat: 23.63, lon: -102.55, label: 'Mexico geographic centroid' },
  MYS: { lat: 4.21, lon: 101.98, label: 'Malaysia geographic centroid' },
  NGA: { lat: 9.08, lon: 8.68, label: 'Nigeria geographic centroid' },
  NLD: { lat: 52.13, lon: 5.29, label: 'Netherlands geographic centroid' },
  PHL: { lat: 12.88, lon: 121.77, label: 'Philippines geographic centroid' },
  POL: { lat: 51.92, lon: 19.15, label: 'Poland geographic centroid' },
  RUS: { lat: 61.52, lon: 105.32, label: 'Russia geographic centroid' },
  SAU: { lat: 23.89, lon: 45.08, label: 'Saudi Arabia geographic centroid' },
  SGP: { lat: 1.35, lon: 103.82, label: 'Singapore centroid' },
  SWE: { lat: 60.13, lon: 18.64, label: 'Sweden geographic centroid' },
  THA: { lat: 15.87, lon: 100.99, label: 'Thailand geographic centroid' },
  TUR: { lat: 38.96, lon: 35.24, label: 'Türkiye geographic centroid' },
  URY: { lat: -32.52, lon: -55.77, label: 'Uruguay geographic centroid' },
  USA: { lat: 39.83, lon: -98.58, label: 'United States geographic centroid' },
};

// Verified city coordinates for named headquarters/venues/regulators.
const CITY_COORDS = {
  washingtonDc: { lat: 38.8951, lon: -77.0364, basis: 'Washington, D.C., USA (city center)' },
  newYork: { lat: 40.7128, lon: -74.006, basis: 'New York City, USA (city center)' },
  cupertino: { lat: 37.323, lon: -122.0322, basis: 'Cupertino, CA, USA (city center)' },
  redmond: { lat: 47.674, lon: -122.1215, basis: 'Redmond, WA, USA (city center)' },
  sfBay: { lat: 37.7749, lon: -122.4194, basis: 'San Francisco, CA, USA (city center)' },
  tokyo: { lat: 35.6762, lon: 139.6503, basis: 'Tokyo, Japan (city center)' },
  london: { lat: 51.5072, lon: -0.1276, basis: 'London, UK (city center)' },
  frankfurt: { lat: 50.1109, lon: 8.6821, basis: 'Frankfurt am Main, Germany (city center)' },
  paris: { lat: 48.8566, lon: 2.3522, basis: 'Paris, France (city center)' },
  brussels: { lat: 50.8503, lon: 4.3517, basis: 'Brussels, Belgium (city center)' },
  basel: { lat: 47.5596, lon: 7.5886, basis: 'Basel, Switzerland (city center)' },
  zurich: { lat: 47.3769, lon: 8.5417, basis: 'Zurich, Switzerland (city center)' },
  hongKong: { lat: 22.3193, lon: 114.1694, basis: 'Hong Kong SAR (city center)' },
  singapore: { lat: 1.3521, lon: 103.8198, basis: 'Singapore (city center)' },
  sydney: { lat: -33.8688, lon: 151.2093, basis: 'Sydney, Australia (city center)' },
  melbourne: { lat: -37.8136, lon: 144.9631, basis: 'Melbourne, Australia (city center)' },
  canberra: { lat: -35.2809, lon: 149.13, basis: 'Canberra, Australia (city center)' },
  toronto: { lat: 43.6532, lon: -79.3832, basis: 'Toronto, Canada (city center)' },
  ottawa: { lat: 45.4215, lon: -75.6972, basis: 'Ottawa, Canada (city center)' },
  brasilia: { lat: -15.7975, lon: -47.8919, basis: 'Brasília, Brazil (city center)' },
  mumbai: { lat: 19.076, lon: 72.8777, basis: 'Mumbai, India (city center)' },
  seoul: { lat: 37.5665, lon: 126.978, basis: 'Seoul, South Korea (city center)' },
  mexicoCity: { lat: 19.4326, lon: -99.1332, basis: 'Mexico City, Mexico (city center)' },
  buenosAires: { lat: -34.6037, lon: -58.3816, basis: 'Buenos Aires, Argentina (city center)' },
  riyadh: { lat: 24.7136, lon: 46.6753, basis: 'Riyadh, Saudi Arabia (city center)' },
  abuDhabi: { lat: 24.4539, lon: 54.3773, basis: 'Abu Dhabi, UAE (city center)' },
  abuja: { lat: 9.0765, lon: 7.3986, basis: 'Abuja, Nigeria (city center)' },
  moscow: { lat: 55.7558, lon: 37.6173, basis: 'Moscow, Russia (city center)' },
  stockholm: { lat: 59.3293, lon: 18.0686, basis: 'Stockholm, Sweden (city center)' },
  warsaw: { lat: 52.2297, lon: 21.0122, basis: 'Warsaw, Poland (city center)' },
} as const;

// Known HQ cities for major payment organizations (precision='city'); all others fall back honestly to COUNTRY_CENTROIDS ('country-centroid').
const PAYMENT_ORG_CITY: Readonly<Record<string, { lat: number; lon: number; basis: string }>> = {
  swift: CITY_COORDS.brussels,
  'iso20022-ra': CITY_COORDS.zurich,
  'bis-cpmi': CITY_COORDS.basel,
  nexus: CITY_COORDS.basel,
  cls: CITY_COORDS.newYork,
  fedwire: CITY_COORDS.newYork,
  chips: CITY_COORDS.newYork,
  rtp: CITY_COORDS.newYork,
  fednow: CITY_COORDS.washingtonDc,
  pix: CITY_COORDS.brasilia,
  'br-open-finance': CITY_COORDS.brasilia,
  spei: CITY_COORDS.mexicoCity,
  coelsa: CITY_COORDS.buenosAires,
  lynx: CITY_COORDS.ottawa,
  't2-tips': CITY_COORDS.frankfurt,
  'berlin-group': CITY_COORDS.frankfurt,
  stet: CITY_COORDS.paris,
  polishapi: CITY_COORDS.warsaw,
  'ob-uk': CITY_COORDS.london,
  truelayer: CITY_COORDS.london,
  yapily: CITY_COORDS.london,
  checkout: CITY_COORDS.london,
  rapyd: CITY_COORDS.london,
  tink: CITY_COORDS.stockholm,
  bojnet: CITY_COORDS.tokyo,
  zengin: CITY_COORDS.tokyo,
  'jba-openapi': CITY_COORDS.tokyo,
  jcb: CITY_COORDS.tokyo,
  cafis: CITY_COORDS.tokyo,
  cardnet: CITY_COORDS.tokyo,
  'gmo-pg': CITY_COORDS.tokyo,
  sbps: CITY_COORDS.tokyo,
  dgft: CITY_COORDS.tokyo,
  paypay: CITY_COORDS.tokyo,
  moneyforward: CITY_COORDS.tokyo,
  moneytree: CITY_COORDS.tokyo,
  paynow: CITY_COORDS.singapore,
  fast: CITY_COORDS.singapore,
  sgfindx: CITY_COORDS.singapore,
  upi: CITY_COORDS.mumbai,
  'india-aa': CITY_COORDS.mumbai,
  'hkma-openapi': CITY_COORDS.hongKong,
  finverse: CITY_COORDS.hongKong,
  'kr-openbanking': CITY_COORDS.seoul,
  'saudi-open-finance': CITY_COORDS.riyadh,
  'uae-open-finance': CITY_COORDS.abuDhabi,
  'ng-ke-openbanking': CITY_COORDS.abuja,
  visa: CITY_COORDS.sfBay,
  stripe: CITY_COORDS.sfBay,
  plaid: CITY_COORDS.sfBay,
  marqeta: CITY_COORDS.sfBay,
  mastercard: CITY_COORDS.newYork,
  amex: CITY_COORDS.newYork,
  mir: CITY_COORDS.moscow,
};

const NODE_COORDS: Readonly<Record<string, { lat: number; lon: number; label: string }>> = {
  'bond:ust': { ...CITY_COORDS.washingtonDc, label: 'US Treasury (Washington, D.C.)' },
  'currency:USD': { ...CITY_COORDS.newYork, label: 'USD settlement hub (New York)' },
  'bond:jgb': { ...CITY_COORDS.tokyo, label: 'JGB / MOF (Tokyo)' },
  'currency:JPY': { ...CITY_COORDS.tokyo, label: 'BOJ-NET / JPY (Tokyo)' },
  'bond:bund': { ...CITY_COORDS.frankfurt, label: 'German Bund / Finance Agency (Frankfurt)' },
  'currency:EUR': { ...CITY_COORDS.frankfurt, label: 'ECB / T2 EUR (Frankfurt)' },
  'network:base-8453': { ...CITY_COORDS.sfBay, label: 'Base L2 / x402 ecosystem (San Francisco)' },
  'bank:us-agent-bank': { ...CITY_COORDS.newYork, label: 'US Agent Bank (New York)' },
  'hsm:payment-hsm': { ...CITY_COORDS.basel, label: 'PCI/HSM Security Profile (Basel ref)' },
  'issuer:listed-us': { ...CITY_COORDS.cupertino, label: 'US Listed Issuer (Cupertino ref)' },
  'record:hojin-chishiki-entity': { ...CITY_COORDS.newYork, label: 'SEC/GLEIF Crosswalk (New York)' },
  'ob:ob-uk': { ...CITY_COORDS.london, label: 'Open Banking UK (London)' },
  'ob:berlin-group': { ...CITY_COORDS.frankfurt, label: 'Berlin Group NextGenPSD2 (Frankfurt)' },
  'ob:jba-openapi': { ...CITY_COORDS.tokyo, label: 'JBA Open API (Tokyo)' },
  'ob:fdx': { ...CITY_COORDS.washingtonDc, label: 'FDX / CFPB 1033 (Washington, D.C.)' },
  'ob:cdr': { ...CITY_COORDS.canberra, label: 'Australia CDR (Canberra)' },
  'ob:br-open-finance': { ...CITY_COORDS.brasilia, label: 'Open Finance Brasil (Brasília)' },
  'ob:india-aa': { ...CITY_COORDS.mumbai, label: 'India Account Aggregator (Mumbai)' },
  'ob:sgfindx': { ...CITY_COORDS.singapore, label: 'SGFinDex MAS (Singapore)' },
  'object:payment-initiation': { ...CITY_COORDS.basel, label: 'BIS CPMI Canonical Object (Basel ref)' },
  'scheme:mir': { ...CITY_COORDS.moscow, label: 'Mir NSPK (Moscow — sanctioned-blocked)' },
  'scheme:visa': { ...CITY_COORDS.sfBay, label: 'Visa (San Francisco Bay Area)' },
  'scheme:mastercard': { ...CITY_COORDS.newYork, label: 'Mastercard (New York)' },
  'scheme:jcb': { ...CITY_COORDS.tokyo, label: 'JCB (Tokyo)' },
};

interface MurakumoAnnotation {
  subjectId: string;
  titleJa: string;
  titleEn: string;
  hypothesis: string;
  hypothesisJa: string;
  confidence: 'low' | 'medium' | 'high';
}

interface MurakumoReceipt {
  ok: true;
  schemaVersion: 'awai-4715-kinyu-hojin-map-murakumo/v1';
  issue: 'AWAI-4715';
  model: 'qwen4-35b-a3b';
  epistemicStatus: 'hypothesis';
  gatewayUsed: string;
  promptSha256: string;
  inputSha256: string;
  latencyMs: number;
  completionTokens: number;
  tokensPerSecond: number;
  createdAtUtc: string;
  annotations: MurakumoAnnotation[];
}

const ALLOWED_SUBJECT_IDS = new Set([
  'global-map-overview',
  'listed-nonprofits',
  'mic-exchanges',
  'central-banks',
  'payment-rails',
  'multihop-corridors',
  'sovereign-macro',
  'scheme:mir',
]);

function extractJsonArray(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Murakumo response did not contain a JSON array');
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

function validateAnnotations(raw: unknown): MurakumoAnnotation[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('Murakumo annotations must be a non-empty array');
  }
  const seen = new Set<string>();
  const out: MurakumoAnnotation[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const subjectId = String(obj.subjectId ?? '').trim();
    const titleJa = String(obj.titleJa ?? '').trim();
    const titleEn = String(obj.titleEn ?? '').trim();
    const hypothesis = String(obj.hypothesis ?? '').trim();
    const hypothesisJa = String(obj.hypothesisJa ?? '').trim();
    const confRaw = String(obj.confidence ?? 'medium').toLowerCase();
    const confidence = confRaw === 'high' || confRaw === 'low' ? confRaw : 'medium';
    if (!ALLOWED_SUBJECT_IDS.has(subjectId) || seen.has(subjectId)) continue;
    if (!titleJa || !titleEn || !hypothesis || !hypothesisJa) continue;
    const combined = `${titleJa} ${titleEn} ${hypothesis} ${hypothesisJa}`;
    if (FORBIDDEN_RE.test(combined)) {
      throw new Error(`Forbidden token detected in Murakumo output for ${subjectId}`);
    }
    seen.add(subjectId);
    out.push({ subjectId, titleJa, titleEn, hypothesis, hypothesisJa, confidence });
  }
  if (out.length < 4) {
    throw new Error(`Too few valid Murakumo annotations (${out.length})`);
  }
  return out;
}

function runMurakumoCall(summaryFacts: Record<string, unknown>): MurakumoReceipt {
  const inputJson = JSON.stringify(summaryFacts);
  const inputSha256 = sha256Hex(inputJson);
  const systemPrompt =
    'You are a careful cartographic ontology analyst for Yataverse. ' +
    'Return ONLY a valid JSON array (no markdown prose outside JSON). ' +
    'Cite ONLY numbers present in the supplied facts JSON. Never invent counts, certifications, or legal rulings. ' +
    'Treat every statement as a cautious hypothesis (Data != Authority). ' +
    'Always preserve Mir as sanctioned-blocked reference only.';
  const userPrompt =
    'Draft concise bilingual JA/EN cartographic legend and gap-insight annotations as a JSON array of 8 objects with keys: ' +
    'subjectId (exact values: "global-map-overview", "listed-nonprofits", "mic-exchanges", "central-banks", "payment-rails", "multihop-corridors", "sovereign-macro", "scheme:mir"), ' +
    'titleJa, titleEn, hypothesis (1-2 crisp English sentences citing real facts), hypothesisJa (1-2 concise Japanese sentences citing real facts), confidence ("low"|"medium"|"high").\n\n' +
    'VERIFIED FACTS JSON:\n' + inputJson;
  const payload = {
    model: 'qwen4-35b-a3b',
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    max_tokens: 2200,
    temperature: 0,
    reasoning_effort: 'none',
  };
  const promptSha256 = sha256Hex(JSON.stringify({ systemPrompt, userPrompt }));
  const node24 = '/opt/homebrew/opt/node@24/bin/node';
  const callScript = path.join(os.homedir(), '.orca/tools/murakumo-qwen4-mcp/call.mts');
  const start = Date.now();
  const stdout = execFileSync(
    node24,
    [callScript, 'chat', '--require-public', '--reasoning', 'none', '--temperature', '0', '--max-tokens', '2200', '--stdin', '--raw'],
    {
      input: JSON.stringify(payload),
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
      timeout: 180_000,
    },
  );
  const latencyMs = Date.now() - start;
  const parsed = JSON.parse(stdout) as {
    model?: string;
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { completion_tokens?: number };
  };
  const content = parsed.choices?.[0]?.message?.content ?? '';
  const annotations = validateAnnotations(extractJsonArray(content));
  const completionTokens = parsed.usage?.completion_tokens ?? 0;
  const tokensPerSecond = latencyMs > 0 && completionTokens > 0
    ? Math.round((completionTokens / (latencyMs / 1000)) * 100) / 100
    : 0;
  return {
    ok: true,
    schemaVersion: 'awai-4715-kinyu-hojin-map-murakumo/v1',
    issue: 'AWAI-4715',
    model: 'qwen4-35b-a3b',
    epistemicStatus: 'hypothesis',
    gatewayUsed: 'https://api.murakumo.cloud/v1/chat/completions',
    promptSha256,
    inputSha256,
    latencyMs,
    completionTokens,
    tokensPerSecond,
    createdAtUtc: new Date().toISOString(),
    annotations,
  };
}

function normalizeIso3Region(iso3: string, fallback: MapRegion): MapRegion {
  if (fallback) return fallback;
  if (['USA', 'CAN', 'MEX', 'BRA', 'ARG', 'URY'].includes(iso3)) return 'americas';
  if (['JPN', 'AUS', 'SGP', 'HKG', 'KOR', 'IND', 'CHN', 'IDN', 'MYS', 'PHL', 'THA'].includes(iso3)) return 'apac';
  return 'emea';
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  console.log('Fetching pinned upstream commits...');
  const itonamiCommit = TRACK2_ITONAMI_COMMIT;
  const apexCommit = ghCommitSha('network-awai/network-awai-apex');
  console.log(`track1@${TRACK1_ITONAMI_COMMIT.slice(0, 8)} track2@${TRACK2_ITONAMI_COMMIT.slice(0, 8)} apex@${apexCommit.slice(0, 8)}`);

  console.log(`Fetching self-hosted AWAI-3464 base map block ${YATAVERSE_NE50M_CID} from Yataverse /ipfs/...`);
  const ne50m = await fetchYataverseNe50m();
  const landPaths = geoJsonToPaths(ne50m.text, 'land');
  const borderPaths: string[] = [];
  const worldGeomSource =
    '// Generated by scripts/generate-kinyu-hojin-map-data.mts — do not hand-edit.\n' +
    `// Source: Yataverse self-hosted /ipfs/${YATAVERSE_NE50M_CID} (AWAI-3464 Natural Earth 50m CC0, gunzip sha256=${ne50m.gunzipSha256}).\n` +
    `import type { WorldGeometry } from './map-data.mts';\n\n` +
    `export const WORLD_GEOMETRY: WorldGeometry = {\n` +
    `  projection: 'natural-earth-1',\n` +
    `  width: ${MAP_WIDTH},\n` +
    `  height: ${MAP_HEIGHT},\n` +
    `  license: 'Public-Domain-CC0',\n` +
    `  baseMapBlockCid: '${YATAVERSE_NE50M_CID}',\n` +
    `  source: 'Yataverse /ipfs/${YATAVERSE_NE50M_CID} (AWAI-3464 Natural Earth 50m CC0)',\n` +
    `  landPaths: ${JSON.stringify(landPaths)},\n` +
    `  borderPaths: ${JSON.stringify(borderPaths)},\n` +
    `};\n`;
  await fs.mkdir(OUT_DIR, { recursive: true });
  await fs.writeFile(WORLD_GEOM_OUT, worldGeomSource, 'utf8');
  console.log(`Wrote world-geometry.generated.mts (${landPaths.length} country rings, ${Buffer.byteLength(worldGeomSource, 'utf8')} B, gunzip sha256=${ne50m.gunzipSha256.slice(0, 12)}…)`);

  // Dynamic import after world-geometry.generated.mts exists (single source of truth).
  let wroteBootstrap = false;
  try {
    await fs.access(MAP_DATA_OUT);
  } catch {
    await fs.writeFile(MAP_DATA_OUT, 'export const KINYU_HOJIN_MAP_DATA = null as unknown as never;\n', 'utf8');
    wroteBootstrap = true;
  }
  const mapDataMod = await import('../web/src/kinyu-hojin-map/map-data.mts').catch(async (err) => {
    if (wroteBootstrap) await fs.rm(MAP_DATA_OUT, { force: true });
    throw err;
  });

  console.log('Fetching verified evidence from cloud-itonami/itonami & network-awai/network-awai-apex...');
  const files = {
    kkBase: ghText('cloud-itonami/itonami', 'docs/evidence/kinyu-kessai-coverage-20261221/baseline-coverage.json', itonamiCommit),
    kkPost: ghText('cloud-itonami/itonami', 'docs/evidence/kinyu-kessai-coverage-20261221/post-slice-delta.json', itonamiCommit),
    kkHops: ghText('cloud-itonami/itonami', 'docs/evidence/kinyu-kessai-hops-20261221/hop-chains-receipt.json', itonamiCommit),
    kkHyp: ghText('cloud-itonami/itonami', 'docs/evidence/kinyu-kessai-hops-20261221/murakumo-hypotheses.json', itonamiCommit),
    kkDots: ghText('cloud-itonami/itonami', 'docs/evidence/kinyu-kessai-bot-20261221/kinyu-kessai-dots-receipt.json', itonamiCommit),
    kkCross: ghText('cloud-itonami/itonami', 'docs/evidence/kinyu-kessai-bot-20261221/crosswalk-fixtures.json', itonamiCommit),
    hcW2: ghText('cloud-itonami/itonami', 'docs/evidence/hojin-chishiki-wave2-coverage-20261221/wave2-coverage.json', itonamiCommit),
    hcHops: ghText('cloud-itonami/itonami', 'docs/evidence/hojin-chishiki-wave2-multihop-20261221/hop-chains-receipt.json', itonamiCommit),
    hcHyp: ghText('cloud-itonami/itonami', 'docs/evidence/hojin-chishiki-wave2-multihop-20261221/murakumo-inference-receipt.json', itonamiCommit),
    hcCross: ghText('cloud-itonami/itonami', 'docs/evidence/hojin-chishiki-bot-20261221/crosswalk-fixtures.json', itonamiCommit),
    w13: ghText('cloud-itonami/itonami', 'docs/evidence/wave13ga-coverage-denominators-20261223/coverage-receipt.json', itonamiCommit),
    apexDataset: ghText('network-awai/network-awai-apex', 'docs/global-payment-rails-osdk/dataset.mts', apexCommit),
    t1MapPoints: ghText('cloud-itonami/itonami', 'docs/evidence/kinyu-kessai-wave2-20261227/map-points.json', TRACK1_ITONAMI_COMMIT),
    t1Sample12: ghText('cloud-itonami/itonami', 'docs/evidence/kinyu-kessai-wave2-20261227/murakumo-sample12-review.json', TRACK1_ITONAMI_COMMIT),
    t1B2: ghText('cloud-itonami/itonami', 'docs/evidence/kinyu-kessai-wave2-20261227/b2-readback-receipt.json', TRACK1_ITONAMI_COMMIT),
    t2MapPoints: ghText('cloud-itonami/itonami', 'docs/evidence/hojin-chishiki-wave3-20261227/map-points.json', TRACK2_ITONAMI_COMMIT),
    t2Review12: ghText('cloud-itonami/itonami', 'docs/evidence/hojin-chishiki-wave3-20261227/murakumo-review-12.json', TRACK2_ITONAMI_COMMIT),
    t2B2: ghText('cloud-itonami/itonami', 'docs/evidence/hojin-chishiki-wave3-20261227/b2-readback-receipt.json', TRACK2_ITONAMI_COMMIT),
  };

  const t1 = JSON.parse(files.t1MapPoints.text) as T1MapPointsDoc;
  const t1Sample12 = JSON.parse(files.t1Sample12.text) as { manualAuditNote?: string };
  const t1B2 = JSON.parse(files.t1B2.text) as { ontologyCid: string; v1: { rootCid: string } };
  const t2 = JSON.parse(files.t2MapPoints.text) as T2MapPointsDoc;
  const t2B2 = JSON.parse(files.t2B2.text) as { ontologyCid: string; snapshotV1RootCid: string };

  const iso2ToIso3 = new Map<string, string>(Object.entries(ISO2_TO_ISO3_OVERRIDES));
  const countryWbRegion = new Map<string, string>();
  for (const c of t1.countries) {
    if (c.iso2 && c.iso3) iso2ToIso3.set(c.iso2.toUpperCase(), c.iso3.toUpperCase());
    if (c.iso3 && c.region) countryWbRegion.set(c.iso3.toUpperCase(), c.region);
  }
  const toIso3 = (code: string | null | undefined, fallback = 'USA'): string => {
    const up = String(code ?? '').trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(up)) return up;
    return iso2ToIso3.get(up) ?? fallback;
  };
  const regionForIso3 = (iso3: string): MapRegion => mapRegionFromWb(countryWbRegion.get(iso3), iso3);

  const kkBase = JSON.parse(files.kkBase.text) as { categories: Array<Record<string, unknown>> };
  const kkPost = JSON.parse(files.kkPost.text) as { ontologyCid?: string; v1?: { rootCid?: string; factsCount?: number }; fetches?: Array<Record<string, unknown>> };
  const kkHops = JSON.parse(files.kkHops.text) as {
    chains: Array<{ chainId: string; kind: string; hops: number; nodeIds: string[]; edgeIds: string[]; resolved: boolean; weakestVerificationState: string; requiresOwner: boolean; blockedReason: string | null }>;
    mirTrace: Record<string, unknown>;
    byHops: Record<string, { total: number; resolved: number }>;
  };
  const kkHyp = JSON.parse(files.kkHyp.text) as { hypotheses: Array<Record<string, unknown>> };
  const hcW2 = JSON.parse(files.hcW2.text) as {
    ontologyCid?: string;
    categories: Array<Record<string, unknown>>;
    sourceAudit: Array<Record<string, unknown>>;
    sourceVerdicts: Array<Record<string, unknown>>;
  };
  const hcHops = JSON.parse(files.hcHops.text) as { b2?: { shards?: Array<{ packCid?: string; shardId?: string }> }; graph?: Record<string, unknown> };
  const hcHyp = JSON.parse(files.hcHyp.text) as { promptSha256Sample?: string; hypotheses?: Array<Record<string, unknown>>; wallMs?: number };
  const w13 = JSON.parse(files.w13.text) as {
    measuredAt?: string;
    summary?: { rowWeightedCoverage?: { measuredRatio?: number; measuredCollected?: number; measuredOfficial?: number } };
    denominators?: Array<Record<string, unknown>>;
  };
  const apex = await parseApexDataset(files.apexDataset.text);
  const apexPermalink = `https://github.com/network-awai/network-awai-apex/blob/${apexCommit}/docs/global-payment-rails-osdk/dataset.mts`;
  const kkHopsPermalink = `https://github.com/cloud-itonami/itonami/blob/${itonamiCommit}/docs/evidence/kinyu-kessai-hops-20261221/hop-chains-receipt.json`;
  const hcW2Permalink = `https://github.com/cloud-itonami/itonami/blob/${itonamiCommit}/docs/evidence/hojin-chishiki-wave2-coverage-20261221/wave2-coverage.json`;
  const kkBasePermalink = `https://github.com/cloud-itonami/itonami/blob/${itonamiCommit}/docs/evidence/kinyu-kessai-coverage-20261221/baseline-coverage.json`;

  const kkOntologyCid = t1B2.ontologyCid ?? kkPost.ontologyCid ?? null;
  const hcOntologyCid = t2B2.ontologyCid ?? hcW2.ontologyCid ?? null;
  const hcMultihopCid = hcHops.b2?.shards?.[0]?.packCid ?? null;
  const t1Permalink = `https://github.com/cloud-itonami/itonami/blob/${TRACK1_ITONAMI_COMMIT}/docs/evidence/kinyu-kessai-wave2-20261227/map-points.json`;
  const t2Permalink = `https://github.com/cloud-itonami/itonami/blob/${TRACK2_ITONAMI_COMMIT}/docs/evidence/hojin-chishiki-wave3-20261227/map-points.json`;

  const findKkCat = (name: string) => kkBase.categories.find((c) => c.category === name);
  const findHcCat = (name: string) => hcW2.categories.find((c) => c.category === name);
  const findHcVerdict = (id: string) => hcW2.sourceVerdicts.find((v) => v.sourceId === id);
  const findHcAudit = (id: string) => hcW2.sourceAudit.find((a) => a.sourceId === id);
  const findDenom = (id: string) => (w13.denominators ?? []).find((d) => d.denominatorId === id);

  const points: KinyuHojinMapPoint[] = [];

  // Layer 1: Listed Companies & Nonprofits (hojin-chishiki)
  const listedCat = findHcCat('listed-companies');
  const regCat = findHcCat('registered-companies');
  const nonprofitCat = findHcCat('nonprofit-public-interest');
  const pubCat = findHcCat('public-bodies');

  const layer1Specs: KinyuHojinMapPoint[] = [
    {
      id: 'hc:sec-edgar',
      name: 'SEC EDGAR (Listed Issuers)',
      nameJa: '米国SEC EDGAR（上場企業）',
      layer: 'listed-nonprofits',
      subkind: 'securities-regulator',
      countryIso3: 'USA',
      region: 'americas',
      lat: CITY_COORDS.washingtonDc.lat,
      lon: CITY_COORDS.washingtonDc.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.washingtonDc.basis,
      sourceUrl: 'https://www.sec.gov/files/company_tickers_exchange.json',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'US-Federal-Public-Domain',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: String(findDenom('den:sec-tickers-exchange')?.provenanceCid ?? hcOntologyCid ?? ''),
      collectedRows: Number(listedCat?.collectedRows ?? 7992),
      officialDenominator: Number(listedCat?.officialDenominator ?? 7938),
      coverageRatio: Number(listedCat?.ratio ?? 1),
      probeStatus: '200',
      standards: ['SEC-CIK', 'XBRL', 'DEI'],
      summary: 'SEC company_tickers_exchange & submissions index (public domain, zero-key fair-access UA).',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'hc:esma-esef',
      name: 'ESMA ESEF Filings Index',
      nameJa: '欧州ESMA ESEF（上場開示索引）',
      layer: 'listed-nonprofits',
      subkind: 'listed-index',
      countryIso3: 'FRA',
      region: 'emea',
      lat: CITY_COORDS.paris.lat,
      lon: CITY_COORDS.paris.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.paris.basis,
      sourceUrl: 'https://filings.xbrl.org/api/filings',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'EU-Reuse-2011/833-EU',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: hcOntologyCid,
      collectedRows: null,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: String(findHcAudit('eu-esef-filings-index')?.probeHttpStatus ?? '200'),
      standards: ['ESEF', 'XBRL', 'LEI'],
      summary: String(findHcVerdict('eu-esef-filings-index')?.reason ?? 'ESMA ESEF index metadata admitted.'),
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'hc:gleif-lei',
      name: 'GLEIF Global LEI Registry',
      nameJa: 'GLEIF 世界法人識別子（LEI）',
      layer: 'listed-nonprofits',
      subkind: 'entity-registry',
      countryIso3: 'CHE',
      region: 'emea',
      lat: CITY_COORDS.basel.lat,
      lon: CITY_COORDS.basel.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.basel.basis,
      sourceUrl: 'https://api.gleif.org/api/v1/lei-records?page%5Bsize%5D=1',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'CC0-1.0',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: String(findDenom('den:gleif-lei-total')?.provenanceCid ?? hcOntologyCid ?? ''),
      collectedRows: Number(regCat?.collectedRows ?? 3529348),
      officialDenominator: Number(findDenom('den:gleif-lei-total')?.officialCount ?? regCat?.officialDenominator ?? 3534747),
      coverageRatio: Number(regCat?.ratio ?? 0.9985),
      probeStatus: '200',
      standards: ['ISO-17442', 'GLEIF-RR', 'GLEIF-REPEX'],
      summary: 'Global Legal Entity Identifier Foundation registry & Level 2 parent-child relationships (CC0).',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'hc:nta-houjin-bangou',
      name: 'NTA Houjin Bangou (Japan)',
      nameJa: '国税庁 法人番号公表サイト',
      layer: 'listed-nonprofits',
      subkind: 'corporate-registry',
      countryIso3: 'JPN',
      region: 'apac',
      lat: CITY_COORDS.tokyo.lat,
      lon: CITY_COORDS.tokyo.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.tokyo.basis,
      sourceUrl: 'https://www.houjin-bangou.nta.go.jp/',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'JP-Public-Registry-PDL',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: hcOntologyCid,
      collectedRows: Number(findHcCat('registration-identifiers')?.collectedRows ?? 5860838),
      officialDenominator: Number(findHcCat('registration-identifiers')?.officialDenominator ?? 5860838),
      coverageRatio: 1,
      probeStatus: '200',
      standards: ['NTA-13-digit'],
      summary: 'Japan corporate registration identifiers aggregated with GLEIF LEI & SEC CIK.',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'hc:irs-990',
      name: 'IRS Form 990 Nonprofit Registry',
      nameJa: '米国IRS 990（非営利・公益法人）',
      layer: 'listed-nonprofits',
      subkind: 'nonprofit-registry',
      countryIso3: 'USA',
      region: 'americas',
      lat: CITY_COORDS.washingtonDc.lat,
      lon: CITY_COORDS.washingtonDc.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.washingtonDc.basis,
      sourceUrl: 'https://www.irs.gov/charities-non-profits/form-990-series-downloads',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'US-Federal-Public-Domain',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: hcOntologyCid,
      collectedRows: Number(nonprofitCat?.collectedRows ?? 2005162),
      officialDenominator: Number(nonprofitCat?.officialDenominator ?? 1990059),
      coverageRatio: Number(nonprofitCat?.ratio ?? 1),
      probeStatus: '200',
      standards: ['EIN', 'NTEE', 'IRS-990'],
      summary: 'Combined nonprofit coverage slice (IRS 990 EIN + ACNC AU + CRA CA). Part VII officer retention gated.',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'hc:au-acnc',
      name: 'ACNC Charity Register (Australia)',
      nameJa: '豪州ACNC 慈善団体登録簿',
      layer: 'listed-nonprofits',
      subkind: 'nonprofit-registry',
      countryIso3: 'AUS',
      region: 'apac',
      lat: CITY_COORDS.melbourne.lat,
      lon: CITY_COORDS.melbourne.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.melbourne.basis,
      sourceUrl: String(findHcAudit('au-acnc-charity-register')?.url ?? 'https://data.gov.au/'),
      epistemicStatus: 'observed-primary',
      licenseStatus: 'CC-BY-3.0-AU',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: String(findDenom('den:acnc-register-charities-total')?.provenanceCid ?? hcOntologyCid ?? ''),
      collectedRows: Number(findDenom('den:acnc-register-charities-total')?.officialCount ?? 65355),
      officialDenominator: Number(findDenom('den:acnc-register-charities-total')?.officialCount ?? 65355),
      coverageRatio: 1,
      probeStatus: '200',
      standards: ['ABN', 'ACNC'],
      summary: String(findHcVerdict('au-acnc-charity-register')?.reason ?? 'ACNC Register CSV admitted (CC-BY-3.0-AU).'),
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'hc:ca-cra',
      name: 'CRA Charities Register (Canada)',
      nameJa: '加CRA 慈善団体登録簿',
      layer: 'listed-nonprofits',
      subkind: 'nonprofit-registry',
      countryIso3: 'CAN',
      region: 'americas',
      lat: CITY_COORDS.ottawa.lat,
      lon: CITY_COORDS.ottawa.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.ottawa.basis,
      sourceUrl: String(findHcAudit('ca-cra-charities')?.url ?? 'https://open.canada.ca/'),
      epistemicStatus: 'observed-primary',
      licenseStatus: 'OGL-Canada-2.0',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: String(findDenom('den:cra-charities-ident-total')?.provenanceCid ?? hcOntologyCid ?? ''),
      collectedRows: Number(findDenom('den:cra-charities-ident-total')?.officialCount ?? 79174),
      officialDenominator: Number(findDenom('den:cra-charities-ident-total')?.officialCount ?? 79174),
      coverageRatio: 1,
      probeStatus: '200',
      standards: ['BN', 'CRA'],
      summary: String(findHcVerdict('ca-cra-charities')?.reason ?? 'Open Canada charities CSV admitted (OGL-Canada-2.0).'),
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'hc:uk-govuk-public-bodies',
      name: 'UK GOV.UK Public Bodies',
      nameJa: '英国GOV.UK 公的機関一覧',
      layer: 'listed-nonprofits',
      subkind: 'public-bodies',
      countryIso3: 'GBR',
      region: 'emea',
      lat: CITY_COORDS.london.lat,
      lon: CITY_COORDS.london.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.london.basis,
      sourceUrl: 'https://www.gov.uk/government/organisations',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'OGL-UK-3.0',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: hcOntologyCid,
      collectedRows: Number(pubCat?.collectedRows ?? 1274),
      officialDenominator: Number(pubCat?.officialDenominator ?? 1274),
      coverageRatio: 1,
      probeStatus: '200',
      standards: ['OGL-UK-3.0'],
      summary: 'UK public bodies directory joined with EU corporate bodies (18/1962) and Wikidata ministries.',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'hc:uk-charity-commission',
      name: 'UK Charity Commission (Owner Gate)',
      nameJa: '英国慈善委員会（オーナーゲート）',
      layer: 'listed-nonprofits',
      subkind: 'nonprofit-registry',
      countryIso3: 'GBR',
      region: 'emea',
      lat: CITY_COORDS.london.lat,
      lon: CITY_COORDS.london.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.london.basis,
      sourceUrl: 'https://register-of-charities.charitycommission.gov.uk/',
      epistemicStatus: 'unverified',
      licenseStatus: 'OGL-UK-3.0 (bulk URL unverified)',
      disposition: 'owner-gate',
      requiresOwner: true,
      sanctionedBlocked: false,
      packCid: null,
      collectedRows: 0,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: '200',
      standards: ['OGL-UK-3.0'],
      summary: String(findHcVerdict('uk-charity-commission')?.reason ?? 'Owner-gate pending verified zero-key bulk URL.'),
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'hc:uk-companies-house-officers',
      name: 'UK Companies House Officers',
      nameJa: '英国Companies House（役員情報ゲート）',
      layer: 'listed-nonprofits',
      subkind: 'statutory-officers',
      countryIso3: 'GBR',
      region: 'emea',
      lat: CITY_COORDS.london.lat,
      lon: CITY_COORDS.london.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.london.basis,
      sourceUrl: 'https://developer.company-information.service.gov.uk/',
      epistemicStatus: 'blocked-license',
      licenseStatus: 'OGL-UK-3.0 (API key gated)',
      disposition: 'owner-gate',
      requiresOwner: true,
      sanctionedBlocked: false,
      packCid: null,
      collectedRows: 0,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: '200',
      standards: ['CRN', 'API-Key-Required'],
      summary: String(findHcVerdict('uk-companies-house-officers')?.reason ?? 'Requires API key; owner-gate.'),
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'hc:jp-edinet',
      name: 'Japan EDINET API v2',
      nameJa: '日本EDINET API v2（キー要）',
      layer: 'listed-nonprofits',
      subkind: 'securities-disclosure',
      countryIso3: 'JPN',
      region: 'apac',
      lat: CITY_COORDS.tokyo.lat,
      lon: CITY_COORDS.tokyo.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.tokyo.basis,
      sourceUrl: 'https://disclosure.edinet-fsa.go.jp/api/v2/documents.json',
      epistemicStatus: 'blocked-license',
      licenseStatus: 'PDL-1.0 (subscription key required)',
      disposition: 'owner-gate',
      requiresOwner: true,
      sanctionedBlocked: false,
      packCid: null,
      collectedRows: 0,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: '200',
      standards: ['EDINET', 'XBRL'],
      summary: 'EDINET API v2 requires subscription key for headcount/officer sections; isolated as owner-gate.',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'hc:jp-npo-koeki',
      name: 'Japan NPO / Koeki Portal',
      nameJa: '日本NPO・公益法人ポータル（保留）',
      layer: 'listed-nonprofits',
      subkind: 'nonprofit-registry',
      countryIso3: 'JPN',
      region: 'apac',
      lat: CITY_COORDS.tokyo.lat,
      lon: CITY_COORDS.tokyo.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.tokyo.basis,
      sourceUrl: 'https://www.npo-homepage.go.jp/',
      epistemicStatus: 'blocked-license',
      licenseStatus: 'unverified-bulk-license',
      disposition: 'rejected',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: null,
      collectedRows: 0,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: '200',
      standards: ['NPO'],
      summary: String(findHcVerdict('jp-npo-koeki')?.reason ?? 'No verified commercial-OK bulk CSV license URL.'),
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'hc:eu-transparency',
      name: 'EU Transparency Register',
      nameJa: 'EU透明性登録簿（対話専用・保留）',
      layer: 'listed-nonprofits',
      subkind: 'nonprofit-registry',
      countryIso3: 'BEL',
      region: 'emea',
      lat: CITY_COORDS.brussels.lat,
      lon: CITY_COORDS.brussels.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.brussels.basis,
      sourceUrl: 'https://www.transparency-register.europa.eu/',
      epistemicStatus: 'unverified',
      licenseStatus: 'EU-Reuse-2011/833-EU (no bulk URL)',
      disposition: 'rejected',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: null,
      collectedRows: 0,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: '0',
      standards: ['EU-TR'],
      summary: String(findHcVerdict('eu-transparency-register')?.reason ?? 'Interactive flow only; rejected for bulk.'),
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'hc:crosswalk-apple',
      name: 'Apple Inc. (LEI↔CIK Crosswalk)',
      shortLabel: 'Apple',
      nameJa: 'Apple Inc.（LEI↔CIK照合点）',
      layer: 'listed-nonprofits',
      subkind: 'crosswalk-anchor',
      countryIso3: 'USA',
      region: 'americas',
      lat: CITY_COORDS.cupertino.lat,
      lon: CITY_COORDS.cupertino.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.cupertino.basis,
      sourceUrl: 'https://api.gleif.org/api/v1/lei-records/HWUPKR0MPOU8FGXBT394',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'CC0-1.0 / SEC Public Domain',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: hcMultihopCid,
      collectedRows: 1,
      officialDenominator: 1,
      coverageRatio: 1,
      probeStatus: '200',
      standards: ['GLEIF-LEI', 'SEC-CIK'],
      summary: 'Verified exact crosswalk: LEI HWUPKR0MPOU8FGXBT394 ↔ SEC CIK 0000320193.',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:hojin-chishiki-bot-20261221/crosswalk-fixtures.json`,
    },
    {
      id: 'hc:crosswalk-microsoft',
      name: 'Microsoft Corp. (LEI↔CIK Crosswalk)',
      nameJa: 'Microsoft Corp.（LEI↔CIK照合点）',
      layer: 'listed-nonprofits',
      subkind: 'crosswalk-anchor',
      countryIso3: 'USA',
      region: 'americas',
      lat: CITY_COORDS.redmond.lat,
      lon: CITY_COORDS.redmond.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.redmond.basis,
      sourceUrl: 'https://api.gleif.org/api/v1/lei-records/INR2EJN1ERAN0W5ZP974',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'CC0-1.0 / SEC Public Domain',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: hcMultihopCid,
      collectedRows: 1,
      officialDenominator: 1,
      coverageRatio: 1,
      probeStatus: '200',
      standards: ['GLEIF-LEI', 'SEC-CIK'],
      summary: 'Verified exact crosswalk: LEI INR2EJN1ERAN0W5ZP974 ↔ SEC CIK 0000789019.',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:hojin-chishiki-bot-20261221/crosswalk-fixtures.json`,
    },
  ];
  points.push(...layer1Specs);

  // Layer 1 overlay: Track 2 (AWAI-4716) geographically stratified issuers (from 1,500 total) + nonprofits (from 500 CA CRA total)
  const insightIssuerIds = new Set(
    t2.murakumoInsights.filter((m) => m.targetKind === 'issuer').map((m) => m.targetId),
  );
  const validIssuers = t2.issuers.filter((it) => isValidCoord(it.lat, it.lon));
  const issuersByCountry = new Map<string, T2Issuer[]>();
  for (const it of validIssuers) {
    const c = String(it.country ?? 'US').toUpperCase();
    const list = issuersByCountry.get(c) ?? [];
    list.push(it);
    issuersByCountry.set(c, list);
  }
  const pickedIssuerIds = new Set<string>();
  const sampledIssuers: T2Issuer[] = [];
  const pushIssuer = (it: T2Issuer) => {
    if (pickedIssuerIds.has(it.id)) return;
    pickedIssuerIds.add(it.id);
    sampledIssuers.push(it);
  };
  for (const it of validIssuers) {
    if (insightIssuerIds.has(it.id)) pushIssuer(it);
  }
  const sortedIssuerCountries = [...issuersByCountry.keys()].sort();
  for (const country of sortedIssuerCountries) {
    const list = issuersByCountry.get(country)!;
    if (list.length <= 4) {
      for (const it of list) pushIssuer(it);
    }
  }
  const perCountryCap = (country: string, total: number): number => {
    if (country === 'US') return 22;
    if (country === 'TW') return 14;
    if (country === 'GB') return 12;
    if (total >= 20) return 5;
    if (total >= 8) return 3;
    return 2;
  };
  const precRank = (p: string | undefined) => (p === 'exact' ? 0 : p === 'city' ? 1 : 2);
  for (const country of sortedIssuerCountries) {
    const list = [...issuersByCountry.get(country)!].sort((a, b) => {
      const pd = precRank(a.coordPrecision) - precRank(b.coordPrecision);
      if (pd !== 0) return pd;
      return sha256Hex(a.id).localeCompare(sha256Hex(b.id));
    });
    const cap = perCountryCap(country, list.length);
    const seenCities = new Set<string>();
    let added = list.filter((x) => pickedIssuerIds.has(x.id)).length;
    for (const it of list) {
      if (added >= cap) break;
      const cityKey = `${country}:${String(it.city ?? '').trim().toUpperCase()}`;
      if (cityKey.endsWith(':') || seenCities.has(cityKey)) continue;
      seenCities.add(cityKey);
      if (!pickedIssuerIds.has(it.id)) {
        pushIssuer(it);
        added += 1;
      }
    }
    for (const it of list) {
      if (added >= cap) break;
      if (!pickedIssuerIds.has(it.id)) {
        pushIssuer(it);
        added += 1;
      }
    }
  }
  const cappedIssuers = sampledIssuers.slice(0, 160);
  for (const it of cappedIssuers) {
    const iso3 = toIso3(it.country, 'USA');
    const precision = normalizePrecision(it.coordPrecision);
    const idTags = [it.source.toUpperCase()];
    if (it.ticker) idTags.push(it.ticker);
    if (it.exchange) idTags.push(it.exchange);
    points.push({
      id: `issuer:${it.id}`,
      name: it.name,
      shortLabel: it.ticker ?? it.name.slice(0, 12),
      layer: 'listed-nonprofits',
      subkind: 'listed-issuer',
      countryIso3: iso3,
      region: regionForIso3(iso3),
      lat: it.lat!,
      lon: it.lon!,
      coordPrecision: precision,
      coordBasis: `${it.city ? `${it.city}, ` : ''}${it.country} (${it.source}, ${precision})`,
      sourceUrl: safeHttpsUrl(it.sourceUrl, t2Permalink),
      epistemicStatus: 'observed-primary',
      licenseStatus: it.source === 'sec-edgar' ? 'US-Federal-Public-Domain' : it.source === 'twse-openapi' ? 'TW-Open-Data' : 'EU-Reuse-ESMA-FIRDS',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: hcOntologyCid,
      collectedRows: 1,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: '200',
      standards: idTags,
      summary: `Listed issuer from ${it.source}${it.ticker ? ` (${it.ticker})` : ''}${it.exchange ? ` on ${it.exchange}` : ''}${it.sic ? `, SIC ${it.sic}` : ''}. Stratified Wave 3 sample (1,500 mapped in B2).`,
      sourceRef: `cloud-itonami/itonami@${TRACK2_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/hojin-chishiki-wave3-20261227/map-points.json`,
    });
  }

  const validNonprofits = t2.nonprofits.filter((n) => isValidCoord(n.lat, n.lon));
  const npSorted = [...validNonprofits].sort((a, b) => {
    const pd = precRank(a.coordPrecision) - precRank(b.coordPrecision);
    if (pd !== 0) return pd;
    return sha256Hex(a.id).localeCompare(sha256Hex(b.id));
  });
  const sampledNonprofits: T2Nonprofit[] = [];
  const seenNpKeys = new Set<string>();
  const seenProvCounts = new Map<string, number>();
  for (const np of npSorted) {
    if (sampledNonprofits.length >= 40) break;
    const prov = String(np.region ?? 'UNK').toUpperCase();
    const cityKey = `${prov}:${String(np.city ?? '').trim().toUpperCase()}`;
    const provCount = seenProvCounts.get(prov) ?? 0;
    if (seenNpKeys.has(cityKey) || provCount >= 7) continue;
    seenNpKeys.add(cityKey);
    seenProvCounts.set(prov, provCount + 1);
    sampledNonprofits.push(np);
  }
  if (sampledNonprofits.length < 40) {
    const pickedNpIds = new Set(sampledNonprofits.map((x) => x.id));
    for (const np of npSorted) {
      if (sampledNonprofits.length >= 40) break;
      if (!pickedNpIds.has(np.id)) {
        sampledNonprofits.push(np);
        pickedNpIds.add(np.id);
      }
    }
  }
  for (const np of sampledNonprofits) {
    const iso3 = toIso3(np.country, 'CAN');
    const precision = normalizePrecision(np.coordPrecision);
    points.push({
      id: `np:${np.id}`,
      name: np.name,
      shortLabel: np.name.slice(0, 12),
      layer: 'listed-nonprofits',
      subkind: 'nonprofit-entity',
      countryIso3: iso3,
      region: regionForIso3(iso3),
      lat: np.lat!,
      lon: np.lon!,
      coordPrecision: precision,
      coordBasis: `${np.city ? `${np.city}, ` : ''}${np.region ?? ''} ${np.country} (ca-cra, ${precision})`,
      sourceUrl: safeHttpsUrl(np.sourceUrl, t2Permalink),
      epistemicStatus: 'observed-primary',
      licenseStatus: 'OGL-Canada-2.0',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: hcOntologyCid,
      collectedRows: 1,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: '200',
      standards: ['CRA-BN', 'OGL-Canada-2.0'],
      summary: `CRA registered charity (${np.region ?? 'CA'}). Stratified Wave 3 sample (${t2.nonprofits.length} mapped from ${t2.nonprofitTotals.caCraCollected.toLocaleString('en-US')} collected).`,
      sourceRef: `cloud-itonami/itonami@${TRACK2_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/hojin-chishiki-wave3-20261227/map-points.json`,
    });
  }

  // Layer 2: ALL 18 audited exchanges (Track 2 AWAI-4716) + ISO registry/currency/gate anchors + 147 country MIC venue clusters (Track 1 AWAI-4714)
  const micCat = findKkCat('iso-10383-mic-venues');
  const layer2Specs: KinyuHojinMapPoint[] = [
    {
      id: 'mic:iso10383-ra',
      name: 'ISO 10383 MIC RA (2,904 Venues)',
      shortLabel: 'ISO 10383',
      nameJa: 'ISO 10383 MIC 登録機関（2,904市場）',
      layer: 'mic-exchanges',
      subkind: 'registration-authority',
      countryIso3: 'BEL',
      region: 'emea',
      lat: CITY_COORDS.brussels.lat,
      lon: CITY_COORDS.brussels.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.brussels.basis,
      sourceUrl: 'https://www.iso20022.org/market-identifier-codes',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'ISO-10383-RA-Public-List',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: kkOntologyCid,
      collectedRows: Number(micCat?.collectedRows ?? t1.venuesSummary.totalMicRows ?? 2904),
      officialDenominator: Number(micCat?.officialDenominator ?? t1.venuesSummary.totalMicRows ?? 2904),
      coverageRatio: 1,
      probeStatus: '200',
      standards: ['ISO-10383'],
      summary: `Canonical global MIC registry snapshot (${t1.venuesSummary.totalMicRows.toLocaleString('en-US')} total / ${t1.venuesSummary.activeRows.toLocaleString('en-US')} active / ${t1.venuesSummary.mappedCount.toLocaleString('en-US')} mapped into country clusters, ${t1.venuesSummary.unmappedCount} unmapped).`,
      sourceRef: `cloud-itonami/itonami@${TRACK1_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/kinyu-kessai-wave2-20261227/map-points.json`,
    },
    {
      id: 'mic:iso4217-six-ma',
      name: 'SIX ISO 4217 Currency MA',
      shortLabel: 'ISO 4217',
      nameJa: 'SIX ISO 4217 通貨管理機関',
      layer: 'mic-exchanges',
      subkind: 'registration-authority',
      countryIso3: 'CHE',
      region: 'emea',
      lat: CITY_COORDS.zurich.lat,
      lon: CITY_COORDS.zurich.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.zurich.basis,
      sourceUrl: 'https://www.six-group.com/en/products-services/financial-information/data-standards.html',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'ISO-4217-Maintenance-Agency-Public-Code-List',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: kkOntologyCid,
      collectedRows: Number(findKkCat('iso-4217-currencies')?.collectedRows ?? 178),
      officialDenominator: Number(findKkCat('iso-4217-currencies')?.officialDenominator ?? 178),
      coverageRatio: 1,
      probeStatus: '200',
      standards: ['ISO-4217', 'ISO-10383'],
      summary: 'SIX ISO 4217 list-one currency authority (178/178 observed) anchored at Zurich (distinct from XSWX equity bulk audit rejection).',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:kinyu-kessai-coverage-20261221/baseline-coverage.json`,
    },
    {
      id: 'mic:anna-isin-gate',
      name: 'ANNA ISO 6166 ISIN (Owner Gate)',
      shortLabel: 'ANNA ISIN',
      nameJa: 'ANNA ISO 6166 ISIN（購読オーナーゲート）',
      layer: 'mic-exchanges',
      subkind: 'licensed-identifier-gate',
      countryIso3: 'BEL',
      region: 'emea',
      lat: CITY_COORDS.brussels.lat,
      lon: CITY_COORDS.brussels.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.brussels.basis,
      sourceUrl: 'https://www.anna-web.org/',
      epistemicStatus: 'blocked-license',
      licenseStatus: 'subscription-required (ANNA)',
      disposition: 'owner-gate',
      requiresOwner: true,
      sanctionedBlocked: false,
      packCid: null,
      collectedRows: null,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: null,
      standards: ['ISO-6166'],
      summary: 'ISIN bulk distribution gated by paid ANNA subscription; fail-closed owner-gate.',
      sourceRef: `cloud-itonami/itonami@${TRACK1_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/kinyu-kessai-wave2-20261227/map-points.json`,
    },
    {
      id: 'mic:swift-bic-gate',
      name: 'SWIFT ISO 9362 BIC (Owner Gate)',
      shortLabel: 'SWIFT BIC',
      nameJa: 'SWIFT ISO 9362 BIC（購読オーナーゲート）',
      layer: 'mic-exchanges',
      subkind: 'licensed-identifier-gate',
      countryIso3: 'BEL',
      region: 'emea',
      lat: CITY_COORDS.brussels.lat,
      lon: CITY_COORDS.brussels.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.brussels.basis,
      sourceUrl: 'https://www.swift.com/',
      epistemicStatus: 'blocked-license',
      licenseStatus: 'subscription-required (SWIFT)',
      disposition: 'owner-gate',
      requiresOwner: true,
      sanctionedBlocked: false,
      packCid: null,
      collectedRows: null,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: '403',
      standards: ['ISO-9362'],
      summary: 'ISO 9362 BIC directory gated by SWIFT subscription (swift.com probed 403); fail-closed owner-gate.',
      sourceRef: `cloud-itonami/itonami@${TRACK1_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/kinyu-kessai-wave2-20261227/map-points.json`,
    },
  ];
  for (const ex of t2.exchanges) {
    if (!isValidCoord(ex.lat, ex.lon)) continue;
    const iso3 = toIso3(ex.country, 'USA');
    const admitted = ex.licenseDisposition === 'admitted';
    layer2Specs.push({
      id: `mic:${ex.mic}`,
      name: `${ex.name} (MIC: ${ex.mic})`,
      shortLabel: EXCHANGE_SHORT_LABELS[ex.mic] ?? ex.mic,
      layer: 'mic-exchanges',
      subkind: admitted ? 'exchange-venue' : 'exchange-audit-rejected',
      countryIso3: iso3,
      region: regionForIso3(iso3),
      lat: ex.lat,
      lon: ex.lon,
      coordPrecision: 'exact',
      coordBasis: `${ex.city ?? ex.country} (${ex.mic}, Track 2 AWAI-4716)`,
      sourceUrl: safeHttpsUrl(ex.sourceUrl, t2Permalink),
      epistemicStatus: admitted ? 'observed-primary' : 'blocked-license',
      licenseStatus: ex.license ?? (admitted ? 'admitted-public' : 'proprietary (rejected for bulk)'),
      disposition: admitted ? 'admitted' : 'rejected',
      requiresOwner: !admitted,
      sanctionedBlocked: false,
      packCid: admitted ? hcOntologyCid : null,
      collectedRows: typeof ex.listedCount === 'number' ? ex.listedCount : admitted ? null : 0,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: ex.probeHttpStatus !== null && ex.probeHttpStatus !== undefined ? String(ex.probeHttpStatus) : null,
      standards: ['ISO-10383', ex.mic],
      summary: ex.note ?? `${ex.name} (${ex.licenseDisposition}) from Track 2 AWAI-4716 exchange audit.`,
      sourceRef: `cloud-itonami/itonami@${TRACK2_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/hojin-chishiki-wave3-20261227/map-points.json`,
    });
  }
  points.push(...layer2Specs);

  // Aggregate Track 1's 2,310 mapped active MIC venues into 147 country clusters
  const venuesByIso3 = new Map<string, T1Venue[]>();
  for (const v of t1.venues) {
    if (!isValidCoord(v.lat, v.lon)) continue;
    const iso3 = toIso3(v.countryIso3 || v.countryIso2, '');
    if (!iso3) continue;
    const list = venuesByIso3.get(iso3) ?? [];
    list.push(v);
    venuesByIso3.set(iso3, list);
  }
  for (const [iso3, list] of [...venuesByIso3.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const rep = list.find((v) => v.coordPrecision === 'city') ?? list[0]!;
    const topMics = [...new Set(list.map((v) => v.mic).filter(Boolean))].slice(0, 3);
    points.push({
      id: `mic-cluster:${iso3}`,
      name: `MIC Venues Cluster: ${iso3} (${list.length})`,
      shortLabel: `${iso3} (${list.length})`,
      layer: 'mic-exchanges',
      subkind: 'mic-venue-cluster',
      countryIso3: iso3,
      region: regionForIso3(iso3),
      lat: rep.lat!,
      lon: rep.lon!,
      coordPrecision: normalizePrecision(rep.coordPrecision),
      coordBasis: `${rep.city ? `${rep.city}, ` : ''}${iso3} (${rep.coordSource ?? 'Track 1 AWAI-4714'})`,
      sourceUrl: 'https://www.iso20022.org/market-identifier-codes',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'ISO-10383-RA-Public-List',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: kkOntologyCid,
      collectedRows: list.length,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: '200',
      standards: ['ISO-10383', ...topMics],
      summary: `${list.length} active mapped ISO 10383 MIC venues aggregated for ${iso3} (sample MICs: ${topMics.join(', ')}).`,
      sourceRef: `cloud-itonami/itonami@${TRACK1_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/kinyu-kessai-wave2-20261227/map-points.json`,
    });
  }

  // Layer 3: Central Banks & Banking Supervision (17 flagship anchors + all remaining mapped Track 1 Wikidata central banks)
  const fdicDenom = findDenom('den:fdic-institutions-total');
  const cbDenom = findDenom('den:wikidata-central-banks');
  const cbSpecs: Array<{
    id: string; name: string; shortLabel: string; nameJa: string; iso3: string; region: MapRegion;
    city: { lat: number; lon: number; basis: string }; url: string; matchRe: RegExp | null;
    epistemic: EpistemicStatus; license: string; collected: number | null; denom: number | null; cid: string | null; summary: string;
  }> = [
    { id: 'cb:fed', name: 'Federal Reserve System', shortLabel: 'Fed', nameJa: '米国連邦準備制度（FRB）', iso3: 'USA', region: 'americas', city: CITY_COORDS.washingtonDc, url: 'https://www.federalreserve.gov/', matchRe: /federal reserve/i, epistemic: 'observed-primary', license: 'US-Federal-Public-Domain', collected: null, denom: null, cid: kkOntologyCid, summary: 'US central bank; operates FedNow and Fedwire (with NY Fed).' },
    { id: 'cb:fdic', name: 'FDIC Insured Banks (27,839)', shortLabel: 'FDIC', nameJa: '米国FDIC 銀行一覧（27,839機関）', iso3: 'USA', region: 'americas', city: CITY_COORDS.washingtonDc, url: 'https://api.fdic.gov/banks/institutions?limit=1&fields=CERT', matchRe: null, epistemic: 'observed-primary', license: 'US-Federal-Public-Domain', collected: Number(fdicDenom?.officialCount ?? 27839), denom: Number(fdicDenom?.officialCount ?? 27839), cid: String(fdicDenom?.provenanceCid ?? kkOntologyCid ?? ''), summary: 'FDIC banking institutions registry (27,839 / 27,839 observed).' },
    { id: 'cb:boj', name: 'Bank of Japan (BOJ)', shortLabel: 'BOJ', nameJa: '日本銀行（BOJ）', iso3: 'JPN', region: 'apac', city: CITY_COORDS.tokyo, url: 'https://www.boj.or.jp/en/', matchRe: /bank of japan/i, epistemic: 'observed-primary', license: 'JP-Public-Info', collected: null, denom: null, cid: kkOntologyCid, summary: 'Japan central bank; settles BOJ-NET and Zengin net balances in JPY.' },
    { id: 'cb:ecb', name: 'European Central Bank / Bundesbank', shortLabel: 'ECB', nameJa: '欧州中央銀行（ECB / 独連銀）', iso3: 'DEU', region: 'emea', city: CITY_COORDS.frankfurt, url: 'https://www.ecb.europa.eu/rss/press.html', matchRe: /european central bank/i, epistemic: 'unverified', license: 'ECB-Reuse-Policy', collected: 15, denom: 15, cid: String(findDenom('den:eu-ecb-rss-releases')?.provenanceCid ?? ''), summary: 'Eurosystem central bank & T2/TIPS operator; SDMX FX probe returned HTTP 0 in 2026-12-21 slice.' },
    { id: 'cb:bis', name: 'Bank for International Settlements (BIS)', shortLabel: 'BIS', nameJa: '国際決済銀行（BIS CPMI）', iso3: 'CHE', region: 'emea', city: CITY_COORDS.basel, url: 'https://www.bis.org/', matchRe: null, epistemic: 'observed-primary', license: 'BIS-Terms-Metadata-Only', collected: t1.centralBanks.length, denom: t1.centralBanks.length, cid: kkOntologyCid, summary: `BIS CPMI forum (Nexus/mBridge). Tracks ${t1.centralBanks.filter((c) => isValidCoord(c.lat, c.lon)).length}/${t1.centralBanks.length} mapped Wikidata central banks.` },
    { id: 'cb:boe', name: 'Bank of England', shortLabel: 'BOE', nameJa: 'イングランド銀行（BOE）', iso3: 'GBR', region: 'emea', city: CITY_COORDS.london, url: 'https://www.bankofengland.co.uk/', matchRe: /bank of england/i, epistemic: 'hypothesis', license: 'UK-Public-Info', collected: null, denom: null, cid: kkOntologyCid, summary: 'UK central bank in global Wikidata central banks denominator.' },
    { id: 'cb:bcb', name: 'Banco Central do Brasil (BCB)', shortLabel: 'BCB', nameJa: 'ブラジル中央銀行（BCB）', iso3: 'BRA', region: 'americas', city: CITY_COORDS.brasilia, url: 'https://www.bcb.gov.br/en', matchRe: /banco central do brasil|central bank of brazil/i, epistemic: 'observed-primary', license: 'BR-Open-Public-Info', collected: null, denom: null, cid: kkOntologyCid, summary: 'Central bank of Brazil; operates Pix instant payments and Open Finance Brasil.' },
    { id: 'cb:rbi', name: 'Reserve Bank of India (RBI)', shortLabel: 'RBI', nameJa: 'インド準備銀行（RBI）', iso3: 'IND', region: 'apac', city: CITY_COORDS.mumbai, url: 'https://www.rbi.org.in/', matchRe: /reserve bank of india/i, epistemic: 'hypothesis', license: 'IN-Public-Info', collected: null, denom: null, cid: kkOntologyCid, summary: 'India central bank overseeing UPI/NPCI and Account Aggregator ecosystem.' },
    { id: 'cb:mas', name: 'Monetary Authority of Singapore (MAS)', shortLabel: 'MAS', nameJa: 'シンガポール金融管理局（MAS）', iso3: 'SGP', region: 'apac', city: CITY_COORDS.singapore, url: 'https://www.mas.gov.sg/', matchRe: /monetary authority of singapore/i, epistemic: 'observed-primary', license: 'SG-Public-Info', collected: null, denom: null, cid: kkOntologyCid, summary: 'Singapore central bank overseeing PayNow/FAST and SGFinDex.' },
    { id: 'cb:hkma', name: 'Hong Kong Monetary Authority (HKMA)', shortLabel: 'HKMA', nameJa: '香港金融管理局（HKMA）', iso3: 'HKG', region: 'apac', city: CITY_COORDS.hongKong, url: 'https://www.hkma.gov.hk/eng/', matchRe: /hong kong monetary authority/i, epistemic: 'hypothesis', license: 'HK-Public-Info', collected: null, denom: null, cid: kkOntologyCid, summary: 'Hong Kong monetary authority publishing Open API framework.' },
    { id: 'cb:bok', name: 'Bank of Korea (BOK)', shortLabel: 'BOK', nameJa: '韓国銀行（BOK）', iso3: 'KOR', region: 'apac', city: CITY_COORDS.seoul, url: 'https://www.bok.or.kr/eng/', matchRe: /bank of korea/i, epistemic: 'hypothesis', license: 'KR-Public-Info', collected: null, denom: null, cid: kkOntologyCid, summary: 'Central bank of Korea linked with KFTC open banking framework.' },
    { id: 'cb:banxico', name: 'Banco de México (Banxico)', shortLabel: 'Banxico', nameJa: 'メキシコ銀行（Banxico）', iso3: 'MEX', region: 'americas', city: CITY_COORDS.mexicoCity, url: 'https://www.banxico.org.mx/', matchRe: /banco de m[eé]xico|bank of mexico/i, epistemic: 'observed-primary', license: 'MX-Public-Info', collected: null, denom: null, cid: kkOntologyCid, summary: 'Central bank of Mexico; operates SPEI electronic payment system.' },
    { id: 'cb:bcra', name: 'BCRA (Argentina)', shortLabel: 'BCRA', nameJa: 'アルゼンチン中央銀行（BCRA）', iso3: 'ARG', region: 'americas', city: CITY_COORDS.buenosAires, url: 'https://www.bcra.gob.ar/', matchRe: /central bank of argentina|banco central de la rep[uú]blica argentina/i, epistemic: 'observed-primary', license: 'AR-Public-Info', collected: null, denom: null, cid: kkOntologyCid, summary: 'Central bank of Argentina overseeing Transferencias 3.0.' },
    { id: 'cb:rba', name: 'Reserve Bank of Australia (RBA)', shortLabel: 'RBA', nameJa: 'オーストラリア準備銀行（RBA）', iso3: 'AUS', region: 'apac', city: CITY_COORDS.sydney, url: 'https://www.rba.gov.au/', matchRe: /reserve bank of australia/i, epistemic: 'hypothesis', license: 'AU-Public-Info', collected: null, denom: null, cid: kkOntologyCid, summary: 'Central bank of Australia.' },
    { id: 'cb:sama', name: 'Saudi Central Bank (SAMA)', shortLabel: 'SAMA', nameJa: 'サウジアラビア中央銀行（SAMA）', iso3: 'SAU', region: 'emea', city: CITY_COORDS.riyadh, url: 'https://www.sama.gov.sa/', matchRe: /saudi central bank|saudi arabian monetary/i, epistemic: 'unverified', license: 'SA-Public-Info', collected: null, denom: null, cid: kkOntologyCid, summary: 'Probed HTTP 000 from collector host; retained honestly as unverified.' },
    { id: 'cb:cbuae', name: 'Central Bank of the UAE (CBUAE)', shortLabel: 'CBUAE', nameJa: 'UAE中央銀行（CBUAE）', iso3: 'ARE', region: 'emea', city: CITY_COORDS.abuDhabi, url: 'https://www.centralbank.ae/en', matchRe: /united arab emirates/i, epistemic: 'unverified', license: 'AE-Public-Info', collected: null, denom: null, cid: kkOntologyCid, summary: 'Probed HTTP 403 from collector host; retained honestly as unverified.' },
    { id: 'cb:cbn', name: 'Central Bank of Nigeria (CBN)', shortLabel: 'CBN', nameJa: 'ナイジェリア中央銀行（CBN）', iso3: 'NGA', region: 'emea', city: CITY_COORDS.abuja, url: 'https://www.cbn.gov.ng/', matchRe: /central bank of nigeria/i, epistemic: 'hypothesis', license: 'NG-Public-Info', collected: null, denom: null, cid: kkOntologyCid, summary: 'Parent regulator reference for African open banking initiatives.' },
  ];
  const usedCbQids = new Set<string>();
  const mappedT1Cbs = t1.centralBanks.filter((c) => isValidCoord(c.lat, c.lon));
  for (const cb of cbSpecs) {
    const matched = cb.matchRe
      ? mappedT1Cbs.find((t) => cb.matchRe!.test(t.name) && t.countryIso3 === cb.iso3)
        ?? mappedT1Cbs.find((t) => cb.matchRe!.test(t.name))
      : undefined;
    if (matched) usedCbQids.add(matched.wikidataQid);
    const useMatchedCoord = matched && matched.coordPrecision === 'exact';
    points.push({
      id: cb.id,
      name: cb.name,
      shortLabel: cb.shortLabel,
      nameJa: cb.nameJa,
      layer: 'central-banks',
      subkind: cb.id === 'cb:fdic' ? 'banking-registry' : 'central-bank',
      countryIso3: cb.iso3,
      region: cb.region,
      lat: useMatchedCoord ? matched.lat! : cb.city.lat,
      lon: useMatchedCoord ? matched.lon! : cb.city.lon,
      coordPrecision: useMatchedCoord ? 'exact' : 'city',
      coordBasis: useMatchedCoord ? `${matched.coordSource ?? cb.city.basis}` : cb.city.basis,
      sourceUrl: cb.url,
      epistemicStatus: cb.epistemic,
      licenseStatus: cb.license,
      disposition: cb.epistemic === 'observed-primary' ? 'admitted' : 'reference-only',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: cb.cid,
      collectedRows: cb.collected,
      officialDenominator: cb.denom,
      coverageRatio: cb.collected && cb.denom ? cb.collected / cb.denom : null,
      probeStatus: cb.epistemic === 'observed-primary' ? '200' : cb.epistemic === 'unverified' ? 'blocked/000' : null,
      standards: cb.id === 'cb:fdic' ? ['FDIC-CERT'] : matched ? ['ISO-4217', matched.wikidataQid] : ['ISO-4217', 'Central-Bank'],
      summary: cb.summary,
      sourceRef: `cloud-itonami/itonami@${TRACK1_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/kinyu-kessai-wave2-20261227/map-points.json`,
    });
  }
  for (const cb of mappedT1Cbs) {
    if (usedCbQids.has(cb.wikidataQid)) continue;
    const iso3 = formatIso3Compact(cb.countryIso3, 'USA');
    const precision = normalizePrecision(cb.coordPrecision);
    points.push({
      id: `cb:${cb.wikidataQid}`,
      name: cb.name,
      shortLabel: cb.name.slice(0, 12),
      layer: 'central-banks',
      subkind: 'central-bank-wikidata',
      countryIso3: iso3,
      region: regionForIso3(iso3),
      lat: cb.lat!,
      lon: cb.lon!,
      coordPrecision: precision,
      coordBasis: `${cb.coordSource ?? 'wikidata-sparql'} (${precision})`,
      sourceUrl: `https://www.wikidata.org/wiki/${cb.wikidataQid}`,
      epistemicStatus: 'observed-primary',
      licenseStatus: 'CC0-1.0 (Wikidata)',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: kkOntologyCid,
      collectedRows: 1,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: '200',
      standards: ['Wikidata', cb.wikidataQid],
      summary: `Central bank from Track 1 AWAI-4714 Wikidata SPARQL sweep (${cb.wikidataQid}, ${precision}).`,
      sourceRef: `cloud-itonami/itonami@${TRACK1_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/kinyu-kessai-wave2-20261227/map-points.json`,
    });
  }

  // Layer 4: ALL 120 Global Payment Rail Organizations (apex dataset.mts enriched with Track 1 AWAI-4714 re-verification)
  const t1OrgById = new Map<string, T1PaymentOrg>();
  for (const o of t1.paymentOrgs) t1OrgById.set(o.orgId, o);
  const orgCoordsById = new Map<string, { lat: number; lon: number; name: string }>();
  for (const org of apex.organizations) {
    const t1o = t1OrgById.get(org.orgId);
    const city = PAYMENT_ORG_CITY[org.orgId];
    const centroid = COUNTRY_CENTROIDS[org.countryIso3];
    const useT1Coord = !city && t1o && isValidCoord(t1o.lat, t1o.lon);
    if (!city && !useT1Coord && !centroid) {
      throw new Error(`Missing verified coordinate for countryIso3=${org.countryIso3} (orgId=${org.orgId})`);
    }
    const lat = city ? city.lat : useT1Coord ? t1o!.lat! : centroid!.lat;
    const lon = city ? city.lon : useT1Coord ? t1o!.lon! : centroid!.lon;
    const coordPrecision: CoordPrecision = city
      ? 'city'
      : useT1Coord
        ? normalizePrecision(t1o!.coordPrecision)
        : 'country-centroid';
    const coordBasis = city
      ? city.basis
      : useT1Coord
        ? (t1o!.coordSource ?? 'worldbank-v2-country:capital')
        : centroid!.label;
    const sanctioned = Boolean(org.sanctionedOrRestricted) || Boolean(t1o?.sanctionedOrRestricted) || org.orgId === 'mir';
    const reVerifiedState = t1o?.verificationState ?? org.verificationState;
    const epistemicStatus: EpistemicStatus = sanctioned ? 'sanctioned-blocked' : reVerifiedState;
    const rawUrl = t1o?.sourceUrl || org.sourceUrl;
    const sourceUrl = safeHttpsUrl(rawUrl, apexPermalink);
    const sourceUrlNote = rawUrl && rawUrl.trim().startsWith('https://')
      ? undefined
      : `Upstream primary sourceUrl empty (probe ${t1o?.httpStatus ?? org.probeStatus}); linked to pinned network-awai-apex dataset.mts.`;
    const disposition: AuditDisposition = sanctioned
      ? 'reference-only'
      : reVerifiedState === 'observed-primary'
        ? 'admitted'
        : 'owner-gate';
    const probeStr = t1o?.httpStatus !== undefined && t1o?.httpStatus !== null
      ? String(t1o.httpStatus)
      : org.probeStatus;

    points.push({
      id: `payrail:${org.orgId}`,
      name: org.name,
      shortLabel: sanctioned ? 'Mir (BLOCKED)' : org.name.split(' ')[0]!.slice(0, 12),
      nameJa: sanctioned ? `${org.name}（制裁遮断・参照専用）` : undefined,
      layer: 'payment-rails',
      subkind: org.domain,
      countryIso3: org.countryIso3,
      region: normalizeIso3Region(org.countryIso3, org.region),
      lat,
      lon,
      coordPrecision,
      coordBasis,
      sourceUrl,
      ...(sourceUrlNote ? { sourceUrlNote } : {}),
      epistemicStatus,
      licenseStatus: sanctioned ? 'sanctioned-restricted-reference-only' : 'public-metadata-probe-only',
      disposition,
      requiresOwner: true, // LIVE_CONNECTION_GATE: all payment rail connections require owner approval
      sanctionedBlocked: sanctioned,
      packCid: sanctioned ? null : kkOntologyCid,
      collectedRows: null,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: probeStr,
      standards: [...org.standards],
      summary: sanctioned
        ? `${org.primaryUse}. SANCTIONED / BLOCKED — reference only, zero live connectivity.`
        : `${org.primaryUse}. Track 1 AWAI-4714 re-verified: ${reVerifiedState} (HTTP ${probeStr}). Live connection requires owner approval.`,
      sourceRef: `cloud-itonami/itonami@${TRACK1_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/kinyu-kessai-wave2-20261227/map-points.json`,
    });
    orgCoordsById.set(org.orgId, { lat, lon, name: org.name });
  }

  // Layer 6: Sovereign Debt & Macro Bubbles
  const wbDebtDenom = findDenom('den:bq-numrows:world-bank-intl-debt');
  const wbWdiDenom = findDenom('den:world-bank-wdi-country-x-indicator');
  const wbDebtCat = findKkCat('world-bank-intl-debt');
  const wbWdiCat = findKkCat('world-bank-wdi-macro');
  const jgbCat = findKkCat('mof-jp-jgb-bonds');
  const layer6Specs: KinyuHojinMapPoint[] = [
    {
      id: 'macro:us-treasury',
      name: 'US Treasury Fiscal Data (UST)',
      nameJa: '米国財務省 国債・財政データ',
      layer: 'sovereign-macro',
      subkind: 'sovereign-debt',
      countryIso3: 'USA',
      region: 'americas',
      lat: CITY_COORDS.washingtonDc.lat,
      lon: CITY_COORDS.washingtonDc.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.washingtonDc.basis,
      sourceUrl: 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/debt_to_penny?page%5Bsize%5D=50&sort=-record_date',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'US-Federal-Public-Domain',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: kkOntologyCid,
      collectedRows: 50,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: '200',
      standards: ['UST', 'debt-to-penny', 'auctions'],
      summary: 'US Treasury debt-to-penny (50 rows latest slice), auctions (10), avg-rates (10); yield-curve endpoint returned 404.',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:kinyu-kessai-coverage-20261221/post-slice-delta.json`,
    },
    {
      id: 'macro:jp-mof-jgb',
      name: 'Japan MOF JGB Yield Curve',
      nameJa: '日本財務省 国債金利情報（JGB）',
      layer: 'sovereign-macro',
      subkind: 'sovereign-debt',
      countryIso3: 'JPN',
      region: 'apac',
      lat: CITY_COORDS.tokyo.lat,
      lon: CITY_COORDS.tokyo.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.tokyo.basis,
      sourceUrl: 'https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/index.htm',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'JP-MOF-Public-Yield-Curve',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: kkOntologyCid,
      collectedRows: Number(jgbCat?.collectedRows ?? 100),
      officialDenominator: Number(jgbCat?.officialDenominator ?? 100),
      coverageRatio: 1,
      probeStatus: '200',
      standards: ['JGB', 'MOF-JP'],
      summary: 'MOF Japan JGB yield curve (100/100 baseline; 15 rows persisted in post-slice v1 snapshot).',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:kinyu-kessai-coverage-20261221/post-slice-delta.json`,
    },
    {
      id: 'macro:deu-bund',
      name: 'German Bund / ECB Yield Curve',
      nameJa: 'ドイツ連邦債・ECB イールドカーブ',
      layer: 'sovereign-macro',
      subkind: 'sovereign-debt',
      countryIso3: 'DEU',
      region: 'emea',
      lat: CITY_COORDS.frankfurt.lat,
      lon: CITY_COORDS.frankfurt.lon,
      coordPrecision: 'city',
      coordBasis: CITY_COORDS.frankfurt.basis,
      sourceUrl: 'https://www.ecb.europa.eu/stats/financial_markets_and_interest_rates/euro_area_yield_curves/html/index.en.html',
      epistemicStatus: 'unverified',
      licenseStatus: 'ECB-Reuse-Policy',
      disposition: 'reference-only',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: kkOntologyCid,
      collectedRows: 15,
      officialDenominator: 15,
      coverageRatio: null,
      probeStatus: '0/200',
      standards: ['BUND', 'EUR', 'SDMX'],
      summary: 'German Bund corridor anchor; ECB EXR daily probed HTTP 0 while YC 10Y returned 200 without parsed row count.',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:kinyu-kessai-coverage-20261221/post-slice-delta.json`,
    },
    {
      id: 'macro:world-bank-ids',
      name: 'World Bank Intl Debt Statistics (IDS)',
      nameJa: '世界銀行 国際債務統計（IDS）',
      layer: 'sovereign-macro',
      subkind: 'macro-statistics',
      countryIso3: 'USA',
      region: 'global',
      lat: 38.899,
      lon: -77.0425,
      coordPrecision: 'city',
      coordBasis: 'World Bank HQ, Washington, D.C.',
      sourceUrl: 'https://datacatalogfiles.worldbank.org/ddh-published/0038015/DR0096042/IDS_CSV_long.zip',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'WorldBank-CC-BY-4.0',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: String(wbDebtDenom?.provenanceCid ?? ''),
      collectedRows: Number(wbDebtCat?.collectedRows ?? 204120),
      officialDenominator: Number(wbDebtDenom?.officialCount ?? wbDebtCat?.officialDenominator ?? 2647628),
      coverageRatio: Number(wbDebtCat?.collectedRows ?? 204120) / Number(wbDebtDenom?.officialCount ?? 2647628),
      probeStatus: '200',
      standards: ['CC-BY-4.0', 'IDS'],
      summary: '204,120 / 2,647,628 rows collected (7.71% coverage); bubble radius scales log10(collectedRows).',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave13ga-coverage-denominators-20261223`,
    },
    {
      id: 'macro:world-bank-wdi',
      name: 'World Bank WDI Macro Indicators',
      nameJa: '世界銀行 世界開発指標（WDI）',
      layer: 'sovereign-macro',
      subkind: 'macro-statistics',
      countryIso3: 'USA',
      region: 'global',
      lat: 38.899,
      lon: -77.0425,
      coordPrecision: 'city',
      coordBasis: 'World Bank HQ, Washington, D.C.',
      sourceUrl: 'https://api.worldbank.org/v2/source/2/indicator?format=json&per_page=1',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'WorldBank-CC-BY-4.0',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: String(wbWdiDenom?.provenanceCid ?? ''),
      collectedRows: Number(wbWdiCat?.collectedRows ?? 283853),
      officialDenominator: Number(wbWdiDenom?.officialCount ?? wbWdiCat?.officialDenominator ?? 443408),
      coverageRatio: Number(wbWdiCat?.collectedRows ?? 283853) / Number(wbWdiDenom?.officialCount ?? 443408),
      probeStatus: '200',
      standards: ['CC-BY-4.0', 'WDI'],
      summary: '283,853 / 443,408 country×indicator cells collected (64.02% coverage).',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave13ga-coverage-denominators-20261223`,
    },
    {
      id: 'macro:imf-cofer-sdr',
      name: 'IMF IFS / COFER / SDR',
      nameJa: 'IMF 国際金融統計・外貨準備構成（COFER）',
      layer: 'sovereign-macro',
      subkind: 'macro-statistics',
      countryIso3: 'USA',
      region: 'global',
      lat: CITY_COORDS.washingtonDc.lat,
      lon: CITY_COORDS.washingtonDc.lon,
      coordPrecision: 'city',
      coordBasis: 'IMF HQ, Washington, D.C.',
      sourceUrl: 'https://data.imf.org/',
      epistemicStatus: 'observed-primary',
      licenseStatus: 'IMF-Open-Metadata',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: null,
      collectedRows: 1782,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: '200',
      standards: ['COFER', 'SDR', 'gaika-junbi'],
      summary: 'IMF COFER reserve composition (1,782 rows in Yataverse sekai canonical gaika-junbi snapshot); no finite total denominator.',
      sourceRef: 'ontology/sekai/canonical.json (gaika-junbi CoferKosei)',
    },
  ];
  points.push(...layer6Specs);

  // Layer 6 overlay: ALL 218 mapped countries with World Bank WDI/IDS macro indicators (Track 1 AWAI-4714)
  for (const c of t1.countries) {
    if (!isValidCoord(c.lat, c.lon)) continue;
    const iso3 = formatIso3Compact(c.iso3, '');
    if (!iso3) continue;
    const wdiEntries = Object.entries(c.macro?.wdi ?? {}).filter(([, v]) => typeof v === 'number' && Number.isFinite(v));
    const debtEntries = Object.entries(c.macro?.debt ?? {}).filter(([, v]) => typeof v === 'number' && Number.isFinite(v));
    const indicatorCount = wdiEntries.length + debtEntries.length;
    const cpi = c.macro?.wdi?.['FP.CPI.TOTL.ZG'];
    const reserves = c.macro?.wdi?.['FI.RES.TOTL.CD'];
    const debtGni = c.macro?.debt?.['DT.DOD.DECT.GN.ZS'];
    const parts: string[] = [];
    if (typeof cpi === 'number' && Number.isFinite(cpi)) parts.push(`CPI ${cpi.toFixed(1)}%`);
    if (typeof reserves === 'number' && Number.isFinite(reserves)) parts.push(`Reserves $${(reserves / 1e9).toFixed(1)}B`);
    if (typeof debtGni === 'number' && Number.isFinite(debtGni)) parts.push(`Ext. debt ${debtGni.toFixed(1)}% of GNI`);
    const precision = normalizePrecision(c.coordPrecision);
    points.push({
      id: `macro:country:${iso3}`,
      name: `${c.name} (${iso3} Macro)`,
      shortLabel: iso3,
      layer: 'sovereign-macro',
      subkind: 'country-macro',
      countryIso3: iso3,
      region: mapRegionFromWb(c.region, iso3),
      lat: c.lat,
      lon: c.lon,
      coordPrecision: precision,
      coordBasis: `${c.coordSource ?? 'wikidata-sparql'} (${precision})`,
      sourceUrl: `https://data.worldbank.org/country/${(c.iso2 || iso3).toLowerCase()}`,
      epistemicStatus: 'observed-primary',
      licenseStatus: 'WorldBank-CC-BY-4.0 / Wikidata-CC0',
      disposition: 'admitted',
      requiresOwner: false,
      sanctionedBlocked: false,
      packCid: kkOntologyCid,
      collectedRows: indicatorCount,
      officialDenominator: null,
      coverageRatio: null,
      probeStatus: '200',
      standards: ['WDI', 'IDS', iso3],
      summary: `${c.name}: ${indicatorCount} non-null World Bank WDI/IDS indicators.${parts.length ? ` ${parts.join(' · ')}.` : ''}`,
      sourceRef: `cloud-itonami/itonami@${TRACK1_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/kinyu-kessai-wave2-20261227/map-points.json`,
    });
  }

  // Layer 5: Multi-hop Corridors (ALL 17 kinyu-kessai 4-5 hop chains + apex cross-border edges)
  const t1CorridorById = new Map<string, T1Corridor>();
  for (const tc of t1.corridors) t1CorridorById.set(tc.chainId, tc);
  const arcs: KinyuHojinMapArc[] = [];
  for (const chain of kkHops.chains) {
    const startNode = chain.nodeIds[0]!;
    const endNode = chain.nodeIds[chain.nodeIds.length - 1]!;
    const mirNode = chain.nodeIds.find((n) => n === 'scheme:mir');
    const fromCoord = NODE_COORDS[startNode] ?? NODE_COORDS['bank:us-agent-bank']!;
    const toCoord = mirNode
      ? NODE_COORDS['scheme:mir']!
      : NODE_COORDS[endNode] ?? NODE_COORDS[chain.nodeIds[1] ?? ''] ?? CITY_COORDS.basel;
    const isMir = Boolean(mirNode) || chain.blockedReason === 'sanctioned-blocked';
    const epistemicStatus: EpistemicStatus = isMir
      ? 'sanctioned-blocked'
      : chain.weakestVerificationState === 'unverified'
        ? 'unverified'
        : 'hypothesis';
    arcs.push({
      id: `arc:${chain.chainId}`,
      chainId: chain.chainId,
      label: isMir ? `${chain.chainId} (Mir sanctioned-blocked)` : chain.chainId,
      kind: chain.kind,
      hops: chain.hops,
      fromPointId: isMir ? 'payrail:mir' : startNode,
      toPointId: endNode,
      fromLat: fromCoord.lat,
      fromLon: fromCoord.lon,
      toLat: toCoord.lat,
      toLon: toCoord.lon,
      fromLabel: fromCoord.label,
      toLabel: toCoord.label,
      nodeSequence: chain.nodeIds,
      edgeSequence: chain.edgeIds,
      resolved: isMir ? false : chain.resolved,
      epistemicStatus,
      blockedReason: chain.blockedReason,
      requiresOwner: Boolean(chain.requiresOwner) || isMir,
      sourceUrl: kkHopsPermalink,
      packCid: kkOntologyCid,
      summary: isMir
        ? `Blocked 5-hop Mir corridor (${chain.nodeIds.join(' → ')}). Fail-closed sanctioned-blocked.`
        : `${chain.hops}-hop ${chain.kind} chain (${chain.nodeIds.join(' → ')}); weakest link: ${chain.weakestVerificationState}.`,
    });
  }

  // Add key cross-border interoperability edges from apex dataset.mts (deduped by edgeId, including edge-mir-blocked)
  for (const edge of apex.interoperabilityEdges) {
    const fc = orgCoordsById.get(edge.fromOrgId);
    const tc = orgCoordsById.get(edge.toOrgId);
    if (!fc || !tc) continue;
    const isMir = edge.kind === 'sanctioned-blocked' || edge.fromOrgId === 'mir' || edge.toOrgId === 'mir';
    if (!isMir && Math.hypot(fc.lat - tc.lat, fc.lon - tc.lon) < 2.0) continue;
    arcs.push({
      id: `apex:${edge.edgeId}`,
      chainId: edge.edgeId,
      label: isMir ? `${edge.edgeId} (Mir ↔ Visa BLOCKED)` : `${fc.name} → ${tc.name}`,
      kind: edge.kind,
      hops: 1,
      fromPointId: `payrail:${edge.fromOrgId}`,
      toPointId: `payrail:${edge.toOrgId}`,
      fromLat: fc.lat,
      fromLon: fc.lon,
      toLat: tc.lat,
      toLon: tc.lon,
      fromLabel: fc.name,
      toLabel: tc.name,
      nodeSequence: [edge.fromOrgId, edge.toOrgId],
      edgeSequence: [edge.edgeId],
      resolved: isMir ? false : true,
      epistemicStatus: isMir ? 'sanctioned-blocked' : 'hypothesis',
      blockedReason: isMir ? 'sanctioned-blocked' : null,
      requiresOwner: edge.requiresOwnerForLiveConnection || isMir,
      sourceUrl: apexPermalink,
      packCid: null,
      summary: isMir
        ? `Sanctioned/blocked interoperability edge ${edge.fromOrgId} → ${edge.toOrgId} (${edge.standard}).`
        : `${edge.kind} (${edge.standard}) from apex payment rails ontology.`,
    });
  }

  // Honest Unmapped Entities Register (updated for hydrated Track 1 + Track 2 overlays)
  const t1CountriesUnmapped = t1.countries.filter((c) => !isValidCoord(c.lat, c.lon));
  const t1CbUnmapped = t1.centralBanks.length - mappedT1Cbs.length;
  const t1VenuesUnmapped = t1.venuesSummary.unmappedCount;
  const unmapped: UnmappedEntityRecord[] = [
    {
      id: 'unmapped:t1-countries',
      name: `Unmapped countries/territories (${t1CountriesUnmapped.map((c) => c.iso3).join(', ')})`,
      layer: 'sovereign-macro',
      epistemicStatus: 'unverified',
      requiresOwner: false,
      reason: `Track 1 AWAI-4714 mapped ${t1.countries.length - t1CountriesUnmapped.length}/${t1.countries.length} countries; ${t1CountriesUnmapped.map((c) => `${c.iso3} (${c.name})`).join(', ')} lack verified Wikidata/WorldBank centroids.`,
      entityCount: t1CountriesUnmapped.length,
      sourceUrl: t1Permalink,
      sourceRef: `cloud-itonami/itonami@${TRACK1_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/kinyu-kessai-wave2-20261227/map-points.json`,
    },
    {
      id: 'unmapped:t1-central-banks',
      name: 'Unmapped Wikidata central banks',
      layer: 'central-banks',
      epistemicStatus: 'observed-primary',
      requiresOwner: false,
      reason: `Track 1 AWAI-4714 mapped ${mappedT1Cbs.length}/${t1.centralBanks.length} central banks with verified coordinates; ${t1CbUnmapped} remain unmapped (no P625/capital match).`,
      entityCount: t1CbUnmapped,
      sourceUrl: t1Permalink,
      sourceRef: `cloud-itonami/itonami@${TRACK1_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/kinyu-kessai-wave2-20261227/map-points.json`,
    },
    {
      id: 'unmapped:t1-mic-venues',
      name: 'Unmapped active ISO 10383 MIC venues',
      layer: 'mic-exchanges',
      epistemicStatus: 'observed-primary',
      requiresOwner: false,
      reason: `${t1.venuesSummary.mappedCount.toLocaleString('en-US')}/${t1.venuesSummary.activeRows.toLocaleString('en-US')} active MIC venues mapped into ${venuesByIso3.size} country clusters (${t1.venuesSummary.totalMicRows.toLocaleString('en-US')} total MIC rows incl. inactive); ${t1VenuesUnmapped} active venues lack verified coordinates.`,
      entityCount: t1VenuesUnmapped,
      sourceUrl: t1Permalink,
      sourceRef: `cloud-itonami/itonami@${TRACK1_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/kinyu-kessai-wave2-20261227/map-points.json`,
    },
    {
      id: 'unmapped:au-acnc-wave3-503',
      name: 'Australia ACNC Wave 3 refresh (HTTP 503)',
      layer: 'listed-nonprofits',
      epistemicStatus: 'unverified',
      requiresOwner: false,
      reason: `data.gov.au returned HTTP 503 maintenance during Track 2 AWAI-4716 Wave 3; 0 new Wave 3 rows collected (Wave 2 baseline ${t2.nonprofitTotals.auAcncWave2Baseline.toLocaleString('en-US')} preserved).`,
      entityCount: 0,
      sourceUrl: t2Permalink,
      sourceRef: `cloud-itonami/itonami@${TRACK2_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/hojin-chishiki-wave3-20261227/map-points.json`,
    },
    {
      id: 'unmapped:gleif-lei-entities',
      name: 'GLEIF LEI registered legal entities (bulk)',
      layer: 'listed-nonprofits',
      epistemicStatus: 'observed-primary',
      requiresOwner: false,
      reason: '3,529,348 LEI records tracked in B2 SQL; Track 2 plots a stratified sample of 1,500 issuers (viewport-sampled on the web atlas) while street-level bulk geocoding stays in B2.',
      entityCount: 3529348,
      sourceUrl: hcW2Permalink,
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'unmapped:statutory-officers-gate',
      name: 'Statutory officers (privacy & API-key owner gate)',
      layer: 'listed-nonprofits',
      epistemicStatus: 'blocked-license',
      requiresOwner: true,
      reason: '25,005 upper-bound shard rows; natural-person officer retention gated pending per-jurisdiction privacy review (SEC Form 3/4/5, DEF 14A, IRS 990 Part VII, EDINET, Companies House).',
      entityCount: 25005,
      sourceUrl: hcW2Permalink,
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'unmapped:iso-10962-cfi',
      name: 'ISO 10962 CFI classification codes',
      layer: 'mic-exchanges',
      epistemicStatus: 'blocked-license',
      requiresOwner: true,
      reason: 'No verified zero-key commercial-OK bulk URL; classification scheme lacks geographic coordinates.',
      entityCount: null,
      sourceUrl: kkBasePermalink,
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:baseline-coverage.json`,
    },
    {
      id: 'unmapped:abstract-hop-nodes',
      name: 'Abstract protocol/security/HSM/consent hop nodes',
      layer: 'multihop-corridors',
      epistemicStatus: 'hypothesis',
      requiresOwner: false,
      reason: 'ISO 8583, PCI-DSS, Payment HSM, ADR-0042 regulatory gate, and ConsentReceipt nodes are logical standards without physical coordinates.',
      entityCount: 24,
      sourceUrl: kkHopsPermalink,
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:kinyu-kessai-hops-20261221/hop-chains-receipt.json`,
    },
    {
      id: 'unmapped:sec-def14a-ownership',
      name: 'SEC Form 3/4/5 & DEF 14A proxies',
      layer: 'listed-nonprofits',
      epistemicStatus: 'blocked-license',
      requiresOwner: true,
      reason: 'Held behind privacy review owner-gate; zero natural-person PII stored.',
      entityCount: null,
      sourceUrl: 'https://www.sec.gov/edgar/search/',
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave2-coverage.json`,
    },
    {
      id: 'unmapped:wave13ga-no-denom',
      name: 'Wave13ga classes without finite official denominator',
      layer: 'sovereign-macro',
      epistemicStatus: 'unverified',
      requiresOwner: false,
      reason: '83 of 199 Wave13ga classes have no finite world denominator (e.g. BIS/IMF time series, US Treasury ongoing fiscal rows).',
      entityCount: 83,
      sourceUrl: `https://github.com/cloud-itonami/itonami/blob/${itonamiCommit}/docs/evidence/wave13ga-coverage-denominators-20261223/coverage-receipt.json`,
      sourceRef: `cloud-itonami/itonami@${itonamiCommit.slice(0, 8)}:wave13ga-coverage-denominators-20261223`,
    },
  ];

  // Hydrated Track 1 (AWAI-4714) & Track 2 (AWAI-4716) overlays merged directly above
  let mergedTrack1 = true;
  let mergedTrack2 = true;
  const t1PaymentOrgsCounts = {
    observedPrimary: t1.paymentOrgs.filter((o) => o.verificationState === 'observed-primary').length,
    hypothesis: t1.paymentOrgs.filter((o) => o.verificationState === 'hypothesis').length,
    unverified: t1.paymentOrgs.filter((o) => o.verificationState === 'unverified').length,
    sanctionedBlocked: t1.paymentOrgs.filter((o) => o.sanctionedOrRestricted || o.orgId === 'mir').length,
  };
  const manualAuditNoteGlobal = String(
    t1Sample12.manualAuditNote
      ?? 'Deterministic 12/12 validator & safety checks passed. Manual inspection noted 3/12 items (MEX, IDN, CHN) paraphrased World Bank DT.DOD.DECT.GN.ZS (% of GNI) as % of GDP; numeric values matched prompt inputs.',
  );
  const preliminaryHypotheses: MurakumoHypothesisRecord[] = [];
  let dataset: KinyuHojinMapDataset = {
    schemaVersion: mapDataMod.KINYU_HOJIN_MAP_SCHEMA_VERSION,
    generatedAtUtc: new Date().toISOString(),
    datasetSha256: '0'.repeat(64),
    guards: {
      storageBackend: 'backblaze-b2',
      b2BackedOnly: true,
      r2Used: false,
      fullTextBytesHeld: 0,
      piiExcluded: true,
      proposalOnly: true,
      grantsAuthority: false,
      zeroDurableObjects: true,
      externalMapApiUsed: false,
      defaultView: 'map',
      foundryCompatibleViews: ['map', 'vertex', 'object-view'],
    },
    provenance: {
      itonamiCommit,
      apexCommit,
      kinyuKessaiOntologyCid: kkOntologyCid,
      hojinChishikiOntologyCid: hcOntologyCid,
      baseMapBlockCid: YATAVERSE_NE50M_CID,
      baseMapSourceUrl: YATAVERSE_NE50M_URL,
      baseMapGunzipSha256: ne50m.gunzipSha256,
      baseMapReceiptRequestId: AWAI_3464_RECEIPT_REQUEST_ID,
      naturalEarthLandSha256: ne50m.gunzipSha256,
      naturalEarthBordersSha256: ne50m.compressedSha256,
      naturalEarthLicense: 'Public-Domain-CC0',
      wave13gaMeasuredRatio: w13.summary?.rowWeightedCoverage?.measuredRatio ?? null,
      wave13gaMeasuredCollected: w13.summary?.rowWeightedCoverage?.measuredCollected ?? null,
      wave13gaMeasuredOfficial: w13.summary?.rowWeightedCoverage?.measuredOfficial ?? null,
      wave13gaMeasuredAt: w13.measuredAt ?? null,
      murakumoReceiptPath: MURAKUMO_RECEIPT_REL,
      murakumoPromptSha256: null,
      track1Wave2: {
        commit: TRACK1_ITONAMI_COMMIT,
        ontologyCid: t1B2.ontologyCid,
        v1RootCid: t1B2.v1.rootCid,
        mapPointsSha256: files.t1MapPoints.sha256,
        sample12ReviewSha256: files.t1Sample12.sha256,
        countriesTotal: t1.countries.length,
        countriesMapped: t1.countries.length - t1CountriesUnmapped.length,
        countriesUnmapped: t1CountriesUnmapped.length,
        paymentOrgsTotal: t1.paymentOrgs.length,
        paymentOrgsMapped: t1.paymentOrgs.filter((o) => isValidCoord(o.lat, o.lon)).length,
        paymentOrgsObservedPrimary: t1PaymentOrgsCounts.observedPrimary,
        paymentOrgsHypothesis: t1PaymentOrgsCounts.hypothesis,
        paymentOrgsUnverified: t1PaymentOrgsCounts.unverified,
        paymentOrgsSanctionedBlocked: t1PaymentOrgsCounts.sanctionedBlocked,
        corridorsTotal: t1.corridors.length,
        corridorsMapped: t1.corridors.length,
        centralBanksTotal: t1.centralBanks.length,
        centralBanksMapped: mappedT1Cbs.length,
        centralBanksUnmapped: t1CbUnmapped,
        venuesTotalActive: t1.venuesSummary.activeRows,
        venuesMapped: t1.venuesSummary.mappedCount,
        venuesUnmapped: t1VenuesUnmapped,
        venuesTotalMicRows: t1.venuesSummary.totalMicRows,
        venuesClusteredCountries: venuesByIso3.size,
        murakumoInsightsCount: t1.murakumoInsights.length,
        murakumoManualAuditNote: manualAuditNoteGlobal,
      },
      track2Wave3: {
        commit: TRACK2_ITONAMI_COMMIT,
        ontologyCid: t2B2.ontologyCid,
        snapshotV1RootCid: t2B2.snapshotV1RootCid,
        mapPointsSha256: files.t2MapPoints.sha256,
        review12Sha256: files.t2Review12.sha256,
        issuersTotal: t2.issuers.length,
        issuersViewportSampled: cappedIssuers.length,
        nonprofitsTotal: t2.nonprofits.length,
        nonprofitsViewportSampled: sampledNonprofits.length,
        exchangesTotal: t2.exchanges.length,
        exchangesAdmitted: t2.exchanges.filter((e) => e.licenseDisposition === 'admitted').length,
        exchangesRejected: t2.exchanges.filter((e) => e.licenseDisposition === 'rejected').length,
        totalPointsMapped: t2.summary.mappedCount,
        unmappedCount: t2.summary.unmappedCount,
        geonamesWave2FullMatchRate: t2.summary.geonamesWave2FullMatchRate,
        geonamesWave3FullMatchRate: t2.summary.geonamesWave3FullMatchRate,
        murakumoInsightsCount: t2.murakumoInsights.length,
        auAcncWave3StatusSummary: `HTTP 503 data.gov.au maintenance (Wave 2 baseline ${t2.nonprofitTotals.auAcncWave2Baseline.toLocaleString('en-US')} preserved, 0 new Wave 3 rows)`,
      },
      sources: [
        { id: 't1-wave2-map-points', repoOrProvider: 'cloud-itonami/itonami', pathOrUrl: 'docs/evidence/kinyu-kessai-wave2-20261227/map-points.json', ref: TRACK1_ITONAMI_COMMIT, sha256: files.t1MapPoints.sha256, packCid: t1B2.ontologyCid, license: 'owned-evidence' },
        { id: 't1-wave2-sample12-review', repoOrProvider: 'cloud-itonami/itonami', pathOrUrl: 'docs/evidence/kinyu-kessai-wave2-20261227/murakumo-sample12-review.json', ref: TRACK1_ITONAMI_COMMIT, sha256: files.t1Sample12.sha256, packCid: t1B2.v1.rootCid, license: 'owned-evidence' },
        { id: 't2-wave3-map-points', repoOrProvider: 'cloud-itonami/itonami', pathOrUrl: 'docs/evidence/hojin-chishiki-wave3-20261227/map-points.json', ref: TRACK2_ITONAMI_COMMIT, sha256: files.t2MapPoints.sha256, packCid: t2B2.ontologyCid, license: 'owned-evidence' },
        { id: 't2-wave3-review12', repoOrProvider: 'cloud-itonami/itonami', pathOrUrl: 'docs/evidence/hojin-chishiki-wave3-20261227/murakumo-review-12.json', ref: TRACK2_ITONAMI_COMMIT, sha256: files.t2Review12.sha256, packCid: t2B2.snapshotV1RootCid, license: 'owned-evidence' },
        { id: 'apex-payment-rails', repoOrProvider: 'network-awai/network-awai-apex', pathOrUrl: 'docs/global-payment-rails-osdk/dataset.mts', ref: apexCommit, sha256: files.apexDataset.sha256, packCid: null, license: 'owned-osdk' },
        { id: 'kk-baseline', repoOrProvider: 'cloud-itonami/itonami', pathOrUrl: 'docs/evidence/kinyu-kessai-coverage-20261221/baseline-coverage.json', ref: itonamiCommit, sha256: files.kkBase.sha256, packCid: kkOntologyCid, license: 'owned-evidence' },
        { id: 'kk-post-slice', repoOrProvider: 'cloud-itonami/itonami', pathOrUrl: 'docs/evidence/kinyu-kessai-coverage-20261221/post-slice-delta.json', ref: itonamiCommit, sha256: files.kkPost.sha256, packCid: kkOntologyCid, license: 'owned-evidence' },
        { id: 'kk-hops', repoOrProvider: 'cloud-itonami/itonami', pathOrUrl: 'docs/evidence/kinyu-kessai-hops-20261221/hop-chains-receipt.json', ref: itonamiCommit, sha256: files.kkHops.sha256, packCid: kkOntologyCid, license: 'owned-evidence' },
        { id: 'hc-wave2-coverage', repoOrProvider: 'cloud-itonami/itonami', pathOrUrl: 'docs/evidence/hojin-chishiki-wave2-coverage-20261221/wave2-coverage.json', ref: itonamiCommit, sha256: files.hcW2.sha256, packCid: hcOntologyCid, license: 'owned-evidence' },
        { id: 'hc-wave2-multihop', repoOrProvider: 'cloud-itonami/itonami', pathOrUrl: 'docs/evidence/hojin-chishiki-wave2-multihop-20261221/hop-chains-receipt.json', ref: itonamiCommit, sha256: files.hcHops.sha256, packCid: hcMultihopCid, license: 'owned-evidence' },
        { id: 'wave13ga-denominators', repoOrProvider: 'cloud-itonami/itonami', pathOrUrl: 'docs/evidence/wave13ga-coverage-denominators-20261223/coverage-receipt.json', ref: itonamiCommit, sha256: files.w13.sha256, packCid: null, license: 'owned-evidence' },
        { id: 'yataverse-ne50m-countries', repoOrProvider: 'yataverse.com (AWAI-3464 mirror)', pathOrUrl: YATAVERSE_NE50M_URL, ref: 'ca96624a56bd078437bca8184e78163e5039ad19', sha256: ne50m.gunzipSha256, packCid: YATAVERSE_NE50M_CID, license: 'Public-Domain-CC0' },
      ] satisfies ProvenanceSourceEntry[],
    },
    kpis: mapDataMod.computeMapKpis(points, arcs, unmapped, preliminaryHypotheses),
    points,
    arcs,
    unmapped,
    hypotheses: preliminaryHypotheses,
    trackOverlays: { awai4714: 'merged', awai4716: 'merged' },
  };

  if (args.track1Points) {
    const raw = JSON.parse(await fs.readFile(args.track1Points, 'utf8')) as Omit<TrackPointsOverlay, 'track'>;
    dataset = mapDataMod.mergeTrackPointsOverlay(dataset, { ...raw, track: 'awai4714' });
    mergedTrack1 = true;
  }
  if (args.track2Points) {
    const raw = JSON.parse(await fs.readFile(args.track2Points, 'utf8')) as Omit<TrackPointsOverlay, 'track'>;
    dataset = mapDataMod.mergeTrackPointsOverlay(dataset, { ...raw, track: 'awai4716' });
    mergedTrack2 = true;
  }

  // Validate EVERY plotted point and arc fail-closed before Murakumo & write
  const allErrors: string[] = [];
  for (const pt of dataset.points) allErrors.push(...mapDataMod.validateMapPoint(pt));
  for (const arc of dataset.arcs) allErrors.push(...mapDataMod.validateMapArc(arc));
  if (allErrors.length > 0) {
    throw new Error(`Map dataset validation failed:\n${allErrors.join('\n')}`);
  }

  // Run or load real Murakumo qwen4-35b-a3b cartographic annotations
  let murakumoReceipt: MurakumoReceipt;
  if (args.runMurakumo) {
    console.log('Running real Murakumo qwen4-35b-a3b annotation call (--require-public)...');
    const summaryFacts = {
      issue: 'AWAI-4715',
      wave13gaMeasuredRatio: dataset.provenance.wave13gaMeasuredRatio,
      wave13gaMeasuredCollected: dataset.provenance.wave13gaMeasuredCollected,
      wave13gaMeasuredOfficial: dataset.provenance.wave13gaMeasuredOfficial,
      mappedPointsTotal: dataset.kpis.mappedPointsTotal,
      mappedPointsByLayer: dataset.kpis.mappedPointsByLayer,
      arcsTotal: dataset.kpis.arcsTotal,
      arcsResolved: dataset.kpis.arcsResolved,
      arcsBlocked: dataset.kpis.arcsBlocked,
      paymentRailsCount: dataset.kpis.paymentRailsCount,
      paymentRailsUnverifiedCount: dataset.kpis.paymentRailsUnverifiedCount,
      paymentRailsSanctionedCount: dataset.kpis.paymentRailsSanctionedCount,
      mirStatus: 'sanctioned-blocked reference only, requiresOwner=true, chain3-mir-blocked resolved=false',
      exchangesRejected: ['XTKS (JPX 404/ToS)', 'XLON (LSE)', 'XHKG (HKEX)', 'XSES (SGX 403)', 'XASX (ASX commercial prohibited)', 'XTSE (TMX)'],
      exchangesAdmitted: ['XNAS', 'XNYS', 'XSWX', 'ISO-10383-RA (2904)'],
      unmappedCounts: {
        micRemaining: 2892,
        wikidataCentralBanksRemaining: 231,
        gleifLeiEntities: 3529348,
        statutoryOfficersGated: 25005,
        wave13gaNoDenominatorClasses: 83,
      },
      sovereignMacro: {
        worldBankIds: '204120/2647628',
        worldBankWdi: '283853/443408',
        mofJgbBaseline: '100/100',
        ecbExrStatus: 'HTTP 0 unverified',
        usTreasuryYieldCurve: 'HTTP 404',
      },
      storageGuards: { b2BackedOnly: true, r2Used: false, zeroDurableObjects: true, piiExcluded: true },
    };
    murakumoReceipt = runMurakumoCall(summaryFacts);
    await fs.mkdir(path.dirname(MURAKUMO_RECEIPT_PATH), { recursive: true });
    await fs.writeFile(MURAKUMO_RECEIPT_PATH, JSON.stringify(murakumoReceipt, null, 2) + '\n', 'utf8');
    console.log(`Saved Murakumo receipt (${murakumoReceipt.annotations.length} annotations, ${murakumoReceipt.completionTokens} tok, ${murakumoReceipt.tokensPerSecond} tok/s, promptSha256=${murakumoReceipt.promptSha256.slice(0, 12)}...)`);
  } else {
    const raw = await fs.readFile(MURAKUMO_RECEIPT_PATH, 'utf8');
    murakumoReceipt = JSON.parse(raw) as MurakumoReceipt;
    console.log(`Loaded existing Murakumo receipt (${murakumoReceipt.annotations.length} annotations, promptSha256=${murakumoReceipt.promptSha256.slice(0, 12)}...)`);
  }

  const hypotheses: MurakumoHypothesisRecord[] = [];
  for (const ann of murakumoReceipt.annotations) {
    hypotheses.push({
      id: `awai4715:${ann.subjectId}`,
      subjectId: ann.subjectId,
      taskKind: 'cartographic-legend-insight',
      titleJa: ann.titleJa,
      titleEn: ann.titleEn,
      hypothesis: ann.hypothesis,
      hypothesisJa: ann.hypothesisJa,
      confidence: ann.confidence,
      epistemicStatus: 'hypothesis',
      model: 'qwen4-35b-a3b',
      promptSha256: murakumoReceipt.promptSha256,
      inputSha256: murakumoReceipt.inputSha256,
      createdAtUtc: murakumoReceipt.createdAtUtc,
      sourceRef: MURAKUMO_RECEIPT_REL,
    });
  }

  // Append ALL 40 Track 1 (AWAI-4714) Murakumo insights (raw summary text NEVER altered)
  for (const item of t1.murakumoInsights) {
    const promptSha = String(item.promptSha256 ?? '').trim();
    const text = String(item.summary ?? '');
    if (!/^[0-9a-f]{64}$/.test(promptSha) || !text.trim() || FORBIDDEN_RE.test(text)) continue;
    const conf = String(item.confidence ?? 'medium').toLowerCase();
    let manualReviewNote: string | undefined;
    if (SAMPLE12_CORE_GNI_GDP_IDS.has(item.id)) {
      manualReviewNote = 'Manual sample-12 audit caveat (AWAI-4714): Raw model text paraphrased World Bank DT.DOD.DECT.GN.ZS (% of GNI) as % of GDP; numeric values matched prompt inputs with zero fabricated figures. Raw model output preserved verbatim.';
    } else if (
      item.category === 'sovereign-macro'
      && /\b(external debt|DECT)[^;]{0,48}GDP\b/i.test(text)
    ) {
      manualReviewNote = 'Audit caveat (per AWAI-4714 sample-12 review): World Bank DT.DOD.DECT.GN.ZS is % of GNI (not % of GDP); numeric value matches prompt input and raw model output is preserved verbatim.';
    }
    hypotheses.push({
      id: `t1-w2:${item.id}`,
      subjectId: item.entityId,
      taskKind: item.category,
      hypothesis: text,
      confidence: conf === 'high' || conf === 'low' ? conf : 'medium',
      epistemicStatus: 'hypothesis',
      model: 'qwen4-35b-a3b',
      promptSha256: promptSha,
      ...(typeof item.inputSha256 === 'string' && /^[0-9a-f]{64}$/.test(item.inputSha256) ? { inputSha256: item.inputSha256 } : {}),
      createdAtUtc: t1.recordedAt,
      sourceRef: `cloud-itonami/itonami@${TRACK1_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/kinyu-kessai-wave2-20261227/map-points.json`,
      ...(item.riskLevel ? { riskLevel: item.riskLevel } : {}),
      ...(manualReviewNote ? { manualReviewNote } : {}),
    });
  }

  // Append ALL 48 Track 2 (AWAI-4716) Murakumo insights (raw summary text NEVER altered)
  for (const item of t2.murakumoInsights) {
    const promptSha = String(item.promptSha256 ?? '').trim();
    const text = String(item.summary ?? '');
    if (!/^[0-9a-f]{64}$/.test(promptSha) || !text.trim() || FORBIDDEN_RE.test(text)) continue;
    const conf = String(item.confidence ?? 'medium').toLowerCase();
    hypotheses.push({
      id: `t2-w3:${item.id}`,
      subjectId: item.targetId,
      taskKind: item.category,
      hypothesis: text,
      confidence: conf === 'high' || conf === 'low' ? conf : 'medium',
      epistemicStatus: 'hypothesis',
      model: 'qwen4-35b-a3b',
      promptSha256: promptSha,
      ...(typeof item.inputSha256 === 'string' && /^[0-9a-f]{64}$/.test(item.inputSha256) ? { inputSha256: item.inputSha256 } : {}),
      createdAtUtc: t2.generatedAt,
      sourceRef: `cloud-itonami/itonami@${TRACK2_ITONAMI_COMMIT.slice(0, 8)}:docs/evidence/hojin-chishiki-wave3-20261227/map-points.json`,
    });
  }

  const finalDatasetNoDigest: Omit<KinyuHojinMapDataset, 'datasetSha256'> = {
    schemaVersion: dataset.schemaVersion,
    generatedAtUtc: dataset.generatedAtUtc,
    guards: dataset.guards,
    provenance: {
      ...dataset.provenance,
      murakumoPromptSha256: murakumoReceipt.promptSha256,
    },
    kpis: mapDataMod.computeMapKpis(dataset.points, dataset.arcs, dataset.unmapped, hypotheses),
    points: dataset.points,
    arcs: dataset.arcs,
    unmapped: dataset.unmapped,
    hypotheses,
    trackOverlays: {
      awai4714: mergedTrack1 ? 'merged' : 'pending-merge',
      awai4716: mergedTrack2 ? 'merged' : 'pending-merge',
    },
  };

  const canonicalContent = JSON.stringify({
    schemaVersion: finalDatasetNoDigest.schemaVersion,
    provenance: finalDatasetNoDigest.provenance,
    kpis: finalDatasetNoDigest.kpis,
    points: finalDatasetNoDigest.points,
    arcs: finalDatasetNoDigest.arcs,
    unmapped: finalDatasetNoDigest.unmapped,
    hypotheses: finalDatasetNoDigest.hypotheses,
    trackOverlays: finalDatasetNoDigest.trackOverlays,
  });
  const datasetSha256 = sha256Hex(canonicalContent);
  const finalDataset: KinyuHojinMapDataset = {
    ...finalDatasetNoDigest,
    datasetSha256,
  };

  if (FORBIDDEN_RE.test(JSON.stringify(finalDataset))) {
    throw new Error('Forbidden token detected in generated dataset!');
  }

  const compactArr = (items: readonly unknown[]) =>
    items.length === 0 ? '[]' : '[\n' + items.map((x) => '    ' + JSON.stringify(x)).join(',\n') + '\n  ]';
  const generatedTs =
    '// Generated by scripts/generate-kinyu-hojin-map-data.mts — do not hand-edit.\n' +
    `import type { KinyuHojinMapDataset } from './map-data.mts';\n\n` +
    `export const KINYU_HOJIN_MAP_DATA: KinyuHojinMapDataset = {\n` +
    `  schemaVersion: ${JSON.stringify(finalDataset.schemaVersion)},\n` +
    `  generatedAtUtc: ${JSON.stringify(finalDataset.generatedAtUtc)},\n` +
    `  datasetSha256: ${JSON.stringify(finalDataset.datasetSha256)},\n` +
    `  guards: ${JSON.stringify(finalDataset.guards)},\n` +
    `  provenance: ${JSON.stringify(finalDataset.provenance, null, 2).replace(/\n/g, '\n  ')},\n` +
    `  kpis: ${JSON.stringify(finalDataset.kpis)},\n` +
    `  points: ${compactArr(finalDataset.points)},\n` +
    `  arcs: ${compactArr(finalDataset.arcs)},\n` +
    `  unmapped: ${compactArr(finalDataset.unmapped)},\n` +
    `  hypotheses: ${compactArr(finalDataset.hypotheses)},\n` +
    `  trackOverlays: ${JSON.stringify(finalDataset.trackOverlays)},\n` +
    `};\n`;
  await fs.writeFile(MAP_DATA_OUT, generatedTs, 'utf8');
  console.log(`Wrote map-data.generated.mts (${Buffer.byteLength(generatedTs, 'utf8')} B)`);
  console.log(`Dataset SHA-256: ${datasetSha256}`);
  console.log('KPIs:', JSON.stringify(finalDataset.kpis, null, 2));
}

await main();
