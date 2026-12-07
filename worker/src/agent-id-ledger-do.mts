// The Workers runtime face of the agent identity ledger (item 876). Only entry.mts imports this
// file, because `cloudflare:workers` exists only in workerd; the logic is AgentIdLedgerCore.
import { DurableObject } from 'cloudflare:workers';
import { AgentIdLedgerCore } from './agent-identity.mts';

export class AgentIdLedger extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.impl = new AgentIdLedgerCore(ctx, env); }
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
  alarm() { return this.impl.alarm(); }
}
