import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { rawCid } from '../src/cid.mts';
import { CarV2Reader } from '../src/snapshot-v2/index.mts';
import {
  HOZON_ATTACHMENT_INDEX_SQL_COLUMNS,
  HOZON_MANIFEST_SCHEMA,
  MAIL_MESSAGE_INDEX_SQL_COLUMNS,
  MailSnapshotBridgeError,
  openB2MailPrivateSnapshot,
  type SealedMailPartEnvelope,
} from '../src/mail-snapshot-bridge.mts';
import {
  MailHozonAdapterError,
  OTEGAMI_BUNDLE_SCHEMA,
  assertNoSecretArgv,
  assertNoSecretLeakage,
  createReadOnlyR2S3Bucket,
  createWranglerReadOnlyR2Bucket,
  executeMailHozonSync,
  planMailHozonSync,
  probeCredentialReadiness,
  resolveB2CredentialHandle,
  resolvePageKeyHandle,
  validateCredentialHandle,
} from '../src/mail-hozon-adapter.mts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI_PATH = path.join(REPO_ROOT, 'scripts/mail-b2-sync.mts');

// ── Synthetic X25519 + HKDF-SHA256 + AES-256-GCM Helpers ─────────────────────

const ENVELOPE_VERSION = 1;

function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

function unb64url(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, 'base64url'));
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function hkdfSha256(ikm: Uint8Array, info: Uint8Array, len: number): Uint8Array {
  const prk = crypto.createHmac('sha256', Buffer.alloc(32)).update(ikm).digest();
  const blocks: Buffer[] = [];
  let prev = Buffer.alloc(0);
  let done = 0;
  let counter = 1;
  while (done < len) {
    const h = crypto.createHmac('sha256', prk);
    h.update(Buffer.concat([prev, info, Buffer.from([counter])]));
    prev = h.digest();
    blocks.push(prev);
    done += prev.length;
    counter += 1;
  }
  return new Uint8Array(Buffer.concat(blocks).subarray(0, len));
}

function chunkNonce(epoch: number, index: number): Uint8Array {
  const out = new Uint8Array(12);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, epoch, false);
  dv.setUint32(4, Math.floor(index / 4294967296), false);
  dv.setUint32(8, index % 4294967296, false);
  return out;
}

function chunkAad(id: string, epoch: number, index: number, chunks: number): Buffer {
  return Buffer.from(`kotoba/envelope|${ENVELOPE_VERSION}|${id}|${epoch}|${index}|${chunks}`, 'utf8');
}

function wrapAad(id: string, recipientId: string): Buffer {
  return Buffer.from(`kotoba/envelope/wrap|${ENVELOPE_VERSION}|${id}|${recipientId}`, 'utf8');
}

function x25519Keypair(): { privateKey: crypto.KeyObject; publicKeyRaw: Uint8Array; privDerHex: string } {
  const pair = crypto.generateKeyPairSync('x25519');
  const spki = pair.publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  const pkcs8 = pair.privateKey.export({ format: 'der', type: 'pkcs8' }) as Buffer;
  return {
    privateKey: pair.privateKey,
    publicKeyRaw: new Uint8Array(spki.subarray(12)),
    privDerHex: pkcs8.toString('hex'),
  };
}

function x25519PublicFromRaw(raw: Uint8Array): crypto.KeyObject {
  const der = Buffer.concat([Buffer.from('302a300506032b656e032100', 'hex'), Buffer.from(raw)]);
  return crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
}

function sealPart(
  objectId: string,
  plaintext: Uint8Array,
  recipientId: string,
  recipientPubRaw: Uint8Array,
  chunkBytes = 1024 * 1024,
): { envelope: SealedMailPartEnvelope; chunks: Uint8Array[] } {
  const slices: Uint8Array[] = [];
  if (plaintext.length === 0) slices.push(new Uint8Array(0));
  else {
    for (let i = 0; i < plaintext.length; i += chunkBytes) {
      slices.push(plaintext.subarray(i, Math.min(plaintext.length, i + chunkBytes)));
    }
  }
  const contentKey = crypto.randomBytes(32);
  const sealedChunks: Uint8Array[] = [];
  for (let i = 0; i < slices.length; i++) {
    const cipher = crypto.createCipheriv('aes-256-gcm', contentKey, chunkNonce(0, i), { authTagLength: 16 });
    cipher.setAAD(chunkAad(objectId, 0, i, slices.length));
    const ct = Buffer.concat([cipher.update(slices[i]), cipher.final(), cipher.getAuthTag()]);
    sealedChunks.push(new Uint8Array(ct));
  }
  const eph = x25519Keypair();
  const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: x25519PublicFromRaw(recipientPubRaw) });
  const info = Buffer.concat([Buffer.from('kotoba/envelope/v1 wrap', 'utf8'), eph.publicKeyRaw, recipientPubRaw]);
  const wrapKey = hkdfSha256(new Uint8Array(shared), info, 32);
  const iv = crypto.randomBytes(12);
  const wrapper = crypto.createCipheriv('aes-256-gcm', wrapKey, iv, { authTagLength: 16 });
  wrapper.setAAD(wrapAad(objectId, recipientId));
  const wrapped = Buffer.concat([wrapper.update(contentKey), wrapper.final(), wrapper.getAuthTag()]);
  const envelope: SealedMailPartEnvelope = {
    'envelope/id': objectId,
    'envelope/version': 1,
    'envelope/alg': 'aes-256-gcm',
    'envelope/kdf': 'hkdf-sha256',
    'envelope/kem': 'x25519',
    'envelope/chunk-bytes': chunkBytes,
    'envelope/chunks': sealedChunks.length,
    'envelope/nonce-epoch': 0,
    'envelope/recipients': [{
      'recipient/id': recipientId,
      'recipient/kind': 'did',
      'recipient/pub': b64url(recipientPubRaw),
      'recipient/ephemeral-pub': b64url(eph.publicKeyRaw),
      'recipient/iv': b64url(iv),
      'recipient/wrapped': b64url(wrapped),
    }],
  };
  return { envelope, chunks: sealedChunks };
}

function openPart(
  envelope: SealedMailPartEnvelope,
  recipientId: string,
  recipientPrivateKey: crypto.KeyObject,
  chunks: readonly Uint8Array[],
): Uint8Array {
  const entry = envelope['envelope/recipients'].find((r) => r['recipient/id'] === recipientId);
  assert.ok(entry, 'recipient entry must exist');
  const ephPub = unb64url(entry['recipient/ephemeral-pub']);
  const recipPub = unb64url(entry['recipient/pub']);
  const shared = crypto.diffieHellman({ privateKey: recipientPrivateKey, publicKey: x25519PublicFromRaw(ephPub) });
  const info = Buffer.concat([Buffer.from('kotoba/envelope/v1 wrap', 'utf8'), ephPub, recipPub]);
  const wrapKey = hkdfSha256(new Uint8Array(shared), info, 32);
  const wrapped = unb64url(entry['recipient/wrapped']);
  const unwrap = crypto.createDecipheriv('aes-256-gcm', wrapKey, unb64url(entry['recipient/iv']), { authTagLength: 16 });
  unwrap.setAAD(wrapAad(envelope['envelope/id'], recipientId));
  unwrap.setAuthTag(wrapped.subarray(wrapped.length - 16));
  const contentKey = Buffer.concat([unwrap.update(wrapped.subarray(0, wrapped.length - 16)), unwrap.final()]);

  const parts: Uint8Array[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const dec = crypto.createDecipheriv('aes-256-gcm', contentKey, chunkNonce(envelope['envelope/nonce-epoch'], i), { authTagLength: 16 });
    dec.setAAD(chunkAad(envelope['envelope/id'], envelope['envelope/nonce-epoch'], i, envelope['envelope/chunks']));
    dec.setAuthTag(c.subarray(c.length - 16));
    parts.push(new Uint8Array(Buffer.concat([dec.update(c.subarray(0, c.length - 16)), dec.final()])));
  }
  return concatBytes(parts);
}

function sanitizePathSegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 96);
  return cleaned.length > 0 && cleaned !== '.' && cleaned !== '..' ? cleaned : 'item';
}

function makeSyntheticIngestFixture(baseDir: string, recipientPubRaw: Uint8Array, envSchema: 'awai-email-inbound.v1' | 'kotoba/envelope/v1' = 'awai-email-inbound.v1') {
  const recipientId = 'did:key:z6MkSyntheticAwaiOwner';
  const account = 'personal';
  const inboxId = 'inbox_gws_personal';
  const receivedAt = '2026-12-29T05:10:00.000Z';
  const SUBJECT = 'SYNTH_SECRET_SUBJECT_FALCON_4242';
  const BODY = 'SYNTH_SECRET_BODY_DOLPHIN_8181';
  const FROM_ADDR = 'vip-sender@private-bank.example';
  const TO_ADDR = 'owner-mailbox@private.example';
  const SENDER_DOMAIN = 'private-bank.example';
  const ATTACH_SECRET = 'SYNTH_HOZON_PDF_PAYLOAD_7711';
  const ATTACH_FILENAME = 'secret-invoice-2026.pdf';
  const DRIVE_SECRET = 'SYNTH_DRIVE_CONTRACT_BYTES_9900';

  const eml = `From: VIP <${FROM_ADDR}>\r\nTo: ${TO_ADDR}\r\nSubject: ${SUBJECT}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${BODY}\r\n`;
  const rawBytes = new TextEncoder().encode(eml);
  const plaintextDigest = sha256Hex(rawBytes);
  const shortId = plaintextDigest.slice(0, 16);
  const objectId = `mail:${inboxId}:${receivedAt}:${shortId}`;

  const rawSealed = sealPart(`${objectId}:raw`, rawBytes, recipientId, recipientPubRaw);
  const parsedEdn = `{:mail-relay.store/schema "mail-relay.store.v1" :mail-relay.store/plaintext-digest "${plaintextDigest}" :mail-relay.store/parts {:subject "${SUBJECT}" :text "${BODY}"}}`;
  const parsedSealed = sealPart(`${objectId}:parsed`, new TextEncoder().encode(parsedEdn), recipientId, recipientPubRaw);
  const rawCipherConcat = concatBytes(rawSealed.chunks);
  const ciphertextDigest = sha256Hex(rawCipherConcat);
  const cid = rawCid(rawCipherConcat);

  const otegamiBundle = {
    schema: OTEGAMI_BUNDLE_SCHEMA,
    relayCompatSchema: 'awai-email-inbound.v1',
    storeSchema: 'mail-relay.store.v1',
    snapshotCompat: 'b2-snapshot-v2',
    account,
    inboxId,
    messageDigestId: plaintextDigest,
    shortId,
    sourceMessageId: 'gws-msg-private-001',
    threadKey: 'thr_synth_001',
    receivedAt,
    custody: 'self',
    cidCovers: 'ciphertext',
    ciphertextDigest,
    cid,
    sizeBytes: rawBytes.length,
    objectKeys: {
      raw: `mail/${inboxId}/${shortId}/raw`,
      parsed: `mail/${inboxId}/${shortId}/parsed`,
      envelope: `mail/${inboxId}/${shortId}/envelope.json`,
      index: `index/${inboxId}/${shortId}`,
    },
    envelope: {
      raw: rawSealed.envelope,
      parsed: parsedSealed.envelope,
      schema: envSchema,
      custody: 'self',
      cidCovers: 'ciphertext',
      storeSchema: 'mail-relay.store.v1',
    },
    rawChunksBase64url: rawSealed.chunks.map(b64url),
    parsedChunksBase64url: parsedSealed.chunks.map(b64url),
    clearIndex: {
      id: shortId,
      inbox: inboxId,
      account,
      senderDomain: SENDER_DOMAIN,
      receivedAt,
      size: rawBytes.length,
      ciphertextDigest,
      cid,
      custody: 'self',
      sealed: true,
    },
    attachmentIds: ['att_001', 'att_meta_002'],
  };

  // Sealed Gmail attachment (spans >= 2 chunks at chunkBytes=64)
  const attBytes = new TextEncoder().encode(`%PDF-1.7\n${ATTACH_SECRET}\n${'A'.repeat(64)}\n`);
  const attSha = sha256Hex(attBytes);
  const attEnvId = `hozon:${account}:${shortId}:att_001`;
  const attSealed = sealPart(attEnvId, attBytes, recipientId, recipientPubRaw, 64);
  const attCipherConcat = concatBytes(attSealed.chunks);
  const attCipherDigest = sha256Hex(attCipherConcat);
  const attCid = rawCid(attCipherConcat);
  const attManifest = {
    schema: HOZON_MANIFEST_SCHEMA,
    attachmentId: 'att_001',
    source: 'gmail-attachment',
    account,
    sha256: attSha,
    mimeType: 'application/pdf',
    sizeBytes: attBytes.length,
    sealedRef: `hozon://${account}/${shortId}/att_001#cid:${attCid}`,
    sourceMessageDigest: plaintextDigest,
    ciphertextDigest: attCipherDigest,
    cid: attCid,
    envelopeId: attEnvId,
  };

  // Sealed Drive file (contains ':' in attachmentId -> exercises sanitizePathSegment!)
  const driveBytes = new TextEncoder().encode(DRIVE_SECRET);
  const driveSha = sha256Hex(driveBytes);
  const driveSourceDigest = sha256Hex(new TextEncoder().encode(`gdrive:${account}:drv_file_99`));
  const driveId = 'gdrive:drv_file_99';
  const driveEnvId = `hozon:${account}:drive:drv_file_99`;
  const driveSealed = sealPart(driveEnvId, driveBytes, recipientId, recipientPubRaw);
  const driveCipherConcat = concatBytes(driveSealed.chunks);
  const driveCipherDigest = sha256Hex(driveCipherConcat);
  const driveCid = rawCid(driveCipherConcat);
  const driveManifest = {
    schema: HOZON_MANIFEST_SCHEMA,
    attachmentId: driveId,
    source: 'drive-file',
    account,
    sha256: driveSha,
    mimeType: 'application/octet-stream',
    sizeBytes: driveBytes.length,
    sealedRef: `hozon://${account}/drive/drv_file_99#cid:${driveCid}`,
    sourceMessageDigest: driveSourceDigest,
    ciphertextDigest: driveCipherDigest,
    cid: driveCid,
    envelopeId: driveEnvId,
    modifiedAt: '2026-12-29T04:55:00.000Z',
  };

  // Metadata-only Gmail attachment stub
  const metaManifest = {
    schema: HOZON_MANIFEST_SCHEMA,
    attachmentId: 'att_meta_002',
    source: 'gmail-attachment',
    account,
    sha256: sha256Hex(new TextEncoder().encode('meta-only-digest-seed')),
    mimeType: 'text/plain',
    sizeBytes: 2048,
    sealedRef: `hozon://meta/${account}/${shortId}/att_meta_002`,
    sourceMessageDigest: plaintextDigest,
    ciphertextDigest: null,
    cid: null,
    envelopeId: null,
  };

  const otegamiDir = path.join(baseDir, 'otegami');
  const hozonDir = path.join(baseDir, 'hozon');
  fs.mkdirSync(otegamiDir, { recursive: true });
  fs.mkdirSync(hozonDir, { recursive: true });
  fs.writeFileSync(path.join(otegamiDir, 'bundles.json'), `${JSON.stringify([otegamiBundle], null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(hozonDir, 'manifests.json'), `${JSON.stringify([attManifest, driveManifest, metaManifest], null, 2)}\n`, 'utf8');

  const writeSealed = (artId: string, envObj: SealedMailPartEnvelope, chunks: Uint8Array[]) => {
    const dir = path.join(hozonDir, 'sealed', account, sanitizePathSegment(artId), 'chunks');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '..', 'envelope.json'), `${JSON.stringify(envObj, null, 2)}\n`, 'utf8');
    chunks.forEach((c, idx) => fs.writeFileSync(path.join(dir, `${idx}.bin`), c));
  };
  writeSealed('att_001', attSealed.envelope, attSealed.chunks);
  writeSealed(driveId, driveSealed.envelope, driveSealed.chunks);

  return {
    recipientId,
    otegamiBundle,
    rawBytes,
    attBytes,
    driveBytes,
    shortId,
    plaintextDigest,
    attSha,
    driveSha,
    forbiddenMarkers: [
      SUBJECT, BODY, FROM_ADDR, TO_ADDR, SENDER_DOMAIN,
      'gws-msg-private-001', ATTACH_SECRET, ATTACH_FILENAME, DRIVE_SECRET,
      attSha, driveSha, plaintextDigest,
    ],
  };
}

function makeBytesRangeFetch(packCid: string, archiveBytes: Uint8Array) {
  const b2 = {
    endpoint: 'https://s3.us-west-004.backblazeb2.com',
    bucket: 'yataverse-blocks',
    prefix: 'ipld/',
    keyId: 'test-b2-key',
    secret: 'test-b2-secret',
    region: 'us-west-004',
  };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const expected = `/${b2.bucket}/${b2.prefix}snapshot-v2-private-packs/${packCid}`;
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (decodeURIComponent(new URL(url).pathname) !== expected) return new Response('missing', { status: 404 });
    if (method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-length': String(archiveBytes.length) } });
    const range = new Headers(init?.headers as HeadersInit | undefined).get('range');
    if (range) {
      const m = /^bytes=(\d+)-(\d+)$/.exec(range);
      if (m) {
        const s = Number(m[1]);
        const e = Math.min(archiveBytes.length - 1, Number(m[2]));
        const slice = archiveBytes.subarray(s, e + 1);
        return new Response(slice.slice() as BodyInit, { status: 206, headers: { 'content-length': String(slice.length) } });
      }
    }
    return new Response(archiveBytes.slice() as BodyInit, { status: 200 });
  }) as unknown as typeof fetch;
  return { b2, fetchFn };
}

// ── Tests ────────────────────────────────────────────────────────────────────

test('google-workspace-ingest#6 bundle + Hozon manifests round-trip to snapshot-v2 CARv2 & Ontology SQL with zero plaintext leak', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-b2-sync-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const recipient = x25519Keypair();
  const pageKey = new Uint8Array(crypto.randomBytes(32));
  const fixture = makeSyntheticIngestFixture(tmpDir, recipient.publicKeyRaw, 'kotoba/envelope/v1');
  const outCarPath = path.join(tmpDir, 'out', 'mail-hozon.car');
  const outReceiptPath = path.join(tmpDir, 'out', 'receipt.json');
  const allForbidden = [
    ...fixture.forbiddenMarkers,
    Buffer.from(pageKey).toString('hex'),
    recipient.privDerHex,
  ];
  // `sourceMessageDigest` (equal to `plaintextDigest` in google-workspace-ingest#6)
  // is an explicit Hozon correlation metadata field in clear plan/SQL rows, while
  // still encrypted inside per-page AES-256-GCM CARv2 bytes (checked via allForbidden).
  const planForbidden = allForbidden.filter((m) => m !== fixture.plaintextDigest);

  // Phase 1: VALIDATE_ONLY
  const plan = await planMailHozonSync({
    ingestDir: tmpDir,
    targetMode: 'local-car',
    snapshotEpoch: 3n,
    forbiddenPlaintextMarkers: planForbidden,
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.executionMode, 'VALIDATE_ONLY');
  assert.equal(plan.mailCount, 1);
  assert.equal(plan.hozonCount, 3);
  assert.equal(plan.hozonSealedCount, 2);
  assert.equal(plan.hozonMetaOnlyCount, 1);
  assert.equal(plan.payloadRetentionMode, 'ciphertext-only');
  assert.equal(plan.commercialOk, false);
  assert.equal(plan.fullTextBytesHeld, 0);
  assert.equal(plan.b2BackedOnly, true);
  assert.equal(plan.r2Used, false);
  assert.equal(plan.mailCiphertextRefs[0].envelopeSchema, 'kotoba/envelope/v1');
  assert.match(plan.validationDigest, /^[0-9a-f]{64}$/);

  // Phase 2: VALIDATE_AND_EXECUTE (local-car)
  const receipt = await executeMailHozonSync({
    ingestDir: tmpDir,
    targetMode: 'local-car',
    outCarPath,
    outReceiptPath,
    expectedValidationDigest: plan.validationDigest,
    pageKeyBytes32: pageKey,
    snapshotEpoch: 3n,
    archivedAt: '2026-12-29T08:00:00.000Z',
    forbiddenPlaintextMarkers: planForbidden,
  });
  assert.equal(receipt.ok, true);
  assert.equal(receipt.executionMode, 'VALIDATE_AND_EXECUTE');
  assert.equal(receipt.readbackSha256Verified, true);
  assert.equal(receipt.messageCount, 1);
  assert.equal(receipt.hozonCount, 3);
  assert.equal(receipt.fullTextBytesHeld, 0);
  assert.equal(receipt.commercialOk, false);
  assert.equal(receipt.b2BackedOnly, true);
  assert.equal(receipt.r2Used, false);
  assert.equal(receipt.pagesDecryptedOnOpen, 0);
  assert.equal(Number(receipt.verificationSql?.rows[0]?.messageCount), 1);
  assert.equal(Number(receipt.hozonVerificationSql?.rows[0]?.hozonCount), 3);

  // Raw CARv2 bytes on disk must match archiveSha256 and contain ZERO forbidden markers.
  const carBytes = new Uint8Array(fs.readFileSync(outCarPath));
  assert.equal(sha256Hex(carBytes), receipt.archiveSha256);
  const carv2 = new CarV2Reader(carBytes);
  assert.equal(carv2.roots[0], receipt.packCid);
  const latin1 = new TextDecoder('latin1').decode(carBytes);
  for (const marker of allForbidden) {
    assert.equal(latin1.includes(marker), false, `CARv2 leaked marker: ${marker.slice(0, 12)}`);
  }

  // Open lazily and verify mail + Hozon SQL tables and X25519 client-side decrypt.
  const range = makeBytesRangeFetch(receipt.packCid, carBytes);
  const handle = await openB2MailPrivateSnapshot(
    { packCid: receipt.packCid, packBytes: carBytes.length },
    { pageKeyBytes32: pageKey, b2: range.b2, fetchFn: range.fetchFn },
  );
  assert.equal(handle.stats().pagesDecrypted, 0);

  const mailSql = await handle.executeSql('SELECT * FROM mail_message_index ORDER BY eid ASC');
  assert.equal(mailSql.rowCount, 1);
  assert.deepEqual(new Set(Object.keys(mailSql.rows[0])), new Set(MAIL_MESSAGE_INDEX_SQL_COLUMNS));
  assert.equal(mailSql.rows[0].envelopeSchema, 'kotoba/envelope/v1');
  assert.equal(Object.hasOwn(mailSql.rows[0], 'senderDomain'), false);
  assert.equal(Object.hasOwn(mailSql.rows[0], 'sourceMessageId'), false);

  const hozonSql = await handle.executeSql('SELECT * FROM hozon_attachment_index ORDER BY eid ASC');
  assert.equal(hozonSql.rowCount, 3);
  assert.deepEqual(new Set(Object.keys(hozonSql.rows[0])), new Set(HOZON_ATTACHMENT_INDEX_SQL_COLUMNS));
  const byId = new Map(hozonSql.rows.map((r) => [String(r.attachmentId), r]));
  assert.equal(byId.get('att_001')?.hasSealedChunks, true);
  assert.ok(Number(byId.get('att_001')?.chunkCount) >= 2);
  assert.equal(Number(byId.get('att_001')?.fullTextBytesHeld), 0);
  assert.equal(byId.get('gdrive:drv_file_99')?.hasSealedChunks, true);
  assert.equal(byId.get('att_meta_002')?.hasSealedChunks, false);
  assert.equal(byId.get('att_meta_002')?.ciphertextCid, null);
  assert.equal(byId.get('att_meta_002')?.b2BackedOnly, true);
  assert.equal(byId.get('att_meta_002')?.r2Used, false);

  // Ensure plaintext digest `sha256` from manifest was NOT leaked into SQL rows.
  const hozonSqlJson = JSON.stringify(hozonSql.rows, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  assert.equal(hozonSqlJson.includes(fixture.attSha), false);
  assert.equal(hozonSqlJson.includes(fixture.driveSha), false);

  // Byte-exact decrypt of mail + sealed Hozon artifacts.
  const mailBundle = await handle.readSealedBundle(1n);
  assert.ok(mailBundle);
  const openedMail = openPart(mailBundle.envelope.raw, fixture.recipientId, recipient.privateKey, mailBundle.rawChunks);
  assert.deepEqual(openedMail, fixture.rawBytes);

  const attRow = byId.get('att_001')!;
  const attArt = await handle.readHozonArtifact(BigInt(attRow.eid as number | bigint));
  assert.ok(attArt && attArt.envelope);
  const openedAtt = openPart(attArt.envelope, fixture.recipientId, recipient.privateKey, attArt.sealedChunks);
  assert.deepEqual(openedAtt, fixture.attBytes);

  const driveRow = byId.get('gdrive:drv_file_99')!;
  const driveArt = await handle.readHozonArtifact(BigInt(driveRow.eid as number | bigint));
  assert.ok(driveArt && driveArt.envelope);
  const openedDrive = openPart(driveArt.envelope, fixture.recipientId, recipient.privateKey, driveArt.sealedChunks);
  assert.deepEqual(openedDrive, fixture.driveBytes);

  const metaRow = byId.get('att_meta_002')!;
  const metaArt = await handle.readHozonArtifact(BigInt(metaRow.eid as number | bigint));
  assert.ok(metaArt);
  assert.equal(metaArt.envelope, null);
  assert.equal(metaArt.sealedChunks.length, 0);

  // Memory mode also succeeds cleanly.
  const memPlan = await planMailHozonSync({ ingestDir: tmpDir, targetMode: 'memory', snapshotEpoch: 1n });
  const memReceipt = await executeMailHozonSync({
    ingestDir: tmpDir,
    targetMode: 'memory',
    expectedValidationDigest: memPlan.validationDigest,
    pageKeyBytes32: pageKey,
    snapshotEpoch: 1n,
  });
  assert.equal(memReceipt.ok, true);
  assert.equal(memReceipt.pinReceipt.verifiedReadback, true);
});

test('scripts/mail-b2-sync.mts subprocess E2E: --plan -> --execute -> --verify-car', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-b2-cli-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const recipient = x25519Keypair();
  makeSyntheticIngestFixture(tmpDir, recipient.publicKeyRaw);
  const keyFile = path.join(tmpDir, 'page-key.hex');
  fs.writeFileSync(keyFile, `${crypto.randomBytes(32).toString('hex')}\n`, { mode: 0o600 });
  const outCar = path.join(tmpDir, 'pack.car');
  const outReceipt = path.join(tmpDir, 'sync-receipt.json');

  const planOut = execFileSync(process.execPath, [
    CLI_PATH, '--plan', '--ingest-dir', tmpDir, '--target-mode', 'local-car', '--out-car', outCar,
  ], { encoding: 'utf8' });
  const plan = JSON.parse(planOut) as { ok: boolean; validationDigest: string; mailCount: number; hozonCount: number };
  assert.equal(plan.ok, true);
  assert.equal(plan.mailCount, 1);
  assert.equal(plan.hozonCount, 3);

  const execOut = execFileSync(process.execPath, [
    CLI_PATH, '--execute', '--ingest-dir', tmpDir,
    '--target-mode', 'local-car', '--out-car', outCar, '--out-receipt', outReceipt,
    '--validation-digest', plan.validationDigest,
    '--page-key-handle', `file://${keyFile}`,
  ], { encoding: 'utf8' });
  const receipt = JSON.parse(execOut) as { ok: boolean; archiveSha256: string; fullTextBytesHeld: number };
  assert.equal(receipt.ok, true);
  assert.equal(receipt.fullTextBytesHeld, 0);

  const verifyOut = execFileSync(process.execPath, [
    CLI_PATH, '--verify-car', outCar,
    '--expected-sha256', receipt.archiveSha256,
    '--page-key-handle', `file://${keyFile}`,
    '--sql', 'SELECT attachmentId, source, hasSealedChunks, fullTextBytesHeld FROM hozon_attachment_index ORDER BY eid ASC',
  ], { encoding: 'utf8' });
  const verified = JSON.parse(verifyOut) as { ok: boolean; rowCount: number; pagesDecryptedOnOpen: number };
  assert.equal(verified.ok, true);
  assert.equal(verified.rowCount, 3);
  assert.equal(verified.pagesDecryptedOnOpen, 0);
});

test('read-only R2 S3 SigV4 pagination & endpoint guards + Wrangler explicit-locator guard', async () => {
  const seenMethods: string[] = [];
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    seenMethods.push((init?.method ?? 'GET').toUpperCase());
    if (url.searchParams.get('list-type') === '2') {
      if (!url.searchParams.get('continuation-token')) {
        return new Response(
          '<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>tok2</NextContinuationToken><Contents><Key>index/inbox_a/m1</Key></Contents></ListBucketResult>',
          { status: 200 },
        );
      }
      return new Response(
        '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>index/inbox_a/m2</Key></Contents></ListBucketResult>',
        { status: 200 },
      );
    }
    if (url.pathname.endsWith('/index/inbox_a/m1')) return new Response('ok-bytes', { status: 200 });
    return new Response('missing', { status: 404 });
  }) as unknown as typeof fetch;

  const bucket = createReadOnlyR2S3Bucket({
    endpoint: 'https://4da88288dc30d9ee257f319d3c33ecf0.r2.cloudflarestorage.com',
    bucket: 'itonami-mail-relay',
    accessKeyId: 'AKIA_TEST_READONLY',
    secretAccessKey: 'SECRET_TEST_READONLY',
    fetchFn: mockFetch,
  });
  const keys = await bucket.listKeys('index/inbox_a/');
  assert.deepEqual(keys, ['index/inbox_a/m1', 'index/inbox_a/m2']);
  assert.equal(new TextDecoder().decode((await bucket.getBytes('index/inbox_a/m1'))!), 'ok-bytes');
  assert.equal(await bucket.getBytes('index/inbox_a/missing'), null);
  assert.deepEqual([...new Set(seenMethods)], ['GET']);

  // Endpoint & key guards.
  assert.throws(
    () => createReadOnlyR2S3Bucket({ endpoint: 'https://s3.us-west-004.backblazeb2.com', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's' }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-invalid-r2-endpoint',
  );
  assert.throws(
    () => createReadOnlyR2S3Bucket({ endpoint: 'http://acct.r2.cloudflarestorage.com', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's' }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-insecure-r2-endpoint',
  );
  assert.throws(
    () => createReadOnlyR2S3Bucket({ endpoint: 'https://gftd.r2.cloudflarestorage.com', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's' }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-forbidden-host',
  );
  await assert.rejects(
    () => bucket.getBytes('index/j@email.awai.network/m1'),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-invalid-r2-key',
  );

  // Wrangler read-only bucket refuses unenumerated prefix scans.
  const wranglerEmpty = createWranglerReadOnlyR2Bucket({ locators: [] });
  await assert.rejects(
    () => wranglerEmpty.listKeys('index/'),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'r2-wrangler-list-unsupported',
  );
});

test('fail-closed refusal matrix for digest mismatch, plaintext leaks, commercialOk, live-b2 guards, and argv secrets', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-b2-guard-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const recipient = x25519Keypair();
  const fixture = makeSyntheticIngestFixture(tmpDir, recipient.publicKeyRaw);
  const outCar = path.join(tmpDir, 'must-not-exist.car');

  // 1. Missing / wrong validationDigest writes zero files.
  await assert.rejects(
    () => executeMailHozonSync({ ingestDir: tmpDir, targetMode: 'local-car', outCarPath: outCar, syntheticEphemeralKey: true }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-validation-digest-required',
  );
  await assert.rejects(
    () => executeMailHozonSync({
      ingestDir: tmpDir,
      targetMode: 'local-car',
      outCarPath: outCar,
      expectedValidationDigest: '0'.repeat(64),
      syntheticEphemeralKey: true,
    }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-validation-digest-mismatch',
  );
  assert.equal(fs.existsSync(outCar), false);

  // 2. Plaintext fields inside otegami bundle refused.
  for (const field of ['subject', 'body', 'from', 'to', 'privateKey']) {
    await assert.rejects(
      () => planMailHozonSync({
        otegamiBundlesJson: [{ ...fixture.otegamiBundle, [field]: 'leak' }],
      }),
      (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-plaintext-field-in-bundle',
    );
  }

  // 3. Plaintext fields and MIME filename parameters inside Hozon manifest refused.
  const baseManifest = {
    schema: HOZON_MANIFEST_SCHEMA,
    attachmentId: 'att_bad',
    source: 'gmail-attachment' as const,
    account: 'personal',
    mimeType: 'application/pdf',
    sizeBytes: 100,
    sealedRef: 'hozon://meta/personal/0123456789abcdef/att_bad',
    sourceMessageDigest: 'a'.repeat(64),
    ciphertextDigest: null,
    cid: null,
    envelopeId: null,
  };
  for (const field of ['filename', 'name', 'dataBase64url', 'body']) {
    await assert.rejects(
      () => planMailHozonSync({
        hozonArtifacts: [{ manifest: { ...baseManifest, [field]: 'leak' } as never }],
      }),
      (e: unknown) => e instanceof MailSnapshotBridgeError && e.code === 'hozon-plaintext-field-in-manifest',
    );
  }
  await assert.rejects(
    () => planMailHozonSync({
      hozonArtifacts: [{ manifest: { ...baseManifest, mimeType: 'application/pdf; filename="secret.pdf"' } }],
    }),
    (e: unknown) => e instanceof MailSnapshotBridgeError && e.code === 'hozon-invalid-mime-type',
  );

  // 4. Metadata-only manifest with non-meta sealedRef or unexpected chunks refused.
  await assert.rejects(
    () => planMailHozonSync({
      hozonArtifacts: [{ manifest: { ...baseManifest, sealedRef: 'hozon://personal/0123456789abcdef/att_bad' } }],
    }),
    (e: unknown) => e instanceof MailSnapshotBridgeError && e.code === 'hozon-missing-ciphertext-ref',
  );

  // 5. Plaintext bytes in Hozon chunk refused.
  const plainPdf = new TextEncoder().encode('%PDF-1.7 plaintext secret' + 'x'.repeat(16));
  const plainEnv = {
    'envelope/id': 'hozon:personal:0123456789abcdef:att_pdf',
    'envelope/version': 1,
    'envelope/alg': 'aes-256-gcm',
    'envelope/kdf': 'hkdf-sha256',
    'envelope/kem': 'x25519',
    'envelope/chunk-bytes': 1024,
    'envelope/chunks': 1,
    'envelope/nonce-epoch': 0,
    'envelope/recipients': [{
      'recipient/id': 'did:key:z6MkTest',
      'recipient/kind': 'did',
      'recipient/pub': b64url(recipient.publicKeyRaw),
      'recipient/ephemeral-pub': b64url(recipient.publicKeyRaw),
      'recipient/iv': b64url(new Uint8Array(12)),
      'recipient/wrapped': b64url(new Uint8Array(48)),
    }],
  };
  await assert.rejects(
    () => planMailHozonSync({
      hozonArtifacts: [{
        manifest: {
          ...baseManifest,
          attachmentId: 'att_pdf',
          sizeBytes: plainPdf.length - 16,
          sealedRef: `hozon://personal/0123456789abcdef/att_pdf#cid:${rawCid(plainPdf)}`,
          ciphertextDigest: sha256Hex(plainPdf),
          cid: rawCid(plainPdf),
          envelopeId: plainEnv['envelope/id'],
        },
        envelope: plainEnv,
        sealedChunks: [plainPdf],
      }],
    }),
    (e: unknown) => e instanceof MailSnapshotBridgeError && e.code === 'mail-plaintext-payload-refused',
  );

  // 6. commercial-ok-body / commercialOk=true refused for private mail.
  await assert.rejects(
    () => planMailHozonSync({ ingestDir: tmpDir, payloadRetentionMode: 'commercial-ok-body' }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-private-mail-never-commercial-ok',
  );
  await assert.rejects(
    () => planMailHozonSync({ ingestDir: tmpDir, commercialOk: true }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-private-mail-never-commercial-ok',
  );

  // 7. live-b2 guards: requires --allow-egress and forbids synthetic ephemeral key.
  await assert.rejects(
    () => executeMailHozonSync({
      ingestDir: tmpDir,
      targetMode: 'live-b2',
      expectedValidationDigest: 'a'.repeat(64),
      egressPermitted: false,
    }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-egress-disabled',
  );
  await assert.rejects(
    () => executeMailHozonSync({
      ingestDir: tmpDir,
      targetMode: 'live-b2',
      expectedValidationDigest: 'a'.repeat(64),
      egressPermitted: true,
      syntheticEphemeralKey: true,
    }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-ephemeral-key-forbidden-for-live-b2',
  );

  // 8. Secret flags on CLI argv refused fail-closed.
  for (const badArg of ['--secret', '--page-key=deadbeef', '--app-key', '--token', '--private-key']) {
    assert.throws(
      () => assertNoSecretArgv([badArg]),
      (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-secret-argv-refused',
    );
  }
});

test('probeCredentialReadiness reports metadata matrix with zero secret leakage', async (t) => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-b2-creds-'));
  t.after(() => fs.rmSync(cfgDir, { recursive: true, force: true }));

  const fakeSecret = 'TOP_SECRET_B2_APP_KEY_VALUE_999999';
  const fakePageKeyHex = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(
    path.join(cfgDir, 'gateway-key.json'),
    JSON.stringify({
      applicationKeyId: '004d9f6c0ba1258000000003a',
      applicationKey: fakeSecret,
      bucket: 'yataverse-blocks',
      namePrefix: 'ipld/',
      endpoint: 'https://s3.us-west-004.backblazeb2.com',
    }),
    { mode: 0o600 },
  );
  fs.writeFileSync(
    path.join(cfgDir, 'archive-verifier-key.json'),
    JSON.stringify({
      applicationKeyId: '004d9f6c0ba1258000000003d',
      applicationKey: fakeSecret,
      bucket: 'yataverse-blocks',
      namePrefix: 'ipld/',
      endpoint: 'https://s3.us-west-004.backblazeb2.com',
    }),
    { mode: 0o600 },
  );
  fs.writeFileSync(path.join(cfgDir, 'snapshot-page-key.hex'), `${fakePageKeyHex}\n`, { mode: 0o600 });

  const mockExec = ((cmd: string, args: readonly string[]) => {
    if (cmd.includes('kagitaba') && args[0] === 'status') {
      return JSON.stringify({
        initialized: true,
        unlocked_verified: true,
        items: 2,
        titles: ['yataverse B2 gateway key', 'yataverse B2 archive verifier key'],
      });
    }
    return 'location: APAC\nobject_count: 0\nbucket_size: 0 B\n';
  }) as unknown as typeof execFileSync;

  const mockFetch = (async () => new Response(null, { status: 404 })) as unknown as typeof fetch;

  const matrix = await probeCredentialReadiness({
    configDir: cfgDir,
    kagitabaBin: 'kagitaba',
    probeB2Live: true,
    probeR2Wrangler: true,
    execFn: mockExec,
    fetchFn: mockFetch,
    env: {},
  });

  const serialized = JSON.stringify(matrix);
  assert.equal(serialized.includes(fakeSecret), false);
  assert.equal(serialized.includes(fakePageKeyHex), false);
  assert.equal(serialized.includes('004d9f6c0ba1258000000003a'), false, 'must only emit keyId suffix');
  assert.equal(matrix.readiness.b2WriteGatewayReady, true);
  assert.equal(matrix.readiness.b2ReadVerifierReady, true);
  assert.equal(matrix.readiness.snapshotPageKeyReady, true);
  assert.equal(matrix.readiness.r2WranglerExplicitGetReady, true);
  assert.equal(matrix.readiness.r2S3ReadOnlyPrefixListReady, false);
  assert.equal(matrix.missingForAutomatedR2PrefixListing.requiresOwner, true);
  assert.equal(matrix.keySeparation.status, 'shared');
  assert.equal(matrix.keySeparation.mailDedicatedPageKeyPresent, false);
  assert.equal(matrix.keySeparation.mailDedicatedPageKeyFingerprint, null);
  assert.equal(matrix.keySeparation.distinctFromLeakSnapshotPageKey, false);
  assert.equal(matrix.keySeparation.sharedWithLeakSnapshotPageKey, true);
  assert.equal(matrix.keySeparation.kagitabaVaulted, false);

  const collisionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-b2-collision-'));
  t.after(() => fs.rmSync(collisionDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(collisionDir, 'snapshot-page-key.hex'), `${fakePageKeyHex}\n`, { mode: 0o600 });
  fs.writeFileSync(path.join(collisionDir, 'mail-snapshot-page-key.hex'), `${fakePageKeyHex}\n`, { mode: 0o600 });
  const matrixCollision = await probeCredentialReadiness({
    configDir: collisionDir,
    kagitabaBin: 'kagitaba',
    execFn: mockExec,
    fetchFn: mockFetch,
    env: {},
  });
  assert.equal(matrixCollision.keySeparation.status, 'key-collision');
  assert.equal(matrixCollision.keySeparation.distinctFromLeakSnapshotPageKey, false);
  assert.equal(matrixCollision.keySeparation.sharedWithLeakSnapshotPageKey, true);
  assert.equal(JSON.stringify(matrixCollision).includes(fakePageKeyHex), false);

  const mailDedicatedHex = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(path.join(cfgDir, 'mail-snapshot-page-key.hex'), `${mailDedicatedHex}\n`, { mode: 0o600 });
  const mockExecVaulted = ((cmd: string, args: readonly string[]) => {
    if (cmd.includes('kagitaba') && args[0] === 'status') {
      return JSON.stringify({
        initialized: true,
        unlocked_verified: true,
        items: 3,
        titles: [
          'yataverse B2 gateway key',
          'yataverse B2 archive verifier key',
          'yataverse mail-snapshot-page-key-v1',
        ],
      });
    }
    return 'location: APAC\nobject_count: 0\nbucket_size: 0 B\n';
  }) as unknown as typeof execFileSync;
  const matrixSep = await probeCredentialReadiness({
    configDir: cfgDir,
    kagitabaBin: 'kagitaba',
    execFn: mockExecVaulted,
    fetchFn: mockFetch,
    env: {},
  });
  assert.equal(matrixSep.keySeparation.status, 'separated');
  assert.equal(matrixSep.keySeparation.mailDedicatedPageKeyPresent, true);
  assert.equal(matrixSep.keySeparation.distinctFromLeakSnapshotPageKey, true);
  assert.equal(matrixSep.keySeparation.sharedWithLeakSnapshotPageKey, false);
  assert.equal(matrixSep.keySeparation.kagitabaVaulted, true);
  assert.match(matrixSep.keySeparation.mailDedicatedPageKeyFingerprint ?? '', /^sha256:[0-9a-f]{16}$/);
  assert.notEqual(matrixSep.keySeparation.mailDedicatedPageKeyFingerprint, matrixSep.snapshotKeys.snapshotPageKeyFingerprint);
  assert.equal(JSON.stringify(matrixSep).includes(mailDedicatedHex), false);
});

test('hardening: default B2 0600/symlink check, handle parsing, encoding-aware leak guard, XML entity order, validationDigest binding, and live-b2 readback', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-b2-hardening-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  // 1. Default resolveB2CredentialHandle refuses 0644 and symlink gateway-key.json.
  const cfgDir = path.join(tmpDir, 'cfg');
  fs.mkdirSync(cfgDir, { mode: 0o700 });
  const gwJson = JSON.stringify({
    applicationKeyId: '004d9f6c0ba12580000000099',
    applicationKey: 'K004SyntheticAppKeyValueForTest1234567890',
    bucket: 'yataverse-blocks',
    namePrefix: 'ipld/',
    endpoint: 'https://s3.us-west-004.backblazeb2.com',
  });
  const realTarget = path.join(tmpDir, 'real-gw.json');
  fs.writeFileSync(realTarget, gwJson, { mode: 0o600 });
  const gwPath = path.join(cfgDir, 'gateway-key.json');
  fs.writeFileSync(gwPath, gwJson, { mode: 0o644 });
  assert.throws(
    () => resolveB2CredentialHandle(undefined, { env: { YATAVERSE_CONFIG_DIR: cfgDir } }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-credential-file-permissions',
  );
  fs.unlinkSync(gwPath);
  fs.symlinkSync(realTarget, gwPath);
  assert.throws(
    () => resolveB2CredentialHandle(undefined, { env: { YATAVERSE_CONFIG_DIR: cfgDir } }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-credential-file-invalid',
  );
  fs.unlinkSync(gwPath);
  fs.writeFileSync(gwPath, gwJson, { mode: 0o600 });

  // 2. validateCredentialHandle rejects malformed %ZZ percent encoding & leading - in kagitaba://.
  assert.throws(
    () => validateCredentialHandle('file:///tmp/%ZZbad'),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-invalid-credential-handle',
  );
  assert.throws(
    () => validateCredentialHandle('kagitaba://fleet/-evil-title#field'),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-invalid-credential-handle',
  );
  assert.throws(
    () => validateCredentialHandle('kagitaba://fleet/title#-evil-field'),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-invalid-credential-handle',
  );

  // 3. Expanded assertNoSecretArgv allows handle flags and refuses secret flags.
  assert.doesNotThrow(() => assertNoSecretArgv([
    '--b2-cred-handle', 'file:///x', '--b2-verifier-handle', 'file:///y',
    '--page-key-handle', 'file:///z', '--r2-cred-handle', 'file:///r',
    '--synthetic-ephemeral-key',
  ]));
  for (const arg of ['--b2-key', '--b2-secret=abc', '--r2-secret', '--api-token', '--x25519-priv', '--page-key-hex=00']) {
    assert.throws(
      () => assertNoSecretArgv([arg]),
      (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-secret-argv-refused',
    );
  }

  // 4. Encoding-aware & pattern-based assertNoSecretLeakage + runtime secret tracking.
  const secretMarker = 'S3cr3t+Marker/Value=9988';
  for (const encoded of [
    secretMarker,
    Buffer.from(secretMarker, 'utf8').toString('base64'),
    Buffer.from(secretMarker, 'utf8').toString('base64url'),
    Buffer.from(secretMarker, 'utf8').toString('hex'),
    encodeURIComponent(secretMarker),
  ]) {
    assert.throws(
      () => assertNoSecretLeakage({ msg: encoded }, [secretMarker]),
      (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-secret-leak-refused',
    );
  }
  assert.throws(
    () => assertNoSecretLeakage({ msg: 'K004AbCdEfGhIjKlMnOpQrStUvWxYz0123' }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-secret-leak-refused',
  );
  assert.throws(
    () => assertNoSecretLeakage({ msg: 'MC4CAQAwBQYDK2VwBCIEIabcdefghijklmnopqrstuv' }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-secret-leak-refused',
  );
  const pageKeyHex = crypto.randomBytes(32).toString('hex');
  const pageKeyFile = path.join(cfgDir, 'snapshot-page-key.hex');
  fs.writeFileSync(pageKeyFile, `${pageKeyHex}\n`, { mode: 0o600 });
  // Default resolution falls back to snapshot-page-key.hex only when mail-snapshot-page-key.hex is absent.
  const fallbackKey = resolvePageKeyHandle(undefined, { env: { YATAVERSE_CONFIG_DIR: cfgDir } });
  assert.equal(Buffer.from(fallbackKey).toString('hex'), pageKeyHex);

  // Present mail-snapshot-page-key.hex with bad mode or symlink fails closed (no silent fallback).
  const mailKeyFile = path.join(cfgDir, 'mail-snapshot-page-key.hex');
  const mailKeyHex = crypto.randomBytes(32).toString('hex');
  const realMailKeyTarget = path.join(tmpDir, 'real-mail-key.hex');
  fs.writeFileSync(realMailKeyTarget, `${mailKeyHex}\n`, { mode: 0o600 });
  fs.writeFileSync(mailKeyFile, `${mailKeyHex}\n`, { mode: 0o644 });
  assert.throws(
    () => resolvePageKeyHandle(undefined, { env: { YATAVERSE_CONFIG_DIR: cfgDir } }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-credential-file-permissions',
  );
  fs.unlinkSync(mailKeyFile);
  fs.symlinkSync(realMailKeyTarget, mailKeyFile);
  assert.throws(
    () => resolvePageKeyHandle(undefined, { env: { YATAVERSE_CONFIG_DIR: cfgDir } }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-credential-file-invalid',
  );
  fs.unlinkSync(mailKeyFile);

  // Collision with AWAI-4533 snapshot-page-key.hex fails closed.
  fs.writeFileSync(mailKeyFile, `${pageKeyHex}\n`, { mode: 0o600 });
  assert.throws(
    () => resolvePageKeyHandle(undefined, { env: { YATAVERSE_CONFIG_DIR: cfgDir } }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-page-key-collision',
  );

  // Distinct mode-0600 mail-snapshot-page-key.hex is preferred over snapshot-page-key.hex.
  fs.writeFileSync(mailKeyFile, `${mailKeyHex}\n`, { mode: 0o600 });
  const preferredKey = resolvePageKeyHandle(undefined, { env: { YATAVERSE_CONFIG_DIR: cfgDir } });
  assert.equal(Buffer.from(preferredKey).toString('hex'), mailKeyHex);
  fs.unlinkSync(mailKeyFile);

  resolvePageKeyHandle(`file://${pageKeyFile}`);
  assert.throws(
    () => assertNoSecretLeakage({ leaked: Buffer.from(pageKeyHex, 'hex').toString('base64url') }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-secret-leak-refused',
  );

  // 5. XML entity decoding must NOT double-decode &amp;lt; into <.
  const xmlBucket = createReadOnlyR2S3Bucket({
    endpoint: 'https://4da88288dc30d9ee257f319d3c33ecf0.r2.cloudflarestorage.com',
    bucket: 'itonami-mail-relay',
    accessKeyId: 'AKIA_XML_TEST',
    secretAccessKey: 'SECRET_XML_TEST_1234',
    fetchFn: (async () => new Response(
      '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>index/a/b&amp;lt;c</Key></Contents></ListBucketResult>',
      { status: 200 },
    )) as unknown as typeof fetch,
  });
  assert.deepEqual(await xmlBucket.listKeys('index/'), ['index/a/b&lt;c']);

  // 6. validationDigest binds envelope.recipients and parsedChunks.
  const recipientA = x25519Keypair();
  const recipientB = x25519Keypair();
  const fixDir = path.join(tmpDir, 'fix');
  const fix = makeSyntheticIngestFixture(fixDir, recipientA.publicKeyRaw);
  const plan1 = await planMailHozonSync({ ingestDir: fixDir, targetMode: 'memory', snapshotEpoch: 1n });
  const mutatedRecip = structuredClone(fix.otegamiBundle);
  mutatedRecip.envelope.raw['envelope/recipients'][0]['recipient/pub'] = b64url(recipientB.publicKeyRaw);
  const plan2 = await planMailHozonSync({ otegamiBundlesJson: [mutatedRecip], targetMode: 'memory', snapshotEpoch: 1n });
  assert.notEqual(plan1.validationDigest, plan2.validationDigest);

  // 7. live-b2 mode: pre-PUT forbidden marker scan, full RO GET SHA-256 readback, SQL, 0600 receipt, and tamper refusal.
  const verifierPath = path.join(cfgDir, 'archive-verifier-key.json');
  fs.writeFileSync(verifierPath, JSON.stringify({
    applicationKeyId: '004d9f6c0ba12580000000088',
    applicationKey: 'K004SyntheticVerifierKeyValue1234567890',
    bucket: 'yataverse-blocks',
    namePrefix: 'ipld/',
    endpoint: 'https://s3.us-west-004.backblazeb2.com',
  }), { mode: 0o600 });

  const b2Objects = new Map<string, Uint8Array>();
  let putCount = 0;
  let tamperNextFullGet = false;
  const liveFetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const pathname = decodeURIComponent(new URL(url).pathname);
    const key = pathname.slice('/yataverse-blocks/'.length);
    if (method === 'PUT') {
      putCount += 1;
      const body = init?.body as Uint8Array;
      b2Objects.set(key, Uint8Array.from(body));
      return new Response(null, { status: 200 });
    }
    const bytes = b2Objects.get(key);
    if (!bytes) return new Response('missing', { status: 404 });
    if (method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-length': String(bytes.length) } });
    const range = new Headers(init?.headers as HeadersInit | undefined).get('range');
    if (range) {
      const m = /^bytes=(\d+)-(\d+)$/.exec(range);
      if (m) {
        const s = Number(m[1]);
        const e = Math.min(bytes.length - 1, Number(m[2]));
        const slice = bytes.subarray(s, e + 1);
        return new Response(slice.slice() as BodyInit, { status: 206, headers: { 'content-length': String(slice.length) } });
      }
    }
    if (tamperNextFullGet) {
      const bad = bytes.slice();
      bad[bad.length - 1] ^= 0xff;
      return new Response(bad as BodyInit, { status: 200 });
    }
    return new Response(bytes.slice() as BodyInit, { status: 200 });
  }) as unknown as typeof fetch;

  const livePlan = await planMailHozonSync({
    ingestDir: fixDir,
    targetMode: 'live-b2',
    b2CredHandle: `file://${gwPath}`,
    snapshotEpoch: 1n,
  });

  // Pre-PUT scan aborts BEFORE calling PUT if forbidden marker appears in archive bytes (e.g. 'CAR' or 'yataverse' synthetic marker).
  await assert.rejects(
    () => executeMailHozonSync({
      ingestDir: fixDir,
      targetMode: 'live-b2',
      egressPermitted: true,
      expectedValidationDigest: livePlan.validationDigest,
      b2CredHandle: `file://${gwPath}`,
      b2VerifierHandle: `file://${verifierPath}`,
      pageKeyHandle: `file://${pageKeyFile}`,
      fetchFn: liveFetch,
      snapshotEpoch: 1n,
      forbiddenPlaintextMarkers: ['yataverse.ontology.snapshot/v2'],
    }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-plaintext-leak-in-pack',
  );
  assert.equal(putCount, 0);

  const outReceiptPath = path.join(tmpDir, 'live-receipt.json');
  const liveReceipt = await executeMailHozonSync({
    ingestDir: fixDir,
    targetMode: 'live-b2',
    egressPermitted: true,
    expectedValidationDigest: livePlan.validationDigest,
    b2CredHandle: `file://${gwPath}`,
    b2VerifierHandle: `file://${verifierPath}`,
    pageKeyHandle: `file://${pageKeyFile}`,
    fetchFn: liveFetch,
    outReceiptPath,
    snapshotEpoch: 1n,
  });
  assert.equal(putCount, 1);
  assert.equal(liveReceipt.readbackSha256Verified, true);
  assert.equal(liveReceipt.pagesDecryptedOnOpen, 0);
  assert.equal(Number(liveReceipt.verificationSql?.rows[0]?.messageCount), 1);
  assert.equal(Number(liveReceipt.hozonVerificationSql?.rows[0]?.hozonCount), 3);
  if (process.platform !== 'win32') {
    assert.equal(fs.lstatSync(outReceiptPath).mode & 0o777, 0o600);
  }

  // Tampered full readback fails closed.
  tamperNextFullGet = true;
  await assert.rejects(
    () => executeMailHozonSync({
      ingestDir: fixDir,
      targetMode: 'live-b2',
      egressPermitted: true,
      expectedValidationDigest: livePlan.validationDigest,
      b2CredHandle: `file://${gwPath}`,
      b2VerifierHandle: `file://${verifierPath}`,
      pageKeyHandle: `file://${pageKeyFile}`,
      fetchFn: liveFetch,
      snapshotEpoch: 1n,
    }),
    (e: unknown) => e instanceof MailHozonAdapterError && e.code === 'mail-sync-b2-readback-sha256-mismatch',
  );
});
