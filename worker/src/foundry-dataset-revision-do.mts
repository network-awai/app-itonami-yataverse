import { DurableObject } from 'cloudflare:workers';
import type { Transaction } from '@osdk/foundry.datasets';

type Open = Omit<Transaction, 'status' | 'closedTime'> & { status: 'OPEN' };
type Aborted = Omit<Transaction, 'status' | 'closedTime'> & { status: 'ABORTED'; closedTime: string };
export type DatasetTransactionRecord = {
  branch: string;
  owner: string;
  transaction: Open | Aborted;
};

const transactionKey = (rid: string) => 'transaction/' + rid;
const openKey = (branch: string) => 'open/' + branch;

/** SQLite coordinator shared by requests for one Dataset. */
export class FoundryDatasetRevision extends DurableObject {
  async getTransaction(rid: string, owner: string): Promise<DatasetTransactionRecord | null> {
    const record = await this.ctx.storage.get<DatasetTransactionRecord>(transactionKey(rid));
    return record?.owner === owner ? record : null;
  }

  async create(record: DatasetTransactionRecord & { transaction: Open }): Promise<boolean> {
    const lock = openKey(record.branch);
    const key = transactionKey(record.transaction.rid);
    return this.ctx.storage.transaction(async txn => {
      const existing = await txn.get([lock, key]);
      if (existing.has(lock)) return false;
      if (existing.has(key)) throw new Error('Duplicate Dataset transaction RID');
      await txn.put({ [lock]: record.transaction.rid, [key]: record });
      return true;
    });
  }

  async abort(rid: string, owner: string, closedTime: string): Promise<Aborted | null | 'ABORTED'> {
    const key = transactionKey(rid);
    return this.ctx.storage.transaction(async txn => {
      const record = await txn.get<DatasetTransactionRecord>(key);
      if (!record || record.owner !== owner) return null;
      if (record.transaction.status === 'ABORTED') return 'ABORTED';
      const lock = openKey(record.branch);
      if (await txn.get(lock) !== rid) throw new Error('Inconsistent Dataset transaction lock');
      const transaction: Aborted = {
        ...record.transaction, status: 'ABORTED',
        closedTime: closedTime < record.transaction.createdTime ? record.transaction.createdTime : closedTime,
      };
      await txn.put(key, { ...record, transaction });
      await txn.delete(lock);
      return transaction;
    });
  }
}
