// Target-Neutral `(a)` Framed-IPC & Binary-Slice Kotobase Bridge Client + Server
// (`ADR-0050` §4 #1, `yataverse.kotobase.bridge/v1`).
//
// Zero `node:*` imports — exchanges length-prefixed canonical DAG-CBOR byte slices
// (`uint32 LE len || canonical_dag_cbor(envelope)`) over any pluggable transport:
//   (requestFrame: Uint8Array) => Uint8Array
// Works identically over Amu native C/FFI buffer slices (`c-abi-slice`), Wasm byte
// exports (`wasm-canonical-abi`), or stdio/Unix-socket IPC (`framed-ipc-dag-cbor`).

import {
  BRIDGE_WIRE_PROTOCOL_VERSION,
  decodeBridgeWireFrame,
  encodeBridgeWireFrame,
  type BridgeEncodeResult,
  type BridgeProviderDescriptor,
  type BridgeSnapshotHandle,
  type BridgeWireRequest,
  type BridgeWireResponse,
  type KotobaseSnapshotBridge,
} from './bridge-contract.mts';
import {
  CARV2_DATA_OFFSET,
  CARV2_INDEX_MULTIHASH_SORTED,
  type SyncRangeReader,
} from './carv2.mts';
import {
  CidLink,
  ExactF64,
  SnapshotV2Error,
  decodeCanonicalDagCbor,
  encodeCanonicalDagCbor,
} from './codec.mts';
import type {
  ByteSizeScanHit,
  EdgeRecord,
  EntityRecord,
  ProjectedRow,
  SnapshotV2Manifest,
  WriteSnapshotV2Options,
} from './layouts.mts';

export type FramedWireTransport = (requestFrame: Uint8Array) => Uint8Array;

// Extended framed wire request envelope (superset of `BridgeWireRequest`, backward-compatible).
export type ExtendedBridgeWireRequest =
  | BridgeWireRequest
  | {
      readonly op: 'encode_snapshot';
      readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION;
      readonly requestId: bigint;
      readonly options: Record<string, unknown>;
    }
  | {
      readonly op: 'open_snapshot';
      readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION;
      readonly requestId: bigint;
      readonly carv2Bytes: Uint8Array;
    }
  | {
      readonly op: 'project_columns';
      readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION;
      readonly requestId: bigint;
      readonly handleId: string;
      readonly carv2Bytes?: Uint8Array;
    }
  | {
      readonly op: 'hydrate_csr_handles';
      readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION;
      readonly requestId: bigint;
      readonly handleId: string;
      readonly carv2Bytes?: Uint8Array;
    }
  | {
      readonly op: 'read_stats';
      readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION;
      readonly requestId: bigint;
      readonly handleId: string;
    }
  | {
      readonly op: 'reset_read_stats';
      readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION;
      readonly requestId: bigint;
      readonly handleId: string;
    }
  | {
      readonly op: 'build_prolly_root';
      readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION;
      readonly requestId: bigint;
      readonly entries: readonly [string, unknown][];
      readonly targetChunk: bigint;
    }
  | {
      readonly op: 'diff_prolly_roots';
      readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION;
      readonly requestId: bigint;
      readonly blocks: readonly [string, Uint8Array][];
      readonly rootA: string | null;
      readonly rootB: string | null;
    }
  | {
      readonly op: 'close_snapshot';
      readonly protocol: typeof BRIDGE_WIRE_PROTOCOL_VERSION;
      readonly requestId: bigint;
      readonly handleId: string;
    };

// ── Wire Serialization Helpers (Exact I64 / Bit-Exact F64 / Typed CidLink) ───

function encodeEntityForWire(ent: EntityRecord): Record<string, unknown> {
  return {
    eid: ent.eid,
    entityClass: ent.entityClass,
    name: ent.name,
    domain: ent.domain,
    relPath: ent.relPath,
    byteSize: ent.byteSize,
    lineCount: ent.lineCount,
    symbolCount: ent.symbolCount,
    exportCount: ent.exportCount,
    commentRatio: ent.commentRatio,
    isPureForm: ent.isPureForm,
    hasExports: ent.hasExports,
    sourceCid: ent.sourceCid,
    txEpoch: ent.txEpoch,
  };
}

function decodeEntityFromWire(raw: Record<string, unknown>): EntityRecord {
  const srcLink = raw.sourceCid as CidLink;
  return {
    eid: raw.eid as bigint,
    entityClass: raw.entityClass as string,
    name: raw.name as string,
    domain: raw.domain as string,
    relPath: raw.relPath as string,
    byteSize: raw.byteSize as bigint,
    lineCount: raw.lineCount as bigint,
    symbolCount: raw.symbolCount as bigint,
    exportCount: raw.exportCount as bigint,
    commentRatio: raw.commentRatio as ExactF64,
    isPureForm: raw.isPureForm as boolean,
    hasExports: raw.hasExports as boolean,
    sourceCid: new CidLink(srcLink.cid, ':cid/source-form'),
    txEpoch: raw.txEpoch as bigint,
  };
}

function encodeEdgeForWire(ed: EdgeRecord): Record<string, unknown> {
  return { srcEid: ed.srcEid, relKind: ed.relKind, dstEid: ed.dstEid };
}

function decodeEdgeFromWire(raw: Record<string, unknown>): EdgeRecord {
  return {
    srcEid: raw.srcEid as bigint,
    relKind: raw.relKind as string,
    dstEid: raw.dstEid as bigint,
  };
}

function encodeWriteOptionsForWire(options: WriteSnapshotV2Options): Record<string, unknown> {
  return {
    oacSchemaCid: options.oacSchemaCid,
    entities: options.entities.map(encodeEntityForWire),
    edges: options.edges.map(encodeEdgeForWire),
    ...(options.lossDeclarations ? { lossDeclarations: options.lossDeclarations } : {}),
    ...(options.profile ? { profile: options.profile } : {}),
    ...(options.orderedMapProfile ? { orderedMapProfile: options.orderedMapProfile } : {}),
    ...(options.encryptionMode ? { encryptionMode: options.encryptionMode } : {}),
  };
}

function decodeWriteOptionsFromWire(raw: Record<string, unknown>): WriteSnapshotV2Options {
  const rawSchemaLink = raw.oacSchemaCid as CidLink;
  if (!(rawSchemaLink instanceof CidLink)) {
    throw new SnapshotV2Error(':oac/cid-kind-conflation', 'oacSchemaCid missing or not CidLink');
  }
  const entities = (raw.entities as Record<string, unknown>[]).map(decodeEntityFromWire);
  const edges = (raw.edges as Record<string, unknown>[]).map(decodeEdgeFromWire);
  const rawProfile = raw.profile as Record<string, unknown> | undefined;
  const profile = rawProfile
    ? Object.fromEntries(
        Object.entries(rawProfile).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v]),
      )
    : undefined;
  return {
    oacSchemaCid: new CidLink(rawSchemaLink.cid, ':cid/ontology'),
    entities,
    edges,
    ...(raw.lossDeclarations ? { lossDeclarations: raw.lossDeclarations as WriteSnapshotV2Options['lossDeclarations'] } : {}),
    ...(profile ? { profile: profile as WriteSnapshotV2Options['profile'] } : {}),
    ...(raw.orderedMapProfile ? { orderedMapProfile: raw.orderedMapProfile as WriteSnapshotV2Options['orderedMapProfile'] } : {}),
    ...(raw.encryptionMode ? { encryptionMode: raw.encryptionMode as WriteSnapshotV2Options['encryptionMode'] } : {}),
  };
}

function readAllBytesFromSource(source: Uint8Array | SyncRangeReader): Uint8Array {
  if (source instanceof Uint8Array) return source;
  return source.readRangeSync(0, source.size);
}

function encodeAnyFrame(message: unknown): Uint8Array {
  const payload = encodeCanonicalDagCbor(message);
  const frame = new Uint8Array(4 + payload.length);
  new DataView(frame.buffer).setUint32(0, payload.length, true);
  frame.set(payload, 4);
  return frame;
}

function decodeAnyFrame<T>(frame: Uint8Array): T {
  if (!(frame instanceof Uint8Array) || frame.length < 4) {
    throw new SnapshotV2Error(':bridge/truncated-frame', `frame too short (${frame instanceof Uint8Array ? frame.length : -1} bytes)`);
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

// ── Framed Wire Server (wraps any KotobaseSnapshotBridge) ────────────────────

/**
 * Wrap any `KotobaseSnapshotBridge` (e.g. `createTsOtehonBridge()`) into a pure
 * `(requestFrame: Uint8Array) => Uint8Array` framed DAG-CBOR handler.
 * Works identically in Node, Cloudflare `workerd`, or inside a child process.
 */
export function createFramedWireServer(bridge: KotobaseSnapshotBridge): FramedWireTransport {
  const handles = new Map<string, BridgeSnapshotHandle>();
  const handlesByManifest = new Map<string, BridgeSnapshotHandle>();
  let nextHandleSeq = 0;

  const resolveHandle = (req: Record<string, unknown>): BridgeSnapshotHandle => {
    const handleId = typeof req.handleId === 'string' ? req.handleId : undefined;
    if (handleId && handles.has(handleId)) return handles.get(handleId)!;
    const manifestCid = typeof req.manifestCid === 'string' ? req.manifestCid : undefined;
    if (manifestCid && handlesByManifest.has(manifestCid)) return handlesByManifest.get(manifestCid)!;
    if (req.carv2Bytes instanceof Uint8Array) {
      const opened = bridge.openSnapshot(req.carv2Bytes);
      const id = handleId ?? `h-${++nextHandleSeq}`;
      handles.set(id, opened);
      handlesByManifest.set(opened.manifestCid, opened);
      return opened;
    }
    throw new SnapshotV2Error(':bridge/unknown-handle', `unknown snapshot handle ${String(handleId ?? manifestCid)}`);
  };

  return (requestFrame: Uint8Array): Uint8Array => {
    let requestId = 0n;
    try {
      const req = decodeAnyFrame<Record<string, unknown>>(requestFrame);
      if (!req || typeof req !== 'object') {
        throw new SnapshotV2Error(':bridge/invalid-request', 'request frame must decode to map');
      }
      if (typeof req.requestId === 'bigint') {
        requestId = req.requestId;
      }
      if (req.protocol !== BRIDGE_WIRE_PROTOCOL_VERSION) {
        throw new SnapshotV2Error(
          ':bridge/unsupported-protocol',
          `expected ${BRIDGE_WIRE_PROTOCOL_VERSION}, got ${String(req.protocol)}`,
        );
      }

      const op = req.op;
      let result: unknown;

      switch (op) {
        case 'describe':
          result = bridge.descriptor;
          break;
        case 'verify_block': {
          if (typeof req.cid !== 'string' || !(req.payload instanceof Uint8Array)) {
            throw new SnapshotV2Error(':bridge/invalid-request', 'verify_block requires cid and payload');
          }
          bridge.verifyBlock(req.cid, req.payload);
          result = { verified: true };
          break;
        }
        case 'encode_snapshot': {
          const opts = decodeWriteOptionsFromWire(req.options as Record<string, unknown>);
          const encoded = bridge.encodeSnapshot(opts);
          result = {
            manifestCid: encoded.manifestCid,
            manifest: encoded.manifest,
            carv2Bytes: encoded.carv2Bytes,
          };
          break;
        }
        case 'open_snapshot': {
          if (!(req.carv2Bytes instanceof Uint8Array)) {
            throw new SnapshotV2Error(':bridge/invalid-request', 'open_snapshot requires carv2Bytes');
          }
          const opened = bridge.openSnapshot(req.carv2Bytes);
          const handleId = `h-${++nextHandleSeq}`;
          handles.set(handleId, opened);
          handlesByManifest.set(opened.manifestCid, opened);
          result = {
            handleId,
            manifestCid: opened.manifestCid,
            manifest: opened.manifest,
          };
          break;
        }
        case 'point_lookup': {
          const h = resolveHandle(req);
          if (typeof req.eid !== 'bigint') {
            throw new SnapshotV2Error(':bridge/invalid-request', 'point_lookup requires exact bigint eid');
          }
          const found = h.pointLookup(req.eid);
          result = found
            ? { entity: encodeEntityForWire(found.entity), outEdges: found.outEdges }
            : null;
          break;
        }
        case 'range_scan_i64': {
          const h = resolveHandle(req);
          if (typeof req.lo !== 'bigint' || typeof req.hi !== 'bigint') {
            throw new SnapshotV2Error(':bridge/invalid-request', 'range_scan_i64 requires bigint lo and hi');
          }
          const preferCol = req.preferColumnZoneMap === true;
          const hits = h.rangeScanByteSize(req.lo, req.hi, { preferColumnZoneMap: preferCol });
          result = hits.map((hit) => [hit.byteSize, hit.eid]);
          break;
        }
        case 'project_columns': {
          const h = resolveHandle(req);
          const rows = h.projectColumns();
          result = rows.map((r) => ({
            eid: r.eid,
            name: r.name,
            byteSize: r.byteSize,
            commentRatio: r.commentRatio,
            isPureForm: r.isPureForm,
            sourceCid: r.sourceCid,
          }));
          break;
        }
        case 'traverse_2hop': {
          const h = resolveHandle(req);
          if (typeof req.startEid !== 'bigint') {
            throw new SnapshotV2Error(':bridge/invalid-request', 'traverse_2hop requires bigint startEid');
          }
          const relKind = typeof req.relKind === 'string' ? req.relKind : ':kotoba/requires';
          const useHandles = req.useHandles === true;
          result = h.traverse2Hop(req.startEid, relKind, { useHandles });
          break;
        }
        case 'hydrate_csr_handles': {
          const h = resolveHandle(req);
          result = BigInt(h.hydrateCsrHandles());
          break;
        }
        case 'read_stats': {
          const h = resolveHandle(req);
          const s = h.readStats();
          result = {
            blocksRead: BigInt(s.blocksRead),
            bytesRead: BigInt(s.bytesRead),
            cidVerifications: BigInt(s.cidVerifications),
            rangeReadCalls: BigInt(s.rangeReadCalls),
            carBytesRead: BigInt(s.carBytesRead),
          };
          break;
        }
        case 'reset_read_stats': {
          const h = resolveHandle(req);
          h.resetReadStats();
          result = { ok: true };
          break;
        }
        case 'build_prolly_root': {
          const entries = req.entries as [string, unknown][];
          const targetChunk = typeof req.targetChunk === 'bigint' ? Number(req.targetChunk) : 128;
          const built = bridge.buildProllyRoot(entries, targetChunk);
          result = {
            rootCid: built.rootCid,
            blocks: [...built.blocks.entries()],
          };
          break;
        }
        case 'diff_prolly_roots': {
          const blockPairs = req.blocks as [string, Uint8Array][];
          const blockMap = new Map<string, Uint8Array>(blockPairs);
          const diff = bridge.diffProllyRoots(
            blockMap,
            (req.rootA as string | null) ?? null,
            (req.rootB as string | null) ?? null,
          );
          result = {
            deltaBlocks: BigInt(diff.deltaBlocks),
            deltaBytes: BigInt(diff.deltaBytes),
            deltaCids: diff.deltaCids,
          };
          break;
        }
        case 'close_snapshot': {
          const id = String(req.handleId ?? '');
          handles.delete(id);
          result = { closed: true };
          break;
        }
        default:
          throw new SnapshotV2Error(':bridge/unknown-op', `unsupported bridge op: ${String(op)}`);
      }

      const response: BridgeWireResponse = {
        ok: true,
        protocol: BRIDGE_WIRE_PROTOCOL_VERSION,
        requestId,
        result,
      };
      return encodeBridgeWireFrame(response);
    } catch (err) {
      const code = err instanceof SnapshotV2Error ? err.code : ':bridge/internal-error';
      const message = err instanceof SnapshotV2Error ? err.detail : err instanceof Error ? err.message : String(err);
      const errRes: BridgeWireResponse = {
        ok: false,
        protocol: BRIDGE_WIRE_PROTOCOL_VERSION,
        requestId,
        code,
        message,
      };
      return encodeBridgeWireFrame(errRes);
    }
  };
}

// ── Framed Wire Client (implements KotobaseSnapshotBridge over any byte transport) ─

/**
 * Create a target-neutral `KotobaseSnapshotBridge` communicating strictly over length-prefixed
 * canonical DAG-CBOR frames (`encodeBridgeWireFrame` / `decodeBridgeWireFrame`).
 *
 * Works identically over C/FFI byte slices, Wasm exports, in-process framed servers, or IPC!
 */
export function createFramedWireBridge(
  transport: FramedWireTransport,
  descriptorOverride: Partial<BridgeProviderDescriptor> = {},
  options: { statelessArchiveFallback?: boolean } = {},
): KotobaseSnapshotBridge {
  let reqSeq = 0n;
  const statelessFallback = options.statelessArchiveFallback ?? false;

  const call = <T = unknown>(payload: Record<string, unknown>): T => {
    const requestId = ++reqSeq;
    const reqFrame = encodeAnyFrame({
      protocol: BRIDGE_WIRE_PROTOCOL_VERSION,
      requestId,
      ...payload,
    });
    const resFrame = transport(reqFrame);
    const res = decodeBridgeWireFrame<BridgeWireResponse>(resFrame);
    if (res.protocol !== BRIDGE_WIRE_PROTOCOL_VERSION) {
      throw new SnapshotV2Error(
        ':bridge/unsupported-protocol',
        `unexpected response protocol: ${String(res.protocol)}`,
      );
    }
    if (res.requestId !== requestId) {
      throw new SnapshotV2Error(
        ':bridge/request-id-mismatch',
        `expected requestId ${requestId.toString()}, got ${String(res.requestId)}`,
      );
    }
    if (!res.ok) {
      throw new SnapshotV2Error(res.code, res.message);
    }
    return res.result as T;
  };

  const descriptor: BridgeProviderDescriptor = Object.freeze({
    protocolVersion: BRIDGE_WIRE_PROTOCOL_VERSION,
    providerId: descriptorOverride.providerId ?? 'kotobase-framed-wire-client-v1',
    role: descriptorOverride.role ?? 'kotobase-direct-binding',
    target: descriptorOverride.target ?? 'amu-native-aarch64',
    transport: descriptorOverride.transport ?? 'framed-ipc-dag-cbor',
    wasmRequired: false,
    supportsExactI64: true,
    supportsBitExactF64: true,
    carv2IndexCodec: CARV2_INDEX_MULTIHASH_SORTED,
    carv2DataOffset: CARV2_DATA_OFFSET,
  });

  return {
    descriptor,

    encodeSnapshot(writeOpts: WriteSnapshotV2Options): BridgeEncodeResult {
      const res = call<{ manifestCid: string; manifest: SnapshotV2Manifest; carv2Bytes: Uint8Array }>({
        op: 'encode_snapshot',
        options: encodeWriteOptionsForWire(writeOpts),
      });
      return {
        manifestCid: res.manifestCid,
        manifest: res.manifest,
        carv2Bytes: res.carv2Bytes,
      };
    },

    openSnapshot(source: Uint8Array | SyncRangeReader): BridgeSnapshotHandle {
      const carv2Bytes = readAllBytesFromSource(source);
      const opened = call<{ handleId: string; manifestCid: string; manifest: SnapshotV2Manifest }>({
        op: 'open_snapshot',
        carv2Bytes,
      });
      const handleId = opened.handleId;
      const manifestCid = opened.manifestCid;
      const archiveExtra = statelessFallback ? { carv2Bytes } : {};

      return {
        manifestCid,
        manifest: opened.manifest,

        pointLookup(eid: bigint) {
          const res = call<{ entity: Record<string, unknown>; outEdges: Array<[string, bigint]> } | null>({
            op: 'point_lookup',
            handleId,
            manifestCid,
            eid,
            ...archiveExtra,
          });
          if (!res) return null;
          return {
            entity: decodeEntityFromWire(res.entity),
            outEdges: res.outEdges,
          };
        },

        rangeScanByteSize(lo: bigint, hi: bigint, scanOpts?: { preferColumnZoneMap?: boolean }): ByteSizeScanHit[] {
          const pairs = call<Array<[bigint, bigint]>>({
            op: 'range_scan_i64',
            handleId,
            manifestCid,
            attribute: ':kotoba/byte-size',
            lo,
            hi,
            ...(scanOpts?.preferColumnZoneMap ? { preferColumnZoneMap: true } : {}),
            ...archiveExtra,
          });
          return pairs.map(([byteSize, eid]) => ({ byteSize, eid }));
        },

        projectColumns(): ProjectedRow[] {
          const rows = call<Array<Record<string, unknown>>>({
            op: 'project_columns',
            handleId,
            manifestCid,
            ...archiveExtra,
          });
          return rows.map((r) => ({
            eid: r.eid as bigint,
            name: r.name as string,
            byteSize: r.byteSize as bigint,
            commentRatio: r.commentRatio as ExactF64,
            isPureForm: r.isPureForm as boolean,
            sourceCid: r.sourceCid as string,
          }));
        },

        traverse2Hop(startEid: bigint, relKind = ':kotoba/requires', opts?: { useHandles?: boolean }): bigint[] {
          return call<bigint[]>({
            op: 'traverse_2hop',
            handleId,
            manifestCid,
            startEid,
            relKind,
            ...(opts?.useHandles ? { useHandles: true } : {}),
            ...archiveExtra,
          });
        },

        hydrateCsrHandles(): number {
          const count = call<bigint>({
            op: 'hydrate_csr_handles',
            handleId,
            manifestCid,
            ...archiveExtra,
          });
          return Number(count);
        },

        readStats() {
          const s = call<Record<string, bigint>>({
            op: 'read_stats',
            handleId,
            manifestCid,
          });
          return {
            blocksRead: Number(s.blocksRead),
            bytesRead: Number(s.bytesRead),
            cidVerifications: Number(s.cidVerifications),
            rangeReadCalls: Number(s.rangeReadCalls),
            carBytesRead: Number(s.carBytesRead),
          };
        },

        resetReadStats(): void {
          call({ op: 'reset_read_stats', handleId, manifestCid });
        },
      };
    },

    verifyBlock(cid: string, payload: Uint8Array): void {
      call({ op: 'verify_block', cid, payload });
    },

    buildProllyRoot(entries: readonly [string, unknown][], targetChunk = 128) {
      const res = call<{ rootCid: string | null; blocks: Array<[string, Uint8Array]> }>({
        op: 'build_prolly_root',
        entries: [...entries],
        targetChunk: BigInt(targetChunk),
      });
      return {
        rootCid: res.rootCid,
        blocks: new Map<string, Uint8Array>(res.blocks),
      };
    },

    diffProllyRoots(blocks: ReadonlyMap<string, Uint8Array>, rootA: string | null, rootB: string | null) {
      const res = call<{ deltaBlocks: bigint; deltaBytes: bigint; deltaCids: string[] }>({
        op: 'diff_prolly_roots',
        blocks: [...blocks.entries()],
        rootA,
        rootB,
      });
      return {
        deltaBlocks: Number(res.deltaBlocks),
        deltaBytes: Number(res.deltaBytes),
        deltaCids: res.deltaCids,
      };
    },
  };
}
