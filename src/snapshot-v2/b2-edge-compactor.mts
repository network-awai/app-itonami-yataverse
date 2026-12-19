// Runtime-neutral Backblaze B2 HeadCAS (`b2-conditional-cas`, `r2Used=false`, `0 DO`)
// + `O(Δ)` Delta-Pack `PUT` + `K <= 16` Asynchronous Compaction + L0 64 KiB Edge Cache
// Coordinator for `yataverse.ontology.snapshot/v2` (`AWAI-4482` / ADR Phase 3).
//
// Strictly ZERO `node:*` imports, ZERO Cloudflare R2 bindings, and ZERO Durable Objects —
// 100% compatible with Node 22/24, browsers, and Cloudflare `workerd`.
//
// Design invariants:
// 1. Immutable CARv2 packs (delta packs + compacted base packs) are stored ONLY on
//    `b2-immutable-range` (`r2Used: false`, `$0/GB` Cloudflare Bandwidth Alliance egress).
// 2. Mutable branch head pointers (`B2BranchHeadDescriptor`) are stored ONLY via
//    `b2-conditional-cas` (`AyatoriHeadCasPort` / `createB2HeadCas`: `If-None-Match: "*"`
//    and `If-Match: <etag>`; on HTTP 501 from Backblaze B2, check-then-write with a read-back,
//    failing closed with `:ayatori.foundry/head-cas-unsupported` only when no write is possible,
//    and on stale writes with `:store/head-cas-conflict`).
// 3. WAN delta-chain length is strictly bounded at `K <= 16` (`MAX_ALLOWED_WAN_DELTA_CHAIN = 16`),
//    matching the empirically verified WAN Range open knee (`K=0: 1.03s`, `K=16: 12.18s`,
//    avoiding `K=64: 136.82s` / `K=256: 550.48s`).
// 4. Edge reads wrap B2 Range readers in `TieredRangeReader` over L0 64 KiB aligned segments
//    (`DEFAULT_TIERED_SEGMENT_BYTES = 65_536`) feeding `DeltaChainOverlayReader`.

import type { OntologyModel } from '../osdk/model.mts';
import {
  assertAyatoriHeadCasCapable,
  type AyatoriHeadCasPort,
  type HeadCasRecord,
  type IpldBlockStore,
} from '../ayatori-foundry/ipld-commits.mts';
import {
  MemoryRangeReader,
  type AsyncRangeReader,
} from './carv2.mts';
import {
  CidLink,
  ExactF64,
  MH_SHA2_256,
  SnapshotV2Error,
  bytesToHex,
  decodeCanonicalDagCbor,
  encodeCanonicalDagCbor,
  encodeDagCborBlock,
  encodeRawBlock,
  encodeUtf8,
  sha256Bytes,
  verifyBlock,
} from './codec.mts';
import {
  compareLexUtf8,
  openSnapshotV2,
  writeSnapshotV2,
  type EdgeRecord,
  type EntityRecord,
  type SnapshotV2Profile,
} from './layouts.mts';
import type { LossDeclaration } from './oac-projection.mts';
import {
  compactSnapshotPacks,
  type PackCompactionReceipt,
} from './pack-compactor.mts';
import type { PageCompressionOptions } from './page-compression.mts';
import type { StoreLinkRecord, StorePrimaryKey, StoreRow } from './store-persistence.mts';
import {
  DEFAULT_TIERED_SEGMENT_BYTES,
  TieredRangeReader,
  assertHeadCasCapable,
  selectOptimalBackend,
  type SegmentCacheTier,
} from './tier-router.mts';
import {
  DeltaChainOverlayReader,
  decodeAndVerifyDeltaPackCarV2,
  type DeltaPackManifest,
} from './write-engine.mts';

export const B2_BRANCH_HEAD_SCHEMA = 'yataverse.snapshot-v2.b2-branch-head/v1';
export const DEFAULT_WAN_MAX_DELTA_CHAIN = 16;
export const MAX_ALLOWED_WAN_DELTA_CHAIN = 16;
export const DEFAULT_EDGE_CACHE_SEGMENT_BYTES = DEFAULT_TIERED_SEGMENT_BYTES; // 65,536 (64 KiB)

/** Immutable CARv2 pack storage contract (backed by `b2-immutable-range`, zero R2). */
export interface B2ImmutablePackStore {
  putPack(packCid: string, bytes: Uint8Array): Promise<void>;
  getPackBytes(packCid: string): Promise<Uint8Array>;
  getPackRangeReader(packCid: string): Promise<AsyncRangeReader>;
}

/** Integrity-protected branch head pointer persisted via `b2-conditional-cas`. */
export interface B2BranchHeadDescriptor {
  readonly schema: typeof B2_BRANCH_HEAD_SCHEMA;
  readonly ontologyId: string;
  readonly branch: string;
  readonly headCommitCid: string;
  readonly basePackCid: string | null;
  readonly baseManifestCid: string | null;
  readonly deltaPackCids: readonly string[];
  readonly schemaCid: string;
  readonly seq: number;
  readonly canonicalSha256: string;
  readonly r2Used: false;
  readonly headCasBackend: 'b2-conditional-cas';
  readonly updatedAtMs: number;
}

export interface B2BranchHeadSnapshot {
  readonly descriptor: B2BranchHeadDescriptor;
  readonly descriptorBlockCid: string;
  readonly casRecord: HeadCasRecord;
}

export interface B2EdgeCompactionCoordinatorOptions {
  readonly packStore: B2ImmutablePackStore;
  readonly headCas: AyatoriHeadCasPort;
  readonly blockStore: IpldBlockStore;
  readonly model: OntologyModel;
  /** Optional L0 64 KiB aligned edge segment cache (e.g., Cloudflare `caches.default` or `MemorySegmentTier`). */
  readonly edgeCache?: SegmentCacheTier | null;
  /** Aligned L0 segment size in bytes. Default: 65,536 (64 KiB). */
  readonly edgeSegmentBytes?: number;
  /** WAN compaction trigger ceiling `K` (must be in `[1, 16]`). Default: 16. */
  readonly maxDeltaChain?: number;
  /** Optional Per-Page Zstd compression applied during `K <= 16` compaction. */
  readonly compression?: PageCompressionOptions;
  /** Optional background task scheduler (e.g. Cloudflare Workers `ctx.waitUntil`). */
  readonly scheduleBackground?: (task: Promise<unknown>) => void;
  readonly lossDeclarations?: readonly LossDeclaration[];
  readonly profile?: Partial<SnapshotV2Profile>;
  readonly now?: () => number;
}

export interface PublishDeltaPackParams {
  readonly ontologyId: string;
  readonly branch: string;
  readonly deltaPackBytes: Uint8Array;
  readonly expectedHeadCommitCid?: string | null;
  /** Trigger compaction when `deltaPackCids.length >= maxDeltaChain`. Default: `true`. */
  readonly autoCompact?: boolean;
  /**
   * - `'async'` (default): returns immediately after `O(Δ)` PUT + B2 HeadCAS flip and runs
   *   compaction asynchronously (registering with `scheduleBackground` / `waitUntil` if provided).
   * - `'inline'`: awaits compaction before resolving.
   */
  readonly compactionMode?: 'async' | 'inline';
  readonly compression?: PageCompressionOptions;
}

export interface PublishDeltaPackResult {
  readonly head: B2BranchHeadSnapshot;
  readonly deltaPackCid: string;
  readonly deltaPackBytesLength: number;
  readonly deltaChainDepth: number;
  readonly compactionScheduled: boolean;
  readonly compactionPromise: Promise<B2AsyncCompactionResult> | null;
  readonly compaction: B2AsyncCompactionResult | null;
  readonly r2Used: false;
  readonly headCasBackend: 'b2-conditional-cas';
}

export interface B2AsyncCompactionResult {
  readonly compacted: boolean;
  readonly reason: 'compacted' | 'already-compacted' | 'cas-conflict-retryable' | 'branch-not-found';
  readonly ontologyId: string;
  readonly branch: string;
  readonly compactedDeltaCount: number;
  readonly previousBasePackCid: string | null;
  readonly newBasePackCid: string | null;
  readonly newBaseManifestCid: string | null;
  readonly head: B2BranchHeadSnapshot | null;
  readonly receipt: PackCompactionReceipt | null;
  readonly r2Used: false;
  readonly headCasBackend: 'b2-conditional-cas';
}

export interface OpenedB2EdgeOverlay {
  readonly head: B2BranchHeadSnapshot;
  readonly reader: DeltaChainOverlayReader;
  readonly baseTieredReader: TieredRangeReader | null;
  readonly deltaTieredReaders: readonly TieredRangeReader[];
}

function branchScopeKey(ontologyId: string, branch: string): string {
  return `snapshot-v2:${ontologyId}:${branch}`;
}

function computeDescriptorCanonicalSha256(
  fields: Omit<B2BranchHeadDescriptor, 'canonicalSha256'>,
): string {
  return bytesToHex(sha256Bytes(encodeCanonicalDagCbor(fields)));
}

function encodeBranchHeadDescriptor(
  fields: Omit<B2BranchHeadDescriptor, 'canonicalSha256'>,
): { descriptor: B2BranchHeadDescriptor; cid: string; bytes: Uint8Array } {
  const canonicalSha256 = computeDescriptorCanonicalSha256(fields);
  const descriptor: B2BranchHeadDescriptor = {
    ...fields,
    canonicalSha256,
  };
  const { cid, raw } = encodeDagCborBlock(descriptor);
  return { descriptor, cid, bytes: raw };
}

function decodeAndVerifyBranchHeadDescriptor(
  expectedCid: string,
  bytes: Uint8Array,
  maxDeltaChain: number,
): B2BranchHeadDescriptor {
  verifyBlock(expectedCid, bytes);
  const raw = decodeCanonicalDagCbor<Record<string, unknown>>(bytes);
  if (!raw || raw.schema !== B2_BRANCH_HEAD_SCHEMA) {
    throw new SnapshotV2Error(
      ':storage/invalid-branch-head',
      `unexpected branch head schema: ${String(raw?.schema)}`,
    );
  }
  if (raw.r2Used !== false || raw.headCasBackend !== 'b2-conditional-cas') {
    throw new SnapshotV2Error(
      ':storage/r2-forbidden',
      `branch head must enforce r2Used=false and headCasBackend="b2-conditional-cas"`,
    );
  }
  const deltaPackCids = Array.isArray(raw.deltaPackCids)
    ? raw.deltaPackCids.map((x) => String(x))
    : null;
  if (!deltaPackCids) {
    throw new SnapshotV2Error(':storage/invalid-branch-head', 'deltaPackCids must be an array');
  }
  if (deltaPackCids.length > maxDeltaChain) {
    throw new SnapshotV2Error(
      ':compaction/delta-chain-limit-exceeded',
      `deltaPackCids length ${deltaPackCids.length} exceeds WAN ceiling K=${maxDeltaChain}`,
    );
  }

  const unsignedFields: Omit<B2BranchHeadDescriptor, 'canonicalSha256'> = {
    schema: B2_BRANCH_HEAD_SCHEMA,
    ontologyId: String(raw.ontologyId),
    branch: String(raw.branch),
    headCommitCid: String(raw.headCommitCid),
    basePackCid: raw.basePackCid === null || raw.basePackCid === undefined ? null : String(raw.basePackCid),
    baseManifestCid:
      raw.baseManifestCid === null || raw.baseManifestCid === undefined ? null : String(raw.baseManifestCid),
    deltaPackCids,
    schemaCid: String(raw.schemaCid),
    seq: Number(raw.seq),
    r2Used: false,
    headCasBackend: 'b2-conditional-cas',
    updatedAtMs: Number(raw.updatedAtMs),
  };
  const expectedDigest = computeDescriptorCanonicalSha256(unsignedFields);
  const actualDigest = String(raw.canonicalSha256 ?? '');
  if (actualDigest !== expectedDigest) {
    throw new SnapshotV2Error(
      ':storage/branch-head-digest-mismatch',
      `branch head canonicalSha256 mismatch: expected ${expectedDigest}, got ${actualDigest}`,
    );
  }

  return {
    ...unsignedFields,
    canonicalSha256: actualDigest,
  };
}

function pkToEid(pk: StorePrimaryKey): bigint {
  if (typeof pk === 'number' && Number.isSafeInteger(pk) && pk > 0) {
    return BigInt(pk);
  }
  const digest = sha256Bytes(encodeUtf8(JSON.stringify(pk)));
  let acc = 0n;
  for (let i = 0; i < 8; i++) {
    acc = (acc << 8n) | BigInt(digest[i]);
  }
  // Keep positive signed 63-bit integer
  const masked = acc & ((1n << 62n) - 1n);
  return masked === 0n ? 1n : masked;
}

function rowToEntityRecord(
  model: OntologyModel,
  typeName: string,
  row: StoreRow,
  txEpoch: bigint,
): EntityRecord {
  const typeDef = model.objectTypes[typeName];
  if (!typeDef) {
    throw new SnapshotV2Error(':store/object-type-not-found', `unknown objectType "${typeName}"`);
  }
  const pk = row[typeDef.primaryKey] as StorePrimaryKey;
  const eid = pkToEid(pk);
  const rowJsonBytes = encodeUtf8(
    JSON.stringify(row, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
  );
  const { cid: rowCid } = encodeRawBlock(rowJsonBytes);
  const rawTitle = row[typeDef.titleProperty] ?? row.name ?? pk;
  const rawByteSize = row.byteSize ?? row.size ?? BigInt(rowJsonBytes.length);
  let byteSizeBig: bigint;
  if (typeof rawByteSize === 'bigint') byteSizeBig = rawByteSize;
  else if (typeof rawByteSize === 'number' && Number.isSafeInteger(rawByteSize)) byteSizeBig = BigInt(rawByteSize);
  else if (typeof rawByteSize === 'string' && /^-?\d+$/.test(rawByteSize)) byteSizeBig = BigInt(rawByteSize);
  else byteSizeBig = BigInt(rowJsonBytes.length);

  const rawRatio = typeof row.commentRatio === 'number' && Number.isFinite(row.commentRatio) ? row.commentRatio : 0.0;

  return {
    eid,
    entityClass: `:osdk/${typeName}`,
    name: String(rawTitle),
    domain: model.id,
    relPath: `${model.id}/${typeName}/${String(pk)}`,
    byteSize: byteSizeBig,
    lineCount: BigInt(Object.keys(row).length),
    symbolCount: BigInt(Object.keys(typeDef.properties).length),
    exportCount: 1n,
    commentRatio: ExactF64.fromNumber(rawRatio),
    isPureForm: true,
    hasExports: true,
    sourceCid: new CidLink(rowCid, ':cid/source-form'),
    txEpoch,
  };
}

function entityMapKey(entityClass: string, eid: bigint): string {
  return `${entityClass}\x1f${eid.toString()}`;
}

function edgeMapKey(edge: EdgeRecord): string {
  return `${edge.srcEid.toString()}\x1f${edge.relKind}\x1f${edge.dstEid.toString()}`;
}

function applyDeltaManifestToRecords(
  model: OntologyModel,
  manifest: DeltaPackManifest,
  entities: Map<string, EntityRecord>,
  edges: Map<string, EdgeRecord>,
): void {
  for (const [typeName, pks] of Object.entries(manifest.objectDeletes)) {
    const entityClass = `:osdk/${typeName}`;
    for (const pk of pks) {
      entities.delete(entityMapKey(entityClass, pkToEid(pk)));
    }
  }
  for (const [typeName, rows] of Object.entries(manifest.objectUpserts)) {
    for (const row of rows) {
      const rec = rowToEntityRecord(model, typeName, row, manifest.epoch);
      entities.set(entityMapKey(rec.entityClass, rec.eid), rec);
    }
  }
  for (const delLink of manifest.linkDeletes) {
    const edge: EdgeRecord = {
      srcEid: pkToEid(delLink.sourcePrimaryKey),
      relKind: ':kotoba/requires',
      dstEid: pkToEid(delLink.targetPrimaryKey),
    };
    edges.delete(edgeMapKey(edge));
  }
  for (const addLink of manifest.linkUpserts) {
    const edge: EdgeRecord = {
      srcEid: pkToEid(addLink.sourcePrimaryKey),
      relKind: ':kotoba/requires',
      dstEid: pkToEid(addLink.targetPrimaryKey),
    };
    edges.set(edgeMapKey(edge), edge);
  }
}

/**
 * Runtime-neutral coordinator wiring:
 * - `b2-immutable-range` (`O(Δ)` Delta-pack `PUT` + compacted base packs, `r2Used=false`)
 * - `b2-conditional-cas` (atomic ETag branch head CAS, `0 DO`, `r2Used=false`)
 * - `K <= 16` async background compaction (`compactSnapshotPacks` + optional Per-Page Zstd)
 * - L0 64 KiB aligned edge cache (`TieredRangeReader`) feeding `DeltaChainOverlayReader`.
 */
export class B2EdgeCompactionCoordinator {
  readonly maxDeltaChain: number;
  readonly edgeSegmentBytes: number;
  private readonly packStore: B2ImmutablePackStore;
  private readonly headCas: AyatoriHeadCasPort;
  private readonly blockStore: IpldBlockStore;
  private readonly model: OntologyModel;
  private readonly edgeCache: SegmentCacheTier | null;
  private readonly compression?: PageCompressionOptions;
  private readonly scheduleBackground?: (task: Promise<unknown>) => void;
  private readonly lossDeclarations: readonly LossDeclaration[];
  private readonly profile: Partial<SnapshotV2Profile>;
  private readonly now: () => number;

  constructor(options: B2EdgeCompactionCoordinatorOptions) {
    // Enforce Backblaze B2-only capability contract fail-closed (r2Used=false, 0 DO)
    const mutableBackend = selectOptimalBackend('mutable-head-cas');
    assertHeadCasCapable(mutableBackend);
    if (mutableBackend.id !== 'b2-conditional-cas') {
      throw new SnapshotV2Error(
        ':storage/invalid-head-cas-backend',
        `expected b2-conditional-cas for mutable-head-cas, got ${mutableBackend.id}`,
      );
    }
    assertAyatoriHeadCasCapable(options.headCas);

    const maxK = options.maxDeltaChain ?? DEFAULT_WAN_MAX_DELTA_CHAIN;
    if (!Number.isInteger(maxK) || maxK < 1 || maxK > MAX_ALLOWED_WAN_DELTA_CHAIN) {
      throw new SnapshotV2Error(
        ':compaction/invalid-chain-limit',
        `maxDeltaChain must be an integer in [1, ${MAX_ALLOWED_WAN_DELTA_CHAIN}], got ${String(maxK)}`,
      );
    }

    const segBytes = options.edgeSegmentBytes ?? DEFAULT_EDGE_CACHE_SEGMENT_BYTES;
    if (!Number.isInteger(segBytes) || segBytes <= 0) {
      throw new SnapshotV2Error(
        ':storage/invalid-segment-size',
        `edgeSegmentBytes must be a positive integer, got ${String(segBytes)}`,
      );
    }

    this.packStore = options.packStore;
    this.headCas = options.headCas;
    this.blockStore = options.blockStore;
    this.model = options.model;
    this.edgeCache = options.edgeCache ?? null;
    this.edgeSegmentBytes = segBytes;
    this.maxDeltaChain = maxK;
    this.compression = options.compression;
    this.scheduleBackground = options.scheduleBackground;
    this.lossDeclarations = options.lossDeclarations ?? [];
    this.profile = options.profile ?? { includeColumnDag: true, includePagedCsr: true };
    this.now = options.now ?? (() => Date.now());
  }

  /** Read and cryptographically verify the current branch head descriptor from `b2-conditional-cas`. */
  async readBranchHead(ontologyId: string, branch: string): Promise<B2BranchHeadSnapshot | null> {
    const casRecord = await this.headCas.get(branchScopeKey(ontologyId, branch));
    if (!casRecord) return null;
    const rawBlock = await this.blockStore.get(casRecord.headCid);
    if (!rawBlock) {
      throw new SnapshotV2Error(
        ':block/missing',
        `branch head descriptor block ${casRecord.headCid} missing from blockStore`,
      );
    }
    const descriptor = decodeAndVerifyBranchHeadDescriptor(
      casRecord.headCid,
      rawBlock,
      this.maxDeltaChain,
    );
    return {
      descriptor,
      descriptorBlockCid: casRecord.headCid,
      casRecord,
    };
  }

  /**
   * Publish ONE `O(Δ)` delta CARv2 `0x0401` pack to `b2-immutable-range`, atomically advance
   * the branch head pointer in `b2-conditional-cas`, and schedule (or inline-run) `K <= 16`
   * compaction when the chain reaches `maxDeltaChain`.
   */
  async publishDeltaPack(params: PublishDeltaPackParams): Promise<PublishDeltaPackResult> {
    const {
      ontologyId,
      branch,
      deltaPackBytes,
      expectedHeadCommitCid,
      autoCompact = true,
      compactionMode = 'async',
      compression,
    } = params;

    // 1. Verify delta pack integrity fail-closed before any upload
    const computedPackCid = encodeRawBlock(deltaPackBytes, MH_SHA2_256).cid;
    const decoded = decodeAndVerifyDeltaPackCarV2(deltaPackBytes, computedPackCid);
    if (decoded.manifest.branch !== branch) {
      throw new SnapshotV2Error(
        ':delta-pack/branch-mismatch',
        `delta pack branch "${decoded.manifest.branch}" != target branch "${branch}"`,
      );
    }

    // 2. Upload ONLY the O(Δ) delta CARv2 pack to B2 immutable pack storage
    await this.packStore.putPack(computedPackCid, deltaPackBytes);

    // 3. Read current B2 HeadCAS state and check expectedHeadCommitCid + K <= 16 ceiling
    const scopeKey = branchScopeKey(ontologyId, branch);
    let current = await this.readBranchHead(ontologyId, branch);

    if (expectedHeadCommitCid !== undefined) {
      const actualHeadCommit = current?.descriptor.headCommitCid ?? null;
      if (actualHeadCommit !== expectedHeadCommitCid) {
        throw new SnapshotV2Error(
          ':store/head-cas-conflict',
          `expected head commit ${String(expectedHeadCommitCid)}, got ${String(actualHeadCommit)}`,
        );
      }
    }

    if (current && current.descriptor.deltaPackCids.length >= this.maxDeltaChain) {
      if (compactionMode === 'inline') {
        const preCompact = await this.compactBranch({ ontologyId, branch, compression });
        if (!preCompact.compacted || !preCompact.head) {
          throw new SnapshotV2Error(
            ':compaction/delta-chain-limit-exceeded',
            `branch "${branch}" reached K=${this.maxDeltaChain} and could not compact (${preCompact.reason})`,
          );
        }
        current = preCompact.head;
      } else {
        throw new SnapshotV2Error(
          ':compaction/delta-chain-limit-exceeded',
          `branch "${branch}" already has K=${current.descriptor.deltaPackCids.length} uncompacted deltas (limit ${this.maxDeltaChain}); compact before publishing further deltas`,
        );
      }
    }

    const nextDeltaPackCids = [...(current?.descriptor.deltaPackCids ?? []), computedPackCid];
    const nextVersion = (current?.casRecord.version ?? 0) + 1;
    const expectedEtag = current?.casRecord.etag ?? null;

    const { descriptor, cid: descriptorCid, bytes: descriptorBytes } = encodeBranchHeadDescriptor({
      schema: B2_BRANCH_HEAD_SCHEMA,
      ontologyId,
      branch,
      headCommitCid: decoded.commitCid,
      basePackCid: current?.descriptor.basePackCid ?? null,
      baseManifestCid: current?.descriptor.baseManifestCid ?? null,
      deltaPackCids: nextDeltaPackCids,
      schemaCid: decoded.manifest.schemaCid,
      seq: decoded.manifest.seq,
      r2Used: false,
      headCasBackend: 'b2-conditional-cas',
      updatedAtMs: this.now(),
    });

    await this.blockStore.put(descriptorCid, descriptorBytes);

    const casResult = await this.headCas.compareAndSet(
      scopeKey,
      current?.descriptorBlockCid ?? null,
      descriptorCid,
      current?.casRecord ?? null,
    );
    if (!casResult.ok) {
      throw new SnapshotV2Error(
        ':store/head-cas-conflict',
        `Backblaze B2 HeadCAS conflict on ${scopeKey} (current head ${casResult.current?.headCid ?? 'null'})`,
      );
    }

    const headSnapshot: B2BranchHeadSnapshot = {
      descriptor,
      descriptorBlockCid: descriptorCid,
      casRecord: casResult.record,
    };

    // 4. Trigger K <= 16 compaction when threshold reached
    let compactionScheduled = false;
    let compactionPromise: Promise<B2AsyncCompactionResult> | null = null;
    let compaction: B2AsyncCompactionResult | null = null;
    let finalHead = headSnapshot;

    if (autoCompact && nextDeltaPackCids.length >= this.maxDeltaChain) {
      if (compactionMode === 'inline') {
        compaction = await this.compactBranch({ ontologyId, branch, compression });
        if (compaction.compacted && compaction.head) {
          finalHead = compaction.head;
        }
      } else {
        compactionScheduled = true;
        compactionPromise = this.compactBranch({ ontologyId, branch, compression });
        this.scheduleBackground?.(compactionPromise);
      }
    }

    return {
      head: finalHead,
      deltaPackCid: computedPackCid,
      deltaPackBytesLength: deltaPackBytes.length,
      deltaChainDepth: finalHead.descriptor.deltaPackCids.length,
      compactionScheduled,
      compactionPromise,
      compaction,
      r2Used: false,
      headCasBackend: 'b2-conditional-cas',
    };
  }

  /**
   * Asynchronously compact `basePack + K delta packs` (`K <= 16`) into ONE deduplicated,
   * optionally Per-Page Zstd CARv2 `0x0401` base pack on `b2-immutable-range`, then atomically
   * reset `deltaPackCids = []` (`K = 0`) in `b2-conditional-cas` via `If-Match: <etag>`.
   */
  async compactBranch(params: {
    readonly ontologyId: string;
    readonly branch: string;
    readonly compression?: PageCompressionOptions;
  }): Promise<B2AsyncCompactionResult> {
    const { ontologyId, branch } = params;
    const effectiveCompression = params.compression ?? this.compression;
    const current = await this.readBranchHead(ontologyId, branch);

    if (!current) {
      return {
        compacted: false,
        reason: 'branch-not-found',
        ontologyId,
        branch,
        compactedDeltaCount: 0,
        previousBasePackCid: null,
        newBasePackCid: null,
        newBaseManifestCid: null,
        head: null,
        receipt: null,
        r2Used: false,
        headCasBackend: 'b2-conditional-cas',
      };
    }

    const { descriptor, casRecord } = current;
    if (descriptor.deltaPackCids.length === 0) {
      return {
        compacted: false,
        reason: 'already-compacted',
        ontologyId,
        branch,
        compactedDeltaCount: 0,
        previousBasePackCid: descriptor.basePackCid,
        newBasePackCid: descriptor.basePackCid,
        newBaseManifestCid: descriptor.baseManifestCid,
        head: current,
        receipt: null,
        r2Used: false,
        headCasBackend: 'b2-conditional-cas',
      };
    }

    // 1. Load and verify previous base pack (if any)
    const entities = new Map<string, EntityRecord>();
    const edges = new Map<string, EdgeRecord>();

    if (descriptor.basePackCid) {
      const baseBytes = await this.packStore.getPackBytes(descriptor.basePackCid);
      const computedBaseCid = encodeRawBlock(baseBytes, MH_SHA2_256).cid;
      if (computedBaseCid !== descriptor.basePackCid) {
        throw new SnapshotV2Error(
          ':block/cid-mismatch',
          `base pack CID mismatch: expected ${descriptor.basePackCid}, got ${computedBaseCid}`,
        );
      }
      const baseReader = openSnapshotV2(baseBytes, { compression: effectiveCompression });
      for (const ent of baseReader.scanEntities()) {
        entities.set(entityMapKey(ent.entityClass, ent.eid), ent);
      }
      for (const edge of baseReader.scanEdges()) {
        edges.set(edgeMapKey(edge), edge);
      }
    }

    // 2. Fetch, verify, and replay all K delta CARv2 packs in chronological order
    for (const deltaPackCid of descriptor.deltaPackCids) {
      const deltaBytes = await this.packStore.getPackBytes(deltaPackCid);
      const decoded = decodeAndVerifyDeltaPackCarV2(deltaBytes, deltaPackCid);
      applyDeltaManifestToRecords(this.model, decoded.manifest, entities, edges);
    }

    // 3. Seal ONE canonical CARv2 0x0401 base pack + optional Per-Page Zstd compaction
    const sortedEntities = [...entities.values()].sort((a, b) =>
      a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : compareLexUtf8(a.entityClass, b.entityClass),
    );
    const sortedEdges = [...edges.values()].sort((a, b) =>
      a.srcEid < b.srcEid
        ? -1
        : a.srcEid > b.srcEid
          ? 1
          : a.dstEid < b.dstEid
            ? -1
            : a.dstEid > b.dstEid
              ? 1
              : compareLexUtf8(a.relKind, b.relKind),
    );

    const written = writeSnapshotV2({
      oacSchemaCid: new CidLink(descriptor.schemaCid, ':cid/ontology'),
      entities: sortedEntities,
      edges: sortedEdges,
      lossDeclarations: this.lossDeclarations,
      profile: this.profile,
    });

    // Write-side compression only with a compressor; options that carry just a decompressor
    // (compressionMode "none", or a Worker without a zstd codec) compact uncompressed.
    const compacted = compactSnapshotPacks([written.carv2.archiveBytes], {
      rootPolicy: 'latest',
      ...(typeof effectiveCompression?.compress === 'function' ? { compression: effectiveCompression } : {}),
    });
    const newBasePackCid = compacted.receipt.outputPackCid;
    const newBaseManifestCid = compacted.receipt.outputRoots[0];

    // 4. Upload compacted base pack to B2 immutable storage
    await this.packStore.putPack(newBasePackCid, compacted.archiveBytes);

    // 5. Atomically swap branch head pointer via b2-conditional-cas (If-Match: <etag>)
    const { descriptor: nextDescriptor, cid: nextDescriptorCid, bytes: nextDescriptorBytes } =
      encodeBranchHeadDescriptor({
        schema: B2_BRANCH_HEAD_SCHEMA,
        ontologyId,
        branch,
        headCommitCid: descriptor.headCommitCid,
        basePackCid: newBasePackCid,
        baseManifestCid: newBaseManifestCid,
        deltaPackCids: [],
        schemaCid: descriptor.schemaCid,
        seq: descriptor.seq,
        r2Used: false,
        headCasBackend: 'b2-conditional-cas',
        updatedAtMs: this.now(),
      });

    await this.blockStore.put(nextDescriptorCid, nextDescriptorBytes);

    const casRes = await this.headCas.compareAndSet(
      branchScopeKey(ontologyId, branch),
      current.descriptorBlockCid,
      nextDescriptorCid,
      casRecord,
    );

    if (!casRes.ok) {
      // Another writer concurrently advanced head; preserve concurrent write without clobbering.
      return {
        compacted: false,
        reason: 'cas-conflict-retryable',
        ontologyId,
        branch,
        compactedDeltaCount: 0,
        previousBasePackCid: descriptor.basePackCid,
        newBasePackCid,
        newBaseManifestCid,
        head: await this.readBranchHead(ontologyId, branch),
        receipt: compacted.receipt,
        r2Used: false,
        headCasBackend: 'b2-conditional-cas',
      };
    }

    const nextHead: B2BranchHeadSnapshot = {
      descriptor: nextDescriptor,
      descriptorBlockCid: nextDescriptorCid,
      casRecord: casRes.record,
    };

    return {
      compacted: true,
      reason: 'compacted',
      ontologyId,
      branch,
      compactedDeltaCount: descriptor.deltaPackCids.length,
      previousBasePackCid: descriptor.basePackCid,
      newBasePackCid,
      newBaseManifestCid,
      head: nextHead,
      receipt: compacted.receipt,
      r2Used: false,
      headCasBackend: 'b2-conditional-cas',
    };
  }

  /**
   * Open `DeltaChainOverlayReader` over the branch's current `basePack + deltaPackCids[<=16]`,
   * routing every range read through L0 64 KiB aligned `TieredRangeReader` -> L2 Backblaze B2.
   */
  async openEdgeOverlayReader(params: {
    readonly ontologyId: string;
    readonly branch: string;
    readonly compression?: PageCompressionOptions;
  }): Promise<OpenedB2EdgeOverlay> {
    const head = await this.readBranchHead(params.ontologyId, params.branch);
    if (!head) {
      throw new SnapshotV2Error(
        ':store/branch-not-found',
        `branch "${params.ontologyId}:${params.branch}" not found in b2-conditional-cas`,
      );
    }

    let baseTieredReader: TieredRangeReader | null = null;
    if (head.descriptor.basePackCid) {
      const l2Base = await this.packStore.getPackRangeReader(head.descriptor.basePackCid);
      baseTieredReader = new TieredRangeReader({
        packCid: head.descriptor.basePackCid,
        l0: this.edgeCache,
        l2: l2Base,
        segmentBytes: this.edgeSegmentBytes,
      });
    }

    const deltaTieredReaders: TieredRangeReader[] = [];
    for (const deltaCid of head.descriptor.deltaPackCids) {
      const l2Delta = await this.packStore.getPackRangeReader(deltaCid);
      deltaTieredReaders.push(
        new TieredRangeReader({
          packCid: deltaCid,
          l0: this.edgeCache,
          l2: l2Delta,
          segmentBytes: this.edgeSegmentBytes,
        }),
      );
    }

    const reader = await DeltaChainOverlayReader.open({
      model: this.model,
      baseSource: baseTieredReader,
      deltaSources: deltaTieredReaders,
      compression: params.compression ?? this.compression,
    });

    return {
      head,
      reader,
      baseTieredReader,
      deltaTieredReaders,
    };
  }
}

/**
 * Runtime-neutral in-memory `B2ImmutablePackStore` with strict CIDv1 verification on write
 * and `MemoryRangeReader` Range serving (for unit tests and edge-simulated benchmarks).
 */
export function createMemoryB2ImmutablePackStore(): B2ImmutablePackStore & {
  readonly packs: Map<string, Uint8Array>;
  readonly putCount: () => number;
} {
  const packs = new Map<string, Uint8Array>();
  let puts = 0;

  return {
    packs,
    putCount: () => puts,
    async putPack(packCid: string, bytes: Uint8Array): Promise<void> {
      const actualCid = encodeRawBlock(bytes, MH_SHA2_256).cid;
      if (actualCid !== packCid) {
        throw new SnapshotV2Error(
          ':block/cid-mismatch',
          `refused immutable pack PUT: claimed ${packCid}, computed ${actualCid}`,
        );
      }
      if (!packs.has(packCid)) {
        packs.set(packCid, bytes.slice());
        puts += 1;
      }
    },
    async getPackBytes(packCid: string): Promise<Uint8Array> {
      const data = packs.get(packCid);
      if (!data) {
        throw new SnapshotV2Error(':block/missing', `immutable pack ${packCid} not found`);
      }
      return data.slice();
    },
    async getPackRangeReader(packCid: string): Promise<AsyncRangeReader> {
      const data = packs.get(packCid);
      if (!data) {
        throw new SnapshotV2Error(':block/missing', `immutable pack ${packCid} not found`);
      }
      return new MemoryRangeReader(data);
    },
  };
}
