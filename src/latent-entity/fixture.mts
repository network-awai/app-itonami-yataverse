// Deterministic synthetic Japan 4-indicator fixture for Senzai Track 1
// (codex:AWAI-4758 / parent AWAI-4756 / item:1663).
//
// Strictly synthetic contract check (`dataOrigin: "synthetic-contract-check"`, `isFixture: true`,
// `liveTelemetry: false`, zero fabricated real-world claims, zero PII, zero secrets).
import {
  LATENT_ENTITY_ALLOWED_SCALE_LEVEL,
  canonicalJsonStringify,
  latentEntityConnectorId,
  sha256Prefixed,
  type LatentEntityBundle,
  type LatentEntityHypothesis,
  type LatentGeoRef,
  type LatentIndicatorKind,
  type LatentIndicatorLoading,
  type LatentLineageAssertion,
  type LatentToEntityLink,
  type ProxyObservationSeries,
} from '../ontology/latent-entity-schema.mts';

export const FIXTURE_RECORDED_AT = '2026-12-29T00:00:00.000Z' as const;
const SYNTHETIC_LICENSE = 'synthetic-contract-check-cc0' as const;

const REGION_GEO: Readonly<Record<'JP-13' | 'JP-23' | 'JP-27' | 'JP-40', LatentGeoRef>> = Object.freeze({
  'JP-13': Object.freeze({ lat: 35.6762, lon: 139.6503, areaCode: 'JP-13', label: 'Tokyo (Synthetic)' }),
  'JP-23': Object.freeze({ lat: 35.1815, lon: 136.9066, areaCode: 'JP-23', label: 'Aichi (Synthetic)' }),
  'JP-27': Object.freeze({ lat: 34.6937, lon: 135.5023, areaCode: 'JP-27', label: 'Osaka (Synthetic)' }),
  'JP-40': Object.freeze({ lat: 33.5902, lon: 130.4017, areaCode: 'JP-40', label: 'Fukuoka (Synthetic)' }),
});

const WINDOWS = Object.freeze([
  { id: 'q1', validFrom: '2026-01-01T00:00:00.000Z', validTo: '2026-03-31T23:59:59.000Z' },
  { id: 'q2', validFrom: '2026-04-01T00:00:00.000Z', validTo: '2026-06-30T23:59:59.000Z' },
  { id: 'q3', validFrom: '2026-07-01T00:00:00.000Z', validTo: '2026-09-30T23:59:59.000Z' },
] as const);

function makeSeries(draft: {
  seriesId: string;
  areaCode: 'JP-13' | 'JP-23' | 'JP-27' | 'JP-40';
  indicatorKind: LatentIndicatorKind;
  unit: string;
  value: number | null;
  window: (typeof WINDOWS)[number];
}): ProxyObservationSeries {
  const sourceUrl = `https://example.invalid/senzai/synthetic-contract-check/${draft.areaCode}/${draft.indicatorKind}/${draft.window.id}`;
  const sha256Digest = sha256Prefixed(canonicalJsonStringify({
    seriesId: draft.seriesId,
    areaCode: draft.areaCode,
    indicatorKind: draft.indicatorKind,
    value: draft.value,
    validFrom: draft.window.validFrom,
    validTo: draft.window.validTo,
    dataOrigin: 'synthetic-contract-check',
  }));
  return {
    seriesId: draft.seriesId,
    areaCode: draft.areaCode,
    countryIso3: 'JPN',
    indicatorKind: draft.indicatorKind,
    unit: draft.unit,
    value: draft.value,
    validFrom: draft.window.validFrom,
    validTo: draft.window.validTo,
    recordedAt: FIXTURE_RECORDED_AT,
    sourceUrl,
    sourceLicense: SYNTHETIC_LICENSE,
    sha256Digest,
    dataOrigin: 'synthetic-contract-check',
    source: latentEntityConnectorId('ProxyObservationSeries'),
  };
}

function makeHypothesis(draft: {
  latentId: string;
  label: string;
  domainSummary: string;
  window: (typeof WINDOWS)[number];
  geoRefs: readonly LatentGeoRef[];
  extractionMethod: LatentEntityHypothesis['extractionMethod'];
  relationKind: LatentEntityHypothesis['relationKind'];
  confidence: number | null;
  falsifiers: readonly string[];
}): LatentEntityHypothesis {
  const falsifiersJson = JSON.stringify(draft.falsifiers);
  const inputsDigest = sha256Prefixed(canonicalJsonStringify({
    latentId: draft.latentId,
    extractionMethod: draft.extractionMethod,
    relationKind: draft.relationKind,
    validFrom: draft.window.validFrom,
    validTo: draft.window.validTo,
    geoRefs: draft.geoRefs,
    falsifiers: draft.falsifiers,
  }));
  return {
    latentId: draft.latentId,
    label: draft.label,
    domainSummary: draft.domainSummary,
    scaleLevel: LATENT_ENTITY_ALLOWED_SCALE_LEVEL,
    validFrom: draft.window.validFrom,
    validTo: draft.window.validTo,
    recordedAt: FIXTURE_RECORDED_AT,
    geoRefs: draft.geoRefs,
    extractionMethod: draft.extractionMethod,
    relationKind: draft.relationKind,
    confidence: draft.confidence,
    falsifiersJson,
    epistemicStatus: 'hypothesis',
    observedPromotion: 'forbidden',
    verdictProhibited: true,
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    executionEnabled: false,
    piiExcluded: true,
    fullTextBytesHeld: 0,
    inputsDigest,
    source: latentEntityConnectorId('LatentEntityHypothesis'),
  };
}

function makeLoading(draft: Omit<LatentIndicatorLoading, 'source'>): LatentIndicatorLoading {
  return {
    ...draft,
    source: latentEntityConnectorId('LatentIndicatorLoading'),
  };
}

function makeLink(draft: {
  linkId: string;
  latentId: string;
  targetDomain: LatentToEntityLink['targetDomain'];
  targetEntityId: string;
  relationKind: LatentToEntityLink['relationKind'];
  promptSeed: string | null;
}): LatentToEntityLink {
  const promptSha256 = draft.promptSeed === null ? null : sha256Prefixed(draft.promptSeed);
  const evidenceDigest = sha256Prefixed(canonicalJsonStringify({
    linkId: draft.linkId,
    latentId: draft.latentId,
    targetDomain: draft.targetDomain,
    targetEntityId: draft.targetEntityId,
    relationKind: draft.relationKind,
    promptSha256,
  }));
  return {
    linkId: draft.linkId,
    latentId: draft.latentId,
    targetDomain: draft.targetDomain,
    targetEntityId: draft.targetEntityId,
    relationKind: draft.relationKind,
    epistemicStatus: 'hypothesis',
    observedPromotion: 'forbidden',
    promptSha256,
    evidenceDigest,
    source: latentEntityConnectorId('LatentToEntityLink'),
  };
}

function makeLineage(draft: Omit<LatentLineageAssertion, 'singlePrimaryKeyForced' | 'source'>): LatentLineageAssertion {
  return {
    ...draft,
    singlePrimaryKeyForced: false,
    source: latentEntityConnectorId('LatentLineageAssertion'),
  };
}

export function buildLatentEntityFixtureBundle(): LatentEntityBundle {
  const [w1, w2, w3] = WINDOWS;

  const proxySeries: ProxyObservationSeries[] = [
    // JP-13 Tokyo (all 4 indicators, Q1 & Q2)
    makeSeries({ seriesId: 'ser-jp13-veh-q1', areaCode: 'JP-13', indicatorKind: 'vehicle-production', unit: 'units-synthetic', value: 11200, window: w1 }),
    makeSeries({ seriesId: 'ser-jp13-veh-q2', areaCode: 'JP-13', indicatorKind: 'vehicle-production', unit: 'units-synthetic', value: 11850, window: w2 }),
    makeSeries({ seriesId: 'ser-jp13-wst-q1', areaCode: 'JP-13', indicatorKind: 'municipal-waste', unit: 'tons-synthetic', value: 41200, window: w1 }),
    makeSeries({ seriesId: 'ser-jp13-pop-q1', areaCode: 'JP-13', indicatorKind: 'regional-population-delta', unit: 'persons-synthetic', value: 3200, window: w1 }),
    makeSeries({ seriesId: 'ser-jp13-dis-q1', areaCode: 'JP-13', indicatorKind: 'disease-incidence', unit: 'cases-per-100k-synthetic', value: 48.5, window: w1 }),
    // JP-23 Aichi (industrial proxy cluster)
    makeSeries({ seriesId: 'ser-jp23-veh-q2', areaCode: 'JP-23', indicatorKind: 'vehicle-production', unit: 'units-synthetic', value: 48200, window: w2 }),
    makeSeries({ seriesId: 'ser-jp23-wst-q2', areaCode: 'JP-23', indicatorKind: 'municipal-waste', unit: 'tons-synthetic', value: 19800, window: w2 }),
    makeSeries({ seriesId: 'ser-jp23-pop-q2', areaCode: 'JP-23', indicatorKind: 'regional-population-delta', unit: 'persons-synthetic', value: 950, window: w2 }),
    // JP-27 Osaka (urban corridor proxy cluster)
    makeSeries({ seriesId: 'ser-jp27-wst-q2', areaCode: 'JP-27', indicatorKind: 'municipal-waste', unit: 'tons-synthetic', value: 26400, window: w2 }),
    makeSeries({ seriesId: 'ser-jp27-pop-q2', areaCode: 'JP-27', indicatorKind: 'regional-population-delta', unit: 'persons-synthetic', value: -420, window: w2 }),
    makeSeries({ seriesId: 'ser-jp27-dis-q3', areaCode: 'JP-27', indicatorKind: 'disease-incidence', unit: 'cases-per-100k-synthetic', value: 61.2, window: w3 }),
    // JP-40 Fukuoka — all-unmeasured vehicle-production & partially-unmeasured disease-incidence
    makeSeries({ seriesId: 'ser-jp40-veh-q1', areaCode: 'JP-40', indicatorKind: 'vehicle-production', unit: 'units-synthetic', value: null, window: w1 }),
    makeSeries({ seriesId: 'ser-jp40-veh-q2', areaCode: 'JP-40', indicatorKind: 'vehicle-production', unit: 'units-synthetic', value: null, window: w2 }),
    makeSeries({ seriesId: 'ser-jp40-dis-q1', areaCode: 'JP-40', indicatorKind: 'disease-incidence', unit: 'cases-per-100k-synthetic', value: 39.0, window: w1 }),
    makeSeries({ seriesId: 'ser-jp40-dis-q2', areaCode: 'JP-40', indicatorKind: 'disease-incidence', unit: 'cases-per-100k-synthetic', value: null, window: w2 }),
  ];

  const hypotheses: LatentEntityHypothesis[] = [
    makeHypothesis({
      latentId: 'lat-jp-q1-alpha',
      label: 'Synthetic Urban Throughput Factor (Q1)',
      domainSummary: 'Synthetic co-movement across Tokyo proxy series in Q1.',
      window: w1,
      geoRefs: [REGION_GEO['JP-13']],
      extractionMethod: 'dynamic-factor',
      relationKind: 'correlation',
      confidence: 0.72,
      falsifiers: [
        'Reject if cross-window residual correlation falls below 0.25 under synthetic rerun.',
        'Reject if municipal waste and vehicle production decouple when population delta is held fixed.',
      ],
    }),
    makeHypothesis({
      latentId: 'lat-jp-q2-alpha-a',
      label: 'Synthetic Metropolitan Service Load (Q2-A)',
      domainSummary: 'Split branch A focusing on Tokyo metropolitan output proxy in Q2.',
      window: w2,
      geoRefs: [REGION_GEO['JP-13']],
      extractionMethod: 'residual-svd',
      relationKind: 'similarity',
      confidence: 0.64,
      falsifiers: [
        'Reject if Q2 SVD loading drops under 0.15 on JP-13 vehicle production.',
      ],
    }),
    makeHypothesis({
      latentId: 'lat-jp-q2-alpha-b',
      label: 'Synthetic Industrial Corridor Factor (Q2-B)',
      domainSummary: 'Split branch B capturing Aichi vehicle and waste co-variation in Q2.',
      window: w2,
      geoRefs: [REGION_GEO['JP-23'], REGION_GEO['JP-13']],
      extractionMethod: 'ripo-markov',
      relationKind: 'exchange',
      confidence: 0.68,
      falsifiers: [
        'Reject if Markov transition invariance breaks across Aichi manufacturing sub-windows.',
      ],
    }),
    makeHypothesis({
      latentId: 'lat-jp-q3-merged',
      label: 'Synthetic Re-Merged Supply-Urban Factor (Q3)',
      domainSummary: 'Multi-parent merge of Tokyo and Aichi branches in Q3.',
      window: w3,
      geoRefs: [REGION_GEO['JP-13'], REGION_GEO['JP-23']],
      extractionMethod: 'atg-tensor',
      relationKind: 'causation',
      confidence: 0.59,
      falsifiers: [
        'Reject if lagged vehicle-production coefficient crosses zero after controlling for seasonality.',
      ],
    }),
    makeHypothesis({
      latentId: 'lat-jp-q2-west',
      label: 'Synthetic Kansai Baseline Factor (Q2)',
      domainSummary: 'Osaka waste and population delta proxy baseline in Q2.',
      window: w2,
      geoRefs: [REGION_GEO['JP-27']],
      extractionMethod: 'ripo-markov',
      relationKind: 'exchange',
      confidence: 0.54,
      falsifiers: [
        'Reject if Kansai waste variance is fully explained by calendar effects.',
      ],
    }),
    makeHypothesis({
      latentId: 'lat-jp-q3-west',
      label: 'Synthetic Western Japan Health-Activity Factor (Q3)',
      domainSummary: 'Persisted western corridor factor with unmeasured confidence.',
      window: w3,
      geoRefs: [REGION_GEO['JP-40'], REGION_GEO['JP-27']],
      extractionMethod: 'dynamic-factor',
      relationKind: 'authority',
      confidence: null,
      falsifiers: [
        'Reject until JP-40 unmeasured proxy windows are populated by verified public observations.',
      ],
    }),
  ];

  const loadings: LatentIndicatorLoading[] = [
    makeLoading({ loadingId: 'lod-01', latentId: 'lat-jp-q1-alpha', seriesId: 'ser-jp13-veh-q1', indicatorKind: 'vehicle-production', lagPeriods: 0, weight: 0.78, explainedVarianceShare: 0.34, validFrom: w1.validFrom, validTo: w1.validTo }),
    makeLoading({ loadingId: 'lod-02', latentId: 'lat-jp-q1-alpha', seriesId: 'ser-jp13-wst-q1', indicatorKind: 'municipal-waste', lagPeriods: 1, weight: 0.61, explainedVarianceShare: 0.22, validFrom: w1.validFrom, validTo: w1.validTo }),
    makeLoading({ loadingId: 'lod-03', latentId: 'lat-jp-q1-alpha', seriesId: 'ser-jp13-pop-q1', indicatorKind: 'regional-population-delta', lagPeriods: 0, weight: 0.44, explainedVarianceShare: 0.14, validFrom: w1.validFrom, validTo: w1.validTo }),
    makeLoading({ loadingId: 'lod-04', latentId: 'lat-jp-q1-alpha', seriesId: 'ser-jp13-dis-q1', indicatorKind: 'disease-incidence', lagPeriods: 2, weight: -0.31, explainedVarianceShare: 0.08, validFrom: w1.validFrom, validTo: w1.validTo }),
    makeLoading({ loadingId: 'lod-05', latentId: 'lat-jp-q2-alpha-a', seriesId: 'ser-jp13-veh-q2', indicatorKind: 'vehicle-production', lagPeriods: 0, weight: 0.69, explainedVarianceShare: 0.29, validFrom: w2.validFrom, validTo: w2.validTo }),
    makeLoading({ loadingId: 'lod-06', latentId: 'lat-jp-q2-alpha-b', seriesId: 'ser-jp23-veh-q2', indicatorKind: 'vehicle-production', lagPeriods: 1, weight: 0.85, explainedVarianceShare: 0.41, validFrom: w2.validFrom, validTo: w2.validTo }),
    makeLoading({ loadingId: 'lod-07', latentId: 'lat-jp-q2-alpha-b', seriesId: 'ser-jp23-wst-q2', indicatorKind: 'municipal-waste', lagPeriods: 0, weight: 0.57, explainedVarianceShare: 0.18, validFrom: w2.validFrom, validTo: w2.validTo }),
    makeLoading({ loadingId: 'lod-08', latentId: 'lat-jp-q2-alpha-b', seriesId: 'ser-jp23-pop-q2', indicatorKind: 'regional-population-delta', lagPeriods: 1, weight: 0.27, explainedVarianceShare: null, validFrom: w2.validFrom, validTo: w2.validTo }),
    makeLoading({ loadingId: 'lod-09', latentId: 'lat-jp-q2-west', seriesId: 'ser-jp27-wst-q2', indicatorKind: 'municipal-waste', lagPeriods: 0, weight: 0.63, explainedVarianceShare: 0.27, validFrom: w2.validFrom, validTo: w2.validTo }),
    makeLoading({ loadingId: 'lod-10', latentId: 'lat-jp-q2-west', seriesId: 'ser-jp27-pop-q2', indicatorKind: 'regional-population-delta', lagPeriods: 0, weight: -0.35, explainedVarianceShare: 0.12, validFrom: w2.validFrom, validTo: w2.validTo }),
    makeLoading({ loadingId: 'lod-11', latentId: 'lat-jp-q3-merged', seriesId: 'ser-jp23-veh-q2', indicatorKind: 'vehicle-production', lagPeriods: 1, weight: 0.74, explainedVarianceShare: 0.36, validFrom: w3.validFrom, validTo: w3.validTo }),
    makeLoading({ loadingId: 'lod-12', latentId: 'lat-jp-q3-west', seriesId: 'ser-jp40-dis-q2', indicatorKind: 'disease-incidence', lagPeriods: 1, weight: 0.22, explainedVarianceShare: null, validFrom: w3.validFrom, validTo: w3.validTo }),
  ];

  const entityLinks: LatentToEntityLink[] = [
    makeLink({ linkId: 'lnk-01', latentId: 'lat-jp-q1-alpha', targetDomain: 'chikyu-kukan', targetEntityId: 'syn-area:jp-13-metro', relationKind: 'similarity', promptSeed: 'synthetic-prompt:lnk-01' }),
    makeLink({ linkId: 'lnk-02', latentId: 'lat-jp-q1-alpha', targetDomain: 'shijo-chishiki', targetEntityId: 'syn-market:jp-auto-demand', relationKind: 'correlation', promptSeed: 'synthetic-prompt:lnk-02' }),
    makeLink({ linkId: 'lnk-03', latentId: 'lat-jp-q2-alpha-b', targetDomain: 'industrial-isic', targetEntityId: 'syn-isic:2910-motor-vehicles', relationKind: 'exchange', promptSeed: null }),
    makeLink({ linkId: 'lnk-04', latentId: 'lat-jp-q2-alpha-b', targetDomain: 'hojin-chishiki', targetEntityId: 'syn-corp:aichi-tier1-cluster', relationKind: 'exchange', promptSeed: 'synthetic-prompt:lnk-04' }),
    makeLink({ linkId: 'lnk-05', latentId: 'lat-jp-q3-merged', targetDomain: 'kinyu-kessai', targetEntityId: 'syn-settlement:domestic-corridor', relationKind: 'causation', promptSeed: null }),
    makeLink({ linkId: 'lnk-06', latentId: 'lat-jp-q3-west', targetDomain: 'iryo-chishiki', targetEntityId: 'syn-health:west-jp-surveillance', relationKind: 'correlation', promptSeed: 'synthetic-prompt:lnk-06' }),
  ];

  const lineageAssertions: LatentLineageAssertion[] = [
    // Split: lat-jp-q1-alpha -> {lat-jp-q2-alpha-a, lat-jp-q2-alpha-b} (fromBranchCount = 2)
    makeLineage({ lineageId: 'lin-split-a', fromLatentId: 'lat-jp-q1-alpha', toLatentId: 'lat-jp-q2-alpha-a', transitionKind: 'split', windowFrom: w1.validFrom, windowTo: w2.validTo, coassignmentScore: 0.67 }),
    makeLineage({ lineageId: 'lin-split-b', fromLatentId: 'lat-jp-q1-alpha', toLatentId: 'lat-jp-q2-alpha-b', transitionKind: 'split', windowFrom: w1.validFrom, windowTo: w2.validTo, coassignmentScore: 0.61 }),
    // Merge: {lat-jp-q2-alpha-a, lat-jp-q2-alpha-b} -> lat-jp-q3-merged (toBranchCount = 2)
    makeLineage({ lineageId: 'lin-merge-a', fromLatentId: 'lat-jp-q2-alpha-a', toLatentId: 'lat-jp-q3-merged', transitionKind: 'merge', windowFrom: w2.validFrom, windowTo: w3.validTo, coassignmentScore: 0.71 }),
    makeLineage({ lineageId: 'lin-merge-b', fromLatentId: 'lat-jp-q2-alpha-b', toLatentId: 'lat-jp-q3-merged', transitionKind: 'merge', windowFrom: w2.validFrom, windowTo: w3.validTo, coassignmentScore: 0.75 }),
    // Persist with null coassignmentScore (unmeasured)
    makeLineage({ lineageId: 'lin-persist-w', fromLatentId: 'lat-jp-q2-west', toLatentId: 'lat-jp-q3-west', transitionKind: 'persist', windowFrom: w2.validFrom, windowTo: w3.validTo, coassignmentScore: null }),
  ];

  return {
    proxySeries,
    hypotheses,
    loadings,
    entityLinks,
    lineageAssertions,
  };
}

export const LATENT_ENTITY_SYNTHETIC_FIXTURE = Object.freeze({
  label: 'synthetic-japan-4-indicator-contract-fixture' as const,
  dataOrigin: 'synthetic-contract-check' as const,
  isFixture: true as const,
  liveTelemetry: false as const,
  scaleLevel: LATENT_ENTITY_ALLOWED_SCALE_LEVEL,
  recordedAt: FIXTURE_RECORDED_AT,
  bundle: Object.freeze(buildLatentEntityFixtureBundle()),
});
