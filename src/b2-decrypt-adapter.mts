// B2 decryption adapter for private snapshot-v2 and wrapped transport chunks.
//
// Topology: the Mac issues queries, VKE runs processing jobs, B2 stores
// ciphertext only. This module is the single decryption point on the
// key-holding side:
//
//   Ayatori materializer / Ontology SQL
//     -> B2DecryptedBlockStore.get(plaintextCid)
//       -> PrivateSnapshotV2Reader.getPlaintextBlock()  (snapshot-v2 pages)
//       -> openSealedChunkWrapped()                     (transport chunks)
//         -> AsyncCarV2Reader over B2 HTTP Range, or B2 block GET
//
// Invariants:
//
// - Ciphertext blocks are fetched by CID and verified by CID before any
//   decryption attempt (verifyBlock inside the readers).
// - Decryption is lazy and per-block: a query touches only the pages it
//   needs. Nothing decrypts the whole archive up front.
// - The server-side view (openPrivateSnapshotServerView) is exposed for
//   gateways that must serve ciphertext without holding keys. Ordered
//   range queries against it fail closed.
// - Key material never leaves the key-holding process. VKE jobs receive
//   only the wrapped page key envelope from snapshot-keys.mts.
//
// Runtime: Node 22+. The snapshot-v2 readers themselves are
// runtime-neutral; this adapter adds node fetch and SigV4 B2 access.

import { verifyBlock } from './cid.mts';
import { signV4, regionFromEndpoint, sha256Hex } from './sigv4.mts';
import { loadB2GatewayOpts, openSealedChunkWrapped, type B2DirectOpts } from './torrent-peer-sync.mts';
import type { IpldBlockStore } from './ayatori-foundry/ipld-commits.mts';
import {
  InstrumentedAsyncRangeReader,
  createHttpRangeReader,
  openPrivateSnapshotV2,

  executePrivateSnapshotV2Sql,
  type PrivateSnapshotV2Reader,
} from './snapshot-v2/index.mts';
import type { AsyncRangeReader } from './snapshot-v2/carv2.mts';

export class B2DecryptAdapterError extends Error {
  code: string;
  constructor(code: string, detail?: string) {
    super(detail ? code + ': ' + detail : code);
    this.name = 'B2DecryptAdapterError';
    this.code = code;
}
}

const bad = (code: string, detail?: string): never => { throw new B2DecryptAdapterError(code, detail); };

export interface B2PackLocator {
  /** Public CID of the CARv2 pack object stored on B2. */
  readonly packCid: string;
  /** Total CARv2 archive bytes, learned from HEAD when omitted. */
  readonly packBytes?: number;
}

export interface B2DecryptAdapterOptions {
  readonly pageKeyBytes32: Uint8Array;
  readonly b2?: B2DirectOpts;
  readonly fetchFn?: typeof fetch;
  readonly signedUrlFn?: (packCid: string, offset: number, length: number) => Promise<{ url: string; headers?: Record<string, string> }> | { url: string; headers?: Record<string, string> };
  /** Cache decrypted plaintext blocks in memory (bounded by caller policy). */
  readonly cachePlaintext?: boolean;
  readonly timeoutMs?: number;
}

const SAFE_B2_BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const B2_S3_HOST_RE = /^s3\.[a-z0-9-]+\.backblazeb2\.com$/;

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }
  if (host.includes(':')) {
    if (host === '::' || host === '::1' || /^[0:]+$/.test(host) || /^(?:0{1,4}:){7}0{0,3}1$/.test(host)) {
      return true;
    }
    if (host.startsWith('::ffff:') || /^(?:0{1,4}:){5}ffff:/.test(host)) return true;
    if (/^f[cd][0-9a-f]{2}:/.test(host)) return true;
    if (/^fe[89ab][0-9a-f]:/.test(host)) return true;
    if (/^ff[0-9a-f]{2}:/.test(host)) return true;
    if (host.startsWith('64:ff9b:') || host.startsWith('100::')) return true;
    return false;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true;
  return false;
}

function validateB2AdapterEndpoint(endpoint: string, bucket: string, prefix: string): void {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    bad('b2-endpoint-invalid', endpoint);
  }
  if (url.protocol !== 'https:') bad('b2-endpoint-forbidden', 'B2 endpoint must use https:');
  if (url.username !== '' || url.password !== '') bad('b2-endpoint-forbidden', 'embedded credentials forbidden');
  const host = url.hostname.toLowerCase();
  if (host.includes('r2.cloudflarestorage.com') || host.includes('.r2.')) {
    bad('b2-endpoint-forbidden', 'R2 endpoint forbidden');
  }
  if (host.includes('gftd')) bad('b2-endpoint-forbidden', 'forbidden host');
  if (isPrivateOrLoopbackHost(host)) bad('b2-endpoint-forbidden', 'private/loopback/metadata host refused');
  if (!B2_S3_HOST_RE.test(host)) bad('b2-endpoint-invalid', 'must match s3.<region>.backblazeb2.com');
  if (!SAFE_B2_BUCKET_RE.test(bucket)) bad('b2-endpoint-invalid', 'invalid bucket name');
  if (
    prefix !== '' &&
    (prefix.startsWith('/') || prefix.includes('..') || prefix.includes('@') || prefix.includes('?') || prefix.includes('#') || /[\u0000-\u001f\u007f]/.test(prefix))
  ) {
    bad('b2-endpoint-invalid', 'unsafe prefix');
  }
}

function resolveB2Opts(opts?: B2DirectOpts): Required<Pick<B2DirectOpts, 'endpoint' | 'bucket' | 'prefix' | 'keyId' | 'secret' | 'region'>> {
  const loaded = opts?.keyId && opts?.secret ? opts : { ...loadB2GatewayOpts(), ...(opts ?? {}) };
  const endpoint = loaded.endpoint ?? 'https://s3.us-west-004.backblazeb2.com';
  const bucket = loaded.bucket ?? 'yataverse-blocks';
  const prefix = loaded.prefix ?? 'ipld/';
  validateB2AdapterEndpoint(endpoint, bucket, prefix);
  const keyId = loaded.keyId ?? '';
  const secret = loaded.secret ?? '';
  const region = loaded.region ?? regionFromEndpoint(endpoint) ?? undefined;
  if (!keyId || !secret || !region) bad('b2-credentials-incomplete');
  return { endpoint, bucket, prefix, keyId, secret, region: region as string };
}

function objectUrl(opts: { endpoint: string; bucket: string; prefix: string }, key: string): string {
  const base = opts.endpoint.endsWith('/') ? opts.endpoint.slice(0, -1) : opts.endpoint;
  return base + '/' + opts.bucket + '/' + opts.prefix + key;
}

/**
 * Range reader over a B2-stored CARv2 pack using SigV4-signed GET Range
 * requests, or over a caller-provided signed-URL function (gateway route).
 * Reads only requested byte ranges; the CAR index remains an untrusted
 * transport hint and every block is CID-verified by the CAR reader.
 */
export function createB2PackRangeReader(
  locator: B2PackLocator,
  options: B2DecryptAdapterOptions,
  packBytes: number,
): InstrumentedAsyncRangeReader {
  if (!Number.isInteger(packBytes) || packBytes <= 0) bad('b2-pack-size-invalid', String(packBytes));
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const signed = options.signedUrlFn;
  const b2 = signed ? null : resolveB2Opts(options.b2);
  const reader: AsyncRangeReader = {
    get size(): number { return packBytes; },
    async readRange(offset: number, length: number): Promise<Uint8Array> {
      if (offset < 0 || length < 0 || offset > packBytes) {
        bad('b2-range-out-of-bounds', 'offset=' + offset + ' length=' + length + ' size=' + packBytes);
      }
      if (length === 0) return new Uint8Array(0);
      const endInclusive = Math.min(packBytes - 1, offset + length - 1);
      const range = 'bytes=' + offset + '-' + endInclusive;
      let url: string;
      let headers: Record<string, string>;
      if (signed) {
        const s = await signed(locator.packCid, offset, length);
        url = s.url;
        headers = { ...(s.headers ?? {}), Range: range };
      } else {
        url = objectUrl(b2 as { endpoint: string; bucket: string; prefix: string }, 'snapshot-v2-private-packs/' + locator.packCid);
        headers = signV4({
          method: 'GET', url,
          headers: { Range: range },
          payloadHash: sha256Hex(new Uint8Array(0)),
          keyId: (b2 as { keyId: string }).keyId,
          secret: (b2 as { secret: string }).secret,
          region: (b2 as { region: string }).region,
        }) as Record<string, string>;
        headers.range = range;
        
      }
      const res = await fetchFn(url, { method: 'GET', headers, signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
      if (!res.ok && res.status !== 206) bad('b2-range-failed', 'HTTP ' + res.status + ' for ' + locator.packCid);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const expected = endInclusive - offset + 1;
      if (res.status === 200 && bytes.length >= offset + expected) {
        return bytes.subarray(offset, offset + expected);
      }
      if (bytes.length !== expected) {
        bad('b2-range-length-mismatch', 'expected ' + expected + ' got ' + bytes.length);
      }
      return bytes;
    },
  };
  return new InstrumentedAsyncRangeReader(reader);
}

/** HEAD a B2 pack object and return its byte length. */
export async function headB2PackBytes(locator: B2PackLocator, options: B2DecryptAdapterOptions): Promise<number> {
  if (locator.packBytes !== undefined) return locator.packBytes;
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const b2 = resolveB2Opts(options.b2);
  const url = objectUrl(b2, 'snapshot-v2-private-packs/' + locator.packCid);
  const headers = signV4({
    method: 'HEAD', url, headers: {},
    payloadHash: sha256Hex(new Uint8Array(0)),
    keyId: b2.keyId, secret: b2.secret, region: b2.region,
  }) as Record<string, string>;
  const res = await fetchFn(url, { method: 'HEAD', headers, signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
  if (!res.ok) bad('b2-head-failed', 'HTTP ' + res.status + ' for ' + locator.packCid);
  const len = Number(res.headers.get('content-length') ?? '0');
  if (!Number.isInteger(len) || len <= 0) bad('b2-head-length-invalid', locator.packCid);
  return len;
}

export interface B2PrivateSnapshotHandle {
  readonly reader: PrivateSnapshotV2Reader;
  readonly manifestCid: string;
  readonly rangeReader: InstrumentedAsyncRangeReader;
  readonly executeSql: (sql: string, opts?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  readonly blockStore: IpldBlockStore;
  readonly stats: () => ReturnType<PrivateSnapshotV2Reader['readStats']>;
}

/**
 * Open a private snapshot-v2 pack stored on B2 for key-holding queries.
 * Opens only manifest + private directory up front; pages decrypt lazily
 * as queries touch them.
 */
export async function openB2PrivateSnapshot(
  locator: B2PackLocator,
  options: B2DecryptAdapterOptions,
): Promise<B2PrivateSnapshotHandle> {
  if (options.pageKeyBytes32.length !== 32) bad('snapshot-key-length');
  const packBytes = await headB2PackBytes(locator, options);
  const rangeReader = createB2PackRangeReader(locator, options, packBytes);
  const reader = await openPrivateSnapshotV2(rangeReader, options.pageKeyBytes32, {
    cacheDecryptedPages: options.cachePlaintext ?? true,
  });
  if (reader.manifestCid !== locator.packCid) {
    bad('b2-pack-cid-mismatch', `expected ${locator.packCid}, got ${reader.manifestCid}`);
  }
  const plaintextCache = new Map<string, Uint8Array>();
  const blockStore: IpldBlockStore = {
    async put(): Promise<void> {
      bad('b2-decrypt-store-read-only', 'decryption adapter never writes plaintext to B2');
    },
    async get(cid: string): Promise<Uint8Array | null> {
      const cached = plaintextCache.get(cid);
      if (cached) return cached.slice();
      try {
        const plain = await reader.getPlaintextBlock(cid);
        if (options.cachePlaintext ?? true) plaintextCache.set(cid, plain.slice());
        return plain;
      } catch (e) {
        const code = (e as { code?: string }).code ?? '';
        if (code === ':block/missing') return null;
        throw e;
      }
    },
    async has(cid: string): Promise<boolean> {
      return (await this.get(cid)) !== null;
    },
  };
  return {
    reader,
    manifestCid: reader.manifestCid,
    rangeReader,
    blockStore,
    async executeSql(sql: string, opts: Record<string, unknown> = {}) {
      const res = await executePrivateSnapshotV2Sql(rangeReader, options.pageKeyBytes32, sql, opts as never);
      if (res.manifestCid !== locator.packCid) {
        bad('b2-pack-cid-mismatch', `expected ${locator.packCid}, got ${res.manifestCid}`);
      }
      return res;
    },
    stats: (): ReturnType<PrivateSnapshotV2Reader['readStats']> => reader.readStats(),
  };
}

export interface B2TransportChunkOptions {
  readonly recipientPrivateKeyBytes32: Uint8Array;
  readonly b2?: B2DirectOpts;
  readonly fetchFn?: typeof fetch;
  readonly timeoutMs?: number;
}

/** Fetch one wrapped transport chunk block from B2 and decrypt it in memory. */
export async function fetchAndOpenWrappedChunkFromB2(
  blockCid: string,
  options: B2TransportChunkOptions,
): Promise<Uint8Array> {
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const b2 = resolveB2Opts(options.b2);
  const url = objectUrl(b2, blockCid);
  const headers = signV4({
    method: 'GET', url, headers: {},
    payloadHash: sha256Hex(new Uint8Array(0)),
    keyId: b2.keyId, secret: b2.secret, region: b2.region,
  }) as Record<string, string>;
  const res = await fetchFn(url, { method: 'GET', headers, signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
  if (res.status === 404) bad('b2-block-missing', blockCid);
  if (!res.ok) bad('b2-get-failed', 'HTTP ' + res.status + ' for ' + blockCid);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!verifyBlock(blockCid, bytes)) bad('b2-block-cid-mismatch', blockCid);
  return openSealedChunkWrapped(options.recipientPrivateKeyBytes32, bytes, blockCid);
}


