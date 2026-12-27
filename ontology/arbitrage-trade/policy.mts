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

// AWAI-4610: multi-strategy arbitrage catalog and paper-stage viability.
// Paper viability is evaluated WITHOUT the Phase B live-execution criteria
// reversibility (weight 3) and impact-containment (weight 2). Those criteria
// remain in phaseBGateStatus as a read-only reference and never zero out, cap
// or null a paper hypothesis score. Missing paper evidence stays null and is
// never zero-filled or fabricated. Execution stays disabled on every path.
export const ARBITRAGE_STRATEGY_SCHEMA = "awai-arb.arbitrage-strategy.v1" as const;
export const ARBITRAGE_PAPER_VIABILITY_SCHEMA = "awai-arb.paper-strategy-viability.v1" as const;
export const ARBITRAGE_STRATEGY_IDS = Object.freeze([
  "cex-spot-taker",
  "cex-spot-maker-inventory",
  "cex-dex-spot",
  "triangular-spot",
  "fx-regional-spread",
  "funding-rate-basis",
  "lending-rate-spread",
  "compute-inference-arbitrage",
] as const);
export const ARBITRAGE_STRATEGY_CLASSES = Object.freeze([
  "cex-spot",
  "cex-dex-spot",
  "triangular-spot",
  "fx-regional-spread",
  "funding-rate-basis",
  "lending-rate-spread",
  "compute-inference-arbitrage",
] as const);
export const ARBITRAGE_STRATEGY_DATA_KINDS = Object.freeze([
  "ticker", "depth", "funding", "borrow", "gas", "transfer", "latency", "inventory", "unit-cost",
] as const);
export const ARBITRAGE_STRATEGY_DATA_AVAILABILITIES = Object.freeze(["observed", "partial", "unobserved"] as const);
export const ARBITRAGE_PAPER_CRITERIA = Object.freeze([
  "verified-goal-throughput",
  "canonical-source-alignment",
  "operational-simplicity",
  "cost-performance",
] as const);
export const ARBITRAGE_PAPER_EXCLUDED_PHASE_B_CRITERIA = Object.freeze(["reversibility", "impact-containment"] as const);
export const ARBITRAGE_PAPER_OBSERVE_ONLY_TOTAL = 70 as const;
export const ARBITRAGE_PAPER_REJECT_TOTAL = 40 as const;
export const ARBITRAGE_STRATEGY_GUARDRAILS = Object.freeze({
  executionEnabled: false,
  execution: ARBITRAGE_EXECUTION,
  requiresOwner: true,
  proposalOnly: true,
  executionPermission: false,
  grantsAuthority: false,
  weightsAreCanonical: true,
  missingEvidenceStaysNull: true,
  paperScoreExcludesPhaseBGates: true,
  actionMode: "VALIDATE_ONLY",
  criteriaVersion: ARBITRAGE_DESIGN_CRITERIA_VERSION,
  weightsDigest: ARBITRAGE_DESIGN_WEIGHTS_DIGEST,
  paperCriteria: ARBITRAGE_PAPER_CRITERIA,
  excludedPhaseBCriteria: ARBITRAGE_PAPER_EXCLUDED_PHASE_B_CRITERIA,
  paperObserveOnlyTotal: ARBITRAGE_PAPER_OBSERVE_ONLY_TOTAL,
  paperRejectTotal: ARBITRAGE_PAPER_REJECT_TOTAL,
} as const);
export const ARBITRAGE_STRATEGY_CATALOG = Object.freeze([
  Object.freeze({
    strategyId: "cex-spot-taker",
    title: "CEX spot taker baseline",
    strategyClass: "cex-spot",
    requiredDataKinds: "ticker,latency,transfer",
    dataAvailability: "observed",
    knownFrictionModel: "feeAssumptionBps=130;slippageAssumptionBps=10;combinedBps=140;excludes transfer, rebalance and network fees",
    missingEvidenceFields: "transfer-receipt,rebalance-receipt,network-fee-receipt,governed-costPerformanceScore,quantity-limitPrice-notional",
    evidenceRef: "docs/evidence/20261221-awai-4604-us-taker-paper-estimate.json",
    observedEpisodeCount: 1972,
    clearHurdleCount: 3,
    hurdleBps: 140,
    feeAssumptionBps: 130,
    slippageAssumptionBps: 10,
    paperCostScore: null,
    paperCostEvidenceRef: null,
  }),
  Object.freeze({
    strategyId: "cex-spot-maker-inventory",
    title: "CEX spot maker with pre-funded dual-venue inventory",
    strategyClass: "cex-spot",
    requiredDataKinds: "ticker,depth,inventory,transfer,latency",
    dataAvailability: "unobserved",
    knownFrictionModel: "maker-only/maker-taker schedule unknown; pre-funded dual-venue inventory assumed; transfer excluded until receipted",
    missingEvidenceFields: "dual-venue-ticker-depth-series,maker-fee-schedule,inventory-balances,rebalance-transfer-receipts,maker-fill-evidence",
    evidenceRef: "docs/arbitrage-strategy-catalog-awai-4610.md",
    observedEpisodeCount: null,
    clearHurdleCount: null,
    hurdleBps: null,
    feeAssumptionBps: null,
    slippageAssumptionBps: null,
    paperCostScore: null,
    paperCostEvidenceRef: null,
  }),
  Object.freeze({
    strategyId: "cex-dex-spot",
    title: "CEX versus DEX liquidity pool spot",
    strategyClass: "cex-dex-spot",
    requiredDataKinds: "ticker,depth,gas,transfer,latency",
    dataAvailability: "unobserved",
    knownFrictionModel: "DEX swap fee, pool slippage and gas unknown; no receipt",
    missingEvidenceFields: "dex-pool-ticker-depth-series,gas-receipts,swap-fee-slippage-model,bridge-transfer-receipts",
    evidenceRef: "docs/arbitrage-strategy-catalog-awai-4610.md",
    observedEpisodeCount: null,
    clearHurdleCount: null,
    hurdleBps: null,
    feeAssumptionBps: null,
    slippageAssumptionBps: null,
    paperCostScore: null,
    paperCostEvidenceRef: null,
  }),
  Object.freeze({
    strategyId: "triangular-spot",
    title: "Single-venue three-leg triangular spot cycle",
    strategyClass: "triangular-spot",
    requiredDataKinds: "ticker,depth,latency,transfer",
    dataAvailability: "unobserved",
    knownFrictionModel: "sum of three leg fees unknown; no receipt",
    missingEvidenceFields: "three-leg-ticker-depth-series,per-leg-fee-schedule,leg-feasibility-receipts",
    evidenceRef: "docs/arbitrage-strategy-catalog-awai-4610.md",
    observedEpisodeCount: null,
    clearHurdleCount: null,
    hurdleBps: null,
    feeAssumptionBps: null,
    slippageAssumptionBps: null,
    paperCostScore: null,
    paperCostEvidenceRef: null,
  }),
  Object.freeze({
    strategyId: "fx-regional-spread",
    title: "Regional fiat, JPY and stablecoin spread",
    strategyClass: "fx-regional-spread",
    requiredDataKinds: "ticker,transfer,latency",
    dataAvailability: "unobserved",
    knownFrictionModel: "regional fiat and stablecoin transfer and conversion fees unknown; no receipt",
    missingEvidenceFields: "regional-fiat-quotes,jpy-stablecoin-spread-series,transfer-fees,onboarding-compliance-costs",
    evidenceRef: "docs/arbitrage-strategy-catalog-awai-4610.md",
    observedEpisodeCount: null,
    clearHurdleCount: null,
    hurdleBps: null,
    feeAssumptionBps: null,
    slippageAssumptionBps: null,
    paperCostScore: null,
    paperCostEvidenceRef: null,
  }),
  Object.freeze({
    strategyId: "funding-rate-basis",
    title: "Spot versus perpetual funding and basis",
    strategyClass: "funding-rate-basis",
    requiredDataKinds: "ticker,depth,funding,borrow,transfer,latency",
    dataAvailability: "unobserved",
    knownFrictionModel: "funding payments and borrow/margin costs unknown; no receipt",
    missingEvidenceFields: "perp-funding-history,spot-perp-basis-series,borrow-margin-costs,transfer-receipts",
    evidenceRef: "docs/arbitrage-strategy-catalog-awai-4610.md",
    observedEpisodeCount: null,
    clearHurdleCount: null,
    hurdleBps: null,
    feeAssumptionBps: null,
    slippageAssumptionBps: null,
    paperCostScore: null,
    paperCostEvidenceRef: null,
  }),
  Object.freeze({
    strategyId: "lending-rate-spread",
    title: "Cross-venue borrow and lend rate spread",
    strategyClass: "lending-rate-spread",
    requiredDataKinds: "ticker,borrow,transfer,latency",
    dataAvailability: "unobserved",
    knownFrictionModel: "borrow/lend rate spread net of fees unknown; no receipt",
    missingEvidenceFields: "cross-venue-borrow-rates,lending-rates,utilization-series,transfer-receipts",
    evidenceRef: "docs/arbitrage-strategy-catalog-awai-4610.md",
    observedEpisodeCount: null,
    clearHurdleCount: null,
    hurdleBps: null,
    feeAssumptionBps: null,
    slippageAssumptionBps: null,
    paperCostScore: null,
    paperCostEvidenceRef: null,
  }),
  Object.freeze({
    strategyId: "compute-inference-arbitrage",
    title: "Local Murakumo versus external inference API unit-cost spread",
    strategyClass: "compute-inference-arbitrage",
    requiredDataKinds: "unit-cost,latency",
    dataAvailability: "unobserved",
    knownFrictionModel: "local Murakumo unit cost versus external inference API unit price unknown; no receipt",
    missingEvidenceFields: "murakumo-unit-cost-receipts,external-inference-price-receipts,throughput-quality-equivalence,latency-series",
    evidenceRef: "docs/arbitrage-strategy-catalog-awai-4610.md",
    observedEpisodeCount: null,
    clearHurdleCount: null,
    hurdleBps: null,
    feeAssumptionBps: null,
    slippageAssumptionBps: null,
    paperCostScore: null,
    paperCostEvidenceRef: null,
  }),
] as const);

// AWAI-4719: Cybernetics Negative-Feedback Governance (codex:JUN-1876 /
// awai.cybernetics-feedback.v1) and AWAI-4546 wellbecoming network-effect
// preview (awai.wellbecoming-network-effect.osdk.v1). Read-only, proposal-only
// guardrails pinned from canonical policy definitions.
export const ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA = "awai.cybernetics-feedback.v1" as const;
export const ARBITRAGE_CYBERNETICS_FEEDBACK_SCOPE = "codex:JUN-1876" as const;
export const ARBITRAGE_CYBERNETICS_FEEDBACK_VERSION = "2026-12-27.1" as const;
export const ARBITRAGE_CYBERNETICS_MAX_OBSERVATION_AGE_SECONDS = 1800 as const;
export const ARBITRAGE_CYBERNETICS_MAX_OBSERVATION_AGE_MS = 30 * 60 * 1000;
export const ARBITRAGE_CYBERNETICS_STABILITY_PRODUCT_LIMIT = 1.0 as const;
export const ARBITRAGE_CYBERNETICS_MAX_STARTS_WHEN_HELD = 0 as const;
export const ARBITRAGE_CYBERNETICS_VSM_LAYERS = Object.freeze([
  "S1-3-operational",
  "S4-policy-design",
  "S5-owner-gate",
] as const);
export const ARBITRAGE_CYBERNETICS_DECISIONS = Object.freeze([
  "propose-adjust",
  "no-op-deadband",
  "hold",
  "revert-baseline",
  "fail-closed-block",
] as const);
export const ARBITRAGE_CYBERNETICS_GUARDRAILS = Object.freeze({
  schema: ARBITRAGE_CYBERNETICS_FEEDBACK_SCHEMA,
  scope: ARBITRAGE_CYBERNETICS_FEEDBACK_SCOPE,
  version: ARBITRAGE_CYBERNETICS_FEEDBACK_VERSION,
  proposalOnly: true,
  grantsAuthority: false,
  dataEqualsAuthority: false,
  executionEnabled: false,
  execution: ARBITRAGE_EXECUTION,
  requiresOwner: true,
  maxStartsWhenHeld: ARBITRAGE_CYBERNETICS_MAX_STARTS_WHEN_HELD,
  maxObservationAgeSeconds: ARBITRAGE_CYBERNETICS_MAX_OBSERVATION_AGE_SECONDS,
  stabilityProductLimit: ARBITRAGE_CYBERNETICS_STABILITY_PRODUCT_LIMIT,
  preserveFourTrees: true,
  missingStaysUnmeasured: true,
  staleOrFutureHolds: true,
  secretPatternsRejected: true,
} as const);

export const ARBITRAGE_WELLBECOMING_SCHEMA = "awai.wellbecoming-network-effect.osdk.v1" as const;
export const ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA = "awai-arb.wellbecoming-preview.v1" as const;
export const ARBITRAGE_WELLBECOMING_HOMOPHILY_DISCOUNT_MIN = 0.5 as const;
export const ARBITRAGE_WELLBECOMING_MONITORING_COST_MAX_EXCLUSIVE = 0.2 as const;
export const ARBITRAGE_WELLBECOMING_FORBIDDEN_FIELD_TOKENS = Object.freeze([
  "population-",
  "cohort-",
  "peer-",
  "norm",
  "percentile",
  "rank",
  "ranking",
  "leaderboard",
  "health-score",
] as const);
export const ARBITRAGE_WELLBECOMING_GUARDRAILS = Object.freeze({
  schema: ARBITRAGE_WELLBECOMING_SCHEMA,
  previewSchema: ARBITRAGE_WELLBECOMING_PREVIEW_SCHEMA,
  proposalOnly: true,
  grantsAuthority: false,
  dataEqualsAuthority: false,
  executionEnabled: false,
  execution: ARBITRAGE_EXECUTION,
  requiresOwner: true,
  allocationPurposes: ARBITRAGE_ALLOCATION_PURPOSES,
  noReferralFee: true,
  noEndorsementMonetization: true,
  noPopulationRanking: true,
  noWellbecomingRewardCoupling: true,
  homophilyDiscountMin: ARBITRAGE_WELLBECOMING_HOMOPHILY_DISCOUNT_MIN,
  monitoringCostMaxExclusive: ARBITRAGE_WELLBECOMING_MONITORING_COST_MAX_EXCLUSIVE,
  freeExitNoLockIn: true,
  missingQ1Q2RoutesToOwner: true,
} as const);
