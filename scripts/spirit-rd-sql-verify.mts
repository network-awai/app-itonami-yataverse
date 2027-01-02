#!/usr/bin/env node
// Wave 4a Verification & Evidence Generator for Spirit & Wakuwaku R&D Secret-Safe Ontology SQL
// (codex:AWAI-5199 / parent AWAI-5196 / item:1852).
//
// - Seeds exact real aggregate metrics from the 9 merged R&D PRs (zero personal data).
// - Generates synthetic demo E2EE envelopes across lag days {0, 1, 7, 30, 90} using an
//   ephemeral in-memory CSPRNG master key (never written to disk, repo, or receipt).
// - Verifies AES-256-GCM + HKDF-SHA256 canonical `n1-envelope-v1` round-trip and negative controls.
// - Runs DDL + inserts + all 4 saved Ontology SQL queries + SQL CHECK rejections on BOTH
//   SQLite (`sqlite3`) and DuckDB (`duckdb`) in an Extreme SSD scratch directory.
// - Writes deterministic JSON + concise Japanese Markdown receipt under
//   `docs/evidence/spirit-rd-secret-safe-sql-20270102.{json,md}`.
//
// Usage:
//   node scripts/spirit-rd-sql-verify.mts
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  N1_ENVELOPE_BUNDLE_SCHEMA,
  N1_ENVELOPE_SCHEMA_VERSION,
  SPIRIT_RD_ALLOWED_LAG_DAYS,
  SPIRIT_RD_CIPHER_SUITE,
  SPIRIT_RD_DDL_SHA256,
  SPIRIT_RD_FULL_DDL,
  SPIRIT_RD_GUARDRAILS,
  SPIRIT_RD_KDF,
  SPIRIT_RD_METADATA_SCOPE,
  SPIRIT_RD_QUERY_IDS,
  SPIRIT_RD_SCHEMA_V2_VERSION,
  SPIRIT_RD_SCHEMA_VERSION,
  SPIRIT_RD_SQL_QUERIES,
  SPIRIT_RD_V2_DDL_SHA256,
  SPIRIT_RD_V2_FULL_DDL,
  SPIRIT_RD_V2_QUERY_IDS,
  SPIRIT_RD_V2_SQL_QUERIES,
  assertZeroPlaintextLeak,
  buildInsertEmpiricalAggregateSql,
  buildInsertN1EnvelopeSql,
  buildInsertOstromContractDigestSql,
  buildInsertRdTrackRunSql,
  buildN1EnvelopeBundle,
  canonicalJsonStringify,
  deriveOwnerKeyFingerprint,
  openN1Envelope,
  sealN1Envelope,
  sha256Hex,
  sha256Prefixed,
  validateN1EnvelopeBundle,
  type N1PilotEncryptedEnvelope,
  type RdEmpiricalAggregateRow,
  type RdOstromContractDigestRow,
  type RdTrackRunRow,
  type SpiritRdQueryId,
  type SpiritRdV2QueryId,
} from '../src/ontology/spirit-rd-secret-safe-schema.mts';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence');
export const RECEIPT_JSON_PATH = path.join(EVIDENCE_DIR, 'spirit-rd-secret-safe-sql-20270102.json');
export const RECEIPT_MD_PATH = path.join(EVIDENCE_DIR, 'spirit-rd-secret-safe-sql-20270102.md');
export const RECEIPT_V2_JSON_PATH = path.join(EVIDENCE_DIR, 'spirit-rd-secret-safe-sql-v2-20270102.json');
export const RECEIPT_V2_MD_PATH = path.join(EVIDENCE_DIR, 'spirit-rd-secret-safe-sql-v2-20270102.md');
const DEFAULT_SCRATCH_BASE = '/Volumes/Extreme SSD/261201-development/scratch';
const VERIFIED_AT = '2027-01-02T00:00:00.000Z' as const;
const SYNC_EPOCH_UTC = '2027-01-02T00:00:00Z' as const;

// ── Exact Aggregate Metrics from the 9 Merged R&D PRs ────────────────────────

function makeRunRow(
  track_id: string,
  linear_issue: string,
  repo: string,
  pr_number: number,
  epistemic_class: RdTrackRunRow['epistemic_class'],
  metric_key: string,
  metric_value: number | null,
  metric_unit: string,
  receipt_sha256: string,
  recorded_at: string,
): RdTrackRunRow {
  return {
    run_rid: `ri.rd-run.${linear_issue.toLowerCase()}.pr${pr_number}.${metric_key}`,
    track_id,
    linear_issue,
    repo,
    pr_number,
    epistemic_class,
    metric_key,
    metric_value,
    metric_unit,
    receipt_sha256,
    recorded_at,
    proposal_only: 1,
    data_equals_authority: 0,
  };
}

export const MERGED_RD_TRACK_RUNS: readonly RdTrackRunRow[] = Object.freeze([
  // 1. AWAI-5196 — network-awai/network-awai-apex#739
  makeRunRow('wakuwaku-org-design', 'AWAI-5196', 'network-awai/network-awai-apex', 739, 'external-concept-adaptation', 'wakuwaku_active_p50', 100, 'agents', 'd922cebedf022665875d27b5c893d3fca941e2d16e640b7443eda489d1dfd314', '2027-01-01T22:53:03Z'),
  makeRunRow('wakuwaku-org-design', 'AWAI-5196', 'network-awai/network-awai-apex', 739, 'external-concept-adaptation', 'wakuwaku_legitimacy_p50', 0.946, 'score_0_1', 'd922cebedf022665875d27b5c893d3fca941e2d16e640b7443eda489d1dfd314', '2027-01-01T22:53:03Z'),
  makeRunRow('wakuwaku-org-design', 'AWAI-5196', 'network-awai/network-awai-apex', 739, 'external-concept-adaptation', 'wakuwaku_net_surplus_p50', 2030, 'surplus_units', 'd922cebedf022665875d27b5c893d3fca941e2d16e640b7443eda489d1dfd314', '2027-01-01T22:53:03Z'),
  makeRunRow('wakuwaku-org-design', 'AWAI-5196', 'network-awai/network-awai-apex', 739, 'external-concept-adaptation', 'paid_referral_active_p50', 0, 'agents', 'd922cebedf022665875d27b5c893d3fca941e2d16e640b7443eda489d1dfd314', '2027-01-01T22:53:03Z'),
  makeRunRow('wakuwaku-org-design', 'AWAI-5196', 'network-awai/network-awai-apex', 739, 'external-concept-adaptation', 'hub_broadcast_active_p50', 0, 'agents', 'd922cebedf022665875d27b5c893d3fca941e2d16e640b7443eda489d1dfd314', '2027-01-01T22:53:03Z'),
  makeRunRow('wakuwaku-org-design', 'AWAI-5196', 'network-awai/network-awai-apex', 739, 'external-concept-adaptation', 'clustered_support_active_p50', 14, 'agents', 'd922cebedf022665875d27b5c893d3fca941e2d16e640b7443eda489d1dfd314', '2027-01-01T22:53:03Z'),
  makeRunRow('wakuwaku-org-design', 'AWAI-5196', 'network-awai/network-awai-apex', 739, 'external-concept-adaptation', 'epoch2_short_horizon_delta', -68, 'agents', 'd922cebedf022665875d27b5c893d3fca941e2d16e640b7443eda489d1dfd314', '2027-01-01T22:53:03Z'),
  makeRunRow('wakuwaku-org-design', 'AWAI-5196', 'network-awai/network-awai-apex', 739, 'external-concept-adaptation', 'homophily_overstatement_ratio', 2.01, 'ratio', 'd922cebedf022665875d27b5c893d3fca941e2d16e640b7443eda489d1dfd314', '2027-01-01T22:53:03Z'),
  makeRunRow('wakuwaku-org-design', 'AWAI-5196', 'network-awai/network-awai-apex', 739, 'external-concept-adaptation', 'tests_passed', 16, 'count', 'd922cebedf022665875d27b5c893d3fca941e2d16e640b7443eda489d1dfd314', '2027-01-01T22:53:03Z'),

  // 2. JUN-1899 — com-junkawasaki/org-spirit-in-physics#54
  makeRunRow('spirit-shadow-eval', 'JUN-1899', 'com-junkawasaki/org-spirit-in-physics', 54, 'synthetic-benchmark', 'sessions_evaluated', 1340, 'sessions', '52f20bb97223c42c305731c08a5999d16440390cbf59355b02106ae2f250a90e', '2027-01-01T22:53:08Z'),
  makeRunRow('spirit-shadow-eval', 'JUN-1899', 'com-junkawasaki/org-spirit-in-physics', 54, 'synthetic-benchmark', 'naive_z_f1_spike_012', 0.0835, 'f1', '52f20bb97223c42c305731c08a5999d16440390cbf59355b02106ae2f250a90e', '2027-01-01T22:53:08Z'),
  makeRunRow('spirit-shadow-eval', 'JUN-1899', 'com-junkawasaki/org-spirit-in-physics', 54, 'synthetic-benchmark', 'robust_mad_f1_spike_012', 0.1852, 'f1', '52f20bb97223c42c305731c08a5999d16440390cbf59355b02106ae2f250a90e', '2027-01-01T22:53:08Z'),
  makeRunRow('spirit-shadow-eval', 'JUN-1899', 'com-junkawasaki/org-spirit-in-physics', 54, 'synthetic-benchmark', 'combined_space_spearman_rho', 0.833, 'spearman_rho', '52f20bb97223c42c305731c08a5999d16440390cbf59355b02106ae2f250a90e', '2027-01-01T22:53:08Z'),
  makeRunRow('spirit-shadow-eval', 'JUN-1899', 'com-junkawasaki/org-spirit-in-physics', 54, 'synthetic-benchmark', 'null_preservation_rate', 1, 'ratio', '52f20bb97223c42c305731c08a5999d16440390cbf59355b02106ae2f250a90e', '2027-01-01T22:53:08Z'),
  makeRunRow('spirit-shadow-eval', 'JUN-1899', 'com-junkawasaki/org-spirit-in-physics', 54, 'synthetic-benchmark', 'dag_dedup_macro_f1', 0.8333, 'f1', '52f20bb97223c42c305731c08a5999d16440390cbf59355b02106ae2f250a90e', '2027-01-01T22:53:08Z'),
  makeRunRow('spirit-shadow-eval', 'JUN-1899', 'com-junkawasaki/org-spirit-in-physics', 54, 'synthetic-benchmark', 'dag_naive_degree_macro_f1', 0.3333, 'f1', '52f20bb97223c42c305731c08a5999d16440390cbf59355b02106ae2f250a90e', '2027-01-01T22:53:08Z'),
  makeRunRow('spirit-shadow-eval', 'JUN-1899', 'com-junkawasaki/org-spirit-in-physics', 54, 'synthetic-benchmark', 'tests_passed', 42, 'count', '52f20bb97223c42c305731c08a5999d16440390cbf59355b02106ae2f250a90e', '2027-01-01T22:53:08Z'),

  // 3. JUN-1898 — network-awai/app-spirit#4
  makeRunRow('spirit-field-force', 'JUN-1898', 'network-awai/app-spirit', 4, 'synthetic-benchmark', 'tensegrity_spearman_sigma1', 0.856, 'spearman_rho', '4446c4c89ce54abe1fe5b31b9af1e4d6018c906385e8e095d87f0618711d34c1', '2027-01-01T22:53:13Z'),
  makeRunRow('spirit-field-force', 'JUN-1898', 'network-awai/app-spirit', 4, 'synthetic-benchmark', 'tensegrity_stress_at_24', 0.1825, 'stress', '4446c4c89ce54abe1fe5b31b9af1e4d6018c906385e8e095d87f0618711d34c1', '2027-01-01T22:53:13Z'),
  makeRunRow('spirit-field-force', 'JUN-1898', 'network-awai/app-spirit', 4, 'synthetic-benchmark', 'symplectic_max_energy_drift', 1.443e-15, 'ratio', '4446c4c89ce54abe1fe5b31b9af1e4d6018c906385e8e095d87f0618711d34c1', '2027-01-01T22:53:13Z'),
  makeRunRow('spirit-field-force', 'JUN-1898', 'network-awai/app-spirit', 4, 'synthetic-benchmark', 'stability_boundary_matches', 15, 'probes', '4446c4c89ce54abe1fe5b31b9af1e4d6018c906385e8e095d87f0618711d34c1', '2027-01-01T22:53:13Z'),
  makeRunRow('spirit-field-force', 'JUN-1898', 'network-awai/app-spirit', 4, 'synthetic-benchmark', 'pilot6_power_sigma_005', 0.067, 'power', '4446c4c89ce54abe1fe5b31b9af1e4d6018c906385e8e095d87f0618711d34c1', '2027-01-01T22:53:13Z'),
  makeRunRow('spirit-field-force', 'JUN-1898', 'network-awai/app-spirit', 4, 'synthetic-benchmark', 'pilot6_power_sigma_010', 0.003, 'power', '4446c4c89ce54abe1fe5b31b9af1e4d6018c906385e8e095d87f0618711d34c1', '2027-01-01T22:53:13Z'),
  makeRunRow('spirit-field-force', 'JUN-1898', 'network-awai/app-spirit', 4, 'synthetic-benchmark', 'unlogged_revisit_ci95_coverage', 0, 'coverage', '4446c4c89ce54abe1fe5b31b9af1e4d6018c906385e8e095d87f0618711d34c1', '2027-01-01T22:53:13Z'),
  makeRunRow('spirit-field-force', 'JUN-1898', 'network-awai/app-spirit', 4, 'synthetic-benchmark', 'logged_revisit_ci95_coverage', 0.96, 'coverage', '4446c4c89ce54abe1fe5b31b9af1e4d6018c906385e8e095d87f0618711d34c1', '2027-01-01T22:53:13Z'),
  makeRunRow('spirit-field-force', 'JUN-1898', 'network-awai/app-spirit', 4, 'synthetic-benchmark', 'tests_passed', 23, 'count', '4446c4c89ce54abe1fe5b31b9af1e4d6018c906385e8e095d87f0618711d34c1', '2027-01-01T22:53:13Z'),

  // 4. KOTOBA-1140 — com-junkawasaki/ripo#13
  makeRunRow('ripo-inc-reverify', 'KOTOBA-1140', 'com-junkawasaki/ripo', 13, 'reverification', 'max_abs_diff', 0, 'diff', '39edd4f67d52938840aff803645ee825b8f624c359fdb3383ca091fe5c1e877f', '2027-01-01T22:53:17Z'),
  makeRunRow('ripo-inc-reverify', 'KOTOBA-1140', 'com-junkawasaki/ripo', 13, 'reverification', 'noise_fp_rate_markov_pct', 74.38, 'percent', '39edd4f67d52938840aff803645ee825b8f624c359fdb3383ca091fe5c1e877f', '2027-01-01T22:53:17Z'),
  makeRunRow('ripo-inc-reverify', 'KOTOBA-1140', 'com-junkawasaki/ripo', 13, 'reverification', 'noise_fp_rate_modularity_pct', 98.12, 'percent', '39edd4f67d52938840aff803645ee825b8f624c359fdb3383ca091fe5c1e877f', '2027-01-01T22:53:17Z'),
  makeRunRow('ripo-inc-reverify', 'KOTOBA-1140', 'com-junkawasaki/ripo', 13, 'reverification', 'noise_fp_rate_sbm_pct', 1.63, 'percent', '39edd4f67d52938840aff803645ee825b8f624c359fdb3383ca091fe5c1e877f', '2027-01-01T22:53:17Z'),
  makeRunRow('ripo-inc-reverify', 'KOTOBA-1140', 'com-junkawasaki/ripo', 13, 'reverification', 'sbm_bipartite_recovery', 0.99, 'score_0_1', '39edd4f67d52938840aff803645ee825b8f624c359fdb3383ca091fe5c1e877f', '2027-01-01T22:53:17Z'),
  makeRunRow('ripo-inc-reverify', 'KOTOBA-1140', 'com-junkawasaki/ripo', 13, 'reverification', 'rdf_hypothesis_triples', 3380, 'triples', '39edd4f67d52938840aff803645ee825b8f624c359fdb3383ca091fe5c1e877f', '2027-01-01T22:53:17Z'),
  makeRunRow('ripo-inc-reverify', 'KOTOBA-1140', 'com-junkawasaki/ripo', 13, 'reverification', 'ui_states_checked', 720, 'states', '39edd4f67d52938840aff803645ee825b8f624c359fdb3383ca091fe5c1e877f', '2027-01-01T22:53:17Z'),
  makeRunRow('ripo-inc-reverify', 'KOTOBA-1140', 'com-junkawasaki/ripo', 13, 'reverification', 'tests_passed_pass1', 159, 'count', '39edd4f67d52938840aff803645ee825b8f624c359fdb3383ca091fe5c1e877f', '2027-01-01T22:53:17Z'),

  // 5. JUN-1900 — com-junkawasaki/org-spirit-in-physics#55
  makeRunRow('spirit-wave2-resilience', 'JUN-1900', 'com-junkawasaki/org-spirit-in-physics', 55, 'synthetic-benchmark', 'dropout20_cc_availability', 1, 'ratio', 'd51d1d0b7ef75b37a3c4ec5ed6c8161015811ca9000d6b241a54fda034142d97', '2027-01-01T23:00:33Z'),
  makeRunRow('spirit-wave2-resilience', 'JUN-1900', 'com-junkawasaki/org-spirit-in-physics', 55, 'synthetic-benchmark', 'dropout40_strict_availability', 0, 'ratio', 'd51d1d0b7ef75b37a3c4ec5ed6c8161015811ca9000d6b241a54fda034142d97', '2027-01-01T23:00:33Z'),
  makeRunRow('spirit-wave2-resilience', 'JUN-1900', 'com-junkawasaki/org-spirit-in-physics', 55, 'synthetic-benchmark', 'dropout40_cc_availability', 0.8, 'ratio', 'd51d1d0b7ef75b37a3c4ec5ed6c8161015811ca9000d6b241a54fda034142d97', '2027-01-01T23:00:33Z'),
  makeRunRow('spirit-wave2-resilience', 'JUN-1900', 'com-junkawasaki/org-spirit-in-physics', 55, 'synthetic-benchmark', 'drift24_naive_z_auc', 0.7695, 'roc_auc', 'd51d1d0b7ef75b37a3c4ec5ed6c8161015811ca9000d6b241a54fda034142d97', '2027-01-01T23:00:33Z'),
  makeRunRow('spirit-wave2-resilience', 'JUN-1900', 'com-junkawasaki/org-spirit-in-physics', 55, 'synthetic-benchmark', 'drift24_theil_sen_mad_auc', 0.8116, 'roc_auc', 'd51d1d0b7ef75b37a3c4ec5ed6c8161015811ca9000d6b241a54fda034142d97', '2027-01-01T23:00:33Z'),
  makeRunRow('spirit-wave2-resilience', 'JUN-1900', 'com-junkawasaki/org-spirit-in-physics', 55, 'synthetic-benchmark', 'pilot_readiness_negative_controls_passed', 17, 'count', 'd51d1d0b7ef75b37a3c4ec5ed6c8161015811ca9000d6b241a54fda034142d97', '2027-01-01T23:00:33Z'),
  makeRunRow('spirit-wave2-resilience', 'JUN-1900', 'com-junkawasaki/org-spirit-in-physics', 55, 'synthetic-benchmark', 'tests_passed', 48, 'count', 'd51d1d0b7ef75b37a3c4ec5ed6c8161015811ca9000d6b241a54fda034142d97', '2027-01-01T23:00:33Z'),

  // 6. JUN-1901 — network-awai/app-spirit#5
  makeRunRow('spirit-revisit-guard', 'JUN-1901', 'network-awai/app-spirit', 5, 'synthetic-benchmark', 'uiux_gate_score', 100, 'score_0_100', 'd4c9a0e20d13d193d642b381b7b98c42972bba1cbd8937f0dd894fa7ced06d14', '2027-01-01T22:58:50Z'),
  makeRunRow('spirit-revisit-guard', 'JUN-1901', 'network-awai/app-spirit', 5, 'synthetic-benchmark', 'uiux_gate_hooks', 28, 'count', 'd4c9a0e20d13d193d642b381b7b98c42972bba1cbd8937f0dd894fa7ced06d14', '2027-01-01T22:58:50Z'),
  makeRunRow('spirit-revisit-guard', 'JUN-1901', 'network-awai/app-spirit', 5, 'synthetic-benchmark', 'tests_passed', 35, 'count', 'd4c9a0e20d13d193d642b381b7b98c42972bba1cbd8937f0dd894fa7ced06d14', '2027-01-01T22:58:50Z'),
  makeRunRow('spirit-revisit-guard', 'JUN-1901', 'network-awai/app-spirit', 5, 'synthetic-benchmark', 'new_tests_added', 12, 'count', 'd4c9a0e20d13d193d642b381b7b98c42972bba1cbd8937f0dd894fa7ced06d14', '2027-01-01T22:58:50Z'),

  // 7. AWAI-5197 — network-awai/app-yakuwari#26 (18/39 baseline)
  makeRunRow('yakuwari-policy-audit', 'AWAI-5197', 'network-awai/app-yakuwari', 26, 'audit', 'businesses_audited', 27, 'count', '8062306d4a1512d8d920ec8aec0540fb5e995f8706929eb4628bdf56ad5d0dc7', '2027-01-01T22:59:52Z'),
  makeRunRow('yakuwari-policy-audit', 'AWAI-5197', 'network-awai/app-yakuwari', 26, 'audit', 'roles_total', 162, 'count', '8062306d4a1512d8d920ec8aec0540fb5e995f8706929eb4628bdf56ad5d0dc7', '2027-01-01T22:59:52Z'),
  makeRunRow('yakuwari-policy-audit', 'AWAI-5197', 'network-awai/app-yakuwari', 26, 'audit', 'roles_policy_bound_count', 18, 'count', '8062306d4a1512d8d920ec8aec0540fb5e995f8706929eb4628bdf56ad5d0dc7', '2027-01-01T22:59:52Z'),
  makeRunRow('yakuwari-policy-audit', 'AWAI-5197', 'network-awai/app-yakuwari', 26, 'audit', 'roles_policy_target_count', 39, 'count', '8062306d4a1512d8d920ec8aec0540fb5e995f8706929eb4628bdf56ad5d0dc7', '2027-01-01T22:59:52Z'),
  makeRunRow('yakuwari-policy-audit', 'AWAI-5197', 'network-awai/app-yakuwari', 26, 'audit', 'roles_policy_coverage_ratio', 0.4615, 'ratio', '8062306d4a1512d8d920ec8aec0540fb5e995f8706929eb4628bdf56ad5d0dc7', '2027-01-01T22:59:52Z'),
  makeRunRow('yakuwari-policy-audit', 'AWAI-5197', 'network-awai/app-yakuwari', 26, 'audit', 'gap_missing_policy_ref_growth_support', 12, 'count', '8062306d4a1512d8d920ec8aec0540fb5e995f8706929eb4628bdf56ad5d0dc7', '2027-01-01T22:59:52Z'),
  makeRunRow('yakuwari-policy-audit', 'AWAI-5197', 'network-awai/app-yakuwari', 26, 'audit', 'gap_missing_policy_ref_creative_steward', 9, 'count', '8062306d4a1512d8d920ec8aec0540fb5e995f8706929eb4628bdf56ad5d0dc7', '2027-01-01T22:59:52Z'),
  makeRunRow('yakuwari-policy-audit', 'AWAI-5197', 'network-awai/app-yakuwari', 26, 'audit', 'gap_missing_edn_moyoshi_decay_window', 1, 'count', '8062306d4a1512d8d920ec8aec0540fb5e995f8706929eb4628bdf56ad5d0dc7', '2027-01-01T22:59:52Z'),
  makeRunRow('yakuwari-policy-audit', 'AWAI-5197', 'network-awai/app-yakuwari', 26, 'audit', 'gap_missing_edn_coordination_overhead', 1, 'count', '8062306d4a1512d8d920ec8aec0540fb5e995f8706929eb4628bdf56ad5d0dc7', '2027-01-01T22:59:52Z'),
  makeRunRow('yakuwari-policy-audit', 'AWAI-5197', 'network-awai/app-yakuwari', 26, 'audit', 'preserved_autonomous_publish_exceptions', 2, 'count', '8062306d4a1512d8d920ec8aec0540fb5e995f8706929eb4628bdf56ad5d0dc7', '2027-01-01T22:59:52Z'),
  makeRunRow('yakuwari-policy-audit', 'AWAI-5197', 'network-awai/app-yakuwari', 26, 'audit', 'tests_passed', 8, 'count', '8062306d4a1512d8d920ec8aec0540fb5e995f8706929eb4628bdf56ad5d0dc7', '2027-01-01T22:59:52Z'),

  // 8. AWAI-5198 — network-awai/app-yakuwari#27 (39/39 wave 3 binding)
  makeRunRow('yakuwari-policy-binding', 'AWAI-5198', 'network-awai/app-yakuwari', 27, 'audit', 'roles_policy_bound_count', 39, 'count', '05ece698d72198619b2484005b9a58bbd5274d02294de46b18d72a667a013cd1', '2027-01-02T00:04:02Z'),
  makeRunRow('yakuwari-policy-binding', 'AWAI-5198', 'network-awai/app-yakuwari', 27, 'audit', 'roles_policy_target_count', 39, 'count', '05ece698d72198619b2484005b9a58bbd5274d02294de46b18d72a667a013cd1', '2027-01-02T00:04:02Z'),
  makeRunRow('yakuwari-policy-binding', 'AWAI-5198', 'network-awai/app-yakuwari', 27, 'audit', 'roles_policy_coverage_ratio', 1, 'ratio', '05ece698d72198619b2484005b9a58bbd5274d02294de46b18d72a667a013cd1', '2027-01-02T00:04:02Z'),
  makeRunRow('yakuwari-policy-binding', 'AWAI-5198', 'network-awai/app-yakuwari', 27, 'audit', 'gap_missing_policy_ref_growth_support', 0, 'count', '05ece698d72198619b2484005b9a58bbd5274d02294de46b18d72a667a013cd1', '2027-01-02T00:04:02Z'),
  makeRunRow('yakuwari-policy-binding', 'AWAI-5198', 'network-awai/app-yakuwari', 27, 'audit', 'gap_missing_policy_ref_creative_steward', 0, 'count', '05ece698d72198619b2484005b9a58bbd5274d02294de46b18d72a667a013cd1', '2027-01-02T00:04:02Z'),
  makeRunRow('yakuwari-policy-binding', 'AWAI-5198', 'network-awai/app-yakuwari', 27, 'audit', 'gap_missing_edn_moyoshi_decay_window', 0, 'count', '05ece698d72198619b2484005b9a58bbd5274d02294de46b18d72a667a013cd1', '2027-01-02T00:04:02Z'),
  makeRunRow('yakuwari-policy-binding', 'AWAI-5198', 'network-awai/app-yakuwari', 27, 'audit', 'gap_missing_edn_coordination_overhead', 0, 'count', '05ece698d72198619b2484005b9a58bbd5274d02294de46b18d72a667a013cd1', '2027-01-02T00:04:02Z'),
  makeRunRow('yakuwari-policy-binding', 'AWAI-5198', 'network-awai/app-yakuwari', 27, 'audit', 'preserved_autonomous_publish_exceptions', 2, 'count', '05ece698d72198619b2484005b9a58bbd5274d02294de46b18d72a667a013cd1', '2027-01-02T00:04:02Z'),
  makeRunRow('yakuwari-policy-binding', 'AWAI-5198', 'network-awai/app-yakuwari', 27, 'audit', 'tests_passed', 9, 'count', '05ece698d72198619b2484005b9a58bbd5274d02294de46b18d72a667a013cd1', '2027-01-02T00:04:02Z'),

  // 9. JUN-1902 — com-junkawasaki/org-spirit-in-physics#56
  makeRunRow('spirit-n1-local-pilot', 'JUN-1902', 'com-junkawasaki/org-spirit-in-physics', 56, 'design-only', 'lag_days_count', 5, 'count', '405dfb7ad86e4328ad76e8771d65a711ad3506f5834b6eb0fa0e29a2727e8b83', '2027-01-02T00:04:45Z'),
  makeRunRow('spirit-n1-local-pilot', 'JUN-1902', 'com-junkawasaki/org-spirit-in-physics', 56, 'design-only', 'network_calls_attempted', 0, 'count', '405dfb7ad86e4328ad76e8771d65a711ad3506f5834b6eb0fa0e29a2727e8b83', '2027-01-02T00:04:45Z'),
  makeRunRow('spirit-n1-local-pilot', 'JUN-1902', 'com-junkawasaki/org-spirit-in-physics', 56, 'design-only', 'tests_passed', 55, 'count', '405dfb7ad86e4328ad76e8771d65a711ad3506f5834b6eb0fa0e29a2727e8b83', '2027-01-02T00:04:45Z'),
  makeRunRow('spirit-n1-local-pilot', 'JUN-1902', 'com-junkawasaki/org-spirit-in-physics', 56, 'design-only', 'new_tests_added', 7, 'count', '405dfb7ad86e4328ad76e8771d65a711ad3506f5834b6eb0fa0e29a2727e8b83', '2027-01-02T00:04:45Z'),
]);

// ── Synthetic Demo Envelope Sealer (Ephemeral In-Memory Key Only) ────────────

export function buildSyntheticDemoEnvelopes(masterKeyBytes: Uint8Array): {
  ownerKeyFingerprint: string;
  envelopes: N1PilotEncryptedEnvelope[];
  roundTripVerified: boolean;
} {
  const ownerKeyFingerprint = deriveOwnerKeyFingerprint(masterKeyBytes);
  const envelopes: N1PilotEncryptedEnvelope[] = [];
  let roundTripVerified = true;

  for (const lagDay of SPIRIT_RD_ALLOWED_LAG_DAYS) {
    const revisitLogStatus = lagDay === 0 ? 'controlled-zero' : 'logged';
    const syntheticPayload = {
      fixture: 'synthetic-demo-only',
      lagDay,
      revisitLogStatus,
      note: 'ephemeral synthetic payload encrypted in memory only',
      sampleCount: 16,
      responseWord: `SYNTH_WORD_D${lagDay}`,
      latencyMs: 620 + lagDay,
    };
    const envelope = sealN1Envelope({
      payload: syntheticPayload,
      masterKeyBytes,
      ownerKeyFingerprint,
      lagDay,
      revisitLogStatus,
      createdAt: VERIFIED_AT,
      envelopeRid: `ri.n1-env.synthetic-demo.day${lagDay}`,
    });
    const opened = openN1Envelope({ envelope, masterKeyBytes });
    if (canonicalJsonStringify(opened) !== canonicalJsonStringify(syntheticPayload)) {
      roundTripVerified = false;
      throw new Error(`Envelope round-trip mismatch on lagDay=${lagDay}`);
    }
    envelopes.push(envelope);
  }

  return { ownerKeyFingerprint, envelopes, roundTripVerified };
}

// ── SQLite & DuckDB Execution Helpers ────────────────────────────────────────

function sqliteExecJson(dbPath: string, sql: string): unknown[] {
  const out = execFileSync('sqlite3', ['-json', dbPath, sql], { encoding: 'utf8' }).trim();
  return out.length === 0 ? [] : (JSON.parse(out) as unknown[]);
}

function duckdbExecJson(dbPath: string, sql: string): unknown[] {
  const out = execFileSync('duckdb', ['-json', dbPath, '-c', sql], { encoding: 'utf8' }).trim();
  return out.length === 0 ? [] : (JSON.parse(out) as unknown[]);
}

function expectSqlFailure(engine: 'sqlite3' | 'duckdb', dbPath: string, badSql: string): { rejected: boolean; message: string } {
  try {
    if (engine === 'sqlite3') {
      execFileSync('sqlite3', [dbPath, badSql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } else {
      execFileSync('duckdb', [dbPath, '-c', badSql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    }
    return { rejected: false, message: 'UNEXPECTED_SUCCESS' };
  } catch (err) {
    const e = err as { stderr?: string | Buffer; message?: string };
    const raw = (e.stderr ? e.stderr.toString() : e.message ?? 'error').trim().split('\n')[0] ?? 'error';
    return { rejected: true, message: raw };
  }
}

export interface DualEngineVerificationReport {
  schemaVersion: typeof SPIRIT_RD_SCHEMA_VERSION;
  envelopeSchemaVersion: typeof N1_ENVELOPE_SCHEMA_VERSION;
  bundleSchemaVersion: typeof N1_ENVELOPE_BUNDLE_SCHEMA;
  scope: 'codex:AWAI-5199';
  linearIssue: 'AWAI-5199';
  parentIssue: 'AWAI-5196';
  botItem: 1852;
  verifiedAt: string;
  guardrails: typeof SPIRIT_RD_GUARDRAILS;
  ddlSha256: string;
  seedRunsCount: number;
  seedRunsSha256: string;
  ephemeralDemo: {
    keyPersisted: false;
    ownerKeyFingerprintPrefix: string;
    envelopeCount: number;
    lagDays: readonly number[];
    bundleSchema: typeof N1_ENVELOPE_BUNDLE_SCHEMA;
    roundTripVerified: boolean;
    zeroPlaintextVerified: boolean;
  };
  engines: {
    sqlite3Version: string;
    duckdbVersion: string;
    scratchBase: string;
  };
  queries: Record<SpiritRdQueryId, {
    parityMatched: boolean;
    rowCount: number;
    outputSha256: string;
    rows: unknown[];
  }>;
  negativeControls: {
    cryptoAndLeak: Record<string, boolean>;
    sqlConstraints: Array<{
      id: string;
      sqlite3Rejected: boolean;
      duckdbRejected: boolean;
      sqlite3Error: string;
      duckdbError: string;
    }>;
  };
  allPassed: boolean;
  receiptSha256: string;
}

export function runDualEngineVerification(opts: { scratchBase?: string } = {}): DualEngineVerificationReport {
  const scratchBase = opts.scratchBase ?? (existsSync(DEFAULT_SCRATCH_BASE) ? DEFAULT_SCRATCH_BASE : path.join(REPO_ROOT, '.scratch-verify'));
  mkdirSync(scratchBase, { recursive: true });
  const runDir = path.join(scratchBase, `spirit-rd-sql-${process.pid}-${Date.now()}`);
  mkdirSync(runDir, { recursive: true });

  const sqliteDb = path.join(runDir, 'spirit-rd.sqlite');
  const duckdbDb = path.join(runDir, 'spirit-rd.duckdb');

  // Ephemeral CSPRNG key in memory ONLY (zeroed in finally).
  const masterKeyBytes = randomBytes(32);
  const wrongKeyBytes = randomBytes(32);

  try {
    const sqlite3Version = execFileSync('sqlite3', ['--version'], { encoding: 'utf8' }).trim();
    const duckdbVersion = execFileSync('duckdb', ['--version'], { encoding: 'utf8' }).trim();

    const demo = buildSyntheticDemoEnvelopes(masterKeyBytes);
    const bundle = buildN1EnvelopeBundle(demo.envelopes);
    validateN1EnvelopeBundle(bundle);
    assertZeroPlaintextLeak(bundle);

    // ── Negative Controls: Crypto & Leak Validators ─────────────────────────
    const sampleEnv = demo.envelopes[1]!; // lag_day=1, revisit_log_status='logged'
    const cryptoAndLeak: Record<string, boolean> = {};

    const expectThrows = (fn: () => unknown): boolean => {
      try {
        fn();
        return false;
      } catch {
        return true;
      }
    };

    cryptoAndLeak.wrongKeyRejected = expectThrows(() => openN1Envelope({ envelope: sampleEnv, masterKeyBytes: wrongKeyBytes }));

    const tamperedCtBytes = Buffer.from(sampleEnv.ciphertext_b64!, 'base64');
    tamperedCtBytes[0] ^= 0xff;
    cryptoAndLeak.tamperedCiphertextRejected = expectThrows(() => openN1Envelope({
      envelope: { ...sampleEnv, ciphertext_b64: tamperedCtBytes.toString('base64') },
      masterKeyBytes,
    }));

    const tamperedTagBytes = Buffer.from(sampleEnv.auth_tag_b64, 'base64');
    tamperedTagBytes[0] ^= 0x01;
    cryptoAndLeak.tamperedAuthTagRejected = expectThrows(() => openN1Envelope({
      envelope: { ...sampleEnv, auth_tag_b64: tamperedTagBytes.toString('base64') },
      masterKeyBytes,
    }));

    cryptoAndLeak.tamperedAadLagDayRejected = expectThrows(() => openN1Envelope({
      envelope: { ...sampleEnv, lag_day: 7 },
      masterKeyBytes,
    }));

    cryptoAndLeak.unloggedSealRejected = expectThrows(() => sealN1Envelope({
      payload: { ok: true },
      masterKeyBytes,
      lagDay: 1,
      revisitLogStatus: 'unlogged' as 'logged',
      createdAt: VERIFIED_AT,
      envelopeRid: 'ri.n1-env.bad-unlogged',
    }));

    cryptoAndLeak.forbiddenPlaintextKeyRejected = expectThrows(() => assertZeroPlaintextLeak({ responseWord: 'example' }));
    cryptoAndLeak.forbiddenJsonStringKeyRejected = expectThrows(() => assertZeroPlaintextLeak('{"latencyMs":512}'));
    cryptoAndLeak.leakedSecretSkRejected = expectThrows(() => assertZeroPlaintextLeak({ note: ['sk', '1234567890abcdef'].join('-') }));
    cryptoAndLeak.leakedSecretGhpRejected = expectThrows(() => assertZeroPlaintextLeak({ note: ['ghp', '1234567890abcdef'].join('_') }));
    cryptoAndLeak.leakedSecretAkiaRejected = expectThrows(() => assertZeroPlaintextLeak({ note: ['AKIA', 'IOSFODNN7EXAMPLE'].join('') }));
    cryptoAndLeak.leakedPrivateKeyPemRejected = expectThrows(() => assertZeroPlaintextLeak({ note: ['-----BEGIN', 'PRIVATE KEY-----'].join(' ') }));

    // ── Seed DDL + Rows on BOTH SQLite & DuckDB ─────────────────────────────
    const initStatements = [
      SPIRIT_RD_FULL_DDL,
      ...MERGED_RD_TRACK_RUNS.map(buildInsertRdTrackRunSql),
      ...demo.envelopes.map(buildInsertN1EnvelopeSql),
    ].join('\n\n');
    execFileSync('sqlite3', [sqliteDb], { encoding: 'utf8', input: `${initStatements}\n` });
    execFileSync('duckdb', [duckdbDb], { encoding: 'utf8', input: `${initStatements}\n` });

    // ── Execute All 4 Saved Ontology SQL Queries & Verify Parity ────────────
    const queries = {} as DualEngineVerificationReport['queries'];
    for (const queryId of SPIRIT_RD_QUERY_IDS) {
      const sql = SPIRIT_RD_SQL_QUERIES[queryId];
      const sqliteRows = sqliteExecJson(sqliteDb, sql);
      const duckdbRows = duckdbExecJson(duckdbDb, sql);
      const sqliteCanon = canonicalJsonStringify(sqliteRows);
      const duckdbCanon = canonicalJsonStringify(duckdbRows);
      const parityMatched = sqliteCanon === duckdbCanon;
      if (!parityMatched) {
        throw new Error(`Query parity mismatch for ${queryId}:\nsqlite=${sqliteCanon}\nduckdb=${duckdbCanon}`);
      }
      queries[queryId] = {
        parityMatched,
        rowCount: sqliteRows.length,
        outputSha256: sha256Prefixed(sqliteCanon),
        rows: sqliteRows,
      };
    }

    // ── Verify SQL CHECK Constraint Rejections on Both Engines ──────────────
    const badEnvBase = { ...sampleEnv, envelope_rid: 'ri.n1-env.neg-check' };
    const sqlConstraintCases: Array<{ id: string; sql: string }> = [
      {
        id: 'reject_unlogged_revisit_status',
        sql: `INSERT INTO n1_pilot_encrypted_envelopes VALUES ('ri.neg.unlogged', '${badEnvBase.owner_key_fingerprint}', 'AES-256-GCM', 'HKDF-SHA256', '${badEnvBase.nonce_b64}', '${badEnvBase.auth_tag_b64}', '${badEnvBase.aad_sha256}', '${badEnvBase.ciphertext_b64}', NULL, '${badEnvBase.ciphertext_sha256}', ${badEnvBase.ciphertext_bytes}, 'exploratory-within-person-only', 1, 'unlogged', 'n1-envelope-v1', '${VERIFIED_AT}');`,
      },
      {
        id: 'reject_non_aes_gcm_cipher_suite',
        sql: `INSERT INTO n1_pilot_encrypted_envelopes VALUES ('ri.neg.cipher', '${badEnvBase.owner_key_fingerprint}', 'PLAINTEXT', 'HKDF-SHA256', '${badEnvBase.nonce_b64}', '${badEnvBase.auth_tag_b64}', '${badEnvBase.aad_sha256}', '${badEnvBase.ciphertext_b64}', NULL, '${badEnvBase.ciphertext_sha256}', ${badEnvBase.ciphertext_bytes}, 'exploratory-within-person-only', 1, 'logged', 'n1-envelope-v1', '${VERIFIED_AT}');`,
      },
      {
        id: 'reject_invalid_kdf',
        sql: `INSERT INTO n1_pilot_encrypted_envelopes VALUES ('ri.neg.kdf', '${badEnvBase.owner_key_fingerprint}', 'AES-256-GCM', 'PBKDF2', '${badEnvBase.nonce_b64}', '${badEnvBase.auth_tag_b64}', '${badEnvBase.aad_sha256}', '${badEnvBase.ciphertext_b64}', NULL, '${badEnvBase.ciphertext_sha256}', ${badEnvBase.ciphertext_bytes}, 'exploratory-within-person-only', 1, 'logged', 'n1-envelope-v1', '${VERIFIED_AT}');`,
      },
      {
        id: 'reject_invalid_lag_day',
        sql: `INSERT INTO n1_pilot_encrypted_envelopes VALUES ('ri.neg.lag', '${badEnvBase.owner_key_fingerprint}', 'AES-256-GCM', 'HKDF-SHA256', '${badEnvBase.nonce_b64}', '${badEnvBase.auth_tag_b64}', '${badEnvBase.aad_sha256}', '${badEnvBase.ciphertext_b64}', NULL, '${badEnvBase.ciphertext_sha256}', ${badEnvBase.ciphertext_bytes}, 'exploratory-within-person-only', 14, 'logged', 'n1-envelope-v1', '${VERIFIED_AT}');`,
      },
      {
        id: 'reject_invalid_metadata_scope',
        sql: `INSERT INTO n1_pilot_encrypted_envelopes VALUES ('ri.neg.scope', '${badEnvBase.owner_key_fingerprint}', 'AES-256-GCM', 'HKDF-SHA256', '${badEnvBase.nonce_b64}', '${badEnvBase.auth_tag_b64}', '${badEnvBase.aad_sha256}', '${badEnvBase.ciphertext_b64}', NULL, '${badEnvBase.ciphertext_sha256}', ${badEnvBase.ciphertext_bytes}, 'population-ranking', 1, 'logged', 'n1-envelope-v1', '${VERIFIED_AT}');`,
      },
      {
        id: 'reject_missing_payload_and_cid',
        sql: `INSERT INTO n1_pilot_encrypted_envelopes VALUES ('ri.neg.nopayload', '${badEnvBase.owner_key_fingerprint}', 'AES-256-GCM', 'HKDF-SHA256', '${badEnvBase.nonce_b64}', '${badEnvBase.auth_tag_b64}', '${badEnvBase.aad_sha256}', NULL, NULL, '${badEnvBase.ciphertext_sha256}', ${badEnvBase.ciphertext_bytes}, 'exploratory-within-person-only', 1, 'logged', 'n1-envelope-v1', '${VERIFIED_AT}');`,
      },
      {
        id: 'reject_authority_escalation_rd_track_runs',
        sql: `INSERT INTO rd_track_runs VALUES ('ri.neg.auth', 'neg', 'AWAI-5199', 'network-awai/app-itonami-yataverse', 1, 'audit', 'bad', 1, 'count', '${'0'.repeat(64)}', '${VERIFIED_AT}', 1, 1);`,
      },
    ];

    const sqlConstraints = sqlConstraintCases.map((tc) => {
      const sq = expectSqlFailure('sqlite3', sqliteDb, tc.sql);
      const dk = expectSqlFailure('duckdb', duckdbDb, tc.sql);
      return {
        id: tc.id,
        sqlite3Rejected: sq.rejected,
        duckdbRejected: dk.rejected,
        sqlite3Error: sq.message,
        duckdbError: dk.message,
      };
    });

    const auditRow = queries.q_secret_safe_audit.rows[0] as Record<string, number>;
    const auditClean = auditRow.total_envelopes === 5
      && auditRow.non_aes_gcm_count === 0
      && auditRow.non_hkdf_sha256_count === 0
      && auditRow.unlogged_or_invalid_revisit_count === 0
      && auditRow.missing_ciphertext_sha256_count === 0
      && auditRow.missing_owner_fingerprint_count === 0
      && auditRow.invalid_metadata_scope_count === 0
      && auditRow.missing_aad_sha256_count === 0
      && auditRow.missing_payload_ref_count === 0;

    const allPassed = demo.roundTripVerified
      && auditClean
      && Object.values(cryptoAndLeak).every(Boolean)
      && Object.values(queries).every((q) => q.parityMatched)
      && sqlConstraints.every((c) => c.sqlite3Rejected && c.duckdbRejected);

    const seedRunsSha256 = sha256Prefixed(canonicalJsonStringify(MERGED_RD_TRACK_RUNS));

    const body = {
      schemaVersion: SPIRIT_RD_SCHEMA_VERSION,
      envelopeSchemaVersion: N1_ENVELOPE_SCHEMA_VERSION,
      bundleSchemaVersion: N1_ENVELOPE_BUNDLE_SCHEMA,
      scope: 'codex:AWAI-5199' as const,
      linearIssue: 'AWAI-5199' as const,
      parentIssue: 'AWAI-5196' as const,
      botItem: 1852 as const,
      verifiedAt: VERIFIED_AT,
      guardrails: SPIRIT_RD_GUARDRAILS,
      ddlSha256: SPIRIT_RD_DDL_SHA256,
      seedRunsCount: MERGED_RD_TRACK_RUNS.length,
      seedRunsSha256,
      ephemeralDemo: {
        keyPersisted: false as const,
        ownerKeyFingerprintPrefix: demo.ownerKeyFingerprint.slice(0, 12),
        envelopeCount: demo.envelopes.length,
        lagDays: [...SPIRIT_RD_ALLOWED_LAG_DAYS],
        bundleSchema: N1_ENVELOPE_BUNDLE_SCHEMA,
        roundTripVerified: demo.roundTripVerified,
        zeroPlaintextVerified: true,
      },
      engines: {
        sqlite3Version,
        duckdbVersion,
        scratchBase: 'Extreme SSD scratch (ephemeral, cleaned after run)',
      },
      queries,
      negativeControls: {
        cryptoAndLeak,
        sqlConstraints,
      },
      allPassed,
    };

    // Deterministic receipt hash excludes ephemeral fingerprint prefix so repeated runs
    // produce byte-identical structural receipts (fingerprint/ciphertext never stored).
    const deterministicBody = {
      ...body,
      ephemeralDemo: {
        keyPersisted: false as const,
        envelopeCount: demo.envelopes.length,
        lagDays: [...SPIRIT_RD_ALLOWED_LAG_DAYS],
        bundleSchema: N1_ENVELOPE_BUNDLE_SCHEMA,
        roundTripVerified: demo.roundTripVerified,
        zeroPlaintextVerified: true,
      },
      queries: {
        q_rd_track_summary: queries.q_rd_track_summary,
        q_secret_safe_audit: queries.q_secret_safe_audit,
        q_yakuwari_policy_coverage: queries.q_yakuwari_policy_coverage,
        q_n1_envelope_completeness_schema: {
          parityMatched: queries.q_n1_envelope_completeness.parityMatched,
          rowCount: queries.q_n1_envelope_completeness.rowCount,
        },
      },
    };
    const receiptSha256 = sha256Prefixed(canonicalJsonStringify(deterministicBody));

    const report: DualEngineVerificationReport = {
      ...body,
      receiptSha256,
    };
    assertZeroPlaintextLeak(report);
    return report;
  } finally {
    masterKeyBytes.fill(0);
    wrongKeyBytes.fill(0);
    rmSync(runDir, { recursive: true, force: true });
  }
}

export function renderReceiptMarkdown(report: DualEngineVerificationReport): string {
  const trackRows = (report.queries.q_rd_track_summary.rows as Array<Record<string, unknown>>)
    .map((r) => `| \`${r.track_id}\` | \`${r.linear_issue}\` | \`${r.repo}#${r.pr_number}\` | \`${r.epistemic_class}\` | ${r.metric_count} | ${r.measured_metric_count} |`)
    .join('\n');

  const negRows = report.negativeControls.sqlConstraints
    .map((c) => `| \`${c.id}\` | ${c.sqlite3Rejected ? 'REJECT' : 'FAIL'} | ${c.duckdbRejected ? 'REJECT' : 'FAIL'} |`)
    .join('\n');

  const audit = report.queries.q_secret_safe_audit.rows[0] as Record<string, number>;
  const cryptoChecksPassed = Object.values(report.negativeControls.cryptoAndLeak).filter(Boolean).length;
  const cryptoChecksTotal = Object.keys(report.negativeControls.cryptoAndLeak).length;

  return `# Wave 4a 検証レシート: Yataverse Ontology SQL 秘密安全保存スキーマ (\`AWAI-5199\`)

- **Linear**: \`AWAI-5199\` (parent \`AWAI-5196\`, Kotoba Labs) / Bot Item \`1852\` / Handan Scope \`codex:AWAI-5199\`
- **検証日時**: \`${report.verifiedAt}\`
- **スキーマ版**: \`${report.schemaVersion}\` / エンベロープ版: \`${report.envelopeSchemaVersion}\` / バンドル版: \`${report.bundleSchemaVersion}\`
- **DDL SHA-256**: \`${report.ddlSha256}\`
- **Seed 集計データ SHA-256** (${report.seedRunsCount} 行 / 9 マージ済 PR): \`${report.seedRunsSha256}\`
- **決定論的レシート SHA-256**: \`${report.receiptSha256}\`
- **総合判定**: \`${report.allPassed ? 'PASS' : 'FAIL'}\`

## 秘密安全・権限制御ガードレール

- \`proposal_only: 1\` / \`grants_authority: false\` / \`data_equals_authority: 0\` / \`r2Used: false\`
- \`cipher_suite: "${SPIRIT_RD_CIPHER_SUITE}"\` / \`kdf: "${SPIRIT_RD_KDF}"\` / \`metadata_scope: "${SPIRIT_RD_METADATA_SCOPE}"\`
- 暗号鍵・平文・PII 保存ゼロ（デモ用 CSPRNG 鍵はメモリ内一時利用後にゼロ消去、\`keyPersisted: false\`）
- ポート \`8788\` / 本番 DNS / 本番バケットへの変更ゼロ

## R&D 9 PR 集計サマリー (\`q_rd_track_summary\`)

| Track | Issue | PR | Epistemic Class | Metrics | Measured |
| --- | --- | --- | --- | ---: | ---: |
${trackRows}

## SQLite × DuckDB 4クエリ一致検証

- **SQLite**: \`${report.engines.sqlite3Version}\`
- **DuckDB**: \`${report.engines.duckdbVersion}\`
- \`q_rd_track_summary\`: ${report.queries.q_rd_track_summary.rowCount} 行 / 一致=\`${report.queries.q_rd_track_summary.parityMatched}\` / \`${report.queries.q_rd_track_summary.outputSha256}\`
- \`q_n1_envelope_completeness\`: ${report.queries.q_n1_envelope_completeness.rowCount} 行 / 一致=\`${report.queries.q_n1_envelope_completeness.parityMatched}\`
- \`q_secret_safe_audit\`: ${report.queries.q_secret_safe_audit.rowCount} 行 / 一致=\`${report.queries.q_secret_safe_audit.parityMatched}\` (全件 \`total=${audit.total_envelopes}\`, 違反件数すべて \`0\`)
- \`q_yakuwari_policy_coverage\`: ${report.queries.q_yakuwari_policy_coverage.rowCount} 行 / 一致=\`${report.queries.q_yakuwari_policy_coverage.parityMatched}\` (\`18/39 → 39/39\`)

## 暗号・漏洩・SQL 制約の負の対照試験

- 暗号・漏洩バリデータ負の対照: **${cryptoChecksPassed}/${cryptoChecksTotal} PASS** (誤鍵・改ざん暗号文・改ざんタグ・AAD lag 改ざん・\`unlogged\`・平文キー・シークレット正規表現)

| SQL CHECK 制約 | SQLite | DuckDB |
| --- | --- | --- |
${negRows}

- JSON レシート: [spirit-rd-secret-safe-sql-20270102.json](./spirit-rd-secret-safe-sql-20270102.json)
`;
}

function main(): void {
  const report = runDualEngineVerificationV2();
  if (!report.allPassed) {
    throw new Error('V2 verification failed: one or more checks did not pass');
  }
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const jsonText = `${JSON.stringify(report, null, 2)}\n`;
  const mdText = renderReceiptV2Markdown(report);
  writeFileSync(RECEIPT_V2_JSON_PATH, jsonText, 'utf8');
  writeFileSync(RECEIPT_V2_MD_PATH, mdText, 'utf8');

  console.log(JSON.stringify({
    ok: true,
    schemaVersion: report.schemaVersion,
    allPassed: report.allPassed,
    v1DdlSha256: report.v1DdlSha256,
    ddlSha256: report.ddlSha256,
    distinctMergedPrs: report.distinctMergedPrs,
    v1SeedRunsCount: report.v1SeedRunsCount,
    seedRunsCount: report.seedRunsCount,
    seedRunsSha256: report.seedRunsSha256,
    ostromDigestsCount: report.ostromDigestsCount,
    empiricalAggregatesCount: report.empiricalAggregatesCount,
    receiptSha256: report.receiptSha256,
    jsonReceiptSha256: sha256Prefixed(jsonText),
    mdReceiptSha256: sha256Prefixed(mdText),
    jsonPath: path.relative(REPO_ROOT, RECEIPT_V2_JSON_PATH),
    mdPath: path.relative(REPO_ROOT, RECEIPT_V2_MD_PATH),
    queryParity: Object.fromEntries(
      Object.entries(report.queries).map(([k, v]) => [k, { parityMatched: v.parityMatched, rowCount: v.rowCount }]),
    ),
    sqlConstraintsRejected: `${report.negativeControls.sqlConstraints.filter((c) => c.sqlite3Rejected && c.duckdbRejected).length}/${report.negativeControls.sqlConstraints.length}`,
    cryptoAndLeakPassed: `${Object.values(report.negativeControls.cryptoAndLeak).filter(Boolean).length}/${Object.keys(report.negativeControls.cryptoAndLeak).length}`,
    ownerKeyFingerprintNotStored: !jsonText.includes('owner_key_fingerprint":') && !mdText.includes('owner_key_fingerprint'),
    mdSha256Hex: sha256Hex(mdText),
  }, null, 2));
}

// ── V2 Merged PRs (Waves 4..7b + dapp:spirit) & Aggregate Empirical Sync ─────
// codex:AWAI-5254 / parent AWAI-5199 / Bot Item 2008.

export const ITONAMI_PR1132_COMMIT_SHA = 'cbb85275d77afe5beb3bdb13c93d13e7bbfe5ace' as const;
export const ITONAMI_PR1132_CANONICAL_REF_SHA256 = sha256Hex(
  `git-commit:cloud-itonami/itonami#1132:${ITONAMI_PR1132_COMMIT_SHA}`,
);

export const YAKUWARI_PR28_AUDIT_DIGEST = 'c752eb71c856603129e1baedeec72570ec8c19bcd002dfe9b2e5dc6ce08a17ac' as const;
export const YAKUWARI_PR28_JSON_SHA256 = '34f9dd0fe019271d4790c24804ae20c12a3768d24df03d1ee54cd6af7b098887' as const;
export const YAKUWARI_PR29_POST_CONTRACT_AUDIT_DIGEST = '7dab0205b447d547445ead18bce936783d6e501225ebd661957e392385564e12' as const;
export const YAKUWARI_PR29_JSON_SHA256 = '695f3b26d9f766dc140e1c4880f85b17c3667123d06b7d493876f0dab0d09ee0' as const;

export const MERGED_RD_V2_ADDITIONAL_RUNS: readonly RdTrackRunRow[] = Object.freeze([
  // 10. AWAI-5199 — network-awai/app-itonami-yataverse#611 (git-verified merge 6a8591c3755b803bb39d8f00cc6528e778f694bc)
  makeRunRow('yataverse-secret-safe-sql', 'AWAI-5199', 'network-awai/app-itonami-yataverse', 611, 'audit', 'seed_prs_count', 9, 'count', '82d29b310dfb5d03592ab15a3a2e57c4f1528c46c875afca29ea0c8b65f95ac0', '2027-01-02T03:15:17Z'),
  makeRunRow('yataverse-secret-safe-sql', 'AWAI-5199', 'network-awai/app-itonami-yataverse', 611, 'audit', 'seed_rows_count', 69, 'count', '82d29b310dfb5d03592ab15a3a2e57c4f1528c46c875afca29ea0c8b65f95ac0', '2027-01-02T03:15:17Z'),
  makeRunRow('yataverse-secret-safe-sql', 'AWAI-5199', 'network-awai/app-itonami-yataverse', 611, 'audit', 'saved_queries_count', 4, 'count', '82d29b310dfb5d03592ab15a3a2e57c4f1528c46c875afca29ea0c8b65f95ac0', '2027-01-02T03:15:17Z'),
  makeRunRow('yataverse-secret-safe-sql', 'AWAI-5199', 'network-awai/app-itonami-yataverse', 611, 'audit', 'envelopes_demo_count', 5, 'count', '82d29b310dfb5d03592ab15a3a2e57c4f1528c46c875afca29ea0c8b65f95ac0', '2027-01-02T03:15:17Z'),
  makeRunRow('yataverse-secret-safe-sql', 'AWAI-5199', 'network-awai/app-itonami-yataverse', 611, 'audit', 'crypto_leak_negative_controls_passed', 11, 'count', '82d29b310dfb5d03592ab15a3a2e57c4f1528c46c875afca29ea0c8b65f95ac0', '2027-01-02T03:15:17Z'),
  makeRunRow('yataverse-secret-safe-sql', 'AWAI-5199', 'network-awai/app-itonami-yataverse', 611, 'audit', 'sql_check_constraints_rejected_both_engines', 7, 'count', '82d29b310dfb5d03592ab15a3a2e57c4f1528c46c875afca29ea0c8b65f95ac0', '2027-01-02T03:15:17Z'),
  makeRunRow('yataverse-secret-safe-sql', 'AWAI-5199', 'network-awai/app-itonami-yataverse', 611, 'audit', 'dual_engine_parity_matched', 1, 'boolean_0_1', '82d29b310dfb5d03592ab15a3a2e57c4f1528c46c875afca29ea0c8b65f95ac0', '2027-01-02T03:15:17Z'),

  // 11. JUN-1903 — com-junkawasaki/org-spirit-in-physics#57 (commit 87e96e0a / merge 4428b6b1)
  makeRunRow('spirit-n1-envelope-core', 'JUN-1903', 'com-junkawasaki/org-spirit-in-physics', 57, 'synthetic-benchmark', 'tests_passed', 57, 'count', '887a3e296a19ea854f5f0e5e82a7bb7755b1129e886738729bf0f9e88b5b6028', SYNC_EPOCH_UTC),
  makeRunRow('spirit-n1-envelope-core', 'JUN-1903', 'com-junkawasaki/org-spirit-in-physics', 57, 'synthetic-benchmark', 'tests_total', 57, 'count', '887a3e296a19ea854f5f0e5e82a7bb7755b1129e886738729bf0f9e88b5b6028', SYNC_EPOCH_UTC),

  // 12. JUN-1904 — network-awai/app-spirit#6 (deck.gl 9.4.2, merge 7e7ccf9)
  makeRunRow('spirit-deckgl-ui', 'JUN-1904', 'network-awai/app-spirit', 6, 'synthetic-benchmark', 'uiux_gate_score', 100, 'score_0_100', '5a41231597d56ba9a2f0bb7e74a8dd5644d7e5700dd60a6a76400e52ae530e49', SYNC_EPOCH_UTC),
  makeRunRow('spirit-deckgl-ui', 'JUN-1904', 'network-awai/app-spirit', 6, 'synthetic-benchmark', 'tests_passed', 42, 'count', '5a41231597d56ba9a2f0bb7e74a8dd5644d7e5700dd60a6a76400e52ae530e49', SYNC_EPOCH_UTC),
  makeRunRow('spirit-deckgl-ui', 'JUN-1904', 'network-awai/app-spirit', 6, 'synthetic-benchmark', 'tests_total', 42, 'count', '5a41231597d56ba9a2f0bb7e74a8dd5644d7e5700dd60a6a76400e52ae530e49', SYNC_EPOCH_UTC),

  // 13. JUN-1905 — network-awai/app-spirit#7 (Power of Dynamics, merge 2ed6fc8)
  makeRunRow('spirit-power-of-dynamics', 'JUN-1905', 'network-awai/app-spirit', 7, 'synthetic-benchmark', 'hysteresis_critical_field_h_c', 0.3849, 'field_units', 'f684fea420dc727531009ebadb414877a9ccdab572b6af4386fa349acbca42a7', SYNC_EPOCH_UTC),
  makeRunRow('spirit-power-of-dynamics', 'JUN-1905', 'network-awai/app-spirit', 7, 'synthetic-benchmark', 'hysteresis_loop_area', 1.529177, 'area_units', 'f684fea420dc727531009ebadb414877a9ccdab572b6af4386fa349acbca42a7', SYNC_EPOCH_UTC),
  makeRunRow('spirit-power-of-dynamics', 'JUN-1905', 'network-awai/app-spirit', 7, 'synthetic-benchmark', 'tests_passed', 50, 'count', 'f684fea420dc727531009ebadb414877a9ccdab572b6af4386fa349acbca42a7', SYNC_EPOCH_UTC),
  makeRunRow('spirit-power-of-dynamics', 'JUN-1905', 'network-awai/app-spirit', 7, 'synthetic-benchmark', 'tests_total', 50, 'count', 'f684fea420dc727531009ebadb414877a9ccdab572b6af4386fa349acbca42a7', SYNC_EPOCH_UTC),

  // 14. AWAI-5200 — network-awai/network-awai-apex#745 (git-verified merge 675f9dde82c84bacefccd30b3435767c58af63b6 & sha256)
  makeRunRow('org-power-of-dynamics-abm', 'AWAI-5200', 'network-awai/network-awai-apex', 745, 'synthetic-benchmark', 'agents_n', 120, 'agents', '147d801918143a7d9ff3b896cd2fa8ccca82d5e49b67efc4b395d367f793ec8d', '2027-01-02T06:12:50Z'),
  makeRunRow('org-power-of-dynamics-abm', 'AWAI-5200', 'network-awai/network-awai-apex', 745, 'synthetic-benchmark', 'clusters_count', 12, 'count', '147d801918143a7d9ff3b896cd2fa8ccca82d5e49b67efc4b395d367f793ec8d', '2027-01-02T06:12:50Z'),
  makeRunRow('org-power-of-dynamics-abm', 'AWAI-5200', 'network-awai/network-awai-apex', 745, 'synthetic-benchmark', 'epochs_count', 36, 'epochs', '147d801918143a7d9ff3b896cd2fa8ccca82d5e49b67efc4b395d367f793ec8d', '2027-01-02T06:12:50Z'),
  makeRunRow('org-power-of-dynamics-abm', 'AWAI-5200', 'network-awai/network-awai-apex', 745, 'synthetic-benchmark', 'seeds_count', 50, 'count', '147d801918143a7d9ff3b896cd2fa8ccca82d5e49b67efc4b395d367f793ec8d', '2027-01-02T06:12:50Z'),
  makeRunRow('org-power-of-dynamics-abm', 'AWAI-5200', 'network-awai/network-awai-apex', 745, 'synthetic-benchmark', 'ratchets_passed', 7, 'count', '147d801918143a7d9ff3b896cd2fa8ccca82d5e49b67efc4b395d367f793ec8d', '2027-01-02T06:12:50Z'),
  makeRunRow('org-power-of-dynamics-abm', 'AWAI-5200', 'network-awai/network-awai-apex', 745, 'synthetic-benchmark', 'ratchets_total', 7, 'count', '147d801918143a7d9ff3b896cd2fa8ccca82d5e49b67efc4b395d367f793ec8d', '2027-01-02T06:12:50Z'),
  makeRunRow('org-power-of-dynamics-abm', 'AWAI-5200', 'network-awai/network-awai-apex', 745, 'synthetic-benchmark', 'tests_passed', 14, 'count', '147d801918143a7d9ff3b896cd2fa8ccca82d5e49b67efc4b395d367f793ec8d', '2027-01-02T06:12:50Z'),
  makeRunRow('org-power-of-dynamics-abm', 'AWAI-5200', 'network-awai/network-awai-apex', 745, 'synthetic-benchmark', 'tests_total', 14, 'count', '147d801918143a7d9ff3b896cd2fa8ccca82d5e49b67efc4b395d367f793ec8d', '2027-01-02T06:12:50Z'),

  // 15. JUN-1906 — com-junkawasaki/org-spirit-in-physics#58 (PoD survey & EWS w=40 red-noise, merge 4b93290b)
  makeRunRow('spirit-pod-survey-ews', 'JUN-1906', 'com-junkawasaki/org-spirit-in-physics', 58, 'synthetic-benchmark', 'ews_w40_red_noise_auc', 0.4218, 'roc_auc', '1a1d55b477f49b75a7898104a6b9ef82ed344ec9b998dcc737bdc6fd80b342d0', SYNC_EPOCH_UTC),
  makeRunRow('spirit-pod-survey-ews', 'JUN-1906', 'com-junkawasaki/org-spirit-in-physics', 58, 'synthetic-benchmark', 'tests_passed', 61, 'count', '1a1d55b477f49b75a7898104a6b9ef82ed344ec9b998dcc737bdc6fd80b342d0', SYNC_EPOCH_UTC),
  makeRunRow('spirit-pod-survey-ews', 'JUN-1906', 'com-junkawasaki/org-spirit-in-physics', 58, 'synthetic-benchmark', 'tests_total', 61, 'count', '1a1d55b477f49b75a7898104a6b9ef82ed344ec9b998dcc737bdc6fd80b342d0', SYNC_EPOCH_UTC),

  // 16. AWAI-5219 — network-awai/app-yakuwari#28 (implicit contract audit, merge da6c0ca)
  makeRunRow('yakuwari-implicit-contract-audit', 'AWAI-5219', 'network-awai/app-yakuwari', 28, 'audit', 'businesses_audited', 27, 'count', YAKUWARI_PR28_JSON_SHA256, SYNC_EPOCH_UTC),
  makeRunRow('yakuwari-implicit-contract-audit', 'AWAI-5219', 'network-awai/app-yakuwari', 28, 'audit', 'roles_total', 162, 'count', YAKUWARI_PR28_JSON_SHA256, SYNC_EPOCH_UTC),
  makeRunRow('yakuwari-implicit-contract-audit', 'AWAI-5219', 'network-awai/app-yakuwari', 28, 'audit', 'ostrom_evidenced_count', 2, 'count', YAKUWARI_PR28_JSON_SHA256, SYNC_EPOCH_UTC),
  makeRunRow('yakuwari-implicit-contract-audit', 'AWAI-5219', 'network-awai/app-yakuwari', 28, 'audit', 'ostrom_partial_contract_count', 3, 'count', YAKUWARI_PR28_JSON_SHA256, SYNC_EPOCH_UTC),
  makeRunRow('yakuwari-implicit-contract-audit', 'AWAI-5219', 'network-awai/app-yakuwari', 28, 'audit', 'ostrom_missing_gap_count', 3, 'count', YAKUWARI_PR28_JSON_SHA256, SYNC_EPOCH_UTC),
  makeRunRow('yakuwari-implicit-contract-audit', 'AWAI-5219', 'network-awai/app-yakuwari', 28, 'audit', 'approval_required_ratio', 0.673, 'ratio', YAKUWARI_PR28_JSON_SHA256, SYNC_EPOCH_UTC),

  // 17. JUN-1907 — com-junkawasaki/org-spirit-in-physics#59 (Reality Graph View 5 Immunity to Change, commit 10d6997f)
  makeRunRow('spirit-immunity-to-change-view5', 'JUN-1907', 'com-junkawasaki/org-spirit-in-physics', 59, 'synthetic-benchmark', 'tests_passed', 68, 'count', '16a00b2a79c3bbb5fea4ecee361678e3508a6813e9c77f41d931692ada82ad54', SYNC_EPOCH_UTC),
  makeRunRow('spirit-immunity-to-change-view5', 'JUN-1907', 'com-junkawasaki/org-spirit-in-physics', 59, 'synthetic-benchmark', 'tests_total', 68, 'count', '16a00b2a79c3bbb5fea4ecee361678e3508a6813e9c77f41d931692ada82ad54', SYNC_EPOCH_UTC),
  makeRunRow('spirit-immunity-to-change-view5', 'JUN-1907', 'com-junkawasaki/org-spirit-in-physics', 59, 'synthetic-benchmark', 'negative_controls_passed', 19, 'count', '16a00b2a79c3bbb5fea4ecee361678e3508a6813e9c77f41d931692ada82ad54', SYNC_EPOCH_UTC),
  makeRunRow('spirit-immunity-to-change-view5', 'JUN-1907', 'com-junkawasaki/org-spirit-in-physics', 59, 'synthetic-benchmark', 'negative_controls_total', 19, 'count', '16a00b2a79c3bbb5fea4ecee361678e3508a6813e9c77f41d931692ada82ad54', SYNC_EPOCH_UTC),

  // 18. JUN-1908 — network-awai/app-spirit#8 (invisible-influence-metrics + live qwen4-35b-a3b, merge 22c73f4)
  makeRunRow('spirit-invisible-influence-llm', 'JUN-1908', 'network-awai/app-spirit', 8, 'synthetic-benchmark', 'qwen4_live_cases_passed', 12, 'count', 'ec969b29ab3be1f6a528d52b38df17891add01c421ce49497fba77a68996bd14', SYNC_EPOCH_UTC),
  makeRunRow('spirit-invisible-influence-llm', 'JUN-1908', 'network-awai/app-spirit', 8, 'synthetic-benchmark', 'qwen4_live_cases_total', 12, 'count', 'ec969b29ab3be1f6a528d52b38df17891add01c421ce49497fba77a68996bd14', SYNC_EPOCH_UTC),
  makeRunRow('spirit-invisible-influence-llm', 'JUN-1908', 'network-awai/app-spirit', 8, 'synthetic-benchmark', 'tests_passed', 18, 'count', 'ec969b29ab3be1f6a528d52b38df17891add01c421ce49497fba77a68996bd14', SYNC_EPOCH_UTC),
  makeRunRow('spirit-invisible-influence-llm', 'JUN-1908', 'network-awai/app-spirit', 8, 'synthetic-benchmark', 'tests_total', 18, 'count', 'ec969b29ab3be1f6a528d52b38df17891add01c421ce49497fba77a68996bd14', SYNC_EPOCH_UTC),

  // 19. AWAI-5225 — network-awai/app-yakuwari#29 (Ostrom missing 3 contracts #3/#5/#6, merge 1a3d6d43ff3e28f88f6dc19fb62e445001230b65)
  makeRunRow('yakuwari-ostrom-missing-contracts', 'AWAI-5225', 'network-awai/app-yakuwari', 29, 'audit', 'ostrom_contracts_added_count', 3, 'count', YAKUWARI_PR29_JSON_SHA256, SYNC_EPOCH_UTC),
  makeRunRow('yakuwari-ostrom-missing-contracts', 'AWAI-5225', 'network-awai/app-yakuwari', 29, 'audit', 'tests_passed', 21, 'count', YAKUWARI_PR29_JSON_SHA256, SYNC_EPOCH_UTC),
  makeRunRow('yakuwari-ostrom-missing-contracts', 'AWAI-5225', 'network-awai/app-yakuwari', 29, 'audit', 'tests_total', 21, 'count', YAKUWARI_PR29_JSON_SHA256, SYNC_EPOCH_UTC),

  // 20. AWAI-5236 — cloud-itonami/itonami#1132 (dapp:spirit & SpiritPanel, git-verified merge cbb85275d77afe5beb3bdb13c93d13e7bbfe5ace)
  makeRunRow('itonami-dapp-spirit-panel', 'AWAI-5236', 'cloud-itonami/itonami', 1132, 'audit', 'gad_ci_checks_passed', 6, 'count', ITONAMI_PR1132_CANONICAL_REF_SHA256, '2027-01-02T12:18:43Z'),
  makeRunRow('itonami-dapp-spirit-panel', 'AWAI-5236', 'cloud-itonami/itonami', 1132, 'audit', 'gad_ci_checks_total', 6, 'count', ITONAMI_PR1132_CANONICAL_REF_SHA256, '2027-01-02T12:18:43Z'),
  makeRunRow('itonami-dapp-spirit-panel', 'AWAI-5236', 'cloud-itonami/itonami', 1132, 'audit', 'uiux_gate_score', 100, 'score_0_100', ITONAMI_PR1132_CANONICAL_REF_SHA256, '2027-01-02T12:18:43Z'),
  makeRunRow('itonami-dapp-spirit-panel', 'AWAI-5236', 'cloud-itonami/itonami', 1132, 'audit', 'tests_passed', 37, 'count', ITONAMI_PR1132_CANONICAL_REF_SHA256, '2027-01-02T12:18:43Z'),
  makeRunRow('itonami-dapp-spirit-panel', 'AWAI-5236', 'cloud-itonami/itonami', 1132, 'audit', 'tests_total', 37, 'count', ITONAMI_PR1132_CANONICAL_REF_SHA256, '2027-01-02T12:18:43Z'),
  makeRunRow('itonami-dapp-spirit-panel', 'AWAI-5236', 'cloud-itonami/itonami', 1132, 'audit', 'ratchets_passed', 9, 'count', ITONAMI_PR1132_CANONICAL_REF_SHA256, '2027-01-02T12:18:43Z'),
  makeRunRow('itonami-dapp-spirit-panel', 'AWAI-5236', 'cloud-itonami/itonami', 1132, 'audit', 'ratchets_total', 9, 'count', ITONAMI_PR1132_CANONICAL_REF_SHA256, '2027-01-02T12:18:43Z'),
]);

export const ALL_MERGED_RD_TRACK_RUNS: readonly RdTrackRunRow[] = Object.freeze([
  ...MERGED_RD_TRACK_RUNS,
  ...MERGED_RD_V2_ADDITIONAL_RUNS,
]);

export interface PrProvenanceEntry {
  repo: string;
  prNumber: number;
  linearIssue: string;
  verificationSource: 'v1-receipt-verbatim' | 'git-verified-local' | 'task-manifest-synced';
  commitRef: string | null;
  recordedAtSource: 'v1-receipt' | 'git-commit-timestamp' | 'sync-epoch-merge-ts-unmeasured-locally';
  receiptSha256Kind: 'evidence-json-sha256' | 'v1-receipt-sha256' | 'canonical-commit-ref-sha256';
  evidenceJsonPresent: boolean;
  ostromDigestCrossCheckedInItonami?: boolean;
}

export const PR_PROVENANCE_MANIFEST: readonly PrProvenanceEntry[] = Object.freeze([
  { repo: 'network-awai/network-awai-apex', prNumber: 739, linearIssue: 'AWAI-5196', verificationSource: 'v1-receipt-verbatim', commitRef: null, recordedAtSource: 'v1-receipt', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'com-junkawasaki/org-spirit-in-physics', prNumber: 54, linearIssue: 'JUN-1899', verificationSource: 'v1-receipt-verbatim', commitRef: null, recordedAtSource: 'v1-receipt', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'network-awai/app-spirit', prNumber: 4, linearIssue: 'JUN-1898', verificationSource: 'v1-receipt-verbatim', commitRef: null, recordedAtSource: 'v1-receipt', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'com-junkawasaki/ripo', prNumber: 13, linearIssue: 'KOTOBA-1140', verificationSource: 'v1-receipt-verbatim', commitRef: null, recordedAtSource: 'v1-receipt', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'com-junkawasaki/org-spirit-in-physics', prNumber: 55, linearIssue: 'JUN-1900', verificationSource: 'v1-receipt-verbatim', commitRef: null, recordedAtSource: 'v1-receipt', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'network-awai/app-spirit', prNumber: 5, linearIssue: 'JUN-1901', verificationSource: 'v1-receipt-verbatim', commitRef: null, recordedAtSource: 'v1-receipt', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'network-awai/app-yakuwari', prNumber: 26, linearIssue: 'AWAI-5197', verificationSource: 'v1-receipt-verbatim', commitRef: null, recordedAtSource: 'v1-receipt', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'network-awai/app-yakuwari', prNumber: 27, linearIssue: 'AWAI-5198', verificationSource: 'v1-receipt-verbatim', commitRef: null, recordedAtSource: 'v1-receipt', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'com-junkawasaki/org-spirit-in-physics', prNumber: 56, linearIssue: 'JUN-1902', verificationSource: 'v1-receipt-verbatim', commitRef: null, recordedAtSource: 'v1-receipt', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'network-awai/app-itonami-yataverse', prNumber: 611, linearIssue: 'AWAI-5199', verificationSource: 'git-verified-local', commitRef: '6a8591c3755b803bb39d8f00cc6528e778f694bc', recordedAtSource: 'git-commit-timestamp', receiptSha256Kind: 'v1-receipt-sha256', evidenceJsonPresent: true },
  { repo: 'com-junkawasaki/org-spirit-in-physics', prNumber: 57, linearIssue: 'JUN-1903', verificationSource: 'task-manifest-synced', commitRef: '4428b6b1', recordedAtSource: 'sync-epoch-merge-ts-unmeasured-locally', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'network-awai/app-spirit', prNumber: 6, linearIssue: 'JUN-1904', verificationSource: 'task-manifest-synced', commitRef: '7e7ccf9', recordedAtSource: 'sync-epoch-merge-ts-unmeasured-locally', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'network-awai/app-spirit', prNumber: 7, linearIssue: 'JUN-1905', verificationSource: 'task-manifest-synced', commitRef: '2ed6fc8', recordedAtSource: 'sync-epoch-merge-ts-unmeasured-locally', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'network-awai/network-awai-apex', prNumber: 745, linearIssue: 'AWAI-5200', verificationSource: 'git-verified-local', commitRef: '675f9dde82c84bacefccd30b3435767c58af63b6', recordedAtSource: 'git-commit-timestamp', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'com-junkawasaki/org-spirit-in-physics', prNumber: 58, linearIssue: 'JUN-1906', verificationSource: 'task-manifest-synced', commitRef: '4b93290b', recordedAtSource: 'sync-epoch-merge-ts-unmeasured-locally', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'network-awai/app-yakuwari', prNumber: 28, linearIssue: 'AWAI-5219', verificationSource: 'task-manifest-synced', commitRef: 'da6c0ca', recordedAtSource: 'sync-epoch-merge-ts-unmeasured-locally', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true, ostromDigestCrossCheckedInItonami: true },
  { repo: 'com-junkawasaki/org-spirit-in-physics', prNumber: 59, linearIssue: 'JUN-1907', verificationSource: 'task-manifest-synced', commitRef: '10d6997f', recordedAtSource: 'sync-epoch-merge-ts-unmeasured-locally', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'network-awai/app-spirit', prNumber: 8, linearIssue: 'JUN-1908', verificationSource: 'task-manifest-synced', commitRef: '22c73f4', recordedAtSource: 'sync-epoch-merge-ts-unmeasured-locally', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true },
  { repo: 'network-awai/app-yakuwari', prNumber: 29, linearIssue: 'AWAI-5225', verificationSource: 'task-manifest-synced', commitRef: '1a3d6d43ff3e28f88f6dc19fb62e445001230b65', recordedAtSource: 'sync-epoch-merge-ts-unmeasured-locally', receiptSha256Kind: 'evidence-json-sha256', evidenceJsonPresent: true, ostromDigestCrossCheckedInItonami: true },
  { repo: 'cloud-itonami/itonami', prNumber: 1132, linearIssue: 'AWAI-5236', verificationSource: 'git-verified-local', commitRef: ITONAMI_PR1132_COMMIT_SHA, recordedAtSource: 'git-commit-timestamp', receiptSha256Kind: 'canonical-commit-ref-sha256', evidenceJsonPresent: false },
]);

export const OSTROM_CONTRACT_DIGESTS: readonly RdOstromContractDigestRow[] = Object.freeze([
  {
    digest_rid: 'ri.ostrom-digest.yakuwari.pr28.audit-digest',
    linear_issue: 'AWAI-5219',
    repo: 'network-awai/app-yakuwari',
    pr_number: 28,
    digest_role: 'pr28_audit_digest',
    digest_sha256: YAKUWARI_PR28_AUDIT_DIGEST,
    contract_scope: 'implicit-contract-audit-27biz-162roles',
    ostrom_evidenced_count: 2,
    ostrom_partial_count: 3,
    ostrom_missing_count: 3,
    recorded_at: SYNC_EPOCH_UTC,
    proposal_only: 1,
    data_equals_authority: 0,
  },
  {
    digest_rid: 'ri.ostrom-digest.yakuwari.pr28.json-sha256',
    linear_issue: 'AWAI-5219',
    repo: 'network-awai/app-yakuwari',
    pr_number: 28,
    digest_role: 'pr28_json_sha256',
    digest_sha256: YAKUWARI_PR28_JSON_SHA256,
    contract_scope: 'implicit-contract-audit-27biz-162roles',
    ostrom_evidenced_count: 2,
    ostrom_partial_count: 3,
    ostrom_missing_count: 3,
    recorded_at: SYNC_EPOCH_UTC,
    proposal_only: 1,
    data_equals_authority: 0,
  },
  {
    digest_rid: 'ri.ostrom-digest.yakuwari.pr29.post-contract-audit-digest',
    linear_issue: 'AWAI-5225',
    repo: 'network-awai/app-yakuwari',
    pr_number: 29,
    digest_role: 'pr29_post_contract_audit_digest',
    digest_sha256: YAKUWARI_PR29_POST_CONTRACT_AUDIT_DIGEST,
    contract_scope: 'ostrom-principles-3-5-6-contract-defined-in-osdk',
    ostrom_evidenced_count: 2,
    ostrom_partial_count: 3,
    ostrom_missing_count: 3,
    recorded_at: SYNC_EPOCH_UTC,
    proposal_only: 1,
    data_equals_authority: 0,
  },
  {
    digest_rid: 'ri.ostrom-digest.yakuwari.pr29.json-sha256',
    linear_issue: 'AWAI-5225',
    repo: 'network-awai/app-yakuwari',
    pr_number: 29,
    digest_role: 'pr29_json_sha256',
    digest_sha256: YAKUWARI_PR29_JSON_SHA256,
    contract_scope: 'ostrom-principles-3-5-6-contract-defined-in-osdk',
    ostrom_evidenced_count: 2,
    ostrom_partial_count: 3,
    ostrom_missing_count: 3,
    recorded_at: SYNC_EPOCH_UTC,
    proposal_only: 1,
    data_equals_authority: 0,
  },
]);

// Canonical aggregate-only source digests (computed strictly over anonymized summary numbers;
// zero raw issue titles, URLs, personal data, or local scratch paths required at runtime).
const LINEAR_N750_AGGREGATE_METRICS = Object.freeze({
  total_issues: 750,
  jsd_open_vs_done: 0.0540298547432633,
  mi_prio_state: 0.08728870936349749,
  u_prio_state: 0.04900494772269009,
  mi_team_state: 0.15670403388944107,
  u_team_state: 0.09886923748551837,
  no_estimate_pct: 93.3,
  no_assignee_pct: 90.9,
  no_project_pct: 42,
  daily_created_ar1: 0.5426,
  daily_created_mean: 18.67,
  jsd_all_vs_done: 0.015912353343624154,
  jsd_team_all_vs_done: 0.016919524494542475,
});

const JUN_STALE_68_TRIAGE_AGGREGATE = Object.freeze({
  total: 68,
  requires_owner: 21,
  verify_done: 22,
  freeze: 17,
  continue: 8,
  no_project_count: 41,
  no_project_pct: 60.3,
  high_priority_count: 19,
  linear_mutated: 0,
});

const SPIRIT_PILOT_PUBLISHED_AGGREGATE = Object.freeze({
  valid_participants: 5,
  participant_dirs: 11,
  dropped_participants: 6,
  attrition_pct: 54.5,
  total_valid_trials: 970,
  pooled_session_r: 0.24,
  cross_participant_mean_r: 0.065,
  cross_participant_p: 0.038,
  pc1_variance_pct: 27,
  shuffle_null_pct: 26,
  pc1_p: 0.21,
  hosvd_rank363_pct: 75.9,
});

const OWNER_N1_PILOT_STATUS_AGGREGATE = Object.freeze({
  sessions_recorded: 0,
  within_person_effect: null,
});

const LINEAR_N750_DIGEST = sha256Hex(canonicalJsonStringify(LINEAR_N750_AGGREGATE_METRICS));
const JUN_STALE_68_DIGEST = sha256Hex(canonicalJsonStringify(JUN_STALE_68_TRIAGE_AGGREGATE));
const SPIRIT_PILOT_DIGEST = sha256Hex(canonicalJsonStringify(SPIRIT_PILOT_PUBLISHED_AGGREGATE));
const OWNER_N1_STATUS_DIGEST = sha256Hex(canonicalJsonStringify(OWNER_N1_PILOT_STATUS_AGGREGATE));

function makeAggRow(
  dataset_id: string,
  window_label: string,
  observation_status: RdEmpiricalAggregateRow['observation_status'],
  metric_key: string,
  metric_value: number | null,
  metric_unit: string,
  source_ref: string,
  source_digest_sha256: string,
  recorded_at: string,
): RdEmpiricalAggregateRow {
  return {
    aggregate_rid: `ri.rd-agg.${dataset_id}.${metric_key}`,
    dataset_id,
    window_label,
    observation_status,
    metric_key,
    metric_value,
    metric_unit,
    source_ref,
    source_digest_sha256,
    recorded_at,
    pii_excluded: 1,
    proposal_only: 1,
    data_equals_authority: 0,
  };
}

export const EMPIRICAL_AGGREGATE_ROWS: readonly RdEmpiricalAggregateRow[] = Object.freeze([
  // 1. Kotoba Labs Linear n=750 (2026-10-17..2027-01-02) — aggregate-only observed snapshot
  makeAggRow('kotoba-labs-linear-n750', '2026-10-17..2027-01-02', 'observed-aggregate', 'total_issues', LINEAR_N750_AGGREGATE_METRICS.total_issues, 'issues', 'jun-real-analysis.json+jun-real-prio.json', LINEAR_N750_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('kotoba-labs-linear-n750', '2026-10-17..2027-01-02', 'observed-aggregate', 'jsd_open_vs_done', LINEAR_N750_AGGREGATE_METRICS.jsd_open_vs_done, 'bits', 'jun-real-prio.json:jsdOpenVsDone.jsdBits', LINEAR_N750_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('kotoba-labs-linear-n750', '2026-10-17..2027-01-02', 'observed-aggregate', 'mi_prio_state', LINEAR_N750_AGGREGATE_METRICS.mi_prio_state, 'bits', 'jun-real-prio.json:miPrioState.miMillerMadowBits', LINEAR_N750_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('kotoba-labs-linear-n750', '2026-10-17..2027-01-02', 'observed-aggregate', 'u_prio_state', LINEAR_N750_AGGREGATE_METRICS.u_prio_state, 'ratio', 'jun-real-prio.json:miPrioState.uncertaintyCoeffU', LINEAR_N750_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('kotoba-labs-linear-n750', '2026-10-17..2027-01-02', 'observed-aggregate', 'mi_team_state', LINEAR_N750_AGGREGATE_METRICS.mi_team_state, 'bits', 'jun-real-analysis.json:metrics.miTeamState.miMillerMadowBits', LINEAR_N750_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('kotoba-labs-linear-n750', '2026-10-17..2027-01-02', 'observed-aggregate', 'u_team_state', LINEAR_N750_AGGREGATE_METRICS.u_team_state, 'ratio', 'jun-real-analysis.json:metrics.miTeamState.uncertaintyCoeffU', LINEAR_N750_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('kotoba-labs-linear-n750', '2026-10-17..2027-01-02', 'observed-aggregate', 'no_estimate_pct', LINEAR_N750_AGGREGATE_METRICS.no_estimate_pct, 'percent', 'jun-real-analysis.json:noEstimatePct', LINEAR_N750_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('kotoba-labs-linear-n750', '2026-10-17..2027-01-02', 'observed-aggregate', 'no_assignee_pct', LINEAR_N750_AGGREGATE_METRICS.no_assignee_pct, 'percent', 'jun-real-analysis.json:noAssigneePct', LINEAR_N750_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('kotoba-labs-linear-n750', '2026-10-17..2027-01-02', 'observed-aggregate', 'no_project_pct', LINEAR_N750_AGGREGATE_METRICS.no_project_pct, 'percent', 'jun-real-analysis.json:noProjectPct', LINEAR_N750_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('kotoba-labs-linear-n750', '2026-10-17..2027-01-02', 'observed-aggregate', 'daily_created_ar1', LINEAR_N750_AGGREGATE_METRICS.daily_created_ar1, 'autocorrelation', 'jun-real-analysis.json:dailyCreatedAr1', LINEAR_N750_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('kotoba-labs-linear-n750', '2026-10-17..2027-01-02', 'observed-aggregate', 'daily_created_mean', LINEAR_N750_AGGREGATE_METRICS.daily_created_mean, 'issues_per_day', 'jun-real-analysis.json:dailyCreatedMean', LINEAR_N750_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('kotoba-labs-linear-n750', '2026-10-17..2027-01-02', 'observed-aggregate', 'jsd_all_vs_done', LINEAR_N750_AGGREGATE_METRICS.jsd_all_vs_done, 'bits', 'jun-real-prio.json:jsdAllVsDone.jsdBits', LINEAR_N750_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('kotoba-labs-linear-n750', '2026-10-17..2027-01-02', 'observed-aggregate', 'jsd_team_all_vs_done', LINEAR_N750_AGGREGATE_METRICS.jsd_team_all_vs_done, 'bits', 'jun-real-analysis.json:metrics.jsdTeamAllVsDone.jsdBits', LINEAR_N750_DIGEST, SYNC_EPOCH_UTC),

  // 2. JUN >30d stale 68-issue triage proposal (counts ONLY; zero titles/URLs/descriptions)
  makeAggRow('jun-stale-68-triage-proposal', 'gt30d-snapshot-2027-01-02', 'proposal-only-aggregate', 'total', JUN_STALE_68_TRIAGE_AGGREGATE.total, 'issues', 'jun-stale-68-triage-20270102.json:counts.total', JUN_STALE_68_DIGEST, '2027-01-02T08:46:11Z'),
  makeAggRow('jun-stale-68-triage-proposal', 'gt30d-snapshot-2027-01-02', 'proposal-only-aggregate', 'requires_owner', JUN_STALE_68_TRIAGE_AGGREGATE.requires_owner, 'issues', 'jun-stale-68-triage-20270102.json:counts.requiresOwner', JUN_STALE_68_DIGEST, '2027-01-02T08:46:11Z'),
  makeAggRow('jun-stale-68-triage-proposal', 'gt30d-snapshot-2027-01-02', 'proposal-only-aggregate', 'verify_done', JUN_STALE_68_TRIAGE_AGGREGATE.verify_done, 'issues', 'jun-stale-68-triage-20270102.json:counts.verifyDone', JUN_STALE_68_DIGEST, '2027-01-02T08:46:11Z'),
  makeAggRow('jun-stale-68-triage-proposal', 'gt30d-snapshot-2027-01-02', 'proposal-only-aggregate', 'freeze', JUN_STALE_68_TRIAGE_AGGREGATE.freeze, 'issues', 'jun-stale-68-triage-20270102.json:counts.freeze', JUN_STALE_68_DIGEST, '2027-01-02T08:46:11Z'),
  makeAggRow('jun-stale-68-triage-proposal', 'gt30d-snapshot-2027-01-02', 'proposal-only-aggregate', 'continue', JUN_STALE_68_TRIAGE_AGGREGATE.continue, 'issues', 'jun-stale-68-triage-20270102.json:counts.continue', JUN_STALE_68_DIGEST, '2027-01-02T08:46:11Z'),
  makeAggRow('jun-stale-68-triage-proposal', 'gt30d-snapshot-2027-01-02', 'proposal-only-aggregate', 'no_project_count', JUN_STALE_68_TRIAGE_AGGREGATE.no_project_count, 'issues', 'jun-stale-68-triage-20270102.json:noProjCount', JUN_STALE_68_DIGEST, '2027-01-02T08:46:11Z'),
  makeAggRow('jun-stale-68-triage-proposal', 'gt30d-snapshot-2027-01-02', 'proposal-only-aggregate', 'no_project_pct', JUN_STALE_68_TRIAGE_AGGREGATE.no_project_pct, 'percent', 'jun-stale-68-triage-20270102.json:noProjPct', JUN_STALE_68_DIGEST, '2027-01-02T08:46:11Z'),
  makeAggRow('jun-stale-68-triage-proposal', 'gt30d-snapshot-2027-01-02', 'proposal-only-aggregate', 'high_priority_count', JUN_STALE_68_TRIAGE_AGGREGATE.high_priority_count, 'issues', 'jun-stale-68-triage-20270102.json:highCount', JUN_STALE_68_DIGEST, '2027-01-02T08:46:11Z'),
  makeAggRow('jun-stale-68-triage-proposal', 'gt30d-snapshot-2027-01-02', 'proposal-only-aggregate', 'linear_mutated', JUN_STALE_68_TRIAGE_AGGREGATE.linear_mutated, 'boolean_0_1', 'jun-stale-68-triage-20270102.json:linearMutated', JUN_STALE_68_DIGEST, '2027-01-02T08:46:11Z'),

  // 3. Spirit pilot published baseline (arxiv_submission/main.tex via jun-real-analysis.json)
  makeAggRow('spirit-pilot-published', 'arxiv-submission-main-tex', 'published-baseline', 'valid_participants', SPIRIT_PILOT_PUBLISHED_AGGREGATE.valid_participants, 'participants', 'arxiv_submission/main.tex:valid', SPIRIT_PILOT_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('spirit-pilot-published', 'arxiv-submission-main-tex', 'published-baseline', 'participant_dirs', SPIRIT_PILOT_PUBLISHED_AGGREGATE.participant_dirs, 'participants', 'arxiv_submission/main.tex:dirs', SPIRIT_PILOT_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('spirit-pilot-published', 'arxiv-submission-main-tex', 'published-baseline', 'dropped_participants', SPIRIT_PILOT_PUBLISHED_AGGREGATE.dropped_participants, 'participants', 'arxiv_submission/main.tex:dropped', SPIRIT_PILOT_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('spirit-pilot-published', 'arxiv-submission-main-tex', 'published-baseline', 'attrition_pct', SPIRIT_PILOT_PUBLISHED_AGGREGATE.attrition_pct, 'percent', 'arxiv_submission/main.tex:attritionPct', SPIRIT_PILOT_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('spirit-pilot-published', 'arxiv-submission-main-tex', 'published-baseline', 'total_valid_trials', SPIRIT_PILOT_PUBLISHED_AGGREGATE.total_valid_trials, 'trials', 'arxiv_submission/main.tex:totalValidTrials', SPIRIT_PILOT_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('spirit-pilot-published', 'arxiv-submission-main-tex', 'published-baseline', 'pooled_session_r', SPIRIT_PILOT_PUBLISHED_AGGREGATE.pooled_session_r, 'pearson_r', 'arxiv_submission/main.tex:pooledSessionR', SPIRIT_PILOT_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('spirit-pilot-published', 'arxiv-submission-main-tex', 'published-baseline', 'cross_participant_mean_r', SPIRIT_PILOT_PUBLISHED_AGGREGATE.cross_participant_mean_r, 'pearson_r', 'arxiv_submission/main.tex:crossParticipantMeanR', SPIRIT_PILOT_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('spirit-pilot-published', 'arxiv-submission-main-tex', 'published-baseline', 'cross_participant_p', SPIRIT_PILOT_PUBLISHED_AGGREGATE.cross_participant_p, 'p_value', 'arxiv_submission/main.tex:crossParticipantP', SPIRIT_PILOT_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('spirit-pilot-published', 'arxiv-submission-main-tex', 'published-baseline', 'pc1_variance_pct', SPIRIT_PILOT_PUBLISHED_AGGREGATE.pc1_variance_pct, 'percent', 'arxiv_submission/main.tex:pc1VariancePct', SPIRIT_PILOT_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('spirit-pilot-published', 'arxiv-submission-main-tex', 'published-baseline', 'shuffle_null_pct', SPIRIT_PILOT_PUBLISHED_AGGREGATE.shuffle_null_pct, 'percent', 'arxiv_submission/main.tex:shuffleNullPct', SPIRIT_PILOT_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('spirit-pilot-published', 'arxiv-submission-main-tex', 'published-baseline', 'pc1_p', SPIRIT_PILOT_PUBLISHED_AGGREGATE.pc1_p, 'p_value', 'arxiv_submission/main.tex:pc1P', SPIRIT_PILOT_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('spirit-pilot-published', 'arxiv-submission-main-tex', 'published-baseline', 'hosvd_rank363_pct', SPIRIT_PILOT_PUBLISHED_AGGREGATE.hosvd_rank363_pct, 'percent', 'arxiv_submission/main.tex:hosvdRank363Pct', SPIRIT_PILOT_DIGEST, SYNC_EPOCH_UTC),

  // 4. Owner N-of-1 pilot status — awaiting owner Day 0 start inside itonami.app (unmeasured)
  makeAggRow('owner-n1-local-pilot', 'awaiting-day0-itonami-app', 'unmeasured', 'sessions_recorded', OWNER_N1_PILOT_STATUS_AGGREGATE.sessions_recorded, 'sessions', 'jun-real-analysis.json:n1LocalPilotStatus.sessionsRecorded', OWNER_N1_STATUS_DIGEST, SYNC_EPOCH_UTC),
  makeAggRow('owner-n1-local-pilot', 'awaiting-day0-itonami-app', 'unmeasured', 'within_person_effect', OWNER_N1_PILOT_STATUS_AGGREGATE.within_person_effect, 'unmeasured', 'awaiting-owner-day0-itonami-app', OWNER_N1_STATUS_DIGEST, SYNC_EPOCH_UTC),
]);

export interface DualEngineVerificationV2Report {
  schemaVersion: typeof SPIRIT_RD_SCHEMA_V2_VERSION;
  v1SchemaVersion: typeof SPIRIT_RD_SCHEMA_VERSION;
  envelopeSchemaVersion: typeof N1_ENVELOPE_SCHEMA_VERSION;
  bundleSchemaVersion: typeof N1_ENVELOPE_BUNDLE_SCHEMA;
  scope: 'codex:AWAI-5254';
  linearIssue: 'AWAI-5254';
  parentIssue: 'AWAI-5199';
  botItem: 2008;
  verifiedAt: string;
  guardrails: typeof SPIRIT_RD_GUARDRAILS;
  v1DdlSha256: string;
  ddlSha256: string;
  distinctMergedPrs: number;
  v1SeedRunsCount: number;
  seedRunsCount: number;
  seedRunsSha256: string;
  ostromDigestsCount: number;
  ostromDigestsSha256: string;
  empiricalAggregatesCount: number;
  empiricalAggregatesSha256: string;
  provenance: readonly PrProvenanceEntry[];
  ephemeralDemo: {
    keyPersisted: false;
    ownerKeyFingerprintPrefix: string;
    envelopeCount: number;
    lagDays: readonly number[];
    bundleSchema: typeof N1_ENVELOPE_BUNDLE_SCHEMA;
    roundTripVerified: boolean;
    zeroPlaintextVerified: boolean;
  };
  engines: {
    sqlite3Version: string;
    duckdbVersion: string;
    scratchBase: string;
  };
  queries: Record<SpiritRdV2QueryId, {
    parityMatched: boolean;
    rowCount: number;
    outputSha256: string;
    rows: unknown[];
  }>;
  negativeControls: {
    cryptoAndLeak: Record<string, boolean>;
    sqlConstraints: Array<{
      id: string;
      sqlite3Rejected: boolean;
      duckdbRejected: boolean;
      sqlite3Error: string;
      duckdbError: string;
    }>;
  };
  allPassed: boolean;
  receiptSha256: string;
}

export function runDualEngineVerificationV2(opts: { scratchBase?: string } = {}): DualEngineVerificationV2Report {
  const scratchBase = opts.scratchBase ?? (existsSync(DEFAULT_SCRATCH_BASE) ? DEFAULT_SCRATCH_BASE : path.join(REPO_ROOT, '.scratch-verify'));
  mkdirSync(scratchBase, { recursive: true });
  const runDir = path.join(scratchBase, `spirit-rd-sql-v2-${process.pid}-${Date.now()}`);
  mkdirSync(runDir, { recursive: true });

  const sqliteDb = path.join(runDir, 'spirit-rd-v2.sqlite');
  const duckdbDb = path.join(runDir, 'spirit-rd-v2.duckdb');

  const masterKeyBytes = randomBytes(32);
  const wrongKeyBytes = randomBytes(32);

  try {
    const sqlite3Version = execFileSync('sqlite3', ['--version'], { encoding: 'utf8' }).trim();
    const duckdbVersion = execFileSync('duckdb', ['--version'], { encoding: 'utf8' }).trim();

    const demo = buildSyntheticDemoEnvelopes(masterKeyBytes);
    const bundle = buildN1EnvelopeBundle(demo.envelopes);
    validateN1EnvelopeBundle(bundle);
    assertZeroPlaintextLeak(bundle);
    assertZeroPlaintextLeak(ALL_MERGED_RD_TRACK_RUNS);
    assertZeroPlaintextLeak(OSTROM_CONTRACT_DIGESTS);
    assertZeroPlaintextLeak(EMPIRICAL_AGGREGATE_ROWS);

    const sampleEnv = demo.envelopes[1]!;
    const cryptoAndLeak: Record<string, boolean> = {};
    const expectThrows = (fn: () => unknown): boolean => {
      try {
        fn();
        return false;
      } catch {
        return true;
      }
    };

    cryptoAndLeak.wrongKeyRejected = expectThrows(() => openN1Envelope({ envelope: sampleEnv, masterKeyBytes: wrongKeyBytes }));
    const tamperedCtBytes = Buffer.from(sampleEnv.ciphertext_b64!, 'base64');
    tamperedCtBytes[0] ^= 0xff;
    cryptoAndLeak.tamperedCiphertextRejected = expectThrows(() => openN1Envelope({
      envelope: { ...sampleEnv, ciphertext_b64: tamperedCtBytes.toString('base64') },
      masterKeyBytes,
    }));
    const tamperedTagBytes = Buffer.from(sampleEnv.auth_tag_b64, 'base64');
    tamperedTagBytes[0] ^= 0x01;
    cryptoAndLeak.tamperedAuthTagRejected = expectThrows(() => openN1Envelope({
      envelope: { ...sampleEnv, auth_tag_b64: tamperedTagBytes.toString('base64') },
      masterKeyBytes,
    }));
    cryptoAndLeak.tamperedAadLagDayRejected = expectThrows(() => openN1Envelope({
      envelope: { ...sampleEnv, lag_day: 7 },
      masterKeyBytes,
    }));
    cryptoAndLeak.unloggedSealRejected = expectThrows(() => sealN1Envelope({
      payload: { ok: true },
      masterKeyBytes,
      lagDay: 1,
      revisitLogStatus: 'unlogged' as 'logged',
      createdAt: VERIFIED_AT,
      envelopeRid: 'ri.n1-env.bad-unlogged',
    }));
    cryptoAndLeak.forbiddenPlaintextKeyRejected = expectThrows(() => assertZeroPlaintextLeak({ responseWord: 'example' }));
    cryptoAndLeak.forbiddenJsonStringKeyRejected = expectThrows(() => assertZeroPlaintextLeak('{"latencyMs":512}'));
    cryptoAndLeak.leakedSecretSkRejected = expectThrows(() => assertZeroPlaintextLeak({ note: ['sk', '1234567890abcdef'].join('-') }));
    cryptoAndLeak.leakedSecretGhpRejected = expectThrows(() => assertZeroPlaintextLeak({ note: ['ghp', '1234567890abcdef'].join('_') }));
    cryptoAndLeak.leakedSecretAkiaRejected = expectThrows(() => assertZeroPlaintextLeak({ note: ['AKIA', 'IOSFODNN7EXAMPLE'].join('') }));
    cryptoAndLeak.leakedPrivateKeyPemRejected = expectThrows(() => assertZeroPlaintextLeak({ note: ['-----BEGIN', 'PRIVATE KEY-----'].join(' ') }));
    cryptoAndLeak.empiricalAggregateLeakKeyRejected = expectThrows(() => assertZeroPlaintextLeak({ dataset_id: 'kotoba-labs-linear-n750', rawText: 'private-issue-title' }));
    cryptoAndLeak.empiricalAggregateTranscriptKeyRejected = expectThrows(() => assertZeroPlaintextLeak({ dataset_id: 'owner-n1-local-pilot', transcript: 'private-word' }));

    const initStatements = [
      SPIRIT_RD_V2_FULL_DDL,
      ...ALL_MERGED_RD_TRACK_RUNS.map(buildInsertRdTrackRunSql),
      ...demo.envelopes.map(buildInsertN1EnvelopeSql),
      ...OSTROM_CONTRACT_DIGESTS.map(buildInsertOstromContractDigestSql),
      ...EMPIRICAL_AGGREGATE_ROWS.map(buildInsertEmpiricalAggregateSql),
    ].join('\n\n');
    execFileSync('sqlite3', [sqliteDb], { encoding: 'utf8', input: `${initStatements}\n` });
    execFileSync('duckdb', [duckdbDb], { encoding: 'utf8', input: `${initStatements}\n` });

    const queries = {} as DualEngineVerificationV2Report['queries'];
    for (const queryId of SPIRIT_RD_V2_QUERY_IDS) {
      const sql = SPIRIT_RD_V2_SQL_QUERIES[queryId];
      const sqliteRows = sqliteExecJson(sqliteDb, sql);
      const duckdbRows = duckdbExecJson(duckdbDb, sql);
      const sqliteCanon = canonicalJsonStringify(sqliteRows);
      const duckdbCanon = canonicalJsonStringify(duckdbRows);
      const parityMatched = sqliteCanon === duckdbCanon;
      if (!parityMatched) {
        throw new Error(`V2 query parity mismatch for ${queryId}:\nsqlite=${sqliteCanon}\nduckdb=${duckdbCanon}`);
      }
      queries[queryId] = {
        parityMatched,
        rowCount: sqliteRows.length,
        outputSha256: sha256Prefixed(sqliteCanon),
        rows: sqliteRows,
      };
    }

    const badEnvBase = { ...sampleEnv, envelope_rid: 'ri.n1-env.neg-check' };
    const sqlConstraintCases: Array<{ id: string; sql: string }> = [
      {
        id: 'reject_unlogged_revisit_status',
        sql: `INSERT INTO n1_pilot_encrypted_envelopes VALUES ('ri.neg.unlogged', '${badEnvBase.owner_key_fingerprint}', 'AES-256-GCM', 'HKDF-SHA256', '${badEnvBase.nonce_b64}', '${badEnvBase.auth_tag_b64}', '${badEnvBase.aad_sha256}', '${badEnvBase.ciphertext_b64}', NULL, '${badEnvBase.ciphertext_sha256}', ${badEnvBase.ciphertext_bytes}, 'exploratory-within-person-only', 1, 'unlogged', 'n1-envelope-v1', '${VERIFIED_AT}');`,
      },
      {
        id: 'reject_non_aes_gcm_cipher_suite',
        sql: `INSERT INTO n1_pilot_encrypted_envelopes VALUES ('ri.neg.cipher', '${badEnvBase.owner_key_fingerprint}', 'PLAINTEXT', 'HKDF-SHA256', '${badEnvBase.nonce_b64}', '${badEnvBase.auth_tag_b64}', '${badEnvBase.aad_sha256}', '${badEnvBase.ciphertext_b64}', NULL, '${badEnvBase.ciphertext_sha256}', ${badEnvBase.ciphertext_bytes}, 'exploratory-within-person-only', 1, 'logged', 'n1-envelope-v1', '${VERIFIED_AT}');`,
      },
      {
        id: 'reject_invalid_kdf',
        sql: `INSERT INTO n1_pilot_encrypted_envelopes VALUES ('ri.neg.kdf', '${badEnvBase.owner_key_fingerprint}', 'AES-256-GCM', 'PBKDF2', '${badEnvBase.nonce_b64}', '${badEnvBase.auth_tag_b64}', '${badEnvBase.aad_sha256}', '${badEnvBase.ciphertext_b64}', NULL, '${badEnvBase.ciphertext_sha256}', ${badEnvBase.ciphertext_bytes}, 'exploratory-within-person-only', 1, 'logged', 'n1-envelope-v1', '${VERIFIED_AT}');`,
      },
      {
        id: 'reject_invalid_lag_day',
        sql: `INSERT INTO n1_pilot_encrypted_envelopes VALUES ('ri.neg.lag', '${badEnvBase.owner_key_fingerprint}', 'AES-256-GCM', 'HKDF-SHA256', '${badEnvBase.nonce_b64}', '${badEnvBase.auth_tag_b64}', '${badEnvBase.aad_sha256}', '${badEnvBase.ciphertext_b64}', NULL, '${badEnvBase.ciphertext_sha256}', ${badEnvBase.ciphertext_bytes}, 'exploratory-within-person-only', 14, 'logged', 'n1-envelope-v1', '${VERIFIED_AT}');`,
      },
      {
        id: 'reject_invalid_metadata_scope',
        sql: `INSERT INTO n1_pilot_encrypted_envelopes VALUES ('ri.neg.scope', '${badEnvBase.owner_key_fingerprint}', 'AES-256-GCM', 'HKDF-SHA256', '${badEnvBase.nonce_b64}', '${badEnvBase.auth_tag_b64}', '${badEnvBase.aad_sha256}', '${badEnvBase.ciphertext_b64}', NULL, '${badEnvBase.ciphertext_sha256}', ${badEnvBase.ciphertext_bytes}, 'population-ranking', 1, 'logged', 'n1-envelope-v1', '${VERIFIED_AT}');`,
      },
      {
        id: 'reject_missing_payload_and_cid',
        sql: `INSERT INTO n1_pilot_encrypted_envelopes VALUES ('ri.neg.nopayload', '${badEnvBase.owner_key_fingerprint}', 'AES-256-GCM', 'HKDF-SHA256', '${badEnvBase.nonce_b64}', '${badEnvBase.auth_tag_b64}', '${badEnvBase.aad_sha256}', NULL, NULL, '${badEnvBase.ciphertext_sha256}', ${badEnvBase.ciphertext_bytes}, 'exploratory-within-person-only', 1, 'logged', 'n1-envelope-v1', '${VERIFIED_AT}');`,
      },
      {
        id: 'reject_authority_escalation_rd_track_runs',
        sql: `INSERT INTO rd_track_runs VALUES ('ri.neg.auth', 'neg', 'AWAI-5254', 'network-awai/app-itonami-yataverse', 1, 'audit', 'bad', 1, 'count', '${'0'.repeat(64)}', '${VERIFIED_AT}', 1, 1);`,
      },
      {
        id: 'reject_invalid_observation_status_empirical',
        sql: `INSERT INTO rd_empirical_aggregates VALUES ('ri.neg.emp.status', 'ds', 'w', 'raw-personal-row', 'k', 1, 'count', 'src', '${'0'.repeat(64)}', '${VERIFIED_AT}', 1, 1, 0);`,
      },
      {
        id: 'reject_pii_not_excluded_empirical',
        sql: `INSERT INTO rd_empirical_aggregates VALUES ('ri.neg.emp.pii', 'ds', 'w', 'observed-aggregate', 'k', 1, 'count', 'src', '${'0'.repeat(64)}', '${VERIFIED_AT}', 0, 1, 0);`,
      },
      {
        id: 'reject_authority_escalation_empirical',
        sql: `INSERT INTO rd_empirical_aggregates VALUES ('ri.neg.emp.auth', 'ds', 'w', 'observed-aggregate', 'k', 1, 'count', 'src', '${'0'.repeat(64)}', '${VERIFIED_AT}', 1, 1, 1);`,
      },
      {
        id: 'reject_short_digest_ostrom',
        sql: `INSERT INTO rd_ostrom_contract_digests VALUES ('ri.neg.ostrom.len', 'AWAI-5225', 'network-awai/app-yakuwari', 29, 'pr29_post_contract_audit_digest', 'deadbeef', 'scope', 2, 3, 3, '${VERIFIED_AT}', 1, 0);`,
      },
      {
        id: 'reject_authority_escalation_ostrom',
        sql: `INSERT INTO rd_ostrom_contract_digests VALUES ('ri.neg.ostrom.auth', 'AWAI-5225', 'network-awai/app-yakuwari', 29, 'pr29_post_contract_audit_digest', '${'0'.repeat(64)}', 'scope', 2, 3, 3, '${VERIFIED_AT}', 1, 1);`,
      },
    ];

    const sqlConstraints = sqlConstraintCases.map((tc) => {
      const sq = expectSqlFailure('sqlite3', sqliteDb, tc.sql);
      const dk = expectSqlFailure('duckdb', duckdbDb, tc.sql);
      return {
        id: tc.id,
        sqlite3Rejected: sq.rejected,
        duckdbRejected: dk.rejected,
        sqlite3Error: sq.message,
        duckdbError: dk.message,
      };
    });

    const auditRow = queries.q_secret_safe_audit.rows[0] as Record<string, number>;
    const auditClean = auditRow.total_envelopes === 5
      && auditRow.non_aes_gcm_count === 0
      && auditRow.non_hkdf_sha256_count === 0
      && auditRow.unlogged_or_invalid_revisit_count === 0
      && auditRow.missing_ciphertext_sha256_count === 0
      && auditRow.missing_owner_fingerprint_count === 0
      && auditRow.invalid_metadata_scope_count === 0
      && auditRow.missing_aad_sha256_count === 0
      && auditRow.missing_payload_ref_count === 0;

    const totalsRow = queries.q_rd_wave_totals.rows[0] as Record<string, number>;
    const distinctMergedPrs = Number(totalsRow.distinct_merged_prs);
    const allPassed = demo.roundTripVerified
      && auditClean
      && distinctMergedPrs === 20
      && Number(totalsRow.total_metric_rows) === ALL_MERGED_RD_TRACK_RUNS.length
      && queries.q_ostrom_contract_digests.rowCount === OSTROM_CONTRACT_DIGESTS.length
      && Object.values(cryptoAndLeak).every(Boolean)
      && Object.values(queries).every((q) => q.parityMatched)
      && sqlConstraints.every((c) => c.sqlite3Rejected && c.duckdbRejected);

    const seedRunsSha256 = sha256Prefixed(canonicalJsonStringify(ALL_MERGED_RD_TRACK_RUNS));
    const ostromDigestsSha256 = sha256Prefixed(canonicalJsonStringify(OSTROM_CONTRACT_DIGESTS));
    const empiricalAggregatesSha256 = sha256Prefixed(canonicalJsonStringify(EMPIRICAL_AGGREGATE_ROWS));

    const body = {
      schemaVersion: SPIRIT_RD_SCHEMA_V2_VERSION,
      v1SchemaVersion: SPIRIT_RD_SCHEMA_VERSION,
      envelopeSchemaVersion: N1_ENVELOPE_SCHEMA_VERSION,
      bundleSchemaVersion: N1_ENVELOPE_BUNDLE_SCHEMA,
      scope: 'codex:AWAI-5254' as const,
      linearIssue: 'AWAI-5254' as const,
      parentIssue: 'AWAI-5199' as const,
      botItem: 2008 as const,
      verifiedAt: VERIFIED_AT,
      guardrails: SPIRIT_RD_GUARDRAILS,
      v1DdlSha256: SPIRIT_RD_DDL_SHA256,
      ddlSha256: SPIRIT_RD_V2_DDL_SHA256,
      distinctMergedPrs,
      v1SeedRunsCount: MERGED_RD_TRACK_RUNS.length,
      seedRunsCount: ALL_MERGED_RD_TRACK_RUNS.length,
      seedRunsSha256,
      ostromDigestsCount: OSTROM_CONTRACT_DIGESTS.length,
      ostromDigestsSha256,
      empiricalAggregatesCount: EMPIRICAL_AGGREGATE_ROWS.length,
      empiricalAggregatesSha256,
      provenance: PR_PROVENANCE_MANIFEST,
      ephemeralDemo: {
        keyPersisted: false as const,
        ownerKeyFingerprintPrefix: demo.ownerKeyFingerprint.slice(0, 12),
        envelopeCount: demo.envelopes.length,
        lagDays: [...SPIRIT_RD_ALLOWED_LAG_DAYS],
        bundleSchema: N1_ENVELOPE_BUNDLE_SCHEMA,
        roundTripVerified: demo.roundTripVerified,
        zeroPlaintextVerified: true,
      },
      engines: {
        sqlite3Version,
        duckdbVersion,
        scratchBase: 'Extreme SSD scratch (ephemeral, cleaned after run)',
      },
      queries,
      negativeControls: {
        cryptoAndLeak,
        sqlConstraints,
      },
      allPassed,
    };

    // Deterministic receipt hash excludes ephemeral fingerprint prefix and ephemeral ciphertext bytes/digests.
    const deterministicBody = {
      ...body,
      ephemeralDemo: {
        keyPersisted: false as const,
        envelopeCount: demo.envelopes.length,
        lagDays: [...SPIRIT_RD_ALLOWED_LAG_DAYS],
        bundleSchema: N1_ENVELOPE_BUNDLE_SCHEMA,
        roundTripVerified: demo.roundTripVerified,
        zeroPlaintextVerified: true,
      },
      queries: {
        q_rd_track_summary: queries.q_rd_track_summary,
        q_secret_safe_audit: queries.q_secret_safe_audit,
        q_yakuwari_policy_coverage: queries.q_yakuwari_policy_coverage,
        q_ostrom_contract_digests: queries.q_ostrom_contract_digests,
        q_empirical_aggregates_summary: queries.q_empirical_aggregates_summary,
        q_rd_wave_totals: queries.q_rd_wave_totals,
        q_n1_envelope_completeness_schema: {
          parityMatched: queries.q_n1_envelope_completeness.parityMatched,
          rowCount: queries.q_n1_envelope_completeness.rowCount,
        },
      },
    };
    const receiptSha256 = sha256Prefixed(canonicalJsonStringify(deterministicBody));

    const report: DualEngineVerificationV2Report = {
      ...body,
      receiptSha256,
    };
    assertZeroPlaintextLeak(report);
    return report;
  } finally {
    masterKeyBytes.fill(0);
    wrongKeyBytes.fill(0);
    rmSync(runDir, { recursive: true, force: true });
  }
}

export function renderReceiptV2Markdown(report: DualEngineVerificationV2Report): string {
  const trackRows = (report.queries.q_rd_track_summary.rows as Array<Record<string, unknown>>)
    .map((r) => `| \`${r.track_id}\` | \`${r.linear_issue}\` | \`${r.repo}#${r.pr_number}\` | \`${r.epistemic_class}\` | ${r.metric_count} | ${r.measured_metric_count} |`)
    .join('\n');

  const ostromRows = (report.queries.q_ostrom_contract_digests.rows as Array<Record<string, unknown>>)
    .map((r) => `| \`${r.repo}#${r.pr_number}\` | \`${r.digest_role}\` | \`${r.digest_sha256}\` | ${r.ostrom_evidenced_count}/${r.ostrom_partial_count}/${r.ostrom_missing_count} |`)
    .join('\n');

  const aggRows = (report.queries.q_empirical_aggregates_summary.rows as Array<Record<string, unknown>>)
    .map((r) => `| \`${r.dataset_id}\` | \`${r.window_label}\` | \`${r.observation_status}\` | ${r.metric_count} | ${r.non_null_metric_count} | ${r.null_unmeasured_count} |`)
    .join('\n');

  const negRows = report.negativeControls.sqlConstraints
    .map((c) => `| \`${c.id}\` | ${c.sqlite3Rejected ? 'REJECT' : 'FAIL'} | ${c.duckdbRejected ? 'REJECT' : 'FAIL'} |`)
    .join('\n');

  const cryptoChecksPassed = Object.values(report.negativeControls.cryptoAndLeak).filter(Boolean).length;
  const cryptoChecksTotal = Object.keys(report.negativeControls.cryptoAndLeak).length;
  const sqlChecksPassed = report.negativeControls.sqlConstraints.filter((c) => c.sqlite3Rejected && c.duckdbRejected).length;
  const sqlChecksTotal = report.negativeControls.sqlConstraints.length;
  const queryCount = Object.keys(report.queries).length;
  const queryParityLines = Object.entries(report.queries)
    .map(([k, v]) => `- \`${k}\`: ${v.rowCount} 行 / 一致=\`${v.parityMatched}\``)
    .join('\n');

  return `# 検証レシート v2: Yataverse Ontology SQL 全20 PR 同期・Ostrom 64-hex・実測集計 (\`AWAI-5254\`)

- **Linear**: \`AWAI-5254\` (parent \`AWAI-5199\`, Kotoba Labs) / Bot Item \`2008\` / Handan Scope \`codex:AWAI-5254\`
- **検証日時**: \`${report.verifiedAt}\`
- **スキーマ版**: \`${report.schemaVersion}\` (v1 互換: \`${report.v1SchemaVersion}\`) / エンベロープ版: \`${report.envelopeSchemaVersion}\`
- **v1 DDL SHA-256 (不変維持)**: \`${report.v1DdlSha256}\`
- **v2 DDL SHA-256 (追記テーブル込)**: \`${report.ddlSha256}\`
- **Seed 集計データ**: **${report.distinctMergedPrs} PR / ${report.seedRunsCount} 行** (v1 ${report.v1SeedRunsCount} 行を先頭完全保持) / \`${report.seedRunsSha256}\`
- **Ostrom 64-hex 監査ダイジェスト**: **${report.ostromDigestsCount} 行** / \`${report.ostromDigestsSha256}\`
- **実測・提案・未測定集計**: **${report.empiricalAggregatesCount} 行** / \`${report.empiricalAggregatesSha256}\`
- **決定論的レシート SHA-256**: \`${report.receiptSha256}\`
- **総合判定**: \`${report.allPassed ? 'PASS' : 'FAIL'}\`

## 秘密安全・G2/G3/G8/G10・ADR-0093 ガードレール

- \`proposal_only: 1\` / \`grants_authority: false\` / \`data_equals_authority: 0\` / \`pii_excluded: 1\` / \`r2Used: false\`
- 個人情報・Issue 本文・URL・生トランスクリプト・個人ランキング・秘密鍵 **0 件**
- v1 レシート (\`docs/evidence/spirit-rd-secret-safe-sql-20270102.{json,md}\`) は未変更のまま保持

## マージ済 R&D 20 PR サマリー (\`q_rd_track_summary\`)

| Track | Issue | PR | Epistemic Class | Metrics | Measured |
| --- | --- | --- | --- | ---: | ---: |
${trackRows}

## Ostrom 完全 64-hex 監査ダイジェスト (\`q_ostrom_contract_digests\`)

| PR | Role | SHA-256 | Evidenced/Partial/Missing |
| --- | --- | --- | --- |
${ostromRows}

## 集計専用スナップショット (\`q_empirical_aggregates_summary\`)

| Dataset | Window | Status | Metrics | Non-Null | Null (Unmeasured) |
| --- | --- | --- | ---: | ---: | ---: |
${aggRows}

## SQLite × DuckDB ${queryCount} クエリ一致検証

- **SQLite**: \`${report.engines.sqlite3Version}\`
- **DuckDB**: \`${report.engines.duckdbVersion}\`
${queryParityLines}

## 暗号・漏洩・SQL 制約の負の対照試験

- 暗号・漏洩バリデータ負の対照: **${cryptoChecksPassed}/${cryptoChecksTotal} PASS**
- SQL CHECK 制約 (SQLite × DuckDB): **${sqlChecksPassed}/${sqlChecksTotal} REJECT**

| SQL CHECK 制約 | SQLite | DuckDB |
| --- | --- | --- |
${negRows}

- JSON レシート: [spirit-rd-secret-safe-sql-v2-20270102.json](./spirit-rd-secret-safe-sql-v2-20270102.json)
`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
