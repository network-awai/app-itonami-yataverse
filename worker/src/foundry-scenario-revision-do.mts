import { DurableObject } from 'cloudflare:workers';
import {
  SCENARIO_REVISION_FEED_PATH, WORKER_MAIN_ENVELOPE_CAP, WORKER_PINNED_SCENARIO_ENVELOPE_CAP, type ScenarioRevision,
} from './foundry-scenarios.mts';

const revisionKey = 'revision';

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

  async getRevision(): Promise<ScenarioRevision | null> {
    return (await this.ctx.storage.get(revisionKey)) ?? null;
  }

  async compareAndSet(expected: string | null, next: ScenarioRevision): Promise<'committed' | 'conflict' | 'expired'> {
    const cap = next.expiresAt === null ? WORKER_MAIN_ENVELOPE_CAP : WORKER_PINNED_SCENARIO_ENVELOPE_CAP;
    if (typeof next.envelope !== 'string' || next.envelope.length === 0 || next.envelope.length > cap
        || typeof next.revision !== 'string' || (next.expiresAt !== null && !Number.isSafeInteger(next.expiresAt))) {
      throw new Error('Invalid ontology revision');
    }
    const result = await this.ctx.storage.transaction(async txn => {
      const current = await txn.get(revisionKey) as ScenarioRevision | undefined;
      if ((current?.revision ?? null) !== expected) return 'conflict';
      if (next.expiresAt !== null && next.expiresAt <= Date.now()) return 'expired';
      if (current && (next.expiresAt !== current.expiresAt || next.revision === current.revision)) {
        throw new Error('Invalid ontology revision transition');
      }
      await txn.put(revisionKey, next);
      if (next.expiresAt !== null) await txn.setAlarm(next.expiresAt);
      return 'committed';
    });
    if (result === 'committed') {
      for (const socket of this.ctx.getWebSockets()) {
        try { socket.send(next.revision); } catch { /* a disconnected observer cannot affect the commit */ }
      }
    }
    return result;
  }

  async alarm(): Promise<void> {
    const expired = await this.ctx.storage.transaction(async txn => {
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
