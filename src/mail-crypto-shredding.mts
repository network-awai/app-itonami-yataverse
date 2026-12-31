// Per-inbox / per-epoch DEK hierarchy, crypto-shredding, and metadata
// correlation hardening primitives for Mail & Hozon (item:1698, AWAI-4778,
// AWAI-4011, YUBIN-5.7, AWAI-117).
//
// Design invariants:
//   - Each `(inboxId, epochId, policyWindow)` DEK is generated via CSPRNG
//     (32 random bytes) and wrapped under the owner root/master credential —
//     never derived deterministically from the master key alone — so destroying
//     the wrapped DEK record permanently makes immutable Backblaze B2 CARv2
//     ciphertext unrecoverable even by the owner master key holder.
//   - Every unwrap and payload open enforces exact scope binding (`inboxId`,
//     `epochId`, `policyWindow`, `scopeDigest`) and checks the shredded-epoch
//     registry fail-closed (`mail-epoch-dek-shredded`).
//   - Tombstone-free audit receipts (`MailCryptoShredReceipt`) record only
//     the opaque `scopeDigest` / `epochKeyId` and erasure booleans: zero
//     `inboxId`, zero `messageId`, zero addresses, zero content tombstones.
//   - Zero changes to `src/snapshot-v2/*` wire format or AWAI-4533 packs.
//   - Hybrid `X25519 + ML-KEM-768` (`AWAI-117`) interface is defined and fails
//     closed (`mail-dek-pq-hybrid-not-provisioned`) until PQC key material is
//     provisioned and audited.
//
// Erasable TypeScript only (Node 22/24/26 native strip-types, zero extra deps).

import crypto from 'node:crypto';

export const MAIL_DEK_HIERARCHY_SCHEMA = 'yataverse.mail-dek-hierarchy/v1' as const;
export const MAIL_WRAPPED_EPOCH_DEK_SCHEMA = 'yataverse.mail-wrapped-epoch-dek/v1' as const;
export const MAIL_EPOCH_SEALED_PAYLOAD_SCHEMA = 'yataverse.mail-epoch-sealed-payload/v1' as const;
export const MAIL_CRYPTO_SHRED_RECEIPT_SCHEMA = 'yataverse.mail-crypto-shred-receipt/v1' as const;
export const MAIL_PQ_HYBRID_KEM_INTERFACE_VERSION = 'x25519-mlkem768-reserved/v1' as const;

export const DEFAULT_CARV2_PADDING_BUCKETS = Object.freeze([
  65536,
  262144,
  1048576,
  4194304,
  16777216,
] as const);

const SAFE_SCOPE_SEGMENT_RE = /^[A-Za-z0-9._-]{1,128}$/;
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;
const GCM_NONCE_BYTES = 12;
const GCM_TAG_BYTES = 16;
const DEK_BYTES = 32;
const WRAP_INFO_SYMMETRIC = 'yataverse.mail-dek-wrap/hkdf-aes256gcm/v1';
const WRAP_INFO_X25519 = 'yataverse.mail-dek-wrap/x25519-hkdf-aes256gcm/v1';
const PAYLOAD_AAD_PREFIX = 'yataverse.mail-epoch-payload/v1';
const DIGEST_HMAC_INFO_PREFIX = 'yataverse.mail-scoped-source-digest/v1';

const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');

export type MailDekErrorCode =
  | 'mail-dek-invalid-master-key'
  | 'mail-dek-invalid-scope'
  | 'mail-dek-invalid-envelope'
  | 'mail-dek-scope-mismatch'
  | 'mail-dek-unwrap-auth-failed'
  | 'mail-epoch-dek-shredded'
  | 'mail-dek-payload-auth-failed'
  | 'mail-dek-invalid-payload'
  | 'mail-dek-remaining-copies-detected'
  | 'mail-dek-pq-hybrid-not-provisioned'
  | 'mail-dek-invalid-hardening-input';

export class MailCryptoShreddingError extends Error {
  readonly code: MailDekErrorCode;

  constructor(code: MailDekErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'MailCryptoShreddingError';
    this.code = code;
  }
}

function fail(code: MailDekErrorCode, detail?: string): never {
  throw new MailCryptoShreddingError(code, detail);
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function sha256Bytes(bytes: Uint8Array): Buffer {
  return crypto.createHash('sha256').update(bytes).digest();
}

function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  return 'null';
}

function encodeB64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

function decodeB64UrlExact(value: unknown, expectedBytes: number, code: MailDekErrorCode, label: string): Uint8Array {
  if (typeof value !== 'string' || value.length === 0 || !B64URL_RE.test(value)) {
    fail(code, `${label} must be canonical unpadded base64url`);
  }
  const buf = Buffer.from(value, 'base64url');
  if (buf.length !== expectedBytes || buf.toString('base64url') !== value) {
    fail(code, `${label} must decode to exactly ${expectedBytes} bytes`);
  }
  return new Uint8Array(buf);
}

function decodeB64UrlMin(value: unknown, minBytes: number, code: MailDekErrorCode, label: string): Uint8Array {
  if (typeof value !== 'string' || value.length === 0 || !B64URL_RE.test(value)) {
    fail(code, `${label} must be canonical unpadded base64url`);
  }
  const buf = Buffer.from(value, 'base64url');
  if (buf.length < minBytes || buf.toString('base64url') !== value) {
    fail(code, `${label} must decode to at least ${minBytes} bytes`);
  }
  return new Uint8Array(buf);
}

function hkdfSha256(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, len: number): Uint8Array {
  return new Uint8Array(crypto.hkdfSync('sha256', ikm, salt, info, len));
}

function x25519PrivateKeyObject(raw: Uint8Array): crypto.KeyObject {
  if (!(raw instanceof Uint8Array) || raw.length !== 32) {
    fail('mail-dek-invalid-master-key', 'X25519 private key must be 32 bytes');
  }
  return crypto.createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, raw]),
    format: 'der',
    type: 'pkcs8',
  });
}

function x25519PublicKeyObject(raw: Uint8Array): crypto.KeyObject {
  if (!(raw instanceof Uint8Array) || raw.length !== 32) {
    fail('mail-dek-invalid-master-key', 'X25519 public key must be 32 bytes');
  }
  return crypto.createPublicKey({
    key: Buffer.concat([X25519_SPKI_PREFIX, raw]),
    format: 'der',
    type: 'spki',
  });
}

function x25519PublicRaw(keyObj: crypto.KeyObject): Uint8Array {
  const der = keyObj.export({ format: 'der', type: 'spki' }) as Buffer;
  return new Uint8Array(der.subarray(der.length - 32));
}

function assertValidIsoUtc(value: unknown, code: MailDekErrorCode, label: string): string {
  if (typeof value !== 'string' || !ISO_UTC_RE.test(value) || !Number.isFinite(Date.parse(value))) {
    fail(code, `${label} must be a valid UTC ISO-8601 timestamp`);
  }
  return value;
}

function assertSafeScopeSegment(value: unknown, label: string): string {
  if (
    typeof value !== 'string' ||
    !SAFE_SCOPE_SEGMENT_RE.test(value) ||
    value.includes('..') ||
    value.includes('@')
  ) {
    fail('mail-dek-invalid-scope', `${label} must match ${SAFE_SCOPE_SEGMENT_RE} without '..' or '@'`);
  }
  return value;
}

/** Overwrite a mutable key buffer with zeros in place. */
export function zeroizeBytes(buf: Uint8Array): void {
  buf.fill(0);
}

// ── Public Types ─────────────────────────────────────────────────────────────

export interface MailEpochPolicyWindow {
  readonly startsAt: string;
  readonly expiresAt: string;
  readonly bodyRetentionDays: number;
  readonly metadataRetentionDays: number;
}

export interface MailEpochScope {
  readonly inboxId: string;
  readonly epochId: string;
  readonly policyWindow: MailEpochPolicyWindow;
}

export interface MailEpochScopeCommitment {
  readonly scopeDigest: string;
  readonly epochKeyId: string;
}

export type MailDekWrapAlg = 'hkdf-aes-256-gcm' | 'x25519-hkdf-aes-256-gcm' | 'x25519+ml-kem-768';

export type MailOwnerMasterCredential =
  | { readonly alg: 'hkdf-aes-256-gcm'; readonly masterKeyBytes32: Uint8Array }
  | {
    readonly alg: 'x25519-hkdf-aes-256-gcm';
    readonly ownerPublicKeyBytes32: Uint8Array;
    readonly ownerPrivateKeyBytes32?: Uint8Array;
  }
  | {
    readonly alg: 'x25519+ml-kem-768';
    readonly hybridKemProvider?: MailHybridKemProvider;
  };

/**
 * Reserved hybrid post-quantum KEM interface (`AWAI-117`: X25519 + ML-KEM-768).
 * Implementations are not yet provisioned; callers selecting `x25519+ml-kem-768`
 * fail closed with `mail-dek-pq-hybrid-not-provisioned`.
 */
export interface MailHybridKemProvider {
  readonly interfaceVersion: typeof MAIL_PQ_HYBRID_KEM_INTERFACE_VERSION;
  readonly alg: 'x25519+ml-kem-768';
  encapsulate(
    recipientX25519Public32: Uint8Array,
    recipientMlKem768Public: Uint8Array,
    scopeDigest: string,
  ): Promise<{ readonly ciphertext: Uint8Array; readonly sharedSecretBytes32: Uint8Array }>;
  decapsulate(
    ciphertext: Uint8Array,
    scopeDigest: string,
  ): Promise<Uint8Array>;
}

export interface MailWrappedEpochDekEnvelope {
  readonly schema: typeof MAIL_WRAPPED_EPOCH_DEK_SCHEMA;
  readonly hierarchySchema: typeof MAIL_DEK_HIERARCHY_SCHEMA;
  readonly dekVersion: 1;
  readonly wrapAlg: 'hkdf-aes-256-gcm' | 'x25519-hkdf-aes-256-gcm';
  readonly epochKeyId: string;
  readonly scopeDigest: string;
  readonly salt: string;
  readonly ephemeralPublic?: string;
  readonly ownerPublic?: string;
  readonly nonce: string;
  readonly wrappedDek: string;
  readonly dekFingerprint: string;
  readonly policyWindow: MailEpochPolicyWindow;
  readonly createdAt: string;
}

export type MailPayloadKind = 'mail-index' | 'mail-block' | 'hozon-index' | 'hozon-block' | 'snapshot-page';

export interface SealedMailEpochPayload {
  readonly schema: typeof MAIL_EPOCH_SEALED_PAYLOAD_SCHEMA;
  readonly epochKeyId: string;
  readonly scopeDigest: string;
  readonly payloadKind: MailPayloadKind;
  readonly blockId: string;
  readonly nonce: string;
  readonly ciphertext: string;
}

export type MailCryptoShredReason =
  | 'owner-erasure-request'
  | 'retention-window-expired'
  | 'key-rotation-retire'
  | 'incident-revocation';

export interface MailCryptoShredReceipt {
  readonly schema: typeof MAIL_CRYPTO_SHRED_RECEIPT_SCHEMA;
  readonly epochKeyId: string;
  readonly scopeDigest: string;
  readonly reason: MailCryptoShredReason;
  readonly erased: true;
  readonly inMemoryKeyZeroed: true;
  readonly remainingWrappedCopies: 0;
  readonly tombstoneFree: true;
  readonly piiRetained: false;
  readonly b2ImmutableCiphertextUnrecoverable: true;
  readonly erasedAt: string;
  readonly compactionScheduledAt: string | null;
  readonly receiptDigest: string;
}

export interface MailDekShredOptions {
  readonly reason: MailCryptoShredReason;
  readonly erasedAt?: string;
  readonly remainingCopyChecker?: (scopeDigest: string, epochKeyId: string) => number;
  readonly compactionScheduledAt?: string | null;
}

export interface MailDekProvisionResult {
  readonly envelope: MailWrappedEpochDekEnvelope;
  readonly epochKeyId: string;
  readonly scopeDigest: string;
}

// ── Scope Validation & Commitment ────────────────────────────────────────────

function normalizePolicyWindow(raw: MailEpochPolicyWindow): MailEpochPolicyWindow {
  if (!raw || typeof raw !== 'object') {
    fail('mail-dek-invalid-scope', 'policyWindow is required');
  }
  const startsAt = assertValidIsoUtc(raw.startsAt, 'mail-dek-invalid-scope', 'policyWindow.startsAt');
  const expiresAt = assertValidIsoUtc(raw.expiresAt, 'mail-dek-invalid-scope', 'policyWindow.expiresAt');
  if (Date.parse(expiresAt) <= Date.parse(startsAt)) {
    fail('mail-dek-invalid-scope', 'policyWindow.expiresAt must be strictly after startsAt');
  }
  if (!Number.isSafeInteger(raw.bodyRetentionDays) || raw.bodyRetentionDays < 1) {
    fail('mail-dek-invalid-scope', 'policyWindow.bodyRetentionDays must be a positive safe integer');
  }
  if (!Number.isSafeInteger(raw.metadataRetentionDays) || raw.metadataRetentionDays < 1) {
    fail('mail-dek-invalid-scope', 'policyWindow.metadataRetentionDays must be a positive safe integer');
  }
  return {
    startsAt,
    expiresAt,
    bodyRetentionDays: raw.bodyRetentionDays,
    metadataRetentionDays: raw.metadataRetentionDays,
  };
}

function normalizeScope(scope: MailEpochScope): MailEpochScope {
  if (!scope || typeof scope !== 'object') {
    fail('mail-dek-invalid-scope', 'scope is required');
  }
  return {
    inboxId: assertSafeScopeSegment(scope.inboxId, 'inboxId'),
    epochId: assertSafeScopeSegment(scope.epochId, 'epochId'),
    policyWindow: normalizePolicyWindow(scope.policyWindow),
  };
}

export function computeEpochScopeCommitment(scope: MailEpochScope): MailEpochScopeCommitment {
  const normalized = normalizeScope(scope);
  const preimage = canonicalJson({
    schema: MAIL_DEK_HIERARCHY_SCHEMA,
    inboxId: normalized.inboxId,
    epochId: normalized.epochId,
    policyWindow: normalized.policyWindow,
  });
  const scopeDigest = sha256Hex(Buffer.from(preimage, 'utf8'));
  return {
    scopeDigest,
    epochKeyId: `mdek:${scopeDigest.slice(0, 24)}`,
  };
}

function buildWrapAad(
  scopeDigest: string,
  dekVersion: number,
  wrapAlg: string,
  extraHex = '',
): Buffer {
  return Buffer.from(`${MAIL_WRAPPED_EPOCH_DEK_SCHEMA}|${scopeDigest}|v${dekVersion}|${wrapAlg}|${extraHex}`, 'utf8');
}

function buildPayloadAad(scopeDigest: string, payloadKind: MailPayloadKind, blockId: string): Buffer {
  return Buffer.from(`${PAYLOAD_AAD_PREFIX}|${scopeDigest}|${payloadKind}|${blockId}`, 'utf8');
}

const VALID_PAYLOAD_KINDS: ReadonlySet<string> = new Set([
  'mail-index',
  'mail-block',
  'hozon-index',
  'hozon-block',
  'snapshot-page',
]);

const VALID_SHRED_REASONS: ReadonlySet<string> = new Set([
  'owner-erasure-request',
  'retention-window-expired',
  'key-rotation-retire',
  'incident-revocation',
]);

// ── Wrapped DEK Creation & Unwrapping ────────────────────────────────────────

/**
 * Generate a fresh CSPRNG 32-byte epoch DEK and wrap it under the owner master
 * credential, bound cryptographically to `(inboxId, epochId, policyWindow)`.
 * The raw DEK is zeroed before returning; only the ciphertext envelope leaves.
 */
export function createWrappedEpochDek(
  scope: MailEpochScope,
  ownerCredential: MailOwnerMasterCredential,
  opts: { readonly createdAt?: string } = {},
): MailDekProvisionResult {
  const normalized = normalizeScope(scope);
  const commitment = computeEpochScopeCommitment(normalized);
  const createdAt = opts.createdAt !== undefined
    ? assertValidIsoUtc(opts.createdAt, 'mail-dek-invalid-envelope', 'createdAt')
    : new Date().toISOString();

  if (!ownerCredential || typeof ownerCredential !== 'object') {
    fail('mail-dek-invalid-master-key', 'ownerCredential is required');
  }
  if (ownerCredential.alg === 'x25519+ml-kem-768') {
    fail(
      'mail-dek-pq-hybrid-not-provisioned',
      `hybrid KEM ${MAIL_PQ_HYBRID_KEM_INTERFACE_VERSION} is reserved for AWAI-117 and not yet provisioned`,
    );
  }

  const dekBytes = new Uint8Array(crypto.randomBytes(DEK_BYTES));
  const dekFingerprint = `sha256:${sha256Hex(dekBytes).slice(0, 16)}`;
  const nonce = new Uint8Array(crypto.randomBytes(GCM_NONCE_BYTES));
  let kek: Uint8Array | null = null;
  let shared: Uint8Array | null = null;

  try {
    if (ownerCredential.alg === 'hkdf-aes-256-gcm') {
      const master = ownerCredential.masterKeyBytes32;
      if (!(master instanceof Uint8Array) || master.length !== 32) {
        fail('mail-dek-invalid-master-key', 'masterKeyBytes32 must be exactly 32 bytes');
      }
      const salt = new Uint8Array(crypto.randomBytes(32));
      kek = hkdfSha256(
        master,
        salt,
        Buffer.from(`${WRAP_INFO_SYMMETRIC}|${commitment.scopeDigest}`, 'utf8'),
        32,
      );
      const cipher = crypto.createCipheriv('aes-256-gcm', kek, nonce, { authTagLength: GCM_TAG_BYTES });
      cipher.setAAD(buildWrapAad(commitment.scopeDigest, 1, 'hkdf-aes-256-gcm'));
      const wrapped = Buffer.concat([cipher.update(dekBytes), cipher.final(), cipher.getAuthTag()]);
      const envelope: MailWrappedEpochDekEnvelope = {
        schema: MAIL_WRAPPED_EPOCH_DEK_SCHEMA,
        hierarchySchema: MAIL_DEK_HIERARCHY_SCHEMA,
        dekVersion: 1,
        wrapAlg: 'hkdf-aes-256-gcm',
        epochKeyId: commitment.epochKeyId,
        scopeDigest: commitment.scopeDigest,
        salt: encodeB64Url(salt),
        nonce: encodeB64Url(nonce),
        wrappedDek: encodeB64Url(wrapped),
        dekFingerprint,
        policyWindow: normalized.policyWindow,
        createdAt,
      };
      return { envelope, epochKeyId: commitment.epochKeyId, scopeDigest: commitment.scopeDigest };
    }

    if (ownerCredential.alg === 'x25519-hkdf-aes-256-gcm') {
      const ownerPub = ownerCredential.ownerPublicKeyBytes32;
      if (!(ownerPub instanceof Uint8Array) || ownerPub.length !== 32) {
        fail('mail-dek-invalid-master-key', 'ownerPublicKeyBytes32 must be exactly 32 bytes');
      }
      const eph = crypto.generateKeyPairSync('x25519');
      const ephPub = x25519PublicRaw(eph.publicKey);
      shared = new Uint8Array(
        crypto.diffieHellman({
          privateKey: eph.privateKey,
          publicKey: x25519PublicKeyObject(ownerPub),
        }),
      );
      const salt = Buffer.concat([ephPub, ownerPub]);
      kek = hkdfSha256(
        shared,
        salt,
        Buffer.from(`${WRAP_INFO_X25519}|${commitment.scopeDigest}`, 'utf8'),
        32,
      );
      const extraHex = `${Buffer.from(ephPub).toString('hex')}|${Buffer.from(ownerPub).toString('hex')}`;
      const cipher = crypto.createCipheriv('aes-256-gcm', kek, nonce, { authTagLength: GCM_TAG_BYTES });
      cipher.setAAD(buildWrapAad(commitment.scopeDigest, 1, 'x25519-hkdf-aes-256-gcm', extraHex));
      const wrapped = Buffer.concat([cipher.update(dekBytes), cipher.final(), cipher.getAuthTag()]);
      const envelope: MailWrappedEpochDekEnvelope = {
        schema: MAIL_WRAPPED_EPOCH_DEK_SCHEMA,
        hierarchySchema: MAIL_DEK_HIERARCHY_SCHEMA,
        dekVersion: 1,
        wrapAlg: 'x25519-hkdf-aes-256-gcm',
        epochKeyId: commitment.epochKeyId,
        scopeDigest: commitment.scopeDigest,
        salt: encodeB64Url(salt),
        ephemeralPublic: encodeB64Url(ephPub),
        ownerPublic: encodeB64Url(ownerPub),
        nonce: encodeB64Url(nonce),
        wrappedDek: encodeB64Url(wrapped),
        dekFingerprint,
        policyWindow: normalized.policyWindow,
        createdAt,
      };
      return { envelope, epochKeyId: commitment.epochKeyId, scopeDigest: commitment.scopeDigest };
    }

    fail('mail-dek-invalid-master-key', 'unsupported ownerCredential algorithm');
  } finally {
    zeroizeBytes(dekBytes);
    if (kek) zeroizeBytes(kek);
    if (shared) zeroizeBytes(shared);
  }
}

function validateEnvelopeShape(envelope: MailWrappedEpochDekEnvelope): void {
  if (!envelope || typeof envelope !== 'object') {
    fail('mail-dek-invalid-envelope', 'envelope must be an object');
  }
  if (envelope.schema !== MAIL_WRAPPED_EPOCH_DEK_SCHEMA) {
    fail('mail-dek-invalid-envelope', 'unexpected envelope schema');
  }
  if (envelope.hierarchySchema !== MAIL_DEK_HIERARCHY_SCHEMA) {
    fail('mail-dek-invalid-envelope', 'unexpected hierarchySchema');
  }
  if (envelope.dekVersion !== 1) {
    fail('mail-dek-invalid-envelope', 'unsupported dekVersion');
  }
  if (envelope.wrapAlg !== 'hkdf-aes-256-gcm' && envelope.wrapAlg !== 'x25519-hkdf-aes-256-gcm') {
    fail('mail-dek-invalid-envelope', 'unsupported wrapAlg');
  }
  if (!SHA256_HEX_RE.test(envelope.scopeDigest)) {
    fail('mail-dek-invalid-envelope', 'invalid scopeDigest');
  }
  if (envelope.epochKeyId !== `mdek:${envelope.scopeDigest.slice(0, 24)}`) {
    fail('mail-dek-invalid-envelope', 'epochKeyId does not match scopeDigest');
  }
  if (!/^sha256:[0-9a-f]{16}$/.test(envelope.dekFingerprint)) {
    fail('mail-dek-invalid-envelope', 'invalid dekFingerprint');
  }
  assertValidIsoUtc(envelope.createdAt, 'mail-dek-invalid-envelope', 'createdAt');
  normalizePolicyWindow(envelope.policyWindow);
}

/**
 * Unwrap an epoch DEK envelope after enforcing shredded-epoch revocation,
 * exact scope binding (`inboxId`, `epochId`, `policyWindow`), AEAD tag,
 * and DEK fingerprint verification.
 */
export function unwrapEpochDek(
  envelope: MailWrappedEpochDekEnvelope,
  ownerCredential: MailOwnerMasterCredential,
  expectedScope: MailEpochScope,
  registry?: MailEpochDekRegistry,
): Uint8Array {
  const normalizedExpected = normalizeScope(expectedScope);
  const expectedCommitment = computeEpochScopeCommitment(normalizedExpected);
  if (registry?.isShredded(normalizedExpected)) {
    fail('mail-epoch-dek-shredded', `epoch DEK ${expectedCommitment.epochKeyId} has been crypto-shredded`);
  }
  validateEnvelopeShape(envelope);
  if (
    envelope.scopeDigest !== expectedCommitment.scopeDigest ||
    envelope.epochKeyId !== expectedCommitment.epochKeyId ||
    canonicalJson(envelope.policyWindow) !== canonicalJson(normalizedExpected.policyWindow)
  ) {
    fail('mail-dek-scope-mismatch', 'wrapped DEK scope does not match expected inbox/epoch/policyWindow');
  }
  if (!ownerCredential || typeof ownerCredential !== 'object') {
    fail('mail-dek-invalid-master-key', 'ownerCredential is required');
  }
  if (ownerCredential.alg === 'x25519+ml-kem-768') {
    fail(
      'mail-dek-pq-hybrid-not-provisioned',
      `hybrid KEM ${MAIL_PQ_HYBRID_KEM_INTERFACE_VERSION} is reserved for AWAI-117 and not yet provisioned`,
    );
  }
  if (ownerCredential.alg !== envelope.wrapAlg) {
    fail('mail-dek-invalid-master-key', `credential alg '${ownerCredential.alg}' does not match envelope wrapAlg '${envelope.wrapAlg}'`);
  }

  const nonce = decodeB64UrlExact(envelope.nonce, GCM_NONCE_BYTES, 'mail-dek-invalid-envelope', 'nonce');
  const wrapped = decodeB64UrlExact(envelope.wrappedDek, DEK_BYTES + GCM_TAG_BYTES, 'mail-dek-invalid-envelope', 'wrappedDek');
  let kek: Uint8Array | null = null;
  let shared: Uint8Array | null = null;

  try {
    let aad: Buffer;
    if (envelope.wrapAlg === 'hkdf-aes-256-gcm') {
      const cred = ownerCredential as { readonly alg: 'hkdf-aes-256-gcm'; readonly masterKeyBytes32: Uint8Array };
      if (!(cred.masterKeyBytes32 instanceof Uint8Array) || cred.masterKeyBytes32.length !== 32) {
        fail('mail-dek-invalid-master-key', 'masterKeyBytes32 must be exactly 32 bytes');
      }
      const salt = decodeB64UrlExact(envelope.salt, 32, 'mail-dek-invalid-envelope', 'salt');
      kek = hkdfSha256(
        cred.masterKeyBytes32,
        salt,
        Buffer.from(`${WRAP_INFO_SYMMETRIC}|${envelope.scopeDigest}`, 'utf8'),
        32,
      );
      aad = buildWrapAad(envelope.scopeDigest, envelope.dekVersion, envelope.wrapAlg);
    } else {
      const cred = ownerCredential as {
        readonly alg: 'x25519-hkdf-aes-256-gcm';
        readonly ownerPublicKeyBytes32: Uint8Array;
        readonly ownerPrivateKeyBytes32?: Uint8Array;
      };
      if (!(cred.ownerPrivateKeyBytes32 instanceof Uint8Array) || cred.ownerPrivateKeyBytes32.length !== 32) {
        fail('mail-dek-invalid-master-key', 'ownerPrivateKeyBytes32 is required to unwrap X25519 epoch DEK');
      }
      const ephPub = decodeB64UrlExact(envelope.ephemeralPublic, 32, 'mail-dek-invalid-envelope', 'ephemeralPublic');
      const envOwnerPub = decodeB64UrlExact(envelope.ownerPublic, 32, 'mail-dek-invalid-envelope', 'ownerPublic');
      const salt = decodeB64UrlExact(envelope.salt, 64, 'mail-dek-invalid-envelope', 'salt');
      if (!Buffer.from(salt).equals(Buffer.concat([ephPub, envOwnerPub]))) {
        fail('mail-dek-invalid-envelope', 'X25519 salt does not match ephemeralPublic||ownerPublic');
      }
      if (
        cred.ownerPublicKeyBytes32 instanceof Uint8Array &&
        cred.ownerPublicKeyBytes32.length === 32 &&
        !Buffer.from(cred.ownerPublicKeyBytes32).equals(envOwnerPub)
      ) {
        fail('mail-dek-unwrap-auth-failed', 'owner public key mismatch');
      }
      shared = new Uint8Array(
        crypto.diffieHellman({
          privateKey: x25519PrivateKeyObject(cred.ownerPrivateKeyBytes32),
          publicKey: x25519PublicKeyObject(ephPub),
        }),
      );
      kek = hkdfSha256(
        shared,
        salt,
        Buffer.from(`${WRAP_INFO_X25519}|${envelope.scopeDigest}`, 'utf8'),
        32,
      );
      const extraHex = `${Buffer.from(ephPub).toString('hex')}|${Buffer.from(envOwnerPub).toString('hex')}`;
      aad = buildWrapAad(envelope.scopeDigest, envelope.dekVersion, envelope.wrapAlg, extraHex);
    }

    const decipher = crypto.createDecipheriv('aes-256-gcm', kek, nonce, { authTagLength: GCM_TAG_BYTES });
    decipher.setAAD(aad);
    decipher.setAuthTag(wrapped.subarray(DEK_BYTES));
    let rawDek: Buffer;
    try {
      rawDek = Buffer.concat([decipher.update(wrapped.subarray(0, DEK_BYTES)), decipher.final()]);
    } catch {
      fail('mail-dek-unwrap-auth-failed', 'epoch DEK AEAD authentication failed');
    }
    if (rawDek.length !== DEK_BYTES) {
      rawDek.fill(0);
      fail('mail-dek-unwrap-auth-failed', 'unwrapped DEK length mismatch');
    }
    const gotFp = `sha256:${sha256Hex(rawDek).slice(0, 16)}`;
    if (gotFp !== envelope.dekFingerprint) {
      rawDek.fill(0);
      fail('mail-dek-unwrap-auth-failed', 'epoch DEK fingerprint mismatch');
    }
    const out = new Uint8Array(rawDek);
    rawDek.fill(0);
    return out;
  } finally {
    if (kek) zeroizeBytes(kek);
    if (shared) zeroizeBytes(shared);
  }
}

// ── Per-Epoch Payload Seal & Open ────────────────────────────────────────────

export function sealMailEpochPayload(
  epochDek32: Uint8Array,
  scope: MailEpochScope,
  payloadKind: MailPayloadKind,
  blockId: string,
  plaintext: Uint8Array,
  registry?: MailEpochDekRegistry,
): SealedMailEpochPayload {
  const normalized = normalizeScope(scope);
  const commitment = computeEpochScopeCommitment(normalized);
  if (registry?.isShredded(normalized)) {
    fail('mail-epoch-dek-shredded', `epoch DEK ${commitment.epochKeyId} has been crypto-shredded`);
  }
  if (!(epochDek32 instanceof Uint8Array) || epochDek32.length !== DEK_BYTES) {
    fail('mail-dek-invalid-payload', 'epochDek32 must be exactly 32 bytes');
  }
  if (!VALID_PAYLOAD_KINDS.has(payloadKind)) {
    fail('mail-dek-invalid-payload', `invalid payloadKind '${String(payloadKind)}'`);
  }
  const safeBlockId = assertSafeScopeSegment(blockId, 'blockId');
  if (!(plaintext instanceof Uint8Array)) {
    fail('mail-dek-invalid-payload', 'plaintext must be a Uint8Array');
  }
  const nonce = new Uint8Array(crypto.randomBytes(GCM_NONCE_BYTES));
  const cipher = crypto.createCipheriv('aes-256-gcm', epochDek32, nonce, { authTagLength: GCM_TAG_BYTES });
  cipher.setAAD(buildPayloadAad(commitment.scopeDigest, payloadKind, safeBlockId));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return {
    schema: MAIL_EPOCH_SEALED_PAYLOAD_SCHEMA,
    epochKeyId: commitment.epochKeyId,
    scopeDigest: commitment.scopeDigest,
    payloadKind,
    blockId: safeBlockId,
    nonce: encodeB64Url(nonce),
    ciphertext: encodeB64Url(ciphertext),
  };
}

export function openMailEpochPayload(
  epochDek32: Uint8Array,
  scope: MailEpochScope,
  sealedPayload: SealedMailEpochPayload,
  registry?: MailEpochDekRegistry,
): Uint8Array {
  const normalized = normalizeScope(scope);
  const commitment = computeEpochScopeCommitment(normalized);
  if (registry?.isShredded(normalized)) {
    fail('mail-epoch-dek-shredded', `epoch DEK ${commitment.epochKeyId} has been crypto-shredded`);
  }
  if (!sealedPayload || typeof sealedPayload !== 'object' || sealedPayload.schema !== MAIL_EPOCH_SEALED_PAYLOAD_SCHEMA) {
    fail('mail-dek-invalid-payload', 'invalid sealed payload schema');
  }
  if (
    sealedPayload.scopeDigest !== commitment.scopeDigest ||
    sealedPayload.epochKeyId !== commitment.epochKeyId
  ) {
    fail('mail-dek-scope-mismatch', 'sealed payload scope does not match expected inbox/epoch/policyWindow');
  }
  if (!VALID_PAYLOAD_KINDS.has(sealedPayload.payloadKind)) {
    fail('mail-dek-invalid-payload', 'invalid payloadKind');
  }
  const safeBlockId = assertSafeScopeSegment(sealedPayload.blockId, 'blockId');
  if (!(epochDek32 instanceof Uint8Array) || epochDek32.length !== DEK_BYTES) {
    fail('mail-dek-invalid-payload', 'epochDek32 must be exactly 32 bytes');
  }
  const nonce = decodeB64UrlExact(sealedPayload.nonce, GCM_NONCE_BYTES, 'mail-dek-invalid-payload', 'nonce');
  const ctWithTag = decodeB64UrlMin(sealedPayload.ciphertext, GCM_TAG_BYTES, 'mail-dek-invalid-payload', 'ciphertext');
  const decipher = crypto.createDecipheriv('aes-256-gcm', epochDek32, nonce, { authTagLength: GCM_TAG_BYTES });
  decipher.setAAD(buildPayloadAad(commitment.scopeDigest, sealedPayload.payloadKind, safeBlockId));
  decipher.setAuthTag(ctWithTag.subarray(ctWithTag.length - GCM_TAG_BYTES));
  try {
    return new Uint8Array(
      Buffer.concat([decipher.update(ctWithTag.subarray(0, ctWithTag.length - GCM_TAG_BYTES)), decipher.final()]),
    );
  } catch {
    fail('mail-dek-payload-auth-failed', 'epoch payload AEAD authentication failed');
  }
}

// ── Crypto-Shredding DEK Registry & Tombstone-Free Audit Receipts ───────────

/**
 * In-memory registry modelling host-keystore wrapped epoch DEKs, active DEK
 * caches, and irreversible tombstone-free crypto-shredding (`YUBIN-5.7`).
 */
export class MailEpochDekRegistry {
  private readonly activeEnvelopes = new Map<string, MailWrappedEpochDekEnvelope>();
  private readonly cachedDeks = new Map<string, Uint8Array[]>();
  private readonly shreddedScopes = new Set<string>();
  private readonly shredReceipts = new Map<string, MailCryptoShredReceipt>();

  isShredded(scope: MailEpochScope): boolean {
    const { scopeDigest } = computeEpochScopeCommitment(scope);
    return this.shreddedScopes.has(scopeDigest);
  }

  hasActiveEnvelope(scope: MailEpochScope): boolean {
    const { scopeDigest } = computeEpochScopeCommitment(scope);
    return this.activeEnvelopes.has(scopeDigest);
  }

  getActiveEnvelope(scope: MailEpochScope): MailWrappedEpochDekEnvelope | null {
    const { scopeDigest } = computeEpochScopeCommitment(scope);
    return this.activeEnvelopes.get(scopeDigest) ?? null;
  }

  getShredReceipt(scopeDigest: string): MailCryptoShredReceipt | null {
    return this.shredReceipts.get(scopeDigest) ?? null;
  }

  provisionEpochDek(
    scope: MailEpochScope,
    ownerCredential: MailOwnerMasterCredential,
    opts: { readonly createdAt?: string } = {},
  ): MailDekProvisionResult {
    const normalized = normalizeScope(scope);
    const commitment = computeEpochScopeCommitment(normalized);
    if (this.shreddedScopes.has(commitment.scopeDigest)) {
      fail('mail-epoch-dek-shredded', `epoch DEK ${commitment.epochKeyId} was permanently shredded`);
    }
    const result = createWrappedEpochDek(normalized, ownerCredential, opts);
    this.activeEnvelopes.set(commitment.scopeDigest, result.envelope);
    return result;
  }

  /**
   * Unwrap and track the returned mutable DEK buffer so `shredEpochDek` zeroes
   * every cached reference held by this registry in place.
   */
  openEpochDek(
    scope: MailEpochScope,
    ownerCredential: MailOwnerMasterCredential,
  ): Uint8Array {
    const normalized = normalizeScope(scope);
    const commitment = computeEpochScopeCommitment(normalized);
    if (this.shreddedScopes.has(commitment.scopeDigest)) {
      fail('mail-epoch-dek-shredded', `epoch DEK ${commitment.epochKeyId} has been crypto-shredded`);
    }
    const envelope = this.activeEnvelopes.get(commitment.scopeDigest);
    if (!envelope) {
      fail('mail-dek-invalid-envelope', `no active wrapped DEK for ${commitment.epochKeyId}`);
    }
    const dek = unwrapEpochDek(envelope, ownerCredential, normalized, this);
    const list = this.cachedDeks.get(commitment.scopeDigest) ?? [];
    list.push(dek);
    this.cachedDeks.set(commitment.scopeDigest, list);
    return dek;
  }

  /**
   * Destroy the `(inboxId, epochId)` wrapped DEK record, zeroize every tracked
   * in-memory DEK buffer, assert zero remaining wrapped copies, mark the
   * `scopeDigest` shredded, and emit a tombstone-free, zero-PII audit receipt.
   */
  shredEpochDek(
    scope: MailEpochScope,
    opts: MailDekShredOptions,
  ): MailCryptoShredReceipt {
    const normalized = normalizeScope(scope);
    const commitment = computeEpochScopeCommitment(normalized);
    if (!opts || !VALID_SHRED_REASONS.has(opts.reason)) {
      fail('mail-dek-invalid-payload', 'invalid crypto-shred reason');
    }
    const erasedAt = opts.erasedAt !== undefined
      ? assertValidIsoUtc(opts.erasedAt, 'mail-dek-invalid-payload', 'erasedAt')
      : new Date().toISOString();
    const compactionScheduledAt = opts.compactionScheduledAt === undefined || opts.compactionScheduledAt === null
      ? null
      : assertValidIsoUtc(opts.compactionScheduledAt, 'mail-dek-invalid-payload', 'compactionScheduledAt');

    const tracked = this.cachedDeks.get(commitment.scopeDigest);
    if (tracked) {
      for (const buf of tracked) zeroizeBytes(buf);
      this.cachedDeks.delete(commitment.scopeDigest);
    }
    this.activeEnvelopes.delete(commitment.scopeDigest);

    const internalRemaining = this.activeEnvelopes.has(commitment.scopeDigest) ? 1 : 0;
    const externalRemaining = opts.remainingCopyChecker
      ? opts.remainingCopyChecker(commitment.scopeDigest, commitment.epochKeyId)
      : 0;
    if (!Number.isSafeInteger(externalRemaining) || externalRemaining < 0) {
      fail('mail-dek-remaining-copies-detected', 'remainingCopyChecker returned invalid count');
    }
    const remainingWrappedCopies = internalRemaining + externalRemaining;
    if (remainingWrappedCopies > 0) {
      fail('mail-dek-remaining-copies-detected', `${remainingWrappedCopies} wrapped DEK copy/copies still present`);
    }

    this.shreddedScopes.add(commitment.scopeDigest);

    const body = {
      schema: MAIL_CRYPTO_SHRED_RECEIPT_SCHEMA,
      epochKeyId: commitment.epochKeyId,
      scopeDigest: commitment.scopeDigest,
      reason: opts.reason,
      erased: true as const,
      inMemoryKeyZeroed: true as const,
      remainingWrappedCopies: 0 as const,
      tombstoneFree: true as const,
      piiRetained: false as const,
      b2ImmutableCiphertextUnrecoverable: true as const,
      erasedAt,
      compactionScheduledAt,
    };
    const receipt: MailCryptoShredReceipt = {
      ...body,
      receiptDigest: sha256Hex(Buffer.from(canonicalJson(body), 'utf8')),
    };
    this.shredReceipts.set(commitment.scopeDigest, receipt);
    return receipt;
  }
}

// ── Metadata Correlation Hardening Helpers ───────────────────────────────────

/** Coarsen a UTC ISO-8601 `receivedAt` timestamp down to `bucketMinutes` boundaries. */
export function bucketReceivedAt(isoUtc: string, bucketMinutes = 60): string {
  const valid = assertValidIsoUtc(isoUtc, 'mail-dek-invalid-hardening-input', 'isoUtc');
  if (!Number.isSafeInteger(bucketMinutes) || bucketMinutes < 1 || bucketMinutes > 1440) {
    fail('mail-dek-invalid-hardening-input', 'bucketMinutes must be an integer in [1, 1440]');
  }
  const bucketMs = bucketMinutes * 60_000;
  const floored = Math.floor(Date.parse(valid) / bucketMs) * bucketMs;
  return new Date(floored).toISOString();
}

function validatePaddingBuckets(buckets: readonly number[]): readonly number[] {
  if (!Array.isArray(buckets) || buckets.length === 0) {
    fail('mail-dek-invalid-hardening-input', 'padding buckets must be a non-empty ascending array');
  }
  let prev = 0;
  for (const b of buckets) {
    if (!Number.isSafeInteger(b) || b <= prev) {
      fail('mail-dek-invalid-hardening-input', 'padding buckets must be strictly ascending positive safe integers');
    }
    prev = b;
  }
  return buckets;
}

/**
 * Choose the smallest CARv2 pack padding bucket >= `actualBytes`. If
 * `actualBytes` exceeds the largest bucket, rounds up to the next multiple of
 * the largest bucket so pack sizes never leak exact byte lengths.
 */
export function selectCarV2PaddingBucket(
  actualBytes: number,
  buckets: readonly number[] = DEFAULT_CARV2_PADDING_BUCKETS,
): number {
  if (!Number.isSafeInteger(actualBytes) || actualBytes < 0) {
    fail('mail-dek-invalid-hardening-input', 'actualBytes must be a non-negative safe integer');
  }
  const checked = validatePaddingBuckets(buckets);
  for (const bucket of checked) {
    if (actualBytes <= bucket) return bucket;
  }
  const step = checked[checked.length - 1];
  return Math.ceil(actualBytes / step) * step;
}

export function computeCarV2PaddingBytes(
  actualBytes: number,
  buckets: readonly number[] = DEFAULT_CARV2_PADDING_BUCKETS,
): number {
  return selectCarV2PaddingBucket(actualBytes, buckets) - actualBytes;
}

/**
 * Derive a scope-isolated HMAC-SHA256 digest of `sourceMessageDigest` so the
 * same underlying message cannot be correlated across different inboxes or
 * epochs by comparing clear metadata digests.
 */
export function deriveScopedSourceMessageDigest(
  hmacKey32: Uint8Array,
  scope: MailEpochScope,
  rawSourceMessageDigestHex: string,
): string {
  if (!(hmacKey32 instanceof Uint8Array) || hmacKey32.length !== 32) {
    fail('mail-dek-invalid-hardening-input', 'hmacKey32 must be exactly 32 bytes');
  }
  if (!SHA256_HEX_RE.test(rawSourceMessageDigestHex)) {
    fail('mail-dek-invalid-hardening-input', 'rawSourceMessageDigestHex must be 64 lowercase hex chars');
  }
  const { scopeDigest } = computeEpochScopeCommitment(scope);
  const subKey = hkdfSha256(
    hmacKey32,
    sha256Bytes(Buffer.from(scopeDigest, 'utf8')),
    Buffer.from(`${DIGEST_HMAC_INFO_PREFIX}|${scopeDigest}`, 'utf8'),
    32,
  );
  try {
    return crypto
      .createHmac('sha256', subKey)
      .update(Buffer.from(rawSourceMessageDigestHex, 'hex'))
      .digest('hex');
  } finally {
    zeroizeBytes(subKey);
  }
}
