// Runtime-neutral Zero-Local-Disk Streaming primitives for Backblaze B2 (`AWAI-5249`, parent `AWAI-5247`).
//
// Strictly ZERO `node:*` imports — 100% compatible with Node 22/24/26, browsers,
// and Cloudflare `workerd`.
//
// Implements four reusable building blocks:
//   1. Pillar 1: `StreamingMultipartSink` + `S3MultipartHttpTransport`
//      Streams chunked / Zstd-framed / pre-sized payloads directly to S3/B2 multipart PUT
//      with a bounded memory buffer (`maxBufferedBytes`), `persistentDiskWriteBytes === 0`,
//      running SHA-256 verification, and fail-closed `AbortMultipartUpload` cleanup on error.
//   2. Pillar 2: `BoundedLruRangeCache` + `HeadRangeCachedReader`
//      Strict byte-budgeted LRU Range cache (`maxBytes <= 512 MiB` hard cap) with `HEAD` size
//      discovery, fixed-size aligned `Range: bytes=start-end` (`206`) reads, and full telemetry
//      (`hits`, `misses`, `evictions`, `bytesFetched`, `currentBytes`, `hitRatio`).
//   3. Pillar 3: `StatelessCasFence`
//      Immutable-CID cursor / lease CAS fence over `If-None-Match: "*"` / `If-Match: <etag>`
//      with honest HTTP 501 check-then-write degradation reporting and monotonic fencing tokens.
//   4. Pillar 4: `evaluateDiskAdmissionProfile` + `createDiskBudgetTracker`
//      Fail-closed separation between `build` (`>= 30 GiB` free local disk) and
//      `streaming-b2-only` (`diskDeltaBytes <= maxScratchBytes`, default `0`).

import { sha256 } from '@noble/hashes/sha2.js';
import type { AsyncRangeReader } from './carv2.mts';
import { SnapshotV2Error, bytesToHex, concatBytes } from './codec.mts';

// ── Shared Constants ─────────────────────────────────────────────────────────

export const DEFAULT_MULTIPART_PART_BYTES = 8 * 1024 * 1024; // 8 MiB
export const DEFAULT_MAX_BUFFERED_BYTES = 64 * 1024 * 1024; // 64 MiB (target 64-256 MiB ring)
export const MAX_HARD_BUFFERED_BYTES = 256 * 1024 * 1024; // 256 MiB hard ceiling
export const DEFAULT_CACHE_SEGMENT_BYTES = 65_536; // 64 KiB empirical WAN knee
export const DEFAULT_LRU_CACHE_MAX_BYTES = 256 * 1024 * 1024; // 256 MiB
export const HARD_MAX_LRU_CACHE_BYTES = 512 * 1024 * 1024; // 512 MiB hard ceiling
export const BUILD_PROFILE_MIN_FREE_DISK_BYTES = 30 * 1024 * 1024 * 1024; // 30 GiB

export type HashLike = {
  update(data: Uint8Array): unknown;
  digest(): Uint8Array;
};

// ── Pillar 1: Streaming Chunked Pack -> Multipart Sink ───────────────────────

export interface MultipartCompletedPart {
  readonly partNumber: number;
  readonly etag: string;
  readonly bytes: number;
}

export interface MultipartUploadTransport {
  createUpload(key: string, contentType: string): Promise<{ readonly uploadId: string }>;
  uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: Uint8Array,
  ): Promise<{ readonly etag: string }>;
  completeUpload(
    key: string,
    uploadId: string,
    parts: readonly MultipartCompletedPart[],
  ): Promise<{ readonly etag?: string; readonly location?: string }>;
  abortUpload(key: string, uploadId: string): Promise<void>;
}

export interface StreamingMultipartSinkOptions {
  readonly key: string;
  readonly transport: MultipartUploadTransport;
  readonly contentType?: string;
  /** Target bytes per uploaded part. Default: 8 MiB (callers using live B2 must use >= 5 MiB). */
  readonly partSizeBytes?: number;
  /** Hard cap on bytes buffered in memory before backpressure/flush. Default: 64 MiB (max 256 MiB). */
  readonly maxBufferedBytes?: number;
  /** Optional per-part chunk transformer (e.g. Zstd compression codec). */
  readonly transformPart?: (rawPart: Uint8Array, partNumber: number) => Uint8Array | Promise<Uint8Array>;
  /** Optional caller-supplied max concurrency (currently serial backpressure = 1 for strict memory cap). */
  readonly enforceSerialBackpressure?: boolean;
}

export interface StreamingMultipartResult {
  readonly ok: true;
  readonly key: string;
  readonly uploadId: string;
  readonly partsUploaded: number;
  readonly rawBytesIn: number;
  readonly bytesUploaded: number;
  readonly peakBufferedBytes: number;
  readonly persistentDiskWriteBytes: 0;
  readonly aborted: false;
  readonly orphanPartsCount: 0;
  readonly rawSha256: string;
  readonly uploadedSha256: string;
  readonly completedEtag: string | null;
}

export class StreamingMultipartError extends Error {
  readonly code: string;
  readonly aborted: boolean;
  readonly orphanPartsCount: number;
  readonly uploadId: string | null;
  readonly partsAttempted: number;
  readonly persistentDiskWriteBytes = 0 as const;

  constructor(
    code: string,
    detail: string,
    meta: {
      aborted: boolean;
      orphanPartsCount: number;
      uploadId: string | null;
      partsAttempted: number;
      cause?: unknown;
    },
  ) {
    super(`${code}: ${detail}`, meta.cause !== undefined ? { cause: meta.cause } : undefined);
    this.name = 'StreamingMultipartError';
    this.code = code;
    this.aborted = meta.aborted;
    this.orphanPartsCount = meta.orphanPartsCount;
    this.uploadId = meta.uploadId;
    this.partsAttempted = meta.partsAttempted;
  }
}

/**
 * Bounded-memory streaming sink that converts an arbitrary stream of byte chunks directly into
 * S3/B2 multipart `UploadPart` calls with ZERO filesystem writes and guaranteed `AbortMultipartUpload`
 * cleanup on any error.
 */
export class StreamingMultipartSink {
  readonly key: string;
  readonly contentType: string;
  readonly partSizeBytes: number;
  readonly maxBufferedBytes: number;
  private readonly transport: MultipartUploadTransport;
  private readonly transformPart?: (rawPart: Uint8Array, partNumber: number) => Uint8Array | Promise<Uint8Array>;

  private uploadId: string | null = null;
  private chunks: Uint8Array[] = [];
  private bufferedBytes = 0;
  private peakBufferedBytes = 0;
  private rawBytesIn = 0;
  private bytesUploaded = 0;
  private nextPartNumber = 1;
  private completedParts: MultipartCompletedPart[] = [];
  private closed = false;
  private aborted = false;
  private readonly rawHasher: HashLike;
  private readonly uploadedHasher: HashLike;

  constructor(options: StreamingMultipartSinkOptions) {
    if (!options.key || options.key.startsWith('/') || options.key.includes('..')) {
      throw new SnapshotV2Error(':streaming/invalid-key', `invalid multipart object key: ${String(options.key)}`);
    }
    const partSize = options.partSizeBytes ?? DEFAULT_MULTIPART_PART_BYTES;
    const maxBuf = options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
    if (!Number.isInteger(partSize) || partSize <= 0) {
      throw new SnapshotV2Error(':streaming/invalid-part-size', `partSizeBytes must be > 0, got ${String(partSize)}`);
    }
    if (!Number.isInteger(maxBuf) || maxBuf < partSize || maxBuf > MAX_HARD_BUFFERED_BYTES) {
      throw new SnapshotV2Error(
        ':streaming/invalid-buffer-cap',
        `maxBufferedBytes (${maxBuf}) must be in [${partSize}, ${MAX_HARD_BUFFERED_BYTES}]`,
      );
    }
    this.key = options.key;
    this.contentType = options.contentType ?? 'application/octet-stream';
    this.partSizeBytes = partSize;
    this.maxBufferedBytes = maxBuf;
    this.transport = options.transport;
    this.transformPart = options.transformPart;
    this.rawHasher = sha256.create();
    this.uploadedHasher = sha256.create();
  }

  get currentBufferedBytes(): number {
    return this.bufferedBytes;
  }

  get peakMemoryBufferedBytes(): number {
    return this.peakBufferedBytes;
  }

  get persistentDiskWriteBytes(): 0 {
    return 0;
  }

  private trackPeak(extraBytes = 0): void {
    const total = this.bufferedBytes + extraBytes;
    if (total > this.peakBufferedBytes) {
      this.peakBufferedBytes = total;
    }
  }

  private async ensureUploadStarted(): Promise<string> {
    if (this.uploadId !== null) return this.uploadId;
    const created = await this.transport.createUpload(this.key, this.contentType);
    if (!created.uploadId) {
      throw new SnapshotV2Error(':streaming/empty-upload-id', 'createUpload returned empty uploadId');
    }
    this.uploadId = created.uploadId;
    return this.uploadId;
  }

  private drainExact(byteCount: number): Uint8Array {
    if (byteCount === 0) return new Uint8Array(0);
    if (this.chunks.length === 1 && this.chunks[0].byteLength === byteCount) {
      const whole = this.chunks[0];
      this.chunks = [];
      this.bufferedBytes = 0;
      return whole;
    }
    const out = new Uint8Array(byteCount);
    let written = 0;
    while (written < byteCount && this.chunks.length > 0) {
      const head = this.chunks[0];
      const need = byteCount - written;
      if (head.byteLength <= need) {
        out.set(head, written);
        written += head.byteLength;
        this.chunks.shift();
      } else {
        out.set(head.subarray(0, need), written);
        this.chunks[0] = head.subarray(need);
        written += need;
      }
    }
    this.bufferedBytes -= written;
    return out;
  }

  private async flushOnePart(rawPart: Uint8Array): Promise<void> {
    const uploadId = await this.ensureUploadStarted();
    const partNumber = this.nextPartNumber;
    this.nextPartNumber += 1;

    const wirePart = this.transformPart ? await this.transformPart(rawPart, partNumber) : rawPart;
    if (wirePart.byteLength > this.maxBufferedBytes) {
      throw new SnapshotV2Error(
        ':streaming/part-exceeds-buffer-cap',
        `transformed part ${partNumber} (${wirePart.byteLength} B) exceeds maxBufferedBytes (${this.maxBufferedBytes} B)`,
      );
    }
    this.trackPeak(this.transformPart ? wirePart.byteLength : 0);

    const { etag } = await this.transport.uploadPart(this.key, uploadId, partNumber, wirePart);
    if (!etag) {
      throw new SnapshotV2Error(':streaming/missing-part-etag', `uploadPart ${partNumber} returned empty etag`);
    }
    this.uploadedHasher.update(wirePart);
    this.bytesUploaded += wirePart.byteLength;
    this.completedParts.push({ partNumber, etag, bytes: wirePart.byteLength });
  }

  async write(chunk: Uint8Array): Promise<void> {
    if (this.closed || this.aborted) {
      throw new SnapshotV2Error(':streaming/sink-closed', 'cannot write to closed or aborted multipart sink');
    }
    if (chunk.byteLength === 0) return;
    this.rawHasher.update(chunk);
    this.rawBytesIn += chunk.byteLength;

    let offset = 0;
    try {
      while (offset < chunk.byteLength) {
        const room = this.partSizeBytes - this.bufferedBytes;
        const take = Math.min(room, chunk.byteLength - offset);
        const slice = chunk.subarray(offset, offset + take);
        if (this.bufferedBytes + slice.byteLength > this.maxBufferedBytes) {
          throw new SnapshotV2Error(
            ':streaming/buffer-overflow',
            `buffered bytes would exceed maxBufferedBytes (${this.maxBufferedBytes})`,
          );
        }
        // Copy only when retaining across calls so upstream buffers may be reused safely.
        if (this.bufferedBytes + take === this.partSizeBytes && this.chunks.length === 0) {
          this.bufferedBytes = take;
          this.trackPeak();
          this.chunks.push(slice);
          const part = this.drainExact(this.partSizeBytes);
          await this.flushOnePart(part);
        } else {
          const retained = slice.slice();
          this.chunks.push(retained);
          this.bufferedBytes += retained.byteLength;
          this.trackPeak();
          if (this.bufferedBytes >= this.partSizeBytes) {
            const part = this.drainExact(this.partSizeBytes);
            await this.flushOnePart(part);
          }
        }
        offset += take;
      }
    } catch (err) {
      await this.abort('write-failed', err);
    }
  }

  async finish(): Promise<StreamingMultipartResult> {
    if (this.closed) {
      throw new SnapshotV2Error(':streaming/sink-closed', 'multipart sink already finished');
    }
    if (this.aborted) {
      throw new SnapshotV2Error(':streaming/sink-aborted', 'multipart sink already aborted');
    }
    try {
      if (this.bufferedBytes > 0 || this.completedParts.length === 0) {
        const tail = this.drainExact(this.bufferedBytes);
        await this.flushOnePart(tail);
      }
      const uploadId = await this.ensureUploadStarted();
      const done = await this.transport.completeUpload(this.key, uploadId, this.completedParts);
      this.closed = true;
      this.chunks = [];
      this.bufferedBytes = 0;
      return {
        ok: true,
        key: this.key,
        uploadId,
        partsUploaded: this.completedParts.length,
        rawBytesIn: this.rawBytesIn,
        bytesUploaded: this.bytesUploaded,
        peakBufferedBytes: this.peakBufferedBytes,
        persistentDiskWriteBytes: 0,
        aborted: false,
        orphanPartsCount: 0,
        rawSha256: bytesToHex(this.rawHasher.digest()),
        uploadedSha256: bytesToHex(this.uploadedHasher.digest()),
        completedEtag: done.etag ?? null,
      };
    } catch (err) {
      return await this.abort('finish-failed', err);
    }
  }

  async abort(reason = 'caller-abort', cause?: unknown): Promise<never> {
    const partsAttempted = Math.max(this.completedParts.length, this.nextPartNumber - 1);
    const activeUploadId = this.uploadId;
    this.chunks = [];
    this.bufferedBytes = 0;
    this.aborted = true;
    this.closed = true;

    let abortSucceeded = activeUploadId === null;
    if (activeUploadId !== null) {
      try {
        await this.transport.abortUpload(this.key, activeUploadId);
        abortSucceeded = true;
      } catch {
        abortSucceeded = false;
      }
    }

    const detail = cause instanceof Error ? `${reason}: ${cause.message}` : reason;
    throw new StreamingMultipartError(
      abortSucceeded ? ':streaming/upload-aborted' : ':streaming/abort-failed',
      detail,
      {
        aborted: abortSucceeded,
        orphanPartsCount: abortSucceeded ? 0 : this.completedParts.length,
        uploadId: activeUploadId,
        partsAttempted,
        cause,
      },
    );
  }
}

/** Convenience helper streaming an AsyncIterable or Iterable of Uint8Array chunks directly to multipart PUT. */
export async function streamChunksToMultipart(
  source: Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
  options: StreamingMultipartSinkOptions,
): Promise<StreamingMultipartResult> {
  const sink = new StreamingMultipartSink(options);
  try {
    for await (const chunk of source) {
      await sink.write(chunk);
    }
  } catch (err) {
    if (err instanceof StreamingMultipartError) throw err;
    await sink.abort('source-error', err);
  }
  return sink.finish();
}

export interface S3MultipartHttpTransportOptions {
  /** Base endpoint URL (e.g. `https://s3.us-west-004.backblazeb2.com` or `http://127.0.0.1:<port>` for tests). */
  readonly endpoint: string;
  readonly bucket: string;
  readonly prefix?: string;
  readonly fetchFn?: typeof fetch;
  /** Optional header signer (e.g. wrapping `signV4` for live Backblaze B2). */
  readonly signHeaders?: (req: {
    readonly method: 'POST' | 'PUT' | 'DELETE';
    readonly url: string;
    readonly headers: Record<string, string>;
    readonly body: Uint8Array;
  }) => Record<string, string> | Promise<Record<string, string>>;
  readonly timeoutMs?: number;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function extractXmlTag(xml: string, tag: string): string | null {
  const re = new RegExp(`<${tag}>([^<]+)</${tag}>`);
  const match = re.exec(xml);
  return match ? match[1].trim() : null;
}

/**
 * Runtime-neutral S3-compatible multipart HTTP transport using `fetch`.
 * Works against loopback mock servers in tests and SigV4-signed Backblaze B2 endpoints in production.
 */
export class S3MultipartHttpTransport implements MultipartUploadTransport {
  private readonly baseUrl: string;
  private readonly bucket: string;
  private readonly prefix: string;
  private readonly fetchFn: typeof fetch;
  private readonly signHeaders?: S3MultipartHttpTransportOptions['signHeaders'];
  private readonly timeoutMs: number;

  constructor(options: S3MultipartHttpTransportOptions) {
    this.baseUrl = options.endpoint.endsWith('/') ? options.endpoint.slice(0, -1) : options.endpoint;
    this.bucket = options.bucket;
    this.prefix = options.prefix ?? '';
    this.fetchFn = options.fetchFn ?? fetch;
    this.signHeaders = options.signHeaders;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  private objectUrl(key: string, query: string): string {
    return `${this.baseUrl}/${this.bucket}/${this.prefix}${key}?${query}`;
  }

  private async prepareHeaders(
    method: 'POST' | 'PUT' | 'DELETE',
    url: string,
    headers: Record<string, string>,
    body: Uint8Array,
  ): Promise<Record<string, string>> {
    if (!this.signHeaders) return headers;
    return await this.signHeaders({ method, url, headers, body });
  }

  async createUpload(key: string, contentType: string): Promise<{ readonly uploadId: string }> {
    const url = this.objectUrl(key, 'uploads');
    const body = new Uint8Array(0);
    const headers = await this.prepareHeaders('POST', url, { 'content-type': contentType }, body);
    const res = await this.fetchFn(url, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'manual',
    });
    if (!res.ok) {
      throw new SnapshotV2Error(':streaming/create-upload-failed', `HTTP ${res.status} on CreateMultipartUpload`);
    }
    const xml = await res.text();
    const uploadId = extractXmlTag(xml, 'UploadId');
    if (!uploadId) {
      throw new SnapshotV2Error(':streaming/create-upload-malformed', 'missing <UploadId> in CreateMultipartUpload XML');
    }
    return { uploadId };
  }

  async uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: Uint8Array,
  ): Promise<{ readonly etag: string }> {
    const url = this.objectUrl(key, `partNumber=${partNumber}&uploadId=${encodeURIComponent(uploadId)}`);
    const headers = await this.prepareHeaders('PUT', url, { 'content-type': 'application/octet-stream' }, body);
    const res = await this.fetchFn(url, {
      method: 'PUT',
      headers,
      body: body as BodyInit,
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'manual',
    });
    if (!res.ok) {
      throw new SnapshotV2Error(':streaming/upload-part-failed', `HTTP ${res.status} on UploadPart ${partNumber}`);
    }
    const etag = res.headers.get('etag') ?? '';
    if (!etag) {
      throw new SnapshotV2Error(':streaming/missing-part-etag', `missing ETag header on UploadPart ${partNumber}`);
    }
    return { etag };
  }

  async completeUpload(
    key: string,
    uploadId: string,
    parts: readonly MultipartCompletedPart[],
  ): Promise<{ readonly etag?: string; readonly location?: string }> {
    const url = this.objectUrl(key, `uploadId=${encodeURIComponent(uploadId)}`);
    const xml =
      `<CompleteMultipartUpload>` +
      parts
        .map(
          (p) =>
            `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${escapeXml(p.etag)}</ETag></Part>`,
        )
        .join('') +
      `</CompleteMultipartUpload>`;
    const body = new TextEncoder().encode(xml);
    const headers = await this.prepareHeaders('POST', url, { 'content-type': 'application/xml' }, body);
    const res = await this.fetchFn(url, {
      method: 'POST',
      headers,
      body: body as BodyInit,
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'manual',
    });
    if (!res.ok) {
      throw new SnapshotV2Error(':streaming/complete-upload-failed', `HTTP ${res.status} on CompleteMultipartUpload`);
    }
    const respXml = await res.text();
    return {
      etag: res.headers.get('etag') ?? extractXmlTag(respXml, 'ETag') ?? undefined,
      location: extractXmlTag(respXml, 'Location') ?? undefined,
    };
  }

  async abortUpload(key: string, uploadId: string): Promise<void> {
    const url = this.objectUrl(key, `uploadId=${encodeURIComponent(uploadId)}`);
    const body = new Uint8Array(0);
    const headers = await this.prepareHeaders('DELETE', url, {}, body);
    const res = await this.fetchFn(url, {
      method: 'DELETE',
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'manual',
    });
    if (!res.ok && res.status !== 204 && res.status !== 404) {
      throw new SnapshotV2Error(':streaming/abort-upload-failed', `HTTP ${res.status} on AbortMultipartUpload`);
    }
  }
}

// ── Pillar 2: Bounded Byte-Budgeted LRU Range Cache & HEAD+Range Reader ──────

export interface BoundedLruRangeCacheOptions {
  /** Maximum cached bytes. Must be in `[1, 512 MiB]`. Default: 256 MiB. */
  readonly maxBytes?: number;
}

export interface LruRangeCacheStats {
  readonly entries: number;
  readonly currentBytes: number;
  readonly maxBytes: number;
  readonly hardCapBytes: number;
  readonly hits: number;
  readonly misses: number;
  readonly evictions: number;
  readonly bytesFetched: number;
  readonly oversizedBypassed: number;
  readonly hitRatio: number;
}

/**
 * Strict byte-budgeted LRU cache for immutable HTTP Range segments.
 * Invariant: `currentBytes <= maxBytes <= 512 MiB` always holds.
 * Entries larger than `maxBytes` are bypassed without evicting hot working-set entries.
 */
export class BoundedLruRangeCache {
  readonly maxBytes: number;
  private readonly entries = new Map<string, Uint8Array>();
  private storedBytes = 0;

  private hitsCount = 0;
  private missesCount = 0;
  private evictionsCount = 0;
  private bytesFetchedCount = 0;
  private oversizedBypassedCount = 0;

  constructor(options: BoundedLruRangeCacheOptions = {}) {
    const maxBytes = options.maxBytes ?? DEFAULT_LRU_CACHE_MAX_BYTES;
    if (!Number.isInteger(maxBytes) || maxBytes <= 0 || maxBytes > HARD_MAX_LRU_CACHE_BYTES) {
      throw new SnapshotV2Error(
        ':cache/invalid-max-bytes',
        `maxBytes (${String(maxBytes)}) must be an integer in [1, ${HARD_MAX_LRU_CACHE_BYTES}]`,
      );
    }
    this.maxBytes = maxBytes;
  }

  get currentBytes(): number {
    return this.storedBytes;
  }

  get entryCount(): number {
    return this.entries.size;
  }

  get(key: string): Uint8Array | null {
    const hit = this.entries.get(key);
    if (!hit) {
      this.missesCount += 1;
      return null;
    }
    // Refresh recency (Map iteration order is oldest -> newest).
    this.entries.delete(key);
    this.entries.set(key, hit);
    this.hitsCount += 1;
    return hit;
  }

  /** Record origin bytes fetched even when the entry is bypassed or updated. */
  recordOriginFetch(byteCount: number): void {
    if (Number.isInteger(byteCount) && byteCount > 0) {
      this.bytesFetchedCount += byteCount;
    }
  }

  set(key: string, value: Uint8Array, options: { readonly countAsOriginFetch?: boolean } = {}): boolean {
    if (options.countAsOriginFetch) {
      this.recordOriginFetch(value.byteLength);
    }
    if (value.byteLength > this.maxBytes) {
      this.oversizedBypassedCount += 1;
      return false;
    }
    const existing = this.entries.get(key);
    if (existing) {
      this.storedBytes -= existing.byteLength;
      this.entries.delete(key);
    }
    while (this.entries.size > 0 && this.storedBytes + value.byteLength > this.maxBytes) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey)!;
      this.entries.delete(oldestKey);
      this.storedBytes -= oldest.byteLength;
      this.evictionsCount += 1;
    }
    this.entries.set(key, value.slice());
    this.storedBytes += value.byteLength;
    return true;
  }

  clear(): void {
    this.entries.clear();
    this.storedBytes = 0;
  }

  stats(): LruRangeCacheStats {
    const total = this.hitsCount + this.missesCount;
    return {
      entries: this.entries.size,
      currentBytes: this.storedBytes,
      maxBytes: this.maxBytes,
      hardCapBytes: HARD_MAX_LRU_CACHE_BYTES,
      hits: this.hitsCount,
      misses: this.missesCount,
      evictions: this.evictionsCount,
      bytesFetched: this.bytesFetchedCount,
      oversizedBypassed: this.oversizedBypassedCount,
      hitRatio: total === 0 ? 0 : this.hitsCount / total,
    };
  }
}

export interface HeadRangeCachedReaderOptions {
  readonly url: string;
  readonly cache: BoundedLruRangeCache;
  /** Optional explicit total size; when omitted, discovered via HTTP `HEAD`. */
  readonly totalSize?: number;
  /** Aligned fetch segment size in bytes. Default: 64 KiB. */
  readonly segmentBytes?: number;
  readonly cacheKeyPrefix?: string;
  readonly fetchFn?: typeof fetch;
  readonly signHeaders?: (req: {
    readonly method: 'HEAD' | 'GET';
    readonly url: string;
    readonly headers: Record<string, string>;
  }) => Record<string, string> | Promise<Record<string, string>>;
  readonly timeoutMs?: number;
}

const CONTENT_RANGE_RE = /^bytes (\d+)-(\d+)\/(\d+)$/;

/**
 * `HEAD + Range` on-demand reader backed by a shared `BoundedLruRangeCache`.
 * Never downloads the full object and fails closed on non-`206` or malformed `Content-Range`.
 */
export class HeadRangeCachedReader implements AsyncRangeReader {
  readonly url: string;
  readonly size: number;
  readonly segmentBytes: number;
  readonly cache: BoundedLruRangeCache;
  private readonly cacheKeyPrefix: string;
  private readonly fetchFn: typeof fetch;
  private readonly signHeaders?: HeadRangeCachedReaderOptions['signHeaders'];
  private readonly timeoutMs: number;
  headRequests = 0;
  rangeRequests = 0;

  private constructor(options: HeadRangeCachedReaderOptions, size: number, headRequests: number) {
    const segBytes = options.segmentBytes ?? DEFAULT_CACHE_SEGMENT_BYTES;
    if (!Number.isInteger(segBytes) || segBytes <= 0) {
      throw new SnapshotV2Error(':cache/invalid-segment-size', `segmentBytes must be > 0, got ${String(segBytes)}`);
    }
    this.url = options.url;
    this.size = size;
    this.segmentBytes = segBytes;
    this.cache = options.cache;
    this.cacheKeyPrefix = options.cacheKeyPrefix ?? options.url;
    this.fetchFn = options.fetchFn ?? fetch;
    this.signHeaders = options.signHeaders;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.headRequests = headRequests;
  }

  static async open(options: HeadRangeCachedReaderOptions): Promise<HeadRangeCachedReader> {
    if (options.totalSize !== undefined) {
      if (!Number.isSafeInteger(options.totalSize) || options.totalSize < 0) {
        throw new SnapshotV2Error(':range/invalid-size', `invalid totalSize: ${String(options.totalSize)}`);
      }
      return new HeadRangeCachedReader(options, options.totalSize, 0);
    }
    const fetchFn = options.fetchFn ?? fetch;
    const timeoutMs = options.timeoutMs ?? 30_000;
    const headers = options.signHeaders
      ? await options.signHeaders({ method: 'HEAD', url: options.url, headers: {} })
      : {};
    const res = await fetchFn(options.url, {
      method: 'HEAD',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    });
    if (!res.ok) {
      throw new SnapshotV2Error(':range/head-failed', `HTTP ${res.status} on HEAD ${options.url}`);
    }
    const lenRaw = res.headers.get('content-length');
    const len = lenRaw !== null ? Number(lenRaw) : NaN;
    if (!Number.isSafeInteger(len) || len < 0) {
      throw new SnapshotV2Error(':range/head-length-invalid', `invalid Content-Length: ${String(lenRaw)}`);
    }
    return new HeadRangeCachedReader(options, len, 1);
  }

  private async fetchAlignedSegment(segIdx: number): Promise<Uint8Array> {
    const start = segIdx * this.segmentBytes;
    const endInclusive = Math.min(this.size - 1, start + this.segmentBytes - 1);
    const expectedLen = endInclusive - start + 1;
    const cacheKey = `${this.cacheKeyPrefix}#seg=${this.segmentBytes}:${segIdx}`;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.byteLength === expectedLen) {
      return cached;
    }

    const rangeHeader = `bytes=${start}-${endInclusive}`;
    const headers = this.signHeaders
      ? await this.signHeaders({ method: 'GET', url: this.url, headers: { range: rangeHeader } })
      : { range: rangeHeader };
    const res = await this.fetchFn(this.url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'manual',
    });
    this.rangeRequests += 1;
    if (res.status !== 206) {
      throw new SnapshotV2Error(':range/not-partial', `expected HTTP 206 for ${rangeHeader}, got ${res.status}`);
    }
    const cr = res.headers.get('content-range') ?? '';
    const match = CONTENT_RANGE_RE.exec(cr);
    if (!match) {
      throw new SnapshotV2Error(':range/bad-content-range', `malformed Content-Range: ${cr}`);
    }
    const crStart = Number(match[1]);
    const crEnd = Number(match[2]);
    const crTotal = Number(match[3]);
    if (crStart !== start || crEnd !== endInclusive || crTotal !== this.size) {
      throw new SnapshotV2Error(
        ':range/content-range-mismatch',
        `expected bytes ${start}-${endInclusive}/${this.size}, got ${cr}`,
      );
    }
    const body = new Uint8Array(await res.arrayBuffer());
    if (body.byteLength !== expectedLen) {
      throw new SnapshotV2Error(
        ':range/short-body',
        `expected ${expectedLen} bytes for ${rangeHeader}, got ${body.byteLength}`,
      );
    }
    this.cache.set(cacheKey, body, { countAsOriginFetch: true });
    return body;
  }

  async readRange(offset: number, length: number): Promise<Uint8Array> {
    if (
      !Number.isSafeInteger(offset) ||
      !Number.isSafeInteger(length) ||
      offset < 0 ||
      length < 0 ||
      offset > this.size
    ) {
      throw new SnapshotV2Error(':range/out-of-bounds', `range [${offset}, +${length}) exceeds ${this.size}`);
    }
    const endExclusive = Math.min(this.size, offset + length);
    if (endExclusive === offset) return new Uint8Array(0);

    const pieces: Uint8Array[] = [];
    let cursor = offset;
    while (cursor < endExclusive) {
      const segIdx = Math.floor(cursor / this.segmentBytes);
      const segStart = segIdx * this.segmentBytes;
      const seg = await this.fetchAlignedSegment(segIdx);
      const takeStart = cursor - segStart;
      const takeEnd = Math.min(endExclusive - segStart, seg.byteLength);
      pieces.push(seg.subarray(takeStart, takeEnd));
      cursor = segStart + takeEnd;
    }
    return pieces.length === 1 ? pieces[0] : concatBytes(pieces);
  }
}

// ── Pillar 3: Stateless B2-Backed Cursor / Lease CAS Fence ───────────────────

export interface StatelessCursorRecord {
  readonly schema: 'yataverse.streaming-cursor-fence/v1';
  readonly scopeKey: string;
  /** Immutable content-addressed CID of the latest committed shard manifest / snapshot. */
  readonly headCid: string;
  /** Strictly monotonically increasing fencing token. */
  readonly fencingToken: number;
  readonly leaseHolder: string;
  readonly leaseExpiresAtMs: number;
  readonly updatedAtMs: number;
}

export type CasStrength = 'strong-conditional-etag' | 'check-then-write-degraded';

export interface StatelessCasStorePort {
  getCursor(key: string): Promise<{ readonly record: StatelessCursorRecord; readonly etag: string } | null>;
  putCursorIfAbsent(
    key: string,
    record: StatelessCursorRecord,
  ): Promise<
    | { readonly ok: true; readonly etag: string; readonly casStrength: CasStrength }
    | { readonly ok: false; readonly reason: 'conflict' | 'unsupported-501' }
  >;
  putCursorIfMatch(
    key: string,
    expectedEtag: string,
    record: StatelessCursorRecord,
  ): Promise<
    | { readonly ok: true; readonly etag: string; readonly casStrength: CasStrength }
    | { readonly ok: false; readonly reason: 'conflict' | 'unsupported-501' }
  >;
  /** Unconditional write used strictly during B2 HTTP 501 check-then-write fallback with read-back. */
  putCursorUnconditional?(key: string, record: StatelessCursorRecord): Promise<{ readonly etag: string }>;
}

export interface CasFenceAdvanceResult {
  readonly ok: true;
  readonly record: StatelessCursorRecord;
  readonly etag: string;
  readonly casStrength: CasStrength;
  readonly requiresSingleWriter: boolean;
}

/**
 * Advance a stateless immutable-CID cursor/lease fence with monotonic fencing token enforcement.
 * Refuses takeover of an unexpired lease held by another worker and degrades transparently when
 * the backing S3 endpoint returns HTTP `501` for conditional `PutObject` (Backblaze B2).
 */
export async function advanceStatelessCasFence(params: {
  readonly store: StatelessCasStorePort;
  readonly scopeKey: string;
  readonly headCid: string;
  readonly expectedHeadCid: string | null;
  readonly leaseHolder: string;
  readonly leaseTtlMs: number;
  readonly nowMs?: number;
  readonly allowB2Http501Fallback?: boolean;
}): Promise<CasFenceAdvanceResult> {
  const nowMs = params.nowMs ?? Date.now();
  if (!params.headCid || !params.leaseHolder) {
    throw new SnapshotV2Error(':cas/invalid-args', 'headCid and leaseHolder must be non-empty');
  }
  if (!Number.isFinite(params.leaseTtlMs) || params.leaseTtlMs <= 0) {
    throw new SnapshotV2Error(':cas/invalid-lease-ttl', `leaseTtlMs must be > 0, got ${String(params.leaseTtlMs)}`);
  }

  const current = await params.store.getCursor(params.scopeKey);
  if (current === null) {
    if (params.expectedHeadCid !== null) {
      throw new SnapshotV2Error(
        ':cas/head-conflict',
        `expected headCid ${params.expectedHeadCid}, but cursor does not exist`,
      );
    }
    const next: StatelessCursorRecord = {
      schema: 'yataverse.streaming-cursor-fence/v1',
      scopeKey: params.scopeKey,
      headCid: params.headCid,
      fencingToken: 1,
      leaseHolder: params.leaseHolder,
      leaseExpiresAtMs: nowMs + params.leaseTtlMs,
      updatedAtMs: nowMs,
    };
    const res = await params.store.putCursorIfAbsent(params.scopeKey, next);
    if (res.ok) {
      return {
        ok: true,
        record: next,
        etag: res.etag,
        casStrength: res.casStrength,
        requiresSingleWriter: res.casStrength !== 'strong-conditional-etag',
      };
    }
    if (res.reason === 'conflict') {
      throw new SnapshotV2Error(':cas/head-conflict', `concurrent create on cursor ${params.scopeKey}`);
    }
    if (!params.allowB2Http501Fallback || !params.store.putCursorUnconditional) {
      throw new SnapshotV2Error(':cas/conditional-unsupported-501', 'conditional create returned HTTP 501');
    }
    const recheck = await params.store.getCursor(params.scopeKey);
    if (recheck !== null) {
      throw new SnapshotV2Error(':cas/head-conflict', `cursor ${params.scopeKey} appeared during 501 fallback`);
    }
    const put = await params.store.putCursorUnconditional(params.scopeKey, next);
    const verify = await params.store.getCursor(params.scopeKey);
    if (!verify || verify.record.headCid !== next.headCid || verify.record.fencingToken !== next.fencingToken) {
      throw new SnapshotV2Error(':cas/head-conflict', `501 fallback read-back mismatch on ${params.scopeKey}`);
    }
    return {
      ok: true,
      record: next,
      etag: put.etag,
      casStrength: 'check-then-write-degraded',
      requiresSingleWriter: true,
    };
  }

  if (current.record.headCid !== params.expectedHeadCid) {
    throw new SnapshotV2Error(
      ':cas/head-conflict',
      `expected headCid ${String(params.expectedHeadCid)}, got ${current.record.headCid}`,
    );
  }
  const leaseHeldByOther =
    current.record.leaseHolder !== params.leaseHolder && current.record.leaseExpiresAtMs > nowMs;
  if (leaseHeldByOther) {
    throw new SnapshotV2Error(
      ':cas/lease-held',
      `cursor ${params.scopeKey} leased by ${current.record.leaseHolder} until ${current.record.leaseExpiresAtMs}`,
    );
  }

  const next: StatelessCursorRecord = {
    schema: 'yataverse.streaming-cursor-fence/v1',
    scopeKey: params.scopeKey,
    headCid: params.headCid,
    fencingToken: current.record.fencingToken + 1,
    leaseHolder: params.leaseHolder,
    leaseExpiresAtMs: nowMs + params.leaseTtlMs,
    updatedAtMs: nowMs,
  };
  const res = await params.store.putCursorIfMatch(params.scopeKey, current.etag, next);
  if (res.ok) {
    return {
      ok: true,
      record: next,
      etag: res.etag,
      casStrength: res.casStrength,
      requiresSingleWriter: res.casStrength !== 'strong-conditional-etag',
    };
  }
  if (res.reason === 'conflict') {
    throw new SnapshotV2Error(':cas/head-conflict', `stale etag on cursor ${params.scopeKey}`);
  }
  if (!params.allowB2Http501Fallback || !params.store.putCursorUnconditional) {
    throw new SnapshotV2Error(':cas/conditional-unsupported-501', 'conditional update returned HTTP 501');
  }
  const recheck = await params.store.getCursor(params.scopeKey);
  if (
    !recheck ||
    recheck.etag !== current.etag ||
    recheck.record.fencingToken !== current.record.fencingToken
  ) {
    throw new SnapshotV2Error(':cas/head-conflict', `cursor ${params.scopeKey} changed during 501 fallback`);
  }
  const put = await params.store.putCursorUnconditional(params.scopeKey, next);
  const verify = await params.store.getCursor(params.scopeKey);
  if (!verify || verify.record.headCid !== next.headCid || verify.record.fencingToken !== next.fencingToken) {
    throw new SnapshotV2Error(':cas/head-conflict', `501 fallback read-back mismatch on ${params.scopeKey}`);
  }
  return {
    ok: true,
    record: next,
    etag: put.etag,
    casStrength: 'check-then-write-degraded',
    requiresSingleWriter: true,
  };
}

// ── Pillar 4: Disk Admission Profile Guard (`build` vs `streaming-b2-only`) ──

export type DiskAdmissionProfile = 'build' | 'streaming-b2-only';

export interface DiskAdmissionInput {
  readonly profile: DiskAdmissionProfile;
  /** Observed free local disk bytes (required for `'build'` profile). */
  readonly freeDiskBytes?: number | null;
  /** Override for `'build'` minimum free bytes. Default: 30 GiB. */
  readonly minBuildFreeBytes?: number;
  /** Observed local scratch/temp disk delta bytes (required for `'streaming-b2-only'`). */
  readonly diskDeltaBytes?: number | null;
  /** Explicit persistent disk writes attributed to the streaming job. */
  readonly persistentDiskWriteBytes?: number;
  /** Maximum allowed scratch delta bytes for `'streaming-b2-only'`. Default: 0. */
  readonly maxScratchBytes?: number;
}

export interface DiskAdmissionVerdict {
  readonly admitted: boolean;
  readonly profile: DiskAdmissionProfile;
  readonly reasonCode:
    | 'ok'
    | ':admission/disk-unmeasured'
    | ':admission/disk-below-floor'
    | ':admission/scratch-budget-exceeded'
    | ':admission/persistent-write-forbidden';
  readonly detail: string;
  readonly freeDiskBytes: number | null;
  readonly minBuildFreeBytes: number | null;
  readonly diskDeltaBytes: number | null;
  readonly maxScratchBytes: number | null;
  readonly persistentDiskWriteBytes: number;
}

/** Fail-closed admission evaluator separating `build` (`>= 30 GiB`) from `streaming-b2-only`. */
export function evaluateDiskAdmissionProfile(input: DiskAdmissionInput): DiskAdmissionVerdict {
  const persistent = input.persistentDiskWriteBytes ?? 0;
  if (input.profile === 'build') {
    const minFree = input.minBuildFreeBytes ?? BUILD_PROFILE_MIN_FREE_DISK_BYTES;
    const free = input.freeDiskBytes;
    if (free === undefined || free === null || !Number.isFinite(free) || free < 0) {
      return {
        admitted: false,
        profile: 'build',
        reasonCode: ':admission/disk-unmeasured',
        detail: 'freeDiskBytes is missing or invalid for build admission profile',
        freeDiskBytes: null,
        minBuildFreeBytes: minFree,
        diskDeltaBytes: null,
        maxScratchBytes: null,
        persistentDiskWriteBytes: persistent,
      };
    }
    if (free < minFree) {
      return {
        admitted: false,
        profile: 'build',
        reasonCode: ':admission/disk-below-floor',
        detail: `freeDiskBytes (${free}) < minBuildFreeBytes (${minFree})`,
        freeDiskBytes: free,
        minBuildFreeBytes: minFree,
        diskDeltaBytes: null,
        maxScratchBytes: null,
        persistentDiskWriteBytes: persistent,
      };
    }
    return {
      admitted: true,
      profile: 'build',
      reasonCode: 'ok',
      detail: `build admission ok (${free} >= ${minFree})`,
      freeDiskBytes: free,
      minBuildFreeBytes: minFree,
      diskDeltaBytes: null,
      maxScratchBytes: null,
      persistentDiskWriteBytes: persistent,
    };
  }

  const maxScratch = input.maxScratchBytes ?? 0;
  const delta = input.diskDeltaBytes;
  if (
    !Number.isFinite(maxScratch) ||
    maxScratch < 0 ||
    delta === undefined ||
    delta === null ||
    !Number.isFinite(delta) ||
    delta < 0 ||
    !Number.isFinite(persistent) ||
    persistent < 0
  ) {
    return {
      admitted: false,
      profile: 'streaming-b2-only',
      reasonCode: ':admission/disk-unmeasured',
      detail: 'diskDeltaBytes / maxScratchBytes / persistentDiskWriteBytes missing or invalid',
      freeDiskBytes: input.freeDiskBytes ?? null,
      minBuildFreeBytes: null,
      diskDeltaBytes: null,
      maxScratchBytes: Number.isFinite(maxScratch) ? maxScratch : null,
      persistentDiskWriteBytes: Number.isFinite(persistent) ? persistent : 0,
    };
  }
  if (maxScratch === 0 && persistent > 0) {
    return {
      admitted: false,
      profile: 'streaming-b2-only',
      reasonCode: ':admission/persistent-write-forbidden',
      detail: `persistentDiskWriteBytes (${persistent}) > 0 while maxScratchBytes === 0`,
      freeDiskBytes: input.freeDiskBytes ?? null,
      minBuildFreeBytes: null,
      diskDeltaBytes: delta,
      maxScratchBytes: maxScratch,
      persistentDiskWriteBytes: persistent,
    };
  }
  if (delta > maxScratch) {
    return {
      admitted: false,
      profile: 'streaming-b2-only',
      reasonCode: ':admission/scratch-budget-exceeded',
      detail: `diskDeltaBytes (${delta}) > maxScratchBytes (${maxScratch})`,
      freeDiskBytes: input.freeDiskBytes ?? null,
      minBuildFreeBytes: null,
      diskDeltaBytes: delta,
      maxScratchBytes: maxScratch,
      persistentDiskWriteBytes: persistent,
    };
  }
  return {
    admitted: true,
    profile: 'streaming-b2-only',
    reasonCode: 'ok',
    detail: `streaming-b2-only ok (diskDeltaBytes=${delta} <= maxScratchBytes=${maxScratch})`,
    freeDiskBytes: input.freeDiskBytes ?? null,
    minBuildFreeBytes: null,
    diskDeltaBytes: delta,
    maxScratchBytes: maxScratch,
    persistentDiskWriteBytes: persistent,
  };
}

/**
 * Lightweight runtime tracker asserting `diskDeltaBytes <= maxScratchBytes` between
 * start and finish of a streaming operation (accepts any injected free-bytes probe).
 */
export function createDiskBudgetTracker(options: {
  readonly readUsedBytes: () => number;
  readonly maxScratchBytes?: number;
}) {
  const maxScratchBytes = options.maxScratchBytes ?? 0;
  const startUsedBytes = options.readUsedBytes();
  let peakUsedBytes = startUsedBytes;
  let persistentDiskWriteBytes = 0;

  return {
    recordPersistentWrite(bytes: number): void {
      if (Number.isFinite(bytes) && bytes > 0) {
        persistentDiskWriteBytes += bytes;
      }
    },
    sample(): number {
      const current = options.readUsedBytes();
      if (current > peakUsedBytes) peakUsedBytes = current;
      return current - startUsedBytes;
    },
    verify(): DiskAdmissionVerdict {
      const current = options.readUsedBytes();
      if (current > peakUsedBytes) peakUsedBytes = current;
      const diskDeltaBytes = Math.max(0, peakUsedBytes - startUsedBytes);
      return evaluateDiskAdmissionProfile({
        profile: 'streaming-b2-only',
        diskDeltaBytes,
        maxScratchBytes,
        persistentDiskWriteBytes,
      });
    },
  };
}
