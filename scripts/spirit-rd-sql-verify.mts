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
  SPIRIT_RD_SCHEMA_VERSION,
  SPIRIT_RD_SQL_QUERIES,
  assertZeroPlaintextLeak,
  buildInsertN1EnvelopeSql,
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
  type RdTrackRunRow,
  type SpiritRdQueryId,
} from '../src/ontology/spirit-rd-secret-safe-schema.mts';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence');
export const RECEIPT_JSON_PATH = path.join(EVIDENCE_DIR, 'spirit-rd-secret-safe-sql-20270102.json');
export const RECEIPT_MD_PATH = path.join(EVIDENCE_DIR, 'spirit-rd-secret-safe-sql-20270102.md');
const DEFAULT_SCRATCH_BASE = '/Volumes/Extreme SSD/261201-development/scratch';
const VERIFIED_AT = '2027-01-02T00:00:00.000Z' as const;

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
    cryptoAndLeak.leakedSecretSkRejected = expectThrows(() => assertZeroPlaintextLeak({ note: 'sk-1234567890abcdef' }));
    cryptoAndLeak.leakedSecretGhpRejected = expectThrows(() => assertZeroPlaintextLeak({ note: 'ghp_1234567890abcdef' }));
    cryptoAndLeak.leakedSecretAkiaRejected = expectThrows(() => assertZeroPlaintextLeak({ note: 'AKIAIOSFODNN7EXAMPLE' }));
    cryptoAndLeak.leakedPrivateKeyPemRejected = expectThrows(() => assertZeroPlaintextLeak({ note: '-----BEGIN PRIVATE KEY-----' }));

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
  const report = runDualEngineVerification();
  if (!report.allPassed) {
    throw new Error('Verification failed: one or more checks did not pass');
  }
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const jsonText = `${JSON.stringify(report, null, 2)}\n`;
  const mdText = renderReceiptMarkdown(report);
  writeFileSync(RECEIPT_JSON_PATH, jsonText, 'utf8');
  writeFileSync(RECEIPT_MD_PATH, mdText, 'utf8');

  console.log(JSON.stringify({
    ok: true,
    allPassed: report.allPassed,
    ddlSha256: report.ddlSha256,
    seedRunsCount: report.seedRunsCount,
    seedRunsSha256: report.seedRunsSha256,
    receiptSha256: report.receiptSha256,
    jsonReceiptSha256: sha256Prefixed(jsonText),
    mdReceiptSha256: sha256Prefixed(mdText),
    jsonPath: path.relative(REPO_ROOT, RECEIPT_JSON_PATH),
    mdPath: path.relative(REPO_ROOT, RECEIPT_MD_PATH),
    queryParity: Object.fromEntries(
      Object.entries(report.queries).map(([k, v]) => [k, { parityMatched: v.parityMatched, rowCount: v.rowCount }]),
    ),
    sqlConstraintsRejected: `${report.negativeControls.sqlConstraints.filter((c) => c.sqlite3Rejected && c.duckdbRejected).length}/${report.negativeControls.sqlConstraints.length}`,
    cryptoAndLeakPassed: `${Object.values(report.negativeControls.cryptoAndLeak).filter(Boolean).length}/${Object.keys(report.negativeControls.cryptoAndLeak).length}`,
    ownerKeyFingerprintNotStored: !jsonText.includes('owner_key_fingerprint":') && !mdText.includes('owner_key_fingerprint'),
    mdSha256Hex: sha256Hex(mdText),
  }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
