import { StoreError } from './store.mts';
import {
  executionNotFound, executionRunMs, executionUnavailable, exposeExecutionResult, functionExecutionOutcome,
  type FunctionExecutionRegistry, type FunctionExecutionStatus,
} from './function-execution-state.mts';

const statusIntervalMs = 1_000;
const rpcTimeoutMs = 2_500;

export function delay(ms: number, signal?: AbortSignal) {
  return new Promise<void>(resolve => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
  });
}

export function executionCoordinatorRpc(
  endpoint: unknown, secret: unknown, send: typeof fetch, service: 'function-executions' | 'saved-sql-executions' | 'aip-studio-sessions' | 'website-revisions',
) {
  const url = typeof endpoint === 'string' ? URL.parse(endpoint) : null;
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash
    || typeof secret !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(secret)) throw executionUnavailable();
  const base = url.origin + '/v1/' + service + '/';
  const headers = { authorization: 'Bearer ' + secret, 'content-type': 'application/json' };

  return async function rpc<T>(operation: string, body: { id?: string; owner: string; [key: string]: unknown }): Promise<T> {
    let response: Response;
    try {
      response = await send(base + operation, {
        method: 'POST', headers, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(rpcTimeoutMs),
      });
    } catch {
      throw executionUnavailable();
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404 && body.id) throw executionNotFound(body.id);
      if (response.status === 429) throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'FunctionExecutionCapacityExceeded');
      throw executionUnavailable();
    }
    try { return await response.json() as T; }
    catch { throw executionUnavailable(); }
  };
}

export function remoteFunctionExecutions(
  endpoint: unknown, secret: unknown, send: typeof fetch = fetch,
): FunctionExecutionRegistry {
  const rpc = executionCoordinatorRpc(endpoint, secret, send, 'function-executions');
  async function status(id: string, owner: string, functionRids?: readonly string[]) {
    return rpc<FunctionExecutionStatus>(functionRids ? 'restrictedStatus' : 'status', { id, owner, functionRids });
  }

  return {
    async submit(owner, identity, execute, waitUntil) {
      const accepted = await rpc<{ type: 'submitted'; executionId: string }>('submit', { owner, identity });
      const id = accepted.executionId;
      if (accepted.type !== 'submitted' || typeof id !== 'string') throw executionUnavailable();

      const run = async () => {
        const abort = new AbortController();
        const done = new AbortController();
        const timer = setTimeout(() => abort.abort(), executionRunMs);
        async function watchCancellation() {
          while (!done.signal.aborted && !abort.signal.aborted) {
            await delay(statusIntervalMs, done.signal);
            if (done.signal.aborted || abort.signal.aborted) break;
            if ((await status(id, owner)).type !== 'running') {
              abort.abort();
              break;
            }
          }
        }
        try {
          const outcome = await Promise.race([
            functionExecutionOutcome(identity, execute, abort.signal),
            watchCancellation(),
          ]);
          if (outcome && !abort.signal.aborted) await rpc('finish', { id, owner, outcome });
        } catch {
          // The coordinator supplies a terminal timeout if an invocation cannot commit its result.
          abort.abort();
        } finally {
          done.abort();
          clearTimeout(timer);
        }
      };
      const task = run();
      waitUntil?.(task);
      return accepted;
    },
    async result(id, owner, timeoutMs, functionRids) {
      const deadline = Date.now() + timeoutMs;
      let current = await status(id, owner, functionRids);
      while (current.type === 'running' && Date.now() < deadline) {
        await delay(Math.min(statusIntervalMs, deadline - Date.now()));
        current = await status(id, owner, functionRids);
      }
      return exposeExecutionResult(current);
    },
    async cancel(id, owner, functionRids) {
      await rpc(functionRids ? 'restrictedCancel' : 'cancel', { id, owner, functionRids });
      return { id };
    },
  };
}
