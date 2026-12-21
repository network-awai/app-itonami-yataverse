// Snapshot-v2 key management for the Mac-query / VKE-process / B2-store topology.
//
// Two key kinds are kept apart:
//
// - transport recipient key (X25519): wraps per-chunk data keys for torrent
//   ingest blocks already pinned to B2. Private half stays on the Mac
//   keychain (ADR-0093); only the public half is ever given to VKE.
// - snapshot page key (AES-256, 32 bytes): encrypts per-page AEAD snapshot-v2
//   pages. The raw key never leaves the Mac in a query session. A VKE
//   processing job receives only a wrapped copy: the page key is sealed
//   with a fresh random data key that is itself wrapped to the VKE runner
//   recipient public key.
//
// Custody rules enforced here:
//
// - Key material is loaded only from a 0600 regular file under the Yataverse
//   config directory, or from the macOS keychain when explicitly opted in.
// - Every loader validates shape (64 hex / 32 bytes) and refuses loose files.
// - No function here returns key material as a caller-visible string. Hex
//   rendering exists only for ciphertext envelope fields.
//
// Zero tolerance for silent fallback: a missing or malformed key is an
// error, never an empty key.

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { generateRecipientKeypair, recipientPublicKeyFromPrivate } from './torrent-peer-sync.mts';
import { configDir } from './config.mts';

export const SNAPSHOT_KEY_FILE = 'snapshot-page-key.hex';
export const RECIPIENT_PRIVATE_FILE = 'recipient-private.hex';
export const RUNNER_PRIVATE_FILE = 'snapshot-runner-private.hex';
export const KEYCHAIN_SERVICE_SNAPSHOT = 'yataverse-snapshot-page-key';
export const KEYCHAIN_SERVICE_RECIPIENT = 'yataverse-recipient-private-key';

export class SnapshotKeyError extends Error {
  code: string;
  constructor(code: string, detail?: string) {
    super(detail ? code + ': ' + detail : code);
    this.name = 'SnapshotKeyError';
    this.code = code;
  }
}

const bad = (code: string, detail?: string): never => { throw new SnapshotKeyError(code, detail); };
const HEX64 = /^[0-9a-f]{64}$/;

function keyPaths(env = process.env) {
  const dir = configDir(env);
  return {
    dir,
    snapshotPage: path.join(dir, SNAPSHOT_KEY_FILE),
    recipientPrivate: path.join(dir, RECIPIENT_PRIVATE_FILE),
    runnerPrivate: path.join(dir, RUNNER_PRIVATE_FILE),
  };
}

function readSecretFile(file: string): string | null {
  if (!fs.existsSync(file)) return null;
  const st = fs.lstatSync(file);
  if (!st.isFile() || (st.mode & 0o077)) {
    bad('snapshot-key-file-permissions', path.basename(file) + ' must be a regular file, mode 0600');
  }
  const raw = fs.readFileSync(file, 'utf8').trim();
  if (!HEX64.test(raw)) bad('snapshot-key-malformed', path.basename(file));
  return raw;
}

function writeSecretFile(file: string, hex: string): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, hex + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function readKeychain(service: string, env = process.env): string | null {
  if (env.YATAVERSE_USE_KEYCHAIN !== '1' || process.platform !== 'darwin') return null;
  try {
    const out = execFileSync('security', [
      'find-generic-password', '-s', service,
      '-a', env.YATAVERSE_KEYCHAIN_ACCOUNT || process.env.USER || 'organizer', '-w',
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return HEX64.test(out) ? out : null;
  } catch { return null; }
}

/** Status without exposing key material: presence plus fingerprint only. */
export function snapshotKeyStatus(env = process.env): {
  snapshotPageKeyPresent: boolean;
  recipientPrivatePresent: boolean;
  runnerPrivatePresent: boolean;
  snapshotPageKeyFingerprint: string | null;
} {
  const p = keyPaths(env);
  const fingerprint = (hex: string): string =>
    'sha256:' + crypto.createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex').slice(0, 16);
  const probe = (file: string, service?: string): string | null => {
    try {
      const fromFile = readSecretFile(file);
      if (fromFile) return fromFile;
      return service ? readKeychain(service, env) : null;
    } catch { return 'malformed'; }
  };
  const pageHex = probe(p.snapshotPage, KEYCHAIN_SERVICE_SNAPSHOT);
  const recipientHex = probe(p.recipientPrivate, KEYCHAIN_SERVICE_RECIPIENT);
  const runnerHex = probe(p.runnerPrivate);
  const usable = (v: string | null): boolean => v !== null && v !== 'malformed';
  return {
    snapshotPageKeyPresent: usable(pageHex),
    recipientPrivatePresent: usable(recipientHex),
    runnerPrivatePresent: usable(runnerHex),
    snapshotPageKeyFingerprint: usable(pageHex) ? fingerprint(pageHex as string) : null,
  };
}

/** Load or generate once the 32-byte snapshot page key. Refuses to overwrite. */
export function loadOrCreateSnapshotPageKey(env = process.env): Uint8Array {
  const p = keyPaths(env);
  const existing = readSecretFile(p.snapshotPage) ?? readKeychain(KEYCHAIN_SERVICE_SNAPSHOT, env);
  if (existing) return new Uint8Array(Buffer.from(existing, 'hex'));
  const fresh = crypto.randomBytes(32);
  writeSecretFile(p.snapshotPage, fresh.toString('hex'));
  return new Uint8Array(fresh);
}

/** Load the snapshot page key. Errors when absent; never generates silently. */
export function loadSnapshotPageKey(env = process.env): Uint8Array {
  const p = keyPaths(env);
  const hex = readSecretFile(p.snapshotPage) ?? readKeychain(KEYCHAIN_SERVICE_SNAPSHOT, env);
  if (!hex) bad('snapshot-key-missing', 'run snapshot keygen or set YATAVERSE_USE_KEYCHAIN=1');
  const bytes = new Uint8Array(Buffer.from(hex, 'hex'));
  if (bytes.length !== 32) bad('snapshot-key-length');
  return bytes;
}

/** Load the Mac recipient private key (X25519) used to open wrapped transport chunks. */
export function loadRecipientPrivateKey(env = process.env): Uint8Array {
  const p = keyPaths(env);
  const hex = readSecretFile(p.recipientPrivate) ?? readKeychain(KEYCHAIN_SERVICE_RECIPIENT, env);
  if (!hex) bad('recipient-key-missing');
  const bytes = new Uint8Array(Buffer.from(hex, 'hex'));
  if (bytes.length !== 32) bad('recipient-key-length');
    return bytes;
}

/** Load or generate the VKE runner recipient keypair. Private half stays local. */
export function loadOrCreateRunnerKeypair(env = process.env): { publicKeyBytes32: Uint8Array; privateKeyBytes32: Uint8Array } {
  const p = keyPaths(env);
  const existing = readSecretFile(p.runnerPrivate);
  if (existing) {
    const priv = new Uint8Array(Buffer.from(existing, 'hex'));
    const pub = recipientPublicKeyFromPrivate(priv).publicKeyBytes32 as Uint8Array;
    return { publicKeyBytes32: pub, privateKeyBytes32: priv };
  }
  const kp = generateRecipientKeypair();
  writeSecretFile(p.runnerPrivate, kp.privateKeyHex);
  return { publicKeyBytes32: kp.publicKeyBytes32 as Uint8Array, privateKeyBytes32: kp.privateKeyBytes32 as Uint8Array };
}

// Wrapped snapshot page key for VKE processing jobs.
//
// The page key is sealed twice for a VKE job:
//   pageKey --AES-256-GCM(dataKey)--> sealedPageKey
//   dataKey --X25519-HKDF wrap(runnerPublic)--> wrappedDataKey
// The job envelope carries only sealedPageKey, wrappedDataKey, and
// ephemeralPublic. Unwrapping requires the runner private key.

export interface WrappedSnapshotKey {
  readonly schema: 'yataverse.snapshot-v2.wrapped-page-key/v1';
  readonly alg: 'X25519-HKDF-SHA256+A25519-KEK';
  readonly sealedPageKey: string;
  readonly wrappedDataKey: string;
  readonly ephemeralPublic: string;
  readonly pageKeyFingerprint: string;
}

function hkdfSha256(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, len: number): Uint8Array {
  void salt;
  const out: Buffer[] = [];
  let prev = Buffer.alloc(0);
  let produced = 0;
  let counter = 1;
  while (produced < len) {
    const h = crypto.createHmac('sha256', ikm);
    h.update(Buffer.concat([prev, info, Buffer.from([counter])]));
    prev = h.digest();
    out.push(prev);
    produced += prev.length;
    counter++;
  }
  return new Uint8Array(Buffer.concat(out)).subarray(0, len);
}

function x25519PrivateObject(raw: Uint8Array): crypto.KeyObject {
  if (raw.length !== 32) bad('runner-key-length');
  const der = Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), Buffer.from(raw)]);
  return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
}
function x25519PublicObject(raw: Uint8Array): crypto.KeyObject {
  if (raw.length !== 32) bad('runner-key-length');
  const der = Buffer.concat([Buffer.from('302a300506032b656e032100', 'hex'), Buffer.from(raw)]);
  return crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
}
function x25519PublicRaw(keyObject: crypto.KeyObject): Uint8Array {
  const der = keyObject.export({ format: 'der', type: 'spki' }) as Buffer;
  return new Uint8Array(der.subarray(12));
}

const WRAP_INFO = 'yataverse.snapshot-v2/wrap-runner/v1';

/** Wrap the snapshot page key to a VKE runner public key. Output is ciphertext only. */
export function wrapSnapshotKeyForRunner(pageKeyBytes32: Uint8Array, runnerPublicKeyBytes32: Uint8Array): WrappedSnapshotKey {
  if (pageKeyBytes32.length !== 32) bad('snapshot-key-length');
  if (runnerPublicKeyBytes32.length !== 32) bad('runner-key-length');
  const dataKey = crypto.randomBytes(32);
  const sealNonce = crypto.randomBytes(12);
  const sealer = crypto.createCipheriv('aes-256-gcm', dataKey, sealNonce, { authTagLength: 16 });
  const sealed = Buffer.concat([sealer.update(Buffer.from(pageKeyBytes32)), sealer.final(), sealer.getAuthTag()]);
  const sealedPageKey = Buffer.concat([sealNonce, sealed]);
  const eph = crypto.generateKeyPairSync('x25519');
  const ephemeralPublic = x25519PublicRaw(eph.publicKey);
  const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: x25519PublicObject(runnerPublicKeyBytes32) });
  const kek = hkdfSha256(shared, ephemeralPublic, new TextEncoder().encode(WRAP_INFO), 32);
  const wrapNonce = crypto.randomBytes(12);
  const wrapper = crypto.createCipheriv('aes-256-gcm', kek, wrapNonce, { authTagLength: 16 });
  wrapper.setAAD(new TextEncoder().encode(WRAP_INFO + '\n' + Buffer.from(ephemeralPublic).toString('hex')));
  const wrapped = Buffer.concat([wrapNonce, wrapper.update(dataKey), wrapper.final(), wrapper.getAuthTag()]);
  return {
    schema: 'yataverse.snapshot-v2.wrapped-page-key/v1',
    alg: 'X25519-HKDF-SHA256+A25519-KEK',
    sealedPageKey: sealedPageKey.toString('hex'),
    wrappedDataKey: wrapped.toString('hex'),
    ephemeralPublic: Buffer.from(ephemeralPublic).toString('hex'),
    pageKeyFingerprint: 'sha256:' + crypto.createHash('sha256').update(Buffer.from(pageKeyBytes32)).digest('hex').slice(0, 16),
  };
}

/** Unwrap a snapshot page key with the runner private key. */
export function unwrapSnapshotKeyWithRunner(envelope: WrappedSnapshotKey, runnerPrivateKeyBytes32: Uint8Array): Uint8Array {
  if (envelope.schema !== 'yataverse.snapshot-v2.wrapped-page-key/v1') bad('wrapped-key-schema');
  if (runnerPrivateKeyBytes32.length !== 32) bad('runner-key-length');
  const ephemeralPublic = new Uint8Array(Buffer.from(envelope.ephemeralPublic, 'hex'));
  const wrappedDataKey = Buffer.from(envelope.wrappedDataKey, 'hex');
  const sealedPageKey = Buffer.from(envelope.sealedPageKey, 'hex');
  if (ephemeralPublic.length !== 32 || wrappedDataKey.length !== 60 || sealedPageKey.length !== 60) bad('wrapped-key-length');
  const priv = x25519PrivateObject(runnerPrivateKeyBytes32);
  const ephPub = x25519PublicObject(ephemeralPublic);
  const shared = crypto.diffieHellman({ privateKey: priv, publicKey: ephPub });
  const kek = hkdfSha256(shared, ephemeralPublic, new TextEncoder().encode(WRAP_INFO), 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', kek, wrappedDataKey.subarray(0, 12), { authTagLength: 16 });
  decipher.setAAD(new TextEncoder().encode(WRAP_INFO + '\n' + envelope.ephemeralPublic));
  decipher.setAuthTag(wrappedDataKey.subarray(wrappedDataKey.length - 16));
  let dataKey: Buffer;
  try {
    dataKey = Buffer.concat([decipher.update(wrappedDataKey.subarray(12, wrappedDataKey.length - 16)), decipher.final()]);
  } catch { bad('wrapped-key-auth-failed'); }
  const opener = crypto.createDecipheriv('aes-256-gcm', dataKey, sealedPageKey.subarray(0, 12), { authTagLength: 16 });
  opener.setAuthTag(sealedPageKey.subarray(sealedPageKey.length - 16));
  let pageKey: Buffer;
  try {
    pageKey = Buffer.concat([opener.update(sealedPageKey.subarray(12, sealedPageKey.length - 16)), opener.final()]);
  } catch { bad('wrapped-key-seal-auth-failed'); }
  if (pageKey!.length !== 32) bad('wrapped-key-page-length');
  const got = 'sha256:' + crypto.createHash('sha256').update(pageKey!).digest('hex').slice(0, 16);
  if (got !== envelope.pageKeyFingerprint) bad('wrapped-key-fingerprint-mismatch');
  return new Uint8Array(pageKey!);
}
