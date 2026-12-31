import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { rawCid } from '../src/cid.mts';
import { SnapshotV2Error } from '../src/snapshot-v2/index.mts';
import {
  createMemoryB2PrivatePackStore,
  ingestSealedMailToPrivateSnapshotV2,
  openB2MailPrivateSnapshot,
} from '../src/mail-snapshot-bridge.mts';
import {
  DEFAULT_CARV2_PADDING_BUCKETS,
  MAIL_CRYPTO_SHRED_RECEIPT_SCHEMA,
  MailCryptoShreddingError,
  MailEpochDekRegistry,
  bucketReceivedAt,
  computeCarV2PaddingBytes,
  computeEpochScopeCommitment,
  createWrappedEpochDek,
  deriveScopedSourceMessageDigest,
  openMailEpochPayload,
  sealMailEpochPayload,
  selectCarV2PaddingBucket,
  unwrapEpochDek,
  zeroizeBytes,
  type MailEpochScope,
  type MailOwnerMasterCredential,
} from '../src/mail-crypto-shredding.mts';

function makeScope(inboxId: string, epochId: string, bodyRetentionDays = 30, metadataRetentionDays = 90): MailEpochScope {
  return {
    inboxId,
    epochId,
    policyWindow: {
      startsAt: '2026-12-01T00:00:00.000Z',
      expiresAt: '2027-01-01T00:00:00.000Z',
      bodyRetentionDays,
      metadataRetentionDays,
    },
  };
}

function makeX25519Owner(): { pub: Uint8Array; priv: Uint8Array; credential: MailOwnerMasterCredential } {
  const pair = crypto.generateKeyPairSync('x25519');
  const spki = pair.publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  const pkcs8 = pair.privateKey.export({ format: 'der', type: 'pkcs8' }) as Buffer;
  const pub = new Uint8Array(spki.subarray(spki.length - 32));
  const priv = new Uint8Array(pkcs8.subarray(pkcs8.length - 32));
  return {
    pub,
    priv,
    credential: { alg: 'x25519-hkdf-aes-256-gcm', ownerPublicKeyBytes32: pub, ownerPrivateKeyBytes32: priv },
  };
}

function makeSyntheticMailSource(inboxId: string, messageId: string, receivedAt: string) {
  const recipPair = crypto.generateKeyPairSync('x25519');
  const recipPub = new Uint8Array((recipPair.publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(12));
  const rawCipher = new Uint8Array(crypto.randomBytes(128));
  const parsedCipher = new Uint8Array(crypto.randomBytes(96));
  const ciphertextDigest = crypto.createHash('sha256').update(rawCipher).digest('hex');
  const cid = rawCid(rawCipher);
  const envIdBase = `mail:${inboxId}:${receivedAt}:${messageId}`;
  const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');
  const makePart = (id: string) => ({
    'envelope/id': id,
    'envelope/version': 1 as const,
    'envelope/alg': 'aes-256-gcm' as const,
    'envelope/kdf': 'hkdf-sha256' as const,
    'envelope/kem': 'x25519' as const,
    'envelope/chunk-bytes': 1024 * 1024,
    'envelope/chunks': 1,
    'envelope/nonce-epoch': 0,
    'envelope/recipients': [{
      'recipient/id': 'did:key:z6MkSynthEpochOwner',
      'recipient/kind': 'did',
      'recipient/pub': b64u(recipPub),
      'recipient/ephemeral-pub': b64u(recipPub),
      'recipient/iv': b64u(crypto.randomBytes(12)),
      'recipient/wrapped': b64u(crypto.randomBytes(48)),
    }],
  });
  const record = {
    inboxId,
    messageId,
    index: {
      id: messageId,
      inbox: inboxId,
      receivedAt,
      size: rawCipher.length - 16,
      ciphertextDigest,
      cid,
      custody: 'self',
      sealed: true,
    },
    envelope: {
      schema: 'awai-email-inbound.v1',
      custody: 'self',
      cidCovers: 'ciphertext',
      storeSchema: 'mail-relay.store.v1',
      raw: makePart(`${envIdBase}:raw`),
      parsed: makePart(`${envIdBase}:parsed`),
    },
    rawChunks: [rawCipher],
    parsedChunks: [parsedCipher],
  };
  return {
    listMessages: async () => [{ inboxId, messageId }],
    readMessage: async () => record,
  };
}

function assertDekError(code: string) {
  return (err: unknown): boolean => err instanceof MailCryptoShreddingError && err.code === code;
}

test('symmetric and X25519 wrapped epoch DEK round-trip with distinct random DEKs and zero key leakage', () => {
  const scope = makeScope('inbox_alpha', 'epoch_2026_12');
  const masterKey = new Uint8Array(crypto.randomBytes(32));
  const symCred: MailOwnerMasterCredential = { alg: 'hkdf-aes-256-gcm', masterKeyBytes32: masterKey };

  const prov1 = createWrappedEpochDek(scope, symCred, { createdAt: '2026-12-31T00:00:00.000Z' });
  const prov2 = createWrappedEpochDek(scope, symCred, { createdAt: '2026-12-31T00:00:00.000Z' });
  const dek1 = unwrapEpochDek(prov1.envelope, symCred, scope);
  const dek2 = unwrapEpochDek(prov2.envelope, symCred, scope);

  assert.equal(dek1.length, 32);
  assert.equal(dek2.length, 32);
  assert.notEqual(Buffer.from(dek1).toString('hex'), Buffer.from(dek2).toString('hex'), 'DEKs must be CSPRNG random, not derived deterministically');
  assert.notEqual(prov1.envelope.dekFingerprint, prov2.envelope.dekFingerprint);

  // Zero raw master key or DEK in serialized envelope.
  const symJson = JSON.stringify(prov1.envelope);
  assert.equal(symJson.includes(Buffer.from(masterKey).toString('hex')), false);
  assert.equal(symJson.includes(Buffer.from(masterKey).toString('base64url')), false);
  assert.equal(symJson.includes(Buffer.from(dek1).toString('hex')), false);
  assert.equal(symJson.includes(Buffer.from(dek1).toString('base64url')), false);
  // Zero clear inboxId or epochId in wrapped envelope metadata.
  assert.equal(symJson.includes('inbox_alpha'), false);
  assert.equal(symJson.includes('epoch_2026_12'), false);

  // Asymmetric X25519 owner wrapping round-trip.
  const owner = makeX25519Owner();
  const pubOnlyCred: MailOwnerMasterCredential = { alg: 'x25519-hkdf-aes-256-gcm', ownerPublicKeyBytes32: owner.pub };
  const xProv = createWrappedEpochDek(scope, pubOnlyCred, { createdAt: '2026-12-31T00:00:00.000Z' });
  assert.throws(() => unwrapEpochDek(xProv.envelope, pubOnlyCred, scope), assertDekError('mail-dek-invalid-master-key'));
  const xDek = unwrapEpochDek(xProv.envelope, owner.credential, scope);
  assert.equal(xDek.length, 32);
  const xJson = JSON.stringify(xProv.envelope);
  assert.equal(xJson.includes(Buffer.from(owner.priv).toString('hex')), false);
  assert.equal(xJson.includes(Buffer.from(xDek).toString('base64url')), false);

  zeroizeBytes(dek1);
  zeroizeBytes(dek2);
  zeroizeBytes(xDek);
});

test('fail-closed epoch binding rejects wrong inboxId, epochId, policyWindow, master key, and tampered envelope', () => {
  const scope = makeScope('inbox_alpha', 'epoch_01');
  const masterKey = new Uint8Array(crypto.randomBytes(32));
  const wrongMaster = new Uint8Array(crypto.randomBytes(32));
  const symCred: MailOwnerMasterCredential = { alg: 'hkdf-aes-256-gcm', masterKeyBytes32: masterKey };
  const wrongCred: MailOwnerMasterCredential = { alg: 'hkdf-aes-256-gcm', masterKeyBytes32: wrongMaster };

  const { envelope } = createWrappedEpochDek(scope, symCred);
  assert.throws(() => unwrapEpochDek(envelope, symCred, makeScope('inbox_beta', 'epoch_01')), assertDekError('mail-dek-scope-mismatch'));
  assert.throws(() => unwrapEpochDek(envelope, symCred, makeScope('inbox_alpha', 'epoch_02')), assertDekError('mail-dek-scope-mismatch'));
  assert.throws(() => unwrapEpochDek(envelope, symCred, makeScope('inbox_alpha', 'epoch_01', 60, 90)), assertDekError('mail-dek-scope-mismatch'));
  assert.throws(() => unwrapEpochDek(envelope, wrongCred, scope), assertDekError('mail-dek-unwrap-auth-failed'));

  const ctBytes = Buffer.from(envelope.wrappedDek, 'base64url');
  ctBytes[0] ^= 0x01;
  const tampered = { ...envelope, wrappedDek: ctBytes.toString('base64url') };
  assert.throws(() => unwrapEpochDek(tampered, symCred, scope), assertDekError('mail-dek-unwrap-auth-failed'));

  const dek = unwrapEpochDek(envelope, symCred, scope);
  const sealed = sealMailEpochPayload(dek, scope, 'mail-block', 'blk_001', Buffer.from('synthetic-mail-payload'));
  assert.throws(
    () => openMailEpochPayload(dek, makeScope('inbox_alpha', 'epoch_02'), sealed),
    assertDekError('mail-dek-scope-mismatch'),
  );
  assert.throws(
    () => openMailEpochPayload(dek, scope, { ...sealed, blockId: 'blk_002' }),
    assertDekError('mail-dek-payload-auth-failed'),
  );
  assert.throws(
    () => openMailEpochPayload(dek, scope, { ...sealed, payloadKind: 'hozon-block' }),
    assertDekError('mail-dek-payload-auth-failed'),
  );
  zeroizeBytes(dek);
});

test('YUBIN-5.7 crypto-shredding zeroizes DEK, emits tombstone-free zero-PII receipt, and preserves sibling epochs/inboxes', () => {
  const scopeA1 = makeScope('inbox_alpha_secret', 'epoch_2026_w52');
  const scopeA2 = makeScope('inbox_alpha_secret', 'epoch_2027_w01');
  const scopeB1 = makeScope('inbox_beta_secret', 'epoch_2026_w52');
  const masterKey = new Uint8Array(crypto.randomBytes(32));
  const cred: MailOwnerMasterCredential = { alg: 'hkdf-aes-256-gcm', masterKeyBytes32: masterKey };

  const registry = new MailEpochDekRegistry();
  const provA1 = registry.provisionEpochDek(scopeA1, cred);
  registry.provisionEpochDek(scopeA2, cred);
  registry.provisionEpochDek(scopeB1, cred);

  const staleEnvelopeCopy = structuredClone(provA1.envelope);
  const dekA1 = registry.openEpochDek(scopeA1, cred);
  const dekA2 = registry.openEpochDek(scopeA2, cred);
  const dekB1 = registry.openEpochDek(scopeB1, cred);

  const msgA1 = new Uint8Array(Buffer.from('SYNTH_ERASABLE_MESSAGE_ALPHA_E1'));
  const msgA2 = new Uint8Array(Buffer.from('SYNTH_SURVIVING_MESSAGE_ALPHA_E2'));
  const msgB1 = new Uint8Array(Buffer.from('SYNTH_SURVIVING_MESSAGE_BETA_E1'));

  const sealedA1 = sealMailEpochPayload(dekA1, scopeA1, 'mail-block', 'm_a1', msgA1, registry);
  const sealedA2 = sealMailEpochPayload(dekA2, scopeA2, 'mail-block', 'm_a2', msgA2, registry);
  const sealedB1 = sealMailEpochPayload(dekB1, scopeB1, 'mail-block', 'm_b1', msgB1, registry);

  assert.deepEqual(openMailEpochPayload(dekA1, scopeA1, sealedA1, registry), msgA1);

  // Remaining wrapped copy check fails closed before marking shredded.
  assert.throws(
    () => registry.shredEpochDek(scopeA1, {
      reason: 'owner-erasure-request',
      erasedAt: '2026-12-31T13:30:00.000Z',
      remainingCopyChecker: () => 1,
    }),
    assertDekError('mail-dek-remaining-copies-detected'),
  );

  // Shred (inboxA, epoch1) with zero remaining copies.
  const receipt = registry.shredEpochDek(scopeA1, {
    reason: 'owner-erasure-request',
    erasedAt: '2026-12-31T13:31:00.000Z',
    compactionScheduledAt: '2027-01-07T00:00:00.000Z',
    remainingCopyChecker: () => 0,
  });

  assert.equal(receipt.schema, MAIL_CRYPTO_SHRED_RECEIPT_SCHEMA);
  assert.equal(receipt.erased, true);
  assert.equal(receipt.inMemoryKeyZeroed, true);
  assert.equal(receipt.remainingWrappedCopies, 0);
  assert.equal(receipt.tombstoneFree, true);
  assert.equal(receipt.piiRetained, false);
  assert.equal(receipt.b2ImmutableCiphertextUnrecoverable, true);
  assert.match(receipt.receiptDigest, /^[0-9a-f]{64}$/);
  assert.equal(registry.hasActiveEnvelope(scopeA1), false);
  assert.equal(registry.isShredded(scopeA1), true);

  // Tombstone-free guarantee: zero inboxId, epochId, or message content in receipt JSON.
  const receiptJson = JSON.stringify(receipt);
  assert.equal(receiptJson.includes('inbox_alpha_secret'), false);
  assert.equal(receiptJson.includes('epoch_2026_w52'), false);
  assert.equal(receiptJson.includes('SYNTH_ERASABLE_MESSAGE'), false);

  // Tracked in-memory DEK buffer was zeroed in place.
  assert.equal(dekA1.every((b) => b === 0), true);

  // Subsequent opens/unwraps fail closed even with a stale copy of the wrapped envelope.
  assert.throws(() => registry.openEpochDek(scopeA1, cred), assertDekError('mail-epoch-dek-shredded'));
  assert.throws(() => unwrapEpochDek(staleEnvelopeCopy, cred, scopeA1, registry), assertDekError('mail-epoch-dek-shredded'));
  assert.throws(() => openMailEpochPayload(dekA1, scopeA1, sealedA1, registry), assertDekError('mail-epoch-dek-shredded'));
  assert.throws(() => registry.provisionEpochDek(scopeA1, cred), assertDekError('mail-epoch-dek-shredded'));

  // Sibling epoch and sibling inbox remain 100% readable.
  assert.deepEqual(openMailEpochPayload(dekA2, scopeA2, sealedA2, registry), msgA2);
  assert.deepEqual(openMailEpochPayload(dekB1, scopeB1, sealedB1, registry), msgB1);
});

test('end-to-end snapshot-v2 integration: shredded epoch CARv2 pack is unrecoverable while sibling epoch stays queryable', async () => {
  const scopeE1 = makeScope('inbox_snap_shred', 'epoch_1');
  const scopeE2 = makeScope('inbox_snap_shred', 'epoch_2');
  const masterKey = new Uint8Array(crypto.randomBytes(32));
  const cred: MailOwnerMasterCredential = { alg: 'hkdf-aes-256-gcm', masterKeyBytes32: masterKey };

  const registry = new MailEpochDekRegistry();
  registry.provisionEpochDek(scopeE1, cred);
  registry.provisionEpochDek(scopeE2, cred);
  const dekE1 = registry.openEpochDek(scopeE1, cred);
  const dekE2 = registry.openEpochDek(scopeE2, cred);

  const b2Store = createMemoryB2PrivatePackStore();
  const packE1 = await ingestSealedMailToPrivateSnapshotV2({
    source: makeSyntheticMailSource('inbox_snap_shred', 'msg_e1_0001', '2026-12-31T01:00:00.000Z'),
    pageKeyBytes32: dekE1,
    b2PackWriter: b2Store.writer,
    snapshotEpoch: 1n,
  });
  const packE2 = await ingestSealedMailToPrivateSnapshotV2({
    source: makeSyntheticMailSource('inbox_snap_shred', 'msg_e2_0002', '2026-12-31T02:00:00.000Z'),
    pageKeyBytes32: dekE2,
    b2PackWriter: b2Store.writer,
    snapshotEpoch: 2n,
  });

  // Both packs open and answer Ontology SQL before shredding.
  const openE1Before = await openB2MailPrivateSnapshot({ packCid: packE1.packCid }, { pageKeyBytes32: dekE1, b2: b2Store.b2, fetchFn: b2Store.fetchFn });
  assert.equal(Number((await openE1Before.executeSql('SELECT COUNT(*) AS n FROM mail_message_index')).rows[0].n), 1);
  const openE2Before = await openB2MailPrivateSnapshot({ packCid: packE2.packCid }, { pageKeyBytes32: dekE2, b2: b2Store.b2, fetchFn: b2Store.fetchFn });
  assert.equal(Number((await openE2Before.executeSql('SELECT COUNT(*) AS n FROM mail_message_index')).rows[0].n), 1);

  // Shred epoch 1 DEK.
  const receipt = registry.shredEpochDek(scopeE1, { reason: 'retention-window-expired' });
  assert.equal(receipt.erased, true);
  assert.equal(dekE1.every((b) => b === 0), true);
  assert.throws(() => registry.openEpochDek(scopeE1, cred), assertDekError('mail-epoch-dek-shredded'));

  // Attempting to open immutable epoch 1 CARv2 pack with epoch 2 DEK or owner master key fails closed.
  const tryE2Key = await openB2MailPrivateSnapshot({ packCid: packE1.packCid }, { pageKeyBytes32: dekE2, b2: b2Store.b2, fetchFn: b2Store.fetchFn });
  await assert.rejects(
    () => tryE2Key.pointLookup(1n),
    (e: unknown) => e instanceof SnapshotV2Error && e.code === ':snapshot-v2/aead-auth-failed',
  );
  const tryMasterKey = await openB2MailPrivateSnapshot({ packCid: packE1.packCid }, { pageKeyBytes32: masterKey, b2: b2Store.b2, fetchFn: b2Store.fetchFn });
  await assert.rejects(
    () => tryMasterKey.executeSql('SELECT * FROM mail_message_index'),
    (e: unknown) => e instanceof SnapshotV2Error && e.code === ':snapshot-v2/aead-auth-failed',
  );

  // Sibling epoch 2 pack remains completely queryable.
  const openE2After = await openB2MailPrivateSnapshot({ packCid: packE2.packCid }, { pageKeyBytes32: dekE2, b2: b2Store.b2, fetchFn: b2Store.fetchFn });
  const sqlE2 = await openE2After.executeSql('SELECT messageId FROM mail_message_index');
  assert.equal(sqlE2.rows[0].messageId, 'msg_e2_0002');
});

test('metadata correlation hardening and AWAI-117 hybrid KEM fail-closed guard', () => {
  // receivedAt bucketing.
  assert.equal(bucketReceivedAt('2026-12-31T13:47:29.123Z', 60), '2026-12-31T13:00:00.000Z');
  assert.equal(bucketReceivedAt('2026-12-31T13:47:29.123Z', 1440), '2026-12-31T00:00:00.000Z');
  assert.equal(bucketReceivedAt('2026-12-31T13:47:29.123Z', 15), '2026-12-31T13:45:00.000Z');

  // CARv2 padding buckets.
  assert.equal(selectCarV2PaddingBucket(17336), DEFAULT_CARV2_PADDING_BUCKETS[0]);
  assert.equal(computeCarV2PaddingBytes(17336), 65536 - 17336);
  assert.equal(selectCarV2PaddingBucket(65536), 65536);
  assert.equal(selectCarV2PaddingBucket(65537), 262144);
  assert.equal(selectCarV2PaddingBucket(17_000_000), 33_554_432);

  // Scope-isolated HMAC sourceMessageDigest breaks cross-inbox and cross-epoch correlation.
  const hmacKey = new Uint8Array(crypto.randomBytes(32));
  const rawDigest = crypto.createHash('sha256').update('shared-message-bytes').digest('hex');
  const sA1 = makeScope('inbox_a', 'epoch_1');
  const sA2 = makeScope('inbox_a', 'epoch_2');
  const sB1 = makeScope('inbox_b', 'epoch_1');
  const dA1 = deriveScopedSourceMessageDigest(hmacKey, sA1, rawDigest);
  const dA1Again = deriveScopedSourceMessageDigest(hmacKey, sA1, rawDigest);
  const dA2 = deriveScopedSourceMessageDigest(hmacKey, sA2, rawDigest);
  const dB1 = deriveScopedSourceMessageDigest(hmacKey, sB1, rawDigest);
  assert.match(dA1, /^[0-9a-f]{64}$/);
  assert.equal(dA1, dA1Again);
  assert.notEqual(dA1, rawDigest);
  assert.notEqual(dA1, dA2);
  assert.notEqual(dA1, dB1);
  assert.notEqual(dA2, dB1);

  // AWAI-117 hybrid X25519 + ML-KEM-768 fails closed until provisioned.
  const pqCred: MailOwnerMasterCredential = { alg: 'x25519+ml-kem-768' };
  assert.throws(
    () => createWrappedEpochDek(sA1, pqCred),
    assertDekError('mail-dek-pq-hybrid-not-provisioned'),
  );
  assert.notEqual(computeEpochScopeCommitment(sA1).scopeDigest, computeEpochScopeCommitment(sA2).scopeDigest);
});
