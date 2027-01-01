// AWAI-5133: Canonical DesignDecision for Phase 7A — Worldwide 6 Flagship Cities
// (18 Total BIM Buildings) + 195-Country Universal Bridge /ipfs Data Plane,
// Global Spatial Router API & 26th Catalog Domain (sekai-tatemono-bim).
// Uses pinned criteria policy design-default@2026-12-18.2.
import {
  canonicalDesignCriteria,
  canonicalPositionMap,
  recomputeDesignDecisionFor,
  POSITION_MAP_CRITERIA_SET_ID,
  type PositionMapDesignDecision,
  type PositionMapDesignDecisionOption,
  type PositionMapDesignDecisionScore,
} from '../position-map/position-map.mts';

export const PHASE7_GLOBAL_BIM_DECISION_ID =
  'yataverse.ontology.phase7-global-building-twin' as const;
export const PHASE7_GLOBAL_BIM_SCOPE = 'codex:AWAI-5133' as const;
export type Phase7GlobalBimDesignDecision = PositionMapDesignDecision;

export const PHASE7_GLOBAL_BIM_OPTION_A =
  'a-global-spatial-router-crosswalk-6cities-195fallback-lazy-ipfs' as const;
export const PHASE7_GLOBAL_BIM_OPTION_B =
  'b-per-city-duplicated-ui-scenes-and-worker-routes' as const;
export const PHASE7_GLOBAL_BIM_OPTION_C =
  'c-external-commercial-3d-tiles-and-real-estate-saas-apis' as const;

const noGate = {
  physicalPresence: false,
  legalOrContract: false,
  realMoney: false,
  thirdPartyImpact: false,
} as const;

const OPTIONS: PositionMapDesignDecisionOption[] = [
  {
    id: PHASE7_GLOBAL_BIM_OPTION_A,
    title: 'Global Spatial Router + Multi-Jurisdiction Crosswalk (LEI/Overture/SEC/PLUTO/HM Land Registry/DVF/URA/NSW/PLATEAU) + 6 Flagship World Cities & 195-Country Fallback + Single-Region/Single-Building Lazy /ipfs Packs',
    gate: { features: { ...noGate } },
  },
  {
    id: PHASE7_GLOBAL_BIM_OPTION_B,
    title: 'Per-city duplicated UI scenes and Worker routes (multiplies routing surface, duplicates Tokyo Phase 6A BIM data, and fragments crosswalk schemas across cities)',
    gate: { features: { ...noGate } },
  },
  {
    id: PHASE7_GLOBAL_BIM_OPTION_C,
    title: 'External commercial 3D Tiles and real-estate SaaS runtime APIs (introduces commercial per-call fees, external runtime egress, vendor lock-in, and unverified registry drift)',
    gate: { features: { ...noGate } },
  },
];

// Weighted against design-default@2026-12-18.2 [4, 3, 3, 2, 1, 3]:
//   Option A: 9*4 + 9*3 + 9*3 + 8*2 + 8*1 + 9*3 = 36+27+27+16+8+27 = 141
//   Option B: 7*4 + 7*3 + 6*3 + 7*2 + 4*1 + 7*3 = 28+21+18+14+4+21 = 106
//   Option C: 7*4 + 6*3 + 5*3 + 5*2 + 6*1 + 5*3 = 28+18+15+10+6+15 = 92
const SCORES: Record<string, Record<string, number>> = {
  [PHASE7_GLOBAL_BIM_OPTION_A]: {
    'verified-goal-throughput': 9,
    reversibility: 9,
    'canonical-source-alignment': 9,
    'impact-containment': 8,
    'operational-simplicity': 8,
    'cost-performance': 9,
  },
  [PHASE7_GLOBAL_BIM_OPTION_B]: {
    'verified-goal-throughput': 7,
    reversibility: 7,
    'canonical-source-alignment': 6,
    'impact-containment': 7,
    'operational-simplicity': 4,
    'cost-performance': 7,
  },
  [PHASE7_GLOBAL_BIM_OPTION_C]: {
    'verified-goal-throughput': 7,
    reversibility: 6,
    'canonical-source-alignment': 5,
    'impact-containment': 5,
    'operational-simplicity': 6,
    'cost-performance': 5,
  },
};

const EVIDENCE: Record<string, string[]> = {
  [PHASE7_GLOBAL_BIM_OPTION_A]: [
    'Unifies 6 flagship world cities (18 total BIM buildings, reusing Tokyo Phase 6A without duplication) plus a 195-country UN M49/ISO 3166 fallback bridge behind one generalized spatial router and 26th catalog domain',
    'Zero Durable Object migrations, immutable content-addressed 2-pin /ipfs blocks, and stateless read-only Worker routes allow clean single-version rollback',
    'Maintains one canonical typed .mts ontology crosswalking GLEIF LEI (ISO 17442), ISO 19650, IFC 4.3, Brick, UNSPSC v26, Overture H3, SEC/PLUTO, HM Land Registry, SIRENE/DVF, ACRA/URA, ABN/NSW, and MLIT PLATEAU',
    'Enforces strict natural-person PII and raw-contract exclusion, Tier 3 kagitaba:// E2EE metadata slots, SSRF-allowlisted weather, and 0-byte inactive-region spatial gating',
    'Single parameterized router (/regions-manifest, /region/:regionId/*, /global-weather/:regionId) reuses existing B2 block verification and 300s edge cache with zero duplicated Tokyo blocks',
    'Uses zero-cost public registries, Murakumo Qwen4 falsifier drafting, and lazy per-region /ipfs packs with zero commercial 3D Tiles or SaaS runtime fees',
  ],
  [PHASE7_GLOBAL_BIM_OPTION_B]: [
    'Ships individual city routes, but duplicates schema, traversal, and weather wiring across 6 cities and delays universal 195-country fallback coverage',
    'Worker rollback stays possible, yet keeping 6 duplicated route handlers and manifests synchronized raises regression surface',
    'Splits crosswalk logic and building schemas into city-specific forks instead of one shared global OaC ontology',
    'Requires repeating PII, E2EE, and SSRF policy checks across every duplicated city route and UI scene',
    'Multiplies operational endpoints, cache keys, and maintenance overhead linearly with each new city',
    'Avoids commercial SaaS fees while wasting engineering and payload duplication budgets on repeated Tokyo and per-city boilerplate',
  ],
  [PHASE7_GLOBAL_BIM_OPTION_C]: [
    'Quickly streams commercial 3D tiles, but third-party rate limits and schema drift hinder deterministic CI and offline 2-pin verification',
    'Creates runtime vendor lock-in and external API contract dependencies that complicate clean rollback',
    'Delegates building geometry and real-estate taxonomy outside the canonical OaC / ontology SDK source of truth',
    'Introduces external runtime browser/server hosts and complicates fail-closed PII and private-contract boundary guarantees',
    'Reduces local data modeling code while adding vendor key rotation, SLA monitoring, and third-party outage recovery',
    'Incurs recurring commercial 3D Tiles and real-estate API usage fees where public official registries and B2 /ipfs packs suffice',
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

function buildPhase7GlobalBuildingTwinDesignDecision(): Phase7GlobalBimDesignDecision {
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
  const draft: Phase7GlobalBimDesignDecision = {
    decisionId: PHASE7_GLOBAL_BIM_DECISION_ID,
    question: 'How should AWAI-5133 model, validate, pin, and serve the worldwide 6 flagship cities (18 total BIM buildings) and 195-country universal bridge /ipfs data plane on yataverse.com?',
    scope: PHASE7_GLOBAL_BIM_SCOPE,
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
    observedAt: '2027-01-01T05:10:00.000Z',
    inputsDigest: '',
    policyRef: { ...canonicalPositionMap.designDecision.policyRef },
  };
  const computed = recomputeDesignDecisionFor(draft, {
    decisionId: PHASE7_GLOBAL_BIM_DECISION_ID,
    scope: PHASE7_GLOBAL_BIM_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? PHASE7_GLOBAL_BIM_OPTION_A,
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

export const phase7GlobalBuildingTwinDesignDecision: Phase7GlobalBimDesignDecision =
  buildPhase7GlobalBuildingTwinDesignDecision();

export function recomputePhase7GlobalBuildingTwinDesignDecision(decision: Phase7GlobalBimDesignDecision) {
  return recomputeDesignDecisionFor(decision, {
    decisionId: PHASE7_GLOBAL_BIM_DECISION_ID,
    scope: PHASE7_GLOBAL_BIM_SCOPE,
  });
}
