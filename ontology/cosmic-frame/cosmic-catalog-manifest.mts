// AWAI-4751: Pure self-hosted Yataverse /ipfs astronomical catalog manifest
// (zero node:* imports, zero external catalog hosts allowed, fail-closed two-pin verification).
// Node 22/24/26 strip-types compatible (no enum, no namespace, no parameter properties).
import type { CosmicScaleId } from './cosmic-ephemeris.mts';

export const COSMIC_CATALOG_MANIFEST_SCHEMA = 'yataverse.cosmic-catalog-manifest.v1' as const;

export type CosmicCatalogId =
  | 'cosmic-l2-minor-bodies'
  | 'cosmic-l3-stars-messier'
  | 'cosmic-l4-galaxies-clusters';

export interface CosmicCatalogEntry {
  readonly id: CosmicCatalogId;
  readonly scale: 'solar-system' | 'milky-way' | 'cosmos';
  readonly level: 2 | 3 | 4;
  readonly cid: string;
  readonly url: string;
  readonly encoding: 'gzip';
  readonly mediaType: 'application/json';
  readonly compressedBytes: number;
  readonly compressedSha256: string;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly featureCount: number;
  readonly license: string;
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly sourceProvenance: string;
  readonly receiptCid: string;
}

export interface CosmicCatalogManifest {
  readonly schemaVersion: typeof COSMIC_CATALOG_MANIFEST_SCHEMA;
  readonly version: string;
  readonly observedAt: string;
  readonly storagePlane: 'yataverse-ipfs-b2';
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly r2Used: false;
  readonly piiExcluded: true;
  readonly externalCatalogHostsAllowed: readonly [];
  readonly runtimeExternalRequestsAllowed: false;
  readonly catalogs: readonly CosmicCatalogEntry[];
}

const RAW_CID_RE = /^bafkrei[a-z2-7]{52}$/;
const IPFS_PATH_RE = /^\/ipfs\/bafkrei[a-z2-7]{52}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const VALID_CATALOG_SCALES = new Set(['solar-system', 'milky-way', 'cosmos']);

export const COSMIC_CATALOG_MANIFEST: CosmicCatalogManifest = Object.freeze({
  schemaVersion: COSMIC_CATALOG_MANIFEST_SCHEMA,
  version: '2026-12-29.1',
  observedAt: '2026-12-29T00:07:43.000Z',
  storagePlane: 'yataverse-ipfs-b2',
  payloadRetentionMode: 'commercial-ok-body',
  r2Used: false,
  piiExcluded: true,
  externalCatalogHostsAllowed: Object.freeze([] as const),
  runtimeExternalRequestsAllowed: false,
  catalogs: Object.freeze([
    Object.freeze({
      id: 'cosmic-l2-minor-bodies',
      scale: 'solar-system',
      level: 2,
      cid: 'bafkreie4jmmh6eu7hcct2hz6ikl3aqcvffrhkj46qvjieupcxd27fxdm3i',
      url: '/ipfs/bafkreie4jmmh6eu7hcct2hz6ikl3aqcvffrhkj46qvjieupcxd27fxdm3i',
      encoding: 'gzip',
      mediaType: 'application/json',
      compressedBytes: 1615,
      compressedSha256: '9c4b187f129f38853d1f3e4297b04055296275279e85528251e2b8f5f2dc6cda',
      rawBytes: 6911,
      rawSha256: 'cba2e6f6f8581c4c4ff5fdb48e6ff073597e4023b20e76af0e18af2a2804acb4',
      featureCount: 19,
      license: 'Public Domain (US Government / IAU)',
      commercialOk: true,
      licenseVerified: true,
      sourceProvenance: 'NASA JPL Horizons / IAU Minor Planet Center J2000 elements',
      receiptCid: 'bafyreidblbom3n2z3hckgpuebc5ttrmagqgj2uneq66txkvsygqd6q2ztu',
    }),
    Object.freeze({
      id: 'cosmic-l3-stars-messier',
      scale: 'milky-way',
      level: 3,
      cid: 'bafkreifrzd3ik7p464tdhitzljhwkav7s4ki4siga5via23eulxofargom',
      url: '/ipfs/bafkreifrzd3ik7p464tdhitzljhwkav7s4ki4siga5via23eulxofargom',
      encoding: 'gzip',
      mediaType: 'application/json',
      compressedBytes: 11768,
      compressedSha256: 'b1c8f6857dfcf72633a2795a4f6502bf97148e4906076a806b64a2eee2822673',
      rawBytes: 65739,
      rawSha256: 'dcd00a73f22383b40839130746b508ea5ff101948beb8ec24f536eec24192dbd',
      featureCount: 204,
      license: 'Public Domain / CC0',
      commercialOk: true,
      licenseVerified: true,
      sourceProvenance: 'Yale BSC5 / Hipparcos J2000 + Charles Messier NGC-IC Revised Catalog',
      receiptCid: 'bafyreidmik5sjmvuufmki4p5w5l43no3amspyv5da6lbri3isgobcgngem',
    }),
    Object.freeze({
      id: 'cosmic-l4-galaxies-clusters',
      scale: 'cosmos',
      level: 4,
      cid: 'bafkreiel6wst3tjomep227sycjjmjwo5wh5w3rio5m3emqruo7fsqh4bha',
      url: '/ipfs/bafkreiel6wst3tjomep227sycjjmjwo5wh5w3rio5m3emqruo7fsqh4bha',
      encoding: 'gzip',
      mediaType: 'application/json',
      compressedBytes: 4797,
      compressedSha256: '8bf5a53dcd2e611fad7e581252c4d9ddb1fb6dc50eeb3646423477cb281f8138',
      rawBytes: 25807,
      rawSha256: 'd767bde884474ea56c9aa681033ca8cc7572ef0bc05a02662039e1ed98975798',
      featureCount: 69,
      license: 'Public Domain / CC0',
      commercialOk: true,
      licenseVerified: true,
      sourceProvenance: 'NASA/IPAC NED / Tully Cosmicflows / Messier Extragalactic',
      receiptCid: 'bafyreiaichuqo7valiucp3arbvxxoqfsc43hkl3pn6tn6o4ucumv2nxf3u',
    }),
  ] as const),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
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

export function validateCosmicCatalogManifest(manifest: unknown): CosmicCatalogManifest {
  if (!isRecord(manifest)) throw new Error('cosmic-catalog-manifest-invalid: expected object');
  if (manifest.schemaVersion !== COSMIC_CATALOG_MANIFEST_SCHEMA) {
    throw new Error('cosmic-catalog-manifest-invalid: unexpected schemaVersion ' + String(manifest.schemaVersion));
  }
  if (!Array.isArray(manifest.externalCatalogHostsAllowed) || manifest.externalCatalogHostsAllowed.length !== 0) {
    throw new Error('cosmic-catalog-manifest-invalid: externalCatalogHostsAllowed must be empty');
  }
  if (manifest.runtimeExternalRequestsAllowed !== false) {
    throw new Error('cosmic-catalog-manifest-invalid: runtimeExternalRequestsAllowed must be false');
  }
  if (manifest.r2Used !== false) {
    throw new Error('cosmic-catalog-manifest-invalid: r2Used must be false');
  }
  if (manifest.piiExcluded !== true) {
    throw new Error('cosmic-catalog-manifest-invalid: piiExcluded must be true');
  }
  if (manifest.storagePlane !== 'yataverse-ipfs-b2') {
    throw new Error('cosmic-catalog-manifest-invalid: storagePlane must be yataverse-ipfs-b2');
  }
  if (!Array.isArray(manifest.catalogs) || manifest.catalogs.length === 0) {
    throw new Error('cosmic-catalog-manifest-invalid: catalogs must be a non-empty array');
  }

  const seenIds = new Set<string>();
  const seenScales = new Set<string>();
  for (const entry of manifest.catalogs) {
    if (!isRecord(entry)) throw new Error('cosmic-catalog-manifest-invalid: catalog entry must be an object');
    const id = entry.id;
    if (typeof id !== 'string' || !/^[a-z0-9-]+$/.test(id)) {
      throw new Error('cosmic-catalog-manifest-invalid: invalid catalog id ' + String(id));
    }
    if (seenIds.has(id)) throw new Error('cosmic-catalog-manifest-invalid: duplicate catalog id ' + id);
    seenIds.add(id);

    const scale = entry.scale;
    if (typeof scale !== 'string' || !VALID_CATALOG_SCALES.has(scale)) {
      throw new Error('cosmic-catalog-manifest-invalid: invalid catalog scale ' + String(scale));
    }
    if (seenScales.has(scale)) throw new Error('cosmic-catalog-manifest-invalid: duplicate catalog scale ' + scale);
    seenScales.add(scale);

    const cid = entry.cid;
    if (typeof cid !== 'string' || !RAW_CID_RE.test(cid)) {
      throw new Error('cosmic-catalog-manifest-invalid: invalid raw CIDv1 for ' + id);
    }
    const url = entry.url;
    if (
      typeof url !== 'string'
      || /https?:/i.test(url)
      || url.includes('//')
      || url.includes('..')
      || url.includes('?')
      || url.includes('#')
      || url !== '/ipfs/' + cid
    ) {
      throw new Error('cosmic-catalog-manifest-invalid: url must equal /ipfs/<cid> for ' + id);
    }
    if (entry.encoding !== 'gzip') {
      throw new Error('cosmic-catalog-manifest-invalid: encoding must be gzip for ' + id);
    }
    if (entry.mediaType !== 'application/json') {
      throw new Error('cosmic-catalog-manifest-invalid: mediaType must be application/json for ' + id);
    }
    if (!isPositiveSafeInt(entry.compressedBytes) || !isPositiveSafeInt(entry.rawBytes) || !isPositiveSafeInt(entry.featureCount)) {
      throw new Error('cosmic-catalog-manifest-invalid: byte counts and featureCount must be positive integers for ' + id);
    }
    if (typeof entry.compressedSha256 !== 'string' || !SHA256_HEX_RE.test(entry.compressedSha256)) {
      throw new Error('cosmic-catalog-manifest-invalid: invalid compressedSha256 for ' + id);
    }
    if (typeof entry.rawSha256 !== 'string' || !SHA256_HEX_RE.test(entry.rawSha256)) {
      throw new Error('cosmic-catalog-manifest-invalid: invalid rawSha256 for ' + id);
    }
    if (entry.commercialOk !== true) {
      throw new Error('cosmic-catalog-manifest-invalid: commercialOk must be true for ' + id);
    }
    if (entry.licenseVerified !== true) {
      throw new Error('cosmic-catalog-manifest-invalid: licenseVerified must be true for ' + id);
    }
    if (typeof entry.license !== 'string' || entry.license.trim().length === 0) {
      throw new Error('cosmic-catalog-manifest-invalid: license required for ' + id);
    }
    if (typeof entry.sourceProvenance !== 'string' || entry.sourceProvenance.trim().length === 0) {
      throw new Error('cosmic-catalog-manifest-invalid: sourceProvenance required for ' + id);
    }
  }
  return manifest as unknown as CosmicCatalogManifest;
}

export function normalizeCatalogScaleToken(raw: string | null | undefined): CosmicScaleId | null {
  if (typeof raw !== 'string') return null;
  const tok = raw.trim().toLowerCase();
  if (tok === 'l0' || tok === 'earth') return 'earth';
  if (tok === 'l1' || tok === 'earth-moon' || tok === 'moon') return 'earth-moon';
  if (tok === 'l2' || tok === 'solar-system' || tok === 'solar') return 'solar-system';
  if (tok === 'l3' || tok === 'milky-way' || tok === 'galaxy') return 'milky-way';
  if (tok === 'l4' || tok === 'cosmos' || tok === 'local-group') return 'cosmos';
  return null;
}

export function selectCatalogsForActiveScale(
  manifest: CosmicCatalogManifest,
  scaleInput: string,
): readonly CosmicCatalogEntry[] {
  const scale = normalizeCatalogScaleToken(scaleInput);
  if (!scale || scale === 'earth' || scale === 'earth-moon') return [];
  return manifest.catalogs.filter((c) => c.scale === scale);
}

export function resolveSameOriginCatalogUrl(yataversePath: string, baseUrl = ''): string {
  if (typeof yataversePath !== 'string' || !IPFS_PATH_RE.test(yataversePath)) {
    throw new Error('cosmic-catalog-url-rejected: path must match /ipfs/bafkrei...');
  }
  const trimmedBase = baseUrl.trim();
  if (!trimmedBase) return yataversePath;

  let parsed: URL;
  try {
    parsed = new URL(trimmedBase);
  } catch {
    throw new Error('cosmic-catalog-url-rejected: invalid baseUrl');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('cosmic-catalog-url-rejected: baseUrl must use https');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('cosmic-catalog-url-rejected: baseUrl must not include credentials, query, or hash');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error('cosmic-catalog-url-rejected: private or loopback baseUrl forbidden');
  }
  if (host !== 'yataverse.com' && !host.endsWith('.yataverse.com')) {
    throw new Error('cosmic-catalog-url-rejected: external catalog host forbidden (' + host + ')');
  }
  return parsed.origin + yataversePath;
}

export function verifyCosmicCatalogTwoPin(
  compressedBytes: Uint8Array,
  rawBytes: Uint8Array,
  expected: Pick<CosmicCatalogEntry, 'compressedBytes' | 'compressedSha256' | 'rawBytes' | 'rawSha256'>,
  actualCompressedSha256Hex: string,
  actualRawSha256Hex: string,
): { readonly ok: true } {
  if (compressedBytes.byteLength !== expected.compressedBytes) {
    throw new Error(
      'cosmic-catalog-compressed-length-mismatch: expected ' + expected.compressedBytes + ', got ' + compressedBytes.byteLength,
    );
  }
  if (!SHA256_HEX_RE.test(expected.compressedSha256) || actualCompressedSha256Hex.toLowerCase() !== expected.compressedSha256) {
    throw new Error(
      'cosmic-catalog-compressed-sha256-mismatch: expected ' + expected.compressedSha256 + ', got ' + actualCompressedSha256Hex,
    );
  }
  if (rawBytes.byteLength !== expected.rawBytes) {
    throw new Error(
      'cosmic-catalog-raw-length-mismatch: expected ' + expected.rawBytes + ', got ' + rawBytes.byteLength,
    );
  }
  if (!SHA256_HEX_RE.test(expected.rawSha256) || actualRawSha256Hex.toLowerCase() !== expected.rawSha256) {
    throw new Error(
      'cosmic-catalog-raw-sha256-mismatch: expected ' + expected.rawSha256 + ', got ' + actualRawSha256Hex,
    );
  }
  return { ok: true };
}

validateCosmicCatalogManifest(COSMIC_CATALOG_MANIFEST);
