// Kensho L0 Earth Surface 3D _GlobeView Projection (codex:AWAI-4761 / parent AWAI-4721).
//
// Strictly complies with the cosmic-twin scale-gated lazy LOD policy
// (ontology/cosmic-frame/cosmic-ephemeris.mts):
//   - ONLY computes at scale L0 ('earth' / 'ITRF-WGS84').
//   - Returns an empty/uncomputed sentinel for L1-L4 BEFORE accessing bundle or hooks,
//     guaranteeing zero wasted compute and zero lazy loader invocations.
//   - Zero external map/astronomy APIs, zero network calls, zero verdict/guilt scores.
//
// Data != Authority: proposalOnly=true, grantsAuthority=false, dataEqualsAuthority=false,
// piiExcluded=true, r2Used=false.
import {
  COSMIC_REFERENCE_FRAMES,
  COSMIC_SCALES,
  shouldComputeScale,
  type CosmicScaleId,
} from '../../ontology/cosmic-frame/cosmic-ephemeris.mts';
import { normalizeCatalogScaleToken } from '../../ontology/cosmic-frame/cosmic-catalog-manifest.mts';
import {
  DEFAULT_EARTH_MAP_PROJECTION,
  type EarthMapProjectionMode,
} from '../../web/src/earth-map/projection-mode.mts';
import {
  KENSHO_ONTOLOGY_ID,
  KENSHO_SCHEMA_VERSION,
  assertNoForbiddenVerdictFields,
  canonicalJsonStringify,
  sha256Prefixed,
  validateGeoRefs,
  validateKenshoBundle,
  validateSourceRefs,
  type KenshoBundle,
  type KenshoDisagreement,
  type KenshoFinding,
  type KenshoGeoRef,
  type KenshoSeverityBand,
  type KenshoSourceClaim,
  type KenshoSourceRef,
  type ValidationIssue,
} from '../ontology/kensho-schema.mts';

export const KENSHO_GLOBE_PROJECTION_SCHEMA = 'awai.kensho.l0-globe-projection.v1' as const;
export const KENSHO_GLOBE_ACTIVE_SCALE = 'earth' as const;
export const KENSHO_GLOBE_SKIPPED_SCALES: readonly CosmicScaleId[] = Object.freeze([
  'earth-moon',
  'solar-system',
  'milky-way',
  'cosmos',
] as const);
export const KENSHO_GLOBE_COMPUTE_MODULES: readonly string[] = Object.freeze([
  'kensho-l0-validate',
  'kensho-l0-points',
  'kensho-l0-arcs',
  'kensho-l0-digest',
] as const);

const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;
const COORD_EPSILON = 1e-5;

const SEVERITY_RADIUS_PIXELS: Readonly<Record<KenshoSeverityBand, number>> = Object.freeze({
  low: 5,
  moderate: 7,
  elevated: 9.5,
  high: 12,
});

export interface KenshoGlobePointVisualHint {
  readonly layer: 'ScatterplotLayer';
  readonly radiusPixels: number;
  readonly styleToken: 'hypothesis-ring' | 'disagreement-marker';
  readonly clusterIndex: number;
  readonly clusterSize: number;
}

export interface KenshoGlobePoint {
  readonly id: string;
  readonly objectType: 'KenshoFinding';
  readonly rid: string;
  readonly findingId: string;
  readonly disagreementId: string;
  readonly detectorKind: string;
  readonly entityCode: string;
  readonly indicatorCode: string;
  readonly period: string;
  readonly title: string;
  readonly description: string;
  readonly severityBand: KenshoSeverityBand;
  readonly position: readonly [number, number];
  readonly lat: number;
  readonly lon: number;
  readonly countryIso3: string | null;
  readonly geoLabel: string | null;
  readonly ecefUnit: readonly [number, number, number];
  readonly geoRefs: readonly KenshoGeoRef[];
  readonly epistemicStatus: 'hypothesis' | 'disagreement';
  readonly sourceRefs: readonly KenshoSourceRef[];
  readonly falsificationCriteria: readonly string[];
  readonly competingBenignExplanations: readonly string[];
  readonly claimIds: readonly string[];
  readonly deltaAbs: number | null;
  readonly deltaRelPct: number | null;
  readonly visualHint: KenshoGlobePointVisualHint;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly fullTextBytesHeld: number;
}

export interface KenshoGlobeArcVisualHint {
  readonly layer: 'ArcLayer';
  readonly heightScale: number;
}

export interface KenshoGlobeArc {
  readonly id: string;
  readonly arcKind: 'cross-location-disagreement' | 'shared-indicator-comparison';
  readonly indicatorCode: string;
  readonly detectorKind: string;
  readonly period: string;
  readonly sourceFindingId: string;
  readonly targetFindingId: string;
  readonly sourceEntityCode: string;
  readonly targetEntityCode: string;
  readonly sourcePosition: readonly [number, number];
  readonly targetPosition: readonly [number, number];
  readonly distanceKm: number;
  readonly greatCircle: true;
  readonly geoRefs: readonly [KenshoGeoRef, KenshoGeoRef];
  readonly epistemicStatus: 'hypothesis' | 'disagreement';
  readonly sourceRefs: readonly KenshoSourceRef[];
  readonly falsificationCriteria: readonly string[];
  readonly visualHint: KenshoGlobeArcVisualHint;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly fullTextBytesHeld: number;
}

export interface KenshoGlobeComputeBudgetReceipt {
  readonly activeScale: CosmicScaleId;
  readonly targetScale: 'earth';
  readonly computed: boolean;
  readonly computedModules: readonly string[];
  readonly skippedModules: readonly string[];
  readonly itemsProcessed: number;
  readonly computeDurationMs: number;
}

export interface KenshoGlobeGuardrails {
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly durableObjectsUsed: false;
  readonly fullTextBytesHeld: number;
  readonly externalApisUsed: false;
  readonly externalHosts: readonly [];
}

export interface KenshoGlobeInitialViewState {
  readonly longitude: number;
  readonly latitude: number;
  readonly zoom: number;
  readonly resolution: number;
}

export interface KenshoGlobeSummary {
  readonly pointCount: number;
  readonly arcCount: number;
  readonly unanchoredCount: number;
  readonly countryCount: number;
  readonly detectorKinds: readonly string[];
}

export interface KenshoGlobeSkippedResult {
  readonly schemaVersion: typeof KENSHO_GLOBE_PROJECTION_SCHEMA;
  readonly kenshoSchemaVersion: typeof KENSHO_SCHEMA_VERSION;
  readonly status: 'skipped-inactive-scale';
  readonly computed: false;
  readonly scale: Exclude<CosmicScaleId, 'earth'>;
  readonly scaleLevel: 1 | 2 | 3 | 4;
  readonly frameId: string;
  readonly projectionMode: EarthMapProjectionMode;
  readonly deckView: '_GlobeView' | 'MapView';
  readonly reason: string;
  readonly points: readonly [];
  readonly arcs: readonly [];
  readonly unanchoredFindingIds: readonly [];
  readonly initialViewState: null;
  readonly summary: KenshoGlobeSummary;
  readonly computeBudgetReceipt: KenshoGlobeComputeBudgetReceipt;
  readonly guardrails: KenshoGlobeGuardrails;
  readonly projectionDigest: null;
}

export interface KenshoGlobeProjectedResult {
  readonly schemaVersion: typeof KENSHO_GLOBE_PROJECTION_SCHEMA;
  readonly kenshoSchemaVersion: typeof KENSHO_SCHEMA_VERSION;
  readonly status: 'projected';
  readonly computed: true;
  readonly scale: 'earth';
  readonly scaleLevel: 0;
  readonly frameId: 'ITRF-WGS84';
  readonly projectionMode: EarthMapProjectionMode;
  readonly deckView: '_GlobeView' | 'MapView';
  readonly points: readonly KenshoGlobePoint[];
  readonly arcs: readonly KenshoGlobeArc[];
  readonly unanchoredFindingIds: readonly string[];
  readonly initialViewState: KenshoGlobeInitialViewState;
  readonly summary: KenshoGlobeSummary;
  readonly computeBudgetReceipt: KenshoGlobeComputeBudgetReceipt;
  readonly guardrails: KenshoGlobeGuardrails;
  readonly projectionDigest: string;
}

export type KenshoGlobeProjectionResult =
  | KenshoGlobeSkippedResult
  | KenshoGlobeProjectedResult;

export interface KenshoGlobeProjectionHooks {
  readonly onProjectStart?: () => void;
  readonly onPointProject?: (findingId: string) => void;
  readonly onArcProject?: (arcId: string) => void;
}

export interface ProjectKenshoGlobeViewInput {
  readonly scale: string;
  readonly bundle?: KenshoBundle;
  readonly getBundle?: () => KenshoBundle;
  readonly projectionMode?: EarthMapProjectionMode;
  readonly hooks?: KenshoGlobeProjectionHooks;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function nowPerfMs(): number {
  if (typeof globalThis.performance?.now === 'function') {
    return globalThis.performance.now();
  }
  return Date.now();
}

function latLonToEcefUnit(lat: number, lon: number): readonly [number, number, number] {
  const latRad = lat * DEG_TO_RAD;
  const lonRad = lon * DEG_TO_RAD;
  const cosLat = Math.cos(latRad);
  return Object.freeze([
    roundTo(cosLat * Math.cos(lonRad), 6),
    roundTo(cosLat * Math.sin(lonRad), 6),
    roundTo(Math.sin(latRad), 6),
  ] as const);
}

function haversineDistanceKm(a: KenshoGeoRef, b: KenshoGeoRef): number {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLon = (b.lon - a.lon) * DEG_TO_RAD;
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  const c = 2 * Math.atan2(Math.sqrt(Math.min(1, h)), Math.sqrt(Math.max(0, 1 - h)));
  return roundTo(EARTH_RADIUS_KM * c, 1);
}

function coordsDiffer(a: KenshoGeoRef, b: KenshoGeoRef): boolean {
  return Math.abs(a.lat - b.lat) > COORD_EPSILON || Math.abs(a.lon - b.lon) > COORD_EPSILON;
}

function dedupeGeoRefs(lists: readonly (readonly KenshoGeoRef[] | undefined)[]): KenshoGeoRef[] {
  const seen = new Set<string>();
  const out: KenshoGeoRef[] = [];
  for (const list of lists) {
    for (const ref of list ?? []) {
      const key = `${ref.lat}|${ref.lon}|${ref.countryIso3 ?? ''}|${ref.label ?? ''}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ ...ref });
      }
    }
  }
  return out;
}

function dedupeSourceRefs(lists: readonly (readonly KenshoSourceRef[])[]): KenshoSourceRef[] {
  const seen = new Set<string>();
  const out: KenshoSourceRef[] = [];
  for (const list of lists) {
    for (const ref of list) {
      const key = `${ref.url}|${ref.sha256}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ ...ref });
      }
    }
  }
  return out.sort((a, b) => compareStrings(`${a.url}|${a.sha256}`, `${b.url}|${b.sha256}`));
}

function dedupeStrings(lists: readonly (readonly string[])[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (!seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
  }
  return out;
}

function resolveFindingGeoRefs(
  finding: KenshoFinding,
  disagreement: KenshoDisagreement | undefined,
  claimById: Map<string, KenshoSourceClaim>,
): KenshoGeoRef[] {
  if (finding.geoRefs && finding.geoRefs.length > 0) {
    return finding.geoRefs.map((ref) => ({ ...ref }));
  }
  if (disagreement?.geoRefs && disagreement.geoRefs.length > 0) {
    return disagreement.geoRefs.map((ref) => ({ ...ref }));
  }
  const claimLists = finding.claimIds.map((id) => claimById.get(id)?.geoRefs);
  return dedupeGeoRefs(claimLists);
}

function computeInitialViewState(points: readonly KenshoGlobePoint[]): KenshoGlobeInitialViewState {
  if (points.length === 0) {
    return Object.freeze({
      longitude: 139.6503,
      latitude: 35.6762,
      zoom: 1.5,
      resolution: 10,
    });
  }
  let sumX = 0;
  let sumY = 0;
  let sumLat = 0;
  for (const p of points) {
    const lonRad = p.lon * DEG_TO_RAD;
    sumX += Math.cos(lonRad);
    sumY += Math.sin(lonRad);
    sumLat += p.lat;
  }
  const meanLon =
    Math.hypot(sumX, sumY) > 1e-6
      ? (Math.atan2(sumY, sumX) * 180) / Math.PI
      : points[0].lon;
  const meanLat = Math.max(-85, Math.min(85, sumLat / points.length));
  return Object.freeze({
    longitude: roundTo(meanLon, 4),
    latitude: roundTo(meanLat, 4),
    zoom: 1.5,
    resolution: 10,
  });
}

function computeProjectionDigestPayload(result: {
  schemaVersion: typeof KENSHO_GLOBE_PROJECTION_SCHEMA;
  scale: 'earth';
  scaleLevel: 0;
  frameId: 'ITRF-WGS84';
  projectionMode: EarthMapProjectionMode;
  deckView: '_GlobeView' | 'MapView';
  points: readonly KenshoGlobePoint[];
  arcs: readonly KenshoGlobeArc[];
  unanchoredFindingIds: readonly string[];
  initialViewState: KenshoGlobeInitialViewState;
  summary: KenshoGlobeSummary;
  guardrails: KenshoGlobeGuardrails;
}): string {
  return sha256Prefixed(canonicalJsonStringify(result));
}

function bundleTotalFullTextBytes(bundle: KenshoBundle): number {
  let total = 0;
  for (const c of bundle.claims) total += c.fullTextBytesHeld;
  for (const d of bundle.disagreements) total += d.fullTextBytesHeld;
  for (const f of bundle.findings) total += f.fullTextBytesHeld;
  for (const p of bundle.allocationPlans) total += p.fullTextBytesHeld;
  return total;
}

/** Normalizes strict cosmic scale tokens ('earth'|'L0', ..., 'cosmos'|'L4'). */
export function normalizeKenshoGlobeScale(raw: string): CosmicScaleId | null {
  return normalizeCatalogScaleToken(raw);
}

/** Returns true strictly for L0 Earth surface ('earth' / 'L0'). */
export function isKenshoGlobeScaleActive(scale: string): boolean {
  const norm = normalizeKenshoGlobeScale(scale);
  return norm !== null && shouldComputeScale(norm, KENSHO_GLOBE_ACTIVE_SCALE);
}

/**
 * Scale-gated L0 Earth surface projection for deck.gl 3D _GlobeView.
 *
 * When scale is L1-L4, returns an empty/uncomputed sentinel IMMEDIATELY without
 * invoking getBundle, inspecting bundle, or running any projection hook or loop.
 */
export function projectKenshoGlobeView(
  input: ProjectKenshoGlobeViewInput,
): KenshoGlobeProjectionResult {
  const resolvedScale = normalizeKenshoGlobeScale(input.scale);
  if (!resolvedScale) {
    throw new Error(`kensho-globe-invalid-scale: unsupported scale "${String(input.scale)}"`);
  }

  const projectionMode: EarthMapProjectionMode = input.projectionMode ?? DEFAULT_EARTH_MAP_PROJECTION;
  const deckView: '_GlobeView' | 'MapView' = projectionMode === 'globe' ? '_GlobeView' : 'MapView';
  const frame = COSMIC_REFERENCE_FRAMES[resolvedScale];

  // Strict scale-gated lazy LOD short-circuit: ZERO bundle access & ZERO compute for L1-L4.
  if (resolvedScale !== KENSHO_GLOBE_ACTIVE_SCALE || !shouldComputeScale(resolvedScale, KENSHO_GLOBE_ACTIVE_SCALE)) {
    const skippedScale = resolvedScale as Exclude<CosmicScaleId, 'earth'>;
    const skippedGuardrails: KenshoGlobeGuardrails = Object.freeze({
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      piiExcluded: true,
      r2Used: false,
      durableObjectsUsed: false,
      fullTextBytesHeld: 0,
      externalApisUsed: false,
      externalHosts: Object.freeze([] as const),
    });
    return Object.freeze({
      schemaVersion: KENSHO_GLOBE_PROJECTION_SCHEMA,
      kenshoSchemaVersion: KENSHO_SCHEMA_VERSION,
      status: 'skipped-inactive-scale' as const,
      computed: false as const,
      scale: skippedScale,
      scaleLevel: frame.level as 1 | 2 | 3 | 4,
      frameId: frame.frameId,
      projectionMode,
      deckView,
      reason: `Kensho globe projection is gated to L0 earth (ITRF-WGS84); skipped at ${frame.label} (${skippedScale}).`,
      points: Object.freeze([] as const),
      arcs: Object.freeze([] as const),
      unanchoredFindingIds: Object.freeze([] as const),
      initialViewState: null,
      summary: Object.freeze({
        pointCount: 0,
        arcCount: 0,
        unanchoredCount: 0,
        countryCount: 0,
        detectorKinds: Object.freeze([] as const),
      }),
      computeBudgetReceipt: Object.freeze({
        activeScale: skippedScale,
        targetScale: KENSHO_GLOBE_ACTIVE_SCALE,
        computed: false,
        computedModules: Object.freeze([] as const),
        skippedModules: KENSHO_GLOBE_COMPUTE_MODULES,
        itemsProcessed: 0,
        computeDurationMs: 0,
      }),
      guardrails: skippedGuardrails,
      projectionDigest: null,
    });
  }

  const t0 = nowPerfMs();
  const bundle = input.bundle ?? input.getBundle?.();
  if (!bundle) {
    throw new Error('kensho-globe-missing-bundle: L0 projection requires bundle or getBundle');
  }

  const verdictIssues = assertNoForbiddenVerdictFields(bundle);
  if (verdictIssues.length > 0) {
    throw new Error(
      `kensho-globe-forbidden-field: ${verdictIssues[0].path}: ${verdictIssues[0].message}`,
    );
  }
  const validation = validateKenshoBundle(bundle);
  if (!validation.ok) {
    const summary = validation.issues
      .slice(0, 6)
      .map((i) => `${i.path}: ${i.code} (${i.message})`)
      .join('; ');
    throw new Error(`kensho-globe-invalid-bundle: ${summary}`);
  }

  input.hooks?.onProjectStart?.();

  const claimById = new Map<string, KenshoSourceClaim>();
  for (const claim of validation.value.claims) claimById.set(claim.claimId, claim);
  const disagreementById = new Map<string, KenshoDisagreement>();
  for (const d of validation.value.disagreements) disagreementById.set(d.disagreementId, d);

  const sortedFindings = [...validation.value.findings].sort((a, b) =>
    compareStrings(a.findingId, b.findingId),
  );

  interface AnchoredFindingEntry {
    finding: KenshoFinding;
    disagreement: KenshoDisagreement | undefined;
    geoRefs: KenshoGeoRef[];
    primary: KenshoGeoRef;
    clusterKey: string;
  }

  const anchored: AnchoredFindingEntry[] = [];
  const unanchoredFindingIds: string[] = [];
  const clusterCounts = new Map<string, number>();

  for (const finding of sortedFindings) {
    const disagreement = disagreementById.get(finding.disagreementId);
    const geoRefs = resolveFindingGeoRefs(finding, disagreement, claimById);
    if (geoRefs.length === 0) {
      unanchoredFindingIds.push(finding.findingId);
      continue;
    }
    const primary = geoRefs[0];
    const clusterKey = `${primary.lat}|${primary.lon}`;
    clusterCounts.set(clusterKey, (clusterCounts.get(clusterKey) ?? 0) + 1);
    anchored.push({ finding, disagreement, geoRefs, primary, clusterKey });
  }

  const clusterCursor = new Map<string, number>();
  const points: KenshoGlobePoint[] = [];
  const pointByFindingId = new Map<string, KenshoGlobePoint>();

  for (const entry of anchored) {
    const { finding, disagreement, geoRefs, primary, clusterKey } = entry;
    const clusterIndex = clusterCursor.get(clusterKey) ?? 0;
    clusterCursor.set(clusterKey, clusterIndex + 1);
    const clusterSize = clusterCounts.get(clusterKey) ?? 1;

    const point: KenshoGlobePoint = Object.freeze({
      id: `pt-${finding.findingId}`,
      objectType: 'KenshoFinding' as const,
      rid: `ri.ontology.yataverse.${KENSHO_ONTOLOGY_ID}.finding.${finding.findingId}`,
      findingId: finding.findingId,
      disagreementId: finding.disagreementId,
      detectorKind: finding.detectorKind,
      entityCode: finding.entityCode,
      indicatorCode: finding.indicatorCode,
      period: finding.period,
      title: finding.title,
      description: finding.description,
      severityBand: finding.severityBand,
      position: Object.freeze([primary.lon, primary.lat] as const),
      lat: primary.lat,
      lon: primary.lon,
      countryIso3: primary.countryIso3 ?? null,
      geoLabel: primary.label ?? null,
      ecefUnit: latLonToEcefUnit(primary.lat, primary.lon),
      geoRefs: Object.freeze(geoRefs.map((g) => Object.freeze({ ...g }))),
      epistemicStatus: finding.epistemicStatus,
      sourceRefs: Object.freeze(finding.sourceRefs.map((s) => Object.freeze({ ...s }))),
      falsificationCriteria: Object.freeze([...finding.falsificationCriteria]),
      competingBenignExplanations: Object.freeze([...finding.competingBenignExplanations]),
      claimIds: Object.freeze([...finding.claimIds]),
      deltaAbs: disagreement?.deltaAbs ?? null,
      deltaRelPct: disagreement?.deltaRelPct ?? null,
      visualHint: Object.freeze({
        layer: 'ScatterplotLayer' as const,
        radiusPixels: SEVERITY_RADIUS_PIXELS[finding.severityBand],
        styleToken:
          finding.epistemicStatus === 'hypothesis'
            ? ('hypothesis-ring' as const)
            : ('disagreement-marker' as const),
        clusterIndex,
        clusterSize,
      }),
      proposalOnly: true as const,
      grantsAuthority: false as const,
      dataEqualsAuthority: false as const,
      piiExcluded: true as const,
      r2Used: false as const,
      fullTextBytesHeld: finding.fullTextBytesHeld,
    });
    points.push(point);
    pointByFindingId.set(finding.findingId, point);
    input.hooks?.onPointProject?.(finding.findingId);
  }

  const arcMap = new Map<string, KenshoGlobeArc>();

  // 1. Cross-location disagreement arcs (when left & right claims carry distinct coordinates).
  for (const entry of anchored) {
    const { finding, disagreement } = entry;
    if (!disagreement || !disagreement.rightClaimId) continue;
    const leftClaim = claimById.get(disagreement.leftClaimId);
    const rightClaim = claimById.get(disagreement.rightClaimId);
    const leftGeo = leftClaim?.geoRefs?.[0];
    const rightGeo = rightClaim?.geoRefs?.[0];
    if (!leftGeo || !rightGeo || !coordsDiffer(leftGeo, rightGeo)) continue;

    const leftKey = `${leftGeo.countryIso3 ?? ''}|${leftGeo.lat}|${leftGeo.lon}`;
    const rightKey = `${rightGeo.countryIso3 ?? ''}|${rightGeo.lat}|${rightGeo.lon}`;
    const [srcGeo, dstGeo, srcClaim, dstClaim] =
      compareStrings(leftKey, rightKey) <= 0
        ? [leftGeo, rightGeo, leftClaim!, rightClaim!]
        : [rightGeo, leftGeo, rightClaim!, leftClaim!];
    const arcId = `arc-xloc-${finding.findingId}`;
    const distanceKm = haversineDistanceKm(srcGeo, dstGeo);
    arcMap.set(
      arcId,
      Object.freeze({
        id: arcId,
        arcKind: 'cross-location-disagreement' as const,
        indicatorCode: finding.indicatorCode,
        detectorKind: finding.detectorKind,
        period: finding.period,
        sourceFindingId: finding.findingId,
        targetFindingId: finding.findingId,
        sourceEntityCode: srcClaim.entityCode,
        targetEntityCode: dstClaim.entityCode,
        sourcePosition: Object.freeze([srcGeo.lon, srcGeo.lat] as const),
        targetPosition: Object.freeze([dstGeo.lon, dstGeo.lat] as const),
        distanceKm,
        greatCircle: true as const,
        geoRefs: Object.freeze([Object.freeze({ ...srcGeo }), Object.freeze({ ...dstGeo })] as const),
        epistemicStatus: finding.epistemicStatus,
        sourceRefs: Object.freeze(
          dedupeSourceRefs([finding.sourceRefs, srcClaim.sourceRefs, dstClaim.sourceRefs]).map((s) =>
            Object.freeze({ ...s }),
          ),
        ),
        falsificationCriteria: Object.freeze([...finding.falsificationCriteria]),
        visualHint: Object.freeze({
          layer: 'ArcLayer' as const,
          heightScale: Math.min(0.45, Math.max(0.12, roundTo(distanceKm / 20_000, 3))),
        }),
        proposalOnly: true as const,
        grantsAuthority: false as const,
        dataEqualsAuthority: false as const,
        piiExcluded: true as const,
        r2Used: false as const,
        fullTextBytesHeld: finding.fullTextBytesHeld,
      }),
    );
  }

  // 2. Shared-indicator comparison arcs connecting findings at distinct coordinates.
  const byIndicatorDetector = new Map<string, KenshoGlobePoint[]>();
  for (const pt of points) {
    const key = `${pt.indicatorCode}|${pt.detectorKind}`;
    const group = byIndicatorDetector.get(key) ?? [];
    group.push(pt);
    byIndicatorDetector.set(key, group);
  }
  for (const groupKey of [...byIndicatorDetector.keys()].sort(compareStrings)) {
    const group = byIndicatorDetector.get(groupKey)!.sort((a, b) =>
      compareStrings(a.findingId, b.findingId),
    );
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];
        const aGeo = a.geoRefs[0];
        const bGeo = b.geoRefs[0];
        if (!coordsDiffer(aGeo, bGeo)) continue;
        const arcId = `arc-cmp-${a.findingId}__${b.findingId}`;
        if (arcMap.has(arcId)) continue;
        const distanceKm = haversineDistanceKm(aGeo, bGeo);
        const status: 'hypothesis' | 'disagreement' =
          a.epistemicStatus === 'disagreement' || b.epistemicStatus === 'disagreement'
            ? 'disagreement'
            : 'hypothesis';
        arcMap.set(
          arcId,
          Object.freeze({
            id: arcId,
            arcKind: 'shared-indicator-comparison' as const,
            indicatorCode: a.indicatorCode,
            detectorKind: a.detectorKind,
            period: a.period === b.period ? a.period : `${a.period}|${b.period}`,
            sourceFindingId: a.findingId,
            targetFindingId: b.findingId,
            sourceEntityCode: a.entityCode,
            targetEntityCode: b.entityCode,
            sourcePosition: a.position,
            targetPosition: b.position,
            distanceKm,
            greatCircle: true as const,
            geoRefs: Object.freeze([Object.freeze({ ...aGeo }), Object.freeze({ ...bGeo })] as const),
            epistemicStatus: status,
            sourceRefs: Object.freeze(
              dedupeSourceRefs([a.sourceRefs, b.sourceRefs]).map((s) => Object.freeze({ ...s })),
            ),
            falsificationCriteria: Object.freeze(
              dedupeStrings([a.falsificationCriteria, b.falsificationCriteria]),
            ),
            visualHint: Object.freeze({
              layer: 'ArcLayer' as const,
              heightScale: Math.min(0.45, Math.max(0.12, roundTo(distanceKm / 20_000, 3))),
            }),
            proposalOnly: true as const,
            grantsAuthority: false as const,
            dataEqualsAuthority: false as const,
            piiExcluded: true as const,
            r2Used: false as const,
            fullTextBytesHeld: a.fullTextBytesHeld + b.fullTextBytesHeld,
          }),
        );
      }
    }
  }

  const arcs: KenshoGlobeArc[] = [...arcMap.keys()]
    .sort(compareStrings)
    .map((id) => {
      const arc = arcMap.get(id)!;
      input.hooks?.onArcProject?.(id);
      return arc;
    });

  const countries = new Set<string>();
  const detectors = new Set<string>();
  for (const pt of points) {
    if (pt.countryIso3) countries.add(pt.countryIso3);
    detectors.add(pt.detectorKind);
  }

  const initialViewState = computeInitialViewState(points);
  const summary: KenshoGlobeSummary = Object.freeze({
    pointCount: points.length,
    arcCount: arcs.length,
    unanchoredCount: unanchoredFindingIds.length,
    countryCount: countries.size,
    detectorKinds: Object.freeze([...detectors].sort(compareStrings)),
  });
  const guardrails: KenshoGlobeGuardrails = Object.freeze({
    proposalOnly: true as const,
    grantsAuthority: false as const,
    dataEqualsAuthority: false as const,
    piiExcluded: true as const,
    r2Used: false as const,
    durableObjectsUsed: false as const,
    fullTextBytesHeld: bundleTotalFullTextBytes(validation.value),
    externalApisUsed: false as const,
    externalHosts: Object.freeze([] as const),
  });

  const projectionDigest = computeProjectionDigestPayload({
    schemaVersion: KENSHO_GLOBE_PROJECTION_SCHEMA,
    scale: 'earth',
    scaleLevel: 0,
    frameId: 'ITRF-WGS84',
    projectionMode,
    deckView,
    points,
    arcs,
    unanchoredFindingIds,
    initialViewState,
    summary,
    guardrails,
  });

  const computeDurationMs = roundTo(Math.max(0, nowPerfMs() - t0), 3);

  return Object.freeze({
    schemaVersion: KENSHO_GLOBE_PROJECTION_SCHEMA,
    kenshoSchemaVersion: KENSHO_SCHEMA_VERSION,
    status: 'projected' as const,
    computed: true as const,
    scale: 'earth' as const,
    scaleLevel: 0 as const,
    frameId: 'ITRF-WGS84' as const,
    projectionMode,
    deckView,
    points: Object.freeze(points),
    arcs: Object.freeze(arcs),
    unanchoredFindingIds: Object.freeze(unanchoredFindingIds),
    initialViewState,
    summary,
    computeBudgetReceipt: Object.freeze({
      activeScale: 'earth' as const,
      targetScale: 'earth' as const,
      computed: true,
      computedModules: KENSHO_GLOBE_COMPUTE_MODULES,
      skippedModules: Object.freeze([] as const),
      itemsProcessed: points.length + arcs.length,
      computeDurationMs,
    }),
    guardrails,
    projectionDigest,
  });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateItemGovernance(
  item: Record<string, unknown>,
  path: string,
  issues: ValidationIssue[],
): void {
  if (item.proposalOnly !== true) {
    issues.push({ code: 'proposal-only-required', path: `${path}.proposalOnly`, message: 'proposalOnly must be true' });
  }
  if (item.grantsAuthority !== false) {
    issues.push({ code: 'grants-authority-forbidden', path: `${path}.grantsAuthority`, message: 'grantsAuthority must be false' });
  }
  if (item.dataEqualsAuthority !== false) {
    issues.push({ code: 'data-equals-authority-forbidden', path: `${path}.dataEqualsAuthority`, message: 'dataEqualsAuthority must be false' });
  }
  if (item.piiExcluded !== true) {
    issues.push({ code: 'pii-excluded-required', path: `${path}.piiExcluded`, message: 'piiExcluded must be true' });
  }
  if (item.r2Used !== false) {
    issues.push({ code: 'r2-used-forbidden', path: `${path}.r2Used`, message: 'r2Used must be false' });
  }
  if (item.epistemicStatus !== 'hypothesis' && item.epistemicStatus !== 'disagreement') {
    issues.push({
      code: 'invalid-epistemic-status',
      path: `${path}.epistemicStatus`,
      message: 'epistemicStatus must be hypothesis or disagreement',
    });
  }
  if (typeof item.fullTextBytesHeld !== 'number' || !Number.isInteger(item.fullTextBytesHeld) || item.fullTextBytesHeld < 0) {
    issues.push({ code: 'invalid-full-text-bytes', path: `${path}.fullTextBytesHeld`, message: 'fullTextBytesHeld must be a non-negative integer' });
  }
  if (!Array.isArray(item.geoRefs) || item.geoRefs.length === 0) {
    issues.push({ code: 'missing-geo-refs', path: `${path}.geoRefs`, message: 'geoRefs must be non-empty' });
  } else {
    issues.push(...validateGeoRefs(item.geoRefs, `${path}.geoRefs`));
  }
  issues.push(...validateSourceRefs(item.sourceRefs, `${path}.sourceRefs`));
  if (!Array.isArray(item.falsificationCriteria) || item.falsificationCriteria.length === 0) {
    issues.push({
      code: 'missing-falsification-criteria',
      path: `${path}.falsificationCriteria`,
      message: 'falsificationCriteria must be non-empty',
    });
  }
}

/** Fail-closed validator for both L0 projected results and L1-L4 skipped sentinels. */
export function validateKenshoGlobeProjection(
  result: unknown,
): { ok: true; issues: [] } | { ok: false; issues: ValidationIssue[] } {
  if (!isPlainRecord(result)) {
    return {
      ok: false,
      issues: [{ code: 'invalid-projection', path: '$', message: 'projection result must be a plain object' }],
    };
  }
  const issues: ValidationIssue[] = [];
  issues.push(...assertNoForbiddenVerdictFields(result));

  if (result.schemaVersion !== KENSHO_GLOBE_PROJECTION_SCHEMA) {
    issues.push({ code: 'invalid-schema-version', path: 'schemaVersion', message: `expected ${KENSHO_GLOBE_PROJECTION_SCHEMA}` });
  }
  if (result.kenshoSchemaVersion !== KENSHO_SCHEMA_VERSION) {
    issues.push({ code: 'invalid-kensho-schema-version', path: 'kenshoSchemaVersion', message: `expected ${KENSHO_SCHEMA_VERSION}` });
  }

  const guardrails = result.guardrails;
  if (!isPlainRecord(guardrails)) {
    issues.push({ code: 'missing-guardrails', path: 'guardrails', message: 'guardrails object is required' });
  } else {
    if (guardrails.proposalOnly !== true) issues.push({ code: 'proposal-only-required', path: 'guardrails.proposalOnly', message: 'proposalOnly must be true' });
    if (guardrails.grantsAuthority !== false) issues.push({ code: 'grants-authority-forbidden', path: 'guardrails.grantsAuthority', message: 'grantsAuthority must be false' });
    if (guardrails.dataEqualsAuthority !== false) issues.push({ code: 'data-equals-authority-forbidden', path: 'guardrails.dataEqualsAuthority', message: 'dataEqualsAuthority must be false' });
    if (guardrails.piiExcluded !== true) issues.push({ code: 'pii-excluded-required', path: 'guardrails.piiExcluded', message: 'piiExcluded must be true' });
    if (guardrails.r2Used !== false) issues.push({ code: 'r2-used-forbidden', path: 'guardrails.r2Used', message: 'r2Used must be false' });
    if (guardrails.durableObjectsUsed !== false) issues.push({ code: 'durable-objects-forbidden', path: 'guardrails.durableObjectsUsed', message: 'durableObjectsUsed must be false' });
    if (guardrails.externalApisUsed !== false) issues.push({ code: 'external-apis-forbidden', path: 'guardrails.externalApisUsed', message: 'externalApisUsed must be false' });
    if (!Array.isArray(guardrails.externalHosts) || guardrails.externalHosts.length !== 0) {
      issues.push({ code: 'external-hosts-forbidden', path: 'guardrails.externalHosts', message: 'externalHosts must be empty' });
    }
    if (typeof guardrails.fullTextBytesHeld !== 'number' || !Number.isInteger(guardrails.fullTextBytesHeld) || guardrails.fullTextBytesHeld < 0) {
      issues.push({ code: 'invalid-full-text-bytes', path: 'guardrails.fullTextBytesHeld', message: 'fullTextBytesHeld must be a non-negative integer' });
    }
  }

  const receipt = result.computeBudgetReceipt;
  if (!isPlainRecord(receipt)) {
    issues.push({ code: 'missing-receipt', path: 'computeBudgetReceipt', message: 'computeBudgetReceipt is required' });
  }

  if (result.computed === false) {
    if (result.status !== 'skipped-inactive-scale') {
      issues.push({ code: 'invalid-skipped-status', path: 'status', message: 'expected skipped-inactive-scale' });
    }
    if (typeof result.scale !== 'string' || !COSMIC_SCALES.includes(result.scale as CosmicScaleId) || result.scale === 'earth') {
      issues.push({ code: 'invalid-skipped-scale', path: 'scale', message: 'skipped sentinel scale must be L1-L4' });
    }
    if (!Array.isArray(result.points) || result.points.length !== 0) {
      issues.push({ code: 'skipped-points-nonempty', path: 'points', message: 'skipped sentinel must have 0 points' });
    }
    if (!Array.isArray(result.arcs) || result.arcs.length !== 0) {
      issues.push({ code: 'skipped-arcs-nonempty', path: 'arcs', message: 'skipped sentinel must have 0 arcs' });
    }
    if (result.projectionDigest !== null) {
      issues.push({ code: 'skipped-digest-nonnull', path: 'projectionDigest', message: 'skipped sentinel must have null projectionDigest' });
    }
    if (isPlainRecord(receipt) && (receipt.computed !== false || receipt.itemsProcessed !== 0)) {
      issues.push({ code: 'skipped-receipt-invalid', path: 'computeBudgetReceipt', message: 'skipped receipt must report computed=false and itemsProcessed=0' });
    }
    return issues.length === 0 ? { ok: true, issues: [] } : { ok: false, issues };
  }

  if (result.computed !== true || result.status !== 'projected') {
    issues.push({ code: 'invalid-projected-status', path: 'status', message: 'expected status=projected and computed=true' });
  }
  if (result.scale !== 'earth' || result.scaleLevel !== 0 || result.frameId !== 'ITRF-WGS84') {
    issues.push({ code: 'invalid-l0-frame', path: 'scale', message: 'projected result must be L0 earth / ITRF-WGS84' });
  }

  const points = Array.isArray(result.points) ? result.points : [];
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (!isPlainRecord(pt)) {
      issues.push({ code: 'invalid-point', path: `points[${i}]`, message: 'point must be an object' });
      continue;
    }
    validateItemGovernance(pt, `points[${i}]`, issues);
  }

  const arcs = Array.isArray(result.arcs) ? result.arcs : [];
  for (let i = 0; i < arcs.length; i++) {
    const arc = arcs[i];
    if (!isPlainRecord(arc)) {
      issues.push({ code: 'invalid-arc', path: `arcs[${i}]`, message: 'arc must be an object' });
      continue;
    }
    validateItemGovernance(arc, `arcs[${i}]`, issues);
  }

  if (
    isPlainRecord(guardrails)
    && isPlainRecord(result.initialViewState)
    && isPlainRecord(result.summary)
    && Array.isArray(result.unanchoredFindingIds)
  ) {
    const expectedDigest = computeProjectionDigestPayload({
      schemaVersion: KENSHO_GLOBE_PROJECTION_SCHEMA,
      scale: 'earth',
      scaleLevel: 0,
      frameId: 'ITRF-WGS84',
      projectionMode: result.projectionMode as EarthMapProjectionMode,
      deckView: result.deckView as '_GlobeView' | 'MapView',
      points: points as KenshoGlobePoint[],
      arcs: arcs as KenshoGlobeArc[],
      unanchoredFindingIds: result.unanchoredFindingIds as string[],
      initialViewState: result.initialViewState as unknown as KenshoGlobeInitialViewState,
      summary: result.summary as unknown as KenshoGlobeSummary,
      guardrails: guardrails as unknown as KenshoGlobeGuardrails,
    });
    if (result.projectionDigest !== expectedDigest) {
      issues.push({
        code: 'projection-digest-mismatch',
        path: 'projectionDigest',
        message: `expected ${expectedDigest}, got ${String(result.projectionDigest)}`,
      });
    }
  } else {
    issues.push({ code: 'missing-digest-inputs', path: 'projectionDigest', message: 'projection missing fields required for digest verification' });
  }

  return issues.length === 0 ? { ok: true, issues: [] } : { ok: false, issues };
}
