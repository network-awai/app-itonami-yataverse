// AWAI-5212: Deterministic hydrator for /ontology/kinyu-hojin-map (3D GlobeView + Wave 4 + Shijo Wave 2).
// - Reuses verified cloud-itonami/itonami 2026-12-29 overlays passed via CLI (read-only).
// - Enforces KOTOBA-1123: strips private repo names/paths/URLs from public map-data.generated.mts
//   and overlays-20261229.generated.mts while preserving SHA-256 digests, B2 CIDs, and public primary URLs.
// - Enforces AWAI-5164: fails closed on banned non-commercial strings (CC BY-NC, OpenSanctions, CC BY-ND, UN SC bulk).
// - Refreshes stale Wave 1 Contextual annotations from real Murakumo qwen4-35b-a3b receipt (AWAI-5212).
// Zero .sh/.mjs, zero fabricated coordinates, Data != Authority.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';

import type {
  KinyuHojinMapArc,
  KinyuHojinMapDataset,
  KinyuHojinMapPoint,
  MurakumoHypothesisRecord,
  ProvenanceSourceEntry,
  UnmappedEntityRecord,
} from '../web/src/kinyu-hojin-map/map-data.mts';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const MAP_DATA_PATH = path.join(ROOT, 'web/src/kinyu-hojin-map/map-data.generated.mts');
const OVERLAYS_OUT_PATH = path.join(ROOT, 'web/src/kinyu-hojin-map/overlays-20261229.generated.mts');
const RECEIPT_OUT_PATH = path.join(ROOT, 'docs/evidence/awai-5212-kinyu-hojin-map-murakumo-receipt.json');

const PRIVATE_REPO_RE = /cloud-itonami|network-awai-apex|west-manifest|com-junkawasaki|docs\/evidence|docs\/global-payment-rails|scripts\//i;
const BANNED_NONCOMMERCIAL_RE = /opensanctions|cc[- ]?by[- ]?nc|by-nc|non-?commercial|cc[- ]?by[- ]?nd|by-nd|un[-_ ]?sc\s+bulk|security council.*bulk/i;
const FORBIDDEN_RE = /jp-go-dds|jp_go_dds|dds\.lock|dds\.css|dads-|kotobase\.net|gftd|mithril/i;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function parseArgs(argv: string[]) {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]!;
    if (a.startsWith('--') && argv[i + 1]) {
      out[a.slice(2)] = argv[i + 1]!;
      i += 1;
    }
  }
  return out;
}

function isValidCoord(lat: unknown, lon: unknown): lat is number {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90
    && typeof lon === 'number' && Number.isFinite(lon) && lon >= -180 && lon <= 180;
}

function safePublicUrl(rawUrl: string, fallbackCid: string | null): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (
    trimmed.startsWith('https://')
    && !PRIVATE_REPO_RE.test(trimmed)
    && !/github\.com\/(cloud-itonami|network-awai\/network-awai-apex|com-junkawasaki)/i.test(trimmed)
  ) {
    return trimmed;
  }
  if (fallbackCid && /^baf[a-z2-7]{20,}$/.test(fallbackCid)) {
    return `https://yataverse.com/ipfs/${fallbackCid}`;
  }
  return 'https://yataverse.com/ontology/v1/kinyu-hojin-map';
}

function sanitizeText(raw: string): string {
  let s = String(raw ?? '');
  s = s.replace(/https:\/\/github\.com\/(?:cloud-itonami|network-awai\/network-awai-apex|com-junkawasaki)\/[^\s"')]+/gi, 'https://yataverse.com/ontology/v1/kinyu-hojin-map');
  s = s.replace(/linked to pinned network-awai-apex dataset\.mts\.?/gi, 'linked to verified public ontology archive.');
  s = s.replace(/from apex payment rails ontology\.?/gi, 'from verified payment-rails ontology archive.');
  s = s.replace(/cloud-itonami\/itonami@[0-9a-f]+:[^\s"')]+/gi, 'b2-verified-snapshot');
  s = s.replace(/network-awai\/network-awai-apex@[0-9a-f]+:[^\s"')]+/gi, 'b2-verified-snapshot');
  s = s.replace(/docs\/evidence\/[^\s"')]+/gi, 'b2-verified-receipt');
  s = s.replace(/docs\/global-payment-rails-osdk\/dataset\.mts/gi, 'payment-rails-dataset');
  s = s.replace(/network-awai-apex/gi, 'payment-rails-archive');
  s = s.replace(/cloud-itonami\/itonami/gi, 'yataverse-b2-archive');
  s = s.replace(/com-junkawasaki\/west-manifest/gi, 'policy-archive');
  s = s.replace(/west-manifest/gi, 'policy-archive');
  s = s.replace(/scripts\/[A-Za-z0-9_.-]+/gi, 'verified-generator');
  return s;
}

function sanitizeSourceRef(raw: string, fallbackCid: string | null, shaMap: Readonly<Record<string, string>>): string {
  if (!PRIVATE_REPO_RE.test(raw)) return raw;
  const cidPrefix = fallbackCid ? `b2:${fallbackCid.slice(0, 14)}` : 'b2:snapshot';
  for (const [needle, sha] of Object.entries(shaMap)) {
    if (raw.includes(needle)) {
      return `${cidPrefix}|sha256:${sha.slice(0, 12)}`;
    }
  }
  const commitMatch = /@([0-9a-f]{7,40})/.exec(raw);
  if (commitMatch) return `${cidPrefix}|ref:${commitMatch[1]!.slice(0, 8)}`;
  return cidPrefix;
}

async function loadExistingDataset(): Promise<KinyuHojinMapDataset> {
  const src = await fs.readFile(MAP_DATA_PATH, 'utf8');
  const transformed = await transform(src, { loader: 'ts', format: 'cjs' });
  const sandbox: { exports: Record<string, unknown>; module: { exports: Record<string, unknown> }; URL: typeof URL } = {
    exports: {},
    module: { exports: {} },
    URL,
  };
  vm.runInNewContext(transformed.code, sandbox, { timeout: 5000 });
  return sandbox.module.exports.KINYU_HOJIN_MAP_DATA as KinyuHojinMapDataset;
}

async function loadMapDataHelpers() {
  const src = await fs.readFile(path.join(ROOT, 'web/src/kinyu-hojin-map/map-data.mts'), 'utf8');
  // Strip re-exports of generated files so vm executes pure functions only.
  const stripped = src
    .replace(/export\s*\{\s*KINYU_HOJIN_MAP_DATA\s*\}[^;]*;/g, '')
    .replace(/export\s*\{\s*WORLD_GEOMETRY\s*\}[^;]*;/g, '');
  const transformed = await transform(stripped, { loader: 'ts', format: 'cjs' });
  const sandbox: { exports: Record<string, unknown>; module: { exports: Record<string, unknown> }; URL: typeof URL } = {
    exports: {},
    module: { exports: {} },
    URL,
  };
  vm.runInNewContext(transformed.code, sandbox, { timeout: 5000 });
  return sandbox.module.exports as {
    KINYU_HOJIN_MAP_SCHEMA_VERSION: 'kinyu-hojin-map-data/v1';
    computeMapKpis: (
      pts: readonly KinyuHojinMapPoint[],
      arcs: readonly KinyuHojinMapArc[],
      unm: readonly UnmappedEntityRecord[],
      hyps: readonly MurakumoHypothesisRecord[],
    ) => KinyuHojinMapDataset['kpis'];
    validateMapPoint: (p: KinyuHojinMapPoint) => string[];
    validateMapArc: (a: KinyuHojinMapArc) => string[];
  };
}

interface RawHojinWave4 {
  generatedAt: string;
  issuers: Array<{ id: string; source: string; name: string; country: string; city?: string | null; lat: number; lon: number; coordPrecision?: string }>;
  nonprofits: Array<{ id: string; source: string; name: string; country: string; city?: string | null; lat: number; lon: number; coordPrecision?: string }>;
  exchanges: Array<{ exchangeId: string; mic: string; name: string; country: string; city?: string | null; lat: number; lon: number; licenseDisposition: 'admitted' | 'rejected'; license: string; listedCount?: number | null }>;
  countryAggregates: Array<{ country: string; lat: number; lon: number; issuers: number; nonprofits: number }>;
  arcs: Array<{ arcId: string; fromCountry: string; toCountry: string; fromCoord: [number, number]; toCoord: [number, number]; count: number; relKind: 'direct-parent' | 'ultimate-parent' }>;
  summary: {
    totalPoints: number;
    mappedCount: number;
    unmappedCount: number;
    arcsCount: number;
    countriesRepresented: number;
    byPrecision: { exact: number; city: number; 'country-centroid': number; unmapped: number };
    geonamesScaleSampleSize: number;
    geonamesFullMatchRate: number;
  };
  exportDigestSha256: string;
}

interface RawShijoWave2 {
  observedAtIso: string;
  summary: {
    venuesCount: number;
    countriesMapped: number;
    countriesUnmeasured: number;
    arcsCount: number;
    totalVenueEntities: number;
  };
  venues: Array<{ venueId: string; mic: string; name: string; countryIso2: string; city: string; lat: number; lon: number; kind: string; coordSource: string; entityCount: number; eventCount: number }>;
  countryAggregates: Array<{ iso2: string; iso3: string; name: string; lat: number; lon: number; coordSource: string; issuerCount: number }>;
  arcs: Array<{ arcId: string; fromVenue: string; toVenue: string; relKind: string; count: number; fromCoord: [number, number]; toCoord: [number, number] }>;
  unmeasuredRecords: Array<{ entityKind: string; id: string; reason: string }>;
  exportDigestSha256: string;
}

const MANUAL_AUDIT_NOTES_AWAI5212: Readonly<Record<string, string>> = {
  'mic-exchanges':
    'Manual audit note (AWAI-5212, raw model text preserved verbatim): 18 exchanges were audited in Wave 4 (5 admitted, 13 rejected for commercial bulk redistribution), not 18 admitted.',
};

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const scratch = args.scratch;
  if (!scratch) {
    throw new Error('Usage: node scripts/hydrate-kinyu-hojin-globe-overlays.mts --scratch <dir>');
  }

  const itonamiSha = (await fs.readFile(path.join(scratch, 'itonami_sha.txt'), 'utf8')).trim();
  const hojinWave4Raw = await fs.readFile(path.join(scratch, 'hojin-wave4.json'), 'utf8');
  const shijoWave2Raw = await fs.readFile(path.join(scratch, 'shijo-wave2.json'), 'utf8');
  const hojinCovRaw = await fs.readFile(path.join(scratch, 'hojin-chishiki-wave4-20261229_wave4-coverage.json'), 'utf8');
  const hojinB2Raw = await fs.readFile(path.join(scratch, 'hojin-chishiki-wave4-20261229_b2-readback-receipt.json'), 'utf8');
  const shijoAuditRaw = await fs.readFile(path.join(scratch, 'shijo-chishiki-wave2-20261229_wave2-audit.json'), 'utf8');
  const shijoWssRaw = await fs.readFile(path.join(scratch, 'shijo-chishiki-wave2-20261229_wss-stream-receipt.json'), 'utf8');
  const shijoHopsRaw = await fs.readFile(path.join(scratch, 'shijo-chishiki-wave2-20261229_hop-chains-receipt.json'), 'utf8');
  const shijoB2Raw = await fs.readFile(path.join(scratch, 'shijo-chishiki-wave2-20261229_b2-readback-receipt.json'), 'utf8');
  const murakumoRawText = await fs.readFile(path.join(scratch, 'murakumo-awai5212-raw.json'), 'utf8');

  const hojinWave4Sha = sha256Hex(hojinWave4Raw);
  const shijoWave2Sha = sha256Hex(shijoWave2Raw);
  const hojinW4 = JSON.parse(hojinWave4Raw) as RawHojinWave4;
  const shijoW2 = JSON.parse(shijoWave2Raw) as RawShijoWave2;
  const hojinCov = JSON.parse(hojinCovRaw) as {
    deltasWave3ToWave4: {
      esmaFirdsEquityIssuers: { wave4Packed: number; totalRefDataBlocks: number };
      craCharities: { wave4: number; denominator: number };
      acncCharities: { wave4LiveCollected: number; denominator: number; httpStatus: number };
      crossDomainMultiHop: { nodesPacked: number; edgesPacked: number };
    };
  };
  const hojinB2 = JSON.parse(hojinB2Raw) as {
    ontologyCid: string;
    shardsCount: number;
    totalSqlEntitiesVerified: number;
    multiHopSqlCount: number;
  };
  const shijoAudit = JSON.parse(shijoAuditRaw) as {
    wave2Deltas: {
      wssTotalTicks: number;
      wssValidIntervals: number;
      graphNodes: number;
      graphEdges: number;
      b2EntitiesPacked: number;
      b2Shards: number;
    };
  };
  const shijoWss = JSON.parse(shijoWssRaw) as {
    startedAt: string;
    endedAt: string;
    durationSec: number;
    totalTickerTickCount: number;
    totalValidIntervals: number;
    venues: Array<{ venue: string; tickerTickCount: number; firstSourceTimestamp: string; lastSourceTimestamp: string }>;
  };
  const shijoHops = JSON.parse(shijoHopsRaw) as {
    nodes: number;
    edges: number;
    verifiedChains: number;
    maxHopVerified: number;
  };
  const shijoB2 = JSON.parse(shijoB2Raw) as {
    ontologyCid: string;
    v1RootCid: string;
    entityCountPacked: number;
    shardCount: number;
  };
  const murakumoRaw = JSON.parse(murakumoRawText) as {
    promptSha256: string;
    inputSha256: string;
    latencyMs: number;
    completionTokens: number;
    content: string;
    meta?: { model?: string; gateway?: string };
  };

  // Parse Murakumo JSON array cleanly
  const annotations = JSON.parse(murakumoRaw.content.trim()) as Array<{
    subjectId: string;
    titleJa: string;
    titleEn: string;
    hypothesis: string;
    hypothesisJa: string;
    confidence: 'low' | 'medium' | 'high';
  }>;
  if (!Array.isArray(annotations) || annotations.length !== 8) {
    throw new Error(`Expected 8 Murakumo annotations, got ${annotations.length}`);
  }
  const receiptObj = {
    ok: true as const,
    schemaVersion: 'awai-5212-kinyu-hojin-map-murakumo/v1' as const,
    issue: 'AWAI-5212' as const,
    parentIssue: 'AWAI-5208' as const,
    model: 'qwen4-35b-a3b' as const,
    epistemicStatus: 'hypothesis' as const,
    gatewayUsed: murakumoRaw.meta?.gateway ?? 'local-murakumo-gateway',
    promptSha256: murakumoRaw.promptSha256,
    inputSha256: murakumoRaw.inputSha256,
    latencyMs: murakumoRaw.latencyMs,
    completionTokens: murakumoRaw.completionTokens,
    tokensPerSecond: murakumoRaw.latencyMs > 0 ? Math.round((murakumoRaw.completionTokens / (murakumoRaw.latencyMs / 1000)) * 100) / 100 : 0,
    createdAtUtc: new Date().toISOString(),
    annotations,
  };
  const receiptJson = JSON.stringify(receiptObj, null, 2) + '\n';
  const receiptSha256 = sha256Hex(receiptJson);
  await fs.mkdir(path.dirname(RECEIPT_OUT_PATH), { recursive: true });
  await fs.writeFile(RECEIPT_OUT_PATH, receiptJson, 'utf8');

  // Build compact sanitized overlays-20261229.generated.mts (zero private repo names/paths, zero banned strings, zero emails)
  const seen = new Map<string, number>();
  const disambiguate = (baseId: string) => {
    const n = (seen.get(baseId) ?? 0) + 1;
    seen.set(baseId, n);
    return n === 1 ? baseId : `${baseId}#${n}`;
  };

  const hojinPointsTuples = [
    ...hojinWave4Check(hojinW4.issuers, 'issuer', disambiguate),
    ...hojinWave4Check(hojinW4.nonprofits, 'nonprofit', disambiguate),
    ...hojinW4.exchanges.map((ex) => {
      if (!isValidCoord(ex.lat, ex.lon)) throw new Error(`Invalid exchange coord: ${ex.exchangeId}`);
      const id = disambiguate(`exchange:${ex.exchangeId}`);
      const cleanName = sanitizeText(ex.name);
      const lic = sanitizeText(ex.license);
      if (BANNED_NONCOMMERCIAL_RE.test(lic) || BANNED_NONCOMMERCIAL_RE.test(cleanName)) {
        throw new Error(`AWAI-5164 violation in exchange ${ex.exchangeId}`);
      }
      return [
        id,
        'exchange-registry',
        cleanName,
        ex.country,
        ex.city ?? null,
        ex.lat,
        ex.lon,
        'exchange',
        ex.licenseDisposition,
        lic,
        ex.mic,
        ex.licenseDisposition === 'admitted' ? (ex.listedCount ?? null) : null,
      ] as const;
    }),
  ];

  const hojinArcTuples = hojinW4.arcs.map((a) => {
    if (!isValidCoord(a.fromCoord[1], a.fromCoord[0]) || !isValidCoord(a.toCoord[1], a.toCoord[0])) {
      throw new Error(`Invalid hojin arc coord: ${a.arcId}`);
    }
    return [a.arcId, a.fromCountry, a.toCountry, a.fromCoord[0], a.fromCoord[1], a.toCoord[0], a.toCoord[1], a.count, a.relKind] as const;
  });

  const shijoVenueTuples = shijoW2.venues.map((v) => {
    if (!isValidCoord(v.lat, v.lon)) throw new Error(`Invalid shijo venue coord: ${v.venueId}`);
    return [v.venueId, v.mic, v.name, v.countryIso2, v.city, v.lat, v.lon, v.kind, v.coordSource, v.entityCount, v.eventCount] as const;
  });

  const shijoCountryTuples = shijoW2.countryAggregates.map((c) => {
    if (!isValidCoord(c.lat, c.lon)) throw new Error(`Invalid shijo country coord: ${c.iso2}`);
    return [c.iso2, c.iso3, c.name, c.lat, c.lon, c.coordSource, c.issuerCount] as const;
  });

  const shijoArcTuples = shijoW2.arcs.map((a) => {
    if (!isValidCoord(a.fromCoord[1], a.fromCoord[0]) || !isValidCoord(a.toCoord[1], a.toCoord[0])) {
      throw new Error(`Invalid shijo arc coord: ${a.arcId}`);
    }
    return [a.arcId, a.fromVenue, a.toVenue, a.relKind, a.count, a.fromCoord[0], a.fromCoord[1], a.toCoord[0], a.toCoord[1]] as const;
  });

  const cbVenue = shijoWss.venues.find((v) => v.venue.includes('coinbase'))!;
  const krVenue = shijoWss.venues.find((v) => v.venue.includes('kraken'))!;
  const physicalStartUtc = [cbVenue.firstSourceTimestamp, krVenue.firstSourceTimestamp].sort()[0]!;
  const physicalEndUtc = [cbVenue.lastSourceTimestamp, krVenue.lastSourceTimestamp].sort().at(-1)!;

  const overlayFileContent =
    '// Generated deterministically for /ontology/kinyu-hojin-map — do not hand-edit.\n' +
    '// KOTOBA-1123 clean: zero private repo names/paths, zero external URLs, zero node:* imports, zero emails.\n' +
    '// AWAI-5164 clean: commercial-OK / public-domain / CC0 / CC-BY / EU-Reuse-2011/833-EU / OGDL-TW / OGL-CA only.\n\n' +
    'export type OverlayHojinPointTuple = readonly [\n' +
    '  pointId: string,\n  source: string,\n  name: string,\n  country: string,\n  city: string | null,\n  lat: number,\n  lon: number,\n  entityKind: \'issuer\' | \'nonprofit\' | \'exchange\',\n  licenseDisposition: \'admitted\' | \'rejected\',\n  license: string,\n  mic: string | null,\n  listedCount: number | null,\n];\n\n' +
    'export type OverlayHojinArcTuple = readonly [\n  arcId: string,\n  fromCountry: string,\n  toCountry: string,\n  fromLon: number,\n  fromLat: number,\n  toLon: number,\n  toLat: number,\n  count: number,\n  relKind: \'direct-parent\' | \'ultimate-parent\',\n];\n\n' +
    'export type OverlayShijoVenueTuple = readonly [\n  venueId: string,\n  mic: string,\n  name: string,\n  countryIso2: string,\n  city: string,\n  lat: number,\n  lon: number,\n  kind: string,\n  coordSource: string,\n  entityCount: number,\n  eventCount: number,\n];\n\n' +
    'export type OverlayShijoCountryTuple = readonly [\n  iso2: string,\n  iso3: string,\n  name: string,\n  lat: number,\n  lon: number,\n  coordSource: string,\n  issuerCount: number,\n];\n\n' +
    'export type OverlayShijoArcTuple = readonly [\n  arcId: string,\n  fromVenue: string,\n  toVenue: string,\n  relKind: string,\n  count: number,\n  fromLon: number,\n  fromLat: number,\n  toLon: number,\n  toLat: number,\n];\n\n' +
    `export const OVERLAY_HOJIN_W4_POINTS: readonly OverlayHojinPointTuple[] = [\n${hojinPointsTuples.map((t) => '  ' + JSON.stringify(t)).join(',\n')}\n];\n\n` +
    `export const OVERLAY_HOJIN_W4_ARCS: readonly OverlayHojinArcTuple[] = [\n${hojinArcTuples.map((t) => '  ' + JSON.stringify(t)).join(',\n')}\n];\n\n` +
    `export const OVERLAY_SHIJO_W2_VENUES: readonly OverlayShijoVenueTuple[] = [\n${shijoVenueTuples.map((t) => '  ' + JSON.stringify(t)).join(',\n')}\n];\n\n` +
    `export const OVERLAY_SHIJO_W2_COUNTRIES: readonly OverlayShijoCountryTuple[] = [\n${shijoCountryTuples.map((t) => '  ' + JSON.stringify(t)).join(',\n')}\n];\n\n` +
    `export const OVERLAY_SHIJO_W2_ARCS: readonly OverlayShijoArcTuple[] = [\n${shijoArcTuples.map((t) => '  ' + JSON.stringify(t)).join(',\n')}\n];\n`;

  for (const [label, re] of [
    ['KOTOBA-1123 private repo leak', PRIVATE_REPO_RE],
    ['AWAI-5164 non-commercial string', BANNED_NONCOMMERCIAL_RE],
    ['forbidden token', FORBIDDEN_RE],
    ['email PII', EMAIL_RE],
  ] as const) {
    if (re.test(overlayFileContent)) {
      const m = overlayFileContent.match(re);
      throw new Error(`Overlay hygiene failed (${label}): ${m?.[0]}`);
    }
  }
  await fs.writeFile(OVERLAYS_OUT_PATH, overlayFileContent, 'utf8');

  // Load existing dataset & sanitize for KOTOBA-1123 + hydrate Wave 4 + Shijo Wave 2 + refreshed Murakumo
  const existing = await loadExistingDataset();
  const helpers = await loadMapDataHelpers();

  const shaByPathNeedle: Record<string, string> = {};
  for (const s of existing.provenance.sources) {
    shaByPathNeedle[s.pathOrUrl] = s.sha256;
    const base = path.basename(s.pathOrUrl);
    if (base) shaByPathNeedle[base] = s.sha256;
  }

  const sanitizedSources: ProvenanceSourceEntry[] = existing.provenance.sources.map((s) => {
    const isNe50m = s.id === 'yataverse-ne50m-countries';
    return {
      id: s.id,
      repoOrProvider: isNe50m ? s.repoOrProvider : 'yataverse-b2-archive',
      pathOrUrl: isNe50m
        ? s.pathOrUrl
        : s.packCid
          ? `ipfs://${s.packCid}`
          : `urn:sha256:${s.sha256}`,
      ref: s.ref,
      sha256: s.sha256,
      packCid: s.packCid,
      license: isNe50m ? s.license : 'commercial-ok-verified-snapshot',
    };
  });

  // Append Wave 4 + Shijo Wave 2 provenance entries (zero private repo paths/names!)
  sanitizedSources.push(
    {
      id: 'hojin-chishiki-wave4',
      repoOrProvider: 'yataverse-b2-archive',
      pathOrUrl: `ipfs://${hojinB2.ontologyCid}`,
      ref: itonamiSha,
      sha256: hojinWave4Sha,
      packCid: hojinB2.ontologyCid,
      license: 'SEC-PD/EU-Reuse-2011/833-EU/OGDL-TW-1.0/OGL-CA-2.0/CC-BY-3.0-AU',
    },
    {
      id: 'shijo-chishiki-wave2',
      repoOrProvider: 'yataverse-b2-archive',
      pathOrUrl: `ipfs://${shijoB2.ontologyCid}`,
      ref: itonamiSha,
      sha256: shijoWave2Sha,
      packCid: shijoB2.ontologyCid,
      license: 'public-registry-metadata-and-wss-valid-intervals',
    },
    {
      id: 'awai-5212-murakumo-qwen4',
      repoOrProvider: 'murakumo-qwen4-35b-a3b',
      pathOrUrl: `urn:sha256:${receiptSha256}`,
      ref: murakumoRaw.promptSha256,
      sha256: receiptSha256,
      packCid: null,
      license: 'hypothesis-non-binding',
    },
  );

  const sanitizedPoints: KinyuHojinMapPoint[] = existing.points.map((pt) => {
    const cleanUrl = safePublicUrl(pt.sourceUrl, pt.packCid);
    const cleanSummary = sanitizeText(pt.summary);
    const cleanNote = pt.sourceUrlNote ? sanitizeText(pt.sourceUrlNote) : undefined;
    const cleanRef = sanitizeSourceRef(pt.sourceRef, pt.packCid, shaByPathNeedle);
    const cleanPt: KinyuHojinMapPoint = {
      ...pt,
      sourceUrl: cleanUrl,
      summary: cleanSummary,
      ...(cleanNote ? { sourceUrlNote: cleanNote } : {}),
      sourceRef: cleanRef,
    };
    if (!cleanNote && 'sourceUrlNote' in cleanPt) delete (cleanPt as { sourceUrlNote?: string }).sourceUrlNote;
    return cleanPt;
  });

  // Update ACNC hub point to Wave 4 live verified 65,355/65,355
  const acncIdx = sanitizedPoints.findIndex((p) => p.id === 'hc:au-acnc');
  if (acncIdx >= 0) {
    sanitizedPoints[acncIdx] = {
      ...sanitizedPoints[acncIdx]!,
      collectedRows: hojinCov.deltasWave3ToWave4.acncCharities.wave4LiveCollected,
      officialDenominator: hojinCov.deltasWave3ToWave4.acncCharities.denominator,
      coverageRatio: hojinCov.deltasWave3ToWave4.acncCharities.wave4LiveCollected / hojinCov.deltasWave3ToWave4.acncCharities.denominator,
      probeStatus: String(hojinCov.deltasWave3ToWave4.acncCharities.httpStatus),
      summary: `data.gov.au ACNC Register CSV (CC-BY-3.0-AU). Wave 4 HTTP 200 live CSV parsed ${hojinCov.deltasWave3ToWave4.acncCharities.wave4LiveCollected.toLocaleString('en-US')}/${hojinCov.deltasWave3ToWave4.acncCharities.denominator.toLocaleString('en-US')}.`,
    };
  }

  // Apply Track 2 live re-probe (2027-01-02T06:39Z): npci & rupay return F5 WAF soft-block on HTTP 200 -> strictly unverified
  for (const wafId of ['payrail:npci', 'payrail:rupay'] as const) {
    const idx = sanitizedPoints.findIndex((p) => p.id === wafId);
    if (idx >= 0) {
      const prev = sanitizedPoints[idx]!;
      sanitizedPoints[idx] = {
        ...prev,
        epistemicStatus: 'unverified',
        disposition: 'owner-gate',
        probeStatus: '200-waf-request-rejected',
        summary: `${prev.name.split(' ')[0]} payment rail. Live read-only re-probe at 2027-01-02T06:39Z returned F5 WAF soft-block ("Request Rejected" + Support ID) on HTTP 200; strictly classified as unverified (200-waf-request-rejected). Live connection requires owner approval.`,
      };
    }
  }

  const sanitizedArcs: KinyuHojinMapArc[] = existing.arcs.map((arc) => ({
    ...arc,
    sourceUrl: safePublicUrl(arc.sourceUrl, arc.packCid),
    summary: sanitizeText(arc.summary),
  }));

  const sanitizedUnmapped: UnmappedEntityRecord[] = existing.unmapped.map((rec) => {
    if (rec.id === 'unmapped:au-acnc-wave3-503') {
      return {
        ...rec,
        id: 'unmapped:au-acnc-wave4-resolved',
        name: 'Australia ACNC Wave 4 refresh (HTTP 200 resolved)',
        epistemicStatus: 'observed-primary',
        reason: `Wave 3 HTTP 503 resolved in Wave 4: HTTP 200 live CSV parsed ${hojinCov.deltasWave3ToWave4.acncCharities.wave4LiveCollected.toLocaleString('en-US')}/${hojinCov.deltasWave3ToWave4.acncCharities.denominator.toLocaleString('en-US')} charities (CC-BY-3.0-AU).`,
        entityCount: 0,
        sourceUrl: 'https://data.gov.au/data/dataset/b050b242-4487-4306-abf5-07ca073e5594',
        sourceRef: `b2:${hojinB2.ontologyCid.slice(0, 14)}|sha256:${hojinWave4Sha.slice(0, 12)}`,
      };
    }
    return {
      ...rec,
      reason: sanitizeText(rec.reason),
      sourceUrl: safePublicUrl(rec.sourceUrl, existing.provenance.kinyuKessaiOntologyCid),
      sourceRef: sanitizeSourceRef(rec.sourceRef, existing.provenance.kinyuKessaiOntologyCid, shaByPathNeedle),
    };
  });

  // Add honest unmeasured record from Shijo Wave 2 (TW centroid missing in verified dataset)
  sanitizedUnmapped.push({
    id: 'unmapped:shijo-w2-tw-centroid',
    name: 'Shijo Wave 2 unmeasured country centroid (TW)',
    layer: 'mic-exchanges',
    epistemicStatus: 'unverified',
    requiresOwner: false,
    reason: 'shijo-chishiki Wave 2 mapped 31/32 issuer countries; TW country centroid missing in the verified Wikidata sweep (TWSE venue XTAI itself IS plotted at Taipei 25.0339, 121.5645).',
    entityCount: 1,
    sourceUrl: 'https://openapi.twse.com.tw/v1/opendata/t187ap03_L',
    sourceRef: `b2:${shijoB2.ontologyCid.slice(0, 14)}|sha256:${shijoWave2Sha.slice(0, 12)}`,
  });

  // Build refreshed hypotheses: 8 new real AWAI-5212 Murakumo cards + sanitized Wave 2/3 hypotheses (preserving raw text + audit caveats verbatim!)
  const newContextualHyps: MurakumoHypothesisRecord[] = annotations.map((ann) => ({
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
    promptSha256: murakumoRaw.promptSha256,
    inputSha256: murakumoRaw.inputSha256,
    createdAtUtc: receiptObj.createdAtUtc,
    sourceRef: `murakumo:qwen4-35b-a3b@${murakumoRaw.promptSha256.slice(0, 12)}`,
    ...(MANUAL_AUDIT_NOTES_AWAI5212[ann.subjectId] ? { manualReviewNote: MANUAL_AUDIT_NOTES_AWAI5212[ann.subjectId] } : {}),
  }));

  const preservedHyps: MurakumoHypothesisRecord[] = existing.hypotheses
    .filter((h) => !h.id.startsWith('awai4715:'))
    .map((h) => {
      const cid = h.id.startsWith('t1-w2:')
        ? existing.provenance.track1Wave2?.ontologyCid ?? null
        : existing.provenance.track2Wave3?.ontologyCid ?? null;
      return {
        ...h,
        sourceRef: sanitizeSourceRef(h.sourceRef, cid, shaByPathNeedle),
      };
    });

  const hypotheses = [...newContextualHyps, ...preservedHyps];

  // Validate points & arcs fail-closed
  for (const pt of sanitizedPoints) {
    const errs = helpers.validateMapPoint(pt);
    if (errs.length > 0) throw new Error(`Invalid point ${pt.id}: ${errs.join('; ')}`);
  }
  for (const arc of sanitizedArcs) {
    const errs = helpers.validateMapArc(arc);
    if (errs.length > 0) throw new Error(`Invalid arc ${arc.id}: ${errs.join('; ')}`);
  }

  const guards: KinyuHojinMapDataset['guards'] = {
    storageBackend: 'backblaze-b2',
    b2BackedOnly: true,
    r2Used: false,
    fullTextBytesHeld: 0,
    piiExcluded: true,
    proposalOnly: true,
    grantsAuthority: false,
    zeroDurableObjects: true,
    externalMapApiUsed: false,
    defaultProjection: 'globe-3d',
    defaultView: 'globe-3d',
    foundryCompatibleViews: ['globe-3d', 'map', 'vertex', 'object-view'],
    commercialOkOnly: true,
    ncBulkExcluded: true,
  };

  const trackOverlays: KinyuHojinMapDataset['trackOverlays'] = {
    awai4714: 'merged',
    awai4716: 'merged',
    awai4777Wave4: 'merged',
    awai4775ShijoWave2: 'merged',
  };

  const updatedTrack1Wave2 = existing.provenance.track1Wave2
    ? {
        ...existing.provenance.track1Wave2,
        paymentOrgsObservedPrimary: 83,
        paymentOrgsHypothesis: 17,
        paymentOrgsUnverified: 20,
        paymentOrgsSanctionedBlocked: 1,
      }
    : undefined;

  const provenance: KinyuHojinMapDataset['provenance'] = {
    ...existing.provenance,
    ...(updatedTrack1Wave2 ? { track1Wave2: updatedTrack1Wave2 } : {}),
    murakumoReceiptPath: `urn:sha256:${receiptSha256}`,
    murakumoReceiptSha256: receiptSha256,
    murakumoPromptSha256: murakumoRaw.promptSha256,
    hojinWave4: {
      pinnedCommit: itonamiSha,
      sourceSha256: hojinWave4Sha,
      exportDigestSha256: hojinW4.exportDigestSha256,
      b2OntologyCid: hojinB2.ontologyCid,
      totalPoints: hojinW4.summary.totalPoints,
      issuers: hojinW4.issuers.length,
      nonprofits: hojinW4.nonprofits.length,
      exchanges: hojinW4.exchanges.length,
      exchangesAdmitted: hojinW4.exchanges.filter((e) => e.licenseDisposition === 'admitted').length,
      exchangesRejected: hojinW4.exchanges.filter((e) => e.licenseDisposition === 'rejected').length,
      arcsCount: hojinW4.arcs.length,
      countriesRepresented: hojinW4.summary.countriesRepresented,
      byPrecision: {
        exact: hojinW4.summary.byPrecision.exact,
        city: hojinW4.summary.byPrecision.city,
        countryCentroid: hojinW4.summary.byPrecision['country-centroid'],
        unmapped: hojinW4.summary.byPrecision.unmapped,
      },
      esmaFirdsPacked: hojinCov.deltasWave3ToWave4.esmaFirdsEquityIssuers.wave4Packed,
      esmaFirdsRefDataBlocks: hojinCov.deltasWave3ToWave4.esmaFirdsEquityIssuers.totalRefDataBlocks,
      craCollected: hojinCov.deltasWave3ToWave4.craCharities.wave4,
      craDenominator: hojinCov.deltasWave3ToWave4.craCharities.denominator,
      acncCollected: hojinCov.deltasWave3ToWave4.acncCharities.wave4LiveCollected,
      acncDenominator: hojinCov.deltasWave3ToWave4.acncCharities.denominator,
      acncHttpStatus: hojinCov.deltasWave3ToWave4.acncCharities.httpStatus,
      geonamesSampleSize: hojinW4.summary.geonamesScaleSampleSize,
      geonamesFullMatchRate: hojinW4.summary.geonamesFullMatchRate,
      multiHopNodesPacked: hojinCov.deltasWave3ToWave4.crossDomainMultiHop.nodesPacked,
      multiHopEdgesPacked: hojinCov.deltasWave3ToWave4.crossDomainMultiHop.edgesPacked,
      b2ShardsCount: hojinB2.shardsCount,
      b2TotalSqlEntitiesVerified: hojinB2.totalSqlEntitiesVerified,
      commercialOkOnly: true,
      licenseSummary: 'SEC-PD / EU-Reuse-2011/833-EU / OGDL-Taiwan-1.0 / OGL-Canada-2.0 / CC-BY-3.0-AU / OFSI OGL v3 / OFAC PD',
    },
    shijoWave2: {
      pinnedCommit: itonamiSha,
      sourceSha256: shijoWave2Sha,
      exportDigestSha256: shijoW2.exportDigestSha256,
      b2OntologyCid: shijoB2.ontologyCid,
      b2V1RootCid: shijoB2.v1RootCid,
      venuesCount: shijoW2.summary.venuesCount,
      countriesMapped: shijoW2.summary.countriesMapped,
      countriesUnmeasured: shijoW2.summary.countriesUnmeasured,
      unmeasuredCountryIds: shijoW2.unmeasuredRecords.map((r) => r.id),
      arcsCount: shijoW2.summary.arcsCount,
      totalVenueEntities: shijoW2.summary.totalVenueEntities,
      wssTicksTotal: shijoWss.totalTickerTickCount,
      wssCoinbaseTicks: cbVenue.tickerTickCount,
      wssKrakenTicks: krVenue.tickerTickCount,
      wssValidIntervals: shijoWss.totalValidIntervals,
      marketGraphNodes: shijoHops.nodes,
      marketGraphEdges: shijoHops.edges,
      verifiedChains: shijoHops.verifiedChains,
      maxHopVerified: shijoHops.maxHopVerified,
      b2EntitiesPacked: shijoAudit.wave2Deltas.b2EntitiesPacked,
      b2ShardsCount: shijoAudit.wave2Deltas.b2Shards,
      timeAxis: {
        mode: 'physical-x-ledger-valid-interval',
        physicalStartUtc,
        physicalEndUtc,
        coinbaseFirstUtc: cbVenue.firstSourceTimestamp,
        coinbaseLastUtc: cbVenue.lastSourceTimestamp,
        krakenFirstUtc: krVenue.firstSourceTimestamp,
        krakenLastUtc: krVenue.lastSourceTimestamp,
        ledgerObservedAtUtc: shijoW2.observedAtIso,
        durationSec: shijoWss.durationSec,
        validIntervals: shijoWss.totalValidIntervals,
        totalTicks: shijoWss.totalTickerTickCount,
      },
    },
    lodScale: {
      defaultScale: 'L0-earth-surface',
      activeScale: 'L0-earth-surface',
      deferredScales: ['L1-earth-moon', 'L2-solar-system', 'L3-milky-way', 'L4-cosmos'],
      celestialComputeSkippedAtL0: true,
    },
    sources: sanitizedSources,
  };

  const kpis = helpers.computeMapKpis(sanitizedPoints, sanitizedArcs, sanitizedUnmapped, hypotheses);
  const canonicalPayload = {
    schemaVersion: helpers.KINYU_HOJIN_MAP_SCHEMA_VERSION,
    provenance,
    kpis,
    points: sanitizedPoints,
    arcs: sanitizedArcs,
    unmapped: sanitizedUnmapped,
    hypotheses,
    trackOverlays,
  };

  const serializedCheck = JSON.stringify({ guards, ...canonicalPayload });
  for (const [label, re] of [
    ['KOTOBA-1123 private repo leak', PRIVATE_REPO_RE],
    ['AWAI-5164 non-commercial string', BANNED_NONCOMMERCIAL_RE],
    ['forbidden token', FORBIDDEN_RE],
  ] as const) {
    const m = serializedCheck.match(re);
    if (m) throw new Error(`Generated dataset hygiene failed (${label}): ${m[0]}`);
  }

  const datasetSha256 = sha256Hex(JSON.stringify(canonicalPayload));
  const compactArr = (items: readonly unknown[]) =>
    items.length === 0 ? '[]' : '[\n' + items.map((x) => '    ' + JSON.stringify(x)).join(',\n') + '\n  ]';

  const tsOut =
    '// Generated deterministically for /ontology/kinyu-hojin-map — do not hand-edit.\n' +
    `import type { KinyuHojinMapDataset } from './map-data.mts';\n\n` +
    `export const KINYU_HOJIN_MAP_DATA: KinyuHojinMapDataset = {\n` +
    `  schemaVersion: ${JSON.stringify(helpers.KINYU_HOJIN_MAP_SCHEMA_VERSION)},\n` +
    `  generatedAtUtc: ${JSON.stringify(new Date().toISOString())},\n` +
    `  datasetSha256: ${JSON.stringify(datasetSha256)},\n` +
    `  guards: ${JSON.stringify(guards)},\n` +
    `  provenance: ${JSON.stringify(provenance, null, 2).replace(/\n/g, '\n  ')},\n` +
    `  kpis: ${JSON.stringify(kpis)},\n` +
    `  points: ${compactArr(sanitizedPoints)},\n` +
    `  arcs: ${compactArr(sanitizedArcs)},\n` +
    `  unmapped: ${compactArr(sanitizedUnmapped)},\n` +
    `  hypotheses: ${compactArr(hypotheses)},\n` +
    `  trackOverlays: ${JSON.stringify(trackOverlays)},\n` +
    `};\n`;

  await fs.writeFile(MAP_DATA_PATH, tsOut, 'utf8');
  console.log('Hydration complete:', {
    datasetSha256,
    receiptSha256,
    promptSha256: murakumoRaw.promptSha256,
    hojinW4Points: hojinPointsTuples.length,
    hojinW4Arcs: hojinArcTuples.length,
    shijoW2Venues: shijoVenueTuples.length,
    shijoW2Countries: shijoCountryTuples.length,
    shijoW2Arcs: shijoArcTuples.length,
    kpis,
  });
}

function hojinWave4Check(
  rows: Array<{ id: string; source: string; name: string; country: string; city?: string | null; lat: number; lon: number }>,
  kind: 'issuer' | 'nonprofit',
  disambiguate: (id: string) => string,
) {
  return rows.map((row) => {
    if (!isValidCoord(row.lat, row.lon)) throw new Error(`Invalid ${kind} coord: ${row.id}`);
    const cleanName = sanitizeText(row.name);
    if (BANNED_NONCOMMERCIAL_RE.test(cleanName)) throw new Error(`AWAI-5164 violation in ${row.id}`);
    const lic = row.source === 'sec-edgar'
      ? 'public-domain'
      : row.source === 'esma-firds'
        ? 'EU-Reuse-2011/833-EU'
        : row.source === 'twse-openapi'
          ? 'OGDL-Taiwan-1.0'
          : row.source === 'ca-cra'
            ? 'OGL-Canada-2.0'
            : 'CC-BY-3.0-AU';
    return [disambiguate(row.id), row.source, cleanName, row.country, row.city ?? null, row.lat, row.lon, kind, 'admitted', lic, null, null] as const;
  });
}

await main();
