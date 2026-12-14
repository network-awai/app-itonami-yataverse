// True Backblaze B2 HTTP Range pass-through AsyncRangeReader for Cloudflare Workers
// (`yataverse.ontology.snapshot/v2`, AWAI-4435).
//
// Features:
// - Implements `AsyncRangeReader` (`size`, `readRange(offset, length)`) compatible with
//   `AsyncCarV2Reader`, `openPrivateSnapshotV2`, `openPrivateSnapshotServerView`, and
//   `openSnapshotV2SqlTables`.
// - Learns `totalPackBytes` via an initial `0..prefetch-1` Range probe (parsing
//   `Content-Range: bytes 0-END/TOTAL` and priming the in-request cache in 1 subrequest)
//   or via `HEAD` (`Content-Length`) when prefetch is disabled (`0`).
// - Coalesces adjacent CARv2 reads through a bounded read-ahead window (`prefetchWindowBytes`,
//   default 64 KiB, env `SNAPSHOT_V2_PREFETCH_BYTES` clamped fail-closed to `[0, 512 KiB]`)
//   and a bounded in-request LRU segment cache.
// - Enforces fail-closed subrequest and byte budgets (`maxSubrequests` default 40,
//   `maxBytesRead` default 16 MiB) and strictly rejects non-206, malformed `Content-Range`,
//   mismatched bounds, oversized, or truncated B2 responses.
//
// Zero `node:*` imports — 100% compatible with Node 22+ and Cloudflare `workerd`.

import type { AsyncRangeReader } from '../../src/snapshot-v2/carv2.mts';
import { SnapshotV2Error, concatBytes } from '../../src/snapshot-v2/codec.mts';

export const DEFAULT_PREFETCH_WINDOW_BYTES = 65_536;
export const MAX_PREFETCH_WINDOW_BYTES = 524_288;
export const DEFAULT_MAX_SUBREQUESTS = 40;
export const MAX_ALLOWED_SUBREQUESTS = 45;
export const DEFAULT_MAX_BYTES_READ = 16 * 1024 * 1024;
export const MAX_ALLOWED_BYTES_READ = 32 * 1024 * 1024;
export const DEFAULT_MAX_CACHED_SEGMENTS = 64;
export const DEFAULT_MAX_CACHED_BYTES = 4 * 1024 * 1024;

export const HEADER_B2_RANGE_REQUESTS = 'yataverse-b2-range-requests';
export const HEADER_B2_BYTES_READ = 'yataverse-b2-bytes-read';
export const HEADER_PACK_TOTAL_BYTES = 'yataverse-pack-total-bytes';

export class B2RangeError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string;

  constructor(status: number, code: string, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'B2RangeError';
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export interface B2RangeAdapter {
  head(): Promise<Response>;
  getRange(start: number, endInclusive: number): Promise<Response>;
}

export interface B2RangeReaderOptions {
  readonly prefetchWindowBytes?: number;
  readonly maxSubrequests?: number;
  readonly maxBytesRead?: number;
  readonly maxCachedSegments?: number;
  readonly maxCachedBytes?: number;
}

export interface B2RangeTelemetry {
  readonly rangeRequests: number;
  readonly bytesRead: number;
  readonly totalPackBytes: number;
  readonly cacheHits: number;
  readonly prefetchWindowBytes: number;
  readonly maxSubrequests: number;
  readonly maxBytesRead: number;
}

interface CachedSegment {
  readonly key: string;
  readonly start: number;
  readonly end: number; // exclusive
  readonly bytes: Uint8Array;
}

export function parsePrefetchWindowBytes(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') {
    return DEFAULT_PREFETCH_WINDOW_BYTES;
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(MAX_PREFETCH_WINDOW_BYTES, Math.floor(n)));
}

export function parseB2RangeOptions(env: Record<string, unknown> | undefined): Required<B2RangeReaderOptions> {
  const prefetchWindowBytes = parsePrefetchWindowBytes(env?.SNAPSHOT_V2_PREFETCH_BYTES);

  const rawMaxSub = env?.SNAPSHOT_V2_MAX_SUBREQUESTS;
  let maxSubrequests = DEFAULT_MAX_SUBREQUESTS;
  if (rawMaxSub !== undefined && rawMaxSub !== null && rawMaxSub !== '') {
    const n = Number(rawMaxSub);
    maxSubrequests = Number.isFinite(n)
      ? Math.max(1, Math.min(MAX_ALLOWED_SUBREQUESTS, Math.floor(n)))
      : DEFAULT_MAX_SUBREQUESTS;
  }

  const rawMaxBytes = env?.SNAPSHOT_V2_MAX_BYTES_READ;
  let maxBytesRead = DEFAULT_MAX_BYTES_READ;
  if (rawMaxBytes !== undefined && rawMaxBytes !== null && rawMaxBytes !== '') {
    const n = Number(rawMaxBytes);
    maxBytesRead = Number.isFinite(n)
      ? Math.max(65_536, Math.min(MAX_ALLOWED_BYTES_READ, Math.floor(n)))
      : DEFAULT_MAX_BYTES_READ;
  }

  return {
    prefetchWindowBytes,
    maxSubrequests,
    maxBytesRead,
    maxCachedSegments: DEFAULT_MAX_CACHED_SEGMENTS,
    maxCachedBytes: DEFAULT_MAX_CACHED_BYTES,
  };
}

export function parseContentRange(header: string | null): { start: number; end: number; total: number } | null {
  if (typeof header !== 'string') return null;
  const m = /^bytes (\d{1,15})-(\d{1,15})\/(\d{1,15})$/.exec(header.trim());
  if (!m) return null;
  const start = Number(m[1]);
  const end = Number(m[2]);
  const total = Number(m[3]);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    !Number.isSafeInteger(total) ||
    start < 0 ||
    end < start ||
    total <= 0 ||
    end >= total
  ) {
    return null;
  }
  return { start, end, total };
}

async function readExactBounded(res: Response, expectedLen: number): Promise<Uint8Array> {
  const declaredRaw = res.headers.get('content-length');
  if (declaredRaw !== null) {
    if (!/^\d{1,15}$/.test(declaredRaw.trim())) {
      await res.body?.cancel();
      throw new B2RangeError(502, 'b2-range-malformed-content-length', `invalid content-length: ${declaredRaw}`);
    }
    const declared = Number(declaredRaw.trim());
    if (declared > expectedLen) {
      await res.body?.cancel();
      throw new B2RangeError(502, 'b2-range-oversized-response', `declared ${declared} > expected ${expectedLen}`);
    }
    if (declared < expectedLen) {
      await res.body?.cancel();
      throw new B2RangeError(502, 'b2-range-truncated-response', `declared ${declared} < expected ${expectedLen}`);
    }
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      total += chunk.length;
      if (total > expectedLen) {
        await reader.cancel();
        throw new B2RangeError(502, 'b2-range-oversized-response', `received > ${expectedLen} bytes`);
      }
      chunks.push(chunk);
    }
  } else {
    const buf = new Uint8Array(await res.arrayBuffer());
    total = buf.length;
    if (total > expectedLen) {
      throw new B2RangeError(502, 'b2-range-oversized-response', `received ${total} > expected ${expectedLen}`);
    }
    chunks.push(buf);
  }

  if (total < expectedLen) {
    throw new B2RangeError(502, 'b2-range-truncated-response', `received ${total} < expected ${expectedLen}`);
  }
  return chunks.length === 1 ? chunks[0] : concatBytes(chunks);
}

export function telemetryHeaders(t: B2RangeTelemetry): Record<string, string> {
  return {
    [HEADER_B2_RANGE_REQUESTS]: String(t.rangeRequests),
    [HEADER_B2_BYTES_READ]: String(t.bytesRead),
    [HEADER_PACK_TOTAL_BYTES]: String(t.totalPackBytes),
  };
}

/**
 * Coalescing, bounded, fail-closed `AsyncRangeReader` over Backblaze B2 S3 `Range` requests.
 * One instance is scoped to a single Worker request.
 */
export class B2RangeReader implements AsyncRangeReader {
  private readonly adapter: B2RangeAdapter;
  private readonly totalPackBytes: number;
  private readonly prefetchWindowBytes: number;
  private readonly maxSubrequests: number;
  private readonly maxBytesRead: number;
  private readonly maxCachedSegments: number;
  private readonly maxCachedBytes: number;

  private readonly cache = new Map<string, CachedSegment>();
  private cachedBytes = 0;
  private subrequestsUsed = 0;
  private rangeRequestsCount = 0;
  private bytesReadCount = 0;
  private cacheHitsCount = 0;

  private constructor(
    adapter: B2RangeAdapter,
    totalPackBytes: number,
    opts: Required<B2RangeReaderOptions>,
    initialSubrequests: number,
    initialRangeRequests: number,
    initialBytesRead: number,
    initialSegment: CachedSegment | null,
  ) {
    this.adapter = adapter;
    this.totalPackBytes = totalPackBytes;
    this.prefetchWindowBytes = opts.prefetchWindowBytes;
    this.maxSubrequests = opts.maxSubrequests;
    this.maxBytesRead = opts.maxBytesRead;
    this.maxCachedSegments = opts.maxCachedSegments;
    this.maxCachedBytes = opts.maxCachedBytes;
    this.subrequestsUsed = initialSubrequests;
    this.rangeRequestsCount = initialRangeRequests;
    this.bytesReadCount = initialBytesRead;
    if (initialSegment) {
      this.insertCache(initialSegment);
    }
  }

  static async open(adapter: B2RangeAdapter, options: B2RangeReaderOptions = {}): Promise<B2RangeReader> {
    const opts: Required<B2RangeReaderOptions> = {
      prefetchWindowBytes: options.prefetchWindowBytes !== undefined
        ? parsePrefetchWindowBytes(options.prefetchWindowBytes)
        : DEFAULT_PREFETCH_WINDOW_BYTES,
      maxSubrequests: options.maxSubrequests !== undefined
        ? Math.max(1, Math.min(MAX_ALLOWED_SUBREQUESTS, Math.floor(options.maxSubrequests)))
        : DEFAULT_MAX_SUBREQUESTS,
      maxBytesRead: options.maxBytesRead !== undefined
        ? Math.max(1, Math.min(MAX_ALLOWED_BYTES_READ, Math.floor(options.maxBytesRead)))
        : DEFAULT_MAX_BYTES_READ,
      maxCachedSegments: options.maxCachedSegments ?? DEFAULT_MAX_CACHED_SEGMENTS,
      maxCachedBytes: options.maxCachedBytes ?? DEFAULT_MAX_CACHED_BYTES,
    };

    if (opts.prefetchWindowBytes > 0) {
      const probeLen = Math.min(opts.prefetchWindowBytes, opts.maxBytesRead);
      const probeEnd = probeLen - 1;
      const res = await adapter.getRange(0, probeEnd);
      if (res.status === 404) {
        await res.body?.cancel();
        throw new B2RangeError(404, 'pack-not-found', 'snapshot/v2 pack not found');
      }
      if (res.status === 416) {
        await res.body?.cancel();
        throw new B2RangeError(502, 'b2-range-empty-pack', 'snapshot/v2 pack is empty or range unsatisfiable');
      }
      if (res.status !== 206) {
        await res.body?.cancel();
        throw new B2RangeError(502, 'b2-range-non-206', `expected 206 Partial Content, got ${res.status}`);
      }
      const cr = parseContentRange(res.headers.get('content-range'));
      if (!cr) {
        await res.body?.cancel();
        throw new B2RangeError(502, 'b2-range-malformed-content-range', 'missing or malformed Content-Range header');
      }
      const expectedEnd = Math.min(cr.total - 1, probeEnd);
      if (cr.start !== 0 || cr.end !== expectedEnd) {
        await res.body?.cancel();
        throw new B2RangeError(
          502,
          'b2-range-content-range-mismatch',
          `expected bytes 0-${expectedEnd}/${cr.total}, got bytes ${cr.start}-${cr.end}/${cr.total}`,
        );
      }
      const expectedLen = cr.end - cr.start + 1;
      const body = await readExactBounded(res, expectedLen);
      const seg: CachedSegment = { key: `0:${expectedLen}`, start: 0, end: expectedLen, bytes: body };
      return new B2RangeReader(adapter, cr.total, opts, 1, 1, body.length, seg);
    }

    // Prefetch disabled (0): probe total size via HEAD without reading payload bytes.
    const head = await adapter.head();
    if (head.status === 404) {
      await head.body?.cancel();
      throw new B2RangeError(404, 'pack-not-found', 'snapshot/v2 pack not found');
    }
    if (head.status !== 200) {
      await head.body?.cancel();
      throw new B2RangeError(502, `b2-head-failed-${head.status}`, `HEAD failed with status ${head.status}`);
    }
    await head.body?.cancel();
    const lenRaw = head.headers.get('content-length');
    if (!lenRaw || !/^\d{1,15}$/.test(lenRaw.trim())) {
      throw new B2RangeError(502, 'b2-head-invalid-content-length', 'HEAD missing valid Content-Length');
    }
    const totalPackBytes = Number(lenRaw.trim());
    if (!Number.isSafeInteger(totalPackBytes) || totalPackBytes <= 0) {
      throw new B2RangeError(502, 'b2-head-invalid-content-length', `invalid pack size ${totalPackBytes}`);
    }
    return new B2RangeReader(adapter, totalPackBytes, opts, 1, 0, 0, null);
  }

  get size(): number {
    return this.totalPackBytes;
  }

  telemetry(): B2RangeTelemetry {
    return {
      rangeRequests: this.rangeRequestsCount,
      bytesRead: this.bytesReadCount,
      totalPackBytes: this.totalPackBytes,
      cacheHits: this.cacheHitsCount,
      prefetchWindowBytes: this.prefetchWindowBytes,
      maxSubrequests: this.maxSubrequests,
      maxBytesRead: this.maxBytesRead,
    };
  }

  private findCoveringSegment(offset: number): CachedSegment | null {
    let best: CachedSegment | null = null;
    for (const seg of this.cache.values()) {
      if (seg.start <= offset && seg.end > offset) {
        if (!best || seg.end > best.end) {
          best = seg;
        }
      }
    }
    if (best) {
      // Refresh LRU recency
      this.cache.delete(best.key);
      this.cache.set(best.key, best);
    }
    return best;
  }

  private insertCache(seg: CachedSegment): void {
    if (this.maxCachedSegments <= 0 || this.maxCachedBytes <= 0 || seg.bytes.length > this.maxCachedBytes) {
      return;
    }
    const existing = this.cache.get(seg.key);
    if (existing) {
      this.cachedBytes -= existing.bytes.length;
      this.cache.delete(seg.key);
    }
    while (
      this.cache.size > 0 &&
      (this.cache.size >= this.maxCachedSegments || this.cachedBytes + seg.bytes.length > this.maxCachedBytes)
    ) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.cache.get(oldestKey)!;
      this.cache.delete(oldestKey);
      this.cachedBytes -= oldest.bytes.length;
    }
    this.cache.set(seg.key, seg);
    this.cachedBytes += seg.bytes.length;
  }

  private async fetchSegment(start: number, endInclusive: number): Promise<CachedSegment> {
    if (this.subrequestsUsed >= this.maxSubrequests) {
      throw new B2RangeError(
        422,
        'b2-range-subrequest-limit-exceeded',
        `exceeded maxSubrequests=${this.maxSubrequests}`,
      );
    }
    const expectedLen = endInclusive - start + 1;
    if (this.bytesReadCount + expectedLen > this.maxBytesRead) {
      throw new B2RangeError(
        422,
        'b2-range-bytes-limit-exceeded',
        `exceeded maxBytesRead=${this.maxBytesRead}`,
      );
    }

    this.subrequestsUsed += 1;
    const res = await this.adapter.getRange(start, endInclusive);
    if (res.status === 404) {
      await res.body?.cancel();
      throw new B2RangeError(404, 'pack-not-found', 'snapshot/v2 pack not found');
    }
    if (res.status !== 206) {
      await res.body?.cancel();
      throw new B2RangeError(502, 'b2-range-non-206', `expected 206 Partial Content, got ${res.status}`);
    }
    const cr = parseContentRange(res.headers.get('content-range'));
    if (!cr) {
      await res.body?.cancel();
      throw new B2RangeError(502, 'b2-range-malformed-content-range', 'missing or malformed Content-Range header');
    }
    if (cr.start !== start || cr.end !== endInclusive || cr.total !== this.totalPackBytes) {
      await res.body?.cancel();
      throw new B2RangeError(
        502,
        'b2-range-content-range-mismatch',
        `expected bytes ${start}-${endInclusive}/${this.totalPackBytes}, got bytes ${cr.start}-${cr.end}/${cr.total}`,
      );
    }
    const body = await readExactBounded(res, expectedLen);
    this.rangeRequestsCount += 1;
    this.bytesReadCount += body.length;

    const seg: CachedSegment = {
      key: `${start}:${endInclusive + 1}`,
      start,
      end: endInclusive + 1,
      bytes: body,
    };
    this.insertCache(seg);
    return seg;
  }

  async readRange(offset: number, length: number): Promise<Uint8Array> {
    if (
      !Number.isSafeInteger(offset) ||
      !Number.isSafeInteger(length) ||
      offset < 0 ||
      length < 0 ||
      offset > this.totalPackBytes
    ) {
      throw new SnapshotV2Error(
        ':car/range-out-of-bounds',
        `B2 range [${offset}, +${length}) exceeds ${this.totalPackBytes}`,
      );
    }
    const endExclusive = Math.min(this.totalPackBytes, offset + length);
    if (endExclusive === offset) {
      return new Uint8Array(0);
    }

    let cursor = offset;
    let fetchedAny = false;
    const pieces: Uint8Array[] = [];

    while (cursor < endExclusive) {
      const hit = this.findCoveringSegment(cursor);
      if (hit) {
        const takeEnd = Math.min(endExclusive, hit.end);
        pieces.push(hit.bytes.subarray(cursor - hit.start, takeEnd - hit.start));
        cursor = takeEnd;
        continue;
      }

      fetchedAny = true;
      const needed = endExclusive - cursor;
      const remainingBudget = this.maxBytesRead - this.bytesReadCount;
      if (needed > remainingBudget) {
        throw new B2RangeError(
          422,
          'b2-range-bytes-limit-exceeded',
          `reading ${needed} bytes exceeds remaining budget ${remainingBudget} (maxBytesRead=${this.maxBytesRead})`,
        );
      }
      const desired = Math.max(needed, this.prefetchWindowBytes);
      const fetchLen = Math.min(desired, remainingBudget, this.totalPackBytes - cursor);
      const seg = await this.fetchSegment(cursor, cursor + fetchLen - 1);
      const takeEnd = Math.min(endExclusive, seg.end);
      pieces.push(seg.bytes.subarray(cursor - seg.start, takeEnd - seg.start));
      cursor = takeEnd;
    }

    if (!fetchedAny) {
      this.cacheHitsCount += 1;
    }
    return pieces.length === 1 ? pieces[0] : concatBytes(pieces);
  }
}

export async function openB2RangeReader(
  adapter: B2RangeAdapter,
  env?: Record<string, unknown>,
  overrides?: B2RangeReaderOptions,
): Promise<B2RangeReader> {
  const base = parseB2RangeOptions(env);
  return B2RangeReader.open(adapter, { ...base, ...overrides });
}
