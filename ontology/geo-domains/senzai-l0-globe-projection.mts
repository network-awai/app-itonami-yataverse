// Senzai Wave 2C: Pure L0 Earth-Surface 3D GlobeView Projection
// (codex:AWAI-4821 / parent AWAI-4756 / item:1718).
//
// Strictly gated to `scaleLevel === "L0-earth-surface"` (2026-12-29 Cosmic-Scale Lazy LOD).
// Any non-L0 scaleLevel input or record fails closed immediately.
// Reuses Wave 1 schema/validators (`src/ontology/latent-entity-schema.mts`) and fixture
// (`src/latent-entity/fixture.mts`). Zero external hosts, zero network calls, zero verdict/PII fields.
//
// Node 22/24/26 strip-types compatible (no enum, no namespace, no parameter properties).
import {
  LATENT_ENTITY_ALLOWED_SCALE_LEVEL,
  LATENT_ENTITY_GUARDRAILS,
  LATENT_ENTITY_ONTOLOGY_ID,
  LATENT_ENTITY_ONTOLOGY_RID,
  LATENT_ENTITY_SCHEMA_VERSION,
  assertNoForbiddenVerdictOrPiiFields,
  canonicalJsonStringify,
  sha256Prefixed,
  validateFalsifiersJson,
  validateLatentEntityBundle,
  type LatentDataOrigin,
  type LatentEntityBundle,
  type LatentExtractionMethod,
  type LatentGeoRef,
  type LatentIndicatorKind,
  type LatentRelationKind,
  type LatentTargetDomain,
  type LatentTransitionKind,
  type ProxyObservationSeries,
  type ValidationIssue,
} from '../../src/ontology/latent-entity-schema.mts';
import {
  FIXTURE_RECORDED_AT,
  LATENT_ENTITY_SYNTHETIC_FIXTURE,
  buildLatentEntityFixtureBundle,
} from '../../src/latent-entity/fixture.mts';

export const SENZAI_L0_PROJECTION_SCHEMA = 'awai.senzai.l0-globe-projection.v1' as const;
export const SENZAI_L0_SCALE_LEVEL = LATENT_ENTITY_ALLOWED_SCALE_LEVEL;
export const SENZAI_L0_FRAME_ID = 'ITRF-WGS84' as const;

export const SENZAI_L0_GUARDRAILS = Object.freeze({
  schemaVersion: LATENT_ENTITY_GUARDRAILS.schemaVersion,
  scaleLevel: LATENT_ENTITY_GUARDRAILS.scaleLevel,
  proposalOnly: LATENT_ENTITY_GUARDRAILS.proposalOnly,
  grantsAuthority: LATENT_ENTITY_GUARDRAILS.grantsAuthority,
  dataEqualsAuthority: LATENT_ENTITY_GUARDRAILS.dataEqualsAuthority,
  executionEnabled: LATENT_ENTITY_GUARDRAILS.executionEnabled,
  epistemicStatus: LATENT_ENTITY_GUARDRAILS.epistemicStatus,
  observedPromotion: LATENT_ENTITY_GUARDRAILS.observedPromotion,
  verdictProhibited: LATENT_ENTITY_GUARDRAILS.verdictProhibited,
  singlePrimaryKeyForced: LATENT_ENTITY_GUARDRAILS.singlePrimaryKeyForced,
  piiExcluded: LATENT_ENTITY_GUARDRAILS.piiExcluded,
  fullTextBytesHeld: LATENT_ENTITY_GUARDRAILS.fullTextBytesHeld,
  b2Compatible: LATENT_ENTITY_GUARDRAILS.b2Compatible,
  durableObjectsUsed: LATENT_ENTITY_GUARDRAILS.durableObjectsUsed,
  r2Used: LATENT_ENTITY_GUARDRAILS.r2Used,
  externalApisUsed: false as const,
  externalHosts: Object.freeze([] as const),
});

export type SenzaiL0GlobeGuardrails = typeof SENZAI_L0_GUARDRAILS;

export interface SenzaiGlobeLoadingItem {
  readonly loadingId: string;
  readonly seriesId: string;
  readonly indicatorKind: LatentIndicatorKind;
  readonly areaCode: string | null;
  readonly countryIso3: string | null;
  readonly unit: string | null;
  readonly proxyValue: number | null;
  readonly lagPeriods: number;
  readonly weight: number;
  readonly explainedVarianceShare: number | null;
  readonly dataOrigin: LatentDataOrigin | null;
  readonly validFrom: string;
  readonly validTo: string;
}

export interface SenzaiGlobeEntityLinkItem {
  readonly linkId: string;
  readonly targetDomain: LatentTargetDomain;
  readonly targetEntityId: string;
  readonly relationKind: LatentRelationKind;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotion: 'forbidden';
  readonly promptSha256: string | null;
  readonly evidenceDigest: string;
}

export interface SenzaiGlobeNode {
  readonly id: string;
  readonly latentId: string;
  readonly rid: string;
  readonly label: string;
  readonly domainSummary: string;
  readonly scaleLevel: typeof SENZAI_L0_SCALE_LEVEL;
  readonly lat: number;
  readonly lon: number;
  readonly areaCode: string;
  readonly geoLabel: string;
  readonly position: readonly [number, number];
  readonly ecefUnit: readonly [number, number, number];
  readonly geoRefs: readonly LatentGeoRef[];
  readonly extractionMethod: LatentExtractionMethod;
  readonly relationKind: LatentRelationKind;
  readonly confidence: number | null;
  readonly validFrom: string;
  readonly validTo: string;
  readonly recordedAt: string;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotion: 'forbidden';
  readonly verdictProhibited: true;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly piiExcluded: true;
  readonly fullTextBytesHeld: 0;
  readonly falsifiers: readonly string[];
  readonly dataOrigin: LatentDataOrigin | 'mixed' | 'unmeasured';
  readonly dataOrigins: readonly LatentDataOrigin[];
  readonly loadings: readonly SenzaiGlobeLoadingItem[];
  readonly entityLinks: readonly SenzaiGlobeEntityLinkItem[];
  readonly inputsDigest: string;
  readonly outgoingBranchCount: number;
  readonly incomingBranchCount: number;
}

export interface SenzaiGlobeLineageArc {
  readonly id: string;
  readonly lineageId: string;
  readonly fromLatentId: string;
  readonly toLatentId: string;
  readonly fromLabel: string;
  readonly toLabel: string;
  readonly fromAreaCode: string;
  readonly toAreaCode: string;
  readonly transitionKind: LatentTransitionKind;
  readonly sourcePosition: readonly [number, number];
  readonly targetPosition: readonly [number, number];
  readonly fromLat: number;
  readonly fromLon: number;
  readonly toLat: number;
  readonly toLon: number;
  readonly distanceKm: number;
  readonly sameLocationLoop: boolean;
  readonly greatCircle: true;
  readonly windowFrom: string;
  readonly windowTo: string;
  readonly coassignmentScore: number | null;
  readonly fromBranchCount: number;
  readonly toBranchCount: number;
  readonly singlePrimaryKeyForced: false;
  readonly epistemicStatus: 'hypothesis';
  readonly observedPromotion: 'forbidden';
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly fullTextBytesHeld: 0;
  readonly falsifiers: readonly string[];
  readonly dataOrigin: LatentDataOrigin | 'mixed' | 'unmeasured';
}

export interface SenzaiL0GlobeInitialViewState {
  readonly longitude: number;
  readonly latitude: number;
  readonly zoom: number;
  readonly resolution: number;
}

export interface SenzaiL0GlobeSummary {
  readonly nodeCount: number;
  readonly arcCount: number;
  readonly loadingCount: number;
  readonly entityLinkCount: number;
  readonly splitArcCount: number;
  readonly mergeArcCount: number;
  readonly persistArcCount: number;
  readonly unmeasuredConfidenceCount: number;
  readonly areaCodes: readonly string[];
  readonly transitionKinds: readonly LatentTransitionKind[];
}

export interface SenzaiL0GlobeProjectionResult {
  readonly schemaVersion: typeof SENZAI_L0_PROJECTION_SCHEMA;
  readonly latentEntitySchemaVersion: typeof LATENT_ENTITY_SCHEMA_VERSION;
  readonly ontologyId: typeof LATENT_ENTITY_ONTOLOGY_ID;
  readonly ontologyRid: typeof LATENT_ENTITY_ONTOLOGY_RID;
  readonly scaleLevel: typeof SENZAI_L0_SCALE_LEVEL;
  readonly frameId: typeof SENZAI_L0_FRAME_ID;
  readonly nodes: readonly SenzaiGlobeNode[];
  readonly arcs: readonly SenzaiGlobeLineageArc[];
  readonly initialViewState: SenzaiL0GlobeInitialViewState;
  readonly summary: SenzaiL0GlobeSummary;
  readonly guardrails: SenzaiL0GlobeGuardrails;
  readonly projectionDigest: string;
}

export interface ProjectSenzaiL0GlobeInput {
  readonly scaleLevel?: unknown;
  readonly bundle: LatentEntityBundle;
}

const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;
const COORD_EPSILON = 1e-6;

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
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

function haversineDistanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dLat = (bLat - aLat) * DEG_TO_RAD;
  const dLon = (bLon - aLon) * DEG_TO_RAD;
  const lat1 = aLat * DEG_TO_RAD;
  const lat2 = bLat * DEG_TO_RAD;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  const c = 2 * Math.atan2(Math.sqrt(Math.min(1, h)), Math.sqrt(Math.max(0, 1 - h)));
  return roundTo(EARTH_RADIUS_KM * c, 1);
}

function combineDataOrigins(origins: readonly LatentDataOrigin[]): {
  readonly dataOrigin: LatentDataOrigin | 'mixed' | 'unmeasured';
  readonly dataOrigins: readonly LatentDataOrigin[];
} {
  const unique = [...new Set(origins)].sort(compareStrings);
  if (unique.length === 0) {
    return { dataOrigin: 'unmeasured', dataOrigins: Object.freeze([] as const) };
  }
  if (unique.length === 1) {
    return { dataOrigin: unique[0]!, dataOrigins: Object.freeze(unique) };
  }
  return { dataOrigin: 'mixed', dataOrigins: Object.freeze(unique) };
}

function dedupeStrings(lists: readonly (readonly string[])[]): readonly string[] {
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
  return Object.freeze(out);
}

function computeInitialViewState(nodes: readonly SenzaiGlobeNode[]): SenzaiL0GlobeInitialViewState {
  if (nodes.length === 0) {
    return Object.freeze({
      longitude: 139.6503,
      latitude: 35.6762,
      zoom: 4.5,
      resolution: 10,
    });
  }
  let sumX = 0;
  let sumY = 0;
  let sumLat = 0;
  for (const node of nodes) {
    const lonRad = node.lon * DEG_TO_RAD;
    sumX += Math.cos(lonRad);
    sumY += Math.sin(lonRad);
    sumLat += node.lat;
  }
  const meanLon =
    Math.hypot(sumX, sumY) > 1e-6
      ? (Math.atan2(sumY, sumX) * 180) / Math.PI
      : nodes[0]!.lon;
  const meanLat = Math.max(-85, Math.min(85, sumLat / nodes.length));
  return Object.freeze({
    longitude: roundTo(meanLon, 4),
    latitude: roundTo(meanLat, 4),
    zoom: 4.5,
    resolution: 10,
  });
}

function computeProjectionDigest(payload: {
  readonly schemaVersion: typeof SENZAI_L0_PROJECTION_SCHEMA;
  readonly latentEntitySchemaVersion: typeof LATENT_ENTITY_SCHEMA_VERSION;
  readonly ontologyId: typeof LATENT_ENTITY_ONTOLOGY_ID;
  readonly ontologyRid: typeof LATENT_ENTITY_ONTOLOGY_RID;
  readonly scaleLevel: typeof SENZAI_L0_SCALE_LEVEL;
  readonly frameId: typeof SENZAI_L0_FRAME_ID;
  readonly nodes: readonly SenzaiGlobeNode[];
  readonly arcs: readonly SenzaiGlobeLineageArc[];
  readonly initialViewState: SenzaiL0GlobeInitialViewState;
  readonly summary: SenzaiL0GlobeSummary;
  readonly guardrails: SenzaiL0GlobeGuardrails;
}): string {
  return sha256Prefixed(canonicalJsonStringify(payload));
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Fail-closed L0-earth-surface gate (2026-12-29 Cosmic-Scale Lazy LOD directive). */
export function assertSenzaiL0ScaleLevel(
  scaleLevel: unknown,
): asserts scaleLevel is typeof SENZAI_L0_SCALE_LEVEL {
  if (scaleLevel !== SENZAI_L0_SCALE_LEVEL) {
    throw new Error(
      `senzai-l0-scale-rejected: only "${SENZAI_L0_SCALE_LEVEL}" is allowed, got ${JSON.stringify(scaleLevel)}`,
    );
  }
}

function scanBundleScaleLevels(bundle: unknown): void {
  if (!isPlainRecord(bundle)) return;
  if ('scaleLevel' in bundle && bundle.scaleLevel !== undefined) {
    assertSenzaiL0ScaleLevel(bundle.scaleLevel);
  }
  const collections = [
    'proxySeries',
    'hypotheses',
    'loadings',
    'entityLinks',
    'lineageAssertions',
  ] as const;
  for (const name of collections) {
    const arr = bundle[name];
    if (!Array.isArray(arr)) continue;
    for (let i = 0; i < arr.length; i += 1) {
      const item = arr[i];
      if (!isPlainRecord(item)) continue;
      if (name === 'hypotheses' || ('scaleLevel' in item && item.scaleLevel !== undefined)) {
        if (item.scaleLevel !== SENZAI_L0_SCALE_LEVEL) {
          throw new Error(
            `senzai-l0-scale-rejected: ${name}[${i}].scaleLevel must be "${SENZAI_L0_SCALE_LEVEL}", got ${JSON.stringify(item.scaleLevel)}`,
          );
        }
      }
    }
  }
}

/**
 * Pure deterministic projection of a validated Wave 1 LatentEntityBundle into
 * L0 Earth-surface 3D GlobeView nodes and lineage arcs.
 */
export function projectSenzaiL0Globe(
  input: ProjectSenzaiL0GlobeInput,
): SenzaiL0GlobeProjectionResult {
  // Reject non-L0 scale inputs before touching the bundle.
  if (input.scaleLevel !== undefined) {
    assertSenzaiL0ScaleLevel(input.scaleLevel);
  }
  scanBundleScaleLevels(input.bundle);

  const forbiddenIssues = assertNoForbiddenVerdictOrPiiFields(input.bundle);
  if (forbiddenIssues.length > 0) {
    throw new Error(
      `senzai-l0-projection-invalid: ${forbiddenIssues[0]!.path}: ${forbiddenIssues[0]!.code} (${forbiddenIssues[0]!.message})`,
    );
  }

  const validation = validateLatentEntityBundle(input.bundle);
  if (!validation.ok) {
    const summary = validation.issues
      .slice(0, 8)
      .map((i) => `${i.path}: ${i.code} (${i.message})`)
      .join('; ');
    throw new Error(`senzai-l0-projection-invalid: ${summary}`);
  }

  const bundle = validation.value;
  const seriesById = new Map<string, ProxyObservationSeries>();
  for (const s of bundle.proxySeries) {
    seriesById.set(s.seriesId, s);
  }

  const outgoingCounts = new Map<string, number>();
  const incomingCounts = new Map<string, number>();
  for (const a of bundle.lineageAssertions) {
    outgoingCounts.set(a.fromLatentId, (outgoingCounts.get(a.fromLatentId) ?? 0) + 1);
    incomingCounts.set(a.toLatentId, (incomingCounts.get(a.toLatentId) ?? 0) + 1);
  }

  const loadingsByLatent = new Map<string, SenzaiGlobeLoadingItem[]>();
  const originsByLatent = new Map<string, LatentDataOrigin[]>();
  for (const l of bundle.loadings) {
    const series = seriesById.get(l.seriesId);
    const list = loadingsByLatent.get(l.latentId) ?? [];
    list.push(Object.freeze({
      loadingId: l.loadingId,
      seriesId: l.seriesId,
      indicatorKind: l.indicatorKind,
      areaCode: series ? series.areaCode : null,
      countryIso3: series ? series.countryIso3 : null,
      unit: series ? series.unit : null,
      proxyValue: series ? (series.value ?? null) : null,
      lagPeriods: l.lagPeriods,
      weight: l.weight,
      explainedVarianceShare: l.explainedVarianceShare ?? null,
      dataOrigin: series ? series.dataOrigin : null,
      validFrom: l.validFrom,
      validTo: l.validTo,
    }));
    loadingsByLatent.set(l.latentId, list);
    if (series) {
      const originList = originsByLatent.get(l.latentId) ?? [];
      originList.push(series.dataOrigin);
      originsByLatent.set(l.latentId, originList);
    }
  }

  const linksByLatent = new Map<string, SenzaiGlobeEntityLinkItem[]>();
  for (const k of bundle.entityLinks) {
    const list = linksByLatent.get(k.latentId) ?? [];
    list.push(Object.freeze({
      linkId: k.linkId,
      targetDomain: k.targetDomain,
      targetEntityId: k.targetEntityId,
      relationKind: k.relationKind,
      epistemicStatus: 'hypothesis' as const,
      observedPromotion: 'forbidden' as const,
      promptSha256: k.promptSha256 ?? null,
      evidenceDigest: k.evidenceDigest,
    }));
    linksByLatent.set(k.latentId, list);
  }

  const sortedHypotheses = [...bundle.hypotheses].sort((a, b) =>
    compareStrings(a.latentId, b.latentId),
  );
  const nodes: SenzaiGlobeNode[] = [];
  const nodeByLatentId = new Map<string, SenzaiGlobeNode>();

  for (const h of sortedHypotheses) {
    const primaryGeo = h.geoRefs[0]!;
    const parsedFalsifiers = validateFalsifiersJson(h.falsifiersJson);
    if (!parsedFalsifiers.ok) {
      throw new Error(
        `senzai-l0-projection-invalid: ${h.latentId}.falsifiersJson: ${parsedFalsifiers.issue.message}`,
      );
    }
    const sortedLoadings = (loadingsByLatent.get(h.latentId) ?? []).sort((a, b) =>
      compareStrings(a.loadingId, b.loadingId),
    );
    const sortedLinks = (linksByLatent.get(h.latentId) ?? []).sort((a, b) =>
      compareStrings(a.linkId, b.linkId),
    );
    const { dataOrigin, dataOrigins } = combineDataOrigins(originsByLatent.get(h.latentId) ?? []);
    const node: SenzaiGlobeNode = Object.freeze({
      id: `senzai-node:${h.latentId}`,
      latentId: h.latentId,
      rid: `${LATENT_ENTITY_ONTOLOGY_RID}.hypothesis.${h.latentId}`,
      label: h.label,
      domainSummary: h.domainSummary,
      scaleLevel: SENZAI_L0_SCALE_LEVEL,
      lat: primaryGeo.lat,
      lon: primaryGeo.lon,
      areaCode: primaryGeo.areaCode,
      geoLabel: primaryGeo.label,
      position: Object.freeze([primaryGeo.lon, primaryGeo.lat] as const),
      ecefUnit: latLonToEcefUnit(primaryGeo.lat, primaryGeo.lon),
      geoRefs: Object.freeze(h.geoRefs.map((ref) => Object.freeze({ ...ref }))),
      extractionMethod: h.extractionMethod,
      relationKind: h.relationKind,
      confidence: h.confidence ?? null,
      validFrom: h.validFrom,
      validTo: h.validTo,
      recordedAt: h.recordedAt,
      epistemicStatus: 'hypothesis' as const,
      observedPromotion: 'forbidden' as const,
      verdictProhibited: true as const,
      proposalOnly: true as const,
      grantsAuthority: false as const,
      dataEqualsAuthority: false as const,
      piiExcluded: true as const,
      fullTextBytesHeld: 0 as const,
      falsifiers: Object.freeze([...parsedFalsifiers.items]),
      dataOrigin,
      dataOrigins,
      loadings: Object.freeze(sortedLoadings),
      entityLinks: Object.freeze(sortedLinks),
      inputsDigest: h.inputsDigest,
      outgoingBranchCount: outgoingCounts.get(h.latentId) ?? 0,
      incomingBranchCount: incomingCounts.get(h.latentId) ?? 0,
    });
    nodes.push(node);
    nodeByLatentId.set(h.latentId, node);
  }

  const sortedLineage = [...bundle.lineageAssertions].sort((a, b) =>
    compareStrings(a.lineageId, b.lineageId),
  );
  const arcs: SenzaiGlobeLineageArc[] = [];
  for (const a of sortedLineage) {
    const fromNode = nodeByLatentId.get(a.fromLatentId);
    const toNode = nodeByLatentId.get(a.toLatentId);
    if (!fromNode || !toNode) {
      throw new Error(
        `senzai-l0-projection-invalid: dangling lineage assertion ${a.lineageId}`,
      );
    }
    const distanceKm = haversineDistanceKm(fromNode.lat, fromNode.lon, toNode.lat, toNode.lon);
    const sameLocationLoop =
      Math.abs(fromNode.lat - toNode.lat) <= COORD_EPSILON
      && Math.abs(fromNode.lon - toNode.lon) <= COORD_EPSILON;
    const { dataOrigin } = combineDataOrigins([
      ...fromNode.dataOrigins,
      ...toNode.dataOrigins,
    ]);
    arcs.push(Object.freeze({
      id: `senzai-arc:${a.lineageId}`,
      lineageId: a.lineageId,
      fromLatentId: a.fromLatentId,
      toLatentId: a.toLatentId,
      fromLabel: fromNode.label,
      toLabel: toNode.label,
      fromAreaCode: fromNode.areaCode,
      toAreaCode: toNode.areaCode,
      transitionKind: a.transitionKind,
      sourcePosition: fromNode.position,
      targetPosition: toNode.position,
      fromLat: fromNode.lat,
      fromLon: fromNode.lon,
      toLat: toNode.lat,
      toLon: toNode.lon,
      distanceKm,
      sameLocationLoop,
      greatCircle: true as const,
      windowFrom: a.windowFrom,
      windowTo: a.windowTo,
      coassignmentScore: a.coassignmentScore ?? null,
      fromBranchCount: outgoingCounts.get(a.fromLatentId) ?? 0,
      toBranchCount: incomingCounts.get(a.toLatentId) ?? 0,
      singlePrimaryKeyForced: false as const,
      epistemicStatus: 'hypothesis' as const,
      observedPromotion: 'forbidden' as const,
      proposalOnly: true as const,
      grantsAuthority: false as const,
      dataEqualsAuthority: false as const,
      piiExcluded: true as const,
      r2Used: false as const,
      fullTextBytesHeld: 0 as const,
      falsifiers: dedupeStrings([fromNode.falsifiers, toNode.falsifiers]),
      dataOrigin,
    }));
  }

  const areaCodes = [...new Set(nodes.map((n) => n.areaCode))].sort(compareStrings);
  const transitionKinds = [...new Set(arcs.map((a) => a.transitionKind))].sort(compareStrings);
  const initialViewState = computeInitialViewState(nodes);
  const summary: SenzaiL0GlobeSummary = Object.freeze({
    nodeCount: nodes.length,
    arcCount: arcs.length,
    loadingCount: bundle.loadings.length,
    entityLinkCount: bundle.entityLinks.length,
    splitArcCount: arcs.filter((a) => a.transitionKind === 'split').length,
    mergeArcCount: arcs.filter((a) => a.transitionKind === 'merge').length,
    persistArcCount: arcs.filter((a) => a.transitionKind === 'persist').length,
    unmeasuredConfidenceCount: nodes.filter((n) => n.confidence === null).length,
    areaCodes: Object.freeze(areaCodes),
    transitionKinds: Object.freeze(transitionKinds),
  });

  const digestPayload = {
    schemaVersion: SENZAI_L0_PROJECTION_SCHEMA,
    latentEntitySchemaVersion: LATENT_ENTITY_SCHEMA_VERSION,
    ontologyId: LATENT_ENTITY_ONTOLOGY_ID,
    ontologyRid: LATENT_ENTITY_ONTOLOGY_RID,
    scaleLevel: SENZAI_L0_SCALE_LEVEL,
    frameId: SENZAI_L0_FRAME_ID,
    nodes: Object.freeze(nodes),
    arcs: Object.freeze(arcs),
    initialViewState,
    summary,
    guardrails: SENZAI_L0_GUARDRAILS,
  };
  const projectionDigest = computeProjectionDigest(digestPayload);

  return Object.freeze({
    ...digestPayload,
    projectionDigest,
  });
}

/** Deterministic synthetic Japan 4-indicator fixture projection at L0 earth surface. */
export function projectSenzaiFixtureL0Globe(): SenzaiL0GlobeProjectionResult {
  return projectSenzaiL0Globe({
    scaleLevel: SENZAI_L0_SCALE_LEVEL,
    bundle: buildLatentEntityFixtureBundle(),
  });
}

export { FIXTURE_RECORDED_AT, LATENT_ENTITY_SYNTHETIC_FIXTURE };

function validateFalsifiersArray(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (!Array.isArray(value) || value.length === 0) {
    issues.push({ code: 'empty-falsifiers', path, message: 'falsifiers must be a non-empty array of strings' });
    return;
  }
  for (let i = 0; i < value.length; i += 1) {
    const entry = value[i];
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      issues.push({ code: 'invalid-falsifier-entry', path: `${path}[${i}]`, message: 'each falsifier must be a non-empty string' });
    }
  }
}

/** Fail-closed validator for serialized or runtime SenzaiL0GlobeProjectionResult objects. */
export function validateSenzaiL0GlobeProjection(
  result: unknown,
): { ok: true; issues: [] } | { ok: false; issues: ValidationIssue[] } {
  if (!isPlainRecord(result)) {
    return {
      ok: false,
      issues: [{ code: 'invalid-projection', path: '$', message: 'projection result must be a plain object' }],
    };
  }
  const issues: ValidationIssue[] = [...assertNoForbiddenVerdictOrPiiFields(result)];

  if (result.schemaVersion !== SENZAI_L0_PROJECTION_SCHEMA) {
    issues.push({ code: 'invalid-schema-version', path: 'schemaVersion', message: `expected ${SENZAI_L0_PROJECTION_SCHEMA}` });
  }
  if (result.latentEntitySchemaVersion !== LATENT_ENTITY_SCHEMA_VERSION) {
    issues.push({ code: 'invalid-latent-schema-version', path: 'latentEntitySchemaVersion', message: `expected ${LATENT_ENTITY_SCHEMA_VERSION}` });
  }
  if (result.scaleLevel !== SENZAI_L0_SCALE_LEVEL) {
    issues.push({ code: 'senzai-l0-scale-rejected', path: 'scaleLevel', message: `scaleLevel must be ${SENZAI_L0_SCALE_LEVEL}` });
  }
  if (result.frameId !== SENZAI_L0_FRAME_ID) {
    issues.push({ code: 'invalid-frame-id', path: 'frameId', message: `frameId must be ${SENZAI_L0_FRAME_ID}` });
  }

  const guardrails = result.guardrails;
  if (!isPlainRecord(guardrails)) {
    issues.push({ code: 'missing-guardrails', path: 'guardrails', message: 'guardrails object is required' });
  } else {
    if (guardrails.scaleLevel !== SENZAI_L0_SCALE_LEVEL) issues.push({ code: 'senzai-l0-scale-rejected', path: 'guardrails.scaleLevel', message: `must be ${SENZAI_L0_SCALE_LEVEL}` });
    if (guardrails.proposalOnly !== true) issues.push({ code: 'proposal-only-required', path: 'guardrails.proposalOnly', message: 'must be true' });
    if (guardrails.grantsAuthority !== false) issues.push({ code: 'grants-authority-forbidden', path: 'guardrails.grantsAuthority', message: 'must be false' });
    if (guardrails.dataEqualsAuthority !== false) issues.push({ code: 'data-equals-authority-forbidden', path: 'guardrails.dataEqualsAuthority', message: 'must be false' });
    if (guardrails.executionEnabled !== false) issues.push({ code: 'execution-enabled-forbidden', path: 'guardrails.executionEnabled', message: 'must be false' });
    if (guardrails.epistemicStatus !== 'hypothesis') issues.push({ code: 'observed-promotion-forbidden', path: 'guardrails.epistemicStatus', message: 'must be hypothesis' });
    if (guardrails.observedPromotion !== 'forbidden') issues.push({ code: 'observed-promotion-forbidden', path: 'guardrails.observedPromotion', message: 'must be forbidden' });
    if (guardrails.verdictProhibited !== true) issues.push({ code: 'verdict-prohibited-required', path: 'guardrails.verdictProhibited', message: 'must be true' });
    if (guardrails.singlePrimaryKeyForced !== false) issues.push({ code: 'single-primary-key-forbidden', path: 'guardrails.singlePrimaryKeyForced', message: 'must be false' });
    if (guardrails.piiExcluded !== true) issues.push({ code: 'pii-excluded-required', path: 'guardrails.piiExcluded', message: 'must be true' });
    if (guardrails.fullTextBytesHeld !== 0) issues.push({ code: 'full-text-bytes-forbidden', path: 'guardrails.fullTextBytesHeld', message: 'must be 0' });
    if (guardrails.b2Compatible !== true) issues.push({ code: 'b2-compatible-required', path: 'guardrails.b2Compatible', message: 'must be true' });
    if (guardrails.durableObjectsUsed !== false) issues.push({ code: 'durable-objects-forbidden', path: 'guardrails.durableObjectsUsed', message: 'must be false' });
    if (guardrails.r2Used !== false) issues.push({ code: 'r2-used-forbidden', path: 'guardrails.r2Used', message: 'must be false' });
    if (guardrails.externalApisUsed !== false) issues.push({ code: 'external-apis-forbidden', path: 'guardrails.externalApisUsed', message: 'must be false' });
    if (!Array.isArray(guardrails.externalHosts) || guardrails.externalHosts.length !== 0) {
      issues.push({ code: 'external-hosts-forbidden', path: 'guardrails.externalHosts', message: 'must be empty' });
    }
  }

  const nodes = Array.isArray(result.nodes) ? result.nodes : null;
  if (!nodes) {
    issues.push({ code: 'invalid-nodes', path: 'nodes', message: 'nodes must be an array' });
  } else {
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      const p = `nodes[${i}]`;
      if (!isPlainRecord(node)) {
        issues.push({ code: 'invalid-node', path: p, message: 'node must be an object' });
        continue;
      }
      if (node.scaleLevel !== SENZAI_L0_SCALE_LEVEL) issues.push({ code: 'senzai-l0-scale-rejected', path: `${p}.scaleLevel`, message: `must be ${SENZAI_L0_SCALE_LEVEL}` });
      if (node.epistemicStatus !== 'hypothesis') issues.push({ code: 'observed-promotion-forbidden', path: `${p}.epistemicStatus`, message: 'must be hypothesis' });
      if (node.observedPromotion !== 'forbidden') issues.push({ code: 'observed-promotion-forbidden', path: `${p}.observedPromotion`, message: 'must be forbidden' });
      if (node.verdictProhibited !== true) issues.push({ code: 'verdict-prohibited-required', path: `${p}.verdictProhibited`, message: 'must be true' });
      if (node.proposalOnly !== true) issues.push({ code: 'proposal-only-required', path: `${p}.proposalOnly`, message: 'must be true' });
      if (node.grantsAuthority !== false) issues.push({ code: 'grants-authority-forbidden', path: `${p}.grantsAuthority`, message: 'must be false' });
      if (node.dataEqualsAuthority !== false) issues.push({ code: 'data-equals-authority-forbidden', path: `${p}.dataEqualsAuthority`, message: 'must be false' });
      if (node.piiExcluded !== true) issues.push({ code: 'pii-excluded-required', path: `${p}.piiExcluded`, message: 'must be true' });
      if (node.fullTextBytesHeld !== 0) issues.push({ code: 'full-text-bytes-forbidden', path: `${p}.fullTextBytesHeld`, message: 'must be 0' });
      validateFalsifiersArray(node.falsifiers, `${p}.falsifiers`, issues);
      if (typeof node.lat !== 'number' || !Number.isFinite(node.lat) || node.lat < -90 || node.lat > 90) {
        issues.push({ code: 'invalid-geo-lat', path: `${p}.lat`, message: 'lat must be finite in [-90, 90]' });
      }
      if (typeof node.lon !== 'number' || !Number.isFinite(node.lon) || node.lon < -180 || node.lon > 180) {
        issues.push({ code: 'invalid-geo-lon', path: `${p}.lon`, message: 'lon must be finite in [-180, 180]' });
      }
    }
  }

  const arcs = Array.isArray(result.arcs) ? result.arcs : null;
  if (!arcs) {
    issues.push({ code: 'invalid-arcs', path: 'arcs', message: 'arcs must be an array' });
  } else {
    for (let i = 0; i < arcs.length; i += 1) {
      const arc = arcs[i];
      const p = `arcs[${i}]`;
      if (!isPlainRecord(arc)) {
        issues.push({ code: 'invalid-arc', path: p, message: 'arc must be an object' });
        continue;
      }
      if (arc.singlePrimaryKeyForced !== false) issues.push({ code: 'single-primary-key-forbidden', path: `${p}.singlePrimaryKeyForced`, message: 'must be false' });
      if (arc.epistemicStatus !== 'hypothesis') issues.push({ code: 'observed-promotion-forbidden', path: `${p}.epistemicStatus`, message: 'must be hypothesis' });
      if (arc.observedPromotion !== 'forbidden') issues.push({ code: 'observed-promotion-forbidden', path: `${p}.observedPromotion`, message: 'must be forbidden' });
      if (arc.proposalOnly !== true) issues.push({ code: 'proposal-only-required', path: `${p}.proposalOnly`, message: 'must be true' });
      if (arc.grantsAuthority !== false) issues.push({ code: 'grants-authority-forbidden', path: `${p}.grantsAuthority`, message: 'must be false' });
      if (arc.dataEqualsAuthority !== false) issues.push({ code: 'data-equals-authority-forbidden', path: `${p}.dataEqualsAuthority`, message: 'must be false' });
      if (arc.piiExcluded !== true) issues.push({ code: 'pii-excluded-required', path: `${p}.piiExcluded`, message: 'must be true' });
      if (arc.r2Used !== false) issues.push({ code: 'r2-used-forbidden', path: `${p}.r2Used`, message: 'must be false' });
      if (arc.fullTextBytesHeld !== 0) issues.push({ code: 'full-text-bytes-forbidden', path: `${p}.fullTextBytesHeld`, message: 'must be 0' });
      validateFalsifiersArray(arc.falsifiers, `${p}.falsifiers`, issues);
    }
  }

  if (
    nodes
    && arcs
    && isPlainRecord(guardrails)
    && isPlainRecord(result.initialViewState)
    && isPlainRecord(result.summary)
  ) {
    const expectedDigest = computeProjectionDigest({
      schemaVersion: SENZAI_L0_PROJECTION_SCHEMA,
      latentEntitySchemaVersion: LATENT_ENTITY_SCHEMA_VERSION,
      ontologyId: LATENT_ENTITY_ONTOLOGY_ID,
      ontologyRid: LATENT_ENTITY_ONTOLOGY_RID,
      scaleLevel: SENZAI_L0_SCALE_LEVEL,
      frameId: SENZAI_L0_FRAME_ID,
      nodes: nodes as SenzaiGlobeNode[],
      arcs: arcs as SenzaiGlobeLineageArc[],
      initialViewState: result.initialViewState as unknown as SenzaiL0GlobeInitialViewState,
      summary: result.summary as unknown as SenzaiL0GlobeSummary,
      guardrails: guardrails as unknown as SenzaiL0GlobeGuardrails,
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
