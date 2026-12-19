// Per-Page AEAD Private Snapshot v2 (`docs/snapshot-v2.md` §6.1).
//
// Replaces whole-CAR JWE (`snapshot/v1`) with per-page AES-256-GCM encryption:
//   - Non-convergent random 96-bit IV per encrypted page (`convergentForbidden: true`)
//   - Canonical DAG-CBOR AAD binding (`yataverse.snapshot-v2.page-aad/v1`) across
//     { schema, snapshot_epoch, view_kind, page_index, plaintext_cid }
//   - Dual integrity verification: 128-bit GCM auth tag (`:snapshot-v2/aead-auth-failed`)
//     followed by `verifyBlock(plaintextCid, plaintext)` (`:block/cid-mismatch`)
//   - Encrypted ordered views MUST declare `comparator: ':opaque-unordered'` so servers
//     fail closed with `:kotobase.storage/opaque-unordered-range-refused` while authorized
//     key-holding clients lazily fetch and decrypt ONLY touched pages over CARv2 `0x0401`.
//
// Zero `node:*` imports — uses WebCrypto (`globalThis.crypto.subtle`) so it runs
// identically in Node 22/24 and Cloudflare `workerd`.

import {
  AsyncCarV2Reader,
  MemoryRangeReader,
  packCarV2,
  type AsyncRangeReader,
  type CarV2BlockInput,
  type PackedCarV2,
  type SyncRangeReader,
} from './carv2.mts';
import {
  CidLink,
  ExactF64,
  SnapshotV2Error,
  decodeCanonicalDagCbor,
  encodeDagCborBlock,
  verifyBlock,
} from './codec.mts';
import {
  CODE_TO_REL_KIND,
  DEFAULT_ORDERED_MAP_PROFILE,
  REL_KIND_TO_CODE,
  SNAPSHOT_V2_PAGE_AAD_SCHEMA,
  assertOrderedRangeAllowed,
  buildSnapshotPageAad,
  cborValToDatom,
  compareLexUtf8,
  decryptSnapshotPageAead,
  encodeEidKey,
  encodeI64Key,
  encryptSnapshotPageAead,
  escapeLexStr,
  unpackBoolColumn,
  unpackCidColumn,
  unpackCsrPage,
  unpackF64Column,
  unpackI64Column,
  unpackUtf8Column,
  validateSnapshotV2Manifest,
  writeSnapshotV2,
  type ByteSizeScanHit,
  type EdgeRecord,
  type EncryptedSnapshotPage,
  type EntityRecord,
  type ProjectedRow,
  type SnapshotPageAadContext,
  type SnapshotV2Manifest,
  type SnapshotV2Profile,
  type SnapshotWorkloadHints,
  type WrittenSnapshotV2,
} from './layouts.mts';
import type { LossDeclaration } from './oac-projection.mts';

export const PRIVATE_PAGE_ENVELOPE_SCHEMA = 'yataverse.snapshot-v2.encrypted-page/v1';
export const PRIVATE_PAGE_DIRECTORY_SCHEMA = 'yataverse.snapshot-v2.private-directory/v1';

export type PrivateViewKind = SnapshotPageAadContext['viewKind'];

export interface EncryptedPageEnvelope {
  readonly schema: typeof PRIVATE_PAGE_ENVELOPE_SCHEMA;
  readonly algorithm: 'AES-256-GCM';
  readonly nonce: Uint8Array;
  readonly ciphertext: Uint8Array;
}

export interface PrivatePageDirectoryEntry {
  readonly plaintextCid: string;
  readonly cipherCid: string;
  readonly viewKind: PrivateViewKind;
  readonly pageIndex: bigint;
}

export interface PrivateSnapshotV2Manifest extends SnapshotV2Manifest {
  readonly privateDirectory: {
    readonly root: CidLink;
    readonly snapshotEpoch: bigint;
    readonly encryptedPageCount: bigint;
  };
}

export interface EncryptedPrivatePageBlock {
  readonly cipherCid: string;
  readonly cipherBlockBytes: Uint8Array;
  readonly envelope: EncryptedPageEnvelope;
  readonly page: EncryptedSnapshotPage;
}

export interface SealPrivateSnapshotV2Options {
  readonly keyBytes32: Uint8Array;
  readonly snapshotEpoch: bigint;
  readonly oacSchemaCid: CidLink;
  readonly entities: readonly EntityRecord[];
  readonly edges: readonly EdgeRecord[];
  readonly lossDeclarations?: readonly LossDeclaration[];
  readonly profile?: Partial<SnapshotV2Profile>;
  readonly workloadHints?: Partial<SnapshotWorkloadHints>;
}

export interface SealedPrivateSnapshotV2 {
  readonly manifestCid: string;
  readonly manifest: PrivateSnapshotV2Manifest;
  readonly directoryCid: string;
  readonly directory: readonly PrivatePageDirectoryEntry[];
  readonly carv2: PackedCarV2;
  readonly profile: SnapshotV2Profile;
}

// ── Per-Page Encrypted Block Seal & Open ─────────────────────────────────────

function assertKey32(keyBytes32: Uint8Array): void {
  if (!(keyBytes32 instanceof Uint8Array) || keyBytes32.length !== 32) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-key', 'AES-256-GCM requires a 32-byte key');
  }
}

/**
 * Encrypt a single plaintext IPLD block into a content-addressed DAG-CBOR encrypted page block.
 * Uses a fresh random 96-bit nonce every call (never derived from plaintext or CID).
 */
export async function encryptPrivatePageBlock(
  keyBytes32: Uint8Array,
  plaintext: Uint8Array,
  ctx: SnapshotPageAadContext,
): Promise<EncryptedPrivatePageBlock> {
  assertKey32(keyBytes32);
  const page = await encryptSnapshotPageAead(keyBytes32, plaintext, ctx);
  const envelope: EncryptedPageEnvelope = {
    schema: PRIVATE_PAGE_ENVELOPE_SCHEMA,
    algorithm: 'AES-256-GCM',
    nonce: page.nonce,
    ciphertext: page.ciphertext,
  };
  const { cid: cipherCid, raw: cipherBlockBytes } = encodeDagCborBlock(envelope);
  return { cipherCid, cipherBlockBytes, envelope, page };
}

/**
 * Verify cipher-block CID, verify 128-bit AES-256-GCM auth tag against canonical AAD,
 * and verify `verifyBlock(expectedCtx.plaintextCid, plaintext)` before releasing bytes.
 */
export async function decryptPrivatePageBlock(
  keyBytes32: Uint8Array,
  cipherCid: string,
  cipherBlockBytes: Uint8Array,
  expectedCtx: SnapshotPageAadContext,
): Promise<Uint8Array> {
  assertKey32(keyBytes32);
  verifyBlock(cipherCid, cipherBlockBytes);

  const rawEnv = decodeCanonicalDagCbor<Record<string, unknown>>(cipherBlockBytes);
  if (
    !rawEnv ||
    typeof rawEnv !== 'object' ||
    rawEnv.schema !== PRIVATE_PAGE_ENVELOPE_SCHEMA ||
    rawEnv.algorithm !== 'AES-256-GCM' ||
    !(rawEnv.nonce instanceof Uint8Array) ||
    rawEnv.nonce.length !== 12 ||
    !(rawEnv.ciphertext instanceof Uint8Array)
  ) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-encrypted-page', `malformed encrypted page block ${cipherCid}`);
  }

  const page: EncryptedSnapshotPage = {
    algorithm: 'AES-256-GCM',
    nonce: rawEnv.nonce,
    aad: buildSnapshotPageAad(expectedCtx),
    ciphertext: rawEnv.ciphertext,
  };
  return decryptSnapshotPageAead(keyBytes32, page, expectedCtx);
}

// ── Reachable View Block Collector ───────────────────────────────────────────

function collectDagCids(
  blocks: ReadonlyMap<string, Uint8Array>,
  rootCid: string,
  outOrder: string[],
  seen: Set<string>,
): void {
  const stack: string[] = [rootCid];
  while (stack.length > 0) {
    const cid = stack.pop()!;
    if (seen.has(cid)) continue;
    const raw = blocks.get(cid);
    if (!raw) continue;
    seen.add(cid);
    outOrder.push(cid);

    // Attempt to inspect DAG-CBOR children (raw 0x55 blocks simply have no links).
    // Check CID codec byte (index 1 in raw CIDv1 bytes): 0x71 is DAG-CBOR.
    try {
      const decoded = decodeCanonicalDagCbor<unknown>(raw);
      const visit = (val: unknown): void => {
        if (val instanceof CidLink) {
          if (!seen.has(val.cid) && blocks.has(val.cid)) {
            stack.push(val.cid);
          }
          return;
        }
        if (Array.isArray(val)) {
          for (let i = val.length - 1; i >= 0; i--) visit(val[i]);
          return;
        }
        if (val && typeof val === 'object' && !(val instanceof Uint8Array) && !(val instanceof ExactF64)) {
          const vals = Object.values(val as Record<string, unknown>);
          for (let i = vals.length - 1; i >= 0; i--) visit(vals[i]);
        }
      };
      visit(decoded);
    } catch {
      // Raw 0x55 leaf block — no child CIDs.
    }
  }
}

// ── Seal Private Snapshot v2 into CARv2 (0x0401) ─────────────────────────────

/**
 * Seal a complete `yataverse.ontology.snapshot/v2` archive with per-page AES-256-GCM AEAD.
 *
 * - Every view/index/column/CSR page block is encrypted individually with a fresh 96-bit
 *   random nonce and bound to `{ snapshot_epoch, view_kind, page_index, plaintext_cid }`.
 * - Encrypted `prollySelective` ALWAYS declares `comparator: ':opaque-unordered'`, causing
 *   server-side range queries without the key to fail closed with
 *   `:kotobase.storage/opaque-unordered-range-refused`.
 */
export async function sealPrivateSnapshotV2(
  options: SealPrivateSnapshotV2Options,
): Promise<SealedPrivateSnapshotV2> {
  assertKey32(options.keyBytes32);
  if (typeof options.snapshotEpoch !== 'bigint' || options.snapshotEpoch < 1n) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-epoch', 'snapshotEpoch must be a positive bigint');
  }

  const written: WrittenSnapshotV2 = writeSnapshotV2({
    oacSchemaCid: options.oacSchemaCid,
    entities: options.entities,
    edges: options.edges,
    lossDeclarations: options.lossDeclarations,
    profile: options.profile,
    workloadHints: options.workloadHints,
    orderedMapProfile: { ...DEFAULT_ORDERED_MAP_PROFILE, comparator: ':opaque-unordered' },
    encryptionMode: 'per-page-aead-aes-256-gcm',
  });

  const viewAssignments: Array<{ plaintextCid: string; viewKind: PrivateViewKind; pageIndex: bigint }> = [];
  const assigned = new Set<string>();

  const collectForView = (rootCid: string | undefined, viewKind: PrivateViewKind): void => {
    if (!rootCid) return;
    const cids: string[] = [];
    collectDagCids(written.store.blocks, rootCid, cids, assigned);
    for (let i = 0; i < cids.length; i++) {
      viewAssignments.push({
        plaintextCid: cids[i],
        viewKind,
        pageIndex: BigInt(i),
      });
    }
  };

  collectForView(written.manifest.views.prollySelective.root.cid, 'prolly-selective');
  collectForView(written.manifest.views.columnDag?.root.cid, 'column-dag');
  collectForView(written.manifest.views.pagedCsr?.root.cid, 'paged-csr');

  const carBlocks: CarV2BlockInput[] = [];
  const seenCipherCids = new Set<string>();
  const directory: PrivatePageDirectoryEntry[] = [];

  for (const item of viewAssignments) {
    const plaintext = written.store.blocks.get(item.plaintextCid);
    if (!plaintext) {
      throw new SnapshotV2Error(':block/missing', `missing plaintext block ${item.plaintextCid}`);
    }
    const sealed = await encryptPrivatePageBlock(options.keyBytes32, plaintext, {
      snapshotEpoch: options.snapshotEpoch,
      viewKind: item.viewKind,
      pageIndex: item.pageIndex,
      plaintextCid: item.plaintextCid,
    });
    directory.push({
      plaintextCid: item.plaintextCid,
      cipherCid: sealed.cipherCid,
      viewKind: item.viewKind,
      pageIndex: item.pageIndex,
    });
    if (!seenCipherCids.has(sealed.cipherCid)) {
      seenCipherCids.add(sealed.cipherCid);
      carBlocks.push({ cid: sealed.cipherCid, bytes: sealed.cipherBlockBytes });
    }
  }

  const dirWireEntries = directory.map((d) => [
    new CidLink(d.plaintextCid, ':cid/value'),
    new CidLink(d.cipherCid, ':cid/value'),
    d.viewKind,
    d.pageIndex,
  ]);
  const { cid: directoryCid, raw: directoryBytes } = encodeDagCborBlock({
    schema: PRIVATE_PAGE_DIRECTORY_SCHEMA,
    snapshot_epoch: options.snapshotEpoch,
    entries: dirWireEntries,
  });
  carBlocks.push({ cid: directoryCid, bytes: directoryBytes });

  const privateManifest: PrivateSnapshotV2Manifest = {
    ...written.manifest,
    views: {
      ...written.manifest.views,
      prollySelective: {
        ...written.manifest.views.prollySelective,
        comparator: ':opaque-unordered',
      },
    },
    stats: {
      ...written.manifest.stats,
      blockCount: BigInt(carBlocks.length + 1),
    },
    encryption: {
      mode: 'per-page-aead-aes-256-gcm',
      convergentForbidden: true,
      nonceBits: 96n,
      aadSchema: SNAPSHOT_V2_PAGE_AAD_SCHEMA,
    },
    privateDirectory: {
      root: new CidLink(directoryCid, ':cid/data-root'),
      snapshotEpoch: options.snapshotEpoch,
      encryptedPageCount: BigInt(directory.length),
    },
  };

  const { cid: manifestCid, raw: manifestBytes } = encodeDagCborBlock(privateManifest);
  carBlocks.push({ cid: manifestCid, bytes: manifestBytes });

  const carv2 = packCarV2([manifestCid], carBlocks, { includeIndex: true, verifyInputBlocks: true });
  return {
    manifestCid,
    manifest: privateManifest,
    directoryCid,
    directory,
    carv2,
    profile: written.profile,
  };
}

// ── Unauthenticated Server-Side View (Fail-Closed Range Refusal) ─────────────

function normalizeAsyncSource(source: Uint8Array | SyncRangeReader | AsyncRangeReader): AsyncRangeReader {
  if (source instanceof Uint8Array) return new MemoryRangeReader(source);
  if ('readRange' in source && typeof source.readRange === 'function') return source;
  const syncReader = source as SyncRangeReader;
  return {
    get size(): number {
      return syncReader.size;
    },
    async readRange(offset: number, length: number): Promise<Uint8Array> {
      return syncReader.readRangeSync(offset, length);
    },
  };
}

function validatePrivateManifest(raw: unknown): PrivateSnapshotV2Manifest {
  const base = validateSnapshotV2Manifest(raw) as unknown as Record<string, unknown>;
  const enc = base.encryption as Record<string, unknown> | undefined;
  if (
    !enc ||
    enc.mode !== 'per-page-aead-aes-256-gcm' ||
    enc.convergentForbidden !== true ||
    enc.nonceBits !== 96n ||
    enc.aadSchema !== SNAPSHOT_V2_PAGE_AAD_SCHEMA
  ) {
    throw new SnapshotV2Error(':snapshot-v2/invalid-encryption-descriptor', 'private snapshot requires per-page AES-256-GCM with convergentForbidden=true');
  }
  const pv = (base.views as SnapshotV2Manifest['views']).prollySelective;
  if (pv.comparator !== ':opaque-unordered') {
    throw new SnapshotV2Error(
      ':kotobase.storage/opaque-unordered-range-refused',
      'encrypted ordered index view must declare comparator :opaque-unordered',
    );
  }
  const pdir = base.privateDirectory as Record<string, unknown> | undefined;
  if (!pdir || !(pdir.root instanceof CidLink) || typeof pdir.snapshotEpoch !== 'bigint') {
    throw new SnapshotV2Error(':snapshot-v2/invalid-manifest', 'private snapshot missing privateDirectory descriptor');
  }
  return base as unknown as PrivateSnapshotV2Manifest;
}

/**
 * Unauthenticated server-side reader for a private CARv2 snapshot.
 * Can serve verified encrypted blocks by CID, but refuses any ordered range scan fail-closed
 * with `:kotobase.storage/opaque-unordered-range-refused`.
 */
export class PrivateSnapshotServerView {
  readonly carv2: AsyncCarV2Reader;
  readonly manifestCid: string;
  readonly manifest: PrivateSnapshotV2Manifest;

  private constructor(carv2: AsyncCarV2Reader, manifestCid: string, manifest: PrivateSnapshotV2Manifest) {
    this.carv2 = carv2;
    this.manifestCid = manifestCid;
    this.manifest = manifest;
  }

  static async open(source: Uint8Array | SyncRangeReader | AsyncRangeReader): Promise<PrivateSnapshotServerView> {
    const carv2 = await AsyncCarV2Reader.open(normalizeAsyncSource(source));
    const manifestCid = carv2.roots[0];
    const manifestBytes = await carv2.getBlock(manifestCid, { verify: true });
    const manifest = validatePrivateManifest(decodeCanonicalDagCbor(manifestBytes));
    return new PrivateSnapshotServerView(carv2, manifestCid, manifest);
  }

  /** Serve a verified ciphertext block by CID without decrypting. */
  async getEncryptedBlock(cipherCid: string): Promise<Uint8Array> {
    return this.carv2.getBlock(cipherCid, { verify: true });
  }

  /** Server-side ordered range queries MUST fail closed on `:opaque-unordered` encrypted snapshots. */
  rangeScanByteSize(_lo: bigint, _hi: bigint): never {
    assertOrderedRangeAllowed({
      ...DEFAULT_ORDERED_MAP_PROFILE,
      comparator: this.manifest.views.prollySelective.comparator ?? ':opaque-unordered',
    });
    throw new SnapshotV2Error(
      ':kotobase.storage/opaque-unordered-range-refused',
      'server-side range scan refused on encrypted snapshot',
    );
  }
}

// ── Authorized Key-Holding Client Partial-Range Private Reader ───────────────

export interface PrivateReadStats {
  readonly encryptedBlocksFetched: number;
  readonly pagesDecrypted: number;
  readonly totalEncryptedPages: number;
  readonly carReadCalls: number;
  readonly carBytesRead: number;
  readonly archiveBytesTotal: number;
}

/**
 * Authorized client reader for per-page AEAD `yataverse.ontology.snapshot/v2` CARv2 archives.
 * Lazily fetches and decrypts ONLY the pages touched by each query via `AsyncRangeReader` / `SyncRangeReader`.
 */
export class PrivateSnapshotV2Reader {
  readonly carv2: AsyncCarV2Reader;
  readonly manifestCid: string;
  readonly manifest: PrivateSnapshotV2Manifest;
  readonly snapshotEpoch: bigint;
  private readonly keyBytes32: Uint8Array;
  private readonly archiveBytesTotal: number;
  private readonly directoryByPlaintextCid: ReadonlyMap<string, PrivatePageDirectoryEntry>;
  private readonly cacheDecryptedPages: boolean;
  private readonly decryptedCache = new Map<string, Uint8Array>();

  private encryptedBlocksFetched = 0;
  private pagesDecrypted = 0;
  private baseCarReadCalls = 0;
  private baseCarBytesRead = 0;

  private constructor(
    carv2: AsyncCarV2Reader,
    manifestCid: string,
    manifest: PrivateSnapshotV2Manifest,
    keyBytes32: Uint8Array,
    archiveBytesTotal: number,
    directoryByPlaintextCid: Map<string, PrivatePageDirectoryEntry>,
    cacheDecryptedPages: boolean,
  ) {
    this.carv2 = carv2;
    this.manifestCid = manifestCid;
    this.manifest = manifest;
    this.snapshotEpoch = manifest.privateDirectory.snapshotEpoch;
    this.keyBytes32 = keyBytes32.slice();
    this.archiveBytesTotal = archiveBytesTotal;
    this.directoryByPlaintextCid = directoryByPlaintextCid;
    this.cacheDecryptedPages = cacheDecryptedPages;
  }

  static async open(
    source: Uint8Array | SyncRangeReader | AsyncRangeReader,
    keyBytes32: Uint8Array,
    options: { cacheDecryptedPages?: boolean } = {},
  ): Promise<PrivateSnapshotV2Reader> {
    assertKey32(keyBytes32);
    const asyncSrc = normalizeAsyncSource(source);
    const carv2 = await AsyncCarV2Reader.open(asyncSrc);
    const manifestCid = carv2.roots[0];
    const manifestBytes = await carv2.getBlock(manifestCid, { verify: true });
    const manifest = validatePrivateManifest(decodeCanonicalDagCbor(manifestBytes));

    const dirBytes = await carv2.getBlock(manifest.privateDirectory.root.cid, { verify: true });
    const rawDir = decodeCanonicalDagCbor<{
      schema?: unknown;
      snapshot_epoch?: unknown;
      entries?: unknown[];
    }>(dirBytes);
    if (
      !rawDir ||
      rawDir.schema !== PRIVATE_PAGE_DIRECTORY_SCHEMA ||
      rawDir.snapshot_epoch !== manifest.privateDirectory.snapshotEpoch ||
      !Array.isArray(rawDir.entries)
    ) {
      throw new SnapshotV2Error(':snapshot-v2/invalid-manifest', 'invalid private page directory block');
    }

    const dirMap = new Map<string, PrivatePageDirectoryEntry>();
    for (const item of rawDir.entries) {
      if (!Array.isArray(item) || item.length !== 4) {
        throw new SnapshotV2Error(':snapshot-v2/invalid-manifest', 'malformed private directory entry');
      }
      const [pLink, cLink, viewKind, pageIndex] = item;
      if (
        !(pLink instanceof CidLink) ||
        !(cLink instanceof CidLink) ||
        (viewKind !== 'prolly-selective' && viewKind !== 'column-dag' && viewKind !== 'paged-csr') ||
        typeof pageIndex !== 'bigint'
      ) {
        throw new SnapshotV2Error(':snapshot-v2/invalid-manifest', 'invalid private directory entry fields');
      }
      dirMap.set(pLink.cid, {
        plaintextCid: pLink.cid,
        cipherCid: cLink.cid,
        viewKind,
        pageIndex,
      });
    }

    return new PrivateSnapshotV2Reader(
      carv2,
      manifestCid,
      manifest,
      keyBytes32,
      asyncSrc.size,
      dirMap,
      options.cacheDecryptedPages ?? false,
    );
  }

  resetReadStats(): void {
    this.encryptedBlocksFetched = 0;
    this.pagesDecrypted = 0;
    this.baseCarReadCalls = this.carv2.readCalls;
    this.baseCarBytesRead = this.carv2.bytesRead;
  }

  readStats(): PrivateReadStats {
    return {
      encryptedBlocksFetched: this.encryptedBlocksFetched,
      pagesDecrypted: this.pagesDecrypted,
      totalEncryptedPages: this.directoryByPlaintextCid.size,
      carReadCalls: this.carv2.readCalls - this.baseCarReadCalls,
      carBytesRead: this.carv2.bytesRead - this.baseCarBytesRead,
      archiveBytesTotal: this.archiveBytesTotal,
    };
  }

  /** Lazily fetch, authenticate (GCM + AAD), decrypt, and CID-verify a single page block. */
  async getPlaintextBlock(plaintextCid: string): Promise<Uint8Array> {
    if (this.cacheDecryptedPages) {
      const cached = this.decryptedCache.get(plaintextCid);
      if (cached) return cached;
    }
    const entry = this.directoryByPlaintextCid.get(plaintextCid);
    if (!entry) {
      throw new SnapshotV2Error(':block/missing', `plaintext CID not in private directory: ${plaintextCid}`);
    }
    const cipherBytes = await this.carv2.getBlock(entry.cipherCid, { verify: true });
    this.encryptedBlocksFetched += 1;

    const plaintext = await decryptPrivatePageBlock(this.keyBytes32, entry.cipherCid, cipherBytes, {
      snapshotEpoch: this.snapshotEpoch,
      viewKind: entry.viewKind,
      pageIndex: entry.pageIndex,
      plaintextCid: entry.plaintextCid,
    });
    this.pagesDecrypted += 1;
    if (this.cacheDecryptedPages) {
      this.decryptedCache.set(plaintextCid, plaintext);
    }
    return plaintext;
  }

  async getPlaintextCbor<T = Record<string, unknown>>(plaintextCid: string): Promise<T> {
    return decodeCanonicalDagCbor<T>(await this.getPlaintextBlock(plaintextCid));
  }

  private async indexRootsFor(indexName: string, targetEid: bigint | null): Promise<string[]> {
    const prollyRoot = this.manifest.views.prollySelective.root.cid;
    const idxManifest = await this.getPlaintextCbor<Record<string, unknown>>(prollyRoot);
    if (idxManifest.root_mode === 'single-root') {
      const indexes = idxManifest.indexes as Record<string, CidLink | undefined>;
      const link = indexes[indexName];
      return link ? [link.cid] : [];
    }
    const out: string[] = [];
    const shards = idxManifest.shards as Record<string, CidLink>;
    const bounds = idxManifest.shard_bounds as Record<string, [bigint, bigint]>;
    for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
      const [lo, hi] = bounds[cname];
      if (targetEid !== null && (targetEid < lo || targetEid > hi)) continue;
      const sub = await this.getPlaintextCbor<{ indexes: Record<string, CidLink | undefined> }>(shards[cname].cid);
      const link = sub.indexes[indexName];
      if (link) out.push(link.cid);
    }
    return out;
  }

  private async scanTreeRange(rootCid: string, lo: string, hi: string): Promise<Array<[string, unknown]>> {
    if (compareLexUtf8(lo, hi) >= 0) return [];
    const out: Array<[string, unknown]> = [];
    const walk = async (cid: string): Promise<void> => {
      const node = await this.getPlaintextCbor<{
        kind: string;
        entries?: Array<[string, unknown]>;
        children?: Array<[string, CidLink]>;
      }>(cid);
      if (node.kind === 'leaf') {
        const entries = node.entries!;
        let l = 0;
        let r = entries.length;
        while (l < r) {
          const m = (l + r) >>> 1;
          if (compareLexUtf8(entries[m][0], lo) < 0) l = m + 1;
          else r = m;
        }
        for (let i = l; i < entries.length; i++) {
          const [k, v] = entries[i];
          if (compareLexUtf8(k, hi) >= 0) break;
          out.push([k, v]);
        }
      } else {
        const children = node.children!;
        let prevMax = '';
        for (let i = 0; i < children.length; i++) {
          const [maxK, link] = children[i];
          if (i > 0 && compareLexUtf8(prevMax, hi) >= 0) break;
          if (compareLexUtf8(maxK, lo) >= 0) await walk(link.cid);
          prevMax = maxK;
        }
      }
    };
    await walk(rootCid);
    return out;
  }

  /** Lazily decrypt ONLY the root-to-leaf EAVT pages for `eid`. */
  async pointLookup(eid: bigint): Promise<{ entity: EntityRecord; outEdges: Array<[string, bigint]> } | null> {
    const ek = encodeEidKey(eid);
    const lo = `${ek}|`;
    const hi = `${ek}}`;
    const fields: Record<string, unknown> = {};
    const outEdges: Array<[string, bigint]> = [];
    let txEpoch = 1n;
    for (const root of await this.indexRootsFor('EAVT', eid)) {
      for (const [, val] of await this.scanTreeRange(root, lo, hi)) {
        const d = cborValToDatom(val as unknown[]);
        if (d.e !== eid) continue;
        if (d.vType === 'Ref') {
          outEdges.push([d.a, d.v as bigint]);
        } else {
          fields[d.a] = d.v;
          txEpoch = d.tx;
        }
      }
    }
    if (Object.keys(fields).length === 0) return null;
    outEdges.sort((a, b) => {
      const c = compareLexUtf8(a[0], b[0]);
      if (c !== 0) return c;
      return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
    });
    const entity: EntityRecord = {
      eid,
      entityClass: fields[':kotoba/entity-class'] as string,
      name: fields[':kotoba/name'] as string,
      domain: fields[':kotoba/domain'] as string,
      relPath: fields[':kotoba/rel-path'] as string,
      byteSize: fields[':kotoba/byte-size'] as bigint,
      lineCount: fields[':kotoba/line-count'] as bigint,
      symbolCount: fields[':kotoba/symbol-count'] as bigint,
      exportCount: fields[':kotoba/export-count'] as bigint,
      commentRatio: fields[':kotoba/comment-ratio'] as ExactF64,
      isPureForm: fields[':kotoba/is-pure-form'] as boolean,
      hasExports: fields[':kotoba/has-exports'] as boolean,
      sourceCid: fields[':kotoba/source-cid'] as CidLink,
      txEpoch,
    };
    return { entity, outEdges };
  }

  /**
   * Authorized key-holding client half-open `[lo, hi)` range scan.
   * Decrypts ONLY overlapping Prolly AVET pages or zone-map-pruned Column DAG groups.
   */
  async rangeScanByteSize(
    lo: bigint,
    hi: bigint,
    options: { preferColumnZoneMap?: boolean } = {},
  ): Promise<ByteSizeScanHit[]> {
    if (options.preferColumnZoneMap && this.manifest.views.columnDag) {
      const colRoot = await this.getPlaintextCbor<Record<string, unknown>>(this.manifest.views.columnDag.root.cid);
      const groups = await this.collectColumnGroups(colRoot);
      const hits: ByteSizeScanHit[] = [];
      for (const g of groups) {
        if (g.max_byte_size < lo || g.min_byte_size >= hi) continue;
        const rg = await this.getPlaintextCbor<{ cols: Record<string, CidLink> }>(g.cid.cid);
        const eids = unpackI64Column(await this.getPlaintextBlock(rg.cols.eid.cid));
        const sizes = unpackI64Column(await this.getPlaintextBlock(rg.cols.byte_size.cid));
        for (let i = 0; i < eids.length; i++) {
          if (sizes[i] >= lo && sizes[i] < hi) {
            hits.push({ byteSize: sizes[i], eid: eids[i] });
          }
        }
      }
      hits.sort((a, b) => (a.byteSize !== b.byteSize ? (a.byteSize < b.byteSize ? -1 : 1) : (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0)));
      return hits;
    }

    const ak = escapeLexStr(':kotoba/byte-size');
    const kLo = `${ak}|${encodeI64Key(lo)}|`;
    const kHi = `${ak}|${encodeI64Key(hi)}|`;
    const out: ByteSizeScanHit[] = [];
    for (const root of await this.indexRootsFor('AVET', null)) {
      for (const [, val] of await this.scanTreeRange(root, kLo, kHi)) {
        const d = cborValToDatom(val as unknown[]);
        out.push({ byteSize: d.v as bigint, eid: d.e });
      }
    }
    out.sort((a, b) => (a.byteSize !== b.byteSize ? (a.byteSize < b.byteSize ? -1 : 1) : (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0)));
    return out;
  }

  private async collectColumnGroups(colRoot: Record<string, unknown>): Promise<Array<{
    min_eid: bigint;
    max_eid: bigint;
    min_byte_size: bigint;
    max_byte_size: bigint;
    count: bigint;
    cid: CidLink;
  }>> {
    if (colRoot.root_mode === 'single-root') {
      return colRoot.groups as Array<{
        min_eid: bigint;
        max_eid: bigint;
        min_byte_size: bigint;
        max_byte_size: bigint;
        count: bigint;
        cid: CidLink;
      }>;
    }
    const out: Array<{
      min_eid: bigint;
      max_eid: bigint;
      min_byte_size: bigint;
      max_byte_size: bigint;
      count: bigint;
      cid: CidLink;
    }> = [];
    const shards = colRoot.shards as Record<string, CidLink>;
    for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
      const sub = await this.getPlaintextCbor<{ groups: typeof out }>(shards[cname].cid);
      out.push(...sub.groups);
    }
    return out;
  }

  /** Decrypt ONLY the 6 projected columns from Column DAG (or EAVT fallback). */
  async projectColumns(): Promise<ProjectedRow[]> {
    if (this.manifest.views.columnDag) {
      const colRoot = await this.getPlaintextCbor<Record<string, unknown>>(this.manifest.views.columnDag.root.cid);
      const groups = await this.collectColumnGroups(colRoot);
      const out: ProjectedRow[] = [];
      for (const g of groups) {
        const rg = await this.getPlaintextCbor<{ cols: Record<string, CidLink> }>(g.cid.cid);
        const eids = unpackI64Column(await this.getPlaintextBlock(rg.cols.eid.cid));
        const names = unpackUtf8Column(await this.getPlaintextBlock(rg.cols.name.cid));
        const sizes = unpackI64Column(await this.getPlaintextBlock(rg.cols.byte_size.cid));
        const ratios = unpackF64Column(await this.getPlaintextBlock(rg.cols.comment_ratio.cid));
        const pures = unpackBoolColumn(await this.getPlaintextBlock(rg.cols.is_pure_form.cid));
        const cids = unpackCidColumn(await this.getPlaintextBlock(rg.cols.source_cid.cid));
        for (let i = 0; i < eids.length; i++) {
          out.push({
            eid: eids[i],
            name: names[i],
            byteSize: sizes[i],
            commentRatio: ratios[i],
            isPureForm: pures[i],
            sourceCid: cids[i].cid,
          });
        }
      }
      out.sort((a, b) => (a.eid < b.eid ? -1 : a.eid > b.eid ? 1 : 0));
      return out;
    }

    const wanted = new Set([':kotoba/name', ':kotoba/byte-size', ':kotoba/comment-ratio', ':kotoba/is-pure-form', ':kotoba/source-cid']);
    const byEid = new Map<bigint, Record<string, unknown>>();
    for (const root of await this.indexRootsFor('EAVT', null)) {
      for (const [, val] of await this.scanTreeRange(root, '', '\uffff')) {
        const d = cborValToDatom(val as unknown[]);
        if (!wanted.has(d.a)) continue;
        let rec = byEid.get(d.e);
        if (!rec) { rec = {}; byEid.set(d.e, rec); }
        rec[d.a] = d.v;
      }
    }
    return [...byEid.keys()]
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((eid) => {
        const f = byEid.get(eid)!;
        return {
          eid,
          name: f[':kotoba/name'] as string,
          byteSize: f[':kotoba/byte-size'] as bigint,
          commentRatio: f[':kotoba/comment-ratio'] as ExactF64,
          isPureForm: f[':kotoba/is-pure-form'] as boolean,
          sourceCid: (f[':kotoba/source-cid'] as CidLink).cid,
        };
      });
  }

  /** Decrypt ONLY the touched CSR adjacency pages (or Prolly EAVT fallback) for 2-hop traversal. */
  async traverse2Hop(startEid: bigint, relKind = ':kotoba/requires'): Promise<bigint[]> {
    if (this.manifest.views.pagedCsr) {
      const relCode = REL_KIND_TO_CODE[relKind];
      if (relCode === undefined) return [];
      const csrRoot = await this.getPlaintextCbor<Record<string, unknown>>(this.manifest.views.pagedCsr.root.cid);
      const fwdPages: Array<{ min_eid: bigint; max_eid: bigint; cid: CidLink }> = [];
      if (csrRoot.root_mode === 'single-root') {
        fwdPages.push(...(csrRoot.fwd_pages as typeof fwdPages));
      } else {
        const shards = csrRoot.shards as Record<string, CidLink>;
        for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
          const sub = await this.getPlaintextCbor<{ fwd_pages: typeof fwdPages }>(shards[cname].cid);
          fwdPages.push(...sub.fwd_pages);
        }
      }
      const neighbors = async (eid: bigint): Promise<bigint[]> => {
        for (const p of fwdPages) {
          if (p.min_eid <= eid && eid <= p.max_eid) {
            const csr = unpackCsrPage(await this.getPlaintextBlock(p.cid.cid));
            const found = csr.outNeighbors(eid, relCode);
            if (found !== null) return found;
          }
        }
        return [];
      };
      const hop1 = await neighbors(startEid);
      const reached = new Set<bigint>(hop1);
      for (const mid of hop1) {
        for (const dst of await neighbors(mid)) {
          if (dst !== startEid) reached.add(dst);
        }
      }
      return [...reached].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    }

    const ak = escapeLexStr(relKind);
    const outEdges = async (eid: bigint): Promise<bigint[]> => {
      const ek = encodeEidKey(eid);
      const lo = `${ek}|${ak}|`;
      const hi = `${ek}|${ak}}`;
      const targets: bigint[] = [];
      for (const root of await this.indexRootsFor('EAVT', eid)) {
        for (const [, val] of await this.scanTreeRange(root, lo, hi)) {
          const d = cborValToDatom(val as unknown[]);
          targets.push(d.v as bigint);
        }
      }
      return targets;
    };
    const hop1 = await outEdges(startEid);
    const reached = new Set<bigint>(hop1);
    for (const mid of hop1) {
      for (const dst of await outEdges(mid)) {
        if (dst !== startEid) reached.add(dst);
      }
    }
    return [...reached].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  /** Helper exposing known relation codes for callers inspecting CSR pages. */
  static readonly REL_CODE_MAP = CODE_TO_REL_KIND;
}

export async function openPrivateSnapshotV2(
  source: Uint8Array | SyncRangeReader | AsyncRangeReader,
  keyBytes32: Uint8Array,
  options: { cacheDecryptedPages?: boolean } = {},
): Promise<PrivateSnapshotV2Reader> {
  return PrivateSnapshotV2Reader.open(source, keyBytes32, options);
}

export async function openPrivateSnapshotServerView(
  source: Uint8Array | SyncRangeReader | AsyncRangeReader,
): Promise<PrivateSnapshotServerView> {
  return PrivateSnapshotServerView.open(source);
}
