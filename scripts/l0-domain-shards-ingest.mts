#!/usr/bin/env node
// AWAI-4754: Deterministic multi-domain L0 spatial projection shard builder,
// validator, and CACAO pinning CLI (chikyu-kukan, kinyu-kessai, hojin-chishiki).
// Zero .sh/.mjs, zero secrets logged (ADR-0093), <30 KiB gzipped per shard,
// commercial-ok-body, B2-backed only, r2Used=false, zero sanctioned/blocked entries.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { gzipSync as fflateGzipSync } from 'fflate';
import { loadKey } from '../src/admin.mts';
import { makeAuthorizer } from '../src/auth.mts';
import { rawCid } from '../src/cid.mts';
import { makeClient } from '../src/client.mts';
import { loadConfig } from '../src/config.mts';
import { haversineKm } from '../ontology/realtime/realtime-telemetry-ontology.mts';
import {
  KOKUSAI_CYBER_SOUSA_L0_DESCRIPTORS,
  KOKUSAI_NETWORK_LINKS,
  KEISHICHO_SOSA_TWIN_L0_DESCRIPTORS,
  KEISHICHO_L0_LINKS,
} from '../ontology/geo-domains/investigation-l0-globe-projection.mts';
import {
  KINYU_HOJIN_MAP_DATA,
  type KinyuHojinMapPoint,
} from '../web/src/kinyu-hojin-map/map-data.mts';

export type L0DomainShardId =
  | 'l0-chikyu-kukan-geo'
  | 'l0-kinyu-kessai-corridors'
  | 'l0-hojin-chishiki-entities'
  | 'l0-kokusai-cyber-sousa-jurisdictions'
  | 'l0-keishicho-sosa-twin-anchors';

export interface BuiltL0DomainShard {
  readonly id: L0DomainShardId;
  readonly domain: 'geospatial' | 'kinyu-kessai' | 'corporate' | 'kokusai-cyber-sousa' | 'keishicho-sosa-twin';
  readonly aliases: readonly string[];
  readonly license: string;
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly provenanceKind: 'catalog-snapshot';
  readonly sourceProvenance: string;
  readonly entityCount: number;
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

const DEFAULT_BASE_URL = 'https://yataverse.com';
const MAX_SHARD_GZIP_BYTES = 30 * 1024;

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

function isCleanObservedPoint(pt: KinyuHojinMapPoint): boolean {
  if (pt.sanctionedBlocked) return false;
  if (pt.epistemicStatus !== 'observed-primary') return false;
  if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lon)) return false;
  if (Math.abs(pt.lat) > 90 || Math.abs(pt.lon) > 180) return false;
  if (/subscription-required|blocked/i.test(pt.licenseStatus)) return false;
  if (/\bmir\b/i.test(pt.id + ' ' + pt.name)) return false;
  return true;
}

// ── Shard 1: l0-chikyu-kukan-geo (geospatial / chikyu-kukan) ──

const GLOBAL_GATEWAY_ICAOS = [
  'RJTT', 'RJAA', 'WSSS', 'VHHH', 'RKSI', 'RCTP', 'YSSY', 'YMML', 'NZAA',
  'VABB', 'VIDP', 'OMDB', 'OTHH', 'FAOR', 'EGLL', 'LFPG', 'EDDF', 'EHAM',
  'LEMD', 'LIRF', 'LSZH', 'KJFK', 'KLAX', 'KSFO', 'KORD', 'KATL', 'KDFW',
  'CYYZ', 'MMMX', 'SBGR', 'SCEL', 'PHNL', 'PANC', 'HECA', 'LTBA',
] as const;

type GeoInfraSpec = readonly [
  id: string,
  name: string,
  entityType: 'chokepoint' | 'port' | 'observatory',
  region: string,
  iso: string,
  lat: number,
  lon: number,
  nearestHubId: string,
];

const GEO_INFRA_SPECS: readonly GeoInfraSpec[] = [
  ['chk-suez', 'Suez Canal', 'chokepoint', 'EMEA', 'EG', 30.5852, 32.2654, 'apt-HECA'],
  ['chk-panama', 'Panama Canal', 'chokepoint', 'AMER', 'PA', 9.08, -79.68, 'apt-MMMX'],
  ['chk-hormuz', 'Strait of Hormuz', 'chokepoint', 'EMEA', 'OM', 26.5667, 56.25, 'apt-OMDB'],
  ['chk-malacca', 'Strait of Malacca', 'chokepoint', 'APAC', 'SG', 1.43, 102.89, 'apt-WSSS'],
  ['chk-babelmandeb', 'Bab el-Mandeb Strait', 'chokepoint', 'EMEA', 'DJ', 12.5833, 43.3333, 'apt-OMDB'],
  ['chk-bosporus', 'Bosporus Strait', 'chokepoint', 'EMEA', 'TR', 41.1194, 29.0764, 'apt-LTBA'],
  ['chk-gibraltar', 'Strait of Gibraltar', 'chokepoint', 'EMEA', 'ES', 35.9667, -5.6, 'apt-LEMD'],
  ['chk-dover', 'Strait of Dover', 'chokepoint', 'EMEA', 'GB', 51.05, 1.45, 'apt-EGLL'],
  ['port-singapore', 'Port of Singapore', 'port', 'APAC', 'SG', 1.2644, 103.822, 'apt-WSSS'],
  ['port-shanghai', 'Port of Shanghai (Yangshan)', 'port', 'APAC', 'CN', 30.626, 122.065, 'apt-RJAA'],
  ['port-rotterdam', 'Port of Rotterdam', 'port', 'EMEA', 'NL', 51.9244, 4.4777, 'apt-EHAM'],
  ['port-lalb', 'Port of Los Angeles / Long Beach', 'port', 'AMER', 'US', 33.74, -118.26, 'apt-KLAX'],
  ['port-yokohama', 'Port of Yokohama (Tokyo Bay)', 'port', 'APAC', 'JP', 35.4437, 139.638, 'apt-RJTT'],
  ['obs-maunakea', 'Mauna Kea Observatories', 'observatory', 'AMER', 'US', 19.8207, -155.4681, 'apt-PHNL'],
  ['obs-alma', 'ALMA Observatory (Chajnantor)', 'observatory', 'AMER', 'CL', -23.029, -67.755, 'apt-SCEL'],
  ['obs-paranal', 'Paranal Observatory', 'observatory', 'AMER', 'CL', -24.6272, -70.4042, 'apt-SCEL'],
  ['obs-lapalma', 'Roque de los Muchachos Observatory', 'observatory', 'EMEA', 'ES', 28.7636, -17.8947, 'apt-LEMD'],
  ['obs-greenwich', 'Royal Observatory Greenwich', 'observatory', 'EMEA', 'GB', 51.4769, -0.0005, 'apt-EGLL'],
  ['obs-mitaka', 'NAOJ Mitaka Campus', 'observatory', 'APAC', 'JP', 35.6752, 139.5378, 'apt-RJTT'],
  ['obs-nobeyama', 'Nobeyama Radio Observatory', 'observatory', 'APAC', 'JP', 35.9417, 138.4758, 'apt-RJTT'],
  ['obs-kittpeak', 'Kitt Peak National Observatory', 'observatory', 'AMER', 'US', 31.9583, -111.5967, 'apt-KDFW'],
  ['obs-goldstone', 'Goldstone Deep Space Complex', 'observatory', 'AMER', 'US', 35.4267, -116.89, 'apt-KLAX'],
  ['obs-parkes', 'Parkes Radio Observatory', 'observatory', 'APAC', 'AU', -32.9984, 148.2635, 'apt-YSSY'],
  ['obs-svalbard', 'Svalbard Satellite Station', 'observatory', 'EMEA', 'NO', 78.2298, 15.4078, 'apt-EHAM'],
  ['obs-southpole', 'Amundsen-Scott South Pole Station', 'observatory', 'GLOBAL', 'AQ', -89.997, 0.0, 'apt-NZAA'],
];

const ISO_TO_REGION: Readonly<Record<string, string>> = {
  JP: 'APAC', SG: 'APAC', HK: 'APAC', KR: 'APAC', TW: 'APAC', AU: 'APAC', NZ: 'APAC', IN: 'APAC',
  AE: 'EMEA', QA: 'EMEA', ZA: 'EMEA', GB: 'EMEA', FR: 'EMEA', DE: 'EMEA', NL: 'EMEA', ES: 'EMEA',
  IT: 'EMEA', CH: 'EMEA', EG: 'EMEA', TR: 'EMEA',
  US: 'AMER', CA: 'AMER', MX: 'AMER', BR: 'AMER', CL: 'AMER',
};

function buildChikyuKukanShard(): { payload: Record<string, unknown>; entityCount: number; linkCount: number } {
  const kukoPath = path.resolve('ontology/koku-sekai/kuko.json');
  const kukoRaw = JSON.parse(fs.readFileSync(kukoPath, 'utf8')) as Array<{
    ident?: string;
    iata?: string | null;
    icao?: string | null;
    namae?: string;
    iso?: string;
    toshi?: string;
    lat?: number;
    lon?: number;
  }>;
  const byCode = new Map<string, (typeof kukoRaw)[number]>();
  for (const row of kukoRaw) {
    if (row.ident) byCode.set(row.ident, row);
    if (row.icao) byCode.set(row.icao, row);
  }

  const entities: Array<Record<string, unknown>> = [];
  const entityMap = new Map<string, { lat: number; lon: number }>();

  for (const icao of GLOBAL_GATEWAY_ICAOS) {
    const row = byCode.get(icao);
    if (!row || typeof row.lat !== 'number' || typeof row.lon !== 'number') {
      throw new Error('missing-gateway-airport: ' + icao);
    }
    const id = 'apt-' + icao;
    const iso = typeof row.iso === 'string' ? row.iso : 'ZZ';
    entities.push({
      id,
      name: row.namae ?? icao,
      entityType: 'gateway-airport',
      code: row.iata ?? icao,
      icao,
      iso,
      region: ISO_TO_REGION[iso] ?? 'GLOBAL',
      city: row.toshi ?? '',
      lat: round(row.lat, 4),
      lon: round(row.lon, 4),
      license: 'Public Domain / Open Airport Registry (koku-sekai)',
      provenanceKind: 'catalog-snapshot',
      sourceRef: 'ontology/koku-sekai/kuko.json#' + icao,
    });
    entityMap.set(id, { lat: row.lat, lon: row.lon });
  }

  const links: Array<Record<string, unknown>> = [];
  for (const [id, name, entityType, region, iso, lat, lon, nearestHubId] of GEO_INFRA_SPECS) {
    entities.push({
      id,
      name,
      entityType,
      code: id.toUpperCase(),
      icao: null,
      iso,
      region,
      city: name,
      lat: round(lat, 4),
      lon: round(lon, 4),
      license: 'Public Domain / Open Reference Coordinates',
      provenanceKind: 'catalog-snapshot',
      sourceRef: 'ontology/geo-domains/l0-domain-shards-manifest.mts#' + id,
    });
    entityMap.set(id, { lat, lon });
    const hub = entityMap.get(nearestHubId);
    if (hub) {
      links.push({
        id: 'lnk-' + id + '-' + nearestHubId,
        fromId: id,
        toId: nearestHubId,
        linkType: entityType === 'chokepoint' ? 'chokepoint-gateway' : entityType === 'port' ? 'intermodal-port-hub' : 'observatory-access-hub',
        distanceKm: haversineKm(lat, lon, hub.lat, hub.lon),
        provenanceKind: 'catalog-snapshot',
      });
    }
  }

  // Add major inter-hub backbone trunks so total links ~40.
  const trunks: readonly (readonly [string, string, string])[] = [
    ['apt-RJTT', 'apt-WSSS', 'apac-trunk'],
    ['apt-RJTT', 'apt-KSFO', 'transpacific-trunk'],
    ['apt-RJTT', 'apt-EGLL', 'eurasia-trunk'],
    ['apt-WSSS', 'apt-YSSY', 'oceania-trunk'],
    ['apt-WSSS', 'apt-OMDB', 'indian-ocean-trunk'],
    ['apt-OMDB', 'apt-EDDF', 'emea-trunk'],
    ['apt-EDDF', 'apt-KJFK', 'transatlantic-trunk'],
    ['apt-EGLL', 'apt-KJFK', 'transatlantic-trunk'],
    ['apt-KJFK', 'apt-SBGR', 'americas-trunk'],
    ['apt-KLAX', 'apt-PHNL', 'pacific-trunk'],
    ['apt-RJAA', 'apt-PANC', 'polar-cargo-trunk'],
    ['apt-EDDF', 'apt-FAOR', 'africa-trunk'],
    ['chk-malacca', 'chk-hormuz', 'maritime-lane'],
    ['chk-hormuz', 'chk-babelmandeb', 'maritime-lane'],
    ['chk-babelmandeb', 'chk-suez', 'maritime-lane'],
  ];
  for (const [fromId, toId, linkType] of trunks) {
    const a = entityMap.get(fromId);
    const b = entityMap.get(toId);
    if (!a || !b) continue;
    links.push({
      id: 'lnk-' + fromId + '-' + toId,
      fromId,
      toId,
      linkType,
      distanceKm: haversineKm(a.lat, a.lon, b.lat, b.lon),
      provenanceKind: 'catalog-snapshot',
    });
  }

  return {
    entityCount: entities.length,
    linkCount: links.length,
    payload: {
      schema: 'yataverse.l0-domain-shard/v1',
      shardId: 'l0-chikyu-kukan-geo',
      domain: 'geospatial',
      aliases: ['geospatial', 'chikyu-kukan'],
      provenanceKind: 'catalog-snapshot',
      license: 'Public Domain / Open Reference (koku-sekai)',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      entityCount: entities.length,
      linkCount: links.length,
      entities,
      links,
    },
  };
}

// ── Shard 2: l0-kinyu-kessai-corridors (kinyu-kessai / financial-corridors) ──

const PRIORITY_RAIL_IDS = [
  'payrail:bis-cpmi', 'payrail:fedwire', 'payrail:chips', 'payrail:rtp', 'payrail:fednow',
  'payrail:lynx', 'payrail:pix', 'payrail:spei', 'payrail:bojnet', 'payrail:zengin',
  'payrail:fast', 'payrail:paynow', 'payrail:upi', 'payrail:sepa', 'payrail:chaps',
  'payrail:fps', 'payrail:t2', 'payrail:tips', 'payrail:npp', 'payrail:sic',
];

const PRIORITY_CB_IDS = [
  'cb:fed', 'cb:fdic', 'cb:boj', 'cb:boe', 'cb:snb', 'cb:boc', 'cb:rba', 'cb:mas',
  'cb:hkma', 'cb:bok', 'cb:rbi', 'cb:bcb', 'cb:banxico', 'cb:rbnz', 'cb:sarb', 'cb:cbb',
];

function selectPrioritized(
  pool: readonly KinyuHojinMapPoint[],
  priorityIds: readonly string[],
  limit: number,
): KinyuHojinMapPoint[] {
  const byId = new Map(pool.map((p) => [p.id, p] as const));
  const out: KinyuHojinMapPoint[] = [];
  const seen = new Set<string>();
  for (const id of priorityIds) {
    const pt = byId.get(id);
    if (pt && !seen.has(pt.id)) {
      out.push(pt);
      seen.add(pt.id);
    }
    if (out.length >= limit) return out;
  }
  const rest = [...pool].filter((p) => !seen.has(p.id)).sort((a, b) => a.id.localeCompare(b.id));
  for (const pt of rest) {
    out.push(pt);
    seen.add(pt.id);
    if (out.length >= limit) break;
  }
  return out;
}

const ISO3_CURRENCY: Readonly<Record<string, string>> = {
  USA: 'USD', JPN: 'JPY', GBR: 'GBP', DEU: 'EUR', FRA: 'EUR', BEL: 'EUR', ITA: 'EUR',
  ESP: 'EUR', NLD: 'EUR', CHE: 'CHF', CAN: 'CAD', AUS: 'AUD', NZL: 'NZD', SGP: 'SGD',
  HKG: 'HKD', KOR: 'KRW', IND: 'INR', BRA: 'BRL', MEX: 'MXN', ZAF: 'ZAR', CHN: 'CNY',
  ARE: 'AED', SAU: 'SAR', SWE: 'SEK', NOR: 'NOK', DNK: 'DKK', POL: 'PLN', THA: 'THB',
  MYS: 'MYR', IDN: 'IDR', PHL: 'PHP', TWN: 'TWD',
};

function currencyOf(iso3: string): string {
  return ISO3_CURRENCY[iso3] ?? iso3;
}

function buildKinyuKessaiShard(): { payload: Record<string, unknown>; entityCount: number; linkCount: number } {
  const railsPool = KINYU_HOJIN_MAP_DATA.points.filter((p) => p.layer === 'payment-rails' && isCleanObservedPoint(p));
  const cbPool = KINYU_HOJIN_MAP_DATA.points.filter((p) => p.layer === 'central-banks' && isCleanObservedPoint(p));
  const selectedRails = selectPrioritized(railsPool, PRIORITY_RAIL_IDS, 20);
  const selectedCbs = selectPrioritized(cbPool, PRIORITY_CB_IDS, 16);
  const selected = [...selectedRails, ...selectedCbs];

  const entities = selected.map((pt) => ({
    id: pt.id,
    name: pt.name,
    entityType: pt.layer === 'payment-rails' ? 'payment-rail' : 'central-bank',
    subkind: pt.subkind,
    countryIso3: pt.countryIso3,
    currency: currencyOf(pt.countryIso3),
    region: pt.region,
    lat: round(pt.lat, 4),
    lon: round(pt.lon, 4),
    coordPrecision: pt.coordPrecision,
    license: pt.licenseStatus,
    epistemicStatus: pt.epistemicStatus,
    provenanceKind: 'catalog-snapshot',
    sourceRef: pt.sourceRef,
  }));

  const links: Array<Record<string, unknown>> = [];
  const seenLink = new Set<string>();

  // Include resolved, non-sanctioned multi-hop corridors from kinyu-hojin-map.
  for (const arc of KINYU_HOJIN_MAP_DATA.arcs) {
    if (!arc.resolved) continue;
    if (arc.epistemicStatus === 'sanctioned-blocked' || arc.blockedReason === 'sanctioned-blocked') continue;
    if (/\bmir\b/i.test(arc.id + ' ' + arc.chainId + ' ' + arc.nodeSequence.join(' '))) continue;
    if (seenLink.has(arc.id)) continue;
    seenLink.add(arc.id);
    links.push({
      id: arc.id,
      fromId: arc.fromPointId,
      toId: arc.toPointId,
      fromLabel: arc.fromLabel,
      toLabel: arc.toLabel,
      fromLat: round(arc.fromLat, 4),
      fromLon: round(arc.fromLon, 4),
      toLat: round(arc.toLat, 4),
      toLon: round(arc.toLon, 4),
      corridorType: arc.kind,
      currencyPair: 'CROSS-BORDER',
      hops: arc.hops,
      distanceKm: haversineKm(arc.fromLat, arc.fromLon, arc.toLat, arc.toLon),
      epistemicStatus: arc.epistemicStatus,
      provenanceKind: 'catalog-snapshot',
    });
  }

  // Add deterministic FX/RTGS bilateral hub corridors connecting selected hubs.
  const byId = new Map(selected.map((p) => [p.id, p] as const));
  const bilateralPairs: readonly (readonly [string, string, string])[] = [
    ['payrail:fedwire', 'payrail:bojnet', 'USD/JPY'],
    ['payrail:fedwire', 'payrail:chaps', 'USD/GBP'],
    ['payrail:fedwire', 'payrail:lynx', 'USD/CAD'],
    ['payrail:fedwire', 'payrail:pix', 'USD/BRL'],
    ['payrail:fedwire', 'payrail:spei', 'USD/MXN'],
    ['payrail:bojnet', 'payrail:fast', 'JPY/SGD'],
    ['payrail:bojnet', 'payrail:upi', 'JPY/INR'],
    ['payrail:fast', 'payrail:upi', 'SGD/INR'],
    ['payrail:chaps', 'payrail:bis-cpmi', 'GBP/CHF'],
    ['cb:fed', 'cb:boj', 'USD/JPY'],
    ['cb:fed', 'cb:boe', 'USD/GBP'],
    ['cb:boj', 'cb:boe', 'JPY/GBP'],
    ['cb:fed', 'cb:snb', 'USD/CHF'],
    ['cb:boj', 'cb:rba', 'JPY/AUD'],
  ];
  for (const [fromId, toId, pair] of bilateralPairs) {
    const a = byId.get(fromId);
    const b = byId.get(toId);
    if (!a || !b) continue;
    const id = 'corridor:' + fromId + '->' + toId;
    if (seenLink.has(id)) continue;
    seenLink.add(id);
    links.push({
      id,
      fromId: a.id,
      toId: b.id,
      fromLabel: a.name,
      toLabel: b.name,
      fromLat: round(a.lat, 4),
      fromLon: round(a.lon, 4),
      toLat: round(b.lat, 4),
      toLon: round(b.lon, 4),
      corridorType: 'bilateral-settlement-reference',
      currencyPair: pair,
      hops: 1,
      distanceKm: haversineKm(a.lat, a.lon, b.lat, b.lon),
      epistemicStatus: 'observed-primary',
      provenanceKind: 'catalog-snapshot',
    });
  }

  return {
    entityCount: entities.length,
    linkCount: links.length,
    payload: {
      schema: 'yataverse.l0-domain-shard/v1',
      shardId: 'l0-kinyu-kessai-corridors',
      domain: 'kinyu-kessai',
      aliases: ['kinyu-kessai', 'financial-corridors'],
      provenanceKind: 'catalog-snapshot',
      license: 'Public Official Metadata (CC0 / Public Domain / OGL / PD)',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      sanctionedExcluded: true,
      entityCount: entities.length,
      linkCount: links.length,
      entities,
      links,
    },
  };
}

// ── Shard 3: l0-hojin-chishiki-entities (corporate / hojin-chishiki) ──

function buildHojinChishikiShard(): { payload: Record<string, unknown>; entityCount: number; linkCount: number } {
  const npPool = KINYU_HOJIN_MAP_DATA.points.filter((p) => p.layer === 'listed-nonprofits' && isCleanObservedPoint(p));
  const micPool = KINYU_HOJIN_MAP_DATA.points.filter((p) => p.layer === 'mic-exchanges' && isCleanObservedPoint(p));
  const macPool = KINYU_HOJIN_MAP_DATA.points.filter((p) => p.layer === 'sovereign-macro' && isCleanObservedPoint(p));

  const priorityNp = [
    'hc:sec-edgar', 'hc:esma-esef', 'hc:gleif-lei', 'hc:nta-houjin-bangou', 'hc:irs-990',
    'hc:au-acnc', 'hc:ca-cra', 'hc:uk-govuk-public-bodies',
  ];
  const priorityMic = ['mic:iso10383-ra', 'mic:iso4217-six-ma'];
  const priorityMac = ['macro:us-treasury', 'macro:jp-mof-jgb', 'macro:world-bank-ids'];

  const selectedNp = selectPrioritized(npPool, priorityNp, 25);
  const selectedMic = selectPrioritized(micPool, priorityMic, 20);
  const selectedMac = selectPrioritized(macPool, priorityMac, 15);
  const selected = [...selectedNp, ...selectedMic, ...selectedMac];

  const entities = selected.map((pt) => ({
    id: pt.id,
    name: pt.name,
    entityType: pt.layer,
    subkind: pt.subkind,
    jurisdiction: pt.countryIso3,
    region: pt.region,
    lat: round(pt.lat, 4),
    lon: round(pt.lon, 4),
    coordPrecision: pt.coordPrecision,
    license: pt.licenseStatus,
    epistemicStatus: pt.epistemicStatus,
    provenanceKind: 'catalog-snapshot',
    sourceRef: pt.sourceRef,
  }));

  const links: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  const addLink = (a: KinyuHojinMapPoint, b: KinyuHojinMapPoint, linkType: string) => {
    if (a.id === b.id) return;
    const key = a.id + '->' + b.id;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({
      id: 'lnk-' + key,
      fromId: a.id,
      toId: b.id,
      linkType,
      jurisdictionMatch: a.countryIso3 === b.countryIso3,
      distanceKm: haversineKm(a.lat, a.lon, b.lat, b.lon),
      provenanceKind: 'catalog-snapshot',
    });
  };

  // Link MIC exchanges and sovereign macro nodes to matching-jurisdiction registries or GLEIF root.
  const byCountryNp = new Map<string, KinyuHojinMapPoint>();
  for (const np of selectedNp) {
    if (!byCountryNp.has(np.countryIso3)) byCountryNp.set(np.countryIso3, np);
  }
  const gleif = selectedNp.find((p) => p.id === 'hc:gleif-lei') ?? selectedNp[0]!;

  for (const mic of selectedMic) {
    const target = byCountryNp.get(mic.countryIso3) ?? gleif;
    addLink(mic, target, target.countryIso3 === mic.countryIso3 ? 'jurisdiction-registry' : 'global-lei-crosswalk');
  }
  for (const mac of selectedMac) {
    const target = byCountryNp.get(mac.countryIso3) ?? gleif;
    addLink(mac, target, target.countryIso3 === mac.countryIso3 ? 'sovereign-jurisdiction-anchor' : 'global-lei-crosswalk');
  }
  // Ensure at least 40 links by anchoring select regional registries back to GLEIF.
  for (const np of selectedNp) {
    if (links.length >= 42) break;
    if (np.id !== gleif.id) addLink(np, gleif, 'lei-registry-federation');
  }

  return {
    entityCount: entities.length,
    linkCount: links.length,
    payload: {
      schema: 'yataverse.l0-domain-shard/v1',
      shardId: 'l0-hojin-chishiki-entities',
      domain: 'corporate',
      aliases: ['corporate', 'hojin-chishiki'],
      provenanceKind: 'catalog-snapshot',
      license: 'Public Official Registries (PD / CC0 / OGL / CC-BY)',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      entityCount: entities.length,
      linkCount: links.length,
      entities,
      links,
    },
  };
}

// ── Shard 4: l0-kokusai-cyber-sousa-jurisdictions (approximate country centroids ONLY) ──

function buildKokusaiCyberSousaShard(): { payload: Record<string, unknown>; entityCount: number; linkCount: number } {
  const byCode = new Map(KOKUSAI_CYBER_SOUSA_L0_DESCRIPTORS.map((d) => [d.kokkaId, d] as const));
  const entities = KOKUSAI_CYBER_SOUSA_L0_DESCRIPTORS.map((k) => ({
    id: k.id,
    name: k.nameEn + ' (' + k.kokkaId + ')',
    nameJa: k.nameJa,
    entityType: 'jurisdiction-' + k.coverageStatus,
    code: k.kokkaId,
    region: k.region,
    jurisdiction: k.kokkaId,
    currency: '',
    lat: round(k.lat, 4),
    lon: round(k.lon, 4),
    coordinatePrecision: k.coordinatePrecision,
    wave: k.wave,
    inUnBaseline: k.inUnBaseline,
    agencyCount: k.agencyCount,
    portalCount: k.portalCount,
    centralAuthCount: k.centralAuthCount,
    license: 'Apache-2.0 (public institutional coverage metadata; approximate country centroids)',
    provenanceKind: 'catalog-snapshot',
    sourceRef: k.sourceRef,
  }));
  const links = KOKUSAI_NETWORK_LINKS.flatMap((lnk) => {
    const a = byCode.get(lnk.fromKokkaId);
    const b = byCode.get(lnk.toKokkaId);
    if (!a || !b) return [];
    return [{
      id: lnk.id,
      fromId: a.id,
      toId: b.id,
      fromLabel: a.nameEn + ' (' + a.kokkaId + ')',
      toLabel: b.nameEn + ' (' + b.kokkaId + ')',
      fromLat: round(a.lat, 4),
      fromLon: round(a.lon, 4),
      toLat: round(b.lat, 4),
      toLon: round(b.lon, 4),
      linkType: lnk.linkType,
      networkId: lnk.networkId,
      distanceKm: haversineKm(a.lat, a.lon, b.lat, b.lon),
      provenanceKind: 'catalog-snapshot',
    }];
  });
  return {
    entityCount: entities.length,
    linkCount: links.length,
    payload: {
      schema: 'yataverse.l0-domain-shard/v1',
      shardId: 'l0-kokusai-cyber-sousa-jurisdictions',
      domain: 'kokusai-cyber-sousa',
      aliases: ['kokusai-cyber-sousa', 'cyber-mla'],
      provenanceKind: 'catalog-snapshot',
      license: 'Apache-2.0 (public institutional coverage metadata; approximate country centroids)',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      privatePersonRequestsMlaDirectly: false,
      mikakuninCount: 40,
      entityCount: entities.length,
      linkCount: links.length,
      entities,
      links,
    },
  };
}

// ── Shard 5: l0-keishicho-sosa-twin-anchors (MPD HQ + 10 Homen centroids + 2 prosecutor anchors) ──

function buildKeishichoSosaTwinShard(): { payload: Record<string, unknown>; entityCount: number; linkCount: number } {
  const byId = new Map(KEISHICHO_SOSA_TWIN_L0_DESCRIPTORS.map((d) => [d.id, d] as const));
  const entities = KEISHICHO_SOSA_TWIN_L0_DESCRIPTORS.map((a) => ({
    id: a.id,
    name: a.nameJa,
    nameEn: a.nameEn,
    entityType: a.anchorKind,
    code: a.nodeId,
    region: 'JP-TOKYO',
    jurisdiction: 'JP',
    currency: '',
    lat: round(a.lat, 4),
    lon: round(a.lon, 4),
    coordinatePrecision: a.coordinatePrecision,
    stationCount: a.stationCount,
    areaSummary: a.areaSummary,
    license: 'Apache-2.0 (official public institutional directory metadata; regional summary centroids)',
    provenanceKind: 'catalog-snapshot',
    sourceRef: a.sourceRef,
  }));
  const links = KEISHICHO_L0_LINKS.flatMap((lnk) => {
    const a = byId.get(lnk.fromId);
    const b = byId.get(lnk.toId);
    if (!a || !b) return [];
    return [{
      id: lnk.id,
      fromId: a.id,
      toId: b.id,
      fromLabel: a.nameJa,
      toLabel: b.nameJa,
      fromLat: round(a.lat, 4),
      fromLon: round(a.lon, 4),
      toLat: round(b.lat, 4),
      toLon: round(b.lon, 4),
      linkType: lnk.linkType,
      distanceKm: haversineKm(a.lat, a.lon, b.lat, b.lon),
      provenanceKind: 'catalog-snapshot',
    }];
  });
  return {
    entityCount: entities.length,
    linkCount: links.length,
    payload: {
      schema: 'yataverse.l0-domain-shard/v1',
      shardId: 'l0-keishicho-sosa-twin-anchors',
      domain: 'keishicho-sosa-twin',
      aliases: ['keishicho-sosa-twin', 'keishicho', 'mpd-twin'],
      provenanceKind: 'catalog-snapshot',
      license: 'Apache-2.0 (official public institutional directory metadata; regional summary centroids)',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      privatePersonRequestsMlaDirectly: false,
      mikakuninCount: 11,
      stationTotal: 102,
      entityCount: entities.length,
      linkCount: links.length,
      entities,
      links,
    },
  };
}

export function computeDeterministicL0DomainShards(): BuiltL0DomainShard[] {
  const specs: Array<{
    id: L0DomainShardId;
    domain: 'geospatial' | 'kinyu-kessai' | 'corporate' | 'kokusai-cyber-sousa' | 'keishicho-sosa-twin';
    aliases: readonly string[];
    license: string;
    sourceProvenance: string;
    built: { payload: Record<string, unknown>; entityCount: number; linkCount: number };
  }> = [
    {
      id: 'l0-chikyu-kukan-geo',
      domain: 'geospatial',
      aliases: Object.freeze(['geospatial', 'chikyu-kukan']),
      license: 'Public Domain / Open Reference (koku-sekai)',
      sourceProvenance: 'network-awai/app-itonami-yataverse ontology/koku-sekai/kuko.json + verified maritime chokepoints/ports/observatories',
      built: buildChikyuKukanShard(),
    },
    {
      id: 'l0-kinyu-kessai-corridors',
      domain: 'kinyu-kessai',
      aliases: Object.freeze(['kinyu-kessai', 'financial-corridors']),
      license: 'Public Official Metadata (CC0 / Public Domain / OGL / PD)',
      sourceProvenance: 'network-awai/app-itonami-yataverse web/src/kinyu-hojin-map/map-data.generated.mts (observed-primary non-sanctioned subset)',
      built: buildKinyuKessaiShard(),
    },
    {
      id: 'l0-hojin-chishiki-entities',
      domain: 'corporate',
      aliases: Object.freeze(['corporate', 'hojin-chishiki']),
      license: 'Public Official Registries (PD / CC0 / OGL / CC-BY)',
      sourceProvenance: 'network-awai/app-itonami-yataverse web/src/kinyu-hojin-map/map-data.generated.mts (hojin-chishiki observed-primary subset)',
      built: buildHojinChishikiShard(),
    },
    {
      id: 'l0-kokusai-cyber-sousa-jurisdictions',
      domain: 'kokusai-cyber-sousa',
      aliases: Object.freeze(['kokusai-cyber-sousa', 'cyber-mla']),
      license: 'Apache-2.0 (public institutional coverage metadata; approximate country centroids)',
      sourceProvenance: 'network-awai/network-awai-apex@8c6846ac ontology/domains/kokusai-cyber-sousa.kotoba (30 KuniCoverage centroids; zero street addresses)',
      built: buildKokusaiCyberSousaShard(),
    },
    {
      id: 'l0-keishicho-sosa-twin-anchors',
      domain: 'keishicho-sosa-twin',
      aliases: Object.freeze(['keishicho-sosa-twin', 'keishicho', 'mpd-twin']),
      license: 'Apache-2.0 (official public institutional directory metadata; regional summary centroids)',
      sourceProvenance: 'network-awai/network-awai-apex@1c7e9d1e ontology/domains/keishicho-sosa-twin.kotoba (MPD HQ + 10 Homen + 2 prosecutors; 102 stations)',
      built: buildKeishichoSosaTwinShard(),
    },
  ];

  return specs.map((spec) => {
    const raw = new TextEncoder().encode(JSON.stringify(spec.built.payload));
    const gz = deterministicGzipAndCid(raw);
    if (gz.compressedBytes >= MAX_SHARD_GZIP_BYTES) {
      throw new Error(`shard-too-large: ${spec.id} compressedBytes=${gz.compressedBytes} >= ${MAX_SHARD_GZIP_BYTES}`);
    }
    return {
      id: spec.id,
      domain: spec.domain,
      aliases: spec.aliases,
      license: spec.license,
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      provenanceKind: 'catalog-snapshot',
      sourceProvenance: spec.sourceProvenance,
      entityCount: spec.built.entityCount,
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

function summarize(shard: BuiltL0DomainShard) {
  return {
    id: shard.id,
    domain: shard.domain,
    aliases: shard.aliases,
    cid: shard.cid,
    url: shard.url,
    compressedBytes: shard.compressedBytes,
    compressedSha256: shard.compressedSha256,
    rawBytes: shard.rawBytes,
    rawSha256: shard.rawSha256,
    entityCount: shard.entityCount,
    linkCount: shard.linkCount,
    license: shard.license,
    commercialOk: shard.commercialOk,
    licenseVerified: shard.licenseVerified,
    piiExcluded: shard.piiExcluded,
    provenanceKind: shard.provenanceKind,
    sourceProvenance: shard.sourceProvenance,
  };
}

async function verifyLiveShard(shard: BuiltL0DomainShard, baseUrl = DEFAULT_BASE_URL) {
  const fullUrl = new URL(shard.url, baseUrl).toString();
  const res = await fetch(fullUrl, {
    method: 'GET',
    credentials: 'omit',
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status !== 200) {
    throw new Error(`verify-live-http-failed: ${shard.id} status=${res.status}`);
  }
  const cacheControl = res.headers.get('cache-control') ?? '';
  if (!cacheControl.includes('immutable')) {
    throw new Error(`verify-live-cache-control-missing-immutable: ${shard.id} ${cacheControl}`);
  }
  const contentLengthHeader = res.headers.get('content-length');
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.byteLength !== shard.compressedBytes) {
    throw new Error(`verify-live-length-mismatch: ${shard.id} expected=${shard.compressedBytes} got=${body.byteLength}`);
  }
  if (contentLengthHeader !== null && Number(contentLengthHeader) !== shard.compressedBytes) {
    throw new Error(`verify-live-header-length-mismatch: ${shard.id} expected=${shard.compressedBytes} got=${contentLengthHeader}`);
  }
  if (sha256Hex(body) !== shard.compressedSha256) {
    throw new Error(`verify-live-compressed-sha-mismatch: ${shard.id}`);
  }
  const gunzipped = new Uint8Array(zlib.gunzipSync(body));
  if (gunzipped.byteLength !== shard.rawBytes || sha256Hex(gunzipped) !== shard.rawSha256) {
    throw new Error(`verify-live-raw-sha-mismatch: ${shard.id}`);
  }
  return {
    id: shard.id,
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

async function main() {
  const args = process.argv.slice(2);
  const execute = args.includes('--execute');
  const verifyLiveOnly = args.includes('--verify-live');
  const shards = computeDeterministicL0DomainShards();

  if (verifyLiveOnly) {
    const results = [];
    for (const shard of shards) {
      results.push(await verifyLiveShard(shard, DEFAULT_BASE_URL));
    }
    process.stdout.write(JSON.stringify({
      ok: true,
      mode: 'VERIFY_LIVE',
      baseUrl: DEFAULT_BASE_URL,
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      r2Used: false,
      b2BackedOnly: true,
      piiExcluded: true,
      results,
    }, null, 2) + '\n');
    return;
  }

  if (!execute) {
    process.stdout.write(JSON.stringify({
      ok: true,
      mode: 'VALIDATE_ONLY',
      pinned: false,
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      r2Used: false,
      b2BackedOnly: true,
      piiExcluded: true,
      shards: shards.map(summarize),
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

  const pinned = [];
  for (const shard of shards) {
    const res = await client.putBytes(shard.gzipBytes, { codec: 'raw' });
    if (res.cid !== shard.cid) {
      throw new Error(`pin-cid-mismatch: ${shard.id} expected=${shard.cid} got=${res.cid}`);
    }
    const readback = await verifyLiveShard(shard, DEFAULT_BASE_URL);
    pinned.push({
      ...summarize(shard),
      uploaded: true,
      receiptCid: res.receiptCid ?? null,
      receiptVerified: Boolean(res.receiptVerified),
      readback,
    });
  }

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
    shards: pinned,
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
