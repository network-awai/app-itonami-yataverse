export const ARBITRAGE_EXECUTION = "none" as const;
export const ARBITRAGE_PAPER_PNL_LABEL = "estimation" as const;
export const ARBITRAGE_PRICE_OBSERVATION_SCHEMA = "awai-arb.price-observation.v1" as const;
export const ARBITRAGE_COMPLIANCE_FRAMEWORKS = Object.freeze(["NoExecution", "EducationalOnly"] as const);
export const ARBITRAGE_ALLOCATION_PURPOSES = Object.freeze(["runningCost", "reliefPool"] as const);
export const ARBITRAGE_GUARDRAILS = Object.freeze({
  executionEnabled: false,
  execution: ARBITRAGE_EXECUTION,
  complianceFrameworks: ARBITRAGE_COMPLIANCE_FRAMEWORKS,
  noInvestmentAdvice: true,
  noGuaranteedYield: true,
  paperPnlIsEstimation: true,
  unknownPricesStayNull: true,
  liveRailEnabled: false,
  activationRequiresOwner: true,
  actionMode: "VALIDATE_ONLY",
  allocationPurposes: ARBITRAGE_ALLOCATION_PURPOSES,
  disclaimers: Object.freeze([
    "price observation data",
    "not investment advice",
    "fees and slippage are assumptions",
    "no guaranteed yield",
  ] as const),
} as const);

// ADR 0057 (AWAI-4556) Phase B gate design. These constants are static guards:
// they describe the gate model only and never enable execution. Activation stays
// requiresOwner=true and executionEnabled stays false until a separate owner
// decision lands. Missing or unknown evidence is never ready.
export const ARBITRAGE_PHASE_B_GATE_SCHEMA = "awai-arb.phase-b-gate.v1" as const;
export const ARBITRAGE_PHASE_B_GATES = Object.freeze(["G0", "G1", "G2", "G3", "G4", "G5", "S3"] as const);
export const ARBITRAGE_PHASE_B_GATE_STATUSES = Object.freeze(["satisfied", "missing", "unknown", "failed"] as const);
export const ARBITRAGE_PHASE_B_VERDICTS = Object.freeze(["not-ready", "unknown", "ready-for-owner"] as const);
export const ARBITRAGE_PHASE_B_KILL_SWITCH_STATES = Object.freeze(["engaged", "released"] as const);
export const ARBITRAGE_PHASE_B_CAP_POLICY_STATUSES = Object.freeze(["draft", "active", "revoked", "unknown"] as const);
export const ARBITRAGE_PHASE_B_ALLOWLIST_STATUSES = Object.freeze(["active", "inactive", "revoked", "unknown"] as const);
export const ARBITRAGE_PHASE_B_GUARDRAILS = Object.freeze({
  executionEnabled: false,
  execution: ARBITRAGE_EXECUTION,
  complianceFrameworks: ARBITRAGE_COMPLIANCE_FRAMEWORKS,
  activationRequiresOwner: true,
  killSwitchDefault: "engaged" as const,
  killSwitchReleaseRequiresOwner: true,
  capsRequired: true,
  allowlistRequired: true,
  unknownEvidenceIsNotReady: true,
  readyMeansOwnerDecisionNotPermission: true,
  actionMode: "VALIDATE_ONLY",
  gates: ARBITRAGE_PHASE_B_GATES,
  gateStatuses: ARBITRAGE_PHASE_B_GATE_STATUSES,
  verdicts: ARBITRAGE_PHASE_B_VERDICTS,
  killSwitchStates: ARBITRAGE_PHASE_B_KILL_SWITCH_STATES,
} as const);

// AWAI-4567: market analysis, paper forecast and recommendation/suggest
// scoring are ontology calculations. The weights are pinned from the
// canonical Design Decision policy at
// com-junkawasaki/west-manifest/docs/process-cycle/ontology/design-decision-policy.mts
// (design-default@2026-12-18.2, source commit ee15238aa35dd4f1450928a5a76c440ceb740e6f,
// file sha256 3e486508e94eab9cc2e905b539ebd4736d68383e40e62a9e794c07eb8aaa9a7c).
// A deciding agent must never supply or override these weights.
export const ARBITRAGE_DESIGN_CRITERIA_VERSION = "design-default@2026-12-18.2" as const;
export const ARBITRAGE_DESIGN_CRITERIA_SOURCE = "com-junkawasaki/west-manifest@ee15238aa35dd4f1450928a5a76c440ceb740e6f:docs/process-cycle/ontology/design-decision-policy.mts" as const;
export const ARBITRAGE_DESIGN_CRITERIA_SOURCE_SHA256 = "3e486508e94eab9cc2e905b539ebd4736d68383e40e62a9e794c07eb8aaa9a7c" as const;
export const ARBITRAGE_DESIGN_CRITERIA = Object.freeze([
  Object.freeze({ id: "verified-goal-throughput", weight: 4 }),
  Object.freeze({ id: "reversibility", weight: 3 }),
  Object.freeze({ id: "canonical-source-alignment", weight: 3 }),
  Object.freeze({ id: "impact-containment", weight: 2 }),
  Object.freeze({ id: "operational-simplicity", weight: 1 }),
  Object.freeze({ id: "cost-performance", weight: 3 }),
] as const);
export const ARBITRAGE_DESIGN_WEIGHTS_DIGEST = "01c099e10191e4a805e9d2dddcbddea6e4a1c3ea5606c1d41c00b82f3a0bd859" as const;
export const ARBITRAGE_SCORECARD_SCHEMA = "awai-arb.recommendation-scorecard.v1" as const;
export const ARBITRAGE_SCORECARD_OPTIONS = Object.freeze(["observe-only", "draft-design", "reject"] as const);
export const ARBITRAGE_SCORECARD_CRITERIA = Object.freeze([
  "verified-goal-throughput",
  "reversibility",
  "canonical-source-alignment",
  "impact-containment",
  "operational-simplicity",
  "cost-performance",
] as const);
export const ARBITRAGE_SCORECARD_OPTION_BASELINES = Object.freeze({
  observeOnly: Object.freeze({
    verifiedGoalScore: 0,
    reversibilityScore: 10,
    canonicalScore: 10,
    impactScore: 10,
    operationalScore: 10,
    costScore: 10,
  }),
  reject: Object.freeze({
    verifiedGoalScore: 0,
    reversibilityScore: 10,
    canonicalScore: 10,
    impactScore: 10,
    operationalScore: 10,
    costScore: 0,
  }),
} as const);
export const ARBITRAGE_FORECAST_SCHEMA = "awai-arb.paper-spread-forecast.v1" as const;
export const ARBITRAGE_RECOMMENDATION_GUARDRAILS = Object.freeze({
  executionEnabled: false,
  execution: ARBITRAGE_EXECUTION,
  recommendationRequiresOwner: true,
  scoreIsAssessmentOnly: true,
  scoreNeverGrantsAuthority: true,
  scoreNeverLiftsHold: true,
  missingEvidenceIsOwnerDecision: true,
  tieIsOwnerDecision: true,
  weightsAreCanonical: true,
  forecastIsPersistenceEstimateOnly: true,
  forecastIsNotMarketPrediction: true,
  actionMode: "VALIDATE_ONLY",
  options: ARBITRAGE_SCORECARD_OPTIONS,
  criteriaVersion: ARBITRAGE_DESIGN_CRITERIA_VERSION,
  weightsDigest: ARBITRAGE_DESIGN_WEIGHTS_DIGEST,
} as const);
export const ARBITRAGE_MARKET_ANALYSIS_SCHEMA = "awai-arb.market-analysis.v1" as const;
export const ARBITRAGE_MARKET_ANALYSIS_LABEL = "observed-only" as const;
export const ARBITRAGE_MARKET_ANALYSIS_GUARDRAILS = Object.freeze({
  executionEnabled: false,
  execution: ARBITRAGE_EXECUTION,
  noFutureReturnPrediction: true,
  observedMetricsOnly: true,
  missingEvidenceStaysNull: true,
  actionMode: "VALIDATE_ONLY",
  schema: ARBITRAGE_MARKET_ANALYSIS_SCHEMA,
} as const);
