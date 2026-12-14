// Node.js Durable Write-Ahead Log (WAL) & Crash-Safe Filesystem Persistence Layer
// for `SnapshotV2WriteEngine` (`AWAI-4441` / `item:1099`).
//
// Deliberately isolated from `workerd`-safe core modules (`src/snapshot-v2/write-engine.mts`
// has ZERO `node:*` imports).
//
// Wire format for framed binary content-addressed WAL (`wal/commits.wal`):
//   [magic:4 ('YWAL')][frameLen:4 (uint32 BE)][crc32c:4 (uint32 BE)]
//   [cidLen:2 (uint16 BE)][cidBytes (cidLen bytes)][dagCborPayload (frameLen - 2 - cidLen bytes)]
//
// Guarantees:
//   - Castagnoli CRC-32C framing integrity + SHA-256 CIDv1 cryptographic verification per WAL frame.
//   - Configurable durability modes: `strict-fsync` (file + dir fsync), `group-fsync`, `buffered`.
//   - Exclusive `O_CREAT | O_EXCL` writer lock (`writer.lock`) with stale-PID detection & cleanup.
//   - Orphan `.tmp` file cleanup on reopen.
//   - Integrity-protected atomic `heads.json` (`canonicalSha256` digest) with deduplicated `schemasByCid`.
//   - Deterministic crash-recovery replay reconciling sealed CARv2 base + delta packs + WAL + `heads.json`.

import {
  closeSync,
  constants as fsConstants,
  existsSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { OntologyModel } from '../osdk/model.mts';
import {
  MH_SHA2_256,
  SnapshotV2Error,
  bytesToHex,
  cidToBytes,
  decodeCanonicalDagCbor,
  encodeDagCborBlock,
  encodeUtf8,
  parseCidBytes,
  sha256Bytes,
  verifyBlock,
} from './codec.mts';
import type { SchemaEvolutionKind } from './commit-dag.mts';
import type { StoreEdit, StoreLinkRecord, StorePrimaryKey, StoreRow, StoreRows } from './store-persistence.mts';
import {
  SnapshotV2WriteEngine,
  dagCborValueToJs,
  decodeAndVerifyDeltaPackCarV2,
  jsValueToDagCbor,
  type CompactionResult,
  type WriteEngineCommitOptions,
  type WriteEngineCommitResult,
  type WriteEngineOptions,
  type WriteEnginePersistenceSnapshot,
} from './write-engine.mts';

export const WAL_MAGIC = Uint8Array.from([0x59, 0x57, 0x41, 0x4c]); // 'YWAL'
export const WAL_HEADER_BYTES = 12; // [magic:4][frameLen:4][crc32c:4]
export const MAX_WAL_FRAME_BYTES = 64 * 1024 * 1024; // 64 MiB safety cap

export const WRITE_ENGINE_HEADS_SCHEMA = 'yataverse.snapshot-v2.write-engine-heads/v1';
export const WAL_RECORD_SCHEMA = 'yataverse.snapshot-v2.wal-record/v1';
export const BASE_STATE_SCHEMA = 'yataverse.snapshot-v2.base-state/v1';

export type DurabilityMode = 'strict-fsync' | 'group-fsync' | 'buffered';

export type CrashFaultInjection =
  | 'crash-after-wal-before-heads'
  | 'crash-after-heads-before-wal-truncate';

// ── Castagnoli CRC-32C (0x82F63B78 reflected polynomial) ─────────────────────

const CRC32C_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1;
  }
  CRC32C_TABLE[i] = c >>> 0;
}

export function crc32c(bytes: Uint8Array, offset = 0, length = bytes.length - offset): number {
  let crc = 0xffffffff;
  const end = offset + length;
  for (let i = offset; i < end; i++) {
    crc = CRC32C_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ── WAL Binary Framing ───────────────────────────────────────────────────────

export interface DecodedWalFrame {
  readonly offset: number;
  readonly totalBytes: number;
  readonly cid: string;
  readonly payload: Uint8Array;
  readonly crc32c: number;
}

export interface WalScanResult {
  readonly frames: readonly DecodedWalFrame[];
  readonly validEndOffset: number;
  readonly tornTailBytes: number;
}

/**
 * Encode one content-addressed DAG-CBOR payload into the binary WAL wire format:
 *   `[magic:4][frameLen:4][crc32c:4][cidLen:2][cidBytes][dagCborPayload]`
 */
export function encodeWalFrame(cid: string, dagCborPayload: Uint8Array): Uint8Array {
  verifyBlock(cid, dagCborPayload);
  const cidBytes = cidToBytes(cid);
  if (cidBytes.length > 0xffff) {
    throw new SnapshotV2Error(':wal/cid-too-large', `CID byte length ${cidBytes.length} exceeds uint16`);
  }
  const frameLen = 2 + cidBytes.length + dagCborPayload.length;
  if (frameLen > MAX_WAL_FRAME_BYTES) {
    throw new SnapshotV2Error(':wal/frame-too-large', `WAL frame ${frameLen} exceeds max ${MAX_WAL_FRAME_BYTES}`);
  }

  const out = new Uint8Array(WAL_HEADER_BYTES + frameLen);
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);

  // Body first so we can compute CRC-32C over [cidLen:2][cidBytes][dagCborPayload]
  dv.setUint16(WAL_HEADER_BYTES, cidBytes.length, false);
  out.set(cidBytes, WAL_HEADER_BYTES + 2);
  out.set(dagCborPayload, WAL_HEADER_BYTES + 2 + cidBytes.length);

  const checksum = crc32c(out, WAL_HEADER_BYTES, frameLen);

  // Header: [magic:4][frameLen:4][crc32c:4]
  out.set(WAL_MAGIC, 0);
  dv.setUint32(4, frameLen, false);
  dv.setUint32(8, checksum, false);

  return out;
}

/**
 * Scan and verify a WAL buffer sequentially.
 *
 * - Truncated trailing frame at EOF -> classified as torn tail (`tornTailBytes > 0`)
 *   so recovery truncates cleanly back to `validEndOffset`.
 * - Any corrupted magic, invalid cidLen, CRC-32C mismatch, or SHA-256 CID mismatch on
 *   a complete frame -> fails closed with `:wal/corrupt-frame` or `:wal/corrupt-magic`.
 */
export function scanAndVerifyWal(walBytes: Uint8Array): WalScanResult {
  const frames: DecodedWalFrame[] = [];
  let offset = 0;

  while (offset < walBytes.length) {
    const remaining = walBytes.length - offset;

    // Fewer than 12 header bytes left at EOF -> torn tail if prefix matches magic
    if (remaining < WAL_HEADER_BYTES) {
      for (let i = 0; i < Math.min(remaining, WAL_MAGIC.length); i++) {
        if (walBytes[offset + i] !== WAL_MAGIC[i]) {
          throw new SnapshotV2Error(
            ':wal/corrupt-magic',
            `corrupt WAL magic bytes at offset ${offset}`,
          );
        }
      }
      return { frames, validEndOffset: offset, tornTailBytes: remaining };
    }

    // Check 4-byte magic
    const magicOk =
      walBytes[offset] === WAL_MAGIC[0] &&
      walBytes[offset + 1] === WAL_MAGIC[1] &&
      walBytes[offset + 2] === WAL_MAGIC[2] &&
      walBytes[offset + 3] === WAL_MAGIC[3];
    if (!magicOk) {
      throw new SnapshotV2Error(
        ':wal/corrupt-magic',
        `invalid WAL magic at offset ${offset}`,
      );
    }

    const dv = new DataView(walBytes.buffer, walBytes.byteOffset + offset, WAL_HEADER_BYTES);
    const frameLen = dv.getUint32(4, false);
    const expectedCrc = dv.getUint32(8, false);

    if (frameLen < 3 || frameLen > MAX_WAL_FRAME_BYTES) {
      throw new SnapshotV2Error(
        ':wal/corrupt-frame',
        `invalid WAL frameLen ${frameLen} at offset ${offset}`,
      );
    }

    const totalBytes = WAL_HEADER_BYTES + frameLen;
    if (offset + totalBytes > walBytes.length) {
      // Torn WAL tail: complete header with valid magic & plausible frameLen, truncated before EOF
      return { frames, validEndOffset: offset, tornTailBytes: remaining };
    }

    const bodyStart = offset + WAL_HEADER_BYTES;
    const actualCrc = crc32c(walBytes, bodyStart, frameLen);
    if (actualCrc !== expectedCrc) {
      throw new SnapshotV2Error(
        ':wal/corrupt-frame',
        `CRC-32C mismatch at offset ${offset}: expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)}`,
      );
    }

    const bodyDv = new DataView(walBytes.buffer, walBytes.byteOffset + bodyStart, frameLen);
    const cidLen = bodyDv.getUint16(0, false);
    if (cidLen < 4 || 2 + cidLen >= frameLen) {
      throw new SnapshotV2Error(
        ':wal/corrupt-frame',
        `invalid cidLen ${cidLen} inside WAL frame at offset ${offset}`,
      );
    }

    const cidBytes = walBytes.subarray(bodyStart + 2, bodyStart + 2 + cidLen);
    const parsedCid = parseCidBytes(cidBytes, 0);
    if (parsedCid.nextOffset !== cidBytes.length) {
      throw new SnapshotV2Error(':wal/corrupt-frame', `trailing bytes in WAL frame CID at offset ${offset}`);
    }

    const payload = walBytes.slice(bodyStart + 2 + cidLen, bodyStart + frameLen);
    // Cryptographic SHA-256 CIDv1 verification fail-closed
    try {
      verifyBlock(parsedCid.cid, payload);
    } catch (err) {
      throw new SnapshotV2Error(
        ':wal/corrupt-frame',
        `CID verification failed for WAL frame at offset ${offset}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    frames.push({
      offset,
      totalBytes,
      cid: parsedCid.cid,
      payload,
      crc32c: actualCrc,
    });
    offset += totalBytes;
  }

  return { frames, validEndOffset: offset, tornTailBytes: 0 };
}

// ── Exclusive O_CREAT | O_EXCL Writer Lock with Stale-PID Cleanup ────────────

const ACTIVE_LOCAL_LOCKS = new Set<string>();

interface WriterLockInfo {
  readonly pid: number;
  readonly hostname: string;
  readonly acquiredAt: string;
  readonly lockToken: string;
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === 'ESRCH') return false;
    // EPERM means process exists under another user
    return true;
  }
}

export class ExclusiveWriterLock {
  readonly lockPath: string;
  readonly staleLockCleaned: boolean;
  private released = false;

  private constructor(lockPath: string, staleLockCleaned: boolean) {
    this.lockPath = lockPath;
    this.staleLockCleaned = staleLockCleaned;
  }

  static acquire(dir: string, durability: DurabilityMode): ExclusiveWriterLock {
    mkdirSync(dir, { recursive: true });
    const resolvedDir = path.resolve(dir);
    const lockPath = path.join(resolvedDir, 'writer.lock');

    let staleCleaned = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const fd = openSync(
          lockPath,
          fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY,
          0o600,
        );
        try {
          const info: WriterLockInfo = {
            pid: process.pid,
            hostname: os.hostname(),
            acquiredAt: new Date().toISOString(),
            lockToken: `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
          };
          const bytes = encodeUtf8(JSON.stringify(info) + '\n');
          writeSync(fd, bytes);
          if (durability !== 'buffered') {
            fsyncSync(fd);
          }
        } finally {
          closeSync(fd);
        }
        if (durability === 'strict-fsync') {
          fsyncDirSafe(resolvedDir);
        }
        ACTIVE_LOCAL_LOCKS.add(lockPath);
        return new ExclusiveWriterLock(lockPath, staleCleaned);
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code !== 'EEXIST') throw err;

        // Check if held by another active handle in this same process
        if (ACTIVE_LOCAL_LOCKS.has(lockPath)) {
          throw new SnapshotV2Error(
            ':store/writer-lock-held',
            `writer lock already held in-process: ${lockPath}`,
          );
        }

        // Inspect lock file PID for staleness
        let existingPid: number | null = null;
        try {
          const raw = readFileSync(lockPath, 'utf8');
          const parsed = JSON.parse(raw) as Partial<WriterLockInfo>;
          if (typeof parsed.pid === 'number' && Number.isInteger(parsed.pid)) {
            existingPid = parsed.pid;
          }
        } catch {
          // Malformed/empty lock file from crashed process -> treat as stale if attempt === 0
          existingPid = null;
        }

        if (existingPid !== null && isProcessAlive(existingPid)) {
          throw new SnapshotV2Error(
            ':store/writer-lock-held',
            `writer lock held by live PID ${existingPid}: ${lockPath}`,
          );
        }

        // Stale lock detected -> clean up and retry once
        try {
          unlinkSync(lockPath);
          staleCleaned = true;
        } catch (unlinkErr) {
          const uCode = (unlinkErr as { code?: string } | null)?.code;
          if (uCode !== 'ENOENT') throw unlinkErr;
        }
      }
    }

    throw new SnapshotV2Error(
      ':store/writer-lock-held',
      `failed to acquire exclusive writer lock after stale cleanup: ${lockPath}`,
    );
  }

  release(): void {
    if (this.released) return;
    this.released = true;
    ACTIVE_LOCAL_LOCKS.delete(this.lockPath);
    try {
      unlinkSync(this.lockPath);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code !== 'ENOENT') throw err;
    }
  }
}

// ── Low-Level Atomic & Fsync Helpers ─────────────────────────────────────────

let tmpSeq = 0;

function fsyncDirSafe(dirPath: string): void {
  let fd: number | undefined;
  try {
    fd = openSync(dirPath, fsConstants.O_RDONLY);
    fsyncSync(fd);
  } catch (err) {
    // Some filesystems (e.g., exFAT) return EINVAL/EBADF on dir fsync; ignore only those
    const code = (err as { code?: string } | null)?.code;
    if (code !== 'EINVAL' && code !== 'EBADF' && code !== 'EPERM' && code !== 'EACCES') {
      throw err;
    }
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // ignore close errors
      }
    }
  }
}

export interface DurableIoStats {
  physicalBytesWritten: number;
  walBytesWritten: number;
  packBytesWritten: number;
  headsBytesWritten: number;
  schemaBytesWritten: number;
  baseStateBytesWritten: number;
  fsyncCalls: number;
  dirFsyncCalls: number;
  walTruncations: number;
  checkpoints: number;
}

function writeAtomicDurable(
  filePath: string,
  data: Uint8Array,
  durability: DurabilityMode,
  stats: DurableIoStats,
  category: 'pack' | 'heads' | 'schema' | 'baseState',
): void {
  const dir = path.dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${++tmpSeq}.tmp`;
  const fd = openSync(
    tmpPath,
    fsConstants.O_CREAT | fsConstants.O_TRUNC | fsConstants.O_WRONLY,
    0o644,
  );
  try {
    let written = 0;
    while (written < data.length) {
      written += writeSync(fd, data, written, data.length - written);
    }
    if (durability !== 'buffered') {
      fsyncSync(fd);
      stats.fsyncCalls += 1;
    }
  } finally {
    closeSync(fd);
  }
  renameSync(tmpPath, filePath);
  if (durability === 'strict-fsync') {
    fsyncDirSafe(dir);
    stats.dirFsyncCalls += 1;
  }

  stats.physicalBytesWritten += data.length;
  if (category === 'pack') stats.packBytesWritten += data.length;
  else if (category === 'heads') stats.headsBytesWritten += data.length;
  else if (category === 'schema') stats.schemaBytesWritten += data.length;
  else if (category === 'baseState') stats.baseStateBytesWritten += data.length;
}

function writeImmutableOnceDurable(
  filePath: string,
  data: Uint8Array,
  durability: DurabilityMode,
  stats: DurableIoStats,
  category: 'pack' | 'schema' | 'baseState',
): boolean {
  if (existsSync(filePath)) return false;
  writeAtomicDurable(filePath, data, durability, stats, category);
  return true;
}

function cleanupOrphanTmps(rootDir: string): string[] {
  const removed: string[] = [];
  const subdirs = [
    rootDir,
    path.join(rootDir, 'packs'),
    path.join(rootDir, 'schemas'),
    path.join(rootDir, 'bases'),
    path.join(rootDir, 'wal'),
  ];
  for (const d of subdirs) {
    if (!existsSync(d)) continue;
    for (const entry of readdirSync(d)) {
      if (entry.endsWith('.tmp')) {
        const full = path.join(d, entry);
        try {
          unlinkSync(full);
          removed.push(full);
        } catch {
          // ignore if already gone
        }
      }
    }
  }
  return removed;
}

// ── Persisted Heads & WAL Record Schemas ─────────────────────────────────────

interface PersistedWriteEngineHeadsBody {
  readonly schema: typeof WRITE_ENGINE_HEADS_SCHEMA;
  readonly metadata: WriteEnginePersistenceSnapshot;
  readonly basePackToStateCid: Record<string, string>;
  readonly lastCheckpointedSeqByBranch: Record<string, number>;
}

interface PersistedWriteEngineHeadsFile extends PersistedWriteEngineHeadsBody {
  /** SHA-256 hex digest over canonical JSON of body (detects any 1-bit tamper/corruption fail-closed). */
  readonly canonicalSha256: string;
}

function computeHeadsDigest(body: PersistedWriteEngineHeadsBody): string {
  return bytesToHex(sha256Bytes(encodeUtf8(JSON.stringify(body))));
}

function serializeHeadsFile(body: PersistedWriteEngineHeadsBody): Uint8Array {
  const doc: PersistedWriteEngineHeadsFile = {
    ...body,
    canonicalSha256: computeHeadsDigest(body),
  };
  return encodeUtf8(JSON.stringify(doc, null, 2) + '\n');
}

function parseAndVerifyHeadsFile(rawBytes: Uint8Array): PersistedWriteEngineHeadsFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
  } catch (err) {
    throw new SnapshotV2Error(
      ':store/heads-corrupt',
      `failed to parse heads.json: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SnapshotV2Error(':store/heads-corrupt', 'heads.json root is not an object');
  }
  const doc = parsed as Partial<PersistedWriteEngineHeadsFile>;
  if (doc.schema !== WRITE_ENGINE_HEADS_SCHEMA) {
    throw new SnapshotV2Error(':store/heads-corrupt', `invalid heads schema: ${String(doc.schema)}`);
  }
  if (typeof doc.canonicalSha256 !== 'string' || doc.canonicalSha256.length !== 64) {
    throw new SnapshotV2Error(':store/heads-corrupt', 'missing or malformed canonicalSha256 in heads.json');
  }
  if (!doc.metadata || !doc.basePackToStateCid || !doc.lastCheckpointedSeqByBranch) {
    throw new SnapshotV2Error(':store/heads-corrupt', 'incomplete heads.json structure');
  }
  const body: PersistedWriteEngineHeadsBody = {
    schema: doc.schema,
    metadata: doc.metadata,
    basePackToStateCid: doc.basePackToStateCid,
    lastCheckpointedSeqByBranch: doc.lastCheckpointedSeqByBranch,
  };
  const expected = computeHeadsDigest(body);
  if (expected !== doc.canonicalSha256) {
    throw new SnapshotV2Error(
      ':store/heads-corrupt',
      `heads.json canonicalSha256 mismatch: expected ${doc.canonicalSha256}, computed ${expected}`,
    );
  }
  return doc as PersistedWriteEngineHeadsFile;
}

interface WalCommitRecordPayload {
  readonly schema: typeof WAL_RECORD_SCHEMA;
  readonly kind: 'delta-commit' | 'schema-evolution';
  readonly branch: string;
  readonly commitCid: string;
  readonly deltaPackCid: string;
  readonly deltaPackBytes: Uint8Array;
  readonly schemaCid: string;
  readonly schemaRawBytes?: Uint8Array;
  readonly schemaModelJson?: string;
  readonly parentSchemaCid?: string;
  readonly evolutionKind?: SchemaEvolutionKind;
}

// ── Recovery Report & Durable Store Options ──────────────────────────────────

export interface DurableRecoveryReport {
  readonly existed: boolean;
  readonly staleLockCleaned: boolean;
  readonly orphanTmpsRemoved: readonly string[];
  readonly walFramesScanned: number;
  readonly walFramesReplayed: number;
  readonly walFramesSkippedAlreadyInHeads: number;
  readonly tornTailBytesTruncated: number;
  readonly recoveryMs: number;
}

export interface DurableWriteStoreOptions extends WriteEngineOptions {
  /** Durability mode (`strict-fsync` | `group-fsync` | `buffered`). Default: `strict-fsync`. */
  readonly durability?: DurabilityMode;
  /** Open read-only without acquiring exclusive writer lock or modifying files. Default: `false`. */
  readonly readOnly?: boolean;
  /** Also materialize delta CARv2 pack + atomic `heads.json` on every single commit. Default: `false` (WAL-first). */
  readonly checkpointOnEveryCommit?: boolean;
}

// ── DurableSnapshotV2Store ───────────────────────────────────────────────────

/**
 * Crash-safe Node.js persistence wrapper over `SnapshotV2WriteEngine` with:
 *   - Framed binary content-addressed WAL (`wal/commits.wal`)
 *   - Exclusive `O_CREAT | O_EXCL` writer lock with stale-PID cleanup
 *   - Orphan `.tmp` recovery
 *   - Integrity-verified atomic `heads.json` + write-once immutable CARv2 `0x0401` packs
 *   - Configurable `strict-fsync` / `group-fsync` / `buffered` durability
 */
export class DurableSnapshotV2Store {
  readonly dir: string;
  readonly durability: DurabilityMode;
  readonly readOnly: boolean;
  readonly checkpointOnEveryCommit: boolean;
  readonly engine: SnapshotV2WriteEngine;
  readonly recovery: DurableRecoveryReport;
  readonly ioStats: DurableIoStats;

  private lock: ExclusiveWriterLock | null;
  private walFd: number | null = null;
  private readonly basePackToStateCid = new Map<string, string>();
  private readonly lastCheckpointedSeqByBranch = new Map<string, number>();
  private uncheckpointedWalFrames = 0;
  private closed = false;

  private constructor(params: {
    dir: string;
    durability: DurabilityMode;
    readOnly: boolean;
    checkpointOnEveryCommit: boolean;
    engine: SnapshotV2WriteEngine;
    lock: ExclusiveWriterLock | null;
    recovery: DurableRecoveryReport;
    ioStats: DurableIoStats;
    basePackToStateCid: Map<string, string>;
    lastCheckpointedSeqByBranch: Map<string, number>;
  }) {
    this.dir = params.dir;
    this.durability = params.durability;
    this.readOnly = params.readOnly;
    this.checkpointOnEveryCommit = params.checkpointOnEveryCommit;
    this.engine = params.engine;
    this.lock = params.lock;
    this.recovery = params.recovery;
    this.ioStats = params.ioStats;
    for (const [k, v] of params.basePackToStateCid.entries()) this.basePackToStateCid.set(k, v);
    for (const [k, v] of params.lastCheckpointedSeqByBranch.entries()) this.lastCheckpointedSeqByBranch.set(k, v);

    if (!this.readOnly) {
      this.openWalAppendFd();
    }
  }

  /**
   * Open (or initialize) a durable `SnapshotV2WriteEngine` directory with full
   * lock acquisition, orphan `.tmp` cleanup, CARv2 + `heads.json` verification,
   * and deterministic WAL crash recovery.
   */
  static open(
    dir: string,
    model: OntologyModel,
    options: DurableWriteStoreOptions = {},
  ): DurableSnapshotV2Store {
    const t0 = performance.now();
    const resolvedDir = path.resolve(dir);
    const durability: DurabilityMode = options.durability ?? 'strict-fsync';
    const readOnly = options.readOnly ?? false;
    const checkpointOnEveryCommit = options.checkpointOnEveryCommit ?? false;

    const ioStats: DurableIoStats = {
      physicalBytesWritten: 0,
      walBytesWritten: 0,
      packBytesWritten: 0,
      headsBytesWritten: 0,
      schemaBytesWritten: 0,
      baseStateBytesWritten: 0,
      fsyncCalls: 0,
      dirFsyncCalls: 0,
      walTruncations: 0,
      checkpoints: 0,
    };

    mkdirSync(resolvedDir, { recursive: true });
    let lock: ExclusiveWriterLock | null = null;
    if (!readOnly) {
      lock = ExclusiveWriterLock.acquire(resolvedDir, durability);
    }

    try {
      const packsDir = path.join(resolvedDir, 'packs');
      const schemasDir = path.join(resolvedDir, 'schemas');
      const basesDir = path.join(resolvedDir, 'bases');
      const walDir = path.join(resolvedDir, 'wal');
      const headsPath = path.join(resolvedDir, 'heads.json');
      const walPath = path.join(walDir, 'commits.wal');

      if (!readOnly) {
        mkdirSync(packsDir, { recursive: true });
        mkdirSync(schemasDir, { recursive: true });
        mkdirSync(basesDir, { recursive: true });
        mkdirSync(walDir, { recursive: true });
      }

      // 1. Clean up orphan .tmp files
      const orphanTmpsRemoved = readOnly ? [] : cleanupOrphanTmps(resolvedDir);

      const engine = new SnapshotV2WriteEngine(model, options);
      const basePackToStateCid = new Map<string, string>();
      const lastCheckpointedSeqByBranch = new Map<string, number>();

      const existed = existsSync(headsPath) || existsSync(walPath);

      // 2. Load & verify heads.json + schemas + CARv2 base & delta packs
      if (existsSync(headsPath)) {
        const headsRaw = new Uint8Array(readFileSync(headsPath));
        const heads = parseAndVerifyHeadsFile(headsRaw);
        if (heads.metadata.ontologyId !== model.id) {
          throw new SnapshotV2Error(
            ':store/ontology-mismatch',
            `persisted ontology "${heads.metadata.ontologyId}" != requested "${model.id}"`,
          );
        }

        const schemaRawBytesByCid = new Map<string, Uint8Array>();
        for (const sCid of Object.keys(heads.metadata.schemasByCid)) {
          const sPath = path.join(schemasDir, `${sCid}.cbor`);
          if (!existsSync(sPath)) {
            throw new SnapshotV2Error(':block/missing', `missing schema block ${sCid}`);
          }
          schemaRawBytesByCid.set(sCid, new Uint8Array(readFileSync(sPath)));
        }

        const basePackBytesByCid = new Map<string, Uint8Array>();
        const branchBaseStates = new Map<string, { rows: StoreRows; links: StoreLinkRecord[] }>();
        const commitBlocksByCid = new Map<string, Uint8Array>();

        for (const [bpCid, bsCid] of Object.entries(heads.basePackToStateCid)) {
          basePackToStateCid.set(bpCid, bsCid);
        }

        for (const [bName, bMeta] of Object.entries(heads.metadata.branches)) {
          if (bMeta.basePackCid) {
            const pPath = path.join(packsDir, `${bMeta.basePackCid}.car`);
            if (!existsSync(pPath)) {
              throw new SnapshotV2Error(':block/missing', `missing base pack ${bMeta.basePackCid}`);
            }
            basePackBytesByCid.set(bMeta.basePackCid, new Uint8Array(readFileSync(pPath)));
            const bsCid = heads.basePackToStateCid[bMeta.basePackCid];
            if (bsCid) {
              const bsPath = path.join(basesDir, `${bsCid}.cbor`);
              if (!existsSync(bsPath)) {
                throw new SnapshotV2Error(':block/missing', `missing base state block ${bsCid}`);
              }
              const bsRaw = new Uint8Array(readFileSync(bsPath));
              verifyBlock(bsCid, bsRaw);
              const bsRawDecoded = decodeCanonicalDagCbor<Record<string, unknown>>(bsRaw);
              const bsDecoded = dagCborValueToJs(bsRawDecoded) as {
                schema?: string;
                rows?: StoreRows;
                links?: StoreLinkRecord[];
              };
              if (bsDecoded.schema !== BASE_STATE_SCHEMA) {
                throw new SnapshotV2Error(':store/corrupt-base-state', `invalid base state schema ${String(bsDecoded.schema)}`);
              }
              branchBaseStates.set(bName, {
                rows: bsDecoded.rows ?? {},
                links: bsDecoded.links ?? [],
              });
              const rawCommitEntries = bsRawDecoded.commitBlocks as
                | Array<{ cid: string; raw: Uint8Array }>
                | undefined;
              if (Array.isArray(rawCommitEntries)) {
                for (const entry of rawCommitEntries) {
                  if (typeof entry.cid === 'string' && entry.raw instanceof Uint8Array) {
                    commitBlocksByCid.set(entry.cid, entry.raw);
                  }
                }
              }
            }
          }
          lastCheckpointedSeqByBranch.set(bName, heads.lastCheckpointedSeqByBranch[bName] ?? bMeta.seq);
        }

        const deltaPackBytesByCid = new Map<string, Uint8Array>();
        for (const dPackCid of Object.values(heads.metadata.commitToDeltaPackCid)) {
          if (deltaPackBytesByCid.has(dPackCid)) continue;
          const dpPath = path.join(packsDir, `${dPackCid}.car`);
          if (existsSync(dpPath)) {
            deltaPackBytesByCid.set(dPackCid, new Uint8Array(readFileSync(dpPath)));
          }
        }
        for (const bMeta of Object.values(heads.metadata.branches)) {
          for (const dPackCid of bMeta.deltaPackCids) {
            if (!deltaPackBytesByCid.has(dPackCid)) {
              throw new SnapshotV2Error(':block/missing', `missing active delta pack ${dPackCid}`);
            }
          }
        }

        engine.restoreVerifiedState({
          metadata: heads.metadata,
          schemaRawBytesByCid,
          basePackBytesByCid,
          deltaPackBytesByCid,
          commitBlocksByCid,
          branchBaseStates,
        });
      }

      // 3. Scan & deterministically replay WAL (reconciling torn tails, uncheckpointed commits,
      //    and already-checkpointed commits after a crash before WAL truncation)
      let walFramesScanned = 0;
      let walFramesReplayed = 0;
      let walFramesSkippedAlreadyInHeads = 0;
      let tornTailBytesTruncated = 0;

      if (existsSync(walPath)) {
        const walBytes = new Uint8Array(readFileSync(walPath));
        const scan = scanAndVerifyWal(walBytes);
        walFramesScanned = scan.frames.length;
        tornTailBytesTruncated = scan.tornTailBytes;

        if (!readOnly && scan.tornTailBytes > 0) {
          const tfd = openSync(walPath, fsConstants.O_RDWR);
          try {
            ftruncateSync(tfd, scan.validEndOffset);
            if (durability !== 'buffered') {
              fsyncSync(tfd);
              ioStats.fsyncCalls += 1;
            }
          } finally {
            closeSync(tfd);
          }
        }

        for (const frame of scan.frames) {
          const rawRec = decodeCanonicalDagCbor<Record<string, unknown>>(frame.payload);
          if (!rawRec || rawRec.schema !== WAL_RECORD_SCHEMA) {
            throw new SnapshotV2Error(
              ':wal/corrupt-frame',
              `unexpected WAL record schema: ${String(rawRec?.schema)}`,
            );
          }
          const rec: WalCommitRecordPayload = {
            schema: WAL_RECORD_SCHEMA,
            kind: rawRec.kind === 'schema-evolution' ? 'schema-evolution' : 'delta-commit',
            branch: String(rawRec.branch),
            commitCid: String(rawRec.commitCid),
            deltaPackCid: String(rawRec.deltaPackCid),
            deltaPackBytes: rawRec.deltaPackBytes as Uint8Array,
            schemaCid: String(rawRec.schemaCid),
            schemaRawBytes: rawRec.schemaRawBytes as Uint8Array | undefined,
            schemaModelJson: typeof rawRec.schemaModelJson === 'string' ? rawRec.schemaModelJson : undefined,
            parentSchemaCid: typeof rawRec.parentSchemaCid === 'string' ? rawRec.parentSchemaCid : undefined,
            evolutionKind:
              rawRec.evolutionKind === 'additive' || rawRec.evolutionKind === 'breaking'
                ? rawRec.evolutionKind
                : undefined,
          };

          // Register evolved schema if carried in WAL frame
          if (rec.schemaRawBytes && rec.schemaModelJson && !engine.schemasByCid.has(rec.schemaCid)) {
            verifyBlock(rec.schemaCid, rec.schemaRawBytes);
            const desc = decodeCanonicalDagCbor(rec.schemaRawBytes) as ReturnType<
              typeof engine.commitDag.schemas.get
            >;
            if (desc) {
              engine.commitDag.registerSchema(desc);
              engine.schemasByCid.set(rec.schemaCid, {
                schemaCid: rec.schemaCid,
                descriptor: desc,
                model: JSON.parse(rec.schemaModelJson) as OntologyModel,
                rawBytes: rec.schemaRawBytes.slice(),
              });
              if (rec.parentSchemaCid && rec.evolutionKind) {
                engine.commitDag.registerSchemaEvolution(rec.parentSchemaCid, rec.schemaCid, rec.evolutionKind);
              }
            }
          }

          // Fail-closed verification of delta CARv2 pack inside WAL record
          const decodedDelta = decodeAndVerifyDeltaPackCarV2(rec.deltaPackBytes, rec.deltaPackCid);
          if (decodedDelta.commitCid !== rec.commitCid) {
            throw new SnapshotV2Error(
              ':wal/corrupt-frame',
              `WAL commitCid ${rec.commitCid} != delta pack commitCid ${decodedDelta.commitCid}`,
            );
          }

          const applied = engine.replayVerifiedDeltaPack(decodedDelta, rec.deltaPackBytes);
          if (applied.applied) {
            walFramesReplayed += 1;
          } else {
            walFramesSkippedAlreadyInHeads += 1;
          }
        }
      }

      const recoveryMs = Number((performance.now() - t0).toFixed(3));
      const recovery: DurableRecoveryReport = {
        existed,
        staleLockCleaned: lock?.staleLockCleaned ?? false,
        orphanTmpsRemoved,
        walFramesScanned,
        walFramesReplayed,
        walFramesSkippedAlreadyInHeads,
        tornTailBytesTruncated,
        recoveryMs,
      };

      const store = new DurableSnapshotV2Store({
        dir: resolvedDir,
        durability,
        readOnly,
        checkpointOnEveryCommit,
        engine,
        lock,
        recovery,
        ioStats,
        basePackToStateCid,
        lastCheckpointedSeqByBranch,
      });

      // Reconcile disk state if WAL had uncheckpointed frames or already-applied frames awaiting truncation
      if (!readOnly && (walFramesReplayed > 0 || walFramesSkippedAlreadyInHeads > 0)) {
        store.checkpoint();
      } else if (!readOnly && !existed) {
        // Initialize fresh directory with initial schema & heads.json
        store.checkpoint();
      }

      return store;
    } catch (err) {
      lock?.release();
      throw err;
    }
  }

  private openWalAppendFd(): void {
    const walPath = path.join(this.dir, 'wal', 'commits.wal');
    const existed = existsSync(walPath);
    this.walFd = openSync(walPath, fsConstants.O_CREAT | fsConstants.O_APPEND | fsConstants.O_WRONLY, 0o644);
    if (!existed && this.durability === 'strict-fsync') {
      fsyncDirSafe(path.dirname(walPath));
      this.ioStats.dirFsyncCalls += 1;
    }
  }

  private assertWritable(): void {
    if (this.closed) {
      throw new SnapshotV2Error(':store/closed', 'DurableSnapshotV2Store is closed');
    }
    if (this.readOnly) {
      throw new SnapshotV2Error(':store/read-only', 'DurableSnapshotV2Store is opened read-only');
    }
  }

  private appendWalRecord(record: WalCommitRecordPayload, syncNow: boolean): number {
    this.assertWritable();
    const block = encodeDagCborBlock(record, MH_SHA2_256);
    const frameBytes = encodeWalFrame(block.cid, block.raw);
    const fd = this.walFd!;
    let written = 0;
    while (written < frameBytes.length) {
      written += writeSync(fd, frameBytes, written, frameBytes.length - written);
    }
    if (syncNow) {
      fsyncSync(fd);
      this.ioStats.fsyncCalls += 1;
    }
    this.ioStats.physicalBytesWritten += frameBytes.length;
    this.ioStats.walBytesWritten += frameBytes.length;
    this.uncheckpointedWalFrames += 1;
    return frameBytes.length;
  }

  /** Explicitly fsync the active WAL file descriptor (used in `group-fsync` batching). */
  syncWal(): void {
    this.assertWritable();
    if (this.walFd !== null && this.durability !== 'buffered') {
      fsyncSync(this.walFd);
      this.ioStats.fsyncCalls += 1;
    }
  }

  /**
   * Commit CRUD edits durably via framed binary WAL (+ automatic checkpoint on compaction
   * or when `checkpointOnEveryCommit` is enabled).
   */
  commit(
    edits: readonly StoreEdit[],
    options: WriteEngineCommitOptions & {
      readonly branch?: string;
      readonly faultInject?: CrashFaultInjection;
    } = {},
  ): WriteEngineCommitResult {
    this.assertWritable();
    const branch = options.branch ?? this.engine.defaultBranch;

    // Defer compaction until AFTER WAL append so the WAL frame precedes any base checkpoint
    const result = this.engine.commitOnBranch(branch, edits, {
      ...options,
      deferCompaction: true,
    });

    if (!result.committed || !result.commitCid || !result.deltaPackCid) {
      return result;
    }

    const deltaRec = this.engine.deltaPacksByCid.get(result.deltaPackCid)!;
    const syncWalNow = this.durability === 'strict-fsync' || (this.durability === 'group-fsync' && (options.batchSize ?? 1) >= 1);

    this.appendWalRecord(
      {
        schema: WAL_RECORD_SCHEMA,
        kind: 'delta-commit',
        branch,
        commitCid: result.commitCid,
        deltaPackCid: deltaRec.packCid,
        deltaPackBytes: deltaRec.packBytes,
        schemaCid: deltaRec.schemaCid,
      },
      syncWalNow,
    );

    if (options.faultInject === 'crash-after-wal-before-heads') {
      // Simulate sudden process death immediately after durable WAL append, before heads.json flip!
      this.simulateCrashClose();
      return result;
    }

    let compaction: CompactionResult | null = null;
    const shouldCompact =
      this.engine.autoCompact &&
      !options.deferCompaction &&
      this.engine.getBranchDeltaChain(branch).length >= this.engine.maxDeltaChainLength;

    if (shouldCompact) {
      compaction = this.engine.compactBranch(branch);
      this.checkpoint({ faultInject: options.faultInject });
    } else if (this.checkpointOnEveryCommit || options.faultInject === 'crash-after-heads-before-wal-truncate') {
      this.checkpoint({ faultInject: options.faultInject });
    }

    return compaction
      ? {
          ...result,
          deltaChainLength: this.engine.getBranchDeltaChain(branch).length,
          baseManifestCid: compaction.newBaseManifestCid,
          compaction,
        }
      : result;
  }

  /**
   * Group-commit `B` edit batches atomically with ONE delta CARv2 pack, ONE WAL frame,
   * and ONE `fsync` (in `strict-fsync` / `group-fsync`).
   */
  commitBatch(
    editBatches: readonly (readonly StoreEdit[])[],
    options: WriteEngineCommitOptions & {
      readonly branch?: string;
      readonly faultInject?: CrashFaultInjection;
    } = {},
  ): WriteEngineCommitResult {
    const flatEdits: StoreEdit[] = [];
    for (const batch of editBatches) {
      for (const e of batch) flatEdits.push(e);
    }
    return this.commit(flatEdits, {
      ...options,
      batchSize: Math.max(1, editBatches.length),
    });
  }

  /** Durably evolve schema on `branch` through WAL + optional checkpoint. */
  evolveSchemaOnBranch(
    branch: string,
    nextModel: OntologyModel,
    options: {
      readonly expectedHeadCid?: string | null;
      readonly evolutionKind?: SchemaEvolutionKind;
      readonly author?: string;
      readonly timestamp?: string;
      readonly message?: string;
      readonly faultInject?: CrashFaultInjection;
    } = {},
  ): ReturnType<SnapshotV2WriteEngine['evolveSchemaOnBranch']> {
    this.assertWritable();
    const parentSchemaCid = this.engine.getBranchSchemaCid(branch);
    const res = this.engine.evolveSchemaOnBranch(branch, nextModel, options);
    const deltaRec = this.engine.deltaPacksByCid.get(res.deltaPackCid)!;
    const schemaEntry = this.engine.schemasByCid.get(res.schemaCid)!;

    this.appendWalRecord(
      {
        schema: WAL_RECORD_SCHEMA,
        kind: 'schema-evolution',
        branch,
        commitCid: res.commitCid,
        deltaPackCid: deltaRec.packCid,
        deltaPackBytes: deltaRec.packBytes,
        schemaCid: res.schemaCid,
        schemaRawBytes: schemaEntry.rawBytes,
        schemaModelJson: JSON.stringify(schemaEntry.model),
        parentSchemaCid,
        evolutionKind: res.evolutionKind,
      },
      this.durability !== 'buffered',
    );

    if (options.faultInject === 'crash-after-wal-before-heads') {
      this.simulateCrashClose();
      return res;
    }
    if (this.checkpointOnEveryCommit || options.faultInject === 'crash-after-heads-before-wal-truncate') {
      this.checkpoint({ faultInject: options.faultInject });
    }
    return res;
  }

  /** Explicitly compact `branch` and durably checkpoint to disk. */
  compactBranch(branch = this.engine.defaultBranch): CompactionResult {
    this.assertWritable();
    const comp = this.engine.compactBranch(branch);
    this.checkpoint();
    return comp;
  }

  /**
   * Flush all unpersisted schemas, base packs, base-state blocks, and active delta packs
   * write-once, atomically flip integrity-verified `heads.json`, and truncate `commits.wal`.
   */
  checkpoint(options: { readonly faultInject?: CrashFaultInjection } = {}): void {
    this.assertWritable();
    const packsDir = path.join(this.dir, 'packs');
    const schemasDir = path.join(this.dir, 'schemas');
    const basesDir = path.join(this.dir, 'bases');
    const headsPath = path.join(this.dir, 'heads.json');
    const walPath = path.join(this.dir, 'wal', 'commits.wal');

    // 1. Write deduplicated schemas write-once
    for (const [sCid, entry] of this.engine.schemasByCid.entries()) {
      const sPath = path.join(schemasDir, `${sCid}.cbor`);
      writeImmutableOnceDurable(sPath, entry.rawBytes, this.durability, this.ioStats, 'schema');
    }

    // 2. Write sealed base CARv2 packs + verified base-state snapshot blocks write-once
    const meta = this.engine.exportPersistenceMetadata();
    for (const [bName, bMeta] of Object.entries(meta.branches)) {
      if (bMeta.basePackCid) {
        const basePack = this.engine.basePacksByCid.get(bMeta.basePackCid);
        if (basePack) {
          const pPath = path.join(packsDir, `${basePack.packCid}.car`);
          writeImmutableOnceDurable(pPath, basePack.archiveBytes, this.durability, this.ioStats, 'pack');
        }
        if (!this.basePackToStateCid.has(bMeta.basePackCid)) {
          const snap = this.engine.exportLegacyObjectsSnapshot(bName);
          const links = this.engine.links(undefined, bName);
          // Carry verified commit DAG blocks up to baseCommitCid so cold reload preserves full commit ancestry
          const commitBlocks: Array<{ cid: string; raw: Uint8Array }> = [];
          for (const cCid of this.engine.commitOrder) {
            const raw = this.engine.commitDag.blocks.get(cCid);
            if (raw) commitBlocks.push({ cid: cCid, raw });
          }
          const bsBlock = encodeDagCborBlock(
            {
              schema: BASE_STATE_SCHEMA,
              ontologyId: meta.ontologyId,
              branch: bName,
              basePackCid: bMeta.basePackCid,
              commitCid: bMeta.baseCommitCid,
              schemaCid: bMeta.schemaCid,
              rows: jsValueToDagCbor(snap.objects),
              links: jsValueToDagCbor(links),
              commitBlocks,
            },
            MH_SHA2_256,
          );
          const bsPath = path.join(basesDir, `${bsBlock.cid}.cbor`);
          writeImmutableOnceDurable(bsPath, bsBlock.raw, this.durability, this.ioStats, 'baseState');
          this.basePackToStateCid.set(bMeta.basePackCid, bsBlock.cid);
        }
      }

      // 3. Write active delta CARv2 packs write-once
      for (const dPackCid of bMeta.deltaPackCids) {
        const deltaRec = this.engine.deltaPacksByCid.get(dPackCid);
        if (deltaRec) {
          const dpPath = path.join(packsDir, `${dPackCid}.car`);
          writeImmutableOnceDurable(dpPath, deltaRec.packBytes, this.durability, this.ioStats, 'pack');
        }
      }

      this.lastCheckpointedSeqByBranch.set(bName, bMeta.seq);
    }

    // 4. Atomically write integrity-protected heads.json
    const headsBody: PersistedWriteEngineHeadsBody = {
      schema: WRITE_ENGINE_HEADS_SCHEMA,
      metadata: meta,
      basePackToStateCid: Object.fromEntries(this.basePackToStateCid.entries()),
      lastCheckpointedSeqByBranch: Object.fromEntries(this.lastCheckpointedSeqByBranch.entries()),
    };
    const headsBytes = serializeHeadsFile(headsBody);
    writeAtomicDurable(headsPath, headsBytes, this.durability, this.ioStats, 'heads');
    this.ioStats.checkpoints += 1;

    if (options.faultInject === 'crash-after-heads-before-wal-truncate') {
      // Simulate crash right AFTER heads.json atomic rename, BEFORE WAL truncation!
      this.simulateCrashClose();
      return;
    }

    // 5. Truncate WAL cleanly after atomic heads.json flip
    if (this.walFd !== null) {
      closeSync(this.walFd);
      this.walFd = null;
    }
    if (existsSync(walPath) && statSync(walPath).size > 0) {
      const tfd = openSync(walPath, fsConstants.O_RDWR);
      try {
        ftruncateSync(tfd, 0);
        if (this.durability !== 'buffered') {
          fsyncSync(tfd);
          this.ioStats.fsyncCalls += 1;
        }
      } finally {
        closeSync(tfd);
      }
      this.ioStats.walTruncations += 1;
    }
    this.uncheckpointedWalFrames = 0;
    this.openWalAppendFd();
  }

  /**
   * Simulate an ungraceful crash (closes file descriptors & releases in-process lock map
   * WITHOUT checkpointing or truncating WAL, leaving disk state exactly as-is at crash time).
   */
  simulateCrashClose(leaveStaleLockPid?: number): void {
    if (this.walFd !== null) {
      try {
        closeSync(this.walFd);
      } catch {
        // ignore
      }
      this.walFd = null;
    }
    if (this.lock) {
      const lp = this.lock.lockPath;
      ACTIVE_LOCAL_LOCKS.delete(lp);
      if (leaveStaleLockPid !== undefined) {
        // Overwrite lock file with dead PID to test stale-PID detection on reopen
        writeFileSync(
          lp,
          JSON.stringify({
            pid: leaveStaleLockPid,
            hostname: os.hostname(),
            acquiredAt: new Date().toISOString(),
            lockToken: 'simulated-crashed-pid',
          }) + '\n',
        );
      } else {
        this.lock.release();
      }
      this.lock = null;
    }
    this.closed = true;
  }

  /** Cleanly checkpoint pending WAL frames (if writable), close WAL fd, and release writer lock. */
  close(options: { readonly skipFinalCheckpoint?: boolean } = {}): void {
    if (this.closed) return;
    try {
      if (!this.readOnly && !options.skipFinalCheckpoint && this.uncheckpointedWalFrames > 0) {
        this.checkpoint();
      }
    } finally {
      if (this.walFd !== null) {
        try {
          closeSync(this.walFd);
        } catch {
          // ignore
        }
        this.walFd = null;
      }
      if (this.lock) {
        this.lock.release();
        this.lock = null;
      }
      this.closed = true;
    }
  }

  // Convenience pass-through getters
  get(objectType: string, pk: StorePrimaryKey, branch?: string): StoreRow | undefined {
    return this.engine.get(objectType, pk, branch);
  }

  all(objectType: string, branch?: string): StoreRow[] {
    return this.engine.all(objectType, branch);
  }

  links(linkType?: string, branch?: string): StoreLinkRecord[] {
    return this.engine.links(linkType, branch);
  }

  count(branch?: string): number {
    return this.engine.count(branch);
  }

  getBranchHead(branch?: string): string | null {
    return this.engine.getBranchHead(branch);
  }

  computeCanonicalStateHash(branch?: string): string {
    return this.engine.computeCanonicalStateHash(branch);
  }

  /** Measure current total disk bytes under `this.dir` (for space amplification telemetry). */
  measureDirectoryBytes(): number {
    return measureDirBytesRecursive(this.dir);
  }

  getWalSizeBytes(): number {
    const walPath = path.join(this.dir, 'wal', 'commits.wal');
    if (this.walFd !== null) {
      try {
        return fstatSync(this.walFd).size;
      } catch {
        // fallback to statSync
      }
    }
    return existsSync(walPath) ? statSync(walPath).size : 0;
  }
}

export function measureDirBytesRecursive(dirPath: string): number {
  if (!existsSync(dirPath)) return 0;
  let total = 0;
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += measureDirBytesRecursive(full);
    } else if (entry.isFile()) {
      total += statSync(full).size;
    }
  }
  return total;
}
