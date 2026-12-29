// AWAI-4754: Canonical DesignDecision for Cosmic-Scale Digital Twin Phase 3
// (Live real-time public-domain telemetry collected & pinned to /ipfs/<cid>
// plus multi-domain L0 spatial projection shards & scale-gated lazy LOD).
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

export const COSMIC_PHASE3_DECISION_ID = 'yataverse.uiux.cosmic-phase3-realtime-zoom' as const;
export const COSMIC_PHASE3_SCOPE = 'codex:AWAI-4754' as const;
export type CosmicPhase3DesignDecision = PositionMapDesignDecision;

export const COSMIC_PHASE3_OPTION_A =
  'a-edge-collected-and-ipfs-pinned-realtime-plus-scale-gated-domain-shards' as const;
export const COSMIC_PHASE3_OPTION_B = 'b-browser-direct-third-party-polling' as const;
export const COSMIC_PHASE3_OPTION_C = 'c-durable-object-stateful-stream' as const;

const noGate = {
  physicalPresence: false,
  legalOrContract: false,
  realMoney: false,
  thirdPartyImpact: false,
} as const;

const OPTIONS: PositionMapDesignDecisionOption[] = [
  {
    id: COSMIC_PHASE3_OPTION_A,
    title: 'Allowlisted US-Gov public-domain real-time telemetry collected into typed Yataverse Ontology Objects/Links, pinned to immutable /ipfs/<cid> (2-pin SHA-256), served via same-origin edge-cached GET /ontology/v1/realtime/snapshot (browser externalHosts: [], 0 server SQL, 0 DO migrations) plus multi-domain L0 spatial shards pinned to /ipfs/<cid> with hysteresis continuous zoom and scale-gated lazy LOD',
    gate: { features: { ...noGate } },
  },
  {
    id: COSMIC_PHASE3_OPTION_B,
    title: 'Browser calls third-party real-time APIs directly from client JavaScript (violates zero-external-browser-host standing policy, CSP connect-src boundary, and reproducibility)',
    gate: { features: { ...noGate } },
  },
  {
    id: COSMIC_PHASE3_OPTION_C,
    title: 'Maintain a Durable Object stateful telemetry stream and shard registry (requires Durable Object schema migrations violating ADR-0031 zero-DO rollback invariant)',
    gate: { features: { ...noGate } },
  },
];

const SCORES: Record<string, Record<string, number>> = {
  [COSMIC_PHASE3_OPTION_A]: {
    'verified-goal-throughput': 10,
    reversibility: 9,
    'canonical-source-alignment': 10,
    'impact-containment': 10,
    'operational-simplicity': 9,
    'cost-performance': 10,
  },
  [COSMIC_PHASE3_OPTION_B]: {
    'verified-goal-throughput': 5,
    reversibility: 5,
    'canonical-source-alignment': 1,
    'impact-containment': 2,
    'operational-simplicity': 5,
    'cost-performance': 4,
  },
  [COSMIC_PHASE3_OPTION_C]: {
    'verified-goal-throughput': 6,
    reversibility: 2,
    'canonical-source-alignment': 3,
    'impact-containment': 4,
    'operational-simplicity': 3,
    'cost-performance': 4,
  },
};

const EVIDENCE: Record<string, string[]> = {
  [COSMIC_PHASE3_OPTION_A]: [
    'Delivers live USGS/NASA/NOAA/CelesTrak telemetry ontology, 2-pin /ipfs fallback, 3 grounded L0 domain shards, and 17th catalog/wiki domain in a single conflict-free backend PR',
    'Zero Durable Object migrations and immutable /ipfs/<cid> artifacts mean rollback is a single Worker version revert to the prior deployment ID',
    'Follows live-external-egress-standing (strict HTTPS allowlist + SSRF guard + commercial-ok-body B2-only) and AWAI-4717/AWAI-4751 two-pin /ipfs patterns',
    'Browser connects strictly same-origin (externalBrowserHostsRequired: []), server SQL stays 0, and scale filtering keeps L1/L2 free of Earth-only payloads',
    'Clean separation into pure ontology normalizers, CLI ingest scripts, stateless caches.default edge route, and read-only catalog/wiki projections',
    'Compact <30 KiB gzipped L0 domain shards and 180s edge cache minimize B2 reads, Worker CPU, and client transfer bytes',
  ],
  [COSMIC_PHASE3_OPTION_B]: [
    'Quick to prototype but exposes every visitor to third-party timeouts, CORS failures, and rate limits',
    'Requires removing client polling and re-architecting same-origin routes later',
    'Violates the zero-external-browser-host policy and strict CSP connect-src boundary',
    'Leaks client IP/metadata directly to 4 external hosts and breaks reproducible content-addressed fallback',
    'Pushes upstream schema drift and retry logic into every client session',
    'Multiplies external requests by viewer count with zero shared edge caching',
  ],
  [COSMIC_PHASE3_OPTION_C]: [
    'Supports push streams but delays delivery behind stateful lifecycle and migration review',
    'Durable Object class/schema migrations break single-step Worker version rollback (ADR-0031)',
    'Conflicts with Yataverse zero-DO bytes-plane standing guardrail and read-only snapshot design',
    'Introduces stateful singleton coordination and potential hot-key contention during traffic spikes',
    'Adds alarms, storage schemas, and migration bookkeeping unnecessary for 180s telemetry snapshots',
    'Incurs Durable Object duration/storage billing where stateless caches.default suffices',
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

function buildCosmicPhase3DesignDecision(): CosmicPhase3DesignDecision {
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
  const draft: CosmicPhase3DesignDecision = {
    decisionId: COSMIC_PHASE3_DECISION_ID,
    question: 'How should AWAI-4754 collect, verify, pin, and serve live US-Gov real-time Earth/space telemetry and multi-domain L0 spatial shards on yataverse.com?',
    scope: COSMIC_PHASE3_SCOPE,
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
    observedAt: '2026-12-29T06:10:00.000Z',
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
    decisionId: COSMIC_PHASE3_DECISION_ID,
    scope: COSMIC_PHASE3_SCOPE,
  });
  return {
    ...draft,
    totals: computed.totals,
    ranking: computed.ranking,
    chosenOptionId: computed.winner ?? COSMIC_PHASE3_OPTION_A,
    gateClass: computed.gateClass ?? 'a',
    gateRoute: computed.gateRoute,
    requiresOwner: computed.requiresOwner,
    outcome: computed.requiresOwner ? 'owner-decides' : 'agent-executes',
    inputsDigest: computed.inputsDigest,
  };
}

export const cosmicPhase3DesignDecision: CosmicPhase3DesignDecision =
  buildCosmicPhase3DesignDecision();

export function recomputeCosmicPhase3DesignDecision(decision: CosmicPhase3DesignDecision) {
  return recomputeDesignDecisionFor(decision, {
    decisionId: COSMIC_PHASE3_DECISION_ID,
    scope: COSMIC_PHASE3_SCOPE,
  });
}
