import { StoreError } from './store.mts';

// Keyed applyWithOverrides is synchronous. Its completed records must not be
// evicted with the bounded, informational applyAsync receipt list.
export type ActionClaim = { digest: string; id: string };
export type ActionKey = { digest: string; key: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function actionKeyFor(
  url: URL, operation: string, validateOnly: boolean, scope: readonly (string | null)[],
): Promise<ActionKey | undefined> {
  const keys = url.searchParams.getAll('idempotencyKey');
  if (!keys.length) return;
  if (operation !== 'applyWithOverrides' || keys.length !== 1 || !uuid.test(keys[0])) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidQueryParameter', { parameter: 'idempotencyKey' });
  }
  if (validateOnly) return;
  const key = keys[0];
  const bytes = new TextEncoder().encode(JSON.stringify([...scope, key.toLowerCase()]));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return { key, digest: Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('') };
}

// Literal errorDescription fields from Palantir @osdk/foundry.ontologies 2.93.0
// (Apache-2.0), v2/_errors.d.ts. Keep them identical for typed error consumers.
export function actionConflictDescription(errorName: string): string | undefined {
  switch (errorName) {
    case 'ApplyActionAlreadyStarted': return "An earlier request with the same idempotencyKey is still being processed, so the action was not applied again. Retry later with the same key to learn whether the earlier request succeeded.";
    case 'ApplyActionAlreadyCompleted': return "An earlier request with the same idempotencyKey already succeeded, so the action was not applied again. actionRid is the operationId of the earlier request.";
  }
}

export function duplicateAction(key: string, id: string, completed: boolean): StoreError {
  return new StoreError(409, 'CONFLICT', completed ? 'ApplyActionAlreadyCompleted' : 'ApplyActionAlreadyStarted',
    { idempotencyKey: key, actionRid: id });
}

// One owner per local ontology, scenario or short-lived staged transaction.
// Pending reservations are process-local. Only a committed edit can survive a restart.
export class ActionKeys {
  #pending = new Map<string, string>();
  #completed = new Map<string, string>();

  reserve({ key, digest }: ActionKey): ActionClaim {
    const done = this.#completed.get(digest);
    if (done) throw duplicateAction(key, done, true);
    const active = this.#pending.get(digest);
    if (active) throw duplicateAction(key, active, false);
    const id = crypto.randomUUID();
    this.#pending.set(digest, id);
    return { digest, id };
  }

  release({ digest, id }: ActionClaim) {
    if (this.#pending.get(digest) === id) this.#pending.delete(digest);
  }

  complete(claim: ActionClaim) {
    this.#completed.set(claim.digest, claim.id);
    this.release(claim);
  }

  snapshot(next?: ActionClaim): ActionClaim[] | undefined {
    if (!this.#completed.size && !next) return;
    const records = Array.from(this.#completed, ([digest, id]) => ({ digest, id }));
    if (next) records.push(next);
    return records;
  }

  restore(records: ActionClaim[] = []) {
    if (!Array.isArray(records)) throw new Error('Invalid Action completion log');
    for (const claim of records) {
      if (typeof claim?.digest !== 'string' || !/^[a-f0-9]{64}$/.test(claim.digest)
          || typeof claim.id !== 'string' || !uuid.test(claim.id) || this.#completed.has(claim.digest)) {
        throw new Error('Invalid Action completion');
      }
      this.#completed.set(claim.digest, claim.id);
    }
  }
}
