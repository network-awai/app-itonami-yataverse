// AWAI-4751: Canonical DesignDecision for Cosmic-Scale Digital Twin Phase 2
// (Self-hosted /ipfs astronomical catalogs with scale-gated lazy LOD + client-side
// Web Worker temporal SQL for intellectual-lineage, world-twin-forecast, and geotimeSeries).
// Uses pinned criteria policy design-default@2026-12-18.2.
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

export const COSMIC_PHASE2_DECISION_ID = 'yataverse.uiux.cosmic-phase2-catalog-temporal' as const;
export const COSMIC_PHASE2_SCOPE = 'codex:AWAI-4751' as const;
export type CosmicPhase2DesignDecision = PositionMapDesignDecision;

export const COSMIC_PHASE2_OPTION_A =
  'a-yataverse-ipfs-scale-gated-catalogs-plus-client-temporal-sql' as const;
export const COSMIC_PHASE2_OPTION_B = 'b-inline-bundle-catalogs-in-worker' as const;
export const COSMIC_PHASE2_OPTION_C = 'c-external-astronomy-apis' as const;

const noGate = {
  physicalPresence: false,
  legalOrContract: false,
  realMoney: false,
  thirdPartyImpact: false,
} as const;

const OPTIONS: PositionMapDesignDecisionOption[] = [
  {
    id: COSMIC_PHASE2_OPTION_A,
    title: 'Self-hosted Yataverse /ipfs deterministic gzip + two-pin SHA-256 catalogs fetched lazily only on active scale (L2/L3/L4) plus client-side Web Worker temporal SQL for intellectual-lineage, world-twin-forecast, and geotimeSeries tracks (0 server SQL, 0 external hosts)',
    gate: { features: { ...noGate } },
  },
  {
    id: COSMIC_PHASE2_OPTION_B,
    title: 'Inline star, Messier, minor-body, and galaxy catalogs directly inside yataverse-bytes Worker JS bundle (bloats Worker upload and violates scale-gated lazy LOD)',
    gate: { features: { ...noGate } },
  },
  {
    id: COSMIC_PHASE2_OPTION_C,
    title: 'Query third-party external astronomy APIs (JPL Horizons / VizieR / NED) at runtime from the browser or Worker',
    gate: { features: { ...noGate } },
  },
];

const SCORES: Record<string, Record<string, number>> = {
  [COSMIC_PHASE2_OPTION_A]: {
    'verified-goal-throughput': 10,
    reversibility: 9,
    'canonical-source-alignment': 10,
    'impact-containment': 10,
    'operational-simplicity': 9,
    'cost-performance': 10,
  },
  [COSMIC_PHASE2_OPTION_B]: {
    'verified-goal-throughput': 6,
    reversibility: 8,
    'canonical-source-alignment': 5,
    'impact-containment': 6,
    'operational-simplicity': 7,
    'cost-performance': 3,
  },
  [COSMIC_PHASE2_OPTION_C]: {
    'verified-goal-throughput': 5,
    reversibility: 4,
    'canonical-source-alignment': 1,
    'impact-containment': 2,
    'operational-simplicity': 4,
    'cost-performance': 3,
  },
};

const EVIDENCE: Record<string, string[]> = {
  [COSMIC_PHASE2_OPTION_A]: [
    'Pins verifiable L2/L3/L4 public-domain catalogs on immutable /ipfs/<cid> and connects real temporal lineage, forecast, and geotime tracks in one Worker release',
    'Read-only immutable blocks plus additive manifest route with zero DO migrations; rollback is a single Worker version revert',
    'Reuses the AWAI-4717 deterministic gzip + CIDv1 + two-pin SHA-256 pattern, AWAI-4699 world-twin-forecast guards, and client Web Worker SQL engine',
    'Strict scale-gated lazy LOD guarantees L0/L1 perform 0 cosmic catalog fetches, L2/L3/L4 skip basemap and L0 temporal compute, and 0 external hosts are contacted',
    'Clean modular separation: catalog-ingest CLI, pure manifest, browser SubtleCrypto loader, and temporal SQL dataset adapter',
    'Compact <40 KiB gzipped L3 catalog and lazy browser DecompressionStream decoding keep Worker bundle size, memory, and edge cost minimal',
  ],
  [COSMIC_PHASE2_OPTION_B]: [
    'Works offline immediately but ships unused star/galaxy data to every Earth Map or API visitor',
    'Straightforward to extract into /ipfs blocks later',
    'Violates the Phase 2 self-hosted /ipfs scale-gated lazy LOD architecture',
    'Inflates every SPA/Worker download and prevents per-scale independent catalog pinning and cache invalidation',
    'Eliminates one async fetch at the cost of coupling astronomical data updates to Worker redeploys',
    'Bloats Worker bundle and JS parse cost on mobile/WebView clients even when only viewing L0 Earth or L1 Moon',
  ],
  [COSMIC_PHASE2_OPTION_C]: [
    'Provides live upstream records but stalls UI on third-party latency and breaks reproducibility',
    'Requires ripping out external HTTP dependencies and rewriting caching later',
    'Directly violates the zero-external-runtime-API standing directive and Green-Cross egress-off baseline',
    'Exposes client traffic to external hosts, violating externalCatalogHostsAllowed: [] fail-closed contract',
    'Adds upstream schema drift, rate-limit handling, and partial outage failure modes',
    'Incurs repeated external round trips and breaks deterministic SHA-256 content-addressed verification',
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

function buildCosmicPhase2DesignDecision(): CosmicPhase2DesignDecision {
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
  const draft: CosmicPhase2DesignDecision = {
    decisionId: COSMIC_PHASE2_DECISION_ID,
    question: 'How should AWAI-4751 serve L2/L3/L4 astronomical catalogs and integrate historical & forecast temporal datasets on yataverse.com?',
    scope: COSMIC_PHASE2_SCOPE,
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
    observedAt: '2026-12-29T00:00:00.000Z',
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
    decisionId: COSMIC_PHASE2_DECISION_ID,
    scope: COSMIC_PHASE2_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? COSMIC_PHASE2_OPTION_A,
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

export const cosmicPhase2DesignDecision: CosmicPhase2DesignDecision =
  buildCosmicPhase2DesignDecision();

export function recomputeCosmicPhase2DesignDecision(decision: CosmicPhase2DesignDecision) {
  return recomputeDesignDecisionFor(decision, {
    decisionId: COSMIC_PHASE2_DECISION_ID,
    scope: COSMIC_PHASE2_SCOPE,
  });
}
