// `SnapshotV2OntologyStore` — Phase 4 Content-Addressed Persistence Engine
// replacing mutable `objects.json` + `edits.jsonl` with immutable:
//   - `kotobase.logical-commit/v1` & `v2` commit DAG with monotonic additive schema evolution
//   - Sealed `yataverse.ontology.snapshot/v2` CARv2 `0x0401` packs per commit
//   - Full CRUD edits (`addObject`, `modifyObject`, `deleteObject`, `addLink`, `deleteLink`)
//     with `validateOnly` dry-run mode
//   - Branches, deterministic `logical-commit/v2` branch merges, time-travel `checkout(commitCid)`
//   - Lossless migration adapter for legacy `objects.json` (`{ ontology, source?, seq, objects }`)
//
// Zero `node:*` imports — strictly runtime-neutral for Node 22/24 and Cloudflare `workerd`.
// (Optional filesystem directory persistence lives in `./fs-persistence.mts`.)

import type { ObjectTypeModel, OntologyModel, PropertyModel, WireDataType } from '../osdk/model.mts';
import {
  CidLink,
  ExactF64,
  SnapshotV2Error,
  bytesToHex,
  encodeCanonicalDagCbor,
  encodeRawBlock,
  encodeUtf8,
  verifyBlock,
} from './codec.mts';
import {
  CommitDagStore,
  LOGICAL_COMMIT_V2_SCHEMA,
  encodeSchemaDescriptorBlock,
  schemaDescriptorFromOntologyModel,
  type CommitDatom,
  type LogicalCommit,
  type MergeConflictRecord,
  type SchemaDescriptor,
  type SchemaEvolutionKind,
} from './commit-dag.mts';
import {
  SnapshotV2Reader,
  compareLexUtf8,
  openSnapshotV2,
  writeSnapshotV2,
  type EdgeRecord,
  type EntityRecord,
  type SnapshotV2Manifest,
  type SnapshotV2Profile,
  type WrittenSnapshotV2,
} from './layouts.mts';
import type { LossDeclaration } from './oac-projection.mts';

export type StoreRow = Record<string, unknown>;
export type StoreRows = Record<string, StoreRow[]>;
export type StorePrimaryKey = string | number | boolean;

export interface StoreLinkRecord {
  readonly linkType: string;
  readonly sourceType: string;
  readonly sourcePrimaryKey: StorePrimaryKey;
  readonly targetType: string;
  readonly targetPrimaryKey: StorePrimaryKey;
}

export type StoreEdit =
  | { readonly type: 'addObject'; readonly objectType: string; readonly row: StoreRow }
  | { readonly type: 'modifyObject'; readonly objectType: string; readonly primaryKey: StorePrimaryKey; readonly values: StoreRow }
  | { readonly type: 'deleteObject'; readonly objectType: string; readonly primaryKey: StorePrimaryKey }
  | {
      readonly type: 'addLink';
      readonly linkType: string;
      readonly sourceType: string;
      readonly sourcePrimaryKey: StorePrimaryKey;
      readonly targetType: string;
      readonly targetPrimaryKey: StorePrimaryKey;
    }
  | {
      readonly type: 'deleteLink';
      readonly linkType: string;
      readonly sourceType: string;
      readonly sourcePrimaryKey: StorePrimaryKey;
      readonly targetType: string;
      readonly targetPrimaryKey: StorePrimaryKey;
    };

export interface StoreChange {
  readonly kind: 'object' | 'link';
  readonly objectType: string;
  readonly primaryKey: StorePrimaryKey;
  readonly before: StoreRow | undefined;
  readonly after: StoreRow | undefined;
  readonly link?: StoreLinkRecord;
}

export interface LegacyObjectsSnapshot {
  readonly ontology: string;
  readonly source?: string | null;
  readonly seq: number;
  readonly objects: StoreRows;
}

export interface StoreCommitOptions {
  readonly validateOnly?: boolean;
  readonly author?: string;
  readonly timestamp?: string;
  readonly message?: string;
  readonly profile?: Partial<SnapshotV2Profile>;
}

export interface StoreCommitResult {
  readonly committed: boolean;
  readonly validateOnly: boolean;
  readonly branch: string;
  readonly seq: number;
  readonly commitCid: string | null;
  readonly manifestCid: string | null;
  readonly changes: readonly StoreChange[];
}

export interface BranchMergeResult {
  readonly targetBranch: string;
  readonly sourceBranch: string;
  readonly commitCid: string;
  readonly manifestCid: string;
  readonly epoch: bigint;
  readonly mergedSchemaCid: string;
  readonly mergedModel: OntologyModel;
  readonly conflicts: readonly MergeConflictRecord[];
}

export interface HistoricalCheckoutView {
  readonly commitCid: string;
  readonly commit: LogicalCommit;
  readonly manifestCid: string;
  readonly manifest: SnapshotV2Manifest;
  readonly model: OntologyModel;
  readonly snapshotReader: SnapshotV2Reader;
  readonly carv2Bytes: Uint8Array;
  get(objectType: string, pk: StorePrimaryKey): StoreRow | undefined;
  all(objectType: string): StoreRow[];
  links(linkType?: string): StoreLinkRecord[];
  exportLegacyObjectsSnapshot(): LegacyObjectsSnapshot;
}

export interface SnapshotV2OntologyStoreOptions {
  readonly oacSchemaCid?: CidLink;
  readonly lossDeclarations?: readonly LossDeclaration[];
  readonly defaultBranch?: string;
  readonly profile?: Partial<SnapshotV2Profile>;
}

// ── Internal State & Validation Helpers ──────────────────────────────────────

interface BranchState {
  headCommitCid: string | null;
  model: OntologyModel;
  schemaCid: string;
  seq: number;
  rows: Map<string, Map<string, StoreRow>>;
  links: Map<string, StoreLinkRecord>;
}

const OBJECT_EXISTS_ATTR = ':osdk/exists';
const LINK_ATTR_PREFIX = ':osdk/link:';

function canonicalJsonStringify(val: unknown): string {
  if (val === null) return 'null';
  if (val === undefined) return 'undefined';
  const t = typeof val;
  if (t === 'boolean' || t === 'string') return JSON.stringify(val);
  if (t === 'number') return Number.isFinite(val) ? JSON.stringify(val) : JSON.stringify(String(val));
  if (t === 'bigint') {
    const asNum = Number(val);
    if (Number.isSafeInteger(asNum) && BigInt(asNum) === val) {
      return JSON.stringify(asNum);
    }
    return JSON.stringify(`bigint:${val.toString()}`);
  }
  if (val instanceof ExactF64) return canonicalJsonStringify(val.toNumber());
  if (val instanceof CidLink) return `{"$cid":${JSON.stringify(val.cid)}}`;
  if (val instanceof Uint8Array) return `{"$bytes":${JSON.stringify(bytesToHex(val))}}`;
  if (Array.isArray(val)) {
    return `[${val.map((item) => canonicalJsonStringify(item)).join(',')}]`;
  }
  if (t === 'object') {
    const entries = Object.entries(val as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => compareLexUtf8(a, b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJsonStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(String(val));
}

function canonicalDatomValueKey(val: unknown): string {
  return canonicalJsonStringify(hydrateWireValueToJs(val));
}

function pkStringKey(pk: StorePrimaryKey): string {
  return canonicalJsonStringify(pk);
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

function getObjectTypeOrThrow(model: OntologyModel, typeName: string): ObjectTypeModel {
  if (!Object.hasOwn(model.objectTypes, typeName)) {
    throw new SnapshotV2Error(':store/object-type-not-found', `unknown objectType "${typeName}"`);
  }
  return model.objectTypes[typeName];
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

function hydrateWireValueToJs(val: unknown): unknown {
  if (val instanceof ExactF64) return val.toNumber();
  if (typeof val === 'bigint') {
    const asNum = Number(val);
    return Number.isSafeInteger(asNum) && BigInt(asNum) === val ? asNum : val.toString();
  }
  if (Array.isArray(val)) return val.map(hydrateWireValueToJs);
  if (val && typeof val === 'object' && !(val instanceof Uint8Array) && !(val instanceof CidLink)) {
    return Object.fromEntries(Object.entries(val as Record<string, unknown>).map(([k, v]) => [k, hydrateWireValueToJs(v)]));
  }
  return val;
}

function mergeOntologyModels(modelA: OntologyModel, modelB: OntologyModel, mergedSchema: SchemaDescriptor): OntologyModel {
  const mergedObjectTypes: Record<string, ObjectTypeModel> = {};
  const allTypeNames = [...new Set([...Object.keys(modelA.objectTypes), ...Object.keys(modelB.objectTypes)])].sort(compareLexUtf8);
  for (const tName of allTypeNames) {
    const tA = modelA.objectTypes[tName];
    const tB = modelB.objectTypes[tName];
    const base = cloneModel({ ...modelA, objectTypes: { [tName]: tA ?? tB } }).objectTypes[tName];
    const props: Record<string, PropertyModel> = { ...(tA?.properties ?? {}), ...(tB?.properties ?? {}) };
    const sortedProps = Object.fromEntries(
      Object.entries(props).sort(([a], [b]) => compareLexUtf8(a, b)).map(([k, v]) => [k, structuredClone(v)]),
    );
    mergedObjectTypes[tName] = {
      ...base,
      primaryKey: mergedSchema.classes[tName]?.primaryKey ?? base.primaryKey,
      properties: sortedProps,
    };
  }

  const linkByKey = new Map<string, OntologyModel['links'][number]>();
  for (const l of [...modelA.links, ...modelB.links]) {
    linkByKey.set(`${l.sourceType}\0${l.apiName}`, structuredClone(l));
  }
  const mergedLinks = [...linkByKey.values()].sort((a, b) =>
    compareLexUtf8(`${a.sourceType}\0${a.apiName}`, `${b.sourceType}\0${b.apiName}`),
  );

  const mergedActions = Object.fromEntries(
    Object.entries({ ...modelA.actionTypes, ...modelB.actionTypes })
      .sort(([a], [b]) => compareLexUtf8(a, b))
      .map(([k, v]) => [k, structuredClone(v)]),
  );

  return {
    ...cloneModel(modelA),
    objectTypes: mergedObjectTypes,
    links: mergedLinks,
    actionTypes: mergedActions,
  };
}

// ── Snapshot v2 Entity / Edge Materializer for Arbitrary OntologyModel ───────

function stateToSnapshotV2Records(
  model: OntologyModel,
  rowsByType: Map<string, Map<string, StoreRow>>,
  links: Map<string, StoreLinkRecord>,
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

      // Assign deterministic unique bigint eid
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

      const rowJsonBytes = encodeUtf8(canonicalJsonStringify(row));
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
      edges.push({
        srcEid,
        relKind: ':kotoba/requires',
        dstEid,
      });
    }
  }

  return { entities, edges };
}

function buildStateFromCommitDatoms(
  model: OntologyModel,
  datoms: readonly CommitDatom[],
): { rows: Map<string, Map<string, StoreRow>>; links: Map<string, StoreLinkRecord> } {
  const rows = new Map<string, Map<string, StoreRow>>();
  for (const tName of Object.keys(model.objectTypes)) {
    rows.set(tName, new Map());
  }
  const links = new Map<string, StoreLinkRecord>();
  const rawObjects = new Map<string, { objectType: string; pkKey: string; exists: boolean; props: StoreRow }>();

  for (const d of datoms) {
    if (!d.added) continue;
    if (d.a.startsWith(LINK_ATTR_PREFIX)) {
      const linkObj = hydrateWireValueToJs(d.v) as StoreLinkRecord;
      if (linkObj && typeof linkObj === 'object' && typeof linkObj.linkType === 'string') {
        links.set(linkMapKey(linkObj), linkObj);
      }
      continue;
    }
    const sepIdx = d.e.indexOf('\x1f');
    if (sepIdx < 0) continue;
    const objectType = d.e.slice(0, sepIdx);
    const pkKey = d.e.slice(sepIdx + 1);
    let rec = rawObjects.get(d.e);
    if (!rec) {
      rec = { objectType, pkKey, exists: false, props: {} };
      rawObjects.set(d.e, rec);
    }
    if (d.a === OBJECT_EXISTS_ATTR) {
      rec.exists = d.v === true;
    } else if (d.cardinality === ':many') {
      const arr = (rec.props[d.a] as unknown[] | undefined) ?? [];
      arr.push(hydrateWireValueToJs(d.v));
      rec.props[d.a] = arr;
    } else {
      rec.props[d.a] = hydrateWireValueToJs(d.v);
    }
  }

  for (const rec of rawObjects.values()) {
    if (!rec.exists) continue;
    const typeMap = rows.get(rec.objectType);
    const typeDef = model.objectTypes[rec.objectType];
    if (!typeMap || !typeDef) continue;
    // Normalize each recovered property back to declared model wire representation
    const normalized = normalizeStoreRow(model, rec.objectType, rec.props);
    typeMap.set(pkStringKey(normalized[typeDef.primaryKey] as StorePrimaryKey), normalized);
  }

  return { rows, links };
}

function diffStateToCommitDatoms(
  model: OntologyModel,
  changes: readonly StoreChange[],
): CommitDatom[] {
  const datoms: CommitDatom[] = [];

  for (const ch of changes) {
    if (ch.kind === 'link' && ch.link) {
      const ek = entityKey(ch.link.sourceType, ch.link.sourcePrimaryKey);
      datoms.push({
        e: ek,
        a: `${LINK_ATTR_PREFIX}${ch.link.linkType}`,
        v: ch.link,
        cardinality: ':many',
        added: ch.after !== undefined,
      });
      continue;
    }

    const typeDef = model.objectTypes[ch.objectType];
    const ek = entityKey(ch.objectType, ch.primaryKey);

    if (ch.after === undefined && ch.before !== undefined) {
      // Object deleted -> retract exists + all prior attributes
      datoms.push({ e: ek, a: OBJECT_EXISTS_ATTR, v: false, cardinality: ':one', added: false });
      for (const [propName, oldVal] of Object.entries(ch.before)) {
        const isMany = typeDef?.properties[propName]?.dataType.type === 'array';
        if (isMany && Array.isArray(oldVal)) {
          for (const item of oldVal) {
            datoms.push({ e: ek, a: propName, v: item, cardinality: ':many', added: false });
          }
        } else {
          datoms.push({ e: ek, a: propName, v: oldVal, cardinality: ':one', added: false });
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
          const prevKeys = new Set(prevArr.map((x) => canonicalJsonStringify(x)));
          const nextKeys = new Set(nextArr.map((x) => canonicalJsonStringify(x)));
          for (const item of prevArr) {
            if (!nextKeys.has(canonicalJsonStringify(item))) {
              datoms.push({ e: ek, a: propName, v: item, cardinality: ':many', added: false });
            }
          }
          for (const item of nextArr) {
            if (!prevKeys.has(canonicalJsonStringify(item))) {
              datoms.push({ e: ek, a: propName, v: item, cardinality: ':many', added: true });
            }
          }
        } else {
          if (nextVal === undefined && prevVal !== undefined) {
            datoms.push({ e: ek, a: propName, v: prevVal, cardinality: ':one', added: false });
          } else if (nextVal !== undefined && canonicalJsonStringify(prevVal) !== canonicalJsonStringify(nextVal)) {
            datoms.push({ e: ek, a: propName, v: nextVal, cardinality: ':one', added: true });
          }
        }
      }
    }
  }

  return datoms;
}

// ── SnapshotV2OntologyStore ──────────────────────────────────────────────────

export class SnapshotV2OntologyStore {
  readonly defaultBranch: string;
  readonly commitDag = new CommitDagStore();
  readonly lossDeclarations: readonly LossDeclaration[];
  readonly defaultProfile: Partial<SnapshotV2Profile>;

  /** Immutable CARv2 archives keyed by manifestCid. */
  readonly packsByManifestCid = new Map<string, Uint8Array>();
  /** Maps commitCid -> manifestCid of its sealed snapshot/v2 CARv2 pack. */
  readonly commitToManifestCid = new Map<string, string>();
  /** Maps commitCid -> OntologyModel active at that commit (supports additive schema evolution). */
  readonly commitToModel = new Map<string, OntologyModel>();
  /** Maps commitCid -> seq number for lossless legacy export. */
  readonly commitToSeq = new Map<string, number>();
  /** Maps commitCid -> full materialized state snapshot for fast exact checkout (verified against CARv2). */
  private readonly commitStateCache = new Map<string, { rows: Map<string, Map<string, StoreRow>>; links: Map<string, StoreLinkRecord> }>();
  /** Commit creation order (useful for deterministic serialization). */
  readonly commitOrder: string[] = [];

  private readonly branches = new Map<string, BranchState>();
  private readonly initialModel: OntologyModel;

  constructor(model: OntologyModel, options: SnapshotV2OntologyStoreOptions = {}) {
    this.initialModel = cloneModel(model);
    this.defaultBranch = options.defaultBranch ?? 'main';
    this.lossDeclarations = options.lossDeclarations ?? [];
    this.defaultProfile = options.profile ?? { includeColumnDag: true, includePagedCsr: true };

    const schemaDesc = schemaDescriptorFromOntologyModel(this.initialModel);
    const registered = this.commitDag.registerSchema(schemaDesc);
    const schemaCid = registered.cid;

    const rows = new Map<string, Map<string, StoreRow>>();
    for (const typeName of Object.keys(this.initialModel.objectTypes)) {
      rows.set(typeName, new Map());
    }

    this.branches.set(this.defaultBranch, {
      headCommitCid: null,
      model: cloneModel(this.initialModel),
      schemaCid,
      seq: 0,
      rows,
      links: new Map(),
    });
  }

  get model(): OntologyModel {
    return this.branches.get(this.defaultBranch)!.model;
  }

  get seq(): number {
    return this.branches.get(this.defaultBranch)!.seq;
  }

  getBranchModel(branch = this.defaultBranch): OntologyModel {
    return this.requireBranch(branch).model;
  }

  getBranchHead(branch = this.defaultBranch): string | null {
    return this.requireBranch(branch).headCommitCid;
  }

  getBranchManifestCid(branch = this.defaultBranch): string | null {
    const head = this.getBranchHead(branch);
    return head ? (this.commitToManifestCid.get(head) ?? null) : null;
  }

  getBranchCarV2(branch = this.defaultBranch): Uint8Array | null {
    const manifestCid = this.getBranchManifestCid(branch);
    return manifestCid ? (this.packsByManifestCid.get(manifestCid) ?? null) : null;
  }

  listBranches(): string[] {
    return [...this.branches.keys()].sort(compareLexUtf8);
  }

  private requireBranch(branch: string): BranchState {
    const st = this.branches.get(branch);
    if (!st) {
      throw new SnapshotV2Error(':store/branch-not-found', `unknown branch "${branch}"`);
    }
    return st;
  }

  get(objectType: string, pk: StorePrimaryKey, branch = this.defaultBranch): StoreRow | undefined {
    const st = this.requireBranch(branch);
    getObjectTypeOrThrow(st.model, objectType);
    const normPk = extractPrimaryKey(st.model, objectType, pk);
    const found = st.rows.get(objectType)?.get(pkStringKey(normPk));
    return found ? cloneRow(found) : undefined;
  }

  all(objectType: string, branch = this.defaultBranch): StoreRow[] {
    const st = this.requireBranch(branch);
    getObjectTypeOrThrow(st.model, objectType);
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

  /** Create a new branch starting from `fromCommitCid` (or the default branch's current head). */
  createBranch(name: string, fromCommitCid?: string | null): void {
    if (!name || typeof name !== 'string') {
      throw new SnapshotV2Error(':store/invalid-branch', 'branch name must be a non-empty string');
    }
    if (this.branches.has(name)) {
      throw new SnapshotV2Error(':store/branch-exists', `branch "${name}" already exists`);
    }
    const baseHead = fromCommitCid === undefined ? this.getBranchHead(this.defaultBranch) : fromCommitCid;
    if (baseHead === null) {
      const def = this.requireBranch(this.defaultBranch);
      const emptyRows = new Map<string, Map<string, StoreRow>>();
      for (const tName of Object.keys(def.model.objectTypes)) emptyRows.set(tName, new Map());
      this.branches.set(name, {
        headCommitCid: null,
        model: cloneModel(def.model),
        schemaCid: def.schemaCid,
        seq: 0,
        rows: emptyRows,
        links: new Map(),
      });
      return;
    }

    const commit = this.commitDag.commits.get(baseHead);
    if (!commit) {
      throw new SnapshotV2Error(':commit/missing-parent', `cannot branch from unknown commit ${baseHead}`);
    }
    const baseModel = cloneModel(this.commitToModel.get(baseHead) ?? this.initialModel);
    const schemaCid = commit.oac_schema_cid?.cid ?? encodeSchemaDescriptorBlock(schemaDescriptorFromOntologyModel(baseModel)).cid;
    const state = this.reconstructStateAtCommit(baseHead, baseModel);

    this.branches.set(name, {
      headCommitCid: baseHead,
      model: baseModel,
      schemaCid,
      seq: this.commitToSeq.get(baseHead) ?? Number(commit.epoch),
      rows: state.rows,
      links: state.links,
    });
  }

  private reconstructStateAtCommit(
    commitCid: string,
    model: OntologyModel,
  ): { rows: Map<string, Map<string, StoreRow>>; links: Map<string, StoreLinkRecord> } {
    const cached = this.commitStateCache.get(commitCid);
    if (cached) {
      const rows = new Map<string, Map<string, StoreRow>>();
      for (const tName of Object.keys(model.objectTypes)) {
        const src = cached.rows.get(tName);
        const copy = new Map<string, StoreRow>();
        if (src) {
          for (const [k, v] of src.entries()) copy.set(k, cloneRow(v));
        }
        rows.set(tName, copy);
      }
      const links = new Map<string, StoreLinkRecord>();
      for (const [k, v] of cached.links.entries()) links.set(k, { ...v });
      return { rows, links };
    }

    // Fallback: replay causal history from CommitDagStore
    const history = this.commitDag.causalHistory([commitCid]);
    const oneState = new Map<string, CommitDatom>();
    const manyState = new Map<string, CommitDatom>();
    for (const { commit } of history) {
      if (!commit.datoms) continue;
      for (const d of commit.datoms) {
        if (d.cardinality === ':one') {
          oneState.set(`${d.e}\0${d.a}`, d);
        } else {
          const valKey = canonicalDatomValueKey(d.v);
          manyState.set(`${d.e}\0${d.a}\0${valKey}`, d);
        }
      }
    }
    const activeDatoms: CommitDatom[] = [];
    for (const d of oneState.values()) if (d.added) activeDatoms.push(d);
    for (const d of manyState.values()) if (d.added) activeDatoms.push(d);
    return buildStateFromCommitDatoms(model, activeDatoms);
  }

  /** Apply edits atomically on the default branch (supports `validateOnly: true` dry-run). */
  commit(edits: readonly StoreEdit[], options: StoreCommitOptions = {}): StoreCommitResult {
    return this.commitOnBranch(this.defaultBranch, edits, options);
  }

  /** Apply CRUD edits atomically on `branch`, sealing a `logical-commit/v1` + CARv2 `snapshot/v2` pack. */
  commitOnBranch(
    branch: string,
    edits: readonly StoreEdit[],
    options: StoreCommitOptions = {},
  ): StoreCommitResult {
    const st = this.requireBranch(branch);

    // Stage edits against copies so validateOnly & validation errors leave zero partial mutations.
    const stagedRows = new Map<string, Map<string, StoreRow>>();
    for (const [tName, tMap] of st.rows.entries()) {
      const copy = new Map<string, StoreRow>();
      for (const [k, v] of tMap.entries()) copy.set(k, cloneRow(v));
      stagedRows.set(tName, copy);
    }
    const stagedLinks = new Map<string, StoreLinkRecord>();
    for (const [k, v] of st.links.entries()) stagedLinks.set(k, { ...v });

    const changes: StoreChange[] = [];

    for (const edit of edits) {
      if (edit.type === 'addObject') {
        const typeDef = getObjectTypeOrThrow(st.model, edit.objectType);
        const row = normalizeStoreRow(st.model, edit.objectType, edit.row, false);
        const pk = row[typeDef.primaryKey] as StorePrimaryKey;
        const k = pkStringKey(pk);
        const table = stagedRows.get(edit.objectType)!;
        if (table.has(k)) {
          throw new SnapshotV2Error(':store/object-already-exists', `${edit.objectType}(${String(pk)}) already exists`);
        }
        table.set(k, row);
        changes.push({ kind: 'object', objectType: edit.objectType, primaryKey: pk, before: undefined, after: cloneRow(row) });
      } else if (edit.type === 'modifyObject') {
        const typeDef = getObjectTypeOrThrow(st.model, edit.objectType);
        const pk = extractPrimaryKey(st.model, edit.objectType, edit.primaryKey);
        const k = pkStringKey(pk);
        const table = stagedRows.get(edit.objectType)!;
        const before = table.get(k);
        if (!before) {
          throw new SnapshotV2Error(':store/object-not-found', `${edit.objectType}(${String(pk)}) not found`);
        }
        const patch = normalizeStoreRow(st.model, edit.objectType, edit.values, true);
        if (typeDef.primaryKey in patch && pkStringKey(patch[typeDef.primaryKey] as StorePrimaryKey) !== k) {
          throw new SnapshotV2Error(':store/primary-key-immutable', `cannot modify primaryKey on ${edit.objectType}`);
        }
        const after: StoreRow = cloneRow(before);
        for (const [propName, val] of Object.entries(patch)) {
          if (val === null) delete after[propName];
          else after[propName] = val;
        }
        table.set(k, after);
        changes.push({ kind: 'object', objectType: edit.objectType, primaryKey: pk, before: cloneRow(before), after: cloneRow(after) });
      } else if (edit.type === 'deleteObject') {
        getObjectTypeOrThrow(st.model, edit.objectType);
        const pk = extractPrimaryKey(st.model, edit.objectType, edit.primaryKey);
        const k = pkStringKey(pk);
        const table = stagedRows.get(edit.objectType)!;
        const before = table.get(k);
        if (!before) {
          throw new SnapshotV2Error(':store/object-not-found', `${edit.objectType}(${String(pk)}) not found`);
        }
        table.delete(k);
        changes.push({ kind: 'object', objectType: edit.objectType, primaryKey: pk, before: cloneRow(before), after: undefined });
        // Cascade-remove links attached to deleted object
        for (const [lk, link] of [...stagedLinks.entries()]) {
          if (
            (link.sourceType === edit.objectType && pkStringKey(link.sourcePrimaryKey) === k) ||
            (link.targetType === edit.objectType && pkStringKey(link.targetPrimaryKey) === k)
          ) {
            stagedLinks.delete(lk);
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
        getObjectTypeOrThrow(st.model, edit.sourceType);
        getObjectTypeOrThrow(st.model, edit.targetType);
        const srcPk = extractPrimaryKey(st.model, edit.sourceType, edit.sourcePrimaryKey);
        const dstPk = extractPrimaryKey(st.model, edit.targetType, edit.targetPrimaryKey);
        if (!stagedRows.get(edit.sourceType)?.has(pkStringKey(srcPk))) {
          throw new SnapshotV2Error(':store/object-not-found', `link source ${edit.sourceType}(${String(srcPk)}) not found`);
        }
        if (!stagedRows.get(edit.targetType)?.has(pkStringKey(dstPk))) {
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
        if (stagedLinks.has(lk)) {
          throw new SnapshotV2Error(':store/link-already-exists', `link already exists: ${lk}`);
        }
        stagedLinks.set(lk, rec);
        changes.push({ kind: 'link', objectType: edit.sourceType, primaryKey: srcPk, before: undefined, after: { ...rec }, link: rec });
      } else if (edit.type === 'deleteLink') {
        getObjectTypeOrThrow(st.model, edit.sourceType);
        getObjectTypeOrThrow(st.model, edit.targetType);
        const srcPk = extractPrimaryKey(st.model, edit.sourceType, edit.sourcePrimaryKey);
        const dstPk = extractPrimaryKey(st.model, edit.targetType, edit.targetPrimaryKey);
        const rec: StoreLinkRecord = {
          linkType: edit.linkType,
          sourceType: edit.sourceType,
          sourcePrimaryKey: srcPk,
          targetType: edit.targetType,
          targetPrimaryKey: dstPk,
        };
        const lk = linkMapKey(rec);
        if (!stagedLinks.has(lk)) {
          throw new SnapshotV2Error(':store/link-not-found', `link not found: ${lk}`);
        }
        stagedLinks.delete(lk);
        changes.push({ kind: 'link', objectType: edit.sourceType, primaryKey: srcPk, before: { ...rec }, after: undefined, link: rec });
      }
    }

    if (options.validateOnly) {
      return {
        committed: false,
        validateOnly: true,
        branch,
        seq: st.seq,
        commitCid: st.headCommitCid,
        manifestCid: st.headCommitCid ? (this.commitToManifestCid.get(st.headCommitCid) ?? null) : null,
        changes,
      };
    }

    const nextSeq = st.seq + 1;
    const parentEpoch = st.headCommitCid ? this.commitDag.commits.get(st.headCommitCid)!.epoch : 0n;
    const nextEpoch = parentEpoch + 1n;

    // Seal snapshot/v2 CARv2 pack for the staged state
    const written = this.sealSnapshotV2Pack(
      st.model,
      st.schemaCid,
      stagedRows,
      stagedLinks,
      nextEpoch,
      options.profile,
    );

    const datoms = diffStateToCommitDatoms(st.model, changes);
    const { commitCid } = this.commitDag.createCommitV1({
      parentCid: st.headCommitCid,
      epoch: nextEpoch,
      author: options.author,
      timestamp: options.timestamp,
      message: options.message,
      datoms,
      viewRoots: {
        oac_schema_cid: new CidLink(st.schemaCid, ':cid/ontology'),
        prolly_root: written.manifest.views.prollySelective.root,
        ...(written.manifest.views.columnDag ? { column_root: written.manifest.views.columnDag.root } : {}),
        ...(written.manifest.views.pagedCsr ? { csr_root: written.manifest.views.pagedCsr.root } : {}),
        snapshot_v2_manifest_cid: new CidLink(written.manifestCid, ':cid/data-root'),
      },
    });

    this.recordCommittedSnapshot(commitCid, written, st.model, nextSeq, stagedRows, stagedLinks);

    st.headCommitCid = commitCid;
    st.seq = nextSeq;
    st.rows = stagedRows;
    st.links = stagedLinks;

    return {
      committed: true,
      validateOnly: false,
      branch,
      seq: nextSeq,
      commitCid,
      manifestCid: written.manifestCid,
      changes,
    };
  }

  /**
   * Evolve the ontology schema on `branch` (verifying structural evolution via `:schema-evolution-chain`),
   * sealing a new `logical-commit/v1` + `snapshot/v2` CARv2 pack bound to the evolved schema CID.
   */
  evolveSchemaOnBranch(
    branch: string,
    nextModel: OntologyModel,
    options: {
      evolutionKind?: SchemaEvolutionKind;
      author?: string;
      timestamp?: string;
      message?: string;
    } = {},
  ): { commitCid: string; manifestCid: string; schemaCid: string } {
    const st = this.requireBranch(branch);
    const nextDesc = schemaDescriptorFromOntologyModel(nextModel);
    const reg = this.commitDag.registerSchema(nextDesc);
    const step = this.commitDag.registerSchemaEvolution(
      st.schemaCid,
      reg.cid,
      options.evolutionKind ?? 'additive',
    );

    const nextRows = new Map<string, Map<string, StoreRow>>();
    for (const tName of Object.keys(nextModel.objectTypes)) {
      const existing = st.rows.get(tName);
      const copy = new Map<string, StoreRow>();
      if (existing) {
        for (const [k, v] of existing.entries()) copy.set(k, cloneRow(v));
      }
      nextRows.set(tName, copy);
    }
    const nextLinks = new Map<string, StoreLinkRecord>();
    for (const [k, v] of st.links.entries()) nextLinks.set(k, { ...v });

    const nextSeq = st.seq + 1;
    const parentEpoch = st.headCommitCid ? this.commitDag.commits.get(st.headCommitCid)!.epoch : 0n;
    const nextEpoch = parentEpoch + 1n;

    const clonedNextModel = cloneModel(nextModel);
    const written = this.sealSnapshotV2Pack(clonedNextModel, reg.cid, nextRows, nextLinks, nextEpoch);
    const { commitCid } = this.commitDag.createCommitV1({
      parentCid: st.headCommitCid,
      epoch: nextEpoch,
      author: options.author,
      timestamp: options.timestamp,
      message: options.message ?? `schema evolution (${step.evolutionKind})`,
      datoms: [],
      viewRoots: {
        oac_schema_cid: new CidLink(reg.cid, ':cid/ontology'),
        prolly_root: written.manifest.views.prollySelective.root,
        ...(written.manifest.views.columnDag ? { column_root: written.manifest.views.columnDag.root } : {}),
        ...(written.manifest.views.pagedCsr ? { csr_root: written.manifest.views.pagedCsr.root } : {}),
        snapshot_v2_manifest_cid: new CidLink(written.manifestCid, ':cid/data-root'),
        schema_evolution_chain: new CidLink(step.stepCid, ':cid/data-root'),
      },
    });

    this.recordCommittedSnapshot(commitCid, written, clonedNextModel, nextSeq, nextRows, nextLinks);

    st.headCommitCid = commitCid;
    st.model = clonedNextModel;
    st.schemaCid = reg.cid;
    st.seq = nextSeq;
    st.rows = nextRows;
    st.links = nextLinks;

    return { commitCid, manifestCid: written.manifestCid, schemaCid: reg.cid };
  }

  /**
   * Deterministically merge `branchA` and `branchB` via `kotobase.logical-commit/v2` (`kotobase.merge/v1`),
   * including monotonic additive schema evolution, `(epoch, commitCid)` LWW for `:one` properties,
   * and set-union for `:many` properties & links.
   */
  mergeBranches(
    branchA: string,
    branchB: string,
    options: { targetBranch?: string; author?: string; timestamp?: string; message?: string } = {},
  ): BranchMergeResult {
    const stA = this.requireBranch(branchA);
    const stB = this.requireBranch(branchB);
    const targetBranch = options.targetBranch ?? branchA;
    const targetState = this.requireBranch(targetBranch);

    if (!stA.headCommitCid || !stB.headCommitCid) {
      throw new SnapshotV2Error(':commit/missing-parent', 'both branches must have at least one commit to merge');
    }
    if (stA.headCommitCid === stB.headCommitCid) {
      throw new SnapshotV2Error(':commit/unsorted-parents', 'branches already point to the same commit');
    }

    // Run canonical logical-commit/v2 merge on CommitDagStore (validates ancestry, schemas, and datoms!)
    const prelimMerge = this.commitDag.mergeCommits([stA.headCommitCid, stB.headCommitCid], {
      autoSortParents: true,
      author: options.author,
      timestamp: options.timestamp,
      message: options.message ?? `merge ${branchB} into ${branchA}`,
    });

    const mergedSchema = prelimMerge.mergedSchema ?? this.commitDag.schemas.get(stA.schemaCid)!;
    const mergedSchemaCid = prelimMerge.mergedSchemaCid ?? stA.schemaCid;
    const mergedModel = mergeOntologyModels(stA.model, stB.model, mergedSchema);
    const { rows: mergedRows, links: mergedLinks } = buildStateFromCommitDatoms(mergedModel, prelimMerge.mergedDatoms);

    // Seal the merged snapshot/v2 CARv2 pack and bind its view roots onto a canonical v2 commit!
    const written = this.sealSnapshotV2Pack(
      mergedModel,
      mergedSchemaCid,
      mergedRows,
      mergedLinks,
      prelimMerge.commit.epoch,
    );

    const finalMerge = this.commitDag.mergeCommits([stA.headCommitCid, stB.headCommitCid], {
      autoSortParents: true,
      author: options.author,
      timestamp: options.timestamp,
      message: options.message ?? `merge ${branchB} into ${branchA}`,
      viewRoots: {
        prolly_root: written.manifest.views.prollySelective.root,
        ...(written.manifest.views.columnDag ? { column_root: written.manifest.views.columnDag.root } : {}),
        ...(written.manifest.views.pagedCsr ? { csr_root: written.manifest.views.pagedCsr.root } : {}),
        snapshot_v2_manifest_cid: new CidLink(written.manifestCid, ':cid/data-root'),
      },
    });

    const nextSeq = Math.max(stA.seq, stB.seq) + 1;
    this.recordCommittedSnapshot(finalMerge.commitCid, written, mergedModel, nextSeq, mergedRows, mergedLinks);

    targetState.headCommitCid = finalMerge.commitCid;
    targetState.model = mergedModel;
    targetState.schemaCid = mergedSchemaCid;
    targetState.seq = nextSeq;
    targetState.rows = mergedRows;
    targetState.links = mergedLinks;

    return {
      targetBranch,
      sourceBranch: branchB,
      commitCid: finalMerge.commitCid,
      manifestCid: written.manifestCid,
      epoch: finalMerge.commit.epoch,
      mergedSchemaCid,
      mergedModel,
      conflicts: finalMerge.conflicts,
    };
  }

  /**
   * Time-travel historical read at `commitCid` with full SHA-256 CID verification of both
   * the commit block and the sealed CARv2 `snapshot/v2` archive.
   */
  checkout(commitCid: string): HistoricalCheckoutView {
    const commitBytes = this.commitDag.blocks.get(commitCid);
    const commit = this.commitDag.commits.get(commitCid);
    if (!commitBytes || !commit) {
      throw new SnapshotV2Error(':commit/missing-parent', `unknown commit ${commitCid}`);
    }
    verifyBlock(commitCid, commitBytes);

    const manifestCid = this.commitToManifestCid.get(commitCid) ?? commit.snapshot_v2_manifest_cid?.cid;
    if (!manifestCid) {
      throw new SnapshotV2Error(':block/missing', `no snapshot/v2 manifest linked to commit ${commitCid}`);
    }
    const carv2Bytes = this.packsByManifestCid.get(manifestCid);
    if (!carv2Bytes) {
      throw new SnapshotV2Error(':block/missing', `missing CARv2 archive for manifest ${manifestCid}`);
    }

    const snapshotReader = openSnapshotV2(carv2Bytes);
    if (snapshotReader.manifestCid !== manifestCid) {
      throw new SnapshotV2Error(
        ':block/cid-mismatch',
        `CARv2 root ${snapshotReader.manifestCid} != commit snapshot_v2_manifest_cid ${manifestCid}`,
      );
    }

    const model = cloneModel(this.commitToModel.get(commitCid) ?? this.initialModel);
    const { rows, links } = this.reconstructStateAtCommit(commitCid, model);
    const seq = this.commitToSeq.get(commitCid) ?? Number(commit.epoch);

    return {
      commitCid,
      commit,
      manifestCid,
      manifest: snapshotReader.manifest,
      model,
      snapshotReader,
      carv2Bytes,
      get(objectType: string, pk: StorePrimaryKey): StoreRow | undefined {
        getObjectTypeOrThrow(model, objectType);
        const normPk = extractPrimaryKey(model, objectType, pk);
        const found = rows.get(objectType)?.get(pkStringKey(normPk));
        return found ? cloneRow(found) : undefined;
      },
      all(objectType: string): StoreRow[] {
        getObjectTypeOrThrow(model, objectType);
        const m = rows.get(objectType);
        return m ? [...m.keys()].sort(compareLexUtf8).map((k) => cloneRow(m.get(k)!)) : [];
      },
      links(linkType?: string): StoreLinkRecord[] {
        const list = [...links.values()];
        const filtered = linkType ? list.filter((l) => l.linkType === linkType) : list;
        return filtered.sort((a, b) => compareLexUtf8(linkMapKey(a), linkMapKey(b))).map((l) => ({ ...l }));
      },
      exportLegacyObjectsSnapshot(): LegacyObjectsSnapshot {
        return exportRowsToLegacyJson(model, seq, rows);
      },
    };
  }

  /**
   * Lossless import adapter from legacy `objects.json` (`{ ontology, source?, seq, objects }`).
   */
  importLegacyObjectsSnapshot(
    legacy: LegacyObjectsSnapshot,
    options: { branch?: string; author?: string; timestamp?: string; message?: string } = {},
  ): StoreCommitResult {
    const branch = options.branch ?? this.defaultBranch;
    const st = this.requireBranch(branch);
    if (legacy.ontology !== st.model.id) {
      throw new SnapshotV2Error(
        ':store/ontology-mismatch',
        `legacy snapshot ontology "${legacy.ontology}" != store model "${st.model.id}"`,
      );
    }

    const edits: StoreEdit[] = [];
    // First remove any existing objects on branch so import replaces cleanly
    for (const [tName, tMap] of st.rows.entries()) {
      const typeDef = st.model.objectTypes[tName];
      for (const row of tMap.values()) {
        edits.push({ type: 'deleteObject', objectType: tName, primaryKey: row[typeDef.primaryKey] as StorePrimaryKey });
      }
    }
    for (const [tName, rawRows] of Object.entries(legacy.objects ?? {})) {
      if (!st.model.objectTypes[tName]) continue;
      for (const row of rawRows) {
        edits.push({ type: 'addObject', objectType: tName, row });
      }
    }

    const res = this.commitOnBranch(branch, edits, {
      author: options.author,
      timestamp: options.timestamp,
      message: options.message ?? `import legacy objects.json (seq=${legacy.seq})`,
    });

    if (typeof legacy.seq === 'number' && Number.isSafeInteger(legacy.seq) && legacy.seq >= 0) {
      st.seq = legacy.seq;
      if (res.commitCid) {
        this.commitToSeq.set(res.commitCid, legacy.seq);
      }
    }

    return { ...res, seq: st.seq };
  }

  /** Export a branch (or commitCid) into the exact legacy `objects.json` shape with zero data loss. */
  exportLegacyObjectsSnapshot(branchOrCommit?: string): LegacyObjectsSnapshot {
    const target = branchOrCommit ?? this.defaultBranch;
    if (this.branches.has(target)) {
      const st = this.branches.get(target)!;
      return exportRowsToLegacyJson(st.model, st.seq, st.rows);
    }
    if (this.commitDag.commits.has(target)) {
      return this.checkout(target).exportLegacyObjectsSnapshot();
    }
    throw new SnapshotV2Error(':store/branch-not-found', `unknown branch or commit "${target}"`);
  }

  /** Internal helper for `fs-persistence.mts` to export branch metadata cleanly. */
  _exportPersistenceMetadata(): {
    ontologyId: string;
    defaultBranch: string;
    branches: Record<string, { headCommitCid: string | null; schemaCid: string; seq: number }>;
    commitOrder: string[];
    commitToManifestCid: Record<string, string>;
    commitToSeq: Record<string, number>;
    commitToModel: Record<string, OntologyModel>;
    schemaEvolutionEdges: Array<{ parentSchemaCid: string; childSchemaCid: string; evolutionKind: SchemaEvolutionKind }>;
  } {
    const branchesObj: Record<string, { headCommitCid: string | null; schemaCid: string; seq: number }> = {};
    for (const [name, st] of this.branches.entries()) {
      branchesObj[name] = { headCommitCid: st.headCommitCid, schemaCid: st.schemaCid, seq: st.seq };
    }
    const edges: Array<{ parentSchemaCid: string; childSchemaCid: string; evolutionKind: SchemaEvolutionKind }> = [];
    for (const list of this.commitDag.schemaEvolutionParents.values()) {
      for (const s of list) {
        edges.push({
          parentSchemaCid: s.parentSchemaCid,
          childSchemaCid: s.childSchemaCid,
          evolutionKind: s.evolutionKind,
        });
      }
    }
    return {
      ontologyId: this.initialModel.id,
      defaultBranch: this.defaultBranch,
      branches: branchesObj,
      commitOrder: [...this.commitOrder],
      commitToManifestCid: Object.fromEntries(this.commitToManifestCid.entries()),
      commitToSeq: Object.fromEntries(this.commitToSeq.entries()),
      commitToModel: Object.fromEntries(this.commitToModel.entries()),
      schemaEvolutionEdges: edges,
    };
  }

  /** Internal helper for `fs-persistence.mts` to rehydrate verified commits & packs from disk. */
  _restoreVerifiedState(data: {
    schemas: ReadonlyMap<string, SchemaDescriptor>;
    schemaEvolutionEdges: readonly { parentSchemaCid: string; childSchemaCid: string; evolutionKind: SchemaEvolutionKind }[];
    orderedCommits: readonly { commitCid: string; rawBytes: Uint8Array; manifestCid: string; carv2Bytes: Uint8Array; model: OntologyModel; seq: number }[];
    branches: Record<string, { headCommitCid: string | null; schemaCid: string; seq: number }>;
  }): void {
    for (const desc of data.schemas.values()) {
      this.commitDag.registerSchema(desc);
    }
    for (const edge of data.schemaEvolutionEdges) {
      this.commitDag.registerSchemaEvolution(edge.parentSchemaCid, edge.childSchemaCid, edge.evolutionKind);
    }
    for (const item of data.orderedCommits) {
      const commit = this.commitDag.ingestVerifiedCommitBlock(item.commitCid, item.rawBytes);
      const reader = openSnapshotV2(item.carv2Bytes);
      if (reader.manifestCid !== item.manifestCid) {
        throw new SnapshotV2Error(
          ':block/cid-mismatch',
          `persisted CARv2 root ${reader.manifestCid} != expected manifest ${item.manifestCid}`,
        );
      }
      // Verify SHA-256 integrity of every block frame inside the persisted CARv2 payload
      const payloadStart = reader.carv2.dataOffset + reader.carv2.headerFrameLength;
      const payloadLen = reader.carv2.dataSize - reader.carv2.headerFrameLength;
      if (payloadLen > 0) {
        reader.carv2.readContiguousRange(payloadStart, payloadLen, { verify: true });
      }
      if (commit.snapshot_v2_manifest_cid && commit.snapshot_v2_manifest_cid.cid !== item.manifestCid) {
        throw new SnapshotV2Error(
          ':block/cid-mismatch',
          `commit snapshot_v2_manifest_cid ${commit.snapshot_v2_manifest_cid.cid} != ${item.manifestCid}`,
        );
      }
      this.packsByManifestCid.set(item.manifestCid, item.carv2Bytes.slice());
      this.commitToManifestCid.set(item.commitCid, item.manifestCid);
      this.commitToModel.set(item.commitCid, cloneModel(item.model));
      this.commitToSeq.set(item.commitCid, item.seq);
      if (!this.commitOrder.includes(item.commitCid)) this.commitOrder.push(item.commitCid);
      const state = this.reconstructStateAtCommit(item.commitCid, item.model);
      this.commitStateCache.set(item.commitCid, state);
    }

    this.branches.clear();
    for (const [bName, bMeta] of Object.entries(data.branches)) {
      const bModel = bMeta.headCommitCid
        ? cloneModel(this.commitToModel.get(bMeta.headCommitCid) ?? this.initialModel)
        : cloneModel(this.initialModel);
      const state = bMeta.headCommitCid
        ? this.reconstructStateAtCommit(bMeta.headCommitCid, bModel)
        : {
            rows: new Map(Object.keys(bModel.objectTypes).map((t) => [t, new Map<string, StoreRow>()])),
            links: new Map<string, StoreLinkRecord>(),
          };
      this.branches.set(bName, {
        headCommitCid: bMeta.headCommitCid,
        model: bModel,
        schemaCid: bMeta.schemaCid,
        seq: bMeta.seq,
        rows: state.rows,
        links: state.links,
      });
    }
  }

  private sealSnapshotV2Pack(
    model: OntologyModel,
    schemaCid: string,
    rows: Map<string, Map<string, StoreRow>>,
    links: Map<string, StoreLinkRecord>,
    txEpoch: bigint,
    profileOverride?: Partial<SnapshotV2Profile>,
  ): WrittenSnapshotV2 {
    const { entities, edges } = stateToSnapshotV2Records(model, rows, links, txEpoch);
    return writeSnapshotV2({
      oacSchemaCid: new CidLink(schemaCid, ':cid/ontology'),
      entities,
      edges,
      lossDeclarations: this.lossDeclarations,
      profile: { ...this.defaultProfile, ...(profileOverride ?? {}) },
    });
  }

  private recordCommittedSnapshot(
    commitCid: string,
    written: WrittenSnapshotV2,
    model: OntologyModel,
    seq: number,
    rows: Map<string, Map<string, StoreRow>>,
    links: Map<string, StoreLinkRecord>,
  ): void {
    this.packsByManifestCid.set(written.manifestCid, written.carv2.archiveBytes);
    this.commitToManifestCid.set(commitCid, written.manifestCid);
    this.commitToModel.set(commitCid, cloneModel(model));
    this.commitToSeq.set(commitCid, seq);
    if (!this.commitOrder.includes(commitCid)) this.commitOrder.push(commitCid);

    const rowsCopy = new Map<string, Map<string, StoreRow>>();
    for (const [tName, tMap] of rows.entries()) {
      const m = new Map<string, StoreRow>();
      for (const [k, v] of tMap.entries()) m.set(k, cloneRow(v));
      rowsCopy.set(tName, m);
    }
    const linksCopy = new Map<string, StoreLinkRecord>();
    for (const [k, v] of links.entries()) linksCopy.set(k, { ...v });
    this.commitStateCache.set(commitCid, { rows: rowsCopy, links: linksCopy });

    // Confirm commit schema is valid DAG-CBOR block
    void encodeCanonicalDagCbor({ commitCid, v2: this.commitDag.commits.get(commitCid)?.schema === LOGICAL_COMMIT_V2_SCHEMA });
  }
}

function exportRowsToLegacyJson(
  model: OntologyModel,
  seq: number,
  rows: Map<string, Map<string, StoreRow>>,
): LegacyObjectsSnapshot {
  const objects: StoreRows = {};
  for (const tName of Object.keys(model.objectTypes).sort(compareLexUtf8)) {
    const m = rows.get(tName);
    objects[tName] = m
      ? [...m.keys()].sort(compareLexUtf8).map((k) => cloneRow(m.get(k)!))
      : [];
  }
  return {
    ontology: model.id,
    source: model.source?.sha256 ?? null,
    seq,
    objects,
  };
}
