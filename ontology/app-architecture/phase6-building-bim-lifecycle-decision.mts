// AWAI-5108: Canonical DesignDecision for Phase 6A — Tokyo Station 3-Building Pilot
// (Public-Photo BIM + 9-Domain Building Lifecycle 2-Pin /ipfs + Lazy Single-Building API).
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

export const PHASE6_BUILDING_BIM_DECISION_ID =
  'yataverse.ontology.phase6-building-bim-lifecycle' as const;
export const PHASE6_BUILDING_BIM_SCOPE = 'codex:AWAI-5108' as const;
export type Phase6BuildingBimDesignDecision = PositionMapDesignDecision;

export const PHASE6_BIM_OPTION_A =
  'a-parametric-oac-bim-9domain-lifecycle-3tier-e2ee-lazy-ipfs' as const;
export const PHASE6_BIM_OPTION_B =
  'b-detached-binary-ifc-gltf-plus-external-json-tables' as const;
export const PHASE6_BIM_OPTION_C =
  'c-external-commercial-bim-and-real-estate-saas-apis' as const;

const noGate = {
  physicalPresence: false,
  legalOrContract: false,
  realMoney: false,
  thirdPartyImpact: false,
} as const;

const OPTIONS: PositionMapDesignDecisionOption[] = [
  {
    id: PHASE6_BIM_OPTION_A,
    title: 'Parametric OaC BIM + 9-Domain Lifecycle + 3-Tier Epistemic/E2EE Separation + Single-Building Lazy /ipfs Packs (compact L-2 index <4 KiB gz plus on-demand per-building packs, 0 DO migrations, strict natural-person PII and raw-contract exclusion)',
    gate: { features: { ...noGate } },
  },
  {
    id: PHASE6_BIM_OPTION_B,
    title: 'Detached binary IFC/glTF files paired with external JSON tables (breaks content-addressed single-source parity, bloats client loads, and weakens fail-closed epistemic/E2EE validation)',
    gate: { features: { ...noGate } },
  },
  {
    id: PHASE6_BIM_OPTION_C,
    title: 'External commercial BIM and real-estate SaaS APIs (introduces recurring fees, vendor lock-in, third-party data egress, and runtime dependency risk)',
    gate: { features: { ...noGate } },
  },
];

// Weighted against design-default@2026-12-18.2 [4, 3, 3, 2, 1, 3]:
//   Option A: 9*4 + 8*3 + 9*3 + 8*2 + 8*1 + 9*3 = 36+24+27+16+8+27 = 138
//   Option B: 7*4 + 7*3 + 6*3 + 7*2 + 7*1 + 7*3 = 28+21+18+14+7+21 = 109
//   Option C: 7*4 + 6*3 + 5*3 + 6*2 + 8*1 + 5*3 = 28+18+15+12+8+15 = 96
const SCORES: Record<string, Record<string, number>> = {
  [PHASE6_BIM_OPTION_A]: {
    'verified-goal-throughput': 9,
    reversibility: 8,
    'canonical-source-alignment': 9,
    'impact-containment': 8,
    'operational-simplicity': 8,
    'cost-performance': 9,
  },
  [PHASE6_BIM_OPTION_B]: {
    'verified-goal-throughput': 7,
    reversibility: 7,
    'canonical-source-alignment': 6,
    'impact-containment': 7,
    'operational-simplicity': 7,
    'cost-performance': 7,
  },
  [PHASE6_BIM_OPTION_C]: {
    'verified-goal-throughput': 7,
    reversibility: 6,
    'canonical-source-alignment': 5,
    'impact-containment': 6,
    'operational-simplicity': 8,
    'cost-performance': 5,
  },
};

const EVIDENCE: Record<string, string[]> = {
  [PHASE6_BIM_OPTION_A]: [
    'Delivers all 3 Tokyo Station landmark buildings across all 9 lifecycle domains with 2-pin /ipfs blocks, lazy single-building Worker APIs, 25th catalog domain, and 6 Object Wiki anchors cleanly in backend-only scope',
    'Zero Durable Object migrations, immutable content-addressed /ipfs blocks, and stateless read-only Worker routes support single-step Worker version rollback',
    'Keeps one typed canonical .mts ontology aligned with IFC 4.3, Brick Schema, UNSPSC v26, MLIT PLATEAU, e-Gov Law API, and NTA 13-digit corporate numbers plus 3-tier epistemic/E2EE separation',
    'Strictly enforces piiExcluded=true, containsNaturalPersonPii=false, containsRawContractText=false, publicSummaryOnly=true, and zero external runtime browser hosts',
    'Compact L-2 index (<4 KiB gz) and per-building lazy packs reuse existing Worker B2 block-read and cache patterns without adding new storage planes or services',
    'Eliminates commercial BIM/real-estate SaaS subscriptions and avoids downloading unused building packs at coarse zoom levels',
  ],
  [PHASE6_BIM_OPTION_B]: [
    'Delivers geometry viewers quickly, though cross-domain equipment, contract, and statute links must be reconciled separately',
    'Content-addressed files are replaceable, yet keeping binary meshes and external tables synchronized raises rollback drift',
    'Splits schema truth between binary IFC/glTF exports and detached JSON tables, weakening single-source OaC guarantees',
    'Requires duplicated PII and visibility-tier checks across binary metadata headers and external relational JSON exports',
    'Operates separate mesh conversion and tabular join pipelines alongside existing /ipfs ontology modules',
    'Larger binary payloads inflate B2 egress and browser parse costs compared to compact parametric JSON slices',
  ],
  [PHASE6_BIM_OPTION_C]: [
    'Accelerates initial prototype wiring, but API rate limits and schema changes slow deterministic CI verification',
    'Creates runtime vendor lock-in and external terms-of-service entanglement that hinder clean rollback',
    'Delegates canonical building lifecycle schemas outside the OaC / ontology SDK source of truth',
    'Sends viewer queries to external commercial endpoints and complicates strict PII and private-contract boundary guarantees',
    'Minimizes local modeling code at the cost of API credential lifecycle and third-party outage management',
    'Incurs recurring commercial per-seat and per-request fees where public official registries and self-hosted packs suffice',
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

function buildPhase6BuildingBimLifecycleDesignDecision(): Phase6BuildingBimDesignDecision {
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
  const draft: Phase6BuildingBimDesignDecision = {
    decisionId: PHASE6_BUILDING_BIM_DECISION_ID,
    question: 'How should AWAI-5108 model, validate, pin, and serve the Tokyo Station 3-building public-photo BIM and 9-domain building lifecycle pilot on yataverse.com?',
    scope: PHASE6_BUILDING_BIM_SCOPE,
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
    observedAt: '2027-01-01T03:25:00.000Z',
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
    decisionId: PHASE6_BUILDING_BIM_DECISION_ID,
    scope: PHASE6_BUILDING_BIM_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? PHASE6_BIM_OPTION_A,
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

export const phase6BuildingBimLifecycleDesignDecision: Phase6BuildingBimDesignDecision =
  buildPhase6BuildingBimLifecycleDesignDecision();

export function recomputePhase6BuildingBimLifecycleDesignDecision(decision: Phase6BuildingBimDesignDecision) {
  return recomputeDesignDecisionFor(decision, {
    decisionId: PHASE6_BUILDING_BIM_DECISION_ID,
    scope: PHASE6_BUILDING_BIM_SCOPE,
  });
}
