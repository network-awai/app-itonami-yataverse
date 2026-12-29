// AWAI-4800: Pure Sub-Earth Tokyo Station / Marunouchi ontology contracts,
// Street View PII gate (aligned with Keshiki AWAI-4769), epistemic separation,
// scale-gated frustum LOD selector, 2-pin /ipfs verification, and 7-hop graph traversal.
// Zero node:* imports, zero DOM globals, Node 22/24/26 strip-types compatible.

export const SUB_EARTH_MANIFEST_SCHEMA = 'yataverse.sub-earth-tiles-manifest/v1' as const;
export const SUB_EARTH_OBJECT_GRAPH_SCHEMA = 'yataverse.sub-earth-object-graph/v1' as const;
export const MAX_SUB_EARTH_TILE_GZIP_BYTES = 30 * 1024;

export const TOKYO_STATION_CENTER = Object.freeze({
  lat: 35.681236,
  lon: 139.767125,
});

export const TOKYO_STATION_BBOX = Object.freeze([139.756, 35.674, 139.776, 35.689] as const);

export const SUB_EARTH_SCALES = Object.freeze(['L-1', 'L-2', 'L-3', 'L-4'] as const);
export type SubEarthScaleId = (typeof SUB_EARTH_SCALES)[number];

export const MACRO_SCALES = Object.freeze(['L0', 'L1', 'L2', 'L3', 'L4'] as const);
export type MacroScaleId = (typeof MACRO_SCALES)[number];

export type SubEarthTileId =
  | 'tokyo-l1-city-corridors'
  | 'tokyo-l2-plateau-buildings'
  | 'tokyo-l3-street-objects'
  | 'tokyo-l4-semantic-graph';

export type SubEarthTileKind = 'geometry-3d' | 'semantic-graph';

export type SubEarthPiiGateStatus =
  | 'redacted-verified'
  | 'not-applicable-cadastre'
  | 'rejected-pii-gate';

export type SubEarthBbox = readonly [minLon: number, minLat: number, maxLon: number, maxLat: number];

export const SUB_EARTH_GRAPH_DOMAINS = Object.freeze([
  'space-3d',
  'construction',
  'procurement',
  'commodity-unspsc',
  'corporate',
  'legal-statute',
] as const);
export type SubEarthGraphDomain = (typeof SUB_EARTH_GRAPH_DOMAINS)[number];

export type SubEarthEpistemicStatus = 'observed' | 'hypothesis';

export interface SubEarthTileManifestEntry {
  readonly id: SubEarthTileId;
  readonly scaleId: SubEarthScaleId;
  readonly tileKind: SubEarthTileKind;
  readonly h3Resolution: number;
  readonly h3Index: string;
  readonly bbox: SubEarthBbox;
  readonly cid: string;
  readonly url: string;
  readonly encoding: 'gzip';
  readonly mediaType: 'application/json';
  readonly compressedBytes: number;
  readonly compressedSha256: string;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly featureCount: number;
  readonly linkCount: number;
  readonly piiGateStatus: Exclude<SubEarthPiiGateStatus, 'rejected-pii-gate'>;
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly license: string;
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly sourceProvenance: string;
  readonly receiptCid: string;
}

export interface SubEarthTilesManifest {
  readonly schemaVersion: typeof SUB_EARTH_MANIFEST_SCHEMA;
  readonly version: string;
  readonly region: 'tokyo-station-marunouchi';
  readonly observedAt: string;
  readonly center: { readonly lat: number; readonly lon: number };
  readonly bbox: SubEarthBbox;
  readonly storagePlane: 'yataverse-ipfs-b2';
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly externalTileHostsAllowed: readonly [];
  readonly runtimeExternalRequestsAllowed: false;
  readonly tiles: readonly SubEarthTileManifestEntry[];
}

export interface SubEarthGraphNode {
  readonly rid: string;
  readonly domain: SubEarthGraphDomain;
  readonly kotobaType: string;
  readonly labelJa: string;
  readonly labelEn: string;
  readonly summary: string;
  readonly epistemicStatus: SubEarthEpistemicStatus;
  readonly observedPromotionForbidden?: true;
  readonly proposalOnly?: true;
  readonly grantsAuthority?: false;
  readonly dataEqualsAuthority?: false;
  readonly verdictProhibited?: true;
  readonly detectedFromStreetView?: boolean;
  readonly falsifiers?: readonly string[];
  readonly promptSha256?: string | null;
  readonly piiExcluded: true;
  readonly sourceRef: string;
  readonly license: string;
  readonly lon?: number;
  readonly lat?: number;
  readonly corporateNumber?: string;
  readonly unspscCode?: string;
  readonly lawId?: string;
  readonly lawNumber?: string;
  readonly articleRef?: string;
  readonly patentRef?: string;
  readonly wikiPath?: string;
  readonly validFrom?: string;
  readonly validTo?: string;
}

export interface SubEarthGraphEdge {
  readonly id: string;
  readonly fromRid: string;
  readonly toRid: string;
  readonly linkType: string;
  readonly relationKind: string;
  readonly labelJa: string;
  readonly epistemicStatus: SubEarthEpistemicStatus;
  readonly observedPromotionForbidden?: true;
  readonly sourceRef: string;
}

export interface SubEarthSemanticGraphPayload {
  readonly schema: 'yataverse.sub-earth-tile.l4-semantic-graph/v1';
  readonly tileId: 'tokyo-l4-semantic-graph';
  readonly scaleId: 'L-4';
  readonly tileKind: 'semantic-graph';
  readonly region: 'tokyo-station-marunouchi';
  readonly bbox: SubEarthBbox;
  readonly piiGateStatus: 'not-applicable-cadastre';
  readonly payloadRetentionMode: 'commercial-ok-body';
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly b2BackedOnly: true;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly nodes: readonly SubEarthGraphNode[];
  readonly edges: readonly SubEarthGraphEdge[];
}

export interface SubEarthVisitedNode {
  readonly hop: number;
  readonly node: SubEarthGraphNode;
}

export interface SubEarthTraversedEdge {
  readonly hop: number;
  readonly direction: 'outbound' | 'inbound';
  readonly edge: SubEarthGraphEdge;
}

export interface SubEarthTraversalResult {
  readonly root: SubEarthGraphNode;
  readonly maxHops: number;
  readonly visitedNodes: readonly SubEarthVisitedNode[];
  readonly traversedEdges: readonly SubEarthTraversedEdge[];
  readonly domainsReached: readonly SubEarthGraphDomain[];
  readonly observedCount: number;
  readonly hypothesisCount: number;
  readonly governingStatutes: readonly SubEarthGraphNode[];
  readonly wikiUrl: string | null;
}

export interface StreetViewPiiGateInput {
  readonly modality:
    | 'streetview-panorama'
    | 'streetview-perspective'
    | 'plateau-cadastre'
    | 'semantic-graph'
    | string;
  readonly facesRedacted?: boolean;
  readonly platesRedacted?: boolean;
  readonly rawFacesPresent?: boolean;
  readonly rawPlatesPresent?: boolean;
  readonly containsPersonalOwnerPii?: boolean;
  readonly commercialOk?: boolean;
  readonly licenseVerified?: boolean;
}

export interface StreetViewPiiGateDecision {
  readonly allowed: boolean;
  readonly status: SubEarthPiiGateStatus;
  readonly reasons: readonly string[];
}

export interface TokyoStationWikiAnchor {
  readonly objectType:
    | 'Building'
    | 'RoadSegment'
    | 'TrafficSign'
    | 'ConstructionSite'
    | 'HeavyEquipment'
    | 'CommodityUnspsc'
    | 'StatuteArticle'
    | 'Tender';
  readonly kotobaType: string;
  readonly primaryKey: string;
  readonly semanticRid: string;
  readonly title: string;
  readonly summary: string;
  readonly status: 'observed' | 'hypothesis';
  readonly properties: readonly { readonly name: string; readonly value: string }[];
}

export interface TokyoStationWikiAnchorLink {
  readonly fromType: TokyoStationWikiAnchor['objectType'];
  readonly fromPk: string;
  readonly toDomain: string;
  readonly toType: string;
  readonly toPk: string;
  readonly toTitle: string;
  readonly linkType: string;
  readonly relationKind: string;
  readonly crossDomain: boolean;
  readonly evidenceStatus: 'observed' | 'hypothesis' | 'schema-bridge';
}

const RAW_CID_RE = /^bafkrei[a-z2-7]{52}$/;
const IPFS_PATH_RE = /^\/ipfs\/bafkrei[a-z2-7]{52}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const VALID_TILE_IDS = new Set<string>([
  'tokyo-l1-city-corridors',
  'tokyo-l2-plateau-buildings',
  'tokyo-l3-street-objects',
  'tokyo-l4-semantic-graph',
]);
const VALID_SUB_EARTH_SCALES = new Set<string>(SUB_EARTH_SCALES);
const VALID_TILE_KINDS = new Set<string>(['geometry-3d', 'semantic-graph']);
const VALID_DOMAINS = new Set<string>(SUB_EARTH_GRAPH_DOMAINS);
const PERSONAL_OWNER_PII_RE = /personal[-_ ]?owner|residential[-_ ]?owner|home[-_ ]?address|my[-_ ]?number|license[-_ ]?plate|raw[-_ ]?face/i;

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

/**
 * Official Japanese National Tax Agency (NTA) 13-digit corporate number check digit:
 * checkDigit = 9 - (sum_{n=1..12} P_n * Q_n) mod 9, where P_n is digit n from right
 * (index 12..1) and Q_n is 1 for odd n, 2 for even n.
 */
export function isValidNtaCorporateNumber(jcn: string): boolean {
  if (typeof jcn !== 'string' || !/^[1-9]\d{12}$/.test(jcn)) return false;
  const check = Number(jcn[0]);
  let sum = 0;
  for (let i = 1; i <= 12; i += 1) {
    const posFromRight = 13 - i;
    const weight = posFromRight % 2 === 1 ? 1 : 2;
    sum += Number(jcn[i]) * weight;
  }
  const expected = 9 - (sum % 9);
  return check === expected;
}

/**
 * Keshiki-aligned fail-closed Street View PII gate.
 * Any unblurred face/plate, personal residential owner PII, or unverified commercial license
 * fails closed as 'rejected-pii-gate'.
 */
export function evaluateStreetViewPiiGate(input: StreetViewPiiGateInput): StreetViewPiiGateDecision {
  const reasons: string[] = [];
  if (!input || typeof input !== 'object') {
    return { allowed: false, status: 'rejected-pii-gate', reasons: ['invalid-input'] };
  }
  if (input.containsPersonalOwnerPii === true) reasons.push('personal-owner-pii-present');
  if (input.rawFacesPresent === true) reasons.push('raw-faces-present');
  if (input.rawPlatesPresent === true) reasons.push('raw-plates-present');
  if (input.commercialOk === false) reasons.push('commercial-ok-false');
  if (input.licenseVerified === false) reasons.push('license-unverified');

  if (input.modality === 'streetview-panorama' || input.modality === 'streetview-perspective') {
    if (input.facesRedacted !== true) reasons.push('faces-not-redacted');
    if (input.platesRedacted !== true) reasons.push('plates-not-redacted');
    if (reasons.length > 0) {
      return { allowed: false, status: 'rejected-pii-gate', reasons };
    }
    return { allowed: true, status: 'redacted-verified', reasons: [] };
  }

  if (input.modality === 'plateau-cadastre' || input.modality === 'semantic-graph') {
    if (reasons.length > 0) {
      return { allowed: false, status: 'rejected-pii-gate', reasons };
    }
    return { allowed: true, status: 'not-applicable-cadastre', reasons: [] };
  }

  reasons.push('unknown-modality');
  return { allowed: false, status: 'rejected-pii-gate', reasons };
}

export function validateSubEarthNodeEpistemicContract(node: SubEarthGraphNode): void {
  if (!node || typeof node !== 'object') {
    throw new Error('sub-earth-node-invalid: expected object');
  }
  if (!VALID_DOMAINS.has(node.domain)) {
    throw new Error('sub-earth-node-invalid: unknown domain ' + String(node.domain));
  }
  if (node.piiExcluded !== true) {
    throw new Error('sub-earth-node-pii-violation: piiExcluded must be true for ' + node.rid);
  }
  if (PERSONAL_OWNER_PII_RE.test(node.labelJa + ' ' + node.labelEn + ' ' + node.summary)) {
    throw new Error('sub-earth-node-pii-violation: personal owner or raw face/plate token in ' + node.rid);
  }
  if (node.corporateNumber !== undefined && !isValidNtaCorporateNumber(node.corporateNumber)) {
    throw new Error('sub-earth-node-invalid-jcn: invalid NTA corporate number for ' + node.rid);
  }

  const isCvStreetDetection = node.detectedFromStreetView === true
    || (node.kotobaType === ':supply/HeavyEquipment' && /streetview|street-view|cv-|murakumo/i.test(node.sourceRef));

  if (isCvStreetDetection && node.epistemicStatus !== 'hypothesis') {
    throw new Error('sub-earth-epistemic-violation: CV/street-view node cannot be promoted to observed: ' + node.rid);
  }

  if (node.epistemicStatus === 'hypothesis') {
    if (node.observedPromotionForbidden !== true) {
      throw new Error('sub-earth-epistemic-violation: observedPromotionForbidden must be true for ' + node.rid);
    }
    if (node.proposalOnly !== true || node.grantsAuthority !== false || node.dataEqualsAuthority !== false || node.verdictProhibited !== true) {
      throw new Error('sub-earth-epistemic-violation: hypothesis guardrails incomplete for ' + node.rid);
    }
    if (
      !Array.isArray(node.falsifiers)
      || node.falsifiers.length === 0
      || node.falsifiers.some((f) => typeof f !== 'string' || f.trim().length === 0)
    ) {
      throw new Error('sub-earth-epistemic-violation: hypothesis requires non-empty falsifiers for ' + node.rid);
    }
    if (node.promptSha256 !== undefined && node.promptSha256 !== null && !SHA256_HEX_RE.test(node.promptSha256)) {
      throw new Error('sub-earth-epistemic-violation: invalid promptSha256 for ' + node.rid);
    }
  } else if (node.epistemicStatus !== 'observed') {
    throw new Error('sub-earth-epistemic-violation: invalid epistemicStatus for ' + node.rid);
  }
}

export function validateBbox(
  bbox: unknown,
  opts?: { readonly allowDegenerate?: boolean },
): SubEarthBbox {
  if (!Array.isArray(bbox) || bbox.length !== 4) {
    throw new Error('sub-earth-bbox-invalid: expected [minLon, minLat, maxLon, maxLat]');
  }
  const [minLon, minLat, maxLon, maxLat] = bbox;
  if (
    typeof minLon !== 'number' || !Number.isFinite(minLon)
    || typeof minLat !== 'number' || !Number.isFinite(minLat)
    || typeof maxLon !== 'number' || !Number.isFinite(maxLon)
    || typeof maxLat !== 'number' || !Number.isFinite(maxLat)
  ) {
    throw new Error('sub-earth-bbox-invalid: coordinates must be finite numbers');
  }
  if (minLon < -180 || maxLon > 180 || minLat < -90 || maxLat > 90) {
    throw new Error('sub-earth-bbox-invalid: coordinates out of WGS84 bounds');
  }
  if (opts?.allowDegenerate) {
    if (minLon > maxLon || minLat > maxLat) {
      throw new Error('sub-earth-bbox-invalid: inverted bbox');
    }
  } else if (minLon >= maxLon || minLat >= maxLat) {
    throw new Error('sub-earth-bbox-invalid: bbox must have positive area');
  }
  return [minLon, minLat, maxLon, maxLat] as const;
}

export function parseBboxParam(raw: string): SubEarthBbox | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(',');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    const p = part.trim();
    if (!/^-?\d+(?:\.\d+)?$/.test(p)) return null;
    const n = Number(p);
    if (!Number.isFinite(n)) return null;
    nums.push(n);
  }
  try {
    return validateBbox(nums, { allowDegenerate: false });
  } catch {
    return null;
  }
}

export function bboxesIntersect(a: SubEarthBbox, b: SubEarthBbox): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

export type NormalizedScaleToken =
  | { readonly kind: 'sub-earth'; readonly scale: SubEarthScaleId }
  | { readonly kind: 'macro'; readonly scale: MacroScaleId };

export function normalizeSubEarthScaleToken(raw: string | null | undefined): NormalizedScaleToken | null {
  if (typeof raw !== 'string') return null;
  const tok = raw.trim().toLowerCase();
  if (!tok) return null;
  if (tok === 'l-1' || tok === 'city' || tok === 'corridors') return { kind: 'sub-earth', scale: 'L-1' };
  if (tok === 'l-2' || tok === 'buildings' || tok === 'plateau') return { kind: 'sub-earth', scale: 'L-2' };
  if (tok === 'l-3' || tok === 'street' || tok === 'street-objects') return { kind: 'sub-earth', scale: 'L-3' };
  if (tok === 'l-4' || tok === 'semantic' || tok === 'semantic-graph') return { kind: 'sub-earth', scale: 'L-4' };
  if (tok === 'l0' || tok === 'earth') return { kind: 'macro', scale: 'L0' };
  if (tok === 'l1' || tok === 'earth-moon' || tok === 'moon') return { kind: 'macro', scale: 'L1' };
  if (tok === 'l2' || tok === 'solar-system' || tok === 'solar') return { kind: 'macro', scale: 'L2' };
  if (tok === 'l3' || tok === 'milky-way' || tok === 'galaxy') return { kind: 'macro', scale: 'L3' };
  if (tok === 'l4' || tok === 'cosmos' || tok === 'local-group') return { kind: 'macro', scale: 'L4' };
  return null;
}

export function validateSubEarthManifest(manifest: unknown): SubEarthTilesManifest {
  if (!isRecord(manifest)) throw new Error('sub-earth-manifest-invalid: expected object');
  if (manifest.schemaVersion !== SUB_EARTH_MANIFEST_SCHEMA) {
    throw new Error('sub-earth-manifest-invalid: unexpected schemaVersion ' + String(manifest.schemaVersion));
  }
  if (manifest.storagePlane !== 'yataverse-ipfs-b2') {
    throw new Error('sub-earth-manifest-invalid: storagePlane must be yataverse-ipfs-b2');
  }
  if (manifest.payloadRetentionMode !== 'commercial-ok-body') {
    throw new Error('sub-earth-manifest-invalid: payloadRetentionMode must be commercial-ok-body');
  }
  if (
    manifest.commercialOk !== true
    || manifest.licenseVerified !== true
    || manifest.piiExcluded !== true
    || manifest.r2Used !== false
    || manifest.b2BackedOnly !== true
  ) {
    throw new Error('sub-earth-manifest-invalid: storage/license/privacy invariants violated');
  }
  if (!Array.isArray(manifest.externalTileHostsAllowed) || manifest.externalTileHostsAllowed.length !== 0) {
    throw new Error('sub-earth-manifest-invalid: externalTileHostsAllowed must be empty');
  }
  if (manifest.runtimeExternalRequestsAllowed !== false) {
    throw new Error('sub-earth-manifest-invalid: runtimeExternalRequestsAllowed must be false');
  }
  validateBbox(manifest.bbox, { allowDegenerate: false });
  if (!Array.isArray(manifest.tiles) || manifest.tiles.length === 0) {
    throw new Error('sub-earth-manifest-invalid: tiles must be a non-empty array');
  }

  const seenIds = new Set<string>();
  const seenScales = new Set<string>();
  for (const tile of manifest.tiles) {
    if (!isRecord(tile)) throw new Error('sub-earth-manifest-invalid: tile entry must be an object');
    const id = tile.id;
    if (typeof id !== 'string' || !VALID_TILE_IDS.has(id) || seenIds.has(id)) {
      throw new Error('sub-earth-manifest-invalid: invalid or duplicate tile id ' + String(id));
    }
    seenIds.add(id);

    const scaleId = tile.scaleId;
    if (typeof scaleId !== 'string' || !VALID_SUB_EARTH_SCALES.has(scaleId) || seenScales.has(scaleId)) {
      throw new Error('sub-earth-manifest-invalid: invalid or duplicate scaleId ' + String(scaleId));
    }
    seenScales.add(scaleId);

    if (typeof tile.tileKind !== 'string' || !VALID_TILE_KINDS.has(tile.tileKind)) {
      throw new Error('sub-earth-manifest-invalid: invalid tileKind for ' + id);
    }
    if (!isPositiveSafeInt(tile.h3Resolution) || tile.h3Resolution > 15) {
      throw new Error('sub-earth-manifest-invalid: invalid h3Resolution for ' + id);
    }
    if (typeof tile.h3Index !== 'string' || !/^[0-9a-f]{15}$/.test(tile.h3Index)) {
      throw new Error('sub-earth-manifest-invalid: invalid h3Index for ' + id);
    }
    validateBbox(tile.bbox, { allowDegenerate: false });

    const cid = tile.cid;
    if (typeof cid !== 'string' || !RAW_CID_RE.test(cid)) {
      throw new Error('sub-earth-manifest-invalid: invalid raw CIDv1 for ' + id);
    }
    const url = tile.url;
    if (
      typeof url !== 'string'
      || /https?:/i.test(url)
      || url.includes('//')
      || url.includes('..')
      || url.includes('?')
      || url.includes('#')
      || url !== '/ipfs/' + cid
    ) {
      throw new Error('sub-earth-manifest-invalid: url must equal /ipfs/<cid> for ' + id);
    }
    if (tile.encoding !== 'gzip' || tile.mediaType !== 'application/json') {
      throw new Error('sub-earth-manifest-invalid: tile must be gzipped json for ' + id);
    }
    if (!isPositiveSafeInt(tile.compressedBytes) || tile.compressedBytes >= MAX_SUB_EARTH_TILE_GZIP_BYTES) {
      throw new Error('sub-earth-manifest-invalid: compressedBytes must be in (0, 30 KiB) for ' + id);
    }
    if (
      !isPositiveSafeInt(tile.rawBytes)
      || !isPositiveSafeInt(tile.featureCount)
      || typeof tile.linkCount !== 'number'
      || !Number.isInteger(tile.linkCount)
      || tile.linkCount < 0
    ) {
      throw new Error('sub-earth-manifest-invalid: invalid counts for ' + id);
    }
    if (typeof tile.compressedSha256 !== 'string' || !SHA256_HEX_RE.test(tile.compressedSha256)) {
      throw new Error('sub-earth-manifest-invalid: invalid compressedSha256 for ' + id);
    }
    if (typeof tile.rawSha256 !== 'string' || !SHA256_HEX_RE.test(tile.rawSha256)) {
      throw new Error('sub-earth-manifest-invalid: invalid rawSha256 for ' + id);
    }
    if (tile.piiGateStatus !== 'redacted-verified' && tile.piiGateStatus !== 'not-applicable-cadastre') {
      throw new Error('sub-earth-manifest-invalid: tile failed PII gate for ' + id);
    }
    if (id === 'tokyo-l3-street-objects' && tile.piiGateStatus !== 'redacted-verified') {
      throw new Error('sub-earth-manifest-invalid: street objects tile requires redacted-verified PII gate');
    }
    if (
      tile.payloadRetentionMode !== 'commercial-ok-body'
      || tile.commercialOk !== true
      || tile.licenseVerified !== true
      || tile.piiExcluded !== true
      || tile.r2Used !== false
      || tile.b2BackedOnly !== true
    ) {
      throw new Error('sub-earth-manifest-invalid: license/storage/privacy flags invalid for ' + id);
    }
  }
  return manifest as unknown as SubEarthTilesManifest;
}

export function resolveSameOriginSubEarthTileUrl(yataversePath: string, baseUrl = ''): string {
  if (typeof yataversePath !== 'string' || !IPFS_PATH_RE.test(yataversePath)) {
    throw new Error('sub-earth-tile-url-rejected: path must match /ipfs/bafkrei...');
  }
  const trimmedBase = baseUrl.trim();
  if (!trimmedBase) return yataversePath;

  let parsed: URL;
  try {
    parsed = new URL(trimmedBase);
  } catch {
    throw new Error('sub-earth-tile-url-rejected: invalid baseUrl');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('sub-earth-tile-url-rejected: baseUrl must use https');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('sub-earth-tile-url-rejected: baseUrl must not include credentials, query, or hash');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error('sub-earth-tile-url-rejected: private or loopback baseUrl forbidden');
  }
  if (host !== 'yataverse.com' && !host.endsWith('.yataverse.com')) {
    throw new Error('sub-earth-tile-url-rejected: external tile host forbidden (' + host + ')');
  }
  return parsed.origin + yataversePath;
}

export function verifySubEarthTileTwoPin(
  compressedBytes: Uint8Array,
  rawBytes: Uint8Array,
  expected: Pick<SubEarthTileManifestEntry, 'compressedBytes' | 'compressedSha256' | 'rawBytes' | 'rawSha256'>,
  actualCompressedSha256Hex: string,
  actualRawSha256Hex: string,
): { readonly ok: true } {
  if (compressedBytes.byteLength !== expected.compressedBytes) {
    throw new Error(
      'sub-earth-compressed-length-mismatch: expected ' + expected.compressedBytes + ', got ' + compressedBytes.byteLength,
    );
  }
  if (!SHA256_HEX_RE.test(expected.compressedSha256) || actualCompressedSha256Hex.toLowerCase() !== expected.compressedSha256) {
    throw new Error(
      'sub-earth-compressed-sha256-mismatch: expected ' + expected.compressedSha256 + ', got ' + actualCompressedSha256Hex,
    );
  }
  if (rawBytes.byteLength !== expected.rawBytes) {
    throw new Error(
      'sub-earth-raw-length-mismatch: expected ' + expected.rawBytes + ', got ' + rawBytes.byteLength,
    );
  }
  if (!SHA256_HEX_RE.test(expected.rawSha256) || actualRawSha256Hex.toLowerCase() !== expected.rawSha256) {
    throw new Error(
      'sub-earth-raw-sha256-mismatch: expected ' + expected.rawSha256 + ', got ' + actualRawSha256Hex,
    );
  }
  return { ok: true };
}

export interface SelectSubEarthTilesOptions {
  readonly scale?: string | null;
  readonly bbox?: SubEarthBbox | null;
  readonly includeSemantic?: boolean;
}

/**
 * Strict scale-gated frustum LOD selector:
 * - Macro scales (L0..L4) ALWAYS return 0 Sub-Earth tiles.
 * - Sub-Earth scales (L-1..L-4) return matching tiles (plus L-4 semantic graph if includeSemantic === true).
 * - Optional bbox filters tiles by WGS84 intersection.
 */
export function selectSubEarthTilesForFrustum(
  manifest: SubEarthTilesManifest,
  opts: SelectSubEarthTilesOptions = {},
): readonly SubEarthTileManifestEntry[] {
  let requestedScale: NormalizedScaleToken | null = null;
  if (opts.scale !== undefined && opts.scale !== null && opts.scale.trim() !== '') {
    requestedScale = normalizeSubEarthScaleToken(opts.scale);
    if (!requestedScale) {
      throw new Error('invalid-sub-earth-scale: ' + opts.scale);
    }
    if (requestedScale.kind === 'macro') {
      return [];
    }
  }

  const queryBbox = opts.bbox ? validateBbox(opts.bbox, { allowDegenerate: true }) : null;
  const includeSemantic = opts.includeSemantic;

  return manifest.tiles.filter((tile) => {
    if (queryBbox && !bboxesIntersect(tile.bbox, queryBbox)) {
      return false;
    }
    if (requestedScale && requestedScale.kind === 'sub-earth') {
      if (tile.scaleId === requestedScale.scale) return true;
      if (includeSemantic === true && tile.scaleId === 'L-4') return true;
      return false;
    }
    if (includeSemantic === false && tile.scaleId === 'L-4') {
      return false;
    }
    return true;
  });
}

/**
 * Deterministic bounded BFS (1..7 hops) over the pinned L-4 Tokyo Station semantic ontology graph.
 */
export function traverseTokyoStationOntology(
  graph: SubEarthSemanticGraphPayload,
  rootRid: string,
  maxHops = 7,
): SubEarthTraversalResult | null {
  const hops = Math.min(7, Math.max(1, Math.trunc(maxHops)));
  const nodeByRid = new Map<string, SubEarthGraphNode>();
  for (const node of graph.nodes) {
    nodeByRid.set(node.rid, node);
  }
  const root = nodeByRid.get(rootRid);
  if (!root) return null;

  type AdjEntry = { readonly neighborRid: string; readonly direction: 'outbound' | 'inbound'; readonly edge: SubEarthGraphEdge };
  const adj = new Map<string, AdjEntry[]>();
  for (const edge of graph.edges) {
    if (!nodeByRid.has(edge.fromRid) || !nodeByRid.has(edge.toRid)) continue;
    let outList = adj.get(edge.fromRid);
    if (!outList) { outList = []; adj.set(edge.fromRid, outList); }
    outList.push({ neighborRid: edge.toRid, direction: 'outbound', edge });

    let inList = adj.get(edge.toRid);
    if (!inList) { inList = []; adj.set(edge.toRid, inList); }
    inList.push({ neighborRid: edge.fromRid, direction: 'inbound', edge });
  }
  for (const list of adj.values()) {
    list.sort((a, b) => a.edge.id.localeCompare(b.edge.id));
  }

  const visitedHop = new Map<string, number>([[rootRid, 0]]);
  const queue: string[] = [rootRid];
  const visitedNodes: SubEarthVisitedNode[] = [{ hop: 0, node: root }];
  const seenEdgeIds = new Set<string>();
  const traversedEdges: SubEarthTraversedEdge[] = [];

  for (let q = 0; q < queue.length; q += 1) {
    const currentRid = queue[q]!;
    const currentHop = visitedHop.get(currentRid)!;
    if (currentHop >= hops) continue;
    const neighbors = adj.get(currentRid) ?? [];
    for (const item of neighbors) {
      const nextHop = currentHop + 1;
      if (!seenEdgeIds.has(item.edge.id)) {
        seenEdgeIds.add(item.edge.id);
        traversedEdges.push({ hop: nextHop, direction: item.direction, edge: item.edge });
      }
      if (!visitedHop.has(item.neighborRid)) {
        visitedHop.set(item.neighborRid, nextHop);
        visitedNodes.push({ hop: nextHop, node: nodeByRid.get(item.neighborRid)! });
        queue.push(item.neighborRid);
      }
    }
  }

  const domainSet = new Set<SubEarthGraphDomain>();
  let observedCount = 0;
  let hypothesisCount = 0;
  const governingStatutes: SubEarthGraphNode[] = [];
  for (const entry of visitedNodes) {
    domainSet.add(entry.node.domain);
    if (entry.node.epistemicStatus === 'observed') observedCount += 1;
    else hypothesisCount += 1;
    if (entry.node.domain === 'legal-statute') {
      governingStatutes.push(entry.node);
    }
  }
  governingStatutes.sort((a, b) => a.rid.localeCompare(b.rid));
  const domainsReached = SUB_EARTH_GRAPH_DOMAINS.filter((d) => domainSet.has(d));

  return {
    root,
    maxHops: hops,
    visitedNodes,
    traversedEdges,
    domainsReached,
    observedCount,
    hypothesisCount,
    governingStatutes,
    wikiUrl: root.wikiPath ?? null,
  };
}

// ── Featured Wiki Anchors & Cross-Domain Links (AWAI-4800) ──

export const TOKYO_STATION_MURAKUMO_HYPOTHESIS_PROMPT_SHA256 =
  'f15cbf7e938771977110144d9dbc2dfd0900f93c94d1a619c961112e1f8dc503' as const;

export const TOKYO_STATION_WIKI_FEATURED_ANCHORS: readonly TokyoStationWikiAnchor[] = Object.freeze([
  Object.freeze({
    objectType: 'Building',
    kotobaType: ':geo/Building',
    primaryKey: 'tokyo-station-marunouchi',
    semanticRid: 'ri.ontology.yataverse.sub-earth.bldg-tokyo-station-marunouchi',
    title: '東京駅丸の内駅舎 (Tokyo Station Marunouchi Building)',
    summary: 'PLATEAU LOD2 representative landmark at 35.68124, 139.76494 (~350m wing, north/south octagonal domes, 16-45m, operated by 東日本旅客鉄道株式会社 JCN 9011001029597). Fronts 行幸通り and 丸の内駅前広場; linked to construction, procurement, corporate, and Building Standards Act nodes.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':geo/Building' },
      { name: 'semanticRid', value: 'ri.ontology.yataverse.sub-earth.bldg-tokyo-station-marunouchi' },
      { name: 'plateauGmlId', value: 'bldg-13101-tokyo-marunouchi-eki' },
      { name: 'heightMeters', value: '45.0' },
      { name: 'floorsAboveGround', value: '3' },
      { name: 'operatorCorporateNumber', value: '9011001029597' },
      { name: 'coordinates', value: '35.68124, 139.76494' },
    ]),
  }),
  Object.freeze({
    objectType: 'ConstructionSite',
    kotobaType: ':kensetsu/ConstructionSite',
    primaryKey: 'yaesu-2-mid-redev',
    semanticRid: 'ri.ontology.yataverse.sub-earth.site-yaesu-2-mid',
    title: '八重洲二丁目中地区再開発工事帯 (Yaesu 2-Chome Mid Redevelopment)',
    summary: 'Active urban redevelopment construction zone along 外堀通り / 八重洲通り (planned 227m tower, 三井不動産 / 鹿島建設, validFrom 2024-08-01). Traverses 7 hops across space-3d, construction, procurement, UNSPSC v26, corporate, and Road Traffic Act / Road Act / Building Standards Act.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':kensetsu/ConstructionSite' },
      { name: 'semanticRid', value: 'ri.ontology.yataverse.sub-earth.site-yaesu-2-mid' },
      { name: 'permitNumberRef', value: 'MARUNOUCHI-PD-R7-77-0182' },
      { name: 'validFrom', value: '2024-08-01T00:00:00.000Z' },
      { name: 'validTo', value: '2029-01-31T23:59:59.000Z' },
      { name: 'laneClosureActive', value: 'true' },
      { name: 'coordinates', value: '35.67892, 139.76955' },
    ]),
  }),
  Object.freeze({
    objectType: 'ConstructionSite',
    kotobaType: ':kensetsu/ConstructionSite',
    primaryKey: 'sotobori-paving-work',
    semanticRid: 'ri.ontology.yataverse.sub-earth.site-sotobori-paving',
    title: '外堀通り無電柱化・舗装補修工事帯 (Sotobori-dori Utility Duct & Paving)',
    summary: 'Public roadworks corridor along 外堀通り East side of Tokyo Station (地下共同溝・無電柱化・アスファルト舗装補修). Linked to MLIT Kanto public procurement tender, UNSPSC 30121600 / 22101500 / 39111600 / 46161500, and 道路交通法 第77条 / 道路法 第32条.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':kensetsu/ConstructionSite' },
      { name: 'semanticRid', value: 'ri.ontology.yataverse.sub-earth.site-sotobori-paving' },
      { name: 'permitNumberRef', value: 'MLIT-KANTO-R8-32-0041' },
      { name: 'validFrom', value: '2026-04-01T00:00:00.000Z' },
      { name: 'validTo', value: '2027-03-31T23:59:59.000Z' },
      { name: 'laneClosureActive', value: 'true' },
      { name: 'coordinates', value: '35.68085, 139.76895' },
    ]),
  }),
  Object.freeze({
    objectType: 'HeavyEquipment',
    kotobaType: ':supply/HeavyEquipment',
    primaryKey: 'yaesu-tower-crane-01',
    semanticRid: 'ri.ontology.yataverse.sub-earth.equip-yaesu-crane-01',
    title: '八重洲再開発タワークレーン #1 [hypothesis]',
    summary: 'CV/Street-View detected tower crane hypothesis at Yaesu 2-chome Mid Redevelopment (epistemicStatus=hypothesis, observedPromotionForbidden=true, proposalOnly=true). Linked via UNSPSC 22101600 to タダノ (JCN 9470001002700) and 労働安全衛生法 第37条. Never auto-promoted to observed.',
    status: 'hypothesis',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':supply/HeavyEquipment' },
      { name: 'semanticRid', value: 'ri.ontology.yataverse.sub-earth.equip-yaesu-crane-01' },
      { name: 'epistemicStatus', value: 'hypothesis' },
      { name: 'observedPromotionForbidden', value: 'true' },
      { name: 'unspscCode', value: '22101600' },
      { name: 'manufacturerCorporateNumber', value: '9470001002700' },
      { name: 'promptSha256', value: TOKYO_STATION_MURAKUMO_HYPOTHESIS_PROMPT_SHA256 },
    ]),
  }),
  Object.freeze({
    objectType: 'StatuteArticle',
    kotobaType: ':legal/StatuteArticle',
    primaryKey: 'road-traffic-act-art77',
    semanticRid: 'ri.ontology.yataverse.sub-earth.statute-rta-art77',
    title: '道路交通法 第77条（道路の使用の許可・工事作業）',
    summary: 'e-Gov LawId 335AC0000000105 (昭和三十五年法律第百五号). Governs mandatory police road-use permits for construction work, crane staging, and lane closures on public roads such as 外堀通り and 行幸通り.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':legal/StatuteArticle' },
      { name: 'semanticRid', value: 'ri.ontology.yataverse.sub-earth.statute-rta-art77' },
      { name: 'lawId', value: '335AC0000000105' },
      { name: 'lawNumber', value: '昭和三十五年法律第百五号' },
      { name: 'articleRef', value: '第77条' },
    ]),
  }),
  Object.freeze({
    objectType: 'Tender',
    kotobaType: ':gyosei/Tender',
    primaryKey: 'mlit-kanto-sotobori-2026',
    semanticRid: 'ri.ontology.yataverse.sub-earth.tender-sotobori-2026',
    title: '国土交通省関東地方整備局・外堀通り無電柱化・舗装補修調達案件',
    summary: 'Public procurement tender reference linking MLIT Kanto Regional Development Bureau, Tokyo Station Sotobori-dori roadworks, UNSPSC v26 material/equipment classes, and prime contractor corporate entities.',
    status: 'observed',
    properties: Object.freeze([
      { name: 'kotobaType', value: ':gyosei/Tender' },
      { name: 'semanticRid', value: 'ri.ontology.yataverse.sub-earth.tender-sotobori-2026' },
      { name: 'agency', value: '国土交通省関東地方整備局' },
      { name: 'tenderRef', value: 'MLIT-KANTO-PROC-2026-SOTO-01' },
      { name: 'domain', value: 'procurement' },
    ]),
  }),
]);

export const TOKYO_STATION_WIKI_ANCHOR_LINKS: readonly TokyoStationWikiAnchorLink[] = Object.freeze([
  Object.freeze({
    fromType: 'Building',
    fromPk: 'tokyo-station-marunouchi',
    toDomain: 'tokyo-station-twin',
    toType: 'ConstructionSite',
    toPk: 'sotobori-paving-work',
    toTitle: '外堀通り無電柱化・舗装補修工事帯',
    linkType: 'tokyo-site-fronts-road',
    relationKind: 'adjacent-roadwork',
    crossDomain: false,
    evidenceStatus: 'observed',
  }),
  Object.freeze({
    fromType: 'Building',
    fromPk: 'tokyo-station-marunouchi',
    toDomain: 'tokyo-station-twin',
    toType: 'ConstructionSite',
    toPk: 'yaesu-2-mid-redev',
    toTitle: '八重洲二丁目中地区再開発工事帯',
    linkType: 'tokyo-site-fronts-road',
    relationKind: 'adjacent-redevelopment',
    crossDomain: false,
    evidenceStatus: 'observed',
  }),
  Object.freeze({
    fromType: 'ConstructionSite',
    fromPk: 'yaesu-2-mid-redev',
    toDomain: 'tokyo-station-twin',
    toType: 'HeavyEquipment',
    toPk: 'yaesu-tower-crane-01',
    toTitle: '八重洲再開発タワークレーン #1 [hypothesis]',
    linkType: 'tokyo-equipment-deployed-at',
    relationKind: 'cv-detected-at-site',
    crossDomain: false,
    evidenceStatus: 'hypothesis',
  }),
  Object.freeze({
    fromType: 'ConstructionSite',
    fromPk: 'yaesu-2-mid-redev',
    toDomain: 'tokyo-station-twin',
    toType: 'StatuteArticle',
    toPk: 'road-traffic-act-art77',
    toTitle: '道路交通法 第77条（道路の使用の許可・工事作業）',
    linkType: 'tokyo-work-governed-by',
    relationKind: 'governed-by-statute',
    crossDomain: false,
    evidenceStatus: 'observed',
  }),
  Object.freeze({
    fromType: 'ConstructionSite',
    fromPk: 'sotobori-paving-work',
    toDomain: 'tokyo-station-twin',
    toType: 'Tender',
    toPk: 'mlit-kanto-sotobori-2026',
    toTitle: '国土交通省関東地方整備局・外堀通り無電柱化・舗装補修調達案件',
    linkType: 'tokyo-work-procured-by',
    relationKind: 'procured-by',
    crossDomain: false,
    evidenceStatus: 'observed',
  }),
  Object.freeze({
    fromType: 'ConstructionSite',
    fromPk: 'sotobori-paving-work',
    toDomain: 'tokyo-station-twin',
    toType: 'StatuteArticle',
    toPk: 'road-traffic-act-art77',
    toTitle: '道路交通法 第77条（道路の使用の許可・工事作業）',
    linkType: 'tokyo-work-governed-by',
    relationKind: 'governed-by-statute',
    crossDomain: false,
    evidenceStatus: 'observed',
  }),
  Object.freeze({
    fromType: 'Tender',
    fromPk: 'mlit-kanto-sotobori-2026',
    toDomain: 'government',
    toType: 'Tender',
    toPk: 'tender-root',
    toTitle: 'Tender (gyosei schema)',
    linkType: 'tokyo-tender-in-gyosei',
    relationKind: 'classified-in',
    crossDomain: true,
    evidenceStatus: 'schema-bridge',
  }),
  Object.freeze({
    fromType: 'StatuteArticle',
    fromPk: 'road-traffic-act-art77',
    toDomain: 'legal',
    toType: 'Statute',
    toPk: 'statute-root',
    toTitle: 'Statute (horei-shihou schema)',
    linkType: 'tokyo-statute-in-legal',
    relationKind: 'article-of',
    crossDomain: true,
    evidenceStatus: 'schema-bridge',
  }),
]);
