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
