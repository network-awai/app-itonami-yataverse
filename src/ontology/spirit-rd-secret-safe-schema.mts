// Spirit & Wakuwaku R&D Secret-Safe Ontology SQL Schema (codex:AWAI-5199 / parent AWAI-5196 / item:1852).
//
// Strictly additive, zero external dependencies (Node 24 built-in `node:crypto` only).
// Dual-engine SQL compatibility: SQLite 3.x and DuckDB 1.x (standard DDL + CHECK constraints).
//
// Guardrails:
// - proposalOnly: true, grantsAuthority: false, dataEqualsAuthority: false, r2Used: false
// - ADR-0093 / G2 / G3 / G8 / G10: zero secrets, zero private keys, zero PII, zero raw personal
//   data in repository or SQL tables.
// - Table 1 (`rd_track_runs`): public/synthetic R&D benchmark aggregate metadata ONLY.
// - Table 2 (`n1_pilot_encrypted_envelopes`): client-side AES-256-GCM + HKDF-SHA256 E2EE
//   envelope metadata and opaque ciphertext (or external Backblaze B2 CID). ZERO plaintext columns.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';

// ── Constants & Fail-Closed Guardrails ───────────────────────────────────────

export const SPIRIT_RD_SCHEMA_VERSION = 'awai.spirit-rd.secret-safe-sql.v1' as const;
export const N1_ENVELOPE_SCHEMA_VERSION = 'n1-envelope-v1' as const;
export const N1_ENVELOPE_BUNDLE_SCHEMA = 'awai.spirit.n1-envelope-bundle.v1' as const;
export const SPIRIT_RD_ONTOLOGY_ID = 'spirit-rd-secret-safe' as const;
export const SPIRIT_RD_CIPHER_SUITE = 'AES-256-GCM' as const;
export const SPIRIT_RD_KDF = 'HKDF-SHA256' as const;
export const N1_ENVELOPE_HKDF_SALT_PREFIX = 'awai-spirit-n1-hkdf-salt-v1:' as const;
export const N1_ENVELOPE_HKDF_INFO_PREFIX = 'awai-spirit-n1-aes-256-gcm-v1|' as const;
export const N1_KEY_FP_HKDF_SALT = 'awai-spirit-n1-key-fp-salt-v1' as const;
export const N1_KEY_FP_HKDF_INFO = 'awai-spirit-n1-key-fingerprint-v1' as const;
export const SPIRIT_RD_METADATA_SCOPE = 'exploratory-within-person-only' as const;
export const SPIRIT_RD_ALLOWED_LAG_DAYS = Object.freeze([0, 1, 7, 30, 90] as const);
export const SPIRIT_RD_ALLOWED_REVISIT_STATUSES = Object.freeze(['logged', 'controlled-zero'] as const);
export const SPIRIT_RD_EPISTEMIC_CLASSES = Object.freeze([
  'synthetic-benchmark',
  'external-concept-adaptation',
  'reverification',
  'audit',
  'design-only',
] as const);

export const SPIRIT_RD_GUARDRAILS = Object.freeze({
  schemaVersion: SPIRIT_RD_SCHEMA_VERSION,
  proposalOnly: true as const,
  grantsAuthority: false as const,
  dataEqualsAuthority: false as const,
  piiExcluded: true as const,
  secretsExcluded: true as const,
  plaintextColumnsCount: 0 as const,
  r2Used: false as const,
  b2CidSupported: true as const,
  port8788Mutated: false as const,
  metadataScope: SPIRIT_RD_METADATA_SCOPE,
  cipherSuite: SPIRIT_RD_CIPHER_SUITE,
  kdf: SPIRIT_RD_KDF,
});

export const SPIRIT_RD_TABLE_NAMES = Object.freeze([
  'rd_track_runs',
  'n1_pilot_encrypted_envelopes',
] as const);

// Exact forbidden plaintext / sensitive keys (compared after lowercasing + stripping `_`/`-`).
export const SPIRIT_RD_FORBIDDEN_KEYS = Object.freeze([
  'responseWord',
  'stimulusWord',
  'rawText',
  'transcript',
  'latencyMs',
  'valence',
  'arousal',
  'diagnosis',
  'complex',
  'populationRank',
  'percentile',
  'privateKey',
  'apiKey',
  'secret',
  'secretKey',
  'signingKey',
  'masterKey',
  'masterKeyBytes',
  'encryptionKey',
  'accessKey',
  'token',
  'accessToken',
  'refreshToken',
  'authToken',
  'apiToken',
  'saToken',
  'idToken',
  'password',
  'passphrase',
  'authorization',
  'bearer',
  'plaintext',
  'decryptedPayload',
  'rawPayload',
  'email',
  'phone',
  'phoneNumber',
  'fullName',
  'patientName',
  'myNumber',
  'ssn',
  'creditCard',
  'bankAccount',
  'homeAddress',
  'streetAddress',
  'birthDate',
  'dateOfBirth',
  'personalData',
  'pii',
  'jungianComplex',
  'clinicalDiagnosis',
] as const);

const FORBIDDEN_NORMALIZED_KEY_SET = new Set<string>(
  SPIRIT_RD_FORBIDDEN_KEYS.map((k) => normalizeKeyName(k)),
);

const FORBIDDEN_SECRET_PATTERNS: readonly Readonly<{ id: string; regex: RegExp }>[] = Object.freeze([
  { id: 'openai-style-sk', regex: /\bsk-[A-Za-z0-9_-]{10,}/ },
  { id: 'github-classic-token', regex: /\bgh[pousr]_[A-Za-z0-9]{10,}/ },
  { id: 'github-pat', regex: /\bgithub_pat_[A-Za-z0-9_]{16,}/ },
  { id: 'aws-access-key', regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'slack-token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}/ },
  { id: 'pem-private-key', regex: /-----BEGIN (?:[A-Z0-9 ]* )?PRIVATE KEY-----/ },
  { id: 'bearer-auth-header', regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/i },
  { id: 'jwt-like-token', regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
]);

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const ISO_UTC_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const SAFE_RID_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

// ── Types ────────────────────────────────────────────────────────────────────

export type SpiritRdEpistemicClass = (typeof SPIRIT_RD_EPISTEMIC_CLASSES)[number];
export type SpiritRdLagDay = (typeof SPIRIT_RD_ALLOWED_LAG_DAYS)[number];
export type SpiritRdRevisitLogStatus = (typeof SPIRIT_RD_ALLOWED_REVISIT_STATUSES)[number];
export type SpiritRdTableName = (typeof SPIRIT_RD_TABLE_NAMES)[number];

export interface RdTrackRunRow {
  run_rid: string;
  track_id: string;
  linear_issue: string;
  repo: string;
  pr_number: number;
  epistemic_class: SpiritRdEpistemicClass;
  metric_key: string;
  metric_value: number | null;
  metric_unit: string;
  receipt_sha256: string;
  recorded_at: string;
  proposal_only: 1;
  data_equals_authority: 0;
}

export interface N1PilotEncryptedEnvelope {
  envelope_rid: string;
  owner_key_fingerprint: string;
  cipher_suite: typeof SPIRIT_RD_CIPHER_SUITE;
  kdf: typeof SPIRIT_RD_KDF;
  nonce_b64: string;
  auth_tag_b64: string;
  aad_sha256: string;
  ciphertext_b64: string | null;
  ciphertext_b2_cid: string | null;
  ciphertext_sha256: string;
  ciphertext_bytes: number;
  metadata_scope: typeof SPIRIT_RD_METADATA_SCOPE;
  lag_day: SpiritRdLagDay;
  revisit_log_status: SpiritRdRevisitLogStatus;
  schema_version: string;
  created_at: string;
}

export interface SealN1EnvelopeInput {
  payload: unknown;
  masterKeyBytes: Uint8Array;
  ownerKeyFingerprint?: string;
  lagDay: SpiritRdLagDay;
  revisitLogStatus: SpiritRdRevisitLogStatus;
  createdAt: string;
  envelopeRid: string;
  schemaVersion?: typeof N1_ENVELOPE_SCHEMA_VERSION;
  metadataScope?: typeof SPIRIT_RD_METADATA_SCOPE;
  ciphertextB2Cid?: string | null;
}

export interface N1EnvelopeBundle {
  bundle_schema: typeof N1_ENVELOPE_BUNDLE_SCHEMA;
  proposal_only: true;
  grants_authority: false;
  data_equals_authority: false;
  zero_plaintext_verified: true;
  envelopes: N1PilotEncryptedEnvelope[];
}

export interface OpenN1EnvelopeInput {
  envelope: N1PilotEncryptedEnvelope;
  masterKeyBytes: Uint8Array;
}

// ── Deterministic JSON & Digest Helpers ──────────────────────────────────────

function normalizeKeyName(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, '');
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => canonicalizeValue(item));
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    if (record[key] !== undefined) {
      sorted[key] = canonicalizeValue(record[key]);
    }
  }
  return sorted;
}

export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

export function sha256Prefixed(input: string | Uint8Array): string {
  return `sha256:${sha256Hex(input)}`;
}

// ── SQL DDL (SQLite 3.x + DuckDB 1.x Compatible) ─────────────────────────────

export const SPIRIT_RD_DDL_STATEMENTS: Readonly<Record<SpiritRdTableName, string>> = Object.freeze({
  rd_track_runs: `CREATE TABLE rd_track_runs (
  run_rid TEXT PRIMARY KEY NOT NULL,
  track_id TEXT NOT NULL CHECK (length(track_id) > 0),
  linear_issue TEXT NOT NULL CHECK (length(linear_issue) > 0),
  repo TEXT NOT NULL CHECK (length(repo) > 0),
  pr_number INTEGER NOT NULL CHECK (pr_number > 0),
  epistemic_class TEXT NOT NULL CHECK (epistemic_class IN ('synthetic-benchmark', 'external-concept-adaptation', 'reverification', 'audit', 'design-only')),
  metric_key TEXT NOT NULL CHECK (length(metric_key) > 0),
  metric_value DOUBLE PRECISION,
  metric_unit TEXT NOT NULL CHECK (length(metric_unit) > 0),
  receipt_sha256 TEXT NOT NULL CHECK (length(receipt_sha256) = 64),
  recorded_at TEXT NOT NULL CHECK (length(recorded_at) > 0),
  proposal_only INTEGER NOT NULL CHECK (proposal_only = 1),
  data_equals_authority INTEGER NOT NULL CHECK (data_equals_authority = 0)
);`,

  n1_pilot_encrypted_envelopes: `CREATE TABLE n1_pilot_encrypted_envelopes (
  envelope_rid TEXT PRIMARY KEY NOT NULL,
  owner_key_fingerprint TEXT NOT NULL CHECK (length(owner_key_fingerprint) = 64),
  cipher_suite TEXT NOT NULL CHECK (cipher_suite = 'AES-256-GCM'),
  kdf TEXT NOT NULL CHECK (kdf = 'HKDF-SHA256'),
  nonce_b64 TEXT NOT NULL CHECK (length(nonce_b64) > 0),
  auth_tag_b64 TEXT NOT NULL CHECK (length(auth_tag_b64) > 0),
  aad_sha256 TEXT NOT NULL CHECK (length(aad_sha256) = 64),
  ciphertext_b64 TEXT,
  ciphertext_b2_cid TEXT,
  ciphertext_sha256 TEXT NOT NULL CHECK (length(ciphertext_sha256) = 64),
  ciphertext_bytes INTEGER NOT NULL CHECK (ciphertext_bytes > 0),
  metadata_scope TEXT NOT NULL CHECK (metadata_scope = 'exploratory-within-person-only'),
  lag_day INTEGER NOT NULL CHECK (lag_day IN (0, 1, 7, 30, 90)),
  revisit_log_status TEXT NOT NULL CHECK (revisit_log_status IN ('logged', 'controlled-zero')),
  schema_version TEXT NOT NULL CHECK (schema_version = 'n1-envelope-v1'),
  created_at TEXT NOT NULL CHECK (length(created_at) > 0),
  CHECK (ciphertext_b64 IS NOT NULL OR ciphertext_b2_cid IS NOT NULL)
);`,
});

export const SPIRIT_RD_FULL_DDL = SPIRIT_RD_TABLE_NAMES
  .map((name) => SPIRIT_RD_DDL_STATEMENTS[name])
  .join('\n\n');

export const SPIRIT_RD_DDL_SHA256 = sha256Prefixed(SPIRIT_RD_FULL_DDL);

// ── 4 Saved Read-Only Ontology SQL Queries (SQLite + DuckDB Parity) ──────────

export const SPIRIT_RD_SQL_QUERIES = Object.freeze({
  q_rd_track_summary: `SELECT
  track_id,
  linear_issue,
  repo,
  pr_number,
  epistemic_class,
  COUNT(*) AS metric_count,
  CAST(SUM(CASE WHEN metric_value IS NOT NULL THEN 1 ELSE 0 END) AS BIGINT) AS measured_metric_count,
  MIN(recorded_at) AS recorded_at,
  MIN(proposal_only) AS proposal_only,
  MAX(data_equals_authority) AS data_equals_authority
FROM rd_track_runs
GROUP BY track_id, linear_issue, repo, pr_number, epistemic_class
ORDER BY track_id ASC, linear_issue ASC, pr_number ASC;`,

  q_n1_envelope_completeness: `SELECT
  lag_day,
  revisit_log_status,
  metadata_scope,
  COUNT(*) AS envelope_count,
  COUNT(DISTINCT owner_key_fingerprint) AS distinct_owner_fingerprints,
  CAST(SUM(ciphertext_bytes) AS BIGINT) AS total_ciphertext_bytes,
  CAST(SUM(CASE WHEN ciphertext_b64 IS NOT NULL THEN 1 ELSE 0 END) AS BIGINT) AS inline_ciphertext_count,
  CAST(SUM(CASE WHEN ciphertext_b2_cid IS NOT NULL THEN 1 ELSE 0 END) AS BIGINT) AS b2_cid_count
FROM n1_pilot_encrypted_envelopes
GROUP BY lag_day, revisit_log_status, metadata_scope
ORDER BY lag_day ASC, revisit_log_status ASC;`,

  q_secret_safe_audit: `SELECT
  COUNT(*) AS total_envelopes,
  CAST(SUM(CASE WHEN cipher_suite <> 'AES-256-GCM' THEN 1 ELSE 0 END) AS BIGINT) AS non_aes_gcm_count,
  CAST(SUM(CASE WHEN kdf <> 'HKDF-SHA256' THEN 1 ELSE 0 END) AS BIGINT) AS non_hkdf_sha256_count,
  CAST(SUM(CASE WHEN revisit_log_status = 'unlogged' OR revisit_log_status NOT IN ('logged', 'controlled-zero') THEN 1 ELSE 0 END) AS BIGINT) AS unlogged_or_invalid_revisit_count,
  CAST(SUM(CASE WHEN ciphertext_sha256 IS NULL OR length(ciphertext_sha256) <> 64 THEN 1 ELSE 0 END) AS BIGINT) AS missing_ciphertext_sha256_count,
  CAST(SUM(CASE WHEN owner_key_fingerprint IS NULL OR length(owner_key_fingerprint) <> 64 THEN 1 ELSE 0 END) AS BIGINT) AS missing_owner_fingerprint_count,
  CAST(SUM(CASE WHEN metadata_scope <> 'exploratory-within-person-only' THEN 1 ELSE 0 END) AS BIGINT) AS invalid_metadata_scope_count,
  CAST(SUM(CASE WHEN aad_sha256 IS NULL OR length(aad_sha256) <> 64 THEN 1 ELSE 0 END) AS BIGINT) AS missing_aad_sha256_count,
  CAST(SUM(CASE WHEN ciphertext_b64 IS NULL AND ciphertext_b2_cid IS NULL THEN 1 ELSE 0 END) AS BIGINT) AS missing_payload_ref_count
FROM n1_pilot_encrypted_envelopes;`,

  q_yakuwari_policy_coverage: `SELECT
  run_rid,
  linear_issue,
  repo,
  pr_number,
  epistemic_class,
  metric_key,
  metric_value,
  metric_unit,
  receipt_sha256,
  recorded_at
FROM rd_track_runs
WHERE repo = 'network-awai/app-yakuwari'
  AND metric_key IN (
    'roles_policy_bound_count',
    'roles_policy_target_count',
    'roles_policy_coverage_ratio',
    'gap_missing_policy_ref_growth_support',
    'gap_missing_policy_ref_creative_steward',
    'gap_missing_edn_moyoshi_decay_window',
    'gap_missing_edn_coordination_overhead',
    'preserved_autonomous_publish_exceptions'
  )
ORDER BY pr_number ASC, metric_key ASC;`,
});

export type SpiritRdQueryId = keyof typeof SPIRIT_RD_SQL_QUERIES;

export const SPIRIT_RD_QUERY_IDS: readonly SpiritRdQueryId[] = Object.freeze(
  Object.keys(SPIRIT_RD_SQL_QUERIES) as SpiritRdQueryId[],
);

// ── Fail-Closed Leak Validator ───────────────────────────────────────────────

export class SecretSafeValidationError extends Error {
  readonly code: string;
  readonly path: string;

  constructor(code: string, path: string, message: string) {
    super(`${code} at ${path}: ${message}`);
    this.name = 'SecretSafeValidationError';
    this.code = code;
    this.path = path;
  }
}

const FORBIDDEN_SERIALIZED_KEY_REGEX = /(?:"|'|[{,]\s*)(?:response_?word|stimulus_?word|raw_?text|transcript|latency_?ms|valence|arousal|diagnosis|complex|population_?rank|percentile|private_?key|api_?key|secret|secret_?key|signing_?key|master_?key|encryption_?key|access_?key|token|access_?token|refresh_?token|auth_?token|api_?token|sa_?token|id_?token|password|passphrase|authorization|bearer|plaintext|decrypted_?payload|raw_?payload|email|phone|phone_?number|full_?name|patient_?name|my_?number|ssn|credit_?card|bank_?account|home_?address|street_?address|birth_?date|date_?of_?birth|personal_?data|pii|jungian_?complex|clinical_?diagnosis)(?:"|')?\s*[:=]/i;

function scanStringForSecrets(value: string, currentPath: string): void {
  for (const pattern of FORBIDDEN_SECRET_PATTERNS) {
    if (pattern.regex.test(value)) {
      throw new SecretSafeValidationError(
        'forbidden-secret-pattern',
        currentPath,
        `detected unencrypted secret pattern (${pattern.id})`,
      );
    }
  }
  if (FORBIDDEN_SERIALIZED_KEY_REGEX.test(value)) {
    throw new SecretSafeValidationError(
      'forbidden-plaintext-key',
      currentPath,
      'detected forbidden plaintext or sensitive key inside string payload',
    );
  }
}

/**
 * Fail-closed validator refusing any object or string that exposes forbidden plaintext
 * N-of-1/PII/clinical/ranking keys or unencrypted secret patterns (ADR-0093, G2/G3/G8/G10).
 */
export function assertZeroPlaintextLeak(record: unknown, pathPrefix = '$'): void {
  const seen = new WeakSet<object>();

  const visit = (node: unknown, currentPath: string, depth: number): void => {
    if (depth > 20) {
      throw new SecretSafeValidationError('max-depth-exceeded', currentPath, 'nesting depth exceeds 20');
    }
    if (typeof node === 'string') {
      scanStringForSecrets(node, currentPath);
      return;
    }
    if (node === null || node === undefined || typeof node !== 'object') return;
    if (node instanceof Uint8Array) {
      throw new SecretSafeValidationError(
        'raw-bytes-forbidden',
        currentPath,
        'raw binary/key byte buffers are forbidden in secret-safe metadata records',
      );
    }
    if (seen.has(node)) {
      throw new SecretSafeValidationError('circular-reference', currentPath, 'circular object reference rejected');
    }
    seen.add(node);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        visit(node[i], `${currentPath}[${i}]`, depth + 1);
      }
      return;
    }

    const obj = node as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      const nextPath = `${currentPath}.${key}`;
      const normalized = normalizeKeyName(key);
      if (FORBIDDEN_NORMALIZED_KEY_SET.has(normalized)) {
        throw new SecretSafeValidationError(
          'forbidden-plaintext-key',
          nextPath,
          `forbidden plaintext or sensitive key "${key}" rejected`,
        );
      }
      visit(obj[key], nextPath, depth + 1);
    }
  };

  visit(record, pathPrefix, 0);
}

// ── Canonical AAD & HKDF-SHA256 Key Derivation ───────────────────────────────

export function buildCanonicalEnvelopeAad(fields: {
  envelope_rid: string;
  lag_day: number;
  revisit_log_status: string;
  metadata_scope: string;
  schema_version: string;
}): string {
  return [
    fields.envelope_rid,
    String(fields.lag_day),
    fields.revisit_log_status,
    fields.metadata_scope,
    fields.schema_version,
  ].join('|');
}

function assertMasterKeyBytes(masterKeyBytes: unknown): Uint8Array {
  if (!(masterKeyBytes instanceof Uint8Array) || masterKeyBytes.byteLength < 32) {
    throw new SecretSafeValidationError(
      'invalid-master-key',
      '$.masterKeyBytes',
      'masterKeyBytes must be a Uint8Array with at least 32 bytes',
    );
  }
  return masterKeyBytes;
}

export function deriveOwnerKeyFingerprint(masterKeyBytes: Uint8Array): string {
  const masterKey = assertMasterKeyBytes(masterKeyBytes);
  const derived = Buffer.from(
    hkdfSync(
      'sha256',
      masterKey,
      Buffer.from(N1_KEY_FP_HKDF_SALT, 'utf8'),
      Buffer.from(N1_KEY_FP_HKDF_INFO, 'utf8'),
      32,
    ),
  );
  try {
    return sha256Hex(derived);
  } finally {
    derived.fill(0);
  }
}

function deriveEnvelopeKey(
  masterKeyBytes: Uint8Array,
  fields: {
    envelope_rid: string;
    metadata_scope: string;
    schema_version: string;
  },
): Buffer {
  const salt = Buffer.from(`${N1_ENVELOPE_HKDF_SALT_PREFIX}${fields.envelope_rid}`, 'utf8');
  const info = Buffer.from(`${N1_ENVELOPE_HKDF_INFO_PREFIX}${fields.metadata_scope}|${fields.schema_version}`, 'utf8');
  return Buffer.from(hkdfSync('sha256', masterKeyBytes, salt, info, 32));
}

function assertStrictEnvelopeHeader(fields: {
  envelope_rid: unknown;
  owner_key_fingerprint: unknown;
  cipher_suite: unknown;
  kdf: unknown;
  metadata_scope: unknown;
  lag_day: unknown;
  revisit_log_status: unknown;
  schema_version: unknown;
  created_at: unknown;
}): void {
  if (typeof fields.envelope_rid !== 'string' || !SAFE_RID_REGEX.test(fields.envelope_rid)) {
    throw new SecretSafeValidationError('invalid-envelope-rid', '$.envelope_rid', 'must match safe RID pattern');
  }
  if (typeof fields.owner_key_fingerprint !== 'string' || !SHA256_HEX_REGEX.test(fields.owner_key_fingerprint)) {
    throw new SecretSafeValidationError('invalid-owner-key-fingerprint', '$.owner_key_fingerprint', 'must be 64 lowercase hex chars');
  }
  if (fields.cipher_suite !== SPIRIT_RD_CIPHER_SUITE) {
    throw new SecretSafeValidationError('invalid-cipher-suite', '$.cipher_suite', `must be ${SPIRIT_RD_CIPHER_SUITE}`);
  }
  if (fields.kdf !== SPIRIT_RD_KDF) {
    throw new SecretSafeValidationError('invalid-kdf', '$.kdf', `must be ${SPIRIT_RD_KDF}`);
  }
  if (fields.metadata_scope !== SPIRIT_RD_METADATA_SCOPE) {
    throw new SecretSafeValidationError('invalid-metadata-scope', '$.metadata_scope', `must be ${SPIRIT_RD_METADATA_SCOPE}`);
  }
  if (
    typeof fields.lag_day !== 'number'
    || !Number.isInteger(fields.lag_day)
    || !(SPIRIT_RD_ALLOWED_LAG_DAYS as readonly number[]).includes(fields.lag_day)
  ) {
    throw new SecretSafeValidationError('invalid-lag-day', '$.lag_day', 'must be one of 0, 1, 7, 30, 90');
  }
  if (
    typeof fields.revisit_log_status !== 'string'
    || !(SPIRIT_RD_ALLOWED_REVISIT_STATUSES as readonly string[]).includes(fields.revisit_log_status)
  ) {
    throw new SecretSafeValidationError(
      'invalid-revisit-log-status',
      '$.revisit_log_status',
      'must be logged or controlled-zero (unlogged is refused fail-closed)',
    );
  }
  if (fields.schema_version !== N1_ENVELOPE_SCHEMA_VERSION) {
    throw new SecretSafeValidationError(
      'invalid-schema-version',
      '$.schema_version',
      `must be ${N1_ENVELOPE_SCHEMA_VERSION}`,
    );
  }
  if (typeof fields.created_at !== 'string' || !ISO_UTC_REGEX.test(fields.created_at)) {
    throw new SecretSafeValidationError('invalid-created-at', '$.created_at', 'must be an ISO-8601 UTC timestamp');
  }
}

function decodeStrictBase64(b64: string, path: string): Buffer {
  if (typeof b64 !== 'string' || b64.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) {
    throw new SecretSafeValidationError('invalid-base64', path, 'malformed base64 encoding');
  }
  const buf = Buffer.from(b64, 'base64');
  if (buf.toString('base64') !== b64) {
    throw new SecretSafeValidationError('invalid-base64', path, 'non-canonical base64 encoding');
  }
  return buf;
}

// ── Client-Side E2EE Seal & Open ─────────────────────────────────────────────

/**
 * Encrypts a JSON-serializable N-of-1 payload client-side using AES-256-GCM + HKDF-SHA256
 * with canonical AAD binding (`envelope_rid|lag_day|revisit_log_status|metadata_scope|schema_version`).
 * Never embeds the raw master key and validates `assertZeroPlaintextLeak(envelope)` before returning.
 */
export function sealN1Envelope(input: SealN1EnvelopeInput): N1PilotEncryptedEnvelope {
  const masterKey = assertMasterKeyBytes(input.masterKeyBytes);
  const schemaVersion = input.schemaVersion ?? N1_ENVELOPE_SCHEMA_VERSION;
  const metadataScope = input.metadataScope ?? SPIRIT_RD_METADATA_SCOPE;
  const ownerKeyFingerprint = input.ownerKeyFingerprint ?? deriveOwnerKeyFingerprint(masterKey);

  assertStrictEnvelopeHeader({
    envelope_rid: input.envelopeRid,
    owner_key_fingerprint: ownerKeyFingerprint,
    cipher_suite: SPIRIT_RD_CIPHER_SUITE,
    kdf: SPIRIT_RD_KDF,
    metadata_scope: metadataScope,
    lag_day: input.lagDay,
    revisit_log_status: input.revisitLogStatus,
    schema_version: schemaVersion,
    created_at: input.createdAt,
  });

  // Refuse accidental embedding of the raw master key hex as owner_key_fingerprint.
  const rawKeyHex = Buffer.from(masterKey).toString('hex').toLowerCase();
  if (ownerKeyFingerprint === rawKeyHex || rawKeyHex.includes(ownerKeyFingerprint)) {
    throw new SecretSafeValidationError(
      'raw-key-as-fingerprint',
      '$.ownerKeyFingerprint',
      'ownerKeyFingerprint must be a SHA-256 fingerprint, never raw key material',
    );
  }

  const plaintextJson = JSON.stringify(canonicalizeValue(input.payload));
  if (plaintextJson === undefined) {
    throw new SecretSafeValidationError('invalid-payload', '$.payload', 'payload must be JSON-serializable');
  }
  const plaintextBytes = Buffer.from(plaintextJson, 'utf8');

  const aadString = buildCanonicalEnvelopeAad({
    envelope_rid: input.envelopeRid,
    lag_day: input.lagDay,
    revisit_log_status: input.revisitLogStatus,
    metadata_scope: metadataScope,
    schema_version: schemaVersion,
  });
  const aadBytes = Buffer.from(aadString, 'utf8');
  const aadSha256 = sha256Hex(aadBytes);
  const nonce = randomBytes(12);
  const derivedKey = deriveEnvelopeKey(masterKey, {
    envelope_rid: input.envelopeRid,
    metadata_scope: metadataScope,
    schema_version: schemaVersion,
  });

  let ciphertext: Buffer;
  let authTag: Buffer;
  try {
    const cipher = createCipheriv('aes-256-gcm', derivedKey, nonce);
    cipher.setAAD(aadBytes);
    ciphertext = Buffer.concat([cipher.update(plaintextBytes), cipher.final()]);
    authTag = cipher.getAuthTag();
  } finally {
    derivedKey.fill(0);
  }

  const envelope: N1PilotEncryptedEnvelope = {
    envelope_rid: input.envelopeRid,
    owner_key_fingerprint: ownerKeyFingerprint,
    cipher_suite: SPIRIT_RD_CIPHER_SUITE,
    kdf: SPIRIT_RD_KDF,
    nonce_b64: nonce.toString('base64'),
    auth_tag_b64: authTag.toString('base64'),
    aad_sha256: aadSha256,
    ciphertext_b64: ciphertext.toString('base64'),
    ciphertext_b2_cid: input.ciphertextB2Cid ?? null,
    ciphertext_sha256: sha256Hex(ciphertext),
    ciphertext_bytes: ciphertext.byteLength,
    metadata_scope: metadataScope,
    lag_day: input.lagDay,
    revisit_log_status: input.revisitLogStatus,
    schema_version: schemaVersion,
    created_at: input.createdAt,
  };

  assertZeroPlaintextLeak(envelope);
  return envelope;
}

/**
 * Verifies leak guardrails, canonical AAD digest, ciphertext SHA-256, and AES-256-GCM
 * auth tag before decrypting an envelope. Fails closed on any mismatch or tampering.
 */
export function openN1Envelope(input: OpenN1EnvelopeInput): unknown {
  const masterKey = assertMasterKeyBytes(input.masterKeyBytes);
  const env = input.envelope;
  if (!env || typeof env !== 'object' || Array.isArray(env)) {
    throw new SecretSafeValidationError('invalid-envelope', '$.envelope', 'envelope must be an object');
  }

  assertZeroPlaintextLeak(env);
  assertStrictEnvelopeHeader(env);

  if (typeof env.aad_sha256 !== 'string' || !SHA256_HEX_REGEX.test(env.aad_sha256)) {
    throw new SecretSafeValidationError('invalid-aad-sha256', '$.envelope.aad_sha256', 'must be 64 lowercase hex chars');
  }
  if (typeof env.ciphertext_sha256 !== 'string' || !SHA256_HEX_REGEX.test(env.ciphertext_sha256)) {
    throw new SecretSafeValidationError('invalid-ciphertext-sha256', '$.envelope.ciphertext_sha256', 'must be 64 lowercase hex chars');
  }
  if (typeof env.ciphertext_b64 !== 'string' || env.ciphertext_b64.length === 0) {
    throw new SecretSafeValidationError('missing-inline-ciphertext', '$.envelope.ciphertext_b64', 'inline ciphertext_b64 required to open locally');
  }

  const aadString = buildCanonicalEnvelopeAad({
    envelope_rid: env.envelope_rid,
    lag_day: env.lag_day,
    revisit_log_status: env.revisit_log_status,
    metadata_scope: env.metadata_scope,
    schema_version: env.schema_version,
  });
  const aadBytes = Buffer.from(aadString, 'utf8');
  const expectedAadSha256 = sha256Hex(aadBytes);
  if (expectedAadSha256 !== env.aad_sha256) {
    throw new SecretSafeValidationError(
      'aad-mismatch',
      '$.envelope.aad_sha256',
      `expected AAD digest ${expectedAadSha256}, got ${env.aad_sha256}`,
    );
  }

  const nonce = decodeStrictBase64(env.nonce_b64, '$.envelope.nonce_b64');
  if (nonce.byteLength !== 12) {
    throw new SecretSafeValidationError('invalid-nonce-length', '$.envelope.nonce_b64', `expected 12 bytes, got ${nonce.byteLength}`);
  }
  const authTag = decodeStrictBase64(env.auth_tag_b64, '$.envelope.auth_tag_b64');
  if (authTag.byteLength !== 16) {
    throw new SecretSafeValidationError('invalid-auth-tag-length', '$.envelope.auth_tag_b64', `expected 16 bytes, got ${authTag.byteLength}`);
  }
  const ciphertext = decodeStrictBase64(env.ciphertext_b64, '$.envelope.ciphertext_b64');
  if (ciphertext.byteLength !== env.ciphertext_bytes) {
    throw new SecretSafeValidationError(
      'ciphertext-length-mismatch',
      '$.envelope.ciphertext_bytes',
      `expected ${env.ciphertext_bytes} bytes, got ${ciphertext.byteLength}`,
    );
  }
  const actualCiphertextSha256 = sha256Hex(ciphertext);
  if (actualCiphertextSha256 !== env.ciphertext_sha256) {
    throw new SecretSafeValidationError(
      'ciphertext-digest-mismatch',
      '$.envelope.ciphertext_sha256',
      `expected ${env.ciphertext_sha256}, got ${actualCiphertextSha256}`,
    );
  }

  const derivedKey = deriveEnvelopeKey(masterKey, {
    envelope_rid: env.envelope_rid,
    metadata_scope: env.metadata_scope,
    schema_version: env.schema_version,
  });
  let plaintext: Buffer;
  try {
    const decipher = createDecipheriv('aes-256-gcm', derivedKey, nonce);
    decipher.setAAD(aadBytes);
    decipher.setAuthTag(authTag);
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new SecretSafeValidationError('decrypt-auth-failed', '$.envelope', `AES-256-GCM authentication failed: ${message}`);
  } finally {
    derivedKey.fill(0);
  }

  return JSON.parse(plaintext.toString('utf8'));
}

// ── Canonical Envelope Bundle Wrapper (`awai.spirit.n1-envelope-bundle.v1`) ──

export function buildN1EnvelopeBundle(envelopes: readonly N1PilotEncryptedEnvelope[]): N1EnvelopeBundle {
  for (const env of envelopes) {
    assertZeroPlaintextLeak(env);
    assertStrictEnvelopeHeader(env);
  }
  const bundle: N1EnvelopeBundle = {
    bundle_schema: N1_ENVELOPE_BUNDLE_SCHEMA,
    proposal_only: true,
    grants_authority: false,
    data_equals_authority: false,
    zero_plaintext_verified: true,
    envelopes: envelopes.map((e) => ({ ...e })),
  };
  assertZeroPlaintextLeak(bundle);
  return bundle;
}

export function validateN1EnvelopeBundle(bundle: unknown): N1EnvelopeBundle {
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
    throw new SecretSafeValidationError('invalid-bundle', '$', 'bundle must be an object');
  }
  assertZeroPlaintextLeak(bundle);
  const rec = bundle as Record<string, unknown>;
  if (rec.bundle_schema !== N1_ENVELOPE_BUNDLE_SCHEMA) {
    throw new SecretSafeValidationError('invalid-bundle-schema', '$.bundle_schema', `must be ${N1_ENVELOPE_BUNDLE_SCHEMA}`);
  }
  if (rec.proposal_only !== true || rec.grants_authority !== false || rec.data_equals_authority !== false) {
    throw new SecretSafeValidationError('invalid-bundle-authority', '$', 'proposal_only=true, grants_authority=false, data_equals_authority=false required');
  }
  if (rec.zero_plaintext_verified !== true) {
    throw new SecretSafeValidationError('zero-plaintext-unverified', '$.zero_plaintext_verified', 'zero_plaintext_verified must be true');
  }
  if (!Array.isArray(rec.envelopes)) {
    throw new SecretSafeValidationError('invalid-bundle-envelopes', '$.envelopes', 'envelopes must be an array');
  }
  for (let i = 0; i < rec.envelopes.length; i += 1) {
    const env = rec.envelopes[i] as Record<string, unknown>;
    if (!env || typeof env !== 'object' || Array.isArray(env)) {
      throw new SecretSafeValidationError('invalid-envelope', `$.envelopes[${i}]`, 'envelope must be an object');
    }
    assertStrictEnvelopeHeader(env as Parameters<typeof assertStrictEnvelopeHeader>[0]);
  }
  return rec as unknown as N1EnvelopeBundle;
}

// ── Row Validator & SQL Literal Escaping ─────────────────────────────────────

export function validateRdTrackRunRow(row: RdTrackRunRow): void {
  assertZeroPlaintextLeak(row);
  if (!SAFE_RID_REGEX.test(row.run_rid)) {
    throw new SecretSafeValidationError('invalid-run-rid', '$.run_rid', 'invalid run_rid');
  }
  if (!(SPIRIT_RD_EPISTEMIC_CLASSES as readonly string[]).includes(row.epistemic_class)) {
    throw new SecretSafeValidationError('invalid-epistemic-class', '$.epistemic_class', `unsupported epistemic_class: ${row.epistemic_class}`);
  }
  if (!Number.isInteger(row.pr_number) || row.pr_number <= 0) {
    throw new SecretSafeValidationError('invalid-pr-number', '$.pr_number', 'pr_number must be a positive integer');
  }
  if (row.metric_value !== null && (typeof row.metric_value !== 'number' || !Number.isFinite(row.metric_value))) {
    throw new SecretSafeValidationError('invalid-metric-value', '$.metric_value', 'metric_value must be finite number or null');
  }
  if (!SHA256_HEX_REGEX.test(row.receipt_sha256)) {
    throw new SecretSafeValidationError('invalid-receipt-sha256', '$.receipt_sha256', 'receipt_sha256 must be 64 lowercase hex chars');
  }
  if (!ISO_UTC_REGEX.test(row.recorded_at)) {
    throw new SecretSafeValidationError('invalid-recorded-at', '$.recorded_at', 'recorded_at must be ISO-8601 UTC timestamp');
  }
  if (row.proposal_only !== 1) {
    throw new SecretSafeValidationError('proposal-only-required', '$.proposal_only', 'proposal_only must be 1');
  }
  if (row.data_equals_authority !== 0) {
    throw new SecretSafeValidationError('data-equals-authority-forbidden', '$.data_equals_authority', 'data_equals_authority must be 0');
  }
}

export function sqlLiteral(value: string | number | null): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Non-finite SQL numeric literal: ${value}`);
    return String(value);
  }
  return `'${value.replace(/'/g, "''")}'`;
}

export function buildInsertRdTrackRunSql(row: RdTrackRunRow): string {
  validateRdTrackRunRow(row);
  return `INSERT INTO rd_track_runs (run_rid, track_id, linear_issue, repo, pr_number, epistemic_class, metric_key, metric_value, metric_unit, receipt_sha256, recorded_at, proposal_only, data_equals_authority) VALUES (${[
    sqlLiteral(row.run_rid),
    sqlLiteral(row.track_id),
    sqlLiteral(row.linear_issue),
    sqlLiteral(row.repo),
    sqlLiteral(row.pr_number),
    sqlLiteral(row.epistemic_class),
    sqlLiteral(row.metric_key),
    sqlLiteral(row.metric_value),
    sqlLiteral(row.metric_unit),
    sqlLiteral(row.receipt_sha256),
    sqlLiteral(row.recorded_at),
    sqlLiteral(row.proposal_only),
    sqlLiteral(row.data_equals_authority),
  ].join(', ')});`;
}

export function buildInsertN1EnvelopeSql(envelope: N1PilotEncryptedEnvelope): string {
  assertZeroPlaintextLeak(envelope);
  assertStrictEnvelopeHeader(envelope);
  return `INSERT INTO n1_pilot_encrypted_envelopes (envelope_rid, owner_key_fingerprint, cipher_suite, kdf, nonce_b64, auth_tag_b64, aad_sha256, ciphertext_b64, ciphertext_b2_cid, ciphertext_sha256, ciphertext_bytes, metadata_scope, lag_day, revisit_log_status, schema_version, created_at) VALUES (${[
    sqlLiteral(envelope.envelope_rid),
    sqlLiteral(envelope.owner_key_fingerprint),
    sqlLiteral(envelope.cipher_suite),
    sqlLiteral(envelope.kdf),
    sqlLiteral(envelope.nonce_b64),
    sqlLiteral(envelope.auth_tag_b64),
    sqlLiteral(envelope.aad_sha256),
    sqlLiteral(envelope.ciphertext_b64),
    sqlLiteral(envelope.ciphertext_b2_cid),
    sqlLiteral(envelope.ciphertext_sha256),
    sqlLiteral(envelope.ciphertext_bytes),
    sqlLiteral(envelope.metadata_scope),
    sqlLiteral(envelope.lag_day),
    sqlLiteral(envelope.revisit_log_status),
    sqlLiteral(envelope.schema_version),
    sqlLiteral(envelope.created_at),
  ].join(', ')});`;
}

// ── V2 Additive Extension (codex:AWAI-5254 / parent AWAI-5199 / item:2008) ───
// Preserves v1 DDL (`rd_track_runs`, `n1_pilot_encrypted_envelopes`, `SPIRIT_RD_DDL_SHA256`)
// and all 4 v1 queries verbatim. Adds aggregate-only empirical snapshot storage and
// full 64-hex Ostrom contract audit digest storage (zero PII, zero raw transcripts).

export const SPIRIT_RD_SCHEMA_V2_VERSION = 'awai.spirit-rd.secret-safe-sql.v2' as const;

export const SPIRIT_RD_OBSERVATION_STATUSES = Object.freeze([
  'observed-aggregate',
  'proposal-only-aggregate',
  'published-baseline',
  'unmeasured',
] as const);

export const SPIRIT_RD_OSTROM_DIGEST_ROLES = Object.freeze([
  'pr28_audit_digest',
  'pr28_json_sha256',
  'pr29_post_contract_audit_digest',
  'pr29_json_sha256',
] as const);

export const SPIRIT_RD_V2_TABLE_NAMES = Object.freeze([
  'rd_track_runs',
  'n1_pilot_encrypted_envelopes',
  'rd_ostrom_contract_digests',
  'rd_empirical_aggregates',
] as const);

export type SpiritRdObservationStatus = (typeof SPIRIT_RD_OBSERVATION_STATUSES)[number];
export type SpiritRdOstromDigestRole = (typeof SPIRIT_RD_OSTROM_DIGEST_ROLES)[number];
export type SpiritRdV2TableName = (typeof SPIRIT_RD_V2_TABLE_NAMES)[number];

export interface RdOstromContractDigestRow {
  digest_rid: string;
  linear_issue: string;
  repo: string;
  pr_number: number;
  digest_role: SpiritRdOstromDigestRole;
  digest_sha256: string;
  contract_scope: string;
  ostrom_evidenced_count: number;
  ostrom_partial_count: number;
  ostrom_missing_count: number;
  recorded_at: string;
  proposal_only: 1;
  data_equals_authority: 0;
}

export interface RdEmpiricalAggregateRow {
  aggregate_rid: string;
  dataset_id: string;
  window_label: string;
  observation_status: SpiritRdObservationStatus;
  metric_key: string;
  metric_value: number | null;
  metric_unit: string;
  source_ref: string;
  source_digest_sha256: string;
  recorded_at: string;
  pii_excluded: 1;
  proposal_only: 1;
  data_equals_authority: 0;
}

export const SPIRIT_RD_V2_DDL_STATEMENTS: Readonly<Record<SpiritRdV2TableName, string>> = Object.freeze({
  rd_track_runs: SPIRIT_RD_DDL_STATEMENTS.rd_track_runs,
  n1_pilot_encrypted_envelopes: SPIRIT_RD_DDL_STATEMENTS.n1_pilot_encrypted_envelopes,

  rd_ostrom_contract_digests: `CREATE TABLE rd_ostrom_contract_digests (
  digest_rid TEXT PRIMARY KEY NOT NULL,
  linear_issue TEXT NOT NULL CHECK (length(linear_issue) > 0),
  repo TEXT NOT NULL CHECK (length(repo) > 0),
  pr_number INTEGER NOT NULL CHECK (pr_number > 0),
  digest_role TEXT NOT NULL CHECK (digest_role IN ('pr28_audit_digest', 'pr28_json_sha256', 'pr29_post_contract_audit_digest', 'pr29_json_sha256')),
  digest_sha256 TEXT NOT NULL CHECK (length(digest_sha256) = 64),
  contract_scope TEXT NOT NULL CHECK (length(contract_scope) > 0),
  ostrom_evidenced_count INTEGER NOT NULL CHECK (ostrom_evidenced_count >= 0),
  ostrom_partial_count INTEGER NOT NULL CHECK (ostrom_partial_count >= 0),
  ostrom_missing_count INTEGER NOT NULL CHECK (ostrom_missing_count >= 0),
  recorded_at TEXT NOT NULL CHECK (length(recorded_at) > 0),
  proposal_only INTEGER NOT NULL CHECK (proposal_only = 1),
  data_equals_authority INTEGER NOT NULL CHECK (data_equals_authority = 0)
);`,

  rd_empirical_aggregates: `CREATE TABLE rd_empirical_aggregates (
  aggregate_rid TEXT PRIMARY KEY NOT NULL,
  dataset_id TEXT NOT NULL CHECK (length(dataset_id) > 0),
  window_label TEXT NOT NULL CHECK (length(window_label) > 0),
  observation_status TEXT NOT NULL CHECK (observation_status IN ('observed-aggregate', 'proposal-only-aggregate', 'published-baseline', 'unmeasured')),
  metric_key TEXT NOT NULL CHECK (length(metric_key) > 0),
  metric_value DOUBLE PRECISION,
  metric_unit TEXT NOT NULL CHECK (length(metric_unit) > 0),
  source_ref TEXT NOT NULL CHECK (length(source_ref) > 0),
  source_digest_sha256 TEXT NOT NULL CHECK (length(source_digest_sha256) = 64),
  recorded_at TEXT NOT NULL CHECK (length(recorded_at) > 0),
  pii_excluded INTEGER NOT NULL CHECK (pii_excluded = 1),
  proposal_only INTEGER NOT NULL CHECK (proposal_only = 1),
  data_equals_authority INTEGER NOT NULL CHECK (data_equals_authority = 0)
);`,
});

export const SPIRIT_RD_V2_FULL_DDL = SPIRIT_RD_V2_TABLE_NAMES
  .map((name) => SPIRIT_RD_V2_DDL_STATEMENTS[name])
  .join('\n\n');

export const SPIRIT_RD_V2_DDL_SHA256 = sha256Prefixed(SPIRIT_RD_V2_FULL_DDL);

export const SPIRIT_RD_V2_SQL_QUERIES = Object.freeze({
  ...SPIRIT_RD_SQL_QUERIES,

  q_ostrom_contract_digests: `SELECT
  linear_issue,
  repo,
  pr_number,
  digest_role,
  digest_sha256,
  contract_scope,
  ostrom_evidenced_count,
  ostrom_partial_count,
  ostrom_missing_count,
  proposal_only,
  data_equals_authority
FROM rd_ostrom_contract_digests
ORDER BY pr_number ASC, digest_role ASC;`,

  q_empirical_aggregates_summary: `SELECT
  dataset_id,
  window_label,
  observation_status,
  COUNT(*) AS metric_count,
  CAST(SUM(CASE WHEN metric_value IS NOT NULL THEN 1 ELSE 0 END) AS BIGINT) AS non_null_metric_count,
  CAST(SUM(CASE WHEN metric_value IS NULL THEN 1 ELSE 0 END) AS BIGINT) AS null_unmeasured_count,
  MIN(pii_excluded) AS pii_excluded,
  MIN(proposal_only) AS proposal_only,
  MAX(data_equals_authority) AS data_equals_authority
FROM rd_empirical_aggregates
GROUP BY dataset_id, window_label, observation_status
ORDER BY dataset_id ASC, observation_status ASC;`,

  q_rd_wave_totals: `SELECT
  COUNT(DISTINCT repo || '#' || CAST(pr_number AS VARCHAR)) AS distinct_merged_prs,
  COUNT(DISTINCT linear_issue) AS distinct_linear_issues,
  COUNT(*) AS total_metric_rows,
  CAST(SUM(CASE WHEN metric_value IS NOT NULL THEN 1 ELSE 0 END) AS BIGINT) AS measured_metric_rows,
  MIN(proposal_only) AS proposal_only,
  MAX(data_equals_authority) AS data_equals_authority
FROM rd_track_runs;`,
});

export type SpiritRdV2QueryId = keyof typeof SPIRIT_RD_V2_SQL_QUERIES;

export const SPIRIT_RD_V2_QUERY_IDS: readonly SpiritRdV2QueryId[] = Object.freeze(
  Object.keys(SPIRIT_RD_V2_SQL_QUERIES) as SpiritRdV2QueryId[],
);

export function validateOstromContractDigestRow(row: RdOstromContractDigestRow): void {
  assertZeroPlaintextLeak(row);
  if (!SAFE_RID_REGEX.test(row.digest_rid)) {
    throw new SecretSafeValidationError('invalid-digest-rid', '$.digest_rid', 'invalid digest_rid');
  }
  if (!(SPIRIT_RD_OSTROM_DIGEST_ROLES as readonly string[]).includes(row.digest_role)) {
    throw new SecretSafeValidationError('invalid-digest-role', '$.digest_role', `unsupported digest_role: ${row.digest_role}`);
  }
  if (!Number.isInteger(row.pr_number) || row.pr_number <= 0) {
    throw new SecretSafeValidationError('invalid-pr-number', '$.pr_number', 'pr_number must be a positive integer');
  }
  if (!SHA256_HEX_REGEX.test(row.digest_sha256)) {
    throw new SecretSafeValidationError('invalid-digest-sha256', '$.digest_sha256', 'digest_sha256 must be 64 lowercase hex chars');
  }
  if (
    !Number.isInteger(row.ostrom_evidenced_count) || row.ostrom_evidenced_count < 0
    || !Number.isInteger(row.ostrom_partial_count) || row.ostrom_partial_count < 0
    || !Number.isInteger(row.ostrom_missing_count) || row.ostrom_missing_count < 0
  ) {
    throw new SecretSafeValidationError('invalid-ostrom-counts', '$', 'Ostrom principle counts must be non-negative integers');
  }
  if (!ISO_UTC_REGEX.test(row.recorded_at)) {
    throw new SecretSafeValidationError('invalid-recorded-at', '$.recorded_at', 'recorded_at must be ISO-8601 UTC timestamp');
  }
  if (row.proposal_only !== 1) {
    throw new SecretSafeValidationError('proposal-only-required', '$.proposal_only', 'proposal_only must be 1');
  }
  if (row.data_equals_authority !== 0) {
    throw new SecretSafeValidationError('data-equals-authority-forbidden', '$.data_equals_authority', 'data_equals_authority must be 0');
  }
}

export function buildInsertOstromContractDigestSql(row: RdOstromContractDigestRow): string {
  validateOstromContractDigestRow(row);
  return `INSERT INTO rd_ostrom_contract_digests (digest_rid, linear_issue, repo, pr_number, digest_role, digest_sha256, contract_scope, ostrom_evidenced_count, ostrom_partial_count, ostrom_missing_count, recorded_at, proposal_only, data_equals_authority) VALUES (${[
    sqlLiteral(row.digest_rid),
    sqlLiteral(row.linear_issue),
    sqlLiteral(row.repo),
    sqlLiteral(row.pr_number),
    sqlLiteral(row.digest_role),
    sqlLiteral(row.digest_sha256),
    sqlLiteral(row.contract_scope),
    sqlLiteral(row.ostrom_evidenced_count),
    sqlLiteral(row.ostrom_partial_count),
    sqlLiteral(row.ostrom_missing_count),
    sqlLiteral(row.recorded_at),
    sqlLiteral(row.proposal_only),
    sqlLiteral(row.data_equals_authority),
  ].join(', ')});`;
}

export function validateEmpiricalAggregateRow(row: RdEmpiricalAggregateRow): void {
  assertZeroPlaintextLeak(row);
  if (!SAFE_RID_REGEX.test(row.aggregate_rid)) {
    throw new SecretSafeValidationError('invalid-aggregate-rid', '$.aggregate_rid', 'invalid aggregate_rid');
  }
  if (!(SPIRIT_RD_OBSERVATION_STATUSES as readonly string[]).includes(row.observation_status)) {
    throw new SecretSafeValidationError('invalid-observation-status', '$.observation_status', `unsupported observation_status: ${row.observation_status}`);
  }
  if (row.metric_value !== null && (typeof row.metric_value !== 'number' || !Number.isFinite(row.metric_value))) {
    throw new SecretSafeValidationError('invalid-metric-value', '$.metric_value', 'metric_value must be finite number or null');
  }
  if (!SHA256_HEX_REGEX.test(row.source_digest_sha256)) {
    throw new SecretSafeValidationError('invalid-source-digest-sha256', '$.source_digest_sha256', 'source_digest_sha256 must be 64 lowercase hex chars');
  }
  if (!ISO_UTC_REGEX.test(row.recorded_at)) {
    throw new SecretSafeValidationError('invalid-recorded-at', '$.recorded_at', 'recorded_at must be ISO-8601 UTC timestamp');
  }
  if (row.pii_excluded !== 1) {
    throw new SecretSafeValidationError('pii-excluded-required', '$.pii_excluded', 'pii_excluded must be 1');
  }
  if (row.proposal_only !== 1) {
    throw new SecretSafeValidationError('proposal-only-required', '$.proposal_only', 'proposal_only must be 1');
  }
  if (row.data_equals_authority !== 0) {
    throw new SecretSafeValidationError('data-equals-authority-forbidden', '$.data_equals_authority', 'data_equals_authority must be 0');
  }
}

export function buildInsertEmpiricalAggregateSql(row: RdEmpiricalAggregateRow): string {
  validateEmpiricalAggregateRow(row);
  return `INSERT INTO rd_empirical_aggregates (aggregate_rid, dataset_id, window_label, observation_status, metric_key, metric_value, metric_unit, source_ref, source_digest_sha256, recorded_at, pii_excluded, proposal_only, data_equals_authority) VALUES (${[
    sqlLiteral(row.aggregate_rid),
    sqlLiteral(row.dataset_id),
    sqlLiteral(row.window_label),
    sqlLiteral(row.observation_status),
    sqlLiteral(row.metric_key),
    sqlLiteral(row.metric_value),
    sqlLiteral(row.metric_unit),
    sqlLiteral(row.source_ref),
    sqlLiteral(row.source_digest_sha256),
    sqlLiteral(row.recorded_at),
    sqlLiteral(row.pii_excluded),
    sqlLiteral(row.proposal_only),
    sqlLiteral(row.data_equals_authority),
  ].join(', ')});`;
}
