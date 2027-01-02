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
  SPIRIT_RD_SQL_QUERIES,
  SecretSafeValidationError,
  assertZeroPlaintextLeak,
  buildCanonicalEnvelopeAad,
  buildInsertN1EnvelopeSql,
  buildInsertRdTrackRunSql,
  buildN1EnvelopeBundle,
  deriveOwnerKeyFingerprint,
  openN1Envelope,
  sealN1Envelope,
  sha256Hex,
  validateN1EnvelopeBundle,
  validateRdTrackRunRow,
} from '../src/ontology/spirit-rd-secret-safe-schema.mts';
import {
  MERGED_RD_TRACK_RUNS,
  buildSyntheticDemoEnvelopes,
  runDualEngineVerification,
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
