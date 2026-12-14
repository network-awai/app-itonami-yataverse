// Target-Neutral Kotobase <-> Yataverse Bridge Contract (`ADR-0050` §4 #1).
//
// Defines:
//   - `(b)` Lightweight TypeScript Canonical-Wire Reference (`ts-otehon`)
//   - `(a)` Target-Neutral Direct Kotobase Integration (Amu native `x86_64` / `aarch64`
//     C/native ABI or framed IPC / CARv2 byte-range boundary, and optional Wasm)
//
// Strict invariants:
//   1. Zero Wasm-only memory conventions (no linear-memory pointer assumptions).
//   2. Zero JS 53-bit `Number` truncation of `I64` (every I64 crosses as `bigint`
//      or DAG-CBOR 64-bit integer / Arrow int64 LE).
//   3. Zero Node-only host assumptions in pure wire codecs or framed RPC envelopes.
//   4. Identical canonical bytes, CIDv1, CARv2 `0x0401`, and golden test vectors
//      across every provider target.

import {
  CARV2_DATA_OFFSET,
  CARV2_INDEX_MULTIHASH_SORTED,
  MemoryRangeReader,
  type SyncRangeReader,
} from './carv2.mts';
import {
  CidLink,
  ExactF64,
  SnapshotV2Error,
  decodeCanonicalDagCbor,
  encodeCanonicalDagCbor,
  verifyBlock,
} from './codec.mts';
import {
  BlockStore,
  SNAPSHOT_V2_ADL_VERSION,
  SNAPSHOT_V2_SCHEMA,
  buildProllyTree,
  openSnapshotV2,
  orderedTreeDiff,
  writeSnapshotV2,
  type ByteSizeScanHit,
  type EdgeRecord,
  type EntityRecord,
  type ProjectedRow,
  type SnapshotV2Manifest,
  type WriteSnapshotV2Options,
} from './layouts.mts';

export const BRIDGE_WIRE_PROTOCOL_VERSION = 'yataverse.kotobase.bridge/v1';

export type BridgeExecutionTarget =
  | 'ts-otehon'
  | 'amu-native-x86_64'
  | 'amu-native-aarch64'
  | 'wasm-component';

export type BridgeTransportBinding =
  | 'in-process-ts'
  | 'c-abi-slice'
  | 'framed-ipc-dag-cbor'
  | 'carv2-range-boundary'
  | 'wasm-canonical-abi';

export interface BridgeProviderDescriptor {
  readonly protocolVersion: typeof BRIDGE_WIRE_PROTOCOL_VERSION;
  readonly providerId: string;
  readonly role: 'otehon-reference' | 'kotobase-direct-binding';
  readonly target: BridgeExecutionTarget;
  readonly transport: BridgeTransportBinding;
  readonly wasmRequired: false;
  readonly supportsExactI64: true;
  readonly supportsBitExactF64: true;
  readonly carv2IndexCodec: typeof CARV2_INDEX_MULTIHASH_SORTED;
  readonly carv2DataOffset: typeof CARV2_DATA_OFFSET;
}

export interface BridgeEncodeResult {
  readonly manifestCid: string;
  readonly manifest: SnapshotV2Manifest;
  readonly carv2Bytes: Uint8Array;
}

export interface BridgeSnapshotHandle {
  readonly manifestCid: string;
  readonly manifest: SnapshotV2Manifest;
  pointLookup(eid: bigint): { entity: EntityRecord; outEdges: Array<[string, bigint]> } | null;
  rangeScanByteSize(lo: bigint, hi: bigint, options?: { preferColumnZoneMap?: boolean }): ByteSizeScanHit[];
  projectColumns(): ProjectedRow[];
  traverse2Hop(startEid: bigint, relKind?: string, options?: { useHandles?: boolean }): bigint[];
  hydrateCsrHandles(): number;
  readStats(): { blocksRead: number; bytesRead: number; cidVerifications: number; rangeReadCalls: number; carBytesRead: number };
  resetReadStats(): void;
}

/**
 * Target-neutral Kotobase <-> Yataverse snapshot bridge interface.
 *
 * Every implementation — whether `(b)` TS `otehon` or `(a)` Amu native (`x86_64`/`aarch64`)
 * or optional Wasm — MUST satisfy this contract and pass `verifyBridgeConformance`.
 */
export interface KotobaseSnapshotBridge {
  readonly descriptor: BridgeProviderDescriptor;
  encodeSnapshot(options: WriteSnapshotV2Options): BridgeEncodeResult;
  openSnapshot(source: Uint8Array | SyncRangeReader): BridgeSnapshotHandle;
  verifyBlock(cid: string, payload: Uint8Array): void;
  buildProllyRoot(entries: readonly [string, unknown][], targetChunk?: number): { rootCid: string | null; blocks: Map<string, Uint8Array> };
  diffProllyRoots(
    blocks: ReadonlyMap<string, Uint8Array>,
    rootA: string | null,
    rootB: string | null,
  ): { deltaBlocks: number; deltaBytes: number; deltaCids: string[] };
}

// ── Target-Neutral Length-Prefixed DAG-CBOR Framed Wire Envelope ─────────────
// Usable identically across Amu native C/FFI buffer slices, Unix/stdio IPC, and Wasm byte boundaries.

export type BridgeWireRequest =
  | { readonly op: 'describe'; readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION; readonly requestId: bigint }
  | { readonly op: 'verify_block'; readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION; readonly requestId: bigint; readonly cid: string; readonly payload: Uint8Array }
  | { readonly op: 'point_lookup'; readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION; readonly requestId: bigint; readonly manifestCid: string; readonly eid: bigint }
  | { readonly op: 'range_scan_i64'; readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION; readonly requestId: bigint; readonly manifestCid: string; readonly attribute: string; readonly lo: bigint; readonly hi: bigint }
  | { readonly op: 'traverse_2hop'; readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION; readonly requestId: bigint; readonly manifestCid: string; readonly startEid: bigint; readonly relKind: string };

export type BridgeWireResponse =
  | { readonly ok: true; readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION; readonly requestId: bigint; readonly result: unknown }
  | { readonly ok: false; readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION; readonly requestId: bigint; readonly code: string; readonly message: string };

/** Encode a request or response into a 4-byte uint32 LE length-prefixed canonical DAG-CBOR frame. */
export function encodeBridgeWireFrame(message: BridgeWireRequest | BridgeWireResponse): Uint8Array {
  const payload = encodeCanonicalDagCbor(message);
  const frame = new Uint8Array(4 + payload.length);
  new DataView(frame.buffer).setUint32(0, payload.length, true);
  frame.set(payload, 4);
  return frame;
}

/** Decode a 4-byte uint32 LE length-prefixed canonical DAG-CBOR frame (fail-closed on truncation/trailing bytes). */
export function decodeBridgeWireFrame<T extends BridgeWireRequest | BridgeWireResponse>(frame: Uint8Array): T {
  if (frame.length < 4) {
    throw new SnapshotV2Error(':bridge/truncated-frame', `frame too short (${frame.length} bytes)`);
  }
  const expectedLen = new DataView(frame.buffer, frame.byteOffset, 4).getUint32(0, true);
  if (expectedLen === 0 || 4 + expectedLen !== frame.length) {
    throw new SnapshotV2Error(
      ':bridge/frame-length-mismatch',
      `frame header declares ${expectedLen} bytes, buffer has ${frame.length - 4} bytes`,
    );
  }
  return decodeCanonicalDagCbor<T>(frame.subarray(4));
}

// ── `(b)` Reference Implementation: Lightweight TypeScript `otehon` Bridge ───

export function createTsOtehonBridge(): KotobaseSnapshotBridge {
  const descriptor: BridgeProviderDescriptor = Object.freeze({
    protocolVersion: BRIDGE_WIRE_PROTOCOL_VERSION,
    providerId: 'yataverse-ts-otehon-v2',
    role: 'otehon-reference',
    target: 'ts-otehon',
    transport: 'in-process-ts',
    wasmRequired: false,
    supportsExactI64: true,
    supportsBitExactF64: true,
    carv2IndexCodec: CARV2_INDEX_MULTIHASH_SORTED,
    carv2DataOffset: CARV2_DATA_OFFSET,
  });

  return {
    descriptor,

    encodeSnapshot(options: WriteSnapshotV2Options): BridgeEncodeResult {
      const written = writeSnapshotV2(options);
      return {
        manifestCid: written.manifestCid,
        manifest: written.manifest,
        carv2Bytes: written.carv2.archiveBytes,
      };
    },

    openSnapshot(source: Uint8Array | SyncRangeReader): BridgeSnapshotHandle {
      const reader = openSnapshotV2(source);
      return {
        manifestCid: reader.manifestCid,
        manifest: reader.manifest,
        pointLookup: (eid) => reader.pointLookup(eid, { verify: true }),
        rangeScanByteSize: (lo, hi, opts) =>
          reader.rangeScanByteSize(lo, hi, { verify: true, preferColumnZoneMap: opts?.preferColumnZoneMap }),
        projectColumns: () => reader.projectColumns({ verify: true }),
        traverse2Hop: (startEid, relKind, opts) =>
          reader.traverse2Hop(startEid, relKind, { verify: true, useHandles: opts?.useHandles }),
        hydrateCsrHandles: () => (reader.pagedCsr ? reader.pagedCsr.hydrateHandles({ verify: true }) : 0),
        readStats: () => reader.readStats(),
        resetReadStats: () => reader.resetReadStats(),
      };
    },

    verifyBlock(cid: string, payload: Uint8Array): void {
      verifyBlock(cid, payload);
    },

    buildProllyRoot(entries: readonly [string, unknown][], targetChunk = 128) {
      const store = new BlockStore();
      const rootCid = buildProllyTree(store, entries, { targetChunk });
      return { rootCid, blocks: store.blocks };
    },

    diffProllyRoots(blocks: ReadonlyMap<string, Uint8Array>, rootA: string | null, rootB: string | null) {
      const store = new BlockStore();
      for (const [cid, raw] of blocks.entries()) store.blocks.set(cid, raw);
      return orderedTreeDiff(store, rootA, rootB, { verify: true });
    },
  };
}

// ── Cross-Target Conformance Verifier (shared by (b) TS and future (a) Amu/Wasm) ─

export interface BridgeGoldenVector {
  readonly name: string;
  readonly prolly400Target32RootCid: string;
  readonly exactI64Pos: bigint;
  readonly exactI64Neg: bigint;
  readonly exactF64Hex: string;
  readonly negZeroF64Hex: string;
}

/** Canonical KOTOBA-984 golden constants from `equivalence-proof.json` (PR #947). */
export const KOTOBA_984_GOLDEN_VECTOR: BridgeGoldenVector = Object.freeze({
  name: 'kotoba-984-equivalence-proof-v1',
  prolly400Target32RootCid: 'bafyreict4d64gmmt6j33twjd5edmjckp65kxzrbd26tiyqwjhjqhuo3pom',
  exactI64Pos: 9007199255975559n,
  exactI64Neg: -9007199262395313n,
  exactF64Hex: '3fc2492492492492',
  negZeroF64Hex: '8000000000000000',
});

export interface BridgeConformanceReport {
  readonly passed: boolean;
  readonly providerId: string;
  readonly target: BridgeExecutionTarget;
  readonly checks: Array<{ name: string; status: 'PASS' | 'FAIL'; detail?: string }>;
}

/** Verify any target-neutral `KotobaseSnapshotBridge` against canonical KOTOBA-984 golden vectors. */
export function verifyBridgeConformance(
  bridge: KotobaseSnapshotBridge,
  golden: BridgeGoldenVector = KOTOBA_984_GOLDEN_VECTOR,
): BridgeConformanceReport {
  const checks: Array<{ name: string; status: 'PASS' | 'FAIL'; detail?: string }> = [];

  // 1. Descriptor invariants (target-neutral, never Wasm-required)
  const desc = bridge.descriptor;
  if (
    desc.protocolVersion !== BRIDGE_WIRE_PROTOCOL_VERSION ||
    desc.wasmRequired !== false ||
    !desc.supportsExactI64 ||
    !desc.supportsBitExactF64 ||
    desc.carv2IndexCodec !== CARV2_INDEX_MULTIHASH_SORTED ||
    desc.carv2DataOffset !== CARV2_DATA_OFFSET
  ) {
    checks.push({ name: 'descriptor_target_neutral_invariants', status: 'FAIL', detail: 'invalid descriptor flags' });
  } else {
    checks.push({ name: 'descriptor_target_neutral_invariants', status: 'PASS' });
  }

  // 2. Prolly Tree history-independent golden root CID (`k00000..k00399`, target_chunk=32)
  const items400: Array<[string, bigint]> = [];
  for (let i = 0; i < 400; i++) {
    items400.push([`k${String(i).padStart(5, '0')}`, BigInt(i)]);
  }
  const built400 = bridge.buildProllyRoot(items400, 32);
  if (built400.rootCid === golden.prolly400Target32RootCid) {
    checks.push({ name: 'prolly_golden_root_cid_match', status: 'PASS', detail: built400.rootCid });
  } else {
    checks.push({
      name: 'prolly_golden_root_cid_match',
      status: 'FAIL',
      detail: `expected ${golden.prolly400Target32RootCid}, got ${String(built400.rootCid)}`,
    });
  }

  // 3. Exact I64 (> 2^53 & < -2^53) + bit-exact F64 (-0.0 & 1/7) round-trip through CARv2 snapshot/v2
  const schemaCid = new CidLink(
    'bafyreidurzpnqfjdxzxnzeipdebipkmkushheiu7t5mm24sba6xu6b7cwy',
    ':cid/ontology',
  );
  const srcCid1 = new CidLink(
    'bafyreicl6ujc6ncfktctxxroxognfn7d2fqavvrryoc2lv6m4i6hpbkfti',
    ':cid/source-form',
  );
  const srcCid2 = new CidLink(
    'bafyreib4oafkwcwsvzyxjysuwmsb2zigmiece4pihcwzoekssg4fk34cha',
    ':cid/source-form',
  );
  const entities: EntityRecord[] = [
    {
      eid: 1n,
      entityClass: ':kotoba/CompatModule',
      name: 'mod.alpha',
      domain: 'alpha',
      relPath: 'lang/compat/alpha.kotoba',
      byteSize: golden.exactI64Pos,
      lineCount: 100n,
      symbolCount: 12n,
      exportCount: 3n,
      commentRatio: ExactF64.fromHex(golden.exactF64Hex),
      isPureForm: true,
      hasExports: true,
      sourceCid: srcCid1,
      txEpoch: 1n,
    },
    {
      eid: 2n,
      entityClass: ':kotoba/CompatModule',
      name: 'mod.beta',
      domain: 'beta',
      relPath: 'lang/compat/beta.kotoba',
      byteSize: golden.exactI64Neg,
      lineCount: 50n,
      symbolCount: 5n,
      exportCount: 1n,
      commentRatio: ExactF64.fromHex(golden.negZeroF64Hex),
      isPureForm: false,
      hasExports: true,
      sourceCid: srcCid2,
      txEpoch: 1n,
    },
  ];
  const edges: EdgeRecord[] = [{ srcEid: 1n, relKind: ':kotoba/requires', dstEid: 2n }];

  const encoded = bridge.encodeSnapshot({
    oacSchemaCid: schemaCid,
    entities,
    edges,
    profile: { includeColumnDag: true, includePagedCsr: true },
  });
  const memReader = new MemoryRangeReader(encoded.carv2Bytes);
  const opened = bridge.openSnapshot(memReader);

  const got1 = opened.pointLookup(1n);
  const got2 = opened.pointLookup(2n);
  const okTypes =
    opened.manifest.schema === SNAPSHOT_V2_SCHEMA &&
    opened.manifest.adlVersion === SNAPSHOT_V2_ADL_VERSION &&
    got1 !== null &&
    got2 !== null &&
    got1.entity.byteSize === golden.exactI64Pos &&
    got1.entity.commentRatio.toHex() === golden.exactF64Hex &&
    got2.entity.byteSize === golden.exactI64Neg &&
    got2.entity.commentRatio.toHex() === golden.negZeroF64Hex;

  checks.push({
    name: 'exact_i64_and_f64_snapshot_v2_roundtrip',
    status: okTypes ? 'PASS' : 'FAIL',
  });

  // 4. Negative I64 sorts before 0 in half-open [lo, hi) AVET scan
  const negHits = opened.rangeScanByteSize(golden.exactI64Neg, 0n);
  const okRange = negHits.length === 1 && negHits[0].eid === 2n && negHits[0].byteSize === golden.exactI64Neg;
  checks.push({ name: 'half_open_negative_i64_range_scan', status: okRange ? 'PASS' : 'FAIL' });

  // 5. Fail-closed 1-bit corruption rejection
  const samplePayload = new TextEncoder().encode('kotoba-984-bridge-integrity');
  const sampleCid = encoded.manifestCid;
  let caughtMismatch = false;
  try {
    bridge.verifyBlock(sampleCid, samplePayload);
  } catch (err) {
    if (err instanceof SnapshotV2Error && err.code === ':block/cid-mismatch') {
      caughtMismatch = true;
    }
  }
  checks.push({ name: 'fail_closed_cid_mismatch_verification', status: caughtMismatch ? 'PASS' : 'FAIL' });

  return {
    passed: checks.every((c) => c.status === 'PASS'),
    providerId: desc.providerId,
    target: desc.target,
    checks,
  };
}
