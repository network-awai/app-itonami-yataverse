// AWAI-4800: Canonical DesignDecision for Sub-Earth Phase 4 (Tokyo Station / Marunouchi)
// Two-stage self-hosted /ipfs spatial tiles (L-1..L-3) plus on-demand 7-hop semantic graph (L-4).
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

export const SUB_EARTH_PHASE4_DECISION_ID = 'yataverse.uiux.sub-earth-phase4-tokyo-station' as const;
export const SUB_EARTH_PHASE4_SCOPE = 'codex:AWAI-4800' as const;
export type SubEarthPhase4DesignDecision = PositionMapDesignDecision;

export const SUB_EARTH_PHASE4_OPTION_A =
  'a-two-stage-ipfs-spatial-tiles-plus-ondemand-7hop-graph' as const;
export const SUB_EARTH_PHASE4_OPTION_B = 'b-embed-all-semantic-hops-in-3d-tiles' as const;
export const SUB_EARTH_PHASE4_OPTION_C = 'c-external-streetview-and-commercial-map-apis' as const;

const noGate = {
  physicalPresence: false,
  legalOrContract: false,
  realMoney: false,
  thirdPartyImpact: false,
} as const;

const OPTIONS: PositionMapDesignDecisionOption[] = [
  {
    id: SUB_EARTH_PHASE4_OPTION_A,
    title: 'Two-stage self-hosted /ipfs/<cid> spatial tiles separating Sub-Earth geometry (L-1 City, L-2 PLATEAU 3D Buildings, L-3 Street Objects) from an on-demand L-4 7-hop semantic ontology graph (Construction, Procurement, UNSPSC v26, Corporate, Road Traffic Act / Building Standards Act), with strict L0+ -> 0 Sub-Earth tiles lazy LOD, 0 DO migrations, fail-closed Street View PII gate, and strict observed vs hypothesis separation',
    gate: { features: { ...noGate } },
  },
  {
    id: SUB_EARTH_PHASE4_OPTION_B,
    title: 'Embed all 7 semantic ontology hops (procurement, UNSPSC v26, corporate registries, statute articles) directly inside every L-2/L-3 3D geometry tile (bloats tile payloads and violates scale-gated lazy LOD)',
    gate: { features: { ...noGate } },
  },
  {
    id: SUB_EARTH_PHASE4_OPTION_C,
    title: 'Load external Street View and commercial vector/3D map APIs directly at runtime (violates self-hosted zero-external-API, licensing, and PII self-custody directives)',
    gate: { features: { ...noGate } },
  },
];

const SCORES: Record<string, Record<string, number>> = {
  [SUB_EARTH_PHASE4_OPTION_A]: {
    'verified-goal-throughput': 10,
    reversibility: 10,
    'canonical-source-alignment': 10,
    'impact-containment': 10,
    'operational-simplicity': 9,
    'cost-performance': 10,
  },
  [SUB_EARTH_PHASE4_OPTION_B]: {
    'verified-goal-throughput': 6,
    reversibility: 7,
    'canonical-source-alignment': 5,
    'impact-containment': 6,
    'operational-simplicity': 5,
    'cost-performance': 3,
  },
  [SUB_EARTH_PHASE4_OPTION_C]: {
    'verified-goal-throughput': 4,
    reversibility: 4,
    'canonical-source-alignment': 1,
    'impact-containment': 2,
    'operational-simplicity': 4,
    'cost-performance': 3,
  },
};

const EVIDENCE: Record<string, string[]> = {
  [SUB_EARTH_PHASE4_OPTION_A]: [
    'Ships all 4 deterministic Tokyo Station / Marunouchi tiles, 2-pin /ipfs/<cid> Worker APIs, 19th catalog domain, and Wiki 7-hop links cleanly without touching frontend files',
    'Zero Durable Object migrations (ADR-0031) and immutable content-addressed /ipfs blocks allow single-step Worker version rollback',
    'Aligns directly with AWAI-4754/4755 two-pin /ipfs tiles, Keshiki AWAI-4769 fail-closed PII gate, and observed vs hypothesis epistemic separation',
    'Strict scale-gated frustum LOD returns 0 Sub-Earth tiles on L0..L4, excludes external hosts, and isolates public corporate/statute data from personal PII',
    'Pure ontology + ingest script + stateless read-only Worker routes keep backend/frontend PRs conflict-free for Phase 4B (AWAI-4801)',
    'All 4 gzipped tiles remain compact (<30 KiB each), eliminating per-user external map API billing and repeated server graph rebuilds',
  ],
  [SUB_EARTH_PHASE4_OPTION_B]: [
    'Delivers combined payloads early but slows geometry parsing and duplicates corporate/statute nodes across street tiles',
    'Reversible via Worker rollback, though tile schemas must later be split and re-pinned',
    'Weakens scale-gated lazy LOD separation between geometry rendering and semantic inspection',
    'Expands every street frustum response with full corporate/legal graphs even when uninspected',
    'Duplicates statute and corporate updates across multiple spatial tiles instead of one canonical L-4 graph',
    'Exceeds compact tile budgets and wastes B2 egress and client memory on unselected buildings',
  ],
  [SUB_EARTH_PHASE4_OPTION_C]: [
    'Fast prototype but introduces external API keys, quotas, and network failures blocking autonomous CI',
    'Creates runtime dependency lock-in and external terms-of-service entanglement',
    'Directly violates zero-external-API standing policy, CSP connect-src boundary, and self-hosted bytes plane',
    'Exposes viewer metadata externally and risks unredacted face/plate Street View PII leakage',
    'Requires API-key rotation, upstream schema drift handling, and third-party availability monitoring',
    'Incurs recurring per-tile commercial API billing where open PLATEAU/e-Gov/NTA metadata suffices',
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

function buildSubEarthPhase4DesignDecision(): SubEarthPhase4DesignDecision {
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
  const draft: SubEarthPhase4DesignDecision = {
    decisionId: SUB_EARTH_PHASE4_DECISION_ID,
    question: 'How should AWAI-4800 package, gate, and serve Tokyo Station / Marunouchi Sub-Earth 3D geometry tiles and the 7-hop cross-domain ontology graph on yataverse.com?',
    scope: SUB_EARTH_PHASE4_SCOPE,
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
    observedAt: '2026-12-29T09:30:00.000Z',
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
    decisionId: SUB_EARTH_PHASE4_DECISION_ID,
    scope: SUB_EARTH_PHASE4_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? SUB_EARTH_PHASE4_OPTION_A,
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

export const subEarthPhase4DesignDecision: SubEarthPhase4DesignDecision =
  buildSubEarthPhase4DesignDecision();

export function recomputeSubEarthPhase4DesignDecision(decision: SubEarthPhase4DesignDecision) {
  return recomputeDesignDecisionFor(decision, {
    decisionId: SUB_EARTH_PHASE4_DECISION_ID,
    scope: SUB_EARTH_PHASE4_SCOPE,
  });
}
