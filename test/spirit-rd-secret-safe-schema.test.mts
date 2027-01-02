import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, hkdfSync, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  N1_ENVELOPE_BUNDLE_SCHEMA,
  N1_ENVELOPE_SCHEMA_VERSION,
  SPIRIT_RD_ALLOWED_LAG_DAYS,
  SPIRIT_RD_CIPHER_SUITE,
  SPIRIT_RD_DDL_SHA256,
  SPIRIT_RD_FULL_DDL,
  SPIRIT_RD_KDF,
  SPIRIT_RD_METADATA_SCOPE,
  SPIRIT_RD_SCHEMA_V2_VERSION,
  SPIRIT_RD_SQL_QUERIES,
  SPIRIT_RD_V2_DDL_SHA256,
  SPIRIT_RD_V2_FULL_DDL,
  SPIRIT_RD_V2_SQL_QUERIES,
  SecretSafeValidationError,
  assertZeroPlaintextLeak,
  buildCanonicalEnvelopeAad,
  buildInsertEmpiricalAggregateSql,
  buildInsertN1EnvelopeSql,
  buildInsertOstromContractDigestSql,
  buildInsertRdTrackRunSql,
  buildN1EnvelopeBundle,
  deriveOwnerKeyFingerprint,
  openN1Envelope,
  sealN1Envelope,
  sha256Hex,
  validateEmpiricalAggregateRow,
  validateN1EnvelopeBundle,
  validateOstromContractDigestRow,
  validateRdTrackRunRow,
} from '../src/ontology/spirit-rd-secret-safe-schema.mts';
import {
  ALL_MERGED_RD_TRACK_RUNS,
  EMPIRICAL_AGGREGATE_ROWS,
  MERGED_RD_TRACK_RUNS,
  OSTROM_CONTRACT_DIGESTS,
  PR_PROVENANCE_MANIFEST,
  YAKUWARI_PR28_AUDIT_DIGEST,
  YAKUWARI_PR29_POST_CONTRACT_AUDIT_DIGEST,
  buildSyntheticDemoEnvelopes,
  runDualEngineVerification,
  runDualEngineVerificationV2,
} from '../scripts/spirit-rd-sql-verify.mts';

function hasCliBinary(bin: string): boolean {
  const res = spawnSync(bin, ['--version'], { stdio: 'ignore' });
  return res.error === undefined && res.status === 0;
}

const TEST_TIMESTAMP = '2027-01-02T00:00:00.000Z';

test('canonical n1-envelope-v1: matches exact HKDF-SHA256, fingerprint, AAD, bundle, and round-trip contract', () => {
  const masterKey = randomBytes(32);
  try {
    // Independently verify canonical owner_key_fingerprint derivation per spec:
    // SHA-256 hex of HKDF-SHA256(masterKeyBytes, salt="awai-spirit-n1-key-fp-salt-v1", info="awai-spirit-n1-key-fingerprint-v1", len=32)
    const expectedFpRaw = Buffer.from(
      hkdfSync(
        'sha256',
        masterKey,
        Buffer.from('awai-spirit-n1-key-fp-salt-v1', 'utf8'),
        Buffer.from('awai-spirit-n1-key-fingerprint-v1', 'utf8'),
        32,
      ),
    );
    const expectedFp = createHash('sha256').update(expectedFpRaw).digest('hex');
    assert.equal(deriveOwnerKeyFingerprint(masterKey), expectedFp);

    const payload = {
      sessionId: 'synthetic-1',
      stimulusWord: 'mirror',
      responseWord: 'water',
      latencyMs: 742,
      valence: 0.25,
      arousal: 0.4,
    };
    const envelope = sealN1Envelope({
      payload,
      masterKeyBytes: masterKey,
      lagDay: 7,
      revisitLogStatus: 'logged',
      createdAt: TEST_TIMESTAMP,
      envelopeRid: 'ri.n1-env.interop-test.day7',
    });

    // Exact 16-field contract
    assert.deepEqual(Object.keys(envelope).sort(), [
      'aad_sha256',
      'auth_tag_b64',
      'cipher_suite',
      'ciphertext_b2_cid',
      'ciphertext_b64',
      'ciphertext_bytes',
      'ciphertext_sha256',
      'created_at',
      'envelope_rid',
      'kdf',
      'lag_day',
      'metadata_scope',
      'nonce_b64',
      'owner_key_fingerprint',
      'revisit_log_status',
      'schema_version',
    ]);
    assert.equal(envelope.schema_version, N1_ENVELOPE_SCHEMA_VERSION);
    assert.equal(envelope.schema_version, 'n1-envelope-v1');
    assert.equal(envelope.metadata_scope, SPIRIT_RD_METADATA_SCOPE);
    assert.equal(envelope.cipher_suite, SPIRIT_RD_CIPHER_SUITE);
    assert.equal(envelope.kdf, SPIRIT_RD_KDF);
    assert.equal(envelope.owner_key_fingerprint, expectedFp);
    assert.equal(envelope.ciphertext_b2_cid, null);
    assert.equal(Buffer.from(envelope.nonce_b64, 'base64').byteLength, 12);
    assert.equal(Buffer.from(envelope.auth_tag_b64, 'base64').byteLength, 16);

    const expectedAad = 'ri.n1-env.interop-test.day7|7|logged|exploratory-within-person-only|n1-envelope-v1';
    assert.equal(buildCanonicalEnvelopeAad(envelope), expectedAad);
    assert.equal(envelope.aad_sha256, sha256Hex(expectedAad));

    const ctBytes = Buffer.from(envelope.ciphertext_b64!, 'base64');
    assert.equal(envelope.ciphertext_bytes, ctBytes.byteLength);
    assert.equal(envelope.ciphertext_sha256, sha256Hex(ctBytes));

    // Independently decrypt using the exact canonical HKDF parameters from org-spirit-in-physics
    const opened = openN1Envelope({ envelope, masterKeyBytes: masterKey });
    assert.deepEqual(opened, payload);

    // Ensure no raw plaintext words leaked anywhere in serialized envelope
    const serialized = JSON.stringify(envelope);
    assert.equal(serialized.includes('mirror'), false);
    assert.equal(serialized.includes('water'), false);
    assert.equal(serialized.includes('742'), false);
    assert.equal(serialized.includes(Buffer.from(masterKey).toString('hex')), false);

    // Bundle wrapper contract
    const bundle = buildN1EnvelopeBundle([envelope]);
    assert.equal(bundle.bundle_schema, N1_ENVELOPE_BUNDLE_SCHEMA);
    assert.equal(bundle.proposal_only, true);
    assert.equal(bundle.grants_authority, false);
    assert.equal(bundle.data_equals_authority, false);
    assert.equal(bundle.zero_plaintext_verified, true);
    assert.equal(bundle.envelopes.length, 1);
    assert.doesNotThrow(() => validateN1EnvelopeBundle(bundle));
  } finally {
    masterKey.fill(0);
  }
});

test('fail-closed leak validator rejects forbidden raw keys and secret patterns', () => {
  const forbiddenObjects = [
    { responseWord: 'x' },
    { response_word: 'x' },
    { stimulusWord: 'x' },
    { rawText: 'x' },
    { transcript: 'x' },
    { latencyMs: 100 },
    { valence: 0.1 },
    { arousal: 0.2 },
    { diagnosis: 'x' },
    { complex: 'x' },
    { populationRank: 5 },
    { percentile: 90 },
    { privateKey: 'x' },
    { apiKey: 'x' },
    { secret: 'x' },
    { token: 'x' },
    { password: 'x' },
    { authorization: 'x' },
    { bearer: 'x' },
    { nested: { deep: { personalData: 'x' } } },
  ];
  for (const obj of forbiddenObjects) {
    assert.throws(
      () => assertZeroPlaintextLeak(obj),
      (err: unknown) => err instanceof SecretSafeValidationError && err.code === 'forbidden-plaintext-key',
      JSON.stringify(obj),
    );
  }

  const secretStrings = [
    'token value sk-1234567890abcdef',
    'ghp_1234567890abcdef',
    'github_pat_1234567890abcdef123456',
    'AKIAIOSFODNN7EXAMPLE',
    '-----BEGIN PRIVATE KEY-----',
    '-----BEGIN EC PRIVATE KEY-----',
    'Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghijkl.mnopqrstuvwxyz',
    '{"responseWord":"leaked"}',
  ];
  for (const str of secretStrings) {
    assert.throws(
      () => assertZeroPlaintextLeak(str),
      (err: unknown) => err instanceof SecretSafeValidationError,
      str,
    );
  }

  // Raw bytes buffer forbidden in metadata record
  assert.throws(
    () => assertZeroPlaintextLeak({ raw: randomBytes(32) }),
    (err: unknown) => err instanceof SecretSafeValidationError && err.code === 'raw-bytes-forbidden',
  );
});

test('fail-closed crypto tamper & header controls reject wrong key, tampered ciphertext/tag/AAD, raw key fingerprint, and unlogged revisit', () => {
  const masterKey = randomBytes(32);
  const wrongKey = randomBytes(32);
  try {
    const env = sealN1Envelope({
      payload: { marker: 'ok' },
      masterKeyBytes: masterKey,
      lagDay: 30,
      revisitLogStatus: 'controlled-zero',
      createdAt: TEST_TIMESTAMP,
      envelopeRid: 'ri.n1-env.tamper.day30',
    });

    assert.throws(() => openN1Envelope({ envelope: env, masterKeyBytes: wrongKey }), /decrypt-auth-failed/);

    const ct = Buffer.from(env.ciphertext_b64!, 'base64');
    ct[ct.length - 1] ^= 0x80;
    assert.throws(
      () => openN1Envelope({ envelope: { ...env, ciphertext_b64: ct.toString('base64') }, masterKeyBytes: masterKey }),
      /ciphertext-digest-mismatch/,
    );
    // Even if ciphertext_sha256 is recomputed over tampered ciphertext, GCM auth tag fails closed
    assert.throws(
      () => openN1Envelope({
        envelope: { ...env, ciphertext_b64: ct.toString('base64'), ciphertext_sha256: sha256Hex(ct) },
        masterKeyBytes: masterKey,
      }),
      /decrypt-auth-failed/,
    );

    const tag = Buffer.from(env.auth_tag_b64, 'base64');
    tag[0] ^= 0x40;
    assert.throws(
      () => openN1Envelope({ envelope: { ...env, auth_tag_b64: tag.toString('base64') }, masterKeyBytes: masterKey }),
      /decrypt-auth-failed/,
    );

    // Tampered lag_day triggers AAD mismatch even before decryption
    assert.throws(
      () => openN1Envelope({ envelope: { ...env, lag_day: 90 }, masterKeyBytes: masterKey }),
      /aad-mismatch/,
    );

    // Tampered revisit_log_status triggers AAD mismatch
    assert.throws(
      () => openN1Envelope({ envelope: { ...env, revisit_log_status: 'logged' }, masterKeyBytes: masterKey }),
      /aad-mismatch/,
    );

    // Forbidden unlogged revisit status rejected on seal
    assert.throws(
      () => sealN1Envelope({
        payload: { marker: 'bad' },
        masterKeyBytes: masterKey,
        lagDay: 1,
        revisitLogStatus: 'unlogged' as 'logged',
        createdAt: TEST_TIMESTAMP,
        envelopeRid: 'ri.n1-env.unlogged',
      }),
      /invalid-revisit-log-status/,
    );

    // Raw master key hex passed as owner_key_fingerprint rejected
    assert.throws(
      () => sealN1Envelope({
        payload: { marker: 'bad' },
        masterKeyBytes: masterKey,
        ownerKeyFingerprint: Buffer.from(masterKey).toString('hex'),
        lagDay: 0,
        revisitLogStatus: 'controlled-zero',
        createdAt: TEST_TIMESTAMP,
        envelopeRid: 'ri.n1-env.rawfp',
      }),
      /raw-key-as-fingerprint/,
    );

    // Short master key rejected
    assert.throws(
      () => sealN1Envelope({
        payload: { marker: 'bad' },
        masterKeyBytes: randomBytes(16),
        lagDay: 0,
        revisitLogStatus: 'controlled-zero',
        createdAt: TEST_TIMESTAMP,
        envelopeRid: 'ri.n1-env.shortkey',
      }),
      /invalid-master-key/,
    );

    // Invalid schema_version rejected
    assert.throws(
      () => openN1Envelope({
        envelope: { ...env, schema_version: 'legacy-v0' },
        masterKeyBytes: masterKey,
      }),
      /invalid-schema-version/,
    );
  } finally {
    masterKey.fill(0);
    wrongKey.fill(0);
  }
});

test('SQLite + DuckDB dual-engine verification: identical query parity, CHECK constraint rejections, and 9 merged PRs seeded', (t) => {
  assert.match(SPIRIT_RD_DDL_SHA256, /^sha256:[0-9a-f]{64}$/);
  assert.equal(Object.keys(SPIRIT_RD_SQL_QUERIES).length, 4);
  const distinctIssues = new Set(MERGED_RD_TRACK_RUNS.map((r) => r.linear_issue));
  assert.deepEqual([...distinctIssues].sort(), [
    'AWAI-5196',
    'AWAI-5197',
    'AWAI-5198',
    'JUN-1898',
    'JUN-1899',
    'JUN-1900',
    'JUN-1901',
    'JUN-1902',
    'KOTOBA-1140',
  ]);
  for (const row of MERGED_RD_TRACK_RUNS) {
    assert.doesNotThrow(() => validateRdTrackRunRow(row));
  }

  const hasSqlite3 = hasCliBinary('sqlite3');
  const hasDuckdb = hasCliBinary('duckdb');
  if (!hasSqlite3 || !hasDuckdb) {
    const missing = [
      ...(!hasSqlite3 ? ['sqlite3'] : []),
      ...(!hasDuckdb ? ['duckdb'] : []),
    ];

    // Still validate pure-Node crypto/leak invariants and sqlite3 queries/CHECKs when available.
    const masterKey = randomBytes(32);
    const tempDir = hasSqlite3 ? mkdtempSync(path.join(tmpdir(), 'spirit-rd-sqlite-only-')) : null;
    try {
      const demo = buildSyntheticDemoEnvelopes(masterKey);
      assert.equal(demo.roundTripVerified, true);
      assert.equal(demo.envelopes.length, SPIRIT_RD_ALLOWED_LAG_DAYS.length);
      assert.doesNotThrow(() => assertZeroPlaintextLeak(demo.envelopes));
      assert.doesNotThrow(() => validateN1EnvelopeBundle(buildN1EnvelopeBundle(demo.envelopes)));

      if (hasSqlite3 && tempDir) {
        const dbPath = path.join(tempDir, 'spirit-rd.sqlite');
        const initSql = [
          SPIRIT_RD_FULL_DDL,
          ...MERGED_RD_TRACK_RUNS.map(buildInsertRdTrackRunSql),
          ...demo.envelopes.map(buildInsertN1EnvelopeSql),
        ].join('\n\n');
        execFileSync('sqlite3', [dbPath], { encoding: 'utf8', input: `${initSql}\n` });

        const summary = JSON.parse(execFileSync('sqlite3', ['-json', dbPath, SPIRIT_RD_SQL_QUERIES.q_rd_track_summary], { encoding: 'utf8' })) as unknown[];
        assert.equal(summary.length, 9);
        const auditRows = JSON.parse(execFileSync('sqlite3', ['-json', dbPath, SPIRIT_RD_SQL_QUERIES.q_secret_safe_audit], { encoding: 'utf8' })) as Array<Record<string, number>>;
        assert.equal(auditRows[0]?.total_envelopes, 5);
        assert.equal(auditRows[0]?.unlogged_or_invalid_revisit_count, 0);
        const ykRows = JSON.parse(execFileSync('sqlite3', ['-json', dbPath, SPIRIT_RD_SQL_QUERIES.q_yakuwari_policy_coverage], { encoding: 'utf8' })) as Array<Record<string, unknown>>;
        assert.equal(ykRows.find((r) => r.pr_number === 26 && r.metric_key === 'roles_policy_bound_count')?.metric_value, 18);
        assert.equal(ykRows.find((r) => r.pr_number === 27 && r.metric_key === 'roles_policy_bound_count')?.metric_value, 39);

        const sample = demo.envelopes[1]!;
        const badUnloggedSql = `INSERT INTO n1_pilot_encrypted_envelopes VALUES ('ri.neg.unlogged', '${sample.owner_key_fingerprint}', 'AES-256-GCM', 'HKDF-SHA256', '${sample.nonce_b64}', '${sample.auth_tag_b64}', '${sample.aad_sha256}', '${sample.ciphertext_b64}', NULL, '${sample.ciphertext_sha256}', ${sample.ciphertext_bytes}, 'exploratory-within-person-only', 1, 'unlogged', 'n1-envelope-v1', '${TEST_TIMESTAMP}');`;
        assert.throws(() => execFileSync('sqlite3', [dbPath, badUnloggedSql], { encoding: 'utf8', stdio: 'pipe' }));
      }
    } finally {
      masterKey.fill(0);
      if (tempDir) rmSync(tempDir, { recursive: true, force: true });
    }

    t.skip(`Missing external CLI binary (${missing.join(', ')}) in PATH; ran pure-Node${hasSqlite3 ? ' + sqlite3' : ''} checks only`);
    return;
  }

  const report = runDualEngineVerification();
  assert.equal(report.allPassed, true);
  assert.equal(report.ephemeralDemo.keyPersisted, false);
  assert.equal(report.ephemeralDemo.envelopeCount, SPIRIT_RD_ALLOWED_LAG_DAYS.length);
  assert.equal(report.ephemeralDemo.roundTripVerified, true);

  for (const [qid, res] of Object.entries(report.queries)) {
    assert.equal(res.parityMatched, true, `parity mismatch on ${qid}`);
  }
  assert.equal(report.queries.q_rd_track_summary.rowCount, 9);

  const audit = report.queries.q_secret_safe_audit.rows[0] as Record<string, number>;
  assert.equal(audit.total_envelopes, 5);
  assert.equal(audit.non_aes_gcm_count, 0);
  assert.equal(audit.non_hkdf_sha256_count, 0);
  assert.equal(audit.unlogged_or_invalid_revisit_count, 0);
  assert.equal(audit.missing_ciphertext_sha256_count, 0);
  assert.equal(audit.missing_owner_fingerprint_count, 0);
  assert.equal(audit.invalid_metadata_scope_count, 0);
  assert.equal(audit.missing_aad_sha256_count, 0);
  assert.equal(audit.missing_payload_ref_count, 0);

  // Confirm app-yakuwari coverage transition 18/39 -> 39/39 in q_yakuwari_policy_coverage
  const ykRows = report.queries.q_yakuwari_policy_coverage.rows as Array<Record<string, unknown>>;
  const bound26 = ykRows.find((r) => r.pr_number === 26 && r.metric_key === 'roles_policy_bound_count');
  const bound27 = ykRows.find((r) => r.pr_number === 27 && r.metric_key === 'roles_policy_bound_count');
  assert.equal(bound26?.metric_value, 18);
  assert.equal(bound27?.metric_value, 39);

  // Confirm every SQL CHECK constraint rejected on BOTH SQLite and DuckDB
  assert.equal(report.negativeControls.sqlConstraints.length, 7);
  for (const c of report.negativeControls.sqlConstraints) {
    assert.equal(c.sqlite3Rejected, true, `sqlite3 failed to reject ${c.id}`);
    assert.equal(c.duckdbRejected, true, `duckdb failed to reject ${c.id}`);
  }
});

test('v2 ontology SQL schema preserves v1 DDL/rows verbatim, validates 20 PRs, full 64-hex Ostrom digests, and aggregate-only empirical snapshots', () => {
  // v1 DDL SHA-256 must stay byte-identical
  assert.equal(
    SPIRIT_RD_DDL_SHA256,
    'sha256:9df2101325b1467c490d759c8b8b0c3223cab4f6fa388ecc23c4550b546ce91c',
  );
  assert.match(SPIRIT_RD_V2_DDL_SHA256, /^sha256:[0-9a-f]{64}$/);
  assert.equal(SPIRIT_RD_V2_FULL_DDL.startsWith(SPIRIT_RD_FULL_DDL), true);
  assert.equal(Object.keys(SPIRIT_RD_V2_SQL_QUERIES).length, 7);

  // All 69 v1 rows preserved verbatim as exact prefix
  assert.equal(MERGED_RD_TRACK_RUNS.length, 69);
  assert.equal(ALL_MERGED_RD_TRACK_RUNS.length, 120);
  assert.deepEqual(ALL_MERGED_RD_TRACK_RUNS.slice(0, 69), MERGED_RD_TRACK_RUNS);

  const distinctPrKeys = new Set(ALL_MERGED_RD_TRACK_RUNS.map((r) => `${r.repo}#${r.pr_number}`));
  assert.equal(distinctPrKeys.size, 20);
  assert.equal(PR_PROVENANCE_MANIFEST.length, 20);
  for (const row of ALL_MERGED_RD_TRACK_RUNS) {
    assert.doesNotThrow(() => validateRdTrackRunRow(row));
    assert.match(row.receipt_sha256, /^[0-9a-f]{64}$/);
  }

  // Verify full 64-hex Ostrom contract audit digests
  assert.equal(OSTROM_CONTRACT_DIGESTS.length, 4);
  for (const row of OSTROM_CONTRACT_DIGESTS) {
    assert.doesNotThrow(() => validateOstromContractDigestRow(row));
    assert.match(row.digest_sha256, /^[0-9a-f]{64}$/);
    assert.equal(row.ostrom_evidenced_count, 2);
    assert.equal(row.ostrom_partial_count, 3);
    assert.equal(row.ostrom_missing_count, 3);
  }
  assert.equal(
    OSTROM_CONTRACT_DIGESTS.find((r) => r.digest_role === 'pr28_audit_digest')?.digest_sha256,
    YAKUWARI_PR28_AUDIT_DIGEST,
  );
  assert.equal(
    OSTROM_CONTRACT_DIGESTS.find((r) => r.digest_role === 'pr29_post_contract_audit_digest')?.digest_sha256,
    YAKUWARI_PR29_POST_CONTRACT_AUDIT_DIGEST,
  );

  // Verify exact empirical aggregate snapshots (zero PII/raw text)
  assert.equal(EMPIRICAL_AGGREGATE_ROWS.length, 36);
  const aggMap = new Map(EMPIRICAL_AGGREGATE_ROWS.map((r) => [`${r.dataset_id}:${r.metric_key}`, r]));
  for (const row of EMPIRICAL_AGGREGATE_ROWS) {
    assert.doesNotThrow(() => validateEmpiricalAggregateRow(row));
    assert.equal(row.pii_excluded, 1);
    assert.equal(row.proposal_only, 1);
    assert.equal(row.data_equals_authority, 0);
  }

  // Linear n=750 cross-checks
  assert.equal(aggMap.get('kotoba-labs-linear-n750:jsd_open_vs_done')?.metric_value, 0.0540298547432633);
  assert.equal(aggMap.get('kotoba-labs-linear-n750:mi_prio_state')?.metric_value, 0.08728870936349749);
  assert.equal(aggMap.get('kotoba-labs-linear-n750:u_prio_state')?.metric_value, 0.04900494772269009);
  assert.equal(aggMap.get('kotoba-labs-linear-n750:mi_team_state')?.metric_value, 0.15670403388944107);
  assert.equal(aggMap.get('kotoba-labs-linear-n750:u_team_state')?.metric_value, 0.09886923748551837);
  assert.equal(aggMap.get('kotoba-labs-linear-n750:no_estimate_pct')?.metric_value, 93.3);
  assert.equal(aggMap.get('kotoba-labs-linear-n750:no_assignee_pct')?.metric_value, 90.9);
  assert.equal(aggMap.get('kotoba-labs-linear-n750:no_project_pct')?.metric_value, 42);
  assert.equal(aggMap.get('kotoba-labs-linear-n750:daily_created_ar1')?.metric_value, 0.5426);

  // JUN >30d stale 68-issue triage proposal (proposalOnly, linearMutated=0, sum=68)
  const reqOwner = aggMap.get('jun-stale-68-triage-proposal:requires_owner')?.metric_value ?? -1;
  const verifyDone = aggMap.get('jun-stale-68-triage-proposal:verify_done')?.metric_value ?? -1;
  const freeze = aggMap.get('jun-stale-68-triage-proposal:freeze')?.metric_value ?? -1;
  const cont = aggMap.get('jun-stale-68-triage-proposal:continue')?.metric_value ?? -1;
  assert.equal(reqOwner, 21);
  assert.equal(verifyDone, 22);
  assert.equal(freeze, 17);
  assert.equal(cont, 8);
  assert.equal(reqOwner + verifyDone + freeze + cont, 68);
  assert.equal(aggMap.get('jun-stale-68-triage-proposal:total')?.metric_value, 68);
  assert.equal(aggMap.get('jun-stale-68-triage-proposal:linear_mutated')?.metric_value, 0);

  // Spirit pilot published baseline
  assert.equal(aggMap.get('spirit-pilot-published:valid_participants')?.metric_value, 5);
  assert.equal(aggMap.get('spirit-pilot-published:participant_dirs')?.metric_value, 11);
  assert.equal(aggMap.get('spirit-pilot-published:attrition_pct')?.metric_value, 54.5);
  assert.equal(aggMap.get('spirit-pilot-published:total_valid_trials')?.metric_value, 970);
  assert.equal(aggMap.get('spirit-pilot-published:pooled_session_r')?.metric_value, 0.24);
  assert.equal(aggMap.get('spirit-pilot-published:cross_participant_mean_r')?.metric_value, 0.065);
  assert.equal(aggMap.get('spirit-pilot-published:pc1_variance_pct')?.metric_value, 27);
  assert.equal(aggMap.get('spirit-pilot-published:shuffle_null_pct')?.metric_value, 26);

  // Owner N-of-1 pilot status explicitly unmeasured (awaiting Day 0)
  const sessionsRow = aggMap.get('owner-n1-local-pilot:sessions_recorded');
  const effectRow = aggMap.get('owner-n1-local-pilot:within_person_effect');
  assert.equal(sessionsRow?.observation_status, 'unmeasured');
  assert.equal(sessionsRow?.metric_value, 0);
  assert.equal(effectRow?.observation_status, 'unmeasured');
  assert.equal(effectRow?.metric_value, null);

  // Fail-closed negative controls on v2 validators
  assert.throws(
    () => validateEmpiricalAggregateRow({
      ...EMPIRICAL_AGGREGATE_ROWS[0]!,
      observation_status: 'raw-pii' as 'observed-aggregate',
    }),
    /invalid-observation-status/,
  );
  assert.throws(
    () => validateEmpiricalAggregateRow({
      ...EMPIRICAL_AGGREGATE_ROWS[0]!,
      pii_excluded: 0 as 1,
    }),
    /pii-excluded-required/,
  );
  assert.throws(
    () => validateOstromContractDigestRow({
      ...OSTROM_CONTRACT_DIGESTS[0]!,
      digest_sha256: 'deadbeef',
    }),
    /invalid-digest-sha256/,
  );
  assert.throws(
    () => validateOstromContractDigestRow({
      ...OSTROM_CONTRACT_DIGESTS[0]!,
      data_equals_authority: 1 as 0,
    }),
    /data-equals-authority-forbidden/,
  );
  assert.throws(
    () => buildInsertEmpiricalAggregateSql({
      ...EMPIRICAL_AGGREGATE_ROWS[0]!,
      source_ref: '{"rawText":"private"}',
    }),
    /forbidden-plaintext-key/,
  );
  assert.throws(
    () => buildInsertOstromContractDigestSql({
      ...OSTROM_CONTRACT_DIGESTS[0]!,
      contract_scope: ['sk', '1234567890abcdef'].join('-'),
    }),
    /forbidden-secret-pattern/,
  );
});

test('v2 SQLite + DuckDB dual-engine verification: 7-query parity, 12 CHECK rejections, and deterministic receiptSha256', (t) => {
  const hasSqlite3 = hasCliBinary('sqlite3');
  const hasDuckdb = hasCliBinary('duckdb');
  if (!hasSqlite3 || !hasDuckdb) {
    const missing = [
      ...(!hasSqlite3 ? ['sqlite3'] : []),
      ...(!hasDuckdb ? ['duckdb'] : []),
    ];
    t.skip(`Missing external CLI binary (${missing.join(', ')}) in PATH; skipping v2 dual-engine parity check`);
    return;
  }

  const run1 = runDualEngineVerificationV2();
  const run2 = runDualEngineVerificationV2();
  assert.equal(run1.schemaVersion, SPIRIT_RD_SCHEMA_V2_VERSION);
  assert.equal(run1.allPassed, true);
  assert.equal(run2.allPassed, true);
  assert.equal(run1.distinctMergedPrs, 20);
  assert.equal(run1.seedRunsCount, 120);
  assert.equal(run1.ostromDigestsCount, 4);
  assert.equal(run1.empiricalAggregatesCount, 36);
  assert.equal(run1.receiptSha256, run2.receiptSha256);

  assert.equal(Object.keys(run1.queries).length, 7);
  for (const [qid, res] of Object.entries(run1.queries)) {
    assert.equal(res.parityMatched, true, `v2 parity mismatch on ${qid}`);
  }
  assert.equal(run1.queries.q_rd_track_summary.rowCount, 20);
  assert.equal(run1.queries.q_ostrom_contract_digests.rowCount, 4);
  assert.equal(run1.queries.q_empirical_aggregates_summary.rowCount, 4);
  assert.equal(run1.queries.q_rd_wave_totals.rowCount, 1);

  assert.equal(run1.negativeControls.sqlConstraints.length, 12);
  for (const c of run1.negativeControls.sqlConstraints) {
    assert.equal(c.sqlite3Rejected, true, `sqlite3 failed to reject ${c.id}`);
    assert.equal(c.duckdbRejected, true, `duckdb failed to reject ${c.id}`);
  }
});
