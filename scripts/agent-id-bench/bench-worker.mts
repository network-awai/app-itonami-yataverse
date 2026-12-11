import { priceFunctions } from '../../test/foundry/functions-query-model.mts';
// item 876 bench: the real ledger Durable Object plus the real Worker, in workerd (miniflare).
// /bench/* talks to the ledger directly; everything else goes to the production handler.
import { createWorker } from '../../worker/src/index.mts';
import { hostedStagedActions } from '../../test/foundry/worker-staged-fixture.mts';
import { AgentIdLedger as Ledger } from '../../worker/src/agent-id-ledger-do.mts';
export { FoundryScenarioRevision } from '../../worker/src/foundry-scenario-revision-do.mts';

let streamStatus = { started: false, canceled: false, finalized: false };
let functionCancelCount = 0;
const entry = createWorker({
  stagedActions: hostedStagedActions(),
  functions: priceFunctions('yataverse', () => { functionCancelCount++; }),
  streamingFunctions: [{
    apiName: 'sampleBatches', rid: 'ri.function-registry.main.function.sample-batches', version: '1.0.0', ontology: 'yataverse',
    parameters: { mode: { dataType: { type: 'string' }, required: true } }, elementType: { type: 'string' },
    async *execute({ mode }, signal) {
      yield 'first';
      if (mode === 'error') throw new Error('private producer diagnostic');
      if (mode === 'cancel') {
        streamStatus.started = true;
        signal.addEventListener('abort', () => { streamStatus.canceled = true; }, { once: true });
        try {
          await new Promise<void>(resolve => {
            if (signal.aborted) { resolve(); return; }
            const timer = setTimeout(resolve, 10000);
            signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
          });
        } finally {
          streamStatus.finalized = true;
        }
        return;
      }
      yield 'second';
    },
  }],
});

/** The production class plus bench-only methods: run the alarm at a given time, bulk calls. */
export class AgentIdLedger extends Ledger {
  runAlarm(nowMs) { return this.impl.alarm(nowMs); }
  alarmAt() { return this.ctx.storage.getAlarm(); }
  rows(prefix) { return this.impl.store.list(prefix).length; }
  async issueMany(times, limits) { for (const t of times) await this.impl.issueNonce(t, limits); return times.length; }
  async chargeMany(list) { let ok = 0; for (const a of list) if ((await this.impl.charge(a)).ok) ok++; return ok; }
}

const stub = (env) => env.AGENT_ID_LEDGER.get(env.AGENT_ID_LEDGER.idFromName('agent-id-ledger-v0'));

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/bench/')) return entry.fetch(request, env, ctx);
    const body = request.method === 'POST' ? await request.json() : {};
    switch (url.pathname) {
      case '/bench/charge': return Response.json(await stub(env).charge(body));
      case '/bench/issue': return Response.json(await stub(env).issueNonce(body.nowMs, body.limits));
      case '/bench/consume': return Response.json(await stub(env).consumeNonce(body.nonce, body.nowMs));
      case '/bench/usage': return Response.json(await stub(env).usage());
      case '/bench/alarm': await stub(env).runAlarm(body.nowMs); return Response.json({ next: await stub(env).alarmAt() });
      case '/bench/rows': return Response.json(await stub(env).rows(body.prefix));
      case '/bench/alarm-at': return Response.json({ at: await stub(env).alarmAt() });
      case '/bench/issue-many': return Response.json(await stub(env).issueMany(body.times, body.limits));
      case '/bench/charge-many': return Response.json(await stub(env).chargeMany(body.list));
      case '/bench/function-canceled': return Response.json(functionCancelCount);
      case '/bench/stream-canceled': return Response.json(streamStatus);
      case '/bench/metrics': return Response.json(await stub(env).metrics(Date.now()));
      default: return entry.fetch(request, env, ctx);
    }
  },
};
export { FoundryDatasetRevision } from '../../worker/src/foundry-dataset-revision-do.mts';
