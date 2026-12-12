import { ACTION_RUN_MS, admitAction, finishAction, interruptActions, type ActionReceipt } from '../../src/osdk/action-receipts.mts';
import { DurableObject } from 'cloudflare:workers';
import type { MainPublicationState, PublicationRevision } from './foundry-publication.mts';
import {
  SCENARIO_REVISION_FEED_PATH, WORKER_MAIN_ENVELOPE_CAP, WORKER_PINNED_SCENARIO_ENVELOPE_CAP, type ScenarioRevision,
} from './foundry-scenarios.mts';

const revisionKey = 'revision';
const publicationKey = 'publication';
const actionKey = 'action-receipts';
// Fence a late writer if a request is interrupted and its waitUntil never finishes.
const active = (items: ActionReceipt[] = []) => interruptActions(items, Date.now() - ACTION_RUN_MS);

/** One SQLite-backed object per Scenario RID or main ontology. The Worker encrypts records before RPC. */
export class FoundryScenarioRevision extends DurableObject {
  fetch(request: Request): Response {
    if (new URL(request.url).pathname !== SCENARIO_REVISION_FEED_PATH) return new Response(null, { status: 404 });
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response(null, { status: 426 });
    if (this.ctx.getWebSockets().length >= 256) return new Response(null, { status: 429 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket: WebSocket): void {
    socket.close(1008, 'Revision feed is receive-only');
  }

  get #storage() { return this.ctx.storage; }

  async getRevision(): Promise<ScenarioRevision | null> {
    return (await this.#storage.get(revisionKey)) ?? null;
  }

  async getMainState(): Promise<MainPublicationState> {
    const records = await this.#storage.get([publicationKey, revisionKey]);
    return {
      publication: (records.get(publicationKey) as PublicationRevision | undefined) ?? null,
      revision: (records.get(revisionKey) as ScenarioRevision | undefined) ?? null,
    };
  }

  async beginAction(): Promise<string | null> {
    const id = crypto.randomUUID();
    return this.#storage.transaction(async txn => {
      const next = admitAction(active(await txn.get(actionKey) as ActionReceipt[] | undefined), id, Date.now());
      if (!next) return null;
      await txn.put(actionKey, next);
      return id;
    });
  }

  // Internal coordinator RPC only. No user, bearer, parameters or function output in the receipt.
  async actionStatus(id: string) {
    return active(await this.#storage.get(actionKey) as ActionReceipt[] | undefined).find(item => item.id === id)?.status;
  }

  async finishAction(id: string, status: 'succeeded' | 'failed') {
    if (status !== 'succeeded' && status !== 'failed') throw new Error('Invalid Action state');
    return this.#storage.transaction(async txn => {
      const next = finishAction(active(await txn.get(actionKey) as ActionReceipt[] | undefined), id, status);
      if (!next) return false;
      await txn.put(actionKey, next);
      return true;
    });
  }

  async compareAndSet(expected: string | null, next: ScenarioRevision, expectedPublication: string | null = null, operationId?: string):
    Promise<'committed' | 'conflict' | 'expired'> {
    const cap = next.expiresAt === null ? WORKER_MAIN_ENVELOPE_CAP : WORKER_PINNED_SCENARIO_ENVELOPE_CAP;
    if (typeof next.envelope !== 'string' || next.envelope.length === 0 || next.envelope.length > cap
        || typeof next.revision !== 'string' || (next.expiresAt !== null && !Number.isSafeInteger(next.expiresAt))) {
      throw new Error('Invalid ontology revision');
    }
    const result = await this.#storage.transaction(async txn => {
      const current = await txn.get(revisionKey) as ScenarioRevision | undefined;
      if ((current?.revision ?? null) !== expected) return 'conflict';
      if (next.expiresAt === null) {
        const publication = await txn.get(publicationKey) as PublicationRevision | undefined;
        if ((publication?.revision ?? null) !== expectedPublication) return 'conflict';
      }
      if (next.expiresAt !== null && next.expiresAt <= Date.now()) return 'expired';
      if (current && (next.expiresAt !== current.expiresAt || next.revision === current.revision)) {
        throw new Error('Invalid ontology revision transition');
      }
      if (operationId !== undefined) {
        if (next.expiresAt !== null) throw new Error('Async Action requires a main revision');
        const done = finishAction(active(await txn.get(actionKey) as ActionReceipt[] | undefined), operationId, 'succeeded');
        if (!done) return 'expired';
        await txn.put(actionKey, done);
      }
      await txn.put(revisionKey, next);
      if (next.expiresAt !== null) await txn.setAlarm(next.expiresAt);
      return 'committed';
    });
    if (result === 'committed') this.#notify(next.revision);
    return result;
  }

  /** A publication and an object/link edit both compare against the main view they validated. */
  async compareAndSetPublication(expected: string | null, mainRevision: string | null, next: PublicationRevision):
    Promise<'committed' | 'conflict' | 'unchanged'> {
    if (typeof next.revision !== 'string' || !next.revision || typeof next.basisCid !== 'string'
        || !next.basisCid || next.basisCid.length > 128
        || (next.parentBasisCid !== undefined && (typeof next.parentBasisCid !== 'string' || next.parentBasisCid.length > 128))) {
      throw new Error('Invalid publication revision');
    }
    const result = await this.#storage.transaction(async txn => {
      const records = await txn.get([publicationKey, revisionKey]);
      const publication = records.get(publicationKey) as PublicationRevision | undefined;
      const revision = records.get(revisionKey) as ScenarioRevision | undefined;
      if ((publication?.revision ?? null) !== expected || (revision?.revision ?? null) !== mainRevision) return 'conflict';
      if (revision && revision.expiresAt !== null) throw new Error('Publication requires a main revision coordinator');
      if (publication?.basisCid === next.basisCid && publication.parentBasisCid === next.parentBasisCid) return 'unchanged';
      if (publication?.revision === next.revision) throw new Error('Invalid publication revision transition');
      await txn.put(publicationKey, next);
      return 'committed';
    });
    if (result === 'committed') this.#notify(next.revision);
    return result;
  }

  #notify(revision: string): void {
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(revision); } catch { /* a disconnected observer cannot affect the commit */ }
    }
  }

  async alarm(): Promise<void> {
    const expired = await this.#storage.transaction(async txn => {
      const current = await txn.get(revisionKey) as ScenarioRevision | undefined;
      if (!current || current.expiresAt === null) return false;
      if (current.expiresAt > Date.now()) {
        await txn.setAlarm(current.expiresAt);
        return false;
      }
      await txn.delete(revisionKey);
      return true;
    });
    if (expired) {
      for (const socket of this.ctx.getWebSockets()) {
        try { socket.close(1000, 'Scenario expired'); } catch { /* already closed */ }
      }
    }
  }
}
