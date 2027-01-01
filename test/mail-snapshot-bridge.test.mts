import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { rawCid } from '../src/cid.mts';
import { SqlError } from '../src/ontology-sql.mts';
import {
  CarV2Reader,
  CidLink,
  SnapshotV2Error,
  decodeCanonicalDagCbor,
  openPrivateSnapshotServerView,
} from '../src/snapshot-v2/index.mts';
import {
  HOZON_MANIFEST_SCHEMA,
  MAIL_MESSAGE_INDEX_CLEAR_FIELDS,
  MAIL_MESSAGE_INDEX_SQL_COLUMNS,
  MAIL_SNAPSHOT_BRIDGE_SCHEMA,
  MailSnapshotBridgeError,
  createDirectB2PrivatePackWriter,
  createMailRelayR2SourceReader,
  createMemoryB2PrivatePackStore,
  ingestSealedMailToPrivateSnapshotV2,
  openB2MailPrivateSnapshot,
  validateB2TargetEndpoint,
  validateHozonAttachmentArtifact,
  type B2PrivatePackWriter,
  type ReadOnlyMailObjectBucket,
  type SealedMailEnvelopeJson,
  type SealedMailPartEnvelope,
  type SealedMailSourceRecord,
} from '../src/mail-snapshot-bridge.mts';
import { isPrivateOrLoopbackHost } from '../src/private-host.mts';

// ── Byte-Compatible X25519 + HKDF-SHA256 + AES-256-GCM Seal Helper ───────────
// Mirrors cloud-itonami/app-itonami-mail-relay inbound-worker/src/seal.ts.

const ENVELOPE_VERSION = 1;
const DEFAULT_CHUNK_BYTES = 1024 * 1024;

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

function x25519Keypair(): { privateKey: crypto.KeyObject; publicKeyRaw: Uint8Array } {
  const pair = crypto.generateKeyPairSync('x25519');
  const spki = pair.publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  return { privateKey: pair.privateKey, publicKeyRaw: new Uint8Array(spki.subarray(12)) };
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
  chunkBytes = DEFAULT_CHUNK_BYTES,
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

class MemoryReadOnlyR2 implements ReadOnlyMailObjectBucket {
  readonly objects = new Map<string, Uint8Array>();

  putText(key: string, text: string): void {
    this.objects.set(key, new TextEncoder().encode(text));
  }

  putBytes(key: string, bytes: Uint8Array): void {
    this.objects.set(key, bytes.slice());
  }

  async listKeys(prefix: string): Promise<readonly string[]> {
    return [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
  }

  async getBytes(key: string): Promise<Uint8Array | null> {
    const found = this.objects.get(key);
    return found ? found.slice() : null;
  }
}

interface FixtureOpts {
  readonly inboxId: string;
  readonly receivedAt: string;
  readonly subject: string;
  readonly body: string;
  readonly attachmentSecret?: string;
  readonly fromAddr?: string;
  readonly toAddr?: string;
  readonly custody?: 'self' | 'server';
  readonly schema?: 'awai-email-inbound.v1' | 'mail-relay.seal';
  readonly indexFormat?: 'edn' | 'json';
  readonly chunkBytes?: number;
  readonly spf?: string | null;
  readonly dkim?: string | null;
  readonly dmarc?: string | null;
  readonly recipientId?: string;
  readonly recipientPubRaw: Uint8Array;
}

function seedSealedMessage(r2: MemoryReadOnlyR2, opts: FixtureOpts): {
  messageId: string;
  rawBytes: Uint8Array;
  ciphertextCid: string;
  ciphertextDigest: string;
  envelopeObj: Record<string, unknown>;
  indexText: string;
  rawChunks: Uint8Array[];
  parsedChunks: Uint8Array[];
} {
  const fromAddr = opts.fromAddr ?? 'sender@secret-partner.example';
  const toAddr = opts.toAddr ?? 'j@email.awai.network';
  const custody = opts.custody ?? 'self';
  const spf = opts.spf === undefined ? 'pass' : opts.spf;
  const dkim = opts.dkim === undefined ? 'pass' : opts.dkim;
  const dmarc = opts.dmarc === undefined ? 'pass' : opts.dmarc;
  const attach = opts.attachmentSecret ?? 'ATTACHMENT_SECRET_DO_NOT_LEAK';
  const eml = [
    `Authentication-Results: relay.itonami.cloud; spf=${spf ?? 'none'}; dkim=${dkim ?? 'none'}; dmarc=${dmarc ?? 'none'}`,
    `From: Secret Partner <${fromAddr}>`,
    `To: ${toAddr}`,
    `Subject: ${opts.subject}`,
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="BOUND"',
    '',
    '--BOUND',
    'Content-Type: text/plain; charset=utf-8',
    '',
    opts.body,
    '--BOUND',
    'Content-Type: text/plain; name="secret.txt"',
    'Content-Disposition: attachment; filename="secret.txt"',
    '',
    attach,
    '--BOUND--',
    '',
  ].join('\r\n');
  const rawBytes = new TextEncoder().encode(eml);
  const plaintextDigest = sha256Hex(rawBytes);
  const messageId = plaintextDigest.slice(0, 16);
  const objectId = `mail:${opts.inboxId}:${opts.receivedAt}:${messageId}`;
  const recipientId = opts.recipientId ?? 'did:key:z6MkAwaiOwner';

  const rawSealed = sealPart(`${objectId}:raw`, rawBytes, recipientId, opts.recipientPubRaw, opts.chunkBytes ?? DEFAULT_CHUNK_BYTES);
  const parsedEdn = `{:mail-relay.store/schema "mail-relay.store.v1" :mail-relay.store/plaintext-digest "${plaintextDigest}" :mail-relay.store/parts {:subject "${opts.subject}" :text "${opts.body}"}}`;
  const parsedSealed = sealPart(`${objectId}:parsed`, new TextEncoder().encode(parsedEdn), recipientId, opts.recipientPubRaw, opts.chunkBytes ?? DEFAULT_CHUNK_BYTES);

  const rawConcat = concatBytes(rawSealed.chunks);
  const ciphertextDigest = sha256Hex(rawConcat);
  const ciphertextCid = rawCid(rawConcat);

  const envelopeObj: Record<string, unknown> = opts.schema === 'mail-relay.seal'
    ? { raw: rawSealed.envelope, parsed: parsedSealed.envelope }
    : {
        raw: rawSealed.envelope,
        parsed: parsedSealed.envelope,
        schema: 'awai-email-inbound.v1',
        custody,
        cidCovers: 'ciphertext',
        storeSchema: 'mail-relay.store.v1',
      };

  const kwOrNil = (v: string | null) => (v === null ? 'nil' : `:${v}`);
  const indexText = opts.indexFormat === 'json'
    ? JSON.stringify({
        id: messageId,
        inbox: opts.inboxId,
        from: fromAddr,
        to: toAddr,
        persona: toAddr,
        received_at: opts.receivedAt,
        size: rawBytes.length,
        spf,
        dkim,
        dmarc,
        signals: [],
        ciphertext_digest: ciphertextDigest,
        cid: ciphertextCid,
        custody,
        sealed: true,
      })
    : `{:mail/id "${messageId}" :mail/inbox "${opts.inboxId}" :mail/envelope-from "${fromAddr}" :mail/envelope-to "${toAddr}" :mail/persona "${toAddr}" :mail/received-at "${opts.receivedAt}" :mail/size ${rawBytes.length} :mail/spf ${kwOrNil(spf)} :mail/dkim ${kwOrNil(dkim)} :mail/dmarc ${kwOrNil(dmarc)} :mail/signals [] :mail/ciphertext-digest "${ciphertextDigest}" :mail/cid "${ciphertextCid}" :mail/custody :${custody} :mail/sealed true}`;

  r2.putText(`index/${opts.inboxId}/${messageId}`, indexText);
  r2.putText(`mail/${opts.inboxId}/${messageId}/envelope.json`, JSON.stringify(envelopeObj));
  rawSealed.chunks.forEach((c, i) => r2.putBytes(`mail/${opts.inboxId}/${messageId}/raw/${i}`, c));
  parsedSealed.chunks.forEach((c, i) => r2.putBytes(`mail/${opts.inboxId}/${messageId}/parsed/${i}`, c));

  return {
    messageId,
    rawBytes,
    ciphertextCid,
    ciphertextDigest,
    envelopeObj,
    indexText,
    rawChunks: rawSealed.chunks,
    parsedChunks: parsedSealed.chunks,
  };
}

function assertBridgeErr(code: string) {
  return (err: unknown): boolean => err instanceof MailSnapshotBridgeError && err.code === code;
}

// ── Tests ────────────────────────────────────────────────────────────────────

test('awai-email-inbound.v1 & mail-relay.seal (multi-chunk) round-trip with zero plaintext/address leakage', async () => {
  const recipient = x25519Keypair();
  const pageKey = crypto.randomBytes(32);
  const r2 = new MemoryReadOnlyR2();

  const SUBJECT_1 = 'TOP_SECRET_SUBJECT_ORCA_9911';
  const BODY_1 = 'CONFIDENTIAL_BODY_MANTA_2244';
  const ATTACH_1 = 'PRIVATE_ATTACHMENT_KRAKEN_7788';
  const FROM_1 = 'alice-secret@partner-zero.example';
  const TO_1 = 'j@email.awai.network';

  const msg1 = seedSealedMessage(r2, {
    inboxId: 'inbox_awai_main',
    receivedAt: '2026-12-29T01:00:00.000Z',
    subject: SUBJECT_1,
    body: BODY_1,
    attachmentSecret: ATTACH_1,
    fromAddr: FROM_1,
    toAddr: TO_1,
    custody: 'self',
    schema: 'awai-email-inbound.v1',
    indexFormat: 'edn',
    recipientPubRaw: recipient.publicKeyRaw,
  });

  const SUBJECT_2 = 'MULTI_CHUNK_SUBJECT_NARWHAL_5566';
  const BODY_2 = 'MULTI_CHUNK_BODY_'.repeat(12);
  const msg2 = seedSealedMessage(r2, {
    inboxId: 'inbox_awai_relay',
    receivedAt: '2026-12-29T02:00:00.000Z',
    subject: SUBJECT_2,
    body: BODY_2,
    attachmentSecret: 'SECOND_ATTACH_SECRET_3344',
    fromAddr: 'bob-secret@relay-partner.example',
    toAddr: 'inbound@email.awai.network',
    custody: 'server',
    schema: 'mail-relay.seal',
    indexFormat: 'json',
    chunkBytes: 64,
    spf: 'pass',
    dkim: 'softfail',
    dmarc: null,
    recipientPubRaw: recipient.publicKeyRaw,
  });
  assert.ok(msg2.rawChunks.length >= 2, 'msg2 must span multiple raw chunks');

  const b2Store = createMemoryB2PrivatePackStore();
  const result = await ingestSealedMailToPrivateSnapshotV2({
    source: createMailRelayR2SourceReader(r2),
    pageKeyBytes32: pageKey,
    b2PackWriter: b2Store.writer,
    snapshotEpoch: 4n,
    archivedAt: '2026-12-29T03:00:00.000Z',
  });

  assert.equal(result.schema, MAIL_SNAPSHOT_BRIDGE_SCHEMA);
  assert.equal(result.b2BackedOnly, true);
  assert.equal(result.r2Used, false);
  assert.equal(result.zeroPlaintextExposed, true);
  assert.equal(result.messageCount, 2);
  assert.equal(result.pinReceipt.b2BackedOnly, true);
  assert.equal(result.pinReceipt.r2Used, false);
  assert.equal(result.pinReceipt.verifiedReadback, true);
  assert.equal(result.pinReceipt.objectKey, `snapshot-v2-private-packs/${result.packCid}`);

  // Raw CARv2 pack bytes must NOT contain any plaintext, raw address, inbox/message id, or key hex.
  const storedPack = b2Store.objects.get(`ipld/snapshot-v2-private-packs/${result.packCid}`);
  assert.ok(storedPack);
  const archiveLatin1 = new TextDecoder('latin1').decode(storedPack);
  const archiveUtf8 = new TextDecoder('utf-8', { fatal: false }).decode(storedPack);
  for (const forbidden of [
    SUBJECT_1, BODY_1, ATTACH_1, FROM_1, TO_1,
    SUBJECT_2, BODY_2, 'SECOND_ATTACH_SECRET_3344', 'bob-secret@relay-partner.example', 'inbound@email.awai.network',
    'inbox_awai_main', 'inbox_awai_relay', msg1.messageId, msg2.messageId,
    Buffer.from(pageKey).toString('hex'),
    Buffer.from(recipient.privateKey.export({ format: 'der', type: 'pkcs8' })).toString('hex'),
  ]) {
    assert.equal(archiveLatin1.includes(forbidden), false, `CARv2 latin1 leaked: ${forbidden.slice(0, 16)}`);
    assert.equal(archiveUtf8.includes(forbidden), false, `CARv2 utf8 leaked: ${forbidden.slice(0, 16)}`);
  }

  // Ingest result JSON must also exclude all plaintext & raw SMTP addresses.
  const resultJson = JSON.stringify(result, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  for (const forbidden of [SUBJECT_1, BODY_1, ATTACH_1, FROM_1, TO_1, SUBJECT_2, BODY_2, 'bob-secret@relay-partner.example']) {
    assert.equal(resultJson.includes(forbidden), false, `ingestResult leaked: ${forbidden.slice(0, 16)}`);
  }

  // Verify CARv2 0x0401 index readiness for worker/src/snapshot-v2.mts.
  const carv2 = new CarV2Reader(storedPack);
  assert.ok(carv2.indexOffset > 0, 'CARv2 must include 0x0401 indexOffset');
  assert.ok(carv2.indexedBlockCount > 0, 'CARv2 must index all stored blocks');

  // Server-side unauthenticated view accepts pack and refuses ordered range scans fail-closed.
  const serverView = await openPrivateSnapshotServerView(storedPack);
  assert.throws(
    () => serverView.rangeScanByteSize(0n, 10_000n),
    (e: unknown) => e instanceof SnapshotV2Error && e.code === ':kotobase.storage/opaque-unordered-range-refused',
  );

  // Key-holding client opens lazily and round-trips both messages byte-exact.
  const handle = await openB2MailPrivateSnapshot(
    { packCid: result.packCid },
    { pageKeyBytes32: pageKey, b2: b2Store.b2, fetchFn: b2Store.fetchFn },
  );
  assert.equal(handle.stats().pagesDecrypted, 0, 'opening pack must decrypt zero pages');

  const row1 = await handle.pointLookup(1n);
  assert.ok(row1);
  assert.equal(row1.inboxId, 'inbox_awai_main');
  assert.equal(row1.messageId, msg1.messageId);
  assert.equal(row1.ciphertextCid, msg1.ciphertextCid);
  assert.equal(row1.envelopeSchema, 'awai-email-inbound.v1');
  assert.equal(row1.custody, 'self');
  assert.equal(row1.spf, 'pass');
  assert.equal(row1.dkim, 'pass');
  assert.equal(row1.dmarc, 'pass');
  assert.equal(row1.rawChunkCount, 1n);
  assert.equal(row1.parsedChunkCount, 1n);
  assert.equal(row1.b2BackedOnly, true);
  assert.equal(row1.r2Used, false);

  const row2 = await handle.pointLookup(2n);
  assert.ok(row2);
  assert.equal(row2.inboxId, 'inbox_awai_relay');
  assert.equal(row2.messageId, msg2.messageId);
  assert.equal(row2.envelopeSchema, 'mail-relay.seal');
  assert.equal(row2.custody, 'server');
  assert.equal(row2.dkim, 'softfail');
  assert.equal(row2.dmarc, null);
  assert.equal(row2.rawChunkCount, BigInt(msg2.rawChunks.length));

  // Read still-encrypted bundles and decrypt client-side with recipient X25519 private key.
  const bundle1 = await handle.readSealedBundle(1n);
  assert.ok(bundle1);
  assert.equal(bundle1.ciphertextCid, msg1.ciphertextCid);
  assert.equal(new TextDecoder('latin1').decode(bundle1.rawChunks[0]).includes(BODY_1), false);
  const opened1 = openPart(bundle1.envelope.raw, 'did:key:z6MkAwaiOwner', recipient.privateKey, bundle1.rawChunks);
  assert.deepEqual(opened1, msg1.rawBytes);
  const wrongRecipient = x25519Keypair();
  assert.throws(() => openPart(bundle1.envelope.raw, 'did:key:z6MkAwaiOwner', wrongRecipient.privateKey, bundle1.rawChunks));

  const bundle2 = await handle.readSealedBundle(2n);
  assert.ok(bundle2);
  const opened2 = openPart(bundle2.envelope.raw, 'did:key:z6MkAwaiOwner', recipient.privateKey, bundle2.rawChunks);
  assert.deepEqual(opened2, msg2.rawBytes);

  // SQL SELECT * returns exact allowlisted columns and zero plaintext/address columns.
  const allSql = await handle.executeSql('SELECT * FROM mail_message_index ORDER BY eid ASC');
  assert.equal(allSql.rowCount, 2);
  assert.equal(allSql.b2BackedOnly, true);
  assert.equal(allSql.r2Used, false);
  const expectedCols = new Set<string>(MAIL_MESSAGE_INDEX_SQL_COLUMNS);
  for (const row of allSql.rows) {
    assert.deepEqual(new Set(Object.keys(row)), expectedCols);
  }
  const sqlJson = JSON.stringify(allSql.rows, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  for (const forbidden of [SUBJECT_1, BODY_1, ATTACH_1, FROM_1, TO_1, SUBJECT_2, BODY_2, 'bob-secret@relay-partner.example']) {
    assert.equal(sqlJson.includes(forbidden), false);
  }
  assert.equal(MAIL_MESSAGE_INDEX_CLEAR_FIELDS.includes('messageId'), true);
  for (const excluded of ['subject', 'body', 'attachments', 'from', 'to', 'persona']) {
    assert.equal((MAIL_MESSAGE_INDEX_SQL_COLUMNS as readonly string[]).includes(excluded), false, `${excluded} must not be declared`);
    assert.equal(Object.hasOwn(allSql.rows[0], excluded), false, `${excluded} must not appear in SELECT *`);
  }
  // ontology-sql.mts is schema-tolerant and returns null for undeclared columns (zero plaintext leaked).
  const absentColsSql = await handle.executeSql('SELECT subject, body, attachments, `from`, `to` FROM mail_message_index ORDER BY eid ASC');
  assert.equal(absentColsSql.rowCount, 2);
  assert.deepEqual(absentColsSql.rows, [
    { subject: null, body: null, attachments: null, from: null, to: null },
    { subject: null, body: null, attachments: null, from: null, to: null },
  ]);
});

test('fail-closed refusals for plaintext, unsealed, missing/bad envelope, bad locator, and tampered ciphertext', async () => {
  const recipient = x25519Keypair();
  const pageKey = crypto.randomBytes(32);
  const baseInbox = 'inbox_guard';
  const baseReceived = '2026-12-29T04:00:00.000Z';

  const runSingle = async (record: SealedMailSourceRecord) => {
    const store = createMemoryB2PrivatePackStore();
    return ingestSealedMailToPrivateSnapshotV2({
      source: {
        listMessages: async () => [{ inboxId: record.inboxId, messageId: record.messageId }],
        readMessage: async () => record,
      },
      pageKeyBytes32: pageKey,
      b2PackWriter: store.writer,
    });
  };

  const makeValid = (): { rec: SealedMailSourceRecord; env: SealedMailEnvelopeJson; index: string; msgId: string } => {
    const r2 = new MemoryReadOnlyR2();
    const s = seedSealedMessage(r2, {
      inboxId: baseInbox,
      receivedAt: baseReceived,
      subject: 'GUARD_SUBJ',
      body: 'GUARD_BODY',
      recipientPubRaw: recipient.publicKeyRaw,
    });
    return {
      msgId: s.messageId,
      env: s.envelopeObj as unknown as SealedMailEnvelopeJson,
      index: s.indexText,
      rec: {
        inboxId: baseInbox,
        messageId: s.messageId,
        index: s.indexText,
        envelope: JSON.stringify(s.envelopeObj),
        rawChunks: s.rawChunks,
        parsedChunks: s.parsedChunks,
      },
    };
  };

  // 1a. Plaintext RFC 5322 mail bytes with matching byteSize -> mail-plaintext-payload-refused.
  {
    const v = makeValid();
    const eml = new TextEncoder().encode('From: a@example.com\r\nSubject: Plaintext\r\n\r\nHello world');
    const digest = sha256Hex(eml);
    const badIdx = JSON.stringify({
      id: v.msgId, inbox: baseInbox, received_at: baseReceived, size: eml.length,
      ciphertext_digest: digest, cid: rawCid(eml), custody: 'self', sealed: true,
    });
    await assert.rejects(() => runSingle({ ...v.rec, index: badIdx, rawChunks: [eml] }), assertBridgeErr('mail-plaintext-payload-refused'));
  }

  // 1b. Non-header bytes missing the 16-byte AES-256-GCM tag expansion -> mail-ciphertext-size-mismatch.
  {
    const v = makeValid();
    const fakeBytes = new Uint8Array(crypto.randomBytes(40));
    const digest = sha256Hex(fakeBytes);
    const badIdx = JSON.stringify({
      id: v.msgId, inbox: baseInbox, received_at: baseReceived, size: fakeBytes.length,
      ciphertext_digest: digest, cid: rawCid(fakeBytes), custody: 'self', sealed: true,
    });
    await assert.rejects(() => runSingle({ ...v.rec, index: badIdx, rawChunks: [fakeBytes] }), assertBridgeErr('mail-ciphertext-size-mismatch'));
  }

  // 2. Plaintext RFC 5322 mail bytes padded with forged +16 size -> mail-plaintext-payload-refused.
  {
    const v = makeValid();
    const eml = new TextEncoder().encode('From: a@example.com\r\nSubject: Plaintext\r\n\r\nHello world' + 'x'.repeat(16));
    const digest = sha256Hex(eml);
    const badIdx = JSON.stringify({
      id: v.msgId, inbox: baseInbox, received_at: baseReceived, size: eml.length - 16,
      ciphertext_digest: digest, cid: rawCid(eml), custody: 'self', sealed: true,
    });
    await assert.rejects(() => runSingle({ ...v.rec, index: badIdx, rawChunks: [eml] }), assertBridgeErr('mail-plaintext-payload-refused'));
  }

  // 3. Plaintext EDN/JSON passed as parsedChunks -> mail-plaintext-payload-refused.
  {
    const v = makeValid();
    const plainParsed = new TextEncoder().encode('{:mail-relay.store/schema "mail-relay.store.v1" :subject "leak"}');
    await assert.rejects(() => runSingle({ ...v.rec, parsedChunks: [plainParsed] }), assertBridgeErr('mail-plaintext-payload-refused'));
    const plainJsonParsed = new TextEncoder().encode('{"subject":"leak","body":"secret"}');
    await assert.rejects(() => runSingle({ ...v.rec, parsedChunks: [plainJsonParsed] }), assertBridgeErr('mail-plaintext-payload-refused'));
  }

  // 4. Unsealed or missing sealed flag -> mail-unsealed-index-refused.
  {
    const v = makeValid();
    await assert.rejects(() => runSingle({ ...v.rec, index: v.index.replace(':mail/sealed true', ':mail/sealed false') }), assertBridgeErr('mail-unsealed-index-refused'));
    await assert.rejects(() => runSingle({ ...v.rec, index: v.index.replace(':mail/sealed true', '') }), assertBridgeErr('mail-unsealed-index-refused'));
  }

  // 5. Forbidden plaintext field in index -> mail-plaintext-field-in-index.
  for (const field of [':mail/subject "s"', ':mail/body "b"', ':mail/attachments []', ':mail/plaintext-digest "' + 'a'.repeat(64) + '"']) {
    const v = makeValid();
    const tampered = v.index.replace(/\}$/, ` ${field}}`);
    await assert.rejects(() => runSingle({ ...v.rec, index: tampered }), assertBridgeErr('mail-plaintext-field-in-index'));
  }

  // 6. Missing envelope.json -> mail-missing-envelope.
  {
    const v = makeValid();
    await assert.rejects(() => runSingle({ ...v.rec, envelope: '' }), assertBridgeErr('mail-missing-envelope'));
    const r2 = new MemoryReadOnlyR2();
    r2.putText(`index/${baseInbox}/${v.msgId}`, v.index);
    const reader = createMailRelayR2SourceReader(r2);
    await assert.rejects(() => reader.readMessage({ inboxId: baseInbox, messageId: v.msgId }), assertBridgeErr('mail-missing-envelope'));
  }

  // 7. Unsupported schema / alg=none / cidCovers=plaintext / recipient/priv secret field.
  {
    const v = makeValid();
    await assert.rejects(() => runSingle({ ...v.rec, envelope: JSON.stringify({ ...v.env, schema: 'plaintext' }) }), assertBridgeErr('mail-unsupported-envelope-schema'));
    await assert.rejects(() => runSingle({ ...v.rec, envelope: JSON.stringify({ ...v.env, cidCovers: 'plaintext' }) }), assertBridgeErr('mail-cid-covers-must-be-ciphertext'));
    const badAlg = { ...v.env, raw: { ...v.env.raw, 'envelope/alg': 'none' } };
    await assert.rejects(() => runSingle({ ...v.rec, envelope: JSON.stringify(badAlg) }), assertBridgeErr('mail-invalid-envelope'));
    const withPriv = {
      ...v.env,
      raw: {
        ...v.env.raw,
        'envelope/recipients': [{ ...v.env.raw['envelope/recipients'][0], 'recipient/priv': 'leaked' }],
      },
    };
    await assert.rejects(() => runSingle({ ...v.rec, envelope: JSON.stringify(withPriv) }), assertBridgeErr('mail-forbidden-envelope-field'));
  }

  // 8. Raw email address in inboxId -> mail-invalid-locator.
  {
    const v = makeValid();
    await assert.rejects(() => runSingle({ ...v.rec, inboxId: 'j@email.awai.network' }), assertBridgeErr('mail-invalid-locator'));
  }

  // 9. 1-bit flip in raw/0 -> mail-ciphertext-digest-mismatch.
  {
    const v = makeValid();
    const flipped = v.rec.rawChunks[0].slice();
    flipped[0] ^= 0x01;
    await assert.rejects(() => runSingle({ ...v.rec, rawChunks: [flipped] }), assertBridgeErr('mail-ciphertext-digest-mismatch'));
  }

  // 10. Undersized chunk, missing chunk, swapped envelope/id.
  {
    const v = makeValid();
    await assert.rejects(() => runSingle({ ...v.rec, rawChunks: [new Uint8Array(8)] }), assertBridgeErr('mail-chunk-too-small-for-aead'));
    await assert.rejects(() => runSingle({ ...v.rec, rawChunks: [] }), assertBridgeErr('mail-chunk-count-mismatch'));
    const swapped = { ...v.env, raw: { ...v.env.raw, 'envelope/id': `mail:other_inbox:${baseReceived}:${v.msgId}:raw` } };
    await assert.rejects(() => runSingle({ ...v.rec, envelope: JSON.stringify(swapped) }), assertBridgeErr('mail-envelope-id-mismatch'));
  }
});

test('enforces b2BackedOnly=true and r2Used=false on writer, receipt, and direct B2 endpoint guard', async () => {
  const recipient = x25519Keypair();
  const pageKey = crypto.randomBytes(32);
  const r2 = new MemoryReadOnlyR2();
  seedSealedMessage(r2, {
    inboxId: 'inbox_b2_check',
    receivedAt: '2026-12-29T05:00:00.000Z',
    subject: 'B2_SUBJ',
    body: 'B2_BODY',
    recipientPubRaw: recipient.publicKeyRaw,
  });
  const source = createMailRelayR2SourceReader(r2);

  // Rejects bad writers BEFORE calling putPrivatePack.
  for (const badWriter of [
    { backend: 'r2', b2BackedOnly: true, r2Used: false },
    { backend: 'b2', b2BackedOnly: false, r2Used: false },
    { backend: 'b2', b2BackedOnly: true, r2Used: true },
  ]) {
    let called = false;
    const writer = {
      ...badWriter,
      putPrivatePack: async () => {
        called = true;
        throw new Error('must not be called');
      },
    } as unknown as B2PrivatePackWriter;
    await assert.rejects(
      () => ingestSealedMailToPrivateSnapshotV2({ source, pageKeyBytes32: pageKey, b2PackWriter: writer }),
      (e: unknown) => e instanceof MailSnapshotBridgeError,
    );
    assert.equal(called, false);
  }

  // Rejects lying pin receipts.
  for (const badPatch of [
    { r2Used: true },
    { b2BackedOnly: false },
    { verifiedReadback: false },
    { objectKey: 'wrong/key' },
    { sha256: '0'.repeat(64) },
  ]) {
    const writer: B2PrivatePackWriter = {
      backend: 'b2',
      b2BackedOnly: true,
      r2Used: false,
      putPrivatePack: async (packCid, bytes, digest) => ({
        packCid,
        objectKey: `snapshot-v2-private-packs/${packCid}`,
        bytes: bytes.length,
        sha256: digest,
        verifiedReadback: true,
        b2BackedOnly: true,
        r2Used: false,
        ...badPatch,
      }) as unknown as ReturnType<B2PrivatePackWriter['putPrivatePack']> extends Promise<infer R> ? R : never,
    };
    await assert.rejects(
      () => ingestSealedMailToPrivateSnapshotV2({ source, pageKeyBytes32: pageKey, b2PackWriter: writer }),
      (e: unknown) => e instanceof MailSnapshotBridgeError,
    );
  }

  // Direct B2 writer endpoint guards refuse R2, *.gftd.*, http://, and loopback hosts.
  const creds = { keyId: 'k', secret: 's', region: 'us-west-004' };
  assert.throws(() => createDirectB2PrivatePackWriter({ ...creds, endpoint: 'https://acct.r2.cloudflarestorage.com' }), assertBridgeErr('mail-target-r2-forbidden'));
  assert.throws(() => createDirectB2PrivatePackWriter({ ...creds, endpoint: 'https://s3.gftd.example' }), assertBridgeErr('mail-target-forbidden-host'));
  assert.throws(() => createDirectB2PrivatePackWriter({ ...creds, endpoint: 'http://s3.us-west-004.backblazeb2.com' }), assertBridgeErr('mail-target-insecure-url'));
  assert.throws(() => createDirectB2PrivatePackWriter({ ...creds, endpoint: 'https://127.0.0.1:8788' }), assertBridgeErr('mail-target-private-host'));
});

test('lazy touched-page decryption, Ontology SQL queries, row-group pruning, wrong key, and tamper checks', async () => {
  const recipient = x25519Keypair();
  const pageKey = crypto.randomBytes(32);
  const r2 = new MemoryReadOnlyR2();
  const inboxes = ['inbox_alpha', 'inbox_beta', 'inbox_gamma'] as const;

  for (let i = 0; i < 24; i++) {
    const inboxId = inboxes[Math.floor(i / 8)];
    const sec = String(i).padStart(2, '0');
    seedSealedMessage(r2, {
      inboxId,
      receivedAt: `2026-12-29T06:00:${sec}.000Z`,
      subject: `BATCH_SUBJ_${i}`,
      body: `BATCH_BODY_${i}_` + 'z'.repeat(i * 10),
      recipientPubRaw: recipient.publicKeyRaw,
    });
  }

  const b2Store = createMemoryB2PrivatePackStore();
  const result = await ingestSealedMailToPrivateSnapshotV2({
    source: createMailRelayR2SourceReader(r2),
    pageKeyBytes32: pageKey,
    b2PackWriter: b2Store.writer,
    snapshotEpoch: 2n,
    archivedAt: '2026-12-29T07:00:00.000Z',
    profile: { includeColumnDag: true, includePagedCsr: false, prollyPageSize: 4, columnPageSize: 4 },
  });
  assert.equal(result.messageCount, 24);

  const handle = await openB2MailPrivateSnapshot(
    { packCid: result.packCid },
    { pageKeyBytes32: pageKey, b2: b2Store.b2, fetchFn: b2Store.fetchFn },
  );
  assert.equal(handle.stats().pagesDecrypted, 0, 'zero encrypted pages decrypted on open');

  // Point lookup decrypts strictly < 25% of encrypted pages.
  handle.resetStats();
  const hit15 = await handle.pointLookup(15n);
  const ptStats = handle.stats();
  assert.ok(hit15);
  assert.equal(hit15.eid, 15n);
  assert.equal(hit15.inboxId, 'inbox_beta');
  assert.ok(ptStats.pagesDecrypted >= 1);
  assert.ok(
    ptStats.pagesDecrypted < ptStats.totalEncryptedPages * 0.25,
    `expected pointLookup pagesDecrypted (${ptStats.pagesDecrypted}) < 25% of ${ptStats.totalEncryptedPages}`,
  );

  // Column-selective aggregate SQL decrypts fewer columns and pages than SELECT *.
  const aggRes = await handle.executeSql(
    'SELECT inboxId, COUNT(*) AS cnt, SUM(byteSize) AS totalBytes FROM mail_message_index GROUP BY inboxId ORDER BY inboxId ASC',
  );
  assert.equal(aggRes.rowCount, 3);
  assert.deepEqual(
    aggRes.rows.map((r) => [r.inboxId, Number(r.cnt)]),
    [['inbox_alpha', 8], ['inbox_beta', 8], ['inbox_gamma', 8]],
  );
  assert.ok(
    aggRes.sqlStats.pagesDecrypted < aggRes.sqlStats.totalEncryptedPages * 0.5,
    `expected agg SQL pagesDecrypted (${aggRes.sqlStats.pagesDecrypted}) < 50% of ${aggRes.sqlStats.totalEncryptedPages}`,
  );

  const fullRes = await handle.executeSql('SELECT * FROM mail_message_index ORDER BY eid ASC');
  assert.equal(fullRes.rowCount, 24);
  assert.ok(
    aggRes.sqlStats.columnsFetched < fullRes.sqlStats.columnsFetched,
    `expected agg columnsFetched (${aggRes.sqlStats.columnsFetched}) < full (${fullRes.sqlStats.columnsFetched})`,
  );
  assert.ok(
    aggRes.sqlStats.pagesDecrypted < fullRes.sqlStats.pagesDecrypted,
    `expected agg pagesDecrypted (${aggRes.sqlStats.pagesDecrypted}) < full (${fullRes.sqlStats.pagesDecrypted})`,
  );

  // eidRange row-group pruning with @param binding.
  const prunedRes = await handle.executeSql(
    'SELECT messageId, inboxId, custody, spf, dkim, dmarc, ciphertextCid, envelopeSchema, rawChunkCount, parsedChunkCount, receivedAt, archivedAt FROM mail_message_index WHERE inboxId = @inbox ORDER BY eid ASC',
    { eidRange: { lo: 1n, hi: 5n }, parameters: { inbox: 'inbox_alpha' } },
  );
  assert.equal(prunedRes.rowCount, 4);
  assert.ok(prunedRes.sqlStats.groupsPruned > 0, 'expected column row groups to be pruned');

  // Ordered byteSizeRange on :opaque-unordered fails closed before decrypting any page.
  await assert.rejects(
    () => handle.executeSql('SELECT eid FROM mail_message_index', { byteSizeRange: { lo: 100n, hi: 2000n } }),
    (e: unknown) => e instanceof SnapshotV2Error && e.code === ':kotobase.storage/opaque-unordered-range-refused',
  );

  // SQL writes refused fail-closed.
  for (const writeSql of [
    'DELETE FROM mail_message_index',
    "INSERT INTO mail_message_index VALUES (99, 'x')",
  ]) {
    await assert.rejects(
      () => handle.executeSql(writeSql),
      (e: unknown) => e instanceof SqlError && e.code === 'sql-write-refused',
    );
  }

  // Wrong pageKeyBytes32 fails closed with :snapshot-v2/aead-auth-failed.
  const wrongHandle = await openB2MailPrivateSnapshot(
    { packCid: result.packCid },
    { pageKeyBytes32: crypto.randomBytes(32), b2: b2Store.b2, fetchFn: b2Store.fetchFn },
  );
  await assert.rejects(
    () => wrongHandle.pointLookup(1n),
    (e: unknown) => e instanceof SnapshotV2Error && e.code === ':snapshot-v2/aead-auth-failed',
  );
  await assert.rejects(
    () => wrongHandle.executeSql('SELECT eid FROM mail_message_index'),
    (e: unknown) => e instanceof SnapshotV2Error && e.code === ':snapshot-v2/aead-auth-failed',
  );

  // 1-byte tamper inside an encrypted column-dag block deterministically fails closed with :block/cid-mismatch.
  const key = `ipld/snapshot-v2-private-packs/${result.packCid}`;
  const storedPack = b2Store.objects.get(key)!;
  const carv2 = new CarV2Reader(storedPack);
  const manifest = decodeCanonicalDagCbor<{ privateDirectory: { root: CidLink } }>(
    carv2.getBlock(carv2.roots[0], { verify: true }),
  );
  const dir = decodeCanonicalDagCbor<{ entries: Array<[CidLink, CidLink, string, bigint]> }>(
    carv2.getBlock(manifest.privateDirectory.root.cid, { verify: true }),
  );
  const colDirEntry = dir.entries.find((e) => e[2] === 'column-dag');
  assert.ok(colDirEntry, 'expected at least one column-dag encrypted page');
  const targetCid = colDirEntry[1].cid;
  const payloadOff = carv2.locatePayloadOffset(targetCid);
  assert.ok(payloadOff !== null, 'expected column-dag cipher block offset in CARv2 index');
  const cipherBytes = carv2.getBlock(targetCid, { verify: true });
  const byteOffset = Buffer.from(storedPack).indexOf(Buffer.from(cipherBytes), carv2.dataOffset + payloadOff);
  assert.ok(byteOffset >= 0, 'expected column-dag cipher bytes inside stored CARv2');
  const tampered = storedPack.slice();
  tampered[byteOffset + Math.min(8, cipherBytes.length - 1)] ^= 0x01;
  b2Store.objects.set(key, tampered);
  const tamperedHandle = await openB2MailPrivateSnapshot(
    { packCid: result.packCid },
    { pageKeyBytes32: pageKey, b2: b2Store.b2, fetchFn: b2Store.fetchFn },
  );
  await assert.rejects(
    () => tamperedHandle.executeSql('SELECT * FROM mail_message_index'),
    (e: unknown) => e instanceof SnapshotV2Error && e.code === ':block/cid-mismatch',
  );
});

test('security hardening: SSRF bypasses, pack CID pinning, envelope/id prefix collision, and binary Hozon magic bytes', async () => {
  // 1. Hardened SSRF & strict B2 host/bucket/prefix validation.
  assert.equal(isPrivateOrLoopbackHost('fcloud.example.com'), false, 'DNS names starting with fc must not false-positive as ULA');
  assert.equal(isPrivateOrLoopbackHost('fdns.example.com'), false, 'DNS names starting with fd must not false-positive as ULA');
  for (const host of ['[::ffff:127.0.0.1]', '[::ffff:169.254.169.254]', '[::]', '100.82.98.110', 'localhost.', 'foo.localhost', 'metadata.google.internal']) {
    assert.equal(isPrivateOrLoopbackHost(host), true, `expected ${host} to be classified private/loopback`);
  }
  const creds = { keyId: 'k', secret: 's', region: 'us-west-004' };
  for (const ep of [
    'https://[::ffff:127.0.0.1]',
    'https://[::ffff:169.254.169.254]',
    'https://[::]',
    'https://100.82.98.110',
    'https://localhost.',
    'https://foo.localhost',
    'https://metadata.google.internal',
  ]) {
    assert.throws(() => createDirectB2PrivatePackWriter({ ...creds, endpoint: ep }), assertBridgeErr('mail-target-private-host'));
  }
  assert.throws(() => validateB2TargetEndpoint('https://evil.example'), assertBridgeErr('mail-target-invalid-b2-host'));
  assert.throws(() => createDirectB2PrivatePackWriter({ ...creds, endpoint: 'https://evil.example' }), assertBridgeErr('mail-target-invalid-b2-host'));
  assert.throws(() => createDirectB2PrivatePackWriter({ ...creds, endpoint: 'https://s3.us-west-004.backblazeb2.com', bucket: 'INVALID!' }), assertBridgeErr('mail-target-invalid-bucket'));
  assert.throws(() => createDirectB2PrivatePackWriter({ ...creds, endpoint: 'https://s3.us-west-004.backblazeb2.com', prefix: '../etc/' }), assertBridgeErr('mail-target-invalid-prefix'));
  assert.throws(() => createDirectB2PrivatePackWriter({ ...creds, endpoint: 'https://s3.us-west-004.backblazeb2.com', prefix: '/leading/' }), assertBridgeErr('mail-target-invalid-prefix'));

  // 2. envelope/id exact segment binding (prefix collision abc vs abcdef rejected).
  const recipient = x25519Keypair();
  const pageKey = crypto.randomBytes(32);
  const r2 = new MemoryReadOnlyR2();
  const seeded = seedSealedMessage(r2, {
    inboxId: 'inbox_seg',
    receivedAt: '2026-12-29T09:00:00.000Z',
    subject: 'SEG_SUBJ',
    body: 'SEG_BODY',
    recipientPubRaw: recipient.publicKeyRaw,
  });
  const env = structuredClone(seeded.envelopeObj) as unknown as SealedMailEnvelopeJson;
  const collideEnv = {
    ...env,
    raw: { ...env.raw, 'envelope/id': `mail:inbox_seg:2026-12-29T09:00:00.000Z:${seeded.messageId}def:raw` },
  };
  const collisionStore = createMemoryB2PrivatePackStore();
  await assert.rejects(
    () => ingestSealedMailToPrivateSnapshotV2({
      source: {
        listMessages: async () => [{ inboxId: 'inbox_seg', messageId: seeded.messageId }],
        readMessage: async () => ({
          inboxId: 'inbox_seg',
          messageId: seeded.messageId,
          index: seeded.indexText,
          envelope: JSON.stringify(collideEnv),
          rawChunks: seeded.rawChunks,
          parsedChunks: seeded.parsedChunks,
        }),
      },
      pageKeyBytes32: pageKey,
      b2PackWriter: collisionStore.writer,
    }),
    assertBridgeErr('mail-envelope-id-mismatch'),
  );

  // 3. Binary magic-byte refusal in Hozon chunks (PNG, JPEG, GIF87a, GIF89a, RTF, UTF-8 BOM).
  const magicSamples = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(24).fill(0)]),
    new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(24).fill(0)]),
    new Uint8Array([...Buffer.from('GIF87a'), ...new Array(24).fill(0)]),
    new Uint8Array([...Buffer.from('GIF89a'), ...new Array(24).fill(0)]),
    new Uint8Array([...Buffer.from('{\\rtf1\\ansi'), ...new Array(24).fill(0)]),
    new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from('plaintext'), ...new Array(24).fill(0)]),
  ];
  for (const sample of magicSamples) {
    const cid = rawCid(sample);
    const digest = sha256Hex(sample);
    assert.throws(
      () => validateHozonAttachmentArtifact({
        manifest: {
          schema: HOZON_MANIFEST_SCHEMA,
          attachmentId: 'att_magic',
          source: 'gmail-attachment',
          account: 'personal',
          mimeType: 'application/octet-stream',
          sizeBytes: sample.length - 16,
          sealedRef: `hozon://personal/0123456789abcdef/att_magic#cid:${cid}`,
          sourceMessageDigest: 'a'.repeat(64),
          ciphertextDigest: digest,
          cid,
          envelopeId: 'hozon:personal:0123456789abcdef:att_magic',
        },
        envelope: {
          'envelope/id': 'hozon:personal:0123456789abcdef:att_magic',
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
        },
        sealedChunks: [sample],
      }),
      assertBridgeErr('mail-plaintext-payload-refused'),
    );
  }

  // 4. openB2MailPrivateSnapshot rejects non-B2/private endpoints & pack CID substitution/swap.
  const storeA = createMemoryB2PrivatePackStore();
  let packA = await ingestSealedMailToPrivateSnapshotV2({
    source: createMailRelayR2SourceReader(r2),
    pageKeyBytes32: pageKey,
    b2PackWriter: storeA.writer,
    snapshotEpoch: 1n,
  });
  // The length of a pack varies with its random bytes: take any two of the same length.
  const byLength = new Map([[packA.archiveBytes, packA]]);
  let packB = packA;
  for (let i = 0; i < 12; i++) {
    const r2B = new MemoryReadOnlyR2();
    seedSealedMessage(r2B, {
      inboxId: 'inbox_seg',
      receivedAt: `2026-12-29T09:01:${String(i).padStart(2, '0')}.000Z`,
      subject: 'SEG_SUBJ',
      body: 'SEG_BODY',
      recipientPubRaw: recipient.publicKeyRaw,
    });
    const cand = await ingestSealedMailToPrivateSnapshotV2({
      source: createMailRelayR2SourceReader(r2B),
      pageKeyBytes32: pageKey,
      b2PackWriter: storeA.writer,
      snapshotEpoch: 1n,
    });
    const same = byLength.get(cand.archiveBytes);
    if (same && same.packCid !== cand.packCid) {
      [packA, packB] = [same, cand];
      break;
    }
    byLength.set(cand.archiveBytes, cand);
  }
  assert.notEqual(packB.packCid, packA.packCid, 'expected distinct equal-length packB for substitution test');
  assert.equal(packB.archiveBytes, packA.archiveBytes);
  await assert.rejects(
    () => openB2MailPrivateSnapshot(
      { packCid: packA.packCid },
      { pageKeyBytes32: pageKey, b2: { ...storeA.b2, endpoint: 'https://evil.example' }, fetchFn: storeA.fetchFn },
    ),
    assertBridgeErr('mail-target-invalid-b2-host'),
  );
  const keyA = `ipld/snapshot-v2-private-packs/${packA.packCid}`;
  const keyB = `ipld/snapshot-v2-private-packs/${packB.packCid}`;
  const bytesA = storeA.objects.get(keyA)!;
  const bytesB = storeA.objects.get(keyB)!;
  storeA.objects.set(keyA, bytesB);
  await assert.rejects(
    () => openB2MailPrivateSnapshot({ packCid: packA.packCid }, { pageKeyBytes32: pageKey, b2: storeA.b2, fetchFn: storeA.fetchFn }),
    (e: unknown) => (e instanceof MailSnapshotBridgeError && e.code === 'mail-pack-cid-mismatch') || (e instanceof Error && e.message.includes('b2-pack-cid-mismatch')),
  );
  // Restore packA, open, then swap packB mid-session -> mail-pack-cid-mismatch / b2-pack-cid-mismatch.
  storeA.objects.set(keyA, bytesA);
  const opened = await openB2MailPrivateSnapshot(
    { packCid: packA.packCid, packBytes: bytesA.length },
    { pageKeyBytes32: pageKey, b2: storeA.b2, fetchFn: storeA.fetchFn },
  );
  storeA.objects.set(keyA, bytesB);
  await assert.rejects(
    () => opened.executeSql('SELECT COUNT(*) AS n FROM mail_message_index'),
    assertBridgeErr('mail-pack-cid-mismatch'),
  );
});
