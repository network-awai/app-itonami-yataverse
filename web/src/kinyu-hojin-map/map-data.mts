// AWAI-4715: Canonical schema & validators for Yataverse /ontology/kinyu-hojin-map.
// Data != Authority: entries describe verified public registries, payment rails,
// multi-hop corridors, and Murakumo hypotheses without granting live access,
// settlement authority, or legal/certification conclusions.

export const KINYU_HOJIN_MAP_SCHEMA_VERSION = 'kinyu-hojin-map-data/v1' as const;

export const EPISTEMIC_STATUSES = [
  'observed-primary',
  'hypothesis',
  'unverified',
  'blocked-license',
  'sanctioned-blocked',
] as const;
export type EpistemicStatus = (typeof EPISTEMIC_STATUSES)[number];

export const COORD_PRECISIONS = ['exact', 'city', 'country-centroid'] as const;
export type CoordPrecision = (typeof COORD_PRECISIONS)[number];

export const MAP_LAYER_IDS = [
  'listed-nonprofits',
  'mic-exchanges',
  'central-banks',
  'payment-rails',
  'multihop-corridors',
  'sovereign-macro',
] as const;
export type MapLayerId = (typeof MAP_LAYER_IDS)[number];
export type MapPointLayerId = Exclude<MapLayerId, 'multihop-corridors'>;

export const AUDIT_DISPOSITIONS = [
  'admitted',
  'rejected',
  'owner-gate',
  'reference-only',
] as const;
export type AuditDisposition = (typeof AUDIT_DISPOSITIONS)[number];

export const MAP_REGIONS = ['americas', 'emea', 'apac', 'global'] as const;
export type MapRegion = (typeof MAP_REGIONS)[number];

export interface KinyuHojinMapPoint {
  readonly id: string;
  readonly name: string;
  readonly shortLabel?: string;
  readonly nameJa?: string;
  readonly layer: MapPointLayerId;
  readonly subkind: string;
  readonly countryIso3: string;
  readonly region: MapRegion;
  readonly lat: number;
  readonly lon: number;
  readonly coordPrecision: CoordPrecision;
  readonly coordBasis: string;
  readonly sourceUrl: string;
  readonly sourceUrlNote?: string;
  readonly epistemicStatus: EpistemicStatus;
  readonly licenseStatus: string;
  readonly disposition: AuditDisposition;
  readonly requiresOwner: boolean;
  readonly sanctionedBlocked: boolean;
  readonly packCid: string | null;
  readonly collectedRows: number | null;
  readonly officialDenominator: number | null;
  readonly coverageRatio: number | null;
  readonly probeStatus: string | null;
  readonly standards: readonly string[];
  readonly summary: string;
  readonly sourceRef: string;
}

export interface KinyuHojinMapArc {
  readonly id: string;
  readonly chainId: string;
  readonly label: string;
  readonly kind: string;
  readonly hops: number;
  readonly fromPointId: string;
  readonly toPointId: string;
  readonly fromLat: number;
  readonly fromLon: number;
  readonly toLat: number;
  readonly toLon: number;
  readonly fromLabel: string;
  readonly toLabel: string;
  readonly nodeSequence: readonly string[];
  readonly edgeSequence: readonly string[];
  readonly resolved: boolean;
  readonly epistemicStatus: EpistemicStatus;
  readonly blockedReason: string | null;
  readonly requiresOwner: boolean;
  readonly sourceUrl: string;
  readonly packCid: string | null;
  readonly summary: string;
}

export interface UnmappedEntityRecord {
  readonly id: string;
  readonly name: string;
  readonly layer: MapLayerId;
  readonly epistemicStatus: EpistemicStatus;
  readonly requiresOwner: boolean;
  readonly reason: string;
  readonly entityCount: number | null;
  readonly sourceUrl: string;
  readonly sourceRef: string;
}

export interface MurakumoHypothesisRecord {
  readonly id: string;
  readonly subjectId: string;
  readonly taskKind: string;
  readonly titleJa?: string;
  readonly titleEn?: string;
  readonly hypothesis: string;
  readonly hypothesisJa?: string;
  readonly confidence: 'low' | 'medium' | 'high';
  readonly epistemicStatus: 'hypothesis';
  readonly model: 'qwen4-35b-a3b';
  readonly promptSha256: string;
  readonly inputSha256?: string;
  readonly createdAtUtc: string;
  readonly sourceRef: string;
  readonly riskLevel?: string;
  readonly manualReviewNote?: string;
}

export interface Track1Wave2Provenance {
  readonly commit: string;
  readonly ontologyCid: string;
  readonly v1RootCid: string;
  readonly mapPointsSha256: string;
  readonly sample12ReviewSha256: string;
  readonly countriesTotal: number;
  readonly countriesMapped: number;
  readonly countriesUnmapped: number;
  readonly paymentOrgsTotal: number;
  readonly paymentOrgsMapped: number;
  readonly paymentOrgsObservedPrimary: number;
  readonly paymentOrgsHypothesis: number;
  readonly paymentOrgsUnverified: number;
  readonly paymentOrgsSanctionedBlocked: number;
  readonly corridorsTotal: number;
  readonly corridorsMapped: number;
  readonly centralBanksTotal: number;
  readonly centralBanksMapped: number;
  readonly centralBanksUnmapped: number;
  readonly venuesTotalActive: number;
  readonly venuesMapped: number;
  readonly venuesUnmapped: number;
  readonly venuesTotalMicRows: number;
  readonly venuesClusteredCountries: number;
  readonly murakumoInsightsCount: number;
  readonly murakumoManualAuditNote: string;
}

export interface Track2Wave3Provenance {
  readonly commit: string;
  readonly ontologyCid: string;
  readonly snapshotV1RootCid: string;
  readonly mapPointsSha256: string;
  readonly review12Sha256: string;
  readonly issuersTotal: number;
  readonly issuersViewportSampled: number;
  readonly nonprofitsTotal: number;
  readonly nonprofitsViewportSampled: number;
  readonly exchangesTotal: number;
  readonly exchangesAdmitted: number;
  readonly exchangesRejected: number;
  readonly totalPointsMapped: number;
  readonly unmappedCount: number;
  readonly geonamesWave2FullMatchRate: number;
  readonly geonamesWave3FullMatchRate: number;
  readonly murakumoInsightsCount: number;
  readonly auAcncWave3StatusSummary: string;
}

export interface HojinWave4Provenance {
  readonly pinnedCommit: string;
  readonly sourceSha256: string;
  readonly exportDigestSha256: string;
  readonly b2OntologyCid: string;
  readonly totalPoints: number;
  readonly issuers: number;
  readonly nonprofits: number;
  readonly exchanges: number;
  readonly exchangesAdmitted: number;
  readonly exchangesRejected: number;
  readonly arcsCount: number;
  readonly countriesRepresented: number;
  readonly byPrecision: {
    readonly exact: number;
    readonly city: number;
    readonly countryCentroid: number;
    readonly unmapped: number;
  };
  readonly esmaFirdsPacked: number;
  readonly esmaFirdsRefDataBlocks: number;
  readonly craCollected: number;
  readonly craDenominator: number;
  readonly acncCollected: number;
  readonly acncDenominator: number;
  readonly acncHttpStatus: number;
  readonly geonamesSampleSize: number;
  readonly geonamesFullMatchRate: number;
  readonly multiHopNodesPacked: number;
  readonly multiHopEdgesPacked: number;
  readonly b2ShardsCount: number;
  readonly b2TotalSqlEntitiesVerified: number;
  readonly commercialOkOnly: true;
  readonly licenseSummary: string;
}

export interface ShijoWave2TimeAxisMeta {
  readonly mode: 'physical-x-ledger-valid-interval';
  readonly physicalStartUtc: string;
  readonly physicalEndUtc: string;
  readonly coinbaseFirstUtc: string;
  readonly coinbaseLastUtc: string;
  readonly krakenFirstUtc: string;
  readonly krakenLastUtc: string;
  readonly ledgerObservedAtUtc: string;
  readonly durationSec: number;
  readonly validIntervals: number;
  readonly totalTicks: number;
}

export interface ShijoWave2Provenance {
  readonly pinnedCommit: string;
  readonly sourceSha256: string;
  readonly exportDigestSha256: string;
  readonly b2OntologyCid: string;
  readonly b2V1RootCid: string;
  readonly venuesCount: number;
  readonly countriesMapped: number;
  readonly countriesUnmeasured: number;
  readonly unmeasuredCountryIds: readonly string[];
  readonly arcsCount: number;
  readonly totalVenueEntities: number;
  readonly wssTicksTotal: number;
  readonly wssCoinbaseTicks: number;
  readonly wssKrakenTicks: number;
  readonly wssValidIntervals: number;
  readonly marketGraphNodes: number;
  readonly marketGraphEdges: number;
  readonly verifiedChains: number;
  readonly maxHopVerified: number;
  readonly b2EntitiesPacked: number;
  readonly b2ShardsCount: number;
  readonly timeAxis: ShijoWave2TimeAxisMeta;
}

export interface LodScaleMeta {
  readonly defaultScale: 'L0-earth-surface';
  readonly activeScale: 'L0-earth-surface';
  readonly deferredScales: readonly ['L1-earth-moon', 'L2-solar-system', 'L3-milky-way', 'L4-cosmos'];
  readonly celestialComputeSkippedAtL0: true;
}

export interface ProvenanceSourceEntry {
  readonly id: string;
  readonly repoOrProvider: string;
  readonly pathOrUrl: string;
  readonly ref: string;
  readonly sha256: string;
  readonly packCid: string | null;
  readonly license: string;
}

export interface TrackOverlayStatus {
  readonly awai4714: 'merged' | 'pending-merge';
  readonly awai4716: 'merged' | 'pending-merge';
  readonly awai4777Wave4?: 'merged' | 'pending-merge';
  readonly awai4775ShijoWave2?: 'merged' | 'pending-merge';
}

export interface KinyuHojinMapGuards {
  readonly storageBackend: 'backblaze-b2';
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly fullTextBytesHeld: 0;
  readonly piiExcluded: true;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly zeroDurableObjects: true;
  readonly externalMapApiUsed: false;
  readonly defaultProjection: 'globe-3d';
  readonly defaultView: 'globe-3d';
  readonly foundryCompatibleViews: readonly ['globe-3d', 'map', 'vertex', 'object-view'];
  readonly commercialOkOnly: true;
  readonly ncBulkExcluded: true;
}

export interface KinyuHojinMapKpis {
  readonly mappedPointsTotal: number;
  readonly mappedPointsByLayer: Readonly<Record<MapPointLayerId, number>>;
  readonly arcsTotal: number;
  readonly arcsResolved: number;
  readonly arcsBlocked: number;
  readonly unmappedRecordsTotal: number;
  readonly unmappedEntityCountSum: number;
  readonly paymentRailsCount: number;
  readonly paymentRailsSanctionedCount: number;
  readonly paymentRailsUnverifiedCount: number;
  readonly requiresOwnerCount: number;
  readonly epistemicCounts: Readonly<Record<EpistemicStatus, number>>;
  readonly hypothesesCount: number;
}

export interface KinyuHojinMapProvenance {
  readonly itonamiCommit: string;
  readonly apexCommit: string;
  readonly kinyuKessaiOntologyCid: string | null;
  readonly hojinChishikiOntologyCid: string | null;
  readonly baseMapBlockCid: string;
  readonly baseMapSourceUrl: string;
  readonly baseMapGunzipSha256: string;
  readonly baseMapReceiptRequestId: string;
  readonly naturalEarthLandSha256: string;
  readonly naturalEarthBordersSha256: string;
  readonly naturalEarthLicense: 'Public-Domain-CC0';
  readonly wave13gaMeasuredRatio: number | null;
  readonly wave13gaMeasuredCollected: number | null;
  readonly wave13gaMeasuredOfficial: number | null;
  readonly wave13gaMeasuredAt: string | null;
  readonly murakumoReceiptPath: string;
  readonly murakumoReceiptSha256?: string;
  readonly murakumoPromptSha256: string | null;
  readonly track1Wave2?: Track1Wave2Provenance;
  readonly track2Wave3?: Track2Wave3Provenance;
  readonly hojinWave4?: HojinWave4Provenance;
  readonly shijoWave2?: ShijoWave2Provenance;
  readonly lodScale?: LodScaleMeta;
  readonly sources: readonly ProvenanceSourceEntry[];
}

export interface KinyuHojinMapDataset {
  readonly schemaVersion: typeof KINYU_HOJIN_MAP_SCHEMA_VERSION;
  readonly generatedAtUtc: string;
  readonly datasetSha256: string;
  readonly guards: KinyuHojinMapGuards;
  readonly provenance: KinyuHojinMapProvenance;
  readonly kpis: KinyuHojinMapKpis;
  readonly points: readonly KinyuHojinMapPoint[];
  readonly arcs: readonly KinyuHojinMapArc[];
  readonly unmapped: readonly UnmappedEntityRecord[];
  readonly hypotheses: readonly MurakumoHypothesisRecord[];
  readonly trackOverlays: TrackOverlayStatus;
}

export interface WorldGeometry {
  readonly projection: 'natural-earth-1';
  readonly width: number;
  readonly height: number;
  readonly landPaths: readonly string[];
  readonly borderPaths: readonly string[];
  readonly license: 'Public-Domain-CC0';
  readonly baseMapBlockCid: string;
  readonly source: 'Yataverse /ipfs/bafkreieif7bmrdeglutkvsqaycc7cjlss2ueyx2fjd6f3srzd47el336tq (AWAI-3464 Natural Earth 50m CC0)';
}

export type FoundryViewMode = 'globe-3d' | 'map' | 'vertex' | 'object-view';

export function objectRidForPoint(pt: KinyuHojinMapPoint): string {
  const safeId = pt.id.replace(/[^a-zA-Z0-9._-]/g, '-');
  return `ri.ontology.yataverse.kinyu-hojin-map.${pt.layer}.${safeId}`;
}

export function objectRidForArc(arc: KinyuHojinMapArc): string {
  const safeId = arc.id.replace(/[^a-zA-Z0-9._-]/g, '-');
  return `ri.ontology.yataverse.kinyu-hojin-map.corridor.${safeId}`;
}

export interface MapLayerMeta {
  readonly id: MapLayerId;
  readonly labelEn: string;
  readonly labelJa: string;
  readonly color: string;
  readonly shape: 'circle' | 'diamond' | 'square' | 'dot' | 'arc' | 'bubble';
}

export const MAP_LAYER_META: readonly MapLayerMeta[] = [
  {
    id: 'listed-nonprofits',
    labelEn: 'Listed Companies & Nonprofits',
    labelJa: '上場企業・非営利法人',
    color: '#1d4ed8',
    shape: 'circle',
  },
  {
    id: 'mic-exchanges',
    labelEn: 'Exchanges (ISO 10383 MIC)',
    labelJa: '取引所・市場監査',
    color: '#6d28d9',
    shape: 'diamond',
  },
  {
    id: 'central-banks',
    labelEn: 'Central Banks & Banking',
    labelJa: '中央銀行・銀行監督',
    color: '#15803d',
    shape: 'square',
  },
  {
    id: 'payment-rails',
    labelEn: 'Payment Rails (120 orgs)',
    labelJa: '国際決済網 (120組織)',
    color: '#0f766e',
    shape: 'dot',
  },
  {
    id: 'multihop-corridors',
    labelEn: 'Multi-hop Corridors (4–5 hop)',
    labelJa: '多段ホップ経路 (4–5段)',
    color: '#b93815',
    shape: 'arc',
  },
  {
    id: 'sovereign-macro',
    labelEn: 'Sovereign Debt & Macro',
    labelJa: '国債・マクロ統計',
    color: '#b45309',
    shape: 'bubble',
  },
] as const;

export const EPISTEMIC_META: Readonly<Record<EpistemicStatus, { labelEn: string; labelJa: string; color: string }>> = {
  'observed-primary': { labelEn: 'observed-primary', labelJa: '一次観測済', color: '#15803d' },
  hypothesis: { labelEn: 'hypothesis', labelJa: '仮説・推定', color: '#b45309' },
  unverified: { labelEn: 'unverified', labelJa: '未検証', color: '#57534e' },
  'blocked-license': { labelEn: 'blocked-license', labelJa: '規約・許諾保留', color: '#6d28d9' },
  'sanctioned-blocked': { labelEn: 'sanctioned-blocked', labelJa: '制裁遮断 (Mir)', color: '#b93815' },
};

const EPISTEMIC_SET = new Set<string>(EPISTEMIC_STATUSES);
const PRECISION_SET = new Set<string>(COORD_PRECISIONS);
const POINT_LAYER_SET = new Set<string>(MAP_LAYER_IDS.filter((id) => id !== 'multihop-corridors'));
const DISPOSITION_SET = new Set<string>(AUDIT_DISPOSITIONS);
const REGION_SET = new Set<string>(MAP_REGIONS);

function isMirReference(point: Partial<KinyuHojinMapPoint>): boolean {
  const id = String(point.id ?? '').toLowerCase();
  const name = String(point.name ?? '').toLowerCase();
  return id === 'mir'
    || id === 'rail:mir'
    || id === 'scheme:mir'
    || id === 'payrail:mir'
    || id.endsWith(':mir')
    || name === 'mir'
    || /\bmir\b/.test(name) && /\bnspk|russia|russian|sanction|card\b/.test(name + ' ' + String(point.summary ?? '').toLowerCase());
}

function isValidHttpsUrl(raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function validateMapPoint(point: KinyuHojinMapPoint): string[] {
  const errors: string[] = [];
  if (!point || typeof point !== 'object') return ['point must be an object'];
  if (!point.id || typeof point.id !== 'string') errors.push('missing id');
  if (!point.name || typeof point.name !== 'string') errors.push(`${point.id}: missing name`);
  if (!POINT_LAYER_SET.has(point.layer)) errors.push(`${point.id}: invalid layer "${String(point.layer)}"`);
  if (!DISPOSITION_SET.has(point.disposition)) errors.push(`${point.id}: invalid disposition "${String(point.disposition)}"`);
  if (!REGION_SET.has(point.region)) errors.push(`${point.id}: invalid region "${String(point.region)}"`);
  if (!Number.isFinite(point.lat) || point.lat < -90 || point.lat > 90) {
    errors.push(`${point.id}: lat out of range (${String(point.lat)})`);
  }
  if (!Number.isFinite(point.lon) || point.lon < -180 || point.lon > 180) {
    errors.push(`${point.id}: lon out of range (${String(point.lon)})`);
  }
  if (!PRECISION_SET.has(point.coordPrecision)) {
    errors.push(`${point.id}: invalid coordPrecision "${String(point.coordPrecision)}"`);
  }
  if (!isValidHttpsUrl(point.sourceUrl)) {
    errors.push(`${point.id}: sourceUrl must be a non-empty https:// URL`);
  }
  if (!EPISTEMIC_SET.has(point.epistemicStatus)) {
    errors.push(`${point.id}: invalid epistemicStatus "${String(point.epistemicStatus)}"`);
  }
  if (isMirReference(point)) {
    if (point.epistemicStatus !== 'sanctioned-blocked') {
      errors.push(`${point.id}: Mir must have epistemicStatus "sanctioned-blocked"`);
    }
    if (!point.sanctionedBlocked) {
      errors.push(`${point.id}: Mir must have sanctionedBlocked=true`);
    }
    if (!point.requiresOwner) {
      errors.push(`${point.id}: Mir must have requiresOwner=true`);
    }
  }
  if (point.epistemicStatus === 'sanctioned-blocked' && !point.sanctionedBlocked) {
    errors.push(`${point.id}: sanctioned-blocked point must set sanctionedBlocked=true`);
  }
  if (point.collectedRows !== null && (!Number.isFinite(point.collectedRows) || point.collectedRows < 0)) {
    errors.push(`${point.id}: collectedRows must be null or non-negative finite number`);
  }
  if (point.officialDenominator !== null && (!Number.isFinite(point.officialDenominator) || point.officialDenominator < 0)) {
    errors.push(`${point.id}: officialDenominator must be null or non-negative finite number`);
  }
  return errors;
}

export function validateMapArc(arc: KinyuHojinMapArc): string[] {
  const errors: string[] = [];
  if (!arc.id || typeof arc.id !== 'string') errors.push('arc missing id');
  if (!Number.isFinite(arc.fromLat) || arc.fromLat < -90 || arc.fromLat > 90) errors.push(`${arc.id}: bad fromLat`);
  if (!Number.isFinite(arc.fromLon) || arc.fromLon < -180 || arc.fromLon > 180) errors.push(`${arc.id}: bad fromLon`);
  if (!Number.isFinite(arc.toLat) || arc.toLat < -90 || arc.toLat > 90) errors.push(`${arc.id}: bad toLat`);
  if (!Number.isFinite(arc.toLon) || arc.toLon < -180 || arc.toLon > 180) errors.push(`${arc.id}: bad toLon`);
  if (!isValidHttpsUrl(arc.sourceUrl)) errors.push(`${arc.id}: sourceUrl must be https://`);
  if (!EPISTEMIC_SET.has(arc.epistemicStatus)) errors.push(`${arc.id}: invalid epistemicStatus`);
  if (/mir/i.test(arc.id + ' ' + arc.chainId + ' ' + arc.nodeSequence.join(' '))) {
    if (arc.epistemicStatus !== 'sanctioned-blocked' || arc.resolved !== false) {
      errors.push(`${arc.id}: Mir arc must remain sanctioned-blocked and resolved=false`);
    }
  }
  return errors;
}

export function computeMapKpis(
  points: readonly KinyuHojinMapPoint[],
  arcs: readonly KinyuHojinMapArc[],
  unmapped: readonly UnmappedEntityRecord[],
  hypotheses: readonly MurakumoHypothesisRecord[],
): KinyuHojinMapKpis {
  const mappedPointsByLayer: Record<MapPointLayerId, number> = {
    'listed-nonprofits': 0,
    'mic-exchanges': 0,
    'central-banks': 0,
    'payment-rails': 0,
    'sovereign-macro': 0,
  };
  const epistemicCounts: Record<EpistemicStatus, number> = {
    'observed-primary': 0,
    hypothesis: 0,
    unverified: 0,
    'blocked-license': 0,
    'sanctioned-blocked': 0,
  };
  let paymentRailsSanctionedCount = 0;
  let paymentRailsUnverifiedCount = 0;
  let requiresOwnerCount = 0;
  for (const pt of points) {
    mappedPointsByLayer[pt.layer] += 1;
    epistemicCounts[pt.epistemicStatus] += 1;
    if (pt.requiresOwner) requiresOwnerCount += 1;
    if (pt.layer === 'payment-rails') {
      if (pt.sanctionedBlocked) paymentRailsSanctionedCount += 1;
      if (pt.epistemicStatus === 'unverified') paymentRailsUnverifiedCount += 1;
    }
  }
  let arcsResolved = 0;
  let arcsBlocked = 0;
  for (const arc of arcs) {
    if (arc.epistemicStatus === 'sanctioned-blocked' || arc.blockedReason === 'sanctioned-blocked') {
      arcsBlocked += 1;
    } else if (arc.resolved) {
      arcsResolved += 1;
    }
  }
  let unmappedEntityCountSum = 0;
  for (const rec of unmapped) {
    if (rec.entityCount !== null && Number.isFinite(rec.entityCount)) {
      unmappedEntityCountSum += rec.entityCount;
    }
  }
  return {
    mappedPointsTotal: points.length,
    mappedPointsByLayer,
    arcsTotal: arcs.length,
    arcsResolved,
    arcsBlocked,
    unmappedRecordsTotal: unmapped.length,
    unmappedEntityCountSum,
    paymentRailsCount: mappedPointsByLayer['payment-rails'],
    paymentRailsSanctionedCount,
    paymentRailsUnverifiedCount,
    requiresOwnerCount,
    epistemicCounts,
    hypothesesCount: hypotheses.length,
  };
}

export interface TrackPointsOverlay {
  readonly track: 'awai4714' | 'awai4716';
  readonly points?: readonly KinyuHojinMapPoint[];
  readonly arcs?: readonly KinyuHojinMapArc[];
  readonly unmapped?: readonly UnmappedEntityRecord[];
}

export function mergeTrackPointsOverlay(
  base: KinyuHojinMapDataset,
  overlay: TrackPointsOverlay,
): KinyuHojinMapDataset {
  const incomingPoints = overlay.points ?? [];
  const incomingArcs = overlay.arcs ?? [];
  const incomingUnmapped = overlay.unmapped ?? [];
  for (const pt of incomingPoints) {
    const errs = validateMapPoint(pt);
    if (errs.length > 0) {
      throw new Error(`Invalid overlay point from ${overlay.track}: ${errs.join('; ')}`);
    }
  }
  for (const arc of incomingArcs) {
    const errs = validateMapArc(arc);
    if (errs.length > 0) {
      throw new Error(`Invalid overlay arc from ${overlay.track}: ${errs.join('; ')}`);
    }
  }
  const pointMap = new Map<string, KinyuHojinMapPoint>();
  for (const pt of base.points) pointMap.set(pt.id, pt);
  for (const pt of incomingPoints) pointMap.set(pt.id, pt);

  const arcMap = new Map<string, KinyuHojinMapArc>();
  for (const arc of base.arcs) arcMap.set(arc.id, arc);
  for (const arc of incomingArcs) arcMap.set(arc.id, arc);

  const unmappedMap = new Map<string, UnmappedEntityRecord>();
  for (const rec of base.unmapped) unmappedMap.set(rec.id, rec);
  for (const rec of incomingUnmapped) unmappedMap.set(rec.id, rec);

  const points = [...pointMap.values()];
  const arcs = [...arcMap.values()];
  const unmapped = [...unmappedMap.values()];
  const trackOverlays: TrackOverlayStatus = {
    ...base.trackOverlays,
    [overlay.track]: 'merged',
  };
  return {
    ...base,
    points,
    arcs,
    unmapped,
    kpis: computeMapKpis(points, arcs, unmapped, base.hypotheses),
    trackOverlays,
  };
}

export { KINYU_HOJIN_MAP_DATA } from './map-data.generated.mts';
export { WORLD_GEOMETRY } from './world-geometry.generated.mts';
