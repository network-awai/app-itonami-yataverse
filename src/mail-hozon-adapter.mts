// Mail & Hozon encrypted snapshot-v2 adapter (AWAI-4778 Phase 2 / 4A).
//
// Responsibilities:
//   - Strict ADR-0093 credential handle parsing & resolution (file:// 0600,
//     kagitaba://, env://, fd://) with zero secret logging or argv exposure.
//   - Read-only credential readiness matrix (Kagitaba metadata, local 0600
//     config files, optional live B2 SigV4 HEAD probe, optional Wrangler R2
//     bucket info probe).
//   - Strict ciphertext-only adapters for:
//       * `app-itonami-google-workspace-ingest#6` `otegami/bundles.json`
//         (`itonami.otegami.envelope-bundle.v1`, `kotoba/envelope/v1`,
//         `mail-relay.store.v1`, `awai-email-inbound.v1`)
//       * `itonami.hozon.attachment-manifest.v1` + sealed chunks
//       * Read-only R2 `itonami-mail-relay` (`GET` ListObjectsV2/GetObject
//         via S3 SigV4 token, or explicit-locator Wrangler `r2 object get`)
//   - Two-phase `VALIDATE_ONLY` (`planMailHozonSync`) and digest-bound
//     `VALIDATE_AND_EXECUTE` (`executeMailHozonSync`) writing exclusively
//     ciphertext-only `b2-snapshot-v2` CARv2 packs (`b2BackedOnly=true`,
//     `r2Used=false`, `fullTextBytesHeld=0`, `commercialOk=false`).
//
// Erasable TypeScript only (Node 22/24/26 native strip-types).

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rawCid } from './cid.mts';
import { regionFromEndpoint, sha256Hex, signV4 } from './sigv4.mts';
import { loadSnapshotPageKey, snapshotKeyStatus } from './snapshot-keys.mts';
import { type B2DirectOpts } from './torrent-peer-sync.mts';
import { CarV2Reader } from './snapshot-v2/index.mts';
import {
  ALLOWED_CUSTODY_VALUES,
  ALLOWED_ENVELOPE_SCHEMAS,
  HOZON_ATTACHMENT_INDEX_TABLE_NAME,
  HOZON_MANIFEST_SCHEMA,
  MAIL_MESSAGE_INDEX_TABLE_NAME,
  MAIL_SNAPSHOT_BRIDGE_SCHEMA,
  PRIVATE_PACK_KEY_PREFIX,
  createDirectB2PrivatePackWriter,
  createMailRelayR2SourceReader,
  createMemoryB2PrivatePackStore,
  ingestSealedMailToPrivateSnapshotV2,
  openB2MailPrivateSnapshot,
  validateHozonAttachmentArtifact,
  validateSealedMailSourceRecord,
  type B2PrivatePackPinReceipt,
  type B2PrivatePackWriter,
  type HozonAttachmentIndexRow,
  type HozonAttachmentManifestInput,
  type HozonSealedArtifactInput,
  type MailCustody,
  type MailEnvelopeSchema,
  type MailMessageIndexRow,
  type MailValidationBounds,
  type ReadOnlyMailObjectBucket,
  type SealedMailLocator,
  type SealedMailSourceReader,
  type SealedMailSourceRecord,
  type ValidatedHozonArtifact,
  type ValidatedSealedMailRecord,
} from './mail-snapshot-bridge.mts';
import { isPrivateOrLoopbackHost } from './private-host.mts';

export const MAIL_HOZON_SYNC_PLAN_SCHEMA = 'yataverse.mail-hozon-sync-plan/v1' as const;
export const MAIL_HOZON_SYNC_RECEIPT_SCHEMA = 'yataverse.mail-hozon-sync-receipt/v1' as const;
export const OTEGAMI_BUNDLE_SCHEMA = 'itonami.otegami.envelope-bundle.v1' as const;
export const DEFAULT_R2_ACCOUNT_ID = '4da88288dc30d9ee257f319d3c33ecf0' as const;
export const DEFAULT_R2_MAIL_BUCKET = 'itonami-mail-relay' as const;
export const DEFAULT_R2_CRED_FILE = 'r2-mail-relay-ro.json' as const;
export const DEFAULT_MAIL_PAGE_KEY_FILE = 'mail-snapshot-page-key.hex' as const;
export const MAIL_PAGE_KEY_KAGITABA_TITLE = 'yataverse mail-snapshot-page-key-v1' as const;
export const PROBE_ABSENT_CID = 'bafkreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as const;

const EMPTY_SHA256 = sha256Hex(new Uint8Array(0));
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;
const SAFE_SEGMENT_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SAFE_BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const ACCOUNT_ID_RE = /^[0-9a-f]{32}$/;
const ENV_VAR_RE = /^[A-Z_][A-Z0-9_]*$/;
const HANDLE_COMPARTMENT_RE = /^[A-Za-z0-9._-]{1,64}$/;
const R2_KEY_RE = /^(?:index|mail)\/[A-Za-z0-9._/-]{1,512}$/;
const B2_S3_HOST_RE = /^s3\.[a-z0-9-]+\.backblazeb2\.com$/;
const R2_S3_HOST_RE = /^[0-9a-f]{32}\.r2\.cloudflarestorage\.com$/;
const MAX_R2_LIST_PAGES = 20;
const MAX_FULL_READBACK_BYTES = 32 * 1024 * 1024;
const MAX_RUNTIME_SECRET_MARKERS = 128;

const FORBIDDEN_SECRET_ARG_RE =
  /^--(?:secret|key|app-key|application-key|page-key|page-key-hex|private-key|priv|access-key|secret-key|token|password|bearer|auth|(?:b2|r2|api|x25519|app|application|page|private|access|secret)-?(?:key|secret|token|hex|priv|password))(=|$)/i;

const FORBIDDEN_BUNDLE_FIELDS: ReadonlySet<string> = new Set([
  'subject',
  'body',
  'text',
  'html',
  'rawplaintext',
  'raw_plaintext',
  'rawmime',
  'raw_mime',
  'mime',
  'attachments',
  'headers',
  'from',
  'to',
  'cc',
  'bcc',
  'persona',
  'plaintext',
  'plaintextdigest',
  'plaintext_digest',
  'plaintext-digest',
  'privatekey',
  'private_key',
  'private-key',
  'contentkey',
  'content_key',
  'content-key',
  'secret',
  'token',
  'password',
]);

const SECRET_OUTPUT_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i,
  /\bkb_sa_[A-Za-z0-9_-]{8,}/,
  /\bAWS4-HMAC-SHA256\b/,
  /\bSignature=[0-9a-f]{64}\b/i,
  /\bK00[0-9][A-Za-z0-9+/=_-]{24,}\b/,
  /(?:MC4CAQAwBQYDK2VwBCIEI|MC4CAQAwBQYDK2VxBCIEI)[A-Za-z0-9+/_-]{16,}/,
];

const runtimeSecretMarkers = new Set<string>();

function registerRuntimeSecretMarker(value: string | undefined, minLen = 8): void {
  if (!value || value.length < minLen) return;
  if (runtimeSecretMarkers.size >= MAX_RUNTIME_SECRET_MARKERS) {
    const first = runtimeSecretMarkers.values().next().value;
    if (first !== undefined) runtimeSecretMarkers.delete(first);
  }
  runtimeSecretMarkers.add(value);
}

export function expandSecretEncodings(marker: string): string[] {
  if (!marker || marker.length < 8) return [];
  const out = new Set<string>();
  out.add(marker);
  out.add(Buffer.from(marker, 'utf8').toString('base64'));
  out.add(Buffer.from(marker, 'utf8').toString('base64url'));
  out.add(Buffer.from(marker, 'utf8').toString('hex'));
  const enc = encodeURIComponent(marker);
  if (enc !== marker) out.add(enc);
  if (SHA256_HEX_RE.test(marker)) {
    const raw = Buffer.from(marker, 'hex');
    out.add(raw.toString('base64'));
    out.add(raw.toString('base64url'));
  }
  return [...out];
}

const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export type MailSyncTargetMode = 'memory' | 'local-car' | 'live-b2';

export class MailHozonAdapterError extends Error {
  readonly code: string;

  constructor(code: string, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'MailHozonAdapterError';
    this.code = code;
  }
}

function fail(code: string, detail?: string): never {
  throw new MailHozonAdapterError(code, detail);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array);
}

function expandHome(rawPath: string): string {
  if (rawPath === '~') return os.homedir();
  if (rawPath.startsWith('~/')) return path.join(os.homedir(), rawPath.slice(2));
  return rawPath;
}

function defaultConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.YATAVERSE_CONFIG_DIR ? expandHome(env.YATAVERSE_CONFIG_DIR) : path.join(os.homedir(), '.config', 'yataverse');
}

function defaultKagitabaBin(env: NodeJS.ProcessEnv = process.env): string {
  if (env.KAGITABA_BIN) return env.KAGITABA_BIN;
  const localBin = path.join(os.homedir(), '.local', 'bin', 'kagitaba');
  if (fs.existsSync(localBin)) return localBin;
  return 'kagitaba';
}

function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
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

function sanitizePathSegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 96);
  return cleaned.length > 0 && cleaned !== '.' && cleaned !== '..' ? cleaned : 'item';
}

function decodeBase64UrlBytes(value: unknown, label: string): Uint8Array {
  if (typeof value !== 'string' || value.length === 0 || !B64URL_RE.test(value)) {
    fail('mail-sync-invalid-b64url', `${label} must be non-empty unpadded base64url`);
  }
  const buf = Buffer.from(value, 'base64url');
  if (buf.toString('base64url') !== value) {
    fail('mail-sync-invalid-b64url', `${label} is not canonical unpadded base64url`);
  }
  return new Uint8Array(buf);
}

function validateHttpsPublicEndpoint(endpoint: string, kind: 'b2' | 'r2'): URL {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    fail(`mail-sync-invalid-${kind}-endpoint`, `invalid ${kind.toUpperCase()} endpoint`);
  }
  if (url.protocol !== 'https:') {
    fail(`mail-sync-insecure-${kind}-endpoint`, `${kind.toUpperCase()} endpoint must use https:`);
  }
  if (url.username !== '' || url.password !== '') {
    fail(`mail-sync-credentials-in-url`, `${kind.toUpperCase()} endpoint must not embed credentials`);
  }
  const host = url.hostname.toLowerCase();
  if (host.includes('gftd')) {
    fail('mail-sync-forbidden-host', `forbidden host '${host}'`);
  }
  if (isPrivateOrLoopbackHost(host)) {
    fail('mail-sync-private-host', `private/loopback/metadata host '${host}' refused`);
  }
  if (kind === 'b2' && (host.includes('r2.cloudflarestorage.com') || host.includes('.r2.'))) {
    fail('mail-target-r2-forbidden', 'R2 endpoint cannot be used as B2 target');
  }
  if (kind === 'b2' && !B2_S3_HOST_RE.test(host)) {
    fail('mail-sync-invalid-b2-endpoint', 'B2 endpoint host must match s3.<region>.backblazeb2.com');
  }
  if (kind === 'r2' && !R2_S3_HOST_RE.test(host)) {
    fail('mail-sync-invalid-r2-endpoint', 'R2 endpoint host must match <accountId>.r2.cloudflarestorage.com');
  }
  return url;
}

function scanObjectForForbiddenKeys(value: unknown, forbidden: ReadonlySet<string>, errorCode: string, depth = 0): void {
  if (depth > 8) fail(errorCode, 'object nesting limit exceeded');
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanObjectForForbiddenKeys(value[i], forbidden, errorCode, depth + 1);
    }
    return;
  }
  if (!isPlainObject(value)) return;
  for (const key of Object.keys(value)) {
    const lower = key.toLowerCase();
    if (FORBIDDEN_PROTO_KEYS.has(key) || FORBIDDEN_PROTO_KEYS.has(lower)) {
      fail(errorCode, `forbidden key '${key}'`);
    }
    if (forbidden.has(lower)) {
      fail(errorCode, `forbidden field '${key}'`);
    }
    scanObjectForForbiddenKeys(value[key], forbidden, errorCode, depth + 1);
  }
}

// ── 1. ADR-0093 Argv Guard, Credential Handles & Output Leak Guard ───────────

export type ParsedCredentialHandle =
  | { readonly kind: 'file'; readonly handle: string; readonly filePath: string }
  | { readonly kind: 'kagitaba'; readonly handle: string; readonly compartment: string; readonly title: string; readonly field: string }
  | { readonly kind: 'env'; readonly handle: string; readonly envVar: string }
  | { readonly kind: 'fd'; readonly handle: string; readonly fd: number };

export function assertNoSecretArgv(argv: readonly string[]): void {
  for (const arg of argv) {
    if (FORBIDDEN_SECRET_ARG_RE.test(arg)) {
      fail('mail-sync-secret-argv-refused', `refusing raw secret flag on CLI argv: ${arg.split('=')[0]}`);
    }
  }
}

export function validateCredentialHandle(handle: string): ParsedCredentialHandle {
  if (typeof handle !== 'string' || handle.trim() === '' || /[\u0000-\u001f\u007f]/.test(handle)) {
    fail('mail-sync-invalid-credential-handle', 'handle must be a non-empty printable string');
  }
  const trimmed = handle.trim();
  if (trimmed.startsWith('file://')) {
    const rawPath = trimmed.slice('file://'.length);
    if (!rawPath) fail('mail-sync-invalid-credential-handle', 'file:// handle missing path');
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawPath);
    } catch {
      fail('mail-sync-invalid-credential-handle', 'file:// handle contains invalid percent-encoding');
    }
    if (decoded.split(/[\\/]/).includes('..')) {
      fail('mail-sync-invalid-credential-handle', 'file:// handle must not contain traversal segments');
    }
    const expanded = expandHome(decoded);
    if (!path.isAbsolute(expanded)) {
      fail('mail-sync-invalid-credential-handle', 'file:// handle must be absolute or ~/ path');
    }
    return { kind: 'file', handle: trimmed, filePath: expanded };
  }
  if (trimmed.startsWith('kagitaba://')) {
    const rest = trimmed.slice('kagitaba://'.length);
    const hashIdx = rest.lastIndexOf('#');
    const slashIdx = rest.indexOf('/');
    if (slashIdx <= 0 || hashIdx <= slashIdx + 1 || hashIdx === rest.length - 1) {
      fail('mail-sync-invalid-credential-handle', 'kagitaba:// handle must match kagitaba://<compartment>/<title>#<field>');
    }
    let compartment: string;
    let title: string;
    let field: string;
    try {
      compartment = decodeURIComponent(rest.slice(0, slashIdx));
      title = decodeURIComponent(rest.slice(slashIdx + 1, hashIdx));
      field = decodeURIComponent(rest.slice(hashIdx + 1));
    } catch {
      fail('mail-sync-invalid-credential-handle', 'kagitaba:// handle contains invalid percent-encoding');
    }
    if (!HANDLE_COMPARTMENT_RE.test(compartment) || !title.trim() || !field.trim()) {
      fail('mail-sync-invalid-credential-handle', 'kagitaba:// handle has invalid compartment, title, or field');
    }
    if (title.startsWith('-') || field.startsWith('-')) {
      fail('mail-sync-invalid-credential-handle', 'kagitaba:// title and field must not start with -');
    }
    return { kind: 'kagitaba', handle: trimmed, compartment, title, field };
  }
  if (trimmed.startsWith('env://')) {
    const envVar = trimmed.slice('env://'.length);
    if (!ENV_VAR_RE.test(envVar)) {
      fail('mail-sync-invalid-credential-handle', 'env:// handle must name an uppercase env var');
    }
    return { kind: 'env', handle: trimmed, envVar };
  }
  if (trimmed.startsWith('fd://')) {
    const fdRaw = trimmed.slice('fd://'.length);
    if (!/^[0-9]+$/.test(fdRaw)) {
      fail('mail-sync-invalid-credential-handle', 'fd:// handle must name a non-negative integer descriptor');
    }
    return { kind: 'fd', handle: trimmed, fd: Number.parseInt(fdRaw, 10) };
  }
  fail('mail-sync-invalid-credential-handle', 'handle must start with file://, kagitaba://, env://, or fd://');
}

function readMode0600Text(filePath: string): string {
  const noFollow = fs.constants.O_NOFOLLOW ?? 0;
  let fd: number;
  try {
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | noFollow);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') fail('mail-sync-credential-file-missing', path.basename(filePath));
    if (code === 'ELOOP') fail('mail-sync-credential-file-invalid', `${path.basename(filePath)} must not be a symlink`);
    fail('mail-sync-credential-file-invalid', path.basename(filePath));
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) fail('mail-sync-credential-file-invalid', `${path.basename(filePath)} must be a regular file`);
    if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) {
      fail('mail-sync-credential-file-permissions', `${path.basename(filePath)} must be mode 0600`);
    }
    return fs.readFileSync(fd, 'utf8').trim();
  } finally {
    fs.closeSync(fd);
  }
}

function readHandleMaterial(
  handle: string,
  opts: { readonly env?: NodeJS.ProcessEnv; readonly kagitabaBin?: string } = {},
): string {
  const parsed = validateCredentialHandle(handle);
  if (parsed.kind === 'file') {
    const raw = readMode0600Text(parsed.filePath);
    if (!raw) fail('mail-sync-credential-empty', parsed.handle);
    return raw;
  }
  if (parsed.kind === 'env') {
    const envMap = opts.env ?? process.env;
    const raw = (envMap[parsed.envVar] ?? '').trim();
    if (!raw) fail('mail-sync-credential-missing', parsed.handle);
    return raw;
  }
  if (parsed.kind === 'fd') {
    let raw = '';
    try {
      raw = fs.readFileSync(parsed.fd, 'utf8').trim();
    } catch {
      fail('mail-sync-credential-read-failed', parsed.handle);
    }
    if (!raw) fail('mail-sync-credential-empty', parsed.handle);
    return raw;
  }
  const bin = opts.kagitabaBin ?? defaultKagitabaBin(opts.env);
  let buf: Buffer;
  try {
    buf = execFileSync(bin, ['reveal', '--title', parsed.title, '--field', parsed.field], {
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 256 * 1024,
    }) as Buffer;
  } catch {
    fail('mail-sync-kagitaba-reveal-failed', parsed.handle);
  }
  const raw = buf.toString('utf8').trim();
  buf.fill(0);
  if (!raw) fail('mail-sync-credential-empty', parsed.handle);
  return raw;
}

export function resolveB2CredentialHandle(
  handle?: string,
  opts: { readonly env?: NodeJS.ProcessEnv; readonly kagitabaBin?: string } = {},
): Required<Pick<B2DirectOpts, 'endpoint' | 'bucket' | 'prefix' | 'keyId' | 'secret' | 'region'>> {
  const text = handle
    ? readHandleMaterial(handle, opts)
    : readMode0600Text(path.join(defaultConfigDir(opts.env ?? process.env), 'gateway-key.json'));
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    fail('mail-sync-b2-credential-malformed', 'expected JSON B2 credential object');
  }
  if (!isPlainObject(raw)) fail('mail-sync-b2-credential-malformed', 'expected JSON object');
  const endpoint = String(raw.endpoint ?? 'https://s3.us-west-004.backblazeb2.com');
  validateHttpsPublicEndpoint(endpoint, 'b2');
  const bucket = String(raw.bucket ?? 'yataverse-blocks');
  if (!SAFE_BUCKET_RE.test(bucket)) fail('mail-sync-invalid-b2-bucket', `invalid bucket '${bucket}'`);
  const prefix = String(raw.namePrefix ?? raw.prefix ?? 'ipld/');
  if (
    prefix !== '' &&
    (prefix.startsWith('/') || prefix.includes('..') || prefix.includes('@') || prefix.includes('?') || prefix.includes('#') || /[\u0000-\u001f\u007f]/.test(prefix))
  ) {
    fail('mail-sync-invalid-b2-prefix', 'unsafe B2 prefix');
  }
  const keyId = String(raw.applicationKeyId ?? raw.keyId ?? '');
  const secret = String(raw.applicationKey ?? raw.secret ?? '');
  const region = typeof raw.region === 'string' && raw.region ? raw.region : (regionFromEndpoint(endpoint) ?? '');
  if (!keyId || !secret || !region) {
    fail('mail-sync-b2-credentials-incomplete', 'B2 keyId, secret, and region are required');
  }
  registerRuntimeSecretMarker(secret, 8);
  registerRuntimeSecretMarker(keyId, 12);
  return { endpoint, bucket, prefix, keyId, secret, region };
}

export function resolvePageKeyHandle(
  handle?: string,
  opts: { readonly env?: NodeJS.ProcessEnv; readonly kagitabaBin?: string } = {},
): Uint8Array {
  if (!handle) {
    const env = opts.env ?? process.env;
    const cfgDir = defaultConfigDir(env);
    const mailKeyPath = path.join(cfgDir, DEFAULT_MAIL_PAGE_KEY_FILE);
    let mailKeyPresentOnDisk = false;
    try {
      fs.lstatSync(mailKeyPath);
      mailKeyPresentOnDisk = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        fail('mail-sync-credential-file-invalid', DEFAULT_MAIL_PAGE_KEY_FILE);
      }
    }
    if (!mailKeyPresentOnDisk) {
      const key = loadSnapshotPageKey(env);
      registerRuntimeSecretMarker(Buffer.from(key).toString('hex'), 8);
      return key;
    }
    const raw = readMode0600Text(mailKeyPath);
    if (!SHA256_HEX_RE.test(raw)) {
      fail('mail-sync-page-key-malformed', 'snapshot page key must be 64 lowercase hex chars');
    }
    const mailKeyBytes = new Uint8Array(Buffer.from(raw, 'hex'));
    const leakKeyPath = path.join(cfgDir, 'snapshot-page-key.hex');
    try {
      const leakRaw = readMode0600Text(leakKeyPath);
      if (SHA256_HEX_RE.test(leakRaw)) {
        const leakBytes = Buffer.from(leakRaw, 'hex');
        const collision = sha256Hex(mailKeyBytes) === sha256Hex(leakBytes);
        leakBytes.fill(0);
        if (collision) {
          mailKeyBytes.fill(0);
          fail('mail-sync-page-key-collision', `${DEFAULT_MAIL_PAGE_KEY_FILE} must not reuse AWAI-4533 snapshot-page-key.hex`);
        }
      }
    } catch (err) {
      if (err instanceof MailHozonAdapterError && err.code === 'mail-sync-page-key-collision') {
        throw err;
      }
    }
    registerRuntimeSecretMarker(raw, 8);
    return mailKeyBytes;
  }
  const raw = readHandleMaterial(handle, opts);
  if (!SHA256_HEX_RE.test(raw)) {
    fail('mail-sync-page-key-malformed', 'snapshot page key must be 64 lowercase hex chars');
  }
  registerRuntimeSecretMarker(raw, 8);
  return new Uint8Array(Buffer.from(raw, 'hex'));
}

export interface R2ReadOnlyCredentials {
  readonly endpoint: string;
  readonly accountId: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

export function resolveR2CredentialHandle(
  handle?: string,
  opts: { readonly env?: NodeJS.ProcessEnv; readonly kagitabaBin?: string; readonly bucket?: string; readonly accountId?: string } = {},
): R2ReadOnlyCredentials {
  const env = opts.env ?? process.env;
  const text = handle
    ? readHandleMaterial(handle, opts)
    : readMode0600Text(path.join(defaultConfigDir(env), DEFAULT_R2_CRED_FILE));
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    fail('mail-sync-r2-credential-malformed', 'expected JSON R2 credential object');
  }
  if (!isPlainObject(raw)) fail('mail-sync-r2-credential-malformed', 'expected JSON object');
  const accountId = String(raw.accountId ?? opts.accountId ?? DEFAULT_R2_ACCOUNT_ID);
  const endpoint = String(raw.endpoint ?? `https://${accountId}.r2.cloudflarestorage.com`);
  validateHttpsPublicEndpoint(endpoint, 'r2');
  const bucket = String(raw.bucket ?? opts.bucket ?? DEFAULT_R2_MAIL_BUCKET);
  if (!SAFE_BUCKET_RE.test(bucket)) fail('mail-sync-invalid-r2-bucket', `invalid bucket '${bucket}'`);
  const accessKeyId = String(raw.accessKeyId ?? raw.keyId ?? '');
  const secretAccessKey = String(raw.secretAccessKey ?? raw.secret ?? '');
  if (!accessKeyId || !secretAccessKey) {
    fail('mail-sync-r2-credentials-incomplete', 'R2 accessKeyId and secretAccessKey are required');
  }
  registerRuntimeSecretMarker(secretAccessKey, 8);
  registerRuntimeSecretMarker(accessKeyId, 12);
  return { endpoint, accountId, bucket, accessKeyId, secretAccessKey };
}

export function assertNoSecretLeakage(value: unknown, forbiddenMarkers?: readonly string[]): void {
  const serialized = JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  if (serialized === undefined) return;
  for (const pat of SECRET_OUTPUT_PATTERNS) {
    if (pat.test(serialized)) {
      fail('mail-sync-secret-leak-refused', `output matched forbidden secret pattern ${pat.source}`);
    }
  }
  if (forbiddenMarkers) {
    for (const marker of forbiddenMarkers) {
      if (!marker) continue;
      if (serialized.includes(marker)) {
        fail('mail-sync-secret-leak-refused', 'output contained a caller-supplied forbidden marker');
      }
      for (const variant of expandSecretEncodings(marker)) {
        if (serialized.includes(variant)) {
          fail('mail-sync-secret-leak-refused', 'output contained an encoded forbidden marker');
        }
      }
    }
  }
  for (const marker of runtimeSecretMarkers) {
    for (const variant of expandSecretEncodings(marker)) {
      if (serialized.includes(variant)) {
        fail('mail-sync-secret-leak-refused', 'output contained a runtime credential value');
      }
    }
  }
}

// ── 2. Read-Only Credential Readiness Matrix ─────────────────────────────────

export interface ConfigFileReadiness {
  readonly fileName: string;
  readonly exists: boolean;
  readonly isRegularFile: boolean;
  readonly mode0600: boolean;
  readonly keyIdSuffix: string | null;
  readonly endpoint: string | null;
  readonly bucket: string | null;
  readonly prefix: string | null;
  readonly fingerprint: string | null;
}

export interface B2LiveProbeResult {
  readonly label: string;
  readonly keyIdSuffix: string;
  readonly endpoint: string;
  readonly bucket: string;
  readonly prefix: string;
  readonly headMissingStatus: number | null;
  readonly authAndPrefixVerified: boolean;
  readonly error: string | null;
}

export interface WranglerR2ProbeResult {
  readonly available: boolean;
  readonly accountId: string;
  readonly bucket: string;
  readonly location: string | null;
  readonly objectCount: number | null;
  readonly bucketSize: string | null;
  readonly listSubcommandSupported: false;
  readonly leastPrivilegeReadOnly: false;
  readonly error: string | null;
}

export interface CredentialReadinessMatrix {
  readonly ok: true;
  readonly schema: 'yataverse.mail-b2-credential-readiness/v1';
  readonly evaluatedAt: string;
  readonly kagitaba: {
    readonly available: boolean;
    readonly initialized: boolean;
    readonly unlockedVerified: boolean;
    readonly itemCount: number;
    readonly titlesPresent: Readonly<Record<string, boolean>>;
    readonly error: string | null;
  };
  readonly snapshotKeys: ReturnType<typeof snapshotKeyStatus>;
  readonly configFiles: readonly ConfigFileReadiness[];
  readonly r2EnvHandlePresent: {
    readonly accessKeyIdEnvPresent: boolean;
    readonly secretAccessKeyEnvPresent: boolean;
  };
  readonly b2LiveProbes: readonly B2LiveProbeResult[];
  readonly r2WranglerProbe: WranglerR2ProbeResult | null;
  readonly readiness: {
    readonly b2WriteGatewayReady: boolean;
    readonly b2ReadVerifierReady: boolean;
    readonly snapshotPageKeyReady: boolean;
    readonly recipientX25519PresentInKagitaba: boolean;
    readonly r2WranglerExplicitGetReady: boolean;
    readonly r2S3ReadOnlyPrefixListReady: boolean;
  };
  readonly keySeparation: {
    readonly status: 'separated' | 'key-collision' | 'shared' | 'missing';
    readonly mailDedicatedPageKeyPresent: boolean;
    readonly mailDedicatedPageKeyFingerprint: string | null;
    readonly distinctFromLeakSnapshotPageKey: boolean;
    readonly sharedWithLeakSnapshotPageKey: boolean;
    readonly kagitabaVaulted: boolean;
    readonly note: string;
  };
  readonly missingForAutomatedR2PrefixListing: {
    readonly required: boolean;
    readonly requiresOwner: boolean;
    readonly expectedConfigFile: string;
    readonly expectedScopes: readonly string[];
    readonly expectedBucket: string;
    readonly expectedEndpoint: string;
    readonly note: string;
  };
}

const EXPECTED_KAGITABA_TITLES = [
  'yataverse B2 gateway key',
  'yataverse B2 archive verifier key',
  'yataverse B2 archive lock key',
  'yataverse B2 usage read-only key',
  'yataverse snapshot page key',
  MAIL_PAGE_KEY_KAGITABA_TITLE,
  'awai-email-inbound inbound@email.awai.network x25519 private',
  'awai-email-inbound j@email.awai.network x25519 private',
] as const;

function inspectConfigFileMetadata(dir: string, fileName: string): ConfigFileReadiness {
  const fullPath = path.join(dir, fileName);
  if (!fs.existsSync(fullPath)) {
    return {
      fileName,
      exists: false,
      isRegularFile: false,
      mode0600: false,
      keyIdSuffix: null,
      endpoint: null,
      bucket: null,
      prefix: null,
      fingerprint: null,
    };
  }
  const st = fs.lstatSync(fullPath);
  const isRegularFile = st.isFile();
  const mode0600 = process.platform === 'win32' ? isRegularFile : isRegularFile && (st.mode & 0o077) === 0;
  let keyIdSuffix: string | null = null;
  let endpoint: string | null = null;
  let bucket: string | null = null;
  let prefix: string | null = null;
  let fingerprint: string | null = null;

  if (mode0600) {
    try {
      const text = fs.readFileSync(fullPath, 'utf8').trim();
      if (fileName.endsWith('.json')) {
        const obj = JSON.parse(text) as Record<string, unknown>;
        const kid = typeof obj.applicationKeyId === 'string'
          ? obj.applicationKeyId
          : (typeof obj.accessKeyId === 'string' ? obj.accessKeyId : '');
        if (kid.length >= 6) keyIdSuffix = kid.slice(-6);
        if (typeof obj.endpoint === 'string') endpoint = obj.endpoint;
        if (typeof obj.bucket === 'string') bucket = obj.bucket;
        if (typeof obj.namePrefix === 'string') prefix = obj.namePrefix;
        else if (typeof obj.prefix === 'string') prefix = obj.prefix;
      } else if (fileName.endsWith('.hex') && SHA256_HEX_RE.test(text)) {
        fingerprint = `sha256:${sha256Hex(Buffer.from(text, 'hex')).slice(0, 16)}`;
      }
    } catch {
      // Metadata probe never exposes raw file contents or parse traces.
    }
  }

  return { fileName, exists: true, isRegularFile, mode0600, keyIdSuffix, endpoint, bucket, prefix, fingerprint };
}

async function probeOneB2KeyReadOnly(
  label: string,
  filePath: string,
  fetchFn: typeof fetch,
): Promise<B2LiveProbeResult> {
  const baseFail = (error: string): B2LiveProbeResult => ({
    label,
    keyIdSuffix: '',
    endpoint: '',
    bucket: '',
    prefix: '',
    headMissingStatus: null,
    authAndPrefixVerified: false,
    error,
  });
  if (!fs.existsSync(filePath)) return baseFail('file-missing');
  let opts: Required<Pick<B2DirectOpts, 'endpoint' | 'bucket' | 'prefix' | 'keyId' | 'secret' | 'region'>>;
  try {
    opts = resolveB2CredentialHandle(`file://${filePath}`);
  } catch (err) {
    return baseFail(err instanceof MailHozonAdapterError ? err.code : 'credential-invalid');
  }
  const url = `${opts.endpoint.replace(/\/$/, '')}/${opts.bucket}/${opts.prefix}${PRIVATE_PACK_KEY_PREFIX}${PROBE_ABSENT_CID}`;
  try {
    const headers = signV4({
      method: 'HEAD',
      url,
      headers: {},
      payloadHash: EMPTY_SHA256,
      keyId: opts.keyId,
      secret: opts.secret,
      region: opts.region,
    }) as Record<string, string>;
    const res = await fetchFn(url, {
      method: 'HEAD',
      headers,
      signal: AbortSignal.timeout(15_000),
      redirect: 'manual',
    });
    return {
      label,
      keyIdSuffix: opts.keyId.slice(-6),
      endpoint: opts.endpoint,
      bucket: opts.bucket,
      prefix: opts.prefix,
      headMissingStatus: res.status,
      authAndPrefixVerified: res.status === 404,
      error: null,
    };
  } catch (err) {
    return {
      label,
      keyIdSuffix: opts.keyId.slice(-6),
      endpoint: opts.endpoint,
      bucket: opts.bucket,
      prefix: opts.prefix,
      headMissingStatus: null,
      authAndPrefixVerified: false,
      error: err instanceof Error ? err.name : 'probe-failed',
    };
  }
}

export interface ProbeReadinessOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly configDir?: string;
  readonly kagitabaBin?: string;
  readonly probeB2Live?: boolean;
  readonly probeR2Wrangler?: boolean;
  readonly r2AccountId?: string;
  readonly r2Bucket?: string;
  readonly fetchFn?: typeof fetch;
  readonly execFn?: typeof execFileSync;
  readonly evaluatedAt?: string;
}

export async function probeCredentialReadiness(
  opts: ProbeReadinessOptions = {},
): Promise<CredentialReadinessMatrix> {
  const env = opts.env ?? process.env;
  const cfgDir = opts.configDir ? expandHome(opts.configDir) : defaultConfigDir(env);
  const kagitabaBin = opts.kagitabaBin ?? defaultKagitabaBin(env);
  const exec = opts.execFn ?? execFileSync;
  const fetchFn = opts.fetchFn ?? fetch;

  let kagitabaState: CredentialReadinessMatrix['kagitaba'] = {
    available: false,
    initialized: false,
    unlockedVerified: false,
    itemCount: 0,
    titlesPresent: Object.fromEntries(EXPECTED_KAGITABA_TITLES.map((t) => [t, false])),
    error: null,
  };
  try {
    const out = exec(kagitabaBin, ['status'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10_000,
    }) as string;
    const parsed = JSON.parse(out) as {
      initialized?: unknown;
      unlocked_verified?: unknown;
      items?: unknown;
      titles?: unknown;
    };
    const titles = Array.isArray(parsed.titles) ? new Set(parsed.titles.map((x) => String(x))) : new Set<string>();
    kagitabaState = {
      available: true,
      initialized: parsed.initialized === true,
      unlockedVerified: parsed.unlocked_verified === true,
      itemCount: typeof parsed.items === 'number' ? parsed.items : titles.size,
      titlesPresent: Object.fromEntries(EXPECTED_KAGITABA_TITLES.map((t) => [t, titles.has(t)])),
      error: null,
    };
  } catch {
    kagitabaState = { ...kagitabaState, error: 'kagitaba-status-unavailable' };
  }

  const fileNames = [
    'gateway-key.json',
    'archive-verifier-key.json',
    'archive-lock-key.json',
    'usage-ro-key.json',
    'snapshot-page-key.hex',
    DEFAULT_MAIL_PAGE_KEY_FILE,
    DEFAULT_R2_CRED_FILE,
  ];
  const configFiles = fileNames.map((f) => inspectConfigFileMetadata(cfgDir, f));
  const byName = new Map(configFiles.map((c) => [c.fileName, c]));

  const snapStatus = snapshotKeyStatus({ ...env, YATAVERSE_CONFIG_DIR: cfgDir });
  const b2LiveProbes: B2LiveProbeResult[] = [];
  if (opts.probeB2Live) {
    b2LiveProbes.push(await probeOneB2KeyReadOnly('yataverse-gateway', path.join(cfgDir, 'gateway-key.json'), fetchFn));
    b2LiveProbes.push(await probeOneB2KeyReadOnly('yataverse-retention-verifier-ro', path.join(cfgDir, 'archive-verifier-key.json'), fetchFn));
    b2LiveProbes.push(await probeOneB2KeyReadOnly('yataverse-usage-ro', path.join(cfgDir, 'usage-ro-key.json'), fetchFn));
    b2LiveProbes.push(await probeOneB2KeyReadOnly('yataverse-retention-lock', path.join(cfgDir, 'archive-lock-key.json'), fetchFn));
  }

  const r2AccountId = opts.r2AccountId ?? DEFAULT_R2_ACCOUNT_ID;
  const r2Bucket = opts.r2Bucket ?? DEFAULT_R2_MAIL_BUCKET;
  let r2WranglerProbe: WranglerR2ProbeResult | null = null;
  if (opts.probeR2Wrangler) {
    try {
      const wranglerEnv = { ...env, CLOUDFLARE_ACCOUNT_ID: r2AccountId, WRANGLER_HIDE_BANNER: 'true' };
      let out: string;
      try {
        out = exec('npx', ['--no-install', 'wrangler', 'r2', 'bucket', 'info', r2Bucket], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 60_000,
          env: wranglerEnv,
        }) as string;
      } catch (err) {
        if (opts.execFn) throw err;
        out = exec('wrangler', ['r2', 'bucket', 'info', r2Bucket], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 60_000,
          env: wranglerEnv,
        }) as string;
      }
      const locMatch = /^location:\s*(.+)$/im.exec(out);
      const countMatch = /^object_count:\s*(\d+)$/im.exec(out);
      const sizeMatch = /^bucket_size:\s*(.+)$/im.exec(out);
      r2WranglerProbe = {
        available: true,
        accountId: r2AccountId,
        bucket: r2Bucket,
        location: locMatch ? locMatch[1].trim() : null,
        objectCount: countMatch ? Number.parseInt(countMatch[1], 10) : null,
        bucketSize: sizeMatch ? sizeMatch[1].trim() : null,
        listSubcommandSupported: false,
        leastPrivilegeReadOnly: false,
        error: null,
      };
    } catch {
      r2WranglerProbe = {
        available: false,
        accountId: r2AccountId,
        bucket: r2Bucket,
        location: null,
        objectCount: null,
        bucketSize: null,
        listSubcommandSupported: false,
        leastPrivilegeReadOnly: false,
        error: 'wrangler-r2-info-unavailable',
      };
    }
  }

  const gwProbe = b2LiveProbes.find((p) => p.label === 'yataverse-gateway');
  const verifierProbe = b2LiveProbes.find((p) => p.label === 'yataverse-retention-verifier-ro');
  const gwFile = byName.get('gateway-key.json');
  const verifierFile = byName.get('archive-verifier-key.json');
  const r2File = byName.get(DEFAULT_R2_CRED_FILE);
  const accessKeyIdEnvPresent = Boolean(env.R2_MAIL_RELAY_RO_ACCESS_KEY_ID || env.YATAVERSE_R2_RO_ACCESS_KEY_ID);
  const secretAccessKeyEnvPresent = Boolean(env.R2_MAIL_RELAY_RO_SECRET_ACCESS_KEY || env.YATAVERSE_R2_RO_SECRET_ACCESS_KEY);
  const r2S3ReadOnlyPrefixListReady = Boolean(
    (r2File?.exists && r2File.mode0600) || (accessKeyIdEnvPresent && secretAccessKeyEnvPresent),
  );

  const mailKeyMeta = byName.get(DEFAULT_MAIL_PAGE_KEY_FILE)!;
  const mailDedicatedPageKeyPresent = Boolean(
    mailKeyMeta.exists && mailKeyMeta.mode0600 && mailKeyMeta.fingerprint !== null,
  );
  const mailDedicatedPageKeyFingerprint = mailKeyMeta.fingerprint;
  const distinctFromLeakSnapshotPageKey = mailDedicatedPageKeyPresent && (
    !snapStatus.snapshotPageKeyPresent || mailKeyMeta.fingerprint !== snapStatus.snapshotPageKeyFingerprint
  );
  const kagitabaVaulted = Boolean(kagitabaState.titlesPresent[MAIL_PAGE_KEY_KAGITABA_TITLE]);
  const keySepStatus: CredentialReadinessMatrix['keySeparation']['status'] =
    mailDedicatedPageKeyPresent && distinctFromLeakSnapshotPageKey
      ? 'separated'
      : mailDedicatedPageKeyPresent && !distinctFromLeakSnapshotPageKey
        ? 'key-collision'
        : snapStatus.snapshotPageKeyPresent
          ? 'shared'
          : 'missing';
  const sharedWithLeakSnapshotPageKey = keySepStatus === 'shared' || keySepStatus === 'key-collision';
  const keySeparation: CredentialReadinessMatrix['keySeparation'] = {
    status: keySepStatus,
    mailDedicatedPageKeyPresent,
    mailDedicatedPageKeyFingerprint,
    distinctFromLeakSnapshotPageKey,
    sharedWithLeakSnapshotPageKey,
    kagitabaVaulted,
    note: keySepStatus === 'separated'
      ? `Dedicated ${DEFAULT_MAIL_PAGE_KEY_FILE} (mode 0600) present and distinct from AWAI-4533 snapshot-page-key.hex.`
      : keySepStatus === 'key-collision'
        ? `REFUSED: ${DEFAULT_MAIL_PAGE_KEY_FILE} matches AWAI-4533 snapshot-page-key.hex fingerprint; regenerate a distinct 32-byte key.`
        : keySepStatus === 'shared'
          ? `Using shared snapshot-page-key.hex (also used by AWAI-4533 Collection-1 packs); provision a dedicated ${DEFAULT_MAIL_PAGE_KEY_FILE} for domain key separation.`
          : `No snapshot page key present; provision a dedicated ${DEFAULT_MAIL_PAGE_KEY_FILE} (mode 0600).`,
  };

  const matrix: CredentialReadinessMatrix = {
    ok: true,
    schema: 'yataverse.mail-b2-credential-readiness/v1',
    evaluatedAt: opts.evaluatedAt ?? new Date().toISOString(),
    kagitaba: kagitabaState,
    snapshotKeys: snapStatus,
    configFiles,
    r2EnvHandlePresent: { accessKeyIdEnvPresent, secretAccessKeyEnvPresent },
    b2LiveProbes,
    r2WranglerProbe,
    readiness: {
      b2WriteGatewayReady: gwProbe
        ? gwProbe.authAndPrefixVerified
        : Boolean(gwFile?.exists && gwFile.mode0600 && kagitabaState.titlesPresent['yataverse B2 gateway key']),
      b2ReadVerifierReady: verifierProbe
        ? verifierProbe.authAndPrefixVerified
        : Boolean(verifierFile?.exists && verifierFile.mode0600 && kagitabaState.titlesPresent['yataverse B2 archive verifier key']),
      snapshotPageKeyReady: Boolean((mailDedicatedPageKeyPresent && distinctFromLeakSnapshotPageKey) || snapStatus.snapshotPageKeyPresent),
      recipientX25519PresentInKagitaba: Boolean(
        kagitabaState.titlesPresent['awai-email-inbound inbound@email.awai.network x25519 private'] &&
        kagitabaState.titlesPresent['awai-email-inbound j@email.awai.network x25519 private'],
      ),
      r2WranglerExplicitGetReady: Boolean(r2WranglerProbe?.available),
      r2S3ReadOnlyPrefixListReady,
    },
    keySeparation,
    missingForAutomatedR2PrefixListing: {
      required: !r2S3ReadOnlyPrefixListReady,
      requiresOwner: !r2S3ReadOnlyPrefixListReady,
      expectedConfigFile: path.join(cfgDir, DEFAULT_R2_CRED_FILE),
      expectedScopes: ['Object Read (bucket-scoped only, zero write/delete/admin)'],
      expectedBucket: r2Bucket,
      expectedEndpoint: `https://${r2AccountId}.r2.cloudflarestorage.com`,
      note: r2S3ReadOnlyPrefixListReady
        ? 'Bucket-scoped read-only R2 S3 credential file or env handle present.'
        : 'Wrangler OAuth supports bucket info and explicit-key GET only (no list subcommand, broad write scopes). Issue a bucket-scoped R2 Object Read API token for automated prefix sync.',
    },
  };
  assertNoSecretLeakage(matrix);
  return matrix;
}

// ── 3. Otegami Bundle & Hozon Manifest Adapters ──────────────────────────────

export interface ParsedOtegamiBundleSet {
  readonly records: readonly SealedMailSourceRecord[];
  readonly validated: readonly ValidatedSealedMailRecord[];
  readonly source: SealedMailSourceReader;
}

function normalizeOtegamiBundleObject(raw: unknown, bounds?: MailValidationBounds): {
  record: SealedMailSourceRecord;
  validated: ValidatedSealedMailRecord;
} {
  if (!isPlainObject(raw)) fail('mail-sync-invalid-bundle', 'bundle entry must be a JSON object');
  scanObjectForForbiddenKeys(raw, FORBIDDEN_BUNDLE_FIELDS, 'mail-sync-plaintext-field-in-bundle');

  const isOtegami = raw.schema === OTEGAMI_BUNDLE_SCHEMA;
  const isMailRelayStore = raw.schema === 'mail-relay.store.v1' || raw.schema === 'kotoba/envelope/v1';
  if (!isOtegami && !isMailRelayStore) {
    fail('mail-sync-unsupported-bundle-schema', `unsupported bundle schema '${String(raw.schema)}'`);
  }

  if (raw.cidCovers !== undefined && raw.cidCovers !== 'ciphertext') {
    fail('mail-cid-covers-must-be-ciphertext', `cidCovers must be 'ciphertext', got '${String(raw.cidCovers)}'`);
  }
  if (raw.storeSchema !== undefined && raw.storeSchema !== 'mail-relay.store.v1') {
    fail('mail-unsupported-store-schema', `unsupported storeSchema '${String(raw.storeSchema)}'`);
  }
  if (isOtegami) {
    if (raw.cidCovers !== 'ciphertext') fail('mail-cid-covers-must-be-ciphertext', 'Otegami bundle requires cidCovers=ciphertext');
    if (raw.storeSchema !== 'mail-relay.store.v1') fail('mail-unsupported-store-schema', 'Otegami bundle requires storeSchema=mail-relay.store.v1');
  }

  const inboxId = String(raw.inboxId ?? '');
  const messageId = String(raw.shortId ?? raw.messageId ?? '');
  const receivedAt = String(raw.receivedAt ?? '');
  const sizeBytes = raw.sizeBytes;
  const ciphertextDigest = String(raw.ciphertextDigest ?? '');
  const cid = String(raw.cid ?? raw.ciphertextCid ?? '');
  const custody = raw.custody;

  if (!SAFE_SEGMENT_RE.test(inboxId) || inboxId.includes('..') || inboxId.includes('@')) {
    fail('mail-invalid-locator', 'bundle inboxId invalid');
  }
  if (!SAFE_SEGMENT_RE.test(messageId) || messageId.includes('..') || messageId.includes('@')) {
    fail('mail-invalid-locator', 'bundle shortId/messageId invalid');
  }
  if (typeof custody !== 'string' || !(ALLOWED_CUSTODY_VALUES as readonly string[]).includes(custody)) {
    fail('mail-invalid-custody', `bundle custody invalid: '${String(custody)}'`);
  }
  if (typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
    fail('mail-invalid-byte-size', 'bundle sizeBytes must be a non-negative safe integer');
  }

  const clearIndex = raw.clearIndex;
  let spf: string | null = null;
  let dkim: string | null = null;
  let dmarc: string | null = null;
  if (clearIndex !== undefined) {
    if (!isPlainObject(clearIndex)) fail('mail-invalid-index', 'bundle clearIndex must be an object');
    if (clearIndex.sealed !== true) fail('mail-unsealed-index-refused', 'bundle clearIndex.sealed must be true');
    if (String(clearIndex.id ?? '') !== messageId) fail('mail-locator-mismatch', 'clearIndex.id != bundle shortId');
    if (String(clearIndex.inbox ?? '') !== inboxId) fail('mail-locator-mismatch', 'clearIndex.inbox != bundle inboxId');
    if (String(clearIndex.receivedAt ?? '') !== receivedAt) fail('mail-invalid-timestamp', 'clearIndex.receivedAt mismatch');
    if (clearIndex.size !== sizeBytes) fail('mail-invalid-byte-size', 'clearIndex.size != bundle sizeBytes');
    if (String(clearIndex.ciphertextDigest ?? '') !== ciphertextDigest) {
      fail('mail-ciphertext-ref-inconsistent', 'clearIndex.ciphertextDigest mismatch');
    }
    if (String(clearIndex.cid ?? '') !== cid) {
      fail('mail-ciphertext-ref-inconsistent', 'clearIndex.cid mismatch');
    }
    if (clearIndex.custody !== custody) fail('mail-custody-mismatch', 'clearIndex.custody mismatch');
    spf = typeof clearIndex.spf === 'string' ? clearIndex.spf : null;
    dkim = typeof clearIndex.dkim === 'string' ? clearIndex.dkim : null;
    dmarc = typeof clearIndex.dmarc === 'string' ? clearIndex.dmarc : null;
  } else if (isOtegami) {
    fail('mail-invalid-index', 'Otegami bundle requires clearIndex');
  }

  if (!isPlainObject(raw.envelope)) fail('mail-missing-envelope', 'bundle envelope must be an object');
  if (raw.envelope.schema !== undefined && !(ALLOWED_ENVELOPE_SCHEMAS as readonly string[]).includes(String(raw.envelope.schema))) {
    fail('mail-unsupported-envelope-schema', `unsupported envelope schema '${String(raw.envelope.schema)}'`);
  }

  const rawChunksRaw = raw.rawChunksBase64url;
  if (!Array.isArray(rawChunksRaw) || rawChunksRaw.length === 0) {
    fail('mail-invalid-chunk', 'bundle rawChunksBase64url must be a non-empty array');
  }
  const rawChunks = rawChunksRaw.map((c, idx) => decodeBase64UrlBytes(c, `rawChunksBase64url[${idx}]`));

  const parsedChunksRaw = raw.parsedChunksBase64url;
  const parsedChunks = Array.isArray(parsedChunksRaw)
    ? parsedChunksRaw.map((c, idx) => decodeBase64UrlBytes(c, `parsedChunksBase64url[${idx}]`))
    : [];

  // Intentionally drop senderDomain, account, and sourceMessageId from the clear index.
  const sanitizedIndex: Record<string, unknown> = {
    id: messageId,
    inbox: inboxId,
    receivedAt,
    size: sizeBytes,
    ciphertextDigest,
    cid,
    custody: custody as MailCustody,
    sealed: true,
    ...(spf !== null ? { spf } : {}),
    ...(dkim !== null ? { dkim } : {}),
    ...(dmarc !== null ? { dmarc } : {}),
  };

  const record: SealedMailSourceRecord = {
    inboxId,
    messageId,
    index: sanitizedIndex,
    envelope: raw.envelope as Record<string, unknown>,
    rawChunks,
    ...(parsedChunks.length > 0 ? { parsedChunks } : {}),
  };
  const validated = validateSealedMailSourceRecord(record, bounds);
  return { record, validated };
}

export function parseOtegamiBundlesJson(raw: unknown, bounds?: MailValidationBounds): ParsedOtegamiBundleSet {
  let items: unknown[];
  if (Array.isArray(raw)) {
    items = raw;
  } else if (isPlainObject(raw) && Array.isArray(raw.bundles)) {
    items = raw.bundles;
  } else if (isPlainObject(raw) && typeof raw.schema === 'string') {
    items = [raw];
  } else {
    fail('mail-sync-invalid-bundle-file', 'expected JSON array of bundles or { bundles: [...] }');
  }

  const records: SealedMailSourceRecord[] = [];
  const validated: ValidatedSealedMailRecord[] = [];
  const byKey = new Map<string, SealedMailSourceRecord>();

  for (const item of items) {
    const res = normalizeOtegamiBundleObject(item, bounds);
    const key = `${res.record.inboxId}/${res.record.messageId}`;
    if (!byKey.has(key)) {
      byKey.set(key, res.record);
      records.push(res.record);
      validated.push(res.validated);
    }
  }

  const source: SealedMailSourceReader = {
    async listMessages(opts?: { readonly inboxId?: string; readonly limit?: number }): Promise<readonly SealedMailLocator[]> {
      let locators = records
        .filter((r) => (opts?.inboxId === undefined ? true : r.inboxId === opts.inboxId))
        .map((r) => ({ inboxId: r.inboxId, messageId: r.messageId }));
      locators.sort((a, b) => (a.inboxId !== b.inboxId ? (a.inboxId < b.inboxId ? -1 : 1) : (a.messageId < b.messageId ? -1 : a.messageId > b.messageId ? 1 : 0)));
      if (opts?.limit !== undefined && opts.limit >= 0) locators = locators.slice(0, opts.limit);
      return locators;
    },
    async readMessage(locator: SealedMailLocator): Promise<SealedMailSourceRecord | null> {
      return byKey.get(`${locator.inboxId}/${locator.messageId}`) ?? null;
    },
  };

  return { records, validated, source };
}

export function loadHozonArtifactsFromFiles(
  manifestsPath: string,
  sealedDir?: string,
  bounds?: MailValidationBounds,
): { readonly inputs: readonly HozonSealedArtifactInput[]; readonly validated: readonly ValidatedHozonArtifact[] } {
  const parsed = JSON.parse(fs.readFileSync(manifestsPath, 'utf8')) as unknown;
  let items: unknown[];
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (isPlainObject(parsed) && Array.isArray(parsed.manifests)) {
    items = parsed.manifests;
  } else if (isPlainObject(parsed) && Array.isArray(parsed.artifacts)) {
    items = parsed.artifacts;
  } else {
    fail('hozon-invalid-manifest-file', 'expected JSON array or { manifests: [...] } / { artifacts: [...] }');
  }

  const resolvedSealedDir = sealedDir ? path.resolve(sealedDir) : undefined;
  const inputs: HozonSealedArtifactInput[] = [];
  const validated: ValidatedHozonArtifact[] = [];

  for (const item of items) {
    if (!isPlainObject(item)) fail('hozon-invalid-manifest', 'Hozon entry must be a JSON object');
    let input: HozonSealedArtifactInput;
    if (isPlainObject(item.manifest)) {
      const inlineChunks = Array.isArray(item.sealedChunksBase64url)
        ? item.sealedChunksBase64url.map((c, idx) => decodeBase64UrlBytes(c, `sealedChunksBase64url[${idx}]`))
        : undefined;
      input = {
        manifest: item.manifest as unknown as HozonAttachmentManifestInput,
        ...(item.envelope !== undefined ? { envelope: item.envelope as string | Record<string, unknown> } : {}),
        ...(inlineChunks ? { sealedChunks: inlineChunks } : {}),
      };
    } else {
      input = { manifest: item as unknown as HozonAttachmentManifestInput };
    }

    if (
      resolvedSealedDir &&
      input.envelope === undefined &&
      input.sealedChunks === undefined &&
      input.manifest.schema === HOZON_MANIFEST_SCHEMA &&
      typeof input.manifest.account === 'string' &&
      typeof input.manifest.attachmentId === 'string'
    ) {
      const safeAccount = sanitizePathSegment(input.manifest.account);
      const safeId = sanitizePathSegment(input.manifest.attachmentId);
      const artDir = path.resolve(resolvedSealedDir, safeAccount, safeId);
      if (artDir.startsWith(resolvedSealedDir + path.sep)) {
        const envPath = path.join(artDir, 'envelope.json');
        if (fs.existsSync(envPath) && fs.lstatSync(envPath).isFile()) {
          const envText = fs.readFileSync(envPath, 'utf8');
          const envObj = JSON.parse(envText) as Record<string, unknown>;
          const count = typeof envObj['envelope/chunks'] === 'number' ? envObj['envelope/chunks'] : 0;
          const chunks: Uint8Array[] = [];
          for (let i = 0; i < count; i++) {
            const chunkPath = path.join(artDir, 'chunks', `${i}.bin`);
            if (!fs.existsSync(chunkPath) || !fs.lstatSync(chunkPath).isFile()) {
              fail('hozon-missing-sealed-chunk', `${safeAccount}/${safeId}/chunks/${i}.bin`);
            }
            chunks.push(new Uint8Array(fs.readFileSync(chunkPath)));
          }
          input = { manifest: input.manifest, envelope: envText, sealedChunks: chunks };
        }
      }
    }

    const v = validateHozonAttachmentArtifact(input, bounds);
    inputs.push(input);
    validated.push(v);
  }

  return { inputs, validated };
}

export function loadIngestDir(
  ingestDir: string,
  bounds?: MailValidationBounds,
): {
  readonly otegami: ParsedOtegamiBundleSet | null;
  readonly hozonInputs: readonly HozonSealedArtifactInput[];
  readonly hozonValidated: readonly ValidatedHozonArtifact[];
} {
  const dir = path.resolve(ingestDir);
  const bundlesPath = path.join(dir, 'otegami', 'bundles.json');
  const manifestsPath = path.join(dir, 'hozon', 'manifests.json');
  const sealedDir = path.join(dir, 'hozon', 'sealed');
  const otegami = fs.existsSync(bundlesPath)
    ? parseOtegamiBundlesJson(JSON.parse(fs.readFileSync(bundlesPath, 'utf8')), bounds)
    : null;
  const hozon = fs.existsSync(manifestsPath)
    ? loadHozonArtifactsFromFiles(manifestsPath, fs.existsSync(sealedDir) ? sealedDir : undefined, bounds)
    : { inputs: [], validated: [] };
  return { otegami, hozonInputs: hozon.inputs, hozonValidated: hozon.validated };
}

// ── 4. Strictly Read-Only R2 mail-relay Readers ──────────────────────────────

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function encodeS3Path(key: string): string {
  return key.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

export function createReadOnlyR2S3Bucket(opts: {
  readonly endpoint: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly fetchFn?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxPages?: number;
}): ReadOnlyMailObjectBucket {
  const urlObj = validateHttpsPublicEndpoint(opts.endpoint, 'r2');
  if (!SAFE_BUCKET_RE.test(opts.bucket)) fail('mail-sync-invalid-r2-bucket', `invalid bucket '${opts.bucket}'`);
  if (!opts.accessKeyId || !opts.secretAccessKey) {
    fail('mail-sync-r2-credentials-incomplete', 'R2 accessKeyId and secretAccessKey are required');
  }
  const base = urlObj.origin;
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const maxPages = opts.maxPages ?? MAX_R2_LIST_PAGES;

  return {
    async listKeys(prefix: string): Promise<readonly string[]> {
      if (prefix.includes('..') || prefix.startsWith('/')) {
        fail('mail-sync-invalid-r2-prefix', `unsafe prefix '${prefix}'`);
      }
      const keys: string[] = [];
      let token: string | null = null;
      for (let page = 0; page < maxPages; page++) {
        const u = new URL(`${base}/${opts.bucket}`);
        u.searchParams.set('list-type', '2');
        u.searchParams.set('max-keys', '1000');
        u.searchParams.set('prefix', prefix);
        if (token) u.searchParams.set('continuation-token', token);
        const url = u.toString();
        const headers = signV4({
          method: 'GET',
          url,
          headers: {},
          payloadHash: EMPTY_SHA256,
          keyId: opts.accessKeyId,
          secret: opts.secretAccessKey,
          region: 'auto',
          service: 's3',
        }) as Record<string, string>;
        const res = await fetchFn(url, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(timeoutMs),
          redirect: 'manual',
        });
        if (!res.ok) fail('mail-sync-r2-list-failed', `HTTP ${res.status}`);
        const xml = await res.text();
        for (const match of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) {
          keys.push(decodeXmlEntities(match[1]));
        }
        const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
        if (!truncated) return keys;
        const nextMatch = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml);
        if (!nextMatch) fail('mail-sync-r2-list-truncated', 'IsTruncated=true without NextContinuationToken');
        token = decodeXmlEntities(nextMatch[1]);
      }
      fail('mail-sync-r2-list-limit', `exceeded maxPages=${maxPages}`);
    },

    async getBytes(key: string): Promise<Uint8Array | null> {
      if (!R2_KEY_RE.test(key) || key.includes('..') || key.includes('@')) {
        fail('mail-sync-invalid-r2-key', `refusing unsafe R2 key '${key}'`);
      }
      const url = `${base}/${opts.bucket}/${encodeS3Path(key)}`;
      const headers = signV4({
        method: 'GET',
        url,
        headers: {},
        payloadHash: EMPTY_SHA256,
        keyId: opts.accessKeyId,
        secret: opts.secretAccessKey,
        region: 'auto',
        service: 's3',
      }) as Record<string, string>;
      const res = await fetchFn(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'manual',
      });
      if (res.status === 404) return null;
      if (!res.ok) fail('mail-sync-r2-get-failed', `HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

export function createWranglerReadOnlyR2Bucket(opts: {
  readonly bucket?: string;
  readonly accountId?: string;
  readonly locators: readonly SealedMailLocator[];
  readonly env?: NodeJS.ProcessEnv;
  readonly execFn?: typeof execFileSync;
}): ReadOnlyMailObjectBucket {
  const bucket = opts.bucket ?? DEFAULT_R2_MAIL_BUCKET;
  const accountId = opts.accountId ?? DEFAULT_R2_ACCOUNT_ID;
  if (!SAFE_BUCKET_RE.test(bucket)) fail('mail-sync-invalid-r2-bucket', `invalid bucket '${bucket}'`);
  if (!ACCOUNT_ID_RE.test(accountId)) fail('mail-sync-invalid-r2-account', 'accountId must be 32 lowercase hex chars');
  const exec = opts.execFn ?? execFileSync;
  const env = opts.env ?? process.env;

  return {
    async listKeys(prefix: string): Promise<readonly string[]> {
      if (opts.locators.length === 0) {
        fail('r2-wrangler-list-unsupported', 'Wrangler R2 CLI has no list subcommand; supply explicit --r2-locator or R2 S3 read-only credentials');
      }
      const out: string[] = [];
      for (const loc of opts.locators) {
        if (!SAFE_SEGMENT_RE.test(loc.inboxId) || !SAFE_SEGMENT_RE.test(loc.messageId) || loc.inboxId.includes('@') || loc.messageId.includes('@')) {
          fail('mail-invalid-locator', 'invalid explicit R2 locator');
        }
        const key = `index/${loc.inboxId}/${loc.messageId}`;
        if (key.startsWith(prefix)) out.push(key);
      }
      return out.sort();
    },

    async getBytes(key: string): Promise<Uint8Array | null> {
      if (!R2_KEY_RE.test(key) || key.includes('..') || key.includes('@')) {
        fail('mail-sync-invalid-r2-key', `refusing unsafe R2 key '${key}'`);
      }
      try {
        const buf = exec(
          'npx',
          ['--no-install', 'wrangler', 'r2', 'object', 'get', `${bucket}/${key}`, '--remote', '--pipe'],
          {
            stdio: ['ignore', 'pipe', 'pipe'],
            maxBuffer: 64 * 1024 * 1024,
            env: { ...env, CLOUDFLARE_ACCOUNT_ID: accountId },
          },
        ) as Buffer;
        return new Uint8Array(buf);
      } catch (err) {
        const stderr = err && typeof err === 'object' && 'stderr' in err ? String((err as { stderr?: unknown }).stderr ?? '') : '';
        if (/specified key does not exist|NoSuchKey|404/i.test(stderr)) return null;
        fail('mail-sync-wrangler-r2-get-failed', `wrangler r2 object get failed for ${key}`);
      }
    },
  };
}

// ── 5. Two-Phase Plan (VALIDATE_ONLY) & Execute (VALIDATE_AND_EXECUTE) ──────

export interface MailHozonSyncOptions extends MailValidationBounds {
  readonly ingestDir?: string;
  readonly otegamiBundlesPath?: string;
  readonly otegamiBundlesJson?: unknown;
  readonly hozonManifestsPath?: string;
  readonly hozonSealedDir?: string;
  readonly hozonArtifacts?: readonly HozonSealedArtifactInput[];
  readonly r2Source?: SealedMailSourceReader;
  readonly r2BucketObject?: ReadOnlyMailObjectBucket;
  readonly r2Prefix?: string;
  readonly r2InboxId?: string;
  readonly r2Limit?: number;
  readonly r2Locators?: readonly SealedMailLocator[];
  readonly r2Bucket?: string;
  readonly r2AccountId?: string;
  readonly r2CredHandle?: string;
  readonly targetMode?: MailSyncTargetMode;
  readonly outCarPath?: string;
  readonly outReceiptPath?: string;
  readonly egressPermitted?: boolean;
  readonly b2CredHandle?: string;
  readonly b2VerifierHandle?: string;
  readonly pageKeyHandle?: string;
  readonly pageKeyBytes32?: Uint8Array;
  readonly syntheticEphemeralKey?: boolean;
  readonly snapshotEpoch?: bigint;
  readonly archivedAt?: string;
  readonly payloadRetentionMode?: string;
  readonly commercialOk?: boolean;
  readonly sql?: string;
  readonly expectedValidationDigest?: string;
  readonly forbiddenPlaintextMarkers?: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
  readonly kagitabaBin?: string;
  readonly fetchFn?: typeof fetch;
}

export interface MailHozonSyncPlan {
  readonly ok: true;
  readonly schema: typeof MAIL_HOZON_SYNC_PLAN_SCHEMA;
  readonly executionMode: 'VALIDATE_ONLY';
  readonly targetMode: MailSyncTargetMode;
  readonly validationDigest: string;
  readonly payloadRetentionMode: 'ciphertext-only';
  readonly commercialOk: false;
  readonly fullTextBytesHeld: 0;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly piiExcluded: true;
  readonly noDurableObjects: true;
  readonly egressPermitted: boolean;
  readonly snapshotEpoch: string;
  readonly mailCount: number;
  readonly hozonCount: number;
  readonly hozonSealedCount: number;
  readonly hozonMetaOnlyCount: number;
  readonly mailCiphertextRefs: readonly {
    readonly inboxId: string;
    readonly messageId: string;
    readonly ciphertextCid: string;
    readonly ciphertextDigest: string;
    readonly byteSize: number;
    readonly envelopeSchema: MailEnvelopeSchema;
    readonly custody: MailCustody;
  }[];
  readonly hozonRefs: readonly {
    readonly account: string;
    readonly attachmentId: string;
    readonly source: string;
    readonly sourceMessageDigest: string;
    readonly ciphertextCid: string | null;
    readonly ciphertextDigest: string | null;
    readonly sizeBytes: number;
    readonly hasSealedChunks: boolean;
  }[];
  readonly b2TargetMetadata: {
    readonly endpoint: string | null;
    readonly bucket: string | null;
    readonly prefix: string | null;
    readonly keyIdSuffix: string | null;
  };
  readonly evaluatedAt: string;
}

export interface MailHozonSyncReceipt {
  readonly ok: true;
  readonly schema: typeof MAIL_HOZON_SYNC_RECEIPT_SCHEMA;
  readonly executionMode: 'VALIDATE_AND_EXECUTE';
  readonly bridgeSchema: typeof MAIL_SNAPSHOT_BRIDGE_SCHEMA;
  readonly targetMode: MailSyncTargetMode;
  readonly validationDigest: string;
  readonly payloadRetentionMode: 'ciphertext-only';
  readonly commercialOk: false;
  readonly fullTextBytesHeld: 0;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly piiExcluded: true;
  readonly noDurableObjects: true;
  readonly zeroPlaintextExposed: true;
  readonly packCid: string;
  readonly manifestCid: string;
  readonly archiveBytes: number;
  readonly archiveSha256: string;
  readonly readbackSha256Verified: boolean;
  readonly outCarPath: string | null;
  readonly pinReceipt: B2PrivatePackPinReceipt;
  readonly messageCount: number;
  readonly hozonCount: number;
  readonly encryptedPageCount: number;
  readonly pagesDecryptedOnOpen: number | null;
  readonly verificationSql: {
    readonly query: string;
    readonly columns: readonly string[];
    readonly rows: readonly Record<string, unknown>[];
    readonly rowCount: number;
  } | null;
  readonly hozonVerificationSql: {
    readonly query: string;
    readonly columns: readonly string[];
    readonly rows: readonly Record<string, unknown>[];
    readonly rowCount: number;
  } | null;
  readonly completedAt: string;
}

function enforceCiphertextOnlyPolicy(opts: MailHozonSyncOptions): void {
  const mode = opts.payloadRetentionMode ?? 'ciphertext-only';
  if (mode !== 'ciphertext-only' || opts.commercialOk === true) {
    fail(
      'mail-sync-private-mail-never-commercial-ok',
      'private mail and Hozon artifacts strictly require payloadRetentionMode=ciphertext-only and commercialOk=false',
    );
  }
}

async function gatherValidatedInputs(opts: MailHozonSyncOptions): Promise<{
  readonly mailRecords: readonly SealedMailSourceRecord[];
  readonly mailValidated: readonly ValidatedSealedMailRecord[];
  readonly hozonInputs: readonly HozonSealedArtifactInput[];
  readonly hozonValidated: readonly ValidatedHozonArtifact[];
}> {
  const mailRecords: SealedMailSourceRecord[] = [];
  const mailValidated: ValidatedSealedMailRecord[] = [];
  const seenMail = new Set<string>();

  const pushMail = (rec: SealedMailSourceRecord, val: ValidatedSealedMailRecord): void => {
    const key = `${rec.inboxId}/${rec.messageId}`;
    if (seenMail.has(key)) return;
    seenMail.add(key);
    mailRecords.push(rec);
    mailValidated.push(val);
  };

  const hozonInputs: HozonSealedArtifactInput[] = [];
  const hozonValidated: ValidatedHozonArtifact[] = [];
  const pushHozon = (inp: HozonSealedArtifactInput, val: ValidatedHozonArtifact): void => {
    hozonInputs.push(inp);
    hozonValidated.push(val);
  };

  if (opts.ingestDir) {
    const loaded = loadIngestDir(opts.ingestDir, opts);
    if (loaded.otegami) {
      for (let i = 0; i < loaded.otegami.records.length; i++) {
        pushMail(loaded.otegami.records[i], loaded.otegami.validated[i]);
      }
    }
    for (let i = 0; i < loaded.hozonInputs.length; i++) {
      pushHozon(loaded.hozonInputs[i], loaded.hozonValidated[i]);
    }
  }

  if (opts.otegamiBundlesPath) {
    const parsed = parseOtegamiBundlesJson(JSON.parse(fs.readFileSync(opts.otegamiBundlesPath, 'utf8')), opts);
    for (let i = 0; i < parsed.records.length; i++) pushMail(parsed.records[i], parsed.validated[i]);
  }
  if (opts.otegamiBundlesJson !== undefined) {
    const parsed = parseOtegamiBundlesJson(opts.otegamiBundlesJson, opts);
    for (let i = 0; i < parsed.records.length; i++) pushMail(parsed.records[i], parsed.validated[i]);
  }

  if (opts.hozonManifestsPath) {
    const loaded = loadHozonArtifactsFromFiles(opts.hozonManifestsPath, opts.hozonSealedDir, opts);
    for (let i = 0; i < loaded.inputs.length; i++) pushHozon(loaded.inputs[i], loaded.validated[i]);
  }
  if (opts.hozonArtifacts) {
    for (const art of opts.hozonArtifacts) {
      pushHozon(art, validateHozonAttachmentArtifact(art, opts));
    }
  }

  let r2Reader: SealedMailSourceReader | null = opts.r2Source ?? null;
  if (!r2Reader && opts.r2BucketObject) {
    r2Reader = createMailRelayR2SourceReader(opts.r2BucketObject, opts);
  }
  if (!r2Reader && (opts.r2Prefix !== undefined || opts.r2CredHandle !== undefined || (opts.r2Locators && opts.r2Locators.length > 0))) {
    if (opts.r2Locators && opts.r2Locators.length > 0 && !opts.r2CredHandle) {
      const bucket = createWranglerReadOnlyR2Bucket({
        bucket: opts.r2Bucket,
        accountId: opts.r2AccountId,
        locators: opts.r2Locators,
        env: opts.env,
      });
      r2Reader = createMailRelayR2SourceReader(bucket, opts);
    } else {
      const r2Creds = resolveR2CredentialHandle(opts.r2CredHandle, {
        env: opts.env,
        kagitabaBin: opts.kagitabaBin,
        bucket: opts.r2Bucket,
        accountId: opts.r2AccountId,
      });
      const bucket = createReadOnlyR2S3Bucket({
        endpoint: r2Creds.endpoint,
        bucket: r2Creds.bucket,
        accessKeyId: r2Creds.accessKeyId,
        secretAccessKey: r2Creds.secretAccessKey,
        fetchFn: opts.fetchFn,
      });
      r2Reader = createMailRelayR2SourceReader(bucket, opts);
    }
  }

  if (r2Reader) {
    const inboxId = opts.r2InboxId ?? (opts.r2Prefix ? opts.r2Prefix.replace(/^index\//, '').replace(/\/$/, '').split('/')[0] || undefined : undefined);
    const locs = await r2Reader.listMessages({ inboxId, limit: opts.r2Limit });
    for (const loc of locs) {
      const rec = await r2Reader.readMessage(loc);
      if (!rec) continue;
      pushMail(rec, validateSealedMailSourceRecord(rec, opts));
    }
  }

  if (mailRecords.length === 0 && hozonInputs.length === 0) {
    fail('mail-no-sealed-messages', 'no sealed mail bundles or Hozon artifacts provided');
  }

  return { mailRecords, mailValidated, hozonInputs, hozonValidated };
}

function buildMailSourceFromRecords(records: readonly SealedMailSourceRecord[]): SealedMailSourceReader | undefined {
  if (records.length === 0) return undefined;
  const byKey = new Map(records.map((r) => [`${r.inboxId}/${r.messageId}`, r]));
  return {
    async listMessages(): Promise<readonly SealedMailLocator[]> {
      return records.map((r) => ({ inboxId: r.inboxId, messageId: r.messageId }));
    },
    async readMessage(locator: SealedMailLocator): Promise<SealedMailSourceRecord | null> {
      return byKey.get(`${locator.inboxId}/${locator.messageId}`) ?? null;
    },
  };
}

function buildB2TargetMetadata(opts: MailHozonSyncOptions, targetMode: MailSyncTargetMode): MailHozonSyncPlan['b2TargetMetadata'] {
  if (targetMode !== 'live-b2' && !opts.b2CredHandle) {
    return { endpoint: null, bucket: null, prefix: null, keyIdSuffix: null };
  }
  const b2 = resolveB2CredentialHandle(opts.b2CredHandle, { env: opts.env, kagitabaBin: opts.kagitabaBin });
  return {
    endpoint: b2.endpoint,
    bucket: b2.bucket,
    prefix: b2.prefix,
    keyIdSuffix: b2.keyId.slice(-6),
  };
}

function buildPlanFromInputs(
  opts: MailHozonSyncOptions,
  gathered: Awaited<ReturnType<typeof gatherValidatedInputs>>,
): MailHozonSyncPlan {
  const targetMode: MailSyncTargetMode = opts.targetMode ?? 'memory';
  const snapshotEpoch = opts.snapshotEpoch ?? 1n;
  if (snapshotEpoch < 1n) fail('mail-invalid-epoch', 'snapshotEpoch must be >= 1n');

  const mailCiphertextRefs = [...gathered.mailValidated]
    .sort((a, b) => (a.inboxId !== b.inboxId ? (a.inboxId < b.inboxId ? -1 : 1) : (a.messageId < b.messageId ? -1 : a.messageId > b.messageId ? 1 : 0)))
    .map((m) => ({
      inboxId: m.inboxId,
      messageId: m.messageId,
      ciphertextCid: m.index.ciphertextCid,
      ciphertextDigest: m.index.ciphertextDigest,
      byteSize: m.index.byteSize,
      envelopeSchema: m.envelope.schema,
      custody: m.index.custody,
    }));

  const hozonRefs = [...gathered.hozonValidated]
    .sort((a, b) => (
      a.account !== b.account
        ? (a.account < b.account ? -1 : 1)
        : a.sourceMessageDigest !== b.sourceMessageDigest
          ? (a.sourceMessageDigest < b.sourceMessageDigest ? -1 : 1)
          : (a.attachmentId < b.attachmentId ? -1 : a.attachmentId > b.attachmentId ? 1 : 0)
    ))
    .map((h) => ({
      account: h.account,
      attachmentId: h.attachmentId,
      source: h.source,
      sourceMessageDigest: h.sourceMessageDigest,
      ciphertextCid: h.ciphertextCid,
      ciphertextDigest: h.ciphertextDigest,
      sizeBytes: h.sizeBytes,
      hasSealedChunks: h.sealedChunks.length > 0,
    }));

  const mailDigestInputs = [...gathered.mailValidated]
    .sort((a, b) => (a.inboxId !== b.inboxId ? (a.inboxId < b.inboxId ? -1 : 1) : (a.messageId < b.messageId ? -1 : a.messageId > b.messageId ? 1 : 0)))
    .map((m) => ({
      inboxId: m.inboxId,
      messageId: m.messageId,
      ciphertextCid: m.index.ciphertextCid,
      ciphertextDigest: m.index.ciphertextDigest,
      byteSize: m.index.byteSize,
      envelopeSchema: m.envelope.schema,
      custody: m.index.custody,
      envelopeDigest: sha256Hex(Buffer.from(canonicalJson(m.envelope), 'utf8')),
      parsedCiphertextDigest: m.parsedChunks.length > 0 ? sha256Hex(Buffer.concat(m.parsedChunks)) : null,
    }));

  const hozonDigestInputs = [...gathered.hozonValidated]
    .sort((a, b) => (
      a.account !== b.account
        ? (a.account < b.account ? -1 : 1)
        : a.sourceMessageDigest !== b.sourceMessageDigest
          ? (a.sourceMessageDigest < b.sourceMessageDigest ? -1 : 1)
          : (a.attachmentId < b.attachmentId ? -1 : a.attachmentId > b.attachmentId ? 1 : 0)
    ))
    .map((h) => ({
      account: h.account,
      attachmentId: h.attachmentId,
      source: h.source,
      sourceMessageDigest: h.sourceMessageDigest,
      ciphertextCid: h.ciphertextCid,
      ciphertextDigest: h.ciphertextDigest,
      sizeBytes: h.sizeBytes,
      hasSealedChunks: h.sealedChunks.length > 0,
      envelopeDigest: h.envelope ? sha256Hex(Buffer.from(canonicalJson(h.envelope), 'utf8')) : null,
    }));

  const b2TargetMetadata = buildB2TargetMetadata(opts, targetMode);
  const digestMaterial = {
    schema: MAIL_HOZON_SYNC_PLAN_SCHEMA,
    targetMode,
    snapshotEpoch: snapshotEpoch.toString(),
    payloadRetentionMode: 'ciphertext-only',
    commercialOk: false,
    fullTextBytesHeld: 0,
    b2TargetMetadata,
    mailCiphertextRefs: mailDigestInputs,
    hozonRefs: hozonDigestInputs,
  };
  const validationDigest = sha256Hex(Buffer.from(canonicalJson(digestMaterial), 'utf8'));

  const hozonSealedCount = hozonRefs.filter((h) => h.hasSealedChunks).length;
  const plan: MailHozonSyncPlan = {
    ok: true,
    schema: MAIL_HOZON_SYNC_PLAN_SCHEMA,
    executionMode: 'VALIDATE_ONLY',
    targetMode,
    validationDigest,
    payloadRetentionMode: 'ciphertext-only',
    commercialOk: false,
    fullTextBytesHeld: 0,
    b2BackedOnly: true,
    r2Used: false,
    piiExcluded: true,
    noDurableObjects: true,
    egressPermitted: opts.egressPermitted === true,
    snapshotEpoch: snapshotEpoch.toString(),
    mailCount: mailCiphertextRefs.length,
    hozonCount: hozonRefs.length,
    hozonSealedCount,
    hozonMetaOnlyCount: hozonRefs.length - hozonSealedCount,
    mailCiphertextRefs,
    hozonRefs,
    b2TargetMetadata,
    evaluatedAt: new Date().toISOString(),
  };
  assertNoSecretLeakage(plan, opts.forbiddenPlaintextMarkers);
  return plan;
}

export async function planMailHozonSync(opts: MailHozonSyncOptions): Promise<MailHozonSyncPlan> {
  enforceCiphertextOnlyPolicy(opts);
  const gathered = await gatherValidatedInputs(opts);
  return buildPlanFromInputs(opts, gathered);
}

function makeBytesRangeFetch(packCid: string, archiveBytes: Uint8Array): {
  readonly fetchFn: typeof fetch;
  readonly b2: Required<Pick<B2DirectOpts, 'endpoint' | 'bucket' | 'prefix' | 'keyId' | 'secret' | 'region'>>;
} {
  const b2 = {
    endpoint: 'https://s3.us-west-004.backblazeb2.com',
    bucket: 'yataverse-blocks',
    prefix: 'ipld/',
    keyId: 'local-car-verify-key-id',
    secret: 'local-car-verify-secret',
    region: 'us-west-004',
  };
  const expectedPath = `/${b2.bucket}/${b2.prefix}${PRIVATE_PACK_KEY_PREFIX}${packCid}`;
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (decodeURIComponent(new URL(url).pathname) !== expectedPath) {
      return new Response('not found', { status: 404 });
    }
    if (method === 'HEAD') {
      return new Response(null, { status: 200, headers: { 'content-length': String(archiveBytes.length) } });
    }
    const headers = new Headers(init?.headers as HeadersInit | undefined);
    const rangeHeader = headers.get('range');
    if (rangeHeader) {
      const m = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader.trim());
      if (m) {
        const start = Number(m[1]);
        const end = Math.min(archiveBytes.length - 1, Number(m[2]));
        const slice = archiveBytes.subarray(start, end + 1);
        return new Response(slice.slice() as BodyInit, {
          status: 206,
          headers: {
            'content-range': `bytes ${start}-${end}/${archiveBytes.length}`,
            'content-length': String(slice.length),
          },
        });
      }
    }
    return new Response(archiveBytes.slice() as BodyInit, { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchFn, b2 };
}

function serializeSqlRows(rows: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      out[k] = typeof v === 'bigint' ? v.toString() : v;
    }
    return out;
  });
}

function scanBytesForForbiddenMarkers(bytes: Uint8Array, markers: readonly string[] | undefined): void {
  if (!markers || markers.length === 0) return;
  const latin1 = new TextDecoder('latin1').decode(bytes);
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  for (const marker of markers) {
    if (!marker) continue;
    if (latin1.includes(marker) || utf8.includes(marker)) {
      fail('mail-sync-plaintext-leak-in-pack', 'sealed CARv2 bytes contained a forbidden marker');
    }
  }
}

export async function executeMailHozonSync(opts: MailHozonSyncOptions): Promise<MailHozonSyncReceipt> {
  enforceCiphertextOnlyPolicy(opts);
  const targetMode: MailSyncTargetMode = opts.targetMode ?? 'memory';
  if (!opts.expectedValidationDigest || !SHA256_HEX_RE.test(opts.expectedValidationDigest)) {
    fail('mail-sync-validation-digest-required', 'expectedValidationDigest (64 lowercase hex) is required for VALIDATE_AND_EXECUTE');
  }
  if (targetMode === 'live-b2') {
    if (opts.egressPermitted !== true) {
      fail('mail-sync-egress-disabled', 'live-b2 target mode requires explicit egressPermitted=true');
    }
    if (opts.syntheticEphemeralKey === true) {
      fail('mail-sync-ephemeral-key-forbidden-for-live-b2', 'synthetic ephemeral keys cannot be used with live-b2');
    }
  }
  if (targetMode === 'local-car' && !opts.outCarPath) {
    fail('mail-sync-out-car-required', 'local-car target mode requires outCarPath');
  }

  const gathered = await gatherValidatedInputs(opts);
  const plan = buildPlanFromInputs(opts, gathered);
  if (plan.validationDigest !== opts.expectedValidationDigest) {
    fail('mail-sync-validation-digest-mismatch', 'recomputed plan digest does not match expectedValidationDigest');
  }

  const pageKeyBytes32 = opts.pageKeyBytes32
    ? opts.pageKeyBytes32
    : opts.syntheticEphemeralKey
      ? new Uint8Array(crypto.randomBytes(32))
      : resolvePageKeyHandle(opts.pageKeyHandle, { env: opts.env, kagitabaBin: opts.kagitabaBin });
  if (pageKeyBytes32.length !== 32) {
    fail('mail-invalid-page-key', 'pageKeyBytes32 must be exactly 32 bytes');
  }
  const pageKeyHex = Buffer.from(pageKeyBytes32).toString('hex');
  const pageKeyB64Url = Buffer.from(pageKeyBytes32).toString('base64url');
  registerRuntimeSecretMarker(pageKeyHex, 8);

  const snapshotEpoch = opts.snapshotEpoch ?? 1n;
  const archivedAt = opts.archivedAt ?? new Date().toISOString();
  let capturedArchive: Uint8Array | null = null;
  let memoryStore: ReturnType<typeof createMemoryB2PrivatePackStore> | null = null;
  let b2Opts: Required<Pick<B2DirectOpts, 'endpoint' | 'bucket' | 'prefix' | 'keyId' | 'secret' | 'region'>> | null = null;
  let writer: B2PrivatePackWriter;
  const effectiveForbiddenMarkers = [
    ...(opts.forbiddenPlaintextMarkers ?? []),
    pageKeyHex,
    pageKeyB64Url,
  ];

  if (targetMode === 'live-b2') {
    b2Opts = resolveB2CredentialHandle(opts.b2CredHandle, { env: opts.env, kagitabaBin: opts.kagitabaBin });
    effectiveForbiddenMarkers.push(b2Opts.secret);
    const directWriter = createDirectB2PrivatePackWriter({ ...b2Opts, fetchFn: opts.fetchFn });
    writer = {
      backend: 'b2',
      b2BackedOnly: true,
      r2Used: false,
      async putPrivatePack(packCid: string, archiveBytes: Uint8Array, digestHex: string): Promise<B2PrivatePackPinReceipt> {
        scanBytesForForbiddenMarkers(archiveBytes, effectiveForbiddenMarkers);
        return directWriter.putPrivatePack(packCid, archiveBytes, digestHex);
      },
    };
  } else {
    memoryStore = createMemoryB2PrivatePackStore();
    writer = {
      backend: 'b2',
      b2BackedOnly: true,
      r2Used: false,
      async putPrivatePack(packCid: string, archiveBytes: Uint8Array, digestHex: string): Promise<B2PrivatePackPinReceipt> {
        scanBytesForForbiddenMarkers(archiveBytes, effectiveForbiddenMarkers);
        capturedArchive = archiveBytes.slice();
        return memoryStore!.writer.putPrivatePack(packCid, archiveBytes, digestHex);
      },
    };
  }

  const ingestResult = await ingestSealedMailToPrivateSnapshotV2({
    source: buildMailSourceFromRecords(gathered.mailRecords),
    hozonArtifacts: gathered.hozonInputs,
    pageKeyBytes32,
    b2PackWriter: writer,
    snapshotEpoch,
    archivedAt,
  });

  let readbackSha256Verified = ingestResult.pinReceipt.verifiedReadback;
  let outCarPath: string | null = null;
  let verifyBytes: Uint8Array | null = capturedArchive;

  if (targetMode === 'local-car' && opts.outCarPath && capturedArchive) {
    outCarPath = path.resolve(opts.outCarPath);
    fs.mkdirSync(path.dirname(outCarPath), { recursive: true });
    const tmpPath = `${outCarPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpPath, capturedArchive);
    fs.renameSync(tmpPath, outCarPath);
    const diskBytes = new Uint8Array(fs.readFileSync(outCarPath));
    const diskSha = sha256Hex(diskBytes);
    if (diskSha !== ingestResult.archiveSha256) {
      fail('mail-sync-car-readback-mismatch', 'local CARv2 SHA-256 readback mismatch');
    }
    readbackSha256Verified = true;
    verifyBytes = diskBytes;
  }

  let pagesDecryptedOnOpen: number | null = null;
  let verificationSql: MailHozonSyncReceipt['verificationSql'] = null;
  let hozonVerificationSql: MailHozonSyncReceipt['hozonVerificationSql'] = null;

  if (targetMode === 'live-b2') {
    const verifierB2 = resolveB2CredentialHandle(opts.b2VerifierHandle ?? opts.b2CredHandle, {
      env: opts.env,
      kagitabaBin: opts.kagitabaBin,
    });
    const handle = await openB2MailPrivateSnapshot(
      { packCid: ingestResult.packCid },
      { pageKeyBytes32, b2: verifierB2, fetchFn: opts.fetchFn },
    );
    pagesDecryptedOnOpen = handle.stats().pagesDecrypted;
    if (ingestResult.messageCount > 0) {
      const q = opts.sql ?? `SELECT COUNT(*) AS messageCount FROM ${MAIL_MESSAGE_INDEX_TABLE_NAME}`;
      const res = await handle.executeSql(q);
      verificationSql = {
        query: q,
        columns: res.columns,
        rows: serializeSqlRows(res.rows),
        rowCount: res.rowCount,
      };
    }
    if (ingestResult.hozonCount > 0) {
      const hq = `SELECT COUNT(*) AS hozonCount FROM ${HOZON_ATTACHMENT_INDEX_TABLE_NAME}`;
      const hres = await handle.executeSql(hq);
      hozonVerificationSql = {
        query: hq,
        columns: hres.columns,
        rows: serializeSqlRows(hres.rows),
        rowCount: hres.rowCount,
      };
    }
    if (ingestResult.archiveBytes <= MAX_FULL_READBACK_BYTES) {
      const fullUrl = `${verifierB2.endpoint.replace(/\/$/, '')}/${verifierB2.bucket}/${verifierB2.prefix}${PRIVATE_PACK_KEY_PREFIX}${ingestResult.packCid}`;
      const getHeaders = signV4({
        method: 'GET',
        url: fullUrl,
        headers: {},
        payloadHash: EMPTY_SHA256,
        keyId: verifierB2.keyId,
        secret: verifierB2.secret,
        region: verifierB2.region,
      }) as Record<string, string>;
      const liveFetchFn = opts.fetchFn ?? fetch;
      const fullRes = await liveFetchFn(fullUrl, {
        method: 'GET',
        headers: getHeaders,
        signal: AbortSignal.timeout(30_000),
        redirect: 'manual',
      });
      if (!fullRes.ok) fail('mail-sync-b2-readback-failed', `HTTP ${fullRes.status}`);
      const fullBytes = new Uint8Array(await fullRes.arrayBuffer());
      if (fullBytes.length !== ingestResult.archiveBytes || sha256Hex(fullBytes) !== ingestResult.archiveSha256) {
        fail('mail-sync-b2-readback-sha256-mismatch', ingestResult.packCid);
      }
      readbackSha256Verified = true;
    } else {
      readbackSha256Verified = false;
    }
  } else if (verifyBytes) {
    const localFetch = makeBytesRangeFetch(ingestResult.packCid, verifyBytes);
    const handle = await openB2MailPrivateSnapshot(
      { packCid: ingestResult.packCid, packBytes: verifyBytes.length },
      { pageKeyBytes32, b2: localFetch.b2, fetchFn: localFetch.fetchFn },
    );
    pagesDecryptedOnOpen = handle.stats().pagesDecrypted;
    if (ingestResult.messageCount > 0) {
      const q = opts.sql ?? `SELECT COUNT(*) AS messageCount FROM ${MAIL_MESSAGE_INDEX_TABLE_NAME}`;
      const res = await handle.executeSql(q);
      verificationSql = {
        query: q,
        columns: res.columns,
        rows: serializeSqlRows(res.rows),
        rowCount: res.rowCount,
      };
    }
    if (ingestResult.hozonCount > 0) {
      const hq = `SELECT COUNT(*) AS hozonCount FROM ${HOZON_ATTACHMENT_INDEX_TABLE_NAME}`;
      const hres = await handle.executeSql(hq);
      hozonVerificationSql = {
        query: hq,
        columns: hres.columns,
        rows: serializeSqlRows(hres.rows),
        rowCount: hres.rowCount,
      };
    }
  }

  const receipt: MailHozonSyncReceipt = {
    ok: true,
    schema: MAIL_HOZON_SYNC_RECEIPT_SCHEMA,
    executionMode: 'VALIDATE_AND_EXECUTE',
    bridgeSchema: ingestResult.schema,
    targetMode,
    validationDigest: plan.validationDigest,
    payloadRetentionMode: 'ciphertext-only',
    commercialOk: false,
    fullTextBytesHeld: 0,
    b2BackedOnly: true,
    r2Used: false,
    piiExcluded: true,
    noDurableObjects: true,
    zeroPlaintextExposed: true,
    packCid: ingestResult.packCid,
    manifestCid: ingestResult.manifestCid,
    archiveBytes: ingestResult.archiveBytes,
    archiveSha256: ingestResult.archiveSha256,
    readbackSha256Verified,
    outCarPath,
    pinReceipt: ingestResult.pinReceipt,
    messageCount: ingestResult.messageCount,
    hozonCount: ingestResult.hozonCount,
    encryptedPageCount: ingestResult.encryptedPageCount,
    pagesDecryptedOnOpen,
    verificationSql,
    hozonVerificationSql,
    completedAt: archivedAt,
  };
  assertNoSecretLeakage(receipt, effectiveForbiddenMarkers);

  if (opts.outReceiptPath) {
    const receiptPath = path.resolve(opts.outReceiptPath);
    fs.mkdirSync(path.dirname(receiptPath), { recursive: true, mode: 0o700 });
    const tmpReceipt = `${receiptPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpReceipt, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmpReceipt, receiptPath);
  }

  return receipt;
}

export interface VerifyLocalCarResult {
  readonly ok: true;
  readonly schema: 'yataverse.mail-hozon-car-verify/v1';
  readonly carPath: string;
  readonly packCid: string;
  readonly archiveBytes: number;
  readonly archiveSha256: string;
  readonly indexedBlockCount: number;
  readonly pagesDecryptedOnOpen: number;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly query: string;
  readonly columns: readonly string[];
  readonly rows: readonly Record<string, unknown>[];
  readonly rowCount: number;
}

export async function verifyLocalMailSnapshotCar(opts: {
  readonly carPath: string;
  readonly expectedSha256?: string;
  readonly pageKeyBytes32?: Uint8Array;
  readonly pageKeyHandle?: string;
  readonly sql?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly kagitabaBin?: string;
}): Promise<VerifyLocalCarResult> {
  const resolvedPath = path.resolve(opts.carPath);
  const bytes = new Uint8Array(fs.readFileSync(resolvedPath));
  const archiveSha256 = sha256Hex(bytes);
  if (opts.expectedSha256 && opts.expectedSha256 !== archiveSha256) {
    fail('mail-sync-car-sha256-mismatch', `expected ${opts.expectedSha256}, got ${archiveSha256}`);
  }
  const carv2 = new CarV2Reader(bytes);
  const packCid = carv2.roots[0];
  const pageKeyBytes32 = opts.pageKeyBytes32
    ? opts.pageKeyBytes32
    : resolvePageKeyHandle(opts.pageKeyHandle, { env: opts.env, kagitabaBin: opts.kagitabaBin });

  const localFetch = makeBytesRangeFetch(packCid, bytes);
  const handle = await openB2MailPrivateSnapshot(
    { packCid, packBytes: bytes.length },
    { pageKeyBytes32, b2: localFetch.b2, fetchFn: localFetch.fetchFn },
  );
  const pagesDecryptedOnOpen = handle.stats().pagesDecrypted;
  const query = opts.sql ?? `SELECT COUNT(*) AS messageCount FROM ${MAIL_MESSAGE_INDEX_TABLE_NAME}`;
  const res = await handle.executeSql(query);
  const result: VerifyLocalCarResult = {
    ok: true,
    schema: 'yataverse.mail-hozon-car-verify/v1',
    carPath: resolvedPath,
    packCid,
    archiveBytes: bytes.length,
    archiveSha256,
    indexedBlockCount: carv2.indexedBlockCount,
    pagesDecryptedOnOpen,
    b2BackedOnly: true,
    r2Used: false,
    query,
    columns: res.columns,
    rows: serializeSqlRows(res.rows),
    rowCount: res.rowCount,
  };
  assertNoSecretLeakage(result);
  return result;
}
