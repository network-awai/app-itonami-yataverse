// Runtime-neutral Incremental `O(Δ)` Write Persistence Engine for `yataverse.ontology.snapshot/v2`
// (`AWAI-4441` / `item:1099`).
//
// Strictly ZERO `node:*` imports — 100% compatible with Node 22/24/26, browsers,
// and Cloudflare `workerd`.
//
// Resolves Phase 4 `SnapshotV2OntologyStore` write-path gaps:
//   1. Incremental `O(Δ)` copy-on-write staging + `O(Δ)` delta CARv2 `0x0401` pack writer
//      (replacing per-commit `O(N)` full-corpus snapshot re-sealing and full-map cloning).
//   2. Bounded delta-chain read overlay (`K = 16 / 64 / 256 / 500` configurable thresholds)
//      with both synchronous and async HTTP/Range overlay readers (`DeltaChainOverlayReader`).
//   3. Automatic tiered compaction via `compactSnapshotPacks` (`CARv2 0x0401` + optional
//      Per-Page Zstd with 1/16 savings threshold).
//   4. Deduplicated `schemasByCid` metadata (replacing `O(C × Schema)` repeated model copies).
//   5. Group-commit batching (`batchSize = 1 / 16 / 64 / 256`) via `commitBatch` and
//      `GroupCommitCoordinator`.
//   6. Optimistic `expectedHeadCid` HeadCAS rejecting stale writers fail-closed with
//      `:store/head-cas-conflict`.

import type { ObjectTypeModel, OntologyModel, WireDataType } from '../osdk/model.mts';
import {
  AsyncCarV2Reader,
  CarV2Reader,
  MemoryRangeReader,
  packCarV2,
  type AsyncRangeReader,
  type CarV2BlockInput,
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
  CommitDagStore,
  schemaDescriptorFromOntologyModel,
  type CommitDatom,
  type LogicalCommit,
  type SchemaDescriptor,
  type SchemaEvolutionKind,
} from './commit-dag.mts';
import {
  SnapshotV2Reader,
  cborValToDatom,
  compareLexUtf8,
  encodeEidKey,
  openSnapshotV2,
  unpackI64Column,
  unpackUtf8Column,
  validateSnapshotV2Manifest,
  writeSnapshotV2,
  type EdgeRecord,
  type EntityRecord,
  type SnapshotV2Manifest,
  type SnapshotV2Profile,
} from './layouts.mts';
import type { LossDeclaration } from './oac-projection.mts';
import {
  compactSnapshotPacks,
  type CompactedSnapshotPack,
  type PackCompactionReceipt,
} from './pack-compactor.mts';
import { maybeDecompressPageBlock, type PageCompressionOptions } from './page-compression.mts';
import type {
  LegacyObjectsSnapshot,
  StoreChange,
  StoreEdit,
  StoreLinkRecord,
  StorePrimaryKey,
  StoreRow,
  StoreRows,
} from './store-persistence.mts';

export const DELTA_PACK_SCHEMA = 'yataverse.snapshot-v2.delta-pack/v1';
export const DEFAULT_DELTA_CHAIN_THRESHOLD = 64;
export const SUPPORTED_DELTA_CHAIN_THRESHOLDS = [16, 64, 256, 500] as const;
export const SUPPORTED_GROUP_COMMIT_BATCH_SIZES = [1, 16, 64, 256] as const;

export type DeltaChainThreshold = number;
export type GroupCommitBatchSize = 1 | 16 | 64 | 256 | number;

const OBJECT_EXISTS_ATTR = ':osdk/exists';
const LINK_ATTR_PREFIX = ':osdk/link:';

// ── Public Interfaces ────────────────────────────────────────────────────────

export interface DeduplicatedSchemaEntry {
  readonly schemaCid: string;
  readonly descriptor: SchemaDescriptor;
  readonly model: OntologyModel;
  readonly rawBytes: Uint8Array;
}

export interface DeltaPackManifest {
  readonly schema: typeof DELTA_PACK_SCHEMA;
  readonly ontologyId: string;
  readonly branch: string;
  readonly baseManifestCid: string | null;
  readonly parentCommitCid: string | null;
  readonly commitCid: string;
  readonly schemaCid: string;
  readonly seq: number;
  readonly epoch: bigint;
  readonly batchSize: number;
  readonly objectUpserts: Record<string, StoreRow[]>;
  readonly objectDeletes: Record<string, StorePrimaryKey[]>;
  readonly linkUpserts: StoreLinkRecord[];
  readonly linkDeletes: StoreLinkRecord[];
  readonly datomCount: number;
  readonly logicalDeltaBytes: number;
}

export interface DeltaPackRecord {
  readonly commitCid: string;
  readonly deltaManifestCid: string;
  readonly packCid: string;
  readonly branch: string;
  readonly parentCommitCid: string | null;
  readonly baseManifestCid: string | null;
  readonly schemaCid: string;
  readonly seq: number;
  readonly epoch: bigint;
  readonly batchSize: number;
  readonly logicalDeltaBytes: number;
  readonly packBytes: Uint8Array;
  readonly manifest: DeltaPackManifest;
}

export interface BasePackRecord {
  readonly packCid: string;
  readonly manifestCid: string;
  readonly commitCid: string | null;
  readonly schemaCid: string;
  readonly seq: number;
  readonly epoch: bigint;
  readonly compressed: boolean;
  readonly archiveBytes: Uint8Array;
  readonly compactionReceipt: PackCompactionReceipt | null;
}

export interface CompactionResult {
  readonly branch: string;
  readonly compactedDeltaCount: number;
  readonly previousBasePackCid: string | null;
  readonly newBasePackCid: string;
  readonly newBaseManifestCid: string;
  readonly commitCid: string | null;
  readonly seq: number;
  readonly inputDeltaBytes: number;
  readonly outputBaseBytes: number;
  readonly receipt: PackCompactionReceipt;
}

export interface WriteEngineCommitOptions {
  /** Optimistic HeadCAS guard: fails closed with `:store/head-cas-conflict` if branch head != expectedHeadCid. */
  readonly expectedHeadCid?: string | null;
  readonly validateOnly?: boolean;
  readonly author?: string;
  readonly timestamp?: string;
  readonly message?: string;
  /** Skip automatic compaction check for this commit (e.g., when caller manages compaction cadence). */
  readonly deferCompaction?: boolean;
  /** Internal batch count for group-commit telemetry. */
  readonly batchSize?: number;
}

export interface WriteEngineCommitResult {
  readonly committed: boolean;
  readonly validateOnly: boolean;
  readonly branch: string;
  readonly seq: number;
  readonly epoch: bigint;
  readonly commitCid: string | null;
  readonly parentCommitCid: string | null;
  readonly deltaPackCid: string | null;
  readonly deltaManifestCid: string | null;
  readonly deltaPackBytesLength: number;
  readonly logicalDeltaBytes: number;
  readonly deltaChainLength: number;
  readonly baseManifestCid: string | null;
  readonly compaction: CompactionResult | null;
  readonly changes: readonly StoreChange[];
}

export interface WriteEngineOptions {
  readonly defaultBranch?: string;
  /** Maximum delta-chain length `K` before automatic tiered compaction (e.g. 16, 64, 256, 500). Default: 64. */
  readonly maxDeltaChainLength?: DeltaChainThreshold;
  /** Automatically compact when `deltaChain.length >= maxDeltaChainLength`. Default: true. */
  readonly autoCompact?: boolean;
  /** Optional per-page Zstd compression applied during tiered compaction via `compactSnapshotPacks`. */
  readonly compression?: PageCompressionOptions;
  /** Optional Snapshot v2 profile for sealed base packs. */
  readonly profile?: Partial<SnapshotV2Profile>;
  readonly lossDeclarations?: readonly LossDeclaration[];
}

export interface WriteEngineBranchExport {
  readonly headCommitCid: string | null;
  readonly basePackCid: string | null;
  readonly baseManifestCid: string | null;
  readonly baseCommitCid: string | null;
  readonly schemaCid: string;
  readonly seq: number;
  readonly epoch: string;
  readonly deltaPackCids: readonly string[];
}

export interface WriteEnginePersistenceSnapshot {
  readonly ontologyId: string;
  readonly defaultBranch: string;
  readonly maxDeltaChainLength: number;
  readonly branches: Record<string, WriteEngineBranchExport>;
  readonly schemasByCid: Record<string, { descriptor: SchemaDescriptor; model: OntologyModel }>;
  readonly commitOrder: readonly string[];
  readonly commitToSchemaCid: Record<string, string>;
  readonly commitToDeltaPackCid: Record<string, string>;
  readonly commitToSeq: Record<string, number>;
  readonly schemaEvolutionEdges: ReadonlyArray<{
    readonly parentSchemaCid: string;
    readonly childSchemaCid: string;
    readonly evolutionKind: SchemaEvolutionKind;
  }>;
}

export interface WriteEngineTelemetry {
  readonly totalCommits: number;
  readonly totalEditsApplied: number;
  readonly totalLogicalDeltaBytes: number;
  readonly totalDeltaPackBytes: number;
  readonly totalCompactions: number;
  readonly totalCompactedBaseBytes: number;
  readonly distinctSchemaCount: number;
  readonly activeBasePacks: number;
  readonly activeDeltaPacks: number;
}

// ── Value / Normalization / DAG-CBOR Helpers ─────────────────────────────────

function pkStringKey(pk: StorePrimaryKey): string {
  return JSON.stringify(pk);
}

function entityKey(objectType: string, pk: StorePrimaryKey): string {
  return `${objectType}\x1f${pkStringKey(pk)}`;
}

function linkMapKey(link: StoreLinkRecord): string {
  return `${link.linkType}\x1f${link.sourceType}\x1f${pkStringKey(link.sourcePrimaryKey)}\x1f${link.targetType}\x1f${pkStringKey(link.targetPrimaryKey)}`;
}

function cloneRow(row: StoreRow): StoreRow {
  return structuredClone(row);
}

function cloneModel(model: OntologyModel): OntologyModel {
  return structuredClone(model);
}

/** Convert arbitrary JS row/datom values into canonical DAG-CBOR-safe representations (wrapping floats in ExactF64). */
export function jsValueToDagCbor(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (typeof val === 'boolean' || typeof val === 'string' || typeof val === 'bigint') return val;
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) {
      throw new SnapshotV2Error(':cbor/non-finite-float', `non-finite number: ${String(val)}`);
    }
    if (Number.isSafeInteger(val)) return BigInt(val);
    return ExactF64.fromNumber(val);
  }
  if (val instanceof Uint8Array || val instanceof CidLink || val instanceof ExactF64) return val;
  if (Array.isArray(val)) return val.map(jsValueToDagCbor);
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) out[k] = jsValueToDagCbor(v);
    }
    return out;
  }
  throw new SnapshotV2Error(':cbor/unsupported-type', `unsupported value type ${typeof val}`);
}

/** Hydrate decoded DAG-CBOR values back into JS wire values (`ExactF64` -> `number`, safe `bigint` -> `number`). */
export function dagCborValueToJs(val: unknown): unknown {
  if (val instanceof ExactF64) return val.toNumber();
  if (typeof val === 'bigint') {
    const n = Number(val);
    return Number.isSafeInteger(n) && BigInt(n) === val ? n : val.toString();
  }
  if (Array.isArray(val)) return val.map(dagCborValueToJs);
  if (val && typeof val === 'object' && !(val instanceof Uint8Array) && !(val instanceof CidLink)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = dagCborValueToJs(v);
    }
    return out;
  }
  return val;
}

function getObjectTypeOrThrow(model: OntologyModel, typeName: string): ObjectTypeModel {
  if (!Object.hasOwn(model.objectTypes, typeName)) {
    throw new SnapshotV2Error(':store/object-type-not-found', `unknown objectType "${typeName}"`);
  }
  return model.objectTypes[typeName];
}

function coerceStoreValue(dt: WireDataType, value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  switch (dt.type) {
    case 'string':
    case 'date':
    case 'timestamp':
    case 'geohash':
      if (typeof value !== 'string') throw new SnapshotV2Error(':store/invalid-value', `expected string for ${dt.type}`);
      return value;
    case 'boolean':
      if (typeof value !== 'boolean') throw new SnapshotV2Error(':store/invalid-value', 'expected boolean');
      return value;
    case 'integer':
    case 'short':
    case 'byte': {
      const n = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value;
      if (typeof n !== 'number' || !Number.isSafeInteger(n)) {
        throw new SnapshotV2Error(':store/invalid-value', `expected safe integer for ${dt.type}`);
      }
      return n;
    }
    case 'long': {
      if (typeof value === 'bigint') return value.toString();
      if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
      if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
        const b = BigInt(value.trim());
        if (b < -(1n << 63n) || b > (1n << 63n) - 1n) {
          throw new SnapshotV2Error(':store/invalid-value', 'long out of signed 64-bit range');
        }
        return Number.isSafeInteger(Number(b)) && String(Number(b)) === b.toString() ? Number(b) : b.toString();
      }
      throw new SnapshotV2Error(':store/invalid-value', 'expected signed 64-bit integer for long');
    }
    case 'double':
    case 'float': {
      const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
      if (typeof n !== 'number' || !Number.isFinite(n)) {
        throw new SnapshotV2Error(':store/invalid-value', `expected finite number for ${dt.type}`);
      }
      return n;
    }
    case 'decimal': {
      if (typeof value === 'string') {
        if (!/^[+-]?\d+(?:\.\d+)?$/.test(value.trim())) {
          throw new SnapshotV2Error(':store/invalid-value', `invalid decimal literal "${value}"`);
        }
        return value.trim();
      }
      if (typeof value === 'number' && Number.isFinite(value)) return value;
      throw new SnapshotV2Error(':store/invalid-value', 'expected decimal string or finite number');
    }
    case 'vector': {
      if (!Array.isArray(value)) throw new SnapshotV2Error(':store/invalid-value', 'expected vector array');
      if (typeof dt.dimension === 'number' && value.length !== dt.dimension) {
        throw new SnapshotV2Error(':store/invalid-value', `expected vector dimension ${dt.dimension}, got ${value.length}`);
      }
      for (const item of value) {
        if (typeof item !== 'number' || !Number.isFinite(item)) {
          throw new SnapshotV2Error(':store/invalid-value', 'vector element must be finite number');
        }
      }
      return [...value];
    }
    case 'array': {
      if (!Array.isArray(value)) throw new SnapshotV2Error(':store/invalid-value', 'expected array');
      const sub = (dt.subType as WireDataType | undefined) ?? { type: 'string' };
      return value.map((item) => coerceStoreValue(sub, item));
    }
    case 'struct': {
      if (typeof value !== 'object' || Array.isArray(value)) {
        throw new SnapshotV2Error(':store/invalid-value', 'expected struct object');
      }
      return structuredClone(value);
    }
    default:
      return structuredClone(value);
  }
}

function normalizeStoreRow(
  model: OntologyModel,
  typeName: string,
  row: StoreRow,
  partial = false,
): StoreRow {
  const typeDef = getObjectTypeOrThrow(model, typeName);
  const out: StoreRow = {};
  for (const [propName, rawVal] of Object.entries(row)) {
    const propDef = typeDef.properties[propName];
    if (!propDef) {
      throw new SnapshotV2Error(':store/property-not-found', `unknown property "${typeName}.${propName}"`);
    }
    const coerced = coerceStoreValue(propDef.dataType, rawVal);
    if (coerced !== undefined) {
      out[propName] = coerced;
    } else if (partial) {
      out[propName] = null;
    }
  }
  if (!partial && out[typeDef.primaryKey] === undefined) {
    throw new SnapshotV2Error(':store/missing-primary-key', `missing primary key "${typeDef.primaryKey}" on "${typeName}"`);
  }
  return out;
}

function extractPrimaryKey(model: OntologyModel, typeName: string, rawPk: unknown): StorePrimaryKey {
  const typeDef = getObjectTypeOrThrow(model, typeName);
  const pkProp = typeDef.properties[typeDef.primaryKey];
  const val = coerceStoreValue(pkProp.dataType, rawPk);
  if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean') {
    throw new SnapshotV2Error(':store/invalid-primary-key', `invalid primaryKey for ${typeName}: ${String(rawPk)}`);
  }
  return val;
}

function canonicalizeForHash(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (typeof val === 'bigint') return val.toString();
  if (typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(canonicalizeForHash);
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(val as Record<string, unknown>).sort(compareLexUtf8)) {
    const v = (val as Record<string, unknown>)[k];
    if (v !== undefined) out[k] = canonicalizeForHash(v);
  }
  return out;
}

/**
 * Compute a bit-identical SHA-256 hex canonical state hash over arbitrary `StoreRows`
 * (and optional links), independent of store implementation (Legacy `OntologyStore`,
 * Phase 4 `SnapshotV2OntologyStore`, or `SnapshotV2WriteEngine`).
 */
export function computeCanonicalRowsStateHash(
  model: OntologyModel,
  rowsByType: StoreRows | ReadonlyMap<string, ReadonlyMap<string, StoreRow>>,
  links: readonly StoreLinkRecord[] = [],
): string {
  const canonicalObjects: Record<string, unknown[]> = {};
  const typeNames = Object.keys(model.objectTypes).sort(compareLexUtf8);

  for (const typeName of typeNames) {
    const typeDef = model.objectTypes[typeName];
    let list: StoreRow[];
    if (rowsByType instanceof Map) {
      const m = rowsByType.get(typeName);
      list = m ? [...m.values()] : [];
    } else {
      list = (rowsByType as StoreRows)[typeName] ?? [];
    }
    const sorted = [...list].sort((a, b) =>
      compareLexUtf8(
        pkStringKey(a[typeDef.primaryKey] as StorePrimaryKey),
        pkStringKey(b[typeDef.primaryKey] as StorePrimaryKey),
      ),
    );
    canonicalObjects[typeName] = sorted.map((row) => canonicalizeForHash(row));
  }

  const canonicalLinks = [...links]
    .sort((a, b) => compareLexUtf8(linkMapKey(a), linkMapKey(b)))
    .map((l) => canonicalizeForHash(l));

  const payload = JSON.stringify({
    ontologyId: model.id,
    objects: canonicalObjects,
    links: canonicalLinks,
  });
  return bytesToHex(sha256Bytes(encodeUtf8(payload)));
}

function diffChangesToDatoms(model: OntologyModel, changes: readonly StoreChange[]): CommitDatom[] {
  const datoms: CommitDatom[] = [];
  for (const ch of changes) {
    if (ch.kind === 'link' && ch.link) {
      const ek = entityKey(ch.link.sourceType, ch.link.sourcePrimaryKey);
      datoms.push({
        e: ek,
        a: `${LINK_ATTR_PREFIX}${ch.link.linkType}`,
        v: jsValueToDagCbor(ch.link),
        cardinality: ':many',
        added: ch.after !== undefined,
      });
      continue;
    }

    const typeDef = model.objectTypes[ch.objectType];
    const ek = entityKey(ch.objectType, ch.primaryKey);

    if (ch.after === undefined && ch.before !== undefined) {
      datoms.push({ e: ek, a: OBJECT_EXISTS_ATTR, v: false, cardinality: ':one', added: false });
      for (const propName of Object.keys(ch.before).sort(compareLexUtf8)) {
        const oldVal = ch.before[propName];
        const isMany = typeDef?.properties[propName]?.dataType.type === 'array';
        if (isMany && Array.isArray(oldVal)) {
          for (const item of oldVal) {
            datoms.push({ e: ek, a: propName, v: jsValueToDagCbor(item), cardinality: ':many', added: false });
          }
        } else {
          datoms.push({ e: ek, a: propName, v: jsValueToDagCbor(oldVal), cardinality: ':one', added: false });
        }
      }
      continue;
    }

    if (ch.after !== undefined) {
      datoms.push({ e: ek, a: OBJECT_EXISTS_ATTR, v: true, cardinality: ':one', added: true });
      const before = ch.before ?? {};
      const allProps = new Set([...Object.keys(before), ...Object.keys(ch.after)]);
      for (const propName of [...allProps].sort(compareLexUtf8)) {
        const isMany = typeDef?.properties[propName]?.dataType.type === 'array';
        const prevVal = before[propName];
        const nextVal = ch.after[propName];
        if (isMany) {
          const prevArr = Array.isArray(prevVal) ? prevVal : [];
          const nextArr = Array.isArray(nextVal) ? nextVal : [];
          const prevKeys = new Set(prevArr.map((x) => JSON.stringify(x)));
          const nextKeys = new Set(nextArr.map((x) => JSON.stringify(x)));
          for (const item of prevArr) {
            if (!nextKeys.has(JSON.stringify(item))) {
              datoms.push({ e: ek, a: propName, v: jsValueToDagCbor(item), cardinality: ':many', added: false });
            }
          }
          for (const item of nextArr) {
            if (!prevKeys.has(JSON.stringify(item))) {
              datoms.push({ e: ek, a: propName, v: jsValueToDagCbor(item), cardinality: ':many', added: true });
            }
          }
        } else {
          if (nextVal === undefined && prevVal !== undefined) {
            datoms.push({ e: ek, a: propName, v: jsValueToDagCbor(prevVal), cardinality: ':one', added: false });
          } else if (nextVal !== undefined && JSON.stringify(prevVal) !== JSON.stringify(nextVal)) {
            datoms.push({ e: ek, a: propName, v: jsValueToDagCbor(nextVal), cardinality: ':one', added: true });
          }
        }
      }
    }
  }
  return datoms;
}

function stateToSnapshotV2Records(
  model: OntologyModel,
  rowsByType: ReadonlyMap<string, ReadonlyMap<string, StoreRow>>,
  links: ReadonlyMap<string, StoreLinkRecord>,
  txEpoch: bigint,
): { entities: EntityRecord[]; edges: EdgeRecord[] } {
  const entities: EntityRecord[] = [];
  const eidByEntityKey = new Map<string, bigint>();
  let nextSyntheticEid = 1n;

  const sortedTypes = [...rowsByType.keys()].sort(compareLexUtf8);
  for (const typeName of sortedTypes) {
    const typeDef = model.objectTypes[typeName];
    if (!typeDef) continue;
    const typeRows = rowsByType.get(typeName)!;
    const sortedKeys = [...typeRows.keys()].sort(compareLexUtf8);
    for (const key of sortedKeys) {
      const row = typeRows.get(key)!;
      const pk = row[typeDef.primaryKey] as StorePrimaryKey;
      const ek = entityKey(typeName, pk);

      let eid: bigint;
      if (typeof pk === 'number' && Number.isSafeInteger(pk) && pk > 0 && !eidByEntityKey.has(`#eid:${pk}`)) {
        eid = BigInt(pk);
      } else {
        while (eidByEntityKey.has(`#eid:${nextSyntheticEid.toString()}`)) {
          nextSyntheticEid += 1n;
        }
        eid = nextSyntheticEid++;
      }
      eidByEntityKey.set(ek, eid);
      eidByEntityKey.set(`#eid:${eid.toString()}`, eid);

      const rowJsonBytes = encodeUtf8(JSON.stringify(row));
      const { cid: rowCid } = encodeRawBlock(rowJsonBytes);
      const rawTitle = row[typeDef.titleProperty] ?? row.name ?? pk;
      const rawByteSize = row.byteSize ?? row.size ?? BigInt(rowJsonBytes.length);
      let byteSizeBig: bigint;
      if (typeof rawByteSize === 'bigint') byteSizeBig = rawByteSize;
      else if (typeof rawByteSize === 'number' && Number.isSafeInteger(rawByteSize)) byteSizeBig = BigInt(rawByteSize);
      else if (typeof rawByteSize === 'string' && /^-?\d+$/.test(rawByteSize)) byteSizeBig = BigInt(rawByteSize);
      else byteSizeBig = BigInt(rowJsonBytes.length);

      const rawRatio = typeof row.commentRatio === 'number' && Number.isFinite(row.commentRatio) ? row.commentRatio : 0.0;

      entities.push({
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
      });
    }
  }

  const edges: EdgeRecord[] = [];
  for (const link of links.values()) {
    const srcEid = eidByEntityKey.get(entityKey(link.sourceType, link.sourcePrimaryKey));
    const dstEid = eidByEntityKey.get(entityKey(link.targetType, link.targetPrimaryKey));
    if (srcEid !== undefined && dstEid !== undefined) {
      edges.push({ srcEid, relKind: ':kotoba/requires', dstEid });
    }
  }

  return { entities, edges };
}

// ── Delta Pack Encoding & Decoding (CARv2 0x0401) ────────────────────────────

export function encodeDeltaPackCarV2(
  manifest: DeltaPackManifest,
  commitBlock: { readonly cid: string; readonly bytes: Uint8Array },
  extraBlocks: readonly CarV2BlockInput[] = [],
): {
  readonly deltaManifestCid: string;
  readonly packCid: string;
  readonly packBytes: Uint8Array;
} {
  const wireManifest = jsValueToDagCbor({
    schema: manifest.schema,
    ontologyId: manifest.ontologyId,
    branch: manifest.branch,
    baseManifestCid: manifest.baseManifestCid,
    parentCommitCid: manifest.parentCommitCid,
    commitCid: manifest.commitCid,
    schemaCid: manifest.schemaCid,
    seq: BigInt(manifest.seq),
    epoch: manifest.epoch,
    batchSize: BigInt(manifest.batchSize),
    objectUpserts: manifest.objectUpserts,
    objectDeletes: manifest.objectDeletes,
    linkUpserts: manifest.linkUpserts,
    linkDeletes: manifest.linkDeletes,
    datomCount: BigInt(manifest.datomCount),
    logicalDeltaBytes: BigInt(manifest.logicalDeltaBytes),
  });

  const manifestBlock = encodeDagCborBlock(wireManifest, MH_SHA2_256);
  const blocks: CarV2BlockInput[] = [
    { cid: manifestBlock.cid, bytes: manifestBlock.raw },
    { cid: commitBlock.cid, bytes: commitBlock.bytes },
    ...extraBlocks,
  ];
  // Deduplicate by CID while keeping manifest first for write-locality
  const seen = new Set<string>();
  const uniqueBlocks: CarV2BlockInput[] = [];
  for (const b of blocks) {
    if (!seen.has(b.cid)) {
      seen.add(b.cid);
      uniqueBlocks.push(b);
    }
  }
  const packed = packCarV2([manifestBlock.cid], uniqueBlocks, {
    includeIndex: true,
    verifyInputBlocks: true,
  });
  const packCid = encodeRawBlock(packed.archiveBytes, MH_SHA2_256).cid;
  return {
    deltaManifestCid: manifestBlock.cid,
    packCid,
    packBytes: packed.archiveBytes,
  };
}

/** Verify and decode a CARv2 `0x0401` delta pack fail-closed (every block digest checked). */
export function decodeAndVerifyDeltaPackCarV2(
  packBytes: Uint8Array,
  expectedPackCid?: string,
): {
  readonly packCid: string;
  readonly deltaManifestCid: string;
  readonly manifest: DeltaPackManifest;
  readonly commitCid: string;
  readonly commitRawBytes: Uint8Array;
  readonly blocks: ReadonlyMap<string, Uint8Array>;
} {
  const computedPackCid = encodeRawBlock(packBytes, MH_SHA2_256).cid;
  if (expectedPackCid !== undefined && computedPackCid !== expectedPackCid) {
    throw new SnapshotV2Error(
      ':block/cid-mismatch',
      `delta pack CID mismatch: expected ${expectedPackCid}, got ${computedPackCid}`,
    );
  }
  const reader = new CarV2Reader(packBytes);
  const payloadStart = reader.dataOffset + reader.headerFrameLength;
  const payloadLen = reader.dataSize - reader.headerFrameLength;
  if (payloadLen <= 0 || reader.roots.length === 0) {
    throw new SnapshotV2Error(':car/empty-delta-pack', 'delta pack contains no root or blocks');
  }
  // Fail-closed CIDv1 + SHA-256 verification of EVERY block in the CARv2 payload
  const blocks = reader.readContiguousRange(payloadStart, payloadLen, { verify: true });
  const deltaManifestCid = reader.roots[0];
  const manifestBytes = blocks.get(deltaManifestCid);
  if (!manifestBytes) {
    throw new SnapshotV2Error(':block/missing', `delta manifest root ${deltaManifestCid} missing from CARv2`);
  }
  const rawObj = decodeCanonicalDagCbor<Record<string, unknown>>(manifestBytes);
  if (!rawObj || rawObj.schema !== DELTA_PACK_SCHEMA) {
    throw new SnapshotV2Error(':delta-pack/invalid-schema', `unexpected delta pack schema: ${String(rawObj?.schema)}`);
  }
  const commitCid = String(rawObj.commitCid);
  const commitRawBytes = blocks.get(commitCid);
  if (!commitRawBytes) {
    throw new SnapshotV2Error(':block/missing', `commit block ${commitCid} missing from delta pack`);
  }
  verifyBlock(commitCid, commitRawBytes);

  const hydrated = dagCborValueToJs(rawObj) as Record<string, unknown>;
  const epochVal = rawObj.epoch;
  const epoch = typeof epochVal === 'bigint' ? epochVal : BigInt(Number(hydrated.epoch ?? 0));

  const manifest: DeltaPackManifest = {
    schema: DELTA_PACK_SCHEMA,
    ontologyId: String(hydrated.ontologyId),
    branch: String(hydrated.branch),
    baseManifestCid: hydrated.baseManifestCid ? String(hydrated.baseManifestCid) : null,
    parentCommitCid: hydrated.parentCommitCid ? String(hydrated.parentCommitCid) : null,
    commitCid,
    schemaCid: String(hydrated.schemaCid),
    seq: Number(hydrated.seq),
    epoch,
    batchSize: Number(hydrated.batchSize ?? 1),
    objectUpserts: (hydrated.objectUpserts as Record<string, StoreRow[]>) ?? {},
    objectDeletes: (hydrated.objectDeletes as Record<string, StorePrimaryKey[]>) ?? {},
    linkUpserts: (hydrated.linkUpserts as StoreLinkRecord[]) ?? [],
    linkDeletes: (hydrated.linkDeletes as StoreLinkRecord[]) ?? [],
    datomCount: Number(hydrated.datomCount ?? 0),
    logicalDeltaBytes: Number(hydrated.logicalDeltaBytes ?? 0),
  };

  return {
    packCid: computedPackCid,
    deltaManifestCid,
    manifest,
    commitCid,
    commitRawBytes,
    blocks,
  };
}

// ── Bounded Delta-Chain Read Overlay (Sync + Async HTTP Range) ───────────────

export interface OverlayPointLookupResult {
  readonly found: boolean;
  readonly source: 'delta-overlay' | 'base-snapshot' | 'tombstone' | 'miss';
  readonly row?: StoreRow;
  readonly entity?: EntityRecord;
  readonly deltasInspected: number;
}

// ── Async Range-Capable Base Pack Reader (works over Memory, HTTP Range, B2, R2) ──

class AsyncBaseSnapshotReader {
  readonly carv2: AsyncCarV2Reader;
  readonly manifestCid: string;
  readonly manifest: SnapshotV2Manifest;
  private readonly compression: PageCompressionOptions | undefined;
  private readonly blockCache = new Map<string, Uint8Array>();

  private constructor(
    carv2: AsyncCarV2Reader,
    manifestCid: string,
    manifest: SnapshotV2Manifest,
    compression: PageCompressionOptions | undefined,
  ) {
    this.carv2 = carv2;
    this.manifestCid = manifestCid;
    this.manifest = manifest;
    this.compression = compression;
  }

  static async open(
    source: Uint8Array | AsyncRangeReader,
    compression?: PageCompressionOptions,
  ): Promise<AsyncBaseSnapshotReader> {
    const reader = source instanceof Uint8Array ? new MemoryRangeReader(source) : source;
    const carv2 = await AsyncCarV2Reader.open(reader);
    if (carv2.roots.length === 0) {
      throw new SnapshotV2Error(':car/no-roots', 'base snapshot CARv2 has no root');
    }
    const manifestCid = carv2.roots[0];
    const manifestRaw = await carv2.getBlock(manifestCid, { verify: true });
    const unwrapped = maybeDecompressPageBlock(manifestCid, manifestRaw, compression);
    const manifest = validateSnapshotV2Manifest(decodeCanonicalDagCbor(unwrapped.bytes));
    return new AsyncBaseSnapshotReader(carv2, manifestCid, manifest, compression);
  }

  private async getBlock(cid: string): Promise<Uint8Array> {
    const cached = this.blockCache.get(cid);
    if (cached) return cached;
    const raw = await this.carv2.getBlock(cid, { verify: true });
    const unwrapped = maybeDecompressPageBlock(cid, raw, this.compression);
    this.blockCache.set(cid, unwrapped.bytes);
    return unwrapped.bytes;
  }

  private async getCbor<T = Record<string, unknown>>(cid: string): Promise<T> {
    return decodeCanonicalDagCbor<T>(await this.getBlock(cid));
  }

  private async indexRootsFor(indexName: string, targetEid: bigint | null): Promise<string[]> {
    const idxManifest = await this.getCbor<Record<string, unknown>>(this.manifest.views.prollySelective.root.cid);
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
      const sub = await this.getCbor<{ indexes: Record<string, CidLink | undefined> }>(shards[cname].cid);
      const link = sub.indexes[indexName];
      if (link) out.push(link.cid);
    }
    return out;
  }

  private async scanTreeRange(rootCid: string, lo: string, hi: string): Promise<Array<[string, unknown]>> {
    if (compareLexUtf8(lo, hi) >= 0) return [];
    const out: Array<[string, unknown]> = [];
    const walk = async (cid: string): Promise<void> => {
      const node = await this.getCbor<{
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

  async projectColumns(): Promise<Array<{ eid: bigint; entityClass: string; name: string; byteSize: bigint }>> {
    if (!this.manifest.views.columnDag) return [];
    const colRoot = await this.getCbor<Record<string, unknown>>(this.manifest.views.columnDag.root.cid);
    const groups: Array<{ cid: CidLink }> = [];
    if (colRoot.root_mode === 'single-root') {
      groups.push(...(colRoot.groups as Array<{ cid: CidLink }>));
    } else {
      const shards = colRoot.shards as Record<string, CidLink>;
      for (const cname of Object.keys(shards).sort(compareLexUtf8)) {
        const sub = await this.getCbor<{ groups: Array<{ cid: CidLink }> }>(shards[cname].cid);
        groups.push(...sub.groups);
      }
    }

    const out: Array<{ eid: bigint; entityClass: string; name: string; byteSize: bigint }> = [];
    for (const g of groups) {
      const rg = await this.getCbor<{ cols: Record<string, CidLink> }>(g.cid.cid);
      const eids = unpackI64Column(await this.getBlock(rg.cols.eid.cid));
      const classes = unpackUtf8Column(await this.getBlock(rg.cols.class.cid));
      const names = unpackUtf8Column(await this.getBlock(rg.cols.name.cid));
      const sizes = unpackI64Column(await this.getBlock(rg.cols.byte_size.cid));
      for (let i = 0; i < eids.length; i++) {
        out.push({
          eid: eids[i],
          entityClass: classes[i],
          name: names[i],
          byteSize: sizes[i],
        });
      }
    }
    return out;
  }
}

/**
 * Runtime-neutral read overlay merging a sealed base CARv2 `snapshot/v2` pack
 * (accessed via `AsyncRangeReader`, e.g., HTTP Range / B2 / R2 / Memory) with `K`
 * ordered delta CARv2 `0x0401` packs (newest overrides oldest).
 */
export class DeltaChainOverlayReader {
  private readonly baseReader: AsyncBaseSnapshotReader | null;
  private readonly deltaManifests: readonly DeltaPackManifest[];
  private readonly model: OntologyModel;

  private constructor(
    model: OntologyModel,
    baseReader: AsyncBaseSnapshotReader | null,
    deltaManifests: readonly DeltaPackManifest[],
  ) {
    this.model = model;
    this.baseReader = baseReader;
    this.deltaManifests = deltaManifests;
  }

  get deltaChainDepth(): number {
    return this.deltaManifests.length;
  }

  get baseManifest(): SnapshotV2Manifest | null {
    return this.baseReader?.manifest ?? null;
  }

  /**
   * Open a base CARv2 snapshot (optional) + `K` delta CARv2 packs over any `AsyncRangeReader`
   * (including HTTP Range against Backblaze B2 / Cloudflare R2).
   */
  static async open(params: {
    readonly model: OntologyModel;
    readonly baseSource: Uint8Array | AsyncRangeReader | null;
    readonly deltaSources: readonly (Uint8Array | AsyncRangeReader)[];
    readonly compression?: PageCompressionOptions;
  }): Promise<DeltaChainOverlayReader> {
    let baseReader: AsyncBaseSnapshotReader | null = null;
    if (params.baseSource !== null) {
      baseReader = await AsyncBaseSnapshotReader.open(params.baseSource, params.compression);
    }

    const deltaManifests: DeltaPackManifest[] = [];
    for (const src of params.deltaSources) {
      const rangeReader = src instanceof Uint8Array ? new MemoryRangeReader(src) : src;
      const car = await AsyncCarV2Reader.open(rangeReader);
      if (car.roots.length === 0) {
        throw new SnapshotV2Error(':car/empty-delta-pack', 'delta pack has no roots');
      }
      const rootBytes = await car.getBlock(car.roots[0], { verify: true });
      const rawObj = decodeCanonicalDagCbor<Record<string, unknown>>(rootBytes);
      if (!rawObj || rawObj.schema !== DELTA_PACK_SCHEMA) {
        throw new SnapshotV2Error(':delta-pack/invalid-schema', `unexpected delta pack schema: ${String(rawObj?.schema)}`);
      }
      const hydrated = dagCborValueToJs(rawObj) as Record<string, unknown>;
      const epochVal = rawObj.epoch;
      deltaManifests.push({
        schema: DELTA_PACK_SCHEMA,
        ontologyId: String(hydrated.ontologyId),
        branch: String(hydrated.branch),
        baseManifestCid: hydrated.baseManifestCid ? String(hydrated.baseManifestCid) : null,
        parentCommitCid: hydrated.parentCommitCid ? String(hydrated.parentCommitCid) : null,
        commitCid: String(hydrated.commitCid),
        schemaCid: String(hydrated.schemaCid),
        seq: Number(hydrated.seq),
        epoch: typeof epochVal === 'bigint' ? epochVal : BigInt(Number(hydrated.epoch ?? 0)),
        batchSize: Number(hydrated.batchSize ?? 1),
        objectUpserts: (hydrated.objectUpserts as Record<string, StoreRow[]>) ?? {},
        objectDeletes: (hydrated.objectDeletes as Record<string, StorePrimaryKey[]>) ?? {},
        linkUpserts: (hydrated.linkUpserts as StoreLinkRecord[]) ?? [],
        linkDeletes: (hydrated.linkDeletes as StoreLinkRecord[]) ?? [],
        datomCount: Number(hydrated.datomCount ?? 0),
        logicalDeltaBytes: Number(hydrated.logicalDeltaBytes ?? 0),
      });
    }

    return new DeltaChainOverlayReader(params.model, baseReader, deltaManifests);
  }

  /** Point lookup checking newest-to-oldest delta overlay first, then falling back to base Prolly range read. */
  async pointLookup(objectType: string, pk: StorePrimaryKey): Promise<OverlayPointLookupResult> {
    const typeDef = getObjectTypeOrThrow(this.model, objectType);
    const normPk = extractPrimaryKey(this.model, objectType, pk);
    const targetKey = pkStringKey(normPk);

    let inspected = 0;
    for (let i = this.deltaManifests.length - 1; i >= 0; i--) {
      inspected += 1;
      const m = this.deltaManifests[i];
      const deletes = m.objectDeletes[objectType];
      if (deletes) {
        for (const dpk of deletes) {
          if (pkStringKey(dpk) === targetKey) {
            return { found: false, source: 'tombstone', deltasInspected: inspected };
          }
        }
      }
      const upserts = m.objectUpserts[objectType];
      if (upserts) {
        for (let j = upserts.length - 1; j >= 0; j--) {
          const row = upserts[j];
          if (pkStringKey(row[typeDef.primaryKey] as StorePrimaryKey) === targetKey) {
            return { found: true, source: 'delta-overlay', row: cloneRow(row), deltasInspected: inspected };
          }
        }
      }
    }

    if (this.baseReader && typeof normPk === 'number' && Number.isSafeInteger(normPk) && normPk > 0) {
      const hit = await this.baseReader.pointLookup(BigInt(normPk));
      if (hit) {
        return {
          found: true,
          source: 'base-snapshot',
          entity: hit.entity,
          deltasInspected: inspected,
        };
      }
    }

    return { found: false, source: 'miss', deltasInspected: inspected };
  }

  /**
   * Project all active entities (`base-snapshot` columns merged with `K` delta overlays)
   * for Ontology SQL queries over the merged view.
   */
  async projectMergedEntities(objectType: string): Promise<Array<{ eid: number; name: string; byteSize: number; active?: boolean }>> {
    const typeDef = getObjectTypeOrThrow(this.model, objectType);
    const merged = new Map<string, { eid: number; name: string; byteSize: number; active?: boolean }>();

    if (this.baseReader) {
      const cols = await this.baseReader.projectColumns();
      const expectedClass = `:osdk/${objectType}`;
      for (const row of cols) {
        if (row.entityClass !== expectedClass) continue;
        const idNum = Number(row.eid);
        merged.set(pkStringKey(idNum), {
          eid: idNum,
          name: row.name,
          byteSize: Number(row.byteSize),
        });
      }
    }

    for (const m of this.deltaManifests) {
      for (const dpk of m.objectDeletes[objectType] ?? []) {
        merged.delete(pkStringKey(dpk));
      }
      for (const row of m.objectUpserts[objectType] ?? []) {
        const pk = row[typeDef.primaryKey] as StorePrimaryKey;
        const rawSize = row.byteSize ?? row.size ?? 0;
        merged.set(pkStringKey(pk), {
          eid: typeof pk === 'number' ? pk : 0,
          name: String(row[typeDef.titleProperty] ?? row.name ?? pk),
          byteSize: typeof rawSize === 'number' ? rawSize : Number(rawSize ?? 0),
          ...(typeof row.active === 'boolean' ? { active: row.active } : {}),
        });
      }
    }

    return [...merged.values()].sort((a, b) => a.eid - b.eid);
  }
}

// ── Internal Branch State ────────────────────────────────────────────────────

interface EngineBranchState {
  headCommitCid: string | null;
  basePackCid: string | null;
  baseManifestCid: string | null;
  baseCommitCid: string | null;
  schemaCid: string;
  seq: number;
  epoch: bigint;
  rows: Map<string, Map<string, StoreRow>>;
  links: Map<string, StoreLinkRecord>;
  deltaChain: DeltaPackRecord[];
}

// ── SnapshotV2WriteEngine ────────────────────────────────────────────────────

export class SnapshotV2WriteEngine {
  readonly defaultBranch: string;
  readonly maxDeltaChainLength: number;
  readonly autoCompact: boolean;
  readonly compression: PageCompressionOptions | undefined;
  readonly defaultProfile: Partial<SnapshotV2Profile>;
  readonly lossDeclarations: readonly LossDeclaration[];
  readonly commitDag = new CommitDagStore();

  /** Deduplicated schema registry (`O(S)` instead of `O(C × Schema)`). */
  readonly schemasByCid = new Map<string, DeduplicatedSchemaEntry>();
  /** Sealed base CARv2 `0x0401` packs keyed by packCid. */
  readonly basePacksByCid = new Map<string, BasePackRecord>();
  /** Incremental `O(Δ)` delta CARv2 `0x0401` packs keyed by packCid. */
  readonly deltaPacksByCid = new Map<string, DeltaPackRecord>();
  /** Commit CID -> delta packCid. */
  readonly commitToDeltaPackCid = new Map<string, string>();
  /** Commit CID -> schemaCid (60-byte CID reference, never duplicated OntologyModel!). */
  readonly commitToSchemaCid = new Map<string, string>();
  /** Commit CID -> seq number. */
  readonly commitToSeq = new Map<string, number>();
  /** Global commit creation order. */
  readonly commitOrder: string[] = [];

  private readonly branches = new Map<string, EngineBranchState>();
  private readonly initialSchemaCid: string;

  // Telemetry counters
  private totalCommits = 0;
  private totalEditsApplied = 0;
  private totalLogicalDeltaBytes = 0;
  private totalDeltaPackBytes = 0;
  private totalCompactions = 0;
  private totalCompactedBaseBytes = 0;

  constructor(model: OntologyModel, options: WriteEngineOptions = {}) {
    const cloned = cloneModel(model);
    this.defaultBranch = options.defaultBranch ?? 'main';
    const threshold = options.maxDeltaChainLength ?? DEFAULT_DELTA_CHAIN_THRESHOLD;
    if (!Number.isInteger(threshold) || threshold < 1) {
      throw new SnapshotV2Error(':store/invalid-threshold', `maxDeltaChainLength must be >= 1, got ${String(threshold)}`);
    }
    this.maxDeltaChainLength = threshold;
    this.autoCompact = options.autoCompact ?? true;
    this.compression = options.compression;
    this.defaultProfile = options.profile ?? { includeColumnDag: true, includePagedCsr: true };
    this.lossDeclarations = options.lossDeclarations ?? [];

    const schemaEntry = this.registerDeduplicatedSchema(cloned);
    this.initialSchemaCid = schemaEntry.schemaCid;

    const rows = new Map<string, Map<string, StoreRow>>();
    for (const typeName of Object.keys(cloned.objectTypes)) {
      rows.set(typeName, new Map());
    }

    this.branches.set(this.defaultBranch, {
      headCommitCid: null,
      basePackCid: null,
      baseManifestCid: null,
      baseCommitCid: null,
      schemaCid: schemaEntry.schemaCid,
      seq: 0,
      epoch: 0n,
      rows,
      links: new Map(),
      deltaChain: [],
    });
  }

  private registerDeduplicatedSchema(model: OntologyModel): DeduplicatedSchemaEntry {
    const desc = schemaDescriptorFromOntologyModel(model);
    const reg = this.commitDag.registerSchema(desc);
    const existing = this.schemasByCid.get(reg.cid);
    if (existing) return existing;
    const rawBytes = this.commitDag.blocks.get(reg.cid)!;
    const entry: DeduplicatedSchemaEntry = {
      schemaCid: reg.cid,
      descriptor: reg.normalized,
      model: cloneModel(model),
      rawBytes,
    };
    this.schemasByCid.set(reg.cid, entry);
    return entry;
  }

  private requireBranch(branch: string): EngineBranchState {
    const st = this.branches.get(branch);
    if (!st) {
      throw new SnapshotV2Error(':store/branch-not-found', `unknown branch "${branch}"`);
    }
    return st;
  }

  get model(): OntologyModel {
    return this.getBranchModel(this.defaultBranch);
  }

  get seq(): number {
    return this.requireBranch(this.defaultBranch).seq;
  }

  getBranchModel(branch = this.defaultBranch): OntologyModel {
    const st = this.requireBranch(branch);
    return this.schemasByCid.get(st.schemaCid)!.model;
  }

  getBranchHead(branch = this.defaultBranch): string | null {
    return this.requireBranch(branch).headCommitCid;
  }

  getBranchSchemaCid(branch = this.defaultBranch): string {
    return this.requireBranch(branch).schemaCid;
  }

  getBranchBasePack(branch = this.defaultBranch): BasePackRecord | null {
    const cid = this.requireBranch(branch).basePackCid;
    return cid ? (this.basePacksByCid.get(cid) ?? null) : null;
  }

  getBranchDeltaChain(branch = this.defaultBranch): readonly DeltaPackRecord[] {
    return this.requireBranch(branch).deltaChain;
  }

  listBranches(): string[] {
    return [...this.branches.keys()].sort(compareLexUtf8);
  }

  getTelemetry(): WriteEngineTelemetry {
    return {
      totalCommits: this.totalCommits,
      totalEditsApplied: this.totalEditsApplied,
      totalLogicalDeltaBytes: this.totalLogicalDeltaBytes,
      totalDeltaPackBytes: this.totalDeltaPackBytes,
      totalCompactions: this.totalCompactions,
      totalCompactedBaseBytes: this.totalCompactedBaseBytes,
      distinctSchemaCount: this.schemasByCid.size,
      activeBasePacks: this.basePacksByCid.size,
      activeDeltaPacks: this.deltaPacksByCid.size,
    };
  }

  get(objectType: string, pk: StorePrimaryKey, branch = this.defaultBranch): StoreRow | undefined {
    const st = this.requireBranch(branch);
    const model = this.schemasByCid.get(st.schemaCid)!.model;
    getObjectTypeOrThrow(model, objectType);
    const normPk = extractPrimaryKey(model, objectType, pk);
    const found = st.rows.get(objectType)?.get(pkStringKey(normPk));
    return found ? cloneRow(found) : undefined;
  }

  all(objectType: string, branch = this.defaultBranch): StoreRow[] {
    const st = this.requireBranch(branch);
    const model = this.schemasByCid.get(st.schemaCid)!.model;
    getObjectTypeOrThrow(model, objectType);
    const map = st.rows.get(objectType);
    if (!map) return [];
    return [...map.keys()].sort(compareLexUtf8).map((k) => cloneRow(map.get(k)!));
  }

  links(linkType?: string, branch = this.defaultBranch): StoreLinkRecord[] {
    const st = this.requireBranch(branch);
    const list = [...st.links.values()];
    const filtered = linkType ? list.filter((l) => l.linkType === linkType) : list;
    return filtered.sort((a, b) => compareLexUtf8(linkMapKey(a), linkMapKey(b))).map((l) => ({ ...l }));
  }

  count(branch = this.defaultBranch): number {
    const st = this.requireBranch(branch);
    let total = 0;
    for (const m of st.rows.values()) total += m.size;
    return total;
  }

  /** Compute canonical SHA-256 state hash for bit-identical equivalence checks. */
  computeCanonicalStateHash(branch = this.defaultBranch): string {
    const st = this.requireBranch(branch);
    const model = this.schemasByCid.get(st.schemaCid)!.model;
    return computeCanonicalRowsStateHash(model, st.rows, [...st.links.values()]);
  }

  exportLegacyObjectsSnapshot(branch = this.defaultBranch): LegacyObjectsSnapshot {
    const st = this.requireBranch(branch);
    const model = this.schemasByCid.get(st.schemaCid)!.model;
    const objects: StoreRows = {};
    for (const tName of Object.keys(model.objectTypes).sort(compareLexUtf8)) {
      const m = st.rows.get(tName);
      objects[tName] = m ? [...m.keys()].sort(compareLexUtf8).map((k) => cloneRow(m.get(k)!)) : [];
    }
    return {
      ontology: model.id,
      source: model.source?.sha256 ?? null,
      seq: st.seq,
      objects,
    };
  }

  /** Open an async bounded delta-chain read overlay over the branch's current base + delta packs. */
  async openOverlayReader(branch = this.defaultBranch): Promise<DeltaChainOverlayReader> {
    const st = this.requireBranch(branch);
    const model = this.schemasByCid.get(st.schemaCid)!.model;
    const basePack = st.basePackCid ? (this.basePacksByCid.get(st.basePackCid)?.archiveBytes ?? null) : null;
    const deltaPacks = st.deltaChain.map((d) => d.packBytes);
    return DeltaChainOverlayReader.open({
      model,
      baseSource: basePack,
      deltaSources: deltaPacks,
      compression: this.compression,
    });
  }

  /** Create a new branch starting from `fromBranch` (default: defaultBranch). */
  createBranch(name: string, fromBranch = this.defaultBranch): void {
    if (!name || typeof name !== 'string') {
      throw new SnapshotV2Error(':store/invalid-branch', 'branch name must be non-empty');
    }
    if (this.branches.has(name)) {
      throw new SnapshotV2Error(':store/branch-exists', `branch "${name}" already exists`);
    }
    const src = this.requireBranch(fromBranch);
    const rowsCopy = new Map<string, Map<string, StoreRow>>();
    for (const [tName, tMap] of src.rows.entries()) {
      const m = new Map<string, StoreRow>();
      for (const [k, v] of tMap.entries()) m.set(k, cloneRow(v));
      rowsCopy.set(tName, m);
    }
    const linksCopy = new Map<string, StoreLinkRecord>();
    for (const [k, v] of src.links.entries()) linksCopy.set(k, { ...v });

    this.branches.set(name, {
      headCommitCid: src.headCommitCid,
      basePackCid: src.basePackCid,
      baseManifestCid: src.baseManifestCid,
      baseCommitCid: src.baseCommitCid,
      schemaCid: src.schemaCid,
      seq: src.seq,
      epoch: src.epoch,
      rows: rowsCopy,
      links: linksCopy,
      deltaChain: [...src.deltaChain],
    });
  }

  /**
   * Apply edits atomically on the default branch in `O(Δ)` using copy-on-write staging
   * and an incremental CARv2 `0x0401` delta pack.
   */
  commit(edits: readonly StoreEdit[], options: WriteEngineCommitOptions = {}): WriteEngineCommitResult {
    return this.commitOnBranch(this.defaultBranch, edits, options);
  }

  /**
   * Group-commit `B` edit batches (`batchSize = 1 / 16 / 64 / 256`) atomically into a
   * single commit DAG node and single `O(Δ)` delta CARv2 `0x0401` pack.
   */
  commitBatch(
    editBatches: readonly (readonly StoreEdit[])[],
    options: WriteEngineCommitOptions & { readonly branch?: string } = {},
  ): WriteEngineCommitResult {
    const branch = options.branch ?? this.defaultBranch;
    const flatEdits: StoreEdit[] = [];
    for (const batch of editBatches) {
      for (const e of batch) flatEdits.push(e);
    }
    return this.commitOnBranch(branch, flatEdits, {
      ...options,
      batchSize: Math.max(1, editBatches.length),
    });
  }

  /**
   * Apply CRUD edits atomically on `branch` in `O(Δ)`:
   *  - Enforces optimistic `expectedHeadCid` HeadCAS (`:store/head-cas-conflict`) fail-closed.
   *  - Stages ONLY touched rows/links in a copy-on-write overlay (`O(Δ)`, zero `O(N)` map cloning).
   *  - Emits ONE `kotobase.logical-commit/v1` block + ONE `O(Δ)` CARv2 `0x0401` delta pack.
   *  - Triggers automatic tiered compaction via `compactSnapshotPacks` when `deltaChain.length >= maxDeltaChainLength`.
   */
  commitOnBranch(
    branch: string,
    edits: readonly StoreEdit[],
    options: WriteEngineCommitOptions = {},
  ): WriteEngineCommitResult {
    const st = this.requireBranch(branch);
    const model = this.schemasByCid.get(st.schemaCid)!.model;

    // 1. Optimistic HeadCAS concurrency guard (fail-closed)
    if (options.expectedHeadCid !== undefined && st.headCommitCid !== options.expectedHeadCid) {
      throw new SnapshotV2Error(
        ':store/head-cas-conflict',
        `HeadCAS conflict on branch "${branch}": expected ${String(options.expectedHeadCid)}, actual ${String(st.headCommitCid)}`,
      );
    }

    // 2. O(Δ) copy-on-write staging overlay (never clones untouched rows!)
    const stagedRows = new Map<string, Map<string, StoreRow | undefined>>();
    const stagedLinks = new Map<string, StoreLinkRecord | undefined>();

    const readRow = (objectType: string, key: string): StoreRow | undefined => {
      const ov = stagedRows.get(objectType);
      if (ov && ov.has(key)) return ov.get(key);
      return st.rows.get(objectType)?.get(key);
    };
    const writeRow = (objectType: string, key: string, val: StoreRow | undefined): void => {
      let ov = stagedRows.get(objectType);
      if (!ov) {
        ov = new Map();
        stagedRows.set(objectType, ov);
      }
      ov.set(key, val);
    };
    const hasLink = (lk: string): boolean => {
      if (stagedLinks.has(lk)) return stagedLinks.get(lk) !== undefined;
      return st.links.has(lk);
    };

    const changes: StoreChange[] = [];
    const touchedUpserts = new Map<string, Map<string, StoreRow>>();
    const touchedDeletes = new Map<string, Set<StorePrimaryKey>>();
    const linkUpsertMap = new Map<string, StoreLinkRecord>();
    const linkDeleteMap = new Map<string, StoreLinkRecord>();

    const markRowUpsert = (objectType: string, key: string, pk: StorePrimaryKey, row: StoreRow) => {
      let m = touchedUpserts.get(objectType);
      if (!m) {
        m = new Map();
        touchedUpserts.set(objectType, m);
      }
      m.set(key, row);
      const del = touchedDeletes.get(objectType);
      if (del) {
        for (const dpk of del) {
          if (pkStringKey(dpk) === key) del.delete(dpk);
        }
      }
    };

    const markRowDelete = (objectType: string, key: string, pk: StorePrimaryKey) => {
      touchedUpserts.get(objectType)?.delete(key);
      let s = touchedDeletes.get(objectType);
      if (!s) {
        s = new Set();
        touchedDeletes.set(objectType, s);
      }
      s.add(pk);
    };

    for (const edit of edits) {
      if (edit.type === 'addObject') {
        const typeDef = getObjectTypeOrThrow(model, edit.objectType);
        const row = normalizeStoreRow(model, edit.objectType, edit.row, false);
        const pk = row[typeDef.primaryKey] as StorePrimaryKey;
        const k = pkStringKey(pk);
        if (readRow(edit.objectType, k) !== undefined) {
          throw new SnapshotV2Error(':store/object-already-exists', `${edit.objectType}(${String(pk)}) already exists`);
        }
        writeRow(edit.objectType, k, row);
        markRowUpsert(edit.objectType, k, pk, row);
        changes.push({ kind: 'object', objectType: edit.objectType, primaryKey: pk, before: undefined, after: cloneRow(row) });
      } else if (edit.type === 'modifyObject') {
        const typeDef = getObjectTypeOrThrow(model, edit.objectType);
        const pk = extractPrimaryKey(model, edit.objectType, edit.primaryKey);
        const k = pkStringKey(pk);
        const before = readRow(edit.objectType, k);
        if (!before) {
          throw new SnapshotV2Error(':store/object-not-found', `${edit.objectType}(${String(pk)}) not found`);
        }
        const patch = normalizeStoreRow(model, edit.objectType, edit.values, true);
        if (typeDef.primaryKey in patch && pkStringKey(patch[typeDef.primaryKey] as StorePrimaryKey) !== k) {
          throw new SnapshotV2Error(':store/primary-key-immutable', `cannot modify primaryKey on ${edit.objectType}`);
        }
        const after: StoreRow = cloneRow(before);
        for (const [propName, val] of Object.entries(patch)) {
          if (val === null) delete after[propName];
          else after[propName] = val;
        }
        writeRow(edit.objectType, k, after);
        markRowUpsert(edit.objectType, k, pk, after);
        changes.push({ kind: 'object', objectType: edit.objectType, primaryKey: pk, before: cloneRow(before), after: cloneRow(after) });
      } else if (edit.type === 'deleteObject') {
        getObjectTypeOrThrow(model, edit.objectType);
        const pk = extractPrimaryKey(model, edit.objectType, edit.primaryKey);
        const k = pkStringKey(pk);
        const before = readRow(edit.objectType, k);
        if (!before) {
          throw new SnapshotV2Error(':store/object-not-found', `${edit.objectType}(${String(pk)}) not found`);
        }
        writeRow(edit.objectType, k, undefined);
        markRowDelete(edit.objectType, k, pk);
        changes.push({ kind: 'object', objectType: edit.objectType, primaryKey: pk, before: cloneRow(before), after: undefined });

        // Cascade-remove any attached links (both committed and staged)
        const activeLinks = new Map<string, StoreLinkRecord>(st.links);
        for (const [lk, lval] of stagedLinks.entries()) {
          if (lval) activeLinks.set(lk, lval);
          else activeLinks.delete(lk);
        }
        for (const [lk, link] of activeLinks.entries()) {
          if (
            (link.sourceType === edit.objectType && pkStringKey(link.sourcePrimaryKey) === k) ||
            (link.targetType === edit.objectType && pkStringKey(link.targetPrimaryKey) === k)
          ) {
            stagedLinks.set(lk, undefined);
            linkUpsertMap.delete(lk);
            linkDeleteMap.set(lk, link);
            changes.push({
              kind: 'link',
              objectType: link.sourceType,
              primaryKey: link.sourcePrimaryKey,
              before: { ...link },
              after: undefined,
              link,
            });
          }
        }
      } else if (edit.type === 'addLink') {
        getObjectTypeOrThrow(model, edit.sourceType);
        getObjectTypeOrThrow(model, edit.targetType);
        const srcPk = extractPrimaryKey(model, edit.sourceType, edit.sourcePrimaryKey);
        const dstPk = extractPrimaryKey(model, edit.targetType, edit.targetPrimaryKey);
        if (!readRow(edit.sourceType, pkStringKey(srcPk))) {
          throw new SnapshotV2Error(':store/object-not-found', `link source ${edit.sourceType}(${String(srcPk)}) not found`);
        }
        if (!readRow(edit.targetType, pkStringKey(dstPk))) {
          throw new SnapshotV2Error(':store/object-not-found', `link target ${edit.targetType}(${String(dstPk)}) not found`);
        }
        const rec: StoreLinkRecord = {
          linkType: edit.linkType,
          sourceType: edit.sourceType,
          sourcePrimaryKey: srcPk,
          targetType: edit.targetType,
          targetPrimaryKey: dstPk,
        };
        const lk = linkMapKey(rec);
        if (hasLink(lk)) {
          throw new SnapshotV2Error(':store/link-already-exists', `link already exists: ${lk}`);
        }
        stagedLinks.set(lk, rec);
        linkDeleteMap.delete(lk);
        linkUpsertMap.set(lk, rec);
        changes.push({ kind: 'link', objectType: edit.sourceType, primaryKey: srcPk, before: undefined, after: { ...rec }, link: rec });
      } else if (edit.type === 'deleteLink') {
        getObjectTypeOrThrow(model, edit.sourceType);
        getObjectTypeOrThrow(model, edit.targetType);
        const srcPk = extractPrimaryKey(model, edit.sourceType, edit.sourcePrimaryKey);
        const dstPk = extractPrimaryKey(model, edit.targetType, edit.targetPrimaryKey);
        const rec: StoreLinkRecord = {
          linkType: edit.linkType,
          sourceType: edit.sourceType,
          sourcePrimaryKey: srcPk,
          targetType: edit.targetType,
          targetPrimaryKey: dstPk,
        };
        const lk = linkMapKey(rec);
        if (!hasLink(lk)) {
          throw new SnapshotV2Error(':store/link-not-found', `link not found: ${lk}`);
        }
        stagedLinks.set(lk, undefined);
        linkUpsertMap.delete(lk);
        linkDeleteMap.set(lk, rec);
        changes.push({ kind: 'link', objectType: edit.sourceType, primaryKey: srcPk, before: { ...rec }, after: undefined, link: rec });
      }
    }

    if (options.validateOnly) {
      return {
        committed: false,
        validateOnly: true,
        branch,
        seq: st.seq,
        epoch: st.epoch,
        commitCid: st.headCommitCid,
        parentCommitCid: st.headCommitCid,
        deltaPackCid: null,
        deltaManifestCid: null,
        deltaPackBytesLength: 0,
        logicalDeltaBytes: 0,
        deltaChainLength: st.deltaChain.length,
        baseManifestCid: st.baseManifestCid,
        compaction: null,
        changes,
      };
    }

    // 3. Emit O(Δ) logical commit DAG block + O(Δ) delta CARv2 (0x0401) pack
    const parentCommitCid = st.headCommitCid;
    const nextSeq = st.seq + 1;
    const nextEpoch = st.epoch + 1n;
    const datoms = diffChangesToDatoms(model, changes);

    const { commitCid, raw: commitRawBytes } = this.commitDag.createCommitV1({
      parentCid: parentCommitCid,
      epoch: nextEpoch,
      author: options.author,
      timestamp: options.timestamp,
      message: options.message,
      datoms,
      viewRoots: {
        oac_schema_cid: new CidLink(st.schemaCid, ':cid/ontology'),
        ...(st.baseManifestCid
          ? { snapshot_v2_manifest_cid: new CidLink(st.baseManifestCid, ':cid/data-root') }
          : {}),
      },
    });

    const objectUpserts: Record<string, StoreRow[]> = {};
    for (const [tName, m] of [...touchedUpserts.entries()].sort(([a], [b]) => compareLexUtf8(a, b))) {
      if (m.size > 0) {
        objectUpserts[tName] = [...m.keys()].sort(compareLexUtf8).map((k) => cloneRow(m.get(k)!));
      }
    }
    const objectDeletes: Record<string, StorePrimaryKey[]> = {};
    for (const [tName, s] of [...touchedDeletes.entries()].sort(([a], [b]) => compareLexUtf8(a, b))) {
      if (s.size > 0) {
        objectDeletes[tName] = [...s].sort((a, b) => compareLexUtf8(pkStringKey(a), pkStringKey(b)));
      }
    }
    const linkUpserts = [...linkUpsertMap.values()].sort((a, b) => compareLexUtf8(linkMapKey(a), linkMapKey(b)));
    const linkDeletes = [...linkDeleteMap.values()].sort((a, b) => compareLexUtf8(linkMapKey(a), linkMapKey(b)));

    const logicalDeltaBytes = encodeUtf8(
      JSON.stringify({ objectUpserts, objectDeletes, linkUpserts, linkDeletes }),
    ).length;

    const deltaManifest: DeltaPackManifest = {
      schema: DELTA_PACK_SCHEMA,
      ontologyId: model.id,
      branch,
      baseManifestCid: st.baseManifestCid,
      parentCommitCid,
      commitCid,
      schemaCid: st.schemaCid,
      seq: nextSeq,
      epoch: nextEpoch,
      batchSize: options.batchSize ?? 1,
      objectUpserts,
      objectDeletes,
      linkUpserts,
      linkDeletes,
      datomCount: datoms.length,
      logicalDeltaBytes,
    };

    const { deltaManifestCid, packCid, packBytes } = encodeDeltaPackCarV2(deltaManifest, {
      cid: commitCid,
      bytes: commitRawBytes,
    });

    const deltaRecord: DeltaPackRecord = {
      commitCid,
      deltaManifestCid,
      packCid,
      branch,
      parentCommitCid,
      baseManifestCid: st.baseManifestCid,
      schemaCid: st.schemaCid,
      seq: nextSeq,
      epoch: nextEpoch,
      batchSize: deltaManifest.batchSize,
      logicalDeltaBytes,
      packBytes,
      manifest: deltaManifest,
    };

    // 4. Apply ONLY the O(Δ) staged mutations into the live branch tables
    for (const [tName, ov] of stagedRows.entries()) {
      let table = st.rows.get(tName);
      if (!table) {
        table = new Map();
        st.rows.set(tName, table);
      }
      for (const [k, row] of ov.entries()) {
        if (row === undefined) table.delete(k);
        else table.set(k, row);
      }
    }
    for (const [lk, lval] of stagedLinks.entries()) {
      if (lval === undefined) st.links.delete(lk);
      else st.links.set(lk, lval);
    }

    st.headCommitCid = commitCid;
    st.seq = nextSeq;
    st.epoch = nextEpoch;
    st.deltaChain.push(deltaRecord);

    this.deltaPacksByCid.set(packCid, deltaRecord);
    this.commitToDeltaPackCid.set(commitCid, packCid);
    this.commitToSchemaCid.set(commitCid, st.schemaCid);
    this.commitToSeq.set(commitCid, nextSeq);
    if (!this.commitOrder.includes(commitCid)) this.commitOrder.push(commitCid);

    this.totalCommits += 1;
    this.totalEditsApplied += edits.length;
    this.totalLogicalDeltaBytes += logicalDeltaBytes;
    this.totalDeltaPackBytes += packBytes.length;

    // 5. Automatic tiered compaction when deltaChain reaches threshold K
    let compaction: CompactionResult | null = null;
    if (this.autoCompact && !options.deferCompaction && st.deltaChain.length >= this.maxDeltaChainLength) {
      compaction = this.compactBranch(branch);
    }

    return {
      committed: true,
      validateOnly: false,
      branch,
      seq: nextSeq,
      epoch: nextEpoch,
      commitCid,
      parentCommitCid,
      deltaPackCid: packCid,
      deltaManifestCid,
      deltaPackBytesLength: packBytes.length,
      logicalDeltaBytes,
      deltaChainLength: st.deltaChain.length,
      baseManifestCid: st.baseManifestCid,
      compaction,
      changes,
    };
  }

  /**
   * Seal a full canonical `snapshot/v2` base CARv2 `0x0401` pack and compact it through
   * `compactSnapshotPacks` (optionally with Per-Page Zstd compression), resetting the
   * branch's delta chain to `K = 0`.
   */
  compactBranch(
    branch = this.defaultBranch,
    options: { readonly compression?: PageCompressionOptions } = {},
  ): CompactionResult {
    const st = this.requireBranch(branch);
    const model = this.schemasByCid.get(st.schemaCid)!.model;
    const prevBasePackCid = st.basePackCid;
    const compactedDeltaCount = st.deltaChain.length;
    const inputDeltaBytes = st.deltaChain.reduce((acc, d) => acc + d.packBytes.length, 0);

    const { entities, edges } = stateToSnapshotV2Records(model, st.rows, st.links, st.epoch);
    const written = writeSnapshotV2({
      oacSchemaCid: new CidLink(st.schemaCid, ':cid/ontology'),
      entities,
      edges,
      lossDeclarations: this.lossDeclarations,
      profile: this.defaultProfile,
    });

    const effectiveCompression = options.compression ?? this.compression;
    const compacted: CompactedSnapshotPack = compactSnapshotPacks([written.carv2.archiveBytes], {
      rootPolicy: 'latest',
      compression: effectiveCompression,
    });

    const newBaseManifestCid = compacted.receipt.outputRoots[0];
    const newBasePackCid = compacted.receipt.outputPackCid;

    const baseRecord: BasePackRecord = {
      packCid: newBasePackCid,
      manifestCid: newBaseManifestCid,
      commitCid: st.headCommitCid,
      schemaCid: st.schemaCid,
      seq: st.seq,
      epoch: st.epoch,
      compressed: compacted.receipt.compressedBlocks > 0,
      archiveBytes: compacted.archiveBytes,
      compactionReceipt: compacted.receipt,
    };

    this.basePacksByCid.set(newBasePackCid, baseRecord);
    st.basePackCid = newBasePackCid;
    st.baseManifestCid = newBaseManifestCid;
    st.baseCommitCid = st.headCommitCid;
    st.deltaChain = [];

    this.totalCompactions += 1;
    this.totalCompactedBaseBytes += compacted.archiveBytes.length;

    return {
      branch,
      compactedDeltaCount,
      previousBasePackCid: prevBasePackCid,
      newBasePackCid,
      newBaseManifestCid,
      commitCid: st.headCommitCid,
      seq: st.seq,
      inputDeltaBytes,
      outputBaseBytes: compacted.archiveBytes.length,
      receipt: compacted.receipt,
    };
  }

  /**
   * Evolve the ontology schema on `branch` (verifying structural evolution via
   * `CommitDagStore.registerSchemaEvolution` — rejects breaking changes when declared
   * additive, records deduplicated schema once in `schemasByCid`).
   */
  evolveSchemaOnBranch(
    branch: string,
    nextModel: OntologyModel,
    options: {
      readonly expectedHeadCid?: string | null;
      readonly evolutionKind?: SchemaEvolutionKind;
      readonly author?: string;
      readonly timestamp?: string;
      readonly message?: string;
    } = {},
  ): {
    readonly commitCid: string;
    readonly schemaCid: string;
    readonly deltaPackCid: string;
    readonly evolutionKind: SchemaEvolutionKind;
  } {
    const st = this.requireBranch(branch);
    if (options.expectedHeadCid !== undefined && st.headCommitCid !== options.expectedHeadCid) {
      throw new SnapshotV2Error(
        ':store/head-cas-conflict',
        `HeadCAS conflict on schema evolution for branch "${branch}": expected ${String(options.expectedHeadCid)}, actual ${String(st.headCommitCid)}`,
      );
    }

    const nextEntry = this.registerDeduplicatedSchema(nextModel);
    const step = this.commitDag.registerSchemaEvolution(
      st.schemaCid,
      nextEntry.schemaCid,
      options.evolutionKind ?? 'additive',
    );

    // Ensure maps exist for any newly added objectTypes
    for (const tName of Object.keys(nextEntry.model.objectTypes)) {
      if (!st.rows.has(tName)) st.rows.set(tName, new Map());
    }
    // Drop removed objectTypes if a breaking evolution removed them
    for (const existingType of [...st.rows.keys()]) {
      if (!Object.hasOwn(nextEntry.model.objectTypes, existingType)) {
        st.rows.delete(existingType);
      }
    }

    const parentCommitCid = st.headCommitCid;
    const nextSeq = st.seq + 1;
    const nextEpoch = st.epoch + 1n;

    const { commitCid, raw: commitRawBytes } = this.commitDag.createCommitV1({
      parentCid: parentCommitCid,
      epoch: nextEpoch,
      author: options.author,
      timestamp: options.timestamp,
      message: options.message ?? `schema evolution (${step.evolutionKind})`,
      datoms: [],
      viewRoots: {
        oac_schema_cid: new CidLink(nextEntry.schemaCid, ':cid/ontology'),
        schema_evolution_chain: new CidLink(step.stepCid, ':cid/data-root'),
        ...(st.baseManifestCid
          ? { snapshot_v2_manifest_cid: new CidLink(st.baseManifestCid, ':cid/data-root') }
          : {}),
      },
    });

    const deltaManifest: DeltaPackManifest = {
      schema: DELTA_PACK_SCHEMA,
      ontologyId: nextEntry.model.id,
      branch,
      baseManifestCid: st.baseManifestCid,
      parentCommitCid,
      commitCid,
      schemaCid: nextEntry.schemaCid,
      seq: nextSeq,
      epoch: nextEpoch,
      batchSize: 1,
      objectUpserts: {},
      objectDeletes: {},
      linkUpserts: [],
      linkDeletes: [],
      datomCount: 0,
      logicalDeltaBytes: nextEntry.rawBytes.length,
    };

    const { deltaManifestCid, packCid, packBytes } = encodeDeltaPackCarV2(
      deltaManifest,
      { cid: commitCid, bytes: commitRawBytes },
      [{ cid: nextEntry.schemaCid, bytes: nextEntry.rawBytes }],
    );

    const deltaRecord: DeltaPackRecord = {
      commitCid,
      deltaManifestCid,
      packCid,
      branch,
      parentCommitCid,
      baseManifestCid: st.baseManifestCid,
      schemaCid: nextEntry.schemaCid,
      seq: nextSeq,
      epoch: nextEpoch,
      batchSize: 1,
      logicalDeltaBytes: nextEntry.rawBytes.length,
      packBytes,
      manifest: deltaManifest,
    };

    st.headCommitCid = commitCid;
    st.schemaCid = nextEntry.schemaCid;
    st.seq = nextSeq;
    st.epoch = nextEpoch;
    st.deltaChain.push(deltaRecord);

    this.deltaPacksByCid.set(packCid, deltaRecord);
    this.commitToDeltaPackCid.set(commitCid, packCid);
    this.commitToSchemaCid.set(commitCid, nextEntry.schemaCid);
    this.commitToSeq.set(commitCid, nextSeq);
    if (!this.commitOrder.includes(commitCid)) this.commitOrder.push(commitCid);

    this.totalCommits += 1;
    this.totalDeltaPackBytes += packBytes.length;

    return {
      commitCid,
      schemaCid: nextEntry.schemaCid,
      deltaPackCid: packCid,
      evolutionKind: step.evolutionKind,
    };
  }

  /** Export deduplicated persistence metadata (`O(S)` schemas instead of `O(C × Schema)`). */
  exportPersistenceMetadata(): WriteEnginePersistenceSnapshot {
    const branchesObj: Record<string, WriteEngineBranchExport> = {};
    for (const [name, st] of this.branches.entries()) {
      branchesObj[name] = {
        headCommitCid: st.headCommitCid,
        basePackCid: st.basePackCid,
        baseManifestCid: st.baseManifestCid,
        baseCommitCid: st.baseCommitCid,
        schemaCid: st.schemaCid,
        seq: st.seq,
        epoch: st.epoch.toString(),
        deltaPackCids: st.deltaChain.map((d) => d.packCid),
      };
    }

    const schemasObj: Record<string, { descriptor: SchemaDescriptor; model: OntologyModel }> = {};
    for (const [sCid, entry] of this.schemasByCid.entries()) {
      schemasObj[sCid] = {
        descriptor: entry.descriptor,
        model: entry.model,
      };
    }

    const edges: Array<{
      parentSchemaCid: string;
      childSchemaCid: string;
      evolutionKind: SchemaEvolutionKind;
    }> = [];
    for (const list of this.commitDag.schemaEvolutionParents.values()) {
      for (const s of list) {
        edges.push({
          parentSchemaCid: s.parentSchemaCid,
          childSchemaCid: s.childSchemaCid,
          evolutionKind: s.evolutionKind,
        });
      }
    }

    const initialModel = this.schemasByCid.get(this.initialSchemaCid)!.model;
    return {
      ontologyId: initialModel.id,
      defaultBranch: this.defaultBranch,
      maxDeltaChainLength: this.maxDeltaChainLength,
      branches: branchesObj,
      schemasByCid: schemasObj,
      commitOrder: [...this.commitOrder],
      commitToSchemaCid: Object.fromEntries(this.commitToSchemaCid.entries()),
      commitToDeltaPackCid: Object.fromEntries(this.commitToDeltaPackCid.entries()),
      commitToSeq: Object.fromEntries(this.commitToSeq.entries()),
      schemaEvolutionEdges: edges,
    };
  }

  /**
   * Apply a verified decoded delta pack directly onto a branch during crash recovery
   * (idempotent: skips if `delta.commitCid` is already present in `commitDag`).
   */
  replayVerifiedDeltaPack(
    decoded: ReturnType<typeof decodeAndVerifyDeltaPackCarV2>,
    packBytes: Uint8Array,
  ): { applied: boolean; commitCid: string; branch: string } {
    const { manifest, commitCid, commitRawBytes, deltaManifestCid, packCid } = decoded;
    if (this.commitDag.commits.has(commitCid)) {
      return { applied: false, commitCid, branch: manifest.branch };
    }

    // Ingest verified commit block into CommitDagStore
    const commit: LogicalCommit = this.commitDag.ingestVerifiedCommitBlock(commitCid, commitRawBytes);

    let st = this.branches.get(manifest.branch);
    if (!st) {
      const schemaEntry = this.schemasByCid.get(manifest.schemaCid) ?? this.schemasByCid.get(this.initialSchemaCid)!;
      const emptyRows = new Map<string, Map<string, StoreRow>>();
      for (const tName of Object.keys(schemaEntry.model.objectTypes)) emptyRows.set(tName, new Map());
      st = {
        headCommitCid: null,
        basePackCid: null,
        baseManifestCid: manifest.baseManifestCid,
        baseCommitCid: null,
        schemaCid: schemaEntry.schemaCid,
        seq: 0,
        epoch: 0n,
        rows: emptyRows,
        links: new Map(),
        deltaChain: [],
      };
      this.branches.set(manifest.branch, st);
    }

    // Verify parent chain continuity fail-closed
    if (st.headCommitCid !== manifest.parentCommitCid) {
      throw new SnapshotV2Error(
        ':wal/parent-mismatch',
        `WAL replay parent mismatch on branch "${manifest.branch}": branch head ${String(st.headCommitCid)} != delta parent ${String(manifest.parentCommitCid)}`,
      );
    }

    // Update schema if evolved
    if (manifest.schemaCid !== st.schemaCid && this.schemasByCid.has(manifest.schemaCid)) {
      st.schemaCid = manifest.schemaCid;
      const evolvedModel = this.schemasByCid.get(manifest.schemaCid)!.model;
      for (const tName of Object.keys(evolvedModel.objectTypes)) {
        if (!st.rows.has(tName)) st.rows.set(tName, new Map());
      }
      for (const existingType of [...st.rows.keys()]) {
        if (!Object.hasOwn(evolvedModel.objectTypes, existingType)) {
          st.rows.delete(existingType);
        }
      }
    }

    const model = this.schemasByCid.get(st.schemaCid)!.model;

    // Apply object deletes then upserts
    for (const [tName, pks] of Object.entries(manifest.objectDeletes)) {
      const table = st.rows.get(tName);
      if (!table) continue;
      for (const pk of pks) table.delete(pkStringKey(pk));
    }
    for (const [tName, rows] of Object.entries(manifest.objectUpserts)) {
      const typeDef = model.objectTypes[tName];
      if (!typeDef) continue;
      let table = st.rows.get(tName);
      if (!table) {
        table = new Map();
        st.rows.set(tName, table);
      }
      for (const row of rows) {
        const pk = row[typeDef.primaryKey] as StorePrimaryKey;
        table.set(pkStringKey(pk), cloneRow(row));
      }
    }
    for (const link of manifest.linkDeletes) {
      st.links.delete(linkMapKey(link));
    }
    for (const link of manifest.linkUpserts) {
      st.links.set(linkMapKey(link), { ...link });
    }

    const deltaRecord: DeltaPackRecord = {
      commitCid,
      deltaManifestCid,
      packCid,
      branch: manifest.branch,
      parentCommitCid: manifest.parentCommitCid,
      baseManifestCid: manifest.baseManifestCid,
      schemaCid: manifest.schemaCid,
      seq: manifest.seq,
      epoch: commit.epoch,
      batchSize: manifest.batchSize,
      logicalDeltaBytes: manifest.logicalDeltaBytes,
      packBytes: packBytes.slice(),
      manifest,
    };

    st.headCommitCid = commitCid;
    st.seq = manifest.seq;
    st.epoch = commit.epoch;
    st.deltaChain.push(deltaRecord);

    this.deltaPacksByCid.set(packCid, deltaRecord);
    this.commitToDeltaPackCid.set(commitCid, packCid);
    this.commitToSchemaCid.set(commitCid, manifest.schemaCid);
    this.commitToSeq.set(commitCid, manifest.seq);
    if (!this.commitOrder.includes(commitCid)) this.commitOrder.push(commitCid);

    return { applied: true, commitCid, branch: manifest.branch };
  }

  /**
   * Rehydrate verified persisted state (deduplicated schemas, verified base CARv2 packs,
   * historical commit DAG blocks, and verified delta CARv2 packs) into this engine.
   */
  restoreVerifiedState(data: {
    readonly metadata: WriteEnginePersistenceSnapshot;
    readonly schemaRawBytesByCid: ReadonlyMap<string, Uint8Array>;
    readonly basePackBytesByCid: ReadonlyMap<string, Uint8Array>;
    readonly deltaPackBytesByCid: ReadonlyMap<string, Uint8Array>;
    readonly commitBlocksByCid?: ReadonlyMap<string, Uint8Array>;
    readonly branchBaseStates?: ReadonlyMap<
      string,
      { readonly rows: StoreRows; readonly links: readonly StoreLinkRecord[] }
    >;
  }): void {
    // 1. Verify and register every deduplicated schema block
    for (const [sCid, schemaMeta] of Object.entries(data.metadata.schemasByCid)) {
      const raw = data.schemaRawBytesByCid.get(sCid);
      if (!raw) {
        throw new SnapshotV2Error(':block/missing', `missing persisted schema block ${sCid}`);
      }
      verifyBlock(sCid, raw);
      const decoded = decodeCanonicalDagCbor<SchemaDescriptor>(raw);
      this.commitDag.registerSchema(decoded);
      this.schemasByCid.set(sCid, {
        schemaCid: sCid,
        descriptor: decoded,
        model: cloneModel(schemaMeta.model),
        rawBytes: raw.slice(),
      });
    }

    for (const edge of data.metadata.schemaEvolutionEdges) {
      this.commitDag.registerSchemaEvolution(edge.parentSchemaCid, edge.childSchemaCid, edge.evolutionKind);
    }

    // 2. Verify every base CARv2 0x0401 pack fail-closed (every block digest checked)
    this.basePacksByCid.clear();
    for (const [packCid, archiveBytes] of data.basePackBytesByCid.entries()) {
      const computedPackCid = encodeRawBlock(archiveBytes, MH_SHA2_256).cid;
      if (computedPackCid !== packCid) {
        throw new SnapshotV2Error(
          ':block/cid-mismatch',
          `persisted base pack CID mismatch: expected ${packCid}, got ${computedPackCid}`,
        );
      }
      const reader: SnapshotV2Reader = openSnapshotV2(archiveBytes, { compression: this.compression });
      const payloadStart = reader.carv2.dataOffset + reader.carv2.headerFrameLength;
      const payloadLen = reader.carv2.dataSize - reader.carv2.headerFrameLength;
      if (payloadLen > 0) {
        reader.carv2.readContiguousRange(payloadStart, payloadLen, { verify: true });
      }
      this.basePacksByCid.set(packCid, {
        packCid,
        manifestCid: reader.manifestCid,
        commitCid: null,
        schemaCid: reader.manifest.oacSchemaCid.cid,
        seq: 0,
        epoch: 0n,
        compressed: false,
        archiveBytes: archiveBytes.slice(),
        compactionReceipt: null,
      });
    }

    // 3. Reconstruct branches from base state + verified commit DAG + verified delta CARv2 packs
    this.branches.clear();
    this.deltaPacksByCid.clear();
    this.commitToDeltaPackCid.clear();
    this.commitToSchemaCid.clear();
    this.commitToSeq.clear();
    this.commitOrder.length = 0;

    // Decode & verify all present delta packs fail-closed
    const decodedDeltasByPackCid = new Map<string, ReturnType<typeof decodeAndVerifyDeltaPackCarV2>>();
    for (const [packCid, packBytes] of data.deltaPackBytesByCid.entries()) {
      const decoded = decodeAndVerifyDeltaPackCarV2(packBytes, packCid);
      decodedDeltasByPackCid.set(packCid, decoded);
    }

    for (const [bName, bMeta] of Object.entries(data.metadata.branches)) {
      const branchSchema = this.schemasByCid.get(bMeta.schemaCid) ?? this.schemasByCid.get(this.initialSchemaCid)!;
      const rows = new Map<string, Map<string, StoreRow>>();
      for (const tName of Object.keys(branchSchema.model.objectTypes)) {
        rows.set(tName, new Map());
      }
      const links = new Map<string, StoreLinkRecord>();

      const baseState = data.branchBaseStates?.get(bName);
      if (baseState) {
        for (const [tName, list] of Object.entries(baseState.rows)) {
          const typeDef = branchSchema.model.objectTypes[tName];
          if (!typeDef) continue;
          let m = rows.get(tName);
          if (!m) {
            m = new Map();
            rows.set(tName, m);
          }
          for (const row of list) {
            const pk = row[typeDef.primaryKey] as StorePrimaryKey;
            m.set(pkStringKey(pk), cloneRow(row));
          }
        }
        for (const l of baseState.links) {
          links.set(linkMapKey(l), { ...l });
        }
      }

      this.branches.set(bName, {
        headCommitCid: bMeta.baseCommitCid,
        basePackCid: bMeta.basePackCid,
        baseManifestCid: bMeta.baseManifestCid,
        baseCommitCid: bMeta.baseCommitCid,
        schemaCid: bMeta.schemaCid,
        seq: bMeta.baseCommitCid ? (data.metadata.commitToSeq[bMeta.baseCommitCid] ?? 0) : 0,
        epoch: bMeta.baseCommitCid ? BigInt(data.metadata.commitToSeq[bMeta.baseCommitCid] ?? 0) : 0n,
        rows,
        links,
        deltaChain: [],
      });
    }

    // Ingest commits in global causal commitOrder (either from delta pack or verified commit block)
    for (const commitCid of data.metadata.commitOrder) {
      const dPackCid = data.metadata.commitToDeltaPackCid[commitCid];
      const decoded = dPackCid ? decodedDeltasByPackCid.get(dPackCid) : undefined;
      const packBytes = dPackCid ? data.deltaPackBytesByCid.get(dPackCid) : undefined;
      const rawCommitBytes = decoded?.commitRawBytes ?? data.commitBlocksByCid?.get(commitCid);

      if (rawCommitBytes && !this.commitDag.commits.has(commitCid)) {
        this.commitDag.ingestVerifiedCommitBlock(commitCid, rawCommitBytes);
      }
      if (dPackCid) this.commitToDeltaPackCid.set(commitCid, dPackCid);
      const sCid = decoded?.manifest.schemaCid ?? data.metadata.commitToSchemaCid[commitCid];
      if (sCid) this.commitToSchemaCid.set(commitCid, sCid);
      const seqVal = decoded?.manifest.seq ?? data.metadata.commitToSeq[commitCid];
      if (seqVal !== undefined) this.commitToSeq.set(commitCid, seqVal);
      if (!this.commitOrder.includes(commitCid)) this.commitOrder.push(commitCid);

      if (!decoded || !packBytes || !dPackCid) continue;

      const branchMeta = data.metadata.branches[decoded.manifest.branch];
      const isInActiveDeltaChain = branchMeta?.deltaPackCids.includes(dPackCid) ?? false;

      const deltaRecord: DeltaPackRecord = {
        commitCid,
        deltaManifestCid: decoded.deltaManifestCid,
        packCid: dPackCid,
        branch: decoded.manifest.branch,
        parentCommitCid: decoded.manifest.parentCommitCid,
        baseManifestCid: decoded.manifest.baseManifestCid,
        schemaCid: decoded.manifest.schemaCid,
        seq: decoded.manifest.seq,
        epoch: decoded.manifest.epoch,
        batchSize: decoded.manifest.batchSize,
        logicalDeltaBytes: decoded.manifest.logicalDeltaBytes,
        packBytes: packBytes.slice(),
        manifest: decoded.manifest,
      };
      this.deltaPacksByCid.set(dPackCid, deltaRecord);

      if (isInActiveDeltaChain) {
        const st = this.branches.get(decoded.manifest.branch);
        if (st) {
          const model = this.schemasByCid.get(decoded.manifest.schemaCid)?.model ?? this.schemasByCid.get(st.schemaCid)!.model;
          st.schemaCid = decoded.manifest.schemaCid;
          for (const tName of Object.keys(model.objectTypes)) {
            if (!st.rows.has(tName)) st.rows.set(tName, new Map());
          }
          for (const [tName, pks] of Object.entries(decoded.manifest.objectDeletes)) {
            const table = st.rows.get(tName);
            if (table) {
              for (const pk of pks) table.delete(pkStringKey(pk));
            }
          }
          for (const [tName, rows] of Object.entries(decoded.manifest.objectUpserts)) {
            const typeDef = model.objectTypes[tName];
            if (!typeDef) continue;
            let table = st.rows.get(tName);
            if (!table) {
              table = new Map();
              st.rows.set(tName, table);
            }
            for (const row of rows) {
              table.set(pkStringKey(row[typeDef.primaryKey] as StorePrimaryKey), cloneRow(row));
            }
          }
          for (const l of decoded.manifest.linkDeletes) st.links.delete(linkMapKey(l));
          for (const l of decoded.manifest.linkUpserts) st.links.set(linkMapKey(l), { ...l });
          st.headCommitCid = commitCid;
          st.seq = decoded.manifest.seq;
          st.epoch = decoded.manifest.epoch;
          st.deltaChain.push(deltaRecord);
        }
      }
    }

    // Reconcile final branch head/seq/epoch metadata
    for (const [bName, bMeta] of Object.entries(data.metadata.branches)) {
      const st = this.branches.get(bName)!;
      st.headCommitCid = bMeta.headCommitCid;
      st.seq = bMeta.seq;
      st.epoch = BigInt(bMeta.epoch);
      st.schemaCid = bMeta.schemaCid;
    }
  }
}

// ── Group-Commit Coordinator (`batchSize = 1 / 16 / 64 / 256`) ───────────────

export interface GroupCommitOptions {
  readonly batchSize: GroupCommitBatchSize;
  readonly branch?: string;
}

/**
 * Runtime-neutral Group-Commit Coordinator that buffers incoming mutation batches
 * up to `batchSize` (`1 | 16 | 64 | 256`) and flushes them as a single atomic `O(Δ)`
 * commit + delta CARv2 pack.
 */
export class GroupCommitCoordinator {
  private readonly engine: SnapshotV2WriteEngine;
  readonly batchSize: number;
  readonly branch: string;
  private pending: (readonly StoreEdit[])[] = [];

  constructor(engine: SnapshotV2WriteEngine, options: GroupCommitOptions) {
    if (!Number.isInteger(options.batchSize) || options.batchSize < 1) {
      throw new SnapshotV2Error(':store/invalid-batch-size', `batchSize must be >= 1, got ${String(options.batchSize)}`);
    }
    this.engine = engine;
    this.batchSize = options.batchSize;
    this.branch = options.branch ?? engine.defaultBranch;
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  /** Enqueue one transaction's edits; auto-flushes when `pending.length >= batchSize`. */
  enqueue(
    edits: readonly StoreEdit[],
    options: WriteEngineCommitOptions = {},
  ): WriteEngineCommitResult | null {
    this.pending.push(edits);
    if (this.pending.length >= this.batchSize) {
      return this.flush(options);
    }
    return null;
  }

  /** Flush all queued edits as a single atomic group commit. */
  flush(options: WriteEngineCommitOptions = {}): WriteEngineCommitResult | null {
    if (this.pending.length === 0) return null;
    const batches = this.pending;
    this.pending = [];
    return this.engine.commitBatch(batches, {
      ...options,
      branch: this.branch,
    });
  }
}

// Re-export convenience types & canonical DAG-CBOR helper for callers
export { encodeCanonicalDagCbor };
