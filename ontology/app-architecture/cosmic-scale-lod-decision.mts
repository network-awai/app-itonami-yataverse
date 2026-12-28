// AWAI-4749: Canonical DesignDecision for Cosmic-Scale Hierarchical Digital Twin (L0 → L4)
// and Scale-Gated Lazy Computation (LOD) in yataverse.com.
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

export const COSMIC_SCALE_LOD_DECISION_ID = 'yataverse.uiux.cosmic-scale-hierarchical-lod' as const;
export const COSMIC_SCALE_LOD_SCOPE = 'codex:AWAI-4749' as const;
export type CosmicScaleLodDesignDecision = PositionMapDesignDecision;

export const COSMIC_SCALE_LOD_OPTION_A = 'a-hierarchical-frames-scale-gated-lod' as const;
export const COSMIC_SCALE_LOD_OPTION_B = 'b-eager-all-scale-ephemeris' as const;
export const COSMIC_SCALE_LOD_OPTION_C = 'c-external-ephemeris-api-flat-coords' as const;

const noGate = {
  physicalPresence: false,
  legalOrContract: false,
  realMoney: false,
  thirdPartyImpact: false,
} as const;

const OPTIONS: PositionMapDesignDecisionOption[] = [
  {
    id: COSMIC_SCALE_LOD_OPTION_A,
    title: 'Hierarchical relative reference frames (L0–L4) + strict active-scale lazy LOD + analytical pure .mts ephemeris (0 external APIs, 0 inactive-scale compute)',
    gate: { features: { ...noGate } },
  },
  {
    id: COSMIC_SCALE_LOD_OPTION_B,
    title: 'Eagerly compute all 5 cosmic scales (L0 Earth through L4 Cosmos) and Natural Earth basemap on every animation tick',
    gate: { features: { ...noGate } },
  },
  {
    id: COSMIC_SCALE_LOD_OPTION_C,
    title: 'External JPL/NASA ephemeris HTTP API combined with a single flat global coordinate space',
    gate: { features: { ...noGate } },
  },
];

const SCORES: Record<string, Record<string, number>> = {
  [COSMIC_SCALE_LOD_OPTION_A]: {
    'verified-goal-throughput': 10,
    reversibility: 9,
    'canonical-source-alignment': 10,
    'impact-containment': 10,
    'operational-simplicity': 9,
    'cost-performance': 10,
  },
  [COSMIC_SCALE_LOD_OPTION_B]: {
    'verified-goal-throughput': 6,
    reversibility: 8,
    'canonical-source-alignment': 5,
    'impact-containment': 6,
    'operational-simplicity': 6,
    'cost-performance': 2,
  },
  [COSMIC_SCALE_LOD_OPTION_C]: {
    'verified-goal-throughput': 5,
    reversibility: 5,
    'canonical-source-alignment': 2,
    'impact-containment': 2,
    'operational-simplicity': 4,
    'cost-performance': 3,
  },
};

const EVIDENCE: Record<string, string[]> = {
  [COSMIC_SCALE_LOD_OPTION_A]: [
    'Delivers L0–L4 cosmic twin, unified timeline, and verifiable computeBudgetReceipt LOD receipts in one Worker deploy',
    'Pure .mts engine and read-only route with zero DO migrations; rollback is a single Worker version revert',
    'Preserves AWAI-4734 3D Globe default, self-hosted Yataverse /ipfs basemap, zero external deps, and honest epistemicStatus tags',
    'Strict scale-gated dispatcher computes exactly 1 active scale; L1–L4 skip the 1 MB Natural Earth /ipfs fetch and L0 triangulation',
    'Reuses already-installed deck.gl 9.4.2 OrbitView and _GlobeView with zero new runtime packages',
    'Quantized 60s terminator cache and lazy L3 spiral-arm geometry keep CPU, memory, and edge cost minimal on WebView/mobile',
  ],
  [COSMIC_SCALE_LOD_OPTION_B]: [
    'Covers all scales visually but violates the owner requirement to skip unnecessary inactive-scale computation',
    'Easy to refactor into lazy dispatch later',
    'Conflicts with the explicit scale-gated compute constraint',
    'Loads 1 MB Natural Earth GeoJSON and triangulates 984 airports even when inspecting the Solar System or Cosmos',
    'Avoids dispatch branching at the cost of coupled state updates',
    'Wastes CPU/GPU and memory every tick on inactive planetary, galactic, and cosmological meshes',
  ],
  [COSMIC_SCALE_LOD_OPTION_C]: [
    'Higher precision ephemeris but stalls on network latency and loses float64 precision across 1e20+ spatial span',
    'Requires removing third-party API coupling and rewriting frame transforms later',
    'Breaks zero-external-dependency, Green-Cross egress-off, and self-hosted Yataverse guarantees',
    'Runtime egress to external astronomy hosts violates externalHosts: [] invariant',
    'Single flat coordinate space suffers catastrophic precision loss between meters on Earth and Mpc in Laniakea',
    'Introduces external rate limits, availability failure modes, and redundant network round trips',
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

function buildCosmicScaleLodDecision(): CosmicScaleLodDesignDecision {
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
  const draft: CosmicScaleLodDesignDecision = {
    decisionId: COSMIC_SCALE_LOD_DECISION_ID,
    question: 'Which architecture should power the AWAI-4749 cosmic-scale hierarchical digital twin (L0 Earth through L4 Cosmos) and timeline in yataverse.com?',
    scope: COSMIC_SCALE_LOD_SCOPE,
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
    decisionId: COSMIC_SCALE_LOD_DECISION_ID,
    scope: COSMIC_SCALE_LOD_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? COSMIC_SCALE_LOD_OPTION_A,
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

export const cosmicScaleLodDesignDecision: CosmicScaleLodDesignDecision =
  buildCosmicScaleLodDecision();

export function recomputeCosmicScaleLodDesignDecision(decision: CosmicScaleLodDesignDecision) {
  return recomputeDesignDecisionFor(decision, {
    decisionId: COSMIC_SCALE_LOD_DECISION_ID,
    scope: COSMIC_SCALE_LOD_SCOPE,
  });
}
