/**
 * AWAI-4820 (Slice 2A): Live Backblaze B2 SigV4 transport, fail-closed security
 * guards, readback verification, and immutable snapshot index for Yataverse Git
 * bundle/CARv2 mirroring.
 *
 * Strictly Backblaze B2 only (`b2BackedOnly: true`, `r2Used: false`).
 * Bucket allowlist defaults to `yataverse-blocks`, prefix `ipld/git-mirror/`.
 * Zero `deleteObject` method exists on the transport interface (immutable store).
 *
 * Erasable TypeScript only (Node 22/24/26 native strip-types).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { rawCid, verifyBlock } from './cid.mts';
import { regionFromEndpoint, sha256Hex, signV4 } from './sigv4.mts';
import {
  DEFAULT_BUNDLE_CHUNK_BYTES,
  DEFAULT_MAX_CHAIN_DEPTH,
  GIT_MIRROR_MANIFEST_SCHEMA,
  GitMirrorError,
  assertMirrorScope,
  canonicalizeForJson,
  createBundle,
  decodeGitMirrorManifest,
  defaultNekkoProjection,
  encodeGitMirrorManifest,
  inspectGitRepo,
  isCanonicalCidV1,
  isGitAncestor,
  isValidIsoTimestamp,
  planMirrorSync,
  packBundleToCarV2,
  runGitRaw,
  sha256Json,
  stableJson,
  unpackAndVerifyBundleFromCarV2,
  validateGitMirrorManifest,
  type GitMirrorManifest,
  type MirrorPlan,
  type NekkoProjection,
} from './git-mirror.mts';

export const GIT_MIRROR_B2_INDEX_SCHEMA = 'yataverse.git-mirror.b2-index/v1' as const;
export const GIT_MIRROR_B2_POINTER_SCHEMA = 'yataverse.git-mirror.b2-index-pointer/v1' as const;
export const DEFAULT_B2_ENDPOINT = 'https://s3.us-west-004.backblazeb2.com' as const;
export const DEFAULT_B2_BUCKET = 'yataverse-blocks' as const;
export const DEFAULT_B2_ALLOWED_BUCKETS = Object.freeze(['yataverse-blocks'] as const);
export const DEFAULT_B2_PREFIX = 'ipld/git-mirror/' as const;
export const DEFAULT_B2_TIMEOUT_MS = 30_000;
export const DEFAULT_B2_POINTER_KEY = 'index/latest.json' as const;

const MAX_MANIFEST_CHAIN_WALK = 64;
const EMPTY_PAYLOAD_SHA256 = sha256Hex(new Uint8Array(0));
const SAFE_BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const ENV_VAR_RE = /^[A-Z_][A-Z0-9_]*$/;
const HANDLE_COMPARTMENT_RE = /^[A-Za-z0-9._-]{1,64}$/;
const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c)/i;
const CONTROL_OR_SPACE_RE = /[\s\0-\x1f\x7f]/;

export class B2CredentialsMissingError extends GitMirrorError {
  constructor(detail?: string) {
    super(
      'b2-credentials-missing',
      detail ??
        'Missing Backblaze B2 credentials (provide --cred-handle, YATAVERSE_GIT_MIRROR_B2_KEY_ID/YATAVERSE_GIT_MIRROR_B2_APP_KEY, or host keystore config)',
    );
    this.name = 'B2CredentialsMissingError';
  }
}

function fail(code: string, detail?: string): never {
  throw new GitMirrorError(code, detail);
}

// ── Fail-Closed Endpoint, Bucket, Prefix & Key Validators ────────────────────

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '::' || host === '0.0.0.0') {
    return true;
  }
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:') || host.startsWith('::ffff:')) {
    return true;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function validateB2Endpoint(endpoint: string): { url: URL; region: string } {
  if (typeof endpoint !== 'string' || !endpoint.trim()) {
    fail('b2-invalid-endpoint', 'B2 endpoint must be a non-empty HTTPS URL');
  }
  const trimmed = endpoint.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    fail('b2-invalid-endpoint', 'B2 endpoint is not a valid URL');
  }
  if (url.protocol !== 'https:') {
    fail('b2-non-https-endpoint', `B2 endpoint must use https:, got ${url.protocol}`);
  }
  if (url.username !== '' || url.password !== '') {
    fail('b2-credentials-in-url', 'B2 endpoint must not contain embedded credentials');
  }
  if (url.search !== '' || url.hash !== '') {
    fail('b2-invalid-endpoint', 'B2 endpoint must not contain query parameters or fragments');
  }
  if (url.port !== '') {
    fail('b2-disallowed-port', `B2 endpoint must not specify a custom port (got :${url.port})`);
  }
  const host = url.hostname.toLowerCase();
  if (host.includes('gftd')) {
    fail('b2-forbidden-host', `Forbidden host '${host}'`);
  }
  if (host.includes('r2.cloudflarestorage.com') || host.includes('.r2.dev') || host.includes('.r2.')) {
    fail('b2-r2-endpoint-forbidden', `Cloudflare R2 endpoint '${host}' is forbidden (Backblaze B2 only)`);
  }
  if (isPrivateOrLoopbackHost(host)) {
    fail('b2-ssrf-host-rejected', `Private, loopback, or metadata host '${host}' is rejected`);
  }
  const region = regionFromEndpoint(url.toString());
  if (!region) {
    fail('b2-invalid-endpoint', `Endpoint host '${host}' does not match s3.<region>.backblazeb2.com`);
  }
  return { url, region };
}

export function validateB2Bucket(
  bucket: string,
  allowedBuckets: readonly string[] = DEFAULT_B2_ALLOWED_BUCKETS,
): string {
  if (typeof bucket !== 'string' || !SAFE_BUCKET_RE.test(bucket)) {
    fail('b2-bucket-not-allowed', `Invalid B2 bucket name '${String(bucket)}'`);
  }
  if (!allowedBuckets.includes(bucket)) {
    fail('b2-bucket-not-allowed', `Bucket '${bucket}' is outside allowlist (${allowedBuckets.join(', ')})`);
  }
  return bucket;
}

export function validateB2Prefix(prefix: string): string {
  if (typeof prefix !== 'string' || !prefix) {
    fail('b2-prefix-invalid', 'B2 prefix must be non-empty');
  }
  if (
    prefix.startsWith('/') ||
    !prefix.endsWith('/') ||
    prefix.includes('..') ||
    prefix.includes('\\') ||
    prefix.includes('//') ||
    CONTROL_OR_SPACE_RE.test(prefix) ||
    ENCODED_TRAVERSAL_RE.test(prefix)
  ) {
    fail('b2-prefix-invalid', `Invalid B2 prefix '${prefix}'`);
  }
  if (!prefix.startsWith(DEFAULT_B2_PREFIX)) {
    fail('b2-key-outside-prefix', `B2 prefix '${prefix}' must stay inside '${DEFAULT_B2_PREFIX}'`);
  }
  return prefix;
}

export function validateB2ObjectKey(prefix: string, relativeKey: string): string {
  const validPrefix = validateB2Prefix(prefix);
  if (typeof relativeKey !== 'string' || !relativeKey) {
    fail('b2-key-escape-rejected', 'Object key must be non-empty');
  }
  if (
    relativeKey.startsWith('/') ||
    relativeKey.includes('..') ||
    relativeKey.includes('\\') ||
    relativeKey.includes('//') ||
    CONTROL_OR_SPACE_RE.test(relativeKey) ||
    ENCODED_TRAVERSAL_RE.test(relativeKey)
  ) {
    fail('b2-key-escape-rejected', `Unsafe B2 relative key '${relativeKey}'`);
  }
  const fullKey = `${validPrefix}${relativeKey}`;
  if (!fullKey.startsWith(DEFAULT_B2_PREFIX)) {
    fail('b2-key-outside-prefix', `Resolved B2 key '${fullKey}' escapes '${DEFAULT_B2_PREFIX}'`);
  }
  return fullKey;
}

function prefixCoversTarget(keyPrefix: string, targetPrefix: string): boolean {
  if (!keyPrefix) return true;
  if (keyPrefix.includes('..') || keyPrefix.includes('\\')) return false;
  const normalizedKey = keyPrefix.endsWith('/') ? keyPrefix : `${keyPrefix}/`;
  return targetPrefix.startsWith(normalizedKey);
}

// ── Credential Resolution & Metadata Probe (ADR-0093) ────────────────────────

export interface B2MirrorCredentials {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly prefix: string;
  readonly keyId: string;
  readonly secret: string;
  readonly source: string;
}

export interface ResolveB2CredOptions {
  readonly credentials?: {
    readonly endpoint?: string;
    readonly bucket?: string;
    readonly prefix?: string;
    readonly keyId: string;
    readonly secret: string;
    readonly source?: string;
  };
  readonly credHandle?: string;
  readonly endpoint?: string;
  readonly bucket?: string;
  readonly prefix?: string;
  readonly allowedBuckets?: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
  readonly allowDefaultConfigFile?: boolean;
  readonly requireWrite?: boolean;
  readonly kagitabaBin?: string;
}

function expandHome(rawPath: string): string {
  if (rawPath === '~') return os.homedir();
  if (rawPath.startsWith('~/')) return path.join(os.homedir(), rawPath.slice(2));
  return rawPath;
}

function defaultConfigDir(env: NodeJS.ProcessEnv): string {
  return env.YATAVERSE_CONFIG_DIR ? expandHome(env.YATAVERSE_CONFIG_DIR) : path.join(os.homedir(), '.config', 'yataverse');
}

function defaultKagitabaBin(env: NodeJS.ProcessEnv): string {
  if (env.KAGITABA_BIN) return env.KAGITABA_BIN;
  const local = path.join(os.homedir(), '.local', 'bin', 'kagitaba');
  return fs.existsSync(local) ? local : 'kagitaba';
}

function readMode0600File(filePath: string): string {
  const st = fs.lstatSync(filePath);
  if (!st.isFile()) {
    fail('b2-credential-file-invalid', `${path.basename(filePath)} must be a regular file`);
  }
  if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) {
    fail('b2-credential-file-permissions', `${path.basename(filePath)} must have mode 0600`);
  }
  return fs.readFileSync(filePath, 'utf8').trim();
}

function parseCredentialJson(
  text: string,
  source: string,
  overrides: { endpoint?: string; bucket?: string; prefix?: string; allowedBuckets?: readonly string[]; requireWrite?: boolean },
): B2MirrorCredentials {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    fail('b2-credential-malformed', `Credential payload from ${source} is not valid JSON`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('b2-credential-malformed', `Credential payload from ${source} must be a JSON object`);
  }
  const obj = raw as Record<string, unknown>;
  const keyId = typeof obj.applicationKeyId === 'string' && obj.applicationKeyId.trim()
    ? obj.applicationKeyId.trim()
    : typeof obj.keyId === 'string' && obj.keyId.trim()
      ? obj.keyId.trim()
      : '';
  const secret = typeof obj.applicationKey === 'string' && obj.applicationKey.trim()
    ? obj.applicationKey.trim()
    : typeof obj.secret === 'string' && obj.secret.trim()
      ? obj.secret.trim()
      : '';
  if (!keyId || !secret) {
    throw new B2CredentialsMissingError(`Credential source ${source} is missing keyId or applicationKey`);
  }
  const caps = Array.isArray(obj.capabilities) ? obj.capabilities.map((c) => String(c)) : null;
  if (overrides.requireWrite !== false && caps !== null && !caps.includes('writeFiles')) {
    fail('b2-credential-read-only', `Credential source ${source} lacks writeFiles capability`);
  }

  const endpoint = overrides.endpoint ?? (typeof obj.endpoint === 'string' && obj.endpoint.trim() ? obj.endpoint.trim() : DEFAULT_B2_ENDPOINT);
  const { region } = validateB2Endpoint(endpoint);
  const bucket = validateB2Bucket(
    overrides.bucket ?? (typeof obj.bucket === 'string' && obj.bucket.trim() ? obj.bucket.trim() : DEFAULT_B2_BUCKET),
    overrides.allowedBuckets ?? DEFAULT_B2_ALLOWED_BUCKETS,
  );
  const targetPrefix = validateB2Prefix(overrides.prefix ?? DEFAULT_B2_PREFIX);
  const keyPrefix = typeof obj.namePrefix === 'string'
    ? obj.namePrefix.trim()
    : typeof obj.prefix === 'string'
      ? obj.prefix.trim()
      : '';
  if (keyPrefix && !prefixCoversTarget(keyPrefix, targetPrefix)) {
    fail('b2-key-outside-prefix', `Credential key prefix '${keyPrefix}' does not cover target prefix '${targetPrefix}'`);
  }
  return { endpoint, region, bucket, prefix: targetPrefix, keyId, secret, source };
}

function readHandleText(handle: string, env: NodeJS.ProcessEnv, kagitabaBin?: string): { text: string; source: string } {
  const trimmed = handle.trim();
  if (!trimmed || /[\0-\x1f\x7f]/.test(trimmed)) {
    fail('b2-invalid-cred-handle', 'Credential handle must be a non-empty printable string');
  }
  if (trimmed.startsWith('env://')) {
    const varName = trimmed.slice('env://'.length);
    if (!ENV_VAR_RE.test(varName)) {
      fail('b2-invalid-cred-handle', 'env:// handle must name an uppercase environment variable');
    }
    const raw = (env[varName] ?? '').trim();
    if (!raw) throw new B2CredentialsMissingError(`Environment variable ${varName} is not set`);
    return { text: raw, source: `env://${varName}` };
  }
  if (trimmed.startsWith('file://')) {
    const rawPath = trimmed.slice('file://'.length);
    if (!rawPath) fail('b2-invalid-cred-handle', 'file:// handle missing path');
    const decoded = decodeURIComponent(rawPath);
    if (decoded.split(/[\\/]/).includes('..')) {
      fail('b2-invalid-cred-handle', 'file:// handle must not contain traversal segments');
    }
    const expanded = expandHome(decoded);
    if (!path.isAbsolute(expanded)) {
      fail('b2-invalid-cred-handle', 'file:// handle must be absolute or ~/ path');
    }
    if (!fs.existsSync(expanded)) {
      throw new B2CredentialsMissingError(`Credential file not found: ${path.basename(expanded)}`);
    }
    return { text: readMode0600File(expanded), source: `file://${path.basename(expanded)}` };
  }
  if (trimmed.startsWith('fd://')) {
    const fdRaw = trimmed.slice('fd://'.length);
    if (!/^[0-9]+$/.test(fdRaw)) {
      fail('b2-invalid-cred-handle', 'fd:// handle must be a non-negative integer');
    }
    const fd = Number.parseInt(fdRaw, 10);
    let raw = '';
    try {
      raw = fs.readFileSync(fd, 'utf8').trim();
    } catch {
      throw new B2CredentialsMissingError(`Unable to read credential from fd://${fd}`);
    }
    if (!raw) throw new B2CredentialsMissingError(`Empty credential on fd://${fd}`);
    return { text: raw, source: `fd://${fd}` };
  }
  if (trimmed.startsWith('kagitaba://')) {
    const rest = trimmed.slice('kagitaba://'.length);
    const bin = kagitabaBin ?? defaultKagitabaBin(env);
    let args: string[];
    let safeSource: string;
    if (rest.includes('#')) {
      const hashIdx = rest.lastIndexOf('#');
      const slashIdx = rest.indexOf('/');
      if (slashIdx <= 0 || hashIdx <= slashIdx + 1 || hashIdx === rest.length - 1) {
        fail('b2-invalid-cred-handle', 'kagitaba:// handle must match kagitaba://<compartment>/<title>#<field> or kagitaba://<title>');
      }
      const compartment = decodeURIComponent(rest.slice(0, slashIdx));
      const title = decodeURIComponent(rest.slice(slashIdx + 1, hashIdx));
      const field = decodeURIComponent(rest.slice(hashIdx + 1));
      if (!HANDLE_COMPARTMENT_RE.test(compartment) || !title.trim() || !field.trim()) {
        fail('b2-invalid-cred-handle', 'kagitaba:// handle has invalid compartment, title, or field');
      }
      args = ['reveal', '--title', title, '--field', field];
      safeSource = `kagitaba://${compartment}/${title}#${field}`;
    } else {
      const title = decodeURIComponent(rest).trim();
      if (!title || title.includes('..')) {
        fail('b2-invalid-cred-handle', 'kagitaba:// handle has invalid title');
      }
      args = ['reveal', '--title', title];
      safeSource = `kagitaba://${title}`;
    }
    let buf: Buffer;
    try {
      buf = execFileSync(bin, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 256 * 1024,
      }) as Buffer;
    } catch {
      throw new B2CredentialsMissingError(`kagitaba reveal failed for ${safeSource}`);
    }
    const text = buf.toString('utf8').trim();
    buf.fill(0);
    if (!text) throw new B2CredentialsMissingError(`Empty credential returned by ${safeSource}`);
    return { text, source: safeSource };
  }
  fail('b2-invalid-cred-handle', 'credHandle must start with env://, file://, kagitaba://, or fd://');
}

export function resolveB2MirrorCredentials(opts: ResolveB2CredOptions = {}): B2MirrorCredentials {
  const env = opts.env ?? process.env;
  const overrides = {
    endpoint: opts.endpoint,
    bucket: opts.bucket,
    prefix: opts.prefix,
    allowedBuckets: opts.allowedBuckets,
    requireWrite: opts.requireWrite,
  };

  if (opts.credentials) {
    const keyId = opts.credentials.keyId?.trim() ?? '';
    const secret = opts.credentials.secret?.trim() ?? '';
    if (!keyId || !secret) {
      throw new B2CredentialsMissingError('Explicit B2 credentials are incomplete');
    }
    const endpoint = opts.endpoint ?? opts.credentials.endpoint ?? DEFAULT_B2_ENDPOINT;
    const { region } = validateB2Endpoint(endpoint);
    const bucket = validateB2Bucket(opts.bucket ?? opts.credentials.bucket ?? DEFAULT_B2_BUCKET, opts.allowedBuckets ?? DEFAULT_B2_ALLOWED_BUCKETS);
    const prefix = validateB2Prefix(opts.prefix ?? opts.credentials.prefix ?? DEFAULT_B2_PREFIX);
    return { endpoint, region, bucket, prefix, keyId, secret, source: opts.credentials.source ?? 'explicit' };
  }

  if (opts.credHandle) {
    const loaded = readHandleText(opts.credHandle, env, opts.kagitabaBin);
    return parseCredentialJson(loaded.text, loaded.source, overrides);
  }

  const pair1Key = (env.YATAVERSE_GIT_MIRROR_B2_KEY_ID ?? '').trim();
  const pair1Secret = (env.YATAVERSE_GIT_MIRROR_B2_APP_KEY ?? '').trim();
  const pair2Key = (env.B2_APPLICATION_KEY_ID ?? '').trim();
  const pair2Secret = (env.B2_APPLICATION_KEY ?? '').trim();

  if (pair1Key && pair1Secret) {
    const endpoint = opts.endpoint ?? env.YATAVERSE_GIT_MIRROR_B2_ENDPOINT ?? env.B2_ENDPOINT ?? DEFAULT_B2_ENDPOINT;
    const { region } = validateB2Endpoint(endpoint);
    const bucket = validateB2Bucket(opts.bucket ?? env.YATAVERSE_GIT_MIRROR_B2_BUCKET ?? env.B2_BUCKET ?? DEFAULT_B2_BUCKET, opts.allowedBuckets ?? DEFAULT_B2_ALLOWED_BUCKETS);
    const prefix = validateB2Prefix(opts.prefix ?? env.YATAVERSE_GIT_MIRROR_B2_PREFIX ?? DEFAULT_B2_PREFIX);
    return { endpoint, region, bucket, prefix, keyId: pair1Key, secret: pair1Secret, source: 'env:YATAVERSE_GIT_MIRROR_B2_*' };
  }
  if (pair2Key && pair2Secret) {
    const endpoint = opts.endpoint ?? env.B2_ENDPOINT ?? DEFAULT_B2_ENDPOINT;
    const { region } = validateB2Endpoint(endpoint);
    const bucket = validateB2Bucket(opts.bucket ?? env.B2_BUCKET ?? DEFAULT_B2_BUCKET, opts.allowedBuckets ?? DEFAULT_B2_ALLOWED_BUCKETS);
    const prefix = validateB2Prefix(opts.prefix ?? env.YATAVERSE_GIT_MIRROR_B2_PREFIX ?? DEFAULT_B2_PREFIX);
    return { endpoint, region, bucket, prefix, keyId: pair2Key, secret: pair2Secret, source: 'env:B2_APPLICATION_*' };
  }

  if (opts.allowDefaultConfigFile !== false) {
    const dir = defaultConfigDir(env);
    for (const fileName of ['git-mirror-b2-key.json', 'gateway-key.json']) {
      const fullPath = path.join(dir, fileName);
      if (!fs.existsSync(fullPath)) continue;
      const text = readMode0600File(fullPath);
      return parseCredentialJson(text, `config:${fileName}`, overrides);
    }
  }

  throw new B2CredentialsMissingError();
}

export interface B2CredentialStatusSummary {
  readonly available: boolean;
  readonly source: string | null;
  readonly endpoint: string | null;
  readonly bucket: string | null;
  readonly keyPrefix: string | null;
  readonly targetPrefix: string;
  readonly prefixCoversTarget: boolean;
  readonly capabilities: readonly string[];
  readonly hasWriteFiles: boolean;
  readonly hasDeleteFiles: boolean;
  readonly dedicatedPrefixKey: boolean;
  readonly requiresOwnerForDedicatedPrefixKey: boolean;
}

export function inspectB2CredentialStatus(opts: {
  readonly env?: NodeJS.ProcessEnv;
  readonly targetPrefix?: string;
} = {}): B2CredentialStatusSummary {
  const env = opts.env ?? process.env;
  const targetPrefix = validateB2Prefix(opts.targetPrefix ?? DEFAULT_B2_PREFIX);
  const envKey1 = Boolean((env.YATAVERSE_GIT_MIRROR_B2_KEY_ID ?? '').trim() && (env.YATAVERSE_GIT_MIRROR_B2_APP_KEY ?? '').trim());
  const envKey2 = Boolean((env.B2_APPLICATION_KEY_ID ?? '').trim() && (env.B2_APPLICATION_KEY ?? '').trim());
  if (envKey1 || envKey2) {
    const source = envKey1 ? 'env:YATAVERSE_GIT_MIRROR_B2_*' : 'env:B2_APPLICATION_*';
    return {
      available: true,
      source,
      endpoint: env.YATAVERSE_GIT_MIRROR_B2_ENDPOINT ?? env.B2_ENDPOINT ?? DEFAULT_B2_ENDPOINT,
      bucket: env.YATAVERSE_GIT_MIRROR_B2_BUCKET ?? env.B2_BUCKET ?? DEFAULT_B2_BUCKET,
      keyPrefix: env.YATAVERSE_GIT_MIRROR_B2_PREFIX ?? null,
      targetPrefix,
      prefixCoversTarget: true,
      capabilities: [],
      hasWriteFiles: true,
      hasDeleteFiles: false,
      dedicatedPrefixKey: Boolean(env.YATAVERSE_GIT_MIRROR_B2_PREFIX?.startsWith(DEFAULT_B2_PREFIX)),
      requiresOwnerForDedicatedPrefixKey: false,
    };
  }
  const dir = defaultConfigDir(env);
  for (const fileName of ['git-mirror-b2-key.json', 'gateway-key.json']) {
    const fullPath = path.join(dir, fileName);
    if (!fs.existsSync(fullPath)) continue;
    try {
      const text = readMode0600File(fullPath);
      const obj = JSON.parse(text) as Record<string, unknown>;
      const keyPrefix = typeof obj.namePrefix === 'string'
        ? obj.namePrefix.trim()
        : typeof obj.prefix === 'string'
          ? obj.prefix.trim()
          : '';
      const caps = Array.isArray(obj.capabilities) ? obj.capabilities.map((c) => String(c)) : [];
      const covers = prefixCoversTarget(keyPrefix, targetPrefix);
      const hasKey = Boolean((typeof obj.applicationKeyId === 'string' && obj.applicationKeyId) || (typeof obj.keyId === 'string' && obj.keyId));
      const hasSecret = Boolean((typeof obj.applicationKey === 'string' && obj.applicationKey) || (typeof obj.secret === 'string' && obj.secret));
      const dedicated = keyPrefix.startsWith(DEFAULT_B2_PREFIX);
      return {
        available: hasKey && hasSecret && covers,
        source: `config:${fileName}`,
        endpoint: typeof obj.endpoint === 'string' ? obj.endpoint : DEFAULT_B2_ENDPOINT,
        bucket: typeof obj.bucket === 'string' ? obj.bucket : DEFAULT_B2_BUCKET,
        keyPrefix: keyPrefix || null,
        targetPrefix,
        prefixCoversTarget: covers,
        capabilities: caps,
        hasWriteFiles: caps.length === 0 ? hasKey && hasSecret : caps.includes('writeFiles'),
        hasDeleteFiles: caps.includes('deleteFiles'),
        dedicatedPrefixKey: dedicated,
        requiresOwnerForDedicatedPrefixKey: !dedicated,
      };
    } catch {
      return {
        available: false,
        source: `config:${fileName}`,
        endpoint: null,
        bucket: null,
        keyPrefix: null,
        targetPrefix,
        prefixCoversTarget: false,
        capabilities: [],
        hasWriteFiles: false,
        hasDeleteFiles: false,
        dedicatedPrefixKey: false,
        requiresOwnerForDedicatedPrefixKey: true,
      };
    }
  }
  return {
    available: false,
    source: null,
    endpoint: null,
    bucket: null,
    keyPrefix: null,
    targetPrefix,
    prefixCoversTarget: false,
    capabilities: [],
    hasWriteFiles: false,
    hasDeleteFiles: false,
    dedicatedPrefixKey: false,
    requiresOwnerForDedicatedPrefixKey: true,
  };
}

// ── Immutable SigV4 B2 Object Transport (NO deleteObject) ────────────────────

export interface B2HeadResult {
  readonly exists: boolean;
  readonly status: number;
  readonly contentLength: number | null;
  readonly etag: string | null;
}

export interface B2GetResult {
  readonly exists: boolean;
  readonly status: number;
  readonly bytes: Uint8Array | null;
  readonly contentLength: number | null;
  readonly etag: string | null;
}

export interface B2PutOptions {
  readonly contentType?: string;
  readonly ifNoneMatch?: string;
  readonly ifMatch?: string;
}

export interface B2PutResult {
  readonly ok: boolean;
  readonly status: number;
  readonly etag: string | null;
}

/**
 * Intentionally exposes only HEAD, GET, and PUT — no deleteObject method
 * exists so immutable mirror archives cannot be deleted via this transport.
 */
export interface B2ObjectTransport {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly prefix: string;
  headObject(relativeKey: string): Promise<B2HeadResult>;
  getObject(relativeKey: string): Promise<B2GetResult>;
  putObject(relativeKey: string, bytes: Uint8Array, opts?: B2PutOptions): Promise<B2PutResult>;
}

export interface SigV4TransportOptions {
  readonly fetchFn?: typeof fetch;
  readonly timeoutMs?: number;
  readonly now?: () => Date;
  readonly allowedBuckets?: readonly string[];
}

function parseContentLength(header: string | null): number | null {
  if (header === null || !header.trim()) return null;
  const n = Number(header);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export function createSigV4B2Transport(
  creds: B2MirrorCredentials,
  opts: SigV4TransportOptions = {},
): B2ObjectTransport {
  const { region } = validateB2Endpoint(creds.endpoint);
  const bucket = validateB2Bucket(creds.bucket, opts.allowedBuckets ?? DEFAULT_B2_ALLOWED_BUCKETS);
  const prefix = validateB2Prefix(creds.prefix);
  if (!creds.keyId || !creds.secret) {
    throw new B2CredentialsMissingError('B2 transport requires non-empty keyId and secret');
  }
  const baseEndpoint = creds.endpoint.replace(/\/+$/, '');
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_B2_TIMEOUT_MS;
  const nowFn = opts.now ?? (() => new Date());

  const urlFor = (relativeKey: string): string => {
    const fullKey = validateB2ObjectKey(prefix, relativeKey);
    return `${baseEndpoint}/${bucket}/${fullKey}`;
  };

  const refuseRedirect = (status: number, method: string, relativeKey: string): void => {
    if (status >= 300 && status < 400) {
      fail('b2-redirect-rejected', `Refusing HTTP ${status} redirect for ${method} ${relativeKey}`);
    }
  };

  return {
    endpoint: baseEndpoint,
    region,
    bucket,
    prefix,

    async headObject(relativeKey: string): Promise<B2HeadResult> {
      const url = urlFor(relativeKey);
      const headers = signV4({
        method: 'HEAD',
        url,
        headers: {},
        payloadHash: EMPTY_PAYLOAD_SHA256,
        keyId: creds.keyId,
        secret: creds.secret,
        region,
        now: nowFn(),
      }) as Record<string, string>;
      const res = await fetchFn(url, {
        method: 'HEAD',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'manual',
      });
      refuseRedirect(res.status, 'HEAD', relativeKey);
      if (res.status === 404) {
        return { exists: false, status: 404, contentLength: null, etag: null };
      }
      if (!res.ok) {
        fail('b2-head-failed', `HTTP ${res.status} for HEAD ${relativeKey}`);
      }
      return {
        exists: true,
        status: res.status,
        contentLength: parseContentLength(res.headers.get('content-length')),
        etag: res.headers.get('etag')?.trim() ?? null,
      };
    },

    async getObject(relativeKey: string): Promise<B2GetResult> {
      const url = urlFor(relativeKey);
      const headers = signV4({
        method: 'GET',
        url,
        headers: {},
        payloadHash: EMPTY_PAYLOAD_SHA256,
        keyId: creds.keyId,
        secret: creds.secret,
        region,
        now: nowFn(),
      }) as Record<string, string>;
      const res = await fetchFn(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'manual',
      });
      refuseRedirect(res.status, 'GET', relativeKey);
      if (res.status === 404) {
        return { exists: false, status: 404, bytes: null, contentLength: null, etag: null };
      }
      if (!res.ok) {
        fail('b2-get-failed', `HTTP ${res.status} for GET ${relativeKey}`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      return {
        exists: true,
        status: res.status,
        bytes,
        contentLength: parseContentLength(res.headers.get('content-length')) ?? bytes.length,
        etag: res.headers.get('etag')?.trim() ?? null,
      };
    },

    async putObject(relativeKey: string, bytes: Uint8Array, putOpts: B2PutOptions = {}): Promise<B2PutResult> {
      const url = urlFor(relativeKey);
      const payloadHash = sha256Hex(bytes);
      const extraHeaders: Record<string, string> = {
        'content-type': putOpts.contentType ?? 'application/octet-stream',
      };
      if (putOpts.ifNoneMatch !== undefined) extraHeaders['if-none-match'] = putOpts.ifNoneMatch;
      if (putOpts.ifMatch !== undefined) extraHeaders['if-match'] = putOpts.ifMatch;

      const headers = signV4({
        method: 'PUT',
        url,
        headers: extraHeaders,
        payloadHash,
        keyId: creds.keyId,
        secret: creds.secret,
        region,
        now: nowFn(),
      }) as Record<string, string>;
      const res = await fetchFn(url, {
        method: 'PUT',
        headers,
        body: bytes as BodyInit,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'manual',
      });
      refuseRedirect(res.status, 'PUT', relativeKey);
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        etag: res.headers.get('etag')?.trim() ?? null,
      };
    },
  };
}

// ── Immutable Snapshot Index & Latest Pointer ────────────────────────────────

export interface B2SnapshotIndexRepoEntry {
  readonly repoFullName: string;
  readonly org: string;
  readonly latestManifestCid: string;
  readonly latestCarCid: string;
  readonly headSha: string;
  readonly defaultBranch: string;
  readonly refsDigest: string;
  readonly chainDepth: number;
  readonly manifestHistory: readonly string[];
  readonly lastRefNames: readonly string[];
  readonly pushedAt: string | null;
  readonly recordedAt: string;
  readonly integrityStatus: 'verified' | 'corrupt' | 'unverified';
}

export interface B2SnapshotIndex {
  readonly schema: typeof GIT_MIRROR_B2_INDEX_SCHEMA;
  readonly prevIndexCid: string | null;
  readonly sequence: number;
  readonly updatedAt: string;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly piiExcluded: true;
  readonly repos: Record<string, B2SnapshotIndexRepoEntry>;
}

export interface B2IndexLatestPointer {
  readonly schema: typeof GIT_MIRROR_B2_POINTER_SCHEMA;
  readonly indexCid: string;
  readonly prevIndexCid: string | null;
  readonly sequence: number;
  readonly updatedAt: string;
  readonly writeId: string;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
}

export interface B2HttpTraceEntry {
  readonly step: string;
  readonly method: 'HEAD' | 'GET' | 'PUT';
  readonly key: string;
  readonly status: number;
}

function carRelativeKey(carCid: string): string {
  if (!isCanonicalCidV1(carCid)) fail('b2-invalid-cid', `CAR CID must be canonical CIDv1: ${carCid}`);
  return `cars/${carCid}.car`;
}

function manifestRelativeKey(manifestCid: string): string {
  if (!isCanonicalCidV1(manifestCid)) fail('b2-invalid-cid', `Manifest CID must be canonical CIDv1: ${manifestCid}`);
  return `manifests/${manifestCid}.cbor`;
}

function indexRelativeKey(indexCid: string): string {
  if (!isCanonicalCidV1(indexCid)) fail('b2-invalid-cid', `Index CID must be canonical CIDv1: ${indexCid}`);
  return `index/${indexCid}.json`;
}

function parseB2SnapshotIndex(bytes: Uint8Array, expectedCid: string): B2SnapshotIndex {
  if (!isCanonicalCidV1(expectedCid) || !verifyBlock(expectedCid, bytes)) {
    fail('b2-index-cid-mismatch', `B2 snapshot index bytes do not match ${expectedCid}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    fail('b2-index-invalid', `B2 snapshot index ${expectedCid} is not valid UTF-8 JSON`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('b2-index-invalid', 'B2 snapshot index must be an object');
  }
  const idx = parsed as Partial<B2SnapshotIndex>;
  if (idx.schema !== GIT_MIRROR_B2_INDEX_SCHEMA) {
    fail('b2-index-invalid', `Unexpected index schema: ${String(idx.schema)}`);
  }
  if (idx.b2BackedOnly !== true || idx.r2Used !== false || idx.piiExcluded !== true) {
    fail('b2-index-invalid', 'B2 snapshot index violates storage/privacy invariants');
  }
  if (idx.prevIndexCid !== null && !isCanonicalCidV1(idx.prevIndexCid)) {
    fail('b2-index-invalid', 'prevIndexCid must be null or canonical CIDv1');
  }
  if (typeof idx.sequence !== 'number' || !Number.isSafeInteger(idx.sequence) || idx.sequence < 1) {
    fail('b2-index-invalid', 'sequence must be a positive safe integer');
  }
  if (!isValidIsoTimestamp(idx.updatedAt)) {
    fail('b2-index-invalid', 'updatedAt must be a UTC ISO-8601 timestamp');
  }
  if (!idx.repos || typeof idx.repos !== 'object' || Array.isArray(idx.repos)) {
    fail('b2-index-invalid', 'repos must be an object');
  }
  return {
    schema: GIT_MIRROR_B2_INDEX_SCHEMA,
    prevIndexCid: idx.prevIndexCid ?? null,
    sequence: idx.sequence,
    updatedAt: idx.updatedAt,
    b2BackedOnly: true,
    r2Used: false,
    piiExcluded: true,
    repos: { ...idx.repos },
  };
}

function parseB2Pointer(bytes: Uint8Array): B2IndexLatestPointer {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    fail('b2-pointer-invalid', 'B2 index latest pointer is not valid UTF-8 JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('b2-pointer-invalid', 'B2 index latest pointer must be an object');
  }
  const ptr = parsed as Partial<B2IndexLatestPointer>;
  if (ptr.schema !== GIT_MIRROR_B2_POINTER_SCHEMA) {
    fail('b2-pointer-invalid', `Unexpected pointer schema: ${String(ptr.schema)}`);
  }
  if (!isCanonicalCidV1(ptr.indexCid)) {
    fail('b2-pointer-invalid', 'pointer indexCid must be canonical CIDv1');
  }
  if (ptr.prevIndexCid !== null && !isCanonicalCidV1(ptr.prevIndexCid)) {
    fail('b2-pointer-invalid', 'pointer prevIndexCid must be null or canonical CIDv1');
  }
  if (typeof ptr.sequence !== 'number' || !Number.isSafeInteger(ptr.sequence) || ptr.sequence < 1) {
    fail('b2-pointer-invalid', 'pointer sequence must be a positive safe integer');
  }
  if (!isValidIsoTimestamp(ptr.updatedAt) || typeof ptr.writeId !== 'string' || !ptr.writeId.trim()) {
    fail('b2-pointer-invalid', 'pointer updatedAt/writeId invalid');
  }
  if (ptr.b2BackedOnly !== true || ptr.r2Used !== false) {
    fail('b2-pointer-invalid', 'pointer violates b2BackedOnly/r2Used invariants');
  }
  return {
    schema: GIT_MIRROR_B2_POINTER_SCHEMA,
    indexCid: ptr.indexCid,
    prevIndexCid: ptr.prevIndexCid ?? null,
    sequence: ptr.sequence,
    updatedAt: ptr.updatedAt,
    writeId: ptr.writeId,
    b2BackedOnly: true,
    r2Used: false,
  };
}

export async function readB2Index(
  transport: B2ObjectTransport,
  explicitIndexCid?: string,
  trace?: B2HttpTraceEntry[],
): Promise<{
  index: B2SnapshotIndex | null;
  indexCid: string | null;
  pointerEtag: string | null;
  pointer: B2IndexLatestPointer | null;
}> {
  if (explicitIndexCid) {
    const key = indexRelativeKey(explicitIndexCid);
    const got = await transport.getObject(key);
    trace?.push({ step: 'read-index', method: 'GET', key, status: got.status });
    if (!got.exists || !got.bytes) fail('b2-index-missing', `B2 snapshot index not found: ${explicitIndexCid}`);
    return {
      index: parseB2SnapshotIndex(got.bytes, explicitIndexCid),
      indexCid: explicitIndexCid,
      pointerEtag: null,
      pointer: null,
    };
  }
  const ptrRes = await transport.getObject(DEFAULT_B2_POINTER_KEY);
  trace?.push({ step: 'read-pointer', method: 'GET', key: DEFAULT_B2_POINTER_KEY, status: ptrRes.status });
  if (!ptrRes.exists || !ptrRes.bytes) {
    return { index: null, indexCid: null, pointerEtag: null, pointer: null };
  }
  const pointer = parseB2Pointer(ptrRes.bytes);
  const idxKey = indexRelativeKey(pointer.indexCid);
  const idxRes = await transport.getObject(idxKey);
  trace?.push({ step: 'read-index', method: 'GET', key: idxKey, status: idxRes.status });
  if (!idxRes.exists || !idxRes.bytes) {
    fail('b2-index-missing', `B2 snapshot index referenced by pointer not found: ${pointer.indexCid}`);
  }
  return {
    index: parseB2SnapshotIndex(idxRes.bytes, pointer.indexCid),
    indexCid: pointer.indexCid,
    pointerEtag: ptrRes.etag,
    pointer,
  };
}

export async function readB2Car(
  transport: B2ObjectTransport,
  carCid: string,
  trace?: B2HttpTraceEntry[],
): Promise<Uint8Array> {
  const key = carRelativeKey(carCid);
  const res = await transport.getObject(key);
  trace?.push({ step: 'read-car', method: 'GET', key, status: res.status });
  if (!res.exists || !res.bytes) fail('b2-car-missing', `CARv2 not found on B2: ${carCid}`);
  if (!verifyBlock(carCid, res.bytes)) {
    fail('car-cid-mismatch', `B2 CARv2 bytes do not match ${carCid}`);
  }
  return res.bytes;
}

export async function readB2Manifest(
  transport: B2ObjectTransport,
  manifestCid: string,
  trace?: B2HttpTraceEntry[],
): Promise<{ cid: string; manifest: GitMirrorManifest }> {
  const key = manifestRelativeKey(manifestCid);
  const res = await transport.getObject(key);
  trace?.push({ step: 'read-manifest', method: 'GET', key, status: res.status });
  if (!res.exists || !res.bytes) fail('b2-manifest-missing', `Manifest not found on B2: ${manifestCid}`);
  return decodeGitMirrorManifest(res.bytes, manifestCid);
}

export async function readB2ManifestChain(
  transport: B2ObjectTransport,
  tipManifestCid: string,
  maxChainDepth?: number,
  trace?: B2HttpTraceEntry[],
): Promise<{ cid: string; manifest: GitMirrorManifest }[]> {
  const limit = maxChainDepth ?? MAX_MANIFEST_CHAIN_WALK;
  const reversed: { cid: string; manifest: GitMirrorManifest }[] = [];
  const seen = new Set<string>();
  let cursor: string | null = tipManifestCid;
  while (cursor !== null) {
    if (reversed.length >= limit) {
      fail('drill-chain-depth-exceeded', `manifest chain exceeded max depth ${limit}`);
    }
    if (seen.has(cursor)) fail('manifest-chain-cycle', `cycle detected at ${cursor}`);
    seen.add(cursor);
    const entry = await readB2Manifest(transport, cursor, trace);
    reversed.push(entry);
    if (entry.manifest.bundleKind === 'full') break;
    cursor = entry.manifest.parentManifestCid;
  }
  if (reversed.length === 0 || reversed[reversed.length - 1].manifest.bundleKind !== 'full') {
    fail('manifest-chain-broken', `chain starting at ${tipManifestCid} does not terminate in a full bundle`);
  }
  return reversed.reverse();
}

// ── Strict 5-Step Write & Readback Pipeline ──────────────────────────────────

export interface UploadSnapshotToB2Params {
  readonly carCid: string;
  readonly carBytes: Uint8Array;
  readonly manifestCid: string;
  readonly manifestBytes: Uint8Array;
  readonly manifest: GitMirrorManifest;
  readonly chainDepth: number;
  readonly lastRefNames: readonly string[];
  readonly pushedAt?: string | null;
  readonly updatedAt?: string;
  readonly writeId?: string;
}

export interface UploadSnapshotToB2Result {
  readonly carCid: string;
  readonly carStatus: 'uploaded' | 'skipped-existing';
  readonly manifestCid: string;
  readonly manifestStatus: 'uploaded' | 'skipped-existing';
  readonly indexCid: string;
  readonly prevIndexCid: string | null;
  readonly sequence: number;
  readonly casMode: 'conditional-etag' | 'b2-501-check-then-write';
  readonly bytesUploaded: number;
  readonly readbackVerified: true;
  readonly httpTrace: readonly B2HttpTraceEntry[];
}

async function putAndVerifyImmutableObject(
  transport: B2ObjectTransport,
  label: 'car' | 'manifest' | 'index',
  relativeKey: string,
  expectedCid: string,
  bytes: Uint8Array,
  contentType: string,
  trace: B2HttpTraceEntry[],
  extraVerify?: (readbackBytes: Uint8Array) => void,
): Promise<'uploaded' | 'skipped-existing'> {
  const expectedSha256 = sha256Hex(bytes);

  const preHead = await transport.headObject(relativeKey);
  trace.push({ step: `${label}-pre-head`, method: 'HEAD', key: relativeKey, status: preHead.status });
  if (preHead.exists) {
    if (preHead.contentLength !== null && preHead.contentLength !== bytes.length) {
      fail('b2-readback-length-mismatch', `Existing ${label} ${expectedCid} length ${preHead.contentLength} != ${bytes.length}`);
    }
    const existingGet = await transport.getObject(relativeKey);
    trace.push({ step: `${label}-existing-get`, method: 'GET', key: relativeKey, status: existingGet.status });
    if (!existingGet.exists || !existingGet.bytes) {
      fail('b2-readback-missing', `Existing ${label} ${expectedCid} disappeared during readback`);
    }
    if (existingGet.bytes.length !== bytes.length) {
      fail('b2-readback-length-mismatch', `Existing ${label} ${expectedCid} readback length ${existingGet.bytes.length} != ${bytes.length}`);
    }
    if (!verifyBlock(expectedCid, existingGet.bytes)) {
      fail('b2-readback-cid-mismatch', `Existing ${label} ${expectedCid} failed CID verification`);
    }
    if (sha256Hex(existingGet.bytes) !== expectedSha256) {
      fail('b2-readback-sha256-mismatch', `Existing ${label} ${expectedCid} failed SHA-256 verification`);
    }
    extraVerify?.(existingGet.bytes);
    return 'skipped-existing';
  }

  const putRes = await transport.putObject(relativeKey, bytes, { contentType });
  trace.push({ step: `${label}-put`, method: 'PUT', key: relativeKey, status: putRes.status });
  if (!putRes.ok) {
    fail('b2-put-failed', `HTTP ${putRes.status} for PUT ${relativeKey}`);
  }

  const postHead = await transport.headObject(relativeKey);
  trace.push({ step: `${label}-post-head`, method: 'HEAD', key: relativeKey, status: postHead.status });
  if (!postHead.exists) {
    fail('b2-readback-missing', `${label} ${expectedCid} missing on HEAD after PUT`);
  }
  if (postHead.contentLength !== bytes.length) {
    fail('b2-readback-length-mismatch', `${label} ${expectedCid} HEAD length ${String(postHead.contentLength)} != ${bytes.length}`);
  }

  const postGet = await transport.getObject(relativeKey);
  trace.push({ step: `${label}-post-get`, method: 'GET', key: relativeKey, status: postGet.status });
  if (!postGet.exists || !postGet.bytes) {
    fail('b2-readback-missing', `${label} ${expectedCid} missing on GET after PUT`);
  }
  if (postGet.bytes.length !== bytes.length) {
    fail('b2-readback-length-mismatch', `${label} ${expectedCid} GET length ${postGet.bytes.length} != ${bytes.length}`);
  }
  if (!verifyBlock(expectedCid, postGet.bytes)) {
    fail('b2-readback-cid-mismatch', `${label} ${expectedCid} GET readback failed CID verification`);
  }
  if (sha256Hex(postGet.bytes) !== expectedSha256) {
    fail('b2-readback-sha256-mismatch', `${label} ${expectedCid} GET readback failed SHA-256 verification`);
  }
  extraVerify?.(postGet.bytes);
  return 'uploaded';
}

export async function uploadSnapshotToB2(
  transport: B2ObjectTransport,
  params: UploadSnapshotToB2Params,
): Promise<UploadSnapshotToB2Result> {
  const trace: B2HttpTraceEntry[] = [];

  // Local pre-flight integrity checks before any network call.
  const validatedManifest = validateGitMirrorManifest(params.manifest);
  if (!isCanonicalCidV1(params.carCid) || !verifyBlock(params.carCid, params.carBytes)) {
    fail('car-cid-mismatch', `Local CARv2 bytes do not match ${params.carCid}`);
  }
  if (!isCanonicalCidV1(params.manifestCid) || !verifyBlock(params.manifestCid, params.manifestBytes)) {
    fail('manifest-cid-mismatch', `Local manifest bytes do not match ${params.manifestCid}`);
  }
  if (validatedManifest.carCid !== params.carCid) {
    fail('manifest-car-cid-mismatch', `Manifest carCid ${validatedManifest.carCid} != ${params.carCid}`);
  }

  let bytesUploaded = 0;

  // Step 1 & 2: Upload CARv2 first, HEAD + GET verify. Any mismatch aborts before manifest PUT.
  const carStatus = await putAndVerifyImmutableObject(
    transport,
    'car',
    carRelativeKey(params.carCid),
    params.carCid,
    params.carBytes,
    'application/vnd.ipld.car',
    trace,
  );
  if (carStatus === 'uploaded') bytesUploaded += params.carBytes.length;

  // Step 3 & 4: Upload DAG-CBOR manifest, HEAD + GET verify. Any mismatch aborts before index PUT.
  const manifestStatus = await putAndVerifyImmutableObject(
    transport,
    'manifest',
    manifestRelativeKey(params.manifestCid),
    params.manifestCid,
    params.manifestBytes,
    'application/vnd.ipld.dag-cbor',
    trace,
    (readbackBytes) => {
      decodeGitMirrorManifest(readbackBytes, params.manifestCid);
    },
  );
  if (manifestStatus === 'uploaded') bytesUploaded += params.manifestBytes.length;

  // Step 5: Write immutable snapshot index referencing prevIndexCid, then update latest pointer via CAS (with B2 501 fallback).
  const current = await readB2Index(transport, undefined, trace);
  const prevIndexCid = current.indexCid;
  const prevSequence = current.index?.sequence ?? 0;
  const nextRepos: Record<string, B2SnapshotIndexRepoEntry> = current.index ? { ...current.index.repos } : {};
  const repoKey = validatedManifest.repoFullName.toLowerCase();
  const prevRepo = nextRepos[repoKey];
  const history = prevRepo ? [...prevRepo.manifestHistory] : [];
  if (!history.includes(params.manifestCid)) history.push(params.manifestCid);

  const updatedAt = params.updatedAt ?? validatedManifest.recordedAt;
  nextRepos[repoKey] = {
    repoFullName: validatedManifest.repoFullName,
    org: validatedManifest.org,
    latestManifestCid: params.manifestCid,
    latestCarCid: params.carCid,
    headSha: validatedManifest.headSha,
    defaultBranch: validatedManifest.defaultBranch,
    refsDigest: validatedManifest.refsDigest,
    chainDepth: params.chainDepth,
    manifestHistory: history,
    lastRefNames: [...params.lastRefNames],
    pushedAt: params.pushedAt ?? prevRepo?.pushedAt ?? null,
    recordedAt: validatedManifest.recordedAt,
    integrityStatus: 'verified',
  };

  const nextIndex: B2SnapshotIndex = {
    schema: GIT_MIRROR_B2_INDEX_SCHEMA,
    prevIndexCid,
    sequence: prevSequence + 1,
    updatedAt,
    b2BackedOnly: true,
    r2Used: false,
    piiExcluded: true,
    repos: nextRepos,
  };
  const indexBytes = new TextEncoder().encode(`${stableJson(nextIndex)}\n`);
  const indexCid = rawCid(indexBytes);

  const indexStatus = await putAndVerifyImmutableObject(
    transport,
    'index',
    indexRelativeKey(indexCid),
    indexCid,
    indexBytes,
    'application/json',
    trace,
    (readbackBytes) => {
      parseB2SnapshotIndex(readbackBytes, indexCid);
    },
  );
  if (indexStatus === 'uploaded') bytesUploaded += indexBytes.length;

  const writeId = params.writeId ?? `${Date.now().toString(36)}-${crypto.randomBytes(12).toString('hex')}`;
  const pointerPayload: B2IndexLatestPointer = {
    schema: GIT_MIRROR_B2_POINTER_SCHEMA,
    indexCid,
    prevIndexCid,
    sequence: nextIndex.sequence,
    updatedAt,
    writeId,
    b2BackedOnly: true,
    r2Used: false,
  };
  const pointerBytes = new TextEncoder().encode(`${JSON.stringify(canonicalizeForJson(pointerPayload), null, 2)}\n`);

  const condOpts: B2PutOptions = prevIndexCid === null
    ? { contentType: 'application/json', ifNoneMatch: '*' }
    : current.pointerEtag
      ? { contentType: 'application/json', ifMatch: current.pointerEtag }
      : { contentType: 'application/json' };

  let casMode: 'conditional-etag' | 'b2-501-check-then-write' = 'conditional-etag';
  const condPut = await transport.putObject(DEFAULT_B2_POINTER_KEY, pointerBytes, condOpts);
  trace.push({ step: 'pointer-cas-put', method: 'PUT', key: DEFAULT_B2_POINTER_KEY, status: condPut.status });

  if (condPut.status === 412 || condPut.status === 409) {
    fail('b2-cas-conflict', `Concurrent modification on ${DEFAULT_B2_POINTER_KEY} (HTTP ${condPut.status})`);
  }

  if (condPut.status === 501) {
    // Backblaze B2 S3 API answers 501 NotImplemented to conditional PutObject (see ipld-commits.mts).
    casMode = 'b2-501-check-then-write';
    const recheck = await transport.getObject(DEFAULT_B2_POINTER_KEY);
    trace.push({ step: 'pointer-501-recheck', method: 'GET', key: DEFAULT_B2_POINTER_KEY, status: recheck.status });
    const recheckCid = recheck.exists && recheck.bytes ? parseB2Pointer(recheck.bytes).indexCid : null;
    if (recheckCid !== prevIndexCid) {
      fail('b2-cas-conflict', `Pointer changed during 501 check-then-write (${String(recheckCid)} != ${String(prevIndexCid)})`);
    }
    const fallbackPut = await transport.putObject(DEFAULT_B2_POINTER_KEY, pointerBytes, { contentType: 'application/json' });
    trace.push({ step: 'pointer-501-put', method: 'PUT', key: DEFAULT_B2_POINTER_KEY, status: fallbackPut.status });
    if (!fallbackPut.ok) {
      fail('b2-pointer-put-failed', `HTTP ${fallbackPut.status} on 501 check-then-write pointer PUT`);
    }
  } else if (!condPut.ok) {
    fail('b2-pointer-put-failed', `HTTP ${condPut.status} on conditional pointer PUT`);
  }
  bytesUploaded += pointerBytes.length;

  const verifyPtr = await transport.getObject(DEFAULT_B2_POINTER_KEY);
  trace.push({ step: 'pointer-readback', method: 'GET', key: DEFAULT_B2_POINTER_KEY, status: verifyPtr.status });
  if (!verifyPtr.exists || !verifyPtr.bytes) {
    fail('b2-pointer-readback-missing', `Pointer ${DEFAULT_B2_POINTER_KEY} missing after PUT`);
  }
  const readbackPtr = parseB2Pointer(verifyPtr.bytes);
  if (readbackPtr.indexCid !== indexCid || (casMode === 'b2-501-check-then-write' && readbackPtr.writeId !== writeId)) {
    fail('b2-cas-conflict', `Pointer readback mismatch (${readbackPtr.indexCid} != ${indexCid})`);
  }

  return {
    carCid: params.carCid,
    carStatus,
    manifestCid: params.manifestCid,
    manifestStatus,
    indexCid,
    prevIndexCid,
    sequence: nextIndex.sequence,
    casMode,
    bytesUploaded,
    readbackVerified: true,
    httpTrace: trace,
  };
}

// ── End-to-End Single-Repo Sync to B2 ────────────────────────────────────────

export interface SyncRepoToB2Options {
  readonly repoFullName: string;
  readonly repoPath?: string;
  readonly optInOrgs?: readonly string[];
  readonly maxChainDepth?: number;
  readonly chunkBytes?: number;
  readonly execute?: boolean;
  readonly scratchDir?: string;
  readonly pushedAt?: string | null;
  readonly recordedAt?: string;
  readonly nekkoProjection?: NekkoProjection;
  readonly transport?: B2ObjectTransport;
  readonly credHandle?: string;
  readonly endpoint?: string;
  readonly bucket?: string;
  readonly prefix?: string;
  readonly env?: NodeJS.ProcessEnv;
}

export interface SyncRepoToB2Result {
  readonly ok: true;
  readonly mode: 'validate-only' | 'execute';
  readonly repoFullName: string;
  readonly action: 'plan' | 'skip' | 'full' | 'incremental';
  readonly plan: MirrorPlan;
  readonly bucket: string;
  readonly prefix: string;
  readonly carCid: string | null;
  readonly manifestCid: string | null;
  readonly indexCid: string | null;
  readonly prevIndexCid: string | null;
  readonly bundleBytes: number;
  readonly carBytes: number;
  readonly manifestBytes: number;
  readonly bytesUploaded: number;
  readonly casMode: 'conditional-etag' | 'b2-501-check-then-write' | null;
  readonly readbackVerified: boolean;
  readonly httpTrace: readonly B2HttpTraceEntry[];
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly piiExcluded: true;
  readonly inputsDigest: string;
  readonly receiptDigest: string;
}

function fetchGitHubPushedAtReadOnly(repoFullName: string): string | null {
  try {
    const out = execFileSync('gh', ['api', `repos/${repoFullName}`, '--jq', '.pushed_at'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    return isValidIsoTimestamp(out) ? out : null;
  } catch {
    return null;
  }
}

function bareCloneReadOnly(repoFullName: string, cloneUrl: string, destDir: string): void {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_QUARANTINE_PATH']) {
    delete env[k];
  }
  execFileSync(
    'git',
    ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', 'clone', '--bare', '--quiet', cloneUrl, destDir],
    {
      env,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  // Assert no remote push/mutation occurred; just verify repo is valid git dir.
  const check = runGitRaw(destDir, ['rev-parse', '--is-bare-repository']);
  if (check.status !== 0) {
    fail('git-bare-clone-invalid', `Bare clone of ${repoFullName} failed validation`);
  }
}

export async function syncRepoToB2(opts: SyncRepoToB2Options): Promise<SyncRepoToB2Result> {
  const execute = opts.execute === true;
  const cloneUrl = `https://github.com/${opts.repoFullName.trim()}.git`;
  const scope = assertMirrorScope({
    repoFullName: opts.repoFullName,
    cloneUrl,
    optInOrgs: opts.optInOrgs,
  });

  const bucket = validateB2Bucket(opts.bucket ?? opts.transport?.bucket ?? DEFAULT_B2_BUCKET);
  const prefix = validateB2Prefix(opts.prefix ?? opts.transport?.prefix ?? DEFAULT_B2_PREFIX);
  if (opts.endpoint) validateB2Endpoint(opts.endpoint);
  const maxChainDepth = opts.maxChainDepth ?? DEFAULT_MAX_CHAIN_DEPTH;

  if (!execute && !opts.transport && !opts.repoPath) {
    const plan: MirrorPlan = {
      action: 'full',
      reason: 'initial-snapshot',
      parentManifestCid: null,
      baseRefs: [],
      nextChainDepth: 1,
      headSha: '',
      refsDigest: '',
      defaultBranch: '',
    };
    const inputsDigest = sha256Json({
      mode: 'validate-only',
      repoFullName: scope.repoFullName,
      bucket,
      prefix,
      maxChainDepth,
    });
    const receiptDigest = sha256Json({
      ok: true,
      mode: 'validate-only',
      repoFullName: scope.repoFullName,
      bucket,
      prefix,
      bytesUploaded: 0,
      inputsDigest,
    });
    return {
      ok: true,
      mode: 'validate-only',
      repoFullName: scope.repoFullName,
      action: 'plan',
      plan,
      bucket,
      prefix,
      carCid: null,
      manifestCid: null,
      indexCid: null,
      prevIndexCid: null,
      bundleBytes: 0,
      carBytes: 0,
      manifestBytes: 0,
      bytesUploaded: 0,
      casMode: null,
      readbackVerified: false,
      httpTrace: [],
      b2BackedOnly: true,
      r2Used: false,
      piiExcluded: true,
      inputsDigest,
      receiptDigest,
    };
  }

  let transport: B2ObjectTransport | null = opts.transport ?? null;
  if (!transport && execute) {
    const creds = resolveB2MirrorCredentials({
      credHandle: opts.credHandle,
      endpoint: opts.endpoint,
      bucket,
      prefix,
      env: opts.env,
      requireWrite: true,
    });
    transport = createSigV4B2Transport(creds);
  }

  const scratchRoot = opts.scratchDir ? path.resolve(opts.scratchDir) : os.tmpdir();
  fs.mkdirSync(scratchRoot, { recursive: true, mode: 0o700 });
  const tmpDir = fs.mkdtempSync(path.join(scratchRoot, 'yataverse-b2-sync-'));
  try {
    let repoDir: string;
    let pushedAt: string | null = opts.pushedAt ?? null;
    if (opts.repoPath) {
      repoDir = path.resolve(opts.repoPath);
    } else {
      repoDir = path.join(tmpDir, 'repo.git');
      bareCloneReadOnly(scope.repoFullName, `https://github.com/${scope.repoFullName}.git`, repoDir);
      if (pushedAt === null) pushedAt = fetchGitHubPushedAtReadOnly(scope.repoFullName);
    }

    const currentState = inspectGitRepo(repoDir);
    const trace: B2HttpTraceEntry[] = [];
    let latestManifest: GitMirrorManifest | null = null;
    let latestManifestCid: string | null = null;
    let chainDepth = 0;
    let previousRefNames: readonly string[] = [];
    let prevIndexCid: string | null = null;

    if (transport) {
      const idxState = await readB2Index(transport, undefined, trace);
      prevIndexCid = idxState.indexCid;
      const entry = idxState.index?.repos[scope.repoFullName.toLowerCase()];
      if (entry) {
        latestManifestCid = entry.latestManifestCid;
        latestManifest = (await readB2Manifest(transport, entry.latestManifestCid, trace)).manifest;
        chainDepth = entry.chainDepth;
        previousRefNames = entry.lastRefNames;
      }
    }

    const isAncestor = latestManifest ? isGitAncestor(repoDir, latestManifest.headSha, currentState.headSha) : false;
    const plan = planMirrorSync({
      currentState,
      latestManifest,
      latestManifestCid,
      chainDepth,
      maxChainDepth,
      isAncestor,
      previousRefNames,
    });

    const inputsDigest = sha256Json({
      repoFullName: scope.repoFullName,
      headSha: currentState.headSha,
      refsDigest: currentState.refsDigest,
      latestManifestCid,
      prevIndexCid,
      bucket,
      prefix,
      maxChainDepth,
    });

    if (!execute) {
      const receiptDigest = sha256Json({
        ok: true,
        mode: 'validate-only',
        repoFullName: scope.repoFullName,
        plan,
        inputsDigest,
      });
      return {
        ok: true,
        mode: 'validate-only',
        repoFullName: scope.repoFullName,
        action: 'plan',
        plan,
        bucket,
        prefix,
        carCid: latestManifest?.carCid ?? null,
        manifestCid: latestManifestCid,
        indexCid: prevIndexCid,
        prevIndexCid,
        bundleBytes: 0,
        carBytes: 0,
        manifestBytes: 0,
        bytesUploaded: 0,
        casMode: null,
        readbackVerified: false,
        httpTrace: trace,
        b2BackedOnly: true,
        r2Used: false,
        piiExcluded: true,
        inputsDigest,
        receiptDigest,
      };
    }

    if (plan.action === 'skip') {
      const receiptDigest = sha256Json({
        ok: true,
        mode: 'execute',
        action: 'skip',
        repoFullName: scope.repoFullName,
        manifestCid: latestManifestCid,
        carCid: latestManifest?.carCid ?? null,
        inputsDigest,
      });
      return {
        ok: true,
        mode: 'execute',
        repoFullName: scope.repoFullName,
        action: 'skip',
        plan,
        bucket,
        prefix,
        carCid: latestManifest?.carCid ?? null,
        manifestCid: latestManifestCid,
        indexCid: prevIndexCid,
        prevIndexCid,
        bundleBytes: 0,
        carBytes: 0,
        manifestBytes: 0,
        bytesUploaded: 0,
        casMode: null,
        readbackVerified: true,
        httpTrace: trace,
        b2BackedOnly: true,
        r2Used: false,
        piiExcluded: true,
        inputsDigest,
        receiptDigest,
      };
    }

    const bundleFile = path.join(tmpDir, 'repo.bundle');
    let bundleKind: 'full' | 'incremental' = plan.action;
    let parentManifestCid = plan.parentManifestCid;
    let baseRefs: string[] = [...plan.baseRefs];
    let nextChainDepth = plan.nextChainDepth;

    const firstAttempt = createBundle(repoDir, bundleFile, bundleKind === 'incremental' ? baseRefs : []);
    if (!firstAttempt.ok) {
      if (bundleKind === 'incremental' && firstAttempt.empty) {
        const fallback = createBundle(repoDir, bundleFile, []);
        if (!fallback.ok) fail('git-bundle-create-failed', fallback.error);
        bundleKind = 'full';
        parentManifestCid = null;
        baseRefs = [];
        nextChainDepth = 1;
      } else {
        fail('git-bundle-create-failed', firstAttempt.error);
      }
    }

    const verifyRes = runGitRaw(repoDir, ['bundle', 'verify', bundleFile]);
    if (verifyRes.status !== 0) {
      fail('git-bundle-verify-failed', (verifyRes.stderr || verifyRes.stdout).trim());
    }

    const bundleBytes = new Uint8Array(fs.readFileSync(bundleFile));
    const packed = packBundleToCarV2(bundleBytes, { chunkBytes: opts.chunkBytes ?? DEFAULT_BUNDLE_CHUNK_BYTES });
    const recordedAt = opts.recordedAt ?? new Date().toISOString();
    const manifest: GitMirrorManifest = {
      schema: GIT_MIRROR_MANIFEST_SCHEMA,
      repoFullName: scope.repoFullName,
      org: scope.org,
      sourceOfTruth: 'github',
      bundleKind,
      parentManifestCid,
      headSha: currentState.headSha,
      defaultBranch: currentState.defaultBranch,
      refsDigest: currentState.refsDigest,
      baseRefs,
      bundleSha256: packed.bundleSha256,
      bundleBytes: packed.bundleBytes,
      carCid: packed.carCid,
      b2BackedOnly: true,
      r2Used: false,
      piiExcluded: true,
      recordedAt,
      optionalNekkoProjection: opts.nekkoProjection ?? defaultNekkoProjection(),
    };
    const encodedManifest = encodeGitMirrorManifest(manifest);

    // Local round-trip unpack verification before sending anything over HTTPS.
    unpackAndVerifyBundleFromCarV2(packed.carBytes, {
      carCid: packed.carCid,
      bundleSha256: packed.bundleSha256,
      bundleBytes: packed.bundleBytes,
    });

    const upload = await uploadSnapshotToB2(transport as B2ObjectTransport, {
      carCid: packed.carCid,
      carBytes: packed.carBytes,
      manifestCid: encodedManifest.cid,
      manifestBytes: encodedManifest.bytes,
      manifest: encodedManifest.manifest,
      chainDepth: nextChainDepth,
      lastRefNames: currentState.refs.map((r) => r.ref),
      pushedAt,
      updatedAt: recordedAt,
    });

    const effectivePlan: MirrorPlan = {
      ...plan,
      action: bundleKind,
      parentManifestCid,
      baseRefs,
      nextChainDepth,
    };
    const receiptDigest = sha256Json({
      ok: true,
      mode: 'execute',
      action: bundleKind,
      repoFullName: scope.repoFullName,
      carCid: upload.carCid,
      manifestCid: upload.manifestCid,
      indexCid: upload.indexCid,
      prevIndexCid: upload.prevIndexCid,
      casMode: upload.casMode,
      bytesUploaded: upload.bytesUploaded,
      inputsDigest,
    });

    return {
      ok: true,
      mode: 'execute',
      repoFullName: scope.repoFullName,
      action: bundleKind,
      plan: effectivePlan,
      bucket,
      prefix,
      carCid: upload.carCid,
      manifestCid: upload.manifestCid,
      indexCid: upload.indexCid,
      prevIndexCid: upload.prevIndexCid,
      bundleBytes: packed.bundleBytes,
      carBytes: packed.carBytes.length,
      manifestBytes: encodedManifest.bytes.length,
      bytesUploaded: upload.bytesUploaded,
      casMode: upload.casMode,
      readbackVerified: true,
      httpTrace: [...trace, ...upload.httpTrace],
      b2BackedOnly: true,
      r2Used: false,
      piiExcluded: true,
      inputsDigest,
      receiptDigest,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
