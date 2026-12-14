// Drop-in Loopback OSDK Server Persistence Adapter (`persistence: 'snapshot-v2'`)
// wrapping `SnapshotV2OntologyStore` for `src/osdk/server.mts`.
//
// Strictly additive under `src/snapshot-v2/` (zero PR #395 merge conflicts) and
// strictly ZERO `node:*` imports — 100% compatible with Node 22/24 AND Cloudflare `workerd`.

import type { SqlArrowType } from '../ontology-sql-types.mts';
import type { ObjectTypeModel, OntologyModel, WireDataType } from '../osdk/model.mts';
import type { SqlTable } from '../osdk/sql-object-set-tables.mts';
import { SnapshotV2Error } from './codec.mts';
import {
  SnapshotV2OntologyStore,
  type BranchMergeResult,
  type HistoricalCheckoutView,
  type LegacyObjectsSnapshot,
  type SnapshotV2OntologyStoreOptions,
  type StoreChange,
  type StoreCommitOptions,
  type StoreCommitResult,
  type StoreEdit,
  type StoreLinkRecord,
  type StorePrimaryKey,
  type StoreRow,
} from './store-persistence.mts';

export type OsdkEditPlanner = (
  read: (objectType: string, pk: StorePrimaryKey) => StoreRow | undefined,
) => Iterable<StoreEdit>;

export type OsdkChangeListener = (changes: readonly StoreChange[], commit: StoreCommitResult) => void;

export interface OsdkSqlSnapshotView {
  readonly rootCid: string;
  readonly basisCid: string;
  readonly branch: string;
  readonly commitCid: string | null;
  readonly seq: number;
  readonly tables: Map<string, SqlTable>;
  readonly branches: readonly { name: string; headCommitCid: string | null }[];
}

export interface SnapshotV2PersistenceDescriptor {
  readonly persistence: 'snapshot-v2';
  readonly ontologyId: string;
  readonly branch: string;
  readonly seq: number;
  readonly commitCid: string | null;
  readonly basisCid: string | null;
  readonly archiveBytes: number;
}

function wireDataTypeToSqlArrowType(dt: WireDataType): SqlArrowType {
  switch (dt.type) {
    case 'boolean':
      return 'Boolean';
    case 'byte':
    case 'short':
    case 'integer':
      return 'Int32';
    case 'long':
      return 'Int64';
    case 'float':
    case 'double':
      return 'Float64';
    case 'date':
      return 'Date32';
    case 'timestamp':
      return 'Timestamp';
    case 'decimal':
      return {
        type: 'Decimal',
        precision: typeof dt.precision === 'number' ? dt.precision : 18,
        scale: typeof dt.scale === 'number' ? dt.scale : 4,
      };
    case 'vector':
      return {
        type: 'FixedSizeList',
        listSize: typeof dt.dimension === 'number' ? dt.dimension : 128,
        element: 'Float32',
      };
    case 'array':
      return {
        type: 'List',
        element: dt.subType ? wireDataTypeToSqlArrowType(dt.subType as WireDataType) : 'Utf8',
      };
    default:
      return 'Utf8';
  }
}

function buildModelSqlTable(typeDef: ObjectTypeModel, rows: StoreRow[]): SqlTable {
  const pkColumn = typeDef.primaryKey;
  const colNames = Object.keys(typeDef.properties).sort();
  const columnMap = new Map<string, string>();
  const columnTypes = new Map<string, SqlArrowType>();
  for (const col of colNames) {
    columnMap.set(col.toLowerCase(), col);
    columnTypes.set(col, wireDataTypeToSqlArrowType(typeDef.properties[col].dataType));
  }
  const pkIndex = new Map<string, StoreRow>();
  for (const row of rows) {
    pkIndex.set(String(row[pkColumn]), row);
  }
  return {
    name: typeDef.apiName,
    rows,
    columnMap,
    columnTypes,
    tableKind: 'ontology',
    ontologyKind: 'objectType',
    pkColumn,
    pkIndex,
    palantirDeclaredCols: new Set(colNames),
  };
}

/**
 * Drop-in `OntologyStore`-compatible adapter backed by `SnapshotV2OntologyStore`.
 *
 * Designed to plug cleanly into `src/osdk/server.mts` (`persistence: 'snapshot-v2'`)
 * while preserving 100% compatibility with `OntologyModel`, `SqlTable` / `ontology-sql.mts`,
 * dry-run `VALIDATE_ONLY`, immutable CARv2 commits, branching, and time-travel checkout.
 */
export class SnapshotV2OsdkStoreAdapter {
  readonly persistence = 'snapshot-v2' as const;
  readonly store: SnapshotV2OntologyStore;
  private activeBranch: string;
  private readonly listeners = new Set<OsdkChangeListener>();

  constructor(model: OntologyModel, options: SnapshotV2OntologyStoreOptions = {}) {
    this.store = new SnapshotV2OntologyStore(model, options);
    this.activeBranch = this.store.defaultBranch;
  }

  static fromExistingStore(store: SnapshotV2OntologyStore): SnapshotV2OsdkStoreAdapter {
    const adapter = Object.create(SnapshotV2OsdkStoreAdapter.prototype) as SnapshotV2OsdkStoreAdapter;
    Object.defineProperty(adapter, 'persistence', { value: 'snapshot-v2', enumerable: true });
    Object.defineProperty(adapter, 'store', { value: store, enumerable: true });
    adapter.activeBranch = store.defaultBranch;
    Object.defineProperty(adapter, 'listeners', { value: new Set<OsdkChangeListener>(), enumerable: false });
    return adapter;
  }

  get model(): OntologyModel {
    return this.store.getBranchModel(this.activeBranch);
  }

  get seq(): number {
    return this.store.seq;
  }

  get currentBranch(): string {
    return this.activeBranch;
  }

  get headCommitCid(): string | null {
    return this.store.getBranchHead(this.activeBranch);
  }

  get headManifestCid(): string | null {
    return this.store.getBranchManifestCid(this.activeBranch);
  }

  all(objectType: string): StoreRow[] {
    return this.store.all(objectType, this.activeBranch);
  }

  get(objectType: string, pk: StorePrimaryKey): StoreRow | undefined {
    return this.store.get(objectType, pk, this.activeBranch);
  }

  links(linkType?: string): StoreLinkRecord[] {
    return this.store.links(linkType, this.activeBranch);
  }

  primaryKey(objectType: string, rawPk: unknown): StorePrimaryKey {
    const typeDef = this.model.objectTypes[objectType];
    if (!typeDef) {
      throw new SnapshotV2Error(':store/object-type-not-found', `unknown objectType "${objectType}"`);
    }
    const pkProp = typeDef.properties[typeDef.primaryKey];
    if (pkProp.dataType.type === 'integer' || pkProp.dataType.type === 'short' || pkProp.dataType.type === 'byte') {
      const n = typeof rawPk === 'string' && /^-?\d+$/.test(rawPk) ? Number(rawPk) : rawPk;
      if (typeof n !== 'number' || !Number.isSafeInteger(n)) {
        throw new SnapshotV2Error(':store/invalid-primary-key', `invalid integer primaryKey for ${objectType}`);
      }
      return n;
    }
    if (pkProp.dataType.type === 'boolean') {
      if (typeof rawPk !== 'boolean') {
        throw new SnapshotV2Error(':store/invalid-primary-key', `invalid boolean primaryKey for ${objectType}`);
      }
      return rawPk;
    }
    if (typeof rawPk !== 'string' && typeof rawPk !== 'number') {
      throw new SnapshotV2Error(':store/invalid-primary-key', `invalid primaryKey for ${objectType}`);
    }
    return String(rawPk);
  }

  /** Subscribe to committed store changes (mirrors `OntologyStore.subscribe`). */
  subscribe(listener: OsdkChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private resolveEdits(editsOrPlanner: readonly StoreEdit[] | OsdkEditPlanner): StoreEdit[] {
    if (typeof editsOrPlanner !== 'function') {
      return [...editsOrPlanner];
    }
    // Stage reads lazily against current branch state so planners see earlier reads cleanly
    const read = (objectType: string, pk: StorePrimaryKey): StoreRow | undefined => this.store.get(objectType, pk);
    return [...editsOrPlanner(read)];
  }

  /** Dry-run validation (`VALIDATE_ONLY`) without mutating branch state or sealing a commit. */
  validate(editsOrPlanner: readonly StoreEdit[] | OsdkEditPlanner, options: Omit<StoreCommitOptions, 'validateOnly'> = {}): StoreCommitResult {
    const edits = this.resolveEdits(editsOrPlanner);
    return this.store.commitOnBranch(this.activeBranch, edits, { ...options, validateOnly: true });
  }

  /** Commit edits (or planner output) into an immutable CARv2 `0x0401` snapshot + commit DAG node. */
  commit(editsOrPlanner: readonly StoreEdit[] | OsdkEditPlanner, options: StoreCommitOptions = {}): StoreCommitResult {
    const edits = this.resolveEdits(editsOrPlanner);
    const result = this.store.commitOnBranch(this.activeBranch, edits, options);
    if (result.committed && result.changes.length > 0) {
      for (const listener of this.listeners) {
        listener(result.changes, result);
      }
    }
    return result;
  }

  /** Lossless legacy `objects.json` import into an immutable `snapshot/v2` commit. */
  importLegacySnapshot(legacy: LegacyObjectsSnapshot, options: StoreCommitOptions = {}): StoreCommitResult {
    const result = this.store.importLegacyObjectsSnapshot(legacy, options);
    if (result.committed && result.changes.length > 0) {
      for (const listener of this.listeners) {
        listener(result.changes, result);
      }
    }
    return result;
  }

  /** Export legacy `objects.json` representation of current branch state. */
  snapshot(): LegacyObjectsSnapshot {
    return this.store.exportLegacyObjectsSnapshot(this.activeBranch);
  }

  /** Export sealed CARv2 `0x0401` archive bytes for the current (or specified) branch head. */
  exportCarV2(branch?: string): { commitCid: string; manifestCid: string; carv2Bytes: Uint8Array } {
    const b = branch ?? this.activeBranch;
    const commitCid = this.store.getBranchHead(b);
    const manifestCid = this.store.getBranchManifestCid(b);
    const carv2Bytes = this.store.getBranchCarV2(b);
    if (!commitCid || !manifestCid || !carv2Bytes) {
      throw new SnapshotV2Error(':store/empty-branch', `branch "${b}" has no committed snapshot/v2 pack yet`);
    }
    return { commitCid, manifestCid, carv2Bytes };
  }

  /** Time-travel checkout of any historical commit CID with full CID verification. */
  checkout(commitCid: string): HistoricalCheckoutView {
    return this.store.checkout(commitCid);
  }

  createBranch(name: string, fromBranch?: string): void {
    const fromCommit = fromBranch ? this.store.getBranchHead(fromBranch) : this.store.getBranchHead(this.activeBranch);
    this.store.createBranch(name, fromCommit);
  }

  switchBranch(name: string): void {
    if (!this.store.listBranches().includes(name)) {
      throw new SnapshotV2Error(':store/branch-not-found', `unknown branch "${name}"`);
    }
    this.activeBranch = name;
  }

  evolveSchema(nextModel: OntologyModel, options?: StoreCommitOptions) {
    return this.store.evolveSchemaOnBranch(this.activeBranch, nextModel, options);
  }

  mergeBranch(sourceBranch: string, options?: { targetBranch?: string; author?: string; timestamp?: string; message?: string }): BranchMergeResult {
    return this.store.mergeBranches(options?.targetBranch ?? this.activeBranch, sourceBranch, options);
  }

  /**
   * Project the current branch state into `SqlTable`s directly compatible with
   * `executeSql` (`src/ontology-sql.mts`), pinned to `basisCid = headManifestCid`.
   */
  toSqlSnapshot(): OsdkSqlSnapshotView {
    const tables = new Map<string, SqlTable>();
    for (const typeName of Object.keys(this.model.objectTypes).sort()) {
      const typeDef = this.model.objectTypes[typeName];
      const rows = this.store.all(typeName);
      const table = buildModelSqlTable(typeDef, rows);
      tables.set(typeName.toLowerCase(), table);
    }

    // Include explicit relation/link table if links exist
    const allLinks = this.store.links();
    if (allLinks.length > 0 && !tables.has('links')) {
      const linkCols = ['linkType', 'sourceType', 'sourcePrimaryKey', 'targetType', 'targetPrimaryKey'];
      const linkColMap = new Map(linkCols.map((c) => [c.toLowerCase(), c]));
      const linkColTypes = new Map<string, SqlArrowType>(linkCols.map((c) => [c, 'Utf8']));
      tables.set('links', {
        name: 'links',
        rows: allLinks.map((l) => ({
          linkType: l.linkType,
          sourceType: l.sourceType,
          sourcePrimaryKey: String(l.sourcePrimaryKey),
          targetType: l.targetType,
          targetPrimaryKey: String(l.targetPrimaryKey),
        })),
        columnMap: linkColMap,
        columnTypes: linkColTypes,
        tableKind: 'ontology',
        ontologyKind: 'relation',
        pkColumn: null,
        pkIndex: null,
        palantirDeclaredCols: new Set(linkCols),
      });
    }

    const commitCid = this.headCommitCid;
    const basisCid = this.headManifestCid ?? `uncommitted:${this.model.id}:seq:${this.seq}`;
    const branches = this.store.listBranches().map((name) => ({
      name,
      headCommitCid: this.store.getBranchHead(name),
    }));

    return {
      rootCid: basisCid,
      basisCid,
      branch: this.currentBranch,
      commitCid,
      seq: this.seq,
      tables,
      branches,
    };
  }

  persistenceDescriptor(): SnapshotV2PersistenceDescriptor {
    const manifestCid = this.headManifestCid;
    const pack = manifestCid ? this.store.packsByManifestCid.get(manifestCid) : undefined;
    return {
      persistence: 'snapshot-v2',
      ontologyId: this.model.id,
      branch: this.currentBranch,
      seq: this.seq,
      commitCid: this.headCommitCid,
      basisCid: manifestCid,
      archiveBytes: pack ? pack.length : 0,
    };
  }
}

/**
 * Create a map of `SnapshotV2OsdkStoreAdapter`s keyed by ontology `id` / `apiName`
 * for wiring `persistence: 'snapshot-v2'` into `src/osdk/server.mts`.
 */
export function createSnapshotV2OsdkPersistence(
  models: readonly OntologyModel[],
  options: SnapshotV2OntologyStoreOptions = {},
): Map<string, SnapshotV2OsdkStoreAdapter> {
  const stores = new Map<string, SnapshotV2OsdkStoreAdapter>();
  for (const model of models) {
    stores.set(model.id, new SnapshotV2OsdkStoreAdapter(model, options));
  }
  return stores;
}
