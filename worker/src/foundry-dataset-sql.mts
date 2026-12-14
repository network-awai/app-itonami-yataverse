import { createHash } from 'node:crypto';
import { CODEC_DAG_CBOR, SHA2_256, parseCid } from '../../src/cid.mts';
import {
  mergeDatasetOpsMetadata, validateDatasetOpsMetadata,
  type DatasetOpsMetadata,
} from '../../src/foundry-dataset-ops.mts';
import {
  datasetSqlTableKey, isDatasetBranch, isDatasetPath, isDatasetRid, isDatasetTransactionRid, maxDatasetInputs,
  type DatasetSqlReference,
} from '../../src/foundry-dataset-reference.mts';
import { datasetReferenceUuid } from '../../src/foundry-dataset-schema.mts';
import { datasetSqlTable, type DatasetTable } from '../../src/foundry-dataset-tables.mts';
import type { DatasetFileChange } from '../../src/ontology.mts';
import { parseSqlTimestamp } from '../../src/ontology-sql-datetime.mts';
import type { SavedSqlDatasetInput } from '../../src/osdk/saved-sql-execution-state.mts';
import type { SqlTable } from '../../src/osdk/sql-object-set-tables.mts';
import { StoreError } from '../../src/osdk/store.mts';
import type { FileDatasetTable } from './foundry-dataset-file-table.mts';
import type { DatasetFileRange } from './foundry-dataset-files.mts';
import type { DatasetAnchor, FoundryDatasetRevision, ManagedDatasetRecord } from './foundry-dataset-revision-do.mts';

type Reader = { subject: string; clientId?: string };
type Pin = { basisCid: string; table: string };
export const datasetTransactionTypes = ['APPEND', 'UPDATE', 'SNAPSHOT', 'DELETE'] as const;
type TransactionMetadata = {
  createdNanos: bigint;
  fields: { transactionType: typeof datasetTransactionTypes[number]; createdTime: string; closedTime?: string };
};
type TransactionPin = Pin & {
  metadata?: TransactionMetadata;
  parentTransactionRid?: string | null;
  managed?: { rid: string; anchor: DatasetAnchor | null };
};
export type PinnedHead = TransactionPin & { transactionRid: string };
export type EmptyHead = { transactionRid?: undefined; managedEmpty: true; table: string };
export type Head = PinnedHead | EmptyHead;
type Transaction = TransactionPin & { branch: string };
type Resource = {
  rid: string; path: string; parentFolderRid: string; defaultBranch: string; readers?: Reader[]; writers?: Reader[];
  isView?: boolean;
  staticBranches: Set<string>;
  branches: Map<string, Head>; transactions: Map<string, Transaction>;
  ops?: DatasetOpsMetadata;
};
type Snapshot = {
  basisCid: string;
  blocks: Map<string, Uint8Array>;
  datasetTables?: Record<string, DatasetTable>;
  datasetFileChanges?: Record<string, DatasetFileChange[]>;
  accessViewRevision?: string;
};
type ReadView = {
  table?: DatasetTable; fileChanges?: DatasetFileChange[]; branchName: string;
  basisCid: string; tableName: string; endTransactionRid: string;
};
type FileTable = (resource: Resource, view: ReadView, range?: DatasetFileRange) => Promise<FileDatasetTable | undefined>;
type Load = (cid: string) => Promise<Snapshot>;
type ManagedDatasets = {
  published(rid: string): ReturnType<FoundryDatasetRevision['published']>;
  load(dataset: string, transaction: string, cid: string): Promise<Snapshot>;
  getDataset?(rid: string): Promise<ManagedDatasetRecord | null>;
};

const invalidCatalog = () => new StoreError(503, 'UNAVAILABLE', 'DatasetSqlCatalogUnavailable');
const denied = (rid: string) => new StoreError(403, 'PERMISSION_DENIED', 'ReadQueryInputsPermissionDenied', { rids: [rid] });
const invalidSelection = (message: string) => new StoreError(400, 'INVALID_ARGUMENT', 'QueryParseError', { errorMessage: message });
const binding = (pin: Pin) => createHash('sha256').update(JSON.stringify([pin.basisCid, pin.table])).digest('hex');

export { datasetReferenceUuid };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function readPin(value: unknown): Pin {
  if (!record(value) || typeof value.basisCid !== 'string' || value.basisCid.length > 128
      || typeof value.table !== 'string' || !value.table || value.table.length > 128) throw invalidCatalog();
  const cid = parseCid(value.basisCid);
  if (!cid || cid.version !== 1 || cid.codec !== CODEC_DAG_CBOR || cid.hashCode !== SHA2_256) throw invalidCatalog();
  return { basisCid: value.basisCid, table: value.table };
}

const transactionTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,9}))?(?:Z|[+-]\d{2}:\d{2})$/;

function transactionInstant(value: string): bigint {
  const match = transactionTimestamp.exec(value);
  const instant = match && parseSqlTimestamp(value);
  if (!instant) throw invalidCatalog();
  const subMicroseconds = (match[1] ?? '').padEnd(9, '0').slice(6);
  return instant.microsSinceEpoch * 1000n + BigInt(subMicroseconds);
}

function readTransactionMetadata(value: unknown): TransactionMetadata | undefined {
  if (value === undefined) return undefined;
  if (!record(value)) throw invalidCatalog();
  const { createdTime, closedTime } = value;
  const transactionType = datasetTransactionTypes.find(type => type === value.transactionType);
  if (!transactionType || typeof createdTime !== 'string' || (closedTime !== undefined && typeof closedTime !== 'string')
      || (value.status !== undefined && value.status !== 'COMMITTED')) {
    throw invalidCatalog();
  }
  const createdNanos = transactionInstant(createdTime);
  if (closedTime !== undefined && transactionInstant(closedTime) < createdNanos) throw invalidCatalog();
  return { createdNanos, fields: { transactionType, createdTime, closedTime } };
}

function transactionFields(value: Record<string, unknown>) {
  const { parentTransactionRid } = value;
  if (parentTransactionRid !== undefined && parentTransactionRid !== null && !isDatasetTransactionRid(parentTransactionRid)) {
    throw invalidCatalog();
  }
  return { metadata: readTransactionMetadata(value.transactionMetadata), parentTransactionRid };
}

function validateTransactionLineage(transactions: ReadonlyMap<string, Transaction>) {
  const visited = new Set<string>();
  for (const rid of transactions.keys()) {
    const lineage = new Set<string>();
    let current: string | null | undefined = rid;
    while (current && !visited.has(current)) {
      if (lineage.has(current)) throw invalidCatalog();
      lineage.add(current);
      current = transactions.get(current)?.parentTransactionRid;
    }
    for (const entry of lineage) visited.add(entry);
  }
}

function readIdentities(value: unknown): Reader[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw invalidCatalog();
  return value.map(entry => {
    if (!record(entry) || typeof entry.subject !== 'string' || !entry.subject
        || typeof entry.clientId !== 'string' || !entry.clientId) throw invalidCatalog();
    return { subject: entry.subject, clientId: entry.clientId };
  });
}

function readCatalog(encoded: unknown, allowEmpty = false): Map<string, Resource> {
  if (encoded === undefined && allowEmpty) return new Map();
  if (typeof encoded !== 'string') throw invalidCatalog();
  let raw: unknown;
  try { raw = JSON.parse(encoded); }
  catch { throw invalidCatalog(); }
  if (!Array.isArray(raw) || raw.length > 64) throw invalidCatalog();
  const catalog = new Map<string, Resource>();
  for (const item of raw) {
    if (!record(item) || !isDatasetRid(item.rid) || !isDatasetPath(item.path)
        || catalog.has(item.rid) || catalog.has(item.path) || !record(item.branches)) throw invalidCatalog();
    const defaultBranch = item.defaultBranch ?? 'master';
    const parentFolderRid = item.parentFolderRid
      ?? ('ri.compass.yataverse.folder.' + datasetReferenceUuid('folder', item.path.slice(0, item.path.lastIndexOf('/'))));
    if (typeof parentFolderRid !== 'string' || parentFolderRid.length > 128
        || !/^ri\.compass\.[a-zA-Z0-9_-]*\.folder\.[a-zA-Z0-9_-]+$/.test(parentFolderRid)) throw invalidCatalog();
    if (!isDatasetBranch(defaultBranch)) throw invalidCatalog();
    const branches = new Map(Object.entries(item.branches).map(([name, value]) => {
      if (!isDatasetBranch(name) || !record(value)) throw invalidCatalog();
      const pin = readPin(value);
      const transactionRid = value.transactionRid ?? ('ri.foundry.yataverse.transaction.'
        + datasetReferenceUuid('head', item.rid, name, pin.basisCid, pin.table));
      if (!isDatasetTransactionRid(transactionRid)) throw invalidCatalog();
      return [name, { ...pin, transactionRid, ...transactionFields(value) }];
    }));
    if (!branches.has(defaultBranch)) throw invalidCatalog();
    const transactions = new Map<string, Transaction>();
    if (item.transactions !== undefined) {
      if (!record(item.transactions)) throw invalidCatalog();
      for (const [rid, value] of Object.entries(item.transactions)) {
        if (!isDatasetTransactionRid(rid) || !record(value) || !isDatasetBranch(value.branch)
            || !branches.has(value.branch)) throw invalidCatalog();
        transactions.set(rid, {
          ...readPin(value), branch: value.branch, ...transactionFields(value),
        });
      }
    }
    for (const [branch, pin] of branches) {
      const old = transactions.get(pin.transactionRid);
      if (old && (old.branch !== branch || old.basisCid !== pin.basisCid || old.table !== pin.table)) throw invalidCatalog();
      if (old?.metadata && pin.metadata && JSON.stringify(old.metadata.fields) !== JSON.stringify(pin.metadata.fields)) {
        throw invalidCatalog();
      }
      if (old?.parentTransactionRid !== undefined && pin.parentTransactionRid !== undefined
          && old.parentTransactionRid !== pin.parentTransactionRid) throw invalidCatalog();
      transactions.set(pin.transactionRid, {
        basisCid: pin.basisCid, table: pin.table, branch, metadata: pin.metadata ?? old?.metadata,
        parentTransactionRid: pin.parentTransactionRid === undefined ? old?.parentTransactionRid : pin.parentTransactionRid,
      });
    }
    validateTransactionLineage(transactions);
    let ops: DatasetOpsMetadata | undefined;
    if (item.ops !== undefined) {
      try { ops = validateDatasetOpsMetadata(item.ops, defaultBranch); }
      catch { throw invalidCatalog(); }
    }
    const resource: Resource = {
      rid: item.rid, path: item.path, parentFolderRid, defaultBranch,
      readers: readIdentities(item.readers), writers: readIdentities(item.writers),
      staticBranches: new Set(branches.keys()), branches, transactions,
      ...(ops !== undefined ? { ops } : {}),
    };
    catalog.set(item.rid, resource);
    catalog.set(item.path, resource);
  }
  return catalog;
}

function overlayPublication(resource: Resource, published: Awaited<ReturnType<ManagedDatasets['published']>>): Resource {
  if (!published.transactions.length && !published.heads.length
      && !published.branches.length && !published.deletedBranches.length
      && !published.ops) return resource;
  const branches = new Map(resource.branches);
  const transactions = new Map(resource.transactions);
  for (const deleted of published.deletedBranches) branches.delete(deleted);
  for (const { branch, anchor, table, parentTransactionRid, transaction, basisCid } of published.transactions) {
    if (transactions.has(transaction.rid) || transaction.status !== 'COMMITTED') throw invalidCatalog();
    if (anchor !== null) {
      const original = resource.transactions.get(anchor.transactionRid);
      if (!original || anchor.basisCid !== original.basisCid || anchor.table !== original.table) {
        throw invalidCatalog();
      }
    }
    const { rid, transactionType, createdTime, closedTime } = transaction;
    const fields = { transactionType, createdTime, closedTime };
    transactions.set(rid, {
      basisCid, table: anchor?.table ?? table ?? 'files', branch, parentTransactionRid,
      metadata: { createdNanos: transactionInstant(fields.createdTime), fields },
      managed: { anchor, rid },
    });
  }
  for (const managedBranch of published.branches) {
    if (managedBranch.initialTransactionRid === null) {
      branches.set(managedBranch.name, { managedEmpty: true, table: managedBranch.table });
    } else {
      const initial = transactions.get(managedBranch.initialTransactionRid);
      if (!initial) throw invalidCatalog();
      branches.set(managedBranch.name, { ...initial, transactionRid: managedBranch.initialTransactionRid });
    }
  }
  for (const [name, rid] of published.heads) {
    const transaction = transactions.get(rid);
    if (!transaction?.managed || transaction.branch !== name) throw invalidCatalog();
    branches.set(name, { ...transaction, transactionRid: rid });
  }
  const ops = mergeDatasetOpsMetadata(resource.ops, published.ops ?? undefined);
  return { ...resource, branches, transactions, ...(ops !== undefined ? { ops } : {}) };
}

export function foundryDatasetTables(encoded: unknown, reader: Reader, load: Load, managed?: ManagedDatasets, fileTable?: FileTable) {
  const catalog = readCatalog(encoded, Boolean(managed));
  const sources = new Map<string, Promise<Snapshot>>();
  const datasets = new Map<string, Promise<Resource | undefined>>();
  let totalBytes = 0;

  function canRead(resource: Resource) {
    if (resource.readers && !resource.readers.some(entry => entry.subject === reader.subject && entry.clientId === reader.clientId)) {
      throw denied(resource.rid);
    }
  }

  function dynamicResource(record: ManagedDatasetRecord): Resource {
    const owner: Reader = { subject: record.owner.subject, clientId: record.owner.clientId };
    return {
      rid: record.rid,
      path: '/' + record.name,
      parentFolderRid: record.parentFolderRid,
      defaultBranch: record.defaultBranch,
      readers: [owner],
      writers: [owner],
      isView: record.isView,
      staticBranches: new Set(),
      branches: new Map([[record.defaultBranch, { managedEmpty: true, table: 'files' }]]),
      transactions: new Map(),
    };
  }

  async function publishedResource(identifier: string) {
    const staticEntry = catalog.get(identifier);
    if (staticEntry) {
      canRead(staticEntry);
      if (!managed) return staticEntry;
      if (!datasets.has(staticEntry.rid)) {
        datasets.set(staticEntry.rid, managed.published(staticEntry.rid).then(state => overlayPublication(staticEntry, state)));
      }
      return datasets.get(staticEntry.rid)!;
    }
    if (!managed?.getDataset || !isDatasetRid(identifier)) return undefined;
    if (!datasets.has(identifier)) {
      datasets.set(identifier, managed.getDataset(identifier).then(async record => {
        if (!record) return undefined;
        const base = dynamicResource(record);
        canRead(base);
        return overlayPublication(base, await managed.published(record.rid));
      }));
    }
    return datasets.get(identifier)!;
  }

  function selection(resource: Resource, reference: DatasetSqlReference, fallbacks: string[]) {
    if (reference.version) {
      const pin = resource.transactions.get(reference.version);
      return pin && (reference.branch === undefined || pin.branch === reference.branch)
        ? { pin, branch: pin.branch, endTransactionRid: reference.version } : undefined;
    }
    const branch = reference.branch ?? (fallbacks.length
      ? fallbacks.find(name => resource.branches.has(name)) : resource.defaultBranch);
    const pin = branch === undefined ? undefined : resource.branches.get(branch);
    return branch !== undefined && pin && !('managedEmpty' in pin)
      ? { pin, branch, endTransactionRid: pin.transactionRid } : undefined;
  }

  async function readSource(resource: Resource, pin: TransactionPin) {
    const publication = pin.managed;
    if (publication?.anchor) await readSource(resource, publication.anchor);
    const cacheKey = publication ? JSON.stringify([resource.rid, publication.rid, pin.basisCid]) : pin.basisCid;
    if (!sources.has(cacheKey)) {
      const pending = Promise.resolve().then(() => publication
        ? managed!.load(resource.rid, publication.rid, pin.basisCid) : load(pin.basisCid)).then(snapshot => {
        for (const block of snapshot.blocks.values()) totalBytes += block.byteLength;
        if (totalBytes > 16 * 1024 * 1024) throw invalidSelection('Dataset inputs exceed the CAR read limit');
        return snapshot;
      });
      sources.set(cacheKey, pending);
    }
    const snapshot = await sources.get(cacheKey)!.catch(failure => {
      if (failure instanceof StoreError && failure.status === 403) throw denied(resource.rid);
      throw failure;
    });
    if (snapshot.accessViewRevision !== undefined) throw denied(resource.rid);
    return snapshot;
  }

  function sourceTable(snapshot: Snapshot, pin: Pin) {
    return snapshot.datasetTables && Object.hasOwn(snapshot.datasetTables, pin.table) ? snapshot.datasetTables[pin.table] : undefined;
  }

  function view(snapshot: Snapshot, pin: TransactionPin, branchName: string, endTransactionRid: string): ReadView {
    const table = sourceTable(snapshot, pin);
    const fileChanges = snapshot.datasetFileChanges && Object.hasOwn(snapshot.datasetFileChanges, pin.table)
      ? snapshot.datasetFileChanges[pin.table] : undefined;
    if (!table && !fileChanges) throw invalidCatalog();
    return { table, fileChanges, branchName, basisCid: pin.basisCid, tableName: pin.table, endTransactionRid };
  }

  async function tableFromFiles(resource: Resource, selected: ReadView, range?: DatasetFileRange) {
    return fileTable?.(resource, selected, range);
  }

  function sqlFileFailure(resource: Resource, failure: unknown): never {
    if (failure instanceof StoreError && [403, 404, 451].includes(failure.status)) throw denied(resource.rid);
    throw failure;
  }

  async function table(resource: Resource, pin: TransactionPin, branchName: string, endTransactionRid: string) {
    const snapshot = await readSource(resource, pin);
    const selected = view(snapshot, pin, branchName, endTransactionRid);
    if (selected.table) return { snapshot, binding: binding(pin), decode: () => selected.table!, source: undefined };
    const file = await tableFromFiles(resource, selected).catch(failure => sqlFileFailure(resource, failure));
    if (file) return { snapshot, ...file };
    if (pin.managed) throw new StoreError(400, 'INVALID_ARGUMENT', 'DatasetReadNotSupported', { datasetRid: resource.rid });
    throw invalidCatalog();
  }

  return {
    async dataset(rid: string) {
      if (catalog.has(rid) && catalog.get(rid)?.rid !== rid) return undefined;
      return publishedResource(rid);
    },

    tableFromFiles,

    async read(resource: Resource, branchName?: string, transactionRid?: string) {
      const selected = selection(resource, { identifier: resource.rid, branch: branchName, version: transactionRid }, []);
      if (!selected) return undefined;
      const snapshot = await readSource(resource, selected.pin);
      return view(snapshot, selected.pin, selected.branch, selected.endTransactionRid);
    },

    async resolve(references: DatasetSqlReference[], fallbackBranchIds: unknown) {
      if (references.length > maxDatasetInputs) throw invalidSelection('Too many Dataset references');
      const fallbacks = fallbackBranchIds === undefined ? [] : fallbackBranchIds;
      if (!Array.isArray(fallbacks) || !fallbacks.every(isDatasetBranch)) throw invalidSelection('Invalid fallbackBranchIds');
      const tables = new Map<string, SqlTable>();
      const inputs = new Map<string, SavedSqlDatasetInput>();
      let snapshot: Snapshot | undefined;
      for (const reference of references) {
        const resource = await publishedResource(reference.identifier);
        if (!resource) throw invalidSelection('Dataset identifier is not registered');
        const selected = selection(resource, reference, fallbacks);
        if (!selected) throw invalidSelection('Dataset branch or transaction is not registered');
        const loaded = await table(resource, selected.pin, selected.branch, selected.endTransactionRid);
        snapshot ??= loaded.snapshot;
        const key = datasetSqlTableKey(reference);
        tables.set(key, datasetSqlTable(key, await loaded.decode()));
        const input: SavedSqlDatasetInput = {
          rid: resource.rid, branch: selected.branch, version: reference.version, binding: loaded.binding,
          ...(loaded.source ? { source: loaded.source } : {}),
        };
        inputs.set(JSON.stringify(input), input);
      }
      if (!snapshot) throw invalidSelection('Dataset query requires a registered input');
      return { snapshot: { ...snapshot, tables, branches: undefined }, datasetInputs: [...inputs.values()] };
    },

    async authorize(inputs: readonly SavedSqlDatasetInput[]) {
      for (const input of inputs) {
        const resource = await publishedResource(input.rid);
        if (!resource) throw denied(input.rid);
        const selected = selection(resource, { identifier: input.rid, branch: input.branch, version: input.version }, []);
        if (!selected) throw denied(input.rid);
        if (input.source === undefined && binding(selected.pin) !== input.binding) throw denied(input.rid);
        if (input.source === undefined) {
          const snapshot = await readSource(resource, selected.pin);
          if (!sourceTable(snapshot, selected.pin)) throw denied(input.rid);
          continue;
        }
        const snapshot = await readSource(resource, selected.pin).catch(failure => sqlFileFailure(resource, failure));
        const inputView = view(snapshot, selected.pin, selected.branch, selected.endTransactionRid);
        const current = await tableFromFiles(resource, inputView).catch(failure => sqlFileFailure(resource, failure));
        if (!current || current.source !== input.source || current.binding !== input.binding) throw denied(input.rid);
      }
    },
  };
}
