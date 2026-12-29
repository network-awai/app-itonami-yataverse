// AWAI-4754: Pure self-hosted Yataverse /ipfs L0 multi-domain spatial projection shard manifest
// (chikyu-kukan, kinyu-kessai, hojin-chishiki).
// Zero node:* imports, zero external hosts allowed, fail-closed 2-pin verification.
// Node 22/24/26 strip-types compatible (no enum, no namespace, no parameter properties).

export const L0_DOMAIN_SHARDS_MANIFEST_SCHEMA = 'yataverse.l0-domain-shards-manifest.v1' as const;

export type L0DomainShardId =
  | 'l0-chikyu-kukan-geo'
  | 'l0-kinyu-kessai-corridors'
  | 'l0-hojin-chishiki-entities'
  | 'l0-kokusai-cyber-sousa-jurisdictions'
  | 'l0-keishicho-sosa-twin-anchors';

export interface L0DomainShardEntry {
  readonly id: L0DomainShardId;
  readonly domain: 'geospatial' | 'kinyu-kessai' | 'corporate' | 'kokusai-cyber-sousa' | 'keishicho-sosa-twin';
  readonly aliases: readonly string[];
  readonly cid: string;
  readonly url: string;
  readonly encoding: 'gzip';
  readonly mediaType: 'application/json';
  readonly compressedBytes: number;
  readonly compressedSha256: string;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly entityCount: number;
  readonly linkCount: number;
  readonly provenanceKind: 'catalog-snapshot';
  readonly license: string;
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly sourceProvenance: string;
  readonly receiptCid: string;
}

export interface L0DomainShardsManifest {
  readonly schemaVersion: typeof L0_DOMAIN_SHARDS_MANIFEST_SCHEMA;
  readonly version: string;
  readonly observedAt: string;
  readonly storagePlane: 'yataverse-ipfs-b2';
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly piiExcluded: true;
  readonly externalHostsAllowed: readonly [];
  readonly runtimeExternalRequestsAllowed: false;
  readonly shards: readonly L0DomainShardEntry[];
}

const RAW_CID_RE = /^bafkrei[a-z2-7]{52}$/;
const IPFS_PATH_RE = /^\/ipfs\/bafkrei[a-z2-7]{52}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const VALID_DOMAINS = new Set(['geospatial', 'kinyu-kessai', 'corporate', 'kokusai-cyber-sousa', 'keishicho-sosa-twin']);
const MAX_SHARD_GZIP_BYTES = 30 * 1024;

export const L0_DOMAIN_SHARDS_MANIFEST: L0DomainShardsManifest = Object.freeze({
  schemaVersion: L0_DOMAIN_SHARDS_MANIFEST_SCHEMA,
  version: '2026-12-29.1',
  observedAt: '2026-12-29T06:19:20.000Z',
  storagePlane: 'yataverse-ipfs-b2',
  payloadRetentionMode: 'commercial-ok-body',
  r2Used: false,
  b2BackedOnly: true,
  piiExcluded: true,
  externalHostsAllowed: Object.freeze([] as const),
  runtimeExternalRequestsAllowed: false,
  shards: Object.freeze([
    Object.freeze({
      id: 'l0-chikyu-kukan-geo',
      domain: 'geospatial',
      aliases: Object.freeze(['geospatial', 'chikyu-kukan'] as const),
      cid: 'bafkreifv4dqwdtlulsokejps6fpabnhxnyvcn4a3zidy4fw3biefraabae',
      url: '/ipfs/bafkreifv4dqwdtlulsokejps6fpabnhxnyvcn4a3zidy4fw3biefraabae',
      encoding: 'gzip',
      mediaType: 'application/json',
      compressedBytes: 4809,
      compressedSha256: 'b5e0e161cd745c9ca225f2f15e00b4f76e2a26f01bca078e16db0a0858800101',
      rawBytes: 28097,
      rawSha256: 'e827903099a6a2b6489e0c1c3f7bec1c8661615f6140282650b44d0cebb5c258',
      entityCount: 60,
      linkCount: 40,
      provenanceKind: 'catalog-snapshot',
      license: 'Public Domain / Open Reference (koku-sekai)',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      sourceProvenance: 'network-awai/app-itonami-yataverse ontology/koku-sekai/kuko.json + verified maritime chokepoints/ports/observatories',
      receiptCid: 'bafyreidkf2h45cmx2qc2lcmy4rqx2uqixjr7agky6dadn6b57vpu5zw76q',
    }),
    Object.freeze({
      id: 'l0-kinyu-kessai-corridors',
      domain: 'kinyu-kessai',
      aliases: Object.freeze(['kinyu-kessai', 'financial-corridors'] as const),
      cid: 'bafkreiekrhsj2ie3bjiqowqyqvnwxvucwkindzyhz3n7xqoa2ykv7xp5vy',
      url: '/ipfs/bafkreiekrhsj2ie3bjiqowqyqvnwxvucwkindzyhz3n7xqoa2ykv7xp5vy',
      encoding: 'gzip',
      mediaType: 'application/json',
      compressedBytes: 4286,
      compressedSha256: '8a89e49d209b0a51075a18855b6bd682b290d1e707cedbfbc1c0d6155fddfdae',
      rawBytes: 29759,
      rawSha256: '7deb5afd1d303979ecb3203c3105fa76d0c3baca05fc8234cae3284aab73dbcf',
      entityCount: 36,
      linkCount: 36,
      provenanceKind: 'catalog-snapshot',
      license: 'Public Official Metadata (CC0 / Public Domain / OGL / PD)',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      sourceProvenance: 'network-awai/app-itonami-yataverse web/src/kinyu-hojin-map/map-data.generated.mts (observed-primary non-sanctioned subset)',
      receiptCid: 'bafyreie3stei25mh66thxpi7w3ocsjxpwqwo2jea5nl4kmyz3orqyb2gai',
    }),
    Object.freeze({
      id: 'l0-hojin-chishiki-entities',
      domain: 'corporate',
      aliases: Object.freeze(['corporate', 'hojin-chishiki'] as const),
      cid: 'bafkreiajg33clukyqcjvrmncw5wmvrcarptbnwi53xehyatfzx7zyk6zeq',
      url: '/ipfs/bafkreiajg33clukyqcjvrmncw5wmvrcarptbnwi53xehyatfzx7zyk6zeq',
      encoding: 'gzip',
      mediaType: 'application/json',
      compressedBytes: 4067,
      compressedSha256: '0936f625d158809358b1a2b76ccac4408be616d91dddc87c0265cdff9c2bd924',
      rawBytes: 34760,
      rawSha256: '8a80b60ee806361b69b4d66da18bffcaaab7c47669b67e3bfcf1b78aa850dd4d',
      entityCount: 60,
      linkCount: 42,
      provenanceKind: 'catalog-snapshot',
      license: 'Public Official Registries (PD / CC0 / OGL / CC-BY)',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      sourceProvenance: 'network-awai/app-itonami-yataverse web/src/kinyu-hojin-map/map-data.generated.mts (hojin-chishiki observed-primary subset)',
      receiptCid: 'bafyreidyznzwmlwqfglfevbaqvjwbjkcvz52dtdfk62ehdeus3nh5qqm64',
    }),
    Object.freeze({
      id: 'l0-kokusai-cyber-sousa-jurisdictions',
      domain: 'kokusai-cyber-sousa',
      aliases: Object.freeze(['kokusai-cyber-sousa', 'cyber-mla'] as const),
      cid: 'bafkreifq3k5q52b3fp2eb2u3playxjaxeclhmavs6z3hak6vpnjqvze56u',
      url: '/ipfs/bafkreifq3k5q52b3fp2eb2u3playxjaxeclhmavs6z3hak6vpnjqvze56u',
      encoding: 'gzip',
      mediaType: 'application/json',
      compressedBytes: 3274,
      compressedSha256: 'b0dabb0ee83b2bf440ea9b7ac18ba41720967602b2f676702bd57b530ae49df5',
      rawBytes: 23777,
      rawSha256: '428b9dffb9d2b159eadce36552897a6658d052a20aef81de1d1ee16be5daf59e',
      entityCount: 30,
      linkCount: 20,
      provenanceKind: 'catalog-snapshot',
      license: 'Apache-2.0 (public institutional coverage metadata; approximate country centroids)',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      sourceProvenance: 'network-awai/network-awai-apex@8c6846ac ontology/domains/kokusai-cyber-sousa.kotoba (30 KuniCoverage centroids; zero street addresses)',
      receiptCid: 'bafyreifjt4tnnmh6dtgj2hzspi64pwgbovyz5virlwlilyys6cuda26ooy',
    }),
    Object.freeze({
      id: 'l0-keishicho-sosa-twin-anchors',
      domain: 'keishicho-sosa-twin',
      aliases: Object.freeze(['keishicho-sosa-twin', 'keishicho', 'mpd-twin'] as const),
      cid: 'bafkreidosi5pfyqn6t6hhd5dn2q2tq3peufxexkiq2oqhosqeysacrg2n4',
      url: '/ipfs/bafkreidosi5pfyqn6t6hhd5dn2q2tq3peufxexkiq2oqhosqeysacrg2n4',
      encoding: 'gzip',
      mediaType: 'application/json',
      compressedBytes: 2268,
      compressedSha256: '6e923af2e20df4fc738fa36ea1a9c36f250b725d48869d03ba5026240144da6f',
      rawBytes: 14485,
      rawSha256: 'd21ec311f63d8bb73379500f7ba3ba86eabdab7c06294cd15f8c2e963219c006',
      entityCount: 13,
      linkCount: 20,
      provenanceKind: 'catalog-snapshot',
      license: 'Apache-2.0 (official public institutional directory metadata; regional summary centroids)',
      commercialOk: true,
      licenseVerified: true,
      piiExcluded: true,
      r2Used: false,
      b2BackedOnly: true,
      sourceProvenance: 'network-awai/network-awai-apex@1c7e9d1e ontology/domains/keishicho-sosa-twin.kotoba (MPD HQ + 10 Homen + 2 prosecutors; 102 stations)',
      receiptCid: 'bafyreiet5fgv5psk5atsdm3heav7o4h7bjakehjazqspwbgacj256s7nhe',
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

export function validateL0DomainShardsManifest(manifest: unknown): L0DomainShardsManifest {
  if (!isRecord(manifest)) throw new Error('l0-shards-manifest-invalid: expected object');
  if (manifest.schemaVersion !== L0_DOMAIN_SHARDS_MANIFEST_SCHEMA) {
    throw new Error('l0-shards-manifest-invalid: unexpected schemaVersion ' + String(manifest.schemaVersion));
  }
  if (!Array.isArray(manifest.externalHostsAllowed) || manifest.externalHostsAllowed.length !== 0) {
    throw new Error('l0-shards-manifest-invalid: externalHostsAllowed must be empty');
  }
  if (manifest.runtimeExternalRequestsAllowed !== false) {
    throw new Error('l0-shards-manifest-invalid: runtimeExternalRequestsAllowed must be false');
  }
  if (manifest.r2Used !== false || manifest.b2BackedOnly !== true || manifest.piiExcluded !== true) {
    throw new Error('l0-shards-manifest-invalid: storage/privacy invariants violated');
  }
  if (manifest.payloadRetentionMode !== 'commercial-ok-body') {
    throw new Error('l0-shards-manifest-invalid: payloadRetentionMode must be commercial-ok-body');
  }
  if (!Array.isArray(manifest.shards) || manifest.shards.length === 0) {
    throw new Error('l0-shards-manifest-invalid: shards must be a non-empty array');
  }

  const seenIds = new Set<string>();
  const seenDomains = new Set<string>();
  for (const shard of manifest.shards) {
    if (!isRecord(shard)) throw new Error('l0-shards-manifest-invalid: shard entry must be an object');
    const id = shard.id;
    if (typeof id !== 'string' || !/^[a-z0-9-]+$/.test(id) || seenIds.has(id)) {
      throw new Error('l0-shards-manifest-invalid: invalid or duplicate shard id ' + String(id));
    }
    seenIds.add(id);

    const domain = shard.domain;
    if (typeof domain !== 'string' || !VALID_DOMAINS.has(domain) || seenDomains.has(domain)) {
      throw new Error('l0-shards-manifest-invalid: invalid or duplicate domain ' + String(domain));
    }
    seenDomains.add(domain);

    const cid = shard.cid;
    if (typeof cid !== 'string' || !RAW_CID_RE.test(cid)) {
      throw new Error('l0-shards-manifest-invalid: invalid raw CIDv1 for ' + id);
    }
    const url = shard.url;
    if (
      typeof url !== 'string'
      || /https?:/i.test(url)
      || url.includes('//')
      || url.includes('..')
      || url.includes('?')
      || url.includes('#')
      || url !== '/ipfs/' + cid
    ) {
      throw new Error('l0-shards-manifest-invalid: url must equal /ipfs/<cid> for ' + id);
    }
    if (shard.encoding !== 'gzip' || shard.mediaType !== 'application/json') {
      throw new Error('l0-shards-manifest-invalid: shard must be gzipped json for ' + id);
    }
    if (!isPositiveSafeInt(shard.compressedBytes) || shard.compressedBytes >= MAX_SHARD_GZIP_BYTES) {
      throw new Error('l0-shards-manifest-invalid: compressedBytes must be in (0, 30 KiB) for ' + id);
    }
    if (!isPositiveSafeInt(shard.rawBytes) || !isPositiveSafeInt(shard.entityCount) || !isPositiveSafeInt(shard.linkCount)) {
      throw new Error('l0-shards-manifest-invalid: rawBytes/entityCount/linkCount must be positive integers for ' + id);
    }
    if (typeof shard.compressedSha256 !== 'string' || !SHA256_HEX_RE.test(shard.compressedSha256)) {
      throw new Error('l0-shards-manifest-invalid: invalid compressedSha256 for ' + id);
    }
    if (typeof shard.rawSha256 !== 'string' || !SHA256_HEX_RE.test(shard.rawSha256)) {
      throw new Error('l0-shards-manifest-invalid: invalid rawSha256 for ' + id);
    }
    if (shard.commercialOk !== true || shard.licenseVerified !== true || shard.piiExcluded !== true) {
      throw new Error('l0-shards-manifest-invalid: license/privacy flags must be true for ' + id);
    }
    if (shard.r2Used !== false || shard.b2BackedOnly !== true) {
      throw new Error('l0-shards-manifest-invalid: storage flags invalid for ' + id);
    }
    if (shard.provenanceKind !== 'catalog-snapshot') {
      throw new Error('l0-shards-manifest-invalid: provenanceKind must be catalog-snapshot for ' + id);
    }
  }
  return manifest as unknown as L0DomainShardsManifest;
}

export function selectL0DomainShardsByDomain(
  manifest: L0DomainShardsManifest,
  domainInput: string,
): readonly L0DomainShardEntry[] | null {
  const token = domainInput.trim().toLowerCase();
  if (!/^[a-z0-9-]+$/.test(token)) return null;
  const matched = manifest.shards.filter(
    (s) => s.domain === token || s.id === token || s.aliases.includes(token),
  );
  return matched.length > 0 ? matched : null;
}

export function resolveSameOriginShardUrl(yataversePath: string, baseUrl = ''): string {
  if (typeof yataversePath !== 'string' || !IPFS_PATH_RE.test(yataversePath)) {
    throw new Error('l0-shard-url-rejected: path must match /ipfs/bafkrei...');
  }
  const trimmedBase = baseUrl.trim();
  if (!trimmedBase) return yataversePath;

  let parsed: URL;
  try {
    parsed = new URL(trimmedBase);
  } catch {
    throw new Error('l0-shard-url-rejected: invalid baseUrl');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('l0-shard-url-rejected: baseUrl must use https');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('l0-shard-url-rejected: baseUrl must not include credentials, query, or hash');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error('l0-shard-url-rejected: private or loopback baseUrl forbidden');
  }
  if (host !== 'yataverse.com' && !host.endsWith('.yataverse.com')) {
    throw new Error('l0-shard-url-rejected: external shard host forbidden (' + host + ')');
  }
  return parsed.origin + yataversePath;
}

export function verifyL0DomainShardTwoPin(
  compressedBytes: Uint8Array,
  rawBytes: Uint8Array,
  expected: Pick<L0DomainShardEntry, 'compressedBytes' | 'compressedSha256' | 'rawBytes' | 'rawSha256'>,
  actualCompressedSha256Hex: string,
  actualRawSha256Hex: string,
): { readonly ok: true } {
  if (compressedBytes.byteLength !== expected.compressedBytes) {
    throw new Error(
      'l0-shard-compressed-length-mismatch: expected ' + expected.compressedBytes + ', got ' + compressedBytes.byteLength,
    );
  }
  if (!SHA256_HEX_RE.test(expected.compressedSha256) || actualCompressedSha256Hex.toLowerCase() !== expected.compressedSha256) {
    throw new Error(
      'l0-shard-compressed-sha256-mismatch: expected ' + expected.compressedSha256 + ', got ' + actualCompressedSha256Hex,
    );
  }
  if (rawBytes.byteLength !== expected.rawBytes) {
    throw new Error(
      'l0-shard-raw-length-mismatch: expected ' + expected.rawBytes + ', got ' + rawBytes.byteLength,
    );
  }
  if (!SHA256_HEX_RE.test(expected.rawSha256) || actualRawSha256Hex.toLowerCase() !== expected.rawSha256) {
    throw new Error(
      'l0-shard-raw-sha256-mismatch: expected ' + expected.rawSha256 + ', got ' + actualRawSha256Hex,
    );
  }
  return { ok: true };
}

validateL0DomainShardsManifest(L0_DOMAIN_SHARDS_MANIFEST);
