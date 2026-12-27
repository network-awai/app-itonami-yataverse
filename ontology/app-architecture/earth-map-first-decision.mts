// AWAI-4717: Canonical DesignDecision for the Yataverse Earth-Map-First View
// (Palantir Map / Object View / Vertex compatible, self-hosted Yataverse /ipfs basemap,
// zero external runtime dependencies). Uses pinned criteria policy design-default@2026-12-18.2.
import {
  canonicalDesignCriteria,
  recomputeDesignDecisionFor,
  POSITION_MAP_CRITERIA_POLICY_BLOB,
  POSITION_MAP_CRITERIA_POLICY_SHA256,
  POSITION_MAP_CRITERIA_SET_ID,
  type PositionMapDesignDecision,
  type PositionMapDesignDecisionOption,
  type PositionMapDesignDecisionScore,
} from '../position-map/position-map.mts';

export const EARTH_MAP_FIRST_DECISION_ID = 'yataverse.uiux.earth-map-first-palantir-osdk' as const;
export const EARTH_MAP_FIRST_SCOPE = 'codex:AWAI-4717' as const;
export type EarthMapFirstDesignDecision = PositionMapDesignDecision;

export const EARTH_MAP_OPTION_A = 'a-self-hosted-yataverse-ipfs-earth-map' as const;
export const EARTH_MAP_OPTION_B = 'b-external-tile-cdn-maplibre' as const;
export const EARTH_MAP_OPTION_C = 'c-schematic-svg-only-map' as const;

const noGate = {
  physicalPresence: false,
  legalOrContract: false,
  realMoney: false,
  thirdPartyImpact: false,
} as const;

const OPTIONS: PositionMapDesignDecisionOption[] = [
  {
    id: EARTH_MAP_OPTION_A,
    title: 'Self-hosted Yataverse /ipfs Natural Earth two-pin basemap + deck.gl MapView/_GlobeView + Client Web Worker SQL + Palantir Object View & Vertex overlay (0 external runtime deps, 0 server SQL)',
    gate: { features: { ...noGate } },
  },
  {
    id: EARTH_MAP_OPTION_B,
    title: 'Runtime external MapLibre / OSM / Mapbox CDN tile servers and map APIs',
    gate: { features: { ...noGate } },
  },
  {
    id: EARTH_MAP_OPTION_C,
    title: 'Schematic SVG-only diagram without real WGS-84 geographic coordinates',
    gate: { features: { ...noGate } },
  },
];

const SCORES: Record<string, Record<string, number>> = {
  [EARTH_MAP_OPTION_A]: {
    'verified-goal-throughput': 10,
    reversibility: 9,
    'canonical-source-alignment': 10,
    'impact-containment': 10,
    'operational-simplicity': 8,
    'cost-performance': 10,
  },
  [EARTH_MAP_OPTION_B]: {
    'verified-goal-throughput': 6,
    reversibility: 6,
    'canonical-source-alignment': 2,
    'impact-containment': 2,
    'operational-simplicity': 5,
    'cost-performance': 3,
  },
  [EARTH_MAP_OPTION_C]: {
    'verified-goal-throughput': 4,
    reversibility: 8,
    'canonical-source-alignment': 5,
    'impact-containment': 9,
    'operational-simplicity': 7,
    'cost-performance': 9,
  },
};

const EVIDENCE: Record<string, string[]> = {
  [EARTH_MAP_OPTION_A]: [
    'Delivers real Earth-map-first MapView and 3D _GlobeView with Palantir Object View, Vertex What-if graph, and spatial filters in one Worker deploy',
    'Pure frontend + read-only manifest route with zero Durable Object migrations; rollback is a single Worker version revert',
    'Reuses already-live AWAI-3464 Yataverse /ipfs Natural Earth two-pin blocks, koku-sekai repo data, DOMAIN_CATALOG, and AWAI-4700 Sumi & Washi tokens',
    'Enforces externalTileHostsAllowed=[], same-origin /ipfs only, SHA-256 verification on readback, strict CSP, and 0 server SQL calls',
    'Reuses already-installed deck.gl 9.4.2 and existing SQL Web Worker without adding Mapbox/MapLibre SDK dependencies',
    'Zero third-party tile billing, ~1 MB edge-cached initial countries basemap, roads loaded strictly on demand',
  ],
  [EARTH_MAP_OPTION_B]: [
    'Fast initial map styling but introduces ongoing external dependency and breaks offline/egress-off guarantees',
    'Requires removing third-party tile references and API keys later to restore self-hosting',
    'Violates the Yataverse bytes-plane directive and Green-Cross egress-off standing rule',
    'Sends user viewport coordinates and requests to third-party tile/CDN hosts at runtime',
    'Adds new heavy mapping SDK dependency and external CSP connect-src/img-src allowances',
    'Introduces rate limits, API key custody risk, and potential paid tile usage',
  ],
  [EARTH_MAP_OPTION_C]: [
    'Does not fulfill the Earth-map-first requirement or interactive pan/zoom/3D globe exploration',
    'Trivial to remove since it is static SVG markup',
    'Ignores already-live pinned Natural Earth GeoJSON assets stored on Yataverse /ipfs',
    'Zero external requests and safe CSP surface',
    'Simple rendering pipeline, but lacks real Palantir spatial BBox/distance filtering',
    'Tiny payload but fails interactive geospatial utility',
  ],
};

const CRITERIA = [
  'verified-goal-throughput',
  'reversibility',
  'canonical-source-alignment',
  'impact-containment',
  'operational-simplicity',
  'cost-performance',
];

function buildEarthMapFirstDecision(): EarthMapFirstDesignDecision {
  const criteria = canonicalDesignCriteria();
  const scores: PositionMapDesignDecisionScore[] = [];
  for (const option of OPTIONS) {
    for (let i = 0; i < CRITERIA.length; i += 1) {
      const criterionId = CRITERIA[i]!;
      scores.push({
        optionId: option.id,
        criterionId,
        score: SCORES[option.id]![criterionId] ?? 5,
        evidence: [EVIDENCE[option.id]![i] ?? 'scored from canonical criteria'],
      });
    }
  }
  const draft: EarthMapFirstDesignDecision = {
    decisionId: EARTH_MAP_FIRST_DECISION_ID,
    question: 'Which architecture should power the Yataverse Earth-Map-First view (Palantir Map / Object View / Vertex compatible, AWAI-4717)?',
    scope: EARTH_MAP_FIRST_SCOPE,
    criteriaSetId: POSITION_MAP_CRITERIA_SET_ID,
    criteriaSetVersion: '2026-12-18.2',
    criteria,
    options: OPTIONS,
    scores,
    totals: [],
    ranking: [],
    chosenOptionId: '',
    gateClass: 'a',
    gateRoute: 'inside-existing-authority',
    requiresOwner: false,
    outcome: 'agent-executes',
    hold: false,
    secretsLogged: false,
    mutatesPort8788: false,
    observedAt: '2026-12-27T14:00:00.000Z',
    inputsDigest: '',
    policyRef: {
      repository: 'com-junkawasaki/west-manifest',
      path: 'docs/process-cycle/ontology/design-decision-policy.mts',
      revision: 'origin/main',
      blobSha: POSITION_MAP_CRITERIA_POLICY_BLOB,
      sha256: POSITION_MAP_CRITERIA_POLICY_SHA256,
    },
  };
  const computed = recomputeDesignDecisionFor(draft, {
    decisionId: EARTH_MAP_FIRST_DECISION_ID,
    scope: EARTH_MAP_FIRST_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? EARTH_MAP_OPTION_A,
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

export const earthMapFirstDesignDecision: EarthMapFirstDesignDecision =
  buildEarthMapFirstDecision();

export function recomputeEarthMapFirstDesignDecision(decision: EarthMapFirstDesignDecision) {
  return recomputeDesignDecisionFor(decision, {
    decisionId: EARTH_MAP_FIRST_DECISION_ID,
    scope: EARTH_MAP_FIRST_SCOPE,
  });
}
