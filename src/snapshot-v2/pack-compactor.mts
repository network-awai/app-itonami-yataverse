// Runtime-neutral Snapshot v2 CARv2 `0x0401` Pack Compactor (`AWAI-4435`).
//
// Strictly ZERO `node:*` imports — 100% compatible with Node 22/24, browsers,
// and Cloudflare `workerd`.
//
// Merges and compacts multiple `snapshot/v2` CARv2 packs, commit delta packs,
// or verified block sets into ONE deduplicated, write-locality-ordered CARv2
// `0x0401` pack:
// - Verifies EVERY input block's CIDv1 encoding and multihash digest fail-closed.
// - Deduplicates identical blocks across packs while preserving deterministic
//   write-locality order (latest pack roots & blocks first for single-probe Range reads).
// - Supports optional per-page Zstd compression (`1/16` savings threshold) with
//   bottom-up topological DAG-CBOR `CidLink` rewriting so compressed packs remain
//   100% IPLD-valid and readable by `openSnapshotV2` / `AsyncCarV2Reader`.
// - Supports opt-in BLAKE3 (`allowBlake3: true`) multi-hash CARv2 `0x0401` indexes
//   while failing closed on BLAKE3 when `allowBlake3` is not enabled.
// - Enforces CRIME/BREACH guardrail: refuses compressing encrypted packs unless
//   `compression.allowWithEncryption: true`.
// - Verifies EVERY output block CIDv1 fail-closed and emits a deterministic
//   `PackCompactionReceipt`.

import {
  CarV2Reader,
  packCarV2,
  type CarV2BlockInput,
  type PackedCarV2,
} from './carv2.mts';
import {
  CODEC_DAG_CBOR,
  CidLink,
  MH_SHA2_256,
  SnapshotV2Error,
  cidToBytes,
  decodeCanonicalDagCbor,
  encodeDagCborBlock,
  encodeRawBlock,
  parseCidBytes,
  verifyBlock,
  type MultihashOptions,
} from './codec.mts';
import { SNAPSHOT_V2_SCHEMA } from './layouts.mts';
import {
  COMPRESSED_PAGE_ENVELOPE_SCHEMA,
  COMPRESSION_SAVINGS_DENOMINATOR,
  COMPRESSION_SAVINGS_NUMERATOR,
  isCompressedPageEnvelopeCandidate,
  maybeCompressPageBlock,
  type PageCompressionOptions,
} from './page-compression.mts';

export type CompactablePackInput =
  | Uint8Array
  | {
      readonly packCid?: string;
      readonly bytes: Uint8Array;
    }
  | {
      readonly packCid?: string;
      readonly roots: readonly string[];
      readonly blocks: readonly CarV2BlockInput[];
    };

export interface CompactSnapshotPacksOptions extends MultihashOptions {
  /** Explicit root CIDs for the compacted CARv2 (defaults to latest pack's roots). */
  readonly roots?: readonly string[];
  /**
   * Root selection policy when `options.roots` is omitted:
   * - `'latest'` (default): use the last input pack's roots (ideal for base + commit deltas).
   * - `'all'`: deduplicated union of all input pack roots with latest pack roots first.
   */
  readonly rootPolicy?: 'latest' | 'all';
  /** Optional per-page Zstd compression (strict 1/16 savings threshold + bottom-up link rewrite). */
  readonly compression?: PageCompressionOptions;
}

export interface PackCompactionReceipt {
  readonly inputPackCids: readonly string[];
  readonly inputTotalBytes: number;
  readonly outputPackCid: string;
  readonly outputTotalBytes: number;
  readonly uniqueBlocks: number;
  readonly deduplicatedBlocks: number;
  readonly compressedBlocks: number;
  readonly compressionSavedBytes: number;
  readonly savingsRatio: number;
  readonly outputRoots: readonly string[];
}

export interface CompactedSnapshotPack {
  readonly archiveBytes: Uint8Array;
  readonly carv2: PackedCarV2;
  readonly receipt: PackCompactionReceipt;
  /** Mapping from original block CID to rewritten/compressed block CID when compression is applied. */
  readonly cidRemap: ReadonlyMap<string, string>;
}

interface ParsedInputPack {
  readonly packCid: string;
  readonly inputBytesLength: number;
  readonly roots: readonly string[];
  readonly blocks: readonly CarV2BlockInput[];
}

function isBlockSetInput(
  input: CompactablePackInput,
): input is { readonly packCid?: string; readonly roots: readonly string[]; readonly blocks: readonly CarV2BlockInput[] } {
  return !(input instanceof Uint8Array) && 'blocks' in input && Array.isArray(input.blocks);
}

function collectDagCborLinks(val: unknown, out: string[]): void {
  if (val instanceof CidLink) {
    out.push(val.cid);
    return;
  }
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      collectDagCborLinks(val[i], out);
    }
    return;
  }
  if (val && typeof val === 'object' && !(val instanceof Uint8Array)) {
    for (const v of Object.values(val as Record<string, unknown>)) {
      collectDagCborLinks(v, out);
    }
  }
}

function rewriteDagCborLinks(
  val: unknown,
  remap: ReadonlyMap<string, string>,
): { value: unknown; changed: boolean } {
  if (val instanceof CidLink) {
    const next = remap.get(val.cid);
    if (next && next !== val.cid) {
      return { value: new CidLink(next, val.role), changed: true };
    }
    return { value: val, changed: false };
  }
  if (Array.isArray(val)) {
    let changed = false;
    const nextArr = new Array<unknown>(val.length);
    for (let i = 0; i < val.length; i++) {
      const r = rewriteDagCborLinks(val[i], remap);
      nextArr[i] = r.value;
      if (r.changed) changed = true;
    }
    return changed ? { value: nextArr, changed: true } : { value: val, changed: false };
  }
  if (val && typeof val === 'object' && !(val instanceof Uint8Array)) {
    const proto = Object.getPrototypeOf(val);
    if (proto !== Object.prototype && proto !== null) {
      return { value: val, changed: false };
    }
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      const r = rewriteDagCborLinks(v, remap);
      out[k] = r.value;
      if (r.changed) changed = true;
    }
    return changed ? { value: out, changed: true } : { value: val, changed: false };
  }
  return { value: val, changed: false };
}

function parseCidCodecAndMh(cid: string): { codec: number; mhCode: number } {
  const raw = cidToBytes(cid);
  const parsed = parseCidBytes(raw, 0);
  if (parsed.nextOffset !== raw.length) {
    throw new SnapshotV2Error(':cid/trailing-bytes', `trailing bytes in CID ${cid}`);
  }
  return { codec: parsed.codec, mhCode: parsed.mhCode };
}

function isEncryptedManifestObject(val: unknown): boolean {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const rec = val as Record<string, unknown>;
  if (rec.schema !== SNAPSHOT_V2_SCHEMA) return false;
  const enc = rec.encryption as Record<string, unknown> | undefined;
  return Boolean(enc && typeof enc === 'object' && enc.mode !== undefined && enc.mode !== 'none');
}

function parseInputPack(
  input: CompactablePackInput,
  mhOpts: MultihashOptions | undefined,
): ParsedInputPack {
  if (input instanceof Uint8Array || ('bytes' in input && input.bytes instanceof Uint8Array)) {
    const bytes = input instanceof Uint8Array ? input : input.bytes;
    const expectedCid = input instanceof Uint8Array ? undefined : input.packCid;
    const computedPackCid = encodeRawBlock(bytes, MH_SHA2_256).cid;
    if (expectedCid !== undefined && expectedCid !== computedPackCid) {
      throw new SnapshotV2Error(
        ':compactor/input-pack-cid-mismatch',
        `declared input packCid ${expectedCid} != computed ${computedPackCid}`,
      );
    }
    const reader = new CarV2Reader(bytes, mhOpts ?? {});
    const payloadStart = reader.dataOffset + reader.headerFrameLength;
    const payloadLen = reader.dataSize - reader.headerFrameLength;
    if (payloadLen <= 0) {
      throw new SnapshotV2Error(':compactor/empty-pack', `input pack ${computedPackCid} contains no blocks`);
    }
    // Fail-closed CIDv1 + multihash digest verification of EVERY input block
    const blockMap = reader.readContiguousRange(payloadStart, payloadLen, { verify: true });
    const blocks: CarV2BlockInput[] = [];
    for (const [cid, blockBytes] of blockMap.entries()) {
      blocks.push({ cid, bytes: blockBytes });
    }
    return {
      packCid: computedPackCid,
      inputBytesLength: bytes.length,
      roots: reader.roots,
      blocks,
    };
  }

  if (isBlockSetInput(input)) {
    if (input.roots.length === 0) {
      throw new SnapshotV2Error(':car/no-roots', 'block-set input requires at least one root CID');
    }
    if (input.blocks.length === 0) {
      throw new SnapshotV2Error(':compactor/empty-pack', 'block-set input contains no blocks');
    }
    let rawBytesSum = 0;
    for (const b of input.blocks) {
      verifyBlock(b.cid, b.bytes, mhOpts);
      rawBytesSum += b.bytes.length;
    }
    const packed = packCarV2(input.roots, input.blocks, {
      includeIndex: true,
      verifyInputBlocks: false,
      allowBlake3: mhOpts?.allowBlake3,
      allowedMultihashes: mhOpts?.allowedMultihashes,
    });
    const computedPackCid = encodeRawBlock(packed.archiveBytes, MH_SHA2_256).cid;
    if (input.packCid !== undefined && input.packCid !== computedPackCid) {
      throw new SnapshotV2Error(
        ':compactor/input-pack-cid-mismatch',
        `declared input packCid ${input.packCid} != computed ${computedPackCid}`,
      );
    }
    return {
      packCid: computedPackCid,
      inputBytesLength: packed.archiveBytes.length || rawBytesSum,
      roots: [...input.roots],
      blocks: input.blocks.map((b) => ({ cid: b.cid, bytes: b.bytes })),
    };
  }

  throw new SnapshotV2Error(':compactor/invalid-input', 'unsupported pack input shape');
}

/**
 * Merge and compact multiple `snapshot/v2` CARv2 packs or verified block sets into
 * a single deduplicated, write-locality-ordered CARv2 `0x0401` pack.
 */
export function compactSnapshotPacks(
  packs: readonly CompactablePackInput[],
  options: CompactSnapshotPacksOptions = {},
): CompactedSnapshotPack {
  if (!Array.isArray(packs) || packs.length === 0) {
    throw new SnapshotV2Error(':compactor/empty-input', 'compactSnapshotPacks requires at least one pack');
  }
  if (options.compression !== undefined && typeof options.compression.compress !== 'function') {
    throw new SnapshotV2Error(
      ':snapshot-v2/missing-compressor',
      'CompactSnapshotPacksOptions.compression.compress is required when compression is enabled',
    );
  }

  const mhOpts: MultihashOptions | undefined =
    options.allowBlake3 !== undefined || options.allowedMultihashes !== undefined
      ? { allowBlake3: options.allowBlake3, allowedMultihashes: options.allowedMultihashes }
      : options.compression?.multihash;

  const parsedPacks = packs.map((p) => parseInputPack(p, mhOpts));
  const inputPackCids = parsedPacks.map((p) => p.packCid);
  const inputTotalBytes = parsedPacks.reduce((acc, p) => acc + p.inputBytesLength, 0);

  // Determine initial roots before optional compression/remapping.
  const rootPolicy = options.rootPolicy ?? 'latest';
  let initialRoots: string[];
  if (options.roots && options.roots.length > 0) {
    initialRoots = [...new Set(options.roots)];
  } else if (rootPolicy === 'all') {
    const seen = new Set<string>();
    initialRoots = [];
    for (let i = parsedPacks.length - 1; i >= 0; i--) {
      for (const r of parsedPacks[i].roots) {
        if (!seen.has(r)) {
          seen.add(r);
          initialRoots.push(r);
        }
      }
    }
  } else {
    initialRoots = [...new Set(parsedPacks[parsedPacks.length - 1].roots)];
  }

  // Deduplicate blocks while tracking exact duplicate count.
  // Write-locality order: latest pack first (starting with its roots) so the initial
  // `0..prefetch-1` HTTP Range probe hits the active manifest & root blocks immediately,
  // followed by remaining unique blocks from earlier packs in reverse chronological order.
  const uniqueByCid = new Map<string, Uint8Array>();
  const localityOrder: string[] = [];
  let totalBlocksSeen = 0;

  // First pass: index all unique blocks across all packs (counting duplicates).
  for (const p of parsedPacks) {
    for (const b of p.blocks) {
      totalBlocksSeen += 1;
      if (!uniqueByCid.has(b.cid)) {
        uniqueByCid.set(b.cid, b.bytes);
      }
    }
  }
  const deduplicatedBlocks = totalBlocksSeen - uniqueByCid.size;

  // Validate that every declared root exists in the merged block store.
  for (const r of initialRoots) {
    if (!uniqueByCid.has(r)) {
      throw new SnapshotV2Error(':compactor/missing-root', `root block ${r} missing from input packs`);
    }
  }

  // Build deterministic write-locality order: roots first, then newest pack -> oldest pack.
  const orderedSeen = new Set<string>();
  const pushOrdered = (cid: string) => {
    if (!orderedSeen.has(cid) && uniqueByCid.has(cid)) {
      orderedSeen.add(cid);
      localityOrder.push(cid);
    }
  };
  for (const r of initialRoots) pushOrdered(r);
  for (let i = parsedPacks.length - 1; i >= 0; i--) {
    for (const b of parsedPacks[i].blocks) {
      pushOrdered(b.cid);
    }
  }

  const rootSet = new Set<string>(initialRoots);
  const cidRemap = new Map<string, string>();
  let compressedBlocks = 0;
  let compressionSavedBytes = 0;

  let finalRoots: string[];
  let finalBlocks: CarV2BlockInput[];

  if (!options.compression) {
    finalRoots = initialRoots;
    finalBlocks = localityOrder.map((cid) => ({ cid, bytes: uniqueByCid.get(cid)! }));
  } else {
    // Parse DAG-CBOR structures once, enforce CRIME/BREACH guardrail, and topologically
    // process blocks bottom-up (leaves first -> parents -> roots) so compressed pages
    // rewrite parent CidLinks cleanly without breaking IPLD reachability.
    const decodedCbor = new Map<string, unknown>();
    const childLinks = new Map<string, string[]>();
    const cidMeta = new Map<string, { codec: number; mhCode: number }>();

    for (const cid of localityOrder) {
      const bytes = uniqueByCid.get(cid)!;
      const meta = parseCidCodecAndMh(cid);
      cidMeta.set(cid, meta);
      if (meta.codec === CODEC_DAG_CBOR) {
        const val = decodeCanonicalDagCbor<unknown>(bytes);
        if (isEncryptedManifestObject(val) && !options.compression.allowWithEncryption) {
          throw new SnapshotV2Error(
            ':snapshot-v2/compression-with-encryption-forbidden',
            'per-page compression is disabled by default for encrypted snapshots (CRIME/BREACH); set allowWithEncryption: true to opt in explicitly',
          );
        }
        decodedCbor.set(cid, val);
        const links: string[] = [];
        collectDagCborLinks(val, links);
        childLinks.set(cid, links);
      } else {
        childLinks.set(cid, []);
      }
    }

    // Bottom-up post-order DFS across all blocks in deterministic order.
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const postOrder: string[] = [];

    const visit = (cid: string): void => {
      if (visited.has(cid)) return;
      if (visiting.has(cid)) {
        throw new SnapshotV2Error(':compactor/cycle-detected', `DAG cycle detected at block ${cid}`);
      }
      visiting.add(cid);
      for (const child of childLinks.get(cid) ?? []) {
        if (uniqueByCid.has(child)) {
          visit(child);
        }
      }
      visiting.delete(cid);
      visited.add(cid);
      postOrder.push(cid);
    };

    for (const cid of localityOrder) {
      visit(cid);
    }

    const transformedBlocks = new Map<string, { cid: string; bytes: Uint8Array }>();
    let rawBytesSubmitted = 0;
    let storedPageBytes = 0;

    for (const origCid of postOrder) {
      const origBytes = uniqueByCid.get(origCid)!;
      const meta = cidMeta.get(origCid)!;
      const isRoot = rootSet.has(origCid);

      let currentCid = origCid;
      let currentBytes = origBytes;

      if (meta.codec === CODEC_DAG_CBOR) {
        const origVal = decodedCbor.get(origCid)!;
        const alreadyCompressed =
          isCompressedPageEnvelopeCandidate(origCid, origBytes) &&
          Boolean(origVal && typeof origVal === 'object' && (origVal as Record<string, unknown>).schema === COMPRESSED_PAGE_ENVELOPE_SCHEMA);

        if (!alreadyCompressed) {
          const rewritten = rewriteDagCborLinks(origVal, cidRemap);
          if (rewritten.changed) {
            const targetVal = rewritten.value;
            // If this is a snapshot/v2 manifest root and blocks were compressed, update compression stats
            // while keeping manifest uncompressed.
            if (
              isRoot &&
              targetVal &&
              typeof targetVal === 'object' &&
              !Array.isArray(targetVal) &&
              (targetVal as Record<string, unknown>).schema === SNAPSHOT_V2_SCHEMA &&
              compressedBlocks > 0
            ) {
              (targetVal as Record<string, unknown>).compression = {
                mode: 'per-page-zstd',
                envelopeSchema: COMPRESSED_PAGE_ENVELOPE_SCHEMA,
                alg: 'zstd',
                savingsThresholdNumerator: BigInt(COMPRESSION_SAVINGS_NUMERATOR),
                savingsThresholdDenominator: BigInt(COMPRESSION_SAVINGS_DENOMINATOR),
                compressedBlockCount: BigInt(compressedBlocks),
                rawBytesBeforeCompression: BigInt(rawBytesSubmitted),
                storedBytesAfterCompression: BigInt(storedPageBytes),
              };
            }
            const enc = encodeDagCborBlock(targetVal, meta.mhCode);
            currentCid = enc.cid;
            currentBytes = enc.raw;
          }
          if (!isRoot) {
            const compOpts: PageCompressionOptions = {
              ...options.compression,
              mhCode: options.compression.mhCode ?? meta.mhCode,
            };
            const res = maybeCompressPageBlock(currentBytes, currentCid, compOpts);
            rawBytesSubmitted += res.rawBytesLength;
            storedPageBytes += res.storedBytesLength;
            if (res.compressed) {
              compressedBlocks += 1;
              compressionSavedBytes += res.rawBytesLength - res.storedBytesLength;
              currentCid = res.cid;
              currentBytes = res.bytes;
            }
          }
        }
      } else if (!isRoot) {
        const compOpts: PageCompressionOptions = {
          ...options.compression,
          mhCode: options.compression.mhCode ?? meta.mhCode,
        };
        const res = maybeCompressPageBlock(currentBytes, currentCid, compOpts);
        rawBytesSubmitted += res.rawBytesLength;
        storedPageBytes += res.storedBytesLength;
        if (res.compressed) {
          compressedBlocks += 1;
          compressionSavedBytes += res.rawBytesLength - res.storedBytesLength;
          currentCid = res.cid;
          currentBytes = res.bytes;
        }
      }

      if (currentCid !== origCid) {
        cidRemap.set(origCid, currentCid);
      }
      transformedBlocks.set(origCid, { cid: currentCid, bytes: currentBytes });
    }

    finalRoots = initialRoots.map((r) => cidRemap.get(r) ?? r);
    const outSeen = new Set<string>();
    finalBlocks = [];
    for (const origCid of localityOrder) {
      const t = transformedBlocks.get(origCid)!;
      if (!outSeen.has(t.cid)) {
        outSeen.add(t.cid);
        finalBlocks.push(t);
      }
    }
  }

  // Fail-closed verification of EVERY output block CIDv1 & multihash digest before packing.
  for (const b of finalBlocks) {
    verifyBlock(b.cid, b.bytes, mhOpts);
  }

  const carv2 = packCarV2(finalRoots, finalBlocks, {
    includeIndex: true,
    verifyInputBlocks: false, // already verified above
    allowBlake3: mhOpts?.allowBlake3,
    allowedMultihashes: mhOpts?.allowedMultihashes,
  });

  const outputTotalBytes = carv2.archiveBytes.length;
  const outputPackCid = encodeRawBlock(carv2.archiveBytes, MH_SHA2_256).cid;
  const savingsRatio = inputTotalBytes > 0 ? 1 - outputTotalBytes / inputTotalBytes : 0;

  return {
    archiveBytes: carv2.archiveBytes,
    carv2,
    cidRemap,
    receipt: {
      inputPackCids,
      inputTotalBytes,
      outputPackCid,
      outputTotalBytes,
      uniqueBlocks: finalBlocks.length,
      deduplicatedBlocks,
      compressedBlocks,
      compressionSavedBytes,
      savingsRatio,
      outputRoots: finalRoots,
    },
  };
}
