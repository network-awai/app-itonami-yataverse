// Zero-access email.awai.network (R2 envelope) -> Yataverse Backblaze B2
// private snapshot-v2 pack + Ontology SQL bridge (AWAI-4748).
//
// Privacy & security boundary:
//   - Source R2 (itonami-mail-relay) is read-only input. Target packs write
//     exclusively to Backblaze B2 under `snapshot-v2-private-packs/<packCid>`
//     with `b2BackedOnly=true` and `r2Used=false` enforced fail-closed.
//   - No Durable Objects (ADR-0031), no R2 target writes, no plaintext ingest.
//   - Clear metadata schema (`mail_message_index`) strictly excludes subject,
//     body, text, html, attachments, raw MIME, plaintext digests, private keys,
//     and raw SMTP/persona addresses (`envelope-from`, `envelope-to`, `from`,
//     `to`, `cc`, `bcc`, `persona`), dropping source address fields at ingest.
//   - Even `mail_message_index` rows are stored inside per-page AES-256-GCM
//     encrypted snapshot-v2 pages (`comparator: ':opaque-unordered'`); sealed
//     mail envelopes and X25519+AES-256-GCM ciphertext chunks are additionally
//     wrapped as per-page encrypted IPLD blocks inside the same CARv2 pack.
//   - Authorized key-holding clients open packs lazily via `b2-decrypt-adapter`
//     and decrypt only touched pages for `pointLookup`, `readSealedBundle`,
//     and Ontology SQL queries over `mail_message_index`.
//
// Erasable TypeScript only (Node 22/24/26 native strip-types).

import crypto from 'node:crypto';
import { CODEC_RAW, cidForDigest, parseCid, rawCid } from './cid.mts';
import { regionFromEndpoint, sha256Hex, signV4 } from './sigv4.mts';
import { isPrivateOrLoopbackHost, openB2PrivateSnapshot, type B2DecryptAdapterOptions, type B2PrivateSnapshotHandle } from './b2-decrypt-adapter.mts';

export { isPrivateOrLoopbackHost };
import { loadB2GatewayOpts, type B2DirectOpts } from './torrent-peer-sync.mts';
import { executeSql } from './ontology-sql.mts';
import type { SqlArrowType } from './ontology-sql-types.mts';
import type { SqlTable } from './osdk/sql-object-set-tables.mts';
import {
  CidLink,
  ExactF64,
  PRIVATE_PAGE_DIRECTORY_SCHEMA,
  decodeCanonicalDagCbor,
  encodeDagCborBlock,
  encodeRawBlock,
  encodeUtf8,
  encryptPrivatePageBlock,
  openPrivateSnapshotV2SqlTables,
  packCarV2,
  sealPrivateSnapshotV2,
  type CarV2BlockInput,
  type EntityRecord,
  type PrivatePageDirectoryEntry,
  type PrivateReadStats,
  type PrivateSnapshotV2Manifest,
  type PrivateSnapshotV2SqlReadStats,
  type SnapshotV2Profile,
} from './snapshot-v2/index.mts';

export const MAIL_SNAPSHOT_BRIDGE_SCHEMA = 'yataverse.mail-snapshot-bridge/v1' as const;
export const MAIL_MESSAGE_INDEX_ENTITY_CLASS = ':mail/MailMessageIndex' as const;
export const MAIL_MESSAGE_INDEX_TABLE_NAME = 'mail_message_index' as const;
export const MAIL_SEALED_BUNDLE_SCHEMA = 'yataverse.mail-sealed-bundle/v1' as const;
export const MAIL_BRIDGE_OAC_SCHEMA_ID = 'yataverse.oac.mail-message-index/v1' as const;
export const HOZON_MANIFEST_SCHEMA = 'itonami.hozon.attachment-manifest.v1' as const;
export const HOZON_ATTACHMENT_INDEX_ENTITY_CLASS = ':hozon/HozonAttachmentIndex' as const;
export const HOZON_ATTACHMENT_INDEX_TABLE_NAME = 'hozon_attachment_index' as const;
export const HOZON_SEALED_ARTIFACT_SCHEMA = 'yataverse.hozon-sealed-artifact/v1' as const;
export const PRIVATE_PACK_KEY_PREFIX = 'snapshot-v2-private-packs/' as const;

export const DEFAULT_MAX_MESSAGE_BYTES = 25 * 1024 * 1024;
export const DEFAULT_MAX_CHUNK_BYTES = 4 * 1024 * 1024;
export const DEFAULT_MAX_CHUNKS_PER_PART = 64;
export const GCM_TAG_BYTES = 16;

const MAX_INDEX_EDN_BYTES = 64 * 1024;
const MAX_ENVELOPE_BYTES = 128 * 1024;
const MAX_PARSE_DEPTH = 16;
const MAX_RECIPIENTS = 32;
const HEAD_READBACK_BYTES = 51;

export const ALLOWED_ENVELOPE_SCHEMAS = Object.freeze([
  'awai-email-inbound.v1',
  'mail-relay.seal',
  'mail-relay.store.v1',
  'kotoba/envelope/v1',
] as const);

export const ALLOWED_HOZON_SOURCES = Object.freeze(['gmail-attachment', 'drive-file'] as const);
export type HozonAttachmentSource = (typeof ALLOWED_HOZON_SOURCES)[number];

export const HOZON_ATTACHMENT_INDEX_CLEAR_FIELDS = Object.freeze([
  'attachmentId',
  'source',
  'account',
  'mimeType',
  'sizeBytes',
  'sealedRef',
  'sourceMessageDigest',
  'ciphertextCid',
  'ciphertextDigest',
  'envelopeId',
  'chunkCount',
  'hasSealedChunks',
  'modifiedAt',
  'archivedAt',
] as const);

export const HOZON_ATTACHMENT_INDEX_SQL_COLUMNS = Object.freeze([
  'eid',
  ...HOZON_ATTACHMENT_INDEX_CLEAR_FIELDS,
  'sealedArtifactCid',
  'fullTextBytesHeld',
  'b2BackedOnly',
  'r2Used',
] as const);

export const FORBIDDEN_HOZON_MANIFEST_FIELDS: ReadonlySet<string> = new Set([
  'filename',
  'file_name',
  'name',
  'subject',
  'body',
  'text',
  'html',
  'data',
  'database64url',
  'data_base64url',
  'content',
  'raw',
  'rawbytes',
  'raw_bytes',
  'plaintext',
  'plaintextdigest',
  'plaintext_digest',
  'plaintext-digest',
  'from',
  'to',
  'cc',
  'bcc',
  'email',
  'persona',
  'privatekey',
  'private_key',
  'private-key',
  'contentkey',
  'content_key',
  'content-key',
  'secret',
  'token',
]);

export const ALLOWED_CUSTODY_VALUES = Object.freeze(['self', 'server'] as const);

export const ALLOWED_AUTH_RESULTS = Object.freeze([
  'pass',
  'fail',
  'softfail',
  'neutral',
  'none',
  'temperror',
  'permerror',
  'policy',
  'bestguesspass',
] as const);

/**
 * Canonical clear-field allowlist for `mail_message_index`.
 * Strictly excludes subject, body, text, html, attachments, raw MIME,
 * plaintext digests, keys, and raw sender/recipient/persona addresses.
 */
export const MAIL_MESSAGE_INDEX_CLEAR_FIELDS = Object.freeze([
  'messageId',
  'inboxId',
  'receivedAt',
  'byteSize',
  'ciphertextCid',
  'envelopeSchema',
  'custody',
  'spf',
  'dkim',
  'dmarc',
  'rawChunkCount',
  'parsedChunkCount',
  'archivedAt',
] as const);

export const MAIL_MESSAGE_INDEX_SQL_COLUMNS = Object.freeze([
  'eid',
  ...MAIL_MESSAGE_INDEX_CLEAR_FIELDS,
  'sealedBundleCid',
  'b2BackedOnly',
  'r2Used',
] as const);

export const FORBIDDEN_CLEAR_INDEX_FIELDS: ReadonlySet<string> = new Set([
  'subject',
  'body',
  'text',
  'html',
  'raw',
  'rawmime',
  'raw-mime',
  'mime',
  'attachments',
  'headers',
  'plaintext',
  'plaintextdigest',
  'plaintext_digest',
  'plaintext-digest',
  'contentkey',
  'content-key',
  'privatekey',
  'private-key',
  'priv',
  'secret',
  'token',
]);

export const DROPPED_SOURCE_ADDRESS_FIELDS: ReadonlySet<string> = new Set([
  ':mail/envelope-from',
  ':mail/envelope-to',
  ':mail/persona',
  'from',
  'to',
  'cc',
  'bcc',
  'persona',
  'envelopefrom',
  'envelopeto',
  'envelope-from',
  'envelope-to',
  ':mail/signals',
  'signals',
  ':mail/pinned',
  'pinned',
  ':mail/receipt',
  'receipt',
]);

const FORBIDDEN_ENVELOPE_FIELDS: ReadonlySet<string> = new Set([
  'privatekey',
  'private-key',
  'private_key',
  'priv',
  'recipient/priv',
  'contentkey',
  'content-key',
  'content_key',
  'plaintext',
  'plaintextdigest',
  'plaintext-digest',
  'plaintext_digest',
  'subject',
  'body',
  'text',
  'html',
  'rawmime',
  'raw-mime',
  'raw_mime',
  'attachments',
]);

const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const LOCATOR_SEGMENT_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const INDEX_KEY_RE = /^index\/([^/]+)\/([^/]+)$/;
const HOZON_ATTACHMENT_ID_RE = /^[A-Za-z0-9._:-]{1,160}$/;
const HOZON_MIME_TYPE_RE = /^[a-z0-9][a-z0-9.+-]{0,63}\/[a-z0-9][a-z0-9.+-]{0,127}$/i;
const HOZON_SEALED_REF_RE = /^hozon:\/\/\S{1,504}$/;

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
const latin1Decoder = new TextDecoder('latin1');

export type MailCustody = (typeof ALLOWED_CUSTODY_VALUES)[number];
export type MailEnvelopeSchema = (typeof ALLOWED_ENVELOPE_SCHEMAS)[number];
export type MailAuthResult = (typeof ALLOWED_AUTH_RESULTS)[number];

export class MailSnapshotBridgeError extends Error {
  readonly code: string;

  constructor(code: string, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'MailSnapshotBridgeError';
    this.code = code;
  }
}

function fail(code: string, detail?: string): never {
  throw new MailSnapshotBridgeError(code, detail);
}

// ── Public Types ─────────────────────────────────────────────────────────────

export interface MailMessageIndexRow {
  readonly eid: bigint;
  readonly messageId: string;
  readonly inboxId: string;
  readonly receivedAt: string;
  readonly byteSize: bigint;
  readonly ciphertextCid: string;
  readonly envelopeSchema: MailEnvelopeSchema;
  readonly custody: MailCustody;
  readonly spf: MailAuthResult | null;
  readonly dkim: MailAuthResult | null;
  readonly dmarc: MailAuthResult | null;
  readonly rawChunkCount: bigint;
  readonly parsedChunkCount: bigint;
  readonly archivedAt: string;
  readonly sealedBundleCid: string;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
}

export interface SealedMailLocator {
  readonly inboxId: string;
  readonly messageId: string;
}

export interface SealedMailEnvelopeRecipient {
  readonly 'recipient/id': string;
  readonly 'recipient/kind': string;
  readonly 'recipient/pub': string;
  readonly 'recipient/ephemeral-pub': string;
  readonly 'recipient/iv': string;
  readonly 'recipient/wrapped': string;
}

export interface SealedMailPartEnvelope {
  readonly 'envelope/id': string;
  readonly 'envelope/version': 1;
  readonly 'envelope/alg': 'aes-256-gcm';
  readonly 'envelope/kdf': 'hkdf-sha256';
  readonly 'envelope/kem': 'x25519';
  readonly 'envelope/chunk-bytes': number;
  readonly 'envelope/chunks': number;
  readonly 'envelope/nonce-epoch': number;
  readonly 'envelope/recipients': readonly SealedMailEnvelopeRecipient[];
}

export interface SealedMailEnvelopeJson {
  readonly raw: SealedMailPartEnvelope;
  readonly parsed?: SealedMailPartEnvelope;
  readonly schema: MailEnvelopeSchema;
  readonly custody?: MailCustody;
  readonly cidCovers?: 'ciphertext';
  readonly storeSchema?: 'mail-relay.store.v1';
}

export interface SealedMailSourceRecord {
  readonly inboxId: string;
  readonly messageId: string;
  readonly index: string | Record<string, unknown>;
  readonly envelope: string | Record<string, unknown>;
  readonly rawChunks: readonly Uint8Array[];
  readonly parsedChunks?: readonly Uint8Array[];
}

export interface SealedMailSourceReader {
  listMessages(opts?: { readonly inboxId?: string; readonly limit?: number }): Promise<readonly SealedMailLocator[]>;
  readMessage(locator: SealedMailLocator): Promise<SealedMailSourceRecord | null>;
}

/** Strictly read-only object store facade for `itonami-mail-relay` R2 source data. */
export interface ReadOnlyMailObjectBucket {
  listKeys(prefix: string): Promise<readonly string[]>;
  getBytes(key: string): Promise<Uint8Array | null>;
}

export interface B2PrivatePackPinReceipt {
  readonly packCid: string;
  readonly objectKey: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly verifiedReadback: true;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
}

export interface B2PrivatePackWriter {
  readonly backend: 'b2';
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  putPrivatePack(packCid: string, archiveBytes: Uint8Array, sha256Hex: string): Promise<B2PrivatePackPinReceipt>;
}

export interface ParsedSourceMailIndex {
  readonly messageId: string;
  readonly inboxId: string;
  readonly receivedAt: string;
  readonly byteSize: number;
  readonly ciphertextDigest: string;
  readonly ciphertextCid: string;
  readonly custody: MailCustody;
  readonly spf: MailAuthResult | null;
  readonly dkim: MailAuthResult | null;
  readonly dmarc: MailAuthResult | null;
}

export interface MailValidationBounds {
  readonly maxMessageBytes?: number;
  readonly maxChunkBytes?: number;
  readonly maxChunksPerPart?: number;
}

export interface ValidatedSealedMailRecord {
  readonly inboxId: string;
  readonly messageId: string;
  readonly index: ParsedSourceMailIndex;
  readonly envelope: SealedMailEnvelopeJson;
  readonly rawChunks: readonly Uint8Array[];
  readonly parsedChunks: readonly Uint8Array[];
}

export interface HozonAttachmentManifestInput {
  readonly schema: typeof HOZON_MANIFEST_SCHEMA;
  readonly attachmentId: string;
  readonly source: HozonAttachmentSource;
  readonly account: string;
  readonly sha256?: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sealedRef: string;
  readonly sourceMessageDigest: string;
  readonly ciphertextDigest: string | null;
  readonly cid: string | null;
  readonly envelopeId: string | null;
  readonly modifiedAt?: string;
}

export interface HozonSealedArtifactInput {
  readonly manifest: HozonAttachmentManifestInput;
  readonly envelope?: string | Record<string, unknown>;
  readonly sealedChunks?: readonly Uint8Array[];
}

export interface ValidatedHozonArtifact {
  readonly attachmentId: string;
  readonly source: HozonAttachmentSource;
  readonly account: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sealedRef: string;
  readonly sourceMessageDigest: string;
  readonly ciphertextDigest: string | null;
  readonly ciphertextCid: string | null;
  readonly envelopeId: string | null;
  readonly modifiedAt: string | null;
  readonly envelope: SealedMailPartEnvelope | null;
  readonly sealedChunks: readonly Uint8Array[];
}

export interface HozonAttachmentIndexRow {
  readonly eid: bigint;
  readonly attachmentId: string;
  readonly source: HozonAttachmentSource;
  readonly account: string;
  readonly mimeType: string;
  readonly sizeBytes: bigint;
  readonly sealedRef: string;
  readonly sourceMessageDigest: string;
  readonly ciphertextCid: string | null;
  readonly ciphertextDigest: string | null;
  readonly envelopeId: string | null;
  readonly chunkCount: bigint;
  readonly hasSealedChunks: boolean;
  readonly modifiedAt: string | null;
  readonly archivedAt: string;
  readonly sealedArtifactCid: string;
  readonly fullTextBytesHeld: 0n;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
}

export interface SealedHozonArtifactPayload {
  readonly artifactCid: string;
  readonly attachmentId: string;
  readonly source: HozonAttachmentSource;
  readonly account: string;
  readonly mimeType: string;
  readonly sizeBytes: bigint;
  readonly sealedRef: string;
  readonly sourceMessageDigest: string;
  readonly ciphertextCid: string | null;
  readonly ciphertextDigest: string | null;
  readonly envelopeId: string | null;
  readonly modifiedAt: string | null;
  readonly archivedAt: string;
  readonly envelope: SealedMailPartEnvelope | null;
  readonly sealedChunks: readonly Uint8Array[];
}

export interface IngestSealedMailOptions extends MailValidationBounds {
  readonly source?: SealedMailSourceReader;
  readonly hozonArtifacts?: readonly HozonSealedArtifactInput[];
  readonly pageKeyBytes32: Uint8Array;
  readonly b2PackWriter: B2PrivatePackWriter;
  readonly snapshotEpoch?: bigint;
  readonly inboxId?: string;
  readonly limit?: number;
  readonly archivedAt?: string;
  readonly profile?: Partial<SnapshotV2Profile>;
}

export interface IngestSealedMailResult {
  readonly schema: typeof MAIL_SNAPSHOT_BRIDGE_SCHEMA;
  readonly manifestCid: string;
  readonly packCid: string;
  readonly archiveBytes: number;
  readonly archiveSha256: string;
  readonly messageCount: number;
  readonly hozonCount: number;
  readonly encryptedPageCount: number;
  readonly pinReceipt: B2PrivatePackPinReceipt;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly zeroPlaintextExposed: true;
  readonly fullTextBytesHeld: 0;
  readonly rows: readonly MailMessageIndexRow[];
  readonly hozonRows: readonly HozonAttachmentIndexRow[];
}

export interface SealedMailBundlePayload {
  readonly bundleCid: string;
  readonly messageId: string;
  readonly inboxId: string;
  readonly receivedAt: string;
  readonly archivedAt: string;
  readonly byteSize: bigint;
  readonly ciphertextCid: string;
  readonly ciphertextDigest: string;
  readonly envelopeSchema: MailEnvelopeSchema;
  readonly custody: MailCustody;
  readonly spf: MailAuthResult | null;
  readonly dkim: MailAuthResult | null;
  readonly dmarc: MailAuthResult | null;
  readonly envelope: SealedMailEnvelopeJson;
  readonly rawChunks: readonly Uint8Array[];
  readonly parsedChunks: readonly Uint8Array[];
}

export interface MailSnapshotSqlOptions {
  readonly columns?: readonly string[];
  readonly eidRange?: { readonly lo: bigint; readonly hi: bigint };
  readonly byteSizeRange?: { readonly lo: bigint; readonly hi: bigint };
  readonly parameters?: Record<string, unknown>;
  readonly params?: Record<string, unknown>;
  readonly resultRowLimit?: number;
  readonly limit?: number;
  readonly maxScanRows?: number;
  readonly hardLimits?: Record<string, number>;
}

export interface MailSnapshotSqlResult {
  readonly columns: string[];
  readonly rows: Record<string, unknown>[];
  readonly rowCount: number;
  readonly manifestCid: string;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly sqlStats: PrivateSnapshotV2SqlReadStats;
  readonly privateStats: PrivateReadStats;
}

export interface B2MailPrivateSnapshotHandle {
  readonly manifestCid: string;
  readonly b2Handle: B2PrivateSnapshotHandle;
  pointLookup(eid: bigint): Promise<MailMessageIndexRow | null>;
  pointLookupHozon(eid: bigint): Promise<HozonAttachmentIndexRow | null>;
  readSealedBundle(eidOrCid: bigint | string): Promise<SealedMailBundlePayload | null>;
  readHozonArtifact(eidOrCid: bigint | string): Promise<SealedHozonArtifactPayload | null>;
  executeSql(sql: string, opts?: MailSnapshotSqlOptions): Promise<MailSnapshotSqlResult>;
  stats(): PrivateReadStats;
  resetStats(): void;
}

// ── Shared Helpers ───────────────────────────────────────────────────────────

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array) && !(value instanceof Set);
}

function concatUint8(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (let i = 0; i < parts.length; i++) total += parts[i].length;
  const out = new Uint8Array(total);
  let off = 0;
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], off);
    off += parts[i].length;
  }
  return out;
}

function assertSafeLocatorSegment(value: unknown, label: string): string {
  if (typeof value !== 'string' || !LOCATOR_SEGMENT_RE.test(value) || value.includes('..') || value.includes('@')) {
    fail('mail-invalid-locator', `${label} must match ${LOCATOR_SEGMENT_RE} without '..' or '@'`);
  }
  return value;
}

function assertValidIsoUtc(value: unknown, code: string, label: string): string {
  if (typeof value !== 'string' || !ISO_UTC_RE.test(value) || !Number.isFinite(Date.parse(value))) {
    fail(code, `${label} must be a valid UTC ISO-8601 timestamp`);
  }
  return value;
}

function normalizeKeyBare(key: string): string {
  let k = key.trim().toLowerCase();
  if (k.startsWith(':mail-relay.store/')) k = k.slice(':mail-relay.store/'.length);
  else if (k.startsWith(':mail/')) k = k.slice(':mail/'.length);
  else if (k.startsWith(':')) k = k.slice(1);
  return k;
}

function normalizeKeywordString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return (trimmed.startsWith(':') ? trimmed.slice(1) : trimmed).toLowerCase();
}

function decodeBase64UrlStrict(value: unknown, expectedBytes: number, label: string): Uint8Array {
  if (typeof value !== 'string' || !B64URL_RE.test(value)) {
    fail('mail-invalid-envelope-key-material', `${label} must be canonical unpadded base64url`);
  }
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length !== expectedBytes || bytes.toString('base64url') !== value) {
    fail('mail-invalid-envelope-key-material', `${label} must decode to exactly ${expectedBytes} bytes`);
  }
  return new Uint8Array(bytes);
}

function hexToBytes32(hex: string): Uint8Array {
  return new Uint8Array(Buffer.from(hex, 'hex'));
}

function resolveBounds(bounds?: MailValidationBounds): Required<MailValidationBounds> {
  const maxMessageBytes = bounds?.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES;
  const maxChunkBytes = bounds?.maxChunkBytes ?? DEFAULT_MAX_CHUNK_BYTES;
  const maxChunksPerPart = bounds?.maxChunksPerPart ?? DEFAULT_MAX_CHUNKS_PER_PART;
  if (!Number.isSafeInteger(maxMessageBytes) || maxMessageBytes <= 0) {
    fail('mail-invalid-bounds', 'maxMessageBytes must be a positive safe integer');
  }
  if (!Number.isSafeInteger(maxChunkBytes) || maxChunkBytes <= 0) {
    fail('mail-invalid-bounds', 'maxChunkBytes must be a positive safe integer');
  }
  if (!Number.isSafeInteger(maxChunksPerPart) || maxChunksPerPart <= 0) {
    fail('mail-invalid-bounds', 'maxChunksPerPart must be a positive safe integer');
  }
  return { maxMessageBytes, maxChunkBytes, maxChunksPerPart };
}

function isAllowedEnvelopeSchema(value: unknown): value is MailEnvelopeSchema {
  return typeof value === 'string' && (ALLOWED_ENVELOPE_SCHEMAS as readonly string[]).includes(value);
}

function isAllowedCustody(value: unknown): value is MailCustody {
  return typeof value === 'string' && (ALLOWED_CUSTODY_VALUES as readonly string[]).includes(value);
}

function isAllowedAuthResult(value: unknown): value is MailAuthResult {
  return typeof value === 'string' && (ALLOWED_AUTH_RESULTS as readonly string[]).includes(value);
}

function isAllowedHozonSource(value: unknown): value is HozonAttachmentSource {
  return typeof value === 'string' && (ALLOWED_HOZON_SOURCES as readonly string[]).includes(value);
}

// ── Strict Bounded EDN Parser ────────────────────────────────────────────────

class MailEdnParser {
  private pos = 0;
  private readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  parse(): unknown {
    this.skipSpace();
    const val = this.readValue(0);
    this.skipSpace();
    if (this.pos !== this.text.length) {
      fail('mail-invalid-index-edn', 'trailing content in EDN');
    }
    return val;
  }

  private peek(): string {
    return this.pos < this.text.length ? this.text[this.pos] : '';
  }

  private skipSpace(): void {
    while (this.pos < this.text.length) {
      const ch = this.text[this.pos];
      if (ch === ';') {
        while (this.pos < this.text.length && this.text[this.pos] !== '\n') this.pos += 1;
        continue;
      }
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === ',') {
        this.pos += 1;
        continue;
      }
      return;
    }
  }

  private expect(ch: string): void {
    if (this.peek() !== ch) fail('mail-invalid-index-edn', `expected '${ch}'`);
    this.pos += 1;
  }

  private readValue(depth: number): unknown {
    if (depth > MAX_PARSE_DEPTH) fail('mail-invalid-index-edn', 'EDN nesting limit exceeded');
    this.skipSpace();
    const ch = this.peek();
    if (ch === '{') return this.readMap(depth + 1);
    if (ch === '[') return this.readVector(depth + 1);
    if (ch === '#' && this.text[this.pos + 1] === '{') return this.readSet(depth + 1);
    if (ch === '"') return this.readString();
    if (ch === ':') return this.readKeyword();
    return this.readAtom();
  }

  private readMap(depth: number): Record<string, unknown> {
    this.expect('{');
    const out: Record<string, unknown> = Object.create(null);
    for (;;) {
      this.skipSpace();
      if (this.peek() === '}') {
        this.pos += 1;
        return { ...out };
      }
      const key = this.readValue(depth);
      if (typeof key !== 'string') fail('mail-invalid-index-edn', 'EDN map key must be keyword or string');
      if (FORBIDDEN_PROTO_KEYS.has(key) || FORBIDDEN_PROTO_KEYS.has(normalizeKeyBare(key))) {
        fail('mail-invalid-index-edn', `forbidden key '${key}'`);
      }
      out[key] = this.readValue(depth);
    }
  }

  private readVector(depth: number): unknown[] {
    this.expect('[');
    const out: unknown[] = [];
    for (;;) {
      this.skipSpace();
      if (this.peek() === ']') {
        this.pos += 1;
        return out;
      }
      out.push(this.readValue(depth));
    }
  }

  private readSet(depth: number): Set<unknown> {
    this.pos += 2;
    const out = new Set<unknown>();
    for (;;) {
      this.skipSpace();
      if (this.peek() === '}') {
        this.pos += 1;
        return out;
      }
      out.add(this.readValue(depth));
    }
  }

  private readString(): string {
    this.expect('"');
    let out = '';
    for (;;) {
      if (this.pos >= this.text.length) fail('mail-invalid-index-edn', 'unterminated EDN string');
      const ch = this.text[this.pos++];
      if (ch === '"') return out;
      if (ch !== '\\') {
        out += ch;
        continue;
      }
      if (this.pos >= this.text.length) fail('mail-invalid-index-edn', 'unterminated EDN escape');
      const esc = this.text[this.pos++];
      if (esc === '"') out += '"';
      else if (esc === '\\') out += '\\';
      else if (esc === 'n') out += '\n';
      else if (esc === 'r') out += '\r';
      else if (esc === 't') out += '\t';
      else if (esc === 'b') out += '\b';
      else if (esc === 'f') out += '\f';
      else if (esc === 'u') {
        const hex = this.text.slice(this.pos, this.pos + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('mail-invalid-index-edn', 'bad unicode escape');
        out += String.fromCharCode(Number.parseInt(hex, 16));
        this.pos += 4;
      } else {
        fail('mail-invalid-index-edn', `unsupported EDN escape '\\${esc}'`);
      }
    }
  }

  private readToken(): string {
    const start = this.pos;
    while (this.pos < this.text.length) {
      const ch = this.text[this.pos];
      if (
        ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === ',' ||
        ch === '[' || ch === ']' || ch === '{' || ch === '}' || ch === '(' || ch === ')' ||
        ch === '"' || ch === ';'
      ) break;
      this.pos += 1;
    }
    if (this.pos === start) fail('mail-invalid-index-edn', 'empty EDN token');
    return this.text.slice(start, this.pos);
  }

  private readKeyword(): string {
    const token = this.readToken();
    if (token.length < 2) fail('mail-invalid-index-edn', 'empty EDN keyword');
    return token;
  }

  private readAtom(): unknown {
    const token = this.readToken();
    if (token === 'nil') return null;
    if (token === 'true') return true;
    if (token === 'false') return false;
    if (/^-?(0|[1-9][0-9]*)$/.test(token)) {
      const n = Number(token);
      if (!Number.isSafeInteger(n)) fail('mail-invalid-index-edn', 'EDN integer out of safe range');
      return n;
    }
    if (/^-?[0-9]+\.[0-9]+([eE][-+]?[0-9]+)?$/.test(token)) {
      const n = Number(token);
      if (!Number.isFinite(n)) fail('mail-invalid-index-edn', 'EDN float not finite');
      return n;
    }
    fail('mail-invalid-index-edn', `unsupported EDN token '${token}'`);
  }
}

export function parseMailIndexEdn(text: string): Record<string, unknown> {
  if (typeof text !== 'string' || text.trim() === '') {
    fail('mail-invalid-index-edn', 'EDN index must be a non-empty string');
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_INDEX_EDN_BYTES) {
    fail('mail-invalid-index-edn', `EDN index exceeds ${MAX_INDEX_EDN_BYTES} bytes`);
  }
  const parsed = new MailEdnParser(text).parse();
  if (!isPlainObject(parsed)) {
    fail('mail-invalid-index-edn', 'EDN index must decode to a map');
  }
  return parsed;
}

// ── Source Index & Envelope Fail-Closed Validation ───────────────────────────

function scanObjectForForbiddenKeys(
  value: unknown,
  forbidden: ReadonlySet<string>,
  errorCode: string,
  depth = 0,
  normalize: (k: string) => string = (k) => k.toLowerCase(),
): void {
  if (depth > 8) fail(errorCode, 'object nesting limit exceeded');
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanObjectForForbiddenKeys(value[i], forbidden, errorCode, depth + 1, normalize);
    }
    return;
  }
  if (!isPlainObject(value)) return;
  for (const key of Object.keys(value)) {
    const lower = key.toLowerCase();
    const norm = normalize(key);
    if (FORBIDDEN_PROTO_KEYS.has(key) || FORBIDDEN_PROTO_KEYS.has(norm)) {
      fail(errorCode, `forbidden key '${key}'`);
    }
    if (forbidden.has(lower) || forbidden.has(norm)) {
      fail(errorCode, `forbidden field '${key}'`);
    }
    scanObjectForForbiddenKeys(value[key], forbidden, errorCode, depth + 1, normalize);
  }
}

function firstPresent(obj: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const k of keys) {
    if (Object.hasOwn(obj, k)) return obj[k];
  }
  return undefined;
}

function parseOptionalAuthResult(raw: unknown, label: string): MailAuthResult | null {
  if (raw === undefined || raw === null) return null;
  const norm = normalizeKeywordString(raw);
  if (!norm || !isAllowedAuthResult(norm)) {
    fail('mail-invalid-auth-result', `${label} value '${String(raw)}' is not allowed`);
  }
  return norm;
}

export function parseSourceMailIndex(
  input: string | Record<string, unknown>,
  bounds?: MailValidationBounds,
): ParsedSourceMailIndex {
  const { maxMessageBytes } = resolveBounds(bounds);
  let rawMap: Record<string, unknown>;
  if (typeof input === 'string') {
    if (Buffer.byteLength(input, 'utf8') > MAX_INDEX_EDN_BYTES) {
      fail('mail-invalid-index-edn', `index exceeds ${MAX_INDEX_EDN_BYTES} bytes`);
    }
    let parsedJson: unknown;
    let isJson = false;
    try {
      parsedJson = JSON.parse(input);
      isJson = true;
    } catch {
      isJson = false;
    }
    if (isJson) {
      if (!isPlainObject(parsedJson)) fail('mail-invalid-index', 'JSON index must be an object');
      rawMap = parsedJson;
    } else {
      rawMap = parseMailIndexEdn(input);
    }
  } else if (isPlainObject(input)) {
    rawMap = input;
  } else {
    fail('mail-invalid-index', 'index must be an EDN string, JSON string, or object');
  }

  scanObjectForForbiddenKeys(rawMap, FORBIDDEN_CLEAR_INDEX_FIELDS, 'mail-plaintext-field-in-index', 0, normalizeKeyBare);

  const sealed = firstPresent(rawMap, [':mail/sealed', 'sealed']);
  if (sealed !== true) {
    fail('mail-unsealed-index-refused', 'source index must declare sealed=true');
  }

  const inboxId = assertSafeLocatorSegment(firstPresent(rawMap, [':mail/inbox', 'inbox', 'inboxId']), 'inboxId');
  const messageId = assertSafeLocatorSegment(firstPresent(rawMap, [':mail/id', 'id', 'messageId']), 'messageId');
  const receivedAt = assertValidIsoUtc(
    firstPresent(rawMap, [':mail/received-at', 'received_at', 'receivedAt']),
    'mail-invalid-timestamp',
    'receivedAt',
  );

  const sizeRaw = firstPresent(rawMap, [':mail/size', 'size', 'byteSize']);
  if (typeof sizeRaw !== 'number' || !Number.isSafeInteger(sizeRaw) || sizeRaw < 0 || sizeRaw > maxMessageBytes) {
    fail('mail-invalid-byte-size', `byteSize must be an integer in [0, ${maxMessageBytes}]`);
  }

  const custodyRaw = firstPresent(rawMap, [':mail/custody', 'custody']);
  const custody = normalizeKeywordString(custodyRaw);
  if (!custody || !isAllowedCustody(custody)) {
    fail('mail-invalid-custody', `custody must be 'self' or 'server', got '${String(custodyRaw)}'`);
  }

  const spf = parseOptionalAuthResult(firstPresent(rawMap, [':mail/spf', 'spf']), 'spf');
  const dkim = parseOptionalAuthResult(firstPresent(rawMap, [':mail/dkim', 'dkim']), 'dkim');
  const dmarc = parseOptionalAuthResult(firstPresent(rawMap, [':mail/dmarc', 'dmarc']), 'dmarc');

  const digestRaw = firstPresent(rawMap, [':mail/ciphertext-digest', 'ciphertext_digest', 'ciphertextDigest']);
  const cidRaw = firstPresent(rawMap, [':mail/cid', 'cid', 'ciphertextCid']);
  const hasDigest = digestRaw !== undefined && digestRaw !== null;
  const hasCid = cidRaw !== undefined && cidRaw !== null;
  if (!hasDigest && !hasCid) {
    fail('mail-missing-ciphertext-integrity', 'index must include ciphertextDigest and/or ciphertextCid');
  }

  let ciphertextDigest: string | null = null;
  if (hasDigest) {
    if (typeof digestRaw !== 'string' || !SHA256_HEX_RE.test(digestRaw)) {
      fail('mail-invalid-ciphertext-ref', 'ciphertextDigest must be 64-char lowercase hex SHA-256');
    }
    ciphertextDigest = digestRaw;
  }

  let ciphertextCid: string | null = null;
  if (hasCid) {
    if (typeof cidRaw !== 'string') {
      fail('mail-invalid-ciphertext-ref', 'ciphertextCid must be a canonical CIDv1 raw/sha2-256 string');
    }
    const parsedCid = parseCid(cidRaw);
    if (!parsedCid || parsedCid.version !== 1 || parsedCid.codec !== CODEC_RAW) {
      fail('mail-invalid-ciphertext-ref', `ciphertextCid '${cidRaw}' is not a canonical CIDv1 raw/sha2-256`);
    }
    ciphertextCid = cidRaw;
    if (ciphertextDigest === null) {
      ciphertextDigest = Buffer.from(parsedCid.digest).toString('hex');
    }
  }

  if (ciphertextCid === null && ciphertextDigest !== null) {
    ciphertextCid = cidForDigest(hexToBytes32(ciphertextDigest), CODEC_RAW);
  }

  if (hasDigest && hasCid && ciphertextDigest !== null && ciphertextCid !== null) {
    const derivedCid = cidForDigest(hexToBytes32(ciphertextDigest), CODEC_RAW);
    if (derivedCid !== ciphertextCid) {
      fail('mail-ciphertext-ref-inconsistent', 'ciphertextDigest does not match ciphertextCid');
    }
  }

  // Note: source address/routing fields in DROPPED_SOURCE_ADDRESS_FIELDS
  // (:mail/envelope-from, :mail/envelope-to, :mail/persona, from, to, etc.)
  // are intentionally NOT copied onto the returned object.
  return {
    messageId,
    inboxId,
    receivedAt,
    byteSize: sizeRaw,
    ciphertextDigest: ciphertextDigest as string,
    ciphertextCid: ciphertextCid as string,
    custody,
    spf,
    dkim,
    dmarc,
  };
}

function validateGenericPartEnvelope(
  rawPart: unknown,
  label: string,
  bounds: Required<MailValidationBounds>,
  errorCode = 'mail-invalid-envelope',
): SealedMailPartEnvelope {
  if (!isPlainObject(rawPart)) {
    fail(errorCode, `${label} envelope descriptor must be an object`);
  }
  const envId = rawPart['envelope/id'];
  if (typeof envId !== 'string' || envId.length === 0 || envId.length > 512 || /[\u0000-\u001f\u007f]/.test(envId)) {
    fail(errorCode, `${label} envelope/id must be a bounded printable string`);
  }
  if (rawPart['envelope/version'] !== 1) {
    fail(errorCode, `${label} envelope/version must be 1`);
  }
  if (rawPart['envelope/alg'] !== 'aes-256-gcm') {
    fail(errorCode, `${label} envelope/alg must be 'aes-256-gcm'`);
  }
  if (rawPart['envelope/kdf'] !== 'hkdf-sha256') {
    fail(errorCode, `${label} envelope/kdf must be 'hkdf-sha256'`);
  }
  if (rawPart['envelope/kem'] !== 'x25519') {
    fail(errorCode, `${label} envelope/kem must be 'x25519'`);
  }
  const chunkBytes = rawPart['envelope/chunk-bytes'];
  if (typeof chunkBytes !== 'number' || !Number.isSafeInteger(chunkBytes) || chunkBytes < 1 || chunkBytes > bounds.maxChunkBytes) {
    fail(errorCode, `${label} envelope/chunk-bytes out of range [1, ${bounds.maxChunkBytes}]`);
  }
  const chunks = rawPart['envelope/chunks'];
  if (typeof chunks !== 'number' || !Number.isSafeInteger(chunks) || chunks < 1 || chunks > bounds.maxChunksPerPart) {
    fail(errorCode, `${label} envelope/chunks out of range [1, ${bounds.maxChunksPerPart}]`);
  }
  const nonceEpoch = rawPart['envelope/nonce-epoch'];
  if (typeof nonceEpoch !== 'number' || !Number.isSafeInteger(nonceEpoch) || nonceEpoch < 0) {
    fail(errorCode, `${label} envelope/nonce-epoch must be a non-negative safe integer`);
  }
  const recipientsRaw = rawPart['envelope/recipients'];
  if (!Array.isArray(recipientsRaw) || recipientsRaw.length === 0 || recipientsRaw.length > MAX_RECIPIENTS) {
    fail(errorCode, `${label} envelope/recipients must be a non-empty array (<= ${MAX_RECIPIENTS})`);
  }
  const recipients: SealedMailEnvelopeRecipient[] = [];
  for (let i = 0; i < recipientsRaw.length; i++) {
    const r = recipientsRaw[i];
    if (!isPlainObject(r)) fail(errorCode, `${label} recipient[${i}] must be an object`);
    const rid = r['recipient/id'];
    const rkind = r['recipient/kind'];
    if (typeof rid !== 'string' || rid.trim() === '' || rid.length > 512) {
      fail(errorCode, `${label} recipient[${i}] recipient/id invalid`);
    }
    if (typeof rkind !== 'string' || rkind.trim() === '' || rkind.length > 64) {
      fail(errorCode, `${label} recipient[${i}] recipient/kind invalid`);
    }
    decodeBase64UrlStrict(r['recipient/pub'], 32, `${label}.recipients[${i}].pub`);
    decodeBase64UrlStrict(r['recipient/ephemeral-pub'], 32, `${label}.recipients[${i}].ephemeral-pub`);
    decodeBase64UrlStrict(r['recipient/iv'], 12, `${label}.recipients[${i}].iv`);
    decodeBase64UrlStrict(r['recipient/wrapped'], 48, `${label}.recipients[${i}].wrapped`);
    recipients.push({
      'recipient/id': rid,
      'recipient/kind': rkind,
      'recipient/pub': r['recipient/pub'] as string,
      'recipient/ephemeral-pub': r['recipient/ephemeral-pub'] as string,
      'recipient/iv': r['recipient/iv'] as string,
      'recipient/wrapped': r['recipient/wrapped'] as string,
    });
  }
  return {
    'envelope/id': envId,
    'envelope/version': 1,
    'envelope/alg': 'aes-256-gcm',
    'envelope/kdf': 'hkdf-sha256',
    'envelope/kem': 'x25519',
    'envelope/chunk-bytes': chunkBytes,
    'envelope/chunks': chunks,
    'envelope/nonce-epoch': nonceEpoch,
    'envelope/recipients': recipients,
  };
}

function validatePartEnvelope(
  rawPart: unknown,
  label: 'raw' | 'parsed',
  expectedInboxId: string,
  expectedMessageId: string,
  bounds: Required<MailValidationBounds>,
): SealedMailPartEnvelope {
  const part = validateGenericPartEnvelope(rawPart, label, bounds, 'mail-invalid-envelope');
  const envId = part['envelope/id'];
  const hasExactMsgSegment =
    envId.endsWith(`:${expectedMessageId}:${label}`) ||
    envId.endsWith(`:${expectedMessageId}`);
  if (!envId.startsWith(`mail:${expectedInboxId}:`) || !hasExactMsgSegment) {
    fail('mail-envelope-id-mismatch', `${label} envelope/id does not bind to ${expectedInboxId}/${expectedMessageId}`);
  }
  return part;
}

export function validateSealedMailEnvelope(
  input: string | Record<string, unknown> | null | undefined,
  expectedInboxId: string,
  expectedMessageId: string,
  bounds?: MailValidationBounds,
): SealedMailEnvelopeJson {
  if (input === null || input === undefined) {
    fail('mail-missing-envelope', 'envelope.json is required');
  }
  const resolvedBounds = resolveBounds(bounds);
  let rawObj: unknown;
  if (typeof input === 'string') {
    if (input.trim() === '') fail('mail-missing-envelope', 'envelope.json is empty');
    if (Buffer.byteLength(input, 'utf8') > MAX_ENVELOPE_BYTES) {
      fail('mail-invalid-envelope', `envelope.json exceeds ${MAX_ENVELOPE_BYTES} bytes`);
    }
    try {
      rawObj = JSON.parse(input);
    } catch {
      fail('mail-invalid-envelope', 'envelope.json is not valid JSON');
    }
  } else {
    rawObj = input;
  }
  if (!isPlainObject(rawObj)) {
    fail('mail-missing-envelope', 'envelope.json must be a JSON object');
  }

  scanObjectForForbiddenKeys(rawObj, FORBIDDEN_ENVELOPE_FIELDS, 'mail-forbidden-envelope-field');

  const rawSchema = rawObj.schema;
  const schema: MailEnvelopeSchema = rawSchema === undefined ? 'mail-relay.seal' : (
    isAllowedEnvelopeSchema(rawSchema)
      ? rawSchema
      : fail('mail-unsupported-envelope-schema', `unsupported envelope schema '${String(rawSchema)}'`)
  );

  if (rawObj.cidCovers !== undefined && rawObj.cidCovers !== 'ciphertext') {
    fail('mail-cid-covers-must-be-ciphertext', `cidCovers must be 'ciphertext', got '${String(rawObj.cidCovers)}'`);
  }
  if (rawObj.storeSchema !== undefined && rawObj.storeSchema !== 'mail-relay.store.v1') {
    fail('mail-unsupported-store-schema', `unsupported storeSchema '${String(rawObj.storeSchema)}'`);
  }
  let custody: MailCustody | undefined;
  if (rawObj.custody !== undefined) {
    const normCustody = normalizeKeywordString(rawObj.custody);
    if (!normCustody || !isAllowedCustody(normCustody)) {
      fail('mail-invalid-custody', `envelope custody must be 'self' or 'server', got '${String(rawObj.custody)}'`);
    }
    custody = normCustody;
  }

  const raw = validatePartEnvelope(rawObj.raw, 'raw', expectedInboxId, expectedMessageId, resolvedBounds);
  const parsed = rawObj.parsed !== undefined
    ? validatePartEnvelope(rawObj.parsed, 'parsed', expectedInboxId, expectedMessageId, resolvedBounds)
    : undefined;

  return {
    raw,
    ...(parsed ? { parsed } : {}),
    schema,
    ...(custody ? { custody } : {}),
    ...(rawObj.cidCovers === 'ciphertext' ? { cidCovers: 'ciphertext' as const } : {}),
    ...(rawObj.storeSchema === 'mail-relay.store.v1' ? { storeSchema: 'mail-relay.store.v1' as const } : {}),
  };
}

const RFC5322_HEADER_LINE_RE = /^(?:From|To|Subject|Date|Received|Return-Path|Delivered-To|MIME-Version|Content-Type|Authentication-Results|Message-ID|DKIM-Signature):[ \t]/i;
const CLEAR_EDN_MAIL_RE = /^\{(?::mail-relay\.store\/|:mail\/|:(?:subject|from|to|text|html)\b)/i;
const CLEAR_JSON_MAIL_KEY_RE = /"(?:subject|body|text|html|attachments|from)"\s*:/i;

export function assertChunkNotPlaintext(chunk: Uint8Array, label: string): void {
  const prefix = latin1Decoder.decode(chunk.subarray(0, Math.min(chunk.length, 4096)));
  const lines = prefix.split(/\r?\n/, 10);
  if (lines.length > 0 && RFC5322_HEADER_LINE_RE.test(lines[0])) {
    fail('mail-plaintext-payload-refused', `${label} looks like plaintext RFC 5322 mail`);
  }
  let headerHits = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === '') break;
    if (RFC5322_HEADER_LINE_RE.test(lines[i])) headerHits += 1;
  }
  if (headerHits >= 2) {
    fail('mail-plaintext-payload-refused', `${label} contains multiple plaintext RFC 5322 headers`);
  }
  const trimmed = prefix.trimStart();
  if (CLEAR_EDN_MAIL_RE.test(trimmed)) {
    fail('mail-plaintext-payload-refused', `${label} looks like clear EDN mail payload`);
  }
  if (trimmed.startsWith('{') && CLEAR_JSON_MAIL_KEY_RE.test(trimmed)) {
    fail('mail-plaintext-payload-refused', `${label} looks like clear JSON mail payload`);
  }
}

function hasPrefixBytes(chunk: Uint8Array, sig: readonly number[]): boolean {
  if (chunk.length < sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (chunk[i] !== sig[i]) return false;
  }
  return true;
}

function assertHozonChunkNotPlaintext(chunk: Uint8Array, label: string): void {
  assertChunkNotPlaintext(chunk, label);
  if (
    hasPrefixBytes(chunk, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) || // PNG
    hasPrefixBytes(chunk, [0xff, 0xd8, 0xff]) || // JPEG
    hasPrefixBytes(chunk, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || // GIF87a
    hasPrefixBytes(chunk, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]) || // GIF89a
    hasPrefixBytes(chunk, [0x7b, 0x5c, 0x72, 0x74, 0x66]) || // {\rtf
    hasPrefixBytes(chunk, [0xef, 0xbb, 0xbf]) // UTF-8 BOM
  ) {
    fail('mail-plaintext-payload-refused', `${label} looks like plaintext binary/document format`);
  }
  const prefix = latin1Decoder.decode(chunk.subarray(0, Math.min(chunk.length, 256)));
  if (prefix.startsWith('%PDF-') || prefix.startsWith('PK\u0003\u0004')) {
    fail('mail-plaintext-payload-refused', `${label} looks like plaintext binary document`);
  }
  const trimmed = prefix.trimStart().toLowerCase();
  if (trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html') || trimmed.startsWith('<?xml')) {
    fail('mail-plaintext-payload-refused', `${label} looks like plaintext HTML/XML document`);
  }
}

function validateHozonPartEnvelopeInput(
  input: string | Record<string, unknown>,
  expectedEnvelopeId: string,
  bounds: Required<MailValidationBounds>,
): SealedMailPartEnvelope {
  let rawObj: unknown;
  if (typeof input === 'string') {
    if (input.trim() === '') fail('hozon-invalid-envelope', 'Hozon envelope.json is empty');
    if (Buffer.byteLength(input, 'utf8') > MAX_ENVELOPE_BYTES) {
      fail('hozon-invalid-envelope', `Hozon envelope.json exceeds ${MAX_ENVELOPE_BYTES} bytes`);
    }
    try {
      rawObj = JSON.parse(input);
    } catch {
      fail('hozon-invalid-envelope', 'Hozon envelope.json is not valid JSON');
    }
  } else {
    rawObj = input;
  }
  if (!isPlainObject(rawObj)) {
    fail('hozon-invalid-envelope', 'Hozon envelope must be a JSON object');
  }
  scanObjectForForbiddenKeys(rawObj, FORBIDDEN_ENVELOPE_FIELDS, 'mail-forbidden-envelope-field');
  const part = validateGenericPartEnvelope(rawObj, 'hozon', bounds, 'hozon-invalid-envelope');
  if (part['envelope/id'] !== expectedEnvelopeId) {
    fail('hozon-envelope-id-mismatch', `envelope/id '${part['envelope/id']}' does not match manifest envelopeId`);
  }
  return part;
}

export function validateHozonAttachmentArtifact(
  input: HozonSealedArtifactInput,
  bounds?: MailValidationBounds,
): ValidatedHozonArtifact {
  const resolved = resolveBounds(bounds);
  if (!input || !isPlainObject(input.manifest)) {
    fail('hozon-invalid-manifest', 'Hozon manifest must be an object');
  }
  const m = input.manifest as unknown as Record<string, unknown>;
  scanObjectForForbiddenKeys(m, FORBIDDEN_HOZON_MANIFEST_FIELDS, 'hozon-plaintext-field-in-manifest');

  if (m.schema !== HOZON_MANIFEST_SCHEMA) {
    fail('hozon-invalid-manifest-schema', `expected '${HOZON_MANIFEST_SCHEMA}', got '${String(m.schema)}'`);
  }
  if (!isAllowedHozonSource(m.source)) {
    fail('hozon-invalid-source', `source must be 'gmail-attachment' or 'drive-file', got '${String(m.source)}'`);
  }
  const account = assertSafeLocatorSegment(m.account, 'hozon.account');
  const attachmentId = m.attachmentId;
  if (typeof attachmentId !== 'string' || !HOZON_ATTACHMENT_ID_RE.test(attachmentId) || attachmentId.includes('..') || attachmentId.includes('@')) {
    fail('hozon-invalid-attachment-id', `attachmentId invalid: '${String(attachmentId)}'`);
  }
  const mimeType = m.mimeType;
  if (typeof mimeType !== 'string' || !HOZON_MIME_TYPE_RE.test(mimeType)) {
    fail('hozon-invalid-mime-type', `mimeType must be a bare type/subtype without parameters, got '${String(mimeType)}'`);
  }
  const sizeBytes = m.sizeBytes;
  if (typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) || sizeBytes < 0 || sizeBytes > resolved.maxMessageBytes) {
    fail('hozon-invalid-size', `sizeBytes must be an integer in [0, ${resolved.maxMessageBytes}]`);
  }
  const sealedRef = m.sealedRef;
  if (
    typeof sealedRef !== 'string' ||
    sealedRef.length > 512 ||
    !HOZON_SEALED_REF_RE.test(sealedRef) ||
    /[\u0000-\u001f\u007f]/.test(sealedRef) ||
    sealedRef.includes('..') ||
    sealedRef.includes('@')
  ) {
    fail('hozon-invalid-sealed-ref', 'sealedRef must be a bounded hozon:// URI without control chars, "..", or "@"');
  }
  const sourceMessageDigest = m.sourceMessageDigest;
  if (typeof sourceMessageDigest !== 'string' || !SHA256_HEX_RE.test(sourceMessageDigest)) {
    fail('hozon-invalid-source-digest', 'sourceMessageDigest must be 64-char lowercase hex SHA-256');
  }
  let modifiedAt: string | null = null;
  if (m.modifiedAt !== undefined && m.modifiedAt !== null) {
    modifiedAt = assertValidIsoUtc(m.modifiedAt, 'hozon-invalid-timestamp', 'modifiedAt');
  }

  const hasCipherDigest = m.ciphertextDigest !== undefined && m.ciphertextDigest !== null;
  const hasCid = m.cid !== undefined && m.cid !== null;
  const hasEnvelopeId = m.envelopeId !== undefined && m.envelopeId !== null;
  const hasInputEnvelope = input.envelope !== undefined;
  const hasInputChunks = input.sealedChunks !== undefined && input.sealedChunks.length > 0;

  // Input manifest.sha256 (plaintext digest if present) is intentionally dropped and never persisted in clear index rows.
  if (!hasCipherDigest && !hasCid && !hasEnvelopeId && !hasInputEnvelope && !hasInputChunks) {
    if (!sealedRef.startsWith('hozon://meta/') && !sealedRef.startsWith('hozon://drive-meta/')) {
      fail('hozon-missing-ciphertext-ref', 'metadata-only Hozon manifest must use hozon://meta/ or hozon://drive-meta/ sealedRef');
    }
    return {
      attachmentId,
      source: m.source,
      account,
      mimeType,
      sizeBytes,
      sealedRef,
      sourceMessageDigest,
      ciphertextDigest: null,
      ciphertextCid: null,
      envelopeId: null,
      modifiedAt,
      envelope: null,
      sealedChunks: [],
    };
  }

  if (!hasCipherDigest || typeof m.ciphertextDigest !== 'string' || !SHA256_HEX_RE.test(m.ciphertextDigest)) {
    fail('hozon-missing-ciphertext-ref', 'sealed Hozon manifest requires 64-char lowercase hex ciphertextDigest');
  }
  if (!hasCid || typeof m.cid !== 'string') {
    fail('hozon-missing-ciphertext-ref', 'sealed Hozon manifest requires canonical CIDv1 raw cid');
  }
  const parsedCid = parseCid(m.cid);
  if (!parsedCid || parsedCid.version !== 1 || parsedCid.codec !== CODEC_RAW) {
    fail('hozon-invalid-ciphertext-ref', `cid '${m.cid}' is not a canonical CIDv1 raw/sha2-256`);
  }
  const derivedCid = cidForDigest(hexToBytes32(m.ciphertextDigest), CODEC_RAW);
  if (derivedCid !== m.cid) {
    fail('hozon-ciphertext-ref-inconsistent', 'ciphertextDigest does not match cid');
  }
  if (
    !hasEnvelopeId ||
    typeof m.envelopeId !== 'string' ||
    !m.envelopeId.startsWith('hozon:') ||
    m.envelopeId.length > 512 ||
    /[\u0000-\u001f\u007f]/.test(m.envelopeId) ||
    m.envelopeId.includes('@')
  ) {
    fail('hozon-invalid-envelope-id', 'sealed Hozon manifest requires bounded hozon: envelopeId without "@"');
  }

  let validatedEnv: SealedMailPartEnvelope | null = null;
  let validatedChunks: Uint8Array[] = [];

  if (hasInputEnvelope || hasInputChunks) {
    if (!hasInputEnvelope || !input.sealedChunks || !Array.isArray(input.sealedChunks) || input.sealedChunks.length === 0) {
      fail('hozon-incomplete-sealed-artifact', 'both envelope and non-empty sealedChunks are required when either is provided');
    }
    validatedEnv = validateHozonPartEnvelopeInput(input.envelope as string | Record<string, unknown>, m.envelopeId, resolved);
    if (input.sealedChunks.length !== validatedEnv['envelope/chunks']) {
      fail('hozon-chunk-count-mismatch', `sealedChunks count mismatch (expected ${validatedEnv['envelope/chunks']})`);
    }
    let totalCipherBytes = 0;
    for (let i = 0; i < input.sealedChunks.length; i++) {
      const chunk = input.sealedChunks[i];
      if (!(chunk instanceof Uint8Array)) fail('hozon-invalid-chunk', `sealedChunks[${i}] must be Uint8Array`);
      if (chunk.length < GCM_TAG_BYTES) {
        fail('hozon-chunk-too-small-for-aead', `sealedChunks[${i}] length ${chunk.length} < ${GCM_TAG_BYTES}`);
      }
      if (chunk.length > validatedEnv['envelope/chunk-bytes'] + GCM_TAG_BYTES) {
        fail('hozon-chunk-exceeds-bound', `sealedChunks[${i}] exceeds chunk-bytes + GCM tag`);
      }
      assertHozonChunkNotPlaintext(chunk, `sealedChunks[${i}]`);
      totalCipherBytes += chunk.length;
    }
    const expectedCipherBytes = sizeBytes + input.sealedChunks.length * GCM_TAG_BYTES;
    if (totalCipherBytes !== expectedCipherBytes) {
      fail('hozon-ciphertext-size-mismatch', `ciphertext bytes ${totalCipherBytes} != expected ${expectedCipherBytes}`);
    }
    const concat = concatUint8(input.sealedChunks);
    if (sha256Hex(concat) !== m.ciphertextDigest) {
      fail('hozon-ciphertext-digest-mismatch', 'sealedChunks SHA-256 does not match manifest ciphertextDigest');
    }
    if (rawCid(concat) !== m.cid) {
      fail('hozon-ciphertext-cid-mismatch', 'sealedChunks CIDv1 does not match manifest cid');
    }
    validatedChunks = input.sealedChunks.map((c) => c.slice());
  }

  return {
    attachmentId,
    source: m.source,
    account,
    mimeType,
    sizeBytes,
    sealedRef,
    sourceMessageDigest,
    ciphertextDigest: m.ciphertextDigest,
    ciphertextCid: m.cid,
    envelopeId: m.envelopeId,
    modifiedAt,
    envelope: validatedEnv,
    sealedChunks: validatedChunks,
  };
}

export function validateSealedMailSourceRecord(
  record: SealedMailSourceRecord,
  bounds?: MailValidationBounds,
): ValidatedSealedMailRecord {
  const resolved = resolveBounds(bounds);
  const inboxId = assertSafeLocatorSegment(record.inboxId, 'inboxId');
  const messageId = assertSafeLocatorSegment(record.messageId, 'messageId');
  const envelope = validateSealedMailEnvelope(record.envelope, inboxId, messageId, resolved);
  const index = parseSourceMailIndex(record.index, resolved);

  if (index.inboxId !== inboxId || index.messageId !== messageId) {
    fail('mail-locator-mismatch', 'index inboxId/messageId does not match record locator');
  }
  if (envelope.custody !== undefined && envelope.custody !== index.custody) {
    fail('mail-custody-mismatch', 'envelope custody does not match index custody');
  }

  const rawChunks = record.rawChunks;
  if (!Array.isArray(rawChunks) || rawChunks.length !== envelope.raw['envelope/chunks']) {
    fail('mail-chunk-count-mismatch', `rawChunks count mismatch (expected ${envelope.raw['envelope/chunks']})`);
  }
  let totalRawCipherBytes = 0;
  for (let i = 0; i < rawChunks.length; i++) {
    const chunk = rawChunks[i];
    if (!(chunk instanceof Uint8Array)) fail('mail-invalid-chunk', `rawChunks[${i}] must be Uint8Array`);
    if (chunk.length < GCM_TAG_BYTES) {
      fail('mail-chunk-too-small-for-aead', `rawChunks[${i}] length ${chunk.length} < ${GCM_TAG_BYTES}`);
    }
    if (chunk.length > envelope.raw['envelope/chunk-bytes'] + GCM_TAG_BYTES) {
      fail('mail-chunk-exceeds-bound', `rawChunks[${i}] exceeds chunk-bytes + GCM tag`);
    }
    assertChunkNotPlaintext(chunk, `rawChunks[${i}]`);
    totalRawCipherBytes += chunk.length;
  }

  const expectedRawCipherBytes = index.byteSize + rawChunks.length * GCM_TAG_BYTES;
  if (totalRawCipherBytes > resolved.maxMessageBytes + rawChunks.length * GCM_TAG_BYTES) {
    fail('mail-message-too-large', 'raw ciphertext exceeds maxMessageBytes');
  }
  if (totalRawCipherBytes !== expectedRawCipherBytes) {
    fail('mail-ciphertext-size-mismatch', `raw ciphertext ${totalRawCipherBytes} != expected ${expectedRawCipherBytes}`);
  }

  const parsedChunks = record.parsedChunks ?? [];
  if (!envelope.parsed) {
    if (parsedChunks.length > 0) {
      fail('mail-unexpected-parsed-chunks', 'parsedChunks supplied without parsed envelope descriptor');
    }
  } else {
    if (!Array.isArray(parsedChunks) || parsedChunks.length !== envelope.parsed['envelope/chunks']) {
      fail('mail-chunk-count-mismatch', `parsedChunks count mismatch (expected ${envelope.parsed['envelope/chunks']})`);
    }
    let totalParsedCipherBytes = 0;
    for (let i = 0; i < parsedChunks.length; i++) {
      const chunk = parsedChunks[i];
      if (!(chunk instanceof Uint8Array)) fail('mail-invalid-chunk', `parsedChunks[${i}] must be Uint8Array`);
      if (chunk.length < GCM_TAG_BYTES) {
        fail('mail-chunk-too-small-for-aead', `parsedChunks[${i}] length ${chunk.length} < ${GCM_TAG_BYTES}`);
      }
      if (chunk.length > envelope.parsed['envelope/chunk-bytes'] + GCM_TAG_BYTES) {
        fail('mail-chunk-exceeds-bound', `parsedChunks[${i}] exceeds chunk-bytes + GCM tag`);
      }
      assertChunkNotPlaintext(chunk, `parsedChunks[${i}]`);
      totalParsedCipherBytes += chunk.length;
    }
    if (totalParsedCipherBytes > resolved.maxMessageBytes + parsedChunks.length * GCM_TAG_BYTES) {
      fail('mail-parsed-too-large', 'parsed ciphertext exceeds maxMessageBytes');
    }
  }

  const rawConcat = concatUint8(rawChunks);
  const actualDigest = sha256Hex(rawConcat);
  if (actualDigest !== index.ciphertextDigest) {
    fail('mail-ciphertext-digest-mismatch', 'raw ciphertext SHA-256 does not match index ciphertextDigest');
  }
  const actualCid = rawCid(rawConcat);
  if (actualCid !== index.ciphertextCid) {
    fail('mail-ciphertext-cid-mismatch', 'raw ciphertext CIDv1 does not match index ciphertextCid');
  }

  return {
    inboxId,
    messageId,
    index,
    envelope,
    rawChunks: rawChunks.map((c) => c.slice()),
    parsedChunks: parsedChunks.map((c) => c.slice()),
  };
}

// ── Read-Only mail-relay R2 Key-Layout Adapter ───────────────────────────────

export function createMailRelayR2SourceReader(
  bucket: ReadOnlyMailObjectBucket,
  bounds?: MailValidationBounds,
): SealedMailSourceReader {
  const resolved = resolveBounds(bounds);
  return {
    async listMessages(opts?: { readonly inboxId?: string; readonly limit?: number }): Promise<readonly SealedMailLocator[]> {
      const prefix = opts?.inboxId !== undefined
        ? `index/${assertSafeLocatorSegment(opts.inboxId, 'inboxId')}/`
        : 'index/';
      const keys = await bucket.listKeys(prefix);
      const locators: SealedMailLocator[] = [];
      for (const key of keys) {
        const m = INDEX_KEY_RE.exec(key);
        if (!m) continue;
        const inboxId = m[1];
        const messageId = m[2];
        if (!LOCATOR_SEGMENT_RE.test(inboxId) || inboxId.includes('..') || inboxId.includes('@')) continue;
        if (!LOCATOR_SEGMENT_RE.test(messageId) || messageId.includes('..') || messageId.includes('@')) continue;
        locators.push({ inboxId, messageId });
      }
      locators.sort((a, b) => (a.inboxId !== b.inboxId ? (a.inboxId < b.inboxId ? -1 : 1) : (a.messageId < b.messageId ? -1 : a.messageId > b.messageId ? 1 : 0)));
      if (opts?.limit !== undefined && opts.limit >= 0) {
        return locators.slice(0, opts.limit);
      }
      return locators;
    },

    async readMessage(locator: SealedMailLocator): Promise<SealedMailSourceRecord | null> {
      const inboxId = assertSafeLocatorSegment(locator.inboxId, 'inboxId');
      const messageId = assertSafeLocatorSegment(locator.messageId, 'messageId');
      const indexBytes = await bucket.getBytes(`index/${inboxId}/${messageId}`);
      if (!indexBytes) return null;
      const indexText = utf8Decoder.decode(indexBytes);

      const envelopeBytes = await bucket.getBytes(`mail/${inboxId}/${messageId}/envelope.json`);
      if (!envelopeBytes) fail('mail-missing-envelope', `missing mail/${inboxId}/${messageId}/envelope.json`);
      const envelopeText = utf8Decoder.decode(envelopeBytes);
      const validatedEnv = validateSealedMailEnvelope(envelopeText, inboxId, messageId, resolved);

      const rawChunks: Uint8Array[] = [];
      for (let i = 0; i < validatedEnv.raw['envelope/chunks']; i++) {
        const chunk = await bucket.getBytes(`mail/${inboxId}/${messageId}/raw/${i}`);
        if (!chunk) fail('mail-missing-chunk', `missing mail/${inboxId}/${messageId}/raw/${i}`);
        rawChunks.push(chunk);
      }

      const parsedChunks: Uint8Array[] = [];
      if (validatedEnv.parsed) {
        for (let i = 0; i < validatedEnv.parsed['envelope/chunks']; i++) {
          const chunk = await bucket.getBytes(`mail/${inboxId}/${messageId}/parsed/${i}`);
          if (!chunk) fail('mail-missing-chunk', `missing mail/${inboxId}/${messageId}/parsed/${i}`);
          parsedChunks.push(chunk);
        }
      }

      return {
        inboxId,
        messageId,
        index: indexText,
        envelope: envelopeText,
        rawChunks,
        ...(parsedChunks.length > 0 ? { parsedChunks } : {}),
      };
    },
  };
}

// ── B2-Only Target Pin Enforcement & Writers ─────────────────────────────────

export function assertB2OnlyPackWriter(writer: B2PrivatePackWriter): void {
  if (!writer || typeof writer !== 'object') fail('mail-target-not-b2', 'b2PackWriter is required');
  if (writer.backend !== 'b2') fail('mail-target-not-b2', `expected backend 'b2', got '${String((writer as { backend?: unknown }).backend)}'`);
  if (writer.b2BackedOnly !== true) fail('mail-target-not-b2-only', 'b2PackWriter must declare b2BackedOnly=true');
  if (writer.r2Used !== false) fail('mail-target-r2-forbidden', 'b2PackWriter must declare r2Used=false');
}

export function assertB2PinReceipt(
  receipt: B2PrivatePackPinReceipt,
  expectedPackCid: string,
  expectedBytes: number,
  expectedSha256: string,
): void {
  if (!receipt || typeof receipt !== 'object') fail('mail-invalid-pin-receipt', 'pinReceipt is required');
  if (receipt.b2BackedOnly !== true) fail('mail-target-not-b2-only', 'pinReceipt b2BackedOnly must be true');
  if (receipt.r2Used !== false) fail('mail-target-r2-forbidden', 'pinReceipt r2Used must be false');
  if (receipt.verifiedReadback !== true) fail('mail-pin-readback-unverified', 'pinReceipt verifiedReadback must be true');
  if (receipt.packCid !== expectedPackCid) fail('mail-pin-receipt-mismatch', 'pinReceipt packCid mismatch');
  if (receipt.objectKey !== `${PRIVATE_PACK_KEY_PREFIX}${expectedPackCid}`) {
    fail('mail-pin-receipt-mismatch', `pinReceipt objectKey must be ${PRIVATE_PACK_KEY_PREFIX}${expectedPackCid}`);
  }
  if (receipt.bytes !== expectedBytes) fail('mail-pin-receipt-mismatch', 'pinReceipt byte length mismatch');
  if (receipt.sha256 !== expectedSha256) fail('mail-pin-receipt-mismatch', 'pinReceipt sha256 mismatch');
}

const B2_S3_HOST_RE = /^s3\.[a-z0-9-]+\.backblazeb2\.com$/;
const SAFE_B2_BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

export function validateB2TargetEndpoint(endpoint: string): URL {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    fail('mail-target-invalid-url', `invalid B2 endpoint '${endpoint}'`);
  }
  if (url.protocol !== 'https:') {
    fail('mail-target-insecure-url', `B2 endpoint must use https:, got ${url.protocol}`);
  }
  if (url.username !== '' || url.password !== '') {
    fail('mail-target-credentials-in-url', 'B2 endpoint must not embed credentials');
  }
  const host = url.hostname.toLowerCase();
  if (host.includes('r2.cloudflarestorage.com') || host.includes('.r2.')) {
    fail('mail-target-r2-forbidden', `R2 endpoint '${host}' is forbidden as Yataverse pack target`);
  }
  if (host.includes('gftd')) {
    fail('mail-target-forbidden-host', `forbidden host '${host}'`);
  }
  if (isPrivateOrLoopbackHost(host)) {
    fail('mail-target-private-host', `private/loopback/metadata host '${host}' refused`);
  }
  if (!B2_S3_HOST_RE.test(host)) {
    fail('mail-target-invalid-b2-host', `B2 endpoint host '${host}' must match s3.<region>.backblazeb2.com`);
  }
  return url;
}

export function createDirectB2PrivatePackWriter(
  opts: B2DirectOpts = {},
): B2PrivatePackWriter {
  const loaded = opts.keyId && opts.secret ? opts : { ...loadB2GatewayOpts(), ...opts };
  const endpoint = String(loaded.endpoint ?? 'https://s3.us-west-004.backblazeb2.com');
  validateB2TargetEndpoint(endpoint);
  const bucket = String(loaded.bucket ?? 'yataverse-blocks');
  const prefix = String(loaded.prefix ?? 'ipld/');
  if (!SAFE_B2_BUCKET_RE.test(bucket)) {
    fail('mail-target-invalid-bucket', `invalid B2 bucket '${bucket}'`);
  }
  if (
    prefix !== '' &&
    (prefix.startsWith('/') || prefix.includes('..') || prefix.includes('@') || prefix.includes('?') || prefix.includes('#') || /[\u0000-\u001f\u007f]/.test(prefix))
  ) {
    fail('mail-target-invalid-prefix', 'unsafe B2 object prefix');
  }
  const keyId = String(loaded.keyId ?? '');
  const secret = String(loaded.secret ?? '');
  const region = loaded.region ?? regionFromEndpoint(endpoint) ?? undefined;
  if (!keyId || !secret || !region) {
    fail('mail-target-b2-credentials-incomplete', 'B2 keyId, secret, and region are required');
  }
  const fetchFn = loaded.fetchFn ?? fetch;
  const timeoutMs = loaded.timeoutMs ?? 30_000;
  const base = endpoint.endsWith('/') ? endpoint.slice(0, -1) : endpoint;

  return {
    backend: 'b2',
    b2BackedOnly: true,
    r2Used: false,
    async putPrivatePack(packCid: string, archiveBytes: Uint8Array, expectedSha256: string): Promise<B2PrivatePackPinReceipt> {
      const parsed = parseCid(packCid);
      if (!parsed || parsed.version !== 1) fail('mail-target-invalid-pack-cid', packCid);
      const actualSha = sha256Hex(archiveBytes);
      if (actualSha !== expectedSha256) fail('mail-target-pack-sha256-mismatch', packCid);
      const objectKey = `${PRIVATE_PACK_KEY_PREFIX}${packCid}`;
      const url = `${base}/${bucket}/${prefix}${objectKey}`;

      const putHeaders = signV4({
        method: 'PUT',
        url,
        headers: { 'content-type': 'application/octet-stream' },
        payloadHash: actualSha,
        keyId,
        secret,
        region,
      }) as Record<string, string>;
      const putRes = await fetchFn(url, {
        method: 'PUT',
        headers: putHeaders,
        body: archiveBytes as BodyInit,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'manual',
      });
      if (!putRes.ok) fail('mail-target-b2-put-failed', `HTTP ${putRes.status} for ${packCid}`);

      const headHeaders = signV4({
        method: 'HEAD',
        url,
        headers: {},
        payloadHash: sha256Hex(new Uint8Array(0)),
        keyId,
        secret,
        region,
      }) as Record<string, string>;
      const headRes = await fetchFn(url, {
        method: 'HEAD',
        headers: headHeaders,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'manual',
      });
      if (!headRes.ok) fail('mail-target-b2-head-failed', `HTTP ${headRes.status} for ${packCid}`);
      const headLen = Number(headRes.headers.get('content-length') ?? '0');
      if (headLen !== archiveBytes.length) {
        fail('mail-target-b2-head-length-mismatch', `HEAD ${headLen} != ${archiveBytes.length}`);
      }

      const probeEnd = Math.min(archiveBytes.length - 1, HEAD_READBACK_BYTES - 1);
      const range = `bytes=0-${probeEnd}`;
      const getHeaders = signV4({
        method: 'GET',
        url,
        headers: { Range: range },
        payloadHash: sha256Hex(new Uint8Array(0)),
        keyId,
        secret,
        region,
      }) as Record<string, string>;
      getHeaders.range = range;
      const getRes = await fetchFn(url, {
        method: 'GET',
        headers: getHeaders,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'manual',
      });
      if (getRes.status !== 206) fail('mail-target-b2-readback-failed', `expected HTTP 206, got ${getRes.status}`);
      const probe = new Uint8Array(await getRes.arrayBuffer());
      const expected = archiveBytes.subarray(0, probeEnd + 1);
      if (probe.length !== expected.length || !probe.every((b, idx) => b === expected[idx])) {
        fail('mail-target-b2-readback-mismatch', `header range mismatch for ${packCid}`);
      }

      return {
        packCid,
        objectKey,
        bytes: archiveBytes.length,
        sha256: actualSha,
        verifiedReadback: true,
        b2BackedOnly: true,
        r2Used: false,
      };
    },
  };
}

export interface MemoryB2PrivatePackStore {
  readonly writer: B2PrivatePackWriter;
  readonly fetchFn: typeof fetch;
  readonly b2: Required<Pick<B2DirectOpts, 'endpoint' | 'bucket' | 'prefix' | 'keyId' | 'secret' | 'region'>>;
  readonly objects: Map<string, Uint8Array>;
}

export function createMemoryB2PrivatePackStore(
  opts: Partial<Pick<B2DirectOpts, 'endpoint' | 'bucket' | 'prefix' | 'keyId' | 'secret' | 'region'>> = {},
): MemoryB2PrivatePackStore {
  const b2 = {
    endpoint: opts.endpoint ?? 'https://s3.us-west-004.backblazeb2.com',
    bucket: opts.bucket ?? 'yataverse-blocks',
    prefix: opts.prefix ?? 'ipld/',
    keyId: opts.keyId ?? 'memory-b2-key-id',
    secret: opts.secret ?? 'memory-b2-secret',
    region: opts.region ?? 'us-west-004',
  };
  const objects = new Map<string, Uint8Array>();
  const marker = `/${b2.bucket}/`;

  const fetchFn = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const pathname = decodeURIComponent(new URL(url).pathname);
    const at = pathname.indexOf(marker);
    const key = at >= 0 ? pathname.slice(at + marker.length) : pathname;

    if (method === 'PUT') {
      const body = init?.body;
      if (body instanceof Uint8Array) objects.set(key, Uint8Array.from(body));
      else if (body instanceof ArrayBuffer) objects.set(key, new Uint8Array(body.slice(0)));
      else if (typeof body === 'string') objects.set(key, encodeUtf8(body));
      else return new Response('invalid body', { status: 400 });
      return new Response(null, { status: 200 });
    }

    const bytes = objects.get(key);
    if (!bytes) return new Response('not found', { status: 404 });
    if (method === 'HEAD') {
      return new Response(null, { status: 200, headers: { 'content-length': String(bytes.length) } });
    }
    const headers = new Headers(init?.headers as HeadersInit | undefined);
    const rangeHeader = headers.get('range') ?? (input instanceof Request ? input.headers.get('range') : null);
    if (rangeHeader) {
      const m = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader.trim());
      if (m) {
        const start = Number(m[1]);
        const end = Math.min(bytes.length - 1, Number(m[2]));
        const slice = bytes.subarray(start, end + 1);
        return new Response(slice.slice() as BodyInit, {
          status: 206,
          headers: {
            'content-range': `bytes ${start}-${end}/${bytes.length}`,
            'content-length': String(slice.length),
          },
        });
      }
    }
    return new Response(bytes.slice() as BodyInit, { status: 200 });
  }) as unknown as typeof fetch;

  const writer = createDirectB2PrivatePackWriter({ ...b2, fetchFn });
  return { writer, fetchFn, b2, objects };
}

// ── Metadata Encoding / Decoding (Encrypted Inside Snapshot-v2 Pages) ────────

interface EncodedRelPathMeta {
  readonly v: 1;
  readonly cid: string;
  readonly rx: string;
  readonly ax: string;
  readonly es: MailEnvelopeSchema;
  readonly cu: MailCustody;
  readonly spf: MailAuthResult | null;
  readonly dkim: MailAuthResult | null;
  readonly dmarc: MailAuthResult | null;
}

function encodeRelPathMeta(meta: EncodedRelPathMeta): string {
  return JSON.stringify(meta);
}

function decodeRelPathMeta(raw: string): EncodedRelPathMeta {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    fail('mail-corrupt-index-row', 'relPath metadata is not valid JSON');
  }
  if (!isPlainObject(obj) || obj.v !== 1 || obj.kind === 'hozon') {
    fail('mail-corrupt-index-row', 'relPath metadata version or kind mismatch');
  }
  if (typeof obj.cid !== 'string' || !parseCid(obj.cid)) {
    fail('mail-corrupt-index-row', 'relPath ciphertextCid invalid');
  }
  const rx = assertValidIsoUtc(obj.rx, 'mail-corrupt-index-row', 'receivedAt');
  const ax = assertValidIsoUtc(obj.ax, 'mail-corrupt-index-row', 'archivedAt');
  if (!isAllowedEnvelopeSchema(obj.es)) fail('mail-corrupt-index-row', 'relPath envelopeSchema invalid');
  if (!isAllowedCustody(obj.cu)) fail('mail-corrupt-index-row', 'relPath custody invalid');
  const spf = obj.spf === null ? null : (isAllowedAuthResult(obj.spf) ? obj.spf : fail('mail-corrupt-index-row', 'relPath spf invalid'));
  const dkim = obj.dkim === null ? null : (isAllowedAuthResult(obj.dkim) ? obj.dkim : fail('mail-corrupt-index-row', 'relPath dkim invalid'));
  const dmarc = obj.dmarc === null ? null : (isAllowedAuthResult(obj.dmarc) ? obj.dmarc : fail('mail-corrupt-index-row', 'relPath dmarc invalid'));
  return { v: 1, cid: obj.cid, rx, ax, es: obj.es, cu: obj.cu, spf, dkim, dmarc };
}

interface EncodedHozonRelPathMeta {
  readonly v: 1;
  readonly kind: 'hozon';
  readonly src: HozonAttachmentSource;
  readonly mt: string;
  readonly sr: string;
  readonly smd: string;
  readonly cid: string | null;
  readonly cd: string | null;
  readonly eid: string | null;
  readonly hsc: boolean;
  readonly ma: string | null;
  readonly ax: string;
}

function encodeHozonRelPathMeta(meta: EncodedHozonRelPathMeta): string {
  return JSON.stringify(meta);
}

function decodeHozonRelPathMeta(raw: string): EncodedHozonRelPathMeta {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    fail('hozon-corrupt-index-row', 'Hozon relPath metadata is not valid JSON');
  }
  if (!isPlainObject(obj) || obj.v !== 1 || obj.kind !== 'hozon') {
    fail('hozon-corrupt-index-row', 'Hozon relPath metadata version or kind mismatch');
  }
  if (!isAllowedHozonSource(obj.src)) fail('hozon-corrupt-index-row', 'Hozon source invalid');
  if (typeof obj.mt !== 'string' || !HOZON_MIME_TYPE_RE.test(obj.mt)) {
    fail('hozon-corrupt-index-row', 'Hozon mimeType invalid');
  }
  if (typeof obj.sr !== 'string' || !HOZON_SEALED_REF_RE.test(obj.sr)) {
    fail('hozon-corrupt-index-row', 'Hozon sealedRef invalid');
  }
  if (typeof obj.smd !== 'string' || !SHA256_HEX_RE.test(obj.smd)) {
    fail('hozon-corrupt-index-row', 'Hozon sourceMessageDigest invalid');
  }
  if (obj.cid !== null && (typeof obj.cid !== 'string' || !parseCid(obj.cid))) {
    fail('hozon-corrupt-index-row', 'Hozon ciphertextCid invalid');
  }
  if (obj.cd !== null && (typeof obj.cd !== 'string' || !SHA256_HEX_RE.test(obj.cd))) {
    fail('hozon-corrupt-index-row', 'Hozon ciphertextDigest invalid');
  }
  if (obj.eid !== null && (typeof obj.eid !== 'string' || !obj.eid.startsWith('hozon:'))) {
    fail('hozon-corrupt-index-row', 'Hozon envelopeId invalid');
  }
  if (typeof obj.hsc !== 'boolean') {
    fail('hozon-corrupt-index-row', 'Hozon hasSealedChunks invalid');
  }
  const ma = obj.ma === null ? null : assertValidIsoUtc(obj.ma, 'hozon-corrupt-index-row', 'modifiedAt');
  const ax = assertValidIsoUtc(obj.ax, 'hozon-corrupt-index-row', 'archivedAt');
  return {
    v: 1,
    kind: 'hozon',
    src: obj.src,
    mt: obj.mt,
    sr: obj.sr,
    smd: obj.smd,
    cid: obj.cid,
    cd: obj.cd,
    eid: obj.eid,
    hsc: obj.hsc,
    ma,
    ax,
  };
}

// ── Ingest: Sealed Mail -> Private snapshot-v2 Pack on B2 ────────────────────

export async function ingestSealedMailToPrivateSnapshotV2(
  options: IngestSealedMailOptions,
): Promise<IngestSealedMailResult> {
  if (!(options.pageKeyBytes32 instanceof Uint8Array) || options.pageKeyBytes32.length !== 32) {
    fail('mail-invalid-page-key', 'pageKeyBytes32 must be exactly 32 bytes');
  }
  assertB2OnlyPackWriter(options.b2PackWriter);

  const snapshotEpoch = options.snapshotEpoch ?? 1n;
  if (typeof snapshotEpoch !== 'bigint' || snapshotEpoch < 1n) {
    fail('mail-invalid-epoch', 'snapshotEpoch must be a positive bigint');
  }
  const archivedAt = options.archivedAt !== undefined
    ? assertValidIsoUtc(options.archivedAt, 'mail-invalid-timestamp', 'archivedAt')
    : new Date().toISOString();

  const bounds = resolveBounds(options);
  const validated: ValidatedSealedMailRecord[] = [];
  if (options.source) {
    const locators = await options.source.listMessages({ inboxId: options.inboxId, limit: options.limit });
    for (const loc of locators) {
      const rec = await options.source.readMessage(loc);
      if (!rec) continue;
      validated.push(validateSealedMailSourceRecord(rec, bounds));
    }
  }

  const validatedHozon: ValidatedHozonArtifact[] = [];
  if (options.hozonArtifacts) {
    for (const artifact of options.hozonArtifacts) {
      validatedHozon.push(validateHozonAttachmentArtifact(artifact, bounds));
    }
  }

  if (validated.length === 0 && validatedHozon.length === 0) {
    fail('mail-no-sealed-messages', 'source returned zero sealed messages and zero Hozon artifacts to ingest');
  }

  validated.sort((a, b) => {
    if (a.inboxId !== b.inboxId) return a.inboxId < b.inboxId ? -1 : 1;
    if (a.index.receivedAt !== b.index.receivedAt) return a.index.receivedAt < b.index.receivedAt ? -1 : 1;
    return a.messageId < b.messageId ? -1 : a.messageId > b.messageId ? 1 : 0;
  });

  validatedHozon.sort((a, b) => {
    if (a.account !== b.account) return a.account < b.account ? -1 : 1;
    if (a.sourceMessageDigest !== b.sourceMessageDigest) {
      return a.sourceMessageDigest < b.sourceMessageDigest ? -1 : 1;
    }
    return a.attachmentId < b.attachmentId ? -1 : a.attachmentId > b.attachmentId ? 1 : 0;
  });

  const entities: EntityRecord[] = [];
  const rows: MailMessageIndexRow[] = [];
  const hozonRows: HozonAttachmentIndexRow[] = [];
  const pendingPrivateBlocks: Array<{ plaintextCid: string; bytes: Uint8Array }> = [];

  for (let i = 0; i < validated.length; i++) {
    const rec = validated[i];
    const eid = BigInt(i + 1);

    const rawChunkCids: string[] = [];
    for (const chunk of rec.rawChunks) {
      const { cid, raw } = encodeRawBlock(chunk);
      rawChunkCids.push(cid);
      pendingPrivateBlocks.push({ plaintextCid: cid, bytes: raw });
    }
    const parsedChunkCids: string[] = [];
    for (const chunk of rec.parsedChunks) {
      const { cid, raw } = encodeRawBlock(chunk);
      parsedChunkCids.push(cid);
      pendingPrivateBlocks.push({ plaintextCid: cid, bytes: raw });
    }

    const bundleObj = {
      schema: MAIL_SEALED_BUNDLE_SCHEMA,
      messageId: rec.messageId,
      inboxId: rec.inboxId,
      receivedAt: rec.index.receivedAt,
      archivedAt,
      byteSize: BigInt(rec.index.byteSize),
      ciphertextCid: rec.index.ciphertextCid,
      ciphertextDigest: rec.index.ciphertextDigest,
      envelopeSchema: rec.envelope.schema,
      custody: rec.index.custody,
      spf: rec.index.spf,
      dkim: rec.index.dkim,
      dmarc: rec.index.dmarc,
      envelopeJson: JSON.stringify(rec.envelope),
      rawChunkCids,
      parsedChunkCids,
    };
    const { cid: sealedBundleCid, raw: bundleBytes } = encodeDagCborBlock(bundleObj);
    pendingPrivateBlocks.push({ plaintextCid: sealedBundleCid, bytes: bundleBytes });

    const relPath = encodeRelPathMeta({
      v: 1,
      cid: rec.index.ciphertextCid,
      rx: rec.index.receivedAt,
      ax: archivedAt,
      es: rec.envelope.schema,
      cu: rec.index.custody,
      spf: rec.index.spf,
      dkim: rec.index.dkim,
      dmarc: rec.index.dmarc,
    });

    entities.push({
      eid,
      entityClass: MAIL_MESSAGE_INDEX_ENTITY_CLASS,
      name: rec.messageId,
      domain: rec.inboxId,
      relPath,
      byteSize: BigInt(rec.index.byteSize),
      lineCount: BigInt(rec.rawChunks.length),
      symbolCount: BigInt(rec.parsedChunks.length),
      exportCount: BigInt(Date.parse(rec.index.receivedAt)),
      commentRatio: ExactF64.fromNumber(0),
      isPureForm: rec.index.custody === 'self',
      hasExports: rec.parsedChunks.length > 0,
      sourceCid: new CidLink(sealedBundleCid, ':cid/value'),
      txEpoch: snapshotEpoch,
      entityKey: `mail:${rec.inboxId}/${rec.messageId}`,
      countryIso2: null,
      externalId: rec.index.ciphertextCid,
      parentKey: rec.envelope.schema,
      cofogCode: `${rec.index.custody}|${rec.index.spf ?? ''}|${rec.index.dkim ?? ''}|${rec.index.dmarc ?? ''}`,
      numericValue: BigInt(Date.parse(archivedAt)),
    });

    rows.push({
      eid,
      messageId: rec.messageId,
      inboxId: rec.inboxId,
      receivedAt: rec.index.receivedAt,
      byteSize: BigInt(rec.index.byteSize),
      ciphertextCid: rec.index.ciphertextCid,
      envelopeSchema: rec.envelope.schema,
      custody: rec.index.custody,
      spf: rec.index.spf,
      dkim: rec.index.dkim,
      dmarc: rec.index.dmarc,
      rawChunkCount: BigInt(rec.rawChunks.length),
      parsedChunkCount: BigInt(rec.parsedChunks.length),
      archivedAt,
      sealedBundleCid,
      b2BackedOnly: true,
      r2Used: false,
    });
  }

  for (let i = 0; i < validatedHozon.length; i++) {
    const art = validatedHozon[i];
    const eid = BigInt(rows.length + i + 1);
    const hasSealedChunks = art.sealedChunks.length > 0;
    const chunkCids: string[] = [];
    for (const chunk of art.sealedChunks) {
      const { cid, raw } = encodeRawBlock(chunk);
      chunkCids.push(cid);
      pendingPrivateBlocks.push({ plaintextCid: cid, bytes: raw });
    }

    const artifactObj = {
      schema: HOZON_SEALED_ARTIFACT_SCHEMA,
      attachmentId: art.attachmentId,
      source: art.source,
      account: art.account,
      mimeType: art.mimeType,
      sizeBytes: BigInt(art.sizeBytes),
      sealedRef: art.sealedRef,
      sourceMessageDigest: art.sourceMessageDigest,
      ciphertextCid: art.ciphertextCid,
      ciphertextDigest: art.ciphertextDigest,
      envelopeId: art.envelopeId,
      modifiedAt: art.modifiedAt,
      archivedAt,
      envelopeJson: art.envelope ? JSON.stringify(art.envelope) : null,
      chunkCids,
    };
    const { cid: sealedArtifactCid, raw: artifactBytes } = encodeDagCborBlock(artifactObj);
    pendingPrivateBlocks.push({ plaintextCid: sealedArtifactCid, bytes: artifactBytes });

    const relPath = encodeHozonRelPathMeta({
      v: 1,
      kind: 'hozon',
      src: art.source,
      mt: art.mimeType,
      sr: art.sealedRef,
      smd: art.sourceMessageDigest,
      cid: art.ciphertextCid,
      cd: art.ciphertextDigest,
      eid: art.envelopeId,
      hsc: hasSealedChunks,
      ma: art.modifiedAt,
      ax: archivedAt,
    });

    entities.push({
      eid,
      entityClass: HOZON_ATTACHMENT_INDEX_ENTITY_CLASS,
      name: art.attachmentId,
      domain: art.account,
      relPath,
      byteSize: BigInt(art.sizeBytes),
      lineCount: BigInt(art.sealedChunks.length),
      symbolCount: 0n,
      exportCount: BigInt(art.modifiedAt ? Date.parse(art.modifiedAt) : Date.parse(archivedAt)),
      commentRatio: ExactF64.fromNumber(0),
      isPureForm: hasSealedChunks,
      hasExports: hasSealedChunks,
      sourceCid: new CidLink(sealedArtifactCid, ':cid/value'),
      txEpoch: snapshotEpoch,
      entityKey: `hozon:${art.account}/${art.sourceMessageDigest.slice(0, 16)}/${art.attachmentId}`,
      countryIso2: null,
      externalId: art.ciphertextCid,
      parentKey: art.sourceMessageDigest,
      cofogCode: `${art.source}|${hasSealedChunks ? 'sealed' : 'meta-only'}`,
      numericValue: BigInt(Date.parse(archivedAt)),
    });

    hozonRows.push({
      eid,
      attachmentId: art.attachmentId,
      source: art.source,
      account: art.account,
      mimeType: art.mimeType,
      sizeBytes: BigInt(art.sizeBytes),
      sealedRef: art.sealedRef,
      sourceMessageDigest: art.sourceMessageDigest,
      ciphertextCid: art.ciphertextCid,
      ciphertextDigest: art.ciphertextDigest,
      envelopeId: art.envelopeId,
      chunkCount: BigInt(art.sealedChunks.length),
      hasSealedChunks,
      modifiedAt: art.modifiedAt,
      archivedAt,
      sealedArtifactCid,
      fullTextBytesHeld: 0n,
      b2BackedOnly: true,
      r2Used: false,
    });
  }

  const oacSchemaCid = new CidLink(encodeRawBlock(encodeUtf8(MAIL_BRIDGE_OAC_SCHEMA_ID)).cid, ':cid/ontology');
  const sealed = await sealPrivateSnapshotV2({
    keyBytes32: options.pageKeyBytes32,
    snapshotEpoch,
    oacSchemaCid,
    entities,
    edges: [],
    profile: {
      includeColumnDag: true,
      includePagedCsr: false,
      prollyPageSize: 16,
      columnPageSize: 16,
      ...options.profile,
    },
  });

  // Preserve all existing encrypted snapshot-v2 page blocks (except old directory & manifest).
  const carBlocks: CarV2BlockInput[] = [];
  const seenCipherCids = new Set<string>();
  const archive = sealed.carv2.archiveBytes;
  for (const entry of sealed.carv2.entries) {
    if (entry.cid === sealed.directoryCid || entry.cid === sealed.manifestCid) continue;
    if (seenCipherCids.has(entry.cid)) continue;
    seenCipherCids.add(entry.cid);
    carBlocks.push({
      cid: entry.cid,
      bytes: archive.subarray(entry.blockOffset, entry.blockOffset + entry.blockLength),
    });
  }

  // Append mail bundle and ciphertext chunk blocks under viewKind='prolly-selective'
  // with strictly monotonic pageIndex and deduplicated plaintextCid.
  const dirByPlaintextCid = new Map<string, PrivatePageDirectoryEntry>();
  let nextProllyPageIndex = 0n;
  for (const d of sealed.directory) {
    dirByPlaintextCid.set(d.plaintextCid, d);
    if (d.viewKind === 'prolly-selective' && d.pageIndex >= nextProllyPageIndex) {
      nextProllyPageIndex = d.pageIndex + 1n;
    }
  }

  for (const block of pendingPrivateBlocks) {
    if (dirByPlaintextCid.has(block.plaintextCid)) continue;
    const pageIndex = nextProllyPageIndex++;
    const enc = await encryptPrivatePageBlock(options.pageKeyBytes32, block.bytes, {
      snapshotEpoch,
      viewKind: 'prolly-selective',
      pageIndex,
      plaintextCid: block.plaintextCid,
    });
    dirByPlaintextCid.set(block.plaintextCid, {
      plaintextCid: block.plaintextCid,
      cipherCid: enc.cipherCid,
      viewKind: 'prolly-selective',
      pageIndex,
    });
    if (!seenCipherCids.has(enc.cipherCid)) {
      seenCipherCids.add(enc.cipherCid);
      carBlocks.push({ cid: enc.cipherCid, bytes: enc.cipherBlockBytes });
    }
  }

  const allDirectory = [...dirByPlaintextCid.values()];
  const { cid: newDirectoryCid, raw: newDirectoryBytes } = encodeDagCborBlock({
    schema: PRIVATE_PAGE_DIRECTORY_SCHEMA,
    snapshot_epoch: snapshotEpoch,
    entries: allDirectory.map((d) => [
      new CidLink(d.plaintextCid, ':cid/value'),
      new CidLink(d.cipherCid, ':cid/value'),
      d.viewKind,
      d.pageIndex,
    ]),
  });

  const newManifest: PrivateSnapshotV2Manifest = {
    ...sealed.manifest,
    stats: {
      ...sealed.manifest.stats,
      blockCount: BigInt(carBlocks.length + 2),
    },
    privateDirectory: {
      root: new CidLink(newDirectoryCid, ':cid/data-root'),
      snapshotEpoch,
      encryptedPageCount: BigInt(allDirectory.length),
    },
  };
  const { cid: newManifestCid, raw: newManifestBytes } = encodeDagCborBlock(newManifest);
  carBlocks.push({ cid: newDirectoryCid, bytes: newDirectoryBytes });
  carBlocks.push({ cid: newManifestCid, bytes: newManifestBytes });

  const carv2 = packCarV2([newManifestCid], carBlocks, { includeIndex: true, verifyInputBlocks: true });
  const archiveSha256 = sha256Hex(carv2.archiveBytes);

  const pinReceipt = await options.b2PackWriter.putPrivatePack(
    newManifestCid,
    carv2.archiveBytes,
    archiveSha256,
  );
  assertB2PinReceipt(pinReceipt, newManifestCid, carv2.archiveBytes.length, archiveSha256);

  return {
    schema: MAIL_SNAPSHOT_BRIDGE_SCHEMA,
    manifestCid: newManifestCid,
    packCid: newManifestCid,
    archiveBytes: carv2.archiveBytes.length,
    archiveSha256,
    messageCount: rows.length,
    hozonCount: hozonRows.length,
    encryptedPageCount: allDirectory.length,
    pinReceipt,
    b2BackedOnly: true,
    r2Used: false,
    zeroPlaintextExposed: true,
    fullTextBytesHeld: 0,
    rows,
    hozonRows,
  };
}

// ── Query & Ontology SQL Reader (Lazy Per-Page Decryption over B2) ───────────

const MAIL_SQL_COLUMN_TYPES: Readonly<Record<string, SqlArrowType>> = Object.freeze({
  eid: 'Int64',
  messageId: 'Utf8',
  inboxId: 'Utf8',
  receivedAt: 'Utf8',
  byteSize: 'Int64',
  ciphertextCid: 'Utf8',
  envelopeSchema: 'Utf8',
  custody: 'Utf8',
  spf: 'Utf8',
  dkim: 'Utf8',
  dmarc: 'Utf8',
  rawChunkCount: 'Int64',
  parsedChunkCount: 'Int64',
  archivedAt: 'Utf8',
  sealedBundleCid: 'Utf8',
  b2BackedOnly: 'Bool',
  r2Used: 'Bool',
});

const MAIL_COL_TO_SNAPSHOT_COLS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  eid: ['eid'],
  messageid: ['name'],
  inboxid: ['domain'],
  bytesize: ['byte_size'],
  rawchunkcount: ['line_count'],
  parsedchunkcount: ['symbol_count'],
  ciphertextcid: ['external_id'],
  envelopeschema: ['parent_key'],
  sealedbundlecid: ['source_cid'],
  receivedat: ['rel_path'],
  archivedat: ['rel_path'],
  custody: ['rel_path'],
  spf: ['rel_path'],
  dkim: ['rel_path'],
  dmarc: ['rel_path'],
  b2backedonly: [],
  r2used: [],
  // hozon_attachment_index column mappings (reuses the same underlying columns; zero pruning change)
  attachmentid: ['name'],
  account: ['domain'],
  sizebytes: ['byte_size'],
  chunkcount: ['line_count'],
  fulltextbytesheld: ['symbol_count'],
  sealedartifactcid: ['source_cid'],
  sourcemessagedigest: ['parent_key'],
  source: ['rel_path'],
  mimetype: ['rel_path'],
  sealedref: ['rel_path'],
  ciphertextdigest: ['rel_path'],
  envelopeid: ['rel_path'],
  hassealedchunks: ['rel_path'],
  modifiedat: ['rel_path'],
});

const HOZON_SQL_COLUMN_TYPES: Readonly<Record<string, SqlArrowType>> = Object.freeze({
  eid: 'Int64',
  attachmentId: 'Utf8',
  source: 'Utf8',
  account: 'Utf8',
  mimeType: 'Utf8',
  sizeBytes: 'Int64',
  sealedRef: 'Utf8',
  sourceMessageDigest: 'Utf8',
  ciphertextCid: 'Utf8',
  ciphertextDigest: 'Utf8',
  envelopeId: 'Utf8',
  chunkCount: 'Int64',
  hasSealedChunks: 'Bool',
  modifiedAt: 'Utf8',
  archivedAt: 'Utf8',
  sealedArtifactCid: 'Utf8',
  fullTextBytesHeld: 'Int64',
  b2BackedOnly: 'Bool',
  r2Used: 'Bool',
});

const ALL_UNDERLYING_MAIL_COLS = Object.freeze([
  'eid',
  'class',
  'name',
  'domain',
  'rel_path',
  'byte_size',
  'line_count',
  'symbol_count',
  'source_cid',
  'external_id',
  'parent_key',
] as const);

function stripSqlCommentsAndLiterals(sql: string): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      out += ' ';
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end < 0) break;
      i = end + 2;
      out += ' ';
      continue;
    }
    if (ch === "'") {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { i += 2; continue; }
          i += 1;
          break;
        }
        i += 1;
      }
      out += ' ';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function resolveUnderlyingColumnsForSql(sql: string, explicitColumns?: readonly string[]): string[] {
  if (explicitColumns && explicitColumns.length > 0) {
    const needed = new Set<string>(['eid', 'class']);
    for (const col of explicitColumns) {
      const mapped = MAIL_COL_TO_SNAPSHOT_COLS[col.toLowerCase()];
      if (!mapped) return [...ALL_UNDERLYING_MAIL_COLS];
      for (const s of mapped) needed.add(s);
    }
    return [...needed];
  }
  const stripped = stripSqlCommentsAndLiterals(sql).replace(/\bCOUNT\s*\(\s*\*\s*\)/gi, 'COUNT(1)');
  if (stripped.includes('*')) {
    return [...ALL_UNDERLYING_MAIL_COLS];
  }
  const needed = new Set<string>(['eid', 'class']);
  const tokens = stripped.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  for (const tok of tokens) {
    const mapped = MAIL_COL_TO_SNAPSHOT_COLS[tok.toLowerCase()];
    if (mapped) {
      for (const s of mapped) needed.add(s);
    }
  }
  return [...needed];
}

function buildMailIndexSqlTable(
  sourceRows: readonly Record<string, unknown>[],
  fetchedCols: ReadonlySet<string>,
): SqlTable {
  const columnMap = new Map<string, string>();
  const columnTypes = new Map<string, SqlArrowType>();
  for (const col of MAIL_MESSAGE_INDEX_SQL_COLUMNS) {
    columnMap.set(col.toLowerCase(), col);
    columnTypes.set(col, MAIL_SQL_COLUMN_TYPES[col]);
  }
  const hasRelPath = fetchedCols.has('rel_path');
  const rows: Record<string, unknown>[] = [];
  const pkIndex = new Map<string, Record<string, unknown>>();

  for (const r of sourceRows) {
    const meta = hasRelPath && typeof r.rel_path === 'string' ? decodeRelPathMeta(r.rel_path) : null;
    const row: Record<string, unknown> = {
      eid: r.eid,
      messageId: r.name ?? null,
      inboxId: r.domain ?? null,
      receivedAt: meta?.rx ?? null,
      byteSize: r.byte_size ?? null,
      ciphertextCid: r.external_id ?? meta?.cid ?? null,
      envelopeSchema: r.parent_key ?? meta?.es ?? null,
      custody: meta?.cu ?? null,
      spf: meta ? meta.spf : null,
      dkim: meta ? meta.dkim : null,
      dmarc: meta ? meta.dmarc : null,
      rawChunkCount: r.line_count ?? null,
      parsedChunkCount: r.symbol_count ?? null,
      archivedAt: meta?.ax ?? null,
      sealedBundleCid: r.source_cid ?? null,
      b2BackedOnly: true,
      r2Used: false,
    };
    rows.push(row);
    pkIndex.set(String(row.eid), row);
  }

  return {
    name: MAIL_MESSAGE_INDEX_TABLE_NAME,
    rows,
    columnMap,
    columnTypes,
    tableKind: 'ontology',
    ontologyKind: 'objectType',
    pkColumn: 'eid',
    pkIndex,
    palantirDeclaredCols: new Set(MAIL_MESSAGE_INDEX_SQL_COLUMNS),
  };
}

function buildHozonIndexSqlTable(
  sourceRows: readonly Record<string, unknown>[],
  fetchedCols: ReadonlySet<string>,
): SqlTable {
  const columnMap = new Map<string, string>();
  const columnTypes = new Map<string, SqlArrowType>();
  for (const col of HOZON_ATTACHMENT_INDEX_SQL_COLUMNS) {
    columnMap.set(col.toLowerCase(), col);
    columnTypes.set(col, HOZON_SQL_COLUMN_TYPES[col]);
  }
  const hasRelPath = fetchedCols.has('rel_path');
  const rows: Record<string, unknown>[] = [];
  const pkIndex = new Map<string, Record<string, unknown>>();

  for (const r of sourceRows) {
    const meta = hasRelPath && typeof r.rel_path === 'string' ? decodeHozonRelPathMeta(r.rel_path) : null;
    const row: Record<string, unknown> = {
      eid: r.eid,
      attachmentId: r.name ?? null,
      source: meta?.src ?? null,
      account: r.domain ?? null,
      mimeType: meta?.mt ?? null,
      sizeBytes: r.byte_size ?? null,
      sealedRef: meta?.sr ?? null,
      sourceMessageDigest: r.parent_key ?? meta?.smd ?? null,
      ciphertextCid: r.external_id ?? meta?.cid ?? null,
      ciphertextDigest: meta?.cd ?? null,
      envelopeId: meta?.eid ?? null,
      chunkCount: r.line_count ?? null,
      hasSealedChunks: meta ? meta.hsc : null,
      modifiedAt: meta ? meta.ma : null,
      archivedAt: meta?.ax ?? null,
      sealedArtifactCid: r.source_cid ?? null,
      fullTextBytesHeld: 0n,
      b2BackedOnly: true,
      r2Used: false,
    };
    rows.push(row);
    pkIndex.set(String(row.eid), row);
  }

  return {
    name: HOZON_ATTACHMENT_INDEX_TABLE_NAME,
    rows,
    columnMap,
    columnTypes,
    tableKind: 'ontology',
    ontologyKind: 'objectType',
    pkColumn: 'eid',
    pkIndex,
    palantirDeclaredCols: new Set(HOZON_ATTACHMENT_INDEX_SQL_COLUMNS),
  };
}

export async function openB2MailPrivateSnapshot(
  locator: { readonly packCid: string; readonly packBytes?: number },
  options: B2DecryptAdapterOptions,
): Promise<B2MailPrivateSnapshotHandle> {
  if (!options.signedUrlFn && options.b2?.endpoint) {
    validateB2TargetEndpoint(options.b2.endpoint);
  }
  const b2Handle = await openB2PrivateSnapshot(locator, options);
  if (b2Handle.manifestCid !== locator.packCid) {
    fail('mail-pack-cid-mismatch', `expected ${locator.packCid}, got ${b2Handle.manifestCid}`);
  }

  const pointLookup = async (eid: bigint): Promise<MailMessageIndexRow | null> => {
    const hit = await b2Handle.reader.pointLookup(eid);
    if (!hit) return null;
    if (hit.entity.entityClass !== MAIL_MESSAGE_INDEX_ENTITY_CLASS) {
      fail('mail-corrupt-index-row', `unexpected entityClass '${hit.entity.entityClass}' for eid=${eid.toString()}`);
    }
    const meta = decodeRelPathMeta(hit.entity.relPath);
    return {
      eid: hit.entity.eid,
      messageId: hit.entity.name,
      inboxId: hit.entity.domain,
      receivedAt: meta.rx,
      byteSize: hit.entity.byteSize,
      ciphertextCid: meta.cid,
      envelopeSchema: meta.es,
      custody: meta.cu,
      spf: meta.spf,
      dkim: meta.dkim,
      dmarc: meta.dmarc,
      rawChunkCount: hit.entity.lineCount,
      parsedChunkCount: hit.entity.symbolCount,
      archivedAt: meta.ax,
      sealedBundleCid: hit.entity.sourceCid.cid,
      b2BackedOnly: true,
      r2Used: false,
    };
  };

  const pointLookupHozon = async (eid: bigint): Promise<HozonAttachmentIndexRow | null> => {
    const hit = await b2Handle.reader.pointLookup(eid);
    if (!hit) return null;
    if (hit.entity.entityClass !== HOZON_ATTACHMENT_INDEX_ENTITY_CLASS) {
      fail('hozon-corrupt-index-row', `unexpected entityClass '${hit.entity.entityClass}' for eid=${eid.toString()}`);
    }
    const meta = decodeHozonRelPathMeta(hit.entity.relPath);
    return {
      eid: hit.entity.eid,
      attachmentId: hit.entity.name,
      source: meta.src,
      account: hit.entity.domain,
      mimeType: meta.mt,
      sizeBytes: hit.entity.byteSize,
      sealedRef: meta.sr,
      sourceMessageDigest: meta.smd,
      ciphertextCid: meta.cid,
      ciphertextDigest: meta.cd,
      envelopeId: meta.eid,
      chunkCount: hit.entity.lineCount,
      hasSealedChunks: meta.hsc,
      modifiedAt: meta.ma,
      archivedAt: meta.ax,
      sealedArtifactCid: hit.entity.sourceCid.cid,
      fullTextBytesHeld: 0n,
      b2BackedOnly: true,
      r2Used: false,
    };
  };

  const readHozonArtifact = async (eidOrCid: bigint | string): Promise<SealedHozonArtifactPayload | null> => {
    let artifactCid: string;
    if (typeof eidOrCid === 'bigint') {
      const row = await pointLookupHozon(eidOrCid);
      if (!row) return null;
      artifactCid = row.sealedArtifactCid;
    } else {
      const parsed = parseCid(eidOrCid);
      if (!parsed || parsed.version !== 1) fail('hozon-invalid-artifact-cid', eidOrCid);
      artifactCid = eidOrCid;
    }

    const artifactBytes = await b2Handle.blockStore.get(artifactCid);
    if (!artifactBytes) return null;
    const raw = decodeCanonicalDagCbor<Record<string, unknown>>(artifactBytes);
    if (!raw || raw.schema !== HOZON_SEALED_ARTIFACT_SCHEMA) {
      fail('hozon-corrupt-artifact', `unexpected artifact schema '${String(raw?.schema)}'`);
    }
    const attachmentId = String(raw.attachmentId ?? '');
    const account = assertSafeLocatorSegment(raw.account, 'hozon.account');
    if (!isAllowedHozonSource(raw.source)) fail('hozon-corrupt-artifact', 'source invalid');
    const mimeType = String(raw.mimeType ?? '');
    if (!HOZON_MIME_TYPE_RE.test(mimeType)) fail('hozon-corrupt-artifact', 'mimeType invalid');
    const sealedRef = String(raw.sealedRef ?? '');
    if (!HOZON_SEALED_REF_RE.test(sealedRef)) fail('hozon-corrupt-artifact', 'sealedRef invalid');
    const sourceMessageDigest = String(raw.sourceMessageDigest ?? '');
    if (!SHA256_HEX_RE.test(sourceMessageDigest)) fail('hozon-corrupt-artifact', 'sourceMessageDigest invalid');
    const ciphertextCid = raw.ciphertextCid === null ? null : String(raw.ciphertextCid ?? '');
    const ciphertextDigest = raw.ciphertextDigest === null ? null : String(raw.ciphertextDigest ?? '');
    const envelopeId = raw.envelopeId === null ? null : String(raw.envelopeId ?? '');
    const modifiedAt = raw.modifiedAt === null ? null : assertValidIsoUtc(raw.modifiedAt, 'hozon-corrupt-artifact', 'modifiedAt');
    const archivedAt = assertValidIsoUtc(raw.archivedAt, 'hozon-corrupt-artifact', 'archivedAt');

    const chunkCids = raw.chunkCids;
    if (!Array.isArray(chunkCids)) fail('hozon-corrupt-artifact', 'chunkCids must be an array');
    const sealedChunks: Uint8Array[] = [];
    for (let i = 0; i < chunkCids.length; i++) {
      const cid = String(chunkCids[i]);
      const chunk = await b2Handle.blockStore.get(cid);
      if (!chunk) fail('hozon-missing-artifact-chunk', cid);
      sealedChunks.push(chunk);
    }

    let envelope: SealedMailPartEnvelope | null = null;
    if (raw.envelopeJson !== null && raw.envelopeJson !== undefined) {
      if (!envelopeId) fail('hozon-corrupt-artifact', 'envelopeJson present without envelopeId');
      envelope = validateHozonPartEnvelopeInput(String(raw.envelopeJson), envelopeId, resolveBounds());
      if (sealedChunks.length !== envelope['envelope/chunks']) {
        fail('hozon-corrupt-artifact', 'artifact chunkCids count mismatch');
      }
    } else if (sealedChunks.length > 0) {
      fail('hozon-corrupt-artifact', 'sealedChunks present without envelopeJson');
    }

    if (sealedChunks.length > 0) {
      const concat = concatUint8(sealedChunks);
      if (ciphertextCid && rawCid(concat) !== ciphertextCid) {
        fail('hozon-ciphertext-cid-mismatch', 'artifact ciphertext CID mismatch');
      }
      if (ciphertextDigest && sha256Hex(concat) !== ciphertextDigest) {
        fail('hozon-ciphertext-digest-mismatch', 'artifact ciphertext SHA-256 mismatch');
      }
    }

    return {
      artifactCid,
      attachmentId,
      source: raw.source,
      account,
      mimeType,
      sizeBytes: raw.sizeBytes as bigint,
      sealedRef,
      sourceMessageDigest,
      ciphertextCid,
      ciphertextDigest,
      envelopeId,
      modifiedAt,
      archivedAt,
      envelope,
      sealedChunks,
    };
  };

  const readSealedBundle = async (eidOrCid: bigint | string): Promise<SealedMailBundlePayload | null> => {
    let bundleCid: string;
    if (typeof eidOrCid === 'bigint') {
      const row = await pointLookup(eidOrCid);
      if (!row) return null;
      bundleCid = row.sealedBundleCid;
    } else {
      const parsed = parseCid(eidOrCid);
      if (!parsed || parsed.version !== 1) fail('mail-invalid-bundle-cid', eidOrCid);
      bundleCid = eidOrCid;
    }

    const bundleBytes = await b2Handle.blockStore.get(bundleCid);
    if (!bundleBytes) return null;
    const raw = decodeCanonicalDagCbor<Record<string, unknown>>(bundleBytes);
    if (!raw || raw.schema !== MAIL_SEALED_BUNDLE_SCHEMA) {
      fail('mail-corrupt-bundle', `unexpected bundle schema '${String(raw?.schema)}'`);
    }
    const inboxId = assertSafeLocatorSegment(raw.inboxId, 'inboxId');
    const messageId = assertSafeLocatorSegment(raw.messageId, 'messageId');
    const envelope = validateSealedMailEnvelope(String(raw.envelopeJson ?? ''), inboxId, messageId);
    const rawChunkCids = raw.rawChunkCids;
    const parsedChunkCids = raw.parsedChunkCids;
    if (!Array.isArray(rawChunkCids) || rawChunkCids.length !== envelope.raw['envelope/chunks']) {
      fail('mail-corrupt-bundle', 'bundle rawChunkCids mismatch');
    }
    if (!Array.isArray(parsedChunkCids) || parsedChunkCids.length !== (envelope.parsed ? envelope.parsed['envelope/chunks'] : 0)) {
      fail('mail-corrupt-bundle', 'bundle parsedChunkCids mismatch');
    }

    const rawChunks: Uint8Array[] = [];
    for (let i = 0; i < rawChunkCids.length; i++) {
      const cid = String(rawChunkCids[i]);
      const chunk = await b2Handle.blockStore.get(cid);
      if (!chunk) fail('mail-missing-bundle-chunk', cid);
      rawChunks.push(chunk);
    }
    const parsedChunks: Uint8Array[] = [];
    for (let i = 0; i < parsedChunkCids.length; i++) {
      const cid = String(parsedChunkCids[i]);
      const chunk = await b2Handle.blockStore.get(cid);
      if (!chunk) fail('mail-missing-bundle-chunk', cid);
      parsedChunks.push(chunk);
    }

    const expectedCid = String(raw.ciphertextCid ?? '');
    const actualCid = rawCid(concatUint8(rawChunks));
    if (actualCid !== expectedCid) {
      fail('mail-ciphertext-cid-mismatch', `bundle raw ciphertext CID ${actualCid} != ${expectedCid}`);
    }
    const expectedDigest = String(raw.ciphertextDigest ?? '');
    if (sha256Hex(concatUint8(rawChunks)) !== expectedDigest) {
      fail('mail-ciphertext-digest-mismatch', 'bundle raw ciphertext SHA-256 mismatch');
    }

    return {
      bundleCid,
      messageId,
      inboxId,
      receivedAt: assertValidIsoUtc(raw.receivedAt, 'mail-corrupt-bundle', 'receivedAt'),
      archivedAt: assertValidIsoUtc(raw.archivedAt, 'mail-corrupt-bundle', 'archivedAt'),
      byteSize: raw.byteSize as bigint,
      ciphertextCid: expectedCid,
      ciphertextDigest: expectedDigest,
      envelopeSchema: envelope.schema,
      custody: isAllowedCustody(raw.custody) ? raw.custody : fail('mail-corrupt-bundle', 'custody invalid'),
      spf: raw.spf === null ? null : (isAllowedAuthResult(raw.spf) ? raw.spf : fail('mail-corrupt-bundle', 'spf invalid')),
      dkim: raw.dkim === null ? null : (isAllowedAuthResult(raw.dkim) ? raw.dkim : fail('mail-corrupt-bundle', 'dkim invalid')),
      dmarc: raw.dmarc === null ? null : (isAllowedAuthResult(raw.dmarc) ? raw.dmarc : fail('mail-corrupt-bundle', 'dmarc invalid')),
      envelope,
      rawChunks,
      parsedChunks,
    };
  };

  const runSql = async (sql: string, opts: MailSnapshotSqlOptions = {}): Promise<MailSnapshotSqlResult> => {
    const underlyingCols = resolveUnderlyingColumnsForSql(sql, opts.columns);
    const sqlHandle = await openPrivateSnapshotV2SqlTables(
      b2Handle.rangeReader,
      options.pageKeyBytes32,
      {
        columns: underlyingCols,
        ...(opts.eidRange !== undefined ? { eidRange: opts.eidRange } : {}),
        ...(opts.byteSizeRange !== undefined ? { byteSizeRange: opts.byteSizeRange } : {}),
        includeCsrLinkTables: false,
        ...(opts.maxScanRows !== undefined ? { maxScanRows: opts.maxScanRows } : {}),
      },
    );
    if (sqlHandle.basisCid !== b2Handle.manifestCid) {
      fail('mail-pack-cid-mismatch', `expected ${b2Handle.manifestCid}, got ${sqlHandle.basisCid}`);
    }

    const fetchedColSet = new Set(underlyingCols);
    const sourceTable = sqlHandle.tables.get(MAIL_MESSAGE_INDEX_TABLE_NAME);
    const mailTable = buildMailIndexSqlTable(sourceTable?.rows ?? [], fetchedColSet);
    const hozonSourceTable = sqlHandle.tables.get(HOZON_ATTACHMENT_INDEX_TABLE_NAME);
    const hozonTable = buildHozonIndexSqlTable(hozonSourceTable?.rows ?? [], fetchedColSet);
    const tables = new Map<string, SqlTable>([
      [MAIL_MESSAGE_INDEX_TABLE_NAME, mailTable],
      [HOZON_ATTACHMENT_INDEX_TABLE_NAME, hozonTable],
    ]);
    const parameters = opts.parameters ?? opts.params;
    const resultRowLimit = opts.resultRowLimit ?? opts.limit;

    const sqlResult = executeSql(
      { basisCid: sqlHandle.basisCid, rootCid: sqlHandle.rootCid, tables, branches: [] },
      sql,
      {
        basisCid: sqlHandle.basisCid,
        ...(parameters !== undefined ? { parameters } : {}),
        ...(resultRowLimit !== undefined ? { resultRowLimit } : {}),
        ...(opts.hardLimits !== undefined ? { hardLimits: opts.hardLimits } : {}),
      },
    ) as { columns: string[]; rows: Record<string, unknown>[]; rowCount: number };

    return {
      columns: sqlResult.columns,
      rows: sqlResult.rows,
      rowCount: sqlResult.rowCount,
      manifestCid: sqlHandle.basisCid,
      b2BackedOnly: true,
      r2Used: false,
      sqlStats: sqlHandle.readStats(),
      privateStats: sqlHandle.privateReadStats(),
    };
  };

  return {
    manifestCid: b2Handle.manifestCid,
    b2Handle,
    pointLookup,
    pointLookupHozon,
    readSealedBundle,
    readHozonArtifact,
    executeSql: runSql,
    stats: () => b2Handle.reader.readStats(),
    resetStats: () => b2Handle.reader.resetReadStats(),
  };
}
