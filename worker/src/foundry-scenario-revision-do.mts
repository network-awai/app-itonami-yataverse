import { DurableObject } from 'cloudflare:workers';
import { WORKER_SCENARIO_ENVELOPE_CAP, type ScenarioRevision } from './foundry-scenarios.mts';

const revisionKey = 'revision';

/** One SQLite-backed object per Scenario RID. The Worker encrypts the record before RPC. */
export class FoundryScenarioRevision extends DurableObject {
  async getRevision(): Promise<ScenarioRevision | null> {
    return (await this.ctx.storage.get(revisionKey)) ?? null;
  }

  async compareAndSet(expected: string | null, next: ScenarioRevision): Promise<'committed' | 'conflict' | 'expired'> {
    if (typeof next.envelope !== 'string' || next.envelope.length === 0 || next.envelope.length > WORKER_SCENARIO_ENVELOPE_CAP
        || typeof next.revision !== 'string' || !Number.isSafeInteger(next.expiresAt)) {
      throw new Error('Invalid Scenario revision');
    }
    return this.ctx.storage.transaction(async txn => {
      const current = await txn.get(revisionKey) as ScenarioRevision | undefined;
      if ((current?.revision ?? null) !== expected) return 'conflict';
      if (next.expiresAt <= Date.now()) return 'expired';
      if (current && (next.expiresAt !== current.expiresAt || next.revision === current.revision)) {
        throw new Error('Invalid Scenario revision transition');
      }
      await txn.put(revisionKey, next);
      await txn.setAlarm(next.expiresAt);
      return 'committed';
    });
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.transaction(async txn => {
      const current = await txn.get(revisionKey) as ScenarioRevision | undefined;
      if (current && current.expiresAt <= Date.now()) await txn.delete(revisionKey);
      else if (current) await txn.setAlarm(current.expiresAt);
    });
  }
}
