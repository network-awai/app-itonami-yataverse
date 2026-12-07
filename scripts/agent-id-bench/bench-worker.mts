// item 876 bench: the real ledger Durable Object plus the real Worker, in workerd (miniflare).
// /bench/* talks to the ledger directly; everything else goes to the production handler.
import entry from '../../worker/src/index.mts';
export { AgentIdLedger } from '../../worker/src/agent-id-ledger-do.mts';

const stub = (env) => env.AGENT_ID_LEDGER.get(env.AGENT_ID_LEDGER.idFromName('agent-id-ledger-v0'));

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/bench/charge') {
      const body = await request.json();
      return Response.json(await stub(env).charge(body));
    }
    if (url.pathname === '/bench/usage') return Response.json(await stub(env).usage());
    if (url.pathname === '/bench/metrics') return Response.json(await stub(env).metrics(Date.now()));
    return entry.fetch(request, env, ctx);
  },
};
