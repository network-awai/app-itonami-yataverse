// AWAI-4755: Scale-gated lazy browser loader for self-hosted Yataverse /ipfs L0 multi-domain
// spatial projection shards (chikyu-kukan, kinyu-kessai, hojin-chishiki) with 2-pin SHA-256 verification.
// Zero node:* imports, zero external hosts, fail-closed integrity validation.
import type { CosmicScaleId } from '../../../ontology/cosmic-frame/cosmic-ephemeris.mts';
import {
  resolveSameOriginShardUrl,
  validateL0DomainShardsManifest,
  verifyL0DomainShardTwoPin,
  type L0DomainShardEntry,
  type L0DomainShardId,
  type L0DomainShardsManifest,
} from '../../../ontology/geo-domains/l0-domain-shards-manifest.mts';
import type { TemporalLayerId } from '../sql-worker/temporal-datasets.mts';

export type L0DomainFilterId =
  | 'all'
  | 'chikyu-kukan'
  | 'kinyu-kessai'
  | 'hojin-chishiki'
  | 'kokusai-cyber-sousa'
  | 'keishicho-sosa-twin';
export type L0DomainKey =
  | 'chikyu-kukan'
  | 'kinyu-kessai'
  | 'hojin-chishiki'
  | 'kokusai-cyber-sousa'
  | 'keishicho-sosa-twin';

export interface L0DomainShardEntity {
  readonly id: string;
  readonly shardId: L0DomainShardId;
  readonly domainKey: L0DomainKey;
  readonly domain: L0DomainShardEntry['domain'];
  readonly name: string;
  readonly entityType: string;
  readonly code: string;
  readonly region: string;
  readonly jurisdiction: string;
  readonly currency: string;
  readonly lat: number;
  readonly lon: number;
  readonly coordinatePrecision: string;
  readonly license: string;
  readonly sourceRef: string;
  readonly wikiHref: string;
}

export interface L0DomainShardLink {
  readonly id: string;
  readonly shardId: L0DomainShardId;
  readonly domainKey: L0DomainKey;
  readonly fromId: string;
  readonly toId: string;
  readonly fromLabel: string;
  readonly toLabel: string;
  readonly fromLat: number;
  readonly fromLon: number;
  readonly toLat: number;
  readonly toLon: number;
  readonly linkType: string;
  readonly currencyPair: string;
  readonly distanceKm: number | null;
}

export interface VerifiedL0DomainShard {
  readonly id: L0DomainShardId;
  readonly domainKey: L0DomainKey;
  readonly domain: L0DomainShardEntry['domain'];
  readonly cid: string;
  readonly url: string;
  readonly compressedBytes: number;
  readonly compressedSha256: string;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly license: string;
  readonly verified: true;
  readonly entities: readonly L0DomainShardEntity[];
  readonly links: readonly L0DomainShardLink[];
}

export interface LoadedL0DomainShardsResult {
  readonly fetched: boolean;
  readonly manifestUrl: string | null;
  readonly fetchedShardUrls: readonly string[];
  readonly verifiedShardIds: readonly L0DomainShardId[];
  readonly allTwoPinVerified: boolean;
  readonly shards: readonly VerifiedL0DomainShard[];
  readonly entities: readonly L0DomainShardEntity[];
  readonly links: readonly L0DomainShardLink[];
  readonly entityCount: number;
  readonly linkCount: number;
}

export interface LoadL0DomainShardsOptions {
  readonly scale: CosmicScaleId;
  readonly temporalLayer: TemporalLayerId;
  readonly domainFilter?: L0DomainFilterId;
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
  readonly decompressGzip?: (bytes: Uint8Array) => Promise<Uint8Array>;
  readonly sha256Hex?: (bytes: Uint8Array) => Promise<string>;
}

const shardCache = new Map<string, VerifiedL0DomainShard>();
let manifestCache: { key: string; manifest: L0DomainShardsManifest } | null = null;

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

function resolveSameOriginManifestUrl(baseUrl = ''): string {
  const path = '/ontology/v1/geo/domain-shards-manifest';
  const trimmed = baseUrl.trim();
  if (!trimmed) return path;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('l0-shards-manifest-url-rejected: invalid baseUrl');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('l0-shards-manifest-url-rejected: baseUrl must use https');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('l0-shards-manifest-url-rejected: baseUrl must not include credentials, query, or hash');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error('l0-shards-manifest-url-rejected: private or loopback baseUrl forbidden');
  }
  if (host !== 'yataverse.com' && !host.endsWith('.yataverse.com')) {
    throw new Error('l0-shards-manifest-url-rejected: external host forbidden (' + host + ')');
  }
  return parsed.origin + path;
}

async function defaultDecompressGzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('l0-shard-decompress-unsupported: DecompressionStream gzip unavailable');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

async function defaultSha256Hex(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('l0-shard-sha256-unsupported: crypto.subtle unavailable');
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

export function clearL0DomainShardsLoaderCache(): void {
  shardCache.clear();
  manifestCache = null;
}

function domainKeyForShard(domain: L0DomainShardEntry['domain']): L0DomainKey {
  if (domain === 'kinyu-kessai') return 'kinyu-kessai';
  if (domain === 'corporate') return 'hojin-chishiki';
  if (domain === 'kokusai-cyber-sousa') return 'kokusai-cyber-sousa';
  if (domain === 'keishicho-sosa-twin') return 'keishicho-sosa-twin';
  return 'chikyu-kukan';
}

function wikiDomainForShard(domain: L0DomainShardEntry['domain']): string {
  if (domain === 'kinyu-kessai') return 'kinyu-kessai';
  if (domain === 'corporate') return 'corporate';
  if (domain === 'kokusai-cyber-sousa') return 'kokusai-cyber-sousa';
  if (domain === 'keishicho-sosa-twin') return 'keishicho-sosa-twin';
  return 'geospatial';
}

function asFinite(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function asStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' && v.trim() ? v.trim() : fallback;
}

function normalizeShardPayload(
  entry: L0DomainShardEntry,
  rawJson: unknown,
): { entities: L0DomainShardEntity[]; links: L0DomainShardLink[] } {
  if (!rawJson || typeof rawJson !== 'object') {
    throw new Error('l0-shard-json-invalid: expected object for ' + entry.id);
  }
  const rec = rawJson as Record<string, unknown>;
  const rawEntities = Array.isArray(rec.entities) ? rec.entities : [];
  const rawLinks = Array.isArray(rec.links) ? rec.links : [];
  const domainKey = domainKeyForShard(entry.domain);
  const wikiDomain = wikiDomainForShard(entry.domain);

  const entities: L0DomainShardEntity[] = [];
  const byId = new Map<string, L0DomainShardEntity>();

  for (const item of rawEntities) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Record<string, unknown>;
    const id = asStr(e.id);
    const lat = asFinite(e.lat);
    const lon = asFinite(e.lon);
    if (!id || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const name = asStr(e.name, id);
    const entity: L0DomainShardEntity = {
      id,
      shardId: entry.id,
      domainKey,
      domain: entry.domain,
      name,
      entityType: asStr(e.entityType, 'entity'),
      code: asStr(e.code, asStr(e.icao, '')),
      region: asStr(e.region, 'GLOBAL'),
      jurisdiction: asStr(e.jurisdiction, asStr(e.countryIso3, asStr(e.iso, ''))),
      currency: asStr(e.currency, ''),
      lat,
      lon,
      coordinatePrecision: asStr(e.coordinatePrecision, asStr(e.coordPrecision, 'catalog-point')),
      license: asStr(e.license, entry.license),
      sourceRef: asStr(e.sourceRef, entry.sourceProvenance),
      wikiHref: entry.domain === 'keishicho-sosa-twin'
        ? '/ontology/keishicho'
        : entry.domain === 'kokusai-cyber-sousa'
          ? '/objects/kokusai-cyber-sousa/KuniCoverage/kunicoverage-root'
          : '/wiki?domain=' + encodeURIComponent(wikiDomain) + '&q=' + encodeURIComponent(name),
    };
    entities.push(entity);
    byId.set(id, entity);
  }

  const links: L0DomainShardLink[] = [];
  for (const item of rawLinks) {
    if (!item || typeof item !== 'object') continue;
    const l = item as Record<string, unknown>;
    const id = asStr(l.id);
    const fromId = asStr(l.fromId);
    const toId = asStr(l.toId);
    const fromEnt = byId.get(fromId);
    const toEnt = byId.get(toId);
    const fromLat = asFinite(l.fromLat) ?? fromEnt?.lat ?? null;
    const fromLon = asFinite(l.fromLon) ?? fromEnt?.lon ?? null;
    const toLat = asFinite(l.toLat) ?? toEnt?.lat ?? null;
    const toLon = asFinite(l.toLon) ?? toEnt?.lon ?? null;
    if (!id || fromLat === null || fromLon === null || toLat === null || toLon === null) continue;
    links.push({
      id,
      shardId: entry.id,
      domainKey,
      fromId,
      toId,
      fromLabel: asStr(l.fromLabel, fromEnt?.name ?? fromId),
      toLabel: asStr(l.toLabel, toEnt?.name ?? toId),
      fromLat,
      fromLon,
      toLat,
      toLon,
      linkType: asStr(l.linkType, asStr(l.corridorType, 'corridor')),
      currencyPair: asStr(l.currencyPair, ''),
      distanceKm: asFinite(l.distanceKm),
    });
  }

  return { entities, links };
}

function matchFilter(entry: L0DomainShardEntry, filter: L0DomainFilterId): boolean {
  if (filter === 'all') return true;
  if (filter === 'chikyu-kukan') return entry.domain === 'geospatial';
  if (filter === 'kinyu-kessai') return entry.domain === 'kinyu-kessai';
  if (filter === 'hojin-chishiki') return entry.domain === 'corporate';
  if (filter === 'kokusai-cyber-sousa') return entry.domain === 'kokusai-cyber-sousa';
  if (filter === 'keishicho-sosa-twin') return entry.domain === 'keishicho-sosa-twin';
  return true;
}

export async function loadL0DomainShards(
  opts: LoadL0DomainShardsOptions,
): Promise<LoadedL0DomainShardsResult> {
  const { scale, temporalLayer, domainFilter = 'all', baseUrl = '' } = opts;

  // Strict scale-gated lazy LOD: ZERO fetches unless activeScale === 'earth' && temporalLayer === 'domains'.
  if (scale !== 'earth' || temporalLayer !== 'domains') {
    return {
      fetched: false,
      manifestUrl: null,
      fetchedShardUrls: [],
      verifiedShardIds: [],
      allTwoPinVerified: false,
      shards: [],
      entities: [],
      links: [],
      entityCount: 0,
      linkCount: 0,
    };
  }

  const useCache = !opts.fetchImpl && !opts.decompressGzip && !opts.sha256Hex;
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const decompressGzip = opts.decompressGzip ?? defaultDecompressGzip;
  const sha256Hex = opts.sha256Hex ?? defaultSha256Hex;

  const manifestUrl = resolveSameOriginManifestUrl(baseUrl);
  let manifest: L0DomainShardsManifest;
  if (useCache && manifestCache && manifestCache.key === manifestUrl) {
    manifest = manifestCache.manifest;
  } else {
    const mRes = await fetchImpl(manifestUrl, {
      method: 'GET',
      credentials: 'omit',
      headers: { accept: 'application/json' },
    });
    if (!mRes.ok) {
      throw new Error('l0-shards-manifest-fetch-failed: status=' + mRes.status);
    }
    const rawManifest = await mRes.json() as unknown;
    manifest = validateL0DomainShardsManifest(rawManifest);
    if (useCache) {
      manifestCache = { key: manifestUrl, manifest };
    }
  }

  const selectedEntries = manifest.shards.filter((s) => matchFilter(s, domainFilter));
  const fetchedShardUrls: string[] = [];
  const verifiedShards: VerifiedL0DomainShard[] = [];

  for (const entry of selectedEntries) {
    const shardUrl = resolveSameOriginShardUrl(entry.url, baseUrl);
    const cacheKey = shardUrl + '|' + entry.cid;

    if (useCache && shardCache.has(cacheKey)) {
      const cached = shardCache.get(cacheKey)!;
      verifiedShards.push(cached);
      fetchedShardUrls.push(shardUrl);
      continue;
    }

    const res = await fetchImpl(shardUrl, { credentials: 'omit' });
    if (!res.ok) {
      throw new Error('l0-shard-fetch-failed: ' + entry.id + ' status=' + res.status);
    }
    fetchedShardUrls.push(shardUrl);

    const gzBytes = new Uint8Array(await res.arrayBuffer());
    const actualCompSha = await sha256Hex(gzBytes);
    if (gzBytes.byteLength !== entry.compressedBytes) {
      throw new Error(
        'l0-shard-compressed-length-mismatch: expected ' + entry.compressedBytes + ', got ' + gzBytes.byteLength,
      );
    }
    if (actualCompSha.toLowerCase() !== entry.compressedSha256) {
      throw new Error(
        'l0-shard-compressed-sha256-mismatch: expected ' + entry.compressedSha256 + ', got ' + actualCompSha,
      );
    }
    const rawBytes = await decompressGzip(gzBytes);
    const actualRawSha = await sha256Hex(rawBytes);
    verifyL0DomainShardTwoPin(gzBytes, rawBytes, entry, actualCompSha, actualRawSha);

    const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as unknown;
    const normalized = normalizeShardPayload(entry, parsed);

    const verifiedShard: VerifiedL0DomainShard = {
      id: entry.id,
      domainKey: domainKeyForShard(entry.domain),
      domain: entry.domain,
      cid: entry.cid,
      url: entry.url,
      compressedBytes: gzBytes.byteLength,
      compressedSha256: actualCompSha,
      rawBytes: rawBytes.byteLength,
      rawSha256: actualRawSha,
      license: entry.license,
      verified: true,
      entities: normalized.entities,
      links: normalized.links,
    };
    if (useCache) {
      shardCache.set(cacheKey, verifiedShard);
    }
    verifiedShards.push(verifiedShard);
  }

  const entities = verifiedShards.flatMap((s) => s.entities);
  const links = verifiedShards.flatMap((s) => s.links);

  return {
    fetched: true,
    manifestUrl,
    fetchedShardUrls,
    verifiedShardIds: verifiedShards.map((s) => s.id),
    allTwoPinVerified: verifiedShards.length > 0 && verifiedShards.every((s) => s.verified),
    shards: verifiedShards,
    entities,
    links,
    entityCount: entities.length,
    linkCount: links.length,
  };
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

function normalizeDomainToken(raw: string | null | undefined): L0DomainFilterId | null {
  if (typeof raw !== 'string') return null;
  const tok = raw.trim().toLowerCase();
  if (tok === 'all') return 'all';
  if (tok === 'chikyu-kukan' || tok === 'geospatial' || tok === 'geo') return 'chikyu-kukan';
  if (tok === 'kinyu-kessai' || tok === 'financial-corridors' || tok === 'kinyu') return 'kinyu-kessai';
  if (tok === 'hojin-chishiki' || tok === 'corporate' || tok === 'hojin') return 'hojin-chishiki';
  if (tok === 'kokusai-cyber-sousa' || tok === 'cyber-mla' || tok === 'kokusai') return 'kokusai-cyber-sousa';
  if (tok === 'keishicho-sosa-twin' || tok === 'keishicho' || tok === 'mpd-twin') return 'keishicho-sosa-twin';
  return null;
}

export function parseDomainFilterParam(searchOrUrl = '', hash = ''): L0DomainFilterId {
  const fromSearch = normalizeDomainToken(new URLSearchParams(extractQueryString(searchOrUrl)).get('domain'));
  if (fromSearch) return fromSearch;
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const fromHash = normalizeDomainToken(new URLSearchParams(hash.slice(qIdx + 1)).get('domain'));
      if (fromHash) return fromHash;
    }
  }
  return 'all';
}
