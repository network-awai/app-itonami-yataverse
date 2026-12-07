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
  forget(h) { return this.impl.forget(h); }
  metrics(nowMs, limits) { return this.impl.metrics(nowMs, limits); }
  usage() { return this.impl.usage(); }
  alarm() { return this.impl.alarm(); }
}
