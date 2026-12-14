import { createHash } from 'node:crypto';
import type { Change, PrimaryKey } from './store.mts';

export const MAX_SCENARIO_AGE_MS = 31 * 24 * 60 * 60 * 1000;

function key(type: string, id: PrimaryKey) {
  return createHash('sha256').update(JSON.stringify([type, id])).digest('base64url');
}

// A write followed by a revert is still an edit on the scenario's base.
// Keep a single stamp per touched object, including deleted objects.
export class ObjectRevisions {
  #latest = new Map<string, { seq: number; at: number }>();
  #nextSweep = 0;

  #expire(now: number) {
    for (const [id, stamp] of this.#latest) {
      if (stamp.at <= now - MAX_SCENARIO_AGE_MS) this.#latest.delete(id);
    }
    this.#nextSweep = now + 60 * 60 * 1000;
  }

  record(changes: readonly Change[], seq: number, at = Date.now()) {
    if (!changes.length) return;
    const now = Date.now();
    if (now >= this.#nextSweep) this.#expire(now);
    if (at <= now - MAX_SCENARIO_AGE_MS) return;
    for (const change of changes) this.#latest.set(key(change.objectType, change.primaryKey), { seq, at });
  }

  editedSince(type: string, id: PrimaryKey, seq: number): boolean {
    const stamp = this.#latest.get(key(type, id));
    return !!stamp && stamp.seq > seq && stamp.at > Date.now() - MAX_SCENARIO_AGE_MS;
  }

  snapshot() {
    this.#expire(Date.now());
    return this.#latest.size ? Object.fromEntries(this.#latest) : undefined;
  }

  restore(value: unknown, seq: number) {
    this.#latest.clear();
    if (value === undefined) return;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid object revisions');
    for (const [id, stamp] of Object.entries(value)) {
      if (!/^[\w-]{43}$/.test(id) || !Number.isSafeInteger(stamp?.seq) || stamp.seq < 1 || stamp.seq > seq
        || !Number.isSafeInteger(stamp.at)) throw new Error('Invalid object revision');
      this.#latest.set(id, { seq: stamp.seq, at: stamp.at });
    }
    this.#expire(Date.now());
  }
}
