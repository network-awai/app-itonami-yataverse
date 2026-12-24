// The Workers runtime face of the agent identity ledger (item 876). Only entry.mts imports this
// file, because `cloudflare:workers` exists only in workerd; the logic is AgentIdLedgerCore.
import { DurableObject } from 'cloudflare:workers';
import { SIGNER_DID } from '../../src/receipt.mts';
import { AgentIdLedgerCore } from './agent-identity.mts';
import { signerFor } from './receipts.mts';
import { SkippedReservations, reconcileSkipped } from './skipped-reservations.mts';

export class AgentIdLedger extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.impl = new AgentIdLedgerCore(ctx, env); this.skipped = new SkippedReservations(ctx.storage); }
  issueNonce(nowMs, limits) { return this.impl.issueNonce(nowMs, limits); }
  consumeNonce(nonce, nowMs) { return this.impl.consumeNonce(nonce, nowMs); }
  charge(a) { return this.impl.charge(a); }
  refund(a) { return this.impl.refund(a); }
  openErasure(requesters, nowMs) { return this.impl.openErasure(requesters, nowMs); }
  erasureStatus(requestId, nowMs) { return this.impl.erasureStatus(requestId, nowMs); }
  pendingErasures(nowMs) { return this.impl.pendingErasures(nowMs); }
  completeErasure(requestId, a) { return this.impl.completeErasure(requestId, a); }
  metrics(nowMs, limits) { return this.impl.metrics(nowMs, limits); }
  usage() { return this.impl.usage(); }
  // The instance `skipped-reservations-v1` holds no agent identity, only request ids (AWAI-4325).
  skipReservation(key, holder, nowMs) { return this.skipped.skip(key, holder, nowMs); }
  reservationStanding(key) { return this.skipped.standing(key); }
  async alarm() {
    if (!await this.skipped.active()) return this.impl.alarm();
    await reconcileSkipped(this.skipped, this.env, SIGNER_DID, await signerFor(this.env));
  }
}
