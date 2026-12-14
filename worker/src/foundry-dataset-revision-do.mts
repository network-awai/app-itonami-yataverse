import { DurableObject } from 'cloudflare:workers';
import type { Transaction } from '@osdk/foundry.datasets';
import {
  mergeDatasetOpsMetadata, validateDatasetOpsMetadata,
  type DatasetOpsMetadata,
} from '../../src/foundry-dataset-ops.mts';
import type { FoundryViewBackingDatasetWire, FoundryViewPrimaryKeyWire } from '../../src/foundry-dataset-views.mts';

type Open = Omit<Transaction, 'status' | 'closedTime'> & { status: 'OPEN' };
type Closed = Omit<Transaction, 'status' | 'closedTime'> & { closedTime: string; status: 'ABORTED' | 'COMMITTED' };
export type DatasetAnchor = { transactionRid: string; basisCid: string; table: string };
export type DatasetPredecessor = { anchor: DatasetAnchor | null; table?: string; parentTransactionRid: string | null };
type Draft = DatasetPredecessor & { basisCid: string };
export type ManagedDatasetRecord = {
  rid: string;
  name: string;
  parentFolderRid: string;
  defaultBranch: string;
  owner: { subject: string; clientId?: string };
  createdTime: string;
  isView?: boolean;
};
export type ManagedViewBranchRecord = {
  branch: string;
  backingDatasets: FoundryViewBackingDatasetWire[];
  primaryKey?: FoundryViewPrimaryKeyWire;
};
export type ManagedBranchRecord = {
  name: string;
  initialTransactionRid: string | null;
  anchor: DatasetAnchor | null;
  table: string;
  createdTime: string;
};
export type DatasetTransactionRecord = {
  branch: string;
  owner: string;
  transaction: Open | Closed;
  // Records created before file staging was added have no predecessor or draft.
  predecessor?: DatasetPredecessor;
  draft?: Draft;
};

export type PublishedDatasetTransaction = Draft & { branch: string; transaction: Closed };

export type DatasetSchemaRecord = { versionId: string; envelope: string };
export type DatasetSchemaHead = { branch: string; transactionRid: string; originalTransactionRid: string };
const schemaKey = (view: string, version: string) => 'schema/' + view + '/' + version;

const datasetKey = (rid: string) => 'dataset/' + rid;
const datasetNameKey = (parentFolderRid: string, name: string) => 'name/' + JSON.stringify([parentFolderRid, name]);
const viewBranchKey = (branch: string) => 'view/' + branch;
const lastCreatedMsKey = 'meta/lastCreatedMs';
const branchKey = (name: string) => 'branch/' + name;
const deletedBranchKey = (name: string) => 'deletedBranch/' + name;
const transactionKey = (rid: string) => 'transaction/' + rid;
const openKey = (branch: string) => 'open/' + branch;
const headKey = (branch: string) => 'head/' + branch;
const publishedKey = (rid: string) => 'published/' + rid;
const opsMetadataKey = 'ops/metadata';
const closeTime = (record: DatasetTransactionRecord, now: string) =>
  now < record.transaction.createdTime ? record.transaction.createdTime : now;

function sameAnchor(left: DatasetAnchor | null, right: DatasetAnchor | null) {
  if (left === null && right === null) return true;
  if (left === null || right === null) return false;
  return left.transactionRid === right.transactionRid
    && left.basisCid === right.basisCid
    && left.table === right.table;
}

function samePredecessor(left: DatasetPredecessor, right: DatasetPredecessor) {
  return left.parentTransactionRid === right.parentTransactionRid
    && sameAnchor(left.anchor, right.anchor)
    && (left.anchor?.table ?? left.table ?? 'files') === (right.anchor?.table ?? right.table ?? 'files');
}

async function currentBranchHead(txn: DurableObjectTransaction, branch: string, predecessor: DatasetPredecessor) {
  const head = await txn.get<string>(headKey(branch));
  if (head !== undefined) return head;
  const managed = await txn.get<ManagedBranchRecord>(branchKey(branch));
  if (managed) return managed.initialTransactionRid;
  return predecessor.anchor?.transactionRid ?? null;
}

/** SQLite coordinator shared by requests for one Dataset. */
export class FoundryDatasetRevision extends DurableObject {
  async createDataset(record: ManagedDatasetRecord): Promise<'created' | 'exists'> {
    const dKey = datasetKey(record.rid);
    const nKey = datasetNameKey(record.parentFolderRid, record.name);
    return this.ctx.storage.transaction(async txn => {
      if (await txn.get<string>(nKey) !== undefined) return 'exists' as const;
      if (await txn.get<ManagedDatasetRecord>(dKey) !== undefined) throw new Error('Duplicate Dataset RID');
      await txn.put({ [dKey]: record, [nKey]: record.rid });
      return 'created' as const;
    });
  }

  async getDataset(rid: string): Promise<ManagedDatasetRecord | null> {
    return (await this.ctx.storage.get<ManagedDatasetRecord>(datasetKey(rid))) ?? null;
  }

  async createViewBranch(record: ManagedViewBranchRecord): Promise<'created' | 'exists'> {
    const key = viewBranchKey(record.branch);
    return this.ctx.storage.transaction(async txn => {
      if (await txn.get<ManagedViewBranchRecord>(key) !== undefined) return 'exists' as const;
      await txn.put(key, record);
      return 'created' as const;
    });
  }

  async getViewBranch(branch: string): Promise<ManagedViewBranchRecord | null> {
    return (await this.ctx.storage.get<ManagedViewBranchRecord>(viewBranchKey(branch))) ?? null;
  }

  async putViewBranch(record: ManagedViewBranchRecord): Promise<'stored'> {
    await this.ctx.storage.put(viewBranchKey(record.branch), record);
    return 'stored' as const;
  }

  async addViewPrimaryKey(
    branch: string,
    primaryKey: FoundryViewPrimaryKeyWire,
  ): Promise<ManagedViewBranchRecord | 'missing' | 'exists' | 'no_backing'> {
    const key = viewBranchKey(branch);
    return this.ctx.storage.transaction(async txn => {
      const existing = await txn.get<ManagedViewBranchRecord>(key);
      if (!existing) return 'missing' as const;
      if (existing.primaryKey !== undefined) return 'exists' as const;
      if (existing.backingDatasets.length === 0) return 'no_backing' as const;
      const updated: ManagedViewBranchRecord = { ...existing, primaryKey };
      await txn.put(key, updated);
      return updated;
    });
  }

  async createBranch(branch: ManagedBranchRecord, existingStaticBranches: string[]): Promise<'created' | 'exists'> {
    const bKey = branchKey(branch.name);
    const delKey = deletedBranchKey(branch.name);
    return this.ctx.storage.transaction(async txn => {
      const existing = await txn.get<ManagedBranchRecord>(bKey);
      const deleted = await txn.get<boolean>(delKey);
      if (existing || (existingStaticBranches.includes(branch.name) && !deleted)) {
        return 'exists' as const;
      }
      if (deleted) await txn.delete(delKey);
      await txn.delete(headKey(branch.name));
      await txn.put(bKey, branch);
      return 'created' as const;
    });
  }

  async deleteBranch(name: string, existingStaticBranches: string[]): Promise<'deleted' | 'missing' | 'open'> {
    const bKey = branchKey(name);
    const delKey = deletedBranchKey(name);
    const lock = openKey(name);
    return this.ctx.storage.transaction(async txn => {
      const existing = await txn.get<ManagedBranchRecord>(bKey);
      const deleted = await txn.get<boolean>(delKey);
      const isStatic = existingStaticBranches.includes(name);
      if (!existing && (!isStatic || deleted)) return 'missing' as const;
      if (await txn.get<string>(lock) !== undefined) return 'open' as const;
      await txn.delete([bKey, headKey(name)]);
      if (isStatic) await txn.put(delKey, true);
      return 'deleted' as const;
    });
  }

  async getTransaction(rid: string, owner: string): Promise<DatasetTransactionRecord | null> {
    const record = await this.ctx.storage.get<DatasetTransactionRecord>(transactionKey(rid));
    return record?.owner === owner ? record : null;
  }

  async published(): Promise<{
    heads: [string, string][];
    transactions: PublishedDatasetTransaction[];
    branches: ManagedBranchRecord[];
    deletedBranches: string[];
    ops: DatasetOpsMetadata | null;
  }> {
    return this.ctx.storage.transaction(async txn => {
      const heads = await txn.list<string>({ prefix: 'head/' });
      const transactions = await txn.list<PublishedDatasetTransaction>({ prefix: 'published/' });
      const branches = await txn.list<ManagedBranchRecord>({ prefix: 'branch/' });
      const deleted = await txn.list<boolean>({ prefix: 'deletedBranch/' });
      const ops = (await txn.get<DatasetOpsMetadata>(opsMetadataKey)) ?? null;
      return {
        heads: [...heads].map(([key, rid]) => [key.slice(5), rid]),
        transactions: [...transactions.values()],
        branches: [...branches.values()],
        deletedBranches: [...deleted.keys()].map(key => key.slice('deletedBranch/'.length)),
        ops,
      };
    });
  }

  async getOpsMetadata(): Promise<DatasetOpsMetadata | null> {
    return (await this.ctx.storage.get<DatasetOpsMetadata>(opsMetadataKey)) ?? null;
  }

  async putOpsMetadata(ops: DatasetOpsMetadata, defaultBranch = 'master'): Promise<'stored'> {
    const validated = validateDatasetOpsMetadata(ops, defaultBranch);
    return this.ctx.storage.transaction(async txn => {
      const existing = await txn.get<DatasetOpsMetadata>(opsMetadataKey);
      const merged = mergeDatasetOpsMetadata(existing, validated);
      if (merged) await txn.put(opsMetadataKey, merged);
      return 'stored' as const;
    });
  }

  async getDatasetSchema(view: string, versionId?: string): Promise<DatasetSchemaRecord | null> {
    const version = versionId ?? await this.ctx.storage.get<string>(schemaKey(view, 'latest'));
    if (!version) return null;
    return (await this.ctx.storage.get<DatasetSchemaRecord>(schemaKey(view, version))) ?? null;
  }

  async putDatasetSchema(view: string, record: DatasetSchemaRecord, expectedHead?: DatasetSchemaHead) {
    return this.ctx.storage.transaction(async txn => {
      if (expectedHead && ((await txn.get<string>(headKey(expectedHead.branch))) ?? expectedHead.originalTransactionRid)
          !== expectedHead.transactionRid) return 'conflict' as const;
      await txn.put({
        [schemaKey(view, record.versionId)]: record,
        [schemaKey(view, 'latest')]: record.versionId,
      });
      return 'stored' as const;
    });
  }

  async create(record: DatasetTransactionRecord & { transaction: Open; predecessor: DatasetPredecessor }): Promise<Open | 'open' | 'conflict'> {
    const lock = openKey(record.branch);
    const key = transactionKey(record.transaction.rid);
    return this.ctx.storage.transaction(async txn => {
      if (await txn.get<boolean>(deletedBranchKey(record.branch))) return 'conflict' as const;
      const existing = await txn.get<string>([lock, key]);
      if (existing.has(lock)) return 'open' as const;
      if (existing.has(key)) throw new Error('Duplicate Dataset transaction RID');
      if (await currentBranchHead(txn, record.branch, record.predecessor) !== record.predecessor.parentTransactionRid) {
        return 'conflict' as const;
      }
      const prevMs = await txn.get<number>(lastCreatedMsKey);
      const parsedMs = Date.parse(record.transaction.createdTime);
      const monotonicMs = prevMs !== undefined && parsedMs <= prevMs ? prevMs + 1 : parsedMs;
      const createdTime = monotonicMs === parsedMs ? record.transaction.createdTime : new Date(monotonicMs).toISOString();
      const transaction: Open = { ...record.transaction, createdTime };
      await txn.put({
        [lock]: transaction.rid,
        [key]: { ...record, transaction },
        [lastCreatedMsKey]: monotonicMs,
      });
      return transaction;
    });
  }

  /** Record a verified encrypted CAR, or publish it and advance the head together. */
  async save(rid: string, owner: string, expectedDraft: string | null, draft: Draft, committedAt?: string) {
    const key = transactionKey(rid);
    return this.ctx.storage.transaction(async txn => {
      const record = await txn.get<DatasetTransactionRecord>(key);
      if (!record || record.owner !== owner) return null;
      if (record.transaction.status !== 'OPEN') return record.transaction.status;
      const lock = openKey(record.branch);
      if (await txn.get<string>(lock) !== rid) throw new Error('Inconsistent Dataset transaction lock');
      if ((record.draft?.basisCid ?? null) !== expectedDraft
          || (record.predecessor && !samePredecessor(record.predecessor, draft))
          || await currentBranchHead(txn, record.branch, draft) !== draft.parentTransactionRid) return 'conflict' as const;
      if (committedAt === undefined) {
        const { anchor, table, parentTransactionRid } = draft;
        await txn.put(key, { ...record, predecessor: { anchor, table, parentTransactionRid }, draft });
        return 'staged' as const;
      }
      if (expectedDraft !== null && draft.basisCid !== expectedDraft) throw new Error('Inconsistent Dataset commit CAR');
      const transaction: Closed = { ...record.transaction, status: 'COMMITTED', closedTime: closeTime(record, committedAt) };
      await this.#publish(txn, record.branch, owner, transaction, draft);
      await txn.delete(lock);
      return transaction;
    });
  }

  async publishImplicit(branch: string, owner: string, transaction: Closed, draft: Draft) {
    return this.ctx.storage.transaction(async txn => {
      if (await txn.get<boolean>(deletedBranchKey(branch))) return 'conflict' as const;
      const lock = openKey(branch);
      const key = transactionKey(transaction.rid);
      const state = await txn.get<string>([lock, key]);
      if (state.has(lock)) return 'open' as const;
      if (state.has(key) || transaction.status !== 'COMMITTED') throw new Error('Invalid implicit Dataset transaction');
      if (await currentBranchHead(txn, branch, draft) !== draft.parentTransactionRid) return 'conflict' as const;
      const prevMs = await txn.get<number>(lastCreatedMsKey);
      const parsedMs = Date.parse(transaction.createdTime);
      const monotonicMs = prevMs !== undefined && parsedMs <= prevMs ? prevMs + 1 : parsedMs;
      const createdTime = monotonicMs === parsedMs ? transaction.createdTime : new Date(monotonicMs).toISOString();
      const closedTime = transaction.closedTime < createdTime ? createdTime : transaction.closedTime;
      await this.#publish(txn, branch, owner, { ...transaction, createdTime, closedTime }, draft);
      await txn.put(lastCreatedMsKey, monotonicMs);
      return 'committed' as const;
    });
  }

  async #publish(txn: DurableObjectTransaction, branch: string, owner: string, transaction: Closed, draft: Draft) {
    const { rid } = transaction;
    const publication: PublishedDatasetTransaction = { ...draft, branch, transaction };
    await txn.put({
      [transactionKey(rid)]: { branch, owner, transaction },
      [headKey(branch)]: rid,
      [publishedKey(rid)]: publication,
    });
  }

  async abort(rid: string, owner: string, closedTime: string): Promise<Closed | null | Closed['status']> {
    const key = transactionKey(rid);
    return this.ctx.storage.transaction(async txn => {
      const record = await txn.get<DatasetTransactionRecord>(key);
      if (!record || record.owner !== owner) return null;
      if (record.transaction.status !== 'OPEN') return record.transaction.status;
      const lock = openKey(record.branch);
      if (await txn.get(lock) !== rid) throw new Error('Inconsistent Dataset transaction lock');
      const transaction: Closed = { ...record.transaction, status: 'ABORTED', closedTime: closeTime(record, closedTime) };
      await txn.put(key, { branch: record.branch, owner, transaction });
      await txn.delete(lock);
      return transaction;
    });
  }
}
