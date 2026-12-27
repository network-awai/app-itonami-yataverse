// AWAI-4717: Self-hosted Yataverse Earth-Map basemap manifest (pure module, zero node:* imports).
// All basemap geometry is served exclusively from Yataverse immutable /ipfs/<cid> blocks
// with two-pin integrity verification (CIDv1 raw sha2-256 of gzip bytes + uncompressed length & SHA-256).
// Zero external map APIs or third-party tile servers are permitted at runtime.

export const YATAVERSE_BASEMAP_MANIFEST_SCHEMA = 'yataverse.geo.basemap-manifest/v1' as const;

export type BasemapLayerId = 'ne_50m_admin_0_countries' | 'ne_10m_roads';

export interface BasemapLayerEntry {
  readonly id: BasemapLayerId;
  readonly label: string;
  readonly scale: string;
  readonly cid: string;
  readonly yataversePath: string;
  readonly encoding: 'gzip';
  readonly mediaType: 'application/geo+json';
  readonly gzipBytes: number;
  readonly upstream: string;
  readonly upstreamSha256: string;
  readonly upstreamBytes: number;
  readonly license: string;
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly defaultVisible: boolean;
  readonly updatePolicy: 'on-demand-pinned';
}

export interface YataverseBasemapManifest {
  readonly schema: typeof YATAVERSE_BASEMAP_MANIFEST_SCHEMA;
  readonly version: string;
  readonly observedAt: string;
  readonly storagePlane: 'yataverse-ipfs-b2';
  readonly externalTileHostsAllowed: readonly [];
  readonly runtimeExternalRequestsAllowed: false;
  readonly updatePolicy: 'on-demand-pinned';
  readonly layers: readonly BasemapLayerEntry[];
}

const RAW_CID_RE = /^bafkrei[a-z2-7]{52}$/;
const IPFS_PATH_RE = /^\/ipfs\/bafkrei[a-z2-7]{52}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export const YATAVERSE_BASEMAP_MANIFEST: YataverseBasemapManifest = Object.freeze({
  schema: YATAVERSE_BASEMAP_MANIFEST_SCHEMA,
  version: '2026-12-27.1',
  observedAt: '2026-12-27T14:00:00.000Z',
  storagePlane: 'yataverse-ipfs-b2',
  externalTileHostsAllowed: Object.freeze([] as const),
  runtimeExternalRequestsAllowed: false,
  updatePolicy: 'on-demand-pinned',
  layers: Object.freeze([
    Object.freeze({
      id: 'ne_50m_admin_0_countries',
      label: 'Natural Earth 1:50m Admin 0 Countries',
      scale: '1:50m',
      cid: 'bafkreieif7bmrdeglutkvsqaycc7cjlss2ueyx2fjd6f3srzd47el336tq',
      yataversePath: '/ipfs/bafkreieif7bmrdeglutkvsqaycc7cjlss2ueyx2fjd6f3srzd47el336tq',
      encoding: 'gzip',
      mediaType: 'application/geo+json',
      gzipBytes: 1022494,
      upstream: 'nvkelso/natural-earth-vector@ca96624a56bd078437bca8184e78163e5039ad19 geojson/ne_50m_admin_0_countries.geojson',
      upstreamSha256: '3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb',
      upstreamBytes: 3083490,
      license: 'Public domain',
      minZoom: 0,
      maxZoom: 20,
      defaultVisible: true,
      updatePolicy: 'on-demand-pinned',
    }),
    Object.freeze({
      id: 'ne_10m_roads',
      label: 'Natural Earth 1:10m Roads (on-demand)',
      scale: '1:10m',
      cid: 'bafkreif42rfyf2kyupx6crew5btgays52kyx7xx4nslioz2tnero4s63za',
      yataversePath: '/ipfs/bafkreif42rfyf2kyupx6crew5btgays52kyx7xx4nslioz2tnero4s63za',
      encoding: 'gzip',
      mediaType: 'application/geo+json',
      gzipBytes: 6785581,
      upstream: 'nvkelso/natural-earth-vector@ca96624a56bd078437bca8184e78163e5039ad19 geojson/ne_10m_roads.geojson',
      upstreamSha256: '66a0c7b438e92fd124822cc5921cfa11042f48c294ade5e0f03f2c6640fd0248',
      upstreamBytes: 50474096,
      license: 'Public domain',
      minZoom: 5,
      maxZoom: 20,
      defaultVisible: false,
      updatePolicy: 'on-demand-pinned',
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

export function validateBasemapManifest(manifest: unknown): YataverseBasemapManifest {
  if (!isRecord(manifest)) throw new Error('basemap-manifest-invalid: expected object');
  if (manifest.schema !== YATAVERSE_BASEMAP_MANIFEST_SCHEMA) {
    throw new Error('basemap-manifest-invalid: unexpected schema ' + String(manifest.schema));
  }
  if (!Array.isArray(manifest.externalTileHostsAllowed) || manifest.externalTileHostsAllowed.length !== 0) {
    throw new Error('basemap-manifest-invalid: externalTileHostsAllowed must be empty');
  }
  if (manifest.runtimeExternalRequestsAllowed !== false) {
    throw new Error('basemap-manifest-invalid: runtimeExternalRequestsAllowed must be false');
  }
  if (manifest.updatePolicy !== 'on-demand-pinned') {
    throw new Error('basemap-manifest-invalid: updatePolicy must be on-demand-pinned');
  }
  if (!Array.isArray(manifest.layers) || manifest.layers.length === 0) {
    throw new Error('basemap-manifest-invalid: layers must be a non-empty array');
  }
  const seen = new Set<string>();
  for (const layer of manifest.layers) {
    if (!isRecord(layer)) throw new Error('basemap-manifest-invalid: layer must be an object');
    const id = layer.id;
    if (typeof id !== 'string' || !/^[a-z0-9_]+$/.test(id)) {
      throw new Error('basemap-manifest-invalid: invalid layer id ' + String(id));
    }
    if (seen.has(id)) throw new Error('basemap-manifest-invalid: duplicate layer id ' + id);
    seen.add(id);

    const cid = layer.cid;
    if (typeof cid !== 'string' || !RAW_CID_RE.test(cid)) {
      throw new Error('basemap-manifest-invalid: invalid raw CIDv1 for ' + id);
    }

    const yataversePath = layer.yataversePath;
    if (
      typeof yataversePath !== 'string'
      || /https?:/i.test(yataversePath)
      || yataversePath.includes('//')
      || yataversePath.includes('..')
      || yataversePath.includes('?')
      || yataversePath.includes('#')
      || yataversePath !== '/ipfs/' + cid
    ) {
      throw new Error('basemap-manifest-invalid: yataversePath must equal /ipfs/<cid> for ' + id);
    }

    if (layer.encoding !== 'gzip') {
      throw new Error('basemap-manifest-invalid: encoding must be gzip for ' + id);
    }
    if (layer.updatePolicy !== 'on-demand-pinned') {
      throw new Error('basemap-manifest-invalid: layer updatePolicy must be on-demand-pinned for ' + id);
    }
    if (!isPositiveSafeInt(layer.gzipBytes) || !isPositiveSafeInt(layer.upstreamBytes)) {
      throw new Error('basemap-manifest-invalid: gzipBytes and upstreamBytes must be positive integers for ' + id);
    }
    if (typeof layer.upstreamSha256 !== 'string' || !SHA256_HEX_RE.test(layer.upstreamSha256)) {
      throw new Error('basemap-manifest-invalid: upstreamSha256 must be 64 lowercase hex chars for ' + id);
    }
    if (typeof layer.license !== 'string' || layer.license.trim().length === 0) {
      throw new Error('basemap-manifest-invalid: license is required for ' + id);
    }
  }
  return manifest as unknown as YataverseBasemapManifest;
}

export function resolveSameOriginBasemapUrl(yataversePath: string, baseUrl = ''): string {
  if (typeof yataversePath !== 'string' || !IPFS_PATH_RE.test(yataversePath)) {
    throw new Error('basemap-url-rejected: path must match /ipfs/bafkrei...');
  }
  const trimmedBase = baseUrl.trim();
  if (!trimmedBase) return yataversePath;

  let parsed: URL;
  try {
    parsed = new URL(trimmedBase);
  } catch {
    throw new Error('basemap-url-rejected: invalid baseUrl');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('basemap-url-rejected: baseUrl must use https');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('basemap-url-rejected: baseUrl must not include credentials, query, or hash');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error('basemap-url-rejected: private or loopback baseUrl forbidden');
  }
  if (host !== 'yataverse.com' && !host.endsWith('.yataverse.com')) {
    throw new Error('basemap-url-rejected: external basemap host forbidden (' + host + ')');
  }
  return parsed.origin + yataversePath;
}

export function verifyTwoPinUncompressedBytes(
  rawBytes: Uint8Array,
  expected: { readonly upstreamBytes: number; readonly upstreamSha256: string },
  actualSha256Hex: string,
): { readonly ok: true } {
  if (rawBytes.byteLength !== expected.upstreamBytes) {
    throw new Error(
      'basemap-two-pin-bytes-mismatch: expected ' + expected.upstreamBytes + ', got ' + rawBytes.byteLength,
    );
  }
  if (!SHA256_HEX_RE.test(expected.upstreamSha256)) {
    throw new Error('basemap-two-pin-expected-sha-invalid');
  }
  if (actualSha256Hex.toLowerCase() !== expected.upstreamSha256) {
    throw new Error(
      'basemap-two-pin-sha256-mismatch: expected ' + expected.upstreamSha256 + ', got ' + actualSha256Hex,
    );
  }
  return { ok: true };
}

export function getBasemapLayer(id: string): BasemapLayerEntry | undefined {
  return YATAVERSE_BASEMAP_MANIFEST.layers.find((layer) => layer.id === id);
}

validateBasemapManifest(YATAVERSE_BASEMAP_MANIFEST);
