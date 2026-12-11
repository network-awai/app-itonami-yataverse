import { DurableObject } from 'cloudflare:workers';
import type { Transaction } from '@osdk/foundry.datasets';

type Open = Omit<Transaction, 'status' | 'closedTime'> & { status: 'OPEN' };
type Closed = Omit<Transaction, 'status' | 'closedTime'> & { closedTime: string; status: 'ABORTED' | 'COMMITTED' };
export type DatasetAnchor = { transactionRid: string; basisCid: string; table: string };
export type DatasetPredecessor = { anchor: DatasetAnchor; parentTransactionRid: string };
type Draft = DatasetPredecessor & { basisCid: string };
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

const transactionKey = (rid: string) => 'transaction/' + rid;
const openKey = (branch: string) => 'open/' + branch;
const headKey = (branch: string) => 'head/' + branch;
const publishedKey = (rid: string) => 'published/' + rid;
const closeTime = (record: DatasetTransactionRecord, now: string) =>
  now < record.transaction.createdTime ? record.transaction.createdTime : now;

function samePredecessor(left: DatasetPredecessor, right: DatasetPredecessor) {
  return left.parentTransactionRid === right.parentTransactionRid
    && left.anchor.transactionRid === right.anchor.transactionRid
    && left.anchor.basisCid === right.anchor.basisCid && left.anchor.table === right.anchor.table;
}

/** SQLite coordinator shared by requests for one Dataset. */
export class FoundryDatasetRevision extends DurableObject {
  async getTransaction(rid: string, owner: string): Promise<DatasetTransactionRecord | null> {
    const record = await this.ctx.storage.get<DatasetTransactionRecord>(transactionKey(rid));
    return record?.owner === owner ? record : null;
  }

  async published(): Promise<{ heads: [string, string][]; transactions: PublishedDatasetTransaction[] }> {
    return this.ctx.storage.transaction(async txn => {
      const heads = await txn.list<string>({ prefix: 'head/' });
      const transactions = await txn.list<PublishedDatasetTransaction>({ prefix: 'published/' });
      return { heads: [...heads].map(([key, rid]) => [key.slice(5), rid]), transactions: [...transactions.values()] };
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

  async create(record: DatasetTransactionRecord & { transaction: Open; predecessor: DatasetPredecessor }) {
    const lock = openKey(record.branch);
    const key = transactionKey(record.transaction.rid);
    const head = headKey(record.branch);
    return this.ctx.storage.transaction(async txn => {
      const existing = await txn.get<string>([lock, key, head]);
      if (existing.has(lock)) return 'open' as const;
      if (existing.has(key)) throw new Error('Duplicate Dataset transaction RID');
      if ((existing.get(head) ?? record.predecessor.anchor.transactionRid) !== record.predecessor.parentTransactionRid) {
        return 'conflict' as const;
      }
      await txn.put({ [lock]: record.transaction.rid, [key]: record });
      return 'created' as const;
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
      const head = headKey(record.branch);
      const branch = await txn.get<string>([lock, head]);
      if (branch.get(lock) !== rid) throw new Error('Inconsistent Dataset transaction lock');
      if ((record.draft?.basisCid ?? null) !== expectedDraft
          || (record.predecessor && !samePredecessor(record.predecessor, draft))
          || (branch.get(head) ?? draft.anchor.transactionRid) !== draft.parentTransactionRid) return 'conflict' as const;
      if (committedAt === undefined) {
        const { anchor, parentTransactionRid } = draft;
        await txn.put(key, { ...record, predecessor: { anchor, parentTransactionRid }, draft });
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
      const lock = openKey(branch);
      const head = headKey(branch);
      const key = transactionKey(transaction.rid);
      const state = await txn.get<string>([lock, head, key]);
      if (state.has(lock)) return 'open' as const;
      if (state.has(key) || transaction.status !== 'COMMITTED') throw new Error('Invalid implicit Dataset transaction');
      if ((state.get(head) ?? draft.anchor.transactionRid) !== draft.parentTransactionRid) return 'conflict' as const;
      await this.#publish(txn, branch, owner, transaction, draft);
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
