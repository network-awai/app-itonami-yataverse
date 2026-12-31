// AWAI-5044: Canonical DesignDecision for Phase 5A — 14-Band Seamless Bridge /ipfs Tiles
// (L0.5, L-0.5, L-1.5, L-2.5) + Dynamic Urban & Mobility Ontology (Live JMA Weather, Events,
// k>=15 Anonymized Human Flow, Traffic Volume, Transit Vehicles, MLIT Vehicle Models & Recalls).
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

export const PHASE5_SEAMLESS_DYNAMIC_DECISION_ID =
  'yataverse.uiux.phase5-seamless-dynamic-urban-ontology' as const;
export const PHASE5_SEAMLESS_DYNAMIC_SCOPE = 'codex:AWAI-5044' as const;
export type Phase5SeamlessDynamicDesignDecision = PositionMapDesignDecision;

export const PHASE5_OPTION_A =
  'a-14band-bridge-ipfs-tiles-plus-edge-jma-and-privacy-gated-mobility-ontology' as const;
export const PHASE5_OPTION_B =
  'b-single-mega-city-bundle-no-bridge-tiers' as const;
export const PHASE5_OPTION_C =
  'c-third-party-commercial-traffic-and-weather-browser-apis' as const;

const noGate = {
  physicalPresence: false,
  legalOrContract: false,
  realMoney: false,
  thirdPartyImpact: false,
} as const;

const OPTIONS: PositionMapDesignDecisionOption[] = [
  {
    id: PHASE5_OPTION_A,
    title: 'Add 4 intermediate bridge /ipfs/<cid> spatial tiles (L0.5, L-0.5, L-1.5, L-2.5, each <25 KiB gz) plus an edge-collected JMA live weather dynamic urban & mobility ontology snapshot (k>=15 anonymized human flow, events, traffic links, transit vehicles, PII-redacted CV vehicle hypotheses -> VehicleModel -> RecallNotice -> UNSPSC v26 -> NTA-verified corporates -> e-Gov statutes), with 0 DO migrations, externalBrowserHostsRequired=[], and strict lazy LOD',
    gate: { features: { ...noGate } },
  },
  {
    id: PHASE5_OPTION_B,
    title: 'Ship a single mega Tokyo city bundle without intermediate bridge tiers (bloats initial load and preserves 100x scale jumps between Globe, Japan, Ward, and Underground layers)',
    gate: { features: { ...noGate } },
  },
  {
    id: PHASE5_OPTION_C,
    title: 'Call third-party commercial traffic, vehicle, and weather APIs directly from the browser (violates zero-external-browser-API, commercial licensing, CSP connect-src, and self-custody rules)',
    gate: { features: { ...noGate } },
  },
];

const SCORES: Record<string, Record<string, number>> = {
  [PHASE5_OPTION_A]: {
    'verified-goal-throughput': 10,
    reversibility: 10,
    'canonical-source-alignment': 10,
    'impact-containment': 10,
    'operational-simplicity': 9,
    'cost-performance': 10,
  },
  [PHASE5_OPTION_B]: {
    'verified-goal-throughput': 5,
    reversibility: 6,
    'canonical-source-alignment': 5,
    'impact-containment': 5,
    'operational-simplicity': 5,
    'cost-performance': 3,
  },
  [PHASE5_OPTION_C]: {
    'verified-goal-throughput': 4,
    reversibility: 4,
    'canonical-source-alignment': 1,
    'impact-containment': 2,
    'operational-simplicity': 4,
    'cost-performance': 3,
  },
};

const EVIDENCE: Record<string, string[]> = {
  [PHASE5_OPTION_A]: [
    'Ships 4 deterministic bridge /ipfs tiles (L0.5, L-0.5, L-1.5, L-2.5), live JMA weather edge merge with 2-pin /ipfs fallback, 24th catalog domain, and Wiki links cleanly in backend-only scope for Phase 5B (AWAI-5045)',
    'Zero Durable Object migrations (ADR-0031), immutable content-addressed /ipfs blocks, and stateless caches.default (300s TTL) allow instant single-step Worker rollback',
    'Aligns directly with Phase 4A/4B two-pin /ipfs contracts, k>=15 human-flow privacy, PII-redacted CV hypothesis epistemic separation, NTA corporate check digits, and e-Gov LawIds',
    'Strict L0..L4 -> 0 Sub-Earth tiles invariant preserved; JMA host allowlist blocks SSRF and browser externalBrowserHostsRequired remains empty',
    'Additive manifest/ontology/route structure keeps existing 4-tile Phase 4 manifest and web/src files completely untouched and conflict-free',
    'Each bridge tile is <25 KiB gzipped and dynamic snapshot <30 KiB gzipped, eliminating commercial traffic/weather API billing and redundant client downloads',
  ],
  [PHASE5_OPTION_B]: [
    'Leaves 100x visual scale jumps unresolved and forces heavy upfront downloads across orbital, archipelago, ward, and underground layers',
    'Reversible via Worker rollback, though monolithic payload must later be split and re-pinned',
    'Breaks scale-gated lazy LOD separation between geometry rendering and dynamic urban telemetry',
    'Delivers unnecessary ward/underground geometry and dynamic tables when inspecting unrelated viewpoints',
    'Couples orbital shells, Japan trunk lines, human flow meshes, and underground passages into one brittle artifact',
    'Inflates B2 egress, Worker memory, and browser parse latency for every zoom level',
  ],
  [PHASE5_OPTION_C]: [
    'Introduces external API keys, rate limits, and third-party flakiness that block deterministic CI and self-hosted verification',
    'Creates runtime vendor lock-in and external terms-of-service entanglement',
    'Directly violates zero-external-browser-API standing policy, CSP connect-src boundary, and self-custody bytes plane',
    'Leaks viewer IPs/coordinates to third parties and risks unverified commercial licensing or private plate/individual tracking exposure',
    'Requires secret key rotation, upstream schema drift maintenance, and external outage handling',
    'Incurs recurring per-request commercial traffic/weather fees where public JMA and pinned official statistics suffice',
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

function buildPhase5SeamlessDynamicDesignDecision(): Phase5SeamlessDynamicDesignDecision {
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
  const draft: Phase5SeamlessDynamicDesignDecision = {
    decisionId: PHASE5_SEAMLESS_DYNAMIC_DECISION_ID,
    question: 'How should AWAI-5044 add 14-band seamless bridge spatial scales (L0.5, L-0.5, L-1.5, L-2.5) and dynamic urban/mobility ontology (JMA weather, events, k>=15 human flow, traffic, vehicles, models, recalls, laws) on yataverse.com?',
    scope: PHASE5_SEAMLESS_DYNAMIC_SCOPE,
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
    observedAt: '2026-12-31T14:10:00.000Z',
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
    decisionId: PHASE5_SEAMLESS_DYNAMIC_DECISION_ID,
    scope: PHASE5_SEAMLESS_DYNAMIC_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? PHASE5_OPTION_A,
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

export const phase5SeamlessDynamicDesignDecision: Phase5SeamlessDynamicDesignDecision =
  buildPhase5SeamlessDynamicDesignDecision();

export function recomputePhase5SeamlessDynamicDesignDecision(decision: Phase5SeamlessDynamicDesignDecision) {
  return recomputeDesignDecisionFor(decision, {
    decisionId: PHASE5_SEAMLESS_DYNAMIC_DECISION_ID,
    scope: PHASE5_SEAMLESS_DYNAMIC_SCOPE,
  });
}
