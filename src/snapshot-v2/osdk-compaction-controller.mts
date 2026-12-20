// Palantir OSDK-first auto-pack, tiered compaction and partitioned inverted index control plane
// for `yataverse.ontology.snapshot/v2` (`AWAI-4499`).
//
// The ontology (`ontology/yataverse-plane/ontology.mts`: `AsshukuHoshin`, `AsshukuJikko`,
// `TenchiSakuinBunkatsu`) is the source of truth; this module evaluates it at runtime:
//
//   validateAsshukuHoshin        fail-closed policy validation (Backblaze B2 only, K <= 16, <= 16 MiB)
//   evaluateCompactionPlan       VALIDATE_ONLY: decide whether a branch should compact, zero mutation
//   executeOsdkCompaction        VALIDATE_AND_EXECUTE: HeadCAS-checked compaction into B2
//   planInvertedIndexPartitions  split index key buckets into partitions <= indexPartitionMaxBytes
//
// Strictly ZERO `node:*` imports, ZERO Cloudflare R2 bindings and ZERO Durable Objects, so it
// bundles for `workerd` with `esbuild --platform=neutral`.

import {
  YATAVERSE_ACTION_CONFIRMATION_POLICIES,
  type ConfirmationPolicyDecision,
} from '../../ontology/yataverse-plane/confirmation-policy.mts';
import type { B2AsyncCompactionResult, B2EdgeCompactionCoordinator } from './b2-edge-compactor.mts';
import { MAX_ALLOWED_WAN_DELTA_CHAIN } from './b2-edge-compactor.mts';
import { SnapshotV2Error } from './codec.mts';
import type { PageCompressionOptions, ZstdCompressFn } from './page-compression.mts';
import { ZSTD_MAGIC_NUMBER, zstdDecompress } from './zstd-pure.mts';

// ── Constants ────────────────────────────────────────────────────────────────

export const ASSHUKU_STORAGE_BACKEND = 'backblaze-b2' as const;
export const ASSHUKU_MAX_DELTA_CHAIN_K = MAX_ALLOWED_WAN_DELTA_CHAIN; // 16
export const ASSHUKU_MIN_PACK_BYTES = 65_536;
export const ASSHUKU_MAX_PACK_BYTES = 16 * 1024 * 1024; // 16,777,216
export const ASSHUKU_MIN_INDEX_PARTITION_BYTES = 65_536;
export const ASSHUKU_MAX_INDEX_PARTITION_BYTES = 15_204_352; // 14.5 MiB
export const ASSHUKU_DEFAULT_INDEX_PARTITION_BYTES = 12_582_912; // 12 MiB
export const ASSHUKU_L0_EDGE_CACHE_BYTES = 65_536;
export const ASSHUKU_GROUP_COMMIT_BATCHES: readonly number[] = Object.freeze([1, 16, 64, 256]);
export const ASSHUKU_COMPRESSION_MODES = Object.freeze(['zstd-per-page', 'none'] as const);
export const ASSHUKU_KOKA_STATUSES = Object.freeze(['active', 'paused', 'fail-closed'] as const);
export const TENCHI_SAKUIN_MAX_RANGE_READS = 2;
export const MAX_INDEX_PARTITIONS = 4096;

export type AsshukuCompressionMode = (typeof ASSHUKU_COMPRESSION_MODES)[number];
export type AsshukuKokaStatus = (typeof ASSHUKU_KOKA_STATUSES)[number];
export type AsshukuCasStatus = 'validated' | 'committed' | 'cas-conflict' | 'rejected';
export type AsshukuJikkoMode = 'validate-only' | 'validate-and-execute';
export type TenchiSakuinKenshoStatus = 'verified' | 'stale' | 'failed';

// ── Ontology object shapes (mirror `AsshukuHoshin` / `AsshukuJikko` / `TenchiSakuinBunkatsu`) ──

/** Validated `AsshukuHoshin` policy object. */
export interface AsshukuHoshin {
  readonly hoshinId: string;
  readonly hyodai: string;
  readonly taishoDomain: string;
  readonly kiseiId?: string;
  readonly storageBackend: typeof ASSHUKU_STORAGE_BACKEND;
  readonly maxDeltaChainK: number;
  readonly maxPackBytes: number;
  readonly groupCommitMaxBatch: number;
  readonly compressionMode: AsshukuCompressionMode;
  readonly singleZstdFrameRequired: true;
  readonly l0EdgeCacheBytes: number;
  readonly indexPartitionMaxBytes: number;
  readonly autoTriggerEnabled: boolean;
  readonly kokaStatus: AsshukuKokaStatus;
  readonly koushinJikoku: string;
}

/**
 * Untrusted policy input. The storage invariants (`r2Used`, `fullTextBytesHeld`, `piiExcluded`)
 * are part of the input so a caller cannot silently drop them: `fullTextBytesHeld` must be `0`,
 * `piiExcluded` must be `true` and `r2Used` must be absent or `false`.
 */
export type AsshukuHoshinInput = Record<string, unknown>;

/** `AsshukuJikko` execution job / receipt object. */
export interface AsshukuJikko {
  readonly jikkoId: string;
  readonly hoshinId: string;
  readonly danmenId: string;
  readonly branchName: string;
  readonly expectedHeadCid: string;
  readonly resultBasePackCid: string;
  readonly resultHeadCid: string;
  readonly mergedDeltaCount: number;
  readonly inputBytes: number;
  readonly outputBytes: number;
  readonly compressionRatioBps: number;
  readonly casStatus: AsshukuCasStatus;
  readonly b2BackedOnly: true;
  readonly r2Used: false;
  readonly fullTextBytesHeld: 0;
  readonly piiExcluded: true;
  readonly jikkoMode: AsshukuJikkoMode;
  readonly jikkoJikoku: string;
}

/** `TenchiSakuinBunkatsu` partitioned inverted index shard descriptor. */
export interface TenchiSakuinBunkatsu {
  readonly bunkatsuId: string;
  readonly hoshinId: string;
  readonly sakuinPackCid: string;
  readonly sakuinRootCid: string;
  readonly keyPrefixScope: string;
  readonly shardsCoveredCount: number;
  readonly entitiesCoveredCount: number;
  readonly keyCount: number;
  readonly archiveBytes: number;
  readonly maxRangeReads: number;
  readonly kenshoStatus: TenchiSakuinKenshoStatus;
  readonly torokuJikoku: string;
}

// ── validateAsshukuHoshin ────────────────────────────────────────────────────

export interface AsshukuHoshinValidation {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly policy: AsshukuHoshin | null;
}

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

function isIsoTimestamp(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v) && Number.isFinite(Date.parse(v));
}

/**
 * Validate an `AsshukuHoshin` policy fail-closed. Every violated invariant is reported, and the
 * policy is returned only when there are none.
 */
export function validateAsshukuHoshin(policy: unknown): AsshukuHoshinValidation {
  const errors: string[] = [];
  if (policy === null || typeof policy !== 'object' || Array.isArray(policy)) {
    return { valid: false, errors: ['policy-not-object'], policy: null };
  }
  const p = policy as Record<string, unknown>;

  if (!isNonEmptyString(p.hoshinId)) errors.push('invalid-hoshinId');
  if (!isNonEmptyString(p.hyodai)) errors.push('invalid-hyodai');
  if (!isNonEmptyString(p.taishoDomain)) errors.push('invalid-taishoDomain');
  if (p.kiseiId !== undefined && !isNonEmptyString(p.kiseiId)) errors.push('invalid-kiseiId');
  if (p.storageBackend !== ASSHUKU_STORAGE_BACKEND) errors.push('storage-backend-must-be-backblaze-b2');
  if (p.r2Used !== undefined && p.r2Used !== false) errors.push('r2-used-forbidden');
  if (!isInt(p.maxDeltaChainK) || p.maxDeltaChainK < 1 || p.maxDeltaChainK > ASSHUKU_MAX_DELTA_CHAIN_K) {
    errors.push('max-delta-chain-k-out-of-range');
  }
  if (!isInt(p.maxPackBytes) || p.maxPackBytes < ASSHUKU_MIN_PACK_BYTES || p.maxPackBytes > ASSHUKU_MAX_PACK_BYTES) {
    errors.push('max-pack-bytes-out-of-range');
  }
  if (!isInt(p.groupCommitMaxBatch) || !ASSHUKU_GROUP_COMMIT_BATCHES.includes(p.groupCommitMaxBatch)) {
    errors.push('group-commit-max-batch-invalid');
  }
  if (!(ASSHUKU_COMPRESSION_MODES as readonly unknown[]).includes(p.compressionMode)) {
    errors.push('compression-mode-invalid');
  }
  if (p.singleZstdFrameRequired !== true) errors.push('single-zstd-frame-required');
  if (p.l0EdgeCacheBytes !== ASSHUKU_L0_EDGE_CACHE_BYTES) errors.push('l0-edge-cache-bytes-must-be-65536');
  if (
    !isInt(p.indexPartitionMaxBytes)
    || p.indexPartitionMaxBytes < ASSHUKU_MIN_INDEX_PARTITION_BYTES
    || p.indexPartitionMaxBytes > ASSHUKU_MAX_INDEX_PARTITION_BYTES
  ) {
    errors.push('index-partition-max-bytes-out-of-range');
  }
  if (typeof p.autoTriggerEnabled !== 'boolean') errors.push('auto-trigger-enabled-invalid');
  if (!(ASSHUKU_KOKA_STATUSES as readonly unknown[]).includes(p.kokaStatus)) errors.push('koka-status-invalid');
  if (!isIsoTimestamp(p.koushinJikoku)) errors.push('koushin-jikoku-invalid');
  if (p.fullTextBytesHeld !== 0) errors.push('full-text-bytes-held-must-be-zero');
  if (p.piiExcluded !== true) errors.push('pii-excluded-required');

  if (errors.length > 0) return { valid: false, errors, policy: null };
  return {
    valid: true,
    errors: [],
    policy: Object.freeze({
      hoshinId: p.hoshinId as string,
      hyodai: p.hyodai as string,
      taishoDomain: p.taishoDomain as string,
      ...(p.kiseiId !== undefined ? { kiseiId: p.kiseiId as string } : {}),
      storageBackend: ASSHUKU_STORAGE_BACKEND,
      maxDeltaChainK: p.maxDeltaChainK as number,
      maxPackBytes: p.maxPackBytes as number,
      groupCommitMaxBatch: p.groupCommitMaxBatch as number,
      compressionMode: p.compressionMode as AsshukuCompressionMode,
      singleZstdFrameRequired: true,
      l0EdgeCacheBytes: p.l0EdgeCacheBytes as number,
      indexPartitionMaxBytes: p.indexPartitionMaxBytes as number,
      autoTriggerEnabled: p.autoTriggerEnabled as boolean,
      kokaStatus: p.kokaStatus as AsshukuKokaStatus,
      koushinJikoku: p.koushinJikoku as string,
    }),
  };
}

/** Validate and return the policy, or throw `:compaction/invalid-policy`. */
export function assertAsshukuHoshin(policy: unknown): AsshukuHoshin {
  const v = validateAsshukuHoshin(policy);
  if (!v.valid || !v.policy) {
    throw new SnapshotV2Error(':compaction/invalid-policy', v.errors.join(', '));
  }
  return v.policy;
}

// ── evaluateCompactionPlan (VALIDATE_ONLY) ───────────────────────────────────

export interface CompactionBranchHead {
  readonly branchName: string;
  readonly headCid: string;
  readonly basePackCid: string | null;
  readonly deltaCount: number;
  readonly deltaBytes: number;
  readonly danmenId?: string;
}

export type CompactionPlanReason =
  | 'invalid-policy'
  | 'invalid-branch-head'
  | 'policy-not-active'
  | 'auto-trigger-disabled'
  | 'no-deltas'
  | 'delta-chain-at-limit'
  | 'delta-bytes-at-limit'
  | 'below-threshold';

export interface CompactionPlan {
  readonly shouldCompact: boolean;
  readonly reason: CompactionPlanReason;
  readonly policyErrors: readonly string[];
  readonly confirmation: ConfirmationPolicyDecision;
  readonly proposedJikko: AsshukuJikko;
}

export interface CompactionClockOptions {
  readonly jikkoId?: string;
  readonly now?: () => number;
}

function confirmationFor(apiName: string): ConfirmationPolicyDecision {
  const decision = YATAVERSE_ACTION_CONFIRMATION_POLICIES[apiName];
  if (!decision) {
    throw new SnapshotV2Error(':compaction/confirmation-policy-missing', `no ConfirmationPolicy for ${apiName}`);
  }
  return decision;
}

/** Deterministic job id derived from the policy, branch and expected head. */
export function deriveJikkoId(hoshinId: string, branchName: string, headCid: string): string {
  return `asshuku:${hoshinId}:${branchName}:${headCid}`;
}

function validateBranchHead(head: unknown): CompactionBranchHead | null {
  if (head === null || typeof head !== 'object' || Array.isArray(head)) return null;
  const h = head as Record<string, unknown>;
  if (!isNonEmptyString(h.branchName) || !isNonEmptyString(h.headCid)) return null;
  if (h.basePackCid !== null && h.basePackCid !== undefined && !isNonEmptyString(h.basePackCid)) return null;
  if (!isInt(h.deltaCount) || h.deltaCount < 0) return null;
  if (!isInt(h.deltaBytes) || h.deltaBytes < 0) return null;
  if (h.danmenId !== undefined && !isNonEmptyString(h.danmenId)) return null;
  return {
    branchName: h.branchName,
    headCid: h.headCid,
    basePackCid: (h.basePackCid as string | null | undefined) ?? null,
    deltaCount: h.deltaCount,
    deltaBytes: h.deltaBytes,
    ...(h.danmenId !== undefined ? { danmenId: h.danmenId as string } : {}),
  };
}

function jikkoRecord(fields: {
  jikkoId: string;
  hoshinId: string;
  danmenId: string;
  branchName: string;
  expectedHeadCid: string;
  resultBasePackCid?: string;
  resultHeadCid?: string;
  mergedDeltaCount?: number;
  inputBytes?: number;
  outputBytes?: number;
  casStatus: AsshukuCasStatus;
  jikkoMode: AsshukuJikkoMode;
  nowMs: number;
}): AsshukuJikko {
  const inputBytes = fields.inputBytes ?? 0;
  const outputBytes = fields.outputBytes ?? 0;
  return Object.freeze({
    jikkoId: fields.jikkoId,
    hoshinId: fields.hoshinId,
    danmenId: fields.danmenId,
    branchName: fields.branchName,
    expectedHeadCid: fields.expectedHeadCid,
    resultBasePackCid: fields.resultBasePackCid ?? '',
    resultHeadCid: fields.resultHeadCid ?? '',
    mergedDeltaCount: fields.mergedDeltaCount ?? 0,
    inputBytes,
    outputBytes,
    compressionRatioBps: inputBytes > 0 ? Math.round((outputBytes * 10_000) / inputBytes) : 0,
    casStatus: fields.casStatus,
    b2BackedOnly: true,
    r2Used: false,
    fullTextBytesHeld: 0,
    piiExcluded: true,
    jikkoMode: fields.jikkoMode,
    jikkoJikoku: new Date(fields.nowMs).toISOString(),
  });
}

/**
 * VALIDATE_ONLY: decide whether the branch should compact under `policy`, without touching any
 * store. Compaction triggers when the delta chain reaches `maxDeltaChainK` or the uncompacted
 * delta bytes reach `maxPackBytes`.
 */
export function evaluateCompactionPlan(
  policy: unknown,
  branchHead: unknown,
  options: CompactionClockOptions = {},
): CompactionPlan {
  const nowMs = (options.now ?? (() => Date.now()))();
  const confirmation = confirmationFor('jikko-asshuku-pack');
  const validation = validateAsshukuHoshin(policy);
  const head = validateBranchHead(branchHead);
  const rawPolicy = (policy ?? {}) as Record<string, unknown>;
  const rawHead = (branchHead ?? {}) as Record<string, unknown>;
  const hoshinId = validation.policy?.hoshinId ?? (isNonEmptyString(rawPolicy.hoshinId) ? rawPolicy.hoshinId : 'unknown');
  const branchName = head?.branchName ?? (isNonEmptyString(rawHead.branchName) ? rawHead.branchName : 'unknown');
  const headCid = head?.headCid ?? (isNonEmptyString(rawHead.headCid) ? rawHead.headCid : '');

  const build = (shouldCompact: boolean, reason: CompactionPlanReason, casStatus: AsshukuCasStatus): CompactionPlan => ({
    shouldCompact,
    reason,
    policyErrors: validation.errors,
    confirmation,
    proposedJikko: jikkoRecord({
      jikkoId: options.jikkoId ?? deriveJikkoId(hoshinId, branchName, headCid),
      hoshinId,
      danmenId: head?.danmenId ?? '',
      branchName,
      expectedHeadCid: headCid,
      mergedDeltaCount: shouldCompact ? head!.deltaCount : 0,
      inputBytes: head?.deltaBytes ?? 0,
      casStatus,
      jikkoMode: 'validate-only',
      nowMs,
    }),
  });

  if (!validation.valid || !validation.policy) return build(false, 'invalid-policy', 'rejected');
  if (!head) return build(false, 'invalid-branch-head', 'rejected');
  const p = validation.policy;
  if (p.kokaStatus !== 'active') return build(false, 'policy-not-active', 'rejected');
  if (!p.autoTriggerEnabled) return build(false, 'auto-trigger-disabled', 'validated');
  if (head.deltaCount === 0) return build(false, 'no-deltas', 'validated');
  if (head.deltaCount >= p.maxDeltaChainK) return build(true, 'delta-chain-at-limit', 'validated');
  if (head.deltaBytes >= p.maxPackBytes) return build(true, 'delta-bytes-at-limit', 'validated');
  return build(false, 'below-threshold', 'validated');
}

// ── executeOsdkCompaction (VALIDATE_AND_EXECUTE) ─────────────────────────────

export interface ExecuteOsdkCompactionParams {
  readonly ontologyId: string;
  readonly branch: string;
  /** Branch head commit CID the caller planned against (HeadCAS precondition). */
  readonly expectedHeadCid: string;
  readonly danmenId?: string;
  readonly jikkoId?: string;
  /** Zstd codec. Required when `policy.compressionMode === 'zstd-per-page'`. */
  readonly compression?: PageCompressionOptions;
  /** When set, the branch head's schema CID must equal it (guards the caller-supplied model). */
  readonly expectedSchemaCid?: string;
  readonly now?: () => number;
}

export type OsdkCompactionReason =
  | 'compacted'
  | 'already-compacted'
  | ':store/head-cas-conflict'
  | 'invalid-policy'
  | 'policy-not-active'
  | 'branch-not-found'
  | 'schema-mismatch'
  | 'zstd-compressor-unavailable'
  | 'pack-too-large';

export interface OsdkCompactionExecution {
  readonly jikko: AsshukuJikko;
  readonly reason: OsdkCompactionReason;
  readonly policyErrors: readonly string[];
  readonly confirmation: ConfirmationPolicyDecision;
  readonly compaction: B2AsyncCompactionResult | null;
}

/**
 * Wrap a Zstd compressor so every page it emits is exactly ONE RFC 8878 frame that round-trips
 * through the pure-TS decoder (which rejects trailing bytes, i.e. any second frame).
 */
export function singleFrameZstdCompressor(compress: ZstdCompressFn): ZstdCompressFn {
  return (raw: Uint8Array): Uint8Array => {
    const out = compress(raw);
    const magic = out.length >= 4 ? (out[0] | (out[1] << 8) | (out[2] << 16) | (out[3] << 24)) >>> 0 : 0;
    if (magic !== ZSTD_MAGIC_NUMBER) {
      throw new SnapshotV2Error(':zstd/single-frame-required', 'compressor output does not start with a Zstd frame');
    }
    const back = zstdDecompress(out, { maxOutputBytes: Math.max(raw.length, 1) });
    if (back.length !== raw.length || back.some((b, i) => b !== raw[i])) {
      throw new SnapshotV2Error(':zstd/single-frame-required', 'compressor output is not one exact Zstd frame');
    }
    return out;
  };
}

/**
 * VALIDATE_AND_EXECUTE: re-validate the policy, check the `expectedHeadCid` HeadCAS precondition,
 * compact `basePack + K deltas` into one Per-Page Zstd base pack on Backblaze B2 through
 * `B2EdgeCompactionCoordinator`, and return a typed `AsshukuJikko` receipt.
 */
export async function executeOsdkCompaction(
  policy: unknown,
  coordinator: B2EdgeCompactionCoordinator,
  params: ExecuteOsdkCompactionParams,
): Promise<OsdkCompactionExecution> {
  const now = params.now ?? (() => Date.now());
  const confirmation = confirmationFor('jikko-asshuku-pack');
  const validation = validateAsshukuHoshin(policy);
  const rawPolicy = (policy ?? {}) as Record<string, unknown>;
  const hoshinId = validation.policy?.hoshinId ?? (isNonEmptyString(rawPolicy.hoshinId) ? rawPolicy.hoshinId : 'unknown');
  const jikkoId = params.jikkoId ?? deriveJikkoId(hoshinId, params.branch, params.expectedHeadCid);
  const base = {
    jikkoId,
    hoshinId,
    danmenId: params.danmenId ?? '',
    branchName: params.branch,
    expectedHeadCid: params.expectedHeadCid,
    jikkoMode: 'validate-and-execute' as const,
  };
  const finish = (
    reason: OsdkCompactionReason,
    casStatus: AsshukuCasStatus,
    extra: Partial<Parameters<typeof jikkoRecord>[0]> = {},
    compaction: B2AsyncCompactionResult | null = null,
  ): OsdkCompactionExecution => ({
    jikko: jikkoRecord({ ...base, ...extra, casStatus, nowMs: now() }),
    reason,
    policyErrors: validation.errors,
    confirmation,
    compaction,
  });

  if (!validation.valid || !validation.policy) return finish('invalid-policy', 'rejected');
  const p = validation.policy;
  if (p.kokaStatus !== 'active') return finish('policy-not-active', 'rejected');
  if (!isNonEmptyString(params.ontologyId) || !isNonEmptyString(params.branch) || !isNonEmptyString(params.expectedHeadCid)) {
    throw new SnapshotV2Error(':compaction/invalid-params', 'ontologyId, branch and expectedHeadCid are required');
  }

  let compression: PageCompressionOptions | undefined;
  if (p.compressionMode === 'zstd-per-page') {
    if (typeof params.compression?.compress !== 'function') return finish('zstd-compressor-unavailable', 'rejected');
    compression = { ...params.compression, compress: singleFrameZstdCompressor(params.compression.compress) };
  } else {
    compression = params.compression ? { ...params.compression, compress: undefined } : undefined;
  }

  // HeadCAS precondition: the branch head must still be the one the caller planned against.
  const head = await coordinator.readBranchHead(params.ontologyId, params.branch);
  if (!head) return finish('branch-not-found', 'rejected');
  if (head.descriptor.headCommitCid !== params.expectedHeadCid) {
    return finish(':store/head-cas-conflict', 'cas-conflict', { resultHeadCid: head.descriptor.headCommitCid });
  }
  if (params.expectedSchemaCid !== undefined && head.descriptor.schemaCid !== params.expectedSchemaCid) {
    return finish('schema-mismatch', 'rejected');
  }
  if (head.descriptor.deltaPackCids.length === 0) {
    return finish('already-compacted', 'validated', {
      resultBasePackCid: head.descriptor.basePackCid ?? '',
      resultHeadCid: head.descriptor.headCommitCid,
    });
  }

  const compaction = await coordinator.compactBranch({ ontologyId: params.ontologyId, branch: params.branch, compression });
  const inputBytes = compaction.receipt?.inputTotalBytes ?? 0;
  const outputBytes = compaction.receipt?.outputTotalBytes ?? 0;

  if (compaction.reason === 'cas-conflict-retryable') {
    return finish(
      ':store/head-cas-conflict',
      'cas-conflict',
      { inputBytes, outputBytes, resultHeadCid: compaction.head?.descriptor.headCommitCid ?? '' },
      compaction,
    );
  }
  if (compaction.reason === 'branch-not-found') return finish('branch-not-found', 'rejected', {}, compaction);
  if (compaction.reason === 'already-compacted') {
    return finish('already-compacted', 'validated', {
      resultBasePackCid: compaction.newBasePackCid ?? '',
      resultHeadCid: compaction.head?.descriptor.headCommitCid ?? '',
    }, compaction);
  }
  if (outputBytes > p.maxPackBytes) {
    // Already committed (HeadCAS swapped); report it so the policy owner can lower K.
    return finish('pack-too-large', 'committed', {
      resultBasePackCid: compaction.newBasePackCid ?? '',
      resultHeadCid: compaction.head?.descriptor.headCommitCid ?? '',
      mergedDeltaCount: compaction.compactedDeltaCount,
      inputBytes,
      outputBytes,
    }, compaction);
  }
  return finish('compacted', 'committed', {
    resultBasePackCid: compaction.newBasePackCid ?? '',
    resultHeadCid: compaction.head?.descriptor.headCommitCid ?? '',
    mergedDeltaCount: compaction.compactedDeltaCount,
    inputBytes,
    outputBytes,
  }, compaction);
}

// ── planInvertedIndexPartitions ──────────────────────────────────────────────

export interface IndexKeyBucketEstimate {
  /** Key prefix or bucket label this estimate covers (e.g. `lei:0`, `jcn:1`). */
  readonly keyPrefix: string;
  readonly estimatedBytes: number;
  readonly keyCount: number;
  readonly entitiesCount?: number;
  readonly shardsCount?: number;
}

export interface InvertedIndexPartitionPlan {
  readonly partitions: readonly TenchiSakuinBunkatsu[];
  readonly bucketsByPartition: readonly (readonly string[])[];
  readonly totalBytes: number;
  readonly maxPartitionBytes: number;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Deterministically split key buckets (sorted by prefix) into contiguous partitions so that each
 * partition's estimated archive stays `<= policy.indexPartitionMaxBytes`. A single bucket larger
 * than the limit fails closed. Partitions are returned as `TenchiSakuinBunkatsu` drafts
 * (`kenshoStatus: 'stale'`, empty CIDs) until the packed partition is registered.
 */
export function planInvertedIndexPartitions(
  policy: unknown,
  keyBucketEstimates: readonly IndexKeyBucketEstimate[],
  options: { readonly now?: () => number } = {},
): InvertedIndexPartitionPlan {
  const p = assertAsshukuHoshin(policy);
  if (!Array.isArray(keyBucketEstimates) || keyBucketEstimates.length === 0) {
    throw new SnapshotV2Error(':index/partition-input-empty', 'keyBucketEstimates must be a non-empty array');
  }
  const seen = new Set<string>();
  for (const [i, b] of keyBucketEstimates.entries()) {
    if (
      !b
      || !isNonEmptyString(b.keyPrefix)
      || !isInt(b.estimatedBytes) || b.estimatedBytes < 0
      || !isInt(b.keyCount) || b.keyCount < 0
      || (b.entitiesCount !== undefined && (!isInt(b.entitiesCount) || b.entitiesCount < 0))
      || (b.shardsCount !== undefined && (!isInt(b.shardsCount) || b.shardsCount < 0))
    ) {
      throw new SnapshotV2Error(':index/partition-input-invalid', `keyBucketEstimates[${i}] is invalid`);
    }
    if (seen.has(b.keyPrefix)) {
      throw new SnapshotV2Error(':index/partition-input-invalid', `duplicate keyPrefix ${b.keyPrefix}`);
    }
    seen.add(b.keyPrefix);
    if (b.estimatedBytes > p.indexPartitionMaxBytes) {
      throw new SnapshotV2Error(
        ':index/partition-bucket-too-large',
        `bucket ${b.keyPrefix} estimates ${b.estimatedBytes} bytes > indexPartitionMaxBytes ${p.indexPartitionMaxBytes}`,
      );
    }
  }

  const sorted = [...keyBucketEstimates].sort((a, b) => compareCodeUnits(a.keyPrefix, b.keyPrefix));
  const groups: IndexKeyBucketEstimate[][] = [];
  let current: IndexKeyBucketEstimate[] = [];
  let currentBytes = 0;
  for (const b of sorted) {
    if (current.length > 0 && currentBytes + b.estimatedBytes > p.indexPartitionMaxBytes) {
      groups.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(b);
    currentBytes += b.estimatedBytes;
  }
  if (current.length > 0) groups.push(current);
  if (groups.length > MAX_INDEX_PARTITIONS) {
    throw new SnapshotV2Error(':index/too-many-partitions', `${groups.length} partitions > ${MAX_INDEX_PARTITIONS}`);
  }

  const torokuJikoku = new Date((options.now ?? (() => Date.now()))()).toISOString();
  const width = String(groups.length - 1).length;
  let totalBytes = 0;
  let maxPartitionBytes = 0;
  const partitions = groups.map((g, i): TenchiSakuinBunkatsu => {
    const bytes = g.reduce((s, b) => s + b.estimatedBytes, 0);
    totalBytes += bytes;
    maxPartitionBytes = Math.max(maxPartitionBytes, bytes);
    const first = g[0].keyPrefix;
    const last = g[g.length - 1].keyPrefix;
    return Object.freeze({
      bunkatsuId: `${p.hoshinId}:p${String(i).padStart(width, '0')}`,
      hoshinId: p.hoshinId,
      sakuinPackCid: '',
      sakuinRootCid: '',
      keyPrefixScope: first === last ? first : `${first}..${last}`,
      shardsCoveredCount: g.reduce((m, b) => Math.max(m, b.shardsCount ?? 0), 0),
      entitiesCoveredCount: g.reduce((s, b) => s + (b.entitiesCount ?? 0), 0),
      keyCount: g.reduce((s, b) => s + b.keyCount, 0),
      archiveBytes: bytes,
      maxRangeReads: TENCHI_SAKUIN_MAX_RANGE_READS,
      kenshoStatus: 'stale',
      torokuJikoku,
    });
  });
  return {
    partitions,
    bucketsByPartition: groups.map((g) => g.map((b) => b.keyPrefix)),
    totalBytes,
    maxPartitionBytes,
  };
}
