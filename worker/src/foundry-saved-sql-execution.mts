import { StoreError } from '../../src/osdk/store.mts';
import { delay, executionCoordinatorRpc } from '../../src/osdk/remote-function-executions.mts';
import type {
  SavedSqlExecution, SavedSqlExecutionOutcome, SavedSqlScope,
} from '../../src/osdk/saved-sql-execution-state.mts';

const statusIntervalMs = 500;
const resultWaitMs = 60_000;
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const prefix = 'ysa1-';

export function isAsyncSavedSqlId(id: string) {
  return id.startsWith(prefix) && idPattern.test(id.slice(prefix.length));
}
export const sqlExecutionUnavailable = () => new StoreError(503, 'UNAVAILABLE', 'SqlQueryExecutionUnavailable');

export function savedSqlCoordinator(
  endpoint: unknown, secret: unknown, send: typeof fetch, owner: string, waitMs = resultWaitMs,
) {
  const rpc = (() => {
    try { return executionCoordinatorRpc(endpoint, secret, send, 'saved-sql-executions'); }
    catch { throw sqlExecutionUnavailable(); }
  })();
  async function call<T>(operation: string, body: { id?: string; scope?: SavedSqlScope; sqlOutcome?: SavedSqlExecutionOutcome }) {
    try {
      return await rpc<T>(operation, { ...body, owner, id: body.id?.slice(prefix.length) });
    } catch (failure) {
      if (failure instanceof StoreError) {
        if (failure.status === 404) throw new StoreError(404, 'NOT_FOUND', 'SqlQueryNotFound');
        if (failure.status === 429) throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'SqlQueryCapacityExceeded');
      }
      throw sqlExecutionUnavailable();
    }
  }
  const status = (id: string) => call<SavedSqlExecution>('status', { id });
  return {
    async submit(scope: SavedSqlScope) {
      const answer = await call<{ type: string; executionId: string }>('submit', { scope });
      if (answer.type !== 'submitted' || typeof answer.executionId !== 'string' || !idPattern.test(answer.executionId)) {
        throw sqlExecutionUnavailable();
      }
      return prefix + answer.executionId;
    },
    status,
    finish: (id: string, sqlOutcome: SavedSqlExecutionOutcome) => call<SavedSqlExecution>('finish', { id, sqlOutcome }),
    cancel: (id: string) => call<SavedSqlExecution>('cancel', { id }),
    async wait(id: string, current: SavedSqlExecution, signal: AbortSignal) {
      const intervalMs = Math.min(statusIntervalMs, Math.max(20, Math.floor(waitMs / 4)));
      const deadline = Date.now() + waitMs;
      while (current.outcome.type === 'running' && !signal.aborted) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await delay(Math.min(intervalMs, remaining), signal);
        if (signal.aborted) break;
        current = await status(id);
      }
      return current;
    },
  };
}
