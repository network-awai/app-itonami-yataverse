// Backblaze B2-only full-payload persistence for collector payloads (AWAI-4607).
// Winner a-b2-cas-plus-sql-body-and-ref: raw payload bytes are content-addressed
// blocks at the B2-backed /ipfs/<cid> paths; larger payloads ride a deterministic
// chunk manifest block. This module never touches Cloudflare R2 (r2Used: false).
import { CODEC_DAG_CBOR, CODEC_RAW, parseCid, rawCid, verifyBlock } from '../../src/cid.mts';
import { encodeDagCbor, decodeDagCbor } from '../../src/dag-cbor.mts';
import { byteRange } from '../../src/osdk/byte-range.mts';
import { B2RangeReader } from './b2-range.mts';
import type { B2RangeAdapter } from './b2-range.mts';

export const B2_PAYLOAD_VERSION = 'b2-payload/v1' as const;
export const B2_PAYLOAD_CHUNK_BYTES = 1_048_576;
export const B2_PAYLOAD_MAX_BYTES = 64 * 1024 * 1024;
export const B2_PAYLOAD_MAX_CHUNKS = 128;

export type B2PayloadContentKind = 'pdf' | 'jpeg' | 'json' | 'html' | 'text' | 'binary';

// Collector retention gate (AWAI-4607 / AWAI-3618): the body may be kept in owned
// Backblaze B2 only when commercial use is allowed and the licence is verified.
// Omitting payloadRetentionMode keeps the metadata-only default (fullTextBytesHeld=0).
export type B2PayloadRetentionMode = 'metadata-only' | 'commercial-ok-body';

export interface B2PayloadRetentionInput {
  payloadRetentionMode?: B2PayloadRetentionMode;
  commercialOk?: boolean;
  licenseVerified?: boolean;
}

export function resolveB2PayloadRetention(input: B2PayloadRetentionInput = {}): {
  payloadRetentionMode: B2PayloadRetentionMode;
  commercialOk: boolean;
  licenseVerified: boolean;
  bodyRetained: boolean;
  fullTextBytesHeld: number;
  piiExcluded: true;
} {
  const mode = input.payloadRetentionMode ?? 'metadata-only';
  const commercialOk = input.commercialOk === true;
  const licenseVerified = input.licenseVerified === true;
  const bodyRetained = mode === 'commercial-ok-body' && commercialOk && licenseVerified;
  return {
    payloadRetentionMode: mode,
    commercialOk,
    licenseVerified,
    bodyRetained,
    fullTextBytesHeld: bodyRetained ? 1 : 0,
    piiExcluded: true,
  };
}

export interface B2BlockStore {
  get(cid: string): Promise<Response>;
  put(cid: string, bytes: Uint8Array, digestHex?: string): Promise<Response>;
}

export interface B2PayloadManifest {
  v: 1;
  kind: 'b2-payload-manifest';
  payloadCid: string;
  contentType: string;
  byteLength: number;
  sha256: string;
  chunks: { cid: string; byteLength: number }[];
}

export interface B2PayloadRecord {
  payloadCid: string;
  manifestCid?: string;
  contentType: string;
  contentKind: B2PayloadContentKind;
  byteLength: number;
  sha256: string;
  chunks: string[];
  path: string;
  payloadRetentionMode: B2PayloadRetentionMode;
  commercialOk: boolean;
  licenseVerified: boolean;
  bodyRetained: boolean;
  fullTextBytesHeld: number;
  piiExcluded: true;
  b2BackedOnly: true;
  r2Used: false;
}

export class B2PayloadError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, detail = '') {
    super(detail ? code + ': ' + detail : code);
    this.name = 'B2PayloadError';
    this.status = status;
    this.code = code;
  }
}

function fail(status: number, code: string, detail = ''): never {
  throw new B2PayloadError(status, code, detail);
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return hex(new Uint8Array(digest));
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

export function detectB2PayloadContentKind(bytes: Uint8Array): B2PayloadContentKind {
  if (bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) return 'pdf';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  let text: string;
  try { text = utf8.decode(bytes); } catch { return 'binary'; }
  const trimmed = text.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { JSON.parse(text); return 'json'; } catch { /* fall through */ }
  }
  if (/^<!doctype html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) return 'html';
  return 'text';
}

export function sniffB2PayloadContentType(bytes: Uint8Array, declared?: string): string {
  const kind = detectB2PayloadContentKind(bytes);
  if (kind === 'pdf') return 'application/pdf';
  if (kind === 'jpeg') return 'image/jpeg';
  if (kind === 'json') return 'application/json';
  if (kind === 'html') return 'text/html; charset=utf-8';
  if (kind === 'text') return 'text/plain; charset=utf-8';
  if (declared && shownMimeMatches(bytes, declared)) return declared;
  return 'application/octet-stream';
}

function shownMimeMatches(bytes: Uint8Array, declared: string): boolean {
  const kind = detectB2PayloadContentKind(bytes);
  const mime = declared.split(';', 1)[0].trim().toLowerCase();
  if (kind === 'pdf') return mime === 'application/pdf';
  if (kind === 'jpeg') return mime === 'image/jpeg';
  if (kind === 'json') return mime === 'application/json';
  if (kind === 'html') return mime === 'text/html';
  return false;
}

function chunkBytes(bytes: Uint8Array, chunkSize: number): Uint8Array[] {
  if (bytes.length === 0) return [new Uint8Array(0)];
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) out.push(bytes.subarray(i, Math.min(bytes.length, i + chunkSize)));
  return out;
}

async function readResponseBytes(res: Response, code: string): Promise<Uint8Array> {
  if (res.status === 404) fail(404, 'b2-payload-not-found');
  if (res.status !== 200) fail(502, code, 'HTTP ' + res.status);
  return new Uint8Array(await res.arrayBuffer());
}

async function putVerified(store: B2BlockStore, cid: string, bytes: Uint8Array): Promise<void> {
  const parsed = parseCid(cid);
  if (!parsed) fail(400, 'b2-payload-bad-cid', cid);
  const res = await store.put(cid, bytes, hex(parsed.digest));
  if (res.status !== 200 && res.status !== 201) fail(502, 'b2-payload-put-failed', 'HTTP ' + res.status);
}

export async function putB2Payload(
  store: B2BlockStore,
  bytes: Uint8Array,
  options: { contentType?: string; chunkBytes?: number; maxBytes?: number } & B2PayloadRetentionInput = {},
): Promise<B2PayloadRecord> {
  const retention = resolveB2PayloadRetention(options);
  if (!retention.bodyRetained) {
    fail(403, 'b2-payload-body-retention-refused', 'commercial-ok-body requires commercialOk=true and licenseVerified=true');
  }
  const maxBytes = options.maxBytes ?? B2_PAYLOAD_MAX_BYTES;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) fail(400, 'b2-payload-invalid-limit');
  if (bytes.length > maxBytes) fail(413, 'b2-payload-too-large', String(bytes.length));
  const chunkSize = options.chunkBytes ?? B2_PAYLOAD_CHUNK_BYTES;
  if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0 || chunkSize > B2_PAYLOAD_MAX_BYTES) fail(400, 'b2-payload-invalid-chunk-size');
  const sha256 = await sha256Hex(bytes);
  const payloadCid = rawCid(bytes);
  const contentType = sniffB2PayloadContentType(bytes, options.contentType);
  const chunks = chunkBytes(bytes, chunkSize);
  if (chunks.length > B2_PAYLOAD_MAX_CHUNKS) fail(413, 'b2-payload-too-many-chunks', String(chunks.length));
  let manifestCid: string | undefined;
  if (chunks.length === 1) {
    await putVerified(store, payloadCid, bytes);
  } else {
    const parts: { cid: string; byteLength: number }[] = [];
    for (const chunk of chunks) {
      const cid = rawCid(chunk);
      await putVerified(store, cid, chunk);
      parts.push({ cid, byteLength: chunk.length });
    }
    const manifest: B2PayloadManifest = { v: 1, kind: 'b2-payload-manifest', payloadCid, contentType, byteLength: bytes.length, sha256, chunks: parts };
    const manifestBytes = encodeDagCbor(manifest);
    manifestCid = rawCid(manifestBytes);
    await putVerified(store, manifestCid, manifestBytes);
  }
  if (chunks.length === 1) {
    const back = await readResponseBytes(await store.get(payloadCid), 'b2-payload-readback-failed');
    if (!verifyBlock(payloadCid, back)) fail(502, 'b2-payload-readback-digest-mismatch');
  } else {
    // The payload CID names the whole bytes; the B2 block at that CID is not stored for multi-chunk,
    // so read-back verifies the reassembled chunks hash to payloadCid instead.
    const reassembled = await readB2PayloadBytes(store, { payloadCid, ...(manifestCid ? { manifestCid } : {}), contentType, byteLength: bytes.length, sha256 });
    if (reassembled.length !== bytes.length) fail(502, 'b2-payload-readback-length-mismatch');
  }
  return {
    payloadCid,
    ...(manifestCid ? { manifestCid } : {}),
    contentType,
    contentKind: detectB2PayloadContentKind(bytes),
    byteLength: bytes.length,
    sha256,
    chunks: chunks.map((c) => rawCid(c)),
    path: '/ipfs/' + payloadCid,
    payloadRetentionMode: retention.payloadRetentionMode,
    commercialOk: retention.commercialOk,
    licenseVerified: retention.licenseVerified,
    bodyRetained: retention.bodyRetained,
    fullTextBytesHeld: retention.fullTextBytesHeld,
    piiExcluded: true,
    b2BackedOnly: true,
    r2Used: false,
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// DAG-CBOR decodes maps as Map and integers as bigint; normalize before checking.
function plainDagValue(value: unknown): unknown {
  if (value instanceof Map) return Object.fromEntries(Array.from(value, ([k, v]) => [String(k), plainDagValue(v)]));
  if (Array.isArray(value)) return value.map(plainDagValue);
  if (typeof value === 'bigint') return Number(value);
  return value;
}

function parseManifest(bytes: Uint8Array): B2PayloadManifest {
  let value: unknown;
  try { value = plainDagValue(decodeDagCbor(bytes).value); } catch { fail(502, 'b2-payload-manifest-invalid'); }
  if (!isPlainObject(value) || value.v !== 1 || value.kind !== 'b2-payload-manifest'
    || typeof value.payloadCid !== 'string' || typeof value.contentType !== 'string'
    || typeof value.byteLength !== 'number' || typeof value.sha256 !== 'string'
    || !Array.isArray(value.chunks) || value.chunks.length === 0 || value.chunks.length > B2_PAYLOAD_MAX_CHUNKS) {
    fail(502, 'b2-payload-manifest-invalid');
  }
  const chunks = value.chunks.map((c) => {
    if (!isPlainObject(c) || typeof c.cid !== 'string' || !parseCid(c.cid) || typeof c.byteLength !== 'number' || !Number.isSafeInteger(c.byteLength) || c.byteLength < 0) fail(502, 'b2-payload-manifest-invalid');
    return { cid: c.cid as string, byteLength: c.byteLength as number };
  });
  if (chunks.reduce((n, c) => n + c.byteLength, 0) !== value.byteLength) fail(502, 'b2-payload-manifest-invalid', 'chunk lengths do not sum to byteLength');
  return { v: 1, kind: 'b2-payload-manifest', payloadCid: value.payloadCid as string, contentType: value.contentType as string, byteLength: value.byteLength as number, sha256: value.sha256 as string, chunks };
}

export interface B2PayloadRefInput {
  payloadCid: string;
  manifestCid?: string;
  contentType?: string;
  byteLength?: number;
  sha256?: string;
}

export async function readB2PayloadBytes(store: B2BlockStore, ref: B2PayloadRefInput): Promise<Uint8Array> {
  const payload = parseCid(ref.payloadCid);
  if (!payload) fail(400, 'b2-payload-bad-cid', ref.payloadCid);
  if (ref.sha256 !== undefined && !/^[0-9a-f]{64}$/.test(ref.sha256)) fail(400, 'b2-payload-bad-sha256');
  if (ref.manifestCid !== undefined) {
    const manifestBytes = await readResponseBytes(await store.get(ref.manifestCid), 'b2-payload-manifest-read-failed');
    if (!verifyBlock(ref.manifestCid, manifestBytes)) fail(502, 'b2-payload-manifest-digest-mismatch');
    const manifest = parseManifest(manifestBytes);
    if (manifest.payloadCid !== ref.payloadCid) fail(502, 'b2-payload-manifest-payload-mismatch');
    if (ref.byteLength !== undefined && manifest.byteLength !== ref.byteLength) fail(502, 'b2-payload-length-mismatch');
    if (ref.sha256 !== undefined && manifest.sha256 !== ref.sha256) fail(502, 'b2-payload-sha256-mismatch');
    const parts: Uint8Array[] = [];
    for (const chunk of manifest.chunks) {
      const bytes = await readResponseBytes(await store.get(chunk.cid), 'b2-payload-chunk-read-failed');
      if (bytes.length !== chunk.byteLength) fail(502, 'b2-payload-chunk-length-mismatch', chunk.cid);
      if (!verifyBlock(chunk.cid, bytes)) fail(502, 'b2-payload-chunk-digest-mismatch', chunk.cid);
      parts.push(bytes);
    }
    const joined = new Uint8Array(manifest.byteLength);
    let off = 0;
    for (const p of parts) { joined.set(p, off); off += p.length; }
    if (!verifyBlock(ref.payloadCid, joined)) fail(502, 'b2-payload-digest-mismatch');
    if ((await sha256Hex(joined)) !== manifest.sha256) fail(502, 'b2-payload-sha256-mismatch');
    if (ref.byteLength !== undefined && joined.length !== ref.byteLength) fail(502, 'b2-payload-length-mismatch');
    if (ref.sha256 !== undefined && (await sha256Hex(joined)) !== ref.sha256) fail(502, 'b2-payload-sha256-mismatch');
    return joined;
  }
  const bytes = await readResponseBytes(await store.get(ref.payloadCid), 'b2-payload-read-failed');
  if (!verifyBlock(ref.payloadCid, bytes)) fail(502, 'b2-payload-digest-mismatch');
  if (ref.byteLength !== undefined && bytes.length !== ref.byteLength) fail(502, 'b2-payload-length-mismatch');
  if (ref.sha256 !== undefined && (await sha256Hex(bytes)) !== ref.sha256) fail(502, 'b2-payload-sha256-mismatch');
  return bytes;
}

export function b2PayloadResponse(
  bytes: Uint8Array,
  record: Pick<B2PayloadRecord, 'payloadCid' | 'contentType' | 'byteLength' | 'sha256'>,
  rangeHeader: string | null,
): Response {
  const headers: Record<string, string> = {
    'content-type': record.contentType,
    'content-length': String(bytes.length),
    'accept-ranges': 'bytes',
    etag: '"' + record.payloadCid + '"',
    'cache-control': 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
    'content-disposition': 'attachment; filename="' + record.payloadCid + '"',
    'x-yataverse-b2-backed-only': 'true',
    'x-yataverse-r2-used': 'false',
    'x-yataverse-sha256': record.sha256,
  };
  const range = byteRange(rangeHeader, bytes.length);
  if (range && 'unsatisfiable' in range) {
    return new Response(null, { status: 416, headers: { ...headers, 'content-length': '0', 'content-range': 'bytes */' + bytes.length } });
  }
  if (range) {
    const part = bytes.subarray(range.start, range.end + 1);
    return new Response(part, { status: 206, headers: { ...headers, 'content-length': String(part.length), 'content-range': 'bytes ' + range.start + '-' + range.end + '/' + bytes.length } });
  }
  return new Response(bytes, { status: 200, headers });
}

export async function readB2PayloadRange(
  adapter: B2RangeAdapter,
  ref: B2PayloadRefInput,
) {
  const reader = await B2RangeReader.open(adapter, { prefetchWindowBytes: 0, alignedSegmentBytes: 0, maxBytesRead: 16 * 1024 * 1024 });
  // Empty payloads cannot have a B2 range head; callers use readB2PayloadBytes for them.
  if (reader.size === 0) fail(400, 'b2-payload-range-unsupported', 'empty payload');
  const bytes = await reader.readRange(0, reader.size);
  if (!verifyBlock(ref.payloadCid, bytes)) fail(502, 'b2-payload-digest-mismatch');
  if (ref.byteLength !== undefined && bytes.length !== ref.byteLength) fail(502, 'b2-payload-length-mismatch');
  if (ref.sha256 !== undefined && (await sha256Hex(bytes)) !== ref.sha256) fail(502, 'b2-payload-sha256-mismatch');
  return bytes;
}

export const B2_PAYLOAD_MANIFEST_CODEC = CODEC_DAG_CBOR;
export const B2_PAYLOAD_RAW_CODEC = CODEC_RAW;

