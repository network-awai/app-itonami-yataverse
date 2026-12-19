import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CidLink,
  ExactF64,
  MemoryRangeReader,
  SnapshotV2Error,
  buildSnapshotPageAad,
  decryptPrivatePageBlock,
  decryptSnapshotPageAead,
  encodeDagCborBlock,
  encodeRawBlock,
  encodeUtf8,
  encryptPrivatePageBlock,
  openPrivateSnapshotServerView,
  openPrivateSnapshotV2,
  openSnapshotV2,
  sealPrivateSnapshotV2,
  type EdgeRecord,
  type EntityRecord,
} from '../../src/snapshot-v2/index.mts';

function makeKey(seed: number): Uint8Array {
  const key = new Uint8Array(32);
  for (let i = 0; i < 32; i++) key[i] = (seed * 31 + i * 17) & 0xff;
  return key;
}

function makeDataset(count: number): {
  schemaCid: CidLink;
  entities: EntityRecord[];
  edges: EdgeRecord[];
} {
  const schemaCid = new CidLink(
    'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
    ':cid/ontology',
  );
  const srcCid = new CidLink(encodeRawBlock(encodeUtf8('private-page-source-template')).cid, ':cid/source-form');
  const entities: EntityRecord[] = [];
  const edges: EdgeRecord[] = [];
  for (let i = 1; i <= count; i++) {
    const eid = BigInt(i);
    entities.push({
      eid,
      entityClass: i % 3 === 0 ? ':kotoba/SecretArtifact' : ':kotoba/PrivateModule',
      name: `secret.mod.${String(i).padStart(4, '0')}`,
      domain: `priv-${i % 8}`,
      relPath: `private/vault/mod-${i}.kotoba`,
      byteSize: BigInt(i * 100),
      lineCount: BigInt(10 + (i % 50)),
      symbolCount: BigInt(1 + (i % 9)),
      exportCount: BigInt(i % 4),
      commentRatio: ExactF64.fromNumber(0.25),
      isPureForm: i % 2 === 0,
      hasExports: true,
      sourceCid: srcCid,
      txEpoch: 7n,
    });
    if (i < count) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 1) });
    }
    if (i + 2 <= count) {
      edges.push({ srcEid: eid, relKind: ':kotoba/requires', dstEid: BigInt(i + 2) });
    }
  }
  return { schemaCid, entities, edges };
}

test('Per-page AEAD: non-convergent random 96-bit nonce produces distinct ciphertexts & cipher-block CIDs', async () => {
  const key = makeKey(1);
  const plaintext = encodeUtf8('identical-low-entropy-page-content');
  const { cid: plaintextCid } = encodeRawBlock(plaintext);
  const ctx = {
    snapshotEpoch: 5n,
    viewKind: 'prolly-selective' as const,
    pageIndex: 0n,
    plaintextCid,
  };

  const sealedA = await encryptPrivatePageBlock(key, plaintext, ctx);
  const sealedB = await encryptPrivatePageBlock(key, plaintext, ctx);

  assert.equal(sealedA.envelope.nonce.length, 12);
  assert.equal(sealedB.envelope.nonce.length, 12);
  assert.notDeepEqual(sealedA.envelope.nonce, sealedB.envelope.nonce);
  assert.notDeepEqual(sealedA.envelope.ciphertext, sealedB.envelope.ciphertext);
  assert.notEqual(sealedA.cipherCid, sealedB.cipherCid, 'distinct nonces must yield distinct cipher-block CIDs');

  const plainA = await decryptPrivatePageBlock(key, sealedA.cipherCid, sealedA.cipherBlockBytes, ctx);
  const plainB = await decryptPrivatePageBlock(key, sealedB.cipherCid, sealedB.cipherBlockBytes, ctx);
  assert.deepEqual(plainA, plaintext);
  assert.deepEqual(plainB, plaintext);
});

test('Per-page AEAD: cross-page, cross-view, cross-epoch, wrong-key, and 1-bit tamper all fail closed', async () => {
  const key = makeKey(2);
  const wrongKey = makeKey(99);
  const plaintext = encodeUtf8('aad-bound-page-payload');
  const { cid: plaintextCid } = encodeRawBlock(plaintext);
  const ctx = {
    snapshotEpoch: 11n,
    viewKind: 'column-dag' as const,
    pageIndex: 3n,
    plaintextCid,
  };

  const sealed = await encryptPrivatePageBlock(key, plaintext, ctx);

  // Cross-page swap (different pageIndex) -> :snapshot-v2/aead-auth-failed
  await assert.rejects(
    () => decryptPrivatePageBlock(key, sealed.cipherCid, sealed.cipherBlockBytes, { ...ctx, pageIndex: 4n }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':snapshot-v2/aead-auth-failed',
  );

  // Cross-view swap (different viewKind) -> :snapshot-v2/aead-auth-failed
  await assert.rejects(
    () => decryptPrivatePageBlock(key, sealed.cipherCid, sealed.cipherBlockBytes, { ...ctx, viewKind: 'paged-csr' }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':snapshot-v2/aead-auth-failed',
  );

  // Cross-epoch swap (different snapshotEpoch) -> :snapshot-v2/aead-auth-failed
  await assert.rejects(
    () => decryptPrivatePageBlock(key, sealed.cipherCid, sealed.cipherBlockBytes, { ...ctx, snapshotEpoch: 12n }),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':snapshot-v2/aead-auth-failed',
  );

  // Wrong key -> :snapshot-v2/aead-auth-failed
  await assert.rejects(
    () => decryptPrivatePageBlock(wrongKey, sealed.cipherCid, sealed.cipherBlockBytes, ctx),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':snapshot-v2/aead-auth-failed',
  );

  // 1-bit ciphertext tamper re-wrapped under fresh cipherCid -> GCM tag fails with :snapshot-v2/aead-auth-failed
  const tamperedCt = sealed.envelope.ciphertext.slice();
  tamperedCt[0] ^= 0x01;
  const tamperedEnv = { ...sealed.envelope, ciphertext: tamperedCt };
  const { cid: tamperedCid, raw: tamperedRaw } = encodeDagCborBlock(tamperedEnv);
  await assert.rejects(
    () => decryptPrivatePageBlock(key, tamperedCid, tamperedRaw, ctx),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':snapshot-v2/aead-auth-failed',
  );

  // 1-bit raw cipher block corruption without updating cipherCid -> :block/cid-mismatch
  const corruptedBlock = sealed.cipherBlockBytes.slice();
  corruptedBlock[corruptedBlock.length - 1] ^= 0x01;
  await assert.rejects(
    () => decryptPrivatePageBlock(key, sealed.cipherCid, corruptedBlock, ctx),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':block/cid-mismatch',
  );
});

test('Per-page AEAD: dual integrity catches plaintext CID mismatch even with a valid GCM tag', async () => {
  const key = makeKey(3);
  const honestPlain = encodeUtf8('honest-plaintext-block');
  const forgedPlain = encodeUtf8('forged-plaintext-block');
  const { cid: honestCid } = encodeRawBlock(honestPlain);
  const ctx = {
    snapshotEpoch: 1n,
    viewKind: 'paged-csr' as const,
    pageIndex: 0n,
    plaintextCid: honestCid,
  };

  // Simulate a compromised writer holding the key encrypting forgedPlain under honestCid's AAD
  const nonce = new Uint8Array(12);
  globalThis.crypto.getRandomValues(nonce);
  const aad = buildSnapshotPageAad(ctx);
  const cryptoKey = await globalThis.crypto.subtle.importKey('raw', key, { name: 'AES-GCM' }, false, ['encrypt']);
  const ctBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: 128 },
    cryptoKey,
    forgedPlain,
  );

  // GCM auth tag passes, but second-stage verifyBlock(honestCid, forgedPlain) MUST fail closed!
  await assert.rejects(
    () =>
      decryptSnapshotPageAead(
        key,
        { algorithm: 'AES-256-GCM', nonce, aad, ciphertext: new Uint8Array(ctBuf) },
        ctx,
      ),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':block/cid-mismatch',
  );
});

test('Private CARv2 packaging: server-side :opaque-unordered refusal, zero plaintext leak, & partial-range authorized client read', async () => {
  const key = makeKey(42);
  const { schemaCid, entities, edges } = makeDataset(400);

  const sealedA = await sealPrivateSnapshotV2({
    keyBytes32: key,
    snapshotEpoch: 9n,
    oacSchemaCid: schemaCid,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true, prollyPageSize: 32, columnPageSize: 64, csrPageSize: 128 },
  });
  const sealedB = await sealPrivateSnapshotV2({
    keyBytes32: key,
    snapshotEpoch: 9n,
    oacSchemaCid: schemaCid,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true, prollyPageSize: 32, columnPageSize: 64, csrPageSize: 128 },
  });

  // Non-convergent archive sealing: identical input -> distinct manifest & every cipher-block CID differs!
  assert.notEqual(sealedA.manifestCid, sealedB.manifestCid);
  assert.equal(sealedA.directory.length, sealedB.directory.length);
  for (let i = 0; i < sealedA.directory.length; i++) {
    assert.notEqual(sealedA.directory[i].cipherCid, sealedB.directory[i].cipherCid);
  }

  // Manifest enforces per-page AES-256-GCM, convergentForbidden=true, comparator=:opaque-unordered
  assert.equal(sealedA.manifest.encryption.mode, 'per-page-aead-aes-256-gcm');
  assert.equal(sealedA.manifest.encryption.convergentForbidden, true);
  assert.equal(sealedA.manifest.views.prollySelective.comparator, ':opaque-unordered');

  // Verify ZERO plaintext entity names leak anywhere in the CARv2 archive bytes
  const rawAscii = new TextDecoder('latin1').decode(sealedA.carv2.archiveBytes);
  assert.equal(rawAscii.includes('secret.mod.0001'), false, 'plaintext entity name must not appear in encrypted CARv2');
  assert.equal(rawAscii.includes('private/vault/mod-42'), false, 'plaintext relPath must not appear in encrypted CARv2');

  // Server-side unauthenticated reader MUST refuse ordered range queries fail-closed
  const serverView = await openPrivateSnapshotServerView(sealedA.carv2.archiveBytes);
  assert.throws(
    () => serverView.rangeScanByteSize(1000n, 5000n),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':kotobase.storage/opaque-unordered-range-refused',
  );
  // Plain unauthenticated SnapshotV2Reader also refuses range scan fail-closed
  const plainReader = openSnapshotV2(sealedA.carv2.archiveBytes);
  assert.throws(
    () => plainReader.rangeScanByteSize(1000n, 5000n),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':kotobase.storage/opaque-unordered-range-refused',
  );

  // Authorized key-holding client fetches and decrypts ONLY touched pages over MemoryRangeReader (Sync/Async)
  const rangeReader = new MemoryRangeReader(sealedA.carv2.archiveBytes);
  const client = await openPrivateSnapshotV2(rangeReader, key);

  // 1. Point lookup decrypts only a tiny fraction of all encrypted pages
  client.resetReadStats();
  const hit = await client.pointLookup(250n);
  const ptStats = client.readStats();
  assert.ok(hit !== null);
  assert.equal(hit.entity.eid, 250n);
  assert.equal(hit.entity.name, 'secret.mod.0250');
  assert.equal(hit.entity.byteSize, 25_000n);
  assert.ok(
    ptStats.pagesDecrypted < ptStats.totalEncryptedPages * 0.15,
    `expected < 15% of encrypted pages decrypted on point lookup, got ${ptStats.pagesDecrypted}/${ptStats.totalEncryptedPages}`,
  );

  // 2. Column DAG zone-map range scan decrypts only overlapping row groups & 2 columns
  client.resetReadStats();
  const rangeHits = await client.rangeScanByteSize(30_000n, 31_000n, { preferColumnZoneMap: true });
  const rangeStats = client.readStats();
  assert.equal(rangeHits.length, 10); // eids 300..309
  assert.equal(rangeHits[0].eid, 300n);
  assert.equal(rangeHits[9].eid, 309n);
  assert.ok(
    rangeStats.pagesDecrypted < rangeStats.totalEncryptedPages * 0.15,
    `expected < 15% of encrypted pages decrypted on zone-map range scan, got ${rangeStats.pagesDecrypted}/${rangeStats.totalEncryptedPages}`,
  );

  // 3. Paged CSR 2-hop traversal decrypts only CSR root + touched CSR adjacency page
  client.resetReadStats();
  const hops = await client.traverse2Hop(100n, ':kotoba/requires');
  const csrStats = client.readStats();
  assert.deepEqual(hops, [101n, 102n, 103n, 104n]);
  assert.ok(csrStats.pagesDecrypted <= 4, `expected <= 4 CSR pages decrypted, got ${csrStats.pagesDecrypted}`);

  // 4. Column projection returns all 400 rows with exact types
  const projected = await client.projectColumns();
  assert.equal(projected.length, 400);
  assert.equal(projected[0].name, 'secret.mod.0001');
  assert.equal(projected[399].byteSize, 40_000n);
});
