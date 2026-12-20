// Runtime-neutral Multi-Tier Storage Capability Router & TieredRangeReader
// for `yataverse.ontology.snapshot/v2` (`AWAI-4435`).
//
// Strictly ZERO `node:*` imports — 100% compatible with Node 22/24, browsers,
// and Cloudflare `workerd`.
//
// Capability grounding:
// - Backblaze B2 Immutable Range (`b2-immutable-range`): immutable CARv2 object store with
//   true HTTP Range reads (`206`), Object Lock (`supportsObjectLock: true`), $0 egress to
//   Cloudflare via Bandwidth Alliance, $6.95/TB-mo storage, and `supportsConditionalCas: false`
//   (immutable pack role refuses mutable HeadCAS pointer overwrites fail-closed).
// - Backblaze B2 Conditional HeadCAS (`b2-conditional-cas`): S3-compatible conditional ETag CAS
//   (`If-None-Match: "*"` on create, `If-Match: <etag>` on update, failing closed on HTTP 501
//   with `:ayatori.foundry/head-cas-unsupported`) aligned with `app-itonami-yataverse#407` and
//   the 2026-12-15 Backblaze B2-only policy (zero Cloudflare R2 bindings), $6.95/TB-mo, $0 egress.
// - Inga Quorum CAS (`inga-quorum-cas`): distributed 2f+1 quorum conditional HeadCAS
//   (`supportsConditionalCas: true`, $0 egress, zero R2 / zero DO).
// - L0 Aligned-Segment Edge Cache (`edge-aligned-cache`): Cloudflare Cache API immutable
//   fixed-size `200 OK` byte segments (`supportsConditionalCas: false`).
// - L1 LAN CAS (`lan-cas`, e.g. Mac mini LAN CAS) & Local SSD (`local-ssd`): low-latency
//   local/LAN tiers with atomic rename conditional CAS (`supportsConditionalCas: true`).

import type { AsyncRangeReader } from './carv2.mts';
import { SnapshotV2Error, concatBytes } from './codec.mts';

export type StorageBackendId =
  | 'edge-aligned-cache'
  | 'lan-cas'
  | 'b2-immutable-range'
  | 'b2-conditional-cas'
  | 'inga-quorum-cas'
  | 'local-ssd';

export interface StorageBackendProfile {
  readonly id: StorageBackendId;
  readonly label: string;
  readonly tierLevel: 0 | 1 | 2;
  readonly supportsRangeRead: boolean;
  readonly supportsConditionalCas: boolean;
  readonly supportsObjectLock: boolean;
  readonly egressToCloudflareUsdPerGb: number;
  readonly storageUsdPerTbMonth: number;
  readonly notes: string;
}

export const STORAGE_BACKEND_PROFILES: Readonly<Record<StorageBackendId, StorageBackendProfile>> = Object.freeze({
  'edge-aligned-cache': Object.freeze({
    id: 'edge-aligned-cache',
    label: 'Cloudflare L0 Aligned-Segment Edge Cache',
    tierLevel: 0,
    supportsRangeRead: true,
    supportsConditionalCas: false,
    supportsObjectLock: false,
    egressToCloudflareUsdPerGb: 0,
    storageUsdPerTbMonth: 0,
    notes: 'Immutable fixed-size 200 OK aligned byte segments via caches.default; non-authoritative read cache.',
  }),
  'lan-cas': Object.freeze({
    id: 'lan-cas',
    label: 'L1 LAN Content-Addressed Store (Mac mini Pool)',
    tierLevel: 1,
    supportsRangeRead: true,
    supportsConditionalCas: true,
    supportsObjectLock: false,
    egressToCloudflareUsdPerGb: 0,
    storageUsdPerTbMonth: 0,
    notes: 'Warm LAN CAS over Tailscale/local gigabit network; atomic rename supports local conditional CAS.',
  }),
  'b2-immutable-range': Object.freeze({
    id: 'b2-immutable-range',
    label: 'Backblaze B2 Immutable CARv2 Range Origin',
    tierLevel: 2,
    supportsRangeRead: true,
    supportsConditionalCas: false,
    supportsObjectLock: true,
    egressToCloudflareUsdPerGb: 0,
    storageUsdPerTbMonth: 6.95,
    notes:
      'Strictly for immutable CARv2 packs + Object Lock (refuses mutable HeadCAS writes fail-closed); $0 egress to Cloudflare via Bandwidth Alliance.',
  }),
  'b2-conditional-cas': Object.freeze({
    id: 'b2-conditional-cas',
    label: 'Backblaze B2 Conditional ETag HeadCAS',
    tierLevel: 2,
    supportsRangeRead: true,
    supportsConditionalCas: true,
    supportsObjectLock: true,
    egressToCloudflareUsdPerGb: 0,
    storageUsdPerTbMonth: 6.95,
    notes:
      'Backblaze B2 S3-compatible conditional ETag CAS (If-None-Match: "*" / If-Match: <etag>, fail-closed on HTTP 501) per app-itonami-yataverse#407; zero Cloudflare R2 bindings; $0 egress via Bandwidth Alliance.',
  }),
  'inga-quorum-cas': Object.freeze({
    id: 'inga-quorum-cas',
    label: 'Inga 2f+1 Quorum Conditional HeadCAS',
    tierLevel: 1,
    supportsRangeRead: true,
    supportsConditionalCas: true,
    supportsObjectLock: false,
    egressToCloudflareUsdPerGb: 0,
    storageUsdPerTbMonth: 0,
    notes:
      'Distributed 2f+1 quorum conditional HeadCAS for mutable head pointers without cloud R2 or Durable Objects.',
  }),
  'local-ssd': Object.freeze({
    id: 'local-ssd',
    label: 'Local NVMe / Extreme SSD Content-Addressed Store',
    tierLevel: 1,
    supportsRangeRead: true,
    supportsConditionalCas: true,
    supportsObjectLock: false,
    egressToCloudflareUsdPerGb: 0,
    storageUsdPerTbMonth: 0,
    notes: 'Host-local SSD storage with sub-millisecond pread range access and atomic rename conditional CAS.',
  }),
});

export function getStorageBackendProfile(id: StorageBackendId): StorageBackendProfile {
  const profile = STORAGE_BACKEND_PROFILES[id];
  if (!profile) {
    throw new SnapshotV2Error(':storage/unknown-backend', `unknown storage backend profile: ${String(id)}`);
  }
  return profile;
}

/**
 * Fail-closed capability guard for mutable HeadCAS / lease updates.
 *
 * Refuses any backend where `supportsConditionalCas === false` (notably
 * `b2-immutable-range` and `edge-aligned-cache`) with
 * `:storage/conditional-cas-unsupported`.
 */
export function assertHeadCasCapable(profile: StorageBackendProfile | StorageBackendId): StorageBackendProfile {
  const resolved = typeof profile === 'string' ? getStorageBackendProfile(profile) : profile;
  if (!resolved.supportsConditionalCas) {
    throw new SnapshotV2Error(
      ':storage/conditional-cas-unsupported',
      `storage backend "${resolved.id}" does not support conditional CAS (mutable HeadCAS / lease updates require b2-conditional-cas, inga-quorum-cas, lan-cas, or local-ssd)`,
    );
  }
  return resolved;
}

export type StorageOperationRole =
  | 'immutable-pack-origin'
  | 'mutable-head-cas'
  | 'edge-segment-cache'
  | 'lan-warm-cache'
  | 'local-warm-cache';

/** Select the canonical optimal storage backend profile for a given Yataverse role. */
export function selectOptimalBackend(role: StorageOperationRole): StorageBackendProfile {
  switch (role) {
    case 'immutable-pack-origin':
      return STORAGE_BACKEND_PROFILES['b2-immutable-range'];
    case 'mutable-head-cas':
      return assertHeadCasCapable(STORAGE_BACKEND_PROFILES['b2-conditional-cas']);
    case 'edge-segment-cache':
      return STORAGE_BACKEND_PROFILES['edge-aligned-cache'];
    case 'lan-warm-cache':
      return STORAGE_BACKEND_PROFILES['lan-cas'];
    case 'local-warm-cache':
      return STORAGE_BACKEND_PROFILES['local-ssd'];
  }
}

// ── TieredRangeReader (L0 Edge Segment Cache -> L1 Local/LAN CAS -> L2 B2 Origin) ──

export const DEFAULT_TIERED_SEGMENT_BYTES = 65_536;

export interface SegmentCacheTier {
  getSegment(packCid: string, segmentBytes: number, segIdx: number): Promise<Uint8Array | null>;
  putSegment?(packCid: string, segmentBytes: number, segIdx: number, bytes: Uint8Array): Promise<void>;
}

export interface MemorySegmentTierOptions {
  readonly maxSegments?: number;
  readonly maxBytes?: number;
}

/** Runtime-neutral bounded LRU segment cache tier (usable as L0 Edge or L1 LAN/Local cache). */
export class MemorySegmentTier implements SegmentCacheTier {
  readonly maxSegments: number;
  readonly maxBytes: number;
  private readonly entries = new Map<string, Uint8Array>();
  private storedBytes = 0;

  hits = 0;
  misses = 0;
  puts = 0;
  evictions = 0;

  constructor(options: MemorySegmentTierOptions = {}) {
    this.maxSegments = options.maxSegments ?? 4096;
    this.maxBytes = options.maxBytes ?? 256 * 1024 * 1024;
  }

  get size(): number {
    return this.entries.size;
  }

  get bytesStored(): number {
    return this.storedBytes;
  }

  clear(): void {
    this.entries.clear();
    this.storedBytes = 0;
    this.hits = 0;
    this.misses = 0;
    this.puts = 0;
    this.evictions = 0;
  }

  private keyFor(packCid: string, segmentBytes: number, segIdx: number): string {
    return `${packCid}/seg-${segmentBytes}/${segIdx}`;
  }

  async getSegment(packCid: string, segmentBytes: number, segIdx: number): Promise<Uint8Array | null> {
    const k = this.keyFor(packCid, segmentBytes, segIdx);
    const hit = this.entries.get(k);
    if (!hit) {
      this.misses += 1;
      return null;
    }
    this.entries.delete(k);
    this.entries.set(k, hit);
    this.hits += 1;
    return hit;
  }

  async putSegment(packCid: string, segmentBytes: number, segIdx: number, bytes: Uint8Array): Promise<void> {
    if (this.maxSegments <= 0 || this.maxBytes <= 0 || bytes.length > this.maxBytes) {
      return;
    }
    const k = this.keyFor(packCid, segmentBytes, segIdx);
    const copy = bytes.slice();
    const existing = this.entries.get(k);
    if (existing) {
      this.storedBytes -= existing.length;
      this.entries.delete(k);
    }
    while (
      this.entries.size > 0 &&
      (this.entries.size >= this.maxSegments || this.storedBytes + copy.length > this.maxBytes)
    ) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey)!;
      this.entries.delete(oldestKey);
      this.storedBytes -= oldest.length;
      this.evictions += 1;
    }
    this.entries.set(k, copy);
    this.storedBytes += copy.length;
    this.puts += 1;
  }
}

/**
 * Wrap a read-only `AsyncRangeReader` (such as a warm LAN CAS or local NVMe pack file)
 * as a `SegmentCacheTier` for L1 lookup.
 */
export function createRangeReaderSegmentTier(
  packCid: string,
  reader: AsyncRangeReader,
): SegmentCacheTier {
  return {
    async getSegment(reqPackCid: string, segmentBytes: number, segIdx: number): Promise<Uint8Array | null> {
      if (reqPackCid !== packCid) return null;
      const start = segIdx * segmentBytes;
      if (start < 0 || start >= reader.size) return null;
      const len = Math.min(segmentBytes, reader.size - start);
      const data = await reader.readRange(start, len);
      return data.length === len ? data : null;
    },
  };
}

export interface TieredBytesByTier {
  readonly l0: number;
  readonly l1: number;
  readonly l2: number;
}

export interface TieredRangeTelemetry {
  readonly l0Hits: number;
  readonly l1Hits: number;
  readonly l2OriginFetches: number;
  readonly bytesByTier: TieredBytesByTier;
  readonly segmentBytes: number;
  readonly totalSize: number;
}

export interface TieredRangeReaderOptions {
  readonly packCid: string;
  /** L0 Aligned-Segment Edge Cache (optional). */
  readonly l0?: SegmentCacheTier | null;
  /** L1 Local SSD / LAN CAS tier (optional). */
  readonly l1?: SegmentCacheTier | null;
  /** L2 Origin Range Reader (e.g. Backblaze B2 immutable range reader). Required. */
  readonly l2: AsyncRangeReader;
  /** Aligned segment size in bytes. Default: 65,536 (64 KiB). */
  readonly segmentBytes?: number;
  /** Optional explicit total size (defaults to `l2.size`). */
  readonly totalSize?: number;
  /** Automatically write-back fetched segments into upper writable tiers (`l1`, `l0`). Default: `true`. */
  readonly fillOnMiss?: boolean;
}

/**
 * Multi-tier `AsyncRangeReader` executing `L0 Edge Segment Cache -> L1 Local/LAN CAS -> L2 B2 Origin`
 * over fixed-size aligned segments with automatic cache fill and per-tier hit/byte telemetry.
 */
export class TieredRangeReader implements AsyncRangeReader {
  readonly packCid: string;
  readonly size: number;
  readonly segmentBytes: number;
  private readonly l0: SegmentCacheTier | null;
  private readonly l1: SegmentCacheTier | null;
  private readonly l2: AsyncRangeReader;
  private readonly fillOnMiss: boolean;

  private l0HitsCount = 0;
  private l1HitsCount = 0;
  private l2OriginFetchesCount = 0;
  private l0BytesCount = 0;
  private l1BytesCount = 0;
  private l2BytesCount = 0;

  constructor(options: TieredRangeReaderOptions) {
    if (!options.packCid) {
      throw new SnapshotV2Error(':storage/invalid-pack-cid', 'TieredRangeReader requires a non-empty packCid');
    }
    const segSize = options.segmentBytes ?? DEFAULT_TIERED_SEGMENT_BYTES;
    if (!Number.isInteger(segSize) || segSize <= 0) {
      throw new SnapshotV2Error(':storage/invalid-segment-size', `segmentBytes must be a positive integer, got ${segSize}`);
    }
    const total = options.totalSize ?? options.l2.size;
    if (!Number.isSafeInteger(total) || total < 0) {
      throw new SnapshotV2Error(':storage/invalid-size', `invalid totalSize: ${total}`);
    }
    this.packCid = options.packCid;
    this.size = total;
    this.segmentBytes = segSize;
    this.l0 = options.l0 ?? null;
    this.l1 = options.l1 ?? null;
    this.l2 = options.l2;
    this.fillOnMiss = options.fillOnMiss ?? true;
  }

  telemetry(): TieredRangeTelemetry {
    return {
      l0Hits: this.l0HitsCount,
      l1Hits: this.l1HitsCount,
      l2OriginFetches: this.l2OriginFetchesCount,
      bytesByTier: {
        l0: this.l0BytesCount,
        l1: this.l1BytesCount,
        l2: this.l2BytesCount,
      },
      segmentBytes: this.segmentBytes,
      totalSize: this.size,
    };
  }

  resetTelemetry(): void {
    this.l0HitsCount = 0;
    this.l1HitsCount = 0;
    this.l2OriginFetchesCount = 0;
    this.l0BytesCount = 0;
    this.l1BytesCount = 0;
    this.l2BytesCount = 0;
  }

  private async loadAlignedSegment(segIdx: number): Promise<Uint8Array> {
    const segStart = segIdx * this.segmentBytes;
    const expectedLen = Math.min(this.segmentBytes, this.size - segStart);

    // 1. L0 Edge Segment Cache
    if (this.l0) {
      const hit = await this.l0.getSegment(this.packCid, this.segmentBytes, segIdx);
      if (hit && hit.length === expectedLen) {
        this.l0HitsCount += 1;
        this.l0BytesCount += hit.length;
        return hit;
      }
    }

    // 2. L1 Local SSD / LAN CAS
    if (this.l1) {
      const hit = await this.l1.getSegment(this.packCid, this.segmentBytes, segIdx);
      if (hit && hit.length === expectedLen) {
        this.l1HitsCount += 1;
        this.l1BytesCount += hit.length;
        if (this.fillOnMiss && this.l0?.putSegment) {
          await this.l0.putSegment(this.packCid, this.segmentBytes, segIdx, hit);
        }
        return hit;
      }
    }

    // 3. L2 Origin Range (e.g. Backblaze B2)
    const originBytes = await this.l2.readRange(segStart, expectedLen);
    if (originBytes.length !== expectedLen) {
      throw new SnapshotV2Error(
        ':storage/short-origin-range',
        `L2 origin returned ${originBytes.length} bytes for segment ${segIdx}, expected ${expectedLen}`,
      );
    }
    this.l2OriginFetchesCount += 1;
    this.l2BytesCount += originBytes.length;

    if (this.fillOnMiss) {
      if (this.l1?.putSegment) {
        await this.l1.putSegment(this.packCid, this.segmentBytes, segIdx, originBytes);
      }
      if (this.l0?.putSegment) {
        await this.l0.putSegment(this.packCid, this.segmentBytes, segIdx, originBytes);
      }
    }
    return originBytes;
  }

  async readRange(offset: number, length: number): Promise<Uint8Array> {
    if (
      !Number.isSafeInteger(offset) ||
      !Number.isSafeInteger(length) ||
      offset < 0 ||
      length < 0 ||
      offset > this.size
    ) {
      throw new SnapshotV2Error(
        ':car/range-out-of-bounds',
        `TieredRangeReader range [${offset}, +${length}) exceeds ${this.size}`,
      );
    }
    const endExclusive = Math.min(this.size, offset + length);
    if (endExclusive === offset) {
      return new Uint8Array(0);
    }

    let cursor = offset;
    const pieces: Uint8Array[] = [];
    while (cursor < endExclusive) {
      const segIdx = Math.floor(cursor / this.segmentBytes);
      const segStart = segIdx * this.segmentBytes;
      const segBytes = await this.loadAlignedSegment(segIdx);
      const takeStart = cursor - segStart;
      const takeEnd = Math.min(endExclusive - segStart, segBytes.length);
      pieces.push(segBytes.subarray(takeStart, takeEnd));
      cursor = segStart + takeEnd;
    }

    return pieces.length === 1 ? pieces[0] : concatBytes(pieces);
  }
}
