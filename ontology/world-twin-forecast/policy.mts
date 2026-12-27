// Canonical policy constants for the World Twin Forecast & Negative Feedback
// ontology (codex:AWAI-3961 / AWAI-4699 / item:1600).
//
// Data != Authority: forecasts, outcomes, calibration bands and negative
// feedback proposals are read-only evidence records. Proposals never grant
// authority, never mutate models or seeds, and never enable live execution.

export const WORLD_TWIN_SCOPE = "codex:AWAI-3961" as const;
export const WORLD_TWIN_ANCHOR_ISSUES = Object.freeze([
  "AWAI-4699",
  "AWAI-3961",
  "AWAI-4584",
  "item:1600",
] as const);

export const WORLD_TWIN_SNAPSHOT_SCHEMA = "awai.world-twin.snapshot.v1" as const;
export const WORLD_TWIN_FORECAST_SCHEMA = "awai.world-twin.forecast.v1" as const;
export const WORLD_TWIN_OUTCOME_SCHEMA = "awai.world-twin.outcome.v1" as const;
export const WORLD_TWIN_FEEDBACK_PROPOSAL_SCHEMA = "awai.world-twin.feedback-proposal.v1" as const;

export const WORLD_TWIN_DOMAINS = Object.freeze([
  "geo",
  "registry",
  "maritime",
  "aviation",
  "weather",
  "market",
  "knowledge",
  "world-dynamics",
] as const);

export const WORLD_TWIN_EPISTEMIC_STATUSES = Object.freeze([
  "observed",
  "hypothesis",
  "confirmed",
  "unknown",
] as const);

export const WORLD_TWIN_STORAGE_BACKENDS = Object.freeze([
  "backblaze-b2",
  "local-fixture",
] as const);

export const WORLD_TWIN_MODEL_KINDS = Object.freeze([
  "sd",
  "abm",
  "timeseries",
  "paper",
] as const);

export const WORLD_TWIN_OUTCOME_RESULTS = Object.freeze([
  "hit",
  "miss",
  "cannot-tell",
] as const);

export const WORLD_TWIN_SCORER_PREFIXES = Object.freeze([
  "person:",
  "observer:",
] as const);

export const WORLD_TWIN_CALIBRATION_BANDS = Object.freeze([
  "0-20",
  "20-40",
  "40-60",
  "60-80",
  "80-100",
] as const);

// RE2JS- and JS RegExp-compatible validation patterns (all <= 200 chars).
export const WORLD_TWIN_SHA256_REGEX = "^(sha256:)?[0-9a-f]{64}$" as const;
export const WORLD_TWIN_CID_REGEX = "^(bafy|bafk|bafz|Qm)[a-zA-Z0-9]{7,}$" as const;
export const WORLD_TWIN_SCORED_BY_REGEX = "^(person|observer):[^\\s]+$" as const;

export const WORLD_TWIN_GUARDRAILS = Object.freeze({
  actionMode: "VALIDATE_ONLY",
  dataEqualsAuthority: false,
  proposalOnly: true,
  grantsAuthority: false,
  executionEnabled: false,
  requiresOwner: true,
  fullTextBytesHeld: 0,
  piiExcluded: true,
  r2Used: false,
  appendOnlyImmutable: true,
  missRetentionRequired: true,
  nullNotZeroForUnscored: true,
  seedReplacementForbidden: true,
} as const);
