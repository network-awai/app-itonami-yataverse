// True Backblaze B2 HTTP Range pass-through AsyncRangeReader for Cloudflare Workers
// (`yataverse.ontology.snapshot/v2`, AWAI-4435).
//
// Features:
// - Implements `AsyncRangeReader` (`size`, `readRange(offset, length)`) compatible with
//   `AsyncCarV2Reader`, `openPrivateSnapshotV2`, `openPrivateSnapshotServerView`, and
//   `openSnapshotV2SqlTables`.
// - Optional L0 Aligned-Segment Edge Cache (`EdgeSegmentCache` + Cloudflare `caches.default`
//   adapter + in-memory test/benchmark adapter) storing immutable fixed-size `200 OK` byte
//   segments keyed by `https://pack-cache.yataverse.internal/v2/${packCid}/seg-${segmentBytes}/${segIdx}`
//   with `Cache-Control: public, max-age=31536000, immutable` to eliminate variable-range
//   cache-key fragmentation while keeping per-segment memory bounded (<= 512 KiB).
// - Learns `totalPackBytes` via an initial L0 segment-0 hit, a `0..prefetch-1` Range probe
//   (parsing `Content-Range: bytes 0-END/TOTAL` and priming the in-request + edge caches in
//   1 subrequest), or via `HEAD` (`Content-Length`) when prefetch is disabled (`0`).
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

// Empirically validated 64 KiB knee across Arm C (0/25/60/120 ms RTT sweep over
// 0/16/32/64/128 KiB) and Arm F (live Backblaze B2 WAN) in
// `docs/evidence/snapshot-v2-b2-range-bench-20261214/`:
// - Cuts cold subrequests 2.1x–2.7x vs 0/16 KiB on rangeScan/projectColumns/SQL so
//   16k-entity packs stay safely below CF Workers' 45-subrequest ceiling.
// - Avoids 128 KiB's ~1.88x byte amplification and higher live B2 WAN p50 latency
//   (6,295 ms vs 5,765 ms on pointLookup with zero subrequest reduction).
// - Point-lookup-only WAN deployments may override via `SNAPSHOT_V2_PREFETCH_BYTES=16384`
//   / `SNAPSHOT_V2_EDGE_SEGMENT_BYTES=16384`.
export const DEFAULT_PREFETCH_WINDOW_BYTES = 65_536;
export const DEFAULT_ALIGNED_SEGMENT_BYTES = 65_536;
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
export const HEADER_EDGE_CACHE_HITS = 'yataverse-edge-cache-hits';
export const HEADER_EDGE_CACHE_MISSES = 'yataverse-edge-cache-misses';

const EDGE_SEGMENT_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const HEADER_EDGE_TOTAL_BYTES = 'x-yataverse-total-bytes';
const HEADER_EDGE_SEG_START = 'x-yataverse-segment-start';
const HEADER_EDGE_SEG_END = 'x-yataverse-segment-end';

export function edgeSegmentCacheUrl(packCid: string, segmentBytes: number, segIdx: number): string {
  return `https://pack-cache.yataverse.internal/v2/${packCid}/seg-${segmentBytes}/${segIdx}`;
}

/**
 * L0 Edge Cache interface storing immutable aligned `200 OK` fixed-size byte segments.
 * Compatible with Cloudflare Workers `caches.default` and in-memory test/benchmark adapters.
 */
export interface EdgeSegmentCache {
  match(keyUrl: string): Promise<Response | undefined>;
  put(keyUrl: string, response: Response): Promise<void>;
}

/** Minimal Cloudflare Workers Cache Storage shape (avoids DOM/CF global type drift). */
export interface CloudflareCacheLike {
  match(request: Request | string): Promise<Response | undefined>;
  put(request: Request | string, response: Response): Promise<void>;
}

/**
 * Adapter wrapping Cloudflare Workers `caches.default` (or an injected `CloudflareCacheLike`)
 * as an `EdgeSegmentCache`. Returns `null` when running outside `workerd` without `caches.default`.
 */
export function createCloudflareEdgeSegmentCache(
  cfCache?: CloudflareCacheLike | null,
): EdgeSegmentCache | null {
  const target: CloudflareCacheLike | undefined =
    cfCache ??
    (typeof globalThis !== 'undefined' &&
    'caches' in globalThis &&
    (globalThis as unknown as { caches?: { default?: CloudflareCacheLike } }).caches?.default
      ? (globalThis as unknown as { caches: { default: CloudflareCacheLike } }).caches.default
      : undefined);
  if (!target || typeof target.match !== 'function' || typeof target.put !== 'function') {
    return null;
  }
  return {
    async match(keyUrl: string): Promise<Response | undefined> {
      return target.match(new Request(keyUrl, { method: 'GET' }));
    },
    async put(keyUrl: string, response: Response): Promise<void> {
      await target.put(new Request(keyUrl, { method: 'GET' }), response);
    },
  };
}

export interface MemoryEdgeSegmentCacheOptions {
  readonly maxSegments?: number;
  readonly maxBytes?: number;
}

interface StoredEdgeEntry {
  readonly status: number;
  readonly headers: ReadonlyArray<readonly [string, string]>;
  readonly body: Uint8Array;
}

/**
 * Bounded LRU in-memory `EdgeSegmentCache` for tests, benchmarks, and non-CF runtimes.
 * Stores exact `200 OK` responses with cloned buffers so repeated `match()` calls are safe.
 */
export class MemoryEdgeSegmentCache implements EdgeSegmentCache {
  readonly maxSegments: number;
  readonly maxBytes: number;
  private readonly entries = new Map<string, StoredEdgeEntry>();
  private storedBytes = 0;

  hits = 0;
  misses = 0;
  puts = 0;
  evictions = 0;

  constructor(options: MemoryEdgeSegmentCacheOptions = {}) {
    this.maxSegments = options.maxSegments ?? 4096;
    this.maxBytes = options.maxBytes ?? 256 * 1024 * 1024;
  }

  get size(): number {
    return this.entries.size;
  }

  get bytesStored(): number {
    return this.storedBytes;
  }

  has(keyUrl: string): boolean {
    return this.entries.has(keyUrl);
  }

  keys(): string[] {
    return [...this.entries.keys()];
  }

  clear(): void {
    this.entries.clear();
    this.storedBytes = 0;
    this.hits = 0;
    this.misses = 0;
    this.puts = 0;
    this.evictions = 0;
  }

  resetStats(): void {
    this.hits = 0;
    this.misses = 0;
    this.puts = 0;
    this.evictions = 0;
  }

  async match(keyUrl: string): Promise<Response | undefined> {
    const entry = this.entries.get(keyUrl);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    this.entries.delete(keyUrl);
    this.entries.set(keyUrl, entry);
    this.hits += 1;
    const headers = new Headers();
    for (const [k, v] of entry.headers) headers.set(k, v);
    return new Response(entry.body.slice(), { status: entry.status, headers });
  }

  async put(keyUrl: string, response: Response): Promise<void> {
    if (response.status !== 200) return;
    const body = new Uint8Array(await response.arrayBuffer());
    if (this.maxSegments <= 0 || this.maxBytes <= 0 || body.length > this.maxBytes) {
      return;
    }
    const headers: Array<[string, string]> = [];
    response.headers.forEach((value, key) => {
      headers.push([key, value]);
    });
    const existing = this.entries.get(keyUrl);
    if (existing) {
      this.storedBytes -= existing.body.length;
      this.entries.delete(keyUrl);
    }
    while (
      this.entries.size > 0 &&
      (this.entries.size >= this.maxSegments || this.storedBytes + body.length > this.maxBytes)
    ) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey)!;
      this.entries.delete(oldestKey);
      this.storedBytes -= oldest.body.length;
      this.evictions += 1;
    }
    this.entries.set(keyUrl, { status: response.status, headers, body });
    this.storedBytes += body.length;
    this.puts += 1;
  }
}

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
  readonly alignedSegmentBytes?: number;
  readonly maxSubrequests?: number;
  readonly maxBytesRead?: number;
  readonly maxCachedSegments?: number;
  readonly maxCachedBytes?: number;
  /** Optional L0 Aligned-Segment Edge Cache (requires `packCid` to compute immutable segment URLs). */
  readonly edgeCache?: EdgeSegmentCache | null;
  /** Canonical pack CID used as the immutable cache namespace when `edgeCache` is provided. */
  readonly packCid?: string;
}

export interface B2RangeTelemetry {
  readonly rangeRequests: number;
  readonly bytesRead: number;
  readonly totalPackBytes: number;
  readonly cacheHits: number;
  readonly edgeCacheHits: number;
  readonly edgeCacheMisses: number;
  readonly prefetchWindowBytes: number;
  readonly alignedSegmentBytes: number;
  readonly maxSubrequests: number;
  readonly maxBytesRead: number;
}

interface ResolvedB2RangeOptions {
  readonly prefetchWindowBytes: number;
  readonly alignedSegmentBytes: number;
  readonly maxSubrequests: number;
  readonly maxBytesRead: number;
  readonly maxCachedSegments: number;
  readonly maxCachedBytes: number;
  readonly edgeCache: EdgeSegmentCache | null;
  readonly packCid: string | null;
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

export function parseAlignedSegmentBytes(raw: unknown, fallback = DEFAULT_ALIGNED_SEGMENT_BYTES): number {
  if (raw === undefined || raw === null || raw === '') {
    return fallback;
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(MAX_PREFETCH_WINDOW_BYTES, Math.floor(n)));
}

export function parseB2RangeOptions(
  env: Record<string, unknown> | undefined,
): Omit<ResolvedB2RangeOptions, 'edgeCache' | 'packCid'> {
  const prefetchWindowBytes = parsePrefetchWindowBytes(env?.SNAPSHOT_V2_PREFETCH_BYTES);
  const alignedSegmentBytes =
    env?.SNAPSHOT_V2_EDGE_SEGMENT_BYTES !== undefined &&
    env?.SNAPSHOT_V2_EDGE_SEGMENT_BYTES !== null &&
    env?.SNAPSHOT_V2_EDGE_SEGMENT_BYTES !== ''
      ? parseAlignedSegmentBytes(env.SNAPSHOT_V2_EDGE_SEGMENT_BYTES, DEFAULT_ALIGNED_SEGMENT_BYTES)
      : prefetchWindowBytes > 0
        ? prefetchWindowBytes
        : 0;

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
    alignedSegmentBytes,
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

function parsePositiveSafeIntHeader(raw: string | null): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^\d{1,15}$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parseNonNegativeSafeIntHeader(raw: string | null): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^\d{1,15}$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function buildEdgeSegmentResponse(
  body: Uint8Array,
  segStart: number,
  segEndInclusive: number,
  totalPackBytes: number,
): Response {
  return new Response(body.slice(), {
    status: 200,
    headers: {
      'content-type': 'application/octet-stream',
      'content-length': String(body.length),
      'cache-control': EDGE_SEGMENT_CACHE_CONTROL,
      [HEADER_EDGE_TOTAL_BYTES]: String(totalPackBytes),
      [HEADER_EDGE_SEG_START]: String(segStart),
      [HEADER_EDGE_SEG_END]: String(segEndInclusive),
    },
  });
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
    [HEADER_EDGE_CACHE_HITS]: String(t.edgeCacheHits),
    [HEADER_EDGE_CACHE_MISSES]: String(t.edgeCacheMisses),
  };
}

/**
 * Coalescing, bounded, fail-closed `AsyncRangeReader` over Backblaze B2 S3 `Range` requests,
 * with optional L0 Aligned-Segment Edge Cache (`EdgeSegmentCache`).
 * One instance is scoped to a single Worker request.
 */
export class B2RangeReader implements AsyncRangeReader {
  private readonly adapter: B2RangeAdapter;
  private readonly totalPackBytes: number;
  private readonly prefetchWindowBytes: number;
  private readonly alignedSegmentBytes: number;
  private readonly maxSubrequests: number;
  private readonly maxBytesRead: number;
  private readonly maxCachedSegments: number;
  private readonly maxCachedBytes: number;
  private readonly edgeCache: EdgeSegmentCache | null;
  private readonly packCid: string | null;

  private readonly cache = new Map<string, CachedSegment>();
  private cachedBytes = 0;
  private subrequestsUsed = 0;
  private rangeRequestsCount = 0;
  private bytesReadCount = 0;
  private cacheHitsCount = 0;
  private edgeCacheHitsCount = 0;
  private edgeCacheMissesCount = 0;

  private constructor(
    adapter: B2RangeAdapter,
    totalPackBytes: number,
    opts: ResolvedB2RangeOptions,
    initialSubrequests: number,
    initialRangeRequests: number,
    initialBytesRead: number,
    initialEdgeHits: number,
    initialEdgeMisses: number,
    initialSegment: CachedSegment | null,
  ) {
    this.adapter = adapter;
    this.totalPackBytes = totalPackBytes;
    this.prefetchWindowBytes = opts.prefetchWindowBytes;
    this.alignedSegmentBytes = opts.alignedSegmentBytes;
    this.maxSubrequests = opts.maxSubrequests;
    this.maxBytesRead = opts.maxBytesRead;
    this.maxCachedSegments = opts.maxCachedSegments;
    this.maxCachedBytes = opts.maxCachedBytes;
    this.edgeCache = opts.edgeCache;
    this.packCid = opts.packCid;
    this.subrequestsUsed = initialSubrequests;
    this.rangeRequestsCount = initialRangeRequests;
    this.bytesReadCount = initialBytesRead;
    this.edgeCacheHitsCount = initialEdgeHits;
    this.edgeCacheMissesCount = initialEdgeMisses;
    if (initialSegment) {
      this.insertCache(initialSegment);
    }
  }

  static async open(adapter: B2RangeAdapter, options: B2RangeReaderOptions = {}): Promise<B2RangeReader> {
    const prefetchWindowBytes =
      options.prefetchWindowBytes !== undefined
        ? parsePrefetchWindowBytes(options.prefetchWindowBytes)
        : DEFAULT_PREFETCH_WINDOW_BYTES;
    const alignedSegmentBytes =
      options.alignedSegmentBytes !== undefined
        ? parseAlignedSegmentBytes(options.alignedSegmentBytes, DEFAULT_ALIGNED_SEGMENT_BYTES)
        : prefetchWindowBytes > 0
          ? prefetchWindowBytes
          : 0;
    const opts: ResolvedB2RangeOptions = {
      prefetchWindowBytes,
      alignedSegmentBytes,
      maxSubrequests:
        options.maxSubrequests !== undefined
          ? Math.max(1, Math.min(MAX_ALLOWED_SUBREQUESTS, Math.floor(options.maxSubrequests)))
          : DEFAULT_MAX_SUBREQUESTS,
      maxBytesRead:
        options.maxBytesRead !== undefined
          ? Math.max(1, Math.min(MAX_ALLOWED_BYTES_READ, Math.floor(options.maxBytesRead)))
          : DEFAULT_MAX_BYTES_READ,
      maxCachedSegments: options.maxCachedSegments ?? DEFAULT_MAX_CACHED_SEGMENTS,
      maxCachedBytes: options.maxCachedBytes ?? DEFAULT_MAX_CACHED_BYTES,
      edgeCache: options.edgeCache ?? null,
      packCid: typeof options.packCid === 'string' && options.packCid.length > 0 ? options.packCid : null,
    };

    const useEdgeCache = opts.edgeCache !== null && opts.packCid !== null && opts.alignedSegmentBytes > 0;
    const initialWindow = useEdgeCache ? opts.alignedSegmentBytes : opts.prefetchWindowBytes;

    if (initialWindow > 0) {
      let initialEdgeMisses = 0;
      if (useEdgeCache && opts.alignedSegmentBytes <= opts.maxBytesRead) {
        const keyUrl = edgeSegmentCacheUrl(opts.packCid!, opts.alignedSegmentBytes, 0);
        const cachedRes = await opts.edgeCache!.match(keyUrl);
        if (cachedRes && cachedRes.status === 200) {
          const total = parsePositiveSafeIntHeader(cachedRes.headers.get(HEADER_EDGE_TOTAL_BYTES));
          const segStart = parseNonNegativeSafeIntHeader(cachedRes.headers.get(HEADER_EDGE_SEG_START));
          const segEnd = parseNonNegativeSafeIntHeader(cachedRes.headers.get(HEADER_EDGE_SEG_END));
          if (total !== null && segStart === 0 && segEnd === Math.min(total - 1, opts.alignedSegmentBytes - 1)) {
            const expectedLen = segEnd - segStart + 1;
            try {
              const body = await readExactBounded(cachedRes, expectedLen);
              const seg: CachedSegment = { key: `0:${expectedLen}`, start: 0, end: expectedLen, bytes: body };
              return new B2RangeReader(adapter, total, opts, 0, 0, 0, 1, 0, seg);
            } catch {
              // Fall through to B2 origin on corrupt/truncated edge entry.
            }
          } else {
            await cachedRes.body?.cancel();
          }
        }
        initialEdgeMisses = 1;
      }

      const probeLen = Math.min(initialWindow, opts.maxBytesRead);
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

      // Populate L0 Edge Cache only if segment 0 is a complete aligned segment.
      if (useEdgeCache && expectedEnd === Math.min(cr.total - 1, opts.alignedSegmentBytes - 1)) {
        const keyUrl = edgeSegmentCacheUrl(opts.packCid!, opts.alignedSegmentBytes, 0);
        await opts.edgeCache!.put(keyUrl, buildEdgeSegmentResponse(body, 0, expectedEnd, cr.total));
      }

      return new B2RangeReader(adapter, cr.total, opts, 1, 1, body.length, 0, initialEdgeMisses, seg);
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
    return new B2RangeReader(adapter, totalPackBytes, opts, 1, 0, 0, 0, 0, null);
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
      edgeCacheHits: this.edgeCacheHitsCount,
      edgeCacheMisses: this.edgeCacheMissesCount,
      prefetchWindowBytes: this.prefetchWindowBytes,
      alignedSegmentBytes: this.alignedSegmentBytes,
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

  private async fetchAlignedEdgeSegment(cursor: number): Promise<CachedSegment | null> {
    if (!this.edgeCache || !this.packCid || this.alignedSegmentBytes <= 0) {
      return null;
    }
    const segSize = this.alignedSegmentBytes;
    const segIdx = Math.floor(cursor / segSize);
    const segStart = segIdx * segSize;
    const segEnd = Math.min(this.totalPackBytes - 1, segStart + segSize - 1);
    const expectedLen = segEnd - segStart + 1;
    const keyUrl = edgeSegmentCacheUrl(this.packCid, segSize, segIdx);

    const cachedRes = await this.edgeCache.match(keyUrl);
    if (cachedRes && cachedRes.status === 200) {
      const total = parsePositiveSafeIntHeader(cachedRes.headers.get(HEADER_EDGE_TOTAL_BYTES));
      const cStart = parseNonNegativeSafeIntHeader(cachedRes.headers.get(HEADER_EDGE_SEG_START));
      const cEnd = parseNonNegativeSafeIntHeader(cachedRes.headers.get(HEADER_EDGE_SEG_END));
      if (total === this.totalPackBytes && cStart === segStart && cEnd === segEnd) {
        try {
          const body = await readExactBounded(cachedRes, expectedLen);
          this.edgeCacheHitsCount += 1;
          const seg: CachedSegment = {
            key: `${segStart}:${segEnd + 1}`,
            start: segStart,
            end: segEnd + 1,
            bytes: body,
          };
          this.insertCache(seg);
          return seg;
        } catch {
          // Fall through to B2 origin fetch on malformed/truncated edge entry.
        }
      } else {
        await cachedRes.body?.cancel();
      }
    }

    this.edgeCacheMissesCount += 1;
    const remainingBudget = this.maxBytesRead - this.bytesReadCount;
    if (expectedLen > remainingBudget) {
      // Budget too tight for a full aligned segment; let caller fall back to exact unaligned range read.
      return null;
    }
    const seg = await this.fetchSegment(segStart, segEnd);
    await this.edgeCache.put(keyUrl, buildEdgeSegmentResponse(seg.bytes, segStart, segEnd, this.totalPackBytes));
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

      if (this.edgeCache && this.packCid && this.alignedSegmentBytes > 0) {
        const alignedSeg = await this.fetchAlignedEdgeSegment(cursor);
        if (alignedSeg) {
          const takeEnd = Math.min(endExclusive, alignedSeg.end);
          pieces.push(alignedSeg.bytes.subarray(cursor - alignedSeg.start, takeEnd - alignedSeg.start));
          cursor = takeEnd;
          continue;
        }
      }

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
